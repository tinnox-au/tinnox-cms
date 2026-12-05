// The roots and the key sets (docs/linux-player-update-design.md, section 3.3). Frozen into the
// device image with the launcher: `node:` modules and its own folder only.
//
// roots.json is in the image (/opt/tinnox/trust/) beside the launcher and is trusted by its
// place. It is plain JSON, read strictly (an unknown field refuses it, since the image build
// writes both):
//   {"format":"tinnox-player-roots","formatVersion":1,"threshold":2,
//    "roots":[{"key":"<base64 of 32 bytes>","algorithm":"ed25519","development":false}, ...]}
// A root marked `development` is the pilot's offline development root (DEC-39). The image build
// (infra/player-image/) refuses a field image whose roots include one unless the build is told
// to trust it, which the pilot's images are: so a device in the field may hold one until hardware
// root keys exist (rootsIncludeDevelopment).
//
// A key set is a signed two-line file like a release (release.ts), with the prefix
// `tinnox-player-keyset-v1` and line 2 at most 64 KiB:
//   {"format":"tinnox-player-keyset","formatVersion":1,"critical":[],"version":3,
//    "minSequence":9,"revokedRoots":["<root keyId>"],
//    "keys":[{"key":"<base64>","algorithm":"ed25519","status":"active",
//             "sequences":{"from":1,"to":999},"products":["player-device-linux"],
//             "environments":["https://api.example.test"]}],
//    "limits":{"healthyWithinMs":150000,"verdictLimitMs":180000,"hangAfterMs":90000}}
// `limits` is optional: the roots may lengthen the trial's limits (TRIAL_LIMITS) without a new
// image, if the Pi needs more time than the design's values. Each is at least the design's value
// and at most five times it, and the verdict limit stays at least 20 s above the healthy window.
// The release on trial never sets its own: only a set the roots signed does.
// It counts when signed by at least `threshold` distinct roots that neither the held set nor the
// set itself revokes. A key record whose algorithm is not `ed25519` is kept but never verifies,
// so a later set may name another algorithm without every device in the field refusing it.
//
// Which set the device uses: the highest version of the image's set and /data/update/keyset.json
// that counts (chooseKeySet). A set fetched later must be newer than the held one by at most
// KEYSET_VERSION_STEP (acceptKeySet). Revocations only grow: a newer set keeps every root the
// held set revoked revoked, keeps every key the held set revoked listed as revoked (a key left
// out could come back active in the set after), and never lowers `minSequence`.
import type { KeyObject } from 'node:crypto';
import { join } from 'node:path';
import {
  decodeBase64,
  ed25519PublicKey,
  ENVIRONMENT,
  frameSignedFile,
  hasExactly,
  isPlainObject,
  isWhole,
  KEY_ID,
  KEYSET_KIND,
  keyIdOf,
  MAX_SEQUENCE,
  maxSignedFileBytes,
  parseBody,
  PRODUCT,
  readBoundedFile,
  readCritical,
  verifiedKeyIds,
  type FileRefusal,
  type FramingRefusal,
} from './release.ts';

export const ROOTS_FILE = 'roots.json';
/** The first key set, in the image's trust directory; the newest one is in /data/update. */
export const KEYSET_FILE = 'keyset.json';
export const ROOTS_MAX_BYTES = 16 * 1024;
export const MAX_ROOTS = 8;
export const MAX_KEYS = 16;
/** A new key set is at most this many versions above the held one. */
export const KEYSET_VERSION_STEP = 64;

const ROOTS_FORMAT = 'tinnox-player-roots';
const KEYSET_FORMAT = 'tinnox-player-keyset';
const FORMAT_VERSION = 1;
const ED25519 = 'ed25519';
const ALGORITHM = /^[a-z0-9-]{1,32}$/;
/** The raw public key of an algorithm this launcher does not know. */
const MAX_FOREIGN_KEY_BYTES = 1024;
const MAX_NAMES = 16;

/**
 * The trial's limits the roots may lengthen, with the design's values (sections 2 and 7.2): the
 * time rules 1 and 2 must hold within, the launcher's limit on a verdict, and the silence that is
 * a hang. A key set may raise each to at most five times the design's value. The design's values
 * are here and nowhere else: the launcher's times (src/launcher/config.ts) take them from here.
 */
export interface TrialLimits {
  readonly healthyWithinMs: number;
  readonly verdictLimitMs: number;
  readonly hangAfterMs: number;
}

