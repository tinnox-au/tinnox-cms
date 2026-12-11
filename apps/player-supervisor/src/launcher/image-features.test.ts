// [CMS-82] The frozen launcher and a release that names image features (design section 17.2).
//
// The launcher on every card in the field is the frozen code this file runs, unchanged (its bytes
// are pinned by frozen.test.ts): facts.ts over tree-check.ts, verifyRelease and readManifest of
// release.ts. It was written before `imageFeatures` existed and can never be fixed without a
// visit. So the field must be one it takes and drops: a release that names its needs must give
// the launcher exactly the facts the same release without them gives, whatever the list holds,
// or a display that installs such a release moves it to the trash at its next start.
//
// The second half shows why the field is flat and never critical: the two other places a need
// could be written make the same launcher call the release damaged.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_FILES,
  makeTrust,
  manifestHashOf,
  releaseManifest,
  TEST_ENVIRONMENT,
  TEST_PRODUCT,
  writeReleaseTree,
  type Trust,
} from '../update/release.test-support.ts';
import {
  readManifest,
  readUnsignedRelease,
  RELEASE_FILE,
  verifyRelease,
} from '../update/release.ts';
import { FACTORY } from '../update/selection.ts';
import { checkFactoryTree, checkReleaseTree } from '../update/tree-check.ts';
import { checkRelease, type CheckContext } from './facts.ts';

let parent: string;
let trust: Trust;

beforeEach(async () => {
  parent = await mkdtemp(join(tmpdir(), 'launcher-features-'));
  trust = makeTrust();
});
afterEach(async () => {
  await rm(parent, { recursive: true, force: true });
});

const context = (factoryDir = join(parent, 'factory')): CheckContext => ({
  releasesDir: parent,
  factoryDir,
  keySet: trust.keySet,
  product: TEST_PRODUCT,
  environment: TEST_ENVIRONMENT,
});

/**
 * Line 2 of release 12 with `imageFeatures` where the release tool writes it: after `requires`,
 * before `totalBytes` (scripts/player-release/build.ts). `extra` replaces or adds other fields.
 */
function manifestNaming(imageFeatures: unknown, extra: Record<string, unknown> = {}) {
  const fields = { ...releaseManifest(DEFAULT_FILES), ...extra };
  const ordered: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(fields)) {
    ordered[name] = value;
    if (name === 'requires') ordered['imageFeatures'] = imageFeatures;
  }
  expect(Object.keys(ordered).join(',')).toContain('requires,imageFeatures,totalBytes');
  return ordered;
}

/** A signed release tree under `parent`, and the name the launcher knows it by. */
async function tree(manifest: Record<string, unknown>, into = parent) {
  const written = await writeReleaseTree(into, { signers: [trust.releaseKey], manifest });
  return { ...written, id: basename(written.dir) };
}

/** Sixteen names of 32 characters: the longest list a release may hold. */
const sixteen = Array.from(
  { length: 16 },
  (_, index) => `${String.fromCharCode(0x61 + index).repeat(30)}-1`,
);

/** Every form the field can take in a signed manifest, well formed or not. */
const FIELDS: readonly (readonly [string, unknown])[] = [
  ['the one name an image has today', ['fetcher-1']],
  ['every known name, sorted', ['chromium-unthrottled-1', 'display-mode-1', 'fetcher-1']],
  ['names out of order', ['fetcher-1', 'display-mode-1']],
  ['a name no image and no tool knows', ['hologram-7']],
  ['sixteen names of 32 characters', sixteen],
  ['an empty list', []],
  ['a name twice', ['fetcher-1', 'fetcher-1']],
  ['seventeen names', [...sixteen, 'z-1']],
  ['entries that are not names', ['Fetcher 1', 7, null, ['fetcher-1'], { name: 'fetcher-1' }]],
  ['a string', 'fetcher-1'],
  ['an object', { 'fetcher-1': true }],
  ['null', null],
  ['a number', 1],
];

