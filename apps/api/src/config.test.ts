import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { LIMIT_ENV_VARS } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import {
  ConfigError,
  isAdministratorName,
  isCognitoIssuer,
  loadConfig,
  ownDomainsOf,
  registrableDomainOf,
  REPO_ROOT,
  REVIEWED_SMTP_HOSTS,
  RUNTIME_ENV_NAMES,
  runtimeEnv,
  unheardPaymentsProblem,
  type LoadConfigOptions,
} from './config.ts';

const strong = (label: string): string => `${label}-9f2c7a1d4b8e6035a7c1d9e2f4b6a8c0e1d3f5a7`;

const development: Record<string, string> = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgres://tinnox_app:dev-local-password@127.0.0.1:54329/tinnox',
  API_PUBLIC_ORIGIN: 'http://localhost:4000',
  PORTAL_ORIGIN: 'http://localhost:5173',
  PLAYER_ORIGIN: 'http://localhost:5174',
  SESSION_SECRET: 'dev-session-secret-0123456789abcdef0123456789abcdef',
  MEDIA_URL_HMAC_SECRET: 'dev-media-secret-0123456789abcdef0123456789abcdef',
  PAIRING_CLIENT_KEY_SECRET: 'dev-pairing-secret-0123456789abcdef0123456789abcdef',
  OIDC_ISSUER: 'http://localhost:8080/realms/tinnox-dev',
  OIDC_CLIENT_ID: 'tinnox-portal-bff',
  OIDC_CLIENT_SECRET: 'dev-client-secret-0123456789abcdef',
  OIDC_REDIRECT_URI: 'http://localhost:5173/api/auth/callback',
  OIDC_POST_LOGOUT_REDIRECT_URI: 'http://localhost:5173/',
};

const production: Record<string, string> = {
  NODE_ENV: 'production',
  DATABASE_URL: `postgres://tinnox_app:${strong('db')}@db.internal:5432/tinnox`,
  API_PUBLIC_ORIGIN: 'https://api.signage.example',
  PORTAL_ORIGIN: 'https://portal.signage.example',
  PLAYER_ORIGIN: 'https://player.signage.example',
  SESSION_SECRET: strong('session'),
  MEDIA_URL_HMAC_SECRET: strong('media'),
  PAIRING_CLIENT_KEY_SECRET: strong('pairing'),
  OIDC_ISSUER: 'https://id.signage.example/realms/operators',
  OIDC_CLIENT_ID: 'portal',
  OIDC_CLIENT_SECRET: strong('client'),
  OIDC_REDIRECT_URI: 'https://portal.signage.example/api/auth/callback',
  OIDC_POST_LOGOUT_REDIRECT_URI: 'https://portal.signage.example/',
  OIDC_MFA_AMR_VALUES: 'otp, mfa',
};

/** A test-only stand-in for REVIEWED_SMTP_HOSTS, so no real host is listed for a test. */
const reviewed: LoadConfigOptions = { reviewedSmtpHosts: ['smtp.reviewed.example'] };

function problems(
  env: Record<string, string | undefined>,
  options: LoadConfigOptions = {},
): string[] {
  try {
    loadConfig(env, options);
  } catch (error) {
    if (error instanceof ConfigError) return [...error.problems];
    throw error;
  }
  return [];
}

describe('loadConfig in development', () => {
  it('accepts the generated loopback configuration', () => {
    const config = loadConfig(development);
    expect(config.secureCookies).toBe(false);
    expect(config.sessionCookieName).toBe('tinnox_session');
    expect(config.oidc.allowInsecureRequests).toBe(true);
    expect(config.port).toBe(4000);
    expect(config.mediaRoot.endsWith('/data/media')).toBe(true);
    expect(config.limits.maxUploadBytes).toBe(200 * 1024 * 1024);
  });

  it('refuses plain http anywhere but loopback, even outside production', () => {
    expect(
      problems({ ...development, PORTAL_ORIGIN: 'http://portal.example.com' }).join(' '),
    ).toContain('PORTAL_ORIGIN may use http only on a loopback host');
    expect(
      problems({ ...development, OIDC_ISSUER: 'http://id.example.com/realms/x' }).join(' '),
    ).toContain('OIDC_ISSUER may use http only on a loopback host');
  });

  it.each([
    ['a *.localhost name', 'http://idp.localhost:8080/realms/x'],
    ['another 127.x address', 'http://127.0.0.2:8080/realms/x'],
    ['a mapped address', 'http://[::ffff:127.0.0.1]:8080/realms/x'],
  ])('refuses plain http for %s, which is not a loopback address (EAX-08)', (_label, issuer) => {
    expect(problems({ ...development, OIDC_ISSUER: issuer }).join(' ')).toContain(
      'OIDC_ISSUER may use http only on a loopback host',
    );
  });

  it('accepts plain http on localhost, 127.0.0.1 and [::1] outside production (EAX-08)', () => {
    for (const host of ['localhost', '127.0.0.1', '[::1]']) {
      expect(problems({ ...development, OIDC_ISSUER: `http://${host}:8080/realms/x` })).toEqual([]);
    }
  });

  it('refuses the same origin for portal and player', () => {
    expect(
      problems({ ...development, PLAYER_ORIGIN: development['PORTAL_ORIGIN'] }).join(' '),
    ).toContain('must be different origins');
  });

  it('refuses a redirect URI that is not the callback route on a known origin', () => {
    for (const uri of [
      'http://localhost:5173/api/auth/other',
      'http://localhost:9999/api/auth/callback',
      'http://localhost:5173/api/auth/callback?next=/x',
    ]) {
      expect(problems({ ...development, OIDC_REDIRECT_URI: uri }).join(' ')).toContain(
        'OIDC_REDIRECT_URI must be',
      );
    }
    expect(
      problems({ ...development, OIDC_REDIRECT_URI: 'http://localhost:4000/api/auth/callback' }),
    ).toEqual([]);
  });

  it('refuses to run as any database role but tinnox_app', () => {
    expect(
      problems({
        ...development,
        DATABASE_URL: 'postgres://tinnox_migrator:x@127.0.0.1:54329/tinnox',
      }).join(' '),
    ).toContain('must connect as the runtime role tinnox_app');
  });

  it('refuses short or reused secrets and invalid limits', () => {
    expect(problems({ ...development, SESSION_SECRET: 'short' }).join(' ')).toContain(
      'SESSION_SECRET',
    );
    expect(
      problems({ ...development, MEDIA_URL_HMAC_SECRET: development['SESSION_SECRET'] }).join(' '),
    ).toContain('three different values');
    expect(problems({ ...development, LIMIT_MAX_UPLOAD_BYTES: '-5' }).join(' ')).toContain(
      'LIMIT_MAX_UPLOAD_BYTES',
    );
    expect(
      problems({ ...development, SESSION_IDLE_TIMEOUT_SECONDS: '90000' }).length,
    ).toBeGreaterThan(0);
  });

  it('never puts a secret value in an error message', () => {
    const text = problems({ ...development, NODE_ENV: 'production' }).join(' ');
    for (const name of [
      'SESSION_SECRET',
      'MEDIA_URL_HMAC_SECRET',
      'PAIRING_CLIENT_KEY_SECRET',
      'OIDC_CLIENT_SECRET',
    ]) {
      expect(text).not.toContain(development[name]);
    }
    expect(text).not.toContain('dev-local-password');
  });
});

