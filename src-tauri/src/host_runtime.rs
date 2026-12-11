use std::ffi::OsStr;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use thiserror::Error;

const PACKAGED_HOST_DIR: &str = "collector-service-host";
const NODE_SQL_WORKER: &str = "node-sql-worker.mjs";
const MCP_BIN_DIR: &str = "mcp-bin";
const MCP_BIN_STAMP: &str = ".stamp";
const MCP_JS: &str = "collector-mcp.js";
const CLI_JS: &str = "collector-cli.js";

#[cfg(windows)]
const NODE_BINARY: &str = "node.exe";
#[cfg(not(windows))]
const NODE_BINARY: &str = "node";

#[cfg(windows)]
const MCP_COMMAND: &str = "collector-mcp.cmd";
#[cfg(not(windows))]
const MCP_COMMAND: &str = "collector-mcp";

#[cfg(windows)]
const CLI_COMMAND: &str = "collector-cli.cmd";
#[cfg(not(windows))]
const CLI_COMMAND: &str = "collector-cli";

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PackagedHostRuntime {
    pub node_bin: PathBuf,
    pub node_cli: PathBuf,
    pub mcp_command: PathBuf,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProfileDirs {
    pub data_dir: PathBuf,
    pub config_dir: PathBuf,
}

#[derive(Debug, Error)]
pub enum HostRuntimeError {
    #[error("packaged host directory exists but required file is missing: {0}")]
    MissingPackagedFile(PathBuf),
    #[error("development host CLI is missing: {0}")]
    MissingDevHostCli(PathBuf),
    #[error("development MCP CLI is missing: {0}")]
    MissingDevMcpCli(PathBuf),
    #[error("profile override {name} is empty")]
    EmptyProfileOverride { name: &'static str },
    #[error("failed to sync standalone MCP bin at {path}: {source}")]
    SyncMcpBin {
        path: PathBuf,
        #[source]
        source: io::Error,
    },
}

pub fn find_packaged_host_in_roots(
    roots: &[PathBuf],
) -> Result<Option<PackagedHostRuntime>, HostRuntimeError> {
    for root in roots {
        let direct = root.join(PACKAGED_HOST_DIR);
        let nested = root.join("resources").join(PACKAGED_HOST_DIR);
        for host_dir in [direct, nested] {
            if !host_dir.is_dir() {
                continue;
            }
            let node_cli_path = host_dir.join("cli.js");
            let node_bin_path = host_dir.join(NODE_BINARY);
            let mcp_path = host_dir.join(MCP_COMMAND);
            // Placeholder host dir (no cli yet) is absent; half-built tree fails hard.
            if !node_cli_path.is_file() {
                if node_bin_path.is_file() || mcp_path.is_file() {
                    return Err(HostRuntimeError::MissingPackagedFile(node_cli_path));
                }
                continue;
            }
            let node_cli = require_packaged_file(&node_cli_path)?;
            let node_bin = require_packaged_file(&node_bin_path)?;
            let mcp_command = require_packaged_file(&host_dir.join(MCP_COMMAND))?;
            let _worker = require_packaged_file(&host_dir.join(NODE_SQL_WORKER))?;
            let _mermaid = require_packaged_file(
                &host_dir
                    .join("node_modules")
                    .join("mermaid")
                    .join("dist")
                    .join("mermaid.min.js"),
            )?;
            let _golos = require_packaged_file(
                &host_dir
                    .join("node_modules")
                    .join("@fontsource")
                    .join("golos-text")
                    .join("package.json"),
            )?;
            let _katex = require_packaged_file(
                &host_dir
                    .join("node_modules")
                    .join("katex")
                    .join("package.json"),
            )?;
            #[cfg(windows)]
            let ytdlp_name = "yt-dlp.exe";
            #[cfg(not(windows))]
            let ytdlp_name = "yt-dlp";
            #[cfg(windows)]
            let ffmpeg_name = "ffmpeg.exe";
            #[cfg(not(windows))]
            let ffmpeg_name = "ffmpeg";
            let _ytdlp = require_packaged_file(&host_dir.join("bin").join(ytdlp_name))?;
            let _ffmpeg = require_packaged_file(&host_dir.join("bin").join(ffmpeg_name))?;
            return Ok(Some(PackagedHostRuntime {
                node_bin,
                node_cli,
                mcp_command,
            }));
        }
    }
    Ok(None)
}

pub fn resolve_dev_host_cli() -> Result<PathBuf, HostRuntimeError> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("packages")
        .join("service")
        .join("dist")
        .join("host")
        .join("cli.js");
    if path.is_file() {
        Ok(path)
    } else {
        Err(HostRuntimeError::MissingDevHostCli(path))
    }
}

pub fn resolve_dev_mcp_cli() -> Result<PathBuf, HostRuntimeError> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("packages")
        .join("mcp")
        .join("dist")
        .join("main.js");
    if path.is_file() {
        Ok(path)
    } else {
        Err(HostRuntimeError::MissingDevMcpCli(path))
    }
}

