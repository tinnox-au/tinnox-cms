/// <reference types="node" />
// The portal's worker in a real browser, from the built files and through the headers Vite's
// preview sends (docs/wayfinding-map-drawing-design.md, step 4). What Caddy sends is compared
// with it in build-checks.test.ts.
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page, type Worker as PageWorker } from 'playwright';
import { build, createServer as createDevServer, preview, type PreviewServer } from 'vite';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { inventedMap, wayfindingVersion } from './features/wayfinding/wayfinding.test-support.ts';
import type { DrawingJob } from './lib/wayfindingDrawing.ts';
import { checkDraft, findingsOf, openVersion } from './lib/wayfindingPlaces.ts';
import { WORKER_POLICY } from './lib/workerPolicy.ts';

const APP_DIR = fileURLToPath(new URL('..', import.meta.url));

let dir = '';
let server: PreviewServer;
let origin = '';
let file = '';
/** Another origin, which would answer anybody, and what reached it. */
let elsewhere: Server;
let elsewhereOrigin = '';
let reached: string[] = [];
let browser: Browser;
let page: Page;

const originOf = (address: ReturnType<Server['address']>): string => {
  if (address === null || typeof address === 'string') throw new Error('no port');
  return `http://127.0.0.1:${String(address.port)}`;
};

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'portal-worker-'));
  const shared = {
    root: APP_DIR,
    configFile: join(APP_DIR, 'vite.config.ts'),
    logLevel: 'silent',
    build: { outDir: dir, emptyOutDir: true },
  } as const;
  await build({ ...shared, mode: 'production' });
  // No API behind it: /api is answered by the test.
  server = await preview({ ...shared, preview: { port: 0, strictPort: false, proxy: {} } });
  origin = originOf(server.httpServer.address());
  const [name] = (await readdir(join(dir, 'assets'))).filter((one) => /\.worker-.*\.js$/.test(one));
  file = `/assets/${name ?? 'missing'}`;
  elsewhere = createServer((request, response) => {
    reached.push(request.url ?? '');
    response.writeHead(200, {
      'content-type': 'text/javascript',
      'access-control-allow-origin': '*',
    });
    response.end('export {};');
  });
  await new Promise<void>((listening) => elsewhere.listen(0, '127.0.0.1', listening));
  elsewhereOrigin = originOf(elsewhere.address());
  browser = await chromium.launch();
}, 60_000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
  elsewhere?.close();
  await rm(dir, { recursive: true, force: true });
});

afterEach(async () => {
  await page?.context().close();
});

async function open(): Promise<Page> {
  page = await (await browser.newContext()).newPage();
  await page.route('**/api/**', (route) => route.fulfill({ status: 401, json: {} }));
  await page.goto(origin);
  return page;
}
/** The built worker, started by the page as the portal starts it. */
async function startWorker(): Promise<PageWorker> {
  const opened = await open();
  const [worker] = await Promise.all([
    opened.waitForEvent('worker', { timeout: 10_000 }),
    opened.evaluate((url) => {
      Object.assign(window, { started: new Worker(url, { type: 'module' }) });
    }, file),
  ]);
  return worker;
}

