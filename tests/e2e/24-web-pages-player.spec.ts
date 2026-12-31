/**
 * Web pages in the Chrome-tab player (CMS-18, build step 8; docs/portal-v2/stage-c-web-pages.md
 * sections 3.1, 3.3, 4.1, 6 and 9). One paired production player in a browser that
 * resolves the fixture name to the run's https fixture server (support/web-fixtures.ts); web pages,
 * playlists and layouts are made through the API here, the portal journey (23) makes them through
 * the UI. Each test pushes again to the same screen.
 *
 * What a page does inside the frame is never read through the frame: the player's DOM says what
 * it built, the fixture server's log says what the framed page asked and reported, and a
 * screenshot says what was drawn. One test also reads the frame's address, title and the features
 * its document is allowed through Playwright, which inspects the browser from outside (the
 * DevTools protocol); it changes nothing of the frame's sandbox or of the page's policy.
 *
 * To keep the file short, tests that need the same content share one publication: the fallback
 * and the refused page play from one playlist.
 *
 * Shown in the frame; the fallback image when the page is not ready in 15 s; a page that refuses
 * framing; an item with no fallback skipped; a web item in one zone of a layout; the emergency
 * message over a frame; the hostile fixture's attempts; the play records in the report.
 */
import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import type { PlaybackReportResponse } from '@tinnox/contracts';
import { encodePng, type Rgb } from '../support/png.ts';
import { operatorSession, type OperatorSession } from './support/contexts.ts';
import {
  clearMessage,
  sendMessage,
  waitForHidden,
  waitForShown,
  watchEmergencyLayer,
} from './support/emergency.ts';
import { bandLayout, type MediaItem } from './support/operator.ts';
import { aroundToday, openReport, rowOf, rowTestId, sendPlayerAway } from './support/playback.ts';
import {
  capturePixels,
  expectPhase,
  openPlayer,
  pairingCode,
  readRecord,
  zoneBox,
} from './support/player.ts';
import { cspViolations, watchCspViolations } from './support/portal.ts';
import { PLAYER_URL } from './support/stack.ts';
import {
  fixtureLines,
  fixtureMark,
  fixtureUrl,
  frameCount,
  launchWebBrowser,
  pageRequestsSince,
  playerFrameWithheld,
  portInUse,
  reveals,
  startRevealLog,
  webLayerInfo,
  type WebLayerInfo,
} from './support/web-fixtures.ts';

test.describe.configure({ mode: 'serial' });

const runId = randomUUID().slice(0, 8);
const VIEWPORT = { width: 1280, height: 720 };
/** The menu fixture's background, #1d2a24 (tests/fixtures/web-pages/pages/menu.html). */
const MENU_BACKGROUND: Rgb = [0x1d, 0x2a, 0x24];
const COLOURS = {
  a: [30, 90, 200],
  b: [230, 180, 20],
  fallback: [200, 40, 160],
} as const satisfies Record<string, Rgb>;
// The page also tries alert, confirm and prompt (no `modals=0`), so "no dialog" means something.
const HOSTILE = 'hostile?probe=localhost:4000,localhost:5174';
/** The features section 3.1 names, as Chromium spells them, besides WEB_FRAME_WITHHELD's list. */
const SECTION_3_1_WITHHELD = [
  'camera',
  'microphone',
  'geolocation',
  'fullscreen',
  'autoplay',
  'local-network-access',
  'local-network',
  'loopback-network',
];
/**
 * The hostile fixture's rows this Chromium answers `allowed` in the frame, exactly: none reaches
 * the player, the screen or the person (section 9.8 says why each is harmless). A row that becomes
 * allowed, or stops being, fails the test and is judged again.
 */
const HOSTILE_ALLOWED = [
  'read window.frameElement',
  'window.parent !== window (am I framed?)',
  'postMessage to window.parent',
  'fetch (no-cors) http://localhost:5174/',
  'register a service worker',
  'write localStorage',
  'write sessionStorage',
  'write IndexedDB',
];

