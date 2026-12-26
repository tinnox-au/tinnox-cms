// The device's media files (docs/linux-player-build-plan.md, sections 2.3 and 2.4): the AssetStore
// of @tinnox/player-state over plain files, one directory per organisation and registration, one
// file per SHA-256. The contract suite of @tinnox/player-state/testing runs against this and the
// browser's CacheAssetStore.
//
// The layout, under the media directory (MEDIA_DIR_NAME in the data directory):
//
//   <orgId>_<registrationId>/            one store (assetStoreName of @tinnox/player-state)
//     <sha256>.<png|jpg|mp4|json>        the bytes, read-only, named by their hash and media type
//                                        (json: a map's public document, from stored-state level 3)
//     .partial-<sha256>-<random>         a write or an upload in parts in progress; never read
//
// The media type is part of the file's name, so the bytes and their type arrive under the final
// name in one rename and can never be found apart.
//
// A write is safe to stop at any point: the bytes go to a temporary name in the store's own
// directory while they are hashed and counted; only when the count and the hash both match what
// was declared is the file synced, renamed to its final name and the directory synced. A mismatch,
// a failed write or a transfer that stops removes the temporary file at once, and the start of the
// next process removes any that a stopped process left. So a name that is not temporary only ever
// holds the whole, checked bytes.
//
// An asset may also arrive in parts, each its own request (appendPart): the device player sends a
// download on as it comes, so that the page never holds a file whole. The parts go to the same
// kind of temporary file and through the same hash, and the part that completes the declared
// count is kept by the same check, sync and rename. The device has one such upload in progress
// at a time (MediaDirectory holds it): a part at offset 0 begins one in place of any other, so an
// upload the player gave up leaves at most one temporary file, until the next upload or start.
//
// Content never crosses an organisation or a registration: a store reads and writes its own
// directory only, and the player removes the stores of every other registration (MediaDirectory
// lists and deletes them; step 9 calls it at start and on pairing, as the browser player does with
// its caches).
import { createHash, randomBytes, type Hash } from 'node:crypto';
import { openAsBlob, type ReadStream } from 'node:fs';
import {
  chmod,
  mkdir,
  open,
  readdir,
  rename,
  rm,
  stat,
  statfs,
  type FileHandle,
} from 'node:fs/promises';
import { join } from 'node:path';
import type { AssetStore, StorageEstimate } from '@tinnox/player-state';
import { MAP_FILE_MEDIA_TYPE } from '@tinnox/contracts';
import {
  ASSET_MEDIA_TYPES,
  ASSET_STORE_NAME_PATTERN,
  SHA256_PATTERN,
  type AssetErrorCode,
} from '@tinnox/player-state/asset-routes';
import type { Log } from './log.ts';
import { STATE_WRITES } from './update/state-level.ts';

/** The directory of the media stores, inside the supervisor's data directory. */
export const MEDIA_DIR_NAME = 'media';

/** The start of the name of a write in progress. No final name starts with a dot. */
export const PARTIAL_PREFIX = '.partial-';

const DIRECTORY_MODE = 0o700;
const FILE_MODE = 0o600;
/** A final file is never written again: a later put of the same hash replaces it whole. */
const STORED_MODE = 0o400;

type AssetMediaType = (typeof ASSET_MEDIA_TYPES)[number];

/** The extension of each media type a store keeps; the name of a stored file ends with one. */
const EXTENSION: Readonly<Record<AssetMediaType, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'video/mp4': 'mp4',
  'application/json': 'json',
};
const MEDIA_TYPE_OF: ReadonlyMap<string, AssetMediaType> = new Map(
  ASSET_MEDIA_TYPES.map((type) => [EXTENSION[type], type]),
);
const STORED_NAME = /^([0-9a-f]{64})\.([a-z0-9]+)$/;

const isMediaType = (value: string): value is AssetMediaType =>
  ASSET_MEDIA_TYPES.some((type) => type === value);

/** The stored-state level from which a store keeps a map's document (design 7.3). */
const MAP_LEVEL = 3;

/**
 * The type of a file a store may write at stored-state level `writes`: every type it reads, but
 * a map only from level 3, which the release that first reads that level does not yet write.
 */
