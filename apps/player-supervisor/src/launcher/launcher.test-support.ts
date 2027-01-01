// What the launcher's process tests share: a fake supervisor, releases signed with keys made as
// the tests run, a data root, a trust directory and a factory release in a temporary directory,
// and a launcher started as the device starts it (`node src/launcher/main.ts`).
//
// The fake supervisor is one plain JavaScript file in every release (so each release's manifest
// differs only by its sequence). What it does is read at its start from
// `<dataRoot>/player/fake-control.json`, by release directory name:
//   listen          answer GET /local/health on the configured port (default true)
//   exitAfterMs     exit with `exitCode` (default 1) this long after its start
//   hangAfterMs     stop answering the health route this long after its start
//   ignoreSigterm   go on after SIGTERM, so only SIGKILL ends it
//   trialVerdict    the verdict it writes when it runs as a trial, `verdictAfterMs` after start
//   restoredVerdict the verdict it writes when it runs restored after a failed trial
// It asks for a trial when `<dataRoot>/player/fake-ask.json` appears (the release to ask for):
// it writes request.json as step S1 does and exits. It writes its environment and working
// directory to `fake-env-<pid>.json` and says what it does on stdout, as JSON lines with `fake`.
import { spawn } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  keySetBody,
  makeTrust,
  releaseManifest,
  rootsJson,
  signKeySet,
  writeReleaseTree,
  type TestKey,
  type Trust,
} from '../update/release.test-support.ts';
import { releaseDirectoryName } from '../update/release.ts';
import { writeMarks, writeSelection } from '../update/selection-files.ts';
import {
  EMPTY_SELECTION,
  type Marks,
  type ReleaseKey,
  type Selection,
} from '../update/selection.ts';
import type { TestLimits } from './config.ts';

const MAIN = fileURLToPath(new URL('./main.ts', import.meta.url));

export const FAKE_SUPERVISOR = `import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';

const env = process.env;
const id = env.TINNOX_RELEASE_ID;
const dataDir = env.TINNOX_SUPERVISOR_DATA_DIR;
const updateDir = env.TINNOX_UPDATE_DIR;
const say = (fake, fields = {}) =>
  process.stdout.write(JSON.stringify({ fake, id, pid: process.pid, ...fields }) + '\\n');
let control = {};
try {
  control = JSON.parse(readFileSync(join(dataDir, 'fake-control.json'), 'utf8'))[id] ?? {};
} catch {}
writeFileSync(join(dataDir, 'fake-env-' + process.pid + '.json'), JSON.stringify({ env, cwd: process.cwd() }));
const judge = env.TINNOX_UPDATE_JUDGE;
say('started', { judge, repair: env.TINNOX_UPDATE_REPAIR });

const note = (name, format, body) => {
  const bytes = Buffer.from(JSON.stringify(body));
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const header = JSON.stringify({ format, version: 1, bytes: bytes.length, sha256 });
  const temp = join(updateDir, name + '.tmp');
  writeFileSync(temp, Buffer.concat([Buffer.from(header + '\\n'), bytes, Buffer.from('\\n')]));
  renameSync(temp, join(updateDir, name));
};
const self =
  id === 'factory'
    ? 'factory'
    : { sequence: Number(env.TINNOX_RELEASE_SEQUENCE), manifestHash: env.TINNOX_RELEASE_MANIFEST_HASH };

let answering = true;
const server = createServer((request, response) => {
  if (!answering) return;
  response.writeHead(200, { 'content-type': 'application/json' });
  response.end('{"status":"ok","alive":null}');
});
if (control.listen !== false) server.listen(Number(env.TINNOX_SUPERVISOR_PORT), '127.0.0.1');

setInterval(() => {
  const ask = join(dataDir, 'fake-ask.json');
  if (!existsSync(ask)) return;
  const release = JSON.parse(readFileSync(ask, 'utf8'));
  rmSync(ask);
  const baseline = {
    registration: { stored: false, id: null },
    publication: { stored: false },
    alive: 'playing',
    unreadable: [],
  };
  note('request.json', 'tinnox-player-request', { critical: [], release, baseline });
  say('requested', { sequence: release.sequence });
  process.exit(0);
}, 20);

const verdict =
  judge === 'trial' ? control.trialVerdict : judge === 'restored' ? control.restoredVerdict : undefined;
if (verdict !== undefined) {
  setTimeout(() => {
    const reason = verdict === 'failed' ? 'test' : null;
    note('verdict.json', 'tinnox-player-verdict', { critical: [], release: self, result: verdict, reason });
    say('verdict', { result: verdict });
  }, control.verdictAfterMs ?? 50);
}
if (control.exitAfterMs !== undefined) {
  setTimeout(() => {
    say('exiting');
    process.exit(control.exitCode ?? 1);
  }, control.exitAfterMs);
}
if (control.hangAfterMs !== undefined) {
  setTimeout(() => {
    answering = false;
    say('hanging');
  }, control.hangAfterMs);
}
process.on('SIGTERM', () => {
  if (control.ignoreSigterm === true) {
    say('sigterm_ignored');
    return;
  }
  say('stopping');
  process.exit(0);
});
`;

