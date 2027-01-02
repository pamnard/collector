/**
 * Synthetic Showcase Vault generator for publication screenshots.
 *
 * Uses curated open-license photographs stored in `scripts/screenshots/assets/`
 * (populated via `node scripts/screenshots/fetch-assets.mjs`) so every card and
 * article looks like a real personal vault without any private data.
 */
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { runMigrations } from "../../packages/db/dist/migrate.js";
import { BetterSqliteMigrator } from "../../packages/db/dist/testing/better-sqlite.js";
import { NodeFileSystemAdapter } from "../../packages/core/dist/adapters/node-fs.js";
import { SqlVaultIndexStore } from "../../packages/core/dist/index/sql-index.js";
import { syncVaultIndexFromFilesystem } from "../../packages/core/dist/vault/index-sync.js";
import {
  EMBEDDING_DIMS,
  EMBEDDING_MODEL_ID,
} from "../../packages/core/dist/embeddings/constants.js";
import { buildEmbedText } from "../../packages/core/dist/embeddings/build-embed-text.js";
import { fingerprintEmbedText } from "../../packages/core/dist/embeddings/invalidation.js";
import { putItemEmbeddingsBatch } from "../../packages/core/dist/embeddings/embedding-store.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ASSETS_DIR = resolve(__dirname, "assets");

export const SHOWCASE_VAULT_ID = "10000000-0000-4000-8000-000000000001";

export const SHOWCASE_IDS = {
  architectureMermaid: "Engineering/Systems/10000000-0000-4000-8000-000000000101.md",
  typographyMedia: "Design/Typography/10000000-0000-4000-8000-000000000102.md",
  sqliteFts: "Engineering/Systems/10000000-0000-4000-8000-000000000103.md",
  mcpProtocol: "Engineering/AI/10000000-0000-4000-8000-000000000104.md",
  knowledgeGraph: "Notes/Ideas/10000000-0000-4000-8000-000000000105.md",
  spatialUi: "Design/Interfaces/10000000-0000-4000-8000-000000000106.md",
  localFirstManifesto: "Reading/Essays/10000000-0000-4000-8000-000000000107.md",
  masonryPerf: "Engineering/Systems/10000000-0000-4000-8000-000000000108.md",
  colorContrast: "Design/Interfaces/10000000-0000-4000-8000-000000000109.md",
  agentSkills: "Engineering/AI/10000000-0000-4000-8000-000000000110.md",
  editorialGrid: "Design/Typography/10000000-0000-4000-8000-000000000111.md",
  markdownLongevity: "Reading/Essays/10000000-0000-4000-8000-000000000112.md",
  telegramCapture: "Notes/Workflows/10000000-0000-4000-8000-000000000113.md",
  calmTools: "Notes/Ideas/10000000-0000-4000-8000-000000000114.md",
  brutalistPhoto: "Architecture/10000000-0000-4000-8000-000000000115.md",
  tokyoStreet: "Photography/10000000-0000-4000-8000-000000000116.md",
  nordicCabin: "Travel/10000000-0000-4000-8000-000000000117.md",
  analogCamera: "Photography/10000000-0000-4000-8000-000000000118.md",
  walCheckpointing: "Engineering/Systems/10000000-0000-4000-8000-000000000119.md",
  fsWatcherDebounce: "Engineering/Systems/10000000-0000-4000-8000-000000000120.md",
  crdtNotes: "Engineering/Systems/10000000-0000-4000-8000-000000000121.md",
  ipcFraming: "Engineering/Systems/10000000-0000-4000-8000-000000000122.md",
  backupSnapshots: "Engineering/10000000-0000-4000-8000-000000000123.md",
};

function uuidFromId(itemId) {
  return itemId.split("/").pop().replace(/\.md$/, "");
}

function buildFrontmatter(fields) {
  const lines = ["---"];
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      lines.push(`${key}:`);
      for (const entry of value) {
        lines.push(`  - ${entry}`);
      }
    } else if (typeof value === "string") {
      const needsQuotes = value === "" || /[:#\[\]{},&*?|<>=!%@`"\n]/.test(value);
      lines.push(`${key}: ${needsQuotes ? JSON.stringify(value) : value}`);
    } else {
      lines.push(`${key}: ${value}`);
    }
  }
  lines.push("---", "");
  return lines.join("\n");
}

