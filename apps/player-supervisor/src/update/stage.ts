// Putting a verified release on the disk (docs/linux-player-update-design.md, section 5.1 steps 3
// to 5 and section 6, D1 to D7): the files of one download, the staging tree, the check and the
// rename that installs it. The download itself (the pointer, HTTP, `Range`, the bounds and the
// retries) is download.ts; it gives the bytes of each file as a stream from an offset.
//
// Every write keeps the state file's discipline (src/state-file.ts): a new file, synced before any
// name points at it, renamed, and the directory synced. Every operation goes through FileOps
// (fs-ops.ts), so the crash-consistency tests record them all and rebuild the disk at each cut.
//
// The disk, under the data root (design section 2):
//   update/download/<manifestHash>/<sha256>.part     a file being downloaded
//   update/download/<manifestHash>/<sha256>.synced   its length at its last sync (decimal)
//   update/download/<manifestHash>/<sha256>          a finished file, its hash checked, synced
//   releases/.staging-<random>/                      D2 to D6
//   releases/<sequence>-<hash12>/                    D7: installed, files 0444
//
// D1, one file. Appended to `.part`. Every 4 MiB, and when the stream ends short, the part is synced
// and its length written beside it (a new file, synced, renamed, the directory synced). After a
// restart the part is cut back to that length and continued from there: what came after it was
// never synced and may not be what was written. A part shorter than its record (its name was
// lost) starts again from nothing. The stream is cut off at the declared size. At full length the
// part is hashed: a match is synced, renamed to `<sha256>` and the directory synced; a mismatch is
// deleted.
//
// D2 to D7, the tree (design section 6). The staging tree's files are hard links to the finished
// downloads, made read-only (0444): no byte is copied, so the tree costs no space beside the
// download. Its directories are synced deepest first, the tree is checked from the disk by the
// launcher's own function (tree-check.ts, without the name check), and one rename gives it its
// final name; then releases/ is synced and the download directory removed. A power cut before
// that sync leaves the tree under its final name or not (design 6, row D7); the launcher checks
// every release it starts in any case.
//
// The decide step's part (section 5.1, step 3): a target directory that exists and passes the
// check is already staged; one that fails is renamed to `.trash-*` and removed. One that could not
// be read (an I/O error) is left alone: the device's trouble, not the release's (design 13).
//
// The space (design section 2): at most three releases of at most 64 MiB, a download and a staging
// tree, 256 MiB in all. The staging tree shares the download's inodes, so the budget is the bytes
// of every distinct file under releases/ and the download directory, counted once per inode.
import { createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import {
  entryOf,
  errorCode,
  removeTree,
  unlessMissing,
  type EntryInfo,
  type FileOps,
} from './fs-ops.ts';
import {
  MAX_RELEASE_BYTES,
  RELEASE_FILE,
  releaseDirectoryName,
  type ReleaseContext,
  type ReleaseFile,
  type ReleaseManifest,
} from './release.ts';
import { checkReleaseTree, type TreeRefusal } from './tree-check.ts';

/** A part is synced, and its length recorded, after this many new bytes (design 5.1, step 4). */
export const PART_SYNC_BYTES = 4 * 1024 * 1024;
/** Three releases, a download and a staging tree that shares the download's files (section 2). */
export const UPDATE_BUDGET_BYTES = 4 * MAX_RELEASE_BYTES;

export const STAGING_PREFIX = '.staging-';
export const TRASH_PREFIX = '.trash-';
export const PART_SUFFIX = '.part';
export const SYNCED_SUFFIX = '.synced';
const TEMP_SUFFIX = '.tmp';

const DIRECTORY_MODE = 0o700;
const DOWNLOAD_MODE = 0o600;
const RELEASE_MODE = 0o444;
/** Bytes read at a time while a part is hashed. */
const HASH_CHUNK_BYTES = 1024 * 1024;
/** The record of a synced length: a decimal number and a line feed. */
const SYNCED_RECORD = /^(0|[1-9][0-9]{0,15})\n$/;

/** Where staging works, under the data root. */
export interface UpdatePaths {
  /** `<dataRoot>/releases` */
  readonly releasesDir: string;
  /** `<dataRoot>/update/download` */
  readonly downloadRoot: string;
}

export const updatePaths = (dataRoot: string): UpdatePaths => ({
  releasesDir: join(dataRoot, 'releases'),
  downloadRoot: join(dataRoot, 'update', 'download'),
});

/** A release the supervisor verified (release.ts, verifyRelease), with the bytes it verified. */
export interface VerifiedReleaseFile {
  /** The bytes of `release.json`, as fetched and verified. */
  readonly bytes: Uint8Array;
  readonly manifest: ReleaseManifest;
  readonly manifestHash: string;
}

/** The download directory of one release. */
export const downloadDirOf = (paths: UpdatePaths, manifestHash: string): string =>
  join(paths.downloadRoot, manifestHash);

const randomName = (): string => randomBytes(8).toString('hex');

/** Makes a directory if it is missing, and syncs its parent then. */
async function ensureDirectory(fs: FileOps, path: string, parent: string): Promise<void> {
  const entry = await entryOf(fs, path);
  if (entry?.kind === 'directory') return;
  if (entry !== null) await removeTree(fs, path);
  await fs.mkdir(path, DIRECTORY_MODE);
  await fs.syncDirectory(parent);
}

// ---------------------------------------------------------------------------------------------
// The decide step and the space.

export type TargetState =
  /** No directory under the release's final name: stage it. */
  | { readonly kind: 'free' }
  /** The release is installed and passes the check. Nothing to do. */
  | { readonly kind: 'staged' }
  /** A directory is there and could not be read now. It is kept; try again later. */
  | { readonly kind: 'unreadable' };

/**
 * The final name of a release, made free (design 5.1, step 3). A directory there that passes the
 * check is already staged; one that fails is renamed to `.trash-*`, releases/ synced, and then
 * removed. Never call it for the release that runs: the caller has already found that intact.
 */
export async function prepareTarget(
  fs: FileOps,
  paths: UpdatePaths,
  release: VerifiedReleaseFile,
  context: ReleaseContext,
  random: () => string = randomName,
): Promise<TargetState> {
  const name = releaseDirectoryName(release.manifest.sequence, release.manifestHash);
  const dir = join(paths.releasesDir, name);
  let entry: EntryInfo | null;
  try {
    entry = await entryOf(fs, dir);
  } catch {
    return { kind: 'unreadable' };
  }
  if (entry === null) return { kind: 'free' };
  const tree = await checkReleaseTree(dir, { ...context, purpose: 'install' });
  if (tree.ok && tree.manifestHash === release.manifestHash) return { kind: 'staged' };
  if (!tree.ok && tree.reason === 'io') return { kind: 'unreadable' };
  const trash = join(paths.releasesDir, `${TRASH_PREFIX}${random()}`);
  await fs.rename(dir, trash);
  await fs.syncDirectory(paths.releasesDir);
  await removeTree(fs, trash);
  return { kind: 'free' };
}

export interface SpaceCheck {
  readonly ok: boolean;
  /** `budget`: the update files would pass 256 MiB; `free_space`: the partition is too full. */
  readonly reason: 'budget' | 'free_space' | null;
  /** The bytes still to download. */
  readonly needBytes: number;
  /** The bytes the update files hold now, each inode once. */
  readonly usedBytes: number;
  readonly freeBytes: number;
}

/** The bytes of every regular file under `dir`, each inode once (`seen` is shared). */
async function treeBytes(fs: FileOps, dir: string, seen: Set<number>): Promise<number> {
  const entry = await entryOf(fs, dir);
  if (entry === null) return 0;
  if (entry.kind === 'file') {
    if (seen.has(entry.ino)) return 0;
    seen.add(entry.ino);
    return entry.size;
  }
  if (entry.kind !== 'directory') return 0;
  let total = 0;
  for (const name of await fs.readdir(dir)) total += await treeBytes(fs, join(dir, name), seen);
  return total;
}

/**
 * The free-space check before a download (design sections 2 and 5.1). The bytes still to fetch
 * are the release's less what its download directory already holds. They must fit in the update
 * budget beside every file under releases/ (other downloads are removed before this one starts,
 * prepareDownload), and leave `keepFreeBytes` free on the partition: the room that is not the
 * update's (the media reserve less this budget, which step 11 adds to it).
 */
export async function checkSpace(
  fs: FileOps,
  paths: UpdatePaths,
  release: VerifiedReleaseFile,
  keepFreeBytes: number,
): Promise<SpaceCheck> {
  const seen = new Set<number>();
  const installed = await treeBytes(fs, paths.releasesDir, seen);
  const here = await treeBytes(fs, downloadDirOf(paths, release.manifestHash), seen);
  const total = release.manifest.totalBytes + release.bytes.byteLength;
  const needBytes = Math.max(0, total - here);
  const usedBytes = installed + here;
  const freeBytes = await fs.freeBytes(paths.releasesDir);
  const reason =
    usedBytes + needBytes > UPDATE_BUDGET_BYTES
      ? 'budget'
      : freeBytes - needBytes < keepFreeBytes
        ? 'free_space'
        : null;
  return { ok: reason === null, reason, needBytes, usedBytes, freeBytes };
}

/**
 * Makes `download/<manifestHash>/` and removes every other download: one download at a time
 * (design section 2). Returns the directory.
 */
export async function prepareDownload(
  fs: FileOps,
  paths: UpdatePaths,
  manifestHash: string,
): Promise<string> {
  const updateDir = join(paths.downloadRoot, '..');
  await ensureDirectory(fs, paths.downloadRoot, updateDir);
  for (const name of await fs.readdir(paths.downloadRoot)) {
    if (name !== manifestHash) await removeTree(fs, join(paths.downloadRoot, name));
  }
  const dir = downloadDirOf(paths, manifestHash);
  await ensureDirectory(fs, dir, paths.downloadRoot);
  return dir;
}

// ---------------------------------------------------------------------------------------------
// D1: one file.

/** The bytes of one file from `offset` on; download.ts makes it a `Range` request. */
export type FileSource = (file: ReleaseFile, offset: number) => AsyncIterable<Uint8Array>;

export type FileFetch =
  /** `<sha256>` is in place, synced. `resumed`: a part from before was continued. */
  | { readonly ok: true; readonly resumed: boolean }
  /**
   * `incomplete`: the stream ended before the declared size; the part is synced and kept.
   * `hash_mismatch`: the part was deleted. A mismatch on a resumed part is the card's, not the
   * host's (design 5.2): download.ts does not count it.
   */
  | {
      readonly ok: false;
      readonly reason: 'incomplete' | 'hash_mismatch';
      readonly resumed: boolean;
    };

export interface FetchOptions {
  /** The bytes between syncs; PART_SYNC_BYTES unless a test sets less. */
  readonly syncEveryBytes?: number;
}

/** The length recorded beside a part, or 0 when there is no record that reads. */
async function recordedLength(fs: FileOps, record: string): Promise<number> {
  try {
    const bytes = await fs.read(record, 0, 32);
    const match = SYNCED_RECORD.exec(bytes.toString('latin1'));
    return match === null ? 0 : Number(match[1]);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return 0;
    throw error;
  }
}

/** Records `length` as synced: a new file, synced, renamed over the record, the directory synced. */
async function writeRecord(fs: FileOps, dir: string, record: string, length: number) {
  const temp = `${record}${TEMP_SUFFIX}`;
  await unlessMissing(() => fs.unlink(temp));
  await fs.createFile(temp, Buffer.from(`${length}\n`, 'latin1'), DOWNLOAD_MODE);
  await fs.syncFile(temp);
  await fs.rename(temp, record);
  await fs.syncDirectory(dir);
}

/**
 * The part as it may be continued (the resume rule): cut back to the recorded length, or made
 * anew. Returns the offset to continue from.
 */
async function resumePart(fs: FileOps, part: string, record: string): Promise<number> {
  const entry = await entryOf(fs, part);
  if (entry !== null && entry.kind !== 'file') await removeTree(fs, part);
  const recorded = await recordedLength(fs, record);
  if (entry === null || entry.kind !== 'file' || entry.size < recorded || recorded === 0) {
    // From nothing: a record left from before would claim bytes this part does not hold yet.
    await unlessMissing(() => fs.unlink(record));
    if (entry?.kind === 'file') await fs.unlink(part);
    await fs.createFile(part, new Uint8Array(0), DOWNLOAD_MODE);
    return 0;
  }
  if (entry.size > recorded) await fs.truncate(part, recorded);
  return recorded;
}

async function hashOf(fs: FileOps, path: string, bytes: number): Promise<string | null> {
  const hash = createHash('sha256');
  let position = 0;
  for (;;) {
    const chunk = await fs.read(path, position, HASH_CHUNK_BYTES);
    if (chunk.length === 0) break;
    position += chunk.length;
    if (position > bytes) return null;
    hash.update(chunk);
  }
  return position === bytes ? hash.digest('hex') : null;
}

/**
 * D1 for one file of the release, into its download directory: continued from a part when one
 * was synced before, fed from `source` at that offset, hashed at full length.
 */
export async function fetchFile(
  fs: FileOps,
  dir: string,
  file: ReleaseFile,
  source: FileSource,
  options: FetchOptions = {},
): Promise<FileFetch> {
  const syncEvery = options.syncEveryBytes ?? PART_SYNC_BYTES;
  const finished = join(dir, file.sha256);
  const done = await entryOf(fs, finished);
  if (done?.kind === 'file' && done.size === file.bytes) return { ok: true, resumed: false };
  if (done !== null) await removeTree(fs, finished);

  const part = `${finished}${PART_SUFFIX}`;
  const record = `${finished}${SYNCED_SUFFIX}`;
  let offset = await resumePart(fs, part, record);
  const resumed = offset > 0;
  let synced = offset;
  const checkpoint = async (): Promise<void> => {
    if (offset === synced) return;
    await fs.syncFile(part);
    await writeRecord(fs, dir, record, offset);
    synced = offset;
  };

  if (offset < file.bytes) {
    try {
      for await (const chunk of source(file, offset)) {
        // The body is cut off at the declared size.
        const take = Math.min(chunk.byteLength, file.bytes - offset);
        if (take > 0) {
          await fs.append(part, chunk.subarray(0, take));
          offset += take;
        }
        if (offset === file.bytes) break;
        if (offset - synced >= syncEvery) await checkpoint();
      }
    } catch (error) {
      // What came is kept for the next attempt when it can be; the stream's own error is the one
      // that counts.
      await checkpoint().catch(() => undefined);
      throw error;
    }
  }
  if (offset < file.bytes) {
    await checkpoint();
    return { ok: false, reason: 'incomplete', resumed };
  }

  if ((await hashOf(fs, part, file.bytes)) !== file.sha256) {
    await unlessMissing(() => fs.unlink(part));
    await unlessMissing(() => fs.unlink(record));
    return { ok: false, reason: 'hash_mismatch', resumed };
  }
  await fs.syncFile(part);
  await fs.rename(part, finished);
  await fs.syncDirectory(dir);
  await unlessMissing(() => fs.unlink(record));
  return { ok: true, resumed };
}

// ---------------------------------------------------------------------------------------------
// D2 to D7: the tree.

export type StageResult =
  | { readonly ok: true; readonly dir: string }
  | {
      readonly ok: false;
      /**
       * `missing_download`: a file is not downloaded (`file` is its index); `target_exists`:
       * something took the final name since the decide step; otherwise the check's reason (D6).
       */
      readonly reason: TreeRefusal | 'missing_download' | 'target_exists' | 'wrong_release';
      readonly file?: number;
    };

/** Removes `.staging-*` trees an earlier stage left (a supervisor that stopped in D2 to D6). */
export async function removeStaging(fs: FileOps, paths: UpdatePaths): Promise<void> {
  for (const name of await fs.readdir(paths.releasesDir)) {
    if (name.startsWith(STAGING_PREFIX)) await removeTree(fs, join(paths.releasesDir, name));
  }
}

/** The directories the files need, parents before children. */
function directoriesOf(files: readonly ReleaseFile[]): string[] {
  const directories = new Set<string>();
  for (const file of files) {
    const segments = file.path.split('/');
    for (let depth = 1; depth < segments.length; depth += 1) {
      directories.add(segments.slice(0, depth).join('/'));
    }
  }
  return [...directories].sort(
    (a, b) => a.split('/').length - b.split('/').length || (a < b ? -1 : a > b ? 1 : 0),
  );
}

/** The check's reasons that mean one downloaded file is wrong: it is deleted and fetched again. */
const FILE_DAMAGE: ReadonlySet<TreeRefusal> = new Set<TreeRefusal>([
  'size_mismatch',
  'hash_mismatch',
]);

/**
 * D2 to D7 for a release whose files are all downloaded (fetchFile). The final name must be free
 * (prepareTarget).
 */
export async function stageRelease(
  fs: FileOps,
  paths: UpdatePaths,
  release: VerifiedReleaseFile,
  context: ReleaseContext,
  random: () => string = randomName,
): Promise<StageResult> {
  const { manifest, manifestHash } = release;
  const download = downloadDirOf(paths, manifestHash);
  for (const [index, file] of manifest.files.entries()) {
    const entry = await entryOf(fs, join(download, file.sha256));
    if (entry?.kind !== 'file' || entry.size !== file.bytes) {
      return { ok: false, reason: 'missing_download', file: index };
    }
  }
  await removeStaging(fs, paths);

  // D2: the staging tree and its directories.
  const staging = join(paths.releasesDir, `${STAGING_PREFIX}${random()}`);
  const directories = directoriesOf(manifest.files);
  await fs.mkdir(staging, DIRECTORY_MODE);
  for (const directory of directories) {
    await fs.mkdir(join(staging, ...directory.split('/')), DIRECTORY_MODE);
  }

  // D3: each file a hard link to its download, read-only. The mode is the inode's, so each
  // download is made read-only once, before its first link.
  const readOnly = new Set<string>();
  for (const file of manifest.files) {
    const source = join(download, file.sha256);
    if (!readOnly.has(file.sha256)) {
      await fs.chmod(source, RELEASE_MODE);
      readOnly.add(file.sha256);
    }
    await fs.link(source, join(staging, ...file.path.split('/')));
  }

  // D4: release.json, a new file, synced.
  const releaseFile = join(staging, RELEASE_FILE);
  await fs.createFile(releaseFile, release.bytes, RELEASE_MODE);
  await fs.syncFile(releaseFile);

  // D5: every directory, deepest first, then the tree's own.
  for (const directory of [...directories].reverse()) {
    await fs.syncDirectory(join(staging, ...directory.split('/')));
  }
  await fs.syncDirectory(staging);

  // D6: the launcher's check, from the disk, without the name (it is `.staging-*`).
  const tree = await checkReleaseTree(staging, {
    ...context,
    purpose: 'install',
    checkName: false,
  });
  if (!tree.ok || tree.manifestHash !== manifestHash) {
    await removeTree(fs, staging);
    if (tree.ok) return { ok: false, reason: 'wrong_release' };
    const failed = tree.file === undefined ? undefined : manifest.files[tree.file];
    if (failed !== undefined && FILE_DAMAGE.has(tree.reason)) {
      await unlessMissing(() => fs.unlink(join(download, failed.sha256)));
    }
    return tree.file === undefined
      ? { ok: false, reason: tree.reason }
      : { ok: false, reason: tree.reason, file: tree.file };
  }

  // D7: the one rename that installs it, then releases/ synced, then the download removed.
  const target = join(paths.releasesDir, releaseDirectoryName(manifest.sequence, manifestHash));
  if ((await entryOf(fs, target)) !== null) {
    await removeTree(fs, staging);
    return { ok: false, reason: 'target_exists' };
  }
  await fs.rename(staging, target);
  await fs.syncDirectory(paths.releasesDir);
  await removeDownload(fs, paths, manifestHash);
  return { ok: true, dir: target };
}

/** Removes a release's download directory. Best effort: a leftover is removed by the next one. */
export async function removeDownload(
  fs: FileOps,
  paths: UpdatePaths,
  manifestHash: string,
): Promise<void> {
  try {
    await removeTree(fs, downloadDirOf(paths, manifestHash));
    await fs.syncDirectory(paths.downloadRoot);
  } catch {
    // Left for the next download's prepareDownload.
  }
}

// ---------------------------------------------------------------------------------------------
// The whole of it, once.

export interface InstallDeps {
  readonly fs: FileOps;
  readonly paths: UpdatePaths;
  /** The key set held now, this image's product and environment (purpose is set here). */
  readonly context: ReleaseContext;
  readonly source: FileSource;
  /** The room on the partition that is not the update's (checkSpace). */
  readonly keepFreeBytes: number;
  readonly syncEveryBytes?: number;
  readonly random?: () => string;
}

export type InstallResult =
  /** Installed under its final name; `already`: it was before this call. */
  | { readonly kind: 'staged'; readonly already: boolean }
  /** A directory holds the final name and could not be read now. */
  | { readonly kind: 'unreadable' }
  | { readonly kind: 'no_space'; readonly space: SpaceCheck }
  /** One file did not finish (fetchFile); its index in the manifest. */
  | {
      readonly kind: 'file_failed';
      readonly file: number;
      readonly reason: 'incomplete' | 'hash_mismatch';
      readonly resumed: boolean;
    }
  | { readonly kind: 'stage_failed'; readonly result: Extract<StageResult, { ok: false }> };

/**
 * One attempt at installing a verified release, from the decide step's part to D7. Finished files
 * and synced parts are kept between attempts; download.ts decides when to try again.
 */
export async function installRelease(
  deps: InstallDeps,
  release: VerifiedReleaseFile,
): Promise<InstallResult> {
  const { fs, paths, context, source } = deps;
  const random = deps.random ?? randomName;
  const target = await prepareTarget(fs, paths, release, context, random);
  if (target.kind === 'unreadable') return target;
  if (target.kind === 'staged') {
    // A cut after D7 can leave the download behind.
    await removeDownload(fs, paths, release.manifestHash);
    return { kind: 'staged', already: true };
  }
  const space = await checkSpace(fs, paths, release, deps.keepFreeBytes);
  if (!space.ok) return { kind: 'no_space', space };
  const dir = await prepareDownload(fs, paths, release.manifestHash);
  const fetched = new Set<string>();
  const options = deps.syncEveryBytes === undefined ? {} : { syncEveryBytes: deps.syncEveryBytes };
  for (const [index, file] of release.manifest.files.entries()) {
    // Two paths with the same bytes share one download.
    if (fetched.has(file.sha256)) continue;
    const result = await fetchFile(fs, dir, file, source, options);
    if (!result.ok) {
      return { kind: 'file_failed', file: index, reason: result.reason, resumed: result.resumed };
    }
    fetched.add(file.sha256);
  }
  const staged = await stageRelease(fs, paths, release, context, random);
  return staged.ok ? { kind: 'staged', already: false } : { kind: 'stage_failed', result: staged };
}
