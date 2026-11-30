import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createProgram } from '../src/index.js';
import { buildAuthorizationUrl, resolveClientConfig } from '../src/oauth/client.js';

describe('OAuth client config resolution and CLI parsing', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'adc-emitter-client-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('supports installed wrapper and direct JSON client configs with CLI > env precedence', async () => {
    const installedPath = path.join(tempDir, 'installed.json');
    await fs.writeFile(
      installedPath,
      JSON.stringify({
        installed: {
          client_id: 'installed-client-id',
          client_secret: 'installed-client-secret',
          auth_uri: 'https://accounts.google.com/o/oauth2/v2/auth',
          token_uri: 'https://oauth2.googleapis.com/token',
        },
      }),
      'utf8',
    );

    const directPath = path.join(tempDir, 'direct.json');
    await fs.writeFile(
      directPath,
      JSON.stringify({
        client_id: 'direct-client-id',
        client_secret: 'direct-client-secret',
      }),
      'utf8',
    );

    // 1. CLI --client-config (installed format) wins over env vars
    const fromCliConfig = await resolveClientConfig(
      { clientConfigPath: installedPath },
      {
        ADC_EMITTER_CLIENT_ID: 'env-client-id',
        ADC_EMITTER_CLIENT_SECRET: 'env-client-secret',
      },
    );
    expect(fromCliConfig.clientId).toBe('installed-client-id');
    expect(fromCliConfig.clientSecret).toBe('installed-client-secret');

    // 2. CLI --client-id / --client-secret win over CLI --client-config and env
    const fromCliFlags = await resolveClientConfig(
      {
        clientId: 'flag-client-id',
        clientSecret: 'flag-client-secret',
        clientConfigPath: installedPath,
      },
      {
        ADC_EMITTER_CLIENT_ID: 'env-client-id',
        ADC_EMITTER_CLIENT_SECRET: 'env-client-secret',
      },
    );
    expect(fromCliFlags.clientId).toBe('flag-client-id');
    expect(fromCliFlags.clientSecret).toBe('flag-client-secret');

    // 3. Env vars win over env ADC_EMITTER_CLIENT_CONFIG
    const fromEnvVars = await resolveClientConfig(
      {},
      {
        ADC_EMITTER_CLIENT_ID: 'env-client-id',
        ADC_EMITTER_CLIENT_SECRET: 'env-client-secret',
        ADC_EMITTER_CLIENT_CONFIG: directPath,
      },
    );
    expect(fromEnvVars.clientId).toBe('env-client-id');
    expect(fromEnvVars.clientSecret).toBe('env-client-secret');

    // 4. Env ADC_EMITTER_CLIENT_CONFIG (direct format) works as fallback
    const fromEnvConfig = await resolveClientConfig(
      {},
      { ADC_EMITTER_CLIENT_CONFIG: directPath },
    );
    expect(fromEnvConfig.clientId).toBe('direct-client-id');
    expect(fromEnvConfig.clientSecret).toBe('direct-client-secret');

    // 5. Missing credentials throws clear error
    await expect(resolveClientConfig({}, {})).rejects.toThrow(/Missing OAuth client credentials/);
  });

  it('builds Google OAuth authorization URL with PKCE S256 and offline consent params', () => {
    const url = new URL(
      buildAuthorizationUrl({
        clientId: 'test-client-id',
        redirectUri: 'http://127.0.0.1:43210/callback',
        scopes: ['https://www.googleapis.com/auth/cloud-platform', 'openid'],
        state: 'test-state-123',
        codeChallenge: 'test-challenge-456',
      }),
    );

    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(url.searchParams.get('client_id')).toBe('test-client-id');
    expect(url.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:43210/callback');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('scope')).toBe(
      'https://www.googleapis.com/auth/cloud-platform openid',
    );
    expect(url.searchParams.get('state')).toBe('test-state-123');
    expect(url.searchParams.get('code_challenge')).toBe('test-challenge-456');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('prompt')).toBe('consent');
  });

  it('registers login, status, and revoke subcommands and options cleanly', () => {
    const program = createProgram();
    const commandNames = program.commands.map((c) => c.name());
    expect(commandNames).toEqual(['login', 'status', 'revoke']);

    const loginCmd = program.commands.find((c) => c.name() === 'login')!;
    const longFlags = loginCmd.options.map((o) => o.long);
    expect(longFlags).toEqual(
      expect.arrayContaining([
        '--client-config',
        '--client-id',
        '--client-secret',
        '--scopes',
        '--quota-project',
        '--out',
        '--standard-path',
        '--no-browser',
        '--force',
        '--timeout',
      ]),
    );
  });
});
