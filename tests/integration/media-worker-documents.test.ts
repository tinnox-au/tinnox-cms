/**
 * The media worker's confined child and its PDF documents (CMS-17,
 * docs/portal-v2/stage-c-documents.md sections 4.1, 5.2, 5.3 and 9, step 2), with the REAL
 * worker image under the isolation of its compose service, on a job folder of this test's own.
 * No API is in front of it: the API refuses PDF until step 4, so the jobs are written here as
 * the API writes them, and the verdicts are read as the API reads them.
 *
 * It needs a kernel with Landlock, as the server needs one: where the self-test fails, these
 * tests fail, and that is their point.
 *
 * Needs Docker, the image `tinnox-cms-media-worker:m0` (`npm run infra:up` builds it) and the
 * sample files (`npm run fixtures`).
 */
import { execFileSync, spawnSync } from 'node:child_process';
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
import {
  DOCUMENT_PAGE,
  documentPageFileName,
  documentPageThumbFileName,
  MediaJobResultSchema,
  type MediaJobResult,
  type MediaJobSpec,
} from '@tinnox/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  bombPdf,
  brokenPdf,
  croppedPdf,
  passwordPdf,
  photoPdf,
  printLockedPdf,
  slidesPdf,
  stripPdf,
  textPdf,
  truncatedPdf,
} from '../../scripts/lib/pdf-fixtures.ts';
import { fixturesDir, imageMetadata, WORKER_IMAGE, workerContainerArgs } from './support.ts';

const limits: MediaJobSpec['limits'] = {
  maxBytes: 200 * 1024 * 1024,
  maxImageSidePx: 8192,
  maxImagePixels: 40_000_000,
  maxVideoWidthPx: 3840,
  maxVideoHeightPx: 2160,
  maxVideoDurationMs: 600_000,
  maxDocumentPages: 50,
  timeoutMs: 120_000,
};

const fixture = (name: string): Buffer => readFileSync(join(fixturesDir, name));

/** A job folder as the API prepares it, and a worker container on it. */
class WorkerRun {
  readonly dir: string;
  readonly inbox: string;
  readonly outbox: string;
  #container: string | null = null;
  #order = 0;

  constructor() {
    this.dir = mkdtempSync(join(tmpdir(), 'tinnox-documents-'));
    this.inbox = join(this.dir, 'inbox');
    this.outbox = join(this.dir, 'outbox');
    mkdirSync(this.inbox);
    mkdirSync(this.outbox);
    // As the API makes them: the worker (uid 10001) reads the inbox and writes the outbox.
    chmodSync(this.dir, 0o755);
    chmodSync(this.inbox, 0o755);
    chmodSync(this.outbox, 0o1777);
  }

  /** Queues a job; jobs are handled in the order they were queued. */
  job(bytes: Buffer, over: Partial<MediaJobSpec['limits']> = {}): string {
    const jobId = randomUUID();
    writeFileSync(join(this.inbox, jobId), bytes);
    chmodSync(join(this.inbox, jobId), 0o644);
    const spec = join(this.inbox, `${jobId}.json`);
    writeFileSync(
      spec,
      JSON.stringify({ schemaVersion: 1, jobId, limits: { ...limits, ...over } }),
    );
    chmodSync(spec, 0o644);
    const at = new Date(Date.now() - 3_600_000 + this.#order * 1000);
    this.#order += 1;
    utimesSync(spec, at, at);
    return jobId;
  }

  start(documents: boolean): void {
    this.#container = execFileSync(
      'docker',
      ['run', '--detach', ...workerContainerArgs(this.dir, documents), WORKER_IMAGE],
      { encoding: 'utf8' },
    ).trim();
  }

  /** The verdict as the API reads it: the schema, and the job's own id. */
  async verdict(jobId: string, withinMs = 150_000): Promise<MediaJobResult> {
    const path = join(this.outbox, `${jobId}.json`);
    const deadline = Date.now() + withinMs;
    while (!existsSync(path)) {
      if (Date.now() > deadline) throw new Error(`no verdict for ${jobId}\n${this.log()}`);
      await sleep(100);
    }
    const result = MediaJobResultSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
    expect(result.jobId).toBe(jobId);
    return result;
  }

