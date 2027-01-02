// Staging on the real disk (stage.ts): the decide step's part, the space, D1 with its resume rule,
// D2 to D7, and what each failure leaves. What a power cut leaves is stage.crash.test.ts.
import { rmSync, truncateSync, writeFileSync } from 'node:fs';
import {
  appendFile,
  chmod,
  link,
  lstat,
  mkdir,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { keptAsItIs, type Directory } from './decision-search.test-support.ts';
import { realFileOps, type EntryInfo, type FileOps } from './fs-ops.ts';
import { readRoots, verifyKeySet, type KeyRecord } from './keyset.ts';
import {
  keySetBody,
  makeKey,
  rootsJson,
  signKeySet,
  signRelease,
  type TestKey,
} from './release.test-support.ts';
import {
  MAX_RELEASE_BYTES,
  maxSignedFileBytes,
  RELEASE_KIND,
  verifyRelease,
  type ReleaseContext,
} from './release.ts';
import { writeSelection } from './selection-files.ts';
import { EMPTY_SELECTION } from './selection.ts';
import { checkReleaseTree, type TreeRefusal } from './tree-check.ts';
import {
  BYTES_REFUSED,
  checkSpace,
  downloadDirOf,
  fetchFile,
  inspectTarget,
  installRelease,
  KEY_REFUSED,
  PART_SUFFIX,
  prepareDownload,
  prepareTarget,
  STAGING_PREFIX,
  stageRelease,
  SYNCED_SUFFIX,
  TARGET_DAMAGE,
  TRASH_PREFIX,
  UNREADABLE,
  UPDATE_BUDGET_BYTES,
  type FileSource,
  type InstallResult,
  type TargetCheck,
  type VerifiedReleaseFile,
} from './stage.ts';
import {
  CANNOT_READ,
  CARD_DAMAGE,
  changeReleaseFile,
  cleanup,
  makeDevice,
  nextFiles,
  patterned,
  readsAsRoot,
  replaceReleaseFile,
  signedRelease,
  sourceOf,
  withByteChanged,
  type Device,
  type SourceLog,
  type TestRelease,
  withKeyIdChanged,
  withSignatureChanged,
} from './stage.test-support.ts';

const devices: Device[] = [];
afterEach(async () => {
  for (const device of devices.splice(0)) await cleanup(device);
});

async function device(): Promise<Device> {
  const made = await makeDevice();
  devices.push(made);
  return made;
}

const install = (
  dev: Device,
  source: FileSource,
  fs: FileOps = realFileOps,
  release: TestRelease = dev.next,
  running = dev.old.key,
) =>
  installRelease(
    {
      fs,
      paths: dev.paths,
      context: dev.context,
      source,
      running,
      keepFreeBytes: 0,
      syncEveryBytes: 4096,
    },
    release.release,
  );

/**
 * Key set version 2 of the device's roots: the device's release key with `status` (or left out
 * when null), and a new active key. Returns the context that holds it and the new key.
 */
function rotated(dev: Device, status: 'retired' | 'revoked' | null) {
  const second = makeKey();
  const keys = [
    { key: second },
    ...(status === null ? [] : [{ key: dev.trust.releaseKey, status }]),
  ];
  const bytes = signKeySet(keySetBody({ version: 2, keys }), [
    dev.trust.rootKeys[0]!,
    dev.trust.rootKeys[1]!,
  ]);
  const roots = readRoots(rootsJson(dev.trust.rootKeys, 2));
  if (!roots.ok) throw new Error('the roots do not read');
  const keySet = verifyKeySet(bytes, roots.roots, dev.trust.keySet);
  if (!keySet.ok) throw new Error(`key set 2 does not verify: ${keySet.reason}`);
  const context: ReleaseContext = { ...dev.context, keySet: keySet.keySet };
  return { context, second };
}

/** The device's next release signed again by `key`: the same line 2, so the same manifest hash. */
function signedAgain(dev: Device, key: TestKey, context: ReleaseContext): VerifiedReleaseFile {
  const line2 = Buffer.from(dev.next.release.bytes).toString('utf8').split('\n')[1] ?? '';
  const bytes = signRelease(line2, [key]);
  const verified = verifyRelease(bytes, { ...context, purpose: 'install' });
  if (!verified.ok) throw new Error(`the re-signed release does not verify: ${verified.reason}`);
  expect(verified.manifestHash).toBe(dev.next.release.manifestHash);
  return { bytes, manifest: verified.manifest, manifestHash: verified.manifestHash };
}

const finalDir = (dev: Device) => join(dev.paths.releasesDir, dev.next.id);

/** The release's largest file, which takes several chunks and syncs. */
const bigFile = (dev: Device) => {
  const file = dev.next.release.manifest.files.find((f) => f.path === 'bundle/assets/app.js');
  if (file === undefined) throw new Error('no app.js');
  return file;
};

/** A source that stops (ends its stream) after `limit` bytes of each request. */
const stoppingAfter = (dev: Device, limit: number, log?: SourceLog): FileSource =>
  async function* serve(file, offset) {
    log?.requests.push({ sha256: file.sha256, offset });
    const bytes = dev.next.bytesBySha.get(file.sha256) ?? Buffer.alloc(0);
    let sent = 0;
    for (let at = offset; at < bytes.length && sent < limit; at += 1000) {
      const piece = bytes.subarray(at, Math.min(at + 1000, bytes.length, offset + limit));
      sent += piece.length;
      yield piece;
    }
  };

describe('installRelease', () => {
  it('installs the release under its final name, whole, read-only, with nothing left over', async () => {
    const dev = await device();
    const log: SourceLog = { requests: [] };
    expect(await install(dev, sourceOf(dev.next, { log }))).toEqual({
      kind: 'staged',
      already: false,
    });
    const tree = await checkReleaseTree(finalDir(dev), dev.trust.context('start'));
    expect(tree.ok).toBe(true);
    expect((await lstat(join(finalDir(dev), 'bundle/assets/app.js'))).mode & 0o777).toBe(0o444);
    expect((await lstat(join(finalDir(dev), 'release.json'))).mode & 0o777).toBe(0o444);
    // The two paths with the same bytes are one download and one inode.
    const a = await lstat(join(finalDir(dev), 'bundle/assets/app.js'));
    const b = await lstat(join(finalDir(dev), 'bundle/assets/copy/app.js'));
    expect(a.ino).toBe(b.ino);
    expect(log.requests.filter((r) => r.sha256 === bigFile(dev).sha256)).toHaveLength(1);
    expect((await readdir(dev.paths.releasesDir)).sort()).toEqual([dev.old.id, dev.next.id].sort());
    expect(await readdir(dev.paths.downloadRoot)).toEqual([]);
  });

  it('finds an installed release staged and fetches nothing', async () => {
    const dev = await device();
    await install(dev, sourceOf(dev.next));
    const log: SourceLog = { requests: [] };
    expect(await install(dev, sourceOf(dev.next, { log }))).toEqual({
      kind: 'staged',
      already: true,
    });
    expect(log.requests).toEqual([]);
  });

  it('removes the download a cut after D7 left behind', async () => {
    const dev = await device();
    await install(dev, sourceOf(dev.next));
    const dir = downloadDirOf(dev.paths, dev.next.release.manifestHash);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, bigFile(dev).sha256), 'left');
    expect((await install(dev, sourceOf(dev.next))).kind).toBe('staged');
    expect(await readdir(dev.paths.downloadRoot)).toEqual([]);
  });

  it('removes a staging tree an earlier stage left, read-only directories and all', async () => {
    const dev = await device();
    const left = join(dev.paths.releasesDir, '.staging-0123456789abcdef');
    await mkdir(join(left, 'bundle'), { recursive: true });
    await writeFile(join(left, 'bundle', 'x'), 'x', { mode: 0o444 });
    await chmod(join(left, 'bundle'), 0o500);
    await chmod(left, 0o500);
    expect((await install(dev, sourceOf(dev.next))).kind).toBe('staged');
    expect((await readdir(dev.paths.releasesDir)).sort()).toEqual([dev.old.id, dev.next.id].sort());
  });

  it('says which file did not finish, and keeps what came', async () => {
    const dev = await device();
    const result = await install(dev, stoppingAfter(dev, 5000));
    const index = dev.next.release.manifest.files.indexOf(bigFile(dev));
    expect(result).toEqual({
      kind: 'file_failed',
      file: index,
      reason: 'incomplete',
      resumed: false,
    });
    const log: SourceLog = { requests: [] };
    expect((await install(dev, sourceOf(dev.next, { log }))).kind).toBe('staged');
    // Files before it are kept; app.js goes on from its synced length.
    expect(log.requests).toEqual([
      { sha256: bigFile(dev).sha256, offset: 5000 },
      ...log.requests.slice(1),
    ]);
  });

  it('refuses a release the space cannot hold', async () => {
    const dev = await device();
    const tooFull = await installRelease(
      {
        fs: realFileOps,
        paths: dev.paths,
        context: dev.context,
        source: sourceOf(dev.next),
        running: dev.old.key,
        keepFreeBytes: Number.MAX_SAFE_INTEGER,
      },
      dev.next.release,
    );
    expect(tooFull).toMatchObject({ kind: 'no_space', space: { reason: 'free_space' } });
    expect(await readdir(dev.paths.releasesDir)).toEqual([dev.old.id]);
  });

  it('counts the space after a staging tree left behind is gone, not with its links', async () => {
    const dev = await device();
    // Every file is downloaded; a stage that stopped left a tree that links the largest.
    const dir = await prepareDownload(realFileOps, dev.paths, dev.next.release.manifestHash);
    for (const file of dev.next.release.manifest.files) {
      await writeFile(join(dir, file.sha256), dev.next.bytesBySha.get(file.sha256) ?? '');
    }
    const need = (await checkSpace(realFileOps, dev.paths, dev.next.release, 0)).needBytes;
    const left = join(dev.paths.releasesDir, '.staging-0123456789abcdef');
    await mkdir(left);
    await link(join(dir, bigFile(dev).sha256), join(left, 'app.js'));
    // The partition has exactly the room still needed. Counted with the tree's links, the
    // largest file would be needed once more.
    const exact: FileOps = { ...realFileOps, freeBytes: async () => need };
    expect(await install(dev, sourceOf(dev.next), exact)).toEqual({
      kind: 'staged',
      already: false,
    });
  });

  it('takes what the caller found at the final name, and does not check the tree again', async () => {
    const dev = await device();
    await install(dev, sourceOf(dev.next));
    const found = await inspectTarget(realFileOps, dev.paths, dev.next.key, dev.context);
    expect(found).toEqual({ kind: 'whole', manifest: dev.next.release.manifest });
    // Changed since: a second check would call it damaged and fetch it again.
    const page = join(finalDir(dev), 'bundle/index.html');
    await rm(page);
    await writeFile(page, 'changed');
    const log: SourceLog = { requests: [] };
    const result = await installRelease(
      {
        fs: realFileOps,
        paths: dev.paths,
        context: dev.context,
        source: sourceOf(dev.next, { log }),
        running: dev.old.key,
        keepFreeBytes: 0,
      },
      dev.next.release,
      found,
    );
    expect(result).toEqual({ kind: 'staged', already: true });
    expect(log.requests).toEqual([]);
  });

  it('never installs over the running release, and leaves it as it is', async () => {
    const dev = await device();
    const log: SourceLog = { requests: [] };
    await expect(
      install(dev, sourceOf(dev.old, { log }), realFileOps, dev.old, dev.old.key),
    ).rejects.toThrow('running release');
    expect(await readdir(dev.paths.releasesDir)).toEqual([dev.old.id]);
    expect(log.requests).toEqual([]);
  });
});

