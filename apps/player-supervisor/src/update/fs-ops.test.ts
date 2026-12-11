// The file operations (fs-ops.ts) on the real disk, and the recording layer's storage model
// (fs-ops.test-support.ts): what a power cut keeps in each variant.
import { execFileSync } from 'node:child_process';
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { entryOf, realFileOps as fs, removeTree } from './fs-ops.ts';
import {
  materialize,
  RecordingFileOps,
  type DiskTree,
  type Variant,
} from './fs-ops.test-support.ts';

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function temp(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'tinnox-fs-ops-'));
  dirs.push(dir);
  return dir;
}

/** A disk tree as names and contents, for comparing: `name/` for a directory. */
function shape(tree: DiskTree): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (node: DiskTree, path: string): void => {
    if (node.kind === 'file') {
      out[path] = node.bytes.toString('utf8');
      return;
    }
    if (path !== '') out[`${path}/`] = '';
    for (const [name, child] of node.entries) walk(child, path === '' ? name : `${path}/${name}`);
  };
  walk(tree, '');
  return out;
}

describe('realFileOps', () => {
  it('makes a new file only, with the mode asked for', async () => {
    const dir = await temp();
    const path = join(dir, 'a');
    await fs.createFile(path, Buffer.from('one'), 0o640);
    await expect(fs.createFile(path, Buffer.from('two'), 0o640)).rejects.toMatchObject({
      code: 'EEXIST',
    });
    expect(await readFile(path, 'utf8')).toBe('one');
    expect((await lstat(path)).mode & 0o777).toBe(0o640);
  });

  it('appends, truncates and reads short at the end', async () => {
    const dir = await temp();
    const path = join(dir, 'a');
    await fs.createFile(path, Buffer.alloc(0), 0o600);
    await fs.append(path, Buffer.from('hello '));
    await fs.append(path, Buffer.from('world'));
    await fs.truncate(path, 8);
    expect((await fs.read(path, 2, 100)).toString()).toBe('llo wo');
    await fs.syncFile(path);
    await fs.syncDirectory(dir);
    expect(await fs.lstat(path)).toMatchObject({ kind: 'file', size: 8 });
  });

  it('never writes or reads through a link', async () => {
    const dir = await temp();
    await writeFile(join(dir, 'target'), 'x');
    await symlink(join(dir, 'target'), join(dir, 'link'));
    await expect(fs.append(join(dir, 'link'), Buffer.from('y'))).rejects.toThrow();
    await expect(fs.read(join(dir, 'link'), 0, 1)).rejects.toThrow();
    await expect(fs.createFile(join(dir, 'link'), Buffer.from('y'), 0o600)).rejects.toThrow();
    expect(await readFile(join(dir, 'target'), 'utf8')).toBe('x');
    expect((await fs.lstat(join(dir, 'link'))).kind).toBe('other');
  });

  it('does not wait on a named pipe put where a file was: the read fails at once', async () => {
    // No writer ever opens the pipe: a blocking open would never return, and the downloader that
    // reads a staged release.json through here would stay busy for the rest of the run.
    const dir = await temp();
    const pipe = join(dir, 'release.json');
    execFileSync('mkfifo', [pipe]);
    await expect(fs.read(pipe, 0, 16)).rejects.toMatchObject({ code: 'ESPIPE' });
  });

  it('gives the free space', async () => {
    expect(await fs.freeBytes(await temp())).toBeGreaterThan(0);
  });

  it('removes a read-only tree, links not followed, and a missing one', async () => {
    const dir = await temp();
    const outside = join(dir, 'outside');
    await writeFile(outside, 'keep');
    const tree = join(dir, 'tree');
    await mkdir(join(tree, 'a', 'b'), { recursive: true });
    await writeFile(join(tree, 'a', 'b', 'f'), 'f', { mode: 0o444 });
    await symlink(outside, join(tree, 'a', 'link'));
    await chmod(join(tree, 'a', 'b'), 0o500);
    await chmod(join(tree, 'a'), 0o500);
    await removeTree(fs, tree);
    expect(await readdir(dir)).toEqual(['outside']);
    expect(await readFile(outside, 'utf8')).toBe('keep');
    await removeTree(fs, tree);
    expect(await entryOf(fs, tree)).toBeNull();
  });
});

