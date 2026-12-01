import { describe, expect, it } from 'vitest';
import { healthRoute } from './health.ts';
import { createRouter, type BodyPolicy, type LocalRoute } from './routes.ts';

const route = (path: string, body: BodyPolicy = { kind: 'none' }, method = 'GET' as const) =>
  ({
    method,
    path,
    name: path,
    body,
    handle: async () => ({ status: 204, empty: true }),
  }) satisfies LocalRoute;

describe('createRouter', () => {
  it('refuses a table it cannot hold to the rules, when the supervisor starts', () => {
    expect(() => createRouter([route('/state')])).toThrow(/must start with \/local\//);
    expect(() => createRouter([route('/local/a.b')])).toThrow(/segment "a.b" is not allowed/);
    expect(() => createRouter([route('/local/x/')])).toThrow(/segment "" is not allowed/);
    expect(() => createRouter([route('/local/a'), route('/local/a')])).toThrow(/same path/);
    expect(() => createRouter([route('/local/:a'), route('/local/:b')])).toThrow(/same path/);
    expect(() => createRouter([route('/local/a', { kind: 'buffered', maxBytes: -1 })])).toThrow(
      /maxBytes/,
    );
    expect(() => createRouter([route('/local/a', { kind: 'stream', maxBytes: 1.5 })])).toThrow(
      /maxBytes/,
    );
  });

  it('finds a route by method and path, with its parameters', () => {
    const router = createRouter([healthRoute(), route('/local/assets/:sha256')]);
    expect(router.match('GET', '/local/health')).toMatchObject({ kind: 'found', params: {} });
    expect(router.match('GET', '/local/assets/ab12')).toMatchObject({
      kind: 'found',
      params: { sha256: 'ab12' },
    });
    expect(router.match('PUT', '/local/health')).toEqual({ kind: 'wrong_method' });
    expect(router.match('GET', '/local/assets/a.b')).toEqual({ kind: 'not_found' });
    expect(router.match('GET', '/local/assets/')).toEqual({ kind: 'not_found' });
    expect(router.match('GET', '/local/assets/ab12/x')).toEqual({ kind: 'not_found' });
    expect(router.match('GET', '/local/health/')).toEqual({ kind: 'not_found' });
  });
});
