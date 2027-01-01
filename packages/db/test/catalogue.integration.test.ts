/**
 * The catalogue test (docs/coding_guide/poteto_pyramid/adoption-plan.md, section 3.6): reads
 * the schema after all migrations and fails on a shape, not on a behaviour. Roles, ownership,
 * grants, tenant policies, foreign keys, the audit_event triggers, the `sec` functions, CHECKs
 * over optional values and the columns that hold a member id are enumerated from the system
 * catalogues, so a new table, grant or function cannot be forgotten in a hand-typed list.
 *
 * Each rule is a function that returns one sentence per offending object, saying what to do.
 * The last block breaks every rule once inside a transaction that is rolled back, so each rule
 * is known to fail when its subject is wrong (EAX-11).
 *
 * The registers it compares with are in ./catalogue: grants.json, sec-functions.ts,
 * null-passing-checks.ts and member-references.ts.
 *
 * The rules the migration runner enforces on every database (the sec.* hardening, what
 * tinnox_app and tinnox_definer own, forced row-level security, the tenant policy and its
 * app_org_id() function, and enabled triggers: plan section 3.3, EAX-12) and their reader are in
 * packages/db/src/schema-invariants.ts, and this file calls them, so the check at deploy time
 * and this test are one source.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// Not part of the package's interface: only the runner and this file read them.
import {
  ownershipProblems as runnerOwnershipProblems,
  readSchemaFacts,
  rowSecurityProblems,
  schemaInvariantProblems,
  secFunctionProblems,
  tenantOrgColumn as orgColumn,
  tenantPolicy,
  tenantPolicyProblems,
  triggerProblems,
  type TableFacts,
} from '../src/schema-invariants.ts';
import { removeAuditDebtGuard, withOrg, type Pool } from '../src/testing.ts';
import { CONSTRAINTS, type ConstraintEntry } from '../src/constraints.ts';
import { MEMBER_REFERENCES } from './catalogue/member-references.ts';
import { NEVER_MAPPED, UNNAMED_GUARDS } from './catalogue/never-mapped.ts';
import { NULL_PASSING_CHECKS } from './catalogue/null-passing-checks.ts';
import { SEC_FUNCTIONS, type SecFunction } from './catalogue/sec-functions.ts';
import {
  appPool,
  asDefiner,
  createOrg,
  hash,
  licenceNumber,
  migratorClient,
  migratorUrl,
  pairingCode,
  superuserUrl,
  type TestOrg,
} from './support.ts';

const GRANTS_FILE = 'packages/db/test/catalogue/grants.json';
const SEC_FILE = 'packages/db/test/catalogue/sec-functions.ts';
const CHECKS_FILE = 'packages/db/test/catalogue/null-passing-checks.ts';
const MEMBERS_FILE = 'packages/db/test/catalogue/member-references.ts';
const REGISTRY_FILE = 'packages/db/src/constraints.ts';
const NEVER_FILE = 'packages/db/test/catalogue/never-mapped.ts';
const HERE = 'packages/db/test/catalogue.integration.test.ts';

/** Every schema that is not PostgreSQL's own; `n` is a pg_namespace row. */
const OURS = `n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'`;

/**
 * Tables with no organisation policy, each with its reason. Row-level security is forced on
 * them with no policy at all, and tinnox_app holds nothing on them: only tinnox_definer, inside
 * a sec.* function, reads them. Every other table is a tenant table.
 */
const NOT_TENANT: Readonly<Record<string, string>> = {
  'public.login_state':
    'A sign-in that has not finished has no organisation; only sec.login_state_* reach it.',
  'public.pairing_claim_failure':
    'A throttle counter that sec.pairing_claim alone reads and writes; it has no organisation column.',
  'public.pairing_session':
    'A pairing session exists before any organisation is known; only sec.pairing_* reach it.',
  'public.player_channel':
    "TINNOX's own rollout state, the same for every organisation, so it has no organisation column: sec.player_update_target reads it, and the staff update tool writes it as tinnox_definer.",
  'public.player_release':
    "TINNOX's own list of published releases, the same for every organisation, so it has no organisation column: sec.player_update_target reads it, and the staff update tool writes it as tinnox_definer.",
  'public.session':
    'Read by its cookie hash before the organisation is known; only sec.session_* reach it.',
};

/**
 * Foreign keys into a tenant table that do not carry the organisation, each with its reason
 * (AG-2.6). Keyed by table and constraint name.
 */
const FOREIGN_KEYS_WITHOUT_ORG: Readonly<Record<string, string>> = {
  'public.pairing_claim_failure.pairing_claim_failure_membership_id_fkey':
    'pairing_claim_failure has no org_id (0001, merged): a row is a count for one member, read by sec.pairing_claim only after it has checked that the member belongs to the current organisation, and it points at no other tenant row.',
};

/** The three roles of infra/postgres/init/01-roles.sh, attribute by attribute (AG-1.1, AG-1.11). */
const ROLES = [
  {
    rolname: 'tinnox_app',
    rolcanlogin: true,
    rolbypassrls: false,
    rolconfig: [
      'idle_in_transaction_session_timeout=30s',
      'lock_timeout=5s',
      'statement_timeout=15s',
    ],
  },
  { rolname: 'tinnox_definer', rolcanlogin: false, rolbypassrls: true, rolconfig: null },
  {
    rolname: 'tinnox_migrator',
    rolcanlogin: true,
    rolbypassrls: false,
    rolconfig: ['lock_timeout=30s'],
  },
].map((role) => ({
  ...role,
  rolsuper: false,
  rolinherit: true,
  rolcreaterole: false,
  rolcreatedb: false,
  rolreplication: false,
  rolconnlimit: -1,
  rolvaliduntil: null,
}));

/** The only membership: the migrator may SET ROLE to the definer and inherits nothing (D4). */
const MEMBERSHIPS = [
  {
    member: 'tinnox_migrator',
    role: 'tinnox_definer',
    inherit_option: false,
    set_option: true,
    admin_option: false,
  },
];

/** The triggers on audit_event, as pg_get_triggerdef prints them (AG-3.7). */
const AUDIT_TRIGGERS = [
  'CREATE TRIGGER audit_event_no_update BEFORE UPDATE ON public.audit_event FOR EACH ROW EXECUTE FUNCTION public.reject_change()',
  'CREATE TRIGGER audit_event_stamp BEFORE INSERT ON public.audit_event FOR EACH ROW EXECUTE FUNCTION public.audit_event_stamp()',
];
/**
 * Their functions: language, settings and body with white space collapsed. The migration text
 * check cannot see a body replaced by CREATE OR REPLACE (plan section 6.1, CHK-2).
 */
const AUDIT_TRIGGER_FUNCTIONS = [
  'public.audit_event_stamp(): plpgsql SET search_path=pg_catalog, pg_temp AS BEGIN NEW.occurred_at := pg_catalog.now(); RETURN NEW; END',
  "public.reject_change(): plpgsql SET search_path=pg_catalog, pg_temp AS BEGIN RAISE EXCEPTION '% on table % is not allowed: rows are immutable', TG_OP, TG_TABLE_NAME USING ERRCODE = 'restrict_violation'; END",
];

let pool: Pool;
let arrange: pg.Client;
/** tinnox_migrator; every rule reads through it. */
let catalogue: pg.Client;
/** The superuser, for the changes of the last block, each of which is rolled back. */
let admin: pg.Client;
/** Two organisations for the crossOrg rule: the one a function runs for, and another. */
let mine: OrgIds;
let theirs: OrgIds;

beforeAll(async () => {
  // This file describes the schema the migrations produce. The audit-debt guard is a test-only
  // addition to the integration database (a trigger on audit_event among its objects), so it is
  // taken out before anything is read: no rule below has to look past it. The set-up of the
  // next test file puts it back (scripts/vitest-integration-file-setup.ts).
  await removeAuditDebtGuard(migratorUrl());
  pool = appPool('reads the catalogue as the runtime role');
  arrange = await migratorClient();
  catalogue = await migratorClient();
  admin = new pg.Client({ connectionString: superuserUrl() });
  await admin.connect();
  // With nothing but pg_catalog on the path, PostgreSQL prints every name of ours with its
  // schema, whatever the reader's own search_path is.
  for (const reader of [catalogue, admin]) await reader.query('SET search_path = pg_catalog');
  // The channel display_update points at has no organisation: only tinnox_definer writes it.
  await asDefiner(
    arrange,
    `INSERT INTO player_channel (product, name) VALUES ('player-device-linux', 'catalogue')
     ON CONFLICT (product, name) DO NOTHING`,
  );
  mine = await idsOf(await fullOrg('Catalogue mine'));
  theirs = await idsOf(await fullOrg('Catalogue theirs'));
});
afterAll(async () => {
  await pool.end();
  await arrange.end();
  await catalogue.end();
  await admin.end();
});

async function rows<R extends pg.QueryResultRow>(db: pg.Client, text: string): Promise<R[]> {
  return (await db.query<R>(text)).rows;
}
const difference = (left: readonly string[], right: readonly string[]): string[] =>
  left.filter((item) => !right.includes(item));

// ------------------------------------------------------------------ roles

function roleAttributes(db: pg.Client): Promise<pg.QueryResultRow[]> {
  return rows(
    db,
    `SELECT rolname, rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolcanlogin, rolreplication,
            rolbypassrls, rolconnlimit, rolvaliduntil,
            (SELECT array_agg(setting ORDER BY setting) FROM unnest(rolconfig) AS setting) AS rolconfig
     FROM pg_roles WHERE rolname LIKE 'tinnox\\_%' ORDER BY rolname`,
  );
}

/** Every membership that has a tinnox_ role on either side (SEC-6). */
function roleMemberships(db: pg.Client): Promise<pg.QueryResultRow[]> {
  return rows(
    db,
    `SELECT m.rolname AS member, r.rolname AS role, a.inherit_option, a.set_option, a.admin_option
     FROM pg_auth_members a
     JOIN pg_roles r ON r.oid = a.roleid
     JOIN pg_roles m ON m.oid = a.member
     WHERE r.rolname LIKE 'tinnox\\_%' OR m.rolname LIKE 'tinnox\\_%'
     ORDER BY 1, 2`,
  );
}

// -------------------------------------------------------------- ownership

/**
 * AG-1.4, AG-1.8, AG-1.12: who owns what, and where SECURITY DEFINER functions live. What
 * tinnox_app and tinnox_definer own, and a definer function outside sec, are the runner's rules.
 * The runner also pins the owner of public.app_org_id(). Only this test requires tinnox_migrator
 * to own the rest, so unrelated objects of the administrator do not stop a migration.
 */
async function ownershipProblems(db: pg.Client): Promise<string[]> {
  const expected = await rows<{ object: string; owner: string }>(
    db,
    `SELECT object, owner FROM (
       SELECT 'database ' || d.datname AS object, pg_get_userbyid(d.datdba) AS owner
       FROM pg_database d WHERE d.datname = current_database()
       UNION ALL
       SELECT 'schema ' || n.nspname, pg_get_userbyid(n.nspowner)
       FROM pg_namespace n WHERE ${OURS}
       UNION ALL
       SELECT 'relation ' || c.oid::regclass::text, pg_get_userbyid(c.relowner)
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE ${OURS}
       UNION ALL
       -- The owner of a function in sec is the runner's rule (secFunctionProblems).
       SELECT 'function ' || p.oid::regprocedure::text, pg_get_userbyid(p.proowner)
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE ${OURS} AND n.nspname <> 'sec'
     ) AS o WHERE owner <> 'tinnox_migrator' ORDER BY 1`,
  );
  const schemas = await rows<{ name: string }>(
    db,
    `SELECT n.nspname AS name FROM pg_namespace n
     WHERE ${OURS} AND n.nspname NOT IN ('public', 'sec') ORDER BY 1`,
  );
  return [
    ...runnerOwnershipProblems(await readSchemaFacts(db)),
    ...expected.map(
      (o) =>
        `${o.object} is owned by ${o.owner}, not tinnox_migrator: tinnox_migrator owns the schema and tinnox_definer the functions in sec (create those between SET LOCAL ROLE tinnox_definer and RESET ROLE, as db/migrations/0014_display_alerts.sql does).`,
    ),
    ...schemas.map(
      (s) =>
        `schema ${s.name} is new: the rules in ${HERE} know public and sec only. Put the objects in public, or teach this file the new schema.`,
    ),
  ];
}

// ----------------------------------------------------------------- grants

interface Privilege {
  readonly grantee: string;
  readonly object: string;
  readonly privilege: string;
}

/**
 * Every privilege held by anyone but the object's owner: on this database, on our schemas and
 * on the tables, columns, sequences, functions and types in them, plus default privileges. An
 * object whose ACL is NULL has PostgreSQL's built-in default (EXECUTE for PUBLIC on a function,
 * for one), hence acldefault().
 */
function readPrivileges(db: pg.Client): Promise<Privilege[]> {
  return rows<Privilege>(
    db,
    `WITH ours AS (SELECT n.oid FROM pg_namespace n WHERE ${OURS}),
     objects (object, owner, acl, col) AS (
       SELECT 'database', d.datdba, coalesce(d.datacl, acldefault('d', d.datdba)), NULL::name
       FROM pg_database d WHERE d.datname = current_database()
       UNION ALL
       SELECT 'schema ' || n.nspname, n.nspowner, coalesce(n.nspacl, acldefault('n', n.nspowner)), NULL
       FROM pg_namespace n WHERE ${OURS}
       UNION ALL
       SELECT CASE c.relkind WHEN 'S' THEN 'sequence ' WHEN 'v' THEN 'view '
                             WHEN 'm' THEN 'materialized view ' WHEN 'f' THEN 'foreign table '
                             ELSE 'table ' END || c.oid::regclass::text,
              c.relowner,
              coalesce(c.relacl,
                       acldefault(CASE c.relkind WHEN 'S' THEN 's' ELSE 'r' END::"char", c.relowner)),
              NULL
       FROM pg_class c JOIN ours ON ours.oid = c.relnamespace
       WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
       UNION ALL
       SELECT 'table ' || c.oid::regclass::text, c.relowner, a.attacl, a.attname
       FROM pg_attribute a
       JOIN pg_class c ON c.oid = a.attrelid
       JOIN ours ON ours.oid = c.relnamespace
       WHERE a.attacl IS NOT NULL AND NOT a.attisdropped
       UNION ALL
       SELECT CASE p.prokind WHEN 'p' THEN 'procedure ' ELSE 'function ' END || p.oid::regprocedure::text,
              p.proowner, coalesce(p.proacl, acldefault('f', p.proowner)), NULL
       FROM pg_proc p JOIN ours ON ours.oid = p.pronamespace
       UNION ALL
       -- Types made for their own sake; a table's row type and array types follow their table.
       SELECT 'type ' || t.oid::regtype::text, t.typowner,
              coalesce(t.typacl, acldefault('T', t.typowner)), NULL
       FROM pg_type t JOIN ours ON ours.oid = t.typnamespace
       WHERE t.typtype <> 'b'
         AND (t.typrelid = 0
              OR EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = t.typrelid AND c.relkind = 'c'))
       UNION ALL
       SELECT 'default for '
                || CASE d.defaclobjtype WHEN 'r' THEN 'tables' WHEN 'S' THEN 'sequences'
                                        WHEN 'f' THEN 'functions' WHEN 'T' THEN 'types'
                                        WHEN 'n' THEN 'schemas' ELSE d.defaclobjtype::text END
                || ' created by ' || pg_get_userbyid(d.defaclrole)
                || CASE WHEN d.defaclnamespace = 0 THEN ''
                        ELSE ' in schema ' || d.defaclnamespace::regnamespace::text END,
              d.defaclrole, d.defaclacl, NULL
       FROM pg_default_acl d
     )
     SELECT CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(x.grantee) END AS grantee,
            o.object,
            x.privilege_type
              || CASE WHEN o.col IS NULL THEN '' ELSE ' (' || o.col || ')' END
              || CASE WHEN x.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END AS privilege
     FROM objects o CROSS JOIN LATERAL aclexplode(o.acl) AS x
     WHERE x.grantee <> o.owner
     ORDER BY 1, 2, 3`,
  );
}

