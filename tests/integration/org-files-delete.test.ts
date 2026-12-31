/**
 * The file command of a customer's deletion (apps/api/src/org-files-delete.ts;
 * docs/customer-deletion-design.md section 8), run as a person runs it: a process of its own with
 * the API's settings, on folders of its own. What a restored disk and a finished case give is here
 * too; the line it prints goes through org-delete in ./org-delete-restore.test.ts.
 */
import { randomUUID } from 'node:crypto';
import {
  access,
  link,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connectMigrator, type MigratorPool } from '@tinnox/db/migrate';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  administrator,
  deleteWhole,
  filesCommand,
  fullOrg,
  REF,
  startNow,
  type FullOrg,
} from './org-delete.test-support.ts';
import { migratorUrl } from './support.ts';

let pool: MigratorPool;
let admin: pg.Client;
let target: FullOrg;
let other: FullOrg;
/** One server's disk: the media volume and the job exchange. */
let media: string;
let jobs: string;
const disks: string[] = [];

beforeAll(async () => {
  pool = await connectMigrator(migratorUrl(), { applicationName: 'tinnox-org-delete' });
  admin = await administrator();
  target = await fullOrg(admin, 'Files');
  other = await fullOrg(admin, 'Files of another');
  await startNow(pool, target);
});
afterAll(async () => {
  await admin.end();
  await pool.end();
  for (const disk of disks) await rm(disk, { recursive: true });
});

beforeEach(async () => {
  const disk = await mkdtemp(join(tmpdir(), 'org-files-'));
  disks.push(disk);
  media = join(disk, 'media');
  jobs = join(disk, 'jobs');
  for (const folder of [
    join(media, 'objects', target.orgId),
    join(media, 'objects', other.orgId),
    join(media, '.tmp'),
    join(jobs, 'inbox'),
    join(jobs, 'outbox'),
  ]) {
    await mkdir(folder, { recursive: true });
  }
  for (const org of [target, other]) {
    // The object of the ready media row, and one no row names (RES-46).
    await writeFile(join(media, 'objects', org.storageKey), org.name);
    await writeFile(join(media, 'objects', org.orgId, randomUUID()), 'no row');
  }
});

const folder = (org: FullOrg): string => join(media, 'objects', org.orgId);

const command = (...args: Args): ReturnType<typeof filesCommand> =>
  filesCommand({ mediaRoot: media, jobsDir: jobs }, ...args);
type Args = Parameters<typeof filesCommand> extends [unknown, ...infer Rest] ? Rest : never;

/** Expects a refusal that leaves the customer's files as they were. */
async function refuses(message: RegExp, ...args: Args): Promise<void> {
  const { code, output, line } = await command(...args);
  expect(output).toMatch(message);
  expect(code).toBe(1);
  expect(line).toBeNull();
}

