import {
  PLAY_RECORD_MAX_DURATION_MS,
  PLAY_RECORD_MAX_PLAYS,
  PlayRecordSchema,
  type PlayRecord,
  type PlayRecordClock,
  type PlayRecordEnd,
  type PlayRecordObscured,
} from '@tinnox/contracts';
import type { ItemEnd } from './playback.ts';
import type { Clock } from './types.ts';

/**
 * Play records (CMS-16, docs/portal-v2/stage-c-playback-report.md section 2): what each zone put
 * on a visible page and for how long. A record is one item in one zone for at most 300 seconds.
 * It opens when the item is revealed and closes when the item leaves the screen (the next item
 * is revealed, the stage is cleared, the loop stops), when it has run 300 seconds, or when what is
 * over it (`obscured`) changes; in the last two cases a new record opens for the same item at once.
 *
 * Passes: a pass is counted at the moment the item's own time ends as `completed` (its hold ran
 * out, or its video ended by itself), on the record open at that moment, and never again on a
 * later fragment of the same showing. The item stays on screen after that until the next one is
 * revealed, and a split in that time gives a fragment that ends `completed` with `plays: 0`.
 */

/** What the session tells the recorder about one zone. */
export type ZonePlayEvent =
  /**
   * An item was revealed. `itemIndex` is into the publication's flat `assets` list;
   * `itemDurationMs` is the item's own duration in the manifest, which bounds its passes.
   */
  | {
      readonly type: 'shown';
      readonly publicationId: string;
      readonly itemIndex: number;
      readonly itemDurationMs: number;
    }
  /** The item's own time ended; it stays on screen. */
  | { readonly type: 'ended'; readonly end: ItemEnd }
  /** The stage of the zone was cleared: nothing is on it. */
  | { readonly type: 'cleared' }
  /** The zone's loop stopped (zone removed, session ended, revoked, reset). */
  | { readonly type: 'stopped' };

export interface PlayRecorderDeps {
  /** A clock the wall clock cannot move (`monotonicClock`): every duration is measured on it. */
  readonly monotonic: Clock;
  /** The player's clock for `endedAt`, and which reading it gave (`PlayerClock`, section 3.6). */
  wallTime(): { readonly ms: number; readonly clock: PlayRecordClock };
  /** Calls `run` after `ms`; returns a cancel. */
  readonly setTimer: (run: () => void, ms: number) => () => void;
  /** A record closed. */
  onRecord(record: PlayRecord): void;
}

interface OpenRecord {
  readonly publicationId: string;
  readonly itemIndex: number;
  readonly itemDurationMs: number;
  readonly zone: number;
  readonly obscured: PlayRecordObscured;
  readonly openedAt: number;
  plays: number;
  /** How the item's own time ended, once it has; null while it runs. */
  ended: ItemEnd | null;
  cancelTimer: () => void;
}

/**
 * The most passes the server accepts in a record (section 2.2): its time divided by the item's
 * own duration, plus one. A late timer or a video shorter than its manifest duration could count
 * more; the record then claims this many, so it is stored rather than dropped whole.
 */
export function maxPlays(durationMs: number, itemDurationMs: number): number {
  // Unknown: only the contract's own bound.
  if (!(itemDurationMs > 0)) return PLAY_RECORD_MAX_PLAYS;
  return Math.floor(durationMs / itemDurationMs) + 1;
}

export class PlayRecorder {
  readonly #deps: PlayRecorderDeps;
  readonly #open = new Map<number, OpenRecord>();
  #obscured: PlayRecordObscured = 'none';
  #warned = false;

  constructor(deps: PlayRecorderDeps) {
    this.#deps = deps;
  }

  /** What is over the content now; a record open on a change is split (section 2.3). */
  get obscured(): PlayRecordObscured {
    return this.#obscured;
  }

  /** Records open now, one per zone at most. */
  get openCount(): number {
    return this.#open.size;
  }

  /**
   * Every entry point goes through here: a fault in the recorder (or in the queue behind it) is
   * logged once and swallowed, so it can never reach the play loop, the heartbeat or the
   * emergency message. Playback goes on; at worst a record is missing.
   */
  #guard(run: () => void): void {
    try {
      run();
    } catch (err) {
      if (this.#warned) return;
      this.#warned = true;
      console.error('player: play records failed; playback goes on', err);
    }
  }

