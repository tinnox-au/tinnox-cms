// What the tests of the release format, the launcher, the signing tool and staging share: keys
// made as the tests run, and the files signed with them. No key is ever written into the
// repository: every key here lives in memory, and trees go to a temporary directory the caller
// makes and removes.
//
//   const trust = makeTrust();                         // 3 roots (2 needed), one release key
//   const tree = await writeReleaseTree(parent, { signers: [trust.releaseKey] });
//   await checkReleaseTree(tree.dir, trust.context('start'));
//
// And the fast-check generators of release.property.test.ts: a change of one byte and a cut of a
// signed file. They are drawn for a file of a given length, so every position can be reached.
import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import fc from 'fast-check';
import { readRoots, verifyKeySet, type KeySet, type KeyStatus, type Roots } from './keyset.ts';
import {
  KEYSET_KIND,
  RELEASE_FILE,
  RELEASE_KIND,
  releaseDirectoryName,
  signedMessage,
  type ReleaseContext,
  type ReleasePurpose,
  type SignedKind,
} from './release.ts';
import { STATE_READS, STATE_WRITES } from './state-level.ts';

export const TEST_PRODUCT = 'player-device-linux';
export const TEST_ENVIRONMENT = 'https://api.example.test';
/**
 * The stored-state levels a test release names: this supervisor's own (state-level.ts), as the
 * release builder writes them, so that a test can offer such a release to the real updater.
 */
export const TEST_STATE = { reads: [...STATE_READS], writes: STATE_WRITES };

export interface TestKey {
  readonly privateKey: KeyObject;
  readonly publicKey: KeyObject;
  /** The raw 32-byte public key. */
  readonly raw: Buffer;
  /** `raw` in base64, as roots.json and a key record hold it. */
  readonly base64: string;
  readonly keyId: string;
}

/** A new Ed25519 key pair. */
export function makeKey(): TestKey {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const jwk = publicKey.export({ format: 'jwk' });
  const raw = Buffer.from(jwk.x ?? '', 'base64url');
  return {
    privateKey,
    publicKey,
    raw,
    base64: raw.toString('base64'),
    keyId: createHash('sha256').update(raw).digest('hex').slice(0, 16),
  };
}

type Json = Record<string, unknown>;

const bodyBytes = (body: Json | string | Uint8Array): Buffer =>
  typeof body === 'string'
    ? Buffer.from(body, 'utf8')
    : body instanceof Uint8Array
      ? Buffer.from(body)
      : Buffer.from(JSON.stringify(body), 'utf8');

/** One signature of the envelope: over the kind's prefix and `body`. */
export function signatureOf(
  kind: SignedKind,
  body: Json | string | Uint8Array,
  key: TestKey,
): { keyId: string; sig: string } {
  const sig = sign(null, signedMessage(kind, bodyBytes(body)), key.privateKey);
  return { keyId: key.keyId, sig: sig.toString('base64') };
}

/** The envelope line of a signed file, as an object a test may change before encoding. */
export function envelopeOf(
  kind: SignedKind,
  body: Json | string | Uint8Array,
  signers: readonly TestKey[],
): Json {
  return {
    format: kind.envelopeFormat,
    version: 1,
    bytes: bodyBytes(body).length,
    signatures: signers.map((key) => signatureOf(kind, body, key)),
  };
}

/** The two lines, each ended by one line feed. */
export function encodeSignedFile(
  envelope: Json | string,
  body: Json | string | Uint8Array,
): Buffer {
  const line1 = typeof envelope === 'string' ? envelope : JSON.stringify(envelope);
  return Buffer.concat([Buffer.from(`${line1}\n`, 'utf8'), bodyBytes(body), Buffer.from('\n')]);
}

/** A signed file of `kind`, signed by each of `signers` in order. */
export const signFile = (
  kind: SignedKind,
  body: Json | string | Uint8Array,
  signers: readonly TestKey[],
): Buffer => encodeSignedFile(envelopeOf(kind, body, signers), body);

export const signRelease = (manifest: Json | string | Uint8Array, signers: readonly TestKey[]) =>
  signFile(RELEASE_KIND, manifest, signers);

