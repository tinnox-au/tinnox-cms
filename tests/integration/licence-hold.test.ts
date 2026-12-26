/**
 * The hold, through the player's two routes (docs/licence-email-phase-design.md sections 6.1, 6.4,
 * 6.5, 6.9 and 6.10; e-mail phase slice E6). A screen is held, and `GET /player/manifest` answers
 * its holding manifest in place of the stored publication, when
 * - (A) its organisation is locked, the `ended` notice about this lock was handed over, and the
 *   API's clock is at or after the hold day `H` (05:00 Sydney on the 31st day after that); or
 * - (B) its organisation is active, the screen is parked now, its open `parked` row was handed
 *   over, and the clock is at or after that row's `H`;
 * and never with LICENCE_HOLDS_OFF on, in try-out, before `H`, with no notice handed over, or for
 * a screen with nothing published, which keeps its own slate (204).
 * The heartbeat names the holding id as `desiredPublicationId` while the screen is held, takes any
 * version 8 id that is no publication of the screen as a holding id whether it is held or not, and
 * stores it as none.
 *
 * The portal's data says the same (section 6.6): a held screen's status view carries its hold day,
 * and its summary is `held` once its player reports (after unpaired, never-reported and stale); a
 * parked screen told of its hold carries the day it starts; the session's `holdFrom` and `held`
 * are rule A's. With the switch on, none of them is set.
 *
 * Notices are arranged as the notice job would leave them, written as the migrator: the job's own
 * path is licence-notices.test.ts. Every instant is taken from the application's clock, which
 * the tests only move forward. The boundary to the millisecond is packages/domain's (holdOf).
 */
import { randomUUID } from 'node:crypto';
import {
  DeliveryStatusListResponseSchema,
  DeliveryStatusViewSchema,
  OverviewResponseSchema,
  ROUTES,
  SessionResponseSchema,
  type HeartbeatResponse,
  type ManifestResponse,
} from '@tinnox/contracts';
import type { Pool, PoolClient } from '@tinnox/db/testing';
import { sydneyDateOf, sydneyHourOn } from '@tinnox/domain';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  appItem,
  asMigratorIn,
  assignPlaylist,
  capturedLogs,
  createApp,
  createDisplay,
  createOrg,
  createPlaylist,
  desiredPublicationId,
  expectError,
  faultHarness,
  fixtureLicenceNumber,
  heartbeatBody,
  pairPlayer,
  push,
  sendHeartbeat,
  signIn,
  startTestApp,
  type Operator,
  type PairedPlayer,
  type TestApp,
  type TestOrg,
} from './support.ts';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
/** An RFC 9562 version 8 UUID, as a holding id is and no stored publication's id is. */
const VERSION_8 = /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

let t: TestApp;
let seq = 0;

/** The heartbeat's read of the screen's row its holding id is worked out from (holding.ts). */
const HOLDING_ROW_READ = 'FROM display d WHERE d.id = $1 AND d.org_id = app_org_id()';
/** How many times the app has read a screen's row for its holding id, on any connection. */
let holdingRowReads = 0;

/** `pool`, with every statement its connections send that reads a screen's holding row counted. */
function countingHoldingRowReads(pool: Pool): Pool {
  const countingClient = (client: PoolClient): PoolClient =>
    new Proxy(client, {
      get(real, name) {
        const value: unknown = Reflect.get(real, name);
        if (typeof value !== 'function') return value;
        const method = (value as (...args: unknown[]) => unknown).bind(real);
        if (name !== 'query') return method;
        return (...args: unknown[]): unknown => {
          if (typeof args[0] === 'string' && args[0].includes(HOLDING_ROW_READ)) {
            holdingRowReads += 1;
          }
          return method(...args);
        };
      },
    });
  return new Proxy(pool, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key);
      if (typeof value !== 'function') return value;
      const method = (value as (...args: unknown[]) => unknown).bind(target);
      if (key !== 'connect') return method;
      return async () => countingClient(await target.connect());
    },
  });
}

const faults = faultHarness();
const logs = capturedLogs();
beforeAll(async () => {
  t = await startTestApp({}, 1000, {
    wrapPool: (pool) => faults.wrapPool(countingHoldingRowReads(pool)),
    logger: logs.logger,
  });
});
afterEach(() => {
  faults.disarmAll();
});
afterAll(async () => {
  await t.close();
});

const appNow = (): number => t.ctx.now().getTime();

/** Two version 8 ids no publication or screen has (section 6.5). */
const V8_NEVER_ISSUED = '0f0e0d0c-0b0a-8908-8706-050403020100';
const V8_OTHER = '5c0e2b1a-9d3f-8a41-b2c3-0123456789ab';

/** A hold day more than a day ahead of the application's clock: 05:00 Sydney, the day after next. */
const holdDayAhead = (): number => sydneyHourOn(sydneyDateOf(appNow()), 5, 2);
/** An instant of the Sydney day 31 days before the hold day `h`: an e-mail then gives `h`. */
const sentFor = (h: number): Date => new Date(h - 31 * DAY_MS + 12 * HOUR_MS);
/** Moves the application's clock to a second past `instant`. */
const moveClockPast = (instant: number): void => {
  t.advanceClock(instant - appNow() + 1000);
};

interface Fleet {
  readonly org: TestOrg;
  readonly owner: Operator;
  /** In the order they were added, which is the Screens list's. */
  readonly displayIds: string[];
  readonly players: PairedPlayer[];
  /** What each screen was published, or null for one with nothing published. */
  readonly published: (string | null)[];
}

/**
 * An organisation licensed for `screens` screens with that many screens, each with a paired
 * player; all but the last `unpublished` of them have a publication of one clock app.
 */
