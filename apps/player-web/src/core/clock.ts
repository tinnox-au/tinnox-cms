// The clock that schedules, working hours and the presenter read (acceptance test OFF-06; step 16
// of docs/linux-player-build-plan.md). A device without a clock battery can start after a power
// cut with its clock far in the past (2001, 1970) or simply stale, and with no network to correct
// it. Playing schedules by that clock would show the wrong content, so the player keeps a floor.
//
// Two readings:
// - The floor: the last known good time, carried forward by the monotonic clock. It starts from
//   the stored clock record (ClockRecord.floorMs, or CLOCK_MIN_MS when none is stored), and every
//   accepted server time sets it to that server time. The monotonic clock only counts time that
//   really passed, and an honest server time is a little behind the true time (it is stamped
//   before the answer travels back), so the floor is a time the true time has certainly reached.
//   The device clock never feeds it, so a device clock that is wrong in either direction never
//   reaches the record.
// - The device reading: the device clock plus an offset. Once a server time is accepted this run,
//   the offset is that server time less the device clock, measured again at every accepted
//   answer; before that, it is the stored offset when it is small (at most CLOCK_CARRY_MAX_MS: the
//   device clock was right but for drift), and 0 otherwise, because a large offset came from a
//   device clock that was wrong and may have been corrected since (by NTP), so adding it again
//   would put the clock years ahead.
//
// Which one the clock reads:
// - Before a server time is accepted this run: the later of the two, except that a device reading
//   outside CLOCK_MIN_MS to CLOCK_MAX_MS (a clock at 2001, or a corrupted one at 2150) is never
//   used. So after a restart with a reset clock and no network, the clock reads the stored floor
//   plus the running time, never 2001. A device clock that is right wins over the floor, since it
//   is later.
// - Once a server time is accepted: the device reading, which follows the server at every answer,
//   so the clock neither keeps an error the floor picked up nor drifts with the monotonic clock.
//   The floor is read instead while the device clock has stepped since the last accepted answer
//   (its difference with the monotonic clock moved by more than CLOCK_AGREE_MS: NTP put a 2001
//   clock right), until the next accepted answer. Without that the old offset would be added to
//   the corrected clock, years ahead, for up to a heartbeat. The price, in the browser player
//   only: after a laptop sleeps, the clock lags by the sleep until a server time is accepted
//   again (the monotonic clock stops while it sleeps).
// - Within a run, the clock never steps back by CLOCK_AGREE_MS or less (an answer that trails by
//   the round trip, a device clock set back a little): it holds the last time it gave until the
//   reading passes it. That hold is in memory only and never reaches the record. A larger step
//   back (two agreeing answers that say the clock was ahead) is taken at once.
//
// The floor lags the true time after a restart offline by the time the device was off and the
// time since the record was last written (see below), which nothing on a device without a clock
// battery can know.
//
// Bounds on a server time (one bad or hostile answer must not move the clock):
// - A time that does not parse, or is outside CLOCK_MIN_MS to CLOCK_MAX_MS, is ignored.
// - A server time is accepted only when it agrees with the one before it: both say the same
//   server time less monotonic time to within CLOCK_AGREE_MS. One answer that disagrees is held
//   and waits for a second that agrees with it; meanwhile the clock stays as it was. Monotonic
//   time is compared, not the device clock, so an NTP step between two answers does not break
//   the agreement. Two answers that agree may move the clock forward by any amount (a device off
//   for weeks), or back (a server clock that was wrong and was put right).
// - The limit: agreement is checked against the previous accepted answer only, so a server whose
//   time walks by just under CLOCK_AGREE_MS per answer moves the clock, and the floor it writes,
//   by any amount, without a hold. The server is the trust root (it signs nothing the player
//   could check its time against), so this is accepted rather than bounded. The floor it leaves
//   is a lower bound for the next start offline, and the next accepted server time puts it right.
//
// The record: written by the player (PlayerApp), the store keeps it (StateStore.putClock: the
// state file on the device, IndexedDB in the browser). Written when the first server time of a
// run is accepted, unless the stored record already matches (its offset within CLOCK_AGREE_MS of
// the accepted one, and its floor at most CLOCK_SAVE_INTERVAL_MS behind); when an accepted offset
// moves by more than CLOCK_AGREE_MS from the stored one; otherwise at most every
// CLOCK_SAVE_INTERVAL_MS while the player runs, with or without a network; and, best effort, when
// the page is hidden or unloaded, if the floor moved by more than CLOCK_AGREE_MS since the last
// write (PlayerApp asks with `force`). The heartbeat sequence already writes the device's state
// file about twice an hour (file-state-store.ts); this adds about four small writes an hour, which
// the storage of a device bears. A restart loop (a renderer crash loop under the watchdog, with
// or without a network) writes nothing until a run lasts the interval or the floor moves past the
// stored one by it; the floor a start reads moves only by monotonic time that really passed or by
// an accepted server time, so time cannot run away across restarts.
//
// The known limit against OFF-06 ("the last-known-good time persisted at the last shutdown"): a
// stop the page does not see (a power cut, a frozen renderer the watchdog kills, a reboot whose
// unload write does not land) leaves the record up to CLOCK_SAVE_INTERVAL_MS old, so a restart
// offline lags by that on top of the downtime.
//
// A stored record that does not match ClockRecordSchema (corrupt, out of range, or from another
// build) reads as none, and a store written before this record existed holds none: the player
// then starts as a first start does, from CLOCK_MIN_MS and the device clock. No migration.
//
// shortcut: offset ignores round-trip time; halve RTT if minute edges must be exact.
import {
  CLOCK_MAX_MS,
  CLOCK_MIN_MS,
  ClockRecordSchema,
  type Clock,
  type ClockRecord,
} from './types.ts';

