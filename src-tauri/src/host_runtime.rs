use std::ffi::OsStr;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use thiserror::Error;

const PACKAGED_HOST_DIR: &str = "collector-service-host";
const VERBATIM_PREFIX: &[u8] = br"\\?\";
const NODE_SQL_WORKER: &str = "node-sql-worker.mjs";
const NODE_SHARP_WORKER: &str = "node-sharp-worker.mjs";
const HOST_OS_NATIVE: &str = "host_os_native.node";
const CLI_RUNTIME_DIR: &str = "cli-runtime";
const LEGACY_MCP_BIN_DIR: &str = "mcp-bin";
const MCP_BIN_STAMP: &str = ".stamp";
const MCP_JS: &str = "collector-mcp.js";
const CLI_JS: &str = "collector-cli.js";
const SHIM_BIN_DIR_ENV: &str = "COLLECTOR_SHIM_BIN_DIR";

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
    #[error("packaged host root cannot be converted from a verbatim path: {0}")]
    UnsupportedPackagedPath(PathBuf),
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
        // Node cannot resolve a main module given as a Windows verbatim path.
        let root = dunce::simplified(root);
        if root
            .as_os_str()
            .as_encoded_bytes()
            .starts_with(VERBATIM_PREFIX)
        {
            return Err(HostRuntimeError::UnsupportedPackagedPath(
                root.to_path_buf(),
            ));
        }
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
            let _sharp_worker = require_packaged_file(&host_dir.join(NODE_SHARP_WORKER))?;
            let _os_native = require_packaged_file(&host_dir.join(HOST_OS_NATIVE))?;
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

pub fn resolve_user_shim_bin_dir() -> Result<PathBuf, HostRuntimeError> {
    if let Some(override_dir) = std::env::var_os(SHIM_BIN_DIR_ENV) {
        if !override_dir.is_empty() {
            return Ok(PathBuf::from(override_dir));
        }
    }
    #[cfg(windows)]
    {
        let base = std::env::var_os("LOCALAPPDATA")
            .filter(|v| !v.is_empty())
            .ok_or_else(|| HostRuntimeError::SyncMcpBin {
                path: PathBuf::from("LOCALAPPDATA"),
                source: io::Error::new(io::ErrorKind::NotFound, "LOCALAPPDATA is not set"),
            })?;
        return Ok(PathBuf::from(base).join("Programs").join("Collector").join("bin"));
    }
    #[cfg(not(windows))]
    {
        let home = std::env::var_os("HOME")
            .filter(|v| !v.is_empty())
            .ok_or_else(|| HostRuntimeError::SyncMcpBin {
                path: PathBuf::from("HOME"),
                source: io::Error::new(io::ErrorKind::NotFound, "HOME is not set"),
            })?;
        Ok(PathBuf::from(home).join(".local").join("bin"))
    }
}