describe('[B3] loadConfig in production (D19)', () => {
  it('accepts a complete https configuration with real secrets', () => {
    const config = loadConfig(production);
    expect(config.secureCookies).toBe(true);
    expect(config.sessionCookieName).toBe('__Host-tinnox_session');
    expect(config.loginCookieName).toBe('__Host-tinnox_login');
    expect(config.oidc.allowInsecureRequests).toBe(false);
    expect(config.oidc.mfaAmrValues).toEqual(['otp', 'mfa']);
    // No SMTP_HOST, no e-mail: production starts without alerts.
    expect(config.mail).toBeNull();
  });

  it('refuses the whole development configuration, naming every reason', () => {
    const found = problems({ ...development, NODE_ENV: 'production' });
    const text = found.join('\n');
    for (const expected of [
      'SESSION_SECRET is a development or placeholder value',
      'MEDIA_URL_HMAC_SECRET is a development or placeholder value',
      'PAIRING_CLIENT_KEY_SECRET is a development or placeholder value',
      'OIDC_CLIENT_SECRET is a development or placeholder value',
      'DATABASE_URL password is a development or placeholder value',
      'OIDC_ISSUER must use https in production',
      'OIDC_ISSUER points at the development realm tinnox-dev',
      'API_PUBLIC_ORIGIN must use https in production',
      'PORTAL_ORIGIN must use https in production',
      'PLAYER_ORIGIN must use https in production',
      'OIDC_REDIRECT_URI must use https in production',
      'production requires MFA evidence',
    ]) {
      expect(text).toContain(expected);
    }
  });

  it.each([
    ['SESSION_SECRET', 'dev-0123456789abcdef0123456789abcdef0123456789'],
    ['MEDIA_URL_HMAC_SECRET', 'DEV-0123456789abcdef0123456789abcdef0123456789'],
    ['PAIRING_CLIENT_KEY_SECRET', 'change-me-change-me-change-me-change-me'],
    ['OIDC_CLIENT_SECRET', 'dev-0123456789abcdef0123456789abcdef'],
    ['DATABASE_URL', 'postgres://tinnox_app:dev-password@db.internal:5432/tinnox'],
  ])('refuses a development value in %s', (name, value) => {
    expect(problems({ ...production, [name]: value }).join(' ')).toContain(
      'development or placeholder value',
    );
  });

  it('judges the database password pg sends: one in the query wins over the authority (SEC-2)', () => {
    const url = production['DATABASE_URL'] ?? '';
    expect(problems({ ...production, DATABASE_URL: `${url}?password=dev-app-password` })).toEqual([
      'DATABASE_URL password is a development or placeholder value',
    ]);
    // Of several ?password= pg sends the last one, so that is the one judged.
    expect(
      problems({
        ...production,
        DATABASE_URL: `${url}?password=${strong('db')}&password=dev-app-password`,
      }),
    ).toEqual(['DATABASE_URL password is a development or placeholder value']);
    // pg falls back to the authority's password when the query's is empty.
    expect(problems({ ...production, DATABASE_URL: `${url}?password=` })).toEqual([]);
    expect(
      problems({
        ...production,
        DATABASE_URL: `postgres://tinnox_app:dev-password@db.internal:5432/tinnox?password=${strong('db')}`,
      }),
    ).toEqual([]);
  });

  it.each([
    ['API_PUBLIC_ORIGIN', 'http://api.signage.example'],
    ['PORTAL_ORIGIN', 'http://localhost:5173'],
    ['PLAYER_ORIGIN', 'http://127.0.0.1:5174'],
    ['OIDC_ISSUER', 'http://localhost:8080/realms/operators'],
    ['OIDC_REDIRECT_URI', 'http://api.signage.example/api/auth/callback'],
    ['OIDC_POST_LOGOUT_REDIRECT_URI', 'http://portal.signage.example/'],
  ])('[S26] refuses plain http for %s, loopback included', (name, value) => {
    expect(problems({ ...production, [name]: value }).join(' ')).toContain(
      `${name} must use https in production`,
    );
  });

  it('holds the post-logout URI to the one address a Cognito app client has registered', () => {
    // Cognito returns only to a sign-out URL registered character for character
    // (infra/aws/identity.yml registers "<portal>/?state=signed_out", built from "<portal>/").
    const cognito = {
      ...production,
      OIDC_ISSUER: 'https://cognito-idp.ap-southeast-2.amazonaws.com/ap-southeast-2_Example01',
    };
    expect(problems(cognito)).toEqual([]);
    for (const uri of [
      'https://portal.signage.example/signed-out',
      'https://portal.signage.example/?next=/home',
      'https://portal.signage.example/#top',
    ]) {
      expect(problems({ ...cognito, OIDC_POST_LOGOUT_REDIRECT_URI: uri })).toEqual([
        'OIDC_POST_LOGOUT_REDIRECT_URI must be PORTAL_ORIGIN followed by "/" and nothing else when OIDC_ISSUER is a Cognito user pool',
      ]);
      // Any other provider may send people where it likes on the portal.
      expect(problems({ ...production, OIDC_POST_LOGOUT_REDIRECT_URI: uri })).toEqual([]);
    }
  });

  it('takes only a Cognito host for a Cognito issuer', () => {
    for (const issuer of [
      'https://cognito-idp.ap-southeast-2.amazonaws.com/ap-southeast-2_Example01',
      'https://cognito-idp.us-gov-west-1.amazonaws.com/us-gov-west-1_Example01',
    ]) {
      expect(isCognitoIssuer(issuer)).toBe(true);
    }
    for (const issuer of [
      'https://id.signage.example/realms/operators',
      'https://cognito-idp.ap-southeast-2.amazonaws.com.evil.example/ap-southeast-2_Example01',
      'https://cognito-idp-fips.us-east-1.amazonaws.com/us-east-1_Example01',
      'https://cognito-idp.cn-north-1.amazonaws.com.cn/cn-north-1_Example01',
      'https://evil.example/cognito-idp.ap-southeast-2.amazonaws.com',
      'not a url',
    ]) {
      expect(isCognitoIssuer(issuer)).toBe(false);
    }
  });

  describe('the sign-in callback and sign-out URLs (TR-02.2, TR-02.3)', () => {
    const CALLBACK = 'OIDC_REDIRECT_URI';
    const SIGN_OUT = 'OIDC_POST_LOGOUT_REDIRECT_URI';

    it.each([CALLBACK, SIGN_OUT])('refuses http for %s in production', (name) => {
      const url =
        name === CALLBACK
          ? 'http://portal.signage.example/api/auth/callback'
          : 'http://portal.signage.example/';
      expect(problems({ ...production, [name]: url })).toContain(
        `${name} must use https in production`,
      );
    });

    // Each host is put on the portal origin too, so the only rule it can break is the loopback one.
    it.each([
      'localhost',
      'LOCALHOST',
      'localhost.',
      'portal.localhost',
      'Portal.LocalHost.',
      '127.0.0.1',
      '127.0.0.53',
      '127.1',
      '2130706433',
      '0x7f.0.0.1',
      '0177.0.0.1',
      '0.0.0.0',
      '[::1]',
      '[0:0:0:0:0:0:0:1]',
      '[::]',
      '[::ffff:127.0.0.1]',
      '[::ffff:7f00:1]',
      '[::127.0.0.1]',
      '[::ffff:0:127.0.0.1]',
      '[::ffff:0.0.0.0]',
    ])('refuses the loopback host %s for both URLs in production, over https', (host) => {
      // The two URLs keep the spelling under test; PORTAL_ORIGIN must be the parsed origin.
      const origin = `https://${host}`;
      const found = problems({
        ...production,
        PORTAL_ORIGIN: new URL(origin).origin,
        [CALLBACK]: `${origin}/api/auth/callback`,
        [SIGN_OUT]: `${origin}/`,
      });
      expect(found).toContain(`${CALLBACK} must not be a loopback host in production`);
      expect(found).toContain(`${SIGN_OUT} must not be a loopback host in production`);
      expect(found.filter((problem) => !problem.includes('loopback host in production'))).toEqual(
        [],
      );
    });

    it.each(['localhost.example', 'mylocalhost', '127.0.0.1.example', 'portal.signage.example'])(
      'accepts the host %s, which is not loopback',
      (host) => {
        const origin = `https://${host}`;
        expect(
          problems({
            ...production,
            PORTAL_ORIGIN: origin,
            [CALLBACK]: `${origin}/api/auth/callback`,
            [SIGN_OUT]: `${origin}/`,
          }),
        ).toEqual([]);
      },
    );

    it.each([CALLBACK, SIGN_OUT])('refuses credentials in %s, https included', (name) => {
      const url =
        name === CALLBACK
          ? 'https://user:pass@portal.signage.example/api/auth/callback'
          : 'https://user@portal.signage.example/';
      expect(problems({ ...production, [name]: url })).toContain(
        `${name} must not contain credentials`,
      );
    });

    it('refuses credentials in an https URL in every mode, development included', () => {
      expect(
        problems({
          ...development,
          OIDC_ISSUER: 'https://user:pass@id.signage.example/realms/operators',
        }),
      ).toContain('OIDC_ISSUER must not contain credentials');
    });

    it('leaves development and test on loopback http, as before', () => {
      expect(problems(development)).toEqual([]);
      expect(problems({ ...development, NODE_ENV: 'test' })).toEqual([]);
      for (const host of ['127.0.0.1', '[::1]']) {
        const origin = `http://${host}:5173`;
        expect(
          problems({
            ...development,
            PORTAL_ORIGIN: origin,
            [CALLBACK]: `${origin}/api/auth/callback`,
            [SIGN_OUT]: `${origin}/`,
          }),
        ).toEqual([]);
      }
    });
  });

  it('refuses the development realm even over https', () => {
    expect(
      problems({ ...production, OIDC_ISSUER: 'https://id.signage.example/realms/tinnox-dev' }).join(
        ' ',
      ),
    ).toContain('development realm');
  });

  it('refuses to start without an MFA evidence requirement', () => {
    const { OIDC_MFA_AMR_VALUES: _removed, ...withoutMfa } = production;
    expect(problems(withoutMfa).join(' ')).toContain('production requires MFA evidence');
    expect(problems({ ...withoutMfa, OIDC_MFA_ACR_VALUES: 'urn:example:mfa' })).toEqual([]);
  });
});

