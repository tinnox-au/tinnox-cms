// The commands of the release tool (docs/linux-player-update-design.md, sections 2 and 3).
// main.ts runs them; tests call run() with their own arguments and environment.
import { constants } from 'node:fs';
import { access, lstat, readFile, stat } from 'node:fs/promises';
import { delimiter, dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { RELEASE_FILE } from '@tinnox/player-supervisor/update/release';
import { buildRelease, IMAGE_PRODUCT } from './build.ts';
import { ToolError, writeNewFile } from './common.ts';
import { ALLOW_RESERVED_OPTION } from './features.ts';
import { buildFetcher, buildImageCheck, buildLauncher } from './image.ts';
import { generateKeyFile, readKeyFiles } from './keys.ts';
import { kmsSigner, kmsSigners, runAws, type AwsRunner } from './kms.ts';
import { publishKeySet, publishRelease } from './publish.ts';
import { readReleaseBody, signRelease } from './sign.ts';
import { IMAGE_NODE } from './tree.ts';
import {
  FIRST_PUBLISHED_OPTION,
  publicKeyId,
  rootsFile,
  signKeySet,
  STRAND_DEVICES_OPTION,
} from './trust.ts';
import { helperRunner, readYubikeyRoot, yubikeySigners, type YubikeyRunner } from './yubikey.ts';

export const USAGE = `npm run player-release -- <command> [options]

  build --origin <https://api-origin> --file-host <base URL> --sequence <n> --min-sequence <n>
        --version <v> --out <new dir> [--node <version>] [--issued-at <time>]
        [--image-feature <name>]... [--allow-reserved-feature]
      Builds the device bundle and the supervisor (infra/player-image/build-device-app.sh) into a
      release tree with an unsigned release.json, and writes <new dir>.BUILD-INFO beside it.
      --file-host is where the release's supervisor downloads releases and key sets (https; a
      path allowed; http or a loopback host only with a loopback --origin): it goes into
      supervisor/release-config.json, signed.
      --min-sequence withdraws every release below it once this one is confirmed: give the
      sequence of the oldest release devices may still go back to. --node defaults to ${IMAGE_NODE},
      and may not be below it.
      --image-feature names an image feature the release needs (scripts/player-release/features.ts
      lists the known names); none by default. A device whose image lacks one skips the release,
      and only a device already on a release that holds the skip can: follow the order of
      docs/linux-player-update-design.md 17.9 before the first release that names one. A reserved
      name, one no image has yet, is refused: every device would skip the release.
      --allow-reserved-feature builds it all the same, for a test of the skip only.

  sign <tree> --roots <roots.json> --keyset <key set> [--key-file <pem>]... [--kms-key <ARN>]...
  sign <tree> --unsigned
      Signs the tree's manifest with each Ed25519 key: PKCS#8 PEM files (also
      TINNOX_RELEASE_KEY_FILE, paths separated by '${delimiter}'), and keys in AWS KMS in
      ap-southeast-2 named by the ARN of the key or its alias (also TINNOX_RELEASE_KMS_KEY), signed
      through the AWS CLI with the credentials it finds. The release must verify under the key set
      devices will hold, and no key may be a root. --unsigned writes the factory form. A manifest
      whose image features are not what build writes (a name that is not known, a list not
      sorted) is refused before any key is asked.

  keyset --spec <spec.json> --roots <roots.json> [--root-key-file <pem>]...
         [--root-yubikey <serial>]... --out <new file> [--held <key set>]
         [--first-published <release.json>]... [--strand-devices]
      Signs a key set (spec format: scripts/player-release/trust.ts). Root key files also from
      TINNOX_ROOT_KEY_FILE. --root-yubikey names a YubiKey by its serial number: its root key in
      PIV slot 9c must be Ed25519, made on the YubiKey, with the PIN and a touch at every use; the
      PIN is asked on the terminal, once for each YubiKey, after every check that needs no
      signature has passed (YubiKey Manager, ykman, must be installed). --held, the set devices
      hold now, is required for every version above 1: the new set must follow it (no revocation
      dropped, minSequence not lowered) and be its version plus 1, since a device steps through
      the published versions.
      A set that revokes a key the held set does not, or leaves out one it holds as active or
      retired, needs --first-published: the release.json of each release the screens report, as it
      was first published. Each must start, as a device judges it, under a key active or retired in
      both sets. The files given are judged, not the copies on devices: a release signed again
      passes, and a device that holds its first copy still refuses it. The order of a revocation is
      in infra/player-image/trust/README.md. --strand-devices signs such a set without them, for a
      leaked key, when screens that go dark until someone visits them are accepted; it is refused
      for any other set.

  roots --root <base64>... [--development-root <base64>]... --threshold <n> --out <new file>
      Writes roots.json from public keys.

  yubikey-key --yubikey <serial>
      Prints the public key and key id of the root key on a YubiKey, for roots; refuses a key
      that is not Ed25519, made on the YubiKey, with the PIN and a touch at every use. Asks for no
      PIN and signs nothing.

  keygen --out <new file>
      Makes an Ed25519 key pair, writes the private key (mode 0600) outside every git working
      tree, and prints the public key and its key id.

  kms-key --kms-key <ARN>
      Prints the public key and key id of a release key in AWS KMS, for a key set's spec. Reads
      it with the AWS CLI; signs nothing.

  publish --base <dir> [--tree <signed tree>]... [--keyset <key set>]... [--product <name>]
      Copies signed releases and key sets into the file host's layout under <base>.

  launcher --out <new file>
      Bundles the launcher into one file for the device image's Node; it may load Node ${IMAGE_NODE}'s
      built-ins and nothing else (infra/player-image/README.md section 19).

  fetcher --out <new file>
      Bundles the fetcher the same way; it may load six of Node's built-ins and nothing else.

  image-check --out <new file>
      Bundles the image build's check of its trust files and factory release, the same way.`;

type Env = Readonly<Record<string, string | undefined>>;

const fromEnv = (env: Env, name: string): string[] =>
  (env[name] ?? '').split(delimiter).filter((path) => path !== '');

function required(value: string | undefined, name: string): string {
  if (value === undefined || value === '') throw new ToolError(`--${name} is required`);
  return value;
}

/** A required option that is a whole number. */
function wholeNumber(value: string | undefined, name: string): number {
  const text = required(value, name);
  if (!/^\d{1,15}$/.test(text)) throw new ToolError(`--${name} must be a whole number`);
  return Number(text);
}

async function build(args: string[], out: (line: string) => void): Promise<void> {
  const { values } = parseArgs({
    args,
    options: {
      origin: { type: 'string' },
      'file-host': { type: 'string' },
      sequence: { type: 'string' },
      version: { type: 'string' },
      out: { type: 'string' },
      'min-sequence': { type: 'string' },
      node: { type: 'string' },
      'issued-at': { type: 'string' },
      'image-feature': { type: 'string', multiple: true },
      [ALLOW_RESERVED_OPTION]: { type: 'boolean' },
    },
  });
  const sequence = wholeNumber(values.sequence, 'sequence');
  const built = await buildRelease({
    environment: required(values.origin, 'origin'),
    fileBase: required(values['file-host'], 'file-host'),
    sequence,
    version: required(values.version, 'version'),
    outDir: required(values.out, 'out'),
    minSequence: wholeNumber(values['min-sequence'], 'min-sequence'),
    node: values.node,
    issuedAt: values['issued-at'],
    imageFeatures: values['image-feature'] ?? [],
    allowReservedFeatures: values[ALLOW_RESERVED_OPTION] === true,
  });
  out(`built ${built.dir}; file host ${built.fileBase}`);
  out(`files: ${built.files}, bytes: ${built.totalBytes}, manifest: ${built.manifestHash}`);
  out(
    `image features needed: ${built.imageFeatures.length === 0 ? 'none' : built.imageFeatures.join(', ')}`,
  );
}

async function sign(
  args: string[],
  env: Env,
  out: (line: string) => void,
  aws: AwsRunner,
): Promise<void> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      'key-file': { type: 'string', multiple: true },
      'kms-key': { type: 'string', multiple: true },
      unsigned: { type: 'boolean' },
      roots: { type: 'string' },
      keyset: { type: 'string' },
    },
  });
  const [dir, ...rest] = positionals;
  if (dir === undefined || rest.length > 0) throw new ToolError('sign takes one release tree');
  const paths = [...(values['key-file'] ?? []), ...fromEnv(env, 'TINNOX_RELEASE_KEY_FILE')];
  // An ARN holds ':', the path delimiter, so the variable names one key.
  const kmsKeys = [
    ...(values['kms-key'] ?? []),
    ...(env['TINNOX_RELEASE_KMS_KEY'] ? [env['TINNOX_RELEASE_KMS_KEY']] : []),
  ];
  const given = paths.length + kmsKeys.length;
  if (values.unsigned === true && given > 0) {
    throw new ToolError('--unsigned takes no key');
  }
  if (values.unsigned !== true && given === 0) {
    throw new ToolError(
      'no key: give --key-file or --kms-key, set TINNOX_RELEASE_KEY_FILE or TINNOX_RELEASE_KMS_KEY, or say --unsigned',
    );
  }
  let trust: { roots: Buffer; keySet: Buffer } | undefined;
  if (values.unsigned === true) {
    if (values.roots !== undefined || values.keyset !== undefined) {
      throw new ToolError('--unsigned takes no --roots or --keyset');
    }
  } else {
    // A signature is checked against the key set devices will hold, never only against itself.
    trust = {
      roots: await readFile(required(values.roots, 'roots')),
      keySet: await readFile(required(values.keyset, 'keyset')),
    };
  }
  // The manifest is judged before any key is read or asked, a key in AWS KMS included: its
  // format, and the image features it needs (section 17.8). signRelease reads it again.
  readReleaseBody(await readFile(join(dir, RELEASE_FILE)));
  const keys = [...(await readKeyFiles(paths)), ...(await kmsSigners(kmsKeys, aws))];
  if (new Set(keys.map((key) => key.keyId)).size !== keys.length) {
    throw new ToolError('the same key is given twice');
  }
  const signed = await signRelease({ dir, keys, trust });
  out(
    signed.keyIds.length === 0
      ? `wrote the unsigned release.json of ${dir}`
      : `signed ${dir} with ${signed.keyIds.join(', ')}`,
  );
  out(`manifest: ${signed.manifestHash}; installs as ${signed.directoryName}`);
  if (signed.imageFeatures.length > 0) {
    out(
      `image features needed: ${signed.imageFeatures.join(', ')}; a device whose image lacks one skips this release`,
    );
  }
}

