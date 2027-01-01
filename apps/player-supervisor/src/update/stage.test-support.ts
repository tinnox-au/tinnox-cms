// What the staging tests share: a device in a temporary directory (the image's trust files and
// factory release, a data root with release 12 installed and selected), a new release signed with
// a key made as the test runs, a source that serves its files, and the launcher's choice at its
// start, made as the launcher makes it (selection.ts fed with the facts of src/launcher/facts.ts).
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkRelease } from '../launcher/facts.ts';
import { KEYSET_FILE, loadTrust, ROOTS_FILE } from './keyset.ts';
import {
  makeTrust,
  releaseManifest,
  signRelease,
  writeReleaseTree,
  type TestFiles,
  type Trust,
} from './release.test-support.ts';
import {
  maxSignedFileBytes,
  RELEASE_FILE,
  RELEASE_KIND,
  verifyRelease,
  type ReleaseContext,
  type ReleaseFile,
} from './release.ts';
import { readMarks, readSelection, writeMarks, writeSelection } from './selection-files.ts';
import {
  decide,
  EMPTY_SELECTION,
  type Decision,
  type LauncherEvent,
  type Marks,
  type ReleaseFacts,
  type ReleaseId,
  type ReleaseKey,
  type Selection,
} from './selection.ts';
import {
  updatePaths,
  type FileSource,
  type UpdatePaths,
  type VerifiedReleaseFile,
} from './stage.ts';
import type { TreeRefusal } from './tree-check.ts';

/** The update's paths under a data root, laid out as the launcher lays them out. */
export const pathsUnder = (dataRoot: string): UpdatePaths =>
  updatePaths(join(dataRoot, 'releases'), join(dataRoot, 'update'));

export interface TestRelease {
  readonly release: VerifiedReleaseFile;
  readonly key: ReleaseKey;
  readonly id: ReleaseId;
  /** Each file's bytes by its SHA-256. */
  readonly bytesBySha: ReadonlyMap<string, Buffer>;
}

export interface Device {
  readonly base: string;
  readonly trust: Trust;
  readonly trustDir: string;
  readonly factoryDir: string;
  readonly dataRoot: string;
  readonly paths: UpdatePaths;
  readonly updateDir: string;
  /** Installed and selected as current. */
  readonly old: TestRelease;
  /** Signed, not installed. */
  readonly next: TestRelease;
  /** The install context: the key set of the image, the test product and environment. */
  readonly context: ReleaseContext;
  readonly initialSelection: Selection;
  readonly initialMarks: Marks;
}

const fileBytes = (content: string | Uint8Array): Buffer =>
  typeof content === 'string' ? Buffer.from(content, 'utf8') : Buffer.from(content);

/** Bytes that do not repeat in any short period, so a misplaced chunk changes the hash. */
export function patterned(length: number, seed: number): Buffer {
  const bytes = Buffer.alloc(length);
  let state = seed >>> 0 || 1;
  for (let index = 0; index < length; index += 1) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    bytes[index] = state & 0xff;
  }
  return bytes;
}

/** Release 13's files: nested directories, two paths with the same bytes and an empty file. */
export function nextFiles(): TestFiles {
  const app = patterned(10_000, 13);
  return {
    'bundle/index.html': '<!doctype html><title>13</title>',
    'bundle/assets/app.js': app,
    'bundle/assets/copy/app.js': app,
    'bundle/empty.txt': '',
    'supervisor/main.js': 'process.exit(0); // 13\n',
    'supervisor/package.json': '{"type":"module"}\n',
  };
}

