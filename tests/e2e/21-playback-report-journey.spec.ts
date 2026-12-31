/**
 * The playback report end to end (CMS-16, build step 7; docs/portal-v2/stage-c-playback-report.md
 * sections 2, 3, 7 and 8; acceptance tests MON-06, E2E-03 and HUI-05). Everything is the real
 * stack: Keycloak sign-in, the API process, the production player build (0.7.0) in its own browser
 * context per screen, and the production portal. No operator or player route is answered by this
 * file, with one named exception, as in 20-emergency-journey.spec.ts: the "failing" screen's
 * `POST /player/plays` is dropped at the network edge, so the server never hears a play record from
 * it; its heartbeats and media reach the real API unchanged. That is a 0.7.0 player whose batches
 * all fail, not an older player: the suite has no build of one. The
 * outage is the browser context's offline switch, as in the rest of the suite.
 *
 * How the test stays short without a switch in the product. The player sends a batch when 50
 * records wait or the oldest has waited 60 s (section 3.3). The journey waits for that once, to
 * time the ordinary path. Every other time it sends the player page away (`about:blank`), which
 * fires the page's `pagehide`: the player closes its open records and sends one last batch with
 * `fetch(..., { keepalive: true })` (section 3.5). That is the product's own path for a reload or a
 * browser closed for a reboot, and the test is also its first run in a real browser. The page is
 * then left away, so no record is made that a later comparison would have to wait for, and opened
 * again when the screen is needed.
 *
 * What was shown is read from the player's own DOM: a MutationObserver installed before the page's
 * scripts stamps every change of the revealed layer of the main zone (support/playback.ts), and
 * the emergency layer is watched as in the emergency journey. The page and this process share one
 * clock. The comparisons and their tolerances are stated at each assertion.
 *
 * Timings measured here go to the report's annotations and to `playback-latency.json` under the
 * evidence directory.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import {
  PLAYBACK_DETAIL_CSV_COLUMNS,
  PLAYBACK_FORBIDDEN_CLAIMS,
  PLAYBACK_SUMMARY_CSV_COLUMNS,
  type PlaybackReportResponse,
} from '@tinnox/contracts';
import { encodePng, type Rgb } from '../support/png.ts';
import { operatorSession, type OperatorSession } from './support/contexts.ts';
import {
  clearMessage,
  messageStatus,
  recordBeats,
  sendMessage,
  summarise,
  waitForBeat,
  waitForHidden,
  waitForShown,
  watchEmergencyLayer,
  type Beat,
} from './support/emergency.ts';
import type { MediaItem, OperatorApi } from './support/operator.ts';
import {
  expectPhase,
  layerInfo,
  openPlayer,
  pairingCode,
  readRecord,
  waitForLayer,
} from './support/player.ts';
import {
  foldShowings,
  localDate,
  aroundToday,
  openReport,
  parseCsv,
  readableTime,
  recordPlayPosts,
  rowOf,
  rowTestId,
  screensQuery,
  sendPlayerAway,
  storedBatchIds,
  uncertaintyBetween,
  showings,
  storedTotals,
  sumOf,
  watchShowings,
  type Observed,
  type PlayPost,
  type PlaySend,
  type Span,
} from './support/playback.ts';
import {
  assignFromEditor,
  cspViolations,
  pageHeading,
  pushFromHeader,
  watchCspViolations,
} from './support/portal.ts';
import { API_URL, evidenceDir, PORTAL_URL } from './support/stack.ts';

test.describe.configure({ mode: 'serial' });

const runId = randomUUID().slice(0, 8);
/** Each image is held this long; two of them alternate, so every 5 s one record closes. */
const HOLD_MS = 5_000;
/**
 * How far the report's time for one item may be from what the DOM showed. Each showing has two
 * edges, each stamped by a different observer of the same reveal (the player's recorder and the
 * MutationObserver), a few milliseconds apart; the cut adds the time from the last DOM read to
 * the page's `pagehide` at the start of the navigation. So 20 ms per showing and 250 ms for the
 * cuts and the first reveal. In the runs of 9 December 2026 the difference was under 10 ms an
 * item. The counted time is also held to MON-06's 1 % (`ONE_PERCENT`).
 */
const timeSlack = (showings: number): number => 250 + 20 * showings;
const ONE_PERCENT = 0.01;
/**
 * Under a slate: the moment between the first reveal and the slate's removal. Not counted, and
 * small; the bound says how small it was allowed to be.
 */
const SLATE_SLACK_MS = 1_000;

interface Screen {
  readonly label: string;
  readonly name: string;
  readonly context: BrowserContext;
  readonly page: Page;
  readonly beats: Beat[];
  readonly posts: PlayPost[];
  readonly sends: PlaySend[];
  readonly displayId: string;
}

