import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readUnsignedRelease } from '@tinnox/player-supervisor/update/release';
import { publishKeySet, publishRelease } from './publish.ts';
import { builtTree, newKey, temporaryDir, trustFor } from './release-tool.test-support.ts';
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

  it('refuses an unsigned release, and one that differs from what is published', async () => {
    const built = await builtTree();
    const base = await temporaryDir();
    await expect(publishRelease(built.dir, base)).rejects.toThrow(/unsigned/);
    await signRelease({ dir: built.dir, keys: [newKey()] });
    await publishRelease(built.dir, base);
    await signRelease({ dir: built.dir, keys: [newKey()] });
    await expect(publishRelease(built.dir, base)).rejects.toThrow(
      /release\.json is published already with other bytes/,
    );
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
