// What the release tool's tests share: keys made as they run (no key is written into the
// repository), a small player build and supervisor in a temporary directory, and trust files the
// tool makes itself.
import { generateKeyPairSync } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach } from 'vitest';
import { RELEASE_FILE, RELEASE_KIND } from '@tinnox/player-supervisor/update/release';
import { assembleRelease, IMAGE_PRODUCT, type BuiltRelease } from './build.ts';
import { encodeSignedFile, signingKeyOf, type Signer, type SigningKey } from './common.ts';
import { IMAGE_NODE } from './tree.ts';
import { buildKeySet, rootsFile } from './trust.ts';

export const ORIGIN = 'https://api.example.test';
/** The image's Node as `process.versions.node` gives it, for a check run on another Node. */
export const IMAGE_NODE_VERSION = `${IMAGE_NODE}.0`;
export const FILE_BASE = 'https://files.example.test/player';

const made: string[] = [];
afterEach(async () => {
  for (const dir of made.splice(0)) await rm(dir, { recursive: true, force: true });
});

/** A temporary directory, removed after the test. */
export async function temporaryDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'tinnox-release-test-'));
  made.push(dir);
  return dir;
}

export const newKey = (): SigningKey =>
  signingKeyOf(generateKeyPairSync('ed25519').privateKey, 'a test key');

/** The device page of a player built for `origin`, with the build's Content-Security-Policy. */
export const playerPage = (origin: string): string =>
  `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'self'; connect-src 'self' ${origin}; frame-src https:; object-src 'none'"><title>player</title><script src="assets/app.js"></script>`;

/** A small player build for ORIGIN: a page, a script, a nested asset. */
export const PLAYER_FILES: Readonly<Record<string, string>> = {
  'index.html': playerPage(ORIGIN),
  'assets/app.js': 'console.log("player");\n',
  'assets/fonts/body.woff2': 'woff2',
};

export const SUPERVISOR =
  'import { createServer } from "node:http";\nconst load = () => import("node:fs");\nexport { createServer, load };\n';

export async function writeFiles(
  root: string,
  files: Readonly<Record<string, string>>,
): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    const target = join(root, ...path.split('/'));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, text);
  }
}

export interface Inputs {
  readonly playerDir: string;
  readonly supervisorFile: string;
  readonly outDir: string;
}

/** A player build and a supervisor file in a new temporary directory, and where the tree goes. */
export async function buildInputs(
  player: Readonly<Record<string, string>> = PLAYER_FILES,
  supervisor = SUPERVISOR,
): Promise<Inputs> {
  const dir = await temporaryDir();
  const playerDir = join(dir, 'player');
  await writeFiles(playerDir, player);
  const supervisorFile = join(dir, 'supervisor.mjs');
  await writeFile(supervisorFile, supervisor);
  return { playerDir, supervisorFile, outDir: join(dir, 'release') };
}

/**
 * A release tree with an unsigned release.json, sequence 7, that needs `imageFeatures`. A
 * reserved name is allowed: these trees are for tests of what reads a release, and two of the
 * three known names are reserved. The refusal itself is tested where `build` is.
 */
export async function builtTree(imageFeatures: readonly string[] = []): Promise<BuiltRelease> {
  return assembleRelease({
    ...(await buildInputs()),
    environment: ORIGIN,
    fileBase: FILE_BASE,
    sequence: 7,
    version: '0.5.0',
    minSequence: 3,
    issuedAt: '2026-12-10T03:00:00Z',
    imageFeatures,
    allowReservedFeatures: true,
  });
}

/**
 * The text of a tree's release.json with `from` in its line 2 replaced by `to`, written back in
 * the factory form: a manifest the builder would not write. Returns the new line 2.
 */
export async function rewriteManifest(dir: string, from: string, to: string): Promise<Buffer> {
  const path = join(dir, RELEASE_FILE);
  const line = (await readFile(path, 'utf8')).split('\n')[1] ?? '';
  if (!line.includes(from)) throw new Error(`the manifest does not hold ${from}`);
  const body = Buffer.from(line.replace(from, to));
  await writeFile(path, encodeSignedFile(RELEASE_KIND, body, []));
  return body;
}

export interface TestTrust {
  readonly rootKeys: readonly SigningKey[];
  readonly roots: Buffer;
  readonly keySet: Buffer;
}

/** A key set spec naming `releaseKeys`, each active for sequences `from` to `to`. */
export const specFor = (
  releaseKeys: readonly Signer[],
  options: { version?: number; from?: number; to?: number; extra?: object } = {},
): string =>
  JSON.stringify({
    version: options.version ?? 1,
    keys: releaseKeys.map((key) => ({
      key: key.base64,
      status: 'active',
      sequences: { from: options.from ?? 1, to: options.to ?? 1000 },
      products: [IMAGE_PRODUCT],
      environments: [ORIGIN],
    })),
    ...options.extra,
  });

/** Three roots (any two sign a key set) and key set version 1 naming `releaseKeys`. */
export function trustFor(
  releaseKeys: readonly Signer[],
  options: { from?: number; to?: number } = {},
): TestTrust {
  const rootKeys = [newKey(), newKey(), newKey()];
  const roots = rootsFile({ roots: rootKeys.map((key) => key.base64), threshold: 2 });
  const { bytes } = buildKeySet({
    spec: specFor(releaseKeys, options),
    rootKeys: rootKeys.slice(0, 2),
    roots,
  });
  return { rootKeys, roots, keySet: bytes };
}
