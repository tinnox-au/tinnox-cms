/**
 * The playback report, operator side (CMS-16 step 4; docs/portal-v2/stage-c-playback-report.md
 * sections 5.4, 6, 7, 8.2 and 9; DEC-42).
 *
 * - `GET /api/reports/playback`: the summary, JSON. `GET /api/reports/playback/export`: the
 *   summary or the detail as a CSV file, streamed. Both need `report.read` (every role, decision
 *   A); both only read, and neither writes an audit row, an export included (decision I).
 * - A date range is days on each screen's own clock, its site's zone (decision G): each screen's
 *   records are read from local midnight of `from` to local midnight after `to`, and the
 *   summary's days are local days of the screen each record came from.
 * - The summary and its file are added up from the running totals the database keeps beside the
 *   records (play_quarter and play_day, migration 0032, section 5.7), never from the records:
 *   100 screens and 31 days are 13 million of those. The detail file reads the records. A
 *   record and its totals are written in one statement, so the two agree (held by test) for every
 *   day within the retention; section 5.7 has the edges past it.
 * - The screens: those named (each must be a screen of the organisation, deleted or not: an id
 *   of another organisation answers the 404 of an id never issued), or, when none is named,
 *   every screen that is not deleted plus every deleted screen with totals in the range.
 *   Deleted screens stay in the report (section 7.2), so they count against the 100 too, and the
 *   answer's `screens` list can never pass its cap.
 * - Only records with `obscured: 'none'` count in plays and time on screen; time under an
 *   emergency message, a slate or on a hidden page is apart (decision F). A record marked "time
 *   uncertain" (section 3.6) still counts, and is counted in `uncertainRecords`.
 * - Every name and tag comes from a row read under row-level security, joined on the record's
 *   own organisation: `play_record.media_id` has no foreign key (0021), so an id that names
 *   nothing here shows as unknown, never as another organisation's item.
 * - A document's pages are media rows of their own (CMS-17): the summary and its file add a
 *   document's pages together under the document (`pageDocument`), and asking for a document
 *   reads its pages' records; the detail file names each record's page from its document, as the
 *   summary names the document: the document's original file name and ", page N".
 * - The export streams in pages of 5 000 records per screen, each page its own read transaction
 *   keyed by `(ended_at, id)` on the report index, with the highest id fixed at the start
 *   (section 7.3). The detail file is counted first, with a bound: more than 250 000 records is
 *   `422 report_too_large` before any byte is sent. A database failure part-way, after the
 *   `200` has gone, breaks the connection instead of ending the file, so the download fails
 *   rather than looking complete (Fastify destroys the response when its stream errors).
 */
import { Readable } from 'node:stream';
import {
  PLAYBACK_CSV_BOM,
  PLAYBACK_CSV_CONTENT_TYPE,
  PLAYBACK_CSV_LIST_SEPARATOR,
  PLAYBACK_DELETED_APP_NAME,
  PLAYBACK_DETAIL_CSV_COLUMNS,
  PLAYBACK_DETAIL_MAX_ROWS,
  PLAYBACK_EXPORT_PAGE_ROWS,
  PLAYBACK_MAX_DISPLAYS,
  PLAYBACK_SUMMARY_CSV_COLUMNS,
  PLAYBACK_SUMMARY_MAX_ROWS,
  PLAYBACK_UNKNOWN_ITEM_NAME,
  PlaybackExportQuerySchema,
  PlaybackItemTypeSchema,
  PlaybackReportQuerySchema,
  PlayRecordClockSchema,
  playbackTimeSourceCell,
  ROUTES,
  WEB_APP_TYPE,
  type PlaybackExportQuery,
  type PlaybackGroupBy,
  type PlaybackItemRef,
  type PlaybackItemType,
  type PlaybackReportResponse,
  type PlaybackScreenRef,
  type PlaybackScreenState,
  type PlaybackSummaryRow,
} from '@tinnox/contracts';
import {
  classifyDbError,
  isStatementTimeout,
  readOrg,
  sql,
  sqlParameter,
  type OrgId,
  type OrgReadTx,
  type SqlFragment,
} from '@tinnox/db';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { operatorOf } from '../auth/session.ts';
import type { AppContext } from '../context.ts';
import { csvLine, type CsvCell } from '../csv.ts';
import { createInFlightLimit } from '../in-flight.ts';
import {
  BOUNDS,
  BOUNDS_ONCE,
  DAY_BOUNDS,
  DETAIL_EXTENT_HEAD,
  DETAIL_EXTENT_TAIL,
  QUARTERS_IN_BOUNDS,
  TOTALS_IN_BOUNDS,
} from '../playback-sql.ts';
import { bigintToNumber, iso, isoOrNull } from '../db-helpers.ts';
import { HttpError, notFound, parseInput } from '../errors.ts';

/** The filters both routes share. */
interface Filters {
  readonly from: string;
  readonly to: string;
  readonly displayId?: readonly string[] | undefined;
  readonly mediaId?: string | undefined;
  readonly appId?: string | undefined;
}

/** A screen of the request, with what the export needs beside its reference. */
interface Screen {
  readonly ref: PlaybackScreenRef;
  readonly tags: string;
}

interface ScreenRow {
  id: string;
  name: string;
  deleted: boolean;
  timezone: string;
  tags: string[];
}

/** An item as the report names it now (section 7.4), with its tags for the files. */
interface Item {
  readonly ref: PlaybackItemRef;
  readonly tags: string;
}

// ----------------------------------------------------------------------------- SQL parts

