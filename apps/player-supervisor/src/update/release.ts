// The release format (docs/linux-player-update-design.md, sections 3.1 to 3.3): the signed
// two-line file that `release.json` and a key set share, the Ed25519 check of its signatures,
// and the release manifest with its rules. The key sets and roots are keyset.ts; the check of an
// installed release directory is tree-check.ts.
//
// This module is frozen into the device image with the launcher, which can never be fixed
// without a visit. It imports only `node:` modules and its own folder, and every read is strict.
//
// A signed file is two lines, each ended by one line feed, and nothing after the second:
//   line 1, the envelope: {"format":"tinnox-player-release-envelope","version":1,"bytes":<n>,
//           "signatures":[{"keyId":"<16 hex>","sig":"<base64 of 64 bytes>"}]}
//   line 2, the body: exactly `bytes` bytes, the manifest (or the key set) as one JSON object.
// The signed message is a fixed prefix (`tinnox-player-release-v1` or `tinnox-player-keyset-v1`)
// and a line feed, then the bytes of line 2, so a key set is never taken for a release.
//
// Verify first, parse second. Only the envelope is read before a signature over line 2 has
// passed under a key that counts: nothing of line 2 is parsed for a file nobody trusted signed.
// The device never writes a manifest again, so there is no canonical form: it checks the bytes
// it was given. Duplicate keys in the JSON cannot be seen by `JSON.parse` (it keeps the last
// one); the signing tool refuses them.
//
// Every result names a reason code. None carries a path or any bytes of a file, so a result can
// be logged as it is.
import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import type { KeyRecord, KeySet } from './keyset.ts';

/** The name of the signed manifest at the top of a release directory. */
export const RELEASE_FILE = 'release.json';
/** The launcher protocol this launcher speaks. A release that needs a higher one is refused. */
export const LAUNCHER_PROTOCOL = 1;

/** Line 1 of a signed file, without its line feed. */
export const ENVELOPE_MAX_BYTES = 4 * 1024;
/** Line 2 of `release.json`. */
export const RELEASE_BODY_MAX_BYTES = 256 * 1024;
/** Line 2 of a key set. */
export const KEYSET_BODY_MAX_BYTES = 64 * 1024;
export const MAX_SIGNATURES = 4;
/** At most this many files in a release, and at most this many bytes in all. */
export const MAX_RELEASE_FILES = 200;
export const MAX_RELEASE_BYTES = 64 * 1024 * 1024;
/** The files every release holds: the launcher starts `supervisor/main.js` (section 2). */
export const SUPERVISOR_ENTRY = 'supervisor/main.js';
export const REQUIRED_FILES: readonly string[] = [SUPERVISOR_ENTRY, 'supervisor/package.json'];

/** What a signed file is: its envelope's format, the prefix of its signed message, its size. */
export interface SignedKind {
  readonly envelopeFormat: string;
  readonly prefix: string;
  readonly maxBodyBytes: number;
}

export const RELEASE_KIND: SignedKind = {
  envelopeFormat: 'tinnox-player-release-envelope',
  prefix: 'tinnox-player-release-v1\n',
  maxBodyBytes: RELEASE_BODY_MAX_BYTES,
};

export const KEYSET_KIND: SignedKind = {
  envelopeFormat: 'tinnox-player-keyset-envelope',
  prefix: 'tinnox-player-keyset-v1\n',
  maxBodyBytes: KEYSET_BODY_MAX_BYTES,
};

/** The largest signed file of a kind: both lines and their line feeds. */
export const maxSignedFileBytes = (kind: SignedKind): number =>
  ENVELOPE_MAX_BYTES + 1 + kind.maxBodyBytes + 1;

const LF = 0x0a;
const CR = 0x0d;
const ENVELOPE_VERSION = 1;
const KEY_ID = /^[0-9a-f]{16}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
/** A signature of any algorithm a future key set might name; Ed25519's are 64 bytes. */
const MAX_SIGNATURE_BYTES = 256;
const ED25519_KEY_BYTES = 32;
const ED25519_SIGNATURE_BYTES = 64;

