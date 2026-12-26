/**
 * ENT-01 (docs/acceptance-tests.md), its simulator half: "Locked, warned, then held; renewal brings
 * the screens back". One player shows a video publication of the second organisation while its
 * licence ends, the 30 days after the `ended` e-mail pass, the holding screen comes at 05:00,
 * and a renewal brings the video back from the player's own cache. One test per step of the row, each asserting that step's
 * expected result; screenshots and the measured times go to `evidenceDir` (licence-hold-*).
 *
 * The clock. Only the API's own clock is simulated: the API is stopped and started again with
 * another offset (support/simulated-clock.mjs), which is also one run of the licence job. The
 * database's now(), the staff tool and the player's browser keep the real clock, so the story runs
 * in the past and reaches the present at step 5: the hold day is yesterday in Sydney. Its 05:00,
 * when the hold starts, is passed with the API running, not by a restart. The player learns the
 * simulated time from two heartbeats in a row, as it learns any server's. Portal pages get the
 * same time from Playwright's clock, because the banner compares days with the browser's.
 *
 * Arranged as the migrator (support/licence.ts), because the product rightly offers no way:
 * - the yearly licence that ended 33 days ago: the staff tool's clock is real;
 * - the Editor of step 2: the seed gives this organisation an Owner alone;
 * - the change that swaps one holding screen for another (step 4): the API refuses to change a
 *   screen of a locked organisation, which step 2 asserts for this very change.
 * Done with the real clock before the story starts: the sign-ins, the upload (the worker's file
 * times), the screen, and the contact's confirmation through the e-mailed link.
 *
 * What this cannot show, left to the row's hardware half: a real TINNOX device and its screen
 * (this is the Chrome player in a 640 x 360 window), its local supervisor and cache on disk, and
 * 30 days that really pass, with the 15 minute runs of the licence job in between. "No blank frame"
 * is read from the page's elements before each frame it paints, with no change left unwatched
 * (expectChanges), not from the pixels of the screen: an element shown before it is painted would
 * pass here, and is for a person at the real screen. The video lasts 2 s: a new version is taken
 * between two items, so behind a long video the holding screen comes when that video ends.
 *
 * It runs last: `afterAll` starts the API with the real clock again and puts the organisation back.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type APIResponse, type BrowserContext, type Page } from '@playwright/test';
import { HEADERS } from '@tinnox/contracts';
import { holdFromOf } from '@tinnox/domain';
import { operatorSession, type OperatorSession } from './support/contexts.ts';
import {
  clearMessage,
  sendMessage,
  waitForShown,
  watchEmergencyLayer,
} from './support/emergency.ts';
import {
  dayText,
  ENDED_DAY,
  grantSeedLicence,
  HOLD,
  LAST_DAY,
  mailDay,
  mailTo,
  on,
  onlyMail,
  ORG,
  restartApiAt,
  setConfirmedContact,
  WORKING_HOURS,
} from './support/licence-hold.ts';
import { auditRows, lendEditor, setOnlyLicence, staffTool } from './support/licence.ts';
import { asMigrator } from './support/playback.ts';
import {
  capturePixels,
  drawnSince,
  expectPhase,
  mediaCaches,
  openPlayer,
  pairingCode,
  readRecord,
  waitForLayer,
  watchDrawn,
  type ActiveVersion,
  type Drawn,
  type Registration,
} from './support/player.ts';
import { openScreenPage } from './support/portal.ts';
import { evidenceDir, fixturesDir, PORTAL_URL, startApi, stopApi } from './support/stack.ts';
import { SECOND_ORG_ID } from './support/web-fixtures.ts';

test.describe.configure({ mode: 'serial' });

const runId = randomUUID().slice(0, 8);
const CONTACT = `licence.contact.${runId}@example.com`;
const STAFF_ADDRESS = `licence.staff.${runId}@example.com`;
/** As scripts/seed.ts stores it. */
const SEED_CONTACT = 'licence.contact.second@example.com';
const BY_STAFF = (ref: string): string[] => [
  '--request-ref',
  `e2e-30-${ref}-${runId}`,
  '--executed-by',
  'e2e-runner',
];

