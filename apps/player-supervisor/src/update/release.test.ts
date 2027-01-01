// The release format (release.ts), the key sets and roots (keyset.ts) and the whole-tree check
// (tree-check.ts): docs/linux-player-update-design.md, sections 3 and 10 "Unit". Every key is
// made as the test runs.
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdir, mkdtemp, open, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALIVE_SEQUENCE_MAX } from '@tinnox/player-state/alive-route';
import { RELEASE_SEQUENCE_MAX } from '@tinnox/player-state/update-route';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  acceptKeySet,
  chooseKeySet,
  KEYSET_FILE,
  KEYSET_VERSION_STEP,
  loadTrust,
  readRoots,
  ROOTS_FILE,
  rootsIncludeDevelopment,
  TRIAL_LIMITS,
  verifyKeySet,
  type KeySet,
} from './keyset.ts';
import {
  ENVELOPE_MAX_BYTES,
  KEYSET_KIND,
  LAUNCHER_PROTOCOL,
  MAX_LEVEL,
  MAX_SEQUENCE,
  nodeVersionAtLeast,
  READ_FLAGS,
  readBoundedFile,
  readManifest,
  readUnsignedRelease,
  RELEASE_BODY_MAX_BYTES,
  RELEASE_KIND,
  releaseDirectoryName,
  requirementsMet,
  verifyEd25519,
  verifyRelease,
  type ReleaseContext,
} from './release.ts';
import {
  encodeSignedFile,
  envelopeOf,
  keyRecord,
  keySetBody,
  makeKey,
  makeTrust,
  manifestHashOf,
  releaseManifest,
  rootsJson,
  signatureOf,
  signFile,
  signKeySet,
  signRelease,
  TEST_ENVIRONMENT,
  TEST_PRODUCT,
  writeReleaseTree,
  type KeySetInput,
  type TestKey,
  type Trust,
} from './release.test-support.ts';
import { checkFactoryTree, checkReleaseTree } from './tree-check.ts';

let trust: Trust;

beforeEach(() => {
  trust = makeTrust();
});

/** A key set signed by the first two roots, verified, to use in a release context. */
function keySetWith(input: KeySetInput, signers = trust.rootKeys.slice(0, 2)): KeySet {
  const result = verifyKeySet(signKeySet(keySetBody(input), signers), trust.roots, null);
  if (!result.ok) throw new Error(`key set refused: ${result.reason}`);
  return result.keySet;
}

const contextWith = (keySet: KeySet, purpose: 'install' | 'start'): ReleaseContext => ({
  keySet,
  purpose,
  product: TEST_PRODUCT,
  environment: TEST_ENVIRONMENT,
});

const reasonOf = (result: { ok: boolean; reason?: string }): string =>
  result.ok ? 'ok' : (result.reason ?? 'none');

describe('[B19.1] a signed release', () => {
  it('verifies for install and start, and returns the manifest and its hash', () => {
    const manifest = releaseManifest();
    const bytes = signRelease(manifest, [trust.releaseKey]);
    for (const purpose of ['install', 'start'] as const) {
      const result = verifyRelease(bytes, trust.context(purpose));
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.manifestHash).toBe(manifestHashOf(manifest));
      expect(result.keyId).toBe(trust.releaseKey.keyId);
      expect(result.manifest.sequence).toBe(12);
      expect(result.manifest.files.map((file) => file.path)).toContain('supervisor/main.js');
    }
  });

  it('is refused when one byte of the manifest changes', () => {
    const bytes = signRelease(releaseManifest(), [trust.releaseKey]);
    const at = bytes.indexOf('"version":"0.5.0"') + 12;
    bytes[at] = '6'.charCodeAt(0);
    expect(reasonOf(verifyRelease(bytes, trust.context('start')))).toBe('signature');
  });

  it('is refused when one byte of the signature changes', () => {
    const manifest = releaseManifest();
    const envelope = envelopeOf(RELEASE_KIND, manifest, [trust.releaseKey]);
    const [signature] = envelope['signatures'] as { keyId: string; sig: string }[];
    const sig = Buffer.from(signature!.sig, 'base64');
    sig[10] = sig[10]! ^ 0x01;
    signature!.sig = sig.toString('base64');
    const bytes = encodeSignedFile(envelope, manifest);
    expect(reasonOf(verifyRelease(bytes, trust.context('start')))).toBe('signature');
  });

  it('is refused when signed by a key the key set does not hold', () => {
    const bytes = signRelease(releaseManifest(), [makeKey()]);
    expect(reasonOf(verifyRelease(bytes, trust.context('start')))).toBe('signature');
  });

  it('is refused when signed as a key set: the prefixes keep the two apart', () => {
    const manifest = releaseManifest();
    const envelope = envelopeOf(RELEASE_KIND, manifest, []);
    envelope['signatures'] = [signatureOf(KEYSET_KIND, manifest, trust.releaseKey)];
    const bytes = encodeSignedFile(envelope, manifest);
    expect(reasonOf(verifyRelease(bytes, trust.context('start')))).toBe('signature');
  });

  it('skips unknown key identifiers and counts the one it knows', () => {
    const bytes = signRelease(releaseManifest(), [makeKey(), makeKey(), trust.releaseKey]);
    expect(reasonOf(verifyRelease(bytes, trust.context('install')))).toBe('ok');
  });

  it('reads nothing of line 2 before a signature passed', () => {
    // Line 2 that is not even JSON: unsigned, it is refused for its signature, not its content.
    expect(
      reasonOf(verifyRelease(signRelease('not json', [makeKey()]), trust.context('start'))),
    ).toBe('signature');
    expect(
      reasonOf(verifyRelease(signRelease('not json', [trust.releaseKey]), trust.context('start'))),
    ).toBe('manifest');
  });
});

