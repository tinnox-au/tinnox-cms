/**
 * The touch kiosk, from the portal to a visitor's phone (CMS-118, step 4.7 of
 * docs/wayfinding-plan.md; seam S8 of docs/wayfinding-kiosk-design.md, section 11.4). The browser
 * player stands in for the device, with touch emulated; the escapes of a real panel are step 4.5's.
 *
 * 1. An Editor switches touch on in a Wayfinding app and pushes. The screen shows the map at rest
 *    with its invitation.
 * 2. A visitor touches the map, types a room code without its dot, picks the place and avoids
 *    steps. The code on the glass, read from the screen's pixels, is the code of exactly the
 *    expected address, and that address opens the same route on an emulated phone. "Done" clears.
 * 3. A visitor walks away. The screen asks, and clears by itself.
 * 4. An Editor closes the lift under a visitor's route. Without a push the screen says that it may
 *    not know while it has no network, and leads round the lift when it is back (CMS-168).
 * 5. What they did is nowhere: in no request of the player, in no row of the database, not on the
 *    screen's page in the portal.
 *
 * The map is the INVENTED shopping centre (apps/wayfinding-web/dev-map-v2).
 */
import { wayfindingConfirms } from '../support/wayfinding-confirms.ts';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  devices,
  expect,
  test,
  type BrowserContext,
  type Locator,
  type Page,
} from '@playwright/test';
import { qrPath } from '@tinnox/app-render';
import { decodePng } from '../support/png.ts';
import { operatorSession, type OperatorSession } from './support/contexts.ts';
import { rowsHolding } from './support/database.ts';
import { storedTotals } from './support/playback.ts';
import { expectPhase, openPlayer, pairingCode, readRecord } from './support/player.ts';
import {
  cspViolations,
  openScreenPage,
  pushFromHeader,
  watchCspViolations,
} from './support/portal.ts';
import { API_URL, MAP_URL, PORTAL_URL } from './support/stack.ts';
import { FIRST_ORG_ID } from './support/web-fixtures.ts';

test.describe.configure({ mode: 'serial' });

const SHOPPING_CENTRE = JSON.parse(
  readFileSync(
    new URL('../../apps/wayfinding-web/dev-map-v2/shopping-centre.json', import.meta.url),
    'utf8',
  ),
) as unknown;
const runId = randomUUID().slice(0, 8);
const APP_NAME = `ZZ kiosk map ${runId}`;
/** A 32 inch panel, upright. */
const PANEL = { width: 1080, height: 1920 };
const KIOSK_PLACE = { ref: 'info-g', name: 'Information Desk' };
const DESTINATION = { ref: 'shop-l2-n01', name: 'Ironwood Fitness' };
/** Its room code, L2.N01, as a keyboard with no dot types it: text no map and no id holds. */
const TYPED = 'L2N01';
const WHAT_A_VISITOR_DID = [TYPED, DESTINATION.ref, DESTINATION.name];

let editor: OperatorSession;
let admin: OperatorSession;
let playerContext: BrowserContext;
let phone: BrowserContext;
let player: Page;
let displayId = '';
let mapId = '';
let versionId = '';
/** The link's own address, which the push wrote for the screen. */
let linkAddress = '';
/** Every request of the player, its workers' too: its method, its address, its headers and its body. */
const requests: { method: string; url: string; headers: string; body: string }[] = [];
/** Percent signs read as text, a stray one left as it is. */
const plain = (text: string): string =>
  text.replace(/(?:%[0-9a-f]{2})+/gi, (bytes) =>
    Buffer.from(bytes.replaceAll('%', ''), 'hex').toString(),
  );
let rowsBefore: Record<string, number> = {};