async function fleet(name: string, screens: number, unpublished = 0): Promise<Fleet> {
  const org = await createOrg(name, { licenceScreens: screens });
  const owner = await signIn(t, org);
  const app = await createApp(owner);
  const playlistId = await createPlaylist(owner, `${name} playlist`, [appItem(app.id)]);
  const displayIds: string[] = [];
  const players: PairedPlayer[] = [];
  const published: (string | null)[] = [];
  for (let n = 1; n <= screens; n += 1) {
    const display = await createDisplay(owner, org, `${name} ${String(n)}`);
    displayIds.push(display.id);
    players.push(await pairPlayer(t, owner, display.id));
    if (n <= screens - unpublished) {
      await assignPlaylist(owner, display.id, playlistId);
      expect((await push(owner, [display.id])).status).toBe(200);
    }
    published.push(await desiredPublicationId(owner, display.id));
  }
  return { org, owner, displayIds, players, published };
}

/** Arranging only: every licence of the organisation ended at `endedAt`. */
async function endLicencesAt(org: TestOrg, endedAt: Date): Promise<void> {
  await asMigratorIn(org.orgId, (migrator) =>
    migrator.query(
      `UPDATE licence_grant
       SET starts_at = least(starts_at, $2::timestamptz - interval '30 days'), ends_at = $2
       WHERE org_id = $1 AND ends_at > $2`,
      [org.orgId, endedAt],
    ),
  );
}

/** Arranging only: one more licence of `screens`, counting from an hour before the app's clock. */
async function addLicence(org: TestOrg, screens: number): Promise<void> {
  await asMigratorIn(org.orgId, (migrator) =>
    migrator.query(
      `INSERT INTO licence_grant
         (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref,
          created_by)
       VALUES ($1, $2, 'professional', $3, $4::timestamptz, $4::timestamptz + interval '900 days',
               'contract', $5, 'api-test')`,
      [
        org.orgId,
        fixtureLicenceNumber(),
        screens,
        new Date(appNow() - HOUR_MS),
        `hold-${randomUUID()}`,
      ],
    ),
  );
}

/**
 * Arranging only: a notice row as the job leaves it, first tried at `about`; handed over at
 * `sentAt`, or not yet (null).
 */
async function notice(
  org: TestOrg,
  kind: 'ended' | 'parked',
  about: Date,
  sentAt: Date | null,
  displayId: string | null = null,
): Promise<void> {
  await asMigratorIn(org.orgId, (migrator) =>
    migrator.query(
      `INSERT INTO licence_notice
         (org_id, kind, display_id, about, first_attempt_at, last_attempt_at, attempts, sent_at,
          recipients)
       VALUES ($1, $2, $3, $4, $4, $4, 1, $5, $6)`,
      [org.orgId, kind, displayId, about, sentAt, sentAt === null ? null : 1],
    ),
  );
}

/** Arranging only: the job's "sent" record on a row not yet handed over. */
async function markSent(org: TestOrg, kind: 'ended' | 'parked', sentAt: Date): Promise<void> {
  await asMigratorIn(org.orgId, async (migrator) => {
    const updated = await migrator.query(
      `UPDATE licence_notice SET sent_at = $3, recipients = 1
       WHERE org_id = $1 AND kind = $2 AND sent_at IS NULL`,
      [org.orgId, kind, sentAt],
    );
    expect(updated.rowCount).toBe(1);
  });
}

async function count(org: TestOrg, table: 'audit_event' | 'publication'): Promise<number> {
  let n = -1;
  await asMigratorIn(org.orgId, async (migrator) => {
    const { rows } = await migrator.query<{ n: string }>(
      `SELECT count(*) AS n FROM ${table} WHERE org_id = $1`,
      [org.orgId],
    );
    n = Number(rows[0]?.n);
  });
  return n;
}

function manifest(player: PairedPlayer, etag?: string, at: TestApp = t): Promise<Response> {
  return fetch(`${at.url}/player/manifest`, {
    headers: { ...player.headers, ...(etag === undefined ? {} : { 'if-none-match': etag }) },
  });
}

/** The id of the manifest the player is answered, or null for 204. */
async function manifestId(player: PairedPlayer, at: TestApp = t): Promise<string | null> {
  const response = await manifest(player, undefined, at);
  if (response.status === 204) return null;
  expect(response.status).toBe(200);
  return ((await response.json()) as ManifestResponse).manifest.publicationId;
}

/** The holding manifest the player is answered: checked whole, and returned with its id. */
async function holdingOf(player: PairedPlayer, displayId: string): Promise<string> {
  const response = await manifest(player);
  expect(response.status).toBe(200);
  const body = (await response.json()) as ManifestResponse;
  const id = body.manifest.publicationId;
  expect(id).toMatch(VERSION_8);
  expect(response.headers.get('etag')).toBe(`"${id}"`);
  expect(response.headers.get('cache-control')).toBe('private, no-cache');
  // Section 6.2 and 6.3, written out: the API's own builder would test itself.
  expect(body.manifest).toEqual({
    schemaVersion: 3,
    publicationId: id,
    displayId,
    createdAt: '2026-12-18T00:00:00.000Z',
    canvas: { width: 640, height: 360 },
    contentRect: null,
    muted: true,
    timeZone: 'Australia/Melbourne',
    transition: 'cut',
    shuffle: false,
    rotation: 0,
    workingHours: null,
    assets: [
      {
        kind: 'app',
        appId: '5523501d-1622-8236-8a4a-4134cbf38e33',
        durationMs: 60000,
        content: {
          type: 'text',
          settings: {
            heading: 'Screen paused',
            body: 'The owner can turn it back on.',
            textColour: '#ffffff',
            backgroundColour: '#1e2a3a',
          },
        },
      },
    ],
  });
  return id;
}

const isoOf = (instant: number): string => new Date(instant).toISOString();

/** The session's state and hold fields (section 6.6), as `operator` reads them. */
async function sessionHold(
  operator: Operator,
): Promise<{ state: string; holdFrom: string | null; held: boolean }> {
  const response = await operator.fetch('/api/session');
  expect(response.status).toBe(200);
  const session = SessionResponseSchema.parse(await response.json());
  if (!session.authenticated) throw new Error('the session answered signed out');
  const { state, holdFrom, held } = session.licence;
  return { state, holdFrom, held };
}

interface ScreenHold {
  readonly held: boolean;
  readonly parked: boolean;
  readonly holdFrom: string | null;
}