/** An install of `release` over what the device holds, under the key set of `context`. */
const again = (
  dev: Device,
  release: VerifiedReleaseFile,
  context: ReleaseContext,
  fs: FileOps = realFileOps,
) => ({
  with: (source: FileSource, running = dev.old.key) =>
    installRelease({ fs, paths: dev.paths, context, source, running, keepFreeBytes: 0 }, release),
});
const heldBytes = (dev: Device) => readFile(join(finalDir(dev), 'release.json'));
const names = async (dev: Device) => (await readdir(dev.paths.releasesDir)).sort();

// CMS-298: repair mode could never put the release signed again in the place of the copy whose key
// was revoked, and had nothing else to start.
describe('installRelease over a copy whose key is revoked', () => {
  it('the same release signed again takes its place', async () => {
    const dev = await device();
    await install(dev, sourceOf(dev.next));
    const { context, second } = rotated(dev, 'revoked');
    const resigned = signedAgain(dev, second, context);
    // The held copy stays until the new one is whole: each file is asked for with it there.
    const held: boolean[] = [];
    const from = sourceOf(dev.next);
    const source: FileSource = async function* serve(file, offset) {
      held.push((await heldBytes(dev)).equals(Buffer.from(dev.next.release.bytes)));
      yield* from(file, offset);
    };
    expect(await again(dev, resigned, context).with(source)).toEqual({
      kind: 'staged',
      already: false,
    });
    expect(held.length).toBeGreaterThan(0);
    expect(held).not.toContain(false);
    expect(await inspectTarget(realFileOps, dev.paths, dev.next.key, context)).toMatchObject({
      kind: 'whole',
    });
    expect((await heldBytes(dev)).equals(Buffer.from(resigned.bytes))).toBe(true);
    expect(await names(dev)).toEqual([dev.old.id, dev.next.id].sort());
  });

  it('is installed also when the copy it replaces cannot be deleted', async () => {
    const dev = await device();
    await install(dev, sourceOf(dev.next));
    const { context, second } = rotated(dev, 'revoked');
    const resigned = signedAgain(dev, second, context);
    const stuck: FileOps = {
      ...realFileOps,
      unlink: async (path) => {
        if (path.includes('.trash-')) throw Object.assign(new Error('io'), { code: 'EIO' });
        return realFileOps.unlink(path);
      },
    };
    expect(await again(dev, resigned, context, stuck).with(sourceOf(dev.next))).toEqual({
      kind: 'staged',
      already: false,
    });
    expect((await heldBytes(dev)).equals(Buffer.from(resigned.bytes))).toBe(true);
    // What is left is the launcher's to delete at its start, and the download is gone.
    expect((await names(dev)).filter((name) => name.startsWith('.trash-'))).toHaveLength(1);
    expect(await readdir(dev.paths.downloadRoot)).toEqual([]);
  });

  it('a download that does not finish leaves the held copy where it is', async () => {
    const dev = await device();
    await install(dev, sourceOf(dev.next));
    const { context, second } = rotated(dev, 'revoked');
    const resigned = signedAgain(dev, second, context);
    const result = await again(dev, resigned, context).with(stoppingAfter(dev, 10));
    expect(result).toMatchObject({ kind: 'file_failed', reason: 'incomplete' });
    expect((await heldBytes(dev)).equals(Buffer.from(dev.next.release.bytes))).toBe(true);
  });

  it('a copy that the key set refuses too never takes its place', async () => {
    const dev = await device();
    await install(dev, sourceOf(dev.next));
    const { context } = rotated(dev, 'revoked');
    const result = await again(dev, dev.next.release, context).with(sourceOf(dev.next));
    expect(result).toMatchObject({ kind: 'stage_failed', result: { reason: 'key_revoked' } });
    expect((await heldBytes(dev)).equals(Buffer.from(dev.next.release.bytes))).toBe(true);
    expect(await names(dev)).toEqual([dev.old.id, dev.next.id].sort());
  });

  it('a file host that serves the old signature never costs a device that lost its key set the good copy', async () => {
    const dev = await device();
    // Held: release 13 signed again under the new key, which only key set 2 lists. Set 2 revokes
    // the old key, and was lost: the device holds the image's set, which knows the old key alone.
    await install(dev, sourceOf(dev.next));
    const { context, second } = rotated(dev, 'revoked');
    const resigned = signedAgain(dev, second, context);
    await again(dev, resigned, context).with(sourceOf(dev.next));
    expect((await heldBytes(dev)).equals(Buffer.from(resigned.bytes))).toBe(true);
    expect(await again(dev, dev.next.release, dev.context).with(sourceOf(dev.next))).toEqual({
      kind: 'unreadable',
    });
    expect((await heldBytes(dev)).equals(Buffer.from(resigned.bytes))).toBe(true);
  });

  it('never the release that runs, its key revoked or not', async () => {
    const dev = await device();
    await install(dev, sourceOf(dev.next));
    const { context, second } = rotated(dev, 'revoked');
    const resigned = signedAgain(dev, second, context);
    await expect(
      again(dev, resigned, context).with(sourceOf(dev.next), dev.next.key),
    ).rejects.toThrow('never installed over');
    expect((await heldBytes(dev)).equals(Buffer.from(dev.next.release.bytes))).toBe(true);
  });

  it('any other refusal keeps the held copy: the image, or a limit of its key', async () => {
    const dev = await device();
    await install(dev, sourceOf(dev.next));
    const { context, second } = rotated(dev, 'retired');
    const resigned = signedAgain(dev, second, context);
    // The key that signed the held copy may no longer sign for this product; the new one may.
    const keys = new Map(
      [...context.keySet.keys].map(([id, key]) => [
        id,
        id === dev.trust.releaseKey.keyId ? { ...key, products: ['another-product'] } : key,
      ]),
    );
    const narrowed: ReleaseContext = { ...context, keySet: { ...context.keySet, keys } };
    for (const other of [{ ...context, product: 'another-product' }, narrowed]) {
      expect(await again(dev, resigned, other).with(sourceOf(dev.next))).toEqual({
        kind: 'unreadable',
      });
    }
    expect((await heldBytes(dev)).equals(Buffer.from(dev.next.release.bytes))).toBe(true);
  });
});