/// True when the packaged host lives on an ephemeral mount (AppImage / DMG / AppTranslocation).
pub fn is_ephemeral_packaged_path(
    path: &Path,
    appimage: Option<&OsStr>,
    appdir: Option<&OsStr>,
) -> bool {
    if appimage.is_some_and(|value| !value.is_empty()) {
        return true;
    }
    if appdir.is_some_and(|value| !value.is_empty()) {
        return true;
    }
    let text = path.to_string_lossy();
    text.contains("/.mount_")
        || text.contains("/appimage_extracted_")
        || text.contains("/Volumes/")
        || text.contains("/AppTranslocation/")
}

pub fn is_ephemeral_packaged_runtime(runtime: &PackagedHostRuntime) -> bool {
    is_ephemeral_packaged_path(
        &runtime.mcp_command,
        std::env::var_os("APPIMAGE").as_deref(),
        std::env::var_os("APPDIR").as_deref(),
    )
}

/// Copy standalone node + MCP/CLI wrappers into `<data_dir>/mcp-bin` when needed.
/// Returns the stable path to `collector-mcp` (or `.cmd` on Windows).
pub fn sync_standalone_mcp_bin(
    runtime: &PackagedHostRuntime,
    data_dir: &Path,
    version: &str,
) -> Result<PathBuf, HostRuntimeError> {
    let host_dir = runtime
        .mcp_command
        .parent()
        .ok_or_else(|| HostRuntimeError::MissingPackagedFile(runtime.mcp_command.clone()))?;
    let mcp_js = require_packaged_file(&host_dir.join(MCP_JS))?;
    let cli_js = require_packaged_file(&host_dir.join(CLI_JS))?;
    let mcp_wrapper = require_packaged_file(&host_dir.join(MCP_COMMAND))?;
    let cli_wrapper = require_packaged_file(&host_dir.join(CLI_COMMAND))?;
    let node_bin = require_packaged_file(&runtime.node_bin)?;

    let mcp_js_len = fs::metadata(&mcp_js)
        .map_err(|source| HostRuntimeError::SyncMcpBin {
            path: mcp_js.clone(),
            source,
        })?
        .len();
    let stamp_body = format!("{version}\n{mcp_js_len}\n");

    let out_dir = data_dir.join(MCP_BIN_DIR);
    let stamp_path = out_dir.join(MCP_BIN_STAMP);
    let out_mcp = out_dir.join(MCP_COMMAND);
    let current_stamp = fs::read_to_string(&stamp_path).unwrap_or_default();
    if current_stamp == stamp_body
        && out_mcp.is_file()
        && out_dir.join(NODE_BINARY).is_file()
        && out_dir.join(MCP_JS).is_file()
    {
        return Ok(out_mcp);
    }

    fs::create_dir_all(&out_dir).map_err(|source| HostRuntimeError::SyncMcpBin {
        path: out_dir.clone(),
        source,
    })?;

    atomic_copy_file(&node_bin, &out_dir.join(NODE_BINARY))?;
    atomic_copy_file(&mcp_js, &out_dir.join(MCP_JS))?;
    atomic_copy_file(&cli_js, &out_dir.join(CLI_JS))?;
    atomic_copy_file(&mcp_wrapper, &out_mcp)?;
    atomic_copy_file(&cli_wrapper, &out_dir.join(CLI_COMMAND))?;

    #[cfg(unix)]
    {
        set_executable(&out_dir.join(NODE_BINARY))?;
        set_executable(&out_mcp)?;
        set_executable(&out_dir.join(CLI_COMMAND))?;
    }

    let stamp_tmp = out_dir.join(".stamp.tmp");
    fs::write(&stamp_tmp, &stamp_body).map_err(|source| HostRuntimeError::SyncMcpBin {
        path: stamp_tmp.clone(),
        source,
    })?;
    fs::rename(&stamp_tmp, &stamp_path).map_err(|source| HostRuntimeError::SyncMcpBin {
        path: stamp_path.clone(),
        source,
    })?;

    Ok(out_mcp)
}

