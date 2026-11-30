#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { Command, InvalidArgumentError } from 'commander';
import { loginCommand } from './commands/login.js';
import { revokeCommand } from './commands/revoke.js';
import { statusCommand } from './commands/status.js';
import { DEFAULT_SCOPES, DEFAULT_TIMEOUT_MS } from './types.js';

function parseScopes(value: string): string[] {
  const scopes = value
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (scopes.length === 0) {
    throw new InvalidArgumentError('At least one OAuth scope must be provided');
  }
  return scopes;
}

function parseTimeoutMs(value: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new InvalidArgumentError('Timeout must be a positive integer in milliseconds');
  }
  return parsed;
}

export function createProgram(): Command {
  const program = new Command();

  program
    .name('adc-emitter')
    .description(
      'Standalone Google OAuth 2.0 PKCE login utility that emits Application Default Credentials (authorized_user) JSON',
    )
    .version('0.1.0');

  program
    .command('login')
    .description('Run Google OAuth 2.0 PKCE loopback login and write an authorized_user ADC file')
    .option('--client-config <file>', 'Path to Google Cloud OAuth Desktop client JSON file')
    .option('--client-id <id>', 'Google OAuth 2.0 Client ID')
    .option('--client-secret <secret>', 'Google OAuth 2.0 Client Secret')
    .option(
      '--scopes <csv>',
      'Comma-separated OAuth scopes',
      parseScopes,
      [...DEFAULT_SCOPES],
    )
    .option('--quota-project <id>', 'GCP quota/billing project ID to embed in ADC JSON')
    .option('--out <file>', 'Custom output path for the generated ADC JSON file')
    .option(
      '--standard-path',
      'Write to the standard gcloud ADC path instead of the adc-emitter path',
      false,
    )
    .option('--no-browser', 'Print the authorization URL instead of launching a browser')
    .option('--force', 'Overwrite existing credential file without prompting', false)
    .option(
      '--timeout <ms>',
      'Loopback callback timeout in milliseconds',
      parseTimeoutMs,
      DEFAULT_TIMEOUT_MS,
    )
    .action(async (opts) => {
      await loginCommand({
        clientConfig: opts.clientConfig,
        clientId: opts.clientId,
        clientSecret: opts.clientSecret,
        scopes: opts.scopes,
        quotaProject: opts.quotaProject,
        out: opts.out,
        standardPath: Boolean(opts.standardPath),
        noBrowser: !opts.browser,
        force: Boolean(opts.force),
        timeoutMs: opts.timeout,
      });
    });

  program
    .command('status')
    .description('Inspect an ADC file (with masked secrets) and test live token refresh')
    .option('--file <path>', 'Path to the ADC JSON file to inspect')
    .option('--standard-path', 'Inspect the standard gcloud ADC path', false)
    .action(async (opts) => {
      await statusCommand({
        file: opts.file,
        standardPath: Boolean(opts.standardPath),
      });
    });

  program
    .command('revoke')
    .description('Revoke the OAuth refresh_token with Google and delete the local ADC file')
    .option('--file <path>', 'Path to the ADC JSON file to revoke and remove')
    .option('--standard-path', 'Revoke the standard gcloud ADC path', false)
    .action(async (opts) => {
      await revokeCommand({
        file: opts.file,
        standardPath: Boolean(opts.standardPath),
      });
    });

  return program;
}

export async function runCli(argv: string[] = process.argv): Promise<void> {
  const program = createProgram();
  await program.parseAsync(argv);
}

function isExecutedDirectly(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  try {
    const resolvedEntryUrl = pathToFileURL(realpathSync(entry)).href;
    return import.meta.url === resolvedEntryUrl;
  } catch {
    return false;
  }
}

if (isExecutedDirectly()) {
  runCli().catch((err) => {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`Error: ${message}\n`);
    process.exitCode = 1;
  });
}
