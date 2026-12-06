import {
  HEARTBEAT_SCHEMA_VERSION,
  HEARTBEAT_SCHEMA_VERSION_V2,
  HeartbeatV1Schema,
  HeartbeatV2Schema,
  type Heartbeat,
  type HeartbeatResponse,
  type HeartbeatResponseV2,
  type HeartbeatV1,
  type HeartbeatV2,
  type PlayerError,
  type PlayerState,
} from '@tinnox/contracts';
import { backoffDelay, jitteredInterval, type BackoffPolicy } from './backoff.ts';
import { AbortedError, PlayerFault, RevokedError, toPlayerError } from './errors.ts';
import { heldRetryMs, retryAfterMsOf, retryDelay } from './retry-after.ts';
import type { Clock, Sleep, StagingRecord, StateStore } from './types.ts';

/** Everything a heartbeat says, gathered at the moment of sending. Nothing is queued. */
export interface HeartbeatSnapshot {
  readonly displayId: string;
  /** Publication stored as complete and verified (the active version in the state store). */
  readonly downloadedPublicationId: string | null;
  /** What the renderer has on screen right now. */
  readonly rendering: { readonly publicationId: string; readonly itemIndex: number } | null;
  readonly playerState: PlayerState;
  readonly staging: Pick<StagingRecord, 'manifest' | 'phase' | 'assetsDone' | 'assetsTotal'> | null;
  readonly errors: readonly PlayerError[];
  readonly version: string;
  readonly storagePersisted: boolean | null;
  readonly online: boolean;
  /** The emergency message drawn now (version 2 only; CMS-14), or null. */
  readonly emergencyId: string | null;
}

/** The heartbeat versions this player speaks: 2 (CMS-14) and, after a server refused 2, 1. */
export type HeartbeatVersion = typeof HEARTBEAT_SCHEMA_VERSION | typeof HEARTBEAT_SCHEMA_VERSION_V2;

/** A reply in the version it was asked in: version 2 carries the emergency message. */
export type HeartbeatReply = HeartbeatResponse | HeartbeatResponseV2;

/**
 * Builds a schema-valid heartbeat in `version`. The player never reports `playing` without
 * something on screen: the state is downgraded to `idle` instead.
 */
export function buildHeartbeat(
  snapshot: HeartbeatSnapshot,
  seq: number,
  sentAt: string,
  version: HeartbeatVersion,
): Heartbeat {
  const body = heartbeatBody(snapshot, seq, sentAt);
  if (version === HEARTBEAT_SCHEMA_VERSION) {
    return HeartbeatV1Schema.parse({
      schemaVersion: HEARTBEAT_SCHEMA_VERSION,
      ...body,
    } satisfies HeartbeatV1);
  }
  return HeartbeatV2Schema.parse({
    schemaVersion: HEARTBEAT_SCHEMA_VERSION_V2,
    ...body,
    emergency: snapshot.emergencyId === null ? null : { id: snapshot.emergencyId },
  } satisfies HeartbeatV2);
}

/** The fields every version shares. */
function heartbeatBody(
  snapshot: HeartbeatSnapshot,
  seq: number,
  sentAt: string,
): Omit<HeartbeatV1, 'schemaVersion'> {
  const rendering = snapshot.rendering;
  const playerState: PlayerState =
    snapshot.playerState === 'playing' && rendering === null ? 'idle' : snapshot.playerState;
  return {
    seq,
    sentAt,
    displayId: snapshot.displayId,
    downloadedPublicationId: snapshot.downloadedPublicationId,
    activePublicationId: rendering?.publicationId ?? null,
    activeItemIndex: rendering?.itemIndex ?? null,
    playerState,
    staging:
      snapshot.staging === null
        ? null
        : {
            publicationId: snapshot.staging.manifest.publicationId,
            phase: snapshot.staging.phase,
            assetsDone: Math.min(snapshot.staging.assetsDone, snapshot.staging.assetsTotal),
            assetsTotal: snapshot.staging.assetsTotal,
          },
    errors: [...snapshot.errors],
    player: {
      version: snapshot.version.slice(0, 40),
      storagePersisted: snapshot.storagePersisted,
      online: snapshot.online,
    },
  };
}

export interface HeartbeatTimings {
  readonly intervalMs: number;
  readonly spread: number;
  /** Shortest time between two reports, however many state changes happen. */
  readonly minGapMs: number;
  readonly backoff: BackoffPolicy;
}

