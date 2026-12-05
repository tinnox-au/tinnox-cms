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
} from '@tinnox/player-supervisor/update/release';
import {
  acceptKeySet,
  readRoots,
  verifyKeySet,
  type KeySet,
} from '@tinnox/player-supervisor/update/keyset';
import { bodyOf, encodeSignedFile, parseStrictJson, ToolError, type SigningKey } from './common.ts';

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

export interface KeySetInput {
  /** The text of the spec file. */
  readonly spec: string;
  /** The root private keys that sign it. */
  readonly rootKeys: readonly SigningKey[];
  /** The bytes of roots.json. */
  readonly roots: Uint8Array;
  /** The key set devices hold now: the new one must follow it as a device would take it. */
  readonly held?: Uint8Array;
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
 */
export function buildKeySet(input: KeySetInput): { bytes: Buffer; keySet: KeySet } {
  const roots = readRoots(input.roots);
  if (!roots.ok) throw new ToolError('the roots file does not read (roots)');
  for (const key of input.rootKeys) {
    if (!roots.roots.roots.has(key.keyId)) {
      throw new ToolError(`the key ${key.keyId} is not one of the roots`);
    }
  }
  const bytes = encodeSignedFile(KEYSET_KIND, keySetBody(input.spec), input.rootKeys);
  let held: KeySet | null = null;
  if (input.held !== undefined) {
    const read = verifyKeySet(input.held, roots.roots, null);
    if (!read.ok) throw new ToolError(`the held key set does not verify (${read.reason})`);
    held = read.keySet;
  }
  const result =
    held === null ? verifyKeySet(bytes, roots.roots, null) : acceptKeySet(bytes, roots.roots, held);
  if (result.ok && held === null && result.keySet.version > 1) {
    throw new ToolError(
      `key set version ${result.keySet.version} needs the set devices hold now (--held): only version 1 follows none`,
    );
  }
  if (!result.ok) {
    const why =
      result.reason === 'threshold'
        ? `; ${input.rootKeys.length} root(s) signed and ${roots.roots.threshold} are needed`
        : '';
    throw new ToolError(`the device would refuse this key set (${result.reason})${why}`);
  }
  if (held !== null && result.keySet.version !== held.version + 1) {
    throw new ToolError(
      `key set version ${result.keySet.version} does not follow version ${held.version} (--held) directly: the next version is ${held.version + 1}, and devices ask the file host for every number on the way`,
    );
  }
  return { bytes, keySet: result.keySet };
}
