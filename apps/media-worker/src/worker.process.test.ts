// The worker's loop with real children (CMS-17, docs/portal-v2/stage-c-documents.md section 5.2,
// "No mixed mode"). This test's host has no tinnox-confine and may have no Landlock, so a script
// stands in for the helper: it answers the self-test as a host that confines does, and starts the
// job's program without confining it. A worker whose helper is missing, or whose job folder a
// confined child cannot read, refuses every job, images included, documents on or off. The real
// helper is proven where Landlock exists: tests/integration/media-worker-documents.test.ts.
import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { MediaJobResultSchema, type MediaJobResult } from '@tinnox/contracts';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { canaryPdf, JOB_FOLDER_UNREADABLE } from './selftest.ts';
import { createWorker } from './worker.ts';

const limits = {
  maxBytes: 10 * 1024 * 1024,
  maxImageSidePx: 8192,
  maxImagePixels: 40_000_000,
  maxVideoWidthPx: 3840,
  maxVideoHeightPx: 2160,
  maxVideoDurationMs: 600_000,
  maxDocumentPages: 50,
  timeoutMs: 30_000,
};

interface Run {
  readonly jobsDir: string;
  /** Where the worker looks for tinnox-confine. */
  readonly helper: string;
  readonly events: { event: string; fields: Record<string, unknown> }[];
  job(bytes: Buffer, over?: Partial<typeof limits>): string;
  verdict(jobId: string): Promise<MediaJobResult>;
  stop(): Promise<void>;
}

/**
 * Stands in for tinnox-confine, for this file only. The self-test's probe gets the answers of a
 * host that confines (EACCES 13 from Landlock, EPERM 1 from the filter), and of one that does not
 * for the bare control, which must also really remove its file. `unreadable` answers as Docker
 * Desktop does for a file in a folder shared from the host: a confined child may not open it.
 * `fails-once` fails the first thing it is asked, as a time-out would, and so the first self-test.
 * `parsers-fail` confines its probe, and ends every other program: a broken image library.
 * Every program started through it is written to `<path>.log`, a line each.
 */
type StandIn = 'confines' | 'job-folder-unreadable' | 'fails-once' | 'parsers-fail';
function standInHelper(path: string, kind: StandIn = 'confines'): void {
  const lines = [
    '#!/bin/sh',
    ...(kind === 'fails-once' ? ['[ -e "$0.failed" ] || { : >"$0.failed"; exit 1; }'] : []),
    'while [ $# -gt 0 ]; do',
    '  case "$1" in',
    '    --) shift; echo "$*" >>"$0.log"',
    ...(kind === 'parsers-fail' ? ['      [ "$1" = "$0" ] || exit 1'] : []),
    '      STAND_IN_CONFINED=1 exec "$@" ;;',
    '    --probe) shift; break ;;',
    '  esac',
    '  shift',
    'done',
    'for action in "$@"; do',
    '  value=0',
    '  if [ -z "$STAND_IN_CONFINED" ]; then',
    '    case "$action" in',
    '      unlink:*) rm "${action#unlink:}" ;;',
    '      extra-descriptors | environment) value=1 ;;',
    '    esac',
    '  else',
    '    case "$action" in',
    `      read:*/.selftest-*-input) value=${kind === 'job-folder-unreadable' ? '13' : '0'} ;;`,
    '      read:*/input) value=0 ;;',
    '      read:* | list:* | write:* | create:* | mkdir:* | unlink:*) value=13 ;;',
    '      extra-descriptors | environment) value=0 ;;',
    '      no-new-privs) value=1 ;;',
    '      seccomp-mode) value=2 ;;',
    '      landlock-abi) value=8 ;;',
    '      *) value=1 ;;',
    '    esac',
    '  fi',
    '  echo "$action $value"',
    'done',
  ];
  writeFileSync(path, `${lines.join('\n')}\n`);
  chmodSync(path, 0o755);
}

