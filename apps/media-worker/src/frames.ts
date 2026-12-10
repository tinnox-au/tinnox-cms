/**
 * What a job's child sends its parent, and nothing else crosses between them (CMS-17,
 * docs/portal-v2/stage-c-documents.md section 4.1): frames on the child's standard output, each
 * one byte of type, four bytes of length (big-endian) and that many bytes.
 *
 *   D  (empty)   the file is a document; page and thumbnail frames may follow
 *   P  a page    one page of the document, a JPEG
 *   T  a thumb   after a P, that page's thumbnail; alone, an image's thumbnail. A JPEG
 *   R  result    the last frame: the child's message, JSON (ChildResultSchema)
 *
 * The child is untrusted: it runs the parsers. The reader below is the parent's side. It knows
 * every type's cap before it takes a byte of a frame, so no length a child claims makes the
 * parent hold more than that frame's cap.
 */
import { DOCUMENT_PAGE, MediaJobResultSchema, MediaJobSpecSchema } from '@tinnox/contracts';
import { z } from 'zod';

export const FRAME_TYPES = ['D', 'P', 'T', 'R'] as const;
export type FrameType = (typeof FRAME_TYPES)[number];

/** The most bytes a frame of each type may carry. */
export const FRAME_CAP_BYTES: { readonly [T in FrameType]: number } = Object.freeze({
  D: 0,
  P: DOCUMENT_PAGE.maxBytes,
  T: DOCUMENT_PAGE.maxThumbBytes,
  R: 64 * 1024,
});

export const FRAME_HEADER_BYTES = 5;

export interface Frame {
  readonly type: FrameType;
  readonly payload: Buffer;
}

/** The child's side: one frame as bytes. Refuses what the parent would refuse. */
export function encodeFrame(type: FrameType, payload: Buffer = Buffer.alloc(0)): Buffer {
  if (payload.length > FRAME_CAP_BYTES[type]) {
    throw new Error(`a ${type} frame carries at most ${FRAME_CAP_BYTES[type]} bytes`);
  }
  const header = Buffer.alloc(FRAME_HEADER_BYTES);
  header.write(type, 0, 'latin1');
  header.writeUInt32BE(payload.length, 1);
  return Buffer.concat([header, payload]);
}

/** Why the bytes a child sent are not frames. */
export class FrameError extends Error {}

function frameType(byte: number): FrameType {
  const type = FRAME_TYPES.find((candidate) => candidate.charCodeAt(0) === byte);
  if (type === undefined) throw new FrameError('unknown frame type');
  return type;
}

/**
 * Cuts a stream of bytes into frames. `push` returns the frames the bytes so far complete and
 * throws FrameError at the first header that names an unknown type or a length over its type's
 * cap; `end` throws when the stream stops inside a frame.
 */
export class FrameReader {
  #header = Buffer.alloc(FRAME_HEADER_BYTES);
  #headerFilled = 0;
  #type: FrameType | null = null;
  #payload = Buffer.alloc(0);
  #payloadFilled = 0;

  push(chunk: Buffer): Frame[] {
    const frames: Frame[] = [];
    let offset = 0;
    while (offset < chunk.length) {
      if (this.#type === null) {
        const taken = chunk.copy(this.#header, this.#headerFilled, offset);
        this.#headerFilled += taken;
        offset += taken;
        if (this.#headerFilled < FRAME_HEADER_BYTES) break;
        const type = frameType(this.#header.readUInt8(0));
        const length = this.#header.readUInt32BE(1);
        if (length > FRAME_CAP_BYTES[type]) throw new FrameError(`oversize ${type} frame`);
        this.#type = type;
        this.#payload = Buffer.alloc(length);
        this.#payloadFilled = 0;
        this.#headerFilled = 0;
      } else {
        const taken = chunk.copy(this.#payload, this.#payloadFilled, offset);
        this.#payloadFilled += taken;
        offset += taken;
      }
      if (this.#type !== null && this.#payloadFilled === this.#payload.length) {
        frames.push({ type: this.#type, payload: this.#payload });
        this.#type = null;
        this.#payload = Buffer.alloc(0);
      }
    }
    return frames;
  }

  end(): void {
    if (this.#type !== null || this.#headerFilled > 0) {
      throw new FrameError('the stream ended inside a frame');
    }
  }
}

/** A JPEG file's first three bytes: all the parent ever reads of an image. */
export function startsAsJpeg(bytes: Buffer): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

/** The child's last frame: its verdict, and what the worker's log says about audio. */
export const ChildResultSchema = z
  .object({ result: MediaJobResultSchema, hasAudio: z.boolean() })
  .strict();
export type ChildResult = z.infer<typeof ChildResultSchema>;

/**
 * What the parent tells the child, as its one argument (JSON): the job of the spec the API
 * wrote, where its bytes are, and whether documents are switched on.
 */
export const ChildJobSchema = z
  .object({
    jobId: MediaJobSpecSchema.shape.jobId,
    path: z.string().min(1),
    limits: MediaJobSpecSchema.shape.limits,
    documents: z.boolean(),
  })
  .strict();
export type ChildJob = z.infer<typeof ChildJobSchema>;