fn atomic_copy_file(src: &Path, dest: &Path) -> Result<(), HostRuntimeError> {
    let file_name = dest
        .file_name()
        .ok_or_else(|| HostRuntimeError::MissingPackagedFile(dest.to_path_buf()))?;
    let tmp = dest.with_file_name(format!(
        ".{}.tmp",
        file_name.to_string_lossy()
    ));
    fs::copy(src, &tmp).map_err(|source| HostRuntimeError::SyncMcpBin {
        path: tmp.clone(),
        source,
    })?;
    fs::rename(&tmp, dest).map_err(|source| HostRuntimeError::SyncMcpBin {
        path: dest.to_path_buf(),
        source,
    })?;
    Ok(())
}

#[cfg(unix)]
fn set_executable(path: &Path) -> Result<(), HostRuntimeError> {
    use std::os::unix::fs::PermissionsExt;
    let mut perms = fs::metadata(path)
        .map_err(|source| HostRuntimeError::SyncMcpBin {
            path: path.to_path_buf(),
            source,
        })?
        .permissions();
    perms.set_mode(0o755);
    fs::set_permissions(path, perms).map_err(|source| HostRuntimeError::SyncMcpBin {
        path: path.to_path_buf(),
        source,
    })
}

pub fn resolve_profile_dirs(
    app_data: &Path,
    app_config: &Path,
) -> Result<ProfileDirs, HostRuntimeError> {
    resolve_profile_dirs_with_overrides(
        app_data,
        app_config,
        std::env::var_os("COLLECTOR_DATA_DIR").as_deref(),
        std::env::var_os("COLLECTOR_CONFIG_DIR").as_deref(),
    )
}

fn resolve_profile_dirs_with_overrides(
    app_data: &Path,
    app_config: &Path,
    data_override: Option<&OsStr>,
    config_override: Option<&OsStr>,
) -> Result<ProfileDirs, HostRuntimeError> {
    let data_dir = resolve_profile_dir(app_data, data_override, "COLLECTOR_DATA_DIR")?;
    let config_dir = resolve_profile_dir(app_config, config_override, "COLLECTOR_CONFIG_DIR")?;
    Ok(ProfileDirs {
        data_dir,
        config_dir,
    })
}

fn require_packaged_file(path: &Path) -> Result<PathBuf, HostRuntimeError> {
    if path.is_file() {
        Ok(path.to_path_buf())
    } else {
        Err(HostRuntimeError::MissingPackagedFile(path.to_path_buf()))
    }
}

