// The launcher's work on the data partition besides its two files (disk.ts): the mount check,
// its directories, the leftovers and the trash.
import { chmod, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  checkDataMount,
  ensureDirectory,
  listLeftovers,
  mountVerdict,
  moveToTrash,
  removeTree,
} from './disk.ts';

describe('mountVerdict', () => {
  const table = (...lines: string[]) => `${lines.join('\n')}\n`;
  const ROOT = '/dev/root / ext4 ro,relatime 0 0';

  it('is safe for ext4 with the default data mode and barriers', () => {
    expect(mountVerdict(table(ROOT, '/dev/mmcblk0p3 /data ext4 rw,noatime 0 0'), '/data')).toEqual({
      kind: 'safe',
    });
    expect(
      mountVerdict(table(ROOT, '/dev/mmcblk0p3 /data ext4 rw,data=ordered,barrier=1 0 0'), '/data'),
    ).toEqual({ kind: 'safe' });
    expect(mountVerdict(table(ROOT, '/dev/sda1 /data ext4 rw,data=journal 0 0'), '/data')).toEqual({
      kind: 'safe',
    });
  });

  it.each([
    ['/dev/sda1 /data vfat rw 0 0', 'not_ext4', 'vfat'],
    ['/dev/sda1 /data ext4 rw,data=writeback 0 0', 'data_writeback', 'ext4'],
    ['/dev/sda1 /data ext4 rw,nobarrier 0 0', 'no_barrier', 'ext4'],
    ['/dev/sda1 /data ext4 rw,barrier=0 0 0', 'no_barrier', 'ext4'],
  ])('is unsafe for %s', (line, reason, type) => {
    expect(mountVerdict(table(ROOT, line), '/data')).toEqual({ kind: 'unsafe', reason, type });
  });

  it('judges the mount that holds the path: the longest point, the last of several', () => {
    const lines = [
      ROOT,
      '/dev/sda1 /data ext4 rw 0 0',
      'tmpfs /data/tmp tmpfs rw 0 0',
      '/dev/sda2 /data ext4 rw,nobarrier 0 0',
    ];
    expect(mountVerdict(table(...lines), '/data')).toMatchObject({ reason: 'no_barrier' });
    expect(mountVerdict(table(...lines), '/data/tmp')).toMatchObject({ reason: 'not_ext4' });
    // /database is not inside /data.
    expect(mountVerdict(table(ROOT, 'tmpfs /data tmpfs rw 0 0'), '/database')).toEqual({
      kind: 'safe',
    });
  });

  it('falls back to the root when the data root is no mount of its own, and reads escapes', () => {
    expect(mountVerdict(table('tmpfs / tmpfs rw 0 0'), '/data')).toMatchObject({
      reason: 'not_ext4',
      type: 'tmpfs',
    });
    expect(
      mountVerdict(table(ROOT, '/dev/sda1 /my\\040data vfat rw 0 0'), '/my data'),
    ).toMatchObject({ reason: 'not_ext4' });
    expect(mountVerdict('', '/data')).toEqual({ kind: 'unknown', reason: 'no_mount' });
  });

  it('never gives a type the kernel did not write as a short word', () => {
    expect(mountVerdict(table('x / fuse.my"type rw 0 0'), '/data')).toMatchObject({
      type: 'unknown',
    });
  });
});

describe('the data partition', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'launcher-disk-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('says the mount table could not be read when there is none (macOS)', async () => {
    expect(await checkDataMount('/data', join(dir, 'mounts'))).toEqual({
      kind: 'unknown',
      reason: 'unreadable',
    });
    await writeFile(join(dir, 'mounts'), '/dev/sda1 /data ext4 rw 0 0\n');
    expect(await checkDataMount('/data', join(dir, 'mounts'))).toEqual({ kind: 'safe' });
  });

  it('makes a missing directory, keeps one that is there, and refuses a link in its place', async () => {
    await ensureDirectory(join(dir, 'releases'));
    await ensureDirectory(join(dir, 'releases'));
    expect(await readdir(dir)).toEqual(['releases']);
    await mkdir(join(dir, 'elsewhere'));
    await symlink(join(dir, 'elsewhere'), join(dir, 'player'));
    await expect(ensureDirectory(join(dir, 'player'))).rejects.toThrow('not a directory');
  });

  it('lists only the trash and staging leftovers', async () => {
    for (const name of ['.trash-ab', '.staging-cd', '12-0123456789ab', '.other', 'trash-x']) {
      await mkdir(join(dir, name));
    }
    expect((await listLeftovers(dir)).sort()).toEqual([
      join(dir, '.staging-cd'),
      join(dir, '.trash-ab'),
    ]);
  });

  it('removes a tree of read-only files and directories, without following a link', async () => {
    const outside = join(dir, 'outside');
    await mkdir(outside);
    await writeFile(join(outside, 'keep'), 'x');
    const tree = join(dir, '.trash-1');
    await mkdir(join(tree, 'bundle', 'assets'), { recursive: true });
    await writeFile(join(tree, 'bundle', 'assets', 'a.js'), 'x');
    await symlink(outside, join(tree, 'bundle', 'link'));
    await chmod(join(tree, 'bundle', 'assets', 'a.js'), 0o444);
    await chmod(join(tree, 'bundle', 'assets'), 0o555);
    await chmod(join(tree, 'bundle'), 0o555);
    await removeTree(tree);
    await removeTree(tree);
    expect((await readdir(dir)).sort()).toEqual(['outside']);
    expect(await readdir(outside)).toEqual(['keep']);
  });

  it('moves a release to the trash, and says when it is already gone', async () => {
    await mkdir(join(dir, '12-0123456789ab'));
    const moved = await moveToTrash(dir, '12-0123456789ab');
    expect(moved).toMatch(/\/\.trash-[0-9a-f]{16}$/);
    expect(await readdir(dir)).toEqual([moved?.slice(dir.length + 1)]);
    expect(await moveToTrash(dir, '12-0123456789ab')).toBeNull();
  });
});
