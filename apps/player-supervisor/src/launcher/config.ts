// The launcher's configuration (docs/linux-player-update-design.md, section 2), read once from
// its environment by main.ts. The environment is the image's: the launcher's systemd unit is on
// the read-only root, and nothing the supervisor can write reaches it. Every value is checked
// here; a wrong one stops the launcher with a message that names the variable and what it must
// be, never its value.
//
// The settings:
//   TINNOX_LAUNCHER_DATA_ROOT     the data partition, /data: releases/, update/ and player/ below it
//   TINNOX_LAUNCHER_TRUST_DIR     the roots and the first key set, /opt/tinnox/trust
//   TINNOX_LAUNCHER_FACTORY_DIR   the release the image was built with, /opt/tinnox/factory
//   TINNOX_LAUNCHER_PRODUCT       the image's product
//   TINNOX_LAUNCHER_ENVIRONMENT   the device's environment: the API origin (step 14)
//   TINNOX_LAUNCHER_TEST_LIMITS   shortened limits for the process tests (below)
//   TINNOX_SUPERVISOR_PORT        the supervisor's port, for the health check (default 7421)
// The supervisor's own settings (SUPERVISOR_SETTINGS) are passed to the child as they are. Any
// other TINNOX_SUPERVISOR_ setting is logged and not passed on, the data and bundle directories
// included: the launcher sets those for the release it starts.
//
// The child runs on the launcher's own Node (process.execPath), so the `requires.node` of a
// release is checked against the Node that will run it.
//
// The test limits are a JSON object of some of the time limits in milliseconds, each no longer
// than the design's value. They come from the environment only, so a supervisor cannot shorten
// or lengthen a trial by anything it writes. And main.ts takes them only when the image's roots
// include a development root. The pilot's images do (keyset.ts), so on those only the unit, on
// the read-only root, keeps the variable out; an image with hardware roots runs the design's
// limits even if its unit were built with this variable.
import { isAbsolute, join, normalize } from 'node:path';
import { TRIAL_LIMITS, type TrialLimits } from '../update/keyset.ts';
import { ENVIRONMENT, PRODUCT } from '../update/release.ts';
import { LIMITS, type Limits } from '../update/selection.ts';

/** The supervisor's port when none is configured (DEVICE_LOOPBACK_PORT of @tinnox/player-state). */
export const DEFAULT_SUPERVISOR_PORT = 7421;

/**
 * The launcher's own times, beside the limits a decision reads (selection.ts). The trial's three
 * limits are among them (TrialLimits of keyset.ts: the healthy window, the verdict limit and the
 * silence that is a hang); a key set may raise those above what is configured here (launcher.ts).
 */
export interface Timing extends TrialLimits {
  /** How often the child's health route is asked (design section 2). */
  readonly healthIntervalMs: number;
  /** How long one health request may take. */
  readonly healthTimeoutMs: number;
  /** After SIGTERM, the child gets this long before SIGKILL. */
  readonly killGraceMs: number;
  /** How often the update directory is looked at for a verdict while a child is judged. */
  readonly verdictPollMs: number;
  /**
   * The least time between two starts of a child, so a child that cannot start is not spun. It
   * doubles at each start up to startGapMaxMs, and is back to this once a child has run for the
   * demotion window.
   */
  readonly startGapMs: number;
  readonly startGapMaxMs: number;
  /**
   * How long the launcher waits after a trial child's end before it decides on it: a stop
   * signal that comes just after (the unit's stop reaches the child first) is a stop, not a
   * failed trial.
   */
  readonly trialExitGraceMs: number;
  /** How often a write that must not be lost (after a healthy trial) is tried again. */
  readonly writeRetryMs: number;
}

export const TIMING: Timing = {
  ...TRIAL_LIMITS,
  healthIntervalMs: 10_000,
  healthTimeoutMs: 5_000,
  killGraceMs: 10_000,
  verdictPollMs: 1_000,
  startGapMs: 2_000,
  startGapMaxMs: 60_000,
  trialExitGraceMs: 2_000,
  writeRetryMs: 10_000,
};

/** The limits a test may shorten: every time, and no count. */
export const TEST_LIMIT_NAMES = [
  'healthyWithinMs',
  'verdictLimitMs',
  'demoteWindowMs',
  'writeRetryMs',
  'healthIntervalMs',
  'healthTimeoutMs',
  'hangAfterMs',
  'killGraceMs',
  'verdictPollMs',
  'startGapMs',
  'startGapMaxMs',
  'trialExitGraceMs',
] as const;
export type TestLimitName = (typeof TEST_LIMIT_NAMES)[number];
export type TestLimits = Readonly<Partial<Record<TestLimitName, number>>>;

