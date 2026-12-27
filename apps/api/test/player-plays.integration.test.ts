/**
 * `POST /player/plays` and the play record purge (CMS-16, DEC-42;
 * docs/portal-v2/stage-c-playback-report.md sections 3, 5.2 and 6; docs/player-protocol-v1.md
 * section 13; migration 0021). Each test drives the real API against PostgreSQL.
 *
 * What is held here:
 * - a batch is stored whole, once, for the display, registration and organisation of the
 *   credential, and the item of each row is read from the stored manifest;
 * - a record the server will not store is dropped and counted, and the batch still answers 200:
 *   every drop reason, and the limits at their edges (the exact edges of the time window and of
 *   `plays` are in src/player-plays.test.ts; here the clock is the database's, so a margin);
 * - another display's and another organisation's publication answer as an id never issued;
 * - a revoked or replaced registration stores nothing, at the credential lookup and inside the
 *   window after it (D8);
 * - the body limit, the rate limit, the daily limit per display, and what a browser sees of
 *   each error reply (CORS);
 * - the route and the heartbeat do not wait for each other;
 * - housekeeping removes old batches in rounds, by the server's receive time.
 *
 * The rows are read back as the runtime role under the organisation's own context. Where a test
 * has to change a row no route changes (a receive time in the past, a day of batches), it does
 * so as the table's owner, and says so.
 */
import { randomUUID } from 'node:crypto';
import {
  ABSOLUTE,
  ManifestV9Schema,
  PLAY_BATCHES_PER_MINUTE,
  PLAY_RECORD_MAX_AGE_MS,
  PLAY_RECORD_MAX_AHEAD_MS,
  isPlayTimeUncertain,
  PLAY_RECORDS_PER_DISPLAY_PER_DAY,
  PLAY_TIME_UNCERTAIN_SKEW_MS,
  PlayBatchResponseSchema,
  PlayBatchSchema,
  ROUTES,
} from '@tinnox/contracts';
import { withOrg } from '@tinnox/db/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { purgePlayRecords, purgePlayTotals } from '../src/housekeeping.ts';
import {
  PLAY_BATCH_FACTS_SQL,
  PLAY_ITEMS_SQL,
  PLAY_OVERLAP_SQL,
  playOverlapValues,
  type PlayItemRow,
} from '../src/player-plays.ts';
import {
  appItem,
  asMigratorIn,
  assignLayout,
  assignPlaylist,
  assignSchedule,
  capturedLogs,
  createApp,
  createDisplay,
  createLayout,
  createWayfindingApp,
  createOrg,
  createPlaylist,
  createSchedule,
  desiredPublicationId,
  expectError,
  imageItem,
  layoutZones,
  pairPlayer,
  PLAYER_ORIGIN,
  publishedWayfindingMap,
  publishImages,
  push,
  reachedBefore,
  readyImage,
  readyVideo,
  scheduleEvent,
  signIn,
  startTestApp,
  statementHolds,
  switchWayfinding,
  type Operator,
  type PairedPlayer,
  type TestApp,
  type TestOrg,
} from './support.ts';

/** The one write of the route (src/player-plays.ts, PLAY_STORE_SQL). */
const STORE = /INSERT INTO play_batch/;
/** The heartbeat's write: its row lock on display_delivery is held (src/routes/player.ts). */
const HEARTBEAT_WRITE = /^UPDATE display_delivery\s+SET reporting_registration_id/;

type Json = Record<string, unknown>;

interface Screen {
  readonly id: string;
  readonly player: PairedPlayer;
  readonly publicationId: string;
  /** The media of the publication's items, in order: 5 s images. */
  readonly mediaIds: readonly string[];
}

interface BatchRow {
  readonly org_id: string;
  readonly registration_id: string;
  readonly batch_id: string;
  readonly sent_at: Date;
  readonly received_at: Date;
  readonly records: number;
  readonly dropped: number;
  readonly lost: number;
  readonly over_limit: boolean;
}

interface RecordRow {
  readonly org_id: string;
  readonly batch_id: string;
  readonly publication_id: string;
  readonly item_index: number;
  readonly zone: number;
  readonly media_id: string | null;
  readonly app_id: string | null;
  readonly ended_at: Date;
  readonly received_at: Date;
  readonly duration_ms: number;
  readonly plays: number;
  readonly end_reason: string;
  readonly obscured: string;
  readonly clock: string;
  readonly time_uncertain: boolean;
  readonly evidence_type: string;
}

const ago = (ms: number): string => new Date(Date.now() - ms).toISOString();

/** One record of the publication's first item that ended 20 seconds ago. */
const rec = (publicationId: string, over: Json = {}): Json => ({
  publicationId,
  itemIndex: 0,
  zone: 0,
  endedAt: ago(20_000),
  durationMs: 5000,
  plays: 1,
  end: 'completed',
  obscured: 'none',
  clock: 'server',
  ...over,
});

const envelope = (records: readonly Json[], over: Json = {}): Json => ({
  schemaVersion: 1,
  batchId: randomUUID(),
  sentAt: new Date().toISOString(),
  lost: 0,
  records,
  ...over,
});

interface PlanNode {
  'Node Type': string;
  'Relation Name'?: string;
  'Index Name'?: string;
  'Index Cond'?: string;
  'Actual Loops'?: number;
  'Actual Rows'?: number;
  Plans?: PlanNode[];
}

/** How the database runs `sql` as the runtime role inside the organisation, and how long it took. */
async function explain(
  t: TestApp,
  org: TestOrg,
  sql: string,
  values: readonly unknown[],
): Promise<{ plan: PlanNode[]; ms: number; text: string }> {
  const nodes = (node: PlanNode): PlanNode[] => [node, ...(node.Plans ?? []).flatMap(nodes)];
  return withOrg(
    t.testSql('asks the database how it runs a statement of the route'),
    org.orgId,
    async (tx) => {
      const { rows } = await tx.query<{
        'QUERY PLAN': [{ Plan: PlanNode; 'Execution Time': number }];
      }>(`EXPLAIN (ANALYZE, FORMAT JSON) ${sql}`, values);
      const top = rows[0]?.['QUERY PLAN'][0];
      if (top === undefined) throw new Error('EXPLAIN returned no plan');
      const plan = nodes(top.Plan);
      return { plan, ms: top['Execution Time'], text: JSON.stringify(plan) };
    },
  );
}

