// The trust files (docs/linux-player-update-design.md, section 3.3): roots.json, the root public
// keys that go into the image, and signed key sets, which name the release keys. Each is checked
// with the device's own reader (keyset.ts) before it is written.
//
// A key set is made from a spec file, line 2 without the fields the tool writes itself:
//   {"version":2,"minSequence":0,"revokedRoots":["<root keyId>"],
//    "keys":[{"key":"<base64>","status":"active","sequences":{"from":1,"to":999},
//             "products":["player-device-linux"],"environments":["https://api.example.test"]}],
//    "limits":{"healthyWithinMs":150000}}
// `minSequence`, `revokedRoots` and `limits` may be left out. Every key is Ed25519.
import {
  decodeBase64,
  ed25519PublicKey,
  isPlainObject,
  KEYSET_KIND,
  keyIdOf,
  verifyRelease,
} from '@tinnox/player-supervisor/update/release';
import {
  acceptKeySet,
  readRoots,
  verifyKeySet,
  type KeySet,
  type Roots,
} from '@tinnox/player-supervisor/update/keyset';
import { generateKeyPairSync } from 'node:crypto';
import {
  bodyOf,
  encodeSignedFile,
  parseStrictJson,
  signFile,
  signingKeyOf,
  ToolError,
  type Signer,
  type SigningKey,
} from './common.ts';
import { installContext, readReleaseBody } from './sign.ts';

/** The key identifier of a base64 Ed25519 public key, refusing anything else. */
export function publicKeyId(base64: string, what: string): string {
  const raw = decodeBase64(base64, 32);
  if (raw === null || raw.length !== 32 || ed25519PublicKey(raw) === null) {
    throw new ToolError(`${what} is not the base64 of a 32-byte Ed25519 public key`);
  }
  return keyIdOf(raw);
}

export interface RootsInput {
  /** Base64 public keys. */
  readonly roots: readonly string[];
  /**
   * Base64 public keys of development roots (DEC-39). The build of a field image refuses them
   * unless it is told to trust one, which the pilot's images are (infra/player-image/README.md
   * 19.4).
   */
  readonly developmentRoots?: readonly string[];
  /** How many distinct roots must sign a key set. */
  readonly threshold: number;
}

/** The bytes of roots.json, read back with the device's readRoots. */
export function rootsFile(input: RootsInput): Buffer {
  const development = input.developmentRoots ?? [];
  const all = [...input.roots, ...development];
  all.forEach((key, index) => publicKeyId(key, `root ${index + 1}`));
  const bytes = Buffer.from(
    `${JSON.stringify({
      format: 'tinnox-player-roots',
      formatVersion: 1,
      threshold: input.threshold,
      roots: all.map((key, index) => ({
        key,
        algorithm: 'ed25519',
        development: index >= input.roots.length,
      })),
    })}\n`,
  );
  const read = readRoots(bytes);
  if (!read.ok) {
    throw new ToolError(
      `the roots do not read: 1 to 8 distinct keys, and a threshold from 1 to their number`,
    );
  }
  return bytes;
}

const SPEC_FIELDS = new Set(['version', 'minSequence', 'revokedRoots', 'keys', 'limits']);
const KEY_FIELDS = ['key', 'status', 'sequences', 'products', 'environments'];