export const TRIAL_LIMITS: TrialLimits = {
  healthyWithinMs: 100_000,
  verdictLimitMs: 120_000,
  hangAfterMs: 60_000,
};

const TRIAL_LIMIT_NAMES = ['healthyWithinMs', 'verdictLimitMs', 'hangAfterMs'] as const;
/** The most a key set may raise a limit: this many times the design's value. */
export const TRIAL_LIMIT_FACTOR = 5;
/** The verdict limit stays at least this far above the healthy window, as in the design. */
const VERDICT_MARGIN_MS = 20_000;

// ---------------------------------------------------------------------------------------------
// Roots.

export interface Root {
  readonly keyId: string;
  readonly publicKey: KeyObject;
  readonly development: boolean;
}

export interface Roots {
  readonly threshold: number;
  readonly roots: ReadonlyMap<string, Root>;
}

export type RootsResult =
  { readonly ok: true; readonly roots: Roots } | { readonly ok: false; readonly reason: 'roots' };

const BAD_ROOTS: RootsResult = { ok: false, reason: 'roots' };

/** Reads the bytes of roots.json. Every rule broken gives the one reason `roots`. */
export function readRoots(bytes: Uint8Array): RootsResult {
  if (bytes.length > ROOTS_MAX_BYTES) return BAD_ROOTS;
  const value = parseBody(bytes);
  if (
    !hasExactly(value, ['format', 'formatVersion', 'threshold', 'roots']) ||
    value['format'] !== ROOTS_FORMAT ||
    value['formatVersion'] !== FORMAT_VERSION
  ) {
    return BAD_ROOTS;
  }
  const list = value['roots'];
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_ROOTS) return BAD_ROOTS;
  const roots = new Map<string, Root>();
  for (const entry of list) {
    if (!hasExactly(entry, ['key', 'algorithm', 'development'])) return BAD_ROOTS;
    if (entry['algorithm'] !== ED25519 || typeof entry['development'] !== 'boolean') {
      return BAD_ROOTS;
    }
    const raw = decodeBase64(entry['key'], 32);
    const publicKey = raw === null ? null : ed25519PublicKey(raw);
    if (raw === null || publicKey === null) return BAD_ROOTS;
    const keyId = keyIdOf(raw);
    // The same root twice would count twice toward the threshold.
    if (roots.has(keyId)) return BAD_ROOTS;
    roots.set(keyId, { keyId, publicKey, development: entry['development'] });
  }
  const threshold = value['threshold'];
  if (!isWhole(threshold, 1, roots.size)) return BAD_ROOTS;
  return { ok: true, roots: { threshold, roots } };
}

/**
 * True when the roots include a development root. The pilot's images do; an image with hardware
 * roots must not (the image build checks it).
 */
export const rootsIncludeDevelopment = (roots: Roots): boolean =>
  [...roots.roots.values()].some((root) => root.development);

// ---------------------------------------------------------------------------------------------
// Key sets.

export type KeyStatus = 'active' | 'retired' | 'revoked';
const STATUSES: ReadonlySet<string> = new Set<KeyStatus>(['active', 'retired', 'revoked']);

export interface KeyRecord {
  readonly keyId: string;
  readonly algorithm: string;
  /** The Ed25519 key; null for an algorithm this launcher does not know, which never verifies. */
  readonly publicKey: KeyObject | null;
  readonly status: KeyStatus;
  /** The sequences it may sign, both ends included. */
  readonly sequences: { readonly from: number; readonly to: number };
  readonly products: readonly string[];
  readonly environments: readonly string[];
}

export interface KeySet {
  readonly version: number;
  /** A floor the roots can raise without a release. */
  readonly minSequence: number;
  readonly revokedRoots: ReadonlySet<string>;
  readonly keys: ReadonlyMap<string, KeyRecord>;
  /** The trial's limits: the design's (TRIAL_LIMITS), or those the set raised. */
  readonly limits: TrialLimits;
  /** SHA-256 of line 2, hex. */
  readonly hash: string;
  /** The whole signed file, for the supervisor to write to /data/update/keyset.json. */
  readonly fileBytes: Buffer;
}