/** A release of `files`, signed by the trust's release key and verified for install. */
export function signedRelease(
  trust: Trust,
  sequence: number,
  files: TestFiles,
  overrides: Record<string, unknown> = {},
): TestRelease {
  const manifest = releaseManifest(files, { sequence, ...overrides });
  const bytes = signRelease(manifest, [trust.releaseKey]);
  const verified = verifyRelease(bytes, trust.context('install'));
  if (!verified.ok) throw new Error(`the test release does not verify: ${verified.reason}`);
  const bytesBySha = new Map<string, Buffer>();
  for (const [index, file] of verified.manifest.files.entries()) {
    const content = Object.values(files)[index];
    if (content !== undefined) bytesBySha.set(file.sha256, fileBytes(content));
  }
  const key = { sequence, manifestHash: verified.manifestHash };
  return {
    release: { bytes, manifest: verified.manifest, manifestHash: verified.manifestHash },
    key,
    id: `${sequence}-${verified.manifestHash.slice(0, 12)}`,
    bytesBySha,
  };
}

/** A temporary device; `cleanup` removes it. */
export async function makeDevice(trust: Trust = makeTrust()): Promise<Device> {
  const base = await mkdtemp(join(tmpdir(), 'tinnox-stage-'));
  const trustDir = join(base, 'trust');
  await mkdir(trustDir);
  await writeFile(join(trustDir, ROOTS_FILE), trust.rootsBytes);
  await writeFile(join(trustDir, KEYSET_FILE), trust.keySetBytes);
  const factory = await writeReleaseTree(base, {
    signers: [],
    name: 'factory',
    manifest: releaseManifest(undefined, { sequence: 1 }),
  });

  const dataRoot = join(base, 'data');
  const paths = pathsUnder(dataRoot);
  const { updateDir } = paths;
  await mkdir(paths.releasesDir, { recursive: true, mode: 0o700 });
  await mkdir(updateDir, { mode: 0o700 });
  await mkdir(join(dataRoot, 'player'), { mode: 0o700 });

  const old = signedRelease(trust, 12, {
    'bundle/index.html': '<!doctype html><title>12</title>',
    'supervisor/main.js': 'process.exit(0); // 12\n',
    'supervisor/package.json': '{"type":"module"}\n',
  });
  const oldFiles: Record<string, Buffer> = {};
  for (const file of old.release.manifest.files) {
    oldFiles[file.path] = old.bytesBySha.get(file.sha256) ?? Buffer.alloc(0);
  }
  await writeReleaseTree(paths.releasesDir, {
    signers: [],
    files: oldFiles,
    releaseFile: old.release.bytes,
    name: old.id,
  });
  const next = signedRelease(trust, 13, nextFiles());

  const initialSelection: Selection = { ...EMPTY_SELECTION, current: old.key, level: 1 };
  const initialMarks: Marks = {
    floor: 9,
    confirmed: [{ release: old.key, minSequence: 9 }],
    bad: [],
    level: 1,
  };
  await writeSelection(updateDir, initialSelection);
  await writeMarks(updateDir, initialMarks);
  return {
    base,
    trust,
    trustDir,
    factoryDir: factory.dir,
    dataRoot,
    paths,
    updateDir,
    old,
    next,
    context: trust.context('install'),
    initialSelection,
    initialMarks,
  };
}

export async function cleanup(device: Device): Promise<void> {
  // A test may have left a directory that cannot be listed or written, which `rm` does not delete.
  await chmod(device.paths.releasesDir, 0o755).catch(() => undefined);
  for (const name of await readdir(device.paths.releasesDir).catch(() => [])) {
    await chmod(join(device.paths.releasesDir, name), 0o700).catch(() => undefined);
  }
  await rm(device.base, { recursive: true, force: true });
}

/** What a source was asked for: each request's file and offset. */
export interface SourceLog {
  readonly requests: { readonly sha256: string; readonly offset: number }[];
}

