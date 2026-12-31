// Seeds synthetic development data as role tinnox_migrator. Safe to run repeatedly.
//   npm run db:seed                  organisation "TINNOX Internal", one site (Australia/Melbourne),
//                                    and one member per role: Owner (the development operator),
//                                    Admin, Editor and Viewer
//   npm run db:seed -- --second-org  also a second organisation with its own Owner, used by
//                                    cross-organisation isolation tests and manual checks
//   add --test to target the integration-test database
// Nothing checks that the target is a development or test database: residual RES-11 in
// docs/security/controls.json.
//
// Each seeded organisation also gets one licence (docs/licence-phase-1-build-spec.md section 8):
// through the audited licence-grant code of scripts/lib/provision.ts, so an org.licence_grant
// audit row is written as for staff (the development_seed exemption covers the organisation's
// own rows, not licences). The licence is the same on every run (a fixed last day, plan, screens,
// reason and request reference), so a re-run answers "already written" and changes nothing; one
// whose end was changed since with licence-end is left as it is. It is written after the
// organisation's own transaction; if it fails, the organisation exists without a licence and the
// next run completes it. An organisation with no licence contact first gets the seed's (an address
// under example.com, unconfirmed) through licence-contact's own code, so a database seeded before
// contacts existed gets it too. An organisation that has contacts keeps them: a re-seed never
// replaces an address a developer set by hand.
//
// How a person gets access: there is no self-registration and no automatic
// provisioning at sign-in. A membership row links an identity-provider subject
// (the OIDC "sub" claim) to exactly one organisation, with one role. scripts/setup-dev.mjs
// fixes the subject of each Keycloak test user and records it in .env as DEV_*_OIDC_SUB;
// this script creates the matching membership rows. A subject without a membership cannot
// sign in. Customers' members come from scripts/provision-member.ts instead.
import type { LicencePlan, Role, StaffLicenceReason } from '@tinnox/contracts';
import { unaudited, type OrgId, type OrgTx } from '@tinnox/db';
import {
  changeOrgAsMigrator,
  connectMigrator,
  newOrgId,
  seedStatement,
  type MigratorPool,
} from '@tinnox/db/migrate';
import { refuseClosed } from './lib/closed-organisation.ts';
import { loadEnv, requireEnv } from './lib/env.ts';
import type { IdpDirectory } from './lib/idp.ts';
import { LicenceDiffersError, grantLicence, licenceContact } from './lib/provision.ts';

loadEnv();
const useTest = process.argv.includes('--test');
const withSecondOrg = process.argv.includes('--second-org');
const connectionString = requireEnv(
  useTest ? 'TEST_DATABASE_MIGRATOR_URL' : 'DATABASE_MIGRATOR_URL',
);

interface SeedMember {
  readonly subjectEnv: string;
  readonly role: Role;
  readonly name: string;
}

/**
 * A seeded organisation's licence, as `licence-grant` takes it. `until` is the last day (Sydney,
 * inclusive); with no start it begins at the run that writes it. Fixed, so a re-run is the same
 * licence.
 */
interface SeedLicence {
  readonly plan: LicencePlan;
  readonly screens: number;
  readonly until: string;
  readonly reason: StaffLicenceReason;
  readonly requestRef: string;
  readonly executedBy: string;
  /** Its licence contact: a licence is never written without one (licence e-mail design 3.1). */
  readonly contact: string;
}

interface SeedOrg {
  readonly orgId: OrgId;
  readonly orgName: string;
  readonly siteId: string;
  readonly siteName: string;
  readonly timezone: string;
  readonly members: readonly SeedMember[];
  readonly licence: SeedLicence;
}

/**
 * The seeded licences end on the last day of 30 June 2036: far ahead, and a licence may run at
 * most 3,660 days of 24 hours, so a database without the licence takes it on any day from 24 June
 * 2026 to 30 June 2036 (outside that the command refuses, and the date is changed here). A
 * database that already holds the licence answers "already written" on any later day.
 * tests/integration/seed.test.ts pins this date and fails once less than a year of it is left.
 * A moved date needs new request references too: under the old ones an existing database keeps
 * the licence it has, as after licence-end, and its organisations lock on the old date. Screens
 * are many, so neither the browser suite nor manual checks meet the limit.
 */
