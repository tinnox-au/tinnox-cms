// The file host's layout in a local directory (docs/linux-player-update-design.md, section 9):
//   <base>/<product>/<sequence>/release.json
//   <base>/<product>/<sequence>/<sha256>        one per file of the release, named by its hash
//   <base>/<product>/keyset-<version>
// A static host serves the directory as it is; the download tests' fake host serves from it.
// Publishing again is allowed when the bytes are the same, and refused when they differ: a
// published file never changes. The one exception is release.json signed again (after a key
// rotation, section 3.2): its line 2, the manifest, must be the same byte for byte, so the release
// and its hash are the same and only the signatures change. Nothing here checks a signature: the
// device does.
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  frameSignedFile,
  isPlainObject,
  isWhole,
  KEYSET_KIND,
  PRODUCT,
  RELEASE_FILE,
  RELEASE_KIND,
} from '@tinnox/player-supervisor/update/release';
import { parseStrictJson, replaceFile, sha256Hex, ToolError, writeNewFile } from './common.ts';
import { readReleaseBody } from './sign.ts';

/**
 * Writes `bytes` at `path`, or finds the same bytes there already. `sameRelease`, for a
 * release.json, also takes one whose manifest is the same and replaces it.
 */
async function place(
  path: string,
  bytes: Uint8Array,
  sameRelease?: (there: Buffer) => boolean,
): Promise<void> {
  const there = await readFile(path).catch(() => null);
  if (there === null) {
    await writeNewFile(path, bytes);
  } else if (there.equals(bytes)) {
    return;
  } else if (sameRelease?.(there) === true) {
    await replaceFile(path, bytes);
  } else {
    throw new ToolError(
      `${path} is published already with other bytes; a published file never changes`,
    );
  }
}

/** Copies a signed release tree into the host's layout under `base`. Returns its directory. */
export async function publishRelease(treeDir: string, base: string): Promise<string> {
  const releaseFile = await readFile(join(treeDir, RELEASE_FILE));
  const { body, manifest, signatures } = readReleaseBody(releaseFile);
  if (signatures === 0) {
    throw new ToolError('the release is unsigned (the factory form); sign it before publishing');
  }
  const dir = join(base, manifest.product, String(manifest.sequence));
  await mkdir(dir, { recursive: true });
  for (const file of manifest.files) {
    const bytes = await readFile(join(treeDir, ...file.path.split('/')));
    if (bytes.length !== file.bytes || sha256Hex(bytes) !== file.sha256) {
      throw new ToolError(`${file.path} is not the file the manifest lists; build and sign again`);
    }
    await place(join(dir, file.sha256), bytes);
  }
  // Last, so a release.json on the host always has its files beside it.
  await place(join(dir, RELEASE_FILE), releaseFile, (there) => {
    const framed = frameSignedFile(there, RELEASE_KIND);
    return framed.ok && framed.file.body.equals(body);
  });
  return dir;
}

/** Copies a signed key set to `<base>/<product>/keyset-<version>`. Returns its path. */
export async function publishKeySet(file: string, base: string, product: string): Promise<string> {
  if (!PRODUCT.test(product)) throw new ToolError(`${product} is not a product name`);
  const bytes = await readFile(file);
  const framed = frameSignedFile(bytes, KEYSET_KIND);
  if (!framed.ok) throw new ToolError(`${file} is not a key set file (${framed.reason})`);
  const body = parseStrictJson(framed.file.body.toString('utf8'), 'the key set');
  const version = isPlainObject(body) ? body['version'] : undefined;
  if (!isWhole(version, 1, Number.MAX_SAFE_INTEGER)) {
    throw new ToolError(`${file} has no version`);
  }
  await mkdir(join(base, product), { recursive: true });
  const path = join(base, product, `keyset-${version}`);
  await place(path, bytes);
  return path;
}
