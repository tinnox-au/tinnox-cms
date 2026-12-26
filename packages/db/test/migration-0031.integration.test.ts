/**
 * Migration 0031: the Directory app (CMS-142; docs/portal-v2/directory-app-plan.md section 6.2,
 * decision Q3 b). It widens app_type_known with 'directory', lifts the 4,096 bytes of
 * app_settings_shape for that type only, and adds app_directory_settings_size, which holds a
 * directory's settings to 32,768 bytes.
 *
 * Builds a database at the level before 0031 with the seeders of the migrate-forward chain
 * (levels.ts, atLevel), adds an app of every earlier type whose settings are the largest that
 * level takes, shows that the level refuses a directory, applies 0031 with the real runner,
 * checks that no app changed, and then, as the runtime role, what each type's settings may
 * weigh. The last test is the contract's margin: the largest directory the contract takes, in
 * the form jsonb stores least well, fits the database's limit.
 *
 * The database is this file's own, dropped in `afterAll`: neither the shared integration-test
 * database nor the migrate-forward chain's is touched.
 */
import { randomBytes } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import type pg from 'pg';
import type { DirectorySettings } from '@tinnox/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withOrg, type Pool } from '../src/testing.ts';
import type { MigrationResult } from '../src/migrate.ts';
import { MIGRATIONS, atLevel, currentLevels, type LevelDatabase } from './levels.ts';
import { BEFORE_ALERTS_A as A } from './levels/seed-0013.ts';
import { PG, appPool, pgViolation, testOrgId } from './support.ts';

const TARGET = '0031_directory_app.sql';
/** This file's own level database, so a run elsewhere of the migrate-forward chain is not hit. */
const DATABASE = 'tinnox_directory_app_test';

const EARLIER_TYPES = [
  'clock',
  'date',
  'countdown',
  'ticker',
  'qr',
  'text',
  'web',
  'wayfinding',
] as const;
const SETTINGS_MAX = 4096;
const DIRECTORY_MAX = 32768;
/**
 * DIRECTORY_SETTINGS_MAX_BYTES of packages/contracts/src/directory.ts, restated: packages/db
 * takes only types from @tinnox/contracts (D19). packages/contracts/src/directory.test.ts pins
 * the same value there.
 */
const DIRECTORY_SETTINGS_MAX_BYTES = 30720;

let level: LevelDatabase | undefined;
let admin: pg.Client | undefined;
let pool: Pool | undefined;
let upgrade: MigrationResult;
let previous: string;
let appsBefore: unknown[];
let directoryBefore: Awaited<ReturnType<typeof pgViolation>>;

const orgA = testOrgId(A.org);
const check = (constraint: string) => ({ code: PG.check, constraint });

function clients(): { level: LevelDatabase; admin: pg.Client; pool: Pool } {
  if (level === undefined || admin === undefined || pool === undefined) {
    throw new Error('beforeAll did not finish');
  }
  return { level, admin, pool };
}

const apps = async (): Promise<unknown[]> =>
  (await clients().admin.query<Record<string, unknown>>('SELECT * FROM app ORDER BY id')).rows;

/** What the checks measure: the bytes of the settings as jsonb, before they are stored. */
async function jsonbBytes(settings: string): Promise<number> {
  const { rows } = await clients().admin.query<{ n: number }>(
    'SELECT pg_column_size($1::jsonb) AS n',
    [settings],
  );
  return rows[0]?.n ?? Number.NaN;
}

/**
 * Settings of exactly `bytes` as jsonb. The address is what a web page's own check asks for
 * (app_web_url_https, 0024); the filler is random, so that a stored row is not made small by
 * compression.
 */
async function sized(bytes: number): Promise<string> {
  const settings = (filler: string) => JSON.stringify({ url: 'https://example.com/', filler });
  const room = bytes - (await jsonbBytes(settings('')));
  const made = settings(randomBytes(room).toString('base64').slice(0, room));
  expect(await jsonbBytes(made)).toBe(bytes);
  return made;
}

let serial = 0;
/** Inserts an app of `type` as the runtime role; the violation, or the new row's id. */
async function insert(
  type: string,
  settings: string,
): Promise<string | NonNullable<Awaited<ReturnType<typeof pgViolation>>>> {
  let id = '';
  const violation = await pgViolation(
    withOrg(clients().pool, orgA, async (tx) => {
      const made = await tx.query<{ id: string }>(
        `INSERT INTO app (org_id, type, name, settings) VALUES ($1, $2, $3, $4) RETURNING id`,
        [A.org, type, `Level 0031 ${type} ${String(++serial)}`, settings],
      );
      id = made.rows[0]?.id ?? '';
    }),
  );
  return violation ?? id;
}

const update = (sql: string, values: unknown[]) =>
  pgViolation(withOrg(clients().pool, orgA, (tx) => tx.query(sql, values)));

const UUID = /^[0-9a-f-]{36}$/;

