/**
 * The options the session and pre-auth cookies are set with (control matrix S23). The
 * integration suite reads HttpOnly, SameSite and Path from the server's Set-Cookie lines, but its
 * API runs on loopback http, where the cookies are not Secure, so it cannot see Secure go missing
 * on an https origin (SEC-6 of the group F review). This holds that case; that an https
 * PORTAL_ORIGIN sets secureCookies is held by config.test.ts.
 */
import { describe, expect, it } from 'vitest';
import type { AppContext } from '../context.ts';
import { sessionCookieOptions } from './session.ts';

/** A context whose configuration says only whether the portal origin is https. */
const portal = (secureCookies: boolean): AppContext =>
  ({ config: { secureCookies } }) as unknown as AppContext;

describe('session cookie options', () => {
  it('[S23.1] sets the session and pre-auth cookies Secure when the portal origin is https, and only then (SEC-6)', () => {
    expect(sessionCookieOptions(portal(true), 600)).toEqual({
      httpOnly: true,
      sameSite: 'lax',
      secure: true,
      path: '/',
      maxAge: 600,
    });
    // Loopback development has no TLS: a Secure cookie would never be sent back.
    expect(sessionCookieOptions(portal(false), 600).secure).toBe(false);
  });
});