// CMS-312: a copy whose release.json the card damaged never started again and never gave way, so the
// release could not be installed on that device.
describe('installRelease over a copy whose release.json is damaged', () => {
  /** A device that holds release 13 with `damage` done to its release.json. */
  async function holding(damage: (file: string, whole: Buffer) => Promise<void>): Promise<Device> {
    const dev = await device();
    await install(dev, sourceOf(dev.next));
    await damage(join(finalDir(dev), 'release.json'), Buffer.from(dev.next.release.bytes));
    return dev;
  }
  const withBytes = (of: (whole: Buffer) => Buffer | null) =>
    holding((file, whole) => replaceReleaseFile(dirname(file), of(whole)));
  const inspect = (dev: Device, context = dev.context, key = dev.next.key) =>
    inspectTarget(realFileOps, dev.paths, key, context);

  const GIVES_WAY: [string, TreeRefusal, () => Promise<Device>][] = [
    ...Object.entries(CARD_DAMAGE).map(
      ([name, { reason, of }]): [string, TreeRefusal, () => Promise<Device>] => [
        name,
        reason,
        () => withBytes(of),
      ],
    ),
    [
      'a directory in its place',
      'not_regular',
      () =>
        holding(async (file) => {
          await rm(file);
          await mkdir(file);
        }),
    ],
    [
      'a link in its place, to the whole file',
      'not_regular',
      () =>
        holding(async (file, whole) => {
          const beside = join(dirname(dirname(file)), 'release.json.whole');
          await writeFile(beside, whole);
          await rm(file);
          await symlink(beside, file);
        }),
    ],
  ];

  it.each(GIVES_WAY)(
    '%s: refused under every key set, and the same release takes its place once verified',
    async (_name, reason, held) => {
      const dev = await held();
      // The bytes alone decide: each key set a device can come to hold refuses them alike.
      const sets = [
        dev.context,
        ...(['retired', 'revoked', null] as const).map((s) => rotated(dev, s).context),
      ];
      for (const context of sets) {
        expect(
          await checkReleaseTree(finalDir(dev), { ...context, purpose: 'start' }),
        ).toMatchObject({ ok: false, reason, signed: false });
        expect(await inspect(dev, context)).toEqual({ kind: 'gives_way' });
      }
      // The held copy stays until the new one is whole: each file is asked for with it there.
      const before = (await lstat(finalDir(dev))).ino;
      const there: boolean[] = [];
      const from = sourceOf(dev.next);
      const source: FileSource = async function* serve(file, offset) {
        there.push((await lstat(finalDir(dev))).ino === before);
        yield* from(file, offset);
      };
      expect(await install(dev, source)).toEqual({ kind: 'staged', already: false });
      expect(there.length).toBeGreaterThan(0);
      expect(there).not.toContain(false);
      expect(await inspect(dev)).toMatchObject({ kind: 'whole' });
      expect((await names(dev)).filter((name) => name.startsWith('.'))).toEqual([]);
    },
  );

  it('a changed signature, every single bit of it: gives way, and the same release takes its place once verified', async () => {
    const dev = await withBytes((whole) => whole);
    const whole = Buffer.from(dev.next.release.bytes);
    const from = whole.indexOf('"sig":"') + 7;
    const reasons = new Set<string>();
    // 64 bytes in base64: 88 characters, 8 bits each.
    expect(whole.indexOf('"', from) - from).toBe(88);
    for (let bit = from * 8; bit < (from + 88) * 8; bit++) {
      const changed = Buffer.from(whole);
      changed[bit >> 3] = (changed[bit >> 3] ?? 0) ^ (1 << (bit & 7));
      await replaceReleaseFile(finalDir(dev), changed);
      const tree = await checkReleaseTree(finalDir(dev), dev.trust.context('start'));
      reasons.add(tree.ok ? 'passes' : tree.reason);
      expect(await inspect(dev), `bit ${String(bit - from * 8)}`).toEqual({ kind: 'gives_way' });
    }
    // Some changes break the envelope; the others leave one that reads and that no key verifies.
    expect([...reasons].sort()).toEqual(['envelope', 'framing', 'signature']);

    await replaceReleaseFile(finalDir(dev), withSignatureChanged(whole));
    // No new copy that verifies, no change.
    const held = await heldBytes(dev);
    expect(await install(dev, stoppingAfter(dev, 10))).toMatchObject({ reason: 'incomplete' });
    expect((await heldBytes(dev)).equals(held)).toBe(true);
    expect(await install(dev, sourceOf(dev.next))).toEqual({ kind: 'staged', already: false });
    expect((await heldBytes(dev)).equals(whole)).toBe(true);
    expect((await names(dev)).filter((name) => name.startsWith('.'))).toEqual([]);
  }, 30_000);

  it('a changed key id: kept, as it looks like a copy under a key the key set held does not list', async () => {
    const dev = await withBytes(withKeyIdChanged);
    const held = await heldBytes(dev);
    expect(await checkReleaseTree(finalDir(dev), dev.trust.context('start'))).toMatchObject({
      reason: 'signature',
    });
    expect(await inspect(dev)).toEqual({ kind: 'kept' });
    const log: SourceLog = { requests: [] };
    expect(await install(dev, sourceOf(dev.next, { log }))).toEqual({ kind: 'unreadable' });
    expect(log.requests).toEqual([]);
    expect((await heldBytes(dev)).equals(held)).toBe(true);
  });

  // The record of the copy's own key in the key set held: what it makes of the whole copy, and of one
  // whose signature changed. Only a key whose signature could be checked makes the second final.
  const OTHER = 'https://other.example.test';
  it.each<[string, Partial<KeyRecord> | null, TargetCheck['kind'], TargetCheck['kind']]>([
    ['active', {}, 'whole', 'gives_way'],
    ['retired', { status: 'retired' }, 'whole', 'gives_way'],
    ['revoked', { status: 'revoked' }, 'gives_way', 'gives_way'],
    ['out of its range', { sequences: { from: 1, to: 12 } }, 'kept', 'gives_way'],
    ['for another environment', { environments: [OTHER] }, 'kept', 'gives_way'],
    ['for another product', { products: ['another-product'] }, 'kept', 'gives_way'],
    ['of an unknown algorithm', { algorithm: 'ed448', publicKey: null }, 'kept', 'kept'],
    ['not listed', null, 'kept', 'kept'],
  ])('its key %s: the whole copy and a changed signature', async (_name, limits, good, changed) => {
    const dev = await withBytes((whole) => whole);
    const keys = new Map(
      limits === null
        ? []
        : [...dev.context.keySet.keys].map(([id, key]) => [id, { ...key, ...limits }] as const),
    );
    const context = { ...dev.context, keySet: { ...dev.context.keySet, keys } };
    expect((await inspect(dev, context)).kind).toBe(good);
    await changeReleaseFile(finalDir(dev), withSignatureChanged);
    expect((await inspect(dev, context)).kind).toBe(changed);
  });

  it('a changed signature beside a good one under a key the key set held does not list: kept, and whole under the set that lists it', async () => {
    const dev = await withBytes((whole) => whole);
    const { context, second } = rotated(dev, 'retired');
    const line2 = Buffer.from(dev.next.release.bytes).toString('utf8').split('\n')[1] ?? '';
    const both = signRelease(line2, [dev.trust.releaseKey, second]);
    await replaceReleaseFile(finalDir(dev), withSignatureChanged(both));
    expect(await checkReleaseTree(finalDir(dev), dev.trust.context('start'))).toMatchObject({
      reason: 'signature',
    });
    expect(await inspect(dev)).toEqual({ kind: 'kept' });
    expect(await install(dev, sourceOf(dev.next))).toEqual({ kind: 'unreadable' });
    expect(await inspect(dev, context)).toMatchObject({ kind: 'whole' });
  });

  // The release.json is read before a signature verifies, and each file it lists after. Only repair
  // mode replaces such a copy (below, CMS-319).
  it.each([
    ['release.json', false],
    ['supervisor/main.js', true],
  ])(
    'a %s that cannot be read now: kept by an ordinary install, and whole again when the read passes',
    async (name, signed) => {
      if (process.getuid?.() === 0) return;
      const dev = await withBytes((whole) => whole);
      await chmod(join(finalDir(dev), name), 0o000);
      expect(await checkReleaseTree(finalDir(dev), dev.trust.context('start'))).toMatchObject({
        reason: 'io',
        signed,
      });
      expect(await inspect(dev)).toEqual({ kind: 'unreadable' });
      expect(await install(dev, sourceOf(dev.next))).toEqual({ kind: 'unreadable' });
      await chmod(join(finalDir(dev), name), 0o444);
      expect(await inspect(dev)).toMatchObject({ kind: 'whole' });
    },
  );

  it('an envelope with no signature: gives way, as there is none that a key set could verify', async () => {
    const line2 = (whole: Buffer) => whole.toString('utf8').split('\n')[1] ?? '';
    const dev = await withBytes((whole) => signRelease(line2(whole), []));
    for (const context of [dev.context, rotated(dev, null).context]) {
      expect(await checkReleaseTree(finalDir(dev), { ...context, purpose: 'start' })).toMatchObject(
        { reason: 'signature' },
      );
      expect(await inspect(dev, context)).toEqual({ kind: 'gives_way' });
    }
    expect(await install(dev, sourceOf(dev.next))).toEqual({ kind: 'staged', already: false });
    expect(await inspect(dev)).toMatchObject({ kind: 'whole' });
  });

  /** The device's context with `limits` on each key of its key set. */
  function narrowedOn(dev: Device, limits: Partial<KeyRecord>): ReleaseContext {
    const keys = [...dev.context.keySet.keys].map(
      ([id, key]) => [id, { ...key, ...limits }] as const,
    );
    return { ...dev.context, keySet: { ...dev.context.keySet, keys: new Map(keys) } };
  }

  it('a whole copy that the image or the limits of its key refuse: kept', async () => {
    const dev = await device();
    await install(dev, sourceOf(dev.next));
    const narrowed = (limits: Partial<KeyRecord>) => narrowedOn(dev, limits);
    const refusals: [TreeRefusal, ReleaseContext][] = [
      ['wrong_product', { ...dev.context, product: 'another-product' }],
      ['wrong_environment', { ...dev.context, environment: 'https://other.example.test' }],
      ['requires_unmet', { ...dev.context, nodeVersion: '1.0.0' }],
      ['key_product', narrowed({ products: ['another-product'] })],
      ['key_environment', narrowed({ environments: ['https://other.example.test'] })],
      ['out_of_range', narrowed({ sequences: { from: 1, to: 12 } })],
    ];
    for (const [reason, context] of refusals) {
      expect(await checkReleaseTree(finalDir(dev), { ...context, purpose: 'start' })).toMatchObject(
        { reason, signed: true },
      );
      expect(await inspect(dev, context)).toEqual({ kind: 'kept' });
    }
    // Also with a manifest line that is not this name's: a signature verified, so what the image or
    // the key refuses is asked first, and the line is not.
    await replaceReleaseFile(finalDir(dev), dev.old.release.bytes);
    const other = { ...dev.context, product: 'another-product' };
    expect(await checkReleaseTree(finalDir(dev), { ...other, purpose: 'start' })).toMatchObject({
      reason: 'wrong_product',
      signed: true,
    });
    expect(await inspect(dev, other)).toEqual({ kind: 'kept' });
  });

  /**
   * inspectTarget with `change` done to the release.json between the check's read and the second one:
   * the check asks the key set for a key in between.
   */
  async function changedBetweenReads(
    dev: Device,
    change: (file: string) => void,
    held: ReleaseContext = dev.context,
  ) {
    const file = join(finalDir(dev), 'release.json');
    await chmod(file, 0o644);
    let asked = 0;
    class Changing extends Map<string, KeyRecord> {
      override get(id: string): KeyRecord | undefined {
        asked += 1;
        if (asked === 1) change(file);
        return super.get(id);
      }
    }
    const { keySet } = held;
    const context = { ...held, keySet: { ...keySet, keys: new Changing(keySet.keys) } };
    const found = await inspect(dev, context);
    expect(asked).toBeGreaterThan(0);
    return found;
  }

  it.each([
    ['is gone', (file: string) => rmSync(file)],
    ['does not frame', (file: string) => truncateSync(file, 100)],
  ])('a manifest line that changed, when the second read of it %s: kept', async (_name, change) => {
    const dev = await withBytes((whole) => withByteChanged(whole, whole.length - 20));
    expect(await inspect(dev)).toEqual({ kind: 'gives_way' });
    expect(await changedBetweenReads(dev, change)).toEqual({ kind: 'kept' });
  });

  it('a changed signature in the first read and the good one in the second: kept, and whole at the next check', async () => {
    const dev = await withBytes(withSignatureChanged);
    expect(await inspect(dev)).toEqual({ kind: 'gives_way' });
    const good = (file: string) => writeFileSync(file, dev.next.release.bytes);
    expect(await changedBetweenReads(dev, good)).toEqual({ kind: 'kept' });
    expect(await inspect(dev)).toMatchObject({ kind: 'whole' });
  });

  it.each<[string, TreeRefusal, (dev: Device) => ReleaseContext]>([
    [
      'the range of its key refuses',
      'out_of_range',
      (dev) => narrowedOn(dev, { sequences: { from: 1, to: 12 } }),
    ],
    [
      'this image refuses for its product',
      'wrong_product',
      (dev) => ({ ...dev.context, product: 'another-product' }),
    ],
  ])(
    'a changed signature in the first read, and in the second the good one, which %s: kept',
    async (_name, reason, contextOf) => {
      const dev = await withBytes(withSignatureChanged);
      const context = contextOf(dev);
      expect(await inspect(dev, context)).toEqual({ kind: 'gives_way' });
      const good = (file: string) => writeFileSync(file, dev.next.release.bytes);
      expect(await changedBetweenReads(dev, good, context)).toEqual({ kind: 'kept' });
      expect(await checkReleaseTree(finalDir(dev), { ...context, purpose: 'start' })).toMatchObject(
        { reason, signed: true },
      );
      expect(await inspect(dev, context)).toEqual({ kind: 'kept' });
    },
  );

  /** A key with the directory name of release 13 and another manifest hash. */
  const twinOf = (dev: Device) => ({
    sequence: dev.next.key.sequence,
    manifestHash: dev.next.key.manifestHash.slice(0, 12).padEnd(64, '0'),
  });

  it('another manifest that passes under this name: kept', async () => {
    const dev = await device();
    await install(dev, sourceOf(dev.next));
    const twin = { ...dev.next.release, manifestHash: twinOf(dev).manifestHash };
    expect(await inspect(dev, dev.context, twinOf(dev))).toEqual({ kind: 'kept' });
    expect(await again(dev, twin, dev.context).with(sourceOf(dev.next))).toEqual({
      kind: 'unreadable',
    });
    expect(await inspect(dev)).toMatchObject({ kind: 'whole' });
  });

  it('a hash the server made up never costs a device that lost its key set the good copy', async () => {
    // Held: release 13 under a key that only the lost key set lists. The server names a release with
    // the same directory name and another hash. The name decides, so nothing is even fetched.
    const dev = await device();
    await install(dev, sourceOf(dev.next));
    const { context, second } = rotated(dev, 'revoked');
    const resigned = signedAgain(dev, second, context);
    await again(dev, resigned, context).with(sourceOf(dev.next));
    const twin = { ...dev.next.release, manifestHash: twinOf(dev).manifestHash };
    expect(await inspect(dev, dev.context, twinOf(dev))).toEqual({ kind: 'kept' });
    const log: SourceLog = { requests: [] };
    expect(await again(dev, twin, dev.context).with(sourceOf(dev.next, { log }))).toEqual({
      kind: 'unreadable',
    });
    expect(log.requests).toEqual([]);
    expect(await inspect(dev, context)).toMatchObject({ kind: 'whole' });
    expect((await heldBytes(dev)).equals(Buffer.from(resigned.bytes))).toBe(true);
    expect(await names(dev)).toEqual([dev.old.id, dev.next.id].sort());
  });

  it('no new copy that verifies, no change: wrong files, a download cut off, a key set that refuses it', async () => {
    const dev = await withBytes((whole) => whole.subarray(0, -100));
    const held = await heldBytes(dev);
    const wrong = sourceOf(dev.next, { bytes: (file) => patterned(file.bytes, 99) });
    expect(await install(dev, wrong)).toMatchObject({ reason: 'hash_mismatch' });
    expect(await install(dev, stoppingAfter(dev, 10))).toMatchObject({ reason: 'incomplete' });
    const refusing = rotated(dev, null).context;
    expect(await again(dev, dev.next.release, refusing).with(sourceOf(dev.next))).toMatchObject({
      kind: 'stage_failed',
      result: { reason: 'signature' },
    });
    expect((await heldBytes(dev)).equals(held)).toBe(true);
    expect(await names(dev)).toEqual([dev.old.id, dev.next.id].sort());
  });

  it('never the release that runs', async () => {
    const dev = await withBytes(() => null);
    await expect(
      again(dev, dev.next.release, dev.context).with(sourceOf(dev.next), dev.next.key),
    ).rejects.toThrow('never installed over');
    expect(await names(dev)).toEqual([dev.old.id, dev.next.id].sort());
    expect(await readdir(finalDir(dev))).not.toContain('release.json');
  });
});

