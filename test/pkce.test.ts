import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { constantTimeEqual, generatePkcePair, generateState } from '../src/oauth/pkce.js';

describe('PKCE & State utilities', () => {
  it('generates RFC 7636 S256 code_verifier and code_challenge', () => {
    const pair = generatePkcePair();

    expect(pair.codeChallengeMethod).toBe('S256');
    // 32 random bytes in base64url is 43 characters (RFC 7636 requires 43..128)
    expect(pair.codeVerifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(pair.codeChallenge).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const expectedChallenge = createHash('sha256')
      .update(pair.codeVerifier, 'ascii')
      .digest('base64url');
    expect(pair.codeChallenge).toBe(expectedChallenge);
  });

  it('generates unique PKCE pairs and state strings', () => {
    const pair1 = generatePkcePair();
    const pair2 = generatePkcePair();
    expect(pair1.codeVerifier).not.toBe(pair2.codeVerifier);
    expect(pair1.codeChallenge).not.toBe(pair2.codeChallenge);

    const state1 = generateState();
    const state2 = generateState();
    expect(state1).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(state2).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(state1).not.toBe(state2);
  });

  it('compares strings in constant time across equal and unequal inputs', () => {
    const s = generateState();
    expect(constantTimeEqual(s, s)).toBe(true);
    expect(constantTimeEqual('', '')).toBe(true);
    expect(constantTimeEqual('same-value-123', 'same-value-123')).toBe(true);

    expect(constantTimeEqual('same-value-123', 'same-value-124')).toBe(false);
    expect(constantTimeEqual('short', 'much-longer-string')).toBe(false);
    expect(constantTimeEqual('abc', 'ab')).toBe(false);
    expect(constantTimeEqual('', 'non-empty')).toBe(false);
  });
});
