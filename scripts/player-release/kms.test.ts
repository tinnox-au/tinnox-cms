// The release key in AWS KMS (kms.ts), against a stand-in for the AWS CLI that answers as KMS
// does for an ECC_NIST_EDWARDS25519 key. What only the real service can show (that Sydney holds
// such a key, that its signature is plain Ed25519, that the role may use it) is checked by the
// owner's first signing run: docs/linux-player-update-design.md section 16.
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readRoots, verifyKeySet } from '@tinnox/player-supervisor/update/keyset';
import { RELEASE_KIND, verifyRelease } from '@tinnox/player-supervisor/update/release';
import { checkReleaseTree } from '@tinnox/player-supervisor/update/tree-check';
import { IMAGE_PRODUCT } from './build.ts';
import { run } from './cli.ts';
import { signFile, signingKeyOf } from './common.ts';
import {
  awsErrorCode,
  KMS_MESSAGE_MAX_BYTES,
  kmsSigner,
  kmsSigners,
  runAws,
  type AwsRunner,
} from './kms.ts';
import {
  builtTree,
  IMAGE_NODE_VERSION,
  newKey,
  ORIGIN,
  temporaryDir,
  trustFor,
  type TestTrust,
} from './release-tool.test-support.ts';
import { signRelease } from './sign.ts';
import { rootsFile } from './trust.ts';

const ACCOUNT = '123456789012';
const KEY_ARN = `arn:aws:kms:ap-southeast-2:${ACCOUNT}:key/1234abcd-12ab-34cd-56ef-1234567890ab`;
const ALIAS_ARN = `arn:aws:kms:ap-southeast-2:${ACCOUNT}:alias/tinnox-player-release-production`;

interface FakeKms {
  readonly aws: AwsRunner;
  readonly calls: string[][];
  readonly privateKey: KeyObject;
}

/** What KMS answers for one Ed25519 signing key; `about` and `signed` change its answers. */
function fakeKms(
  options: {
    about?: Record<string, unknown>;
    signed?: Record<string, unknown>;
    signWith?: KeyObject;
    publicKey?: KeyObject;
  } = {},
): FakeKms {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const calls: string[][] = [];
  const option = (args: readonly string[], name: string): string => {
    const at = args.indexOf(name);
    if (at === -1) throw new Error(`no ${name}`);
    return args[at + 1] ?? '';
  };
  const aws: AwsRunner = (args) => {
    calls.push([...args]);
    if (args[0] === 'kms' && args[1] === 'get-public-key') {
      return Promise.resolve(
        JSON.stringify({
          KeyId: KEY_ARN,
          PublicKey: (options.publicKey ?? publicKey)
            .export({ format: 'der', type: 'spki' })
            .toString('base64'),
          CustomerMasterKeySpec: 'ECC_NIST_EDWARDS25519',
          KeySpec: 'ECC_NIST_EDWARDS25519',
          KeyUsage: 'SIGN_VERIFY',
          SigningAlgorithms: ['ED25519_SHA_512', 'ED25519_PH_SHA_512'],
          ...options.about,
        }),
      );
    }
    if (args[0] === 'kms' && args[1] === 'sign') {
      const message = Buffer.from(option(args, '--message'), 'base64');
      return Promise.resolve(
        JSON.stringify({
          KeyId: KEY_ARN,
          Signature: sign(null, message, options.signWith ?? privateKey).toString('base64'),
          SigningAlgorithm: 'ED25519_SHA_512',
          ...options.signed,
        }),
      );
    }
    return Promise.reject(new Error(`unexpected aws ${args.join(' ')}`));
  };
  return { aws, calls, privateKey };
}