const SEED_LICENCE_UNTIL = '2036-06-30';

/**
 * Fixed identifiers so documentation, tests and repeated runs agree. Synthetic data only. The
 * seed creates these organisations, so it names their ids itself (newOrgId, D25).
 */
export const SEED = {
  primary: {
    orgId: newOrgId('10000000-0000-4000-8000-000000000001'),
    orgName: 'TINNOX Internal',
    siteId: '10000000-0000-4000-8000-000000000002',
    siteName: 'Melbourne Workshop',
    timezone: 'Australia/Melbourne',
    members: [
      { subjectEnv: 'DEV_OPERATOR_OIDC_SUB', role: 'owner', name: 'Dev Owner' },
      { subjectEnv: 'DEV_ADMIN_OIDC_SUB', role: 'admin', name: 'Dev Admin' },
      { subjectEnv: 'DEV_EDITOR_OIDC_SUB', role: 'editor', name: 'Dev Editor' },
      { subjectEnv: 'DEV_VIEWER_OIDC_SUB', role: 'viewer', name: 'Dev Viewer' },
    ],
    licence: {
      plan: 'custom',
      screens: 1000,
      until: SEED_LICENCE_UNTIL,
      reason: 'demo',
      requestRef: 'seed-primary',
      executedBy: 'dev-seed',
      contact: 'licence.contact@example.com',
    },
  },
  second: {
    orgId: newOrgId('20000000-0000-4000-8000-000000000001'),
    orgName: 'Isolation Test Organisation',
    siteId: '20000000-0000-4000-8000-000000000002',
    siteName: 'Isolation Test Site',
    timezone: 'Australia/Sydney',
    members: [{ subjectEnv: 'DEV_SECOND_ORG_OIDC_SUB', role: 'owner', name: 'Second Owner' }],
    licence: {
      plan: 'custom',
      screens: 100,
      until: SEED_LICENCE_UNTIL,
      reason: 'demo',
      requestRef: 'seed-second',
      executedBy: 'dev-seed',
      contact: 'licence.contact.second@example.com',
    },
  },
} as const satisfies Record<string, SeedOrg>;

/**
 * Adds the member when its subject has no row yet, and names an unnamed one. A row that exists
 * keeps its role. A name already used in the organisation (removed members included, as the
 * unique index counts them) gets the subject's first 8 characters appended, so a re-seed after
 * `npm run setup -- --force` (new subjects, old rows kept) never fails.
 */
async function seedMember(
  tx: OrgTx,
  orgId: OrgId,
  member: SeedMember,
  subject: string,
): Promise<string> {
  const taken = await tx.query(
    'SELECT 1 FROM membership WHERE org_id = $1 AND lower(display_name) = lower($2)',
    [orgId, member.name],
  );
  const name = taken.rows.length === 0 ? member.name : `${member.name} (${subject.slice(0, 8)})`;
  const existing = await tx.query<{ id: string }>(
    'SELECT id FROM membership WHERE org_id = $1 AND oidc_sub = $2',
    [orgId, subject],
  );
  const row = existing.rows[0];
  if (row !== undefined) {
    await tx.query(
      'UPDATE membership SET display_name = $2 WHERE id = $1 AND display_name IS NULL',
      [row.id, name],
    );
    return `${member.role} membership already present`;
  }
  await tx.query(
    'INSERT INTO membership (org_id, oidc_sub, role, display_name) VALUES ($1, $2, $3, $4)',
    [orgId, subject, member.role, name],
  );
  return `${member.role} membership created`;
}

interface SeededOrganisation {
  readonly line: string;
  /** Whether the organisation already has a licence contact; the seed then sets none. */
  readonly hasContacts: boolean;
}