  log(): string {
    if (this.#container === null) return '';
    const logs = spawnSync('docker', ['logs', this.#container], { encoding: 'utf8' });
    return `${logs.stdout}${logs.stderr}`;
  }

  events(name: string): Record<string, unknown>[] {
    return this.log()
      .split('\n')
      .filter((line) => line.startsWith('{'))
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((event) => event['event'] === name);
  }

  /** The programs running in the container, as the host sees them. */
  processes(): string {
    if (this.#container === null) return '';
    return spawnSync('docker', ['top', this.#container], { encoding: 'utf8' }).stdout;
  }

  stop(): void {
    if (this.#container !== null) {
      execFileSync('docker', ['rm', '--force', this.#container], { stdio: 'ignore' });
    }
    this.#container = null;
    rmSync(this.dir, { recursive: true, force: true });
  }
}

beforeAll(() => {
  try {
    execFileSync('docker', ['image', 'inspect', WORKER_IMAGE], { stdio: 'ignore' });
  } catch {
    throw new Error(`docker image ${WORKER_IMAGE} is missing; run "npm run infra:up" first`);
  }
  if (!existsSync(join(fixturesDir, 'photo-1.jpg'))) {
    throw new Error('the sample files are missing or old; run "npm run fixtures" first');
  }
});

describe('the worker’s self-test on this host (CMS-17 section 5.2)', () => {
  const run = new WorkerRun();
  afterAll(() => run.stop());

  function selfTest(...options: string[]): { status: number | null; result: unknown } {
    const done = spawnSync(
      'docker',
      [
        'run',
        '--rm',
        ...workerContainerArgs(run.dir, true),
        WORKER_IMAGE,
        '--self-test',
        ...options,
      ],
      { encoding: 'utf8' },
    );
    const line = done.stdout.split('\n').find((text) => text.startsWith('{')) ?? 'null';
    return { status: done.status, result: JSON.parse(line) };
  }

  it('holds: a confined probe is refused another job’s file, the outbox, truncation, a mode change, and signalling and tracing the parent', () => {
    const { status, result } = selfTest();
    expect(result).toMatchObject({
      event: 'selftest_passed',
      confined: true,
      documents: true,
      failures: [],
    });
    expect(status).toBe(0);
    // The probe leaves nothing in the real outbox.
    expect(readdirSync(run.outbox)).toEqual([]);
  });

  it('holds with Landlock’s first version alone, as on the server’s kernel: the seccomp filter covers the rest', () => {
    const { status, result } = selfTest('--landlock-abi=1');
    expect(result).toMatchObject({ event: 'selftest_passed', confined: true, documents: true });
    expect(status).toBe(0);
  });
});

describe('PDF documents through the confined worker (CMS-17 sections 4.1 and 9)', () => {
  const run = new WorkerRun();
  const jobs: Record<string, string> = {};

  beforeAll(() => {
    const photos = [1, 2, 3, 4].map((n) => fixture(`photo-${n}.jpg`));
    // Honest files of every kind, then the crafted ones, the bomb last but one.
    jobs['jpeg'] = run.job(fixture('landscape.jpg'));
    jobs['png'] = run.job(fixture('portrait.png'));
    jobs['mp4'] = run.job(fixture('h264.mp4'));
    jobs['hevc'] = run.job(fixture('hevc.mp4'));
    jobs['text'] = run.job(textPdf(3));
    jobs['slides'] = run.job(slidesPdf(2));
    jobs['photos'] = run.job(
      photoPdf(2, (n) => ({ jpeg: photos[n - 1] ?? Buffer.alloc(0), width: 2400, height: 1600 })),
    );
    jobs['printLocked'] = run.job(printLockedPdf());
    jobs['cropped'] = run.job(croppedPdf());
    jobs['atLimit'] = run.job(textPdf(2), { maxDocumentPages: 2 });
    jobs['overLimit'] = run.job(textPdf(3), { maxDocumentPages: 2 });
    jobs['fiftyOne'] = run.job(textPdf(51));
    jobs['password'] = run.job(passwordPdf());
    jobs['strip'] = run.job(stripPdf());
    jobs['broken'] = run.job(brokenPdf());
    jobs['truncated'] = run.job(truncatedPdf());
    jobs['bomb'] = run.job(bombPdf(30_000, 400), { timeoutMs: 5_000 });
    jobs['afterBomb'] = run.job(fixture('landscape.jpg'));
    run.start(true);
  });
  afterAll(() => run.stop());

  const verdictOf = (name: string): Promise<MediaJobResult> => run.verdict(jobs[name] ?? '');
  const outboxFile = (name: string, suffix: string): string =>
    join(run.outbox, `${jobs[name] ?? ''}${suffix}`);

  it('confines every job of a worker with documents on', async () => {
    await verdictOf('jpeg');
    expect(run.events('selftest_passed')).toHaveLength(1);
    expect(run.events('worker_mode')).toMatchObject([{ confinement: 'confined', documents: true }]);
  });

  it('still inspects images and videos, now in a confined child', async () => {
    expect(await verdictOf('jpeg')).toMatchObject({
      outcome: 'accepted',
      mimeType: 'image/jpeg',
      width: 640,
      height: 360,
    });
    expect(await verdictOf('png')).toMatchObject({ outcome: 'accepted', mimeType: 'image/png' });
    expect(await verdictOf('mp4')).toMatchObject({
      outcome: 'accepted',
      kind: 'video',
      codec: 'h264',
    });
    expect(await verdictOf('hevc')).toMatchObject({ errorCode: 'unsupported_codec' });
    const thumb = await imageMetadata(readFileSync(outboxFile('jpeg', '.thumb.jpg')));
    expect(thumb).toMatchObject({ format: 'jpeg', width: 480, height: 270 });
    expect(existsSync(outboxFile('mp4', '.thumb.jpg'))).toBe(false);
  });

  it('turns each page into a JPEG with the longer side 3840 px and full chroma, with a thumbnail', async () => {
    for (const [name, pages, width, height] of [
      ['text', 3, 2714, 3840],
      ['slides', 2, 3840, 2160],
      ['photos', 2, 3840, 2714],
    ] as const) {
      const verdict = await verdictOf(name);
      expect(verdict, name).toMatchObject({
        outcome: 'accepted',
        kind: 'document',
        mimeType: 'application/pdf',
        pageCount: pages,
        width,
        height,
      });
      if (verdict.outcome !== 'accepted' || verdict.kind !== 'document') throw new Error(name);
      const dir = outboxFile(name, '.pages');
      // Exactly the files the verdict lists, no more.
      expect(readdirSync(dir).sort()).toEqual(
        verdict.pages.flatMap((page) => [page.fileName, page.thumbFileName]).sort(),
      );
      for (const [index, page] of verdict.pages.entries()) {
        expect(page.fileName).toBe(documentPageFileName(index + 1));
        const bytes = readFileSync(join(dir, page.fileName));
        expect(bytes.length).toBe(page.bytes);
        expect(bytes.length).toBeLessThanOrEqual(DOCUMENT_PAGE.maxBytes);
        expect(await imageMetadata(bytes)).toEqual({
          format: 'jpeg',
          width,
          height,
          chroma: '4:4:4',
        });
        const thumb = readFileSync(join(dir, documentPageThumbFileName(index + 1)));
        expect(thumb.length).toBe(page.thumbBytes);
        const thumbMeta = await imageMetadata(thumb);
        expect(thumbMeta.format).toBe('jpeg');
        expect(Math.max(thumbMeta.width, thumbMeta.height)).toBe(480);
      }
      // The document's own thumbnail is page 1's.
      expect(
        readFileSync(outboxFile(name, '.thumb.jpg')).equals(
          readFileSync(join(dir, documentPageThumbFileName(1))),
        ),
      ).toBe(true);
      // The API, another user, can read the pages and remove them once stored.
      expect(statSync(dir).mode & 0o777).toBe(0o777);
      expect(statSync(join(dir, documentPageFileName(1))).mode & 0o777).toBe(0o644);
    }
  });

  it('draws text in a font the PDF does not embed, from the image’s own fonts', async () => {
    // The text PDF names Helvetica and embeds nothing. A page with text is far from blank:
    // a white page of this size is a JPEG of about 125 kB.
    const verdict = await verdictOf('text');
    if (verdict.outcome !== 'accepted' || verdict.kind !== 'document') throw new Error('text');
    expect(verdict.pages[0]?.bytes).toBeGreaterThan(500_000);
  });

  it('renders the page a reader shows, its crop box, and nothing the author cropped away', async () => {
    // A red square of 2000 points cropped to a white A4 page: the media box would come out
    // square and red.
    expect(await verdictOf('cropped')).toMatchObject({
      outcome: 'accepted',
      pageCount: 1,
      width: 2714,
      height: 3840,
    });
    const page = readFileSync(join(outboxFile('cropped', '.pages'), documentPageFileName(1)));
    expect(await imageMetadata(page)).toMatchObject({ width: 2714, height: 3840 });
    // A page of one flat colour and no red edge: about the size of a blank page, where a
    // page with a border of another colour is several times larger.
    expect(page.length).toBeLessThan(200_000);
  });

  it('accepts a PDF that opens without a password though it forbids printing', async () => {
    expect(await verdictOf('printLocked')).toMatchObject({ outcome: 'accepted', pageCount: 1 });
  });

  it('refuses a PDF that needs a password as document_encrypted', async () => {
    expect(await verdictOf('password')).toMatchObject({
      outcome: 'rejected',
      errorCode: 'document_encrypted',
    });
  });

  it('accepts a PDF at the job’s page limit and refuses one page more, and 51 pages at the limit of 50', async () => {
    expect(await verdictOf('atLimit')).toMatchObject({ outcome: 'accepted', pageCount: 2 });
    expect(await verdictOf('overLimit')).toMatchObject({ errorCode: 'document_too_many_pages' });
    expect(await verdictOf('fiftyOne')).toMatchObject({
      errorCode: 'document_too_many_pages',
      errorDetail: '51 pages; the limit is 50',
    });
  });

  it('refuses an extreme strip page as document_render_failed', async () => {
    expect(await verdictOf('strip')).toMatchObject({ errorCode: 'document_render_failed' });
  });

  it('refuses a broken and a cut-off PDF as corrupt', async () => {
    expect(await verdictOf('broken')).toMatchObject({ errorCode: 'corrupt' });
    expect(await verdictOf('truncated')).toMatchObject({ errorCode: 'corrupt' });
  });

  it('stops a decompression bomb at the job’s time, kills what it started, and goes on', async () => {
    expect(await verdictOf('bomb')).toMatchObject({
      outcome: 'rejected',
      errorCode: 'inspection_timeout',
    });
    // The next job is inspected by the same worker: a timeout no longer ends it.
    expect(await verdictOf('afterBomb')).toMatchObject({ outcome: 'accepted' });
    expect(run.events('worker_started')).toHaveLength(1);
    // Nothing of the bomb's job is left running: no renderer, no child.
    const processes = run.processes();
    expect(processes).not.toMatch(/pdftoppm|pdfinfo|child\.ts|tinnox-confine/);
    expect(processes).toMatch(/main\.ts/);
  });

  it('leaves no page of a refused document, and no unfinished folder', async () => {
    await verdictOf('afterBomb');
    const names = readdirSync(run.outbox);
    expect(names.filter((name) => name.endsWith('.pages.tmp'))).toEqual([]);
    for (const name of [
      'overLimit',
      'fiftyOne',
      'password',
      'strip',
      'broken',
      'truncated',
      'bomb',
    ]) {
      expect(existsSync(outboxFile(name, '.pages')), name).toBe(false);
      expect(existsSync(outboxFile(name, '.thumb.jpg')), name).toBe(false);
    }
  });
});

describe('a confined worker with documents off', () => {
  const run = new WorkerRun();
  afterAll(() => run.stop());

  it('still confines, and refuses a PDF as unsupported without rendering it', async () => {
    const pdf = run.job(textPdf(1));
    const jpeg = run.job(fixture('landscape.jpg'));
    run.start(false);
    expect(await run.verdict(pdf)).toMatchObject({
      outcome: 'rejected',
      errorCode: 'unsupported_type',
    });
    expect(await run.verdict(jpeg)).toMatchObject({ outcome: 'accepted' });
    expect(run.events('worker_mode')).toMatchObject([
      { confinement: 'confined', documents: false },
    ]);
    expect(readdirSync(run.outbox).filter((name) => name.includes('.pages'))).toEqual([]);
  });
});