interface GrantEntry {
  readonly privileges: readonly string[];
  readonly why?: string;
}
type Snapshot = Readonly<Record<string, Readonly<Record<string, GrantEntry>>>>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** grants.json, checked for its shape: `{ grants: { grantee: { object: { privileges, why? } } } }`. */
function readSnapshot(): Snapshot {
  const file: unknown = JSON.parse(
    readFileSync(new URL('./catalogue/grants.json', import.meta.url), 'utf8'),
  );
  const grants = isRecord(file) ? file['grants'] : undefined;
  if (!isRecord(grants)) throw new Error(`${GRANTS_FILE} has no "grants" object`);
  const snapshot: Record<string, Record<string, GrantEntry>> = {};
  for (const [grantee, objects] of Object.entries(grants)) {
    if (!isRecord(objects)) throw new Error(`${GRANTS_FILE}: ${grantee} is not an object`);
    const entries: Record<string, GrantEntry> = {};
    for (const [object, entry] of Object.entries(objects)) {
      const privileges = isRecord(entry) ? entry['privileges'] : undefined;
      const why = isRecord(entry) ? entry['why'] : undefined;
      if (
        !Array.isArray(privileges) ||
        !privileges.every((privilege): privilege is string => typeof privilege === 'string') ||
        (why !== undefined && typeof why !== 'string')
      ) {
        throw new Error(
          `${GRANTS_FILE}: ${grantee} on ${object} must be { "privileges": [...], "why"?: "..." }`,
        );
      }
      entries[object] = why === undefined ? { privileges } : { privileges, why };
    }
    snapshot[grantee] = entries;
  }
  return snapshot;
}

/** AG-1.6: the catalogue's privileges against the snapshot, one sentence per difference. */
function snapshotProblems(actual: readonly Privilege[], snapshot: Snapshot): string[] {
  const line = (p: Privilege): string => `${p.grantee} | ${p.privilege} | ${p.object}`;
  const listed: Privilege[] = Object.entries(snapshot).flatMap(([grantee, objects]) =>
    Object.entries(objects).flatMap(([object, entry]) =>
      entry.privileges.map((privilege) => ({ grantee, object, privilege })),
    ),
  );
  const have = new Set(actual.map(line));
  const want = new Set(listed.map(line));
  return [
    ...actual
      .filter((p) => !want.has(line(p)))
      .map(
        (p) =>
          `${p.grantee} gained ${p.privilege} on ${p.object}. If the feature needs it, update ${GRANTS_FILE} in the same PR and say why in the migration header.` +
          (p.grantee === 'tinnox_definer'
            ? ' A tinnox_definer entry also says in "why" which sec.* function or script uses it.'
            : ''),
      ),
    ...listed
      .filter((p) => !have.has(line(p)))
      .map(
        (p) =>
          `${p.grantee} lost ${p.privilege} on ${p.object}. If the migration means to take it away, remove it from ${GRANTS_FILE} in the same PR.`,
      ),
  ];
}

/** SCR-27, AG-1.18: no grant to tinnox_definer without the name of what uses it. */
function reasonProblems(snapshot: Snapshot): string[] {
  return Object.entries(snapshot['tinnox_definer'] ?? {})
    .filter(([, entry]) => (entry.why ?? '').trim().length < 20)
    .map(
      ([object, entry]) =>
        `tinnox_definer holds ${entry.privileges.join(', ')} on ${object} with no "why" in ${GRANTS_FILE}: name the sec.* function or script that uses it, or drop the grant in a new migration.`,
    );
}

/**
 * AG-1.5, AG-1.7, AG-3.6: limits that hold whatever grants.json says, so that an edit of the
 * snapshot cannot bless them.
 */
function grantLimitProblems(actual: readonly Privilege[]): string[] {
  const problems: string[] = [];
  const audit: string[] = [];
  for (const p of actual) {
    const held = `${p.grantee} holds ${p.privilege} on ${p.object}`;
    const [kind = '', name = ''] = p.object.split(' ');
    if (p.grantee !== 'tinnox_app' && p.grantee !== 'tinnox_definer') {
      problems.push(
        `${held}: only tinnox_app and tinnox_definer are granted anything. PUBLIC holds nothing: 0001 revokes what PostgreSQL gives it by default, and a new function or type that brings such a default needs REVOKE ALL ... FROM PUBLIC in its migration. Grant to one of the two roles, or revoke it in a new migration.`,
      );
    }
    if (p.privilege.endsWith(' WITH GRANT OPTION')) {
      problems.push(`${held}: no role may pass a privilege on. Grant it without the option.`);
    }
    if (p.grantee === 'tinnox_app' && kind === 'table') {
      if (!/^(SELECT|INSERT|UPDATE|DELETE)( \(.+\))?$/.test(p.privilege)) {
        problems.push(
          `${held}: the runtime role gets SELECT, INSERT, UPDATE and DELETE only, never TRUNCATE, REFERENCES, TRIGGER or MAINTAIN.`,
        );
      }
      if (name in NOT_TENANT) {
        problems.push(
          `${held}: tinnox_app reaches a table without an organisation policy only through a sec.* function. Revoke the grant, or give the table a tenant policy and take it out of NOT_TENANT in ${HERE}.`,
        );
      }
    }
    if (p.grantee === 'tinnox_app' && kind === 'schema' && p.privilege !== 'USAGE') {
      problems.push(`${held}: the runtime role may use a schema, never create in it.`);
    }
    if (p.grantee === 'tinnox_app' && p.object === 'database' && p.privilege !== 'CONNECT') {
      problems.push(`${held}: the runtime role may connect and nothing else.`);
    }
    if (p.object === 'table public.audit_event') audit.push(`${p.grantee} ${p.privilege}`);
  }
  const appendOnly = ['tinnox_app INSERT', 'tinnox_app SELECT', 'tinnox_definer INSERT'];
  if (audit.sort().join(', ') !== appendOnly.join(', ')) {
    problems.push(
      `audit_event privileges are [${audit.join(', ')}], not [${appendOnly.join(', ')}]: the audit trail is append-only (AGENTS.md section 3), table-wide INSERT and SELECT for tinnox_app, INSERT for tinnox_definer, and no column grant. Revoke the rest in a new migration.`,
    );
  }
  return problems;
}

// ---------------------------------------------------------- tenant tables

/** Every table but the runner's own, as the runner's reader gives them. */
async function readTables(db: pg.Client): Promise<readonly TableFacts[]> {
  return (await readSchemaFacts(db)).tables;
}

/** Every table but the runner's own and those of NOT_TENANT: derived, never typed (AG-2.8). */
async function tenantTables(db: pg.Client): Promise<string[]> {
  return (await readTables(db)).map((t) => t.name).filter((name) => !(name in NOT_TENANT));
}

/**
 * AG-2.5: forced row-level security everywhere, and one policy per tenant table. The runner's
 * two rules say which tables those are by what tinnox_app is granted; NOT_TENANT says it by
 * name and with a reason, and the two must agree.
 */
async function policyProblems(db: pg.Client): Promise<string[]> {
  const facts = await readSchemaFacts(db);
  const problems = [...rowSecurityProblems(facts), ...tenantPolicyProblems(facts)];
  for (const table of facts.tables) {
    const found = table.policies.length === 0 ? 'none' : table.policies.join('; ');
    if (table.name in NOT_TENANT) {
      if (table.policies.length > 0) {
        problems.push(
          `${table.name} is listed in NOT_TENANT (${HERE}) and has a policy (${found}): a table read before the organisation is known has none, so that only tinnox_definer reads it. Drop the policy, or take the table out of NOT_TENANT.`,
        );
      }
    } else if (table.runtimePrivileges.length === 0 && found !== tenantPolicy(table.name)) {
      // With a grant, the runner's rule above has said so already.
      problems.push(
        `${table.name} must have exactly one policy, "${tenantPolicy(table.name)}", and has: ${found}. Copy the CREATE POLICY tenant_isolation block of db/migrations/0014_display_alerts.sql; a table that is read before the organisation is known gets no policy and an entry with its reason in NOT_TENANT (${HERE}).`,
      );
    }
  }
  const names = facts.tables.map((t) => t.name);
  for (const stale of difference(Object.keys(NOT_TENANT), names)) {
    problems.push(`${stale} is in NOT_TENANT (${HERE}) and is not a table: remove the entry.`);
  }
  return problems;
}

/** AG-2.6: a row can only point at a row of its own organisation. */
async function foreignKeyProblems(db: pg.Client): Promise<string[]> {
  const tenant = await tenantTables(db);
  const keys = await rows<{
    name: string;
    from_table: string;
    to_table: string;
    from_columns: string[];
    to_columns: string[];
  }>(
    db,
    `SELECT c.conrelid::regclass::text || '.' || c.conname AS name,
            c.conrelid::regclass::text AS from_table, c.confrelid::regclass::text AS to_table,
            ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, position)
                  JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
                  ORDER BY k.position) AS from_columns,
            ARRAY(SELECT a.attname::text FROM unnest(c.confkey) WITH ORDINALITY AS k(attnum, position)
                  JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.attnum
                  ORDER BY k.position) AS to_columns
     FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
     WHERE ${OURS} AND c.contype = 'f' ORDER BY 1`,
  );
  const withoutOrg = keys
    .filter((key) => tenant.includes(key.to_table))
    .filter(
      (key) =>
        !key.from_columns.some(
          (column, i) =>
            column === orgColumn(key.from_table) && key.to_columns[i] === orgColumn(key.to_table),
        ),
    )
    .map((key) => key.name);
  return [
    ...difference(withoutOrg, Object.keys(FOREIGN_KEYS_WITHOUT_ORG)).map(
      (name) =>
        `${name} points into a tenant table without the organisation: reference (id, org_id) from (..., org_id), so that the row cannot point at another organisation's row even when a policy is bypassed (see alert_recipient_created_by_fk in db/migrations/0014_display_alerts.sql).`,
    ),
    ...difference(Object.keys(FOREIGN_KEYS_WITHOUT_ORG), withoutOrg).map(
      (name) =>
        `${name} is in FOREIGN_KEYS_WITHOUT_ORG (${HERE}) and is no longer a foreign key without the organisation: remove the entry.`,
    ),
  ];
}

// ------------------------------------------------------------ audit_event

/** AG-3.6, AG-3.7 and what the migration text check cannot see (CHK-2). */
async function auditProblems(db: pg.Client): Promise<string[]> {
  const triggers = await rows<{ definition: string }>(
    db,
    `SELECT pg_get_triggerdef(t.oid)
              || CASE t.tgenabled WHEN 'O' THEN '' ELSE ' [tgenabled = ' || t.tgenabled::text || ']' END AS definition
     FROM pg_trigger t
     WHERE t.tgrelid = 'public.audit_event'::regclass AND NOT t.tgisinternal ORDER BY t.tgname`,
  );
  const functions = await rows<{ definition: string }>(
    db,
    `SELECT p.oid::regprocedure::text || ': ' || l.lanname
              || CASE WHEN p.prosecdef THEN ' SECURITY DEFINER' ELSE '' END
              || coalesce(' SET ' || array_to_string(p.proconfig, ', '), '')
              || ' AS ' || btrim(regexp_replace(p.prosrc, '\\s+', ' ', 'g')) AS definition
     FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
     WHERE p.oid IN (SELECT t.tgfoid FROM pg_trigger t
                     WHERE t.tgrelid = 'public.audit_event'::regclass AND NOT t.tgisinternal)
     ORDER BY 1`,
  );
  const rules = await rows<{ name: string }>(
    db,
    `SELECT r.rulename::text AS name FROM pg_rewrite r
     WHERE r.ev_class = 'public.audit_event'::regclass ORDER BY 1`,
  );
  const policies =
    (await readTables(db)).find((t) => t.name === 'public.audit_event')?.policies ?? [];
  const decide =
    'The audit trail is append-only and stamped by the database (AGENTS.md section 3). A change to that needs a decision in docs/decisions-2026-11.md first; then change the expectation in ' +
    `${HERE} in the same PR.`;
  const problems: string[] = [];
  const compare = (what: string, found: readonly string[], want: readonly string[]): void => {
    if (found.join('\n') !== want.join('\n')) {
      problems.push(
        `${what} of audit_event differ.\n  found:    ${found.join('\n            ') || 'none'}\n  expected: ${want.join('\n            ') || 'none'}\n  ${decide}`,
      );
    }
  };
  compare(
    'The triggers',
    triggers.map((t) => t.definition),
    AUDIT_TRIGGERS,
  );
  compare(
    'The trigger functions',
    functions.map((f) => f.definition),
    AUDIT_TRIGGER_FUNCTIONS,
  );
  compare(
    'The rewrite rules',
    rules.map((r) => r.name),
    [],
  );
  compare('The policies', policies, [tenantPolicy('public.audit_event')]);
  return problems;
}

// ---------------------------------------------------------- sec functions

/** AG-1.16, AG-1.14, AG-1.20, EAX-11: the register equals schema sec, result types included. */
async function secRegisterProblems(db: pg.Client): Promise<string[]> {
  const functions = await rows<{ name: string; returns: string }>(
    db,
    `SELECT p.oid::regprocedure::text AS name, pg_get_function_result(p.oid) AS returns
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'sec' ORDER BY 1`,
  );
  const problems: string[] = [];
  for (const fn of functions) {
    const entry = SEC_FUNCTIONS[fn.name];
    if (entry === undefined) {
      problems.push(
        `${fn.name} is not in ${SEC_FILE}: add it with its result type and one line saying why it must run before the organisation is known. A new cross-organisation read is High until justified (AGENTS.md section 1).`,
      );
    } else if (entry.returns !== fn.returns) {
      problems.push(
        `${fn.name} returns ${fn.returns}, and ${SEC_FILE} says ${entry.returns}: a sec.* function returns the minimum. If the caller needs the new result, update the register in the same PR and say why in the migration header.`,
      );
    }
  }
  const names = functions.map((fn) => fn.name);
  for (const [name, entry] of Object.entries(SEC_FUNCTIONS)) {
    if (!names.includes(name)) {
      problems.push(`${name} is in ${SEC_FILE} and not in schema sec: remove or rename the entry.`);
    }
    if (entry.why.trim().length < 20) {
      problems.push(`${name} has no reason in ${SEC_FILE}: say why it must run as tinnox_definer.`);
    }
  }
  return problems;
}