// CMS-319: in repair mode the target of the repair is all there may be to start, and it has no other
// name to go to. So its copy, when it cannot be read, gives way to one that passed the whole check.
describe('installRelease over a copy that cannot be read, in repair mode', () => {
  const kinds = Object.entries(CANNOT_READ).filter(([name]) => !readsAsRoot(name));

  async function unreadable(damage: (dir: string) => Promise<void>): Promise<Device> {
    const dev = await device();
    await install(dev, sourceOf(dev.next));
    await damage(finalDir(dev));
    return dev;
  }
  /** What tells the held copy from another: the directory itself, moved or not. */
  const inode = async (dev: Device) => (await lstat(finalDir(dev))).ino;
  const replacing = (dev: Device, source: FileSource, fs: FileOps = realFileOps) =>
    installRelease(
      {
        fs,
        paths: dev.paths,
        context: dev.context,
        source,
        running: dev.old.key,
        keepFreeBytes: 0,
        replaceUnreadable: true,
      },
      dev.next.release,
    );
  const isWhole = async (dev: Device) =>
    (await inspectTarget(realFileOps, dev.paths, dev.next.key, dev.context)).kind === 'whole';

  it.each(kinds)(
    '%s: the new copy takes its place, once it is whole, and nothing else changes',
    async (_name, damage) => {
      const dev = await unreadable(damage);
      const before = await inode(dev);
      const found = await inspectTarget(realFileOps, dev.paths, dev.next.key, dev.context);
      expect(found).toEqual({ kind: 'unreadable' });
      const held: number[] = [];
      const from = sourceOf(dev.next);
      const source: FileSource = async function* serve(file, offset) {
        held.push(await inode(dev));
        yield* from(file, offset);
      };
      expect(await replacing(dev, source)).toEqual({ kind: 'staged', already: false });
      // While each file was fetched the old copy had the name.
      expect(new Set(held)).toEqual(new Set([before]));
      expect(await isWhole(dev)).toBe(true);
      expect(await inode(dev)).not.toBe(before);
      // The release that runs is there, and no leftover.
      const left = (await names(dev)).filter((name) => !name.startsWith(TRASH_PREFIX));
      expect(left).toEqual([dev.old.id, dev.next.id].sort());
      expect(await readdir(dev.paths.downloadRoot)).toEqual([]);
    },
  );

  it.each(kinds)(
    '%s: an ordinary install keeps it, and asks for nothing',
    async (_name, damage) => {
      const dev = await unreadable(damage);
      const before = await inode(dev);
      const log: SourceLog = { requests: [] };
      expect(await install(dev, sourceOf(dev.next, { log }))).toEqual({ kind: 'unreadable' });
      expect(log.requests).toEqual([]);
      expect(await inode(dev)).toBe(before);
    },
  );

  it('a host that fails, or serves other bytes, leaves the old copy where it is: whole, when the read passes', async () => {
    if (process.getuid?.() === 0) return;
    const dev = await unreadable(CANNOT_READ['a release.json that never reads']!);
    const before = await inode(dev);
    const wrong = sourceOf(dev.next, { bytes: (file) => patterned(file.bytes, 99) });
    expect(await replacing(dev, wrong)).toMatchObject({ reason: 'hash_mismatch' });
    expect(await replacing(dev, stoppingAfter(dev, 10))).toMatchObject({ reason: 'incomplete' });
    expect(await inode(dev)).toBe(before);
    await chmod(join(finalDir(dev), 'release.json'), 0o444);
    expect(await isWhole(dev)).toBe(true);
    // And then it is staged: nothing is asked for.
    const log: SourceLog = { requests: [] };
    expect(await replacing(dev, sourceOf(dev.next, { log }))).toEqual({
      kind: 'staged',
      already: true,
    });
    expect(log.requests).toEqual([]);
  });

  // The one thing that could cost a device a good copy: each of these may start under a later key set
  // or another image, so a host that serves the release as first published never gets its name.
  it('a copy that can be read is kept whatever the host serves: its key not listed, its key id changed, the image, its key limited, another manifest', async () => {
    const dev = await device();
    await install(dev, sourceOf(dev.next));
    const before = await inode(dev);
    const keys = new Map(
      [...dev.context.keySet.keys].map(
        ([id, key]) => [id, { ...key, sequences: { from: 1, to: 12 } }] as const,
      ),
    );
    const twin = {
      ...dev.next.release,
      manifestHash: dev.next.key.manifestHash.slice(0, 12).padEnd(64, '0'),
    };
    const cases: [ReleaseContext, VerifiedReleaseFile][] = [
      [rotated(dev, null).context, dev.next.release],
      [{ ...dev.context, product: 'another-product' }, dev.next.release],
      [{ ...dev.context, keySet: { ...dev.context.keySet, keys } }, dev.next.release],
      [dev.context, twin],
    ];
    const attempts = async () => {
      for (const [context, release] of cases) {
        const log: SourceLog = { requests: [] };
        const deps = { fs: realFileOps, paths: dev.paths, context, keepFreeBytes: 0 };
        const source = sourceOf(dev.next, { log });
        expect(
          await installRelease(
            { ...deps, source, running: dev.old.key, replaceUnreadable: true },
            release,
          ),
        ).toEqual({ kind: 'unreadable' });
        expect(log.requests).toEqual([]);
      }
    };
    await attempts();
    expect(await isWhole(dev)).toBe(true);
    await changeReleaseFile(finalDir(dev), withKeyIdChanged);
    expect(await replacing(dev, sourceOf(dev.next))).toEqual({ kind: 'unreadable' });
    expect(await inode(dev)).toBe(before);
  });

  /** A file system on which the operation that `refuses` picks fails, as a card's does. */
  const failing = (refuses: (op: string, path: string, to?: string) => boolean): FileOps => {
    const guard = (op: string, path: string, to?: string) => {
      if (refuses(op, path, to)) throw Object.assign(new Error('io'), { code: 'EIO' });
    };
    return {
      ...realFileOps,
      rename: async (from, to) => {
        guard('rename', from, to);
        return realFileOps.rename(from, to);
      },
      createFile: async (path, bytes, mode) => {
        guard('createFile', path);
        return realFileOps.createFile(path, bytes, mode);
      },
      unlink: async (path) => {
        guard('unlink', path);
        return realFileOps.unlink(path);
      },
    };
  };
  const inPlace = CANNOT_READ['a file in the place of the directory']!;

  it.each<[string, (dev: Device) => FileOps]>([
    [
      'the old copy cannot be renamed',
      (dev) => failing((op, path) => op === 'rename' && path === finalDir(dev)),
    ],
    [
      'the new copy cannot be written',
      () => failing((op, path) => op === 'createFile' && path.includes(STAGING_PREFIX)),
    ],
  ])('%s: the old one keeps the name, and a later attempt replaces it', async (_name, fsOf) => {
    const dev = await unreadable(inPlace);
    const before = await inode(dev);
    await expect(replacing(dev, sourceOf(dev.next), fsOf(dev))).rejects.toMatchObject({
      code: 'EIO',
    });
    expect(await inode(dev)).toBe(before);
    expect((await names(dev)).filter((name) => name.startsWith(TRASH_PREFIX))).toEqual([]);
    const log: SourceLog = { requests: [] };
    expect(await replacing(dev, sourceOf(dev.next, { log }))).toMatchObject({ kind: 'staged' });
    expect(log.requests).toEqual([]);
    expect(await isWhole(dev)).toBe(true);
    expect(await names(dev)).toEqual([dev.old.id, dev.next.id].sort());
  });

  it('the new copy cannot take the name that the old one gave up: the old one has it again, and a later attempt needs no host', async () => {
    const dev = await unreadable(inPlace);
    const before = await inode(dev);
    const fs = failing((op, path) => op === 'rename' && path.includes(STAGING_PREFIX));
    await expect(replacing(dev, sourceOf(dev.next), fs)).rejects.toMatchObject({ code: 'EIO' });
    expect(await inode(dev)).toBe(before);
    expect((await names(dev)).filter((name) => name.startsWith(TRASH_PREFIX))).toEqual([]);
    const log: SourceLog = { requests: [] };
    expect(await replacing(dev, sourceOf(dev.next, { log }))).toMatchObject({ kind: 'staged' });
    expect(log.requests).toEqual([]);
    expect(await isWhole(dev)).toBe(true);
  });

  it('nor can the old one have it back: the error is that of the new one, the downloads stay, and a later attempt needs no host', async () => {
    const dev = await unreadable(inPlace);
    const before = await inode(dev);
    const fs = failing((op, _path, to) => op === 'rename' && to === finalDir(dev));
    await expect(replacing(dev, sourceOf(dev.next), fs)).rejects.toMatchObject({ code: 'EIO' });
    // The one state with the name free, as after a power cut there: the old copy is in the trash.
    const [trash] = (await names(dev)).filter((name) => name.startsWith(TRASH_PREFIX));
    expect((await lstat(join(dev.paths.releasesDir, trash!))).ino).toBe(before);
    expect(await names(dev)).not.toContain(dev.next.id);
    const log: SourceLog = { requests: [] };
    expect(await replacing(dev, sourceOf(dev.next, { log }))).toMatchObject({ kind: 'staged' });
    expect(log.requests).toEqual([]);
    expect(await isWhole(dev)).toBe(true);
  });

  it('the old copy cannot be deleted: the new one is installed, and the launcher deletes the rest at its start', async () => {
    const dev = await unreadable(inPlace);
    const fs = failing((op, path) => op === 'unlink' && path.includes(TRASH_PREFIX));
    expect(await replacing(dev, sourceOf(dev.next), fs)).toEqual({
      kind: 'staged',
      already: false,
    });
    expect(await isWhole(dev)).toBe(true);
    expect((await names(dev)).filter((name) => name.startsWith(TRASH_PREFIX))).toHaveLength(1);
  });

  it('a copy that reads again while the new one is fetched keeps its name', async () => {
    if (process.getuid?.() === 0) return;
    const dev = await unreadable(CANNOT_READ['a release.json that never reads']!);
    const before = await inode(dev);
    const from = sourceOf(dev.next);
    const source: FileSource = async function* serve(file, offset) {
      await chmod(join(finalDir(dev), 'release.json'), 0o444);
      yield* from(file, offset);
    };
    expect(await replacing(dev, source)).toEqual({
      kind: 'stage_failed',
      result: { ok: false, reason: 'target_exists' },
    });
    expect(await inode(dev)).toBe(before);
    expect(await replacing(dev, sourceOf(dev.next))).toEqual({ kind: 'staged', already: true });
  });

  it('a later release installs beside a directory that cannot be listed', async () => {
    // Its read error came out of the count of the space, and stopped every install while it lasted.
    if (process.getuid?.() === 0) return;
    const dev = await unreadable(CANNOT_READ['a directory that never reads']!);
    const r14 = signedRelease(dev.trust, 14, { ...nextFiles(), 'bundle/index.html': '14' });
    await writeSelection(dev.updateDir, { ...dev.initialSelection, demoted: dev.next.key });
    expect(await install(dev, sourceOf(r14), realFileOps, r14)).toEqual({
      kind: 'staged',
      already: false,
    });
    expect(await names(dev)).toEqual([dev.old.id, dev.next.id, r14.id].sort());
  });
});

