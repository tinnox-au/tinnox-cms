// What the worker's parent does with a hostile child's output (CMS-17,
// docs/portal-v2/stage-c-documents.md sections 4.1 step 5 and 9, step 2): every case here is
// bytes a taken-over parser could write to the pipe.
import {
  documentPageFileName,
  documentPageThumbFileName,
  type MediaJobResult,
} from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { collectFrames, type CollectJob, type Collected } from './collect.ts';
import { encodeFrame, FRAME_CAP_BYTES } from './frames.ts';

const JOB_ID = '6d0b5f4e-3c1a-4b7e-9a51-0c2d3e4f5a6b';
const OTHER_JOB_ID = '11111111-2222-4333-8444-555555555555';
const job: CollectJob = {
  jobId: JOB_ID,
  documents: true,
  limits: {
    maxBytes: 1_000_000,
    maxImageSidePx: 8192,
    maxImagePixels: 40_000_000,
    maxVideoWidthPx: 3840,
    maxVideoHeightPx: 2160,
    maxVideoDurationMs: 600_000,
    maxDocumentPages: 3,
    timeoutMs: 30_000,
  },
};

const jpeg = (size: number, fill = 0): Buffer =>
  Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(size - 3, fill)]);
const PAGE = jpeg(5000, 1);
const THUMB = jpeg(300, 2);

function documentResult(
  pages: number,
  over: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    schemaVersion: 1,
    jobId: JOB_ID,
    outcome: 'accepted',
    kind: 'document',
    mimeType: 'application/pdf',
    width: 2714,
    height: 3840,
    pageCount: pages,
    pages: Array.from({ length: pages }, (_, index) => ({
      fileName: documentPageFileName(index + 1),
      width: 2714,
      height: 3840,
      bytes: PAGE.length,
      thumbFileName: documentPageThumbFileName(index + 1),
      thumbBytes: THUMB.length,
    })),
    ...over,
  };
}
const imageResult = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  schemaVersion: 1,
  jobId: JOB_ID,
  outcome: 'accepted',
  kind: 'image',
  mimeType: 'image/jpeg',
  width: 640,
  height: 360,
  durationMs: null,
  codec: null,
  ...over,
});
const rejected = (errorCode: string): Record<string, unknown> => ({
  schemaVersion: 1,
  jobId: JOB_ID,
  outcome: 'rejected',
  errorCode,
  errorDetail: null,
});

const D = encodeFrame('D');
const P = encodeFrame('P', PAGE);
const T = encodeFrame('T', THUMB);
const R = (result: unknown, hasAudio = false): Buffer =>
  encodeFrame('R', Buffer.from(JSON.stringify({ result, hasAudio })));
/** A frame whose header claims `length` bytes, with no regard for the type's cap. */
function rawFrame(type: string, length: number): Buffer {
  const header = Buffer.alloc(5);
  header.write(type, 0, 'latin1');
  header.writeUInt32BE(length, 1);
  return header;
}

async function collect(
  bytes: readonly Buffer[],
  over: Partial<CollectJob> = {},
): Promise<{ collected: Collected; written: Map<string, Buffer> }> {
  const written = new Map<string, Buffer>();
  async function* chunks(): AsyncGenerator<Buffer> {
    // In pieces of an awkward size, as a pipe delivers them.
    const all = Buffer.concat(bytes);
    for (let at = 0; at < all.length; at += 1021) yield all.subarray(at, at + 1021);
    await Promise.resolve();
  }
  const collected = await collectFrames(
    chunks(),
    { ...job, ...over },
    {
      page: (fileName, data) => {
        if (written.has(fileName)) throw new Error(`${fileName} written twice`);
        written.set(fileName, data);
        return Promise.resolve();
      },
    },
  );
  return { collected, written };
}