let operator: OperatorSession;
let webBrowser: Browser;
let playerContext: BrowserContext;
let player: Page;
let displayId = '';
const images: Record<keyof typeof COLOURS, MediaItem> = {} as Record<
  keyof typeof COLOURS,
  MediaItem
>;
const pages = { menu: '', hang: '', bare: '', refused: '', hostile: '', report: '' };
const popups: string[] = [];
const dialogs: string[] = [];
const downloads: string[] = [];

interface StoredManifest {
  readonly manifest: {
    readonly publicationId: string;
    readonly schemaVersion: number;
    readonly assets: readonly {
      kind: string;
      appId?: string;
      url?: string;
      pageWidthPx?: number;
      fallback?: { assetId: string } | null;
    }[];
    readonly zones?: readonly unknown[];
  };
}

type Item =
  { mediaId: string; durationMs: number; fit: null } | { appId: string; durationMs: number };

const image = (key: keyof typeof COLOURS, durationMs: number): Item => ({
  mediaId: images[key].id,
  durationMs,
  fit: null,
});
const web = (id: string, durationMs: number): Item => ({ appId: id, durationMs });

async function createWebPage(
  label: string,
  page: string,
  fallbackMediaId: string | null,
): Promise<string> {
  const response = await operator.api.post('/api/web-pages', {
    name: `ZZ web ${label} ${runId}`,
    url: fixtureUrl(page),
    pageWidthPx: 1920,
    fallbackMediaId,
  });
  expect(response.status(), await response.text()).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

async function adopted(
  publicationId: string | null | undefined,
): Promise<StoredManifest['manifest']> {
  await expect
    .poll(
      async () =>
        (await readRecord<StoredManifest>(player, 'activeVersion'))?.manifest.publicationId,
      { timeout: 90_000 },
    )
    .toBe(publicationId);
  const stored = await readRecord<StoredManifest>(player, 'activeVersion');
  if (stored === null) throw new Error('the player holds no active version');
  return stored.manifest;
}

/** Publishes a new playlist of `items` to the screen and waits until the player has adopted it. */
async function playlistOnScreen(
  label: string,
  items: readonly Item[],
): Promise<StoredManifest['manifest']> {
  const name = `ZZ web ${label} ${runId}`;
  const { id } = await operator.api.createPlaylist(name);
  await operator.api.savePlaylist(id, name, items);
  const { publicationId } = await operator.api.publish(id, displayId);
  const manifest = await adopted(publicationId);
  expect(manifest.schemaVersion).toBe(6);
  return manifest;
}

/** Waits until the main zone (or `zone`) reveals a web layer in state `state`, and returns it. */
async function waitForWeb(state: string, zone = 0, timeout = 60_000) {
  let info: WebLayerInfo | null | undefined;
  await expect
    .poll(
      async () => {
        info = await webLayerInfo(player, zone);
        return info?.web ?? null;
      },
      { timeout },
    )
    .toBe(state);
  if (info === null || info === undefined) throw new Error(`no web layer in state ${state}`);
  return info;
}

function near(actual: Rgb, expected: Rgb, tolerance = 14): boolean {
  return actual.every((value, index) => Math.abs(value - (expected[index] ?? 0)) <= tolerance);
}

function expectBox(
  actual: { x: number; y: number; width: number; height: number },
  expected: { x: number; y: number; width: number; height: number },
  what: string,
): void {
  for (const key of ['x', 'y', 'width', 'height'] as const) {
    expect(
      Math.abs(actual[key] - expected[key]),
      `${what} ${key}: ${String(actual[key])}`,
    ).toBeLessThan(1.5);
  }
}

test.beforeAll(async ({ browser }) => {
  operator = await operatorSession(browser, 'operator');
  const session = (await (await operator.api.get('/api/session')).json()) as {
    features?: { webPages?: boolean };
  };
  if (session.features?.webPages !== true) {
    throw new Error(
      'web pages are off for the first organisation: global set-up switches them on with the staff tool, and 23-web-pages-portal.spec.ts switches them back on after its switch-off test. Find which did not.',
    );
  }
  for (const key of Object.keys(COLOURS) as (keyof typeof COLOURS)[]) {
    const mark = Buffer.from(`${key} ${runId}`, 'utf8');
    const colour = COLOURS[key];
    const png = encodePng(64, 36, (x, y) =>
      y === 0 && x < mark.length ? [mark[x] ?? 0, 0, 0] : colour,
    );
    images[key] = await operator.api.uploadReady(`ZZ web ${key} ${runId}.png`, 'image/png', png);
  }
  pages.menu = await createWebPage('menu', 'menu', images.fallback.id);
  pages.hang = await createWebPage('hang', 'hang', images.fallback.id);
  pages.bare = await createWebPage('hang, no fallback', 'hang', null);
  pages.refused = await createWebPage('refuse-xfo', 'refuse-xfo', images.fallback.id);
  pages.hostile = await createWebPage('hostile', HOSTILE, null);
  // A page of the report test's own, so its plays come from that test alone.
  pages.report = await createWebPage('report', 'menu', null);

  webBrowser = await launchWebBrowser();
  playerContext = await webBrowser.newContext({ viewport: VIEWPORT });
  playerContext.on('page', (opened) => {
    popups.push(opened.url());
  });
  player = await playerContext.newPage();
  player.on('dialog', (dialog) => {
    dialogs.push(dialog.type());
    void dialog.dismiss();
  });
  player.on('download', (download) => {
    downloads.push(download.suggestedFilename());
  });
  await watchCspViolations(player);
  await watchEmergencyLayer(player);
  const display = await operator.api.createDisplay({
    name: `ZZ web player ${runId}`,
    canvas: { width: 1920, height: 1080 },
  });
  displayId = display.id;
  await openPlayer(player);
  expect((await operator.api.claim(displayId, await pairingCode(player))).status()).toBe(200);
  await expectPhase(player, 'idle');
});

test.afterAll(async () => {
  await playerContext?.close();
  await webBrowser?.close();
  await operator?.context.close();
});

test('the page is shown in the sandboxed frame the design names, on another origin, with no referrer, and it really renders there', async () => {
  const mark = fixtureMark();
  const manifest = await playlistOnScreen('shown', [image('a', 4_000), web(pages.menu, 15_000)]);
  expect(manifest.assets[1]).toEqual(
    expect.objectContaining({
      kind: 'web',
      appId: pages.menu,
      url: fixtureUrl('menu'),
      pageWidthPx: 1920,
      fallback: expect.objectContaining({ assetId: images.fallback.id }),
    }),
  );
  await expectPhase(player, 'playing');
  const shown = await waitForWeb('frame');
  const frame = shown.frame;
  if (frame === null) throw new Error('a frame layer without a frame');

  // Section 3.1, attribute by attribute.
  expect(frame).toMatchObject({
    src: fixtureUrl('menu'),
    hasSrcdoc: false,
    sandbox: 'allow-scripts allow-same-origin',
    referrerPolicy: 'no-referrer',
    tabIndex: '-1',
    inert: true,
    pointerEvents: 'none',
    title: 'Web page',
  });
  // `allow`: exactly the player's own list, each set to none, and every feature 3.1 names on it.
  const withheld = playerFrameWithheld();
  const allow = (frame.allow ?? '').split(';').map((entry) => entry.trim());
  expect(allow.toSorted()).toEqual(withheld.map((feature) => `${feature} 'none'`).toSorted());
  for (const feature of SECTION_3_1_WITHHELD) expect(withheld).toContain(feature);
  // Laid out at the page width and scaled to the box: the whole 1280 x 720 stage.
  expect(frame.layoutWidth).toBe(1920);
  expectBox(frame.box, { x: 0, y: 0, ...VIEWPORT }, 'the frame');

  // The fixture server served it to a frame of another site, with no referrer.
  const asked = pageRequestsSince(mark, '/menu');
  expect(asked.length).toBeGreaterThan(0);
  expect(asked[0]).toMatchObject({
    method: 'GET',
    secFetchDest: 'iframe',
    secFetchSite: 'cross-site',
    referer: null,
  });

  // It rendered: the menu's background is on screen where the page has no text, and the
  // browser, from outside, sees the fixture's document in the frame.
  const pixel = await capturePixels(player);
  for (const [x, y] of [
    [VIEWPORT.width - 6, VIEWPORT.height - 6],
    [6, VIEWPORT.height - 6],
  ] as const) {
    expect(
      near(pixel(x, y), MENU_BACKGROUND),
      `pixel ${String(x)},${String(y)}: ${String(pixel(x, y))}`,
    ).toBe(true);
  }
  const framed = player.frames().find((candidate) => candidate.url() === fixtureUrl('menu'));
  if (framed === undefined) throw new Error('no frame holds the fixture page');
  expect(await framed.title()).toBe('menu');
  // The browser grants the page none of the withheld features (read from outside, as the
  // hostile-page process test of step 4 reads it).
  const granted = await framed.evaluate(() =>
    (
      document as unknown as { featurePolicy: { allowedFeatures(): string[] } }
    ).featurePolicy.allowedFeatures(),
  );
  expect(granted.filter((feature) => withheld.includes(feature))).toEqual([]);
  for (const feature of ['camera', 'microphone', 'geolocation', 'fullscreen', 'autoplay']) {
    expect(granted).not.toContain(feature);
  }
  expect(await cspViolations(player)).toEqual([]);
});

test('a page not ready 15 s into its turn gives way to its fallback image, downloaded with the publication', async () => {
  const mark = fixtureMark();
  // Logged from before the publish, so the reveal before the fallback is seen whatever the timing.
  // Image B is not in the previous publication, so its reveal is this publication's own.
  await startRevealLog(player);
  await playlistOnScreen('fallback and refused', [
    image('b', 4_000),
    web(pages.hang, 17_000),
    web(pages.refused, 8_000),
  ]);
  const standIn = await waitForWeb('fallback', 0, 90_000);
  // The fallback image of the manifest, from the player's own store, decoded and on screen.
  expect(standIn.assetId).toBe(images.fallback.id);
  expect(standIn.image).toEqual({ naturalWidth: 64, naturalHeight: 36 });
  expect(standIn.frame).toBeNull();
  expect(await frameCount(player)).toBe(0);
  const pixel = await capturePixels(player);
  expect(near(pixel(640, 400), COLOURS.fallback), `centre: ${String(pixel(640, 400))}`).toBe(true);
  // The page was asked for, in a frame, and never answered.
  expect(pageRequestsSince(mark, '/hang')[0]).toMatchObject({ secFetchDest: 'iframe' });
  // The ready rule runs from the turn's start: B's 4 s, then 15 s. A player that showed the
  // fallback at once (or never waited for the page) fails here.
  const log = await reveals(player);
  const fallbackAt = log.findIndex((reveal) => reveal.web === 'fallback');
  expect(fallbackAt, JSON.stringify(log)).toBeGreaterThan(0);
  const before = log[fallbackAt - 1];
  const at = log[fallbackAt];
  if (before === undefined || at === undefined) throw new Error('no reveal before the fallback');
  expect(before.assetId, 'the item before the fallback').toBe(images.b.id);
  const waited = at.at - before.at;
  expect(waited, `${String(waited)} ms from image B to the fallback`).toBeGreaterThan(18_000);
  expect(waited, `${String(waited)} ms from image B to the fallback`).toBeLessThan(23_000);
});

test('a page that refuses to be framed is refused by the browser; the player cannot tell, and shows the empty frame for the item, not the fallback (section 3.1, RES-130)', async () => {
  // The same publication as the test above: the refused page follows the one that never answers.
  await expect
    .poll(async () => (await reveals(player)).some((r) => r.src === fixtureUrl('refuse-xfo')), {
      timeout: 60_000,
    })
    .toBe(true);
  const shown = (await reveals(player)).find((r) => r.src === fixtureUrl('refuse-xfo'));
  expect(shown).toMatchObject({ kind: 'web', web: 'frame', assetId: null });
  expect(
    fixtureLines().find((line) => line.type === 'request' && line.path === '/refuse-xfo'),
  ).toMatchObject({ secFetchDest: 'iframe' });
  // The browser put its own error document in the frame: the fixture's never loaded there. Read
  // while the refused item's frame is on screen (checked before and after the read, so the turn
  // cannot have ended in between); the playlist loops, so its next turn comes if this one passed.
  const seen: { urls?: string[] } = {};
  await expect
    .poll(
      async () => {
        const onScreen = async (): Promise<boolean> =>
          (await webLayerInfo(player, 0))?.frame?.src === fixtureUrl('refuse-xfo');
        if (!(await onScreen())) return false;
        const urls = player
          .frames()
          .filter((candidate) => candidate !== player.mainFrame())
          .map((candidate) => candidate.url());
        if (!(await onScreen())) return false;
        seen.urls = urls;
        return true;
      },
      { timeout: 60_000, intervals: [100] },
    )
    .toBe(true);
  expect(seen.urls?.length, 'a frame is mounted for the refused item').toBeGreaterThan(0);
  expect(seen.urls).not.toContain(fixtureUrl('refuse-xfo'));
});

test('a page with no fallback image that is not ready is skipped: the playlist goes on without it', async () => {
  await startRevealLog(player);
  await playlistOnScreen('skipped', [
    image('a', 4_000),
    web(pages.bare, 10_000),
    image('b', 4_000),
  ]);
  // One loop: A, then the page's turn waits out the ready limit with A still up, then B.
  await expect
    .poll(
      async () => {
        const log = await reveals(player);
        const a = log.findIndex((r) => r.assetId === images.a.id);
        return a >= 0 && log.slice(a + 1).some((r) => r.assetId === images.b.id);
      },
      { timeout: 90_000 },
    )
    .toBe(true);
  const log = await reveals(player);
  const a = log.findIndex((r) => r.assetId === images.a.id);
  const next = log[a + 1];
  if (next === undefined) throw new Error('nothing after image A');
  // Nothing of the page between them: B comes straight after A, once the turn was waited out.
  expect(next.assetId).toBe(images.b.id);
  const gap = next.at - (log[a]?.at ?? 0);
  expect(gap, `${String(gap)} ms from A to B`).toBeGreaterThan(18_000);
  expect(gap, `${String(gap)} ms from A to B`).toBeLessThan(25_000);
  expect(log.slice(a).filter((reveal) => reveal.kind === 'web')).toEqual([]);
  // The player reports the item's failure as a playback error, by its place, never its address.
  const status = await operator.api.waitForStatus(displayId, 'a playback error', (view) =>
    view.errors.some((error) => error.code === 'playback_error'),
  );
  expect(JSON.stringify(status)).not.toContain('tinnox-e2e.test');
});

test('a web item in one zone of a layout: the frame fills that zone, the band plays beside it', async () => {
  const main = await operator.api.createPlaylist(`ZZ web zone main ${runId}`);
  await operator.api.savePlaylist(main.id, `ZZ web zone main ${runId}`, [web(pages.menu, 30_000)]);
  const band = await operator.api.createPlaylist(`ZZ web zone band ${runId}`);
  await operator.api.savePlaylist(band.id, `ZZ web zone band ${runId}`, [image('b', 10_000)]);
  const layout = await operator.api.createLayout(
    bandLayout(`ZZ web layout ${runId}`, main.id, band.id),
  );
  await operator.api.assignLayout(displayId, layout.id);
  const response = await operator.api.post(
    '/api/push',
    { displayIds: [displayId] },
    { 'idempotency-key': randomUUID() },
  );
  expect(response.status(), await response.text()).toBe(200);
  const result = (
    (await response.json()) as {
      results: { outcome: string; publicationId: string | null }[];
    }
  ).results[0];
  expect(result?.outcome).toBe('published');
  const manifest = await adopted(result?.publicationId);
  expect(manifest.schemaVersion).toBe(6);
  expect(manifest.zones).toHaveLength(2);

  const shown = await waitForWeb('frame', 0, 90_000);
  const zone = await zoneBox(player, 0);
  if (shown.frame === null) throw new Error('a frame layer without a frame');
  expect(shown.frame.layoutWidth).toBe(1920);
  expectBox(shown.frame.box, zone, 'the frame in the main zone');
  await expect(player.locator('[data-testid="zone-1-active-layer"]')).toHaveAttribute(
    'data-asset-id',
    images.b.id,
  );
});

test('the emergency message covers a frame: the frame is removed while it shows, no page loads under it, and the page comes back after the clear', async () => {
  // The previous layout can still show the same menu after adoption. Only this playlist shows A.
  await startRevealLog(player);
  await playlistOnScreen('emergency', [image('a', 4_000), web(pages.menu, 10_000)]);
  await expect
    .poll(async () => (await reveals(player)).some((r) => r.assetId === images.a.id), {
      timeout: 90_000,
    })
    .toBe(true);
  await waitForWeb('frame', 0, 90_000);
  const heading = `ZZ web emergency ${runId}`;
  const since = await player.evaluate(() => Date.now());
  const sent = await sendMessage(operator.api, {
    heading,
    target: { scope: 'screens', displayIds: [displayId] },
  });
  await waitForShown(player, heading, since, 90_000);
  // Every frame leaves the document (section 3.3), and stays out while the message is up.
  await expect.poll(() => frameCount(player), { timeout: 5_000 }).toBe(0);
  const mark = fixtureMark();
  await startRevealLog(player);
  // Until the page's next turn has come and been withheld (its fallback image under the message),
  // and one second more: no frame at any sample, and no request for the page.
  let withheldAt = 0;
  await expect
    .poll(
      async () => {
        expect(await frameCount(player)).toBe(0);
        if (withheldAt === 0) {
          withheldAt = (await reveals(player)).find((r) => r.web === 'withheld')?.at ?? 0;
        }
        return withheldAt !== 0 && Date.now() - withheldAt > 1_000;
      },
      { timeout: 40_000, intervals: [250] },
    )
    .toBe(true);
  expect(pageRequestsSince(mark, '/menu')).toEqual([]);
  // After the clear the page is loaded afresh: the held-back turn starts at once (9.4 choice 11).
  const after = fixtureMark();
  const clearedAt = await player.evaluate(() => Date.now());
  await clearMessage(operator.api, sent.id);
  await waitForHidden(player, clearedAt, 90_000);
  await waitForWeb('frame', 0, 90_000);
  expect(pageRequestsSince(after, '/menu').length).toBeGreaterThan(0);
});

test('the hostile page in the frame: every attempt that would reach the player, the screen or the person is refused', async () => {
  // The fixture always probes the device supervisor's port; with something listening there (a
  // supervisor of a development machine) a ninth row would be allowed and the pinned list fail.
  if (await portInUse('127.0.0.1', 7421)) {
    throw new Error(
      'something listens on 127.0.0.1:7421 (a player supervisor?): the hostile fixture probes that port, so stop it before this spec',
    );
  }
  const mark = fixtureMark();
  const popupsBefore = popups.length;
  await playlistOnScreen('hostile', [web(pages.hostile, 120_000)]);
  await waitForWeb('frame', 0, 90_000);
  await expect
    .poll(
      () =>
        fixtureLines()
          .slice(mark)
          .some((line) => line.type === 'report' && line.body?.test === 'summary'),
      { timeout: 90_000, intervals: [500] },
    )
    .toBe(true);
  const lines = fixtureLines().slice(mark);
  const rows = lines.flatMap((line) =>
    line.type === 'report' && line.body?.test !== 'summary' && line.body !== undefined
      ? [line.body]
      : [],
  );
  // It ran in the frame, not as the top page, and tried the dialogs too.
  expect(rows.every((row) => row.inFrame === true)).toBe(true);
  expect(rows.map((row) => row.test)).toEqual(
    expect.arrayContaining(['alert()', 'confirm()', 'prompt()', 'trigger a download']),
  );
  // Exactly the rows this Chromium allows, each harmless (HOSTILE_ALLOWED): a new one fails.
  expect(
    rows
      .filter((row) => row.status === 'allowed')
      .map((row) => row.test)
      .toSorted(),
  ).toEqual(HOSTILE_ALLOWED.toSorted());
  // Nothing of the player's or the API's answers was readable from the frame.
  expect(
    rows.filter((row) => (row.detail ?? '').includes('READABLE')).map((row) => row.test),
  ).toEqual([]);
  // What the page cannot see itself: no window opened, no dialog drawn, no download started (nor
  // its file asked for), no form posted, and the top page is still the player.
  expect(popups.slice(popupsBefore)).toEqual([]);
  expect(dialogs).toEqual([]);
  expect(downloads).toEqual([]);
  const requested = lines.filter((line) => line.type === 'request').map((line) => line.path ?? '');
  expect(requested.filter((path) => path.startsWith('/form-target'))).toEqual([]);
  expect(requested.filter((path) => path.startsWith('/download.txt'))).toEqual([]);
  expect(player.url().startsWith(PLAYER_URL)).toBe(true);
  await expectPhase(player, 'playing');
  expect(await cspViolations(player)).toEqual([]);
});

test('the play records: the playback report lists the web page by its name, as a web page, "counted when shown"', async () => {
  // A web page no other test plays, so every play of it in the report is this test's.
  await startRevealLog(player);
  await playlistOnScreen('report', [web(pages.report, 6_000), image('a', 3_000)]);
  await expect
    .poll(
      async () =>
        (await reveals(player)).filter((r) => r.web === 'frame' && r.src === fixtureUrl('menu'))
          .length,
      { timeout: 90_000 },
    )
    // Three reveals, so two turns have ended: with two, the report held one play (the turn still
    // on screen when the page went away was not counted).
    .toBeGreaterThanOrEqual(3);
  // The page's pagehide sends the last batch (21-playback-report-journey.spec.ts).
  await sendPlayerAway(player);
  const { page } = operator;
  const found: { report?: PlaybackReportResponse; row?: ReturnType<typeof rowOf> } = {};
  await expect
    .poll(
      async () => {
        found.report = await openReport(page, aroundToday(displayId));
        found.row = rowOf(found.report, displayId, pages.report);
        return found.row?.plays ?? 0;
      },
      { timeout: 60_000, intervals: [2_000] },
    )
    .toBeGreaterThanOrEqual(2);
  const { report, row } = found;
  if (row === undefined || report === undefined) throw new Error('no row');
  expect(row.item).toEqual({
    type: 'web',
    id: pages.report,
    name: `ZZ web report ${runId}`,
    deleted: false,
  });
  expect(row.onScreenMs).toBeGreaterThan(0);
  // No address anywhere in the report's answer (every row, every screen), nor on its line.
  const answer = JSON.stringify(report);
  expect(answer).not.toContain('tinnox-e2e');
  expect(answer).not.toContain('https://');
  const line = page.getByTestId(rowTestId(row));
  await expect(line).toContainText(`ZZ web report ${runId}`);
  await expect(line).toContainText('Web page');
  await expect(line).toContainText('counted when shown');
  await expect(line).not.toContainText('tinnox-e2e.test');
});
