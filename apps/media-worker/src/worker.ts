/**
 * Media validation worker (prototype-m0.md D11): the parent process.
 *
 * Runs in a container with no network, a read-only root filesystem, a non-root
 * user and no secrets. Its whole interface is one directory:
 *
 *   <jobs>/inbox/<jobId>        bytes to inspect           (written by the API)
 *   <jobs>/inbox/<jobId>.json   limits for this job        (written by the API, last)
 *   <jobs>/outbox/<jobId>.json  verdict                    (written here, atomically)
 *   <jobs>/outbox/<jobId>.thumb.jpg  an image's thumbnail, or a document's first page's
 *   <jobs>/outbox/<jobId>.pages/     a document's pages and their thumbnails (CMS-17)
 *   <jobs>/outbox/<jobId>.started  marker: inspection began (crash detection)
 *   <jobs>/outbox/.worker-alive    touched while the worker runs
 *
 * This process parses nothing a customer sent and loads no image library (CMS-17,
 * docs/portal-v2/stage-c-documents.md section 5.2; held by parent-imports.test.ts). For each
 * job it starts one child (child.ts) that runs every parser, confined by tinnox-confine
 * before it reads anything (confine.ts), and takes what the child made as capped frames from
 * a pipe (collect.ts). It writes pages and verdicts itself, where no child can reach, and
 * kills the child's process group when the job ends or its time is up.
 *
 * At start-up it tests whether confinement holds on this host (selftest.ts). There is no mixed
 * mode: with documents switched on (MEDIA_DOCUMENTS_ENABLED=true) a worker whose self-test
 * fails refuses every job, images and videos included, and a job whose confinement fails is
 * failed, never run unconfined. With documents off the worker confines when it can, refuses
 * every PDF as unsupported, and inspects images and videos unconfined when it cannot.
 *
 * The worker never deletes inbox files and never trusts its own earlier state:
 * a job with a "started" marker but no verdict means a previous run died while
 * handling it (a restart or deploy, or the kernel killing the parent). The job is tried once
 * more; a job the worker died on twice is rejected instead of being tried again in a loop
 * (attempts.ts). A child that dies takes only its own job with it.
 *
 * main.ts is the entry point: it reads the environment and starts this.
 */
import { constants as fsConstants } from 'node:fs';
import { lstat, open, readdir, rename, rm, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  documentPageFileName,
  MEDIA_JOB_MAX_TIMEOUT_MS,
  MediaJobSpecSchema,
  type MediaErrorCode,
  type MediaJobResult,
} from '@tinnox/contracts';
import { decideAttempt } from './attempts.ts';
import type { PageSink } from './collect.ts';
import {
  childProgram,
  confined,
  runChild,
  type ChildCommand,
  type ChildOutcome,
} from './confine.ts';
import {
  makeExchangeDir,
  publishExchangeFile,
  writeExchangeFile,
  writeNewExchangeFile,
} from './exchange-file.ts';
import type { ChildJob } from './frames.ts';
import { modeFor, selfTest, type Mode, type SelfTest } from './selftest.ts';

const JOB_FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.json$/;
const MAX_SPEC_BYTES = 16 * 1024;
const MAX_MARKER_BYTES = 16;
const POLL_INTERVAL_MS = 500;
const ALIVE_INTERVAL_MS = 5_000;

export interface WorkerConfig {
  /** The job directory: `inbox` and `outbox` are under it. */
  readonly jobsDir: string;
  /**
   * Whether documents (PDF) are switched on for this environment (MEDIA_DOCUMENTS_ENABLED).
   * An operator sets it only after the self-test has passed on the host (section 5.2).
   */
  readonly documents: boolean;
  /** tinnox-confine (CONFINE_HELPER in the image). */
  readonly helper: string;
  /** One event of the worker's log. Never file contents; there are no file names to leak. */
  readonly log: (event: string, fields?: Record<string, unknown>) => void;
  /**
   * How often the liveness file is touched, during a job too (default 5 s). The API keeps a
   * waiting job's deadline only while it saw the file within a minute (CMS-17 section 5.7).
   */
  readonly aliveIntervalMs?: number;
}

export interface Worker {
  /** The worker's loop, until `signal` aborts: the self-test first, then jobs, oldest first. */
  run(signal: AbortSignal): Promise<void>;
  /** Only the self-test, with the helper held to a Landlock version when one is given. */
  selfTest(landlockAbi: number | null): Promise<SelfTest>;
}

