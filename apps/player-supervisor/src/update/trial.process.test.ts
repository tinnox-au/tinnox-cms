// The trial as the device runs it (docs/linux-player-update-design.md, section 10, the process
// tests): a real launcher (`node src/launcher/main.ts`), the real supervisor built once by esbuild
// with the release builder's options into signed releases, a fake file host and API
// (fake-host.test-support.ts; the API answers a pointer, as it does to every device a trial of all
// three rules runs on), and a fake page in this process. The page loads its bundle's index.html
// and takes the release's sequence from its meta element, as the device build does,
// sends alive reports with that sequence and the local headers, and loads the page again each time
// the browser restart command runs.
// That command only touches a marker file and returns at once, as the device's does (a path unit
// restarts the browser after it): the start gate lasts milliseconds, and what keeps the old page's
// reports out is the sequence check (409). Limits are shortened by the launcher's test
// configuration, which it takes because the trust directory holds a development root.
//
// Step S1 is done by the test (a hard link of the state file and request.json, as the schedule's
// requestTrial writes them), then the running supervisor is stopped with SIGTERM: the schedule
// asks only inside the night window with a fresh pointer, which no test can wait for.
//
// What this does not show: Chromium (the page is a script), systemd, the Pi's speed and a real
// time zone.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmod,
  link,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { request, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RegistrationRecord } from '@tinnox/player-state';
import type { AliveState } from '@tinnox/player-state/alive-route';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { STATE_ROUTES } from '@tinnox/player-state/state-routes';
import { readReleaseMeta, RELEASE_META_NAME } from '@tinnox/player-state/update-route';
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
  writeDataKeySet,
  writeState,
  type FakeControl,
  type Launched,
  type Rig,
} from '../launcher/launcher.test-support.ts';
import type { TestLimits } from '../launcher/config.ts';
import { startFakeHost, type FakeHost } from './fake-host.test-support.ts';
import { writeRequest } from './notes.ts';
import { buildSupervisor, killSupervisors, supervisorPids } from './process.test-support.ts';
import { releaseConfigBytes } from './release-config.ts';
import {
  keySetBody,
  makeKey,
  manifestHashOf,
  releaseManifest,
  signKeySet,
  signRelease,
  TEST_PRODUCT,
  writeReleaseTree,
  type TestFiles,
} from './release.test-support.ts';
import { releaseDirectoryName } from './release.ts';
import { BEFORE_TRIAL_FILE } from './trial-request.ts';
import { readMarks, readSelection } from './selection-files.ts';
import { HOLDING_PAGE } from './repair.ts';
import {
  CANNOT_READ,
  changeReleaseFile,
  NEVER_REPAIRED,
  readsAsRoot,
  replaceReleaseFile,
  withSignatureChanged,
} from './stage.test-support.ts';
import type { Baseline, ReleaseKey } from './selection.ts';

/** The release's meta element in a page, as a browser would find it. */
const META = new RegExp(`<meta name="${RELEASE_META_NAME}" content="([^"]*)"`);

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
  buildDir = await mkdtemp(join(tmpdir(), 'trial-build-'));
  built = await buildSupervisor(buildDir);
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
    // A supervisor left behind by the SIGKILL above (a release's, or the factory release's).
    killSupervisors(device.rig.dir);
    await device.host.close();
    // A test may have left a release directory that cannot be listed, which `rm` does not delete.
    for (const name of await readdir(device.rig.releasesDir).catch(() => [])) {
      await chmod(join(device.rig.releasesDir, name), 0o700).catch(() => undefined);
    }
    await rm(device.rig.dir, { recursive: true, force: true });
  }
});

/** The rig of the launcher's tests, with a key set for this API origin and a paired state. */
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
  // The API takes the token and offers nothing new.
  host.offer(null);
  const made = { rig, host, apiOrigin, marker: join(rig.dir, 'browser-restarted') };
  devices.push(made);
  return made;
}