describe('what an honest child sends', () => {
  it('an image: its thumbnail, then the result', async () => {
    const { collected, written } = await collect([T, R(imageResult())]);
    expect(collected).toMatchObject({ kind: 'result', hasAudio: false, pagesWritten: 0 });
    expect(collected.kind === 'result' && collected.thumbnail?.equals(THUMB)).toBe(true);
    expect(collected.kind === 'result' && collected.result).toEqual(imageResult());
    expect(written.size).toBe(0);
  });

  it('a video: the result alone, with what the log says about audio', async () => {
    const video = imageResult({
      kind: 'video',
      mimeType: 'video/mp4',
      durationMs: 2000,
      codec: 'h264',
    });
    const { collected } = await collect([R(video, true)]);
    expect(collected).toMatchObject({ kind: 'result', hasAudio: true, thumbnail: null });
  });

  it('a document: each page and its thumbnail under the names of the verdict, then the result', async () => {
    const { collected, written } = await collect([D, P, T, P, T, R(documentResult(2))]);
    expect(collected).toMatchObject({ kind: 'result', pagesWritten: 2 });
    expect([...written.keys()]).toEqual([
      'page-001.jpg',
      'page-001.thumb.jpg',
      'page-002.jpg',
      'page-002.thumb.jpg',
    ]);
    expect(written.get('page-002.jpg')?.equals(PAGE)).toBe(true);
    // The document's own thumbnail is page 1's.
    expect(collected.kind === 'result' && collected.thumbnail?.equals(THUMB)).toBe(true);
  });

  it('a refusal, also after pages were sent: the caller drops them', async () => {
    const plain = await collect([R(rejected('corrupt'))]);
    expect(plain.collected).toMatchObject({ kind: 'result', result: { errorCode: 'corrupt' } });
    const late = await collect([D, P, T, R(rejected('document_render_failed'))]);
    expect(late.collected).toMatchObject({
      kind: 'result',
      result: { outcome: 'rejected', errorCode: 'document_render_failed' },
      thumbnail: null,
      pagesWritten: 1,
    });
  });
});

