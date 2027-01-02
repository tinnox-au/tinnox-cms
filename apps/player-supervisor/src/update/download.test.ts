// The download (download.ts) against the fake host: the key set, release.json and its check, the
// decide step, the files with `Range`, the bounds and the retries (design 5.1, 5.2 and 10, the
// first cases of UPD-03). Time is a virtual clock: no test waits minutes.
import { access, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BACKOFF_ENTRIES,
  decideDownload,
  Downloader,
  logLineOf,
  RATE_BYTES_PER_SECOND,
  RETRY_FIRST_MS,
  RETRY_MAX_MS,
  RUNNING_STATE,
  type AttemptReport,
  type DownloaderDeps,
} from './download.ts';
import { startFakeHost, VirtualClock, type FakeHost } from './fake-host.test-support.ts';
import { realFileOps, type FileOps } from './fs-ops.ts';
import { deadlineFor, STALL_MS } from './http.ts';
import type { ImageFeatures } from './image-features.ts';
import { KEYSET_FILE, verifyKeySet } from './keyset.ts';
import {
  keySetBody,
  makeKey,
  makeTrust,
  releaseManifest,
  signKeySet,
  TEST_ENVIRONMENT,
  TEST_PRODUCT,
  writeReleaseTree,
} from './release.test-support.ts';
import { readManifest, RELEASE_FILE } from './release.ts';
import { writeMarks, writeSelection } from './selection-files.ts';
import { EMPTY_MARKS, EMPTY_SELECTION, type ReleaseKey } from './selection.ts';
import {
  cleanup,
  makeDevice,
  nextFiles,
  patterned,
  signedRelease,
  type Device,
  type TestRelease,
} from './stage.test-support.ts';
import { checkReleaseTree } from './tree-check.ts';
import { downloadDirOf, PART_SUFFIX } from './stage.ts';
import { routeFor, through } from './transport.test-support.ts';

const TOKEN = 'A'.repeat(43);
/** The path on the host of a file of `release`. */
const filePath = (release: TestRelease, sha256: string) =>
  `/${TEST_PRODUCT}/${release.key.sequence}/${sha256}`;
const releasePath = (release: TestRelease) =>
  `/${TEST_PRODUCT}/${release.key.sequence}/release.json`;

let device: Device;
let host: FakeHost;
let events: { event: string; fields: Record<string, unknown> }[];
const downloaders: Downloader[] = [];
/** Ends the route through a fetcher, when download.fetcher.test.ts runs this file. */
let endRoute: () => Promise<void>;

beforeEach(async () => {
  device = await makeDevice();
  host = await startFakeHost();
  endRoute = await routeFor(host);
  events = [];
});

afterEach(async () => {
  for (const downloader of downloaders.splice(0)) await downloader.stop();
  await endRoute();
  await host.close();
  await cleanup(device);
});

/** A wait for a report of one downloader (attemptEnd). */
interface ReportWait {
  readonly ends: (report: AttemptReport) => boolean;
  readonly resolve: () => void;
}
/** Per downloader made here, the waits for its reports. */
const reportWaits = new WeakMap<Downloader, Set<ReportWait>>();

function downloader(clock: VirtualClock, extra: Partial<DownloaderDeps> = {}): Downloader {
  const waits = new Set<ReportWait>();
  const made = new Downloader({
    fileBase: host.fileBase,
    apiOrigin: host.apiOrigin,
    product: TEST_PRODUCT,
    environment: TEST_ENVIRONMENT,
    trustDir: device.trustDir,
    updateDir: device.updateDir,
    releasesDir: device.paths.releasesDir,
    running: { key: device.old.key, state: RUNNING_STATE },
    keepFreeBytes: 0,
    record: (event, fields = {}) => events.push({ event, fields }),
    token: () => Promise.resolve(TOKEN),
    clock,
    syncEveryBytes: 4096,
    // No cap unless a test sets one: its sleeps would move the virtual clock.
    rateBytesPerSecond: Number.POSITIVE_INFINITY,
    ...extra,
    // The waits hear every report first; the test's own owner, if it has one, then hears it too.
    onOutcome: (report) => {
      for (const wait of [...waits]) {
        if (!wait.ends(report)) continue;
        waits.delete(wait);
        wait.resolve();
      }
      extra.onOutcome?.(report);
    },
  });
  reportWaits.set(made, waits);
  downloaders.push(made);
  return made;
}

/**
 * Resolves at the end of the next attempt of `d` that `ends` accepts (by default, the next one):
 * its report (`onOutcome`), which comes once status() and waiting() show it. The wait for an
 * attempt that clock.advance() wakes. The attempt fetches, stages and syncs real files, which
 * take what the machine takes: vi.waitFor's 1 s did not on a loaded machine (20 Dec), and the
 * test's own timeout is now the only bound. settled() would resolve at once: right after the
 * advance the woken job has not run yet, so the phase is still `retrying`. Called right after
 * the advance, before that job runs, this cannot miss the report.
 */
function attemptEnd(
  d: Downloader,
  ends: (report: AttemptReport) => boolean = () => true,
): Promise<void> {
  const waits = reportWaits.get(d);
  if (waits === undefined) throw new Error('not a downloader of this file');
  return new Promise((resolve) => waits.add({ ends, resolve }));
}

/**
 * Resolves once the job of `d` is over: at once if it is (idle, waiting or refused), else at the
 * report of an attempt no retry follows. For a clock that does not hold its sleeps, whose retries
 * run one after another with no advance between them. (On one that holds them, a failure waits
 * for clock.advance(): wait for attemptEnd after each advance instead.)
 */
function jobEnd(d: Downloader): Promise<void> {
  if (!['working', 'retrying'].includes(phase(d))) return Promise.resolve();
  return attemptEnd(d, (report) => report.retryInMs === null);
}

const named = (event: string) => events.filter((e) => e.event === event);
const app = () => device.next.release.manifest.files[1];
const appSha = () => app()?.sha256 ?? '';
/** The file requests for `sha256`, by their Range header. */
const rangesOf = (sha256: string) =>
  host
    .fileRequests()
    .filter((r) => r.path === filePath(device.next, sha256))
    .map((r) => r.range);

async function expectInstalled(release: TestRelease): Promise<void> {
  const tree = await checkReleaseTree(join(device.paths.releasesDir, release.id), {
    ...device.context,
    purpose: 'start',
  });
  expect(tree).toMatchObject({ ok: true, manifestHash: release.key.manifestHash });
}

const phase = (d: Downloader) => d.status().phase;

describe('a whole download', () => {
  it('[B19.6] stages the release the pointer names, and sends the token only to the API', async () => {
    await host.publishRelease(device.next);
    host.offer(device.next.key);
    const d = downloader(new VirtualClock());
    const answer = await d.check();
    expect(answer.kind).toBe('pointer');
    await d.settled();
    expect(d.status()).toMatchObject({
      phase: 'waiting',
      last: { result: 'staged', sequence: 13 },
    });
    expect(d.waiting()).toEqual({
      key: device.next.key,
      dir: join(device.paths.releasesDir, device.next.id),
      repair: false,
    });
    await expectInstalled(device.next);
    expect(named('update_staged')).toEqual([
      { event: 'update_staged', fields: { sequence: 13, already: false, repair: false } },
    ]);
    // The token went to the API, and nowhere else.
    expect(host.requests.filter((r) => r.server === 'api').map((r) => r.authorization)).toEqual([
      `Bearer ${TOKEN}`,
    ]);
    expect(host.fileRequests().length).toBeGreaterThan(1);
    expect(host.fileRequests().every((r) => r.authorization === null)).toBe(true);
    // The download directory is gone after D7.
    expect(await readdir(join(device.updateDir, 'download'))).toEqual([]);
  });

  it('does nothing for the running release, or for no target', async () => {
    host.offer(device.old.key);
    const d = downloader(new VirtualClock());
    await d.check();
    await d.settled();
    expect(d.status().phase).toBe('idle');
    host.offer(null);
    await d.check();
    await d.settled();
    expect(d.status().phase).toBe('idle');
    expect(host.fileRequests()).toEqual([]);
  });

  it('a log line holds no URL, path or token', async () => {
    await host.publishRelease(device.next);
    host.offer(device.next.key);
    host.fault({ kind: 'truncate', afterBytes: 100 }, { times: 1 });
    const d = downloader(new VirtualClock());
    await d.check();
    await jobEnd(d);
    expect(phase(d)).toBe('waiting');
    const text = JSON.stringify(events);
    expect(text).not.toContain('127.0.0.1');
    expect(text).not.toContain(device.base);
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain('/');
  });
});

