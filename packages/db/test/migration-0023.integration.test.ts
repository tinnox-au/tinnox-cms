/**
 * Migration 0023: the update alert may remember a skipped release (CMS-82;
 * docs/linux-player-update-design.md section 17.7). It widens one CHECK,
 * display_update_alerted_shape, by the letter n, and changes nothing else.
 *
 * Builds a database at the level before 0023 with the seeders of the migrate-forward chain
 * (levels.ts, atLevel), whose level 0018 leaves one display assigned with an alert already raised
 * for a failed trial ("f13", levels/seed-0018.ts). It shows that the level before refuses a claim
 * of "n14", applies 0023 with the real runner, and checks that the row is as it was, that the
 * runtime role can now claim a skip, that every other letter and shape is refused as before, and
 * that no other constraint of the table changed.
 *
 * The database is atLevel's own, dropped in `afterAll`; the shared integration-test database is
 * not touched.
 */
import { readdir } from 'node:fs/promises';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withOrg, type Pool } from '../src/testing.ts';
import type { MigrationResult } from '../src/migrate.ts';
import { MIGRATIONS, atLevel, currentLevels, type LevelDatabase } from './levels.ts';
import { BEFORE_ALERTS_A } from './levels/seed-0013.ts';
import { PG, appPool, pgViolation, testOrgId } from './support.ts';

const TARGET = '0023_player_update_skip_alert.sql';
const SHAPE = 'display_update_alerted_shape';

let level: LevelDatabase | undefined;
let admin: pg.Client | undefined;
let pool: Pool | undefined;
let upgrade: MigrationResult;
let previous: string;
let rowsBefore: unknown[];
let rowsAfter: unknown[];
let constraintsBefore: Record<string, string>;
let skipBefore: Awaited<ReturnType<typeof pgViolation>>;

/** The display seed-0018 assigned, in the organisation of seed-0013. */
const a = { orgId: testOrgId(BEFORE_ALERTS_A.org), displayId: BEFORE_ALERTS_A.display };

function clients(): { level: LevelDatabase; admin: pg.Client; pool: Pool } {
  if (level === undefined || admin === undefined || pool === undefined) {
    throw new Error('beforeAll did not finish');
  }
  return { level, admin, pool };
}

/** Every row of display_update, read as the administrator (the table's policy hides them from others). */
async function rows(client: pg.Client): Promise<unknown[]> {
  const result = await client.query<Record<string, unknown>>(
    `SELECT display_id, org_id, product, channel, pinned_sequence, alerted_result, alerted_at
     FROM public.display_update ORDER BY display_id`,
  );
  return result.rows;
}

/** Every constraint of display_update by name, as pg_get_constraintdef prints it. */
async function constraints(client: pg.Client): Promise<Record<string, string>> {
  const result = await client.query<{ name: string; definition: string }>(
    `SELECT conname AS name, pg_get_constraintdef(oid) AS definition
     FROM pg_constraint WHERE conrelid = 'public.display_update'::regclass ORDER BY conname`,
  );
  return Object.fromEntries(result.rows.map((r) => [r.name, r.definition]));
}

/** The alert check's claim of `result` as the runtime role: null when stored, else the violation. */
const claim = (app: Pool, result: string | null, at = 'now()') =>
  pgViolation(
    withOrg(app, a.orgId, (tx) =>
      tx.query(
        `UPDATE display_update SET alerted_result = $2, alerted_at = ${at}
         WHERE display_id = $1 AND org_id = app_org_id()`,
        [a.displayId, result],
      ),
    ),
  );

beforeAll(async () => {
  const names = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql')).sort();
  expect(names).toContain(TARGET);
  const levels = await currentLevels();
  const prior = levels[levels.findIndex((l) => l.file === TARGET) - 1];
  if (prior === undefined) throw new Error(`${TARGET} has no level before it`);
  previous = prior.file;
  level = await atLevel(prior.level, { seed: true });
  admin = await level.administrator();
  pool = appPool('claims update alerts as the runtime role around 0023', 2, level.appUrl);

  // The claim is refused and its transaction rolled back, so the row stays as the seeder left it.
  skipBefore = await claim(pool, 'n14');
  rowsBefore = await rows(admin);
  constraintsBefore = await constraints(admin);
  upgrade = await level.upgrade();
  rowsAfter = await rows(admin);
}, 60_000);

afterAll(async () => {
  await pool?.end();
  await admin?.end();
  await level?.drop();
});

describe('migration 0023 on a database that already holds a raised update alert', () => {
  it('is applied on top of the level before it, once', async () => {
    const later = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql') && n > TARGET);
    expect(upgrade.alreadyApplied.at(-1)).toBe(previous);
    expect(upgrade.applied).toEqual([TARGET, ...later.sort()]);
    const again = await clients().level.upgrade();
    expect(again.applied).toEqual([]);
    expect(again.alreadyApplied).toContain(TARGET);
  });

  it('keeps the assignment and the alert raised before it, to the value', () => {
    expect(rowsBefore).toHaveLength(1);
    expect(rowsBefore[0]).toMatchObject({ display_id: a.displayId, alerted_result: 'f13' });
    expect(rowsAfter).toEqual(rowsBefore);
  });

  it('changes the letters of the one CHECK and no other constraint of the table', async () => {
    const before = constraintsBefore[SHAPE] ?? '';
    expect(before).toContain("'^[fdxe][1-9][0-9]{0,14}$'");
    const after = await constraints(clients().admin);
    expect(after).toEqual({
      ...constraintsBefore,
      [SHAPE]: before.replace('^[fdxe]', '^[fdxen]'),
    });
    // Still written IS TRUE (0008): a NULL result of the expression refuses the row.
    expect(after[SHAPE]).toContain('IS TRUE');
  });

  it('lets the runtime role claim a skip, which the level before refused', async () => {
    expect(skipBefore).toEqual({ code: PG.check, constraint: SHAPE });
    const { pool: app, admin: reader } = clients();
    for (const result of ['n14', 'n1', `n${'9'.repeat(15)}`]) {
      expect(await claim(app, result), result).toBeNull();
    }
    expect(await rows(reader)).toMatchObject([{ alerted_result: `n${'9'.repeat(15)}` }]);
    // The letters of 0018 as before.
    for (const result of ['f13', 'd1', 'e13', `x${'9'.repeat(15)}`]) {
      expect(await claim(app, result), result).toBeNull();
    }
  });

  it('refuses every other letter and shape as before', async () => {
    const { pool: app } = clients();
    for (const result of [
      'i14',
      'n',
      'n0',
      'n014',
      'N14',
      'n14 ',
      ' n14',
      'nn14',
      'fn14',
      'n14\n',
      'n-14',
      'n14 fetcher-1',
      `n${'1'.repeat(16)}`,
      '',
    ]) {
      expect(await claim(app, result), JSON.stringify(result)).toEqual({
        code: PG.check,
        constraint: SHAPE,
      });
    }
    // A result still comes with its time, and a time with its result.
    expect(await claim(app, 'n14', 'NULL')).toEqual({
      code: PG.check,
      constraint: 'display_update_alerted_pair',
    });
    expect(await claim(app, null)).toEqual({
      code: PG.check,
      constraint: 'display_update_alerted_pair',
    });
  });
});
