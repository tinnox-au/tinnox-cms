// Signing a built release tree (docs/linux-player-update-design.md, section 3.2). Line 2 of the
// tree's release.json, the manifest the builder wrote, is kept byte for byte: only the envelope
// changes, so the manifest hash, and the directory name the device gives the release, are the
// same signed or not, and after a signature from a new key. The signatures already there are
// replaced by those of the keys given.
//
// Before any key is asked to sign, the tool checks: the manifest has no key twice and reads under
// the device's rules; its `imageFeatures`, when it has the field, is what the builder writes
// (section 17.8: known names, sorted, none twice, not empty) and the supervisor's reader finds
// the same names; and the tree's files are exactly those it lists. Before release.json is
// replaced, it checks: each signature verifies with the device's verifyRelease; and, when a key
// set and its roots are given, no key is a root and the release verifies under that set as a
// device would install it. The command always gives them (cli.ts); tests and the download tests'
// fake host may sign without. After, the device's whole-tree check must pass, or the old
// release.json is put back.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readReleaseNeeds } from '@tinnox/player-supervisor/update/image-features';
import {
  frameSignedFile,
  isPlainObject,
  readManifest,
  RELEASE_FILE,
  RELEASE_KIND,
  releaseDirectoryName,
  verifyRelease,
  type ReleaseFile,
  type ReleaseManifest,
} from '@tinnox/player-supervisor/update/release';
import {
  readRoots,
  TRIAL_LIMITS,
  verifyKeySet,
  type KeyRecord,
  type KeySet,
} from '@tinnox/player-supervisor/update/keyset';
import { checkFactoryTree, checkReleaseTree } from '@tinnox/player-supervisor/update/tree-check';
import {
  parseStrictJson,
  replaceFile,
  sha256Hex,
  signFile,
  ToolError,
  type Signer,
} from './common.ts';
import { declaredNeeds, sameFeatures } from './features.ts';
import { listReleaseFiles } from './tree.ts';

/** A key set and the roots that sign it, to check a release against before it is published. */
export interface TrustFiles {
  readonly roots: Uint8Array;
  readonly keySet: Uint8Array;
}

export interface SignInput {
  /** The release tree, as `build` made it. */
  readonly dir: string;
  /**
   * The keys to sign with, key files or keys in AWS KMS; none writes the factory form, an envelope
   * with no signatures.
   */
  readonly keys: readonly Signer[];
  readonly trust?: TrustFiles;
}

export interface SignedRelease {
  /** The image features the release needs, as its manifest holds them; empty for none. */
  readonly imageFeatures: readonly string[];
  readonly manifestHash: string;
  /** `<sequence>-<hash12>`: the directory name the device installs it under. */
  readonly directoryName: string;
  readonly keyIds: readonly string[];
}

const sameFiles = (a: readonly ReleaseFile[], b: readonly ReleaseFile[]): boolean =>
  a.length === b.length &&
  a.every((file, index) => {
    const other = b[index];
    return (
      other !== undefined &&
      file.path === other.path &&
      file.bytes === other.bytes &&
      file.sha256 === other.sha256
    );
  });

/**
 * A key set that holds only `keys`, each allowed this release's product, environment and
 * sequence: to check the signatures alone, with the device's own verifyRelease.
 */
function keySetOf(keys: readonly Signer[], manifest: ReleaseManifest): KeySet {
  const records = new Map<string, KeyRecord>(
    keys.map((key) => [
      key.keyId,
      {
        keyId: key.keyId,
        algorithm: 'ed25519',
        publicKey: key.publicKey,
        status: 'active',
        sequences: { from: manifest.sequence, to: manifest.sequence },
        products: [manifest.product],
        environments: [manifest.environment],
      },
    ]),
  );
  return {
    version: 1,
    minSequence: 0,
    revokedRoots: new Set(),
    keys: records,
    limits: TRIAL_LIMITS,
    hash: '',
    fileBytes: Buffer.alloc(0),
  };
}

/** What a device that installs this release would check it with, under `keySet`. */
export const installContext = (keySet: KeySet, manifest: ReleaseManifest) => ({
  keySet,
  purpose: 'install' as const,
  product: manifest.product,
  environment: manifest.environment,
  // The image's Node is the release's own requirement: what is checked here is the signature.
  nodeVersion: manifest.requires.node,
});

/**
 * The image features a manifest needs (section 17), for a release about to be signed or
 * published. The frozen reader drops the field, so it is judged here: a manifest that has it
 * must hold what the builder writes (declaredNeeds), and the reader a device's supervisor decides
 * a skip with must find the same names in the file. A field under `requires`, or its name in
 * `critical`, never comes this far: the frozen reader refuses both.
 */
