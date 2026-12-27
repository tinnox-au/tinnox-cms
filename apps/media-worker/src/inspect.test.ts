import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { inspectFile, type DocumentOptions, type Limits } from './inspect.ts';
import { runTool } from './tool.ts';

// No parser of the image runs here; the real ffprobe is in tests/integration/media-worker.test.ts.
vi.mock('./tool.ts', () => ({ runTool: vi.fn() }));

const limits: Limits = {
  maxBytes: 10 * 1024 * 1024,
  maxImageSidePx: 8192,
  maxImagePixels: 40_000_000,
  maxVideoWidthPx: 3840,
  maxVideoHeightPx: 2160,
  maxVideoDurationMs: 600_000,
  maxDocumentPages: 50,
  timeoutMs: 30_000,
};
/** Documents off, as on a worker that has not been switched to them: a PDF is never rendered. */
const noDocuments: DocumentOptions = {
  enabled: false,
  begin: () => Promise.reject(new Error('a document began while documents are off')),
  sink: { page: () => Promise.reject(new Error('a page was made while documents are off')) },
};
const dir = mkdtempSync(join(tmpdir(), 'tinnox-inspect-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function inspect(name: string, bytes: Buffer) {
  const path = join(dir, name);
  writeFileSync(path, bytes);
  const result = await inspectFile(path, limits, noDocuments);
  if (result.outcome !== 'accepted' || result.kind !== 'image' || result.thumbnail === null) {
    throw new Error(`expected an accepted image with a thumbnail, got ${JSON.stringify(result)}`);
  }
  return { result, thumb: await sharp(result.thumbnail).metadata() };
}

describe('image thumbnail', () => {
  it('is a JPEG with the long side at 480 px, alpha flattened', async () => {
    const png = await sharp({
      create: { width: 1000, height: 500, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .png()
      .toBuffer();
    const { result, thumb } = await inspect('wide.png', png);
    expect(result).toMatchObject({ mimeType: 'image/png', width: 1000, height: 500 });
    expect(thumb).toMatchObject({ format: 'jpeg', width: 480, height: 240, hasAlpha: false });
  });

  it('is upright for an EXIF-rotated JPEG and never enlarged', async () => {
    const jpeg = await sharp({
      create: { width: 200, height: 100, channels: 3, background: '#336699' },
    })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const { result, thumb } = await inspect('turned.jpg', jpeg);
    expect(result).toMatchObject({ width: 100, height: 200 });
    expect(thumb).toMatchObject({ format: 'jpeg', width: 100, height: 200 });
  });
});

describe('a PDF', () => {
  it('is refused as unsupported, unrendered, while documents are switched off', async () => {
    const path = join(dir, 'brochure.pdf');
    writeFileSync(
      path,
      Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer\n%%EOF\n'),
    );
    expect(await inspectFile(path, limits, noDocuments)).toEqual({
      outcome: 'rejected',
      errorCode: 'unsupported_type',
      errorDetail: 'detected application/pdf',
    });
  });
});

describe('ffprobe', () => {
  /** The start of an MP4, enough for its type to be known. */
  const mp4 = Buffer.concat([
    Buffer.from([0, 0, 0, 24]),
    Buffer.from('ftypisom\0\0\x02\0isommp41', 'latin1'),
  ]);

  type Run = Awaited<ReturnType<typeof runTool>>;
  async function probe(run: Run, again: Run = run) {
    vi.mocked(runTool).mockReset().mockResolvedValueOnce(run).mockResolvedValue(again);
    const path = join(dir, 'video.mp4');
    writeFileSync(path, mp4);
    const verdict = await inspectFile(path, limits, noDocuments);
    return { verdict, calls: vi.mocked(runTool).mock.calls.map((call) => call[1]) };
  }

  it('[B8] may use the MP4 reader only, and no decoder but H.264', async () => {
    const { calls } = await probe({ kind: 'failed', code: 1, stderr: '' });
    const args = calls[0] ?? [];
    const after = (option: string): string | undefined => args[args.indexOf(option) + 1];
    expect(args).toEqual(expect.arrayContaining(['-f', '-format_whitelist', '-codec_whitelist']));
    expect([after('-f'), after('-format_whitelist')]).toEqual(['mp4', 'mp4']);
    expect(after('-codec_whitelist')).toBe('h264');
  });

  /** What ffprobe says of a 4-second video when it read this many pieces of each track. */
  const count = (video: number, sound: number | undefined, declared = 168) => ({
    kind: 'ok' as const,
    stdout: Buffer.from(
      JSON.stringify({
        streams: [
          {
            ...{ codec_type: 'video', codec_name: 'h264', profile: 'High', pix_fmt: 'yuv420p' },
            ...{ width: 320, height: 240, nb_frames: '100', nb_read_packets: String(video) },
          },
          {
            ...{ codec_type: 'audio', codec_name: 'mp3', nb_frames: String(declared) },
            nb_read_packets: sound === undefined ? undefined : String(sound),
          },
        ],
        format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '4' },
      }),
    ),
    stderr: '',
  });

  it.each([
    // What is wrong with the sound, the first count, the second one, and the verdict.
    ['a piece missing in the middle', count(100, 167), count(28, 1), 'rejected'],
    ['that, and its end trimmed off', count(100, 160), count(28, 5), 'rejected'],
    ['the first piece missing', count(100, 167), count(28, undefined), 'accepted'],
    ['the end missing, or trimmed off', count(100, 160), count(100, 160), 'accepted'],
    ['a count of samples', count(100, 188, 192_000), count(100, 188, 192_000), 'accepted'],
    ['a second count that fails', count(100, 167), { kind: 'unusable' as const }, 'rejected'],
  ])('counts again when sound was not read whole: %s', async (_name, run, again, outcome) => {
    const { verdict, calls } = await probe(run, again);
    expect(verdict.outcome).toBe(outcome);
    expect(calls).toHaveLength(2);
    const [first = [], second = []] = calls;
    const at = second.indexOf('-analyzeduration');
    expect(second.slice(at, at + 2)).toEqual(['-analyzeduration', '1']);
    expect([...second.slice(0, at), ...second.slice(at + 2)]).toEqual(first);
  });

  it('counts once when all sound was read', async () => {
    const { verdict, calls } = await probe(count(100, 168));
    expect(verdict.outcome).toBe('accepted');
    expect(calls).toHaveLength(1);
  });

  it('calls a file ffprobe gives up on, or says nothing usable of, damaged', async () => {
    for (const run of [
      { kind: 'failed', code: 1, stderr: 'moov atom not found\n' },
      { kind: 'unusable' },
      { kind: 'ok', stdout: Buffer.from('not JSON'), stderr: '' },
    ] as const) {
      expect((await probe(run)).verdict).toMatchObject({ errorCode: 'corrupt' });
    }
  });
});