export const FAKE_FILES = {
  'bundle/index.html': '<!doctype html><title>fake</title>',
  'supervisor/main.js': FAKE_SUPERVISOR,
  'supervisor/package.json': '{"type":"module"}\n',
};

export interface FakeControl {
  readonly listen?: boolean;
  readonly exitAfterMs?: number;
  readonly exitCode?: number;
  readonly hangAfterMs?: number;
  readonly ignoreSigterm?: boolean;
  readonly trialVerdict?: 'confirmed' | 'failed' | 'inconclusive';
  readonly restoredVerdict?: 'confirmed' | 'failed' | 'inconclusive';
  readonly verdictAfterMs?: number;
}

/** Limits short enough that the whole process suite runs in well under a minute. */
export const FAST_LIMITS: TestLimits = {
  healthIntervalMs: 100,
  healthTimeoutMs: 200,
  hangAfterMs: 800,
  killGraceMs: 300,
  verdictPollMs: 50,
  startGapMs: 50,
  startGapMaxMs: 400,
  trialExitGraceMs: 100,
  verdictLimitMs: 2_000,
  healthyWithinMs: 1_000,
  demoteWindowMs: 2_000,
  writeRetryMs: 200,
};

export interface Rig {
  /** The temporary directory: remove it after the test. */
  readonly dir: string;
  readonly dataRoot: string;
  readonly releasesDir: string;
  readonly updateDir: string;
  readonly playerDir: string;
  readonly trustDir: string;
  readonly factoryDir: string;
  readonly trust: Trust;
  readonly port: number;
}

const handedOut = new Set<number>();

/**
 * A port nothing listens on right now, and one no other server or connection of the test is
 * given before its process binds it: below the ephemeral ranges (Linux from 32768, macOS from
 * 49152), where `listen(0)` and outgoing connections take theirs, and never twice in a process.
 * A port from `listen(0)`, closed and handed on, was taken in between in CI (EADDRINUSE at every
 * start of a supervisor, CMS-42).
 */
export async function freePort(): Promise<number> {
  for (;;) {
    const port = randomInt(20_000, 32_000);
    if (handedOut.has(port)) continue;
    handedOut.add(port);
    const probe = createServer();
    const free = await new Promise<boolean>((resolve) => {
      probe.once('error', () => resolve(false));
      probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
    });
    if (free) return port;
  }
}

/** The state levels of a release's manifest. */
export interface StateLevels {
  readonly reads: readonly number[];
  readonly writes: number;
}

/**
 * A data root with its three directories, a trust directory (three roots, one of them a
 * development root, so the test limits apply; key set version 1) and an unsigned factory release
 * of sequence 1, on the state levels of this build unless others are given.
 */
