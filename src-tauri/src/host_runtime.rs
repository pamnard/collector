use std::ffi::OsStr;
use std::path::{Path, PathBuf};

use thiserror::Error;

const PACKAGED_HOST_DIR: &str = "collector-service-host";
const NODE_SQL_WORKER: &str = "node-sql-worker.mjs";

#[cfg(windows)]
const NODE_BINARY: &str = "node.exe";
#[cfg(not(windows))]
const NODE_BINARY: &str = "node";

#[cfg(windows)]
const MCP_COMMAND: &str = "collector-mcp.cmd";
#[cfg(not(windows))]
const MCP_COMMAND: &str = "collector-mcp";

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
    #[error("profile override {name} is empty")]
    EmptyProfileOverride { name: &'static str },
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
        fs::write(host_dir.join(MCP_COMMAND), b"mcp")?;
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
}
