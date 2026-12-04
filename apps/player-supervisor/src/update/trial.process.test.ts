// The trial as the device runs it (docs/linux-player-update-design.md, section 10, the process
// tests): a real launcher (`node src/launcher/main.ts`), the real supervisor built once by esbuild
// with the release builder's options into signed releases, a fake file host and API
// (fake-host.test-support.ts), and a fake page in this process. The page loads its bundle's
// release-info.json, as the device build does (piece 9), sends alive reports with that sequence
// and the local headers, and loads the bundle again each time the browser restart command (a
// marker file the supervisor touches) runs. Limits are shortened by the launcher's test
// configuration, which it takes because the trust directory holds a development root.
//
// Step S1 is done by the test (a hard link of the state file and request.json, as the schedule's
// requestTrial writes them), then the running supervisor is stopped with SIGTERM: the schedule
// asks only inside the night window with a fresh pointer, which no test can wait for.
//
// What this does not show: Chromium (the page is a script), systemd, the Pi's speed and a real
// time zone.
import { execFileSync, spawnSync } from 'node:child_process';
import { link, mkdtemp, readFile, rm, stat, writeFile, mkdir } from 'node:fs/promises';
import { request, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RegistrationRecord } from '@tinnox/player-state';
import type { AliveState } from '@tinnox/player-state/alive-route';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { FileStateStore, STATE_DIR_NAME } from '../file-state-store.ts';
import { encodeStateFile, STATE_FILE } from '../state-file.ts';
import {
  control,
  event,
  FAKE_FILES,
  fake,
  freePort,
  launch,
  makeRig,
  writeState,
  type FakeControl,
  type Launched,
  type Rig,
} from '../launcher/launcher.test-support.ts';
import type { TestLimits } from '../launcher/config.ts';
import { startFakeHost, type FakeHost } from './fake-host.test-support.ts';
import { writeRequest } from './notes.ts';
import { releaseConfigBytes } from './release-config.ts';
import {
  keySetBody,
  releaseManifest,
  signKeySet,
  TEST_PRODUCT,
  writeReleaseTree,
  type TestFiles,
} from './release.test-support.ts';
import { releaseDirectoryName } from './release.ts';
import { BEFORE_TRIAL_FILE } from './schedule.ts';
import { readMarks, readSelection } from './selection-files.ts';
import type { Baseline, ReleaseKey } from './selection.ts';

const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

/**
 * The release builder's esbuild options (SUPERVISOR_ESBUILD_FLAGS of scripts/player-release/
 * build.ts, which an app may not import): held equal to build-device-app.sh below, as the builder's
 * own test holds its copy.
 */
const ESBUILD_FLAGS = [
  '--bundle',
  '--platform=node',
  '--format=esm',
  '--target=node20.19',
  '--charset=utf8',
  '--legal-comments=inline',
  '--log-level=warning',
];

/** Long enough for a real supervisor to start and four reports to arrive; short for a suite. */
const LIMITS: TestLimits = {
  healthIntervalMs: 100,
  healthTimeoutMs: 1_000,
  hangAfterMs: 2_000,
  killGraceMs: 1_000,
  verdictPollMs: 50,
  startGapMs: 50,
  startGapMaxMs: 400,
  trialExitGraceMs: 100,
  verdictLimitMs: 6_000,
  healthyWithinMs: 4_000,
  demoteWindowMs: 60_000,
  writeRetryMs: 200,
};

const REG: RegistrationRecord = {
  registrationId: '7e0f8d55-0d0b-4d0e-8b53-0f7f2b1c2a02',
  orgId: '5c0f6a11-9d57-4a36-8a9e-2d1e4c7b3a03',
  deviceToken: 'K'.repeat(43),
  display: {
    id: '0b5d7c1e-3f0a-4c58-9a51-6f2f6f3d9a01',
    name: 'lobby',
    canvas: { width: 1920, height: 1080 },
    contentRect: null,
  },
  pairedAt: '2026-11-14T00:00:00.000Z',
  revokedAt: null,
};

const PAIRED_PLAYING: Baseline = {
  registration: { stored: true, id: REG.registrationId },
  publication: { stored: false },
  alive: 'playing',
  unreadable: [],
};

let built: string;
let buildDir: string;