const runs: Run[] = [];
afterEach(async () => {
  for (const run of runs.splice(0)) {
    await run.stop();
    rmSync(run.jobsDir, { recursive: true, force: true });
  }
});

function start(
  documents: boolean,
  prepare: (run: Run) => unknown = () => undefined,
  options: {
    aliveIntervalMs?: number;
    retestIntervalMs?: number;
    onEvent?: (event: string) => void;
    /** What stands at the helper's path; by default a stand-in that confines nothing. */
    helper?: StandIn | 'missing' | 'hangs';
  } = {},
): Run {
  const jobsDir = mkdtempSync(join(tmpdir(), 'tinnox-worker-'));
  const inbox = join(jobsDir, 'inbox');
  const outbox = join(jobsDir, 'outbox');
  mkdirSync(inbox);
  mkdirSync(outbox);
  chmodSync(outbox, 0o1777);
  const events: Run['events'] = [];
  const stopping = new AbortController();
  let order = 0;
  let running: Promise<void> = Promise.resolve();
  const helper = join(jobsDir, 'tinnox-confine-stand-in');
  const run: Run = {
    jobsDir,
    helper,
    events,
    job: (bytes, over = {}) => {
      const jobId = randomUUID();
      writeFileSync(join(inbox, jobId), bytes);
      const spec = join(inbox, `${jobId}.json`);
      writeFileSync(
        spec,
        JSON.stringify({ schemaVersion: 1, jobId, limits: { ...limits, ...over } }),
      );
      // Oldest first: each job a second after the one before.
      const at = new Date(Date.now() - 600_000 + order * 1000);
      order += 1;
      utimesSync(spec, at, at);
      return jobId;
    },
    verdict: async (jobId) => {
      const path = join(outbox, `${jobId}.json`);
      for (let tries = 0; tries < 600 && !existsSync(path); tries += 1) await sleep(50);
      return MediaJobResultSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
    },
    stop: async () => {
      stopping.abort();
      await running;
    },
  };
  prepare(run);
  if (options.helper === 'hangs') {
    writeFileSync(helper, '#!/bin/sh\necho started >>"$0.log"\nexec sleep 2\n');
    chmodSync(helper, 0o755);
  } else if (options.helper !== 'missing') {
    standInHelper(helper, options.helper);
  }
  const worker = createWorker({
    jobsDir,
    documents,
    helper,
    log: (event, fields = {}) => {
      events.push({ event, fields });
      options.onEvent?.(event);
    },
    ...(options.aliveIntervalMs === undefined ? {} : { aliveIntervalMs: options.aliveIntervalMs }),
    ...(options.retestIntervalMs === undefined
      ? {}
      : { retestIntervalMs: options.retestIntervalMs }),
  });
  running = worker.run(stopping.signal);
  runs.push(run);
  return run;
}

const png = (): Promise<Buffer> =>
  sharp({ create: { width: 800, height: 400, channels: 3, background: '#336699' } })
    .png()
    .toBuffer();

// Each worker first runs its self-test, which starts two children of its own.
const slow = { timeout: 40_000 };

