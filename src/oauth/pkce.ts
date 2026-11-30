import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { PkcePair } from '../types.js';

/**
 * Generate a cryptographic RFC 7636 PKCE verifier and S256 challenge pair.
 */
export function generatePkcePair(): PkcePair {
  const codeVerifier = randomBytes(32).toString('base64url');
  const codeChallenge = createHash('sha256')
    .update(codeVerifier, 'ascii')
    .digest('base64url');

  return {
    codeVerifier,
    codeChallenge,
    codeChallengeMethod: 'S256',
  };
}

/**
 * Generate a 32-byte cryptographic random state token for CSRF protection.
 */
export function generateState(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * Compare two strings in constant time without throwing on length mismatch.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  const hashA = createHash('sha256').update(bufA).digest();
  const hashB = createHash('sha256').update(bufB).digest();

  return timingSafeEqual(hashA, hashB) && bufA.length === bufB.length;
}
