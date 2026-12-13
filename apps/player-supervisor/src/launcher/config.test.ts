// The launcher's configuration (config.ts): what it takes from the image's environment, what it
// refuses, and the test limits.
import { DEVICE_LOOPBACK_PORT } from '@tinnox/player-state';
import { describe, expect, it } from 'vitest';
import { TRIAL_LIMITS } from '../update/keyset.ts';
import { LIMITS } from '../update/selection.ts';
import {
  DEFAULT_SUPERVISOR_PORT,
  limitsOf,
  loadLauncherConfig,
  LauncherConfigError,
  TEST_LIMIT_NAMES,
  TIMING,
} from './config.ts';

const BASE = {
  TINNOX_LAUNCHER_DATA_ROOT: '/data/',
  TINNOX_LAUNCHER_TRUST_DIR: '/opt/tinnox/trust',
  TINNOX_LAUNCHER_FACTORY_DIR: '/opt/tinnox/factory',
  TINNOX_LAUNCHER_PRODUCT: 'player-device-linux',
  TINNOX_LAUNCHER_ENVIRONMENT: 'https://api.example.test',
};

const load = (env: Record<string, string>) => loadLauncherConfig(env, '/usr/bin/node');

/** The message of the refusal, which names the variable and never its value. */
function refusal(env: Record<string, string>): string {
  try {
    load(env);
  } catch (error) {
    expect(error).toBeInstanceOf(LauncherConfigError);
    return error instanceof Error ? error.message : '';
  }
  throw new Error('the configuration was taken');
}

