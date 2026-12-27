/**
 * The device side of the playback report (CMS-16, DEC-42; docs/portal-v2/stage-c-playback-report.md
 * sections 3, 5.2 and 6; docs/player-protocol-v1.md section 13): what `POST /player/plays` stores.
 *
 * A play record is the player's own word, "logged by the player", and a player is an untrusted
 * client. So nothing of a batch decides where it is stored: the organisation, the display and the
 * registration are the credential's. What a record names is looked up in what the server stored:
 * the publication under row-level security and this display, the item in that publication's
 * manifest. The media or app id of a row is read from there, never from the request.
 *
 * A record that fails a check is dropped and counted; it never costs the batch its `200`, because
 * a player keeps a batch that is not answered `200` (section 3.2).
 *
 * What none of this can do (section 6.2): tell a true record from a false one. Whoever holds a
 * device token, a changed player or a copy of one, can store plays that never happened, for that
 * one display and for items that were really published to it, up to 8 days back; a copied player
 * doubles its screen's counts. The report claims "logged by the player" and no more.
 * RES-123 (docs/security/controls.json), with threat T20.
 *
 * Every statement runs on the device's own organisation handle and names the credential's
 * display. Nothing here reads or writes `display_delivery` or `heartbeat_log`, and nothing here
 * locks a batch or a record: the runtime role has no UPDATE and no DELETE on the two tables, so
 * `FOR UPDATE` would be refused (migration 0021).
 *
 * Storing the records also adds them to the report's totals, by a trigger in the same statement
 * (`play_quarter` and `play_day`, migration 0032). That locks the totals it adds to until the
 * transaction ends, so two batches of one display in flight together may wait for each other's
 * commit; they lock in one order, so they cannot deadlock. This file does not name the totals.
 */
import {
  ABSOLUTE,
  isPlayTimeUncertain,
  MANIFEST_V9_MAX_LAYOUTS,
  MANIFEST_V9_MAX_RUNS,
  PLAY_RECORD_MAX_AGE_MS,
  PLAY_RECORD_MAX_AHEAD_MS,
  PLAY_RECORD_MAX_DURATION_MS,
  PLAY_RECORDS_PER_DISPLAY_PER_DAY,
  splitPlayRecords,
  UuidSchema,
  type DeliveryRouteId,
  type PlayBatchEnvelope,
  type PlayBatchResponse,
  type PlaybackEvidenceType,
  type PlayRecord,
} from '@tinnox/contracts';
import type { DeviceLookup, OrgTx } from '@tinnox/db';
import { z } from 'zod';

/**
 * The evidence type of a row, from the route of the display that sent it (section 4, question 4):
 * a player logs what its software showed. A new delivery route needs its line here, which the
 * type holds. `sampled` is reserved for Huidu rows (M3), which no player sends.
 */
const EVIDENCE_OF_ROUTE: Readonly<Record<DeliveryRouteId, PlaybackEvidenceType>> = Object.freeze({
  browser: 'logged',
});

/** Why a record was not stored. For the log's counts only; the reply gives one number. */
export const PLAY_DROP_REASONS = [
  /** It breaks `PlayRecordSchema`: a value out of range, a missing or an unknown field. */
  'invalid',
  /** `endedAt` is more than 8 days before the receive time. */
  'too_old',
  /** `endedAt` is more than 5 minutes after the receive time. */
  'too_far_ahead',
  /** Not a publication of this display: another display's, another organisation's, or never issued. */
  'publication',
  /** `itemIndex` is past the end of the publication's list. */
  'item_index',
  /** The manifest never shows the item in `zone` (before version 5, any zone but 0). */
  'zone',
  /** More passes than fit in `durationMs` at the item's own duration. */
  'plays',
  /** The stored manifest does not read as one: a fault of the server's own data, logged as an error. */
  'manifest',
] as const;
export type PlayDropReason = (typeof PLAY_DROP_REASONS)[number];

/** What the stored manifest says about one item of one publication. */
export interface PlayItemFacts {
  /**
   * The run of `assets` the index lies in: the zone of a layout, 0 without one. A list when the
   * schedule shows layouts (version 9): every zone some scene shows the item's run in.
   */
  readonly zone: number | readonly number[];
  /** The item's own duration in the manifest: its hold, or a video's natural length. */
  readonly durationMs: number;
  /** Exactly one of the two, as play_record_one_item asks. */
  readonly mediaId: string | null;
  readonly appId: string | null;
}