/**
 * Whether each of `displayIds` is held, parked, and its hold day, as its status view says them
 * (section 6.6): held is a hold day not after `asOf`, whatever the summary, and the summary `held`
 * only ever says so of a held screen. The one-screen route and the list agree, and the dashboard
 * counts the screens whose summary is `held` (held screens that report).
 */
async function statusHolds(
  operator: Operator,
  displayIds: readonly string[],
): Promise<ScreenHold[]> {
  const of = (view: {
    summary: string;
    parked: boolean;
    holdFrom: string | null;
    asOf: string;
  }): ScreenHold => {
    const held = view.holdFrom !== null && Date.parse(view.holdFrom) <= Date.parse(view.asOf);
    if (view.summary === 'held') expect(held).toBe(true);
    return { held, parked: view.parked, holdFrom: view.holdFrom };
  };
  const listed = await operator.fetch(ROUTES.displaysStatus);
  expect(listed.status).toBe(200);
  const list = DeliveryStatusListResponseSchema.parse(await listed.json()).items;
  const holds: ScreenHold[] = [];
  for (const id of displayIds) {
    const response = await operator.fetch(ROUTES.displayStatus(id));
    expect(response.status).toBe(200);
    const one = of(DeliveryStatusViewSchema.parse(await response.json()));
    const item = list.find((view) => view.displayId === id);
    expect(item && of(item)).toEqual(one);
    holds.push(one);
  }
  const overview = await operator.fetch(ROUTES.overview);
  expect(overview.status).toBe(200);
  expect(OverviewResponseSchema.parse(await overview.json()).displays.bySummary.held).toBe(
    list.filter((view) => view.summary === 'held').length,
  );
  return holds;
}

const NOT_HELD: ScreenHold = { held: false, parked: false, holdFrom: null };

/** The summary and hold day of `displayId`'s status view, and the dashboard's held count. */
async function summaryOf(
  operator: Operator,
  displayId: string,
): Promise<{ summary: string; holdFrom: string | null; heldCount: number }> {
  const response = await operator.fetch(ROUTES.displayStatus(displayId));
  expect(response.status).toBe(200);
  const { summary, holdFrom } = DeliveryStatusViewSchema.parse(await response.json());
  const overview = await operator.fetch(ROUTES.overview);
  expect(overview.status).toBe(200);
  const heldCount = OverviewResponseSchema.parse(await overview.json()).displays.bySummary.held;
  return { summary, holdFrom, heldCount };
}

async function beat(
  player: PairedPlayer,
  displayId: string,
  fields: Record<string, unknown> = {},
): Promise<Response> {
  seq += 1;
  return sendHeartbeat(t, player, heartbeatBody(displayId, seq, fields));
}

/** The `desiredPublicationId` an accepted heartbeat of `fields` is answered. */
async function desiredBy(
  player: PairedPlayer,
  displayId: string,
  fields: Record<string, unknown> = {},
): Promise<string | null> {
  const response = await beat(player, displayId, fields);
  expect(response.status, await response.clone().text()).toBe(200);
  const body = (await response.json()) as HeartbeatResponse;
  expect(body.accepted).toBe(true);
  return body.desiredPublicationId;
}

interface StoredReport {
  downloaded_publication_id: string | null;
  active_publication_id: string | null;
  active_item_index: number | null;
  player_state: string | null;
  staging: unknown;
  last_errors: unknown;
  desired_publication_id: string | null;
}

async function storedReport(org: TestOrg, displayId: string): Promise<StoredReport | undefined> {
  let row: StoredReport | undefined;
  await asMigratorIn(org.orgId, async (migrator) => {
    const { rows } = await migrator.query<StoredReport>(
      `SELECT downloaded_publication_id, active_publication_id, active_item_index, player_state,
              staging, last_errors, desired_publication_id
       FROM display_delivery WHERE org_id = $1 AND display_id = $2`,
      [org.orgId, displayId],
    );
    row = rows[0];
  });
  return row;
}

/** The refusal as the player reads it, without the request's own id. */
const errorBody = async (response: Response): Promise<unknown> => {
  const { error } = (await response.json()) as { error: { code: string; message: string } };
  return { code: error.code, message: error.message };
};