fn resolve_profile_dir(
    app_base: &Path,
    override_value: Option<&OsStr>,
    override_name: &'static str,
) -> Result<PathBuf, HostRuntimeError> {
    match override_value {
        Some(value) if value.is_empty() => Err(HostRuntimeError::EmptyProfileOverride {
            name: override_name,
        }),
        Some(value) => Ok(PathBuf::from(value)),
        None => Ok(app_base.join("collector")),
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use tempfile::tempdir;

    use super::*;

    fn create_packaged_host(host_dir: &Path) -> Result<(), Box<dyn std::error::Error>> {
        fs::create_dir_all(host_dir)?;
        fs::write(host_dir.join("cli.js"), b"// host")?;
        fs::write(host_dir.join(NODE_BINARY), b"node")?;
        fs::write(host_dir.join(MCP_COMMAND), b"#!/bin/sh\n")?;
        fs::write(host_dir.join(CLI_COMMAND), b"#!/bin/sh\n")?;
        fs::write(host_dir.join(MCP_JS), b"// mcp bundle\n")?;
        fs::write(host_dir.join(CLI_JS), b"// cli bundle\n")?;
        fs::write(host_dir.join(NODE_SQL_WORKER), b"export {};\n")?;
        fs::create_dir_all(
            host_dir
                .join("node_modules")
                .join("mermaid")
                .join("dist"),
        )?;
        fs::write(
            host_dir
                .join("node_modules")
                .join("mermaid")
                .join("dist")
                .join("mermaid.min.js"),
            b"/* mermaid */",
        )?;
        fs::create_dir_all(
            host_dir
                .join("node_modules")
                .join("@fontsource")
                .join("golos-text"),
        )?;
        fs::write(
            host_dir
                .join("node_modules")
                .join("@fontsource")
                .join("golos-text")
                .join("package.json"),
            br#"{"name":"@fontsource/golos-text"}"#,
        )?;
        fs::create_dir_all(host_dir.join("node_modules").join("katex"))?;
        fs::write(
            host_dir
                .join("node_modules")
                .join("katex")
                .join("package.json"),
            br#"{"name":"katex"}"#,
        )?;
        fs::create_dir_all(host_dir.join("bin"))?;
        #[cfg(windows)]
        {
            fs::write(host_dir.join("bin").join("yt-dlp.exe"), b"yt")?;
            fs::write(host_dir.join("bin").join("ffmpeg.exe"), b"ff")?;
        }
        #[cfg(not(windows))]
        {
            fs::write(host_dir.join("bin").join("yt-dlp"), b"yt")?;
            fs::write(host_dir.join("bin").join("ffmpeg"), b"ff")?;
        }
        Ok(())
    }

    #[test]
    fn finds_packaged_host_directly_below_root() -> Result<(), Box<dyn std::error::Error>> {
        let root = tempdir()?;
        let host_dir = root.path().join(PACKAGED_HOST_DIR);
        create_packaged_host(&host_dir)?;

        let runtime = find_packaged_host_in_roots(&[root.path().to_path_buf()])?
            .ok_or("packaged host was not found")?;

        assert_eq!(runtime.node_cli, host_dir.join("cli.js"));
        assert_eq!(runtime.node_bin, host_dir.join(NODE_BINARY));
        assert_eq!(runtime.mcp_command, host_dir.join(MCP_COMMAND));
        Ok(())
    }

    #[test]
    fn finds_packaged_host_in_resources_layout() -> Result<(), Box<dyn std::error::Error>> {
        let root = tempdir()?;
        let host_dir = root.path().join("resources").join(PACKAGED_HOST_DIR);
        create_packaged_host(&host_dir)?;

        let runtime = find_packaged_host_in_roots(&[root.path().to_path_buf()])?
            .ok_or("packaged host was not found")?;

        assert_eq!(runtime.node_cli, host_dir.join("cli.js"));
        Ok(())
    }

    #[test]
    fn returns_none_when_packaged_host_directory_is_absent(
    ) -> Result<(), Box<dyn std::error::Error>> {
        let root = tempdir()?;

        let runtime = find_packaged_host_in_roots(&[root.path().to_path_buf()])?;

        assert_eq!(runtime, None);
        Ok(())
    }

    #[test]
    fn returns_none_for_empty_placeholder_host_directory(
    ) -> Result<(), Box<dyn std::error::Error>> {
        let root = tempdir()?;
        let host_dir = root.path().join(PACKAGED_HOST_DIR);
        fs::create_dir_all(&host_dir)?;
        fs::write(host_dir.join(".gitkeep"), b"")?;

        let runtime = find_packaged_host_in_roots(&[root.path().to_path_buf()])?;

        assert_eq!(runtime, None);
        Ok(())
    }

    #[test]
    fn errors_when_packaged_cli_is_missing() -> Result<(), Box<dyn std::error::Error>> {
        let root = tempdir()?;
        let host_dir = root.path().join(PACKAGED_HOST_DIR);
        fs::create_dir_all(&host_dir)?;
        fs::write(host_dir.join(NODE_BINARY), b"node")?;
        fs::write(host_dir.join(MCP_COMMAND), b"mcp")?;

        let error = find_packaged_host_in_roots(&[root.path().to_path_buf()])
            .expect_err("missing cli.js must be an error");

        assert!(matches!(
            error,
            HostRuntimeError::MissingPackagedFile(path) if path == host_dir.join("cli.js")
        ));
        Ok(())
    }

    #[test]
    fn errors_when_packaged_node_is_missing() -> Result<(), Box<dyn std::error::Error>> {
        let root = tempdir()?;
        let host_dir = root.path().join(PACKAGED_HOST_DIR);
        fs::create_dir_all(&host_dir)?;
        fs::write(host_dir.join("cli.js"), b"// host")?;
        fs::write(host_dir.join(MCP_COMMAND), b"mcp")?;
        fs::write(host_dir.join(NODE_SQL_WORKER), b"export {};\n")?;

        let error = find_packaged_host_in_roots(&[root.path().to_path_buf()])
            .expect_err("missing bundled Node must be an error");

        assert!(matches!(
            error,
            HostRuntimeError::MissingPackagedFile(path) if path == host_dir.join(NODE_BINARY)
        ));
        Ok(())
    }

    #[test]
    fn errors_when_packaged_sql_worker_is_missing() -> Result<(), Box<dyn std::error::Error>> {
        let root = tempdir()?;
        let host_dir = root.path().join(PACKAGED_HOST_DIR);
        fs::create_dir_all(&host_dir)?;
        fs::write(host_dir.join("cli.js"), b"// host")?;
        fs::write(host_dir.join(NODE_BINARY), b"node")?;
        fs::write(host_dir.join(MCP_COMMAND), b"mcp")?;

        let error = find_packaged_host_in_roots(&[root.path().to_path_buf()])
            .expect_err("missing node-sql-worker.mjs must be an error");

        assert!(matches!(
            error,
            HostRuntimeError::MissingPackagedFile(path) if path == host_dir.join(NODE_SQL_WORKER)
        ));
        Ok(())
    }

    #[test]
    fn resolves_default_profile_directories() -> Result<(), Box<dyn std::error::Error>> {
        let root = tempdir()?;
        let app_data = root.path().join("data");
        let app_config = root.path().join("config");

        let dirs = resolve_profile_dirs_with_overrides(&app_data, &app_config, None, None)?;

        assert_eq!(dirs.data_dir, app_data.join("collector"));
        assert_eq!(dirs.config_dir, app_config.join("collector"));
        Ok(())
    }

    #[test]
    fn resolves_profile_directory_overrides() -> Result<(), Box<dyn std::error::Error>> {
        let root = tempdir()?;
        let data_override = root.path().join("custom-data");
        let config_override = root.path().join("custom-config");

        let dirs = resolve_profile_dirs_with_overrides(
            root.path(),
            root.path(),
            Some(data_override.as_os_str()),
            Some(config_override.as_os_str()),
        )?;

        assert_eq!(dirs.data_dir, data_override);
        assert_eq!(dirs.config_dir, config_override);
        Ok(())
    }

    #[test]
    fn rejects_empty_profile_override() -> Result<(), Box<dyn std::error::Error>> {
        let root = tempdir()?;

        let error = resolve_profile_dirs_with_overrides(
            root.path(),
            root.path(),
            Some(OsStr::new("")),
            None,
        )
        .expect_err("empty override must be rejected");

        assert!(matches!(
            error,
            HostRuntimeError::EmptyProfileOverride {
                name: "COLLECTOR_DATA_DIR"
            }
        ));
        Ok(())
    }

    #[test]
    fn resolves_mcp_wrapper_from_packaged_host() -> Result<(), Box<dyn std::error::Error>> {
        let root = tempdir()?;
        let host_dir = root.path().join(PACKAGED_HOST_DIR);
        create_packaged_host(&host_dir)?;

        let command = require_packaged_file(&host_dir.join(MCP_COMMAND))?;

        assert_eq!(command, host_dir.join(MCP_COMMAND));
        Ok(())
    }

    #[test]
    fn detects_ephemeral_appimage_and_volumes() {
        assert!(is_ephemeral_packaged_path(
            Path::new("/opt/Collector/resources/collector-service-host/collector-mcp"),
            Some(OsStr::new("/home/user/Collector.AppImage")),
            None,
        ));
        assert!(is_ephemeral_packaged_path(
            Path::new("/tmp/.mount_CollecXXXX/usr/lib/Collector/resources/collector-service-host/collector-mcp"),
            None,
            None,
        ));
        assert!(is_ephemeral_packaged_path(
            Path::new("/tmp/appimage_extracted_123/usr/lib/Collector/resources/collector-service-host/collector-mcp"),
            None,
            None,
        ));
        assert!(is_ephemeral_packaged_path(
            Path::new("/Volumes/Collector/Collector.app/Contents/Resources/collector-service-host/collector-mcp"),
            None,
            None,
        ));
        assert!(is_ephemeral_packaged_path(
            Path::new("/private/var/folders/xx/AppTranslocation/abc/Collector.app/Contents/Resources/collector-service-host/collector-mcp"),
            None,
            None,
        ));
        assert!(!is_ephemeral_packaged_path(
            Path::new("/usr/lib/Collector/resources/collector-service-host/collector-mcp"),
            None,
            None,
        ));
        assert!(!is_ephemeral_packaged_path(
            Path::new("/Applications/Collector.app/Contents/Resources/collector-service-host/collector-mcp"),
            None,
            None,
        ));
    }

    #[test]
    fn syncs_standalone_mcp_bin_once_per_version() -> Result<(), Box<dyn std::error::Error>> {
        let root = tempdir()?;
        let host_dir = root.path().join(PACKAGED_HOST_DIR);
        create_packaged_host(&host_dir)?;
        let runtime = find_packaged_host_in_roots(&[root.path().to_path_buf()])?
            .ok_or("packaged host was not found")?;
        let data_dir = root.path().join("data");

        let first = sync_standalone_mcp_bin(&runtime, &data_dir, "0.1.40")?;
        assert_eq!(first, data_dir.join(MCP_BIN_DIR).join(MCP_COMMAND));
        assert!(data_dir.join(MCP_BIN_DIR).join(NODE_BINARY).is_file());
        assert!(data_dir.join(MCP_BIN_DIR).join(MCP_JS).is_file());
        let stamp_after_first = fs::read_to_string(data_dir.join(MCP_BIN_DIR).join(MCP_BIN_STAMP))?;

        // Same version → stamp unchanged (skip rewrite).
        let second = sync_standalone_mcp_bin(&runtime, &data_dir, "0.1.40")?;
        assert_eq!(second, first);
        assert_eq!(
            fs::read_to_string(data_dir.join(MCP_BIN_DIR).join(MCP_BIN_STAMP))?,
            stamp_after_first
        );

        // New version → stamp updates.
        fs::write(host_dir.join(MCP_JS), b"// mcp bundle v2\n")?;
        let third = sync_standalone_mcp_bin(&runtime, &data_dir, "0.1.41")?;
        assert_eq!(third, first);
        let stamp_after_third = fs::read_to_string(data_dir.join(MCP_BIN_DIR).join(MCP_BIN_STAMP))?;
        assert_ne!(stamp_after_third, stamp_after_first);
        assert!(stamp_after_third.starts_with("0.1.41\n"));
        Ok(())
    }
}
