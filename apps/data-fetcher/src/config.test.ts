// The data fetcher's settings, and the one test-only setting that production refuses (threat O27).
import { describe, expect, it } from 'vitest';
import { ConfigError, readSettings } from './config.ts';

// Made up, and of few different letters, so the secret scan does not take it for a key.
const KEY = 'MADEUPMADEUPMADEUPMADEUP00';
const production = {
  NODE_ENV: 'production',
  WEATHER_API_KEY: KEY,
  DATA_FETCHER_MUST_NOT_REACH: '10.20.1.7:443,db.internal.example:5432',
};
const FIXTURE = 'weather.test,172.30.9.2,8443,/fixture/ca.pem';
const noFile = (): string => {
  throw new Error('no file is read');
};
const loadOk = (env: Record<string, string | undefined>): boolean => {
  readSettings(env, noFile);
  return true;
};
const refusal = (env: Record<string, string | undefined>, read = noFile): string => {
  try {
    readSettings(env, read);
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    return (error as Error).message;
  }
  throw new Error('the settings were accepted');
};

describe('the settings', () => {
  it('are read for a deployment', () => {
    expect(readSettings(production, noFile)).toEqual({
      key: KEY,
      exchangeDir: '/exchange',
      mustNotReach: [
        { host: '10.20.1.7', port: 443 },
        { host: 'db.internal.example', port: 5432 },
      ],
      fixture: null,
    });
  });

  it('refuse a missing or odd key without showing it', () => {
    expect(refusal({ ...production, WEATHER_API_KEY: undefined })).toContain('WEATHER_API_KEY');
    const odd = 'abc def&q=evil';
    expect(refusal({ ...production, WEATHER_API_KEY: odd })).not.toContain(odd);
    expect(refusal({ ...production, WEATHER_API_KEY: `${KEY}\n` })).not.toContain(KEY);
  });

  it('refuse a deployment that names nothing it must not reach', () => {
    expect(refusal({ ...production, DATA_FETCHER_MUST_NOT_REACH: undefined })).toContain(
      'DATA_FETCHER_MUST_NOT_REACH',
    );
    expect(refusal({ ...production, DATA_FETCHER_MUST_NOT_REACH: '' })).toContain('empty');
    for (const bad of [
      '10.0.0.1',
      '10.0.0.1:0',
      '10.0.0.1:99999',
      ':5432',
      'a b:1',
      '10.0.0.1:5432,',
    ]) {
      expect(refusal({ ...production, DATA_FETCHER_MUST_NOT_REACH: bad }), bad).toContain(
        'host:port',
      );
    }
  });
});

describe("Node's own settings", () => {
  it('refuse to start with one that would weaken a connection, by name', () => {
    for (const name of [
      'NODE_TLS_REJECT_UNAUTHORIZED',
      'NODE_EXTRA_CA_CERTS',
      'NODE_USE_ENV_PROXY',
      'NODE_USE_SYSTEM_CA',
      'NODE_DEBUG',
      'NODE_DEBUG_NATIVE',
      'NODE_PATH',
      'NODE_SOMETHING_NEW',
      'node_debug',
      'OPENSSL_CONF',
      'LD_PRELOAD',
      'LD_LIBRARY_PATH',
      'RES_OPTIONS',
      'LOCALDOMAIN',
      'HOSTALIASES',
      'SSL_CERT_FILE',
      'SSL_CERT_DIR',
      'HTTPS_PROXY',
      'https_proxy',
      'HTTP_PROXY',
      'ALL_PROXY',
      'NO_PROXY',
    ]) {
      const message = refusal({ ...production, [name]: '0' });
      expect(message, name).toContain(name);
    }
  });

  it("take NODE_OPTIONS only as the image's own value", () => {
    expect(loadOk({ ...production, NODE_OPTIONS: '--max-old-space-size=64' })).toBe(true);
    for (const value of [
      '--use-openssl-ca',
      '--tls-min-v1.0 --max-old-space-size=64',
      '-r /x.js',
      '',
    ]) {
      expect(refusal({ ...production, NODE_OPTIONS: value }), value).toContain('NODE_OPTIONS');
    }
  });

  it('leave the names the image itself sets alone', () => {
    expect(
      loadOk({ ...production, NODE_VERSION: '24.24.0', YARN_VERSION: '1.22.22', HOME: '/tmp' }),
    ).toBe(true);
  });
});

describe('fixture mode', () => {
  it('is refused wherever NODE_ENV is not exactly "test"', () => {
    for (const mode of ['production', 'development', 'Test', '', undefined]) {
      const message = refusal({
        ...production,
        NODE_ENV: mode,
        DATA_FETCHER_TEST_FIXTURE: FIXTURE,
      });
      expect(message, String(mode)).toContain('DATA_FETCHER_TEST_FIXTURE');
      expect(message, String(mode)).toContain('never for a deployment');
    }
  });

  it('is refused in production before the certificate file is even opened', () => {
    let opened = false;
    refusal({ ...production, DATA_FETCHER_TEST_FIXTURE: FIXTURE }, () => {
      opened = true;
      return '';
    });
    expect(opened).toBe(false);
  });

  it('is taken on a test stack, and then needs no must-not-reach list', () => {
    const config = readSettings(
      { NODE_ENV: 'test', WEATHER_API_KEY: KEY, DATA_FETCHER_TEST_FIXTURE: FIXTURE },
      (path) => `certificate of ${path}`,
    );
    expect(config.fixture).toEqual({
      host: 'weather.test',
      reach: { address: '172.30.9.2', port: 8443 },
      ca: 'certificate of /fixture/ca.pem',
    });
    expect(config.mustNotReach).toEqual([]);
  });

  it('refuses a setting of the wrong shape or an unreadable certificate', () => {
    const test = { NODE_ENV: 'test', WEATHER_API_KEY: KEY };
    for (const bad of ['', 'weather.test', 'weather.test,172.30.9.2,8443', `${FIXTURE},more`]) {
      expect(
        refusal({ ...test, DATA_FETCHER_TEST_FIXTURE: bad }, () => 'pem'),
        bad,
      ).toContain('DATA_FETCHER_TEST_FIXTURE');
    }
    expect(refusal({ ...test, DATA_FETCHER_TEST_FIXTURE: FIXTURE })).toContain('cannot be read');
  });
});