/**
 * The supervisor's settings the launcher passes on when its unit sets them. The data and bundle
 * directories are not among them: the launcher sets those for the release it starts, and ignores
 * (and logs) a unit that sets them.
 */
export const SUPERVISOR_SETTINGS = [
  'TINNOX_SUPERVISOR_HOST',
  'TINNOX_SUPERVISOR_PORT',
  'TINNOX_SUPERVISOR_MEDIA_RESERVE_BYTES',
  'TINNOX_SUPERVISOR_LOG_DIR',
  'TINNOX_SUPERVISOR_RESTART_BROWSER_COMMAND',
  'TINNOX_SUPERVISOR_RESTART_DEVICE_COMMAND',
  // The Unix socket of the image's fetcher (src/fetcher/, design section 15). An image that names
  // it keeps its supervisor off the network, and the supervisor asks the fetcher instead.
  'TINNOX_SUPERVISOR_FETCHER_SOCKET',
  // The web window (CMS-18; src/web/root-files.ts says what an image supplies): the supervisor's
  // request directory, the command that tells root, root's state file, and TINNOX's own domains.
  // TINNOX_SUPERVISOR_WEB_TEST_SUFFIX is not among them: a supervisor a launcher starts never
  // takes an address under the reserved .test domain, whatever its unit says.
  'TINNOX_SUPERVISOR_WEB_REQUEST_DIR',
  'TINNOX_SUPERVISOR_WEB_REQUEST_COMMAND',
  'TINNOX_SUPERVISOR_WEB_STATE_FILE',
  'TINNOX_SUPERVISOR_WEB_OWN_DOMAINS',
] as const;

/** Also passed on: a restart command that is a script may need it. */
const OTHER_SETTINGS = ['PATH'] as const;

const LAUNCHER_SETTINGS = [
  'TINNOX_LAUNCHER_DATA_ROOT',
  'TINNOX_LAUNCHER_TRUST_DIR',
  'TINNOX_LAUNCHER_FACTORY_DIR',
  'TINNOX_LAUNCHER_PRODUCT',
  'TINNOX_LAUNCHER_ENVIRONMENT',
  'TINNOX_LAUNCHER_TEST_LIMITS',
];

export interface LauncherConfig {
  readonly dataRoot: string;
  /** `<dataRoot>/releases`: the installed releases. */
  readonly releasesDir: string;
  /** `<dataRoot>/update`: the selection, the marks, the notes and the key set. */
  readonly updateDir: string;
  /** `<dataRoot>/player`: the supervisor's data directory. */
  readonly playerDir: string;
  readonly trustDir: string;
  readonly factoryDir: string;
  readonly product: string;
  readonly environment: string;
  /** The launcher's own Node, which runs the child too. */
  readonly nodePath: string;
  readonly port: number;
  /** As configured; main.ts decides whether they apply. Null when not set. */
  readonly testLimits: TestLimits | null;
  /** The settings passed to the child as they are, in a fixed order. */
  readonly passOn: readonly (readonly [string, string])[];
  /** Names of TINNOX_SUPERVISOR_ settings in the environment that are not passed on. */
  readonly notPassed: readonly string[];
}

export class LauncherConfigError extends Error {}

const refuse = (problem: string): never => {
  throw new LauncherConfigError(`The launcher's configuration is not valid: ${problem}`);
};

function absolutePath(env: Env, name: string): string {
  const value = env[name];
  if (value === undefined || value === '') return refuse(`${name} must be set`);
  if (!isAbsolute(value) || value.includes('\0')) return refuse(`${name} must be an absolute path`);
  const path = normalize(value);
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
}

function port(env: Env): number {
  const value = env['TINNOX_SUPERVISOR_PORT'];
  if (value === undefined) return DEFAULT_SUPERVISOR_PORT;
  const number = /^[0-9]{1,5}$/.test(value) ? Number(value) : 0;
  if (number < 1 || number > 65_535) {
    return refuse('TINNOX_SUPERVISOR_PORT must be a port number between 1 and 65535');
  }
  return number;
}