/**
 * Refuses a path a new file cannot be created at: one that exists, a link included even when it
 * leads nowhere, or one whose directory is missing or not writable.
 */
async function refuseUnwritable(target: string): Promise<void> {
  if (
    await lstat(target).then(
      () => true,
      () => false,
    )
  ) {
    throw new ToolError(`${target} exists; give a path that does not`);
  }
  const dir = dirname(target);
  const writable = await stat(dir).then(
    (info) =>
      info.isDirectory() &&
      access(dir, constants.W_OK).then(
        () => true,
        () => false,
      ),
    () => false,
  );
  if (!writable) throw new ToolError(`${dir} is not a directory the key set can be written to`);
}

async function keyset(
  args: string[],
  env: Env,
  out: (line: string) => void,
  yubikey: YubikeyRunner,
): Promise<void> {
  const { values } = parseArgs({
    args,
    options: {
      spec: { type: 'string' },
      roots: { type: 'string' },
      'root-key-file': { type: 'string', multiple: true },
      'root-yubikey': { type: 'string', multiple: true },
      held: { type: 'string' },
      out: { type: 'string' },
      [FIRST_PUBLISHED_OPTION]: { type: 'string', multiple: true },
      [STRAND_DEVICES_OPTION]: { type: 'boolean' },
    },
  });
  const strandDevices = values[STRAND_DEVICES_OPTION] === true;
  const releasePaths = values[FIRST_PUBLISHED_OPTION] ?? [];
  if (strandDevices && releasePaths.length > 0) {
    throw new ToolError(`--${STRAND_DEVICES_OPTION} takes no --${FIRST_PUBLISHED_OPTION}`);
  }
  const target = required(values.out, 'out');
  const paths = [...(values['root-key-file'] ?? []), ...fromEnv(env, 'TINNOX_ROOT_KEY_FILE')];
  const spec = await readFile(required(values.spec, 'spec'), 'utf8');
  const rootsBytes = await readFile(required(values.roots, 'roots'));
  const held = values.held === undefined ? undefined : await readFile(values.held);
  const firstPublished = await Promise.all(
    releasePaths.map(async (path) => ({ path, bytes: await readFile(path) })),
  );
  // Every file is read, and each YubiKey's key judged, before any PIN is asked; and the place the
  // set goes must be free, or two PINs and two touches are spent on a set that is not written.
  await refuseUnwritable(target);
  const serials = values['root-yubikey'] ?? [];
  const rootKeys = [...(await readKeyFiles(paths)), ...(await yubikeySigners(serials, yubikey))];
  if (serials.length > 0 && yubikey.interpreter !== undefined) {
    out(`YubiKey Manager's Python, which is given the PIN: ${await yubikey.interpreter()}`);
  }
  // Before any PIN: what the person is about to sign away.
  if (strandDevices) {
    out(
      `--${STRAND_DEVICES_OPTION}: NO RELEASE IS CHECKED. A device whose release only a key revoked or left out here signed refuses it at its next start, and may show the holding page until someone visits it`,
    );
  }
  const { bytes, keySet, newlyRefused } = await signKeySet({
    spec,
    roots: rootsBytes,
    rootKeys,
    held,
    firstPublished,
    strandDevices,
  });
  await writeNewFile(target, bytes);
  out(`wrote key set version ${keySet.version} (${keySet.keys.size} keys) to ${target}`);
  if (newlyRefused.length > 0) {
    out(
      `releases only these keys signed no longer start: ${newlyRefused.map(({ keyId, how }) => `${keyId} (${how})`).join(', ')}`,
    );
    if (!strandDevices) {
      out(
        `${firstPublished.length} release file(s) judged, not the copies on devices: publish this set only when every screen reports one of these releases, and none of the files was signed again since it was first published`,
      );
    }
  }
}

