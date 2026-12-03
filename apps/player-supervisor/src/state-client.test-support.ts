// A StateStore that calls the supervisor's state routes over HTTP, built from the same table
// (STATE_ROUTES) the routes are built from. It is what the device player's own client will do
// (step 9), written here so the contract suite can run through the routes.
import {
  LOCAL_REQUEST_HEADER,
  LOCAL_REQUEST_HEADER_VALUE,
  type StateStore,
} from '@tinnox/player-state';
import {
  STATE_ROUTES,
  type StateRequest,
  type StateResponse,
  type StateRouteName,
} from '@tinnox/player-state/state-routes';
import { request, type RawResponse } from './test-http.test-support.ts';

/** The headers a script of the device's own page sends with a call to the state interface. */
export function sameOriginHeaders(port: number): [string, string][] {
  return [
    ['Host', `127.0.0.1:${port}`],
    ['Origin', `http://127.0.0.1:${port}`],
    ['Sec-Fetch-Site', 'same-origin'],
    [LOCAL_REQUEST_HEADER, LOCAL_REQUEST_HEADER_VALUE],
  ];
}

/** JSON in ASCII only: test-http.test-support.ts sends its text one byte per character. */
export const asciiJson = (value: unknown): string =>
  JSON.stringify(value).replace(
    /[\u0080-￿]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );

/** The body of an answer as text: the helper reads bytes as Latin-1, the server sends UTF-8. */
export const bodyText = (response: RawResponse): string =>
  Buffer.from(response.body, 'latin1').toString('utf8');

/** One call to a state route, as the device player makes it. */
export function callStateRoute(
  port: number,
  name: StateRouteName,
  body: unknown,
): Promise<RawResponse> {
  const route = STATE_ROUTES[name];
  return request(port, {
    method: route.method,
    target: route.path,
    headers: [
      ...sameOriginHeaders(port),
      ...(route.request === null ? [] : [['Content-Type', 'application/json'] as const]),
    ],
    ...(route.request === null ? {} : { body: asciiJson(body) }),
  });
}

export function loopbackStateStore(port: number): StateStore {
  async function call<K extends StateRouteName>(
    name: K,
    body: StateRequest<K>,
  ): Promise<StateResponse<K>> {
    const response = await callStateRoute(port, name, body);
    if (response.status !== 200) {
      throw new Error(`${name} was answered ${response.status}: ${bodyText(response)}`);
    }
    // The answer must match the route's own schema, as the player's client will require.
    const parsed: unknown = STATE_ROUTES[name].response.parse(JSON.parse(bodyText(response)));
    return parsed as StateResponse<K>;
  }
  return {
    getRegistration: async () => (await call('getRegistration', null)).registration,
    replaceRegistration: async (registration) => {
      await call('replaceRegistration', { registration });
    },
    markRevoked: async (at) => {
      await call('markRevoked', { at });
    },
    getActive: async () => (await call('getActive', null)).active,
    getStaging: async () => (await call('getStaging', null)).staging,
    putStaging: async (staging) => {
      await call('putStaging', { staging });
    },
    clearStaging: async () => {
      await call('clearStaging', null);
    },
    activate: async (registrationId, manifest, at) =>
      (await call('activate', { registrationId, manifest, at })).activated,
    nextHeartbeatSeq: async (nowMs) => (await call('nextHeartbeatSeq', { nowMs })).seq,
    getErrors: async () => (await call('getErrors', null)).errors,
    putErrors: async (errors) => {
      await call('putErrors', { errors: [...errors] });
    },
    getPairing: async () => (await call('getPairing', null)).pairing,
    putPairing: async (pairing) => {
      await call('putPairing', { pairing });
    },
    clearPairing: async () => {
      await call('clearPairing', null);
    },
    getClock: async () => (await call('getClock', null)).clock,
    putClock: async (clock) => {
      await call('putClock', { clock });
    },
  };
}
