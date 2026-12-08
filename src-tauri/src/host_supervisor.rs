use std::fs::{File, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdout, Command, Stdio};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use thiserror::Error;

const READY_PREFIX: &str = "COLLECTOR_SERVICE_READY ";
const HOST_TOKEN_FILE: &str = "collector-service.host-token";
const SUPERVISOR_PID_ENV: &str = "COLLECTOR_SERVICE_SUPERVISOR_PID";
const READY_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostConnection {
    pub base_url: String,
    pub ws_events_url: String,
    pub token: String,
    pub data_dir: PathBuf,
    pub config_dir: PathBuf,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadyPayload {
    base_url: String,
    ws_events_url: String,
}

#[derive(Debug, Error)]
pub enum HostSupervisorError {
    #[error("host supervisor I/O failed: {0}")]
    Io(#[from] std::io::Error),
    #[error("invalid host READY payload: {0}")]
    InvalidReady(#[from] serde_json::Error),
    #[error("host process exited before READY: {0}")]
    ExitedBeforeReady(std::process::ExitStatus),
    #[error("timed out waiting for host READY")]
    ReadyTimeout,
    #[error("host stdout closed before READY")]
    ReadyStreamClosed,
    #[error("host token file is empty: {0}")]
    EmptyToken(PathBuf),
    #[error("host shutdown request failed for {url}: {source}")]
    ShutdownRequest {
        url: String,
        #[source]
        source: Box<ureq::Error>,
    },
    #[error("host output thread panicked")]
    OutputThreadPanicked,
}

pub struct HostSupervisor {
    child: Child,
    connection: HostConnection,
    stdout_thread: Option<JoinHandle<Result<(), std::io::Error>>>,
    stderr_thread: Option<JoinHandle<Result<(), std::io::Error>>>,
    /// Set after a completed `stop` so `Drop` does not run shutdown twice.
    stop_completed: bool,
}

impl HostSupervisor {
    pub fn spawn(
        node_bin: &Path,
        node_cli: &Path,
        data_dir: &Path,
        config_dir: &Path,
    ) -> Result<Self, HostSupervisorError> {
        std::fs::create_dir_all(data_dir)?;
        std::fs::create_dir_all(config_dir)?;
        let log_path = data_dir.join("logs").join("collector-service.log");
        let log_parent = log_path
            .parent()
            .ok_or_else(|| std::io::Error::other("host log path has no parent"))?;
        std::fs::create_dir_all(log_parent)?;

        let stdout_log = open_log(&log_path)?;
        let stderr_log = open_log(&log_path)?;
        let mut cmd = Command::new(node_bin);
        cmd.arg(node_cli)
            .arg("serve")
            .arg("--data-dir")
            .arg(data_dir)
            .arg("--config-dir")
            .arg(config_dir)
            .arg("--port")
            .arg("0")
            .env(SUPERVISOR_PID_ENV, std::process::id().to_string())
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        // Packaged better-sqlite3 / sharp resolve next to cli.js.
        if let Some(cli_dir) = node_cli.parent() {
            cmd.current_dir(cli_dir);
        }
        let mut child = cmd.spawn()?;

        let stdout = match child.stdout.take() {
            Some(stdout) => stdout,
            None => {
                terminate_spawned_child(&mut child, None, None);
                return Err(std::io::Error::other("host stdout was not piped").into());
            }
        };
        let stderr = match child.stderr.take() {
            Some(stderr) => stderr,
            None => {
                drop(stdout);
                terminate_spawned_child(&mut child, None, None);
                return Err(std::io::Error::other("host stderr was not piped").into());
            }
        };
        let (ready_sender, ready_receiver) = mpsc::channel();
        let stdout_thread = Some(spawn_stdout_tee(stdout, stdout_log, ready_sender));
        let stderr_thread = Some(std::thread::spawn(move || {
            let mut reader = BufReader::new(stderr);
            let mut log = stderr_log;
            std::io::copy(&mut reader, &mut log)?;
            log.flush()
        }));

        let ready = match wait_for_ready(&mut child, &ready_receiver, READY_TIMEOUT) {
            Ok(payload) => payload,
            Err(error) => {
                terminate_spawned_child(&mut child, stdout_thread, stderr_thread);
                return Err(error);
            }
        };
        let token_path = data_dir.join(HOST_TOKEN_FILE);
        let token = match std::fs::read_to_string(&token_path) {
            Ok(value) if !value.trim().is_empty() => value.trim().to_owned(),
            Ok(_) => {
                terminate_spawned_child(&mut child, stdout_thread, stderr_thread);
                return Err(HostSupervisorError::EmptyToken(token_path));
            }
            Err(error) => {
                terminate_spawned_child(&mut child, stdout_thread, stderr_thread);
                return Err(error.into());
            }
        };

        Ok(Self {
            child,
            connection: HostConnection {
                base_url: ready.base_url,
                ws_events_url: ready.ws_events_url,
                token,
                data_dir: data_dir.to_path_buf(),
                config_dir: config_dir.to_path_buf(),
            },
            stdout_thread,
            stderr_thread,
            stop_completed: false,
        })
    }

    pub fn connection(&self) -> &HostConnection {
        &self.connection
    }

    pub fn is_running(&mut self) -> Result<bool, HostSupervisorError> {
        Ok(self.child.try_wait()?.is_none())
    }

    pub fn stop(&mut self, timeout: Duration) -> Result<(), HostSupervisorError> {
        if self.stop_completed {
            return Ok(());
        }
        if self.child.try_wait()?.is_some() {
            self.join_output_threads()?;
            self.stop_completed = true;
            return Ok(());
        }

        let shutdown_error = self.request_shutdown().err();
        #[cfg(unix)]
        signal_sigterm(self.child.id());
        self.wait_or_kill(timeout)?;
        self.join_output_threads()?;
        self.stop_completed = true;

        // Shutdown HTTP may fail after the host already exited — treat that as success.
        if let Some(error) = shutdown_error {
            if self.child.try_wait()?.is_some() {
                return Ok(());
            }
            return Err(error);
        }
        Ok(())
    }

    fn kill(&mut self) -> Result<(), HostSupervisorError> {
        if self.child.try_wait()?.is_none() {
            self.child.kill()?;
        }
        let _status = self.child.wait()?;
        self.join_output_threads()?;
        self.stop_completed = true;
        Ok(())
    }

    fn request_shutdown(&self) -> Result<(), HostSupervisorError> {
        let url = format!("{}/api/shutdown", self.connection.base_url);
        let authorization = format!("Bearer {}", self.connection.token);
        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(2))
            .timeout_read(Duration::from_secs(2))
            .timeout_write(Duration::from_secs(2))
            .build();
        agent
            .post(&url)
            .set("Authorization", &authorization)
            .call()
            .map_err(|source| HostSupervisorError::ShutdownRequest {
                url,
                source: Box::new(source),
            })?;
        Ok(())
    }

    fn wait_or_kill(&mut self, timeout: Duration) -> Result<(), HostSupervisorError> {
        let deadline = Instant::now() + timeout;
        loop {
            if self.child.try_wait()?.is_some() {
                return Ok(());
            }
            let now = Instant::now();
            if now >= deadline {
                return self.kill();
            }
            std::thread::sleep(
                deadline
                    .saturating_duration_since(now)
                    .min(Duration::from_millis(25)),
            );
        }
    }

    fn join_output_threads(&mut self) -> Result<(), HostSupervisorError> {
        join_output_thread(self.stdout_thread.take())?;
        join_output_thread(self.stderr_thread.take())
    }
}

impl Drop for HostSupervisor {
    fn drop(&mut self) {
        if self.stop_completed {
            return;
        }
        if let Err(error) = self.stop(Duration::from_secs(5)) {
            eprintln!("collector_host_supervisor_drop_failed error={error:?}");
        }
    }
}

/// `GET {base_url}/ping` with short timeouts. Used to detect a live PID with a dead event loop.
pub fn probe_host_ping(base_url: &str) -> bool {
    let url = format!("{}/ping", base_url.trim_end_matches('/'));
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_millis(500))
        .timeout_read(Duration::from_millis(500))
        .timeout_write(Duration::from_millis(500))
        .build();
    match agent.get(&url).call() {
        Ok(response) => response.status() == 200,
        Err(_) => false,
    }
}

fn parse_ready_line(line: &str) -> Result<Option<ReadyPayload>, HostSupervisorError> {
    let Some(payload) = line.trim_end().strip_prefix(READY_PREFIX) else {
        return Ok(None);
    };
    Ok(Some(serde_json::from_str(payload)?))
}

fn open_log(path: &Path) -> Result<File, std::io::Error> {
    OpenOptions::new().create(true).append(true).open(path)
}

fn spawn_stdout_tee(
    stdout: ChildStdout,
    mut log: File,
    ready_sender: Sender<Result<ReadyPayload, HostSupervisorError>>,
) -> JoinHandle<Result<(), std::io::Error>> {
    std::thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        let mut line = String::new();
        let mut ready_sent = false;
        loop {
            line.clear();
            let bytes_read = reader.read_line(&mut line)?;
            if bytes_read == 0 {
                if !ready_sent {
                    let _send_result =
                        ready_sender.send(Err(HostSupervisorError::ReadyStreamClosed));
                }
                return log.flush();
            }
            log.write_all(line.as_bytes())?;
            // Flush only until READY (and on EOF below). Per-line flush after that
            // is needless sync I/O under a chatty host.
            if !ready_sent {
                log.flush()?;
            }
            if ready_sent {
                continue;
            }
            match parse_ready_line(&line) {
                Ok(Some(payload)) => {
                    let _send_result = ready_sender.send(Ok(payload));
                    ready_sent = true;
                }
                Ok(None) => {}
                Err(error) => {
                    let _send_result = ready_sender.send(Err(error));
                    ready_sent = true;
                }
            }
        }
    })
}

