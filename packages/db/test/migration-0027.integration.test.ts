/**
 * Migration 0027: wayfinding maps in the CMS (CMS-116; docs/wayfinding-plan.md sections 6.1, 6.3
 * and 7.3; step 2.1 of its section 9). organization gets wayfinding_enabled; five tenant tables
 * (wayfinding_map, wayfinding_map_version, wayfinding_link, wayfinding_closure and
 * wayfinding_link_day) and sec.wayfinding_link_by_token_hash. No route reads or writes them yet,
 * so this file is where their rules are held until steps 2.2 and 2.3.
 *
 * Builds a database at migration 0026 with the seeders of the migrate-forward chain (levels.ts,
 * atLevel), applies 0027 with the real migration runner and checks that nothing that existed
 * changed and no organisation is switched on, the exact grants, what each role can do, that a
 * version is written once and published once, that a map shows only a published version of
 * itself, that an organisation reaches only its own rows, every constraint, and which addresses
 * the lookup answers. The lookup's cases as the API calls it are in sec.integration.test.ts too.
 *
 * The database is atLevel's own, dropped in `afterAll`; the shared integration-test database is
 * not touched.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import type pg from 'pg';
import type { WayfindingClosureReason, WayfindingPublishConfirmation } from '@tinnox/contracts';
import { afterAll, beforeAll, describe, expect, expectTypeOf, it } from 'vitest';
import { poolAsTx, wayfindingLinkByTokenHash } from '../src/index.ts';
import { databaseOn, withOrg, type Pool } from '../src/testing.ts';
import type { MigrationResult } from '../src/migrate.ts';
import { MIGRATIONS, atLevel, type LevelDatabase } from './levels.ts';
import { BEFORE_ALERTS_A, BEFORE_ALERTS_B } from './levels/seed-0013.ts';
import {
  PG,
  appPool,
  asDefiner,
  pgCode,
  pgViolation,
  testOrgId,
  WITHOUT_DELETION,
} from './support.ts';

const TARGET = '0027_wayfinding_maps.sql';

// The lists and limits of packages/contracts/src/wayfinding-map.ts and wayfinding-v2.ts,
// restated: packages/db takes only types from @tinnox/contracts (D19).
// packages/contracts/src/wayfinding-map.test.ts pins the same values there, the patterns
// included. The two lists are held to the contract's types (below, at compile time) and the
// CHECKs to the two lists ('prints the two lists whole').
const PUBLISH_CONFIRMATIONS = ['public_and_safe_1'] as const;
const CLOSURE_REASONS = ['works', 'cleaning', 'event', 'hazard', 'lift_out_of_service'] as const;
expectTypeOf<
  (typeof PUBLISH_CONFIRMATIONS)[number]
>().toEqualTypeOf<WayfindingPublishConfirmation>();
expectTypeOf<(typeof CLOSURE_REASONS)[number]>().toEqualTypeOf<WayfindingClosureReason>();
const MAP_NAME_MAX_LENGTH = 120;
const PUBLIC_TITLE_MAX_LENGTH = 80;
const LINK_LABEL_MAX_LENGTH = 120;
const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024;
const MAX_REF_LENGTH = 64;
const MAX_WARNING_CODES = 100;
const MAX_WARNING_CODE_LENGTH = 64;
const CLOSURE_MAX_REFS = 200;

const TABLES = [
  'wayfinding_map',
  'wayfinding_map_version',
  'wayfinding_link',
  'wayfinding_closure',
  'wayfinding_link_day',
] as const;
type Table = (typeof TABLES)[number];

let level: LevelDatabase | undefined;
let migrator: pg.Client | undefined;
let pool: Pool | undefined;
let upgrade: MigrationResult;
/** The rows of the tables the new ones point at, as they were before the upgrade. */
let before: Record<string, unknown[]>;

interface Org {
  readonly orgId: ReturnType<typeof testOrgId>;
  readonly site: string;
  readonly owner: string;
}
const a: Org & { readonly editor: string } = {
  orgId: testOrgId(BEFORE_ALERTS_A.org),
  site: BEFORE_ALERTS_A.site,
  owner: BEFORE_ALERTS_A.owner,
  editor: BEFORE_ALERTS_A.editor,
};
const b: Org = {
  orgId: testOrgId(BEFORE_ALERTS_B.org),
  site: BEFORE_ALERTS_B.site,
  owner: BEFORE_ALERTS_B.owner,
};

// The one column 0027 adds to a table that existed is left out, so the rest compares whole.
const UNTOUCHED = {
  organization: `SELECT to_jsonb(t) - 'wayfinding_enabled' - ${WITHOUT_DELETION} AS row FROM organization t ORDER BY t.id`,
  site: 'SELECT to_jsonb(t) AS row FROM site t ORDER BY t.id',
  membership: 'SELECT to_jsonb(t) AS row FROM membership t ORDER BY t.id',
} as const;

async function untouched(): Promise<Record<string, unknown[]>> {
  const found: Record<string, unknown[]> = {};
  for (const [table, sql] of Object.entries(UNTOUCHED)) found[table] = await asAdministrator(sql);
  return found;
}

beforeAll(async () => {
  const names = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql')).sort();
  expect(names).toContain(TARGET);
  expect(names.filter((n) => n < TARGET)).toHaveLength(26);
  level = await atLevel('0026', { seed: true });
  before = await untouched();
  migrator = await level.migrator();
  upgrade = await level.upgrade();
  pool = appPool(
    'tries the wayfinding tables and the lookup of 0027 as the runtime role',
    2,
    level.appUrl,
  );
});

afterAll(async () => {
  await pool?.end();
  await migrator?.end();
  await level?.drop();
});

function clients(): { level: LevelDatabase; migrator: pg.Client; pool: Pool } {
  if (level === undefined || migrator === undefined || pool === undefined)
    throw new Error('beforeAll did not finish');
  return { level, migrator, pool };
}

async function asAdministrator<R = unknown>(sql: string, values: unknown[] = []): Promise<R[]> {
  if (level === undefined) throw new Error('no level database');
  const admin = await level.administrator();
  try {
    return (await admin.query<Record<string, unknown>>(sql, values)).rows as R[];
  } finally {
    await admin.end();
  }
}

/** One statement as the runtime role inside an organisation, in a transaction of its own. */
function asApp<R extends pg.QueryResultRow = pg.QueryResultRow>(
  org: Org,
  sql: string,
  values: unknown[] = [],
): Promise<{ rows: R[]; rowCount: number | null }> {
  return withOrg(clients().pool, org.orgId, (tx) => tx.query<R>(sql, values));
}

/**
 * One statement as the tables' owner inside an organisation, in a transaction of its own: what
 * the runtime role holds no grant for (the switch, a closure, a row with a chosen time), and
 * what a rule refuses to everyone.
 */
