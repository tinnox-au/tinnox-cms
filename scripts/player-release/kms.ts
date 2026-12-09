// A release key that never leaves AWS KMS (DEC-39 U1; docs/linux-player-update-design.md section 16). The
// key's spec is ECC_NIST_EDWARDS25519 and it signs with ED25519_SHA_512 over a RAW message, which
// is plain Ed25519 (RFC 8032): the signature the device's verifyRelease checks with
// `crypto.verify(null, ...)`, the same as a key file's. KMS's other Ed25519 algorithm,
// ED25519_PH_SHA_512 over a DIGEST, is Ed25519ph, a different signature the frozen launcher would
// refuse, so it is never asked for.
//
// KMS signs a RAW message of at most 4096 bytes. The signed message is the kind's prefix and line 2
// of release.json, so a release whose manifest is longer cannot be signed with a key in KMS: the
// builder refuses it (build.ts), and so does this signer.
//
// The tool calls the AWS CLI (version 2), not an SDK: nothing is added to the lockfile, and the
// credentials are whatever the CLI finds, in the signing workflow the role the job took through
// OpenID Connect. A failed call prints only its error code: the code says what to fix, and the
// CLI's message would also carry the caller's identity and the request into the run's log, which
// the code does not need. The key's ARN is not secret and appears in messages.
import { execFile } from 'node:child_process';
import { createPublicKey, type KeyObject } from 'node:crypto';
import { keyIdOf } from '@tinnox/player-supervisor/update/release';
import { ToolError, type Signer } from './common.ts';

/** The largest message KMS signs with MessageType RAW. */
export const KMS_MESSAGE_MAX_BYTES = 4096;

/** The only Region a release key may be in: the data stays in Australia (DEC-13, DEC-39). */
export const KMS_REGION = 'ap-southeast-2';

const KEY_SPEC = 'ECC_NIST_EDWARDS25519';
const SIGNING_ALGORITHM = 'ED25519_SHA_512';

/**
 * A key's ARN or an alias's ARN in Sydney. A bare key id or alias name is refused: the ARN names
 * the account and the Region, so the key the release is signed with is never the one some other
 * profile or Region happens to hold under that name.
 */
const KEY_REFERENCE =
  /^arn:aws:kms:ap-southeast-2:[0-9]{12}:(?:key\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|alias\/[A-Za-z0-9/_-]{1,250})$/;
/** A key's own ARN, as KMS answers with it. */
const KEY_ARN =
  /^arn:aws:kms:ap-southeast-2:[0-9]{12}:key\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Runs `aws` with these arguments and gives its standard output; refuses on a failure. */
export type AwsRunner = (args: readonly string[]) => Promise<string>;

/** The error code of the AWS CLI's message, such as AccessDeniedException, or null. */
export function awsErrorCode(stderr: string): string | null {
  const code = /An error occurred \(([A-Za-z0-9.]{1,80})\)/.exec(stderr)?.[1];
  return code ?? null;
}

/** The AWS CLI as it is on the PATH, with no pager and nothing printed but its answer. */
export const runAws: AwsRunner = (args) =>
  new Promise((resolve, reject) => {
    execFile(
      'aws',
      [...args],
      {
        env: { ...process.env, AWS_PAGER: '' },
        timeout: 60_000,
        maxBuffer: 1024 * 1024,
        encoding: 'utf8',
      },
      (error, stdout, stderr) => {
        if (error === null) {
          resolve(stdout);
          return;
        }
        const missing = 'code' in error && error.code === 'ENOENT';
        const code = awsErrorCode(stderr);
        reject(
          new ToolError(
            missing
              ? 'the AWS CLI (aws, version 2) is not on the PATH'
              : `the AWS CLI failed (${code ?? 'no error code; run it by hand to see why'})`,
          ),
        );
      },
    );
  });

function answerOf(stdout: string, call: string): Record<string, unknown> {
  let answer: unknown;
  try {
    answer = JSON.parse(stdout);
  } catch {
    throw new ToolError(`KMS ${call} did not answer with JSON`);
  }
  if (typeof answer !== 'object' || answer === null || Array.isArray(answer)) {
    throw new ToolError(`KMS ${call} did not answer with an object`);
  }
  return answer as Record<string, unknown>;
}

const text = (answer: Record<string, unknown>, field: string): string | null => {
  const value = answer[field];
  return typeof value === 'string' ? value : null;
};