describe('[B19.1] the key that signed a release', () => {
  const retiredRevoked = (status: 'retired' | 'revoked') => {
    const key = makeKey();
    const keySet = keySetWith({ version: 2, keys: [{ key, status }] });
    return { key, keySet };
  };

  it('installs nothing when retired, but still starts', () => {
    const { key, keySet } = retiredRevoked('retired');
    const bytes = signRelease(releaseManifest(), [key]);
    expect(reasonOf(verifyRelease(bytes, contextWith(keySet, 'install')))).toBe('key_retired');
    expect(reasonOf(verifyRelease(bytes, contextWith(keySet, 'start')))).toBe('ok');
  });

  it('never counts when revoked, to install or to start', () => {
    const { key, keySet } = retiredRevoked('revoked');
    const bytes = signRelease(releaseManifest(), [key]);
    expect(reasonOf(verifyRelease(bytes, contextWith(keySet, 'install')))).toBe('key_revoked');
    expect(reasonOf(verifyRelease(bytes, contextWith(keySet, 'start')))).toBe('key_revoked');
  });

  it('lets an active signature carry a release a revoked key also signed', () => {
    const revoked = makeKey();
    const active = makeKey();
    const keySet = keySetWith({
      version: 2,
      keys: [{ key: revoked, status: 'revoked' }, { key: active }],
    });
    const bytes = signRelease(releaseManifest(), [revoked, active]);
    const result = verifyRelease(bytes, contextWith(keySet, 'install'));
    expect(result.ok && result.keyId).toBe(active.keyId);
  });

  it.each([
    ['above its range', { from: 1, to: 11 }, {}, 'out_of_range'],
    ['below its range', { from: 13, to: 100 }, {}, 'out_of_range'],
    ['for another product', { products: ['player-device-other'] }, {}, 'key_product'],
    [
      'for another environment',
      { environments: ['https://api.other.test'] },
      {},
      'key_environment',
    ],
  ])('is refused when the sequence or product is outside the key: %s', (_, limits, __, reason) => {
    const key = makeKey();
    const keySet = keySetWith({ version: 2, keys: [{ key, ...limits }] });
    const bytes = signRelease(releaseManifest(), [key]);
    expect(reasonOf(verifyRelease(bytes, contextWith(keySet, 'start')))).toBe(reason);
  });

  it('is admitted by the second key when the first one may not sign that sequence', () => {
    const old = makeKey();
    const next = makeKey();
    const keySet = keySetWith({
      version: 2,
      keys: [
        { key: old, from: 1, to: 10 },
        { key: next, from: 11, to: 100 },
      ],
    });
    const result = verifyRelease(
      signRelease(releaseManifest(), [old, next]),
      contextWith(keySet, 'install'),
    );
    expect(result.ok && result.keyId).toBe(next.keyId);
  });

  it('refuses a release for another product or environment than the device', () => {
    const bytes = signRelease(releaseManifest(), [trust.releaseKey]);
    const context = trust.context('start');
    expect(reasonOf(verifyRelease(bytes, { ...context, product: 'player-device-other' }))).toBe(
      'wrong_product',
    );
    expect(reasonOf(verifyRelease(bytes, { ...context, environment: 'https://x.test' }))).toBe(
      'wrong_environment',
    );
  });

  it('never verifies with a key record of an algorithm the launcher does not know', () => {
    const foreign = makeKey();
    const keySet = keySetWith({
      version: 2,
      keys: [
        { key: trust.releaseKey },
        { ...keyRecord({ key: foreign }), algorithm: 'ecdsa-p256-sha256' },
      ],
    });
    expect(keySet.keys.get(foreign.keyId)?.publicKey).toBeNull();
    const bytes = signRelease(releaseManifest(), [foreign]);
    expect(reasonOf(verifyRelease(bytes, contextWith(keySet, 'start')))).toBe('signature');
  });
});

