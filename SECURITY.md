# Security Policy

## Reporting a Vulnerability

If you discover a security issue in `adc-emitter`, please report it privately rather than opening a public issue:

- **Email:** [michaelrapoport@gmail.com](mailto:michaelrapoport@gmail.com)
- **GitHub:** [Private Security Advisories](https://github.com/michaelrapoport/adc-emitter/security/advisories)

## Security Guarantees

- Uses your own Google Cloud OAuth 2.0 Desktop Client credentials with PKCE (`S256`) and cryptographic `state` verification (`crypto.timingSafeEqual`).
- Binds the local callback listener strictly to `127.0.0.1`.
- Writes `authorized_user` credentials atomically with restrictive permissions (`0600` on POSIX, restricted user ACL via `icacls` on Windows).
- Never logs `client_secret`, `refresh_token`, `access_token`, or authorization codes.
- Never overwrites an existing credential file without `--force`, and never writes to the global `gcloud` ADC path without `--standard-path`.