export const signKeySet = (keySet: Json | string | Uint8Array, roots: readonly TestKey[]) =>
  signFile(KEYSET_KIND, keySet, roots);

/** The bytes of roots.json. `development` marks those roots as development roots. */
export function rootsJson(
  roots: readonly TestKey[],
  threshold: number,
  development: readonly TestKey[] = [],
): Buffer {
  return Buffer.from(
    JSON.stringify({
      format: 'tinnox-player-roots',
      formatVersion: 1,
      threshold,
      roots: roots.map((root) => ({
        key: root.base64,
        algorithm: 'ed25519',
        development: development.includes(root),
      })),
    }),
  );
}

export interface KeyRecordInput {
  readonly key: TestKey;
  readonly status?: KeyStatus;
  readonly from?: number;
  readonly to?: number;
  readonly products?: readonly string[];
  readonly environments?: readonly string[];
}

/** A key record of a key set: active, sequences 1 to 1000, the test product and environment. */
export const keyRecord = (input: KeyRecordInput): Json => ({
  key: input.key.base64,
  algorithm: 'ed25519',
  status: input.status ?? 'active',
  sequences: { from: input.from ?? 1, to: input.to ?? 1000 },
  products: input.products ?? [TEST_PRODUCT],
  environments: input.environments ?? [TEST_ENVIRONMENT],
});

export interface KeySetInput {
  readonly version: number;
  readonly keys: readonly (KeyRecordInput | Json)[];
  readonly minSequence?: number;
  readonly revokedRoots?: readonly TestKey[];
  /** Fields added to (or replacing) line 2 as it is. */
  readonly extra?: Json;
}

/** Line 2 of a key set. */
export const keySetBody = (input: KeySetInput): Json => ({
  format: 'tinnox-player-keyset',
  formatVersion: 1,
  critical: [],
  version: input.version,
  minSequence: input.minSequence ?? 0,
  revokedRoots: (input.revokedRoots ?? []).map((root) => root.keyId),
  keys: input.keys.map((entry) =>
    'key' in entry && isTestKey(entry.key) ? keyRecord(entry as KeyRecordInput) : entry,
  ),
  ...input.extra,
});

const isTestKey = (value: unknown): value is TestKey =>
  typeof value === 'object' && value !== null && 'privateKey' in value;

export type TestFiles = Readonly<Record<string, string | Uint8Array>>;

/** The smallest release: the two files every release must hold, and a page. */
export const DEFAULT_FILES: TestFiles = {
  'bundle/index.html': '<!doctype html><title>test</title>',
  'supervisor/main.js': 'process.exit(0);\n',
  'supervisor/package.json': '{"type":"module"}\n',
};

const fileBytes = (content: string | Uint8Array): Buffer =>
  typeof content === 'string' ? Buffer.from(content, 'utf8') : Buffer.from(content);

