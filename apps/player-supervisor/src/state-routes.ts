// The state interface: one route per StateStore method, under /local/state/
// (docs/linux-player-build-plan.md, section 2.3). The paths, the methods and the bodies are the
// table STATE_ROUTES of @tinnox/player-state/state-routes, which the device player's client
// reads too.
//
// A route here is only a body check and one call to the store. The refusals of guard.ts and the
// body limit run before it (server.ts), the store applies each call whole through its one writer
// (file-state-store.ts), and the answer goes out through reply.ts.
import {
  DEVICE_STORED_MANIFEST_VERSION,
  type RegistrationRecord,
  type StateStore,
} from '@tinnox/player-state';
import {
  STATE_INVALID_REQUEST,
  STATE_REQUEST_MAX_BYTES,
  STATE_RESET_ROUTE,
  STATE_ROUTES,
  type StateRequest,
  type StateResponse,
  type StateRouteDefinition,
  type StateRouteName,
} from '@tinnox/player-state/state-routes';
import type { LocalResponse, LocalRoute } from './routes.ts';

/** What each route does with the store, given a body that already matches the route's schema. */
type Handlers = {
  readonly [K in StateRouteName]: (
    store: StateStore,
    request: StateRequest<K>,
  ) => Promise<StateResponse<K>>;
};

const HANDLERS: Handlers = {
  getRegistration: async (store) => ({ registration: await store.getRegistration() }),
  replaceRegistration: async (store, { registration }) => {
    await store.replaceRegistration(registration);
    return {};
  },
  markRevoked: async (store, { at }) => {
    await store.markRevoked(at);
    return {};
  },
  getActive: async (store) => ({ active: await store.getActive() }),
  getStaging: async (store) => ({ staging: await store.getStaging() }),
  putStaging: async (store, { staging }) => {
    await store.putStaging(staging);
    return {};
  },
  clearStaging: async (store) => {
    await store.clearStaging();
    return {};
  },
  activate: async (store, { registrationId, manifest, at }) => ({
    activated: await store.activate(registrationId, manifest, at),
  }),
  nextHeartbeatSeq: async (store, { nowMs }) => ({ seq: await store.nextHeartbeatSeq(nowMs) }),
  getErrors: async (store) => ({ errors: await store.getErrors() }),
  putErrors: async (store, { errors }) => {
    await store.putErrors(errors);
    return {};
  },
  getPairing: async (store) => ({ pairing: await store.getPairing() }),
  putPairing: async (store, { pairing }) => {
    await store.putPairing(pairing);
    return {};
  },
  clearPairing: async (store) => {
    await store.clearPairing();
    return {};
  },
  getClock: async (store) => ({ clock: await store.getClock() }),
  putClock: async (store, { clock }) => {
    await store.putClock(clock);
    return {};
  },
};

const INVALID: LocalResponse = { status: 400, json: { error: STATE_INVALID_REQUEST } };

/**
 * True for a write the stored-state level this release writes does not allow (design 7.3): a
 * record with a manifest above `storedVersion`, which is DEVICE_STORED_MANIFEST_VERSION on a
 * device. It matters in the first of the two releases a new stored format takes, which reads
 * the new version and must not write it (0.8.0, for version 6): the device player asks for no
 * such write, and this is the second line. Since release 0.9.0 the supervisor writes level 2 and
 * the number is 6. The schema reads version 7 (level 3, maps and directories) from the release
 * that first reads that level, which still writes level 2: this refuses a version 7 write there
 * until the second release raises the number (state-routes.test.ts holds both).
 */
function aboveWrittenLevel(name: StateRouteName, body: unknown, storedVersion: number): boolean {
  let manifest: { readonly schemaVersion: number } | null = null;
  if (name === 'activate') manifest = (body as StateRequest<'activate'>).manifest;
  if (name === 'putStaging') manifest = (body as StateRequest<'putStaging'>).staging.manifest;
  return manifest !== null && manifest.schemaVersion > storedVersion;
}