let admin: OperatorSession;
let otherOrg: OperatorSession;
let orgId = '';
let imageA: MediaItem;
let imageB: MediaItem;
let playlistId = '';
const playlistName = `ZZ play ${runId}`;
const screens = {} as Record<'journey' | 'silent' | 'failing', Screen>;
/** The failing screen's play batches dropped at the network edge. */
let droppedBatches = 0;
/** What the journey screen showed, per media id, over every load so far. */
const observed = new Map<string, Observed>();
/** Where the journey player's current load starts in its `sends`. */
let loadSends = 0;
/** The emergency message of test 2, cleared in `afterAll` if a failure left it up. */
let emergencyId: string | null = null;
/** Spans an emergency message was on the journey screen. */
const emergencySpans: Span[] = [];
/** Figures for `playback-latency.json`. */
const measured: Record<string, number[]> = {};

function note(kind: string, ms: number): void {
  (measured[kind] ??= []).push(ms);
  test.info().annotations.push({ type: `playback-latency ${kind}`, description: `${ms} ms` });
}

function writeLatencyReport(): void {
  const report = {
    measuredAt: new Date().toISOString(),
    figures: Object.fromEntries(
      Object.entries(measured).map(([kind, values]) => [
        kind,
        { ...summarise(values), samplesMs: values },
      ]),
    ),
  };
  mkdirSync(evidenceDir, { recursive: true });
  writeFileSync(join(evidenceDir, 'playback-latency.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(`playback latency: ${JSON.stringify(report)}`);
}

function solid(rgb: Rgb): Buffer {
  const mark = Buffer.from(runId, 'utf8');
  return encodePng(64, 36, (x, y) =>
    y === 35 && x < mark.length ? [rgb[0], rgb[1], mark[x] ?? 0] : rgb,
  );
}

async function newScreen(
  browser: Browser,
  label: string,
  api: OperatorApi,
  prepare?: (context: BrowserContext) => Promise<void>,
): Promise<Screen> {
  const context = await browser.newContext({ viewport: { width: 640, height: 360 } });
  await prepare?.(context);
  const page = await context.newPage();
  await watchCspViolations(page);
  await watchEmergencyLayer(page);
  await watchShowings(page);
  const beats = recordBeats(page);
  const { posts, sends } = recordPlayPosts(page);
  const name = `ZZ play ${label} ${runId}`;
  const { id } = await api.createDisplay({ name, canvas: { width: 1920, height: 1080 } });
  await openPlayer(page);
  expect((await api.claim(id, await pairingCode(page))).status()).toBe(200);
  await expectPhase(page, 'idle');
  return { label, name, context, page, beats, posts, sends, displayId: id };
}

/** Waits until the screen plays its publication and shows one of the two images. */
async function waitForContent(screen: Screen, publicationId?: string): Promise<void> {
  if (publicationId !== undefined) {
    await expect
      .poll(
        async () =>
          (await readRecord<{ manifest: { publicationId: string } }>(screen.page, 'activeVersion'))
            ?.manifest.publicationId,
        { timeout: 90_000 },
      )
      .toBe(publicationId);
  }
  await waitForLayer(
    screen.page,
    'one of the content images',
    (info) => info.assetId === imageA.id || info.assetId === imageB.id,
    90_000,
  );
  await expectPhase(screen.page, 'playing');
}

/** Opens the journey player again; the batches it sends from now on belong to this load. */
async function reopenJourney(): Promise<void> {
  loadSends = screens.journey.sends.length;
  await openPlayer(screens.journey.page);
}

/**
 * Sends the journey player away, folds what it showed into `observed`, and waits until every
 * batch of this load is stored, by its id: the ordinary ones, and the one its `pagehide` sent.
 * Playwright does not report a `keepalive` request sent as the page goes, so that one is known
 * as the stored batch whose id the page never sent before. An ordinary batch still in flight is
 * waited for before the cut, since the `pagehide` would send that same batch again (3.5) and
 * nothing new. So a batch that lands just before the cut cannot be taken for the last one.
 */
async function cutJourney(): Promise<number> {
  const { journey } = screens;
  expect(await cspViolations(journey.page), 'CSP violations on the journey player').toEqual([]);
  const answered = (): boolean => {
    const sent = journey.sends.slice(loadSends).map((send) => send.batchId);
    const done = journey.posts.map((post) => post.batchId);
    return sent.every((id) => done.filter((d) => d === id).length >= 1);
  };
  await expect
    .poll(answered, { message: 'an ordinary batch in flight', timeout: 30_000, intervals: [50] })
    .toBe(true);
  const before = await storedBatchIds(orgId, journey.displayId);
  const { cutAt, log } = await sendPlayerAway(journey.page);
  foldShowings(log, cutAt, HOLD_MS, emergencySpans, observed);
  const known = new Set(journey.sends.slice(loadSends).map((send) => send.batchId ?? ''));
  await expect
    .poll(
      async () => {
        const stored = await storedBatchIds(orgId, journey.displayId);
        const missing = [...known].filter((id) => !stored.has(id));
        const last = [...stored].filter((id) => !before.has(id) && !known.has(id));
        return { missing, lastStored: last.length === 1 };
      },
      { message: 'waiting for the batches of this load', timeout: 30_000, intervals: [100] },
    )
    .toEqual({ missing: [], lastStored: true });
  const landed = Date.now() - cutAt;
  note('pagehide to batch stored', landed);
  loadSends = journey.sends.length;
  return landed;
}

/** The report for the journey screen over a few days around today, as the API gives it. */
async function journeyReport(api: OperatorApi): Promise<PlaybackReportResponse> {
  const params = new URLSearchParams({
    from: localDate(-1),
    to: localDate(1),
    displayId: screens.journey.displayId,
  });
  const response = await api.get(`/api/reports/playback?${params.toString()}`);
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()) as PlaybackReportResponse;
}

/**
 * The report agrees with what the DOM showed, item by item: the counted time with the time shown
 * outside any emergency message, the emergency time apart, the plays with the completed showings
 * that ended outside the message (one more is allowed only for the item on screen at a cut that
 * had been up for its whole hold, whose pass may have been counted just before the page went, and
 * one either way for each pass that ended within a second of the message's edges), nothing on a
 * hidden page, and a moment under the slate at most.
 */
function expectReportMatchesScreen(report: PlaybackReportResponse): void {
  const { journey } = screens;
  for (const [mediaId, seen] of observed) {
    const row = rowOf(report, journey.displayId, mediaId);
    expect(row, `a row for ${mediaId}`).toBeDefined();
    if (row === undefined) continue;
    const slack = timeSlack(seen.showings);
    const what = `${mediaId}: report ${JSON.stringify(row)}, screen ${JSON.stringify(seen)}`;
    const counted = seen.shownMs - seen.obscuredMs;
    const off = Math.abs(row.onScreenMs - counted);
    expect(off, what).toBeLessThanOrEqual(slack);
    expect(off, `${what}: within 1 %`).toBeLessThanOrEqual(counted * ONE_PERCENT);
    expect(Math.abs(row.obscuredMs.emergency - seen.obscuredMs), what).toBeLessThanOrEqual(slack);
    expect(row.obscuredMs.hidden, what).toBe(0);
    expect(row.obscuredMs.slate, what).toBeLessThanOrEqual(SLATE_SLACK_MS);
    expect(row.plays, what).toBeGreaterThanOrEqual(seen.countedPasses - seen.nearEdge);
    expect(row.plays, what).toBeLessThanOrEqual(
      seen.countedPasses + seen.nearEdge + seen.passAtCut,
    );
  }
  const journeyRows = report.rows.filter((row) => row.display?.id === journey.displayId);
  expect(journeyRows.map((row) => row.item?.id).sort()).toEqual([...observed.keys()].sort());
}

/** The page shows each of the journey screen's rows with the API's figures, in words. */
async function expectPageShows(page: Page, report: PlaybackReportResponse): Promise<void> {
  const { journey } = screens;
  const section = page.getByTestId(`playback-screen-${journey.displayId}`);
  await expect(section.getByRole('heading', { name: journey.name })).toBeVisible();
  for (const row of report.rows.filter((r) => r.display?.id === journey.displayId)) {
    const line = page.getByTestId(rowTestId(row));
    await expect(line).toBeVisible();
    const cells = line.locator('td');
    await expect(cells.nth(1)).toHaveText(String(row.plays));
    await expect(cells.nth(2).locator('.tx-playback-time__total')).toHaveText(
      readableTime(row.onScreenMs),
    );
    if (row.obscuredMs.emergency > 0) {
      await expect(cells.nth(2)).toContainText(
        `Also ${readableTime(row.obscuredMs.emergency)} while an emergency message was showing (not counted).`,
      );
    }
  }
}

/** None of the words the report may never use (section 6.1) in `text`. */
function expectNoClaims(text: string, where: string): void {
  for (const word of PLAYBACK_FORBIDDEN_CLAIMS) {
    expect(new RegExp(`\\b${word}\\b`, 'i').test(text), `"${word}" in ${where}`).toBe(false);
  }
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
  admin = await operatorSession(browser, 'admin');
  otherOrg = await operatorSession(browser, 'secondOrgOperator');
  const session = await admin.api.session();
  if (session.organization === undefined) throw new Error('the Admin has no organisation');
  orgId = session.organization.id;
  imageA = await admin.api.uploadReady(`ZZ play A ${runId}.png`, 'image/png', solid([30, 90, 200]));
  imageB = await admin.api.uploadReady(
    `ZZ play B ${runId}.png`,
    'image/png',
    solid([220, 120, 20]),
  );
  playlistId = (await admin.api.createPlaylist(playlistName)).id;
  await admin.api.savePlaylist(
    playlistId,
    playlistName,
    [
      { mediaId: imageA.id, durationMs: HOLD_MS, fit: 'cover' },
      { mediaId: imageB.id, durationMs: HOLD_MS, fit: 'cover' },
    ],
    { transition: 'cut' },
  );

  screens.journey = await newScreen(browser, 'journey', admin.api);
  // Paired, never given content: its player has nothing to log and sends no batch.
  screens.silent = await newScreen(browser, 'silent', admin.api);
  // Every play batch of this one fails at the network edge (see the file's header).
  screens.failing = await newScreen(browser, 'failing', admin.api, async (context) => {
    await context.route(`${API_URL}/player/plays`, async (route) => {
      if (route.request().method() === 'POST') droppedBatches += 1;
      await route.abort('failed');
    });
  });
  const { publicationId } = await admin.api.publish(playlistId, screens.failing.displayId);
  await waitForContent(screens.failing, publicationId);
});

