// The release builder (docs/linux-player-update-design.md, sections 2 and 3.1). It runs
// infra/player-image/build-device-app.sh, the image's own build, unchanged, and puts what it built
// into a release tree:
//
//   <out>/bundle/                    the device build of apps/player-web for one API origin, source
//                                    maps removed, with <meta name="tinnox-release" content="<n>">
//                                    written into index.html before its <title>
//   <out>/supervisor/main.js         the supervisor, one ES module from esbuild for the image's Node
//   <out>/supervisor/package.json    {"type":"module"}, so Node loads main.js as an ES module and
//                                    looks nowhere outside the release
//   <out>/supervisor/release-config.json
//                                    {"fileBase":"<file host>"}: the file host the release's
//                                    supervisor downloads from (release-config.ts), signed with it
//   <out>/release.json               the manifest, unsigned (the factory form): `sign` signs it.
//                                    It names the image features the release needs, when it
//                                    needs any (section 17)
//   <out>.BUILD-INFO                 beside the tree, not in it: build-device-app.sh's record of the
//                                    commit and tools, and the release's sequence and manifest hash
//
// The tree is checked before the builder returns: the supervisor's imports, the format's limits,
// and the whole tree with the device's own check of a factory release (checkFactoryTree).
import { spawnSync } from 'node:child_process';
import { cp, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ENVIRONMENT,
  LAUNCHER_PROTOCOL,
  MAX_SEQUENCE,
  nodeVersionAtLeast,
  RELEASE_FILE,
  RELEASE_KIND,
  readManifest,
  readUnsignedRelease,
  signedMessage,
  SUPERVISOR_ENTRY,
  type ReleaseFile,
} from '@tinnox/player-supervisor/update/release';
import {
  fileBaseOf,
  RELEASE_CONFIG_PATH,
  releaseConfigBytes,
} from '@tinnox/player-supervisor/update/release-config';
import { STATE_READS, STATE_WRITES } from '@tinnox/player-supervisor/update/state-level';
import { readReleaseNeeds } from '@tinnox/player-supervisor/update/image-features';
import { checkFactoryTree } from '@tinnox/player-supervisor/update/tree-check';
import { bodyOf, encodeSignedFile, sha256Hex, ToolError, writeNewFile } from './common.ts';
import { needsProblem, reservedProblem, sameFeatures, sortedFeatures } from './features.ts';
import { KMS_MESSAGE_MAX_BYTES } from './kms.ts';
import { checkLimits, checkSupervisorImports, IMAGE_NODE, listReleaseFiles } from './tree.ts';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEVICE_BUILD = join(REPO_ROOT, 'infra', 'player-image', 'build-device-app.sh');

/**
 * The image's product (section 3.1): the only product the builder makes. A name, where PRODUCT
 * of the release format (release.ts) is the pattern every product name must match.
 */
export const IMAGE_PRODUCT = 'player-device-linux';
/**
 * The page the release's sequence is written into, and the name of its meta element:
 * the page reads it from the document it was loaded as, with no request (RELEASE_META_NAME of
 * @tinnox/player-state/update-route, which this tool may not import; build.test.ts holds the two
 * equal).
 */
export const RELEASE_PAGE = 'bundle/index.html';
export const RELEASE_META_NAME = 'tinnox-release';

/**
 * The player's page with the release's meta element before its <title>. Refused when the page
 * already names a release, or has no single <title> to put it before.
 */
export function withReleaseMeta(page: string, sequence: number): string {
  if (page.includes(RELEASE_META_NAME)) {
    throw new ToolError(`the player's page already holds ${RELEASE_META_NAME}`);
  }
  const at = page.indexOf('<title>');
  if (at === -1 || page.includes('<title>', at + 1)) {
    throw new ToolError(
      "the player's page has no single <title> to put the release's sequence before",
    );
  }
  const meta = `<meta name="${RELEASE_META_NAME}" content="${String(sequence)}" />`;
  return `${page.slice(0, at)}${meta}${page.slice(at)}`;
}

