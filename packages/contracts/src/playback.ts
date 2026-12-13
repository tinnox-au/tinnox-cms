import { z } from 'zod';
import {
  DisplayIdSchema,
  LocalDateSchema,
  PublicationIdSchema,
  TimeZoneSchema,
  UtcTimestampSchema,
  UuidSchema,
} from './ids.ts';
import { ABSOLUTE } from './limits.ts';

/**
 * The playback report (CMS-16; docs/portal-v2/stage-c-playback-report.md, decisions A to J of
 * 9 Dec 2026, option a each). Build step 1: the wire contract of `POST /player/plays` (sections
 * 2 and 3) and the operator report (section 7). The migration, the two routes, player 0.7.0 and
 * the portal import these shapes.
 *
 * A play record is the player's own word: "logged by the player", never audited or verified
 * (section 6.1). Play records are telemetry, not audit rows.
 */

// ---------------------------------------------------------------------------------------------
// The play record (section 2)
// ---------------------------------------------------------------------------------------------

/** One record covers one item, in one zone, for at most 300 seconds (section 2.1). Twin of a CHECK. */
export const PLAY_RECORD_MAX_DURATION_MS = 300_000;
/** Twin of the CHECK on `plays` (section 5.1). The server's tighter bound uses the item's own duration. */
export const PLAY_RECORD_MAX_PLAYS = 300_000;

/**
 * Why the item's own time ended (section 2.1): `completed` (its hold or its video ran out),
 * `running` (300 seconds, or `obscured` changed, and the item is still on screen), `cut` (taken
 * off early, or the loop stopped) or `failed` (a video broke or its watchdog fired).
 */
export const PLAY_RECORD_ENDS = ['completed', 'running', 'cut', 'failed'] as const;
export const PlayRecordEndSchema = z.enum(PLAY_RECORD_ENDS);
export type PlayRecordEnd = z.infer<typeof PlayRecordEndSchema>;

/**
 * What was over the item (section 2.3). Only `none` is a play; the others are stored and
 * exported, and left out of the totals (decision F).
 */
export const PLAY_RECORD_OBSCURED = ['none', 'emergency', 'slate', 'hidden'] as const;
export const PlayRecordObscuredSchema = z.enum(PLAY_RECORD_OBSCURED);
export type PlayRecordObscured = z.infer<typeof PlayRecordObscuredSchema>;

/** Which reading the player's clock gave for `endedAt` (section 3.6; `ClockSource` of player-web). */
export const PLAY_RECORD_CLOCKS = ['server', 'floor', 'device'] as const;
export const PlayRecordClockSchema = z.enum(PLAY_RECORD_CLOCKS);
export type PlayRecordClock = z.infer<typeof PlayRecordClockSchema>;

/**
 * A time on the wire: ISO 8601 UTC, at most 40 characters and not year 0000, so the server's
 * cast to `timestamptz` cannot fail with a 500 (as `ExpectedUpdatedAtSchema`).
 */
const WireTimeSchema = UtcTimestampSchema.max(40).refine(
  (value) => !value.startsWith('0000-'),
  'expected a year from 0001',
);

/**
 * One play record (section 2.2). No media id, no name and no display id: the server reads the
 * item from the publication it stored, and the display is the credential's.
 * - `itemIndex`: into the manifest's flat `assets` list; for a zone of a layout, the zone's
 *   offset plus the index in its view.
 * - `zone`: 0 to 3; 0 without a layout.
 * - `endedAt`: when the record closed, on the player's clock.
 * - `durationMs`: time on screen in this record, on the monotonic clock.
 * - `plays`: completed passes inside this record (section 2.1). A pass is counted at the moment
 *   its hold ends (or its video ends by itself), on the record that is open at that moment, and
 *   never again on a later fragment of the same showing. The item stays on screen after its
 *   hold until the next one is revealed, and a change of `obscured` in that time splits the
 *   record, so a record can end `completed` with `plays: 0`.
 *
 * Strict: a record with an unknown field is dropped and counted, and the batch still gets its
 * `200`. A new record field therefore comes with a new `schemaVersion`, never on its own.
 */
