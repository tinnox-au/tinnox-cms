// The commands of the release tool (docs/linux-player-update-design.md, section 11, piece 4).
// main.ts runs them; tests call run() with their own arguments and environment.
import { readFile } from 'node:fs/promises';
import { delimiter } from 'node:path';
import { parseArgs } from 'node:util';
import { buildRelease, IMAGE_NODE, PRODUCT } from './build.ts';
import { ToolError, writeNewFile } from './common.ts';
import { generateKeyFile, readKeyFiles } from './keys.ts';
import { publishKeySet, publishRelease } from './publish.ts';
import { signRelease } from './sign.ts';
import { buildKeySet, publicKeyId, rootsFile } from './trust.ts';

export const USAGE = `npm run player-release -- <command> [options]

  build --origin <https://api-origin> --sequence <n> --version <v> --out <new dir>
        [--min-sequence <n>] [--node <version>] [--issued-at <time>]
      Builds the device bundle and the supervisor (infra/player-image/build-device-app.sh) into a
      release tree with an unsigned release.json. --node defaults to ${IMAGE_NODE}.

  sign <tree> [--key-file <pem>]... [--unsigned] [--roots <roots.json> --keyset <key set>]
      Signs the tree's manifest with each Ed25519 key (PKCS#8 PEM files; also
      TINNOX_RELEASE_KEY_FILE, paths separated by '${delimiter}'). --unsigned writes the factory
      form. With --roots and --keyset, the release must verify under that key set.

  keyset --spec <spec.json> --roots <roots.json> --root-key-file <pem>... --out <new file>
         [--held <key set>]
      Signs a key set (spec format: scripts/player-release/trust.ts). Root key files also from
      TINNOX_ROOT_KEY_FILE. With --held, the set must follow the one devices hold.

  roots --root <base64>... [--development-root <base64>]... --threshold <n> --out <new file>
      Writes roots.json from public keys.

  keygen --out <new file>
      Makes an Ed25519 key pair, writes the private key (mode 0600) outside every git working
      tree, and prints the public key and its key id.

  publish --base <dir> [--tree <signed tree>]... [--keyset <key set>]... [--product <name>]
      Copies signed releases and key sets into the file host's layout under <base>.`;

type Env = Readonly<Record<string, string | undefined>>;

const fromEnv = (env: Env, name: string): string[] =>
  (env[name] ?? '').split(delimiter).filter((path) => path !== '');

function wholeNumber(value: string | undefined, name: string): number | undefined {
  if (value === undefined) return undefined;
  if (!/^\d{1,15}$/.test(value)) throw new ToolError(`--${name} must be a whole number`);
  return Number(value);
}

function required(value: string | undefined, name: string): string {
  if (value === undefined || value === '') throw new ToolError(`--${name} is required`);
  return value;
}

async function build(args: string[], out: (line: string) => void): Promise<void> {
  const { values } = parseArgs({
    args,
    options: {
      origin: { type: 'string' },
      sequence: { type: 'string' },
      version: { type: 'string' },
      out: { type: 'string' },
      'min-sequence': { type: 'string' },
      node: { type: 'string' },
      'issued-at': { type: 'string' },
    },
  });
  const sequence = wholeNumber(required(values.sequence, 'sequence'), 'sequence') ?? 0;
  const built = await buildRelease({
    environment: required(values.origin, 'origin'),
    sequence,
    version: required(values.version, 'version'),
    outDir: required(values.out, 'out'),
    minSequence: wholeNumber(values['min-sequence'], 'min-sequence'),
    node: values.node,
    issuedAt: values['issued-at'],
  });
  out(`built ${built.dir}`);
  out(`files: ${built.files}, bytes: ${built.totalBytes}, manifest: ${built.manifestHash}`);
}

async function sign(args: string[], env: Env, out: (line: string) => void): Promise<void> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      'key-file': { type: 'string', multiple: true },
      unsigned: { type: 'boolean' },
      roots: { type: 'string' },
      keyset: { type: 'string' },
    },
  });
  const [dir, ...rest] = positionals;
  if (dir === undefined || rest.length > 0) throw new ToolError('sign takes one release tree');
  const paths = [...(values['key-file'] ?? []), ...fromEnv(env, 'TINNOX_RELEASE_KEY_FILE')];
  if (values.unsigned === true && paths.length > 0) {
    throw new ToolError('--unsigned takes no key');
  }
  if (values.unsigned !== true && paths.length === 0) {
    throw new ToolError('no key: give --key-file, set TINNOX_RELEASE_KEY_FILE, or say --unsigned');
  }
  if ((values.roots === undefined) !== (values.keyset === undefined)) {
    throw new ToolError('--roots and --keyset go together');
  }
  const trust =
    values.roots === undefined || values.keyset === undefined
      ? undefined
      : { roots: await readFile(values.roots), keySet: await readFile(values.keyset) };
  const signed = await signRelease({ dir, keys: await readKeyFiles(paths), trust });
  out(
    signed.keyIds.length === 0
      ? `wrote the unsigned release.json of ${dir}`
      : `signed ${dir} with ${signed.keyIds.join(', ')}`,
  );
  out(`manifest: ${signed.manifestHash}; installs as ${signed.directoryName}`);
}

async function keyset(args: string[], env: Env, out: (line: string) => void): Promise<void> {
  const { values } = parseArgs({
    args,
    options: {
      spec: { type: 'string' },
      roots: { type: 'string' },
      'root-key-file': { type: 'string', multiple: true },
      held: { type: 'string' },
      out: { type: 'string' },
    },
  });
  const target = required(values.out, 'out');
  const paths = [...(values['root-key-file'] ?? []), ...fromEnv(env, 'TINNOX_ROOT_KEY_FILE')];
  const { bytes, keySet } = buildKeySet({
    spec: await readFile(required(values.spec, 'spec'), 'utf8'),
    roots: await readFile(required(values.roots, 'roots')),
    rootKeys: await readKeyFiles(paths),
    held: values.held === undefined ? undefined : await readFile(values.held),
  });
  await writeNewFile(target, bytes);
  out(`wrote key set version ${keySet.version} (${keySet.keys.size} keys) to ${target}`);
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
    threshold: wholeNumber(required(values.threshold, 'threshold'), 'threshold') ?? 0,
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
    out(`published ${await publishKeySet(file, base, values.product ?? PRODUCT)}`);
  }
}

/** Runs one command. Returns the exit code; a refusal is printed as one line on `err`. */
export async function run(
  argv: readonly string[],
  env: Env,
  out: (line: string) => void = console.log,
  err: (line: string) => void = console.error,
): Promise<number> {
  const [command, ...args] = argv;
  try {
    switch (command ?? '') {
      case 'build':
        await build(args, out);
        break;
      case 'sign':
        await sign(args, env, out);
        break;
      case 'keyset':
        await keyset(args, env, out);
        break;
      case 'roots':
        await roots(args, out);
        break;
      case 'keygen':
        await keygen(args, out);
        break;
      case 'publish':
        await publish(args, out);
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
