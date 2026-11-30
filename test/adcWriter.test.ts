import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readAdcFile, writeAdcFile } from '../src/storage/adcWriter.js';
import {
  getDefaultAdcPath,
  getStandardAdcPath,
  resolveInputPath,
  resolveOutputPath,
} from '../src/storage/paths.js';
import type { AuthorizedUserCredentials } from '../src/types.js';

const SAMPLE_CREDS: AuthorizedUserCredentials = {
  type: 'authorized_user',
  client_id: 'test-client-id.apps.googleusercontent.com',
  client_secret: 'test-client-secret-value',
  refresh_token: 'test-refresh-token-value',
};

describe('ADC paths and atomic writer', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'adc-emitter-test-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('resolves Windows %APPDATA% and POSIX XDG paths cleanly', () => {
    const winEnv = { APPDATA: 'C:\\Users\\alice\\AppData\\Roaming' };
    expect(getDefaultAdcPath('win32', winEnv, 'C:\\Users\\alice')).toBe(
      'C:\\Users\\alice\\AppData\\Roaming\\adc-emitter\\credentials.json',
    );
    expect(getStandardAdcPath('win32', winEnv, 'C:\\Users\\alice')).toBe(
      'C:\\Users\\alice\\AppData\\Roaming\\gcloud\\application_default_credentials.json',
    );

    const posixEnv = { XDG_CONFIG_HOME: '/home/alice/.xdg' };
    expect(getDefaultAdcPath('linux', posixEnv, '/home/alice')).toBe(
      '/home/alice/.xdg/adc-emitter/credentials.json',
    );
    expect(getStandardAdcPath('linux', posixEnv, '/home/alice')).toBe(
      '/home/alice/.xdg/gcloud/application_default_credentials.json',
    );

    expect(getDefaultAdcPath('linux', {}, '/home/alice')).toBe(
      '/home/alice/.config/adc-emitter/credentials.json',
    );
  });

  it('enforces --standard-path guard on resolveOutputPath and writeAdcFile', async () => {
    const fakeAppData = path.join(tempDir, 'AppData');
    const fakeHome = path.join(tempDir, 'home');
    const fakeEnv = {
      APPDATA: fakeAppData,
      XDG_CONFIG_HOME: path.join(fakeHome, '.config'),
    };
    const standardPath = getStandardAdcPath(process.platform, fakeEnv, fakeHome);

    expect(() =>
      resolveOutputPath({ out: standardPath }, process.platform, fakeEnv, fakeHome),
    ).toThrow(/--standard-path/);

    expect(() =>
      resolveOutputPath(
        { out: path.join(tempDir, 'a.json'), standardPath: true },
        process.platform,
        fakeEnv,
        fakeHome,
      ),
    ).toThrow(/Cannot specify both/);

    await expect(
      writeAdcFile(standardPath, SAMPLE_CREDS, {
        env: fakeEnv,
        homeDir: fakeHome,
      }),
    ).rejects.toThrow(/--standard-path/);

    const allowed = await writeAdcFile(standardPath, SAMPLE_CREDS, {
      standardPath: true,
      env: fakeEnv,
      homeDir: fakeHome,
    });
    expect(allowed.path).toBe(path.resolve(standardPath));
  });

  it('writes valid authorized_user JSON atomically and omits optional quota_project_id when unset', async () => {
    const targetPath = path.join(tempDir, 'nested', 'adc.json');
    const result = await writeAdcFile(targetPath, SAMPLE_CREDS);

    expect(result.path).toBe(path.resolve(targetPath));

    const raw = await fs.readFile(result.path, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    expect(parsed).toEqual(SAMPLE_CREDS);
    expect('quota_project_id' in parsed).toBe(false);

    // Ensure no temp files remain in the target directory
    const entries = await fs.readdir(path.dirname(result.path));
    expect(entries).toEqual(['adc.json']);

    if (process.platform !== 'win32') {
      const stat = await fs.stat(result.path);
      expect(stat.mode & 0o777).toBe(0o600);
    }

    const roundTrip = await readAdcFile(result.path);
    expect(roundTrip).toEqual(SAMPLE_CREDS);
  });

  it('writes quota_project_id when provided and rejects invalid schema', async () => {
    const targetPath = path.join(tempDir, 'quota-adc.json');
    const withQuota: AuthorizedUserCredentials = {
      ...SAMPLE_CREDS,
      quota_project_id: 'test-quota-project',
    };

    await writeAdcFile(targetPath, withQuota);
    const readBack = await readAdcFile(targetPath);
    expect(readBack.quota_project_id).toBe('test-quota-project');

    await expect(
      writeAdcFile(path.join(tempDir, 'invalid.json'), {
        ...SAMPLE_CREDS,
        refresh_token: '',
      }),
    ).rejects.toThrow();
  });

  it('refuses overwriting an existing file unless --force or confirmation is given', async () => {
    const targetPath = path.join(tempDir, 'existing.json');
    await writeAdcFile(targetPath, SAMPLE_CREDS);

    const updated: AuthorizedUserCredentials = {
      ...SAMPLE_CREDS,
      refresh_token: 'test-refresh-token-updated',
    };

    await expect(writeAdcFile(targetPath, updated)).rejects.toThrow(/--force/);

    // Original content must remain intact
    const intact = await readAdcFile(targetPath);
    expect(intact.refresh_token).toBe(SAMPLE_CREDS.refresh_token);

    // Explicit interactive decline
    await expect(
      writeAdcFile(targetPath, updated, { confirmOverwrite: async () => false }),
    ).rejects.toThrow(/--force/);

    // Overwrite succeeds with force: true
    await writeAdcFile(targetPath, updated, { force: true });
    const overwritten = await readAdcFile(targetPath);
    expect(overwritten.refresh_token).toBe('test-refresh-token-updated');
  });

  it('resolves input path using --file, --standard-path, GOOGLE_APPLICATION_CREDENTIALS, or default', () => {
    const fakeEnv = {
      APPDATA: 'C:\\Users\\bob\\AppData\\Roaming',
      GOOGLE_APPLICATION_CREDENTIALS: 'C:\\secrets\\gac.json',
    };

    expect(resolveInputPath({ file: 'C:\\custom\\adc.json' }, 'win32', fakeEnv, 'C:\\Users\\bob')).toBe(
      'C:\\custom\\adc.json',
    );
    expect(resolveInputPath({ standardPath: true }, 'win32', fakeEnv, 'C:\\Users\\bob')).toBe(
      'C:\\Users\\bob\\AppData\\Roaming\\gcloud\\application_default_credentials.json',
    );
    expect(resolveInputPath({}, 'win32', fakeEnv, 'C:\\Users\\bob')).toBe(
      'C:\\secrets\\gac.json',
    );
    expect(
      resolveInputPath({}, 'win32', { APPDATA: fakeEnv.APPDATA }, 'C:\\Users\\bob'),
    ).toBe('C:\\Users\\bob\\AppData\\Roaming\\adc-emitter\\credentials.json');
  });
});