describe('installRelease, superseded releases', () => {
  const release14 = (dev: Device): TestRelease =>
    signedRelease(dev.trust, 14, { ...nextFiles(), 'bundle/index.html': '<title>14</title>' });

  it('removes a staged release a newer target replaced, and keeps the current one', async () => {
    const dev = await device();
    await install(dev, sourceOf(dev.next));
    const r14 = release14(dev);
    expect(await install(dev, sourceOf(r14), realFileOps, r14)).toEqual({
      kind: 'staged',
      already: false,
    });
    expect((await readdir(dev.paths.releasesDir)).sort()).toEqual([dev.old.id, r14.id].sort());
  });

  it('keeps every release either generation of the selection names', async () => {
    const dev = await device();
    await install(dev, sourceOf(dev.next));
    const r14 = release14(dev);
    // The previous generation names 13 as demoted; the file itself names only 12.
    await writeSelection(dev.updateDir, { ...dev.initialSelection, demoted: dev.next.key });
    await writeSelection(dev.updateDir, dev.initialSelection);
    expect((await install(dev, sourceOf(r14), realFileOps, r14)).kind).toBe('staged');
    expect((await readdir(dev.paths.releasesDir)).sort()).toEqual(
      [dev.old.id, dev.next.id, r14.id].sort(),
    );
  });

  it('keeps the running release when the selection does not name it', async () => {
    const dev = await device();
    await install(dev, sourceOf(dev.next));
    await writeSelection(dev.updateDir, { ...EMPTY_SELECTION, current: dev.old.key });
    await writeSelection(dev.updateDir, { ...EMPTY_SELECTION, current: dev.old.key });
    const r14 = release14(dev);
    expect((await install(dev, sourceOf(r14), realFileOps, r14, dev.next.key)).kind).toBe('staged');
    expect((await readdir(dev.paths.releasesDir)).sort()).toEqual(
      [dev.old.id, dev.next.id, r14.id].sort(),
    );
  });

  it('removes nothing while a generation of the selection cannot be read', async () => {
    const dev = await device();
    await install(dev, sourceOf(dev.next));
    await writeFile(join(dev.updateDir, 'selection.json'), 'damaged\n');
    const r14 = release14(dev);
    expect((await install(dev, sourceOf(r14), realFileOps, r14)).kind).toBe('staged');
    expect((await readdir(dev.paths.releasesDir)).sort()).toEqual(
      [dev.old.id, dev.next.id, r14.id].sort(),
    );
  });

  it('leaves names that are not releases to the launcher', async () => {
    const dev = await device();
    await mkdir(join(dev.paths.releasesDir, 'lost+found'));
    expect((await install(dev, sourceOf(dev.next))).kind).toBe('staged');
    expect((await readdir(dev.paths.releasesDir)).sort()).toEqual(
      [dev.old.id, dev.next.id, 'lost+found'].sort(),
    );
  });
});

describe('inspectTarget', () => {
  const inspect = (dev: Device, context = dev.context) =>
    inspectTarget(realFileOps, dev.paths, dev.next.key, context);

  it('says absent, whole, damaged and kept, and changes nothing', async () => {
    const dev = await device();
    expect(await inspect(dev)).toEqual({ kind: 'absent' });
    await install(dev, sourceOf(dev.next));
    expect(await inspect(dev)).toEqual({ kind: 'whole', manifest: dev.next.release.manifest });
    // A key set that revokes the key that signed it, and one that does not list it.
    expect(await inspect(dev, rotated(dev, 'revoked').context)).toEqual({ kind: 'gives_way' });
    expect(await inspect(dev, rotated(dev, null).context)).toEqual({ kind: 'kept' });
    expect(await inspect(dev, rotated(dev, 'retired').context)).toMatchObject({ kind: 'whole' });
    // This image's product: the device's matter.
    expect(await inspect(dev, { ...dev.context, product: 'another-product' })).toEqual({
      kind: 'kept',
    });
    const page = join(finalDir(dev), 'bundle/index.html');
    await rm(page);
    await writeFile(page, '<!doctype html><title>14</title>');
    expect(await inspect(dev)).toEqual({ kind: 'damaged' });
    expect((await readdir(dev.paths.releasesDir)).sort()).toEqual([dev.old.id, dev.next.id].sort());
  });

  it('keeps a whole release of another sequence under the name', async () => {
    const dev = await device();
    await install(dev, sourceOf(dev.next));
    const other = { sequence: dev.next.key.sequence + 1, manifestHash: dev.next.key.manifestHash };
    // Its directory name differs, so nothing is there for it.
    expect(await inspectTarget(realFileOps, dev.paths, other, dev.context)).toEqual({
      kind: 'absent',
    });
  });
});

