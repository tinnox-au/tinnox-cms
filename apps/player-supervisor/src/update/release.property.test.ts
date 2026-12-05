import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { verifyKeySet } from './keyset.ts';
import { verifyRelease } from './release.ts';
import {
  byteChangeArb,
  changeByte,
  cutArb,
  makeTrust,
  releaseManifest,
  signRelease,
} from './release.test-support.ts';

// The framing of a signed file (docs/linux-player-update-design.md, sections 3.2 and 3.3;
// release.ts and keyset.ts): a release or a key set changed in any one byte, or cut anywhere, is
// refused, whichever line the byte is in and whatever it becomes. Each file is signed by exactly
// as many keys as it needs (one release key; two of the three roots), so a change to one
// signature leaves too few. D11: every run draws a fresh seed, and a failure prints the seed and
// the shrunk counterexample. A counterexample is committed in release.test.ts as a plain example
// test with its fix, never as a seed or path.

const trust = makeTrust();
const RELEASE = signRelease(releaseManifest(), [trust.releaseKey]);
const context = { ...trust.context('install'), nodeVersion: '22.0.0' };
const KEY_SET = trust.keySetBytes;

// A file is under 1,000 bytes and a check takes well under a millisecond: more runs reach more
// of its positions.
const MANY = { numRuns: 1_000 };

const releaseOk = (bytes: Uint8Array): boolean => verifyRelease(bytes, context).ok;
const keySetOk = (bytes: Uint8Array): boolean => verifyKeySet(bytes, trust.roots, null).ok;

describe('a signed file changed in one byte or cut short', () => {
  it('the files as signed are accepted', () => {
    expect(releaseOk(RELEASE)).toBe(true);
    expect(keySetOk(KEY_SET)).toBe(true);
  });

  it('a release with any one byte changed is refused', () => {
    fc.assert(
      fc.property(byteChangeArb(RELEASE.length), (change) => {
        expect(releaseOk(changeByte(RELEASE, change))).toBe(false);
      }),
      MANY,
    );
  });

  it('a release cut anywhere is refused', () => {
    fc.assert(
      fc.property(cutArb(RELEASE.length), (length) => {
        expect(releaseOk(RELEASE.subarray(0, length))).toBe(false);
      }),
    );
  });

  it('a key set with any one byte changed is refused', () => {
    fc.assert(
      fc.property(byteChangeArb(KEY_SET.length), (change) => {
        expect(keySetOk(changeByte(KEY_SET, change))).toBe(false);
      }),
      MANY,
    );
  });

  it('a key set cut anywhere is refused', () => {
    fc.assert(
      fc.property(cutArb(KEY_SET.length), (length) => {
        expect(keySetOk(KEY_SET.subarray(0, length))).toBe(false);
      }),
    );
  });
});