describe('PLAYER_UPDATE_ALERT_EMAILS (design 14.4)', () => {
  it('is empty when unset or blank, and optional', () => {
    expect(loadConfig(development).playerUpdateAlertEmails).toEqual([]);
    expect(
      loadConfig({ ...development, PLAYER_UPDATE_ALERT_EMAILS: '  ' }).playerUpdateAlertEmails,
    ).toEqual([]);
  });

  it('reads a comma separated list of addresses', () => {
    expect(
      loadConfig({
        ...development,
        PLAYER_UPDATE_ALERT_EMAILS: 'a@tinnox.example, b@tinnox.example,',
      }).playerUpdateAlertEmails,
    ).toEqual(['a@tinnox.example', 'b@tinnox.example']);
  });

  it('refuses an entry that is not an address, without printing it', () => {
    const found = problems({ ...development, PLAYER_UPDATE_ALERT_EMAILS: 'a@tinnox.example,nope' });
    expect(found).toHaveLength(1);
    expect(found[0]).toContain('PLAYER_UPDATE_ALERT_EMAILS');
    expect(found.join(' ')).not.toContain('nope');
  });

  it('is read by the API', () => {
    expect(RUNTIME_ENV_NAMES).toContain('PLAYER_UPDATE_ALERT_EMAILS');
  });
});

describe('LICENCE_STAFF_EMAILS (licence e-mail design section 4.3)', () => {
  it('is empty when unset, and reads a comma separated list', () => {
    expect(loadConfig(development).licenceStaffEmails).toEqual([]);
    expect(
      loadConfig({ ...development, LICENCE_STAFF_EMAILS: 'a@tinnox.example, b@tinnox.example,' })
        .licenceStaffEmails,
    ).toEqual(['a@tinnox.example', 'b@tinnox.example']);
    expect(RUNTIME_ENV_NAMES).toContain('LICENCE_STAFF_EMAILS');
  });

  it('refuses an entry that is not an address, without printing it, and more than 20', () => {
    const found = problems({ ...development, LICENCE_STAFF_EMAILS: 'a@tinnox.example,nope' });
    expect(found).toHaveLength(1);
    expect(found[0]).toContain('LICENCE_STAFF_EMAILS');
    expect(found.join(' ')).not.toContain('nope');
    const list = (n: number) =>
      Array.from({ length: n }, (_, i) => `s${String(i)}@tinnox.example`).join(',');
    expect(
      loadConfig({ ...development, LICENCE_STAFF_EMAILS: list(20) }).licenceStaffEmails,
    ).toHaveLength(20);
    expect(problems({ ...development, LICENCE_STAFF_EMAILS: list(21) }).join(' ')).toContain(
      'LICENCE_STAFF_EMAILS',
    );
  });
});

describe('LICENCE_HOLDS_OFF (licence e-mail design section 6.9)', () => {
  it('[B26.8] is off unless set to exactly "true", and read by the API', () => {
    expect(loadConfig(development).licenceHoldsOff).toBe(false);
    expect(loadConfig({ ...development, LICENCE_HOLDS_OFF: 'false' }).licenceHoldsOff).toBe(false);
    expect(loadConfig({ ...development, LICENCE_HOLDS_OFF: 'true' }).licenceHoldsOff).toBe(true);
    expect(problems({ ...development, LICENCE_HOLDS_OFF: 'yes' }).join(' ')).toContain(
      'LICENCE_HOLDS_OFF',
    );
    expect(RUNTIME_ENV_NAMES).toContain('LICENCE_HOLDS_OFF');
  });
});

describe('MEDIA_DOCUMENTS_ENABLED (CMS-17)', () => {
  it('is off unless set to exactly "true", and read by the API', () => {
    expect(loadConfig(development).mediaDocumentsEnabled).toBe(false);
    expect(
      loadConfig({ ...development, MEDIA_DOCUMENTS_ENABLED: 'false' }).mediaDocumentsEnabled,
    ).toBe(false);
    expect(
      loadConfig({ ...development, MEDIA_DOCUMENTS_ENABLED: 'true' }).mediaDocumentsEnabled,
    ).toBe(true);
    expect(RUNTIME_ENV_NAMES).toContain('MEDIA_DOCUMENTS_ENABLED');
  });

  it('stops the API on any other value rather than guessing', () => {
    for (const value of ['TRUE', 'yes', '1', 'on']) {
      expect(problems({ ...development, MEDIA_DOCUMENTS_ENABLED: value }).join(' ')).toContain(
        'MEDIA_DOCUMENTS_ENABLED',
      );
    }
  });
});

describe('DIRECTORY_APPS_ENABLED (CMS-142)', () => {
  it('is off unless set to exactly "true", and read by the API', () => {
    expect(loadConfig(development).directoryAppsEnabled).toBe(false);
    expect(
      loadConfig({ ...development, DIRECTORY_APPS_ENABLED: 'false' }).directoryAppsEnabled,
    ).toBe(false);
    expect(
      loadConfig({ ...development, DIRECTORY_APPS_ENABLED: 'true' }).directoryAppsEnabled,
    ).toBe(true);
    expect(RUNTIME_ENV_NAMES).toContain('DIRECTORY_APPS_ENABLED');
  });

  it('stops the API on any other value rather than guessing', () => {
    for (const value of ['TRUE', 'yes', '1', 'on', 'enabled']) {
      expect(problems({ ...development, DIRECTORY_APPS_ENABLED: value }).join(' ')).toContain(
        'DIRECTORY_APPS_ENABLED',
      );
    }
  });
});

