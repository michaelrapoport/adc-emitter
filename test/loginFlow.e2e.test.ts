import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loginCommand } from '../src/commands/login.js';
import { revokeCommand } from '../src/commands/revoke.js';
import { statusCommand } from '../src/commands/status.js';
import { readAdcFile } from '../src/storage/adcWriter.js';
import { AuthorizedUserCredentialsSchema, type CliOutput } from '../src/types.js';

const TEST_CLIENT_ID = 'test-client-id.apps.googleusercontent.com';
const TEST_CLIENT_SECRET = 'test-client-secret-value';
const TEST_AUTH_CODE = 'test-authorization-code-value';
const TEST_ACCESS_TOKEN = 'test-access-token-value';
const TEST_REFRESH_TOKEN = 'test-refresh-token-value';

interface MockOAuthState {
  omitRefreshToken: boolean;
  revokeMode: 'ok' | 'invalid_token' | 'server_error';
  lastCodeChallenge?: string;
  lastTokenBody?: Record<string, string>;
  lastRevokeToken?: string;
}

function createMemoryOutput() {
  const logs: string[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];
  const output: CliOutput = {
    log: (m) => logs.push(m),
    warn: (m) => warnings.push(m),
    error: (m) => errors.push(m),
  };
  return { output, logs, warnings, errors };
}

