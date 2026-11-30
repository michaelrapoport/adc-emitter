# Contributing to `adc-emitter`

Thank you for your interest in improving `adc-emitter`!

## Development Setup

```bash
npm install
npm run build
npm test
```

## Guidelines

1. Keep TypeScript strict mode (`tsc --noEmit`) passing with zero errors.
2. Add or update Vitest tests under `test/` for any behavioral change.
3. Never hardcode OAuth client secrets, refresh tokens, or real GCP credentials in source or test files.
4. Preserve strict `127.0.0.1` loopback binding, PKCE `S256`, constant-time `state` comparison, and `--force` / `--standard-path` overwrite protections.
5. Open a pull request against `main` with a clear summary and test verification results.

## Maintainer

- **Michael Rapoport** — [michaelrapoport@gmail.com](mailto:michaelrapoport@gmail.com) · [GitHub](https://github.com/michaelrapoport)