/** Serves a release's files in chunks of `chunk` bytes from the offset asked for. */
export function sourceOf(
  release: TestRelease,
  options: { chunk?: number; log?: SourceLog; bytes?: (file: ReleaseFile) => Buffer } = {},
): FileSource {
  const chunk = options.chunk ?? 1500;
  return async function* serve(file: ReleaseFile, offset: number) {
    options.log?.requests.push({ sha256: file.sha256, offset });
    const bytes = options.bytes?.(file) ?? release.bytesBySha.get(file.sha256);
    if (bytes === undefined) throw new Error('the source has no such file');
    for (let at = offset; at < bytes.length; at += chunk) {
      yield bytes.subarray(at, Math.min(at + chunk, bytes.length));
      await Promise.resolve();
    }
  };
}

/** One byte of `bytes` changed, as a card changes it. */
export function withByteChanged(bytes: Uint8Array, at: number): Buffer {
  const changed = Buffer.from(bytes);
  changed[at] = (changed[at] ?? 0) ^ 0x01;
  return changed;
}

/** A `release.json` with its first signature in the envelope `count` times. */
function withSignatures(whole: Buffer, count: number): Buffer {
  const lineEnd = whole.indexOf(0x0a);
  const envelope = JSON.parse(whole.toString('utf8', 0, lineEnd)) as { signatures: unknown[] };
  const signatures = Array.from({ length: count }, () => envelope.signatures[0]);
  return Buffer.concat([
    Buffer.from(JSON.stringify({ ...envelope, signatures })),
    whole.subarray(lineEnd),
  ]);
}

/**
 * What a card can leave of the `release.json` of an installed release (null: no such file), with the
 * reason the launcher's check then gives under every key set. All of them are judged by stage.ts
 * from the bytes alone (BYTES_REFUSED, and the manifest line against the directory's name); a changed
 * signature is not here, as the key set held has a part in it (neverPasses). The last two take more than a changed byte; they are refused by the same reading of the envelope.
 */
export const CARD_DAMAGE: Readonly<
  Record<string, { readonly reason: TreeRefusal; readonly of: (whole: Buffer) => Buffer | null }>
> = {
  gone: { reason: 'missing', of: () => null },
  empty: { reason: 'framing', of: () => Buffer.alloc(0) },
  'cut short': { reason: 'framing', of: (whole) => whole.subarray(0, -100) },
  'all zero bytes': { reason: 'framing', of: (whole) => Buffer.alloc(whole.length) },
  'a changed byte in the envelope': {
    reason: 'envelope',
    of: (whole) => withByteChanged(whole, 0),
  },
  'longer than any release.json': {
    reason: 'too_large',
    of: (whole) => Buffer.concat([whole, Buffer.alloc(maxSignedFileBytes(RELEASE_KIND))]),
  },
  'a changed byte in the manifest line': {
    reason: 'signature',
    of: (whole) => withByteChanged(whole, whole.length - 20),
  },
  'five signatures': { reason: 'too_many_signatures', of: (whole) => withSignatures(whole, 5) },
  'one key id twice': { reason: 'duplicate_key_id', of: (whole) => withSignatures(whole, 2) },
};

/** Puts `bytes` in the place of the `release.json` of the release directory `dir` (null: removes it). */
export async function replaceReleaseFile(dir: string, bytes: Uint8Array | null): Promise<void> {
  const file = join(dir, RELEASE_FILE);
  await rm(file, { recursive: true, force: true });
  if (bytes !== null) await writeFile(file, bytes, { mode: 0o444 });
}

/** One character of `bytes` changed to another that a key id and a signature may both hold. */
function withCharacterChanged(bytes: Uint8Array, after: string, plus: number): Buffer {
  const changed = Buffer.from(bytes);
  const at = changed.indexOf(after) + after.length + plus;
  changed[at] = changed[at] === 0x61 ? 0x62 : 0x61;
  return changed;
}

/** `release.json` with its first signature changed, and its envelope still one that reads. */
export const withSignatureChanged = (whole: Uint8Array): Buffer =>
  withCharacterChanged(whole, '"sig":"', 13);

/** `release.json` with its first key id changed to another that reads. */
export const withKeyIdChanged = (whole: Uint8Array): Buffer =>
  withCharacterChanged(whole, '"keyId":"', 0);

