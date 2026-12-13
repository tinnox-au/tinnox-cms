/**
 * Upload quarantine and the exchange with the isolated validation worker (D11).
 *
 *   <jobs>/inbox/<id>.part   bytes being received by the API
 *   <jobs>/inbox/<id>        complete bytes, waiting for the worker
 *   <jobs>/inbox/<id>.json   job specification (limits); written last, atomically
 *   <jobs>/outbox/<id>.json  the worker's verdict
 *   <jobs>/outbox/<id>.thumb.jpg  an image's JPEG thumbnail, written before the verdict
 *   <jobs>/outbox/<id>.pages/     a document's pages and their thumbnails (CMS-17), written
 *                                 before the verdict; <id>.pages.tmp while they arrive
 *
 * The job id is the media id. The database is the source of truth: a media row
 * in status "processing" is a pending job. `tick()` lists those rows (through
 * sec.media_processing_jobs, because no organisation is known yet), ingests
 * finished verdicts and fails jobs that are malformed, stuck or timed out.
 * Because nothing is kept only in memory, a restart of the API or the worker
 * loses no job.
 *
 * The worker is untrusted. It can write anything into the shared directory, so:
 *   - a verdict is size-capped, opened without following links, and re-validated;
 *   - the bytes are copied into private storage by the API, which recomputes the
 *     size and SHA-256 and compares them with the values recorded at upload;
 *   - accepted metadata is checked against the configured limits again;
 *   - a thumbnail is size-capped, opened without following links, must belong to the
 *     verdict's owner and look like a JPEG; it is never decoded here, and any problem
 *     with it only leaves the media without a thumbnail;
 *   - a document's pages pass the same checks, each with the size its verdict names, and
 *     exactly the files the verdict lists are there; any problem fails the whole document
 *     and stores nothing for it (CMS-17 section 4.2). The page rows are inserted by the
 *     change that makes the document ready, from the document row it reads.
 */
import { createHash, randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { lstat, open, opendir, readdir, rename, rmdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  DOCUMENT_PAGE,
  MEDIA_JOB_MAX_TIMEOUT_MS,
  MEDIA_KIND_BY_MIME,
  MediaJobResultSchema,
  MediaJobSpecSchema,
  SUPPORTED_VIDEO_CODECS,
  type Limits,
  type MediaErrorCode,
  type MediaJobResult,
  type MediaJobSpec,
} from '@tinnox/contracts';
import {
  anyOf,
  withCountedLimit,
  MEDIA_PROCESSING_JOBS_CAP,
  mediaProcessingJobs,
  type Listing,
  poolAsTx,
  readOrg,
  settle,
  unaudited,
  type Change,
  type Database,
  type MediaProcessingJob,
  type OrgTx,
} from '@tinnox/db';
import { newObjectKey, type ObjectStorage } from '@tinnox/storage';
import { changeAsJob } from '../jobs.ts';
import {
  createExchangeWriteStream,
  makeExchangeDir,
  publishExchangeFile,
  shareExchangeFile,
  writeExchangeFile,
} from './exchange-file.ts';
import { PAGE_NAME_SQL, usedBytes } from './rows.ts';
import { SNIFF_BYTES, sniffMediaType } from './sniff.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/**
 * The largest verdict read. A document's verdict lists every page (about 130 bytes a page as the
 * worker writes it, so some 26 KiB for ABSOLUTE.maxDocumentPages); 64 KiB is the worker's own cap
 * on the child's result message (apps/media-worker/src/frames.ts), which the verdict restates.
 * pipeline.test.ts holds the widest verdict the contract allows under it.
 */
export const MAX_RESULT_BYTES = 64 * 1024;
const MAX_SPEC_BYTES = 16 * 1024;
/** How a PDF begins, as sniffMediaType has it: read to choose a job's timeout (CMS-17 section 4.1). */
const PDF_SIGNATURE = Buffer.from('%PDF-', 'latin1');
const MAX_THUMB_BYTES = 524_288;
const TICK_INTERVAL_MS = 750;
/** A document whose saving change rolls back this many times is failed (review L2). */
const MAX_DOCUMENT_ROLLBACKS = 3;
/** A processing row with no job file for this long is re-queued or failed. */
const ENQUEUE_GRACE_MS = 30_000;
/**
 * A file in the exchange directories that belongs to no pending job and no upload in
 * progress is removed once it is this old (the gap between receiving and queueing an
 * upload is far shorter). Swept at start-up and by the hourly housekeeping.
 */
const ORPHAN_GRACE_MS = 2 * 60 * 1000;
/** An upload still marked "in progress" after this long is treated as abandoned. */
const IN_FLIGHT_MAX_MS = 60 * 60 * 1000;
/** Pending jobs looked at by one scan, oldest first. */
const SCAN_BATCH = 500;
/** Name of the file the worker touches to show it is running (informational only). */
export const WORKER_ALIVE_FILE = '.worker-alive';
/**
 * The worker touches its liveness file every 5 s, during a job too. Seen within this, it is
 * working through the queue, and a waiting job keeps the deadline it was given (#scan).
 */
const WORKER_ALIVE_WITHIN_MS = 60_000;

export interface PipelineLogger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

export interface ReceivedUpload {
  readonly jobId: string;
  readonly bytes: number;
  readonly sha256: string;
  /** First bytes of the content, for the API's magic-byte check. */
  readonly head: Buffer;
  /** True when the source hit the byte limit and was cut off; nothing is kept in that case. */
  readonly truncated: boolean;
}

export interface MediaPipelineOptions {
  readonly jobsDir: string;
  readonly db: Database;
  readonly storage: ObjectStorage;
  readonly limits: Limits;
  readonly logger: PipelineLogger;
  /** The clock (AppContext.now in the API), so tests can set the time. */
  readonly now: () => Date;
  /**
   * MEDIA_DOCUMENTS_ENABLED (CMS-17): a document's verdict is stored only when it is on;
   * otherwise it fails as `unsupported_type`, as before documents existed. Off when unset.
   */
  readonly documents?: boolean;
  /** Extra time allowed per queued job on top of the inspection timeout. */
  readonly perJobGraceMs?: number;
  readonly baseGraceMs?: number;
}

/** The accepted verdict of a document (CMS-17). */
type DocumentResult = Extract<MediaJobResult, { outcome: 'accepted'; kind: 'document' }>;

/** One page as stored: its objects and what the API itself measured of them. */
interface StoredPage {
  readonly id: string;
  readonly pageNumber: number;
  readonly key: string;
  readonly thumbKey: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly width: number;
  readonly height: number;
}

/** Why a document's page files were refused: logged for the operator, never shown to a member. */
class PageFileRefused extends Error {}

