# ADC Emitter (`adc-emitter`)

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/Node.js-%3E%3D20-339933.svg)](https://nodejs.org/)

A lightweight, standalone CLI utility that performs a standard Google Cloud OAuth 2.0 (Desktop / PKCE `S256`) browser login using **your own** Google Cloud OAuth 2.0 Client credentials and emits a standard Application Default Credentials (`authorized_user`) JSON file—without requiring the full Google Cloud SDK (`gcloud` CLI).

## Why This Exists

Google Cloud, Vertex AI, and official Google client libraries rely on Application Default Credentials (ADC) via `GOOGLE_APPLICATION_CREDENTIALS` or the standard ADC path. In minimal Docker containers, devcontainers, portable toolkits, or workstations where installing the full `gcloud` CLI is undesirable, `adc-emitter` gives you a clean, single-purpose OAuth 2.0 loopback login that produces a compliant `authorized_user` credential file.

## Features

- **No `gcloud` CLI required:** Pure TypeScript/Node.js (`>=20`) implementation.
- **OAuth 2.0 + PKCE (`S256`):** Cryptographic `state` checked via `crypto.timingSafeEqual` and `127.0.0.1` ephemeral loopback listener.
- **Safe Storage & Overwrite Protection:** Atomic temp-file + `fsync` + rename write (`0600` on POSIX, restricted ACL via `icacls` on Windows). Refuses to overwrite existing credentials without `--force`, and avoids the global `gcloud` ADC path unless `--standard-path` is specified.
- **Lifecycle Commands:** `login`, `status` (live refresh test with masked secrets), and `revoke` (revokes token at Google and deletes the local file).

## Installation & Quick Start

```bash
git clone https://github.com/michaelrapoport/adc-emitter.git
cd adc-emitter
npm install
npm run build
npm test
```

### 1. Provide Your GCP OAuth 2.0 Desktop Client

Download an OAuth 2.0 **Desktop App** client JSON from Google Cloud Console (see [examples/client-config.example.json](examples/client-config.example.json)), or set environment variables:

```bash
export ADC_EMITTER_CLIENT_ID="your-client-id.apps.googleusercontent.com"
export ADC_EMITTER_CLIENT_SECRET="your-client-secret"
```

### 2. Run Login

```bash
node ./dist/index.js login \
  --client-config ./client_secret.json \
  --quota-project my-gcp-project-id
```

Then export `GOOGLE_APPLICATION_CREDENTIALS` using the path printed by `adc-emitter`:

```bash
# Bash / Zsh
export GOOGLE_APPLICATION_CREDENTIALS="$HOME/.config/adc-emitter/credentials.json"
```

```powershell
# PowerShell
$env:GOOGLE_APPLICATION_CREDENTIALS = "$env:APPDATA\adc-emitter\credentials.json"
```

### 3. Check Status or Revoke

```bash
node ./dist/index.js status
node ./dist/index.js revoke
```

## CLI Reference

| Command | Description |
|---|---|
| `adc-emitter login` | Run OAuth 2.0 PKCE loopback login and write `authorized_user` JSON. Supports `--client-config`, `--client-id`, `--client-secret`, `--scopes`, `--quota-project`, `--out`, `--standard-path`, `--no-browser`, `--force`, `--timeout`. |
| `adc-emitter status` | Inspect an ADC file (with masked secrets) and test live access-token refresh. |
| `adc-emitter revoke` | Revoke the stored `refresh_token` via `oauth2.googleapis.com/revoke` and delete the local file. |

## Documentation

- [Concept & Use Cases](docs/01-CONCEPT.md)
- [Software Architecture](docs/02-ARCHITECTURE.md)
- [Build Specification](docs/03-BUILD-SPEC.md)
- [Security Policy](SECURITY.md)
- [Contributing](CONTRIBUTING.md)

## Support & Donations

If you find this project helpful and want to support ongoing open-source work:

- **Cash / Card (GitHub Sponsors):** [https://github.com/sponsors/michaelrapoport](https://github.com/sponsors/michaelrapoport)
- **Crypto:**
  - **Bitcoin (BTC):** `19ZDZWMcUYhwPaHSft7ghB1cuYctBA4VYS`
  - **Ethereum (ETH):** `0xEa467B363C4169eE5FcF2878afA2a97Bd75CB915`
  - **Solana (SOL):** `HwPfCHhCJPXCuTjYYBPqJFSX5TdsREhbCSkUjYdj1Vxq`
  - **Tezos (XTZ):** `tz1bWf2GpN49cxUujBs2rDd852bbDgjKbWWo`

## Author & License

- **Author:** **Michael Rapoport** — [michaelrapoport@gmail.com](mailto:michaelrapoport@gmail.com) · [github.com/michaelrapoport](https://github.com/michaelrapoport)
- **License:** [MIT License](LICENSE) — Copyright (c) 2026 Michael Rapoport
