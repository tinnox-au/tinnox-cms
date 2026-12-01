// The contract of AssetStore (stores.ts), as one test suite that every implementation runs:
// CacheAssetStore in the browser player and FileAssetStore in the device's supervisor, the second
// also through the loopback routes (docs/linux-player-build-plan.md, step 8). A semantic the
// player relies on belongs here, so the two cannot drift.
//
// What the suite leaves to each implementation, on purpose:
// - whether `put` checks the bytes against the hash (the file store does and refuses a mismatch;
//   Cache Storage trusts the caller, which has already checked them);
// - the numbers of `estimate`, and whether it can answer at all (only their shape is checked);
// - what happens when the storage is full.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AssetStore } from './stores.ts';

/** One place an AssetStore keeps its bytes: a set of caches, a directory. */
export interface AssetStorage {
  /**
   * Opens the store of one organisation and registration on this storage. Called again after
   * `close` to stand for a restart.
   */
  open(orgId: string, registrationId: string): Promise<AssetStore>;
  /** Closes every store that `open` returned. */
  close(): Promise<void>;
  /** Removes the storage once it is closed. */
  dispose(): Promise<void>;
}

export const CONTRACT_ORG_A = '5c0f6a11-9d57-4a36-8a9e-2d1e4c7b3a03';
export const CONTRACT_ORG_B = '0a3e1f52-6c7d-4b18-9e2a-7f4d5c6b8a91';
export const CONTRACT_REGISTRATION_A = '7e0f8d55-0d0b-4d0e-8b53-0f7f2b1c2a02';
export const CONTRACT_REGISTRATION_B = '9d2c4e6f-1a3b-4c5d-8e7f-0a1b2c3d4e5f';

/** Bytes, their SHA-256 and their media type, as a manifest describes an asset. */
export interface ContractAsset {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly sha256: string;
  readonly mediaType: 'image/png' | 'image/jpeg' | 'video/mp4';
}

/** The lower-case hex SHA-256 of `bytes`, with the digest both Node and the browser have. */
export async function contractSha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** `size` bytes that differ for each `seed`, and differ within the file. */
export async function contractAsset(
  seed: number,
  size = 1000 + seed,
  mediaType: ContractAsset['mediaType'] = 'image/png',
): Promise<ContractAsset> {
  const bytes = new Uint8Array(size);
  for (let at = 0; at < size; at += 1) bytes[at] = (at * 31 + seed * 17 + (at >> 8)) & 0xff;
  return { bytes, sha256: await contractSha256(bytes), mediaType };
}

export const blobOf = (asset: ContractAsset): Blob =>
  new Blob([asset.bytes], { type: asset.mediaType });

async function bytesOf(blob: Blob | null): Promise<Uint8Array | null> {
  return blob === null ? null : new Uint8Array(await blob.arrayBuffer());
}

/** Hashes that are not 64 lower-case hex digits. */
export const CONTRACT_INVALID_HASHES: readonly string[] = [
  'ABCDEF'.padEnd(64, '0'),
  'a'.repeat(63),
  'a'.repeat(65),
  `${'a'.repeat(63)}g`,
  '',
];

/**
 * Runs the contract against one implementation. `createStorage` gives each test its own, empty
 * storage.
 */