/**
 * The zone a screen's days are counted in: its site's, or UTC when PostgreSQL does not know the
 * site's zone (the site row only checks its length, 0001). Without the fall-back one such site
 * would make every report of its organisation that lists all screens fail at `AT TIME ZONE`.
 * The report then names UTC as the screen's zone (`timeZone`, `time_zone`), so it says which
 * clock its days are on. `z` is the join of SCREEN_COLUMNS.
 */
const ZONE = `CASE WHEN z.zone IS NULL THEN 'UTC' ELSE s.timezone END`;

/** A screen with its zone (ZONE) and its tag names. `tags` is never null. */
const SCREEN_COLUMNS = `d.id, d.name, d.deleted_at IS NOT NULL AS deleted, ${ZONE} AS timezone,
  ARRAY(SELECT t.name FROM display_tag dt JOIN tag t ON t.id = dt.tag_id AND t.org_id = dt.org_id
        WHERE dt.display_id = d.id AND dt.org_id = d.org_id
        ORDER BY lower(t.name), t.id) AS tags
  FROM display d JOIN site s ON s.id = d.site_id AND s.org_id = d.org_id
  LEFT JOIN (SELECT DISTINCT lower(name) AS zone FROM pg_timezone_names) z
         ON z.zone = lower(s.timezone)`;

/**
 * Section 3.6: the record's "time uncertain" mark, stored on it by step 3 when it is written
 * (`isPlayTimeUncertain` of the contract: the clock was not the server's, or the batch's
 * `sentAt` and the receive time differ by more than two minutes). The detail file reads it, and
 * the totals count it (migration 0032), so the files cannot disagree.
 */
const UNCERTAIN = `r.time_uncertain`;

/**
 * The figures of a summary row or a summary file row, added up from the totals (`t`: a block of
 * play_quarter or play_day, migration 0032). Decision F is in the totals already: only `none`
 * counts in plays, time, first, last and uncertain; the obscured time is apart.
 */
const FIGURES = `sum(t.plays) AS plays, sum(t.on_screen_ms) AS on_screen_ms,
  sum(t.emergency_ms) AS emergency_ms, sum(t.slate_ms) AS slate_ms,
  sum(t.hidden_ms) AS hidden_ms,
  sum(t.emergency_ms + t.slate_ms + t.hidden_ms) AS obscured_ms,
  min(t.first_ended_at) AS first_ended_at, max(t.last_ended_at) AS last_ended_at,
  sum(t.uncertain_records) AS uncertain_records`;

/** The totals of a figure over the whole range, and of a figure per local day. */
const WHOLE_RANGE = { bounds: DAY_BOUNDS, from: TOTALS_IN_BOUNDS };
const PER_DAY = { bounds: BOUNDS, from: QUARTERS_IN_BOUNDS };

/**
 * The key columns of each grouping, in the order display, media, app, day, and the totals it is
 * added up from.
 */
const GROUP_KEYS: Readonly<
  Record<
    PlaybackGroupBy,
    { select: SqlFragment; group: SqlFragment; totals: { bounds: SqlFragment; from: SqlFragment } }
  >
> = {
  screen_item: {
    select: sql`t.display_id, t.media_id, t.app_id, NULL::text AS day`,
    group: sql`t.display_id, t.media_id, t.app_id`,
    totals: WHOLE_RANGE,
  },
  item: {
    select: sql`NULL::uuid AS display_id, t.media_id, t.app_id, NULL::text AS day`,
    group: sql`t.media_id, t.app_id`,
    totals: WHOLE_RANGE,
  },
  // The local day on the clock of the block's own screen.
  day: {
    select: sql`NULL::uuid AS display_id, NULL::uuid AS media_id, NULL::uuid AS app_id,
        (t.starts_at AT TIME ZONE b.tz)::date::text AS day`,
    group: sql`(t.starts_at AT TIME ZONE b.tz)::date`,
    totals: PER_DAY,
  },
};

/**
 * The summary's figures again, over rows that already carry them (`x`), for adding a document's
 * pages together: sums of sums, the earliest first and the latest last.
 */
const FIGURES_AGAIN = `sum(x.plays) AS plays, sum(x.on_screen_ms) AS on_screen_ms,
  sum(x.emergency_ms) AS emergency_ms, sum(x.slate_ms) AS slate_ms,
  sum(x.hidden_ms) AS hidden_ms, sum(x.obscured_ms) AS obscured_ms,
  min(x.first_ended_at) AS first_ended_at, max(x.last_ended_at) AS last_ended_at,
  sum(x.uncertain_records) AS uncertain_records`;

/**
 * A document's pages under their document (CMS-17 section 6.1): each page is a media row of its
 * own and its records arrive as any image's, so the summary, grouped by the record's item first
 * (`x`, still an index-only scan of the totals), names the page's document instead with one join
 * on `document_id`, then adds the rows of one document together. Read under row-level security:
 * a page row of another organisation is never found, and an id that names no page is kept. A
 * page asked for by its own id (`mediaId`, as the detail file names it) stays itself.
 */
function pageDocument(query: Filters, values: unknown[]): SqlFragment {
  const asked =
    query.mediaId === undefined
      ? sql``
      : sql`AND pg.id <> ${sqlParameter(values.push(query.mediaId))}::uuid`;
  return sql`LEFT JOIN media pg ON pg.org_id = app_org_id() AND pg.id = x.media_id
                                AND pg.document_id IS NOT NULL ${asked}`;
}
const ITEM_OR_DOCUMENT = `COALESCE(pg.document_id, x.media_id)`;

/**
 * `AND r.media_id = $n` or `AND r.app_id = $n` when one item was asked for; nothing otherwise.
 * `of` is what the statement calls its rows: `r` for records, `t` for totals.
 * A document asked for is its pages' records (CMS-17 section 6.1), read through the document
 * under row-level security, once per statement.
 */
