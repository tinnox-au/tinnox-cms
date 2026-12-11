import { describe, expect, it } from 'vitest';
import {
  encodeFrame,
  FRAME_CAP_BYTES,
  FrameError,
  FrameReader,
  startsAsJpeg,
  type Frame,
} from './frames.ts';

function header(type: string, length: number): Buffer {
  const bytes = Buffer.alloc(5);
  bytes.write(type, 0, 'latin1');
  bytes.writeUInt32BE(length, 1);
  return bytes;
}

function readAll(bytes: Buffer, chunkSize: number): Frame[] {
  const reader = new FrameReader();
  const frames: Frame[] = [];
  for (let at = 0; at < bytes.length; at += chunkSize) {
    frames.push(...reader.push(bytes.subarray(at, at + chunkSize)));
  }
  reader.end();
  return frames;
}

describe('[B8] the frame reader', () => {
  const stream = Buffer.concat([
    encodeFrame('D'),
    encodeFrame('P', Buffer.from('page one')),
    encodeFrame('T', Buffer.from('thumb')),
    encodeFrame('R', Buffer.from('{}')),
  ]);

  it.each([1, 2, 3, 5, 7, 64, 4096])(
    'gives the same frames however the bytes are cut (%i at a time)',
    (chunkSize) => {
      const frames = readAll(stream, chunkSize);
      expect(frames.map((frame) => [frame.type, frame.payload.toString()])).toEqual([
        ['D', ''],
        ['P', 'page one'],
        ['T', 'thumb'],
        ['R', '{}'],
      ]);
    },
  );

  it.each([
    ['a page', 'P', FRAME_CAP_BYTES.P + 1],
    ['a thumbnail', 'T', FRAME_CAP_BYTES.T + 1],
    ['a result', 'R', FRAME_CAP_BYTES.R + 1],
    ['a document frame', 'D', 1],
    ['a page of four gigabytes', 'P', 0xffff_ffff],
  ])('refuses %s over its cap from the header alone', (_name, type, length) => {
    const reader = new FrameReader();
    // Only the five header bytes are given: the refusal needs none of the payload.
    expect(() => reader.push(header(type, length))).toThrow(FrameError);
  });

  it('takes a frame of exactly its cap', () => {
    const reader = new FrameReader();
    expect(reader.push(header('T', FRAME_CAP_BYTES.T))).toEqual([]);
    const frames = reader.push(Buffer.alloc(FRAME_CAP_BYTES.T));
    expect(frames).toHaveLength(1);
    expect(frames[0]?.payload).toHaveLength(FRAME_CAP_BYTES.T);
  });

  it('refuses a type it does not know', () => {
    expect(() => new FrameReader().push(header('X', 0))).toThrow(FrameError);
    expect(() => new FrameReader().push(header('\0', 0))).toThrow(FrameError);
  });

  it('refuses a stream that stops inside a header or a payload', () => {
    const inHeader = new FrameReader();
    inHeader.push(Buffer.from('P\0'));
    expect(() => inHeader.end()).toThrow(FrameError);
    const inPayload = new FrameReader();
    inPayload.push(header('P', 10));
    inPayload.push(Buffer.from('short'));
    expect(() => inPayload.end()).toThrow(FrameError);
  });

  it('will not encode what it would refuse to read', () => {
    expect(() => encodeFrame('T', Buffer.alloc(FRAME_CAP_BYTES.T + 1))).toThrow();
  });
});

describe('the JPEG marker', () => {
  it('is the first three bytes and nothing more', () => {
    expect(startsAsJpeg(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe(true);
    expect(startsAsJpeg(Buffer.from([0xff, 0xd8]))).toBe(false);
    expect(startsAsJpeg(Buffer.from('\x89PNG\r\n', 'latin1'))).toBe(false);
    expect(startsAsJpeg(Buffer.from('%PDF-1.4'))).toBe(false);
  });
});
