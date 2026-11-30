import readline from 'node:readline/promises';
import open from 'open';
import { buildAuthorizationUrl, exchangeCodeForTokens, resolveClientConfig } from '../oauth/client.js';
import { waitForOAuthCallback } from '../oauth/loopbackServer.js';
import { generatePkcePair, generateState } from '../oauth/pkce.js';
import { ensureWritableTarget, writeAdcFile } from '../storage/adcWriter.js';
import { resolveOutputPath } from '../storage/paths.js';
import {
  DEFAULT_SCOPES,
  DEFAULT_TIMEOUT_MS,
  defaultCliOutput,
  type AuthorizedUserCredentials,
  type CliOutput,
  type LoginOptions,
} from '../types.js';

export interface LoginCommandDeps {
  output?: CliOutput;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  homeDir?: string;
  openBrowser?: (url: string) => Promise<void>;
  confirmOverwrite?: (targetPath: string) => Promise<boolean>;
}

export interface LoginResult {
  path: string;
  warnings: string[];
  aclHardened: boolean;
}

function createTtyOverwritePrompter(): ((targetPath: string) => Promise<boolean>) | undefined {
  if (!process.stdin.isTTY || !process.stderr.isTTY) {
    return undefined;
  }
  return async (targetPath: string) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stderr,
    });
    try {
      const answer = await rl.question(
        `Credential file "${targetPath}" already exists. Overwrite? (y/N) `,
      );
      return /^y(es)?$/i.test(answer.trim());
    } finally {
      rl.close();
    }
  };
}

/**
 * Execute the OAuth 2.0 PKCE loopback login flow and write the authorized_user ADC file.
 */
export async function loginCommand(
  options: LoginOptions,
  deps: LoginCommandDeps = {},
): Promise<LoginResult> {
  const out = deps.output ?? defaultCliOutput;
  const env = deps.env ?? process.env;
  const platform = deps.platform ?? process.platform;
  const homeDir = deps.homeDir;

  const scopes =
    options.scopes.length > 0 ? options.scopes : [...DEFAULT_SCOPES];
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;

  const clientConfig = await resolveClientConfig(
    {
      clientId: options.clientId,
      clientSecret: options.clientSecret,
      clientConfigPath: options.clientConfig,
    },
    env,
  );

  const targetPath = resolveOutputPath(
    { out: options.out, standardPath: options.standardPath },
    platform,
    env,
    homeDir,
  );

  const confirmOverwrite = deps.confirmOverwrite ?? createTtyOverwritePrompter();

  // Enforce standard-path and overwrite guards before initiating browser consent
  await ensureWritableTarget(targetPath, {
    force: options.force,
    standardPath: options.standardPath,
    confirmOverwrite,
    platform,
    env,
    homeDir,
  });

  const pkce = generatePkcePair();
  const state = generateState();

  const callbackServer = await waitForOAuthCallback(state, timeoutMs);

  try {
    const authUrl = buildAuthorizationUrl({
      clientId: clientConfig.clientId,
      redirectUri: callbackServer.redirectUri,
      scopes,
      state,
      codeChallenge: pkce.codeChallenge,
      authUri: clientConfig.authUri,
    });

    if (options.noBrowser) {
      out.log('Open the following URL in your browser to authenticate:');
      out.log(authUrl);
    } else {
      out.log('Opening browser for Google OAuth 2.0 consent...');
      const launchBrowser =
        deps.openBrowser ??
        (async (url: string) => {
          await open(url);
        });
      try {
        await launchBrowser(authUrl);
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        out.warn(
          `Could not launch system browser automatically (${detail}). Open this URL manually:`,
        );
        out.log(authUrl);
      }
    }

    const { code } = await callbackServer.codePromise;
    await callbackServer.close();

    const tokens = await exchangeCodeForTokens({
      code,
      clientId: clientConfig.clientId,
      clientSecret: clientConfig.clientSecret,
      redirectUri: callbackServer.redirectUri,
      codeVerifier: pkce.codeVerifier,
      tokenUri: clientConfig.tokenUri,
    });

    const quotaProject = options.quotaProject?.trim();
    const credentials: AuthorizedUserCredentials = {
      type: 'authorized_user',
      client_id: clientConfig.clientId,
      client_secret: clientConfig.clientSecret,
      refresh_token: tokens.refreshToken,
      ...(quotaProject ? { quota_project_id: quotaProject } : {}),
    };

    const writeResult = await writeAdcFile(targetPath, credentials, {
      force: true, // Already verified by pre-flight ensureWritableTarget above
      standardPath: options.standardPath,
      platform,
      env,
      homeDir,
    });

    for (const warning of writeResult.warnings) {
      out.warn(`Warning: ${warning}`);
    }

    out.log(`ADC credentials written to: ${writeResult.path}`);
    out.log('');
    out.log('To use these credentials with Google Cloud / Vertex AI SDKs:');
    out.log(`  bash/zsh:   export GOOGLE_APPLICATION_CREDENTIALS="${writeResult.path}"`);
    out.log(`  PowerShell: $env:GOOGLE_APPLICATION_CREDENTIALS="${writeResult.path}"`);

    return writeResult;
  } finally {
    await callbackServer.close();
  }
}
