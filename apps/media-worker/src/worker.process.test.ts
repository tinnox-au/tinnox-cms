// The worker's loop on a host that cannot confine (this test's own: there is no tinnox-confine
// here), with real children (CMS-17, docs/portal-v2/stage-c-documents.md section 5.2, "No mixed
// mode"). With documents off it inspects images as before, each in a child, and refuses a PDF
// unrendered. With documents on it refuses every job, images included. The confined worker is
// proven where Landlock exists: tests/integration/media-worker-documents.test.ts.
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
import { canaryPdf } from './selftest.ts';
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
  readonly events: { event: string; fields: Record<string, unknown> }[];
  job(bytes: Buffer, over?: Partial<typeof limits>): string;
  verdict(jobId: string): Promise<MediaJobResult>;
  stop(): Promise<void>;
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
  prepare: (run: Run) => void = () => undefined,
  options: { aliveIntervalMs?: number; onEvent?: (event: string) => void } = {},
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
  const run: Run = {
    jobsDir,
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
  const worker = createWorker({
    jobsDir,
    documents,
    helper: join(jobsDir, 'no-tinnox-confine-here'),
    log: (event, fields = {}) => {
      events.push({ event, fields });
      options.onEvent?.(event);
    },
    ...(options.aliveIntervalMs === undefined ? {} : { aliveIntervalMs: options.aliveIntervalMs }),
  });
  running = worker.run(stopping.signal);
  runs.push(run);
  return run;
}

const png = (): Promise<Buffer> =>
  sharp({ create: { width: 800, height: 400, channels: 3, background: '#336699' } })
    .png()
    .toBuffer();

describe('a worker that cannot confine, with documents off', () => {
  it('says so, and inspects an image in a child as before', async () => {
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
    expect(run.events.find((e) => e.event === 'selftest_failed')?.fields).toMatchObject({
      confined: false,
      failures: ['the confinement helper is not installed'],
    });
    expect(run.events.find((e) => e.event === 'worker_mode')?.fields).toMatchObject({
      confinement: 'unconfined',
    });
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

describe('a worker that cannot confine, with documents on', () => {
  it('[B8] refuses every job, an image as well as a PDF, and starts no child for either', async () => {
    const run = start(true);
    const image = run.job(await png());
    const pdf = run.job(canaryPdf());
    for (const jobId of [image, pdf]) {
      expect(await run.verdict(jobId)).toEqual({
        schemaVersion: 1,
        jobId,
        outcome: 'rejected',
        errorCode: 'inspection_failed',
        errorDetail:
          'The media worker cannot confine its parsers on this server, so it inspects no file.',
      });
    }
    expect(run.events.find((e) => e.event === 'worker_mode')?.fields).toMatchObject({
      confinement: 'refusing',
    });
    // No attempt was started: there is no marker, no thumbnail and no page.
    expect(readdirSync(join(run.jobsDir, 'outbox')).sort()).toEqual(
      ['.worker-alive', `${image}.json`, `${pdf}.json`].sort(),
    );
  });
});
