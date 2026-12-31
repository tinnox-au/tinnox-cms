// A kiosk page that starts again with no connection still leads round what was closed (CMS-168,
// step 6; docs/wayfinding-kiosk-closures-design.md 5.1): the built device page in Chromium with
// touch, served by a real supervisor process, which keeps the page's state, its map and the last
// answer about closures. Only the API is this test's own, and what the image says of touch.
//
// What it does not see: the device's own browser and clock, and its restart at night (step 7).
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROUTES } from '@tinnox/contracts';
import { contractRegistration } from '@tinnox/player-state/testing';
import { WEB_ROUTES } from '@tinnox/player-state/web-routes';
import { chromium, type Browser, type Page } from 'playwright';
import { build } from 'vite';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import {
  makeManifestV7,
  makeMap,
  makeWayfindingItem,
  twoWaysMapDocument,
} from './core/maps.test-support.ts';
import { DeviceAssetStore } from './platform/device-asset-store.ts';
import { deviceClosures } from './platform/device-closures.ts';
import { DeviceStateStore } from './platform/device-state-store.ts';
import { LocalTransport } from './platform/local-transport.ts';
import {
  makeSupervisorHome,
  type SupervisorHome,
  type SupervisorProcess,
} from './platform/supervisor-process.test-support.ts';

const APP_DIR = fileURLToPath(new URL('..', import.meta.url));
const API = 'https://api.example.test';
const PANEL = { width: 1080, height: 1920 };
const REGISTRATION = contractRegistration();
const SOME = 'Some paths are closed for now. Follow the signs.';
/** The way to the café, and the way there round what is closed. */
const [STRAIGHT, ROUND] = [/· 30\sm\b/, /· 120\sm\b/];
const UNSURE = 'This screen may not know which paths are closed. Follow the signs.';
const SOON = { timeout: 10_000 };

let home: SupervisorHome;
let supervisor: SupervisorProcess;
let browser: Browser;

beforeAll(async () => {
  const dir = await mkdtemp(join(tmpdir(), 'player-closures-'));
  vi.stubEnv('VITE_PLAYER_PLATFORM', 'device');
  vi.stubEnv('VITE_API_BASE_URL', API);
  await build({
    root: APP_DIR,
    configFile: join(APP_DIR, 'vite.config.ts'),
    mode: 'production',
    logLevel: 'silent',
    build: { outDir: dir, emptyOutDir: true },
  });
  const bundle: Record<string, Buffer> = {};
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    bundle[relative(dir, path)] = await readFile(path);
  }
  await rm(dir, { recursive: true, force: true });
  home = await makeSupervisorHome(bundle);
  supervisor = await home.start();
  browser = await chromium.launch();
}, 60_000);

afterAll(async () => {
  await browser?.close();
  await supervisor?.stop();
  await home?.remove();
  vi.unstubAllEnvs();
});

/** A visitor's way to the café, `far` as the screen says; and all the screen says then. */
async function route(page: Page, far: RegExp): Promise<string> {
  await page.getByText('Touch to find your way').waitFor();
  await page.touchscreen.tap(PANEL.width / 2, PANEL.height / 2);
  for (const name of [/^C$/, /Yard café/]) {
    const button = page.getByRole('button', { name });
    await button.waitFor();
    // At most one action in 100 ms, and none in the half second after a closure came.
    await page.waitForTimeout(700);
    await button.tap();
  }
  await page.getByText('Avoid steps').waitFor();
  const said = () => page.locator('#stage').innerText();
  await expect.poll(said, SOON).toMatch(far);
  return said();
}

