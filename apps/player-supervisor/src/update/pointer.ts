// The pointer: which release this display should run, from the API (docs/linux-player-update-design.md,
// sections 3.3, 5.3 and 9, decision U10). `GET <apiOrigin>/player/update` with the device token,
// as every credentialed player route (docs/player-protocol-v1.md), answered
//   {"product":"player-device-linux","target":{"sequence":13,"manifestSha256":"<64 hex>"}|null,
//    "keysetVersion":2}
// with `Cache-Control: no-store`. The answer is not signed: it names a signed release, and every
// decision is made on the release's verified manifest (design 3.2). It is at most 16 KiB and read
// strictly: an unknown field, another product or a malformed value refuses it. Its shape is
// PlayerUpdatePointerSchema of @tinnox/contracts, the one copy the API's route will answer with;
// because this reader is strict and stays in every installed release, that answer never grows.
// A cause code the network stack gave for a failed request is passed on (http.ts).
//
// The token goes only to the API origin, which is the device's environment (the launcher's
// TINNOX_UPDATE_ENVIRONMENT), never to the file host: download.ts sends none.
//
// The answer's `Date` is the updater's trusted time (design 5.3): the API's own clock, which the
// page's clock follows too. It is taken only from an answer marked `no-store` and with no `Age`,
// so a cache in front of the API cannot hand over an old time, and is carried on the monotonic
// clock from the moment it arrived. The schedule (schedule.ts) uses it for the window.
//
// A 404 means no updates are offered (the route is not built yet, U10); a 401 means the token is
// refused. For a trial's rule 3 only a pointer counts, and a 401 only on a revoked row (trial.ts,
// design 13.1). Both carry the time.
// A 404's `Date` is kept as trusted time: it is the API's own answer, under the same `no-store`
// and no-`Age` rule, so its clock is the one a pointer would carry. It cannot cause a switch on
// its own: the downloader clears the waiting release on a 404 (download.ts), and the schedule
// switches only to a waiting release. What it still does is keep the time fresh for the
// window's place, on a device whose API offers nothing today.
//
// The request has a total deadline of about a minute (http.ts, deadlineFor), so an API that
// trickles its answer cannot hold the check, and the schedule behind it, for longer.
import {
  OpaqueTokenSchema,
  PLAYER_UPDATE_PATH,
  PlayerUpdatePointerSchema,
} from '@tinnox/contracts';
import type { UpdateClock } from './clock.ts';
import { deadlineFor, httpGet, HttpFailure, originOf, readBody, urlUnder } from './http.ts';
import type { ReleaseKey } from './selection.ts';

/** The path's segments: PLAYER_UPDATE_PATH of the contract. */
export const POINTER_PATH: readonly string[] = PLAYER_UPDATE_PATH.split('/').filter(Boolean);
export const POINTER_MAX_BYTES = 16 * 1024;

export interface UpdatePointer {
  readonly product: string;
  /** The release the API wants this display to run; null for none. */
  readonly target: ReleaseKey | null;
  /** The lowest key set version the device must hold before it installs anything (3.3). */
  readonly keysetVersion: number;
}

/**
 * The API's time when the answer was made, and the monotonic time it arrived. The schedule's
 * trustedNow carries it forward (schedule.ts), on the same clock.
 */
export interface TrustedTime {
  /** Milliseconds since the epoch, from `Date` (whole seconds). */
  readonly dateMs: number;
  /** The updater clock's `now()` when the answer's headers arrived. */
  readonly receivedAt: number;
}

export type PointerRefusal =
  /** Not the pointer's shape: not JSON, a field missing, unknown or out of range. */
  | 'pointer'
  /** A pointer for another product. */
  | 'wrong_product';

const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Reads the body of a pointer answer, strictly. */
export function readPointer(bytes: Uint8Array, product: string): UpdatePointer | PointerRefusal {
  let value: unknown;
  try {
    value = JSON.parse(UTF8.decode(bytes));
  } catch {
    return 'pointer';
  }
  const parsed = PlayerUpdatePointerSchema.safeParse(value);
  if (!parsed.success) return 'pointer';
  const { target, keysetVersion } = parsed.data;
  if (parsed.data.product !== product) return 'wrong_product';
  return {
    product,
    target:
      target === null ? null : { sequence: target.sequence, manifestHash: target.manifestSha256 },
    keysetVersion,
  };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const IMF_FIXDATE =
  /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), (\d{2}) ([A-Z][a-z]{2}) (\d{4}) (\d{2}):(\d{2}):(\d{2}) GMT$/;

/**
 * An HTTP date in the one form a server sends today (IMF-fixdate, RFC 9110 section 5.6.7), as
 * milliseconds since the epoch; null for any other form or an impossible date.
 */
