// A signature made with no private key. Under the Ed25519 public keys of small order anybody can
// make one that OpenSSL takes for a given message. The readers (release.ts, keyset.ts) take such a
// key in a key set or in roots.json, as any 32 bytes, so what refuses the signature is Node:
// `crypto.verify` answers false for these keys from 24.19.0 on, and in Node 26 from 26.5.0
// (https://github.com/nodejs/node/pull/64026). The readers and the image's Node are fixed
// together, so this holds the pair: the job "Supervisor and release tool on the image's Node" goes
// red if a later Node of the image loses the check.
//
// On a Node without the check the same forgeries are taken, and the test says so. That also shows
// that they are true ones: a refusal on the image's Node is then the check's, and not a broken
// forgery's.
import { createHash, createPrivateKey, createPublicKey } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { readRoots, verifyKeySet } from './keyset.ts';
import {
  ed25519PublicKey,
  KEYSET_KIND,
  keyIdOf,
  RELEASE_KIND,
  signedMessage,
  verifyEd25519,
  verifyRelease,
  type SignedKind,
} from './release.ts';
import {
  encodeSignedFile,
  envelopeOf,
  keyRecord,
  keySetBody,
  makeTrust,
  releaseManifest,
  signKeySet,
} from './release.test-support.ts';

/**
 * Every 32-byte encoding of the eight points of small order, as Node lists them
 * (kEd25519SmallOrderPoints in deps/ncrypto/ncrypto.cc of v24.23.0): the eight canonical ones,
 * then the six that are not.
 */
const SMALL_ORDER: readonly (readonly [point: string, hex: string])[] = [
  ['the identity', `01${'00'.repeat(31)}`],
  ['order 2', `ec${'ff'.repeat(30)}7f`],
  ['order 4', `${'00'.repeat(31)}80`],
  ['order 4, all zeros', '00'.repeat(32)],
  ['order 8', 'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a'],
  ['order 8', 'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03fa'],
  ['order 8', '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05'],
  ['order 8', '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc85'],
  ['the identity, not canonical', `01${'00'.repeat(30)}80`],
  ['order 2, not canonical', `ec${'ff'.repeat(31)}`],
  ['the identity, not canonical', `ee${'ff'.repeat(30)}7f`],
  ['the identity, not canonical', `ee${'ff'.repeat(31)}`],
  ['order 4, not canonical', `ed${'ff'.repeat(31)}`],
  ['order 4, not canonical', `ed${'ff'.repeat(30)}7f`],
];

/**
 * True for a Node whose `crypto.verify` refuses a key of small order. Node 25 never got the check,
 * nor has Node 22 up to 22.24.0. Should an older line get it, the tests below fail there with a
 * refusal in the place of `taken`: add its version here.
 */
function refusesSmallOrder(version: string): boolean {
  const [major = 0, minor = 0] = version.split('.').map(Number);
  return (major === 24 && minor >= 19) || (major === 26 && minor >= 5) || major > 26;
}
const NODE = process.versions.node;
const CHECKED = refusesSmallOrder(NODE);

/** The order of the group Ed25519 signs in. */
const ORDER = 2n ** 252n + 27742317777372353535851937790883648493n;
const numberOf = (bytes: Uint8Array): bigint =>
  BigInt(`0x${Buffer.from(bytes).reverse().toString('hex')}`);
const sha512 = (...parts: Uint8Array[]): Buffer =>
  createHash('sha512').update(Buffer.concat(parts)).digest();
const PKCS8_ED25519 = Buffer.from('302e020100300506032b657004220420', 'hex');

/**
 * A signature (R, S) of `message` that no holder of a private key made. It is good when
 * S·B = R + h·A. R and S are the public and the secret half of a key pair made here, so S·B = R,
 * and h·A is nothing once h, the hash of R, A and the message, is a multiple of 8, which is about
 * one pair in eight. R is an ordinary point: Node refuses an R of small order too, and the
 * refusal must be the key's.
 */
function forge(key: Uint8Array, message: Uint8Array): Buffer {
  for (let attempt = 0; attempt < 256; attempt += 1) {
    const seed = Buffer.alloc(32, attempt);
    const pair = createPrivateKey({
      key: Buffer.concat([PKCS8_ED25519, seed]),
      format: 'der',
      type: 'pkcs8',
    });
    const r = Buffer.from(createPublicKey(pair).export({ format: 'jwk' }).x ?? '', 'base64url');
    if ((numberOf(sha512(r, key, message)) % ORDER) % 8n !== 0n) continue;
    const secret = sha512(seed).subarray(0, 32);
    secret[0] = (secret[0] ?? 0) & 0xf8;
    secret[31] = ((secret[31] ?? 0) & 0x7f) | 0x40;
    const s = (numberOf(secret) % ORDER).toString(16).padStart(64, '0');
    return Buffer.concat([r, Buffer.from(s, 'hex').reverse()]);
  }
  throw new Error('no pair of 256 gives a forgery');
}