/** The esbuild options build-device-app.sh builds the supervisor with (a test holds the two equal). */
export const SUPERVISOR_ESBUILD_FLAGS = [
  '--bundle',
  '--platform=node',
  '--format=esm',
  `--target=node${IMAGE_NODE}`,
  '--charset=utf8',
  '--legal-comments=inline',
  '--log-level=warning',
];

const pathExists = (path: string): Promise<boolean> =>
  lstat(path).then(
    () => true,
    () => false,
  );

/**
 * The same rule as build-device-app.sh: https, a lower-case host, a port, no path (build.test.ts
 * holds the two equal).
 */
export const API_ORIGIN_RULE = /^https:\/\/[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?(:[0-9]{1,5})?$/;

export interface ManifestInput {
  /** The API origin written into the bundle. */
  readonly environment: string;
  readonly sequence: number;
  /** For people; `sequence` orders releases. */
  readonly version: string;
  /**
   * Releases below it are withdrawn once this one is confirmed. Always given: a default of 0 would
   * leave every older signed release installable (section 4).
   */
  readonly minSequence: number;
  /** Defaults to now, to the second. */
  readonly issuedAt?: string;
  /**
   * The lowest Node the release runs on. Defaults to IMAGE_NODE; never below it, since the
   * supervisor is built and its imports checked for IMAGE_NODE whatever this says.
   */
  readonly node?: string;
  /**
   * The image features the release needs (section 17): names of KNOWN_IMAGE_FEATURES
   * (features.ts), none twice, at most 16, in any order. None by default, and never guessed from
   * the build: a device whose image lacks one skips the release, so each is a decision. No
   * release names one before a release that holds the skip is confirmed on its channel's devices
   * (17.9).
   */
  readonly imageFeatures?: readonly string[];
  /**
   * Lets `imageFeatures` hold a reserved name (features.ts): one no image has yet, so every
   * device skips the release. False by default; true for a test of the skip only.
   */
  readonly allowReservedFeatures?: boolean;
}

/**
 * Line 2 of release.json, in the field order of section 3.1. `imageFeatures` (17.2) is a field of
 * the top level, never of `requires` and never named in `critical`: the frozen reader of every
 * launcher drops an unknown field there, and refuses the release for either of the other two. It
 * is written only for a release that needs a feature, sorted by byte value.
 */
export function releaseManifest(input: ManifestInput, files: readonly ReleaseFile[]): unknown {
  const needs = sortedFeatures(input.imageFeatures ?? []);
  return {
    format: 'tinnox-player-release',
    formatVersion: 1,
    critical: [],
    product: IMAGE_PRODUCT,
    environment: input.environment,
    sequence: input.sequence,
    version: input.version,
    issuedAt: input.issuedAt ?? new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    minSequence: input.minSequence,
    state: { reads: [...STATE_READS], writes: STATE_WRITES },
    requires: { node: input.node ?? IMAGE_NODE, launcher: LAUNCHER_PROTOCOL },
    ...(needs.length === 0 ? {} : { imageFeatures: needs }),
    totalBytes: files.reduce((sum, file) => sum + file.bytes, 0),
    files: files.map(({ path, bytes, sha256 }) => ({ path, bytes, sha256 })),
  };
}

function checkInput(input: ManifestInput): void {
  if (!API_ORIGIN_RULE.test(input.environment) || !ENVIRONMENT.test(input.environment)) {
    throw new ToolError(
      `the API origin must be https://<lower-case host>[:port] with no path; it is '${input.environment}'`,
    );
  }
  if (
    !Number.isSafeInteger(input.sequence) ||
    input.sequence < 1 ||
    input.sequence > MAX_SEQUENCE
  ) {
    throw new ToolError(`the sequence must be a whole number from 1 to ${MAX_SEQUENCE}`);
  }
  const { minSequence } = input;
  if (!Number.isSafeInteger(minSequence) || minSequence < 0 || minSequence > input.sequence) {
    throw new ToolError('the minimum sequence must be a whole number from 0 to the sequence');
  }
  // A device on an older Node would accept the release and start a supervisor bundled and checked
  // for IMAGE_NODE (DEC-41): a release for such a device is built from a commit whose IMAGE_NODE is
  // its Node.
  if (input.node !== undefined && !nodeVersionAtLeast(input.node, IMAGE_NODE)) {
    throw new ToolError(
      `--node ${input.node} is below Node ${IMAGE_NODE}, which the supervisor is built and checked for: build a release for an older Node from a commit whose IMAGE_NODE is that Node`,
    );
  }
  const needs =
    needsProblem(input.imageFeatures ?? []) ??
    (input.allowReservedFeatures === true ? null : reservedProblem(input.imageFeatures ?? []));
  if (needs !== null) throw new ToolError(needs);
}

export interface TreeInput extends ManifestInput {
  /**
   * The file host's base URL (https, or http on loopback for tests; a path allowed; no query,
   * fragment or user), written into supervisor/release-config.json in its one form. http or a
   * loopback host only when the API origin is on loopback too.
   */
  readonly fileBase: string;
}

/** A name or address of this machine: `localhost` and its subdomains, 127.0.0.0/8, ::1. */
export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    /^127\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}$/.test(host) ||
    host === '[::1]'
  );
}

