/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import config from '../vite.config.ts';
import { WORKER_FILE, WORKER_POLICY } from './lib/workerPolicy.ts';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');

// The portal's own page headers were proven by the browser suite alone (control matrix B9 and
// S25, tests/e2e/05-hardening.spec.ts); the player's have had a test like this one since
// stage A (apps/player-web/src/build-checks.test.ts). These are the headers `vite dev` and
// `vite preview` send, which a production reverse proxy must send too.
describe('[B9.2][S25.2] portal build checks', () => {
  it('serves anti-framing and no-sniff headers in dev and preview', () => {
    const expected = {
      'Content-Security-Policy': "frame-ancestors 'none'",
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
    };
    expect(config.server?.headers).toMatchObject(expected);
    expect(config.preview?.headers).toMatchObject(expected);
  });
});

// What Vite sends and what a browser does with it: worker.process.test.ts.
describe('[S25.2] the portal’s workers', () => {
  it('are files of the portal alone, by the page’s policy and by its copy in the README', () => {
    const policy = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(
      read('../index.html'),
    )?.[1];
    expect(/worker-src ([^;]*)/.exec(policy ?? '')?.[1]).toBe("'self'");
    expect(read('../README.md').replace(/\s+/g, ' ')).toContain(policy);
  });

  it('get the same policy from Caddy as from Vite: the portal’s scripts and no connection', () => {
    expect(WORKER_POLICY).toBe(
      "default-src 'none'; script-src 'self'; worker-src 'none'; frame-ancestors 'none'",
    );
    const lines = read('../../../infra/deploy/Caddyfile')
      .split('\n')
      .map((line) => line.trim());
    expect(lines.filter((line) => line.includes('@worker'))).toEqual([
      '@worker path /assets/*.worker-*.js',
      `header @worker Content-Security-Policy "${WORKER_POLICY}"`,
    ]);
    // Inside the block of the hashed files, so after the header every page and file gets.
    const at = (line: string) => lines.indexOf(line);
    expect(at('import page_headers')).toBeLessThan(at('handle /assets/* {'));
    expect(at('handle /assets/* {')).toBeLessThan(at('@worker path /assets/*.worker-*.js'));
    expect(at('@worker path /assets/*.worker-*.js')).toBeLessThan(
      at('try_files {path} /index.html'),
    );
  });

  it('are known by their file, and nothing else is', () => {
    for (const path of ['/assets/a.worker-KV-rL_H2.js', '/src/lib/a.worker.ts']) {
      expect(path).toMatch(WORKER_FILE);
    }
    for (const path of ['/', '/assets/index-KVrLhH2.js', '/assets/a.worker-KVrLhH2.js.map']) {
      expect(path).not.toMatch(WORKER_FILE);
    }
  });

  it('are never service workers, which stay installed', () => {
    const files = readdirSync(fileURLToPath(new URL('.', import.meta.url)), {
      recursive: true,
      encoding: 'utf8',
    }).filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file));
    expect(files.length).toBeGreaterThan(100);
    const uses = files.filter((file) => read(`./${file}`).includes('serviceWorker'));
    expect([
      ...uses,
      ...(read('../index.html').includes('serviceWorker') ? ['index.html'] : []),
    ]).toEqual([]);
  });
});