export type KeySetRefusal =
  | FramingRefusal
  | FileRefusal
  /** Fewer than the threshold of distinct, unrevoked roots signed it. */
  | 'threshold'
  /** Line 2 breaks a rule. */
  | 'keyset'
  | 'format_version'
  | 'critical'
  /** Not newer than the held set. */
  | 'version_not_newer'
  /** More than KEYSET_VERSION_STEP above the held set. */
  | 'version_step'
  /** It no longer revokes a root the held set revokes, or no longer lists a key it revokes. */
  | 'revocation_dropped'
  /** It makes a key the held set revokes usable again. */
  | 'key_unrevoked'
  /** Its `minSequence` is below the held set's. */
  | 'min_sequence_lowered';

export type KeySetResult =
  | { readonly ok: true; readonly keySet: KeySet }
  | { readonly ok: false; readonly reason: KeySetRefusal };

const refuseKeySet = (reason: KeySetRefusal): KeySetResult => ({ ok: false, reason });

/** The names a key set's `critical` may hold; a key record's fields as `keys.field`. */
const KEYSET_KNOWN = new Set([
  'format',
  'formatVersion',
  'critical',
  'version',
  'minSequence',
  'revokedRoots',
  'keys',
  'keys.key',
  'keys.algorithm',
  'keys.status',
  'keys.sequences',
  'keys.products',
  'keys.environments',
  'limits',
  'limits.healthyWithinMs',
  'limits.verdictLimitMs',
  'limits.hangAfterMs',
]);

function readNames(value: unknown, rule: RegExp): string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_NAMES) return null;
  if (!value.every((name) => typeof name === 'string' && rule.test(name))) return null;
  return [...(value as string[])];
}

/** One key record; unknown fields are ignored unless the set names them critical. */
function readKeyRecord(value: unknown): KeyRecord | null {
  if (!isPlainObject(value)) return null;
  const { algorithm, status, sequences } = value;
  if (typeof algorithm !== 'string' || !ALGORITHM.test(algorithm)) return null;
  if (typeof status !== 'string' || !STATUSES.has(status)) return null;
  const raw = decodeBase64(value['key'], algorithm === ED25519 ? 32 : MAX_FOREIGN_KEY_BYTES);
  if (raw === null) return null;
  let publicKey: KeyObject | null = null;
  if (algorithm === ED25519) {
    publicKey = ed25519PublicKey(raw);
    if (publicKey === null) return null;
  }
  if (!hasExactly(sequences, ['from', 'to'])) return null;
  const { from, to } = sequences;
  if (!isWhole(from, 1, MAX_SEQUENCE) || !isWhole(to, from, MAX_SEQUENCE)) return null;
  const products = readNames(value['products'], PRODUCT);
  const environments = readNames(value['environments'], ENVIRONMENT);
  if (products === null || environments === null) return null;
  return {
    keyId: keyIdOf(raw),
    algorithm,
    publicKey,
    status: status as KeyStatus,
    sequences: { from, to },
    products,
    environments,
  };
}

type KeySetFields = Omit<KeySet, 'hash' | 'fileBytes'>;

/**
 * The trial's limits of a set: the design's when it has none. Unknown fields of `limits` are
 * ignored unless the set names them critical; a value out of its bounds refuses the set.
 */
function readTrialLimits(value: unknown): TrialLimits | null {
  if (value === undefined) return TRIAL_LIMITS;
  if (!isPlainObject(value)) return null;
  const limits: Record<(typeof TRIAL_LIMIT_NAMES)[number], number> = { ...TRIAL_LIMITS };
  for (const name of TRIAL_LIMIT_NAMES) {
    const given = value[name];
    if (given === undefined) continue;
    const design = TRIAL_LIMITS[name];
    if (!isWhole(given, design, design * TRIAL_LIMIT_FACTOR)) return null;
    limits[name] = given;
  }
  if (limits.verdictLimitMs - limits.healthyWithinMs < VERDICT_MARGIN_MS) return null;
  return limits;
}

