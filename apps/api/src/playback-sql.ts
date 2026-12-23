/**
 * The SQL text the playback report's statements share (CMS-16 step 4; routes/reports.ts), kept
 * out of the route file so a plan test can hold the detail file's count to the report index.
 * Fixed text only; every value is a parameter. The ones a statement chooses between at run time
 * are fragments (packages/db/src/sql.ts).
 */
import { sql } from '@tinnox/db';

/**
 * Each screen of the request with the instants its range starts and ends at on its own clock
 * (decision G): $1 the screen ids, $2 their zones, $3 `from`, $4 `to`. A day with a change of
 * daylight saving is 23 or 25 hours long, as it is.
 */
export const BOUNDS_BODY = sql`(
  SELECT b.display_id, b.tz,
         ($3::date::timestamp AT TIME ZONE b.tz) AS lo,
         (($4::date + 1)::timestamp AT TIME ZONE b.tz) AS hi
  FROM unnest($1::uuid[], $2::text[]) AS b(display_id, tz)
)`;
export const BOUNDS = sql`bounds AS ${BOUNDS_BODY}`;
/** Where the blocks of play_quarter and play_day are counted from (migration 0032). */
const EPOCH = sql`timestamptz '1970-01-01 00:00:00+00'`;
/**
 * The same, computed once: then `lo` and `hi` are plain values to the subqueries of the screen
 * states, which can use them as index conditions on play_batch_display_received_idx (measured:
 * 0.6 s for 100 screens and 31 days on 40 million records, against 4.2 s inlined). Not for a
 * figure per local day, which a materialized CTE would keep from running in parallel.
 */
export const BOUNDS_ONCE = `bounds AS MATERIALIZED ${BOUNDS_BODY}`;

/**
 * The totals of the bounds as blocks of a quarter of an hour (play_quarter, migration 0032): what
 * a figure per local day is added up from. Every zone's midnight is on a quarter hour of UTC, so
 * a range of whole local days is a range of whole blocks, and `starts_at` is on the local day of
 * every record in the block. The bounds are said again as constants, as in RECORDS_IN_BOUNDS.
 */
export const QUARTERS_IN_BOUNDS = sql`FROM bounds b
  JOIN play_quarter t ON t.org_id = app_org_id() AND t.display_id = b.display_id
                     AND t.starts_at >= b.lo AND t.starts_at < b.hi
                     AND t.display_id = ANY($1::uuid[])
                     AND t.starts_at >= (($3::date - 1)::timestamp AT TIME ZONE 'UTC')
                     AND t.starts_at < (($4::date + 2)::timestamp AT TIME ZONE 'UTC')`;

/**
 * BOUNDS with the whole UTC days inside each range, from `day_lo` to `day_hi`: the first UTC
 * midnight at or after `lo` and the last one at or before `hi`. A range with no whole UTC day in
 * it (one local day, in most zones) has `day_lo = day_hi`, and never one after the other: then
 * `lo` to `day_lo` and `day_hi` to `hi` are still the range, each instant of it once. 24 hours,
 * not `1 day`, which follows the session's time zone. It is read three times, so PostgreSQL
 * computes it once, and its columns can then be index conditions (as BOUNDS_ONCE does by name).
 */
export const DAY_BOUNDS = sql`${BOUNDS}, day_bounds AS (
  SELECT c.display_id, c.lo, c.hi, c.day_lo,
         GREATEST(date_bin('1 day', c.hi, ${EPOCH}), c.day_lo) AS day_hi
  FROM (
    SELECT b.*, LEAST(date_bin('1 day', b.lo + interval '24 hours' - interval '1 microsecond',
                               ${EPOCH}), b.hi) AS day_lo
    FROM bounds b
  ) c
)`;

/** The columns of play_quarter and play_day that the totals of a range are added up from. */
const TOTAL_COLUMNS = sql`t.display_id, t.media_id, t.app_id, t.plays, t.on_screen_ms, t.emergency_ms,
           t.slate_ms, t.hidden_ms, t.first_ended_at, t.last_ended_at, t.uncertain_records`;

/**
 * The totals of the day bounds, for a figure over the whole range: the whole UTC days from
 * play_day, and the part-days at the two ends from play_quarter. For a playlist longer than a
 * quarter of an hour play_quarter has as many rows as there are records, so it alone would be no
 * quicker than the records (docs/portal-v2/stage-c-playback-report.md section 5.7 has the
 * measurements). The bounds are not said again as constants here, as the two reads around this
 * one do: with them the planner could walk play_day_starts_idx, the purge's index, past every
 * organisation's totals of those days, and they made nothing quicker.
 */
export const TOTALS_IN_BOUNDS = sql`FROM (
    SELECT ${TOTAL_COLUMNS}
    FROM day_bounds b
    JOIN play_day t ON t.org_id = app_org_id() AND t.display_id = b.display_id
                   AND t.starts_at >= b.day_lo AND t.starts_at < b.day_hi
    UNION ALL
    SELECT ${TOTAL_COLUMNS}
    FROM day_bounds b
    JOIN play_quarter t ON t.org_id = app_org_id() AND t.display_id = b.display_id
                       AND t.starts_at >= b.lo AND t.starts_at < b.day_lo
    UNION ALL
    SELECT ${TOTAL_COLUMNS}
    FROM day_bounds b
    JOIN play_quarter t ON t.org_id = app_org_id() AND t.display_id = b.display_id
                       AND t.starts_at >= b.day_hi AND t.starts_at < b.hi
  ) t`;

/**
 * The records of the bounds, for the detail file's count: an index-only scan of each screen's
 * range of play_record_report_idx. The second line of conditions says again, as
 * constants the planner can estimate, what the bounds already hold: every zone is within a day
 * of UTC, so `from` less a day to `to` plus two days, in UTC, holds every screen's local range.
 */
export const RECORDS_IN_BOUNDS = `FROM bounds b
  JOIN play_record r ON r.org_id = app_org_id() AND r.display_id = b.display_id
                    AND r.ended_at >= b.lo AND r.ended_at < b.hi
                    AND r.display_id = ANY($1::uuid[])
                    AND r.ended_at >= (($3::date - 1)::timestamp AT TIME ZONE 'UTC')
                    AND r.ended_at < (($4::date + 2)::timestamp AT TIME ZONE 'UTC')`;

/**
 * The statement of detailExtent, around its item filter and its LIMIT ($5 or $6). It reads this
 * organisation's records of the request's screens only, through play_record_report_idx, so its
 * cost never depends on other organisations' records. Exported for the plan test that holds it.
 */
export const DETAIL_EXTENT_HEAD = `WITH ${BOUNDS}
  SELECT count(*)::int AS n, max(x.id)::text AS max_id FROM (
    SELECT r.id ${RECORDS_IN_BOUNDS} WHERE true`;
export const DETAIL_EXTENT_TAIL = `) x`;
