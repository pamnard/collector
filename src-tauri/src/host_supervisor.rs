use std::fs::{File, OpenOptions};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use thiserror::Error;

const READY_PREFIX: &str = "COLLECTOR_SERVICE_READY ";
const HANDSHAKE_PREFIX: &str = "COLLECTOR_SUPERVISOR_HANDSHAKE ";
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
    #[error("host output thread panicked")]
    OutputThreadPanicked,
    #[error("failed to generate ephemeral host token: {0}")]
    TokenGeneration(String),
}

pub struct HostSupervisor {
    child: Child,
    child_stdin: Option<ChildStdin>,
    connection: HostConnection,
    stdout_thread: Option<JoinHandle<Result<(), std::io::Error>>>,
    stderr_thread: Option<JoinHandle<Result<(), std::io::Error>>>,
    /// Set after a completed `stop` so `Drop` does not run shutdown twice.
    stop_completed: bool,
}

/// A console child of the GUI app would otherwise open its own console window.
#[cfg(windows)]
fn hide_console_window(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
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

        let token = generate_ephemeral_token()?;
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
            .env_remove("NODE_OPTIONS")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        if !cfg!(debug_assertions) {
            cmd.env_remove("COLLECTOR_TEST_AGENT_IPC_PATH");
        }
        // Packaged better-sqlite3 / sharp / host_os_native resolve next to cli.js.
        if let Some(cli_dir) = node_cli.parent() {
            cmd.current_dir(cli_dir);
        }
        #[cfg(windows)]
        hide_console_window(&mut cmd);
        let mut child = cmd.spawn()?;

        let mut child_stdin = match child.stdin.take() {
            Some(stdin) => stdin,
            None => {
                terminate_spawned_child(&mut child, None, None);
                return Err(std::io::Error::other("host stdin was not piped").into());
            }
        };
        let stdout = match child.stdout.take() {
            Some(stdout) => stdout,
            None => {
                drop(child_stdin);
                terminate_spawned_child(&mut child, None, None);
                return Err(std::io::Error::other("host stdout was not piped").into());
            }
        };
        let stderr = match child.stderr.take() {
            Some(stderr) => stderr,
            None => {
                drop(child_stdin);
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

        let handshake_line = format!(
            "{HANDSHAKE_PREFIX}{}\n",
            serde_json::json!({ "version": 1, "token": token })
        );
        if let Err(error) = child_stdin
            .write_all(handshake_line.as_bytes())
            .and_then(|()| child_stdin.flush())
        {
            drop(child_stdin);
            terminate_spawned_child(&mut child, stdout_thread, stderr_thread);
            return Err(error.into());
        }

        let ready = match wait_for_ready(&mut child, &ready_receiver, READY_TIMEOUT) {
            Ok(payload) => payload,
            Err(error) => {
                drop(child_stdin);
                terminate_spawned_child(&mut child, stdout_thread, stderr_thread);
                return Err(error);
            }
        };

        Ok(Self {
            child,
            child_stdin: Some(child_stdin),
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
        // Closing parent stdin triggers clean shutdown (`supervisor-eof`) in the host.
        drop(self.child_stdin.take());
        if self.child.try_wait()?.is_some() {
            self.join_output_threads()?;
            self.stop_completed = true;
            return Ok(());
        }

        let grace = timeout.min(Duration::from_secs(2));
        if self.wait_until(grace)? {
            self.join_output_threads()?;
            self.stop_completed = true;
            return Ok(());
        }

        #[cfg(unix)]
        signal_sigterm(self.child.id());
        self.wait_or_kill(timeout.saturating_sub(grace))?;
        self.join_output_threads()?;
        self.stop_completed = true;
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

    fn wait_until(&mut self, timeout: Duration) -> Result<bool, HostSupervisorError> {
        let deadline = Instant::now() + timeout;
        loop {
            if self.child.try_wait()?.is_some() {
                return Ok(true);
            }
            let now = Instant::now();
            if now >= deadline {
                return Ok(false);
            }
            std::thread::sleep(
                deadline
                    .saturating_duration_since(now)
                    .min(Duration::from_millis(25)),
            );
        }
    }

    fn wait_or_kill(&mut self, timeout: Duration) -> Result<(), HostSupervisorError> {
        if self.wait_until(timeout)? {
            return Ok(());
        }
        self.kill()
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

fn generate_ephemeral_token() -> Result<String, HostSupervisorError> {
    let mut bytes = [0u8; 32];
    fill_random_bytes(&mut bytes)?;
    let mut hex = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        use std::fmt::Write as _;
        let _ = write!(hex, "{byte:02x}");
    }
    Ok(hex)
}

#[cfg(unix)]
fn fill_random_bytes(buf: &mut [u8]) -> Result<(), HostSupervisorError> {
    let mut file = File::open("/dev/urandom")
        .map_err(|err| HostSupervisorError::TokenGeneration(err.to_string()))?;
    file.read_exact(buf)
        .map_err(|err| HostSupervisorError::TokenGeneration(err.to_string()))?;
    Ok(())
}

#[cfg(windows)]
fn fill_random_bytes(buf: &mut [u8]) -> Result<(), HostSupervisorError> {
    #[link(name = "bcrypt")]
    unsafe extern "system" {
        fn BCryptGenRandom(
            h_algorithm: *mut core::ffi::c_void,
            pb_buffer: *mut u8,
            cb_buffer: u32,
            dw_flags: u32,
        ) -> i32;
    }
    const BCRYPT_USE_SYSTEM_PREFERRED_RNG: u32 = 0x0000_0002;
    let Ok(len) = u32::try_from(buf.len()) else {
        return Err(HostSupervisorError::TokenGeneration(
            "buffer too large".to_owned(),
        ));
    };
    // SAFETY: valid mutable buffer of `len` bytes with system-preferred RNG flag.
    let status = unsafe {
        BCryptGenRandom(
            core::ptr::null_mut(),
            buf.as_mut_ptr(),
            len,
            BCRYPT_USE_SYSTEM_PREFERRED_RNG,
        )
    };
    if status < 0 {
        return Err(HostSupervisorError::TokenGeneration(format!(
            "BCryptGenRandom failed: {status}"
        )));
    }
    Ok(())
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
            if !ready_sent {
                match parse_ready_line(&line) {
                    Ok(Some(payload)) => {
                        let _send_result = ready_sender.send(Ok(payload));
                        ready_sent = true;
                        // Keep internal READY endpoints out of the on-disk log.
                        continue;
                    }
                    Ok(None) => {}
                    Err(error) => {
                        let _send_result = ready_sender.send(Err(error));
                        ready_sent = true;
                        continue;
                    }
                }
            }
            log.write_all(line.as_bytes())?;
            if !ready_sent {
                log.flush()?;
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

    #[cfg(windows)]
    #[test]
    fn host_child_gets_no_console_window() -> Result<(), Box<dyn std::error::Error>> {
        use std::os::windows::process::CommandExt;

        const ROLE_ENV: &str = "COLLECTOR_TEST_CONSOLE_ROLE";
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        const NO_WINDOW: &str = "console-window=none";
        const HAS_WINDOW: &str = "console-window=present";

        #[link(name = "kernel32")]
        unsafe extern "system" {
            fn GetConsoleWindow() -> *mut std::ffi::c_void;
        }

        fn rerun(role: &str) -> std::io::Result<Command> {
            let mut cmd = Command::new(std::env::current_exe()?);
            cmd.args([
                "--exact",
                "host_supervisor::tests::host_child_gets_no_console_window",
                "--nocapture",
            ])
            .env(ROLE_ENV, role);
            Ok(cmd)
        }

        fn output_of(cmd: &mut Command) -> Result<String, Box<dyn std::error::Error>> {
            let output = cmd.output()?;
            let stdout = String::from_utf8(output.stdout)?;
            if !output.status.success() {
                return Err(format!(
                    "console probe failed ({}): {stdout}{}",
                    output.status,
                    String::from_utf8_lossy(&output.stderr)
                )
                .into());
            }
            Ok(stdout)
        }

        // SAFETY: GetConsoleWindow takes no arguments and has no preconditions.
        let has_window = !unsafe { GetConsoleWindow() }.is_null();
        let report = if has_window { HAS_WINDOW } else { NO_WINDOW };

        match std::env::var(ROLE_ENV).as_deref() {
            Ok("child") => println!("{report}"),
            Ok("parent") => {
                assert!(!has_window, "detached parent must have no console");
                let mut child = rerun("child")?;
                hide_console_window(&mut child);
                println!("{}", output_of(&mut child)?);
            }
            Ok(other) => return Err(format!("unknown console probe role: {other}").into()),
            Err(std::env::VarError::NotUnicode(value)) => {
                return Err(format!("invalid console probe role: {value:?}").into());
            }
            Err(std::env::VarError::NotPresent) => {
                // A detached parent has no console, like the GUI collector.exe.
                let mut parent = rerun("parent")?;
                parent.creation_flags(DETACHED_PROCESS);
                let stdout = output_of(&mut parent)?;
                assert!(
                    stdout.contains(NO_WINDOW),
                    "host child must start without a console window: {stdout}"
                );
            }
        }
        Ok(())
    }

    #[test]
    fn generates_distinct_64_char_hex_tokens() -> Result<(), Box<dyn std::error::Error>> {
        let a = generate_ephemeral_token()?;
        let b = generate_ephemeral_token()?;
        assert_eq!(a.len(), 64);
        assert_eq!(b.len(), 64);
        assert_ne!(a, b);
        Ok(())
    }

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
