// Seam S6 of docs/wayfinding-kiosk-design.md 11.4: gestures against the built player, in Chromium
// with touch. The device build holds the input rules I1 to I6 on every screen from its first; the
// browser build while a map that takes touches is in the page. Every answer of the supervisor and
// of the API is this test's own (Playwright's route), so nothing listens and nothing leaves.
//
// The same gestures on a page without the rules do what the rules prevent: that is the first
// test, so a gesture Chromium ignored cannot pass for one the player closed.
//
// What it does not see: the image's own Chromium under its compositor, and a real panel; step 4.5
// tries those.
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STATE_ROUTES } from '@tinnox/player-state/state-routes';
import { contractRegistration } from '@tinnox/player-state/testing';
import { WEB_ROUTES } from '@tinnox/player-state/web-routes';
import {
  chromium,
  type Browser,
  type BrowserContext,
  type CDPSession,
  type Page,
} from 'playwright';
import { build } from 'vite';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  makeManifestV7,
  makeMap,
  makeWayfindingItem,
  type TestMap,
} from './core/maps.test-support.ts';

const APP_DIR = fileURLToPath(new URL('..', import.meta.url));
const ORIGIN = 'http://127.0.0.1:8750';
const API = 'https://api.example.test';
const PANEL = { width: 1080, height: 1920 };
const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
};

let dir = '';
let bundle = new Map<string, Buffer>();
let browser: Browser;
let context: BrowserContext | null = null;
let map: TestMap;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'player-gestures-'));
  vi.stubEnv('VITE_PLAYER_PLATFORM', 'device');
  vi.stubEnv('VITE_API_BASE_URL', API);
  await build({
    root: APP_DIR,
    configFile: join(APP_DIR, 'vite.config.ts'),
    mode: 'production',
    logLevel: 'silent',
    build: { outDir: dir, emptyOutDir: true },
  });
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    bundle.set(`/${relative(dir, path)}`, await readFile(path));
  }
  map = await makeMap();
  browser = await chromium.launch();
}, 60_000);

afterAll(async () => {
  await browser?.close();
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
  bundle = new Map();
});

afterEach(async () => {
  await context?.close();
  context = null;
});

/** What the page counted of its own events: how many, and how many it did not cancel. */
type Counts = Record<string, { seen: number; left: number }>;

interface Opened {
  readonly page: Page;
  readonly cdp: CDPSession;
  readonly state: () => Promise<{
    scale: number;
    zoom: number;
    history: number;
    href: string;
    selected: string;
    scrolled: number;
    counts: Counts;
  }>;
}

type Screen = 'plain' | 'unscripted' | 'starting' | 'pairing' | 'map';

