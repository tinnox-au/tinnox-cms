// The whole-tree check of an installed release directory (docs/linux-player-update-design.md,
// section 2, "How the running release is chosen", step 3). The launcher runs it at every start,
// and the supervisor on a staged tree before the rename that installs it (section 6, D6). Frozen
// into the device image: `node:` modules and its own folder only.
//
// A directory passes when:
//   - its `release.json` verifies (release.ts) for the purpose given;
//   - its own name is `<sequence>-<hash12>` of that manifest (not for a staging tree);
//   - walked with `lstat`, it holds only directories and regular files: a link, a pipe, a socket
//     or a device refuses it;
//   - it holds no file and no directory that the manifest does not name, other than
//     `release.json` at the top and the directories the listed paths need;
//   - every listed file is there, opened with O_NOFOLLOW, and its size and SHA-256 match.
// The factory release (/opt/tinnox/factory) is unsigned and trusted by its place (U1): it is
// checked for damage against its own manifest only, and its name is not checked.
//
// Results name a reason code and, for a file of the manifest, its index in `files`. Never a path
// or a name read from the disk: a name in the tree is whatever was put there. A failure also says
// whether a signature had verified before it (`signed`): only then is it a fact about the release
// itself (its files, or what its signed manifest says). Before it, the trouble may be the device's
// (the key set held, a read that failed), and the launcher keeps the directory (facts.ts).
import { createHash } from 'node:crypto';
import { lstat, open, opendir, type FileHandle } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  errorCode,
  maxSignedFileBytes,
  NOT_REGULAR_CODES,
  READ_FLAGS,
  readBoundedFile,
  readUnsignedRelease,
  RELEASE_FILE,
  RELEASE_KIND,
  releaseDirectoryName,
  verifyRelease,
  type FileRefusal,
  type ReleaseContext,
  type ReleaseFile,
  type ReleaseManifest,
  type ReleaseRefusal,
} from './release.ts';

/** Bytes read at a time while a file is hashed. */
const CHUNK_BYTES = 64 * 1024;

export type TreeRefusal =
  | ReleaseRefusal
  | FileRefusal
  /** The path is not a directory (a link to one included). */
  | 'not_directory'
  /** The directory's name is not `<sequence>-<hash12>` of its manifest. */
  | 'name_mismatch'
  /** A file or directory the manifest does not name. */
  | 'unlisted'
  /** Something that is neither a directory nor a regular file. */
  | 'not_regular'
  | 'size_mismatch'
  | 'hash_mismatch';

export type TreeResult =
  | {
      readonly ok: true;
      readonly manifest: ReleaseManifest;
      readonly manifestHash: string;
      /** The key that admitted it; null for the factory release. */
      readonly keyId: string | null;
    }
  | {
      readonly ok: false;
      readonly reason: TreeRefusal;
      /** For a listed file that is missing or does not match: its index in `files`. */
      readonly file?: number;
      /**
       * A signature over line 2 had verified under a key of the key set when the check failed:
       * the files or the signed manifest are wrong, not the key set or the read. Never true for
       * the factory release, which has no signature.
       */
      readonly signed: boolean;
    };

export interface TreeCheckOptions extends ReleaseContext {
  /**
   * Whether the directory's own name must be `<sequence>-<hash12>`. True (the default) for an
   * installed release; false for a staging tree, whose name is `.staging-<random>`.
   */
  readonly checkName?: boolean;
}

type Refused = Extract<TreeResult, { ok: false }>;

const refuse = (reason: TreeRefusal, file?: number): Refused =>
  file === undefined
    ? { ok: false, reason, signed: false }
    : { ok: false, reason, file, signed: false };

/**
 * For each refusal of verifyRelease (release.ts), whether a signature had verified under a key
 * that counts when it was given: verifyRelease reads line 2 only then, so every refusal about the
 * manifest's content comes after. Every refusal is named: a new one does not compile until it is
 * placed here, since `after` is what lets the launcher delete a release (facts.ts).
 */
const SIGNATURE_STAGE: Readonly<Record<ReleaseRefusal, 'before' | 'after'>> = {
  too_large: 'before',
  framing: 'before',
  envelope: 'before',
  too_many_signatures: 'before',
  duplicate_key_id: 'before',
  signature: 'before',
  key_revoked: 'before',
  key_retired: 'before',
  manifest: 'after',
  format_version: 'after',
  critical: 'after',
  min_sequence: 'after',
  state: 'after',
  requires: 'after',
  files: 'after',
  total_bytes: 'after',
  wrong_product: 'after',
  wrong_environment: 'after',
  key_product: 'after',
  key_environment: 'after',
  out_of_range: 'after',
  requires_unmet: 'after',
};

const afterSignature = (refused: Refused): Refused => ({ ...refused, signed: true });

/** Whether `dir` is a directory, not followed through a link. */
async function directoryRefusal(dir: string): Promise<Refused | null> {
  try {
    const info = await lstat(dir);
    return info.isDirectory() ? null : refuse('not_directory');
  } catch (error) {
    return refuse(errorCode(error) === 'ENOENT' ? 'missing' : 'io');
  }
}

/**
 * Hashes one listed file. `expected` came from the walk's lstat; the opened file must be the
 * same, and no more than its declared size is read.
 */