export function createWorker(config: WorkerConfig): Worker {
  const { log, helper } = config;
  const documentsEnabled = config.documents;
  const inbox = join(config.jobsDir, 'inbox');
  const outbox = join(config.jobsDir, 'outbox');

  async function isFile(path: string): Promise<boolean> {
    try {
      return (await lstat(path)).isFile();
    } catch {
      return false;
    }
  }

  /** Temp file plus rename: the API sees either no verdict or a complete one. */
  async function writeResult(result: MediaJobResult): Promise<void> {
    const finalPath = join(outbox, `${result.jobId}.json`);
    const tempPath = join(outbox, `.${result.jobId}.tmp`);
    await publishExchangeFile(tempPath, finalPath, JSON.stringify(result));
  }

  /** Best effort: a missing thumbnail never fails the media; the API serves the original. */
  async function writeThumbnail(jobId: string, thumbnail: Buffer): Promise<boolean> {
    const tempPath = join(outbox, `${jobId}.thumb.tmp`);
    try {
      await publishExchangeFile(tempPath, join(outbox, `${jobId}.thumb.jpg`), thumbnail);
      return true;
    } catch (error) {
      log('thumbnail_write_failed', {
        jobId,
        error: error instanceof Error ? error.name : 'unknown',
      });
      return false;
    }
  }

  function rejection(
    jobId: string,
    errorCode: MediaErrorCode,
    errorDetail: string | null = null,
  ): MediaJobResult {
    return { schemaVersion: 1, jobId, outcome: 'rejected', errorCode, errorDetail };
  }

  async function readSpec(jobId: string): Promise<ReturnType<typeof MediaJobSpecSchema.safeParse>> {
    const handle = await open(
      join(inbox, `${jobId}.json`),
      fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW,
    );
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.size === 0 || info.size > MAX_SPEC_BYTES) {
        return MediaJobSpecSchema.safeParse(null);
      }
      const buffer = Buffer.alloc(info.size);
      const { bytesRead } = await handle.read(buffer, 0, info.size, 0);
      let json: unknown = null;
      try {
        json = JSON.parse(buffer.subarray(0, bytesRead).toString('utf8'));
      } catch {
        json = null;
      }
      return MediaJobSpecSchema.safeParse(json);
    } finally {
      await handle.close();
    }
  }

  /** Content of the crash marker, or null when there is none. Never follows a link. */
  async function readMarker(path: string): Promise<string | null> {
    let handle;
    try {
      handle = await open(path, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      return 'unreadable';
    }
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.size > MAX_MARKER_BYTES) return 'unreadable';
      const buffer = Buffer.alloc(MAX_MARKER_BYTES);
      const { bytesRead } = await handle.read(buffer, 0, MAX_MARKER_BYTES, 0);
      return buffer.subarray(0, bytesRead).toString('utf8');
    } finally {
      await handle.close();
    }
  }

  /** The folder a document's pages are written to, and the name the API finds them under. */
  function pagesDirs(jobId: string): { readonly temp: string; readonly final: string } {
    return { temp: join(outbox, `${jobId}.pages.tmp`), final: join(outbox, `${jobId}.pages`) };
  }

  /** Starts the job's child on the job's file and returns what it sent, or why it could not start. */
  async function runJob(
    jobId: string,
    mode: 'confined' | 'unconfined',
    limits: ChildJob['limits'],
    timeoutMs: number,
  ): Promise<ChildOutcome | { readonly refused: string }> {
    const path = join(inbox, jobId);
    let input;
    try {
      // O_NONBLOCK: a FIFO under the job's name opens at once and is refused below.
      input = await open(
        path,
        fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK,
      );
    } catch {
      return { refused: 'The file to inspect is missing.' };
    }
    try {
      if (!(await input.stat()).isFile())
        return { refused: 'The job does not point at a regular file.' };
      // Documents are rendered only confined: modeFor never gives "unconfined" with them on.
      const job: ChildJob = {
        jobId,
        path,
        limits,
        documents: documentsEnabled && mode === 'confined',
      };
      const program = childProgram(job);
      const command: ChildCommand =
        mode === 'confined'
          ? confined(helper, program)
          : { file: program[0] ?? process.execPath, args: program.slice(1) };
      const dirs = pagesDirs(jobId);
      let made = false;
      const sink: PageSink = {
        page: async (fileName, bytes) => {
          if (!made) {
            await makeExchangeDir(dirs.temp);
            made = true;
          }
          await writeNewExchangeFile(join(dirs.temp, fileName), bytes);
        },
      };
      return await runChild(command, input.fd, job, sink, timeoutMs);
    } finally {
      await input.close();
    }
  }

  async function processJob(jobId: string, mode: Mode): Promise<void> {
    const started = Date.now();
    const marker = join(outbox, `${jobId}.started`);
    const reject = async (
      errorCode: MediaErrorCode,
      errorDetail: string | null,
      fields: Record<string, unknown> = {},
    ): Promise<void> => {
      await writeResult(rejection(jobId, errorCode, errorDetail));
      log('job_rejected', { jobId, errorCode, ...fields, ms: Date.now() - started });
    };

    if (mode === 'refusing') {
      await reject(
        'inspection_failed',
        'The media worker cannot confine its parsers on this server, so it inspects no file.',
        { reason: 'not_confined' },
      );
      return;
    }

    const decision = decideAttempt(await readMarker(marker));
    if (decision.action === 'reject') {
      await reject(
        'inspection_failed',
        'Inspection stopped unexpectedly twice and was not repeated.',
        {
          reason: 'previous_attempts_died',
        },
      );
      return;
    }
    if (decision.attempt > 1) log('job_retry', { jobId, attempt: decision.attempt });

    let spec;
    try {
      spec = await readSpec(jobId);
    } catch {
      spec = MediaJobSpecSchema.safeParse(null);
    }
    if (!spec.success || spec.data.jobId !== jobId) {
      await reject('inspection_failed', 'The job description is not valid.', {
        reason: 'bad_spec',
      });
      return;
    }
    const limits = spec.data.limits;
    const timeoutMs = Math.min(limits.timeoutMs, MEDIA_JOB_MAX_TIMEOUT_MS);

    await writeExchangeFile(marker, String(decision.attempt));
    // What an attempt that died left behind; there is no verdict yet, so the API reads neither.
    const dirs = pagesDirs(jobId);
    await rm(dirs.temp, { recursive: true, force: true });
    await rm(dirs.final, { recursive: true, force: true });

    let outcome;
    try {
      outcome = await runJob(jobId, mode, limits, timeoutMs);
    } catch (error) {
      await rm(dirs.temp, { recursive: true, force: true });
      await reject('inspection_failed', null, {
        reason: 'worker_error',
        error: error instanceof Error ? error.name : 'unknown',
      });
      return;
    }
    if ('refused' in outcome) {
      await reject('inspection_failed', outcome.refused, { reason: 'bad_input' });
      return;
    }
    const child = {
      exitCode: outcome.exitCode,
      signal: outcome.signal,
      stderrBytes: outcome.stderrBytes,
    };
    const { collected } = outcome;
    if (collected === 'timeout' || collected.kind === 'violation') {
      await rm(dirs.temp, { recursive: true, force: true });
      if (collected === 'timeout') {
        await reject('inspection_timeout', null, { reason: 'timeout', ...child });
      } else {
        // No partial document, and nothing of what the child sent goes into the verdict.
        await reject(collected.document ? 'document_render_failed' : 'inspection_failed', null, {
          reason: 'child_output',
          violation: collected.reason,
          ...child,
        });
      }
      return;
    }

    const { result } = collected;
    if (result.outcome === 'accepted' && result.kind === 'document') {
      try {
        await rename(dirs.temp, dirs.final);
      } catch (error) {
        await rm(dirs.temp, { recursive: true, force: true });
        await reject('document_render_failed', null, {
          reason: 'pages_not_published',
          error: error instanceof Error ? error.name : 'unknown',
        });
        return;
      }
    } else {
      await rm(dirs.temp, { recursive: true, force: true });
    }
    // The thumbnail lands before the verdict, so the API finds it when it reads the verdict.
    const thumbBytes =
      result.outcome === 'accepted' &&
      collected.thumbnail !== null &&
      (await writeThumbnail(jobId, collected.thumbnail))
        ? collected.thumbnail.length
        : 0;
    // The child's result as the parent checked it: the schema, the spec's job id, the frames.
    await writeResult(result);
    if (result.outcome === 'rejected') {
      log('job_rejected', { jobId, errorCode: result.errorCode, ms: Date.now() - started });
    } else if (result.kind === 'document') {
      log('job_accepted', {
        jobId,
        kind: result.kind,
        mimeType: result.mimeType,
        width: result.width,
        height: result.height,
        pageCount: result.pageCount,
        firstPage: documentPageFileName(1),
        pageBytes: result.pages.reduce((sum, page) => sum + page.bytes, 0),
        thumbBytes,
        ms: Date.now() - started,
      });
    } else {
      log('job_accepted', {
        jobId,
        kind: result.kind,
        mimeType: result.mimeType,
        width: result.width,
        height: result.height,
        durationMs: result.durationMs,
        codec: result.codec,
        hasAudio: collected.hasAudio,
        thumbBytes,
        ms: Date.now() - started,
      });
    }
  }

  async function pendingJobs(done: Set<string>): Promise<string[]> {
    const names = await readdir(inbox);
    const present = new Set<string>();
    const candidates: { jobId: string; mtimeMs: number }[] = [];
    for (const name of names) {
      const jobId = JOB_FILE.exec(name)?.[1];
      if (jobId === undefined) continue;
      present.add(jobId);
      if (done.has(jobId)) continue;
      if (await isFile(join(outbox, `${jobId}.json`))) {
        done.add(jobId);
        continue;
      }
      try {
        candidates.push({ jobId, mtimeMs: (await lstat(join(inbox, name))).mtimeMs });
      } catch {
        /* removed meanwhile */
      }
    }
    // Forget jobs the API has cleaned up, so the set stays small.
    for (const jobId of done) if (!present.has(jobId)) done.delete(jobId);
    // Oldest first: the API's timeout accounting assumes queue order.
    return candidates.sort((a, b) => a.mtimeMs - b.mtimeMs).map((c) => c.jobId);
  }

  async function touchAlive(): Promise<void> {
    const path = join(outbox, '.worker-alive');
    const now = new Date();
    try {
      await utimes(path, now, now);
    } catch {
      await writeExchangeFile(path, '');
    }
  }

  function logSelfTest(test: SelfTest): void {
    log(test.confined && test.documents ? 'selftest_passed' : 'selftest_failed', {
      confined: test.confined,
      documents: test.documents,
      landlockAbi: test.landlockAbi,
      failures: test.failures,
    });
  }

  function probe(landlockAbi: number | null): Promise<SelfTest> {
    return selfTest({ helper, inbox, outbox, landlockAbi });
  }

  async function run(signal: AbortSignal): Promise<void> {
    log('worker_started', { node: process.version, documents: documentsEnabled });
    let test: SelfTest;
    try {
      test = await probe(null);
    } catch (error) {
      test = {
        confined: false,
        documents: false,
        landlockAbi: null,
        failures: [
          `the self-test itself failed: ${error instanceof Error ? error.name : 'unknown'}`,
        ],
      };
    }
    logSelfTest(test);
    const mode = modeFor(documentsEnabled, test);
    log('worker_mode', { confinement: mode, documents: documentsEnabled });

    // The parent does no long work itself, so a timer shows it is alive even during a job that
    // takes its two minutes: the API relies on it (worker.process.test.ts holds it).
    const alive = setInterval(() => {
      void touchAlive().catch(() => undefined);
    }, config.aliveIntervalMs ?? ALIVE_INTERVAL_MS);
    alive.unref();

    const done = new Set<string>();
    while (!signal.aborted) {
      try {
        await touchAlive();
        for (const jobId of await pendingJobs(done)) {
          if (signal.aborted) break;
          await processJob(jobId, mode);
          done.add(jobId);
        }
      } catch (error) {
        // For example the exchange directory does not exist yet. Keep running.
        log('loop_error', {
          error: error instanceof Error ? error.message.slice(0, 200) : 'unknown',
        });
        await sleep(2_000);
      }
      await sleep(POLL_INTERVAL_MS);
    }
    clearInterval(alive);
    log('worker_stopped');
  }

  return {
    run,
    selfTest: async (landlockAbi) => {
      const test = await probe(landlockAbi);
      logSelfTest(test);
      return test;
    },
  };
}