describe('the framing of a signed file', () => {
  const manifest = () => releaseManifest();
  const good = () => signRelease(manifest(), [trust.releaseKey]);
  const verdict = (bytes: Uint8Array) => reasonOf(verifyRelease(bytes, trust.context('start')));

  it('refuses a second line end, a CR, a BOM or anything after line 2', () => {
    const bytes = good();
    expect(verdict(Buffer.concat([bytes, Buffer.from('\n')]))).toBe('framing');
    expect(verdict(Buffer.concat([bytes, Buffer.from('x')]))).toBe('framing');
    expect(verdict(bytes.subarray(0, bytes.length - 1))).toBe('framing');
    expect(verdict(bytes.subarray(0, bytes.length - 5))).toBe('framing');
    expect(verdict(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), bytes]))).toBe('framing');
    // CRLF line ends.
    const crlf = Buffer.from(bytes.toString('utf8').replaceAll('\n', '\r\n'));
    expect(verdict(crlf)).toBe('framing');
    expect(verdict(Buffer.from('no line end at all'))).toBe('framing');
  });

  it('refuses a line end, a CR or a BOM inside line 2, even when signed', () => {
    const text = JSON.stringify(manifest());
    for (const body of [text.replace(',', ',\n'), text.replace(',', ',\r'), `\uFEFF${text}`]) {
      expect(verdict(signRelease(body, [trust.releaseKey]))).toBe('framing');
    }
  });

  it('refuses an envelope that breaks its schema', () => {
    const body = manifest();
    const envelope = envelopeOf(RELEASE_KIND, body, [trust.releaseKey]);
    const cases: Record<string, unknown>[] = [
      { ...envelope, extra: 1 },
      { ...envelope, format: KEYSET_KIND.envelopeFormat },
      { ...envelope, version: 2 },
      { ...envelope, bytes: '10' },
      { ...envelope, signatures: [{ keyId: 'zz', sig: 'AA==' }] },
      { ...envelope, signatures: [{ ...(envelope['signatures'] as object[])[0], alg: 'ed25519' }] },
      { ...envelope, signatures: 'none' },
    ];
    for (const changed of cases) expect(verdict(encodeSignedFile(changed, body))).toBe('envelope');
    // `bytes` that does not match line 2.
    expect(
      verdict(encodeSignedFile({ ...envelope, bytes: (envelope['bytes'] as number) - 1 }, body)),
    ).toBe('framing');
    // Base64 that is not canonical.
    const loose = JSON.stringify(envelope).replace(/"sig":"([^"]+)"/, '"sig":"$1\\n"');
    expect(verdict(encodeSignedFile(loose, body))).toBe('envelope');
  });

  it('takes at most four signatures, and no key identifier twice', () => {
    const body = manifest();
    const four = [makeKey(), makeKey(), makeKey(), trust.releaseKey];
    expect(verdict(signRelease(body, four))).toBe('ok');
    expect(verdict(signRelease(body, [makeKey(), ...four]))).toBe('too_many_signatures');
    expect(verdict(signRelease(body, [trust.releaseKey, trust.releaseKey]))).toBe(
      'duplicate_key_id',
    );
  });

  it('refuses an envelope above 4 KiB and a manifest above 256 KiB before reading them', () => {
    const body = manifest();
    const envelope = envelopeOf(RELEASE_KIND, body, [trust.releaseKey]);
    const padded = JSON.stringify(envelope).replace('{', `{${' '.repeat(ENVELOPE_MAX_BYTES)}`);
    expect(verdict(encodeSignedFile(padded, body))).toBe('too_large');

    const large = { ...body, padding: 'x'.repeat(RELEASE_BODY_MAX_BYTES) };
    expect(verdict(signRelease(large, [trust.releaseKey]))).toBe('too_large');
    // `bytes` that claims more than the limit, whatever follows.
    const claim = { ...envelope, bytes: RELEASE_BODY_MAX_BYTES + 1 };
    expect(verdict(encodeSignedFile(claim, body))).toBe('too_large');
    // A file far above the limit is refused by its length alone.
    expect(verdict(Buffer.alloc(RELEASE_BODY_MAX_BYTES + ENVELOPE_MAX_BYTES + 3, 0x20))).toBe(
      'too_large',
    );
  });
});

describe('the manifest of a release', () => {
  const verdictOf = (overrides: Record<string, unknown>) =>
    reasonOf(
      verifyRelease(
        signRelease(releaseManifest(undefined, overrides), [trust.releaseKey]),
        trust.context('install'),
      ),
    );

  it('refuses a critical field it does not know, and ignores an unknown field that is not', () => {
    expect(verdictOf({ critical: ['channel'] })).toBe('critical');
    expect(verdictOf({ critical: ['state.reads', 'requires'] })).toBe('ok');
    expect(verdictOf({ critical: [1] })).toBe('manifest');
    expect(verdictOf({ critical: 'channel' })).toBe('manifest');
    expect(verdictOf({ channel: 'beta' })).toBe('ok');
  });

  it('takes a list of image features at the top level only, and drops it (design 17.2)', () => {
    // The frozen reader of every image in the field: the field is the supervisor's to read
    // (image-features.ts), so a release that names its needs still starts everywhere.
    expect(verdictOf({ imageFeatures: ['fetcher-1'] })).toBe('ok');
    expect(verdictOf({ imageFeatures: [] })).toBe('ok');
    expect(verdictOf({ imageFeatures: 'not a list' })).toBe('ok');
    const plain = readManifest(releaseManifest());
    expect(plain.ok).toBe(true);
    expect(readManifest(releaseManifest(undefined, { imageFeatures: ['fetcher-1'] }))).toEqual(
      plain,
    );
    // Under `requires` or named in `critical`, every launcher would call the release damaged.
    expect(
      verdictOf({ requires: { node: '22.0', launcher: 1, imageFeatures: ['fetcher-1'] } }),
    ).not.toBe('ok');
    expect(verdictOf({ critical: ['imageFeatures'], imageFeatures: ['fetcher-1'] })).toBe(
      'critical',
    );
  });

  it.each([
    ['another formatVersion', { formatVersion: 2 }, 'format_version'],
    ['no formatVersion', { formatVersion: undefined }, 'format_version'],
    ['another format', { format: 'tinnox-player-keyset' }, 'manifest'],
    ['a minSequence above the sequence', { minSequence: 13 }, 'min_sequence'],
    ['a sequence that is not whole', { sequence: 12.5 }, 'manifest'],
    ['a version with a line end', { version: '1.0 ' }, 'manifest'],
    ['writes it cannot read', { state: { reads: [2], writes: 1 } }, 'state'],
    ['a level twice', { state: { reads: [1, 1], writes: 1 } }, 'state'],
    ['level 0', { state: { reads: [0], writes: 0 } }, 'state'],
    // The bounds every frozen reader shares (the selection and the marks take the same).
    [
      'a level above MAX_LEVEL',
      { state: { reads: [MAX_LEVEL + 1], writes: MAX_LEVEL + 1 } },
      'state',
    ],
    ['a sequence above MAX_SEQUENCE', { sequence: MAX_SEQUENCE + 1, minSequence: 1 }, 'manifest'],
    [
      'a requirement it does not know',
      { requires: { node: '22', launcher: 1, gpu: 1 } },
      'requires',
    ],
    ['a Node version it cannot read', { requires: { node: '>=22', launcher: 1 } }, 'requires'],
    ['a newer Node', { requires: { node: '999.1', launcher: 1 } }, 'requires_unmet'],
    [
      'a newer launcher',
      { requires: { node: '20', launcher: LAUNCHER_PROTOCOL + 1 } },
      'requires_unmet',
    ],
    ['a wrong total', { totalBytes: 1 }, 'total_bytes'],
  ])('refuses %s', (_, overrides, reason) => {
    expect(verdictOf(overrides)).toBe(reason);
  });

  const entry = (path: string, bytes = 1) => ({ path, bytes, sha256: 'a'.repeat(64) });
  const required = [entry('supervisor/main.js'), entry('supervisor/package.json')];
  const withFiles = (files: object[]) =>
    verdictOf({
      files,
      totalBytes: files.reduce((sum, file) => sum + (file as { bytes: number }).bytes, 0),
    });

  it('takes files under bundle/ and supervisor/ only, each segment by the bundle rule', () => {
    expect(withFiles([...required, entry('bundle/assets/app-1.2.js')])).toBe('ok');
    for (const path of [
      'etc/passwd',
      '/bundle/x',
      'bundle',
      'bundle/../supervisor/x',
      'bundle/./x',
      'bundle//x',
      'bundle/.hidden',
      'bundle/a\\b',
      'bundle/a:b',
      'bundle/x\n',
      'release.json',
      `bundle/${'a/'.repeat(16)}x`,
    ]) {
      expect(withFiles([...required, entry(path)]), path).toBe('files');
    }
  });

  it('refuses a duplicate, a path that is a file and a directory, and too many files', () => {
    expect(withFiles([...required, entry('bundle/a'), entry('bundle/a')])).toBe('files');
    expect(withFiles([...required, entry('bundle/A'), entry('bundle/a')])).toBe('files');
    expect(withFiles([...required, entry('bundle/a'), entry('bundle/a/b')])).toBe('files');
    const many = Array.from({ length: 199 }, (_, index) => entry(`bundle/f${index}`));
    expect(withFiles([...required, ...many])).toBe('files');
    expect(withFiles([...required, ...many.slice(1)])).toBe('ok');
    expect(withFiles([])).toBe('files');
  });

  it('refuses a release without the supervisor entry point', () => {
    expect(withFiles([entry('supervisor/package.json'), entry('bundle/index.html')])).toBe('files');
  });

  it('refuses an entry point or a package file named in other letter cases (CMS-301)', () => {
    // The launcher starts `supervisor/main.js` and Linux knows no other spelling of it.
    for (const [main, config] of [
      ['supervisor/Main.js', 'supervisor/package.json'],
      ['supervisor/main.JS', 'supervisor/package.json'],
      ['Supervisor/main.js', 'supervisor/package.json'],
      ['supervisor/main.js', 'supervisor/Package.json'],
    ] as const) {
      expect(withFiles([entry(main), entry(config)]), `${main} and ${config}`).toBe('files');
    }
  });

  it('refuses more than 64 MiB in all', () => {
    const big = 40 * 1024 * 1024;
    expect(withFiles([...required, entry('bundle/a', big), entry('bundle/b', big)])).toBe(
      'total_bytes',
    );
    expect(withFiles([...required, entry('bundle/a', 65 * 1024 * 1024)])).toBe('files');
  });
});