function readKeySetBody(value: unknown): KeySetFields | KeySetRefusal {
  if (!isPlainObject(value) || value['format'] !== KEYSET_FORMAT) return 'keyset';
  if (value['formatVersion'] !== FORMAT_VERSION) return 'format_version';
  const critical = readCritical(value['critical'], KEYSET_KNOWN);
  if (critical !== 'ok') return critical === 'bad' ? 'keyset' : 'critical';
  const { version, minSequence, revokedRoots, keys } = value;
  if (!isWhole(version, 1, Number.MAX_SAFE_INTEGER)) return 'keyset';
  if (!isWhole(minSequence, 0, MAX_SEQUENCE)) return 'keyset';
  if (!Array.isArray(revokedRoots) || revokedRoots.length > MAX_ROOTS * 2) return 'keyset';
  if (!revokedRoots.every((keyId) => typeof keyId === 'string' && KEY_ID.test(keyId))) {
    return 'keyset';
  }
  if (!Array.isArray(keys) || keys.length === 0 || keys.length > MAX_KEYS) return 'keyset';
  const records = new Map<string, KeyRecord>();
  for (const entry of keys) {
    const record = readKeyRecord(entry);
    if (record === null || records.has(record.keyId)) return 'keyset';
    records.set(record.keyId, record);
  }
  const limits = readTrialLimits(value['limits']);
  if (limits === null) return 'keyset';
  return {
    version,
    minSequence,
    revokedRoots: new Set(revokedRoots as string[]),
    keys: records,
    limits,
  };
}

/** What a newer set must keep of the held one; null when it does. */
function followsHeld(candidate: KeySetFields, held: KeySet): KeySetRefusal | null {
  for (const keyId of held.revokedRoots) {
    if (!candidate.revokedRoots.has(keyId)) return 'revocation_dropped';
  }
  for (const record of held.keys.values()) {
    if (record.status !== 'revoked') continue;
    const again = candidate.keys.get(record.keyId);
    if (again === undefined) return 'revocation_dropped';
    if (again.status !== 'revoked') return 'key_unrevoked';
  }
  if (candidate.minSequence < held.minSequence) return 'min_sequence_lowered';
  return null;
}

/**
 * Verifies a signed key set against the roots, and, when a set is held, that it keeps what the
 * held one revoked. Verify first: line 2 is read only once the threshold of roots the held set
 * does not revoke has signed it; the roots the set revokes itself are then taken away, and the
 * threshold checked again. Says nothing about the version: chooseKeySet and acceptKeySet do.
 */
export function verifyKeySet(bytes: Uint8Array, roots: Roots, held: KeySet | null): KeySetResult {
  const framed = frameSignedFile(bytes, KEYSET_KIND);
  if (!framed.ok) return refuseKeySet(framed.reason);
  const { file } = framed;
  const heldRevoked = held?.revokedRoots ?? new Set<string>();
  // Distinct by construction: the envelope refuses a key identifier twice.
  const signers = verifiedKeyIds(file, KEYSET_KIND, (keyId) =>
    heldRevoked.has(keyId) ? null : (roots.roots.get(keyId)?.publicKey ?? null),
  );
  if (new Set(signers).size < roots.threshold) return refuseKeySet('threshold');

  const fields = readKeySetBody(parseBody(file.body));
  if (typeof fields === 'string') return refuseKeySet(fields);
  const counted = new Set(signers.filter((keyId) => !fields.revokedRoots.has(keyId)));
  if (counted.size < roots.threshold) return refuseKeySet('threshold');
  if (held !== null) {
    const broken = followsHeld(fields, held);
    if (broken !== null) return refuseKeySet(broken);
  }
  return {
    ok: true,
    keySet: { ...fields, hash: file.bodyHash, fileBytes: Buffer.from(bytes) },
  };
}

/**
 * A key set fetched by the supervisor, to replace the one it holds: it must count, keep what the
 * held one revoked, and be newer by at most KEYSET_VERSION_STEP. A device further behind steps
 * through the published sets.
 */
export function acceptKeySet(bytes: Uint8Array, roots: Roots, held: KeySet): KeySetResult {
  const result = verifyKeySet(bytes, roots, held);
  if (!result.ok) return result;
  if (result.keySet.version <= held.version) return refuseKeySet('version_not_newer');
  if (result.keySet.version > held.version + KEYSET_VERSION_STEP) {
    return refuseKeySet('version_step');
  }
  return result;
}

export type ChosenKeySet =
  | {
      readonly ok: true;
      readonly keySet: KeySet;
      readonly source: 'image' | 'data';
      /** Why the other set was not used; null when there was none or it was used. */
      readonly imageRefusal: KeySetRefusal | null;
      readonly dataRefusal: KeySetRefusal | null;
    }
  | {
      readonly ok: false;
      readonly imageRefusal: KeySetRefusal;
      readonly dataRefusal: KeySetRefusal | null;
    };

/**
 * The key set the device uses: the highest version that counts, of the image's set and the one
 * in /data/update (null when there is none). The data set was stepped to by acceptKeySet when it
 * was written, so no step limit applies here; it must keep what the image's set revoked. When
 * the image's set does not count (a broken image), the data set is checked against the roots
 * alone.
 */
