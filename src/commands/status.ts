import { refreshAccessToken } from '../oauth/client.js';
import { readAdcFile } from '../storage/adcWriter.js';
import { resolveInputPath } from '../storage/paths.js';
import {
  DEFAULT_TOKEN_URI,
  defaultCliOutput,
  maskSecret,
  type CliOutput,
} from '../types.js';

export interface StatusCommandOptions {
  file?: string;
  standardPath?: boolean;
  tokenUri?: string;
}

export interface StatusCommandDeps {
  output?: CliOutput;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  homeDir?: string;
}

export interface StatusResult {
  filePath: string;
  type: 'authorized_user';
  clientId: string;
  quotaProjectId?: string;
  valid: true;
  expiresIn?: number;
  scope?: string;
  tokenType?: string;
}

/**
 * Inspect an ADC JSON file (masking secrets) and verify refresh_token health against Google OAuth.
 */
export async function statusCommand(
  options: StatusCommandOptions = {},
  deps: StatusCommandDeps = {},
): Promise<StatusResult> {
  const out = deps.output ?? defaultCliOutput;
  const env = deps.env ?? process.env;
  const platform = deps.platform ?? process.platform;

  const filePath = resolveInputPath(
    { file: options.file, standardPath: options.standardPath },
    platform,
    env,
    deps.homeDir,
  );

  const creds = await readAdcFile(filePath);

  out.log(`ADC File:         ${filePath}`);
  out.log(`Type:             ${creds.type}`);
  out.log(`Client ID:        ${creds.client_id}`);
  out.log(`Client Secret:    ${maskSecret(creds.client_secret)}`);
  out.log(`Refresh Token:    ${maskSecret(creds.refresh_token)}`);
  out.log(`Quota Project ID: ${creds.quota_project_id ?? '(none)'}`);

  const verification = await refreshAccessToken(
    creds,
    options.tokenUri ?? DEFAULT_TOKEN_URI,
  );

  out.log('Token Status:     valid (refresh succeeded)');
  if (verification.tokenType) {
    out.log(`Token Type:       ${verification.tokenType}`);
  }
  if (verification.expiresIn !== undefined) {
    out.log(`Expires In:       ${verification.expiresIn}s`);
  }
  if (verification.scope) {
    out.log(`Scopes:           ${verification.scope}`);
  }

  return {
    filePath,
    type: creds.type,
    clientId: creds.client_id,
    quotaProjectId: creds.quota_project_id,
    valid: true,
    expiresIn: verification.expiresIn,
    scope: verification.scope,
    tokenType: verification.tokenType,
  };
}
