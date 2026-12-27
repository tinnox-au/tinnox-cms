import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { inspectFile, type DocumentOptions, type Limits } from './inspect.ts';
import { runTool } from './tool.ts';
import { SOUND_DECODERS } from './video.ts';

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

  async function probe(run: Awaited<ReturnType<typeof runTool>>) {
    vi.mocked(runTool).mockReset().mockResolvedValue(run);
    const path = join(dir, 'video.mp4');
    writeFileSync(path, mp4);
    const verdict = await inspectFile(path, limits, noDocuments);
    return { verdict, args: vi.mocked(runTool).mock.calls[0]?.[1] ?? [] };
  }

  it('[B8] may use the MP4 reader only, and no video decoder but H.264', async () => {
    const { args } = await probe({ kind: 'failed', code: 1, stderr: '' });
    const after = (option: string): string => args[args.indexOf(option) + 1] ?? '';
    expect(args).toEqual(expect.arrayContaining(['-f', '-format_whitelist', '-codec_whitelist']));
    expect([after('-f'), after('-format_whitelist')]).toEqual(['mp4', 'mp4']);
    const decoders = after('-codec_whitelist').split(',');
    // Every decoder on the list that is not one of a sound.
    const pictures = decoders.filter((name) => !SOUND_DECODERS.includes(name));
    expect(pictures).toEqual(['h264', 'mov_text', 'cc_dec', 'dvdsub', 'mjpeg', 'png', 'bmp']);
  });

  it('says what it could not take: a codec, or a damaged file', async () => {
    const stderr = "[hevc @ 0x1] Codec (hevc) not on whitelist 'h264'\n";
    expect((await probe({ kind: 'failed', code: 1, stderr })).verdict).toMatchObject({
      errorCode: 'unsupported_codec',
      errorDetail: 'a track uses codec hevc',
    });
    for (const run of [
      { kind: 'failed', code: 1, stderr: 'moov atom not found\n' },
      { kind: 'unusable' },
      { kind: 'ok', stdout: Buffer.from('not JSON'), stderr: '' },
    ] as const) {
      expect((await probe(run)).verdict).toMatchObject({ errorCode: 'corrupt' });
    }
  });
});
