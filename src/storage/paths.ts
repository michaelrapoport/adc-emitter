import os from 'node:os';
import path from 'node:path';

function getPathImpl(platform: NodeJS.Platform) {
  return platform === 'win32' ? path.win32 : path.posix;
}

function getConfigBaseDir(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir(),
): string {
  const pathImpl = getPathImpl(platform);
  if (platform === 'win32') {
    const appData = env.APPDATA?.trim();
    return appData || pathImpl.join(homeDir, 'AppData', 'Roaming');
  }
  const xdgConfigHome = env.XDG_CONFIG_HOME?.trim();
  return xdgConfigHome || pathImpl.join(homeDir, '.config');
}

/**
 * Return the default adc-emitter credentials path for the given OS.
 */
export function getDefaultAdcPath(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir(),
): string {
  const pathImpl = getPathImpl(platform);
  const baseDir = getConfigBaseDir(platform, env, homeDir);
  return pathImpl.join(baseDir, 'adc-emitter', 'credentials.json');
}

/**
 * Return the standard gcloud Application Default Credentials file path for the given OS.
 */
export function getStandardAdcPath(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir(),
): string {
  const pathImpl = getPathImpl(platform);
  const baseDir = getConfigBaseDir(platform, env, homeDir);
  return pathImpl.join(baseDir, 'gcloud', 'application_default_credentials.json');
}

/**
 * Compare two paths for equality (case-insensitive on Windows).
 */
export function pathsEqual(
  a: string,
  b: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const pathImpl = getPathImpl(platform);
  const normA = pathImpl.normalize(pathImpl.resolve(a));
  const normB = pathImpl.normalize(pathImpl.resolve(b));
  return platform === 'win32' ? normA.toLowerCase() === normB.toLowerCase() : normA === normB;
}

/**
 * Determine whether a target path matches the standard gcloud ADC path.
 */
export function isStandardAdcPath(
  targetPath: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir(),
): boolean {
  const standardPath = getStandardAdcPath(platform, env, homeDir);
  if (pathsEqual(targetPath, standardPath, platform)) {
    return true;
  }

  // On POSIX, also guard ~/.config/gcloud/application_default_credentials.json if XDG_CONFIG_HOME is set
  if (platform !== 'win32') {
    const fallbackStandard = path.posix.join(
      homeDir,
      '.config',
      'gcloud',
      'application_default_credentials.json',
    );
    return pathsEqual(targetPath, fallbackStandard, platform);
  }

  return false;
}

export interface ResolveOutputPathOptions {
  out?: string;
  standardPath?: boolean;
}

/**
 * Resolve the target path where the authorized_user ADC JSON should be written.
 */
export function resolveOutputPath(
  options: ResolveOutputPathOptions,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir(),
): string {
  if (options.out && options.standardPath) {
    throw new Error('Cannot specify both --out and --standard-path');
  }

  const pathImpl = getPathImpl(platform);

  if (options.out) {
    const resolved = pathImpl.resolve(options.out);
    if (isStandardAdcPath(resolved, platform, env, homeDir)) {
      throw new Error(
        `Refusing to write to the standard gcloud ADC path "${resolved}" without --standard-path.`,
      );
    }
    return resolved;
  }

  if (options.standardPath) {
    return getStandardAdcPath(platform, env, homeDir);
  }

  return getDefaultAdcPath(platform, env, homeDir);
}

export interface ResolveInputPathOptions {
  file?: string;
  standardPath?: boolean;
}

/**
 * Resolve the ADC file path to inspect or revoke.
 */
export function resolveInputPath(
  options: ResolveInputPathOptions,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir(),
): string {
  if (options.file && options.standardPath) {
    throw new Error('Cannot specify both --file and --standard-path');
  }

  const pathImpl = getPathImpl(platform);

  if (options.file) {
    return pathImpl.resolve(options.file);
  }

  if (options.standardPath) {
    return getStandardAdcPath(platform, env, homeDir);
  }

  const envGac = env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
  if (envGac) {
    return pathImpl.resolve(envGac);
  }

  return getDefaultAdcPath(platform, env, homeDir);
}