function itemFilter(query: Filters, values: unknown[], of: SqlFragment): SqlFragment {
  if (query.mediaId !== undefined) {
    const id = sqlParameter(values.push(query.mediaId));
    return sql`AND ${of}.media_id = ANY(ARRAY(
      SELECT ${id}::uuid
      UNION ALL
      SELECT p.id FROM media p WHERE p.org_id = app_org_id() AND p.document_id = ${id}::uuid))`;
  }
  if (query.appId !== undefined) {
    return sql`AND ${of}.app_id = ${sqlParameter(values.push(query.appId))}::uuid`;
  }
  return sql``;
}

// ---------------------------------------------------------------------------- screens

const tooManyScreens = (): HttpError =>
  new HttpError(
    'validation_failed',
    `This organisation has more than ${String(PLAYBACK_MAX_DISPLAYS)} screens with something to report. Choose up to ${String(PLAYBACK_MAX_DISPLAYS)} screens.`,
    {
      details: [
        {
          path: 'displayId',
          message: `name up to ${String(PLAYBACK_MAX_DISPLAYS)} screens`,
        },
      ],
    },
  );

function screenOf(row: ScreenRow): Screen {
  return {
    ref: { id: row.id, name: row.name, deleted: row.deleted, timeZone: row.timezone },
    tags: row.tags.join(PLAYBACK_CSV_LIST_SEPARATOR),
  };
}

/**
 * The screens of the request, ordered by name. Named screens must all be the organisation's
 * (404 otherwise, the same for another organisation's id and one never issued); with none
 * named, every screen not deleted and every deleted one with totals in the range, refused
 * above 100 (section 7.3).
 */
async function screensOf(tx: OrgReadTx, query: Filters): Promise<Screen[]> {
  if (query.displayId !== undefined) {
    const { rows } = await tx.query<ScreenRow>(
      `SELECT ${SCREEN_COLUMNS}
       WHERE d.org_id = app_org_id() AND d.id = ANY($1::uuid[])
       ORDER BY d.name, d.id`,
      [query.displayId],
    );
    if (rows.length !== query.displayId.length) throw notFound('The screen');
    return rows.map(screenOf);
  }
  const { rows } = await tx.query<ScreenRow>(
    `SELECT ${SCREEN_COLUMNS}
     WHERE d.org_id = app_org_id()
       AND (d.deleted_at IS NULL OR EXISTS (
         SELECT 1 FROM play_quarter t
         WHERE t.org_id = d.org_id AND t.display_id = d.id
           AND t.starts_at >= ($1::date::timestamp AT TIME ZONE ${ZONE})
           AND t.starts_at < (($2::date + 1)::timestamp AT TIME ZONE ${ZONE})))
     ORDER BY d.name, d.id
     LIMIT $3`,
    [query.from, query.to, PLAYBACK_MAX_DISPLAYS + 1],
  );
  if (rows.length > PLAYBACK_MAX_DISPLAYS) throw tooManyScreens();
  return rows.map(screenOf);
}

/** $1 to $4 of BOUNDS for these screens. */
function boundsValues(screens: readonly Screen[], query: Filters): unknown[] {
  return [screens.map((s) => s.ref.id), screens.map((s) => s.ref.timeZone), query.from, query.to];
}

interface StateRow {
  display_id: string;
  ever_reported: boolean;
  records_lost: boolean;
  over_daily_limit: boolean;
}

/**
 * Section 8.2, per screen: a batch was ever stored for its current player (by display and
 * active registration, play_batch_display_registration_idx; a screen with no active player, a
 * deleted one included, has none); a batch received in its range said `lost > 0`, or arrived
 * over the daily limit (play_batch_display_received_idx).
 */
async function statesOf(
  tx: OrgReadTx,
  screens: readonly Screen[],
  query: Filters,
): Promise<PlaybackScreenState[]> {
  if (screens.length === 0) return [];
  const { rows } = await tx.query<StateRow>(
    `WITH ${BOUNDS_ONCE}
     SELECT b.display_id,
       EXISTS (
         SELECT 1 FROM player_registration pr
         JOIN play_batch pb ON pb.display_id = pr.display_id AND pb.registration_id = pr.id
                           AND pb.org_id = pr.org_id
         WHERE pr.org_id = app_org_id() AND pr.display_id = b.display_id
           AND pr.revoked_at IS NULL) AS ever_reported,
       EXISTS (
         SELECT 1 FROM play_batch pb
         WHERE pb.org_id = app_org_id() AND pb.display_id = b.display_id
           AND pb.received_at >= b.lo AND pb.received_at < b.hi AND pb.lost > 0) AS records_lost,
       EXISTS (
         SELECT 1 FROM play_batch pb
         WHERE pb.org_id = app_org_id() AND pb.display_id = b.display_id
           AND pb.received_at >= b.lo AND pb.received_at < b.hi AND pb.over_limit) AS over_daily_limit
     FROM bounds b`,
    boundsValues(screens, query),
  );
  const byId = new Map(rows.map((row) => [row.display_id, row]));
  return screens.map((screen) => {
    const row = byId.get(screen.ref.id);
    return {
      display: screen.ref,
      everReported: row?.ever_reported ?? false,
      recordsLost: row?.records_lost ?? false,
      overDailyLimit: row?.over_daily_limit ?? false,
    };
  });
}

// ------------------------------------------------------------------------------ items

interface MediaRow {
  id: string;
  kind: string;
  name: string;
  deleted: boolean;
  tags: string[];
}

interface ManifestKindRow {
  media_id: string;
  kind: string | null;
}