/** The port a URL names, or its scheme's own. */
const portOf = (url: URL): string => (url.port !== '' ? url.port : '443');

/**
 * supervisor/release-config.json for `fileBase`, and the base in its one form; or a refusal. The
 * base is signed into the release and cannot be changed on a device, so two kinds of host are
 * refused here, before anything is signed or published:
 *   - a test host in a release for a real API: http or a loopback host only with a loopback
 *     `origin`;
 *   - a port the device cannot reach: the image's firewall lets the supervisor's user send to TCP
 *     443 and to the API origin's port only (infra/player-image/README.md 16.5), so a release
 *     for any other port would be installed nowhere, or installed and then never able to fetch
 *     the next one. A loopback host is not bound by it (the firewall accepts the loopback
 *     interface whole).
 */
function releaseConfigOf(fileBase: string, origin: string): { base: string; bytes: Buffer } {
  const base = fileBaseOf(fileBase);
  const bytes = base === null ? null : releaseConfigBytes(base);
  if (base === null || bytes === null) {
    throw new ToolError(
      `the file host must be https://<host>[:port][/path], or http on loopback, with no query, fragment or user; it is '${fileBase}'`,
    );
  }
  const url = new URL(base);
  const api = new URL(origin);
  if (isLoopbackHost(url.hostname) || url.protocol !== 'https:') {
    if (!isLoopbackHost(api.hostname)) {
      throw new ToolError(
        `the file host '${base}' is http or on loopback, which only a release for a loopback API origin may use; the origin is '${origin}'`,
      );
    }
    return { base, bytes };
  }
  const port = portOf(url);
  if (port !== '443' && port !== portOf(api)) {
    throw new ToolError(
      `the file host '${base}' is on port ${port}; the device's firewall lets the supervisor reach port 443 and the API's port (${portOf(api)}) only`,
    );
  }
  return { base, bytes };
}

export interface AssembleInput extends TreeInput {
  /** The device build of the player (build-device-app.sh's `player/`). */
  readonly playerDir: string;
  /** The bundled supervisor (build-device-app.sh's `supervisor/supervisor.mjs`). */
  readonly supervisorFile: string;
  /** A new directory for the release tree; refused when it exists. */
  readonly outDir: string;
  /**
   * build-device-app.sh's BUILD-INFO, copied to `<outDir>.BUILD-INFO` with the release's sequence
   * and manifest hash added. Beside the tree, because the device refuses a file the manifest does
   * not list; the image keeps it with its factory release.
   */
  readonly buildInfoFile?: string;
}

/** The file beside the release tree at `dir` that records how it was built. */
export const buildInfoPath = (dir: string): string => `${resolve(dir)}.BUILD-INFO`;

/**
 * build-device-app.sh's record without its `files:` section, ending in a line end. That section
 * lists the files as that script wrote them (`player/...`, `supervisor/supervisor.mjs`); the
 * release holds them under other names, and its page with the release's meta element in it, so
 * the list would name files the image does not hold. The manifest lists every file of the
 * release, and the record names the manifest by its hash.
 */