describe('MANIFEST_V8_ENABLED (CMS-199)', () => {
  it('is off unless set to exactly "true", and read by the API', () => {
    expect(loadConfig(development).manifestV8Enabled).toBe(false);
    for (const [value, on] of [
      ['false', false],
      ['true', true],
    ] as const) {
      expect(loadConfig({ ...development, MANIFEST_V8_ENABLED: value }).manifestV8Enabled).toBe(on);
    }
    expect(RUNTIME_ENV_NAMES).toContain('MANIFEST_V8_ENABLED');
  });

  it('stops the API on any other value rather than guessing', () => {
    for (const value of ['TRUE', 'yes', '1', 'on', 'enabled']) {
      expect(problems({ ...development, MANIFEST_V8_ENABLED: value }).join(' ')).toContain(
        'MANIFEST_V8_ENABLED',
      );
    }
  });
});

describe('MANIFEST_V9_ENABLED (CMS-203)', () => {
  const version8 = { ...development, MANIFEST_V8_ENABLED: 'true' };

  it('is off unless set to exactly "true", and read by the API', () => {
    expect(loadConfig(version8).manifestV9Enabled).toBe(false);
    for (const [value, on] of [
      ['false', false],
      ['true', true],
    ] as const) {
      expect(loadConfig({ ...version8, MANIFEST_V9_ENABLED: value }).manifestV9Enabled).toBe(on);
    }
    expect(RUNTIME_ENV_NAMES).toContain('MANIFEST_V9_ENABLED');
  });

  it('stops the API on any other value rather than guessing', () => {
    for (const value of ['TRUE', 'yes', '1', 'on', 'enabled']) {
      expect(problems({ ...version8, MANIFEST_V9_ENABLED: value }).join(' ')).toContain(
        'MANIFEST_V9_ENABLED',
      );
    }
  });

  it('stops the API when it is on and version 8 is off, and names both settings', () => {
    for (const off of [{}, { MANIFEST_V8_ENABLED: 'false' }]) {
      expect(problems({ ...development, ...off, MANIFEST_V9_ENABLED: 'true' })).toEqual([
        'MANIFEST_V9_ENABLED needs MANIFEST_V8_ENABLED to be true as well: version 9 carries what version 8 does',
      ]);
    }
  });
});

describe('WEB_PAGES_ENABLED and the address rules (CMS-18)', () => {
  it('is off unless set to exactly "true", and read by the API', () => {
    expect(loadConfig(development).webPages.enabled).toBe(false);
    expect(loadConfig({ ...development, WEB_PAGES_ENABLED: 'false' }).webPages.enabled).toBe(false);
    expect(loadConfig({ ...development, WEB_PAGES_ENABLED: 'true' }).webPages.enabled).toBe(true);
    expect(RUNTIME_ENV_NAMES).toContain('WEB_PAGES_ENABLED');
    expect(RUNTIME_ENV_NAMES).toContain('WEB_PAGES_TEST_SUFFIX');
  });

  it('stops the API on any other value rather than guessing', () => {
    for (const value of ['TRUE', 'yes', '1', 'on', 'true ', ' false', 'enabled']) {
      // loadConfig trims a value, so the padded ones are read as the word itself.
      const expected = value.trim() === 'true' || value.trim() === 'false';
      const found = problems({ ...development, WEB_PAGES_ENABLED: value }).join(' ');
      expect(found.includes('WEB_PAGES_ENABLED'), value).toBe(!expected);
    }
  });

  it("takes TINNOX's own domains from the three origins, and none from loopback ones", () => {
    expect(loadConfig(development).webPages.addressRules).toEqual({
      ownDomains: [],
      extraAllowedSuffix: null,
    });
    const rules = loadConfig({ ...production, WEB_PAGES_ENABLED: 'true' }).webPages.addressRules;
    expect(rules.extraAllowedSuffix).toBeNull();
    const hosts = ['API_PUBLIC_ORIGIN', 'PORTAL_ORIGIN', 'PLAYER_ORIGIN'].map(
      (name) => new URL(production[name] ?? '').hostname,
    );
    for (const host of hosts) {
      expect(
        rules.ownDomains.some((domain) => host === domain || host.endsWith(`.${domain}`)),
        host,
      ).toBe(true);
    }
  });

  it('reckons the registrable domain of an origin', () => {
    const cases: readonly (readonly [string, string | null])[] = [
      ['app.test.tinnox-one.com.au', 'tinnox-one.com.au'],
      ['player.test.tinnox-one.com.au', 'tinnox-one.com.au'],
      ['tinnox-one.com.au', 'tinnox-one.com.au'],
      ['portal.tinnox.example', 'tinnox.example'],
      ['a.b.signage.co.uk', 'signage.co.uk'],
      ['cms.tinnox.io', 'tinnox.io'],
      ['APP.Tinnox.COM', 'tinnox.com'],
      ['localhost', null],
      ['127.0.0.1', null],
      ['[::1]', null],
      ['printer', null],
    ];
    for (const [host, domain] of cases) expect(registrableDomainOf(host), host).toBe(domain);
    expect(
      ownDomainsOf([
        'https://app.test.tinnox-one.com.au',
        'https://player.test.tinnox-one.com.au',
        'http://localhost:4000',
        'https://screens.other.example',
      ]),
    ).toEqual(['other.example', 'tinnox-one.com.au']);
  });

  it('takes the end-to-end suffix only as a name under .test, and never in production (T16)', () => {
    expect(
      loadConfig({ ...development, WEB_PAGES_TEST_SUFFIX: 'web.test' }).webPages.addressRules
        .extraAllowedSuffix,
    ).toBe('web.test');
    expect(
      loadConfig({ ...development, WEB_PAGES_TEST_SUFFIX: 'test' }).webPages.addressRules
        .extraAllowedSuffix,
    ).toBe('test');
    for (const value of ['example.com', 'internal', 'Web.Test', '.test', 'web.test.', 'test.com']) {
      expect(problems({ ...development, WEB_PAGES_TEST_SUFFIX: value }).join(' '), value).toContain(
        'WEB_PAGES_TEST_SUFFIX',
      );
    }
    for (const enabled of ['true', 'false']) {
      expect(
        problems({ ...production, WEB_PAGES_ENABLED: enabled, WEB_PAGES_TEST_SUFFIX: 'web.test' }),
      ).toEqual([
        'WEB_PAGES_TEST_SUFFIX must not be set in production: it allows web page addresses under the reserved .test domain, for the end-to-end stack only',
      ]);
    }
  });
});

describe('e-mail (SMTP)', () => {
  it('is off without SMTP_HOST', () => {
    expect(loadConfig(development).mail).toBeNull();
  });

  it('reads the Mailpit settings setup-dev writes', () => {
    expect(
      loadConfig({
        ...development,
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: '1025',
        MAIL_FROM: 'alerts@tinnox-dev.invalid',
      }).mail,
    ).toEqual({
      host: '127.0.0.1',
      port: 1025,
      secure: false,
      user: null,
      password: null,
      from: 'alerts@tinnox-dev.invalid',
      replyTo: null,
    });
  });

  it('reads MAIL_REPLY_TO, and refuses one that is not an address', () => {
    const mail = {
      ...development,
      SMTP_HOST: '127.0.0.1',
      MAIL_FROM: 'alerts@tinnox-dev.invalid',
    };
    expect(loadConfig({ ...mail, MAIL_REPLY_TO: 'support@tinnox-dev.invalid' }).mail).toMatchObject(
      {
        from: 'alerts@tinnox-dev.invalid',
        replyTo: 'support@tinnox-dev.invalid',
      },
    );
    // An empty value counts as unset, as for every setting.
    expect(loadConfig({ ...mail, MAIL_REPLY_TO: '' }).mail?.replyTo).toBeNull();
    for (const value of ['Support <support@example.com>', 'a@example.com\r\nBcc: b@example.com']) {
      expect(problems({ ...mail, MAIL_REPLY_TO: value }).join(' ')).toContain(
        'MAIL_REPLY_TO must be an e-mail address',
      );
    }
  });

  it('needs MAIL_FROM with SMTP_HOST, and the user and password together', () => {
    const found = problems({ ...development, SMTP_HOST: 'smtp.example.com', SMTP_USER: 'u' });
    expect(found).toContain('MAIL_FROM is required when SMTP_HOST is set');
    expect(found).toContain('SMTP_USER and SMTP_PASSWORD must be set together');
    expect(
      problems({ ...development, SMTP_HOST: 'h', MAIL_FROM: 'not an address' }).join(' '),
    ).toContain('MAIL_FROM must be an e-mail address');
  });

  it('refuses a development SMTP password in production, without printing it', () => {
    const found = problems(
      {
        ...production,
        SMTP_HOST: 'smtp.reviewed.example',
        MAIL_FROM: 'alerts@signage.example',
        SMTP_USER: 'AKIAEXAMPLE',
        SMTP_PASSWORD: 'dev-smtp-password',
      },
      reviewed,
    );
    expect(found).toEqual(['SMTP_PASSWORD is a development or placeholder value']);
    expect(found.join(' ')).not.toContain('dev-smtp-password');
  });

  it('accepts a provider over STARTTLS or implicit TLS in production', () => {
    const smtp = {
      ...production,
      SMTP_HOST: 'smtp.reviewed.example',
      MAIL_FROM: 'alerts@signage.example',
      SMTP_USER: 'AKIAEXAMPLE',
      SMTP_PASSWORD: strong('smtp'),
    };
    expect(loadConfig(smtp, reviewed).mail?.secure).toBe(false);
    expect(
      loadConfig({ ...smtp, SMTP_PORT: '465', SMTP_SECURE: 'true' }, reviewed).mail?.secure,
    ).toBe(true);
  });
});

