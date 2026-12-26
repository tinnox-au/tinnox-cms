/**
 * The parent's reading of one job's child (CMS-17, docs/portal-v2/stage-c-documents.md
 * section 4.1 step 5). The child ran the parsers, so everything it sends is untrusted: the
 * parent takes frames under their caps (frames.ts), checks that each page and thumbnail starts
 * as a JPEG, that the last frame passes its schema, that the job id in it is the spec's and the
 * page count is within the spec's limit, and that the frames are the ones the result describes.
 * It decodes no image and parses nothing else. Anything wrong is a violation, and a violation
 * fails the whole job: nothing a child sent before it is kept.
 */
import {
  documentPageFileName,
  documentPageThumbFileName,
  type MediaJobResult,
  type MediaJobSpec,
} from '@tinnox/contracts';
import { ChildResultSchema, FrameError, FrameReader, startsAsJpeg, type Frame } from './frames.ts';

/** Where a document's pages go as they arrive. The parent's, never the child's. */
export interface PageSink {
  /** Page `n` (from 1) under the name the verdict will give it. */
  page(fileName: string, bytes: Buffer): Promise<void>;
}

export interface CollectJob {
  readonly jobId: string;
  readonly limits: MediaJobSpec['limits'];
  /** Whether documents are switched on (MEDIA_DOCUMENTS_ENABLED). */
  readonly documents: boolean;
}

export type Collected =
  | {
      readonly kind: 'result';
      readonly result: MediaJobResult;
      readonly hasAudio: boolean;
      /** An image's thumbnail or a document's first page's; null when the child sent none. */
      readonly thumbnail: Buffer | null;
      /** Page files given to the sink; they are the verdict's only when it is an accepted document. */
      readonly pagesWritten: number;
    }
  | {
      readonly kind: 'violation';
      /** For the worker's log: the parent's own words, never bytes of the child's. */
      readonly reason: string;
      /** Whether the child had said the file is a document. */
      readonly document: boolean;
      readonly pagesWritten: number;
    };

class Violation extends Error {}

/**
 * Error codes a job's child may not send: one only the API decides (section 4.2), and one only
 * the parent does, when it starts no child at all (worker.ts, "refusing").
 */
const NOT_THE_WORKERS = new Set<string>(['document_too_large_for_quota', 'inspection_unavailable']);

interface State {
  document: boolean;
  /** Bytes of each page frame so far, and of each page's thumbnail. */
  pageBytes: number[];
  thumbBytes: number[];
  /** An image's thumbnail (no D frame), or page 1's. */
  thumbnail: Buffer | null;
  result: Collected | null;
}

function parseResult(payload: Buffer, job: CollectJob, state: State): Collected {
  let json: unknown;
  try {
    json = JSON.parse(payload.toString('utf8'));
  } catch {
    throw new Violation('the result is not JSON');
  }
  const parsed = ChildResultSchema.safeParse(json);
  if (!parsed.success) throw new Violation('the result does not match its schema');
  const { result, hasAudio } = parsed.data;
  if (result.jobId !== job.jobId) throw new Violation('the result names another job');
  const pages = state.pageBytes.length;

  if (result.outcome === 'rejected') {
    if (NOT_THE_WORKERS.has(result.errorCode)) {
      throw new Violation('the result carries a code the worker may not send');
    }
    if (result.errorCode.startsWith('document_') && !state.document) {
      throw new Violation('a document code on a file the child did not call a document');
    }
    return { kind: 'result', result, hasAudio, thumbnail: null, pagesWritten: pages };
  }
  if (result.kind !== 'document') {
    if (state.document) throw new Violation('an image or video result after a document frame');
    if (result.kind === 'video' && state.thumbnail !== null) {
      throw new Violation('a thumbnail for a video');
    }
    return { kind: 'result', result, hasAudio, thumbnail: state.thumbnail, pagesWritten: pages };
  }
  if (!state.document) throw new Violation('a document result with no document frame');
  if (!job.documents) throw new Violation('a document result while documents are off');
  if (result.pageCount > job.limits.maxDocumentPages) {
    throw new Violation('more pages than the job allows');
  }
  if (result.pageCount !== pages || state.thumbBytes.length !== pages) {
    throw new Violation('the result lists other pages than the frames sent');
  }
  result.pages.forEach((page, index) => {
    // The schema already holds each name to its page number.
    if (page.bytes !== state.pageBytes[index] || page.thumbBytes !== state.thumbBytes[index]) {
      throw new Violation('a page is not the size its result says');
    }
  });
  return { kind: 'result', result, hasAudio, thumbnail: state.thumbnail, pagesWritten: pages };
}

