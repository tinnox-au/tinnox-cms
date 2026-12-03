import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDisplay,
  createOrg,
  pairPlayer,
  PLAYER_ORIGIN,
  PORTAL_ORIGIN,
  signIn,
  startTestApp,
  type Operator,
  type PairedPlayer,
  type TestApp,
} from './support.ts';

// The device player's loopback origin (docs/linux-player-build-plan.md, section 2.5, step 10).
// Written out, not imported: DEVICE_LOOPBACK_ORIGIN of @tinnox/player-state is outside the API's
// import boundary (IMPORT_LAYERS in eslint.config.js).
const DEVICE_ORIGIN = 'http://127.0.0.1:7421';

// Origins that are neither the player's nor the device's: near misses of the device origin
// (another port, another spelling of loopback, https, a trailing slash), the portal and a site.
const THIRD_ORIGINS = [
  'https://attacker.example',
  PORTAL_ORIGIN,
  'http://127.0.0.1:7422',
  'http://localhost:7421',
  'http://[::1]:7421',
  'https://127.0.0.1:7421',
  `${DEVICE_ORIGIN}/`,
  'http://127.0.0.1:7421.attacker.example',
  'null',
];

/** What /player answers an origin: the preflight's and a credentialed read's CORS permission. */
async function allowedOrigin(t: TestApp, player: PairedPlayer, origin: string) {
  const preflight = await fetch(`${t.url}/player/manifest`, {
    method: 'OPTIONS',
    headers: {
      origin,
      'access-control-request-method': 'GET',
      'access-control-request-headers': 'authorization,if-none-match',
    },
  });
  const read = await fetch(`${t.url}/player/manifest`, {
    headers: { ...player.headers, origin },
  });
  // The manifest of a display with nothing published: the credential was accepted.
  expect(read.status, origin).toBe(204);
  return {
    preflight: preflight.headers.get('access-control-allow-origin'),
    preflightCredentials: preflight.headers.get('access-control-allow-credentials'),
    read: read.headers.get('access-control-allow-origin'),
  };
}

describe('the device origin on /player (PLAYER_DEVICE_ORIGIN)', () => {
  let configured: TestApp;
  let unconfigured: TestApp;
  let operator: Operator;
  let configuredPlayer: PairedPlayer;
  let unconfiguredPlayer: PairedPlayer;

  beforeAll(async () => {
    // startTestApp spreads its first argument over the environment loadConfig reads.
    configured = await startTestApp({ PLAYER_DEVICE_ORIGIN: DEVICE_ORIGIN });
    unconfigured = await startTestApp();
    const org = await createOrg('Device origin');
    operator = await signIn(configured, org);
    configuredPlayer = await pairPlayer(
      configured,
      operator,
      (await createDisplay(operator, org, 'device origin')).id,
    );
    const unconfiguredOperator = await signIn(unconfigured, org);
    unconfiguredPlayer = await pairPlayer(
      unconfigured,
      unconfiguredOperator,
      (await createDisplay(unconfiguredOperator, org, 'no device origin')).id,
    );
  });
  afterAll(async () => {
    await configured.close();
    await unconfigured.close();
  });

  it('accepts the device origin when it is configured, still never with credentials', async () => {
    expect(await allowedOrigin(configured, configuredPlayer, DEVICE_ORIGIN)).toEqual({
      preflight: DEVICE_ORIGIN,
      preflightCredentials: null,
      read: DEVICE_ORIGIN,
    });
  });

  it('still accepts the player origin when the device origin is configured', async () => {
    expect(await allowedOrigin(configured, configuredPlayer, PLAYER_ORIGIN)).toEqual({
      preflight: PLAYER_ORIGIN,
      preflightCredentials: null,
      read: PLAYER_ORIGIN,
    });
  });

  it('[B9.2] refuses the device origin when none is configured', async () => {
    expect(await allowedOrigin(unconfigured, unconfiguredPlayer, DEVICE_ORIGIN)).toEqual({
      preflight: null,
      preflightCredentials: null,
      read: null,
    });
  });

  it('[B9.2] refuses every third origin, with the device origin configured or not', async () => {
    for (const [t, player] of [
      [configured, configuredPlayer],
      [unconfigured, unconfiguredPlayer],
    ] as const) {
      for (const origin of THIRD_ORIGINS) {
        expect(await allowedOrigin(t, player, origin)).toEqual({
          preflight: null,
          preflightCredentials: null,
          read: null,
        });
      }
    }
  });

  it('gives the device origin nothing on the operator API', async () => {
    const preflight = await fetch(`${configured.url}/api/displays`, {
      method: 'OPTIONS',
      headers: {
        origin: DEVICE_ORIGIN,
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'x-csrf-token,content-type',
      },
    });
    expect(preflight.headers.get('access-control-allow-origin')).toBeNull();
    const read = await fetch(`${configured.url}/api/displays`, {
      headers: { origin: DEVICE_ORIGIN, cookie: operator.cookie },
    });
    expect(read.headers.get('access-control-allow-origin')).toBeNull();
  });
});