/** One row of `PLAY_ITEMS_SQL`: an item of a publication of this display, as stored. */
export interface PlayItemRow {
  readonly ord: number;
  readonly schema_version: unknown;
  readonly zones: unknown;
  /** The schedule block when it has layouts, on one row of each publication; null on the others. */
  readonly schedule: unknown;
  readonly item: unknown;
}

/** One run of a schedule that shows layouts: the index after its last item, and its zones. */
export interface PlayRun {
  readonly end: number;
  readonly zones: readonly number[];
}

const StoredItemSchema = z.union([
  // A web page (CMS-18, version 6) is an app row: its record names the row in app_id, as an app's
  // does. Only the id and the time are read; the address is never read here (section 2.3).
  z.looseObject({
    kind: z.literal('app'),
    appId: UuidSchema,
    durationMs: z.number().int().positive().max(ABSOLUTE.maxItemDurationMs),
  }),
  z.looseObject({
    kind: z.literal('web'),
    appId: UuidSchema,
    durationMs: z.number().int().positive().max(ABSOLUTE.maxItemDurationMs),
  }),
  // A map (CMS-117, version 7) is an app row too: its record names the Wayfinding app. Its map,
  // place and link (whose token is in `code`) are never read here.
  z.looseObject({
    kind: z.literal('wayfinding'),
    appId: UuidSchema,
    durationMs: z.number().int().positive().max(ABSOLUTE.maxItemDurationMs),
  }),
  z.looseObject({
    kind: z.enum(['image', 'video']),
    assetId: UuidSchema,
    durationMs: z.number().int().positive().max(ABSOLUTE.maxItemDurationMs),
  }),
]);
const StoredZonesSchema = z
  .array(z.looseObject({ count: z.number().int().positive().max(ABSOLUTE.maxPlaylistItems) }))
  .min(1)
  .max(ABSOLUTE.maxLayoutZones);
const RunIndexSchema = z
  .number()
  .int()
  .nonnegative()
  .max(MANIFEST_V9_MAX_RUNS - 1);
/** Only what the zone check needs of a schedule with layouts. */
const StoredLayoutScheduleSchema = z.object({
  playlists: z
    .array(z.object({ count: z.number().int().positive().max(ABSOLUTE.maxPlaylistItems) }))
    .min(1)
    .max(MANIFEST_V9_MAX_RUNS),
  layouts: z
    .array(
      z.object({
        zones: z
          .array(z.object({ playlist: RunIndexSchema }))
          .min(1)
          .max(ABSOLUTE.maxLayoutZones),
      }),
    )
    .min(1)
    .max(MANIFEST_V9_MAX_LAYOUTS),
  events: z
    .array(z.object({ playlist: RunIndexSchema.optional() }))
    .max(ABSOLUTE.maxScheduleEvents),
});

/**
 * The zones each run of a version 9 schedule with layouts may be shown in (CMS-203,
 * docs/portal-v2/schedule-layouts.md section 3.7), worked out once for each publication:
 * - zone 0 for run 0, the default's: the whole screen, or the default layout's main zone;
 * - zone 0 for a run an event shows on the whole screen;
 * - zone z for a run that is zone z of some layout.
 * `manifest` when it does not read as such a schedule, as for `playItemFacts`.
 */
export function playScheduleRuns(schedule: unknown): readonly PlayRun[] | 'manifest' {
  const read = StoredLayoutScheduleSchema.safeParse(schedule);
  if (!read.success) return 'manifest';
  const { playlists, layouts, events } = read.data;
  const placed = [
    { run: 0, zone: 0 },
    ...events.flatMap(({ playlist }) => (playlist === undefined ? [] : { run: playlist, zone: 0 })),
    ...layouts.flatMap(({ zones }) => zones.map(({ playlist }, zone) => ({ run: playlist, zone }))),
  ];
  const zonesOf = playlists.map(() => new Set<number>());
  for (const { run, zone } of placed) {
    const zones = zonesOf[run];
    if (zones === undefined) return 'manifest';
    zones.add(zone);
  }
  let end = 0;
  return playlists.map(({ count }, run) => {
    end += count;
    return { end, zones: [...(zonesOf[run] ?? [])] };
  });
}