/** Line 2 of a key set, from the text of a spec file. */
export function keySetBody(specText: string): Buffer {
  const spec = parseStrictJson(specText, 'the key set spec');
  if (!isPlainObject(spec)) throw new ToolError('the key set spec is not a JSON object');
  for (const name of Object.keys(spec)) {
    if (!SPEC_FIELDS.has(name))
      throw new ToolError(`the key set spec has an unknown field ${name}`);
  }
  const keys = spec['keys'];
  if (!Array.isArray(keys)) throw new ToolError('the key set spec has no list of keys');
  const records = keys.map((entry: unknown, index) => {
    if (!isPlainObject(entry)) throw new ToolError(`key ${index + 1} is not an object`);
    const names = Object.keys(entry);
    if (names.length !== KEY_FIELDS.length || !KEY_FIELDS.every((name) => name in entry)) {
      throw new ToolError(`key ${index + 1} must have exactly the fields ${KEY_FIELDS.join(', ')}`);
    }
    const key = entry['key'];
    publicKeyId(typeof key === 'string' ? key : '', `key ${index + 1}`);
    return {
      key,
      algorithm: 'ed25519',
      status: entry['status'],
      sequences: entry['sequences'],
      products: entry['products'],
      environments: entry['environments'],
    };
  });
  return bodyOf({
    format: 'tinnox-player-keyset',
    formatVersion: 1,
    critical: [],
    version: spec['version'],
    minSequence: spec['minSequence'] ?? 0,
    revokedRoots: spec['revokedRoots'] ?? [],
    keys: records,
    ...(spec['limits'] === undefined ? {} : { limits: spec['limits'] }),
  });
}

export interface KeySetInput<K extends Signer = Signer> {
  /** The text of the spec file. */
  readonly spec: string;
  /** The roots that sign it: key files, or keys on YubiKeys (yubikey.ts). */
  readonly rootKeys: readonly K[];
  /** The bytes of roots.json. */
  readonly roots: Uint8Array;
  /** The key set devices hold now: the new one must follow it as a device would take it. */
  readonly held?: Uint8Array;
  /**
   * For a set that newly revokes or leaves out a key: the release.json of each release the screens report, as
   * it was first published (judgeRevocation).
   */
  readonly firstPublished?: readonly { readonly path: string; readonly bytes: Uint8Array }[];
  /**
   * Signs such a set with no file: a leaked key, and devices that go dark are accepted. Refused
   * for any other set.
   */
  readonly strandDevices?: boolean;
}

/** The options of `keyset` that a new revocation needs one of (cli.ts). */
export const FIRST_PUBLISHED_OPTION = 'first-published';
export const STRAND_DEVICES_OPTION = 'strand-devices';

interface PreparedKeySet {
  readonly body: Buffer;
  readonly roots: Roots;
  readonly held: KeySet | null;
  /** The keys whose releases devices start under the held set and not under this one. */
  readonly newlyRefused: readonly RefusedKey[];
}

const notFollowing = (version: number, held: KeySet): string =>
  `key set version ${version} does not follow version ${held.version} (--held) directly: the next version is ${held.version + 1}, and devices ask the file host for every number on the way`;
const needsHeld = (version: number): string =>
  `key set version ${version} needs the set devices hold now (--held): only version 1 follows none`;

/** A key whose releases devices start under the held set and refuse under the new one. */
export interface RefusedKey {
  readonly keyId: string;
  readonly how: 'revoked' | 'left out';
}

/**
 * The keys that count for a start under `held` and not under `keySet`: it revokes them, or leaves
 * them out, which a device refuses the same way. A device refuses a release only such a key
 * signed at its next start, and a copy it holds is not replaced by the same release signed again,
 * but for one under a revoked key in repair mode, on an image with CMS-298
 * (docs/linux-player-update-design.md, section 3.3). So such a set is refused unless it is
 * given the release.json of each release the screens report, and each would start as a device
 * judges it, under a key that is active or retired in this set and was in the held one: a key
 * this set brings in has signed nothing a device holds.
 *
 * It judges the files given and nothing else. It cannot know which releases the screens report,
 * nor that a file is the one first published: a release signed again passes here, while the copy
 * a device holds keeps its old signature and is refused. A key whose range or environments get
 * narrower is not seen either.
 */