async function seedOrganisation(pool: MigratorPool, org: SeedOrg): Promise<SeededOrganisation> {
  const subjects = org.members.map((member) => requireEnv(member.subjectEnv));
  // Row-level security is forced even for the table owner, so the seed sets the
  // tenant context exactly like the application does: one transaction for the organisation.
  // It writes no audit row, as today (development_seed, kept as built at step 20): the data is
  // synthetic, and seedStatement() is the one statement changeOrgAsMigrator lets say so.
  return changeOrgAsMigrator<SeededOrganisation>(pool, org.orgId, seedStatement(), async (tx) => {
    await tx.query(
      'INSERT INTO organization (id, name) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING',
      [org.orgId, org.orgName],
    );
    await refuseClosed(tx, { lock: true });
    await tx.query(
      'INSERT INTO site (id, org_id, name, timezone) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING',
      [org.siteId, org.orgId, org.siteName, org.timezone],
    );
    const notes: string[] = [];
    for (const [index, member] of org.members.entries()) {
      notes.push(await seedMember(tx, org.orgId, member, subjects[index] ?? ''));
    }
    const contacts = await tx.query('SELECT 1 FROM licence_contact WHERE org_id = $1 LIMIT 1', [
      org.orgId,
    ]);
    return {
      value: {
        line: `${org.orgName}: site "${org.siteName}" (${org.timezone}); ${notes.join(', ')}`,
        hasContacts: contacts.rows.length > 0,
      },
      audit: unaudited('development_seed'),
    };
  });
}

/**
 * The organisation's licence through licence-grant, which writes it with its audit row in one
 * transaction, or answers that it is already written. Its own transaction after the
 * organisation's: it names the organisation by id and name, as staff do. A developer may have
 * ended or extended the seeded licence with licence-end since (to try a locked organisation; it
 * has started, so it cannot be voided): licence-grant then refuses the repeat as one that differs
 * in its end alone, and the seed leaves that licence as it is. Every other refusal still fails
 * the seed.
 */
async function seedLicence(pool: MigratorPool, org: SeedOrg): Promise<string> {
  try {
    const { lines } = await grantLicence(pool, {
      orgId: org.orgId,
      orgName: org.orgName,
      plan: org.licence.plan,
      screens: org.licence.screens,
      from: null,
      until: org.licence.until,
      reason: org.licence.reason,
      requestRef: org.licence.requestRef,
      executedBy: org.licence.executedBy,
      contacts: null,
    });
    return lines.join('\n');
  } catch (error) {
    if (!(error instanceof LicenceDiffersError) || !error.endOnly) throw error;
    return `Licence ${error.licenceNumber} of request reference ${org.licence.requestRef} is already written, and its end was changed since (licence-end); left as is, nothing changed.`;
  }
}

/** licence-contact reads no identity provider; a call to this one is a bug. */
const NO_IDP: IdpDirectory = {
  findByUsername: () => Promise.reject(new Error('licence-contact reads no identity provider')),
};

/** The organisation's licence contact through licence-contact, run only when it has none. */
async function seedContact(pool: MigratorPool, org: SeedOrg): Promise<string> {
  const { lines } = await licenceContact(pool, NO_IDP, {
    orgId: org.orgId,
    orgName: org.orgName,
    emails: [org.licence.contact],
    removedOnRequest: false,
    requestRef: org.licence.requestRef,
    confirmedWith: org.licence.requestRef,
    executedBy: org.licence.executedBy,
  });
  return lines.join('\n');
}

async function seedAll(pool: MigratorPool, org: SeedOrg): Promise<void> {
  const { line, hasContacts } = await seedOrganisation(pool, org);
  console.log(line);
  // The contact first: a licence is never recorded for an organisation without one.
  if (!hasContacts) console.log(await seedContact(pool, org));
  console.log(await seedLicence(pool, org));
}

let pool: MigratorPool | undefined;
try {
  pool = await connectMigrator(connectionString, { applicationName: 'tinnox-seed' });
  await seedAll(pool, SEED.primary);
  if (withSecondOrg) await seedAll(pool, SEED.second);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await pool?.end().catch(() => undefined);
}
