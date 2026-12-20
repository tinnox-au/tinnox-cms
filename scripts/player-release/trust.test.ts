import { describe, expect, it } from 'vitest';
import {
  readRoots,
  rootsIncludeDevelopment,
  verifyKeySet,
} from '@tinnox/player-supervisor/update/keyset';
import { KEYSET_KIND } from '@tinnox/player-supervisor/update/release';
import { encodeSignedFile } from './common.ts';
import { newKey, specFor } from './release-tool.test-support.ts';
import { buildKeySet, keySetBody, rootsFile } from './trust.ts';

function setUp() {
  const rootKeys = [newKey(), newKey(), newKey()];
  const roots = rootsFile({ roots: rootKeys.map((key) => key.base64), threshold: 2 });
  const parsed = readRoots(roots);
  if (!parsed.ok) throw new Error('roots');
  return { rootKeys, roots, parsed: parsed.roots, releaseKey: newKey() };
}

describe('rootsFile', () => {
  it('writes roots.json that the device reads, with the development flag', () => {
    const [a, b, dev] = [newKey(), newKey(), newKey()];
    const roots = readRoots(rootsFile({ roots: [a.base64, b.base64], threshold: 2 }));
    if (!roots.ok) throw new Error('roots');
    expect(roots.roots.threshold).toBe(2);
    expect([...roots.roots.roots.keys()]).toEqual([a.keyId, b.keyId]);
    expect(rootsIncludeDevelopment(roots.roots)).toBe(false);

    const pilot = readRoots(rootsFile({ roots: [], developmentRoots: [dev.base64], threshold: 1 }));
    if (!pilot.ok) throw new Error('roots');
    expect(rootsIncludeDevelopment(pilot.roots)).toBe(true);
  });

  it('refuses a key that is not one, a key twice and a threshold above the roots', () => {
    const key = newKey();
    expect(() => rootsFile({ roots: ['AAAA'], threshold: 1 })).toThrow(/not the base64/);
    expect(() => rootsFile({ roots: [key.base64, key.base64], threshold: 1 })).toThrow(
      /do not read/,
    );
    expect(() => rootsFile({ roots: [key.base64], threshold: 2 })).toThrow(/do not read/);
  });
});

describe('buildKeySet', () => {
  it('signed by two of three roots, the device verifies it', () => {
    const { rootKeys, roots, parsed, releaseKey } = setUp();
    const { bytes } = buildKeySet({
      spec: specFor([releaseKey]),
      rootKeys: [rootKeys[0]!, rootKeys[2]!],
      roots,
    });
    const verified = verifyKeySet(bytes, parsed, null);
    if (!verified.ok) throw new Error(verified.reason);
    expect(verified.keySet.version).toBe(1);
    expect(verified.keySet.keys.get(releaseKey.keyId)).toMatchObject({
      status: 'active',
      sequences: { from: 1, to: 1000 },
    });
  });

  it('signed by one of three, the tool refuses it and so does the device', () => {
    const { rootKeys, roots, parsed, releaseKey } = setUp();
    expect(() =>
      buildKeySet({ spec: specFor([releaseKey]), rootKeys: [rootKeys[1]!], roots }),
    ).toThrow('the device would refuse this key set (threshold); 1 root(s) given and 2 are needed');
    const bytes = encodeSignedFile(KEYSET_KIND, keySetBody(specFor([releaseKey])), [rootKeys[1]!]);
    expect(verifyKeySet(bytes, parsed, null)).toEqual({ ok: false, reason: 'threshold' });
  });

  it('refuses a signing key that is not a root', () => {
    const { rootKeys, roots, releaseKey } = setUp();
    expect(() =>
      buildKeySet({ spec: specFor([releaseKey]), rootKeys: [rootKeys[0]!, newKey()], roots }),
    ).toThrow(/is not one of the roots/);
  });

  it('carries the trial limits the roots raise, and refuses one out of bounds', () => {
    const { rootKeys, roots, releaseKey } = setUp();
    const signers = rootKeys.slice(0, 2);
    const { keySet } = buildKeySet({
      spec: specFor([releaseKey], {
        extra: { limits: { healthyWithinMs: 150_000, verdictLimitMs: 180_000 } },
      }),
      rootKeys: signers,
      roots,
    });
    expect(keySet.limits).toEqual({
      healthyWithinMs: 150_000,
      verdictLimitMs: 180_000,
      hangAfterMs: 60_000,
    });
    // A limit may only be lengthened, so a hang time below the design's 60 s is refused.
    expect(() =>
      buildKeySet({
        spec: specFor([releaseKey], { extra: { limits: { hangAfterMs: 1 } } }),
        rootKeys: signers,
        roots,
      }),
    ).toThrow('(keyset)');
  });

  it('follows the held set: the next version passes, the same version does not', () => {
    const { rootKeys, roots, releaseKey } = setUp();
    const signers = rootKeys.slice(0, 2);
    const held = buildKeySet({ spec: specFor([releaseKey]), rootKeys: signers, roots }).bytes;
    const next = buildKeySet({
      spec: specFor([releaseKey], { version: 2 }),
      rootKeys: signers,
      roots,
      held,
    });
    expect(next.keySet.version).toBe(2);
    expect(() =>
      buildKeySet({ spec: specFor([releaseKey]), rootKeys: signers, roots, held }),
    ).toThrow(
      'key set version 1 does not follow version 1 (--held) directly: the next version is 2',
    );
  });

  it('refuses a version that skips a number: devices ask the host for every one on the way', () => {
    const { rootKeys, roots, releaseKey } = setUp();
    const signers = rootKeys.slice(0, 2);
    const held = buildKeySet({ spec: specFor([releaseKey]), rootKeys: signers, roots }).bytes;
    // Version 3 after 1 is one a device would accept (within its step), and still refused.
    expect(() =>
      buildKeySet({ spec: specFor([releaseKey], { version: 3 }), rootKeys: signers, roots, held }),
    ).toThrow(
      'key set version 3 does not follow version 1 (--held) directly: the next version is 2',
    );
  });

  it('refuses a version above 1 with no held set, which would let a revocation be dropped', () => {
    const { rootKeys, roots, releaseKey } = setUp();
    const signers = rootKeys.slice(0, 2);
    expect(() =>
      buildKeySet({ spec: specFor([releaseKey], { version: 2 }), rootKeys: signers, roots }),
    ).toThrow('key set version 2 needs the set devices hold now (--held)');
  });

  it('refuses a spec with an unknown field, a key twice, or a key record with a field missing', () => {
    const { rootKeys, roots, releaseKey } = setUp();
    const signers = rootKeys.slice(0, 2);
    expect(() =>
      buildKeySet({
        spec: specFor([releaseKey], { extra: { other: 1 } }),
        rootKeys: signers,
        roots,
      }),
    ).toThrow('unknown field other');
    expect(() =>
      buildKeySet({ spec: '{"version":1,"version":2,"keys":[]}', rootKeys: signers, roots }),
    ).toThrow('holds the key "version" twice');
    expect(() =>
      buildKeySet({
        spec: JSON.stringify({ version: 1, keys: [{ key: releaseKey.base64, status: 'active' }] }),
        rootKeys: signers,
        roots,
      }),
    ).toThrow(/must have exactly the fields/);
  });
});
