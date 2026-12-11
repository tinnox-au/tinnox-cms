import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { readReleaseNeeds } from '@tinnox/player-supervisor/update/image-features';
import { readRoots, verifyKeySet } from '@tinnox/player-supervisor/update/keyset';
import {
  readUnsignedRelease,
  RELEASE_KIND,
  verifyRelease,
  type ReleaseContext,
} from '@tinnox/player-supervisor/update/release';
import { checkReleaseTree } from '@tinnox/player-supervisor/update/tree-check';
import { IMAGE_PRODUCT } from './build.ts';
import { encodeSignedFile } from './common.ts';
import {
  builtTree,
  IMAGE_NODE_VERSION,
  newKey,
  ORIGIN,
  rewriteManifest,
  trustFor,
  type TestTrust,
} from './release-tool.test-support.ts';
import { signRelease } from './sign.ts';

/** What a device with this trust checks an install against. */
function contextOf(trust: TestTrust): ReleaseContext {
  const roots = readRoots(trust.roots);
  if (!roots.ok) throw new Error('roots');
  const keySet = verifyKeySet(trust.keySet, roots.roots, null);
  if (!keySet.ok) throw new Error(keySet.reason);
  return {
    keySet: keySet.keySet,
    purpose: 'install',
    product: IMAGE_PRODUCT,
    environment: ORIGIN,
    nodeVersion: IMAGE_NODE_VERSION,
  };
}

const releaseFileOf = (dir: string) => readFile(join(dir, 'release.json'));

describe('signRelease', () => {
  it("signs a built tree, and the device's verifyRelease and tree check pass it", async () => {
    const key = newKey();
    const trust = trustFor([key]);
    const built = await builtTree();
    const signed = await signRelease({ dir: built.dir, keys: [key], trust });
    expect(signed.manifestHash).toBe(built.manifestHash);
    expect(signed.directoryName).toBe(`7-${built.manifestHash.slice(0, 12)}`);
    expect(signed.keyIds).toEqual([key.keyId]);

    const verified = verifyRelease(await releaseFileOf(built.dir), contextOf(trust));
    if (!verified.ok) throw new Error(verified.reason);
    expect(verified).toMatchObject({ keyId: key.keyId, manifestHash: built.manifestHash });
    const tree = await checkReleaseTree(built.dir, { ...contextOf(trust), checkName: false });
    expect(tree.ok).toBe(true);
  });

  it('fails a changed byte in the manifest or in a signature', async () => {
    const key = newKey();
    const trust = trustFor([key]);
    const built = await builtTree();
    await signRelease({ dir: built.dir, keys: [key] });
    const bytes = await releaseFileOf(built.dir);

    const manifest = Buffer.from(bytes);
    const at = manifest.indexOf('"version":"0.5.0"') + '"version":"0.5.'.length;
    manifest[at] = '1'.charCodeAt(0);
    expect(verifyRelease(manifest, contextOf(trust))).toEqual({ ok: false, reason: 'signature' });

    const signature = Buffer.from(bytes);
    const sig = signature.indexOf('"sig":"') + '"sig":"'.length;
    signature[sig] = signature[sig] === 'A'.charCodeAt(0) ? 'B'.charCodeAt(0) : 'A'.charCodeAt(0);
    expect(verifyRelease(signature, contextOf(trust))).toMatchObject({ ok: false });
  });

  it('refuses a tree whose files changed after the build', async () => {
    const built = await builtTree();
    await appendFile(join(built.dir, 'bundle/index.html'), ' ');
    await expect(signRelease({ dir: built.dir, keys: [newKey()] })).rejects.toThrow(
      /changed after the build/,
    );
  });

  it('writes the factory form with no key, and readUnsignedRelease reads it', async () => {
    const key = newKey();
    const built = await builtTree();
    await signRelease({ dir: built.dir, keys: [key] });
    const unsigned = await signRelease({ dir: built.dir, keys: [] });
    expect(unsigned.keyIds).toEqual([]);
    const bytes = await releaseFileOf(built.dir);
    expect(JSON.parse(bytes.toString('utf8').split('\n')[0] ?? '')).toMatchObject({
      signatures: [],
    });
    expect(readUnsignedRelease(bytes)).toMatchObject({
      ok: true,
      manifestHash: built.manifestHash,
    });
    expect(verifyRelease(bytes, contextOf(trustFor([key])))).toEqual({
      ok: false,
      reason: 'signature',
    });
  });

  it('signs with two keys, and each signature verifies on its own', async () => {
    const [first, second] = [newKey(), newKey()];
    const built = await builtTree();
    await signRelease({ dir: built.dir, keys: [first, second] });
    const bytes = await releaseFileOf(built.dir);
    for (const key of [first, second]) {
      expect(verifyRelease(bytes, contextOf(trustFor([key])))).toMatchObject({
        ok: true,
        keyId: key.keyId,
      });
    }
  });

  it('refuses a release the key set given does not admit, and leaves release.json as it was', async () => {
    const key = newKey();
    const built = await builtTree();
    const before = await releaseFileOf(built.dir);
    await expect(
      signRelease({ dir: built.dir, keys: [key], trust: trustFor([key], { from: 100, to: 200 }) }),
    ).rejects.toThrow('the key set does not admit this release (out_of_range)');
    await expect(
      signRelease({ dir: built.dir, keys: [key], trust: trustFor([newKey()]) }),
    ).rejects.toThrow('(signature)');
    expect(await releaseFileOf(built.dir)).toEqual(before);
  });

  it('refuses a root key used as a release key, and leaves release.json as it was', async () => {
    const built = await builtTree();
    const before = await releaseFileOf(built.dir);
    const trust = trustFor([newKey()]);
    const root = trust.rootKeys[0]!;
    await expect(signRelease({ dir: built.dir, keys: [root], trust })).rejects.toThrow(
      `the key ${root.keyId} is a root; a root signs key sets, never a release`,
    );
    expect(await releaseFileOf(built.dir)).toEqual(before);
  });

  it('refuses a manifest that holds a key twice', async () => {
    const built = await builtTree();
    const body = (await releaseFileOf(built.dir))
      .toString('utf8')
      .split('\n')[1]
      ?.replace('"critical":[]', '"critical":[],"critical":[]');
    await writeFile(
      join(built.dir, 'release.json'),
      encodeSignedFile(RELEASE_KIND, Buffer.from(body ?? ''), []),
    );
    await expect(signRelease({ dir: built.dir, keys: [newKey()] })).rejects.toThrow(
      'the manifest holds the key "critical" twice in one object',
    );
  });
});