export function parseHttpDate(value: string | null): number | null {
  if (value === null) return null;
  const match = IMF_FIXDATE.exec(value);
  if (match === null) return null;
  const [, day, month, year, hour, minute, second] = match;
  const monthIndex = MONTHS.indexOf(month ?? '');
  if (monthIndex < 0) return null;
  const ms = Date.UTC(
    Number(year),
    monthIndex,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
  );
  // The round trip refuses the 31st of a short month, a wrong weekday and an hour past 23.
  return Number.isFinite(ms) && new Date(ms).toUTCString() === value ? ms : null;
}

/** The trusted time of an answer: its `Date`, when it is `no-store` and has no `Age`. */
function timeOf(headers: Headers, receivedAt: number): TrustedTime | null {
  if (headers.get('age') !== null) return null;
  const cacheControl = (headers.get('cache-control') ?? '').toLowerCase();
  if (!cacheControl.split(',').some((directive) => directive.trim() === 'no-store')) return null;
  const dateMs = parseHttpDate(headers.get('date'));
  return dateMs === null ? null : { dateMs, receivedAt };
}

export type PointerFailure =
  /** The configured environment is not an https origin (or http on loopback). */
  | 'origin'
  /** No device token is stored: the device is unpaired or revoked, and asks nothing. */
  | 'no_token'
  | HttpFailure['code']
  /** Another status than 200, 401 or 404. */
  | 'status'
  | 'too_large'
  | 'content_type'
  | PointerRefusal;

export type PointerResult =
  | { readonly kind: 'pointer'; readonly pointer: UpdatePointer; readonly time: TrustedTime | null }
  /** 401: the API refuses the token. For a trial's rule 3 it counts only on a revoked row. */
  | { readonly kind: 'refused'; readonly time: TrustedTime | null }
  /** 404: no updates are offered to this device. */
  | { readonly kind: 'not_offered'; readonly time: TrustedTime | null }
  | {
      readonly kind: 'failed';
      readonly reason: PointerFailure;
      readonly status: number | null;
      /** The network stack's code for a `network` failure, when it gave one (http.ts). */
      readonly cause: string | null;
    };

export interface PointerRequest {
  /** The API origin: the device's environment. */
  readonly apiOrigin: string;
  /** The device token; null when none is stored. */
  readonly token: string | null;
  /** The image's product. */
  readonly product: string;
  readonly clock: UpdateClock;
  readonly signal?: AbortSignal;
  readonly stallMs?: number;
}

const failed = (
  reason: PointerFailure,
  status: number | null = null,
  cause: string | null = null,
): PointerResult => ({ kind: 'failed', reason, status, cause });

const JSON_TYPE = /^application\/json\s*(;|$)/i;

/** Asks the API for the pointer once. Never throws. */
export async function fetchPointer(request: PointerRequest): Promise<PointerResult> {
  const origin = originOf(request.apiOrigin);
  if (origin === null) return failed('origin');
  // The token goes into a header: one that is not a token is never sent.
  if (request.token === null || !OpaqueTokenSchema.safeParse(request.token).success) {
    return failed('no_token');
  }
  const url = urlUnder(origin.origin, POINTER_PATH);
  try {
    const answer = await httpGet(url, {
      clock: request.clock,
      headers: { authorization: `Bearer ${request.token}`, accept: 'application/json' },
      deadlineMs: deadlineFor(POINTER_MAX_BYTES),
      ...(request.signal === undefined ? {} : { signal: request.signal }),
      ...(request.stallMs === undefined ? {} : { stallMs: request.stallMs }),
    });
    // shortcut: a 404's Date is trusted time like a pointer's, so the updater keeps an API time
    // while the API offers nothing (U10 is not built); a 404 clears the waiting release, so it
    // cannot cause a switch.
    const time = timeOf(answer.headers, request.clock.now());
    if (answer.status === 401 || answer.status === 404) {
      answer.discard();
      return answer.status === 401 ? { kind: 'refused', time } : { kind: 'not_offered', time };
    }
    if (answer.status !== 200) {
      answer.discard();
      return failed('status', answer.status);
    }
    if (!JSON_TYPE.test(answer.headers.get('content-type') ?? '')) {
      answer.discard();
      return failed('content_type', answer.status);
    }
    const bytes = await readBody(answer, POINTER_MAX_BYTES);
    if (bytes === null) return failed('too_large', answer.status);
    const pointer = readPointer(bytes, request.product);
    return typeof pointer === 'string'
      ? failed(pointer, answer.status)
      : { kind: 'pointer', pointer, time };
  } catch (error) {
    return error instanceof HttpFailure
      ? failed(error.code, null, error.causeCode)
      : failed('network');
  }
}