beforeAll(async () => {
  const names = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql')).sort();
  expect(names).toContain(TARGET);
  const levels = await currentLevels();
  const prior = levels[levels.findIndex((l) => l.file === TARGET) - 1];
  if (prior === undefined) throw new Error(`${TARGET} has no level before it`);
  previous = prior.file;
  level = await atLevel(prior.level, { seed: true, database: DATABASE });
  admin = await level.administrator();
  pool = appPool('writes apps as the runtime role around 0031', 2, level.appUrl);

  // The largest settings the level before takes, in every type it has.
  for (const type of EARLIER_TYPES) {
    expect(await insert(type, await sized(SETTINGS_MAX)), type).toMatch(UUID);
  }
  directoryBefore = await pgViolation(
    withOrg(pool, orgA, (tx) =>
      tx.query(
        `INSERT INTO app (org_id, type, name, settings) VALUES ($1, 'directory', $2, '{}')`,
        [A.org, 'Level 0031 before'],
      ),
    ),
  );

  appsBefore = await apps();
  upgrade = await level.upgrade();
}, 60_000);

afterAll(async () => {
  await pool?.end();
  await admin?.end();
  await level?.drop();
});

describe('migration 0031 on a database that already holds apps of every earlier type', () => {
  it('is applied on top of the level before it, once', async () => {
    const later = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql') && n > TARGET);
    expect(upgrade.alreadyApplied.at(-1)).toBe(previous);
    expect(upgrade.applied).toEqual([TARGET, ...later.sort()]);
    const again = await clients().level.upgrade();
    expect(again.applied).toEqual([]);
    expect(again.alreadyApplied).toContain(TARGET);
  });

  it('was needed: the level before refused a directory', () => {
    expect(directoryBefore).toEqual(check('app_type_known'));
  });

  it('changes no app, the eight at 4,096 bytes included', async () => {
    // The seeders' clock, web page and Wayfinding app, and this file's eight.
    expect(appsBefore).toHaveLength(3 + EARLIER_TYPES.length);
    expect(await apps()).toEqual(appsBefore);
  });

  it('holds the three checks, validated against the rows that existed', async () => {
    const checks = await clients().admin.query(
      `SELECT conname::text AS name, convalidated AS validated, pg_get_constraintdef(oid) AS definition
       FROM pg_constraint
       WHERE conrelid = 'public.app'::regclass
         AND conname IN ('app_type_known', 'app_settings_shape', 'app_directory_settings_size')
       ORDER BY conname`,
    );
    expect(checks.rows).toEqual([
      {
        name: 'app_directory_settings_size',
        validated: true,
        definition: "CHECK (((type <> 'directory'::text) OR (pg_column_size(settings) <= 32768)))",
      },
      {
        name: 'app_settings_shape',
        validated: true,
        definition:
          "CHECK (((jsonb_typeof(settings) = 'object'::text) AND ((type = 'directory'::text) OR (pg_column_size(settings) <= 4096))))",
      },
      {
        name: 'app_type_known',
        validated: true,
        definition: `CHECK ((type = ANY (ARRAY[${[...EARLIER_TYPES, 'directory']
          .map((type) => `'${type}'::text`)
          .join(', ')}])))`,
      },
    ]);
  });
});

describe('the settings of an app after 0031, as the runtime role', () => {
  it('takes a directory, and still refuses an unknown type', async () => {
    expect(await insert('directory', '{}')).toMatch(UUID);
    expect(await insert('Directory', '{}')).toEqual(check('app_type_known'));
    expect(await insert('kiosk', '{}')).toEqual(check('app_type_known'));
  });

  it('still holds every other type to 4,096 bytes', async () => {
    const over = await sized(SETTINGS_MAX + 1);
    const most = await sized(SETTINGS_MAX);
    for (const type of EARLIER_TYPES) {
      expect(await insert(type, most), type).toMatch(UUID);
      expect(await insert(type, over), type).toEqual(check('app_settings_shape'));
    }
  });

  it('holds a directory to 32,768 bytes', async () => {
    expect(await insert('directory', await sized(SETTINGS_MAX + 1))).toMatch(UUID);
    expect(await insert('directory', await sized(DIRECTORY_MAX))).toMatch(UUID);
    expect(await insert('directory', await sized(DIRECTORY_MAX + 1))).toEqual(
      check('app_directory_settings_size'),
    );
  });

  it('holds an edit to the limit of the row’s type, which cannot change', async () => {
    const directory = await insert('directory', await sized(DIRECTORY_MAX));
    const text = await insert('text', await sized(SETTINGS_MAX));
    const set = 'UPDATE app SET settings = $2 WHERE id = $1';
    expect(await update(set, [directory, await sized(DIRECTORY_MAX + 1)])).toEqual(
      check('app_directory_settings_size'),
    );
    expect(await update(set, [text, await sized(SETTINGS_MAX + 1)])).toEqual(
      check('app_settings_shape'),
    );
    // A change that leaves the settings alone judges them as they are stored, and passes.
    expect(
      await update(`UPDATE app SET name = 'Level 0031 renamed' WHERE id = $1`, [directory]),
    ).toBeNull();
    // A full directory cannot become a type with the smaller limit, nor the other way round.
    expect(await update(`UPDATE app SET type = 'directory' WHERE id = $1`, [text])).toEqual({
      code: PG.insufficientPrivilege,
      constraint: null,
    });
  });

  it('still asks every type, a directory too, for an object', async () => {
    for (const settings of ['[]', '"rows"', 'null']) {
      expect(await insert('directory', settings), settings).toEqual(check('app_settings_shape'));
      expect(await insert('text', settings), settings).toEqual(check('app_settings_shape'));
    }
  });
});