/** A sec function as the crossOrg rule calls it. */
interface SecCall {
  /** As the register names it. */
  readonly name: string;
  /** Without its schema, as its own refusal names it. */
  readonly short: string;
  /** The types of its arguments, in order. */
  readonly types: readonly string[];
}

function secCalls(db: pg.Client): Promise<SecCall[]> {
  return rows<SecCall & pg.QueryResultRow>(
    db,
    `SELECT p.oid::regprocedure::text AS name, p.proname AS short,
            ARRAY(SELECT format_type(t.type, NULL)
                  FROM unnest(p.proargtypes) WITH ORDINALITY AS t (type, n) ORDER BY t.n) AS types
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'sec' ORDER BY 1`,
  );
}

/**
 * What each call answers, as JSON text, or the SQLSTATE and message it raises, with `org` as the
 * organisation of the transaction (null for none). Each call is undone before the next, whether
 * or not the caller has a transaction open, so a purge removes nothing.
 */
async function secAnswers(
  db: pg.Client,
  org: string | null,
  calls: readonly string[],
): Promise<string[]> {
  await db.query(`DO $probe$
    DECLARE
      call text;
      answer text;
      answers text[] := '{}';
    BEGIN
      SET LOCAL ROLE tinnox_definer;
      PERFORM set_config('app.org_id', ${pg.escapeLiteral(org ?? '')}, true);
      FOREACH call IN ARRAY ARRAY[${calls.map((call) => pg.escapeLiteral(call)).join(', ')}]::text[] LOOP
        BEGIN
          EXECUTE 'SELECT coalesce(jsonb_agg(to_jsonb(t)), ''[]'')::text FROM ' || call || ' AS t' INTO answer;
          RAISE EXCEPTION USING ERRCODE = 'ZZ001', MESSAGE = 'undo';
        EXCEPTION
          WHEN SQLSTATE 'ZZ001' THEN answers := answers || answer;
          WHEN OTHERS THEN answers := answers || (SQLSTATE || ' ' || SQLERRM);
        END;
      END LOOP;
      PERFORM set_config('app.org_id', '', true);
      RESET ROLE;
      PERFORM set_config('catalogue.answers', to_jsonb(answers)::text, false);
    END $probe$`);
  const [read] = await rows<{ answers: string[] }>(
    db,
    "SELECT current_setting('catalogue.answers')::jsonb AS answers",
  );
  return read?.answers ?? [];
}

/**
 * The register's crossOrg flag, first half: false says the function refuses to run without an
 * organisation context, true that it does not. Each is called with no organisation and NULL for
 * every argument. Not seen: a function that refuses an argument before it looks for the
 * organisation, which is reported when it says false and passes when it says true.
 */
async function secContextProblems(db: pg.Client): Promise<string[]> {
  const calls = await secCalls(db);
  const answers = await secAnswers(
    db,
    null,
    calls.map(({ short, types }) => `sec.${short}(${types.map((t) => `NULL::${t}`).join(', ')})`),
  );
  return calls.flatMap(({ name, short }, n) => {
    const entry = SEC_FUNCTIONS[name];
    if (entry === undefined) return [];
    const refuses = answers[n] === `42501 ${short} requires an organisation context`;
    if (refuses === !entry.crossOrg) return [];
    return refuses
      ? [
          `${name} refuses to run without an organisation context, and ${SEC_FILE} says crossOrg: true: say false if it also stays inside that organisation.`,
        ]
      : [
          `${name} did not refuse a call without an organisation context (it gave ${String(answers[n])}), and ${SEC_FILE} says crossOrg: false: raise '${short} requires an organisation context' as insufficient_privilege before anything else, or say crossOrg: true, which is a cross-organisation function and High until justified (AGENTS.md section 1).`,
        ];
  });
}

/** An organisation, and the id of every row it has in a tenant table or in pairing_session. */
interface OrgIds {
  readonly org: TestOrg;
  readonly ids: readonly string[];
}

/** An organisation with a row in every tenant table, and a claim its player has not collected. */
async function fullOrg(name: string): Promise<TestOrg> {
  const org = await createOrg(arrange, name);
  await fillRest(org);
  await asDefiner(
    arrange,
    `INSERT INTO pairing_session
       (code, polling_token_hash, client_key, status, org_id, display_id, claimed_at,
        claimed_by_membership, expires_at)
     VALUES ($1, $2, 'catalogue', 'claimed', $3, $4, now(), $5, now() + interval '1 hour')`,
    [pairingCode(), hash(), org.orgId, org.displayId, org.membershipId],
  );
  return org;
}

async function idsOf(org: TestOrg): Promise<OrgIds> {
  const withId = await rows<{ name: string }>(
    admin,
    `SELECT a.attrelid::regclass::text AS name FROM pg_attribute a
     WHERE a.attname = 'id' AND a.atttypid = 'uuid'::regtype AND NOT a.attisdropped`,
  );
  const named = new Set(withId.map((table) => table.name));
  const tables = [...(await tenantTables(catalogue)), 'public.pairing_session'];
  const found = await rows<{ id: string }>(
    admin,
    tables
      .filter((table) => named.has(table))
      .map((table) => `SELECT id::text FROM ${table} WHERE ${orgColumn(table)} = '${org.orgId}'`)
      .join(' UNION '),
  );
  return { org, ids: found.map((row) => row.id) };
}

/**
 * A value for each argument that is not an id, by type: one that every function marked false
 * takes, so the text is a payment method of sec.licence_grant_paid. A new type is added here.
 */
const SEC_ARGUMENTS: Readonly<Record<string, string>> = {
  text: "'card'",
  integer: '1',
  bigint: '1',
  bytea: "decode('00', 'hex')",
};

/**
 * The flag's second half: a function marked false stays inside the organisation of the context,
 * so nothing another organisation has may change what it answers. Each id argument in turn is
 * given every id `theirs` has, next to the ids `mine` has in the others, and every one is also
 * given the ids of `mine`, so a function that first checks its caller's own row goes on. Three
 * things must hold: the answer is the one an id never issued gets; no answer names an id of
 * `theirs`; and every answer is the same again once one more organisation, with a row in every
 * tenant table and a claimed pairing session, exists. The last is what sees a name, a count or a
 * sum.
 *
 * Not seen, so a reviewer still reads the body of a function marked false:
 * - what the new rows leave as it was: whether any other organisation has such a row, a maximum,
 *   the first few rows, how many rows of anyone are older than one of its own, or a value only a
 *   row unlike fillRest's would show;
 * - a statement these arguments do not reach. Every text is 'card' and every number 1, so
 *   sec.licence_grant_paid stops at a customer nobody has (licence-grant-paid.integration.test.ts
 *   holds its organisation), and sec.pairing_claim at a code nobody has, before it cancels older
 *   claims and revokes the old registration. Of three or more ids all but one are the same, so a
 *   function that needs three different ones never gets them (none of today takes three). A
 *   function that raises on every call is reported; one that always answers with an empty list is
 *   not;
 * - rows of session, pairing_claim_failure, login_state and the player release tables;
 * - a row it changes without its answer showing it.
 */
async function secInsideProblems(
  db: pg.Client,
  register: Readonly<Record<string, SecFunction>> = SEC_FUNCTIONS,
): Promise<string[]> {
  const problems: string[] = [];
  const asked: { name: string; pairs: (readonly [string, string])[]; calls: string[] }[] = [];
  for (const { name, short, types } of await secCalls(db)) {
    if (register[name]?.crossOrg !== false) continue;
    const unknown = types.filter((type) => type !== 'uuid' && !Object.hasOwn(SEC_ARGUMENTS, type));
    if (unknown.length > 0) {
      problems.push(`${name} takes ${unknown.join(', ')}: add a value to SEC_ARGUMENTS (${HERE}).`);
      continue;
    }
    const call = (given: number, id: string, other: string): string =>
      `sec.${short}(${types
        .map((type, n) =>
          type === 'uuid'
            ? `'${n === given ? id : other}'::uuid`
            : `${SEC_ARGUMENTS[type] ?? ''}::${type}`,
        )
        .join(', ')})`;
    const never = randomUUID();
    const places = types.flatMap((type, n) => (type === 'uuid' ? [n] : []));
    const pairs = places.flatMap((given) =>
      (places.length > 1 ? mine.ids : [never]).flatMap((other) =>
        theirs.ids.map((id) => [call(given, id, other), call(given, never, other)] as const),
      ),
    );
    const own = (places.length > 1 ? mine.ids : [never]).flatMap((other) =>
      mine.ids.map((id) => call(places[0] ?? -1, id, other)),
    );
    const calls = [...new Set([...pairs.flat(), ...own])];
    asked.push({ name, pairs, calls });
  }
  const all = asked.flatMap(({ calls }) => calls);
  const ask = async (): Promise<Map<string, string>> => {
    const answers = await secAnswers(db, mine.org.orgId, all);
    return new Map(all.map((call, n) => [call, answers[n] ?? 'no answer']));
  };
  const before = await ask();
  const again = await ask();
  await fullOrg('Catalogue late');
  const after = await ask();
  const remedy = `and ${SEC_FILE} says crossOrg: false: keep every row it reads to the organisation of the context (org_id = v_org, or id = v_org on organization), or say crossOrg: true, which is High until justified (AGENTS.md section 1).`;
  for (const { name, pairs, calls } of asked) {
    const unsteady = calls.find((call) => before.get(call) !== again.get(call));
    if (unsteady !== undefined) {
      problems.push(
        `${name} answered the same call with ${String(before.get(unsteady))} and then ${String(again.get(unsteady))}, so this rule cannot tell what another organisation changes: leave the time or the random value out of its result, or teach secInsideProblems (${HERE}) to leave that field out.`,
      );
      continue;
    }
    // An answer is a JSON list; anything else is the SQLSTATE and message of a refusal.
    if (calls.every((call) => before.get(call)?.startsWith('[') !== true)) {
      problems.push(
        `${name} raised on every call this rule made (${String(before.get(calls.at(-1) ?? ''))}), so the rule saw none of its answers: give SEC_ARGUMENTS (${HERE}) values it takes, and fillRest the row it looks for.`,
      );
      continue;
    }
    const pair = pairs.find(([given, never]) => before.get(given) !== before.get(never));
    if (pair !== undefined) {
      problems.push(
        `${name} answered an id of another organisation with ${String(before.get(pair[0]))} and an id never issued with ${String(before.get(pair[1]))}, ${remedy}`,
      );
    }
    if (calls.some((call) => theirs.ids.some((id) => before.get(call)?.includes(id)))) {
      problems.push(`${name} named an id of another organisation, ${remedy}`);
    }
    const moved = calls.find((call) => before.get(call) !== after.get(call));
    if (moved !== undefined) {
      problems.push(
        `${name} answered ${String(before.get(moved))}, and ${String(after.get(moved))} once one more organisation existed, ${remedy}`,
      );
    }
  }
  return problems;
}

/** AG-1.19: PL/pgSQL bodies are not tracked in pg_depend, so the text is searched. */
async function inviteReaderProblems(db: pg.Client): Promise<string[]> {
  const readers = await rows<{ name: string }>(
    db,
    `SELECT p.oid::regprocedure::text AS name
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'sec' AND p.prokind IN ('f', 'p') AND pg_get_functiondef(p.oid) ~* 'member_invite'
     ORDER BY 1`,
  );
  return readers.map(
    (fn) =>
      `${fn.name} names member_invite: tinnox_definer's rights on that table are for provision-member only, under SET LOCAL ROLE tinnox_definer (AGENTS.md section 1). Read invites as tinnox_app inside withOrg, which the tenant policy keeps to one organisation.`,
  );
}

// ------------------------------------------------------------------ CHECKs

/** `sql` with the content of every string literal removed, so that its operators can be read. */
const withoutLiterals = (sql: string): string => sql.replace(/'(?:[^']|'')*'/g, "''");

/** True when the parenthesis that opens `text` closes at its last character. */
function wrapsWhole(text: string): boolean {
  if (!text.startsWith('(')) return false;
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    if (text[i] === ')') depth -= 1;
    if (depth === 0) return i === text.length - 1;
  }
  return false;
}

/**
 * True when the whole expression of a CHECK, as pg_get_constraintdef prints it, is written
 * `(...) IS TRUE`: a NULL result then counts as false and the row is refused (0008).
 */
