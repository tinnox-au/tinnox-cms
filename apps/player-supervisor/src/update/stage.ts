// Putting a verified release on the disk (docs/linux-player-update-design.md, section 5.1 steps 3
// to 5 and section 6, D1 to D7): the files of one download, the staging tree, the check and the
// rename that installs it. The download itself (the pointer, HTTP, `Range`, the bounds and the
// retries) is download.ts; it gives the bytes of each file as a stream from an offset.
//
// Every write keeps the state file's discipline (src/state-file.ts): a new file, synced before any
// name points at it, renamed, and the directory synced. Every operation goes through FileOps
// (fs-ops.ts), so the crash-consistency tests record them all and rebuild the disk at each cut;
// a lint rule refuses an import of `node:fs` here (eslint.config.js, FILE_OPS_ONLY).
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
// every release it starts in any case. A copy that gives way (next paragraph) is renamed to
// `.trash-*` just before that rename, so the name is free between the two and no longer, and is
// deleted after the sync.
//
// The decide step's part (section 5.1, step 3): a target directory that exists is checked as the
// launcher checks a release it starts (launcher/facts.ts, purpose `start`). One that passes is
// already staged. Only damage moves it to `.trash-*`: a failure after a signature verified, in its
// files or its signed manifest (the launcher's FAULT table). Any other failure (a read error, this
// image's product or environment, the limits of its key) is the device's or the key set's, not the
// release's (design 13): the directory is kept.
//
// A held copy gives way when no key set could ever make it start. Each of these proves it:
//   - its release.json does not read as a release (BYTES_REFUSED);
//   - its manifest line is not that of the release its directory is named for (neverPasses);
//   - every signature was checked with its own key and failed (neverPasses);
//   - its key is revoked (KEY_REFUSED, which names the one exception: a copy signed by two keys).
// It gives way only to a copy of the same release that has passed the whole check under the key set
// held, which then takes the name (D7). Until then it stays where it is.
//
// In repair mode one more kind of held copy gives way, in the same order: one that cannot be read
// (UNREADABLE), after the failures that make repair mode give it up (repair.ts, CMS-319). That is no
// proof, as the read may pass later, so nobody else asks for it (InstallDeps, replaceUnreadable): an
// ordinary install waits, and the next release has another name, but repair mode has no other name
// to go to. The copy that takes the name is the same release, whole. What can be lost is a read that
// would have passed later: a power cut between the two renames of D7 leaves the name empty and the
// old copy in the trash, which the launcher deletes at its start, and repair mode fetches the release
// again (design section 13.2).
//
// Superseded releases (design section 2): before the space is counted, every release directory
// that is not the target, not the running release, and not named by either generation of the
// selection (current, previous, trial, demoted, pending) is renamed to `.trash-*` and removed. The
// launcher removes only what its selection or marks name, so a target that was staged and then
// replaced by a newer one would otherwise hold its space for good. When a generation of the
// selection cannot be read, nothing is removed: what it names is not known.
//
// The space (design section 2): at most three releases of at most 64 MiB each with its
// release.json, a download and a staging tree. The staging tree shares the download's inodes, so
// the budget is the bytes of every distinct file under releases/ and the download directory,
// counted once per inode; a part counts only the bytes the resume rule keeps.
import { createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { entryOf, removeTree, unlessMissing, type EntryInfo, type FileOps } from './fs-ops.ts';
import {
  errorCode,
  frameSignedFile,
  MAX_RELEASE_BYTES,
  maxSignedFileBytes,
  readBoundedFile,
  RELEASE_FILE,
  RELEASE_KIND,
  type ReleaseContext,
  type ReleaseFile,
  type ReleaseManifest,
  verifyRelease,
} from './release.ts';
import {
  PREVIOUS_SUFFIX,
  readGeneration,
  readSelectionBody,
  SELECTION_FILE,
  SELECTION_MAX_BYTES,
} from './selection-files.ts';
import { releaseId, sameKey, sequenceOfId, type ReleaseKey, type Selection } from './selection.ts';
import { checkReleaseTree, type TreeRefusal } from './tree-check.ts';

/** A part is synced, and its length recorded, after this many new bytes (design 5.1, step 4). */
export const PART_SYNC_BYTES = 4 * 1024 * 1024;
/** The most one release may hold: 64 MiB of files and its release.json. */
const LARGEST_RELEASE_BYTES = MAX_RELEASE_BYTES + maxSignedFileBytes(RELEASE_KIND);
/**
 * Three releases and a download, each at its largest; the staging tree shares the download's files
 * (section 2).
 */
export const UPDATE_BUDGET_BYTES = 4 * LARGEST_RELEASE_BYTES;

export const STAGING_PREFIX = '.staging-';
export const TRASH_PREFIX = '.trash-';
export const PART_SUFFIX = '.part';
export const SYNCED_SUFFIX = '.synced';
/** A file being written beside the name it will take: a synced length here, the key set in download.ts. */
export const TEMP_SUFFIX = '.tmp';

const DIRECTORY_MODE = 0o700;
const DOWNLOAD_MODE = 0o600;
const RELEASE_MODE = 0o444;
/** Bytes read at a time while a part is hashed. */
const HASH_CHUNK_BYTES = 1024 * 1024;
/** The record of a synced length: a decimal number and a line feed. */
const SYNCED_RECORD = /^(0|[1-9][0-9]{0,15})\n$/;
/** The format of selection.json (selection-files.ts), for its previous generation. */
const SELECTION_FORMAT = 'tinnox-player-selection';

/** Where staging works, under the data root. */
export interface UpdatePaths {
  /** `<dataRoot>/releases` */
  readonly releasesDir: string;
  /** `<dataRoot>/update`: the selection and the marks are read from it. */
  readonly updateDir: string;
  /** `<dataRoot>/update/download` */
  readonly downloadRoot: string;
}

/**
 * The paths, from the two directories the launcher names to its child (launcher/child.ts). The
 * one place they are built: the download root is never derived a second way.
 */
export const updatePaths = (releasesDir: string, updateDir: string): UpdatePaths => ({
  releasesDir,
  updateDir,
  downloadRoot: join(updateDir, 'download'),
});

/** A release the supervisor verified (release.ts, verifyRelease), with the bytes it verified. */
export interface VerifiedReleaseFile {
  /** The bytes of `release.json`, as fetched and verified. */
  readonly bytes: Uint8Array;
  readonly manifest: ReleaseManifest;
  readonly manifestHash: string;
}

/** The key of a verified release. */
export const keyOf = (release: VerifiedReleaseFile): ReleaseKey => ({
  sequence: release.manifest.sequence,
  manifestHash: release.manifestHash,
});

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
  /** A copy that gives way holds the name, until stageRelease has one that verifies. */
  | { readonly kind: 'gives_way' }
  /**
   * A directory is there that could not be read now, or fails the check for a reason that is not
   * the release's damage (the image, the limits of its key). It is kept; try again later. With
   * `replaceUnreadable`, only the second.
   */
  | { readonly kind: 'unreadable' };

/**
 * The refusals that, after a signature verified, are the release's own damage: the ones FAULT in
 * launcher/facts.ts lays at the release's door (stage.test.ts holds the two equal). Only these
 * move a target that is already there to the trash.
 */
export const TARGET_DAMAGE: ReadonlySet<TreeRefusal> = new Set<TreeRefusal>([
  'size_mismatch',
  'hash_mismatch',
  'missing',
  'unlisted',
  'not_regular',
  'name_mismatch',
  'manifest',
  'format_version',
  'critical',
  'min_sequence',
  'state',
  'requires',
  'files',
  'total_bytes',
]);

/**
 * The refusal that makes a copy give way to the same release signed again (CMS-298), which has the
 * same manifest, so the same hash and the same directory name. A revocation is for good: no later
 * key set takes it back (keyset.ts), so that key's signature never starts the copy again. Another
 * signature still could, in one case: the release was signed with two keys at once, and the key set
 * held revokes one and does not list the other. Under a later set that lists the other, the copy
 * would be whole again. It gives way all the same, and nothing that starts is lost by it: it gives
 * way only to a copy that has passed the whole check in its staging tree, under the set held.
 *
 * No other refusal of the key set's is here, as each may pass. Above all not `signature` by itself
 * (neverPasses says which of those copies give way): a key that the key set held does not list may be
 * one that a later set does, when the device has lost its own set and holds the image's. A file host
 * that served an older signature then would cost the device a good copy. A key that staff left out of
 * a set has its own remedy: a next set that lists it as retired (infra/player-image/trust/README.md).
 */
export const KEY_REFUSED: ReadonlySet<TreeRefusal> = new Set<TreeRefusal>(['key_revoked']);

/**
 * The refusals of a copy's own release.json that make it give way in the same order (CMS-312): every
 * refusal of reading and framing that file (readBoundedFile and frameSignedFile, release.ts) except
 * a read error (`io`), as the next read may pass. No key set has a part in them, so no later one
 * makes this image take those bytes, and the launcher never starts the copy:
 *   missing              the file is gone;
 *   not_regular          a directory, a link or a special file has its name;
 *   framing              not two whole lines: empty, cut short, zeroed, not as long as line 1 says, a
 *                        byte in line 1 that is not printable, a carriage return or a byte order
 *                        mark in line 2;
 *   envelope             a changed byte in line 1 that breaks its JSON or one of its fields;
 *   too_large            longer than any release.json, a `bytes` field changed to more than the
 *                        limit, or a changed line feed, so that line 1 runs on past its own limit;
 *   too_many_signatures  more signatures than the envelope may hold;
 *   duplicate_key_id     one key id twice.
 *
 * `signature` is the key set's refusal, not the file's, so it is not here: neverPasses says which of
 * those copies give way.
 */
export const BYTES_REFUSED: ReadonlySet<TreeRefusal> = new Set<TreeRefusal>([
  'missing',
  'not_regular',
  'framing',
  'envelope',
  'too_large',
  'too_many_signatures',
  'duplicate_key_id',
]);

/**
 * The refusals of a copy that cannot be read, which gives way in repair mode only (the top of this
 * file): a read error of its directory, its release.json or a file it lists, and something that is
 * not a directory under its name.
 *
 * Every other copy that is kept can be read, and may be a good one: under a key that a later key set
 * lists, for another image, or within limits a later set gives its key. None of those gives way, in
 * repair mode either (KEY_REFUSED says what a file host could do otherwise). A release.json that
 * cannot be read does not say which key signed it, so that reason cannot hold here: no one can start
 * the copy either, and if a later key set refuses the new one, repair mode fetches it signed again.
 */
export const UNREADABLE: ReadonlySet<TreeRefusal> = new Set<TreeRefusal>(['io', 'not_directory']);

/**
 * Whether the release.json in `dir`, which no key of the key set held verified, can pass under no
 * later key set either. It frames, and one of two things holds:
 *
 * - Its manifest line does not hash to the name of the directory, the name of release `key`. Were a
 *   key to verify it, the launcher's own check would still refuse it, by that rule at the latest
 *   (`name_mismatch`, tree-check.ts). Only the name is taken from `key`, which comes from the
 *   server's pointer: a hash made up there, with the digits of the name, changes nothing.
 * - Its manifest line is this release's, and every signature was checked with its own key and failed:
 *   a changed signature, or an envelope that holds none. This is the one proof about a release.json
 *   that needs the key set held; for every other, whether the file can ever pass depends on the file
 *   and the directory's name alone. It is still final: a key id is the hash of its key, so every
 *   later set that lists the id lists the same key, and the same bytes fail again.
 *
 * A key is usable when the set lists its id with an Ed25519 key, whatever its status and limits. The
 * two kinds that are not keep the copy, as their signature was never checked: an id the set does not
 * list may be a good key of a later set (KEY_REFUSED), or a changed id, which looks the same; and a
 * key of an algorithm this code does not know may verify in a release that knows it.
 *
 * This is a second read of the file, and only these bytes are judged, so their signatures are checked
 * again. When it fails, does not frame or verifies, the answer is false: the file reads differently
 * now. The copy is kept, and the next check judges it anew.
 */
async function neverPasses(
  dir: string,
  key: ReleaseKey,
  context: ReleaseContext,
): Promise<boolean> {
  const read = await readBoundedFile(join(dir, RELEASE_FILE), maxSignedFileBytes(RELEASE_KIND));
  if (!read.ok) return false;
  const framed = frameSignedFile(read.bytes, RELEASE_KIND);
  if (!framed.ok) return false;
  if (releaseId({ ...key, manifestHash: framed.file.bodyHash }) !== releaseId(key)) return true;
  const judged = verifyRelease(read.bytes, context);
  if (judged.ok || judged.reason !== 'signature') return false;
  const { keys } = context.keySet;
  return framed.file.signatures.every(({ keyId }) => (keys.get(keyId)?.publicKey ?? null) !== null);
}

/** Renames a release directory to a new `.trash-*` name and returns its path. Syncs nothing. */
async function renameToTrash(
  fs: FileOps,
  paths: UpdatePaths,
  name: string,
  random: () => string,
): Promise<string> {
  const trash = join(paths.releasesDir, `${TRASH_PREFIX}${random()}`);
  await fs.rename(join(paths.releasesDir, name), trash);
  return trash;
}

/** Renames each of `names` in releases/ to `.trash-*`, syncs releases/ once, then removes them. */
async function trashReleases(
  fs: FileOps,
  paths: UpdatePaths,
  names: readonly string[],
  random: () => string,
): Promise<void> {
  if (names.length === 0) return;
  const trashed: string[] = [];
  for (const name of names) trashed.push(await renameToTrash(fs, paths, name, random));
  await fs.syncDirectory(paths.releasesDir);
  for (const trash of trashed) await removeTree(fs, trash);
}

/** The directory a release is installed under. */
export const releaseDirOf = (paths: UpdatePaths, key: ReleaseKey): string =>
  join(paths.releasesDir, releaseId(key));

/** What holds a release's final name, judged as the launcher judges a release it starts. */
export type TargetCheck =
  /** No directory under the name. */
  | { readonly kind: 'absent' }
  /** This release, whole: it passes the check. `manifest` is the one on the disk. */
  | { readonly kind: 'whole'; readonly manifest: ReleaseManifest }
  /** The release's own damage, after a signature verified: it may go to the trash. */
  | { readonly kind: 'damaged' }
  /**
   * No key set could ever make it start (the proofs, and the one exception, are at the top of this
   * file). Kept until a verified copy is staged.
   */
  | { readonly kind: 'gives_way' }
  /** It could not be read now (UNREADABLE): kept, but for repair mode (`replaceUnreadable`). */
  | { readonly kind: 'unreadable' }
  /**
   * One that holds another manifest that passes under this name, or that fails for another reason
   * that is not the release's (the image, its key's limits, a key the key set held does not list):
   * kept.
   */
  | { readonly kind: 'kept' };

/** Whether the new copy, once it has passed the whole check, takes the name of what `check` found. */
const isReplaced = (check: TargetCheck, replaceUnreadable: boolean): boolean =>
  check.kind === 'gives_way' || (replaceUnreadable && check.kind === 'unreadable');

/**
 * Looks at the final name of release `key` and changes nothing. The one place this is judged:
 * the download asks it before it asks the host (download.ts), and prepareTarget acts on it.
 */
export async function inspectTarget(
  fs: FileOps,
  paths: UpdatePaths,
  key: ReleaseKey,
  context: ReleaseContext,
): Promise<TargetCheck> {
  const dir = releaseDirOf(paths, key);
  let entry: EntryInfo | null;
  try {
    entry = await entryOf(fs, dir);
  } catch {
    return { kind: 'unreadable' };
  }
  if (entry === null) return { kind: 'absent' };
  // As the launcher checks a release it starts: a key retired since the release was signed still
  // counts, so a release re-signed after a rotation (design 3.2) keeps the copy it has.
  const starting: ReleaseContext = { ...context, purpose: 'start' };
  const tree = await checkReleaseTree(dir, starting);
  if (tree.ok) {
    // Another manifest under this name passes as the launcher sees it: not damage, kept.
    return tree.manifestHash === key.manifestHash && tree.manifest.sequence === key.sequence
      ? { kind: 'whole', manifest: tree.manifest }
      : { kind: 'kept' };
  }
  if (tree.signed && TARGET_DAMAGE.has(tree.reason)) return { kind: 'damaged' };
  if (UNREADABLE.has(tree.reason)) return { kind: 'unreadable' };
  const givesWay =
    KEY_REFUSED.has(tree.reason) ||
    BYTES_REFUSED.has(tree.reason) ||
    (tree.reason === 'signature' && (await neverPasses(dir, key, starting)));
  return { kind: givesWay ? 'gives_way' : 'kept' };
}

/**
 * The final name of a release, made free (design 5.1, step 3). A directory there that passes the
 * launcher's check is already staged; one that is damaged is renamed to `.trash-*`, releases/
 * synced, and then removed; any other is kept, one that gives way until stageRelease puts the new
 * copy in its place. `found` is what inspectTarget said of it a moment ago, when the caller
 * already asked; `replaceUnreadable` is InstallDeps'. Never call it for the release that runs
 * (installRelease refuses that).
 */
export async function prepareTarget(
  fs: FileOps,
  paths: UpdatePaths,
  release: VerifiedReleaseFile,
  context: ReleaseContext,
  random: () => string = randomName,
  found?: TargetCheck,
  replaceUnreadable = false,
): Promise<TargetState> {
  const key = keyOf(release);
  const check = found ?? (await inspectTarget(fs, paths, key, context));
  if (isReplaced(check, replaceUnreadable)) return { kind: 'gives_way' };
  switch (check.kind) {
    case 'absent':
      return { kind: 'free' };
    case 'whole':
      return { kind: 'staged' };
    case 'gives_way':
    case 'unreadable':
    case 'kept':
      return { kind: 'unreadable' };
    case 'damaged':
      await trashReleases(fs, paths, [releaseId(key)], random);
      return { kind: 'free' };
  }
}

/** The releases one generation of the selection names. */
function namedBy(selection: Selection): ReleaseKey[] {
  const keys = [selection.current, selection.previous, selection.demoted];
  keys.push(selection.trial?.release ?? null, selection.trial?.from ?? null);
  keys.push(selection.pending?.release ?? null);
  return keys.filter((key): key is ReleaseKey => key !== null);
}

/**
 * The names under releases/ that either generation of the selection names, or null when a
 * generation is there and cannot be read (then what it names is not known).
 */
async function namedReleases(updateDir: string): Promise<Set<string> | null> {
  const path = join(updateDir, SELECTION_FILE);
  const names = new Set<string>();
  for (const file of [path, `${path}${PREVIOUS_SUFFIX}`]) {
    const generation = await readGeneration(file, SELECTION_FORMAT, SELECTION_MAX_BYTES);
    if (generation.kind === 'absent') continue;
    const selection = generation.kind === 'read' ? readSelectionBody(generation.value) : null;
    if (selection === null) return null;
    for (const key of namedBy(selection)) names.add(releaseId(key));
    if (selection.ends !== null) names.add(selection.ends.release);
  }
  return names;
}

/**
 * Removes every release directory that a newer target replaced (design section 2): one that is
 * not `target`, not `running`, and not named by either generation of the selection. Nothing is
 * removed when a generation cannot be read. Returns the names removed.
 */
export async function removeSuperseded(
  fs: FileOps,
  paths: UpdatePaths,
  target: ReleaseKey,
  running: ReleaseKey | null,
  random: () => string = randomName,
): Promise<string[]> {
  const named = await namedReleases(paths.updateDir);
  if (named === null) return [];
  named.add(releaseId(target));
  if (running !== null) named.add(releaseId(running));
  const names = (await fs.readdir(paths.releasesDir))
    .filter((name) => sequenceOfId(name) !== null && !named.has(name))
    .sort();
  await trashReleases(fs, paths, names, random);
  return names;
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
 * The bytes of every file under releases/, each inode once. A release that cannot be read through
 * counts as one at its largest: thrown, its read error would stop every install, also the one that
 * would replace it, for as long as it lasts.
 */
async function installedBytes(
  fs: FileOps,
  releasesDir: string,
  seen: Set<number>,
): Promise<number> {
  let total = 0;
  for (const name of await fs.readdir(releasesDir)) {
    total += await treeBytes(fs, join(releasesDir, name), seen).catch(() => LARGEST_RELEASE_BYTES);
  }
  return total;
}

/**
 * The bytes of the release a download directory holds for the next attempt, each inode once: a
 * part counts only what the resume rule keeps of it (its recorded length, or nothing), since the
 * rest is cut off. The records of synced lengths (a few bytes each) are not the release's.
 */
async function downloadBytes(fs: FileOps, dir: string, seen: Set<number>): Promise<number> {
  const entry = await entryOf(fs, dir);
  if (entry?.kind !== 'directory') return treeBytes(fs, dir, seen);
  let total = 0;
  for (const name of await fs.readdir(dir)) {
    if (name.endsWith(SYNCED_SUFFIX) || name.endsWith(`${SYNCED_SUFFIX}${TEMP_SUFFIX}`)) continue;
    const path = join(dir, name);
    const part = name.endsWith(PART_SUFFIX) ? await entryOf(fs, path) : null;
    if (part?.kind !== 'file') {
      total += await treeBytes(fs, path, seen);
      continue;
    }
    if (seen.has(part.ino)) continue;
    seen.add(part.ino);
    const record = `${path.slice(0, -PART_SUFFIX.length)}${SYNCED_SUFFIX}`;
    total += keptLength(part.size, await recordedLength(fs, record));
  }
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
  const installed = await installedBytes(fs, paths.releasesDir, seen);
  const here = await downloadBytes(fs, downloadDirOf(paths, release.manifestHash), seen);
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
  await ensureDirectory(fs, paths.downloadRoot, paths.updateDir);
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

/**
 * The length recorded beside a part, or 0 when there is no record that reads: none, one that is
 * not a regular file (a directory, a link), one that cannot be read, or one that does not parse.
 * A record lost this way only costs the part's progress.
 */
async function recordedLength(fs: FileOps, record: string): Promise<number> {
  try {
    if ((await entryOf(fs, record))?.kind !== 'file') return 0;
    const bytes = await fs.read(record, 0, 32);
    const match = SYNCED_RECORD.exec(bytes.toString('latin1'));
    return match === null ? 0 : Number(match[1]);
  } catch {
    return 0;
  }
}

/** The bytes of a part the resume rule keeps: its recorded length when it holds that much. */
const keptLength = (size: number, recorded: number): number =>
  recorded > 0 && size >= recorded ? recorded : 0;

/** Records `length` as synced: a new file, synced, renamed over the record, the directory synced. */
async function writeRecord(fs: FileOps, dir: string, record: string, length: number) {
  const temp = `${record}${TEMP_SUFFIX}`;
  // Whatever holds the name (a file, a directory, a link) goes: links are not followed.
  await removeTree(fs, temp);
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
  if (entry === null || entry.kind !== 'file' || keptLength(entry.size, recorded) === 0) {
    // From nothing: a record left from before would claim bytes this part does not hold yet.
    // A record that is not a regular file is removed whole.
    await removeTree(fs, record);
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

  const removePart = async (): Promise<void> => {
    await unlessMissing(() => fs.unlink(part));
    await removeTree(fs, record);
  };
  let hash: string | null;
  try {
    hash = await hashOf(fs, part, file.bytes);
  } catch (error) {
    // Kept with its record, a part that gives a read error would fail every later attempt. The error
    // stays the card's: a hash_mismatch would count against the host.
    await removePart().catch(() => undefined);
    throw error;
  }
  if (hash !== file.sha256) {
    await removePart();
    return { ok: false, reason: 'hash_mismatch', resumed };
  }
  await fs.syncFile(part);
  await fs.rename(part, finished);
  await fs.syncDirectory(dir);
  await removeTree(fs, record);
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
       * something took the final name since the decide step; `cross_device`: the kernel refused
       * the hard links of D3 between the download and the staging tree (EXDEV), because the two
       * directories are on different mounts, such as two ReadWritePaths= entries of the unit
       * (infra/player-image/README.md 19.2): only a new image helps, so the log must say so;
       * otherwise the check's reason (D6).
       */
      readonly reason:
        TreeRefusal | 'missing_download' | 'target_exists' | 'wrong_release' | 'cross_device';
      readonly file?: number;
      /**
       * D6 found a downloaded file damaged (its size or hash, or a read error) after D1 had checked
       * it: the card did that, not the host (design 5.2). The file was deleted, to be fetched again.
       */
      readonly card?: true;
    };

/**
 * Removes `.staging-*` trees an earlier stage left (a supervisor that stopped in D2 to D6). One that
 * cannot be removed stays, for the launcher to delete at its start: thrown, its error would stop
 * every install for as long as it lasts.
 */
export async function removeStaging(fs: FileOps, paths: UpdatePaths): Promise<void> {
  for (const name of await fs.readdir(paths.releasesDir)) {
    if (!name.startsWith(STAGING_PREFIX)) continue;
    await removeTree(fs, join(paths.releasesDir, name)).catch(() => undefined);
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

/**
 * The check's reasons that mean one downloaded file is wrong: it is deleted and fetched again. A read
 * error too: kept, a file at its right size would fail every later attempt.
 */
const FILE_DAMAGE: ReadonlySet<TreeRefusal> = new Set<TreeRefusal>([
  'size_mismatch',
  'hash_mismatch',
  'io',
]);

/**
 * D2 to D7 for a release whose files are all downloaded (fetchFile). The final name must be free
 * (prepareTarget), or held by a copy that gives way (inspectTarget; with `replaceUnreadable`, also
 * one that cannot be read): that one goes to the trash once the new one has passed its check. Never
 * call it for the release that runs (installRelease refuses that).
 */
export async function stageRelease(
  fs: FileOps,
  paths: UpdatePaths,
  release: VerifiedReleaseFile,
  context: ReleaseContext,
  random: () => string = randomName,
  replaceUnreadable = false,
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
    try {
      await fs.link(source, join(staging, ...file.path.split('/')));
    } catch (error) {
      if (errorCode(error) !== 'EXDEV') throw error;
      await removeTree(fs, staging);
      return { ok: false, reason: 'cross_device' };
    }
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
      return { ok: false, reason: tree.reason, file: tree.file, card: true };
    }
    return tree.file === undefined
      ? { ok: false, reason: tree.reason }
      : { ok: false, reason: tree.reason, file: tree.file };
  }

  // D7: the one rename that installs it, then releases/ synced, then the download removed.
  const key = keyOf(release);
  const target = releaseDirOf(paths, key);
  const held = await inspectTarget(fs, paths, key, context);
  let trash: string | null = null;
  if (isReplaced(held, replaceUnreadable)) {
    // No sync between the two renames: after a cut the name holds the old copy, the new one, or
    // nothing, and the launcher checks what it starts.
    trash = await renameToTrash(fs, paths, releaseId(key), random);
  } else if (held.kind !== 'absent') {
    await removeTree(fs, staging);
    return { ok: false, reason: 'target_exists' };
  }
  try {
    await fs.rename(staging, target);
  } catch (error) {
    // The old copy takes its name back: its read may pass later, and the launcher empties the trash.
    if (trash !== null) await fs.rename(trash, target).catch(() => undefined);
    throw error;
  }
  await fs.syncDirectory(paths.releasesDir);
  // The release is installed by now: what cannot be deleted, the launcher deletes at its start.
  if (trash !== null) await removeTree(fs, trash).catch(() => undefined);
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
  /**
   * The release that runs now (null: the factory release). It is never installed over and never
   * removed as superseded.
   */
  readonly running: ReleaseKey | null;
  /** The room on the partition that is not the update's (checkSpace). */
  readonly keepFreeBytes: number;
  readonly syncEveryBytes?: number;
  readonly random?: () => string;
  /**
   * A held copy that cannot be read (UNREADABLE) gives way too. Only repair mode sets it, for a copy
   * it gave up as unreadable (repair.ts).
   */
  readonly replaceUnreadable?: boolean;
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
 * and synced parts are kept between attempts; download.ts decides when to try again. `found`:
 * what inspectTarget said of the final name, when the caller asked it already in this attempt, so
 * a tree that is there is not hashed twice.
 */
export async function installRelease(
  deps: InstallDeps,
  release: VerifiedReleaseFile,
  found?: TargetCheck,
): Promise<InstallResult> {
  const { fs, paths, context, source } = deps;
  const random = deps.random ?? randomName;
  const replaceUnreadable = deps.replaceUnreadable === true;
  const key = keyOf(release);
  if (sameKey(key, deps.running))
    throw new Error('stage: the running release is never installed over');
  const target = await prepareTarget(fs, paths, release, context, random, found, replaceUnreadable);
  if (target.kind === 'unreadable') return target;
  if (target.kind === 'staged') {
    // A cut after D7 can leave the download behind.
    await removeDownload(fs, paths, release.manifestHash);
    return { kind: 'staged', already: true };
  }
  await removeSuperseded(fs, paths, key, deps.running, random);
  // Before the space is counted: a staging tree left by a stage that stopped holds links to the
  // finished downloads, and counted first it would hide them from the download's own count, so
  // the bytes still needed would read as a whole release more.
  await removeStaging(fs, paths);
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
  const staged = await stageRelease(fs, paths, release, context, random, replaceUnreadable);
  return staged.ok ? { kind: 'staged', already: false } : { kind: 'stage_failed', result: staged };
}