export async function makeRig(factoryState?: StateLevels): Promise<Rig> {
  const dir = await mkdtemp(join(tmpdir(), 'launcher-'));
  const dataRoot = join(dir, 'data');
  const trustDir = join(dir, 'trust');
  for (const path of [dataRoot, trustDir]) await mkdir(path);
  for (const name of ['releases', 'update', 'player']) await mkdir(join(dataRoot, name));
  const trust = makeTrust();
  const [, , development] = trust.rootKeys;
  if (development === undefined) throw new Error('makeTrust gives three roots');
  await writeFile(join(trustDir, 'roots.json'), rootsJson(trust.rootKeys, 2, [development]));
  await writeFile(join(trustDir, 'keyset.json'), trust.keySetBytes);
  const factory = await writeReleaseTree(dir, {
    signers: [],
    files: FAKE_FILES,
    manifest: releaseManifest(FAKE_FILES, {
      sequence: 1,
      minSequence: 1,
      ...(factoryState === undefined ? {} : { state: factoryState }),
    }),
    name: 'factory',
  });
  return {
    dir,
    dataRoot,
    releasesDir: join(dataRoot, 'releases'),
    updateDir: join(dataRoot, 'update'),
    playerDir: join(dataRoot, 'player'),
    trustDir,
    factoryDir: factory.dir,
    trust,
    port: await freePort(),
  };
}

export interface Installed {
  readonly key: ReleaseKey;
  /** The directory's name: `<sequence>-<hash12>`. */
  readonly id: string;
  readonly dir: string;
}

/** A release of the fake supervisor, signed by `signer` (the rig's release key by default). */
export async function install(
  rig: Rig,
  sequence: number,
  options: {
    readonly signer?: TestKey;
    readonly minSequence?: number;
    readonly state?: StateLevels;
  } = {},
): Promise<Installed> {
  const manifest = releaseManifest(FAKE_FILES, {
    sequence,
    minSequence: options.minSequence ?? 1,
    ...(options.state === undefined ? {} : { state: options.state }),
  });
  const tree = await writeReleaseTree(rig.releasesDir, {
    signers: [options.signer ?? rig.trust.releaseKey],
    files: FAKE_FILES,
    manifest,
  });
  return {
    key: { sequence, manifestHash: tree.manifestHash },
    id: releaseDirectoryName(sequence, tree.manifestHash),
    dir: tree.dir,
  };
}

/** A data key set of `version` signed by two roots, with these key records. */
export async function writeDataKeySet(
  rig: Rig,
  version: number,
  keys: Parameters<typeof keySetBody>[0]['keys'],
  extra?: Parameters<typeof keySetBody>[0]['extra'],
): Promise<void> {
  const [first, second] = rig.trust.rootKeys;
  if (first === undefined || second === undefined) throw new Error('makeTrust gives three roots');
  await writeFile(
    join(rig.updateDir, 'keyset.json'),
    signKeySet(keySetBody({ version, keys, ...(extra === undefined ? {} : { extra }) }), [
      first,
      second,
    ]),
  );
}

/** A selection on level 1 with these releases, and marks with `confirmed` as confirmed. */
export async function writeState(
  rig: Rig,
  selection: Partial<Selection>,
  confirmed: readonly ReleaseKey[],
): Promise<void> {
  await writeSelection(rig.updateDir, { ...EMPTY_SELECTION, level: 1, ...selection });
  const marks: Marks = {
    floor: 1,
    confirmed: confirmed.map((release) => ({ release, minSequence: 1 })),
    bad: [],
    level: selection.level ?? 1,
  };
  await writeMarks(rig.updateDir, marks);
}

export async function control(rig: Rig, byRelease: Record<string, FakeControl>): Promise<void> {
  await writeFile(join(rig.playerDir, 'fake-control.json'), JSON.stringify(byRelease));
}

/** Makes the running fake ask for a trial of `key` (step S1). */
export async function ask(rig: Rig, key: ReleaseKey): Promise<void> {
  const temp = join(rig.playerDir, 'fake-ask.json.tmp');
  await writeFile(temp, JSON.stringify(key));
  await rename(temp, join(rig.playerDir, 'fake-ask.json'));
}

/** What a fake wrote at its start: its environment and working directory. */
export async function fakeStart(
  rig: Rig,
  pid: number,
): Promise<{ env: Record<string, string>; cwd: string }> {
  const parsed: unknown = JSON.parse(
    await readFile(join(rig.playerDir, `fake-env-${pid}.json`), 'utf8'),
  );
  if (!isLine(parsed) || !isLine(parsed['env']) || typeof parsed['cwd'] !== 'string') {
    throw new Error('the fake wrote its start in another form');
  }
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(parsed['env'])) {
    if (typeof value === 'string') env[name] = value;
  }
  return { env, cwd: parsed['cwd'] };
}

