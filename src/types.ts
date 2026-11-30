import { z } from 'zod';

export const DEFAULT_AUTH_URI = 'https://accounts.google.com/o/oauth2/v2/auth';
export const DEFAULT_TOKEN_URI = 'https://oauth2.googleapis.com/token';
export const DEFAULT_REVOKE_URI = 'https://oauth2.googleapis.com/revoke';
export const DEFAULT_SCOPES = ['https://www.googleapis.com/auth/cloud-platform'] as const;
export const DEFAULT_TIMEOUT_MS = 180_000;

export const ClientCredentialsSchema = z.object({
  client_id: z.string().trim().min(1, 'client_id must be a non-empty string'),
  client_secret: z.string().trim().min(1, 'client_secret must be a non-empty string'),
  auth_uri: z.string().url().optional(),
  token_uri: z.string().url().optional(),
  redirect_uris: z.array(z.string()).optional(),
});

export const InstalledClientConfigSchema = z.union([
  z.object({
    installed: ClientCredentialsSchema,
  }),
  ClientCredentialsSchema,
]);

export type InstalledClientConfig = z.infer<typeof InstalledClientConfigSchema>;

export interface ResolvedClientConfig {
  clientId: string;
  clientSecret: string;
  authUri: string;
  tokenUri: string;
}

export const AuthorizedUserCredentialsSchema = z
  .object({
    type: z.literal('authorized_user'),
    client_id: z.string().min(1),
    client_secret: z.string().min(1),
    refresh_token: z.string().min(1),
    quota_project_id: z.string().min(1).optional(),
  })
  .strict();

export type AuthorizedUserCredentials = z.infer<typeof AuthorizedUserCredentialsSchema>;

export const ReadableAuthorizedUserCredentialsSchema =
  AuthorizedUserCredentialsSchema.passthrough();

export interface LoginOptions {
  clientConfig?: string;
  clientId?: string;
  clientSecret?: string;
  scopes: string[];
  quotaProject?: string;
  out?: string;
  standardPath: boolean;
  timeoutMs: number;
  noBrowser: boolean;
  force: boolean;
}

export interface PkcePair {
  codeVerifier: string;
  codeChallenge: string;
  codeChallengeMethod: 'S256';
}

export interface OAuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn?: number;
  scope?: string;
  tokenType?: string;
}

export interface RefreshTokenVerification {
  valid: true;
  expiresIn?: number;
  scope?: string;
  tokenType?: string;
}

export interface RevokeResult {
  status: 'revoked' | 'already_invalid';
  detail?: string;
}

export interface CliOutput {
  log: (message: string) => void;
  warn: (message: string) => void;
  error: (message: string) => void;
}

export const defaultCliOutput: CliOutput = {
  log: (message: string) => process.stdout.write(`${message}\n`),
  warn: (message: string) => process.stderr.write(`${message}\n`),
  error: (message: string) => process.stderr.write(`${message}\n`),
};

/**
 * Mask a sensitive credential string for safe display without leaking secrets.
 */
export function maskSecret(secret: string): string {
  if (secret.length <= 8) {
    return '****';
  }
  return `****${secret.slice(-4)}`;
}