/** The design's value of each limit a test may shorten. */
const DESIGN: Readonly<Record<TestLimitName, number>> = {
  demoteWindowMs: LIMITS.demoteWindowMs,
  ...TIMING,
};

function testLimits(value: string | undefined): TestLimits | null {
  if (value === undefined) return null;
  const problem =
    'TINNOX_LAUNCHER_TEST_LIMITS must be a JSON object of limits in milliseconds, each a whole number from 1 to its design value';
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return refuse(problem);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
    return refuse(problem);
  const limits: Partial<Record<TestLimitName, number>> = {};
  for (const [name, ms] of Object.entries(parsed)) {
    const known = TEST_LIMIT_NAMES.find((limit) => limit === name);
    if (known === undefined) return refuse(problem);
    if (typeof ms !== 'number' || !Number.isSafeInteger(ms) || ms < 1 || ms > DESIGN[known]) {
      return refuse(problem);
    }
    limits[known] = ms;
  }
  return limits;
}

type Env = Readonly<Record<string, string | undefined>>;

/**
 * Reads the launcher's configuration from `env`. `execPath` is the launcher's own Node, which
 * runs the child. Throws LauncherConfigError.
 */
export function loadLauncherConfig(env: Env, execPath: string): LauncherConfig {
  for (const name of Object.keys(env)) {
    if (name.startsWith('TINNOX_LAUNCHER_') && !LAUNCHER_SETTINGS.includes(name)) {
      refuse(`${name} is not a setting of the launcher`);
    }
  }
  const dataRoot = absolutePath(env, 'TINNOX_LAUNCHER_DATA_ROOT');
  const product = env['TINNOX_LAUNCHER_PRODUCT'] ?? '';
  if (!PRODUCT.test(product)) {
    refuse('TINNOX_LAUNCHER_PRODUCT must be a product name (lower case letters, digits, dashes)');
  }
  const environment = env['TINNOX_LAUNCHER_ENVIRONMENT'] ?? '';
  if (!ENVIRONMENT.test(environment)) {
    refuse('TINNOX_LAUNCHER_ENVIRONMENT must be the API origin, printable with no space');
  }
  const passOn: (readonly [string, string])[] = [];
  for (const name of [...SUPERVISOR_SETTINGS, ...OTHER_SETTINGS]) {
    const value = env[name];
    if (value !== undefined) passOn.push([name, value]);
  }
  const names: readonly string[] = SUPERVISOR_SETTINGS;
  const notPassed = Object.keys(env)
    .filter((name) => name.startsWith('TINNOX_SUPERVISOR_') && !names.includes(name))
    .sort();
  return {
    dataRoot,
    releasesDir: join(dataRoot, 'releases'),
    updateDir: join(dataRoot, 'update'),
    playerDir: join(dataRoot, 'player'),
    trustDir: absolutePath(env, 'TINNOX_LAUNCHER_TRUST_DIR'),
    factoryDir: absolutePath(env, 'TINNOX_LAUNCHER_FACTORY_DIR'),
    product,
    environment,
    nodePath: execPath,
    port: port(env),
    testLimits: testLimits(env['TINNOX_LAUNCHER_TEST_LIMITS']),
    passOn,
    notPassed,
  };
}

/**
 * The limits and times the launcher runs with: the design's, or shortened by a test.
 * `testLimits` says which, and the child is told (child.ts): a supervisor shortens its own
 * schedule for a test only on this word, never by reading a time and comparing it with a design
 * value, which a later release may hold differently.
 */
export function limitsOf(test: TestLimits | null): {
  limits: Limits;
  timing: Timing;
  testLimits: boolean;
} {
  const value = (name: TestLimitName): number => test?.[name] ?? DESIGN[name];
  return {
    testLimits: test !== null,
    limits: { ...LIMITS, demoteWindowMs: value('demoteWindowMs') },
    timing: {
      healthyWithinMs: value('healthyWithinMs'),
      verdictLimitMs: value('verdictLimitMs'),
      hangAfterMs: value('hangAfterMs'),
      healthIntervalMs: value('healthIntervalMs'),
      healthTimeoutMs: value('healthTimeoutMs'),
      killGraceMs: value('killGraceMs'),
      verdictPollMs: value('verdictPollMs'),
      startGapMs: value('startGapMs'),
      startGapMaxMs: value('startGapMaxMs'),
      trialExitGraceMs: value('trialExitGraceMs'),
      writeRetryMs: value('writeRetryMs'),
    },
  };
}