/** Items already named in this request, by `media:<id>` or `app:<id>`. */
type ItemCache = Map<string, Item>;

const mediaKey = (id: string): string => `media:${id}`;
const appKey = (id: string): string => `app:${id}`;

/**
 * Names the items not yet in `cache`, read under row-level security. A media id that names no
 * media item of the organisation gets no name and its type from the manifest of a publication
 * that played it (the record's publication is pinned to its display and organisation by
 * play_record_publication_fk); an app whose row is gone is a deleted app.
 */
async function nameItems(
  tx: OrgReadTx,
  cache: ItemCache,
  wanted: { readonly mediaIds: readonly string[]; readonly appIds: readonly string[] },
  screens: readonly Screen[],
  query: Filters,
): Promise<void> {
  const mediaIds = [...new Set(wanted.mediaIds)].filter((id) => !cache.has(mediaKey(id)));
  const appIds = [...new Set(wanted.appIds)].filter((id) => !cache.has(appKey(id)));
  if (mediaIds.length > 0) {
    // A page (CMS-17) is named from its document, as the summary names the document: the
    // document's original file name and ", page N" (cut to fit 255, as PAGE_NAME_SQL is), with
    // the document's tags. One join on document_id, under row-level security.
    const { rows } = await tx.query<MediaRow>(
      `SELECT m.id, m.kind,
         CASE WHEN d.id IS NULL THEN m.original_name
              ELSE left(d.original_name, 245) || ', page ' || m.page_number END AS name,
         m.deleted_at IS NOT NULL AS deleted,
         ARRAY(SELECT t.name FROM media_tag mt JOIN tag t ON t.id = mt.tag_id AND t.org_id = mt.org_id
               WHERE mt.media_id = COALESCE(d.id, m.id) AND mt.org_id = m.org_id
               ORDER BY lower(t.name), t.id) AS tags
       FROM media m
       LEFT JOIN media d ON d.org_id = app_org_id() AND d.id = m.document_id
       WHERE m.org_id = app_org_id() AND m.id = ANY($1::uuid[])`,
      [mediaIds],
    );
    for (const row of rows) {
      cache.set(mediaKey(row.id), {
        ref: {
          type: PlaybackItemTypeSchema.parse(row.kind),
          id: row.id,
          name: row.name,
          deleted: row.deleted,
        },
        tags: row.tags.join(PLAYBACK_CSV_LIST_SEPARATOR),
      });
    }
    const unknown = mediaIds.filter((id) => !cache.has(mediaKey(id)));
    if (unknown.length > 0) {
      // Rare (a published item keeps its row): the kind from the stored manifest of one record.
      const kinds = await tx.query<ManifestKindRow>(
        `SELECT DISTINCT ON (r.media_id) r.media_id,
           p.manifest -> 'assets' -> r.item_index ->> 'kind' AS kind
         FROM play_record r
         JOIN publication p ON p.id = r.publication_id AND p.org_id = r.org_id
         WHERE r.org_id = app_org_id() AND r.display_id = ANY($1::uuid[])
           AND r.ended_at >= (($2::date - 1)::timestamp AT TIME ZONE 'UTC')
           AND r.ended_at < (($3::date + 2)::timestamp AT TIME ZONE 'UTC')
           AND r.media_id = ANY($4::uuid[])
         ORDER BY r.media_id, r.id`,
        [screens.map((s) => s.ref.id), query.from, query.to, unknown],
      );
      const kindOf = new Map(kinds.rows.map((row) => [row.media_id, row.kind]));
      for (const id of unknown) {
        // No record left to read it from: the totals are kept up to a day longer than the records
        // (housekeeping.ts). The row still has to be shown, so it is called an image.
        const kind = kindOf.get(id);
        cache.set(mediaKey(id), {
          ref: {
            type: kind === undefined ? 'image' : mediaKind(kind),
            id,
            name: null,
            deleted: true,
          },
          tags: '',
        });
      }
    }
  }
  if (appIds.length > 0) {
    // A web page (CMS-18) is an app row of the type `web`: named `web` and by its name, never by
    // its address, which is not read here (design section 6).
    const { rows } = await tx.query<{ id: string; name: string; type: string }>(
      `SELECT a.id, a.name, a.type FROM app a WHERE a.org_id = app_org_id() AND a.id = ANY($1::uuid[])`,
      [appIds],
    );
    const found = new Map(rows.map((row) => [row.id, row]));
    const gone = appIds.filter((id) => !found.has(id));
    // An app row has no soft delete: for a row that is gone, the kind its manifest gave it, as a
    // media item's that names no row is read above (`app` or `web`).
    const goneKinds =
      gone.length === 0
        ? new Map<string, string | null>()
        : new Map(
            (
              await tx.query<{ app_id: string; kind: string | null }>(
                // One record per id, and only its publication's manifest read (each `->` on
                // the column decompresses it, src/player-plays.ts): not every record of the range.
                `SELECT g.id AS app_id, p.manifest -> 'assets' -> one.item_index ->> 'kind' AS kind
                 FROM unnest($4::uuid[]) AS g(id)
                 CROSS JOIN LATERAL (
                   SELECT r.publication_id, r.item_index FROM play_record r
                   WHERE r.org_id = app_org_id() AND r.display_id = ANY($1::uuid[])
                     AND r.ended_at >= (($2::date - 1)::timestamp AT TIME ZONE 'UTC')
                     AND r.ended_at < (($3::date + 2)::timestamp AT TIME ZONE 'UTC')
                     AND r.app_id = g.id
                   ORDER BY r.id
                   LIMIT 1
                 ) AS one
                 JOIN publication p ON p.id = one.publication_id AND p.org_id = app_org_id()`,
                [screens.map((s) => s.ref.id), query.from, query.to, gone],
              )
            ).rows.map((row) => [row.app_id, row.kind]),
          );
    for (const id of appIds) {
      const row = found.get(id);
      const type: PlaybackItemType =
        (row?.type ?? goneKinds.get(id)) === WEB_APP_TYPE ? 'web' : 'app';
      cache.set(appKey(id), {
        ref: { type, id, name: row?.name ?? null, deleted: row === undefined },
        tags: '',
      });
    }
  }
}

