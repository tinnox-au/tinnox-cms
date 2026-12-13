// The state interface of the loopback origin (docs/linux-player-build-plan.md, sections 2.3 and
// 2.4): one route per StateStore method. The supervisor builds its routes from this table and the
// device player builds its client from it, so a path, a method or a body cannot differ between
// the two. Imported as '@tinnox/player-state/state-routes', not from the package's root: the
// browser player has no use for it (src/index.ts says why that matters).
//
// Every request and every answer is a JSON object. An answer is 200 with the route's `response`;
// a body that is not JSON or does not match `request` is answered 400 with StateRouteErrorSchema
// and changes nothing; a failed write is answered 500, after which the change may or may not have
// been applied (the next read says which). Each call is applied whole by the supervisor's one
// writer, or not at all.
import { StoredManifestSchema, UtcTimestampSchema } from '@tinnox/contracts';
import { z } from 'zod';
import { LOCAL_PATH_PREFIX } from './loopback.ts';
import {
  ActiveVersionSchema,
  ClockRecordSchema,
  PairingRecordSchema,
  RegistrationRecordSchema,
  StagingRecordSchema,
  StoredErrorsSchema,
} from './records.ts';
import type { StateStore } from './stores.ts';

/** Every route of the state interface is under this prefix. */
export const STATE_PATH_PREFIX = `${LOCAL_PATH_PREFIX}state/`;

/**
 * The largest request body a state route takes. The largest record is a manifest, which the
 * player reads from the API in at most 2 MiB of text.
 */
export const STATE_REQUEST_MAX_BYTES = 4 * 1024 * 1024;

/**
 * The largest clock value the heartbeat route takes, in milliseconds: the first moment of the year
 * 3000. The number a store hands out is never less than the clock it is given, and never goes
 * back, so one request with a number no clock gives would hold the sequence there for good.
 */
export const HEARTBEAT_NOW_MAX_MS = Date.UTC(3000, 0, 1);

export type StateRouteMethod = 'GET' | 'PUT' | 'POST' | 'DELETE';

export interface StateRouteDefinition {
  readonly method: StateRouteMethod;
  readonly path: string;
  /** The JSON body of the request; null when the request has no body. */
  readonly request: z.ZodType | null;
  /** The JSON body of a 200 answer. */
  readonly response: z.ZodType;
}

/** The answer of a call that returns nothing. */
const Done = z.object({}).strict();

const path = (rest: string): string => `${STATE_PATH_PREFIX}${rest}`;

export const STATE_ROUTES = {
  getRegistration: {
    method: 'GET',
    path: path('registration'),
    request: null,
    response: z.object({ registration: RegistrationRecordSchema.nullable() }).strict(),
  },
  replaceRegistration: {
    method: 'PUT',
    path: path('registration'),
    request: z.object({ registration: RegistrationRecordSchema }).strict(),
    response: Done,
  },
  markRevoked: {
    method: 'POST',
    path: path('revoke'),
    request: z.object({ at: UtcTimestampSchema }).strict(),
    response: Done,
  },
  getActive: {
    method: 'GET',
    path: path('active'),
    request: null,
    response: z.object({ active: ActiveVersionSchema.nullable() }).strict(),
  },
  getStaging: {
    method: 'GET',
    path: path('staging'),
    request: null,
    response: z.object({ staging: StagingRecordSchema.nullable() }).strict(),
  },
  putStaging: {
    method: 'PUT',
    path: path('staging'),
    request: z.object({ staging: StagingRecordSchema }).strict(),
    response: Done,
  },
  clearStaging: {
    method: 'DELETE',
    path: path('staging'),
    request: null,
    response: Done,
  },
  activate: {
    method: 'POST',
    path: path('activate'),
    request: z
      .object({
        // Compared with the stored registration, so any text is a valid question.
        registrationId: z.string().max(200),
        manifest: StoredManifestSchema,
        at: UtcTimestampSchema,
      })
      .strict(),
    response: z.object({ activated: z.boolean() }).strict(),
  },
  nextHeartbeatSeq: {
    method: 'POST',
    path: path('heartbeat-seq'),
    request: z.object({ nowMs: z.number().min(0).max(HEARTBEAT_NOW_MAX_MS) }).strict(),
    response: z
      .object({ seq: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER) })
      .strict(),
  },
  getErrors: {
    method: 'GET',
    path: path('errors'),
    request: null,
    response: z.object({ errors: StoredErrorsSchema }).strict(),
  },
  putErrors: {
    method: 'PUT',
    path: path('errors'),
    request: z.object({ errors: StoredErrorsSchema }).strict(),
    response: Done,
  },
  getPairing: {
    method: 'GET',
    path: path('pairing'),
    request: null,
    response: z.object({ pairing: PairingRecordSchema.nullable() }).strict(),
  },
  putPairing: {
    method: 'PUT',
    path: path('pairing'),
    request: z.object({ pairing: PairingRecordSchema }).strict(),
    response: Done,
  },
  clearPairing: {
    method: 'DELETE',
    path: path('pairing'),
    request: null,
    response: Done,
  },
  getClock: {
    method: 'GET',
    path: path('clock'),
    request: null,
    response: z.object({ clock: ClockRecordSchema.nullable() }).strict(),
  },
  putClock: {
    method: 'PUT',
    path: path('clock'),
    request: z.object({ clock: ClockRecordSchema }).strict(),
    response: Done,
  },
  // One entry per method of StateStore, and no other: a method added to the interface fails to
  // compile here until it has its route.
} as const satisfies Record<keyof StateStore, StateRouteDefinition>;

export type StateRouteName = keyof typeof STATE_ROUTES;

/**
 * Not a method of StateStore: the device player's local reset (apps/player-web, the diagnostics
 * panel). It removes every record and the previous generation of the file, so the next start
 * finds no registration and pairs again, as the browser player does after deleting its database.
 * The player removes its media stores itself, through the asset interface.
 */
export const STATE_RESET_ROUTE = {
  method: 'POST',
  path: path('reset'),
  request: null,
  response: Done,
} as const satisfies StateRouteDefinition;

/** The body a route takes; null for a route with none. */
export type StateRequest<K extends StateRouteName> =
  (typeof STATE_ROUTES)[K]['request'] extends z.ZodType
    ? z.infer<(typeof STATE_ROUTES)[K]['request']>
    : null;

/** The body of a route's 200 answer. */
export type StateResponse<K extends StateRouteName> = z.infer<(typeof STATE_ROUTES)[K]['response']>;

/** The code of a 400 answer: the body was not JSON, or did not match the route's `request`. */
export const STATE_INVALID_REQUEST = 'invalid_request';

/** The body of every answer of the loopback interface that is not a 200: a short code. */
export const StateRouteErrorSchema = z.object({ error: z.string().max(64) }).strict();
