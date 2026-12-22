// FileAssetStore against the AssetStore contract that the browser's CacheAssetStore also runs
// (apps/player-web/src/platform/cache-assets.contract.browser.test.ts), then what only the files
// have: the hash and length checks, the temporary file, the reserve, the stores of other
// registrations and the modes (docs/linux-player-build-plan.md, step 8).
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, stat, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ABSOLUTE } from '@tinnox/contracts';
import { assetStoreName } from '@tinnox/player-state/asset-routes';
import {
  blobOf,
  CONTRACT_ORG_A,
  CONTRACT_ORG_B,
  CONTRACT_REGISTRATION_A,
  CONTRACT_REGISTRATION_B,
  contractAsset,
  describeAssetStoreContract,
  type ContractAsset,
} from '@tinnox/player-state/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AssetFault,
  MEDIA_DIR_NAME,
  MediaDirectory,
  PARTIAL_PREFIX,
  type MediaDirectoryOptions,
} from './file-asset-store.ts';
import { captureLog, type CapturedLog } from './state.test-support.ts';

const STORE_A = assetStoreName(CONTRACT_ORG_A, CONTRACT_REGISTRATION_A);
const STORE_B = assetStoreName(CONTRACT_ORG_B, CONTRACT_REGISTRATION_B);
const GIB = 1024 * 1024 * 1024;

describeAssetStoreContract('FileAssetStore', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'supervisor-media-'));
  const dir = join(dataDir, MEDIA_DIR_NAME);
  let media: MediaDirectory | null = null;
  return {
    // A restart: the media directory opened again, which also removes unfinished writes.
    open: async (orgId, registrationId) => {
      media ??= await MediaDirectory.open(dir, { log: () => undefined, reserveBytes: 0 });
      return media.store(assetStoreName(orgId, registrationId));
    },
    close: async () => {
      media = null;
    },
    dispose: () => rm(dataDir, { recursive: true, force: true }),
  };
});

/** The bytes of `asset` in chunks of `size`, failing after `failAfter` chunks when given. */
async function* chunks(
  bytes: Uint8Array,
  size: number,
  failAfter: number | null = null,
): AsyncGenerator<Uint8Array> {
  let sent = 0;
  for (let at = 0; at < bytes.length; at += size) {
    if (failAfter !== null && sent >= failAfter) throw new Error('connection reset');
    sent += 1;
    yield bytes.subarray(at, Math.min(at + size, bytes.length));
  }
}