/** Does `change` to the `release.json` of the release directory `dir`. */
export const changeReleaseFile = async (
  dir: string,
  change: (whole: Uint8Array) => Buffer,
): Promise<void> => replaceReleaseFile(dir, change(await readFile(join(dir, RELEASE_FILE))));

export const LISTED_FILE = 'a listed file that never reads';

/**
 * The damage that makes a release directory `dir` one that no one can read (stage.ts, `UNREADABLE`):
 * the launcher never starts it, and only repair mode replaces it, when it is its target (CMS-319). Any
 * file of the copy that never reads does it: the release.json, or one of the files it lists, which hold
 * far more bytes. With a listed file (LISTED_FILE), the copy also gives way once its key is revoked:
 * the launcher's check judges the key before it reads that file.
 */
export const CANNOT_READ: Readonly<Record<string, (dir: string) => Promise<void>>> = {
  'a release.json that never reads': (dir) => chmod(join(dir, RELEASE_FILE), 0o000),
  [LISTED_FILE]: (dir) => chmod(join(dir, 'supervisor/main.js'), 0o000),
  'a directory that never reads': (dir) => chmod(dir, 0o000),
  'a file in the place of the directory': async (dir) => {
    await rm(dir, { recursive: true });
    await writeFile(dir, 'not a directory');
  },
};

/** Damage that leaves a copy which reads, never starts, and gives way to nothing (`kept`). */
export const NEVER_REPAIRED: Readonly<Record<string, (dir: string) => Promise<void>>> = {
  'a changed byte in a key id': (dir) => changeReleaseFile(dir, withKeyIdChanged),
};

/** Whether `damage` of CANNOT_READ is none here: root reads a file of mode 000. */
export const readsAsRoot = (damage: string): boolean =>
  damage.endsWith('never reads') && process.getuid?.() === 0;

/** The launcher's paths for a data root of the device's (the trust and factory stay put). */
export function launcherView(device: Device, dataRoot: string) {
  return {
    releasesDir: join(dataRoot, 'releases'),
    updateDir: join(dataRoot, 'update'),
    trustDir: device.trustDir,
    factoryDir: device.factoryDir,
  };
}

/**
 * Decides one event on the files under `dataRoot`, as the launcher's runEvent does: the key set
 * held now, the names in releases/, and each release the decision asks for checked whole by
 * facts.ts. The selection and the marks are read from the disk unless given.
 */
export async function decideOn(
  device: Device,
  dataRoot: string,
  event: LauncherEvent,
  given: { selection?: Selection | null; marks?: Marks | null } = {},
): Promise<{ decision: Decision; facts: ReadonlyMap<ReleaseId, ReleaseFacts> }> {
  const view = launcherView(device, dataRoot);
  const trust = await loadTrust({
    trustDir: view.trustDir,
    dataKeySetPath: join(view.updateDir, KEYSET_FILE),
  });
  const keySet = trust.ok ? trust.keySet : null;
  const selection =
    given.selection !== undefined
      ? given.selection
      : (await readSelection(view.updateDir)).selection;
  const marks = given.marks !== undefined ? given.marks : (await readMarks(view.updateDir)).marks;
  const installed = await readdir(view.releasesDir);
  const facts = new Map<ReleaseId, ReleaseFacts>();
  for (;;) {
    const step = decide({
      selection,
      marks,
      installed,
      facts,
      event,
      keysetFloor: keySet?.minSequence ?? 0,
    });
    if (step.kind === 'decided') return { decision: step.decision, facts };
    if (facts.has(step.release)) throw new Error('the selection asked for a release twice');
    const checked = await checkRelease(step.release, {
      releasesDir: view.releasesDir,
      factoryDir: view.factoryDir,
      keySet,
      product: device.context.product,
      environment: device.context.environment,
    });
    facts.set(step.release, checked.facts);
  }
}