describe('the helpers of a release', () => {
  it('compares Node versions by number', () => {
    expect(nodeVersionAtLeast('22.18.0', '22.18')).toBe(true);
    expect(nodeVersionAtLeast('22.18.0', '22')).toBe(true);
    expect(nodeVersionAtLeast('22.9.0', '22.18')).toBe(false);
    expect(nodeVersionAtLeast('23.0.0', '22.18.5')).toBe(true);
    expect(nodeVersionAtLeast('22.18.0', '22.18.1')).toBe(false);
    expect(nodeVersionAtLeast('nonsense', '22')).toBe(false);
    expect(requirementsMet({ node: '1', launcher: 1 })).toBe(true);
    expect(requirementsMet({ node: '1', launcher: 1 }, '22.18.0', 0)).toBe(false);
  });

  it('a signature of any length but 64 bytes is no signature', () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const message = Buffer.from('the message');
    const signature = sign(null, message, privateKey);
    expect(verifyEd25519(publicKey, message, signature)).toBe(true);
    const wrong = [
      Buffer.alloc(0),
      signature.subarray(0, 63),
      Buffer.concat([signature, Buffer.of(0)]),
    ];
    for (const other of wrong) expect(verifyEd25519(publicKey, message, other)).toBe(false);
  });

  it('names a directory by sequence and the first 12 characters of the hash', () => {
    expect(releaseDirectoryName(12, 'abcdef0123456789')).toBe('12-abcdef012345');
  });
});

describe('roots.json', () => {
  it('reads three roots and a threshold, and says when one is a development root', () => {
    const keys = [makeKey(), makeKey(), makeKey()];
    const roots = readRoots(rootsJson(keys, 2));
    expect(roots.ok && roots.roots.threshold).toBe(2);
    expect(roots.ok && rootsIncludeDevelopment(roots.roots)).toBe(false);
    const development = readRoots(rootsJson(keys, 1, [keys[0]!]));
    expect(development.ok && rootsIncludeDevelopment(development.roots)).toBe(true);
  });

  it.each([
    ['a threshold above the roots', (keys: TestKey[]) => rootsJson(keys, 4)],
    ['a threshold of 0', (keys: TestKey[]) => rootsJson(keys, 0)],
    ['the same root twice', (keys: TestKey[]) => rootsJson([keys[0]!, keys[0]!], 1)],
    ['no roots', () => rootsJson([], 1)],
    [
      'an unknown field',
      (keys: TestKey[]) =>
        Buffer.from(JSON.stringify({ ...JSON.parse(rootsJson(keys, 2).toString()), extra: 1 })),
    ],
    [
      'another algorithm',
      (keys: TestKey[]) => Buffer.from(rootsJson(keys, 2).toString().replace('ed25519', 'rsa')),
    ],
    ['not JSON', () => Buffer.from('{')],
  ])('refuses %s', (_, make) => {
    expect(reasonOf(readRoots(make([makeKey(), makeKey(), makeKey()])))).toBe('roots');
  });
});

