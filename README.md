# Collector

Offline-first vault for saving and organizing content — articles, images, videos, notes, bookmarks, and more.

**Tauri desktop shell + local Node domain host.** Files on disk are the source of truth; SQLite powers search and filters.

## Status

Product path (`v0.1.39`): vault CRUD, markdown items with YAML frontmatter, folder collections, tags, FTS search, grid/table UI, item detail (including raw markdown source edit), host-served media, MCP/CLI as thin clients of the living host, and GitHub Releases installers with in-app updates.

Installers: [GitHub Releases](https://github.com/pamnard/collector/releases/latest).

**Updates:** the desktop app checks GitHub Releases (`latest.json`) and can install updates in-app.

## How it works

| Layer | Role |
|-------|------|
| Tauri shell | Starts/stops the domain host, opens the WebView UI, native dialogs / opener / updater |
| Domain host | Sole writer for the vault + SQLite index; HTTP RPC, events, media |
| MCP / CLI | Thin clients of the same host (stdio MCP for editors) |
| Vault on disk | Source of truth — markdown documents, media sidecars; tag catalogs are derived from document frontmatter |
| SQLite index | Disposable cache for search / filters / UI; rebuilt from vault if unhealthy |

**Items** are vault-relative `.md` paths (path-as-id), not UUID folders. Metadata lives in YAML frontmatter; body is markdown. Per-item media sits in a sibling `note.media/` directory.

**Tags** are derived from document frontmatter names only. Assigning or clearing tag names on an item updates every aggregated list (sidebar, picker, CLI/MCP views). Aggregated lists include only tags that currently appear on documents (`item_count > 0`); orphan catalog rows are omitted. There is no supported API to create, rename, or delete a catalog entry independently of documents, and no list→documents mass rewrite.

**Collections** are filesystem folders (`folder_path` = dirname of the item). There is no favorite / archive model (legacy settings map to “all”).

**Legacy** `items/<uuid>/` vaults are not converted on open. Migrate once with:

```bash
node scripts/migrate-vault-layout.mjs <vault-path>
```

## Monorepo

| Package | Purpose |
|---------|---------|
| `packages/shared` | Types, Zod schemas, constants |
| `packages/db` | SQLite migrations, index health / reset |
| `packages/core` | Vault filesystem + index operations |
| `packages/service` | Domain host (HTTP + local dial) |
| `packages/client` | HTTP/WS client for the host |
| `packages/cli` / `packages/mcp` | Thin clients of the living host |
| `src/` | React UI (Vite) |
| `src-tauri/` | Tauri v2 desktop shell |

## Install (release)

1. Download the installer for your OS from [Releases](https://github.com/pamnard/collector/releases/latest).
2. Install and open Collector.
3. The shell starts the domain host and opens the UI in one window.

Default data lives under the OS app data directory (`…/com.collector.app/collector`). Overrides: `COLLECTOR_DATA_DIR` / `COLLECTOR_CONFIG_DIR`.

## Development

### Prerequisites

- [Node.js](https://nodejs.org/) (LTS)
- [Rust](https://rustup.rs/) stable
- Linux: WebKitGTK 4.1 and related packages (see `.github/workflows/release.yml`)

### Desktop shell + host

```bash
npm install
npm run tauri:dev
```

This builds workspace packages, starts Vite on `:1420`, and launches the Tauri window. The shell spawns the Node domain host (`packages/service/dist/host/cli.js` in monorepo mode) with an ephemeral port and dials it over HTTP/WebSocket.

**Sole-writer:** only one host may open the SQLite index for a given data-dir. A second host on the same data-dir exits with code **3**. On quit the shell asks the host to shut down cleanly (`POST /api/shutdown`) and releases `{data-dir}/collector-service.lock`.

### Data locations

Settings → «Каталог данных» shows the active path once the UI is connected to the host.

## CLI and MCP

Packaged installs ship **`collector-cli`** and **`collector-mcp`** next to the bundled domain host. They are **thin clients** of the living host: leave Collector running, then point tools at `--data-dir` (they read the published base-url + token files).

Settings → MCP shows a ready-to-paste JSON config with the absolute `collector-mcp` path when running inside the desktop app.

```bash
# from a packaged host tree (data-dir only after the app has published endpoint files)
./collector-mcp --data-dir /path/to/vault-data
./collector-cli --data-dir /path/to/vault-data health
```

Contributors from a checkout: `npm run build:packages`, start `npm run tauri:dev`, then `npx collector-mcp --data-dir …`.

### Agent skill (MCP / CLI)

Operational Agent Skill for vault work through the living host (not for editing this repo’s source): [`skills/collector-vault`](skills/collector-vault). Format: [Agent Skills](https://agentskills.io/specification).

```bash
npx skills add https://github.com/pamnard/collector --skill collector-vault
```

## Build and checks

```bash
npm run typecheck
npm test
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
npm run test:startup
npm run test:service-host-lifecycle
npm run build
```

## Release (maintainers)

Before tagging a GitHub release, run the local gate:

```bash
npm run verify:release
```

This runs typecheck, tests, Rust clippy/tests, host smokes, prepares the packaged Node host, builds Tauri installers, verifies the Linux `.deb`, and smokes the release binary. Implementation: [`scripts/verify-release.sh`](scripts/verify-release.sh).

Tag `v*` on `main` triggers [`.github/workflows/release.yml`](.github/workflows/release.yml) (draft GitHub Release + installers + updater artifacts). Publish the draft when CI is green.

## License

MIT