describe('what the downloader tells its owner', () => {
  /** A downloader whose owner keeps every report. */
  function watched(clock: VirtualClock, extra: Partial<DownloaderDeps> = {}) {
    const reports: AttemptReport[] = [];
    const d = downloader(clock, { onOutcome: (report) => reports.push(report), ...extra });
    return { d, reports };
  }
  /** The log lines an attempt writes: every one is made from a report. */
  const attemptLines = () =>
    events.filter((e) =>
      ['update_staged', 'update_refused', 'update_rejected', 'update_failed'].includes(e.event),
    );
  const linesOf = (reports: readonly AttemptReport[]) =>
    reports.map(logLineOf).filter((line) => line !== null);

  it('a failure and then the staged release: typed values, the status already showing them', async () => {
    await host.publishRelease(device.next);
    host.offer(device.next.key);
    host.fault({ kind: 'status', status: 503 }, { times: 1 });
    const clock = new VirtualClock();
    const seen: (string | null)[] = [];
    const { d, reports } = watched(clock, {});
    const watching = downloader(clock, {
      onOutcome: (report) => {
        seen.push(report.outcome.kind === 'staged' ? (watching.waiting()?.dir ?? null) : null);
      },
    });
    await d.check();
    await jobEnd(d);
    expect(phase(d)).toBe('waiting');
    expect(reports).toEqual([
      {
        outcome: {
          kind: 'failed',
          target: device.next.key,
          step: 'manifest',
          reason: 'status',
          file: null,
          hashFailure: false,
          cause: null,
          error: null,
        },
        failures: 1,
        hashFailures: 0,
        retryInMs: RETRY_FIRST_MS,
      },
      {
        outcome: {
          kind: 'staged',
          target: device.next.key,
          dir: join(device.paths.releasesDir, device.next.id),
          already: false,
          repair: false,
        },
        failures: 0,
        hashFailures: 0,
        retryInMs: null,
      },
    ]);
    // The log's lines are the same values, written out.
    expect(attemptLines()).toEqual(linesOf(reports));
    // A second downloader finds it staged: its owner is told once `waiting()` holds it.
    await watching.check();
    await jobEnd(watching);
    expect(phase(watching)).toBe('waiting');
    expect(seen).toEqual([join(device.paths.releasesDir, device.next.id)]);
  });

  it('a refusal, a rejection and nothing to do are told too', async () => {
    await writeMarks(device.updateDir, { ...device.initialMarks, bad: [device.next.key] });
    await host.publishRelease(device.next);
    host.offer(device.next.key);
    const { d, reports } = watched(new VirtualClock({ holdSleeps: true }));
    await d.check();
    await d.settled();
    host.offer({ sequence: 13, manifestHash: 'b'.repeat(64) });
    await d.check();
    await d.settled();
    host.offer(device.old.key);
    await d.check();
    await d.settled();
    const reasonOf = ({ outcome }: AttemptReport) => ('reason' in outcome ? outcome.reason : null);
    expect(reports.map((r) => [r.outcome.kind, reasonOf(r), r.retryInMs])).toEqual([
      ['refused', 'bad', null],
      ['rejected', 'not_named', RETRY_FIRST_MS],
      ['nothing', 'already_current', null],
    ]);
    expect(attemptLines()).toEqual(linesOf(reports));
  });

  it('counts the hash failures of a manifest in the report, as the log line does', async () => {
    await host.publishRelease(device.next);
    host.offer(device.next.key);
    host.fault({ kind: 'corrupt', offset: 10 }, { match: (p) => p.endsWith(appSha()), times: 3 });
    const { d, reports } = watched(new VirtualClock());
    await d.check();
    await jobEnd(d);
    expect(phase(d)).toBe('waiting');
    const failures = reports.filter((r) => r.outcome.kind === 'failed');
    expect(failures.map((r) => [r.failures, r.hashFailures, r.retryInMs])).toEqual([
      [1, 1, RETRY_FIRST_MS],
      [2, 2, 2 * RETRY_FIRST_MS],
      [3, 3, RETRY_MAX_MS],
    ]);
    expect(named('update_failed').map((e) => e.fields['hashFailures'])).toEqual([1, 2, 3]);
  });

  it('an owner that throws does not stop the job', async () => {
    await host.publishRelease(device.next);
    host.offer(device.next.key);
    const d = downloader(new VirtualClock(), {
      onOutcome: () => {
        throw new RangeError('the owner failed');
      },
    });
    await d.check();
    await d.settled();
    expect(phase(d)).toBe('waiting');
    expect(named('update_outcome_handler_failed')).toEqual([
      { event: 'update_outcome_handler_failed', fields: { error: 'RangeError' } },
    ]);
  });
});

describe('failures nothing expected', () => {
  it("says how a request that got no answer failed: the network stack's own code", async () => {
    await host.publishRelease(device.next);
    host.offer(device.next.key);
    // A file host with nothing listening: the port of a host that was closed.
    const gone = await startFakeHost();
    const fileBase = gone.fileBase;
    await gone.close();
    const d = downloader(new VirtualClock({ holdSleeps: true }), { fileBase });
    await d.check();
    await d.settled();
    expect(named('update_failed')).toEqual([
      {
        event: 'update_failed',
        fields: {
          sequence: 13,
          step: 'manifest',
          retryInMs: RETRY_FIRST_MS,
          file: null,
          // An image's fetcher asks only the file host the image names: an address under another
          // one is not asked at all, and the log says so.
          ...(through.fetcher
            ? { reason: 'fetcher', cause: 'FETCHER_DESTINATION' }
            : { reason: 'network', cause: 'ECONNREFUSED' }),
        },
      },
    ]);
  });

  it('names an error of the disk in the attempt: its code as the reason, its name beside', async () => {
    await host.publishRelease(device.next);
    host.offer(device.next.key);
    const full = Object.assign(new Error('no space left'), { code: 'ENOSPC' });
    const d = downloader(new VirtualClock({ holdSleeps: true }), {
      fs: { ...realFileOps, createFile: () => Promise.reject(full) },
    });
    await d.check();
    await d.settled();
    expect(named('update_failed')[0]?.fields).toEqual({
      sequence: 13,
      step: 'io',
      reason: 'ENOSPC',
      retryInMs: RETRY_FIRST_MS,
      file: null,
      error: 'Error',
    });
    expect(d.status().last).toEqual({ result: 'failed', sequence: 13, reason: 'ENOSPC' });
  });

  it('names an error with no code at all', async () => {
    await host.publishRelease(device.next);
    host.offer(device.next.key);
    const d = downloader(new VirtualClock({ holdSleeps: true }), {
      fs: { ...realFileOps, createFile: () => Promise.reject(new TypeError('not a function')) },
    });
    await d.check();
    await d.settled();
    expect(named('update_failed')[0]?.fields).toMatchObject({
      step: 'io',
      reason: 'unknown',
      error: 'TypeError',
    });
  });

  it('a job that throws is logged and dropped: the supervisor lives, and the next pointer starts again', async () => {
    await host.publishRelease(device.next);
    host.offer(device.next.key);
    host.fault({ kind: 'status', status: 503 }, { times: 1 });
    /** Fails once when told to: the job reads the clock to set its retry time. */
    class FailingClock extends VirtualClock {
      failNext = false;
      override now(): number {
        if (this.failNext) {
          this.failNext = false;
          throw new RangeError('the clock failed');
        }
        return super.now();
      }
    }
    const clock = new FailingClock({ holdSleeps: true });
    const d = downloader(clock);
    await d.check();
    clock.failNext = true;
    await d.settled();
    expect(named('update_job_failed')).toEqual([
      { event: 'update_job_failed', fields: { sequence: 13, error: 'RangeError' } },
    ]);
    expect(phase(d)).toBe('idle');
    // The same pointer again is a new job, and it stages the release.
    await d.check();
    await d.settled();
    expect(phase(d)).toBe('waiting');
    await expectInstalled(device.next);
  });
});