function buildShowcaseItems(vaultPath) {
  const typoMediaDir = join(
    vaultPath,
    "media",
    uuidFromId(SHOWCASE_IDS.typographyMedia),
  );

  return [
    {
      id: SHOWCASE_IDS.brutalistPhoto,
      title: "Concrete Light: Brutalist Facades & Afternoon Geometry",
      description:
        "Photographic study of raw cast concrete, deep shadow lines, and structural rhythm in post-war urban architecture.",
      content_type: "image",
      source_type: "web",
      url: "https://example.org/concrete-light-brutalism",
      tags: ["architecture", "photography", "design-systems"],
      created: "2026-12-28T15:10:00.000Z",
      updated: "2026-12-28T15:10:00.000Z",
      asset: "01-architecture.webp",
      body: `## Notes\n\nSaved reference for architectural contrast and structural proportion.\n`,
    },
    {
      id: SHOWCASE_IDS.tokyoStreet,
      title: "Rainy Evening Reflections & Street Photography Composition",
      description:
        "Framing wet asphalt reflections and warm tungsten light on 35mm film after dusk.",
      content_type: "image",
      source_type: "web",
      url: "https://example.org/rainy-street-composition",
      tags: ["photography", "travel"],
      created: "2026-12-27T20:40:00.000Z",
      updated: "2026-12-27T20:40:00.000Z",
      asset: "04-city-night.webp",
      body: `## Field Notes\n\nExpose for the highlights on wet pavement so neon and streetlamps keep natural color separation.\n`,
    },
    {
      id: SHOWCASE_IDS.architectureMermaid,
      title: "Local-First Vault Architecture & Disposable Search Index",
      description:
        "Why plain Markdown files with sidecar media and a rebuildable SQLite FTS5 cache outlast proprietary cloud databases.",
      content_type: "article",
      source_type: "web",
      url: "https://example.org/local-first-vault-architecture",
      author: "Elena K.",
      tags: ["local-first", "architecture", "sqlite", "markdown"],
      created: "2026-12-26T16:40:00.000Z",
      updated: "2026-12-28T16:40:00.000Z",
      asset: "02-desk-setup.webp",
      body: `## Overview

A personal knowledge vault should remain readable ten years from now without any vendor server. Treating plain Markdown files on disk as the **single source of truth** guarantees longevity, effortless backups, and full ownership.

See also [[SQLite FTS5 Ranking & Instant Full-Text Search]] and [[Connecting AI Agents via Model Context Protocol (MCP)]] for how indexing and thin clients layer on top.

## Data Flow

Every write goes through a single supervised domain host that persists the Markdown document first and updates the disposable index afterward:

\`\`\`mermaid
flowchart LR
  UI["Desktop UI (Tauri)"] --> Host["Node Domain Host"]
  MCP["AI Agent (MCP / CLI)"] --> Host
  Host --> Disk["Markdown + Sidecar Media"]
  Host --> Index["SQLite FTS5 Cache"]
\`\`\`

## Relevance Scoring with BM25

When querying thousands of saved articles, SQLite FTS5 ranks matches with Okapi BM25:

$$
\\operatorname{score}(D, Q) = \\sum_{i=1}^{n} \\operatorname{IDF}(q_i) \\cdot \\frac{f(q_i, D) \\cdot (k_1 + 1)}{f(q_i, D) + k_1 \\cdot \\left(1 - b + b \\cdot \\frac{|D|}{\\operatorname{avgdl}}\\right)}
$$

Because the index is purely derived, deleting \`collector.db\` and restarting rebuilds every table, tag count, and backlink edge cleanly from disk.

## Storage Layers Compared

| Layer | Role | Durability |
| :--- | :--- | :--- |
| Markdown + YAML | Source of truth for notes & metadata | Permanent on disk |
| Sidecar Media | Local covers, images, and offline videos | Permanent on disk |
| SQLite FTS5 | Fast filtering, tags, and instant search | Disposable cache |

## Implementation Sketch

\`\`\`ts
export async function rebuildIndexFromDisk(vaultPath: string) {
  const documents = await scanMarkdownTree(vaultPath);
  return syncVaultIndex(documents, { atomic: true });
}
\`\`\`

## Takeaways

- Keep metadata transparent inside YAML frontmatter instead of opaque blobs.
- Let external editors, Git, and sync tools work alongside the desktop app.
- Combine this model with [[Knowledge Graphs, Backlinks & Serendipitous Discovery]] to surface forgotten research automatically.
`,
    },
    {
      id: SHOWCASE_IDS.typographyMedia,
      title: "Editorial Typography & Modular Grid Systems for Reading Apps",
      description:
        "Practical rules for measure, vertical rhythm, contrast ratios, and responsive sidecar media inside long-form readers.",
      content_type: "article",
      source_type: "web",
      url: "https://example.org/editorial-typography-grids",
      author: "Marcus Lind",
      tags: ["typography", "design-systems", "reading"],
      created: "2026-12-25T14:20:00.000Z",
      updated: "2026-12-27T14:20:00.000Z",
      asset: "07-library-books.webp",
      figures: [
        { src: "19-studio-wide.webp", filename: "figure-studio.webp" },
        { src: "20-editorial-wide.webp", filename: "figure-editorial.webp" },
      ],
      body: `## Why Measure Matters

Long-form reading breaks down when lines stretch across an ultrawide monitor. Constraining body text to **60–72 characters** keeps eye return effortless while leaving room for a sticky table of contents on the right.

![Design studio workspace with architectural sketches and scale models](${join(typoMediaDir, "figure-studio.webp")})

## Pairing Local Media with Prose

When images are stored locally beside the note, articles load instantaneously offline and never suffer from link rot. Pair crisp photography with generous vertical spacing so visuals breathe without interrupting the reading flow.

![Editorial book spread and print layout reference](${join(typoMediaDir, "figure-editorial.webp")})

## Checklist for Calm Interfaces

- Maintain at least \`13px\` minimum readable UI text across metadata and badges.
- Separate primary prose from metadata controls using subtle hairline borders.
- Keep cover aspect ratios intact inside masonry cards so visual bookmarks remain recognizable at a glance.

Related reading: [[Local-First Vault Architecture & Disposable Search Index]] and [[Spatial Interfaces for Dense Personal Libraries]].
`,
    },
    {
      id: SHOWCASE_IDS.analogCamera,
      title: "Rangefinder Optics & Tactile Industrial Design",
      description:
        "Why mechanical aperture rings and brass dials age gracefully compared to capacitive touch controls.",
      content_type: "article",
      source_type: "web",
      url: "https://example.org/rangefinder-industrial-design",
      tags: ["photography", "design-systems", "craft"],
      created: "2026-12-24T11:30:00.000Z",
      updated: "2026-12-24T11:30:00.000Z",
      asset: "06-vintage-camera.webp",
      body: `## Tactile Feedback\n\nPhysical detents let your fingers know the exact setting without pulling your eye away from the frame.\n`,
    },
    {
      id: SHOWCASE_IDS.nordicCabin,
      title: "Off-Grid Alpine Cabins & Minimalist Timber Architecture",
      description:
        "How Nordic mountain huts balance passive solar warmth, compact footprints, and dramatic views.",
      content_type: "bookmark",
      source_type: "web",
      url: "https://example.org/nordic-alpine-cabins",
      tags: ["architecture", "travel"],
      created: "2026-12-23T09:15:00.000Z",
      updated: "2026-12-23T09:15:00.000Z",
      asset: "08-mountain-cabin.webp",
      body: `## Highlights\n\nCompact floor plans feel expansive when every window frames a distinct horizon line.\n`,
    },
    {
      id: SHOWCASE_IDS.sqliteFts,
      title: "SQLite FTS5 Ranking & Instant Full-Text Search",
      description:
        "Tuning unicode61 tokenizers, prefix indexes, and incremental updates for sub-10ms search across 10,000+ notes.",
      content_type: "article",
      source_type: "web",
      url: "https://example.org/sqlite-fts5-instant-search",
      author: "D. Petrov",
      tags: ["sqlite", "performance", "architecture", "local-first"],
      created: "2026-12-22T18:05:00.000Z",
      updated: "2026-12-22T18:05:00.000Z",
      asset: "09-workspace-code.webp",
      body: `## Indexing Strategy

Full-text search feels magical when results appear on every keystroke. By indexing \`title\`, \`description\`, and body text in a virtual \`FTS5\` table with \`unicode61\`, queries stay under 8ms even on large local vaults.

Builds directly on [[Local-First Vault Architecture & Disposable Search Index]].
`,
    },
    {
      id: SHOWCASE_IDS.mcpProtocol,
      title: "Connecting AI Agents via Model Context Protocol (MCP)",
      description:
        "Giving Claude, Cursor, and local coding agents safe, structured read/write access to your vault through stdio MCP.",
      content_type: "note",
      source_type: "manual",
      tags: ["mcp", "architecture", "local-first"],
      created: "2026-12-21T11:10:00.000Z",
      updated: "2026-12-21T11:10:00.000Z",
      asset: "18-watch-craft.webp",
      body: `## Thin Client Architecture

Instead of letting AI agents mutate raw SQLite databases or guess file paths, \`collector-mcp\` talks to the living desktop domain host over local authenticated RPC.

This preserves the sole-writer lock described in [[Local-First Vault Architecture & Disposable Search Index]] while letting assistants search, read, tag, and organize notes safely.
`,
    },
    {
      id: SHOWCASE_IDS.knowledgeGraph,
      title: "Knowledge Graphs, Backlinks & Serendipitous Discovery",
      description:
        "How bidirectional links and tag overlap turn a passive bookmark archive into an active research workspace.",
      content_type: "note",
      source_type: "manual",
      tags: ["knowledge-graph", "markdown", "reading", "local-first"],
      created: "2026-12-20T17:30:00.000Z",
      updated: "2026-12-20T17:30:00.000Z",
      asset: "14-interior-light.webp",
      body: `## Connecting Ideas Across Folders

Folders give your library a clean physical tree on disk, while internal links and tags weave cross-cutting themes across projects.

For example, linking [[Local-First Vault Architecture & Disposable Search Index]] with [[SQLite FTS5 Ranking & Instant Full-Text Search]] automatically populates backlinks on both pages.
`,
    },
    {
      id: SHOWCASE_IDS.spatialUi,
      title: "Spatial Interfaces for Dense Personal Libraries",
      description:
        "Balancing visual masonry cards with dense sortable tables so you can switch between browsing and triaging.",
      content_type: "article",
      source_type: "web",
      url: "https://example.org/spatial-interfaces-libraries",
      tags: ["design-systems", "typography", "performance"],
      created: "2026-12-19T19:00:00.000Z",
      updated: "2026-12-19T19:00:00.000Z",
      asset: "12-minimal-studio.webp",
      body: `## Two Modes of Exploration\n\nVisual grids shine when you remember a cover photo or diagram; sortable tables shine when auditing tags, dates, and sources across hundreds of items.\n`,
    },
    {
      id: SHOWCASE_IDS.localFirstManifesto,
      title: "Notes on Local-First Software & Offline Resilience",
      description:
        "Seven ideals for software that stays fast on airplanes, respects privacy, and never holds your archive hostage.",
      content_type: "bookmark",
      source_type: "web",
      url: "https://example.org/local-first-ideals",
      tags: ["local-first", "reading", "architecture"],
      created: "2026-12-18T10:15:00.000Z",
      updated: "2026-12-18T10:15:00.000Z",
      asset: "05-coffee-pour.webp",
      body: `## Core Principles\n\n1. Zero spinner latency for every local interaction.\n2. Files remain accessible even if the app is uninstalled.\n\nSee [[Local-First Vault Architecture & Disposable Search Index]].\n`,
    },
    {
      id: SHOWCASE_IDS.masonryPerf,
      title: "Zero-Jank Masonry Layouts with Precomputed Cover Dimensions",
      description:
        "Eliminating layout shift during folder switches by storing cover aspect ratios in sidecar metadata.",
      content_type: "article",
      source_type: "web",
      url: "https://example.org/zero-jank-masonry",
      tags: ["performance", "design-systems", "architecture"],
      created: "2026-12-17T12:00:00.000Z",
      updated: "2026-12-17T12:00:00.000Z",
      asset: "16-sunset-bridge.webp",
      body: `## Preventing Reflow\n\nWhen cover dimensions are known before images finish decoding, every card reserves its exact height on the first paint.\n`,
    },
    {
      id: SHOWCASE_IDS.colorContrast,
      title: "Warm Light & Deep Dark Surfaces Without Eye Fatigue",
      description:
        "Using neutral slate and warm paper tones so long reading sessions stay comfortable at night and in daylight.",
      content_type: "image",
      source_type: "web",
      url: "https://example.org/warm-light-dark-surfaces",
      tags: ["design-systems", "typography"],
      created: "2026-12-16T15:45:00.000Z",
      updated: "2026-12-16T15:45:00.000Z",
      asset: "03-cat-window.webp",
      body: `## Surface Hierarchy\n\nAvoid pure \`#000000\` backgrounds paired with pure \`#ffffff\` text.\n`,
    },
    {
      id: SHOWCASE_IDS.agentSkills,
      title: "Authoring Agent Skills for Personal Knowledge Workflows",
      description:
        "Packaging repeatable research, tagging, and summarization recipes for coding assistants.",
      content_type: "note",
      source_type: "manual",
      tags: ["mcp", "knowledge-graph", "markdown"],
      created: "2026-12-15T18:20:00.000Z",
      updated: "2026-12-15T18:20:00.000Z",
      asset: "13-music-analog.webp",
      body: `## Structured Vault Automation\n\nCombining \`collector-mcp\` with a concise \`SKILL.md\` lets assistants triage inbox clippings and link related notes automatically.\n`,
    },
    {
      id: SHOWCASE_IDS.editorialGrid,
      title: "Swiss Typographic Grids in Modern Desktop Software",
      description:
        "Translating print hierarchy, proportional gutters, and quiet chrome into desktop productivity tools.",
      content_type: "article",
      source_type: "web",
      url: "https://example.org/swiss-grids-desktop",
      tags: ["typography", "reading", "design-systems"],
      created: "2026-12-14T11:30:00.000Z",
      updated: "2026-12-14T11:30:00.000Z",
      asset: "10-craft-detail.webp",
      body: `## Quiet Chrome\n\nThe best desktop tools step back and let your saved writing, diagrams, and photography carry the visual weight.\n`,
    },
    {
      id: SHOWCASE_IDS.markdownLongevity,
      title: "File Over App: Why Plain Markdown Endures",
      description:
        "Storing human-readable text with YAML frontmatter ensures your digital library survives every tool transition.",
      content_type: "bookmark",
      source_type: "web",
      url: "https://example.org/file-over-app-markdown",
      tags: ["markdown", "local-first", "reading"],
      created: "2026-12-13T09:50:00.000Z",
      updated: "2026-12-13T09:50:00.000Z",
      asset: "17-botanical-green.webp",
      body: `## Plain Text Longevity\n\nApps come and go, but a directory of well-structured Markdown files remains effortless to grep, version, and read decades later.\n`,
    },
    {
      id: SHOWCASE_IDS.telegramCapture,
      title: "Telegram Bot Capture & Offline Inbox Workflows",
      description:
        "Forward links, screenshots, and voice notes from your phone straight into your desktop vault.",
      content_type: "video",
      source_type: "telegram",
      tags: ["local-first", "architecture"],
      created: "2026-12-12T17:10:00.000Z",
      updated: "2026-12-12T17:10:00.000Z",
      asset: "15-road-travel.webp",
      body: `## Capture Anywhere, Curate on Desktop\n\nSend a link or photo to your private Telegram bot on the go; Collector pulls everything cleanly into your local vault.\n`,
    },
    {
      id: SHOWCASE_IDS.calmTools,
      title: "Seasonal Cooking Notes & Cast-Iron Searing Guide",
      description:
        "Temperature targets, resting times, and herb butter ratios saved from weekend experiments.",
      content_type: "note",
      source_type: "manual",
      tags: ["reading", "craft"],
      created: "2026-12-11T08:00:00.000Z",
      updated: "2026-12-11T08:00:00.000Z",
      asset: "11-food-table.webp",
      body: `## Notes\n\nDry-brine overnight on a wire rack for an even crust.\n`,
    },
    {
      id: SHOWCASE_IDS.walCheckpointing,
      title: "SQLite WAL Mode & Crash-Safe Local Indexing",
      description:
        "How Write-Ahead Logging enables concurrent UI reads while background indexing updates thousands of notes.",
      content_type: "article",
      source_type: "web",
      url: "https://example.org/sqlite-wal-local-indexing",
      tags: ["sqlite", "architecture", "local-first", "performance"],
      created: "2026-12-10T14:20:00.000Z",
      updated: "2026-12-10T14:20:00.000Z",
      asset: "18-watch-craft.webp",
      body: `## WAL Benefits\n\nReaders never block writers when WAL mode is enabled on a local desktop SQLite database.\n`,
    },
    {
      id: SHOWCASE_IDS.fsWatcherDebounce,
      title: "Reliable Filesystem Watchers Across Linux, macOS & Windows",
      description:
        "Coalescing atomic editor saves, rename storms, and sidecar media writes without duplicate re-indexing.",
      content_type: "note",
      source_type: "manual",
      tags: ["architecture", "local-first", "performance"],
      created: "2026-12-09T11:45:00.000Z",
      updated: "2026-12-09T11:45:00.000Z",
      asset: "15-road-travel.webp",
      body: `## Atomic Saves\n\nEditors write to a temp file and rename over the target; debouncing by path prevents transient delete events.\n`,
    },
    {
      id: SHOWCASE_IDS.crdtNotes,
      title: "Syncing Plain Markdown Vaults Without Merge Headaches",
      description:
        "Comparing Git, Syncthing, and conflict-free file naming for multi-device offline note collections.",
      content_type: "bookmark",
      source_type: "web",
      url: "https://example.org/markdown-vault-sync",
      tags: ["local-first", "markdown", "architecture"],
      created: "2026-12-08T16:00:00.000Z",
      updated: "2026-12-08T16:00:00.000Z",
      asset: "14-interior-light.webp",
      body: `## Multi-Device Hygiene\n\nUUID filenames eliminate cross-device path collisions when creating notes offline.\n`,
    },
    {
      id: SHOWCASE_IDS.ipcFraming,
      title: "Designing Authenticated Local IPC for Desktop Domain Hosts",
      description:
        "Ephemeral handshake tokens over stdin pipes keep local HTTP/WS RPC private to the supervising shell.",
      content_type: "note",
      source_type: "manual",
      tags: ["architecture", "performance", "local-first"],
      created: "2026-12-07T09:30:00.000Z",
      updated: "2026-12-07T09:30:00.000Z",
      body: `## Sole-Writer Security\n\nPassing a random 256-bit token over stdin avoids leaking credentials into process argument lists.\n`,
    },
    {
      id: SHOWCASE_IDS.backupSnapshots,
      title: "3-2-1 Backup Checklist for Personal Knowledge Archives",
      description:
        "Automated encrypted snapshots of Markdown folders and sidecar media with periodic restore drills.",
      content_type: "note",
      source_type: "manual",
      tags: ["local-first", "markdown"],
      created: "2026-12-06T18:10:00.000Z",
      updated: "2026-12-06T18:10:00.000Z",
      asset: "05-coffee-pour.webp",
      body: `## Restore Drills\n\nBecause SQLite is disposable, restoring just the Markdown + media folder recovers the entire vault.\n`,
    },
  ];
}