describe('a worker whose self-test passes, with documents off', slow, () => {
  it('inspects an image in a child', async () => {
    const run = start(false);
    const jobId = run.job(await png());
    expect(await run.verdict(jobId)).toMatchObject({
      outcome: 'accepted',
      kind: 'image',
      mimeType: 'image/png',
      width: 800,
      height: 400,
    });
    const thumb = await sharp(
      readFileSync(join(run.jobsDir, 'outbox', `${jobId}.thumb.jpg`)),
    ).metadata();
    expect(thumb).toMatchObject({ format: 'jpeg', width: 480, height: 240 });
    expect(run.events.find((e) => e.event === 'worker_mode')?.fields).toEqual({
      confinement: 'confined',
      documents: false,
    });
  });

  it('[B8] starts every job’s child through the confinement helper', async () => {
    const run = start(false);
    const jobs = [run.job(await png()), run.job(canaryPdf()), run.job(Buffer.from('text'))];
    for (const jobId of jobs) await run.verdict(jobId);
    const started = readFileSync(join(run.jobsDir, 'tinnox-confine-stand-in.log'), 'utf8');
    for (const jobId of jobs) {
      expect(started.split('\n').filter((line) => line.includes(jobId))).toHaveLength(1);
    }
  });

  it('refuses a PDF as unsupported and renders nothing', async () => {
    const run = start(false);
    const jobId = run.job(canaryPdf());
    expect(await run.verdict(jobId)).toMatchObject({
      outcome: 'rejected',
      errorCode: 'unsupported_type',
    });
    expect(
      readdirSync(join(run.jobsDir, 'outbox')).filter((name) => name.includes('pages')),
    ).toEqual([]);
  });

  it('fails a job whose time is up and goes on to the next: the worker no longer ends', async () => {
    const run = start(false, (r) => {
      // One millisecond: no child can answer in it.
      r.job(Buffer.alloc(0), { timeoutMs: 1 });
    });
    const [first] = readdirSync(join(run.jobsDir, 'inbox')).filter(
      (name) => !name.endsWith('.json'),
    );
    const next = run.job(await png());
    expect(await run.verdict(first ?? '')).toMatchObject({
      outcome: 'rejected',
      errorCode: 'inspection_timeout',
    });
    expect(await run.verdict(next)).toMatchObject({ outcome: 'accepted' });
  });

  it('[B8] keeps touching its liveness file while a job runs (CMS-17 section 5.7)', async () => {
    // The API keeps a waiting job's deadline only while the file is fresh, so a job that takes
    // its two minutes must not leave it a minute old. Between the job's start marker and its
    // verdict the loop touches nothing: only the timer can move the file's time.
    let atVerdict = 0;
    const image = await png();
    const run = start(false, () => undefined, {
      aliveIntervalMs: 10,
      // Logged inside the job, before the loop's next touch.
      onEvent: (event) => {
        if (event === 'job_accepted') atVerdict = statSync(alive).mtimeMs;
      },
    });
    const alive = join(run.jobsDir, 'outbox', '.worker-alive');
    const jobId = run.job(image);
    expect(await run.verdict(jobId)).toMatchObject({ outcome: 'accepted' });
    // The job began when the worker wrote its start marker, which nothing rewrites, so its time
    // is read afterwards. A loop that waited for the marker could read the file's time late on a
    // busy runner, past a touch, and fail when the job then ended before the next one (CMS-141).
    const atStart = statSync(join(run.jobsDir, 'outbox', `${jobId}.started`)).mtimeMs;
    expect(atVerdict).toBeGreaterThan(atStart);
  });

  it('rejects damaged, empty and oversize files with the reasons it always gave', async () => {
    const run = start(false);
    const garbage = run.job(
      Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(500, 7)]),
    );
    const empty = run.job(Buffer.alloc(0));
    const large = run.job(await png(), { maxBytes: 100 });
    const text = run.job(Buffer.from('hello, I am not media'));
    expect(await run.verdict(garbage)).toMatchObject({ errorCode: 'corrupt' });
    expect(await run.verdict(empty)).toMatchObject({ errorCode: 'empty_file' });
    expect(await run.verdict(large)).toMatchObject({ errorCode: 'file_too_large' });
    expect(await run.verdict(text)).toMatchObject({ errorCode: 'unrecognised_type' });
  });

  it('rejects a job description that is not one, and a job a worker died on twice', async () => {
    const image = await png();
    const run = start(false, (r) => {
      const inbox = join(r.jobsDir, 'inbox');
      const bad = r.job(image);
      writeFileSync(join(inbox, `${bad}.json`), '{not json');
      const other = r.job(image);
      writeFileSync(
        join(inbox, `${other}.json`),
        JSON.stringify({ schemaVersion: 1, jobId: randomUUID(), limits }),
      );
      const died = r.job(image);
      writeFileSync(join(r.jobsDir, 'outbox', `${died}.started`), '2');
      const once = r.job(image);
      writeFileSync(join(r.jobsDir, 'outbox', `${once}.started`), '1');
    });
    const ids = readdirSync(join(run.jobsDir, 'inbox'))
      .filter((name) => name.endsWith('.json'))
      .map((name) => name.slice(0, 36));
    const verdicts = new Map<string, MediaJobResult>();
    for (const id of ids) verdicts.set(id, await run.verdict(id));
    const outcomes = [...verdicts.values()].map((v) =>
      v.outcome === 'accepted' ? 'accepted' : `${v.errorCode}: ${v.errorDetail ?? ''}`,
    );
    expect(outcomes.sort()).toEqual([
      'accepted',
      'inspection_failed: Inspection stopped unexpectedly twice and was not repeated.',
      'inspection_failed: The job description is not valid.',
      'inspection_failed: The job description is not valid.',
    ]);
  });
});