async function open(screen: Screen): Promise<Opened> {
  context = await browser.newContext({ viewport: PANEL, screen: PANEL, hasTouch: true });
  const item = makeWayfindingItem(map.map, {
    touch: { idleSeconds: 60, panelDiagonalMm: 610, panelLowerEdgeMm: null },
  });
  const manifest = makeManifestV7([item], { canvas: PANEL, contentRect: null });
  const paired = screen === 'map';
  const answers: Readonly<Record<string, unknown>> = {
    [STATE_ROUTES.getRegistration.path]: { registration: paired ? contractRegistration() : null },
    [STATE_ROUTES.getActive.path]: {
      active: paired ? { manifest, activatedAt: '2026-12-22T02:00:00.000Z' } : null,
    },
    [STATE_ROUTES.getStaging.path]: { staging: null },
    [STATE_ROUTES.getErrors.path]: { errors: [] },
    [STATE_ROUTES.getPairing.path]: { pairing: null },
    [STATE_ROUTES.getClock.path]: { clock: null },
    [STATE_ROUTES.nextHeartbeatSeq.path]: { seq: 1 },
    [WEB_ROUTES.status.path]: {
      state: 'none',
      ticket: null,
      features: { 'web-window-1': false, 'web-frame-1': false, 'touch-1': true },
    },
  };
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (url.origin === API) {
      if (!url.pathname.endsWith('/player/pairing')) return route.abort();
      return route.fulfill({
        contentType: 'application/json',
        headers: {
          'access-control-allow-origin': ORIGIN,
          'access-control-allow-headers': '*',
          'access-control-allow-methods': '*',
        },
        body: JSON.stringify({
          pairingId: '0b1e0f8a-7c2d-4e5f-9a6b-1c2d3e4f5a61',
          code: 'WXYZ2345',
          pollingToken: 'q'.repeat(43),
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
          expiresInSeconds: 600,
          pollIntervalMs: 5_000,
        }),
      });
    }
    if (url.origin !== ORIGIN) return route.abort();
    if (url.pathname === '/before') return route.fulfill({ contentType: 'text/html', body: 'x' });
    if (url.pathname === '/plain') {
      const words = '<p style="font-size: 60px">ABCD 2345 </p>'.repeat(60);
      const head = '<meta name="viewport" content="width=device-width, initial-scale=1">';
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html><head>${head}</head><body>${words}</body></html>`,
      });
    }
    if (url.pathname.startsWith('/local/')) {
      // The first screen: the supervisor has not answered yet.
      if (screen === 'starting') return;
      const reads = route.request().method() !== 'PUT';
      if (reads && url.pathname in answers) return json(answers[url.pathname]);
      if (url.pathname.endsWith('/stores')) return json({ stores: [] });
      if (url.pathname.endsWith(map.map.sha256))
        return route.fulfill({
          contentType: 'application/json',
          headers: { 'content-length': String(map.map.bytes) },
          body: Buffer.from(map.data),
        });
      return json({});
    }
    const path = url.pathname === '/' ? '/index.html' : url.pathname;
    // Before the first script: it has not come yet.
    if (screen === 'unscripted' && path.endsWith('.js')) return;
    const file = bundle.get(path);
    return file === undefined
      ? route.fulfill({ status: 404 })
      : route.fulfill({ contentType: TYPES[extname(path)] ?? 'text/plain', body: file });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  await page.addInitScript(() => {
    const counts: Record<string, { seen: number; left: number }> = {};
    Object.assign(globalThis, { counts });
    for (const type of ['selectstart', 'contextmenu', 'dragstart', 'wheel', 'auxclick']) {
      counts[type] = { seen: 0, left: 0 };
      // Last of all listeners: after the page's own have had their say.
      addEventListener(type, (event) => {
        setTimeout(() => {
          counts[type]!.seen += 1;
          if (!event.defaultPrevented) counts[type]!.left += 1;
        });
      });
    }
  });
  // An entry to go back to: a swipe or a mouse's back button that worked would land on it.
  await page.goto(`${ORIGIN}/before`);
  await page.goto(`${ORIGIN}${screen === 'plain' ? '/plain' : '/'}`, {
    waitUntil: screen === 'unscripted' ? 'commit' : 'load',
  });
  if (screen === 'unscripted') await page.locator('#stage').waitFor({ state: 'attached' });
  if (screen === 'starting') await page.getByText('Starting').waitFor();
  if (screen === 'pairing') await page.getByTestId('pairing-code').waitFor();
  if (screen === 'map') await page.getByText('You are here').waitFor();
  const cdp = await context.newCDPSession(page);
  return {
    page,
    cdp,
    state: () =>
      page.evaluate(() => ({
        scale: visualViewport!.scale,
        zoom: devicePixelRatio,
        history: history.length,
        href: location.href,
        selected: getSelection()?.toString() ?? '',
        scrolled: scrollY + scrollX,
        counts: (globalThis as unknown as { counts: Counts }).counts,
      })),
  };
}

const CENTRE = { x: 540, y: 900 };

type Point = readonly [x: number, y: number];

/**
 * Fingers that go down together, move and come up, each from one point to another. As touch
 * points: Chromium on Linux does nothing for `Input.synthesizePinchGesture`.
 */
async function fingers(
  { page, cdp }: Pick<Opened, 'page' | 'cdp'>,
  ...paths: readonly (readonly [from: Point, to: Point])[]
): Promise<void> {
  const steps = 12;
  for (let step = 0; step <= steps; step += 1) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: step === 0 ? 'touchStart' : 'touchMove',
      touchPoints: paths.map(([from, to], id) => ({
        x: from[0] + ((to[0] - from[0]) * step) / steps,
        y: from[1] + ((to[1] - from[1]) * step) / steps,
        id,
      })),
    });
    await page.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(100);
}

const pinch = (at: Pick<Opened, 'page' | 'cdp'>): Promise<void> =>
  fingers(
    at,
    [
      [540, 800],
      [540, 500],
    ],
    [
      [540, 1000],
      [540, 1300],
    ],
  );

/** Every gesture of S6, one after the other. */
async function gestures({ page, cdp }: Opened): Promise<void> {
  // A finger in from each edge.
  await fingers({ page, cdp }, [
    [2, 900],
    [702, 900],
  ]);
  await fingers({ page, cdp }, [
    [1078, 900],
    [378, 900],
  ]);
  await fingers({ page, cdp }, [
    [540, 2],
    [540, 902],
  ]);
  await fingers({ page, cdp }, [
    [540, 1918],
    [540, 1018],
  ]);
  // A long press.
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [CENTRE] });
  await page.waitForTimeout(900);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  // A mouse: a drag over the text, its other buttons, and the wheel with Ctrl.
  await page.mouse.move(100, 100);
  await page.mouse.down();
  await page.mouse.move(900, 1500, { steps: 4 });
  await page.mouse.up();
  await page.mouse.click(CENTRE.x, CENTRE.y, { button: 'right' });
  await page.mouse.click(CENTRE.x, CENTRE.y, { button: 'middle' });
  await page.mouse.wheel(0, 300);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -300);
  await page.keyboard.up('Control');
  // A pinch, last: where it works, every place on the page is another one after it.
  await pinch({ page, cdp });
}

describe('the escape fixture (section 9 of the note, lines 19, 20 and 39)', () => {
  it('is one small file with one of each of the eight things, each of which does something', async () => {
    const file = join(APP_DIR, '../../tests/fixtures/web-pages/pages/escape.html');
    const html = await readFile(file, 'utf8');
    expect(html.length).toBeLessThan(64 * 1024);
    context = await browser.newContext({ viewport: PANEL, hasTouch: true });
    const page = await context.newPage();
    const seen: string[] = [];
    context.on('page', (opened) => {
      seen.push('page');
      void opened.close();
    });
    page.on('dialog', (dialog) => {
      seen.push('dialog');
      void dialog.dismiss();
    });
    page.on('download', () => seen.push('download'));
    page.on('filechooser', () => seen.push('file'));
    page.on('request', (request) => {
      if (!/^(about|data):/.test(request.url())) seen.push(request.url());
    });
    await page.setContent(html);
    await page.evaluate(() => {
      globalThis.print = () => document.body.setAttribute('data-printed', '');
    });
    const things = page.locator('[data-thing]');
    expect(await things.count()).toBe(8);
    for (let at = 0; at < 8; at += 1) {
      await things.nth(at).tap();
      await page.waitForTimeout(100);
    }
    expect(seen.sort()).toEqual(['dialog', 'download', 'file', 'page', 'page']);
    expect(await page.locator('body').getAttribute('data-printed')).toBe('');
    await page.getByText('permission: refused').waitFor();
  }, 15_000);
});

describe('gestures', () => {
  it('do what they do on a page without the rules', async () => {
    const at = await open('plain');
    // By finger alone, before the wheel has its turn.
    await fingers(at, [
      [540, 1500],
      [540, 700],
    ]);
    expect((await at.state()).scrolled).toBeGreaterThan(0);
    await gestures(at);
    const after = await at.state();
    expect(after.scale).toBeGreaterThan(1.5);
    expect(after.scrolled).toBeGreaterThan(0);
    expect(after.counts['selectstart']?.left).toBeGreaterThan(0);
    expect(after.counts['contextmenu']?.left).toBeGreaterThan(0);
    expect(after.counts['wheel']?.left).toBeGreaterThan(0);
  }, 15_000);

  it.each(['starting', 'pairing', 'map'] as const)(
    '[B29.3] change nothing on the device’s %s screen',
    async (screen) => {
      const at = await open(screen);
      const before = await at.state();
      await gestures(at);
      const after = await at.state();
      expect({ ...after, counts: null }).toEqual({ ...before, counts: null });
      expect(after).toMatchObject({ scale: 1, selected: '', scrolled: 0, href: `${ORIGIN}/` });
      // The menu, the wheel and the other buttons were tried, and each was cancelled.
      for (const type of ['contextmenu', 'wheel', 'auxclick'])
        expect(after.counts[type]?.seen, type).toBeGreaterThan(0);
      for (const [type, { left }] of Object.entries(after.counts)) expect(left, type).toBe(0);
    },
    15_000,
  );

  it('[B29.3] a pinch before the device’s first script changes nothing', async () => {
    const at = await open('unscripted');
    await pinch(at);
    expect((await at.state()).scale).toBe(1);
  }, 15_000);

  it('leave the kiosk to a finger: a touch opens the search, and a place its route', async () => {
    const { page } = await open('map');
    await page.getByText('Touch to find your way').waitFor();
    await page.touchscreen.tap(CENTRE.x, CENTRE.y);
    for (const name of [/^C$/, /Yard café/, /^Done$/]) {
      const button = page.getByRole('button', { name });
      await button.waitFor();
      if (String(name).includes('Done')) await page.getByText('Avoid steps').waitFor();
      // At most one action in 100 ms (I8).
      await page.waitForTimeout(150);
      await button.tap();
    }
    await page.getByText('Touch to find your way').waitFor();
  }, 15_000);
});