// ------------------------------------------------------------------------- the simulated clock

let offsetMs = 0;
const simulatedNow = (): number => Date.now() + offsetMs;

/** Restarts the API so that its clock reads `instant` now, or the real time when null. */
async function moveClockTo(instant: number | null): Promise<void> {
  offsetMs = await restartApiAt(instant, STAFF_ADDRESS);
}

// ------------------------------------------------------------------------------ the actors

let owner: OperatorSession;
let editor: OperatorSession;
let returnEditor: (() => Promise<void>) | null = null;
let playerContext: BrowserContext;
let player: Page;
/** The server times of the player's heartbeat answers, by when they arrived. */
const beats: { at: number; serverTime: number }[] = [];
/** When the player asked the API for a file, or for the address of one. */
const mediaRequests: number[] = [];
/** The emergency message of step 5 while it is out, so afterAll clears it whatever failed. */
let messageId = '';
let videoId = '';
let playlistId = '';
let displayId = '';
/** A second screen with no player: the one step 2 tries to pair. */
let spareId = '';
let registrationId = '';
let ownPublication = '';
let holdingId = '';
let licenceIsSeedLike = true;

/** Measured times, in seconds, written by the last step. */
const measured: Record<string, Record<string, number>> = {};
const seconds = (ms: number): number => Math.round(ms / 100) / 10;

const shot = (page: Page, name: string): Promise<Buffer> =>
  page.screenshot({ path: join(evidenceDir, `licence-hold-${name}.png`) });

/** Waits for two heartbeat answers with the simulated time: the player then trusts it (core/clock.ts). */
async function playerHasClock(): Promise<void> {
  const since = Date.now();
  await expect
    .poll(
      () =>
        beats.filter(
          (beat) => beat.at >= since && Math.abs(beat.serverTime - beat.at - offsetMs) < 5_000,
        ).length,
      { message: 'two heartbeats answered with the simulated time', timeout: 120_000 },
    )
    .toBeGreaterThanOrEqual(2);
}

const activeManifest = async (): Promise<string> =>
  (await readRecord<ActiveVersion>(player, 'activeVersion'))?.manifest.publicationId ?? '';

const isVideo = (drawn: Drawn): boolean => drawn.what.startsWith('video ');
const isHolding = (drawn: Drawn): boolean =>
  drawn.what.startsWith('app Screen pausedThe owner can turn it back on.');
const kindOf = (drawn: Drawn): string =>
  isVideo(drawn) ? 'video' : isHolding(drawn) ? 'holding' : drawn.what;

/** Exactly these things were drawn, in this order, and the page was watched at each change. */
function expectChanges(drawn: readonly Drawn[], kinds: readonly string[], what: string): void {
  expect(drawn.map(kindOf), what).toEqual(kinds);
  for (const { gapBeforeMs } of drawn.slice(1)) {
    expect(gapBeforeMs, `${what}: a frame watched just before the change`).toBeLessThan(250);
  }
}

/** The portal page at `path` with the browser at the simulated time. */
async function openPortal(session: OperatorSession, path: string): Promise<Page> {
  await session.page.clock.setFixedTime(simulatedNow());
  await session.page.goto(`${PORTAL_URL}${path}`);
  return session.page;
}

/** The audit rows `work` caused, without the licence job's, as `action result` and detail. */
async function auditedBy(work: () => Promise<void>): Promise<object[]> {
  const last = (await auditRows(SECOND_ORG_ID)).at(-1)?.id ?? '0';
  await work();
  return (await auditRows(SECOND_ORG_ID, last))
    .filter((row) => row.action !== 'org.licence_notice')
    .map(({ actor_id, action, object_id, result, detail }) => ({
      actor_id,
      action,
      object_id,
      result,
      detail,
    }));
}

async function expectRefused(response: APIResponse, status: number, code: string): Promise<void> {
  const text = await response.text();
  expect(response.status(), text).toBe(status);
  expect((JSON.parse(text) as { error: { code: string } }).error.code).toBe(code);
}