function readNeeds(bytes: Uint8Array, body: Buffer, json: unknown): readonly string[] {
  let names: readonly string[] = [];
  if (isPlainObject(json) && Object.hasOwn(json, 'imageFeatures')) {
    const declared = declaredNeeds(json['imageFeatures']);
    if (!declared.ok) {
      throw new ToolError(`the manifest's image features are refused: ${declared.problem}`);
    }
    names = declared.names;
  }
  const read = readReleaseNeeds(bytes, sha256Hex(body));
  if (read.kind !== 'needs' || !sameFeatures(read.names, names)) {
    throw new ToolError(
      `the device's reader does not find the manifest's image features (${read.kind})`,
    );
  }
  return names;
}

/**
 * Reads the line 2 of a release.json the builder wrote, held to the format's rules and, for its
 * image features, to the builder's.
 */
export function readReleaseBody(
  bytes: Uint8Array,
  name: string = RELEASE_FILE,
): {
  body: Buffer;
  manifest: ReleaseManifest;
  signatures: number;
  /** The image features the release needs, sorted; empty for none. */
  imageFeatures: readonly string[];
} {
  const framed = frameSignedFile(bytes, RELEASE_KIND);
  if (!framed.ok) throw new ToolError(`${name} is not a release file (${framed.reason})`);
  const { body } = framed.file;
  const json = parseStrictJson(body.toString('utf8'), 'the manifest');
  const parsed = readManifest(json);
  if (!parsed.ok) throw new ToolError(`the manifest breaks the format (${parsed.reason})`);
  return {
    body,
    manifest: parsed.manifest,
    signatures: framed.file.signatures.length,
    imageFeatures: readNeeds(bytes, body, json),
  };
}

function checkTrust(
  bytes: Buffer,
  manifest: ReleaseManifest,
  keys: readonly Signer[],
  trust: TrustFiles,
): void {
  const roots = readRoots(trust.roots);
  if (!roots.ok) throw new ToolError('the roots file does not read (roots)');
  // A root signs key sets only. Its key on a signing host is the loss the roots exist to survive.
  for (const key of keys) {
    if (roots.roots.roots.has(key.keyId)) {
      throw new ToolError(`the key ${key.keyId} is a root; a root signs key sets, never a release`);
    }
  }
  const keySet = verifyKeySet(trust.keySet, roots.roots, null);
  if (!keySet.ok) {
    throw new ToolError(`the key set does not verify under the roots (${keySet.reason})`);
  }
  const verified = verifyRelease(bytes, installContext(keySet.keySet, manifest));
  if (!verified.ok) {
    throw new ToolError(`the key set does not admit this release (${verified.reason})`);
  }
}

/** Signs the release tree at `dir` (or writes its factory form) and checks it as a device would. */
export async function signRelease(input: SignInput): Promise<SignedRelease> {
  const path = join(input.dir, RELEASE_FILE);
  const before = await readFile(path);
  const { body, manifest, imageFeatures } = readReleaseBody(before);
  if (!sameFiles(await listReleaseFiles(input.dir), manifest.files)) {
    throw new ToolError(
      "the tree's files are not those its manifest lists: it changed after the build; build it again",
    );
  }

  const bytes = await signFile(RELEASE_KIND, body, input.keys);
  // What a device reads: line 2 unchanged, each signature good on its own.
  const reread = readReleaseBody(bytes);
  if (!reread.body.equals(body)) throw new ToolError('line 2 changed while signing');
  for (const key of input.keys) {
    const verified = verifyRelease(bytes, installContext(keySetOf([key], manifest), manifest));
    if (!verified.ok) {
      throw new ToolError(`the signature of key ${key.keyId} does not verify (${verified.reason})`);
    }
  }
  if (input.trust !== undefined) checkTrust(bytes, manifest, input.keys, input.trust);

  await replaceFile(path, bytes);
  const tree =
    input.keys.length === 0
      ? await checkFactoryTree(input.dir)
      : await checkReleaseTree(input.dir, {
          ...installContext(keySetOf(input.keys, manifest), manifest),
          checkName: false,
        });
  if (!tree.ok) {
    await replaceFile(path, before);
    throw new ToolError(`the device's tree check refuses the signed release (${tree.reason})`);
  }
  const manifestHash = sha256Hex(body);
  return {
    imageFeatures,
    manifestHash,
    directoryName: releaseDirectoryName(manifest.sequence, manifestHash),
    keyIds: input.keys.map((key) => key.keyId),
  };
}