function installs(bytes: Buffer, trust: TestTrust) {
  const roots = readRoots(trust.roots);
  if (!roots.ok) throw new Error('roots');
  const keySet = verifyKeySet(trust.keySet, roots.roots, null);
  if (!keySet.ok) throw new Error(keySet.reason);
  return verifyRelease(bytes, {
    keySet: keySet.keySet,
    purpose: 'install',
    product: IMAGE_PRODUCT,
    environment: ORIGIN,
    nodeVersion: IMAGE_NODE_VERSION,
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('[B19.10] a release key in AWS KMS', () => {
  it('signs exactly what a key file of the same key signs, and a device installs it', async () => {
    const kms = fakeKms();
    const signer = await kmsSigner(ALIAS_ARN, kms.aws);
    const trust = trustFor([signer]);

    const throughKms = await builtTree();
    const signed = await signRelease({ dir: throughKms.dir, keys: [signer], trust });
    expect(signed.keyIds).toEqual([signer.keyId]);
    const bytes = await readFile(join(throughKms.dir, 'release.json'));

    // Ed25519 is deterministic: the same key over the same bytes gives the same signature, so
    // the file is byte for byte what the key-file path writes.
    const asFile = await builtTree();
    await signRelease({
      dir: asFile.dir,
      keys: [signingKeyOf(kms.privateKey, 'the same key')],
      trust,
    });
    expect(bytes.equals(await readFile(join(asFile.dir, 'release.json')))).toBe(true);

    const verified = installs(bytes, trust);
    if (!verified.ok) throw new Error(verified.reason);
    expect(verified.keyId).toBe(signer.keyId);
    const roots = readRoots(trust.roots);
    if (!roots.ok) throw new Error('roots');
    const keySet = verifyKeySet(trust.keySet, roots.roots, null);
    if (!keySet.ok) throw new Error(keySet.reason);
    const tree = await checkReleaseTree(throughKms.dir, {
      keySet: keySet.keySet,
      purpose: 'install',
      product: IMAGE_PRODUCT,
      environment: ORIGIN,
      nodeVersion: IMAGE_NODE_VERSION,
      checkName: false,
    });
    expect(tree.ok).toBe(true);
  });

  it('asks KMS for plain Ed25519 over the raw message, in Sydney, by the key the alias names', async () => {
    const kms = fakeKms();
    const signer = await kmsSigner(ALIAS_ARN, kms.aws);
    const message = Buffer.from('tinnox-player-release-v1\n{"a":1}');
    await signer.sign(message);
    expect(kms.calls).toEqual([
      [
        'kms',
        'get-public-key',
        '--region',
        'ap-southeast-2',
        '--key-id',
        ALIAS_ARN,
        '--output',
        'json',
      ],
      [
        'kms',
        'sign',
        '--region',
        'ap-southeast-2',
        '--key-id',
        KEY_ARN,
        '--message-type',
        'RAW',
        '--signing-algorithm',
        'ED25519_SHA_512',
        '--cli-binary-format',
        'base64',
        '--message',
        message.toString('base64'),
        '--output',
        'json',
      ],
    ]);
  });

  it('refuses a key named other than by a Sydney ARN, before asking KMS', async () => {
    const kms = fakeKms();
    for (const reference of [
      'alias/tinnox-player-release-production',
      '1234abcd-12ab-34cd-56ef-1234567890ab',
      KEY_ARN.replace('ap-southeast-2', 'us-east-1'),
      ALIAS_ARN.replace('ap-southeast-2', 'ap-southeast-4'),
      `${KEY_ARN} `,
      `--region=us-east-1`,
    ]) {
      await expect(kmsSigner(reference, kms.aws)).rejects.toThrow(/must be the ARN of a key/);
    }
    expect(kms.calls).toEqual([]);
  });

  it('refuses a key that is not an Ed25519 signing key for plain Ed25519', async () => {
    const p256 = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey;
    const cases: [Parameters<typeof fakeKms>[0], RegExp][] = [
      [{ about: { KeySpec: 'ECC_NIST_P256' } }, /is not an ECC_NIST_EDWARDS25519 key/],
      [{ about: { KeyUsage: 'ENCRYPT_DECRYPT' } }, /is not an ECC_NIST_EDWARDS25519 key/],
      [{ about: { SigningAlgorithms: ['ED25519_PH_SHA_512'] } }, /with ED25519_SHA_512/],
      [{ publicKey: p256 }, /is not an Ed25519 key/],
      [{ about: { PublicKey: 'not base64!' } }, /gives no public key/],
      [{ about: { KeyId: KEY_ARN.replace(ACCOUNT, '210987654321') } }, /in another account/],
      [{ about: { KeyId: KEY_ARN.replace('ap-southeast-2', 'us-east-1') } }, /names no key/],
    ];
    for (const [options, refusal] of cases) {
      await expect(kmsSigner(ALIAS_ARN, fakeKms(options).aws)).rejects.toThrow(refusal);
    }
  });

  it("refuses KMS's answer when it is not this key's signature of these bytes", async () => {
    const built = await builtTree();
    const other = generateKeyPairSync('ed25519').privateKey;
    const cases: [Parameters<typeof fakeKms>[0], RegExp][] = [
      [{ signWith: other }, /does not verify with its key/],
      [{ signed: { Signature: Buffer.alloc(63).toString('base64') } }, /no 64-byte signature/],
      [{ signed: { SigningAlgorithm: 'ED25519_PH_SHA_512' } }, /another key or algorithm/],
      [{ signed: { KeyId: KEY_ARN.replace('1234abcd', 'ffffffff') } }, /another key or algorithm/],
    ];
    const before = await readFile(join(built.dir, 'release.json'));
    for (const [options, refusal] of cases) {
      const signer = await kmsSigner(KEY_ARN, fakeKms(options).aws);
      await expect(signRelease({ dir: built.dir, keys: [signer] })).rejects.toThrow(refusal);
    }
    // Nothing was written: the factory form the builder left is still there.
    expect((await readFile(join(built.dir, 'release.json'))).equals(before)).toBe(true);
  });

  it('writes no signed file with a signature that does not verify with the key KMS named', async () => {
    const signer = await kmsSigner(
      KEY_ARN,
      fakeKms({ signWith: generateKeyPairSync('ed25519').privateKey }).aws,
    );
    await expect(signFile(RELEASE_KIND, Buffer.from('{"a":1}'), [signer])).rejects.toThrow(
      /does not verify with its key/,
    );
  });

  it('refuses a message longer than KMS signs, without asking it', async () => {
    const kms = fakeKms();
    const signer = await kmsSigner(KEY_ARN, kms.aws);
    await expect(signer.sign(Buffer.alloc(KMS_MESSAGE_MAX_BYTES + 1, 0x61))).rejects.toThrow(
      /KMS signs at most 4096/,
    );
    expect(kms.calls.map((call) => call[1])).toEqual(['get-public-key']);
    await signer.sign(Buffer.alloc(KMS_MESSAGE_MAX_BYTES, 0x61));
  });

  it('refuses the same key twice, also by its alias and its own ARN', async () => {
    const kms = fakeKms();
    await expect(kmsSigners([ALIAS_ARN, KEY_ARN], kms.aws)).rejects.toThrow(
      /same key is given twice/,
    );
  });

  it("prints only the AWS CLI's error code, never its message", async () => {
    expect(
      awsErrorCode(
        `\nAn error occurred (AccessDeniedException) when calling the Sign operation: User: arn:aws:sts::${ACCOUNT}:assumed-role/x is not authorized\n`,
      ),
    ).toBe('AccessDeniedException');
    expect(awsErrorCode('Unable to locate credentials.')).toBeNull();
    vi.stubEnv('PATH', await temporaryDir());
    await expect(runAws(['--version'])).rejects.toThrow(
      'the AWS CLI (aws, version 2) is not on the PATH',
    );
  });
});

describe('[B19.10] sign --kms-key', () => {
  async function cli(argv: string[], aws: AwsRunner, env: Record<string, string> = {}) {
    const lines: string[] = [];
    const code = await run(
      argv,
      env,
      (line) => lines.push(line),
      (line) => lines.push(line),
      aws,
    );
    return { code, text: lines.join('\n') };
  }

  async function trustFiles(trust: TestTrust): Promise<string[]> {
    const dir = await temporaryDir();
    await writeFile(join(dir, 'roots.json'), trust.roots);
    await writeFile(join(dir, 'keyset.json'), trust.keySet);
    return ['--roots', join(dir, 'roots.json'), '--keyset', join(dir, 'keyset.json')];
  }

  it('signs through KMS, from the option or from TINNOX_RELEASE_KMS_KEY', async () => {
    const kms = fakeKms();
    const signer = await kmsSigner(KEY_ARN, kms.aws);
    const trust = await trustFiles(trustFor([signer]));

    const byOption = await builtTree();
    const one = await cli(['sign', byOption.dir, ...trust, '--kms-key', ALIAS_ARN], kms.aws);
    expect(one.code, one.text).toBe(0);
    expect(one.text).toContain(`signed ${byOption.dir} with ${signer.keyId}`);

    const byEnv = await builtTree();
    const two = await cli(['sign', byEnv.dir, ...trust], kms.aws, {
      TINNOX_RELEASE_KMS_KEY: KEY_ARN,
    });
    expect(two.code, two.text).toBe(0);
  });

  it('refuses a key in KMS the key set does not name, and --unsigned with one', async () => {
    const kms = fakeKms();
    const trust = await trustFiles(trustFor([newKey()]));
    const built = await builtTree();
    const refused = await cli(['sign', built.dir, ...trust, '--kms-key', KEY_ARN], kms.aws);
    expect(refused).toEqual({
      code: 1,
      text: 'player-release: the key set does not admit this release (signature)',
    });
    expect(await cli(['sign', built.dir, '--unsigned', '--kms-key', KEY_ARN], kms.aws)).toEqual({
      code: 1,
      text: 'player-release: --unsigned takes no key',
    });
  });

  it('prints the public key and key id of a key in KMS for a key set, and signs nothing', async () => {
    const kms = fakeKms();
    const signer = await kmsSigner(KEY_ARN, kms.aws);
    kms.calls.length = 0;
    expect(await cli(['kms-key', '--kms-key', ALIAS_ARN], kms.aws)).toEqual({
      code: 0,
      text: `public key: ${signer.base64}\nkey id: ${signer.keyId}`,
    });
    expect(kms.calls.map((call) => call[1])).toEqual(['get-public-key']);
  });

  it('refuses a key that is a root, as for a key file', async () => {
    const kms = fakeKms();
    const signer = await kmsSigner(KEY_ARN, kms.aws);
    const release = newKey();
    const trust = trustFor([release]);
    // Roots naming the KMS key: build them with the signer as a root.
    const roots = rootsFile({ roots: [signer.base64, newKey().base64], threshold: 1 });
    const dir = await temporaryDir();
    await writeFile(join(dir, 'roots.json'), roots);
    await writeFile(join(dir, 'keyset.json'), trust.keySet);
    const built = await builtTree();
    const refused = await cli(
      [
        'sign',
        built.dir,
        '--roots',
        join(dir, 'roots.json'),
        '--keyset',
        join(dir, 'keyset.json'),
        '--kms-key',
        KEY_ARN,
      ],
      kms.aws,
    );
    expect(refused.text).toMatch(/is a root; a root signs key sets, never a release/);
  });
});
