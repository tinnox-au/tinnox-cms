/**
 * The check a release makes before it stops the running server (docs/licence-stripe-design.md
 * section 14, slice P9): the real API entry point started with `--check-settings` judges the
 * settings as the start does, asks one thing more, and exits without opening anything. Every name
 * the API reads is set here, so nothing of the machine's own root .env gets in.
 */
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RUNTIME_ENV_NAMES } from '@tinnox/api/test-support/runtime-env';
import { describe, expect, it } from 'vitest';
import { runApiEntryPoint } from './support.ts';

/** In every value that can hold it, so that a printed value is seen. */
const MARK = 'zq7';
const secretOf = (what: string): string => `${what}-${MARK.repeat(12)}`;

/** A deployment's settings with nothing to refuse, without e-mail and payments. */
const production: Record<string, string> = {
  ...Object.fromEntries(RUNTIME_ENV_NAMES.map((name) => [name, ''])),
  NODE_ENV: 'production',
  // Nothing listens on port 1, so whatever asks the database fails.
  DATABASE_URL: `postgres://tinnox_app:${secretOf('database')}@127.0.0.1:1/${MARK}`,
  API_PUBLIC_ORIGIN: `https://api.${MARK}.example`,
  PORTAL_ORIGIN: `https://portal.${MARK}.example`,
  PLAYER_ORIGIN: `https://player.${MARK}.example`,
  SESSION_SECRET: secretOf('session'),
  MEDIA_URL_HMAC_SECRET: secretOf('media'),
  PAIRING_CLIENT_KEY_SECRET: secretOf('pairing'),
  OIDC_ISSUER: `https://id.${MARK}.example/realms/tinnox`,
  OIDC_CLIENT_ID: MARK,
  OIDC_CLIENT_SECRET: secretOf('client'),
  OIDC_REDIRECT_URI: `https://portal.${MARK}.example/api/auth/callback`,
  OIDC_POST_LOGOUT_REDIRECT_URI: `https://portal.${MARK}.example/`,
  OIDC_MFA_ACR_VALUES: MARK,
};

/** Joined at run time: this file holds nothing that looks like a key or a secret of Stripe. */
const stripe = {
  STRIPE_SECRET_KEY: ['rk', 'test', MARK.repeat(8)].join('_'),
  STRIPE_WEBHOOK_SECRET: ['whsec', MARK.repeat(8)].join('_'),
  STRIPE_WEBHOOK_SECRET_NEXT: ['whsec', MARK.repeat(9)].join('_'),
  STRIPE_MODE: 'test',
};
const mail = {
  SMTP_HOST: `smtp.${MARK}.example`,
  SMTP_USER: MARK,
  SMTP_PASSWORD: secretOf('smtp'),
  MAIL_FROM: `alerts@${MARK}.example`,
};
/**
 * The same with e-mail and payments. In development: production takes only a mail host that
 * REVIEWED_SMTP_HOSTS names (apps/api/src/config.ts).
 */
const complete: Record<string, string> = {
  ...production,
  ...stripe,
  ...mail,
  NODE_ENV: 'development',
  API_HOST: `${MARK}.example`,
  MEDIA_ROOT: `./data/${MARK}`,
  MEDIA_JOBS_DIR: `./data/${MARK}-jobs`,
  OIDC_MFA_AMR_VALUES: MARK,
  WEB_PAGES_TEST_SUFFIX: `${MARK}.test`,
  MAP_ORIGIN: `https://map.${MARK}.example`,
  LICENCE_STAFF_EMAILS: `staff@${MARK}.example`,
  PLAYER_UPDATE_ALERT_EMAILS: `updates@${MARK}.example`,
};

/** Runs the real `src/main.ts` with `args` and exactly `env`; whatever it prints holds no value. */
async function main(args: readonly string[], env: Record<string, string>) {
  const ended = await runApiEntryPoint('src/main.ts', env, args);
  expect(ended.output, 'a value was printed').not.toContain(MARK);
  return ended;
}

const check = (env: Record<string, string>) => main(['--check-settings'], env);

const ACCEPTED = { code: 0, output: 'TINNOX API configuration is acceptable\n' };
/** A refusal in the start's own form: its heading, then one line for each problem. */
const REFUSAL = /^TINNOX API configuration is not acceptable:\n( {2}- \S.*\n)+$/;
/** What the start says once it is past its settings: nothing listens where DATABASE_URL points. */
const PAST_SETTINGS = 'TINNOX API could not check its database role: ';