describe('UPD-03: a broken package', () => {
  it('refuses a bad signature: update_rejected, nothing staged, nothing downloaded', async () => {
    // The same manifest, so the same hash the pointer names, signed by a key the device does
    // not hold.
    const forged = signedRelease(makeTrust(), 13, nextFiles());
    expect(forged.key).toEqual(device.next.key);
    await host.publishRelease(forged);
    host.offer(device.next.key);
    const clock = new VirtualClock({ holdSleeps: true });
    const d = downloader(clock);
    await d.check();
    await d.settled();
    expect(d.status()).toMatchObject({
      phase: 'retrying',
      retryAt: RETRY_FIRST_MS,
      last: { result: 'rejected', sequence: 13, reason: 'signature' },
    });
    expect(named('update_rejected')).toEqual([
      {
        event: 'update_rejected',
        fields: { sequence: 13, step: 'manifest', reason: 'signature', retryInMs: RETRY_FIRST_MS },
      },
    ]);
    expect(host.fileRequests().map((r) => r.path)).toEqual([releasePath(device.next)]);
    expect(await readdir(device.paths.releasesDir)).toEqual([device.old.id]);
    expect(d.waiting()).toBeNull();
  });

  it('refuses a signed release that is not the one the pointer names', async () => {
    await host.publishRelease(device.next);
    host.offer({ sequence: 13, manifestHash: 'b'.repeat(64) });
    const d = downloader(new VirtualClock({ holdSleeps: true }));
    await d.check();
    await d.settled();
    expect(d.status().last).toMatchObject({ result: 'rejected', reason: 'not_named' });
    expect(await readdir(device.paths.releasesDir)).toEqual([device.old.id]);
  });

  it('a host file shorter than declared: the part is deleted at the refused Range, and retried', async () => {
    await host.publishRelease(device.next);
    const full = await readFile(host.pathOf(TEST_PRODUCT, '13', appSha()));
    await writeFile(host.pathOf(TEST_PRODUCT, '13', appSha()), full.subarray(0, 6000));
    host.offer(device.next.key);
    const clock = new VirtualClock({ holdSleeps: true });
    const d = downloader(clock);
    await d.check();
    await d.settled();
    expect(d.status().last).toMatchObject({ result: 'failed', reason: 'incomplete' });
    const part = join(
      downloadDirOf(device.paths, device.next.key.manifestHash),
      `${appSha()}${PART_SUFFIX}`,
    );
    expect((await stat(part)).size).toBe(6000);

    clock.advance(RETRY_FIRST_MS);
    await attemptEnd(d);
    expect(d.status().retryAt).toBe(RETRY_FIRST_MS + 2 * RETRY_FIRST_MS);
    expect(d.status().last).toMatchObject({ result: 'failed', reason: 'range_refused' });
    await expect(stat(part)).rejects.toThrow();

    await writeFile(host.pathOf(TEST_PRODUCT, '13', appSha()), full);
    clock.advance(2 * RETRY_FIRST_MS);
    await attemptEnd(d);
    expect(phase(d)).toBe('waiting');
    expect(rangesOf(appSha())).toEqual([null, 'bytes=6000-', null]);
    expect(clock.slept).toEqual([RETRY_FIRST_MS, 2 * RETRY_FIRST_MS]);
    await expectInstalled(device.next);
  });

  it('a wrong byte: the part is deleted, and the third hash failure waits six hours', async () => {
    await host.publishRelease(device.next);
    host.offer(device.next.key);
    host.fault({ kind: 'corrupt', offset: 5000 }, { match: (p) => p.endsWith(appSha()) });
    const clock = new VirtualClock({ holdSleeps: true });
    const d = downloader(clock);
    await d.check();
    await d.settled();
    const part = join(
      downloadDirOf(device.paths, device.next.key.manifestHash),
      `${appSha()}${PART_SUFFIX}`,
    );
    await expect(stat(part)).rejects.toThrow();
    for (const wait of [RETRY_FIRST_MS, 2 * RETRY_FIRST_MS]) {
      const before = named('update_failed').length;
      clock.advance(wait);
      await attemptEnd(d);
      expect(named('update_failed').length).toBe(before + 1);
    }
    expect(
      named('update_failed').map((e) => [
        e.fields['reason'],
        e.fields['hashFailures'],
        e.fields['retryInMs'],
      ]),
    ).toEqual([
      ['hash_mismatch', 1, RETRY_FIRST_MS],
      ['hash_mismatch', 2, 2 * RETRY_FIRST_MS],
      ['hash_mismatch', 3, RETRY_MAX_MS],
    ]);
    host.clearFaults();
    clock.advance(RETRY_MAX_MS);
    await attemptEnd(d);
    expect(phase(d)).toBe('waiting');
    await expectInstalled(device.next);
  });

  it('a body cut off: the part is kept and continued with Range at the retry', async () => {
    await host.publishRelease(device.next);
    host.offer(device.next.key);
    host.fault(
      { kind: 'truncate', afterBytes: 4500 },
      { match: (p) => p.endsWith(appSha()), times: 1 },
    );
    const clock = new VirtualClock({ holdSleeps: true });
    const d = downloader(clock);
    await d.check();
    await d.settled();
    expect(d.status().last).toMatchObject({ result: 'failed', reason: 'network' });
    clock.advance(RETRY_FIRST_MS);
    await attemptEnd(d);
    expect(phase(d)).toBe('waiting');
    const [first, second, ...rest] = rangesOf(appSha());
    expect(first).toBeNull();
    expect(second).toMatch(/^bytes=[1-9][0-9]*-$/);
    expect(rest).toEqual([]);
    await expectInstalled(device.next);
  });
});

describe('resume and Range', () => {
  it('continues after a restart from the synced checkpoint, with Range', async () => {
    await host.publishRelease(device.next);
    host.offer(device.next.key);
    host.fault(
      { kind: 'truncate', afterBytes: 4500 },
      { match: (p) => p.endsWith(appSha()), times: 1 },
    );
    const first = downloader(new VirtualClock({ holdSleeps: true }));
    await first.check();
    await first.settled();
    await first.stop();
    const part = join(
      downloadDirOf(device.paths, device.next.key.manifestHash),
      `${appSha()}${PART_SUFFIX}`,
    );
    const kept = (await stat(part)).size;
    expect(kept).toBeGreaterThan(0);

    // A new supervisor on the same disk.
    const second = downloader(new VirtualClock({ holdSleeps: true }));
    await second.check();
    await second.settled();
    expect(phase(second)).toBe('waiting');
    expect(rangesOf(appSha())).toEqual([null, `bytes=${kept}-`]);
    await expectInstalled(device.next);
  });

  it('starts the file again when the host ignores Range', async () => {
    await host.publishRelease(device.next);
    host.offer(device.next.key);
    host.range = false;
    host.fault(
      { kind: 'truncate', afterBytes: 4500 },
      { match: (p) => p.endsWith(appSha()), times: 1 },
    );
    const clock = new VirtualClock({ holdSleeps: true });
    const d = downloader(clock);
    await d.check();
    await d.settled();
    clock.advance(RETRY_FIRST_MS);
    await attemptEnd(d);
    expect(phase(d)).toBe('waiting');
    const ranges = rangesOf(appSha());
    expect(ranges).toHaveLength(3);
    expect(ranges[0]).toBeNull();
    expect(ranges[1]).toMatch(/^bytes=/);
    expect(ranges[2]).toBeNull();
    await expectInstalled(device.next);
  });
});

describe('[B19.7] the host is not trusted', () => {
  it('refuses a redirect and does not follow it', async () => {
    await host.publishRelease(device.next);
    host.offer(device.next.key);
    host.fault(
      { kind: 'redirect', location: `${host.fileBase}/elsewhere` },
      { match: (p) => p.endsWith('release.json') },
    );
    const d = downloader(new VirtualClock({ holdSleeps: true }));
    await d.check();
    await d.settled();
    expect(d.status().last).toMatchObject({ result: 'failed', reason: 'redirect' });
    expect(host.fileRequests().map((r) => r.path)).toEqual([releasePath(device.next)]);
  });

  it('refuses a redirect on a file', async () => {
    await host.publishRelease(device.next);
    host.offer(device.next.key);
    host.fault(
      { kind: 'redirect', location: `${host.fileBase}/elsewhere` },
      { match: (p) => p.endsWith(appSha()) },
    );
    const d = downloader(new VirtualClock({ holdSleeps: true }));
    await d.check();
    await d.settled();
    expect(named('update_failed')[0]?.fields).toMatchObject({
      step: 'file',
      reason: 'redirect',
      file: 1,
    });
    expect(host.fileRequests().some((r) => r.path.includes('elsewhere'))).toBe(false);
  });
});

