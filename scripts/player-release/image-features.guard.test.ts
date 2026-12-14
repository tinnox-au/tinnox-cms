// [CMS-82] Brick guards on the release tool and the image features a release needs
// (docs/linux-player-update-design.md, sections 17.2 and 17.8), across its commands at once.
//
// A manifest is signed once and read by every launcher in the field, whose reader is frozen. So:
//   - whatever known names a release is built to need, the manifest holds them in the one place
//     the frozen reader drops (the top level, never under `requires`, never named in
//     `critical`), and the signed tree passes the launcher's own whole-tree check with the
//     manifest it reads for the release without them;
//   - a manifest written past the builder with the need in either other place, with a name
//     nobody knows, or with a name twice, is refused by `sign` and by `publish`, and `build`
//     writes no tree for such a list: a typo would make every display skip the release;
//   - the field is part of what the release key in AWS KMS signs, so it counts towards the 4096
//     bytes of a signed message (25 of prefix and 4071 of manifest): held at `build`, and held
//     again by the signer for a manifest that grew after it.
import { generateKeyPairSync, sign as signWith } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readRoots, verifyKeySet } from '@tinnox/player-supervisor/update/keyset';
import {
  readUnsignedRelease,
  RELEASE_KIND,
  signedMessage,
  type ReleaseContext,
} from '@tinnox/player-supervisor/update/release';
import { checkReleaseTree } from '@tinnox/player-supervisor/update/tree-check';
import { assembleRelease, IMAGE_PRODUCT } from './build.ts';
import { encodeSignedFile, type SigningKey } from './common.ts';
import { KNOWN_IMAGE_FEATURES, sortedFeatures } from './features.ts';
import { KMS_MESSAGE_MAX_BYTES, kmsSigner, type AwsRunner } from './kms.ts';
import { publishRelease } from './publish.ts';
import {
  buildInputs,
  builtTree,
  FILE_BASE,
  IMAGE_NODE_VERSION,
  newKey,
  ORIGIN,
  PLAYER_FILES,
  rewriteManifest,
  temporaryDir,
  trustFor,
  type TestTrust,
} from './release-tool.test-support.ts';
import { signRelease } from './sign.ts';

/** Every name a release may need: the known names but those only an image lists (CMS-18). */
const KNOWN = KNOWN_IMAGE_FEATURES.filter(({ imageOnly }) => !imageOnly).map(({ name }) => name);
/** The manifest bytes KMS leaves room for: its 4096, less the prefix every signature covers. */
const MANIFEST_MAX_BYTES = 4071;

const exists = (path: string) =>
  readdir(path).then(
    () => true,
    () => false,
  );
const line2Of = async (dir: string) =>
  (await readFile(join(dir, 'release.json'), 'utf8')).split('\n')[1] ?? '';

/** What a launcher with this trust checks a release it starts against. */
function startContext(trust: TestTrust): ReleaseContext {
  const roots = readRoots(trust.roots);
  if (!roots.ok) throw new Error('roots');
  const keySet = verifyKeySet(trust.keySet, roots.roots, null);
  if (!keySet.ok) throw new Error(keySet.reason);
  return {
    keySet: keySet.keySet,
    purpose: 'start',
    product: IMAGE_PRODUCT,
    environment: ORIGIN,
    nodeVersion: IMAGE_NODE_VERSION,
  };
}

/** A built tree whose manifest was then written by hand, signed by `key` past the tool. */
async function signedByHand(from: string, to: string, key: SigningKey): Promise<string> {
  const built = await builtTree(['fetcher-1']);
  const body = await rewriteManifest(built.dir, from, to);
  await writeFile(join(built.dir, 'release.json'), encodeSignedFile(RELEASE_KIND, body, [key]));
  return built.dir;
}