test.afterAll(async () => {
  writeLatencyReport();
  // A failure in test 2 must not leave a 15-minute message up for the specs after this one.
  if (emergencyId !== null && (await messageStatus(admin.api, emergencyId)) === 'active') {
    await clearMessage(admin.api, emergencyId);
  }
  for (const screen of Object.values(screens)) await screen.context.close();
  await admin.context.close();
  await otherOrg.context.close();
});

test('MON-06: a member pushes from the portal, the player logs what it shows, and the report shows those items with the plays and time the screen showed', async () => {
  test.setTimeout(360_000);
  const { journey } = screens;
  const page = admin.page;
  await page.goto(`${PORTAL_URL}/playlists/${playlistId}`);
  await expect(pageHeading(page, playlistName)).toBeVisible();
  await assignFromEditor(page, journey.name);
  // The editor has no header; the push button is on the shell's other pages.
  await page.goto(`${PORTAL_URL}/dashboard`);
  await expect(pageHeading(page, 'Dashboard')).toBeVisible();
  const pushed = page
    .waitForResponse((r) => r.url() === `${PORTAL_URL}/api/push` && r.request().method() === 'POST')
    .then((response) => ({ response, at: Date.now() }));
  expect(await pushFromHeader(page, [journey.displayId])).toContain('Pushed to 1 screen');
  const push = await pushed;
  expect(push.response.status()).toBe(200);
  const view = await admin.api.status(journey.displayId);
  const publicationId = view.desired?.publicationId ?? '';
  await waitForContent(journey, publicationId);

  // The ordinary path, once: the first record closes when the first image leaves the screen, and
  // its batch goes when it has waited 60 s (no 50 records come sooner).
  const firstStored = (): PlayPost | undefined =>
    journey.posts.find((p) => p.status === 200 && (p.stored ?? 0) > 0);
  await expect
    .poll(() => firstStored() !== undefined, {
      message: 'waiting for the first stored batch (about 65 s after the content shows)',
      timeout: 150_000,
      intervals: [250],
    })
    .toBe(true);
  const first = firstStored();
  if (first === undefined) throw new Error('no stored batch');
  note('push answered to first batch stored', first.at - push.at);
  const firstRevealAt = (await showings(journey.page)).find((s) => s.assetId !== null)?.at;
  if (firstRevealAt !== undefined) {
    note('first item on screen to first batch stored', first.at - firstRevealAt);
  }

  // Stored to visible: the report keeps no cache, so it is the time to open the page and see the
  // screen's rows. (`openReport` then waits for the page to be quiet, which is not part of it.)
  await page.goto(`${PORTAL_URL}/reports/playback?${aroundToday(journey.displayId)}`);
  await expect(page.getByTestId(`playback-screen-${journey.displayId}`)).toBeVisible();
  note('first batch stored to visible in the report', Date.now() - first.at);
  const report = await openReport(page, aroundToday(journey.displayId));
  const firstRow = report.rows.find((r) => r.display?.id === journey.displayId);
  expect(firstRow, 'the first batch is in the report').toBeDefined();
  if (firstRow !== undefined) await expect(page.getByTestId(rowTestId(firstRow))).toBeVisible();
  await expect(page.getByTestId('playback-intro')).toContainText('Logged by the player.');

  // Let it run a while longer, then cut, and compare everything shown with the report.
  await journey.page.waitForTimeout(4 * HOLD_MS);
  await cutJourney();
  const api = await journeyReport(admin.api);
  expectReportMatchesScreen(api);
  // Online all along, the player's clock followed the server's: no row is "time uncertain".
  for (const row of api.rows) expect(row.uncertainRecords).toBe(0);
  const shownOnPage = await openReport(page, aroundToday(journey.displayId));
  expect(shownOnPage.rows).toEqual(api.rows);
  await expectPageShows(page, shownOnPage);
  const counts = [...observed.values()];
  test.info().annotations.push({
    type: 'journey compared',
    description: JSON.stringify({ observed: Object.fromEntries(observed), report: api.rows }),
  });
  expect(counts.reduce((sum, item) => sum + item.showings, 0)).toBeGreaterThanOrEqual(10);
  expectNoClaims(await page.getByTestId('playback-page').innerText(), 'the page');
});