describe('a key set', () => {
  const body = (version = 2, extra: Partial<KeySetInput> = {}) =>
    keySetBody({ version, keys: [{ key: trust.releaseKey }], ...extra });
  const [a, b, c] = [0, 1, 2];
  const roots = (...indexes: number[]) => indexes.map((index) => trust.rootKeys[index]!);

  it('counts with the threshold of distinct roots, and not with fewer', () => {
    expect(reasonOf(verifyKeySet(signKeySet(body(), roots(a)), trust.roots, null))).toBe(
      'threshold',
    );
    expect(reasonOf(verifyKeySet(signKeySet(body(), roots(a, b)), trust.roots, null))).toBe('ok');
    expect(reasonOf(verifyKeySet(signKeySet(body(), roots(c, a, b)), trust.roots, null))).toBe(
      'ok',
    );
    // A root and a key it does not know.
    expect(
      reasonOf(
        verifyKeySet(signKeySet(body(), [trust.rootKeys[a]!, makeKey()]), trust.roots, null),
      ),
    ).toBe('threshold');
  });

  it('counts the same root once: a second signature by it is refused', () => {
    expect(reasonOf(verifyKeySet(signKeySet(body(), roots(a, a)), trust.roots, null))).toBe(
      'duplicate_key_id',
    );
  });

  it('does not count a root it revokes, or one the held set revoked', () => {
    const revokesB = body(2, { revokedRoots: roots(b) });
    expect(reasonOf(verifyKeySet(signKeySet(revokesB, roots(a, b)), trust.roots, null))).toBe(
      'threshold',
    );
    const held = verifyKeySet(signKeySet(revokesB, roots(a, c)), trust.roots, null);
    expect(held.ok).toBe(true);
    if (!held.ok) return;
    // B revoked by the held set: A and B are one root, whatever the new set says.
    const next = body(3, { revokedRoots: roots(b) });
    expect(reasonOf(verifyKeySet(signKeySet(next, roots(a, b)), trust.roots, held.keySet))).toBe(
      'threshold',
    );
    expect(reasonOf(verifyKeySet(signKeySet(next, roots(a, c)), trust.roots, held.keySet))).toBe(
      'ok',
    );
  });

  it('is a signed file of its own kind: a release signature does not make one', () => {
    const keySet = body();
    const envelope = envelopeOf(KEYSET_KIND, keySet, []);
    envelope['signatures'] = roots(a, b).map((root) => signatureOf(RELEASE_KIND, keySet, root));
    expect(reasonOf(verifyKeySet(encodeSignedFile(envelope, keySet), trust.roots, null))).toBe(
      'threshold',
    );
  });

  it('is refused above 64 KiB, with more than 16 keys, or with a critical field it does not know', () => {
    const large = body(2, { extra: { padding: 'x'.repeat(64 * 1024) } });
    expect(reasonOf(verifyKeySet(signKeySet(large, roots(a, b)), trust.roots, null))).toBe(
      'too_large',
    );
    const many = keySetBody({
      version: 2,
      keys: Array.from({ length: 17 }, () => ({ key: makeKey() })),
    });
    expect(reasonOf(verifyKeySet(signKeySet(many, roots(a, b)), trust.roots, null))).toBe('keyset');
    const critical = body(2, { extra: { critical: ['keys.notAfter'] } });
    expect(reasonOf(verifyKeySet(signKeySet(critical, roots(a, b)), trust.roots, null))).toBe(
      'critical',
    );
    const known = body(2, { extra: { critical: ['keys.sequences'] } });
    expect(reasonOf(verifyKeySet(signKeySet(known, roots(a, b)), trust.roots, null))).toBe('ok');
    const twice = keySetBody({
      version: 2,
      keys: [{ key: trust.releaseKey }, { key: trust.releaseKey }],
    });
    expect(reasonOf(verifyKeySet(signKeySet(twice, roots(a, b)), trust.roots, null))).toBe(
      'keyset',
    );
    const version = body(2, { extra: { formatVersion: 2 } });
    expect(reasonOf(verifyKeySet(signKeySet(version, roots(a, b)), trust.roots, null))).toBe(
      'format_version',
    );
  });

  it('steps at most 64 versions above the held set, and only up', () => {
    const accept = (version: number) =>
      reasonOf(acceptKeySet(signKeySet(body(version), roots(a, b)), trust.roots, trust.keySet));
    expect(accept(1 + KEYSET_VERSION_STEP)).toBe('ok');
    expect(accept(2 + KEYSET_VERSION_STEP)).toBe('version_step');
    expect(accept(1)).toBe('version_not_newer');
    expect(accept(2)).toBe('ok');
  });

  it('keeps every revocation and the floor of the held set', () => {
    const old = makeKey();
    const held = keySetWith({
      version: 2,
      minSequence: 5,
      revokedRoots: roots(c),
      keys: [{ key: trust.releaseKey }, { key: old, status: 'revoked' }],
    });
    const next = (input: Partial<KeySetInput>): string =>
      reasonOf(
        acceptKeySet(
          signKeySet(
            keySetBody({
              version: 3,
              minSequence: 5,
              revokedRoots: roots(c),
              keys: [{ key: trust.releaseKey }, { key: old, status: 'revoked' }],
              ...input,
            }),
            roots(a, b),
          ),
          trust.roots,
          held,
        ),
      );
    expect(next({})).toBe('ok');
    // A revoked key left out could come back active in the set after: it stays listed.
    expect(next({ keys: [{ key: trust.releaseKey }] })).toBe('revocation_dropped');
    expect(next({ revokedRoots: [] })).toBe('revocation_dropped');
    expect(next({ keys: [{ key: trust.releaseKey }, { key: old, status: 'active' }] })).toBe(
      'key_unrevoked',
    );
    expect(next({ minSequence: 4 })).toBe('min_sequence_lowered');
  });
});

