import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAX_LOGO_BYTES, logoRefFor, logosMiddleware } from '../build/wayfinding-logos.mjs';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"></svg>\n';
let site: string;

beforeAll(() => {
  site = mkdtempSync(join(tmpdir(), 'logos-'));
  mkdirSync(join(site, 'logos'));
  writeFileSync(join(site, 'site.json'), '{}');
  writeFileSync(join(site, 'logos', 'bean-theory.svg'), SVG);
  writeFileSync(join(site, 'logos', 'big.svg'), 'x'.repeat(MAX_LOGO_BYTES + 1));
  symlinkSync(join(site, 'site.json'), join(site, 'logos', 'linked.svg'));
});
afterAll(() => rmSync(site, { recursive: true, force: true }));

/** Runs the middleware on one request; `next` is true when it left the request alone. */
async function ask(siteDir: string | null, url: string, method = 'GET') {
  const headers = new Map<string, string>();
  const out = { status: 0, body: '', next: false };
  await new Promise<void>((resolve) => {
    const res = {
      statusCode: 0,
      setHeader: (name: string, value: string) => headers.set(name.toLowerCase(), value),
      end: (body: Buffer | string) => {
        out.status = res.statusCode;
        out.body = body.toString();
        resolve();
      },
    };
    logosMiddleware(siteDir)({ url, method } as never, res as never, () => {
      out.next = true;
      resolve();
    });
  });
  return { ...out, headers };
}

describe('the logos of the dev and preview servers', () => {
  it('serves /map/logos/<ref>.svg as an SVG, with the page headers and no caching', async () => {
    const got = await ask(site, '/map/logos/bean-theory.svg?x=1');
    expect([got.status, got.body]).toEqual([200, SVG]);
    expect(got.headers.get('content-type')).toBe('image/svg+xml');
    expect(got.headers.get('cache-control')).toBe('no-store');
    expect(got.headers.get('x-content-type-options')).toBe('nosniff');
    expect(got.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect((await ask(site, '/map/logos/bean-theory.svg', 'HEAD')).body).toBe('');
  });

  it('answers 404 for a logo that is not there, a link, or one over the limit', async () => {
    for (const ref of ['nothing', 'linked', 'big']) {
      expect((await ask(site, `/map/logos/${ref}.svg`)).status, ref).toBe(404);
    }
  });

  it('refuses any other method with 405', async () => {
    expect((await ask(site, '/map/logos/bean-theory.svg', 'POST')).status).toBe(405);
  });

  it.each([
    '/map/logos/../site.json',
    '/map/logos/..%2fsite.json',
    '/map/logos/%2e%2e/site.json',
    '/map/logos/.hidden.svg',
    '/map/logos/a/b.svg',
    '/map/logos//bean-theory.svg',
    '/map/logos/bean-theory.SVG',
    '/map/logos/bean-theory.svg/',
    '/map/logos/bean-theory.svg%00',
    '/map/logos/bean-theory%2esvg',
    '/map/logos/',
    '/map/logos',
    '/map/site.json',
  ])('does not read a file for %s', async (url) => {
    expect(logoRefFor(url)).toBeNull();
    expect((await ask(site, url)).next).toBe(true);
  });

  it('serves none when no site folder is set', async () => {
    expect((await ask(null, '/map/logos/bean-theory.svg')).next).toBe(true);
  });
});