/** The longest the clock record goes unwritten while the player runs. */
export const CLOCK_SAVE_INTERVAL_MS = 15 * 60_000;
/** How closely two server times must agree, and the largest step back the clock holds over. */
export const CLOCK_AGREE_MS = 30_000;
/** The largest stored offset added to the device clock before a server time is accepted. */
export const CLOCK_CARRY_MAX_MS = 5 * 60_000;

/**
 * Which reading the clock gives at this moment: an accepted server time; the floor (the last known
 * good time plus running time), because no server time is accepted yet and the device clock is
 * behind it, out of range or was set aside; or the device clock, because it is later than the
 * floor.
 */
export type ClockSource = 'server' | 'floor' | 'device';

export interface ClockStatus {
  readonly source: ClockSource;
  /** A server time has been accepted this run. */
  readonly trusted: boolean;
  /** The offset the device reading adds: accepted, carried from the record, or null for none. */
  readonly offsetMs: number | null;
  /** The floor at this moment. */
  readonly floorMs: number;
  /** How far the first accepted server time of this run moved the clock; null before it. */
  readonly correctionMs: number | null;
}

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const inRange = (ms: number): boolean => ms >= CLOCK_MIN_MS && ms <= CLOCK_MAX_MS;

export class PlayerClock implements Clock {
  readonly #wall: Clock;
  readonly #mono: Clock;
  #floorMs: number;
  #floorMono: number;
  /** Added to the device clock: the accepted offset, or the carried one before that. */
  #offsetMs: number;
  /** The stored offset, written back unchanged until a server time is accepted. */
  readonly #storedOffsetMs: number | null;
  #trusted = false;
  /** Server time less monotonic time of the last accepted answer. */
  #serverMono = 0;
  /** Device clock less monotonic time at the last accepted answer: a later step is noticed. */
  #wallMono = 0;
  /** Server time less monotonic time of an answer that waits for a second to agree with it. */
  #pending: number | null = null;
  #correctionMs: number | null = null;
  /** The last time now() gave: a small step back is held over (in memory only). */
  #lastMs = Number.NEGATIVE_INFINITY;
  #savedAtMono: number;
  /** What the store holds, as far as this run knows: the record read at start, then each write. */
  #savedFloorMs: number | null;
  #savedOffsetMs: number | null;
  #savedTrusted = false;
  #saving = false;

  /**
   * `stored` is the record the store returned; it is checked again here, and one that does not
   * match its schema counts as none. `wall` is the device clock, `mono` a monotonic one.
   */
  constructor(stored: ClockRecord | null, wall: Clock, mono: Clock) {
    this.#wall = wall;
    this.#mono = mono;
    const record = ClockRecordSchema.safeParse(stored);
    const usable = record.success ? record.data : null;
    this.#floorMono = mono.now();
    this.#savedAtMono = this.#floorMono;
    this.#floorMs = usable?.floorMs ?? CLOCK_MIN_MS;
    this.#storedOffsetMs = usable?.offsetMs ?? null;
    this.#savedFloorMs = usable?.floorMs ?? null;
    this.#savedOffsetMs = usable?.offsetMs ?? null;
    const carried = usable?.offsetMs ?? 0;
    this.#offsetMs = Math.abs(carried) <= CLOCK_CARRY_MAX_MS ? carried : 0;
  }