async function created(api: OperatorSession['api'], path: string, body: unknown): Promise<string> {
  const response = await api.post(path, body);
  expect(response.status(), await response.text()).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

test.beforeAll(async ({ browser }) => {
  editor = await operatorSession(browser, 'editor');
  admin = await operatorSession(browser, 'admin');
  await watchCspViolations(editor.page);

  mapId = await created(admin.api, '/api/wayfinding/maps', {
    name: `ZZ kiosk centre ${runId}`,
    publicTitle: `Centre ${runId}`,
    siteId: null,
  });
  versionId = await created(admin.api, `/api/wayfinding/maps/${mapId}/versions`, SHOPPING_CENTRE);
  const published = await admin.api.post(`/api/wayfinding/maps/${mapId}/publish`, {
    versionId,
    replacesVersionId: null,
    confirmation: 'public_and_safe_1',
    confirms: wayfindingConfirms(SHOPPING_CENTRE),
  });
  expect(published.status(), await published.text()).toBe(200);
  // The link starts at the gate: the route's code must name the kiosk's own place instead.
  const linkId = await created(admin.api, `/api/wayfinding/maps/${mapId}/links`, {
    label: APP_NAME,
    startRef: 'gate',
  });
  const appId = await created(editor.api, '/api/wayfinding/apps', {
    name: APP_NAME,
    mapId,
    hereRef: KIOSK_PLACE.ref,
    facingDegrees: 0,
    categories: [],
    linkId,
  });
  const { id: playlistId } = await editor.api.createPlaylist(APP_NAME);
  await editor.api.savePlaylist(playlistId, APP_NAME, [{ appId, durationMs: 60_000 }]);
  displayId = (await editor.api.createDisplay({ name: APP_NAME, canvas: PANEL })).id;
  const assigned = await editor.api.patch(`/api/displays/${displayId}`, {
    assignedPlaylistId: playlistId,
  });
  expect(assigned.status(), await assigned.text()).toBe(200);

  playerContext = await browser.newContext({ viewport: PANEL, screen: PANEL, hasTouch: true });
  player = await playerContext.newPage();
  await watchCspViolations(player);
  playerContext.on('request', (request) => {
    requests.push({
      method: request.method(),
      url: request.url(),
      headers: JSON.stringify(request.headers()),
      body: request.postData() ?? '',
    });
  });
  phone = await browser.newContext({ ...devices['Pixel 7'] });
  await openPlayer(player);
  expect((await editor.api.claim(displayId, await pairingCode(player))).status()).toBe(200);
  await expectPhase(player, 'idle');
});

test.afterAll(async () => {
  await playerContext?.close();
  await phone?.close();
  await editor?.context.close();
  await admin?.context.close();
});

const layer = (): Locator => player.getByTestId('active-layer');
const button = (name: string | RegExp): Locator =>
  layer().getByRole('button', typeof name === 'string' ? { name, exact: true } : { name });
/** Every control of a session is in this block; at rest it is not in the page. */
const controls = (): Locator => layer().locator('[data-kiosk="controls"]');

/** The dark modules of the code on the glass, read from its pixels, as `qrPath` writes them. */
async function codeOnScreen(): Promise<string> {
  // The map at rest stays in the page, hidden, during a visitor's turn: only what is seen counts.
  const code = layer().locator('[data-wayfinding="code"]').filter({ visible: true });
  await expect(code).toHaveCount(1);
  const box = await code.boundingBox();
  const wide = Number((await code.getAttribute('viewBox'))?.split(' ')[2]);
  if (box === null) throw new Error('the code is not on the screen');
  const png = decodePng(await player.screenshot({ scale: 'css' }));
  const at = (start: number, module: number): number =>
    Math.floor(start + ((module + 4 + 0.5) * box.width) / wide);
  let d = '';
  for (let y = 0; y < wide - 8; y += 1) {
    for (let x = 0; x < wide - 8; x += 1) {
      if (png.pixel(at(box.x, x), at(box.y, y))[0] < 128) d += `M${String(x)} ${String(y)}h1v1h-1z`;
    }
  }
  return d;
}

/** One touch at a person's pace: the kiosk drops more than ten a second, and two routes (I8). */
async function touch(target: Locator): Promise<void> {
  await target.tap();
  await player.waitForTimeout(600);
}

async function findTheWay(): Promise<void> {
  await touch(layer());
  await expect(controls()).toBeVisible();
  for (const key of TYPED) await touch(button(key));
  await expect(layer().locator('[data-kiosk="typed"]')).toContainText(TYPED);
  await touch(button(new RegExp(DESTINATION.name)));
  await expect(layer().locator('[data-kiosk="to"]')).toHaveText(DESTINATION.name);
}

/** The map at rest, with nothing of a visitor in the page. */
async function expectRest(): Promise<void> {
  await expect(controls()).toHaveCount(0);
  await expect(layer()).toContainText('Touch to find your way');
  expect(await player.content()).not.toContain(TYPED);
  expect(await codeOnScreen()).toBe(qrPath(linkAddress).d);
}

test('an Editor switches touch on and pushes, and the screen invites a visitor', async () => {
  const { page } = editor;
  await page.goto(`${PORTAL_URL}/apps/wayfinding`);
  await page.getByRole('button', { name: `Actions for ${APP_NAME}` }).click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  const dialog = page.getByTestId('wayfinding-app-edit-dialog');
  await dialog.getByTestId('wayfinding-app-touch').check();
  await dialog.getByTestId('wayfinding-app-panel').fill('32');
  await dialog.getByTestId('wayfinding-app-idle').fill('30');
  await dialog.getByTestId('wayfinding-app-edit-submit').click();
  await expect(dialog).toBeHidden();
  expect(await pushFromHeader(page, [displayId])).toMatch(/Pushed to 1 screen/);

  await expect(layer()).toContainText('Touch to find your way', { timeout: 90_000 });
  await expect(layer()).toContainText('You are here');
  const active = await readRecord<{ manifest: { assets: { code: string; touch: object }[] } }>(
    player,
    'activeVersion',
  );
  const [item] = active?.manifest.assets ?? [];
  expect(item?.touch).toEqual({ idleSeconds: 30, panelDiagonalMm: 813, panelLowerEdgeMm: null });
  linkAddress = item?.code ?? '';
  expect(linkAddress).toMatch(new RegExp(`^${MAP_URL}/#t=[A-Za-z0-9_-]{43}$`));
  await expectRest();
  expect(await cspViolations(page)).toEqual([]);
  rowsBefore = await rowsHolding(WHAT_A_VISITOR_DID);
});

test('a visitor finds a place, and the code opens the same route on a phone; Done clears it', async () => {
  await findTheWay();
  const walking = `${linkAddress}&from=${KIOSK_PLACE.ref}&to=${DESTINATION.ref}`;
  expect(await codeOnScreen()).toBe(qrPath(walking).d);
  await touch(button('Avoid steps: off'));
  await expect(button('Avoid steps: on')).toBeVisible();
  const address = `${walking}&step-free=1`;
  expect(await codeOnScreen()).toBe(qrPath(address).d);

  const visitor = await phone.newPage();
  await watchCspViolations(visitor);
  const asked: string[] = [];
  const sent: (string | null)[] = [];
  visitor.on('request', (request) => {
    asked.push(
      plain(
        `${request.url().split('#')[0] ?? ''} ${JSON.stringify(request.headers())} ${request.postData() ?? ''}`,
      ),
    );
    if (request.method() === 'POST') sent.push(request.postData());
  });
  await visitor.goto(address);
  await expect(visitor.locator('#start-name')).toHaveText(KIOSK_PLACE.name);
  await expect(visitor.locator('#destination-name')).toHaveText(DESTINATION.name);
  await expect(visitor.locator('#summary-detail')).toContainText('no steps');
  // The phone tells the server which link it opened, and nothing of the route.
  expect(sent).toEqual([JSON.stringify({ token: linkAddress.split('#t=')[1] })]);
  for (const ref of [KIOSK_PLACE.ref, DESTINATION.ref])
    expect(asked.filter((request) => request.includes(ref))).toEqual([]);
  expect(await cspViolations(visitor)).toEqual([]);
  await visitor.close();

  await touch(button('Done'));
  await expectRest();
});

test('a visitor walks away: the screen asks, and clears by itself', async () => {
  await findTheWay();
  const left = Date.now();
  await expect(layer()).toContainText('Are you still there?', { timeout: 40_000 });
  expect(Date.now() - left).toBeGreaterThan(25_000);
  await expect(controls()).toHaveCount(0, { timeout: 30_000 });
  expect(Date.now() - left).toBeGreaterThan(45_000);
  await expectRest();
});

test('a lift is closed under a visitor’s route: the screen says so and leads round it, without a push', async () => {
  const SOME = 'Some paths are closed for now. Follow the signs.';
  const UNSURE = 'This screen may not know which paths are closed. Follow the signs.';
  await expect(layer()).not.toContainText('closed');
  await findTheWay();
  // Without steps the way goes up by Lift A.
  await touch(button('Avoid steps: off'));
  await expect(layer()).not.toContainText('closed');

  const closureId = await created(editor.api, `/api/wayfinding/maps/${mapId}/closures`, {
    versionId,
    pathRefs: [],
    connectorRefs: ['lift-a'],
    reason: 'lift_out_of_service',
    startsAt: null,
    endsAt: new Date(Date.now() + 3_600_000).toISOString(),
    confirmsCutOff: false,
  });
  // The network goes and comes back, which makes the screen ask at once and not within a minute.
  await playerContext.setOffline(true);
  await expect(layer()).toContainText(UNSURE);
  await playerContext.setOffline(false);
  await expect(layer()).toContainText('This route has changed. A path on it was closed.', {
    timeout: 15_000,
  });
  await expect(layer()).toContainText(SOME);
  await expect(button('Avoid steps: on')).toBeVisible();
  await touch(button('Done'));
  await expectRest();
  await expect(layer()).toContainText(SOME);

  const ended = await editor.api.post(`/api/wayfinding/closures/${closureId}/clear`, {});
  expect(ended.status(), await ended.text()).toBe(200);
  await playerContext.setOffline(true);
  await expect(layer()).toContainText(UNSURE);
  await playerContext.setOffline(false);
  await expect(layer()).not.toContainText('closed', { timeout: 15_000 });
});

test('what a visitor did is in no request, no row of the database and nowhere in the portal', async () => {
  // The page's last play records, sent as if it left: Playwright does not report the request of a
  // page that really goes (21-playback-report-journey.spec.ts), and its body is read below.
  await player.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
  await expect
    .poll(async () => (await storedTotals(FIRST_ORG_ID, displayId)).records, { timeout: 30_000 })
    .toBeGreaterThan(0);

  const toApi = requests.filter(({ url }) => url.startsWith(API_URL));
  const kinds = new Set(toApi.map(({ url }) => new URL(url).pathname));
  expect([...kinds]).toEqual(
    expect.arrayContaining(['/player/heartbeat', '/player/plays', '/player/closures']),
  );
  for (const { method, url, headers, body } of requests) {
    const said = plain(`${method} ${url} ${headers} ${body}`).toLowerCase();
    for (const word of WHAT_A_VISITOR_DID) expect(said).not.toContain(word.toLowerCase());
  }
  // The place is in the map itself, before a visitor and after; the typed letters are nowhere.
  expect(rowsBefore[TYPED]).toBe(0);
  expect(rowsBefore[DESTINATION.ref]).toBeGreaterThan(0);
  expect(await rowsHolding(WHAT_A_VISITOR_DID)).toEqual(rowsBefore);

  const { page } = editor;
  await openScreenPage(page, displayId);
  const portal = `${await page.content()} ${await (await editor.api.get(`/api/displays/${displayId}/status`)).text()}`;
  for (const word of WHAT_A_VISITOR_DID) expect(portal).not.toContain(word);
  expect(await cspViolations(page)).toEqual([]);
});
