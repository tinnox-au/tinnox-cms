/**
 * Which calendar day an open of a public map link counts for (decision W8, b;
 * docs/wayfinding-plan.md section 6.3). The public map route works it out when it answers; the
 * count of opens (map-counts.ts) holds every count to this shape. Apart from the job's file, so
 * that the route never loads the entry of the jobs.
 */
import { localWallClock } from '@tinnox/contracts';

/** A calendar day as a count names it: `YYYY-MM-DD`. */
export const MAP_DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The calendar day an open at `at` counts for: the day at the map's site, or the UTC day for a
 * map with no site or a time zone this runtime does not know.
 */
export function mapOpenDay(at: Date, timeZone: string | null): string {
  const local = timeZone === null ? null : localWallClock(at.getTime(), timeZone);
  const day = local?.stamp.slice(0, 10);
  return day !== undefined && MAP_DAY_PATTERN.test(day) ? day : at.toISOString().slice(0, 10);
}