function refusesNull(definition: string): boolean {
  const match = /^CHECK \((.*)\)(?: NO INHERIT)?(?: NOT VALID)?$/s.exec(
    withoutLiterals(definition),
  );
  let expression = match?.[1] ?? '';
  while (wrapsWhole(expression)) expression = expression.slice(1, -1);
  if (!expression.endsWith(' IS TRUE')) return false;
  const operand = expression.slice(0, -' IS TRUE'.length);
  return wrapsWhole(operand) || /^[\w."]+$/.test(operand);
}

/** A JSON value taken by key, index or path: NULL when the key is absent. */
const readsJsonPath = (definition: string): boolean =>
  /->|#>|_extract_path|jsonb_path_|_array_element|_object_field/.test(withoutLiterals(definition));

/**
 * Some entries rest on another CHECK (display_content_rect_in_canvas on
 * display_content_rect_all_or_none) and say so only in their `why`, which the test cannot read.
 */
const SEARCH_FOR_DEPENDENTS = `Then search ${CHECKS_FILE} for this constraint's name and re-read every entry whose reason rests on it.`;

/** CX-02: a CHECK that passes on a missing value is either written to refuse it or explained. */
async function checkProblems(db: pg.Client): Promise<string[]> {
  const checks = await rows<{ name: string; definition: string; nullable: string[] }>(
    db,
    `SELECT c.conrelid::regclass::text || '.' || c.conname AS name,
            pg_get_constraintdef(c.oid) AS definition,
            ARRAY(SELECT a.attname::text FROM pg_attribute a
                  WHERE a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey) AND NOT a.attnotnull
                  ORDER BY a.attname) AS nullable
     FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
     WHERE ${OURS} AND c.contype = 'c' AND c.conrelid <> 0 ORDER BY 1`,
  );
  /** What an entry judges: the expression and the columns in it that may be NULL. */
  const judged = (check: { definition: string; nullable: readonly string[] }): string =>
    `${check.definition} over the nullable columns [${[...check.nullable].sort().join(', ')}]`;
  const problems: string[] = [];
  const passing = checks.filter(
    (check) =>
      (check.nullable.length > 0 || readsJsonPath(check.definition)) &&
      !refusesNull(check.definition),
  );
  for (const check of passing) {
    const entry = NULL_PASSING_CHECKS[check.name];
    if (entry === undefined) {
      const reads =
        check.nullable.length > 0
          ? `the nullable column${check.nullable.length > 1 ? 's' : ''} ${check.nullable.join(', ')}`
          : 'a JSON path';
      problems.push(
        `${check.name} reads ${reads} and passes when its expression is NULL: ${check.definition}. If a missing value must be refused, write the CHECK as (...) IS TRUE, as db/migrations/0008_null_safe_checks.sql does. If it may pass, or the expression can never be NULL, add the constraint to ${CHECKS_FILE} with this definition and the nullable columns [${check.nullable.join(', ')}], and say which.`,
      );
    } else if (judged(entry) !== judged(check)) {
      // An entry judges one expression over columns of which some may be NULL. The same name over
      // another expression is not covered by it, and neither is the same expression after
      // ALTER COLUMN ... DROP NOT NULL, which pg_get_constraintdef prints as before.
      problems.push(
        `${check.name} is not the CHECK its entry in ${CHECKS_FILE} was written for: its expression, or which of its columns may be NULL, has changed.\n  now:   ${judged(check)}\n  entry: ${judged(entry)}\n  Re-read the entry: say again whether a missing value passes on purpose or the expression can never be NULL, then update its definition and nullable columns. If a missing value must be refused, write the CHECK as (...) IS TRUE and remove the entry. ${SEARCH_FOR_DEPENDENTS}`,
      );
    }
  }
  const names = passing.map((check) => check.name);
  for (const stale of difference(Object.keys(NULL_PASSING_CHECKS), names)) {
    problems.push(
      `${stale} is in ${CHECKS_FILE} and is no longer a CHECK that passes on NULL over a nullable column or JSON path (dropped, renamed, written IS TRUE, or its columns are NOT NULL now): remove the entry. ${SEARCH_FOR_DEPENDENTS}`,
    );
  }
  return problems;
}

// ------------------------------------------------------ member references

/** RCX-01: nothing a member authorised outlives them unnoticed. */
async function memberReferenceProblems(db: pg.Client): Promise<string[]> {
  const columns = await rows<{ name: string }>(
    db,
    `SELECT c.conrelid::regclass::text || '.' || a.attname AS name
     FROM pg_constraint c
     CROSS JOIN LATERAL unnest(c.conkey, c.confkey) AS k(attnum, refnum)
     JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
     JOIN pg_attribute r ON r.attrelid = c.confrelid AND r.attnum = k.refnum
     WHERE c.contype = 'f' AND c.confrelid = 'public.membership'::regclass AND r.attname = 'id'
     UNION
     SELECT c.oid::regclass::text || '.' || a.attname
     FROM pg_attribute a
     JOIN pg_class c ON c.oid = a.attrelid
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE ${OURS} AND c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped
       AND a.attname ~ 'membership'
     ORDER BY 1`,
  );
  const names = columns.map((column) => column.name);
  return [
    ...difference(names, Object.keys(MEMBER_REFERENCES)).map(
      (name) =>
        `${name} holds a membership id and has no entry in ${MEMBERS_FILE}: say how a removal, a reactivation and a cut-off (sessions_valid_after) end what the column lets happen on the member's behalf (revoked, cut-off, cancelled on removal, or record only), and build that in the same PR.`,
    ),
    ...difference(Object.keys(MEMBER_REFERENCES), names).map(
      (name) =>
        `${name} is in ${MEMBERS_FILE} and is not a member column of the schema: remove the entry.`,
    ),
    ...Object.entries(MEMBER_REFERENCES)
      .filter(([, entry]) => entry.how.trim().length < 20)
      .map(([name]) => `${name} has no "how" in ${MEMBERS_FILE}: say what ends it.`),
  ];
}

// --------------------------------------------------- constraint registry

/** Something a write can violate under a name, as PostgreSQL reports it in the error. */
interface NamedViolation {
  readonly name: string;
  readonly table: string;
  readonly sqlstate: string;
  /** What it is, for the message: "foreign key", "guard of trigger membership_guard", ... */
  readonly what: string;
  /** False for a CHECK: one is registered only when a caller maps it (see NEVER_FILE). */
  readonly mappable: boolean;
}

/** One RAISE of a PL/pgSQL body: its SQLSTATE and the constraint it names, as written. */
interface Raise {
  readonly sqlstate: string;
  /** The text after `CONSTRAINT =`: a quoted name's content, TG_NAME, or another expression. */
  readonly constraint: { readonly literal: string } | { readonly expression: string } | null;
}

/** The condition names our RAISE statements use, and the SQLSTATE each stands for. */
const CONDITIONS: Readonly<Record<string, string>> = {
  check_violation: '23514',
  exclusion_violation: '23P01',
  foreign_key_violation: '23503',
  insufficient_privilege: '42501',
  integrity_constraint_violation: '23000',
  invalid_parameter_value: '22023',
  invalid_transaction_state: '25000',
  not_null_violation: '23502',
  raise_exception: 'P0001',
  restrict_violation: '23001',
  unique_violation: '23505',
};

/**
 * Every PostgreSQL token that can hold a quote, a semicolon or the word RAISE: block and line
 * comments, dollar-quoted strings, E'' strings (backslash escapes), plain strings and quoted
 * identifiers. Read in one pass, in the order they appear: a comment may hold an apostrophe ("a
 * member's role"), a literal two dashes, and E'it\'s' ends at its last quote, not its second.
 */
const TOKENS =
  /\/\*[\s\S]*?\*\/|--[^\n]*|\$([A-Za-z_]\w*)?\$[\s\S]*?\$\1\$|(?<![\w$])[Ee]'(?:[^'\\]|\\[\s\S]|'')*'|'(?:[^']|'')*'|"(?:[^"]|"")*"/g;

