/**
 * Prepared statements against PostgreSQL (../src/prepared.ts): one kept plan serves every
 * organisation and shows each only its own rows, and a connection whose kept plan a migration
 * made stale is replaced after one refusal.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { poolAsTx, readOrg, type Autocommit } from '../src/index.ts';
import { databaseOn, type Pool } from '../src/testing.ts';
import { appPool, createOrg, migratorClient, type TestOrg } from './support.ts';

const PREPARED = { prepared: true } as const;

describe('prepared statements', () => {
  let pool: Pool;
  let orgA: TestOrg;
  let orgB: TestOrg;
  let migrator: Awaited<ReturnType<typeof migratorClient>>;

  beforeAll(async () => {
    migrator = await migratorClient();
    orgA = await createOrg(migrator, 'Prepared A');
    orgB = await createOrg(migrator, 'Prepared B');
  });
  beforeEach(() => {
    // One connection, so every statement below meets the plan the one before it left.
    pool = appPool('sends statements of its own to read the plans its connection keeps', 1);
  });
  afterEach(async () => {
    await pool.end();
  });
  afterAll(async () => {
    await migrator.query('DROP TABLE IF EXISTS public.prepared_probe');
    await migrator.end();
  });

  it('shows each organisation its own rows from one plan that serves both', async () => {
    const db = databaseOn(pool);
    const names = (org: TestOrg) =>
      readOrg(db, org.orgId, async (tx) => {
        const { rows } = await tx.query<{ id: string }>(
          'SELECT id FROM organization WHERE id = ANY($1::uuid[])',
          [[orgA.orgId, orgB.orgId]],
          PREPARED,
        );
        return rows.map((row) => row.id);
      });
    // PostgreSQL plans the first five runs for their values and may then keep one plan for all.
    await pool.query("SET plan_cache_mode = 'force_generic_plan'");
    for (let turn = 0; turn < 3; turn += 1) {
      expect(await names(orgA)).toEqual([orgA.orgId]);
      expect(await names(orgB)).toEqual([orgB.orgId]);
    }
    const { rows } = await pool.query<{ generic: string; custom: string }>(
      `SELECT generic_plans AS generic, custom_plans AS custom FROM pg_prepared_statements
       WHERE statement LIKE 'SELECT id FROM organization%'`,
    );
    expect(rows).toEqual([{ generic: '6', custom: '0' }]);
  });

  it.each([
    [
      'in a transaction',
      (org: TestOrg, send: (on: Autocommit) => Promise<unknown>) =>
        readOrg(databaseOn(pool), org.orgId, send),
    ],
    [
      'on the pool',
      (_org: TestOrg, send: (on: Autocommit) => Promise<unknown>) =>
        send(poolAsTx(databaseOn(pool))),
    ],
  ])(
    'replaces a connection whose plan a migration made stale after one refusal, %s',
    async (_where, on) => {
      await migrator.query('DROP TABLE IF EXISTS public.prepared_probe');
      await migrator.query('CREATE TABLE public.prepared_probe (n integer, k integer)');
      await migrator.query('INSERT INTO public.prepared_probe VALUES (7, 1)');
      await migrator.query('GRANT SELECT ON public.prepared_probe TO tinnox_app');
      const read = () =>
        on(orgA, async (handle) => {
          const { rows } = await handle.query(
            'SELECT n FROM prepared_probe WHERE k = $1',
            ['1'],
            PREPARED,
          );
          return rows;
        });
      expect(await read()).toEqual([{ n: 7 }]);

      // A new column leaves a statement that names its columns alone.
      await migrator.query('ALTER TABLE public.prepared_probe ADD COLUMN note text');
      expect(await read()).toEqual([{ n: 7 }]);

      // A column's new type does not: PostgreSQL refuses the plan the connection keeps.
      await migrator.query('ALTER TABLE public.prepared_probe ALTER COLUMN n TYPE text');
      await expect(read()).rejects.toMatchObject({
        code: '0A000',
        routine: 'RevalidateCachedQuery',
      });
      // It would refuse for as long as it lived: the next request gets a new connection.
      expect(await read()).toEqual([{ n: '7' }]);

      // The same for a column it compares: the value's type was settled when it was prepared.
      await migrator.query('ALTER TABLE public.prepared_probe ALTER COLUMN k TYPE text');
      await expect(read()).rejects.toMatchObject({ code: '42883' });
      expect(await read()).toEqual([{ n: '7' }]);
    },
  );
});
