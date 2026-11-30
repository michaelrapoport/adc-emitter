# LLM Build Specification: ADC Emitter

## 1. Tech Stack

- **Language:** TypeScript (Node.js >= 20 LTS, ESM)
- **CLI Framework:** `commander`
- **Validation:** `zod`
- **Browser Launch:** `open`
- **Google OAuth / HTTP:** Native `fetch` (Node 20+) or `google-auth-library` (`OAuth2Client`)
- **Testing:** `vitest`

> Verify exact API signatures of installed `google-auth-library` and `open` versions before writing code.

## 2. Phased Implementation Plan

### Phase 1: Project Scaffolding & Core Types
1. Initialize `package.json` (`"type": "module"`, bin entry `"adc-emitter": "./dist/index.js"`) and strict `tsconfig.json`.
2. Create `src/types.ts` with Zod schemas for:
   - `InstalledClientConfig` (supports Google Console `installed` JSON wrapper `{ installed: { client_id, client_secret, auth_uri, token_uri } }` as well as direct `{ client_id, client_secret }`).
   - `AuthorizedUserCredentials` (`type: "authorized_user"`, `client_id`, `client_secret`, `refresh_token`, optional `quota_project_id`).
   - `LoginOptions` (scopes, quotaProject, outPath, standardPath, timeoutMs, noBrowser).

### Phase 2: PKCE & Loopback OAuth Modules
1. Implement `src/oauth/pkce.ts`:
   - `generatePkcePair()`: 32-byte random `code_verifier` (base64url) + SHA-256 `code_challenge` (base64url).
   - `generateState()`: 32-byte random `state` string.
   - `constantTimeEqual(a: string, b: string): boolean`.
2. Implement `src/oauth/loopbackServer.ts`:
   - `waitForOAuthCallback(expectedState: string, timeoutMs: number)`:
     - Binds `http.createServer` exclusively to `127.0.0.1` port `0`.
     - Exposes `redirectUri` (`http://127.0.0.1:${port}/callback`) and `codePromise`.
     - Handles `error` query param from Google (e.g., `access_denied`), missing `code`, and `state` mismatch (returns HTTP 400).
     - Serves minimal static HTML success/error responses with `Content-Security-Policy: default-src 'none'` and closes sockets cleanly.
3. Implement `src/oauth/client.ts`:
   - `buildAuthorizationUrl(...)`: constructs URL with `response_type=code`, `access_type=offline`, `prompt=consent`, `code_challenge_method=S256`.
   - `exchangeCodeForTokens(...)`: POST `application/x-www-form-urlencoded` to token endpoint.
   - `refreshAccessToken(creds)` & `revokeToken(token)`: used by `status` and `revoke` commands.

### Phase 3: Secure ADC Storage & Path Resolution
1. Implement `src/storage/paths.ts`:
   - Resolve OS-specific `adc-emitter` default path and standard ADC path (`%APPDATA%\gcloud\application_default_credentials.json` on Windows, `$XDG_CONFIG_HOME` / `~/.config/gcloud/application_default_credentials.json` on POSIX).
   - Refuse overwriting an existing file unless `--force` is passed (or prompt interactively if TTY).
2. Implement `src/storage/adcWriter.ts`:
   - Validate output object against `AuthorizedUserCredentialsSchema`.
   - Write atomically (`temp file -> fsync -> rename`) with `0o600` file mode and `0o700` parent dir.
   - On Windows, restrict ACLs or emit a clear warning if running in an environment where `icacls` is unavailable.

### Phase 4: CLI Commands (`login`, `status`, `revoke`)
1. `adc-emitter login`:
   - Flags: `--client-config <file>`, `--client-id <id>`, `--client-secret <secret>`, `--scopes <csv>` (default `https://www.googleapis.com/auth/cloud-platform`), `--quota-project <id>`, `--out <file>`, `--standard-path`, `--no-browser`, `--force`.
   - Prints URL if `--no-browser` or browser launch fails.
   - Outputs shell-specific `export GOOGLE_APPLICATION_CREDENTIALS=...` (bash/zsh) and `$env:GOOGLE_APPLICATION_CREDENTIALS=...` (PowerShell) snippets.
2. `adc-emitter status [--file <path>]`:
   - Reads ADC file, masks `client_secret` and `refresh_token`, attempts a live `refreshAccessToken` test, reports validity, scopes/expiry, and `quota_project_id`.
3. `adc-emitter revoke [--file <path>]`:
   - Calls `revokeToken` on `refresh_token`, removes local ADC file even if Google reports token already expired/revoked (while surfacing warning if network failed).

### Phase 5: Automated Testing
1. `test/pkce.test.ts`: Verify RFC 7636 S256 challenge encoding and state uniqueness.
2. `test/loopbackServer.test.ts`: Test valid callback, invalid `state` rejection, OAuth `error=access_denied`, and timeout cleanup.
3. `test/adcWriter.test.ts`: Verify atomic write, schema validation, overwrite protection without `--force`, and POSIX `0600` mode.
4. `test/loginFlow.e2e.test.ts`: Spin up a mock OAuth token HTTP server, drive `login` with mocked browser/HTTP callback, verify emitted JSON matches `AuthorizedUserCredentialsSchema`, and verify `revoke` cleans up.

## 3. Acceptance Criteria

- [ ] `npm run build` (`tsc --noEmit`) succeeds with zero errors.
- [ ] `npm test` (`vitest run`) passes all unit and mocked e2e tests.
- [ ] Generated JSON file is accepted by `@google-cloud/vertexai` or `google-auth-library` `GoogleAuth` when `GOOGLE_APPLICATION_CREDENTIALS` points to it (verified with a real GCP OAuth Desktop client in manual smoke test).
- [ ] No secret values (`client_secret`, `refresh_token`, `access_token`) are ever printed to console logs.

## 4. Guardrails for the Implementing LLM

- **Do NOT** hardcode any `client_id` or `client_secret` in source code or tests (use clearly fake test strings like `test-client-id` in unit tests).
- **Do NOT** bind the loopback server to `0.0.0.0`; always bind strictly to `127.0.0.1`.
- **Do NOT** ignore `state` verification or skip PKCE.
- **Do NOT** write `application_default_credentials.json` in `~/.config/gcloud` without an explicit `--standard-path` flag and overwrite guard (`--force`).
