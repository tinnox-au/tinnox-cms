// What the release tool's commands share: the error they report, strict JSON, Ed25519 signing
// keys and the two-line signed file (docs/linux-player-update-design.md, section 3.2). The tool is
// the format's only writer, so it writes exactly what the device's readers
// (apps/player-supervisor/src/update/release.ts and keyset.ts) accept, and checks each file with
// them before it writes it.
import { createHash, createPublicKey, sign, verify, type KeyObject } from 'node:crypto';
import { open, rename, rm, type FileHandle } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import {
  ENVELOPE_MAX_BYTES,
  keyIdOf,
  MAX_SIGNATURES,
  signedMessage,
  type SignedKind,
} from '@tinnox/player-supervisor/update/release';

/** A refusal the tool reports as one line, with no stack: what is wrong and what to do. */
export class ToolError extends Error {
  override readonly name = 'ToolError';
}

export const sha256Hex = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex');

/**
 * The first key that appears twice in one object of a JSON text, or null when none does. The
 * device's `JSON.parse` keeps the last of two and cannot notice (section 3.2), so the tool refuses
 * them. Throws a SyntaxError when the text is not JSON.
 */
export function duplicateKey(text: string): string | null {
  JSON.parse(text);
  // The text is valid JSON, so a scan that knows strings and nesting is enough: a string is a key
  // when it comes right after `{` or after a `,` inside an object.
  const objects: (Set<string> | null)[] = [];
  let expectKey = false;
  for (let at = 0; at < text.length; at += 1) {
    const char = text.charAt(at);
    if (char === '"') {
      let end = at + 1;
      while (text.charAt(end) !== '"') end += text.charAt(end) === '\\' ? 2 : 1;
      const keys = objects.at(-1);
      if (expectKey && keys) {
        const key: unknown = JSON.parse(text.slice(at, end + 1));
        if (typeof key === 'string') {
          if (keys.has(key)) return key;
          keys.add(key);
        }
        expectKey = false;
      }
      at = end;
    } else if (char === '{') {
      objects.push(new Set());
      expectKey = true;
    } else if (char === '[') {
      objects.push(null);
      expectKey = false;
    } else if (char === '}' || char === ']') {
      objects.pop();
      expectKey = false;
    } else if (char === ',') {
      expectKey = objects.at(-1) instanceof Set;
    }
  }
  return null;
}

/** Parses JSON text, refusing a text that is not JSON or holds a key twice in one object. */
export function parseStrictJson(text: string, what: string): unknown {
  let duplicate: string | null;
  try {
    duplicate = duplicateKey(text);
  } catch {
    throw new ToolError(`${what} is not JSON`);
  }
  if (duplicate !== null) {
    throw new ToolError(`${what} holds the key "${duplicate}" twice in one object`);
  }
  return JSON.parse(text);
}

/**
 * An Ed25519 key that signs a release: a key file's private key (SigningKey) or a key that never
 * leaves AWS KMS (kms.ts). Its public half is known before it signs, as the envelope and the key
 * records name it.
 */
export interface Signer {
  readonly publicKey: KeyObject;
  /** The raw 32-byte public key. */
  readonly raw: Buffer;
  /** `raw` in base64, as roots.json and a key record hold it. */
  readonly base64: string;
  readonly keyId: string;
  /** The plain Ed25519 signature of `message`: 64 bytes. */
  readonly sign: (message: Buffer) => Promise<Buffer>;
  /**
   * The longest message this key can sign, when it is bounded (a root on a YubiKey, yubikey.ts).
   * signFile refuses a longer one before any key signs.
   */
  readonly maxMessageBytes?: number;
}

/** An Ed25519 private key held in this process, with its public half. */
export interface SigningKey extends Signer {
  readonly privateKey: KeyObject;
}

/** The signing key of an Ed25519 private key; refuses any other kind of key. */
export function signingKeyOf(privateKey: KeyObject, what: string): SigningKey {
  if (privateKey.type !== 'private' || privateKey.asymmetricKeyType !== 'ed25519') {
    throw new ToolError(`${what} is not an Ed25519 private key`);
  }
  const publicKey = createPublicKey(privateKey);
  const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x ?? '', 'base64url');
  if (raw.length !== 32) throw new ToolError(`${what}: its public key is not 32 bytes`);
  return {
    privateKey,
    publicKey,
    raw,
    base64: raw.toString('base64'),
    keyId: keyIdOf(raw),
    sign: (message) => Promise.resolve(sign(null, message, privateKey)),
  };
}