export function describeAssetStoreContract(
  name: string,
  createStorage: () => Promise<AssetStorage>,
): void {
  describe(`AssetStore contract: ${name}`, () => {
    let storage: AssetStorage;
    let store: AssetStore;

    beforeEach(async () => {
      storage = await createStorage();
      store = await storage.open(CONTRACT_ORG_A, CONTRACT_REGISTRATION_A);
    });

    afterEach(async () => {
      await storage.close();
      await storage.dispose();
    });

    /** Closes the store and opens the same storage again, as a restart does. */
    async function restart(): Promise<void> {
      await storage.close();
      store = await storage.open(CONTRACT_ORG_A, CONTRACT_REGISTRATION_A);
    }

    it('starts empty', async () => {
      const asset = await contractAsset(1);
      expect(await store.list()).toEqual([]);
      expect(await store.has(asset.sha256, asset.bytes.length)).toBe(false);
      expect(await store.getBlob(asset.sha256)).toBeNull();
    });

    it('gives back the same bytes and media type, and keeps them across a restart', async () => {
      const image = await contractAsset(1);
      const video = await contractAsset(2, 300_000, 'video/mp4');
      await store.put(image.sha256, image.mediaType, blobOf(image));
      await store.put(video.sha256, video.mediaType, blobOf(video));

      for (const asset of [image, video]) {
        const blob = await store.getBlob(asset.sha256);
        expect(blob?.size).toBe(asset.bytes.length);
        expect(blob?.type).toBe(asset.mediaType);
        expect(await bytesOf(blob)).toEqual(asset.bytes);
      }
      await restart();
      for (const asset of [image, video]) {
        expect(await bytesOf(await store.getBlob(asset.sha256))).toEqual(asset.bytes);
        expect((await store.getBlob(asset.sha256))?.type).toBe(asset.mediaType);
      }
    });

    it('says it has an entry only with exactly the byte count asked for', async () => {
      const asset = await contractAsset(3);
      await store.put(asset.sha256, asset.mediaType, blobOf(asset));
      expect(await store.has(asset.sha256, asset.bytes.length)).toBe(true);
      expect(await store.has(asset.sha256, asset.bytes.length - 1)).toBe(false);
      expect(await store.has(asset.sha256, asset.bytes.length + 1)).toBe(false);
      expect(await store.has(asset.sha256, 0)).toBe(false);
      await restart();
      expect(await store.has(asset.sha256, asset.bytes.length)).toBe(true);
    });

    it('lists each hash once, however often it was stored', async () => {
      const first = await contractAsset(4);
      const second = await contractAsset(5);
      await store.put(first.sha256, first.mediaType, blobOf(first));
      await store.put(second.sha256, second.mediaType, blobOf(second));
      await store.put(first.sha256, first.mediaType, blobOf(first));
      expect([...(await store.list())].sort()).toEqual([first.sha256, second.sha256].sort());
      expect(await bytesOf(await store.getBlob(first.sha256))).toEqual(first.bytes);
    });

    it('deletes one entry and leaves the others, and deleting what is not there is no error', async () => {
      const kept = await contractAsset(6);
      const gone = await contractAsset(7);
      await store.put(kept.sha256, kept.mediaType, blobOf(kept));
      await store.put(gone.sha256, gone.mediaType, blobOf(gone));
      await store.delete(gone.sha256);
      await store.delete(gone.sha256);
      expect(await store.list()).toEqual([kept.sha256]);
      expect(await store.getBlob(gone.sha256)).toBeNull();
      expect(await store.has(gone.sha256, gone.bytes.length)).toBe(false);
      await restart();
      expect(await store.list()).toEqual([kept.sha256]);
      expect(await store.has(kept.sha256, kept.bytes.length)).toBe(true);
    });

    it('never shows content to the store of another organisation or registration', async () => {
      const asset = await contractAsset(8);
      await store.put(asset.sha256, asset.mediaType, blobOf(asset));
      const others = [
        await storage.open(CONTRACT_ORG_A, CONTRACT_REGISTRATION_B),
        await storage.open(CONTRACT_ORG_B, CONTRACT_REGISTRATION_A),
        await storage.open(CONTRACT_ORG_B, CONTRACT_REGISTRATION_B),
      ];
      for (const other of others) {
        expect(await other.list()).toEqual([]);
        expect(await other.has(asset.sha256, asset.bytes.length)).toBe(false);
        expect(await other.getBlob(asset.sha256)).toBeNull();
      }
      // The same hash in another store is that store's own entry: deleting it there leaves ours.
      const other = others[0];
      if (other === undefined) throw new Error('no other store');
      await other.put(asset.sha256, asset.mediaType, blobOf(asset));
      await other.delete(asset.sha256);
      expect(await store.has(asset.sha256, asset.bytes.length)).toBe(true);
      expect(await other.has(asset.sha256, asset.bytes.length)).toBe(false);
    });

    it('refuses a hash that is not 64 lower-case hex digits, and stores nothing', async () => {
      const asset = await contractAsset(9);
      for (const hash of CONTRACT_INVALID_HASHES) {
        await expect(store.put(hash, asset.mediaType, blobOf(asset)), hash).rejects.toThrow();
        await expect(store.has(hash, asset.bytes.length), hash).rejects.toThrow();
        await expect(store.getBlob(hash), hash).rejects.toThrow();
        await expect(store.delete(hash), hash).rejects.toThrow();
      }
      expect(await store.list()).toEqual([]);
    });

    it('estimates whole, non-negative numbers, or says it cannot', async () => {
      const estimate = await store.estimate();
      if (estimate === null) return;
      expect(Number.isSafeInteger(estimate.usage) && estimate.usage >= 0).toBe(true);
      expect(Number.isSafeInteger(estimate.quota) && estimate.quota >= 0).toBe(true);
    });
  });
}