  onZoneEvent(zone: number, event: ZonePlayEvent): void {
    this.#guard(() => {
      this.#onZoneEvent(zone, event);
    });
  }

  #onZoneEvent(zone: number, event: ZonePlayEvent): void {
    const open = this.#open.get(zone);
    switch (event.type) {
      case 'shown': {
        // The same item follows itself after a completed pass: the record goes on.
        if (
          open !== undefined &&
          open.ended === 'completed' &&
          open.publicationId === event.publicationId &&
          open.itemIndex === event.itemIndex
        ) {
          open.ended = null;
          return;
        }
        if (open !== undefined) this.#close(open, open.ended ?? 'cut');
        this.#start(zone, event.publicationId, event.itemIndex, event.itemDurationMs, null);
        return;
      }
      case 'ended':
        if (open === undefined) return;
        open.ended = event.end;
        if (event.end === 'completed') open.plays += 1;
        return;
      case 'cleared':
      case 'stopped':
        if (open !== undefined) this.#close(open, open.ended ?? 'cut');
        return;
    }
  }

  /**
   * What is over the content changed: every open record closes as `running` and a new one opens
   * for the same item with the new value. The new fragment keeps whether the item's own time has
   * ended, but not its passes, which were counted on the fragment open when they ended.
   */
  setObscured(obscured: PlayRecordObscured): void {
    this.#guard(() => {
      if (obscured === this.#obscured) return;
      this.#obscured = obscured;
      for (const open of [...this.#open.values()]) this.#split(open, 'running');
    });
  }

  /**
   * The page is going (`pagehide`): every open record closes now, as its item's own time ended
   * or `cut`, so that it can go in the last batch. A new fragment opens for each, so a page that
   * lives on (restored from the back-forward cache) keeps recording.
   */
  closeForUnload(): void {
    this.#guard(() => {
      for (const open of [...this.#open.values()]) this.#split(open, open.ended ?? 'cut');
    });
  }

  #split(open: OpenRecord, end: PlayRecordEnd): void {
    this.#close(open, end);
    this.#start(open.zone, open.publicationId, open.itemIndex, open.itemDurationMs, open.ended);
  }

  #start(
    zone: number,
    publicationId: string,
    itemIndex: number,
    itemDurationMs: number,
    ended: ItemEnd | null,
  ): void {
    const record: OpenRecord = {
      publicationId,
      itemIndex,
      itemDurationMs,
      zone,
      obscured: this.#obscured,
      openedAt: this.#deps.monotonic.now(),
      plays: 0,
      ended,
      cancelTimer: () => undefined,
    };
    record.cancelTimer = this.#deps.setTimer(() => {
      // 300 seconds: the item is still on screen.
      this.#guard(() => {
        if (this.#open.get(zone) === record) this.#split(record, 'running');
      });
    }, PLAY_RECORD_MAX_DURATION_MS);
    this.#open.set(zone, record);
  }

  #close(open: OpenRecord, end: PlayRecordEnd): void {
    open.cancelTimer();
    if (this.#open.get(open.zone) === open) this.#open.delete(open.zone);
    // A timer that fired late (a hidden page) is cut at 300 s; a record of 0 ms is not written,
    // unless a pass ended in it, which then keeps the shortest time the wire allows.
    const elapsed = Math.floor(this.#deps.monotonic.now() - open.openedAt);
    const durationMs = Math.min(
      PLAY_RECORD_MAX_DURATION_MS,
      open.plays > 0 ? Math.max(1, elapsed) : elapsed,
    );
    if (!(durationMs >= 1)) return;
    const plays = Math.min(open.plays, maxPlays(durationMs, open.itemDurationMs));
    const { ms, clock } = this.#deps.wallTime();
    const parsed = PlayRecordSchema.safeParse({
      publicationId: open.publicationId,
      itemIndex: open.itemIndex,
      zone: open.zone,
      endedAt: new Date(ms).toISOString(),
      durationMs,
      plays,
      end,
      obscured: open.obscured,
      clock,
    } satisfies PlayRecord);
    if (!parsed.success) {
      // Cannot happen with a valid manifest; never let one odd record into a batch.
      console.warn('player: a play record was not valid and was not kept');
      return;
    }
    this.#deps.onRecord(parsed.data);
  }
}