export const PlayRecordSchema = z
  .object({
    publicationId: PublicationIdSchema,
    itemIndex: z
      .number()
      .int()
      .nonnegative()
      .max(ABSOLUTE.maxPlaylistItems - 1),
    zone: z
      .number()
      .int()
      .nonnegative()
      .max(ABSOLUTE.maxLayoutZones - 1),
    endedAt: WireTimeSchema,
    durationMs: z.number().int().min(1).max(PLAY_RECORD_MAX_DURATION_MS),
    plays: z.number().int().nonnegative().max(PLAY_RECORD_MAX_PLAYS),
    end: PlayRecordEndSchema,
    obscured: PlayRecordObscuredSchema,
    clock: PlayRecordClockSchema,
  })
  .strict();
export type PlayRecord = z.infer<typeof PlayRecordSchema>;

// ---------------------------------------------------------------------------------------------
// The batch: POST /player/plays (section 3)
// ---------------------------------------------------------------------------------------------

export const PLAY_BATCH_SCHEMA_VERSION = 1;
/** Records in one batch (section 3.3). The body limit is `ABSOLUTE.maxPlayBatchBodyBytes`. */
export const PLAY_BATCH_MAX_RECORDS = 100;
/** `lost` fits a PostgreSQL integer; the player stops counting there. */
export const PLAY_BATCH_MAX_LOST = 2_147_483_647;

/** The player sends when this many records wait, or when the oldest has waited `PLAY_BATCH_MAX_WAIT_MS`. */
export const PLAY_BATCH_SEND_AT_RECORDS = 50;
export const PLAY_BATCH_MAX_WAIT_MS = 60_000;
/** Catching up after an outage: one batch at most this often (section 3.3). */
export const PLAY_BATCH_CATCH_UP_INTERVAL_MS = 5_000;
/** The player's queue, in memory (section 3.4): the oldest go first when it is full. */
export const PLAY_QUEUE_MAX_RECORDS = 20_000;
export const PLAY_QUEUE_MAX_AGE_MS = 7 * 86_400_000;
/** After a `404` (an API without the route) the player tries again after this long (section 3.2). */
export const PLAY_ROUTE_MISSING_RETRY_MS = 3_600_000;

/** The server drops a record whose `endedAt` is more than this before its receive time (section 3.2). */
export const PLAY_RECORD_MAX_AGE_MS = 8 * 86_400_000;
/** ...or more than this after it. */
export const PLAY_RECORD_MAX_AHEAD_MS = 5 * 60_000;
/** Route limit per credential and minute (section 3.3). */
export const PLAY_BATCHES_PER_MINUTE = 30;
/** Records stored per display in any 24 hours, counted from the batch rows (section 3.3). */
export const PLAY_RECORDS_PER_DISPLAY_PER_DAY = 400_000;
/** A row is "time uncertain" when `sentAt` and the receive time differ by more than this (section 3.6). */
export const PLAY_TIME_UNCERTAIN_SKEW_MS = 2 * 60_000;

const batchFields = {
  schemaVersion: z.literal(PLAY_BATCH_SCHEMA_VERSION),
  /** Made by the player; the same at every attempt. A second batch with it is stored once. */
  batchId: UuidSchema,
  /** The player's clock, stamped again at every attempt. Kept, never trusted. */
  sentAt: WireTimeSchema,
  /** Records this player dropped from its queue (full, or older than 7 days) since its last stored batch. */
  lost: z.number().int().nonnegative().max(PLAY_BATCH_MAX_LOST),
};

/**
 * What the server checks first (section 3.2): the envelope is strict, and `records` is 1 to 100
 * JSON objects. Breaking it is `400 validation_failed`. Each record is then checked on its own
 * with `PlayRecordSchema` (`splitPlayRecords`): one that fails is dropped and counted, and the
 * others are stored.
 */
export const PlayBatchEnvelopeSchema = z
  .object({
    ...batchFields,
    records: z.array(z.looseObject({})).min(1).max(PLAY_BATCH_MAX_RECORDS),
  })
  .strict();
export type PlayBatchEnvelope = z.infer<typeof PlayBatchEnvelopeSchema>;

/** The batch as the player builds it: every record valid. Accepted whole by the envelope. */
export const PlayBatchSchema = z
  .object({
    ...batchFields,
    records: z.array(PlayRecordSchema).min(1).max(PLAY_BATCH_MAX_RECORDS),
  })
  .strict();
export type PlayBatch = z.infer<typeof PlayBatchSchema>;

/** Checks each record of an accepted envelope on its own (section 3.2). Order is kept. */
export function splitPlayRecords(records: readonly unknown[]): {
  readonly valid: PlayRecord[];
  readonly dropped: number;
} {
  const valid: PlayRecord[] = [];
  let dropped = 0;
  for (const record of records) {
    const parsed = PlayRecordSchema.safeParse(record);
    if (parsed.success) valid.push(parsed.data);
    else dropped += 1;
  }
  return { valid, dropped };
}