describe('the trial limits a key set may raise', () => {
  const limitsOf = (limits: unknown, critical: string[] = []): string | KeySet['limits'] => {
    const result = verifyKeySet(
      signKeySet(
        keySetBody({ version: 2, keys: [{ key: trust.releaseKey }], extra: { limits, critical } }),
        trust.rootKeys.slice(0, 2),
      ),
      trust.roots,
      null,
    );
    return result.ok ? result.keySet.limits : result.reason;
  };

  it('are the design values when the set names none', () => {
    expect(limitsOf(undefined)).toEqual(TRIAL_LIMITS);
  });

  it('take a raise of up to five times the design value, and keep the others', () => {
    expect(limitsOf({ healthyWithinMs: 150_000, verdictLimitMs: 180_000 })).toEqual({
      ...TRIAL_LIMITS,
      healthyWithinMs: 150_000,
      verdictLimitMs: 180_000,
    });
    expect(limitsOf({ hangAfterMs: 300_000 })).toEqual({ ...TRIAL_LIMITS, hangAfterMs: 300_000 });
    // A field of a later launcher is ignored, unless named critical.
    expect(limitsOf({ hangAfterMs: 90_000, later: 1 })).toEqual({
      ...TRIAL_LIMITS,
      hangAfterMs: 90_000,
    });
    expect(limitsOf({ later: 1 }, ['limits.later'])).toBe('critical');
    expect(limitsOf({ hangAfterMs: 90_000 }, ['limits.hangAfterMs'])).toEqual({
      ...TRIAL_LIMITS,
      hangAfterMs: 90_000,
    });
  });

  it.each([
    ['below the design value', { healthyWithinMs: 99_999 }],
    ['above five times it', { hangAfterMs: 300_001 }],
    ['not whole', { verdictLimitMs: 130_000.5 }],
    ['a verdict limit too close to the healthy window', { healthyWithinMs: 110_000 }],
    ['not an object', [100_000]],
  ])('refuse the set: %s', (_, limits) => {
    expect(limitsOf(limits)).toBe('keyset');
  });
});

describe('the bounds shared by every frozen reader', () => {
  it('a key range or a key set floor past MAX_SEQUENCE refuses the set', () => {
    const refused = (input: Partial<KeySetInput>) =>
      reasonOf(
        verifyKeySet(
          signKeySet(
            keySetBody({ version: 2, keys: [{ key: trust.releaseKey }], ...input }),
            trust.rootKeys.slice(0, 2),
          ),
          trust.roots,
          null,
        ),
      );
    expect(refused({ keys: [{ key: trust.releaseKey, to: MAX_SEQUENCE }] })).toBe('ok');
    expect(refused({ keys: [{ key: trust.releaseKey, to: MAX_SEQUENCE + 1 }] })).toBe('keyset');
    expect(refused({ minSequence: MAX_SEQUENCE + 1 })).toBe('keyset');
  });

  it('a manifest at the bounds fits a directory name and the selection', () => {
    expect(releaseDirectoryName(MAX_SEQUENCE, 'a'.repeat(64))).toMatch(/^[0-9]{15}-a{12}$/);
  });

  it("is the highest sequence the page's routes take (@tinnox/player-state)", () => {
    // The package may not import the supervisor, so its two copies are held equal here.
    expect(ALIVE_SEQUENCE_MAX).toBe(MAX_SEQUENCE);
    expect(RELEASE_SEQUENCE_MAX).toBe(MAX_SEQUENCE);
  });

  it("a release file's path segment follows the bundle's rule (FILE_SEGMENT of bundle.ts)", async () => {
    // Copied, because bundle.ts imports more than node: (release.ts says so). A file the release
    // may hold must be one the supervisor serves, and no other.
    const rule = async (file: string) =>
      /const FILE_SEGMENT = (\/.+\/);/.exec(
        await readFile(new URL(file, import.meta.url), 'utf8'),
      )?.[1];
    const copy = await rule('./release.ts');
    expect(copy).toBeDefined();
    expect(copy).toBe(await rule('../bundle.ts'));
  });
});

describe('choosing the key set', () => {
  const signed = (version: number, extra: Partial<KeySetInput> = {}) =>
    signKeySet(
      keySetBody({ version, keys: [{ key: trust.releaseKey }], ...extra }),
      trust.rootKeys.slice(0, 2),
    );

  it('takes the higher version of the image and the data set', () => {
    const higher = chooseKeySet(trust.roots, trust.keySetBytes, signed(200));
    expect(higher.ok && [higher.source, higher.keySet.version]).toEqual(['data', 200]);
    const none = chooseKeySet(trust.roots, trust.keySetBytes, null);
    expect(none.ok && none.source).toBe('image');
  });

  it('keeps the image set when the data set is older, the same or does not count', () => {
    const image = signed(5);
    for (const [data, reason] of [
      [signed(4), 'version_not_newer'],
      [signed(5), 'version_not_newer'],
      [
        signKeySet(keySetBody({ version: 9, keys: [{ key: trust.releaseKey }] }), [
          trust.rootKeys[0]!,
        ]),
        'threshold',
      ],
      [Buffer.from('rubbish'), 'framing'],
    ] as const) {
      const chosen = chooseKeySet(trust.roots, image, data);
      expect(chosen.ok && [chosen.source, chosen.keySet.version, chosen.dataRefusal]).toEqual([
        'image',
        5,
        reason,
      ]);
    }
  });

  it('holds the data set to the image set revocations', () => {
    const image = signed(1, { revokedRoots: [trust.rootKeys[2]!] });
    const chosen = chooseKeySet(trust.roots, image, signed(2));
    expect(chosen.ok && [chosen.source, chosen.dataRefusal]).toEqual([
      'image',
      'revocation_dropped',
    ]);
  });

  it('falls back to the data set when the image set does not count, and fails with neither', () => {
    const broken = signKeySet(keySetBody({ version: 1, keys: [{ key: trust.releaseKey }] }), [
      trust.rootKeys[0]!,
    ]);
    const chosen = chooseKeySet(trust.roots, broken, signed(3));
    expect(chosen.ok && [chosen.source, chosen.imageRefusal]).toEqual(['data', 'threshold']);
    const neither = chooseKeySet(trust.roots, broken, null);
    expect(neither.ok ? 'ok' : neither.imageRefusal).toBe('threshold');
  });
});