describe('the hold of a locked organisation (rule A)', () => {
  it('[B26.8] holds every screen with something published from H once `ended` was handed over, serves 304, writes nothing, and releases at the next poll after a renewal', async () => {
    const { org, owner, displayIds, players, published } = await fleet('Hold A', 2, 1);
    const [a = '', b = ''] = displayIds;
    const [playerA, playerB] = players as [PairedPlayer, PairedPlayer];
    const [publishedA] = published;
    expect(publishedA).not.toBeNull();
    expect(published[1]).toBeNull();

    // Locked for 40 days, and nobody was told: nothing is held.
    const lockedSince = new Date(appNow() - 40 * DAY_MS);
    await endLicencesAt(org, lockedSince);
    expect(await manifestId(playerA)).toBe(publishedA);
    expect(await manifestId(playerB)).toBeNull();
    // Nor while the `ended` notice was tried and not handed over.
    await notice(org, 'ended', lockedSince, null);
    expect(await manifestId(playerA)).toBe(publishedA);
    expect(await desiredBy(playerA, a)).toBe(publishedA);
    expect(await sessionHold(owner)).toEqual({ state: 'locked', holdFrom: null, held: false });
    expect(await statusHolds(owner, [a, b])).toEqual([NOT_HELD, NOT_HELD]);

    // Handed over: held from H, not before.
    const h = holdDayAhead();
    await markSent(org, 'ended', sentFor(h));
    expect(await manifestId(playerA)).toBe(publishedA);
    expect(await manifestId(playerB)).toBeNull();
    expect(await desiredBy(playerA, a)).toBe(publishedA);
    // The session names H for the banner's "from ⟨H⟩"; a screen's status waits for H (6.6).
    expect(await sessionHold(owner)).toEqual({ state: 'locked', holdFrom: isoOf(h), held: false });
    expect(await statusHolds(owner, [a, b])).toEqual([NOT_HELD, NOT_HELD]);

    const auditBefore = await count(org, 'audit_event');
    const publicationsBefore = await count(org, 'publication');
    moveClockPast(h);

    // Every screen with something published; the one with nothing published keeps its own
    // slate (204) and is not held (section 6.1).
    const holdA = await holdingOf(playerA, a);
    expect(await manifestId(playerB)).toBeNull();
    expect(await holdingOf(playerA, a)).toBe(holdA);
    // The session and the held screen's status say so, "since H", whatever its player reported.
    const heldSince: ScreenHold = { held: true, parked: false, holdFrom: isoOf(h) };
    expect(await sessionHold(owner)).toEqual({ state: 'locked', holdFrom: isoOf(h), held: true });
    expect(await statusHolds(owner, [a, b])).toEqual([heldSince, NOT_HELD]);

    // If-None-Match with the holding id is 304; with the stored publication's id it is not.
    const unchanged = await manifest(playerA, `"${holdA}"`);
    expect(unchanged.status).toBe(304);
    expect(unchanged.headers.get('etag')).toBe(`"${holdA}"`);
    expect(await unchanged.text()).toBe('');
    expect((await manifest(playerA, `"${publishedA ?? ''}"`)).status).toBe(200);

    // The heartbeat names the holding id as the one to play, reading the screen's row for it,
    // and nothing to the screen with nothing published, which reads no row. It accepts the
    // holding id wherever a publication is named.
    holdingRowReads = 0;
    expect(await desiredBy(playerA, a)).toBe(holdA);
    expect(await desiredBy(playerB, b)).toBeNull();
    expect(holdingRowReads).toBe(1);
    expect(
      await desiredBy(playerA, a, {
        downloadedPublicationId: holdA,
        activePublicationId: holdA,
        activeItemIndex: 0,
        playerState: 'playing',
        staging: { publicationId: holdA, phase: 'downloading', assetsDone: 0, assetsTotal: 1 },
        errors: [
          {
            code: 'network_error',
            message: 'x',
            at: new Date().toISOString(),
            publicationId: holdA,
            assetId: null,
          },
        ],
      }),
    ).toBe(holdA);
    // It is stored as none, with the item index; the stored publication is untouched.
    expect(await storedReport(org, a)).toEqual({
      downloaded_publication_id: null,
      active_publication_id: null,
      active_item_index: null,
      player_state: 'playing',
      staging: null,
      last_errors: [expect.objectContaining({ code: 'network_error', publicationId: null })],
      desired_publication_id: publishedA,
    });
    // A report that names the holding id beside the screen's own publication keeps the latter.
    expect(
      await desiredBy(playerA, a, {
        downloadedPublicationId: publishedA,
        activePublicationId: holdA,
        activeItemIndex: 0,
        playerState: 'playing',
      }),
    ).toBe(holdA);
    expect(await storedReport(org, a)).toMatchObject({
      downloaded_publication_id: publishedA,
      active_publication_id: null,
      active_item_index: null,
    });

    // Any version 8 id that is no publication of the screen is taken as a holding id by its
    // form (section 6.5), two different ones in one report too, and stored as none.
    expect(
      await desiredBy(playerA, a, {
        downloadedPublicationId: V8_NEVER_ISSUED,
        activePublicationId: V8_OTHER,
        activeItemIndex: 0,
        playerState: 'playing',
        staging: { publicationId: V8_OTHER, phase: 'downloading', assetsDone: 0, assetsTotal: 1 },
        errors: [
          {
            code: 'network_error',
            message: 'x',
            at: new Date().toISOString(),
            publicationId: V8_NEVER_ISSUED,
            assetId: null,
          },
        ],
      }),
    ).toBe(holdA);
    expect(await storedReport(org, a)).toEqual({
      downloaded_publication_id: null,
      active_publication_id: null,
      active_item_index: null,
      player_state: 'playing',
      staging: null,
      last_errors: [expect.objectContaining({ code: 'network_error', publicationId: null })],
      desired_publication_id: publishedA,
    });
    // An id never issued of any other form is refused, as are versions 1 and 7 and the nil id.
    for (const id of [
      randomUUID(),
      '0f0e0d0c-0b0a-1908-8706-050403020100',
      '0f0e0d0c-0b0a-7908-8706-050403020100',
      '00000000-0000-0000-0000-000000000000',
    ]) {
      expect((await beat(playerA, a, { downloadedPublicationId: id })).status, id).toBe(409);
    }

    // Nothing was written when the hold started: no audit row, no publication.
    expect(await count(org, 'audit_event')).toBe(auditBefore);
    expect(await count(org, 'publication')).toBe(publicationsBefore);

    // Renewed: the next poll answers the stored publication, and the heartbeat names it. A
    // player still drawing the holding screen reports its id, which is accepted and stored as none.
    await addLicence(org, 2);
    expect(await manifestId(playerA)).toBe(publishedA);
    expect(await manifestId(playerB)).toBeNull();
    expect(await sessionHold(owner)).toEqual({ state: 'active', holdFrom: null, held: false });
    expect(await statusHolds(owner, [a, b])).toEqual([NOT_HELD, NOT_HELD]);
    expect((await manifest(playerA, `"${holdA}"`)).status).toBe(200);
    expect(
      await desiredBy(playerA, a, {
        activePublicationId: holdA,
        activeItemIndex: 0,
        playerState: 'playing',
      }),
    ).toBe(publishedA);
    expect(await storedReport(org, a)).toMatchObject({
      active_publication_id: null,
      active_item_index: null,
    });
    expect(await desiredBy(playerB, b, { downloadedPublicationId: V8_NEVER_ISSUED })).toBeNull();
  });

  it('reads only the notice about this lock, never holds try-out, and another organisation changes nothing', async () => {
    // Held: locked 45 days, told 40 days ago.
    const held = await fleet('Hold A: held', 1);
    const lockedSince = new Date(appNow() - 45 * DAY_MS);
    await endLicencesAt(held.org, lockedSince);
    await notice(held.org, 'ended', lockedSince, new Date(appNow() - 40 * DAY_MS));
    const [heldPlayer] = held.players as [PairedPlayer];
    const holdId = await holdingOf(heldPlayer, held.displayIds[0] ?? '');

    // Locked again after a renewal: the `ended` notice about the first lock holds nothing.
    const again = await fleet('Hold A: second lock', 1);
    const first = new Date(appNow() - 80 * DAY_MS);
    await endLicencesAt(again.org, first);
    await notice(again.org, 'ended', first, new Date(first.getTime() + HOUR_MS));
    await asMigratorIn(again.org.orgId, (migrator) =>
      migrator.query(
        `INSERT INTO licence_grant
           (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref,
            created_by)
         VALUES ($1, $2, 'professional', 1, $3, $4, 'contract', $5, 'api-test')`,
        [
          again.org.orgId,
          fixtureLicenceNumber(),
          new Date(first.getTime() + DAY_MS),
          new Date(appNow() - 2 * DAY_MS),
          `hold-${randomUUID()}`,
        ],
      ),
    );
    const [againPlayer] = again.players as [PairedPlayer];
    expect(await manifestId(againPlayer)).toBe(again.published[0]);

    // Try-out is never held, whatever rows it has.
    const tryOut = await fleet('Hold A: try-out', 1);
    await asMigratorIn(tryOut.org.orgId, (migrator) =>
      migrator.query('DELETE FROM licence_grant WHERE org_id = $1', [tryOut.org.orgId]),
    );
    await notice(tryOut.org, 'ended', lockedSince, new Date(appNow() - 40 * DAY_MS));
    const [tryOutPlayer] = tryOut.players as [PairedPlayer];
    expect(await manifestId(tryOutPlayer)).toBe(tryOut.published[0]);

    // An active organisation beside a held one is answered as before. The held one's holding id
    // is taken as any version 8 id never issued is; its publication and display id get exactly
    // what ids never issued get.
    const other = await fleet('Hold A: other', 1);
    const [otherPlayer] = other.players as [PairedPlayer];
    const otherDisplay = other.displayIds[0] ?? '';
    expect(await manifestId(otherPlayer)).toBe(other.published[0]);
    expect(await desiredBy(otherPlayer, otherDisplay)).toBe(other.published[0]);
    expect(await desiredBy(otherPlayer, otherDisplay, { downloadedPublicationId: holdId })).toBe(
      other.published[0],
    );
    expect(
      await desiredBy(otherPlayer, otherDisplay, { downloadedPublicationId: V8_NEVER_ISSUED }),
    ).toBe(other.published[0]);
    const theirId = await beat(otherPlayer, otherDisplay, {
      downloadedPublicationId: held.published[0] ?? '',
    });
    const noId = await beat(otherPlayer, otherDisplay, { downloadedPublicationId: randomUUID() });
    expect(theirId.status).toBe(409);
    expect(noId.status).toBe(409);
    expect(await errorBody(theirId)).toEqual(await errorBody(noId));
    const theirDisplay = await beat(otherPlayer, held.displayIds[0] ?? '');
    const noDisplay = await beat(otherPlayer, randomUUID());
    expect(theirDisplay.status).toBe(403);
    expect(noDisplay.status).toBe(403);
    expect(await errorBody(theirDisplay)).toEqual(await errorBody(noDisplay));
    expect((await manifest(otherPlayer, `"${holdId}"`)).status).toBe(200);

    // The portal's data: the held organisation's own, and nothing of it reaches another's. Its
    // screen's status is to another organisation what a screen never issued is (404).
    const heldDisplay = held.displayIds[0] ?? '';
    const heldAt = await sessionHold(held.owner);
    expect(heldAt).toMatchObject({ state: 'locked', held: true });
    expect(await statusHolds(held.owner, [heldDisplay])).toEqual([
      { held: true, parked: false, holdFrom: heldAt.holdFrom },
    ]);
    // Its player has never reported: it reads as such, keeps its hold day, and is not counted.
    expect(await summaryOf(held.owner, heldDisplay)).toEqual({
      summary: 'awaiting_player',
      holdFrom: heldAt.holdFrom,
      heldCount: 0,
    });
    expect(await sessionHold(other.owner)).toEqual({
      state: 'active',
      holdFrom: null,
      held: false,
    });
    expect(await statusHolds(other.owner, [otherDisplay])).toEqual([NOT_HELD]);
    const theirStatus = await other.owner.fetch(ROUTES.displayStatus(heldDisplay));
    const noStatus = await other.owner.fetch(ROUTES.displayStatus(randomUUID()));
    expect(theirStatus.status).toBe(404);
    expect(noStatus.status).toBe(404);
    expect(await errorBody(theirStatus)).toEqual(await errorBody(noStatus));
    // Locked again, its notice about the first lock; and try-out: no hold day, nothing held.
    expect(await sessionHold(again.owner)).toEqual({
      state: 'locked',
      holdFrom: null,
      held: false,
    });
    expect(await statusHolds(again.owner, again.displayIds)).toEqual([NOT_HELD]);
    expect(await sessionHold(tryOut.owner)).toEqual({
      state: 'tryout',
      holdFrom: null,
      held: false,
    });
    expect(await statusHolds(tryOut.owner, tryOut.displayIds)).toEqual([NOT_HELD]);
  });
});