// ------------------------------------------------------------------------- set-up and clean-up

test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  owner = await operatorSession(browser, 'secondOrgOperator');
  // Earlier specs may leave a player here (25-licence-journey.spec.ts says which): one player only.
  const listed = (await (await owner.api.get('/api/displays')).json()) as {
    items: { id: string; player: unknown }[];
  };
  for (const { id } of listed.items.filter((item) => item.player !== null)) {
    expect((await owner.api.post(`/api/displays/${id}/revoke-player`)).status()).toBe(200);
  }
  returnEditor = await lendEditor(SECOND_ORG_ID);
  editor = await operatorSession(browser, 'editor', { fresh: true });

  const video = readFileSync(join(fixturesDir, 'h264.mp4'));
  videoId = (await owner.api.uploadReady(`ZZ hold ${runId}.mp4`, 'video/mp4', video)).id;
  const canvas = { width: 640, height: 360 };
  displayId = (await owner.api.createDisplay({ name: `ZZ hold ${runId}`, canvas })).id;
  spareId = (await owner.api.createDisplay({ name: `ZZ hold spare ${runId}`, canvas })).id;
  const hours = await owner.api.patch(`/api/displays/${displayId}`, {
    workingHours: WORKING_HOURS,
    expectedWorkingHours: null,
  });
  expect(hours.status(), await hours.text()).toBe(200);
  playlistId = (await owner.api.createPlaylist(`ZZ hold ${runId}`)).id;
  await owner.api.savePlaylist(playlistId, `ZZ hold ${runId}`, [
    { mediaId: videoId, durationMs: null, fit: 'cover' },
  ]);

  await setConfirmedContact(browser, CONTACT, STAFF_ADDRESS, [
    ...['--confirmed-with', `e2e-30-${runId}`],
    ...BY_STAFF('contact'),
  ]);

  playerContext = await browser.newContext({ viewport: { width: 640, height: 360 } });
  player = await playerContext.newPage();
  await watchDrawn(player);
  await watchEmergencyLayer(player);
  playerContext.on('request', (request) => {
    if (/\/player\/media[/-]/.test(new URL(request.url()).pathname)) mediaRequests.push(Date.now());
  });
  player.on('response', (response) => {
    if (!response.url().endsWith('/player/heartbeat') || response.status() !== 200) return;
    const at = Date.now();
    void response.json().then(
      ({ serverTime }: { serverTime: string }) => {
        beats.push({ at, serverTime: Date.parse(serverTime) });
      },
      () => undefined,
    );
  });
});