describe('main.ts --check-settings', () => {
  it('passes good settings with one line, and needs no database', async () => {
    expect(await check(production)).toEqual(ACCEPTED);
    expect(await check(complete)).toEqual(ACCEPTED);
  }, 60_000);

  // The start says the same and ends the same, so nothing that it refuses passes the check.
  it.each([
    ['a setting that is missing', { ...production, SESSION_SECRET: '' }, 'SESSION_SECRET '],
    [
      'the connection string of another role',
      { ...production, DATABASE_URL: `postgres://tinnox_migrator:${MARK}@127.0.0.1:1/${MARK}` },
      'DATABASE_URL must connect as the runtime role tinnox_app',
    ],
    [
      'an administrator credential',
      { ...production, DATABASE_MIGRATOR_URL: MARK },
      'DATABASE_MIGRATOR_URL is set in the environment of this process',
    ],
    [
      'half of the Stripe settings',
      { ...complete, STRIPE_WEBHOOK_SECRET: '', STRIPE_MODE: '' },
      'STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET and STRIPE_MODE must be set together',
    ],
    [
      'a test key with the live mode',
      { ...production, ...stripe, STRIPE_MODE: 'live' },
      'STRIPE_SECRET_KEY must be a key of the mode that STRIPE_MODE names',
    ],
    [
      'a mail server without a sender',
      { ...complete, MAIL_FROM: '' },
      'MAIL_FROM is required when SMTP_HOST is set',
    ],
    [
      'a mail user without a password',
      { ...complete, SMTP_PASSWORD: '' },
      'SMTP_USER and SMTP_PASSWORD must be set together',
    ],
    [
      'a mail host nobody reviewed, in production',
      { ...production, ...mail },
      'SMTP_HOST is not a reviewed mail host',
    ],
    [
      'a wrong value in every setting at once',
      Object.fromEntries(RUNTIME_ENV_NAMES.map((name) => [name, MARK])),
      'NODE_ENV ',
    ],
  ])(
    'refuses %s, as the start does',
    async (_what, env, problem) => {
      const refused = await check(env);
      expect(refused).toEqual({ code: 1, output: expect.stringMatching(REFUSAL) as string });
      expect(refused.output).toContain(`\n  - ${problem}`);
      expect(await main([], env)).toEqual(refused);
    },
    60_000,
  );

  // The release's own rule: the start says it in its log and goes on (licence-notices.test.ts).
  it.each([
    ['no staff address', { ...complete, LICENCE_STAFF_EMAILS: '' }],
    ['no mail server', { ...complete, SMTP_HOST: '' }],
  ])(
    'refuses payments with %s, which the start does not',
    async (_what, env) => {
      expect(await check(env)).toEqual({
        code: 1,
        output:
          'TINNOX API configuration is not acceptable:\n' +
          '  - the STRIPE_ settings are set, but SMTP_HOST or LICENCE_STAFF_EMAILS is not: nobody will be told of a refused payment\n',
      });
      expect((await main([], env)).output).toContain(PAST_SETTINGS);
    },
    60_000,
  );

  it('asks no database and no mail server, opens no port and writes no file', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'tinnox-settings-check-'));
    let asked = 0;
    const listener = createServer((socket) => {
      asked += 1;
      socket.destroy();
    });
    await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
    const port = String((listener.address() as AddressInfo).port);
    try {
      const env = {
        ...complete,
        DATABASE_URL: `postgres://tinnox_app:${MARK}@127.0.0.1:${port}/${MARK}`,
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: port,
        // Taken by the listener: opening it would fail.
        API_HOST: '127.0.0.1',
        API_PORT: port,
        MEDIA_ROOT: join(folder, 'media'),
        MEDIA_JOBS_DIR: join(folder, 'jobs'),
      };
      expect(await check(env)).toEqual(ACCEPTED);
      expect(asked).toBe(0);
      expect(await readdir(folder)).toEqual([]);
      // The start with the same settings does ask.
      await main([], env);
      expect(asked).toBeGreaterThan(0);
    } finally {
      listener.close();
      await rm(folder, { recursive: true, force: true });
    }
  }, 60_000);

  it('is asked for by exactly that argument: with any other the API starts', async () => {
    for (const argument of ['--check-setting', '--check-settings=true', 'check-settings']) {
      expect((await main([argument], production)).output, argument).toContain(PAST_SETTINGS);
    }
  }, 60_000);
});