async function takeFrame(
  frame: Frame,
  job: CollectJob,
  sink: PageSink,
  state: State,
): Promise<void> {
  if (state.result !== null) throw new Violation('a frame after the result');
  const pages = state.pageBytes.length;
  const thumbs = state.thumbBytes.length;
  switch (frame.type) {
    case 'D':
      if (state.document || state.thumbnail !== null) {
        throw new Violation('a document frame that is not the first frame');
      }
      if (!job.documents) throw new Violation('a document frame while documents are off');
      state.document = true;
      return;
    case 'P':
      if (!state.document) throw new Violation('a page with no document frame');
      if (thumbs !== pages) throw new Violation('a page before the last page had its thumbnail');
      if (pages >= job.limits.maxDocumentPages)
        throw new Violation('more pages than the job allows');
      if (!startsAsJpeg(frame.payload)) throw new Violation('a page that is not a JPEG');
      state.pageBytes.push(frame.payload.length);
      await sink.page(documentPageFileName(pages + 1), frame.payload);
      return;
    case 'T':
      if (!startsAsJpeg(frame.payload)) throw new Violation('a thumbnail that is not a JPEG');
      if (!state.document) {
        if (state.thumbnail !== null) throw new Violation('a second thumbnail');
        state.thumbnail = frame.payload;
        return;
      }
      if (thumbs !== pages - 1) throw new Violation('a thumbnail with no page before it');
      state.thumbBytes.push(frame.payload.length);
      if (pages === 1) state.thumbnail = frame.payload;
      await sink.page(documentPageThumbFileName(pages), frame.payload);
      return;
    case 'R':
      state.result = parseResult(frame.payload, job, state);
      return;
  }
}

/**
 * Reads a child's standard output to its end. `chunks` is the stream; the caller ends it (by
 * killing the child) when this returns or the job's time is up. The whole job is bounded by
 * the frames' own caps and the page limit: at most `maxDocumentPages` pages and thumbnails, one
 * document frame and one result (FRAME_CAP_BYTES of frames.ts). Throws only what the sink or
 * the stream itself throws.
 */
export async function collectFrames(
  chunks: AsyncIterable<Buffer>,
  job: CollectJob,
  sink: PageSink,
): Promise<Collected> {
  const reader = new FrameReader();
  const state: State = {
    document: false,
    pageBytes: [],
    thumbBytes: [],
    thumbnail: null,
    result: null,
  };
  try {
    for await (const chunk of chunks) {
      // Bytes after the result are refused before they are held: a frame header at the least.
      if (state.result !== null) throw new Violation('bytes after the result');
      for (const frame of reader.push(chunk)) await takeFrame(frame, job, sink, state);
    }
    reader.end();
    if (state.result === null) throw new Violation('the child ended without a result');
    return state.result;
  } catch (error) {
    // A failure of the parent's own (the sink could not write) is not the child's doing.
    if (!(error instanceof Violation) && !(error instanceof FrameError)) throw error;
    const reason = error.message;
    return {
      kind: 'violation',
      reason,
      document: state.document,
      pagesWritten: state.pageBytes.length,
    };
  }
}