describe('a hold already announced (decision sheet, section 20 point 3)', () => {
  it('starts on its day after the contacts it was sent to are removed or replaced', async () => {
    const { org, owner, displayIds, players, published } = await fleet('Hold: contacts gone', 1);
    const displayId = displayIds[0] ?? '';
    const [player] = players as [PairedPlayer];
    const contact = `licence-${org.orgId}@example.com`;
    await asMigratorIn(org.orgId, (migrator) =>
      migrator.query(
        'INSERT INTO licence_contact (org_id, email, confirmed_at) VALUES ($1, $2, now())',
        [org.orgId, contact],
      ),
    );
    const lockedSince = new Date(appNow() - 40 * DAY_MS);
    await endLicencesAt(org, lockedSince);
    const h = holdDayAhead();
    await notice(org, 'ended', lockedSince, sentFor(h));
    expect(await manifestId(player)).toBe(published[0]);

    // Staff remove the confirmed contact and set a new one, not yet confirmed.
    await asMigratorIn(org.orgId, async (migrator) => {
      await migrator.query('DELETE FROM licence_contact WHERE org_id = $1', [org.orgId]);
      await migrator.query('INSERT INTO licence_contact (org_id, email) VALUES ($1, $2)', [
        org.orgId,
        `new-${contact}`,
      ]);
    });

    moveClockPast(h);
    const holdingId = await holdingOf(player, displayId);
    expect(await desiredBy(player, displayId)).toBe(holdingId);
    expect(await sessionHold(owner)).toEqual({ state: 'locked', holdFrom: isoOf(h), held: true });
    expect(await statusHolds(owner, [displayId])).toEqual([
      { held: true, parked: false, holdFrom: isoOf(h) },
    ]);

    // Its player reports, an error too: the summary is `held`, and the dashboard counts it (6.6).
    expect(await desiredBy(player, displayId, { playerState: 'error' })).toBe(holdingId);
    expect(await summaryOf(owner, displayId)).toEqual({
      summary: 'held',
      holdFrom: isoOf(h),
      heldCount: 1,
    });
    // A player that stops reporting reads `stale` and leaves the count, and keeps its hold day.
    t.advanceClock((t.ctx.config.limits.heartbeatStaleAfterSeconds + 1) * 1000);
    expect(await summaryOf(owner, displayId)).toEqual({
      summary: 'stale',
      holdFrom: isoOf(h),
      heldCount: 0,
    });
    expect(await statusHolds(owner, [displayId])).toEqual([
      { held: true, parked: false, holdFrom: isoOf(h) },
    ]);
  });

  it('gives a held screen an Emergency message with its holding id, and its end once it is cleared', async () => {
    const { org, owner, displayIds, players } = await fleet('Hold: emergency', 1);
    const displayId = displayIds[0] ?? '';
    const [player] = players as [PairedPlayer];
    const lockedSince = new Date(appNow() - 40 * DAY_MS);
    await endLicencesAt(org, lockedSince);
    const h = holdDayAhead();
    await notice(org, 'ended', lockedSince, sentFor(h));
    moveClockPast(h);
    const holdingId = await holdingOf(player, displayId);

    const answer = async (): Promise<HeartbeatResponse> => {
      const response = await beat(player, displayId, { schemaVersion: 2, emergency: null });
      expect(response.status, await response.clone().text()).toBe(200);
      return (await response.json()) as HeartbeatResponse;
    };
    const sent = await owner.fetch(ROUTES.emergencyMessages, {
      method: 'POST',
      json: {
        severity: 'emergency',
        content: { type: 'text', heading: 'Leave the building', body: '' },
        durationMinutes: 60,
        target: { scope: 'all' },
      },
      headers: { 'idempotency-key': randomUUID() },
    });
    expect(sent.status, await sent.clone().text()).toBe(201);
    const { id } = ((await sent.json()) as { message: { id: string } }).message;
    expect(await answer()).toMatchObject({ desiredPublicationId: holdingId, emergency: { id } });

    const cleared = await owner.fetch(`${ROUTES.emergencyMessages}/${id}/clear`, {
      method: 'POST',
    });
    expect(cleared.status).toBe(200);
    expect(await answer()).toMatchObject({ desiredPublicationId: holdingId, emergency: null });
  });

  it('gives a screen its Emergency message when the hold rule fails on a stored date, and answers it as not held; an error of the database still fails the report', async () => {
    const { org, owner, displayIds, players, published } = await fleet('Hold: rule fails', 1);
    const displayId = displayIds[0] ?? '';
    const [player] = players as [PairedPlayer];
    const lockedSince = new Date(appNow() - 40 * DAY_MS);
    await endLicencesAt(org, lockedSince);
    const h = holdDayAhead();
    await notice(org, 'ended', lockedSince, sentFor(h));
    moveClockPast(h);
    const holdingId = await holdingOf(player, displayId);
    const sent = await owner.fetch(ROUTES.emergencyMessages, {
      method: 'POST',
      json: {
        severity: 'emergency',
        content: { type: 'text', heading: 'Leave the building', body: '' },
        durationMinutes: 60,
        target: { scope: 'all' },
      },
      headers: { 'idempotency-key': randomUUID() },
    });
    expect(sent.status, await sent.clone().text()).toBe(201);
    const { id } = ((await sent.json()) as { message: { id: string } }).message;
    /** The player is drawing its holding screen. */
    const report = {
      schemaVersion: 2,
      emergency: null,
      downloadedPublicationId: holdingId,
      activePublicationId: holdingId,
      activeItemIndex: 0,
      playerState: 'playing',
    };

    // The server ends the hold's read, or the connection is lost at it: no report is taken.
    for (const mode of ['statement-timeout', 'backend-killed'] as const) {
      const fault = faults.arm({ mode, at: /FROM licence_notice/ });
      const failed = await beat(player, displayId, report);
      await expectError(failed, 'internal_error');
      await fault.delivered;
      expect(
        faults.databaseErrors().map((seen) => seen.sqlstate),
        mode,
      ).toEqual(mode === 'statement-timeout' ? ['57014'] : []);
      faults.disarmAll();
    }
    const healthy = await beat(player, displayId, report);
    expect(await healthy.json()).toMatchObject({
      desiredPublicationId: holdingId,
      emergency: { id },
    });

    const notJudged = (): unknown[] =>
      logs.lines
        .filter((line) => line.msg.startsWith('the hold of a screen could not be judged'))
        .map((line) => ({ level: line.level, displayId: line['displayId'] }));
    const before = notJudged().length;
    // No code writes an endless date, but the table takes one, and the driver gives a number for it.
    await asMigratorIn(org.orgId, (migrator) =>
      migrator.query(
        `INSERT INTO licence_notice
           (org_id, kind, about, first_attempt_at, last_attempt_at, attempts, sent_at, recipients)
         VALUES ($1, 'ended', 'infinity', $2, $2, 1, $2, 1)`,
        [org.orgId, lockedSince],
      ),
    );
    try {
      const response = await beat(player, displayId, report);
      expect(response.status, await response.clone().text()).toBe(200);
      expect(await response.json()).toMatchObject({
        accepted: true,
        desiredPublicationId: published[0],
        emergency: { id },
      });
      expect(notJudged().slice(before)).toEqual([{ level: 50, displayId }]);
    } finally {
      // The other files' notice jobs run over every organisation of this database.
      await asMigratorIn(org.orgId, (migrator) =>
        migrator.query("DELETE FROM licence_notice WHERE org_id = $1 AND about = 'infinity'", [
          org.orgId,
        ]),
      );
    }
  });
});

