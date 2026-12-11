// The file operations of the update code (docs/linux-player-update-design.md, sections 6 and 10).
// Staging (stage.ts) reaches the disk only through `FileOps`, so a test can put a recording layer
// in its place (fs-ops.test-support.ts) that keeps what each operation left in the page cache and
// what it left on the storage, and rebuilds the disk a power cut at any point would leave. The
// durability model is written down there.
//
// The set is small on purpose, and each function is one system call or close to it: a write, a
// sync, a rename. What staging needs on top (removing a tree, making a directory once) is built
// here from them, so the recording layer sees every step. Reads go through it too, but change
// nothing; the whole-tree check (tree-check.ts) reads the disk on its own, as the launcher does.
//
// Every file is opened with O_NOFOLLOW: a link put in place of a file of the update directory is
// refused, never written through.
import { constants } from 'node:fs';
import {
  chmod,
  link,
  lstat,
  mkdir,
  open,
  readdir,
  rename,
  rmdir,
  statfs,
  unlink,
  type FileHandle,
} from 'node:fs/promises';
import { join } from 'node:path';
import { errorCode } from './release.ts';

/** What `lstat` says about a name: links are not followed. */
export interface EntryInfo {
  readonly kind: 'file' | 'directory' | 'other';
  readonly size: number;
  /** The inode, so a file reached under two names is counted once. */
  readonly ino: number;
}

export interface FileOps {
  /** Makes a new file holding `bytes`, with `mode`. Fails when the name exists. Not synced. */
  createFile(path: string, bytes: Uint8Array, mode: number): Promise<void>;
  /** Appends `bytes` to an existing file. Not synced. */
  append(path: string, bytes: Uint8Array): Promise<void>;
  /** Cuts a file to `length` bytes. Not synced. */
  truncate(path: string, length: number): Promise<void>;
  /** Up to `length` bytes from `position`; fewer at the end of the file. */
  read(path: string, position: number, length: number): Promise<Buffer>;
  /** fsync of a file: its data and size are on the storage. Not its name. */
  syncFile(path: string): Promise<void>;
  /** fsync of a directory: the names in it (a new file, a rename, a link, a removal). */
  syncDirectory(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  link(existing: string, path: string): Promise<void>;
  /** Makes one directory; fails when the name exists. */
  mkdir(path: string, mode: number): Promise<void>;
  unlink(path: string): Promise<void>;
  rmdir(path: string): Promise<void>;
  chmod(path: string, mode: number): Promise<void>;
  readdir(path: string): Promise<string[]>;
  lstat(path: string): Promise<EntryInfo>;
  /** The bytes an unprivileged process may still write on the file system that holds `path`. */
  freeBytes(path: string): Promise<number>;
}

const WRITE_FLAGS = constants.O_WRONLY | constants.O_NOFOLLOW;
const CREATE_FLAGS = WRITE_FLAGS | constants.O_CREAT | constants.O_EXCL;
const APPEND_FLAGS = WRITE_FLAGS | constants.O_APPEND;
// O_NONBLOCK: the open of a named pipe put where a file was returns at once, and the positioned
// read then fails (ESPIPE), where a blocking open would wait for a writer for ever. It changes
// nothing for a regular file.
const READ_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

/** Opens `path`, runs `use` and closes it, also when `use` throws. */
async function withFile<T>(
  path: string,
  flags: number,
  use: (handle: FileHandle) => Promise<T>,
  mode?: number,
): Promise<T> {
  const handle = await open(path, flags, mode);
  try {
    return await use(handle);
  } finally {
    await handle.close();
  }
}

/** The disk itself, through node:fs/promises. */
export const realFileOps: FileOps = {
  createFile: (path, bytes, mode) =>
    withFile(
      path,
      CREATE_FLAGS,
      async (handle) => {
        // The mode given to open is cut by the umask; chmod sets it as asked.
        await handle.chmod(mode);
        await handle.writeFile(bytes);
      },
      mode,
    ),
  append: (path, bytes) =>
    withFile(path, APPEND_FLAGS, async (handle) => {
      await handle.writeFile(bytes);
    }),
  truncate: (path, length) => withFile(path, WRITE_FLAGS, (handle) => handle.truncate(length)),
  read: (path, position, length) =>
    withFile(path, READ_FLAGS, async (handle) => {
      const buffer = Buffer.alloc(length);
      let total = 0;
      while (total < length) {
        const { bytesRead } = await handle.read(buffer, total, length - total, position + total);
        if (bytesRead === 0) break;
        total += bytesRead;
      }
      return buffer.subarray(0, total);
    }),
  // fsync through a read-only descriptor syncs the file on Linux, as on macOS.
  syncFile: (path) => withFile(path, READ_FLAGS, (handle) => handle.sync()),
  syncDirectory: (path) => withFile(path, constants.O_RDONLY, (handle) => handle.sync()),
  rename: (from, to) => rename(from, to),
  link: (existing, path) => link(existing, path),
  mkdir: async (path, mode) => {
    await mkdir(path, { mode });
    await chmod(path, mode);
  },
  unlink: (path) => unlink(path),
  rmdir: (path) => rmdir(path),
  chmod: (path, mode) => chmod(path, mode),
  readdir: (path) => readdir(path),
  lstat: async (path) => {
    const info = await lstat(path);
    return {
      kind: info.isFile() ? 'file' : info.isDirectory() ? 'directory' : 'other',
      size: info.size,
      ino: info.ino,
    };
  },
  freeBytes: async (path) => {
    const stats = await statfs(path);
    // What an unprivileged process may use, not what root could (as file-asset-store.ts).
    return stats.bavail * stats.bsize;
  },
};

// ---------------------------------------------------------------------------------------------
// Helpers built from the operations above.

/** Runs `run`; a missing name (ENOENT) is no error. */
export async function unlessMissing(run: () => Promise<unknown>): Promise<void> {
  try {
    await run();
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') throw error;
  }
}

/** lstat, or null when the name does not exist. */
export async function entryOf(fs: FileOps, path: string): Promise<EntryInfo | null> {
  try {
    return await fs.lstat(path);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null;
    throw error;
  }
}

/**
 * Removes a tree, links not followed. A release's files are read-only and its directories may be
 * too, so each directory is made writable for its owner before its entries go. A name that goes
 * missing on the way is no error: the launcher may be removing the same leftover at its start.
 * Nothing is synced: a tree that comes back after a power cut is a leftover again, and removed
 * again.
 */
export async function removeTree(fs: FileOps, path: string): Promise<void> {
  const entry = await entryOf(fs, path);
  if (entry === null) return;
  if (entry.kind !== 'directory') {
    await unlessMissing(() => fs.unlink(path));
    return;
  }
  let names: string[];
  try {
    await fs.chmod(path, 0o700);
    names = await fs.readdir(path);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return;
    throw error;
  }
  for (const name of names) await removeTree(fs, join(path, name));
  await unlessMissing(() => fs.rmdir(path));
}