/** A signed file whose one signature is a forgery under `key`. */
function forgedFile(kind: SignedKind, body: Record<string, unknown>, key: Buffer): Buffer {
  const message = signedMessage(kind, Buffer.from(JSON.stringify(body)));
  const signature = { keyId: keyIdOf(key), sig: forge(key, message).toString('base64') };
  return encodeSignedFile({ ...envelopeOf(kind, body, []), signatures: [signature] }, body);
}

const trust = makeTrust();
const record = (key: Buffer) => ({
  ...keyRecord({ key: trust.releaseKey }),
  key: key.toString('base64'),
});
const answer = (result: { ok: true } | { ok: false; reason: string }): string =>
  result.ok ? 'taken' : result.reason;

describe(`a forgery under a key of small order, on Node ${NODE}, which ${CHECKED ? 'refuses' : 'does not refuse'} such a key`, () => {
  it('the list holds 14 encodings, none twice, each of 32 bytes', () => {
    expect(new Set(SMALL_ORDER.map(([, hex]) => hex)).size).toBe(14);
    for (const [, hex] of SMALL_ORDER) expect(hex).toMatch(/^[0-9a-f]{64}$/);
  });

  it.each(SMALL_ORDER)(
    CHECKED
      ? '%s (%s): a release nobody signed is refused, to install and to start'
      : "%s (%s): a release nobody signed is taken, as this Node has no check; the image's has",
    (_, hex) => {
      const key = Buffer.from(hex, 'hex');
      const body = keySetBody({ version: 1, keys: [record(key)] });
      const keySet = verifyKeySet(signKeySet(body, trust.rootKeys.slice(0, 2)), trust.roots, null);
      // The set itself counts on every Node: the reader takes any 32 bytes for a key.
      if (!keySet.ok) throw new Error(`the key set is refused: ${keySet.reason}`);
      const file = forgedFile(RELEASE_KIND, releaseManifest(), key);
      for (const purpose of ['install', 'start'] as const) {
        const context = {
          ...trust.context(purpose),
          keySet: keySet.keySet,
          nodeVersion: '24.23.0',
        };
        expect(answer(verifyRelease(file, context))).toBe(CHECKED ? 'signature' : 'taken');
      }
    },
  );

  it.each(SMALL_ORDER)(
    CHECKED
      ? '%s (%s): a key set nobody signed is refused, with such a root'
      : "%s (%s): a key set nobody signed is taken, as this Node has no check; the image's has",
    (_, hex) => {
      const key = Buffer.from(hex, 'hex');
      const roots = readRoots(
        Buffer.from(
          JSON.stringify({
            format: 'tinnox-player-roots',
            formatVersion: 1,
            threshold: 1,
            roots: [{ key: key.toString('base64'), algorithm: 'ed25519', development: false }],
          }),
        ),
      );
      if (!roots.ok) throw new Error('the roots are refused');
      const body = keySetBody({ version: 1, keys: [{ key: trust.releaseKey }] });
      const file = forgedFile(KEYSET_KIND, body, key);
      // `threshold` is the one reason a key set has for too few good signatures.
      expect(answer(verifyKeySet(file, roots.roots, null))).toBe(CHECKED ? 'threshold' : 'taken');
    },
  );

  it('a forgery made the same way under an ordinary key is refused on every Node', () => {
    const key = trust.releaseKey.raw;
    const message = Buffer.from('a message');
    const publicKey = ed25519PublicKey(key);
    if (publicKey === null) throw new Error('the key does not read');
    expect(verifyEd25519(publicKey, message, forge(key, message))).toBe(false);
  });

  it("the image's Node, as node.pin names it, is one that refuses such a key", async () => {
    // Otherwise a pin moved to a Node without the check would only turn the tests above into the
    // ones that say so.
    const pin = await readFile(
      new URL(
        '../../../../infra/player-image/recipe/layer/tinnox-supervisor.d/node.pin',
        import.meta.url,
      ),
      'utf8',
    );
    const version = /^version=(\d+\.\d+\.\d+)$/m.exec(pin)?.[1];
    expect(version).toBeDefined();
    expect(refusesSmallOrder(version ?? '')).toBe(true);
  });
});