const batchCount = z.number().int().nonnegative().max(PLAY_BATCH_MAX_RECORDS);

/**
 * Reply `200` (section 3.2). Every `200` tells the player to forget the batch.
 * - `duplicate: true`: this display already sent this `batchId`; nothing is stored or counted.
 * - A revoked registration or a display over its daily limit gets `stored: 0`.
 * - Otherwise `stored` and `dropped` add up to the batch's records.
 */
export const PlayBatchResponseSchema = z
  .object({ stored: batchCount, dropped: batchCount, duplicate: z.boolean() })
  .strict()
  .superRefine((reply, ctx) => {
    if (reply.stored + reply.dropped > PLAY_BATCH_MAX_RECORDS) {
      ctx.addIssue({ code: 'custom', path: ['dropped'], message: 'more than one batch counted' });
    }
    if (reply.duplicate && (reply.stored !== 0 || reply.dropped !== 0)) {
      ctx.addIssue({ code: 'custom', path: ['duplicate'], message: 'a duplicate counts nothing' });
    }
  });
export type PlayBatchResponse = z.infer<typeof PlayBatchResponseSchema>;

/**
 * Section 3.6: a row is "time uncertain" when its `clock` is not `server`, or when the batch's
 * `sentAt` and the server's receive time differ by more than 2 minutes, either way.
 */
export function isPlayTimeUncertain(row: {
  readonly clock: PlayRecordClock;
  readonly sentAt: string;
  readonly receivedAt: string;
}): boolean {
  if (row.clock !== 'server') return true;
  const skew = Math.abs(Date.parse(row.sentAt) - Date.parse(row.receivedAt));
  return !(skew <= PLAY_TIME_UNCERTAIN_SKEW_MS);
}

// ---------------------------------------------------------------------------------------------
// The operator report (section 7)
// ---------------------------------------------------------------------------------------------

/** The page's name and the evidence it claims (sections 6.1 and 8.1; decision H). */
export const PLAYBACK_REPORT_TITLE = 'Playback report';
export const PLAYBACK_EVIDENCE_LABEL = 'Logged by the player';
/** `logged` is every row of this build; `sampled` is reserved for Huidu rows (M3). */
export const PLAYBACK_EVIDENCE_TYPES = ['logged', 'sampled'] as const;
export const PlaybackEvidenceTypeSchema = z.enum(PLAYBACK_EVIDENCE_TYPES);
export type PlaybackEvidenceType = z.infer<typeof PlaybackEvidenceTypeSchema>;
/**
 * Words the report never uses, on the page, in a file or in help text (section 6.1). For tests
 * of the page and the export; "proof" stays the name of the backlog topic only.
 */
export const PLAYBACK_FORBIDDEN_CLAIMS = [
  'audited',
  'verified',
  'certified',
  'guaranteed',
  'proof',
] as const;

/** Screens in one request; none named means every screen, refused above this (section 7.3). */
export const PLAYBACK_MAX_DISPLAYS = 100;
/** Days in the range, both ends counted: for one named screen, and for any other request. */
export const PLAYBACK_MAX_DAYS_ONE_SCREEN = 93;
export const PLAYBACK_MAX_DAYS = 31;
/** Summary rows returned; `more` says some were left out. */
export const PLAYBACK_SUMMARY_MAX_ROWS = 1_000;
/** Detail export rows; more is `422 report_too_large` before any byte is sent. */
export const PLAYBACK_DETAIL_MAX_ROWS = 250_000;
/** The export is streamed in pages of this many rows, each in its own read transaction. */
export const PLAYBACK_EXPORT_PAGE_ROWS = 5_000;
/**
 * Exports per client address and minute, the figure of section 7.3. Not what the API applies:
 * since step 4's review it limits both report routes per member: at most 2 requests in flight
 * per route, and 30 a minute as a backstop (apps/api/src/routes/reports.ts).
 */
export const PLAYBACK_EXPORTS_PER_MINUTE = 10;

/** One row per screen and item; per item across screens; or per local day (section 7.2). */
export const PLAYBACK_GROUP_BYS = ['screen_item', 'item', 'day'] as const;
export const PlaybackGroupBySchema = z.enum(PLAYBACK_GROUP_BYS);
export type PlaybackGroupBy = z.infer<typeof PlaybackGroupBySchema>;