export function chooseKeySet(
  roots: Roots,
  image: Uint8Array,
  data: Uint8Array | null,
): ChosenKeySet {
  const fromImage = verifyKeySet(image, roots, null);
  const imageSet = fromImage.ok ? fromImage.keySet : null;
  const imageRefusal = fromImage.ok ? null : fromImage.reason;
  if (data === null) {
    return imageSet === null
      ? { ok: false, imageRefusal: imageRefusal ?? 'keyset', dataRefusal: null }
      : { ok: true, keySet: imageSet, source: 'image', imageRefusal: null, dataRefusal: null };
  }
  const fromData = verifyKeySet(data, roots, imageSet);
  if (fromData.ok && (imageSet === null || fromData.keySet.version > imageSet.version)) {
    return { ok: true, keySet: fromData.keySet, source: 'data', imageRefusal, dataRefusal: null };
  }
  const dataRefusal = fromData.ok ? 'version_not_newer' : fromData.reason;
  if (imageSet === null) return { ok: false, imageRefusal: imageRefusal ?? 'keyset', dataRefusal };
  return { ok: true, keySet: imageSet, source: 'image', imageRefusal: null, dataRefusal };
}

export interface TrustPaths {
  /** The image's trust directory, /opt/tinnox/trust: roots.json and the first keyset.json. */
  readonly trustDir: string;
  /** /data/update/keyset.json. */
  readonly dataKeySetPath: string;
}

export type LoadedTrust =
  | {
      readonly ok: true;
      readonly roots: Roots;
      readonly keySet: KeySet;
      readonly source: 'image' | 'data';
      readonly dataRefusal: KeySetRefusal | null;
    }
  | {
      readonly ok: false;
      /** `roots` when roots.json cannot be read; otherwise why neither key set counts. */
      readonly reason: 'roots' | 'keyset';
      readonly imageRefusal: KeySetRefusal | null;
      readonly dataRefusal: KeySetRefusal | null;
    };

/**
 * Reads the roots and both key sets from the disk and chooses the set to use. A missing data
 * set is normal (no rotation yet); any other trouble with it is named in `dataRefusal`.
 */
export async function loadTrust(paths: TrustPaths): Promise<LoadedTrust> {
  const rootsFile = await readBoundedFile(join(paths.trustDir, ROOTS_FILE), ROOTS_MAX_BYTES);
  const roots = rootsFile.ok ? readRoots(rootsFile.bytes) : BAD_ROOTS;
  if (!roots.ok) {
    return { ok: false, reason: 'roots', imageRefusal: null, dataRefusal: null };
  }
  const limit = maxSignedFileBytes(KEYSET_KIND);
  const imageFile = await readBoundedFile(join(paths.trustDir, KEYSET_FILE), limit);
  const dataFile = await readBoundedFile(paths.dataKeySetPath, limit);
  const dataMissing = !dataFile.ok && dataFile.reason === 'missing';
  const dataBytes = dataFile.ok ? dataFile.bytes : null;
  // A data set that could not be read counts as none, and says why.
  const dataReadRefusal = dataFile.ok || dataMissing ? null : dataFile.reason;

  const chosen = imageFile.ok
    ? chooseKeySet(roots.roots, imageFile.bytes, dataBytes)
    : chooseWithoutImage(roots.roots, imageFile.reason, dataBytes);
  if (!chosen.ok) {
    return {
      ok: false,
      reason: 'keyset',
      imageRefusal: chosen.imageRefusal,
      dataRefusal: chosen.dataRefusal ?? dataReadRefusal,
    };
  }
  return {
    ok: true,
    roots: roots.roots,
    keySet: chosen.keySet,
    source: chosen.source,
    dataRefusal: chosen.dataRefusal ?? dataReadRefusal,
  };
}

/** chooseKeySet when the image's key set file could not even be read. */
function chooseWithoutImage(
  roots: Roots,
  imageRefusal: KeySetRefusal,
  data: Uint8Array | null,
): ChosenKeySet {
  if (data === null) return { ok: false, imageRefusal, dataRefusal: null };
  const fromData = verifyKeySet(data, roots, null);
  return fromData.ok
    ? { ok: true, keySet: fromData.keySet, source: 'data', imageRefusal, dataRefusal: null }
    : { ok: false, imageRefusal, dataRefusal: fromData.reason };
}
