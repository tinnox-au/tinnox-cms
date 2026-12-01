/**
 * D19 and brief section 6: the real API entry point, started with NODE_ENV=production
 * and the development configuration, must exit without ever listening.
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

  /** Starts the API with each case's settings over `production`; each must exit unheard. */
  async function expectRefused(cases: readonly [string, Record<string, string>, string][]) {
    for (const [what, override, message] of cases) {
      const port = await freePort();
      const result = await runApi({ ...production, ...override, API_PORT: String(port) });
      expect(result.code, what).toBe(1);
      expect(result.output, what).toContain(message);
      expect(await listening(port), what).toBe(false);
    }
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
});