test('decision F: time under an emergency message is logged apart, shown as "not counted", and left out of the totals', async () => {
  test.setTimeout(300_000);
  const { journey } = screens;
  // The ordinary batch of this load (about 65 s after it starts) may land during this phase on a
  // slow runner; the cut waits for every batch of the load by its id, so that cannot spoil it.
  await reopenJourney();
  await waitForContent(journey);
  await journey.page.waitForTimeout(HOLD_MS + 1_000);
  const heading = `ZZ play emergency ${runId}`;
  const sent = await sendMessage(admin.api, {
    heading,
    target: { scope: 'screens', displayIds: [journey.displayId] },
  });
  emergencyId = sent.id;
  const shownAt = await waitForShown(journey.page, heading, sent.answeredAt - 1_000);
  // Long enough that both images play under it.
  await journey.page.waitForTimeout(2 * HOLD_MS + 2_000);
  const clearedAt = await clearMessage(admin.api, sent.id);
  const hiddenAt = await waitForHidden(journey.page, clearedAt - 1_000);
  emergencySpans.push({ from: shownAt, to: hiddenAt });
  // Playback carried on underneath: an image is still on top in the main zone.
  const under = await layerInfo(journey.page);
  expect([imageA.id, imageB.id]).toContain(under?.assetId);
  await journey.page.waitForTimeout(HOLD_MS + 1_000);
  await cutJourney();

  const api = await journeyReport(admin.api);
  expectReportMatchesScreen(api);
  const overlayMs = hiddenAt - shownAt;
  const apart = api.rows.reduce((sum, row) => sum + row.obscuredMs.emergency, 0);
  test.info().annotations.push({
    type: 'emergency compared',
    description: JSON.stringify({ overlayMs, reportedApartMs: apart }),
  });
  expect(Math.abs(apart - overlayMs), `overlay ${String(overlayMs)} ms`).toBeLessThanOrEqual(250);
  for (const row of api.rows) expect(row.obscuredMs.emergency).toBeGreaterThan(0);
  for (const row of api.rows) expect(row.uncertainRecords).toBe(0);

  const page = admin.page;
  const report = await openReport(page, aroundToday(journey.displayId));
  expect(report.rows).toEqual(api.rows);
  await expectPageShows(page, report);
  await expect(page.getByTestId('playback-intro')).toContainText(
    'Time when something else was showing is listed separately and is not counted',
  );
  // Again with the emergency wording on the page.
  expectNoClaims(await page.getByTestId('playback-page').innerText(), 'the page');
});

