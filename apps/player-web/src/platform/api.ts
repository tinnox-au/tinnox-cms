import {
  HEARTBEAT_SCHEMA_VERSION_V2,
  HEARTBEAT_SCHEMA_VERSION_V4,
  HeartbeatResponseSchema,
  HeartbeatResponseV2Schema,
  HeartbeatResponseV4Schema,
  manifestEtag,
  MediaUrlsRequestSchema,
  MediaUrlsResponseSchema,
  PairingCreateResponseSchema,
  PairingPollResponseSchema,
  PlayBatchResponseSchema,
  PLAYER_PREFIX,
  PlayerClosuresResponseSchema,
  ROUTES,
  type Heartbeat,
  type MediaUrlsResponse,
  type PairingCreateResponse,
  type PairingPollResponse,
  type PlayBatch,
  type PlayBatchResponse,
  type PlayerClosuresResponse,
} from '@tinnox/contracts';
import { z } from 'zod';
import { AbortedError, PlayerFault, RevokedError } from '../core/errors.ts';
import type { HeartbeatReply } from '../core/heartbeat.ts';
import { parseRetryAfter, RetryAfterGate } from '../core/retry-after.ts';
import { monotonicClock, sleep as timerSleep, systemClock } from '../core/timing.ts';
import type { Clock, DeviceApi, ManifestFetchResult, MediaResponse, Sleep } from '../core/types.ts';

/**
 * Deadline for one JSON call, from sending the request through reading or discarding
 * the body. Headers arriving does not end it: a stalled body must still fail the call.
 */
export const JSON_TIMEOUT_MS = 15_000;
/** The deadline for what is closed: docs/player-protocol-v1.md section 14. */
export const CLOSURES_TIMEOUT_MS = 10_000;
/** A media transfer is abandoned when no bytes arrive for this long. */
export const MEDIA_STALL_TIMEOUT_MS = 30_000;
/** Largest JSON body the player will read from the API. */
const MAX_JSON_BYTES = 2 * 1024 * 1024;

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * The routes the player calls, each the key of its own Retry-After hold (RetryAfterGate): the
 * method and the path pattern, so every pairing poll and every media file shares one hold.
 */
export const PLAYER_ROUTE = {
  pairing: `POST ${ROUTES.playerPairing}`,
  pairingPoll: `GET ${ROUTES.playerPairingPollPattern}`,
  manifest: `GET ${ROUTES.playerManifest}`,
  mediaUrls: `POST ${ROUTES.playerMediaUrls}`,
  media: `GET ${ROUTES.playerMediaPattern}`,
  heartbeat: `POST ${ROUTES.playerHeartbeat}`,
  plays: `POST ${ROUTES.playerPlays}`,
  closures: `GET ${ROUTES.playerClosures}`,
  registration: `DELETE ${PLAYER_PREFIX}/registration`,
} as const;
type PlayerRoute = (typeof PLAYER_ROUTE)[keyof typeof PLAYER_ROUTE];

export interface PlayerHttpApiOptions {
  /** The wall clock an HTTP-date Retry-After is read against; the system clock by default. */
  readonly clock?: Clock;
  /**
   * The clock a Retry-After hold is measured on, which only moves forward, so a change of the
   * wall clock cannot stretch or cut a hold (SEC-3); performance.now() by default.
   */
  readonly elapsed?: Clock;
  /** How a request waits out a hold; a timer by default. */
  readonly sleep?: Sleep;
}

const BASE_INIT: RequestInit = {
  mode: 'cors',
  // The player has no cookies for the API and must never send any.
  credentials: 'omit',
  // API responses must not be kept by the HTTP cache (and the service worker never sees them).
  cache: 'no-store',
  // A redirect could carry the bearer credential to another place: refuse.
  redirect: 'error',
  referrerPolicy: 'no-referrer',
};

const ManifestEnvelopeSchema = z.object({ manifest: z.unknown() });

export type PairingPollResult = PairingPollResponse | { status: 'gone' };

function bearer(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}

