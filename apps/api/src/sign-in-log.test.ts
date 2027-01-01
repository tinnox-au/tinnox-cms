/**
 * The level at which the sign-in callback logs the failure that ended its transaction (CMS-323).
 * The real application on a fake connection whose sec.session_create fails; what the callback answers
 * and records is held by apps/api/test/commit-outcome.integration.test.ts.
 */
import { ROUTES } from '@tinnox/contracts';
import { databaseOn, type Pool } from '@tinnox/db/testing';
import pg from 'pg';
import { expect, it } from 'vitest';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import type { AppContext } from './context.ts';
import { createLogger } from './logger.ts';

/** Signs in with a session insert that fails with `sqlstate`, and returns the lines logged. */
async function linesOfFailedSignIn(sqlstate: string): Promise<Record<string, unknown>[]> {
  const failure = new pg.DatabaseError(`server refused (${sqlstate})`, 0, 'error');
  failure.code = sqlstate;
  const query = (text: string): Promise<{ rows: unknown[] }> => {
    if (text.includes('sec.session_create(')) return Promise.reject(failure);
    const stored = { code_verifier: 'verifier', nonce: 'nonce', return_to: null };
    return Promise.resolve({ rows: text.includes('sec.login_state_take(') ? [stored] : [] });
  };
  const pool = {
    query,
    connect: () =>
      Promise.resolve({
        on: () => undefined,
        removeListener: () => undefined,
        release: () => undefined,
        query,
      }),
  } as unknown as Pool;
  const config = loadConfig({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    DATABASE_URL: 'postgres://tinnox_app:not-a-real-one@127.0.0.1:54329/tinnox_test',
    API_PUBLIC_ORIGIN: 'http://localhost:4000',
    PORTAL_ORIGIN: 'http://localhost:5173',
    PLAYER_ORIGIN: 'http://localhost:5174',
    SESSION_SECRET: 'not-a-real-session-secret-not-a-real-session-secret',
    MEDIA_URL_HMAC_SECRET: 'not-a-real-media-secret-not-a-real-media-secret',
    PAIRING_CLIENT_KEY_SECRET: 'not-a-real-pairing-secret-not-a-real-pairing-secret',
    OIDC_ISSUER: 'http://localhost:8080/realms/tinnox-dev',
    OIDC_CLIENT_ID: 'tinnox-portal-bff',
    OIDC_CLIENT_SECRET: 'not-a-real-client-secret-not-a-real-one',
    OIDC_REDIRECT_URI: 'http://localhost:5173/api/auth/callback',
    OIDC_POST_LOGOUT_REDIRECT_URI: 'http://localhost:5173/',
  });
  const ctx = {
    config,
    db: databaseOn(pool),
    now: () => new Date(0),
    idp: {
      completeLogin: () =>
        Promise.resolve({ sub: 'someone', acr: null, amr: [], idToken: null, authTime: null }),
    },
  } as unknown as AppContext;

  const lines: Record<string, unknown>[] = [];
  const logger = createLogger('warn', false, {
    write: (line) => lines.push(JSON.parse(line) as Record<string, unknown>),
  });
  const app = await buildApp(ctx, { logger });
  const response = await app.inject({
    url: `${ROUTES.authCallback}?code=code&state=state`,
    cookies: { [config.loginCookieName]: 'pre-auth' },
  });
  await app.close();
  expect(response.statusCode).toBe(303);
  expect(response.headers.location).toContain('authError=provider_unavailable');
  return lines.map(({ level, pgCode, dbFailure }) => ({ level, pgCode, dbFailure }));
}

it('logs a sign-in ended by a lock timeout as a warning, and by a deadlock as an error that names it (CMS-323)', async () => {
  const WARN = 40;
  const ERROR = 50;
  expect(await linesOfFailedSignIn('55P03')).toEqual([
    { level: WARN, pgCode: '55P03', dbFailure: undefined },
  ]);
  expect(await linesOfFailedSignIn('40P01')).toEqual([
    { level: ERROR, pgCode: '40P01', dbFailure: 'deadlock' },
  ]);
});