// decision-search.test-support.ts walks what the updater can come to with a rule of its own for what
// staging makes of a release directory. This is that rule, on the real staging.
describe('each release directory the search of the decisions knows', () => {
  /** `unreadable`: the directory gives a read error, until its name holds another one. */
  const blocked = (dev: Device): FileOps => {
    let gone = false;
    return {
      ...realFileOps,
      lstat: async (path) => {
        if (path === finalDir(dev) && !gone) throw Object.assign(new Error('io'), { code: 'EIO' });
        return realFileOps.lstat(path);
      },
      rename: async (from, to) => {
        await realFileOps.rename(from, to);
        if (from === finalDir(dev)) gone = true;
      },
    };
  };
  /** What inspectTarget says, and what a download of the release signed again comes to. */
  const NEW: InstallResult = { kind: 'staged', already: false };
  /** The third: where repair mode may replace a copy that cannot be read (`replaceUnreadable`). */
  const STATES: Record<
    Directory | 'absent',
    readonly [TargetCheck['kind'], InstallResult, InstallResult]
  > = {
    absent: ['absent', NEW, NEW],
    whole: ['whole', { kind: 'staged', already: true }, { kind: 'staged', already: true }],
    damaged: ['damaged', NEW, NEW],
    revoked: ['gives_way', NEW, NEW],
    unreadable: ['unreadable', { kind: 'unreadable' }, NEW],
    kept: ['kept', { kind: 'unreadable' }, { kind: 'unreadable' }],
  };
  const EACH = (
    Object.entries(STATES) as [Directory | 'absent', (typeof STATES)['whole']][]
  ).flatMap(([state, [kind, ordinary, replacing]]) => [
    { state, kind, replaces: false, result: ordinary },
    { state, kind, replaces: true, result: replacing },
  ]);

  it.each(EACH)(
    '$state, with leave to replace one that cannot be read: $replaces',
    async ({ state, kind, replaces, result }) => {
      const dev = await device();
      if (state !== 'absent') await install(dev, sourceOf(dev.next));
      if (state === 'damaged') {
        await rm(join(finalDir(dev), 'bundle/index.html'));
      }
      if (state === 'kept') await changeReleaseFile(finalDir(dev), withKeyIdChanged);
      const { context, second } = rotated(dev, state === 'revoked' ? 'revoked' : 'retired');
      const resigned = signedAgain(dev, second, context);
      const fs = state === 'unreadable' ? blocked(dev) : realFileOps;
      const found = await inspectTarget(fs, dev.paths, dev.next.key, context);
      expect(found.kind).toBe(kind);
      // The model: kept as it is, or whole under the name after the download.
      const kept = result.kind === 'unreadable';
      expect(keptAsItIs(state === 'absent' ? undefined : state, replaces)).toBe(kept);
      const installed = await installRelease(
        {
          fs,
          paths: dev.paths,
          context,
          source: sourceOf(dev.next),
          running: dev.old.key,
          keepFreeBytes: 0,
          replaceUnreadable: replaces,
        },
        resigned,
      );
      expect(installed).toEqual(result);
      const after = await inspectTarget(realFileOps, dev.paths, dev.next.key, context);
      // The read error of this test is the file system's, so the old copy is whole without it.
      expect(after.kind).toBe(state === 'kept' ? 'kept' : 'whole');
      const held = (await heldBytes(dev)).equals(Buffer.from(resigned.bytes));
      expect(held).toBe(result.kind === 'staged' && !result.already);
    },
  );
});

describe('prepareTarget, the decide step', () => {
  it('is free when nothing has the name', async () => {
    const dev = await device();
    expect(await prepareTarget(realFileOps, dev.paths, dev.next.release, dev.context)).toEqual({
      kind: 'free',
    });
  });

  it('moves a damaged target out of the way and removes it', async () => {
    const dev = await device();
    await install(dev, sourceOf(dev.next));
    const page = join(finalDir(dev), 'bundle/index.html');
    await rm(page);
    await writeFile(page, '<!doctype html><title>14</title>');
    expect(await prepareTarget(realFileOps, dev.paths, dev.next.release, dev.context)).toEqual({
      kind: 'free',
    });
    expect(await readdir(dev.paths.releasesDir)).toEqual([dev.old.id]);
    // Installed again from nothing.
    expect(await install(dev, sourceOf(dev.next))).toEqual({ kind: 'staged', already: false });
  });

  it('finds a release staged whose key was retired since, signed again by a new key', async () => {
    const dev = await device();
    await install(dev, sourceOf(dev.next));
    const { context, second } = rotated(dev, 'retired');
    // The same manifest, signed again (design 3.2).
    const resigned = signedAgain(dev, second, context);
    expect(await prepareTarget(realFileOps, dev.paths, resigned, context)).toEqual({
      kind: 'staged',
    });
    expect((await readdir(dev.paths.releasesDir)).sort()).toEqual([dev.old.id, dev.next.id].sort());
  });

  it('keeps a target whose signature no key of the key set held verifies', async () => {
    const dev = await device();
    await install(dev, sourceOf(dev.next));
    const { context } = rotated(dev, null);
    expect(await prepareTarget(realFileOps, dev.paths, dev.next.release, context)).toEqual({
      kind: 'unreadable',
    });
    expect((await readdir(dev.paths.releasesDir)).sort()).toEqual([dev.old.id, dev.next.id].sort());
  });

  it('trashes on the same reasons as the launcher (launcher/facts.ts, FAULT)', async () => {
    // The launcher's table is frozen and not exported, so its text is read: every refusal it
    // lays at the release's door, and no other.
    const source = await readFile(new URL('../launcher/facts.ts', import.meta.url), 'utf8');
    const block = /const FAULT[^{]*\{([^}]*)\}/.exec(source)?.[1] ?? '';
    const names = [...block.matchAll(/([a-z_]+): 'release'/g)].map((match) => match[1]);
    expect(names.length).toBeGreaterThan(0);
    expect([...TARGET_DAMAGE].sort()).toEqual(names.sort());
  });

  it('gives a held copy up for a revoked key and for no other refusal', () => {
    expect([...KEY_REFUSED]).toEqual(['key_revoked']);
  });

  it('calls a copy unreadable for these refusals and for no other', () => {
    // Repair mode replaces such a copy. A refusal that says what the file holds, of its key, of the
    // image or of its manifest, is none: a file host could then have a good copy replaced.
    expect([...UNREADABLE].sort()).toEqual(['io', 'not_directory']);
  });

  it('gives a held copy up for these refusals of its bytes and for no other', () => {
    // Every refusal of reading and framing the file, which no key set has a part in, but `io`. A new
    // one needs that shown, and its case in CARD_DAMAGE. Never `signature`, in which the key set has a part (neverPasses).
    expect([...BYTES_REFUSED].sort()).toEqual([
      'duplicate_key_id',
      'envelope',
      'framing',
      'missing',
      'not_regular',
      'too_large',
      'too_many_signatures',
    ]);
  });

  it('keeps a target it cannot read', async () => {
    const dev = await device();
    await install(dev, sourceOf(dev.next));
    const unreadable: FileOps = {
      ...realFileOps,
      lstat: async (path) => {
        if (path === finalDir(dev)) throw Object.assign(new Error('io'), { code: 'EIO' });
        return realFileOps.lstat(path);
      },
    };
    expect(await prepareTarget(unreadable, dev.paths, dev.next.release, dev.context)).toEqual({
      kind: 'unreadable',
    });
    expect((await readdir(dev.paths.releasesDir)).sort()).toEqual([dev.old.id, dev.next.id].sort());
  });
});

describe('checkSpace', () => {
  it('counts what is installed and what this download holds already', async () => {
    const dev = await device();
    const dir = await prepareDownload(realFileOps, dev.paths, dev.next.release.manifestHash);
    await writeFile(join(dir, bigFile(dev).sha256), patterned(bigFile(dev).bytes, 13));
    const space = await checkSpace(realFileOps, dev.paths, dev.next.release, 0);
    const total = dev.next.release.manifest.totalBytes + dev.next.release.bytes.length;
    expect(space.ok).toBe(true);
    expect(space.needBytes).toBe(total - bigFile(dev).bytes);
    expect(space.usedBytes).toBeGreaterThan(bigFile(dev).bytes);
  });

  it('counts a release that cannot be read through as one at its largest', async () => {
    const dev = await device();
    const r14 = signedRelease(dev.trust, 14, nextFiles()).release;
    const without = await checkSpace(realFileOps, dev.paths, r14, 0);
    await install(dev, sourceOf(dev.next));
    const blind: FileOps = {
      ...realFileOps,
      readdir: async (path) => {
        if (path === finalDir(dev)) throw Object.assign(new Error('io'), { code: 'EIO' });
        return realFileOps.readdir(path);
      },
    };
    const space = await checkSpace(blind, dev.paths, r14, 0);
    expect(space.ok).toBe(true);
    expect(space.usedBytes - without.usedBytes).toBe(UPDATE_BUDGET_BYTES / 4);
  });

  it('refuses past the 256 MiB budget, each inode once', async () => {
    const dev = await device();
    // Every file under releases/ reads as 100 MiB: release 12 alone then holds 400 MiB.
    const huge: FileOps = {
      ...realFileOps,
      lstat: async (path) => {
        const info = await realFileOps.lstat(path);
        return info.kind === 'file' && path.startsWith(dev.paths.releasesDir)
          ? { ...info, size: 100 * 1024 * 1024 }
          : info;
      },
    };
    const space = await checkSpace(huge, dev.paths, dev.next.release, 0);
    expect(space).toMatchObject({ ok: false, reason: 'budget' });
    expect(space.usedBytes).toBeGreaterThan(UPDATE_BUDGET_BYTES);
  });
});

