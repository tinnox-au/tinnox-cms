// The facts of a release for the selection logic (facts.ts): only damage to the release itself,
// found after a signature verified, is `damaged` (and so moved to the trash). A check that fails
// for the device's reasons is `unusable`, and a revoked key is `revoked` with its manifest
// (design section 13, the amendments of 4 December 2026). Real trees in a temporary directory.
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { verifyKeySet, type KeySet } from '../update/keyset.ts';
import {
  DEFAULT_FILES,
  keySetBody,
  makeKey,
  makeTrust,
  releaseManifest,
  signKeySet,
  TEST_ENVIRONMENT,
  TEST_PRODUCT,
  writeReleaseTree,
  type Trust,
} from '../update/release.test-support.ts';
import { checkRelease, type CheckContext } from './facts.ts';

let parent: string;
let trust: Trust;

beforeEach(async () => {
  parent = await mkdtemp(join(tmpdir(), 'launcher-facts-'));
  trust = makeTrust();
});
afterEach(async () => {
  await chmod(parent, 0o700).catch(() => undefined);
  await rm(parent, { recursive: true, force: true });
});

const context = (keySet: KeySet | null = trust.keySet, environment = TEST_ENVIRONMENT) =>
  ({
    releasesDir: parent,
    factoryDir: join(parent, 'factory'),
    keySet,
    product: TEST_PRODUCT,
    environment,
  }) satisfies CheckContext;

async function release(manifestFields: Record<string, unknown> = {}, signer = trust.releaseKey) {
  const tree = await writeReleaseTree(parent, {
    signers: [signer],
    manifest: releaseManifest(DEFAULT_FILES, { sequence: 12, ...manifestFields }),
  });
  return { ...tree, id: basename(tree.dir) };
}

describe('checkRelease', () => {
  it('ok: the manifest facts', async () => {
    const { id, manifestHash } = await release();
    const checked = await checkRelease(id, context());
    expect(checked.facts).toMatchObject({ check: 'ok', manifest: { sequence: 12, manifestHash } });
  });

  it('damaged: a changed file after the signature verified', async () => {
    const { id, dir } = await release();
    await writeFile(join(dir, 'bundle/index.html'), 'changed');
    const checked = await checkRelease(id, context());
    expect(checked.facts).toEqual({ check: 'damaged', manifest: null });
  });

  const unusable: Array<[string, () => Promise<{ id: string; ctx: CheckContext }>]> = [
    [
      'signature: the key set held does not know the key (a torn or older key set)',
      async () => ({ id: (await release({}, makeKey())).id, ctx: context() }),
    ],
    ['no key set at all', async () => ({ id: (await release()).id, ctx: context(null) })],
    [
      'another environment than the configured one',
      async () => ({
        id: (await release()).id,
        ctx: context(trust.keySet, 'https://elsewhere.test'),
      }),
    ],
    [
      "requires a Node this image's Node is not",
      async () => ({
        id: (await release({ requires: { node: '999', launcher: 1 } })).id,
        ctx: context(),
      }),
    ],
    [
      'release.json that cannot be read',
      async () => {
        const { id, dir } = await release();
        await rm(join(dir, 'release.json'));
        return { id, ctx: context() };
      },
    ],
  ];
  it.each(unusable)('unusable, kept: %s', async (_, make) => {
    const { id, ctx } = await make();
    expect((await checkRelease(id, ctx)).facts).toEqual({ check: 'unusable' });
  });

  it('unusable: a file the walk cannot read (io), not damaged', async () => {
    if (process.getuid?.() === 0) return;
    const { id, dir } = await release();
    await chmod(join(dir, 'bundle/index.html'), 0o000);
    const checked = await checkRelease(id, context());
    expect(checked.result).toBe('io');
    expect(checked.facts).toEqual({ check: 'unusable' });
    await chmod(join(dir, 'bundle/index.html'), 0o444);
  });

  it('revoked: with its manifest, for the state levels of the request that replaces it', async () => {
    const leaked = makeKey();
    const { id, manifestHash } = await release({}, leaked);
    const signed = verifyKeySet(
      signKeySet(
        keySetBody({
          version: 2,
          keys: [{ key: trust.releaseKey }, { key: leaked, status: 'revoked' }],
        }),
        trust.rootKeys.slice(0, 2),
      ),
      trust.roots,
      null,
    );
    if (!signed.ok) throw new Error(signed.reason);
    const checked = await checkRelease(id, context(signed.keySet));
    expect(checked.result).toBe('key_revoked');
    expect(checked.facts).toMatchObject({
      check: 'revoked',
      manifest: { sequence: 12, manifestHash, state: { reads: [1], writes: 1 } },
    });
  });

  it('absent: no directory', async () => {
    expect((await checkRelease('12-0123456789ab', context())).facts).toEqual({
      check: 'absent',
    });
  });
});
