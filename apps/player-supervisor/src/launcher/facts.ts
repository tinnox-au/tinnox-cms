// The whole check of one release before the launcher may start it (docs/linux-player-update-
// design.md, section 2, step 3), turned into the facts the selection logic decides on
// (selection.ts, ReleaseFacts). The check itself is tree-check.ts: the signature under the key
// set held now, the key's limits, the requirements, the directory's name and every file.
//
// Only damage to the release itself moves it to the trash (design section 13): a failure after a
// signature verified, in its files or in what its signed manifest says. A failure the device may
// have caused (a read that failed, the key set held, this image's product, environment or Node)
// makes it `unusable`: skipped now and kept, so a sick card or a torn key set never deletes a good
// release. A revoked key is a fact of its own.
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import type { KeySet } from '../update/keyset.ts';
import {
  errorCode,
  maxSignedFileBytes,
  readBoundedFile,
  readUnsignedRelease,
  RELEASE_FILE,
  RELEASE_KIND,
  releaseDirectoryName,
  type ReleaseManifest,
} from '../update/release.ts';
import {
  FACTORY,
  sequenceOfId,
  type ManifestFacts,
  type ReleaseFacts,
  type ReleaseId,
} from '../update/selection.ts';
import {
  checkFactoryTree,
  checkReleaseTree,
  type TreeRefusal,
  type TreeResult,
} from '../update/tree-check.ts';

export interface CheckContext {
  readonly releasesDir: string;
  readonly factoryDir: string;
  /** Null when no key set counts (section 3.3): no signed release can then be checked. */
  readonly keySet: KeySet | null;
  readonly product: string;
  readonly environment: string;
}

/** The facts, and the check's own result for the log: `ok` or a reason code. */
export interface CheckedRelease {
  readonly facts: ReleaseFacts;
  readonly result: string;
  /** For a listed file that is missing or does not match: its index in the manifest. */
  readonly file?: number;
  /** The sequence the verified (or, for the factory release, read) manifest names. */
  readonly sequence?: number;
}

const manifestFacts = (manifest: ReleaseManifest, manifestHash: string): ManifestFacts => ({
  sequence: manifest.sequence,
  manifestHash,
  minSequence: manifest.minSequence,
  state: { reads: manifest.state.reads, writes: manifest.state.writes },
});

const refusal = (tree: Extract<TreeResult, { ok: false }>) =>
  tree.file === undefined ? { result: tree.reason } : { result: tree.reason, file: tree.file };

/**
 * Whose fault each refusal of the tree check is, once a signature has verified. `release`: its
 * own damage (its files, its name, or a signed manifest this launcher cannot take, which never
 * changes on this device), so the directory is moved to the trash. `device`: it may be the
 * device's (a read that failed, the key set held, the image's settings or its Node), so the
 * directory is kept. Every refusal is named: a new one does not compile until it is placed here.
 * The refusals that only come before a signature are `device` like any other the release cannot
 * answer for; checkRelease never asks for them (`signed` is false then).
 */
const FAULT: Readonly<Record<TreeRefusal, 'release' | 'device'>> = {
  size_mismatch: 'release',
  hash_mismatch: 'release',
  missing: 'release',
  unlisted: 'release',
  not_regular: 'release',
  name_mismatch: 'release',
  manifest: 'release',
  format_version: 'release',
  critical: 'release',
  min_sequence: 'release',
  state: 'release',
  requires: 'release',
  files: 'release',
  total_bytes: 'release',
  io: 'device',
  not_directory: 'device',
  too_large: 'device',
  framing: 'device',
  envelope: 'device',
  too_many_signatures: 'device',
  duplicate_key_id: 'device',
  signature: 'device',
  key_revoked: 'device',
  key_retired: 'device',
  wrong_product: 'device',
  wrong_environment: 'device',
  key_product: 'device',
  key_environment: 'device',
  out_of_range: 'device',
  requires_unmet: 'device',
};

/**
 * The manifest of a release whose only verified signatures are under revoked keys: read for its
 * state levels only (selection.ts, the request that replaces it), and only when it names this
 * directory. Null when it cannot be read.
 */
async function revokedManifest(dir: string, id: ReleaseId): Promise<ManifestFacts | null> {
  const file = await readBoundedFile(join(dir, RELEASE_FILE), maxSignedFileBytes(RELEASE_KIND));
  const read = file.ok ? readUnsignedRelease(file.bytes) : null;
  if (read === null || !read.ok) return null;
  if (releaseDirectoryName(read.manifest.sequence, read.manifestHash) !== id) return null;
  return manifestFacts(read.manifest, read.manifestHash);
}

/**
 * The factory release is checked for damage only and runs whatever the result. When its files are
 * damaged but its manifest can still be read, the manifest is given with the damage: the decision
 * needs its state levels to choose repair mode (section 2).
 */
async function checkFactory(dir: string): Promise<CheckedRelease> {
  const tree = await checkFactoryTree(dir);
  if (tree.ok) {
    return {
      facts: { check: 'ok', manifest: manifestFacts(tree.manifest, tree.manifestHash) },
      result: 'ok',
      sequence: tree.manifest.sequence,
    };
  }
  const file = await readBoundedFile(join(dir, RELEASE_FILE), maxSignedFileBytes(RELEASE_KIND));
  const read = file.ok ? readUnsignedRelease(file.bytes) : null;
  if (read === null || !read.ok)
    return { facts: { check: 'damaged', manifest: null }, ...refusal(tree) };
  return {
    facts: { check: 'damaged', manifest: manifestFacts(read.manifest, read.manifestHash) },
    ...refusal(tree),
    sequence: read.manifest.sequence,
  };
}

/** Checks one release by its directory name (or FACTORY). Never throws for a check that fails. */
export async function checkRelease(id: ReleaseId, context: CheckContext): Promise<CheckedRelease> {
  if (id === FACTORY) return checkFactory(context.factoryDir);
  if (sequenceOfId(id) === null) return { facts: { check: 'absent' }, result: 'not_a_release' };
  const dir = join(context.releasesDir, id);
  try {
    await lstat(dir);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return { facts: { check: 'absent' }, result: 'absent' };
  }
  // Without a key set nothing can be verified. The image's trust is broken, not the release:
  // it is skipped and never moved to the trash.
  if (context.keySet === null) return { facts: { check: 'unusable' }, result: 'no_keyset' };
  const tree = await checkReleaseTree(dir, {
    keySet: context.keySet,
    purpose: 'start',
    product: context.product,
    environment: context.environment,
  });
  if (tree.ok) {
    return {
      facts: { check: 'ok', manifest: manifestFacts(tree.manifest, tree.manifestHash) },
      result: 'ok',
      sequence: tree.manifest.sequence,
    };
  }
  if (tree.reason === 'key_revoked') {
    return {
      facts: { check: 'revoked', manifest: await revokedManifest(dir, id) },
      ...refusal(tree),
    };
  }
  if (tree.signed && FAULT[tree.reason] === 'release') {
    return { facts: { check: 'damaged', manifest: null }, ...refusal(tree) };
  }
  return { facts: { check: 'unusable' }, ...refusal(tree) };
}