/**
 * Hears a change of the registration through the state interface: `before` is the record the
 * store held, `after` the one it holds now (null after a reset). main.ts stops the web window
 * and restarts the browser on it (docs/portal-v2/stage-c-web-pages.md, section 3.1).
 */
export type RegistrationListener = (
  before: RegistrationRecord | null,
  after: RegistrationRecord | null,
) => void;

/** The log name of a route: `state_` and the method's name in lower case with underscores. */
const logName = (name: string): string =>
  `state_${name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)}`;

function routeOf(
  name: StateRouteName,
  definition: StateRouteDefinition,
  storedVersion: number,
  run: (body: unknown) => Promise<unknown>,
): LocalRoute {
  const schema = definition.request;
  return {
    method: definition.method,
    path: definition.path,
    name: logName(name),
    // Once for every heartbeat the page sends.
    ...(name === 'nextHeartbeatSeq' ? { routine: true } : {}),
    body:
      schema === null ? { kind: 'none' } : { kind: 'buffered', maxBytes: STATE_REQUEST_MAX_BYTES },
    handle: async (request) => {
      if (schema === null) return { status: 200, json: await run(null) };
      let body: unknown;
      try {
        // A body that is not UTF-8 does not throw here; its replacement characters then fail the
        // schema or are stored as the text they are.
        body = JSON.parse((request.body ?? Buffer.alloc(0)).toString('utf8'));
      } catch {
        return INVALID;
      }
      const parsed = schema.safeParse(body);
      // Nothing of the body is answered or logged: it may hold the device token.
      if (!parsed.success) return INVALID;
      if (aboveWrittenLevel(name, parsed.data, storedVersion)) return INVALID;
      return { status: 200, json: await run(parsed.data) };
    },
  };
}

/**
 * The routes of the state interface over `store`. The store may still be opening: main.ts starts
 * to listen first, so that the port is held before the state directory is touched, and a request
 * that arrives meanwhile waits for it. `storedVersion` is the highest manifest version the routes
 * write; only a test gives another than the device's.
 */
export function stateRoutes(
  store: StateStore | PromiseLike<StateStore>,
  onRegistration?: RegistrationListener,
  storedVersion: number = DEVICE_STORED_MANIFEST_VERSION,
): LocalRoute[] {
  const route = <K extends StateRouteName>(name: K): LocalRoute => {
    const handler: Handlers[K] = HANDLERS[name];
    return routeOf(name, STATE_ROUTES[name], storedVersion, async (body) => {
      const opened = await store;
      // The body was parsed with this route's own schema, which is what StateRequest<K> is.
      const request = body as StateRequest<K>;
      if (name !== 'replaceRegistration' || onRegistration === undefined) {
        return handler(opened, request);
      }
      const before = await opened.getRegistration();
      const answer = await handler(opened, request);
      onRegistration(before, (request as StateRequest<'replaceRegistration'>).registration);
      return answer;
    });
  };
  // HANDLERS has an entry for every route of the table, and no other (its type says so).
  return (Object.keys(HANDLERS) as StateRouteName[]).map(route);
}

/** What the reset route needs of the store: FileStateStore.reset. */
export interface ResettableState {
  getRegistration(): Promise<RegistrationRecord | null>;
  reset(): Promise<void>;
}

/**
 * The device player's local reset (STATE_RESET_ROUTE): every record goes, with the previous
 * generation of the file. Not one of stateRoutes, which has one route per StateStore method.
 */
export function stateResetRoute(
  store: ResettableState | PromiseLike<ResettableState>,
  onRegistration?: RegistrationListener,
): LocalRoute {
  return {
    method: STATE_RESET_ROUTE.method,
    path: STATE_RESET_ROUTE.path,
    name: 'state_reset',
    body: { kind: 'none' },
    handle: async () => {
      const opened = await store;
      // A record that cannot be read is no registration to the page either.
      const before =
        onRegistration === undefined ? null : await opened.getRegistration().catch(() => null);
      await opened.reset();
      onRegistration?.(before, null);
      return { status: 200, json: {} };
    },
  };
}