describe('loadLauncherConfig', () => {
  it('takes the image settings and derives the three data directories', () => {
    const config = load(BASE);
    expect(config).toMatchObject({
      dataRoot: '/data',
      releasesDir: '/data/releases',
      updateDir: '/data/update',
      playerDir: '/data/player',
      trustDir: '/opt/tinnox/trust',
      factoryDir: '/opt/tinnox/factory',
      product: 'player-device-linux',
      environment: 'https://api.example.test',
      nodePath: '/usr/bin/node',
      port: DEFAULT_SUPERVISOR_PORT,
      testLimits: null,
      passOn: [],
      notPassed: [],
    });
  });

  it.each([
    ['TINNOX_LAUNCHER_DATA_ROOT', undefined, 'TINNOX_LAUNCHER_DATA_ROOT must be set'],
    ['TINNOX_LAUNCHER_DATA_ROOT', 'data', 'TINNOX_LAUNCHER_DATA_ROOT must be an absolute path'],
    ['TINNOX_LAUNCHER_TRUST_DIR', undefined, 'TINNOX_LAUNCHER_TRUST_DIR must be set'],
    [
      'TINNOX_LAUNCHER_FACTORY_DIR',
      '/opt/\0',
      'TINNOX_LAUNCHER_FACTORY_DIR must be an absolute path',
    ],
    ['TINNOX_LAUNCHER_PRODUCT', 'Player Device', 'TINNOX_LAUNCHER_PRODUCT must be a product name'],
    [
      'TINNOX_LAUNCHER_ENVIRONMENT',
      'https://a b',
      'TINNOX_LAUNCHER_ENVIRONMENT must be the API origin',
    ],
    // The child runs on the launcher's own Node, so `requires.node` is checked against it.
    ['TINNOX_LAUNCHER_NODE', '/usr/bin/node', 'TINNOX_LAUNCHER_NODE is not a setting'],
    ['TINNOX_SUPERVISOR_PORT', '0', 'TINNOX_SUPERVISOR_PORT must be a port number'],
    ['TINNOX_SUPERVISOR_PORT', '70000', 'TINNOX_SUPERVISOR_PORT must be a port number'],
    ['TINNOX_SUPERVISOR_PORT', '80a', 'TINNOX_SUPERVISOR_PORT must be a port number'],
  ])('refuses %s=%j', (name, value, message) => {
    const env: Record<string, string> = { ...BASE };
    if (value === undefined) delete env[name];
    else env[name] = value;
    const text = refusal(env);
    expect(text).toContain(message);
    if (value !== undefined && value.length > 1) expect(text).not.toContain(value);
  });

  it("asks the port the supervisor listens on when none is set (the supervisor's own default)", () => {
    // A copy: the launcher may not import @tinnox/player-state, where the supervisor's is.
    expect(DEFAULT_SUPERVISOR_PORT).toBe(DEVICE_LOOPBACK_PORT);
  });

  it('refuses a launcher setting it does not know', () => {
    expect(refusal({ ...BASE, TINNOX_LAUNCHER_TEST_LIMIT: '{}' })).toContain(
      'TINNOX_LAUNCHER_TEST_LIMIT is not a setting of the launcher',
    );
  });

  it('ignores the two directories it sets itself, naming them, rather than refusing to start', () => {
    const config = load({
      ...BASE,
      TINNOX_SUPERVISOR_DATA_DIR: '/data',
      TINNOX_SUPERVISOR_BUNDLE_DIR: '/x',
    });
    expect(config.notPassed).toEqual([
      'TINNOX_SUPERVISOR_BUNDLE_DIR',
      'TINNOX_SUPERVISOR_DATA_DIR',
    ]);
    expect(config.passOn).toEqual([]);
  });

  it('passes on the named supervisor settings and PATH, and names the others it does not', () => {
    const config = load({
      ...BASE,
      TINNOX_SUPERVISOR_RESTART_DEVICE_COMMAND: '["/sbin/reboot"]',
      TINNOX_SUPERVISOR_PORT: '8000',
      TINNOX_SUPERVISOR_NEW_THING: 'x',
      PATH: '/usr/bin',
      HOME: '/home/player',
    });
    expect(config.port).toBe(8000);
    expect(config.passOn).toEqual([
      ['TINNOX_SUPERVISOR_PORT', '8000'],
      ['TINNOX_SUPERVISOR_RESTART_DEVICE_COMMAND', '["/sbin/reboot"]'],
      ['PATH', '/usr/bin'],
    ]);
    expect(config.notPassed).toEqual(['TINNOX_SUPERVISOR_NEW_THING']);
  });

  it("passes on the socket of the image's fetcher, which the supervisor then asks instead of the network", () => {
    const config = load({
      ...BASE,
      TINNOX_SUPERVISOR_FETCHER_SOCKET: '/run/tinnox-fetcher/fetcher.sock',
    });
    expect(config.passOn).toEqual([
      ['TINNOX_SUPERVISOR_FETCHER_SOCKET', '/run/tinnox-fetcher/fetcher.sock'],
    ]);
    expect(config.notPassed).toEqual([]);
  });

  it("passes on the web window's four settings of the image, and never the test suffix", () => {
    const web = {
      TINNOX_SUPERVISOR_WEB_REQUEST_DIR: '/run/tinnox-web-request',
      TINNOX_SUPERVISOR_WEB_REQUEST_COMMAND: '["/usr/bin/touch","/run/tinnox-web-request/trigger"]',
      TINNOX_SUPERVISOR_WEB_STATE_FILE: '/run/tinnox-web/state',
      TINNOX_SUPERVISOR_WEB_OWN_DOMAINS: '["tinnox-one.com.au"]',
    };
    const config = load({ ...BASE, ...web, TINNOX_SUPERVISOR_WEB_TEST_SUFFIX: 'pages.test' });
    expect(config.passOn).toEqual(Object.entries(web));
    expect(config.notPassed).toEqual(['TINNOX_SUPERVISOR_WEB_TEST_SUFFIX']);
  });

  it('reads test limits that are shorter than the design, and nothing else', () => {
    const config = load({
      ...BASE,
      TINNOX_LAUNCHER_TEST_LIMITS: JSON.stringify({ verdictLimitMs: 2000, hangAfterMs: 800 }),
    });
    expect(config.testLimits).toEqual({ verdictLimitMs: 2000, hangAfterMs: 800 });
    for (const limits of [
      '[]',
      'nope',
      '{"verdictLimitMs":120001}',
      '{"verdictLimitMs":0}',
      '{"verdictLimitMs":1.5}',
      '{"endsBeforeDemotion":1}',
      '{"verdictLimitMs":"100"}',
    ]) {
      expect(refusal({ ...BASE, TINNOX_LAUNCHER_TEST_LIMITS: limits })).toContain(
        'TINNOX_LAUNCHER_TEST_LIMITS must be a JSON object of limits in milliseconds',
      );
    }
  });
});

describe('limitsOf', () => {
  it('gives the design values with no test limits', () => {
    expect(limitsOf(null)).toEqual({ limits: LIMITS, timing: TIMING, testLimits: false });
  });

  it('says that test limits are in force for any set of them, an empty one too', () => {
    expect(limitsOf({}).testLimits).toBe(true);
    expect(limitsOf({ killGraceMs: 300 }).testLimits).toBe(true);
  });

  it('shortens only the limits named, and never a count', () => {
    const { limits, timing } = limitsOf({
      verdictLimitMs: 1500,
      killGraceMs: 300,
      demoteWindowMs: 2000,
    });
    expect(limits).toEqual({ ...LIMITS, demoteWindowMs: 2000 });
    expect(timing).toEqual({ ...TIMING, verdictLimitMs: 1500, killGraceMs: 300 });
  });

  it("takes the trial's three limits from the key set's design values, the one copy of them", () => {
    const { healthyWithinMs, verdictLimitMs, hangAfterMs } = TIMING;
    expect({ healthyWithinMs, verdictLimitMs, hangAfterMs }).toEqual(TRIAL_LIMITS);
  });

  it('a test may shorten every time and no count', () => {
    const times = [...Object.keys(TIMING), ...Object.keys(LIMITS)].filter((name) =>
      name.endsWith('Ms'),
    );
    expect([...TEST_LIMIT_NAMES].sort()).toEqual(times.sort());
  });
});