describe('[B17] production mail host (D23, DEC-13)', () => {
  const smtp = {
    ...production,
    MAIL_FROM: 'alerts@signage.example',
    SMTP_USER: 'AKIAEXAMPLE',
    SMTP_PASSWORD: strong('smtp'),
  };
  const refusal = 'SMTP_HOST is not a reviewed mail host';

  it('lists only Amazon SES in Sydney, and refuses its other regions', () => {
    const sydney = 'email-smtp.ap-southeast-2.amazonaws.com';
    expect(REVIEWED_SMTP_HOSTS).toEqual([sydney]);
    expect(loadConfig({ ...smtp, SMTP_HOST: sydney }).mail?.host).toBe(sydney);
    expect(
      problems({ ...smtp, SMTP_HOST: 'email-smtp.us-east-1.amazonaws.com' }).join(' '),
    ).toContain(refusal);
  });

  it('accepts a listed host', () => {
    expect(loadConfig({ ...smtp, SMTP_HOST: 'smtp.reviewed.example' }, reviewed).mail?.host).toBe(
      'smtp.reviewed.example',
    );
  });

  it.each([
    ['an unlisted public mail host', 'smtp.unreviewed.example'],
    ['a loopback address, which could relay anywhere', '127.0.0.1'],
    ['a loopback name', 'localhost'],
    ['a subdomain of a listed host (no wildcard)', 'eu.smtp.reviewed.example'],
    ['a listed host with a suffix', 'smtp.reviewed.example.attacker.example'],
  ])('refuses %s, saying what to do and never printing the host', (_what, host) => {
    const found = problems({ ...smtp, SMTP_HOST: host }, reviewed);
    expect(found).toHaveLength(1);
    expect(found[0]).toContain(refusal);
    expect(found[0]).toContain('REVIEWED_SMTP_HOSTS (apps/api/src/config.ts)');
    expect(found[0]).toContain('DEC-13');
    expect(found[0]).not.toContain(host);
  });

  it('compares lower-cased, so a case variant of a listed host is that host; nothing else is', () => {
    expect(problems({ ...smtp, SMTP_HOST: 'SMTP.Reviewed.EXAMPLE' }, reviewed)).toEqual([]);
    // Matched exactly: not even the same name with the root's trailing dot.
    expect(problems({ ...smtp, SMTP_HOST: 'SMTP.REVIEWED.EXAMPLE.' }, reviewed)).toEqual([
      expect.stringContaining(refusal),
    ]);
  });

  it('leaves development and the test suites free to use Mailpit or any host', () => {
    for (const mode of ['development', 'test']) {
      for (const host of ['127.0.0.1', 'smtp.unreviewed.example']) {
        expect(
          problems({
            ...development,
            NODE_ENV: mode,
            SMTP_HOST: host,
            MAIL_FROM: 'alerts@tinnox-dev.invalid',
          }),
        ).toEqual([]);
      }
    }
  });
});

