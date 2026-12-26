import { describe, expect, it } from 'vitest';
import { loginHref } from './loginHref.ts';

describe('loginHref', () => {
  it('is the bare sign-in route from the root, with no failure', () => {
    expect(loginHref('/', null)).toBe('/api/auth/login');
  });

  it('carries a local path back as returnTo, and no other', () => {
    expect(loginHref('/screens/abc-123', null)).toBe(
      '/api/auth/login?returnTo=%2Fscreens%2Fabc-123',
    );
    expect(loginHref('//evil.example', null)).toBe('/api/auth/login');
    expect(loginHref(`/${'a'.repeat(200)}`, null)).toBe('/api/auth/login');
  });

  it('asks for a new sign-in after a "no access" answer, so another account can be used', () => {
    expect(loginHref('/', 'no_membership')).toBe('/api/auth/login?prompt=login');
    expect(loginHref('/media', 'no_membership')).toBe(
      '/api/auth/login?returnTo=%2Fmedia&prompt=login',
    );
  });

  it('does not ask for one after any other failure', () => {
    for (const code of [
      'reauth_failed',
      'mfa_required',
      'state',
      'provider',
      'server_error',
    ] as const)
      expect(loginHref('/', code)).toBe('/api/auth/login');
  });
});