/**
 * The facts of one item, from what `PLAY_ITEMS_SQL` read of the stored manifest:
 * - `item_index` when the index is past the end of the list (the row's `item` is null);
 * - `manifest` when what is stored there does not read as an item, or a version 5 manifest's
 *   zones, or the runs of a schedule with layouts, do not cover the index. Publishing validates a manifest before it stores it and a
 *   publication never changes, so this is a fault of the server's data, not of the player.
 *
 * A version 5 manifest has zones, and a later one (CMS-18, CMS-117, CMS-199) has them when it has
 * a layout; no version before 5 has any. A version 4 manifest's playlists are runs of the same
 * list too (`manifestPlaylists`), as are a later one's with a schedule, but they all play in the
 * one main zone, so their zone is 0. Only a schedule that shows layouts (version 9) puts a run in
 * other zones: `runs` is what `playScheduleRuns` read of it, absent for every other manifest.
 */
export function playItemFacts(
  row: PlayItemRow,
  itemIndex: number,
  runs?: readonly PlayRun[] | 'manifest',
): PlayItemFacts | 'item_index' | 'manifest' {
  if (row.item === null || row.item === undefined) return 'item_index';
  const item = StoredItemSchema.safeParse(row.item);
  if (!item.success) return 'manifest';
  let zone: PlayItemFacts['zone'] = 0;
  if (row.schema_version === 5 || (row.zones !== null && row.zones !== undefined)) {
    const zones = StoredZonesSchema.safeParse(row.zones);
    if (!zones.success) return 'manifest';
    let from = 0;
    zone = -1;
    for (const [index, run] of zones.data.entries()) {
      if (itemIndex < from + run.count) {
        zone = index;
        break;
      }
      from += run.count;
    }
    if (zone === -1) return 'manifest';
  } else if (runs !== undefined) {
    const run = runs === 'manifest' ? undefined : runs.find(({ end }) => itemIndex < end);
    if (run === undefined) return 'manifest';
    zone = run.zones;
  }
  const data = item.data;
  return data.kind === 'app' || data.kind === 'web' || data.kind === 'wayfinding'
    ? { zone, durationMs: data.durationMs, mediaId: null, appId: data.appId }
    : { zone, durationMs: data.durationMs, mediaId: data.assetId, appId: null };
}

/**
 * The window of section 3.2, against the server's own receive time: `too_old` more than 8 days
 * before it, `too_far_ahead` more than 5 minutes after it. Both edges themselves are kept.
 */
export function playTimeProblem(
  record: Pick<PlayRecord, 'endedAt'>,
  receivedAtMs: number,
): 'too_old' | 'too_far_ahead' | null {
  const endedAt = Date.parse(record.endedAt);
  // The wire schema accepted it, so it is a time; a value that is none is not stored either.
  if (!Number.isFinite(endedAt)) return 'too_old';
  if (endedAt < receivedAtMs - PLAY_RECORD_MAX_AGE_MS) return 'too_old';
  if (endedAt > receivedAtMs + PLAY_RECORD_MAX_AHEAD_MS) return 'too_far_ahead';
  return null;
}

/**
 * The passes one record may claim (section 2.2): what fits in its time on screen at the item's
 * own duration, plus one for the pass that was under way when the record opened.
 */
export function maxPlaysOf(durationMs: number, itemDurationMs: number): number {
  return Math.floor(durationMs / itemDurationMs) + 1;
}

/**
 * Judges one record that passed `PlayRecordSchema` against the item its publication holds:
 * `facts` is undefined when the publication is not this display's (another display's, another
 * organisation's and a never-issued id all read as no row), or what `playItemFacts` returned.
 * Null when the record may be stored.
 */
export function playRecordProblem(
  record: PlayRecord,
  facts: PlayItemFacts | 'item_index' | 'manifest' | undefined,
  receivedAtMs: number,
): PlayDropReason | null {
  const time = playTimeProblem(record, receivedAtMs);
  if (time !== null) return time;
  if (facts === undefined) return 'publication';
  if (typeof facts === 'string') return facts;
  const { zone } = facts;
  if (typeof zone === 'number' ? record.zone !== zone : !zone.includes(record.zone)) return 'zone';
  if (record.plays > maxPlaysOf(record.durationMs, facts.durationMs)) return 'plays';
  return null;
}

/**
 * Two records overlap when they share more than this much time in one zone. A player's clock
 * follows the server's and may be moved a little while it plays, and `endedAt` is read from
 * that clock while `durationMs` is not (section 3.6), so two honest records can share a moment.
 */
