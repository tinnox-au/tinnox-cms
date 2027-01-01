import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  readRoots,
  rootsIncludeDevelopment,
  verifyKeySet,
} from '@tinnox/player-supervisor/update/keyset';
import { KEYSET_KIND, RELEASE_FILE, RELEASE_KIND } from '@tinnox/player-supervisor/update/release';
import { encodeSignedFile, type Signer, type SigningKey } from './common.ts';
import { builtTree, newKey, specFor } from './release-tool.test-support.ts';
import { readReleaseBody } from './sign.ts';
import { buildKeySet, keySetBody, rootsFile, signKeySet, type KeySetInput } from './trust.ts';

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

describe('a key set that newly revokes a key', () => {
  type Status = 'active' | 'retired' | 'revoked';

  /** A spec whose keys have these statuses. */
  const specWith = (version: number, keys: readonly (readonly [Signer, Status])[]): string => {
    const spec = JSON.parse(
      specFor(
        keys.map(([key]) => key),
        { version },
      ),
    ) as { keys: object[] };
    return JSON.stringify({
      ...spec,
      keys: spec.keys.map((record, index) => ({ ...record, status: keys[index]?.[1] })),
    });
  };

  /**
   * The old key retired and the new one active in the set devices hold (version 1), as the order
   * of a revocation has it, and a release of sequence 7 that any key can sign.
   */
  async function rotated() {
    const { rootKeys, roots } = setUp();
    const [oldKey, freshKey] = [newKey(), newKey()];
    const signers = { rootKeys: rootKeys.slice(0, 2), roots };
    const held = buildKeySet({
      ...signers,
      spec: specWith(1, [
        [oldKey, 'retired'],
        [freshKey, 'active'],
      ]),
    }).bytes;
    const { body } = readReleaseBody(await readFile(join((await builtTree()).dir, RELEASE_FILE)));
    const file = (path: string, ...keys: SigningKey[]) => ({
      path,
      bytes: encodeSignedFile(RELEASE_KIND, body, keys),
    });
    const revoking: KeySetInput<SigningKey> = {
      ...signers,
      held,
      spec: specWith(2, [
        [oldKey, 'revoked'],
        [freshKey, 'active'],
      ]),
    };
    return { oldKey, freshKey, signers, held, file, revoking };
  }

  it('is refused without the releases the screens report, before any root signs', async () => {
    const { oldKey, revoking } = await rotated();
    const refusal = `key set version 2 revokes ${oldKey.keyId}: a device whose release no other key signed refuses it`;
    expect(() => buildKeySet(revoking)).toThrow(refusal);
    let asked = 0;
    const rootKeys: Signer[] = revoking.rootKeys.map((key) => ({
      ...key,
      sign: (message) => {
        asked += 1;
        return key.sign(message);
      },
    }));
    await expect(signKeySet({ ...revoking, rootKeys })).rejects.toThrow(refusal);
    expect(asked).toBe(0);
  });

  it('is refused with a release only the revoked key signed, also beside one that verifies', async () => {
    const { oldKey, freshKey, file, revoking } = await rotated();
    const stranded = file('r12.json', oldKey);
    for (const firstPublished of [[stranded], [file('r13.json', freshKey), stranded]]) {
      expect(() => buildKeySet({ ...revoking, firstPublished })).toThrow(
        'r12.json would not start under it (key_revoked)',
      );
    }
  });

  it('is refused with a release signed by a key the set itself brings in, which no device holds yet', async () => {
    const { oldKey, freshKey, signers, held, file } = await rotated();
    const brandNew = newKey();
    expect(() =>
      buildKeySet({
        ...signers,
        held,
        spec: specWith(2, [
          [oldKey, 'revoked'],
          [freshKey, 'active'],
          [brandNew, 'active'],
        ]),
        firstPublished: [file('r13.json', brandNew)],
      }),
    ).toThrow('r13.json would not start under it (signature)');
  });

  it('is refused with a release outside the range of the key that signed it, and with a file that is no release', async () => {
    const { oldKey, freshKey, signers, held, file } = await rotated();
    const spec = JSON.parse(
      specWith(2, [
        [oldKey, 'revoked'],
        [freshKey, 'active'],
      ]),
    ) as { keys: object[] };
    spec.keys[1] = { ...spec.keys[1], sequences: { from: 8, to: 1000 } };
    const narrowed = { ...signers, held, spec: JSON.stringify(spec) };
    expect(() => buildKeySet({ ...narrowed, firstPublished: [file('r7.json', freshKey)] })).toThrow(
      '(out_of_range)',
    );
    expect(() =>
      buildKeySet({ ...narrowed, firstPublished: [{ path: 'x.json', bytes: Buffer.from('x') }] }),
    ).toThrow('x.json is not a release file');
  });

  it('is signed with releases that start under a key the set keeps, one signed by both keys included', async () => {
    const { oldKey, freshKey, file, revoking } = await rotated();
    const { keySet, newlyRefused } = buildKeySet({
      ...revoking,
      firstPublished: [file('r13.json', freshKey), file('r12.json', oldKey, freshKey)],
    });
    expect(keySet.keys.get(oldKey.keyId)?.status).toBe('revoked');
    expect(newlyRefused).toEqual([{ keyId: oldKey.keyId, how: 'revoked' }]);
  });

  it('cannot tell a release signed again from one first published so: it judges the file, not the copy on a device', async () => {
    const { oldKey, freshKey, file, revoking } = await rotated();
    // One line 2, so one release and one directory name on the device. The device keeps the first.
    const onDevices = file('r12.json', oldKey);
    const signedAgain = file('r12.json', freshKey);
    expect(readReleaseBody(signedAgain.bytes).body).toEqual(readReleaseBody(onDevices.bytes).body);
    expect(() => buildKeySet({ ...revoking, firstPublished: [onDevices] })).toThrow('key_revoked');
    expect(buildKeySet({ ...revoking, firstPublished: [signedAgain] }).newlyRefused).toEqual([
      { keyId: oldKey.keyId, how: 'revoked' },
    ]);
  });

  it('is signed with no release when stranded devices are accepted', async () => {
    const { oldKey, revoking } = await rotated();
    expect(buildKeySet({ ...revoking, strandDevices: true }).newlyRefused).toEqual([
      { keyId: oldKey.keyId, how: 'revoked' },
    ]);
  });

  it('is signed with a release under a key retired in both sets, which devices still start', async () => {
    const { oldKey, freshKey, signers, file } = await rotated();
    const alsoRetired = newKey();
    const held = buildKeySet({
      ...signers,
      spec: specWith(1, [
        [oldKey, 'retired'],
        [alsoRetired, 'retired'],
        [freshKey, 'active'],
      ]),
    }).bytes;
    const revokingOne = {
      ...signers,
      held,
      spec: specWith(2, [
        [oldKey, 'revoked'],
        [alsoRetired, 'retired'],
        [freshKey, 'active'],
      ]),
    };
    expect(
      buildKeySet({
        ...revokingOne,
        firstPublished: [file('r12.json', alsoRetired), file('r13.json', freshKey)],
      }).newlyRefused,
    ).toEqual([{ keyId: oldKey.keyId, how: 'revoked' }]);
    expect(() =>
      buildKeySet({ ...revokingOne, firstPublished: [file('r11.json', oldKey)] }),
    ).toThrow('r11.json would not start under it (key_revoked)');
  });

  it.each(['active', 'retired'] as const)(
    'is what a set that leaves out a key held as %s counts as',
    async (status) => {
      const { oldKey, freshKey, signers, file } = await rotated();
      const held = buildKeySet({
        ...signers,
        spec: specWith(1, [
          [oldKey, status],
          [freshKey, 'active'],
        ]),
      }).bytes;
      const omitting = { ...signers, held, spec: specWith(2, [[freshKey, 'active']]) };
      expect(() => buildKeySet(omitting)).toThrow(
        `key set version 2 leaves out ${oldKey.keyId}: a device whose release no other key signed`,
      );
      expect(() =>
        buildKeySet({ ...omitting, firstPublished: [file('r12.json', oldKey)] }),
      ).toThrow('r12.json would not start under it (signature)');
      const leftOut = [{ keyId: oldKey.keyId, how: 'left out' }];
      expect(
        buildKeySet({ ...omitting, firstPublished: [file('r13.json', freshKey)] }).newlyRefused,
      ).toEqual(leftOut);
      expect(buildKeySet({ ...omitting, strandDevices: true }).newlyRefused).toEqual(leftOut);
    },
  );

  it('lists a key again as retired that the held set left out: the remedy for devices that hold its releases', async () => {
    const { oldKey, freshKey, signers, held } = await rotated();
    const second = buildKeySet({
      ...signers,
      held,
      spec: specWith(2, [[freshKey, 'active']]),
      strandDevices: true,
    }).bytes;
    const spec = specWith(3, [
      [oldKey, 'retired'],
      [freshKey, 'active'],
    ]);
    const { keySet, newlyRefused } = buildKeySet({ ...signers, held: second, spec });
    expect(keySet.keys.get(oldKey.keyId)?.status).toBe('retired');
    expect(newlyRefused).toEqual([]);
  });

  it('accepts --strand-devices for no other set: nothing newly revoked, a key revoked already, or the first set', async () => {
    const { oldKey, freshKey, signers, held, revoking } = await rotated();
    const refusal = 'revokes or leaves out no key that devices still start releases under';
    const same = specWith(2, [
      [oldKey, 'retired'],
      [freshKey, 'active'],
    ]);
    expect(() => buildKeySet({ ...signers, held, spec: same, strandDevices: true })).toThrow(
      refusal,
    );
    const revoked = buildKeySet({ ...revoking, strandDevices: true }).bytes;
    const third = specWith(3, [
      [oldKey, 'revoked'],
      [freshKey, 'active'],
    ]);
    expect(() =>
      buildKeySet({ ...signers, held: revoked, spec: third, strandDevices: true }),
    ).toThrow(refusal);
    const first = specWith(1, [[freshKey, 'active']]);
    expect(() => buildKeySet({ ...signers, spec: first, strandDevices: true })).toThrow(refusal);
  });

  it('asks nothing of a set that revokes nothing new, and a revoked key still cannot be dropped or come back', async () => {
    const { oldKey, freshKey, signers, held, revoking } = await rotated();
    const same = specWith(2, [
      [oldKey, 'retired'],
      [freshKey, 'active'],
    ]);
    expect(buildKeySet({ ...signers, held, spec: same }).newlyRefused).toEqual([]);

    const revoked = buildKeySet({ ...revoking, strandDevices: true }).bytes;
    const third = (keys: readonly (readonly [Signer, Status])[]) =>
      buildKeySet({ ...signers, held: revoked, spec: specWith(3, keys) });
    expect(
      third([
        [oldKey, 'revoked'],
        [freshKey, 'active'],
      ]).newlyRefused,
    ).toEqual([]);
    expect(() => third([[freshKey, 'active']])).toThrow('(revocation_dropped)');
    expect(() =>
      third([
        [oldKey, 'active'],
        [freshKey, 'active'],
      ]),
    ).toThrow('(key_unrevoked)');
  });
});
