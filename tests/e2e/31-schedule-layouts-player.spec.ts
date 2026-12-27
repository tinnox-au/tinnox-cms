/**
 * Layouts in schedules (CMS-203) in the real browser player (docs/portal-v2/schedule-layouts.md,
 * sections 1, 2.2 and 3): an event that shows a layout, pushed as manifest version 9 to a paired
 * player, which splits its screen for the event and takes the whole screen back after it.
 *
 * Every item is a built-in app, so nothing is uploaded. Each lasts ten minutes, longer than any
 * test here waits: a change on screen comes from a push or from the clock, never from an item
 * that ended. The events cover every moment or a weekday three days away, for the reason in the
 * header of 10; the one that starts and ends plays on a screen that is offline, whose page's
 * clock and running time move together, as in the last test of 10.
 *
 * The boxes are worked out by hand: a 1920x1080 canvas in a 1280x720 window is drawn at two
 * thirds, and the band is the lowest 20 %. Schedules and layouts are made through the API.
 */
import { randomUUID } from 'node:crypto';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { operatorSession, type OperatorSession } from './support/contexts.ts';
import { bandLayout, type ScheduleInput } from './support/operator.ts';
import { expectPhase, openPlayer, pairingCode, readRecord, zoneBox } from './support/player.ts';
import { cspViolations, watchCspViolations } from './support/portal.ts';

test.describe.configure({ mode: 'serial' });

const runId = randomUUID().slice(0, 8);
const SITE_ZONE = 'Australia/Melbourne';
const EVERY_DAY = [true, true, true, true, true, true, true];
const CANVAS = { width: 1920, height: 1080 };
const VIEWPORT = { width: 1280, height: 720 };
const STYLE = { textColour: '#ffffff', backgroundColour: '#000000' };

/** In canvas pixels, as the manifest holds them. */
const MAIN_RECT = { x: 0, y: 0, width: 1920, height: 864 };
const BAND_RECT = { x: 0, y: 864, width: 1920, height: 216 };
/** In window pixels, as the page draws them. */
const WHOLE_BOX = { x: 0, y: 0, width: 1280, height: 720 };
const MAIN_BOX = { x: 0, y: 0, width: 1280, height: 576 };
const BAND_BOX = { x: 0, y: 576, width: 1280, height: 144 };

/** The words of each item: the default playlist's, the main zone's and the band's. */
const USUAL = `Usual ${runId}`;
const MAIN = `Main ${runId}`;
const BAND = `Band ${runId}`;

let operator: OperatorSession;
let playerContext: BrowserContext;
let player: Page;
let displayId = '';
let scheduleId = '';
let usualPlaylist = '';
let mainPlaylist = '';
let layoutId = '';

interface StoredManifest {
  readonly manifest: {
    readonly publicationId: string;
    readonly schemaVersion: number;
    readonly schedule?: {
      readonly playlists: readonly { count: number }[];
      readonly layouts?: readonly unknown[];
      readonly events: readonly unknown[];
    };
  };
}

async function playlistOf(
  words: string,
  content: { type: string; settings: Record<string, string> },
): Promise<string> {
  const name = `ZZ scene ${words}`;
  const app = await operator.api.createApp({ name, content });
  const { id } = await operator.api.createPlaylist(name);
  await operator.api.savePlaylist(id, name, [{ appId: app.id, durationMs: 600_000 }]);
  return id;
}

const textApp = (heading: string) => ({ type: 'text', settings: { heading, body: '', ...STYLE } });

/** A schedule with the usual playlist as its default and one event. */
function scheduleWith(
  label: string,
  shows: { playlistId: string } | { layoutId: string },
  when: { days?: readonly boolean[]; start?: string; end?: string } = {},
): ScheduleInput {
  return {
    name: `ZZ scene ${label} ${runId}`,
    defaultPlaylistId: usualPlaylist,
    events: [
      {
        playlistId: null,
        ...shows,
        days: EVERY_DAY,
        start: '00:00',
        end: '24:00',
        startDate: null,
        endDate: null,
        ...when,
      },
    ],
  };
}

/** Creates a screen and pairs the player on `page` with it. */
async function pairedScreen(page: Page, label: string): Promise<string> {
  const { id } = await operator.api.createDisplay({
    name: `ZZ scene ${label} ${runId}`,
    canvas: CANVAS,
  });
  await openPlayer(page);
  expect((await operator.api.claim(id, await pairingCode(page))).status()).toBe(200);
  await expectPhase(page, 'idle');
  return id;
}