// ---------------------------------------------------------------------------------------------
// Small strict readers.

export type JsonObject = Readonly<Record<string, unknown>>;

export const isPlainObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** True when `value` has exactly the named fields, no more and no fewer. */
export function hasExactly(value: JsonObject, names: readonly string[]): boolean {
  const keys = Object.keys(value);
  return keys.length === names.length && names.every((name) => Object.hasOwn(value, name));
}

/** A whole number in [min, max]. */
export const isWhole = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;

/** The bytes of canonical base64 (the form Node writes), or null. */
export function decodeBase64(value: unknown, maxBytes: number): Buffer | null {
  if (typeof value !== 'string' || value.length === 0 || value.length % 4 !== 0) return null;
  if (value.length > Math.ceil(maxBytes / 3) * 4) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  const bytes = Buffer.from(value, 'base64');
  return bytes.toString('base64') === value && bytes.length <= maxBytes ? bytes : null;
}

const sha256Hex = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Line 2 as JSON; undefined when it is not UTF-8 or not JSON. Call only after a verify. */
export function parseBody(body: Uint8Array): unknown {
  try {
    return JSON.parse(UTF8.decode(body));
  } catch {
    return undefined;
  }
}

/**
 * Reads a `critical` list: the names a reader must understand. 'ok' when every name is in
 * `known`, 'unknown' when one is not, 'bad' when the list itself is malformed.
 */
export function readCritical(value: unknown, known: ReadonlySet<string>): 'ok' | 'unknown' | 'bad' {
  if (!Array.isArray(value) || value.length > 32) return 'bad';
  let unknown = false;
  for (const name of value) {
    if (typeof name !== 'string' || !/^[A-Za-z][A-Za-z0-9.]{0,63}$/.test(name)) return 'bad';
    if (!known.has(name)) unknown = true;
  }
  return unknown ? 'unknown' : 'ok';
}

// ---------------------------------------------------------------------------------------------
// Keys.

/** The key identifier: the first 16 hex characters of the SHA-256 of the raw public key. */
export const keyIdOf = (rawKey: Uint8Array): string => sha256Hex(rawKey).slice(0, 16);

/** A raw 32-byte Ed25519 public key as a key object, or null when it is not one. */
export function ed25519PublicKey(rawKey: Uint8Array): KeyObject | null {
  if (rawKey.length !== ED25519_KEY_BYTES) return null;
  try {
    return createPublicKey({
      key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(rawKey).toString('base64url') },
      format: 'jwk',
    });
  } catch {
    return null;
  }
}