describe('the recording layer', () => {
  async function recorded(seed: Record<string, string> = {}) {
    const root = await temp();
    for (const [path, content] of Object.entries(seed)) {
      if (path.endsWith('/')) await mkdir(join(root, path), { recursive: true });
      else await writeFile(join(root, path), content);
    }
    return { root, rec: await RecordingFileOps.over(root) };
  }

  const at = (rec: RecordingFileOps, variant: Variant, cut = rec.ops.length) =>
    shape(rec.diskAt(cut, variant));

  it('keeps the disk it started from whole', async () => {
    const { rec } = await recorded({ 'd/': '', 'd/f': 'old' });
    expect(at(rec, 'kept', 0)).toEqual({ 'd/': '', 'd/f': 'old' });
    expect(at(rec, 'dropped', 0)).toEqual({ 'd/': '', 'd/f': 'old' });
  });

  it('keeps a file data only once synced', async () => {
    const { root, rec } = await recorded();
    const path = join(root, 'f');
    await rec.createFile(path, Buffer.from('ab'), 0o600);
    await rec.append(path, Buffer.from('cd'));
    expect(at(rec, 'kept')).toEqual({ f: '' });
    await rec.syncFile(path);
    await rec.append(path, Buffer.from('ef'));
    expect(at(rec, 'kept')).toEqual({ f: 'abcd' });
    // Its name is not durable until the directory is synced.
    expect(at(rec, 'dropped')).toEqual({});
    await rec.syncDirectory(root);
    expect(at(rec, 'dropped')).toEqual({ f: 'abcd' });
    await rec.truncate(path, 1);
    expect(at(rec, 'kept')).toEqual({ f: 'abcd' });
    await rec.syncFile(path);
    expect(at(rec, 'kept')).toEqual({ f: 'a' });
  });

  it('keeps or drops an unsynced rename by variant, and every cut in between', async () => {
    const { root, rec } = await recorded({ old: 'old' });
    await rec.createFile(join(root, 'new.tmp'), Buffer.from('new'), 0o600);
    await rec.syncFile(join(root, 'new.tmp'));
    await rec.rename(join(root, 'new.tmp'), join(root, 'old'));
    expect(at(rec, 'kept')).toEqual({ old: 'new' });
    expect(at(rec, 'dropped')).toEqual({ old: 'old' });
    expect(at(rec, 'kept', 2)).toEqual({ old: 'old', 'new.tmp': 'new' });
    await rec.syncDirectory(root);
    expect(at(rec, 'dropped')).toEqual({ old: 'new' });
  });

  it('shares an inode between links: one sync covers both names', async () => {
    const { root, rec } = await recorded({ 'a/': '', 'b/': '' });
    await rec.createFile(join(root, 'a', 'f'), Buffer.from('x'), 0o600);
    await rec.link(join(root, 'a', 'f'), join(root, 'b', 'g'));
    await rec.syncFile(join(root, 'b', 'g'));
    await rec.syncDirectory(join(root, 'b'));
    expect(at(rec, 'dropped')).toEqual({ 'a/': '', 'b/': '', 'b/g': 'x' });
    expect(at(rec, 'kept')).toEqual({ 'a/': '', 'a/f': 'x', 'b/': '', 'b/g': 'x' });
  });

  it('keeps a directory moved between two directories in either, both or neither', async () => {
    const { root, rec } = await recorded({ 'a/': '', 'b/': '', 'a/d/': '', 'a/d/f': 'f' });
    await rec.rename(join(root, 'a', 'd'), join(root, 'b', 'd'));
    expect(at(rec, 'dropped')).toEqual({ 'a/': '', 'a/d/': '', 'a/d/f': 'f', 'b/': '' });
    await rec.syncDirectory(join(root, 'b'));
    expect(at(rec, 'dropped')).toEqual({
      'a/': '',
      'a/d/': '',
      'a/d/f': 'f',
      'b/': '',
      'b/d/': '',
      'b/d/f': 'f',
    });
    await rec.syncDirectory(join(root, 'a'));
    expect(at(rec, 'dropped')).toEqual({ 'a/': '', 'b/': '', 'b/d/': '', 'b/d/f': 'f' });
  });

  it('records only operations that succeeded, and refuses paths outside its root', async () => {
    const { root, rec } = await recorded({ f: 'x' });
    await expect(rec.createFile(join(root, 'f'), Buffer.from('y'), 0o600)).rejects.toThrow();
    expect(rec.ops).toEqual([]);
    await expect(rec.unlink(join(root, '..', 'elsewhere'))).rejects.toThrow('outside');
  });

  it('writes a disk out with its links and modes', async () => {
    const { root, rec } = await recorded({ 'a/': '' });
    await rec.createFile(join(root, 'a', 'f'), Buffer.from('x'), 0o600);
    await rec.syncFile(join(root, 'a', 'f'));
    await rec.chmod(join(root, 'a', 'f'), 0o444);
    await rec.link(join(root, 'a', 'f'), join(root, 'g'));
    const out = join(await temp(), 'out');
    await materialize(rec.diskAt(rec.ops.length, 'kept'), out);
    const [f, g] = [await lstat(join(out, 'a', 'f')), await lstat(join(out, 'g'))];
    expect(f.ino).toBe(g.ino);
    expect(f.mode & 0o777).toBe(0o444);
    expect(await readFile(join(out, 'g'), 'utf8')).toBe('x');
  });
});
