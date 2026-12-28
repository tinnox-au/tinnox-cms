/**
 * D19 and brief section 6: the real API entry point, started with NODE_ENV=production
 * and the development configuration, must exit without ever listening. Also the alert job
 * (src/alerts-once.ts) in production with no mailer: it names an empty LICENCE_STAFF_EMAILS at
 * start, never runs the display alert check, goes on to the database for the licence job's
 * close-only run, and exits 1 (docs/licence-email-phase-design.md section 4.3; 2026-12-21, E5b
 * point 9). The close-only run itself is shown on the test database, in development
 * configuration, by licence-notices.test.ts: a production configuration refuses the development
 * database password, so here the database is one nobody answers.
 */
import { describe, expect, it } from 'vitest';
import {
  apiEnvironment,
  developmentEnv,
  freePort,
  listening,
  runApiEntryPoint,
} from './support.ts';

const runApi = (env: Record<string, string>) => runApiEntryPoint('src/main.ts', env);

describe('production start-up', () => {
  // The names the API reads; the whole file would be refused for another reason (D5,
  // administrator-credential-refusal.test.ts).
  const devEnv = apiEnvironment(developmentEnv());
  // Fixed values, so a failing run can be replayed; the name keeps them distinct, as the
  // configuration requires of the three signing secrets.
  const strong = (name: string): string => 'k'.repeat(8) + name + 'Zq9'.repeat(12);
  /** A production configuration with nothing to refuse, for one setting at a time to spoil. */
  const production: Record<string, string> = {
    ...devEnv,
    NODE_ENV: 'production',
    API_PUBLIC_ORIGIN: 'https://api.cms.example',
    PORTAL_ORIGIN: 'https://portal.cms.example',
    PLAYER_ORIGIN: 'https://player.cms.example',
    OIDC_ISSUER: 'https://id.example/realms/tinnox',
    OIDC_REDIRECT_URI: 'https://portal.cms.example/api/auth/callback',
    OIDC_POST_LOGOUT_REDIRECT_URI: 'https://portal.cms.example/',
    OIDC_MFA_ACR_VALUES: 'mfa',
    OIDC_CLIENT_SECRET: strong('oidc'),
    SESSION_SECRET: strong('session'),
    MEDIA_URL_HMAC_SECRET: strong('media'),
    PAIRING_CLIENT_KEY_SECRET: strong('pairing'),
    // No e-mail: no host is reviewed yet (D23), so the development Mailpit would be refused too.
    SMTP_HOST: '',
  };

  /**
   * Starts the API with each case's settings over `production`; each must exit unheard. Gives
   * what they printed.
   */
  async function expectRefused(cases: readonly [string, Record<string, string>, string][]) {
    let printed = '';
    for (const [what, override, message] of cases) {
      const port = await freePort();
      const result = await runApi({ ...production, ...override, API_PORT: String(port) });
      expect(result.code, what).toBe(1);
      expect(result.output, what).toContain(message);
      expect(await listening(port), what).toBe(false);
      printed += result.output;
    }
    return printed;
  }

  it('has a generated development configuration to test with', () => {
    expect(devEnv['SESSION_SECRET'] ?? '').toMatch(/^dev-/);
  });

  it('[B3][S26] refuses the development configuration and names each problem without printing a value', async () => {
    const port = await freePort();
    const result = await runApi({ ...devEnv, NODE_ENV: 'production', API_PORT: String(port) });
    expect(result.code).toBe(1);
    expect(await listening(port)).toBe(false);
    for (const expected of [
      'SESSION_SECRET is a development or placeholder value',
      'MEDIA_URL_HMAC_SECRET is a development or placeholder value',
      'OIDC_CLIENT_SECRET is a development or placeholder value',
      'OIDC_ISSUER points at the development realm tinnox-dev',
      'must use https in production',
      'production requires MFA evidence',
      // npm run setup always points SMTP_HOST at the development Mailpit, 127.0.0.1 (D23).
      'SMTP_HOST is not a reviewed mail host',
    ]) {
      expect(result.output).toContain(expected);
    }
    const secrets: [string, string][] = [
      'SESSION_SECRET',
      'MEDIA_URL_HMAC_SECRET',
      'PAIRING_CLIENT_KEY_SECRET',
      'OIDC_CLIENT_SECRET',
    ].map((name) => [name, devEnv[name] ?? '']);
    secrets.push([
      'the DATABASE_URL password',
      decodeURIComponent(new URL(devEnv['DATABASE_URL'] ?? '').password),
    ]);
    for (const [name, value] of secrets) {
      expect(value.length, name).toBeGreaterThan(8);
      expect(result.output, `${name} must not be printed`).not.toContain(value);
    }
  });

  it('[B3] still refuses when only one development setting is left', async () => {
    await expectRefused([
      [
        'a development session secret',
        { SESSION_SECRET: devEnv['SESSION_SECRET'] ?? '' },
        'SESSION_SECRET is a development or placeholder value',
      ],
      [
        'the development realm',
        { OIDC_ISSUER: 'https://id.example/realms/tinnox-dev' },
        'development realm',
      ],
      [
        'a plain-http portal',
        { PORTAL_ORIGIN: 'http://portal.cms.example' },
        'PORTAL_ORIGIN must use https in production',
      ],
      ['no MFA evidence', { OIDC_MFA_ACR_VALUES: '' }, 'production requires MFA evidence'],
    ]);
  }, 120_000);

  // The mail settings of the alerts (control matrix B17), apart from the other D19 refusals so
  // that the tag sits on what proves it (CTL-8 of the group F review).
  it('[B17] refuses a development SMTP password and any mail host nobody reviewed (D23)', async () => {
    await expectRefused([
      [
        'a development SMTP password',
        { SMTP_USER: 'alerts', SMTP_PASSWORD: 'dev-smtp-password' },
        'SMTP_PASSWORD is a development or placeholder value',
      ],
      [
        'the development Mailpit host (D23)',
        { SMTP_HOST: '127.0.0.1' },
        'SMTP_HOST is not a reviewed mail host',
      ],
      [
        'a public mail host nobody reviewed (D23)',
        { SMTP_HOST: 'smtp.unreviewed.example' },
        'SMTP_HOST is not a reviewed mail host',
      ],
    ]);
  }, 120_000);

  // Payments through Stripe (docs/licence-stripe-design.md section 13, item 14). NODE_ENV cannot
  // tell the test server from the live one, so production takes both modes of Stripe, and only a
  // key of the mode that STRIPE_MODE names.
  it('refuses an incomplete set of Stripe settings and a key of the other mode, and prints no value', async () => {
    // Joined at run time: this file holds nothing that looks like a key or a secret of Stripe.
    const stripe = (key: string, mode: string) => ({
      STRIPE_SECRET_KEY: ['rk', key, 'Z'.repeat(24)].join('_'),
      STRIPE_WEBHOOK_SECRET: ['whsec', 'Z'.repeat(24)].join('_'),
      STRIPE_MODE: mode,
    });
    const otherMode = 'STRIPE_SECRET_KEY must be a key of the mode that STRIPE_MODE names';
    const printed = await expectRefused([
      [
        'a key and a signing secret without a mode',
        stripe('test', ''),
        'STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET and STRIPE_MODE must be set together',
      ],
      ['a test key with the live mode', stripe('test', 'live'), otherMode],
      ['a live key with the test mode', stripe('live', 'test'), otherMode],
    ]);
    expect(printed).not.toContain('ZZZZ');
  }, 120_000);

  it('alerts:once with no mailer in production names the empty staff list, goes on to the database for the licence job alone, and exits 1', async () => {
    const result = await runApiEntryPoint('src/alerts-once.ts', {
      ...production,
      // Nothing listens on port 1: the run reaches the database and stops there, so no job runs.
      DATABASE_URL: `postgres://tinnox_app:${strong('database')}@127.0.0.1:1/tinnox`,
      LICENCE_STAFF_EMAILS: '',
      LOG_LEVEL: 'info',
    });
    expect(result.code).toBe(1);
    expect(result.output).toContain('SMTP_HOST is not set: e-mail alerts are off');
    expect(result.output).toContain(
      'LICENCE_STAFF_EMAILS is empty in production: licence notices are not sent',
    );
    // It no longer stops before the database: the licence job's close-only run needs it.
    expect(result.output).toContain('TINNOX alert check could not check its database role:');
    expect(result.output).not.toContain(strong('database'));
    expect(result.output).not.toMatch(/display alert check|licence notice job/);
  }, 60_000);
});