test('MON-06 after an outage: a player started while offline plays from its stores, its failed batch is sent when it is back, the report holds every record and marks the time uncertain', async () => {
  test.setTimeout(300_000);
  const { journey } = screens;
  // Started with no network: it plays from its own stores, and its clock has no answer from the
  // server in this run, so every record made before one arrives is "time uncertain" (3.6).
  const offlineAt = Date.now();
  await journey.context.setOffline(true);
  await reopenJourney();
  await waitForContent(journey);
  // The first batch of this load is due 60 s after its first record; offline, it fails.
  const failed = (): PlayPost | undefined =>
    journey.posts.find((p) => p.at >= offlineAt && p.status === 0);
  await expect
    .poll(() => failed() !== undefined, {
      message: 'waiting for a batch to fail offline (about 65 s)',
      timeout: 150_000,
      intervals: [250],
    })
    .toBe(true);
  const failedId = failed()?.batchId ?? null;
  expect(failedId, 'the failed batch has an id').not.toBeNull();
  // It kept playing from its own stores.
  await expectPhase(journey.page, 'playing');
  await journey.page.waitForTimeout(HOLD_MS);
  const onlineAt = Date.now();
  await journey.context.setOffline(false);
  // The same batch, by its id, is answered and stored once the network is back.
  const stored = (): PlayPost | undefined =>
    journey.posts.find(
      (p) => p.at >= onlineAt && p.status === 200 && (p.stored ?? 0) > 0 && p.batchId === failedId,
    );
  await expect
    .poll(() => stored() !== undefined, {
      message: 'waiting for the failed batch to be sent again once online',
      timeout: 60_000,
      intervals: [100],
    })
    .toBe(true);
  note('back online to the failed batch stored', (stored()?.at ?? 0) - onlineAt);
  expect((await storedBatchIds(orgId, journey.displayId)).has(failedId ?? '')).toBe(true);
  const firstAnswer = await waitForBeat(
    journey.beats,
    'the first heartbeat answered after the outage',
    onlineAt,
    (beat) => beat.status === 200,
  );
  await cutJourney();

  // Every record that ended before the server first answered this load carries an unconfirmed
  // clock and is marked "time uncertain" (3.6). A second off the answer is left out: the record's
  // time and the answer's arrival are read by different clocks of this machine.
  const before = await uncertaintyBetween(
    orgId,
    journey.displayId,
    offlineAt,
    firstAnswer.at - 1_000,
  );
  expect(before.uncertain, 'records made before the first answer').toBeGreaterThan(0);
  expect(before.certain, 'records made before the first answer, not marked').toBe(0);

  const api = await journeyReport(admin.api);
  expectReportMatchesScreen(api);
  // Nothing was dropped from the queue, so the page has no "missing" note for the screen.
  expect(api.screens.map((s) => [s.everReported, s.recordsLost])).toEqual([[true, false]]);
  for (const row of api.rows) expect(row.uncertainRecords).toBeGreaterThan(0);
  const page = admin.page;
  const report = await openReport(page, aroundToday(journey.displayId));
  expect(report.rows).toEqual(api.rows);
  await expectPageShows(page, report);
  for (const row of report.rows) {
    await expect(page.getByTestId(rowTestId(row))).toContainText(
      "Time uncertain: the player's clock was not set.",
    );
  }
  await expect(page.getByTestId('playback-screen-notes')).toHaveCount(0);
  // Again with the "time uncertain" wording on the page.
  expectNoClaims(await page.getByTestId('playback-page').innerText(), 'the page');
});

