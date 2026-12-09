/**
 * The SQL text the playback report's statements share (CMS-16 step 4; routes/reports.ts), kept
 * out of the route file so a plan test can hold the detail file's count to the report index.
 * Fixed text only; every value is a parameter.
 */

/**
 * Each screen of the request with the instants its range starts and ends at on its own clock
 * (decision G): $1 the screen ids, $2 their zones, $3 `from`, $4 `to`. A day with a change of
 * daylight saving is 23 or 25 hours long, as it is.
 */
export const BOUNDS_BODY = `(
  SELECT b.display_id, b.tz,
         ($3::date::timestamp AT TIME ZONE b.tz) AS lo,
         (($4::date + 1)::timestamp AT TIME ZONE b.tz) AS hi
  FROM unnest($1::uuid[], $2::text[]) AS b(display_id, tz)
)`;
export const BOUNDS = `bounds AS ${BOUNDS_BODY}`;
/**
 * The same, computed once: then `lo` and `hi` are plain values to the subqueries of the screen
 * states, which can use them as index conditions on play_batch_display_received_idx (measured:
 * 0.6 s for 100 screens and 31 days on 40 million records, against 4.2 s inlined). Not for the
 * summary, which a materialized CTE would keep from running in parallel.
 */
export const BOUNDS_ONCE = `bounds AS MATERIALIZED ${BOUNDS_BODY}`;

/**
 * The records of the bounds. Every column the summary reads (the screen, the item, `ended_at`,
 * the figures, `obscured` and `time_uncertain`) is in play_record_report_idx, so the summary is
 * an index-only scan of each screen's range. The second line of conditions says again, as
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