describe('[CMS-82] the frozen launcher takes a release that names image features', () => {
  it.each(FIELDS)(
    '%s: the same facts, the same manifest and the same start as the release without the field',
    async (_what, imageFeatures) => {
      const plain = await tree(releaseManifest(DEFAULT_FILES));
      const naming = await tree(manifestNaming(imageFeatures));
      expect(naming.manifestHash).not.toBe(plain.manifestHash);
      expect((await readFile(join(naming.dir, RELEASE_FILE), 'utf8')).split('\n')[1]).toContain(
        '"imageFeatures":',
      );

      // facts.ts, what the selection decides on: `ok`, never `damaged` (the trash) or `unusable`.
      const [without, withField] = await Promise.all([
        checkRelease(plain.id, context()),
        checkRelease(naming.id, context()),
      ]);
      const factsOf = (manifestHash: string) => ({
        facts: {
          check: 'ok',
          manifest: {
            sequence: 12,
            manifestHash,
            minSequence: 9,
            state: { reads: [1], writes: 1 },
          },
        },
        result: 'ok',
        sequence: 12,
      });
      expect(without).toEqual(factsOf(plain.manifestHash));
      expect(withField).toEqual(factsOf(naming.manifestHash));

      // The whole-tree check, as the launcher starts a release and as the stager installs one.
      for (const purpose of ['start', 'install'] as const) {
        const [a, b] = await Promise.all([
          checkReleaseTree(plain.dir, trust.context(purpose)),
          checkReleaseTree(naming.dir, trust.context(purpose)),
        ]);
        if (!a.ok || !b.ok) throw new Error(`the ${purpose} check refuses a release`);
        // The frozen reader's manifest has no trace of the field: it reads as the plain one.
        expect(b.manifest).toEqual(a.manifest);
        expect(b.manifestHash).toBe(naming.manifestHash);
      }

      // The signature check alone, and the reader alone.
      const verified = verifyRelease(naming.releaseFile, trust.context('start'));
      expect(verified).toMatchObject({ ok: true, manifestHash: naming.manifestHash });
      expect(readManifest(naming.manifest)).toEqual(readManifest(plain.manifest));
      expect(readManifest(naming.manifest)).toMatchObject({ ok: true });
    },
  );

  it.each(FIELDS)(
    '%s: the factory release of an image, unsigned, is taken too',
    async (_what, imageFeatures) => {
      // The image build puts a release in the image as its factory release: the launcher starts
      // it whatever its check says, but a damaged factory release is repair mode (section 2).
      const image = join(parent, 'image');
      const manifest = manifestNaming(imageFeatures, { sequence: 1, minSequence: 1 });
      const factory = await writeReleaseTree(image, { signers: [], manifest, name: 'factory' });
      expect(await checkFactoryTree(factory.dir)).toMatchObject({
        ok: true,
        manifestHash: manifestHashOf(manifest),
      });
      expect(await checkRelease(FACTORY, context(factory.dir))).toEqual({
        facts: {
          check: 'ok',
          manifest: {
            sequence: 1,
            manifestHash: manifestHashOf(manifest),
            minSequence: 1,
            state: { reads: [1], writes: 1 },
          },
        },
        result: 'ok',
        sequence: 1,
      });
      expect(readUnsignedRelease(factory.releaseFile)).toMatchObject({ ok: true });
    },
  );
});

describe('[CMS-82] where a need must never be written', () => {
  it('under `requires`, every launcher calls the signed release damaged: it goes to the trash', async () => {
    const { id } = await tree({
      ...releaseManifest(DEFAULT_FILES),
      requires: { node: '22.0', launcher: 1, imageFeatures: ['fetcher-1'] },
    });
    expect(await checkRelease(id, context())).toEqual({
      facts: { check: 'damaged', manifest: null },
      result: 'requires',
    });
  });

  it('named in `critical`, every launcher calls the signed release damaged: it goes to the trash', async () => {
    const { id } = await tree(manifestNaming(['fetcher-1'], { critical: ['imageFeatures'] }));
    expect(await checkRelease(id, context())).toEqual({
      facts: { check: 'damaged', manifest: null },
      result: 'critical',
    });
  });

  it('in either place in a factory release, the image starts in repair mode', async () => {
    for (const [name, manifest] of [
      [
        'requires',
        {
          ...releaseManifest(DEFAULT_FILES),
          requires: { node: '22.0', launcher: 1, imageFeatures: ['fetcher-1'] },
        },
      ],
      ['critical', manifestNaming(['fetcher-1'], { critical: ['imageFeatures'] })],
    ] as const) {
      const image = join(parent, `image-${name}`);
      const factory = await writeReleaseTree(image, { signers: [], manifest, name: 'factory' });
      const checked = await checkRelease(FACTORY, context(factory.dir));
      expect(checked.result, name).toBe(name);
      expect(checked.facts, name).toEqual({ check: 'damaged', manifest: null });
    }
  });
});