function judgeRevocation(
  keySet: KeySet,
  held: KeySet | null,
  input: KeySetInput,
): readonly RefusedKey[] {
  const startable = new Set(
    [...(held?.keys.values() ?? [])]
      .filter((key) => key.status !== 'revoked')
      .map((key) => key.keyId),
  );
  const refused: RefusedKey[] = [];
  for (const keyId of startable) {
    const status = keySet.keys.get(keyId)?.status;
    if (status === undefined) refused.push({ keyId, how: 'left out' });
    else if (status === 'revoked') refused.push({ keyId, how: 'revoked' });
  }
  if (refused.length === 0) {
    if (input.strandDevices === true) {
      throw new ToolError(
        `key set version ${keySet.version} revokes or leaves out no key that devices still start releases under, so --${STRAND_DEVICES_OPTION} has nothing to do: run it again without it`,
      );
    }
    return refused;
  }
  if (input.strandDevices === true) return refused;
  const named = (how: RefusedKey['how']) =>
    refused.filter((key) => key.how === how).map((key) => key.keyId);
  const [revoked, leftOut] = [named('revoked'), named('left out')];
  const what = `key set version ${keySet.version} ${[
    ...(revoked.length === 0 ? [] : [`revokes ${revoked.join(', ')}`]),
    ...(leftOut.length === 0 ? [] : [`leaves out ${leftOut.join(', ')}`]),
  ].join(' and ')}`;
  const files = input.firstPublished ?? [];
  if (files.length === 0) {
    throw new ToolError(
      `${what}: a device whose release no other key signed refuses it at its next start, and signing the release again does not repair the copy it holds. Keep the key as retired until every screen reports a release first published under a key this set keeps active or retired; then give the release.json of each release they report, as first published (--${FIRST_PUBLISHED_OPTION}). For a leaked key only, see --${STRAND_DEVICES_OPTION}`,
    );
  }
  const judged: KeySet = {
    ...keySet,
    keys: new Map(
      [...keySet.keys].filter(([keyId, key]) => key.status === 'revoked' || startable.has(keyId)),
    ),
  };
  for (const { path, bytes } of files) {
    const { manifest } = readReleaseBody(bytes, path);
    const verified = verifyRelease(bytes, {
      ...installContext(judged, manifest),
      purpose: 'start',
    });
    if (!verified.ok) {
      throw new ToolError(
        `${what}, and ${path} would not start under it (${verified.reason}): no key that is active or retired both in it and in the held set admits it`,
      );
    }
  }
  return refused;
}

/**
 * Everything about a key set that can be judged before it is signed: the spec, the roots, the
 * held set, the version, and that enough distinct roots are given. A root on a YubiKey costs a
 * PIN and a touch, and a PIN typed for a set that is then refused is a PIN typed for nothing.
 */
function prepareKeySet(input: KeySetInput): PreparedKeySet {
  const read = readRoots(input.roots);
  if (!read.ok) throw new ToolError('the roots file does not read (roots)');
  for (const key of input.rootKeys) {
    if (!read.roots.roots.has(key.keyId)) {
      throw new ToolError(`the key ${key.keyId} is not one of the roots`);
    }
  }
  if (new Set(input.rootKeys.map((key) => key.keyId)).size !== input.rootKeys.length) {
    throw new ToolError('the same key is given twice');
  }
  const body = keySetBody(input.spec);
  let held: KeySet | null = null;
  if (input.held !== undefined) {
    const verified = verifyKeySet(input.held, read.roots, null);
    if (!verified.ok) {
      throw new ToolError(`the held key set does not verify (${verified.reason})`);
    }
    held = verified.keySet;
  }
  const fields = JSON.parse(body.toString('utf8')) as Record<string, unknown>;
  const version = fields['version'];
  if (typeof version === 'number' && Number.isSafeInteger(version)) {
    if (held === null && version > 1) throw new ToolError(needsHeld(version));
    if (held !== null && version !== held.version + 1) {
      throw new ToolError(notFollowing(version, held));
    }
  }
  // A root the held set or this set revokes does not count (verifyKeySet).
  const revoked = new Set<unknown>([
    ...(held?.revokedRoots ?? []),
    ...(Array.isArray(fields['revokedRoots']) ? (fields['revokedRoots'] as unknown[]) : []),
  ]);
  const counted = input.rootKeys.filter((key) => !revoked.has(key.keyId)).length;
  if (counted < read.roots.threshold) {
    throw new ToolError(
      `the device would refuse this key set (threshold); ${counted} root(s) given and ${read.roots.threshold} are needed (a revoked root does not count)`,
    );
  }
  // Every other rule the device applies to a set (each record, the limits, and what the held set
  // revoked) needs a signature to reach: so a stand-in set, the same line 2 signed by keys made
  // here for the purpose under stand-in roots of the same threshold, is read first. A refusal
  // here is the refusal the real set would get, before any root is asked.
  const standIns = Array.from({ length: read.roots.threshold }, () =>
    signingKeyOf(generateKeyPairSync('ed25519').privateKey, 'a stand-in root'),
  );
  const standInRoots = readRoots(
    rootsFile({ roots: standIns.map((key) => key.base64), threshold: read.roots.threshold }),
  );
  if (!standInRoots.ok) throw new ToolError('the stand-in roots do not read');
  const standIn = encodeSignedFile(KEYSET_KIND, body, standIns);
  const tried =
    held === null
      ? verifyKeySet(standIn, standInRoots.roots, null)
      : acceptKeySet(standIn, standInRoots.roots, held);
  if (!tried.ok) {
    throw new ToolError(`the device would refuse this key set (${tried.reason})`);
  }
  const newlyRefused = judgeRevocation(tried.keySet, held, input);
  return { body, roots: read.roots, held, newlyRefused };
}

