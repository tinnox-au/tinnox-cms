// The watchdog's armed flag on disk (watchdog-store.ts): written atomically, and anything but the
// exact armed file reads as not armed.
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  decodeLadderFile,
  encodeLadderFile,
  FileLadderStore,
  LADDER_DIR_NAME,
  LADDER_FILE,
} from './watchdog-store.ts';

let data: string;
let dir: string;

beforeEach(async () => {
  data = await mkdtemp(join(tmpdir(), 'supervisor-ladder-'));
  dir = join(data, LADDER_DIR_NAME);
});

afterEach(async () => {
  await rm(data, { recursive: true, force: true });
});

describe('the armed flag', () => {
  it('reads as not armed when there is no file, and makes its directory at the first write', async () => {
    const store = new FileLadderStore(dir);
    expect(await store.read()).toEqual({ armed: false, reason: 'absent' });
    await store.write(true);
    expect(await store.read()).toEqual({ armed: true });
    expect(await readdir(dir)).toEqual([LADDER_FILE]);
    expect((await stat(dir)).mode & 0o777).toBe(0o700);
    expect((await stat(join(dir, LADDER_FILE))).mode & 0o777).toBe(0o600);
    await store.write(false);
    expect(await store.read()).toEqual({ armed: false, reason: 'disarmed' });
    expect(await readFile(join(dir, LADDER_FILE), 'utf8')).toBe(encodeLadderFile(false));
    // A new store on the same directory (the next start) reads the same.
    expect(await new FileLadderStore(dir).read()).toEqual({ armed: false, reason: 'disarmed' });
  });

  it.each([
    ['empty', ''],
    ['cut short', '{"format":1,"arm'],
    ['another format', '{"format":2,"armed":true}'],
    ['a string for armed', '{"format":1,"armed":"true"}'],
    ['an extra field', '{"format":1,"armed":true,"until":"2099-01-01"}'],
    ['an array', '[1,true]'],
    ['null', 'null'],
    ['too large', `${'{"format":1,"armed":true}'.padEnd(300, ' ')}`],
  ])('reads a file that is %s as not armed', async (_, text) => {
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, LADDER_FILE), text);
    expect(await new FileLadderStore(dir).read()).toEqual({ armed: false, reason: 'unreadable' });
  });

  it('reads a flag that is a directory as not armed', async () => {
    await mkdir(join(dir, LADDER_FILE), { recursive: true });
    const read = await new FileLadderStore(dir).read();
    expect(read.armed).toBe(false);
  });

  it('decodes only the exact armed file as armed', () => {
    expect(decodeLadderFile(encodeLadderFile(true))).toEqual({ armed: true });
    expect(decodeLadderFile('{"armed":true,"format":1}')).toEqual({ armed: true });
    expect(decodeLadderFile('{"format":1,"armed":1}')).toEqual({
      armed: false,
      reason: 'unreadable',
    });
  });

  it('replaces a leftover temporary file and never writes through a link there', async () => {
    const store = new FileLadderStore(dir);
    await store.write(false);
    const outside = join(data, 'outside');
    await writeFile(outside, 'untouched');
    await symlink(outside, join(dir, `${LADDER_FILE}.tmp`));
    await store.write(true);
    expect(await readFile(outside, 'utf8')).toBe('untouched');
    expect(await store.read()).toEqual({ armed: true });
    expect(await readdir(dir)).toEqual([LADDER_FILE]);
  });

  it('rejects a write it cannot make, and keeps the flag it had', async () => {
    const store = new FileLadderStore(dir);
    await store.write(true);
    // A directory with something in it where the temporary file goes: no write can remove it,
    // root's included (CI may run as root).
    await mkdir(join(dir, `${LADDER_FILE}.tmp`, 'x'), { recursive: true });
    await expect(store.write(false)).rejects.toThrow();
    expect(await store.read()).toEqual({ armed: true });
    await rm(join(dir, `${LADDER_FILE}.tmp`), { recursive: true });
    // The next write goes through.
    await store.write(false);
    expect(await store.read()).toEqual({ armed: false, reason: 'disarmed' });
  });

  it('applies writes in the order asked', async () => {
    const store = new FileLadderStore(dir);
    const writes = [store.write(true), store.write(false), store.write(true), store.write(false)];
    await Promise.all(writes);
    expect(await store.read()).toEqual({ armed: false, reason: 'disarmed' });
  });
});