export function buildRecordOf(record: string): string {
  const lines = record.split('\n');
  const files = lines.indexOf('files:');
  const kept = (files === -1 ? lines : lines.slice(0, files)).join('\n');
  return kept === '' || kept.endsWith('\n') ? kept : `${kept}\n`;
}

/**
 * Refuses a player build whose Content-Security-Policy does not let it connect to exactly 'self'
 * and `origin`: the same check as build-device-app.sh, so a build for another origin does not get
 * a manifest for this one. And one that may frame anything but `https:` addresses (CMS-18, web
 * pages on screens): a wider `frame-src` could name the device's own http origin.
 */
async function checkPlayerOrigin(playerDir: string, origin: string): Promise<void> {
  const page = await readFile(join(playerDir, 'index.html'), 'utf8').catch(() => '');
  const literal = origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!new RegExp(`connect-src 'self' ${literal}[;" ]`).test(page)) {
    throw new ToolError(
      `the player's Content-Security-Policy does not allow exactly 'self' and ${origin} to connect`,
    );
  }
  const frames = page.match(/frame-src[^;"]*/g) ?? [];
  if (frames.length !== 1 || frames[0] !== 'frame-src https:') {
    throw new ToolError(
      "the player's Content-Security-Policy does not allow exactly https: to be framed",
    );
  }
}

export interface BuiltRelease {
  readonly dir: string;
  /** The file host's base URL as the release holds it. */
  readonly fileBase: string;
  readonly manifestHash: string;
  readonly files: number;
  readonly totalBytes: number;
  /** The image features the release needs, as its manifest holds them; empty for none. */
  readonly imageFeatures: readonly string[];
}

/**
 * Puts a built player and supervisor into a release tree at `outDir` and writes its unsigned
 * release.json. The directory is removed again when a check fails.
 */
export async function assembleRelease(input: AssembleInput): Promise<BuiltRelease> {
  checkInput(input);
  const config = releaseConfigOf(input.fileBase, input.environment);
  await checkPlayerOrigin(input.playerDir, input.environment);
  const dir = resolve(input.outDir);
  const buildInfo = buildInfoPath(dir);
  if (input.buildInfoFile !== undefined && (await pathExists(buildInfo))) {
    throw new ToolError(`${buildInfo} exists; give a new directory for the release`);
  }
  await mkdir(dirname(dir), { recursive: true });
  try {
    await mkdir(dir);
  } catch {
    throw new ToolError(`${input.outDir} exists; give a new directory for the release`);
  }
  try {
    await cp(input.playerDir, join(dir, 'bundle'), {
      recursive: true,
      errorOnExist: true,
      force: false,
      verbatimSymlinks: true,
    });
    // Before the files are listed, so the manifest lists the page as it is and a signature
    // covers the sequence in it.
    const page = join(dir, ...RELEASE_PAGE.split('/'));
    // A link would be written through, outside the tree; the tree check refuses one only later.
    if (
      !(await lstat(page).then(
        (info) => info.isFile(),
        () => false,
      ))
    ) {
      throw new ToolError(`${RELEASE_PAGE} is not a file`);
    }
    await writeFile(page, withReleaseMeta(await readFile(page, 'utf8'), input.sequence));
    await mkdir(join(dir, 'supervisor'));
    await cp(input.supervisorFile, join(dir, ...SUPERVISOR_ENTRY.split('/')));
    await writeFile(join(dir, 'supervisor', 'package.json'), '{"type":"module"}\n');
    // Before the files are listed, so the manifest lists it and the signature covers it.
    await writeFile(join(dir, ...RELEASE_CONFIG_PATH.split('/')), config.bytes);

    const files = await listReleaseFiles(dir);
    checkLimits(files);
    await checkSupervisorImports(dir, files);

    const needs = sortedFeatures(input.imageFeatures ?? []);
    const body = bodyOf(releaseManifest(input, files));
    const parsed = readManifest(JSON.parse(body.toString('utf8')));
    if (!parsed.ok) throw new ToolError(`the manifest breaks the format (${parsed.reason})`);
    // The production key is in AWS KMS, which signs at most this much as plain Ed25519 (kms.ts).
    // A test release is the same tree, so the bound holds for every release, and the image
    // build's check finds a manifest that grew too long before any release is signed.
    const message = signedMessage(RELEASE_KIND, body).length;
    if (message > KMS_MESSAGE_MAX_BYTES) {
      throw new ToolError(
        `the manifest makes a signed message of ${message} bytes; the release key in AWS KMS signs at most ${KMS_MESSAGE_MAX_BYTES} (${files.length} files${needs.length === 0 ? '' : ` and ${needs.length} image feature${needs.length === 1 ? '' : 's'}`}: fewer, or shorter paths)`,
      );
    }
    const releaseFile = encodeSignedFile(RELEASE_KIND, body, []);
    const read = readUnsignedRelease(releaseFile);
    if (!read.ok) throw new ToolError(`release.json does not read back (${read.reason})`);
    // The frozen reader drops the field, so it proves nothing about it: the needs are read back
    // with the reader a device's supervisor decides a skip with (section 17.5).
    const manifestHash = sha256Hex(body);
    const readBack = readReleaseNeeds(releaseFile, manifestHash);
    if (readBack.kind !== 'needs' || !sameFeatures(readBack.names, needs)) {
      throw new ToolError(
        `the image features of release.json do not read back as they were given (${readBack.kind})`,
      );
    }
    await writeNewFile(join(dir, RELEASE_FILE), releaseFile);
    const tree = await checkFactoryTree(dir);
    if (!tree.ok)
      throw new ToolError(`the device's tree check refuses the release (${tree.reason})`);
    if (input.buildInfoFile !== undefined) {
      const record = buildRecordOf(await readFile(input.buildInfoFile, 'utf8'));
      await writeNewFile(
        buildInfo,
        Buffer.from(`${record}release: sequence ${input.sequence}, manifest ${manifestHash}\n`),
      );
    }
    return {
      dir,
      fileBase: config.base,
      manifestHash,
      files: files.length,
      totalBytes: parsed.manifest.totalBytes,
      imageFeatures: needs,
    };
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    if (input.buildInfoFile !== undefined) await rm(buildInfo, { force: true });
    throw error;
  }
}

export interface BuildInput extends TreeInput {
  readonly outDir: string;
}

/**
 * Builds a release from the repository: build-device-app.sh into a temporary directory, then
 * assembleRelease. Then the supervisor is started as the launcher starts it, `node
 * supervisor/main.js` in the release directory, with no configuration: it must load as an ES
 * module and refuse to start.
 */
export async function buildRelease(input: BuildInput): Promise<BuiltRelease> {
  checkInput(input);
  releaseConfigOf(input.fileBase, input.environment);
  const work = await mkdtemp(join(tmpdir(), 'tinnox-release-'));
  try {
    const built = join(work, 'out');
    const run = spawnSync('bash', [DEVICE_BUILD, built, input.environment], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    });
    if (run.status !== 0) throw new ToolError('build-device-app.sh failed (its message is above)');
    const release = await assembleRelease({
      ...input,
      playerDir: join(built, 'player'),
      supervisorFile: join(built, 'supervisor', 'supervisor.mjs'),
      buildInfoFile: join(built, 'BUILD-INFO'),
    });
    const start = spawnSync(process.execPath, [SUPERVISOR_ENTRY], {
      cwd: release.dir,
      env: { PATH: process.env['PATH'] ?? '' },
      encoding: 'utf8',
      timeout: 30_000,
    });
    if (!`${start.stdout}${start.stderr}`.includes('"event":"start_refused"')) {
      await rm(release.dir, { recursive: true, force: true });
      await rm(buildInfoPath(release.dir), { force: true });
      throw new ToolError(
        `the release's supervisor did not refuse an empty configuration: ${start.stdout}${start.stderr}`,
      );
    }
    return release;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