/// Sync standalone node + MCP/CLI bundles into `<cache_dir>/cli-runtime` and
/// write stable user-facing wrappers `collector-mcp` + `collector-cli` into `shim_bin_dir`.
/// Removes any legacy `<data_dir>/mcp-bin` directory.
pub fn sync_standalone_agent_bins(
    runtime: &PackagedHostRuntime,
    cache_dir: &Path,
    shim_bin_dir: &Path,
    legacy_data_dir: Option<&Path>,
    version: &str,
) -> Result<PathBuf, HostRuntimeError> {
    if let Some(data_dir) = legacy_data_dir {
        let legacy_dir = data_dir.join(LEGACY_MCP_BIN_DIR);
        if legacy_dir.exists() {
            let _ = fs::remove_dir_all(legacy_dir);
        }
    }

    let host_dir = runtime
        .mcp_command
        .parent()
        .ok_or_else(|| HostRuntimeError::MissingPackagedFile(runtime.mcp_command.clone()))?;
    let mcp_js = require_packaged_file(&host_dir.join(MCP_JS))?;
    let cli_js = require_packaged_file(&host_dir.join(CLI_JS))?;
    let node_bin = require_packaged_file(&runtime.node_bin)?;

    let mcp_js_len = fs::metadata(&mcp_js)
        .map_err(|source| HostRuntimeError::SyncMcpBin {
            path: mcp_js.clone(),
            source,
        })?
        .len();
    let cli_js_len = fs::metadata(&cli_js)
        .map_err(|source| HostRuntimeError::SyncMcpBin {
            path: cli_js.clone(),
            source,
        })?
        .len();

    let runtime_dir = cache_dir.join(CLI_RUNTIME_DIR);
    let runtime_node = runtime_dir.join(NODE_BINARY);
    let runtime_mcp_js = runtime_dir.join(MCP_JS);
    let runtime_cli_js = runtime_dir.join(CLI_JS);
    let shim_mcp = shim_bin_dir.join(MCP_COMMAND);
    let shim_cli = shim_bin_dir.join(CLI_COMMAND);

    let stamp_body = format!(
        "{version}\n{mcp_js_len}\n{cli_js_len}\n{}\n",
        runtime_dir.display()
    );
    let stamp_path = runtime_dir.join(MCP_BIN_STAMP);
    let current_stamp = fs::read_to_string(&stamp_path).unwrap_or_default();
    if current_stamp == stamp_body
        && runtime_node.is_file()
        && runtime_mcp_js.is_file()
        && runtime_cli_js.is_file()
        && shim_mcp.is_file()
        && shim_cli.is_file()
    {
        return Ok(shim_mcp);
    }

    fs::create_dir_all(&runtime_dir).map_err(|source| HostRuntimeError::SyncMcpBin {
        path: runtime_dir.clone(),
        source,
    })?;
    fs::create_dir_all(shim_bin_dir).map_err(|source| HostRuntimeError::SyncMcpBin {
        path: shim_bin_dir.to_path_buf(),
        source,
    })?;

    atomic_copy_file(&node_bin, &runtime_node)?;
    atomic_copy_file(&mcp_js, &runtime_mcp_js)?;
    atomic_copy_file(&cli_js, &runtime_cli_js)?;

    write_shim_wrapper(&shim_mcp, &runtime_node, &runtime_mcp_js)?;
    write_shim_wrapper(&shim_cli, &runtime_node, &runtime_cli_js)?;

    #[cfg(unix)]
    {
        set_executable(&runtime_node)?;
        set_executable(&shim_mcp)?;
        set_executable(&shim_cli)?;
    }

    let stamp_tmp = runtime_dir.join(".stamp.tmp");
    fs::write(&stamp_tmp, &stamp_body).map_err(|source| HostRuntimeError::SyncMcpBin {
        path: stamp_tmp.clone(),
        source,
    })?;
    fs::rename(&stamp_tmp, &stamp_path).map_err(|source| HostRuntimeError::SyncMcpBin {
        path: stamp_path.clone(),
        source,
    })?;

    Ok(shim_mcp)
}

fn write_shim_wrapper(
    dest: &Path,
    node_bin: &Path,
    entry_js: &Path,
) -> Result<(), HostRuntimeError> {
    #[cfg(windows)]
    let body = format!(
        "@echo off\r\n\"{}\" \"{}\" %*\r\n",
        node_bin.display(),
        entry_js.display()
    );
    #[cfg(not(windows))]
    let body = format!(
        "#!/bin/sh\nexec '{}' '{}' \"$@\"\n",
        shell_escape_single_quotes(&node_bin.to_string_lossy()),
        shell_escape_single_quotes(&entry_js.to_string_lossy()),
    );

    let file_name = dest
        .file_name()
        .ok_or_else(|| HostRuntimeError::MissingPackagedFile(dest.to_path_buf()))?;
    let tmp = dest.with_file_name(format!(".{}.tmp", file_name.to_string_lossy()));
    fs::write(&tmp, body).map_err(|source| HostRuntimeError::SyncMcpBin {
        path: tmp.clone(),
        source,
    })?;
    fs::rename(&tmp, dest).map_err(|source| HostRuntimeError::SyncMcpBin {
        path: dest.to_path_buf(),
        source,
    })?;
    Ok(())
}