/** One line of the launcher's stdout (its own events, and the fakes' lines with `fake`). */
export type Line = Readonly<Record<string, unknown>>;

const isLine = (value: unknown): value is Line =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export interface Launched {
  readonly lines: Line[];
  readonly exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  /** The first line, from the start of the run, that `match` accepts. */
  waitFor(match: (line: Line) => boolean, what: string): Promise<Line>;
  /** The index of the first line `match` accepts, or -1. */
  indexOf(match: (line: Line) => boolean): number;
  signal(signal: NodeJS.Signals): void;
}

export const event =
  (name: string, fields: Record<string, unknown> = {}) =>
  (line: Line): boolean =>
    line['event'] === name && Object.entries(fields).every(([key, value]) => line[key] === value);

export const fake =
  (name: string, id: string, fields: Record<string, unknown> = {}) =>
  (line: Line): boolean =>
    line['fake'] === name &&
    line['id'] === id &&
    Object.entries(fields).every(([key, value]) => line[key] === value);

/** Starts the launcher on the rig, as the unit would, with the test limits. */
export function launch(
  rig: Rig,
  options: { readonly limits?: TestLimits; readonly env?: Record<string, string> } = {},
): Launched {
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', MAIN], {
    env: {
      PATH: process.env['PATH'] ?? '',
      NODE_COMPILE_CACHE: join(tmpdir(), 'tinnox-launcher-test-compile-cache'),
      TINNOX_LAUNCHER_DATA_ROOT: rig.dataRoot,
      TINNOX_LAUNCHER_TRUST_DIR: rig.trustDir,
      TINNOX_LAUNCHER_FACTORY_DIR: rig.factoryDir,
      TINNOX_LAUNCHER_PRODUCT: 'player-device-linux',
      TINNOX_LAUNCHER_ENVIRONMENT: 'https://api.example.test',
      TINNOX_LAUNCHER_TEST_LIMITS: JSON.stringify(options.limits ?? FAST_LIMITS),
      TINNOX_SUPERVISOR_PORT: String(rig.port),
      ...options.env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const lines: Line[] = [];
  const waiting: { match: (line: Line) => boolean; resolve: (line: Line) => void }[] = [];
  let buffered = '';
  let errors = '';
  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', (chunk: string) => {
    errors += chunk;
  });
  child.stdout?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: string) => {
    buffered += chunk;
    for (let end = buffered.indexOf('\n'); end !== -1; end = buffered.indexOf('\n')) {
      const text = buffered.slice(0, end);
      buffered = buffered.slice(end + 1);
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
      const line: Line = isLine(parsed) ? parsed : { text };
      lines.push(line);
      for (const wait of [...waiting]) {
        if (wait.match(line)) {
          waiting.splice(waiting.indexOf(wait), 1);
          wait.resolve(line);
        }
      }
    }
  });
  // 'close' waits for every holder of the stdout pipe, and a supervisor orphaned by a SIGKILL of
  // the launcher holds it: after the exit, the lines get a moment to arrive and no more.
  const exited: Launched['exited'] = new Promise((resolve) => {
    child.once('close', (code, signal) => resolve({ code, signal }));
    child.once('exit', (code, signal) => setTimeout(() => resolve({ code, signal }), 500));
  });
  const dump = () =>
    `${lines.map((line) => JSON.stringify(line)).join('\n')}${errors === '' ? '' : `\nstderr: ${errors}`}`;
  return {
    lines,
    exited,
    indexOf: (match) => lines.findIndex(match),
    waitFor: (match, what) => {
      const seen = lines.find(match);
      if (seen !== undefined) return Promise.resolve(seen);
      return new Promise<Line>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`no ${what} within 10 s:\n${dump()}`)),
          10_000,
        );
        waiting.push({
          match,
          resolve: (line) => {
            clearTimeout(timer);
            resolve(line);
          },
        });
      });
    },
    signal: (signal) => {
      child.kill(signal);
    },
  };
}