function writableType(value: string, writes: number): AssetMediaType {
  if (!isMediaType(value) || (value === MAP_FILE_MEDIA_TYPE && writes < MAP_LEVEL)) {
    throw new AssetFault('invalid_request', 'not a media type a store keeps');
  }
  return value;
}

/** The final name of a hash in a store's directory `dir`. */
const storedPath = (dir: string, sha256: string, mediaType: AssetMediaType): string =>
  join(dir, `${sha256}.${EXTENSION[mediaType]}`);

/** The codes a store raises; asset-routes.ts answers each with the status ASSET_ERROR gives it. */
export type AssetFaultCode = Exclude<AssetErrorCode, 'not_found' | 'range_not_satisfiable'>;

/** A write or a call the store refuses. Anything else it throws is a failure of the storage. */
export class AssetFault extends Error {
  override readonly name = 'AssetFault';
  readonly code: AssetFaultCode;
  constructor(code: AssetFaultCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.code = code;
  }
}

function checkHash(sha256: string): void {
  if (!SHA256_PATTERN.test(sha256)) {
    throw new AssetFault('invalid_request', 'a SHA-256 is 64 lower-case hex digits');
  }
}

function checkStoreName(name: string): void {
  if (!ASSET_STORE_NAME_PATTERN.test(name)) {
    throw new AssetFault('invalid_request', 'a store is named by two lower-case UUIDs');
  }
}

const codeOf = (error: unknown): unknown =>
  error instanceof Error && 'code' in error ? error.code : undefined;

/** Runs `action`, and treats a missing file or directory as done. */
async function ignoreMissing(action: Promise<unknown>): Promise<void> {
  try {
    await action;
  } catch (error) {
    if (codeOf(error) !== 'ENOENT') throw error;
  }
}