#[cfg(not(windows))]
fn shell_escape_single_quotes(raw: &str) -> String {
    raw.replace('\'', "'\"'\"'")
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
        fs::write(host_dir.join(NODE_SHARP_WORKER), b"export {};\n")?;
        fs::write(host_dir.join(HOST_OS_NATIVE), b"native")?;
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

    #[cfg(windows)]
    #[test]
    fn strips_verbatim_prefix_from_packaged_host_paths() -> Result<(), Box<dyn std::error::Error>> {
        let root = tempdir()?;
        create_packaged_host(&root.path().join(PACKAGED_HOST_DIR))?;
        let verbatim = fs::canonicalize(root.path())?;
        assert!(verbatim
            .as_os_str()
            .as_encoded_bytes()
            .starts_with(VERBATIM_PREFIX));

        let runtime =
            find_packaged_host_in_roots(&[verbatim])?.ok_or("packaged host was not found")?;

        for path in [&runtime.node_cli, &runtime.node_bin, &runtime.mcp_command] {
            assert!(
                !path
                    .as_os_str()
                    .as_encoded_bytes()
                    .starts_with(VERBATIM_PREFIX),
                "{}",
                path.display()
            );
        }
        Ok(())
    }

    #[test]
    fn rejects_verbatim_root_that_cannot_be_simplified() {
        let root = PathBuf::from(r"\\?\UNC\server\share\collector");

        let error = find_packaged_host_in_roots(std::slice::from_ref(&root))
            .expect_err("unsimplifiable verbatim root must be an error");

        assert!(matches!(
            error,
            HostRuntimeError::UnsupportedPackagedPath(path) if path == root
        ));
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
        fs::write(host_dir.join(NODE_SHARP_WORKER), b"export {};\n")?;
        fs::write(host_dir.join(HOST_OS_NATIVE), b"native")?;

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
    fn errors_when_packaged_sharp_worker_is_missing() -> Result<(), Box<dyn std::error::Error>> {
        let root = tempdir()?;
        let host_dir = root.path().join(PACKAGED_HOST_DIR);
        create_packaged_host(&host_dir)?;
        fs::remove_file(host_dir.join(NODE_SHARP_WORKER))?;

        let error = find_packaged_host_in_roots(&[root.path().to_path_buf()])
            .expect_err("missing node-sharp-worker.mjs must be an error");

        assert!(matches!(
            error,
            HostRuntimeError::MissingPackagedFile(path) if path == host_dir.join(NODE_SHARP_WORKER)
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
    fn syncs_standalone_agent_bins_and_cleans_legacy_mcp_bin(
    ) -> Result<(), Box<dyn std::error::Error>> {
        let root = tempdir()?;
        let host_dir = root.path().join(PACKAGED_HOST_DIR);
        create_packaged_host(&host_dir)?;
        let runtime = find_packaged_host_in_roots(&[root.path().to_path_buf()])?
            .ok_or("packaged host was not found")?;
        let data_dir = root.path().join("data");
        let cache_dir = root.path().join("cache");
        let shim_dir = root.path().join("bin");
        fs::create_dir_all(data_dir.join(LEGACY_MCP_BIN_DIR))?;

        let first = sync_standalone_agent_bins(
            &runtime,
            &cache_dir,
            &shim_dir,
            Some(&data_dir),
            "0.1.44",
        )?;
        assert_eq!(first, shim_dir.join(MCP_COMMAND));
        assert!(shim_dir.join(CLI_COMMAND).is_file());
        assert!(!data_dir.join(LEGACY_MCP_BIN_DIR).exists());
        let runtime_dir = cache_dir.join(CLI_RUNTIME_DIR);
        assert!(runtime_dir.join(NODE_BINARY).is_file());
        assert!(runtime_dir.join(MCP_JS).is_file());
        assert!(runtime_dir.join(CLI_JS).is_file());
        let stamp_after_first = fs::read_to_string(runtime_dir.join(MCP_BIN_STAMP))?;

        let second = sync_standalone_agent_bins(
            &runtime,
            &cache_dir,
            &shim_dir,
            Some(&data_dir),
            "0.1.44",
        )?;
        assert_eq!(second, first);
        assert_eq!(
            fs::read_to_string(runtime_dir.join(MCP_BIN_STAMP))?,
            stamp_after_first
        );

        fs::write(host_dir.join(MCP_JS), b"// mcp bundle v2\n")?;
        let third = sync_standalone_agent_bins(
            &runtime,
            &cache_dir,
            &shim_dir,
            Some(&data_dir),
            "0.1.45",
        )?;
        assert_eq!(third, first);
        let stamp_after_third = fs::read_to_string(runtime_dir.join(MCP_BIN_STAMP))?;
        assert_ne!(stamp_after_third, stamp_after_first);
        assert!(stamp_after_third.starts_with("0.1.45\n"));
        Ok(())
    }
}