fn wait_for_ready(
    child: &mut Child,
    receiver: &Receiver<Result<ReadyPayload, HostSupervisorError>>,
    timeout: Duration,
) -> Result<ReadyPayload, HostSupervisorError> {
    let deadline = Instant::now() + timeout;
    loop {
        if let Some(status) = child.try_wait()? {
            return Err(HostSupervisorError::ExitedBeforeReady(status));
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err(HostSupervisorError::ReadyTimeout);
        }
        match receiver.recv_timeout(remaining.min(Duration::from_millis(50))) {
            Ok(result) => return result,
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => {
                return Err(HostSupervisorError::ReadyStreamClosed);
            }
        }
    }
}

fn terminate_spawned_child(
    child: &mut Child,
    stdout_thread: Option<JoinHandle<Result<(), std::io::Error>>>,
    stderr_thread: Option<JoinHandle<Result<(), std::io::Error>>>,
) {
    if let Err(error) = child.kill() {
        eprintln!(
            "collector_host_spawn_cleanup_kill_failed pid={} error={error}",
            child.id()
        );
    }
    if let Err(error) = child.wait() {
        eprintln!(
            "collector_host_spawn_cleanup_wait_failed pid={} error={error}",
            child.id()
        );
    }
    if let Err(error) = join_output_thread(stdout_thread) {
        eprintln!("collector_host_stdout_join_failed error={error:?}");
    }
    if let Err(error) = join_output_thread(stderr_thread) {
        eprintln!("collector_host_stderr_join_failed error={error:?}");
    }
}