/** Standard base64 of exactly `bytes` bytes, or null. */
function base64Of(value: string | null, bytes?: number): Buffer | null {
  if (value === null || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  const decoded = Buffer.from(value, 'base64');
  if (decoded.toString('base64') !== value) return null;
  if (bytes !== undefined && decoded.length !== bytes) return null;
  return decoded;
}

/** The raw 32 bytes of an Ed25519 public key given as DER SubjectPublicKeyInfo. */
function ed25519FromDer(der: Buffer, reference: string): { publicKey: KeyObject; raw: Buffer } {
  let publicKey: KeyObject;
  try {
    publicKey = createPublicKey({ key: der, format: 'der', type: 'spki' });
  } catch {
    throw new ToolError(`the public key KMS gives for ${reference} does not read`);
  }
  if (publicKey.asymmetricKeyType !== 'ed25519') {
    throw new ToolError(`the key ${reference} is not an Ed25519 key`);
  }
  const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x ?? '', 'base64url');
  if (raw.length !== 32)
    throw new ToolError(`the key ${reference}: its public key is not 32 bytes`);
  return { publicKey, raw };
}

/**
 * The signer of a release key in AWS KMS. Reads the key's public half first, and refuses a key
 * that is not an Ed25519 signing key in Sydney. Each signature is then one call of KMS Sign, and
 * signFile (common.ts) checks it with the public key read here before it is used.
 */
export async function kmsSigner(reference: string, aws: AwsRunner = runAws): Promise<Signer> {
  if (!KEY_REFERENCE.test(reference)) {
    throw new ToolError(
      `--kms-key must be the ARN of a key or an alias in ${KMS_REGION} (arn:aws:kms:${KMS_REGION}:<account>:key/<id> or …:alias/<name>)`,
    );
  }
  const about = answerOf(
    await aws([
      'kms',
      'get-public-key',
      '--region',
      KMS_REGION,
      '--key-id',
      reference,
      '--output',
      'json',
    ]),
    'GetPublicKey',
  );
  const keyArn = text(about, 'KeyId');
  if (keyArn === null || !KEY_ARN.test(keyArn)) {
    throw new ToolError(`KMS names no key in ${KMS_REGION} for ${reference}`);
  }
  // The account in the alias is the key's: an alias never names another account's key.
  if (reference.split(':')[4] !== keyArn.split(':')[4]) {
    throw new ToolError(`the key of ${reference} is in another account`);
  }
  const algorithms = about['SigningAlgorithms'];
  if (
    text(about, 'KeySpec') !== KEY_SPEC ||
    text(about, 'KeyUsage') !== 'SIGN_VERIFY' ||
    !Array.isArray(algorithms) ||
    !algorithms.includes(SIGNING_ALGORITHM)
  ) {
    throw new ToolError(
      `the key ${reference} is not an ${KEY_SPEC} key for SIGN_VERIFY with ${SIGNING_ALGORITHM}`,
    );
  }
  const der = base64Of(text(about, 'PublicKey'));
  if (der === null) throw new ToolError(`KMS gives no public key for ${reference}`);
  const { publicKey, raw } = ed25519FromDer(der, reference);

  const sign = async (message: Buffer): Promise<Buffer> => {
    if (message.length > KMS_MESSAGE_MAX_BYTES) {
      throw new ToolError(
        `the signed message is ${message.length} bytes; KMS signs at most ${KMS_MESSAGE_MAX_BYTES} as plain Ed25519, so the manifest must be shorter`,
      );
    }
    const signed = answerOf(
      await aws([
        'kms',
        'sign',
        '--region',
        KMS_REGION,
        '--key-id',
        keyArn,
        '--message-type',
        'RAW',
        '--signing-algorithm',
        SIGNING_ALGORITHM,
        '--cli-binary-format',
        'base64',
        '--message',
        message.toString('base64'),
        '--output',
        'json',
      ]),
      'Sign',
    );
    if (
      text(signed, 'KeyId') !== keyArn ||
      text(signed, 'SigningAlgorithm') !== SIGNING_ALGORITHM
    ) {
      throw new ToolError(`KMS signed with another key or algorithm than ${keyArn} asked for`);
    }
    const signature = base64Of(text(signed, 'Signature'), 64);
    if (signature === null) throw new ToolError('KMS gave no 64-byte signature');
    return signature;
  };

  return { publicKey, raw, base64: raw.toString('base64'), keyId: keyIdOf(raw), sign };
}

/** A signer for each reference; the same key twice is refused, also under two names. */
export async function kmsSigners(
  references: readonly string[],
  aws: AwsRunner = runAws,
): Promise<Signer[]> {
  const signers: Signer[] = [];
  for (const reference of references) signers.push(await kmsSigner(reference, aws));
  if (new Set(signers.map((signer) => signer.keyId)).size !== signers.length) {
    throw new ToolError('the same key is given twice');
  }
  return signers;
}