describe('checkSpace, the budget', () => {
  it('is four releases at their largest, each with its release.json', () => {
    expect(UPDATE_BUDGET_BYTES).toBe(4 * (MAX_RELEASE_BYTES + maxSignedFileBytes(RELEASE_KIND)));
  });

  it('takes a fourth release at the largest beside three at the largest', async () => {
    const dev = await device();
    const each = MAX_RELEASE_BYTES + maxSignedFileBytes(RELEASE_KIND);
    // releases/ holds three files, one per release, each a whole release at the largest.
    const entries = new Map<string, EntryInfo>([
      [dev.paths.releasesDir, { kind: 'directory', size: 0, ino: 1 }],
      ...[2, 3, 4].map((ino): [string, EntryInfo] => [
        join(dev.paths.releasesDir, String(ino)),
        { kind: 'file', size: each, ino },
      ]),
    ]);
    const synthetic: FileOps = {
      ...realFileOps,
      lstat: async (path) => {
        const entry = entries.get(path);
        if (entry === undefined) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
        return entry;
      },
      readdir: async () => ['2', '3', '4'],
      freeBytes: async () => Number.MAX_SAFE_INTEGER,
    };
    const largest: VerifiedReleaseFile = {
      bytes: new Uint8Array(maxSignedFileBytes(RELEASE_KIND)),
      manifest: { ...dev.next.release.manifest, totalBytes: MAX_RELEASE_BYTES },
      manifestHash: dev.next.release.manifestHash,
    };
    expect(await checkSpace(synthetic, dev.paths, largest, 0)).toMatchObject({
      ok: true,
      needBytes: each,
      usedBytes: 3 * each,
    });
    const larger = { ...largest, bytes: new Uint8Array(maxSignedFileBytes(RELEASE_KIND) + 1) };
    expect(await checkSpace(synthetic, dev.paths, larger, 0)).toMatchObject({
      ok: false,
      reason: 'budget',
    });
  });

  it('counts of a part only what its record keeps', async () => {
    const dev = await device();
    const dir = await prepareDownload(realFileOps, dev.paths, dev.next.release.manifestHash);
    const file = bigFile(dev);
    await writeFile(join(dir, `${file.sha256}${PART_SUFFIX}`), patterned(6000, 13));
    await writeFile(join(dir, `${file.sha256}${SYNCED_SUFFIX}`), '4096\n');
    const total = dev.next.release.manifest.totalBytes + dev.next.release.bytes.length;
    const kept = await checkSpace(realFileOps, dev.paths, dev.next.release, 0);
    expect(kept.needBytes).toBe(total - 4096);
    // With no record, nothing of the part is kept.
    await rm(join(dir, `${file.sha256}${SYNCED_SUFFIX}`));
    const none = await checkSpace(realFileOps, dev.paths, dev.next.release, 0);
    expect(none.needBytes).toBe(total);
  });
});

describe('prepareDownload', () => {
  it('removes the downloads of other releases', async () => {
    const dev = await device();
    const other = join(dev.paths.downloadRoot, 'a'.repeat(64));
    await mkdir(other, { recursive: true });
    await writeFile(join(other, 'x.part'), 'x');
    await prepareDownload(realFileOps, dev.paths, dev.next.release.manifestHash);
    expect(await readdir(dev.paths.downloadRoot)).toEqual([dev.next.release.manifestHash]);
  });
});

describe('fetchFile, D1', () => {
  async function partDir(dev: Device): Promise<string> {
    return prepareDownload(realFileOps, dev.paths, dev.next.release.manifestHash);
  }

  it('syncs every few bytes and records the synced length beside the part', async () => {
    const dev = await device();
    const dir = await partDir(dev);
    const file = bigFile(dev);
    const result = await fetchFile(realFileOps, dir, file, stoppingAfter(dev, 6500), {
      syncEveryBytes: 4096,
    });
    expect(result).toEqual({ ok: false, reason: 'incomplete', resumed: false });
    const part = join(dir, `${file.sha256}${PART_SUFFIX}`);
    expect(await readFile(join(dir, `${file.sha256}${SYNCED_SUFFIX}`), 'latin1')).toBe('6500\n');
    expect(await readFile(part)).toEqual(patterned(file.bytes, 13).subarray(0, 6500));
  });

  it('cuts a part back to its recorded length and goes on from there', async () => {
    const dev = await device();
    const dir = await partDir(dev);
    const file = bigFile(dev);
    await fetchFile(realFileOps, dir, file, stoppingAfter(dev, 4500), { syncEveryBytes: 4096 });
    // Bytes after the last sync, which a power cut may have kept wrong.
    await appendFile(join(dir, `${file.sha256}${PART_SUFFIX}`), Buffer.alloc(700, 0xee));
    const log: SourceLog = { requests: [] };
    const result = await fetchFile(realFileOps, dir, file, sourceOf(dev.next, { log }));
    expect(result).toEqual({ ok: true, resumed: true });
    expect(log.requests).toEqual([{ sha256: file.sha256, offset: 4500 }]);
    expect(await readFile(join(dir, file.sha256))).toEqual(patterned(file.bytes, 13));
    expect((await readdir(dir)).sort()).toEqual([file.sha256]);
  });

  it('starts again from nothing when the part is shorter than its record', async () => {
    const dev = await device();
    const dir = await partDir(dev);
    const file = bigFile(dev);
    await writeFile(join(dir, `${file.sha256}${PART_SUFFIX}`), 'abc');
    await writeFile(join(dir, `${file.sha256}${SYNCED_SUFFIX}`), '4096\n');
    const log: SourceLog = { requests: [] };
    expect(await fetchFile(realFileOps, dir, file, sourceOf(dev.next, { log }))).toEqual({
      ok: true,
      resumed: false,
    });
    expect(log.requests).toEqual([{ sha256: file.sha256, offset: 0 }]);
  });

  it('reads a record it cannot parse as nothing synced', async () => {
    const dev = await device();
    const dir = await partDir(dev);
    const file = bigFile(dev);
    await writeFile(join(dir, `${file.sha256}${PART_SUFFIX}`), patterned(5000, 13));
    await writeFile(join(dir, `${file.sha256}${SYNCED_SUFFIX}`), '01000\n');
    const log: SourceLog = { requests: [] };
    await fetchFile(realFileOps, dir, file, sourceOf(dev.next, { log }));
    expect(log.requests).toEqual([{ sha256: file.sha256, offset: 0 }]);
  });

  it('deletes a part whose hash does not match', async () => {
    const dev = await device();
    const dir = await partDir(dev);
    const file = bigFile(dev);
    const wrong = sourceOf(dev.next, { bytes: () => patterned(file.bytes, 99) });
    expect(await fetchFile(realFileOps, dir, file, wrong, { syncEveryBytes: 4096 })).toEqual({
      ok: false,
      reason: 'hash_mismatch',
      resumed: false,
    });
    expect(await readdir(dir)).toEqual([]);
  });

  it('cuts the body off at the declared size', async () => {
    const dev = await device();
    const dir = await partDir(dev);
    const file = bigFile(dev);
    const longer = sourceOf(dev.next, {
      bytes: () => Buffer.concat([patterned(file.bytes, 13), Buffer.from('more')]),
    });
    expect(await fetchFile(realFileOps, dir, file, longer)).toEqual({ ok: true, resumed: false });
    expect((await lstat(join(dir, file.sha256))).size).toBe(file.bytes);
  });

  it('keeps what came before a stream that failed, and gives its error', async () => {
    const dev = await device();
    const dir = await partDir(dev);
    const file = bigFile(dev);
    const failing: FileSource = async function* serve() {
      yield patterned(file.bytes, 13).subarray(0, 3000);
      throw new Error('network');
    };
    await expect(fetchFile(realFileOps, dir, file, failing)).rejects.toThrow('network');
    expect(await readFile(join(dir, `${file.sha256}${SYNCED_SUFFIX}`), 'latin1')).toBe('3000\n');
  });

  it('writes an empty file without asking the source', async () => {
    const dev = await device();
    const dir = await partDir(dev);
    const empty = dev.next.release.manifest.files.find((f) => f.bytes === 0);
    if (empty === undefined) throw new Error('no empty file');
    const log: SourceLog = { requests: [] };
    expect(await fetchFile(realFileOps, dir, empty, sourceOf(dev.next, { log }))).toEqual({
      ok: true,
      resumed: false,
    });
    expect(log.requests).toEqual([]);
    expect((await lstat(join(dir, empty.sha256))).size).toBe(0);
  });

  it('takes a record that is a directory as no record, and removes it', async () => {
    const dev = await device();
    const dir = await partDir(dev);
    const file = bigFile(dev);
    const record = join(dir, `${file.sha256}${SYNCED_SUFFIX}`);
    await writeFile(join(dir, `${file.sha256}${PART_SUFFIX}`), patterned(5000, 13));
    await mkdir(join(record, 'inside'), { recursive: true });
    const log: SourceLog = { requests: [] };
    expect(await fetchFile(realFileOps, dir, file, sourceOf(dev.next, { log }))).toEqual({
      ok: true,
      resumed: false,
    });
    expect(log.requests).toEqual([{ sha256: file.sha256, offset: 0 }]);
    expect((await readdir(dir)).sort()).toEqual([file.sha256]);
  });

  it('takes a record that is a link as no record, and never follows it', async () => {
    const dev = await device();
    const dir = await partDir(dev);
    const file = bigFile(dev);
    const outside = join(dev.base, 'outside-record');
    await writeFile(outside, '4096\n');
    await writeFile(join(dir, `${file.sha256}${PART_SUFFIX}`), patterned(5000, 13));
    await symlink(outside, join(dir, `${file.sha256}${SYNCED_SUFFIX}`));
    const log: SourceLog = { requests: [] };
    expect((await fetchFile(realFileOps, dir, file, sourceOf(dev.next, { log }))).ok).toBe(true);
    expect(log.requests).toEqual([{ sha256: file.sha256, offset: 0 }]);
    expect(await readFile(outside, 'latin1')).toBe('4096\n');
  });

  it('takes a record whose read fails as no record', async () => {
    const dev = await device();
    const dir = await partDir(dev);
    const file = bigFile(dev);
    const record = join(dir, `${file.sha256}${SYNCED_SUFFIX}`);
    await writeFile(join(dir, `${file.sha256}${PART_SUFFIX}`), patterned(5000, 13));
    await writeFile(record, '4096\n');
    const failing: FileOps = {
      ...realFileOps,
      read: async (path, position, length) => {
        if (path === record) throw Object.assign(new Error('io'), { code: 'EIO' });
        return realFileOps.read(path, position, length);
      },
    };
    const log: SourceLog = { requests: [] };
    expect((await fetchFile(failing, dir, file, sourceOf(dev.next, { log }))).ok).toBe(true);
    expect(log.requests).toEqual([{ sha256: file.sha256, offset: 0 }]);
  });

  it.each([
    ['is deleted with its record, and fetched again from nothing by the next attempt', true],
    ['cannot be deleted either: the error is still that of the read', false],
  ])('a part whose bytes give a read error %s', async (_what, deletes) => {
    const dev = await device();
    const dir = await partDir(dev);
    const file = bigFile(dev);
    await fetchFile(realFileOps, dir, file, stoppingAfter(dev, 6500), { syncEveryBytes: 4096 });
    const part = join(dir, `${file.sha256}${PART_SUFFIX}`);
    const io = (syscall: string) => Object.assign(new Error(syscall), { code: 'EIO', syscall });
    const card: FileOps = {
      ...realFileOps,
      read: async (path, position, length) => {
        if (path === part) throw io('read');
        return realFileOps.read(path, position, length);
      },
      unlink: async (path) => {
        if (path === part && !deletes) throw io('unlink');
        return realFileOps.unlink(path);
      },
    };
    const log: SourceLog = { requests: [] };
    const source = sourceOf(dev.next, { log });
    await expect(fetchFile(card, dir, file, source)).rejects.toMatchObject({ syscall: 'read' });
    if (!deletes) return;
    expect(await readdir(dir)).toEqual([]);
    expect(await fetchFile(realFileOps, dir, file, source)).toEqual({ ok: true, resumed: false });
    expect(log.requests.map(({ offset }) => offset)).toEqual([6500, 0]);
  });

  it('removes a temporary record that is a directory before it writes one', async () => {
    const dev = await device();
    const dir = await partDir(dev);
    const file = bigFile(dev);
    await mkdir(join(dir, `${file.sha256}${SYNCED_SUFFIX}.tmp`, 'inside'), { recursive: true });
    const result = await fetchFile(realFileOps, dir, file, stoppingAfter(dev, 6500), {
      syncEveryBytes: 4096,
    });
    expect(result).toEqual({ ok: false, reason: 'incomplete', resumed: false });
    expect(await readFile(join(dir, `${file.sha256}${SYNCED_SUFFIX}`), 'latin1')).toBe('6500\n');
  });

  it('never writes through a link put in place of the part', async () => {
    const dev = await device();
    const dir = await partDir(dev);
    const file = bigFile(dev);
    const outside = join(dev.base, 'outside');
    await writeFile(outside, patterned(4096, 13));
    await symlink(outside, join(dir, `${file.sha256}${PART_SUFFIX}`));
    await writeFile(join(dir, `${file.sha256}${SYNCED_SUFFIX}`), '4096\n');
    expect(await fetchFile(realFileOps, dir, file, sourceOf(dev.next))).toEqual({
      ok: true,
      resumed: false,
    });
    expect((await readFile(outside)).length).toBe(4096);
  });
});

