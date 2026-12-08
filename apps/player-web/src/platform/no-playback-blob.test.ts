// Playback never reads a stored asset whole (board card CMS-62). On the device a blob of a large
// file is a second copy of it in Chromium's profile, and the player made one at each play: with
// the profile on the card, 77 GB a day of writes for two looping videos on the bench Pi (7
// December 2026); with the profile in RAM since CMS-77, a read that fails
// (infra/player-image/README.md 17.5). The
// renderer and the staging probe therefore load an asset from the URL its store opens
// (PlayerAssetStore.openUrl), which on the device is the supervisor's address, streamed by the
// element. This reads the player's source and fails when anything but a store asks for a stored
// asset as a blob or makes a blob URL: the one place that may is the browser's Cache Storage
// store, whose bytes can reach an element no other way.
//
// A download is not held as a blob on the device either: as one blob it took four to five times
// the file's size in memory and could not be hashed near the largest size a manifest allows
// (infra/player-image/README.md 17.5). The device's store takes it in parts as it arrives
// (PlayerAssetStore.receive); only the browser's Cache Storage is handed one blob of each new
// file, built in core/download.ts. core/staging.test.ts holds that staging makes no blob and
// hands put none when the store takes parts, and device-stores.contract.test.ts that the parts
// are plain bytes.
//
// What it does not see: a call by a computed name.
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('..', import.meta.url));

/** The browser's store: it opens a blob URL over the cached bytes. */
const BLOB_URL_MAKERS = ['platform/cache-assets.ts'];
/** The download for a store that takes an asset whole: the browser's. */
const BLOB_MAKERS = ['core/download.ts'];
/** The stores themselves, which implement AssetStore.getBlob. */
const BLOB_READERS = ['platform/cache-assets.ts', 'platform/device-asset-store.ts'];

async function sources(dir: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...(await sources(path)));
    else if (/\.ts$/.test(entry.name) && !/\.(test|test-support)\.ts$/.test(entry.name)) {
      found.push(path);
    }
  }
  return found;
}

async function filesWith(pattern: RegExp): Promise<string[]> {
  const hits: string[] = [];
  for (const path of await sources(SRC)) {
    if (pattern.test(await readFile(path, 'utf8'))) hits.push(relative(SRC, path));
  }
  return hits.sort();
}

describe('stored media reaches an element by its store’s URL, never as a blob', () => {
  it('reads the player’s source', async () => {
    expect((await sources(SRC)).length).toBeGreaterThan(30);
  });

  it('only a store reads a stored asset as a blob', async () => {
    expect(await filesWith(/\bgetBlob\s*\(/)).toEqual([...BLOB_READERS].sort());
  });

  it('only the browser’s store makes a blob URL', async () => {
    expect(await filesWith(/\bcreateObjectURL\b/)).toEqual(BLOB_URL_MAKERS);
  });

  it('only the download for the browser’s store builds a blob, and not the one a sink takes', async () => {
    expect(await filesWith(/\bnew Blob\s*\(/)).toEqual(BLOB_MAKERS);
    const source = await readFile(join(SRC, 'core/download.ts'), 'utf8');
    const toSink = /export async function downloadAssetTo\([\s\S]*?\n}\n/.exec(source)?.[0] ?? '';
    expect(toSink).toContain('sink.write(');
    expect(toSink).not.toMatch(/\bBlob\b/);
  });

  it('the device’s store takes a download in parts and makes no blob of it', async () => {
    const source = await readFile(join(SRC, 'platform/device-asset-store.ts'), 'utf8');
    const intake = /class DevicePartsIntake[\s\S]*?\n}\n/.exec(source)?.[0] ?? '';
    expect(intake).toContain("assetRoutePath('appendPart'");
    expect(intake).not.toMatch(/\bBlob\b|\.blob\(|arrayBuffer\(/);
    expect(source).toMatch(/\n {2}receive\(/);
  });

  it('the device’s store opens an asset without reading it', async () => {
    const source = await readFile(join(SRC, 'platform/device-asset-store.ts'), 'utf8');
    const open = /async openUrl\([\s\S]*?\n {2}}\n/.exec(source)?.[0] ?? '';
    expect(open).toContain('mediaElementPath(');
    expect(open).not.toMatch(/readBytes|getBlob|\.blob\(/);
  });
});