test.afterAll(async () => {
  test.setTimeout(240_000);
  const problems: string[] = [];
  const undo = async (what: string, step: () => unknown): Promise<void> => {
    try {
      await step();
    } catch (error) {
      problems.push(`${what}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  await undo('the API with the real clock', async () => {
    await stopApi();
    await startApi();
  });
  if (messageId !== '') {
    await undo('the emergency message', () => clearMessage(owner.api, messageId));
  }
  if (!licenceIsSeedLike) await undo('the licence', () => renewLicence('restore'));
  await undo('the licence contact', () =>
    staffTool([
      'licence-contact',
      ...ORG,
      '--set',
      SEED_CONTACT,
      '--confirmed-with',
      `e2e-30-${runId}`,
      ...BY_STAFF('contact-back'),
    ]),
  );
  // Deleting a screen also cuts off its player (CMS-41).
  for (const id of [displayId, spareId].filter((created) => created !== '')) {
    await undo(`screen ${id}`, async () => {
      expect((await owner.api.delete(`/api/displays/${id}`)).status()).toBe(204);
    });
  }
  await undo('the Editor', async () => returnEditor?.());
  await playerContext?.close();
  await editor?.context.close();
  await owner?.context.close();
  expect(problems, 'the second organisation is put back as the seed made it').toEqual([]);
});

function renewLicence(ref: string): void {
  grantSeedLicence(BY_STAFF(ref));
  licenceIsSeedLike = true;
}

// ------------------------------------------------------------------------------- the six steps

test('ENT-01 before: on the last day of its yearly licence the organisation is active and the player plays its video', async () => {
  test.setTimeout(240_000);
  expect(holdFromOf(on(ENDED_DAY, 9)), 'the hold day follows from the day of the e-mail').toBe(
    HOLD,
  );
  await stopApi();
  licenceIsSeedLike = false;
  await setOnlyLicence(SECOND_ORG_ID, new Date(on(ENDED_DAY - 365, 0)), new Date(on(ENDED_DAY, 0)));
  await moveClockTo(on(LAST_DAY, 12));

  await openPlayer(player);
  const claimed = await owner.api.claim(displayId, await pairingCode(player));
  expect(claimed.status(), await claimed.text()).toBe(200);
  await expectPhase(player, 'idle');
  registrationId = (await readRecord<Registration>(player, 'registration'))?.registrationId ?? '';
  expect(registrationId).not.toBe('');
  await playerHasClock();
  ownPublication = (await owner.api.publish(playlistId, displayId)).publicationId;
  await waitForLayer(player, 'its own video', (info) => info.kind === 'video' && !info.paused);
  expect(await activeManifest()).toBe(ownPublication);
  expect((await mediaCaches(player)).map(({ entries }) => entries)).toEqual([1]);
  expect(mediaRequests, 'one for the address of the video, one for the video').toHaveLength(2);
});

test('ENT-01 step 1: at 09:00 on the day after the last day one ended e-mail names the hold day, its audit rows are written, and the banner names it too', async () => {
  await moveClockTo(on(ENDED_DAY, 9));
  const mail = await onlyMail(CONTACT, 'Your TINNOX CMS licence has ended');
  expect(mail).toContain(`Last day of the licence: ${mailDay(LAST_DAY)} (Sydney time)`);
  expect(mail).toContain(`Screens keep playing what they show until ${mailDay(-2)}.`);
  expect(mail).toContain(
    `From ${mailDay(-1)} they show a holding screen ("Screen paused") until the licence is renewed.`,
  );

  const about = new Date(on(ENDED_DAY, 0)).toISOString();
  await expect
    .poll(async () =>
      (await auditRows(SECOND_ORG_ID))
        .filter((row) => row.action === 'org.licence_notice' && row.detail['kind'] === 'ended')
        .map(({ result, detail }) => ({ result, detail })),
    )
    .toEqual([
      { result: 'success', detail: { kind: 'ended', about, step: 'attempt', attempt: 1 } },
      {
        result: 'success',
        detail: { kind: 'ended', about, step: 'sent', attempt: 1, recipients: 1 },
      },
    ]);

  const line = `Your licence ended on ${dayText(LAST_DAY)}. Screens keep playing until ${dayText(-2)}; from ${dayText(-1)} they show a holding screen. Nothing can be changed until it is renewed.`;
  for (const [session, ask] of [
    [
      owner,
      'Ask TINNOX to renew it. Renewing brings back every screen the licence covers within minutes.',
    ],
    [editor, 'An Owner or an Admin of this organisation can ask TINNOX to renew it.'],
  ] as const) {
    const page = await openPortal(session, '/screens');
    await expect(page.getByTestId('licence-banner-text')).toHaveText(`${line} ${ask}`);
  }
  await shot(owner.page, '1-warned-banner');
});

test('ENT-01 step 2: the Owner and the Editor can publish, upload, pair and change nothing, and the refusals are audited', async ({
  browser,
}) => {
  const context = await browser.newContext();
  const spare = await context.newPage();
  await openPlayer(spare);
  const code = await pairingCode(spare);

  for (const session of [owner, editor]) {
    const { user, csrfToken } = (await (await session.api.get('/api/session')).json()) as {
      user: { membershipId: string; role: string };
      csrfToken: string;
    };
    expect(user.role).toBe(session === owner ? 'owner' : 'editor');
    const actor_id = user.membershipId;
    const audited = await auditedBy(async () => {
      const publish = await session.api.post(
        `/api/playlists/${playlistId}/publish`,
        { displayId },
        { [HEADERS.idempotencyKey]: randomUUID() },
      );
      await expectRefused(publish, 422, 'publication_rejected');
      expect(await publish.json()).toMatchObject({
        error: { details: [{ code: 'licence_required' }] },
      });
      const upload = await session.context.request.post(`${PORTAL_URL}/api/media`, {
        headers: { origin: PORTAL_URL, 'x-csrf-token': csrfToken },
        multipart: {
          file: {
            name: 'refused.jpg',
            mimeType: 'image/jpeg',
            buffer: readFileSync(join(fixturesDir, 'landscape.jpg')),
          },
        },
      });
      await expectRefused(upload, 409, 'licence_required');
      await expectRefused(await session.api.claim(spareId, code), 409, 'licence_required');
      // The change step 4 arranges as the migrator is refused here, as any other is.
      const change = await session.api.patch(`/api/displays/${displayId}`, {
        contentRect: { x: 0, y: 0, width: 640, height: 180 },
      });
      await expectRefused(change, 409, 'licence_required');
    });
    // The refused change of a screen writes none (D3).
    expect(audited).toEqual([
      {
        actor_id,
        action: 'publication.create',
        object_id: playlistId,
        result: 'failure',
        detail: { displayId, reasons: ['licence_required'], via: 'publish' },
      },
      {
        actor_id,
        action: 'media.upload',
        object_id: null,
        result: 'denied',
        detail: { reason: 'licence_required' },
      },
      {
        actor_id,
        action: 'pairing.claim',
        object_id: spareId,
        result: 'denied',
        detail: { reason: 'licence_required' },
      },
    ]);

    // Nor does the portal offer them.
    const page = await openPortal(session, '/screens');
    await expect(page.getByTestId('screens-count')).not.toContainText('Loading');
    await expect(page.getByTestId('screens-add')).toHaveCount(0);
    await expect(page.getByTestId('push-button')).toHaveCount(0);
    await openPortal(session, '/media');
    await expect(page.getByTestId('media-library-count')).not.toHaveText('Loading media');
    await expect(page.getByTestId('media-library-add')).toHaveCount(0);
  }
  await expectPhase(spare, 'pairing');
  await context.close();
});

/** When (real time) the watch over the hold's start began. */
let watchFrom = 0;

test('ENT-01 step 3: at 04:59 on the 31st day after the e-mail the player still plays its own video', async () => {
  test.setTimeout(360_000);
  // Three minutes before the hold, which leaves a slow machine time for the API's start and two
  // heartbeats: after a refused connection the player waits longer before each next one.
  await moveClockTo(HOLD - 180_000);
  watchFrom = Date.now();
  await playerHasClock();
  await expect.poll(simulatedNow, { timeout: 180_000 }).toBeGreaterThan(HOLD - 60_000);
  await shot(player, '3-own-content-0459');
  const at = simulatedNow();
  expect(at, 'the screenshot was taken before the hold').toBeLessThan(HOLD);
  await waitForLayer(player, 'its own video', (info) => info.kind === 'video' && !info.paused);
  expect(await activeManifest()).toBe(ownPublication);
  expect([...new Set((await drawnSince(player, watchFrom)).map(kindOf))]).toEqual(['video']);
});

test('ENT-01 step 4: from 05:00 the player shows the holding screen in working hours and black outside, with no blank frame, and the portal says since when', async () => {
  test.setTimeout(300_000);
  await expect
    .poll(async () => (await drawnSince(player, watchFrom)).some(isHolding), {
      message: 'the holding screen is drawn',
      timeout: 120_000,
      intervals: [250],
    })
    .toBe(true);
  const overStart = await drawnSince(player, watchFrom);
  // The own video until 05:00, then the holding screen: no frame between them showed neither.
  expectChanges(overStart, ['video', 'holding'], 'over the start of the hold');
  const heldAfterMs = (overStart[1]?.from ?? 0) + offsetMs - HOLD;
  expect(heldAfterMs, 'not before 05:00').toBeGreaterThanOrEqual(0);
  expect(heldAfterMs, 'within one poll (15 s, up to a fifth longer)').toBeLessThan(25_000);
  measured['holdStart'] = {
    secondsToHoldingScreen: seconds(heldAfterMs),
    framesWatched: overStart.reduce((sum, { frames }) => sum + frames, 0),
    longestTimeBetweenFrames: Math.max(...overStart.map((drawn) => drawn.longestGapMs)) / 1000,
  };
  await shot(player, '4a-holding-after-0500');
  holdingId = await activeManifest();
  expect(holdingId).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );

  const page = await openPortal(owner, '/screens');
  await expect(page.getByTestId('licence-banner-text')).toHaveText(
    `Your licence ended on ${dayText(LAST_DAY)}. Your screens show a holding screen until it is renewed. Nothing can be changed until then. Ask TINNOX to renew it. Renewing brings back every screen the licence covers within minutes.`,
  );
  await openScreenPage(page, displayId);
  await expect(page.getByTestId('screen-detail-held')).toContainText(
    `Holding screen since ${dayText(-1)}.`,
  );
  await shot(page, '4b-portal-held');

  // One holding screen for another: the row changes, so does the holding id, and nothing is blank.
  const swapFrom = Date.now();
  await asMigrator(SECOND_ORG_ID, (client) =>
    client.query(
      `UPDATE display SET content_x = 0, content_y = 0, content_width = 640, content_height = 180
       WHERE id = $1`,
      [displayId],
    ),
  );
  await expect
    .poll(async () => (await drawnSince(player, swapFrom)).length, {
      message: 'the changed holding screen is drawn',
      timeout: 60_000,
    })
    .toBeGreaterThan(1);
  const swapped = await drawnSince(player, swapFrom);
  expectChanges(swapped, ['holding', 'holding'], 'one holding screen for another');
  expect(swapped[1]?.what).toContain(' 0,0,640,180');
  const swappedId = await activeManifest();
  expect(swappedId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8/);
  expect(swappedId).not.toBe(holdingId);
  holdingId = swappedId;
  await shot(player, '4c-holding-swapped');

  // The afternoon of the hold day, when this weekday's hours are over.
  await moveClockTo(on(-1, 15));
  await playerHasClock();
  // The player checks the hours between two items, and the holding item lasts 60 s: a screen may
  // stay held up to a minute past closing, so black is not expected at once.
  await expect(player.getByTestId('active-layer')).toHaveCount(0, { timeout: 90_000 });
  await shot(player, '4d-black-outside-hours');
  const pixel = await capturePixels(player);
  for (let x = 0; x < 640; x += 16) {
    for (let y = 0; y < 360; y += 12) {
      expect(pixel(x, y), `pixel ${String(x)},${String(y)}`).toEqual([0, 0, 0]);
    }
  }
  expect(await activeManifest(), 'still held').toBe(holdingId);
  // Long after the player last looked for files to remove (sync.ts, requestGarbageCollection).
  expect(
    (await mediaCaches(player)).map(({ entries }) => entries),
    'the video is kept',
  ).toEqual([1]);
});

test('ENT-01 step 5: while held only a 60 minute emergency message goes out, it is drawn above the holding screen, and staff are e-mailed', async () => {
  // The present: from here on the API, the database and the staff tool have the same clock.
  await moveClockTo(null);
  await playerHasClock();
  await expect
    .poll(async () => (await drawnSince(player, Date.now() - 500)).map(kindOf), {
      message: 'the holding screen again, in working hours',
      timeout: 60_000,
    })
    .toEqual(['holding']);

  const heading = `Leave the building ${runId}`;
  const send = (severity: string, durationMinutes: number): Promise<APIResponse> =>
    owner.api.post(
      '/api/emergency-messages',
      {
        severity,
        content: { type: 'text', heading, body: 'Use the nearest exit.' },
        durationMinutes,
        target: { scope: 'all' },
      },
      { [HEADERS.idempotencyKey]: randomUUID() },
    );
  const denied = await auditedBy(async () => {
    await expectRefused(await send('warning', 60), 409, 'licence_restricted');
    await expectRefused(await send('emergency', 240), 409, 'licence_restricted');
  });
  const refusal = {
    action: 'emergency.trigger',
    object_id: null,
    result: 'denied',
    detail: { reason: 'licence_restricted' },
  };
  expect(denied).toEqual([expect.objectContaining(refusal), expect.objectContaining(refusal)]);

  const sent = await sendMessage(owner.api, {
    heading,
    severity: 'emergency',
    durationMinutes: 60,
    target: { scope: 'all' },
  });
  messageId = sent.id;
  await waitForShown(player, heading, sent.sentAt);
  await shot(player, '5-emergency-above-holding');
  const covers = await player.evaluate(() =>
    document.elementFromPoint(320, 90)?.matches('#emergency, #emergency *'),
  );
  expect(covers, 'the message is on top').toBe(true);
  expect(
    (await drawnSince(player, sent.sentAt)).map(kindOf),
    'the holding screen below it',
  ).toEqual(['holding']);
  const mail = await onlyMail(
    STAFF_ADDRESS,
    'TINNOX CMS emergency message sent under the licence limits',
  );
  expect(mail).toContain(`Message id: ${sent.id}`);
  await clearMessage(owner.api, sent.id);
  messageId = '';
  await expect(player.getByTestId('emergency')).toBeHidden({ timeout: 60_000 });
});

test('ENT-01 step 6: a new licence brings the own video back at the next poll with no download, no blank frame and no pairing, and a renewed e-mail goes', async () => {
  test.setTimeout(240_000);
  // From the player's ordinary beat: a change such as the message taken down in step 5 makes it
  // report again 2 s later, and that answer's hint would fetch the renewal at once, every time. So
  // the grant follows a beat that came a full interval after the one before it, which leaves the
  // longest wait to the next (15 s, or its own poll of the manifest if that comes first).
  await expect
    .poll(
      () => {
        const [before, latest] = beats.slice(-2);
        return (
          before !== undefined &&
          latest !== undefined &&
          latest.at - before.at > 10_000 &&
          Date.now() - latest.at < 1_000
        );
      },
      { message: 'a heartbeat at the ordinary interval', timeout: 90_000, intervals: [200] },
    )
    .toBe(true);
  // From the start of the staff command, which takes about a second itself.
  const grantedAt = Date.now();
  renewLicence('renewal');
  await waitForLayer(player, 'its own video', (info) => info.kind === 'video' && !info.paused);
  await shot(player, '6-own-content-back');

  const back = await drawnSince(player, grantedAt);
  expectChanges(back, ['holding', 'video'], 'no blank frame on the way back');
  expect(await activeManifest(), 'the same publication: nothing was published again').toBe(
    ownPublication,
  );
  expect((await readRecord<Registration>(player, 'registration'))?.registrationId).toBe(
    registrationId,
  );
  expect(mediaRequests, 'the two before the hold, and none since').toHaveLength(2);
  const shownAt = back[1]?.from ?? 0;
  measured['renewal'] = {
    grantToOwnContent: seconds(shownAt - grantedAt),
  };
  writeFileSync(
    join(evidenceDir, 'licence-hold-times.json'),
    `${JSON.stringify(measured, null, 2)}\n`,
  );
  // One poll (15 s, up to a fifth longer), and the staff command's own second or so.
  expect(shownAt - grantedAt).toBeLessThan(30_000);

  // The licence job's next run, here at the API's next start.
  await moveClockTo(null);
  const mail = await onlyMail(CONTACT, 'Your TINNOX CMS licence has been renewed');
  expect(mail).toContain('Your licence now runs until Monday 30 June 2036, with 100 screens from');
  expect(mail).toContain('Everything works again.');
  expect(await mailTo(CONTACT, 'Your TINNOX CMS licence has ended')).toHaveLength(1);
  const page = await openPortal(owner, '/screens');
  await expect(page.getByTestId('screens-add').first()).toBeVisible();
  await expect(page.getByTestId('licence-banner')).toHaveCount(0);
});
