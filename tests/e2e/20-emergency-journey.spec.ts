/**
 * Emergency messages end to end (CMS-14, build step 8; docs/portal-v2/stage-c-emergency.md
 * sections 4 to 7; acceptance scenario E2E-01). Everything is the real stack: Keycloak sign-in,
 * the API process with its default heartbeat interval (15 s; the e2e API sets no
 * LIMIT_HEARTBEAT_INTERVAL_SECONDS), the production player build in its own browser context per
 * screen, and the production portal. No operator or player route is answered by this file, with
 * one named exception: the old-player test refuses the player's heartbeats of version 2 and later
 * at the network edge, as an API without them does, so that the player (0.6.0 and later) falls
 * back to the version 1 reports a 0.5.0 player sends; its version 1 reports reach the real API.
 *
 * The overlay is read from the player's own `#emergency` layer by a MutationObserver installed
 * before the page's scripts run (support/emergency.ts), so each time is the DOM change itself.
 * Latency is measured from the moment the operator route's 201 (or the clear's 200) arrived here,
 * which is after its transaction committed, to that change; on one machine the page and this
 * process read the same clock. The figures go to the report's annotations and to
 * `emergency-latency.json` under the evidence directory; the test asserts only a generous bound.
 *
 * The expiry cases move a message's expiry close with the migrator (the shortest a sender may
 * pick is 15 minutes): `expireIn`. The organisation may send 20 messages an hour, and the e2e
 * database is rebuilt for every run; this file sends 17.
 *
 * Proven at the integration level and not repeated here (apps/api/test/emergency.integration.test.ts,
 * emergency-heartbeat.integration.test.ts): a false acknowledgement is stored as none (a forged
 * report would need the real player's credential and sequence numbers, and would race it), the
 * hourly limit refuses and audits (twenty triggers would use up the organisation's hour for the
 * rest of this file), the refusal audit rows, idempotency and the revocation window.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { encodePng, type Rgb } from '../support/png.ts';
import { operatorSession, type OperatorSession } from './support/contexts.ts';
import {
  clearMessage,
  everShownSince,
  expireIn,
  layerChanges,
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
  capturePixels,
  elementBox,
  expectPhase,
  layerInfo,
  observePlayback,
  openPlayer,
  pairingCode,
  readRecord,
  waitForLayer,
} from './support/player.ts';
import { cspViolations, notifications, pageHeading, watchCspViolations } from './support/portal.ts';
import { API_URL, evidenceDir, PORTAL_URL } from './support/stack.ts';

test.describe.configure({ mode: 'serial' });

const runId = randomUUID().slice(0, 8);
/** The content every screen of organisation A plays: one solid colour, easy to find in pixels. */
const CONTENT_RGB: Rgb = [20, 160, 70];
/**
 * E2E-01 asks for 5 minutes; the design derives about 17 s. Generous, so CI never flakes on it,
 * and below the 60 s the waits allow, so a regression to 45 s fails here rather than as a timeout.
 */
const LATENCY_BOUND_MS = 45_000;
/** The design's derived worst case (section 5.3): 16.5 s and a round trip. */
const DERIVED_WORST_MS = 17_000;
/** How many trigger-and-clear rounds the latency test runs, over three players each. */
const LATENCY_ROUNDS = 8;
/** Seed of the latency test's waits (`mulberry32`). */
const LATENCY_SEED = 20_261_207;

/** A small seeded generator, as in apps/player-web/src/core/playback.test.ts. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

interface Screen {
  readonly label: string;
  readonly name: string;
  readonly context: BrowserContext;
  readonly page: Page;
  readonly beats: Beat[];
  displayId: string;
  publicationId: string;
}

let admin: OperatorSession;
let otherOrg: OperatorSession;
let orgId = '';
let image: MediaItem;
let playlistId = '';
/** P1 to P3: heartbeat version 4 players with content. P4: falls back to version 1. */
const screens = {} as Record<'p1' | 'p2' | 'p3' | 'p4' | 'other', Screen>;
/** Every message this file sent in organisation A, to clear what is still up at the end. */
const sentIds: string[] = [];
/** Figures measured by the other tests, written out with the latency test's at the end. */
const measured: Record<string, number[]> = {};
/** The latency test's figures. */
let latencyReport: Record<string, unknown> | null = null;