describe('the bounds', () => {
  /**
   * File ops that write as the real ones do, and `held`, which resolves once `bytes` bytes of the
   * file `sha256` are in its part: the downloader has read them from the host, and set its stall
   * limit and deadline again after the last one (http.ts arms them before it hands a chunk on).
   * The wait before the clock moves past a stall. The host's own count of stalled answers is no
   * such wait: it counts an answer before the downloader has read what was sent.
   */
  function partHolding(sha256: string, bytes: number): { fs: FileOps; held: Promise<void> } {
    let written = 0;
    let resolve = () => {};
    const held = new Promise<void>((resolveHeld) => {
      resolve = resolveHeld;
    });
    const fs: FileOps = {
      ...realFileOps,
      append: async (path, chunk) => {
        await realFileOps.append(path, chunk);
        if (!path.endsWith(`${sha256}${PART_SUFFIX}`)) return;
        written += chunk.byteLength;
        if (written >= bytes) resolve();
      },
    };
    return { fs, held };
  }

  it('holds a request to the rate cap', async () => {
    const big = patterned(1024 * 1024, 5);
    const release = signedRelease(device.trust, 14, {
      'bundle/index.html': '<!doctype html><title>14</title>',
      'bundle/big.bin': big,
      'supervisor/main.js': 'process.exit(0); // 14\n',
      'supervisor/package.json': '{"type":"module"}\n',
    });
    await host.publishRelease(release);
    host.offer(release.key);
    const clock = new VirtualClock();
    const d = downloader(clock, { rateBytesPerSecond: RATE_BYTES_PER_SECOND });
    await d.check();
    await d.settled();
    expect(phase(d)).toBe('waiting');
    const files = release.release.manifest.files;
    const bytes = files.reduce((sum, file) => sum + file.bytes, 0);
    // Each request's sleeps bring its time up to its bytes at the cap; the last one to the end.
    const slept = clock.slept.reduce((sum, ms) => sum + ms, 0);
    expect(slept).toBeCloseTo((bytes / RATE_BYTES_PER_SECOND) * 1000, 0);
    expect(slept).toBeGreaterThan(1900);
  });

  it('ends a request that stalls for 60 s, and tries again in 5 minutes', async () => {
    await host.publishRelease(device.next);
    host.offer(device.next.key);
    host.fault(
      { kind: 'stall', afterBytes: 1000 },
      { match: (p) => p.endsWith(appSha()), times: 1 },
    );
    const clock = new VirtualClock();
    const part = partHolding(appSha(), 1000);
    const d = downloader(clock, { fs: part.fs });
    await d.check();
    await part.held;
    expect(host.stalls).toBe(1);
    clock.advance(STALL_MS - 1);
    // Not yet.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(named('update_failed')).toEqual([]);
    clock.advance(1);
    await jobEnd(d);
    expect(phase(d)).toBe('waiting');
    expect(named('update_failed')[0]?.fields).toMatchObject({
      step: 'file',
      reason: 'stall',
      retryInMs: RETRY_FIRST_MS,
    });
    expect(clock.slept).toContain(RETRY_FIRST_MS);
    await expectInstalled(device.next);
  });

  it('ends a file request at its deadline, the stall limit aside', async () => {
    await host.publishRelease(device.next);
    host.offer(device.next.key);
    host.fault(
      { kind: 'stall', afterBytes: 1000 },
      { match: (p) => p.endsWith(appSha()), times: 1 },
    );
    const clock = new VirtualClock();
    // No stall limit to speak of: only the deadline can end the request.
    const part = partHolding(appSha(), 1000);
    const d = downloader(clock, { stallMs: Number.MAX_SAFE_INTEGER, fs: part.fs });
    await d.check();
    await part.held;
    expect(host.stalls).toBe(1);
    const deadline = deadlineFor(app()?.bytes ?? 0);
    expect(deadline).toBeGreaterThan(STALL_MS);
    clock.advance(deadline - 1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(named('update_failed')).toEqual([]);
    clock.advance(1);
    await jobEnd(d);
    expect(phase(d)).toBe('waiting');
    expect(named('update_failed')[0]?.fields).toMatchObject({ step: 'file', reason: 'deadline' });
  });

  it('doubles the wait after each failure, up to six hours', async () => {
    await host.publishRelease(device.next);
    host.offer(device.next.key);
    host.fault({ kind: 'status', status: 503 }, { times: 8 });
    const clock = new VirtualClock();
    const d = downloader(clock);
    await d.check();
    await jobEnd(d);
    expect(phase(d)).toBe('waiting');
    expect(clock.slept.filter((ms) => ms >= RETRY_FIRST_MS)).toEqual(
      [5, 10, 20, 40, 80, 160, 320, 360].map((minutes) => minutes * 60_000),
    );
  });

  it('refuses for lack of space and tries again', async () => {
    await host.publishRelease(device.next);
    host.offer(device.next.key);
    const d = downloader(new VirtualClock({ holdSleeps: true }), {
      keepFreeBytes: Number.MAX_SAFE_INTEGER,
    });
    await d.check();
    await d.settled();
    expect(d.status()).toMatchObject({
      phase: 'retrying',
      last: { result: 'failed', reason: 'free_space' },
    });
    expect(host.fileRequests().map((r) => r.path)).toEqual([releasePath(device.next)]);
  });
});

describe('the key set', () => {
  it('fetches a rotation before it installs a release signed by the new key', async () => {
    const newKey = makeKey();
    const rotation = signKeySet(
      keySetBody({
        version: 2,
        keys: [{ key: device.trust.releaseKey, status: 'retired' }, { key: newKey }],
      }),
      [device.trust.rootKeys[0]!, device.trust.rootKeys[2]!],
    );
    await host.publishKeySet(rotation, 2);
    const trust = { ...device.trust, releaseKey: newKey };
    // signedRelease checks the release under trust.context: give it the rotated set.
    const release = signedRelease(
      {
        ...trust,
        context: (purpose) => ({
          ...device.trust.context(purpose),
          keySet: rotatedKeySet(rotation),
        }),
      },
      13,
      nextFiles(),
    );
    await host.publishRelease(release);
    host.offer(release.key, 2);
    const d = downloader(new VirtualClock());
    await d.check();
    await d.settled();
    expect(phase(d)).toBe('waiting');
    const paths = host.fileRequests().map((r) => r.path);
    expect(paths.slice(0, 2)).toEqual([`/${TEST_PRODUCT}/keyset-2`, releasePath(release)]);
    expect(await readFile(join(device.updateDir, KEYSET_FILE))).toEqual(rotation);
    expect(named('update_keyset_installed')).toEqual([
      { event: 'update_keyset_installed', fields: { version: 2 } },
    ]);
  });

  it('installs nothing while the key set the pointer names cannot be had', async () => {
    await host.publishRelease(device.next);
    host.offer(device.next.key, 2);
    const d = downloader(new VirtualClock({ holdSleeps: true }));
    await d.check();
    await d.settled();
    expect(d.status().last).toMatchObject({ result: 'failed', reason: 'not_found' });
    expect(host.fileRequests().map((r) => r.path)).toEqual([`/${TEST_PRODUCT}/keyset-2`]);
  });

  it('refuses a key set the roots did not sign', async () => {
    const forged = signKeySet(keySetBody({ version: 2, keys: [{ key: makeKey() }] }), [
      makeKey(),
      makeKey(),
    ]);
    await host.publishKeySet(forged, 2);
    host.offer(null, 2);
    const d = downloader(new VirtualClock({ holdSleeps: true }));
    await d.check();
    await d.settled();
    expect(named('update_rejected')[0]?.fields).toMatchObject({
      step: 'keyset',
      reason: 'threshold',
    });
    await expect(stat(join(device.updateDir, KEYSET_FILE))).rejects.toThrow();
  });

  it('steps through the published sets when more than 64 versions behind', async () => {
    const roots = [device.trust.rootKeys[0]!, device.trust.rootKeys[1]!];
    const v65 = signKeySet(
      keySetBody({ version: 65, keys: [{ key: device.trust.releaseKey }] }),
      roots,
    );
    const v70 = signKeySet(
      keySetBody({ version: 70, keys: [{ key: device.trust.releaseKey }] }),
      roots,
    );
    await host.publishKeySet(v65, 65);
    await host.publishKeySet(v70, 70);
    host.offer(null, 70);
    const d = downloader(new VirtualClock());
    await d.check();
    await d.settled();
    expect(host.fileRequests().map((r) => r.path)).toEqual([
      `/${TEST_PRODUCT}/keyset-65`,
      `/${TEST_PRODUCT}/keyset-70`,
    ]);
    expect(await readFile(join(device.updateDir, KEYSET_FILE))).toEqual(v70);
    expect(named('update_keyset_installed').map((e) => e.fields['version'])).toEqual([65, 70]);
  });
});

describe('the pointer answers', () => {
  it('a 404 is quiet: logged once a run, and nothing fetched', async () => {
    const d = downloader(new VirtualClock());
    expect((await d.check()).kind).toBe('not_offered');
    expect((await d.check()).kind).toBe('not_offered');
    expect(events.map((e) => e.event)).toEqual(['update_not_offered']);
    expect(host.fileRequests()).toEqual([]);
  });

  it('a 404 clears the release that waits; a 401 keeps it', async () => {
    await host.publishRelease(device.next);
    host.offer(device.next.key);
    const d = downloader(new VirtualClock());
    await d.check();
    await d.settled();
    expect(d.waiting()).toMatchObject({ key: device.next.key });
    host.pointer = { status: 401, body: null };
    expect((await d.check()).kind).toBe('refused');
    await d.settled();
    expect(d.waiting()).toMatchObject({ key: device.next.key });
    host.pointer = { status: 404, body: null };
    const answer = await d.check();
    // The 404 is the API's answer: its time is kept (pointer.ts).
    expect(answer.kind === 'not_offered' && answer.time !== null).toBe(true);
    await d.settled();
    expect(d.waiting()).toBeNull();
    expect(d.status()).toMatchObject({ phase: 'idle', target: null });
    // Offered again, it waits again: still on the disk, nothing is fetched but the pointer.
    const before = host.fileRequests().length;
    host.offer(device.next.key);
    await d.check();
    await d.settled();
    expect(d.waiting()).toMatchObject({ key: device.next.key });
    expect(host.fileRequests()).toHaveLength(before);
  });

  it('a 401 is an answer, with the time, logged once until it changes', async () => {
    host.pointer = { status: 401, body: null };
    const d = downloader(new VirtualClock());
    const answer = await d.check();
    expect(answer).toMatchObject({ kind: 'refused' });
    expect(answer.kind === 'refused' && answer.time !== null).toBe(true);
    await d.check();
    expect(events.map((e) => e.event)).toEqual(['update_token_refused']);
    expect(host.fileRequests()).toEqual([]);
  });

  it('asks nothing without a stored token', async () => {
    const d = downloader(new VirtualClock(), { token: () => Promise.resolve(null) });
    expect(await d.check()).toMatchObject({ kind: 'failed', reason: 'no_token' });
    expect(host.requests).toEqual([]);
  });

  it('a new target replaces the job for the one before', async () => {
    await host.publishRelease(device.next);
    host.offer(device.next.key);
    host.fault({ kind: 'status', status: 503 });
    const d = downloader(new VirtualClock({ holdSleeps: true }));
    await d.check();
    await d.settled();
    expect(phase(d)).toBe('retrying');
    // The same pointer again keeps the wait.
    await d.check();
    expect(phase(d)).toBe('retrying');
    host.clearFaults();
    host.offer(null);
    await d.check();
    await d.settled();
    expect(phase(d)).toBe('idle');
  });
});

describe('a release already on the disk', () => {
  it('needs nothing of the file host: a pointer back to it works with the host down', async () => {
    await host.publishRelease(device.next);
    host.offer(device.next.key);
    const first = downloader(new VirtualClock());
    await first.check();
    await first.settled();
    await first.stop();
    await expectInstalled(device.next);
    // A later run whose file host answers nothing at all.
    const fileRequests = host.fileRequests().length;
    const d = downloader(new VirtualClock({ holdSleeps: true }), {
      fileBase: 'http://127.0.0.1:9/nowhere',
    });
    await d.check();
    await d.settled();
    expect(d.status()).toMatchObject({ phase: 'waiting', last: { result: 'staged' } });
    expect(d.waiting()).toEqual({
      key: device.next.key,
      dir: join(device.paths.releasesDir, device.next.id),
      repair: false,
    });
    expect(named('update_staged').at(-1)?.fields).toMatchObject({ already: true });
    expect(host.fileRequests()).toHaveLength(fileRequests);
  });

  it('still applies the decide step to it', async () => {
    await host.publishRelease(device.next);
    host.offer(device.next.key);
    const first = downloader(new VirtualClock());
    await first.check();
    await first.settled();
    await first.stop();
    await writeMarks(device.updateDir, { ...device.initialMarks, bad: [device.next.key] });
    const d = downloader(new VirtualClock({ holdSleeps: true }), {
      fileBase: 'http://127.0.0.1:9/nowhere',
    });
    await d.check();
    await d.settled();
    expect(d.status()).toMatchObject({ phase: 'refused', last: { reason: 'bad' } });
  });

  // CMS-319. Only repair mode replaces such a copy (repair.test.ts): here the next release has another
  // name, and the read may pass.
  it('outside repair mode keeps a copy that cannot be read, also when asked to replace it', async () => {
    await host.publishRelease(device.next);
    host.offer(device.next.key);
    const held = join(device.paths.releasesDir, device.next.id);
    await writeFile(held, 'not a directory');
    const clock = new VirtualClock({ holdSleeps: true });
    const d = downloader(clock, { replaceUnreadable: true });
    await d.check();
    await clock.untilHeld();
    expect(named('update_failed')).toHaveLength(1);
    expect(named('update_failed')[0]?.fields).toMatchObject({
      step: 'stage',
      reason: 'unreadable',
    });
    expect(await readFile(held, 'utf8')).toBe('not a directory');
    expect(host.fileRequests().filter((r) => !r.path.endsWith('release.json'))).toEqual([]);
  });
});

describe('the backoff across jobs', () => {
  const release14 = () =>
    signedRelease(device.trust, 14, {
      'bundle/index.html': '<!doctype html><title>14</title>',
      'bundle/app.bin': patterned(20_000, 14),
      'supervisor/main.js': 'process.exit(0); // 14\n',
      'supervisor/package.json': '{"type":"module"}\n',
    });

  it('a pointer that flips back waits before it fetches the release again', async () => {
    const other = release14();
    await host.publishRelease(device.next);
    await host.publishRelease(other);
    const clock = new VirtualClock({ holdSleeps: true });
    const d = downloader(clock);
    host.offer(device.next.key);
    await d.check();
    await d.settled();
    expect(phase(d)).toBe('waiting');
    // The API flips to 14, which replaces 13 on the disk...
    host.offer(other.key);
    await d.check();
    await d.settled();
    expect(d.waiting()).toMatchObject({ key: other.key });
    expect(await readdir(device.paths.releasesDir)).not.toContain(device.next.id);
    // ...and back to 13: not fetched again at once.
    const fetched = rangesOf(appSha()).length;
    host.offer(device.next.key);
    await d.check();
    await d.settled();
    expect(d.status()).toMatchObject({ phase: 'retrying', retryAt: clock.now() + RETRY_FIRST_MS });
    expect(named('update_backoff')).toEqual([
      {
        event: 'update_backoff',
        fields: { sequence: 13, failures: 1, retryInMs: RETRY_FIRST_MS },
      },
    ]);
    expect(rangesOf(appSha())).toHaveLength(fetched);
    clock.advance(RETRY_FIRST_MS);
    await attemptEnd(d);
    expect(phase(d)).toBe('waiting');
    expect(rangesOf(appSha())).toHaveLength(fetched + 1);
    // Each flip back waits twice as long.
    host.offer(other.key);
    await d.check();
    await d.settled();
    expect(d.status()).toMatchObject({ phase: 'retrying', retryAt: clock.now() + RETRY_FIRST_MS });
    clock.advance(RETRY_FIRST_MS);
    await attemptEnd(d);
    expect(phase(d)).toBe('waiting');
    host.offer(device.next.key);
    await d.check();
    await d.settled();
    expect(d.status()).toMatchObject({
      phase: 'retrying',
      retryAt: clock.now() + 2 * RETRY_FIRST_MS,
    });
  });

  it('keeps the failures of a manifest when another target comes between', async () => {
    const other = release14();
    await host.publishRelease(device.next);
    await host.publishRelease(other);
    host.fault({ kind: 'status', status: 503 }, { match: (p) => p.includes('/13/') });
    const clock = new VirtualClock({ holdSleeps: true });
    const d = downloader(clock);
    host.offer(device.next.key);
    await d.check();
    await d.settled();
    clock.advance(RETRY_FIRST_MS);
    await attemptEnd(d);
    expect(named('update_failed')).toHaveLength(2);
    await d.settled();
    host.offer(other.key);
    await d.check();
    await d.settled();
    host.offer(device.next.key);
    await d.check();
    await d.settled();
    // Two failures and one return: the third wait, 20 minutes, not the first.
    expect(d.status()).toMatchObject({
      phase: 'retrying',
      retryAt: clock.now() + 4 * RETRY_FIRST_MS,
    });
  });

  it('a release still on the disk is taken back at once', async () => {
    const other = release14();
    await host.publishRelease(device.next);
    await host.publishRelease(other);
    const clock = new VirtualClock({ holdSleeps: true });
    const d = downloader(clock);
    host.offer(device.next.key);
    await d.check();
    await d.settled();
    // 14 cannot be had, so 13 stays on the disk.
    host.fault({ kind: 'status', status: 503 }, { match: (p) => p.includes('/14/') });
    host.offer(other.key);
    await d.check();
    await d.settled();
    host.offer(device.next.key);
    await d.check();
    await d.settled();
    expect(d.waiting()).toMatchObject({ key: device.next.key });
    expect(named('update_backoff')).toEqual([]);
  });

  it('a 404, no target, or a newer key set version in between is not a flip: the wait is kept, none is added', async () => {
    await host.publishRelease(device.next);
    host.fault({ kind: 'status', status: 503 }, { match: (p) => p.includes('/13/') });
    const clock = new VirtualClock({ holdSleeps: true });
    const d = downloader(clock);
    host.offer(device.next.key);
    await d.check();
    await d.settled();
    const first = { phase: 'retrying', retryAt: RETRY_FIRST_MS };
    expect(d.status()).toMatchObject(first);
    // The pointer route answers 404 once (the API restarts), then names 13 again.
    host.pointer = { status: 404, body: null };
    await d.check();
    await d.settled();
    host.offer(device.next.key);
    await d.check();
    await d.settled();
    expect(d.status()).toMatchObject(first);
    // A pointer with no target, then 13 again.
    host.offer(null);
    await d.check();
    await d.settled();
    host.offer(device.next.key);
    await d.check();
    await d.settled();
    expect(d.status()).toMatchObject(first);
    // A rotation is announced: the same release under key set version 2.
    host.offer(device.next.key, 2);
    await d.check();
    await d.settled();
    expect(d.status()).toMatchObject(first);
    // One failure, the first: nothing in between was counted against the release.
    expect(named('update_backoff')).toEqual([]);
    expect(named('update_failed')).toHaveLength(1);
  });

  it('remembers a bounded number of manifests', async () => {
    host.fault({ kind: 'status', status: 503 });
    const clock = new VirtualClock({ holdSleeps: true });
    const d = downloader(clock);
    const keyOf = (n: number): ReleaseKey => ({
      sequence: 100 + n,
      manifestHash: n.toString(16).padStart(64, '0'),
    });
    // The first, then BACKOFF_ENTRIES others: the first is forgotten.
    for (let n = 0; n <= BACKOFF_ENTRIES; n += 1) {
      host.offer(keyOf(n));
      await d.check();
      await d.settled();
    }
    host.offer(keyOf(0));
    await d.check();
    await d.settled();
    expect(named('update_backoff')).toEqual([]);
    // The second is still known.
    host.offer(keyOf(2));
    await d.check();
    await d.settled();
    expect(named('update_backoff').map((e) => e.fields['sequence'])).toEqual([102]);
  });
});

describe('[B19.2] the decide step', () => {
  it('refuses a release marked bad, and fetches none of its files', async () => {
    await writeMarks(device.updateDir, {
      ...device.initialMarks,
      bad: [device.next.key],
    });
    await host.publishRelease(device.next);
    host.offer(device.next.key);
    const d = downloader(new VirtualClock({ holdSleeps: true }));
    await d.check();
    await d.settled();
    expect(d.status()).toMatchObject({
      phase: 'refused',
      last: { result: 'refused', reason: 'bad' },
    });
    expect(host.fileRequests().map((r) => r.path)).toEqual([releasePath(device.next)]);
    // Refused for this run: the same pointer does not fetch it again.
    await d.check();
    await d.settled();
    expect(host.fileRequests()).toHaveLength(1);
  });

  it('fetches the damaged current release again as a repair', async () => {
    await writeSelection(device.updateDir, {
      ...device.initialSelection,
      current: device.next.key,
      currentDamaged: true,
      previous: device.old.key,
    });
    await host.publishRelease(device.next);
    host.offer(device.next.key);
    const d = downloader(new VirtualClock());
    await d.check();
    await d.settled();
    expect(d.waiting()).toMatchObject({ key: device.next.key, repair: true });
    await expectInstalled(device.next);
  });

  const manifestOf = (overrides: Record<string, unknown>) => {
    const read = readManifest(releaseManifest(undefined, { sequence: 13, ...overrides }));
    if (!read.ok) throw new Error(read.reason);
    return read.manifest;
  };
  const HASH = 'c'.repeat(64);
  const key: ReleaseKey = { sequence: 13, manifestHash: HASH };
  const needs = (...names: string[]) => ({ kind: 'needs', names }) as const;
  const running = { key: { sequence: 12, manifestHash: 'd'.repeat(64) }, state: RUNNING_STATE };
  const base = { selection: EMPTY_SELECTION, marks: EMPTY_MARKS, running, keySetFloor: 0 };

  it.each([
    ['installs an ordinary release', {}, {}, { kind: 'install', repair: false }],
    [
      'refuses by sequence on the bad list',
      {},
      { marks: { ...EMPTY_MARKS, bad: [{ sequence: 13, manifestHash: 'e'.repeat(64) }] } },
      { kind: 'refused', reason: 'bad' },
    ],
    [
      'refuses below the marks floor',
      {},
      { marks: { ...EMPTY_MARKS, floor: 14 } },
      { kind: 'refused', reason: 'below_floor' },
    ],
    [
      'refuses below the key set floor',
      {},
      { keySetFloor: 14 },
      { kind: 'refused', reason: 'below_floor' },
    ],
    [
      'refuses a release that writes what the running one cannot read',
      { state: { reads: [3, 4], writes: 4 } },
      {},
      { kind: 'refused', reason: 'state_incompatible' },
    ],
    [
      'refuses a release that cannot read what the running one writes',
      { state: { reads: [1], writes: 1 } },
      { running: { key: running.key, state: { reads: [1, 2], writes: 2 } } },
      { kind: 'refused', reason: 'state_incompatible' },
    ],
    [
      'refuses a release that cannot read the recorded level',
      { state: { reads: [1], writes: 1 } },
      { selection: { ...EMPTY_SELECTION, level: 2 } },
      { kind: 'refused', reason: 'state_incompatible' },
    ],
    [
      'repairs the current release, below the floor too',
      {},
      {
        selection: { ...EMPTY_SELECTION, current: key, currentDamaged: true },
        marks: { ...EMPTY_MARKS, floor: 20 },
      },
      { kind: 'install', repair: true },
    ],
    [
      'repairs the demoted release in repair mode',
      {},
      { selection: { ...EMPTY_SELECTION, demoted: key } },
      { kind: 'install', repair: true },
    ],
    [
      'installs a confirmed release in repair mode on the recorded level only',
      { state: { reads: [5], writes: 5 } },
      {
        selection: { ...EMPTY_SELECTION, level: 5 },
        marks: { ...EMPTY_MARKS, confirmed: [{ release: key, minSequence: 1 }] },
        repairMode: true,
      },
      { kind: 'install', repair: true },
    ],
    [
      'judges a confirmed release against the running one outside repair mode',
      { state: { reads: [5], writes: 5 } },
      {
        selection: { ...EMPTY_SELECTION, level: 5 },
        marks: { ...EMPTY_MARKS, confirmed: [{ release: key, minSequence: 1 }] },
      },
      { kind: 'refused', reason: 'state_incompatible' },
    ],
    [
      'refuses in repair mode a release never confirmed, and one the level forbids',
      { state: { reads: [5], writes: 5 } },
      { selection: { ...EMPTY_SELECTION, level: 5 }, repairMode: true },
      { kind: 'refused', reason: 'state_incompatible' },
    ],
    [
      'judges the level by the marks when they record a higher one than the selection, in repair mode too',
      { state: { reads: [1], writes: 1 } },
      {
        selection: { ...EMPTY_SELECTION, level: null },
        marks: { ...EMPTY_MARKS, level: 5, confirmed: [{ release: key, minSequence: 1 }] },
        repairMode: true,
      },
      { kind: 'refused', reason: 'state_incompatible' },
    ],
    [
      'judges an ordinary release by the marks’ higher level',
      { state: { reads: [1], writes: 1 } },
      { selection: { ...EMPTY_SELECTION, level: 1 }, marks: { ...EMPTY_MARKS, level: 2 } },
      { kind: 'refused', reason: 'state_incompatible' },
    ],
    [
      'refuses a repair the recorded level forbids',
      {},
      { selection: { ...EMPTY_SELECTION, current: key, level: 4 } },
      { kind: 'refused', reason: 'state_incompatible' },
    ],
    // The image's features (design 17.5): an ordinary install only.
    [
      'installs a release whose every need the image has',
      {},
      { needs: needs('fetcher-1'), imageFeatures: ['display-mode-1', 'fetcher-1'] },
      { kind: 'install', repair: false },
    ],
    [
      'installs a release with an empty list of needs on an image with no feature',
      {},
      { needs: needs(), imageFeatures: [] },
      { kind: 'install', repair: false },
    ],
    [
      'skips a release that needs a feature the image lacks, and names it',
      {},
      { needs: needs('fetcher-1'), imageFeatures: ['display-mode-1'] },
      { kind: 'refused', reason: 'image_feature', feature: 'fetcher-1' },
    ],
    [
      'skips for a need when it is told of no feature at all',
      {},
      { needs: needs('fetcher-1') },
      { kind: 'refused', reason: 'image_feature', feature: 'fetcher-1' },
    ],
    [
      "names the first missing need in the release's order",
      {},
      { needs: needs('fetcher-1', 'zoom-2', 'display-mode-1'), imageFeatures: ['fetcher-1'] },
      { kind: 'refused', reason: 'image_feature', feature: 'zoom-2' },
    ],
    [
      'skips a release whose list of needs is malformed, whatever the image has',
      {},
      { needs: { kind: 'invalid' }, imageFeatures: ['fetcher-1'] },
      { kind: 'refused', reason: 'image_features_invalid' },
    ],
    [
      'skips for the feature before it looks at the state levels',
      { state: { reads: [1, 2], writes: 2 } },
      { needs: needs('fetcher-1') },
      { kind: 'refused', reason: 'image_feature', feature: 'fetcher-1' },
    ],
    [
      'skips for a malformed list before it looks at the recorded level',
      {},
      { needs: { kind: 'invalid' }, selection: { ...EMPTY_SELECTION, level: 2 } },
      { kind: 'refused', reason: 'image_features_invalid' },
    ],
    [
      'refuses a bad release as bad, not as a skip',
      {},
      {
        needs: needs('fetcher-1'),
        marks: { ...EMPTY_MARKS, bad: [{ sequence: 13, manifestHash: 'e'.repeat(64) }] },
      },
      { kind: 'refused', reason: 'bad' },
    ],
    [
      'refuses a release below the floor as that, not as a skip',
      {},
      { needs: { kind: 'invalid' }, keySetFloor: 14 },
      { kind: 'refused', reason: 'below_floor' },
    ],
    [
      'never skips the repair target: a missing feature',
      {},
      {
        needs: needs('fetcher-1'),
        selection: { ...EMPTY_SELECTION, current: key, currentDamaged: true },
      },
      { kind: 'install', repair: true },
    ],
    [
      'never skips the repair target: a malformed list',
      {},
      { needs: { kind: 'invalid' }, selection: { ...EMPTY_SELECTION, demoted: key } },
      { kind: 'install', repair: true },
    ],
    [
      'never skips a confirmed release in repair mode',
      {},
      {
        needs: needs('fetcher-1'),
        marks: { ...EMPTY_MARKS, confirmed: [{ release: key, minSequence: 1 }] },
        repairMode: true,
      },
      { kind: 'install', repair: true },
    ],
    // Repair mode never judges the features: what makes a release a repair there is read from
    // the disk a second time, and a read that comes back empty must not make a skip of it.
    [
      'never skips in repair mode, a release it does not find confirmed either: a missing feature',
      {},
      { needs: needs('fetcher-1'), repairMode: true },
      { kind: 'install', repair: false },
    ],
    [
      'never skips in repair mode: a malformed list, and nothing recorded could be read',
      {},
      { needs: { kind: 'invalid' }, selection: null, marks: null, repairMode: true },
      { kind: 'install', repair: false },
    ],
    [
      'skips the same release outside repair mode: a missing feature',
      {},
      { needs: needs('fetcher-1'), repairMode: false },
      { kind: 'refused', reason: 'image_feature', feature: 'fetcher-1' },
    ],
    [
      'skips the same release outside repair mode: a malformed list, and nothing recorded',
      {},
      { needs: { kind: 'invalid' }, selection: null, marks: null },
      { kind: 'refused', reason: 'image_features_invalid' },
    ],
    [
      'still refuses in repair mode a release the running one cannot follow',
      { state: { reads: [3, 4], writes: 4 } },
      { needs: needs('fetcher-1'), repairMode: true },
      { kind: 'refused', reason: 'state_incompatible' },
    ],
    // A release confirmed before ran on this device's image: a channel moved back to it.
    [
      'never skips a confirmed release outside repair mode: a trial, as before',
      {},
      {
        needs: needs('fetcher-1'),
        marks: { ...EMPTY_MARKS, confirmed: [{ release: key, minSequence: 1 }] },
      },
      { kind: 'install', repair: false },
    ],
    [
      'never skips a confirmed release outside repair mode: a malformed list',
      {},
      {
        needs: { kind: 'invalid' },
        imageFeatures: ['fetcher-1'],
        marks: { ...EMPTY_MARKS, confirmed: [{ release: key, minSequence: 1 }] },
      },
      { kind: 'install', repair: false },
    ],
    [
      'skips a release when only its neighbours were confirmed: its sequence, or its hash, alone',
      {},
      {
        needs: needs('fetcher-1'),
        marks: {
          ...EMPTY_MARKS,
          confirmed: [
            { release: { sequence: 13, manifestHash: 'e'.repeat(64) }, minSequence: 1 },
            { release: { sequence: 11, manifestHash: HASH }, minSequence: 1 },
          ],
        },
      },
      { kind: 'refused', reason: 'image_feature', feature: 'fetcher-1' },
    ],
    [
      'still judges a confirmed release against the running one, whatever it needs',
      { state: { reads: [3, 4], writes: 4 } },
      {
        needs: needs('fetcher-1'),
        marks: { ...EMPTY_MARKS, confirmed: [{ release: key, minSequence: 1 }] },
      },
      { kind: 'refused', reason: 'state_incompatible' },
    ],
  ] as const)('%s', (_name, manifest, facts, expected) => {
    expect(decideDownload(manifestOf(manifest), HASH, { ...base, ...facts })).toEqual(expected);
  });
});

describe('[CMS-82] a release that needs an image feature (design 17.5)', () => {
  /** An image whose file lists `names`. */
  const imageWith = (...names: string[]): ImageFeatures => ({ names, source: 'file', fault: null });
  /** Release 13 again, with a list of needs in its signed manifest. */
  const needing = (imageFeatures: unknown) =>
    signedRelease(device.trust, 13, nextFiles(), { imageFeatures });
  const exists = (path: string) =>
    access(path).then(
      () => true,
      () => false,
    );
  /** Nothing of `release` is on the disk, under its final name or as a download. */
  async function expectNothingStaged(release: TestRelease): Promise<void> {
    expect(await exists(join(device.paths.releasesDir, release.id))).toBe(false);
    expect(await exists(downloadDirOf(device.paths, release.key.manifestHash))).toBe(false);
    expect(await readdir(device.paths.releasesDir)).toEqual([device.old.id]);
  }
  /** Stages `release` with a downloader whose image has all it needs, and ends that run. */
  async function stagedBefore(release: TestRelease, image: ImageFeatures): Promise<void> {
    await host.publishRelease(release);
    host.offer(release.key);
    const first = downloader(new VirtualClock(), { imageFeatures: image });
    await first.check();
    await first.settled();
    expect(first.waiting()?.key).toEqual(release.key);
    await first.stop();
    await expectInstalled(release);
    events = [];
  }
  /**
   * Puts `release` under its final name as a supervisor older than the skip left it: that one
   * staged every release, also one this downloader would skip for a malformed list.
   */
  async function stagedByOlder(release: TestRelease): Promise<void> {
    const files: Record<string, Buffer> = {};
    for (const file of release.release.manifest.files) {
      files[file.path] = release.bytesBySha.get(file.sha256) ?? Buffer.alloc(0);
    }
    await writeReleaseTree(device.paths.releasesDir, {
      signers: [],
      files,
      releaseFile: release.release.bytes,
      name: release.id,
    });
    await expectInstalled(release);
    host.offer(release.key);
  }
  const NOWHERE = 'http://127.0.0.1:9/nowhere';

  it('a fresh release is skipped: only release.json asked for, nothing staged, nothing waiting', async () => {
    const release = needing(['fetcher-1', 'display-mode-1']);
    await host.publishRelease(release);
    host.offer(release.key);
    const reports: AttemptReport[] = [];
    const d = downloader(new VirtualClock({ holdSleeps: true }), {
      imageFeatures: imageWith('fetcher-1'),
      onOutcome: (report) => reports.push(report),
    });
    await d.check();
    await d.settled();
    expect(d.status()).toEqual({
      phase: 'refused',
      target: release.key,
      retryAt: null,
      last: { result: 'refused', sequence: 13, reason: 'image_feature' },
    });
    expect(d.waiting()).toBeNull();
    expect(host.fileRequests().map((r) => r.path)).toEqual([releasePath(release)]);
    await expectNothingStaged(release);
    expect(reports).toEqual([
      {
        outcome: {
          kind: 'refused',
          target: release.key,
          reason: 'image_feature',
          feature: 'display-mode-1',
          source: 'file',
        },
        failures: 0,
        hashFailures: 0,
        retryInMs: null,
      },
    ]);
    expect(named('update_refused')).toEqual([
      {
        event: 'update_refused',
        fields: {
          sequence: 13,
          reason: 'image_feature',
          feature: 'display-mode-1',
          source: 'file',
        },
      },
    ]);
    // Once per pointer: the next checks of this run ask the host nothing and log nothing.
    await d.check();
    await d.settled();
    await d.check();
    await d.settled();
    expect(host.fileRequests()).toHaveLength(1);
    expect(named('update_refused')).toHaveLength(1);
    expect(named('update_failed')).toEqual([]);
    expect(phase(d)).toBe('refused');
  });

  it('a downloader told of no feature skips whatever needs one, and says the list was inferred', async () => {
    const release = needing(['fetcher-1']);
    await host.publishRelease(release);
    host.offer(release.key);
    const d = downloader(new VirtualClock({ holdSleeps: true }));
    await d.check();
    await d.settled();
    expect(d.status().last).toEqual({ result: 'refused', sequence: 13, reason: 'image_feature' });
    expect(named('update_refused')[0]?.fields).toEqual({
      sequence: 13,
      reason: 'image_feature',
      feature: 'fetcher-1',
      source: 'inferred',
    });
    await expectNothingStaged(release);
  });

  it('a name the supervisor has never heard of is a name the image lacks', async () => {
    const release = needing(['hologram-7']);
    await host.publishRelease(release);
    host.offer(release.key);
    const d = downloader(new VirtualClock({ holdSleeps: true }), {
      imageFeatures: { names: ['fetcher-1'], source: 'inferred', fault: null },
    });
    await d.check();
    await d.settled();
    expect(named('update_refused')[0]?.fields).toEqual({
      sequence: 13,
      reason: 'image_feature',
      feature: 'hologram-7',
      source: 'inferred',
    });
    expect(host.fileRequests().map((r) => r.path)).toEqual([releasePath(release)]);
  });

  it('a malformed list is skipped with its own reason and no name', async () => {
    const release = needing(['fetcher-1', 'Fetcher 2']);
    await host.publishRelease(release);
    host.offer(release.key);
    const d = downloader(new VirtualClock({ holdSleeps: true }), {
      imageFeatures: imageWith('fetcher-1'),
    });
    await d.check();
    await d.settled();
    expect(d.status()).toMatchObject({
      phase: 'refused',
      last: { result: 'refused', sequence: 13, reason: 'image_features_invalid' },
    });
    expect(named('update_refused')).toEqual([
      { event: 'update_refused', fields: { sequence: 13, reason: 'image_features_invalid' } },
    ]);
    expect(host.fileRequests().map((r) => r.path)).toEqual([releasePath(release)]);
    await expectNothingStaged(release);
  });

  it('a release whose needs the image has is staged as any other', async () => {
    const release = needing(['display-mode-1', 'fetcher-1']);
    await host.publishRelease(release);
    host.offer(release.key);
    const d = downloader(new VirtualClock(), {
      imageFeatures: imageWith('chromium-unthrottled-1', 'display-mode-1', 'fetcher-1'),
    });
    await d.check();
    await d.settled();
    expect(d.waiting()).toMatchObject({ key: release.key, repair: false });
    await expectInstalled(release);
    expect(named('update_refused')).toEqual([]);
  });

  it('a release already staged is skipped too: the host not asked, the release left on the disk', async () => {
    const release = needing(['display-mode-1']);
    await stagedBefore(release, imageWith('display-mode-1'));
    const requests = host.fileRequests().length;
    // A later run on an image that lacks the feature, with a file host that answers nothing.
    const d = downloader(new VirtualClock({ holdSleeps: true }), {
      fileBase: NOWHERE,
      imageFeatures: imageWith('fetcher-1'),
    });
    await d.check();
    await d.settled();
    expect(d.status()).toMatchObject({
      phase: 'refused',
      last: { result: 'refused', sequence: 13, reason: 'image_feature' },
    });
    expect(d.waiting()).toBeNull();
    expect(named('update_refused')).toEqual([
      {
        event: 'update_refused',
        fields: {
          sequence: 13,
          reason: 'image_feature',
          feature: 'display-mode-1',
          source: 'file',
        },
      },
    ]);
    expect(named('update_staged')).toEqual([]);
    expect(host.fileRequests()).toHaveLength(requests);
    // It stays: the ordinary clean-up removes it once it is no longer the target.
    await expectInstalled(release);
    await d.check();
    await d.settled();
    expect(named('update_refused')).toHaveLength(1);
  });

  it('a staged release with a malformed list is skipped from its own release.json', async () => {
    const release = needing({ fetcher: 1 });
    await stagedByOlder(release);
    const d = downloader(new VirtualClock({ holdSleeps: true }), { fileBase: NOWHERE });
    await d.check();
    await d.settled();
    expect(d.status().last).toEqual({
      result: 'refused',
      sequence: 13,
      reason: 'image_features_invalid',
    });
    expect(d.waiting()).toBeNull();
  });

  it('a staged release whose needs the image has waits as before', async () => {
    const release = needing(['fetcher-1']);
    await stagedBefore(release, imageWith('fetcher-1'));
    const d = downloader(new VirtualClock({ holdSleeps: true }), {
      fileBase: NOWHERE,
      imageFeatures: imageWith('fetcher-1'),
    });
    await d.check();
    await d.settled();
    expect(d.waiting()).toEqual({
      key: release.key,
      dir: join(device.paths.releasesDir, release.id),
      repair: false,
    });
    expect(named('update_staged').at(-1)?.fields).toMatchObject({ already: true });
  });

  describe('a repair is never skipped', () => {
    const asRepairTarget = (release: TestRelease) =>
      writeSelection(device.updateDir, {
        ...device.initialSelection,
        current: release.key,
        currentDamaged: true,
        previous: device.old.key,
      });

    it('the damaged current release is fetched again on an image that lacks what it needs', async () => {
      const release = needing(['display-mode-1']);
      await asRepairTarget(release);
      await host.publishRelease(release);
      host.offer(release.key);
      const d = downloader(new VirtualClock(), { imageFeatures: imageWith() });
      await d.check();
      await d.settled();
      expect(d.waiting()).toMatchObject({ key: release.key, repair: true });
      await expectInstalled(release);
      expect(named('update_refused')).toEqual([]);
    });

    it('with a malformed list too, and when it is already under its final name', async () => {
      const release = needing('everything');
      await stagedByOlder(release);
      await asRepairTarget(release);
      const d = downloader(new VirtualClock({ holdSleeps: true }), { fileBase: NOWHERE });
      await d.check();
      await d.settled();
      expect(d.waiting()).toMatchObject({ key: release.key, repair: true });
      expect(named('update_staged').at(-1)?.fields).toEqual({
        sequence: 13,
        already: true,
        repair: true,
      });
    });

    it('in repair mode a release confirmed before is fetched, whatever it needs', async () => {
      const release = needing(['display-mode-1']);
      await writeMarks(device.updateDir, {
        ...device.initialMarks,
        confirmed: [...device.initialMarks.confirmed, { release: release.key, minSequence: 9 }],
      });
      await host.publishRelease(release);
      host.offer(release.key);
      const d = downloader(new VirtualClock(), { repairMode: true, imageFeatures: imageWith() });
      await d.check();
      await d.settled();
      expect(d.waiting()).toMatchObject({ key: release.key, repair: true });
      await expectInstalled(release);
    });

    it('in repair mode a release the marks no longer name is fetched too, and the same one is a skip outside it', async () => {
      // What repair.ts read as confirmed may not be read again (a card that fails): no skip.
      const release = needing(['display-mode-1']);
      await host.publishRelease(release);
      host.offer(release.key);
      const d = downloader(new VirtualClock(), { repairMode: true, imageFeatures: imageWith() });
      await d.check();
      await d.settled();
      expect(d.waiting()).toMatchObject({ key: release.key, repair: false });
      await expectInstalled(release);
      expect(named('update_refused')).toEqual([]);
    });
  });

  describe('a release confirmed before is never skipped', () => {
    const confirmedBefore = (release: TestRelease) =>
      writeMarks(device.updateDir, {
        ...device.initialMarks,
        confirmed: [...device.initialMarks.confirmed, { release: release.key, minSequence: 9 }],
      });

    it('outside repair mode it is fetched and waits as a trial, whatever it needs', async () => {
      const release = needing(['display-mode-1']);
      await confirmedBefore(release);
      await host.publishRelease(release);
      host.offer(release.key);
      const d = downloader(new VirtualClock(), { imageFeatures: imageWith() });
      await d.check();
      await d.settled();
      expect(d.waiting()).toMatchObject({ key: release.key, repair: false });
      await expectInstalled(release);
      expect(named('update_refused')).toEqual([]);
    });

    it('with a malformed list too', async () => {
      const release = needing('everything');
      await confirmedBefore(release);
      await host.publishRelease(release);
      host.offer(release.key);
      const d = downloader(new VirtualClock(), { imageFeatures: imageWith('fetcher-1') });
      await d.check();
      await d.settled();
      expect(d.waiting()).toMatchObject({ key: release.key, repair: false });
      expect(named('update_refused')).toEqual([]);
    });

    it('the same release, confirmed by no mark, is skipped', async () => {
      // The other half: a release of the same sequence was confirmed, with another hash.
      const release = needing(['display-mode-1']);
      await confirmedBefore({
        ...release,
        key: { sequence: release.key.sequence, manifestHash: 'e'.repeat(64) },
      });
      await host.publishRelease(release);
      host.offer(release.key);
      const d = downloader(new VirtualClock({ holdSleeps: true }), { imageFeatures: imageWith() });
      await d.check();
      await d.settled();
      expect(d.status().last).toEqual({ result: 'refused', sequence: 13, reason: 'image_feature' });
      expect(d.waiting()).toBeNull();
      expect(host.fileRequests().map((r) => r.path)).toEqual([releasePath(release)]);
    });
  });

  describe('a staged release.json that cannot be read again', () => {
    /** The disk, but the second read of a staged release.json (the needs') fails or lies. */
    const rereadAs = (read: (path: string) => Promise<Buffer>): DownloaderDeps['fs'] => ({
      ...realFileOps,
      read: (path, position, length) =>
        path.startsWith(device.paths.releasesDir) && path.endsWith(RELEASE_FILE)
          ? read(path)
          : realFileOps.read(path, position, length),
    });
    const failing = () =>
      rereadAs(() =>
        Promise.reject(Object.assign(new Error('input/output error'), { code: 'EIO' })),
      );

    it('is a failed attempt for an ordinary install, never a skip, and is tried again', async () => {
      const release = needing(['display-mode-1']);
      await stagedBefore(release, imageWith('display-mode-1'));
      const clock = new VirtualClock({ holdSleeps: true });
      const d = downloader(clock, { fileBase: NOWHERE, fs: failing() });
      await d.check();
      await d.settled();
      expect(d.status()).toMatchObject({
        phase: 'retrying',
        retryAt: RETRY_FIRST_MS,
        last: { result: 'failed', sequence: 13, reason: 'unreadable' },
      });
      expect(d.waiting()).toBeNull();
      expect(named('update_failed')[0]?.fields).toEqual({
        sequence: 13,
        step: 'stage',
        reason: 'unreadable',
        retryInMs: RETRY_FIRST_MS,
        file: null,
      });
      expect(named('update_refused')).toEqual([]);
    });

    it('bytes with another hash are not parsed: the same failure, not the other file’s needs', async () => {
      // The file read back is a signed release.json of the same length and another manifest,
      // whose one need this image has. Read without the hash, the release would be staged.
      const release = needing(['display-mode-1']);
      const other = needing(['display-mode-2']);
      expect(other.release.bytes).toHaveLength(release.release.bytes.length);
      expect(other.key.manifestHash).not.toBe(release.key.manifestHash);
      await stagedBefore(release, imageWith('display-mode-1'));
      const d = downloader(new VirtualClock({ holdSleeps: true }), {
        fileBase: NOWHERE,
        imageFeatures: imageWith('display-mode-2'),
        fs: rereadAs(() => Promise.resolve(Buffer.from(other.release.bytes))),
      });
      await d.check();
      await d.settled();
      expect(d.status().last).toEqual({ result: 'failed', sequence: 13, reason: 'unreadable' });
      expect(d.waiting()).toBeNull();
      expect(named('update_refused')).toEqual([]);
    });

    it('a file that grew since it was looked at is not read as the release’s', async () => {
      const release = needing(['display-mode-1']);
      await stagedBefore(release, imageWith('display-mode-1'));
      const d = downloader(new VirtualClock({ holdSleeps: true }), {
        fileBase: NOWHERE,
        imageFeatures: imageWith('display-mode-1'),
        fs: rereadAs(() =>
          Promise.resolve(Buffer.concat([Buffer.from(release.release.bytes), Buffer.from('\n')])),
        ),
      });
      await d.check();
      await d.settled();
      expect(d.status().last).toEqual({ result: 'failed', sequence: 13, reason: 'unreadable' });
    });

    it('does not stop a repair, and does not hide another refusal', async () => {
      const release = needing(['display-mode-1']);
      await stagedBefore(release, imageWith('display-mode-1'));
      await writeSelection(device.updateDir, {
        ...device.initialSelection,
        current: release.key,
        currentDamaged: true,
        previous: device.old.key,
      });
      const repairing = downloader(new VirtualClock({ holdSleeps: true }), {
        fileBase: NOWHERE,
        fs: failing(),
      });
      await repairing.check();
      await repairing.settled();
      expect(repairing.waiting()).toMatchObject({ key: release.key, repair: true });
      await repairing.stop();

      await writeSelection(device.updateDir, device.initialSelection);
      await writeMarks(device.updateDir, { ...device.initialMarks, bad: [release.key] });
      const refusing = downloader(new VirtualClock({ holdSleeps: true }), {
        fileBase: NOWHERE,
        fs: failing(),
      });
      await refusing.check();
      await refusing.settled();
      expect(refusing.status().last).toEqual({ result: 'refused', sequence: 13, reason: 'bad' });
    });

    it('does not stop a release confirmed before, nor anything in repair mode: its needs are not judged there', async () => {
      const release = needing(['display-mode-1']);
      await stagedBefore(release, imageWith('display-mode-1'));
      // Repair mode, and neither the selection nor the marks name the release.
      const repairing = downloader(new VirtualClock({ holdSleeps: true }), {
        fileBase: NOWHERE,
        repairMode: true,
        fs: failing(),
      });
      await repairing.check();
      await repairing.settled();
      expect(repairing.waiting()).toMatchObject({ key: release.key, repair: false });
      await repairing.stop();

      await writeMarks(device.updateDir, {
        ...device.initialMarks,
        confirmed: [...device.initialMarks.confirmed, { release: release.key, minSequence: 9 }],
      });
      const again = downloader(new VirtualClock({ holdSleeps: true }), {
        fileBase: NOWHERE,
        fs: failing(),
      });
      await again.check();
      await again.settled();
      expect(again.waiting()).toMatchObject({ key: release.key, repair: false });
      expect(named('update_failed')).toEqual([]);
      expect(named('update_refused')).toEqual([]);
      expect(named('update_staged').at(-1)?.fields).toMatchObject({ already: true });
    });
  });
});

/** The key set of `bytes`, verified under the device's roots: to sign the test release under. */
function rotatedKeySet(bytes: Buffer) {
  const result = verifyKeySet(bytes, device.trust.roots, null);
  if (!result.ok) throw new Error(result.reason);
  return result.keySet;
}