/**
 * Populates a complete Showcase Vault inside `dataDir/vaults/<SHOWCASE_VAULT_ID>`.
 */
export async function createShowcaseVault(dataDir) {
  if (!existsSync(join(ASSETS_DIR, "01-architecture.webp"))) {
    throw new Error(
      "Missing real photo assets in scripts/screenshots/assets/. Run `node scripts/screenshots/fetch-assets.mjs` first.",
    );
  }

  const vaultPath = join(dataDir, "vaults", SHOWCASE_VAULT_ID);
  const folders = [
    "Architecture",
    "Design",
    "Design/Interfaces",
    "Design/Typography",
    "Engineering",
    "Engineering/AI",
    "Engineering/Systems",
    "Notes",
    "Notes/Ideas",
    "Notes/Workflows",
    "Photography",
    "Reading",
    "Reading/Essays",
    "Travel",
  ];

  for (const folder of folders) {
    mkdirSync(join(vaultPath, folder), { recursive: true });
  }

  const now = "2026-12-28T17:00:00.000Z";
  writeFileSync(
    join(vaultPath, "vault.meta.json"),
    JSON.stringify(
      {
        id: SHOWCASE_VAULT_ID,
        name: "Collector Showcase",
        description: "Demo vault for publication screenshots",
        is_default: true,
        schema_version: 2,
        settings: {},
        created_at: now,
        updated_at: now,
      },
      null,
      2,
    ),
  );

  writeFileSync(
    join(vaultPath, "folders.json"),
    JSON.stringify({ paths: folders }, null, 2),
  );

  const items = buildShowcaseItems(vaultPath);
  const tagSet = new Set();
  for (const item of items) {
    for (const tag of item.tags) {
      tagSet.add(tag);
    }
  }

  const tags = [...tagSet].map((name, idx) => ({
    id: `20000000-0000-4000-8000-${String(idx + 1).padStart(12, "0")}`,
    name,
    color: null,
    created_at: now,
  }));

  writeFileSync(
    join(vaultPath, "tags.json"),
    JSON.stringify({ tags }, null, 2),
  );

  for (const item of items) {
    const uuid = uuidFromId(item.id);
    const mediaDir = join(vaultPath, "media", uuid);
    mkdirSync(mediaDir, { recursive: true });

    let thumbnail = undefined;
    if (item.asset) {
      const srcAsset = join(ASSETS_DIR, item.asset);
      const coverPath = join(mediaDir, "cover.webp");
      copyFileSync(srcAsset, coverPath);
      const meta = await sharp(coverPath).metadata();
      writeFileSync(
        join(mediaDir, "cover.size.json"),
        JSON.stringify({ width: meta.width ?? 800, height: meta.height ?? 600 }),
      );
      thumbnail = `media/${uuid}/cover.webp`;
    }

    if (item.figures) {
      for (const fig of item.figures) {
        copyFileSync(join(ASSETS_DIR, fig.src), join(mediaDir, fig.filename));
      }
    }

    const frontmatter = buildFrontmatter({
      title: item.title,
      description: item.description,
      content_type: item.content_type,
      source_type: item.source_type,
      url: item.url,
      author: item.author,
      thumbnail,
      tags: item.tags,
      content_revision: 1,
      created: item.created,
      updated: item.updated,
    });

    writeFileSync(join(vaultPath, item.id), `${frontmatter}${item.body}`);
  }

  // Pre-seed SQLite index + deterministic topic embeddings so the real Related
  // Articles grid renders immediately offline without downloading ONNX weights.
  const dbPath = join(dataDir, "collector.db");
  const db = BetterSqliteMigrator.open(dbPath);
  try {
    await runMigrations(db);
    const fsAdapter = new NodeFileSystemAdapter();
    const indexStore = new SqlVaultIndexStore(db);
    const syncReport = await syncVaultIndexFromFilesystem(
      { fs: fsAdapter, index: indexStore },
      vaultPath,
    );
    if (syncReport.errors.length > 0) {
      throw new Error(
        `Showcase index sync errors: ${syncReport.errors.map((e) => e.message).join("; ")}`,
      );
    }

    const topicDims = new Map();
    const dimForToken = (token) => {
      if (!topicDims.has(token)) {
        topicDims.set(token, (topicDims.size * 7) % EMBEDDING_DIMS);
      }
      return topicDims.get(token);
    };

    const records = [];
    for (const item of items) {
      const built = buildEmbedText({
        title: item.title,
        description: item.description,
        body: item.body,
        tagNames: item.tags,
      });
      const embedText = built?.text ?? item.title;
      const vec = new Float32Array(EMBEDDING_DIMS);
      // Shared baseline so every related candidate has a clean positive similarity
      vec[0] = 0.25;
      const folderRoot = item.id.split("/")[0];
      vec[dimForToken(`folder:${folderRoot}`)] += 0.6;
      for (const tag of item.tags) {
        vec[dimForToken(`tag:${tag}`)] += 1.0;
      }
      let norm = 0;
      for (let i = 0; i < vec.length; i++) norm += vec[i] * vec[i];
      norm = Math.sqrt(norm) || 1;
      for (let i = 0; i < vec.length; i++) vec[i] /= norm;

      records.push({
        itemId: item.id,
        modelId: EMBEDDING_MODEL_ID,
        contentRevision: 1,
        inputFingerprint: fingerprintEmbedText(embedText),
        dims: EMBEDDING_DIMS,
        vector: vec,
        updatedAt: now,
      });
    }
    await putItemEmbeddingsBatch(db, records);
  } finally {
    db.close();
  }

  return { vaultPath, vaultId: SHOWCASE_VAULT_ID, items };
}
