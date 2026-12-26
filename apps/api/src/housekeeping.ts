/**
 * Periodic clean-up, run hourly by main.ts and directly by tests. Every step is a
 * narrow sec.* function or a local-file sweep; none depends on anything a client sends.
 */
import type { Limits } from '@tinnox/contracts';
import {
  heartbeatLogPurge,
  pairingPurge,
  playRecordPurge,
  playTotalPurge,
  poolAsTx,
  sessionPurgeExpired,
  type Database,
} from '@tinnox/db';
import type { ObjectStorage } from '@tinnox/storage';
import type { MediaPipeline } from './media/pipeline.ts';

export interface HousekeepingDeps {
  readonly db: Database;
  readonly storage: ObjectStorage;
  readonly media: MediaPipeline;
  readonly limits: Limits;
}

/**
 * The play record purge (sec.play_record_purge, migration 0021): batches a round, so a round
 * deletes at most 50 500 rows and holds them for one short transaction, and rounds a run, so a
 * run ends. 500 000 batches an hour is far above what arrives (1 440 a day per screen that
 * plays around the clock); a run that stops at the bound says so and the next hour goes on.
 */
const PLAY_PURGE_BATCHES_PER_ROUND = 500;
const PLAY_PURGE_MAX_ROUNDS = 1000;
/**
 * The totals' purge (sec.play_total_purge, migration 0032): rows of each table a round, and the
 * same bound on rounds. 100 screens leave at most about 18 000 rows an hour.
 */
const PLAY_TOTAL_PURGE_ROWS_PER_ROUND = 10_000;
/**
 * How much longer than a record its totals are kept: the length of the longest block. A record's
 * day of UTC started up to a day before it, so without this a day would lose its totals while its
 * last records are still within the retention.
 */
const PLAY_TOTAL_EXTRA_SECONDS = 86_400;

export interface HousekeepingResult {
  readonly sessions: number;
  readonly pairings: number;
  readonly temp: number;
  readonly heartbeats: number;
  readonly jobFiles: number;
}

export async function runHousekeeping(deps: HousekeepingDeps): Promise<HousekeepingResult> {
  const tx = poolAsTx(deps.db);
  const sessions = await sessionPurgeExpired(tx);
  const pairings = await pairingPurge(tx, 24 * 60 * 60);
  const temp = await deps.storage.removeStaleTempFiles(60 * 60 * 1000);
  const heartbeats = await heartbeatLogPurge(tx, deps.limits.heartbeatLogRetentionHours * 3600);
  const jobFiles = await deps.media.sweep();
  return { sessions, pairings, temp, heartbeats, jobFiles };
}

export interface PlayRecordPurgeDeps {
  readonly db: Database;
  readonly limits: Limits;
  /** The size of the purge; the defaults above. For tests. */
  readonly size?: { readonly batchesPerRound: number; readonly maxRounds: number };
}

export interface PlayRecordPurgeRun {
  /** Play batches and their records this run removed. */
  readonly batches: number;
  readonly records: number;
  readonly rounds: number;
  /**
   * Why the run ended, as it saw it:
   * - `short_round`: a round removed fewer batches than it asked for. Nothing that old was left
   *   when that round ran, or another API instance was removing the same batches at that moment
   *   (the two then wait for each other's rows and one of them removes none), so this is not a
   *   claim that nothing old remains. The next hour's run removes what is left.
   * - `round_bound`: every round was full and the run stopped at its bound; old batches remain.
   * - `failed`: a round failed, and `error` is what it threw; the counts are the rounds before it.
   */
  readonly stopped: 'short_round' | 'round_bound' | 'failed';
  readonly error?: unknown;
}

/**
 * Removes play batches older than the retention, with their records, in rounds: each round is
 * one statement on a handle that commits it by itself. Apart from `runHousekeeping`, so that
 * neither keeps the other from running or from reporting what it did (main.ts logs each). Never
 * throws for a failing round: it returns what the rounds before it removed.
 */
export async function purgePlayRecords(deps: PlayRecordPurgeDeps): Promise<PlayRecordPurgeRun> {
  const tx = poolAsTx(deps.db);
  const { batchesPerRound, maxRounds } = deps.size ?? {
    batchesPerRound: PLAY_PURGE_BATCHES_PER_ROUND,
    maxRounds: PLAY_PURGE_MAX_ROUNDS,
  };
  const olderThanSeconds = deps.limits.playRecordRetentionDays * 86_400;
  let batches = 0;
  let records = 0;
  let rounds = 0;
  while (rounds < maxRounds) {
    let removed;
    try {
      removed = await playRecordPurge(tx, olderThanSeconds, batchesPerRound);
    } catch (error) {
      return { batches, records, rounds, stopped: 'failed', error };
    }
    rounds += 1;
    batches += removed.batches;
    records += removed.records;
    if (removed.batches < batchesPerRound)
      return { batches, records, rounds, stopped: 'short_round' };
  }
  return { batches, records, rounds, stopped: 'round_bound' };
}

export interface PlayTotalPurgeDeps {
  readonly db: Database;
  readonly limits: Limits;
  /** The size of the purge; the defaults above. For tests. */
  readonly size?: { readonly rowsPerRound: number; readonly maxRounds: number };
}

export interface PlayTotalPurgeRun {
  /** Rows of play_quarter and of play_day this run removed. */
  readonly quarters: number;
  readonly days: number;
  readonly rounds: number;
  /** As PlayRecordPurgeRun's; a round is short when it removed fewer than it asked of both. */
  readonly stopped: 'short_round' | 'round_bound' | 'failed';
  readonly error?: unknown;
}

/**
 * Removes the totals of blocks older than the retention, in rounds, as `purgePlayRecords` removes
 * the records. By the block's own time, not the receive time: a record that arrived late leaves
 * the summary up to 8 days before it leaves the detail file, and only for days more than the
 * retention ago, which the report does not promise (section 5.7).
 */
export async function purgePlayTotals(deps: PlayTotalPurgeDeps): Promise<PlayTotalPurgeRun> {
  const tx = poolAsTx(deps.db);
  const { rowsPerRound, maxRounds } = deps.size ?? {
    rowsPerRound: PLAY_TOTAL_PURGE_ROWS_PER_ROUND,
    maxRounds: PLAY_PURGE_MAX_ROUNDS,
  };
  const olderThanSeconds = deps.limits.playRecordRetentionDays * 86_400 + PLAY_TOTAL_EXTRA_SECONDS;
  let quarters = 0;
  let days = 0;
  let rounds = 0;
  while (rounds < maxRounds) {
    let removed;
    try {
      removed = await playTotalPurge(tx, olderThanSeconds, rowsPerRound);
    } catch (error) {
      return { quarters, days, rounds, stopped: 'failed', error };
    }
    rounds += 1;
    quarters += removed.quarters;
    days += removed.days;
    if (removed.quarters < rowsPerRound && removed.days < rowsPerRound)
      return { quarters, days, rounds, stopped: 'short_round' };
  }
  return { quarters, days, rounds, stopped: 'round_bound' };
}