describe('[CMS-82] every release the tool builds is one every launcher starts', () => {
  /** Every set of known names, each given in the reverse of the order the manifest holds. */
  const subsets = Array.from({ length: 2 ** KNOWN.length }, (_, bits) =>
    KNOWN.filter((_name, index) => (bits & (1 << index)) !== 0).reverse(),
  );

  it.each(subsets.map((names) => [names.length === 0 ? 'nothing' : names.join(', '), names]))(
    'a release that needs %s',
    async (_names, needs) => {
      const key = newKey();
      const trust = trustFor([key]);
      const [plain, built] = [await builtTree(), await builtTree(needs)];
      const sorted = sortedFeatures(needs);
      expect(built.imageFeatures).toEqual(sorted);

      // Line 2: the need is a top-level field or nowhere.
      const body = await line2Of(built.dir);
      const manifest = JSON.parse(body) as Record<string, unknown>;
      expect(manifest['critical']).toEqual([]);
      expect(Object.keys(manifest['requires'] as object)).toEqual(['node', 'launcher']);
      expect(body.split('imageFeatures')).toHaveLength(needs.length === 0 ? 1 : 2);
      expect(manifest['imageFeatures']).toEqual(needs.length === 0 ? undefined : sorted);
      expect(Buffer.byteLength(body)).toBeLessThanOrEqual(MANIFEST_MAX_BYTES);

      // Signed, the launcher's whole-tree check passes it, with the manifest of the plain one.
      // `sign` reads the needs back with the reader a supervisor decides a skip with
      // (readReleaseNeeds), and refuses a manifest in which it finds other names.
      const signed = await signRelease({ dir: built.dir, keys: [key], trust });
      expect(signed.imageFeatures).toEqual(sorted);
      await signRelease({ dir: plain.dir, keys: [key], trust });
      const context = { ...startContext(trust), checkName: false };
      const [started, startedPlain] = [
        await checkReleaseTree(built.dir, context),
        await checkReleaseTree(plain.dir, context),
      ];
      if (!started.ok || !startedPlain.ok) throw new Error('the launcher refuses a built release');
      expect(started.manifest).toEqual(startedPlain.manifest);
      expect(started.manifestHash).toBe(built.manifestHash);
    },
  );
});

describe('[CMS-82] a manifest no launcher or no display would take is not signed and not published', () => {
  const NEEDS = '"imageFeatures":["fetcher-1"]';
  /** A manifest the builder never writes: what replaces what in line 2, and the refusal. */
  const WRITTEN_BY_HAND: readonly (readonly [string, string, string, string])[] = [
    [
      'the need under `requires`',
      `"launcher":1},${NEEDS}`,
      `"launcher":1,${NEEDS}}`,
      'the manifest breaks the format (requires)',
    ],
    [
      'the need under `requires` and at the top level too',
      '"launcher":1}',
      `"launcher":1,${NEEDS}}`,
      'the manifest breaks the format (requires)',
    ],
    [
      'the field named in `critical`',
      '"critical":[]',
      '"critical":["imageFeatures"]',
      'the manifest breaks the format (critical)',
    ],
    [
      'a name nobody knows',
      NEEDS,
      '"imageFeatures":["fetcher-2"]',
      '"fetcher-2" is not a known image feature',
    ],
    [
      'a name one letter from a known one',
      NEEDS,
      '"imageFeatures":["fetchers-1"]',
      '"fetchers-1" is not a known image feature',
    ],
    [
      'a name twice',
      NEEDS,
      '"imageFeatures":["fetcher-1","fetcher-1"]',
      'the image feature "fetcher-1" is named twice',
    ],
    [
      'the field twice',
      NEEDS,
      `${NEEDS},"imageFeatures":["display-mode-1"]`,
      'the manifest holds the key "imageFeatures" twice in one object',
    ],
  ];

  it.each(WRITTEN_BY_HAND)(
    '%s: `sign` refuses it and asks no key',
    async (_what, from, to, refusal) => {
      const built = await builtTree(['fetcher-1']);
      await rewriteManifest(built.dir, from, to);
      const before = await readFile(join(built.dir, 'release.json'));
      const key = newKey();
      let asked = 0;
      const counting = {
        ...key,
        sign: (message: Buffer) => {
          asked += 1;
          return key.sign(message);
        },
      };
      await expect(signRelease({ dir: built.dir, keys: [counting] })).rejects.toThrow(refusal);
      // The factory form, which the image build signs with no key, is refused the same way.
      await expect(signRelease({ dir: built.dir, keys: [] })).rejects.toThrow(refusal);
      expect(asked).toBe(0);
      expect(await readFile(join(built.dir, 'release.json'))).toEqual(before);
    },
  );

  it.each(WRITTEN_BY_HAND)(
    '%s, signed past the tool: `publish` refuses it and lays nothing out',
    async (_what, from, to, refusal) => {
      const dir = await signedByHand(from, to, newKey());
      const base = await temporaryDir();
      await expect(publishRelease(dir, base)).rejects.toThrow(refusal);
      expect(await readdir(base)).toEqual([]);
    },
  );

  it.each([
    ['a name nobody knows', ['fetcher-2'], '"fetcher-2" is not a known image feature'],
    [
      'a known name twice',
      ['fetcher-1', 'fetcher-1'],
      'the image feature "fetcher-1" is named twice',
    ],
    [
      'a name twice among others',
      ['display-mode-1', 'fetcher-1', 'display-mode-1'],
      'the image feature "display-mode-1" is named twice',
    ],
    ['a name that is not one', ['fetcher'], '"fetcher" is not an image feature name'],
    [
      'a reserved name, which no image has',
      ['display-mode-1'],
      '"display-mode-1" is a reserved image feature: no image has it yet, so every device would skip this release',
    ],
    [
      'a reserved name beside one an image has',
      ['fetcher-1', 'chromium-unthrottled-1'],
      '"chromium-unthrottled-1" is a reserved image feature',
    ],
    [
      'more names than a release holds',
      Array.from({ length: 17 }, () => 'fetcher-1'),
      '17 image features are named; a release names at most 16',
    ],
  ])('%s: `build` refuses the list and writes no tree', async (_what, imageFeatures, refusal) => {
    const inputs = await buildInputs();
    await expect(
      assembleRelease({
        ...inputs,
        environment: ORIGIN,
        fileBase: FILE_BASE,
        sequence: 7,
        version: '0.5.0',
        minSequence: 3,
        imageFeatures,
      }),
    ).rejects.toThrow(refusal);
    expect(await exists(inputs.outDir)).toBe(false);
  });
});