describe('the hold of a parked screen (rule B)', () => {
  it('[B26.8] holds only the parked screen from the H of its own row, releases it at the next poll once it is no longer parked, and holds it by the old date when it is parked again before the row closed', async () => {
    const { org, owner, displayIds, players, published } = await fleet('Hold B', 3);
    const [a = '', b = '', c = ''] = displayIds;
    const [playerA, playerB, playerC] = players as [PairedPlayer, PairedPlayer, PairedPlayer];
    const [publishedA, publishedB, publishedC] = published;

    // One licence for three screens: the two added last are parked.
    await endLicencesAt(org, new Date(appNow() - HOUR_MS));
    await addLicence(org, 1);
    const h = holdDayAhead();
    const seen = sentFor(h);
    // B was told; C's e-mail was tried and never handed over.
    await notice(org, 'parked', seen, seen, b);
    await notice(org, 'parked', seen, null, c);
    expect(await manifestId(playerB)).toBe(publishedB);
    expect(await desiredBy(playerB, b)).toBe(publishedB);
    // "Holding screen from ⟨H⟩" for the parked screen told of it, and for no other (6.6, 6.10).
    const parkedUntold: ScreenHold = { held: false, parked: true, holdFrom: null };
    expect(await statusHolds(owner, [a, b, c])).toEqual([
      NOT_HELD,
      { held: false, parked: true, holdFrom: isoOf(h) },
      parkedUntold,
    ]);
    expect(await sessionHold(owner)).toEqual({ state: 'active', holdFrom: null, held: false });

    const auditBefore = await count(org, 'audit_event');
    moveClockPast(h);
    const holdB = await holdingOf(playerB, b);
    expect(await desiredBy(playerB, b)).toBe(holdB);
    expect((await manifest(playerB, `"${holdB}"`)).status).toBe(304);
    // Not the screen that is not parked, and not the parked one that was never told.
    expect(await manifestId(playerA)).toBe(publishedA);
    expect(await desiredBy(playerA, a)).toBe(publishedA);
    expect(await manifestId(playerC)).toBe(publishedC);
    expect(await desiredBy(playerC, c)).toBe(publishedC);
    expect(await count(org, 'audit_event')).toBe(auditBefore);
    const heldParked: ScreenHold = { held: true, parked: true, holdFrom: isoOf(h) };
    expect(await statusHolds(owner, [a, b, c])).toEqual([NOT_HELD, heldParked, parkedUntold]);
    // The organisation is not held: the session's fields are rule A's alone.
    expect(await sessionHold(owner)).toEqual({ state: 'active', holdFrom: null, held: false });

    // Licences are added: B is released at its next poll. The job has not run, so its row is
    // still open.
    await addLicence(org, 3);
    expect(await manifestId(playerB)).toBe(publishedB);
    expect(await desiredBy(playerB, b, { downloadedPublicationId: holdB })).toBe(publishedB);
    expect(await statusHolds(owner, [a, b, c])).toEqual([NOT_HELD, NOT_HELD, NOT_HELD]);

    // They end again before the job closed the row: B is parked again and held at once, by the
    // old row's date.
    await endLicencesAt(org, new Date(appNow() - 60_000));
    await addLicence(org, 1);
    expect(await holdingOf(playerB, b)).toBe(holdB);
    expect(await desiredBy(playerB, b)).toBe(holdB);
    expect(await manifestId(playerA)).toBe(publishedA);
    expect(await statusHolds(owner, [a, b, c])).toEqual([NOT_HELD, heldParked, parkedUntold]);

    // The organisation locks: its own rule takes over, and no `ended` notice was handed over.
    await endLicencesAt(org, new Date(appNow() - 1000));
    expect(await manifestId(playerB)).toBe(publishedB);
    expect(await desiredBy(playerB, b)).toBe(publishedB);
    expect(await statusHolds(owner, [a, b, c])).toEqual([NOT_HELD, NOT_HELD, NOT_HELD]);
    expect(await sessionHold(owner)).toEqual({ state: 'locked', holdFrom: null, held: false });
  });
});