async function readJson(response: Response, what: string): Promise<unknown> {
  const declared = Number(response.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > MAX_JSON_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    throw new PlayerFault('internal_error', `${what}: response too large`);
  }
  let text: string;
  try {
    text = await response.text();
  } catch (err) {
    throw new PlayerFault('network_error', `${what}: response body could not be read`, {
      cause: err,
    });
  }
  if (text.length > MAX_JSON_BYTES)
    throw new PlayerFault('internal_error', `${what}: response too large`);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new PlayerFault('internal_error', `${what}: response is not JSON`);
  }
}

async function discard(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined);
}

function callerAborted(signal: AbortSignal | null): boolean {
  return signal?.aborted === true;
}

/**
 * HTTP client for the player protocol (prototype-m0.md D9, D13). Holds no credential itself. It
 * is the only player code that calls `fetch` (SCR-01, FCX-01; lint, eslint.config.js
 * TRANSPORT_FILES): every call has its deadline here, and every call passes the Retry-After gate,
 * so no request to a route starts before the server's last `Retry-After` for it (FCX-06).
 */
export class PlayerHttpApi {
  readonly #base: string;
  readonly #fetch: FetchLike;
  readonly #clock: Clock;
  readonly #gate: RetryAfterGate;

  constructor(
    apiOrigin: string,
    fetchImpl: FetchLike = (input, init) => fetch(input, init),
    options: PlayerHttpApiOptions = {},
  ) {
    this.#base = apiOrigin.replace(/\/+$/, '');
    this.#fetch = fetchImpl;
    this.#clock = options.clock ?? systemClock;
    this.#gate = new RetryAfterGate(
      this.#clock,
      options.sleep ?? timerSleep,
      options.elapsed ?? monotonicClock,
    );
  }

  get origin(): string {
    return new URL(this.#base).origin;
  }

  /**
   * One JSON call. It waits out the route's Retry-After hold first, and the deadline starts
   * when the request does. `consume` reads or discards the body while the deadline is still
   * armed, and the timer is cleared on every path out. A caller signal aborts the
   * same operation, including the wait and a body read that has already started.
   */
  async #request<T>(
    what: string,
    route: PlayerRoute,
    path: string,
    init: RequestInit,
    consume: (response: Response) => Promise<T>,
    timeoutMs: number = JSON_TIMEOUT_MS,
  ): Promise<T> {
    const outer = init.signal ?? null;
    if (callerAborted(outer)) throw new AbortedError();
    await this.#gate.pass(route, outer ?? undefined);

    const timed = new AbortController();
    const signal = outer === null ? timed.signal : AbortSignal.any([outer, timed.signal]);
    let response: Response | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const work = (async (): Promise<T> => {
      response = await this.#fetch(`${this.#base}${path}`, { ...BASE_INIT, ...init, signal });
      this.#gate.note(route, response.headers.get('retry-after'));
      return await consume(response);
    })();

    let onOuterAbort: (() => void) | undefined;
    const cancelled =
      outer === null
        ? null
        : new Promise<never>((_, reject) => {
            onOuterAbort = (): void => {
              reject(new AbortedError());
            };
            outer.addEventListener('abort', onOuterAbort);
          });

    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timed.abort();
        const body = response?.body;
        if (body !== undefined && body !== null) void body.cancel().catch(() => undefined);
        reject(new PlayerFault('network_error', `${what}: no answer within ${timeoutMs} ms`));
      }, timeoutMs);
    });

    // A loser of the race can reject after the winner has settled. Observe it.
    void work.catch(() => undefined);
    void deadline.catch(() => undefined);
    if (cancelled !== null) void cancelled.catch(() => undefined);

    try {
      const contenders: Promise<T>[] = [work, deadline];
      if (cancelled !== null) contenders.push(cancelled);
      return await Promise.race(contenders);
    } catch (err) {
      if (callerAborted(outer) || err instanceof AbortedError) throw new AbortedError();
      if (err instanceof PlayerFault || err instanceof RevokedError) throw err;
      throw new PlayerFault(
        'network_error',
        timed.signal.aborted
          ? `${what}: no answer within ${timeoutMs} ms`
          : `${what}: server unreachable`,
        { cause: err },
      );
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      if (outer !== null && onOuterAbort !== undefined)
        outer.removeEventListener('abort', onOuterAbort);
    }
  }

  async #fail(what: string, response: Response): Promise<never> {
    const retryAfterMs =
      response.status === 429
        ? parseRetryAfter(response.headers.get('retry-after'), this.#clock.now())
        : null;
    await discard(response);
    throw new PlayerFault('network_error', `${what}: HTTP ${response.status}`, {
      status: response.status,
      retryAfterMs,
    });
  }

  /** `POST /player/pairing`. No credential, no body. */
  async createPairing(signal?: AbortSignal): Promise<PairingCreateResponse> {
    const what = 'pairing request';
    return this.#request(
      what,
      PLAYER_ROUTE.pairing,
      ROUTES.playerPairing,
      { method: 'POST', ...(signal ? { signal } : {}) },
      async (response) => {
        if (response.status !== 200 && response.status !== 201) return this.#fail(what, response);
        const parsed = PairingCreateResponseSchema.safeParse(await readJson(response, what));
        if (!parsed.success)
          throw new PlayerFault('internal_error', `${what}: unexpected response shape`);
        return parsed.data;
      },
    );
  }

  /** `GET /player/pairing/:id` with the polling token. `gone` means the session cannot be used any more. */
  async pollPairing(
    pairingId: string,
    pollingToken: string,
    signal?: AbortSignal,
  ): Promise<PairingPollResult> {
    const what = 'pairing poll';
    return this.#request(
      what,
      PLAYER_ROUTE.pairingPoll,
      ROUTES.playerPairingPoll(pairingId),
      {
        method: 'GET',
        headers: bearer(pollingToken),
        ...(signal ? { signal } : {}),
      },
      async (response) => {
        if (response.status === 404 || response.status === 401 || response.status === 410) {
          await discard(response);
          return { status: 'gone' };
        }
        if (response.status !== 200) return this.#fail(what, response);
        const parsed = PairingPollResponseSchema.safeParse(await readJson(response, what));
        if (!parsed.success)
          throw new PlayerFault('internal_error', `${what}: unexpected response shape`);
        return parsed.data;
      },
    );
  }

  /** Player calls bound to one device credential. */
  forDevice(deviceToken: string): DeviceApi & {
    /** Answers in the version of `body`: a version 2 reply carries the emergency message. */
    heartbeat(body: Heartbeat, signal?: AbortSignal): Promise<HeartbeatReply>;
    /**
     * `DELETE /player/registration`: the player gives up its own credential (local reset).
     * Best effort; resolves false when the server could not be told.
     */
    releaseRegistration(timeoutMs: number): Promise<boolean>;
    /**
     * `POST /player/plays` (CMS-16): one batch of play records. `keepalive` lets the browser
     * finish the request after the page has gone (the last batch on `pagehide`).
     */
    plays(batch: PlayBatch, signal?: AbortSignal, keepalive?: boolean): Promise<PlayBatchResponse>;
    /** `GET /player/closures` (CMS-168): what is closed now on the maps this screen was given. */
    closures(signal?: AbortSignal): Promise<PlayerClosuresResponse>;
  } {
    const auth = bearer(deviceToken);
    const origin = this.origin;

    const guard = async (what: string, response: Response): Promise<Response> => {
      if (response.status === 401) {
        await discard(response);
        throw new RevokedError();
      }
      if (response.status === 304 || response.status === 204) return response;
      if (response.status !== 200) return this.#fail(what, response);
      return response;
    };

    return {
      fetchManifest: async (ifNoneMatchPublicationId, signal): Promise<ManifestFetchResult> => {
        const what = 'manifest poll';
        const headers: Record<string, string> = { ...auth, accept: 'application/json' };
        if (ifNoneMatchPublicationId !== null) {
          headers['if-none-match'] = manifestEtag(ifNoneMatchPublicationId);
        }
        return this.#request(
          what,
          PLAYER_ROUTE.manifest,
          ROUTES.playerManifest,
          { method: 'GET', headers, ...(signal ? { signal } : {}) },
          async (response) => {
            const guarded = await guard(what, response);
            if (guarded.status === 304 || guarded.status === 204) {
              await discard(guarded);
              return guarded.status === 304 ? { kind: 'not_modified' } : { kind: 'none' };
            }
            const body = await readJson(guarded, what);
            const envelope = ManifestEnvelopeSchema.safeParse(body);
            // A body without a manifest is passed on as-is so it is reported as a malformed manifest.
            return { kind: 'manifest', raw: envelope.success ? envelope.data.manifest : body };
          },
        );
      },

      requestMediaUrls: async (publicationId, assetIds, signal): Promise<MediaUrlsResponse> => {
        const what = 'media URL request';
        const body = MediaUrlsRequestSchema.parse({ publicationId, assetIds: [...assetIds] });
        return this.#request(
          what,
          PLAYER_ROUTE.mediaUrls,
          ROUTES.playerMediaUrls,
          {
            method: 'POST',
            headers: { ...auth, 'content-type': 'application/json' },
            body: JSON.stringify(body),
            ...(signal ? { signal } : {}),
          },
          async (response) => {
            const guarded = await guard(what, response);
            if (guarded.status !== 200) return this.#fail(what, response);
            const parsed = MediaUrlsResponseSchema.safeParse(await readJson(guarded, what));
            if (!parsed.success)
              throw new PlayerFault('internal_error', `${what}: unexpected response shape`);
            return parsed.data;
          },
        );
      },

      fetchMedia: async (url, rangeStart, signal): Promise<MediaResponse> => {
        const what = 'media download';
        // A signed media URL is its own authorisation (prototype-m0.md D13), so the device
        // credential is NOT attached. URLs on any origin but the API's are still refused.
        if (new URL(url).origin !== origin) {
          throw new PlayerFault('download_failed', `${what}: URL is not on the API origin`);
        }
        const headers: Record<string, string> = {};
        if (rangeStart !== null) headers.range = `bytes=${rangeStart}-`;
        // The hold is waited out before the stall timer starts, as a JSON call's deadline is.
        await this.#gate.pass(PLAYER_ROUTE.media, signal);
        const stall = new AbortController();
        let timer = setTimeout(() => {
          stall.abort();
        }, MEDIA_STALL_TIMEOUT_MS);
        const kick = (): void => {
          clearTimeout(timer);
          timer = setTimeout(() => {
            stall.abort();
          }, MEDIA_STALL_TIMEOUT_MS);
        };
        let response: Response;
        try {
          response = await this.#fetch(url, {
            ...BASE_INIT,
            method: 'GET',
            headers,
            signal: AbortSignal.any([signal, stall.signal]),
          });
        } catch (err) {
          clearTimeout(timer);
          if (signal.aborted) throw new AbortedError();
          throw new PlayerFault(
            'network_error',
            stall.signal.aborted ? `${what}: no answer in time` : `${what}: server unreachable`,
            { cause: err },
          );
        }
        this.#gate.note(PLAYER_ROUTE.media, response.headers.get('retry-after'));
        const body = response.body;
        const retryAfterMs =
          response.status === 429
            ? parseRetryAfter(response.headers.get('retry-after'), this.#clock.now())
            : null;
        const cancel = (): void => {
          clearTimeout(timer);
          stall.abort();
        };
        if (body === null || (response.status !== 200 && response.status !== 206)) {
          cancel();
          return {
            status: body === null && response.ok ? 502 : response.status,
            rangeStart: null,
            retryAfterMs,
            chunks: empty(),
            cancel,
          };
        }
        return {
          status: response.status,
          rangeStart: parseRangeStart(response.headers.get('content-range')),
          retryAfterMs: null,
          chunks: readChunks(body, kick, () => {
            clearTimeout(timer);
          }),
          cancel,
        };
      },

      releaseRegistration: async (timeoutMs): Promise<boolean> => {
        try {
          return await this.#request(
            'registration release',
            PLAYER_ROUTE.registration,
            `${PLAYER_PREFIX}/registration`,
            { method: 'DELETE', headers: auth },
            async (response) => {
              await discard(response);
              return response.status === 204 || response.status === 200;
            },
            timeoutMs,
          );
        } catch {
          return false;
        }
      },

      closures: async (signal): Promise<PlayerClosuresResponse> => {
        const what = 'closures';
        return this.#request(
          what,
          PLAYER_ROUTE.closures,
          ROUTES.playerClosures,
          {
            method: 'GET',
            headers: { ...auth, accept: 'application/json' },
            ...(signal ? { signal } : {}),
          },
          async (response) => {
            const guarded = await guard(what, response);
            if (guarded.status !== 200) return this.#fail(what, response);
            const parsed = PlayerClosuresResponseSchema.safeParse(await readJson(guarded, what));
            if (!parsed.success)
              throw new PlayerFault('internal_error', `${what}: unexpected response shape`);
            return parsed.data;
          },
          CLOSURES_TIMEOUT_MS,
        );
      },

      plays: async (batch, signal, keepalive = false): Promise<PlayBatchResponse> => {
        const what = 'play records';
        return this.#request(
          what,
          PLAYER_ROUTE.plays,
          ROUTES.playerPlays,
          {
            method: 'POST',
            headers: { ...auth, 'content-type': 'application/json' },
            body: JSON.stringify(batch),
            ...(keepalive ? { keepalive: true } : {}),
            ...(signal ? { signal } : {}),
          },
          async (response) => {
            // 401 is revocation; 404 (an API without the route), 413 and the rest carry their
            // status for the sender (core/play-sender.ts), which decides what each means.
            const guarded = await guard(what, response);
            if (guarded.status !== 200) return this.#fail(what, response);
            const parsed = PlayBatchResponseSchema.safeParse(await readJson(guarded, what));
            if (!parsed.success)
              throw new PlayerFault('internal_error', `${what}: unexpected response shape`);
            return parsed.data;
          },
        );
      },

      heartbeat: async (heartbeat, signal): Promise<HeartbeatReply> => {
        const what = 'heartbeat';
        return this.#request(
          what,
          PLAYER_ROUTE.heartbeat,
          ROUTES.playerHeartbeat,
          {
            method: 'POST',
            headers: { ...auth, 'content-type': 'application/json' },
            body: JSON.stringify(heartbeat),
            ...(signal ? { signal } : {}),
          },
          async (response) => {
            const guarded = await guard(what, response);
            if (guarded.status !== 200) return this.#fail(what, response);
            const json = await readJson(guarded, what);
            // The server answers in the version it was asked in, version 3 with the version 2
            // reply and version 4 with its own; anything else is a failed send, which leaves an emergency message to its
            // countdown (stage-c-emergency.md 4).
            const schema =
              heartbeat.schemaVersion >= HEARTBEAT_SCHEMA_VERSION_V4
                ? HeartbeatResponseV4Schema
                : heartbeat.schemaVersion >= HEARTBEAT_SCHEMA_VERSION_V2
                  ? HeartbeatResponseV2Schema
                  : HeartbeatResponseSchema;
            const parsed = schema.safeParse(json);
            if (!parsed.success)
              throw new PlayerFault('internal_error', `${what}: unexpected response shape`);
            return parsed.data;
          },
        );
      },
    };
  }
}

/** First byte position of a `Content-Range: bytes 100-199/200` header; null when absent or unreadable. */
export function parseRangeStart(header: string | null): number | null {
  if (header === null) return null;
  const match = /^bytes (\d{1,15})-\d{1,15}\/(?:\d{1,15}|\*)$/.exec(header.trim());
  return match?.[1] === undefined ? null : Number(match[1]);
}

async function* empty(): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  // No body.
}

async function* readChunks(
  body: ReadableStream<Uint8Array<ArrayBuffer>>,
  onChunk: () => void,
  onDone: () => void,
): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      onChunk();
      yield value;
    }
  } finally {
    onDone();
    await reader.cancel().catch(() => undefined);
  }
}