/** Pushes the screen's assigned content and waits until the player has adopted the publication. */
async function pushAndAdopt(
  page: Page = player,
  screenId: string = displayId,
): Promise<StoredManifest['manifest']> {
  const response = await operator.api.post(
    '/api/push',
    { displayIds: [screenId] },
    { 'idempotency-key': randomUUID() },
  );
  expect(response.status(), await response.text()).toBe(200);
  const body = (await response.json()) as {
    results: { outcome: string; publicationId: string | null }[];
  };
  expect(body.results[0]?.outcome).toBe('published');
  const publicationId = body.results[0]?.publicationId;
  await expect
    .poll(
      async () => (await readRecord<StoredManifest>(page, 'activeVersion'))?.manifest.publicationId,
      { timeout: 90_000 },
    )
    .toBe(publicationId);
  const stored = await readRecord<StoredManifest>(page, 'activeVersion');
  if (stored === null) throw new Error('the player holds no active version');
  return stored.manifest;
}

/** Waits until a zone's box is at `expected`, in whole window pixels. */
async function expectBox(
  page: Page,
  zone: number,
  expected: typeof WHOLE_BOX,
  what: string,
): Promise<void> {
  await expect
    .poll(
      async () => {
        const box = await zoneBox(page, zone).catch(() => null);
        if (box === null) return null;
        const [x, y, width, height] = [box.x, box.y, box.width, box.height].map(Math.round);
        return { x, y, width, height };
      },
      { message: what, timeout: 30_000 },
    )
    .toEqual(expected);
}

/** The layout is on screen: each zone in its own box, with its own item. */
async function expectLayout(page: Page = player): Promise<void> {
  await expect(page.getByTestId('active-layer')).toContainText(MAIN, { timeout: 45_000 });
  await expect(page.getByTestId('zone-1-active-layer')).toContainText(BAND, { timeout: 30_000 });
  await expectBox(page, 0, MAIN_BOX, "the main zone in the layout's box");
  await expectBox(page, 1, BAND_BOX, "the band in the layout's box");
}

/** One playlist has the whole screen: its item in the main zone, and no other zone. */
async function expectWholeScreen(words: string, page: Page = player): Promise<void> {
  await expect(page.getByTestId('active-layer')).toContainText(words, { timeout: 45_000 });
  await expect(page.getByTestId('zone-1')).toHaveCount(0);
  await expectBox(page, 0, WHOLE_BOX, 'the main zone on the whole screen');
}

/** The weekday (0 is Monday) `daysAhead` days from today on the site's wall clock. */
function siteWeekday(daysAhead: number): number {
  const short = new Intl.DateTimeFormat('en-US', { timeZone: SITE_ZONE, weekday: 'short' }).format(
    Date.now(),
  );
  const today = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(short);
  expect(today, `weekday ${short}`).toBeGreaterThanOrEqual(0);
  return (today + daysAhead) % 7;
}

test.beforeAll(async ({ browser }) => {
  operator = await operatorSession(browser, 'operator');
  const sites = (await (await operator.api.get('/api/sites')).json()) as {
    items: { timezone: string }[];
  };
  expect(sites.items[0]?.timezone, 'the seeded site is in Melbourne').toBe(SITE_ZONE);

  usualPlaylist = await playlistOf(USUAL, textApp(USUAL));
  mainPlaylist = await playlistOf(MAIN, textApp(MAIN));
  const bandPlaylist = await playlistOf(BAND, {
    type: 'ticker',
    settings: { text: BAND, speed: 'medium', ...STYLE },
  });
  const layout = bandLayout(`ZZ scene layout ${runId}`, mainPlaylist, bandPlaylist, 20);
  layoutId = (await operator.api.createLayout(layout)).id;

  // The device is in UTC, so a rule that follows the site's zone is not the device's.
  playerContext = await browser.newContext({ viewport: VIEWPORT, timezoneId: 'UTC' });
  player = await playerContext.newPage();
  await watchCspViolations(player);
  displayId = await pairedScreen(player, 'player');
});

test.afterAll(async () => {
  await playerContext.close();
  await operator.context.close();
});

test('an event that covers every moment shows its layout, from a version 9 manifest', async () => {
  scheduleId = (await operator.api.createSchedule(scheduleWith('week', { layoutId }))).id;
  await operator.api.assignSchedule(displayId, scheduleId);

  const manifest = await pushAndAdopt();
  expect(manifest.schemaVersion).toBe(9);
  // The default playlist first, then the main zone's and the band's.
  expect(manifest.schedule?.playlists.map((playlist) => playlist.count)).toEqual([1, 1, 1]);
  expect(manifest.schedule?.layouts).toEqual([
    {
      zones: [
        { rect: MAIN_RECT, playlist: 1 },
        { rect: BAND_RECT, playlist: 2 },
      ],
    },
  ]);
  expect(manifest.schedule?.events).toMatchObject([{ layout: 0, start: '00:00', end: '24:00' }]);

  await expectPhase(player, 'playing');
  await expectLayout();
});

