// Playback never reads a stored asset whole (board card CMS-62). On the device a blob of a large
// file is a second copy of it in Chromium's profile on the card, and the player made one at each
// play: 77 GB a day of writes for two looping videos on the bench Pi (7 December 2026). The
// renderer and the staging probe therefore load an asset from the URL its store opens
// (PlayerAssetStore.openUrl), which on the device is the supervisor's address, streamed by the
// element. This reads the player's source and fails when anything but a store asks for a stored
// asset as a blob or makes a blob URL: the one place that may is the browser's Cache Storage
// store, whose bytes can reach an element no other way.
//
// What it does not see: a call by a computed name, and a download (core/download.ts), which still
// builds one blob of each new file before it is stored, once per file and publication.
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('..', import.meta.url));

/** The browser's store: it opens a blob URL over the cached bytes. */
const BLOB_URL_MAKERS = ['platform/cache-assets.ts'];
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

  it('the device’s store opens an asset without reading it', async () => {
    const source = await readFile(join(SRC, 'platform/device-asset-store.ts'), 'utf8');
    const open = /async openUrl\([\s\S]*?\n {2}}\n/.exec(source)?.[0] ?? '';
    expect(open).toContain('mediaElementPath(');
    expect(open).not.toMatch(/readBytes|getBlob|\.blob\(/);
  });
});