beforeAll(async () => {
  const script = await readFile(join(REPO_ROOT, 'infra/player-image/build-device-app.sh'), 'utf8');
  expect(script.replace(/\s*\\\n\s*/g, ' ')).toContain(ESBUILD_FLAGS.join(' '));
  buildDir = await mkdtemp(join(tmpdir(), 'trial-build-'));
  const outfile = join(buildDir, 'main.js');
  const run = spawnSync(
    join(REPO_ROOT, 'node_modules/.bin/esbuild'),
    ['apps/player-supervisor/src/main.ts', ...ESBUILD_FLAGS, `--outfile=${outfile}`],
    { cwd: REPO_ROOT, encoding: 'utf8' },
  );
  expect(run.status, run.stderr).toBe(0);
  built = await readFile(outfile, 'utf8');
});

afterAll(async () => {
  await rm(buildDir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------------------------
// The rig.

interface Device {
  readonly rig: Rig;
  readonly host: FakeHost;
  /** The API origin: the device's environment, and the environment releases are signed for. */
  readonly apiOrigin: string;
  /** The file the browser restart command touches. */
  readonly marker: string;
}

interface Installed {
  readonly key: ReleaseKey;
  readonly id: string;
  readonly dir: string;
}

const devices: Device[] = [];
const launchedAll: Launched[] = [];
const pages: FakePage[] = [];

afterEach(async () => {
  for (const page of pages.splice(0)) page.stop();
  for (const launched of launchedAll.splice(0)) {
    launched.signal('SIGKILL');
    await launched.exited;
  }
  for (const device of devices.splice(0)) {
    // A supervisor left behind by the SIGKILL above.
    for (const pid of supervisorPids(device.rig.releasesDir)) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // Already gone.
      }
    }
    await device.host.close();
    await rm(device.rig.dir, { recursive: true, force: true });
  }
});

/** The rig of piece 3, with a key set for this API origin and a paired state. */
async function device(options: { readonly apiReachable?: boolean } = {}): Promise<Device> {
  const rig = await makeRig();
  const host = await startFakeHost();
  const apiOrigin =
    options.apiReachable === false ? `http://127.0.0.1:${await freePort()}` : host.apiOrigin;
  const [first, second] = rig.trust.rootKeys;
  if (first === undefined || second === undefined) throw new Error('makeTrust gives three roots');
  await writeFile(
    join(rig.trustDir, 'keyset.json'),
    signKeySet(
      keySetBody({ version: 1, keys: [{ key: rig.trust.releaseKey, environments: [apiOrigin] }] }),
      [first, second],
    ),
  );
  const store = await FileStateStore.open(join(rig.playerDir, STATE_DIR_NAME), {
    log: () => undefined,
  });
  await store.replaceRegistration(REG);
  await store.close();
  const made = { rig, host, apiOrigin, marker: join(rig.dir, 'browser-restarted') };
  devices.push(made);
  return made;
}

/** A signed release of the real supervisor, published on the file host. */
async function installReal(on: Device, sequence: number): Promise<Installed> {
  const files: TestFiles = {
    'bundle/index.html': '<!doctype html><title>player</title>',
    'bundle/release-info.json': `${JSON.stringify({ sequence })}\n`,
    'supervisor/main.js': built,
    'supervisor/package.json': '{"type":"module"}\n',
    'supervisor/release-config.json': releaseConfigBytes(on.host.fileBase) ?? '',
  };
  return installFiles(on, sequence, files);
}

/** A signed release of piece 3's fake supervisor. */
const installFake = (on: Device, sequence: number) => installFiles(on, sequence, FAKE_FILES);

async function installFiles(on: Device, sequence: number, files: TestFiles): Promise<Installed> {
  const manifest = releaseManifest(files, {
    sequence,
    minSequence: 1,
    environment: on.apiOrigin,
  });
  const tree = await writeReleaseTree(on.rig.releasesDir, {
    signers: [on.rig.trust.releaseKey],
    files,
    manifest,
  });
  // The file host's copy, which rule 3 compares with the one on the disk.
  const published = on.host.pathOf(TEST_PRODUCT, String(sequence));
  await mkdir(published, { recursive: true });
  await writeFile(join(published, 'release.json'), tree.releaseFile);
  return {
    key: { sequence, manifestHash: tree.manifestHash },
    id: releaseDirectoryName(sequence, tree.manifestHash),
    dir: tree.dir,
  };
}

function start(on: Device): Launched {
  const launched = launch(on.rig, {
    limits: LIMITS,
    env: {
      TINNOX_LAUNCHER_ENVIRONMENT: on.apiOrigin,
      // The restart takes a moment, so the start gate is seen; then the page loads again.
      TINNOX_SUPERVISOR_RESTART_BROWSER_COMMAND: JSON.stringify([
        '/bin/sh',
        '-c',
        `sleep 0.4; /usr/bin/touch '${on.marker}'`,
      ]),
    },
  });
  launchedAll.push(launched);
  return launched;
}

/** The process ids of the supervisors running from releases under `releasesDir`. */
function supervisorPids(releasesDir: string): number[] {
  const out = execFileSync('ps', ['-A', '-o', 'pid=,args='], { encoding: 'utf8' });
  return out
    .split('\n')
    .filter((line) => line.includes(`${releasesDir}/`) && line.includes('/supervisor/main.js'))
    .map((line) => Number(line.trim().split(/\s+/)[0]));
}

/**
 * Step S1 as requestTrial writes it, then the running supervisor stops: the launcher reads the
 * request at its end.
 */
async function askForTrial(on: Device, launched: Launched, trial: Installed): Promise<void> {
  const stateDir = join(on.rig.playerDir, STATE_DIR_NAME);
  await link(join(stateDir, STATE_FILE), join(stateDir, BEFORE_TRIAL_FILE));
  await writeRequest(on.rig.updateDir, { release: trial.key, baseline: PAIRED_PLAYING });
  const pids = supervisorPids(on.rig.releasesDir);
  expect(pids).toHaveLength(1);
  process.kill(pids[0] ?? 0, 'SIGTERM');
  await launched.waitFor(event('trial_started', { sequence: trial.key.sequence }), 'the trial');
}

// ---------------------------------------------------------------------------------------------
// The fake page.

type Behaviour = (sequence: number) => { state: AliveState; reason?: 'nothing_due' } | null;

interface Sent {
  readonly sequence: number;
  readonly status: number;
}

/**
 * The browser and the device player in it: loads release-info.json at its start and after each
 * browser restart (the marker), and reports every 100 ms what `behave` says for its sequence. A
 * reload comes `staleMs` after the restart, so a report of the old page reaches the new supervisor.
 */
class FakePage {
  readonly sent: Sent[] = [];
  #sequence: number | null = null;
  #loadedMarker: number | null = null;
  #timer: ReturnType<typeof setInterval>;
  #busy = false;
  #restartSeen: number | null = null;
  readonly port: number;
  readonly marker: string;
  readonly behave: Behaviour;
  readonly staleMs: number;

  constructor(port: number, marker: string, behave: Behaviour, staleMs = 250) {
    this.port = port;
    this.marker = marker;
    this.behave = behave;
    this.staleMs = staleMs;
    this.#timer = setInterval(() => void this.#tick(), 100);
    pages.push(this);
  }

  stop(): void {
    clearInterval(this.#timer);
  }

  async #tick(): Promise<void> {
    if (this.#busy) return;
    this.#busy = true;
    try {
      const marker = await stat(this.marker).then(
        (info) => info.mtimeMs,
        () => null,
      );
      if (this.#sequence === null || marker !== this.#loadedMarker) {
        this.#restartSeen ??= Date.now();
        if (this.#sequence === null || Date.now() - this.#restartSeen >= this.staleMs) {
          const info = await this.#call('GET', '/release-info.json', null);
          if (info?.status === 200) {
            this.#sequence = (JSON.parse(info.body) as { sequence: number }).sequence;
            this.#loadedMarker = marker;
            this.#restartSeen = null;
          }
        }
      }
      const sequence = this.#sequence;
      if (sequence === null) return;
      const report = this.behave(sequence);
      if (report === null) return;
      const answer = await this.#call('POST', '/local/alive', { ...report, sequence });
      if (answer !== null) this.sent.push({ sequence, status: answer.status });
    } finally {
      this.#busy = false;
    }
  }

  #call(
    method: string,
    path: string,
    body: unknown,
  ): Promise<{ status: number; body: string } | null> {
    return new Promise((resolve) => {
      const text = body === null ? '' : JSON.stringify(body);
      const req = request(
        {
          host: '127.0.0.1',
          port: this.port,
          path,
          method,
          agent: false,
          headers:
            body === null
              ? {}
              : {
                  'content-type': 'application/json',
                  'content-length': Buffer.byteLength(text),
                  'x-tinnox-local': '1',
                },
        },
        (res: IncomingMessage) => {
          let received = '';
          res.setEncoding('utf8');
          res.on('data', (chunk: string) => (received += chunk));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body: received }));
        },
      );
      req.on('error', () => resolve(null));
      req.setTimeout(1_000, () => req.destroy());
      req.end(text);
    });
  }
}