describe('the files on the disk', () => {
  let parent: string;

  beforeEach(async () => {
    parent = await mkdtemp(join(tmpdir(), 'supervisor-release-'));
  });

  afterEach(async () => {
    await rm(parent, { recursive: true, force: true });
  });

  it('loads the trust from the image and the data directory', async () => {
    const trustDir = join(parent, 'trust');
    await mkdir(trustDir);
    await writeFile(join(trustDir, ROOTS_FILE), trust.rootsBytes);
    await writeFile(join(trustDir, KEYSET_FILE), trust.keySetBytes);
    const dataKeySetPath = join(parent, 'keyset.json');
    const fromImage = await loadTrust({ trustDir, dataKeySetPath });
    expect(fromImage.ok && [fromImage.source, fromImage.dataRefusal]).toEqual(['image', null]);

    const next = signKeySet(
      keySetBody({ version: 7, keys: [{ key: trust.releaseKey }] }),
      trust.rootKeys.slice(1),
    );
    await writeFile(dataKeySetPath, next);
    const fromData = await loadTrust({ trustDir, dataKeySetPath });
    expect(fromData.ok && [fromData.source, fromData.keySet.version]).toEqual(['data', 7]);

    await rm(dataKeySetPath);
    await symlink(join(trustDir, KEYSET_FILE), dataKeySetPath);
    const linked = await loadTrust({ trustDir, dataKeySetPath });
    expect(linked.ok && [linked.source, linked.dataRefusal]).toEqual(['image', 'not_regular']);

    await writeFile(join(trustDir, ROOTS_FILE), '{}');
    const noRoots = await loadTrust({ trustDir, dataKeySetPath });
    expect(noRoots.ok ? 'ok' : noRoots.reason).toBe('roots');
  });

  it('reads a bounded file, refusing a link, a directory and a file above the limit', async () => {
    const path = join(parent, 'file');
    await writeFile(path, 'twelve bytes');
    expect(await readBoundedFile(path, 12)).toEqual({
      ok: true,
      bytes: Buffer.from('twelve bytes'),
    });
    expect(reasonOf(await readBoundedFile(path, 11))).toBe('too_large');
    await symlink(path, join(parent, 'link'));
    expect(reasonOf(await readBoundedFile(join(parent, 'link'), 100))).toBe('not_regular');
    expect(reasonOf(await readBoundedFile(parent, 100))).toBe('not_regular');
    expect(reasonOf(await readBoundedFile(join(parent, 'absent'), 100))).toBe('missing');
  });
});