/** True when `signature` is a valid Ed25519 signature of `message` under `key`. */
export function verifyEd25519(key: KeyObject, message: Uint8Array, signature: Uint8Array): boolean {
  if (signature.length !== ED25519_SIGNATURE_BYTES) return false;
  try {
    return verify(null, message, key, signature);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------------------------
// The two-line signed file.

export interface EnvelopeSignature {
  readonly keyId: string;
  readonly sig: Buffer;
}

/** A signed file whose framing and envelope passed. Nothing of `body` has been read. */
export interface FramedFile {
  readonly signatures: readonly EnvelopeSignature[];
  /** Line 2, a copy of the caller's bytes. */
  readonly body: Buffer;
  /** SHA-256 of line 2, hex: the manifest hash of a release. */
  readonly bodyHash: string;
}

export type FramingRefusal =
  'too_large' | 'framing' | 'envelope' | 'too_many_signatures' | 'duplicate_key_id';

export type Framed =
  | { readonly ok: true; readonly file: FramedFile }
  | { readonly ok: false; readonly reason: FramingRefusal };

const refuseFraming = (reason: FramingRefusal): Framed => ({ ok: false, reason });

/** True when every byte is printable ASCII: no CR, no BOM, no control character. */
function isPrintableAscii(bytes: Uint8Array): boolean {
  for (const byte of bytes) if (byte < 0x20 || byte > 0x7e) return false;
  return true;
}

function readSignatures(value: unknown): readonly EnvelopeSignature[] | FramingRefusal {
  if (!Array.isArray(value)) return 'envelope';
  if (value.length > MAX_SIGNATURES) return 'too_many_signatures';
  const signatures: EnvelopeSignature[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (!isPlainObject(entry) || !hasExactly(entry, ['keyId', 'sig'])) return 'envelope';
    const keyId = entry['keyId'];
    if (typeof keyId !== 'string' || !KEY_ID.test(keyId)) return 'envelope';
    const sig = decodeBase64(entry['sig'], MAX_SIGNATURE_BYTES);
    if (sig === null) return 'envelope';
    if (seen.has(keyId)) return 'duplicate_key_id';
    seen.add(keyId);
    signatures.push({ keyId, sig });
  }
  return signatures;
}

/**
 * Checks the framing of a signed file and reads its envelope. Two lines, each ended by one line
 * feed, nothing after; line 1 printable ASCII, at most ENVELOPE_MAX_BYTES, with exactly the
 * envelope's four fields; line 2 exactly `bytes` long, within the kind's limit, with no line
 * feed, no carriage return and no byte order mark. Line 2 is not parsed.
 */
export function frameSignedFile(bytes: Uint8Array, kind: SignedKind): Framed {
  // Before anything is searched or copied: a file larger than the largest possible is refused
  // by its length alone.
  if (bytes.length > maxSignedFileBytes(kind)) return refuseFraming('too_large');
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const lineEnd = file.indexOf(LF);
  if (lineEnd === -1) return refuseFraming('framing');
  if (lineEnd > ENVELOPE_MAX_BYTES) return refuseFraming('too_large');
  const line1 = file.subarray(0, lineEnd);
  if (!isPrintableAscii(line1)) return refuseFraming('framing');

  let envelope: unknown;
  try {
    envelope = JSON.parse(line1.toString('ascii'));
  } catch {
    return refuseFraming('envelope');
  }
  if (
    !isPlainObject(envelope) ||
    !hasExactly(envelope, ['format', 'version', 'bytes', 'signatures']) ||
    envelope['format'] !== kind.envelopeFormat ||
    envelope['version'] !== ENVELOPE_VERSION
  ) {
    return refuseFraming('envelope');
  }
  const length = envelope['bytes'];
  if (!isWhole(length, 1, Number.MAX_SAFE_INTEGER)) return refuseFraming('envelope');
  if (length > kind.maxBodyBytes) return refuseFraming('too_large');
  const signatures = readSignatures(envelope['signatures']);
  if (typeof signatures === 'string') return refuseFraming(signatures);

  const bodyStart = lineEnd + 1;
  const bodyEnd = bodyStart + length;
  // Exactly line 2 and its line feed: a file cut short, or with anything after it, is refused.
  if (file.length !== bodyEnd + 1 || file[bodyEnd] !== LF) return refuseFraming('framing');
  const body = Buffer.from(file.subarray(bodyStart, bodyEnd));
  if (body.includes(LF) || body.includes(CR)) return refuseFraming('framing');
  if (body[0] === 0xef && body[1] === 0xbb && body[2] === 0xbf) return refuseFraming('framing');
  return { ok: true, file: { signatures, body, bodyHash: sha256Hex(body) } };
}

/** The message a signature covers: the kind's prefix, then line 2. */
export const signedMessage = (kind: SignedKind, body: Uint8Array): Buffer =>
  Buffer.concat([Buffer.from(kind.prefix, 'ascii'), body]);

/**
 * The key identifiers whose signature verified, in envelope order. `keyFor` gives the Ed25519
 * key of an identifier, or null for one it does not know or cannot use: that signature is
 * skipped.
 */
export function verifiedKeyIds(
  file: FramedFile,
  kind: SignedKind,
  keyFor: (keyId: string) => KeyObject | null,
): string[] {
  const message = signedMessage(kind, file.body);
  const verified: string[] = [];
  for (const { keyId, sig } of file.signatures) {
    const key = keyFor(keyId);
    if (key !== null && verifyEd25519(key, message, sig)) verified.push(keyId);
  }
  return verified;
}

// ---------------------------------------------------------------------------------------------
// The release manifest.

export interface ReleaseFile {
  /** Relative to the release directory, under `bundle/` or `supervisor/`. */
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
}

/** The stored-state level a release writes and the levels it reads (section 7.3). */
export interface ReleaseState {
  readonly reads: readonly number[];
  readonly writes: number;
}

export interface ReleaseRequires {
  /** The lowest Node version, `major[.minor[.patch]]`. */
  readonly node: string;
  /** The launcher protocol it needs. */
  readonly launcher: number;
}

/** The fields of a verified line 2. Unknown fields that are not critical are dropped. */
export interface ReleaseManifest {
  readonly product: string;
  readonly environment: string;
  readonly sequence: number;
  readonly version: string;
  readonly issuedAt: string;
  readonly minSequence: number;
  readonly state: ReleaseState;
  readonly requires: ReleaseRequires;
  readonly totalBytes: number;
  readonly files: readonly ReleaseFile[];
}

export type ManifestRefusal =
  | 'manifest'
  | 'format_version'
  | 'critical'
  | 'min_sequence'
  | 'state'
  | 'requires'
  | 'files'
  | 'total_bytes';

const MANIFEST_FORMAT = 'tinnox-player-release';
const MANIFEST_FORMAT_VERSION = 1;

/**
 * The names a release's `critical` may hold: every field this reader understands, and a field
 * of `state`, `requires` or a file entry as `object.field`.
 */
const MANIFEST_KNOWN = new Set([
  'format',
  'formatVersion',
  'critical',
  'product',
  'environment',
  'sequence',
  'version',
  'issuedAt',
  'minSequence',
  'state',
  'requires',
  'totalBytes',
  'files',
  'state.reads',
  'state.writes',
  'requires.node',
  'requires.launcher',
  'files.path',
  'files.bytes',
  'files.sha256',
]);

/** A product name, also used in key records. */
export const PRODUCT = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** An environment: the API origin written into the bundle. Printable, no space. */
export const ENVIRONMENT = /^[\x21-\x7e]{1,256}$/;
const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/;
const ISSUED_AT = /^[0-9A-Za-z:.+-]{1,64}$/;
const NODE_VERSION = /^\d{1,4}(\.\d{1,4}){0,2}$/;
/**
 * The highest sequence: 15 digits, as a release directory's name holds it. Every frozen reader
 * (the manifest, the key set, the selection and the marks) uses this bound, so a value one of
 * them takes is never refused by another.
 */
export const MAX_SEQUENCE = 999_999_999_999_999;
/** The highest stored-state level, the same in every frozen reader. */
export const MAX_LEVEL = 1_000_000;
const MAX_LEVELS = 16;
const MAX_PATH_LENGTH = 512;
const MAX_PATH_DEPTH = 16;

/**
 * One path segment of a release file. The same rule as FILE_SEGMENT of `../bundle.ts`, copied
 * because that module imports more than `node:`: it starts with a letter, a digit or `_`, so `.`,
 * `..` and dot files never match, and it holds no slash, backslash, colon or control character.
 */
const FILE_SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9._@+~-]*$/;
const RELEASE_TOP_DIRECTORIES = new Set(['bundle', 'supervisor']);

/** The segments of a release file's path, or null when the path breaks a rule. */
export function releasePathSegments(path: unknown): string[] | null {
  if (typeof path !== 'string' || path.length === 0 || path.length > MAX_PATH_LENGTH) return null;
  const segments = path.split('/');
  if (segments.length < 2 || segments.length > MAX_PATH_DEPTH) return null;
  if (!RELEASE_TOP_DIRECTORIES.has(segments[0] ?? '')) return null;
  return segments.every((segment) => FILE_SEGMENT.test(segment)) ? segments : null;
}

function readState(value: unknown): ReleaseState | null {
  if (!isPlainObject(value)) return null;
  const reads = value['reads'];
  const writes = value['writes'];
  if (!Array.isArray(reads) || reads.length === 0 || reads.length > MAX_LEVELS) return null;
  if (!reads.every((level) => isWhole(level, 1, MAX_LEVEL))) return null;
  const levels: readonly number[] = reads;
  if (new Set(levels).size !== levels.length) return null;
  // A release that cannot read what it writes would not read its own state at its next start.
  if (!isWhole(writes, 1, MAX_LEVEL) || !levels.includes(writes)) return null;
  return { reads: [...levels], writes };
}

function readRequires(value: unknown): ReleaseRequires | null {
  // Every field of `requires` is a requirement: one this launcher does not know cannot be met,
  // so it refuses the release rather than being ignored.
  if (!isPlainObject(value) || !hasExactly(value, ['node', 'launcher'])) return null;
  const node = value['node'];
  const launcher = value['launcher'];
  if (typeof node !== 'string' || !NODE_VERSION.test(node)) return null;
  if (!isWhole(launcher, 1, MAX_LEVEL)) return null;
  return { node, launcher };
}

function readFiles(value: unknown): readonly ReleaseFile[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_RELEASE_FILES) return null;
  const files: ReleaseFile[] = [];
  // Lower case, so two paths that one file system would take for one are refused everywhere.
  const filePaths = new Set<string>();
  const directoryPaths = new Set<string>();
  for (const entry of value) {
    if (!isPlainObject(entry)) return null;
    const segments = releasePathSegments(entry['path']);
    const bytes = entry['bytes'];
    const sha256 = entry['sha256'];
    if (segments === null || !isWhole(bytes, 0, MAX_RELEASE_BYTES)) return null;
    if (typeof sha256 !== 'string' || !SHA256_HEX.test(sha256)) return null;
    const path = segments.join('/');
    const folded = path.toLowerCase();
    if (filePaths.has(folded)) return null;
    filePaths.add(folded);
    for (let depth = 1; depth < segments.length; depth += 1) {
      directoryPaths.add(segments.slice(0, depth).join('/').toLowerCase());
    }
    files.push({ path, bytes, sha256 });
  }
  // A path cannot be a file and a directory at once.
  for (const path of filePaths) if (directoryPaths.has(path)) return null;
  if (!REQUIRED_FILES.every((path) => filePaths.has(path))) return null;
  return files;
}

