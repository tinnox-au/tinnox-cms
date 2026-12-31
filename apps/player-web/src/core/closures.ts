// What is closed on the maps of this screen (CMS-168; docs/player-protocol-v1.md section 14):
// asked for once a minute while the screen has a map, kept in memory only, and told to each map
// that is drawn. On the device the supervisor remembers the last answer for a page that starts
// again with no connection. A screen that cannot be sure says so; it never says that a way is
// open because it could not ask.
import type { PlayerClosuresResponse, WayfindingPathsNotice } from '@tinnox/contracts';
import type { WayfindingHeardClosures } from '@tinnox/domain';
import type { KeptClosures } from '@tinnox/player-state/closures-route';
import { backoffDelay, jitteredInterval } from './backoff.ts';
import { RevokedError } from './errors.ts';
import type { KioskClock } from './kiosk.ts';
import { heldRetryMs, retryAfterMsOf } from './retry-after.ts';
import type { Sleep } from './types.ts';

const INTERVAL_MS = 60_000;
const SPREAD = 0.2;
/** After a question that failed. The spread is added as it is to the minute. */
const BACKOFF = { baseMs: 5_000, maxMs: INTERVAL_MS, factor: 2, jitter: 0 };
/** Shortest time between two questions, however often the loop is woken: 12 a minute of 20. */
const MIN_GAP_MS = 5_000;
/** An answer older than this may no longer be true. */
const FRESH_MS = 120_000;
const CHECK_MS = 1_000;
/** A read of the memory that failed is made again after this time, and this often. */
const READ_AGAIN_MS = 5_000;
const READS_AGAIN = 4;

type Closed = Pick<PlayerClosuresResponse['maps'][number], 'paths' | 'connectors'>;
const NOTHING: Closed = { paths: [], connectors: [] };

export type HearClosures = (
  closed: WayfindingHeardClosures,
  notice: WayfindingPathsNotice | null,
) => void;

/** What remembers the server's last answer for this pairing while the page starts again. */
export interface ClosuresMemory {
  /** The answer, and how long ago it was asked for; null when there is none. Rejects on a failure. */
  read(): Promise<KeptClosures | null>;
  /**
   * Puts an answer in place of the one before it, never in place of a later one. `ageMs` says how
   * long ago it was asked for, when it is sent. Settles within seconds, whatever happens.
   */
  keep(maps: KeptClosures['maps'], ageMs: () => number, signal: AbortSignal): Promise<void>;
}

export interface MapClosuresDeps {
  readonly ask: (signal: AbortSignal) => Promise<PlayerClosuresResponse>;
  /** The `assetId` of each map in the content that plays and in the content on its way. */
  readonly maps: () => Promise<readonly string[]>;
  readonly online: () => boolean;
  readonly clock: KioskClock;
  readonly sleep: Sleep;
  readonly random: () => number;
  /** Null in a browser, which has none. */
  readonly memory: ClosuresMemory | null;
  /** The registration's life: after it nothing is asked, and no answer is taken. */
  readonly signal: AbortSignal;
  readonly onRevoked: () => void;
}

export class MapClosures {
  readonly #deps: MapClosuresDeps;
  /** The last answer that held each map, with when its question was asked. */
  readonly #known = new Map<
    string,
    { readonly closed: Closed; readonly kept: boolean; readonly atMs: number }
  >();
  readonly #drawn = new Set<{ readonly assetId: string }>();
  /** The maps the server has said something of since the start, whatever became of that. */
  readonly #answered = new Set<string>();
  /** The calls to the memory, one after the other. No question waits for them. */
  #remembering: Promise<void> = Promise.resolve();
  #wake: AbortController | null = null;
  #woken = false;

  constructor(deps: MapClosuresDeps) {
    this.#deps = deps;
  }

  start(): void {
    this.#remembering = this.#recall();
    void this.#run();
  }

  /**
   * Takes what is remembered, for maps the server has not answered for since the start. Never as
   * `kept`, however young it is: only the server can say that the screen knows what is closed.
   */
  async #recall(again = READS_AGAIN): Promise<void> {
    const { memory, clock, sleep, signal } = this.#deps;
    let remembered: KeptClosures | null | undefined;
    try {
      remembered = await memory?.read();
    } catch {
      // The supervisor may be busy with a slow write. No other call waits for the next try.
      const next = () => {
        if (again > 0 && this.#answered.size === 0)
          this.#remembering = this.#remembering.then(() => this.#recall(again - 1));
      };
      void sleep(READ_AGAIN_MS, signal).then(next, () => undefined);
    }
    if (!remembered || signal.aborted) return;
    const atMs = clock.now() - remembered.ageMs;
    for (const { assetId, paths, connectors } of remembered.maps) {
      if (!this.#answered.has(assetId))
        this.#known.set(assetId, { closed: { paths, connectors }, kept: false, atMs });
    }
  }

  /** Leaves an answer in the memory, after the calls before it: only what the server said. */
  #remember(maps: KeptClosures['maps'], askedAtMs: number): void {
    const { memory, clock, signal } = this.#deps;
    this.#remembering = this.#remembering
      .then(() => memory?.keep(maps, () => clock.now() - askedAtMs, signal))
      .catch(() => undefined);
  }