/** After a server refused heartbeat version 2: how long before asking in it again. */
export const V2_RETRY_MS = 60 * 60_000;

export const DEFAULT_HEARTBEAT_TIMINGS: HeartbeatTimings = {
  intervalMs: 15_000,
  spread: 0.1,
  minGapMs: 2_000,
  backoff: { baseMs: 5_000, maxMs: 60_000, factor: 2, jitter: 0.5 },
};

export interface HeartbeatDeps {
  readonly state: Pick<StateStore, 'nextHeartbeatSeq'>;
  /** Null when there is nothing to report (not registered). */
  snapshot(): Promise<HeartbeatSnapshot | null>;
  /**
   * `signal` is the loop's lifetime: cancelling it abandons an in-flight report. Resolves with the
   * reply in the version of `heartbeat`, checked against that version's schema.
   */
  send(heartbeat: Heartbeat, signal?: AbortSignal): Promise<HeartbeatReply>;
  readonly clock: Clock;
  /**
   * A clock the wall clock cannot move: the moment of sending passed to `onResponse`, from which
   * the emergency countdown runs (core/emergency.ts). Defaults to `clock`.
   */
  readonly monotonic?: Clock;
  /** The version to start in; 2 unless a test says otherwise. */
  readonly startVersion?: HeartbeatVersion;
  readonly sleep: Sleep;
  readonly random: () => number;
  readonly signal: AbortSignal;
  onRevoked(): void;
  /**
   * A reply arrived. `sent` says the version asked in and when the report was sent, on the
   * `monotonic` clock.
   */
  onResponse?(
    response: HeartbeatReply,
    sent: { readonly version: HeartbeatVersion; readonly atMs: number },
  ): void;
  /**
   * The server answered a version 2 report with 400: it does not speak version 2. The loop sends
   * version 1 and asks in version 2 again every `V2_RETRY_MS`; emergency messages are off
   * meanwhile. Called for the first refusal of a page only.
   */
  onVersionRefused?(error: PlayerError): void;
  /** Local-only note about a failed report. It is NOT added to the heartbeat error list. */
  onSendFailure?(error: PlayerError): void;
}

export interface HeartbeatStatus {
  readonly lastSeq: number | null;
  readonly lastAcceptedAt: string | null;
  readonly lastFailure: string | null;
  readonly consecutiveFailures: number;
}

/**
 * Sends the current state every interval and soon after a state change.
 * There is no queue: while offline, reports are simply not sent, and the first
 * report after reconnecting carries the state at that moment.
 */