describe('[S25.2] the built portal’s worker', () => {
  it('may be a file of the portal, by a policy that says exactly that', async () => {
    const html = await readFile(join(dir, 'index.html'), 'utf8');
    expect(html.match(/http-equiv="Content-Security-Policy"/g)).toHaveLength(1);
    expect(/worker-src ([^;"]*)/.exec(html)?.[1]).toBe("'self'");
    // And no other: not one made of text.
    const refused = await (
      await open()
    ).evaluate(
      () =>
        new Promise<string>((resolve) => {
          document.addEventListener('securitypolicyviolation', (event) => {
            resolve(event.effectiveDirective);
          });
          new Worker(URL.createObjectURL(new Blob(['postMessage(1)'])));
        }),
    );
    expect(refused).toBe('worker-src');
  });

  it('is sent with a policy of its own, and every other file with the page’s header', async () => {
    const policyOf = async (path: string) =>
      (await fetch(`${origin}${path}`)).headers.get('content-security-policy');
    expect(await policyOf(file)).toBe(WORKER_POLICY);
    const assets = (await readdir(join(dir, 'assets'))).map((name) => `/assets/${name}`);
    const others = ['/', '//', '/displays', ...assets.filter((path) => path !== file)];
    expect(others.length).toBeGreaterThan(3);
    for (const path of others) expect(await policyOf(path), path).toBe("frame-ancestors 'none'");
  });

  it('checks a draft as the page does', async () => {
    await startWorker();
    const opened = openVersion(wayfindingVersion(1), 1, inventedMap());
    const uses = { apps: [], links: [] };
    for (const to of ['Help desk', '']) {
      const edits = [{ edit: 'name', ref: 'kiosk', to }] as const;
      const { version, versionsSeen, check } = opened;
      const job: DrawingJob = {
        base: { version, versionsSeen, document: check.checked.map },
        edits,
        uses,
      };
      const said = await page.evaluate(
        (sent) =>
          new Promise((resolve, reject) => {
            const { started } = window as unknown as { started: Worker };
            started.onmessage = ({ data }) => resolve(data);
            started.onerror = ({ message }) => reject(new Error(message));
            started.postMessage(sent);
          }),
        job as never,
      );
      expect(said).toEqual(findingsOf(checkDraft(opened, edits, uses)));
    }
  });

  it('fetches from nowhere, not from the portal either, and loads no script of another origin', async () => {
    const worker = await startWorker();
    reached = [];
    // As text: Vitest would rewrite the import() of a function.
    const refused = await worker.evaluate<{ directives: string[]; tries: string[] }>(`(async () => {
      const directives = [];
      self.addEventListener('securitypolicyviolation', (event) => {
        directives.push(event.effectiveDirective);
      });
      const tries = await Promise.allSettled([
        fetch('/api/session'),
        fetch('${elsewhereOrigin}/a'),
        import('${elsewhereOrigin}/x.js'),
      ]);
      return { directives: directives.sort(), tries: tries.map(({ status }) => status) };
    })()`);
    expect(refused.tries).toEqual(['rejected', 'rejected', 'rejected']);
    expect(refused.directives.map((one) => one.replace('-elem', ''))).toEqual([
      'connect-src',
      'connect-src',
      'script-src',
    ]);
    expect(reached).toEqual([]);
  });

  it('is the only kind there is: nothing in the build registers a service worker', async () => {
    const names = (await readdir(join(dir, 'assets'))).filter((name) => name.endsWith('.js'));
    for (const name of names) {
      expect(await readFile(join(dir, 'assets', name), 'utf8'), name).not.toContain(
        'serviceWorker',
      );
    }
  });
});

describe('the development server’s worker', () => {
  it('has the same policy, and is started by the portal’s own checker', async () => {
    const dev = await createDevServer({
      root: APP_DIR,
      configFile: join(APP_DIR, 'vite.config.ts'),
      logLevel: 'silent',
      cacheDir: join(dir, 'vite-cache'),
      server: { port: 0, strictPort: false, proxy: {}, ws: false },
    });
    try {
      await dev.listen();
      const at = originOf(dev.httpServer?.address() ?? null);
      page = await (await browser.newContext()).newPage();
      await page.route('**/blank', (route) =>
        route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }),
      );
      await page.goto(`${at}/blank`);
      const answers: (string | null | undefined)[] = [];
      page.on('response', (response) => {
        if (/\.worker\.ts/.test(response.url()) && response.request().method() === 'HEAD') {
          answers.push(response.headers()['content-security-policy']);
        }
      });
      const started = page.waitForEvent('worker', { timeout: 15_000 });
      // As text: Vitest would rewrite the import() of a function.
      const said = page.evaluate(`(async () => {
        const { draftChecker } = await import('/src/lib/wayfindingDrawing.ts');
        const { openVersion } = await import('/src/lib/wayfindingPlaces.ts');
        const opened = openVersion(${JSON.stringify(wayfindingVersion(1))}, 1, ${JSON.stringify(inventedMap())});
        const checker = draftChecker();
        return new Promise((tell) => checker.check({
          opened, edits: [{ edit: 'name', ref: 'kiosk', to: '' }], uses: { apps: [], links: [] }, tell,
        }));
      })()`);
      expect((await started).url()).toContain('wayfindingDrawing.worker');
      expect(await said).toMatchObject({ ok: false, refusals: [{ code: 'value_refused' }] });
      expect(answers).toEqual([WORKER_POLICY]);
    } finally {
      await dev.close();
    }
  }, 40_000);
});