  #floorAt(mono: number): number {
    return this.#floorMs + Math.max(0, mono - this.#floorMono);
  }

  #read(): { readonly value: number; readonly source: ClockSource } {
    const mono = this.#mono.now();
    const wall = this.#wall.now();
    const floor = this.#floorAt(mono);
    const device = wall + this.#offsetMs;
    if (this.#trusted) {
      const stepped = Math.abs(wall - mono - this.#wallMono) > CLOCK_AGREE_MS;
      return { value: stepped ? floor : device, source: 'server' };
    }
    return inRange(device) && device > floor
      ? { value: device, source: 'device' }
      : { value: floor, source: 'floor' };
  }

  /** Milliseconds since the epoch, by the best estimate the player has. */
  now(): number {
    const { value } = this.#read();
    if (value < this.#lastMs && this.#lastMs - value <= CLOCK_AGREE_MS) return this.#lastMs;
    this.#lastMs = value;
    return value;
  }

  /**
   * A server time from a heartbeat answer. Returns true when it was accepted (it agrees with the
   * answer before it), false when it was ignored or is held for the next answer.
   */
  observe(serverTime: string): boolean {
    const serverMs = Date.parse(serverTime);
    if (!Number.isFinite(serverMs) || !inRange(serverMs)) {
      this.#pending = null;
      return false;
    }
    const mono = this.#mono.now();
    const wall = this.#wall.now();
    const serverMono = serverMs - mono;
    const agrees = (other: number | null): boolean =>
      other !== null && Math.abs(serverMono - other) <= CLOCK_AGREE_MS;
    if (!agrees(this.#trusted ? this.#serverMono : null) && !agrees(this.#pending)) {
      this.#pending = serverMono;
      return false;
    }
    const before = this.#read().value;
    this.#pending = null;
    this.#floorMs = serverMs;
    this.#floorMono = mono;
    this.#offsetMs = serverMs - wall;
    this.#serverMono = serverMono;
    this.#wallMono = wall - mono;
    if (!this.#trusted) {
      this.#trusted = true;
      this.#correctionMs = this.#read().value - before;
    }
    return true;
  }

  get status(): ClockStatus {
    const { source } = this.#read();
    return {
      source,
      trusted: this.#trusted,
      offsetMs: this.#trusted ? this.#offsetMs : this.#storedOffsetMs,
      floorMs: this.#floorAt(this.#mono.now()),
      correctionMs: this.#correctionMs,
    };
  }

  /**
   * The record to write now, or null when no write is due (the rules are at the top). `force` is
   * the page being hidden or unloaded: it writes when the floor moved by more than CLOCK_AGREE_MS
   * since the last write.
   */
  due(force = false): ClockRecord | null {
    const mono = this.#mono.now();
    const floorMs = clamp(Math.floor(this.#floorAt(mono)), CLOCK_MIN_MS, CLOCK_MAX_MS);
    const offset = this.#trusted ? this.#offsetMs : (this.#storedOffsetMs ?? 0);
    const sinceSaved = this.#savedFloorMs === null ? null : floorMs - this.#savedFloorMs;
    const offsetMoved =
      this.#savedOffsetMs === null || Math.abs(offset - this.#savedOffsetMs) > CLOCK_AGREE_MS;
    const matches =
      !offsetMoved &&
      sinceSaved !== null &&
      sinceSaved >= -CLOCK_AGREE_MS &&
      sinceSaved <= CLOCK_SAVE_INTERVAL_MS;
    const first = this.#trusted && !this.#savedTrusted && !matches;
    const moved = this.#trusted && offsetMoved;
    const flush = force && (sinceSaved === null || Math.abs(sinceSaved) > CLOCK_AGREE_MS);
    const stale = mono - this.#savedAtMono >= CLOCK_SAVE_INTERVAL_MS;
    if (!first && !moved && !flush && !stale) return null;
    return { floorMs, offsetMs: clamp(Math.round(offset), -CLOCK_MAX_MS, CLOCK_MAX_MS) };
  }

  /**
   * Writes the record through `put` when one is due (`force` as for due()). A failed write is
   * tried again at the next call that finds one due; two calls never write at the same time.
   * Returns true when it wrote.
   */
  async save(put: (record: ClockRecord) => Promise<void>, force = false): Promise<boolean> {
    if (this.#saving) return false;
    const record = this.due(force);
    if (record === null) return false;
    const trusted = this.#trusted;
    const mono = this.#mono.now();
    this.#saving = true;
    try {
      await put(record);
    } catch {
      return false;
    } finally {
      this.#saving = false;
    }
    this.#savedAtMono = mono;
    this.#savedFloorMs = record.floorMs;
    this.#savedOffsetMs = record.offsetMs;
    if (trusted) this.#savedTrusted = true;
    return true;
  }
}