/** A media item's kind from a manifest; `image` or `video`, never `app` or `web` (CMS-18). */
function mediaKind(kind: string | null): PlaybackItemType {
  const parsed = PlaybackItemTypeSchema.exclude(['app', 'web']).safeParse(kind);
  if (!parsed.success) throw new Error('a play record names a media item its manifest does not');
  return parsed.data;
}

function itemOf(cache: ItemCache, mediaId: string | null, appId: string | null): Item {
  const key = mediaId !== null ? mediaKey(mediaId) : appId !== null ? appKey(appId) : null;
  const item = key === null ? undefined : cache.get(key);
  if (item === undefined) throw new Error('a report row names an item that was not looked up');
  return item;
}

/**
 * The item's name as the files write it: "Deleted app" or "Unknown item" when it has none. A web
 * page whose row is gone is still "Unknown item" here, while the portal's page has named it
 * "Deleted web page" since CMS-18 step 8; aligning the files is an open follow-up
 * (docs/portal-v2/stage-c-web-pages.md 9.7).
 */
function itemNameCell(item: Item): string {
  if (item.ref.name !== null) return item.ref.name;
  return item.ref.type === 'app' ? PLAYBACK_DELETED_APP_NAME : PLAYBACK_UNKNOWN_ITEM_NAME;
}

// ---------------------------------------------------------------------------- summary

interface FigureRow {
  plays: string;
  on_screen_ms: string;
  emergency_ms: string;
  slate_ms: string;
  hidden_ms: string;
  obscured_ms: string;
  first_ended_at: Date | null;
  last_ended_at: Date | null;
  uncertain_records: string;
}

interface SummaryRow extends FigureRow {
  display_id: string | null;
  media_id: string | null;
  app_id: string | null;
  day: string | null;
}

function figuresOf(
  row: FigureRow,
): Omit<PlaybackSummaryRow, 'display' | 'item' | 'day'> & { readonly obscured: number } {
  return {
    plays: bigintToNumber(row.plays),
    onScreenMs: bigintToNumber(row.on_screen_ms),
    obscuredMs: {
      emergency: bigintToNumber(row.emergency_ms),
      slate: bigintToNumber(row.slate_ms),
      hidden: bigintToNumber(row.hidden_ms),
    },
    obscured: bigintToNumber(row.obscured_ms),
    firstEndedAt: isoOrNull(row.first_ended_at),
    lastEndedAt: isoOrNull(row.last_ended_at),
    uncertainRecords: bigintToNumber(row.uncertain_records),
  };
}

/**
 * The summary rows: grouped as asked, ordered by time on screen, largest first, then by
 * obscured time, before the cap, so a page cut at 1 000 is the top of the list. One row more
 * than the cap is read to set `more`.
 */
async function summaryRows(
  tx: OrgReadTx,
  screens: readonly Screen[],
  query: Filters & { readonly groupBy: PlaybackGroupBy },
): Promise<{ rows: SummaryRow[]; more: boolean }> {
  if (screens.length === 0) return { rows: [], more: false };
  const values = boundsValues(screens, query);
  const filter = itemFilter(query, values, sql`t`);
  const join = pageDocument(query, values);
  const keys = GROUP_KEYS[query.groupBy];
  const limit = sqlParameter(values.push(PLAYBACK_SUMMARY_MAX_ROWS + 1));
  const { rows } = await tx.query<SummaryRow>(
    `WITH ${keys.totals.bounds}
     SELECT x.display_id, ${ITEM_OR_DOCUMENT} AS media_id, x.app_id, x.day, ${FIGURES_AGAIN}
     FROM (
       SELECT ${keys.select}, ${FIGURES}
       ${keys.totals.from}
       WHERE true ${filter}
       GROUP BY ${keys.group}
     ) x
     ${join}
     GROUP BY x.display_id, ${ITEM_OR_DOCUMENT}, x.app_id, x.day
     ORDER BY on_screen_ms DESC, obscured_ms DESC, display_id NULLS FIRST,
              media_id NULLS FIRST, app_id NULLS FIRST, day NULLS FIRST
     LIMIT ${limit}`,
    values,
  );
  return {
    rows: rows.slice(0, PLAYBACK_SUMMARY_MAX_ROWS),
    more: rows.length > PLAYBACK_SUMMARY_MAX_ROWS,
  };
}

async function report(
  tx: OrgReadTx,
  query: Filters & { readonly groupBy: PlaybackGroupBy },
): Promise<PlaybackReportResponse> {
  const screens = await screensOf(tx, query);
  const { rows, more } = await summaryRows(tx, screens, query);
  const cache: ItemCache = new Map();
  await nameItems(
    tx,
    cache,
    {
      mediaIds: rows.flatMap((row) => (row.media_id === null ? [] : [row.media_id])),
      appIds: rows.flatMap((row) => (row.app_id === null ? [] : [row.app_id])),
    },
    screens,
    query,
  );
  const screenById = new Map(screens.map((screen) => [screen.ref.id, screen.ref]));
  return {
    from: query.from,
    to: query.to,
    groupBy: query.groupBy,
    rows: rows.map((row) => {
      const { obscured: _obscured, ...figures } = figuresOf(row);
      const display = row.display_id === null ? null : (screenById.get(row.display_id) ?? null);
      if (row.display_id !== null && display === null) {
        throw new Error('a summary row names a screen outside the request');
      }
      const named = query.groupBy === 'day' ? null : itemOf(cache, row.media_id, row.app_id).ref;
      return { display, item: named, day: row.day, ...figures };
    }),
    more,
    screens: await statesOf(tx, screens, query),
  };
}

