# Contributing to Collector

Thank you for your interest in contributing to Collector!

## Prerequisites

- **Node.js 22** (required for native `better-sqlite3` builds and packaged host parity)
- **Rust** (stable toolchain via [rustup](https://rustup.rs/))
- **Linux system libraries:** WebKitGTK 4.1, GTK 3, and GStreamer dev packages (see [`.github/workflows/release.yml`](.github/workflows/release.yml) for the exact `apt` list)

## Local development

1. Clone the repository and install dependencies:

   ```bash
   npm install
   ```

2. Start the Tauri desktop shell + local Node domain host:

   ```bash
   npm run tauri:dev
   ```

   > **Note:** Collector's product stand is the **Tauri desktop shell** supervising the Node domain host against a real vault. Do not treat a standalone Vite browser tab as the product runtime.

3. For environment variable overrides (optional), copy [`.env.example`](.env.example) to `.env.local`. Never commit `.env.local` or personal vault data.

## Verification before opening a PR

Run the relevant checks before submitting your pull request:

```bash
npm run typecheck
npm test
npm run build
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
```

If you modify domain host packaging or startup behavior, also run:

```bash
npm run test:startup
npm run test:service-host-lifecycle
```

## Pull request guidelines

- Keep PRs focused on a single topic or fix.
- Add or update unit/integration tests for behavior changes.
- Never include personal vault paths, local databases, logs, or credentials in code, tests, or screenshots.
- Follow existing code style and TypeScript/Rust lint rules (`clippy` warnings are denied).

## Reporting issues

Use the issue templates in [`.github/ISSUE_TEMPLATE`](.github/ISSUE_TEMPLATE) when filing a bug report or feature request.