describe('the media files', () => {
  let dataDir: string;
  let dir: string;
  let captured: CapturedLog;
  let free: number;
  let media: MediaDirectory;

  const open = (options: Partial<MediaDirectoryOptions> = {}): Promise<MediaDirectory> =>
    MediaDirectory.open(dir, {
      log: captured.log,
      reserveBytes: GIB,
      freeBytes: async () => free,
      ...options,
    });

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'supervisor-media-'));
    dir = join(dataDir, MEDIA_DIR_NAME);
    captured = captureLog();
    free = 10 * GIB;
    media = await open();
  });

  afterEach(async () => {
    await media.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const namesIn = async (store = STORE_A): Promise<string[]> => {
    try {
      return (await readdir(join(dir, store))).sort();
    } catch {
      return [];
    }
  };

  const faultOf = async (promise: Promise<unknown>): Promise<string> => {
    try {
      await promise;
    } catch (error) {
      if (error instanceof AssetFault) return error.code;
      throw error;
    }
    return 'stored';
  };

  // A map's public document (manifest version 7) is one more kind of file: JSON, kept as
  // `<sha256>.json`. This release reads stored-state level 3, which may hold one, and still
  // writes level 2, so it keeps one only once the level it writes is 3 (state-level.ts): the
  // second of the two releases (design 7.3) changes that number and nothing here.
  describe('a map', () => {
    const MAP = 'application/json';
    const bytes = new TextEncoder().encode(JSON.stringify({ format: 2, note: 'x'.repeat(5000) }));
    const map = { bytes, sha256: createHash('sha256').update(bytes).digest('hex') };

    it('is not stored while this release writes level 2, whole or in parts', async () => {
      const store = media.store(STORE_A);
      expect(
        await faultOf(store.write(map.sha256, MAP, map.bytes.length, chunks(map.bytes, 1000))),
      ).toBe('invalid_request');
      expect(await faultOf(store.appendPart(map.sha256, MAP, map.bytes.length, 0, map.bytes))).toBe(
        'invalid_request',
      );
      expect(await namesIn()).toEqual([]);
    });

    it('is read, listed, served and deleted when a release of level 3 left one: a rollback from it', async () => {
      // As the second release writes it: whole, read-only, under its hash.
      await mkdir(join(dir, STORE_A), { recursive: true, mode: 0o700 });
      await writeFile(join(dir, STORE_A, `${map.sha256}.json`), map.bytes, { mode: 0o400 });
      const store = media.store(STORE_A);
      expect(await store.list()).toEqual([map.sha256]);
      expect(await store.entry(map.sha256)).toEqual({ bytes: map.bytes.length, mediaType: MAP });
      expect(await store.has(map.sha256, map.bytes.length)).toBe(true);
      const opened = await store.openRead(map.sha256);
      expect(opened?.mediaType).toBe(MAP);
      await opened?.close();
      expect(new Uint8Array(await (await store.getBlob(map.sha256))!.arrayBuffer())).toEqual(
        map.bytes,
      );
      await store.delete(map.sha256);
      expect(await namesIn()).toEqual([]);
    });

    it('is stored in parts and whole once this release writes level 3, under the same checks as media', async () => {
      await media.close();
      media = await open({ stateWrites: 3 });
      const store = media.store(STORE_A);
      const half = Math.floor(map.bytes.length / 2);
      expect(
        await store.appendPart(map.sha256, MAP, map.bytes.length, 0, map.bytes.subarray(0, half)),
      ).toEqual({ received: half, stored: false });
      expect(
        await store.appendPart(map.sha256, MAP, map.bytes.length, half, map.bytes.subarray(half)),
      ).toEqual({ received: map.bytes.length, stored: true });
      expect(await namesIn()).toEqual([`${map.sha256}.json`]);
      expect((await stat(join(dir, STORE_A, `${map.sha256}.json`))).mode & 0o777).toBe(0o400);
      expect(await store.entry(map.sha256)).toEqual({ bytes: map.bytes.length, mediaType: MAP });
      // A map whose bytes are not its SHA-256, or longer than declared, is refused as media is.
      const changed = map.bytes.slice();
      changed[3] = (changed[3] ?? 0) ^ 1;
      await store.delete(map.sha256);
      expect(
        await faultOf(store.write(map.sha256, MAP, changed.length, chunks(changed, 999))),
      ).toBe('hash_mismatch');
      expect(
        await faultOf(store.write(map.sha256, MAP, map.bytes.length - 1, chunks(map.bytes, 999))),
      ).toBe('length_mismatch');
      expect(await namesIn()).toEqual([]);
    });

    it('takes no other type than JSON for a map, at either level', async () => {
      await media.close();
      media = await open({ stateWrites: 3 });
      const store = media.store(STORE_A);
      for (const type of ['text/html', 'application/javascript', 'image/svg+xml', 'text/plain']) {
        expect(
          await faultOf(store.write(map.sha256, type, map.bytes.length, chunks(map.bytes, 999))),
          type,
        ).toBe('invalid_request');
      }
    });
  });

  describe('a write', () => {
    let asset: ContractAsset;
    beforeEach(async () => {
      asset = await contractAsset(1, 200_000);
    });

    it('keeps the bytes under their hash and media type, read-only, in a directory only the supervisor reads', async () => {
      const store = media.store(STORE_A);
      await store.write(asset.sha256, 'video/mp4', asset.bytes.length, chunks(asset.bytes, 4096));
      expect(await namesIn()).toEqual([`${asset.sha256}.mp4`]);
      expect((await stat(join(dir, STORE_A, `${asset.sha256}.mp4`))).mode & 0o777).toBe(0o400);
      expect((await stat(join(dir, STORE_A))).mode & 0o777).toBe(0o700);
      expect((await stat(dir)).mode & 0o777).toBe(0o700);
      expect(await store.entry(asset.sha256)).toEqual({
        bytes: asset.bytes.length,
        mediaType: 'video/mp4',
      });
    });

    it('refuses bytes whose SHA-256 is not the one they were sent as, and leaves no file', async () => {
      const store = media.store(STORE_A);
      const other = await contractAsset(2, asset.bytes.length);
      expect(
        await faultOf(
          store.write(other.sha256, 'image/png', asset.bytes.length, chunks(asset.bytes, 1000)),
        ),
      ).toBe('hash_mismatch');
      // One byte changed.
      const changed = asset.bytes.slice();
      changed[changed.length - 1] = (changed.at(-1) ?? 0) ^ 1;
      expect(
        await faultOf(store.write(asset.sha256, 'image/png', changed.length, chunks(changed, 999))),
      ).toBe('hash_mismatch');
      expect(await namesIn()).toEqual([]);
      expect(await store.has(asset.sha256, asset.bytes.length)).toBe(false);
    });

    it('refuses fewer or more bytes than declared, and leaves no file', async () => {
      const store = media.store(STORE_A);
      const short = asset.bytes.subarray(0, asset.bytes.length - 1);
      expect(
        await faultOf(
          store.write(asset.sha256, 'image/png', asset.bytes.length, chunks(short, 1000)),
        ),
      ).toBe('length_mismatch');
      expect(
        await faultOf(
          store.write(asset.sha256, 'image/png', asset.bytes.length - 1, chunks(asset.bytes, 1000)),
        ),
      ).toBe('length_mismatch');
      expect(await namesIn()).toEqual([]);
    });

    it('stops at the first byte past the declared count', async () => {
      const store = media.store(STORE_A);
      let pulled = 0;
      async function* endless(): AsyncGenerator<Uint8Array> {
        for (;;) {
          pulled += 1;
          yield new Uint8Array(1000);
        }
      }
      expect(await faultOf(store.write(asset.sha256, 'image/png', 2500, endless()))).toBe(
        'length_mismatch',
      );
      expect(pulled).toBe(3);
      expect(await namesIn()).toEqual([]);
    });

    it('removes the temporary file when the transfer stops, and leaves no final name', async () => {
      const store = media.store(STORE_A);
      await expect(
        store.write(asset.sha256, 'image/png', asset.bytes.length, chunks(asset.bytes, 1000, 5)),
      ).rejects.toThrow('connection reset');
      expect(await namesIn()).toEqual([]);
    });

    it('writes to a temporary name in the store directory, never to the final name', async () => {
      const store = media.store(STORE_A);
      let seen: string[] = [];
      async function* watched(): AsyncGenerator<Uint8Array> {
        yield asset.bytes.subarray(0, 1000);
        seen = await namesIn();
        yield asset.bytes.subarray(1000);
      }
      await store.write(asset.sha256, 'image/png', asset.bytes.length, watched());
      expect(seen).toHaveLength(1);
      expect(seen[0]?.startsWith(`${PARTIAL_PREFIX}${asset.sha256}-`)).toBe(true);
      expect(await namesIn()).toEqual([`${asset.sha256}.png`]);
    });

    it('refuses a hash, a media type or a byte count that is not well formed', async () => {
      const store = media.store(STORE_A);
      const write = (sha256: string, type: string, bytes: number) =>
        faultOf(store.write(sha256, type, bytes, chunks(asset.bytes, 1000)));
      expect(await write(asset.sha256.toUpperCase(), 'image/png', asset.bytes.length)).toBe(
        'invalid_request',
      );
      expect(await write(`../${asset.sha256.slice(3)}`, 'image/png', asset.bytes.length)).toBe(
        'invalid_request',
      );
      expect(await write(asset.sha256, 'text/html', asset.bytes.length)).toBe('invalid_request');
      expect(await write(asset.sha256, 'image/gif', asset.bytes.length)).toBe('invalid_request');
      expect(await write(asset.sha256, 'image/png', -1)).toBe('invalid_request');
      expect(await write(asset.sha256, 'image/png', 1.5)).toBe('invalid_request');
      expect(await namesIn()).toEqual([]);
      expect(() => media.store('../state')).toThrow(AssetFault);
      expect(() => media.store(STORE_A.toUpperCase())).toThrow(AssetFault);
    });

    it('keeps one file per hash when the same bytes arrive with another media type', async () => {
      const store = media.store(STORE_A);
      await store.put(asset.sha256, 'image/png', blobOf(asset));
      await store.put(asset.sha256, 'image/jpeg', blobOf(asset));
      expect(await namesIn()).toEqual([`${asset.sha256}.jpg`]);
      expect((await store.getBlob(asset.sha256))?.type).toBe('image/jpeg');
      expect(await store.list()).toEqual([asset.sha256]);
    });
  });

  // Over HTTP, each refusal of a part is in asset-routes.test.ts; here, what only the files show.
  describe('an asset in parts', () => {
    let asset: ContractAsset;
    beforeEach(async () => {
      asset = await contractAsset(1, 200_000);
    });
    const part = (from: number, to: number) => asset.bytes.subarray(from, to);
    const send = (store: ReturnType<MediaDirectory['store']>, from: number, to: number) =>
      store.appendPart(asset.sha256, 'video/mp4', asset.bytes.length, from, part(from, to));

    it('goes to one temporary file, counted as used, and is kept read-only under its hash when whole', async () => {
      const store = media.store(STORE_A);
      expect(await send(store, 0, 80_000)).toEqual({ received: 80_000, stored: false });
      const names = await namesIn();
      expect(names).toHaveLength(1);
      expect(names[0]?.startsWith(`${PARTIAL_PREFIX}${asset.sha256}-`)).toBe(true);
      expect(await store.entry(asset.sha256)).toBeNull();
      expect(await store.list()).toEqual([]);
      expect((await media.estimate())?.usage).toBe(80_000);
      expect(await send(store, 80_000, 160_000)).toEqual({ received: 160_000, stored: false });
      expect(await send(store, 160_000, 200_000)).toEqual({ received: 200_000, stored: true });
      expect(await namesIn()).toEqual([`${asset.sha256}.mp4`]);
      expect((await stat(join(dir, STORE_A, `${asset.sha256}.mp4`))).mode & 0o777).toBe(0o400);
      expect((await stat(join(dir, STORE_A))).mode & 0o777).toBe(0o700);
      const stored = await store.getBlob(asset.sha256);
      expect(new Uint8Array((await stored?.arrayBuffer()) ?? new ArrayBuffer(0))).toEqual(
        asset.bytes,
      );
      expect(captured.events().filter((e) => e.event === 'media_parts_stored')).toMatchObject([
        { bytes: 200_000, parts: 3 },
      ]);
    });

    it('takes calls that overlap one at a time, in the order they came', async () => {
      const store = media.store(STORE_A);
      const answers = await Promise.all([
        send(store, 0, 70_000),
        send(store, 70_000, 140_000),
        send(store, 140_000, 200_000),
      ]);
      expect(answers.map((answer) => answer.stored)).toEqual([false, false, true]);
      expect(await store.has(asset.sha256, 200_000)).toBe(true);

      // A part and the call that drops its upload: the part is whole before the drop runs.
      await store.delete(asset.sha256);
      const [first] = await Promise.all([send(store, 0, 70_000), store.abandonParts(asset.sha256)]);
      expect(first).toEqual({ received: 70_000, stored: false });
      expect(await namesIn()).toEqual([]);
      expect(await faultOf(send(store, 70_000, 140_000))).toBe('offset_mismatch');
    });

    it('replaces the same bytes stored before under another media type', async () => {
      const store = media.store(STORE_A);
      await store.put(asset.sha256, 'image/png', blobOf(asset));
      await send(store, 0, 100_000);
      // The stored file stays until the upload is whole.
      expect((await store.entry(asset.sha256))?.mediaType).toBe('image/png');
      await send(store, 100_000, 200_000);
      expect(await namesIn()).toEqual([`${asset.sha256}.mp4`]);
    });

    it('leaves nothing of an upload that the storage fails', async () => {
      const store = media.store(STORE_A);
      await send(store, 0, 100_000);
      // The directory goes from under it: the last part cannot be kept under its final name.
      await rm(join(dir, STORE_A), { recursive: true, force: true });
      await expect(send(store, 100_000, 200_000)).rejects.not.toBeInstanceOf(AssetFault);
      expect(await namesIn()).toEqual([]);
      expect(await faultOf(send(store, 100_000, 200_000))).toBe('offset_mismatch');
      // The next upload of the same bytes is whole.
      await send(store, 0, 100_000);
      expect(await send(store, 100_000, 200_000)).toEqual({ received: 200_000, stored: true });
    });

    it('refuses the first part of what would leave less than the reserve free, and ends the upload before it', async () => {
      const store = media.store(STORE_A);
      const other = await contractAsset(2, 5000);
      await store.appendPart(other.sha256, 'image/png', 5000, 0, other.bytes.subarray(0, 1000));
      free = GIB + asset.bytes.length - 1;
      expect(await faultOf(send(store, 0, 80_000))).toBe('quota_exceeded');
      expect(await namesIn()).toEqual([]);
    });

    it('drops the upload in progress when the directory is closed', async () => {
      await send(media.store(STORE_A), 0, 80_000);
      await media.close();
      expect(await namesIn()).toEqual([]);
    });
  });

  describe('a read', () => {
    it('gives a Blob of a file of the largest size a manifest allows', async () => {
      // A sparse file under a final name: 2 GiB long, almost no blocks on the disk.
      const sha256 = 'a'.repeat(64);
      await mkdir(join(dir, STORE_A), { recursive: true });
      const path = join(dir, STORE_A, `${sha256}.mp4`);
      await writeFile(path, '');
      await truncate(path, ABSOLUTE.maxAssetBytes);

      const blob = await media.store(STORE_A).getBlob(sha256);
      expect(blob?.size).toBe(ABSOLUTE.maxAssetBytes);
      expect(blob?.type).toBe('video/mp4');
      const last = await blob?.slice(ABSOLUTE.maxAssetBytes - 2).arrayBuffer();
      expect(new Uint8Array(last ?? new ArrayBuffer(1))).toEqual(new Uint8Array(2));
    });
  });

  describe('the reserve', () => {
    it('estimates the bytes the stores hold, and that plus the free space less the reserve', async () => {
      const store = media.store(STORE_A);
      const first = await contractAsset(1, 5000);
      const second = await contractAsset(2, 7000);
      await store.put(first.sha256, first.mediaType, blobOf(first));
      await media.store(STORE_B).put(second.sha256, second.mediaType, blobOf(second));
      free = 3 * GIB;
      expect(await store.estimate()).toEqual({ usage: 12_000, quota: 12_000 + 2 * GIB });
      // Less free space than the reserve: nothing more may be stored, and the quota is the usage.
      free = GIB - 1;
      expect(await media.estimate()).toEqual({ usage: 12_000, quota: 12_000 });
    });

    it('refuses a write that would leave less than the reserve free, before it writes a byte', async () => {
      const store = media.store(STORE_A);
      const asset = await contractAsset(3, 5000);
      free = GIB + 4999;
      let pulled = false;
      async function* source(): AsyncGenerator<Uint8Array> {
        pulled = true;
        yield asset.bytes;
      }
      expect(await faultOf(store.write(asset.sha256, 'image/png', 5000, source()))).toBe(
        'quota_exceeded',
      );
      expect(pulled).toBe(false);
      expect(await namesIn()).toEqual([]);
      // Exactly the reserve left afterwards is allowed.
      free = GIB + 5000;
      await store.write(asset.sha256, 'image/png', 5000, source());
      expect(await store.has(asset.sha256, 5000)).toBe(true);
    });

    it('answers a full file system as quota_exceeded and leaves no file', async () => {
      // A reserve of zero and a free space the fake reports, while the write itself fails as a
      // full disk does.
      const store = media.store(STORE_A);
      const asset = await contractAsset(4, 3000);
      async function* full(): AsyncGenerator<Uint8Array> {
        yield asset.bytes.subarray(0, 1000);
        throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
      }
      expect(await faultOf(store.write(asset.sha256, 'image/png', 3000, full()))).toBe(
        'quota_exceeded',
      );
      expect(await namesIn()).toEqual([]);
    });

    it('says it cannot estimate when the file system cannot be read', async () => {
      const blind = await open({
        freeBytes: () => Promise.reject(new Error('statfs failed')),
      });
      expect(await blind.estimate()).toBeNull();
      // A write is then not held back by the reserve; a full disk still fails it.
      const asset = await contractAsset(5);
      await blind.store(STORE_A).put(asset.sha256, asset.mediaType, blobOf(asset));
      expect(await blind.store(STORE_A).has(asset.sha256, asset.bytes.length)).toBe(true);
    });

    it('reads the free space of the real file system', async () => {
      const real = await MediaDirectory.open(dir, { log: captured.log, reserveBytes: 0 });
      const estimate = await real.estimate();
      expect(estimate).not.toBeNull();
      expect(estimate?.quota).toBeGreaterThan(estimate?.usage ?? Infinity);
      const reserved = await MediaDirectory.open(dir, {
        log: captured.log,
        reserveBytes: Number.MAX_SAFE_INTEGER,
      });
      expect(await reserved.available()).toBe(0);
    });

    it('refuses a reserve that is not a whole number of bytes', async () => {
      await expect(open({ reserveBytes: -1 })).rejects.toThrow(/reserve/);
      await expect(open({ reserveBytes: 0.5 })).rejects.toThrow(/reserve/);
    });
  });

  describe('the stores of every registration', () => {
    it('lists the stores and deletes one with everything in it, leaving the others', async () => {
      const asset = await contractAsset(1);
      const storeC = assetStoreName(CONTRACT_ORG_A, CONTRACT_REGISTRATION_B);
      for (const name of [STORE_A, STORE_B, storeC]) {
        await media.store(name).put(asset.sha256, asset.mediaType, blobOf(asset));
      }
      // Anything that is not a store is neither listed nor touched.
      await mkdir(join(dir, 'lost+found'));
      await writeFile(join(dir, 'notes.txt'), 'kept');

      expect(await media.listStores()).toEqual([STORE_A, STORE_B, storeC].sort());
      await media.deleteStore(STORE_B);
      await media.deleteStore(STORE_B);
      expect(await media.listStores()).toEqual([STORE_A, storeC].sort());
      expect(await media.store(STORE_B).list()).toEqual([]);
      expect(await media.store(STORE_A).has(asset.sha256, asset.bytes.length)).toBe(true);
      expect((await readdir(dir)).sort()).toEqual(
        ['lost+found', 'notes.txt', STORE_A, storeC].sort(),
      );
      await expect(media.deleteStore('lost+found')).rejects.toThrow(AssetFault);
      await expect(media.deleteStore('..')).rejects.toThrow(AssetFault);
    });

    it('starts with no store', async () => {
      expect(await media.listStores()).toEqual([]);
      expect(await media.store(STORE_A).list()).toEqual([]);
    });
  });

  describe('at start', () => {
    it('removes every unfinished write, keeps the stored files, and says how many', async () => {
      const asset = await contractAsset(1);
      await media.store(STORE_A).put(asset.sha256, asset.mediaType, blobOf(asset));
      await mkdir(join(dir, STORE_B));
      const partials = [
        join(dir, STORE_A, `${PARTIAL_PREFIX}${asset.sha256}-0a1b2c3d4e5f`),
        join(dir, STORE_B, `${PARTIAL_PREFIX}${asset.sha256}-ffffffffffff`),
      ];
      for (const path of partials) await writeFile(path, asset.bytes.subarray(0, 10));

      await open();
      expect(await namesIn(STORE_A)).toEqual([`${asset.sha256}.png`]);
      expect(await namesIn(STORE_B)).toEqual([]);
      expect(captured.events().filter((e) => e.event === 'media_partial_removed')).toEqual([
        expect.objectContaining({ files: 2 }),
      ]);
      // Nothing of the store or the hash in the log.
      expect(captured.lines.join('')).not.toContain(asset.sha256);
      expect(captured.lines.join('')).not.toContain(CONTRACT_ORG_A);
    });

    it('makes the media directory, and puts its mode right', async () => {
      await rm(dir, { recursive: true });
      await open();
      expect((await stat(dir)).mode & 0o777).toBe(0o700);
      await rm(dir, { recursive: true });
      await mkdir(dir, { mode: 0o755 });
      await open();
      expect((await stat(dir)).mode & 0o777).toBe(0o700);
      expect(captured.names()).not.toContain('media_partial_removed');
    });
  });
});
