/**
 * How often each public map link is opened a day (decision W8, b; docs/wayfinding-plan.md
 * sections 6.1 and 6.3): the counts the public route keeps in memory, and the job that writes
 * them to `wayfinding_link_day` once a minute.
 *
 * What is kept is a number per link and day, and nothing about who opened it: no address, no
 * identifier, no time within the day. It is telemetry (D3): no audit row.
 *
 * Which day. The day of an open is the calendar day at the map's site at the moment of the
 * open, by the API's clock, or the UTC day for a map with no site (or a site whose time zone
 * this runtime does not know). The route works it out when it answers (routes/map.ts), so an
 * open a second before midnight counts for the day it happened on, whenever the job runs.
 *
 * What an open is. One answered `POST /map/v1/open`. It is counted when it is answered; a link
 * revoked, a map deleted or an organisation switched off after that changes nothing: the open
 * happened, and its count is still written. Links are never deleted, so the row the count
 * points at exists.
 *
 * When the process stops. A graceful stop (SIGTERM, main.ts) runs the job one last time before
 * the database is closed, so nothing is lost. A crash, a kill or a stop that runs out of its
 * shutdown budget loses the counts not yet written: at most the last minute's, and those of an
 * organisation whose write was failing. They are not kept anywhere else on purpose: a count is
 * not worth a durable queue, and a day's number that is a few opens short still shows a code
 * that stopped being scanned (threat T26). Each API process counts its own opens and adds them
 * to the same row, so several processes need no coordination.
 *
 * When a write fails. A transaction that rolled back puts its counts back for the next run;
 * after `MAX_WRITE_ATTEMPTS` failures in a row they are dropped, so a write that can never
 * succeed does not grow in memory for ever. A COMMIT that was sent and not confirmed drops its
 * counts at once: adding them again could count an open twice, and too few is the safer error.
 *
 * Only this file writes the table, through changeAsJob (JOB_CHANGE_FILES in eslint.config.js),
 * for an organisation the link's own lookup named when the open was answered.
 */
import { localWallClock } from '@tinnox/contracts';
import { settle, unaudited, type Database, type OrgId } from '@tinnox/db';
import { changeAsJob } from './jobs.ts';

/** One answered open: the organisation and link the lookup named, and the day it counts for. */
export interface MapOpen {
  readonly orgId: OrgId;
  readonly linkId: string;
  /** `YYYY-MM-DD`, the calendar day at the map's site (see the header). */
  readonly day: string;
}

interface Counted extends MapOpen {
  opens: number;
  /** Writes of this count that rolled back. */
  attempts: number;
}

/** The most link-days kept at once: far above the links any deployment has open in a minute. */
const DEFAULT_MAX_KEYS = 20_000;
/** A count is dropped after this many writes that rolled back. */
const MAX_WRITE_ATTEMPTS = 3;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The calendar day an open at `at` counts for (see the header): the day at the map's site,
 * or the UTC day for a map with no site or a time zone this runtime does not know.
 */
export function mapOpenDay(at: Date, timeZone: string | null): string {
  const local = timeZone === null ? null : localWallClock(at.getTime(), timeZone);
  const day = local?.stamp.slice(0, 10);
  return day !== undefined && DAY.test(day) ? day : at.toISOString().slice(0, 10);
}

/**
 * The opens answered and not yet written, summed per organisation, link and day. In memory and
 * per process, like the rate limits. Bounded: past `maxKeys` link-days a new one is not counted
 * (`uncounted` says how many opens that was); a link-day already held keeps counting.
 */
export class MapOpenCounts {
  readonly #maxKeys: number;
  readonly #counts = new Map<string, Counted>();
  #uncounted = 0;

  constructor(options: { readonly maxKeys?: number } = {}) {
    this.#maxKeys = Math.max(1, Math.floor(options.maxKeys ?? DEFAULT_MAX_KEYS));
  }