describe('POST /player/plays', () => {
  const holds = statementHolds();
  const logs = capturedLogs();
  let t: TestApp;
  let orgA: TestOrg;
  let orgB: TestOrg;
  let alice: Operator;
  let bob: Operator;

  beforeAll(async () => {
    t = await startTestApp({}, 1000, { wrapPool: holds.wrapPool, logger: logs.logger });
    orgA = await createOrg('Plays A');
    orgB = await createOrg('Plays B');
    alice = await signIn(t, orgA);
    bob = await signIn(t, orgB);
  });
  afterEach(() => {
    holds.disarmAll();
  });
  afterAll(async () => {
    await t.close();
  });

  /** A paired screen with a publication of `images` 5-second images. */
  async function playing(
    operator: Operator,
    org: TestOrg,
    name: string,
    images = 2,
  ): Promise<Screen> {
    const display = await createDisplay(operator, org, name);
    const mediaIds: string[] = [];
    for (let i = 0; i < images; i += 1) mediaIds.push((await readyImage(t, operator)).id);
    const { publicationId } = await publishImages(operator, display.id, mediaIds);
    const player = await pairPlayer(t, operator, display.id);
    return { id: display.id, player, publicationId, mediaIds };
  }

  const send = (
    player: PairedPlayer,
    body: Json | string,
    headers: Record<string, string> = {},
  ): Promise<Response> =>
    fetch(`${t.url}${ROUTES.playerPlays}`, {
      method: 'POST',
      headers: { ...player.headers, 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });

  /** The reply of a 200, read as strictly as the player reads it. */
  async function replyOf(response: Response) {
    const text = await response.text();
    expect(response.status, text.slice(0, 300)).toBe(200);
    return PlayBatchResponseSchema.parse(JSON.parse(text));
  }

  const reading = () => t.testSql('reads the play batches and records a display stored');
  const batchesOf = (org: TestOrg, displayId: string): Promise<BatchRow[]> =>
    withOrg(reading(), org.orgId, async (tx) => {
      const { rows } = await tx.query<BatchRow>(
        `SELECT org_id, registration_id, batch_id, sent_at, received_at, records, dropped, lost,
                over_limit
         FROM play_batch WHERE display_id = $1 AND org_id = app_org_id() ORDER BY id`,
        [displayId],
      );
      return rows;
    });
  const recordsOf = (org: TestOrg, displayId: string): Promise<RecordRow[]> =>
    withOrg(reading(), org.orgId, async (tx) => {
      const { rows } = await tx.query<RecordRow>(
        `SELECT r.org_id, b.batch_id, r.publication_id, r.item_index, r.zone, r.media_id, r.app_id,
                r.ended_at, r.received_at, r.duration_ms, r.plays, r.end_reason, r.obscured,
                r.clock, r.time_uncertain, r.evidence_type
         FROM play_record r
         JOIN play_batch b ON b.id = r.batch AND b.org_id = r.org_id AND b.display_id = r.display_id
         WHERE r.display_id = $1 AND r.org_id = app_org_id() ORDER BY r.id`,
        [displayId],
      );
      return rows;
    });
  /** How many batch and record rows every organisation holds, asked as the tables' owner. */
  async function everyRow(): Promise<{ batches: number; records: number }> {
    let counted = { batches: 0, records: 0 };
    await asMigratorIn(orgA.orgId, async (client) => {
      // The owner is under row-level security too (FORCE): tinnox_definer reads every organisation.
      await client.query('SET LOCAL ROLE tinnox_definer');
      const { rows } = await client.query<{ batches: number; records: number }>(
        `SELECT (SELECT count(id)::int FROM public.play_batch) AS batches,
                (SELECT count(batch)::int FROM public.play_record) AS records`,
      );
      counted = rows[0] ?? counted;
    });
    return counted;
  }
  const revoke = (operator: Operator, displayId: string): Promise<Response> =>
    operator.fetch(`/api/displays/${displayId}/revoke-player`, { method: 'POST' });
  const heartbeat = (player: PairedPlayer, displayId: string, seq: number): Promise<Response> =>
    fetch(`${t.url}${ROUTES.playerHeartbeat}`, {
      method: 'POST',
      headers: { ...player.headers, 'content-type': 'application/json' },
      body: JSON.stringify({
        schemaVersion: 1,
        seq,
        sentAt: new Date().toISOString(),
        displayId,
        downloadedPublicationId: null,
        activePublicationId: null,
        activeItemIndex: null,
        playerState: 'idle',
        staging: null,
        errors: [],
        player: { version: 'test', storagePersisted: null, online: true },
      }),
    });
  /** The log lines of one batch. */
  const logged = (batchId: unknown) => logs.lines.filter((line) => line['batchId'] === batchId);

  /* ------------------------------------------------------------------ stored */

  describe('a batch that is stored', () => {
    it('[B21] stores every record once, for the display, registration and organisation of the credential, with the item read from the manifest', async () => {
      const s = await playing(alice, orgA, 'Happy path');
      const endedAt = ago(30_000);
      const sentAt = new Date().toISOString();
      const batch = envelope(
        [
          rec(s.publicationId, { endedAt }),
          rec(s.publicationId, {
            itemIndex: 1,
            endedAt: ago(28_000),
            durationMs: 1234,
            plays: 0,
            end: 'cut',
            obscured: 'emergency',
            clock: 'floor',
          }),
          rec(s.publicationId, { end: 'running', obscured: 'hidden', clock: 'device' }),
        ],
        { sentAt, lost: 7 },
      );
      // What the player builds parses with the contract it builds it with.
      expect(PlayBatchSchema.safeParse(batch).success).toBe(true);
      const before = Date.now();
      const response = await send(s.player, batch);
      expect(await replyOf(response)).toEqual({ stored: 3, dropped: 0, duplicate: false });
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('content-type')).toContain('application/json');

      const [stored, ...more] = await batchesOf(orgA, s.id);
      expect(more).toEqual([]);
      expect(stored).toMatchObject({
        org_id: orgA.orgId,
        registration_id: s.player.registrationId,
        batch_id: batch['batchId'],
        records: 3,
        dropped: 0,
        lost: 7,
        over_limit: false,
      });
      expect(stored?.sent_at.toISOString()).toBe(sentAt);
      // The receive time is the database's own, not the player's `sentAt`.
      const receivedAt = stored?.received_at.getTime() ?? 0;
      expect(Math.abs(receivedAt - before)).toBeLessThan(60_000);

      const rows = await recordsOf(orgA, s.id);
      expect(rows).toHaveLength(3);
      expect(rows[0]).toMatchObject({
        org_id: orgA.orgId,
        batch_id: batch['batchId'],
        publication_id: s.publicationId,
        item_index: 0,
        zone: 0,
        media_id: s.mediaIds[0],
        app_id: null,
        duration_ms: 5000,
        plays: 1,
        end_reason: 'completed',
        obscured: 'none',
        clock: 'server',
        time_uncertain: false,
        evidence_type: 'logged',
      });
      // `endedAt` is kept as the player sent it, and every row carries its batch's receive time.
      expect(rows[0]?.ended_at.toISOString()).toBe(endedAt);
      expect(rows.map((r) => r.received_at.getTime())).toEqual([
        receivedAt,
        receivedAt,
        receivedAt,
      ]);
      expect(rows[1]).toMatchObject({
        item_index: 1,
        media_id: s.mediaIds[1],
        duration_ms: 1234,
        plays: 0,
        end_reason: 'cut',
        obscured: 'emergency',
        clock: 'floor',
        time_uncertain: true,
      });
      expect(rows[2]).toMatchObject({
        end_reason: 'running',
        obscured: 'hidden',
        clock: 'device',
        time_uncertain: true,
      });
      // Nothing dropped and nothing odd: the route logs nothing for it.
      expect(logged(batch['batchId'])).toEqual([]);
    });

    it('reads an app and a video from the manifest: the app id with no media id, and the video’s own length as the bound of plays', async () => {
      const display = await createDisplay(alice, orgA, 'Apps and video');
      const app = await createApp(alice);
      const video = await readyVideo(t, alice, 7500);
      const playlistId = await createPlaylist(alice, 'App and video', [
        appItem(app.id, 10),
        { mediaId: video.id, durationMs: null, fit: 'cover' },
      ]);
      const published = await alice.fetch(`/api/playlists/${playlistId}/publish`, {
        method: 'POST',
        json: { displayId: display.id },
        headers: { 'idempotency-key': randomUUID() },
      });
      expect(published.status).toBe(201);
      const { publicationId } = (await published.json()) as { publicationId: string };
      const player = await pairPlayer(t, alice, display.id);

      const reply = await replyOf(
        await send(
          player,
          envelope([
            rec(publicationId, { itemIndex: 0, durationMs: 10_000, endedAt: ago(60_000) }),
            // 15 s of a 7.5 s video: two whole passes fit, and one more may have been under way.
            rec(publicationId, {
              itemIndex: 1,
              durationMs: 15_000,
              plays: 3,
              endedAt: ago(40_000),
            }),
            rec(publicationId, {
              itemIndex: 1,
              durationMs: 15_000,
              plays: 4,
              endedAt: ago(20_000),
            }),
          ]),
        ),
      );
      expect(reply).toEqual({ stored: 2, dropped: 1, duplicate: false });
      const rows = await recordsOf(orgA, display.id);
      expect(rows.map((r) => [r.item_index, r.media_id, r.app_id, r.plays])).toEqual([
        [0, null, app.id, 1],
        [1, video.id, null, 3],
      ]);
    });

    it('keeps a schedule’s playlists in zone 0: an index in a playlist that is not the default one is stored, and no zone but 0', async () => {
      const display = await createDisplay(alice, orgA, 'Scheduled');
      const [first, second, third] = [
        (await readyImage(t, alice)).id,
        (await readyImage(t, alice)).id,
        (await readyImage(t, alice)).id,
      ];
      const usual = await createPlaylist(alice, 'Usual', [imageItem(first)]);
      const daytime = await createPlaylist(alice, 'Daytime', [imageItem(second), imageItem(third)]);
      const schedule = await createSchedule(alice, 'Daytime schedule', usual, [
        scheduleEvent(daytime),
      ]);
      await assignSchedule(alice, display.id, schedule.id);
      expect((await push(alice, [display.id])).status).toBe(200);
      const publicationId = (await desiredPublicationId(alice, display.id)) ?? '';
      const player = await pairPlayer(t, alice, display.id);
      // A version 4 manifest: one flat list, the default playlist first, then the event's.
      const { manifest } = (await (
        await fetch(`${t.url}${ROUTES.playerManifest}`, { headers: player.headers })
      ).json()) as {
        manifest: { schemaVersion: number; schedule: { playlists: { count: number }[] } };
      };
      expect(manifest.schemaVersion).toBe(4);
      expect(manifest.schedule.playlists.map((run) => run.count)).toEqual([1, 2]);

      const batch = envelope([
        rec(publicationId, { itemIndex: 0, endedAt: ago(60_000) }),
        rec(publicationId, { itemIndex: 1, endedAt: ago(50_000) }),
        rec(publicationId, { itemIndex: 2, endedAt: ago(40_000) }),
        // The second playlist is a run of the list, not a zone.
        rec(publicationId, { itemIndex: 1, zone: 1 }),
        rec(publicationId, { itemIndex: 2, zone: 1 }),
        rec(publicationId, { itemIndex: 3 }),
      ]);
      expect(await replyOf(await send(player, batch))).toEqual({
        stored: 3,
        dropped: 3,
        duplicate: false,
      });
      expect(
        (await recordsOf(orgA, display.id)).map((r) => [r.item_index, r.zone, r.media_id]),
      ).toEqual([
        [0, 0, first],
        [1, 0, second],
        [2, 0, third],
      ]);
      expect(logged(batch['batchId'])).toMatchObject([{ droppedBy: { zone: 2, item_index: 1 } }]);
    });

    it('[B21] drops a record whose index is past the end of its publication’s list, and stores it as no other item', async () => {
      const s = await playing(alice, orgA, 'Past the list');
      const batch = envelope([
        rec(s.publicationId, { itemIndex: 1, endedAt: ago(40_000) }),
        rec(s.publicationId, { itemIndex: 2 }),
        rec(s.publicationId, { itemIndex: 3 }),
        rec(s.publicationId, { itemIndex: 499 }),
      ]);
      expect(await replyOf(await send(s.player, batch))).toEqual({
        stored: 1,
        dropped: 3,
        duplicate: false,
      });
      expect((await recordsOf(orgA, s.id)).map((r) => [r.item_index, r.media_id])).toEqual([
        [1, s.mediaIds[1]],
      ]);
      expect(logged(batch['batchId'])).toMatchObject([{ level: 30, droppedBy: { item_index: 3 } }]);
    });

    it('[B21] holds the zone of a layout to the run of the list the index lies in', async () => {
      const display = await createDisplay(alice, orgA, 'Zones');
      const [main1, main2, band1] = [
        (await readyImage(t, alice)).id,
        (await readyImage(t, alice)).id,
        (await readyImage(t, alice)).id,
      ];
      const main = await createPlaylist(alice, 'Main zone', [imageItem(main1), imageItem(main2)]);
      const band = await createPlaylist(alice, 'Band zone', [imageItem(band1)]);
      const layout = await createLayout(alice, 'Main and band', layoutZones(main, band));
      await assignLayout(alice, display.id, layout.id);
      expect((await push(alice, [display.id])).status).toBe(200);
      const publicationId = (await desiredPublicationId(alice, display.id)) ?? '';
      expect(publicationId).not.toBe('');
      const player = await pairPlayer(t, alice, display.id);

      const batch = envelope([
        rec(publicationId, { itemIndex: 0, zone: 0, endedAt: ago(50_000) }),
        rec(publicationId, { itemIndex: 1, zone: 0, endedAt: ago(40_000) }),
        // The band's one item is the third of the flat list, and plays in zone 1.
        rec(publicationId, { itemIndex: 2, zone: 1, endedAt: ago(40_000) }),
        // Each index in the other zone, and a zone the layout does not have.
        rec(publicationId, { itemIndex: 2, zone: 0 }),
        rec(publicationId, { itemIndex: 0, zone: 1 }),
        rec(publicationId, { itemIndex: 2, zone: 2 }),
        // Past the end of the list.
        rec(publicationId, { itemIndex: 3, zone: 1 }),
      ]);
      expect(await replyOf(await send(player, batch))).toEqual({
        stored: 3,
        dropped: 4,
        duplicate: false,
      });
      const rows = await recordsOf(orgA, display.id);
      expect(rows.map((r) => [r.item_index, r.zone, r.media_id])).toEqual([
        [0, 0, main1],
        [1, 0, main2],
        [2, 1, band1],
      ]);
      expect(logged(batch['batchId'])).toMatchObject([
        { msg: 'play records were dropped', droppedBy: { zone: 3, item_index: 1 } },
      ]);
    });

    it('[B21] stores a map’s play by its Wayfinding app, in a playlist and in a zone of a layout (manifest version 7)', async () => {
      await switchWayfinding(orgA, true);
      const campus = await publishedWayfindingMap(alice, 'Plays campus');
      // No code: this suite's API has no map host (MAP_ORIGIN), which a link's address needs.
      const map = await createWayfindingApp(alice, campus, { name: 'Plays map', linkId: null });
      const image = (await readyImage(t, alice)).id;

      // A playlist of an image and the map.
      const single = await createDisplay(alice, orgA, 'Map in a playlist');
      const playlist = await createPlaylist(alice, 'Map loop', [
        imageItem(image),
        appItem(map.id, 30),
      ]);
      await assignPlaylist(alice, single.id, playlist);
      expect((await push(alice, [single.id])).status).toBe(200);
      const singlePublication = (await desiredPublicationId(alice, single.id)) ?? '';
      const singlePlayer = await pairPlayer(t, alice, single.id);
      expect(
        await replyOf(
          await send(
            singlePlayer,
            envelope([rec(singlePublication, { itemIndex: 1, durationMs: 30_000 })]),
          ),
        ),
      ).toEqual({ stored: 1, dropped: 0, duplicate: false });
      expect(
        (await recordsOf(orgA, single.id)).map((r) => [r.item_index, r.zone, r.media_id, r.app_id]),
      ).toEqual([[1, 0, null, map.id]]);

      // A layout: an image in the main zone, the map in the band, which is zone 1.
      const zoned = await createDisplay(alice, orgA, 'Map in a zone');
      const main = await createPlaylist(alice, 'Beside the map', [imageItem(image)]);
      const band = await createPlaylist(alice, 'The map', [appItem(map.id, 30)]);
      const layout = await createLayout(alice, 'Image and map', layoutZones(main, band, 40));
      await assignLayout(alice, zoned.id, layout.id);
      expect((await push(alice, [zoned.id])).status).toBe(200);
      const zonedPublication = (await desiredPublicationId(alice, zoned.id)) ?? '';
      const zonedPlayer = await pairPlayer(t, alice, zoned.id);
      expect(
        await replyOf(
          await send(
            zonedPlayer,
            envelope([
              rec(zonedPublication, { itemIndex: 1, zone: 1, durationMs: 30_000 }),
              // The map's index in the main zone is no item of it.
              rec(zonedPublication, { itemIndex: 1, zone: 0, durationMs: 30_000 }),
            ]),
          ),
        ),
      ).toEqual({ stored: 1, dropped: 1, duplicate: false });
      expect(
        (await recordsOf(orgA, zoned.id)).map((r) => [r.item_index, r.zone, r.media_id, r.app_id]),
      ).toEqual([[1, 1, null, map.id]]);
    });

    it('stores a hundred records in one batch, identical ones included, and logs that they overlap', async () => {
      const s = await playing(alice, orgA, 'A full batch');
      const one = rec(s.publicationId, { endedAt: ago(60_000) });
      const batch = envelope(Array.from({ length: 100 }, () => one));
      const body = JSON.stringify(batch);
      // Past the heartbeat's body limit and inside this route's own.
      expect(body.length).toBeGreaterThan(ABSOLUTE.maxHeartbeatBodyBytes);
      expect(body.length).toBeLessThan(ABSOLUTE.maxPlayBatchBodyBytes);
      expect(await replyOf(await send(s.player, body))).toEqual({
        stored: 100,
        dropped: 0,
        duplicate: false,
      });
      expect(await batchesOf(orgA, s.id)).toMatchObject([{ records: 100, dropped: 0 }]);
      expect(await recordsOf(orgA, s.id)).toHaveLength(100);
      // One player shows one item at a time in a zone: a hundred at once were made by hand.
      expect(logged(batch['batchId'])).toMatchObject([
        {
          level: 40,
          msg: 'play records overlap in a zone of one display',
          displayId: s.id,
          registrationId: s.player.registrationId,
          overlapping: { inBatch: 100, withStored: 0 },
        },
      ]);
    });

    it('logs records that overlap what the display already stored: the sign of a cloned player', async () => {
      const s = await playing(alice, orgA, 'Cloned');
      const first = envelope([
        rec(s.publicationId, { endedAt: ago(40_000) }),
        rec(s.publicationId, { itemIndex: 1, endedAt: ago(35_000) }),
      ]);
      expect(await replyOf(await send(s.player, first))).toMatchObject({ stored: 2 });
      expect(logged(first['batchId'])).toEqual([]);
      // The copy plays the same loop a few seconds off, and sends a batch of its own.
      const copy = envelope([
        rec(s.publicationId, { endedAt: ago(38_000) }),
        rec(s.publicationId, { itemIndex: 1, endedAt: ago(33_000) }),
        // After everything stored: shares no time.
        rec(s.publicationId, { endedAt: ago(20_000) }),
      ]);
      expect(await replyOf(await send(s.player, copy))).toMatchObject({ stored: 3, dropped: 0 });
      expect(logged(copy['batchId'])).toMatchObject([
        { level: 40, overlapping: { inBatch: 0, withStored: 2 } },
      ]);
      // Records that follow the stored ones in time are not a sign of anything.
      const next = envelope([rec(s.publicationId, { endedAt: ago(15_000) })]);
      expect(await replyOf(await send(s.player, next))).toMatchObject({ stored: 1 });
      expect(logged(next['batchId'])).toEqual([]);
    });
  });

  describe('a version 9 publication, whose schedule shows layouts (CMS-203)', () => {
    /** Two zones side by side, playing these runs. */
    const layout = (main: number, side: number): Json => ({
      zones: [main, side].map((playlist, i) => ({
        rect: { x: i * 100, y: 0, width: 100, height: 100 },
        playlist,
      })),
    });
    const event = (shows: Json): Json => ({
      ...shows,
      days: [true, true, true, true, true, true, true],
      start: '09:00',
      end: '17:00',
      startDate: null,
      endDate: null,
    });
    /**
     * Stores a version 9 publication of `runs` runs of one item each, the screen's own items over
     * and over, as the runtime role: no route writes version 9 yet.
     */
    async function publishV9(
      s: Screen,
      runs: number,
      layouts: Json[],
      events: Json[],
    ): Promise<string> {
      const id = randomUUID();
      const cut = { transition: 'cut', shuffle: false };
      await withOrg(
        t.testSql('stores a version 9 publication, which no route makes yet'),
        orgA.orgId,
        async (tx) => {
          const { rows } = await tx.query<{ manifest: { assets: Json[] } & Json }>(
            'SELECT manifest FROM publication WHERE id = $1 AND org_id = app_org_id()',
            [s.publicationId],
          );
          const like = rows[0]?.manifest;
          if (like === undefined) throw new Error('the screen has no publication');
          const assets = Array.from({ length: runs }, (_, i) => ({
            availableFrom: null,
            availableUntil: null,
            ...like.assets[i % like.assets.length],
          }));
          const manifest = ManifestV9Schema.parse({
            contentRect: null,
            timeZone: 'Australia/Sydney',
            rotation: 0,
            workingHours: null,
            ...like,
            ...cut,
            schemaVersion: 9,
            publicationId: id,
            assets,
            schedule: { playlists: assets.map(() => ({ count: 1, ...cut })), layouts, events },
          });
          await tx.query(
            `INSERT INTO publication
               (id, org_id, display_id, playlist_id, manifest, idempotency_key, created_by)
             SELECT $2::uuid, org_id, display_id, playlist_id, $3::jsonb, $2::uuid::text, created_by
             FROM publication WHERE id = $1 AND org_id = app_org_id()`,
            [s.publicationId, id, JSON.stringify(manifest)],
          );
        },
      );
      return id;
    }

    it('stores a record that names a second zone of a scheduled layout, and drops one that names a zone the document never puts the run in', async () => {
      const s = await playing(alice, orgA, 'Layouts in a schedule', 4);
      // Run 2 is the second zone of the layout and an event on the whole screen.
      const publicationId = await publishV9(
        s,
        4,
        [layout(1, 2)],
        [event({ layout: 0 }), event({ playlist: 2 }), event({ playlist: 3 })],
      );
      // The same items in another schedule of the same batch: here run 3 is the second zone.
      const other = await publishV9(
        s,
        4,
        [layout(1, 3)],
        [event({ layout: 0 }), event({ playlist: 2 })],
      );
      const batch = envelope([
        rec(publicationId, { itemIndex: 0, zone: 0, endedAt: ago(90_000) }),
        rec(publicationId, { itemIndex: 1, zone: 0, endedAt: ago(80_000) }),
        rec(publicationId, { itemIndex: 2, zone: 1, endedAt: ago(80_000) }),
        rec(publicationId, { itemIndex: 2, zone: 0, endedAt: ago(70_000) }),
        rec(other, { itemIndex: 3, zone: 1, endedAt: ago(60_000) }),
        // The main zone's run in the second, a run only ever on the whole screen, a zone the
        // layout does not have, and run 3 of the other schedule on the whole screen.
        rec(publicationId, { itemIndex: 1, zone: 1 }),
        rec(publicationId, { itemIndex: 3, zone: 1 }),
        rec(publicationId, { itemIndex: 2, zone: 2 }),
        rec(other, { itemIndex: 3, zone: 0 }),
        // The screen's older publication has no zones: judged as before, in the same batch.
        rec(s.publicationId, { itemIndex: 2, zone: 0, endedAt: ago(50_000) }),
        rec(s.publicationId, { itemIndex: 2, zone: 1 }),
        rec(publicationId, { itemIndex: 4, zone: 1 }),
      ]);
      expect(await replyOf(await send(s.player, batch))).toEqual({
        stored: 6,
        dropped: 6,
        duplicate: false,
      });
      expect(
        (await recordsOf(orgA, s.id)).map((r) => [
          r.publication_id,
          r.item_index,
          r.zone,
          r.media_id,
        ]),
      ).toEqual([
        [publicationId, 0, 0, s.mediaIds[0]],
        [publicationId, 1, 0, s.mediaIds[1]],
        [publicationId, 2, 1, s.mediaIds[2]],
        [publicationId, 2, 0, s.mediaIds[2]],
        [other, 3, 1, s.mediaIds[3]],
        [s.publicationId, 2, 0, s.mediaIds[2]],
      ]);
      expect(await batchesOf(orgA, s.id)).toMatchObject([{ records: 6, dropped: 6 }]);
      expect(logged(batch['batchId'])).toMatchObject([{ droppedBy: { zone: 5, item_index: 1 } }]);
    });

    it('reads the schedule block once for each publication, for a hundred records', async () => {
      const s = await playing(alice, orgA, 'One read of the schedule');
      const events = Array.from({ length: 50 }, (_, i) => event({ layout: i }));
      const layouts = Array.from({ length: 50 }, (_, i) => layout(i * 2, i * 2 + 1));
      const first = await publishV9(s, 100, layouts, events);
      const second = await publishV9(s, 100, layouts, events);
      const itemsOf = (named: string[]) =>
        withOrg(reading(), orgA.orgId, async (tx) => {
          const { rows } = await tx.query<PlayItemRow>(PLAY_ITEMS_SQL, [
            s.id,
            named,
            named.map((_, i) => i),
            [...new Set(named)],
          ]);
          expect(rows).toHaveLength(100);
          return rows.filter((row) => row.schedule !== null).map((row) => named[row.ord - 1]);
        });
      expect(await itemsOf(Array.from({ length: 100 }, () => first))).toEqual([first]);
      const two = Array.from({ length: 100 }, (_, i) => (i % 2 === 0 ? first : second));
      expect((await itemsOf(two)).sort()).toEqual([first, second].sort());
      // A publication without scheduled layouts gives none.
      expect(await itemsOf(Array.from({ length: 100 }, () => s.publicationId))).toEqual([]);

      // The route accepts each of the hundred in the zone its run is in.
      const records = Array.from({ length: 100 }, (_, i) =>
        rec(first, { itemIndex: i, zone: i % 2, endedAt: ago(20_000 + i * 6000) }),
      );
      expect(await replyOf(await send(s.player, envelope(records)))).toEqual({
        stored: 100,
        dropped: 0,
        duplicate: false,
      });
    });
  });

  /* --------------------------------------------------------------- duplicate */

  describe('a batch sent twice', () => {
    it('answers the duplicate reply and stores nothing, also when its content differs', async () => {
      const s = await playing(alice, orgA, 'Twice');
      const batch = envelope([rec(s.publicationId), rec(s.publicationId, { itemIndex: 1 })]);
      expect(await replyOf(await send(s.player, batch))).toEqual({
        stored: 2,
        dropped: 0,
        duplicate: false,
      });
      // As the player retries: the same id and records, `sentAt` stamped again.
      const again = { ...batch, sentAt: new Date(Date.now() + 5000).toISOString() };
      expect(await replyOf(await send(s.player, again))).toEqual({
        stored: 0,
        dropped: 0,
        duplicate: true,
      });
      // Another batch under the same id is not stored either, whatever it holds.
      const other = envelope([rec(s.publicationId), { nothing: true }], {
        batchId: batch['batchId'],
        lost: 99,
      });
      expect(await replyOf(await send(s.player, other))).toEqual({
        stored: 0,
        dropped: 0,
        duplicate: true,
      });
      const stored = await batchesOf(orgA, s.id);
      expect(stored).toMatchObject([{ records: 2, lost: 0 }]);
      expect(stored[0]?.sent_at.toISOString()).toBe(batch['sentAt']);
      expect(await recordsOf(orgA, s.id)).toHaveLength(2);
    });

    it('lets another display, of this or another organisation, use the same batch id', async () => {
      const mine = await playing(alice, orgA, 'Same id, mine', 1);
      const sibling = await playing(alice, orgA, 'Same id, sibling', 1);
      const theirs = await playing(bob, orgB, 'Same id, theirs', 1);
      const batchId = randomUUID();
      for (const [org, s] of [
        [orgA, mine],
        [orgA, sibling],
        [orgB, theirs],
      ] as const) {
        expect(
          await replyOf(await send(s.player, envelope([rec(s.publicationId)], { batchId }))),
        ).toEqual({ stored: 1, dropped: 0, duplicate: false });
        expect(await batchesOf(org, s.id)).toMatchObject([{ batch_id: batchId, records: 1 }]);
      }
    });

    it('stores one of two that arrive together: the second waits for the first and answers the duplicate reply', async () => {
      const s = await playing(alice, orgA, 'Together');
      const batch = envelope([rec(s.publicationId)]);
      // The first is stopped before its write; the second passes the "stored before" read too.
      const held = holds.hold((text) => STORE.test(text));
      const first = send(s.player, batch);
      await reachedBefore(held, first, 'the first of two equal batches');
      const second = await replyOf(await send(s.player, batch));
      held.release();
      expect(second).toEqual({ stored: 1, dropped: 0, duplicate: false });
      expect(await replyOf(await first)).toEqual({ stored: 0, dropped: 0, duplicate: true });
      expect(await batchesOf(orgA, s.id)).toHaveLength(1);
      expect(await recordsOf(orgA, s.id)).toHaveLength(1);
    });
  });

  /* ------------------------------------------------------------------ dropped */

  describe('a record the server will not store', () => {
    it('is dropped and counted for every reason, and the rest of the batch is stored', async () => {
      const s = await playing(alice, orgA, 'Every reason');
      const sibling = await playing(alice, orgA, 'Every reason, sibling', 1);
      const theirs = await playing(bob, orgB, 'Every reason, theirs', 1);
      const good = rec(s.publicationId, { endedAt: ago(90_000) });
      const batch = envelope([
        good,
        // invalid: outside the contract's ranges, a missing field, an unknown one.
        rec(s.publicationId, { durationMs: 0 }),
        rec(s.publicationId, { durationMs: 300_001 }),
        rec(s.publicationId, { plays: -1 }),
        rec(s.publicationId, { plays: 300_001 }),
        rec(s.publicationId, { zone: 4 }),
        rec(s.publicationId, { itemIndex: 500 }),
        rec(s.publicationId, { end: 'paused' }),
        rec(s.publicationId, { obscured: 'curtain' }),
        rec(s.publicationId, { clock: 'atomic' }),
        rec(s.publicationId, { endedAt: 'yesterday' }),
        rec(s.publicationId, { endedAt: '0000-01-01T00:00:00.000Z' }),
        rec('not-a-uuid'),
        (({ plays: _plays, ...rest }) => rest)(rec(s.publicationId)),
        // A record may not say what it was or where it played: the server reads both.
        rec(s.publicationId, { mediaId: theirs.mediaIds[0] }),
        rec(s.publicationId, { displayId: theirs.id }),
        {},
        // too_old and too_far_ahead.
        rec(s.publicationId, { endedAt: ago(PLAY_RECORD_MAX_AGE_MS + 60_000) }),
        rec(s.publicationId, { endedAt: ago(-PLAY_RECORD_MAX_AHEAD_MS - 60_000) }),
        // publication: a sibling display's, another organisation's, one never issued.
        rec(sibling.publicationId),
        rec(theirs.publicationId),
        rec(randomUUID()),
        // item_index: past the end of a list of two.
        rec(s.publicationId, { itemIndex: 2 }),
        rec(s.publicationId, { itemIndex: 499 }),
        // zone: the publication has no layout, so every item plays in zone 0.
        rec(s.publicationId, { zone: 1 }),
        // plays: more passes than fit in 5 s of a 5 s item, plus one.
        rec(s.publicationId, { plays: 3 }),
      ]);
      expect(await replyOf(await send(s.player, batch))).toEqual({
        stored: 1,
        dropped: 25,
        duplicate: false,
      });
      expect(await batchesOf(orgA, s.id)).toMatchObject([{ records: 1, dropped: 25 }]);
      const rows = await recordsOf(orgA, s.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.ended_at.toISOString()).toBe(good['endedAt']);
      // Ids and counts only (section 9).
      expect(logged(batch['batchId'])).toMatchObject([
        {
          level: 30,
          msg: 'play records were dropped',
          displayId: s.id,
          registrationId: s.player.registrationId,
          outcome: 'stored',
          stored: 1,
          dropped: 25,
          droppedBy: {
            invalid: 16,
            too_old: 1,
            too_far_ahead: 1,
            publication: 3,
            item_index: 2,
            zone: 1,
            plays: 1,
          },
        },
      ]);
      // Nothing reached the displays whose publications were named.
      expect(await batchesOf(orgA, sibling.id)).toEqual([]);
      expect(await batchesOf(orgB, theirs.id)).toEqual([]);
    });

    it('keeps the batch row when every record is dropped, so the report can say so', async () => {
      const s = await playing(alice, orgA, 'All dropped', 1);
      const batch = envelope([rec(randomUUID()), { durationMs: 1 }], { lost: 3 });
      expect(await replyOf(await send(s.player, batch))).toEqual({
        stored: 0,
        dropped: 2,
        duplicate: false,
      });
      expect(await batchesOf(orgA, s.id)).toMatchObject([
        { records: 0, dropped: 2, lost: 3, over_limit: false },
      ]);
      expect(await recordsOf(orgA, s.id)).toEqual([]);
      // And it is a batch like any other: sent again, it is a duplicate.
      expect(await replyOf(await send(s.player, batch))).toMatchObject({ duplicate: true });
    });

    it('[B21] holds the window of endedAt on the database’s clock: 8 days back, 5 minutes ahead', async () => {
      const s = await playing(alice, orgA, 'Window', 1);
      const MARGIN = 45_000;
      const sent = [
        rec(s.publicationId, { endedAt: ago(PLAY_RECORD_MAX_AGE_MS - MARGIN) }),
        rec(s.publicationId, { endedAt: ago(PLAY_RECORD_MAX_AGE_MS + MARGIN) }),
        rec(s.publicationId, { endedAt: ago(-PLAY_RECORD_MAX_AHEAD_MS + MARGIN) }),
        rec(s.publicationId, { endedAt: ago(-PLAY_RECORD_MAX_AHEAD_MS - MARGIN) }),
      ];
      // `sentAt` does not move the window: it is kept, never trusted (section 3.6).
      const batch = envelope(sent, { sentAt: ago(PLAY_RECORD_MAX_AGE_MS + MARGIN) });
      expect(await replyOf(await send(s.player, batch))).toEqual({
        stored: 2,
        dropped: 2,
        duplicate: false,
      });
      const rows = await recordsOf(orgA, s.id);
      expect(rows.map((r) => r.ended_at.toISOString())).toEqual([
        sent[0]?.['endedAt'],
        sent[2]?.['endedAt'],
      ]);
      expect(logged(batch['batchId'])).toMatchObject([
        { droppedBy: { too_old: 1, too_far_ahead: 1 } },
      ]);
    });

    it('[B21] marks a record "time uncertain" at insert: a clock that is not the server’s, or a batch sent more than two minutes from when it arrived', async () => {
      const s = await playing(alice, orgA, 'Time mark', 1);
      const MARGIN = 10_000;
      const clocks = ['server', 'floor', 'device'] as const;
      // The batch's own clock: on time, and inside and outside two minutes, behind and ahead.
      const skews = [
        0,
        PLAY_TIME_UNCERTAIN_SKEW_MS - MARGIN,
        -(PLAY_TIME_UNCERTAIN_SKEW_MS - MARGIN),
        PLAY_TIME_UNCERTAIN_SKEW_MS + MARGIN,
        -(PLAY_TIME_UNCERTAIN_SKEW_MS + MARGIN),
      ];
      const expected: boolean[][] = [];
      for (const [n, skew] of skews.entries()) {
        const batch = envelope(
          clocks.map((clock, i) =>
            rec(s.publicationId, { clock, endedAt: ago(3_600_000 * (n + 1) + i * 10_000) }),
          ),
          { sentAt: ago(skew) },
        );
        expect(await replyOf(await send(s.player, batch))).toEqual({
          stored: 3,
          dropped: 0,
          duplicate: false,
        });
        const skewed = Math.abs(skew) > PLAY_TIME_UNCERTAIN_SKEW_MS;
        expected.push([skewed, true, true]);
      }
      const rows = await recordsOf(orgA, s.id);
      expect(rows.map((r) => r.clock)).toEqual(skews.flatMap(() => [...clocks]));
      expect(rows.map((r) => r.time_uncertain)).toEqual(expected.flat());
      // And each stored mark is the contract's own rule over what was stored beside it.
      const batches = new Map((await batchesOf(orgA, s.id)).map((b) => [b.batch_id, b]));
      for (const row of rows) {
        const batch = batches.get(row.batch_id);
        expect(row.time_uncertain).toBe(
          isPlayTimeUncertain({
            clock: row.clock as (typeof clocks)[number],
            sentAt: batch?.sent_at.toISOString() ?? '',
            receivedAt: batch?.received_at.toISOString() ?? '',
          }),
        );
      }
    });

    it('[B21] holds plays to what fits in the time on screen at the item’s own duration, plus one', async () => {
      const s = await playing(alice, orgA, 'Plays', 1);
      const at = (n: number) => ago(n * 600_000);
      // The item is a 5 s image.
      const cases: [number, number, boolean][] = [
        [5000, 2, true],
        [5000, 3, false],
        [4999, 1, true],
        [4999, 2, false],
        [1, 1, true],
        [300_000, 61, true],
        [300_000, 62, false],
        [300_000, 300_000, false],
      ];
      const batch = envelope(
        cases.map(([durationMs, plays], n) =>
          rec(s.publicationId, { durationMs, plays, end: 'running', endedAt: at(n + 1) }),
        ),
      );
      const kept = cases.filter(([, , stored]) => stored);
      expect(await replyOf(await send(s.player, batch))).toEqual({
        stored: kept.length,
        dropped: cases.length - kept.length,
        duplicate: false,
      });
      const rows = await recordsOf(orgA, s.id);
      expect(rows.map((r) => [r.duration_ms, r.plays])).toEqual(kept.map(([d, p]) => [d, p]));
    });

    it('[B21] answers another organisation’s and another display’s publication exactly as one never issued', async () => {
      const s = await playing(alice, orgA, 'Probe', 1);
      const sibling = await playing(alice, orgA, 'Probe, sibling', 1);
      const theirs = await playing(bob, orgB, 'Probe, theirs', 1);
      const answers: string[] = [];
      for (const publicationId of [theirs.publicationId, sibling.publicationId, randomUUID()]) {
        const response = await send(s.player, envelope([rec(publicationId)]));
        answers.push(
          JSON.stringify({
            status: response.status,
            cache: response.headers.get('cache-control'),
            body: await response.json(),
          }),
        );
      }
      expect(new Set(answers).size).toBe(1);
      expect(JSON.parse(answers[0] ?? '{}')).toEqual({
        status: 200,
        cache: 'no-store',
        body: { stored: 0, dropped: 1, duplicate: false },
      });
      expect(await recordsOf(orgA, s.id)).toEqual([]);
      expect(await recordsOf(orgA, sibling.id)).toEqual([]);
      expect(await recordsOf(orgB, theirs.id)).toEqual([]);
    });
  });

  /* ------------------------------------------------------------------ envelope */

  describe('the envelope', () => {
    it('refuses a broken one with 400 validation_failed and stores nothing', async () => {
      const s = await playing(alice, orgA, 'Envelope', 1);
      const good = rec(s.publicationId);
      const broken: [string, Json | string][] = [
        ['no records', envelope([])],
        ['101 records', envelope(Array.from({ length: 101 }, () => good))],
        ['a record that is no object', envelope([good, 'text' as unknown as Json])],
        ['records that is no list', envelope([], { records: good })],
        ['a later schema version', envelope([good], { schemaVersion: 2 })],
        ['no schema version', (({ schemaVersion: _v, ...rest }) => rest)(envelope([good]))],
        ['a batch id that is no UUID', envelope([good], { batchId: 'batch-1' })],
        ['a time that is none', envelope([good], { sentAt: 'now' })],
        ['year 0000', envelope([good], { sentAt: '0000-01-01T00:00:00.000Z' })],
        ['lost below zero', envelope([good], { lost: -1 })],
        ['lost past an integer', envelope([good], { lost: 2_147_483_648 })],
        ['lost that is no integer', envelope([good], { lost: 1.5 })],
        // The display, the registration and the organisation are the credential's: the body has
        // no field for any of them, and the envelope is strict.
        ['a display id', envelope([good], { displayId: s.id })],
        ['a registration id', envelope([good], { registrationId: s.player.registrationId })],
        ['an organisation id', envelope([good], { orgId: orgA.orgId })],
        ['a list', '[]'],
        ['null', 'null'],
      ];
      for (const [what, body] of broken) {
        const error = await expectError(await send(s.player, body), 'validation_failed');
        expect(error.message, what).toBe('The batch is not valid.');
      }
      // Not JSON at all is the framework's 400.
      await expectError(await send(s.player, '{"schemaVersion":'), 'bad_request');
      expect(await batchesOf(orgA, s.id)).toEqual([]);
      // The edges that are allowed.
      expect(
        await replyOf(await send(s.player, envelope([good], { lost: 2_147_483_647 }))),
      ).toEqual({ stored: 1, dropped: 0, duplicate: false });
      expect(await batchesOf(orgA, s.id)).toMatchObject([{ lost: 2_147_483_647 }]);
    });

    it('[B21] refuses a body over 32 KiB with 413 payload_too_large, and accepts one just under', async () => {
      const s = await playing(alice, orgA, 'Body limit', 1);
      // An unknown field makes a record invalid, not the envelope: the padding is dropped.
      const padded = (bytes: number): string => {
        const batch = envelope([rec(s.publicationId), { padding: '' }]);
        const empty = JSON.stringify(batch).length;
        return JSON.stringify({
          ...batch,
          records: [rec(s.publicationId), { padding: 'x'.repeat(bytes - empty) }],
        });
      };
      const over = padded(ABSOLUTE.maxPlayBatchBodyBytes + 1);
      expect(over.length).toBe(ABSOLUTE.maxPlayBatchBodyBytes + 1);
      await expectError(await send(s.player, over), 'payload_too_large');
      expect(await batchesOf(orgA, s.id)).toEqual([]);

      const under = padded(ABSOLUTE.maxPlayBatchBodyBytes);
      expect(await replyOf(await send(s.player, under))).toEqual({
        stored: 1,
        dropped: 1,
        duplicate: false,
      });
    });
  });

  /* ---------------------------------------------------------------- credential */

  describe('the credential', () => {
    it('refuses a revoked one with 401 device_revoked and stores nothing', async () => {
      const s = await playing(alice, orgA, 'Revoked', 1);
      expect((await revoke(alice, s.id)).status).toBe(200);
      await expectError(await send(s.player, envelope([rec(s.publicationId)])), 'device_revoked');
      expect(await batchesOf(orgA, s.id)).toEqual([]);
    });

    it('[B21] stores nothing of a batch whose registration was revoked after the credential was accepted, and answers 200 (D8)', async () => {
      const s = await playing(alice, orgA, 'Revoked in the window', 1);
      const batch = envelope([rec(s.publicationId), rec(s.publicationId, { plays: 9 })]);
      const held = holds.hold((text) => STORE.test(text));
      const late = send(s.player, batch);
      await reachedBefore(held, late, 'the batch of a player about to be revoked');
      try {
        expect((await revoke(alice, s.id)).status).toBe(200);
      } finally {
        held.release();
      }
      // The player forgets the batch; its next request clears everything.
      expect(await replyOf(await late)).toEqual({ stored: 0, dropped: 2, duplicate: false });
      expect(await batchesOf(orgA, s.id)).toEqual([]);
      expect(await recordsOf(orgA, s.id)).toEqual([]);
      await expectError(await send(s.player, batch), 'device_revoked');
    });

    it('stores nothing for a registration that a new pairing of the display replaced, and the new player’s batch carries its own registration', async () => {
      const s = await playing(alice, orgA, 'Paired again', 1);
      const batch = envelope([rec(s.publicationId)]);
      const held = holds.hold((text) => STORE.test(text));
      const late = send(s.player, batch);
      await reachedBefore(held, late, 'the batch of a player about to be replaced');
      let replacement: PairedPlayer;
      try {
        replacement = await pairPlayer(t, alice, s.id);
      } finally {
        held.release();
      }
      expect(await replyOf(await late)).toEqual({ stored: 0, dropped: 1, duplicate: false });
      expect(await batchesOf(orgA, s.id)).toEqual([]);

      expect(await replyOf(await send(replacement, batch))).toEqual({
        stored: 1,
        dropped: 0,
        duplicate: false,
      });
      expect(await batchesOf(orgA, s.id)).toMatchObject([
        { registration_id: replacement.registrationId, records: 1 },
      ]);
      await expectError(await send(s.player, envelope([rec(s.publicationId)])), 'device_revoked');
    });

    it('never writes for another display or organisation: only the credential says where a batch is stored', async () => {
      const mine = await playing(alice, orgA, 'Mine', 1);
      const theirs = await playing(bob, orgB, 'Theirs', 1);
      const before = await everyRow();
      // B's player names A's publication and B's own.
      expect(
        await replyOf(
          await send(theirs.player, envelope([rec(mine.publicationId), rec(theirs.publicationId)])),
        ),
      ).toEqual({ stored: 1, dropped: 1, duplicate: false });
      expect(await batchesOf(orgA, mine.id)).toEqual([]);
      expect(await recordsOf(orgA, mine.id)).toEqual([]);
      expect(await recordsOf(orgB, theirs.id)).toMatchObject([
        { org_id: orgB.orgId, publication_id: theirs.publicationId, media_id: theirs.mediaIds[0] },
      ]);
      // One batch and one record more in the whole database.
      const after = await everyRow();
      expect(after).toEqual({ batches: before.batches + 1, records: before.records + 1 });
    });
  });

  /* ------------------------------------------------------------- the heartbeat */

  describe('beside the heartbeat', () => {
    it('touches nothing the heartbeat keeps', async () => {
      const s = await playing(alice, orgA, 'No heartbeat yet', 1);
      const delivery = () =>
        withOrg(reading(), orgA.orgId, async (tx) => {
          const row = await tx.query(
            `SELECT last_seq, last_heartbeat_at, reporting_registration_id, player_state,
                    active_publication_id, reported_schema_version
             FROM display_delivery WHERE display_id = $1 AND org_id = app_org_id()`,
            [s.id],
          );
          const log = await tx.query(
            'SELECT 1 FROM heartbeat_log WHERE display_id = $1 AND org_id = app_org_id()',
            [s.id],
          );
          return { row: row.rows[0], logged: log.rowCount };
        });
      const before = await delivery();
      expect(await replyOf(await send(s.player, envelope([rec(s.publicationId)])))).toMatchObject({
        stored: 1,
      });
      // A display that never reported is still one that never reported.
      expect(await delivery()).toEqual(before);
      expect(before.row).toMatchObject({ last_seq: null, last_heartbeat_at: null });

      expect((await heartbeat(s.player, s.id, 1)).status).toBe(200);
      const reported = await delivery();
      expect(await replyOf(await send(s.player, envelope([rec(s.publicationId)])))).toMatchObject({
        stored: 1,
      });
      expect(await delivery()).toEqual(reported);
    });

    it('does not wait for a heartbeat that holds its row lock, nor the heartbeat for a batch being stored', async () => {
      const s = await playing(alice, orgA, 'Side by side', 1);
      expect((await heartbeat(s.player, s.id, 1)).status).toBe(200);

      // A heartbeat stopped at its write: the display's delivery row is locked.
      const held = holds.hold((text) => HEARTBEAT_WRITE.test(text));
      const reporting = heartbeat(s.player, s.id, 2);
      await reachedBefore(held, reporting, 'the heartbeat');
      try {
        expect(await replyOf(await send(s.player, envelope([rec(s.publicationId)])))).toMatchObject(
          { stored: 1 },
        );
      } finally {
        held.release();
      }
      expect((await reporting).status).toBe(200);

      // A batch whose rows are written and not yet committed: what it holds are key-share locks
      // on the rows its keys name. The heartbeat is answered while they are held.
      await withOrg(
        t.testSql('holds an uncommitted play batch of the display open while it reports'),
        orgA.orgId,
        async (tx) => {
          await tx.query(
            `WITH b AS (
               INSERT INTO play_batch
                 (org_id, display_id, registration_id, batch_id, sent_at, records, dropped, lost)
               VALUES (app_org_id(), $1, $2, gen_random_uuid(), now(), 1, 0, 0)
               RETURNING id)
             INSERT INTO play_record
               (org_id, display_id, batch, publication_id, item_index, zone, media_id, ended_at,
                duration_ms, plays, end_reason, obscured, clock, time_uncertain, evidence_type)
             SELECT app_org_id(), $1, b.id, $3, 0, 0, $4, now(), 5000, 1, 'completed', 'none',
                    'server', false, 'logged' FROM b`,
            [s.id, s.player.registrationId, s.publicationId, s.mediaIds[0]],
          );
          const during = await heartbeat(s.player, s.id, 3);
          expect(during.status).toBe(200);
          expect(await during.json()).toMatchObject({ accepted: true });
        },
      );
    });
  });

  /* ---------------------------------------------------------------------- CORS */

  describe('what a browser sees (CORS)', () => {
    const allowed = (response: Response) => response.headers.get('access-control-allow-origin');
    const fromPlayer = { origin: PLAYER_ORIGIN };

    it('allows the preflight of the player origin and of no other', async () => {
      const preflight = (origin: string) =>
        fetch(`${t.url}${ROUTES.playerPlays}`, {
          method: 'OPTIONS',
          headers: {
            origin,
            'access-control-request-method': 'POST',
            'access-control-request-headers': 'authorization,content-type',
          },
        });
      const ok = await preflight(PLAYER_ORIGIN);
      expect(ok.status).toBe(204);
      expect(allowed(ok)).toBe(PLAYER_ORIGIN);
      expect(ok.headers.get('access-control-allow-methods')).toContain('POST');
      const headers = ok.headers.get('access-control-allow-headers')?.toLowerCase() ?? '';
      expect(headers).toContain('authorization');
      expect(headers).toContain('content-type');
      expect(ok.headers.get('access-control-allow-credentials')).toBeNull();
      expect(allowed(await preflight('https://attacker.example'))).toBeNull();
    });

    it('lets the player origin read the 200 and every error reply of the route', async () => {
      const s = await playing(alice, orgA, 'CORS', 1);
      const good = envelope([rec(s.publicationId)]);

      const stored = await send(s.player, good, fromPlayer);
      expect(stored.status).toBe(200);
      expect(allowed(stored)).toBe(PLAYER_ORIGIN);
      const duplicate = await send(s.player, good, fromPlayer);
      expect(await replyOf(duplicate)).toMatchObject({ duplicate: true });
      expect(allowed(duplicate)).toBe(PLAYER_ORIGIN);

      // 400: the player drops the batch. 413: it halves it. Both must be readable, or the
      // browser reports a network error and the player retries the same batch for ever.
      const invalid = await send(s.player, envelope([]), fromPlayer);
      await expectError(invalid, 'validation_failed');
      expect(allowed(invalid)).toBe(PLAYER_ORIGIN);
      const large = await send(
        s.player,
        JSON.stringify(envelope([{ padding: 'x'.repeat(ABSOLUTE.maxPlayBatchBodyBytes) }])),
        fromPlayer,
      );
      await expectError(large, 'payload_too_large');
      expect(allowed(large)).toBe(PLAYER_ORIGIN);

      // 401, without a credential and with a revoked one: the player clears everything.
      const anonymous = await fetch(`${t.url}${ROUTES.playerPlays}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...fromPlayer },
        body: JSON.stringify(good),
      });
      await expectError(anonymous, 'unauthenticated');
      expect(allowed(anonymous)).toBe(PLAYER_ORIGIN);
      expect((await revoke(alice, s.id)).status).toBe(200);
      const revoked = await send(s.player, envelope([rec(s.publicationId)]), fromPlayer);
      await expectError(revoked, 'device_revoked');
      expect(allowed(revoked)).toBe(PLAYER_ORIGIN);
    });

    it('gives another origin nothing to read', async () => {
      const s = await playing(alice, orgA, 'CORS, elsewhere', 1);
      const response = await send(s.player, envelope([rec(s.publicationId)]), {
        origin: 'https://attacker.example',
      });
      expect(allowed(response)).toBeNull();
      await response.arrayBuffer();
    });
  });

  /* --------------------------------------------------------------- daily limit */

  describe('the daily limit per display', () => {
    /**
     * Batch rows of a day, written as the tables' owner: 4 000 batches through the route would
     * take minutes, and no route sets a receive time. `records` is what the limit sums; no
     * record rows are needed for it.
     */
    const seedBatches = (
      s: Screen,
      org: TestOrg,
      count: number,
      records: number,
      age: string,
    ): Promise<void> =>
      asMigratorIn(org.orgId, (client) =>
        client.query(
          `INSERT INTO play_batch
             (org_id, display_id, registration_id, batch_id, sent_at, received_at, records,
              dropped, lost)
           SELECT $1::uuid, $2::uuid, $3::uuid, gen_random_uuid(), now(), now() - $6::interval,
                  $5::int, 0, 0
           FROM generate_series(1, $4::int)`,
          [org.orgId, s.id, s.player.registrationId, count, records, age],
        ),
      );
    const last = async (s: Screen) => (await batchesOf(orgA, s.id)).at(-1);

    it('[B21] stores a batch that reaches the limit, and none of one that would pass it', async () => {
      expect(PLAY_RECORDS_PER_DISPLAY_PER_DAY).toBe(400_000);
      const s = await playing(alice, orgA, 'Daily limit', 1);
      const other = await playing(alice, orgA, 'Daily limit, sibling', 1);
      // 399 990 records in the last day. Older ones do not count.
      await seedBatches(s, orgA, 3999, 100, '1 hour');
      await seedBatches(s, orgA, 1, 90, '23 hours 59 minutes');
      await seedBatches(s, orgA, 50, 100, '24 hours 1 minute');
      const records = (n: number) =>
        Array.from({ length: n }, (_, i) => rec(s.publicationId, { endedAt: ago(600_000 + i) }));

      // Eleven would make 400 001: whole or not at all, so none, and the batch row says why.
      const eleven = envelope(records(11), { lost: 4 });
      expect(await replyOf(await send(s.player, eleven))).toEqual({
        stored: 0,
        dropped: 11,
        duplicate: false,
      });
      expect(await last(s)).toMatchObject({
        batch_id: eleven['batchId'],
        records: 0,
        dropped: 11,
        lost: 4,
        over_limit: true,
      });
      expect(await recordsOf(orgA, s.id)).toEqual([]);
      expect(logged(eleven['batchId'])).toMatchObject([
        { msg: 'play records were dropped', outcome: 'over_limit', stored: 0, dropped: 11 },
      ]);
      // Sent again it is a duplicate, like any batch.
      expect(await replyOf(await send(s.player, eleven))).toMatchObject({ duplicate: true });

      // Ten make exactly 400 000.
      expect(await replyOf(await send(s.player, envelope(records(10))))).toEqual({
        stored: 10,
        dropped: 0,
        duplicate: false,
      });
      expect(await last(s)).toMatchObject({ records: 10, over_limit: false });
      // One more is over.
      expect(await replyOf(await send(s.player, envelope(records(1))))).toEqual({
        stored: 0,
        dropped: 1,
        duplicate: false,
      });
      expect(await last(s)).toMatchObject({ records: 0, dropped: 1, over_limit: true });
      // A batch with nothing to store is not "over the limit": its records were all invalid.
      expect(await replyOf(await send(s.player, envelope([rec(randomUUID())])))).toEqual({
        stored: 0,
        dropped: 1,
        duplicate: false,
      });
      expect(await last(s)).toMatchObject({ records: 0, dropped: 1, over_limit: false });
      expect(await recordsOf(orgA, s.id)).toHaveLength(10);

      // The limit is each display's own.
      expect(await replyOf(await send(other.player, envelope([rec(other.publicationId)])))).toEqual(
        { stored: 1, dropped: 0, duplicate: false },
      );

      // And it is the last 24 hours by the server's receive time: a day on, the display stores again.
      await asMigratorIn(orgA.orgId, (client) =>
        client.query(
          `UPDATE play_batch SET received_at = received_at - interval '24 hours'
           WHERE display_id = $1`,
          [s.id],
        ),
      );
      expect(await replyOf(await send(s.player, envelope(records(100))))).toEqual({
        stored: 100,
        dropped: 0,
        duplicate: false,
      });
    });

    it('lets two batches that arrive together pass the limit, within the documented bound, and refuses the next', async () => {
      const s = await playing(alice, orgA, 'Daily limit, together', 1);
      await seedBatches(s, orgA, 3999, 100, '1 hour');
      await seedBatches(s, orgA, 1, 90, '1 hour');
      const ten = () =>
        envelope(
          Array.from({ length: 10 }, (_, i) =>
            rec(s.publicationId, { endedAt: ago(600_000 + i * 6000) }),
          ),
        );
      // 399 990 stored. The first batch of ten has read that sum and is stopped before its
      // write; the second reads the same sum, and both are under the limit by their own count.
      const held = holds.hold((text) => STORE.test(text));
      const first = send(s.player, ten());
      await reachedBefore(held, first, 'the first of two batches at the daily limit');
      const second = await replyOf(await send(s.player, ten()));
      held.release();
      expect(second).toEqual({ stored: 10, dropped: 0, duplicate: false });
      expect(await replyOf(await first)).toEqual({ stored: 10, dropped: 0, duplicate: false });

      // Ten over. The sum is read without a lock, so this is allowed; what bounds it is the
      // route limit: two windows of 30 batches of 100 records, per API process.
      const today = (await batchesOf(orgA, s.id)).reduce((sum, b) => sum + b.records, 0);
      expect(today).toBe(PLAY_RECORDS_PER_DISPLAY_PER_DAY + 10);
      expect(today).toBeLessThanOrEqual(
        PLAY_RECORDS_PER_DISPLAY_PER_DAY + 2 * PLAY_BATCHES_PER_MINUTE * 100,
      );
      // And the next batch sees the day as it is.
      expect(await replyOf(await send(s.player, ten()))).toEqual({
        stored: 0,
        dropped: 10,
        duplicate: false,
      });
      expect(await last(s)).toMatchObject({ over_limit: true, records: 0 });
    });

    it('looks for overlaps through the report index, a bounded read around each new record', async () => {
      const s = await playing(alice, orgA, 'Overlap, plan', 1);
      // 50 000 stored records of the display, one every six seconds: about three and a half days.
      await asMigratorIn(orgA.orgId, (client) =>
        client.query(
          `WITH b AS (
             INSERT INTO play_batch
               (org_id, display_id, registration_id, batch_id, sent_at, records, dropped, lost)
             VALUES ($1::uuid, $2::uuid, $3::uuid, gen_random_uuid(), now(), 100, 0, 0)
             RETURNING id)
           INSERT INTO play_record
             (org_id, display_id, batch, publication_id, item_index, zone, media_id, ended_at,
              duration_ms, plays, end_reason, obscured, clock, time_uncertain, evidence_type)
           SELECT $1::uuid, $2::uuid, b.id, $4::uuid, 0, 0, $5::uuid,
                  now() - make_interval(secs => 3600 + g * 6), 5000, 1, 'completed', 'none',
                  'server', false, 'logged'
           FROM b, generate_series(1, 50000) g`,
          [orgA.orgId, s.id, s.player.registrationId, s.publicationId, s.mediaIds[0]],
        ),
      );
      await asMigratorIn(orgA.orgId, (client) => client.query('ANALYZE public.play_record'));

      // A hundred new records inside the stored range, as a copy of the player would send them.
      const ends = Array.from({ length: 100 }, (_, i) => Date.now() - 7_200_000 - i * 6000 - 2000);
      const explained = await explain(
        t,
        orgA,
        PLAY_OVERLAP_SQL,
        playOverlapValues(
          s.id,
          ends.map((end) => ({ zone: 0, endedAt: new Date(end).toISOString(), durationMs: 5000 })),
        ),
      );
      const probe = explained.plan.find((node) => node['Index Name'] === 'play_record_report_idx');
      expect(probe, explained.text).toBeDefined();
      expect(probe?.['Index Cond'], explained.text).toContain('display_id');
      expect(probe?.['Index Cond'], explained.text).toContain('ended_at');
      // Once per new record, and never the whole table.
      expect(probe?.['Actual Loops'], explained.text).toBe(100);
      expect(
        explained.plan.filter(
          (node) => node['Node Type'] === 'Seq Scan' && node['Relation Name'] === 'play_record',
        ),
        explained.text,
      ).toEqual([]);
      expect(explained.ms, explained.text).toBeLessThan(2000);

      // And it counts them: each of the hundred shares three seconds with a stored record.
      const copy = envelope(
        ends.map((end) => rec(s.publicationId, { endedAt: new Date(end).toISOString() })),
      );
      expect(await replyOf(await send(s.player, copy))).toMatchObject({ stored: 100 });
      expect(logged(copy['batchId'])).toMatchObject([
        { level: 40, overlapping: { inBatch: 0, withStored: 100 } },
      ]);
    });

    it('sums the day from the index on (display_id, received_at), under row-level security', async () => {
      const s = await playing(alice, orgA, 'Daily limit, plan', 1);
      // A screen that plays around the clock sends a batch a minute: 1 440 batch rows in the last
      // day, and about ten days before it (the retention is 93 days, so the day is always a small
      // part of a display's rows). Ten days, not more: with seven displays that is some 115 000
      // rows, enough for the planner to choose the index, and the seed stays well inside the
      // test's 30 s on CI's runners (six weeks, some 430 000 rows, did not).
      const day = 24 * 60;
      const history = 14_400;
      await seedBatches(s, orgA, day, 50, '1 hour');
      await seedBatches(s, orgA, history, 50, '30 days');
      // The table is a fleet's, not one display's: six more screens with the same history.
      for (let i = 0; i < 6; i += 1) {
        const display = await createDisplay(alice, orgA, `Daily limit, fleet ${String(i)}`);
        const fleet = { ...s, id: display.id, player: await pairPlayer(t, alice, display.id) };
        await seedBatches(fleet, orgA, day, 50, '2 hours');
        await seedBatches(fleet, orgA, history, 50, '45 days');
      }
      await asMigratorIn(orgA.orgId, (client) => client.query('ANALYZE public.play_batch'));

      const explained = await explain(t, orgA, PLAY_BATCH_FACTS_SQL, [s.id, randomUUID()]);
      const { text } = explained;
      const summed = explained.plan.find(
        (node) => node['Index Name'] === 'play_batch_display_received_idx',
      );
      expect(summed, text).toBeDefined();
      expect(summed?.['Index Cond'], text).toContain('display_id');
      expect(summed?.['Index Cond'], text).toContain('received_at');
      // Its rows are then read from the table, not from the index alone: the tenant policy
      // filters on org_id, which the index does not carry beside `records`.
      // The batch table is never read whole (the small display table may be), and the "stored
      // before" read goes by the batch's own key.
      expect(
        explained.plan.filter(
          (node) => node['Node Type'] === 'Seq Scan' && node['Relation Name'] === 'play_batch',
        ),
        text,
      ).toEqual([]);
      expect(
        explained.plan.some((node) => node['Index Name'] === 'play_batch_once'),
        text,
      ).toBe(true);
      // Generous: what matters is the plan; the pool's statement timeout is 15 s.
      expect(explained.ms, text).toBeLessThan(2000);

      // And the read is right: 72 000 records in the day, so 100 more are stored.
      expect(
        await replyOf(
          await send(
            s.player,
            envelope(
              Array.from({ length: 100 }, (_, i) =>
                rec(s.publicationId, { endedAt: ago(600_000 + i * 6000) }),
              ),
            ),
          ),
        ),
      ).toEqual({ stored: 100, dropped: 0, duplicate: false });
    });
  });

  /* --------------------------------------------------------------------- purge */

  describe('the purge of old play records (housekeeping)', () => {
    const housekeeping = (
      size?: { batchesPerRound: number; maxRounds: number },
      retentionDays?: number,
    ) =>
      purgePlayRecords({
        db: t.ctx.db,
        limits:
          retentionDays === undefined
            ? t.config.limits
            : { ...t.config.limits, playRecordRetentionDays: retentionDays },
        ...(size === undefined ? {} : { size }),
      });
    /** Moves the receive time of a display's batches into the past, as the tables' owner. */
    const age = (org: TestOrg, displayId: string, days: number, batchId?: unknown) =>
      asMigratorIn(org.orgId, (client) =>
        client.query(
          `UPDATE play_batch SET received_at = now() - make_interval(days => $2)
           WHERE display_id = $1 AND ($3::uuid IS NULL OR batch_id = $3)`,
          [displayId, days, batchId ?? null],
        ),
      );

    it('removes batches past the retention with their records, in every organisation, in rounds, and leaves newer ones', async () => {
      // Whatever earlier tests left past the retention goes first, so the counts below are this test's.
      await housekeeping();
      expect(t.config.limits.playRecordRetentionDays).toBe(93);

      const mine = await playing(alice, orgA, 'Purge, mine', 1);
      const theirs = await playing(bob, orgB, 'Purge, theirs', 1);
      const old: Json[] = [];
      for (let i = 0; i < 4; i += 1) {
        const batch = envelope([rec(mine.publicationId), rec(mine.publicationId)]);
        old.push(batch);
        expect(await replyOf(await send(mine.player, batch))).toMatchObject({ stored: 2 });
        // Oldest first: 97, 96, 95 and 94 days.
        await age(orgA, mine.id, 97 - i, batch['batchId']);
      }
      const kept = envelope([rec(mine.publicationId)]);
      expect(await replyOf(await send(mine.player, kept))).toMatchObject({ stored: 1 });
      await age(orgA, mine.id, 92, kept['batchId']);
      const fresh = envelope([rec(mine.publicationId)]);
      expect(await replyOf(await send(mine.player, fresh))).toMatchObject({ stored: 1 });
      // Another organisation's old batch, with nothing stored of it.
      const empty = envelope([rec(randomUUID())]);
      expect(await replyOf(await send(theirs.player, empty))).toMatchObject({ stored: 0 });
      await age(orgB, theirs.id, 94);
      // A record that says it ended long ago is not old: only the receive time counts.
      const backdated = envelope([
        rec(theirs.publicationId, { endedAt: ago(PLAY_RECORD_MAX_AGE_MS - 60_000) }),
      ]);
      expect(await replyOf(await send(theirs.player, backdated))).toMatchObject({ stored: 1 });

      // Two rounds of two batches: the run stops at its bound with old batches left.
      const bounded = await housekeeping({ batchesPerRound: 2, maxRounds: 2 });
      expect(bounded).toEqual({ batches: 4, records: 8, rounds: 2, stopped: 'round_bound' });
      // Oldest first: all four of the first screen's went.
      expect((await batchesOf(orgA, mine.id)).map((b) => b.batch_id)).toEqual([
        kept['batchId'],
        fresh['batchId'],
      ]);
      expect((await batchesOf(orgB, theirs.id)).map((b) => b.batch_id)).toEqual([
        empty['batchId'],
        backdated['batchId'],
      ]);

      // The next run goes on, and stops when a round returns fewer than it asked for.
      const rest = await housekeeping({ batchesPerRound: 2, maxRounds: 50 });
      expect(rest).toEqual({ batches: 1, records: 0, rounds: 1, stopped: 'short_round' });
      expect((await batchesOf(orgB, theirs.id)).map((b) => b.batch_id)).toEqual([
        backdated['batchId'],
      ]);
      expect(await recordsOf(orgB, theirs.id)).toHaveLength(1);
      expect((await batchesOf(orgA, mine.id)).map((b) => b.batch_id)).toEqual([
        kept['batchId'],
        fresh['batchId'],
      ]);
      expect(await recordsOf(orgA, mine.id)).toHaveLength(2);
      // Nothing is left to do, with the defaults too.
      expect(await housekeeping()).toEqual({
        batches: 0,
        records: 0,
        rounds: 1,
        stopped: 'short_round',
      });

      // A purged batch id is free again; the 8-day window is what refuses its old records.
      expect(await replyOf(await send(mine.player, old[0] ?? {}))).toEqual({
        stored: 2,
        dropped: 0,
        duplicate: false,
      });
    });

    it('takes the retention from LIMIT_PLAY_RECORD_RETENTION_DAYS, and never goes under nine days', async () => {
      const s = await playing(alice, orgA, 'Purge, retention', 1);
      const batch = envelope([rec(s.publicationId)]);
      expect(await replyOf(await send(s.player, batch))).toMatchObject({ stored: 1 });
      await age(orgA, s.id, 10);
      expect(await housekeeping(undefined, 93)).toMatchObject({ batches: 0 });
      expect(await batchesOf(orgA, s.id)).toHaveLength(1);
      // The limit's own floor is nine days (packages/contracts/src/limits.ts); the function's too.
      // A round that fails is reported, not thrown: the run says what it removed before it.
      const refused = await housekeeping(undefined, 8);
      expect(refused).toMatchObject({ batches: 0, records: 0, rounds: 0, stopped: 'failed' });
      expect(String((refused.error as Error).message)).toMatch(/at least nine days/);
      expect(await batchesOf(orgA, s.id)).toHaveLength(1);
      // With whatever else in the database is older than nine days: the batches of the tests above.
      // In the largest rounds the function takes: the plan tests above left some 100 000 batch rows.
      const purged = await housekeeping({ batchesPerRound: 10_000, maxRounds: 200 }, 9);
      expect(purged.stopped).toBe('short_round');
      expect(purged.batches).toBeGreaterThanOrEqual(1);
      expect(purged.records).toBeGreaterThanOrEqual(1);
      expect(await batchesOf(orgA, s.id)).toEqual([]);
      expect(await recordsOf(orgA, s.id)).toEqual([]);
    });

    it('removes the totals of blocks a day past the retention, in every organisation, in rounds, and keeps the rest', async () => {
      const purge = (
        size?: { rowsPerRound: number; maxRounds: number },
        retentionDays = t.config.limits.playRecordRetentionDays,
      ) =>
        purgePlayTotals({
          db: t.ctx.db,
          limits: { ...t.config.limits, playRecordRetentionDays: retentionDays },
          ...(size === undefined ? {} : { size }),
        });
      await purge();
      const mine = await playing(alice, orgA, 'Totals, mine', 1);
      const theirs = await playing(bob, orgB, 'Totals, theirs', 1);
      /** Plants one record that ended `days` days (and a minute more) ago; the trigger adds it up. */
      const plant = (org: TestOrg, on: { id: string; publicationId: string }, days: number) =>
        asMigratorIn(org.orgId, (client) =>
          client.query(
            `WITH b AS (
               INSERT INTO play_batch (org_id, display_id, registration_id, batch_id, sent_at,
                                       records, dropped, lost)
               SELECT $1, $2, pr.id, gen_random_uuid(), now(), 1, 0, 0
               FROM player_registration pr WHERE pr.display_id = $2 AND pr.revoked_at IS NULL
               RETURNING id
             )
             INSERT INTO play_record (org_id, display_id, batch, publication_id, item_index, zone,
                                      media_id, ended_at, duration_ms, plays, end_reason, obscured,
                                      clock, time_uncertain, evidence_type)
             SELECT $1, $2, b.id, $3, 0, 0, gen_random_uuid(),
                    now() - make_interval(days => $4, mins => 1), 1000, 1, 'completed', 'none',
                    'server', false, 'logged'
             FROM b`,
            [org.orgId, on.id, on.publicationId, days],
          ),
        );
      const totals = async (org: TestOrg, id: string): Promise<unknown> => {
        let found: unknown;
        await asMigratorIn(org.orgId, async (client) => {
          const { rows } = await client.query<{ quarters: number; days: number }>(
            `SELECT (SELECT count(*)::int FROM play_quarter WHERE display_id = $1) AS quarters,
                    (SELECT count(*)::int FROM play_day WHERE display_id = $1) AS days`,
            [id],
          );
          found = rows[0];
        });
        return found;
      };
      for (const days of [97, 96, 95, 92, 0]) await plant(orgA, mine, days);
      await plant(orgB, theirs, 95);

      // One row of each table a round, two rounds: the bound, with old rows left.
      expect(await purge({ rowsPerRound: 1, maxRounds: 2 })).toEqual({
        quarters: 2,
        days: 2,
        rounds: 2,
        stopped: 'round_bound',
      });
      // Oldest first: the two oldest of the first organisation went.
      expect(await totals(orgA, mine.id)).toEqual({ quarters: 3, days: 3 });
      expect(await totals(orgB, theirs.id)).toEqual({ quarters: 1, days: 1 });
      expect(await purge()).toEqual({ quarters: 2, days: 2, rounds: 1, stopped: 'short_round' });
      expect(await totals(orgA, mine.id)).toEqual({ quarters: 2, days: 2 });
      expect(await totals(orgB, theirs.id)).toEqual({ quarters: 0, days: 0 });
      // Under the function's floor of nine days the run reports the refusal and removes nothing:
      // a day is added to the retention, so 7 is the first that asks for less.
      const refused = await purge(undefined, 7);
      expect(refused).toMatchObject({ quarters: 0, days: 0, rounds: 0, stopped: 'failed' });
      expect(String((refused.error as Error).message)).toMatch(/at least nine days/);
      expect(await totals(orgA, mine.id)).toEqual({ quarters: 2, days: 2 });
    });

    it('keeps the totals of a day until its last record is past the retention, and goes on while either table has a full round', async () => {
      const kept = await playing(alice, orgA, 'Totals, edges', 1);
      const media = randomUUID();
      /** Plants records of one item that ended at `ends` (SQL for a set of instants). */
      const plant = (ends: string) =>
        asMigratorIn(orgA.orgId, (client) =>
          client.query(
            `WITH b AS (
               INSERT INTO play_batch (org_id, display_id, registration_id, batch_id, sent_at,
                                       records, dropped, lost)
               SELECT $1, $2, pr.id, gen_random_uuid(), now(), 1, 0, 0
               FROM player_registration pr WHERE pr.display_id = $2 AND pr.revoked_at IS NULL
               RETURNING id
             )
             INSERT INTO play_record (org_id, display_id, batch, publication_id, item_index, zone,
                                      media_id, ended_at, duration_ms, plays, end_reason, obscured,
                                      clock, time_uncertain, evidence_type)
             SELECT $1, $2, b.id, $3, 0, 0, $4, e.at, 1000, 1, 'completed', 'none', 'server',
                    false, 'logged'
             FROM b CROSS JOIN (${ends}) AS e(at)`,
            [orgA.orgId, kept.id, kept.publicationId, media],
          ),
        );
      const left = async (): Promise<unknown> => {
        let found: unknown;
        await asMigratorIn(orgA.orgId, async (client) => {
          const { rows } = await client.query<{ quarters: number; days: number }>(
            `SELECT (SELECT count(*)::int FROM play_quarter WHERE display_id = $1) AS quarters,
                    (SELECT count(*)::int FROM play_day WHERE display_id = $1) AS days`,
            [kept.id],
          );
          found = rows[0];
        });
        return found;
      };
      const purge = (size?: { rowsPerRound: number; maxRounds: number }) =>
        purgePlayTotals({
          db: t.ctx.db,
          limits: t.config.limits,
          ...(size === undefined ? {} : { size }),
        });
      await purge();

      // Exactly the retention ago: its blocks started before that, and are kept a day longer.
      const { playRecordRetentionDays: days } = t.config.limits;
      await plant(`SELECT now() - make_interval(days => ${String(days)})`);
      expect(await purge()).toMatchObject({ quarters: 0, days: 0 });
      expect(await left()).toEqual({ quarters: 1, days: 1 });

      // Six quarters of one old day: the days run short in the first round, the quarters do not.
      await plant(
        `SELECT date_trunc('day', now(), 'UTC') - make_interval(days => ${String(days + 5)})
                + make_interval(mins => 15 * n) FROM generate_series(0, 5) AS n`,
      );
      expect(await left()).toEqual({ quarters: 7, days: 2 });
      expect(await purge({ rowsPerRound: 2, maxRounds: 100 })).toEqual({
        quarters: 6,
        days: 1,
        rounds: 4,
        stopped: 'short_round',
      });
      expect(await left()).toEqual({ quarters: 1, days: 1 });
    });
  });
});

describe('POST /player/plays under the real rate limits', () => {
  let t: TestApp;
  let org: TestOrg;
  let operator: Operator;

  beforeAll(async () => {
    t = await startTestApp({}, 1);
    org = await createOrg('Plays, rate');
    operator = await signIn(t, org);
  });
  afterAll(async () => {
    await t.close();
  });

  it('[B21] answers 429 rate_limited after 30 batches a minute per credential, readable by the player, and leaves the heartbeat and other players alone', async () => {
    expect(PLAY_BATCHES_PER_MINUTE).toBe(30);
    const displayA = await createDisplay(operator, org, 'Rate A');
    const displayB = await createDisplay(operator, org, 'Rate B');
    const image = await readyImage(t, operator);
    const { publicationId } = await publishImages(operator, displayA.id, [image.id]);
    const playerA = await pairPlayer(t, operator, displayA.id);
    const playerB = await pairPlayer(t, operator, displayB.id);
    const post = (player: PairedPlayer, path: string, body: Json): Promise<Response> =>
      fetch(`${t.url}${path}`, {
        method: 'POST',
        headers: { ...player.headers, 'content-type': 'application/json', origin: PLAYER_ORIGIN },
        body: JSON.stringify(body),
      });

    const batch = envelope([rec(publicationId)]);
    const statuses: number[] = [];
    for (let i = 0; i < PLAY_BATCHES_PER_MINUTE; i += 1) {
      const response = await post(playerA, ROUTES.playerPlays, batch);
      statuses.push(response.status);
      await response.arrayBuffer();
    }
    expect(statuses).toEqual(Array.from({ length: PLAY_BATCHES_PER_MINUTE }, () => 200));

    const limited = await post(playerA, ROUTES.playerPlays, batch);
    await expectError(limited, 'rate_limited');
    expect(limited.headers.get('retry-after')).toMatch(/^\d+$/);
    // The player reads the status and the wait: without these a browser reports a network error.
    expect(limited.headers.get('access-control-allow-origin')).toBe(PLAYER_ORIGIN);
    expect(limited.headers.get('access-control-expose-headers')?.toLowerCase()).toContain(
      'retry-after',
    );

    // The bucket is the route's and the credential's: the same player's heartbeat is answered,
    // and so is another player's batch.
    const report = await post(playerA, ROUTES.playerHeartbeat, {
      schemaVersion: 1,
      seq: 1,
      sentAt: new Date().toISOString(),
      displayId: displayA.id,
      downloadedPublicationId: null,
      activePublicationId: null,
      activeItemIndex: null,
      playerState: 'idle',
      staging: null,
      errors: [],
      player: { version: 'test', storagePersisted: null, online: true },
    });
    expect(report.status).toBe(200);
    await report.arrayBuffer();
    const other = await post(playerB, ROUTES.playerPlays, envelope([rec(randomUUID())]));
    expect(other.status).toBe(200);
    expect(await other.json()).toEqual({ stored: 0, dropped: 1, duplicate: false });
  });
});

describe('POST /player/plays for a publication of 500 items', () => {
  let t: TestApp;
  let org: TestOrg;
  let operator: Operator;

  beforeAll(async () => {
    t = await startTestApp({ LIMIT_MAX_PLAYLIST_ITEMS: '500' });
    org = await createOrg('Plays, long list');
    operator = await signIn(t, org);
  });
  afterAll(async () => {
    await t.close();
  });

  it('reads the stored manifest once for a batch that names a hundred of its items', async () => {
    const display = await createDisplay(operator, org, 'Long list');
    const images = [(await readyImage(t, operator)).id, (await readyImage(t, operator)).id];
    const playlistId = await createPlaylist(
      operator,
      'Five hundred',
      Array.from({ length: 500 }, (_, i) => imageItem(images[i % 2] ?? '')),
    );
    const published = await operator.fetch(`/api/playlists/${playlistId}/publish`, {
      method: 'POST',
      json: { displayId: display.id },
      headers: { 'idempotency-key': randomUUID() },
    });
    expect(published.status).toBe(201);
    const { publicationId } = (await published.json()) as { publicationId: string };
    const player = await pairPlayer(t, operator, display.id);
    // The manifest is large enough to be stored compressed, out of line.
    const size = await withOrg(
      t.testSql('reads the stored size of a manifest'),
      org.orgId,
      async (tx) => {
        const { rows } = await tx.query<{ bytes: number; stored: number }>(
          `SELECT length(manifest::text) AS bytes, pg_column_size(manifest) AS stored
           FROM publication WHERE id = $1 AND org_id = app_org_id()`,
          [publicationId],
        );
        return rows[0];
      },
    );
    expect(size?.bytes).toBeGreaterThan(100_000);
    expect(size?.stored).toBeLessThan(size?.bytes ?? 0);

    // A hundred different items of the one publication, the last of the list among them.
    const indexes = Array.from({ length: 100 }, (_, i) => (i === 99 ? 499 : i * 5));
    const explained = await explain(t, org, PLAY_ITEMS_SQL, [
      display.id,
      indexes.map(() => publicationId),
      indexes,
      [publicationId],
    ]);
    // The publication row is read once, into the materialized manifest the hundred reads index.
    const read = explained.plan.filter((node) => node['Relation Name'] === 'publication');
    expect(read, explained.text).toHaveLength(1);
    expect(read[0]?.['Actual Loops'], explained.text).toBe(1);
    expect(read[0]?.['Actual Rows'], explained.text).toBe(1);
    expect(
      explained.plan.some((node) => node['Node Type'] === 'CTE Scan'),
      explained.text,
    ).toBe(true);
    expect(explained.ms, explained.text).toBeLessThan(500);

    const response = await fetch(`${t.url}${ROUTES.playerPlays}`, {
      method: 'POST',
      headers: { ...player.headers, 'content-type': 'application/json' },
      body: JSON.stringify(
        envelope(
          indexes.map((itemIndex, i) =>
            rec(publicationId, { itemIndex, endedAt: ago(60_000 + i * 6000) }),
          ),
        ),
      ),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ stored: 100, dropped: 0, duplicate: false });
    const stored = await withOrg(
      t.testSql('reads the play records a display stored'),
      org.orgId,
      async (tx) => {
        const { rows } = await tx.query<{ item_index: number; media_id: string }>(
          `SELECT item_index, media_id FROM play_record
           WHERE display_id = $1 AND org_id = app_org_id() ORDER BY item_index`,
          [display.id],
        );
        return rows;
      },
    );
    expect(stored.map((r) => r.item_index)).toEqual([...indexes].sort((a, b) => a - b));
    // Each row's media is the item at its own index: even indexes the first image, odd the second.
    expect(stored.every((r) => r.media_id === images[r.item_index % 2])).toBe(true);
  });
});