export const PLAYBACK_EXPORT_KINDS = ['summary', 'detail'] as const;
export const PlaybackExportKindSchema = z.enum(PLAYBACK_EXPORT_KINDS);
export type PlaybackExportKind = z.infer<typeof PlaybackExportKindSchema>;

/** Days from `from` to `to`, both counted; local dates, so no zone is involved. */
export function playbackRangeDays(from: string, to: string): number {
  return (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1;
}

/** A repeated query parameter arrives as a string once and as an array after. */
const repeated = <T extends z.ZodType>(item: T) =>
  z.preprocess((value) => (typeof value === 'string' ? [value] : value), z.array(item));

const filterFields = {
  /** Local dates on each screen's own clock (decision G), both included. */
  from: LocalDateSchema,
  to: LocalDateSchema,
  /** Repeatable, 1 to 100, each once. Absent: every screen of the organisation. */
  displayId: repeated(DisplayIdSchema)
    .pipe(
      z
        .array(DisplayIdSchema)
        .min(1)
        .max(PLAYBACK_MAX_DISPLAYS)
        .refine((ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length, {
          message: 'each screen may be named once',
        }),
    )
    .optional(),
  /** One item at most: a media item or an app. An id that matches nothing gives an empty report. */
  mediaId: UuidSchema.optional(),
  appId: UuidSchema.optional(),
};

function checkFilters(
  query: {
    from: string;
    to: string;
    displayId?: string[] | undefined;
    mediaId?: string;
    appId?: string;
  },
  ctx: z.RefinementCtx,
): void {
  if (query.mediaId !== undefined && query.appId !== undefined) {
    ctx.addIssue({ code: 'custom', path: ['appId'], message: 'give mediaId or appId, not both' });
  }
  const days = playbackRangeDays(query.from, query.to);
  if (days < 1) {
    ctx.addIssue({ code: 'custom', path: ['to'], message: 'to must not be before from' });
    return;
  }
  const oneScreen = query.displayId?.length === 1;
  const max = oneScreen ? PLAYBACK_MAX_DAYS_ONE_SCREEN : PLAYBACK_MAX_DAYS;
  if (days > max) {
    ctx.addIssue({
      code: 'custom',
      path: ['to'],
      message: oneScreen
        ? `a report for one screen covers at most ${String(max)} days`
        : `a report for more than one screen covers at most ${String(max)} days; name one screen for up to ${String(PLAYBACK_MAX_DAYS_ONE_SCREEN)}`,
    });
  }
}

/** Query of `GET /api/reports/playback` (`report.read`). */
export const PlaybackReportQuerySchema = z
  .object({ ...filterFields, groupBy: PlaybackGroupBySchema.default('screen_item') })
  .strict()
  .superRefine(checkFilters);
export type PlaybackReportQuery = z.infer<typeof PlaybackReportQuerySchema>;

/** Query of `GET /api/reports/playback/export` (`report.read`): the same filters and the file. */
export const PlaybackExportQuerySchema = z
  .object({ ...filterFields, kind: PlaybackExportKindSchema })
  .strict()
  .superRefine(checkFilters);
export type PlaybackExportQuery = z.infer<typeof PlaybackExportQuerySchema>;

/** A screen in the report. Deleted screens stay, marked, until their records run out (section 7.2). */
export const PlaybackScreenRefSchema = z
  .object({
    id: DisplayIdSchema,
    name: z.string().min(1).max(ABSOLUTE.maxNameLength),
    deleted: z.boolean(),
    /** The site's zone, in which its days are counted. */
    timeZone: TimeZoneSchema,
  })
  .strict();
export type PlaybackScreenRef = z.infer<typeof PlaybackScreenRefSchema>;

/**
 * A document's pages are played as images, each a media row of its own; the summary adds a
 * document's pages together under the document (CMS-17 section 6.1), and the detail file names
 * each record's page (an image) from its document: "<document's file name>, page N".
 *
 * A web page (CMS-18 section 6) is `web`: an app row, named by its name, never its address. A
 * record is written only for a turn on which the page was shown; the report says "shown".
 */
export const PLAYBACK_ITEM_TYPES = ['image', 'video', 'document', 'app', 'web'] as const;
export const PlaybackItemTypeSchema = z.enum(PLAYBACK_ITEM_TYPES);
export type PlaybackItemType = z.infer<typeof PlaybackItemTypeSchema>;

/** The page and the file show "Deleted app" for an app whose row is gone (section 7.4). */
export const PLAYBACK_DELETED_APP_NAME = 'Deleted app';
/**
 * ...and "Unknown item" for a media id that names no media item of the organisation (step 4).
 * `play_record.media_id` has no foreign key (migration 0021), so the report reads the name
 * under row-level security and never shows another organisation's. A published item keeps its
 * row (publication_asset), so this is not expected; it is what the page says if it happens.
 */
export const PLAYBACK_UNKNOWN_ITEM_NAME = 'Unknown item';

/**
 * An item, named as it is now. A deleted media item keeps its row and name. An item whose row
 * is gone has no name and is `deleted`: an app (an app has no soft delete), or a media id that
 * names no media item of this organisation (`PLAYBACK_UNKNOWN_ITEM_NAME`); its type is then the
 * one its publication's manifest gives.
 */
export const PlaybackItemRefSchema = z
  .object({
    type: PlaybackItemTypeSchema,
    id: UuidSchema,
    name: z.string().min(1).max(ABSOLUTE.maxOriginalNameLength).nullable(),
    deleted: z.boolean(),
  })
  .strict()
  .refine((item) => item.name !== null || item.deleted, {
    path: ['name'],
    message: 'only an item whose row is gone has no name',
  });
export type PlaybackItemRef = z.infer<typeof PlaybackItemRefSchema>;

const total = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

/**
 * One summary row. Only records with `obscured: 'none'` count in `plays` and `onScreenMs`; the
 * time under an emergency message, a slate or on a hidden page is apart (decision F).
 * `firstEndedAt` and `lastEndedAt` are the earliest and latest `endedAt` of the counted records,
 * null when none counted. `uncertainRecords` counts the counted records marked "time uncertain".
 * Which of `display`, `item` and `day` are set follows `groupBy` (`PlaybackReportResponseSchema`).
 */
export const PlaybackSummaryRowSchema = z
  .object({
    display: PlaybackScreenRefSchema.nullable(),
    item: PlaybackItemRefSchema.nullable(),
    day: LocalDateSchema.nullable(),
    plays: total,
    onScreenMs: total,
    obscuredMs: z.object({ emergency: total, slate: total, hidden: total }).strict(),
    firstEndedAt: UtcTimestampSchema.nullable(),
    lastEndedAt: UtcTimestampSchema.nullable(),
    uncertainRecords: total,
  })
  .strict()
  .superRefine((row, ctx) => {
    const counted = row.onScreenMs > 0;
    if ((row.firstEndedAt !== null) !== counted || (row.lastEndedAt !== null) !== counted) {
      ctx.addIssue({
        code: 'custom',
        path: ['firstEndedAt'],
        message: 'first and last times are set exactly when time was counted',
      });
    }
    if (
      row.firstEndedAt !== null &&
      row.lastEndedAt !== null &&
      Date.parse(row.firstEndedAt) > Date.parse(row.lastEndedAt)
    ) {
      ctx.addIssue({ code: 'custom', path: ['lastEndedAt'], message: 'last is before first' });
    }
    if (!counted && (row.plays !== 0 || row.uncertainRecords !== 0)) {
      ctx.addIssue({
        code: 'custom',
        path: ['plays'],
        message: 'no counted time, nothing counted',
      });
    }
    const obscured = row.obscuredMs.emergency + row.obscuredMs.slate + row.obscuredMs.hidden;
    if (!counted && obscured === 0) {
      ctx.addIssue({ code: 'custom', path: ['onScreenMs'], message: 'an empty row' });
    }
  });
export type PlaybackSummaryRow = z.infer<typeof PlaybackSummaryRowSchema>;

/**
 * What the page says about each screen in the request (section 8.2).
 * - `everReported`: a batch was ever stored for the screen's current player;
 * - `recordsLost`: a batch received in the range said `lost > 0`;
 * - `overDailyLimit`: a batch received in the range was over the daily limit.
 * The last two go by the day the batch arrived; the lost records were older.
 */
export const PlaybackScreenStateSchema = z
  .object({
    display: PlaybackScreenRefSchema,
    everReported: z.boolean(),
    recordsLost: z.boolean(),
    overDailyLimit: z.boolean(),
  })
  .strict();
export type PlaybackScreenState = z.infer<typeof PlaybackScreenStateSchema>;

/** `GET /api/reports/playback`: the summary, JSON. */
export const PlaybackReportResponseSchema = z
  .object({
    from: LocalDateSchema,
    to: LocalDateSchema,
    groupBy: PlaybackGroupBySchema,
    /**
     * Ordered by `onScreenMs`, largest first, before the cap: a page cut at 1 000 rows is the
     * top of the list.
     */
    rows: z.array(PlaybackSummaryRowSchema).max(PLAYBACK_SUMMARY_MAX_ROWS),
    /** More rows matched than were returned: narrow the filter. */
    more: z.boolean(),
    /**
     * At most 100. Step 4's refusal of a request for every screen when there are more than 100
     * must count the deleted screens that still have records in the range, which are listed
     * here too; otherwise this answer would break its own schema.
     */
    screens: z.array(PlaybackScreenStateSchema).max(PLAYBACK_MAX_DISPLAYS),
  })
  .strict()
  .superRefine((report, ctx) => {
    if (report.more && report.rows.length !== PLAYBACK_SUMMARY_MAX_ROWS) {
      ctx.addIssue({ code: 'custom', path: ['more'], message: 'more is set only on a full page' });
    }
    const keyed = {
      screen_item: { display: true, item: true, day: false },
      item: { display: false, item: true, day: false },
      day: { display: false, item: false, day: true },
    }[report.groupBy];
    report.rows.forEach((row, index) => {
      for (const key of ['display', 'item', 'day'] as const) {
        if ((row[key] !== null) !== keyed[key]) {
          ctx.addIssue({
            code: 'custom',
            path: ['rows', index, key],
            message: `${key} is ${keyed[key] ? 'required' : 'not set'} when grouped by ${report.groupBy}`,
          });
        }
      }
    });
  });
export type PlaybackReportResponse = z.infer<typeof PlaybackReportResponseSchema>;

// ---------------------------------------------------------------------------------------------
// The two CSV files (sections 7.3 and 7.4)
// ---------------------------------------------------------------------------------------------

/** UTF-8 with a byte-order mark, CRLF line ends, a header row; list cells joined with `;`. */
export const PLAYBACK_CSV_CONTENT_TYPE = 'text/csv; charset=utf-8';
export const PLAYBACK_CSV_BOM = '﻿';
export const PLAYBACK_CSV_LINE_END = '\r\n';
export const PLAYBACK_CSV_LIST_SEPARATOR = ';';
/**
 * A text cell that starts with one of these is prefixed with a single quote, and every text
 * cell is quoted, so a name cannot run as a formula in the reader's spreadsheet (section 6.2).
 */
export const PLAYBACK_CSV_FORMULA_PREFIXES = ['=', '+', '-', '@', '\t', '\r'] as const;

/** The detail file: one row per record, the Y4 columns, in this order (section 7.4). */
export const PLAYBACK_DETAIL_CSV_COLUMNS = [
  'reported_at_utc',
  'screen_id',
  'screen_name',
  'screen_tags',
  'item_type',
  'item_id',
  'item_name',
  'item_tags',
  'played_until_utc',
  'played_until_local',
  'time_zone',
  'duration_ms',
  'plays',
  'zone',
  'publication_id',
  'end',
  'obscured',
  'time_source',
  'evidence_type',
] as const;
export type PlaybackDetailCsvColumn = (typeof PLAYBACK_DETAIL_CSV_COLUMNS)[number];

/**
 * The summary file: one row per screen, item and local day (section 7.2), with the summary's
 * figures. Names and ids as the detail file names them; `duration_ms` and `plays` count only
 * records with `obscured: 'none'`, and the obscured time is in the three columns after them.
 */
export const PLAYBACK_SUMMARY_CSV_COLUMNS = [
  'date_local',
  'time_zone',
  'screen_id',
  'screen_name',
  'screen_tags',
  'item_type',
  'item_id',
  'item_name',
  'item_tags',
  'plays',
  'duration_ms',
  'emergency_ms',
  'slate_ms',
  'hidden_ms',
  'first_played_until_utc',
  'last_played_until_utc',
  'uncertain_records',
  'evidence_type',
] as const;
export type PlaybackSummaryCsvColumn = (typeof PLAYBACK_SUMMARY_CSV_COLUMNS)[number];

/** `time_source` of the detail file: the record's `clock`, with `;uncertain` when section 3.6 marks it. */
export function playbackTimeSourceCell(clock: PlayRecordClock, uncertain: boolean): string {
  return uncertain ? `${clock}${PLAYBACK_CSV_LIST_SEPARATOR}uncertain` : clock;
}