describe('the margin of the contract’s byte limit under the database’s', () => {
  /**
   * A directory whose JSON text is exactly `DIRECTORY_SETTINGS_MAX_BYTES`, in the form whose
   * jsonb is largest beside its text. jsonb spends 12 bytes more than the text on a row of three
   * cells (a header and four entries for `[`, `]`, six quotes and three commas, and up to 3
   * bytes of padding before the row) and nothing more on a cell's own bytes, so the worst
   * directory has all 100 rows, each padded by 3: the bytes of a row's cells are 1 more than a
   * multiple of 4. The text is then filled to the limit with cells of 80 three-byte characters
   * and of ASCII, a row at a time and 4 bytes at a time, and the title takes the last bytes.
   * The header lengths and the two numbers are those that pad most.
   */
  function worstCase(): DirectorySettings {
    const settings: DirectorySettings = {
      title: '',
      columns: [
        { kind: 'text', header: '' },
        { kind: 'text', header: 'bbb' },
        { kind: 'text', header: 'ccc' },
      ],
      // 1 + 1 + 3 = 5 bytes.
      rows: Array.from({ length: 100 }, () => ['a', 'b', 'ccc']),
      sort: 'manual',
      textColour: '#ffffff',
      backgroundColour: '#000000',
      titleBarColour: '#000000',
      titleTextColour: '#ffffff',
      headerRowColour: '#000000',
      headerTextColour: '#ffffff',
      rowStripeColour: '#000000',
      // Numbers of one digit, not 'auto': jsonb aligns a number and stores it in 8 bytes.
      rowSlots: 5,
      textSize: 'auto',
      pageSeconds: 5,
    };
    const room = () => DIRECTORY_SETTINGS_MAX_BYTES - Buffer.byteLength(JSON.stringify(settings));
    // 240 + 240 + 1 = 481 bytes: 476 more than the row it replaces.
    const wide = '€'.repeat(80);
    for (let r = 0; r < 100 && room() >= 476; r++) settings.rows[r] = [wide, wide, 'c'];
    // The short rows left take ASCII, 4 bytes at a time up to 77 characters (still 1 over a
    // multiple of 4 with the two cells before it).
    for (let r = 0; r < 100; r++) {
      const row = settings.rows[r];
      if (row?.[2] !== 'ccc') continue;
      row[2] = 'c'.repeat(3 + 4 * Math.min(18, Math.floor(room() / 4)));
    }
    settings.title = 't'.repeat(room());
    return settings;
  }

  it('takes the largest directory the contract takes, in the form jsonb stores least well', async () => {
    const settings = worstCase();
    const text = JSON.stringify(settings);
    expect(Buffer.byteLength(text)).toBe(DIRECTORY_SETTINGS_MAX_BYTES);
    expect(settings.rows).toHaveLength(100);
    for (const row of settings.rows) {
      expect(Buffer.byteLength(row.join('')) % 4, row.join('|')).toBe(1);
      for (const cell of row) expect(cell.length).toBeLessThanOrEqual(80);
    }
    expect(settings.title.length).toBeLessThanOrEqual(80);

    const stored = await jsonbBytes(text);
    // Measured on PostgreSQL 17: 1,302 bytes over the text, 32,022 in all. It is the most that
    // a search over the header lengths, the two numbers and the short rows' cell lengths found
    // (the form above). Not asserted exactly: it is the layout of one PostgreSQL version. What
    // must hold is that the overhead is near what jsonb's layout predicts (at least the 12 bytes
    // of each of 100 rows, so the form is the worst one) and inside the contract's margin.
    const overhead = stored - DIRECTORY_SETTINGS_MAX_BYTES;
    expect(overhead).toBeGreaterThanOrEqual(1200);
    expect(overhead).toBeLessThanOrEqual(DIRECTORY_MAX - DIRECTORY_SETTINGS_MAX_BYTES);
    expect(stored).toBeLessThanOrEqual(DIRECTORY_MAX);
    expect(await insert('directory', text)).toMatch(UUID);
  });
});