describe('[CMS-82] the image features count towards what the release key in AWS KMS signs', () => {
  const KEY_ARN =
    'arn:aws:kms:ap-southeast-2:123456789012:key/1234abcd-12ab-34cd-56ef-1234567890ab';

  /** A stand-in for the AWS CLI that answers as KMS does for one Ed25519 key. */
  function fakeKms(): { aws: AwsRunner; signed: number[] } {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const signed: number[] = [];
    const aws: AwsRunner = (args) => {
      if (args[1] === 'get-public-key') {
        return Promise.resolve(
          JSON.stringify({
            KeyId: KEY_ARN,
            PublicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
            KeySpec: 'ECC_NIST_EDWARDS25519',
            KeyUsage: 'SIGN_VERIFY',
            SigningAlgorithms: ['ED25519_SHA_512', 'ED25519_PH_SHA_512'],
          }),
        );
      }
      if (args[1] === 'sign') {
        const message = Buffer.from(args[args.indexOf('--message') + 1] ?? '', 'base64');
        signed.push(message.length);
        return Promise.resolve(
          JSON.stringify({
            KeyId: KEY_ARN,
            Signature: signWith(null, message, privateKey).toString('base64'),
            SigningAlgorithm: 'ED25519_SHA_512',
          }),
        );
      }
      return Promise.reject(new Error(`unexpected aws ${args.join(' ')}`));
    };
    return { aws, signed };
  }

  const assets = (count: number) =>
    Object.fromEntries(
      Array.from({ length: count }, (_, index) => [
        `assets/chunk-${String(index).padStart(3, '0')}.js`,
        `export const n = ${index};\n`,
      ]),
    );
  const input = async (count: number, version: string, issuedAt: string) => ({
    ...(await buildInputs({ ...PLAYER_FILES, ...assets(count) })),
    environment: ORIGIN,
    fileBase: FILE_BASE,
    sequence: 1,
    version,
    issuedAt,
    minSequence: 0,
    // Every known name is counted, and two of them are reserved.
    allowReservedFeatures: true,
  });
  const messageOf = async (dir: string) =>
    signedMessage(RELEASE_KIND, Buffer.from(await line2Of(dir))).length;

  /** The bytes a release of `count` more files, with `needs`, leaves of the signed message. */
  const roomWith = async (count: number, needs: readonly string[]) => {
    const built = await assembleRelease({
      ...(await input(count, '1', '1')),
      imageFeatures: needs,
    });
    return KMS_MESSAGE_MAX_BYTES - (await messageOf(built.dir));
  };

  /**
   * The inputs of a release whose signed message, with `needs` in its manifest, is exactly the
   * bound: as many files as leave little room, then the version and the time made longer (each
   * holds 64 characters, so 126 more between them).
   *
   * The number of files is reckoned, not searched for: two small releases show what one file
   * adds to the manifest, and one release of the reckoned size says what room is truly left.
   * Searching a file at a time built eight or nine whole trees of 22 to 30 files for each test
   * here. A manifest that does not grow evenly is still met: too much room adds files one at a
   * time, and one that is over the bound is refused by the builder, with its message. The answer
   * is kept for the tests after it: it is three numbers, and no tree.
   *
   * The 30 seconds of the three tests that build releases, in place of the default 5: each still
   * builds up to six whole release trees of some thirty files, every file written, copied, listed
   * and checked, and release.json synced to the disk (writeNewFile). The time is the disk's, not
   * the processor's. Alone, or with every core kept busy, such a test takes about 0.2 seconds;
   * beside the full suite, whose files write and sync to the same disk, the same test was
   * measured at 3.9 seconds, and before the count was reckoned it ran past 5.
   */
  const bounds = new Map<string, Promise<{ count: number; version: string; issuedAt: string }>>();
  function atTheBound(needs: readonly string[]) {
    const key = needs.join(',');
    const known = bounds.get(key);
    if (known !== undefined) return known;
    const found = (async () => {
      const first = await roomWith(1, needs);
      const perFile = first - (await roomWith(2, needs));
      let count = 1 + Math.max(0, Math.ceil((first - 126) / perFile));
      let room = await roomWith(count, needs);
      while (room > 126) {
        count += 1;
        room = await roomWith(count, needs);
      }
      const version = `1${'0'.repeat(Math.min(room, 63))}`;
      const issuedAt = `1${'0'.repeat(room - Math.min(room, 63))}`;
      return { count, version, issuedAt };
    })();
    bounds.set(key, found);
    return found;
  }

  it('the bound is 4071 bytes of manifest: 4096, less the 25 of the prefix every signature covers', () => {
    expect(KMS_MESSAGE_MAX_BYTES).toBe(4096);
    expect(signedMessage(RELEASE_KIND, Buffer.alloc(0))).toHaveLength(
      KMS_MESSAGE_MAX_BYTES - MANIFEST_MAX_BYTES,
    );
  });

  it('a manifest that fills the bound with every known feature in it is built and signed by the key in KMS; one byte more is not built', async () => {
    const { count, version, issuedAt } = await atTheBound(KNOWN);
    const full = await assembleRelease({
      ...(await input(count, version, issuedAt)),
      imageFeatures: KNOWN,
    });
    expect(Buffer.byteLength(await line2Of(full.dir))).toBe(MANIFEST_MAX_BYTES);
    expect(full.imageFeatures).toEqual(KNOWN);
    const kms = fakeKms();
    const signed = await signRelease({
      dir: full.dir,
      keys: [await kmsSigner(KEY_ARN, kms.aws)],
    });
    expect(signed.imageFeatures).toEqual(KNOWN);
    expect(kms.signed).toEqual([KMS_MESSAGE_MAX_BYTES]);
    expect(readUnsignedRelease(await readFile(join(full.dir, 'release.json')))).toMatchObject({
      ok: true,
      manifestHash: full.manifestHash,
    });

    // One byte more, in whichever of the two still has room for it (each holds 64 characters).
    const longer =
      version.length < 64
        ? await input(count, `${version}0`, issuedAt)
        : await input(count, version, `${issuedAt}0`);
    const over = { ...longer, imageFeatures: KNOWN };
    await expect(assembleRelease(over)).rejects.toThrow(
      `the manifest makes a signed message of ${KMS_MESSAGE_MAX_BYTES + 1} bytes; the release key in AWS KMS signs at most ${KMS_MESSAGE_MAX_BYTES} (${count + 6} files and ${KNOWN.length} image features: fewer, or shorter paths)`,
    );
    expect(await exists(over.outDir)).toBe(false);
  }, 30_000);

  it('the same files that fit with no feature do not fit with one: the field is counted, not added after the check', async () => {
    const { count, version, issuedAt } = await atTheBound([]);
    const plain = await assembleRelease(await input(count, version, issuedAt));
    expect(Buffer.byteLength(await line2Of(plain.dir))).toBe(MANIFEST_MAX_BYTES);
    for (const needs of [['fetcher-1'], KNOWN]) {
      const over = { ...(await input(count, version, issuedAt)), imageFeatures: needs };
      await expect(assembleRelease(over)).rejects.toThrow(
        /the release key in AWS KMS signs at most 4096/,
      );
      expect(await exists(over.outDir)).toBe(false);
    }
  }, 30_000);

  it('a need written into a full manifest after the build is not signed: the key in KMS is not asked', async () => {
    const { count, version, issuedAt } = await atTheBound([]);
    const plain = await assembleRelease(await input(count, version, issuedAt));
    // A known name, where the builder writes it: every other check of `sign` passes it.
    await rewriteManifest(
      plain.dir,
      ',"totalBytes":',
      ',"imageFeatures":["fetcher-1"],"totalBytes":',
    );
    const before = await readFile(join(plain.dir, 'release.json'));
    const kms = fakeKms();
    await expect(
      signRelease({ dir: plain.dir, keys: [await kmsSigner(KEY_ARN, kms.aws)] }),
    ).rejects.toThrow(
      `the signed message is ${KMS_MESSAGE_MAX_BYTES + 30} bytes; KMS signs at most ${KMS_MESSAGE_MAX_BYTES}`,
    );
    expect(kms.signed).toEqual([]);
    expect(await readFile(join(plain.dir, 'release.json'))).toEqual(before);
  }, 30_000);
});