export class HeartbeatLoop {
  readonly #deps: HeartbeatDeps;
  readonly #timings: HeartbeatTimings;
  #version: HeartbeatVersion;
  /** After a refusal of version 2: when to ask in it again, on the monotonic clock. */
  #v2RetryAtMs: number | null = null;
  #v2Refusals = 0;
  #wake: AbortController | null = null;
  #dirty = false;
  #running = false;
  #status: HeartbeatStatus = {
    lastSeq: null,
    lastAcceptedAt: null,
    lastFailure: null,
    consecutiveFailures: 0,
  };

  constructor(deps: HeartbeatDeps, timings: HeartbeatTimings = DEFAULT_HEARTBEAT_TIMINGS) {
    this.#deps = deps;
    this.#timings = timings;
    this.#version = deps.startVersion ?? HEARTBEAT_SCHEMA_VERSION_V2;
  }

  get status(): HeartbeatStatus {
    return this.#status;
  }

  /** The version reports are sent in now. */
  get version(): HeartbeatVersion {
    return this.#version;
  }

  start(): void {
    if (this.#running) return;
    this.#running = true;
    void this.#run().finally(() => {
      this.#running = false;
    });
  }

  /** Something worth reporting changed (state, publication, staging phase, connectivity). */
  notifyChange(): void {
    this.#dirty = true;
    this.#wake?.abort();
  }

  /** Sends one report now. Returns the server's suggested interval, or null on failure. */
  async sendOnce(): Promise<number | null> {
    const snapshot = await this.#deps.snapshot();
    if (snapshot === null) return null;
    const monotonic = this.#deps.monotonic ?? this.#deps.clock;
    let version = this.#version;
    if (
      version === HEARTBEAT_SCHEMA_VERSION &&
      this.#v2RetryAtMs !== null &&
      monotonic.now() >= this.#v2RetryAtMs
    ) {
      version = HEARTBEAT_SCHEMA_VERSION_V2;
    }
    try {
      const next = await this.#sendIn(snapshot, version);
      if (version === HEARTBEAT_SCHEMA_VERSION_V2 && this.#version !== version) {
        console.info('player: the server accepts heartbeat version 2 again');
        this.#version = version;
        this.#v2RetryAtMs = null;
      }
      return next;
    } catch (err) {
      // A server without version 2 refuses it as invalid (stage-c-emergency.md 5.2). Ask again at
      // once in version 1, which it does speak, and in version 2 only once an hour from then on:
      // a server that refuses 2 is asked in it once an hour, never once per beat, and a stray 400
      // (an edge, a proxy) cannot switch messages off for the rest of the page's life.
      if (
        version !== HEARTBEAT_SCHEMA_VERSION_V2 ||
        !(err instanceof PlayerFault) ||
        err.status !== 400
      ) {
        throw err;
      }
      this.#version = HEARTBEAT_SCHEMA_VERSION;
      this.#v2RetryAtMs = monotonic.now() + V2_RETRY_MS;
      this.#v2Refusals += 1;
      if (this.#v2Refusals === 1) {
        this.#deps.onVersionRefused?.(
          toPlayerError(
            new PlayerFault(
              'internal_error',
              'heartbeat: server refused version 2 (HTTP 400); version 1 for now, emergency messages off',
            ),
            { at: new Date(this.#deps.clock.now()).toISOString(), publicationId: null },
          ),
        );
      }
      return await this.#sendIn(snapshot, HEARTBEAT_SCHEMA_VERSION);
    }
  }

  async #sendIn(snapshot: HeartbeatSnapshot, version: HeartbeatVersion): Promise<number> {
    const nowMs = this.#deps.clock.now();
    const seq = await this.#deps.state.nextHeartbeatSeq(nowMs);
    const heartbeat = buildHeartbeat(snapshot, seq, new Date(nowMs).toISOString(), version);
    const atMs = (this.#deps.monotonic ?? this.#deps.clock).now();
    const response = await this.#deps.send(heartbeat, this.#deps.signal);
    this.#status = {
      lastSeq: seq,
      lastAcceptedAt: new Date(this.#deps.clock.now()).toISOString(),
      lastFailure: null,
      consecutiveFailures: 0,
    };
    this.#deps.onResponse?.(response, { version, atMs });
    return response.nextHeartbeatInMs;
  }

  async #run(): Promise<void> {
    const { signal, sleep, random } = this.#deps;
    let interval = this.#timings.intervalMs;
    while (!signal.aborted) {
      this.#dirty = false;
      const startedAt = this.#deps.clock.now();
      let delay: number;
      let held = 0;
      try {
        const suggested = await this.sendOnce();
        if (suggested !== null) interval = suggested;
        delay = jitteredInterval(interval, this.#timings.spread, random);
      } catch (err) {
        if (err instanceof RevokedError) {
          this.#deps.onRevoked();
          return;
        }
        if (err instanceof AbortedError || signal.aborted) return;
        const failures = this.#status.consecutiveFailures + 1;
        const error = toPlayerError(err, {
          at: new Date(this.#deps.clock.now()).toISOString(),
          publicationId: null,
          fallbackCode: 'network_error',
        });
        this.#status = {
          ...this.#status,
          lastFailure: error.message,
          consecutiveFailures: failures,
        };
        this.#deps.onSendFailure?.(error);
        held = heldRetryMs(retryAfterMsOf(err));
        delay = retryDelay(backoffDelay(this.#timings.backoff, failures, random), held);
      }

      // A 429's Retry-After is not cut short by a state change. The rest of the backoff is.
      if (held > 0) {
        try {
          await sleep(held, signal);
        } catch {
          return;
        }
      }
      const rest = delay - held;
      // Wait for the interval, or until a change is flagged; then respect the minimum gap.
      if (!this.#dirty && rest > 0) {
        const wake = new AbortController();
        this.#wake = wake;
        try {
          await sleep(rest, AbortSignal.any([signal, wake.signal]));
        } catch {
          // Woken by a change, or shut down.
        } finally {
          this.#wake = null;
        }
      }
      if (signal.aborted) return;
      const sinceStart = this.#deps.clock.now() - startedAt;
      // A failing connection must not be hammered just because state keeps changing.
      const floor =
        this.#status.consecutiveFailures > 0
          ? Math.min(delay, this.#timings.backoff.baseMs)
          : this.#timings.minGapMs;
      if (sinceStart < floor) {
        try {
          await sleep(floor - sinceStart, signal);
        } catch {
          return;
        }
      }
    }
  }
}