describe('[B8] what a hostile child sends is a violation, and nothing of it is a verdict', () => {
  // Each case names the parent's reason, so a case refused for another reason than its own fails.
  const cases: [string, string, Buffer[], Partial<CollectJob>?][] = [
    ['an oversize page frame', 'oversize P frame', [D, rawFrame('P', FRAME_CAP_BYTES.P + 1)]],
    ['an oversize thumbnail frame', 'oversize T frame', [rawFrame('T', FRAME_CAP_BYTES.T + 1)]],
    ['an oversize result frame', 'oversize R frame', [rawFrame('R', FRAME_CAP_BYTES.R + 1)]],
    ['a frame of four gigabytes', 'oversize P frame', [rawFrame('P', 0xffff_ffff)]],
    ['a frame of an unknown type', 'unknown frame type', [rawFrame('Z', 4), Buffer.from('zzzz')]],
    ['plain garbage', 'unknown frame type', [Buffer.from('Syntax Error: not a frame at all\n')]],
    ['a wrong job id', 'names another job', [T, R(imageResult({ jobId: OTHER_JOB_ID }))]],
    [
      'a wrong job id on a document',
      'names another job',
      [D, P, T, R(documentResult(1, { jobId: OTHER_JOB_ID }))],
    ],
    [
      'a wrong job id on a refusal',
      'names another job',
      [R({ ...rejected('corrupt'), jobId: OTHER_JOB_ID })],
    ],
    [
      'a page that is not a JPEG',
      'a page that is not a JPEG',
      [D, encodeFrame('P', Buffer.alloc(PAGE.length, 7)), T, R(documentResult(1))],
    ],
    [
      'a page that is a PNG',
      'a page that is not a JPEG',
      [D, encodeFrame('P', Buffer.from('\x89PNG\r\n\x1a\n', 'latin1')), T, R(documentResult(1))],
    ],
    [
      'a page thumbnail that is not a JPEG',
      'a thumbnail that is not a JPEG',
      [D, P, encodeFrame('T', Buffer.alloc(THUMB.length, 60)), R(documentResult(1))],
    ],
    [
      'an image thumbnail that is not a JPEG',
      'a thumbnail that is not a JPEG',
      [encodeFrame('T', Buffer.from('GIF89a')), R(imageResult())],
    ],
    ['an empty page', 'a page that is not a JPEG', [D, encodeFrame('P'), T, R(documentResult(1))]],
    [
      'more pages than the job allows',
      'more pages than the job allows',
      [D, P, T, P, T, P, T, P, T, R(documentResult(4))],
    ],
    [
      'a result that claims more pages than the job allows, with fewer sent',
      'more pages than the job allows',
      [D, P, T, R(documentResult(4))],
    ],
    [
      'a result that lists more pages than were sent',
      'other pages than the frames sent',
      [D, P, T, R(documentResult(2))],
    ],
    [
      'a result that lists fewer pages than were sent',
      'other pages than the frames sent',
      [D, P, T, P, T, R(documentResult(1))],
    ],
    [
      'a page of another size than its result says',
      'not the size its result says',
      [D, encodeFrame('P', jpeg(PAGE.length - 1)), T, R(documentResult(1))],
    ],
    [
      'a thumbnail of another size than its result says',
      'not the size its result says',
      [D, P, encodeFrame('T', jpeg(THUMB.length - 1)), R(documentResult(1))],
    ],
    [
      'a page with no document frame',
      'a page with no document frame',
      [P, T, R(documentResult(1))],
    ],
    [
      'a document result with no frames before it',
      'a document result with no document frame',
      [R(documentResult(1))],
    ],
    [
      'a document result after an image thumbnail',
      'a document result with no document frame',
      [T, R(documentResult(1))],
    ],
    [
      'two pages with no thumbnail between',
      'before the last page had its thumbnail',
      [D, P, P, T, T, R(documentResult(2))],
    ],
    [
      'a page with two thumbnails',
      'a thumbnail with no page before it',
      [D, P, T, T, R(documentResult(1))],
    ],
    [
      'a thumbnail before the first page',
      'a thumbnail with no page before it',
      [D, T, P, R(documentResult(1))],
    ],
    [
      'a document missing its last thumbnail',
      'other pages than the frames sent',
      [D, P, T, P, R(documentResult(2))],
    ],
    [
      'a document frame that is not first',
      'a document frame that is not the first frame',
      [T, D, P, T, R(documentResult(1))],
    ],
    [
      'two document frames',
      'a document frame that is not the first frame',
      [D, D, P, T, R(documentResult(1))],
    ],
    [
      'an image result after a document frame',
      'an image or video result after a document frame',
      [D, R(imageResult())],
    ],
    ['two thumbnails for an image', 'a second thumbnail', [T, T, R(imageResult())]],
    [
      'a thumbnail for a video',
      'a thumbnail for a video',
      [
        T,
        R(imageResult({ kind: 'video', mimeType: 'video/mp4', durationMs: 1000, codec: 'h264' })),
      ],
    ],
    [
      'a document while documents are off',
      'a document frame while documents are off',
      [D, P, T, R(documentResult(1))],
      { documents: false },
    ],
    ['a frame after the result', 'a frame after the result', [T, R(imageResult()), T]],
    ['a second result', 'a frame after the result', [R(rejected('corrupt')), R(imageResult())]],
    [
      'bytes after the result',
      'the stream ended inside a frame',
      [R(rejected('corrupt')), Buffer.from('x')],
    ],
    ['no result at all', 'ended without a result', [T]],
    ['nothing', 'ended without a result', []],
    [
      'a stream that stops inside the result',
      'the stream ended inside a frame',
      [R(imageResult()).subarray(0, 40)],
    ],
    ['a result that is not JSON', 'not JSON', [encodeFrame('R', Buffer.from('{not json'))]],
    [
      'a result with an unknown field',
      'does not match its schema',
      [R({ ...imageResult(), storageKey: 'other-org/object' })],
    ],
    [
      'a result outside its envelope',
      'does not match its schema',
      [encodeFrame('R', Buffer.from(JSON.stringify(imageResult())))],
    ],
    [
      'a page file name of its own choosing',
      'does not match its schema',
      [
        D,
        P,
        T,
        R(
          documentResult(1, {
            pages: [
              {
                fileName: '../../other.json',
                width: 2714,
                height: 3840,
                bytes: PAGE.length,
                thumbFileName: 'page-001.thumb.jpg',
                thumbBytes: THUMB.length,
              },
            ],
          }),
        ),
      ],
    ],
    [
      'a code only the API decides',
      'a code the worker may not send',
      [R(rejected('document_too_large_for_quota'))],
    ],
    [
      'the code for a worker that cannot confine its parsers, which only the parent knows',
      'a code the worker may not send',
      [R(rejected('inspection_unavailable'))],
    ],
    [
      'a document code on a file it never called a document',
      'did not call a document',
      [R(rejected('document_encrypted'))],
    ],
  ];

  it.each(cases)('%s', async (_name, reason, bytes, over) => {
    const { collected } = await collect(bytes, over);
    expect(collected.kind).toBe('violation');
    expect(collected.kind === 'violation' ? collected.reason : '').toContain(reason);
  });

  it('refuses bytes that arrive after the result before it holds them', async () => {
    async function* chunks(): AsyncGenerator<Buffer> {
      yield R(rejected('corrupt'));
      yield Buffer.alloc(1024);
      await Promise.resolve();
    }
    const collected = await collectFrames(chunks(), job, { page: () => Promise.resolve() });
    expect(collected).toMatchObject({ kind: 'violation', reason: 'bytes after the result' });
  });

  it('says whether the child had called the file a document, for the error the user sees', async () => {
    const afterD = await collect([D, P, T, R(documentResult(2))]);
    expect(afterD.collected).toMatchObject({ kind: 'violation', document: true, pagesWritten: 1 });
    const before = await collect([T, R(imageResult({ jobId: OTHER_JOB_ID }))]);
    expect(before.collected).toMatchObject({ kind: 'violation', document: false });
  });

  it('gives the sink no page it refused, and stops at the first violation', async () => {
    const notJpeg = encodeFrame('P', Buffer.alloc(100, 9));
    const { collected, written } = await collect([D, P, T, notJpeg, T, P, T]);
    expect(collected.kind).toBe('violation');
    expect([...written.keys()]).toEqual(['page-001.jpg', 'page-001.thumb.jpg']);
  });

  it('never holds a page over the limit: the sink sees at most the allowed pages', async () => {
    const flood: Buffer[] = [D];
    for (let page = 0; page < 50; page += 1) flood.push(P, T);
    const { collected, written } = await collect(flood);
    expect(collected.kind).toBe('violation');
    expect(written.size).toBe(job.limits.maxDocumentPages * 2);
  });

  it('accepts as many pages as the job allows, and not one more', async () => {
    const three = await collect([D, P, T, P, T, P, T, R(documentResult(3))]);
    expect(three.collected.kind).toBe('result');
  });
});

describe('the parent’s own failures are not the child’s', () => {
  it('throws what the sink throws', async () => {
    async function* chunks(): AsyncGenerator<Buffer> {
      yield Buffer.concat([D, P, T]);
      await Promise.resolve();
    }
    await expect(
      collectFrames(chunks(), job, { page: () => Promise.reject(new Error('disk full')) }),
    ).rejects.toThrow('disk full');
  });
});

describe('the result a document carries', () => {
  it('is the one the schema accepts: the fixture of these tests is a real verdict', async () => {
    const { MediaJobResultSchema } = await import('@tinnox/contracts');
    const parsed = MediaJobResultSchema.safeParse(documentResult(2));
    expect(parsed.success).toBe(true);
    const typed: MediaJobResult | undefined = parsed.data;
    expect(typed?.outcome).toBe('accepted');
  });
});