describe('a screen parked again after its `parked` row was closed (section 6.10)', () => {
  it('is not held by the closed row, however old: with no new e-mail it has no hold day', async () => {
    const { org, owner, displayIds, players, published } = await fleet('Hold B closed', 2);
    const [, b = ''] = displayIds;
    const [, playerB] = players as [PairedPlayer, PairedPlayer];
    await endLicencesAt(org, new Date(appNow() - HOUR_MS));
    await addLicence(org, 1);
    const h = holdDayAhead();
    const seen = sentFor(h);
    await notice(org, 'parked', seen, seen, b);
    moveClockPast(h);
    await holdingOf(playerB, b);

    // The job closes the row, as it does once the screen is no longer parked; the screen is
    // parked now, as one parked a second time is before its new e-mail.
    await asMigratorIn(org.orgId, (migrator) =>
      migrator.query(
        `UPDATE licence_notice SET closed_at = $2 WHERE org_id = $1 AND kind = 'parked'`,
        [org.orgId, new Date(appNow())],
      ),
    );
    expect(await manifestId(playerB)).toBe(published[1]);
    expect(await desiredBy(playerB, b)).toBe(published[1]);
    expect(await statusHolds(owner, [b])).toEqual([{ held: false, parked: true, holdFrom: null }]);
  });
});

