// Private keys: made by `keygen`, read by `sign` and `keyset`. No private key is ever in git: a
// key file inside this repository (found from this file's own place, so a copy without .git, such
// as a source export, is covered) or inside any git working tree is refused, for writing and for
// reading, after the path's links are resolved. A key file open to group or others (any of mode
// 077, as ssh judges a private key) is refused too. A key is given as the path of a PKCS#8 PEM
// file, never as an argument holding its bytes, and neither its bytes nor its parse errors are
// printed.
import { createPrivateKey, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { signingKeyOf, ToolError, writeNewFile, type SigningKey } from './common.ts';

/** The repository this tool is in: scripts/player-release/ is two levels below its root. */
const TOOL_REPOSITORY = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** A PEM private key file is far smaller than this. */
const KEY_FILE_MAX_BYTES = 16 * 1024;

const exists = async (path: string): Promise<boolean> =>
  lstat(path).then(
    () => true,
    () => false,
  );

/**
 * The working tree that holds `realDirectory` (a path with its links resolved), or null: the
 * nearest directory at or above it with a `.git` entry, a directory in a checkout or a file in a
 * worktree.
 */
async function gitTreeHolding(realDirectory: string): Promise<string | null> {
  let directory = realDirectory;
  for (;;) {
    if (await exists(join(directory, '.git'))) return directory;
    const parent = dirname(directory);
    if (parent === directory) return null;
    directory = parent;
  }
}

async function refuseInsideGitTree(realDirectory: string, path: string): Promise<void> {
  const repository = await realpath(TOOL_REPOSITORY);
  if (realDirectory === repository || realDirectory.startsWith(`${repository}${sep}`)) {
    throw new ToolError(
      `${path} is inside the repository ${repository}; a private key is kept outside every repository`,
    );
  }
  const tree = await gitTreeHolding(realDirectory);
  if (tree !== null) {
    throw new ToolError(
      `${path} is inside the git working tree ${tree}; a private key is kept outside every repository`,
    );
  }
}

export interface MadeKey {
  readonly path: string;
  readonly base64: string;
  readonly keyId: string;
}

/**
 * Makes an Ed25519 key pair and writes the private key, PKCS#8 PEM, mode 0600, to a new file at
 * `path`. Refused when the path exists or is inside a git working tree. Returns the public key and
 * its key identifier, which are not secret.
 */
export async function generateKeyFile(path: string): Promise<MadeKey> {
  const absolute = resolve(path);
  let parent: string;
  try {
    parent = await realpath(dirname(absolute));
  } catch {
    throw new ToolError(`the directory of ${path} does not exist`);
  }
  await refuseInsideGitTree(parent, path);
  const { privateKey } = generateKeyPairSync('ed25519');
  const key = signingKeyOf(privateKey, 'the new key');
  const pem = privateKey.export({ format: 'pem', type: 'pkcs8' });
  await writeNewFile(join(parent, basename(absolute)), Buffer.from(pem), 0o600);
  return { path: join(parent, basename(absolute)), base64: key.base64, keyId: key.keyId };
}

/**
 * Reads an Ed25519 private key from a PKCS#8 PEM file of mode 0600 or narrower, outside this
 * repository and every git working tree.
 */
export async function readKeyFile(path: string): Promise<SigningKey> {
  let real: string;
  try {
    real = await realpath(path);
  } catch {
    throw new ToolError(`the key file ${path} does not exist`);
  }
  await refuseInsideGitTree(dirname(real), path);
  const info = await lstat(real);
  if (!info.isFile() || info.size > KEY_FILE_MAX_BYTES) {
    throw new ToolError(`the key file ${path} is not a PEM private key file`);
  }
  if ((info.mode & 0o077) !== 0) {
    throw new ToolError(
      `the key file ${path} is open to group or others (mode ${(info.mode & 0o777).toString(8)}); chmod 600 it`,
    );
  }
  let privateKey: KeyObject;
  try {
    privateKey = createPrivateKey({ key: await readFile(real), format: 'pem' });
  } catch {
    // Not the parser's message: it is not needed to fix the file, and the file is a secret.
    throw new ToolError(`the key file ${path} is not a PEM private key`);
  }
  return signingKeyOf(privateKey, `the key file ${path}`);
}

/** Reads each key file; the same key twice is refused. */
export async function readKeyFiles(paths: readonly string[]): Promise<SigningKey[]> {
  const keys: SigningKey[] = [];
  for (const path of paths) keys.push(await readKeyFile(path));
  if (new Set(keys.map((key) => key.keyId)).size !== keys.length) {
    throw new ToolError('the same key is given twice');
  }
  return keys;
}