describe('signRelease and the image features a release needs (section 17.8)', () => {
  const NEEDS = '"imageFeatures":["display-mode-1","fetcher-1"]';

  it('signs a release that needs known features, and says which', async () => {
    const key = newKey();
    const trust = trustFor([key]);
    const built = await builtTree(['fetcher-1', 'display-mode-1']);
    const signed = await signRelease({ dir: built.dir, keys: [key], trust });
    expect(signed.imageFeatures).toEqual(['display-mode-1', 'fetcher-1']);
    expect(signed.manifestHash).toBe(built.manifestHash);
    const bytes = await releaseFileOf(built.dir);
    expect(bytes.toString('utf8').split('\n')[1]).toContain(NEEDS);
    // The frozen reader drops the field and verifies the release; the supervisor's reads it.
    expect(verifyRelease(bytes, contextOf(trust))).toMatchObject({
      ok: true,
      manifestHash: built.manifestHash,
    });
    expect(readReleaseNeeds(bytes, built.manifestHash)).toEqual({
      kind: 'needs',
      names: ['display-mode-1', 'fetcher-1'],
    });
    expect(
      (await signRelease({ dir: (await builtTree()).dir, keys: [key] })).imageFeatures,
    ).toEqual([]);
  });

  it.each([
    ['"imageFeatures":"fetcher-1"', 'imageFeatures is not a list'],
    ['"imageFeatures":null', 'imageFeatures is not a list'],
    ['"imageFeatures":{"fetcher-1":true}', 'imageFeatures is not a list'],
    ['"imageFeatures":[]', 'imageFeatures is an empty list'],
    ['"imageFeatures":["fetcher-1","display-mode-1"]', 'imageFeatures is not sorted by byte value'],
    ['"imageFeatures":["fetcher-2"]', '"fetcher-2" is not a known image feature'],
    ['"imageFeatures":["display-mode-1","feather-1"]', '"feather-1" is not a known image feature'],
    ['"imageFeatures":["Fetcher-1"]', '"Fetcher-1" is not an image feature name'],
    ['"imageFeatures":["fetcher"]', '"fetcher" is not an image feature name'],
    ['"imageFeatures":["fetcher-1","fetcher-1"]', 'the image feature "fetcher-1" is named twice'],
    ['"imageFeatures":["fetcher-1",1]', 'imageFeatures holds an entry that is not a name'],
    [
      `"imageFeatures":[${Array.from({ length: 17 }, () => '"fetcher-1"').join(',')}]`,
      '17 image features are named; a release names at most 16',
    ],
  ])(
    'refuses %s before any key is asked, and leaves release.json as it was',
    async (field, problem) => {
      const built = await builtTree(['fetcher-1', 'display-mode-1']);
      await rewriteManifest(built.dir, NEEDS, field);
      const before = await releaseFileOf(built.dir);
      const key = newKey();
      const asked = vi.fn(key.sign);
      await expect(
        signRelease({ dir: built.dir, keys: [{ ...key, sign: asked }] }),
      ).rejects.toThrow(`the manifest's image features are refused: ${problem}`);
      // The factory form is refused the same way.
      await expect(signRelease({ dir: built.dir, keys: [] })).rejects.toThrow(problem);
      expect(asked).not.toHaveBeenCalled();
      expect(await releaseFileOf(built.dir)).toEqual(before);
    },
  );

  it('refuses the field anywhere but the top of the manifest: under requires, named in critical, or twice', async () => {
    for (const [from, to, refusal] of [
      // Every launcher refuses a release with either, so the frozen reader refuses it here.
      [
        `"launcher":1},${NEEDS}`,
        '"launcher":1,"imageFeatures":["fetcher-1"]}',
        'the manifest breaks the format (requires)',
      ],
      [
        '"critical":[]',
        '"critical":["imageFeatures"]',
        'the manifest breaks the format (critical)',
      ],
      [
        NEEDS,
        '"imageFeatures":["fetcher-1"],"imageFeatures":["display-mode-1"]',
        'the manifest holds the key "imageFeatures" twice in one object',
      ],
    ] as const) {
      const built = await builtTree(['fetcher-1', 'display-mode-1']);
      await rewriteManifest(built.dir, from, to);
      const key = newKey();
      const asked = vi.fn(key.sign);
      await expect(
        signRelease({ dir: built.dir, keys: [{ ...key, sign: asked }] }),
      ).rejects.toThrow(refusal);
      expect(asked).not.toHaveBeenCalled();
    }
  });
});