describe('a worker that cannot confine its parsers', slow, () => {
  it.each([true, false])(
    '[B8] refuses every job and starts no child for any, and logs why, with documents on or off (on: %s)',
    async (documents) => {
      const run = start(documents, () => undefined, { helper: 'missing' });
      const image = run.job(await png());
      const pdf = run.job(canaryPdf());
      for (const jobId of [image, pdf]) {
        expect(await run.verdict(jobId)).toEqual({
          schemaVersion: 1,
          jobId,
          outcome: 'rejected',
          errorCode: 'inspection_unavailable',
          errorDetail: null,
        });
      }
      const failures = ['the confinement helper is not installed'];
      expect(run.events.find((e) => e.event === 'selftest_failed')?.fields).toMatchObject({
        confined: false,
        failures,
      });
      expect(run.events.find((e) => e.event === 'worker_mode')?.fields).toEqual({
        confinement: 'refusing',
        documents,
        effect:
          'every upload is refused as inspection_unavailable until the self-test passes; it runs again every minute',
        failures,
      });
      // A verdict is written just before its line in the log.
      await expect
        .poll(() =>
          run.events.filter((e) => e.event === 'job_rejected').map((e) => e.fields['jobId']),
        )
        .toEqual([image, pdf]);
      for (const { event, fields } of run.events) {
        if (event === 'job_rejected') expect(fields).toMatchObject({ reason: 'not_confined' });
      }
      // No attempt was started: there is no marker, no thumbnail and no page.
      expect(readdirSync(join(run.jobsDir, 'outbox')).sort()).toEqual(
        ['.worker-alive', `${image}.json`, `${pdf}.json`].sort(),
      );
    },
  );

  it('[B8] refuses every job, and names the job folder, when a confined child cannot read a file there', async () => {
    // Docker Desktop: the self-test's own folder can be read confined, the folder shared from
    // the Mac cannot, and every file came back as damaged ("corrupt").
    const run = start(false, () => undefined, { helper: 'job-folder-unreadable' });
    const jobId = run.job(await png());
    expect(await run.verdict(jobId)).toMatchObject({ errorCode: 'inspection_unavailable' });
    expect(run.events.find((e) => e.event === 'worker_mode')?.fields).toMatchObject({
      confinement: 'refusing',
      failures: [
        `confined: read:.selftest-${process.pid}-input gave 13, not 0`,
        JOB_FOLDER_UNREADABLE,
      ],
    });
    expect(readdirSync(join(run.jobsDir, 'outbox')).sort()).toEqual(
      ['.worker-alive', `${jobId}.json`].sort(),
    );
  });

  it('[B8] tests itself again while it refuses, and takes jobs only once the self-test passes', async () => {
    const run = start(false, () => undefined, { helper: 'missing', retestIntervalMs: 20 });
    const modes = () =>
      run.events.filter((e) => e.event === 'worker_mode').map((e) => e.fields['confinement']);
    // Several tests later it still refuses, and has logged the unchanged result once.
    for (let n = 0; n < 3; n += 1) {
      expect(await run.verdict(run.job(await png()))).toMatchObject({
        errorCode: 'inspection_unavailable',
      });
    }
    expect(modes()).toEqual(['refusing']);
    standInHelper(run.helper);
    await expect.poll(modes, { timeout: 15_000 }).toEqual(['refusing', 'confined']);
    expect(await run.verdict(run.job(await png()))).toMatchObject({ outcome: 'accepted' });
  });

  it('says so after every self-test while it refuses, for the alarm, and stops once it passes', async () => {
    const run = start(false, () => undefined, { helper: 'missing', retestIntervalMs: 20 });
    const said = () => run.events.filter((e) => e.event === 'worker_refusing').length;
    await expect.poll(said, { timeout: 15_000 }).toBeGreaterThan(3);
    standInHelper(run.helper);
    expect(await run.verdict(run.job(await png()))).toBeDefined();
    await expect
      .poll(() => run.events.findLast((e) => e.event === 'worker_mode')?.fields['confinement'])
      .toBe('confined');
    const before = said();
    expect(await run.verdict(run.job(await png()))).toMatchObject({ outcome: 'accepted' });
    expect(said()).toBe(before);
  });

  it('[B8] tests itself a second time before it refuses the uploads that wait', async () => {
    const image = await png();
    let waiting = '';
    const run = start(false, (r) => (waiting = r.job(image)), { helper: 'fails-once' });
    expect(await run.verdict(waiting)).toMatchObject({ outcome: 'accepted' });
    expect(
      run.events.filter((e) => e.event === 'worker_mode').map((e) => e.fields['confinement']),
    ).toEqual(['refusing', 'confined']);
  });

  it('[B8] refuses every job when its image library does not work confined, documents off too', async () => {
    const run = start(false, () => undefined, { helper: 'parsers-fail' });
    expect(await run.verdict(run.job(await png()))).toMatchObject({
      errorCode: 'inspection_unavailable',
    });
    expect(run.events.find((e) => e.event === 'worker_mode')?.fields).toMatchObject({
      confinement: 'refusing',
      failures: [expect.stringMatching(/^the image canary: /)],
    });
  });

  it('names the system error when the self-test itself fails, a full disk say, and never a path', async () => {
    const run = start(false, ({ jobsDir }) => chmodSync(join(jobsDir, 'outbox'), 0o555));
    await expect
      .poll(() => run.events.find((e) => e.event === 'worker_mode')?.fields['failures'])
      .toEqual(['the self-test itself failed: EACCES']);
    chmodSync(join(run.jobsDir, 'outbox'), 0o1777);
  });

  it('shows that it is alive while the self-test hangs, and starts no second one once stopped', async () => {
    // Without the file the API stops waiting for the worker, and the container turns unhealthy.
    const run = start(false, () => undefined, { helper: 'hangs', aliveIntervalMs: 20 });
    await expect
      .poll(() => existsSync(join(run.jobsDir, 'outbox', '.worker-alive')), { timeout: 1_500 })
      .toBe(true);
    expect(run.events.map((e) => e.event)).toEqual(['worker_started']);
    await run.stop();
    const started = readFileSync(`${run.helper}.log`, 'utf8').trim().split('\n');
    expect(started).toHaveLength(1);
  });

  it('waits for the job folder before it judges it', async () => {
    const run = start(false, ({ jobsDir }) => rmSync(join(jobsDir, 'outbox'), { recursive: true }));
    await expect.poll(() => run.events.map((e) => e.event)).toContain('waiting_for_job_folder');
    expect(run.events.map((e) => e.event)).not.toContain('worker_mode');
    mkdirSync(join(run.jobsDir, 'outbox'));
    expect(await run.verdict(run.job(await png()))).toMatchObject({ outcome: 'accepted' });
  });
});