it('[B28.8] leads round what was closed after a restart of the page, and says that it may not know', async () => {
  const map = await makeMap(twoWaysMapDocument());
  const { assetId } = map.map;
  const item = makeWayfindingItem(map.map, {
    touch: { idleSeconds: 60, panelDiagonalMm: 610, panelLowerEdgeMm: null },
  });
  const transport = () => new LocalTransport(supervisor.origin);
  const state = () => new DeviceStateStore(transport());
  const { registrationId, orgId } = REGISTRATION;
  await state().replaceRegistration(REGISTRATION);
  await new DeviceAssetStore(transport(), orgId, registrationId).put(
    map.map.sha256,
    'application/json',
    new Blob([map.data]),
  );
  const manifest = makeManifestV7([item], {
    canvas: PANEL,
    contentRect: null,
    displayId: REGISTRATION.display.id,
  });
  const at = '2026-12-22T02:00:00.000Z';
  expect(await state().activate(registrationId, manifest, at)).toBe(true);

  const api = { closures: 'closed' as 'closed' | 'down' | 'revoked', asked: 0 };
  /** What the page sends to the server: its heartbeats, with its errors, and its reports. */
  const sent: string[] = [];
  const context = await browser.newContext({ viewport: PANEL, screen: PANEL, hasTouch: true });
  await context.route('**/*', async (to) => {
    const { origin, pathname } = new URL(to.request().url());
    if (pathname === WEB_ROUTES.status.path) {
      const features = { 'web-window-1': false, 'web-frame-1': false, 'touch-1': true };
      return to.fulfill({ json: { state: 'none', ticket: null, features } });
    }
    if (origin === supervisor.origin) return to.continue();
    const headers = {
      'access-control-allow-origin': supervisor.origin,
      'access-control-allow-headers': '*, authorization',
      'access-control-allow-methods': '*',
    };
    if (origin === API) sent.push(to.request().postData() ?? '');
    if (origin !== API || api.closures === 'down') return to.abort();
    if (to.request().method() === 'OPTIONS') return to.fulfill({ status: 204, headers });
    if (!pathname.endsWith(ROUTES.playerClosures)) return to.abort();
    api.asked += 1;
    if (api.closures === 'revoked') return to.fulfill({ status: 401, headers, json: {} });
    const maps = [{ assetId, kept: true, paths: ['short'], connectors: [] }];
    return to.fulfill({ headers, json: { maps } });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const kept = () => deviceClosures(transport(), registrationId).read();
  /** Nothing of the answer is in the journal, the state's files, or what goes to the server. */
  const leftNowhere = async (): Promise<void> => {
    const dir = join(home.dataDir, 'state');
    const files = await Promise.all(
      (await readdir(dir)).map((name) => readFile(join(dir, name), 'utf8')),
    );
    expect(files.join()).toContain(registrationId);
    expect(sent.join()).toContain('"errors"');
    for (const place of [supervisor.journal(), ...files, ...sent]) {
      expect(place).not.toContain('short');
    }
  };

  await page.goto(supervisor.origin);
  await page.getByText(SOME).waitFor();
  await route(page, ROUND);
  await expect.poll(kept, SOON).toMatchObject({ maps: [{ assetId, paths: ['short'] }] });
  const first = (await kept())!.ageMs;

  // The connection goes, then the page: twice, as after two nights.
  api.closures = 'down';
  for (const _night of [1, 2]) {
    await page.reload();
    await page.getByText(UNSURE).waitFor();
    const drawn = await route(page, ROUND);
    expect(drawn).toContain(UNSURE);
    expect(drawn).not.toContain(SOME);
  }
  expect((await kept())!.ageMs).toBeGreaterThan(first + 2_000);

  // The supervisor itself starts again: nothing is known, and the screen says no more than that.
  await leftNowhere();
  const { port } = supervisor;
  await supervisor.stop();
  supervisor = await home.start(port);
  await page.reload();
  await page.getByText(UNSURE).waitFor();
  expect(await route(page, STRAIGHT)).toContain(UNSURE);

  // The connection is back; then the screen is revoked, and what it knew goes with it.
  api.closures = 'closed';
  await page.reload();
  await page.getByText(SOME).waitFor();
  await expect.poll(kept, SOON).not.toBeNull();
  api.closures = 'revoked';
  await page.reload();
  await expect.poll(async () => (await state().getRegistration())?.revokedAt, SOON).toBeTruthy();
  expect(await kept()).toBeNull();
  await leftNowhere();
  await context.close();
}, 120_000);
