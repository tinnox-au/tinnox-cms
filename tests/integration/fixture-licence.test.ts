/**
 * The licence createOrg gives every API test organisation (apps/api/test/support.ts): active for
 * the whole of a test run, with a number of its own, and the two options that change it. S6 will
 * refuse most writes of an organisation with no current licence, so the fixture must hold before
 * it lands. The rows are read as tinnox_migrator inside the organisation, under row-level
 * security, and judged by the same function as the API's (licenceStateOf) at the database's now().
 */
import { LICENCE_NUMBER_PATTERN, LICENCE_SCREENS_MAX } from '@tinnox/contracts';
import { licenceStateOf, type LicenceStateResult } from '@tinnox/domain';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { FIXTURE_LICENCE_SCREENS, createOrg, migratorUrl, type TestOrg } from './support.ts';

interface StoredLicence {
  readonly licence_number: string;
  readonly screens: number;
  readonly starts_at: Date;
  readonly ends_at: Date;
}

/** The organisation's licences and the database's now(), in one snapshot. */
async function licencesOf(org: TestOrg): Promise<{
  readonly rows: StoredLicence[];
  readonly now: number;
  readonly state: LicenceStateResult;
}> {
  const client = new pg.Client({ connectionString: migratorUrl() });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.org_id', $1, true)", [org.orgId]);
    const { rows } = await client.query<StoredLicence>(
      'SELECT licence_number, screens, starts_at, ends_at FROM licence_grant WHERE org_id = app_org_id() ORDER BY licence_number',
    );
    const now = (await client.query<{ now: Date }>('SELECT now() AS now')).rows[0]?.now.getTime();
    await client.query('COMMIT');
    if (now === undefined) throw new Error('the database gave no clock');
    const grants = rows.map((row) => ({
      screens: row.screens,
      startsAt: row.starts_at.getTime(),
      endsAt: row.ends_at.getTime(),
      trial: false,
    }));
    return { rows, now, state: licenceStateOf(grants, now) };
  } finally {
    await client.end();
  }
}

describe('createOrg and its fixture licence', () => {
  it('makes the organisation active, with the fixture screen limit and years of cover', async () => {
    const org = await createOrg('Fixture licence, default');
    const { rows, now, state } = await licencesOf(org);
    expect(rows).toHaveLength(1);
    expect(state).toMatchObject({ state: 'active', limit: FIXTURE_LICENCE_SCREENS });
    // Ahead by most of the term bound (3,660 days of 24 hours), so no test run or advanced
    // clock reaches the end; behind by a day, so a lagging clock is inside it too.
    expect(state.activeUntil).toBeGreaterThan(now + 2_900 * 86_400_000);
    // A day before createOrg's now(), which is at or before this read's (and within a minute of
    // it): a test clock set back, as advanceClock(-31 minutes) does, is still inside the licence.
    const startsAt = rows[0]?.starts_at.getTime() ?? Number.NaN;
    expect(startsAt).toBeLessThanOrEqual(now - 86_400_000);
    expect(startsAt).toBeGreaterThan(now - 86_400_000 - 60_000);
    expect(rows[0]?.licence_number).toMatch(LICENCE_NUMBER_PATTERN);
    expect(FIXTURE_LICENCE_SCREENS).toBeGreaterThanOrEqual(1000);
    expect(FIXTURE_LICENCE_SCREENS).toBeLessThanOrEqual(LICENCE_SCREENS_MAX);
  });

  it('leaves a try-out organisation with no licence', async () => {
    const org = await createOrg('Fixture licence, try-out', { tryOut: true });
    const { rows, state } = await licencesOf(org);
    expect(rows).toEqual([]);
    expect(state).toMatchObject({ state: 'tryout', limit: 0 });
  });

  it('sets the screen limit when licenceScreens says one', async () => {
    const org = await createOrg('Fixture licence, three screens', { licenceScreens: 3 });
    const { rows, state } = await licencesOf(org);
    expect(rows).toHaveLength(1);
    expect(state).toMatchObject({ state: 'active', limit: 3 });
  });

  it('refuses a try-out with a screen limit, and a limit the table refuses', async () => {
    await expect(createOrg('x', { tryOut: true, licenceScreens: 3 })).rejects.toThrow(/try-out/);
    // licence_grant_screens_range: the licence's insert fails, and the organisation's with it.
    await expect(createOrg('y', { licenceScreens: 0 })).rejects.toThrow(/licence_grant_screens/);
  });

  it('gives organisations created in one test different licence numbers', async () => {
    const [a, b, c] = await Promise.all([
      createOrg('Fixture licence, one'),
      createOrg('Fixture licence, two'),
      createOrg('Fixture licence, three'),
    ]);
    const numbers = (await Promise.all([a, b, c].map((org) => licencesOf(org)))).map(
      (found) => found.rows[0]?.licence_number,
    );
    expect(new Set(numbers).size).toBe(3);
  });
});