export const PLAY_OVERLAP_TOLERANCE_MS = 1000;

/**
 * How many records of a batch share time on screen with another record of the same batch, in
 * the same zone. One player shows one item at a time in a zone, so an honest batch has none: a
 * batch that has some was made by hand, or by a player with a fault (section 6.2). They are
 * stored all the same, a hundred identical ones included, and the count is logged: the report
 * claims "the player said so" and no more, and dropping them would drop the honest half of them.
 */
export function overlappingInBatch(
  records: readonly Pick<PlayRecord, 'zone' | 'endedAt' | 'durationMs'>[],
): number {
  const spans = records.map((record) => {
    const end = Date.parse(record.endedAt);
    return { zone: record.zone, start: end - record.durationMs, end };
  });
  let overlapping = 0;
  for (const [i, a] of spans.entries()) {
    const shares = spans.some(
      (b, j) =>
        i !== j &&
        a.zone === b.zone &&
        Math.min(a.end, b.end) - Math.max(a.start, b.start) > PLAY_OVERLAP_TOLERANCE_MS,
    );
    if (shares) overlapping += 1;
  }
  return overlapping;
}

/**
 * What a batch is judged against, in one statement: the database's clock, which is the receive
 * time the batch row is stamped with (`now()` is the start of the transaction, and the column's
 * default reads the same); the display's route; whether this display already sent this batch id;
 * and the records it stored in the last 24 hours, summed from its batch rows by the server's own
 * receive time (play_batch_display_received_idx; section 3.3).
 */
export const PLAY_BATCH_FACTS_SQL = `SELECT now() AS received_at,
  (SELECT d.route FROM display d WHERE d.id = $1 AND d.org_id = app_org_id()) AS route,
  EXISTS (
    SELECT 1 FROM play_batch b
    WHERE b.display_id = $1 AND b.org_id = app_org_id() AND b.batch_id = $2) AS duplicate,
  (SELECT coalesce(sum(b.records), 0)::int FROM play_batch b
   WHERE b.display_id = $1 AND b.org_id = app_org_id()
     AND b.received_at > now() - interval '24 hours') AS stored_today`;

/**
 * The items the records name, each once: the publication is found only when it is this
 * display's, under row-level security, and the item is read from its stored manifest by index.
 * A pair whose publication is not found gives no row; an index past the end gives a null item.
 * `zones` is null for every manifest but version 5 and one of a later version with a layout.
 *
 * `schedule` is null but for a schedule that shows layouts (version 9), and then comes back on the
 * first of the publication's rows only: it is large, and one answer serves all of its records.
 *
 * Each publication's manifest is read and decompressed once, however many of its items are
 * asked for: a stored manifest of 500 items is compressed out of line, and every `->` on the
 * column itself would decompress it again, up to 300 times for a batch of 100 records. The
 * common table expression is MATERIALIZED and its `|| '{}'` yields the manifest as a plain
 * value, which the reads below then index.
 *
 * The publications are found by id first and only then held to this display. `OFFSET 0` keeps the
 * two apart: together they let the plan kept for every value (packages/db/src/prepared.ts) go by
 * organisation and display, and read each publication the display ever had.
 */
export const PLAY_ITEMS_SQL = `WITH m AS MATERIALIZED (
  SELECT p.id, p.manifest || '{}'::jsonb AS d
  FROM unnest($4::uuid[]) AS named(id)
  CROSS JOIN LATERAL (
    SELECT id, display_id, manifest FROM publication
    WHERE id = named.id AND org_id = app_org_id() OFFSET 0
  ) p
  WHERE p.display_id = $1
)
SELECT n.ord::int AS ord,
  m.d -> 'schemaVersion' AS schema_version,
  m.d -> 'zones' AS zones,
  CASE WHEN n.ord = n.first_ord AND m.d -> 'schedule' ? 'layouts'
    THEN m.d -> 'schedule' END AS schedule,
  m.d -> 'assets' -> n.item_index AS item
FROM (
  SELECT publication_id, item_index, ord, min(ord) OVER (PARTITION BY publication_id) AS first_ord
  FROM unnest($2::uuid[], $3::int[]) WITH ORDINALITY AS named(publication_id, item_index, ord)
) n
JOIN m ON m.id = n.publication_id`;

/** How many stored records are read around each new one to look for an overlap. */
const OVERLAP_PROBE_ROWS = 20;