  /** The network came back, the page shows again, or there is other content: asks now. */
  wake(): void {
    this.#woken = true;
    this.#wake?.abort();
  }

  /**
   * Tells `hear` what is closed on this version of a map: at once, and then whenever it or what
   * the screen can say of it changes, at most once a second, until the returned stop is called.
   */
  watch(assetId: string, hear: HearClosures): () => void {
    let last = this.#now(assetId);
    hear(last.closed, last.notice);
    const drawn = { assetId };
    this.#drawn.add(drawn);
    const stop = this.#deps.clock.every(CHECK_MS, () => {
      const next = this.#now(assetId);
      if (next.closed === last.closed && next.notice === last.notice) return;
      last = next;
      hear(next.closed, next.notice);
    });
    return () => {
      stop();
      this.#drawn.delete(drawn);
    };
  }

  #now(assetId: string): { closed: Closed; notice: WayfindingPathsNotice | null } {
    const known = this.#known.get(assetId);
    if (known === undefined) return { closed: NOTHING, notice: 'may_not_know' };
    const { closed, kept, atMs } = known;
    if (!kept || !this.#deps.online() || this.#deps.clock.now() - atMs > FRESH_MS)
      return { closed, notice: 'may_not_know' };
    const isOpen = closed.paths.length === 0 && closed.connectors.length === 0;
    return { closed, notice: isOpen ? null : 'some_closed' };
  }

  /** Content that is being changed can leave a map drawn that the new content does not hold. */
  async #wanted(): Promise<Set<string>> {
    const maps = await this.#deps.maps().catch((err: unknown) => {
      // The store cannot be read. What is drawn is known without it, and nothing is forgotten.
      if (this.#drawn.size === 0) throw err;
      return [...this.#known.keys()];
    });
    const wanted = new Set(maps);
    for (const { assetId } of this.#drawn) wanted.add(assetId);
    return wanted;
  }

  async #run(): Promise<void> {
    const { ask, clock, random, signal, onRevoked } = this.#deps;
    let failures = 0;
    let askedAtMs = -Infinity;
    while (!signal.aborted) {
      if (this.#woken) failures = 0;
      this.#woken = false;
      let held = 0;
      try {
        const wanted = await this.#wanted();
        if (wanted.size === 0) failures = 0;
        else {
          askedAtMs = clock.now();
          const { maps } = await ask(signal);
          if (signal.aborted) return;
          const answered = new Set(maps.map(({ assetId }) => assetId));
          for (const assetId of this.#known.keys()) {
            // Woken meanwhile: other content came, and this map may be in it.
            if (!answered.has(assetId) && !wanted.has(assetId) && !this.#woken)
              this.#known.delete(assetId);
          }
          for (const { assetId, kept, paths, connectors } of maps) {
            this.#known.set(assetId, { closed: { paths, connectors }, kept, atMs: askedAtMs });
            this.#answered.add(assetId);
          }
          failures = [...wanted].every((assetId) => answered.has(assetId)) ? 0 : failures + 1;
          this.#remember(maps, askedAtMs);
        }
      } catch (err) {
        if (signal.aborted) return;
        if (err instanceof RevokedError) {
          onRevoked();
          return;
        }
        failures += 1;
        held = heldRetryMs(retryAfterMsOf(err));
      }
      const pause = failures === 0 ? INTERVAL_MS : backoffDelay(BACKOFF, failures, random);
      await this.#pause(
        jitteredInterval(pause, SPREAD, random),
        Math.max(held, askedAtMs + MIN_GAP_MS - clock.now()),
      );
    }
  }

  /** Waits `ms`, or less when the loop is woken, but never less than `leastMs`. */
  async #pause(ms: number, leastMs: number): Promise<void> {
    const { sleep, signal } = this.#deps;
    const least = Math.max(0, leastMs);
    try {
      if (least > 0) await sleep(least, signal);
      if (this.#woken || ms <= least) return;
      this.#wake = new AbortController();
      await sleep(ms - least, AbortSignal.any([signal, this.#wake.signal]));
    } catch {
      // Woken, or the registration has ended: the loop looks which.
    }
  }
}
