import { describe, expect, it } from 'vitest';
import { waitForOAuthCallback } from '../src/oauth/loopbackServer.js';
import { generateState } from '../src/oauth/pkce.js';

describe('Loopback OAuth callback server', () => {
  it('binds strictly to 127.0.0.1 and resolves authorization code on valid callback', async () => {
    const state = generateState();
    const handle = await waitForOAuthCallback(state, 5000);

    try {
      const parsedRedirect = new URL(handle.redirectUri);
      expect(parsedRedirect.protocol).toBe('http:');
      expect(parsedRedirect.hostname).toBe('127.0.0.1');
      expect(Number(parsedRedirect.port)).toBeGreaterThan(0);
      expect(parsedRedirect.pathname).toBe('/callback');

      // Browser requests like /favicon.ico must return 404 without aborting the callback wait
      const faviconRes = await fetch(new URL('/favicon.ico', handle.redirectUri));
      expect(faviconRes.status).toBe(404);

      const callbackUrl = new URL(handle.redirectUri);
      callbackUrl.searchParams.set('code', 'test-auth-code');
      callbackUrl.searchParams.set('state', state);

      const res = await fetch(callbackUrl);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-security-policy')).toBe("default-src 'none'");
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('cache-control')).toBe('no-store');

      const body = await res.text();
      expect(body).toContain('Authentication complete. You may close this tab.');

      await expect(handle.codePromise).resolves.toEqual({ code: 'test-auth-code' });
    } finally {
      await handle.close();
    }
  });

  it('rejects callback with HTTP 400 when state mismatches', async () => {
    const expectedState = generateState();
    const handle = await waitForOAuthCallback(expectedState, 5000);

    try {
      const callbackUrl = new URL(handle.redirectUri);
      callbackUrl.searchParams.set('code', 'test-auth-code');
      callbackUrl.searchParams.set('state', 'wrong-state-value');

      const res = await fetch(callbackUrl);
      expect(res.status).toBe(400);
      expect(res.headers.get('content-security-policy')).toBe("default-src 'none'");

      await expect(handle.codePromise).rejects.toThrow(/state/i);
    } finally {
      await handle.close();
    }
  });

  it('rejects callback when Google returns error=access_denied', async () => {
    const state = generateState();
    const handle = await waitForOAuthCallback(state, 5000);

    try {
      const callbackUrl = new URL(handle.redirectUri);
      callbackUrl.searchParams.set('error', 'access_denied');
      callbackUrl.searchParams.set('state', state);

      const res = await fetch(callbackUrl);
      expect(res.status).toBe(400);

      await expect(handle.codePromise).rejects.toThrow(/access_denied/);
    } finally {
      await handle.close();
    }
  });

  it('rejects callback when authorization code is missing', async () => {
    const state = generateState();
    const handle = await waitForOAuthCallback(state, 5000);

    try {
      const callbackUrl = new URL(handle.redirectUri);
      callbackUrl.searchParams.set('state', state);

      const res = await fetch(callbackUrl);
      expect(res.status).toBe(400);

      await expect(handle.codePromise).rejects.toThrow(/Missing authorization code/i);
    } finally {
      await handle.close();
    }
  });

  it('times out and shuts down the loopback server cleanly', async () => {
    const state = generateState();
    const handle = await waitForOAuthCallback(state, 120);

    await expect(handle.codePromise).rejects.toThrow(/timed out/i);
    await handle.close();

    // Server should no longer be accepting connections after timeout
    await expect(fetch(handle.redirectUri)).rejects.toThrow();
  });
});