/**
 * How many of the records about to be stored share time on screen, in their zone, with a record
 * this display already stored: the sign of a cloned player, whose two copies each send their
 * own batches (section 6.2, T7). A sign and not a measure: around each new record only the
 * first `OVERLAP_PROBE_ROWS` stored ones that end after it began are read, so a credential that
 * stored many records at one moment cannot make this statement dear. A record is at most 300
 * seconds long, which bounds the range of `ended_at` that can overlap (play_record_report_idx).
 *
 * The two ends of that range (`after`, `before`) are worked out by the caller and compared as
 * they are. Written as `n.started_at + interval ...` in the statement, the comparison would
 * hold a function over a column that is not leakproof, and under row-level security the planner
 * then keeps it out of the index condition: every probe would read all of the display's
 * records. A plan test holds this.
 */
export const PLAY_OVERLAP_SQL = `SELECT count(*)::int AS n
FROM unnest($2::smallint[], $3::timestamptz[], $4::timestamptz[], $5::timestamptz[],
            $6::timestamptz[]) AS n(zone, started_at, ended_at, after, before)
WHERE EXISTS (
  SELECT 1 FROM (
    SELECT r.zone, r.ended_at, r.duration_ms FROM play_record r
    WHERE r.org_id = app_org_id() AND r.display_id = $1
      AND r.ended_at > n.after AND r.ended_at < n.before
    ORDER BY r.ended_at, r.id
    LIMIT ${String(OVERLAP_PROBE_ROWS)}
  ) near
  WHERE near.zone = n.zone
    AND LEAST(near.ended_at, n.ended_at)
        - GREATEST(near.ended_at - make_interval(secs => near.duration_ms / 1000.0), n.started_at)
        > make_interval(secs => $7::int / 1000.0))`;

/**
 * The write, one statement: the batch row with its counts already known, and its records with
 * it, so a batch is stored whole or not at all.
 * - Only while the credential's registration is still the active one of this display, as the
 *   statement runs (D8, as the heartbeat's write): a request past its credential lookup finishes
 *   its transaction, so the registration may have been revoked or replaced since.
 * - `ON CONFLICT ... DO NOTHING` on (display_id, batch_id): the same batch sent twice at once
 *   waits here for the first and then stores nothing. No batch row, no record: the records
 *   are selected from the batch row this statement inserted.
 * - Neither `id` nor `received_at` is named: the database gives both (the runtime role may not).
 * - `time_uncertain` is written here, once, and never changes: a clock that is not `server`, or
 *   the batch's skew (`playBatchSkewed`, the last value), which is the same for all its records.
 */
export const PLAY_STORE_SQL = `WITH active AS (
  SELECT 1 FROM player_registration pr
  WHERE pr.id = $2 AND pr.org_id = app_org_id() AND pr.display_id = $1 AND pr.revoked_at IS NULL
), b AS (
  INSERT INTO play_batch
    (org_id, display_id, registration_id, batch_id, sent_at, records, dropped, lost, over_limit)
  SELECT app_org_id(), $1, $2, $3::uuid, $4::timestamptz, $5::int, $6::int, $7::int, $8::boolean
  WHERE EXISTS (SELECT 1 FROM active)
  ON CONFLICT (display_id, batch_id) DO NOTHING
  RETURNING id
), r AS (
  INSERT INTO play_record
    (org_id, display_id, batch, publication_id, item_index, zone, media_id, app_id, ended_at,
     duration_ms, plays, end_reason, obscured, clock, time_uncertain, evidence_type)
  SELECT app_org_id(), $1, b.id, n.publication_id, n.item_index, n.zone, n.media_id, n.app_id,
         n.ended_at, n.duration_ms, n.plays, n.end_reason, n.obscured, n.clock,
         n.clock <> 'server' OR $21::boolean, $9::text
  FROM b
  CROSS JOIN unnest($10::uuid[], $11::int[], $12::smallint[], $13::uuid[], $14::uuid[],
                    $15::timestamptz[], $16::int[], $17::int[], $18::text[], $19::text[],
                    $20::text[])
    AS n(publication_id, item_index, zone, media_id, app_id, ended_at, duration_ms, plays,
         end_reason, obscured, clock)
  RETURNING 1
)
SELECT (SELECT id FROM b) AS batch,
       EXISTS (SELECT 1 FROM active) AS active,
       (SELECT count(*)::int FROM r) AS records`;