test('E2E-03: both downloads arrive, parse as CSV with the contract’s columns, and agree with the page', async () => {
  test.setTimeout(180_000);
  const { journey } = screens;
  const page = admin.page;
  const report = await openReport(page, aroundToday(journey.displayId));
  const rows = report.rows.filter((r) => r.display?.id === journey.displayId);
  expect(rows.length).toBe(2);

  const files: Record<'summary' | 'detail', string> = { summary: '', detail: '' };
  for (const kind of ['summary', 'detail'] as const) {
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: `Download ${kind} (CSV)` }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe(`playback-${kind}-${report.from}-to-${report.to}.csv`);
    const path = await file.path();
    files[kind] = readFileSync(path, 'utf8');
    expectNoClaims(files[kind], `the ${kind} file`);
  }

  const summary = parseCsv(files.summary);
  expect(summary.header).toEqual([...PLAYBACK_SUMMARY_CSV_COLUMNS]);
  const detail = parseCsv(files.detail);
  expect(detail.header).toEqual([...PLAYBACK_DETAIL_CSV_COLUMNS]);
  for (const row of [...summary.rows, ...detail.rows]) {
    expect(row['screen_id']).toBe(journey.displayId);
    expect(row['screen_name']).toBe(journey.name);
    expect(row['evidence_type']).toBe('logged');
    expect(row['item_type']).toBe('image');
  }
  const publication = (await admin.api.status(journey.displayId)).desired?.publicationId;
  for (const row of detail.rows) {
    expect(row['publication_id']).toBe(publication);
    expect(row['zone']).toBe('0');
    expect(Number(row['duration_ms'])).toBeGreaterThan(0);
    expect(Number(row['duration_ms'])).toBeLessThanOrEqual(300_000);
    expect(['completed', 'running', 'cut', 'failed']).toContain(row['end']);
    // `server`, or the clock's reading marked uncertain (the outage's load).
    expect(['server', 'device;uncertain', 'floor;uncertain']).toContain(row['time_source']);
    expect(row['time_zone']).toBe(report.screens[0]?.display.timeZone);
  }
  // Every figure of the page, per item, is the sum of the files' rows for it.
  for (const row of rows) {
    const id = row.item?.id ?? '';
    const isItem = (r: Record<string, string>) => r['item_id'] === id;
    expect(sumOf(summary.rows, 'plays', isItem), `summary plays of ${id}`).toBe(row.plays);
    expect(sumOf(summary.rows, 'duration_ms', isItem), `summary time of ${id}`).toBe(
      row.onScreenMs,
    );
    expect(sumOf(summary.rows, 'emergency_ms', isItem)).toBe(row.obscuredMs.emergency);
    expect(sumOf(summary.rows, 'slate_ms', isItem)).toBe(row.obscuredMs.slate);
    expect(sumOf(summary.rows, 'hidden_ms', isItem)).toBe(row.obscuredMs.hidden);
    const counted = (r: Record<string, string>) => isItem(r) && r['obscured'] === 'none';
    expect(sumOf(detail.rows, 'plays', counted), `detail plays of ${id}`).toBe(row.plays);
    expect(sumOf(detail.rows, 'duration_ms', counted), `detail time of ${id}`).toBe(row.onScreenMs);
    expect(
      sumOf(detail.rows, 'duration_ms', (r) => isItem(r) && r['obscured'] === 'emergency'),
    ).toBe(row.obscuredMs.emergency);
    expect(sumOf(summary.rows, 'uncertain_records', isItem)).toBe(row.uncertainRecords);
    expect(
      detail.rows.filter((r) => counted(r) && r['time_source']?.endsWith(';uncertain')).length,
    ).toBe(row.uncertainRecords);
    expect(summary.rows.find(isItem)?.['item_name']).toBe(row.item?.name);
  }
  // The detail file has one row per stored record.
  expect(detail.rows.length).toBe((await storedTotals(orgId, journey.displayId)).records);
});