describe('[B19.1] the whole-tree check', () => {
  let parent: string;

  beforeEach(async () => {
    parent = await mkdtemp(join(tmpdir(), 'supervisor-tree-'));
  });

  afterEach(async () => {
    await rm(parent, { recursive: true, force: true });
  });

  const files = {
    'bundle/index.html': '<!doctype html>',
    'bundle/assets/app.js': 'console.log(1);',
    'supervisor/main.js': 'process.exit(0);',
    'supervisor/package.json': '{"type":"module"}',
  };
  const tree = () => writeReleaseTree(parent, { signers: [trust.releaseKey], files });
  const check = async (dir: string) => checkReleaseTree(dir, trust.context('start'));

  it('passes a whole tree, and returns its manifest', async () => {
    const { dir, manifestHash } = await tree();
    const result = await check(dir);
    expect(result.ok && [result.manifestHash, result.keyId]).toEqual([
      manifestHash,
      trust.releaseKey.keyId,
    ]);
  });

  it('refuses a directory whose name is not its own manifest', async () => {
    const { dir } = await writeReleaseTree(parent, {
      signers: [trust.releaseKey],
      files,
      name: '12-000000000000',
    });
    expect(reasonOf(await check(dir))).toBe('name_mismatch');
    // A staging tree has a name of its own.
    expect(
      reasonOf(await checkReleaseTree(dir, { ...trust.context('install'), checkName: false })),
    ).toBe('ok');
  });

  it('refuses a link in place of a file, of a directory or of release.json', async () => {
    const { dir } = await tree();
    const target = join(parent, 'elsewhere.js');
    await writeFile(target, 'console.log(1);');
    await rm(join(dir, 'bundle/assets/app.js'));
    await symlink(target, join(dir, 'bundle/assets/app.js'));
    expect(await check(dir)).toEqual({ ok: false, reason: 'not_regular', signed: true });

    const second = await writeReleaseTree(join(parent, 'b'), {
      signers: [trust.releaseKey],
      files,
    });
    await rm(join(second.dir, 'bundle/assets'), { recursive: true });
    await mkdir(join(parent, 'assets'));
    await symlink(join(parent, 'assets'), join(second.dir, 'bundle/assets'));
    expect(reasonOf(await check(second.dir))).toBe('not_regular');

    const third = await writeReleaseTree(join(parent, 'c'), { signers: [trust.releaseKey], files });
    await writeFile(join(parent, 'release.json'), third.releaseFile);
    await rm(join(third.dir, 'release.json'));
    await symlink(join(parent, 'release.json'), join(third.dir, 'release.json'));
    expect(reasonOf(await check(third.dir))).toBe('not_regular');
  });

  it('refuses a link in place of the release directory', async () => {
    const { dir, manifestHash } = await tree();
    const link = join(parent, 'linked', releaseDirectoryName(12, manifestHash));
    await mkdir(join(parent, 'linked'));
    await symlink(dir, link);
    expect(reasonOf(await check(link))).toBe('not_directory');
  });

  it('refuses a pipe', async () => {
    const { dir } = await tree();
    execFileSync('mkfifo', [join(dir, 'bundle', 'pipe')]);
    expect(reasonOf(await check(dir))).toBe('not_regular');
  });

  it('refuses a listed file replaced by a pipe, at the walk (lstat)', async () => {
    const { dir } = await tree();
    await rm(join(dir, 'bundle/index.html'));
    execFileSync('mkfifo', [join(dir, 'bundle/index.html')]);
    expect(reasonOf(await check(dir))).toBe('not_regular');
  });

  it('opens with flags that never block on a pipe put in place after the lstat', async () => {
    // The race the walk's lstat cannot see: the open itself must not wait for a writer.
    const fifo = join(parent, 'pipe');
    execFileSync('mkfifo', [fifo]);
    const handle = await open(fifo, READ_FLAGS);
    try {
      expect((await handle.stat()).isFile()).toBe(false);
    } finally {
      await handle.close();
    }
  });

  it('refuses an unlisted file or directory, an empty one included', async () => {
    const first = await tree();
    await writeFile(join(first.dir, 'supervisor/extra.js'), '');
    expect(reasonOf(await check(first.dir))).toBe('unlisted');

    const second = await writeReleaseTree(join(parent, 'b'), {
      signers: [trust.releaseKey],
      files,
    });
    await mkdir(join(second.dir, 'node_modules'));
    expect(reasonOf(await check(second.dir))).toBe('unlisted');

    const third = await writeReleaseTree(join(parent, 'c'), { signers: [trust.releaseKey], files });
    await writeFile(join(third.dir, '.hidden'), '');
    expect(reasonOf(await check(third.dir))).toBe('unlisted');
  });

  it('refuses a file of another size or another hash, and a missing one, naming its index', async () => {
    const paths = Object.keys(files);
    const index = paths.indexOf('bundle/assets/app.js');
    const first = await tree();
    await writeFile(join(first.dir, 'bundle/assets/app.js'), 'console.log(1);;');
    expect(await check(first.dir)).toEqual({
      ok: false,
      reason: 'size_mismatch',
      file: index,
      signed: true,
    });

    const second = await writeReleaseTree(join(parent, 'b'), {
      signers: [trust.releaseKey],
      files,
    });
    await writeFile(join(second.dir, 'bundle/assets/app.js'), 'console.log(2);');
    expect(await check(second.dir)).toEqual({
      ok: false,
      reason: 'hash_mismatch',
      file: index,
      signed: true,
    });

    const third = await writeReleaseTree(join(parent, 'c'), { signers: [trust.releaseKey], files });
    await rm(join(third.dir, 'bundle/assets/app.js'));
    expect(await check(third.dir)).toEqual({
      ok: false,
      reason: 'missing',
      file: index,
      signed: true,
    });
  });

  it('never puts a name from the disk in its result', async () => {
    const { dir } = await tree();
    const name = 'evil\n{"event":"forged"}';
    await writeFile(join(dir, 'bundle', name), '');
    const result = await check(dir);
    expect(result).toEqual({ ok: false, reason: 'unlisted', signed: true });
    expect(JSON.stringify(result)).not.toContain('forged');
  });

  it('refuses a release whose signature fails, before reading the tree', async () => {
    const { dir } = await writeReleaseTree(parent, { signers: [makeKey()], files });
    // Nothing verified: the key set held may be the trouble, not the release (`signed` false).
    expect(await check(dir)).toEqual({ ok: false, reason: 'signature', signed: false });
    expect(await check(join(parent, 'absent'))).toEqual({
      ok: false,
      reason: 'missing',
      signed: false,
    });
  });

  it('says a failure came after a verified signature only when it did', async () => {
    const { dir } = await tree();
    const other = { ...trust.context('start'), environment: 'https://elsewhere.test' };
    expect(await checkReleaseTree(dir, other)).toEqual({
      ok: false,
      reason: 'wrong_environment',
      signed: true,
    });
    await rm(join(dir, 'release.json'));
    expect(await check(dir)).toEqual({ ok: false, reason: 'missing', signed: false });
  });

  it('checks the factory release for damage only: unsigned, any name, any environment', async () => {
    const manifest = releaseManifest(files, { environment: 'https://elsewhere.test' });
    const unsigned = encodeSignedFile(envelopeOf(RELEASE_KIND, manifest, []), manifest);
    expect(readUnsignedRelease(unsigned).ok).toBe(true);
    const { dir } = await writeReleaseTree(parent, {
      signers: [],
      files,
      manifest,
      name: 'factory',
      releaseFile: unsigned,
    });
    const result = await checkFactoryTree(dir);
    expect(result.ok && [result.manifestHash, result.keyId]).toEqual([
      manifestHashOf(manifest),
      null,
    ]);

    await writeFile(join(dir, 'supervisor/main.js'), 'process.exit(1);');
    expect(reasonOf(await checkFactoryTree(dir))).toBe('hash_mismatch');
    await writeFile(join(dir, 'release.json'), Buffer.concat([unsigned, Buffer.from('\n')]));
    expect(reasonOf(await checkFactoryTree(dir))).toBe('framing');
  });

  it('checks a key set signed file as a signed file of its own kind', () => {
    // A release file presented where a key set is expected never counts.
    const release = signFile(RELEASE_KIND, releaseManifest(), trust.rootKeys.slice(0, 2));
    expect(reasonOf(verifyKeySet(release, trust.roots, null))).toBe('envelope');
  });
});
