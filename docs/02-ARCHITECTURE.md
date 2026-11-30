# Software Architecture: ADC Emitter

## 1. System Context

```mermaid
flowchart LR
    User["Developer / User"] -->|"Runs adc-emitter login"| CLI["adc-emitter CLI"]
    CLI -->|"Starts ephemeral listener"| Loopback["Loopback HTTP Server (127.0.0.1:ephemeral)"]
    CLI -->|"Opens browser with PKCE + state"| Browser["System Web Browser"]
    Browser -->|"User consents"| GoogleAuth["Google OAuth 2.0 Auth Endpoint"]
    GoogleAuth -->|"Redirects ?code=...&state=..."| Loopback
    Loopback -->|"Passes auth code"| CLI
    CLI -->|"POST code + code_verifier"| GoogleToken["Google OAuth 2.0 Token Endpoint"]
    GoogleToken -->|"Returns access_token + refresh_token"| CLI
    CLI -->|"Atomic write (0600 / User ACL)"| ADCFile["authorized_user JSON File"]
    App["Downstream GCP / Vertex AI SDK"] -->|"Reads GOOGLE_APPLICATION_CREDENTIALS"| ADCFile
```

## 2. Authentication Sequence

```mermaid
sequenceDiagram
    participant U as User
    participant C as adc-emitter CLI
    participant S as Loopback Server (127.0.0.1)
    participant B as Browser
    participant G as Google OAuth2

    C->>C: Generate code_verifier, code_challenge (S256), state
    C->>S: Bind 127.0.0.1:0 (OS-assigned free port)
    S-->>C: Listening on http://127.0.0.1:<port>/callback
    C->>B: Open auth URL (client_id, redirect_uri, scope, state, code_challenge, access_type=offline, prompt=consent)
    B->>G: User authenticates & grants consent
    G-->>B: 302 Redirect to http://127.0.0.1:<port>/callback?code=...&state=...
    B->>S: GET /callback?code=...&state=...
    S->>C: Validate state == expected_state (constant-time)
    S-->>B: Return clean HTML ("Authentication complete. You may close this tab.")
    C->>S: Shutdown loopback server
    C->>G: POST /token (code, client_id, client_secret, redirect_uri, code_verifier, grant_type=authorization_code)
    G-->>C: { access_token, refresh_token, expires_in, scope, token_type }
    C->>C: Validate refresh_token present
    C->>C: Write authorized_user JSON atomically with restrictive permissions
    C-->>U: Print path & GOOGLE_APPLICATION_CREDENTIALS instructions
```

## 3. Target Repository Layout

```text
adc-emitter/
├── package.json
├── tsconfig.json
├── README.md
├── docs/
│   ├── 01-CONCEPT.md
│   ├── 02-ARCHITECTURE.md
│   └── 03-BUILD-SPEC.md
├── src/
│   ├── index.ts                 # CLI entry point (commander)
│   ├── commands/
│   │   ├── login.ts             # Orchestrates OAuth flow + file emission
│   │   ├── status.ts            # Inspects ADC file, tests token refresh
│   │   └── revoke.ts            # Revokes refresh_token + deletes ADC file
│   ├── oauth/
│   │   ├── pkce.ts              # Cryptographic state & S256 verifier/challenge
│   │   ├── loopbackServer.ts    # Ephemeral 127.0.0.1 callback HTTP server with timeout
│   │   └── client.ts            # Token exchange, refresh verification, revocation
│   ├── storage/
│   │   ├── adcWriter.ts         # Schema validation, atomic write, POSIX/Windows ACLs
│   │   └── paths.ts             # OS-specific default ADC paths & path safety checks
│   └── types.ts                 # Interfaces & Zod schemas
└── test/
    ├── pkce.test.ts
    ├── loopbackServer.test.ts
    ├── adcWriter.test.ts
    └── loginFlow.e2e.test.ts    # Uses mock local OAuth token server
```

## 4. Data Contracts & File Formats

### 4.1 Emitted `authorized_user` JSON Format
Standard format consumed by Google Cloud Auth Libraries (`google-auth-library`, `google-auth` Python, Go `golang.org/x/oauth2/google`):

```json
{
  "type": "authorized_user",
  "client_id": "1234567890-abc.apps.googleusercontent.com",
  "client_secret": "GOCSPX-...",
  "refresh_token": "1//0g...",
  "quota_project_id": "my-gcp-project-id"
}
```

- `quota_project_id` is omitted if the user did not supply `--quota-project`.
- Must be validated with a strict schema before writing.

### 4.2 OAuth Client Input Sources (Precedence)
1. CLI flags: `--client-id`, `--client-secret`, or `--client-config <path/to/client_secret.json>` (supports standard Google Cloud downloaded `installed` JSON format).
2. Environment variables: `ADC_EMITTER_CLIENT_ID`, `ADC_EMITTER_CLIENT_SECRET`, `ADC_EMITTER_CLIENT_CONFIG`.

### 4.3 Default Output Path Resolution
- If `--out <path>` is passed: write to `<path>` (creating parent dirs with `0700` on POSIX).
- Otherwise, check `GOOGLE_APPLICATION_CREDENTIALS`? **No**—do not silently overwrite an existing `GOOGLE_APPLICATION_CREDENTIALS` target unless `--out` explicitly targets it or `--force` is confirmed, to avoid clobbering service account keys. Default to an explicit local path such as:
  - Windows: `%APPDATA%\adc-emitter\credentials.json` (or standard `%APPDATA%\gcloud\application_default_credentials.json` only when `--standard-path` is explicitly flagged).
  - POSIX: `~/.config/adc-emitter/credentials.json` (or `~/.config/gcloud/application_default_credentials.json` only with `--standard-path`).

## 5. Security & Reliability Controls

- **CSRF Protection:** `state` must be 32 random bytes (hex/base64url) verified with `crypto.timingSafeEqual`.
- **Timeout:** Loopback server automatically shuts down and rejects after 180 seconds if the user does not complete consent.
- **No Token Logging:** `client_secret`, `refresh_token`, `access_token`, and authorization `code` must never appear in stdout, stderr, or debug logs.
- **Atomic File Write:** Write to `<target>.tmp.<pid>` with `mode: 0o600`, fsync, then rename to `<target>`. On Windows, optionally apply `icacls <file> /inheritance:r /grant:r "$env:USERNAME:(R,W)"` or Node `fs.chmod` + warning if ACL hardening cannot be verified.
- **Refresh Token Guarantee:** Pass `access_type=offline` and `prompt=consent` on the auth URL; if Google still omits `refresh_token`, fail with an actionable error explaining how to revoke prior app access or pass `prompt=consent`.
