import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { DEFAULT_TIMEOUT_MS } from '../types.js';
import { constantTimeEqual } from './pkce.js';

export interface LoopbackCallbackHandle {
  redirectUri: string;
  codePromise: Promise<{ code: string }>;
  close: () => Promise<void>;
}

const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy': "default-src 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
  'Content-Type': 'text/html; charset=utf-8',
};

const SUCCESS_HTML =
  '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Authentication Complete</title></head><body><p>Authentication complete. You may close this tab.</p></body></html>';

const ERROR_HTML =
  '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Authentication Failed</title></head><body><h1>Authentication failed.</h1><p>You may close this tab and return to the CLI.</p></body></html>';

const NOT_FOUND_HTML =
  '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Not Found</title></head><body><h1>Not Found</h1></body></html>';

function sendHtml(res: ServerResponse, statusCode: number, body: string): void {
  res.writeHead(statusCode, SECURITY_HEADERS);
  res.end(body);
}

function sanitizeErrorCode(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 64) || 'unknown_error';
}

/**
 * Start an ephemeral 127.0.0.1 HTTP loopback server waiting for a single OAuth callback.
 */
export async function waitForOAuthCallback(
  expectedState: string,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<LoopbackCallbackHandle> {
  if (!expectedState) {
    throw new Error('expectedState must be a non-empty string');
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error('timeoutMs must be a positive number');
  }

  let settled = false;
  let resolveCode!: (value: { code: string }) => void;
  let rejectCode!: (reason: Error) => void;

  const codePromise = new Promise<{ code: string }>((resolve, reject) => {
    resolveCode = resolve;
    rejectCode = reject;
  });
  // Prevent spurious UnhandledPromiseRejection warnings if callback rejects while caller awaits open()
  codePromise.catch(() => undefined);

  const activeSockets = new Set<Socket>();
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  let closePromise: Promise<void> | undefined;

  const server = http.createServer();

  server.on('connection', (socket: Socket) => {
    activeSockets.add(socket);
    socket.on('close', () => {
      activeSockets.delete(socket);
    });
  });

  const close = (): Promise<void> => {
    if (closePromise) {
      return closePromise;
    }

    if (timeoutHandle !== undefined) {
      clearTimeout(timeoutHandle);
      timeoutHandle = undefined;
    }

    closePromise = new Promise<void>((resolve) => {
      if (!settled) {
        settled = true;
        rejectCode(new Error('OAuth loopback server closed before receiving callback'));
      }

      for (const socket of activeSockets) {
        socket.destroy();
      }
      activeSockets.clear();

      if (typeof server.closeAllConnections === 'function') {
        server.closeAllConnections();
      }

      if (!server.listening) {
        resolve();
        return;
      }

      server.close(() => {
        resolve();
      });
    });

    return closePromise;
  };

  await new Promise<void>((resolve, reject) => {
    const onListenError = (err: Error) => {
      reject(err);
    };
    server.once('error', onListenError);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', onListenError);
      resolve();
    });
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    await close();
    throw new Error('Failed to determine ephemeral loopback server port');
  }

  const redirectUri = `http://127.0.0.1:${address.port}/callback`;

  const settleSuccess = (code: string): void => {
    if (settled) {
      return;
    }
    settled = true;
    if (timeoutHandle !== undefined) {
      clearTimeout(timeoutHandle);
      timeoutHandle = undefined;
    }
    resolveCode({ code });
    void close();
  };

  const settleError = (err: Error): void => {
    if (settled) {
      return;
    }
    settled = true;
    if (timeoutHandle !== undefined) {
      clearTimeout(timeoutHandle);
      timeoutHandle = undefined;
    }
    rejectCode(err);
    void close();
  };

  server.on('request', (req: IncomingMessage, res: ServerResponse) => {
    const requestUrl = new URL(req.url ?? '/', redirectUri);

    if (requestUrl.pathname !== '/callback') {
      sendHtml(res, 404, NOT_FOUND_HTML);
      return;
    }

    if (req.method !== 'GET') {
      sendHtml(res, 405, ERROR_HTML);
      return;
    }

    if (settled) {
      sendHtml(res, 400, ERROR_HTML);
      return;
    }

    const oauthError = requestUrl.searchParams.get('error');
    if (oauthError !== null) {
      sendHtml(res, 400, ERROR_HTML);
      settleError(new Error(`OAuth authorization failed: ${sanitizeErrorCode(oauthError)}`));
      return;
    }

    const stateParam = requestUrl.searchParams.get('state');
    if (stateParam === null || !constantTimeEqual(stateParam, expectedState)) {
      sendHtml(res, 400, ERROR_HTML);
      settleError(new Error('Invalid or missing OAuth state parameter'));
      return;
    }

    const codeParam = requestUrl.searchParams.get('code');
    if (!codeParam) {
      sendHtml(res, 400, ERROR_HTML);
      settleError(new Error('Missing authorization code in OAuth callback'));
      return;
    }

    sendHtml(res, 200, SUCCESS_HTML);
    settleSuccess(codeParam);
  });

  server.on('error', (err: Error) => {
    settleError(err);
  });

  timeoutHandle = setTimeout(() => {
    settleError(new Error(`OAuth callback timed out after ${timeoutMs}ms`));
  }, timeoutMs);
  timeoutHandle.unref();

  return {
    redirectUri,
    codePromise,
    close,
  };
}