async function asOwnerIn<R extends pg.QueryResultRow = pg.QueryResultRow>(
  org: Org,
  sql: string,
  values: unknown[] = [],
): Promise<pg.QueryResult<R>> {
  const { migrator: client } = clients();
  await client.query('BEGIN');
  try {
    await client.query("SELECT set_config('app.org_id', $1, true)", [org.orgId]);
    const result = await client.query<R>(sql, values);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

const refused = (constraint: string, code: string = PG.check) => ({ code, constraint });
const guarded = (constraint: string) => refused(constraint, PG.restrict);
const key = (constraint: string) => refused(constraint, PG.foreignKey);

/** `row[name]` when the row names it, also as null; `otherwise` when it does not. */
function given<T extends object, K extends keyof T>(row: T, name: K, otherwise: T[K]): T[K] {
  return name in row ? row[name] : otherwise;
}

const text = (value: unknown): Buffer => Buffer.from(JSON.stringify(value), 'utf8');
const sha256 = (value: string | Uint8Array): Buffer => createHash('sha256').update(value).digest();

/** A document with a hidden place, and the public document derived from it. */
const DOCUMENT = text({
  format: 2,
  places: [{ ref: 'gate-3' }, { ref: 'plant-room', audience: 'hidden' }],
});
const PUBLIC_DOCUMENT = text({ format: 2, places: [{ ref: 'gate-3' }] });

/** A JSON object of exactly `bytes` bytes: `{"a":"xxx…"}`. */
function objectOf(bytes: number): Buffer {
  return Buffer.from(`{"a":"${'x'.repeat(bytes - 8)}"}`, 'utf8');
}

/** A link token as the API makes one: 32 random bytes as base64url, 43 characters. */
const newToken = (): string => randomBytes(32).toString('base64url');

interface MapRow {
  orgId?: string | null;
  name?: string | null;
  publicTitle?: string | null;
  siteId?: string | null;
}

/** A map as the create route will write it: the database gives the id and the times. */
function insertMap(org: Org, m: MapRow = {}) {
  return asApp<{ id: string }>(
    org,
    `INSERT INTO wayfinding_map (org_id, name, public_title, site_id)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [
      given(m, 'orgId', org.orgId),
      given(m, 'name', 'Test campus'),
      given(m, 'publicTitle', 'Test Campus'),
      given(m, 'siteId', null),
    ],
  );
}

async function newMap(org: Org, m: MapRow = {}): Promise<string> {
  const id = (await insertMap(org, m)).rows[0]?.id;
  if (id === undefined) throw new Error('the map was not inserted');
  return id;
}

interface VersionRow {
  orgId?: string | null;
  document?: Buffer | null;
  checkerVersion?: number | null;
  warningCodes?: unknown;
  importedBy?: string | null;
}

/** A version as the import will write it: the database gives the id, the time and the hash. */
function insertVersion(org: Org, mapId: string, v: VersionRow = {}) {
  return asApp<{ id: string }>(
    org,
    `INSERT INTO wayfinding_map_version
       (org_id, map_id, document, checker_version, warning_codes, imported_by)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [
      given(v, 'orgId', org.orgId),
      mapId,
      given(v, 'document', DOCUMENT),
      given(v, 'checkerVersion', 1),
      given(v, 'warningCodes', []),
      given(v, 'importedBy', org.owner),
    ],
  );
}

async function newVersion(org: Org, mapId: string, v: VersionRow = {}): Promise<string> {
  const id = (await insertVersion(org, mapId, v)).rows[0]?.id;
  if (id === undefined) throw new Error('the version was not inserted');
  return id;
}

interface Publication {
  publicDocument?: Buffer | null;
  publishedBy?: string | null;
  /** SQL for published_at. */
  at?: string;
  confirmation?: string | null;
}

/** The publish as the route will write it: the four columns together, on a version not yet published. */
function publish(org: Org, versionId: string, p: Publication = {}) {
  return asApp(
    org,
    `UPDATE wayfinding_map_version
     SET public_document = $2, published_by = $3, published_at = ${p.at ?? 'now()'},
         publish_confirmation = $4
     WHERE id = $1 AND published_at IS NULL`,
    [
      versionId,
      given(p, 'publicDocument', PUBLIC_DOCUMENT),
      given(p, 'publishedBy', org.owner),
      given(p, 'confirmation', 'public_and_safe_1'),
    ],
  );
}

/** Names the version the public sees, or none. */
const show = (org: Org, mapId: string, versionId: string | null) =>
  asApp(org, 'UPDATE wayfinding_map SET published_version_id = $2 WHERE id = $1', [
    mapId,
    versionId,
  ]);

/** A map with one version, published and shown. */
async function publishedMap(org: Org): Promise<{ mapId: string; versionId: string }> {
  const mapId = await newMap(org);
  const versionId = await newVersion(org, mapId);
  expect((await publish(org, versionId)).rowCount).toBe(1);
  expect((await show(org, mapId, versionId)).rowCount).toBe(1);
  return { mapId, versionId };
}

interface LinkRow {
  orgId?: string | null;
  label?: string | null;
  startRef?: string | null;
  token?: string | null;
  createdBy?: string | null;
}

/** A link as the route will write it: the database gives the id, the time and the token's hash. */
function insertLink(org: Org, mapId: string, l: LinkRow = {}) {
  return asApp<{ id: string; token_sha256: Buffer }>(
    org,
    `INSERT INTO wayfinding_link (org_id, map_id, label, start_ref, token, created_by)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, token_sha256`,
    [
      given(l, 'orgId', org.orgId),
      mapId,
      given(l, 'label', 'Gate 3 screen'),
      given(l, 'startRef', null),
      given(l, 'token', newToken()),
      given(l, 'createdBy', org.owner),
    ],
  );
}

async function newLink(org: Org, mapId: string, l: LinkRow = {}): Promise<string> {
  const id = (await insertLink(org, mapId, l)).rows[0]?.id;
  if (id === undefined) throw new Error('the link was not inserted');
  return id;
}

const revoke = (org: Org, linkId: string, by: string | null = org.owner) =>
  asApp(
    org,
    'UPDATE wayfinding_link SET revoked_at = now(), revoked_by = $2 WHERE id = $1 AND revoked_at IS NULL',
    [linkId, by],
  );

interface ClosureRow {
  orgId?: string | null;
  pathRefs?: unknown;
  connectorRefs?: unknown;
  reason?: string | null;
  /** SQL for starts_at and ends_at. */
  starts?: string;
  ends?: string;
  createdBy?: string | null;
}

/** A closure as phase 5 will write one. The runtime role cannot yet: the owner writes it. */
function insertClosure(org: Org, mapId: string, c: ClosureRow = {}) {
  return asOwnerIn<{ id: string }>(
    org,
    `INSERT INTO wayfinding_closure
       (org_id, map_id, path_refs, connector_refs, reason, starts_at, ends_at, created_by)
     VALUES ($1, $2, $3, $4, $5, ${c.starts ?? 'now()'}, ${c.ends ?? "now() + interval '1 day'"}, $6)
     RETURNING id`,
    [
      given(c, 'orgId', org.orgId),
      mapId,
      given(c, 'pathRefs', ['p-1']),
      given(c, 'connectorRefs', []),
      given(c, 'reason', 'works'),
      given(c, 'createdBy', org.owner),
    ],
  );
}

async function newClosure(org: Org, mapId: string, c: ClosureRow = {}): Promise<string> {
  const id = (await insertClosure(org, mapId, c)).rows[0]?.id;
  if (id === undefined) throw new Error('the closure was not inserted');
  return id;
}

/** The count as the job will write it: added to the day's row, or the day's first. */
const count = (org: Org, linkId: string, day: string, opens: number, orgId: string = org.orgId) =>
  asApp(
    org,
    `INSERT INTO wayfinding_link_day (link_id, day, org_id, opens) VALUES ($1, $2, $3, $4)
     ON CONFLICT (org_id, link_id, day)
     DO UPDATE SET opens = wayfinding_link_day.opens + EXCLUDED.opens`,
    [linkId, day, orgId, opens],
  );

/** What a grantee holds on a table, as grants.json writes it: "SELECT", "UPDATE (column)". */
async function held(table: Table, grantee: string): Promise<string[]> {
  const { rows } = await clients().migrator.query<{ held: string }>(
    `SELECT p.held FROM (
       SELECT x.privilege_type::text AS held, x.grantee
       FROM pg_class c, aclexplode(c.relacl) x
       WHERE c.oid = ('public.' || $1)::regclass
       UNION ALL
       SELECT x.privilege_type || ' (' || t.attname || ')', x.grantee
       FROM pg_attribute t, aclexplode(t.attacl) x
       WHERE t.attrelid = ('public.' || $1)::regclass AND NOT t.attisdropped
     ) p
     WHERE p.grantee = CASE WHEN $2 = 'PUBLIC' THEN 0
                            ELSE (SELECT oid FROM pg_roles WHERE rolname = $2) END`,
    [table, grantee],
  );
  return rows.map((r) => r.held).sort();
}

const columns = (privilege: string, names: readonly string[]) =>
  names.map((name) => `${privilege} (${name})`);

/** A statement as the runtime role in organisation A, which the role's grants refuse. */
const denied = async (statement: string, values: unknown[] = []) =>
  expect(await pgCode(asApp(a, statement, values)), statement).toBe(PG.insufficientPrivilege);

/**
 * 428C9, generated_always: a statement that gives a generated column a value is refused to every
 * role when it is rewritten, before any privilege is asked. So the hashes, the sizes and the two
 * `published` columns are the database's own to write.
 */
const GENERATED_ALWAYS = '428C9';
const notWritable = async (statement: string, values: unknown[] = []) => {
  expect(await pgCode(asApp(a, statement, values)), statement).toBe(GENERATED_ALWAYS);
  expect(await pgCode(asOwnerIn(a, statement, values)), statement).toBe(GENERATED_ALWAYS);
};

describe('migration 0027 on a database that already holds organisations, sites and members', () => {
  it('is applied on top of 0026, once', async () => {
    const later = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql') && n > TARGET);
    expect(upgrade.alreadyApplied).toHaveLength(26);
    expect(upgrade.applied).toEqual([TARGET, ...later.sort()]);
    expect((await clients().level.upgrade()).applied).toEqual([]);
  });

  it('changes no organisation, site or member', async () => {
    expect(before['organization']?.length).toBeGreaterThan(0);
    expect(before['site']?.length).toBeGreaterThan(0);
    expect(before['membership']?.length).toBeGreaterThan(0);
    expect(await untouched()).toEqual(before);
  });

  it('switches wayfinding on for no organisation (W16)', async () => {
    expect(
      await asAdministrator(
        'SELECT wayfinding_enabled AS on, count(*)::int AS organisations FROM organization GROUP BY 1',
      ),
    ).toEqual([{ on: false, organisations: before['organization']?.length }]);
    expect(
      await asAdministrator(
        `SELECT is_nullable, column_default FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'organization'
           AND column_name = 'wayfinding_enabled'`,
      ),
    ).toEqual([{ is_nullable: 'NO', column_default: 'false' }]);
  });

  it('starts with no map, version, link, closure or count', async () => {
    // Read before any test below writes: vitest runs the tests of a file in order.
    for (const table of TABLES) {
      expect(await asAdministrator(`SELECT 1 FROM ${table}`), table).toEqual([]);
    }
  });
});

describe('grants', () => {
  it('give tinnox_app what the header lists, column by column, and no DELETE anywhere', async () => {
    expect(await held('wayfinding_map', 'tinnox_app')).toEqual(
      [
        'SELECT',
        ...columns('INSERT', ['org_id', 'name', 'public_title', 'site_id']),
        ...columns('UPDATE', [
          'name',
          'public_title',
          'site_id',
          'published_version_id',
          'deleted_at',
        ]),
      ].sort(),
    );
    expect(await held('wayfinding_map_version', 'tinnox_app')).toEqual(
      [
        'SELECT',
        ...columns('INSERT', [
          'org_id',
          'map_id',
          'document',
          'checker_version',
          'warning_codes',
          'imported_by',
        ]),
        ...columns('UPDATE', [
          'public_document',
          'published_by',
          'published_at',
          'publish_confirmation',
        ]),
      ].sort(),
    );
    expect(await held('wayfinding_link', 'tinnox_app')).toEqual(
      [
        'SELECT',
        ...columns('INSERT', ['org_id', 'map_id', 'label', 'start_ref', 'token', 'created_by']),
        ...columns('UPDATE', ['revoked_at', 'revoked_by']),
      ].sort(),
    );
    // SELECT is 0027's; the two writes came with the closure routes (0034).
    expect(await held('wayfinding_closure', 'tinnox_app')).toEqual(
      [
        'SELECT',
        ...columns('INSERT', [
          'org_id',
          'map_id',
          'path_refs',
          'connector_refs',
          'reason',
          'starts_at',
          'ends_at',
          'created_by',
        ]),
        ...columns('UPDATE', ['cleared_at', 'cleared_by']),
      ].sort(),
    );
    expect(await held('wayfinding_link_day', 'tinnox_app')).toEqual(
      [
        'SELECT',
        ...columns('INSERT', ['link_id', 'day', 'org_id', 'opens']),
        ...columns('UPDATE', ['opens']),
      ].sort(),
    );
  });

  it('give tinnox_definer five columns of a link and four of a map, and nothing else', async () => {
    expect(await held('wayfinding_link', 'tinnox_definer')).toEqual(
      columns('SELECT', ['id', 'org_id', 'map_id', 'token_sha256', 'revoked_at']).sort(),
    );
    expect(await held('wayfinding_map', 'tinnox_definer')).toEqual(
      columns('SELECT', ['id', 'org_id', 'published_version_id', 'deleted_at']).sort(),
    );
    for (const table of [
      'wayfinding_map_version',
      'wayfinding_closure',
      'wayfinding_link_day',
    ] as const) {
      expect(await held(table, 'tinnox_definer'), table).toEqual([]);
    }
  });

  it('give PUBLIC nothing, and nobody but the owner and those two roles anything', async () => {
    for (const table of TABLES) {
      expect(await held(table, 'PUBLIC'), table).toEqual([]);
      const { rows } = await clients().migrator.query<{ grantees: string[] }>(
        `SELECT ARRAY(
           SELECT DISTINCT pg_get_userbyid(x.grantee)::text FROM (
             SELECT (aclexplode(coalesce(c.relacl, acldefault('r', c.relowner)))).grantee
             UNION ALL
             SELECT (aclexplode(t.attacl)).grantee FROM pg_attribute t
             WHERE t.attrelid = c.oid AND NOT t.attisdropped
           ) x ORDER BY 1) AS grantees
         FROM pg_class c WHERE c.oid = ('public.' || $1)::regclass`,
        [table],
      );
      const definer = table === 'wayfinding_link' || table === 'wayfinding_map';
      expect(rows[0]?.grantees, table).toEqual(
        definer
          ? ['tinnox_app', 'tinnox_definer', 'tinnox_migrator']
          : ['tinnox_app', 'tinnox_migrator'],
      );
    }
  });

  it('never let tinnox_definer read a token, a label, a name, a title or a document (plan 7.3)', async () => {
    const { migrator: client } = clients();
    const { mapId } = await publishedMap(a);
    await newLink(a, mapId);
    // What the lookup reads, it may read.
    expect(
      await pgCode(
        asDefiner(
          client,
          'SELECT id, org_id, map_id, token_sha256, revoked_at FROM wayfinding_link',
        ),
      ),
    ).toBe('no error');
    expect(
      await pgCode(
        asDefiner(
          client,
          'SELECT id, org_id, published_version_id, deleted_at FROM wayfinding_map',
        ),
      ),
    ).toBe('no error');
    for (const statement of [
      'SELECT token FROM wayfinding_link',
      'SELECT id FROM wayfinding_link WHERE token IS NOT NULL',
      'SELECT id FROM wayfinding_link ORDER BY token',
      'SELECT label FROM wayfinding_link',
      'SELECT start_ref FROM wayfinding_link',
      'SELECT created_by FROM wayfinding_link',
      'SELECT revoked_by FROM wayfinding_link',
      'SELECT * FROM wayfinding_link',
      'SELECT l FROM wayfinding_link l',
      'SELECT to_jsonb(l) FROM wayfinding_link l',
      'SELECT name FROM wayfinding_map',
      'SELECT public_title FROM wayfinding_map',
      'SELECT site_id FROM wayfinding_map',
      'SELECT * FROM wayfinding_map',
      'SELECT 1 FROM wayfinding_map_version',
      'SELECT document FROM wayfinding_map_version',
      'SELECT public_document FROM wayfinding_map_version',
      'SELECT 1 FROM wayfinding_closure',
      'SELECT 1 FROM wayfinding_link_day',
      'UPDATE wayfinding_link SET revoked_at = NULL',
      'UPDATE wayfinding_map SET deleted_at = NULL',
      'DELETE FROM wayfinding_link',
      'DELETE FROM wayfinding_map',
    ]) {
      expect(await pgCode(asDefiner(client, statement)), statement).toBe(PG.insufficientPrivilege);
    }
  });

  it('create sec.wayfinding_link_by_token_hash as a read-only definer function that tinnox_app alone may call', async () => {
    const { rows } = await clients().migrator.query<Record<string, unknown>>(
      `SELECT p.oid::regprocedure::text AS name, pg_get_function_result(p.oid) AS returns,
              l.lanname::text AS language, p.provolatile::text AS volatility,
              p.prosecdef AS definer, pg_get_userbyid(p.proowner)::text AS owner,
              p.proconfig AS settings,
              ARRAY(SELECT CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(x.grantee)::text END
                           || CASE WHEN x.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END
                    FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
                    WHERE x.grantee <> p.proowner ORDER BY 1) AS executors,
              has_function_privilege('public', p.oid, 'EXECUTE') AS everyone,
              has_function_privilege('tinnox_migrator', p.oid, 'EXECUTE') AS migrator
       FROM pg_proc p
       JOIN pg_namespace n ON n.oid = p.pronamespace
       JOIN pg_language l ON l.oid = p.prolang
       WHERE n.nspname = 'sec' AND p.proname = 'wayfinding_link_by_token_hash'`,
    );
    expect(rows).toEqual([
      {
        name: 'sec.wayfinding_link_by_token_hash(bytea)',
        returns: 'TABLE(org_id uuid, link_id uuid, map_id uuid)',
        language: 'sql',
        // s is STABLE: it runs in a read-only transaction and cannot write.
        volatility: 's',
        definer: true,
        owner: 'tinnox_definer',
        settings: ['search_path=pg_catalog, pg_temp'],
        executors: ['tinnox_app'],
        everyone: false,
        migrator: false,
      },
    ]);
  });

  it('give nobody the four guard functions to call', async () => {
    const { rows } = await clients().migrator.query<Record<string, unknown>>(
      `SELECT p.proname::text AS name, p.prosecdef AS definer, p.proconfig AS settings,
              has_function_privilege('public', p.oid, 'EXECUTE') AS everyone,
              has_function_privilege('tinnox_app', p.oid, 'EXECUTE') AS app,
              has_function_privilege('tinnox_definer', p.oid, 'EXECUTE') AS sec
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname LIKE 'wayfinding%' ORDER BY 1`,
    );
    expect(rows).toEqual(
      [
        'wayfinding_closure_guard',
        'wayfinding_link_guard',
        'wayfinding_map_guard',
        'wayfinding_map_version_guard',
      ].map((name) => ({
        name,
        definer: false,
        settings: ['search_path=pg_catalog, pg_temp'],
        everyone: false,
        app: false,
        sec: false,
      })),
    );
  });
});

describe('what the runtime role can do with a map', () => {
  it('creates one with the id, the times and no published version given by the database', async () => {
    const id = await newMap(a, {
      name: 'North campus',
      publicTitle: 'North Campus',
      siteId: a.site,
    });
    expect(
      await asApp(
        a,
        `SELECT org_id, name, public_title, site_id, published_version_id,
                published_version_published, deleted_at,
                created_at BETWEEN now() - interval '1 minute' AND now() AS stamped,
                updated_at = created_at AS unchanged
         FROM wayfinding_map WHERE id = $1`,
        [id],
      ).then((r) => r.rows),
    ).toEqual([
      {
        org_id: a.orgId,
        name: 'North campus',
        public_title: 'North Campus',
        site_id: a.site,
        published_version_id: null,
        published_version_published: null,
        deleted_at: null,
        stamped: true,
        unchanged: true,
      },
    ]);
  });

  it('cannot choose the id or the times, or create a map already published or deleted', async () => {
    for (const [column, value] of [
      ['id', 'gen_random_uuid()'],
      ['created_at', "now() - interval '1 year'"],
      ['updated_at', 'now()'],
      ['deleted_at', 'now()'],
      ['published_version_id', 'gen_random_uuid()'],
    ] as const) {
      await denied(
        `INSERT INTO wayfinding_map (org_id, name, public_title, ${column})
         VALUES (app_org_id(), 'Chosen', 'Chosen', ${value})`,
      );
    }
    await notWritable(
      `INSERT INTO wayfinding_map (org_id, name, public_title, published_version_published)
       VALUES (app_org_id(), 'Chosen', 'Chosen', true)`,
    );
    await denied('INSERT INTO wayfinding_map DEFAULT VALUES');
  });

  it('renames it, retitles it and moves it to a site, and the database stamps the change', async () => {
    const id = await newMap(a);
    const changed = await asApp<{ later: boolean }>(
      a,
      `UPDATE wayfinding_map SET name = 'South campus', public_title = 'South Campus', site_id = $2
       WHERE id = $1 AND deleted_at IS NULL
       RETURNING updated_at >= created_at AS later`,
      [id, a.site],
    );
    expect(changed.rows).toEqual([{ later: true }]);
    expect(
      await asAdministrator(
        'SELECT name, public_title, site_id FROM wayfinding_map WHERE id = $1',
        [id],
      ),
    ).toEqual([{ name: 'South campus', public_title: 'South Campus', site_id: a.site }]);
  });

  it('cannot move it to another organisation, change its id or its times, or write the generated column', async () => {
    const id = await newMap(a);
    for (const change of [
      'org_id = org_id',
      'id = gen_random_uuid()',
      "created_at = now() - interval '1 year'",
      'updated_at = now()',
    ]) {
      await denied(`UPDATE wayfinding_map SET ${change} WHERE id = $1`, [id]);
    }
    await notWritable(
      'UPDATE wayfinding_map SET published_version_published = true WHERE id = $1',
      [id],
    );
  });

  it('hides a deleted map, and a deleted map never changes again', async () => {
    const { mapId, versionId } = await publishedMap(a);
    expect(
      (await asApp(a, 'UPDATE wayfinding_map SET deleted_at = now() WHERE id = $1', [mapId]))
        .rowCount,
    ).toBe(1);
    const guard = guarded('wayfinding_map_guard');
    for (const change of [
      'deleted_at = NULL',
      "deleted_at = now() + interval '1 day'",
      "name = 'Back again'",
      "public_title = 'Back Again'",
      'published_version_id = NULL',
    ]) {
      expect(
        await pgViolation(asApp(a, `UPDATE wayfinding_map SET ${change} WHERE id = $1`, [mapId])),
        change,
      ).toEqual(guard);
    }
    // Not even for the tables' owner.
    expect(
      await pgViolation(
        asOwnerIn(a, 'UPDATE wayfinding_map SET deleted_at = NULL WHERE id = $1', [mapId]),
      ),
    ).toEqual(guard);
    expect(
      await asAdministrator(
        'SELECT deleted_at IS NOT NULL AS deleted, published_version_id FROM wayfinding_map WHERE id = $1',
        [mapId],
      ),
    ).toEqual([{ deleted: true, published_version_id: versionId }]);
  });

  it('keeps what is written for a deleted map, and never shows or answers it', async () => {
    // The guard holds the map's own row. The routes name a map WHERE deleted_at IS NULL, so
    // they add nothing to a deleted one; a write that did would change nothing a visitor sees.
    const { mapId, versionId } = await publishedMap(a);
    await asApp(a, 'UPDATE wayfinding_map SET deleted_at = now() WHERE id = $1', [mapId]);
    const later = await newVersion(a, mapId);
    expect((await publish(a, later)).rowCount).toBe(1);
    const token = newToken();
    await newLink(a, mapId, { token });
    // The map cannot name the new version, or any other.
    expect(await pgViolation(show(a, mapId, later))).toEqual(guarded('wayfinding_map_guard'));
    expect(
      await asAdministrator('SELECT published_version_id FROM wayfinding_map WHERE id = $1', [
        mapId,
      ]),
    ).toEqual([{ published_version_id: versionId }]);
    // And its new link answers no more than its old ones, with wayfinding switched on.
    await asOwnerIn(a, 'UPDATE organization SET wayfinding_enabled = true WHERE id = $1', [
      a.orgId,
    ]);
    try {
      expect(
        await wayfindingLinkByTokenHash(poolAsTx(databaseOn(clients().pool)), sha256(token)),
      ).toBeNull();
    } finally {
      await asOwnerIn(a, 'UPDATE organization SET wayfinding_enabled = false WHERE id = $1', [
        a.orgId,
      ]);
    }
  });

  it('cannot delete a row of any of the five tables, or empty one', async () => {
    for (const table of TABLES) {
      await denied(`DELETE FROM ${table}`);
      await denied(`TRUNCATE ${table}`);
    }
  });
});

describe('a version is written once', () => {
  it('keeps the bytes it was given, and the database works out their hash and size', async () => {
    // Spaces, a line break and a key order that jsonb would not keep.
    const document = Buffer.from('{ "b" : 1,\n  "a" : [ 2.50, "\\u00e9", "é" ] }', 'utf8');
    const mapId = await newMap(a);
    const id = await newVersion(a, mapId, {
      document,
      checkerVersion: 3,
      warningCodes: ['network_in_pieces', 'place_off_path'],
      importedBy: a.editor,
    });
    const { rows } = await asApp<Record<string, unknown>>(
      a,
      `SELECT document, document_sha256, document_bytes, checker_version, warning_codes,
              imported_by, imported_at BETWEEN now() - interval '1 minute' AND now() AS stamped,
              public_document, public_sha256, public_bytes, published_by, published_at,
              publish_confirmation, published
       FROM wayfinding_map_version WHERE id = $1`,
      [id],
    );
    expect(rows).toEqual([
      {
        document,
        document_sha256: sha256(document),
        document_bytes: document.length,
        checker_version: 3,
        warning_codes: ['network_in_pieces', 'place_off_path'],
        imported_by: a.editor,
        stamped: true,
        public_document: null,
        public_sha256: null,
        public_bytes: null,
        published_by: null,
        published_at: null,
        publish_confirmation: null,
        published: false,
      },
    ]);
  });

  it('cannot be given an id, a time, a hash or a size, or be born published', async () => {
    const mapId = await newMap(a);
    for (const [column, value] of [
      ['id', 'gen_random_uuid()'],
      ['imported_at', "now() - interval '1 year'"],
      ['public_document', "'{}'"],
      ['published_by', '$2'],
      ['published_at', 'now()'],
      ['publish_confirmation', "'public_and_safe_1'"],
    ] as const) {
      await denied(
        `INSERT INTO wayfinding_map_version
           (org_id, map_id, document, checker_version, warning_codes, imported_by, ${column})
         VALUES (app_org_id(), $1, '{}', 1, '{}', $2, ${value})`,
        [mapId, a.owner],
      );
    }
    for (const [column, value] of [
      ['document_sha256', "'\\x00'"],
      ['document_bytes', '2'],
      ['public_sha256', "'\\x00'"],
      ['public_bytes', '2'],
      ['published', 'true'],
    ] as const) {
      await notWritable(
        `INSERT INTO wayfinding_map_version
           (org_id, map_id, document, checker_version, warning_codes, imported_by, ${column})
         VALUES (app_org_id(), $1, '{}', 1, '{}', $2, ${value})`,
        [mapId, a.owner],
      );
    }
  });

  it('cannot be changed by the runtime role, but for its publication', async () => {
    const id = await newVersion(a, await newMap(a));
    for (const change of [
      "document = '{}'",
      'checker_version = 2',
      "warning_codes = '{}'",
      'imported_by = imported_by',
      'imported_at = now()',
      'map_id = map_id',
      'org_id = org_id',
      'id = gen_random_uuid()',
    ]) {
      await denied(`UPDATE wayfinding_map_version SET ${change} WHERE id = $1`, [id]);
    }
    for (const change of [
      "document_sha256 = '\\x00'",
      'document_bytes = 2',
      "public_sha256 = '\\x00'",
      'public_bytes = 2',
      'published = true',
    ]) {
      await notWritable(`UPDATE wayfinding_map_version SET ${change} WHERE id = $1`, [id]);
    }
  });

  it("cannot be changed by the tables' owner either: only its publish columns may be set", async () => {
    const mapId = await newMap(a);
    const otherMap = await newMap(a);
    const id = await newVersion(a, mapId);
    const guard = guarded('wayfinding_map_version_guard');
    for (const [change, values] of [
      ["document = '{}'", []],
      ['checker_version = checker_version + 1', []],
      ["warning_codes = '{low_clearance}'", []],
      ['imported_by = $2', [a.editor]],
      ["imported_at = imported_at - interval '1 day'", []],
      ['map_id = $2', [otherMap]],
      ['id = gen_random_uuid()', []],
    ] as const) {
      expect(
        await pgViolation(
          asOwnerIn(a, `UPDATE wayfinding_map_version SET ${change} WHERE id = $1`, [
            id,
            ...values,
          ]),
        ),
        change,
      ).toEqual(guard);
    }
    expect(
      await asAdministrator(
        'SELECT document, checker_version, map_id FROM wayfinding_map_version WHERE id = $1',
        [id],
      ),
    ).toEqual([{ document: DOCUMENT, checker_version: 1, map_id: mapId }]);
  });
});

describe('a version is published once', () => {
  it('sets its four publish columns together, and the database works out the public hash and size', async () => {
    const id = await newVersion(a, await newMap(a), { importedBy: a.editor });
    expect((await publish(a, id)).rowCount).toBe(1);
    const { rows } = await asApp<Record<string, unknown>>(
      a,
      `SELECT public_document, public_sha256, public_bytes, published_by, publish_confirmation,
              published, published_at BETWEEN imported_at AND now() AS stamped,
              document, document_sha256, imported_by
       FROM wayfinding_map_version WHERE id = $1`,
      [id],
    );
    expect(rows).toEqual([
      {
        public_document: PUBLIC_DOCUMENT,
        public_sha256: sha256(PUBLIC_DOCUMENT),
        public_bytes: PUBLIC_DOCUMENT.length,
        published_by: a.owner,
        publish_confirmation: 'public_and_safe_1',
        published: true,
        stamped: true,
        // The publication changed nothing of what was imported.
        document: DOCUMENT,
        document_sha256: sha256(DOCUMENT),
        imported_by: a.editor,
      },
    ]);
  });

  it('never changes again: not its public document, its member, its time or its sentence', async () => {
    const id = await newVersion(a, await newMap(a));
    expect((await publish(a, id)).rowCount).toBe(1);
    // The route's own statement finds no row to publish a second time.
    expect((await publish(a, id)).rowCount).toBe(0);
    const guard = guarded('wayfinding_map_version_guard');
    for (const [change, values] of [
      ['public_document = $2', [text({ format: 2, places: [] })]],
      ['published_by = $2', [a.editor]],
      ['published_at = now()', []],
      ['publish_confirmation = publish_confirmation', []],
      [
        'public_document = NULL, published_by = NULL, published_at = NULL, publish_confirmation = NULL',
        [],
      ],
    ] as const) {
      expect(
        await pgViolation(
          asApp(a, `UPDATE wayfinding_map_version SET ${change} WHERE id = $1`, [id, ...values]),
        ),
        change,
      ).toEqual(guard);
    }
    expect(
      await pgViolation(
        asOwnerIn(a, 'UPDATE wayfinding_map_version SET published_at = now() WHERE id = $1', [id]),
      ),
    ).toEqual(guard);
    expect(
      await asAdministrator(
        'SELECT public_document, published_by FROM wayfinding_map_version WHERE id = $1',
        [id],
      ),
    ).toEqual([{ public_document: PUBLIC_DOCUMENT, published_by: a.owner }]);
  });

  it('is refused by halves: any of the four columns without the others', async () => {
    const id = await newVersion(a, await newMap(a));
    const together = refused('wayfinding_map_version_publish_together');
    for (const [change, values] of [
      ['public_document = $2', [PUBLIC_DOCUMENT]],
      ['published_by = $2', [a.owner]],
      ['published_at = now()', []],
      ["publish_confirmation = 'public_and_safe_1'", []],
      ['public_document = $2, published_at = now()', [PUBLIC_DOCUMENT]],
      [
        "published_by = $2, published_at = now(), publish_confirmation = 'public_and_safe_1'",
        [a.owner],
      ],
      [
        "public_document = $2, published_at = now(), publish_confirmation = 'public_and_safe_1'",
        [PUBLIC_DOCUMENT],
      ],
    ] as const) {
      expect(
        await pgViolation(
          asApp(a, `UPDATE wayfinding_map_version SET ${change} WHERE id = $1`, [id, ...values]),
        ),
        change,
      ).toEqual(together);
    }
    expect(
      await asAdministrator('SELECT published FROM wayfinding_map_version WHERE id = $1', [id]),
    ).toEqual([{ published: false }]);
  });

  it('takes the sentence of the first release, and no other', async () => {
    const mapId = await newMap(a);
    for (const confirmation of PUBLISH_CONFIRMATIONS) {
      const id = await newVersion(a, mapId);
      expect(await pgViolation(publish(a, id, { confirmation })), confirmation).toBeNull();
    }
    const id = await newVersion(a, mapId);
    for (const confirmation of [
      'public_and_safe_2',
      'Public_and_safe_1',
      'public_and_safe_1 ',
      'yes',
      '',
    ]) {
      expect(
        await pgViolation(publish(a, id, { confirmation })),
        JSON.stringify(confirmation),
      ).toEqual(refused('wayfinding_map_version_publish_confirmation_known'));
    }
  });

  it('is published at or after its import, never before', async () => {
    const mapId = await newMap(a);
    const early = await newVersion(a, mapId);
    expect(
      await pgViolation(publish(a, early, { at: "imported_at - interval '1 microsecond'" })),
    ).toEqual(refused('wayfinding_map_version_published_after_import'));
    expect(await pgViolation(publish(a, early, { at: 'imported_at' }))).toBeNull();
  });

  it('names a member of the organisation as its publisher', async () => {
    const id = await newVersion(a, await newMap(a));
    expect(await pgViolation(publish(a, id, { publishedBy: randomUUID() }))).toEqual(
      key('wayfinding_map_version_published_by_fk'),
    );
    expect(await pgViolation(publish(a, id, { publishedBy: b.owner }))).toEqual(
      key('wayfinding_map_version_published_by_fk'),
    );
  });
});

describe('the version the public sees', () => {
  it('is a published version: a map cannot show a draft', async () => {
    const mapId = await newMap(a);
    const draft = await newVersion(a, mapId);
    const fk = key('wayfinding_map_published_version_fk');
    expect(await pgViolation(show(a, mapId, draft))).toEqual(fk);
    expect(await pgViolation(show(a, mapId, randomUUID()))).toEqual(fk);
    // Once it is published the same statement passes, and the map says so.
    expect((await publish(a, draft)).rowCount).toBe(1);
    expect(await pgViolation(show(a, mapId, draft))).toBeNull();
    expect(
      await asAdministrator(
        'SELECT published_version_id, published_version_published FROM wayfinding_map WHERE id = $1',
        [mapId],
      ),
    ).toEqual([{ published_version_id: draft, published_version_published: true }]);
  });

  it('is a version of that map: a map cannot show the published version of another', async () => {
    const other = await publishedMap(a);
    const mapId = await newMap(a);
    expect(await pgViolation(show(a, mapId, other.versionId))).toEqual(
      key('wayfinding_map_published_version_fk'),
    );
    // Nor that of another organisation's map.
    const theirs = await publishedMap(b);
    expect(await pgViolation(show(a, mapId, theirs.versionId))).toEqual(
      key('wayfinding_map_published_version_fk'),
    );
  });

  it('is replaced by a later published version, and withdrawn by naming none', async () => {
    const { mapId, versionId: first } = await publishedMap(a);
    const second = await newVersion(a, mapId);
    expect((await publish(a, second)).rowCount).toBe(1);
    expect(await pgViolation(show(a, mapId, second))).toBeNull();
    // The stale publish: a member who saw the first version shown finds no row to change.
    expect(
      (
        await asApp(
          a,
          `UPDATE wayfinding_map SET published_version_id = $2
           WHERE id = $1 AND published_version_id IS NOT DISTINCT FROM $3`,
          [mapId, first, first],
        )
      ).rowCount,
    ).toBe(0);
    // Back to the first: an older published version may be shown again.
    expect(await pgViolation(show(a, mapId, first))).toBeNull();
    expect(await pgViolation(show(a, mapId, null))).toBeNull();
    expect(
      await asAdministrator(
        'SELECT published_version_id, published_version_published FROM wayfinding_map WHERE id = $1',
        [mapId],
      ),
    ).toEqual([{ published_version_id: null, published_version_published: null }]);
  });

  it("cannot be removed from under the map, even by the tables' owner", async () => {
    const { versionId } = await publishedMap(a);
    expect(
      await pgViolation(
        asOwnerIn(a, 'DELETE FROM wayfinding_map_version WHERE id = $1', [versionId]),
      ),
    ).toEqual(key('wayfinding_map_published_version_fk'));
  });
});

describe('the rules of a map', () => {
  const violation = (m: MapRow) => pgViolation(insertMap(a, m));

  it("holds the name and the title to the contract's lengths, trimmed", async () => {
    expect(await violation({ name: 'x' })).toBeNull();
    expect(await violation({ name: 'x'.repeat(MAP_NAME_MAX_LENGTH) })).toBeNull();
    expect(await violation({ name: '' })).toEqual(refused('wayfinding_map_name_length'));
    expect(await violation({ name: 'x'.repeat(MAP_NAME_MAX_LENGTH + 1) })).toEqual(
      refused('wayfinding_map_name_length'),
    );
    for (const name of [' x', 'x ', ' ']) {
      expect(await violation({ name }), JSON.stringify(name)).toEqual(
        refused('wayfinding_map_name_trimmed'),
      );
    }
    expect((await violation({ name: null }))?.code).toBe(PG.notNull);

    expect(await violation({ publicTitle: 'x' })).toBeNull();
    expect(await violation({ publicTitle: 'x'.repeat(PUBLIC_TITLE_MAX_LENGTH) })).toBeNull();
    expect(await violation({ publicTitle: '' })).toEqual(
      refused('wayfinding_map_public_title_length'),
    );
    expect(await violation({ publicTitle: 'x'.repeat(PUBLIC_TITLE_MAX_LENGTH + 1) })).toEqual(
      refused('wayfinding_map_public_title_length'),
    );
    for (const publicTitle of [' x', 'x ', ' ']) {
      expect(await violation({ publicTitle }), JSON.stringify(publicTitle)).toEqual(
        refused('wayfinding_map_public_title_trimmed'),
      );
    }
    expect((await violation({ publicTitle: null }))?.code).toBe(PG.notNull);
  });

  it('keeps the title visitors see on one line', async () => {
    for (const publicTitle of ['North\nCampus', 'North\rCampus', 'North Campus\n', '\nNorth']) {
      expect(await violation({ publicTitle }), JSON.stringify(publicTitle)).toEqual(
        refused('wayfinding_map_public_title_one_line'),
      );
    }
  });

  it('is never stricter than the contract on text it counts in UTF-16 code units', async () => {
    // Each is one character and two code units: the contract takes half as many.
    expect(await violation({ name: '😀'.repeat(MAP_NAME_MAX_LENGTH) })).toBeNull();
    expect(await violation({ publicTitle: '😀'.repeat(PUBLIC_TITLE_MAX_LENGTH) })).toBeNull();
  });

  it('is of a site of the organisation, or of none', async () => {
    expect(await violation({ siteId: null })).toBeNull();
    expect(await violation({ siteId: a.site })).toBeNull();
    expect(await violation({ siteId: randomUUID() })).toEqual(key('wayfinding_map_site_fk'));
    expect(await violation({ siteId: b.site })).toEqual(key('wayfinding_map_site_fk'));
  });

  it('may share its name and its title with another map', async () => {
    expect(await violation({ name: 'Twin', publicTitle: 'Twin' })).toBeNull();
    expect(await violation({ name: 'Twin', publicTitle: 'Twin' })).toBeNull();
  });
});

describe('the rules of a document', () => {
  let mapId: string;
  beforeAll(async () => {
    mapId = await newMap(a);
  });
  const violation = (v: VersionRow) => pgViolation(insertVersion(a, mapId, v));
  const json = refused('wayfinding_map_version_document_json');

  it(`is at most ${String(MAX_DOCUMENT_BYTES)} bytes`, async () => {
    expect(await violation({ document: Buffer.from('{}') })).toBeNull();
    const largest = objectOf(MAX_DOCUMENT_BYTES);
    expect(largest.length).toBe(MAX_DOCUMENT_BYTES);
    const id = await newVersion(a, mapId, { document: largest });
    expect(
      await asAdministrator(
        'SELECT document_bytes, document_sha256 FROM wayfinding_map_version WHERE id = $1',
        [id],
      ),
    ).toEqual([{ document_bytes: MAX_DOCUMENT_BYTES, document_sha256: sha256(largest) }]);
    expect(await violation({ document: objectOf(MAX_DOCUMENT_BYTES + 1) })).toEqual(
      refused('wayfinding_map_version_document_size'),
    );
    expect((await violation({ document: null }))?.code).toBe(PG.notNull);
  });

  it('is one JSON object: not an array, a scalar, two values or broken text', async () => {
    for (const document of [
      '[]',
      '[{"a":1}]',
      '"{}"',
      '12',
      'null',
      'true',
      '{}{}',
      '{} x',
      '{"a":1,}',
      "{'a':1}",
      '{"a":01}',
      '{"a":1',
      '{a:1}',
    ]) {
      expect(await violation({ document: Buffer.from(document) }), document).toEqual(json);
    }
    // White space around the object is JSON, and is kept.
    expect(await violation({ document: Buffer.from(' {"a":1}\n') })).toBeNull();
  });

  it('has no key twice in any object, at any depth (threat T28)', async () => {
    for (const document of [
      '{"a":1,"a":2}',
      '{"a":{"b":1,"b":2}}',
      '{"a":[{"b":1,"b":2}]}',
      '{"a":1,"b":{"c":[1,{"d":1,"e":2,"d":3}]}}',
      // The same key written with an escape is the same key.
      '{"a":1,"\\u0061":2}',
    ]) {
      expect(await violation({ document: Buffer.from(document) }), document).toEqual(json);
    }
    // The same key in two different objects is not a duplicate.
    expect(await violation({ document: Buffer.from('{"a":{"k":1},"b":{"k":2}}') })).toBeNull();
    expect(await violation({ document: Buffer.from('{"a":[{"k":1},{"k":2}]}') })).toBeNull();
  });

  // To tell that no key is there twice PostgreSQL reads every string, so two escapes that are
  // JSON and that it cannot hold as text are refused too, in a key or in a value. The map format
  // refuses both in every label (packages/contracts/src/wayfinding-v2.test.ts), so no checked
  // map holds one: this is where the database would refuse a document the checker let through.
  it('holds no NUL escape and no half of a surrogate pair, in any key or value', async () => {
    for (const document of [
      '{"a":"\\u0000"}',
      '{"\\u0000":1}',
      '{"a":{"b":["x\\u0000y"]}}',
      '{"a":"\\ud800"}',
      '{"a":"Gate\\ud8003"}',
      '{"a":"\\udc00x"}',
      '{"a":"\\ude00\\ud83d"}',
      '{"\\ud800":1}',
    ]) {
      expect(await violation({ document: Buffer.from(document) }), document).toEqual(json);
    }
    // A whole pair, as an escape or as its four bytes, and the other control escapes are text.
    for (const document of [
      '{"a":"\\ud83d\\ude00"}',
      '{"a":"\u{1f600}"}',
      '{"a":"\\u0001\\n\\u2028"}',
      '{"a":"\\\\u0000"}',
    ]) {
      expect(await violation({ document: Buffer.from(document, 'utf8') }), document).toBeNull();
    }
    // The public document is held to the same.
    const id = await newVersion(a, mapId);
    expect(
      await pgViolation(publish(a, id, { publicDocument: Buffer.from('{"a":"\\ud800"}') })),
    ).toEqual(refused('wayfinding_map_version_public_document_json'));
  });

  it('is UTF-8: bytes that are not are refused before any rule is asked', async () => {
    // 0xFF never appears in UTF-8; 0xC3 0x28 is a broken two-byte sequence.
    for (const bytes of [
      [0x7b, 0x22, 0xff, 0x22, 0x3a, 0x31, 0x7d],
      [0x7b, 0x22, 0xc3, 0x28, 0x22, 0x3a, 0x31, 0x7d],
    ]) {
      const refusal = await violation({ document: Buffer.from(bytes) });
      // 22021, character_not_in_repertoire: the text cannot be read, so no CHECK is named.
      expect(refusal).toEqual({ code: '22021', constraint: null });
    }
    // Two bytes for é, three for €, four for 😀.
    expect(await violation({ document: Buffer.from('{"é€😀":"é€😀"}', 'utf8') })).toBeNull();
  });

  it('holds the public document to the same rules, and takes a version with none', async () => {
    const tried = async (publicDocument: Buffer) => {
      const id = await newVersion(a, mapId);
      return pgViolation(publish(a, id, { publicDocument }));
    };
    expect(await tried(Buffer.from('{}'))).toBeNull();
    expect(await tried(objectOf(MAX_DOCUMENT_BYTES))).toBeNull();
    expect(await tried(objectOf(MAX_DOCUMENT_BYTES + 1))).toEqual(
      refused('wayfinding_map_version_public_document_size'),
    );
    for (const document of ['[]', 'null', '{"a":1,"a":2}', '{"a":{"b":1,"b":2}}', '{} {}']) {
      expect(await tried(Buffer.from(document)), document).toEqual(
        refused('wayfinding_map_version_public_document_json'),
      );
    }
    expect(await tried(Buffer.from([0x7b, 0x22, 0xff, 0x22, 0x3a, 0x31, 0x7d]))).toEqual({
      code: '22021',
      constraint: null,
    });
  });

  it('is passed by a checker of version 1 or later', async () => {
    expect(await violation({ checkerVersion: 1 })).toBeNull();
    expect(await violation({ checkerVersion: 2147483647 })).toBeNull();
    for (const checkerVersion of [0, -1]) {
      expect(await violation({ checkerVersion }), String(checkerVersion)).toEqual(
        refused('wayfinding_map_version_checker_version_range'),
      );
    }
    expect((await violation({ checkerVersion: null }))?.code).toBe(PG.notNull);
  });

  it('is imported by a member of the organisation, into a map of the organisation', async () => {
    expect(await violation({ importedBy: randomUUID() })).toEqual(
      key('wayfinding_map_version_imported_by_fk'),
    );
    expect(await violation({ importedBy: b.owner })).toEqual(
      key('wayfinding_map_version_imported_by_fk'),
    );
    expect((await violation({ importedBy: null }))?.code).toBe(PG.notNull);
    expect(await pgViolation(insertVersion(a, randomUUID()))).toEqual(
      key('wayfinding_map_version_map_fk'),
    );
  });

  it("keeps its warnings as the checker's codes: lower-case identifiers, one list, no gaps", async () => {
    const shape = refused('wayfinding_map_version_warning_codes_shape');
    const longest = `a${'9'.repeat(MAX_WARNING_CODE_LENGTH - 1)}`;
    for (const warningCodes of [
      [],
      ['a'],
      ['network_in_pieces', 'place_off_path', 'more_warnings_not_listed'],
      [longest],
      Array.from({ length: MAX_WARNING_CODES }, (_, n) => `code_${String(n)}`),
    ]) {
      expect(
        await violation({ warningCodes }),
        JSON.stringify(warningCodes).slice(0, 60),
      ).toBeNull();
    }
    for (const warningCodes of [
      [''],
      ['Network_in_pieces'],
      ['_a'],
      ['9a'],
      ['a-b'],
      ['a b'],
      ['a\n'],
      ['a', ''],
      ['', 'a'],
      [`${longest}9`],
      // One entry that reads as two codes once joined: counted again after the join.
      ['a,b'],
      ['a', 'b,c'],
      // A gap that the join would skip.
      ['a', null],
      [null],
      // Two dimensions.
      [['a', 'b']],
      [['a'], ['b']],
      Array.from({ length: MAX_WARNING_CODES + 1 }, (_, n) => `code_${String(n)}`),
    ]) {
      expect(await violation({ warningCodes }), JSON.stringify(warningCodes).slice(0, 60)).toEqual(
        shape,
      );
    }
    expect((await violation({ warningCodes: null }))?.code).toBe(PG.notNull);
  });
});

describe('what the runtime role can do with a link', () => {
  let mapId: string;
  beforeAll(async () => {
    mapId = (await publishedMap(a)).mapId;
  });

  it('makes one, and the database works out the hash the public route looks it up by', async () => {
    const token = newToken();
    const made = await insertLink(a, mapId, { token, startRef: 'gate-3', createdBy: a.editor });
    const id = made.rows[0]?.id;
    expect(made.rows[0]?.token_sha256).toEqual(sha256(token));
    expect(
      await asApp(
        a,
        `SELECT org_id, map_id, label, start_ref, token, token_sha256, created_by, revoked_at,
                revoked_by, created_at BETWEEN now() - interval '1 minute' AND now() AS stamped
         FROM wayfinding_link WHERE id = $1`,
        [id],
      ).then((r) => r.rows),
    ).toEqual([
      {
        org_id: a.orgId,
        map_id: mapId,
        label: 'Gate 3 screen',
        start_ref: 'gate-3',
        token,
        // The SHA-256 of the token's characters as the phone sends them.
        token_sha256: createHash('sha256').update(token, 'ascii').digest(),
        created_by: a.editor,
        revoked_at: null,
        revoked_by: null,
        stamped: true,
      },
    ]);
  });

  it('cannot choose the id, the time or the hash, or make a link already revoked', async () => {
    for (const [column, value] of [
      ['id', 'gen_random_uuid()'],
      ['created_at', "now() - interval '1 year'"],
      ['revoked_at', 'now()'],
      ['revoked_by', '$2'],
    ] as const) {
      await denied(
        `INSERT INTO wayfinding_link (org_id, map_id, label, token, created_by, ${column})
         VALUES (app_org_id(), $1, 'Chosen', '${newToken()}', $2, ${value})`,
        [mapId, a.owner],
      );
    }
    await notWritable(
      `INSERT INTO wayfinding_link (org_id, map_id, label, token, created_by, token_sha256)
       VALUES (app_org_id(), $1, 'Chosen', '${newToken()}', $2, '\\x00')`,
      [mapId, a.owner],
    );
  });

  it('revokes it once, as any member, and a revoked link never changes again', async () => {
    const id = await newLink(a, mapId, { createdBy: a.owner });
    // Not its maker: any holder of map.link may revoke.
    expect((await revoke(a, id, a.editor)).rowCount).toBe(1);
    expect((await revoke(a, id, a.owner)).rowCount).toBe(0);
    const guard = guarded('wayfinding_link_guard');
    for (const [change, values] of [
      ['revoked_at = NULL, revoked_by = NULL', []],
      ['revoked_at = now()', []],
      ['revoked_by = $2', [a.owner]],
    ] as const) {
      expect(
        await pgViolation(
          asApp(a, `UPDATE wayfinding_link SET ${change} WHERE id = $1`, [id, ...values]),
        ),
        change,
      ).toEqual(guard);
    }
    expect(
      await asAdministrator(
        'SELECT revoked_by, revoked_at >= created_at AS later FROM wayfinding_link WHERE id = $1',
        [id],
      ),
    ).toEqual([{ revoked_by: a.editor, later: true }]);
  });

  it('cannot change anything else of it: not its token, its map, its label or its start', async () => {
    const id = await newLink(a, mapId);
    for (const change of [
      `token = '${newToken()}'`,
      'map_id = map_id',
      "label = 'Elsewhere'",
      "start_ref = 'gate-4'",
      'created_by = created_by',
      'created_at = now()',
      'org_id = org_id',
      'id = gen_random_uuid()',
    ]) {
      await denied(`UPDATE wayfinding_link SET ${change} WHERE id = $1`, [id]);
    }
    await notWritable("UPDATE wayfinding_link SET token_sha256 = '\\x00' WHERE id = $1", [id]);
  });

  it("keeps its token and its map for life, even from the tables' owner", async () => {
    const other = (await publishedMap(a)).mapId;
    const token = newToken();
    const id = await newLink(a, mapId, { token });
    const guard = guarded('wayfinding_link_guard');
    for (const [change, values] of [
      ['token = $2', [newToken()]],
      ['map_id = $2', [other]],
      ['id = gen_random_uuid()', []],
    ] as const) {
      expect(
        await pgViolation(
          asOwnerIn(a, `UPDATE wayfinding_link SET ${change} WHERE id = $1`, [id, ...values]),
        ),
        change,
      ).toEqual(guard);
    }
    expect(
      await asAdministrator(
        'SELECT token, map_id, token_sha256 FROM wayfinding_link WHERE id = $1',
        [id],
      ),
    ).toEqual([{ token, map_id: mapId, token_sha256: sha256(token) }]);
  });
});

describe('the rules of a link', () => {
  let mapId: string;
  beforeAll(async () => {
    mapId = (await publishedMap(a)).mapId;
  });
  const violation = (l: LinkRow) => pgViolation(insertLink(a, mapId, l));

  it('takes a token of 43 base64url characters, and no other', async () => {
    const shape = refused('wayfinding_link_token_shape');
    const token = newToken();
    // Both of base64url's own characters.
    expect(await violation({ token: `-_${newToken().slice(2)}` })).toBeNull();
    for (const bad of [
      token.slice(1),
      `${token}A`,
      `${token.slice(1)}+`,
      `${token.slice(1)}/`,
      `${token.slice(1)}=`,
      `${token.slice(1)} `,
      `${token.slice(1)}.`,
      `${token.slice(1)}\n`,
      `${token}\n`,
      `${token.slice(1)}é`,
      '',
    ]) {
      expect(await violation({ token: bad }), JSON.stringify(bad)).toEqual(shape);
    }
    expect((await violation({ token: null }))?.code).toBe(PG.notNull);
  });

  it('refuses a token with a backslash, whatever it would have been as bytes', async () => {
    const token = newToken();
    // The hash is worked out from the token's bytea form, where a backslash starts an escape, and
    // before any CHECK is asked. An escape that does not read is refused there; one that reads
    // gives other bytes than the characters, and the shape then refuses the row. Neither stores
    // one, so a stored hash is always that of the token's own characters.
    for (const [bad, refusal] of [
      // A lone backslash at the end: no escape.
      [`${token.slice(1)}\\`, { code: PG.invalidText, constraint: null }],
      // The hex form: 41 digits, which is never a whole number of bytes (22023).
      [`\\x${'41'.repeat(20)}A`, { code: '22023', constraint: null }],
      // An octal escape and a doubled backslash both read as one byte.
      [`${token.slice(4)}\\101`, refused('wayfinding_link_token_shape')],
      [`${token.slice(2)}\\\\`, refused('wayfinding_link_token_shape')],
    ] as const) {
      expect(bad).toHaveLength(43);
      expect(await violation({ token: bad }), bad).toEqual(refusal);
    }
    expect(
      await asAdministrator("SELECT 1 FROM wayfinding_link WHERE strpos(token, '\\') > 0"),
    ).toEqual([]);
  });

  it('gives a token to one link only, across all organisations', async () => {
    const token = newToken();
    expect(await violation({ token })).toBeNull();
    const taken = refused('wayfinding_link_token_key', PG.unique);
    expect(await violation({ token })).toEqual(taken);
    // The other organisation cannot see the row, and the key still refuses its token.
    const theirs = (await publishedMap(b)).mapId;
    expect(await pgViolation(insertLink(b, theirs, { token }))).toEqual(taken);
  });

  it("holds the label to the contract's length, trimmed", async () => {
    expect(await violation({ label: 'x' })).toBeNull();
    expect(await violation({ label: 'x'.repeat(LINK_LABEL_MAX_LENGTH) })).toBeNull();
    expect(await violation({ label: '😀'.repeat(LINK_LABEL_MAX_LENGTH) })).toBeNull();
    expect(await violation({ label: '' })).toEqual(refused('wayfinding_link_label_length'));
    expect(await violation({ label: 'x'.repeat(LINK_LABEL_MAX_LENGTH + 1) })).toEqual(
      refused('wayfinding_link_label_length'),
    );
    for (const label of [' x', 'x ', ' ']) {
      expect(await violation({ label }), JSON.stringify(label)).toEqual(
        refused('wayfinding_link_label_trimmed'),
      );
    }
    expect((await violation({ label: null }))?.code).toBe(PG.notNull);
  });

  it('starts at a place named by a reference, or asks', async () => {
    for (const startRef of [
      null,
      'a',
      'G.12',
      'gate-3',
      'B1_east',
      '0',
      'a'.repeat(MAX_REF_LENGTH),
    ]) {
      expect(await violation({ startRef }), String(startRef)).toBeNull();
    }
    for (const startRef of [
      '',
      '.a',
      '-a',
      '_a',
      'a b',
      'a,b',
      'a/b',
      'a\n',
      'é',
      'a'.repeat(MAX_REF_LENGTH + 1),
    ]) {
      expect(await violation({ startRef }), JSON.stringify(startRef)).toEqual(
        refused('wayfinding_link_start_ref_shape'),
      );
    }
  });

  it('is made by a member of the organisation, for a map of the organisation', async () => {
    expect(await violation({ createdBy: randomUUID() })).toEqual(
      key('wayfinding_link_created_by_fk'),
    );
    expect(await violation({ createdBy: b.owner })).toEqual(key('wayfinding_link_created_by_fk'));
    expect((await violation({ createdBy: null }))?.code).toBe(PG.notNull);
    expect(await pgViolation(insertLink(a, randomUUID()))).toEqual(key('wayfinding_link_map_fk'));
  });

  it('is revoked with its member and its time together, at or after it was made', async () => {
    const pair = refused('wayfinding_link_revoke_pair');
    const id = await newLink(a, mapId);
    const set = (change: string, values: unknown[] = []) =>
      pgViolation(asApp(a, `UPDATE wayfinding_link SET ${change} WHERE id = $1`, [id, ...values]));
    expect(await set('revoked_at = now()')).toEqual(pair);
    expect(await set('revoked_by = $2', [a.owner])).toEqual(pair);
    expect(await set('revoked_at = now(), revoked_by = $2', [randomUUID()])).toEqual(
      key('wayfinding_link_revoked_by_fk'),
    );
    expect(await set('revoked_at = now(), revoked_by = $2', [b.owner])).toEqual(
      key('wayfinding_link_revoked_by_fk'),
    );
    expect(
      await set("revoked_at = created_at - interval '1 microsecond', revoked_by = $2", [a.owner]),
    ).toEqual(refused('wayfinding_link_revoked_after_creation'));
    expect(await set('revoked_at = created_at, revoked_by = $2', [a.owner])).toBeNull();
  });
});

describe('a closure', () => {
  let mapId: string;
  beforeAll(async () => {
    mapId = (await publishedMap(a)).mapId;
  });
  const violation = (c: ClosureRow) => pgViolation(insertClosure(a, mapId, c));
  const ref = (n: number): string => `p-${String(n)}`;

  it('is read by the runtime role, which changes nothing of it but the clearing pair (0034)', async () => {
    const id = await newClosure(a, mapId, { pathRefs: ['p-1', 'p-2'], connectorRefs: ['lift-a'] });
    expect(
      await asApp(
        a,
        `SELECT org_id, map_id, path_refs, connector_refs, reason, created_by, cleared_at,
                cleared_by, starts_at <= now() AND now() < ends_at AS in_force
         FROM wayfinding_closure WHERE id = $1`,
        [id],
      ).then((r) => r.rows),
    ).toEqual([
      {
        org_id: a.orgId,
        map_id: mapId,
        path_refs: ['p-1', 'p-2'],
        connector_refs: ['lift-a'],
        reason: 'works',
        created_by: a.owner,
        cleared_at: null,
        cleared_by: null,
        in_force: true,
      },
    ]);
    for (const change of [
      "ends_at = now() + interval '1 year'",
      "reason = 'event'",
      "path_refs = '{p-9}'",
    ]) {
      await denied(`UPDATE wayfinding_closure SET ${change} WHERE id = $1`, [id]);
    }
  });

  it('names paths and connectors by reference: one list each, no gaps', async () => {
    const paths = refused('wayfinding_closure_path_refs_shape');
    const connectors = refused('wayfinding_closure_connector_refs_shape');
    for (const refs of [['a'], ['G.12', 'B1_east', 'gate-3'], ['a'.repeat(MAX_REF_LENGTH)]]) {
      expect(await violation({ pathRefs: refs, connectorRefs: [] }), String(refs)).toBeNull();
      expect(await violation({ pathRefs: [], connectorRefs: refs }), String(refs)).toBeNull();
    }
    for (const refs of [
      [''],
      ['.a'],
      ['-a'],
      ['a b'],
      ['a/b'],
      ['a\n'],
      ['é'],
      ['a'.repeat(MAX_REF_LENGTH + 1)],
      ['a', ''],
      // One entry that reads as two references once joined.
      ['a,b'],
      ['a', 'b,c'],
      ['a', null],
      [null],
      [['a', 'b']],
      [['a'], ['b']],
    ]) {
      const what = JSON.stringify(refs);
      expect(await violation({ pathRefs: refs, connectorRefs: ['c-1'] }), what).toEqual(paths);
      expect(await violation({ pathRefs: ['p-1'], connectorRefs: refs }), what).toEqual(connectors);
    }
    expect((await violation({ pathRefs: null }))?.code).toBe(PG.notNull);
    expect((await violation({ connectorRefs: null }))?.code).toBe(PG.notNull);
  });

  it(`closes something, and at most ${String(CLOSURE_MAX_REFS)} things`, async () => {
    const count = refused('wayfinding_closure_refs_count');
    const many = (n: number) => Array.from({ length: n }, (_, i) => ref(i));
    expect(await violation({ pathRefs: [], connectorRefs: [] })).toEqual(count);
    expect(await violation({ pathRefs: many(CLOSURE_MAX_REFS), connectorRefs: [] })).toBeNull();
    expect(await violation({ pathRefs: [], connectorRefs: many(CLOSURE_MAX_REFS) })).toBeNull();
    expect(
      await violation({
        pathRefs: many(CLOSURE_MAX_REFS / 2),
        connectorRefs: many(CLOSURE_MAX_REFS / 2),
      }),
    ).toBeNull();
    expect(await violation({ pathRefs: many(CLOSURE_MAX_REFS + 1), connectorRefs: [] })).toEqual(
      count,
    );
    expect(await violation({ pathRefs: many(CLOSURE_MAX_REFS), connectorRefs: many(1) })).toEqual(
      count,
    );
  });

  it('gives one of the five reasons, and no text of its own', async () => {
    for (const reason of CLOSURE_REASONS) expect(await violation({ reason }), reason).toBeNull();
    for (const reason of ['other', 'Works', 'works ', 'lift out of service', '']) {
      expect(await violation({ reason }), JSON.stringify(reason)).toEqual(
        refused('wayfinding_closure_reason_known'),
      );
    }
    expect((await violation({ reason: null }))?.code).toBe(PG.notNull);
    // No column of the table holds free text.
    expect(
      await asAdministrator(
        `SELECT column_name::text AS name, data_type::text AS type FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'wayfinding_closure'
           AND data_type IN ('text', 'character varying', 'jsonb', 'json') ORDER BY 1`,
      ),
    ).toEqual([{ name: 'reason', type: 'text' }]);
  });

  it('ends after it starts', async () => {
    const order = refused('wayfinding_closure_period_order');
    expect(
      await violation({ starts: 'now()', ends: "now() + interval '1 microsecond'" }),
    ).toBeNull();
    expect(await violation({ starts: "now() + interval '1 year'", ends: "'infinity'" })).toBeNull();
    for (const ends of ['now()', "now() - interval '1 microsecond'", "now() - interval '1 day'"]) {
      expect(await violation({ starts: 'now()', ends }), ends).toEqual(order);
    }
    expect((await violation({ starts: 'NULL' }))?.code).toBe(PG.notNull);
    expect((await violation({ ends: 'NULL' }))?.code).toBe(PG.notNull);
  });

  it('is made by a member of the organisation, for a map of the organisation', async () => {
    expect(await violation({ createdBy: randomUUID() })).toEqual(
      key('wayfinding_closure_created_by_fk'),
    );
    expect(await violation({ createdBy: b.owner })).toEqual(
      key('wayfinding_closure_created_by_fk'),
    );
    expect(await pgViolation(insertClosure(a, randomUUID()))).toEqual(
      key('wayfinding_closure_map_fk'),
    );
  });

  it('is cleared with its member and its time together, at or after it was made, once', async () => {
    const id = await newClosure(a, mapId);
    const set = (change: string, values: unknown[] = []) =>
      pgViolation(
        asOwnerIn(a, `UPDATE wayfinding_closure SET ${change} WHERE id = $1`, [id, ...values]),
      );
    const pair = refused('wayfinding_closure_clear_pair');
    expect(await set('cleared_at = now()')).toEqual(pair);
    expect(await set('cleared_by = $2', [a.owner])).toEqual(pair);
    expect(await set('cleared_at = now(), cleared_by = $2', [b.owner])).toEqual(
      key('wayfinding_closure_cleared_by_fk'),
    );
    expect(
      await set("cleared_at = created_at - interval '1 microsecond', cleared_by = $2", [a.owner]),
    ).toEqual(refused('wayfinding_closure_cleared_after_creation'));
    // Before it is cleared its period may still be changed.
    expect(await set("ends_at = ends_at + interval '1 day'")).toBeNull();
    expect(await set('cleared_at = now(), cleared_by = $2', [a.editor])).toBeNull();
    const guard = guarded('wayfinding_closure_guard');
    for (const [change, values] of [
      ['cleared_at = NULL, cleared_by = NULL', []],
      ['cleared_by = $2', [a.owner]],
      ["ends_at = ends_at + interval '1 year'", []],
      ["reason = 'event'", []],
    ] as const) {
      expect(await set(change, [...values]), change).toEqual(guard);
    }
  });
});

describe('a count of opens', () => {
  let mapId: string;
  let linkId: string;
  beforeAll(async () => {
    mapId = (await publishedMap(a)).mapId;
    linkId = await newLink(a, mapId);
  });
  const of = (link: string) =>
    asAdministrator<{ day: string; opens: number }>(
      'SELECT day::text AS day, opens FROM wayfinding_link_day WHERE link_id = $1 ORDER BY day',
      [link],
    );

  it("is added to the day's row by the runtime role, one row a link and day (W8)", async () => {
    expect((await count(a, linkId, '2026-12-18', 3)).rowCount).toBe(1);
    expect((await count(a, linkId, '2026-12-18', 4)).rowCount).toBe(1);
    expect((await count(a, linkId, '2026-12-19', 1)).rowCount).toBe(1);
    expect(await of(linkId)).toEqual([
      { day: '2026-12-18', opens: 7 },
      { day: '2026-12-19', opens: 1 },
    ]);
    expect(
      await pgViolation(
        asApp(
          a,
          'INSERT INTO wayfinding_link_day (link_id, day, org_id, opens) VALUES ($1, $2, $3, 1)',
          [linkId, '2026-12-18', a.orgId],
        ),
      ),
    ).toEqual(refused('wayfinding_link_day_pkey', PG.unique));
  });

  it('keeps nothing about who opened it: a link, a day and a number are all its columns', async () => {
    expect(
      await asAdministrator(
        `SELECT column_name::text AS name, data_type::text AS type FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'wayfinding_link_day' ORDER BY 1`,
      ),
    ).toEqual([
      { name: 'day', type: 'date' },
      { name: 'link_id', type: 'uuid' },
      { name: 'opens', type: 'integer' },
      { name: 'org_id', type: 'uuid' },
    ]);
  });

  it('is at least one', async () => {
    const positive = refused('wayfinding_link_day_opens_positive');
    for (const opens of [0, -1]) {
      expect(await pgViolation(count(a, linkId, '2026-11-01', opens)), String(opens)).toEqual(
        positive,
      );
    }
    expect(
      await pgViolation(
        asApp(a, 'UPDATE wayfinding_link_day SET opens = 0 WHERE link_id = $1', [linkId]),
      ),
    ).toEqual(positive);
    expect(
      (await pgViolation(count(a, linkId, '2026-11-01', null as unknown as number)))?.code,
    ).toBe(PG.notNull);
  });

  it('cannot be moved to another day or link, and is of a link of the organisation', async () => {
    for (const change of ["day = '2026-01-01'", 'link_id = link_id', 'org_id = org_id']) {
      await denied(`UPDATE wayfinding_link_day SET ${change} WHERE link_id = $1`, [linkId]);
    }
    expect(await pgViolation(count(a, randomUUID(), '2026-12-18', 1))).toEqual(
      key('wayfinding_link_day_link_fk'),
    );
    const theirs = await newLink(b, (await publishedMap(b)).mapId);
    expect(await pgViolation(count(a, theirs, '2026-12-18', 1))).toEqual(
      key('wayfinding_link_day_link_fk'),
    );
    expect(await of(theirs)).toEqual([]);
  });

  it("tells nothing about another organisation's link: the same refusal whether or not it was opened that day", async () => {
    const theirs = await newLink(b, (await publishedMap(b)).mapId);
    expect((await count(b, theirs, '2026-12-18', 9)).rowCount).toBe(1);
    // The organisation leads the key, so A's row for B's link would be another row, which the
    // foreign key refuses: A never meets B's row, on the day it exists or on any other.
    const refusal = key('wayfinding_link_day_link_fk');
    expect(await pgViolation(count(a, theirs, '2026-12-18', 1))).toEqual(refusal);
    expect(await pgViolation(count(a, theirs, '2026-12-19', 1))).toEqual(refusal);
    expect(
      await pgViolation(
        asApp(
          a,
          'INSERT INTO wayfinding_link_day (link_id, day, org_id, opens) VALUES ($1, $2, $3, 1)',
          [theirs, '2026-12-18', a.orgId],
        ),
      ),
    ).toEqual(refusal);
    expect(await of(theirs)).toEqual([{ day: '2026-12-18', opens: 9 }]);
  });
});

describe('an organisation reaches only its own maps', () => {
  interface World {
    readonly org: Org;
    mapId: string;
    versionId: string;
    linkId: string;
    closureId: string;
  }
  const mine: World = { org: a, mapId: '', versionId: '', linkId: '', closureId: '' };
  const theirs: World = { org: b, mapId: '', versionId: '', linkId: '', closureId: '' };

  beforeAll(async () => {
    for (const world of [mine, theirs]) {
      Object.assign(world, await publishedMap(world.org));
      world.linkId = await newLink(world.org, world.mapId);
      world.closureId = await newClosure(world.org, world.mapId);
      await count(world.org, world.linkId, '2026-12-18', 5);
    }
  });

  it('nothing without an organisation: no row read, none written, as the runtime role and as the owner', async () => {
    const noOrg = poolAsTx(databaseOn(clients().pool));
    const { migrator: owner } = clients();
    for (const table of TABLES) {
      expect((await noOrg.query(`SELECT 1 FROM ${table}`)).rowCount, table).toBe(0);
      // Row-level security is forced: the tables' owner reads no row without a context either.
      expect((await owner.query(`SELECT 1 FROM ${table}`)).rowCount, table).toBe(0);
    }
    expect(
      await pgCode(
        noOrg.query(
          "INSERT INTO wayfinding_map (org_id, name, public_title) VALUES ($1, 'Nobody', 'Nobody')",
          [a.orgId],
        ),
      ),
    ).toBe(PG.rlsViolation);
    expect(
      await pgCode(
        owner.query(
          "INSERT INTO wayfinding_map (org_id, name, public_title) VALUES ($1, 'Nobody', 'Nobody')",
          [a.orgId],
        ),
      ),
    ).toBe(PG.rlsViolation);
    expect((await noOrg.query("UPDATE wayfinding_map SET name = 'Nobody'")).rowCount).toBe(0);
    expect(
      (await noOrg.query('UPDATE wayfinding_link SET revoked_at = now(), revoked_by = created_by'))
        .rowCount,
    ).toBe(0);
  });

  it('reads its own rows in all five tables, and none of the other organisation', async () => {
    for (const [me, other] of [
      [mine, theirs],
      [theirs, mine],
    ] as const) {
      // No WHERE clause: only the policy decides what comes back.
      for (const table of TABLES) {
        const { rows } = await asApp<{ org_id: string }>(me.org, `SELECT org_id FROM ${table}`);
        expect(rows.length, table).toBeGreaterThan(0);
        expect(
          rows.every((r) => r.org_id === me.org.orgId),
          table,
        ).toBe(true);
      }
      for (const [table, id] of [
        ['wayfinding_map', other.mapId],
        ['wayfinding_map_version', other.versionId],
        ['wayfinding_link', other.linkId],
        ['wayfinding_closure', other.closureId],
      ] as const) {
        expect((await asApp(me.org, `SELECT 1 FROM ${table} WHERE id = $1`, [id])).rowCount).toBe(
          0,
        );
      }
      expect(
        (
          await asApp(me.org, 'SELECT 1 FROM wayfinding_link_day WHERE link_id = $1', [
            other.linkId,
          ])
        ).rowCount,
      ).toBe(0);
    }
  });

  it("cannot change the other organisation's rows: every write finds none", async () => {
    for (const [statement, values] of [
      ["UPDATE wayfinding_map SET name = 'Taken' WHERE id = $1", [theirs.mapId]],
      ['UPDATE wayfinding_map SET deleted_at = now() WHERE id = $1', [theirs.mapId]],
      ['UPDATE wayfinding_map SET published_version_id = NULL WHERE id = $1', [theirs.mapId]],
      [
        'UPDATE wayfinding_link SET revoked_at = now(), revoked_by = $2 WHERE id = $1',
        [theirs.linkId, a.owner],
      ],
      ['UPDATE wayfinding_link_day SET opens = 1 WHERE link_id = $1', [theirs.linkId]],
    ] as const) {
      expect((await asApp(a, statement, [...values])).rowCount, statement).toBe(0);
    }
    // A draft of theirs cannot be published from here.
    const draft = await newVersion(b, theirs.mapId);
    expect((await publish(a, draft)).rowCount).toBe(0);
    expect(
      await asAdministrator(
        `SELECT m.name, m.deleted_at, m.published_version_id, l.revoked_at, d.opens, v.published
         FROM wayfinding_map m
         JOIN wayfinding_link l ON l.id = $2
         JOIN wayfinding_link_day d ON d.link_id = l.id
         JOIN wayfinding_map_version v ON v.id = $3
         WHERE m.id = $1`,
        [theirs.mapId, theirs.linkId, draft],
      ),
    ).toEqual([
      {
        name: 'Test campus',
        deleted_at: null,
        published_version_id: theirs.versionId,
        revoked_at: null,
        opens: 5,
        published: false,
      },
    ]);
  });

  it('cannot write a row into the other organisation', async () => {
    for (const write of [
      () => insertMap(a, { orgId: b.orgId }),
      () => insertVersion(a, mine.mapId, { orgId: b.orgId }),
      () => insertVersion(a, theirs.mapId, { orgId: b.orgId, importedBy: b.owner }),
      () => insertLink(a, mine.mapId, { orgId: b.orgId }),
      () => insertLink(a, theirs.mapId, { orgId: b.orgId, createdBy: b.owner }),
      () => count(a, theirs.linkId, '2026-12-01', 1, b.orgId),
    ]) {
      expect(await pgCode(write())).toBe(PG.rlsViolation);
    }
    // Nor does the tables' owner, inside organisation A.
    expect(
      await pgCode(insertClosure(a, theirs.mapId, { orgId: b.orgId, createdBy: b.owner })),
    ).toBe(PG.rlsViolation);
  });

  it('cannot tie its own rows to a map, version or link of the other organisation', async () => {
    expect(await pgViolation(insertVersion(a, theirs.mapId))).toEqual(
      key('wayfinding_map_version_map_fk'),
    );
    expect(await pgViolation(insertLink(a, theirs.mapId))).toEqual(key('wayfinding_link_map_fk'));
    expect(await pgViolation(insertClosure(a, theirs.mapId))).toEqual(
      key('wayfinding_closure_map_fk'),
    );
    expect(await pgViolation(show(a, mine.mapId, theirs.versionId))).toEqual(
      key('wayfinding_map_published_version_fk'),
    );
    // On a day their link has no count, and on the day it has one.
    expect(await pgViolation(count(a, theirs.linkId, '2026-12-02', 1))).toEqual(
      key('wayfinding_link_day_link_fk'),
    );
    expect(await pgViolation(count(a, theirs.linkId, '2026-12-18', 1))).toEqual(
      key('wayfinding_link_day_link_fk'),
    );
  });
});

describe('the address a link answers at', () => {
  const lookup = (token: string | Buffer) =>
    wayfindingLinkByTokenHash(
      poolAsTx(databaseOn(clients().pool)),
      typeof token === 'string' ? sha256(token) : token,
    );
  const switchWayfinding = (org: Org, on: boolean) =>
    asOwnerIn(org, 'UPDATE organization SET wayfinding_enabled = $2 WHERE id = $1', [
      org.orgId,
      on,
    ]);

  /** A published map of `org` with one link; the organisation is switched on. */
  async function address(org: Org) {
    await switchWayfinding(org, true);
    const { mapId, versionId } = await publishedMap(org);
    const token = newToken();
    const linkId = await newLink(org, mapId, { token });
    return { mapId, versionId, linkId, token };
  }

  afterAll(async () => {
    await switchWayfinding(a, false);
    await switchWayfinding(b, false);
  });

  it('names the organisation, the link and the map of a link that answers, and nothing more', async () => {
    const { mapId, linkId, token } = await address(a);
    expect(await lookup(token)).toEqual({ orgId: a.orgId, linkId, mapId });
    // The function hands back three ids: no token, label, title or document.
    const raw = await poolAsTx(databaseOn(clients().pool)).query(
      'SELECT * FROM sec.wayfinding_link_by_token_hash($1)',
      [sha256(token)],
    );
    expect(raw.rows).toEqual([{ org_id: a.orgId, link_id: linkId, map_id: mapId }]);
  });

  it('answers whoever asks, in no organisation and in any: the token is the whole address', async () => {
    const { mapId, linkId, token } = await address(a);
    const found = [{ org_id: a.orgId, link_id: linkId, map_id: mapId }];
    const sql = 'SELECT * FROM sec.wayfinding_link_by_token_hash($1)';
    expect((await asApp(a, sql, [sha256(token)])).rows).toEqual(found);
    expect((await asApp(b, sql, [sha256(token)])).rows).toEqual(found);
    // And the runtime role still reads none of the link's own row from the other organisation.
    expect((await asApp(b, 'SELECT 1 FROM wayfinding_link WHERE id = $1', [linkId])).rowCount).toBe(
      0,
    );
  });

  it('is found by the hash of the token, never by the token or a part of it', async () => {
    const { token } = await address(a);
    expect(await lookup(token)).not.toBeNull();
    for (const hash of [
      Buffer.from(token, 'ascii'),
      Buffer.from(token, 'base64url'),
      sha256(token).subarray(0, 31),
      Buffer.concat([sha256(token), Buffer.from([0])]),
      sha256(token.toLowerCase()),
      sha256(`${token}\n`),
      sha256(sha256(token)),
      Buffer.alloc(32),
      Buffer.alloc(0),
      randomBytes(32),
    ]) {
      expect(await lookup(hash), hash.toString('hex')).toBeNull();
    }
    const none = await poolAsTx(databaseOn(clients().pool)).query(
      'SELECT * FROM sec.wayfinding_link_by_token_hash(NULL)',
    );
    expect(none.rows).toEqual([]);
  });

  it('answers no address that does not answer now, each with no row at all (threat T25)', async () => {
    // A token that was never issued.
    expect(await lookup(newToken())).toBeNull();

    // A revoked link, while its sibling on the same map still answers.
    const revoked = await address(a);
    const sibling = newToken();
    await newLink(a, revoked.mapId, { token: sibling });
    expect((await revoke(a, revoked.linkId)).rowCount).toBe(1);
    expect(await lookup(revoked.token)).toBeNull();
    expect(await lookup(sibling)).not.toBeNull();

    // A map with nothing published yet: a draft alone, then a published version not yet shown.
    const mapId = await newMap(a);
    const unpublished = newToken();
    await newLink(a, mapId, { token: unpublished });
    const versionId = await newVersion(a, mapId);
    expect(await lookup(unpublished)).toBeNull();
    expect((await publish(a, versionId)).rowCount).toBe(1);
    expect(await lookup(unpublished)).toBeNull();
    expect((await show(a, mapId, versionId)).rowCount).toBe(1);
    expect(await lookup(unpublished)).not.toBeNull();

    // A withdrawn map, and the same map published again.
    expect((await show(a, mapId, null)).rowCount).toBe(1);
    expect(await lookup(unpublished)).toBeNull();
    expect((await show(a, mapId, versionId)).rowCount).toBe(1);
    expect(await lookup(unpublished)).not.toBeNull();

    // A deleted map: for good.
    expect(
      (await asApp(a, 'UPDATE wayfinding_map SET deleted_at = now() WHERE id = $1', [mapId]))
        .rowCount,
    ).toBe(1);
    expect(await lookup(unpublished)).toBeNull();
  });

  it('answers no address of an organisation that is switched off, and all of them again when it is switched on (decision W16)', async () => {
    const mine = await address(a);
    const theirs = await address(b);
    expect(await lookup(mine.token)).not.toBeNull();
    expect(await lookup(theirs.token)).not.toBeNull();
    await switchWayfinding(a, false);
    expect(await lookup(mine.token)).toBeNull();
    // The other organisation's switch is its own.
    expect(await lookup(theirs.token)).toEqual({
      orgId: b.orgId,
      linkId: theirs.linkId,
      mapId: theirs.mapId,
    });
    // Nothing of the map changed: the switch alone took it off the public host.
    expect(
      await asAdministrator(
        `SELECT m.published_version_id, m.deleted_at, l.revoked_at
         FROM wayfinding_map m JOIN wayfinding_link l ON l.map_id = m.id WHERE l.id = $1`,
        [mine.linkId],
      ),
    ).toEqual([{ published_version_id: mine.versionId, deleted_at: null, revoked_at: null }]);
    await switchWayfinding(a, true);
    expect(await lookup(mine.token)).toEqual({
      orgId: a.orgId,
      linkId: mine.linkId,
      mapId: mine.mapId,
    });
  });

  it('cannot be switched by the runtime role', async () => {
    await denied('UPDATE organization SET wayfinding_enabled = true WHERE id = app_org_id()');
    expect(
      (await asApp<{ on: boolean }>(a, 'SELECT wayfinding_enabled AS on FROM organization')).rows,
    ).toHaveLength(1);
  });
});

describe('what the catalogue holds', () => {
  it('prints the two lists whole: a sentence or reason added on one side only is caught', async () => {
    const reasons = CLOSURE_REASONS.map((r) => `'${r}'::text`).join(', ');
    const [confirmation] = PUBLISH_CONFIRMATIONS;
    expect(PUBLISH_CONFIRMATIONS).toHaveLength(1);
    expect(
      await asAdministrator(
        `SELECT conname::text AS name, pg_get_constraintdef(oid) AS definition FROM pg_constraint
         WHERE conname IN ('wayfinding_closure_reason_known',
                           'wayfinding_map_version_publish_confirmation_known')
         ORDER BY conname`,
      ),
    ).toEqual([
      {
        name: 'wayfinding_closure_reason_known',
        definition: `CHECK ((reason = ANY (ARRAY[${reasons}])))`,
      },
      {
        name: 'wayfinding_map_version_publish_confirmation_known',
        definition: `CHECK ((((publish_confirmation IS NULL) OR (publish_confirmation = '${confirmation}'::text)) IS TRUE))`,
      },
    ]);
  });

  it('has the indexes the lists, the lookup and the open are written for', async () => {
    const { rows } = await clients().migrator.query<{ name: string; definition: string }>(
      `SELECT indexname::text AS name, indexdef AS definition FROM pg_indexes
       WHERE schemaname = 'public' AND tablename LIKE 'wayfinding%' ORDER BY 1`,
    );
    expect(rows.map((r) => r.name)).toEqual([
      'wayfinding_closure_active_idx',
      'wayfinding_closure_id_org_id_key',
      'wayfinding_closure_pkey',
      'wayfinding_link_day_pkey',
      'wayfinding_link_id_org_id_key',
      'wayfinding_link_map_idx',
      'wayfinding_link_pkey',
      'wayfinding_link_token_key',
      'wayfinding_map_id_org_id_key',
      'wayfinding_map_live_idx',
      'wayfinding_map_pkey',
      'wayfinding_map_version_id_org_id_key',
      'wayfinding_map_version_map_idx',
      'wayfinding_map_version_pkey',
      'wayfinding_map_version_published_key',
    ]);
    const definition = (name: string) => rows.find((r) => r.name === name)?.definition;
    expect(definition('wayfinding_link_token_key')).toBe(
      'CREATE UNIQUE INDEX wayfinding_link_token_key ON public.wayfinding_link USING btree (token_sha256)',
    );
    expect(definition('wayfinding_map_live_idx')).toBe(
      'CREATE INDEX wayfinding_map_live_idx ON public.wayfinding_map USING btree (org_id, created_at) WHERE (deleted_at IS NULL)',
    );
    expect(definition('wayfinding_map_version_map_idx')).toBe(
      'CREATE INDEX wayfinding_map_version_map_idx ON public.wayfinding_map_version USING btree (map_id, imported_at DESC)',
    );
    expect(definition('wayfinding_link_map_idx')).toBe(
      'CREATE INDEX wayfinding_link_map_idx ON public.wayfinding_link USING btree (map_id, created_at)',
    );
    expect(definition('wayfinding_closure_active_idx')).toBe(
      'CREATE INDEX wayfinding_closure_active_idx ON public.wayfinding_closure USING btree (map_id, ends_at) WHERE (cleared_at IS NULL)',
    );
    expect(definition('wayfinding_link_day_pkey')).toBe(
      'CREATE UNIQUE INDEX wayfinding_link_day_pkey ON public.wayfinding_link_day USING btree (org_id, link_id, day)',
    );
    expect(definition('wayfinding_map_version_published_key')).toBe(
      'CREATE UNIQUE INDEX wayfinding_map_version_published_key ON public.wayfinding_map_version USING btree (id, map_id, org_id, published)',
    );
  });

  it('forces row-level security on the five tables, each with the tenant policy alone', async () => {
    expect(
      await asAdministrator(
        `SELECT c.relname::text AS name, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced,
                pg_get_userbyid(c.relowner)::text AS owner,
                ARRAY(SELECT p.policyname::text || ': ' || p.cmd || ' ' || p.qual || ' / ' || p.with_check
                      FROM pg_policies p
                      WHERE p.schemaname = 'public' AND p.tablename = c.relname ORDER BY 1) AS policies
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname LIKE 'wayfinding%'
         ORDER BY 1`,
      ),
    ).toEqual(
      [...TABLES].sort().map((name) => ({
        name,
        enabled: true,
        forced: true,
        owner: 'tinnox_migrator',
        policies: ['tenant_isolation: ALL (org_id = app_org_id()) / (org_id = app_org_id())'],
      })),
    );
  });
});
