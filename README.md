<div align="center">

# Collector

**Your personal, offline-first vault for articles, images, videos, notes, and bookmarks.**

[![Release](https://img.shields.io/github/v/release/pamnard/collector?display_name=tag)](https://github.com/pamnard/collector/releases/latest)
[![CI](https://github.com/pamnard/collector/actions/workflows/ci.yml/badge.svg)](https://github.com/pamnard/collector/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

_Markdown files and media on your disk are the source of truth. A fast local SQLite index powers instant search. Built-in MCP and CLI let your AI tools work directly with your vault._

[Download](#-install) · [Features](#-features) · [AI & MCP](#-connect-your-ai-tools) · [Development](#-development)

</div>

![Collector desktop view](.github/assets/hero-dark.webp)

---

## Why Collector?

Most bookmark managers and read-it-later apps lock your library inside a cloud database or proprietary format. Collector takes a different approach:

- **You own every file.** Every saved item is a plain `.md` file with YAML frontmatter, and its images or videos live right next to it in a `<name>.media/` folder. Browse, back up, or edit your vault with any tool you like.
- **No fragile database lock-in.** SQLite (`FTS5`) is used purely as a disposable search and filter cache. If the index ever gets out of sync or damaged, Collector rebuilds it automatically from your markdown files.
- **Capture from the web and mobile.** Pull rich content and media from YouTube, Pinterest, Instagram, Reddit, and X/Twitter, or forward links and files to your own Telegram bot to sync them into your vault.
- **Built for the AI era.** Collector ships with an official MCP server (`collector-mcp`), a CLI (`collector-cli`), and an Agent Skill so assistants like Claude or Cursor can search, read, and organize your knowledge base safely.

---

## ✨ Features

### Organize & Browse Your Way
- **Nested folder collections & tags:** Folders on disk are your collections; tags live directly in YAML frontmatter—no hidden metadata silos.
- **Grid & Table views:** Switch between a visual masonry-style card grid with cover previews and a dense, sortable table view, in dark or light theme.
- **Instant full-text search:** Search across titles, descriptions, tags, URLs, and full markdown bodies powered by local SQLite FTS5.

| Light theme (Grid) | Table view |
| :---: | :---: |
| ![Light theme grid](.github/assets/hero-light.webp) | ![Table view](.github/assets/view-table.webp) |

| Nested folders | Tags & filtering | Instant FTS5 search |
| :---: | :---: | :---: |
| ![Nested folder collections](.github/assets/feature-folders.webp) | ![Tags and instant filtering](.github/assets/feature-tags.webp) | ![Instant full-text search](.github/assets/feature-search.webp) |

### Read, Discover & Edit
- **Rich Markdown viewer & TOC:** Full GitHub Flavored Markdown (GFM), KaTeX math formulas, Mermaid diagrams, syntax-highlighted code blocks, and a sticky table of contents.
- **Local media playback:** Images and videos are stored locally beside your notes and served by the desktop host—fast and available offline.
- **Related posts & backlinks:** Local semantic embeddings surface a visual grid of related articles right beneath each note, alongside outgoing links and backlinks.
- **Source editing:** Inspect and edit raw Markdown + YAML frontmatter directly inside the app with the built-in CodeMirror editor.

| Markdown, Mermaid, KaTeX & TOC | Articles & Local Media |
| :---: | :---: |
| ![Markdown, Mermaid, KaTeX and TOC](.github/assets/reader-toc.webp) | ![Article with local sidecar media](.github/assets/reader-sidecar.webp) |

| Related Posts Bento Grid | Source Editor (Markdown + YAML) |
| :---: | :---: |
| ![Semantic related articles grid](.github/assets/reader-related.webp) | ![CodeMirror source editor](.github/assets/source-editor.webp) |

### Capture & Sync
- **Site extractors:** Turn links from **YouTube**, **Pinterest**, **Instagram**, **Reddit**, and **X/Twitter** into clean, self-contained markdown notes with downloaded media.
- **Telegram sync:** Connect your own Telegram bot to send yourself notes, links, and media on the go and pull them straight into your vault.

---

## 📥 Install

1. Download the installer for your platform from [GitHub Releases](https://github.com/pamnard/collector/releases/latest):
   - **Linux:** `.deb` or `.AppImage`
   - **macOS:** `.dmg`
   - **Windows:** NSIS installer (`.exe`)
2. Install and open **Collector**.
3. Start saving notes, links, and media—everything stays local on your machine.

Collector automatically checks GitHub Releases for signed in-app updates (`latest.json`).

---

## 🤖 Connect Your AI Tools

Packaged installs include **`collector-mcp`** (stdio MCP server) and **`collector-cli`**. Both act as thin clients of the running Collector desktop app, so your AI assistant never touches raw `.md` files or SQLite directly.

Open **Settings → MCP** in the app to copy a ready-to-paste JSON snippet with your exact binary path:

<p align="center">
  <img src=".github/assets/feature-mcp.webp" alt="Settings MCP configuration" width="520" />
</p>

```json
{
  "mcpServers": {
    "collector": {
      "command": "/path/to/collector-mcp",
      "args": ["--data-dir", "/path/to/collector-data"]
    }
  }
}
```

You can also install the companion [Agent Skill](https://agentskills.io/specification) (`skills/collector-vault`) for AI coding agents:

```bash
npx skills add https://github.com/pamnard/collector --skill collector-vault
```

---

## 🔧 Architecture & Technical Details

_Everything below is for curious users, power users, and contributors._

### How it works

| Layer | Role |
|-------|------|
| **Tauri v2 shell** | Supervises the domain host, renders the WebView UI, handles native dialogs, opener, and updater |
| **Node domain host** | Sole writer for the vault + SQLite index; exposes local HTTP RPC, WebSocket events, and media endpoints |
| **MCP / CLI** | Thin clients of the living host (stdio MCP for editors and AI agents) |
| **Vault on disk** | Source of truth — markdown documents (`path-as-id`) and `<name>.media/` sidecars |
| **SQLite index** | Disposable cache for search, filters, and UI; automatically rebuilt from vault files if unhealthy |

**Data model notes:**
- **Items** are vault-relative `.md` paths (path-as-id), not UUID folders.
- **Tags** are derived exclusively from document frontmatter. Aggregated tag lists include only tags currently present on documents (`item_count > 0`).
- **Collections** map directly to filesystem directories (`folder_path`).
- **Data directories:** Default data lives under the OS app data directory (`…/com.collector.app/collector`), shown in **Settings → Data directory**. Override with `COLLECTOR_DATA_DIR` and `COLLECTOR_CONFIG_DIR` (see [`.env.example`](.env.example)).
- **Sole-writer lock:** Only one domain host may open the SQLite index for a given `data-dir`; a second instance exits with code `3`.

**Legacy vault migration:** `items/<uuid>/` vaults are not converted automatically on open. Migrate once with:

```bash
node scripts/migrate-vault-layout.mjs <vault-path>
```

### Monorepo layout

| Package | Purpose |
|---------|---------|
| `packages/shared` | Shared types, Zod schemas, constants |
| `packages/api` | Service API contracts and composition |
| `packages/db` | SQLite migrations, index health checks and reset |
| `packages/core` | Vault filesystem and index operations |
| `packages/service` | Domain host (HTTP/WS server, extractors, sync) |
| `packages/client` | HTTP/WS client for the host |
| `packages/cli` / `packages/mcp` | Thin clients of the living host |
| `src/` | React UI (Vite) |
| `src-tauri/` | Tauri v2 desktop shell |

### CLI usage

From a packaged host directory (while the app is running):

```bash
./collector-cli --data-dir /path/to/collector-data health
./collector-mcp --data-dir /path/to/collector-data
```

From a source checkout: run `npm run build:packages`, start `npm run tauri:dev`, then `npx collector-mcp --data-dir …`.

---

## 🛠 Development

### Prerequisites

- **Node.js 22** (pinned for native `better-sqlite3` compatibility)
- **Rust** (stable toolchain via [rustup](https://rustup.rs/))
- **Linux:** WebKitGTK 4.1, GTK 3, and GStreamer packages (see [`.github/workflows/release.yml`](.github/workflows/release.yml) for the exact `apt` list)

### Run locally

```bash
npm install
npm run tauri:dev
```

This builds workspace packages, starts Vite on `:1420`, and launches the Tauri desktop window.

### Checks

```bash
npm run typecheck
npm test
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
npm run test:startup
npm run test:service-host-lifecycle
npm run build
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for PR guidelines and [SECURITY.md](SECURITY.md) for reporting vulnerabilities.

### Release (maintainers)

Run the local verification gate before tagging a release:

```bash
npm run verify:release
```

Pushing a `v*` tag triggers [`.github/workflows/release.yml`](.github/workflows/release.yml), which builds installers for Linux, macOS, and Windows and creates a draft GitHub Release with `latest.json`. Publish the draft once CI is green.

---

## 📄 License

[MIT](LICENSE)