// ----------------------------------------------------------------------------- export

interface SummaryFileRow extends FigureRow {
  media_id: string | null;
  app_id: string | null;
  day: string;
}

interface DetailRow {
  id: string;
  ended_key: string;
  received_at: Date;
  ended_at: Date;
  ended_local: string;
  duration_ms: number;
  plays: number;
  zone: number;
  publication_id: string;
  end_reason: string;
  obscured: string;
  clock: string;
  evidence_type: string;
  media_id: string | null;
  app_id: string | null;
  uncertain: boolean;
}

/** Page through one screen's records of the range, by `(ended_at, id)`, each page its own read. */
async function* detailPages(
  ctx: AppContext,
  orgId: OrgId,
  screen: Screen,
  query: Filters,
  maxId: string,
): AsyncGenerator<DetailRow[]> {
  let after: { readonly endedKey: string; readonly id: string } | null = null;
  for (;;) {
    const values: unknown[] = [
      screen.ref.id,
      screen.ref.timeZone,
      query.from,
      query.to,
      maxId,
      after?.endedKey ?? null,
      after?.id ?? null,
      PLAYBACK_EXPORT_PAGE_ROWS,
    ];
    const filter = itemFilter(query, values, sql`r`);
    const { rows } = await readOrg(ctx.db, orgId, (tx) =>
      tx.query<DetailRow>(
        `SELECT r.id, r.ended_at::text AS ended_key, r.received_at, r.ended_at,
           to_char(r.ended_at AT TIME ZONE $2, 'YYYY-MM-DD"T"HH24:MI:SS.MS') AS ended_local,
           r.duration_ms, r.plays, r.zone, r.publication_id, r.end_reason, r.obscured, r.clock,
           r.evidence_type, r.media_id, r.app_id, ${UNCERTAIN} AS uncertain
         FROM play_record r
         WHERE r.org_id = app_org_id() AND r.display_id = $1
           AND r.ended_at >= ($3::date::timestamp AT TIME ZONE $2)
           AND r.ended_at < (($4::date + 1)::timestamp AT TIME ZONE $2)
           AND r.id <= $5::bigint
           AND ($6::timestamptz IS NULL OR (r.ended_at, r.id) > ($6::timestamptz, $7::bigint))
           ${filter}
         ORDER BY r.ended_at, r.id
         LIMIT $8`,
        values,
      ),
    );
    if (rows.length > 0) yield rows;
    const last = rows[rows.length - 1];
    if (last === undefined || rows.length < PLAYBACK_EXPORT_PAGE_ROWS) return;
    after = { endedKey: last.ended_key, id: last.id };
  }
}

/** The detail file (section 7.4): one line per record, the Y4 columns. */
async function* detailFile(
  ctx: AppContext,
  orgId: OrgId,
  screens: readonly Screen[],
  query: Filters,
  maxId: string | null,
): AsyncGenerator<string> {
  yield PLAYBACK_CSV_BOM + csvLine(PLAYBACK_DETAIL_CSV_COLUMNS);
  if (maxId === null) return;
  const cache: ItemCache = new Map();
  for (const screen of screens) {
    for await (const page of detailPages(ctx, orgId, screen, query, maxId)) {
      await readOrg(ctx.db, orgId, (tx) =>
        nameItems(
          tx,
          cache,
          {
            mediaIds: page.flatMap((row) => (row.media_id === null ? [] : [row.media_id])),
            appIds: page.flatMap((row) => (row.app_id === null ? [] : [row.app_id])),
          },
          screens,
          query,
        ),
      );
      yield page
        .map((row) => {
          const item = itemOf(cache, row.media_id, row.app_id);
          const cells: Record<(typeof PLAYBACK_DETAIL_CSV_COLUMNS)[number], CsvCell> = {
            reported_at_utc: iso(row.received_at),
            screen_id: screen.ref.id,
            screen_name: screen.ref.name,
            screen_tags: screen.tags,
            item_type: item.ref.type,
            item_id: item.ref.id,
            item_name: itemNameCell(item),
            item_tags: item.tags,
            played_until_utc: iso(row.ended_at),
            played_until_local: row.ended_local,
            time_zone: screen.ref.timeZone,
            duration_ms: row.duration_ms,
            plays: row.plays,
            zone: row.zone,
            publication_id: row.publication_id,
            end: row.end_reason,
            obscured: row.obscured,
            time_source: playbackTimeSourceCell(
              PlayRecordClockSchema.parse(row.clock),
              row.uncertain,
            ),
            evidence_type: row.evidence_type,
          };
          return csvLine(PLAYBACK_DETAIL_CSV_COLUMNS.map((column) => cells[column]));
        })
        .join('');
    }
  }
}