/** The files of a release of the real supervisor. */
const realFiles = (on: Device, sequence: number, supervisor = built): TestFiles => ({
  // As the release builder writes it (scripts/player-release/build.ts, withReleaseMeta).
  'bundle/index.html': `<!doctype html><meta name="${RELEASE_META_NAME}" content="${String(sequence)}" /><title>player</title>`,
  'supervisor/main.js': supervisor,
  'supervisor/package.json': '{"type":"module"}\n',
  'supervisor/release-config.json': releaseConfigBytes(on.host.fileBase) ?? '',
});

/** A signed release of the real supervisor, published on the file host. */
const installReal = (on: Device, sequence: number) =>
  installFiles(on, sequence, realFiles(on, sequence));

/** A signed release of the fake supervisor of the launcher's tests. */
const installFake = (on: Device, sequence: number, fields: Record<string, unknown> = {}) =>
  installFiles(on, sequence, FAKE_FILES, fields);

async function installFiles(
  on: Device,
  sequence: number,
  files: TestFiles,
  fields: Record<string, unknown> = {},
): Promise<Installed> {
  const manifest = releaseManifest(files, {
    sequence,
    minSequence: 1,
    environment: on.apiOrigin,
    ...fields,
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

function start(on: Device, env: Record<string, string> = {}): Launched {
  const launched = launch(on.rig, {
    limits: LIMITS,
    env: {
      TINNOX_LAUNCHER_ENVIRONMENT: on.apiOrigin,
      // As on the device: the command returns at once; the page loads again after it.
      TINNOX_SUPERVISOR_RESTART_BROWSER_COMMAND: JSON.stringify(['/usr/bin/touch', on.marker]),
      ...env,
    },
  });
  launchedAll.push(launched);
  return launched;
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
 * The browser and the device player in it: loads its page at its start and after each browser
 * restart (the marker), takes the sequence from the page's meta element, and reports every 100 ms what `behave` says for its sequence. A
 * reload comes `staleMs` after the restart, so a report of the old page reaches the new supervisor.
 * On the page of `revokeOn` it first marks the registration revoked through the state route, as
 * the device player does on any 401 of the API (apps/player-web/src/app.ts).
 */
class FakePage {
  readonly sent: Sent[] = [];
  #sequence: number | null = null;
  #loadedMarker: number | null = null;
  #timer: ReturnType<typeof setInterval>;
  #busy = false;
  #restartSeen: number | null = null;
  #revoked = false;
  readonly port: number;
  readonly marker: string;
  readonly behave: Behaviour;
  readonly staleMs: number;
  readonly revokeOn: number | null;

  constructor(
    port: number,
    marker: string,
    behave: Behaviour,
    options: { readonly staleMs?: number; readonly revokeOn?: number } = {},
  ) {
    this.port = port;
    this.marker = marker;
    this.behave = behave;
    this.staleMs = options.staleMs ?? 250;
    this.revokeOn = options.revokeOn ?? null;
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
          const page = await this.#call('GET', '/index.html', null);
          const content = META.exec(page?.body ?? '')?.[1];
          if (page?.status === 200 && content !== undefined) {
            this.#sequence = readReleaseMeta(content);
            this.#loadedMarker = marker;
            this.#restartSeen = null;
          }
        }
      }
      const sequence = this.#sequence;
      if (sequence === null) return;
      if (sequence === this.revokeOn && !this.#revoked) {
        const route = STATE_ROUTES.markRevoked;
        const answer = await this.#call(route.method, route.path, { at: new Date().toISOString() });
        this.#revoked = answer?.status === 200;
        if (!this.#revoked) return;
      }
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
  options: { readonly revokeOn?: number } = {},
): Promise<{ r12: Installed; launched: Launched; page: FakePage }> {
  const r12 = await installReal(on, 12);
  await writeState(on.rig, { current: r12.key }, [r12.key]);
  const launched = start(on);
  await launched.waitFor(event('watchdog_started'), 'release 12 running');
  const page = new FakePage(on.rig.port, on.marker, behave, options);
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
  it('is confirmed: the 409 to the old page, four reports, the API and the file host', async () => {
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
    expect(launched.indexOf(event('update_judge_answered', { answer: 'pointer' }))).not.toBe(-1);
    expect(launched.indexOf(event('update_judge_file_host', { check: 'verified' }))).not.toBe(-1);
    // The old page's reports reached the new release before the page loaded again: answered 409,
    // not counted. (A 503 of the start gate may come before them, for a few milliseconds.)
    const fromOld = page.sent.filter((s) => s.sequence === 12).map((s) => s.status);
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

  it('fails a page that marks itself revoked when the API took the token, and puts the registration back', async () => {
    const on = await device();
    // The page of 13 marks the registration revoked (as on a 401 its own bug caused), then
    // reports revoked; the API answers the supervisor's own request with a pointer.
    const { launched } = await running12(
      on,
      (sequence) => (sequence === 13 ? { state: 'revoked' } : { state: 'playing' }),
      { revokeOn: 13 },
    );
    const r13 = await installReal(on, 13);
    await askForTrial(on, launched, r13);
    await launched.waitFor(event('update_judge_answered', { answer: 'pointer' }), 'the API');
    await launched.waitFor(
      event('update_verdict', { judge: 'trial', result: 'failed', reason: 'revoked' }),
      'the failed verdict',
    );
    await launched.waitFor(event('trial_failed', { sequence: 13 }), 'the rollback');
    // The revoke kept the copy: the restored release puts the registration back, then confirms.
    await launched.waitFor(
      event('update_registration_put_back', { reason: 'changed' }),
      'the registration put back',
    );
    await launched.waitFor(
      event('update_verdict', { judge: 'restored', result: 'confirmed' }),
      "the restored release's verdict",
    );
    await launched.waitFor(event('release_marked_bad', { sequence: 13 }), 'release 13 marked bad');
    expect(await stateRegistration(on)).toEqual(REG);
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

describe('repair mode with the real factory release', { timeout: 30_000 }, () => {
  /** Each file of a release, under its SHA-256, where the downloader fetches it. */
  async function publishFiles(on: Device, sequence: number, files: TestFiles): Promise<void> {
    const dir = on.host.pathOf(TEST_PRODUCT, String(sequence));
    await mkdir(dir, { recursive: true });
    for (const content of Object.values(files)) {
      const bytes = Buffer.from(content);
      await writeFile(join(dir, createHash('sha256').update(bytes).digest('hex')), bytes);
    }
  }

  /** The factory release: the real supervisor, unsigned, reading level 1 only. */
  async function realFactory(on: Device, supervisor = built): Promise<string> {
    const factoryFiles = realFiles(on, 1, supervisor);
    const factory = await writeReleaseTree(on.rig.dir, {
      signers: [],
      files: factoryFiles,
      manifest: releaseManifest(factoryFiles, {
        sequence: 1,
        minSequence: 1,
        environment: on.apiOrigin,
      }),
      name: 'factory-real',
    });
    return factory.dir;
  }
  const level5 = { state: { reads: [5], writes: 5 } };

  it('fetches the key sets a rotation left on the file host when its own was lost, and repairs the release they sign', async () => {
    const on = await device();
    const factoryDir = await realFactory(on);
    // A rotation since the image: key set 2 names a new key, and release 13 is signed by it. The
    // device holds the image's set 1 only: /data/update/keyset.json was lost.
    const newKey = makeKey();
    const [first, second] = on.rig.trust.rootKeys;
    if (first === undefined || second === undefined) throw new Error('makeTrust gives three roots');
    await on.host.publishKeySet(
      signKeySet(
        keySetBody({
          version: 2,
          keys: [
            { key: on.rig.trust.releaseKey, environments: [on.apiOrigin] },
            { key: newKey, environments: [on.apiOrigin] },
          ],
        }),
        [first, second],
      ),
      2,
    );
    const manifest13 = releaseManifest(FAKE_FILES, {
      sequence: 13,
      minSequence: 1,
      environment: on.apiOrigin,
      ...level5,
    });
    const r13: ReleaseKey = { sequence: 13, manifestHash: manifestHashOf(manifest13) };
    await mkdir(on.host.pathOf(TEST_PRODUCT, '13'), { recursive: true });
    await writeFile(
      join(on.host.pathOf(TEST_PRODUCT, '13'), 'release.json'),
      signRelease(manifest13, [newKey]),
    );
    await publishFiles(on, 13, FAKE_FILES);
    // Release 13, current, wrote level 5 and is gone from the disk: nothing else is installed.
    await writeState(on.rig, { current: r13, level: 5 }, [r13]);

    const launched = start(on, { TINNOX_LAUNCHER_FACTORY_DIR: factoryDir });
    await launched.waitFor(event('repair_mode'), 'repair mode');
    await launched.waitFor(
      event('update_repair_keyset_probe', { sequence: 13, version: 2, accepted: 1 }),
      'the probe for key sets',
    );
    await launched.waitFor(event('update_repair_requested', { sequence: 13 }), 'the request');
    // The launcher checks release 13 under the key set the supervisor wrote, and starts it.
    await launched.waitFor(
      fake('started', releaseDirectoryName(13, r13.manifestHash), { judge: 'none' }),
      'release 13 started',
    );
    expect((await selected(on))?.current).toEqual(r13);
    // No request went to the API: repair mode has no token and needs no pointer.
    expect(on.host.requests.filter((r) => r.server === 'api')).toEqual([]);
  });

  it('gives way to a confirmed release when the damaged one is signed by a key no key set on the host holds, and the launcher starts it', async () => {
    const on = await device();
    const factoryDir = await realFactory(on);
    // Release 13, current, wrote level 5 and is gone. The file host holds it signed by a key the
    // device does not know, and no newer key set that names it.
    const manifest13 = releaseManifest(FAKE_FILES, {
      sequence: 13,
      minSequence: 1,
      environment: on.apiOrigin,
      ...level5,
    });
    const r13: ReleaseKey = { sequence: 13, manifestHash: manifestHashOf(manifest13) };
    await mkdir(on.host.pathOf(TEST_PRODUCT, '13'), { recursive: true });
    await writeFile(
      join(on.host.pathOf(TEST_PRODUCT, '13'), 'release.json'),
      signRelease(manifest13, [makeKey()]),
    );
    // Release 12, confirmed, reads level 5: gone from the disk too, whole on the file host.
    const r12 = await installFake(on, 12, level5);
    await publishFiles(on, 12, FAKE_FILES);
    await rm(r12.dir, { recursive: true });
    await writeState(on.rig, { current: r13, previous: r12.key, level: 5 }, [r12.key, r13]);

    const launched = start(on, { TINNOX_LAUNCHER_FACTORY_DIR: factoryDir });
    await launched.waitFor(event('repair_mode'), 'repair mode');
    await launched.waitFor(
      event('update_repair_next', { sequence: 13, outcome: 'rejected_key' }),
      'release 13 given up',
    );
    await launched.waitFor(event('update_repair_requested', { sequence: 12 }), 'the request');
    await launched.waitFor(fake('started', r12.id, { judge: 'none' }), 'release 12 started');
    expect((await selected(on))?.current).toEqual(r12.key);
  });

  it('a release signed again under the new key is fetched and started over the held copy its revoked key refuses', async () => {
    const on = await device();
    const factoryDir = await realFactory(on);
    // Release 13, current, wrote level 5 and is whole on the disk, signed by the key that leaked.
    const r13 = await installFake(on, 13, level5);
    await writeState(on.rig, { current: r13.key, level: 5 }, [r13.key]);
    // Signed again under the new key on the file host: the same line 2, so the same hash and the
    // same directory name.
    const newKey = makeKey();
    const held = await readFile(join(r13.dir, 'release.json'));
    const line2 = held.subarray(held.indexOf(0x0a) + 1, -1);
    expect(manifestHashOf(line2)).toBe(r13.key.manifestHash);
    await writeFile(
      join(on.host.pathOf(TEST_PRODUCT, '13'), 'release.json'),
      signRelease(line2, [newKey]),
    );
    await publishFiles(on, 13, FAKE_FILES);
    // The device stored key set 2, which revokes the old key, before it restarted.
    await writeDataKeySet(on.rig, 2, [
      { key: on.rig.trust.releaseKey, status: 'revoked', environments: [on.apiOrigin] },
      { key: newKey, environments: [on.apiOrigin] },
    ]);

    const launched = start(on, { TINNOX_LAUNCHER_FACTORY_DIR: factoryDir });
    await launched.waitFor(event('repair_mode'), 'repair mode');
    expect(
      launched.indexOf(event('release_checked', { sequence: 13, result: 'key_revoked' })),
    ).not.toBe(-1);
    await launched.waitFor(event('update_repair_requested', { sequence: 13 }), 'the request');
    await launched.waitFor(fake('started', r13.id, { judge: 'none' }), 'release 13 started');
    expect((await selected(on))?.current).toEqual(r13.key);
  });

  // CMS-312: the launcher can never start the copy, and the same release on the file host is whole.
  it('a held copy whose release.json was cut short on the card is fetched again and started', async () => {
    const on = await device();
    const factoryDir = await realFactory(on);
    // Release 13, current, wrote level 5, and its release.json lost its end on the card.
    const r13 = await installFake(on, 13, level5);
    await writeState(on.rig, { current: r13.key, level: 5 }, [r13.key]);
    const file = join(r13.dir, 'release.json');
    const published = await readFile(file);
    await publishFiles(on, 13, FAKE_FILES);
    await writeFile(join(on.host.pathOf(TEST_PRODUCT, '13'), 'release.json'), published);
    await replaceReleaseFile(r13.dir, published.subarray(0, -100));

    const launched = start(on, { TINNOX_LAUNCHER_FACTORY_DIR: factoryDir });
    await launched.waitFor(event('repair_mode'), 'repair mode');
    expect(
      launched.indexOf(event('release_checked', { sequence: 13, result: 'framing' })),
    ).not.toBe(-1);
    await launched.waitFor(event('update_repair_requested', { sequence: 13 }), 'the request');
    await launched.waitFor(fake('started', r13.id, { judge: 'none' }), 'release 13 started');
    expect((await selected(on))?.current).toEqual(r13.key);
    expect((await readFile(file)).equals(published)).toBe(true);
  });

  // A key left out of a key set counts as unknown, so the held copy it signed is kept (stage.ts,
  // KEY_REFUSED). The remedy needs no visit: a following set that lists the key again as retired.
  it('a held copy whose key a key set left out starts again once the next set lists that key as retired', async () => {
    const on = await device();
    const factoryDir = await realFactory(on);
    // Release 13, current, wrote level 5 and is whole on the disk. The file host serves its
    // release.json as first published, and its files are not there: nothing but the held copy can
    // start.
    const r13 = await installFake(on, 13, level5);
    await writeState(on.rig, { current: r13.key, level: 5 }, [r13.key]);
    await mkdir(on.host.pathOf(TEST_PRODUCT, '13'), { recursive: true });
    await writeFile(
      join(on.host.pathOf(TEST_PRODUCT, '13'), 'release.json'),
      await readFile(join(r13.dir, 'release.json')),
    );
    // Key set 2, which the device holds, leaves the key out; set 3 lists it as retired.
    const newKey = makeKey();
    const active = { key: newKey, environments: [on.apiOrigin] };
    await writeDataKeySet(on.rig, 2, [active]);
    const [first, second] = on.rig.trust.rootKeys;
    if (first === undefined || second === undefined) throw new Error('makeTrust gives three roots');
    await on.host.publishKeySet(
      signKeySet(
        keySetBody({
          version: 3,
          keys: [
            active,
            { key: on.rig.trust.releaseKey, status: 'retired', environments: [on.apiOrigin] },
          ],
        }),
        [first, second],
      ),
      3,
    );

    const launched = start(on, { TINNOX_LAUNCHER_FACTORY_DIR: factoryDir });
    await launched.waitFor(event('repair_mode'), 'repair mode');
    expect(
      launched.indexOf(event('release_checked', { sequence: 13, result: 'signature' })),
    ).not.toBe(-1);
    await launched.waitFor(
      event('update_repair_keyset_probe', { sequence: 13, version: 3, accepted: 1 }),
      'the probe for key sets',
    );
    await launched.waitFor(event('update_repair_requested', { sequence: 13 }), 'the request');
    await launched.waitFor(fake('started', r13.id, { judge: 'none' }), 'release 13 started');
    expect((await selected(on))?.current).toEqual(r13.key);
  });

  /**
   * Releases 13, current, and 12, both confirmed and both held in a copy with `damage` done to it
   * (CMS-312), and whole on the file host; release 14 published, and the channel offers it at
   * 02:30 in Brisbane, inside the night window.
   */
  async function heldDamaged(
    damage: (dir: string) => Promise<void>,
    fields: object = {},
    supervisor = built,
  ) {
    const on = await device();
    const factoryDir = await realFactory(on, supervisor);
    const r13 = await installFake(on, 13, { ...fields });
    const r12 = await installFake(on, 12, { ...fields });
    const r14 = await installFake(on, 14, { ...fields });
    for (const sequence of [12, 13, 14]) await publishFiles(on, sequence, FAKE_FILES);
    await rm(r14.dir, { recursive: true });
    for (const { dir } of [r13, r12]) await damage(dir);
    on.host.offer(r14.key);
    on.host.pointer = { ...on.host.pointer, date: 'Fri, 04 Dec 2026 16:30:00 GMT' };
    return { on, r12, r13, r14, env: { TINNOX_LAUNCHER_FACTORY_DIR: factoryDir } };
  }
  const unreadableKinds = Object.entries(CANNOT_READ).filter(([name]) => !readsAsRoot(name));
  const kinds = [...Object.entries(NEVER_REPAIRED), ...unreadableKinds];

  /** The supervisor with a first wait of 200 ms after a failure, in the place of 5 minutes. */
  function withShortWaits(): string {
    const [before, after, ...more] = built.split(/RETRY_FIRST_MS = [^;,]+/);
    if (before === undefined || after === undefined || more.length > 0) {
      throw new Error('the built supervisor does not set RETRY_FIRST_MS once');
    }
    return `${before}RETRY_FIRST_MS = 200${after}`;
  }

  // CMS-319. The wait is the only thing changed: with the real one the page shows for 15 minutes.
  it.each(unreadableKinds)(
    '%s, in every release it may fetch: the holding page shows until release 13 is fetched into the place of its copy, and it starts again',
    async (_name, damage) => {
      const { on, r12, r13, env } = await heldDamaged(damage, level5, withShortWaits());
      await writeState(on.rig, { current: r13.key, previous: r12.key, level: 5 }, [
        r12.key,
        r13.key,
      ]);
      const behind = (await lstat(r12.dir)).ino;
      const launched = start(on, env);
      await launched.waitFor(event('repair_mode'), 'repair mode');
      await launched.waitFor(
        event('update_failed', { sequence: 13, step: 'stage', reason: 'unreadable' }),
        'release 13 refused over the held copy',
      );
      const page = await fetch(`http://127.0.0.1:${String(on.rig.port)}/`);
      expect(await page.text()).toBe(HOLDING_PAGE);
      await launched.waitFor(
        event('update_repair_replacing', { sequence: 13 }),
        'the third failure',
      );
      await launched.waitFor(event('update_repair_requested', { sequence: 13 }), 'the request');
      await launched.waitFor(fake('started', r13.id, { judge: 'none' }), 'release 13 started');
      expect((await selected(on))?.current).toEqual(r13.key);
      const names = await readdir(on.rig.releasesDir);
      expect(names.sort()).toEqual([r12.id, r13.id].sort());
      expect((await lstat(r12.dir)).ino).toBe(behind);
    },
  );

  it.each(Object.entries(NEVER_REPAIRED))(
    '%s, in every release it may fetch: the holding page stays, with a later release offered and after a restart',
    async (_name, damage) => {
      const { on, r12, r13, env } = await heldDamaged(damage, level5);
      await writeState(on.rig, { current: r13.key, previous: r12.key, level: 5 }, [
        r12.key,
        r13.key,
      ]);
      for (let run = 1; run <= 2; run++) {
        const launched = start(on, env);
        await launched.waitFor(event('repair_mode'), 'repair mode');
        await launched.waitFor(
          event('update_failed', { sequence: 13, step: 'stage', reason: 'unreadable' }),
          'release 13 refused over the held copy',
        );
        const page = await fetch(`http://127.0.0.1:${String(on.rig.port)}/`);
        expect(await page.text()).toBe(HOLDING_PAGE);
        launched.signal('SIGTERM');
        await launched.exited;
        expect(launched.lines.filter((line) => line['fake'] !== undefined)).toEqual([]);
      }
      expect((await selected(on))?.current).toEqual(r13.key);
      expect(on.host.requests.filter((r) => r.server === 'api')).toEqual([]);
    },
  );

  it('a changed byte in a signature, in every release it may fetch: release 13 is fetched and starts again', async () => {
    const damage = (dir: string) => changeReleaseFile(dir, withSignatureChanged);
    const { on, r12, r13, env } = await heldDamaged(damage, level5);
    await writeState(on.rig, { current: r13.key, previous: r12.key, level: 5 }, [r12.key, r13.key]);
    const launched = start(on, env);
    await launched.waitFor(event('repair_mode'), 'repair mode');
    expect(
      launched.indexOf(event('release_checked', { sequence: 13, result: 'signature' })),
    ).not.toBe(-1);
    await launched.waitFor(event('update_repair_requested', { sequence: 13 }), 'the request');
    await launched.waitFor(fake('started', r13.id, { judge: 'none' }), 'release 13 started');
    expect((await selected(on))?.current).toEqual(r13.key);
  });

  // The same copies where the factory release reads the recorded state: it runs as any release
  // does, so the channel reaches the device. Side by side, as each waits for its first check.
  it('the same damage with state the factory release reads: it asks the channel, and the later release is installed, tried and kept', async () => {
    await Promise.all(
      kinds.map(async ([name, damage]) => {
        const { on, r12, r13, r14, env } = await heldDamaged(damage);
        await writeState(on.rig, { current: r13.key, previous: r12.key }, [r12.key, r13.key]);
        await control(on.rig, { [r14.id]: { trialVerdict: 'confirmed' } });
        const launched = start(on, env);
        await launched.waitFor(event('watchdog_started'), `${name}: the factory release running`);
        expect(launched.indexOf(event('repair_mode')), name).toBe(-1);
        for (const what of ['update_staged', 'trial_started']) {
          for (let waited = 0; launched.indexOf(event(what, { sequence: 14 })) < 0; waited += 50) {
            if (waited > 25_000)
              throw new Error(`${name}: no ${what}: ${JSON.stringify(launched.lines)}`);
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
        }
        for (let waited = 0; (await selected(on))?.current?.sequence !== 14; waited += 50) {
          if (waited > 10_000)
            throw new Error(`${name}: not kept: ${JSON.stringify(launched.lines)}`);
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
      }),
    );
  }, 60_000);
});
