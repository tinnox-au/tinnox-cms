import { describe, expect, it } from 'vitest';
import { manifestBytesBound, manifestSizeIssues } from './manifest.ts';

/** The cap of `publication_manifest_shape` (db/migrations/0024_web_pages.sql:111), as a literal. */
const CAP = 1_048_576;

describe('manifestSizeIssues (CMS-142, decision Q11 a)', () => {
  it('accepts a manifest up to the database cap', () => {
    expect(manifestSizeIssues(CAP, 'playlist')).toEqual([]);
    expect(manifestSizeIssues(2_000, 'layout')).toEqual([]);
  });

  it('refuses one byte over with manifest_too_large at the path of what was published', () => {
    expect(manifestSizeIssues(CAP + 1, 'playlist')).toEqual([
      {
        index: null,
        code: 'manifest_too_large',
        path: 'playlist',
        message:
          'The playlist is too large to send to a screen: it makes a screen document of 1025 KB, and the most is 1024 KB. Remove some items: each app or web page item carries a full copy of its settings.',
      },
    ]);
    expect(manifestSizeIssues(1_500_000, 'schedule')).toEqual([
      {
        index: null,
        code: 'manifest_too_large',
        path: 'schedule',
        message:
          'The schedule is too large to send to a screen: it makes a screen document of 1465 KB, and the most is 1024 KB. Remove some items: each app or web page item carries a full copy of its settings.',
      },
    ]);
  });
});

/**
 * The bound is the bytes inside string literals once, every other character eight times, and 32.
 * Each expected value below is counted by hand from the JSON text in its comment.
 */
describe('manifestBytesBound (CMS-142)', () => {
  it('counts an empty container as its two brackets', () => {
    // {} : outside 2
    expect(manifestBytesBound('{}')).toBe(8 * 2 + 32);
  });

  it('keeps reading a string past an escaped quote', () => {
    // ["a\"b"] : outside [ " " ] = 4; inside a, \", b = 1 + 2 + 1
    expect(JSON.stringify(['a"b'])).toBe('["a\\"b"]');
    expect(manifestBytesBound(JSON.stringify(['a"b']))).toBe(4 + 8 * 4 + 32);
  });

  it('ends a string after an escaped backslash', () => {
    // ["\\",1] : outside [ " " , 1 ] = 6; inside \\ = 2. Read as an escaped quote instead, the
    // string would never end and every later character would count once.
    expect(JSON.stringify(['\\', 1])).toBe('["\\\\",1]');
    expect(manifestBytesBound(JSON.stringify(['\\', 1]))).toBe(2 + 8 * 6 + 32);
  });

  it('counts the UTF-8 bytes of keys with multi-byte and escaped text', () => {
    // {"é\n":"漢"} : outside { " " : " " } = 7; inside é 2, \n 2, 漢 3
    expect(manifestBytesBound(JSON.stringify({ 'é\n': '漢' }))).toBe(7 + 8 * 7 + 32);
  });

  it('counts a surrogate pair as its four UTF-8 bytes', () => {
    // ["😀"] : outside [ " " ] = 4; inside one pair = 4
    expect(manifestBytesBound(JSON.stringify(['😀']))).toBe(4 + 8 * 4 + 32);
  });

  it('counts every bracket of deep nesting', () => {
    // 100 arrays, one inside the next, and a 0 : outside 201
    const deep = `${'['.repeat(100)}0${']'.repeat(100)}`;
    expect(manifestBytesBound(deep)).toBe(8 * 201 + 32);
    // 50 objects, one inside the next, and a string: outside { " " : 4 each, the string's quotes
    // 2 and 50 closing braces; inside k 1 each and x 1
    const deepString = `${'{"k":'.repeat(50)}"x"${'}'.repeat(50)}`;
    expect(manifestBytesBound(deepString)).toBe(50 + 1 + 8 * (50 * 4 + 2 + 50) + 32);
  });
});