export type ParsedManifest =
  | { readonly ok: true; readonly manifest: ReleaseManifest }
  | { readonly ok: false; readonly reason: ManifestRefusal };

const refuseManifest = (reason: ManifestRefusal): ParsedManifest => ({ ok: false, reason });

/** Reads a release manifest (line 2, already parsed as JSON) with the rules of section 3.1. */
export function readManifest(value: unknown): ParsedManifest {
  if (!isPlainObject(value) || value['format'] !== MANIFEST_FORMAT) {
    return refuseManifest('manifest');
  }
  if (value['formatVersion'] !== MANIFEST_FORMAT_VERSION) return refuseManifest('format_version');
  const critical = readCritical(value['critical'], MANIFEST_KNOWN);
  if (critical !== 'ok') return refuseManifest(critical === 'bad' ? 'manifest' : 'critical');

  const { product, environment, sequence, version, issuedAt, minSequence } = value;
  if (typeof product !== 'string' || !PRODUCT.test(product)) return refuseManifest('manifest');
  if (typeof environment !== 'string' || !ENVIRONMENT.test(environment)) {
    return refuseManifest('manifest');
  }
  if (!isWhole(sequence, 1, MAX_SEQUENCE)) return refuseManifest('manifest');
  if (typeof version !== 'string' || !VERSION.test(version)) return refuseManifest('manifest');
  if (typeof issuedAt !== 'string' || !ISSUED_AT.test(issuedAt)) return refuseManifest('manifest');
  if (!isWhole(minSequence, 0, MAX_SEQUENCE)) return refuseManifest('manifest');
  if (minSequence > sequence) return refuseManifest('min_sequence');

  const state = readState(value['state']);
  if (state === null) return refuseManifest('state');
  const requires = readRequires(value['requires']);
  if (requires === null) return refuseManifest('requires');
  const files = readFiles(value['files']);
  if (files === null) return refuseManifest('files');
  const totalBytes = value['totalBytes'];
  const sum = files.reduce((total, file) => total + file.bytes, 0);
  if (!isWhole(totalBytes, 0, MAX_RELEASE_BYTES) || totalBytes !== sum) {
    return refuseManifest('total_bytes');
  }
  return {
    ok: true,
    manifest: {
      product,
      environment,
      sequence,
      version,
      issuedAt,
      minSequence,
      state,
      requires,
      totalBytes,
      files,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Requirements, state levels, the floor and the directory name.

/** The `major.minor.patch` numbers of a version; missing parts are 0. */
function versionNumbers(version: string): [number, number, number] | null {
  const match = /^(\d{1,6})(?:\.(\d{1,6}))?(?:\.(\d{1,6}))?/.exec(version);
  if (match === null) return null;
  return [Number(match[1]), Number(match[2] ?? 0), Number(match[3] ?? 0)];
}

/** True when `running` (as `process.versions.node`) is at least `lowest` (as `requires.node`). */
export function nodeVersionAtLeast(running: string, lowest: string): boolean {
  const have = versionNumbers(running);
  const need = versionNumbers(lowest);
  if (have === null || need === null) return false;
  const [haveMajor, haveMinor, havePatch] = have;
  const [needMajor, needMinor, needPatch] = need;
  if (haveMajor !== needMajor) return haveMajor > needMajor;
  if (haveMinor !== needMinor) return haveMinor > needMinor;
  return havePatch >= needPatch;
}

/** True when this image can run a release with these requirements. */
export function requirementsMet(
  requires: ReleaseRequires,
  nodeVersion: string = process.versions.node,
  launcherProtocol: number = LAUNCHER_PROTOCOL,
): boolean {
  return nodeVersionAtLeast(nodeVersion, requires.node) && requires.launcher <= launcherProtocol;
}

/** True when a release that reads `state` can start on stored state of `level`. */
export const readsLevel = (state: ReleaseState, level: number): boolean =>
  state.reads.includes(level);

/**
 * Section 7.3: `next` may replace `current` when each can read what the other writes, so a
 * rollback from `next` to `current` never leaves state that `current` cannot read.
 */
export const statesCompatible = (current: ReleaseState, next: ReleaseState): boolean =>
  current.reads.includes(next.writes) && next.reads.includes(current.writes);

/**
 * The floor (section 4): the highest of the key set's `minSequence` and the `minSequence` of
 * every confirmed release. Nothing below it is installed.
 */
export function floorOf(
  keySetMinSequence: number,
  confirmedMinSequences: Iterable<number>,
): number {
  let floor = keySetMinSequence;
  for (const value of confirmedMinSequences) if (value > floor) floor = value;
  return floor;
}

/** The first 12 hex characters of the manifest hash. */
export const HASH12_LENGTH = 12;

/** The name of an installed release's directory: `<sequence>-<hash12>`. */
export const releaseDirectoryName = (sequence: number, manifestHash: string): string =>
  `${sequence}-${manifestHash.slice(0, HASH12_LENGTH)}`;

// ---------------------------------------------------------------------------------------------
// Verifying a release.

/** What a check is for: `install` needs an active key; `start` takes an active or retired one. */
export type ReleasePurpose = 'install' | 'start';

export interface ReleaseContext {
  readonly keySet: KeySet;
  readonly purpose: ReleasePurpose;
  /** The image's product. */
  readonly product: string;
  /** The device's environment (step 14): the API origin. */
  readonly environment: string;
  /** Defaults to `process.versions.node`. */
  readonly nodeVersion?: string;
  /** Defaults to LAUNCHER_PROTOCOL. */
  readonly launcherProtocol?: number;
}

export type ReleaseRefusal =
  | FramingRefusal
  | ManifestRefusal
  /** No signature verified under a key of the key set. */
  | 'signature'
  /** The only keys whose signature verified are revoked. */
  | 'key_revoked'
  /** To install: the only keys whose signature verified are retired. */
  | 'key_retired'
  /** The release names another product or environment than the device's. */
  | 'wrong_product'
  | 'wrong_environment'
  /** The signing key may not sign for this product or environment. */
  | 'key_product'
  | 'key_environment'
  /** The sequence lies outside the signing key's range. */
  | 'out_of_range'
  /** This image's Node or launcher cannot run the release. */
  | 'requires_unmet';

export interface VerifiedRelease {
  readonly manifest: ReleaseManifest;
  /** SHA-256 of line 2, hex. */
  readonly manifestHash: string;
  /** The key whose signature and limits admitted the release. */
  readonly keyId: string;
}

export type ReleaseResult =
  | ({ readonly ok: true } & VerifiedRelease)
  | { readonly ok: false; readonly reason: ReleaseRefusal };

const refuseRelease = (reason: ReleaseRefusal): ReleaseResult => ({ ok: false, reason });

const statusCounts = (record: KeyRecord, purpose: ReleasePurpose): boolean =>
  record.status === 'active' || (purpose === 'start' && record.status === 'retired');

/** Why a key whose signature counts does not admit this manifest; null when it does. */
function keyLimit(record: KeyRecord, manifest: ReleaseManifest): ReleaseRefusal | null {
  if (!record.products.includes(manifest.product)) return 'key_product';
  if (!record.environments.includes(manifest.environment)) return 'key_environment';
  const { from, to } = record.sequences;
  if (manifest.sequence < from || manifest.sequence > to) return 'out_of_range';
  return null;
}

/**
 * Verifies the bytes of a `release.json` (sections 3.2 and 3.3), in this order: the framing and
 * the envelope; the signatures, under the keys of the key set that count for the purpose; only
 * then line 2, its fields, the device's product and environment, the signing key's limits and
 * the requirements. The state levels and the floor are the caller's: they depend on the
 * selection and the marks.
 */
export function verifyRelease(bytes: Uint8Array, context: ReleaseContext): ReleaseResult {
  const framed = frameSignedFile(bytes, RELEASE_KIND);
  if (!framed.ok) return refuseRelease(framed.reason);
  const { file } = framed;
  const { keys } = context.keySet;

  const verified = verifiedKeyIds(
    file,
    RELEASE_KIND,
    (keyId) => keys.get(keyId)?.publicKey ?? null,
  );
  if (verified.length === 0) return refuseRelease('signature');
  const counting = verified
    .map((keyId) => keys.get(keyId))
    .filter((record): record is KeyRecord => record !== undefined)
    .filter((record) => statusCounts(record, context.purpose));
  if (counting.length === 0) {
    const retired = verified.some((keyId) => keys.get(keyId)?.status === 'retired');
    return refuseRelease(retired ? 'key_retired' : 'key_revoked');
  }

  // A signature passed: only now is line 2 read.
  const parsed = readManifest(parseBody(file.body));
  if (!parsed.ok) return refuseRelease(parsed.reason);
  const { manifest } = parsed;
  if (manifest.product !== context.product) return refuseRelease('wrong_product');
  if (manifest.environment !== context.environment) return refuseRelease('wrong_environment');

  let firstLimit: ReleaseRefusal | null = null;
  let admitting: KeyRecord | null = null;
  for (const record of counting) {
    const limit = keyLimit(record, manifest);
    if (limit === null) {
      admitting = record;
      break;
    }
    firstLimit ??= limit;
  }
  if (admitting === null) return refuseRelease(firstLimit ?? 'signature');

  if (!requirementsMet(manifest.requires, context.nodeVersion, context.launcherProtocol)) {
    return refuseRelease('requires_unmet');
  }
  return { ok: true, manifest, manifestHash: file.bodyHash, keyId: admitting.keyId };
}

export type UnsignedRefusal = FramingRefusal | ManifestRefusal;

export type UnsignedResult =
  | ({ readonly ok: true } & Omit<VerifiedRelease, 'keyId'>)
  | { readonly ok: false; readonly reason: UnsignedRefusal };

/**
 * Reads the `release.json` of the factory release, which is unsigned and trusted by its place on
 * the read-only root (U1). It has the same two-line form as any release; its envelope's
 * signatures are not looked at and may be empty. Only damage is checked: the framing and the
 * manifest's own rules. The product, the environment and the requirements are not: the factory
 * release runs whatever the result (section 2, step 4).
 */
export function readUnsignedRelease(bytes: Uint8Array): UnsignedResult {
  const framed = frameSignedFile(bytes, RELEASE_KIND);
  if (!framed.ok) return { ok: false, reason: framed.reason };
  const parsed = readManifest(parseBody(framed.file.body));
  if (!parsed.ok) return { ok: false, reason: parsed.reason };
  return { ok: true, manifest: parsed.manifest, manifestHash: framed.file.bodyHash };
}

// ---------------------------------------------------------------------------------------------
// Reading a small file from the disk.

export type FileRefusal = 'missing' | 'not_regular' | 'too_large' | 'io';

export type BoundedRead =
  | { readonly ok: true; readonly bytes: Buffer }
  | { readonly ok: false; readonly reason: FileRefusal };

const errorCode = (error: unknown): string | null =>
  error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : null;

/** Opens for reading: no link is followed, and a pipe put in place after the lstat never blocks. */
export const READ_FLAGS = fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK;

/** What an open that refused a link or a special file says. */
export const NOT_REGULAR_CODES = new Set(['ELOOP', 'EMLINK', 'ENXIO', 'EISDIR', 'ENOTDIR']);

/**
 * Reads a whole regular file of at most `maxBytes`. The path is checked with `lstat` and opened
 * with O_NOFOLLOW; the opened file must be the one checked. The buffer is sized from that check,
 * never from the file's content, and a file that grows meanwhile is refused.
 */
export async function readBoundedFile(path: string, maxBytes: number): Promise<BoundedRead> {
  try {
    const before = await lstat(path);
    if (!before.isFile()) return { ok: false, reason: 'not_regular' };
    if (before.size > maxBytes) return { ok: false, reason: 'too_large' };
    const handle = await open(path, READ_FLAGS);
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.ino !== before.ino || info.dev !== before.dev) {
        return { ok: false, reason: 'not_regular' };
      }
      if (info.size > maxBytes) return { ok: false, reason: 'too_large' };
      const bytes = Buffer.alloc(info.size);
      let filled = 0;
      while (filled < bytes.length) {
        const { bytesRead } = await handle.read(bytes, filled, bytes.length - filled, filled);
        if (bytesRead === 0) return { ok: false, reason: 'io' };
        filled += bytesRead;
      }
      const { bytesRead } = await handle.read(Buffer.alloc(1), 0, 1, filled);
      if (bytesRead !== 0) return { ok: false, reason: 'too_large' };
      return { ok: true, bytes };
    } finally {
      await handle.close();
    }
  } catch (error) {
    const code = errorCode(error);
    if (code === 'ENOENT') return { ok: false, reason: 'missing' };
    if (code !== null && NOT_REGULAR_CODES.has(code)) return { ok: false, reason: 'not_regular' };
    return { ok: false, reason: 'io' };
  }
}
