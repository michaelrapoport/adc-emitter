![adc-emitter banner](assets/banner.png)

# adc-emitter

**Standalone Google OAuth 2.0 PKCE CLI that emits standard Application Default Credentials (`authorized_user`) JSON—without installing the `gcloud` CLI.**

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/Node.js-%3E%3D20-339933.svg)](https://nodejs.org/)
[![Sponsor](https://img.shields.io/badge/Sponsor-GitHub%20Sponsors-ea4aaa.svg)](https://github.com/sponsors/michaelrapoport)

`adc-emitter` gives developers, container builds, and lightweight automation toolkits a clean browser OAuth 2.0 login using **your own** Google Cloud OAuth 2.0 Desktop Client. It writes a compliant `authorized_user` JSON file ready for `GOOGLE_APPLICATION_CREDENTIALS`, freeing minimal environments from carrying the full Google Cloud SDK.

---

## What Makes It Different

- **Zero `gcloud` Dependency:** Implements the complete OAuth 2.0 PKCE (`S256`) loopback flow in pure Node.js/TypeScript—ideal for slim Docker containers, devcontainers, and portable setups.
- **Clobber-Safe Credential Paths:** Writes to an isolated `adc-emitter` config path by default (`~/.config/adc-emitter/credentials.json` or `%APPDATA%\adc-emitter\credentials.json`) and refuses to overwrite existing files without `--force` or touch global `gcloud` ADC unless `--standard-path` is passed.
- **Hardened File & Token Hygiene:** Writes credentials atomically (`temp -> fsync -> rename`) with restrictive permissions (`0600` on POSIX, `icacls` user ACLs on Windows), verifies OAuth `state` with `crypto.timingSafeEqual`, and never prints secrets or tokens to logs.

## Key Capabilities

- **Browser or Headless URL Login:** Opens the system browser automatically on an ephemeral `127.0.0.1:0` callback server, or prints the authorization URL with `--no-browser`.
- **Quota Project Support:** Embeds `quota_project_id` via `--quota-project` for Vertex AI and GCP billing attribution.
- **Live Refresh Verification (`status`):** Masks sensitive fields and performs a live refresh test against `oauth2.googleapis.com/token`.
- **Clean Teardown (`revoke`):** Revokes the refresh token at Google's revocation endpoint before removing the local credential file.

## Tech Stack

- **Runtime & CLI:** TypeScript (ESM), Node.js `>=20`, `commander`, `open`
- **Auth & Security:** Native `fetch`, `node:crypto` (PKCE `S256` & constant-time `state`), POSIX `0600` / Windows `icacls`
- **Validation & Testing:** `zod`, `vitest` (unit + mocked OAuth loopback e2e suite)

## Quick Start

```bash
git clone https://github.com/michaelrapoport/adc-emitter.git
cd adc-emitter
npm install
npm run build
npm test
```

Provide your Google Cloud OAuth 2.0 **Desktop App** client JSON (see [examples/client-config.example.json](examples/client-config.example.json)) or set `ADC_EMITTER_CLIENT_ID` / `ADC_EMITTER_CLIENT_SECRET`, then run:

```bash
node ./dist/index.js login --client-config ./client_secret.json --quota-project your-gcp-project
```

Export the emitted path for any Google Cloud or Vertex AI SDK:

```bash
export GOOGLE_APPLICATION_CREDENTIALS="$HOME/.config/adc-emitter/credentials.json"
```

## Modes & Output Targets

| Mode / Flag | Purpose | Behavior |
|---|---|---|
| **Isolated Workspace Profile** (default) | Per-project or container ADC without mutating global `gcloud` state | Writes to `~/.config/adc-emitter/credentials.json` (or `%APPDATA%\adc-emitter\credentials.json`) |
| **Custom Target (`--out <file>`)** | Project-local or mounted secret path | Writes atomically to `<file>`; requires `--force` if file exists |
| **Standard Path (`--standard-path`)** | Drop-in global `gcloud` ADC compatibility | Targets `~/.config/gcloud/application_default_credentials.json` (requires `--force` to overwrite) |
| **Headless (`--no-browser`)** | SSH sessions, WSL, or remote containers | Prints the PKCE authorization URL instead of launching a browser |

## Documentation

- [Concept & Use Cases](docs/01-CONCEPT.md)
- [Software Architecture](docs/02-ARCHITECTURE.md)
- [Build Specification](docs/03-BUILD-SPEC.md)
- [Security Policy](SECURITY.md)
- [Contributing](CONTRIBUTING.md)

## Support

If this project saves you time in containers, CI, or local GCP workflows, consider supporting its development:

- **GitHub Sponsors (Cash / Card):** [https://github.com/sponsors/michaelrapoport](https://github.com/sponsors/michaelrapoport)
- **Buy Me a Coffee:** [https://www.buymeacoffee.com/michaelrapoport](https://www.buymeacoffee.com/michaelrapoport)
- **Ko-fi:** [https://ko-fi.com/michaelrapoport](https://ko-fi.com/michaelrapoport)
- **Crypto:**
  - **Bitcoin (BTC):** `19ZDZWMcUYhwPaHSft7ghB1cuYctBA4VYS`
  - **Ethereum (ETH):** `0xEa467B363C4169eE5FcF2878afA2a97Bd75CB915`
  - **Solana (SOL):** `HwPfCHhCJPXCuTjYYBPqJFSX5TdsREhbCSkUjYdj1Vxq`
  - **Tezos (XTZ):** `tz1bWf2GpN49cxUujBs2rDd852bbDgjKbWWo`

## Author & License

- **Author:** **Michael Rapoport** — [michaelrapoport@gmail.com](mailto:michaelrapoport@gmail.com) · [github.com/michaelrapoport](https://github.com/michaelrapoport)
- **License:** [MIT License](LICENSE)