/** Writes everything measured to `emergency-latency.json` and prints it. */
function writeLatencyReport(): void {
  const report = { measuredAt: new Date().toISOString(), ...latencyReport, other: measured };
  mkdirSync(evidenceDir, { recursive: true });
  writeFileSync(
    join(evidenceDir, 'emergency-latency.json'),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  console.log(`emergency latency: ${JSON.stringify(report)}`);
}

function note(kind: string, ms: number): void {
  (measured[kind] ??= []).push(ms);
  test.info().annotations.push({ type: `emergency-latency ${kind}`, description: `${ms} ms` });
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
  const beats = recordBeats(page);
  const name = `ZZ emg ${label} ${runId}`;
  const { id } = await api.createDisplay({ name, canvas: { width: 1920, height: 1080 } });
  await openPlayer(page);
  expect((await api.claim(id, await pairingCode(page))).status()).toBe(200);
  await expectPhase(page, 'idle');
  return { label, name, context, page, beats, displayId: id, publicationId: '' };
}

/** Publishes the content playlist to the screen and waits until it plays. */
async function giveContent(screen: Screen): Promise<void> {
  const { publicationId } = await admin.api.publish(playlistId, screen.displayId);
  screen.publicationId = publicationId;
  await expect
    .poll(
      async () =>
        (await readRecord<{ manifest: { publicationId: string } }>(screen.page, 'activeVersion'))
          ?.manifest.publicationId,
      { timeout: 90_000 },
    )
    .toBe(publicationId);
  await waitForLayer(screen.page, 'the content image', (info) => info.assetId === image.id);
  await expectPhase(screen.page, 'playing');
}

function near(actual: Rgb, expected: Rgb, tolerance = 16): boolean {
  return actual.every((value, index) => Math.abs(value - (expected[index] ?? 0)) <= tolerance);
}

/**
 * While a message is up: the overlay covers the content rectangle, the content image is still the
 * one playing underneath (never paused, re-pushed or swapped), and the centre of the screen is not
 * the content's colour.
 */
async function expectCoveringContent(screen: Screen, heading: string): Promise<void> {
  const page = screen.page;
  await expect(page.getByTestId('emergency')).toBeVisible();
  await expect(page.getByTestId('emergency')).toContainText(heading);
  const box = await page.evaluate(() => {
    const rect = document.querySelector('#emergency .emergency-box')?.getBoundingClientRect();
    return rect === undefined
      ? null
      : { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  });
  const content = await elementBox(page, 'content');
  expect(box, 'the message box').not.toBeNull();
  if (box === null) return;
  expect(box.x).toBeLessThanOrEqual(content.x + 1);
  expect(box.y).toBeLessThanOrEqual(content.y + 1);
  expect(box.x + box.width).toBeGreaterThanOrEqual(content.x + content.width - 1);
  expect(box.y + box.height).toBeGreaterThanOrEqual(content.y + content.height - 1);
  const under = await layerInfo(page);
  expect(under?.assetId, 'the content still plays under the message').toBe(image.id);
  const active = await readRecord<{ manifest: { publicationId: string } }>(page, 'activeVersion');
  expect(active?.manifest.publicationId).toBe(screen.publicationId);
  const pixel = await capturePixels(page);
  const centre = pixel(320, 180);
  expect(near(centre, CONTENT_RGB), `centre ${centre.join(',')} is covered`).toBe(false);
}

/** After a message: no overlay, the same publication, only the content image, its colour on screen. */
async function expectExactlyContent(screen: Screen): Promise<void> {
  const page = screen.page;
  await expect(page.getByTestId('emergency')).toBeHidden();
  const active = await readRecord<{ manifest: { publicationId: string } }>(page, 'activeVersion');
  expect(active?.manifest.publicationId, 'the publication was never changed').toBe(
    screen.publicationId,
  );
  const watched = await observePlayback(page, 3_000);
  expect(watched.sequence).toEqual([image.id]);
  expect(watched.blankSamples, `blank samples of ${watched.samples}`).toBe(0);
  const pixel = await capturePixels(page);
  const centre = pixel(320, 180);
  expect(near(centre, CONTENT_RGB), `centre ${centre.join(',')} is the content`).toBe(true);
  await expectPhase(page, 'playing');
}

async function setOffline(screen: Screen, offline: boolean): Promise<number> {
  await screen.context.setOffline(offline);
  return Date.now();
}

/** A heartbeat of `screen` that failed for the network at or after `since`. */
function failedBeat(screen: Screen, what: string, since: number): Promise<Beat> {
  return waitForBeat(screen.beats, what, since, (beat) => beat.status === 0, 120_000);
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(600_000);
  admin = await operatorSession(browser, 'admin');
  otherOrg = await operatorSession(browser, 'secondOrgOperator');
  const session = await admin.api.session();
  if (session.organization === undefined) throw new Error('the Admin has no organisation');
  orgId = session.organization.id;
  const mark = Buffer.from(runId, 'utf8');
  const png = encodePng(64, 36, (x, y) =>
    y === 35 && x < mark.length ? [CONTENT_RGB[0], CONTENT_RGB[1], mark[x] ?? 0] : CONTENT_RGB,
  );
  image = await admin.api.uploadReady(`ZZ emg ${runId}.png`, 'image/png', png);
  const name = `ZZ emg ${runId}`;
  playlistId = (await admin.api.createPlaylist(name)).id;
  await admin.api.savePlaylist(playlistId, name, [
    { mediaId: image.id, durationMs: 60_000, fit: 'cover' },
  ]);

  for (const label of ['p1', 'p2', 'p3'] as const) {
    screens[label] = await newScreen(browser, label, admin.api);
  }
  // Refuses versions 4, 3 and 2 as an API without them does (400), from the player's first report;
  // the player then reports in version 1, which reaches the real API unchanged.
  screens.p4 = await newScreen(browser, 'p4', admin.api, async (context) => {
    await context.route(`${API_URL}/player/heartbeat`, async (route) => {
      const body = route.request().postDataJSON() as { schemaVersion?: number } | null;
      if ((body?.schemaVersion ?? 0) >= 2) {
        await route.fulfill({
          status: 400,
          json: { error: { code: 'validation_failed', message: 'Invalid request.' } },
        });
        return;
      }
      await route.continue();
    });
  });
  screens.other = await newScreen(browser, 'other org', otherOrg.api);
  for (const label of ['p1', 'p2', 'p3', 'p4'] as const) await giveContent(screens[label]);
});

test.afterAll(async () => {
  writeLatencyReport();
  for (const id of sentIds) {
    if ((await messageStatus(admin.api, id)) === 'active') await clearMessage(admin.api, id);
  }
  for (const screen of Object.values(screens)) await screen.context.close();
  await admin.context.close();
  await otherOrg.context.close();
});

test('E2E-01: an Admin sends from the portal to chosen screens, they cover their content and report it, and after the clear show exactly their content again', async () => {
  test.setTimeout(300_000);
  const { p1, p2, p3 } = screens;
  const heading = `ZZ evacuate ${runId}`;
  const page = admin.page;
  await page.goto(`${PORTAL_URL}/screens`);
  await expect(pageHeading(page, 'Screens')).toBeVisible();
  await page.getByTestId('emergency-send').click();
  const dialog = page.getByTestId('emergency-send-dialog');
  await expect(dialog).toBeVisible();
  await page.getByTestId('emergency-send-heading').fill(heading);
  await page.getByTestId('emergency-send-body').fill('Use the nearest exit.');
  await dialog.getByRole('radio', { name: 'Choose screens' }).check();
  await page.getByTestId('emergency-send-search').fill(runId);
  for (const screen of [p1, p2]) {
    await dialog.getByRole('checkbox', { name: new RegExp(screen.name) }).check();
  }
  await page.getByTestId('emergency-send-heading').press('Enter');
  await expect(page.getByTestId('emergency-send-screens')).toContainText('2 screens');
  const answer = page.waitForResponse(
    (response) =>
      response.url() === `${PORTAL_URL}/api/emergency-messages` &&
      response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Show on 2 screens' }).click();
  const response = await answer;
  const answeredAt = Date.now();
  expect(response.status()).toBe(201);
  const id = ((await response.json()) as { message: { id: string } }).message.id;
  sentIds.push(id);
  await expect(page).toHaveURL(new RegExp(`/emergency\\?message=${id}`));
  await expect(notifications(page).getByText('Emergency message sent')).toBeVisible();

  // Both chosen players cover their content; the third screen of the organisation does not.
  for (const screen of [p1, p2]) {
    const shownAt = await waitForShown(screen.page, heading, answeredAt - 1_000);
    note('journey show (portal)', shownAt - answeredAt);
    await expectCoveringContent(screen, heading);
  }
  // Two such answers after the trigger: the first may have been read before it committed.
  const answeredWithField = (beat: Beat) =>
    beat.at >= answeredAt && beat.status === 200 && beat.hasEmergencyKey;
  await waitForBeat(
    p3.beats,
    'two answers with the emergency field to the screen not chosen',
    answeredAt,
    () => p3.beats.filter(answeredWithField).length >= 2,
  );
  for (const beat of p3.beats.filter(answeredWithField)) expect(beat.emergencyId).toBeNull();
  expect(await everShownSince(p3.page, answeredAt - 1_000)).toBe(false);

  // The status page: "reported showing" from the players' own reports (it refreshes itself).
  for (const screen of [p1, p2]) {
    await expect(
      page.getByTestId(`emergency-screen-${screen.displayId}`).getByText('Reported showing'),
    ).toBeVisible({ timeout: 60_000 });
  }
  await expect(page.getByTestId('emergency-detail-summary')).toContainText(
    'Reported showing on 2 of 2 screens',
  );
  // "Audit shows who did it": the trigger is recorded with the Admin as actor and no text.
  const self = (await (await admin.api.get('/api/session')).json()) as {
    user: { membershipId: string; role: string };
  };
  expect(self.user.role).toBe('admin');
  const audit = (await (await admin.api.get('/api/audit?category=emergency&limit=50')).json()) as {
    items: { action: string; result: string; objectId: string | null; actorId: string | null }[];
  };
  const triggerRow = audit.items.find(
    (item) => item.action === 'emergency.trigger' && item.objectId === id,
  );
  expect(triggerRow?.result).toBe('success');
  expect(triggerRow?.actorId).toBe(self.user.membershipId);
  expect(JSON.stringify(audit)).not.toContain(heading);

  // The Admin clears from the status page, after its own confirmation.
  await page.getByTestId('emergency-detail-clear').click();
  const cleared = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/api/emergency-messages/${id}/clear`) && r.request().method() === 'POST',
  );
  await page.getByTestId('emergency-clear-dialog-confirm').click();
  expect((await cleared).status()).toBe(200);
  const clearedAt = Date.now();
  await expect(notifications(page).getByText('Emergency message cleared')).toBeVisible();
  for (const screen of [p1, p2]) {
    const hiddenAt = await waitForHidden(screen.page, clearedAt - 1_000);
    note('journey clear (portal)', hiddenAt - clearedAt);
    await expectExactlyContent(screen);
  }
  expect(await messageStatus(admin.api, id)).toBe('cleared');
  const after = (await (await admin.api.get('/api/audit?category=emergency&limit=50')).json()) as {
    items: { action: string; result: string; objectId: string | null; actorId: string | null }[];
  };
  const clearRow = after.items.find(
    (item) => item.action === 'emergency.clear' && item.objectId === id,
  );
  expect(clearRow?.result).toBe('success');
  expect(clearRow?.actorId).toBe(self.user.membershipId);
});

test('E2E-01 with expiry: a message that runs out leaves the screen showing exactly its content', async () => {
  const { p1 } = screens;
  const heading = `ZZ expiry ${runId}`;
  const sent = await sendMessage(admin.api, {
    heading,
    target: { scope: 'screens', displayIds: [p1.displayId] },
  });
  sentIds.push(sent.id);
  await waitForShown(p1.page, heading, sent.answeredAt - 1_000);
  await expectCoveringContent(p1, heading);

  await expireIn(orgId, sent.id, 5);
  const expiresAt = Date.now() + 5_000;
  const hiddenAt = await waitForHidden(p1.page, sent.answeredAt);
  // Not before its expiry (the clocks are one machine's), and within a heartbeat of it.
  expect(hiddenAt).toBeGreaterThanOrEqual(expiresAt - 1_000);
  expect(hiddenAt).toBeLessThanOrEqual(expiresAt + DERIVED_WORST_MS + 3_000);
  note('expiry to off screen', hiddenAt - expiresAt);
  await expectExactlyContent(p1);
  expect(await messageStatus(admin.api, sent.id)).toBe('expired');
});

test(`latency: ${LATENCY_ROUNDS} rounds of trigger and clear over three players, measured from the 201 and the 200 to the overlay`, async () => {
  test.setTimeout(LATENCY_ROUNDS * 120_000);
  const players = [screens.p1, screens.p2, screens.p3];
  const show: number[] = [];
  const hide: number[] = [];
  /** From the overlay on screen to the server's answer to the report that names it. */
  const reported: number[] = [];
  // A player reports 2 s after its overlay changes, so without a wait each trigger and clear
  // would land at the same point of the heartbeat cycle as the round before. Each wait is drawn
  // uniformly from 0 to 17 s (one interval and its spread) by a generator seeded here, so a run
  // can be repeated. The three players keep a fixed offset from each other (each shifts by the
  // same 2 s per change), so a round gives one phase point seen three ways, not three
  // independent samples. The waits synchronise nothing: every observation waits on its own
  // condition.
  const random = mulberry32(LATENCY_SEED);
  const scatter = (page: Page) => page.waitForTimeout(Math.floor(random() * 17_000));
  for (let round = 0; round < LATENCY_ROUNDS; round += 1) {
    const heading = `ZZ latency ${String(round + 1)} ${runId}`;
    await scatter(admin.page);
    const sent = await sendMessage(admin.api, {
      heading,
      target: { scope: 'screens', displayIds: players.map((p) => p.displayId) },
    });
    sentIds.push(sent.id);
    for (const player of players) {
      const shownAt = await waitForShown(player.page, heading, sent.sentAt);
      show.push(shownAt - sent.answeredAt);
      const ack = await waitForBeat(
        player.beats,
        'the report naming the message',
        sent.sentAt,
        (beat) => beat.status === 200 && beat.acknowledged === sent.id,
      );
      reported.push(ack.at - shownAt);
    }
    await scatter(admin.page);
    const clearedAt = await clearMessage(admin.api, sent.id);
    for (const player of players) {
      hide.push((await waitForHidden(player.page, clearedAt - 1_000)) - clearedAt);
    }
  }
  // The interval in force: what the server's answers said, and the regular gaps the players kept
  // (answers in order of arrival; the reports sent 2 s after a change are left out).
  const intervals = new Set(
    players.flatMap((p) => p.beats.map((b) => b.nextHeartbeatInMs).filter((v) => v !== null)),
  );
  const gaps = players.flatMap((p) => {
    const answered = p.beats
      .filter((b) => b.status === 200)
      .map((b) => b.at)
      .sort((a, b) => a - b);
    return answered
      .slice(1)
      .map((at, i) => at - (answered[i] ?? at))
      .filter((gap) => gap > 5_000);
  });
  const report = {
    rounds: LATENCY_ROUNDS,
    players: players.length,
    seed: LATENCY_SEED,
    heartbeatIntervalMsFromServer: [...intervals],
    regularHeartbeatGapsMs: summarise(gaps),
    show: { ...summarise(show), samplesMs: show },
    clear: { ...summarise(hide), samplesMs: hide },
    reportedAfterShownMs: { ...summarise(reported), samplesMs: reported },
  };
  latencyReport = report;
  test.info().annotations.push({ type: 'emergency-latency', description: JSON.stringify(report) });
  // Not a failure: a sample over the derived worst case (16.5 s plus a round trip) is named in
  // the report, so a slower stack shows without making the test flaky.
  for (const ms of [...show, ...hide].filter((value) => value > DERIVED_WORST_MS)) {
    test.info().annotations.push({ type: 'over the derived worst case', description: `${ms} ms` });
  }

  expect([...intervals]).toEqual([15_000]);
  for (const ms of [...show, ...hide]) expect(ms).toBeLessThan(LATENCY_BOUND_MS);
  // The overlay never appears before the trigger was answered by more than a request's flight.
  for (const ms of show) expect(ms).toBeGreaterThan(-1_000);
});

test('a player offline when the message is sent shows it on reconnecting, while it is still active', async () => {
  test.setTimeout(300_000);
  const { p2 } = screens;
  const heading = `ZZ offline send ${runId}`;
  const offlineAt = await setOffline(p2, true);
  await failedBeat(p2, 'a heartbeat failing offline', offlineAt);
  const sent = await sendMessage(admin.api, {
    heading,
    target: { scope: 'screens', displayIds: [p2.displayId] },
  });
  sentIds.push(sent.id);
  // It tries again while offline and cannot learn of the message.
  await failedBeat(p2, 'a heartbeat failing after the trigger', sent.answeredAt);
  expect(await everShownSince(p2.page, offlineAt)).toBe(false);
  await expectPhase(p2.page, 'playing');

  const onlineAt = await setOffline(p2, false);
  const shownAt = await waitForShown(p2.page, heading, onlineAt, 150_000);
  note('reconnect to on screen', shownAt - onlineAt);
  await expectCoveringContent(p2, heading);
  const clearedAt = await clearMessage(admin.api, sent.id);
  await waitForHidden(p2.page, clearedAt - 1_000);
  await expectExactlyContent(p2);
});

test('a player offline when its message is cleared keeps it (rule 4), and shows nothing stale on reconnecting', async () => {
  test.setTimeout(300_000);
  const { p2 } = screens;
  const heading = `ZZ offline clear ${runId}`;
  const sent = await sendMessage(admin.api, {
    heading,
    target: { scope: 'screens', displayIds: [p2.displayId] },
  });
  sentIds.push(sent.id);
  await waitForShown(p2.page, heading, sent.answeredAt - 1_000);
  const offlineAt = await setOffline(p2, true);
  await failedBeat(p2, 'a heartbeat failing offline', offlineAt);
  const clearedAt = await clearMessage(admin.api, sent.id);
  await failedBeat(p2, 'a heartbeat failing after the clear', clearedAt);
  // The player cannot learn of the clear: the message stays until its own countdown.
  await expect(p2.page.getByTestId('emergency')).toContainText(heading);
  expect((await layerChanges(p2.page)).filter((c) => c.at >= offlineAt)).toEqual([]);

  const onlineAt = await setOffline(p2, false);
  const hiddenAt = await waitForHidden(p2.page, onlineAt, 150_000);
  note('reconnect after clear to off screen', hiddenAt - onlineAt);
  await expectExactlyContent(p2);
  await waitForBeat(
    p2.beats,
    'a later answer naming no message',
    hiddenAt + 1,
    (beat) => beat.status === 200 && beat.hasEmergencyKey && beat.emergencyId === null,
  );
  expect(await everShownSince(p2.page, hiddenAt + 1)).toBe(false);
});

test('offline, the countdown takes a message down at its expiry (rule 3), and on reconnecting nothing stale comes back', async () => {
  test.setTimeout(300_000);
  const { p3 } = screens;
  const heading = `ZZ countdown ${runId}`;
  const sent = await sendMessage(admin.api, {
    heading,
    target: { scope: 'screens', displayIds: [p3.displayId] },
  });
  sentIds.push(sent.id);
  await waitForShown(p3.page, heading, sent.answeredAt - 1_000);
  const shortenedAt = Date.now();
  await expireIn(orgId, sent.id, 30);
  // The player has been told the short time left; then the network goes.
  const told = await waitForBeat(
    p3.beats,
    'an answer naming the message with under 30 s left',
    shortenedAt,
    (beat) => beat.emergencyId === sent.id && (beat.remainingMs ?? Infinity) <= 30_000,
  );
  const offlineAt = await setOffline(p3, true);
  const remaining = told.remainingMs ?? 0;
  expect(remaining, 'still time left when the network went').toBeGreaterThan(
    offlineAt - told.at + 1_000,
  );
  const hiddenAt = await waitForHidden(p3.page, offlineAt, 60_000);
  // Taken down by the countdown: no answer arrived after the network went.
  expect(p3.beats.filter((b) => b.at > offlineAt && b.status !== 0)).toEqual([]);
  // The player counts from the send of that report, so it ends up to a round trip (and the event's
  // way to this process) before `told.at + remaining`; never much after it.
  expect(hiddenAt).toBeLessThanOrEqual(told.at + remaining + 1_500);
  expect(hiddenAt).toBeGreaterThanOrEqual(told.at + remaining - 3_000);
  note('countdown end vs expected end (offline)', hiddenAt - (told.at + remaining));
  await expectExactlyContent(p3);

  const onlineAt = await setOffline(p3, false);
  await waitForBeat(
    p3.beats,
    'an answer after reconnecting',
    onlineAt,
    (beat) => beat.status === 200 && beat.hasEmergencyKey && beat.emergencyId === null,
  );
  expect(await everShownSince(p3.page, hiddenAt + 1)).toBe(false);
  await expectExactlyContent(p3);
});

test('a restarted player shows no message until the server names it (rule 5), then shows it again', async () => {
  test.setTimeout(300_000);
  const { p1 } = screens;
  const heading = `ZZ restart ${runId}`;
  const sent = await sendMessage(admin.api, {
    heading,
    target: { scope: 'screens', displayIds: [p1.displayId] },
  });
  sentIds.push(sent.id);
  await waitForShown(p1.page, heading, sent.answeredAt - 1_000);

  // Restart offline: the shell, state and media come from the player's own stores.
  await setOffline(p1, true);
  await p1.page.reload();
  const reloadedAt = Date.now();
  await waitForLayer(p1.page, 'the content after the restart', (info) => info.assetId === image.id);
  await expectPhase(p1.page, 'playing');
  await failedBeat(p1, 'a heartbeat failing after the restart', reloadedAt);
  expect(await everShownSince(p1.page, 0), 'nothing until a reply names it').toBe(false);
  await expect(p1.page.getByTestId('emergency')).toBeHidden();

  const onlineAt = await setOffline(p1, false);
  const shownAt = await waitForShown(p1.page, heading, onlineAt, 150_000);
  note('restart, reconnect to on screen', shownAt - onlineAt);
  await expectCoveringContent(p1, heading);
  const clearedAt = await clearMessage(admin.api, sent.id);
  await waitForHidden(p1.page, clearedAt - 1_000);
  await expectExactlyContent(p1);
});

test('a heartbeat version 1 player keeps playing, never shows the message, and the portal marks it "Player too old"', async () => {
  test.setTimeout(300_000);
  const { p1, p4 } = screens;
  const heading = `ZZ old player ${runId}`;
  // It reports in version 1 to the real API, which answers in version 1.
  const v1 = await waitForBeat(
    p4.beats,
    'an accepted version 1 report',
    0,
    (beat) => beat.version === 1 && beat.status === 200,
  );
  expect(v1.hasEmergencyKey).toBe(false);

  const sent = await sendMessage(admin.api, {
    heading,
    target: { scope: 'screens', displayIds: [p1.displayId, p4.displayId] },
  });
  sentIds.push(sent.id);
  // The same message reaches the version 4 player: the positive control.
  await waitForShown(p1.page, heading, sent.answeredAt - 1_000);
  // Two version 1 reports answered after the trigger, neither naming a message.
  await waitForBeat(
    p4.beats,
    'a second version 1 answer after the trigger',
    sent.answeredAt,
    (beat) =>
      beat.version === 1 &&
      beat.status === 200 &&
      p4.beats.filter((b) => b.at >= sent.answeredAt && b.version === 1 && b.status === 200)
        .length >= 2,
  );
  for (const beat of p4.beats.filter((b) => b.at >= sent.answeredAt && b.status === 200)) {
    expect(beat.version).toBe(1);
    expect(beat.hasEmergencyKey).toBe(false);
  }
  expect(await everShownSince(p4.page, 0)).toBe(false);
  expect((await layerInfo(p4.page))?.assetId, 'it keeps playing its content').toBe(image.id);
  await expectPhase(p4.page, 'playing');

  const page = admin.page;
  await page.goto(`${PORTAL_URL}/emergency?message=${sent.id}`);
  await expect(
    page
      .getByTestId(`emergency-screen-${p4.displayId}`)
      .getByText('Player too old', { exact: true }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(
    page.getByTestId(`emergency-screen-${p1.displayId}`).getByText('Reported showing'),
  ).toBeVisible({ timeout: 60_000 });
  const clearedAt = await clearMessage(admin.api, sent.id);
  await waitForHidden(p1.page, clearedAt - 1_000);
});

test('an Editor and a Viewer see an active message but cannot send or clear one, in the portal or by a direct request', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { p3 } = screens;
  const heading = `ZZ roles ${runId}`;
  const sent = await sendMessage(admin.api, {
    heading,
    target: { scope: 'screens', displayIds: [p3.displayId] },
  });
  sentIds.push(sent.id);
  for (const role of ['editor', 'viewer'] as const) {
    const member = await operatorSession(browser, role);
    try {
      const page = member.page;
      await page.goto(`${PORTAL_URL}/screens`);
      await expect(pageHeading(page, 'Screens')).toBeVisible();
      const banner = page.getByRole('region', { name: 'Active emergency messages' });
      await expect(banner.getByText(`Emergency message active: ${heading}`)).toBeVisible();
      await expect(page.getByTestId('emergency-send')).toHaveCount(0);
      await expect(banner.getByRole('button', { name: /^Clear now/ })).toHaveCount(0);
      await page.goto(`${PORTAL_URL}/dashboard`);
      await expect(pageHeading(page, 'Dashboard')).toBeVisible();
      await expect(page.getByTestId('emergency-send')).toHaveCount(0);
      await page.goto(`${PORTAL_URL}/emergency?message=${sent.id}`);
      await expect(page.getByTestId(`emergency-detail-${sent.id}`)).toBeVisible();
      await expect(page.getByTestId('emergency-detail-clear')).toHaveCount(0);

      const trigger = await member.api.post(
        '/api/emergency-messages',
        {
          severity: 'emergency',
          content: { type: 'text', heading: `ZZ ${role} ${runId}`, body: '' },
          durationMinutes: 15,
          target: { scope: 'screens', displayIds: [p3.displayId] },
        },
        { 'idempotency-key': randomUUID() },
      );
      expect(trigger.status(), `${role} trigger`).toBe(403);
      const clear = await member.api.post(`/api/emergency-messages/${sent.id}/clear`, {});
      expect(clear.status(), `${role} clear`).toBe(403);
    } finally {
      await member.context.close();
    }
  }
  expect(await messageStatus(admin.api, sent.id)).toBe('active');
  await expect(p3.page.getByTestId('emergency')).toContainText(heading);
  const list = (await (await admin.api.get('/api/emergency-messages')).json()) as {
    active: { content: { heading: string } }[];
  };
  expect(list.active.map((m) => m.content.heading)).toEqual([heading]);
  const clearedAt = await clearMessage(admin.api, sent.id);
  await waitForHidden(p3.page, clearedAt - 1_000);
});

test('another organisation’s screen answers 404 as an unknown one does, and its player never shows a message of this organisation', async () => {
  test.setTimeout(300_000);
  const { p1, other } = screens;
  const messageIds = async (): Promise<string[]> => {
    const body = (await (await admin.api.get('/api/emergency-messages')).json()) as {
      active: { id: string }[];
      recent: { id: string }[];
    };
    return [...body.active, ...body.recent].map((m) => m.id).sort();
  };
  const before = await messageIds();
  const attempt = async (displayIds: readonly string[]) => {
    const response = await admin.api.post(
      '/api/emergency-messages',
      {
        severity: 'emergency',
        content: { type: 'text', heading: `ZZ foreign ${runId}`, body: '' },
        durationMinutes: 15,
        target: { scope: 'screens', displayIds },
      },
      { 'idempotency-key': randomUUID() },
    );
    const body = (await response.json()) as { error?: { code: string; message: string } };
    return { status: response.status(), code: body.error?.code, message: body.error?.message };
  };
  const unknown = await attempt([randomUUID()]);
  expect(unknown).toEqual({
    status: 404,
    code: 'not_found',
    message: 'The screen was not found.',
  });
  expect(await attempt([other.displayId])).toEqual(unknown);
  expect(await attempt([p1.displayId, other.displayId])).toEqual(unknown);
  expect(await messageIds()).toEqual(before);

  // A message to every screen of organisation A: its own player shows it; the other's never.
  const heading = `ZZ all screens ${runId}`;
  const sent = await sendMessage(admin.api, { heading, target: { scope: 'all' } });
  sentIds.push(sent.id);
  for (const label of ['p1', 'p2', 'p3'] as const) {
    await waitForShown(screens[label].page, heading, sent.answeredAt - 1_000);
  }
  await waitForBeat(
    other.beats,
    'two version 4 answers to the other organisation’s player after the trigger',
    sent.answeredAt,
    () =>
      other.beats.filter((b) => b.at >= sent.answeredAt && b.status === 200 && b.hasEmergencyKey)
        .length >= 2,
  );
  for (const beat of other.beats.filter((b) => b.at >= sent.answeredAt && b.status === 200)) {
    expect(beat.version).toBe(4);
    expect(beat.hasEmergencyKey).toBe(true);
    expect(beat.emergencyId).toBeNull();
  }
  expect(await everShownSince(other.page, 0)).toBe(false);
  const theirs = (await (await otherOrg.api.get('/api/emergency-messages')).json()) as {
    active: unknown[];
  };
  expect(theirs.active).toEqual([]);
  const clearedAt = await clearMessage(admin.api, sent.id);
  for (const label of ['p1', 'p2', 'p3'] as const) {
    await waitForHidden(screens[label].page, clearedAt - 1_000);
  }
});

test('no player saw a Content-Security-Policy violation while showing messages', async () => {
  for (const screen of Object.values(screens)) {
    expect(await cspViolations(screen.page), screen.label).toEqual([]);
  }
});
