// The release builder (docs/linux-player-update-design.md, sections 2 and 3.1; section 11, piece
// 4). It runs infra/player-image/build-device-app.sh, the image's own build, unchanged, and puts
// what it built into a release tree:
//
//   <out>/bundle/                    the device build of apps/player-web for one API origin, source
//                                    maps removed, with release-info.json {"sequence":<n>} added
//   <out>/supervisor/main.js         the supervisor, one ES module from esbuild for the image's Node
//   <out>/supervisor/package.json    {"type":"module"}, so Node loads main.js as an ES module and
//                                    looks nowhere outside the release
//   <out>/release.json               the manifest, unsigned (the factory form): `sign` signs it
//
// The tree is checked before the builder returns: the supervisor's imports, the format's limits,
// and the whole tree with the device's own check of a factory release (checkFactoryTree).
import { spawnSync } from 'node:child_process';
import { cp, lstat, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ENVIRONMENT,
  LAUNCHER_PROTOCOL,
  MAX_SEQUENCE,
  RELEASE_FILE,
  RELEASE_KIND,
  readManifest,
  readUnsignedRelease,
  SUPERVISOR_ENTRY,
  type ReleaseFile,
} from '@tinnox/player-supervisor/update/release';
import { STATE_READS, STATE_WRITES } from '@tinnox/player-supervisor/update/state-level';
import { checkFactoryTree } from '@tinnox/player-supervisor/update/tree-check';
import { bodyOf, encodeSignedFile, sha256Hex, ToolError, writeNewFile } from './common.ts';
import { checkLimits, checkSupervisorImports, listReleaseFiles } from './tree.ts';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEVICE_BUILD = join(REPO_ROOT, 'infra', 'player-image', 'build-device-app.sh');

/** The image's product (section 3.1): the only product the builder makes. */
export const PRODUCT = 'player-device-linux';
/** The Node of the image: Debian trixie's nodejs, the esbuild target of build-device-app.sh. */
export const IMAGE_NODE = '20.19';
/** The file the page reads its release's sequence from (piece 9). */
export const RELEASE_INFO = 'bundle/release-info.json';

/** The esbuild options build-device-app.sh builds the supervisor with (a test holds the two equal). */
export const SUPERVISOR_ESBUILD_FLAGS = [
  '--bundle',
  '--platform=node',
  '--format=esm',
  '--target=node20.19',
  '--charset=utf8',
  '--legal-comments=inline',
  '--log-level=warning',
];

/** The same rule as build-device-app.sh: https, a lower-case host, a port, no path. */
const ORIGIN = /^https:\/\/[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?(:[0-9]{1,5})?$/;

export interface ManifestInput {
  /** The API origin written into the bundle. */
  readonly environment: string;
  readonly sequence: number;
  /** For people; `sequence` orders releases. */
  readonly version: string;
  /** Releases below it are withdrawn once this one is confirmed. Defaults to 0. */
  readonly minSequence?: number;
  /** Defaults to now, to the second. */
  readonly issuedAt?: string;
  /** The lowest Node the release runs on. Defaults to IMAGE_NODE. */
  readonly node?: string;
}

/** Line 2 of release.json, in the field order of section 3.1. */
export function releaseManifest(input: ManifestInput, files: readonly ReleaseFile[]): unknown {
  return {
    format: 'tinnox-player-release',
    formatVersion: 1,
    critical: [],
    product: PRODUCT,
    environment: input.environment,
    sequence: input.sequence,
    version: input.version,
    issuedAt: input.issuedAt ?? new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    minSequence: input.minSequence ?? 0,
    state: { reads: [...STATE_READS], writes: STATE_WRITES },
    requires: { node: input.node ?? IMAGE_NODE, launcher: LAUNCHER_PROTOCOL },
    totalBytes: files.reduce((sum, file) => sum + file.bytes, 0),
    files: files.map(({ path, bytes, sha256 }) => ({ path, bytes, sha256 })),
  };
}

function checkInput(input: ManifestInput): void {
  if (!ORIGIN.test(input.environment) || !ENVIRONMENT.test(input.environment)) {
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
  const minSequence = input.minSequence ?? 0;
  if (!Number.isSafeInteger(minSequence) || minSequence < 0 || minSequence > input.sequence) {
    throw new ToolError('the minimum sequence must be a whole number from 0 to the sequence');
  }
}

export interface AssembleInput extends ManifestInput {
  /** The device build of the player (build-device-app.sh's `player/`). */
  readonly playerDir: string;
  /** The bundled supervisor (build-device-app.sh's `supervisor/supervisor.mjs`). */
  readonly supervisorFile: string;
  /** A new directory for the release tree; refused when it exists. */
  readonly outDir: string;
}

export interface BuiltRelease {
  readonly dir: string;
  readonly manifestHash: string;
  readonly files: number;
  readonly totalBytes: number;
}

/**
 * Puts a built player and supervisor into a release tree at `outDir` and writes its unsigned
 * release.json. The directory is removed again when a check fails.
 */
export async function assembleRelease(input: AssembleInput): Promise<BuiltRelease> {
  checkInput(input);
  const dir = resolve(input.outDir);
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
    const info = join(dir, ...RELEASE_INFO.split('/'));
    const exists = await lstat(info).then(
      () => true,
      () => false,
    );
    if (exists) throw new ToolError(`the player build already holds ${RELEASE_INFO}`);
    await writeFile(info, `${JSON.stringify({ sequence: input.sequence })}\n`);
    await mkdir(join(dir, 'supervisor'));
    await cp(input.supervisorFile, join(dir, ...SUPERVISOR_ENTRY.split('/')));
    await writeFile(join(dir, 'supervisor', 'package.json'), '{"type":"module"}\n');

    const files = await listReleaseFiles(dir);
    checkLimits(files);
    await checkSupervisorImports(dir, files);

    const body = bodyOf(releaseManifest(input, files));
    const parsed = readManifest(JSON.parse(body.toString('utf8')));
    if (!parsed.ok) throw new ToolError(`the manifest breaks the format (${parsed.reason})`);
    const releaseFile = encodeSignedFile(RELEASE_KIND, body, []);
    const read = readUnsignedRelease(releaseFile);
    if (!read.ok) throw new ToolError(`release.json does not read back (${read.reason})`);
    await writeNewFile(join(dir, RELEASE_FILE), releaseFile);
    const tree = await checkFactoryTree(dir);
    if (!tree.ok)
      throw new ToolError(`the device's tree check refuses the release (${tree.reason})`);
    return {
      dir,
      manifestHash: sha256Hex(body),
      files: files.length,
      totalBytes: parsed.manifest.totalBytes,
    };
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}

export interface BuildInput extends ManifestInput {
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
    });
    const start = spawnSync(process.execPath, [SUPERVISOR_ENTRY], {
      cwd: release.dir,
      env: { PATH: process.env['PATH'] ?? '' },
      encoding: 'utf8',
      timeout: 30_000,
    });
    if (!`${start.stdout}${start.stderr}`.includes('"event":"start_refused"')) {
      await rm(release.dir, { recursive: true, force: true });
      throw new ToolError(
        `the release's supervisor did not refuse an empty configuration: ${start.stdout}${start.stderr}`,
      );
    }
    return release;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