/** Line 2 of a release holding `files`, sequence 12; `overrides` replace or add fields. */
export function releaseManifest(files: TestFiles = DEFAULT_FILES, overrides: Json = {}): Json {
  const entries = Object.entries(files).map(([path, content]) => {
    const bytes = fileBytes(content);
    return {
      path,
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
  });
  return {
    format: 'tinnox-player-release',
    formatVersion: 1,
    critical: [],
    product: TEST_PRODUCT,
    environment: TEST_ENVIRONMENT,
    sequence: 12,
    version: '0.5.0',
    issuedAt: '2026-12-10T03:00:00Z',
    minSequence: 9,
    state: { reads: [...TEST_STATE.reads], writes: TEST_STATE.writes },
    requires: { node: '22.0', launcher: 1 },
    totalBytes: entries.reduce((total, entry) => total + entry.bytes, 0),
    files: entries,
    ...overrides,
  };
}

/** The SHA-256 of line 2, hex: the manifest hash. */
export const manifestHashOf = (manifest: Json | string | Uint8Array): string =>
  createHash('sha256').update(bodyBytes(manifest)).digest('hex');

export interface ReleaseTreeInput {
  readonly signers: readonly TestKey[];
  readonly files?: TestFiles;
  readonly manifest?: Json;
  /** The directory's name; `<sequence>-<hash12>` when not given. */
  readonly name?: string;
  /** The bytes of release.json, instead of signing the manifest. */
  readonly releaseFile?: Uint8Array;
}

export interface ReleaseTree {
  readonly dir: string;
  readonly manifestHash: string;
  readonly releaseFile: Buffer;
  readonly manifest: Json;
}

/** Writes a release directory under `parent`: release.json and every file. */
export async function writeReleaseTree(
  parent: string,
  input: ReleaseTreeInput,
): Promise<ReleaseTree> {
  const files = input.files ?? DEFAULT_FILES;
  const manifest = input.manifest ?? releaseManifest(files);
  const releaseFile = Buffer.from(input.releaseFile ?? signRelease(manifest, input.signers));
  const manifestHash = manifestHashOf(manifest);
  const sequence = typeof manifest['sequence'] === 'number' ? manifest['sequence'] : 0;
  const dir = join(parent, input.name ?? releaseDirectoryName(sequence, manifestHash));
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, RELEASE_FILE), releaseFile);
  for (const [path, content] of Object.entries(files)) {
    const target = join(dir, ...path.split('/'));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, fileBytes(content));
  }
  return { dir, manifestHash, releaseFile, manifest };
}

export interface Trust {
  /** Three roots; any two sign a key set. */
  readonly rootKeys: readonly TestKey[];
  readonly rootsBytes: Buffer;
  readonly roots: Roots;
  /** The active release key: sequences 1 to 1000, the test product and environment. */
  readonly releaseKey: TestKey;
  /** Key set version 1, signed by the first two roots. */
  readonly keySetBytes: Buffer;
  readonly keySet: KeySet;
  /** A release context with this key set, the test product and environment. */
  context(purpose: ReleasePurpose): ReleaseContext;
}

/** Roots, a release key and a first key set, all made now. The set lists `revoked` as revoked. */
export function makeTrust(revoked: readonly TestKey[] = []): Trust {
  const rootKeys = [makeKey(), makeKey(), makeKey()];
  const rootsBytes = rootsJson(rootKeys, 2);
  const roots = readRoots(rootsBytes);
  if (!roots.ok) throw new Error('the test roots do not read');
  const releaseKey = makeKey();
  const keySetBytes = signKeySet(
    keySetBody({
      version: 1,
      keys: [{ key: releaseKey }, ...revoked.map((key) => ({ key, status: 'revoked' as const }))],
    }),
    [rootKeys[0]!, rootKeys[1]!],
  );
  const keySet = verifyKeySet(keySetBytes, roots.roots, null);
  if (!keySet.ok) throw new Error(`the test key set does not verify: ${keySet.reason}`);
  return {
    rootKeys,
    rootsBytes,
    roots: roots.roots,
    releaseKey,
    keySetBytes,
    keySet: keySet.keySet,
    context: (purpose) => ({
      keySet: keySet.keySet,
      purpose,
      product: TEST_PRODUCT,
      environment: TEST_ENVIRONMENT,
    }),
  };
}

/** One byte of a file changed: the byte at `at` XORed with `xor`, never 0, so it differs. */
export interface ByteChange {
  readonly at: number;
  readonly xor: number;
}

/** A change of one byte anywhere in a file of `length` bytes. */
export const byteChangeArb = (length: number): fc.Arbitrary<ByteChange> =>
  fc.record({ at: fc.nat({ max: length - 1 }), xor: fc.integer({ min: 1, max: 255 }) });

/** `bytes` with the change made, in a copy. */
export function changeByte(bytes: Uint8Array, change: ByteChange): Buffer {
  const changed = Buffer.from(bytes);
  changed[change.at] = (changed[change.at] ?? 0) ^ change.xor;
  return changed;
}

/** The length of a cut of a file of `length` bytes: anything from nothing to one byte short. */
export const cutArb = (length: number): fc.Arbitrary<number> => fc.nat({ max: length - 1 });