const playing: Behaviour = () => ({ state: 'playing' });

/** Release 12 (real) current and confirmed, the launcher running it, and a page on it. */
async function running12(
  on: Device,
  behave: Behaviour,
): Promise<{ r12: Installed; launched: Launched; page: FakePage }> {
  const r12 = await installReal(on, 12);
  await writeState(on.rig, { current: r12.key }, [r12.key]);
  const launched = start(on);
  await launched.waitFor(event('watchdog_started'), 'release 12 running');
  const page = new FakePage(on.rig.port, on.marker, behave);
  // The page runs on release 12 before anything is asked.
  await until(
    () => page.sent.some((s) => s.sequence === 12 && s.status === 200),
    () =>
      `reports of 12: ${JSON.stringify(page.sent)}\n${launched.lines.map((l) => JSON.stringify(l)).join('\n')}`,
  );
  return { r12, launched, page };
}

async function until(holds: () => boolean, what: () => string): Promise<void> {
  for (let waited = 0; !holds(); waited += 50) {
    if (waited > 10_000) throw new Error(`no ${what()} within 10 s`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function stateRegistration(on: Device): Promise<RegistrationRecord | null> {
  const store = await FileStateStore.open(join(on.rig.playerDir, STATE_DIR_NAME), {
    log: () => undefined,
  });
  try {
    return await store.getRegistration();
  } finally {
    await store.close();
  }
}

const marked = async (on: Device) => (await readMarks(on.rig.updateDir)).marks;
const selected = async (on: Device) => (await readSelection(on.rig.updateDir)).selection;

// ---------------------------------------------------------------------------------------------

describe('a trial with the real supervisor', { timeout: 30_000 }, () => {
  it('is confirmed: the start gate, the 409 to the old page, four reports, the API and the file host', async () => {
    const on = await device();
    const { r12, launched, page } = await running12(on, playing);
    const r13 = await installReal(on, 13);
    await askForTrial(on, launched, r13);

    await launched.waitFor(event('update_verdict', { result: 'confirmed' }), 'the verdict');
    await launched.waitFor(event('trial_confirmed', { sequence: 13 }), 'the confirmation');
    expect((await selected(on))?.current).toEqual(r13.key);
    expect((await selected(on))?.previous).toEqual(r12.key);
    expect((await marked(on))?.confirmed.map((c) => c.release.sequence)).toContain(13);
    // The rules it was judged on, and rule 3's two answers.
    expect(
      launched.indexOf(event('update_judging', { judge: 'trial', row: 'paired_playing' })),
    ).not.toBe(-1);
    expect(launched.indexOf(event('update_judge_answered', { answer: 'not_offered' }))).not.toBe(
      -1,
    );
    expect(launched.indexOf(event('update_judge_file_host', { check: 'verified' }))).not.toBe(-1);
    // The old page's reports were held at the gate (503), then answered 409 by the new release.
    const fromOld = page.sent.filter((s) => s.sequence === 12).map((s) => s.status);
    expect(fromOld).toContain(503);
    expect(fromOld).toContain(409);
    expect(
      page.sent.filter((s) => s.sequence === 13 && s.status === 200).length,
    ).toBeGreaterThanOrEqual(4);
    // The confirmed trial removed its copy of the state; the registration is as it was.
    await launched.waitFor(
      event('update_state_copy_removed', { reason: 'confirmed' }),
      'the copy removed',
    );
    expect(await stateRegistration(on)).toEqual(REG);
  });

  it('fails a bundle that never reports, and the restored release, confirming, marks it bad', async () => {
    const on = await device();
    const { launched, page } = await running12(on, (sequence) =>
      sequence === 13 ? null : { state: 'playing' },
    );
    const r13 = await installReal(on, 13);
    await askForTrial(on, launched, r13);

    await launched.waitFor(
      event('update_verdict', { judge: 'trial', result: 'failed', reason: 'no_reports' }),
      'the failed verdict',
    );
    await launched.waitFor(event('trial_failed', { sequence: 13 }), 'the rollback');
    await launched.waitFor(
      event('update_verdict', { judge: 'restored', result: 'confirmed' }),
      "the restored release's verdict",
    );
    await launched.waitFor(event('release_marked_bad', { sequence: 13 }), 'release 13 marked bad');
    expect((await marked(on))?.bad.map((b) => b.sequence)).toEqual([13]);
    expect(page.sent.some((s) => s.sequence === 12 && s.status === 200)).toBe(true);
  });

  it('fails the pairing screen on a paired device at once', async () => {
    const on = await device();
    const { launched } = await running12(on, (sequence) =>
      sequence === 13 ? { state: 'unpaired' } : { state: 'playing' },
    );
    const r13 = await installReal(on, 13);
    await askForTrial(on, launched, r13);
    await launched.waitFor(
      event('update_verdict', { judge: 'trial', result: 'failed', reason: 'unpaired' }),
      'the failed verdict',
    );
    await launched.waitFor(event('release_marked_bad', { sequence: 13 }), 'release 13 marked bad');
    expect(await stateRegistration(on)).toEqual(REG);
  });

  it('fails a page that reports revoked when the API did not refuse the token', async () => {
    const on = await device();
    const { launched } = await running12(on, (sequence) =>
      sequence === 13 ? { state: 'revoked' } : { state: 'playing' },
    );
    const r13 = await installReal(on, 13);
    await askForTrial(on, launched, r13);
    await launched.waitFor(event('update_judge_answered', { answer: 'not_offered' }), 'the API');
    await launched.waitFor(
      event('update_verdict', { judge: 'trial', result: 'failed', reason: 'revoked' }),
      'the failed verdict',
    );
    await launched.waitFor(event('trial_failed', { sequence: 13 }), 'the rollback');
  });

  it('is inconclusive when the network drops: a deferral, nothing marked bad', async () => {
    const on = await device({ apiReachable: false });
    const { launched } = await running12(on, playing);
    const r13 = await installReal(on, 13);
    await askForTrial(on, launched, r13);
    await launched.waitFor(
      event('update_verdict', { judge: 'trial', result: 'inconclusive' }),
      'the verdict',
    );
    await launched.waitFor(event('trial_inconclusive', { sequence: 13 }), 'the rollback');
    await launched.waitFor(event('watchdog_started'), 'release 12 again');
    const selection = await selected(on);
    expect(selection?.counts.find((c) => c.release.sequence === 13)?.deferrals).toBe(1);
    expect((await marked(on))?.bad).toEqual([]);
  });
});

describe(
  'a trial supervisor that cannot run, and the real restored release',
  { timeout: 30_000 },
  () => {
    async function withFakeTrial(fakeControl: FakeControl, lostRegistration: boolean) {
      const on = await device();
      const { launched } = await running12(on, playing);
      const r13 = await installFake(on, 13);
      await control(on.rig, { [r13.id]: fakeControl });
      await askForTrial(on, launched, r13);
      await launched.waitFor(fake('started', r13.id, { judge: 'trial' }), 'the trial child');
      if (lostRegistration) {
        // What a trial's build could leave: the state without the registration, by a write that
        // keeps the copy (a new file renamed over state.json).
        const stateDir = join(on.rig.playerDir, STATE_DIR_NAME);
        await writeFile(join(stateDir, 'state.json.new'), encodeStateFile({}), { mode: 0o600 });
        execFileSync('mv', [join(stateDir, 'state.json.new'), join(stateDir, STATE_FILE)]);
      }
      return { on, launched, r13 };
    }

    it('rolls back a supervisor that exits at start, puts the registration back, and marks it bad', async () => {
      const { on, launched } = await withFakeTrial({ exitAfterMs: 0 }, true);
      await launched.waitFor(
        event('trial_failed', { sequence: 13, reason: 'exited' }),
        'the rollback',
      );
      await launched.waitFor(
        event('update_registration_put_back', { reason: 'gone' }),
        'the registration put back',
      );
      await launched.waitFor(
        event('update_verdict', { judge: 'restored', result: 'confirmed' }),
        "the restored release's verdict",
      );
      await launched.waitFor(
        event('release_marked_bad', { sequence: 13 }),
        'release 13 marked bad',
      );
      expect(await stateRegistration(on)).toEqual(REG);
    });

    it('rolls back a supervisor that hangs, and marks it bad once the restored release is healthy', async () => {
      const { launched } = await withFakeTrial({ hangAfterMs: 0, ignoreSigterm: true }, false);
      await launched.waitFor(event('child_hung'), 'the hang');
      await launched.waitFor(
        event('trial_failed', { sequence: 13, reason: 'hung' }),
        'the rollback',
      );
      await launched.waitFor(
        event('update_verdict', { judge: 'restored', result: 'confirmed' }),
        "the restored release's verdict",
      );
      await launched.waitFor(
        event('release_marked_bad', { sequence: 13 }),
        'release 13 marked bad',
      );
    });
  },
);