type ResultRead =
  | { readonly kind: 'missing' }
  | { readonly kind: 'malformed'; readonly reason: string }
  | { readonly kind: 'ok'; readonly result: MediaJobResult; readonly uid: number };

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && typeof (error as NodeJS.ErrnoException).code === 'string';
}

async function removeIfPresent(path: string): Promise<void> {
  try {
    await unlink(path);
  } catch (error) {
    if (!(isNodeError(error) && error.code === 'ENOENT')) throw error;
  }
}

/** The only names a folder in the exchange directories may hold: a document's page files. */
const PAGE_FILE = /^page-[0-9]{3}(\.thumb)?\.jpg$/;

/**
 * Removes one entry of the exchange directories, which the worker can write. A file or a link
 * is unlinked, never followed. A folder (a document's pages, or one a misbehaving worker left)
 * is emptied of page files by name only and then removed: never walked recursively, because the
 * worker could swap it for a link between two steps of a walk and have the API remove files
 * elsewhere (review of CMS-17 step 4, L1). A folder that still holds anything else stays, with
 * ENOTEMPTY. A missing entry is not an error.
 */
async function removeExchangeEntry(path: string): Promise<void> {
  let info;
  try {
    info = await lstat(path);
  } catch (error) {
    if (isNodeError(error) && error.code === 'ENOENT') return;
    throw error;
  }
  if (!info.isDirectory()) {
    await removeIfPresent(path);
    return;
  }
  for (const name of await readdir(path)) {
    // A page name is never a stored object's name (a UUID), wherever a swapped link points.
    if (!PAGE_FILE.test(name)) continue;
    const entry = join(path, name);
    // An empty folder under a page's name is removed too; one with anything in it stays.
    if ((await lstat(entry).catch(() => null))?.isDirectory() === true) {
      await rmdir(entry).catch(() => undefined);
    } else {
      await removeIfPresent(entry);
    }
  }
  try {
    await rmdir(path);
  } catch (error) {
    if (!(isNodeError(error) && error.code === 'ENOENT')) throw error;
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    const info = await lstat(path);
    return info.isFile();
  } catch (error) {
    if (isNodeError(error) && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return false;
    throw error;
  }
}

/** Worker-supplied text is shown to operators: keep printable ASCII only and bound the length. */
function cleanDetail(text: string | null): string | null {
  if (text === null) return null;
  const cleaned = text
    .replace(/[^\x20-\x7e]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned === '' ? null : cleaned.slice(0, 300);
}

export class MediaPipeline {
  readonly #inbox: string;
  readonly #outbox: string;
  readonly #db: Database;
  readonly #storage: ObjectStorage;
  readonly #limits: Limits;
  readonly #documents: boolean;
  readonly #log: PipelineLogger;
  readonly #now: () => Date;
  readonly #perJobGraceMs: number;
  readonly #baseGraceMs: number;
  readonly #busy = new Set<string>();
  /** How many times each waiting document's change has rolled back in this process. */
  readonly #documentRollbacks = new Map<string, number>();
  /** Each waiting job's own timeout, as its spec in the inbox says: read once, kept while it waits. */
  readonly #timeouts = new Map<string, number>();
  /**
   * Each waiting job's deadline, the latest any scan has given it: a job ahead that finishes
   * early leaves the sum of later scans, and must not take its time away from the jobs behind.
   */
  readonly #deadlines = new Map<string, number>();
  /** Whether the last scan warned that the worker looks stopped while jobs wait (said once). */
  #warnedWorkerQuiet = false;
  /**
   * Set when this process failed a job on time while the worker's liveness file was fresh. The
   * worker enforces each job's timeout itself and writes `inspection_timeout`, 15 s before the
   * API's deadline, so a job that reaches that deadline means the worker is alive but not working
   * (stuck). Until its next verdict, waiting jobs get the summed deadline, as for a stopped worker.
   */
  #workerSuspect = false;
  /** Uploads received or being received by this process and not yet queued or discarded. */
  readonly #inFlight = new Map<string, number>();
  #startedAt = new Date(0);
  #timer: NodeJS.Timeout | null = null;
  #ticking: Promise<void> | null = null;
  #stopped = true;

  constructor(options: MediaPipelineOptions) {
    this.#inbox = join(options.jobsDir, 'inbox');
    this.#outbox = join(options.jobsDir, 'outbox');
    this.#db = options.db;
    this.#storage = options.storage;
    this.#limits = options.limits;
    this.#documents = options.documents ?? false;
    this.#log = options.logger;
    this.#now = options.now;
    this.#perJobGraceMs = options.perJobGraceMs ?? 5_000;
    this.#baseGraceMs = options.baseGraceMs ?? 10_000;
  }

  #path(dir: string, jobId: string, suffix = ''): string {
    if (!UUID.test(jobId)) throw new Error('job id is not a lower-case UUID');
    return join(dir, `${jobId}${suffix}`);
  }

  /** Creates the exchange directories. The worker (another uid) reads inbox and writes outbox. */
  async prepare(): Promise<void> {
    await makeExchangeDir(this.#inbox, 0o755);
    await makeExchangeDir(this.#outbox, 0o1777);
    this.#startedAt = this.#now();
  }

  /** Starts the periodic scan. Pending jobs from before a restart are picked up by the first tick. */
  async start(): Promise<void> {
    await this.prepare();
    this.#stopped = false;
    await this.sweep().catch((error: unknown) => {
      this.#log.warn({ err: error }, 'could not clean the media job directories');
      return 0;
    });
    const loop = (): void => {
      if (this.#stopped) return;
      this.#timer = setTimeout(() => {
        void this.tick()
          .catch((error: unknown) => this.#log.error({ err: error }, 'media job scan failed'))
          .finally(loop);
      }, TICK_INTERVAL_MS);
      this.#timer.unref();
    };
    loop();
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    if (this.#ticking !== null) await this.#ticking.catch(() => undefined);
  }

  /**
   * Streams an upload into the quarantine area, counting and hashing as it goes.
   * `source` must stop at the byte limit and expose `truncated` (the multipart
   * parser does); a truncated or failed upload leaves nothing behind.
   */
  async receive(
    source: Readable & { truncated?: boolean },
    maxBytes: number,
  ): Promise<ReceivedUpload> {
    const jobId = randomUUID();
    const partPath = this.#path(this.#inbox, jobId, '.part');
    this.#inFlight.set(jobId, this.#now().getTime());
    const hash = createHash('sha256');
    const headChunks: Buffer[] = [];
    let headLength = 0;
    let bytes = 0;
    let overflow = false;
    const meter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        bytes += chunk.length;
        if (bytes > maxBytes) {
          // Second line of defence behind the parser's own limit.
          overflow = true;
          callback(new Error('upload exceeds the byte limit'));
          return;
        }
        hash.update(chunk);
        if (headLength < SNIFF_BYTES) {
          const piece = chunk.subarray(0, SNIFF_BYTES - headLength);
          headChunks.push(piece);
          headLength += piece.length;
        }
        callback(null, chunk);
      },
    });
    // The multipart parser emits "limit" the moment the file exceeds the byte limit.
    // Stop at once instead of reading (and discarding) the rest of the part.
    source.once('limit', () => {
      overflow = true;
      meter.destroy(new Error('upload exceeds the byte limit'));
    });
    try {
      await pipeline(source, meter, createExchangeWriteStream(partPath));
    } catch (error) {
      await removeIfPresent(partPath).catch(() => undefined);
      this.#inFlight.delete(jobId);
      if (overflow) {
        source.resume();
        return { jobId, bytes, sha256: '', head: Buffer.alloc(0), truncated: true };
      }
      throw error;
    }
    if (source.truncated === true) {
      await removeIfPresent(partPath);
      this.#inFlight.delete(jobId);
      return { jobId, bytes, sha256: '', head: Buffer.alloc(0), truncated: true };
    }
    return {
      jobId,
      bytes,
      sha256: hash.digest('hex'),
      head: Buffer.concat(headChunks),
      truncated: false,
    };
  }

  /** Drops a received upload that will not be queued. */
  async discard(jobId: string): Promise<void> {
    try {
      await removeIfPresent(this.#path(this.#inbox, jobId, '.part'));
    } finally {
      this.#inFlight.delete(jobId);
    }
  }

  /** Hands a received upload to the worker. Call after the media row is committed. */
  async enqueue(jobId: string): Promise<void> {
    const bytesPath = this.#path(this.#inbox, jobId);
    const partPath = this.#path(this.#inbox, jobId, '.part');
    if (await exists(partPath)) await rename(partPath, bytesPath);
    await shareExchangeFile(bytesPath);
    const spec: MediaJobSpec = {
      schemaVersion: 1,
      jobId,
      limits: {
        maxBytes: this.#limits.maxUploadBytes,
        maxImageSidePx: this.#limits.maxImageSidePx,
        maxImagePixels: this.#limits.maxImagePixels,
        maxVideoWidthPx: this.#limits.maxVideoWidthPx,
        maxVideoHeightPx: this.#limits.maxVideoHeightPx,
        maxVideoDurationMs: this.#limits.maxVideoDurationMs,
        maxDocumentPages: this.#limits.maxDocumentPages,
        timeoutMs: await this.#timeoutFor(bytesPath),
      },
    };
    const specPath = this.#path(this.#inbox, jobId, '.json');
    const tempPath = `${specPath}.tmp`;
    await publishExchangeFile(tempPath, specPath, JSON.stringify(spec));
    this.#inFlight.delete(jobId);
  }

  /**
   * The timeout a job's spec carries: the worker's ceiling for a PDF, whose pages take up to
   * two minutes to render, and the configured inspection timeout for everything else (CMS-17
   * section 4.1). Decided from the bytes the API itself received, here and not by the caller,
   * so a job re-queued after a restart gets the same.
   */
  async #timeoutFor(bytesPath: string): Promise<number> {
    const usual = this.#limits.mediaInspectionTimeoutMs;
    let handle;
    try {
      handle = await open(bytesPath, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
    } catch {
      return usual;
    }
    try {
      const head = Buffer.alloc(PDF_SIGNATURE.length);
      const { bytesRead } = await handle.read(head, 0, head.length, 0);
      const isPdf = bytesRead === head.length && head.equals(PDF_SIGNATURE);
      return isPdf ? Math.max(usual, MEDIA_JOB_MAX_TIMEOUT_MS) : usual;
    } finally {
      await handle.close();
    }
  }

  /**
   * A waiting job's own timeout, from the spec this API wrote for it (the inbox is the API's:
   * the worker cannot write there), held to the worker's ceiling as the worker holds it. The
   * configured timeout when the spec is not there yet or cannot be read.
   */
  async #jobTimeoutMs(jobId: string): Promise<number> {
    const known = this.#timeouts.get(jobId);
    if (known !== undefined) return known;
    const usual = this.#limits.mediaInspectionTimeoutMs;
    let handle;
    try {
      handle = await open(
        this.#path(this.#inbox, jobId, '.json'),
        fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW,
      );
    } catch {
      return usual;
    }
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.size === 0 || info.size > MAX_SPEC_BYTES) return usual;
      const buffer = Buffer.alloc(info.size);
      const { bytesRead } = await handle.read(buffer, 0, info.size, 0);
      let json: unknown = null;
      try {
        json = JSON.parse(buffer.subarray(0, bytesRead).toString('utf8'));
      } catch {
        return usual;
      }
      const spec = MediaJobSpecSchema.safeParse(json);
      if (!spec.success || spec.data.jobId !== jobId) return usual;
      const timeout = Math.min(spec.data.limits.timeoutMs, MEDIA_JOB_MAX_TIMEOUT_MS);
      this.#timeouts.set(jobId, timeout);
      return timeout;
    } finally {
      await handle.close();
    }
  }

  /** Milliseconds since the worker last showed it is running, or null when it never has. */
  async workerLastSeenMs(): Promise<number | null> {
    try {
      const info = await lstat(join(this.#outbox, WORKER_ALIVE_FILE));
      return Math.max(0, this.#now().getTime() - info.mtimeMs);
    } catch {
      return null;
    }
  }

  /** Verifies the exchange directories are usable (for /readyz). */
  async check(): Promise<void> {
    const probe = join(this.#inbox, `.probe-${randomUUID()}`);
    await writeExchangeFile(probe, '', { exclusive: true, private: true });
    await unlink(probe);
    const info = await lstat(this.#outbox);
    if (!info.isDirectory()) throw new Error('outbox is not a directory');
  }

  /** One scan over all pending jobs. Serialised: a second call waits for the first. */
  async tick(): Promise<void> {
    if (this.#ticking !== null) {
      await this.#ticking;
      return;
    }
    this.#ticking = this.#scan().finally(() => {
      this.#ticking = null;
    });
    await this.#ticking;
  }

  /** The oldest `limit` jobs still waiting for validation, in every organisation. */
  async #pending(limit: number): Promise<Listing<MediaProcessingJob>> {
    return mediaProcessingJobs(poolAsTx(this.#db), limit);
  }

  async #scan(): Promise<void> {
    const jobs = anyOf(await this.#pending(SCAN_BATCH));
    const now = this.#now().getTime();
    const waiting = new Set(jobs.map((job) => job.mediaId));
    for (const jobId of this.#timeouts.keys())
      if (!waiting.has(jobId)) this.#timeouts.delete(jobId);
    for (const jobId of this.#deadlines.keys())
      if (!waiting.has(jobId)) this.#deadlines.delete(jobId);
    // Whether the worker is working through the queue: only then does a waiting job keep the
    // deadline an earlier scan gave it (below). A stopped worker's queue fails as before, each
    // job once its own time and that of the jobs still ahead of it have passed.
    const lastSeen = await this.workerLastSeenMs();
    const workerAlive = lastSeen !== null && lastSeen <= WORKER_ALIVE_WITHIN_MS;
    if (!workerAlive && jobs.length > 0 && !this.#warnedWorkerQuiet) {
      this.#log.warn(
        { waiting: jobs.length, lastSeenMs: lastSeen },
        'the media worker has not shown it is alive for a minute; waiting jobs fail on time as if it had stopped',
      );
    }
    this.#warnedWorkerQuiet = !workerAlive && jobs.length > 0;
    // The time the worker may take for this job and every job ahead of it, each with its grace.
    let allowed = 0;
    for (const job of jobs) {
      allowed += (await this.#jobTimeoutMs(job.mediaId)) + this.#perJobGraceMs;
      if (this.#busy.has(job.mediaId)) continue;
      this.#busy.add(job.mediaId);
      try {
        const read = await this.#readResult(job.mediaId);
        if (read.kind === 'ok') {
          this.#workerSuspect = false;
          await this.#ingest(job, read.result, read.uid);
          continue;
        }
        if (read.kind === 'malformed') {
          this.#workerSuspect = false;
          this.#log.warn({ mediaId: job.mediaId, reason: read.reason }, 'malformed worker result');
          await this.#fail(job, 'inspection_failed', 'The validation result could not be read.');
          continue;
        }
        const age = now - job.createdAt.getTime();
        if (
          age > ENQUEUE_GRACE_MS &&
          !(await exists(this.#path(this.#inbox, job.mediaId, '.json')))
        ) {
          // The API stopped between committing the row and queueing the job.
          const havePart = await exists(this.#path(this.#inbox, job.mediaId, '.part'));
          const haveBytes = await exists(this.#path(this.#inbox, job.mediaId));
          if (havePart || haveBytes) {
            await this.enqueue(job.mediaId);
            this.#log.info({ mediaId: job.mediaId }, 're-queued media job after restart');
          } else {
            await this.#fail(
              job,
              'inspection_failed',
              'The uploaded bytes were lost before validation. Upload the file again.',
            );
          }
          continue;
        }
        // Jobs are inspected one at a time, oldest first, so each job is allowed its own
        // timeout and the timeout of every job ahead of it: a document's two minutes do not
        // fail the uploads queued behind it (CMS-17 section 4.1). The clock starts at API
        // start-up for jobs that predate it. While the worker is alive the deadline never moves
        // earlier: a job ahead that finished early has left this scan's sum, but the job behind
        // it started late by as much (found in step 7 on the test server, section 5.7). A worker
        // that is alive but let a job pass the API's deadline is not working: it loses that
        // trust until it next writes a verdict (#workerSuspect).
        const waitingSince = Math.max(job.createdAt.getTime(), this.#startedAt.getTime());
        const summed = waitingSince + allowed + this.#baseGraceMs;
        const kept = Math.max(this.#deadlines.get(job.mediaId) ?? 0, summed);
        this.#deadlines.set(job.mediaId, kept);
        const deadline = workerAlive && !this.#workerSuspect ? kept : summed;
        if (now > deadline) {
          if (workerAlive && !this.#workerSuspect) {
            this.#log.warn(
              { mediaId: job.mediaId, waiting: jobs.length },
              'a media job passed its deadline while the worker showed it was alive; waiting jobs fail on time as if it had stopped, until it writes a result',
            );
          }
          if (workerAlive) this.#workerSuspect = true;
          await this.#fail(
            job,
            'inspection_timeout',
            'Validation did not finish in time. Check that the media worker is running, then upload the file again.',
          );
        }
      } catch (error) {
        this.#log.error({ err: error, mediaId: job.mediaId }, 'media job handling failed');
      } finally {
        this.#busy.delete(job.mediaId);
      }
    }
  }

  async #readResult(jobId: string): Promise<ResultRead> {
    const path = this.#path(this.#outbox, jobId, '.json');
    let handle;
    try {
      // O_NONBLOCK: a planted FIFO opens at once and is refused below, instead of blocking.
      handle = await open(
        path,
        fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK,
      );
    } catch (error) {
      if (isNodeError(error) && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) {
        return { kind: 'missing' };
      }
      return { kind: 'malformed', reason: 'result could not be opened as a regular file' };
    }
    try {
      const info = await handle.stat();
      if (!info.isFile()) return { kind: 'malformed', reason: 'result is not a regular file' };
      if (info.size === 0 || info.size > MAX_RESULT_BYTES) {
        return { kind: 'malformed', reason: 'result size is out of bounds' };
      }
      const buffer = Buffer.alloc(info.size);
      const { bytesRead } = await handle.read(buffer, 0, info.size, 0);
      let json: unknown;
      try {
        json = JSON.parse(buffer.subarray(0, bytesRead).toString('utf8'));
      } catch {
        return { kind: 'malformed', reason: 'result is not JSON' };
      }
      const parsed = MediaJobResultSchema.safeParse(json);
      if (!parsed.success) return { kind: 'malformed', reason: 'result does not match the schema' };
      if (parsed.data.jobId !== jobId) {
        return { kind: 'malformed', reason: 'result names another job' };
      }
      return { kind: 'ok', result: parsed.data, uid: info.uid };
    } finally {
      await handle.close();
    }
  }

  /** Re-checks an "accepted" verdict against the configured limits. Returns a rejection or null. */
  #distrust(
    result: Extract<MediaJobResult, { outcome: 'accepted'; kind: 'image' | 'video' }>,
    sniffed: string | null,
  ): { code: MediaErrorCode; detail: string } | null {
    const limits = this.#limits;
    if (MEDIA_KIND_BY_MIME[result.mimeType] !== result.kind) {
      return { code: 'inspection_failed', detail: 'The validation result is inconsistent.' };
    }
    if (sniffed !== null && sniffed !== result.mimeType) {
      return { code: 'type_mismatch', detail: 'The content type changed during validation.' };
    }
    if (result.kind === 'image') {
      if (result.durationMs !== null || result.codec !== null) {
        return { code: 'inspection_failed', detail: 'The validation result is inconsistent.' };
      }
      if (
        result.width > limits.maxImageSidePx ||
        result.height > limits.maxImageSidePx ||
        result.width * result.height > limits.maxImagePixels
      ) {
        return { code: 'image_too_large', detail: `${result.width}x${result.height} pixels` };
      }
      return null;
    }
    if (
      result.codec === null ||
      !(SUPPORTED_VIDEO_CODECS as readonly string[]).includes(result.codec)
    ) {
      return { code: 'unsupported_codec', detail: `codec ${result.codec ?? 'unknown'}` };
    }
    if (result.durationMs === null) {
      return { code: 'inspection_failed', detail: 'The video duration is unknown.' };
    }
    if (result.durationMs > limits.maxVideoDurationMs) {
      return { code: 'video_too_long', detail: `${Math.round(result.durationMs / 1000)} s` };
    }
    if (result.width > limits.maxVideoWidthPx || result.height > limits.maxVideoHeightPx) {
      return {
        code: 'video_resolution_too_large',
        detail: `${result.width}x${result.height} pixels`,
      };
    }
    return null;
  }

  /**
   * The worker's thumbnail for an image, or null. Any problem is logged and leaves the
   * media without a thumbnail; it never fails the media.
   */
  async #readThumbnail(jobId: string, verdictUid: number): Promise<Buffer | null> {
    const path = this.#path(this.#outbox, jobId, '.thumb.jpg');
    let handle;
    try {
      // O_NONBLOCK: a planted FIFO opens at once and is refused below, instead of blocking.
      handle = await open(
        path,
        fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK,
      );
    } catch (error) {
      const reason =
        isNodeError(error) && error.code === 'ENOENT'
          ? 'thumbnail is missing'
          : 'thumbnail could not be opened as a regular file';
      this.#log.warn({ mediaId: jobId, reason }, 'thumbnail ignored');
      return null;
    }
    try {
      const info = await handle.stat();
      let reason: string;
      if (!info.isFile()) reason = 'thumbnail is not a regular file';
      // A thumbnail must come from the verdict's writer. That stops a local process from adding
      // one to the worker's verdict, not one that forged the verdict too (threat model T1).
      else if (info.uid !== verdictUid) reason = 'thumbnail owner differs from the verdict owner';
      else if (info.size < 1 || info.size > MAX_THUMB_BYTES)
        reason = 'thumbnail size is out of bounds';
      else {
        const buffer = Buffer.alloc(info.size);
        const { bytesRead } = await handle.read(buffer, 0, info.size, 0);
        const bytes = buffer.subarray(0, bytesRead);
        if (bytesRead > 0 && sniffMediaType(bytes.subarray(0, SNIFF_BYTES)) === 'image/jpeg') {
          return bytes;
        }
        reason = 'thumbnail is not a JPEG';
      }
      this.#log.warn({ mediaId: jobId, reason }, 'thumbnail ignored');
      return null;
    } finally {
      await handle.close();
    }
  }

  async #ingest(
    job: MediaProcessingJob,
    result: MediaJobResult,
    verdictUid: number,
  ): Promise<void> {
    if (result.outcome === 'rejected') {
      await this.#failRejected(job, result.errorCode, cleanDetail(result.errorDetail));
      return;
    }
    if (result.kind === 'document') {
      await this.#ingestDocument(job, result, verdictUid);
      return;
    }
    const row = await readOrg(this.#db, job.orgId, async (tx) => {
      const { rows } = await tx.query<{
        status: string;
        bytes: string | null;
        sha256: string | null;
        mime_type: string | null;
      }>(
        'SELECT status, bytes, sha256, mime_type FROM media WHERE id = $1 AND org_id = app_org_id()',
        [job.mediaId],
      );
      return rows[0] ?? null;
    });
    if (row === null || row.status !== 'processing') {
      await this.#cleanup(job.mediaId);
      return;
    }
    const problem = this.#distrust(result, row.mime_type);
    if (problem !== null) {
      await this.#fail(job, problem.code, problem.detail);
      return;
    }
    const expectedBytes = Number(row.bytes);
    if (row.sha256 === null || !Number.isSafeInteger(expectedBytes) || expectedBytes <= 0) {
      await this.#fail(job, 'inspection_failed', 'The upload record is incomplete.');
      return;
    }

    // Copy into private storage. Size and SHA-256 are computed here, by the API, and must
    // equal what was recorded while the upload was received: the worker could have
    // changed the quarantined file.
    const key = newObjectKey(job.orgId);
    let stored;
    try {
      stored = await this.#storage.putFile(key, this.#path(this.#inbox, job.mediaId), {
        maxBytes: expectedBytes,
      });
    } catch (error) {
      this.#log.error({ err: error, mediaId: job.mediaId }, 'could not store validated media');
      await this.#fail(
        job,
        'inspection_failed',
        'The file could not be stored after validation. Upload it again.',
      );
      return;
    }
    if (stored.bytes !== expectedBytes || stored.sha256 !== row.sha256) {
      await this.#storage.delete(key).catch(() => undefined);
      this.#log.error({ mediaId: job.mediaId }, 'quarantined bytes changed during validation');
      await this.#fail(
        job,
        'inspection_failed',
        'The file changed during validation and was discarded. Upload it again.',
      );
      return;
    }

    // shortcut: thumbnail content is worker-trusted and not tied to the source bytes; a compromised worker can inject or copy up to 512 KiB of image bytes between organisations. Upgrade by running a per-job worker that sees only one job's files.
    let thumbKey: string | null = null;
    const thumb =
      result.kind === 'image' ? await this.#readThumbnail(job.mediaId, verdictUid) : null;
    if (thumb !== null) {
      const candidate = newObjectKey(job.orgId);
      try {
        await this.#storage.put(candidate, thumb, { maxBytes: MAX_THUMB_BYTES });
        thumbKey = candidate;
      } catch (error) {
        this.#log.warn({ err: error, mediaId: job.mediaId }, 'could not store thumbnail');
      }
    }

    const change = changeAsJob(this.#db, 'media_pipeline', job.orgId, async (tx) => {
      const done = await tx.query(
        `UPDATE media
         SET status = 'ready', kind = $2, mime_type = $3, bytes = $4, sha256 = $5,
             width = $6, height = $7, duration_ms = $8, codec = $9, storage_key = $10,
             thumb_storage_key = $11, error_code = NULL, error_detail = NULL
         WHERE id = $1 AND org_id = app_org_id() AND status = 'processing'`,
        [
          job.mediaId,
          result.kind,
          result.mimeType,
          stored.bytes,
          stored.sha256,
          result.width,
          result.height,
          result.durationMs,
          result.codec,
          key,
          thumbKey,
        ],
      );
      // The row is gone or no longer waiting: this run changed nothing, so it records nothing.
      if (done.rowCount !== 1) return { value: false, audit: unaudited('nothing_changed') };
      return {
        value: true,
        audit: {
          actorType: 'system',
          actorId: null,
          action: 'media.validate',
          objectType: 'media',
          objectId: job.mediaId,
          result: 'success',
          detail: {
            mimeType: result.mimeType,
            bytes: stored.bytes,
            width: result.width,
            height: result.height,
            durationMs: result.durationMs,
            codec: result.codec,
          },
        },
      };
    });
    const removeStored = async (): Promise<void> => {
      await this.#storage.delete(key).catch(() => undefined);
      if (thumbKey !== null) await this.#storage.delete(thumbKey).catch(() => undefined);
    };
    // The stored copies are removed unless the ready row that references them committed, or
    // may have (review round 3, SCX-03).
    const ended = await settle(change);
    switch (ended.end) {
      case 'committed':
        // False: the row was gone or no longer waiting, so nothing references the copies.
        if (!ended.value) await removeStored();
        break;
      case 'rolled_back':
        await removeStored();
        throw ended.error;
      case 'unknown':
        // COMMIT did not confirm: deleting could leave a ready row without its bytes. At
        // worst an unreferenced object stays.
        throw ended.unconfirmed;
    }
    await this.#cleanup(job.mediaId);
  }

  /**
   * A rejected verdict. Its code is the worker's, mapped to `inspection_failed` where the worker
   * may not send it: `document_too_large_for_quota`, which only the API decides, and a document
   * code on a job that is not a document (CMS-17 section 4.2).
   */
  async #failRejected(
    job: MediaProcessingJob,
    code: MediaErrorCode,
    detail: string | null,
  ): Promise<void> {
    if (code === 'document_too_large_for_quota') {
      await this.#fail(job, 'inspection_failed', 'The validation result is inconsistent.');
      return;
    }
    if (code.startsWith('document_')) {
      const kind = await readOrg(this.#db, job.orgId, async (tx) => {
        const { rows } = await tx.query<{ kind: string }>(
          'SELECT kind FROM media WHERE id = $1 AND org_id = app_org_id()',
          [job.mediaId],
        );
        return rows[0]?.kind ?? null;
      });
      if (kind !== 'document') {
        await this.#fail(job, 'inspection_failed', 'The validation result is inconsistent.');
        return;
      }
    }
    await this.#fail(job, code, detail);
  }

  /**
   * An accepted document (CMS-17 sections 3.2 and 4.2): every page and page thumbnail checked
   * and stored, then, in one change, the document row made ready with its page count and one
   * ready page row inserted per page, from the document row that change read, under the
   * organisation's quota lock. The quota is judged there, on the sizes the API measured, so a
   * document whose pages do not fit is failed `document_too_large_for_quota` after its pages
   * were stored, and they are removed. Any problem fails the whole document and keeps none of
   * its pages.
   */
  async #ingestDocument(
    job: MediaProcessingJob,
    result: DocumentResult,
    verdictUid: number,
  ): Promise<void> {
    if (!this.#documents) {
      await this.#fail(job, 'unsupported_type', 'Documents are not accepted on this server.');
      return;
    }
    const media = await readOrg(this.#db, job.orgId, async (tx) => {
      const { rows } = await tx.query<{
        kind: string;
        status: string;
        bytes: string | null;
        sha256: string | null;
        mime_type: string | null;
      }>(
        `SELECT kind, status, bytes, sha256, mime_type FROM media
         WHERE id = $1 AND org_id = app_org_id() AND document_id IS NULL`,
        [job.mediaId],
      );
      return rows[0] ?? null;
    });
    if (media === null || media.status !== 'processing') {
      await this.#cleanup(job.mediaId);
      return;
    }
    // The kind and type the API decided at upload, from the bytes it received: the worker
    // cannot turn an image job into a document.
    if (media.kind !== 'document' || media.mime_type !== 'application/pdf') {
      await this.#fail(job, 'type_mismatch', 'The content type changed during validation.');
      return;
    }
    // The schema caps the count at the absolute ceiling; the configured limit is the API's.
    if (result.pageCount > this.#limits.maxDocumentPages) {
      await this.#fail(
        job,
        'document_too_many_pages',
        `${result.pageCount} pages; at most ${this.#limits.maxDocumentPages}`,
      );
      return;
    }
    const expectedBytes = Number(media.bytes);
    if (media.sha256 === null || !Number.isSafeInteger(expectedBytes) || expectedBytes <= 0) {
      await this.#fail(job, 'inspection_failed', 'The upload record is incomplete.');
      return;
    }
    const keys: string[] = [];
    const removeStored = async (): Promise<void> => {
      for (const key of keys) await this.#storage.delete(key).catch(() => undefined);
    };
    let original;
    let pages: StoredPage[];
    let documentThumbKey: string;
    try {
      const key = newObjectKey(job.orgId);
      keys.push(key);
      original = await this.#storage.putFile(key, this.#path(this.#inbox, job.mediaId), {
        maxBytes: expectedBytes,
      });
      if (original.bytes !== expectedBytes || original.sha256 !== media.sha256) {
        await removeStored();
        this.#log.error({ mediaId: job.mediaId }, 'quarantined bytes changed during validation');
        await this.#fail(
          job,
          'inspection_failed',
          'The file changed during validation and was discarded. Upload it again.',
        );
        return;
      }
      const stored = await this.#storePages(job, result, verdictUid, keys);
      pages = stored.pages;
      documentThumbKey = stored.documentThumbKey;
    } catch (error) {
      await removeStored();
      if (error instanceof PageFileRefused) {
        this.#log.warn({ mediaId: job.mediaId, reason: error.message }, 'document pages refused');
        await this.#fail(
          job,
          'document_render_failed',
          'The converted pages did not pass the checks before storage.',
        );
        return;
      }
      this.#log.error({ err: error, mediaId: job.mediaId }, 'could not store validated media');
      await this.#fail(
        job,
        'inspection_failed',
        'The file could not be stored after validation. Upload it again.',
      );
      return;
    }
    const storedPageBytes = pages.reduce((sum, page) => sum + page.bytes, 0);
    const document = original;

    const change = changeAsJob(this.#db, 'media_pipeline', job.orgId, async (tx) => {
      const made = await withCountedLimit<Change<'ready' | 'unchanged'> | 'full'>(
        tx,
        {
          lock: 'media_quota',
          count: usedBytes,
          adding: storedPageBytes,
          max: this.#limits.maxOrgStorageBytes,
          whenFull: () => 'full',
        },
        async () => {
          const done = await tx.query(
            `UPDATE media
             SET status = 'ready', bytes = $2, sha256 = $3, width = $4, height = $5,
                 duration_ms = NULL, codec = NULL, storage_key = $6, thumb_storage_key = $7,
                 page_count = $8, error_code = NULL, error_detail = NULL
             WHERE id = $1 AND org_id = app_org_id() AND status = 'processing'
               AND kind = 'document' AND mime_type = 'application/pdf' AND document_id IS NULL
               AND deleted_at IS NULL`,
            [
              job.mediaId,
              document.bytes,
              document.sha256,
              result.width,
              result.height,
              document.key,
              documentThumbKey,
              pages.length,
            ],
          );
          if (done.rowCount !== 1)
            return { value: 'unchanged', audit: unaudited('nothing_changed') };
          // Each page from the document row just made ready, of kind 'document', numbered within
          // its page count: no page of a page, and no page past the end (0022's header).
          const inserted = await tx.query(
            `INSERT INTO media
               (id, org_id, kind, status, mime_type, bytes, sha256, width, height, storage_key,
                thumb_storage_key, original_name, document_id, page_number, is_page)
             SELECT p.id, d.org_id, 'image', 'ready', 'image/jpeg', p.bytes, p.sha256, p.width,
                    p.height, p.storage_key, p.thumb_key,
                    ${PAGE_NAME_SQL}, d.id, p.page_number, true
             FROM media d
             CROSS JOIN unnest($2::uuid[], $3::int[], $4::bigint[], $5::text[], $6::int[],
                               $7::int[], $8::text[], $9::text[])
                        AS p(id, page_number, bytes, sha256, width, height, storage_key,
                             thumb_key)
             WHERE d.id = $1 AND d.org_id = app_org_id() AND d.kind = 'document'
               AND d.status = 'ready' AND d.document_id IS NULL AND d.deleted_at IS NULL
               AND p.page_number BETWEEN 1 AND d.page_count`,
            [
              job.mediaId,
              pages.map((page) => page.id),
              pages.map((page) => page.pageNumber),
              pages.map((page) => page.bytes),
              pages.map((page) => page.sha256),
              pages.map((page) => page.width),
              pages.map((page) => page.height),
              pages.map((page) => page.key),
              pages.map((page) => page.thumbKey),
            ],
          );
          // There is never a ready document with missing pages (section 3.2): roll back.
          if (inserted.rowCount !== pages.length) {
            throw new Error('a document page row was not inserted');
          }
          return {
            value: 'ready',
            audit: {
              actorType: 'system',
              actorId: null,
              action: 'media.validate',
              objectType: 'media',
              objectId: job.mediaId,
              result: 'success',
              detail: {
                mimeType: 'application/pdf',
                bytes: document.bytes,
                width: result.width,
                height: result.height,
                durationMs: null,
                codec: null,
                pageCount: pages.length,
              },
            },
          };
        },
      );
      // The pages would take the organisation over its quota: the document fails, in this
      // change, under the same lock.
      if (made === 'full') return this.#failIn(tx, job, 'document_too_large_for_quota', null);
      return made;
    });
    // As in #ingest: the stored objects go unless the ready row that names them committed, or
    // may have.
    const ended = await settle(change);
    switch (ended.end) {
      case 'committed':
        this.#documentRollbacks.delete(job.mediaId);
        if (ended.value !== 'ready') await removeStored();
        break;
      case 'rolled_back': {
        await removeStored();
        // Each scan would store every page again: after a few rollbacks the document fails,
        // instead of costing its pages' writes every 750 ms for ever (review L2).
        const attempts = (this.#documentRollbacks.get(job.mediaId) ?? 0) + 1;
        if (attempts < MAX_DOCUMENT_ROLLBACKS) {
          this.#documentRollbacks.set(job.mediaId, attempts);
          throw ended.error;
        }
        this.#documentRollbacks.delete(job.mediaId);
        this.#log.error({ err: ended.error, mediaId: job.mediaId }, 'document could not be saved');
        await this.#fail(
          job,
          'inspection_failed',
          'The document could not be saved after validation. Upload it again.',
        );
        return;
      }
      case 'unknown':
        throw ended.unconfirmed;
    }
    await this.#cleanup(job.mediaId);
  }

  /**
   * Opens, checks and stores every page and page thumbnail the verdict lists, one file at a
   * time, and a copy of page 1's thumbnail as the document's own (the worker's copy in
   * `<id>.thumb.jpg` is not read). Each object's key is pushed to `keys` as soon as it is
   * chosen, so the caller removes whatever was stored when this throws. Throws PageFileRefused
   * for a file that fails a check.
   */
  async #storePages(
    job: MediaProcessingJob,
    result: DocumentResult,
    verdictUid: number,
    keys: string[],
  ): Promise<{ pages: StoredPage[]; documentThumbKey: string }> {
    const dir = this.#path(this.#outbox, job.mediaId, '.pages');
    const before = await this.#pagesDir(dir, verdictUid);
    // Exactly the files the verdict lists, no more: a directory is read only up to that count.
    const expected = new Set(result.pages.flatMap((page) => [page.fileName, page.thumbFileName]));
    const found = new Set<string>();
    for await (const entry of await opendir(dir)) {
      if (!expected.has(entry.name) || found.has(entry.name)) {
        throw new PageFileRefused('the pages folder holds a file the verdict does not list');
      }
      found.add(entry.name);
    }
    if (found.size !== expected.size) {
      throw new PageFileRefused('a page file the verdict lists is missing');
    }
    const pages: StoredPage[] = [];
    let firstThumb: Buffer | null = null;
    for (const [index, page] of result.pages.entries()) {
      const image = await this.#pageFile(dir, page.fileName, page.bytes, verdictUid, before.dev);
      const key = newObjectKey(job.orgId);
      keys.push(key);
      const stored = await this.#storage.put(key, image, { maxBytes: DOCUMENT_PAGE.maxBytes });
      if (stored.bytes !== page.bytes) throw new PageFileRefused('a page changed while stored');
      const thumb = await this.#pageFile(
        dir,
        page.thumbFileName,
        page.thumbBytes,
        verdictUid,
        before.dev,
      );
      const thumbKey = newObjectKey(job.orgId);
      keys.push(thumbKey);
      await this.#storage.put(thumbKey, thumb, { maxBytes: DOCUMENT_PAGE.maxThumbBytes });
      if (index === 0) firstThumb = thumb;
      pages.push({
        id: randomUUID(),
        pageNumber: index + 1,
        key,
        thumbKey,
        bytes: stored.bytes,
        sha256: stored.sha256,
        width: page.width,
        height: page.height,
      });
    }
    // The folder that was checked is the folder that was read: not swapped for a link.
    const after = await this.#pagesDir(dir, verdictUid);
    if (after.dev !== before.dev || after.ino !== before.ino) {
      throw new PageFileRefused('the pages folder changed while it was read');
    }
    if (firstThumb === null) throw new PageFileRefused('the document has no page');
    const documentThumbKey = newObjectKey(job.orgId);
    keys.push(documentThumbKey);
    await this.#storage.put(documentThumbKey, firstThumb, {
      maxBytes: DOCUMENT_PAGE.maxThumbBytes,
    });
    return { pages, documentThumbKey };
  }

  /** The pages folder, as a real folder (not a link) of the verdict's writer. */
  async #pagesDir(dir: string, verdictUid: number): Promise<{ dev: number; ino: number }> {
    let info;
    try {
      info = await lstat(dir);
    } catch {
      throw new PageFileRefused('the pages folder is missing');
    }
    if (!info.isDirectory()) throw new PageFileRefused('the pages folder is not a folder');
    if (info.uid !== verdictUid) {
      throw new PageFileRefused('the pages folder owner differs from the verdict owner');
    }
    return { dev: info.dev, ino: info.ino };
  }

  /**
   * One page or page thumbnail: a regular file, opened without following a link, of the
   * verdict's writer, on the pages folder's device, with one link, exactly the size the verdict
   * names (itself within the contract's cap), and a JPEG by its first bytes. Never decoded here.
   */
  async #pageFile(
    dir: string,
    name: string,
    size: number,
    verdictUid: number,
    dev: number,
  ): Promise<Buffer> {
    let handle;
    try {
      // O_NONBLOCK: a planted FIFO opens at once and is refused below, instead of blocking.
      handle = await open(
        join(dir, name),
        fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK,
      );
    } catch {
      throw new PageFileRefused('a page file could not be opened as a regular file');
    }
    try {
      const info = await handle.stat();
      if (!info.isFile()) throw new PageFileRefused('a page file is not a regular file');
      // The owner check is what keeps a link to a file of the API's own (another
      // organisation's stored media) out: the worker's files are its own uid's.
      if (info.uid !== verdictUid || info.dev !== dev || info.nlink !== 1) {
        throw new PageFileRefused('a page file is not the verdict owner’s own file');
      }
      if (info.size !== size) throw new PageFileRefused('a page file is not the size listed');
      const buffer = Buffer.alloc(size);
      const { bytesRead } = await handle.read(buffer, 0, size, 0);
      if (bytesRead !== size) throw new PageFileRefused('a page file is shorter than listed');
      if (sniffMediaType(buffer.subarray(0, SNIFF_BYTES)) !== 'image/jpeg') {
        throw new PageFileRefused('a page file is not a JPEG');
      }
      return buffer;
    } finally {
      await handle.close();
    }
  }

  /** The failure of #fail, made on a change's own transaction (the quota refusal, above). */
  async #failIn(
    tx: OrgTx,
    job: MediaProcessingJob,
    code: MediaErrorCode,
    detail: string | null,
  ): Promise<Change<'refused' | 'unchanged'>> {
    const done = await tx.query(
      `UPDATE media SET status = 'failed', error_code = $2, error_detail = $3
       WHERE id = $1 AND org_id = app_org_id() AND status = 'processing'`,
      [job.mediaId, code, detail],
    );
    if (done.rowCount !== 1) return { value: 'unchanged', audit: unaudited('nothing_changed') };
    return {
      value: 'refused',
      audit: {
        actorType: 'system',
        actorId: null,
        action: 'media.validate',
        objectType: 'media',
        objectId: job.mediaId,
        result: 'failure',
        detail: { errorCode: code },
      },
    };
  }

  async #fail(job: MediaProcessingJob, code: MediaErrorCode, detail: string | null): Promise<void> {
    // As in #ingest: a row gone or no longer waiting changes nothing and records nothing.
    await changeAsJob(this.#db, 'media_pipeline', job.orgId, (tx) =>
      this.#failIn(tx, job, code, detail),
    );
    await this.#cleanup(job.mediaId);
  }

  async #cleanup(jobId: string): Promise<void> {
    const paths = [
      this.#path(this.#inbox, jobId, '.json'),
      this.#path(this.#inbox, jobId, '.json.tmp'),
      this.#path(this.#inbox, jobId),
      this.#path(this.#inbox, jobId, '.part'),
      this.#path(this.#outbox, jobId, '.json'),
      this.#path(this.#outbox, jobId, '.started'),
      this.#path(this.#outbox, jobId, '.thumb.jpg'),
      this.#path(this.#outbox, jobId, '.thumb.tmp'),
      // A document's pages (CMS-17): the worker's folder is 0777 so that the API, another uid,
      // can empty it, and a dead attempt can leave the folder it was writing.
      this.#path(this.#outbox, jobId, '.pages'),
      this.#path(this.#outbox, jobId, '.pages.tmp'),
    ];
    for (const path of paths) {
      await removeExchangeEntry(path).catch((error: unknown) => {
        this.#log.warn({ err: error }, 'could not remove a media job file');
      });
    }
  }

  /**
   * Removes leftovers that belong to no pending job and no upload in progress
   * (interrupted uploads after a crash, files of finished jobs). Returns the count.
   *
   * A file is removed only when the complete list of pending jobs shows it has no owner.
   * When the list may be cut off (as many pending jobs as one lookup returns), nothing
   * is removed and the sweep waits for the backlog to drain (review round 3, SCX-02).
   */
  async sweep(): Promise<number> {
    const now = this.#now().getTime();
    for (const [jobId, since] of this.#inFlight) {
      if (now - since > IN_FLIGHT_MAX_MS) this.#inFlight.delete(jobId);
    }
    // Noted before the pending jobs are read. An upload that is committed and queued while
    // this sweep runs is in neither the pending list (read too early) nor #inFlight (cleared
    // by then), and its bytes may be older than the grace period: without this note the
    // sweep would remove them. An upload that starts later has files newer than the cutoff.
    const inFlightAtStart = new Set(this.#inFlight.keys());
    const listing = await this.#pending(MEDIA_PROCESSING_JOBS_CAP);
    if (!listing.complete) {
      this.#log.warn(
        { pending: listing.sample.length },
        'media job sweep skipped: too many pending jobs to tell which files are orphaned',
      );
      return 0;
    }
    const pending = new Set(listing.items.map((job) => job.mediaId));
    const cutoff = now - ORPHAN_GRACE_MS;
    let removed = 0;
    for (const dir of [this.#inbox, this.#outbox]) {
      for (const name of await readdir(dir)) {
        const id = name.slice(0, 36);
        if (!UUID.test(id) || pending.has(id)) continue;
        if (inFlightAtStart.has(id) || this.#inFlight.has(id)) continue;
        const path = join(dir, name);
        try {
          const info = await lstat(path);
          if (info.mtimeMs >= cutoff) continue;
          await removeExchangeEntry(path);
          removed += 1;
        } catch (error) {
          if (isNodeError(error) && error.code === 'ENOENT') continue;
          // A folder holding something no worker writes is left, and said so, never walked.
          if (isNodeError(error) && error.code === 'ENOTEMPTY') {
            this.#log.warn({ name }, 'a media job folder holds unexpected files; left in place');
            continue;
          }
          throw error;
        }
      }
    }
    return removed;
  }
}