/**
 * The batch's half of the "time uncertain" mark (section 3.6): whether its `sentAt` and the
 * receive instant differ by more than 2 minutes, either way. The contract's own rule
 * (`isPlayTimeUncertain`) asked with a clock of `server`, so there is one definition. The receive
 * instant is the transaction's `now()` as the first read returned it, in whole milliseconds, as
 * a reader of the stored `received_at` sees it through the same driver.
 */
export function playBatchSkewed(sentAt: string, receivedAtMs: number): boolean {
  return isPlayTimeUncertain({
    clock: 'server',
    sentAt,
    receivedAt: new Date(receivedAtMs).toISOString(),
  });
}

/** The values of `PLAY_OVERLAP_SQL` for the records about to be stored. */
export function playOverlapValues(
  displayId: string,
  records: readonly Pick<PlayRecord, 'zone' | 'endedAt' | 'durationMs'>[],
): unknown[] {
  const ends = records.map((record) => Date.parse(record.endedAt));
  const starts = records.map((record, i) => (ends[i] ?? 0) - record.durationMs);
  return [
    displayId,
    records.map((record) => record.zone),
    starts.map((ms) => new Date(ms)),
    ends.map((ms) => new Date(ms)),
    // A stored record that shares more than the tolerance ends after this, and before that.
    starts.map((ms) => new Date(ms + PLAY_OVERLAP_TOLERANCE_MS)),
    ends.map((ms) => new Date(ms + PLAY_RECORD_MAX_DURATION_MS)),
    PLAY_OVERLAP_TOLERANCE_MS,
  ];
}

/** What became of a batch, for the route's reply and its log line. */
export interface PlayBatchOutcome {
  readonly reply: PlayBatchResponse;
  readonly outcome: 'stored' | 'duplicate' | 'over_limit' | 'revoked';
  /** How many records were dropped for each reason; reasons with none are absent. */
  readonly droppedBy: Readonly<Partial<Record<PlayDropReason, number>>>;
  /** Records that share time in their zone with another of the batch, or with a stored one. */
  readonly overlapping: { readonly inBatch: number; readonly withStored: number };
}

interface Kept {
  readonly record: PlayRecord;
  readonly facts: PlayItemFacts;
}

/**
 * Stores one batch of an accepted envelope for the device's display, on the device's own
 * organisation handle (`changeAsDevice`), and says what became of it. Never throws for anything
 * a player sent: every such case is a reply.
 */