async function roots(args: string[], out: (line: string) => void): Promise<void> {
  const { values } = parseArgs({
    args,
    options: {
      root: { type: 'string', multiple: true },
      'development-root': { type: 'string', multiple: true },
      threshold: { type: 'string' },
      out: { type: 'string' },
    },
  });
  const target = required(values.out, 'out');
  const input = {
    roots: values.root ?? [],
    developmentRoots: values['development-root'] ?? [],
    threshold: wholeNumber(values.threshold, 'threshold'),
  };
  await writeNewFile(target, rootsFile(input));
  for (const key of input.roots) out(`root ${publicKeyId(key, 'root')}`);
  for (const key of input.developmentRoots) {
    out(`development root ${publicKeyId(key, 'root')}`);
  }
  out(`threshold ${input.threshold}; wrote ${target}`);
}

async function keygen(args: string[], out: (line: string) => void): Promise<void> {
  const { values } = parseArgs({ args, options: { out: { type: 'string' } } });
  const made = await generateKeyFile(required(values.out, 'out'));
  out(`private key: ${made.path} (mode 0600)`);
  out(`public key: ${made.base64}`);
  out(`key id: ${made.keyId}`);
}

async function yubikeyKey(
  args: string[],
  out: (line: string) => void,
  yubikey: YubikeyRunner,
): Promise<void> {
  const { values } = parseArgs({ args, options: { yubikey: { type: 'string' } } });
  const root = await readYubikeyRoot(required(values.yubikey, 'yubikey'), yubikey);
  out(`YubiKey ${root.serial}: Ed25519 key made on the YubiKey, PIN and touch at every use`);
  out(`public key: ${root.base64}`);
  out(`key id: ${root.keyId}`);
}