fn join_output_thread(
    thread: Option<JoinHandle<Result<(), std::io::Error>>>,
) -> Result<(), HostSupervisorError> {
    let Some(thread) = thread else {
        return Ok(());
    };
    thread
        .join()
        .map_err(|_| HostSupervisorError::OutputThreadPanicked)??;
    Ok(())
}

#[cfg(unix)]
fn signal_sigterm(pid: u32) {
    unsafe extern "C" {
        fn kill(pid: i32, signal: i32) -> i32;
    }
    const SIGTERM: i32 = 15;
    let Ok(pid) = i32::try_from(pid) else {
        eprintln!("collector_host_sigterm_failed pid={pid} error=pid_out_of_range");
        return;
    };
    // SAFETY: this sends SIGTERM only to the exact child process spawned above.
    let result = unsafe { kill(pid, SIGTERM) };
    if result != 0 {
        eprintln!("collector_host_sigterm_failed pid={pid} error=kill_returned_{result}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_host_ready_line() -> Result<(), Box<dyn std::error::Error>> {
        let line = concat!(
            "COLLECTOR_SERVICE_READY ",
            r#"{"baseUrl":"http://127.0.0.1:4123","wsEventsUrl":"ws://127.0.0.1:4123/api/events"}"#
        );

        let ready = parse_ready_line(line)?.ok_or("READY line was not recognized")?;

        assert_eq!(ready.base_url, "http://127.0.0.1:4123");
        assert_eq!(ready.ws_events_url, "ws://127.0.0.1:4123/api/events");
        Ok(())
    }

    #[test]
    fn ignores_non_ready_stdout() -> Result<(), Box<dyn std::error::Error>> {
        assert!(parse_ready_line("ordinary host output")?.is_none());
        Ok(())
    }

    #[test]
    fn rejects_invalid_ready_json() {
        let error = parse_ready_line("COLLECTOR_SERVICE_READY {")
            .expect_err("invalid READY JSON must be rejected");

        assert!(matches!(error, HostSupervisorError::InvalidReady(_)));
    }

    #[test]
    fn probe_host_ping_is_false_for_closed_port() {
        assert!(!probe_host_ping("http://127.0.0.1:1"));
    }
}
