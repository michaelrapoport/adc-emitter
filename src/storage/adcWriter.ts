import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  AuthorizedUserCredentialsSchema,
  ReadableAuthorizedUserCredentialsSchema,
  type AuthorizedUserCredentials,
} from '../types.js';
import { isStandardAdcPath } from './paths.js';

const execFileAsync = promisify(execFile);

export interface WriteAdcOptions {
  force?: boolean;
  standardPath?: boolean;
  confirmOverwrite?: (targetPath: string) => Promise<boolean>;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
}

export interface WriteAdcResult {
  path: string;
  warnings: string[];
  aclHardened: boolean;
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await fs.lstat(filePath);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return false;
    }
    throw err;
  }
}

/**
 * Verify that writing to targetPath is permitted under --standard-path and overwrite (--force) guards.
 */
export async function ensureWritableTarget(
  targetPath: string,
  options: WriteAdcOptions = {},
): Promise<string> {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const homeDir = options.homeDir ?? os.homedir();
  const resolvedPath = path.resolve(targetPath);

  if (isStandardAdcPath(resolvedPath, platform, env, homeDir) && !options.standardPath) {
    throw new Error(
      `Refusing to write to the standard gcloud ADC path "${resolvedPath}" without --standard-path.`,
    );
  }

  if (await pathExists(resolvedPath)) {
    if (!options.force) {
      const confirmed = options.confirmOverwrite
        ? await options.confirmOverwrite(resolvedPath)
        : false;
      if (!confirmed) {
        throw new Error(
          `Credential file already exists at "${resolvedPath}". Pass --force to overwrite.`,
        );
      }
    }
  }

  return resolvedPath;
}

async function applyWindowsAclHardening(
  filePath: string,
  env: NodeJS.ProcessEnv,
): Promise<{ hardened: boolean; warning?: string }> {
  const username = os.userInfo().username || env.USERNAME?.trim();
  if (!username) {
    return {
      hardened: false,
      warning:
        'Could not determine current Windows user for icacls ACL hardening; ensure file permissions are restricted.',
    };
  }

  const domain = env.USERDOMAIN?.trim();
  const candidates = domain ? [`${domain}\\${username}`, username] : [username];

  let lastError: string | undefined;
  for (const principal of candidates) {
    try {
      await execFileAsync(
        'icacls',
        [filePath, '/inheritance:r', '/grant:r', `${principal}:(R,W,D)`],
        { windowsHide: true, timeout: 5000 },
      );
      return { hardened: true };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  return {
    hardened: false,
    warning: `Could not verify Windows NTFS ACL hardening via icacls (${lastError ?? 'unknown error'}).`,
  };
}

/**
 * Validate and atomically write an authorized_user ADC JSON file with restrictive permissions.
 */
export async function writeAdcFile(
  targetPath: string,
  credentials: AuthorizedUserCredentials,
  options: WriteAdcOptions = {},
): Promise<WriteAdcResult> {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;

  const validated = AuthorizedUserCredentialsSchema.parse(credentials);
  const payload: AuthorizedUserCredentials = {
    type: validated.type,
    client_id: validated.client_id,
    client_secret: validated.client_secret,
    refresh_token: validated.refresh_token,
    ...(validated.quota_project_id ? { quota_project_id: validated.quota_project_id } : {}),
  };

  const resolvedPath = await ensureWritableTarget(targetPath, options);
  const parentDir = path.dirname(resolvedPath);
  await fs.mkdir(parentDir, { recursive: true, mode: 0o700 });

  const tmpPath = path.join(
    parentDir,
    `.${path.basename(resolvedPath)}.tmp.${process.pid}.${randomBytes(4).toString('hex')}`,
  );

  const jsonContent = `${JSON.stringify(payload, null, 2)}\n`;
  let handle: fs.FileHandle | undefined;

  try {
    handle = await fs.open(tmpPath, 'wx', 0o600);
    await handle.writeFile(jsonContent, 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;

    if (platform !== 'win32') {
      await fs.chmod(tmpPath, 0o600);
    }

    await fs.rename(tmpPath, resolvedPath);

    if (platform !== 'win32') {
      await fs.chmod(resolvedPath, 0o600);
    }
  } catch (err) {
    if (handle) {
      await handle.close().catch(() => undefined);
    }
    await fs.unlink(tmpPath).catch(() => undefined);
    throw err;
  }

  const warnings: string[] = [];
  let aclHardened = platform !== 'win32';

  if (platform === 'win32') {
    const aclResult = await applyWindowsAclHardening(resolvedPath, env);
    aclHardened = aclResult.hardened;
    if (aclResult.warning) {
      warnings.push(aclResult.warning);
    }
  }

  return {
    path: resolvedPath,
    warnings,
    aclHardened,
  };
}

/**
 * Read and validate an authorized_user ADC JSON file from disk.
 */
export async function readAdcFile(filePath: string): Promise<AuthorizedUserCredentials> {
  const resolvedPath = path.resolve(filePath);
  let rawText: string;
  try {
    rawText = await fs.readFile(resolvedPath, 'utf8');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      throw new Error(`ADC credential file not found at "${resolvedPath}"`);
    }
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to read ADC credential file "${resolvedPath}": ${detail}`);
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    throw new Error(`ADC credential file "${resolvedPath}" does not contain valid JSON`);
  }

  const result = ReadableAuthorizedUserCredentialsSchema.safeParse(parsedJson);
  if (!result.success) {
    throw new Error(
      `File "${resolvedPath}" is not a valid authorized_user ADC credential file: ${result.error.issues.map((i) => i.message).join('; ')}`,
    );
  }

  return result.data;
}