export async function storePlayBatch(
  tx: OrgTx,
  device: DeviceLookup,
  envelope: PlayBatchEnvelope,
): Promise<PlayBatchOutcome> {
  const total = envelope.records.length;
  const { valid, dropped: invalid } = splitPlayRecords(envelope.records);
  const droppedBy: Partial<Record<PlayDropReason, number>> = {};
  if (invalid > 0) droppedBy.invalid = invalid;
  const none = { inBatch: 0, withStored: 0 };

  const read = await tx.query<{
    received_at: Date;
    route: DeliveryRouteId | null;
    duplicate: boolean;
    stored_today: number;
  }>(PLAY_BATCH_FACTS_SQL, [device.displayId, envelope.batchId], { prepared: true });
  const batch = read.rows[0];
  if (batch === undefined) throw new Error('the play batch facts returned no row');
  // The credential's registration names this display, and a display row is never removed.
  if (batch.route === null) throw new Error('the display of a device credential is not visible');
  if (batch.duplicate) {
    return {
      reply: { stored: 0, dropped: 0, duplicate: true },
      outcome: 'duplicate',
      droppedBy: {},
      overlapping: none,
    };
  }
  const receivedAtMs = batch.received_at.getTime();

  // Each item the valid records name, read once.
  const keyOf = (record: PlayRecord): string =>
    `${record.publicationId.toLowerCase()} ${String(record.itemIndex)}`;
  const pairs = new Map<string, { publicationId: string; itemIndex: number }>();
  for (const record of valid) {
    if (!pairs.has(keyOf(record))) {
      pairs.set(keyOf(record), {
        publicationId: record.publicationId,
        itemIndex: record.itemIndex,
      });
    }
  }
  const asked = [...pairs.entries()];
  const facts = new Map<string, PlayItemFacts | 'item_index' | 'manifest'>();
  if (asked.length > 0) {
    const items = await tx.query<PlayItemRow>(
      PLAY_ITEMS_SQL,
      [
        device.displayId,
        asked.map(([, pair]) => pair.publicationId),
        asked.map(([, pair]) => pair.itemIndex),
        [...new Set(asked.map(([, pair]) => pair.publicationId.toLowerCase()))],
      ],
      { prepared: true },
    );
    // The rows come in any order, so every schedule is read before the first item is judged.
    const publicationOf = (row: PlayItemRow): string =>
      asked[row.ord - 1]?.[1].publicationId.toLowerCase() ?? '';
    const runs = new Map<string, readonly PlayRun[] | 'manifest'>();
    for (const row of items.rows) {
      if (row.schedule !== null) runs.set(publicationOf(row), playScheduleRuns(row.schedule));
    }
    for (const row of items.rows) {
      const pair = asked[row.ord - 1];
      if (pair !== undefined) {
        facts.set(pair[0], playItemFacts(row, pair[1].itemIndex, runs.get(publicationOf(row))));
      }
    }
  }

  const kept: Kept[] = [];
  for (const record of valid) {
    const known = facts.get(keyOf(record));
    const problem = playRecordProblem(record, known, receivedAtMs);
    if (problem !== null) droppedBy[problem] = (droppedBy[problem] ?? 0) + 1;
    else if (known !== undefined && typeof known !== 'string') kept.push({ record, facts: known });
  }

  // A batch that would pass the daily limit stores none of its records, never the part that
  // still fits (play_batch_over_limit_stores_nothing). The sum was read without a lock, so
  // batches of one display that are in flight together may each pass it. What bounds them is
  // the route's limit of batches a minute, which is a fixed window per API process: a
  // credential can have two windows' worth in flight across a window edge, so 60 batches, 6 000
  // records, per process (times the processes, and times the context's rateLimitScale, which
  // only tests set), and again each time the rolling 24 hours falls back under the limit.
  const overLimit =
    kept.length > 0 && batch.stored_today + kept.length > PLAY_RECORDS_PER_DISPLAY_PER_DAY;
  const store = overLimit ? [] : kept;

  let overlapping = none;
  if (store.length > 0) {
    const near = await tx.query<{ n: number }>(
      PLAY_OVERLAP_SQL,
      playOverlapValues(
        device.displayId,
        store.map((k) => k.record),
      ),
      { prepared: true },
    );
    overlapping = {
      inBatch: overlappingInBatch(store.map((k) => k.record)),
      withStored: near.rows[0]?.n ?? 0,
    };
  }

  const written = await tx.query<{ batch: string | null; active: boolean; records: number }>(
    PLAY_STORE_SQL,
    [
      device.displayId,
      device.registrationId,
      envelope.batchId,
      envelope.sentAt,
      store.length,
      total - store.length,
      envelope.lost,
      overLimit,
      EVIDENCE_OF_ROUTE[batch.route],
      store.map((k) => k.record.publicationId),
      store.map((k) => k.record.itemIndex),
      store.map((k) => k.record.zone),
      store.map((k) => k.facts.mediaId),
      store.map((k) => k.facts.appId),
      store.map((k) => k.record.endedAt),
      store.map((k) => k.record.durationMs),
      store.map((k) => k.record.plays),
      store.map((k) => k.record.end),
      store.map((k) => k.record.obscured),
      store.map((k) => k.record.clock),
      playBatchSkewed(envelope.sentAt, receivedAtMs),
    ],
    { prepared: true },
  );
  const result = written.rows[0];
  if (result === undefined) throw new Error('the play batch write returned no row');
  if (result.batch === null) {
    // Nothing was written. The registration ended between the credential lookup and here (D8):
    // the player forgets the batch, and its next request answers 401. Or another request stored
    // the same batch id while this one ran.
    return result.active
      ? {
          reply: { stored: 0, dropped: 0, duplicate: true },
          outcome: 'duplicate',
          droppedBy: {},
          overlapping: none,
        }
      : {
          reply: { stored: 0, dropped: total, duplicate: false },
          outcome: 'revoked',
          droppedBy,
          overlapping: none,
        };
  }
  // play_batch.records is the number of record rows stored: held here, and by rolling back.
  if (result.records !== store.length) {
    throw new Error('the play batch stored a different number of records than it counted');
  }
  return {
    reply: { stored: store.length, dropped: total - store.length, duplicate: false },
    outcome: overLimit ? 'over_limit' : 'stored',
    droppedBy,
    overlapping,
  };
}