test('a screen whose player never reported says so, and the empty states read as section 8.2 asks', async () => {
  const { journey, silent } = screens;
  const page = admin.page;
  // Only a screen that never reported: its note, and no "nothing logged" to repeat it.
  const alone = await openReport(page, aroundToday(silent.displayId));
  expect(alone.rows).toEqual([]);
  expect(alone.screens.map((s) => [s.display.id, s.everReported])).toEqual([
    [silent.displayId, false],
  ]);
  const silentNote = page.getByTestId(`playback-screen-note-${silent.displayId}`);
  await expect(silentNote).toContainText(silent.name);
  await expect(silentNote).toContainText('This player has not reported playback.');
  await expect(silentNote).toContainText(
    'A player running in a browser starts to report when its page is reloaded.',
  );
  await expect(page.getByText('No playback was logged in this period.')).toHaveCount(0);

  // With a screen that did report: its rows, and the note for the other one only.
  const both = await openReport(page, aroundToday(journey.displayId, silent.displayId));
  expect(both.rows.length).toBeGreaterThan(0);
  await expect(page.getByTestId(`playback-screen-note-${silent.displayId}`)).toBeVisible();
  await expect(page.getByTestId(`playback-screen-note-${journey.displayId}`)).toHaveCount(0);
  await expect(page.getByTestId(`playback-screen-${journey.displayId}`)).toBeVisible();

  // A screen that reported, over days with nothing logged: the empty state.
  const from = localDate(-60);
  const to = localDate(-40);
  const empty = await openReport(
    page,
    `period=custom&from=${from}&to=${to}&${screensQuery(journey.displayId)}`,
  );
  expect(empty.rows).toEqual([]);
  expect(empty.screens[0]?.everReported).toBe(true);
  await expect(
    page.getByRole('heading', { name: 'No playback was logged in this period.' }),
  ).toBeVisible();
  await expect(page.getByTestId('playback-screen-notes')).toHaveCount(0);
});

test('decision A: the Owner, the Editor and the Viewer open the report and see the same figures as the Admin', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const { journey } = screens;
  const reference = await journeyReport(admin.api);
  for (const role of ['viewer', 'editor', 'operator'] as const) {
    const member = await operatorSession(browser, role);
    try {
      const report = await openReport(member.page, aroundToday(journey.displayId));
      expect(report.rows, role).toEqual(reference.rows);
      await expect(pageHeading(member.page, 'Playback report')).toBeVisible();
      await expectPageShows(member.page, report);
      await expect(
        member.page.getByRole('button', { name: 'Download summary (CSV)' }),
      ).toBeVisible();
    } finally {
      await member.context.close();
    }
  }
});

test('another organisation sees nothing of it: its report lists none of these screens or items, and asking by id, alone or beside its own screen, is the 404 of an unknown screen', async () => {
  const { journey } = screens;
  const page = otherOrg.page;
  // A screen of its own, so a request can name one of each.
  const own = await otherOrg.api.createDisplay({
    name: `ZZ play other org ${runId}`,
    canvas: { width: 1920, height: 1080 },
  });
  const theirs = await openReport(page, aroundToday());
  const ids = theirs.screens.map((s) => s.display.id);
  expect(ids).toContain(own.id);
  for (const screen of Object.values(screens)) expect(ids).not.toContain(screen.displayId);
  for (const row of theirs.rows) {
    expect([imageA.id, imageB.id]).not.toContain(row.item?.id);
  }
  expect(await page.getByTestId('playback-page').innerText()).not.toContain(
    `ZZ play journey ${runId}`,
  );

  const ask = async (displayIds: readonly string[], path: string, kind?: string) => {
    const params = new URLSearchParams({ from: localDate(-1), to: localDate(1) });
    for (const id of displayIds) params.append('displayId', id);
    if (kind !== undefined) params.set('kind', kind);
    const response = await otherOrg.api.get(`${path}?${params.toString()}`);
    if (response.ok()) return { status: response.status() };
    const body = (await response.json()) as { error?: { code: string; message: string } };
    return { status: response.status(), code: body.error?.code, message: body.error?.message };
  };
  const unknown = { status: 404, code: 'not_found', message: 'The screen was not found.' };
  const asks: [string, string | undefined][] = [
    ['/api/reports/playback', undefined],
    ['/api/reports/playback/export', 'summary'],
    ['/api/reports/playback/export', 'detail'],
  ];
  for (const [path, kind] of asks) {
    const what = `${path} ${kind ?? ''}`;
    expect(await ask([randomUUID()], path, kind), what).toEqual(unknown);
    expect(await ask([journey.displayId], path, kind), what).toEqual(unknown);
    expect(await ask([own.id, journey.displayId], path, kind), what).toEqual(unknown);
    // Its own screen alone is answered, as the control.
    expect((await ask([own.id], path, kind)).status, what).toBe(200);
  }
  // The page asked for this organisation's screen: the error, never a figure.
  const answer = page.waitForResponse((r) => r.url().includes('/api/reports/playback?'));
  await page.goto(`${PORTAL_URL}/reports/playback?${aroundToday(journey.displayId)}`);
  expect((await answer).status()).toBe(404);
  await expect(page.getByText('The playback report could not be loaded')).toBeVisible();
  expect(await page.getByTestId('playback-page').innerText()).not.toContain(
    `ZZ play journey ${runId}`,
  );
});

