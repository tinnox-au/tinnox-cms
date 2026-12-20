// A root key that never leaves a YubiKey (DEC-39 U2; board card CMS-64): an Ed25519 key made on
// the YubiKey in PIV slot 9c (SIGNATURE), firmware 5.7 or later, whose every use needs the PIN and
// a touch. The roots sign key sets only, a few times in the product's life, on the owner's Mac.
//
// The YubiKey signs pure Ed25519 over the whole message (RFC 8032): the signature the device's
// verifyKeySet checks with `crypto.verify(null, ...)`, the same as a key file's. The tool reaches it
// through yubikey-sign.py, run with the Python of YubiKey Manager (ykman), which holds Yubico's
// library: nothing is added to the lockfile, as the AWS CLI is for KMS (kms.ts). The helper asks
// for the PIN on the terminal itself, so the PIN never passes through this process.
//
// What the tool requires of the key, read from the YubiKey before it is asked to sign: an Ed25519
// key, made on the YubiKey (not imported, so no copy of it exists), with the PIN and a touch
// required at every use. Each signature is then checked with the key's public half by signFile
// (common.ts) before it is used, and the key must be one of the roots (trust.ts).
import { spawn } from 'node:child_process';
import { createPublicKey, type KeyObject } from 'node:crypto';
import { constants } from 'node:fs';
import { access, open, realpath, stat } from 'node:fs/promises';
import { delimiter, dirname, isAbsolute, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { keyIdOf } from '@tinnox/player-supervisor/update/release';
import { ToolError, type Signer } from './common.ts';

/**
 * The longest message a YubiKey 5 signs with an Ed25519 key in PIV. The YubiKey takes the whole
 * message in one GENERAL AUTHENTICATE command, and yubikit sends at most 3062 bytes to a YubiKey
 * of firmware 4.3 or later (_MaxApduSize.YK4_3): 7 bytes of header and extended length, then the
 * message in the tags 7C, 82 and 81, which take 10 bytes more. A key set's signed message is its
 * prefix (24 bytes) and line 2, so line 2 may be at most 3021 bytes, 12 or 13 key records; the
 * format allows 16 and 64 KiB. The limit is yubikit's, not the YubiKey's: on 18 December 2026 a
 * YubiKey 5C NFC, firmware 5.8.0, through ykman 5.9.2 signed a 3045-byte message that the device
 * reader accepted, and a longer one stopped in yubikit before it reached the key
 * (docs/linux-player-update-design.md section 18).
 */
export const YUBIKEY_MESSAGE_MAX_BYTES = 3062 - 7 - 10;

/** The helper, beside this file. */
export const YUBIKEY_HELPER = join(dirname(fileURLToPath(import.meta.url)), 'yubikey-sign.py');

/**
 * Runs the helper with these arguments and this standard input; gives its standard output.
 * `interpreter` names the Python that will run it, which sees the PIN: the tool prints it before
 * the first PIN is asked.
 */
export type YubikeyRunner = ((args: readonly string[], stdin: Buffer) => Promise<string>) & {
  readonly interpreter?: () => Promise<string>;
};

/** A PIN typed, a touch given: the helper waits for a person. */
const HELPER_TIMEOUT_MS = 5 * 60_000;
const OUTPUT_MAX_BYTES = 64 * 1024;
const ERROR_LINE_MAX = 300;

const SERIAL = /^[0-9]{1,10}$/;

/** The last line the helper wrote on standard error, printable and short. */
export function helperErrorLine(stderr: string): string {
  const line =
    stderr
      .split('\n')
      .map((part) => part.trim())
      .filter((part) => part !== '')
      .at(-1) ?? '';
  // eslint-disable-next-line no-control-regex -- control characters are what is taken out
  const printable = line.replace(/[\u0000-\u001f\u007f-\u009f]/g, '?');
  if (printable === '') return 'no reason given';
  return printable.length > ERROR_LINE_MAX ? `${printable.slice(0, ERROR_LINE_MAX)}…` : printable;
}

/**
 * The interpreter of YubiKey Manager: TINNOX_YKMAN_PYTHON when it is set, otherwise the one named
 * by the first line of the `ykman` program on the PATH (Homebrew's and pipx's are scripts whose
 * first line is the absolute path of their own Python). A directory of packages
 * (node_modules, which `npm run` puts first on the PATH) is skipped: the interpreter sees the PIN,
 * and a package's `ykman` is not the owner's.
 */
export async function ykmanPython(env: NodeJS.ProcessEnv): Promise<string> {
  const named = env['TINNOX_YKMAN_PYTHON'];
  if (named !== undefined && named !== '') {
    if (!isAbsolute(named)) throw new ToolError('TINNOX_YKMAN_PYTHON must be an absolute path');
    return named;
  }
  for (const directory of (env['PATH'] ?? '').split(delimiter)) {
    if (directory === '' || !isAbsolute(directory)) continue;
    if (directory.split(sep).includes('node_modules')) continue;
    const candidate = join(directory, 'ykman');
    let real: string;
    try {
      await access(candidate, constants.X_OK);
      real = await realpath(candidate);
      if (!(await stat(real)).isFile()) continue;
    } catch {
      continue;
    }
    const handle = await open(real, 'r');
    let first: string;
    try {
      const buffer = Buffer.alloc(256);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      first = buffer.subarray(0, bytesRead).toString('utf8').split('\n')[0] ?? '';
    } finally {
      await handle.close();
    }
    const interpreter = /^#!(\/\S+)$/.exec(first.trimEnd())?.[1];
    if (interpreter === undefined) {
      throw new ToolError(
        `${candidate} does not name its Python on its first line; set TINNOX_YKMAN_PYTHON to the Python of YubiKey Manager`,
      );
    }
    return interpreter;
  }
  throw new ToolError(
    'YubiKey Manager (ykman) is not on the PATH: install it (brew install ykman), or set TINNOX_YKMAN_PYTHON',
  );
}

/**
 * The helper, run with ykman's Python in isolated mode (-I: no working directory, PYTHONPATH or
 * user site) and an environment of its own, which holds nothing of the tool's.
 */
export function helperRunner(env: NodeJS.ProcessEnv = process.env): YubikeyRunner {
  const runner = async (args: readonly string[], stdin: Buffer): Promise<string> => {
    const python = await ykmanPython(env);
    return new Promise((resolve, reject) => {
      const child = spawn(python, ['-I', YUBIKEY_HELPER, ...args], {
        stdio: ['pipe', 'pipe', 'pipe'],
        timeout: HELPER_TIMEOUT_MS,
        env: { LANG: 'C.UTF-8' },
      });
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      let outBytes = 0;
      let errBytes = 0;
      child.stdout.on('data', (chunk: Buffer) => {
        outBytes += chunk.length;
        if (outBytes <= OUTPUT_MAX_BYTES) out.push(chunk);
      });
      child.stderr.on('data', (chunk: Buffer) => {
        errBytes += chunk.length;
        if (errBytes <= OUTPUT_MAX_BYTES) err.push(chunk);
      });
      child.on('error', (error) => {
        reject(
          new ToolError(
            'code' in error && error.code === 'ENOENT'
              ? `the Python of YubiKey Manager (${python}) does not run`
              : `the YubiKey helper did not start (${error.message})`,
          ),
        );
      });
      child.on('close', (code, signal) => {
        if (code === 0 && outBytes <= OUTPUT_MAX_BYTES) {
          resolve(Buffer.concat(out).toString('utf8'));
          return;
        }
        // The helper leaves through its finally on SIGTERM, so the time limit ends in its exit.
        const why = child.killed
          ? `no answer within ${HELPER_TIMEOUT_MS / 60_000} minutes (the PIN or the touch was not given); run again`
          : signal !== null
            ? `stopped by ${signal}`
            : outBytes > OUTPUT_MAX_BYTES
              ? 'answered with too much'
              : helperErrorLine(Buffer.concat(err).toString('utf8'));
        reject(new ToolError(`YubiKey: ${why}`));
      });
      child.stdin.on('error', () => {
        // A helper that refused before reading its input closes the pipe; its exit says why.
      });
      child.stdin.end(stdin);
    });
  };
  return Object.assign(runner, { interpreter: () => ykmanPython(env) });
}

function answerOf(stdout: string, what: string): Record<string, unknown> {
  let answer: unknown;
  try {
    answer = JSON.parse(stdout);
  } catch {
    throw new ToolError(`the YubiKey helper's answer to ${what} is not JSON`);
  }
  if (typeof answer !== 'object' || answer === null || Array.isArray(answer)) {
    throw new ToolError(`the YubiKey helper's answer to ${what} is not an object`);
  }
  return answer as Record<string, unknown>;
}

/** Standard base64 of exactly `bytes` bytes, or null. */
function base64Of(value: unknown, bytes: number): Buffer | null {
  if (typeof value !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  const decoded = Buffer.from(value, 'base64');
  if (decoded.toString('base64') !== value || decoded.length !== bytes) return null;
  return decoded;
}

/** What the tool reads from a YubiKey before it may sign: the key in slot 9c and how it is held. */
export interface YubikeyRoot {
  readonly serial: string;
  readonly publicKey: KeyObject;
  readonly raw: Buffer;
  readonly base64: string;
  readonly keyId: string;
}

/**
 * Reads the key in slot 9c of the YubiKey with this serial number, and refuses one that is not an
 * Ed25519 key made on the YubiKey with the PIN and a touch required at every use. Asks for no PIN.
 */
export async function readYubikeyRoot(
  serial: string,
  runner: YubikeyRunner = helperRunner(),
): Promise<YubikeyRoot> {
  if (!SERIAL.test(serial)) {
    throw new ToolError(`a YubiKey is named by its serial number, digits only: ${serial}`);
  }
  const about = answerOf(await runner(['public', serial], Buffer.alloc(0)), 'public');
  const name = `the key in slot 9c of YubiKey ${serial}`;
  if (about['keyType'] !== 'ED25519') throw new ToolError(`${name} is not an Ed25519 key`);
  if (about['generated'] !== true) {
    throw new ToolError(
      `${name} was imported, not made on the YubiKey, so a copy of it may exist; a root is made on its YubiKey`,
    );
  }
  if (about['pinPolicy'] !== 'ALWAYS' || about['touchPolicy'] !== 'ALWAYS') {
    throw new ToolError(
      `${name} does not need the PIN and a touch at every use (PIN ${String(about['pinPolicy'])}, touch ${String(about['touchPolicy'])})`,
    );
  }
  const raw = base64Of(about['publicKey'], 32);
  if (raw === null) throw new ToolError(`${name}: no 32-byte public key`);
  let publicKey: KeyObject;
  try {
    publicKey = createPublicKey({
      key: { kty: 'OKP', crv: 'Ed25519', x: raw.toString('base64url') },
      format: 'jwk',
    });
  } catch {
    throw new ToolError(`${name}: its public key does not read`);
  }
  return { serial, publicKey, raw, base64: raw.toString('base64'), keyId: keyIdOf(raw) };
}

/**
 * The signer of a root key on a YubiKey. Each signature asks for the PIN on the terminal and a
 * touch; signFile (common.ts) checks it with the public key read here before it is used.
 */
export async function yubikeySigner(
  serial: string,
  runner: YubikeyRunner = helperRunner(),
): Promise<Signer> {
  const root = await readYubikeyRoot(serial, runner);
  const sign = async (message: Buffer): Promise<Buffer> => {
    if (message.length > YUBIKEY_MESSAGE_MAX_BYTES) {
      throw new ToolError(
        `the signed message is ${message.length} bytes; a YubiKey signs at most ${YUBIKEY_MESSAGE_MAX_BYTES}`,
      );
    }
    const answer = answerOf(await runner(['sign', serial, root.base64], message), 'sign');
    const signature = base64Of(answer['signature'], 64);
    if (signature === null) throw new ToolError(`YubiKey ${serial} gave no 64-byte signature`);
    return signature;
  };
  return {
    publicKey: root.publicKey,
    raw: root.raw,
    base64: root.base64,
    keyId: root.keyId,
    sign,
    maxMessageBytes: YUBIKEY_MESSAGE_MAX_BYTES,
  };
}

/** A signer for each serial number; the same YubiKey or the same key twice is refused. */
export async function yubikeySigners(
  serials: readonly string[],
  runner: YubikeyRunner = helperRunner(),
): Promise<Signer[]> {
  if (new Set(serials).size !== serials.length) {
    throw new ToolError('the same YubiKey is given twice');
  }
  const signers: Signer[] = [];
  for (const serial of serials) signers.push(await yubikeySigner(serial, runner));
  if (new Set(signers.map((signer) => signer.keyId)).size !== signers.length) {
    throw new ToolError('the same key is given twice');
  }
  return signers;
}
