// The fetcher's configuration (config.ts): three settings, each checked, and a refusal that names
// the setting and never its value.
import { describe, expect, it } from 'vitest';
import { FetcherConfigError, isBase, isOrigin, loadFetcherConfig } from './config.ts';

const BASE = {
  TINNOX_FETCHER_SOCKET: '/run/tinnox-fetcher/fetcher.sock',
  TINNOX_FETCHER_API_ORIGIN: 'https://api.example.test',
  TINNOX_FETCHER_FILE_BASE: 'https://files.example.test',
};

const refusal = (env: Record<string, string | undefined>): string => {
  try {
    loadFetcherConfig(env);
  } catch (error) {
    if (error instanceof FetcherConfigError) return error.message;
    throw error;
  }
  throw new Error('the configuration was taken');
};

describe('the fetcher’s configuration', () => {
  it('reads the three settings', () => {
    expect(loadFetcherConfig(BASE)).toEqual({
      socketPath: '/run/tinnox-fetcher/fetcher.sock',
      apiOrigin: 'https://api.example.test',
      fileBase: 'https://files.example.test',
    });
  });

  it('takes a file base with a path, and an API on another port', () => {
    expect(
      loadFetcherConfig({
        ...BASE,
        TINNOX_FETCHER_API_ORIGIN: 'https://api.example.test:8443',
        TINNOX_FETCHER_FILE_BASE: 'https://files.example.test/player/releases',
      }),
    ).toMatchObject({
      apiOrigin: 'https://api.example.test:8443',
      fileBase: 'https://files.example.test/player/releases',
    });
  });

  it.each(Object.keys(BASE))('refuses to start without %s, naming it', (name) => {
    expect(refusal({ ...BASE, [name]: undefined })).toContain(name);
  });

  it.each([
    ['a relative socket path', 'TINNOX_FETCHER_SOCKET', 'run/fetcher.sock'],
    ['a socket path that is not in its plain form', 'TINNOX_FETCHER_SOCKET', '/run/../run/f.sock'],
    [
      'a socket path longer than a socket address holds',
      'TINNOX_FETCHER_SOCKET',
      `/${'a'.repeat(100)}`,
    ],
    ['an API origin over http', 'TINNOX_FETCHER_API_ORIGIN', 'http://api.example.test'],
    ['an API origin with a path', 'TINNOX_FETCHER_API_ORIGIN', 'https://api.example.test/v1'],
    [
      'an API origin with a trailing slash',
      'TINNOX_FETCHER_API_ORIGIN',
      'https://api.example.test/',
    ],
    ['an API origin with a user', 'TINNOX_FETCHER_API_ORIGIN', 'https://user@api.example.test'],
    ['an API origin in capitals', 'TINNOX_FETCHER_API_ORIGIN', 'https://API.example.test'],
    [
      'an API origin with its default port',
      'TINNOX_FETCHER_API_ORIGIN',
      'https://api.example.test:443',
    ],
    ['a file base over http', 'TINNOX_FETCHER_FILE_BASE', 'http://files.example.test'],
    ['a file base with a query', 'TINNOX_FETCHER_FILE_BASE', 'https://files.example.test/a?b=c'],
    [
      'a file base with a trailing slash',
      'TINNOX_FETCHER_FILE_BASE',
      'https://files.example.test/a/',
    ],
    [
      'a file base whose path climbs',
      'TINNOX_FETCHER_FILE_BASE',
      'https://files.example.test/a/../b',
    ],
    ['a file base that is not an address', 'TINNOX_FETCHER_FILE_BASE', 'files.example.test'],
  ])('refuses %s, and does not repeat it', (_name, setting, value) => {
    const message = refusal({ ...BASE, [setting]: value });
    expect(message).toContain(setting);
    expect(message).not.toContain(value);
  });

  it('takes plain http on loopback only, for the tests', () => {
    expect(isOrigin('http://127.0.0.1:8080')).toBe(true);
    expect(isBase('http://127.0.0.1:8080/releases')).toBe(true);
    expect(isOrigin('http://192.168.1.10:8080')).toBe(false);
    expect(isBase('http://files.example.test/releases')).toBe(false);
  });
});