/** The summary file's lines of one screen, in a read transaction of their own. */
async function summaryScreenLines(
  ctx: AppContext,
  orgId: OrgId,
  screen: Screen,
  screens: readonly Screen[],
  query: Filters,
  cache: ItemCache,
): Promise<string> {
  const lines = await readOrg(ctx.db, orgId, async (tx) => {
    const values: unknown[] = [[screen.ref.id], [screen.ref.timeZone], query.from, query.to];
    const filter = itemFilter(query, values, sql`t`);
    const join = pageDocument(query, values);
    const { rows } = await tx.query<SummaryFileRow>(
      `WITH ${BOUNDS}
       SELECT ${ITEM_OR_DOCUMENT} AS media_id, x.app_id, x.day, ${FIGURES_AGAIN}
       FROM (
         SELECT t.media_id, t.app_id, (t.starts_at AT TIME ZONE b.tz)::date::text AS day,
           ${FIGURES}
         ${QUARTERS_IN_BOUNDS}
         WHERE true ${filter}
         GROUP BY t.media_id, t.app_id, (t.starts_at AT TIME ZONE b.tz)::date
       ) x
       ${join}
       GROUP BY ${ITEM_OR_DOCUMENT}, x.app_id, x.day
       ORDER BY day, on_screen_ms DESC, obscured_ms DESC, media_id NULLS LAST, app_id NULLS LAST`,
      values,
    );
    await nameItems(
      tx,
      cache,
      {
        mediaIds: rows.flatMap((row) => (row.media_id === null ? [] : [row.media_id])),
        appIds: rows.flatMap((row) => (row.app_id === null ? [] : [row.app_id])),
      },
      screens,
      query,
    );
    return rows.map((row) => {
      const item = itemOf(cache, row.media_id, row.app_id);
      const figures = figuresOf(row);
      const cells: Record<(typeof PLAYBACK_SUMMARY_CSV_COLUMNS)[number], CsvCell> = {
        date_local: row.day,
        time_zone: screen.ref.timeZone,
        screen_id: screen.ref.id,
        screen_name: screen.ref.name,
        screen_tags: screen.tags,
        item_type: item.ref.type,
        item_id: item.ref.id,
        item_name: itemNameCell(item),
        item_tags: item.tags,
        plays: figures.plays,
        duration_ms: figures.onScreenMs,
        emergency_ms: figures.obscuredMs.emergency,
        slate_ms: figures.obscuredMs.slate,
        hidden_ms: figures.obscuredMs.hidden,
        first_played_until_utc: figures.firstEndedAt ?? '',
        last_played_until_utc: figures.lastEndedAt ?? '',
        uncertain_records: figures.uncertainRecords,
        evidence_type: 'logged',
      };
      return csvLine(PLAYBACK_SUMMARY_CSV_COLUMNS.map((column) => cells[column]));
    });
  });
  return lines.join('');
}

/**
 * The summary file: one line per screen, item and local day, screen by screen (by name), each
 * screen's rows read in a read transaction of their own, ordered by day and then by time on
 * screen. The screens are read one after another, so the file is not one point in time: a
 * record stored while it streams may count for a screen read after it. (Record ids are given at
 * insert, not at commit, so no bound by id would make it one either.) The first screen is read
 * before any byte is sent (`first`), so a summary too large to make is refused with the 422.
 */
async function* summaryFile(
  ctx: AppContext,
  orgId: OrgId,
  screens: readonly Screen[],
  query: Filters,
  first: string,
  cache: ItemCache,
): AsyncGenerator<string> {
  yield PLAYBACK_CSV_BOM + csvLine(PLAYBACK_SUMMARY_CSV_COLUMNS) + first;
  for (const screen of screens.slice(1)) {
    const lines = await summaryScreenLines(ctx, orgId, screen, screens, query, cache);
    if (lines !== '') yield lines;
  }
}

/**
 * Counts the detail file's records with a bound, before any byte is sent (section 7.3), and
 * fixes the highest id the pages may return: records are only ever added, so a record stored
 * while the file streams is not in it. The statement is DETAIL_EXTENT_HEAD and _TAIL
 * (../playback-sql.ts) around the item filter and the LIMIT.
 */
async function detailExtent(
  tx: OrgReadTx,
  screens: readonly Screen[],
  query: Filters,
): Promise<{ count: number; maxId: string | null }> {
  if (screens.length === 0) return { count: 0, maxId: null };
  const values = boundsValues(screens, query);
  const filter = itemFilter(query, values, sql`r`);
  const limit = sqlParameter(values.push(PLAYBACK_DETAIL_MAX_ROWS + 1));
  const { rows } = await tx.query<{ n: number; max_id: string | null }>(
    `${DETAIL_EXTENT_HEAD} ${filter} LIMIT ${limit} ${DETAIL_EXTENT_TAIL}`,
    values,
  );
  return { count: rows[0]?.n ?? 0, maxId: rows[0]?.max_id ?? null };
}

const reportTooLarge = (): HttpError =>
  new HttpError(
    'report_too_large',
    `The detail file would have more than ${PLAYBACK_DETAIL_MAX_ROWS.toLocaleString('en-AU')} rows. Choose a shorter period, fewer screens or one item, or download the summary.`,
  );

/**
 * A report the database could not make within the pool's statement timeout (15 s): refused, as
 * too large a report, before any byte is sent. Sending it again would fail the same way, so the
 * answer has no Retry-After and says how to narrow it.
 */
const reportTooSlow = (): HttpError =>
  new HttpError(
    'report_too_large',
    'This report is too large to make in one go. Choose fewer screens or a shorter period.',
  );

/** `work`, with a statement timeout answered as reportTooSlow; every other failure as it came. */
async function refusingTimeout<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isStatementTimeout(classifyDbError(error))) throw reportTooSlow();
    throw error;
  }
}