/** What a misread quote leaves behind: an unmatched quote or comment mark, outside every token. */
const STRAY = /['"]|\$[A-Za-z_]*\$|\/\*|\*\//;

/**
 * A RAISE statement inside a string, which only a misread quote puts there: every form raisesOf
 * reads, including a condition name (RAISE unique_violation USING ... or RAISE unique_violation;).
 */
const RAISE_IN_STRING =
  /\bRAISE(?:\s+(?:EXCEPTION|SQLSTATE|USING)\b|\s+'|\s+[A-Za-z_]\w*\s+USING\b|\s+[A-Za-z_]\w*\s*;|\s*;)/i;

/**
 * The RAISE statements of a PL/pgSQL body that raise an error (not a notice), or one problem
 * for a form this reader cannot resolve. Each string literal is read whole before the statement
 * is split, so a message may contain a semicolon. The reader fails closed: where it may have
 * misread the quoting, and so missed a RAISE, it says so rather than return fewer guards.
 * It reads with regular expressions: residual RES-31 in docs/security/controls.json.
 */
function raisesOf(body: string): (Raise | { readonly problem: string })[] {
  const literals: string[] = [];
  const found: (Raise | { readonly problem: string })[] = [];
  const unreadable = (what: string): { readonly problem: string } => ({
    problem: `${what}, so this test (${HERE}) may miss a RAISE in it. Write the body with $$ quoting, plain '...' strings ('' for a quote) and unnested comments`,
  });
  const masked = body.replace(TOKENS, (text, tag: string | undefined) => {
    if (text.startsWith('--')) return ' ';
    if (text.startsWith('/*')) {
      // PostgreSQL nests block comments; this reader does not.
      if (text.slice(2).includes('/*')) found.push(unreadable('it has a nested block comment'));
      return ' ';
    }
    if (text.startsWith('"')) return '"_"';
    const content = text.startsWith('$')
      ? text.slice(tag === undefined ? 2 : tag.length + 2, tag === undefined ? -2 : -tag.length - 2)
      : /^[Ee]/.test(text)
        ? text
            .slice(2, -1)
            .replace(/''/g, "'")
            .replace(/\\([\s\S])/g, '$1')
        : text.slice(1, -1).replace(/''/g, "'");
    if (RAISE_IN_STRING.test(content)) {
      found.push(unreadable(`a string holds a RAISE statement (${content.trim().slice(0, 60)})`));
    }
    return `'${literals.push(content) - 1}'`;
  });
  const stray = STRAY.exec(masked.replace(/'\d+'|"_"/g, ''))?.[0];
  if (stray !== undefined) found.push(unreadable(`a ${stray} is left unmatched`));
  const literal = (token: string): string | null => {
    const index = /^'(\d+)'$/.exec(token)?.[1];
    return index === undefined ? null : (literals[Number(index)] ?? null);
  };
  const unmasked = (text: string): string =>
    text.replace(/'(\d+)'/g, (_, index: string) => `'${literals[Number(index)] ?? ''}'`);
  const sqlstateOf = (token: string): string | { readonly problem: string } => {
    const text = literal(token) ?? token;
    if (/^[0-9A-Z]{5}$/.test(text)) return text;
    return (
      CONDITIONS[text.toLowerCase()] ?? {
        problem: `condition name ${text} is not in CONDITIONS (${HERE}): add it with its SQLSTATE`,
      }
    );
  };
  for (const match of masked.matchAll(/\bRAISE\b([^;]*);/gi)) {
    let rest = (match[1] ?? '').trim();
    if (rest === '' || /^(DEBUG|LOG|INFO|NOTICE|WARNING)\b/i.test(rest)) continue;
    rest = rest.replace(/^EXCEPTION\b\s*/i, '');
    const [head = '', using = ''] = rest.split(/\bUSING\b/i);
    // RAISE [EXCEPTION] condition_name | SQLSTATE 'xxxxx' | 'format', ... [USING ...]
    const named = /^(?:SQLSTATE\s+('\d+')|([A-Za-z_]\w*))/i.exec(head.trim());
    let sqlstate: string | { readonly problem: string } =
      named?.[1] !== undefined || named?.[2] !== undefined
        ? sqlstateOf(named[1] ?? named[2] ?? '')
        : 'P0001';
    const errcode = /\bERRCODE\s*(?::=|=)\s*('\d+'|[A-Za-z_]\w*)/i.exec(using)?.[1];
    if (errcode !== undefined) sqlstate = sqlstateOf(errcode);
    if (typeof sqlstate !== 'string') {
      found.push(sqlstate);
      continue;
    }
    // The option's expression runs to the next option, or to the end of the statement.
    const constraint =
      /\bCONSTRAINT\s*(?::=|=)\s*([\s\S]+?)\s*(?=,\s*[A-Za-z_]+\s*(?::=|=)|$)/i.exec(using)?.[1];
    const text = constraint === undefined ? null : literal(constraint);
    found.push({
      sqlstate,
      constraint:
        constraint === undefined
          ? null
          : text !== null
            ? { literal: text }
            : { expression: unmasked(constraint) },
    });
  }
  return found;
}

/**
 * Every named thing a write can violate, from the catalogue: foreign keys, unique and primary
 * keys, exclusion constraints, CHECKs, unique indexes that back no constraint, and the names
 * PL/pgSQL guards raise with `USING CONSTRAINT` (not in pg_constraint, so read from the function
 * bodies, the trigger's own name where a body says TG_NAME). Also the functions that raise an
 * integrity violation with no name, and the RAISE forms this file cannot read.
 */
async function readNamedViolations(db: pg.Client): Promise<{
  violations: NamedViolation[];
  unnamed: { fn: string; sqlstates: string[] }[];
  problems: string[];
}> {
  const constraints = await rows<{ name: string; table: string; type: string }>(
    db,
    `SELECT c.conname::text AS name, c.conrelid::regclass::text AS table, c.contype::text AS type
     FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
     WHERE ${OURS} AND c.contype IN ('f', 'u', 'p', 'x', 'c') AND c.conrelid <> 0
       AND c.conrelid <> 'public.schema_migrations'::regclass
     UNION ALL
     SELECT ic.relname::text, i.indrelid::regclass::text, 'i'
     FROM pg_index i
     JOIN pg_class ic ON ic.oid = i.indexrelid
     JOIN pg_namespace n ON n.oid = ic.relnamespace
     WHERE ${OURS} AND i.indisunique
       AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid = i.indexrelid)
     ORDER BY 1, 2`,
  );
  const kinds: Readonly<Record<string, { sqlstate: string; what: string }>> = {
    f: { sqlstate: '23503', what: 'foreign key' },
    u: { sqlstate: '23505', what: 'unique key' },
    p: { sqlstate: '23505', what: 'primary key' },
    i: { sqlstate: '23505', what: 'unique index' },
    x: { sqlstate: '23P01', what: 'exclusion constraint' },
    c: { sqlstate: '23514', what: 'CHECK' },
  };
  const violations: NamedViolation[] = constraints.map((c) => ({
    name: c.name,
    table: c.table,
    sqlstate: kinds[c.type]?.sqlstate ?? `unknown contype ${c.type}`,
    what: kinds[c.type]?.what ?? c.type,
    mappable: c.type !== 'c',
  }));

  const functions = await rows<{
    fn: string;
    body: string;
    triggers: string[];
    tables: string[];
  }>(
    db,
    `SELECT p.oid::regprocedure::text AS fn, p.prosrc AS body,
            ARRAY(SELECT t.tgname::text FROM pg_trigger t
                  WHERE t.tgfoid = p.oid AND NOT t.tgisinternal ORDER BY t.tgname, t.tgrelid) AS triggers,
            ARRAY(SELECT t.tgrelid::regclass::text FROM pg_trigger t
                  WHERE t.tgfoid = p.oid AND NOT t.tgisinternal ORDER BY t.tgname, t.tgrelid) AS tables
     FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
     JOIN pg_language l ON l.oid = p.prolang
     WHERE ${OURS} AND l.lanname = 'plpgsql' ORDER BY 1`,
  );
  const unnamed: { fn: string; sqlstates: string[] }[] = [];
  const problems: string[] = [];
  for (const { fn, body, triggers, tables } of functions) {
    const fires = triggers.map((trigger, i) => ({ trigger, table: tables[i] ?? '' }));
    const unnamedHere = new Set<string>();
    for (const raise of raisesOf(body)) {
      if ('problem' in raise) {
        problems.push(`${fn}: ${raise.problem}.`);
        continue;
      }
      // Only an integrity violation carries a constraint a caller reads (classifyDbError).
      if (!raise.sqlstate.startsWith('23')) continue;
      if (raise.constraint === null) {
        unnamedHere.add(raise.sqlstate);
      } else if ('literal' in raise.constraint) {
        const name = raise.constraint.literal;
        for (const { trigger, table } of fires.length > 0 ? fires : [{ trigger: '', table: fn }]) {
          violations.push({
            name,
            table,
            sqlstate: raise.sqlstate,
            what: trigger === '' ? `guard raised by ${fn}` : `guard of trigger ${trigger}`,
            mappable: true,
          });
        }
      } else if (/^TG_NAME$/i.test(raise.constraint.expression)) {
        for (const { trigger, table } of fires) {
          violations.push({
            name: trigger,
            table,
            sqlstate: raise.sqlstate,
            what: `guard of trigger ${trigger}`,
            mappable: true,
          });
        }
      } else {
        problems.push(
          `${fn} raises ${raise.sqlstate} with CONSTRAINT = ${raise.constraint.expression}, which this test cannot resolve to a name. Write the name as a string literal, or TG_NAME, so that the registry (${REGISTRY_FILE}) can be compared with it.`,
        );
      }
    }
    if (unnamedHere.size > 0) unnamed.push({ fn, sqlstates: [...unnamedHere].sort() });
  }
  // One RAISE per path of a guard, often several with the same name: one entry each.
  const seen = new Set<string>();
  const unique = violations.filter((v) => {
    const key = `${v.name}|${v.table}|${v.sqlstate}`;
    return seen.has(key) ? false : (seen.add(key), true);
  });
  return { violations: unique, unnamed, problems };
}

/** U-9: the registry, the never-mapped register and the schema name the same things. */
async function constraintRegistryProblems(db: pg.Client): Promise<string[]> {
  const { violations, unnamed, problems } = await readNamedViolations(db);
  const label = (v: NamedViolation): string => `${v.what} of ${v.table}, ${v.sqlstate}`;
  const registry: Readonly<Record<string, ConstraintEntry>> = CONSTRAINTS;

  for (const [name, entry] of Object.entries(registry)) {
    const found = violations.filter((v) => v.name === name);
    const registered = `${name} (${entry.table}, ${entry.sqlstate})`;
    if (found.length === 0) {
      problems.push(
        `${registered} is in the registry (${REGISTRY_FILE}) and is not a constraint, unique index or guard of the schema: remove the entry and every mapping of it, or correct the name.`,
      );
    } else if (found.length > 1) {
      problems.push(
        `${name} names ${found.length} things (${found.map(label).join('; ')}): an error carries the name alone, so a caller cannot tell them apart. Rename one in a new migration.`,
      );
    } else if (
      found[0] !== undefined &&
      (found[0].table !== entry.table || found[0].sqlstate !== entry.sqlstate)
    ) {
      problems.push(
        `${registered} in the registry (${REGISTRY_FILE}) is a ${label(found[0])} in the schema: correct the entry, and re-read what the routes that map it answer.`,
      );
    }
    // Own keys only, as isConstraintName: a schema object named toString is no entry.
    if (Object.hasOwn(NEVER_MAPPED, name)) {
      problems.push(
        `${name} is in both the registry (${REGISTRY_FILE}) and ${NEVER_FILE}: a name is mapped or never mapped. Remove one entry.`,
      );
    }
  }

  const mappable = [...new Set(violations.filter((v) => v.mappable).map((v) => v.name))];
  for (const name of mappable) {
    if (Object.hasOwn(registry, name) || Object.hasOwn(NEVER_MAPPED, name)) continue;
    const of = violations
      .filter((v) => v.name === name)
      .map(label)
      .join('; ');
    problems.push(
      `${name} (${of}) is in neither the registry nor ${NEVER_FILE}. If a route answers its violation, add it to CONSTRAINTS in ${REGISTRY_FILE} with its SQLSTATE, table and meaning; if no write of ours can trip it, add it to NEVER_MAPPED with the reason. Unmapped, it stays a 500.`,
    );
  }
  for (const [name, why] of Object.entries(NEVER_MAPPED)) {
    if (!mappable.includes(name)) {
      problems.push(
        `${name} is in ${NEVER_FILE} and is not a foreign key, unique or primary key, exclusion constraint, unique index or named guard of the schema: remove the entry.`,
      );
    }
    if (why.trim().length < 20) {
      problems.push(`${name} has no reason in ${NEVER_FILE}: say why no write maps it.`);
    }
  }

  const unnamedFns = unnamed.map((u) => u.fn);
  for (const { fn, sqlstates } of unnamed) {
    if (!Object.hasOwn(UNNAMED_GUARDS, fn)) {
      problems.push(
        `${fn} raises ${sqlstates.join(', ')} and names no constraint, so no caller can tell its refusal from any other. Add CONSTRAINT = '<name>' (or TG_NAME) to the RAISE in a new migration and register the name, or add the function to UNNAMED_GUARDS in ${NEVER_FILE} with the reason it is a 500.`,
      );
    }
  }
  for (const [fn, why] of Object.entries(UNNAMED_GUARDS)) {
    if (!unnamedFns.includes(fn)) {
      problems.push(
        `${fn} is in UNNAMED_GUARDS (${NEVER_FILE}) and raises no unnamed integrity violation: remove the entry.`,
      );
    }
    if (why.trim().length < 20) {
      problems.push(`${fn} has no reason in ${NEVER_FILE}: say why its refusal is a 500.`);
    }
  }
  return problems;
}

// ------------------------------------------------------------------ tests

describe('the three roles', () => {
  it('have exactly the attributes of infra/postgres/init/01-roles.sh (AG-1.1, AG-1.11)', async () => {
    expect(
      await roleAttributes(catalogue),
      'Roles are created and altered only in infra/postgres/init/01-roles.sh, never in a migration. If the script changed on purpose, change ROLES in this file with it.',
    ).toEqual(ROLES);
  });

  it('have one membership between them, read from both sides (AG-1.5, D4, SEC-6)', async () => {
    expect(
      await roleMemberships(catalogue),
      'The only membership is tinnox_migrator in tinnox_definer, with SET and without INHERIT or ADMIN. A tinnox_ role is granted to nobody else, and tinnox_app and tinnox_definer are members of nothing: revoke the membership.',
    ).toEqual(MEMBERSHIPS);
  });
});

describe('ownership', () => {
  it('tinnox_app owns nothing, tinnox_definer only the functions in sec, tinnox_migrator the rest (AG-1.4, AG-1.8, AG-1.12)', async () => {
    expect(await ownershipProblems(catalogue)).toEqual([]);
  });
});

describe('[B4] grants', () => {
  it('equal catalogue/grants.json, privilege by privilege (AG-1.6, AG-1.18, SCR-27)', async () => {
    expect(snapshotProblems(await readPrivileges(catalogue), readSnapshot())).toEqual([]);
  });

  it('every grant to tinnox_definer carries its reason (SCR-27)', () => {
    expect(reasonProblems(readSnapshot())).toEqual([]);
  });

  it('stay inside the limits no snapshot edit can move: nothing for PUBLIC, no grant option, append-only audit_event (AG-1.5, AG-1.7, AG-3.6)', async () => {
    const privileges = await readPrivileges(catalogue);
    expect(grantLimitProblems(privileges)).toEqual([]);
    // Not vacuous: the reader found the grants that the limits were tested on.
    expect(privileges.length).toBeGreaterThan(100);
  });
});

/** One row in each of the tenant tables that `createOrg` leaves empty. */
async function fillRest(org: TestOrg): Promise<void> {
  const registrationId = randomUUID();
  await arrange.query('BEGIN');
  try {
    await arrange.query("SELECT set_config('app.org_id', $1, true)", [org.orgId]);
    await arrange.query(
      'INSERT INTO player_registration (id, org_id, display_id, token_hash) VALUES ($1, $2, $3, $4)',
      [registrationId, org.orgId, org.displayId, randomBytes(32)],
    );
    await arrange.query(
      `INSERT INTO heartbeat_log (org_id, display_id, registration_id, seq, accepted, payload)
       VALUES ($1, $2, $3, 1, true, '{}')`,
      [org.orgId, org.displayId, registrationId],
    );
    await arrange.query(
      `INSERT INTO member_invite (org_id, role, name, email, invited_by, expires_at)
       VALUES ($1, 'viewer', 'Catalogue invitee', $2, $3, now() + interval '7 days')`,
      [org.orgId, `invitee-${org.orgId}@example.com`, org.membershipId],
    );
    await arrange.query(
      'INSERT INTO display_alert (display_id, org_id, offline_since) VALUES ($1, $2, now())',
      [org.displayId, org.orgId],
    );
    await arrange.query(
      `INSERT INTO display_update (display_id, org_id, product, channel)
       VALUES ($1, $2, 'player-device-linux', 'catalogue')`,
      [org.displayId, org.orgId],
    );
    await arrange.query(
      `INSERT INTO alert_recipient (org_id, email, created_by, confirm_token_hash, confirm_expires_at)
       VALUES ($1, $2, $3, $4, now() + interval '7 days')`,
      [org.orgId, `alerts-${org.orgId}@example.com`, org.membershipId, randomBytes(32)],
    );
    const emergencyId = randomUUID();
    await arrange.query(
      `INSERT INTO emergency_message
         (id, org_id, severity, heading, body, scope, created_by, expires_at, idempotency_key)
       VALUES ($1, $2, 'notice', 'Catalogue', '', 'screens', $3, now() + interval '1 hour', $4)`,
      [emergencyId, org.orgId, org.membershipId, `catalogue-${emergencyId}`],
    );
    await arrange.query(
      'INSERT INTO emergency_target (emergency_id, display_id, org_id) VALUES ($1, $2, $3)',
      [emergencyId, org.displayId, org.orgId],
    );
    await arrange.query(
      'INSERT INTO emergency_delivery (emergency_id, display_id, org_id) VALUES ($1, $2, $3)',
      [emergencyId, org.displayId, org.orgId],
    );
    const batch = await arrange.query<{ id: string }>(
      `INSERT INTO play_batch
         (org_id, display_id, registration_id, batch_id, sent_at, records, dropped, lost)
       VALUES ($1, $2, $3, gen_random_uuid(), now(), 1, 0, 0) RETURNING id`,
      [org.orgId, org.displayId, registrationId],
    );
    await arrange.query(
      `INSERT INTO play_record
         (org_id, display_id, batch, publication_id, item_index, zone, media_id, ended_at,
          duration_ms, plays, end_reason, obscured, clock, time_uncertain, evidence_type)
       VALUES ($1, $2, $3, $4, 0, 0, $5, now(), 10000, 1, 'completed', 'none', 'server', false, 'logged')`,
      [org.orgId, org.displayId, batch.rows[0]?.id, org.publicationId, org.mediaId],
    );
    // A licence, as TINNOX's staff tool writes one: as the migrator inside the organisation.
    await arrange.query(
      `INSERT INTO licence_grant
         (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref,
          created_by)
       VALUES ($1, $2, 'essential', 1, now(), now() + interval '1 year', 'pilot',
               'CATALOGUE-1', 'catalogue.test')`,
      [org.orgId, licenceNumber()],
    );
    // A licence contact and a licence notice (0035): the staff tool records the contact and the
    // notice job writes the notice, so the migrator writes both inside the organisation.
    await arrange.query('INSERT INTO licence_contact (org_id, email) VALUES ($1, $2)', [
      org.orgId,
      `licence-${org.orgId}@example.com`,
    ]);
    await arrange.query(
      `INSERT INTO licence_notice (org_id, kind, about, first_attempt_at, last_attempt_at, attempts)
       VALUES ($1, 'ending_60', now(), now(), now(), 1)`,
      [org.orgId],
    );
    // An offer and a Stripe customer (0043): the staff tool writes both, as the migrator inside
    // the organisation.
    await arrange.query(
      `INSERT INTO licence_offer
         (org_id, plan, screens, interval, amount_cents, currency, bank_transfer, request_ref,
          created_by)
       VALUES ($1, 'essential', 1, 'month', 4400, 'aud', false, 'CATALOGUE-1', 'catalogue.test')`,
      [org.orgId],
    );
    await arrange.query(
      'INSERT INTO billing_account (org_id, stripe_customer_id) VALUES ($1, $2)',
      [org.orgId, `cus_${org.orgId.replaceAll('-', '')}`],
    );
    // A wayfinding map with a published version, a link, a closure and a day of opens (0027).
    // No route writes them yet (steps 2.2 and 2.3) and tinnox_app may not write a closure at
    // all, so the migrator writes all five inside the organisation.
    const map = await arrange.query<{ id: string }>(
      `INSERT INTO wayfinding_map (org_id, name, public_title)
       VALUES ($1, 'Catalogue map', 'Catalogue map') RETURNING id`,
      [org.orgId],
    );
    const mapId = map.rows[0]?.id;
    const version = await arrange.query<{ id: string }>(
      `INSERT INTO wayfinding_map_version
         (org_id, map_id, document, checker_version, warning_codes, imported_by,
          public_document, published_by, published_at, publish_confirmation)
       VALUES ($1, $2, convert_to('{}', 'UTF8'), 1, '{}', $3,
               convert_to('{}', 'UTF8'), $3, now(), 'public_and_safe_1') RETURNING id`,
      [org.orgId, mapId, org.membershipId],
    );
    await arrange.query('UPDATE wayfinding_map SET published_version_id = $2 WHERE id = $1', [
      mapId,
      version.rows[0]?.id,
    ]);
    const link = await arrange.query<{ id: string }>(
      `INSERT INTO wayfinding_link (org_id, map_id, label, token, created_by)
       VALUES ($1, $2, 'Catalogue screen', $3, $4) RETURNING id`,
      [org.orgId, mapId, randomBytes(32).toString('base64url'), org.membershipId],
    );
    await arrange.query(
      `INSERT INTO wayfinding_closure
         (org_id, map_id, path_refs, connector_refs, reason, starts_at, ends_at, created_by)
       VALUES ($1, $2, '{p-1}', '{}', 'works', now(), now() + interval '1 day', $3)`,
      [org.orgId, mapId, org.membershipId],
    );
    await arrange.query(
      `INSERT INTO wayfinding_link_day (link_id, day, org_id, opens)
       VALUES ($1, current_date, $2, 1)`,
      [link.rows[0]?.id, org.orgId],
    );
    // A version 7 publication of that version with its map row (0030), as the push writes
    // them: in one transaction, the manifest carrying the stored document's size and hash.
    const publicationId = randomUUID();
    await arrange.query(
      `INSERT INTO publication (id, org_id, display_id, playlist_id, manifest, idempotency_key, created_by)
       SELECT $1::uuid, $2, $3::uuid, $4,
              jsonb_build_object(
                'schemaVersion', 7, 'publicationId', $1::uuid::text, 'displayId', $3::uuid::text,
                'assets', jsonb_build_array(jsonb_build_object(
                  'kind', 'wayfinding',
                  'map', jsonb_build_object(
                    'assetId', v.id::text, 'bytes', v.public_bytes,
                    'sha256', encode(v.public_sha256, 'hex'))))),
              $5, $6
       FROM wayfinding_map_version v WHERE v.id = $7`,
      [
        publicationId,
        org.orgId,
        org.displayId,
        org.playlistId,
        `catalogue-${publicationId}`,
        org.membershipId,
        version.rows[0]?.id,
      ],
    );
    await arrange.query(
      `INSERT INTO publication_map_asset (publication_id, position, org_id, map_version_id)
       VALUES ($1, 0, $2, $3)`,
      [publicationId, org.orgId, version.rows[0]?.id],
    );
    await arrange.query('COMMIT');
  } catch (error) {
    await arrange.query('ROLLBACK');
    throw error;
  }
}

describe('[B4] tenant tables', () => {
  let a: TestOrg;
  let b: TestOrg;

  beforeAll(async () => {
    a = await createOrg(arrange, 'Catalogue A');
    b = await createOrg(arrange, 'Catalogue B');
    await fillRest(a);
    await fillRest(b);
  });

  it('have forced row-level security and exactly one policy, for ALL, on app_org_id() (AG-2.5)', async () => {
    expect(await policyProblems(catalogue)).toEqual([]);
  });

  it('are exactly the tables the runtime role can read (AG-2.8)', async () => {
    // tests/integration/cross-org.test.ts derives its list this way, as tinnox_app.
    const readable = (await readPrivileges(catalogue))
      .filter((p) => p.grantee === 'tinnox_app' && /^SELECT( \(|$)/.test(p.privilege))
      .map((p) => p.object.replace(/^table /, ''));
    expect(
      [...new Set(readable)].sort(),
      `A tenant table gives tinnox_app SELECT in its migration; a table tinnox_app must not read is listed in NOT_TENANT (${HERE}) and gets no grant.`,
    ).toEqual((await tenantTables(catalogue)).sort());
  });

  it('show an organisation its own rows only, in every one of them, and nothing without a context (AG-2.5, AG-2.8)', async () => {
    const tables = await tenantTables(catalogue);
    expect(tables).toContain('public.organization');
    // No WHERE clause below: only the policies decide what comes back.
    for (const table of tables) {
      const none = await pool.query(`SELECT ${orgColumn(table)} FROM ${table}`);
      expect(none.rowCount, `${table} without a context`).toBe(0);
    }
    for (const [mine, theirs] of [
      [a, b],
      [b, a],
    ] as const) {
      await withOrg(pool, mine.orgId, async (tx) => {
        for (const table of tables) {
          const found = await tx.query<{ org: string }>(
            `SELECT ${orgColumn(table)} AS org FROM ${table}`,
          );
          expect(
            found.rows.length,
            `${table} has no row for a test organisation, so this loop proves nothing about it: add one to createOrg (packages/db/test/support.ts) or to fillRest (${HERE})`,
          ).toBeGreaterThan(0);
          expect(
            found.rows.filter((row) => row.org !== mine.orgId),
            `${table} for ${mine.orgId}, next to ${theirs.orgId}`,
          ).toEqual([]);
        }
      });
    }
  });

  it('are referenced with the organisation in the key (AG-2.6, EAX-11)', async () => {
    expect(await foreignKeyProblems(catalogue)).toEqual([]);
  });
});

describe('audit_event', () => {
  it('has exactly its two triggers, their function bodies, its one policy and no rule (AG-3.6, AG-3.7, CHK-2)', async () => {
    expect(await auditProblems(catalogue)).toEqual([]);
  });
});

describe('the sec functions', () => {
  it('equal the register, result types included (AG-1.16, AG-1.14, AG-1.20, EAX-11)', async () => {
    expect(await secRegisterProblems(catalogue)).toEqual([]);
  });

  it('are SECURITY DEFINER, owned by tinnox_definer, pin their search_path and are executable by tinnox_app alone (AG-1.13, AG-1.15, EAX-12)', async () => {
    const facts = await readSchemaFacts(catalogue);
    expect(secFunctionProblems(facts)).toEqual([]);
    // Not vacuous: the runner's reader found every function of the register, under its name.
    expect(facts.secFunctions.map((fn) => fn.name).sort()).toEqual(
      Object.keys(SEC_FUNCTIONS).sort(),
    );
  });

  it('refuse to run without an organisation context when the register says crossOrg: false, and only then', async () => {
    expect(await secContextProblems(catalogue)).toEqual([]);
  });

  it("answer another organisation's id like an id never issued, name none of its ids and answer the same when one more organisation exists, when the register says crossOrg: false", async () => {
    expect(await secInsideProblems(catalogue)).toEqual([]);
  });

  it('never name member_invite (AG-1.19)', async () => {
    expect(await inviteReaderProblems(catalogue)).toEqual([]);
  });
});

describe('the invariants the migration runner enforces on every database (plan section 3.3)', () => {
  it('all hold after the migrations: the list runMigrations checks before each COMMIT (EAX-12)', async () => {
    const facts = await readSchemaFacts(catalogue);
    expect(schemaInvariantProblems(facts)).toEqual([]);
    expect(facts.appOrgIdFunctions).toHaveLength(1);
    // Not vacuous: the reader found the tables, and the runner's own table is not one of them.
    expect(facts.tables.length).toBeGreaterThan(20);
    expect(facts.tables.map((table) => table.name)).not.toContain('public.schema_migrations');
  });

  it('no trigger is left disabled', async () => {
    expect(triggerProblems(await readSchemaFacts(catalogue))).toEqual([]);
  });

  it('refuses to read with another search_path, which would print names without their schema', async () => {
    const reader = await migratorClient();
    try {
      await expect(readSchemaFacts(reader)).rejects.toThrow(
        /readSchemaFacts needs search_path = pg_catalog/,
      );
    } finally {
      await reader.end();
    }
  });
});

describe('CHECK constraints', () => {
  it('over a nullable column or a JSON path refuse NULL or are registered (CX-02)', async () => {
    expect(await checkProblems(catalogue)).toEqual([]);
  });

  it('are read as PostgreSQL prints them: IS TRUE over the whole expression only', () => {
    expect(refusesNull("CHECK ((((a = 'x'::text) AND (b > 0)) IS TRUE))")).toBe(true);
    expect(refusesNull('CHECK ((ok IS TRUE)) NOT VALID')).toBe(true);
    expect(refusesNull('CHECK (((a IS TRUE) OR (b > 0)))')).toBe(false);
    expect(refusesNull('CHECK (((a > 0) OR (b IS TRUE)))')).toBe(false);
    expect(refusesNull("CHECK ((note <> '(x) IS TRUE'::text))")).toBe(false);
    expect(readsJsonPath("CHECK (((manifest ->> 'a'::text) = 'b'::text))")).toBe(true);
    expect(readsJsonPath("CHECK ((note <> '->'::text))")).toBe(false);
  });
});

describe('columns that hold a member id', () => {
  it('each say how a removal, a reactivation and a cut-off close them (RCX-01, D22)', async () => {
    expect(await memberReferenceProblems(catalogue)).toEqual([]);
  });
});

describe('the constraint registry (U-9, step 25)', () => {
  it('equals the schema: every registered name exists with its table and SQLSTATE, and every other key, index and guard is never mapped with its reason', async () => {
    expect(await constraintRegistryProblems(catalogue)).toEqual([]);
  });

  it('reads the guard names from the function bodies (not vacuous)', async () => {
    const { violations, unnamed } = await readNamedViolations(catalogue);
    const guards = violations.filter((v) => v.what.startsWith('guard')).map((v) => v.name);
    // A literal name (0013) and a TG_NAME one (0009, 0011), and a guard that names none (0001).
    expect(guards).toEqual(
      expect.arrayContaining([
        'membership_last_owner',
        'member_invite_guard',
        'schedule_default_playlist_guard',
        'schedule_event_playlist_guard',
        'layout_zone_playlist_guard',
      ]),
    );
    expect(unnamed.map((u) => u.fn)).toContain('public.reject_change()');
    // Unique indexes, which pg_constraint does not list.
    expect(violations.map((v) => v.name)).toContain('tag_org_scope_name_key');
  });

  it('reads a RAISE as PL/pgSQL does: ERRCODE by name or code, CONSTRAINT as a literal or TG_NAME', () => {
    const unknownCondition: unknown = expect.stringMatching(
      /^condition name restrict_violaton is not in CONDITIONS/,
    );
    expect(
      raisesOf(`BEGIN
        RAISE NOTICE 'skipped; not an error' USING ERRCODE = 'unique_violation';
        -- a member's comment, /* and */ a block one: RAISE 'not a statement';
        RAISE EXCEPTION 'a; b -- c' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'x_guard';
        RAISE EXCEPTION 'c' USING ERRCODE = '23505', CONSTRAINT = TG_NAME; -- RAISE 'no';
        RAISE unique_violation USING MESSAGE = 'd';
        RAISE 'e %', v;
        RAISE EXCEPTION 'f' USING ERRCODE = 'restrict_violaton';
        RAISE EXCEPTION 'g' USING CONSTRAINT = v_name, ERRCODE = 'check_violation';
        RAISE;
      END`),
    ).toEqual([
      { sqlstate: '23001', constraint: { literal: 'x_guard' } },
      { sqlstate: '23505', constraint: { expression: 'TG_NAME' } },
      { sqlstate: '23505', constraint: null },
      { sqlstate: 'P0001', constraint: null },
      { problem: unknownCondition },
      { sqlstate: '23514', constraint: { expression: 'v_name' } },
    ]);
  });

  it("reads E'' strings, dollar quotes and quoted identifiers whole, so a RAISE after one is not lost", () => {
    expect(
      raisesOf(`DECLARE v text := E'it\\'s here; RAISE'; w text := $q$it's; 'x$q$; "it's" int;
      BEGIN
        RAISE EXCEPTION 'probe' USING ERRCODE = 'unique_violation', CONSTRAINT = 'probe_hidden_key';
        RAISE EXCEPTION 'p2' USING ERRCODE = 'foreign_key_violation', CONSTRAINT = $n$probe_fk$n$;
      END`),
    ).toEqual([
      { sqlstate: '23505', constraint: { literal: 'probe_hidden_key' } },
      { sqlstate: '23503', constraint: { literal: 'probe_fk' } },
    ]);
  });

  it('fails closed: a body it may have misread is a problem, not fewer guards (U-9, RES-31)', () => {
    const misread: unknown = expect.stringMatching(/may miss a RAISE in it\. Write the body with/);
    // A quoting form the reader does not know (a backslash escape outside E''), which swallows
    // the RAISE into a string.
    expect(
      raisesOf(`BEGIN v := 'it\\'s here'; RAISE EXCEPTION 'p' USING CONSTRAINT = 'k'; END`),
    ).toEqual(expect.arrayContaining([{ problem: misread }]));
    // An identifier with a $ in it (v$x$) read as a dollar quote, which swallows a RAISE in the
    // condition-name form, with USING or bare.
    for (const raise of [
      `RAISE unique_violation USING CONSTRAINT = 'k'`,
      'RAISE unique_violation',
    ]) {
      expect(raisesOf(`DECLARE v$x$ int; BEGIN ${raise}; y$x$ := 1; END`)).toEqual(
        expect.arrayContaining([{ problem: misread }]),
      );
    }
    // A quote left unmatched, and a nested block comment.
    expect(raisesOf(`BEGIN v := 'a; END`)).toEqual([{ problem: misread }]);
    expect(raisesOf(`BEGIN /* a /* b */ RAISE 'c'; */ END`)).toEqual(
      expect.arrayContaining([{ problem: misread }]),
    );
  });
});

describe('each rule fails when its subject is wrong (every change is rolled back)', () => {
  /** Runs the statements as the superuser, reads, and rolls everything back. */
  async function broken<T>(
    statements: readonly string[],
    read: (db: pg.Client) => Promise<T>,
  ): Promise<T> {
    await admin.query('BEGIN');
    try {
      for (const statement of statements) await admin.query(statement);
      return await read(admin);
    } finally {
      await admin.query('ROLLBACK');
    }
  }
  /**
   * What the statements broke: the sentences of the broken schema that the schema as migrated
   * does not give. When a snapshot or register is behind the migrations, its own rule above
   * fails and the cases here still pass, so one cause shows as one failure.
   */
  async function caused(
    statements: readonly string[],
    rule: (db: pg.Client) => Promise<string[]>,
  ): Promise<string[]> {
    const asMigrated = await rule(admin);
    return difference(await broken(statements, rule), asMigrated);
  }
  const privilegeProblems = async (db: pg.Client): Promise<string[]> => {
    const privileges = await readPrivileges(db);
    return [...snapshotProblems(privileges, readSnapshot()), ...grantLimitProblems(privileges)];
  };
  const asDefiner = (...statements: string[]): string[] => [
    'SET LOCAL ROLE tinnox_definer',
    ...statements,
    'RESET ROLE',
  ];

  it('a role attribute, and a membership on either side (SEC-6)', async () => {
    expect(await broken(['ALTER ROLE tinnox_app BYPASSRLS'], roleAttributes)).not.toEqual(ROLES);
    const asMigrated = (await roleMemberships(admin)).length;
    for (const grant of [
      'GRANT tinnox_definer TO tinnox_app',
      // The step 5a case filtered on the member only and missed these two.
      'GRANT pg_read_all_data TO tinnox_definer',
      'CREATE ROLE catalogue_probe; GRANT tinnox_app TO catalogue_probe',
    ]) {
      expect(await broken([grant], roleMemberships), grant).toHaveLength(asMigrated + 1);
    }
  });

  it('ownership', async () => {
    const cases: [string[], RegExp[]][] = [
      [
        ['ALTER TABLE public.media_tag OWNER TO tinnox_app'],
        [
          /^tinnox_app owns table public\.media_tag: the runtime role owns nothing/,
          /^relation public\.media_tag is owned by tinnox_app, not tinnox_migrator/,
        ],
      ],
      [
        asDefiner('CREATE TABLE sec.probe (id integer)'),
        [
          /^tinnox_definer owns table sec\.probe: it owns only the functions in schema sec/,
          /^relation sec\.probe is owned by tinnox_definer, not tinnox_migrator/,
        ],
      ],
      [
        [
          'CREATE FUNCTION public.probe() RETURNS integer LANGUAGE sql SECURITY DEFINER AS $$ SELECT 1 $$',
          'ALTER FUNCTION public.probe() OWNER TO tinnox_migrator',
        ],
        [/^public\.probe\(\) is SECURITY DEFINER outside schema sec/],
      ],
      [
        ['ALTER FUNCTION public.app_org_id() OWNER TO postgres'],
        [/^function public\.app_org_id\(\) is owned by postgres, not tinnox_migrator/],
      ],
      [['CREATE SCHEMA probe AUTHORIZATION tinnox_migrator'], [/^schema probe is new/]],
    ];
    for (const [statements, messages] of cases) {
      expect(await broken(statements, ownershipProblems), statements.join('; ')).toEqual(
        expect.arrayContaining(messages.map((message): unknown => expect.stringMatching(message))),
      );
    }
  });

  it('a new grant shows as a line of the snapshot diff, with what to do', async () => {
    expect(
      await caused(['GRANT UPDATE ON public.media_tag TO tinnox_app'], privilegeProblems),
    ).toEqual([
      `tinnox_app gained UPDATE on table public.media_tag. If the feature needs it, update ${GRANTS_FILE} in the same PR and say why in the migration header.`,
    ]);
    // A column grant is a line too; table-level tests never saw one (AG-1.7).
    expect(
      await caused(
        ['GRANT SELECT (email) ON public.alert_recipient TO tinnox_definer'],
        privilegeProblems,
      ),
    ).toEqual([
      `tinnox_definer gained SELECT (email) on table public.alert_recipient. If the feature needs it, update ${GRANTS_FILE} in the same PR and say why in the migration header. A tinnox_definer entry also says in "why" which sec.* function or script uses it.`,
    ]);
    expect(
      await caused(['REVOKE INSERT ON public.media_tag FROM tinnox_app'], privilegeProblems),
    ).toEqual([
      `tinnox_app lost INSERT on table public.media_tag. If the migration means to take it away, remove it from ${GRANTS_FILE} in the same PR.`,
    ]);
  });

  it('a grant past the limits fails even when the snapshot would be edited', async () => {
    const limits = async (db: pg.Client): Promise<string[]> =>
      grantLimitProblems(await readPrivileges(db));
    const cases: [string, RegExp][] = [
      [
        'GRANT EXECUTE ON FUNCTION sec.display_alert_orgs() TO PUBLIC',
        /^PUBLIC holds EXECUTE on function sec\.display_alert_orgs\(\): only tinnox_app and tinnox_definer/,
      ],
      ['GRANT USAGE ON SCHEMA public TO PUBLIC', /^PUBLIC holds USAGE on schema public/],
      [
        'GRANT SELECT ON public.media TO tinnox_app WITH GRANT OPTION',
        /no role may pass a privilege on/,
      ],
      [
        'GRANT TRUNCATE ON public.media TO tinnox_app',
        /^tinnox_app holds TRUNCATE on table public\.media: the runtime role gets SELECT, INSERT, UPDATE and DELETE only/,
      ],
      [
        'GRANT SELECT ON public.session TO tinnox_app',
        /^tinnox_app holds SELECT on table public\.session: tinnox_app reaches a table without an organisation policy only through a sec\.\* function/,
      ],
      ['GRANT CREATE ON SCHEMA public TO tinnox_app', /^tinnox_app holds CREATE on schema public/],
      // No GRANT at all: a function made by tinnox_definer has PostgreSQL's default, EXECUTE for
      // PUBLIC, until its migration revokes it. Its ACL is NULL, which the reader must not skip.
      [
        `SET LOCAL ROLE tinnox_definer;
         CREATE FUNCTION sec.probe() RETURNS integer LANGUAGE sql SECURITY DEFINER
           SET search_path = pg_catalog, pg_temp AS $$ SELECT 1 $$;
         RESET ROLE`,
        /^PUBLIC holds EXECUTE on function sec\.probe\(\)/,
      ],
      [
        'GRANT UPDATE (detail) ON public.audit_event TO tinnox_app',
        /^audit_event privileges are \[tinnox_app INSERT, tinnox_app SELECT, tinnox_app UPDATE \(detail\), tinnox_definer INSERT\]/,
      ],
      ['GRANT DELETE ON public.audit_event TO tinnox_definer', /^audit_event privileges are /],
      // A grant made inside a DO block, which the migration text check does not read.
      [
        `DO $$ BEGIN EXECUTE 'GRANT DELETE ON public.audit_event TO tinnox_app'; END $$`,
        /^audit_event privileges are /,
      ],
    ];
    for (const [statement, message] of cases) {
      expect(await broken([statement], limits), statement).toEqual(
        expect.arrayContaining([expect.stringMatching(message)]),
      );
    }
  });

  it('a table without its policy, with a second one, or with another expression', async () => {
    const cases: [string[], RegExp][] = [
      [
        [
          'CREATE TABLE public.probe (id uuid PRIMARY KEY, org_id uuid NOT NULL)',
          'ALTER TABLE public.probe OWNER TO tinnox_migrator',
        ],
        /^public\.probe is without forced row-level security/,
      ],
      [
        ['DROP POLICY tenant_isolation ON public.app'],
        /^public\.app must have exactly one policy, .* and has: none/,
      ],
      [
        ['CREATE POLICY probe ON public.media FOR SELECT USING (true)'],
        /^public\.media must have exactly one policy/,
      ],
      [
        ['ALTER POLICY tenant_isolation ON public.audit_event USING (true)'],
        /^public\.audit_event must have exactly one policy/,
      ],
      [
        ['ALTER POLICY tenant_isolation ON public.site TO tinnox_app'],
        /^public\.site must have exactly one policy/,
      ],
      [
        ['ALTER TABLE public.site NO FORCE ROW LEVEL SECURITY'],
        /^public\.site is without forced row-level security/,
      ],
      [
        ['CREATE POLICY probe ON public.session USING (true)'],
        /^public\.session is listed in NOT_TENANT/,
      ],
    ];
    for (const [statements, message] of cases) {
      expect(await broken(statements, policyProblems), statements.join('; ')).toEqual(
        expect.arrayContaining([expect.stringMatching(message)]),
      );
    }
  });

  it('a foreign key into a tenant table without the organisation', async () => {
    expect(
      await caused(
        [
          'ALTER TABLE public.folder ADD COLUMN probe uuid CONSTRAINT folder_probe_fk REFERENCES public.media (id)',
        ],
        foreignKeyProblems,
      ),
    ).toEqual([
      expect.stringMatching(
        /^public\.folder\.folder_probe_fk points into a tenant table without the organisation/,
      ),
    ]);
    // The other direction: an entry of the exception list that no longer applies.
    expect(
      await caused(
        [
          'ALTER TABLE public.pairing_claim_failure DROP CONSTRAINT pairing_claim_failure_membership_id_fkey',
        ],
        foreignKeyProblems,
      ),
    ).toEqual([
      expect.stringMatching(
        /^public\.pairing_claim_failure\.pairing_claim_failure_membership_id_fkey is in FOREIGN_KEYS_WITHOUT_ORG/,
      ),
    ]);
  });

  it('a trigger of audit_event disabled, dropped, added or given another body (CHK-2)', async () => {
    const cases = [
      'ALTER TABLE public.audit_event DISABLE TRIGGER audit_event_no_update',
      `DO $$ BEGIN EXECUTE 'DROP TRIGGER audit_event_stamp ON public.audit_event'; END $$`,
      'CREATE TRIGGER probe BEFORE DELETE ON public.audit_event FOR EACH ROW EXECUTE FUNCTION public.reject_change()',
      'CREATE OR REPLACE FUNCTION public.audit_event_stamp() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$ BEGIN RETURN NEW; END $$',
      'CREATE OR REPLACE FUNCTION public.reject_change() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$ BEGIN RETURN NEW; END $$',
      'CREATE RULE probe AS ON UPDATE TO public.audit_event DO INSTEAD NOTHING',
      'CREATE POLICY probe ON public.audit_event FOR UPDATE USING (true)',
    ];
    for (const statement of cases) {
      const problems = await broken([statement], auditProblems);
      expect(problems.length, statement).toBeGreaterThan(0);
      expect(problems[0], statement).toMatch(/of audit_event differ\.[\s\S]*append-only/);
    }
  });

  it('a sec function that is new, returns more, or reads member_invite', async () => {
    const probe = asDefiner(
      `CREATE FUNCTION sec.probe() RETURNS TABLE (email text) LANGUAGE sql STABLE SECURITY DEFINER
         SET search_path = pg_catalog, pg_temp AS $$ SELECT i.email FROM public.member_invite i $$`,
    );
    expect(await caused(probe, secRegisterProblems)).toEqual([
      expect.stringMatching(
        /^sec\.probe\(\) is not in .*sec-functions\.ts: add it with its result type and one line saying why/,
      ),
    ]);
    expect(await caused(probe, inviteReaderProblems)).toEqual([
      expect.stringMatching(/^sec\.probe\(\) names member_invite/),
    ]);
    expect(
      await caused(
        asDefiner(
          'DROP FUNCTION sec.display_alert_orgs()',
          `CREATE FUNCTION sec.display_alert_orgs() RETURNS TABLE (org_id uuid, name text) LANGUAGE sql STABLE
             SECURITY DEFINER SET search_path = pg_catalog, pg_temp
             AS $$ SELECT o.id, o.name FROM public.organization o $$`,
        ),
        secRegisterProblems,
      ),
    ).toEqual([
      expect.stringMatching(
        /^sec\.display_alert_orgs\(\) returns TABLE\(org_id uuid, name text\), and .* says TABLE\(org_id uuid\)/,
      ),
    ]);
    expect(
      await caused(asDefiner('DROP FUNCTION sec.pairing_purge(integer)'), secRegisterProblems),
    ).toEqual([
      expect.stringMatching(/^sec\.pairing_purge\(integer\) is in .* and not in schema sec/),
    ]);
  });

  /** `name` with `find` replaced wherever its body has it. */
  async function rewritten(name: string, find: RegExp, replace: string): Promise<string[]> {
    const [fn] = await rows<{ body: string }>(
      admin,
      `SELECT pg_get_functiondef('${name}'::regprocedure) AS body`,
    );
    const body = fn?.body ?? '';
    expect(body).toMatch(find);
    return asDefiner(body.replace(find, replace));
  }

  it('a sec function that runs without an organisation context where the register says it refuses, and the reverse', async () => {
    expect(
      await caused(
        await rewritten('sec.displays_in_use()', /IF v_org IS NULL THEN/, 'IF false THEN'),
        secContextProblems,
      ),
    ).toEqual([
      expect.stringMatching(
        /^sec\.displays_in_use\(\) did not refuse a call without an organisation context \(it gave \[\]\)/,
      ),
    ]);
    expect(
      await caused(
        await rewritten(
          'sec.pairing_purge(integer)',
          /BEGIN/,
          "BEGIN RAISE EXCEPTION 'pairing_purge requires an organisation context' USING ERRCODE = 'insufficient_privilege';",
        ),
        secContextProblems,
      ),
    ).toEqual([
      expect.stringMatching(
        /^sec\.pairing_purge\(integer\) refuses to run without an organisation context, and .* says crossOrg: true/,
      ),
    ]);
  });

  // The functions of today, by hand: a new one needs no entry here, the rule itself asks it.
  it('a sec function marked crossOrg: false whose statements no longer name the organisation', async () => {
    const seen: string[] = [];
    const planted = [
      'sec.displays_in_use()',
      'sec.licence_grant_paid(uuid,text,text,text,bigint,text,text,text)',
      'sec.pairing_cancel_claims(uuid)',
      'sec.pairing_claim(text,uuid,uuid,integer,integer)',
      'sec.screens_in_use(uuid)',
      'sec.session_revoke_membership(uuid)',
    ];
    for (const name of planted) {
      const entry = SEC_FUNCTIONS[name];
      if (entry === undefined) throw new Error(`${name} has left ${SEC_FILE}: take it out here`);
      const problems = await broken(
        await rewritten(name, /\b\w+\.org_id = v_org\b/g, 'true'),
        (db) => secInsideProblems(db, { [name]: entry }),
      );
      if (problems.length > 0) seen.push(name);
      for (const problem of problems) {
        expect(problem).toMatch(
          / (answered an id of|named an id of) another organisation| once one more organisation existed/,
        );
      }
    }
    // All but the one the rule's comment says it does not reach.
    expect(seen).toEqual(planted.filter((name) => !name.startsWith('sec.licence_grant_paid')));
  });

  /** A sec function that checks that the screen it is given is the caller's own, then runs `read`. */
  const probeOf = (returns: string, read: string): string[] =>
    asDefiner(
      `CREATE FUNCTION sec.probe(p_display_id uuid) RETURNS ${returns} LANGUAGE plpgsql STABLE
         SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
       BEGIN
         IF public.app_org_id() IS NULL THEN
           RAISE EXCEPTION 'probe requires an organisation context' USING ERRCODE = 'insufficient_privilege';
         END IF;
         PERFORM 1 FROM public.display d WHERE d.id = p_display_id AND d.org_id = public.app_org_id();
         IF NOT FOUND THEN RAISE EXCEPTION 'not a screen of this organisation'; END IF;
         ${read}
       END $$`,
    );
  const probed = (returns: string, read: string): Promise<string[]> =>
    broken(probeOf(returns, read), (db) =>
      secInsideProblems(db, {
        'sec.probe(uuid)': { returns, crossOrg: false, why: 'A function planted by this test.' },
      }),
    );

  it('a sec function marked crossOrg: false that returns the names of every organisation, a count of their rows or a time, or that only ever raises', async () => {
    const late = / once one more organisation existed, .* says crossOrg: false: keep every row/s;
    for (const [returns, read] of [
      ['SETOF text', 'RETURN QUERY SELECT o.name FROM public.organization o;'],
      ['bigint', 'RETURN (SELECT count(*) FROM public.display);'],
      ['bigint', 'RETURN (SELECT count(g.licence_number) FROM public.licence_grant g);'],
      ['bigint', 'RETURN (SELECT count(*) FROM public.wayfinding_link);'],
    ] as const) {
      expect(await probed(returns, read), read).toEqual([expect.stringMatching(late)]);
    }
    expect(await probed('timestamptz', 'RETURN clock_timestamp();')).toEqual([
      expect.stringMatching(
        /^sec\.probe\(uuid\) answered the same call with .* and then .*leave the time/,
      ),
    ]);
    expect(await probed('bigint', "RAISE EXCEPTION 'no such colour';")).toEqual([
      expect.stringMatching(
        /^sec\.probe\(uuid\) raised on every call this rule made \(P0001 .*\), .*: give SEC_ARGUMENTS/,
      ),
    ]);
  });

  it('but not a correct one, however it names the organisation and whatever it returns', async () => {
    for (const [returns, read] of [
      [
        'text',
        'RETURN (SELECT o.name FROM public.organization o WHERE o.id = public.app_org_id());',
      ],
      [
        'bigint',
        'RETURN (SELECT count(*) FROM public.display d WHERE public.app_org_id() = d.org_id);',
      ],
    ] as const) {
      expect(await probed(returns, read), read).toEqual([]);
    }
  });

  it('a sec function that is not hardened: no SET clause, another owner, not a definer, or executable by anyone else (AG-1.13, AG-1.15, EAX-12)', async () => {
    const hardening = async (db: pg.Client): Promise<string[]> =>
      secFunctionProblems(await readSchemaFacts(db));
    const fn = 'sec.display_alert_orgs()';
    const cases: [string[], RegExp[]][] = [
      // EAX-12 itself: created with no SET clause, so proconfig is NULL. The guard pasted into
      // 0002 to 0013 let this through.
      [
        asDefiner(
          'CREATE FUNCTION sec.probe() RETURNS integer LANGUAGE sql SECURITY DEFINER AS $$ SELECT 1 $$',
          'REVOKE ALL ON FUNCTION sec.probe() FROM PUBLIC',
          'GRANT EXECUTE ON FUNCTION sec.probe() TO tinnox_app',
        ),
        [/^sec\.probe\(\) does not pin its search_path \(its SET clauses: none\)/],
      ],
      [
        [`ALTER FUNCTION ${fn} SET search_path = public, pg_temp`],
        [
          /^sec\.display_alert_orgs\(\) does not pin its search_path \(its SET clauses: search_path=public, pg_temp\)/,
        ],
      ],
      [
        [`ALTER FUNCTION ${fn} OWNER TO tinnox_migrator`],
        [/^sec\.display_alert_orgs\(\) is owned by tinnox_migrator, not tinnox_definer/],
      ],
      [
        [`ALTER FUNCTION ${fn} SECURITY INVOKER`],
        [/^sec\.display_alert_orgs\(\) is in schema sec and is not SECURITY DEFINER/],
      ],
      [
        asDefiner(
          'CREATE FUNCTION sec.probe() RETURNS integer LANGUAGE sql SET search_path = pg_catalog, pg_temp AS $$ SELECT 1 $$',
        ),
        [
          /^sec\.probe\(\) is in schema sec and is not SECURITY DEFINER/,
          // No GRANT or REVOKE at all: its ACL is NULL, which means PostgreSQL's default.
          /^sec\.probe\(\) is executable by PUBLIC, not by tinnox_app alone/,
        ],
      ],
      [
        [`GRANT EXECUTE ON FUNCTION ${fn} TO PUBLIC`],
        [
          /^sec\.display_alert_orgs\(\) is executable by PUBLIC, tinnox_app, not by tinnox_app alone/,
        ],
      ],
      // A named role, which a check against PUBLIC alone never saw (AG-1.15).
      [
        [`GRANT EXECUTE ON FUNCTION ${fn} TO tinnox_migrator`],
        [
          /^sec\.display_alert_orgs\(\) is executable by tinnox_app, tinnox_migrator, not by tinnox_app alone/,
        ],
      ],
      [
        [`GRANT EXECUTE ON FUNCTION ${fn} TO tinnox_app WITH GRANT OPTION`],
        [
          /^sec\.display_alert_orgs\(\) is executable by tinnox_app WITH GRANT OPTION, not by tinnox_app alone/,
        ],
      ],
      [
        [`REVOKE EXECUTE ON FUNCTION ${fn} FROM tinnox_app`],
        [
          /^sec\.display_alert_orgs\(\) is executable by nobody but its owner, not by tinnox_app alone/,
        ],
      ],
    ];
    for (const [statements, messages] of cases) {
      expect(await caused(statements, hardening), statements.join('; ')).toEqual(
        messages.map((message): unknown => expect.stringMatching(message)),
      );
    }
  });

  it('the list the migration runner checks has every one of its rules in it (plan section 3.3)', async () => {
    const runner = async (db: pg.Client): Promise<string[]> =>
      schemaInvariantProblems(await readSchemaFacts(db));
    const cases: [string, RegExp][] = [
      [
        'ALTER FUNCTION sec.display_alert_orgs() RESET ALL',
        /^sec\.display_alert_orgs\(\) does not pin its search_path/,
      ],
      [
        'ALTER SCHEMA sec OWNER TO tinnox_app',
        /^tinnox_app owns schema sec: the runtime role owns nothing/,
      ],
      [
        'ALTER FUNCTION public.app_org_id() SECURITY DEFINER',
        /^public\.app_org_id\(\) is SECURITY DEFINER outside schema sec/,
      ],
      // The policy text and every other attribute of the function stay the same.
      [
        `CREATE OR REPLACE FUNCTION public.app_org_id() RETURNS uuid
           LANGUAGE sql STABLE PARALLEL SAFE
           AS $$ SELECT COALESCE(NULLIF(pg_catalog.current_setting('app.org_override', true), ''),
                                NULLIF(pg_catalog.current_setting('app.org_id', true), ''))::pg_catalog.uuid $$`,
        /^public\.app_org_id\(\) differs from db\/migrations\/0001_schema\.sql in its body\./,
      ],
      [
        "ALTER FUNCTION public.app_org_id() SET statement_timeout = '1s'",
        /^public\.app_org_id\(\) differs .* in its configuration\./,
      ],
      [
        'ALTER FUNCTION public.app_org_id() IMMUTABLE',
        /^public\.app_org_id\(\) differs .* in its volatility\./,
      ],
      [
        'ALTER FUNCTION public.app_org_id() OWNER TO postgres',
        /^public\.app_org_id\(\) differs .* in its owner\./,
      ],
      [
        'CREATE FUNCTION public.app_org_id(uuid DEFAULT NULL) RETURNS uuid LANGUAGE sql AS $$ SELECT $1 $$',
        /^public must have exactly one function named app_org_id but has 2\./,
      ],
      [
        'ALTER TABLE public.session NO FORCE ROW LEVEL SECURITY',
        /^public\.session is without forced row-level security/,
      ],
      [
        'DROP POLICY tenant_isolation ON public.app',
        /^public\.app must have exactly one policy, .* and has: none\. tinnox_app holds /,
      ],
      // The tenant policy follows the grant: one column is enough to need it.
      [
        'GRANT SELECT (expires_at) ON public.session TO tinnox_app',
        /^public\.session must have exactly one policy, .* and has: none\. tinnox_app holds SELECT \(expires_at\) on it/,
      ],
      // A grant to PUBLIC reaches tinnox_app too, on the table or on one column, and so does a
      // grant to a role it is a member of, inherited or not (it could SET ROLE).
      [
        'GRANT SELECT ON public.session TO PUBLIC',
        /^public\.session must have exactly one policy, .* and has: none\. tinnox_app holds SELECT through PUBLIC on it/,
      ],
      [
        'GRANT UPDATE (expires_at) ON public.session TO PUBLIC',
        /^public\.session must have exactly one policy, .* tinnox_app holds UPDATE \(expires_at\) through PUBLIC on it/,
      ],
      [
        'CREATE ROLE catalogue_probe; GRANT catalogue_probe TO tinnox_app; GRANT SELECT ON public.session TO catalogue_probe',
        /^public\.session must have exactly one policy, .* tinnox_app holds SELECT through catalogue_probe on it/,
      ],
      [
        'CREATE ROLE catalogue_probe; GRANT catalogue_probe TO tinnox_app WITH INHERIT FALSE; GRANT DELETE ON public.session TO catalogue_probe',
        /^public\.session must have exactly one policy, .* tinnox_app holds DELETE through catalogue_probe on it/,
      ],
      // With an open policy as well, tinnox_app would read every organisation's sessions.
      [
        'CREATE POLICY open ON public.session USING (true); GRANT SELECT ON public.session TO PUBLIC',
        /^public\.session must have exactly one policy, .* and has: open FOR ALL PERMISSIVE TO \{public\} USING true WITH CHECK none\. tinnox_app holds SELECT through PUBLIC on it/,
      ],
      [
        'ALTER TABLE public.display DISABLE TRIGGER display_set_updated_at',
        /^trigger public\.display\.display_set_updated_at \[tgenabled = D\] is not in its ordinary enabled state/,
      ],
      // Fires on a replica only, so not in the API's sessions either.
      [
        'ALTER TABLE public.membership ENABLE REPLICA TRIGGER membership_guard',
        /^trigger public\.membership\.membership_guard \[tgenabled = R\] is not in its ordinary enabled state/,
      ],
      // Fires in every session, replica ones included: refused as the pasted guards refused it,
      // with a text that is true of it (BEH-1).
      [
        'ALTER TABLE public.display ENABLE ALWAYS TRIGGER display_set_updated_at',
        /^trigger public\.display\.display_set_updated_at \[tgenabled = A\] is not in its ordinary enabled state \(.*A fires in every session/,
      ],
    ];
    for (const [statement, message] of cases) {
      expect(await caused([statement], runner), statement).toEqual([
        expect.stringMatching(message),
      ]);
    }
  });

  it('a CHECK that passes on NULL', async () => {
    expect(
      await caused(
        [`ALTER TABLE public.media ADD CONSTRAINT media_probe CHECK (codec <> 'none')`],
        checkProblems,
      ),
    ).toEqual([
      expect.stringMatching(
        /^public\.media\.media_probe reads the nullable column codec and passes when its expression is NULL/,
      ),
    ]);
    expect(
      await caused(
        [`ALTER TABLE public.app ADD CONSTRAINT app_probe CHECK (settings ->> 'kind' = 'x')`],
        checkProblems,
      ),
    ).toEqual([expect.stringMatching(/^public\.app\.app_probe reads a JSON path/)]);
    expect(
      await caused(
        [
          `ALTER TABLE public.media ADD CONSTRAINT media_probe CHECK ((codec <> 'none') IS TRUE) NOT VALID`,
        ],
        checkProblems,
      ),
    ).toEqual([]);
    expect(
      await caused(['ALTER TABLE public.media DROP CONSTRAINT media_bytes_check'], checkProblems),
    ).toEqual([
      expect.stringMatching(/^public\.media\.media_bytes_check is in .*null-passing-checks\.ts/),
    ]);
    // The same name over another expression, as 0008 re-made the CHECKs it fixed: the entry was
    // written for the old one and does not cover the new one.
    expect(
      await caused(
        [
          `ALTER TABLE public.media DROP CONSTRAINT media_failed_has_code,
             ADD CONSTRAINT media_failed_has_code CHECK (status <> 'failed' OR error_code <> '')`,
        ],
        checkProblems,
      ),
    ).toEqual([
      expect.stringMatching(
        /^public\.media\.media_failed_has_code is not the CHECK its entry in .*null-passing-checks\.ts was written for.*\n {2}now: {3}CHECK \(\(\(status <> 'failed'::text\) OR \(error_code <> ''::text\)\)\) over the nullable columns \[error_code\]\n {2}entry: CHECK \(\(\(status <> 'failed'::text\) OR \(error_code IS NOT NULL\)\)\) over the nullable columns \[error_code\]\n {2}Re-read the entry/,
      ),
    ]);
    // DROP NOT NULL leaves the expression as it was, and an entry that says "never null" because
    // org_id is NOT NULL is no longer true. Only the two CHECKs that read org_id name it.
    expect(
      await caused(['ALTER TABLE public.media ALTER COLUMN org_id DROP NOT NULL'], checkProblems),
    ).toEqual([
      expect.stringMatching(
        /^public\.media\.media_storage_key_in_own_org is not the CHECK its entry in .*null-passing-checks\.ts was written for.*\n {2}now: {3}CHECK .* over the nullable columns \[org_id, storage_key\]\n {2}entry: CHECK .* over the nullable columns \[storage_key\]\n {2}Re-read the entry/,
      ),
      expect.stringMatching(
        /^public\.media\.media_thumb_storage_key_in_own_org is not the CHECK its entry in .*null-passing-checks\.ts was written for.*\n {2}now: {3}CHECK .* over the nullable columns \[org_id, thumb_storage_key\]\n {2}entry: CHECK .* over the nullable columns \[thumb_storage_key\]\n {2}Re-read the entry/,
      ),
    ]);
  });

  it('a new column that holds a member id', async () => {
    for (const column of [
      'approved_by uuid, ADD FOREIGN KEY (approved_by, org_id) REFERENCES public.membership (id, org_id)',
      'approved_by_membership uuid',
    ]) {
      expect(
        await caused([`ALTER TABLE public.folder ADD COLUMN ${column}`], memberReferenceProblems),
        column,
      ).toEqual([
        expect.stringMatching(
          /^public\.folder\.approved_by(_membership)? holds a membership id and has no entry/,
        ),
      ]);
    }
    expect(
      await caused(['ALTER TABLE public.media DROP COLUMN created_by'], memberReferenceProblems),
    ).toEqual([expect.stringMatching(/^public\.media\.created_by is in .*member-references\.ts/)]);
  });

  it('a constraint, index or guard the registry does not know, and an entry the schema no longer has (U-9)', async () => {
    const guard = (raise: string): string[] => [
      `CREATE FUNCTION public.probe_guard() RETURNS trigger LANGUAGE plpgsql
         SET search_path = pg_catalog, pg_temp AS $$ BEGIN ${raise}; RETURN NEW; END $$`,
      'CREATE TRIGGER folder_probe BEFORE UPDATE ON public.folder FOR EACH ROW EXECUTE FUNCTION public.probe_guard()',
    ];
    const cases: [string[], RegExp][] = [
      // The Verify cell of step 25: a new constraint, as a scratch migration would add it.
      [
        [
          'ALTER TABLE public.folder ADD CONSTRAINT folder_probe_fk FOREIGN KEY (org_id) REFERENCES public.organization (id)',
        ],
        /^folder_probe_fk \(foreign key of public\.folder, 23503\) is in neither the registry nor .*never-mapped\.ts/,
      ],
      [
        ['CREATE UNIQUE INDEX folder_probe_key ON public.folder (id, name)'],
        /^folder_probe_key \(unique index of public\.folder, 23505\) is in neither the registry/,
      ],
      [
        ['ALTER TABLE public.folder ADD CONSTRAINT folder_probe_key UNIQUE (id, name)'],
        /^folder_probe_key \(unique key of public\.folder, 23505\) is in neither the registry/,
      ],
      [
        guard(
          "RAISE EXCEPTION 'probe' USING ERRCODE = 'restrict_violation', CONSTRAINT = 'folder_probe_guard'",
        ),
        /^folder_probe_guard \(guard of trigger folder_probe of public\.folder, 23001\) is in neither the registry/,
      ],
      // A guard function of 0009 under a new trigger: its TG_NAME is the new trigger's name.
      [
        [
          'CREATE TRIGGER folder_probe_guard BEFORE UPDATE ON public.folder FOR EACH ROW EXECUTE FUNCTION public.schedule_playlist_guard()',
        ],
        /^folder_probe_guard \(guard of trigger folder_probe_guard of public\.folder, 23001\) is in neither the registry/,
      ],
      [
        guard("RAISE EXCEPTION 'probe' USING ERRCODE = 'unique_violation'"),
        /^public\.probe_guard\(\) raises 23505 and names no constraint/,
      ],
      [
        guard(
          "RAISE EXCEPTION 'probe' USING ERRCODE = 'restrict_violation', CONSTRAINT = pg_catalog.concat('a', 'b')",
        ),
        /^public\.probe_guard\(\) raises 23001 with CONSTRAINT = pg_catalog\.concat\('a', 'b'\), which this test cannot resolve/,
      ],
      [
        guard("RAISE EXCEPTION 'probe' USING ERRCODE = 'restrict_violaton'"),
        /^public\.probe_guard\(\): condition name restrict_violaton is not in CONDITIONS/,
      ],
      // The other direction: a registered name, and a never-mapped one, that went.
      [
        ['DROP INDEX public.tag_org_scope_name_key'],
        /^tag_org_scope_name_key \(public\.tag, 23505\) is in the registry .* and is not a constraint, unique index or guard of the schema/,
      ],
      [
        ['ALTER TABLE public.folder DROP CONSTRAINT folder_org_id_fkey'],
        /^folder_org_id_fkey is in .*never-mapped\.ts and is not a foreign key/,
      ],
      // A registered name that now means something else, or two things.
      [
        [
          'ALTER TABLE public.media DROP CONSTRAINT media_folder_fk',
          'ALTER TABLE public.media ADD CONSTRAINT media_folder_fk UNIQUE (id, folder_id)',
        ],
        /^media_folder_fk \(public\.media, 23503\) in the registry .* is a unique key of public\.media, 23505 in the schema/,
      ],
      [
        [
          'ALTER TABLE public.folder ADD CONSTRAINT media_folder_fk FOREIGN KEY (org_id) REFERENCES public.organization (id)',
        ],
        /^media_folder_fk names 2 things \(foreign key of public\.folder, 23503; foreign key of public\.media, 23503\)/,
      ],
      [
        ['ALTER FUNCTION public.reject_change() RENAME TO reject_change_probe'],
        /^public\.reject_change_probe\(\) raises 23001 and names no constraint/,
      ],
    ];
    for (const [statements, message] of cases) {
      expect(await caused(statements, constraintRegistryProblems), statements.join('; ')).toEqual(
        expect.arrayContaining([expect.stringMatching(message)]),
      );
    }
  });
});