describe('payments through Stripe (docs/licence-stripe-design.md section 13, item 14)', () => {
  // Made up, and joined at run time: the secret scan reads the whole history, so nothing that
  // looks like a key or a secret of Stripe stands here. The part that would be secret is a letter
  // that no problem text holds and a digit.
  const key = (mode: string): string => ['rk', mode, 'Z9'.repeat(50)].join('_');
  const secret = (length: number): string =>
    ['whsec', 'Z9'.repeat(length).slice(0, length)].join('_');
  const sandbox = {
    STRIPE_SECRET_KEY: key('test'),
    STRIPE_WEBHOOK_SECRET: secret(24),
    STRIPE_MODE: 'test',
  };
  const live = { ...sandbox, STRIPE_SECRET_KEY: key('live'), STRIPE_MODE: 'live' };
  const incomplete =
    'STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET and STRIPE_MODE must be set together, and STRIPE_WEBHOOK_SECRET_NEXT only with them';
  const otherMode = 'STRIPE_SECRET_KEY must be a key of the mode that STRIPE_MODE names';
  const liveElsewhere =
    'STRIPE_MODE must be test unless NODE_ENV=production: only production may take real payments';

  it('is off while its four settings are unset or blank, and the API reads all four', () => {
    const names = [
      'STRIPE_SECRET_KEY',
      'STRIPE_WEBHOOK_SECRET',
      'STRIPE_WEBHOOK_SECRET_NEXT',
      'STRIPE_MODE',
    ];
    for (const name of names) expect(RUNTIME_ENV_NAMES).toContain(name);
    const blank = Object.fromEntries(names.map((name) => [name, ' ']));
    for (const base of [development, production]) {
      expect(loadConfig(base).stripe).toBeNull();
      expect(loadConfig({ ...base, ...blank }).stripe).toBeNull();
    }
  });

  it('reads the key, the secret and the mode, and the next secret after the current one', () => {
    expect(loadConfig({ ...development, ...sandbox }).stripe).toEqual({
      mode: 'test',
      secretKey: key('test'),
      webhookSecrets: [secret(24)],
    });
    expect(
      loadConfig({ ...development, ...sandbox, STRIPE_WEBHOOK_SECRET_NEXT: secret(64) }).stripe
        ?.webhookSecrets,
    ).toEqual([secret(24), secret(64)]);
  });

  it('refuses every incomplete set, the next secret alone included', () => {
    const settings = Object.entries({ ...sandbox, STRIPE_WEBHOOK_SECRET_NEXT: secret(64) });
    // Each number from 1 to 15 is one choice of the four: its binary digits say which are set.
    for (let choice = 1; choice < 2 ** settings.length; choice += 1) {
      const chosen = Object.fromEntries(settings.filter((_, i) => (choice >> i) % 2 === 1));
      const complete = Object.keys(sandbox).every((name) => name in chosen);
      expect(problems({ ...development, ...chosen }), Object.keys(chosen).join(' ')).toEqual(
        complete ? [] : [incomplete],
      );
    }
  });

  it('refuses a key of the other mode, both ways', () => {
    // In production mode, which takes either mode of Stripe, so that this rule alone is broken.
    expect(problems({ ...production, ...sandbox, STRIPE_MODE: 'live' })).toEqual([otherMode]);
    expect(problems({ ...production, ...live, STRIPE_MODE: 'test' })).toEqual([otherMode]);
    expect(problems({ ...development, ...live, STRIPE_MODE: 'test' })).toEqual([otherMode]);
    const named = { ...live, STRIPE_SECRET_KEY: `${key('live')}test`, STRIPE_MODE: 'test' };
    expect(problems({ ...production, ...named })).toEqual([otherMode]);
  });

  it('takes the live mode in production alone, and the test mode there too', () => {
    expect(loadConfig({ ...production, ...live }).stripe?.mode).toBe('live');
    // The test server runs in production mode as well.
    expect(loadConfig({ ...production, ...sandbox }).stripe?.mode).toBe('test');
    for (const mode of ['development', 'test']) {
      expect(problems({ ...development, NODE_ENV: mode, ...live }), mode).toEqual([liveElsewhere]);
    }
  });

  it('names every rule that is broken at once', () => {
    const { STRIPE_WEBHOOK_SECRET: _removed, ...withoutSecret } = sandbox;
    expect(problems({ ...development, ...withoutSecret, STRIPE_MODE: 'live' })).toEqual([
      incomplete,
      otherMode,
      liveElsewhere,
    ]);
  });

  it('takes a key with limited permissions only, not one with full access (sk_)', () => {
    for (const value of [
      ['sk', 'test', 'Z'.repeat(24)].join('_'),
      `Z${key('test')}`,
      'rk_test_',
      `${key('test')} Z`,
      `${key('test')}\nZ`,
    ]) {
      expect(problems({ ...development, ...sandbox, STRIPE_SECRET_KEY: value }), value).toEqual([
        'STRIPE_SECRET_KEY must be a key of Stripe with limited permissions: rk_test_ or rk_live_ and the rest of it, with no space',
      ]);
    }
  });

  it('takes a signing secret only with whsec_ and at least 24 characters after it', () => {
    for (const name of ['STRIPE_WEBHOOK_SECRET', 'STRIPE_WEBHOOK_SECRET_NEXT']) {
      for (const value of [secret(23), `Z${secret(24)}`, `${secret(24)} Z`]) {
        const what = `${name}=${value}`;
        expect(problems({ ...development, ...sandbox, [name]: value }), what).toEqual([
          `${name} must be a signing secret of Stripe: whsec_ and at least 24 more characters, with no space`,
        ]);
      }
    }
  });

  it('refuses a third mode', () => {
    for (const value of ['sandbox', 'TEST']) {
      const found = problems({ ...development, ...sandbox, STRIPE_MODE: value });
      expect(found, value).toEqual([expect.stringMatching(/^STRIPE_MODE /)]);
    }
  });

  it('never puts any part of a value in a problem text', () => {
    for (const [rule, env] of [
      ['an incomplete set', { ...sandbox, STRIPE_MODE: '' }],
      ['a key of the other mode', { ...live, STRIPE_MODE: 'test' }],
      ['the live mode', live],
      [
        'the shape of each value',
        {
          STRIPE_SECRET_KEY: ['sk', 'test', 'Z'.repeat(24)].join('_'),
          STRIPE_WEBHOOK_SECRET: secret(23),
          STRIPE_WEBHOOK_SECRET_NEXT: secret(23),
          STRIPE_MODE: 'Z',
        },
      ],
    ] as const) {
      const text = problems({ ...development, ...env }).join(' ');
      expect(text, rule).toContain('STRIPE_');
      expect(text, rule).not.toContain('Z');
    }
  });

  it('says that nobody will be told of a refused payment, unless there are a mail server and a staff address', () => {
    const mailServer = { SMTP_HOST: 'smtp.example.com', MAIL_FROM: 'alerts@example.com' };
    const staff = { LICENCE_STAFF_EMAILS: 'staff@example.com' };
    const said = (env: Record<string, string>): string | null =>
      unheardPaymentsProblem(loadConfig({ ...development, ...env }));
    const unheard =
      'the STRIPE_ settings are set, but SMTP_HOST or LICENCE_STAFF_EMAILS is not: nobody will be told of a refused payment';
    for (const env of [{}, mailServer, staff]) {
      expect(said({ ...sandbox, ...env }), Object.keys(env).join(' ')).toBe(unheard);
      expect(said(env), `no payments, ${Object.keys(env).join(' ')}`).toBeNull();
    }
    expect(said({ ...sandbox, ...mailServer, ...staff })).toBeNull();
  });
});

