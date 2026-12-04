// What the release tool's commands share: the error they report, strict JSON, Ed25519 signing
// keys and the two-line signed file (docs/linux-player-update-design.md, section 3.2). The tool is
// the format's only writer, so it writes exactly what the device's readers
// (apps/player-supervisor/src/update/release.ts and keyset.ts) accept, and checks each file with
// them before it writes it.
import { createHash, createPublicKey, sign, type KeyObject } from 'node:crypto';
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

/** An Ed25519 private key with its public half, as the envelope and the key records name it. */
export interface SigningKey {
  readonly privateKey: KeyObject;
  readonly publicKey: KeyObject;
  /** The raw 32-byte public key. */
  readonly raw: Buffer;
  /** `raw` in base64, as roots.json and a key record hold it. */
  readonly base64: string;
  readonly keyId: string;
}

/** The signing key of an Ed25519 private key; refuses any other kind of key. */
export function signingKeyOf(privateKey: KeyObject, what: string): SigningKey {
  if (privateKey.type !== 'private' || privateKey.asymmetricKeyType !== 'ed25519') {
    throw new ToolError(`${what} is not an Ed25519 private key`);
  }
  const publicKey = createPublicKey(privateKey);
  const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x ?? '', 'base64url');
  if (raw.length !== 32) throw new ToolError(`${what}: its public key is not 32 bytes`);
  return { privateKey, publicKey, raw, base64: raw.toString('base64'), keyId: keyIdOf(raw) };
}

const LF = Buffer.from('\n', 'ascii');

/**
 * The two lines of a signed file: the envelope, then `body`, each ended by one line feed. Each
 * key signs the kind's prefix and the body. No keys gives the factory form, an envelope with no
 * signatures.
 */
export function encodeSignedFile(
  kind: SignedKind,
  body: Buffer,
  keys: readonly SigningKey[],
): Buffer {
  if (body.length === 0 || body.length > kind.maxBodyBytes) {
    throw new ToolError(
      `line 2 is ${body.length} bytes; the format allows 1 to ${kind.maxBodyBytes}`,
    );
  }
  if (body.includes(LF) || body.includes(0x0d)) {
    throw new ToolError('line 2 holds a line end; it must be one line');
  }
  if (keys.length > MAX_SIGNATURES) {
    throw new ToolError(`${keys.length} keys given; a signed file holds at most ${MAX_SIGNATURES}`);
  }
  const keyIds = new Set(keys.map((key) => key.keyId));
  if (keyIds.size !== keys.length) throw new ToolError('the same key is given twice');
  const message = signedMessage(kind, body);
  const envelope = JSON.stringify({
    format: kind.envelopeFormat,
    version: 1,
    bytes: body.length,
    signatures: keys.map((key) => ({
      keyId: key.keyId,
      sig: sign(null, message, key.privateKey).toString('base64'),
    })),
  });
  if (envelope.length > ENVELOPE_MAX_BYTES) {
    throw new ToolError(`the envelope is ${envelope.length} bytes; at most ${ENVELOPE_MAX_BYTES}`);
  }
  return Buffer.concat([Buffer.from(envelope, 'ascii'), LF, body, LF]);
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