  #add(open: MapOpen, opens: number, attempts: number): void {
    const key = `${open.orgId}\n${open.linkId}\n${open.day}`;
    const held = this.#counts.get(key);
    if (held !== undefined) {
      held.opens += opens;
      held.attempts = Math.max(held.attempts, attempts);
      return;
    }
    if (this.#counts.size >= this.#maxKeys) {
      this.#uncounted += opens;
      return;
    }
    this.#counts.set(key, { ...open, opens, attempts });
  }

  /** Counts one answered open. A day that is not a calendar day is a bug in the caller. */
  record(open: MapOpen): void {
    if (!DAY.test(open.day)) throw new Error('a map open is counted for a day as YYYY-MM-DD');
    this.#add(open, 1, 0);
  }

  /** Link-days held now. */
  get size(): number {
    return this.#counts.size;
  }

  /** Everything counted so far, by organisation; the counter is empty afterwards. */
  take(): { readonly batches: readonly MapOpenBatch[]; readonly uncounted: number } {
    const byOrg = new Map<OrgId, Counted[]>();
    for (const counted of this.#counts.values()) {
      const rows = byOrg.get(counted.orgId);
      if (rows === undefined) byOrg.set(counted.orgId, [counted]);
      else rows.push(counted);
    }
    this.#counts.clear();
    const uncounted = this.#uncounted;
    this.#uncounted = 0;
    return {
      batches: [...byOrg].map(([orgId, rows]) => ({ orgId, rows })),
      uncounted,
    };
  }

  /**
   * Puts back a batch whose write rolled back, for the next run. Returns the opens dropped
   * instead: those that have now failed `MAX_WRITE_ATTEMPTS` times.
   */
  restore(batch: MapOpenBatch): number {
    let dropped = 0;
    for (const row of batch.rows) {
      const attempts = row.attempts + 1;
      if (attempts >= MAX_WRITE_ATTEMPTS) dropped += row.opens;
      else this.#add(row, row.opens, attempts);
    }
    return dropped;
  }
}

/** The counts of one organisation, as `take` hands them to the job. */
export interface MapOpenBatch {
  readonly orgId: OrgId;
  readonly rows: readonly Counted[];
}

export interface MapCountsRun {
  /** Organisations written, and the opens and link-days in them. */
  readonly organisations: number;
  readonly linkDays: number;
  readonly opens: number;
  /** Organisations whose write rolled back; their counts wait for the next run. */
  readonly failed: number;
  /** Opens given up: uncounted at the bound, failed too often, or a COMMIT not confirmed. */
  readonly lost: number;
}

/**
 * Writes what the route counted, one transaction per organisation: each link-day's opens are
 * added to its row, which is made when the day has none (ON CONFLICT on the primary key, so a
 * second count of a day is added to the first and no run is refused). Never throws for a
 * failing organisation: the others are still written, and `failed` and `lost` say what was not.
 * `onError` gets each failure for the log; a count, never a link.
 */
export async function writeMapOpenCounts(deps: {
  readonly db: Database;
  readonly counts: MapOpenCounts;
  readonly onError?: (error: unknown) => void;
}): Promise<MapCountsRun> {
  const { batches, uncounted } = deps.counts.take();
  let organisations = 0;
  let linkDays = 0;
  let opens = 0;
  let failed = 0;
  let lost = uncounted;
  for (const batch of batches) {
    const total = batch.rows.reduce((sum, row) => sum + row.opens, 0);
    const ended = await settle(
      changeAsJob(deps.db, 'wayfinding_counts', batch.orgId, async (tx) => {
        await tx.query(
          `INSERT INTO wayfinding_link_day (org_id, link_id, day, opens)
           SELECT app_org_id(), counted.link_id, counted.day, counted.opens
           FROM unnest($1::uuid[], $2::date[], $3::integer[]) AS counted (link_id, day, opens)
           ON CONFLICT (org_id, link_id, day)
           DO UPDATE SET opens = wayfinding_link_day.opens + EXCLUDED.opens`,
          [
            batch.rows.map((row) => row.linkId),
            batch.rows.map((row) => row.day),
            batch.rows.map((row) => row.opens),
          ],
        );
        return { value: undefined, audit: unaudited('telemetry') };
      }),
    );
    switch (ended.end) {
      case 'committed':
        organisations += 1;
        linkDays += batch.rows.length;
        opens += total;
        break;
      case 'rolled_back':
        failed += 1;
        lost += deps.counts.restore(batch);
        deps.onError?.(ended.error);
        break;
      case 'unknown':
        // Written or not, nobody knows: counting it again could count an open twice.
        failed += 1;
        lost += total;
        deps.onError?.(ended.unconfirmed);
        break;
    }
  }
  return { organisations, linkDays, opens, failed, lost };
}