test('the form refuses more than 31 days for several screens and more than 93 for one before asking, accepts 93 for one, and the screen page’s "Playback report" link opens the report for that screen', async () => {
  const { journey, silent } = screens;
  const page = admin.page;
  await openReport(page, aroundToday(journey.displayId, silent.displayId));
  const asked: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/reports/playback?')) asked.push(request.url());
  });
  // The page opened on "Custom dates", yesterday to tomorrow; 45 days back makes 47.
  await expect(page.getByLabel('Period')).toHaveValue('custom');
  await page.getByTestId('playback-from').fill(localDate(-45));
  const message =
    'A report for all screens or several screens can cover up to 31 days. This period is 47 days long. A report for one screen can cover up to 93 days.';
  await expect(page.getByTestId('playback-blocked')).toHaveText(`No report is shown. ${message}`);
  // The same words under the date field, as its error.
  await expect(page.getByText(message, { exact: true }).first()).toBeVisible();
  await expect(page.getByTestId(`playback-screen-${journey.displayId}`)).toHaveCount(0);
  expect(asked.filter((url) => url.includes(`from=${localDate(-45)}`))).toEqual([]);

  await page.goto(`${PORTAL_URL}/screens/${journey.displayId}`);
  await expect(pageHeading(page, journey.name)).toBeVisible();
  const answer = page.waitForResponse((r) => r.url().includes('/api/reports/playback?'));
  await page.getByRole('link', { name: 'Playback report' }).click();
  await expect(page).toHaveURL(`${PORTAL_URL}/reports/playback?screen=${journey.displayId}`);
  const linked = await answer;
  expect(linked.status()).toBe(200);
  // The default period ends on the browser's today, which need not hold the site's today (see
  // aroundToday), so the figures are checked below; here, that the report is this screen's.
  const linkedReport = (await linked.json()) as PlaybackReportResponse;
  expect(linkedReport.screens.map((s) => [s.display.id, s.everReported])).toEqual([
    [journey.displayId, true],
  ]);
  await expect(page.getByTestId('playback-screens')).toHaveText(journey.name);

  // One screen: 94 days are refused in the form, 93 are asked for and shown. The dates start
  // from yesterday to tomorrow, so one change of the form makes each range, and only the second
  // is a request. (Each change of the filter is a request, and the API answers a member's third
  // report request while two still run with 429; that is reported with this file.)
  await openReport(page, aroundToday(journey.displayId));
  asked.length = 0;
  await page.getByTestId('playback-from').fill(localDate(-92));
  const oneScreen = 'A report for one screen can cover up to 93 days. This period is 94 days long.';
  await expect(page.getByTestId('playback-blocked')).toHaveText(`No report is shown. ${oneScreen}`);
  await expect(page.getByTestId(`playback-screen-${journey.displayId}`)).toHaveCount(0);
  expect(asked.filter((url) => url.includes(`from=${localDate(-92)}`))).toEqual([]);
  const wide = page.waitForResponse(
    (r) => r.url().includes('/api/reports/playback?') && r.url().includes(`from=${localDate(-91)}`),
  );
  await page.getByTestId('playback-from').fill(localDate(-91));
  const wideAnswer = await wide;
  expect(wideAnswer.status()).toBe(200);
  expect(wideAnswer.url()).toContain(`to=${localDate(1)}`);
  await expect(page.getByTestId('playback-blocked')).toHaveCount(0);
  await expect(page.getByTestId(`playback-screen-${journey.displayId}`)).toBeVisible();
});

test('a player whose play batches all fail keeps playing and heartbeating against the same server, and the report says it has not reported', async () => {
  test.setTimeout(240_000);
  const { failing } = screens;
  // It tried to send at least once, and none of its batches arrived.
  await expect
    .poll(() => droppedBatches, { timeout: 120_000, message: 'a batch dropped at the edge' })
    .toBeGreaterThan(0);
  expect(failing.posts.filter((p) => p.status !== 0)).toEqual([]);
  expect((await storedTotals(orgId, failing.displayId)).batches).toBe(0);

  const since = Date.now();
  await waitForBeat(failing.beats, 'an accepted heartbeat', since, (beat) => beat.status === 200);
  await expectPhase(failing.page, 'playing');
  await waitForLayer(
    failing.page,
    'its content, still changing',
    (info) => info.assetId === imageA.id,
    2 * HOLD_MS + 5_000,
  );
  await waitForLayer(
    failing.page,
    'its other image',
    (info) => info.assetId === imageB.id,
    2 * HOLD_MS + 5_000,
  );
  const status = await admin.api.status(failing.displayId);
  expect(status.desired?.publicationId).toBeTruthy();

  const report = await openReport(admin.page, aroundToday(failing.displayId));
  expect(report.rows).toEqual([]);
  expect(report.screens[0]?.everReported).toBe(false);
  await expect(admin.page.getByTestId(`playback-screen-note-${failing.displayId}`)).toContainText(
    'This player has not reported playback.',
  );
  // The journey screen's page is away by now; the two still open saw no violation.
  for (const screen of [screens.silent, failing]) {
    expect(await cspViolations(screen.page), screen.label).toEqual([]);
  }
});