export interface SignedKeySet {
  readonly bytes: Buffer;
  readonly keySet: KeySet;
  /** The keys whose releases devices start under the held set and not under this one. */
  readonly newlyRefused: readonly RefusedKey[];
}

/** The signed set, judged whole by the device's own readers, as a supervisor would take it. */
function judgeKeySet(bytes: Buffer, prepared: PreparedKeySet, signers: number): SignedKeySet {
  const { roots, held, newlyRefused } = prepared;
  const result =
    held === null ? verifyKeySet(bytes, roots, null) : acceptKeySet(bytes, roots, held);
  if (!result.ok) {
    const why =
      result.reason === 'threshold'
        ? `; ${signers} root(s) signed and ${roots.threshold} are needed`
        : '';
    throw new ToolError(`the device would refuse this key set (${result.reason})${why}`);
  }
  if (held === null && result.keySet.version > 1) {
    throw new ToolError(needsHeld(result.keySet.version));
  }
  if (held !== null && result.keySet.version !== held.version + 1) {
    throw new ToolError(notFollowing(result.keySet.version, held));
  }
  return { bytes, keySet: result.keySet, newlyRefused };
}

/**
 * A signed key set, checked with the device's own readers: signed by at least the roots'
 * threshold and, above version 1, one a supervisor holding `held` would accept. Version 1 is the
 * image's first set and follows none; every later one needs the held set, or a set that drops a
 * revocation or lowers minSequence would be signed and then refused by every device.
 *
 * The version is the held one plus 1, never more. A device that is behind asks the file host
 * for `keyset-<n>` at numbers it computes from the version it holds (download.ts: up to
 * KEYSET_VERSION_STEP at a time, and one at a time in repair mode), so a number left out is a
 * file some device asks for and never gets.
 *
 * For root keys held in this process (key files, and tests); signKeySet takes any signer.
 */
export function buildKeySet(input: KeySetInput<SigningKey>): SignedKeySet {
  const prepared = prepareKeySet(input);
  const bytes = encodeSignedFile(KEYSET_KIND, prepared.body, input.rootKeys);
  return judgeKeySet(bytes, prepared, input.rootKeys.length);
}

/**
 * buildKeySet for any signer, a root on a YubiKey included (yubikey.ts). Nothing is signed until
 * the set has passed every check that needs no signature; each signature is checked with its
 * root's public key before it is put in the envelope (signFile), and the set is judged whole after.
 */
export async function signKeySet(input: KeySetInput): Promise<SignedKeySet> {
  const prepared = prepareKeySet(input);
  const bytes = await signFile(KEYSET_KIND, prepared.body, input.rootKeys);
  return judgeKeySet(bytes, prepared, input.rootKeys.length);
}
