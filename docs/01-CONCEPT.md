# Concept Document: ADC Emitter

## 1. Problem Statement

Google Cloud client libraries (Node.js, Python, Go, Java, Rust) automatically discover credentials through **Application Default Credentials (ADC)**. On developer workstations, ADC is commonly populated by running:

```bash
gcloud auth application-default login
```

However, requiring the full `gcloud` CLI introduces friction in several legitimate scenarios:
- **Minimalist / Containerized Dev Environments:** Base images (`alpine`, `node:slim`, `python:slim`) do not include `gcloud`, and adding the Google Cloud SDK bloats image size and build time.
- **Portable or Embedded CLI Tools:** Distributing a self-contained binary or Node/Python tool to developers or analysts who should not be forced to install and manage `gcloud` components.
- **Multi-Project / Multi-Profile Isolation:** Maintaining separate, explicit `authorized_user` ADC files per project workspace (via `GOOGLE_APPLICATION_CREDENTIALS`) without mutating the user's global `~/.config/gcloud` state.

## 2. Core Concept

`adc-emitter` is a single-purpose, zero-bloat CLI tool that:
1. Reads a **user-supplied** Google Cloud OAuth 2.0 Desktop Client configuration (`client_id` and `client_secret` from the user's own GCP project, or via env vars / flags).
2. Starts a temporary `127.0.0.1` loopback HTTP callback server on an ephemeral port.
3. Opens the system browser to Google's official OAuth 2.0 authorization endpoint (`https://accounts.google.com/o/oauth2/v2/auth`) using **PKCE (RFC 7636, `S256`)** and a cryptographic `state` parameter.
4. Exchanges the authorization code at `https://oauth2.googleapis.com/token` for an `access_token` and `refresh_token`.
5. Writes a standard `authorized_user` JSON credential file (optionally including `quota_project_id`) with restrictive permissions (`0600` on POSIX, user-only ACL on Windows).
6. Prints an export command or writes to a specified `--out` path so downstream SDKs can consume it via `GOOGLE_APPLICATION_CREDENTIALS`.

## 3. Useful Circumstances ("When to Use")

| Circumstance | Why `adc-emitter` Helps |
|---|---|
| **Devcontainers & WSL/Docker** | Avoids installing `gcloud` inside every container just to test Vertex AI or Cloud Storage SDK calls. |
| **Isolated Workspace Profiles** | Generates project-scoped ADC files (`.secrets/adc.json`, gitignored) per GCP project instead of overwriting global ADC. |
| **Custom Scope Minimization** | Requests only the exact OAuth scopes needed (e.g., `cloud-platform` or narrower scopes where supported) rather than broad defaults. |
| **CI Bootstrap / Onboarding Scripts** | Lets local setup scripts guide a developer through one browser sign-in using the team's OAuth Desktop client. |

## 4. Security Boundaries & Non-Goals

- **Sanctioned Credentials Only:** Users MUST supply their own Google Cloud OAuth 2.0 Client ID/Secret created in their GCP Console (APIs & Services -> Credentials -> Desktop App). This tool MUST NEVER embed, extract, or spoof first-party Google CLI or IDE client credentials.
- **No Bypass of IAM or Billing:** The resulting `authorized_user` file authenticates as the consenting Google user and remains strictly governed by GCP IAM roles, organization policies, and `quota_project_id` billing.
- **Local Secret Protection:** Output files contain a long-lived `refresh_token`. They must never be committed to source control, must use restrictive permissions, and the CLI must support `--revoke` to call Google's token revocation endpoint (`https://oauth2.googleapis.com/revoke`) and delete the file.
- **Non-Goals:** Replacing `gcloud` for infrastructure management (`gcloud compute`, `gcloud run`, etc.), acting as a background daemon/proxy, or storing secrets in cloud databases.
