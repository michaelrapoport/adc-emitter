import fs from 'node:fs/promises';
import path from 'node:path';
import {
  DEFAULT_AUTH_URI,
  DEFAULT_REVOKE_URI,
  DEFAULT_TOKEN_URI,
  InstalledClientConfigSchema,
  type AuthorizedUserCredentials,
  type OAuthTokens,
  type RefreshTokenVerification,
  type ResolvedClientConfig,
  type RevokeResult,
} from '../types.js';

export interface ResolveClientConfigInput {
  clientId?: string;
  clientSecret?: string;
  clientConfigPath?: string;
}

function extractClientFields(raw: unknown): {
  client_id: string;
  client_secret: string;
  auth_uri?: string;
  token_uri?: string;
} {
  const parsed = InstalledClientConfigSchema.parse(raw);
  if ('installed' in parsed) {
    return parsed.installed;
  }
  return parsed;
}

async function readClientConfigFile(configPath: string) {
  const resolved = path.resolve(configPath);
  let rawText: string;
  try {
    rawText = await fs.readFile(resolved, 'utf8');
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to read OAuth client config file "${resolved}": ${detail}`);
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    throw new Error(`OAuth client config file "${resolved}" does not contain valid JSON`);
  }

  try {
    return extractClientFields(parsedJson);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`Invalid OAuth client config schema in "${resolved}": ${detail}`);
  }
}

/**
 * Resolve OAuth Desktop client credentials from CLI flags or environment variables.
 * Precedence: CLI flags > environment variables.
 */
export async function resolveClientConfig(
  input: ResolveClientConfigInput,
  env: NodeJS.ProcessEnv = process.env,
): Promise<ResolvedClientConfig> {
  const cliHasBothIdAndSecret = Boolean(input.clientId && input.clientSecret);
  const configFilePath = input.clientConfigPath ?? env.ADC_EMITTER_CLIENT_CONFIG;

  const shouldLoadFile =
    Boolean(input.clientConfigPath) ||
    (!cliHasBothIdAndSecret &&
      !(env.ADC_EMITTER_CLIENT_ID && env.ADC_EMITTER_CLIENT_SECRET) &&
      Boolean(configFilePath));

  const fileConfig =
    shouldLoadFile && configFilePath ? await readClientConfigFile(configFilePath) : undefined;

  const clientId =
    input.clientId?.trim() ||
    (input.clientConfigPath ? fileConfig?.client_id : undefined) ||
    env.ADC_EMITTER_CLIENT_ID?.trim() ||
    fileConfig?.client_id;

  const clientSecret =
    input.clientSecret?.trim() ||
    (input.clientConfigPath ? fileConfig?.client_secret : undefined) ||
    env.ADC_EMITTER_CLIENT_SECRET?.trim() ||
    fileConfig?.client_secret;

  if (!clientId || !clientSecret) {
    throw new Error(
      'Missing OAuth client credentials. Provide --client-id and --client-secret, --client-config <file>, or set ADC_EMITTER_CLIENT_ID / ADC_EMITTER_CLIENT_SECRET / ADC_EMITTER_CLIENT_CONFIG.',
    );
  }

  return {
    clientId,
    clientSecret,
    authUri: fileConfig?.auth_uri ?? DEFAULT_AUTH_URI,
    tokenUri: fileConfig?.token_uri ?? DEFAULT_TOKEN_URI,
  };
}

export interface BuildAuthUrlParams {
  clientId: string;
  redirectUri: string;
  scopes: string[];
  state: string;
  codeChallenge: string;
  authUri?: string;
}

/**
 * Build the Google OAuth 2.0 authorization URL with PKCE S256 and offline refresh access.
 */
export function buildAuthorizationUrl(params: BuildAuthUrlParams): string {
  const url = new URL(params.authUri ?? DEFAULT_AUTH_URI);
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', params.scopes.join(' '));
  url.searchParams.set('state', params.state);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  return url.toString();
}

function parseOAuthErrorBody(rawBody: string): { error?: string; errorDescription?: string } {
  try {
    const parsed = JSON.parse(rawBody) as Record<string, unknown>;
    return {
      error: typeof parsed.error === 'string' ? parsed.error : undefined,
      errorDescription:
        typeof parsed.error_description === 'string' ? parsed.error_description : undefined,
    };
  } catch {
    return {};
  }
}

function formatSafeOAuthFailure(status: number, rawBody: string, context: string): string {
  const { error, errorDescription } = parseOAuthErrorBody(rawBody);
  if (error && errorDescription) {
    return `${context} failed (HTTP ${status}): ${error} - ${errorDescription}`;
  }
  if (error) {
    return `${context} failed (HTTP ${status}): ${error}`;
  }
  return `${context} failed (HTTP ${status})`;
}

export interface ExchangeCodeParams {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  codeVerifier: string;
  tokenUri?: string;
}

/**
 * Exchange an authorization code and PKCE verifier for OAuth access and refresh tokens.
 */
export async function exchangeCodeForTokens(params: ExchangeCodeParams): Promise<OAuthTokens> {
  const body = new URLSearchParams({
    code: params.code,
    client_id: params.clientId,
    client_secret: params.clientSecret,
    redirect_uri: params.redirectUri,
    code_verifier: params.codeVerifier,
    grant_type: 'authorization_code',
  });

  const response = await fetch(params.tokenUri ?? DEFAULT_TOKEN_URI, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: body.toString(),
  });

  const rawText = await response.text();
  if (!response.ok) {
    throw new Error(formatSafeOAuthFailure(response.status, rawText, 'Token exchange'));
  }

  let data: Record<string, unknown>;
  try {
    data = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    throw new Error('Token endpoint returned invalid JSON');
  }

  const accessToken = typeof data.access_token === 'string' ? data.access_token : '';
  const refreshToken = typeof data.refresh_token === 'string' ? data.refresh_token : '';

  if (!refreshToken) {
    throw new Error(
      'OAuth token response did not include a refresh_token. Revoke prior app consent at https://myaccount.google.com/permissions (or run "adc-emitter revoke") and retry with prompt=consent.',
    );
  }
  if (!accessToken) {
    throw new Error('OAuth token response did not include an access_token');
  }

  return {
    accessToken,
    refreshToken,
    expiresIn: typeof data.expires_in === 'number' ? data.expires_in : undefined,
    scope: typeof data.scope === 'string' ? data.scope : undefined,
    tokenType: typeof data.token_type === 'string' ? data.token_type : undefined,
  };
}

/**
 * Test whether an authorized_user credential's refresh_token is valid via Google's token endpoint.
 */
export async function refreshAccessToken(
  creds: Pick<AuthorizedUserCredentials, 'client_id' | 'client_secret' | 'refresh_token'>,
  tokenUri: string = DEFAULT_TOKEN_URI,
): Promise<RefreshTokenVerification> {
  const body = new URLSearchParams({
    client_id: creds.client_id,
    client_secret: creds.client_secret,
    refresh_token: creds.refresh_token,
    grant_type: 'refresh_token',
  });

  const response = await fetch(tokenUri, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: body.toString(),
  });

  const rawText = await response.text();
  if (!response.ok) {
    throw new Error(formatSafeOAuthFailure(response.status, rawText, 'Token refresh'));
  }

  let data: Record<string, unknown>;
  try {
    data = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    throw new Error('Token refresh endpoint returned invalid JSON');
  }

  if (typeof data.access_token !== 'string' || data.access_token.length === 0) {
    throw new Error('Token refresh response did not include an access_token');
  }

  return {
    valid: true,
    expiresIn: typeof data.expires_in === 'number' ? data.expires_in : undefined,
    scope: typeof data.scope === 'string' ? data.scope : undefined,
    tokenType: typeof data.token_type === 'string' ? data.token_type : undefined,
  };
}

/**
 * Revoke an OAuth refresh_token at Google's revocation endpoint.
 */
export async function revokeToken(
  token: string,
  revokeUri: string = DEFAULT_REVOKE_URI,
): Promise<RevokeResult> {
  const body = new URLSearchParams({ token });

  const response = await fetch(revokeUri, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: body.toString(),
  });

  if (response.ok) {
    return { status: 'revoked' };
  }

  const rawText = await response.text();
  const { error } = parseOAuthErrorBody(rawText);
  if (response.status === 400 && error === 'invalid_token') {
    return {
      status: 'already_invalid',
      detail: 'Token was already expired or revoked',
    };
  }

  throw new Error(formatSafeOAuthFailure(response.status, rawText, 'Token revocation'));
}
