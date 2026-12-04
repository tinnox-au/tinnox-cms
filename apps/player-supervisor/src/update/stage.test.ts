// Staging on the real disk (stage.ts): the decide step's part, the space, D1 with its resume rule,
// D2 to D7, and what each failure leaves. What a power cut leaves is stage.crash.test.ts.
import {
  appendFile,
  chmod,
  lstat,
  mkdir,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { realFileOps, type FileOps } from './fs-ops.ts';
import { checkReleaseTree } from './tree-check.ts';
import {
  checkSpace,
  downloadDirOf,
  fetchFile,
  installRelease,
  PART_SUFFIX,
  prepareDownload,
  prepareTarget,
  stageRelease,
  SYNCED_SUFFIX,
  UPDATE_BUDGET_BYTES,
  type FileSource,
} from './stage.ts';
import {
  cleanup,
  makeDevice,
  patterned,
  sourceOf,
  type Device,
  type SourceLog,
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

const install = (dev: Device, source: FileSource, fs: FileOps = realFileOps) =>
  installRelease(
    { fs, paths: dev.paths, context: dev.context, source, keepFreeBytes: 0, syncEveryBytes: 4096 },
    dev.next.release,
  );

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
        keepFreeBytes: Number.MAX_SAFE_INTEGER,
      },
      dev.next.release,
    );
    expect(tooFull).toMatchObject({ kind: 'no_space', space: { reason: 'free_space' } });
    expect(await readdir(dev.paths.releasesDir)).toEqual([dev.old.id]);
  });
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
    expect(result).toEqual({
      ok: false,
      reason: 'hash_mismatch',
      file: dev.next.release.manifest.files.indexOf(page),
    });
    expect(await readdir(dev.paths.releasesDir)).toEqual([dev.old.id]);
    expect(await readdir(dir)).not.toContain(page.sha256);
  });

  it('refuses a release whose final name was taken since the decide step', async () => {
    const dev = await device();
    await downloaded(dev);
    await mkdir(finalDir(dev));
    expect(await stageRelease(realFileOps, dev.paths, dev.next.release, dev.context)).toEqual({
      ok: false,
      reason: 'target_exists',
    });
    expect((await readdir(dev.paths.releasesDir)).sort()).toEqual([dev.old.id, dev.next.id].sort());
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