describe('[B4] the allow-listed configuration input (D5, AG-1.9, AG-1.17)', () => {
  // The names .env.example sets: what `npm run setup` writes into the root .env. Read line by
  // line: parseEnv of Node 23.10 takes a last commented line (`# NAME=value`) for a name.
  const documented = [
    ...readFileSync(join(REPO_ROOT, '.env.example'), 'utf8').matchAll(/^([A-Z][A-Z0-9_]*)=/gm),
  ]
    .map((match) => match[1] ?? '')
    .sort();
  const administratorNames = documented.filter(isAdministratorName);
  // Made up here: nothing may print them.
  const credential = (name: string): string => `value-of-${name.toLowerCase()}-7c1d9e2f4b6a8c0e`;

  it('reads the keys of EnvSchema and the LIMIT_ names, and no administrator name', () => {
    for (const name of ['DATABASE_URL', 'SESSION_SECRET', 'SMTP_PASSWORD', 'TRUST_PROXY']) {
      expect(RUNTIME_ENV_NAMES).toContain(name);
    }
    for (const name of Object.values(LIMIT_ENV_VARS)) expect(RUNTIME_ENV_NAMES).toContain(name);
    expect(RUNTIME_ENV_NAMES.filter(isAdministratorName)).toEqual([]);
  });

  it("reads every allow-listed name of .env.example as the line reader does, on this Node's parseEnv (GAP-3)", () => {
    // runtimeEnv reads the root .env with node:util parseEnv, whose handling of a last line has
    // differed between Node versions; CI runs the .nvmrc one. Only the allow-listed names reach
    // the API, so only they must agree.
    const text = readFileSync(join(REPO_ROOT, '.env.example'), 'utf8');
    const lines = new Map(
      [...text.matchAll(/^([A-Z][A-Z0-9_]*)=(.*)$/gm)].map((match) => [match[1], match[2]]),
    );
    const parsed = parseEnv(text);
    for (const name of RUNTIME_ENV_NAMES) {
      // The line reader takes the raw text after '=', so a quoted value or an inline comment
      // differs from what parseEnv (and so the API) reads without being a parser change.
      expect(
        parsed[name],
        `${name}: node:util parseEnv and the line reader disagree on .env.example. Write the ` +
          'value unquoted and with no inline comment; if it already is, this Node changed ' +
          'parseEnv: check runtimeEnv in apps/api/src/config.ts against it',
      ).toBe(lines.get(name));
    }
    // A control: the file does set allow-listed names.
    expect(RUNTIME_ENV_NAMES.filter((name) => lines.has(name)).length).toBeGreaterThan(10);
  });

  it('finds every administrator name of .env.example, and none is a name the API reads', () => {
    expect(administratorNames).toEqual([
      'DATABASE_MIGRATOR_URL',
      'KC_BOOTSTRAP_ADMIN_PASSWORD',
      'POSTGRES_SUPERUSER_PASSWORD',
      'PROVISION_IDP_CLIENT_ID',
      'PROVISION_IDP_CLIENT_SECRET',
      'TEST_DATABASE_MIGRATOR_URL',
      'TINNOX_MIGRATOR_PASSWORD',
    ]);
    for (const name of administratorNames) expect(RUNTIME_ENV_NAMES).not.toContain(name);
    // The optional one that .env.example only mentions in a comment.
    expect(isAdministratorName('PROVISION_IDP_ISSUER')).toBe(true);
  });

  it("has a decision for every name of .env.example: read by the API, refused, or another tool's", () => {
    // Names of the containers, the seed and the tests. They hold no administrator credential,
    // and the API does not read them. A new name in .env.example belongs in EnvSchema (the API
    // reads it), in the administrator names of config.ts (the API refuses it) or here.
    const otherTools = [
      'DEV_ADMIN_OIDC_SUB',
      'DEV_EDITOR_OIDC_SUB',
      'DEV_OPERATOR_OIDC_SUB',
      'DEV_SECOND_ORG_OIDC_SUB',
      'DEV_VIEWER_OIDC_SUB',
      'KC_BOOTSTRAP_ADMIN_USERNAME',
      'POSTGRES_HOST_PORT',
      'TEST_DATABASE_URL',
      'TINNOX_APP_PASSWORD',
    ];
    expect(
      documented.filter((name) => !RUNTIME_ENV_NAMES.includes(name) && !isAdministratorName(name)),
    ).toEqual(otherTools);
  });

  it.each(['development', 'test', 'production'])(
    'refuses each administrator name in %s, by name and without its value',
    (mode) => {
      const base = mode === 'production' ? production : { ...development, NODE_ENV: mode };
      expect(problems(base)).toEqual([]);
      for (const name of [...administratorNames, 'PROVISION_IDP_ISSUER']) {
        const found = problems({ ...base, [name]: credential(name) });
        expect(found, name).toHaveLength(1);
        expect(found[0], name).toMatch(new RegExp(`^${name} is set in the environment`));
        expect(found[0], name).toContain(
          'Start the process with its own environment, not the whole root .env',
        );
        expect(found[0], name).toContain('RUNTIME_ENV_NAMES in apps/api/src/config.ts');
        expect(found[0], name).not.toContain(credential(name));
      }
    },
  );

  it('names every administrator name at once, beside the other problems', () => {
    const whole = Object.fromEntries(administratorNames.map((name) => [name, credential(name)]));
    const found = problems({ ...development, ...whole, DATABASE_URL: undefined });
    expect(found).toHaveLength(2);
    expect(found[0]).toMatch(new RegExp(`^${administratorNames.join(', ')} are set in`));
    expect(found[1]).toContain('DATABASE_URL');
    for (const name of administratorNames) {
      expect(found.join(' ')).not.toContain(credential(name));
    }
  });

  it('treats a blank administrator name as not set, like every other name', () => {
    expect(
      problems({ ...development, DATABASE_MIGRATOR_URL: '', PROVISION_IDP_ISSUER: ' ' }),
    ).toEqual([]);
  });

  it('builds the same configuration whatever other names the environment holds', () => {
    const others = {
      PATH: '/usr/bin',
      TEST_DATABASE_URL: 'postgres://tinnox_app:other@127.0.0.1:1/other_test',
      TINNOX_APP_PASSWORD: 'other',
      DEV_OPERATOR_OIDC_SUB: '00000000-0000-4000-8000-000000000000',
      MAX_UPLOAD_BYTES: '1',
    };
    expect(loadConfig({ ...development, ...others })).toEqual(loadConfig(development));
  });

  describe('runtimeEnv', () => {
    const file = {
      ...development,
      LOG_LEVEL: 'debug',
      SMTP_HOST: '127.0.0.1',
      MAIL_FROM: 'alerts@tinnox-dev.invalid',
      LIMIT_MAX_PLAYLIST_ITEMS: '50',
      TEST_DATABASE_URL: 'postgres://tinnox_app:other@127.0.0.1:1/other_test',
      ...Object.fromEntries(administratorNames.map((name) => [name, credential(name)])),
    };

    it('takes the names the API reads from the root .env, and nothing else', () => {
      const env = runtimeEnv({}, file);
      expect(Object.keys(env).sort()).toEqual(
        [
          ...Object.keys(development),
          'LIMIT_MAX_PLAYLIST_ITEMS',
          'LOG_LEVEL',
          'MAIL_FROM',
          'SMTP_HOST',
        ].sort(),
      );
      // The whole development file, administrator credentials included, starts the API.
      const config = loadConfig(env);
      expect(config.logLevel).toBe('debug');
      expect(config.limits.maxPlaylistItems).toBe(50);
      expect(config.mail?.host).toBe('127.0.0.1');
    });

    it('lets the process environment win, even with an empty value', () => {
      const env = runtimeEnv({ LOG_LEVEL: 'warn', SMTP_HOST: '', PATH: '/usr/bin' }, file);
      expect(env['LOG_LEVEL']).toBe('warn');
      expect(env['SMTP_HOST']).toBe('');
      expect(env['PATH']).toBe('/usr/bin');
      const config = loadConfig(env);
      expect(config.logLevel).toBe('warn');
      expect(config.mail).toBeNull();
    });

    it('passes an administrator name of the process environment on, so loadConfig refuses it', () => {
      const name = 'DATABASE_MIGRATOR_URL';
      const found = problems(runtimeEnv({ [name]: credential(name) }, file));
      expect(found).toHaveLength(1);
      expect(found[0]).toMatch(/^DATABASE_MIGRATOR_URL is set in the environment/);
    });

    it('is the process environment alone where there is no root .env (a deployment)', () => {
      expect(runtimeEnv(production, {})).toEqual(production);
    });
  });
});

describe('DATABASE_URL start-up settings', () => {
  it.each(['options', 'statement_timeout', 'lock_timeout', 'idle_in_transaction_session_timeout'])(
    "refuses %s in the query, which pg would put in place of createPool's own",
    (parameter) => {
      const marker = 'value-that-must-not-be-printed';
      for (const base of [development, production]) {
        const found = problems({
          ...base,
          DATABASE_URL: `${base['DATABASE_URL']}?${parameter}=${marker}`,
        });
        expect(found).toHaveLength(1);
        expect(found[0]).toMatch(new RegExp(`^DATABASE_URL sets ${parameter} in its query`));
        expect(found[0]).toContain('remove that parameter from the connection string');
        expect(found[0]).not.toContain(marker);
      }
    },
  );

  it('leaves other query parameters alone', () => {
    expect(
      problems({
        ...production,
        DATABASE_URL: `${production['DATABASE_URL']}?sslmode=verify-full`,
      }),
    ).toEqual([]);
  });
});

describe('[B5] TRUST_PROXY', () => {
  it('refuses "true" in every mode, because the client controls the leftmost X-Forwarded-For entry', () => {
    expect(problems({ ...development, TRUST_PROXY: 'true' }).join(' ')).toMatch(/TRUST_PROXY=true/);
    expect(problems({ ...production, TRUST_PROXY: 'true' }).join(' ')).toMatch(/TRUST_PROXY=true/);
  });

  it('accepts no proxy, or explicit proxy addresses and ranges', () => {
    expect(loadConfig(development).trustProxy).toBe(false);
    expect(loadConfig({ ...development, TRUST_PROXY: 'false' }).trustProxy).toBe(false);
    expect(loadConfig({ ...production, TRUST_PROXY: '10.0.0.0/8, 192.0.2.7' }).trustProxy).toBe(
      '10.0.0.0/8,192.0.2.7',
    );
    expect(loadConfig({ ...development, TRUST_PROXY: 'loopback' }).trustProxy).toBe('loopback');
    expect(loadConfig({ ...development, TRUST_PROXY: '2001:db8::/32' }).trustProxy).toBe(
      '2001:db8::/32',
    );
  });

  it('refuses malformed or over-broad values', () => {
    for (const value of [
      'yes',
      '1',
      '11',
      '0.0.0.0/0',
      '10.0.0.0/4',
      '::/0',
      '10.0.0.1/33',
      'proxy.internal',
      '1.2.3.4/8/9',
    ]) {
      expect(problems({ ...development, TRUST_PROXY: value }).join(' '), value).toMatch(
        /TRUST_PROXY/,
      );
    }
  });

  it('with the proxy listed, a client cannot choose its own address through X-Forwarded-For', async () => {
    const { default: Fastify } = await import('fastify');
    const config = loadConfig({ ...development, TRUST_PROXY: '10.0.0.2' });
    const app = Fastify({ trustProxy: config.trustProxy });
    app.get('/ip', (request) => ({ ip: request.ip }));
    try {
      const spoofed = await app.inject({
        url: '/ip',
        remoteAddress: '10.0.0.2',
        headers: { 'x-forwarded-for': '6.6.6.6, 203.0.113.9' },
      });
      // The proxy (10.0.0.2) appended the real client; the client's own entry is ignored.
      expect(spoofed.json()).toEqual({ ip: '203.0.113.9' });
    } finally {
      await app.close();
    }
  });
});

