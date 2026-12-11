import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readUnsignedRelease, RELEASE_KIND } from '@tinnox/player-supervisor/update/release';
import { publishKeySet, publishRelease } from './publish.ts';
import { assembleRelease } from './build.ts';
import { encodeSignedFile } from './common.ts';
import {
  buildInputs,
  builtTree,
  FILE_BASE,
  newKey,
  ORIGIN,
  rewriteManifest,
  temporaryDir,
  trustFor,
} from './release-tool.test-support.ts';
import { signRelease } from './sign.ts';

describe('publishRelease', () => {
  it('lays a signed release out as the file host serves it, and again with the same bytes', async () => {
    const built = await builtTree();
    await signRelease({ dir: built.dir, keys: [newKey()] });
    const base = await temporaryDir();
    const dir = await publishRelease(built.dir, base);
    expect(dir).toBe(join(base, 'player-device-linux', '7'));

    const releaseFile = await readFile(join(built.dir, 'release.json'));
    expect(await readFile(join(dir, 'release.json'))).toEqual(releaseFile);
    const read = readUnsignedRelease(releaseFile);
    if (!read.ok) throw new Error(read.reason);
    expect((await readdir(dir)).sort()).toEqual(
      ['release.json', ...read.manifest.files.map((file) => file.sha256)].sort(),
    );
    for (const file of read.manifest.files) {
      expect(await readFile(join(dir, file.sha256))).toEqual(
        await readFile(join(built.dir, ...file.path.split('/'))),
      );
    }
    await expect(publishRelease(built.dir, base)).resolves.toBe(dir);
  });

  it('takes the same release signed again by another key, and replaces its release.json', async () => {
    const built = await builtTree();
    const base = await temporaryDir();
    await signRelease({ dir: built.dir, keys: [newKey()] });
    const dir = await publishRelease(built.dir, base);
    await signRelease({ dir: built.dir, keys: [newKey()] });
    await expect(publishRelease(built.dir, base)).resolves.toBe(dir);
    expect(await readFile(join(dir, 'release.json'))).toEqual(
      await readFile(join(built.dir, 'release.json')),
    );
    expect((await readdir(dir)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it('refuses an unsigned release, and another release at the same sequence', async () => {
    const built = await builtTree();
    const base = await temporaryDir();
    await expect(publishRelease(built.dir, base)).rejects.toThrow(/unsigned/);
    await signRelease({ dir: built.dir, keys: [newKey()] });
    const dir = await publishRelease(built.dir, base);
    const published = await readFile(join(dir, 'release.json'));
    // Sequence 7 again, built another second: its line 2 differs.
    const other = await assembleRelease({
      ...(await buildInputs()),
      environment: ORIGIN,
      fileBase: FILE_BASE,
      sequence: 7,
      version: '0.5.0',
      minSequence: 3,
      issuedAt: '2026-12-10T03:00:01Z',
    });
    await signRelease({ dir: other.dir, keys: [newKey()] });
    await expect(publishRelease(other.dir, base)).rejects.toThrow(
      /release\.json is published already with other bytes/,
    );
    expect(await readFile(join(dir, 'release.json'))).toEqual(published);
  });

  it('publishes a release that needs known image features, and refuses one signed past the tool with a name nobody knows', async () => {
    const built = await builtTree(['fetcher-1']);
    await signRelease({ dir: built.dir, keys: [newKey()] });
    const base = await temporaryDir();
    await expect(publishRelease(built.dir, base)).resolves.toBe(
      join(base, 'player-device-linux', '7'),
    );
    // Signed by hand: `sign` would have refused the name, and every device would skip the release.
    const other = await builtTree(['fetcher-1']);
    const body = await rewriteManifest(
      other.dir,
      '"imageFeatures":["fetcher-1"]',
      '"imageFeatures":["fetcher-2"]',
    );
    await writeFile(
      join(other.dir, 'release.json'),
      encodeSignedFile(RELEASE_KIND, body, [newKey()]),
    );
    const elsewhere = await temporaryDir();
    await expect(publishRelease(other.dir, elsewhere)).rejects.toThrow(
      'the manifest\'s image features are refused: "fetcher-2" is not a known image feature',
    );
    expect(await readdir(elsewhere)).toEqual([]);
  });
});

describe('publishKeySet', () => {
  it('writes keyset-<version> under the product', async () => {
    const trust = trustFor([newKey()]);
    const dir = await temporaryDir();
    await writeFile(join(dir, 'keyset.json'), trust.keySet);
    const base = await temporaryDir();
    const path = await publishKeySet(join(dir, 'keyset.json'), base, 'player-device-linux');
    expect(path).toBe(join(base, 'player-device-linux', 'keyset-1'));
    expect(await readFile(path)).toEqual(trust.keySet);
  });
});