test('an event on another weekday leaves the default playlist on the whole screen', async () => {
  const days = EVERY_DAY.map((_, day) => day === siteWeekday(3));
  await operator.api.replaceSchedule(scheduleId, scheduleWith('week', { layoutId }, { days }));

  const manifest = await pushAndAdopt();
  // The layout is still in the document: the player leaves it out by itself.
  expect(manifest.schemaVersion).toBe(9);
  expect(manifest.schedule?.layouts).toHaveLength(1);
  expect(manifest.schedule?.events).toMatchObject([{ layout: 0, days }]);

  await expectWholeScreen(USUAL);
});

test('a layout comes at the start of its event and goes at its end, on a screen that is offline', async ({
  browser,
}) => {
  const HOUR_MS = 3_600_000;
  const now = Date.now();
  const siteTime = (at: number) =>
    new Intl.DateTimeFormat('sv-SE', { timeZone: SITE_ZONE, timeStyle: 'short' }).format(at);
  // A whole hour of the site, two to three hours from now, and the hour after it. On the night
  // the site's clocks go back, one hour comes twice: an edge in it would be a start equal to its
  // end, or a start the clock has already shown. Then the event is two hours later.
  const whole = (Math.floor(now / HOUR_MS) + 3) * HOUR_MS;
  const twice = [whole - HOUR_MS, whole + HOUR_MS].some((at) => siteTime(at) === siteTime(whole));
  const startAt = twice ? whole + 2 * HOUR_MS : whole;
  const endAt = startAt + HOUR_MS;
  const end = siteTime(endAt);

  const context = await browser.newContext({ viewport: VIEWPORT, timezoneId: 'UTC' });
  try {
    const page = await context.newPage();
    await page.clock.install({ time: now });
    const pageNow = () => page.evaluate(() => Date.now());
    /** Moves the page to 20 seconds before `edge`; the clock then runs over it by itself. */
    const moveBefore = async (edge: number) =>
      page.clock.fastForward(edge - 20_000 - (await pageNow()));

    const screenId = await pairedScreen(page, 'offline');
    const { id } = await operator.api.createSchedule(
      scheduleWith(
        'offline',
        { layoutId },
        // Midnight at the end is written 24:00.
        { start: siteTime(startAt), end: end === '00:00' ? '24:00' : end },
      ),
    );
    await operator.api.assignSchedule(screenId, id);
    expect((await pushAndAdopt(page, screenId)).schemaVersion).toBe(9);
    await expectWholeScreen(USUAL, page);

    // Every change of the page from now on: the most canvases it held at once.
    await page.evaluate(() => {
      const store = window as unknown as { __maxCanvases?: number };
      const count = (): number => document.querySelectorAll('[data-testid="canvas"]').length;
      store.__maxCanvases = count();
      new MutationObserver(() => {
        store.__maxCanvases = Math.max(store.__maxCanvases ?? 0, count());
      }).observe(document.documentElement, { subtree: true, childList: true });
    });
    await context.setOffline(true);

    await moveBefore(startAt);
    // Long enough for the player to act on its new time, and still before the edge.
    await page.waitForTimeout(5_000);
    await expectWholeScreen(USUAL, page);
    expect(await pageNow(), 'still before the start').toBeLessThan(startAt);
    await expectLayout(page);
    expect(await pageNow(), 'within the minute of the start').toBeLessThan(startAt + 60_000);

    await moveBefore(endAt);
    await page.waitForTimeout(5_000);
    await expectLayout(page);
    expect(await pageNow(), 'still before the end').toBeLessThan(endAt);
    await expectWholeScreen(USUAL, page);
    expect(await pageNow(), 'within the minute of the end').toBeLessThan(endAt + 60_000);

    expect(
      await page.evaluate(() => (window as unknown as { __maxCanvases?: number }).__maxCanvases),
    ).toBe(1);
  } finally {
    await context.close();
  }
});

test('a schedule changed to playlists only is version 4 again, and the band goes', async () => {
  // The layout is on screen first, so there is a band to take away.
  await operator.api.replaceSchedule(scheduleId, scheduleWith('week', { layoutId }));
  await pushAndAdopt();
  await expectLayout();

  await operator.api.replaceSchedule(
    scheduleId,
    scheduleWith('week', { playlistId: mainPlaylist }),
  );
  const manifest = await pushAndAdopt();
  expect(manifest.schemaVersion).toBe(4);
  expect(manifest.schedule?.layouts).toBeUndefined();
  // The same playlist as the layout's main zone: its item stays, in the box of the whole screen.
  await expect(player.getByTestId('zone-1')).toHaveCount(0, { timeout: 30_000 });
  await expectWholeScreen(MAIN);
});

test('the player saw no Content-Security-Policy violation while playing a schedule with a layout', async () => {
  expect(await cspViolations(player)).toEqual([]);
});