describe('stageRelease, D2 to D7', () => {
  async function downloaded(dev: Device): Promise<string> {
    const dir = await prepareDownload(realFileOps, dev.paths, dev.next.release.manifestHash);
    for (const file of dev.next.release.manifest.files) {
      await fetchFile(realFileOps, dir, file, sourceOf(dev.next));
    }
    return dir;
  }

  it('refuses a release whose files are not all downloaded', async () => {
    const dev = await device();
    const dir = await downloaded(dev);
    await rm(join(dir, bigFile(dev).sha256));
    const index = dev.next.release.manifest.files.indexOf(bigFile(dev));
    expect(await stageRelease(realFileOps, dev.paths, dev.next.release, dev.context)).toEqual({
      ok: false,
      reason: 'missing_download',
      file: index,
    });
    expect(await readdir(dev.paths.releasesDir)).toEqual([dev.old.id]);
  });

  it('removes the staging tree and the bad download when the check fails (D6)', async () => {
    const dev = await device();
    const dir = await downloaded(dev);
    const page = dev.next.release.manifest.files.find((f) => f.path === 'bundle/index.html');
    if (page === undefined) throw new Error('no page');
    // Same size, other bytes: a card that changed a file after its hash was checked.
    await rm(join(dir, page.sha256));
    await writeFile(join(dir, page.sha256), '<!doctype html><title>99</title>');
    const result = await stageRelease(realFileOps, dev.paths, dev.next.release, dev.context);
    // The card's damage, not the host's (design 5.2): download.ts does not count it.
    expect(result).toEqual({
      ok: false,
      reason: 'hash_mismatch',
      file: dev.next.release.manifest.files.indexOf(page),
      card: true,
    });
    expect(await readdir(dev.paths.releasesDir)).toEqual([dev.old.id]);
    expect(await readdir(dir)).not.toContain(page.sha256);
  });

  it('a downloaded file that gives a read error is deleted, and fetched again by the next attempt', async () => {
    if (process.getuid?.() === 0) return;
    const dev = await device();
    const bad = bigFile(dev);
    // Its blocks read while it is downloaded, and not when the staged tree is checked.
    const card: FileOps = {
      ...realFileOps,
      chmod: (path, mode) => realFileOps.chmod(path, path.endsWith(bad.sha256) ? 0o000 : mode),
    };
    const failed = await install(dev, sourceOf(dev.next), card);
    expect(failed).toMatchObject({
      kind: 'stage_failed',
      result: { ok: false, reason: 'io', card: true },
    });
    const at = failed.kind === 'stage_failed' ? (failed.result.file ?? -1) : -1;
    expect(dev.next.release.manifest.files[at]?.sha256).toBe(bad.sha256);
    const left = await readdir(downloadDirOf(dev.paths, dev.next.release.manifestHash));
    expect(left).not.toContain(bad.sha256);
    expect(left.length).toBeGreaterThan(0);
    const log: SourceLog = { requests: [] };
    expect(await install(dev, sourceOf(dev.next, { log }))).toEqual({
      kind: 'staged',
      already: false,
    });
    expect(log.requests.map((one) => one.sha256)).toEqual([bad.sha256]);
  });

  it('a staging tree of an earlier stage that cannot be listed stops no install, and stays for the launcher', async () => {
    const dev = await device();
    const left = `${STAGING_PREFIX}left`;
    await mkdir(join(dev.paths.releasesDir, left));
    const blind: FileOps = {
      ...realFileOps,
      readdir: async (path) => {
        if (path.endsWith(left)) throw Object.assign(new Error('io'), { code: 'EIO' });
        return realFileOps.readdir(path);
      },
    };
    expect(await install(dev, sourceOf(dev.next), blind)).toEqual({
      kind: 'staged',
      already: false,
    });
    expect(await names(dev)).toEqual([dev.old.id, dev.next.id, left].sort());
  });

  // What the decide step saw may have changed by D7, the step that nothing can undo.
  describe('refuses a release whose final name was taken since the decide step, and leaves there', () => {
    /** Stages release 13 with `dev` as it is, and expects what holds its name to stay untouched. */
    async function refused(dev: Device, fs: FileOps = realFileOps): Promise<void> {
      await downloaded(dev);
      const before = await lstat(finalDir(dev));
      const file = await lstat(join(finalDir(dev), 'release.json'));
      expect((await inspectTarget(fs, dev.paths, dev.next.key, dev.context)).kind).not.toBe(
        'gives_way',
      );
      expect(await stageRelease(fs, dev.paths, dev.next.release, dev.context)).toEqual({
        ok: false,
        reason: 'target_exists',
      });
      expect(await names(dev)).toEqual([dev.old.id, dev.next.id].sort());
      expect((await lstat(finalDir(dev))).ino).toBe(before.ino);
      expect(await lstat(join(finalDir(dev), 'release.json'))).toMatchObject({
        ino: file.ino,
        size: file.size,
        mtimeMs: file.mtimeMs,
      });
    }
    const wholeUnder = async (dev: Device, context: ReleaseContext) =>
      (await inspectTarget(realFileOps, dev.paths, dev.next.key, context)).kind;

    it('a whole copy', async () => {
      const dev = await device();
      await install(dev, sourceOf(dev.next));
      await refused(dev);
      expect(await wholeUnder(dev, dev.context)).toBe('whole');
    });

    it('a whole copy whose key the key set held does not list', async () => {
      const dev = await device();
      const { context, second } = rotated(dev, 'retired');
      const resigned = signedAgain(dev, second, context);
      await again(dev, resigned, context).with(sourceOf(dev.next));
      await refused(dev);
      expect((await heldBytes(dev)).equals(Buffer.from(resigned.bytes))).toBe(true);
      expect(await wholeUnder(dev, context)).toBe('whole');
    });

    it('a copy whose release.json cannot be read now', async () => {
      if (process.getuid?.() === 0) return;
      const dev = await device();
      await install(dev, sourceOf(dev.next));
      const file = join(finalDir(dev), 'release.json');
      await chmod(file, 0o000);
      await refused(dev);
      await chmod(file, 0o444);
      expect(await wholeUnder(dev, dev.context)).toBe('whole');
    });

    it('a directory that gives a read error now', async () => {
      const dev = await device();
      await install(dev, sourceOf(dev.next));
      await refused(dev, {
        ...realFileOps,
        lstat: async (path) => {
          if (path === finalDir(dev)) throw Object.assign(new Error('io'), { code: 'EIO' });
          return realFileOps.lstat(path);
        },
      });
      expect(await wholeUnder(dev, dev.context)).toBe('whole');
    });
  });

  it('says cross_device when the kernel refuses the links between two mounts (EXDEV)', async () => {
    // Two ReadWritePaths= entries make /data/update and /data/releases two mounts of one file
    // system, and link() between them fails with EXDEV.
    const dev = await device();
    await downloaded(dev);
    const exdev: FileOps = {
      ...realFileOps,
      link: () =>
        Promise.reject(
          Object.assign(new Error('EXDEV: cross-device link not permitted'), { code: 'EXDEV' }),
        ),
    };
    expect(await stageRelease(exdev, dev.paths, dev.next.release, dev.context)).toEqual({
      ok: false,
      reason: 'cross_device',
    });
    // No staging tree left, and the downloads kept.
    expect(await readdir(dev.paths.releasesDir)).toEqual([dev.old.id]);
    expect(await readdir(downloadDirOf(dev.paths, dev.next.release.manifestHash))).not.toEqual([]);
  });

  it('checks with the key set it is given (D6)', async () => {
    const dev = await device();
    await downloaded(dev);
    const otherProduct = { ...dev.context, product: 'another-product' };
    const result = await stageRelease(realFileOps, dev.paths, dev.next.release, otherProduct);
    expect(result).toEqual({ ok: false, reason: 'wrong_product' });
    expect(await readdir(dev.paths.releasesDir)).toEqual([dev.old.id]);
  });
});