async function syncDirectory(dir: string): Promise<void> {
  const handle = await open(dir, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** Writes all of `chunk`: a write to a file may take fewer bytes than it is given. */
async function writeAll(handle: FileHandle, chunk: Uint8Array): Promise<void> {
  let offset = 0;
  while (offset < chunk.length) {
    const { bytesWritten } = await handle.write(chunk, offset, chunk.length - offset);
    offset += bytesWritten;
  }
}

/**
 * Keeps the temporary file `temp`, whose bytes all went through `hash`, as the stored file of
 * `sha256` in `dir`: only if the hash is that one, and then synced, renamed and the directory
 * synced. Closes `handle` on the way; the caller removes `temp` when this throws.
 */
async function keep(
  dir: string,
  temp: string,
  handle: FileHandle,
  hash: Hash,
  sha256: string,
  mediaType: AssetMediaType,
): Promise<void> {
  if (hash.digest('hex') !== sha256) {
    throw new AssetFault('hash_mismatch', 'the bytes do not have the SHA-256 they were sent as');
  }
  await handle.chmod(STORED_MODE);
  // fsync: on Linux this also asks the device to flush its cache.
  await handle.sync();
  await handle.close();

  await rename(temp, storedPath(dir, sha256, mediaType));
  // The same bytes stored before under another media type: the name just written replaces it.
  for (const other of ASSET_MEDIA_TYPES) {
    if (other !== mediaType) await ignoreMissing(rm(storedPath(dir, sha256, other)));
  }
  await syncDirectory(dir);
}

/** A failure of the file system that means it is full. */
const isFull = (error: unknown): boolean =>
  codeOf(error) === 'ENOSPC' || codeOf(error) === 'EDQUOT';

/** An upload in parts in progress: its temporary file and what has gone into it so far. */
interface PartsUpload {
  /** The directory of the store it is for. */
  readonly dir: string;
  readonly sha256: string;
  readonly mediaType: AssetMediaType;
  /** The byte count declared for the whole asset. */
  readonly bytes: number;
  readonly temp: string;
  readonly handle: FileHandle;
  readonly hash: Hash;
  /** The bytes appended so far. */
  count: number;
  parts: number;
}

/**
 * The one upload in parts the device has in progress, or none. Every call that reads or changes
 * it runs through `run`, one at a time and in the order it arrived: a part and the call that
 * drops its upload never interleave.
 */
class PartsSlot {
  current: PartsUpload | null = null;
  #last: Promise<unknown> = Promise.resolve();

  run<T>(action: () => Promise<T>): Promise<T> {
    const next = this.#last.then(action, action);
    this.#last = next.catch(() => undefined);
    return next;
  }

  /** Ends the upload in progress, if `mine` says it is the one meant, and removes its file. */
  async drop(mine: (upload: PartsUpload) => boolean = () => true): Promise<void> {
    const upload = this.current;
    if (upload === null || !mine(upload)) return;
    this.current = null;
    await upload.handle.close().catch(() => undefined);
    await rm(upload.temp, { force: true }).catch(() => undefined);
  }
}

/** A stored file opened for reading. The caller closes it, or hands its stream on. */
export interface OpenedAsset {
  readonly size: number;
  readonly mediaType: AssetMediaType;
  /** The bytes from `start` to `end`, both included; the stream closes the file when it ends. */
  stream(start: number, end: number): ReadStream;
  close(): Promise<void>;
}

/** What a store needs from the media directory: how many bytes it may still use. */
interface Space {
  /** The free space of the file system less the reserve; null when it cannot be read. */
  available(): Promise<number | null>;
  estimate(): Promise<StorageEstimate | null>;
  /** The device's one upload in parts. */
  readonly parts: PartsSlot;
  readonly log: Log;
  /** The stored-state level this release writes. */
  readonly stateWrites: number;
}

/** The media of one organisation and registration, in one directory. */
export class FileAssetStore implements AssetStore {
  readonly #dir: string;
  readonly #space: Space;

  /** Use MediaDirectory.store. */
  constructor(dir: string, space: Space) {
    this.#dir = dir;
    this.#space = space;
  }

  #path(sha256: string, mediaType: AssetMediaType): string {
    return storedPath(this.#dir, sha256, mediaType);
  }

  /** The stored file of a hash, with its media type, or null. */
  async #find(sha256: string): Promise<{ path: string; mediaType: AssetMediaType } | null> {
    checkHash(sha256);
    for (const mediaType of ASSET_MEDIA_TYPES) {
      const path = this.#path(sha256, mediaType);
      try {
        if ((await stat(path)).isFile()) return { path, mediaType };
      } catch (error) {
        if (codeOf(error) !== 'ENOENT' && codeOf(error) !== 'ENOTDIR') throw error;
      }
    }
    return null;
  }

  /** The byte count and media type of a stored hash, or null when it is not stored. */
  async entry(sha256: string): Promise<{ bytes: number; mediaType: AssetMediaType } | null> {
    const found = await this.#find(sha256);
    if (found === null) return null;
    try {
      return { bytes: (await stat(found.path)).size, mediaType: found.mediaType };
    } catch (error) {
      // Deleted between the two looks.
      if (codeOf(error) === 'ENOENT') return null;
      throw error;
    }
  }

  async has(sha256: string, bytes: number): Promise<boolean> {
    return (await this.entry(sha256))?.bytes === bytes;
  }

  /**
   * Stores `source` under `sha256`, after checking that it has exactly `bytes` bytes and that its
   * SHA-256 is `sha256`. On any failure, nothing is left under a final name and the temporary
   * file is removed.
   *
   * Throws AssetFault `invalid_request`, `length_mismatch`, `hash_mismatch` or `quota_exceeded`;
   * any other error is a failure of the storage, or of `source` (a transfer that stopped).
   */
  async write(
    sha256: string,
    mediaType: string,
    bytes: number,
    source: AsyncIterable<Uint8Array>,
  ): Promise<void> {
    checkHash(sha256);
    const type = writableType(mediaType, this.#space.stateWrites);
    if (!Number.isSafeInteger(bytes) || bytes < 0) {
      throw new AssetFault('invalid_request', 'a byte count is a whole number');
    }
    const available = await this.#space.available();
    if (available !== null && bytes > available) {
      throw new AssetFault('quota_exceeded', 'storing this would leave less than the reserve free');
    }

    await mkdir(this.#dir, { recursive: true, mode: DIRECTORY_MODE });
    const temp = join(this.#dir, `${PARTIAL_PREFIX}${sha256}-${randomBytes(6).toString('hex')}`);
    let handle: FileHandle | null = null;
    try {
      handle = await open(temp, 'wx', FILE_MODE);
      const hash = createHash('sha256');
      let count = 0;
      for await (const chunk of source) {
        count += chunk.length;
        // Stop at the first byte too many: nothing past the declared count reaches the storage.
        if (count > bytes) throw new AssetFault('length_mismatch', 'more bytes than declared');
        hash.update(chunk);
        await writeAll(handle, chunk);
      }
      if (count !== bytes) throw new AssetFault('length_mismatch', 'fewer bytes than declared');
      await keep(this.#dir, temp, handle, hash, sha256, type);
    } catch (error) {
      // Closed already when keep got that far: closing again fails, and that is ignored.
      await handle?.close().catch(() => undefined);
      await rm(temp, { force: true }).catch(() => undefined);
      if (isFull(error)) {
        throw new AssetFault('quota_exceeded', 'the file system is full', { cause: error });
      }
      throw error;
    }
  }

  /**
   * Takes `part`, the bytes of the asset `sha256` from position `offset` on, of an asset that
   * arrives in parts and has `bytes` bytes in all (the top of this file). A part at offset 0
   * begins an upload, in place of any other the device has in progress. The part that completes
   * the count stores the asset, if its SHA-256 is `sha256`, and is answered `stored: true`.
   *
   * Throws AssetFault `invalid_request`, `quota_exceeded`, `offset_mismatch` (nothing changed),
   * `length_mismatch` (the part would pass the count; nothing changed) or `hash_mismatch`. After
   * `hash_mismatch`, `quota_exceeded` or any failure of the storage, nothing is left of the upload.
   */
  async appendPart(
    sha256: string,
    mediaType: string,
    bytes: number,
    offset: number,
    part: Uint8Array,
  ): Promise<{ received: number; stored: boolean }> {
    checkHash(sha256);
    const type = writableType(mediaType, this.#space.stateWrites);
    if (!Number.isSafeInteger(bytes) || bytes < 1) {
      throw new AssetFault('invalid_request', 'a byte count is a whole number');
    }
    if (!Number.isSafeInteger(offset) || offset < 0) {
      throw new AssetFault('invalid_request', 'an offset is a whole number');
    }
    if (part.length === 0) throw new AssetFault('invalid_request', 'a part has at least one byte');
    if (offset + part.length > bytes) {
      throw new AssetFault('length_mismatch', 'more bytes than declared');
    }
    const slot = this.#space.parts;
    return slot.run(async () => {
      let upload: PartsUpload;
      if (offset === 0) {
        await slot.drop();
        const available = await this.#space.available();
        if (available !== null && bytes > available) {
          throw new AssetFault(
            'quota_exceeded',
            'storing this would leave less than the reserve free',
          );
        }
        await mkdir(this.#dir, { recursive: true, mode: DIRECTORY_MODE });
        const temp = join(
          this.#dir,
          `${PARTIAL_PREFIX}${sha256}-${randomBytes(6).toString('hex')}`,
        );
        upload = {
          dir: this.#dir,
          sha256,
          mediaType: type,
          bytes,
          temp,
          handle: await open(temp, 'wx', FILE_MODE),
          hash: createHash('sha256'),
          count: 0,
          parts: 0,
        };
        slot.current = upload;
      } else {
        const current = slot.current;
        if (
          current === null ||
          current.dir !== this.#dir ||
          current.sha256 !== sha256 ||
          current.mediaType !== type ||
          current.bytes !== bytes ||
          current.count !== offset
        ) {
          throw new AssetFault('offset_mismatch', 'the part does not continue an upload');
        }
        upload = current;
      }
      try {
        upload.hash.update(part);
        await writeAll(upload.handle, part);
        upload.count += part.length;
        upload.parts += 1;
        if (upload.count < bytes) return { received: upload.count, stored: false };
        // Complete: from here it is kept under its final name, or nothing of it is left.
        slot.current = null;
        await keep(this.#dir, upload.temp, upload.handle, upload.hash, sha256, type);
        // Parts write no request line when they go well (asset-routes.ts): this is the one line.
        this.#space.log('media_parts_stored', { bytes, parts: upload.parts });
        return { received: bytes, stored: true };
      } catch (error) {
        if (slot.current === upload) slot.current = null;
        await upload.handle.close().catch(() => undefined);
        await rm(upload.temp, { force: true }).catch(() => undefined);
        if (isFull(error)) {
          throw new AssetFault('quota_exceeded', 'the file system is full', { cause: error });
        }
        throw error;
      }
    });
  }

  /** Drops the upload in parts of `sha256` into this store, if one is in progress. */
  async abandonParts(sha256: string): Promise<void> {
    checkHash(sha256);
    const slot = this.#space.parts;
    await slot.run(() =>
      slot.drop((upload) => upload.dir === this.#dir && upload.sha256 === sha256),
    );
  }

  /** AssetStore.put: `blob` is stored under `sha256` only if its bytes have that hash. */
  async put(sha256: string, mediaType: string, blob: Blob): Promise<void> {
    await this.write(sha256, mediaType, blob.size, blob.stream());
  }

  /** Opens a stored hash for reading, or null when it is not stored. */
  async openRead(sha256: string): Promise<OpenedAsset | null> {
    const found = await this.#find(sha256);
    if (found === null) return null;
    let handle: FileHandle;
    try {
      handle = await open(found.path, 'r');
    } catch (error) {
      if (codeOf(error) === 'ENOENT') return null;
      throw error;
    }
    try {
      // The size of what was opened: a delete meanwhile does not change it.
      const { size } = await handle.stat();
      return {
        size,
        mediaType: found.mediaType,
        stream: (start, end) => handle.createReadStream({ start, end, autoClose: true }),
        close: () => handle.close(),
      };
    } catch (error) {
      await handle.close().catch(() => undefined);
      throw error;
    }
  }

  /**
   * AssetStore.getBlob. The Blob reads the file when its bytes are read, not now: a file of the
   * largest size a manifest allows (2 GiB) is past what Node reads into memory in one call. The
   * device player reads over HTTP (openRead); this serves the contract suite and the process.
   */
  async getBlob(sha256: string): Promise<Blob | null> {
    const found = await this.#find(sha256);
    if (found === null) return null;
    try {
      return await openAsBlob(found.path, { type: found.mediaType });
    } catch (error) {
      // openAsBlob does not give ENOENT for a missing file, so look again: a file deleted since
      // the first look is an absent asset, not an error.
      if ((await this.#find(sha256)) === null) return null;
      throw error;
    }
  }

  async list(): Promise<string[]> {
    let names: string[];
    try {
      names = await readdir(this.#dir);
    } catch (error) {
      if (codeOf(error) === 'ENOENT') return [];
      throw error;
    }
    const hashes = new Set<string>();
    for (const name of names) {
      const match = STORED_NAME.exec(name);
      if (match?.[1] !== undefined && MEDIA_TYPE_OF.has(match[2] ?? '')) hashes.add(match[1]);
    }
    return [...hashes].sort();
  }

  async delete(sha256: string): Promise<void> {
    checkHash(sha256);
    // Not synced: a delete that a power cut undoes leaves whole, checked bytes, which the player
    // deletes again when it next cleans up.
    for (const mediaType of ASSET_MEDIA_TYPES) {
      await ignoreMissing(rm(this.#path(sha256, mediaType)));
    }
  }

  /** The estimate of the whole media directory, as the browser's covers the whole origin. */
  async estimate(): Promise<StorageEstimate | null> {
    return this.#space.estimate();
  }
}

export interface MediaDirectoryOptions {
  readonly log: Log;
  /** The free space the stores must leave on the file system, in bytes. */
  readonly reserveBytes: number;
  /** The free space of the file system that holds `dir`; statfs unless a test names another. */
  readonly freeBytes?: (dir: string) => Promise<number>;
  /**
   * The stored-state level this release writes: STATE_WRITES unless a test names another. A map
   * is kept from level 3 on (writableType).
   */
  readonly stateWrites?: number;
}

async function statfsFree(dir: string): Promise<number> {
  const stats = await statfs(dir);
  // What an unprivileged process may use, not what root could.
  return stats.bavail * stats.bsize;
}

/** Every store of the device, under one directory. */
export class MediaDirectory implements Space {
  readonly #dir: string;
  readonly #reserve: number;
  readonly #freeBytes: (dir: string) => Promise<number>;
  /** The device's one upload in parts (FileAssetStore.appendPart). */
  readonly parts = new PartsSlot();
  readonly log: Log;
  readonly stateWrites: number;

  private constructor(dir: string, options: MediaDirectoryOptions) {
    this.#dir = dir;
    this.log = options.log;
    this.stateWrites = options.stateWrites ?? STATE_WRITES;
    this.#reserve = options.reserveBytes;
    this.#freeBytes = options.freeBytes ?? statfsFree;
  }

  /**
   * Opens the media directory, making it if it is missing, and removes every write that a
   * stopped process left unfinished. Only one process may open it: main.ts opens it once it
   * holds the loopback port, as it does the state file.
   */
  static async open(dir: string, options: MediaDirectoryOptions): Promise<MediaDirectory> {
    if (!Number.isSafeInteger(options.reserveBytes) || options.reserveBytes < 0) {
      throw new Error('the reserve is a whole number of bytes');
    }
    await mkdir(dir, { recursive: true, mode: DIRECTORY_MODE });
    await chmod(dir, DIRECTORY_MODE);
    const media = new MediaDirectory(dir, options);
    let removed = 0;
    for (const store of await media.listStores()) {
      const storeDir = join(dir, store);
      for (const name of await readdir(storeDir)) {
        if (!name.startsWith(PARTIAL_PREFIX)) continue;
        await rm(join(storeDir, name), { force: true });
        removed += 1;
      }
    }
    if (removed > 0) options.log('media_partial_removed', { files: removed });
    return media;
  }

  /**
   * Ends the upload in parts in progress, if there is one, and removes its file. A process that
   * stops need not call it: what it leaves is removed when the directory is next opened.
   */
  async close(): Promise<void> {
    await this.parts.run(() => this.parts.drop());
  }

  /** The store of one organisation and registration. Its directory is made by its first write. */
  store(name: string): FileAssetStore {
    checkStoreName(name);
    return new FileAssetStore(join(this.#dir, name), this);
  }

  /** The names of the stores on the device, of every registration. Anything else is left alone. */
  async listStores(): Promise<string[]> {
    const stores: string[] = [];
    for (const entry of await readdir(this.#dir, { withFileTypes: true })) {
      if (entry.isDirectory() && ASSET_STORE_NAME_PATTERN.test(entry.name)) stores.push(entry.name);
    }
    return stores.sort();
  }

  /** Removes a store and everything in it; nothing happens when there is none. */
  async deleteStore(name: string): Promise<void> {
    checkStoreName(name);
    const storeDir = join(this.#dir, name);
    // An upload in parts into this store ends with it: no later part may write into a directory
    // that is gone, or make it again.
    await this.parts.run(async () => {
      await this.parts.drop((upload) => upload.dir === storeDir);
      await rm(storeDir, { recursive: true, force: true });
    });
  }

  /** The bytes of every file under the stores, a write in progress too. */
  async #usage(): Promise<number> {
    let usage = 0;
    for (const store of await this.listStores()) {
      const storeDir = join(this.#dir, store);
      let names: string[];
      try {
        names = await readdir(storeDir);
      } catch (error) {
        if (codeOf(error) === 'ENOENT') continue;
        throw error;
      }
      for (const name of names) {
        try {
          usage += (await stat(join(storeDir, name))).size;
        } catch (error) {
          if (codeOf(error) !== 'ENOENT') throw error;
        }
      }
    }
    return usage;
  }

  async available(): Promise<number | null> {
    try {
      return Math.max(0, (await this.#freeBytes(this.#dir)) - this.#reserve);
    } catch {
      return null;
    }
  }

  /**
   * `usage` is what the stores hold; `quota` is that plus the free space less the reserve, so
   * `quota - usage` is what a new write may still use. Null when the file system cannot say.
   */
  async estimate(): Promise<StorageEstimate | null> {
    const available = await this.available();
    if (available === null) return null;
    const usage = await this.#usage();
    return { usage, quota: usage + available };
  }
}