describe('Login, Status, and Revoke E2E flow', () => {
  let mockServer: http.Server;
  let baseUrl: string;
  let tempDir: string;
  const mockState: MockOAuthState = {
    omitRefreshToken: false,
    revokeMode: 'ok',
  };

  beforeAll(async () => {
    mockServer = http.createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const rawBody = Buffer.concat(chunks).toString('utf8');
      const params = Object.fromEntries(new URLSearchParams(rawBody).entries());

      if (req.method === 'POST' && url.pathname === '/token') {
        mockState.lastTokenBody = params;

        if (params.grant_type === 'authorization_code') {
          if (
            params.client_id !== TEST_CLIENT_ID ||
            params.client_secret !== TEST_CLIENT_SECRET ||
            params.code !== TEST_AUTH_CODE
          ) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'invalid_grant', error_description: 'Bad code/client' }));
            return;
          }

          if (mockState.lastCodeChallenge) {
            const expected = createHash('sha256')
              .update(params.code_verifier ?? '', 'ascii')
              .digest('base64url');
            if (expected !== mockState.lastCodeChallenge) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'invalid_grant', error_description: 'PKCE mismatch' }));
              return;
            }
          }

          const payload: Record<string, unknown> = {
            access_token: TEST_ACCESS_TOKEN,
            expires_in: 3600,
            scope: 'https://www.googleapis.com/auth/cloud-platform',
            token_type: 'Bearer',
          };
          if (!mockState.omitRefreshToken) {
            payload.refresh_token = TEST_REFRESH_TOKEN;
          }

          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(payload));
          return;
        }

        if (params.grant_type === 'refresh_token') {
          if (
            params.client_id !== TEST_CLIENT_ID ||
            params.client_secret !== TEST_CLIENT_SECRET ||
            params.refresh_token !== TEST_REFRESH_TOKEN
          ) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'invalid_grant', error_description: 'Revoked token' }));
            return;
          }

          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              access_token: TEST_ACCESS_TOKEN,
              expires_in: 3599,
              scope: 'https://www.googleapis.com/auth/cloud-platform',
              token_type: 'Bearer',
            }),
          );
          return;
        }
      }

      if (req.method === 'POST' && url.pathname === '/revoke') {
        mockState.lastRevokeToken = params.token;
        if (mockState.revokeMode === 'invalid_token') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'invalid_token' }));
          return;
        }
        if (mockState.revokeMode === 'server_error') {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'server_error' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{}');
        return;
      }

      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => {
      mockServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = mockServer.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Failed to bind mock OAuth server');
    }
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      mockServer.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'adc-emitter-e2e-'));
    mockState.omitRefreshToken = false;
    mockState.revokeMode = 'ok';
    mockState.lastCodeChallenge = undefined;
    mockState.lastTokenBody = undefined;
    mockState.lastRevokeToken = undefined;
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  async function writeClientConfigFile(): Promise<string> {
    const configPath = path.join(tempDir, 'client_secret.json');
    await fs.writeFile(
      configPath,
      JSON.stringify({
        installed: {
          client_id: TEST_CLIENT_ID,
          client_secret: TEST_CLIENT_SECRET,
          auth_uri: `${baseUrl}/auth`,
          token_uri: `${baseUrl}/token`,
        },
      }),
      'utf8',
    );
    return configPath;
  }

  it('completes login, writes valid ADC JSON without logging secrets, validates status, and revokes cleanly', async () => {
    const clientConfig = await writeClientConfigFile();
    const outPath = path.join(tempDir, 'out', 'adc.json');
    const loginIo = createMemoryOutput();

    const loginResult = await loginCommand(
      {
        clientConfig,
        scopes: ['https://www.googleapis.com/auth/cloud-platform'],
        quotaProject: 'test-quota-project',
        out: outPath,
        standardPath: false,
        timeoutMs: 5000,
        noBrowser: false,
        force: false,
      },
      {
        output: loginIo.output,
        openBrowser: async (authUrl: string) => {
          const parsed = new URL(authUrl);
          expect(parsed.origin).toBe(baseUrl);
          expect(parsed.searchParams.get('client_id')).toBe(TEST_CLIENT_ID);
          expect(parsed.searchParams.get('response_type')).toBe('code');
          expect(parsed.searchParams.get('code_challenge_method')).toBe('S256');
          expect(parsed.searchParams.get('access_type')).toBe('offline');
          expect(parsed.searchParams.get('prompt')).toBe('consent');

          const redirectUri = parsed.searchParams.get('redirect_uri')!;
          const state = parsed.searchParams.get('state')!;
          mockState.lastCodeChallenge = parsed.searchParams.get('code_challenge')!;

          expect(new URL(redirectUri).hostname).toBe('127.0.0.1');

          const callback = new URL(redirectUri);
          callback.searchParams.set('code', TEST_AUTH_CODE);
          callback.searchParams.set('state', state);
          const cbRes = await fetch(callback);
          expect(cbRes.status).toBe(200);
        },
      },
    );

    expect(loginResult.path).toBe(path.resolve(outPath));

    const written = await readAdcFile(outPath);
    const validated = AuthorizedUserCredentialsSchema.parse(written);
    expect(validated).toEqual({
      type: 'authorized_user',
      client_id: TEST_CLIENT_ID,
      client_secret: TEST_CLIENT_SECRET,
      refresh_token: TEST_REFRESH_TOKEN,
      quota_project_id: 'test-quota-project',
    });

    // Verify no secrets leaked in login output
    const allLoginOutput = [...loginIo.logs, ...loginIo.warnings, ...loginIo.errors].join('\n');
    expect(allLoginOutput).not.toContain(TEST_CLIENT_SECRET);
    expect(allLoginOutput).not.toContain(TEST_REFRESH_TOKEN);
    expect(allLoginOutput).not.toContain(TEST_ACCESS_TOKEN);
    expect(allLoginOutput).not.toContain(TEST_AUTH_CODE);

    // Refuses overwrite without --force
    await expect(
      loginCommand(
        {
          clientConfig,
          scopes: ['https://www.googleapis.com/auth/cloud-platform'],
          out: outPath,
          standardPath: false,
          timeoutMs: 5000,
          noBrowser: true,
          force: false,
        },
        { output: createMemoryOutput().output },
      ),
    ).rejects.toThrow(/--force/);

    // Status command checks live refresh and masks secrets
    const statusIo = createMemoryOutput();
    const statusResult = await statusCommand(
      { file: outPath, tokenUri: `${baseUrl}/token` },
      { output: statusIo.output },
    );

    expect(statusResult.valid).toBe(true);
    expect(statusResult.clientId).toBe(TEST_CLIENT_ID);
    expect(statusResult.quotaProjectId).toBe('test-quota-project');

    const allStatusOutput = [...statusIo.logs, ...statusIo.warnings, ...statusIo.errors].join('\n');
    expect(allStatusOutput).not.toContain(TEST_CLIENT_SECRET);
    expect(allStatusOutput).not.toContain(TEST_REFRESH_TOKEN);
    expect(allStatusOutput).not.toContain(TEST_ACCESS_TOKEN);
    expect(allStatusOutput).toContain('****alue');

    // Revoke command calls endpoint and deletes file
    const revokeIo = createMemoryOutput();
    const revokeResult = await revokeCommand(
      { file: outPath, revokeUri: `${baseUrl}/revoke` },
      { output: revokeIo.output },
    );

    expect(revokeResult.remoteStatus).toBe('revoked');
    expect(revokeResult.deleted).toBe(true);
    expect(mockState.lastRevokeToken).toBe(TEST_REFRESH_TOKEN);
    await expect(fs.stat(outPath)).rejects.toThrow();

    const allRevokeOutput = [...revokeIo.logs, ...revokeIo.warnings, ...revokeIo.errors].join('\n');
    expect(allRevokeOutput).not.toContain(TEST_REFRESH_TOKEN);
  });

  it('fails with an actionable error when Google omits refresh_token', async () => {
    mockState.omitRefreshToken = true;
    const clientConfig = await writeClientConfigFile();
    const outPath = path.join(tempDir, 'no-refresh.json');

    await expect(
      loginCommand(
        {
          clientConfig,
          scopes: ['https://www.googleapis.com/auth/cloud-platform'],
          out: outPath,
          standardPath: false,
          timeoutMs: 5000,
          noBrowser: false,
          force: false,
        },
        {
          output: createMemoryOutput().output,
          openBrowser: async (authUrl) => {
            const parsed = new URL(authUrl);
            mockState.lastCodeChallenge = parsed.searchParams.get('code_challenge')!;
            const cb = new URL(parsed.searchParams.get('redirect_uri')!);
            cb.searchParams.set('code', TEST_AUTH_CODE);
            cb.searchParams.set('state', parsed.searchParams.get('state')!);
            await fetch(cb);
          },
        },
      ),
    ).rejects.toThrow(/refresh_token/i);
  });

  it('removes local ADC file even when remote revocation returns invalid_token or fails with network error', async () => {
    const clientConfig = await writeClientConfigFile();
    const outPath1 = path.join(tempDir, 'already-revoked.json');
    const outPath2 = path.join(tempDir, 'network-fail.json');

    const doLogin = async (target: string) =>
      loginCommand(
        {
          clientConfig,
          scopes: ['https://www.googleapis.com/auth/cloud-platform'],
          out: target,
          standardPath: false,
          timeoutMs: 5000,
          noBrowser: false,
          force: false,
        },
        {
          output: createMemoryOutput().output,
          openBrowser: async (authUrl) => {
            const parsed = new URL(authUrl);
            mockState.lastCodeChallenge = parsed.searchParams.get('code_challenge')!;
            const cb = new URL(parsed.searchParams.get('redirect_uri')!);
            cb.searchParams.set('code', TEST_AUTH_CODE);
            cb.searchParams.set('state', parsed.searchParams.get('state')!);
            await fetch(cb);
          },
        },
      );

    await doLogin(outPath1);
    mockState.revokeMode = 'invalid_token';
    const io1 = createMemoryOutput();
    const res1 = await revokeCommand(
      { file: outPath1, revokeUri: `${baseUrl}/revoke` },
      { output: io1.output },
    );
    expect(res1.remoteStatus).toBe('already_invalid');
    expect(res1.deleted).toBe(true);
    await expect(fs.stat(outPath1)).rejects.toThrow();

    await doLogin(outPath2);
    mockState.revokeMode = 'server_error';
    const io2 = createMemoryOutput();
    const res2 = await revokeCommand(
      { file: outPath2, revokeUri: `${baseUrl}/revoke` },
      { output: io2.output },
    );
    expect(res2.remoteStatus).toBe('network_warning');
    expect(res2.deleted).toBe(true);
    expect(io2.warnings.length).toBeGreaterThan(0);
    await expect(fs.stat(outPath2)).rejects.toThrow();
  });
});
