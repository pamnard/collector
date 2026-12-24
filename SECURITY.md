# Security Policy

## Supported versions

Security fixes are applied to the `main` branch and included in the latest release.

| Version | Supported |
| ------- | --------- |
| Latest release / `main` | Yes |
| Older releases | No |

## Reporting a vulnerability

Please **do not** report security vulnerabilities through public GitHub issues.

Instead, use **GitHub Security Advisories** ("Report a vulnerability" under the **Security** tab of [pamnard/collector](https://github.com/pamnard/collector/security)) so we can investigate and ship a fix before public disclosure.

When reporting, please include:

- A clear description of the vulnerability and its potential impact.
- Steps to reproduce or a minimal proof of concept.
- Your OS and Collector version.

## Security architecture notes

- **Local domain host:** listens on loopback (`127.0.0.1`) with an ephemeral port and authenticates requests with a per-session host token.
- **Credentials:** integration secrets (such as Telegram bot tokens) are stored via the OS credential store / keyring rather than plain vault markdown files.
- **Vault integrity:** Markdown files and media on disk are the source of truth; the SQLite index (`collector.db`) is a disposable local cache.