describe('org-files-delete', () => {
  it('only looks, then deletes the whole folder of one customer, and can run again', async () => {
    const otherFiles = await readdir(folder(other));
    const looked = await command(target, 'look');
    expect(looked).toMatchObject({ code: 0, line: { removed: 0, absent: false } });
    expect(await readdir(folder(target))).toHaveLength(2);

    const before = Date.now();
    const deleted = await command(target, 'delete');
    expect(deleted.line).toMatchObject({
      host: new URL(process.env['TEST_DATABASE_URL'] ?? '').hostname,
      orgId: target.orgId,
      requestRef: REF,
      removed: 2,
      absent: true,
      oldSharedEntries: 0,
    });
    expect(Math.abs(Date.parse(deleted.line?.at ?? '') - before)).toBeLessThan(20_000);
    await expect(access(folder(target))).rejects.toThrow(/ENOENT/);
    expect(await readdir(folder(other))).toEqual(otherFiles);
    expect(await readFile(join(media, 'objects', other.storageKey), 'utf8')).toBe(other.name);

    expect((await command(target, 'delete')).line).toMatchObject({ removed: 0, absent: true });
  });

  it('refuses without a started deletion, another case, an unknown id and a running check', async () => {
    await refuses(/has not started/, other, 'delete');
    await refuses(/under another case/, target, 'delete', 'DEL-9');
    await refuses(/no organisation with this id/, { orgId: randomUUID() }, 'delete');
    await refuses(/no organisation with this id/, { orgId: '../..' }, 'delete');
    const { rows } = await admin.query<{ id: string }>(
      `INSERT INTO media (org_id, kind, status, original_name)
       VALUES ($1, 'image', 'processing', 'late.png') RETURNING id`,
      [target.orgId],
    );
    await refuses(/still being checked/, target, 'delete');
    await admin.query('DELETE FROM media WHERE id = $1', [rows[0]?.id]);
    for (const org of [target, other]) expect(await readdir(folder(org))).toHaveLength(2);
    expect((await command(target, 'erase')).code).toBe(2);
  });

  it.each([
    ['the media volume', () => media],
    ['objects', () => join(media, 'objects')],
    ['.tmp', () => join(media, '.tmp')],
    ['the inbox', () => join(jobs, 'inbox')],
    ['the outbox', () => join(jobs, 'outbox')],
  ])('fails when %s is not there, and does not make it', async (_name, path) => {
    const aside = `${path()}-aside`;
    await rename(path(), aside);
    await refuses(/ENOENT|is missing/, target, 'delete');
    await expect(access(path())).rejects.toThrow(/ENOENT/);
    await rename(aside, path());
    expect(await readdir(folder(target))).toHaveLength(2);
  });

  it('refuses a link in place of the folder, also to another customer', async () => {
    await rm(folder(target), { recursive: true });
    await symlink(folder(other), folder(target));
    await refuses(/not a directory of its own/, target, 'delete');
    expect(await readdir(folder(other))).toHaveLength(2);
  });

  it('stops before anything is deleted at an entry that is not a media file', async () => {
    const own = folder(target);
    const cases: [string, () => Promise<unknown>][] = [
      [randomUUID(), () => symlink(join(media, 'objects', other.storageKey), join(own, last()))],
      [randomUUID(), () => mkdir(join(own, last()))],
      ['notes.txt', () => writeFile(join(own, last()), 'x')],
      [randomUUID().toUpperCase(), () => writeFile(join(own, last()), 'x')],
    ];
    let current = '';
    const last = (): string => current;
    for (const [name, plant] of cases) {
      current = name;
      await plant();
      await refuses(/1 entries .* are not media files\. Nothing was deleted/, target, 'delete');
      expect(await readdir(own)).toHaveLength(3);
      await rm(join(own, name), { recursive: true });
    }
    expect(await readFile(join(media, 'objects', other.storageKey), 'utf8')).toBe(other.name);
  });

  it('counts old entries of the shared folders, second links too, and deletes none', async () => {
    const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
    // An interrupted upload leaves its temporary name as a second link to the object.
    const temporary = join(media, '.tmp', randomUUID());
    await link(join(media, 'objects', target.storageKey), temporary);
    await mkdir(join(jobs, 'outbox', `${randomUUID()}.pages`));
    const inbox = join(jobs, 'inbox', randomUUID());
    await writeFile(inbox, 'x');
    const alive = join(jobs, 'outbox', '.worker-alive');
    await writeFile(alive, '');
    for (const path of [temporary, inbox, alive]) await utimes(path, old, old);

    const { line } = await command(target, 'delete');
    expect(line).toMatchObject({ removed: 2, absent: true, oldSharedEntries: 2 });
    expect(await readFile(temporary, 'utf8')).toBe(target.name);
    expect(await readdir(join(jobs, 'inbox'))).toHaveLength(1);
  });

  it('finishes what an earlier run left half done', async () => {
    await rm(join(media, 'objects', target.storageKey));
    expect((await command(target, 'delete')).line).toMatchObject({ removed: 1, absent: true });
    await mkdir(folder(target));
    expect((await command(target, 'delete')).line).toMatchObject({ removed: 0, absent: true });
  });

  it('works for a finished case, as after a restore of the disk alone', async () => {
    const finished = await fullOrg(admin, 'Finished files');
    await deleteWhole(pool, admin, finished);
    await mkdir(folder(finished));
    await writeFile(join(media, 'objects', finished.storageKey), 'back');
    expect((await command(finished, 'delete')).line).toMatchObject({ removed: 1, absent: true });
  });
});