/**
 * What one member may hold of the pool (15 connections), per route and per API process:
 *
 * - At most REPORT_IN_FLIGHT requests running at once (createInFlightLimit). A request holds one
 *   pooled connection at a time and none between its statements, so a member holds at most 2
 *   connections per route at any moment, 4 for both routes. A third request while two run is
 *   answered 429 with a short Retry-After. The slot is freed when the work really ends, not when
 *   the client goes: Fastify does not stop a handler whose client left (the portal aborts the
 *   old request when a filter changes), so a summary's slot is freed in the handler's `finally`,
 *   after its statement returned, failed or timed out; an export's when its body stream closes
 *   and the page it was reading has come back.
 * - A generous rate, REPORT_REQUESTS_PER_MINUTE per member and route, as a backstop against a
 *   loop. Checked after the session is known (`preHandler`), so the key is the member, not an
 *   address an office shares.
 *
 * Both are in memory, per process: with several API processes the bounds hold per process.
 */
const REPORT_IN_FLIGHT = 2;
const REPORT_REQUESTS_PER_MINUTE = 30;
/** Seconds a member is asked to wait when both slots are busy. */
const REPORT_BUSY_RETRY_SECONDS = 2;

const reportBusy = (): HttpError =>
  new HttpError('rate_limited', 'A report is still being made. Try again in a moment.', {
    headers: { 'retry-after': String(REPORT_BUSY_RETRY_SECONDS) },
  });

function memberRate(ctx: AppContext): {
  readonly rateLimit: {
    readonly max: number;
    readonly timeWindow: string;
    readonly hook: 'preHandler';
    readonly keyGenerator: (request: FastifyRequest) => string;
  };
} {
  return {
    rateLimit: {
      max: Math.ceil(REPORT_REQUESTS_PER_MINUTE * (ctx.rateLimitScale ?? 1)),
      timeWindow: '1 minute',
      hook: 'preHandler',
      keyGenerator: (request) => `member:${operatorOf(request).membershipId}`,
    },
  };
}

/**
 * The CSV lines, with `release` called once they are done: when the last line has been read or
 * a read failed, or when the stream closes (a client that went away) once the page being read
 * at that moment has come back, so the slot is never freed while a statement still holds a
 * connection.
 */
function releasedWhenDone(lines: AsyncGenerator<string>, release: () => void): Readable {
  let reading: Promise<unknown> = Promise.resolve();
  const tracked: AsyncIterable<string> = {
    [Symbol.asyncIterator]: () => ({
      next: () => {
        const step = lines.next();
        reading = step.catch(() => undefined);
        // The last line read: the work is done, so the slot is free before the end is sent.
        void step.then((result) => {
          if (result.done === true) release();
        }, release);
        return step;
      },
      return: async () => {
        await reading;
        return lines.return(undefined);
      },
    }),
  };
  const body = Readable.from(tracked, { objectMode: false });
  body.once('close', () => {
    void reading.finally(release);
  });
  return body;
}

function fileName(query: PlaybackExportQuery): string {
  return `playback-${query.kind}-${query.from}-to-${query.to}.csv`;
}

// ----------------------------------------------------------------------------- routes

export function registerReportRoutes(app: FastifyInstance, ctx: AppContext): void {
  const summaries = createInFlightLimit(REPORT_IN_FLIGHT);
  const exports = createInFlightLimit(REPORT_IN_FLIGHT);

  app.get(
    ROUTES.reportsPlayback,
    { config: memberRate(ctx) },
    async (request): Promise<PlaybackReportResponse> => {
      const session = operatorOf(request);
      const query = parseInput(PlaybackReportQuerySchema, request.query, 'query');
      const release = summaries.acquire(session.membershipId);
      if (release === null) throw reportBusy();
      try {
        return await refusingTimeout(() =>
          readOrg(ctx.db, session.orgId, (tx) => report(tx, query)),
        );
      } finally {
        release();
      }
    },
  );

  app.get(ROUTES.reportsPlaybackExport, { config: memberRate(ctx) }, async (request, reply) => {
    const session = operatorOf(request);
    const query = parseInput(PlaybackExportQuerySchema, request.query, 'query');
    const release = exports.acquire(session.membershipId);
    if (release === null) throw reportBusy();
    // The response closes when it ends or when the client goes. A client that left while the
    // start ran leaves a body Fastify will never read, which would never close and would keep
    // the slot: close it then.
    let body: Readable | null = null;
    let closed = false;
    reply.raw.once('close', () => {
      closed = true;
      body?.destroy();
    });
    try {
      // Everything that can refuse runs before the first byte: the screens, for the summary file
      // its first screen, and for the detail file the bounded count. A timeout after the first
      // byte breaks the connection, as any other failure then does.
      const lines = await refusingTimeout(async () => {
        if (query.kind === 'summary') {
          const screens = await readOrg(ctx.db, session.orgId, (tx) => screensOf(tx, query));
          const cache: ItemCache = new Map();
          const [head] = screens;
          const first =
            head === undefined
              ? ''
              : await summaryScreenLines(ctx, session.orgId, head, screens, query, cache);
          return summaryFile(ctx, session.orgId, screens, query, first, cache);
        }
        const start = await readOrg(ctx.db, session.orgId, async (tx) => {
          const screens = await screensOf(tx, query);
          const extent = await detailExtent(tx, screens, query);
          if (extent.count > PLAYBACK_DETAIL_MAX_ROWS) throw reportTooLarge();
          return { screens, maxId: extent.maxId };
        });
        return detailFile(ctx, session.orgId, start.screens, query, start.maxId);
      });
      body = releasedWhenDone(lines, release);
      if (closed) body.destroy();
    } catch (error) {
      release();
      throw error;
    }
    return reply
      .header('content-type', PLAYBACK_CSV_CONTENT_TYPE)
      .header('content-disposition', `attachment; filename="${fileName(query)}"`)
      .header('cache-control', 'no-store')
      .send(body);
  });
}