async function kmsKey(args: string[], out: (line: string) => void, aws: AwsRunner): Promise<void> {
  const { values } = parseArgs({ args, options: { 'kms-key': { type: 'string' } } });
  const signer = await kmsSigner(required(values['kms-key'], 'kms-key'), aws);
  out(`public key: ${signer.base64}`);
  out(`key id: ${signer.keyId}`);
}

async function publish(args: string[], out: (line: string) => void): Promise<void> {
  const { values } = parseArgs({
    args,
    options: {
      base: { type: 'string' },
      tree: { type: 'string', multiple: true },
      keyset: { type: 'string', multiple: true },
      product: { type: 'string' },
    },
  });
  const base = required(values.base, 'base');
  for (const tree of values.tree ?? []) out(`published ${await publishRelease(tree, base)}`);
  for (const file of values.keyset ?? []) {
    out(`published ${await publishKeySet(file, base, values.product ?? IMAGE_PRODUCT)}`);
  }
}

async function bundled(
  args: string[],
  out: (line: string) => void,
  what: string,
  make: (file: string) => Promise<string>,
): Promise<void> {
  const { values } = parseArgs({ args, options: { out: { type: 'string' } } });
  out(`wrote the ${what} to ${await make(required(values.out, 'out'))}`);
}

/** Runs one command. Returns the exit code; a refusal is printed as one line on `err`. */
export async function run(
  argv: readonly string[],
  env: Env,
  out: (line: string) => void = console.log,
  err: (line: string) => void = console.error,
  aws: AwsRunner = runAws,
  yubikey: YubikeyRunner = helperRunner(),
): Promise<number> {
  const [command, ...args] = argv;
  try {
    switch (command ?? '') {
      case 'build':
        await build(args, out);
        break;
      case 'sign':
        await sign(args, env, out, aws);
        break;
      case 'keyset':
        await keyset(args, env, out, yubikey);
        break;
      case 'roots':
        await roots(args, out);
        break;
      case 'keygen':
        await keygen(args, out);
        break;
      case 'yubikey-key':
        await yubikeyKey(args, out, yubikey);
        break;
      case 'kms-key':
        await kmsKey(args, out, aws);
        break;
      case 'publish':
        await publish(args, out);
        break;
      case 'launcher':
        await bundled(args, out, 'launcher', buildLauncher);
        break;
      case 'fetcher':
        await bundled(args, out, 'fetcher', buildFetcher);
        break;
      case 'image-check':
        await bundled(args, out, 'image check', buildImageCheck);
        break;
      default:
        err(USAGE);
        return 2;
    }
    return 0;
  } catch (error) {
    // A refusal of the tool, or a wrong option, is one line. Anything else keeps its stack.
    if (error instanceof ToolError || (error instanceof TypeError && 'code' in error)) {
      err(`player-release: ${error.message}`);
      return 1;
    }
    throw error;
  }
}