describe('a parked screen with nothing published (section 6.1; decision 22, point 6)', () => {
  it('[B26.8] is never held, counted or dated, also past the hold day of its sent `parked` row', async () => {
    // Two screens on one licence: the second, added last, is parked and has nothing published.
    const { org, owner, displayIds, players } = await fleet('Hold B unpublished', 2, 1);
    const [a = '', b = ''] = displayIds;
    const [, playerB] = players as [PairedPlayer, PairedPlayer];
    await endLicencesAt(org, new Date(appNow() - HOUR_MS));
    await addLicence(org, 1);
    const h = holdDayAhead();
    const seen = sentFor(h);
    await notice(org, 'parked', seen, seen, b);
    const parkedOnly: ScreenHold = { held: false, parked: true, holdFrom: null };
    expect(await statusHolds(owner, [a, b])).toEqual([NOT_HELD, parkedOnly]);

    moveClockPast(h);
    // Its own slate (204), no hold day on its view, and no held count anywhere.
    expect(await manifestId(playerB)).toBeNull();
    expect(await statusHolds(owner, [a, b])).toEqual([NOT_HELD, parkedOnly]);
    expect(await summaryOf(owner, b)).toMatchObject({ holdFrom: null, heldCount: 0 });
    expect(await sessionHold(owner)).toEqual({ state: 'active', holdFrom: null, held: false });
  });
});

describe('the heartbeat of a screen not held (section 6.5)', () => {
  it("[B26.8] never reads the screen's row, whatever ids the report names, and refuses an unknown id that is not version 8", async () => {
    const { displayIds, players, published } = await fleet('Hold: row unread', 1);
    const displayId = displayIds[0] ?? '';
    const [player] = players as [PairedPlayer];
    const publicationId = published[0] ?? '';
    holdingRowReads = 0;
    // Names nothing, then only its own publication: the row is not read.
    expect(await desiredBy(player, displayId)).toBe(publicationId);
    expect(
      await desiredBy(player, displayId, {
        downloadedPublicationId: publicationId,
        activePublicationId: publicationId,
        activeItemIndex: 0,
        playerState: 'playing',
      }),
    ).toBe(publicationId);
    // A version 8 id never issued is accepted by its form; any other id never issued is refused.
    // (The rule A test shows the count sees the read of a held screen.)
    expect(await desiredBy(player, displayId, { downloadedPublicationId: V8_NEVER_ISSUED })).toBe(
      publicationId,
    );
    const unknown = await beat(player, displayId, { downloadedPublicationId: randomUUID() });
    expect(unknown.status).toBe(409);
    expect(holdingRowReads).toBe(0);
  });
});

describe('LICENCE_HOLDS_OFF (section 6.9)', () => {
  it('[B26.8] holds nothing, by rule A or B, in an API started with the switch on', async () => {
    const locked = await fleet('Hold off: locked', 1);
    const lockedSince = new Date(appNow() - 45 * DAY_MS);
    await endLicencesAt(locked.org, lockedSince);
    await notice(locked.org, 'ended', lockedSince, new Date(appNow() - 40 * DAY_MS));
    const [lockedPlayer] = locked.players as [PairedPlayer];
    const lockedDisplay = locked.displayIds[0] ?? '';

    const parked = await fleet('Hold off: parked', 2);
    await endLicencesAt(parked.org, new Date(appNow() - HOUR_MS));
    await addLicence(parked.org, 1);
    const parkedDisplay = parked.displayIds[1] ?? '';
    const told = new Date(appNow() - 40 * DAY_MS);
    await notice(parked.org, 'parked', told, told, parkedDisplay);
    const parkedPlayer = parked.players[1] as PairedPlayer;

    // Held where holds are on.
    const lockedHold = await holdingOf(lockedPlayer, lockedDisplay);
    const parkedHold = await holdingOf(parkedPlayer, parkedDisplay);
    const lockedOn = await sessionHold(locked.owner);
    expect(lockedOn).toMatchObject({ state: 'locked', held: true });
    expect(lockedOn.holdFrom).not.toBeNull();
    expect(await statusHolds(locked.owner, [lockedDisplay])).toEqual([
      { held: true, parked: false, holdFrom: lockedOn.holdFrom },
    ]);
    expect((await statusHolds(parked.owner, [parkedDisplay]))[0]).toMatchObject({
      held: true,
      parked: true,
    });

    // A second API on the same database with the switch on, its clock moved as far as the first's.
    const off = await startTestApp({ LICENCE_HOLDS_OFF: 'true' }, 1000);
    try {
      off.advanceClock(appNow() - off.ctx.now().getTime());
      expect(await manifestId(lockedPlayer, off)).toBe(locked.published[0]);
      expect(await manifestId(parkedPlayer, off)).toBe(parked.published[1]);
      for (const [player, displayId, holdId, stored] of [
        [lockedPlayer, lockedDisplay, lockedHold, locked.published[0]],
        [parkedPlayer, parkedDisplay, parkedHold, parked.published[1]],
      ] as const) {
        seq += 1;
        // The holding id is still accepted, and the stored publication is the one to play.
        const response = await sendHeartbeat(
          off,
          player,
          heartbeatBody(displayId, seq, { downloadedPublicationId: holdId }),
        );
        expect(response.status).toBe(200);
        expect(((await response.json()) as HeartbeatResponse).desiredPublicationId).toBe(stored);
      }
      // The portal's data reads as before the hold: no hold day, nothing held (section 6.9).
      const lockedOff = await signIn(off, locked.org);
      expect(await sessionHold(lockedOff)).toEqual({
        state: 'locked',
        holdFrom: null,
        held: false,
      });
      expect(await statusHolds(lockedOff, [lockedDisplay])).toEqual([NOT_HELD]);
      const parkedOff = await signIn(off, parked.org);
      expect(await sessionHold(parkedOff)).toEqual({
        state: 'active',
        holdFrom: null,
        held: false,
      });
      expect(await statusHolds(parkedOff, [parkedDisplay])).toEqual([
        { held: false, parked: true, holdFrom: null },
      ]);
    } finally {
      await off.close();
    }
    // Turned back off (the first API): held again at the next poll.
    expect(await holdingOf(lockedPlayer, lockedDisplay)).toBe(lockedHold);
    expect(await sessionHold(locked.owner)).toEqual(lockedOn);
  });
});
