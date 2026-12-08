mod host_runtime;
mod host_supervisor;

use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use host_runtime::{
    find_packaged_host_in_roots, resolve_dev_host_cli, resolve_profile_dirs, HostRuntimeError,
    PackagedHostRuntime,
};
use host_supervisor::{
    probe_host_ping, HostConnection, HostSupervisor, HostSupervisorError,
};
use tauri::Manager;
use thiserror::Error;

struct HostState {
    supervisor: Mutex<Option<HostSupervisor>>,
}

#[derive(Debug, Error)]
enum AppError {
    #[error(transparent)]
    HostRuntime(#[from] HostRuntimeError),
    #[error(transparent)]
    HostSupervisor(#[from] HostSupervisorError),
    #[error(transparent)]
    Tauri(#[from] tauri::Error),
    #[error("host state lock is poisoned")]
    HostStatePoisoned,
    #[error("main window is unavailable")]
    MainWindowUnavailable,
    #[error("path is empty: {name}")]
    EmptyPath { name: &'static str },
    #[error("path is not valid UTF-8: {0}")]
    NonUtf8Path(PathBuf),
    #[error("failed to write {path}: {source}")]
    WriteFile {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },
    #[error("failed to create directory {path}: {source}")]
    CreateDirectory {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },
}

#[tauri::command]
async fn get_host_connection(app: tauri::AppHandle) -> Result<HostConnection, String> {
    // Async command leaves the native UI thread free; blocking spawn/stop runs on the
    // async runtime's blocking pool (READY wait can take tens of seconds).
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<HostState>();
        get_host_connection_inner(&app, &state).map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| format!("host connection task failed: {error}"))?
}

fn get_host_connection_inner(
    app: &tauri::AppHandle,
    state: &HostState,
) -> Result<HostConnection, AppError> {
    // Hold the mutex only for short bookkeeping — never across READY wait or HTTP probe.
    let maybe_running = {
        let mut guard = state
            .supervisor
            .lock()
            .map_err(|_| AppError::HostStatePoisoned)?;
        if let Some(supervisor) = guard.as_mut() {
            if supervisor.is_running()? {
                Some(supervisor.connection().clone())
            } else {
                let dead = guard.take();
                drop(guard);
                drop(dead);
                None
            }
        } else {
            None
        }
    };

    if let Some(connection) = maybe_running {
        if probe_host_ping(&connection.base_url) {
            return Ok(connection);
        }
        let stale = {
            let mut guard = state
                .supervisor
                .lock()
                .map_err(|_| AppError::HostStatePoisoned)?;
            guard.take()
        };
        if let Some(mut supervisor) = stale {
            if let Err(error) = supervisor.stop(Duration::from_secs(5)) {
                eprintln!("collector_host_unhealthy_stop_failed error={error:?}");
            }
        }
    }

    let app_data = app.path().app_data_dir()?;
    let app_config = app.path().app_config_dir()?;
    let profile = resolve_profile_dirs(&app_data, &app_config)?;
    let packaged = resolve_packaged_runtime(app)?;
    let (node_bin, node_cli) = match packaged {
        Some(runtime) => (runtime.node_bin, runtime.node_cli),
        None => (PathBuf::from("node"), resolve_dev_host_cli()?),
    };
    let supervisor =
        HostSupervisor::spawn(&node_bin, &node_cli, &profile.data_dir, &profile.config_dir)?;
    let connection = supervisor.connection().clone();

    let mut guard = state
        .supervisor
        .lock()
        .map_err(|_| AppError::HostStatePoisoned)?;
    if let Some(existing) = guard.as_mut() {
        if existing.is_running()? {
            let existing_connection = existing.connection().clone();
            drop(guard);
            if probe_host_ping(&existing_connection.base_url) {
                // Another caller won the race; keep theirs and discard ours.
                drop(supervisor);
                return Ok(existing_connection);
            }
            let mut guard = state
                .supervisor
                .lock()
                .map_err(|_| AppError::HostStatePoisoned)?;
            let previous = guard.take();
            *guard = Some(supervisor);
            drop(guard);
            drop(previous);
            return Ok(connection);
        }
    }
    *guard = Some(supervisor);
    Ok(connection)
}

#[tauri::command]
fn get_mcp_stdio_command(app: tauri::AppHandle) -> Result<Option<String>, String> {
    get_mcp_stdio_command_inner(&app).map_err(|error| error.to_string())
}

fn get_mcp_stdio_command_inner(app: &tauri::AppHandle) -> Result<Option<String>, AppError> {
    let Some(runtime) = resolve_packaged_runtime(app)? else {
        return Ok(None);
    };
    let command = runtime
        .mcp_command
        .to_str()
        .ok_or_else(|| AppError::NonUtf8Path(runtime.mcp_command.clone()))?;
    Ok(Some(command.to_owned()))
}

#[tauri::command]
fn save_pdf_file(path: String, bytes: Vec<u8>) -> Result<(), String> {
    save_pdf_file_inner(Path::new(&path), &bytes).map_err(|error| error.to_string())
}

fn save_pdf_file_inner(path: &Path, bytes: &[u8]) -> Result<(), AppError> {
    if path.as_os_str().is_empty() {
        return Err(AppError::EmptyPath { name: "path" });
    }
    std::fs::write(path, bytes).map_err(|source| AppError::WriteFile {
        path: path.to_path_buf(),
        source,
    })
}

#[tauri::command]
fn smoke_mark_ready(detail: String) -> Result<(), String> {
    write_smoke_marker(std::env::var_os("COLLECTOR_SMOKE_DIR").as_deref(), &detail)
        .map_err(|error| error.to_string())
}

fn write_smoke_marker(smoke_dir: Option<&OsStr>, detail: &str) -> Result<(), AppError> {
    let Some(smoke_dir) = smoke_dir else {
        return Ok(());
    };
    if smoke_dir.is_empty() {
        return Err(AppError::EmptyPath {
            name: "COLLECTOR_SMOKE_DIR",
        });
    }
    let smoke_dir = PathBuf::from(smoke_dir);
    std::fs::create_dir_all(&smoke_dir).map_err(|source| AppError::CreateDirectory {
        path: smoke_dir.clone(),
        source,
    })?;
    let marker = smoke_dir.join("ready.json");
    std::fs::write(&marker, detail).map_err(|source| AppError::WriteFile {
        path: marker,
        source,
    })
}

fn stop_host(state: &HostState, timeout: Duration) -> Result<(), AppError> {
    let mut guard = state
        .supervisor
        .lock()
        .map_err(|_| AppError::HostStatePoisoned)?;
    let supervisor = guard.take();
    drop(guard);
    if let Some(mut supervisor) = supervisor {
        supervisor.stop(timeout)?;
    }
    Ok(())
}

fn focus_main_window(app: &tauri::AppHandle) -> Result<(), AppError> {
    let window = app
        .get_webview_window("main")
        .ok_or(AppError::MainWindowUnavailable)?;
    window.show()?;
    window.unminimize()?;
    window.set_focus()?;
    Ok(())
}

fn resolve_packaged_runtime(
    app: &tauri::AppHandle,
) -> Result<Option<PackagedHostRuntime>, AppError> {
    // Dev builds (`tauri:dev`, debug_assertions) must use packages/service/dist/host
    // even if a leftover prepare:service-host tree sits under src-tauri/resources/.
    // tauri.conf.dev.json clears bundle.resources, but resource_dir still points at
    // the on-disk tree and would otherwise shadow the workspace CLI.
    if cfg!(debug_assertions) {
        let _ = app;
        Ok(None)
    } else {
        let resource_dir = app.path().resource_dir()?;
        Ok(find_packaged_host_in_roots(&[resource_dir])?)
    }
}

fn run_app() -> Result<(), AppError> {
    #[cfg(desktop)]
    let builder = tauri::Builder::default().plugin(tauri_plugin_single_instance::init(
        |app, _arguments, _cwd| {
            if let Err(error) = focus_main_window(app) {
                eprintln!("collector_single_instance_focus_failed error={error:?}");
            }
        },
    ));
    #[cfg(not(desktop))]
    let builder = tauri::Builder::default();

    let builder = builder
        .manage(HostState {
            supervisor: Mutex::new(None),
        })
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init());
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());

    let app = builder
        .invoke_handler(tauri::generate_handler![
            get_host_connection,
            get_mcp_stdio_command,
            save_pdf_file,
            smoke_mark_ready,
        ])
        .build(tauri::generate_context!())?;
    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            let state = app_handle.state::<HostState>();
            if let Err(error) = stop_host(&state, Duration::from_secs(5)) {
                eprintln!("collector_host_stop_on_exit_failed error={error:?}");
            }
        }
    });
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if let Err(error) = run_app() {
        eprintln!("collector_tauri_run_failed error={error:?}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use tempfile::tempdir;

    use super::*;

    #[test]
    fn smoke_marker_is_noop_without_environment_directory() -> Result<(), Box<dyn std::error::Error>>
    {
        write_smoke_marker(None, "ready")?;
        Ok(())
    }

    #[test]
    fn smoke_marker_writes_ready_json() -> Result<(), Box<dyn std::error::Error>> {
        let root = tempdir()?;

        write_smoke_marker(Some(root.path().as_os_str()), r#"{"painted":true}"#)?;

        assert_eq!(
            std::fs::read_to_string(root.path().join("ready.json"))?,
            r#"{"painted":true}"#
        );
        Ok(())
    }
}
