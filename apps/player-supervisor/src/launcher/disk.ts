// What the launcher does on the data partition besides the selection and the marks
// (docs/linux-player-update-design.md, sections 2 and 6): the mount check, the directories it
// needs, the `.trash-*` and `.staging-*` leftovers, and moving a release directory to the trash.
import { randomBytes } from 'node:crypto';
import { chmod, lstat, mkdir, readdir, readFile, rename, rmdir, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { syncDirectory } from '../update/selection-files.ts';

/** The system error code of an error (ENOENT, EACCES), or null. */
export const errorCode = (error: unknown): string | null =>
  error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : null;

// ---------------------------------------------------------------------------------------------
// The mount check (design section 2, step 1; section 12).

export type MountVerdict =
  | { readonly kind: 'safe' }
  /** `type` is the file system's name as the kernel gives it, a short word. */
  | {
      readonly kind: 'unsafe';
      readonly reason: 'not_ext4' | 'data_writeback' | 'no_barrier';
      readonly type: string;
    }
  | { readonly kind: 'unknown'; readonly reason: 'unreadable' | 'no_mount' };

/** A field of /proc/self/mounts with its octal escapes (`\040` for a space) undone. */
const unescapeField = (field: string): string =>
  field.replace(/\\([0-7]{3})/g, (_, octal: string) => String.fromCharCode(parseInt(octal, 8)));

const KERNEL_WORD = /^[a-z0-9._-]{1,32}$/;

/**
 * What the mount table says about the file system that holds `path`: the entry with the longest
 * mount point that contains it, the last one when several are mounted on one point. Safe is ext4
 * with ordered (or journalled) data and barriers on. The kernel may leave `data=ordered` out of
 * the table, as it is the default, so only `data=writeback` counts against it (unverified on the
 * Pi's kernel).
 */
export function mountVerdict(table: string, path: string): MountVerdict {
  let best: { point: string; type: string; options: readonly string[] } | null = null;
  for (const line of table.split('\n')) {
    const fields = line.split(' ');
    if (fields.length < 4) continue;
    const point = unescapeField(fields[1] ?? '');
    const contains =
      point === '/' || path === point || path.startsWith(point.endsWith('/') ? point : `${point}/`);
    if (!contains || (best !== null && point.length < best.point.length)) continue;
    best = { point, type: fields[2] ?? '', options: (fields[3] ?? '').split(',') };
  }
  if (best === null) return { kind: 'unknown', reason: 'no_mount' };
  const type = KERNEL_WORD.test(best.type) ? best.type : 'unknown';
  if (best.type !== 'ext4') return { kind: 'unsafe', reason: 'not_ext4', type };
  if (best.options.includes('data=writeback')) {
    return { kind: 'unsafe', reason: 'data_writeback', type };
  }
  if (best.options.includes('nobarrier') || best.options.includes('barrier=0')) {
    return { kind: 'unsafe', reason: 'no_barrier', type };
  }
  return { kind: 'safe' };
}

/** The mount table holds one line per mount; far below this on a device. */
const MOUNTS_MAX_BYTES = 1024 * 1024;

/** Reads the mount table (Linux only; macOS has none) and judges the data partition. */
export async function checkDataMount(dataRoot: string, mounts: string): Promise<MountVerdict> {
  let table: string;
  try {
    // A /proc file reports size 0, so the size is known only once it is read.
    table = (await readFile(mounts, 'utf8')).slice(0, MOUNTS_MAX_BYTES);
  } catch {
    return { kind: 'unknown', reason: 'unreadable' };
  }
  return mountVerdict(table, dataRoot);
}

// ---------------------------------------------------------------------------------------------
// Directories.

/**
 * Makes a directory of the data partition with mode 0700 when it is missing (its parent must
 * exist), and syncs the parent then. Throws when something else is in its place, a link included.
 */
export async function ensureDirectory(path: string): Promise<void> {
  let made = true;
  try {
    await mkdir(path, { mode: 0o700 });
  } catch (error) {
    if (errorCode(error) !== 'EEXIST') throw error;
    made = false;
  }
  if (!(await lstat(path)).isDirectory()) throw new Error('a data directory is not a directory');
  if (made) await syncDirectory(dirname(path));
}

// ---------------------------------------------------------------------------------------------
// Leftovers and the trash (design section 6: a directory leaves releases/ in two moves).

const LEFTOVER = /^\.(trash|staging)-/;
const TRASH_PREFIX = '.trash-';

/** The `.trash-*` and `.staging-*` names in releases/ now. */
export async function listLeftovers(releasesDir: string): Promise<string[]> {
  const names = await readdir(releasesDir);
  return names.filter((name) => LEFTOVER.test(name)).map((name) => join(releasesDir, name));
}

/**
 * Removes a tree, links not followed. A release's files are read-only and its directories may be
 * too, so each directory is made writable for its owner before its entries go: otherwise one
 * left 0555 would sit on the partition for good. A missing path is no error.
 */
export async function removeTree(path: string): Promise<void> {
  let info;
  try {
    info = await lstat(path);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return;
    throw error;
  }
  if (!info.isDirectory()) {
    await unlink(path).catch((error: unknown) => {
      if (errorCode(error) !== 'ENOENT') throw error;
    });
    return;
  }
  await chmod(path, 0o700);
  for (const name of await readdir(path)) await removeTree(join(path, name));
  await rmdir(path).catch((error: unknown) => {
    if (errorCode(error) !== 'ENOENT') throw error;
  });
}

/**
 * Renames a release directory to `.trash-<random>` and syncs releases/. Returns the new path, or
 * null when the directory is already gone.
 */
export async function moveToTrash(releasesDir: string, name: string): Promise<string | null> {
  const trash = join(releasesDir, `${TRASH_PREFIX}${randomBytes(8).toString('hex')}`);
  try {
    await rename(join(releasesDir, name), trash);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null;
    throw error;
  }
  await syncDirectory(releasesDir);
  return trash;
}