describe('PLAYER_DEVICE_ORIGIN (docs/linux-player-build-plan.md, step 10)', () => {
  // The device player's loopback origin. Written out, not imported: DEVICE_LOOPBACK_ORIGIN of
  // @tinnox/player-state is outside the API's import boundary (IMPORT_LAYERS in eslint.config.js).
  const device = 'http://127.0.0.1:7421';
  const refusal =
    'PLAYER_DEVICE_ORIGIN must be a loopback origin of the exact form http://127.0.0.1:<port>';

  it('is null when unset or empty, so /player accepts the player origin alone', () => {
    expect(loadConfig(development).playerDeviceOrigin).toBeNull();
    expect(loadConfig(production).playerDeviceOrigin).toBeNull();
    expect(
      loadConfig({ ...development, PLAYER_DEVICE_ORIGIN: '  ' }).playerDeviceOrigin,
    ).toBeNull();
  });

  it('accepts http://127.0.0.1:<port> in every mode, production included', () => {
    for (const base of [development, { ...development, NODE_ENV: 'test' }, production]) {
      expect(loadConfig({ ...base, PLAYER_DEVICE_ORIGIN: device }).playerDeviceOrigin).toBe(device);
    }
    for (const port of ['1', '7421', '65535']) {
      const origin = `http://127.0.0.1:${port}`;
      expect(loadConfig({ ...production, PLAYER_DEVICE_ORIGIN: origin }).playerDeviceOrigin).toBe(
        origin,
      );
    }
  });

  it.each([
    ['no port', 'http://127.0.0.1'],
    ['the default port, which an Origin header leaves out', 'http://127.0.0.1:80'],
    ['port 0', 'http://127.0.0.1:0'],
    ['a port past 65535', 'http://127.0.0.1:65536'],
    ['a port with a leading zero', 'http://127.0.0.1:07421'],
    ['https', 'https://127.0.0.1:7421'],
    ['the name localhost', 'http://localhost:7421'],
    ['IPv6 loopback', 'http://[::1]:7421'],
    ['another 127.x address', 'http://127.0.0.2:7421'],
    ['another spelling of 127.0.0.1', 'http://127.1:7421'],
    ['a public host', 'http://player.signage.example:7421'],
    ['a trailing slash', 'http://127.0.0.1:7421/'],
    ['a path', 'http://127.0.0.1:7421/player'],
    ['a query', 'http://127.0.0.1:7421?x=1'],
    ['credentials', 'http://user@127.0.0.1:7421'],
    ['upper case', 'HTTP://127.0.0.1:7421'],
    ['a list', 'http://127.0.0.1:7421,http://127.0.0.1:7422'],
    ['a wildcard', 'http://127.0.0.1:*'],
    ['the null origin', 'null'],
  ])('refuses %s, in development and in production', (_label, value) => {
    for (const base of [development, production]) {
      expect(problems({ ...base, PLAYER_DEVICE_ORIGIN: value })).toEqual([
        expect.stringContaining(refusal),
      ]);
    }
  });

  it('refuses the portal, the player or the API origin', () => {
    const loopback = {
      ...development,
      API_PUBLIC_ORIGIN: 'http://127.0.0.1:4000',
      PORTAL_ORIGIN: 'http://127.0.0.1:5173',
      PLAYER_ORIGIN: 'http://127.0.0.1:5174',
      OIDC_REDIRECT_URI: 'http://127.0.0.1:5173/api/auth/callback',
      OIDC_POST_LOGOUT_REDIRECT_URI: 'http://127.0.0.1:5173/',
    };
    expect(problems(loopback)).toEqual([]);
    for (const name of ['PORTAL_ORIGIN', 'PLAYER_ORIGIN', 'API_PUBLIC_ORIGIN'] as const) {
      expect(problems({ ...loopback, PLAYER_DEVICE_ORIGIN: loopback[name] }), name).toEqual([
        'PLAYER_DEVICE_ORIGIN must differ from PORTAL_ORIGIN, PLAYER_ORIGIN and API_PUBLIC_ORIGIN',
      ]);
    }
  });

  it('leaves every other origin held to https in production', () => {
    expect(
      problems({
        ...production,
        PLAYER_DEVICE_ORIGIN: device,
        PLAYER_ORIGIN: 'http://127.0.0.1:5174',
      }),
    ).toEqual(['PLAYER_ORIGIN must use https in production']);
  });
});

describe('MAP_ORIGIN (docs/wayfinding-plan.md sections 6.3 and 6.6)', () => {
  it('is null when unset or empty, so the public map route accepts no browser page', () => {
    expect(loadConfig(development).mapOrigin).toBeNull();
    expect(loadConfig(production).mapOrigin).toBeNull();
    expect(loadConfig({ ...development, MAP_ORIGIN: '  ' }).mapOrigin).toBeNull();
  });

  it('is an exact origin: loopback http in development, https in production', () => {
    expect(loadConfig({ ...development, MAP_ORIGIN: 'http://localhost:5175' }).mapOrigin).toBe(
      'http://localhost:5175',
    );
    expect(loadConfig({ ...production, MAP_ORIGIN: 'https://map.signage.example' }).mapOrigin).toBe(
      'https://map.signage.example',
    );
    expect(problems({ ...production, MAP_ORIGIN: 'http://map.signage.example' })).toEqual([
      'MAP_ORIGIN must use https in production',
    ]);
    expect(problems({ ...development, MAP_ORIGIN: 'http://map.signage.example' })).toEqual([
      'MAP_ORIGIN may use http only on a loopback host (localhost, 127.0.0.1)',
    ]);
  });

  it.each([
    ['a trailing slash', 'https://map.signage.example/'],
    ['a path', 'https://map.signage.example/m'],
    ['a query', 'https://map.signage.example?x=1'],
    ['credentials', 'https://user@map.signage.example'],
    ['a list', 'https://map.signage.example,https://other.example'],
    ['the null origin', 'null'],
    ['another scheme', 'ftp://map.signage.example'],
  ])('refuses %s', (_label, value) => {
    expect(problems({ ...production, MAP_ORIGIN: value })).toEqual([
      expect.stringContaining('MAP_ORIGIN must be an origin'),
    ]);
  });

  it('refuses the portal, the player, the device or the API origin: the map host is a site of its own', () => {
    const device = 'http://127.0.0.1:7421';
    const base = { ...production, PLAYER_DEVICE_ORIGIN: device };
    for (const taken of [
      production['PORTAL_ORIGIN'],
      production['PLAYER_ORIGIN'],
      production['API_PUBLIC_ORIGIN'],
    ]) {
      expect(problems({ ...base, MAP_ORIGIN: taken ?? '' }), taken).toEqual([
        'MAP_ORIGIN must differ from PORTAL_ORIGIN, PLAYER_ORIGIN, PLAYER_DEVICE_ORIGIN and API_PUBLIC_ORIGIN',
      ]);
    }
    expect(problems({ ...development, PLAYER_DEVICE_ORIGIN: device, MAP_ORIGIN: device })).toEqual([
      'MAP_ORIGIN must differ from PORTAL_ORIGIN, PLAYER_ORIGIN, PLAYER_DEVICE_ORIGIN and API_PUBLIC_ORIGIN',
    ]);
  });
});