async function checkFile(
  path: string,
  expected: { readonly ino: number; readonly dev: number },
  bytes: number,
  sha256: string,
  index: number,
): Promise<Refused | null> {
  let handle: FileHandle;
  try {
    handle = await open(path, READ_FLAGS);
  } catch (error) {
    const code = errorCode(error);
    if (code === 'ENOENT') return refuse('missing', index);
    return refuse(code !== null && NOT_REGULAR_CODES.has(code) ? 'not_regular' : 'io', index);
  }
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.ino !== expected.ino || info.dev !== expected.dev) {
      return refuse('not_regular', index);
    }
    if (info.size !== bytes) return refuse('size_mismatch', index);
    const hash = createHash('sha256');
    const chunk = Buffer.alloc(Math.min(CHUNK_BYTES, bytes + 1));
    let total = 0;
    // One byte past the declared size is asked for, so a file that grew is noticed.
    for (;;) {
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, total);
      if (bytesRead === 0) break;
      total += bytesRead;
      if (total > bytes) return refuse('size_mismatch', index);
      hash.update(chunk.subarray(0, bytesRead));
    }
    if (total !== bytes) return refuse('size_mismatch', index);
    return hash.digest('hex') === sha256 ? null : refuse('hash_mismatch', index);
  } catch {
    return refuse('io', index);
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/** Walks the tree against the manifest. */
async function walkTree(dir: string, manifest: ReleaseManifest): Promise<Refused | null> {
  const files = new Map<string, { readonly index: number; readonly file: ReleaseFile }>();
  const directories = new Set<string>();
  manifest.files.forEach((file, index) => {
    files.set(file.path, { index, file });
    const segments = file.path.split('/');
    for (let depth = 1; depth < segments.length; depth += 1) {
      directories.add(segments.slice(0, depth).join('/'));
    }
  });
  const seen = new Set<number>();

  const walk = async (relative: string): Promise<Refused | null> => {
    const absolute = relative === '' ? dir : join(dir, relative);
    // A directory is read one entry at a time: one with a million names is refused at the first
    // unlisted one, never read into memory whole.
    const listing = await opendir(absolute);
    try {
      for (let entry = await listing.read(); entry !== null; entry = await listing.read()) {
        const path = relative === '' ? entry.name : `${relative}/${entry.name}`;
        const info = await lstat(join(absolute, entry.name));
        if (info.isDirectory()) {
          if (!directories.has(path)) return refuse('unlisted');
          const inner = await walk(path);
          if (inner !== null) return inner;
          continue;
        }
        if (!info.isFile()) return refuse('not_regular');
        // release.json was read and verified before the walk.
        if (path === RELEASE_FILE) continue;
        const listed = files.get(path);
        if (listed === undefined) return refuse('unlisted');
        const { index, file } = listed;
        const failed = await checkFile(
          join(absolute, entry.name),
          info,
          file.bytes,
          file.sha256,
          index,
        );
        if (failed !== null) return failed;
        seen.add(index);
      }
    } finally {
      await listing.close().catch(() => undefined);
    }
    return null;
  };

  try {
    const failed = await walk('');
    if (failed !== null) return failed;
  } catch {
    return refuse('io');
  }
  for (let index = 0; index < manifest.files.length; index += 1) {
    if (!seen.has(index)) return refuse('missing', index);
  }
  return null;
}

async function readReleaseFile(dir: string): Promise<{ bytes: Buffer } | Refused> {
  const read = await readBoundedFile(join(dir, RELEASE_FILE), maxSignedFileBytes(RELEASE_KIND));
  return read.ok ? { bytes: read.bytes } : refuse(read.reason);
}

/**
 * Checks an installed (or staged) release directory whole: its signed manifest for the purpose
 * given, its name, and every file. Reads at most the manifest's declared bytes.
 */
export async function checkReleaseTree(
  dir: string,
  options: TreeCheckOptions,
): Promise<TreeResult> {
  const notDirectory = await directoryRefusal(dir);
  if (notDirectory !== null) return notDirectory;
  const file = await readReleaseFile(dir);
  if ('ok' in file) return file;
  const verified = verifyRelease(file.bytes, options);
  if (!verified.ok) {
    const refused = refuse(verified.reason);
    return SIGNATURE_STAGE[verified.reason] === 'after' ? afterSignature(refused) : refused;
  }
  const { manifest, manifestHash, keyId } = verified;
  if (
    (options.checkName ?? true) &&
    basename(dir) !== releaseDirectoryName(manifest.sequence, manifestHash)
  ) {
    return afterSignature(refuse('name_mismatch'));
  }
  const failed = await walkTree(dir, manifest);
  return failed === null ? { ok: true, manifest, manifestHash, keyId } : afterSignature(failed);
}

/**
 * Checks the factory release for damage: its unsigned manifest's framing and rules, and every
 * file. No key, product, environment or name is checked (U1, section 2 step 4). The launcher
 * runs it whatever the result; the result is for the log.
 */
export async function checkFactoryTree(dir: string): Promise<TreeResult> {
  const notDirectory = await directoryRefusal(dir);
  if (notDirectory !== null) return notDirectory;
  const file = await readReleaseFile(dir);
  if ('ok' in file) return file;
  const read = readUnsignedRelease(file.bytes);
  if (!read.ok) return refuse(read.reason);
  const failed = await walkTree(dir, read.manifest);
  return (
    failed ?? { ok: true, manifest: read.manifest, manifestHash: read.manifestHash, keyId: null }
  );
}
