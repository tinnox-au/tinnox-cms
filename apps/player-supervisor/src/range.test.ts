import { describe, expect, it } from 'vitest';
import { parseRange } from './range.ts';

describe('parseRange', () => {
  it('serves the whole file with no Range header, or one it does not serve', () => {
    for (const header of [
      undefined,
      '',
      'bytes=',
      'bytes=-',
      'items=0-5',
      'bytes=0-1,4-5',
      'bytes = 0-5',
      'bytes=a-5',
      'bytes=5-2',
      'bytes=1-0',
      // Invalid before it is past the end: still ignored, not 416.
      'bytes=100-0',
      'bytes=1000-5',
      'bytes=0x10-',
    ]) {
      expect(parseRange(header, 100), String(header)).toEqual({ kind: 'whole' });
    }
  });

  it('serves one range, cut at the end of the file', () => {
    expect(parseRange('bytes=0-0', 100)).toEqual({ kind: 'part', start: 0, end: 0 });
    expect(parseRange('bytes=10-19', 100)).toEqual({ kind: 'part', start: 10, end: 19 });
    expect(parseRange('bytes=10-', 100)).toEqual({ kind: 'part', start: 10, end: 99 });
    expect(parseRange('bytes=99-99', 100)).toEqual({ kind: 'part', start: 99, end: 99 });
    expect(parseRange('bytes=90-1000', 100)).toEqual({ kind: 'part', start: 90, end: 99 });
    expect(parseRange(' bytes=0-99 ', 100)).toEqual({ kind: 'part', start: 0, end: 99 });
    // The unit is case-insensitive.
    expect(parseRange('Bytes=0-1', 100)).toEqual({ kind: 'part', start: 0, end: 1 });
    expect(parseRange('BYTES=-1', 100)).toEqual({ kind: 'part', start: 99, end: 99 });
    expect(parseRange(`bytes=0-${'9'.repeat(30)}`, 100)).toEqual({
      kind: 'part',
      start: 0,
      end: 99,
    });
  });

  it('serves the last bytes of a file for a suffix range', () => {
    expect(parseRange('bytes=-1', 100)).toEqual({ kind: 'part', start: 99, end: 99 });
    expect(parseRange('bytes=-10', 100)).toEqual({ kind: 'part', start: 90, end: 99 });
    expect(parseRange('bytes=-100', 100)).toEqual({ kind: 'part', start: 0, end: 99 });
    expect(parseRange('bytes=-1000', 100)).toEqual({ kind: 'part', start: 0, end: 99 });
  });

  it('answers 416 for a range outside the file', () => {
    for (const [header, size] of [
      ['bytes=100-', 100],
      ['bytes=100-200', 100],
      [`bytes=${'9'.repeat(30)}-`, 100],
      ['bytes=-0', 100],
      ['bytes=0-', 0],
      ['bytes=-5', 0],
    ] as const) {
      expect(parseRange(header, size), `${header} of ${size}`).toEqual({ kind: 'unsatisfiable' });
    }
  });
});