const LF = Buffer.from('\n', 'ascii');

/** Refuses a line 2 the format does not allow, and a list of keys it cannot hold. */
function checkSignable(kind: SignedKind, body: Buffer, keyIds: readonly string[]): void {
  if (body.length === 0 || body.length > kind.maxBodyBytes) {
    throw new ToolError(
      `line 2 is ${body.length} bytes; the format allows 1 to ${kind.maxBodyBytes}`,
    );
  }
  if (body.includes(LF) || body.includes(0x0d)) {
    throw new ToolError('line 2 holds a line end; it must be one line');
  }
  if (keyIds.length > MAX_SIGNATURES) {
    throw new ToolError(
      `${keyIds.length} keys given; a signed file holds at most ${MAX_SIGNATURES}`,
    );
  }
  if (new Set(keyIds).size !== keyIds.length) throw new ToolError('the same key is given twice');
}

interface EnvelopeSignature {
  readonly keyId: string;
  readonly sig: Buffer;
}

function assemble(
  kind: SignedKind,
  body: Buffer,
  signatures: readonly EnvelopeSignature[],
): Buffer {
  const envelope = JSON.stringify({
    format: kind.envelopeFormat,
    version: 1,
    bytes: body.length,
    signatures: signatures.map(({ keyId, sig }) => ({ keyId, sig: sig.toString('base64') })),
  });
  if (envelope.length > ENVELOPE_MAX_BYTES) {
    throw new ToolError(`the envelope is ${envelope.length} bytes; at most ${ENVELOPE_MAX_BYTES}`);
  }
  return Buffer.concat([Buffer.from(envelope, 'ascii'), LF, body, LF]);
}

/**
 * The two lines of a signed file: the envelope, then `body`, each ended by one line feed. Each
 * key signs the kind's prefix and the body. No keys gives the factory form, an envelope with no
 * signatures. For keys held in this process: key sets and the factory form.
 */
export function encodeSignedFile(
  kind: SignedKind,
  body: Buffer,
  keys: readonly SigningKey[],
): Buffer {
  checkSignable(
    kind,
    body,
    keys.map((key) => key.keyId),
  );
  const message = signedMessage(kind, body);
  return assemble(
    kind,
    body,
    keys.map((key) => ({ keyId: key.keyId, sig: sign(null, message, key.privateKey) })),
  );
}

/**
 * encodeSignedFile for any signer, a key in AWS KMS included. Each signature is checked with the
 * signer's public key before it is put in the envelope, so a key service that answers with
 * anything but that key's plain Ed25519 signature of these bytes is refused here.
 */
export async function signFile(
  kind: SignedKind,
  body: Buffer,
  signers: readonly Signer[],
): Promise<Buffer> {
  checkSignable(
    kind,
    body,
    signers.map((signer) => signer.keyId),
  );
  const message = signedMessage(kind, body);
  // Before any key signs: a root on a YubiKey costs a PIN and a touch.
  for (const signer of signers) {
    if (signer.maxMessageBytes !== undefined && message.length > signer.maxMessageBytes) {
      throw new ToolError(
        `the signed message is ${message.length} bytes; key ${signer.keyId} signs at most ${signer.maxMessageBytes}, so line 2 must be shorter`,
      );
    }
  }
  const signatures: EnvelopeSignature[] = [];
  for (const signer of signers) {
    const sig = await signer.sign(message);
    if (sig.length !== 64 || !verify(null, message, signer.publicKey, sig)) {
      throw new ToolError(`the signature of key ${signer.keyId} does not verify with its key`);
    }
    signatures.push({ keyId: signer.keyId, sig });
  }
  return assemble(kind, body, signatures);
}

/** Line 2 of a signed file the tool wrote, as one line of JSON text. */
export const bodyOf = (value: unknown): Buffer => Buffer.from(JSON.stringify(value), 'utf8');

/**
 * Writes a new file: refused when anything is at `path` already, a link included. Synced before
 * it returns.
 */
export async function writeNewFile(path: string, bytes: Uint8Array, mode = 0o644): Promise<void> {
  let handle: FileHandle;
  try {
    handle = await open(path, 'wx', mode);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
      throw new ToolError(`${path} exists; give a path that does not`);
    }
    throw error;
  }
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** Replaces a file whole: a synced temporary file beside it, then a rename. */
export async function replaceFile(path: string, bytes: Uint8Array): Promise<void> {
  const temporary = join(dirname(path), `.${basename(path)}.${process.pid}.tmp`);
  try {
    await writeNewFile(temporary, bytes);
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}
