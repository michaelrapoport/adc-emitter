import fs from 'node:fs/promises';
import { revokeToken } from '../oauth/client.js';
import { readAdcFile } from '../storage/adcWriter.js';
import { resolveInputPath } from '../storage/paths.js';
import {
  DEFAULT_REVOKE_URI,
  defaultCliOutput,
  type CliOutput,
} from '../types.js';

export interface RevokeCommandOptions {
  file?: string;
  standardPath?: boolean;
  revokeUri?: string;
}

export interface RevokeCommandDeps {
  output?: CliOutput;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  homeDir?: string;
}

export interface RevokeCommandResult {
  filePath: string;
  remoteStatus: 'revoked' | 'already_invalid' | 'network_warning';
  deleted: boolean;
}

/**
 * Revoke the refresh_token at Google's OAuth revocation endpoint and delete the local ADC file.
 */
export async function revokeCommand(
  options: RevokeCommandOptions = {},
  deps: RevokeCommandDeps = {},
): Promise<RevokeCommandResult> {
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

  let remoteStatus: 'revoked' | 'already_invalid' | 'network_warning';

  try {
    const result = await revokeToken(
      creds.refresh_token,
      options.revokeUri ?? DEFAULT_REVOKE_URI,
    );
    remoteStatus = result.status;
    if (result.status === 'revoked') {
      out.log('OAuth refresh token revoked with Google.');
    } else {
      out.log('OAuth refresh token was already expired or revoked at Google.');
    }
  } catch (err) {
    remoteStatus = 'network_warning';
    const detail = err instanceof Error ? err.message : String(err);
    out.warn(
      `Warning: Remote token revocation failed (${detail}). Removing local ADC file anyway.`,
    );
  }

  await fs.unlink(filePath);
  out.log(`Removed local ADC file: ${filePath}`);

  return {
    filePath,
    remoteStatus,
    deleted: true,
  };
}
