/**
 * scripts/provision-member.ts (docs/portal-v2/stage-c.md section 8.2): TINNOX's provisioning
 * commands against the real schema, as tinnox_migrator, with a fake identity-provider reader.
 *
 * Arranging writes run as the migrator with app.org_id set (row-level security binds the
 * table owner too). An expired invite is made by inserting one that expires in a second and
 * waiting; the trigger is never disabled.
 */
import { execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  LicenceContactSetAuditDetailSchema,
  LicenceCustomerAuditDetailSchema,
  LicenceEndAuditDetailSchema,
  LicenceGrantAuditDetailSchema,
  LicenceOfferAuditDetailSchema,
  LicenceOfferWithdrawAuditDetailSchema,
  inviteReference,
} from '@tinnox/contracts';
import {
  drawLicenceNumber,
  licenceGrantPaid,
  lockOrgMembership,
  settle,
  unaudited,
  type OrgId,
  type OrgTx,
  type PaidInvoice,
  type PaidLicence,
} from '@tinnox/db';
import {
  asDefiner,
  changeOrgAsMigrator,
  connectMigrator,
  seedStatement,
  type MigratorPool,
} from '@tinnox/db/migrate';
import {
  auditScoped,
  backendPid,
  createPool,
  heldOrgTx,
  removeAuditFault,
  testOrgId,
  unjudgedSql,
  waitForLockWaiters,
  whileAuditFails,
  withOrg,
  withoutOrg,
  wrappedMigratorPool,
  type Pool,
} from '@tinnox/db/testing';
import { endOfSydneyDay, monthsAfter, startOfSydneyDay, sydneyDateOf } from '@tinnox/domain';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { IdpAccount, IdpDirectory } from '../../scripts/lib/idp.ts';
import {
  READ_ONLY_PROVISION_COMMANDS,
  RefusedError,
  parseInvocation,
  type ContactsGiven,
  type LicenceCustomerArgs,
  type LicenceEndArgs,
  type LicenceGrantArgs,
  type LicenceOfferArgs,
  type LicenceOfferWithdrawArgs,
  type ProvisionCommand,
} from '../../scripts/lib/provision-args.ts';
import {
  LicenceDiffersError,
  PROVISION_COMMANDS,
  fulfil,
  licenceContact,
  licenceCustomer,
  licenceEnd,
  licenceGrant,
  licenceList,
  licenceOffer,
  licenceOfferWithdraw,
  mfaReset,
  orgCreate,
  pending,
  provisionStatement,
  reportEnd,
  restoreOwner,
  runInvocation,
  setName,
  type ProvisionAuditAction,
  type Result,
} from '../../scripts/lib/provision.ts';
import {
  addAlertAddress,
  addMember,
  confirmAlertAddress,
  createDisplay,
  createOrg,
  lastConfirmationToken,
  migratorUrl,
  newPairing,
  pairPlayer,
  pollPairing,
  repoRoot,
  signIn,
  startTestApp,
  type Operator,
  type TestApp,
  type TestOrg,
} from './support.ts';

const STAFF = 'sam.staff';
const APPROVAL = { requestRef: 'REQ-40', executedBy: STAFF, approvedBy: 'lee.staff' } as const;
/** `restore-owner` without --used-recently. */
const RESTORE = { ...APPROVAL, usedRecently: [] } as const;

let t: TestApp;
/** The provisioning connection, as the CLI opens it. */
let pool: MigratorPool;

beforeAll(async () => {
  t = await startTestApp();
  pool = await connectMigrator(process.env['TEST_DATABASE_MIGRATOR_URL'] ?? '', {
    applicationName: 'tinnox-provision',
  });
});
afterAll(async () => {
  await pool.end();
  await t.close();
});

/** A fake identity-provider reader that counts its reads. */
function directory(accounts: Readonly<Record<string, IdpAccount>> = {}): IdpDirectory & {
  reads: number;
} {
  const idp = {
    reads: 0,
    findByUsername(username: string): Promise<IdpAccount | null> {
      idp.reads += 1;
      return Promise.resolve(
        Object.hasOwn(accounts, username) ? (accounts[username] ?? null) : null,
      );
    },
  };
  return idp;
}

function account(email: string | null, subject = `provision-test-${randomUUID()}`): IdpAccount {
  return { subject, email, enabled: true };
}

/** How `licence-list` ends when it has no copied players to show. */
const NO_COPIED_PLAYERS =
  'Episodes of copied players recorded or still seen in the last 30 days: none.';

/** Runs a command that must refuse; returns the message. */
async function refusal(work: () => Promise<unknown>): Promise<string> {
  const error = await work().then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(RefusedError);
  return (error as Error).message;
}

async function invite(
  org: TestOrg,
  fixture: {
    readonly name: string;
    readonly email: string;
    readonly invitedBy: string;
    readonly role?: 'admin' | 'editor' | 'viewer';
    readonly seconds?: number;
  },
): Promise<string> {
  return withOrg(pool, org.orgId, async (tx) => {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO member_invite (org_id, role, name, email, invited_by, expires_at)
       VALUES (app_org_id(), $1, $2, $3, $4, now() + make_interval(secs => $5)) RETURNING id`,
      [
        fixture.role ?? 'editor',
        fixture.name,
        fixture.email,
        fixture.invitedBy,
        fixture.seconds ?? 7 * 86_400,
      ],
    );
    const row = rows[0];
    if (row === undefined) throw new Error('no invite');
    return row.id;
  });
}

async function waitUntilExpired(org: TestOrg, inviteId: string): Promise<void> {
  for (;;) {
    const passed = await withOrg(pool, org.orgId, async (tx) => {
      const { rows } = await tx.query<{ passed: boolean }>(
        'SELECT expires_at <= now() AS passed FROM member_invite WHERE id = $1',
        [inviteId],
      );
      return rows[0]?.passed === true;
    });
    if (passed) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

/** An `auth.login` row of the past. As the administrator: the database stamps every other row. */
async function signedInAt(
  org: TestOrg,
  { membershipId }: { readonly membershipId: string },
  at: Date,
  result: 'success' | 'denied' = 'success',
): Promise<void> {
  const admin = await superuser();
  try {
    await admin.query("SET session_replication_role = 'replica'");
    await admin.query(LOGIN_ROW, [at, org.orgId, membershipId, result]);
  } finally {
    await admin.end();
  }
}

const LOGIN_ROW = `INSERT INTO public.audit_event
    (occurred_at, org_id, actor_type, actor_id, action, object_type, object_id, result)
  VALUES ($1, $2, 'operator', $3, 'auth.login', 'membership', $3, $4)`;

async function superuser(): Promise<pg.Client> {
  const url = new URL(migratorUrl());
  url.username = 'postgres';
  url.password = encodeURIComponent(process.env['POSTGRES_SUPERUSER_PASSWORD'] ?? '');
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  return client;
}

/** The member has signed in once, as --promote asks, with no row in the activity history. */
async function markSignedIn(
  org: TestOrg,
  { membershipId }: { readonly membershipId: string },
): Promise<void> {
  await withOrg(pool, org.orgId, (tx) =>
    tx.query(
      'UPDATE membership SET first_signed_in_at = now() WHERE id = $1 AND org_id = app_org_id()',
      [membershipId],
    ),
  );
}

interface InviteRow {
  readonly status: string;
  readonly name: string | null;
  readonly email: string | null;
  readonly closed: boolean;
  readonly fulfilled_membership_id: string | null;
}

async function inviteRow(org: TestOrg, inviteId: string): Promise<InviteRow | undefined> {
  return withOrg(pool, org.orgId, async (tx) => {
    const { rows } = await tx.query<InviteRow>(
      `SELECT status, name, email, closed_at IS NOT NULL AS closed, fulfilled_membership_id
       FROM member_invite WHERE id = $1`,
      [inviteId],
    );
    return rows[0];
  });
}

interface MemberRow {
  readonly id: string;
  readonly oidc_sub: string;
  readonly role: string;
  readonly display_name: string | null;
  readonly removed: boolean;
  readonly removed_by: string | null;
  readonly signed_in: boolean;
  readonly cut_off: Date | null;
}

async function members(orgId: OrgId): Promise<MemberRow[]> {
  return withOrg(pool, orgId, async (tx) => {
    const { rows } = await tx.query<MemberRow>(
      `SELECT id, oidc_sub, role, display_name, removed_at IS NOT NULL AS removed, removed_by,
              first_signed_in_at IS NOT NULL AS signed_in, sessions_valid_after AS cut_off
       FROM membership WHERE org_id = app_org_id() ORDER BY created_at, id`,
    );
    return rows;
  });
}

async function member(orgId: OrgId, membershipId: string): Promise<MemberRow> {
  const row = (await members(orgId)).find((m) => m.id === membershipId);
  if (row === undefined) throw new Error(`no member ${membershipId}`);
  return row;
}

async function audits(orgId: OrgId, action: string): Promise<unknown[]> {
  return withOrg(pool, orgId, async (tx) => {
    const { rows } = await tx.query(
      `SELECT actor_type, actor_id, object_type, object_id, result, detail FROM audit_event
       WHERE org_id = app_org_id() AND action = $1 ORDER BY id`,
      [action],
    );
    return rows;
  });
}

const systemRow = (objectType: string, objectId: string, detail: Record<string, unknown>) => ({
  actor_type: 'system',
  actor_id: null,
  object_type: objectType,
  object_id: objectId,
  result: 'success',
  detail,
});

/** Organisations with this name, in every organisation (the definer's read). */
async function organisationsNamed(name: string): Promise<number> {
  return withoutOrg(pool, (tx) =>
    asDefiner(pool, tx, async (definer) => {
      const { rows } = await definer.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM organization WHERE name = $1',
        [name],
      );
      return rows[0]?.n ?? -1;
    }),
  );
}

/**
 * Removes a member as the API does (the removal, then the cut-off and the end of their
 * sessions), but leaves the invites they sent pending, as a change made in the database would.
 */
async function removeMember(org: TestOrg, gone: TestOrg): Promise<void> {
  await withOrg(pool, org.orgId, async (tx) => {
    await tx.query(
      'UPDATE membership SET removed_at = now(), removed_by = $2 WHERE id = $1 AND org_id = app_org_id()',
      [gone.membershipId, org.membershipId],
    );
    await tx.query('SET LOCAL ROLE tinnox_definer');
    await tx.query('SELECT sec.session_revoke_membership($1)', [gone.membershipId]);
    await tx.query('RESET ROLE');
  });
}

/** The provisioning connection, with `before` awaited ahead of every statement; a rejection fails it. */
function intercepted<P extends MigratorPool>(
  real: P,
  before: (text: string, values: readonly unknown[] | undefined) => Promise<void>,
): P {
  const bound = <T extends object>(target: T, key: string | symbol): unknown => {
    const value: unknown = Reflect.get(target, key);
    return typeof value === 'function'
      ? (value as (...args: unknown[]) => unknown).bind(target)
      : value;
  };
  // The tool passes the wrapper to changePreOrg, as it would the pool connectMigrator returned.
  return wrappedMigratorPool(
    new Proxy(real, {
      get(target, key) {
        if (key !== 'connect') return bound(target, key);
        return async () => {
          const client = await target.connect();
          return new Proxy(client, {
            get(inner, name) {
              if (name !== 'query') return bound(inner, name);
              return async (text: string, values?: unknown[]) => {
                await before(text, values);
                return inner.query(text, values);
              };
            },
          });
        };
      },
    }),
  );
}

describe('provision-member fulfil', () => {
  it("adds the member with the invite's role and name, and deletes the invite's details", async () => {
    const org = await createOrg('Provision fulfil');
    const id = await invite(org, {
      name: 'Robin Example',
      email: 'robin@example.com',
      invitedBy: org.membershipId,
    });
    // The e-mail address is compared ignoring case and surrounding spaces.
    const robin = account(' Robin@Example.com ');
    const result = await fulfil(pool, directory({ robin }), {
      inviteId: id,
      username: 'robin',
      confirmedWith: 'TICKET-1',
      executedBy: STAFF,
    });

    expect(result).toMatchObject({ orgId: org.orgId, role: 'editor', reactivated: false });
    expect(await member(org.orgId, result.membershipId)).toMatchObject({
      oidc_sub: robin.subject,
      role: 'editor',
      display_name: 'Robin Example',
      removed: false,
      signed_in: false,
    });
    expect(await inviteRow(org, id)).toEqual({
      status: 'fulfilled',
      name: null,
      email: null,
      closed: true,
      fulfilled_membership_id: result.membershipId,
    });
    expect(await audits(org.orgId, 'membership.create')).toEqual([
      systemRow('membership', result.membershipId, {
        role: 'editor',
        inviteId: id,
        reactivated: false,
        requestRef: inviteReference(id),
        confirmedWith: 'TICKET-1',
        executedBy: STAFF,
      }),
    ]);
    expect(result.lines.join('\n')).not.toMatch(/example\.com/i);

    // The invite is used up, and an id that was never issued is refused.
    const again = (inviteId: string) =>
      refusal(() =>
        fulfil(pool, directory({ robin }), {
          inviteId,
          username: 'robin',
          confirmedWith: 'TICKET-1',
          executedBy: STAFF,
        }),
      );
    expect(await again(id)).toMatch(/not pending \(fulfilled\)/);
    expect(await again(randomUUID())).toMatch(/no invite has this id/);
    expect(await members(org.orgId)).toHaveLength(2);

    // The new Editor signs in.
    const robinSession = await signIn(t, {
      ...org,
      membershipId: result.membershipId,
      oidcSub: robin.subject,
    });
    expect((await robinSession.fetch('/api/displays')).status).toBe(200);
  });

  it('refuses, leaving the invite pending and writing nothing', async () => {
    const org = await createOrg('Provision refusals');
    const elsewhere = await createOrg('Provision refusals, elsewhere');
    const removedAdmin = await addMember(org, 'admin', 'Riley Admin');
    const demotedAdmin = await addMember(org, 'admin', 'Morgan Admin');
    const late = await invite(org, {
      name: 'Late Example',
      email: 'late@example.com',
      invitedBy: org.membershipId,
      seconds: 1,
    });
    const idp = directory({
      late: account('late@example.com'),
      differs: account('someone.else@example.com'),
      'no-email': account(null),
      elsewhere: account('elsewhere@example.com', elsewhere.oidcSub),
      'already-here': account('owner@example.com', org.oidcSub),
      'by-removed': account('by.removed@example.com'),
      'by-demoted': account('by.demoted@example.com'),
    });

    async function refused(
      username: string,
      fixture: { readonly name: string; readonly email: string },
      message: RegExp,
      inviteId?: string,
    ): Promise<void> {
      const id = inviteId ?? (await invite(org, { ...fixture, invitedBy: org.membershipId }));
      const before = await members(org.orgId);
      const created = await audits(org.orgId, 'membership.create');
      expect(
        await refusal(() =>
          fulfil(pool, idp, { inviteId: id, username, confirmedWith: 'T-2', executedBy: STAFF }),
        ),
      ).toMatch(message);
      expect(await inviteRow(org, id)).toEqual({
        status: 'pending',
        name: fixture.name,
        email: fixture.email,
        closed: false,
        fulfilled_membership_id: null,
      });
      expect(await members(org.orgId)).toEqual(before);
      expect(await audits(org.orgId, 'membership.create')).toEqual(created);
    }

    await refused(
      'differs',
      { name: 'Pat Example', email: 'pat@example.com' },
      /e-mail address differs/,
    );
    await refused('no-email', { name: 'Nell Example', email: 'nell@example.com' }, /no e-mail/);
    await refused(
      'elsewhere',
      { name: 'Ellis Elsewhere', email: 'elsewhere@example.com' },
      /another organisation/,
    );
    await refused(
      'already-here',
      { name: 'Owen Owner', email: 'owner@example.com' },
      /already an active member/,
    );

    const byRemoved = await invite(org, {
      name: 'Kai Example',
      email: 'by.removed@example.com',
      invitedBy: removedAdmin.membershipId,
    });
    await removeMember(org, removedAdmin);
    await refused(
      'by-removed',
      { name: 'Kai Example', email: 'by.removed@example.com' },
      /requested the invite was removed or can no longer give this role/,
      byRemoved,
    );

    // An Admin who invited an Editor, then became an Editor in the database (the API's
    // demotion would have cancelled the invite): an Editor gives no role.
    const byDemoted = await invite(org, {
      name: 'Lou Example',
      email: 'by.demoted@example.com',
      invitedBy: demotedAdmin.membershipId,
    });
    await withOrg(pool, org.orgId, (tx) =>
      tx.query("UPDATE membership SET role = 'editor' WHERE id = $1 AND org_id = app_org_id()", [
        demotedAdmin.membershipId,
      ]),
    );
    await refused(
      'by-demoted',
      { name: 'Lou Example', email: 'by.demoted@example.com' },
      /can no longer give this role/,
      byDemoted,
    );

    await waitUntilExpired(org, late);
    await refused('late', { name: 'Late Example', email: 'late@example.com' }, /expired/, late);
  });

  it('refuses when another run adds the same account elsewhere after its check', async () => {
    const org = await createOrg('Provision race');
    const elsewhere = await createOrg('Provision race, elsewhere');
    const id = await invite(org, {
      name: 'Quinn Example',
      email: 'quinn@example.com',
      invitedBy: org.membershipId,
    });
    const quinn = account('quinn@example.com');
    // The other run commits on its own connection between this run's definer read and its insert.
    // This run only waits at its insert: the other run's transaction is opened here, on the
    // test's own path, as a second process would, never inside this run's transaction (U-3).
    const other = new pg.Pool({ connectionString: process.env['TEST_DATABASE_MIGRATOR_URL'] });
    let atInsert: () => void = () => undefined;
    let goOn: () => void = () => undefined;
    const reachedInsert = new Promise<void>((resolve) => {
      atInsert = resolve;
    });
    const otherRunDone = new Promise<void>((resolve) => {
      goOn = resolve;
    });
    let raced = false;
    const racing = intercepted(pool, async (text) => {
      if (raced || !/INSERT INTO membership/.test(text)) return;
      raced = true;
      atInsert();
      await otherRunDone;
    });
    const before = await members(org.orgId);
    try {
      const outcome = refusal(() =>
        fulfil(racing, directory({ quinn }), {
          inviteId: id,
          username: 'quinn',
          confirmedWith: 'T-4',
          executedBy: STAFF,
        }),
      );
      // A run that ends before its insert settles first, and fails the assertions below.
      await Promise.race([reachedInsert, outcome]);
      try {
        await withOrg(other, elsewhere.orgId, (tx) =>
          tx.query(
            "INSERT INTO membership (org_id, oidc_sub, role) VALUES (app_org_id(), $1, 'viewer')",
            [quinn.subject],
          ),
        );
      } finally {
        goOn();
      }
      expect(await outcome).toMatch(/already has a membership, removed or not/);
    } finally {
      await other.end();
    }
    expect(raced).toBe(true);
    expect(await members(org.orgId)).toEqual(before);
    expect(await audits(org.orgId, 'membership.create')).toEqual([]);
    expect(await inviteRow(org, id)).toMatchObject({ status: 'pending', closed: false });
  });

  it("brings a removed member back on their row with the invite's role; their old sessions stay ended", async () => {
    const org = await createOrg('Provision return');
    const casey = await addMember(org, 'admin', 'Casey Example');
    const old = await signIn(t, casey);
    expect((await old.fetch('/api/displays')).status).toBe(200);
    await removeMember(org, casey);
    expect((await old.fetch('/api/displays')).status).toBe(401);
    const before = await member(org.orgId, casey.membershipId);
    expect(before).toMatchObject({ removed: true, signed_in: true });
    const cutOff = before.cut_off;
    if (cutOff === null) throw new Error('the removal set no cut-off');

    const id = await invite(org, {
      role: 'viewer',
      name: 'Casey Returned',
      email: 'casey@example.com',
      invitedBy: org.membershipId,
    });
    const result = await fulfil(
      pool,
      directory({ casey: account('casey@example.com', casey.oidcSub) }),
      { inviteId: id, username: 'casey', confirmedWith: 'TICKET-3', executedBy: STAFF },
    );

    expect(result).toMatchObject({
      membershipId: casey.membershipId,
      role: 'viewer',
      reactivated: true,
    });
    expect(await member(org.orgId, casey.membershipId)).toMatchObject({
      role: 'viewer',
      display_name: 'Casey Returned',
      removed: false,
      removed_by: null,
      signed_in: false,
      cut_off: cutOff,
    });
    expect(await audits(org.orgId, 'membership.create')).toEqual([
      systemRow('membership', casey.membershipId, {
        role: 'viewer',
        inviteId: id,
        reactivated: true,
        requestRef: inviteReference(id),
        confirmedWith: 'TICKET-3',
        executedBy: STAFF,
      }),
    ]);
    // The old session stays ended, and so does a sign-in authenticated before the removal.
    expect((await old.fetch('/api/displays')).status).toBe(401);
    await expect(
      signIn(t, casey, { authTime: new Date(cutOff.getTime() - 60_000) }),
    ).rejects.toThrow(/reauth/);
    expect((await (await signIn(t, casey)).fetch('/api/displays')).status).toBe(200);
  });

  it('a pairing code claimed before the removal cannot be collected after the return', async () => {
    const org = await createOrg('Provision return pairing');
    const owner = await signIn(t, org);
    const display = await createDisplay(owner, org);
    const robin = await addMember(org, 'editor', 'Robin Example');
    const pairing = await newPairing(t);
    const claim = await (
      await signIn(t, robin)
    ).fetch(`/api/displays/${display.id}/claim`, { method: 'POST', json: { code: pairing.code } });
    expect(claim.status).toBe(200);

    // No poll from here on: one while Robin is removed would expire the claim anyway.
    const removed = await owner.fetch(`/api/members/${robin.membershipId}/remove`, {
      method: 'POST',
    });
    expect(removed.status).toBe(200);
    const invited = await owner.fetch('/api/invites', {
      method: 'POST',
      json: { name: 'Robin Example', email: 'robin@example.com', role: 'viewer' },
    });
    expect(invited.status).toBe(201);
    const { id } = (await invited.json()) as { id: string };
    expect(
      await fulfil(pool, directory({ robin: account('robin@example.com', robin.oidcSub) }), {
        inviteId: id,
        username: 'robin',
        confirmedWith: 'TICKET-5',
        executedBy: STAFF,
      }),
    ).toMatchObject({ membershipId: robin.membershipId, role: 'viewer', reactivated: true });

    const poll = await pollPairing(t, pairing);
    expect(poll.status).toBe(200);
    expect(await poll.json()).toEqual({ status: 'consumed' });
    const registrations = await withOrg(pool, org.orgId, async (tx) => {
      const { rows } = await tx.query('SELECT id FROM player_registration WHERE display_id = $1', [
        display.id,
      ]);
      return rows;
    });
    expect(registrations).toEqual([]);
  });

  it('D22: an alert address added before the removal cannot be confirmed after the return', async () => {
    const org = await createOrg('Provision return alert address');
    const owner = await signIn(t, org);
    const robin = await addMember(org, 'admin', 'Robin Example');
    const added = await addAlertAddress(await signIn(t, robin), 'before-removal@example.com');
    expect(added.status).toBe(201);
    const { id: addressId } = (await added.json()) as { id: string };
    const token = lastConfirmationToken(t);

    const removed = await owner.fetch(`/api/members/${robin.membershipId}/remove`, {
      method: 'POST',
    });
    expect(removed.status).toBe(200);
    const invited = await owner.fetch('/api/invites', {
      method: 'POST',
      json: { name: 'Robin Example', email: 'robin@example.com', role: 'admin' },
    });
    expect(invited.status).toBe(201);
    const { id } = (await invited.json()) as { id: string };
    expect(
      await fulfil(pool, directory({ robin: account('robin@example.com', robin.oidcSub) }), {
        inviteId: id,
        username: 'robin',
        confirmedWith: 'TICKET-6',
        executedBy: STAFF,
      }),
    ).toMatchObject({ membershipId: robin.membershipId, role: 'admin', reactivated: true });

    // Robin is an active Admin again, and the cut-off of the removal still stands.
    const statuses = async (): Promise<Record<string, string>> => {
      const list = (await (await owner.fetch('/api/alert-recipients')).json()) as {
        items: { id: string; status: string }[];
      };
      return Object.fromEntries(list.items.map((r) => [r.id, r.status]));
    };
    expect((await confirmAlertAddress(t, token)).status).toBe(404);
    expect(await statuses()).toEqual({ [addressId]: 'expired' });

    // An address Robin adds after the return confirms.
    const again = await addAlertAddress(await signIn(t, robin), 'after-return@example.com');
    expect(again.status).toBe(201);
    const { id: laterId } = (await again.json()) as { id: string };
    expect((await confirmAlertAddress(t, lastConfirmationToken(t))).status).toBe(204);
    expect(await statuses()).toEqual({ [addressId]: 'expired', [laterId]: 'confirmed' });
  });
});

describe('provision-member pending', () => {
  it('expires and audits the invites past their date in every organisation, and lists the rest', async () => {
    const a = await createOrg('Provision pending A');
    const b = await createOrg('Provision pending B');
    const expiredA = await invite(a, {
      role: 'viewer',
      name: 'Sky Example',
      email: 'sky@example.com',
      invitedBy: a.membershipId,
      seconds: 1,
    });
    const expiredB = await invite(b, {
      role: 'admin',
      name: 'Sky Example',
      email: 'sky@example.com',
      invitedBy: b.membershipId,
      seconds: 1,
    });
    const waiting = await invite(a, {
      name: 'Drew Example',
      email: 'drew@example.com',
      invitedBy: a.membershipId,
    });
    await waitUntilExpired(a, expiredA);
    await waitUntilExpired(b, expiredB);

    const idp = directory();
    const result = await pending(pool, idp, { executedBy: STAFF });

    expect(idp.reads).toBe(0);
    expect(result.expired).toBeGreaterThanOrEqual(2);
    for (const [org, id, role] of [
      [a, expiredA, 'viewer'],
      [b, expiredB, 'admin'],
    ] as const) {
      expect(await inviteRow(org, id)).toMatchObject({
        status: 'expired',
        name: null,
        email: null,
        closed: true,
      });
      expect(await audits(org.orgId, 'invite.cancel')).toEqual([
        systemRow('invite', id, { role, reason: 'expired', executedBy: STAFF }),
      ]);
    }
    expect(await inviteRow(a, waiting)).toMatchObject({ status: 'pending', name: 'Drew Example' });
    const listed = result.invites.map((item) => item.id);
    expect(listed).not.toContain(expiredA);
    expect(listed).not.toContain(expiredB);
    expect(result.invites.find((item) => item.id === waiting)).toMatchObject({
      reference: inviteReference(waiting),
      orgId: a.orgId,
      orgName: 'Provision pending A',
      role: 'editor',
      name: 'Drew Example',
      email: 'drew@example.com',
    });
    expect(
      result.lines.some(
        (line) => line.includes(inviteReference(waiting)) && line.includes('drew@example.com'),
      ),
    ).toBe(true);
  });

  it('shows "?" for what a command line would run in an address or a name, and says so', async () => {
    // Stored before the address rule refused it; the database's own rule still takes it.
    const org = await createOrg('Provision pending, command characters');
    const both = await invite(org, {
      name: 'Ash `id` Example',
      email: '$(id)@example.com',
      invitedBy: org.membershipId,
    });
    const named = await invite(org, {
      name: "Pat O'Neil & Co",
      email: 'pat@example.com',
      invitedBy: org.membershipId,
    });
    const plain = await invite(org, {
      name: "Kai O'Neil",
      email: "kai.o'neil@example.com",
      invitedBy: org.membershipId,
    });

    const { invites, lines } = await pending(pool, directory(), { executedBy: STAFF });

    const at = (id: string) => lines.findIndex((line) => line.includes(inviteReference(id)));
    expect(lines[at(both)]).toContain('  Ash ?id? Example <??id?@example.com>  ');
    expect(lines[at(both) + 1]?.trim()).toBe(
      'This address holds characters that a command line would run. Do not type or paste it into a command. Ask the customer to cancel this invite and send a new one with a plain address.',
    );
    expect(lines[at(named)]).toContain("  Pat O'Neil ? Co <pat@example.com>  ");
    expect(lines[at(named) + 1]?.trim()).toBe(
      'This name holds characters that a command line would run; they are shown as ?. Do not type or paste it into a command.',
    );
    expect(lines[at(plain)]).toContain("  Kai O'Neil <kai.o'neil@example.com>  ");
    expect(lines[at(plain) + 1] ?? '').not.toMatch(/characters that a command line/);
    // What the command found is as stored.
    expect(invites.find(({ id }) => id === both)).toMatchObject({ email: '$(id)@example.com' });
  });

  // Adoption plan step 20: the expiry statement writes its own audit rows, and a run whose
  // statement wrote none says that nothing changed. It still commits and lists.
  it('with nothing past its date, expires nothing, writes no audit row and lists the rest', async () => {
    const org = await createOrg('Provision pending, nothing due');
    const waiting = await invite(org, {
      name: 'Robin Example',
      email: 'robin@example.com',
      invitedBy: org.membershipId,
    });
    // Whatever earlier cases left past its date goes with this run.
    await pending(pool, directory(), { executedBy: STAFF });

    const result = await pending(pool, directory(), { executedBy: STAFF });

    expect(result.expired).toBe(0);
    expect(result.lines[0]).toBe(
      'Expired 0 invite(s); their names and e-mail addresses are deleted.',
    );
    expect(result.invites.map((item) => item.id)).toContain(waiting);
    expect(await inviteRow(org, waiting)).toMatchObject({ status: 'pending' });
    expect(await audits(org.orgId, 'invite.cancel')).toEqual([]);
  });
});

describe('provision-member set-name and mfa-reset', () => {
  it('set-name names an active member by membership id or username, and refuses a taken name or a removed member', async () => {
    const org = await createOrg('Provision names');
    const editor = await addMember(org, 'editor');
    const gone = await addMember(org, 'viewer');
    await removeMember(org, gone);
    const idp = directory({ 'org-owner': account('owner@example.com', org.oidcSub) });
    const args = { requestRef: 'REQ-7', executedBy: STAFF };

    expect(
      await setName(pool, idp, {
        ...args,
        target: { membershipId: editor.membershipId },
        name: 'Jordan Example',
      }),
    ).toMatchObject({ membershipId: editor.membershipId });
    await setName(pool, idp, {
      ...args,
      requestRef: 'REQ-8',
      target: { username: 'org-owner' },
      name: 'Taylor Example',
    });

    // A repeated run (after "outcome unknown", say) changes nothing and writes no audit row.
    const again = await setName(pool, idp, {
      ...args,
      requestRef: 'REQ-7B',
      target: { membershipId: editor.membershipId },
      name: 'Jordan Example',
    });
    expect(again).toMatchObject({ membershipId: editor.membershipId });
    expect(again.lines.join('\n')).toMatch(/nothing changed/);

    expect((await member(org.orgId, editor.membershipId)).display_name).toBe('Jordan Example');
    expect((await member(org.orgId, org.membershipId)).display_name).toBe('Taylor Example');
    expect(await audits(org.orgId, 'membership.update')).toEqual([
      systemRow('membership', editor.membershipId, {
        fields: ['displayName'],
        requestRef: 'REQ-7',
        executedBy: STAFF,
      }),
      systemRow('membership', org.membershipId, {
        fields: ['displayName'],
        requestRef: 'REQ-8',
        executedBy: STAFF,
      }),
    ]);
    expect(
      await refusal(() =>
        setName(pool, idp, {
          ...args,
          target: { membershipId: editor.membershipId },
          name: 'taylor example',
        }),
      ),
    ).toMatch(/Name in use/);
    expect(
      await refusal(() =>
        setName(pool, idp, {
          ...args,
          target: { membershipId: gone.membershipId },
          name: 'Gone Example',
        }),
      ),
    ).toMatch(/removed/);
    // A pending invite's name is taken until TINNOX fulfils or closes the invite.
    await invite(org, {
      name: 'Riley Waiting',
      email: 'riley@example.com',
      invitedBy: org.membershipId,
    });
    expect(
      await refusal(() =>
        setName(pool, idp, {
          ...args,
          target: { membershipId: editor.membershipId },
          name: 'riley waiting',
        }),
      ),
    ).toMatch(/invite waiting for TINNOX uses this name/);
    expect((await member(org.orgId, editor.membershipId)).display_name).toBe('Jordan Example');
    expect(await audits(org.orgId, 'membership.update')).toHaveLength(2);
  });

  it('mfa-reset ends the sessions and sets the cut-off; with another active Owner it needs --confirmed-with', async () => {
    const org = await createOrg('Provision mfa');
    const second = await addMember(org, 'owner');
    const lone = await createOrg('Provision mfa, alone');
    const session = await signIn(t, second);
    const idp = directory({
      'second-owner': account('second@example.com', second.oidcSub),
      'lone-owner': account('lone@example.com', lone.oidcSub),
    });
    const args = { username: 'second-owner', requestRef: 'REQ-9', executedBy: STAFF };

    expect(await refusal(() => mfaReset(pool, idp, { ...args, confirmedWith: null }))).toMatch(
      /--confirmed-with/,
    );
    expect((await session.fetch('/api/displays')).status).toBe(200);
    expect((await member(org.orgId, second.membershipId)).cut_off).toBeNull();

    const result = await mfaReset(pool, idp, { ...args, confirmedWith: 'CALL-1' });
    expect(result).toMatchObject({ membershipId: second.membershipId, sessionsEnded: 1 });
    expect((await session.fetch('/api/displays')).status).toBe(401);
    expect((await member(org.orgId, second.membershipId)).cut_off).toBeInstanceOf(Date);
    expect(await audits(org.orgId, 'membership.mfa_reset')).toEqual([
      systemRow('membership', second.membershipId, {
        requestRef: 'REQ-9',
        executedBy: STAFF,
        confirmedWith: 'CALL-1',
        sessionsEnded: 1,
      }),
    ]);
    // A browser still signed in at the identity provider must sign in again.
    await expect(signIn(t, second, { authTime: new Date(Date.now() - 60_000) })).rejects.toThrow(
      /reauth/,
    );

    // An Admin can confirm an Owner's reset too.
    const withAdmin = await createOrg('Provision mfa, one Admin');
    await addMember(withAdmin, 'admin');
    const oneOwner = directory({ sole: account('sole@example.com', withAdmin.oidcSub) });
    expect(
      await refusal(() =>
        mfaReset(pool, oneOwner, { ...args, username: 'sole', confirmedWith: null }),
      ),
    ).toMatch(/--confirmed-with/);
    expect((await member(withAdmin.orgId, withAdmin.membershipId)).cut_off).toBeNull();

    // Nobody else in the organisation to ask: no confirmation.
    expect(
      await mfaReset(pool, idp, {
        username: 'lone-owner',
        requestRef: 'REQ-10',
        executedBy: STAFF,
        confirmedWith: null,
      }),
    ).toMatchObject({ membershipId: lone.membershipId, sessionsEnded: 0 });
  });
});

describe('the customer a member command acts on', () => {
  it('is named in the first line of what set-name, mfa-reset and restore-owner say', async () => {
    // A mistyped username or id can be another customer's: the line shows whose it was.
    const name = `Named "first" \u202e${randomUUID().slice(0, 8)}`;
    const org = await createOrg(name);
    const heading = `Organisation ${JSON.stringify(name.replace('\u202e', '?'))} (${org.orgId}):`;
    const editor = await addMember(org, 'editor');
    await signIn(t, editor);
    const idp = directory({
      editor: account('editor@example.com', editor.oidcSub),
      quinn: account('quinn@example.com'),
    });
    const rename = () =>
      setName(pool, idp, {
        target: { membershipId: editor.membershipId },
        name: 'Jordan Example',
        requestRef: 'REQ-41',
        executedBy: STAFF,
      });
    expect((await rename()).lines).toEqual([
      heading,
      `Name set for membership ${editor.membershipId}.`,
    ]);
    expect((await rename()).lines).toEqual([
      heading,
      `Membership ${editor.membershipId} already has this name; nothing changed.`,
    ]);

    const reset = (confirmedWith: string | null) =>
      mfaReset(pool, idp, {
        username: 'editor',
        requestRef: 'REQ-42',
        executedBy: STAFF,
        confirmedWith,
      });
    // The refusal too: staff read it before they reset the account at the identity provider.
    expect(await refusal(() => reset(null))).toBe(
      `organisation ${JSON.stringify(name.replace('\u202e', '?'))} (${org.orgId}) has another active Owner or Admin: confirm the reset with them first, then pass --confirmed-with <ref>`,
    );
    expect((await reset('CALL-2')).lines).toEqual([
      heading,
      `Membership ${editor.membershipId}: 1 session(s) ended; the next sign-in asks for the password and one-time code.`,
      'Sign the user out at the identity provider too.',
    ]);

    const promoted = await restoreOwner(pool, idp, {
      ...RESTORE,
      mode: 'promote',
      membershipId: editor.membershipId,
    });
    expect(promoted.lines).toEqual([heading, `Membership ${editor.membershipId} is now an Owner.`]);

    const solo = await createOrg('Named first, successor');
    const restored = await restoreOwner(pool, idp, {
      ...RESTORE,
      mode: 'successor',
      successor: { username: 'quinn', name: 'Quinn Example' },
      replaces: [solo.membershipId],
    });
    expect(restored.lines.slice(0, 2)).toEqual([
      `Organisation "Named first, successor" (${solo.orgId}):`,
      `Owner membership ${restored.ownerId} created.`,
    ]);
  });
});

describe('provision-member org-create', () => {
  it('makes the organisation, its site and its Owners, and refuses an account that already has a membership', async () => {
    // A try-out (--try-out): no licence.
    const existing = await createOrg('Provision org-create, existing');
    const avery = account('avery@example.com');
    const blake = account('blake@example.com');
    const idp = directory({
      avery,
      blake,
      taken: account('taken@example.com', existing.oidcSub),
      disabled: { ...account('off@example.com'), enabled: false },
    });
    const orgName = `Provisioned ${randomUUID().slice(0, 8)}`;
    const args = {
      orgName,
      timezone: 'Australia/Perth',
      siteName: 'Main site',
      owners: [
        { username: 'avery', name: 'Avery Example' },
        { username: 'blake', name: 'Blake Example' },
      ],
      requestRef: 'REQ-11',
      executedBy: STAFF,
      licence: 'try-out' as const,
      contacts: null,
    };

    const started = Date.now();
    // Told before anything is written, so staff can look the organisation up if the run is lost.
    const told: { line: string; made: Promise<number> }[] = [];
    const result = await orgCreate(pool, idp, args, (line) => {
      told.push({ line, made: organisationsNamed(orgName) });
    });
    expect(told.map(({ line }) => line)).toEqual([
      `New organisation id: ${result.orgId}. If this command ends without saying that the organisation was created, that it was refused or that nothing was written, run \`licence-list --org ${result.orgId}\` before you run it again. The answer "no organisation has this id" means that nothing was created.`,
    ]);
    expect(await told[0]?.made).toBe(0);
    // Perth is 8 hours ahead of UTC all year. The minute is the database's, so either side counts.
    const perth = (at: number) => new Date(at + 8 * 3_600_000).toISOString();
    const minutes = [-1, 0, 1, 2].map((n) => perth(started + n * 60_000).slice(11, 16));
    const zone = result.lines.find((line) => line.startsWith('Time zone '));
    expect(zone).toMatch(
      /^Time zone Australia\/Perth: the time there is now [A-Z][a-z]+ \d+ [A-Z][a-z]+ \d{4} at \d\d:\d\d\.$/,
    );
    expect(minutes).toContain(zone?.slice(-6, -1));
    expect(result.licenceNumber).toBeNull();
    expect(await licences(result.orgId)).toEqual([]);
    expect(await audits(result.orgId, 'org.licence_grant')).toEqual([]);
    expect(result.lines).toContain('A try-out: no licence was written.');
    expect(result.lines).toContain('State: try-out (no licence has counted yet), limit 0 screens.');

    const site = await withOrg(pool, result.orgId, (tx) =>
      tx.query(
        `SELECT o.name AS org_name, s.name, s.timezone
         FROM site s JOIN organization o ON o.id = s.org_id WHERE s.id = $1`,
        [result.siteId],
      ),
    );
    expect(site.rows).toEqual([
      { org_name: orgName, name: 'Main site', timezone: 'Australia/Perth' },
    ]);
    const owners = await members(result.orgId);
    expect(owners).toHaveLength(2);
    for (const [index, person] of [avery, blake].entries()) {
      expect(owners.find((m) => m.id === result.ownerIds[index])).toMatchObject({
        oidc_sub: person.subject,
        role: 'owner',
        display_name: args.owners[index]?.name,
      });
    }
    expect(await audits(result.orgId, 'membership.create')).toEqual(
      result.ownerIds.map((id) =>
        systemRow('membership', id, {
          role: 'owner',
          inviteId: null,
          reactivated: false,
          requestRef: 'REQ-11',
          executedBy: STAFF,
          reason: 'org_create',
        }),
      ),
    );
    const owner = await signIn(t, {
      orgId: result.orgId,
      siteId: result.siteId,
      membershipId: result.ownerIds[0] ?? '',
      oidcSub: avery.subject,
    });
    expect((await owner.fetch('/api/members')).status).toBe(200);

    const never = `Never made ${randomUUID().slice(0, 8)}`;
    for (const [username, message] of [
      ['taken', /already has a membership/],
      ['disabled', /disabled/],
      ['nobody', /no identity-provider account/],
      // One organisation per person: a second run with the same accounts is refused.
      ['avery', /already has a membership/],
    ] as const) {
      expect(
        await refusal(() =>
          orgCreate(pool, idp, {
            ...args,
            orgName: never,
            owners: [{ username, name: 'Never Example' }],
          }),
        ),
      ).toMatch(message);
    }
    expect(await organisationsNamed(never)).toBe(0);
  });
});

describe('provision-member restore-owner', () => {
  it('refuses equal staff ids with exit 2, before it reads anything', async () => {
    const outcome = await promisify(execFile)(
      join(repoRoot, 'node_modules', '.bin', 'tsx'),
      [
        'scripts/provision-member.ts',
        'restore-owner',
        '--request-ref',
        'REQ-12',
        '--executed-by',
        STAFF,
        '--approved-by',
        STAFF,
        '--promote',
        randomUUID(),
      ],
      { cwd: repoRoot, env: { ...process.env, DATABASE_MIGRATOR_URL: '' } },
    ).then(
      () => ({ code: 0, stderr: '' }),
      (error: { code?: number; stderr?: string }) => ({
        code: error.code,
        stderr: error.stderr ?? '',
      }),
    );
    expect(outcome.code).toBe(2);
    expect(outcome.stderr).toMatch(/second person/);
  });

  it('says that nothing was written when no command could start', async () => {
    const outcome = await promisify(execFile)(
      join(repoRoot, 'node_modules', '.bin', 'tsx'),
      ['scripts/provision-member.ts', 'licence-list', '--org', randomUUID()],
      // Nothing listens on port 1.
      {
        cwd: repoRoot,
        env: { ...process.env, DATABASE_MIGRATOR_URL: 'postgres://tinnox_migrator@127.0.0.1:1/x' },
      },
    ).then(
      () => null,
      (error: { code?: number; stderr?: string }) => error,
    );
    expect(outcome?.code).toBe(1);
    expect(outcome?.stderr?.trimEnd().split('\n')).toEqual([
      expect.stringContaining('ECONNREFUSED'),
      'Nothing was written.',
    ]);
  });

  it('--promote makes a signed-in member an Owner, and refuses one who never signed in', async () => {
    const org = await createOrg('Provision promote');
    const admin = await addMember(org, 'admin', 'Harper Admin');
    const promote = () =>
      restoreOwner(pool, directory(), {
        ...RESTORE,
        mode: 'promote',
        membershipId: admin.membershipId,
      });

    expect(await refusal(promote)).toMatch(/signed in at least once/);
    expect((await member(org.orgId, admin.membershipId)).role).toBe('admin');

    await signIn(t, admin);
    expect(await promote()).toMatchObject({ ownerId: admin.membershipId, removedIds: [] });
    expect((await member(org.orgId, admin.membershipId)).role).toBe('owner');
    expect(await audits(org.orgId, 'membership.role_change')).toEqual([
      systemRow('membership', admin.membershipId, {
        from: 'admin',
        to: 'owner',
        sessionsEnded: 0,
        invitesCancelled: 0,
        reason: 'owner_recovery',
        ...APPROVAL,
      }),
    ]);

    // Again, now that they are an Owner, and a member who was removed: refused, nothing changed.
    const removed = await addMember(org, 'editor', 'Remy Removed');
    await signIn(t, removed);
    await removeMember(org, removed);
    const before = await members(org.orgId);
    expect(await refusal(promote)).toMatch(/already an Owner/);
    expect(
      await refusal(() =>
        restoreOwner(pool, directory(), {
          ...RESTORE,
          mode: 'promote',
          membershipId: removed.membershipId,
        }),
      ),
    ).toBe(
      'the member was removed. A removed member comes back only through an invite that an active Owner or Admin asks for (`fulfil`); --successor takes an account that was never a member of any organisation',
    );
    expect(await members(org.orgId)).toEqual(before);
    expect(await audits(org.orgId, 'membership.role_change')).toHaveLength(1);
  });

  it('--successor leaves exactly one active Owner, the successor', async () => {
    const org = await createOrg('Provision successor');
    const gone = await addMember(org, 'editor');
    await removeMember(org, gone);
    const old = await signIn(t, org);
    await signedInAt(org, org, new Date());
    const request = await invite(org, {
      role: 'admin',
      name: 'Old Request',
      email: 'old.request@example.com',
      invitedBy: org.membershipId,
    });
    const quinn = account('quinn@example.com');
    const rowan = account('rowan@example.com');
    const idp = directory({
      quinn,
      rowan,
      disabled: { ...account('disabled@example.com'), enabled: false },
    });

    // An account that cannot sign in would leave the organisation with no Owner who can.
    expect(
      await refusal(() =>
        restoreOwner(pool, idp, {
          ...RESTORE,
          mode: 'successor',
          successor: { username: 'disabled', name: 'Dale Disabled' },
          replaces: [org.membershipId],
        }),
      ),
    ).toMatch(/account is disabled/);
    expect((await members(org.orgId)).filter((m) => !m.removed)).toMatchObject([
      { id: org.membershipId, role: 'owner' },
    ]);

    const result = await restoreOwner(pool, idp, {
      ...RESTORE,
      usedRecently: [org.membershipId],
      mode: 'successor',
      successor: { username: 'quinn', name: 'Quinn Example' },
      replaces: [org.membershipId],
    });

    expect(result).toMatchObject({
      removedIds: [org.membershipId],
      sessionsEnded: 1,
      invitesCancelled: 1,
    });
    const all = await members(org.orgId);
    expect(all.filter((m) => !m.removed)).toMatchObject([
      { id: result.ownerId, oidc_sub: quinn.subject, role: 'owner', display_name: 'Quinn Example' },
    ]);
    expect(all.find((m) => m.id === org.membershipId)).toMatchObject({
      role: 'owner',
      removed: true,
      removed_by: null,
    });
    expect((await old.fetch('/api/displays')).status).toBe(401);
    expect(await inviteRow(org, request)).toMatchObject({
      status: 'cancelled',
      name: null,
      email: null,
    });
    expect(await audits(org.orgId, 'invite.cancel')).toEqual([
      systemRow('invite', request, { role: 'admin', reason: 'inviter_removed', executedBy: STAFF }),
    ]);
    expect(await audits(org.orgId, 'membership.create')).toEqual([
      systemRow('membership', result.ownerId, {
        role: 'owner',
        inviteId: null,
        reactivated: false,
        reason: 'owner_recovery',
        ...APPROVAL,
        usedRecently: [org.membershipId],
      }),
    ]);
    expect(await audits(org.orgId, 'membership.remove')).toEqual([
      systemRow('membership', org.membershipId, {
        previousRole: 'owner',
        sessionsEnded: 1,
        invitesCancelled: 1,
        reason: 'owner_recovery',
        ...APPROVAL,
        usedRecently: [org.membershipId],
      }),
    ]);
    const successor = await signIn(t, {
      ...org,
      membershipId: result.ownerId,
      oidcSub: quinn.subject,
    });
    expect((await successor.fetch('/api/members')).status).toBe(200);

    // Someone else is still active: promote them instead.
    const busy = await createOrg('Provision successor, busy');
    await addMember(busy, 'viewer');
    expect(
      await refusal(() =>
        restoreOwner(pool, idp, {
          ...RESTORE,
          mode: 'successor',
          successor: { username: 'rowan', name: 'Rowan Example' },
          replaces: [busy.membershipId],
        }),
      ),
    ).toMatch(/first id has 2 active members, and you named 1 of them;/);
    expect((await members(busy.orgId)).filter((m) => !m.removed)).toHaveLength(2);
  });

  it('--replaces, given for everyone who is gone, leaves only the new Owner', async () => {
    // Both Owners are gone, and the one other member has never signed in, so nobody can be promoted.
    const org = await createOrg('Provision successor, both Owners gone');
    const second = await addMember(org, 'owner', 'Sasha Second');
    const editor = await addMember(org, 'editor', 'Eden Editor');
    const sessions = [await signIn(t, org), await signIn(t, second)];
    for (const owner of [org, second]) await signedInAt(org, owner, new Date());
    const requests = [
      await invite(org, { name: 'One', email: 'one@example.com', invitedBy: org.membershipId }),
      await invite(org, { name: 'Two', email: 'two@example.com', invitedBy: second.membershipId }),
      await invite(org, { name: 'Tre', email: 'tre@example.com', invitedBy: second.membershipId }),
    ];
    const quinn = account('quinn@example.com');

    const result = await restoreOwner(pool, directory({ quinn }), {
      ...RESTORE,
      usedRecently: [second.membershipId, org.membershipId],
      mode: 'successor',
      successor: { username: 'quinn', name: 'Quinn Example' },
      replaces: [editor.membershipId, second.membershipId, org.membershipId],
    });

    const gone = [
      { id: org.membershipId, previousRole: 'owner', sessionsEnded: 1, invitesCancelled: 1 },
      { id: second.membershipId, previousRole: 'owner', sessionsEnded: 1, invitesCancelled: 2 },
      { id: editor.membershipId, previousRole: 'editor', sessionsEnded: 0, invitesCancelled: 0 },
    ];
    expect(result).toEqual({
      ownerId: result.ownerId,
      removedIds: gone.map(({ id }) => id),
      sessionsEnded: 2,
      invitesCancelled: 3,
      lines: [
        `Organisation "Provision successor, both Owners gone" (${org.orgId}):`,
        `Owner membership ${result.ownerId} created.`,
        `Membership ${org.membershipId} (Owner) removed: 1 session(s) ended, 1 invite(s) cancelled.`,
        `Membership ${second.membershipId} (Owner) removed: 1 session(s) ended, 2 invite(s) cancelled.`,
        `Membership ${editor.membershipId} (Editor) removed: 0 session(s) ended, 0 invite(s) cancelled.`,
        'Disable the identity-provider account of everyone removed.',
      ],
    });
    expect((await members(org.orgId)).filter((m) => !m.removed)).toMatchObject([
      { id: result.ownerId, oidc_sub: quinn.subject, role: 'owner', display_name: 'Quinn Example' },
    ]);
    for (const session of sessions) {
      expect((await session.fetch('/api/displays')).status).toBe(401);
    }
    for (const request of requests) {
      expect(await inviteRow(org, request)).toMatchObject({ status: 'cancelled', email: null });
    }
    expect(await audits(org.orgId, 'invite.cancel')).toHaveLength(3);
    expect(await audits(org.orgId, 'membership.create')).toHaveLength(1);
    expect(await audits(org.orgId, 'membership.remove')).toEqual(
      gone.map(({ id, ...detail }) =>
        systemRow('membership', id, {
          ...detail,
          reason: 'owner_recovery',
          ...APPROVAL,
          usedRecently: [second.membershipId, org.membershipId],
        }),
      ),
    );
  });

  it('stops for everyone it takes for gone who signed in within 7 days, until --used-recently names each', async () => {
    const day = (at: Date) =>
      new Intl.DateTimeFormat('en-AU', { dateStyle: 'long', timeZone: 'Australia/Sydney' }).format(
        at,
      );
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000);
    const [ownerLast, editorLast] = [ago(3), ago(6.9)];
    const org = await createOrg('Provision used recently');
    const second = await addMember(org, 'owner', 'Sasha Second');
    const editor = await addMember(org, 'editor', 'Eden Editor');
    const quiet = await addMember(org, 'viewer', 'Vic Viewer');
    await signedInAt(org, org, ownerLast);
    await signedInAt(org, org, ago(5));
    await signedInAt(org, second, ago(8));
    await signedInAt(org, editor, ago(8));
    await signedInAt(org, editor, editorLast);
    // Not a sign-in: refused at the door, and a sign-in long ago.
    await signedInAt(org, quiet, ago(1), 'denied');
    await signedInAt(org, quiet, ago(300));
    await markSignedIn(org, editor);
    const before = await members(org.orgId);
    const everyone = [org, second, editor, quiet].map(({ membershipId }) => membershipId);
    const quinn = account('quinn@example.com');
    const replace = (...usedRecently: string[]) =>
      restoreOwner(pool, directory({ quinn }), {
        ...APPROVAL,
        usedRecently,
        mode: 'successor',
        successor: { username: 'quinn', name: 'Quinn Example' },
        replaces: everyone,
      });
    const promote = (membershipId: string, ...usedRecently: string[]) =>
      restoreOwner(pool, directory(), {
        ...APPROVAL,
        usedRecently,
        mode: 'promote',
        membershipId,
      });

    // Everyone who was here lately, in one refusal.
    const stops = (id: string, role: string, last: Date) =>
      `Membership ${id} (${role}) last signed in to TINNOX on ${day(last)}. Nothing was written. Check with that person first; if they are really gone, run the command again with --used-recently ${id}.`;
    const ownerStops = stops(org.membershipId, 'Owner', ownerLast);
    const editorStops = stops(editor.membershipId, 'Editor', editorLast);
    expect(await refusal(() => replace())).toBe([ownerStops, editorStops].join('\n'));
    // Naming one person does not let the other go.
    expect(await refusal(() => replace(org.membershipId))).toBe(editorStops);
    expect(await refusal(() => replace(editor.membershipId))).toBe(ownerStops);

    // An id it does not stop for: here long ago, another customer's member who was here today, nobody.
    const stray = (id: string) =>
      `--used-recently names ${id}, but the command does not stop for that id: it is not somebody this command checks, or they did not sign in within the last 7 days. Nothing was written. Run the command again without --used-recently for this id.`;
    const other = await createOrg('Provision used recently, another customer');
    await signedInAt(other, other, ago(0));
    const nobody = randomUUID();
    for (const id of [second.membershipId, quiet.membershipId, other.membershipId, nobody]) {
      expect(await refusal(() => replace(org.membershipId, editor.membershipId, id))).toBe(
        stray(id),
      );
    }
    expect(await refusal(() => replace(editor.membershipId, nobody))).toBe(
      [ownerStops, stray(nobody)].join('\n'),
    );

    // --promote asks about the Owners, not about the member it makes an Owner.
    expect(await refusal(() => promote(editor.membershipId))).toBe(
      `Owner ${org.membershipId} last signed in to TINNOX on ${day(ownerLast)}. Nothing was written. Ask that Owner first: while a licence or a trial counts, they can make this person an Owner on the Users page. If that Owner is really gone, run the command again with --used-recently ${org.membershipId}.`,
    );
    expect(
      await refusal(() => promote(editor.membershipId, org.membershipId, editor.membershipId)),
    ).toBe(stray(editor.membershipId));
    expect(await members(org.orgId)).toEqual(before);
    for (const action of ['membership.create', 'membership.remove', 'membership.role_change']) {
      expect(await audits(org.orgId, action)).toEqual([]);
    }

    // With each of them named it goes on, and every membership row says who was named.
    await promote(editor.membershipId, org.membershipId);
    expect(await audits(org.orgId, 'membership.role_change')).toEqual([
      systemRow('membership', editor.membershipId, {
        from: 'editor',
        to: 'owner',
        sessionsEnded: 0,
        invitesCancelled: 0,
        reason: 'owner_recovery',
        ...APPROVAL,
        usedRecently: [org.membershipId],
      }),
    ]);
    const named = [org.membershipId, editor.membershipId];
    const { ownerId } = await replace(...named);
    expect((await members(org.orgId)).filter((m) => !m.removed)).toMatchObject([{ id: ownerId }]);
    for (const action of ['membership.create', 'membership.remove']) {
      const rows = await audits(org.orgId, action);
      expect(rows).toHaveLength(action === 'membership.create' ? 1 : 4);
      for (const row of rows) expect(row).toMatchObject({ detail: { usedRecently: named } });
    }
  });

  it.each(['promote', 'successor'] as const)(
    '--%s waits for an Owner who is signing in, and then stops',
    async (mode) => {
      const org = await createOrg(`Provision sign-in under way, ${mode}`);
      const editor = await addMember(org, 'editor', 'Eden Editor');
      await markSignedIn(org, editor);
      // As the sign-in does: the member's row first, its audit row last, both in one transaction.
      const signingIn = await superuser();
      try {
        await signingIn.query('BEGIN');
        await signingIn.query("SET LOCAL session_replication_role = 'replica'");
        await signingIn.query('SELECT 1 FROM public.membership WHERE id = $1 FOR NO KEY UPDATE', [
          org.membershipId,
        ]);
        await signingIn.query(LOGIN_ROW, [new Date(), org.orgId, org.membershipId, 'success']);
        const run = restoreOwner(pool, directory({ quinn: account('quinn@example.com') }), {
          ...RESTORE,
          ...(mode === 'promote'
            ? { mode, membershipId: editor.membershipId }
            : {
                mode,
                successor: { username: 'quinn', name: 'Quinn Example' },
                replaces: [org.membershipId, editor.membershipId],
              }),
        }).then(
          () => 'an Owner was made',
          (error: unknown) => (error instanceof Error ? error.message : String(error)),
        );
        await waitForLockWaiters(
          t.testSql('reads which backend waits for the row of the Owner who is signing in'),
          backendPid(signingIn),
          1,
          'the run never waited for the Owner who is signing in',
          { waiter: run },
        );
        await signingIn.query('COMMIT');
        expect(await run).toMatch(
          new RegExp(
            `^${mode === 'promote' ? `Owner ${org.membershipId}` : `Membership ${org.membershipId} \\(Owner\\)`} last signed in to TINNOX on `,
            'u',
          ),
        );
      } finally {
        await signingIn.end();
      }
      expect((await members(org.orgId)).filter((m) => !m.removed)).toMatchObject([
        { id: org.membershipId, role: 'owner' },
        { id: editor.membershipId, role: 'editor' },
      ]);
    },
  );

  it('--replaces refuses any list but the active members, and changes nothing', async () => {
    const org = await createOrg('Provision successor, wrong list');
    const second = await addMember(org, 'owner', 'Sasha Second');
    const left = await addMember(org, 'viewer', 'Lee Left');
    await removeMember(org, left);
    const other = await createOrg('Provision successor, another customer');
    const before = [await members(org.orgId), await members(other.orgId)];
    const run = (replaces: readonly string[]) =>
      refusal(() =>
        restoreOwner(pool, directory({ quinn: account('quinn@example.com') }), {
          ...RESTORE,
          mode: 'successor',
          successor: { username: 'quinn', name: 'Quinn Example' },
          replaces,
        }),
      );
    const both = [org.membershipId, second.membershipId];

    expect(await run([randomUUID()])).toBe(
      'no membership has the first --replaces id; nothing was written',
    );
    expect(await run([org.membershipId])).toBe(
      '--replaces must name every active member of one organisation and nobody else: the organisation of the first id has 2 active members, and you named 1 of them; nothing was written. If someone is still there, do not replace anybody: if that person is an Owner, no new Owner is needed, and another member who has signed in can be made an Owner with --promote',
    );
    // One name twice is one name: it does not stand for the other member.
    expect(await run([org.membershipId, org.membershipId])).toMatch(/you named 1 of them;/);
    // Someone removed before, another customer's member, an id nobody has.
    for (const stranger of [left.membershipId, other.membershipId, randomUUID()]) {
      expect(await run([...both, stranger])).toMatch(
        /first id has 2 active members, and you named 2 of them and 1 more id\(s\);/,
      );
    }
    // The first id is another customer's: the counts are that customer's, and the answer says so.
    expect(await run([other.membershipId, ...both])).toMatch(
      /organisation of the first id has 1 active member, and you named 1 of them and 2 more id\(s\);/,
    );
    expect([await members(org.orgId), await members(other.orgId)]).toEqual(before);
    for (const action of ['membership.create', 'membership.remove', 'invite.cancel']) {
      expect(await audits(org.orgId, action)).toEqual([]);
    }
  });

  it('--replaces sees a member who joins while it starts, and refuses', async () => {
    const org = await createOrg('Provision successor, joined meanwhile');
    const request = await invite(org, {
      name: 'Jo Joins',
      email: 'jo@example.com',
      invitedBy: org.membershipId,
    });
    const secondPool = await connectMigrator(process.env['TEST_DATABASE_MIGRATOR_URL'] ?? '', {
      applicationName: 'tinnox-provision',
    });
    // The invite is fulfilled after the command has found the organisation and before it holds the
    // organisation's membership lock.
    let reached: () => void = () => undefined;
    const atLock = new Promise<void>((resolve) => {
      reached = resolve;
    });
    let release: () => void = () => undefined;
    const joined = new Promise<void>((resolve) => {
      release = resolve;
    });
    const racing = intercepted(pool, async (text) => {
      if (!text.includes('pg_advisory_xact_lock')) return;
      reached();
      await joined;
    });
    try {
      const refused = refusal(() =>
        restoreOwner(racing, directory({ quinn: account('quinn@example.com') }), {
          ...RESTORE,
          mode: 'successor',
          successor: { username: 'quinn', name: 'Quinn Example' },
          replaces: [org.membershipId],
        }),
      );
      await Promise.race([atLock, refused]);
      await fulfil(secondPool, directory({ jo: account('jo@example.com') }), {
        inviteId: request,
        username: 'jo',
        confirmedWith: 'TICKET-9',
        executedBy: STAFF,
      }).finally(() => {
        release();
      });
      expect(await refused).toMatch(/first id has 2 active members, and you named 1 of them;/);
    } finally {
      await secondPool.end();
    }
    expect((await members(org.orgId)).filter((m) => !m.removed)).toMatchObject([
      { id: org.membershipId, role: 'owner' },
      { display_name: 'Jo Joins', role: 'editor' },
    ]);
  });
});

/** The commands that only read (READ_ONLY_PROVISION_COMMANDS). */
type ReadOnlyCommand = (typeof READ_ONLY_PROVISION_COMMANDS)[number];
const isReadOnly = (command: string): boolean =>
  (READ_ONLY_PROVISION_COMMANDS as readonly string[]).includes(command);

/**
 * The Sydney calendar day `days` days after today, as staff type it and the tool counts it. Not
 * `days` times 24 hours: across a change of Sydney's clocks that is another day for one hour.
 */
const sydneyDay = (days: number, now = Date.now()): string =>
  new Date(Date.parse(`${sydneyDateOf(now)}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);

// eslint-disable-next-line no-control-regex -- finding control characters is the purpose of this pattern
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;

/** One read as the database administrator, who sees every organisation's rows. */
async function administrator<R extends pg.QueryResultRow>(
  text: string,
  values: readonly unknown[] = [],
): Promise<R[]> {
  const client = await superuser();
  try {
    return (await client.query<R>(text, [...values])).rows;
  } finally {
    await client.end();
  }
}

/** How many rows the whole database holds of the tables a licence command may write. */
async function everywhere(): Promise<
  Readonly<Record<'audit' | 'licences' | 'contacts' | 'offers' | 'customers', number>>
> {
  const [row] = await administrator<Awaited<ReturnType<typeof everywhere>>>(
    `SELECT (SELECT count(*)::int FROM public.audit_event) AS audit,
            (SELECT count(*)::int FROM public.licence_grant) AS licences,
            (SELECT count(*)::int FROM public.licence_contact) AS contacts,
            (SELECT count(*)::int FROM public.licence_offer) AS offers,
            (SELECT count(*)::int FROM public.billing_account) AS customers`,
  );
  if (row === undefined) throw new Error('no count');
  return row;
}

interface StoredLicence {
  readonly org_id: string;
  readonly licence_number: string;
  readonly plan: string;
  readonly screens: number;
  readonly starts_at: Date;
  readonly ends_at: Date;
  readonly reason: string;
  readonly request_ref: string;
  readonly created_by: string;
}

/** The organisation's licences, read inside it as the migrator. */
async function licences(orgId: OrgId): Promise<StoredLicence[]> {
  return withOrg(pool, orgId, async (tx) => {
    const { rows } = await tx.query<StoredLicence>(
      `SELECT org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref, created_by
       FROM licence_grant WHERE org_id = app_org_id() ORDER BY created_at, licence_number`,
    );
    return rows;
  });
}

interface StoredOffer {
  readonly id: string;
  readonly org_id: string;
  readonly plan: string;
  readonly screens: number;
  readonly interval: string;
  readonly amount_cents: number;
  readonly currency: string;
  readonly bank_transfer: boolean;
  readonly not_before: Date | null;
  readonly follows_offer_id: string | null;
  readonly purchase_order: string | null;
  readonly withdrawn_at: Date | null;
  readonly request_ref: string;
  readonly created_by: string;
}

/** The organisation's offers, read inside it as the migrator, in the order they were written. */
async function offersOf(orgId: OrgId): Promise<StoredOffer[]> {
  return withOrg(pool, orgId, async (tx) => {
    const { rows } = await tx.query<StoredOffer>(
      `SELECT id, org_id, plan, screens, interval, amount_cents, currency, bank_transfer, not_before,
              follows_offer_id, purchase_order, withdrawn_at, request_ref, created_by
       FROM licence_offer WHERE org_id = app_org_id() ORDER BY created_at, id`,
    );
    return rows;
  });
}

/** The Stripe customer linked to the organisation, or null. */
async function customerLinked(orgId: OrgId): Promise<string | null> {
  return withOrg(pool, orgId, async (tx) => {
    const { rows } = await tx.query<{ stripe_customer_id: string }>(
      'SELECT stripe_customer_id FROM billing_account WHERE org_id = app_org_id()',
    );
    return rows[0]?.stripe_customer_id ?? null;
  });
}

/** The contacts a licence is recorded with in these cases (licence e-mail design section 3.1). */
const CONTACTS: ContactsGiven = { emails: ['licences@example.com'], confirmedWith: 'T-30' };

interface StoredContact {
  readonly email: string;
  readonly confirmed_at: Date | null;
  readonly confirm_links: number;
  readonly confirm_token_hash: Buffer | null;
}

/** The organisation's licence contacts, read inside it as the migrator. */
async function contacts(orgId: OrgId): Promise<StoredContact[]> {
  return withOrg(pool, orgId, async (tx) => {
    const { rows } = await tx.query<StoredContact>(
      `SELECT email, confirmed_at, confirm_links, confirm_token_hash
       FROM licence_contact WHERE org_id = app_org_id() ORDER BY email`,
    );
    return rows;
  });
}

/** A licence contact recorded directly, as a fixture: the organisation then has one. */
async function addContact(orgId: OrgId, email = 'licences@example.com'): Promise<void> {
  await withOrg(pool, orgId, (tx) =>
    tx.query('INSERT INTO licence_contact (org_id, email) VALUES (app_org_id(), $1)', [email]),
  );
}

/** Confirms a contact as the confirmation link will (slice E4): a link out, then opened. */
async function confirm(orgId: OrgId, email: string): Promise<void> {
  await linkSent(orgId, email);
  await withOrg(pool, orgId, async (tx) => {
    await tx.query(
      `UPDATE licence_contact
       SET confirmed_at = now(), confirm_token_hash = NULL, confirm_expires_at = NULL
       WHERE org_id = app_org_id() AND email = $1`,
      [email],
    );
  });
}

/** Counts a confirmation link as sent to the contact, as the notice job does. */
async function linkSent(orgId: OrgId, email: string): Promise<void> {
  await withOrg(pool, orgId, (tx) =>
    tx.query(
      `UPDATE licence_contact
       SET confirm_token_hash = $2, confirm_expires_at = now() + interval '14 days',
           confirm_links = confirm_links + 1
       WHERE org_id = app_org_id() AND email = $1`,
      [email, randomBytes(32)],
    ),
  );
}

/** licence-grant's arguments for `org`, named `name`: a licence of 3 screens for a year from now. */
function licenceArgs(
  org: TestOrg,
  name: string,
): Extract<LicenceGrantArgs, { readonly until: string }> {
  return {
    orgId: org.orgId,
    orgName: name,
    plan: 'professional',
    screens: 3,
    from: null,
    until: sydneyDay(365),
    reason: 'contract',
    requestRef: 'REQ-L1',
    executedBy: STAFF,
    contacts: null,
  };
}

/** An invented id of Stripe's, as long as a real one. */
const stripeId = (prefix: 'cus_' | 'in_', length: number): string =>
  prefix + randomUUID().replaceAll('-', '').slice(0, length);

/** licence-offer's arguments: 12 screens by the year, with a customer of its own. */
const offerOf = (
  org: TestOrg,
  name: string,
  terms: Partial<LicenceOfferArgs> = {},
): LicenceOfferArgs => ({
  orgId: org.orgId,
  orgName: name,
  plan: 'professional',
  screens: 12,
  interval: 'year',
  amountCents: 528_000,
  bankTransfer: false,
  purchaseOrder: null,
  start: null,
  stripeCustomer: stripeId('cus_', 14),
  requestRef: 'Q-1',
  executedBy: STAFF,
  ...terms,
});
const withdrawalOf = (org: TestOrg, name: string, offerId: string): LicenceOfferWithdrawArgs => ({
  orgId: org.orgId,
  orgName: name,
  offerId,
  requestRef: 'REQ-W1',
  executedBy: STAFF,
});
const customerOf = (org: TestOrg, name: string, stripeCustomer: string): LicenceCustomerArgs => ({
  orgId: org.orgId,
  orgName: name,
  stripeCustomer,
  requestRef: 'REQ-K1',
  executedBy: STAFF,
});

/** An offer of the organisation that one card payment has bought a licence of, as a fixture. */
async function paidOffer(orgId: OrgId): Promise<string> {
  return withOrg(pool, orgId, async (tx) => {
    await tx.query(
      'INSERT INTO billing_account (org_id, stripe_customer_id) VALUES (app_org_id(), $1)',
      [stripeId('cus_', 14)],
    );
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO licence_offer
         (org_id, plan, screens, interval, amount_cents, currency, bank_transfer, request_ref, created_by)
       VALUES (app_org_id(), 'professional', 2, 'year', 96000, 'aud', false, 'Q-U1', $1) RETURNING id`,
      [STAFF],
    );
    const id = rows[0]?.id ?? '';
    await tx.query(
      `INSERT INTO licence_grant
         (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref, created_by,
          offer_id, stripe_invoice_id)
       VALUES (app_org_id(), $1, 'professional', 2, now(), $2::timestamptz, 'payment', 'INV-U1',
               'stripe', $3, $4)`,
      [drawLicenceNumber(), new Date(endOfSydneyDay(sydneyDay(365))), id, stripeId('in_', 24)],
    );
    return id;
  });
}

async function orgCreateCase(
  licence: Parameters<typeof orgCreate>[2]['licence'],
  writes: readonly ProvisionAuditAction[],
): Promise<AuditFailureCase> {
  const orgName = `Never audited ${randomUUID().slice(0, 8)}`;
  const requestRef = `REQ-14-${randomUUID().slice(0, 8)}`;
  const ellis = account('ellis@example.com');
  return {
    writes,
    orgId: async () =>
      // The organisation the run made, if it made one: its id read back as the definer
      // (`org_id` is the column name that asDefiner types as an OrgId).
      withoutOrg(pool, (tx) =>
        asDefiner(pool, tx, async (definer) => {
          const { rows } = await definer.query<{ org_id: string }>(
            'SELECT id AS org_id FROM organization WHERE name = $1',
            [orgName],
          );
          return rows[0]?.org_id ?? null;
        }),
      ),
    run: () =>
      PROVISION_COMMANDS['org-create'].run(pool, directory({ ellis }), {
        orgName,
        timezone: 'UTC',
        siteName: 'Main site',
        owners: [{ username: 'ellis', name: 'Ellis Example' }],
        requestRef,
        executedBy: STAFF,
        licence,
        contacts: licence === 'try-out' ? null : CONTACTS,
      }),
    // The organisation, and any licence of the run in any organisation.
    state: async () => [
      await organisationsNamed(orgName),
      (
        await administrator<{ n: number }>(
          'SELECT count(*)::int AS n FROM public.licence_grant WHERE request_ref = $1',
          [requestRef],
        )
      )[0]?.n,
    ],
  };
}

/**
 * One run of a command for the audit-failure table (SCR-09): the audit actions this run writes,
 * the command itself, and what it would change. The same run is repeated once for every action,
 * with that action's audit insert failing, so it must be repeatable: a failed run leaves nothing.
 */
interface AuditFailureCase {
  readonly writes: readonly ProvisionAuditAction[];
  /** The organisation whose audit trail the run writes to, once it exists. */
  orgId(): Promise<OrgId | null>;
  run(): Promise<unknown>;
  /** Everything the run would change, sessions and invites included. */
  state(): Promise<unknown>;
}

/**
 * For every command of PROVISION_COMMANDS, the runs that between them write each audit action
 * the command declares. The type makes a command without an entry a compile error; the test
 * below says so at run time too, and fails a declared action no run writes.
 */
const AUDIT_FAILURE_CASES: {
  readonly [
    C in Exclude<ProvisionCommand, ReadOnlyCommand>
  ]: readonly (() => Promise<AuditFailureCase>)[];
} = {
  // A try-out, and an organisation with its first licence: whichever row fails, the
  // organisation, its Owner and its licence are all rolled back.
  'org-create': [
    () => orgCreateCase('try-out', ['membership.create']),
    () =>
      orgCreateCase(
        {
          plan: 'essential',
          screens: 5,
          from: null,
          until: sydneyDay(365),
          reason: 'pilot',
        },
        ['membership.create', 'org.licence_grant', 'org.licence_contact_set'],
      ),
  ],
  // The licence and its contacts are one change: whichever row fails, neither is kept.
  'licence-grant': [
    async () => {
      const org = await createOrg('Provision audit failure, licence-grant');
      return {
        writes: ['org.licence_grant', 'org.licence_contact_set'],
        orgId: () => Promise.resolve(org.orgId),
        run: () =>
          PROVISION_COMMANDS['licence-grant'].run(pool, directory(), {
            ...licenceArgs(org, 'Provision audit failure, licence-grant'),
            requestRef: 'REQ-L14',
            contacts: CONTACTS,
          }),
        state: async () => [await licences(org.orgId), await contacts(org.orgId)],
      };
    },
  ],
  'licence-contact': [
    async () => {
      const name = 'Provision audit failure, licence-contact';
      const org = await createOrg(name);
      await addContact(org.orgId, 'stays@example.com');
      await addContact(org.orgId, 'goes@example.com');
      return {
        writes: ['org.licence_contact_set'],
        orgId: () => Promise.resolve(org.orgId),
        run: () =>
          PROVISION_COMMANDS['licence-contact'].run(pool, directory(), {
            orgId: org.orgId,
            orgName: name,
            emails: ['stays@example.com', 'new@example.com'],
            removedOnRequest: false,
            requestRef: 'REQ-C14',
            confirmedWith: 'T-14',
            executedBy: STAFF,
          }),
        state: () => contacts(org.orgId),
      };
    },
  ],
  'licence-end': [
    async () => {
      const name = 'Provision audit failure, licence-end';
      const org = await createOrg(name);
      await addContact(org.orgId);
      const { licenceNumber } = await licenceGrant(pool, directory(), licenceArgs(org, name));
      return {
        writes: ['org.licence_end'],
        orgId: () => Promise.resolve(org.orgId),
        run: () =>
          PROVISION_COMMANDS['licence-end'].run(pool, directory(), {
            orgId: org.orgId,
            orgName: name,
            licenceNumber,
            end: { how: 'until', until: sydneyDay(730) },
            requestRef: 'REQ-L15',
            executedBy: STAFF,
          }),
        state: () => licences(org.orgId),
      };
    },
  ],
  // The new offer, the customer it links and the withdrawal of the offer it follows are one change.
  'licence-offer': [
    async () => {
      const name = 'Provision audit failure, first offer';
      const org = await createOrg(name, { tryOut: true });
      await addContact(org.orgId);
      await confirm(org.orgId, 'licences@example.com');
      return {
        writes: ['org.licence_offer'],
        orgId: () => Promise.resolve(org.orgId),
        run: () => PROVISION_COMMANDS['licence-offer'].run(pool, directory(), offerOf(org, name)),
        state: async () => [await offersOf(org.orgId), await customerLinked(org.orgId)],
      };
    },
    async () => {
      const name = 'Provision audit failure, next offer';
      const org = await createOrg(name, { tryOut: true });
      await addContact(org.orgId);
      await confirm(org.orgId, 'licences@example.com');
      const offerId = await paidOffer(org.orgId);
      return {
        writes: ['org.licence_offer', 'org.licence_offer_withdraw'],
        orgId: () => Promise.resolve(org.orgId),
        run: () =>
          PROVISION_COMMANDS['licence-offer'].run(
            pool,
            directory(),
            offerOf(org, name, { start: { how: 'follows', offerId }, stripeCustomer: null }),
          ),
        state: () => offersOf(org.orgId),
      };
    },
  ],
  'licence-offer-withdraw': [
    async () => {
      const name = 'Provision audit failure, licence-offer-withdraw';
      const org = await createOrg(name, { tryOut: true });
      const offerId = await paidOffer(org.orgId);
      return {
        writes: ['org.licence_offer_withdraw'],
        orgId: () => Promise.resolve(org.orgId),
        run: () =>
          PROVISION_COMMANDS['licence-offer-withdraw'].run(
            pool,
            directory(),
            withdrawalOf(org, name, offerId),
          ),
        state: () => offersOf(org.orgId),
      };
    },
  ],
  'licence-customer': [
    async () => {
      const name = 'Provision audit failure, licence-customer';
      const org = await createOrg(name, { tryOut: true });
      await paidOffer(org.orgId);
      const next = customerOf(org, name, stripeId('cus_', 14));
      return {
        writes: ['org.licence_customer'],
        orgId: () => Promise.resolve(org.orgId),
        run: () => PROVISION_COMMANDS['licence-customer'].run(pool, directory(), next),
        state: () => customerLinked(org.orgId),
      };
    },
  ],
  // The expiry and its audit rows are one statement: when the rows fail, nothing expires.
  pending: [
    async () => {
      const org = await createOrg('Provision audit failure, pending');
      const id = await invite(org, {
        name: 'Lapsed Example',
        email: 'lapsed@example.com',
        invitedBy: org.membershipId,
        seconds: 1,
      });
      await waitUntilExpired(org, id);
      return {
        writes: ['invite.cancel'],
        orgId: () => Promise.resolve(org.orgId),
        run: () => PROVISION_COMMANDS.pending.run(pool, directory(), { executedBy: STAFF }),
        state: () => inviteRow(org, id),
      };
    },
  ],
  fulfil: [
    async () => {
      const org = await createOrg('Provision audit failure, fulfil');
      const id = await invite(org, {
        name: 'Ellis Example',
        email: 'ellis@example.com',
        invitedBy: org.membershipId,
      });
      const ellis = account('ellis@example.com');
      return {
        writes: ['membership.create'],
        orgId: () => Promise.resolve(org.orgId),
        run: () =>
          PROVISION_COMMANDS.fulfil.run(pool, directory({ ellis }), {
            inviteId: id,
            username: 'ellis',
            confirmedWith: 'T-4',
            executedBy: STAFF,
          }),
        state: async () => [await inviteRow(org, id), await members(org.orgId)],
      };
    },
  ],
  'set-name': [
    async () => {
      const org = await createOrg('Provision audit failure, set-name');
      return {
        writes: ['membership.update'],
        orgId: () => Promise.resolve(org.orgId),
        run: () =>
          PROVISION_COMMANDS['set-name'].run(pool, directory(), {
            target: { membershipId: org.membershipId },
            name: 'Never Named',
            requestRef: 'REQ-16',
            executedBy: STAFF,
          }),
        state: () => members(org.orgId),
      };
    },
  ],
  // The session end runs in the definer's function, inside the same transaction.
  'mfa-reset': [
    async () => {
      const org = await createOrg('Provision audit failure, mfa-reset');
      const session = await signIn(t, org);
      return {
        writes: ['membership.mfa_reset'],
        orgId: () => Promise.resolve(org.orgId),
        run: () =>
          PROVISION_COMMANDS['mfa-reset'].run(
            pool,
            directory({ owner: account('owner@example.com', org.oidcSub) }),
            { username: 'owner', requestRef: 'REQ-13', executedBy: STAFF, confirmedWith: null },
          ),
        state: async () => [
          (await session.fetch('/api/displays')).status,
          (await member(org.orgId, org.membershipId)).cut_off,
        ],
      };
    },
  ],
  'restore-owner': [
    async () => {
      const org = await createOrg('Provision audit failure, promote');
      const admin = await addMember(org, 'admin', 'Harper Admin');
      await signIn(t, admin);
      return {
        writes: ['membership.role_change'],
        orgId: () => Promise.resolve(org.orgId),
        run: () =>
          PROVISION_COMMANDS['restore-owner'].run(pool, directory(), {
            ...RESTORE,
            mode: 'promote',
            membershipId: admin.membershipId,
          }),
        state: () => members(org.orgId),
      };
    },
    // --successor writes the most. Whichever of its audit rows fails, even the last one, the old
    // Owner stays, nobody is added, their invite stays pending and their session stays valid.
    async () => {
      const lost = await createOrg('Provision audit failure, successor');
      const oldSession = await signIn(t, lost);
      const request = await invite(lost, {
        role: 'admin',
        name: 'Old Request',
        email: 'old.request@example.com',
        invitedBy: lost.membershipId,
      });
      const quinn = account('quinn@example.com');
      return {
        writes: ['invite.cancel', 'membership.create', 'membership.remove'],
        orgId: () => Promise.resolve(lost.orgId),
        run: () =>
          PROVISION_COMMANDS['restore-owner'].run(pool, directory({ quinn }), {
            ...RESTORE,
            mode: 'successor',
            successor: { username: 'quinn', name: 'Quinn Example' },
            replaces: [lost.membershipId],
          }),
        state: async () => [
          await members(lost.orgId),
          await inviteRow(lost, request),
          (await oldSession.fetch('/api/displays')).status,
        ],
      };
    },
  ],
};

/** The actions of the audit rows the organisation holds that provisioning wrote (actor `system`). */
async function provisioningAudits(orgId: OrgId | null): Promise<string[]> {
  if (orgId === null) return [];
  return withOrg(pool, orgId, async (tx) => {
    const { rows } = await tx.query<{ action: string }>(
      "SELECT DISTINCT action FROM audit_event WHERE org_id = app_org_id() AND actor_type = 'system' ORDER BY action",
    );
    return rows.map((row) => row.action);
  });
}

describe('provision-member, every command', () => {
  afterAll(async () => {
    await removeAuditFault(migratorUrl());
  });

  // A command that only reads states no action (READ_ONLY_PROVISION_COMMANDS): it has no audit
  // insert to fail, and the test after this one holds it to writing nothing.
  it.each(Object.entries(PROVISION_COMMANDS).filter(([command]) => !isReadOnly(command)))(
    '%s commits nothing when any one of its audit inserts fails (SCR-09)',
    async (command, { audits: declared }) => {
      const cases = Object.hasOwn(AUDIT_FAILURE_CASES, command)
        ? AUDIT_FAILURE_CASES[command as Exclude<ProvisionCommand, ReadOnlyCommand>]
        : undefined;
      if (cases === undefined || cases.length === 0) {
        throw new Error(
          `No audit-failure case for provision-member ${command}: add its runs to AUDIT_FAILURE_CASES in tests/integration/provision-member.test.ts`,
        );
      }
      const failed = new Set<string>();
      for (const arrange of cases) {
        const run = await arrange();
        const before = await run.state();
        const auditsBefore = await provisioningAudits(await run.orgId());
        for (const action of run.writes) {
          const outcome = await whileAuditFails(migratorUrl(), action, () =>
            run.run().then(
              () => null,
              (error: unknown) => error,
            ),
          );
          // The run reached that audit row, the row is why it failed, and nothing was kept:
          // not the rows written before it either.
          expect(outcome.refused, `${command} never wrote ${action} in this run`).toBeGreaterThan(
            0,
          );
          expect(String(outcome.result)).toContain(
            `injected audit failure: the ${action} row cannot be written`,
          );
          expect(await run.state()).toEqual(before);
          expect(await provisioningAudits(await run.orgId())).toEqual(auditsBefore);
          failed.add(action);
        }
        // Without the fault the same run commits, and writes the audit rows it said it writes.
        await run.run();
        expect(await run.state()).not.toEqual(before);
        const written = (await provisioningAudits(await run.orgId())).filter(
          (action) => !auditsBefore.includes(action),
        );
        expect(written).toEqual([...run.writes].sort());
      }
      expect(
        [...failed].sort(),
        `every audit action PROVISION_COMMANDS declares for ${command} needs a run in AUDIT_FAILURE_CASES that writes it, and a run writes nothing the table does not declare (scripts/lib/provision.ts)`,
      ).toEqual([...declared].sort());
    },
  );

  it('leaves out only the commands that read, which state no action and have no case', () => {
    const silent = Object.entries(PROVISION_COMMANDS)
      .filter(([, row]) => row.audits.length === 0)
      .map(([command]) => command);
    expect(silent).toEqual(['licence-list']);
    expect([...READ_ONLY_PROVISION_COMMANDS]).toEqual(silent);
    for (const command of silent) expect(Object.hasOwn(AUDIT_FAILURE_CASES, command)).toBe(false);
  });

  // Step 20: only the development seed writes rows with no audit row under them, and only under
  // seedStatement(); no command's statement lets a change say so.
  it.each(Object.keys(PROVISION_COMMANDS) as ProvisionCommand[])(
    '%s cannot leave its writes unaudited as the development seed (kept as built at step 20)',
    async (command) => {
      // An organisation with no rows: nothing is written, and the refusal comes before COMMIT.
      const orgId = testOrgId(randomUUID());
      await expect(
        changeOrgAsMigrator(pool, orgId, provisionStatement(command), () =>
          Promise.resolve({ value: 'provisioned', audit: unaudited('development_seed') }),
        ),
      ).rejects.toThrow(
        `changeOrg: the change returned unaudited('development_seed'), but the audits of ${command} in PROVISION_COMMANDS (scripts/lib/provision.ts) does not grant it.`,
      );
      // The seed's own statement, on the same pool and organisation, may say it.
      await expect(
        changeOrgAsMigrator(pool, orgId, seedStatement(), () =>
          Promise.resolve({ value: 'seeded', audit: unaudited('development_seed') }),
        ),
      ).resolves.toBe('seeded');
    },
  );

  it('refuses the superuser and the runtime role before it reads the identity provider (D4)', async () => {
    const superuser = new URL(process.env['TEST_DATABASE_MIGRATOR_URL'] ?? '');
    superuser.username = 'postgres';
    superuser.password = encodeURIComponent(process.env['POSTGRES_SUPERUSER_PASSWORD'] ?? '');
    // The superuser acting as the migrator: current_user passes, session_user does not.
    const superuserAsMigrator = new URL(superuser);
    superuserAsMigrator.searchParams.set('options', '-c role=tinnox_migrator');
    const logins = [
      superuser.toString(),
      superuserAsMigrator.toString(),
      process.env['TEST_DATABASE_URL'] ?? '',
    ];
    const orgName = `Never made ${randomUUID().slice(0, 8)}`;
    for (const login of logins) {
      const outcome = await promisify(execFile)(
        join(repoRoot, 'node_modules', '.bin', 'tsx'),
        [
          'scripts/provision-member.ts',
          'org-create',
          '--org-name',
          orgName,
          '--timezone',
          'UTC',
          '--owner',
          'anyone=Anyone Example',
          '--request-ref',
          'REQ-15',
          '--executed-by',
          STAFF,
          '--try-out',
        ],
        {
          cwd: repoRoot,
          // No reader settings: a run that reached the identity provider would fail on them.
          env: {
            ...process.env,
            DATABASE_MIGRATOR_URL: login,
            PROVISION_IDP_CLIENT_ID: '',
            PROVISION_IDP_CLIENT_SECRET: '',
          },
        },
      ).then(
        () => ({ code: 0, stderr: '' }),
        (error: { code?: number; stderr?: string }) => ({
          code: error.code,
          stderr: error.stderr ?? '',
        }),
      );
      expect(outcome.code).toBe(1);
      expect(outcome.stderr).toMatch(/must log in and act as role tinnox_migrator/);
    }
    expect(await organisationsNamed(orgName)).toBe(0);
  });
});

/** Runs one command line as the CLI does after parsing; returns the exit code and the output. */
async function cli(argv: string[]): Promise<{ code: number; out: string[]; err: string[] }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = reportEnd(await settle(runInvocation(pool, directory(), parseInvocation(argv))), {
    log: (line) => out.push(line),
    error: (line) => err.push(String(line)),
  });
  return { code, out, err };
}

// Staff-approved licences (docs/licence-phase-1-build-spec.md sections 3.5, 4 and 5; approvals 8
// to 13 of section 10): org-create's first licence and the three licence commands.
describe('provision-member licences', () => {
  /** The connection of a second staff process: a pool of the tool holds one. */
  let other: MigratorPool;
  /** The API's connections, for the payments. */
  let api: Pool;
  beforeAll(async () => {
    other = await connectMigrator(migratorUrl(), { applicationName: 'tinnox-provision' });
    api = createPool({
      connectionString: process.env['TEST_DATABASE_URL'] ?? '',
      applicationName: unjudgedSql('calls the payment function itself, with no route around it'),
      max: 3,
    });
  });
  afterAll(async () => {
    await other.end();
    await api.end();
  });

  /**
   * Two changes at once, the first a staff command on the connection it is given. The first is
   * held at its COMMIT, everything it writes written, until the server shows that the second waits
   * for the turn it holds. So the second acts after the first, and no sleep decides it.
   */
  async function inTurn<A, B>(
    first: (on: MigratorPool) => Promise<A>,
    second: () => Promise<B>,
  ): Promise<[A, B]> {
    const client = await pool.connect();
    const holder = backendPid(client);
    client.release();
    let written: () => void = () => undefined;
    let goOn: () => void = () => undefined;
    const atCommit = new Promise<void>((resolve) => {
      written = resolve;
    });
    const released = new Promise<void>((resolve) => {
      goOn = resolve;
    });
    const held = intercepted(pool, async (text) => {
      if (text !== 'COMMIT') return;
      written();
      await released;
    });
    const one = first(held);
    // A first change that ends before its COMMIT fails the case here, instead of hanging it.
    await Promise.race([atCommit, one]);
    const two = second();
    try {
      await waitForLockWaiters(api, holder, 1, 'the second change', {
        locktype: 'advisory',
        waiter: two,
      });
    } finally {
      goOn();
      await Promise.allSettled([one, two]);
    }
    return Promise.all([one, two]);
  }

  const grantLine = (org: TestOrg, name: string, extra: readonly string[] = []): string[] => [
    'licence-grant',
    '--org',
    org.orgId,
    '--org-name',
    name,
    '--plan',
    'professional',
    '--screens',
    '120',
    '--until',
    sydneyDay(400),
    '--reason',
    'contract',
    '--request-ref',
    'Q-2027-001',
    '--executed-by',
    STAFF,
    ...extra,
  ];

  /**
   * A try-out organisation with one licence contact, so licence-grant takes it without --contact:
   * these cases count and judge the licences the commands write.
   */
  async function newOrg(label: string): Promise<{ org: TestOrg; name: string }> {
    const name = `${label} ${randomUUID().slice(0, 8)}`;
    const org = await createOrg(name, { tryOut: true });
    await addContact(org.orgId);
    return { org, name };
  }

  /** A paid invoice of no offer and no customer staff know: it takes a turn and writes nothing. */
  const strayInvoice = (): PaidInvoice => ({
    offerId: null,
    customerId: stripeId('cus_', 14),
    invoiceId: stripeId('in_', 24),
    requestRef: `INV-${randomUUID().slice(0, 8)}`,
    amountCents: 44_000,
    currency: 'aud',
    method: 'card',
  });

  /** An offer of 2 screens by the month, written for the organisation, and a paid invoice of it. */
  async function paidInvoice(orgId: OrgId): Promise<PaidInvoice> {
    const invoice = strayInvoice();
    const offerId = await withOrg(pool, orgId, async (tx) => {
      await tx.query(
        'INSERT INTO billing_account (org_id, stripe_customer_id) VALUES (app_org_id(), $1)',
        [invoice.customerId],
      );
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO licence_offer
           (org_id, plan, screens, interval, amount_cents, currency, bank_transfer, request_ref, created_by)
         VALUES (app_org_id(), 'professional', 2, 'month', $1, $2, false, 'Q-U1', $3) RETURNING id`,
        [invoice.amountCents, invoice.currency, STAFF],
      );
      return rows[0]?.id ?? null;
    });
    return { ...invoice, offerId };
  }

  const pay = (orgId: OrgId, invoice: PaidInvoice): Promise<PaidLicence> =>
    withOrg(api, orgId, (tx) => licenceGrantPaid(tx, invoice));

  /** The licence a payment wrote. */
  function bought(paid: PaidLicence): Extract<PaidLicence, { readonly outcome: 'written' }> {
    if (paid.outcome !== 'written') throw new Error(`no licence: ${JSON.stringify(paid)}`);
    return paid;
  }

  /**
   * A payment, then a staff command: the payment is made and not committed until the server
   * shows that the command waits for it. `meanwhile` gets the payment's transaction and the
   * backend of the command that waits.
   */
  async function afterPayment<T>(
    orgId: OrgId,
    invoice: PaidInvoice,
    command: () => Promise<T>,
    meanwhile: (tx: OrgTx, waiter: number) => Promise<void> = () => Promise.resolve(),
  ): Promise<[PaidLicence, T]> {
    const payment = await heldOrgTx(api, orgId);
    try {
      const paid = await licenceGrantPaid(payment.tx, invoice);
      const running = command();
      try {
        const [waiter = 0] = await waitForLockWaiters(api, payment.pid, 1, 'the staff command', {
          locktype: 'advisory',
          waiter: running,
        });
        await meanwhile(payment.tx, waiter);
        await payment.commit();
      } finally {
        await payment.rollback();
        await Promise.allSettled([running]);
      }
      return [paid, await running];
    } finally {
      await payment.rollback();
    }
  }

  const endOf = (
    org: TestOrg,
    name: string,
    licenceNumber: string,
    how: 'now' | 'void',
  ): LicenceEndArgs => ({
    orgId: org.orgId,
    orgName: name,
    licenceNumber,
    end: { how },
    requestRef: 'REQ-U3',
    executedBy: STAFF,
  });

  /** The parts of a paid invoice that no other invoice has. */
  const anotherInvoice = (): Pick<PaidInvoice, 'invoiceId' | 'requestRef'> => {
    const { invoiceId, requestRef } = strayInvoice();
    return { invoiceId, requestRef };
  };

  /** Pays the offer once, as the customer that is linked, by card, at its price. */
  async function payOffer(
    orgId: OrgId,
    offerId: string,
    invoice: Partial<PaidInvoice> = {},
  ): Promise<PaidLicence> {
    const offer = (await offersOf(orgId)).find((row) => row.id === offerId);
    return pay(orgId, {
      ...strayInvoice(),
      offerId,
      customerId: (await customerLinked(orgId)) ?? '',
      amountCents: offer?.amount_cents ?? 0,
      ...invoice,
    });
  }

  /** A try-out organisation whose one licence contact has confirmed the address. */
  async function payingOrg(label: string): Promise<{ org: TestOrg; name: string }> {
    const made = await newOrg(label);
    await confirm(made.org.orgId, 'licences@example.com');
    return made;
  }

  it("counts these cases' days as calendar days across a change of Sydney's clocks", () => {
    const justAfterMidnight = Date.parse('2027-03-05T13:30:00.000Z'); // 6 March, 00:30 in Sydney
    expect(sydneyDay(30, justAfterMidnight)).toBe('2027-04-05');
    const beforeMidnight = Date.parse('2027-09-03T13:30:00.000Z'); // 3 September, 23:30
    expect(sydneyDay(30, beforeMidnight)).toBe('2027-10-03');
  });

  it('org-create with the licence options writes the organisation, its Owner, its first licence and both audit rows', async () => {
    const quinn = account('quinn@example.com');
    const orgName = `Licensed ${randomUUID().slice(0, 8)}`;
    const until = sydneyDay(365);
    const result = await orgCreate(pool, directory({ quinn }), {
      orgName,
      timezone: 'Australia/Sydney',
      siteName: 'Main site',
      owners: [{ username: 'quinn', name: 'Quinn Example' }],
      requestRef: 'REQ-L20',
      executedBy: STAFF,
      licence: { plan: 'custom', screens: 40, from: null, until, reason: 'hardware_included' },
      contacts: { emails: ['ops@example.com', 'billing@example.com'], confirmedWith: 'T-20' },
    });
    const [licence, ...more] = await licences(result.orgId);
    expect(more).toEqual([]);
    // The licence's organisation is the organisation row's own id.
    expect(licence).toMatchObject({
      org_id: result.orgId,
      licence_number: result.licenceNumber,
      plan: 'custom',
      screens: 40,
      reason: 'hardware_included',
      request_ref: 'REQ-L20',
      created_by: STAFF,
      ends_at: new Date(endOfSydneyDay(until)),
    });
    expect(await audits(result.orgId, 'org.licence_grant')).toEqual([
      systemRow('organization', result.orgId, {
        licenceNumber: result.licenceNumber,
        plan: 'custom',
        screens: 40,
        startsAt: licence?.starts_at.toISOString(),
        endsAt: licence?.ends_at.toISOString(),
        reason: 'hardware_included',
        requestRef: 'REQ-L20',
        executedBy: STAFF,
      }),
    ]);
    expect(await audits(result.orgId, 'membership.create')).toHaveLength(1);
    // Its licence contacts, unconfirmed and with no link, in the same change, with their row.
    expect(await contacts(result.orgId)).toEqual([
      {
        email: 'billing@example.com',
        confirmed_at: null,
        confirm_links: 0,
        confirm_token_hash: null,
      },
      { email: 'ops@example.com', confirmed_at: null, confirm_links: 0, confirm_token_hash: null },
    ]);
    expect(await audits(result.orgId, 'org.licence_contact_set')).toEqual([
      systemRow('organization', result.orgId, {
        before: 0,
        after: 2,
        requestRef: 'REQ-L20',
        confirmedWith: 'T-20',
        executedBy: STAFF,
      }),
    ]);
    expect(result.lines).toContain(`Licence ${result.licenceNumber ?? ''} written.`);
    expect(result.lines).toContain(
      'Licence contacts: 0 before, 2 now (0 kept as they were, 2 added unconfirmed, 0 removed).',
    );
    expect(result.lines.some((line) => line.startsWith('State: active, limit 40 screens'))).toBe(
      true,
    );

    // A --from before today is refused before anything is written, the organisation included.
    const never = `Never licensed ${randomUUID().slice(0, 8)}`;
    expect(
      await refusal(() =>
        orgCreate(pool, directory({ rory: account('rory@example.com') }), {
          orgName: never,
          timezone: 'UTC',
          siteName: 'Main site',
          owners: [{ username: 'rory', name: 'Rory Example' }],
          requestRef: 'REQ-L21',
          executedBy: STAFF,
          licence: { plan: 'essential', screens: 1, from: sydneyDay(-2), until, reason: 'demo' },
          contacts: CONTACTS,
        }),
      ),
    ).toMatch(/before today in Sydney/);
    expect(await organisationsNamed(never)).toBe(0);
  });

  it('licence-grant writes one licence and one audit row with the exact detail', async () => {
    const { org, name } = await newOrg('Licence grant');
    const before = await everywhere();
    const from = sydneyDay(3);
    const { code, out } = await cli(grantLine(org, name, ['--from', from]));
    expect(code).toBe(0);
    const [licence, ...more] = await licences(org.orgId);
    expect(more).toEqual([]);
    expect(licence).toMatchObject({
      org_id: org.orgId,
      plan: 'professional',
      screens: 120,
      starts_at: new Date(startOfSydneyDay(from)),
      ends_at: new Date(endOfSydneyDay(sydneyDay(400))),
      reason: 'contract',
      request_ref: 'Q-2027-001',
      created_by: STAFF,
    });
    const rows = (await audits(org.orgId, 'org.licence_grant')) as {
      readonly detail: unknown;
    }[];
    expect(rows).toEqual([
      systemRow('organization', org.orgId, {
        licenceNumber: licence?.licence_number,
        plan: 'professional',
        screens: 120,
        startsAt: new Date(startOfSydneyDay(from)).toISOString(),
        endsAt: new Date(endOfSydneyDay(sydneyDay(400))).toISOString(),
        reason: 'contract',
        requestRef: 'Q-2027-001',
        executedBy: STAFF,
      }),
    ]);
    // The closed, strict shape: no other field.
    expect(LicenceGrantAuditDetailSchema.safeParse(rows[0]?.detail).success).toBe(true);
    expect(await everywhere()).toEqual({
      ...before,
      audit: before.audit + 1,
      licences: before.licences + 1,
    });
    // The printout: the organisation, the licence with its Sydney days and UTC instants, the state.
    expect(out[0]).toBe(`Licence ${licence?.licence_number ?? ''} written.`);
    expect(out[1]).toBe(`Organisation ${JSON.stringify(name)} (${org.orgId}): 1 licence.`);
    expect(out[2]).toBe(
      `  ${licence?.licence_number ?? ''}  professional  120 screens  upcoming  first day ${from}, last day ${sydneyDay(400)} (Sydney)  ${new Date(startOfSydneyDay(from)).toISOString()} to ${new Date(endOfSydneyDay(sydneyDay(400))).toISOString()} (UTC)`,
    );
    expect(out[3]).toBe('State: try-out (no licence has counted yet), limit 0 screens.');
    expect(out[4]).toBe('Screens connected: 0.');
    expect(out).toHaveLength(5);
  });

  it('a repeat of the request reference writes nothing: exit 0 when it is the same licence, 1 when it differs', async () => {
    const { org, name } = await newOrg('Licence repeat');
    expect((await cli(grantLine(org, name))).code).toBe(0);
    const [written] = await licences(org.orgId);
    const before = await everywhere();

    // The same command again, later: without --from, everything but the start is compared.
    const same = await cli(grantLine(org, name));
    expect(same.code).toBe(0);
    expect(same.out[0]).toBe(
      `Licence ${written?.licence_number ?? ''} was already written for request reference Q-2027-001; nothing changed.`,
    );
    expect(same.out[1]).not.toMatch(/contacts/);
    expect(await everywhere()).toEqual(before);

    // With --contact, the repeat says the contacts were not changed, and changes none.
    const withContact = await cli(
      grantLine(org, name, ['--contact', 'other@example.com', '--confirmed-with', 'T-1']),
    );
    expect(withContact.code).toBe(0);
    expect(withContact.out[1]).toBe(
      'The licence contacts were not changed: use licence-contact to change them.',
    );
    expect(await everywhere()).toEqual(before);
    // The list on file, in any order and case: true for a repeat too.
    const onFile = await cli(
      grantLine(org, name, ['--contact', 'LICENCES@example.com', '--confirmed-with', 'T-1']),
    );
    expect(onFile.out[1]).toBe(
      'The licence contacts are already these 1; this run wrote nothing about them.',
    );
    expect(await everywhere()).toEqual(before);

    for (const [option, value] of [
      ['--screens', '121'],
      ['--plan', 'essential'],
      ['--reason', 'pilot'],
      ['--until', sydneyDay(401)],
    ] as const) {
      const line = grantLine(org, name);
      line[line.indexOf(option) + 1] = value;
      const other = await cli(line);
      expect(other.code, option).toBe(1);
      expect(other.err[0]).toMatch(
        new RegExp(
          `^refused: request reference Q-2027-001 already has licence ${written?.licence_number ?? ''} \\(professional, 120 screens, .* reason contract\\), which differs from this command; nothing was written`,
        ),
      );
    }
    // With --from the start is compared too.
    expect((await cli(grantLine(org, name, ['--from', sydneyDay(2)]))).code).toBe(1);
    expect(await everywhere()).toEqual(before);
    expect(await licences(org.orgId)).toEqual([written]);

    // The refusal is typed: endOnly when the licence differs in its end alone, the one thing
    // licence-end changes (the development seed leaves such a licence as it is).
    const lineArgs: LicenceGrantArgs = {
      ...licenceArgs(org, name),
      plan: 'professional',
      screens: 120,
      until: sydneyDay(400),
      reason: 'contract',
      requestRef: 'Q-2027-001',
    };
    for (const [differs, endOnly] of [
      [{ screens: 121 }, false],
      [{ plan: 'essential' }, false],
      [{ reason: 'pilot' }, false],
      [{ from: sydneyDay(2) }, false],
      [{ until: sydneyDay(401) }, true],
    ] as const) {
      const refused = await licenceGrant(pool, directory(), { ...lineArgs, ...differs }).catch(
        (error: unknown) => error,
      );
      expect(refused, JSON.stringify(differs)).toBeInstanceOf(LicenceDiffersError);
      expect(refused).toBeInstanceOf(RefusedError);
      expect(refused).toMatchObject({ licenceNumber: written?.licence_number, endOnly });
    }
    expect(await everywhere()).toEqual(before);

    // A repeat with the same --from is the same licence: exit 0, nothing written.
    const fromLine = grantLine(org, name, ['--from', sydneyDay(3)]);
    fromLine[fromLine.indexOf('--request-ref') + 1] = 'Q-2027-002';
    expect((await cli(fromLine)).code).toBe(0);
    const [, fromWritten] = await licences(org.orgId);
    const withFrom = await everywhere();
    const sameFrom = await cli(fromLine);
    expect(sameFrom.code).toBe(0);
    expect(sameFrom.out[0]).toBe(
      `Licence ${fromWritten?.licence_number ?? ''} was already written for request reference Q-2027-002; nothing changed.`,
    );
    expect(await everywhere()).toEqual(withFrom);
  });

  it('a repeat on a later day, whose --from is now before today, is still answered as written', async () => {
    const { org, name } = await newOrg('Licence later');
    const args = { ...licenceArgs(org, name), from: sydneyDay(-1), requestRef: 'REQ-L32' };
    // The first run, yesterday, wrote this licence; its answer was lost ("outcome unknown").
    await withOrg(pool, org.orgId, (tx) =>
      tx.query(
        `INSERT INTO licence_grant (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref, created_by)
         VALUES (app_org_id(), 'TNX-DAY0-0001', $1, $2, $3::timestamptz, $4::timestamptz, $5, $6, $7)`,
        [
          args.plan,
          args.screens,
          new Date(startOfSydneyDay(sydneyDay(-1))).toISOString(),
          new Date(endOfSydneyDay(args.until)).toISOString(),
          args.reason,
          args.requestRef,
          STAFF,
        ],
      ),
    );
    const before = await everywhere();
    // The request reference is looked up before the dates are judged: this --from alone is refused.
    expect(
      await refusal(() => licenceGrant(pool, directory(), { ...args, requestRef: 'REQ-L33' })),
    ).toMatch(/before today in Sydney/);
    expect(await licenceGrant(pool, directory(), args)).toMatchObject({
      licenceNumber: 'TNX-DAY0-0001',
      written: false,
    });
    expect(await everywhere()).toEqual(before);
    expect(await audits(org.orgId, 'org.licence_grant')).toEqual([]);
  });

  it('a concurrent run that wrote the same request reference first is answered as a repeat', async () => {
    const { org, name } = await newOrg('Licence race');
    const args = { ...licenceArgs(org, name), requestRef: 'REQ-L30' };
    // Between this run's look for the reference and its insert, a writer that takes no turn commits
    // the same licence: the insert then skips, and the run answers what the other wrote.
    let raced = false;
    const racing = intercepted(pool, async (text) => {
      if (raced || !text.includes('INSERT INTO licence_grant')) return;
      raced = true;
      const other = new pg.Client({ connectionString: migratorUrl() });
      await other.connect();
      try {
        await other.query('BEGIN');
        await other.query("SELECT set_config('app.org_id', $1, true)", [org.orgId]);
        await other.query(
          `INSERT INTO licence_grant (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref, created_by)
           VALUES ($1, 'TNX-RACE-0001', $2, $3, now(), $4::timestamptz, $5, $6, $7)`,
          [
            org.orgId,
            args.plan,
            args.screens,
            new Date(endOfSydneyDay(args.until)).toISOString(),
            args.reason,
            args.requestRef,
            STAFF,
          ],
        );
        await other.query('COMMIT');
      } finally {
        await other.end();
      }
    });
    const result = await licenceGrant(racing, directory(), args);
    expect(raced).toBe(true);
    expect(result).toMatchObject({ licenceNumber: 'TNX-RACE-0001', written: false });
    expect((await licences(org.orgId)).map((l) => l.licence_number)).toEqual(['TNX-RACE-0001']);
    expect(await audits(org.orgId, 'org.licence_grant')).toEqual([]);
  });

  it('a trial that a writer with no turn commits after this run looked for one is refused all the same', async () => {
    const { org, name } = await newOrg('Trial race, no turn');
    let raced = false;
    const racing = intercepted(pool, async (text) => {
      if (raced || !text.includes('INSERT INTO licence_grant')) return;
      raced = true;
      await administrator(
        `INSERT INTO public.licence_grant
           (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref, created_by)
         VALUES ($1, 'TNX-RACE-0002', 'professional', 3, now(), now() + interval '7 days', 'trial', 'REQ-T3', $2)`,
        [org.orgId, STAFF],
      );
    });
    // Only licence_grant_one_trial (0029) is left to part the two.
    expect(
      await refusal(() => licenceGrant(racing, directory(), trialOf(org, name, 'REQ-T4'))),
    ).toMatch(/^the organisation already has a trial, licence TNX-RACE-0002 /);
    expect(await licences(org.orgId)).toHaveLength(1);
    expect(await audits(org.orgId, 'org.licence_grant')).toEqual([]);
  });

  it('[B26.7] two licence-grant --trial runs at once write one trial with one audit row; the other is refused: already has a trial', async () => {
    const { org, name } = await newOrg('Trial race');
    const before = await everywhere();
    // The first has written its trial and not committed it. The second waits for its turn before
    // it looks for a trial, so it finds this one.
    const [won, lost] = await inTurn(
      (on) => licenceGrant(on, directory(), trialOf(org, name, 'REQ-T1')),
      () => refusal(() => licenceGrant(other, directory(), trialOf(org, name, 'REQ-T2'))),
    );
    expect(won.written).toBe(true);
    // Refused, never a fault: the first run's trial is named.
    expect(lost).toMatch(
      new RegExp(
        `^the organisation already has a trial, licence ${won.licenceNumber} \\(professional, 3 screens, .* reason trial\\): .*nothing was written`,
      ),
    );

    // Exactly one trial, the first run's, and exactly one audit row, its own: nothing else anywhere.
    const [trial, ...more] = await licences(org.orgId);
    expect(more).toEqual([]);
    expect(trial).toMatchObject({
      org_id: org.orgId,
      licence_number: won.licenceNumber,
      plan: 'professional',
      screens: 3,
      reason: 'trial',
      request_ref: 'REQ-T1',
      created_by: STAFF,
    });
    expect(await audits(org.orgId, 'org.licence_grant')).toEqual([
      systemRow('organization', org.orgId, {
        licenceNumber: won.licenceNumber,
        plan: 'professional',
        screens: 3,
        startsAt: trial?.starts_at.toISOString(),
        endsAt: trial?.ends_at.toISOString(),
        reason: 'trial',
        requestRef: 'REQ-T1',
        executedBy: STAFF,
      }),
    ]);
    expect(await everywhere()).toEqual({
      ...before,
      audit: before.audit + 1,
      licences: before.licences + 1,
    });
  });

  it('refuses a wrong name, an unknown id and a mismatched pair alike, without naming the organisation', async () => {
    const { org, name } = await newOrg('Licence named');
    const { org: other, name: otherName } = await newOrg('Licence neighbour');
    const before = await everywhere();
    const answers: string[] = [];
    for (const [orgId, orgName] of [
      [org.orgId, name.toUpperCase()],
      [org.orgId, `${name} `],
      [org.orgId, 'Someone Else'],
      [randomUUID(), name],
      // The neighbour's id with this organisation's name, and the reverse.
      [other.orgId, name],
      [org.orgId, otherName],
    ] as const) {
      const message = await refusal(() =>
        licenceGrant(pool, directory(), { ...licenceArgs(org, name), orgId, orgName }),
      );
      answers.push(message);
      expect(message).not.toContain(name);
      expect(message).not.toContain(otherName);
      expect(message).not.toContain('Licence');
      // licence-end is checked the same way, before it reads any licence.
      expect(
        await refusal(() =>
          licenceEnd(pool, directory(), {
            orgId,
            orgName,
            licenceNumber: 'TNX-0000-0000',
            end: { how: 'now' },
            requestRef: 'REQ-L31',
            executedBy: STAFF,
          }),
        ),
      ).toBe(message);
    }
    expect(new Set(answers)).toEqual(
      new Set([
        'the organisation id and name do not match: no organisation has this id with this name. Nothing was written; check both against the request',
      ]),
    );
    expect(await everywhere()).toEqual(before);
  });

  it('draws another number when the one drawn is taken, and fails loudly when every draw is', async () => {
    const { org, name } = await newOrg('Licence collision');
    const { org: other, name: otherName } = await newOrg('Licence collision neighbour');
    const first = await licenceGrant(pool, directory(), licenceArgs(org, name));
    // Another organisation's number, which row-level security hides from this run, and its own.
    const theirs = await licenceGrant(pool, directory(), licenceArgs(other, otherName));
    const [theirsBefore] = await licences(other.orgId);
    const fresh = drawLicenceNumber();
    const drawn: string[] = [];
    const draws = [theirs.licenceNumber, first.licenceNumber, fresh];
    const second = await licenceGrant(
      pool,
      directory(),
      { ...licenceArgs(org, name), requestRef: 'REQ-L2' },
      () => {
        const number = draws[drawn.length] ?? '';
        drawn.push(number);
        return number;
      },
    );
    expect(drawn).toEqual([theirs.licenceNumber, first.licenceNumber, fresh]);
    expect(second).toMatchObject({ licenceNumber: fresh, written: true });
    // In the order they were written.
    expect((await licences(org.orgId)).map((l) => l.licence_number)).toEqual([
      first.licenceNumber,
      fresh,
    ]);
    expect(await licences(other.orgId)).toEqual([theirsBefore]);

    const before = await everywhere();
    let tries = 0;
    const error = await licenceGrant(
      pool,
      directory(),
      { ...licenceArgs(org, name), requestRef: 'REQ-L3' },
      () => {
        tries += 1;
        return first.licenceNumber;
      },
    ).then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(String(error)).toBe('Error: no free licence number after 5 draws');
    expect(tries).toBe(5);
    expect(await everywhere()).toEqual(before);
  });

  /** licence-grant's arguments for a 7-day trial of 3 screens in `org`. */
  const trialOf = (org: TestOrg, name: string, requestRef: string): LicenceGrantArgs => ({
    orgId: org.orgId,
    orgName: name,
    plan: 'professional',
    screens: 3,
    trial: 7,
    requestRef,
    executedBy: STAFF,
    contacts: null,
  });

  it('[B26.7] licence-grant --trial writes a trial to the end of the 7th Sydney day, with its audit row; a repeat writes nothing', async () => {
    const { org, name } = await newOrg('Trial grant');
    const before = await everywhere();
    const { code, out } = await cli([
      'licence-grant',
      '--org',
      org.orgId,
      '--org-name',
      name,
      '--plan',
      'professional',
      '--screens',
      '3',
      '--trial',
      '7',
      '--request-ref',
      'Q-2027-001',
      '--executed-by',
      STAFF,
    ]);
    expect(code).toBe(0);
    const [trial, ...more] = await licences(org.orgId);
    expect(more).toEqual([]);
    expect(trial).toMatchObject({
      plan: 'professional',
      screens: 3,
      reason: 'trial',
      ends_at: new Date(endOfSydneyDay(sydneyDay(7))),
      request_ref: 'Q-2027-001',
      created_by: STAFF,
    });
    expect(await audits(org.orgId, 'org.licence_grant')).toEqual([
      systemRow('organization', org.orgId, {
        licenceNumber: trial?.licence_number,
        plan: 'professional',
        screens: 3,
        startsAt: trial?.starts_at.toISOString(),
        endsAt: trial?.ends_at.toISOString(),
        reason: 'trial',
        requestRef: 'Q-2027-001',
        executedBy: STAFF,
      }),
    ]);
    expect(await everywhere()).toEqual({
      ...before,
      audit: before.audit + 1,
      licences: before.licences + 1,
    });
    // The report marks the row as a trial, and the organisation is active on it.
    expect(out[2]).toMatch(
      new RegExp(`^  ${trial?.licence_number ?? ''}  professional  trial  3 screens  current  `),
    );
    expect(out[3]).toMatch(/^State: active, limit 3 screens, active until /);

    // The same request reference again: already written, nothing changes.
    const again = await licenceGrant(pool, directory(), trialOf(org, name, 'Q-2027-001'));
    expect(again.written).toBe(false);
    expect(await everywhere()).toEqual({
      ...before,
      audit: before.audit + 1,
      licences: before.licences + 1,
    });
  });

  it('org-create --trial writes the organisation and its trial as its first licence', async () => {
    const tess = account('tess@example.com');
    const orgName = `Trial created ${randomUUID().slice(0, 8)}`;
    const result = await orgCreate(pool, directory({ tess }), {
      orgName,
      timezone: 'Australia/Sydney',
      siteName: 'Main site',
      owners: [{ username: 'tess', name: 'Tess Example' }],
      requestRef: 'REQ-TC1',
      executedBy: STAFF,
      licence: { plan: 'essential', screens: 2, trial: 30 },
      contacts: CONTACTS,
    });
    const [trial, ...more] = await licences(result.orgId);
    expect(more).toEqual([]);
    expect(trial).toMatchObject({
      licence_number: result.licenceNumber,
      plan: 'essential',
      screens: 2,
      reason: 'trial',
      ends_at: new Date(endOfSydneyDay(sydneyDay(30))),
    });
    const [row] = (await audits(result.orgId, 'org.licence_grant')) as {
      readonly detail: { readonly reason: string };
    }[];
    expect(row?.detail.reason).toBe('trial');
    expect(await audits(result.orgId, 'membership.create')).toHaveLength(1);
  });

  it('[B26.7] refuses a trial, writing nothing, unless the organisation is in try-out, and a second trial once one was given', async () => {
    // Active on a licence: refused.
    const activeName = `Trial active ${randomUUID().slice(0, 8)}`;
    const active = await createOrg(activeName, { licenceScreens: 3 });
    const before = await everywhere();
    expect(
      await refusal(() => licenceGrant(pool, directory(), trialOf(active, activeName, 'REQ-TA'))),
    ).toMatch(/^the organisation is not in try-out \(a licence counts now\)/);
    expect(await everywhere()).toEqual(before);

    // Locked, its licence ended now: refused too, so a trial never follows a licence.
    await licenceEnd(pool, directory(), {
      orgId: active.orgId,
      orgName: activeName,
      licenceNumber: (await licences(active.orgId))[0]?.licence_number ?? '',
      end: { how: 'now' },
      requestRef: 'REQ-TA-END',
      executedBy: STAFF,
    });
    const locked = await everywhere();
    expect(
      await refusal(() => licenceGrant(pool, directory(), trialOf(active, activeName, 'REQ-TA2'))),
    ).toMatch(/^the organisation is not in try-out \(its licence has ended\)/);
    expect(await everywhere()).toEqual(locked);

    // In try-out with a licence still to come: a trial until it starts (design 3.5).
    const { org, name } = await newOrg('Trial before contract');
    await licenceGrant(pool, directory(), {
      ...licenceArgs(org, name),
      from: sydneyDay(40),
      requestRef: 'REQ-TB0',
    });
    const first = await licenceGrant(pool, directory(), trialOf(org, name, 'REQ-TB1'));
    expect(first.written).toBe(true);

    // A second trial, under another reference: refused, also once the first is ended now.
    const second = await everywhere();
    expect(
      await refusal(() => licenceGrant(pool, directory(), trialOf(org, name, 'REQ-TB2'))),
    ).toMatch(/^the organisation already has a trial, licence /);
    await licenceEnd(pool, directory(), {
      orgId: org.orgId,
      orgName: name,
      licenceNumber: first.licenceNumber ?? '',
      end: { how: 'now' },
      requestRef: 'REQ-TB3',
      executedBy: STAFF,
    });
    const ended = await everywhere();
    expect(ended).toEqual({ ...second, audit: second.audit + 1 });
    expect(
      await refusal(() => licenceGrant(pool, directory(), trialOf(org, name, 'REQ-TB4'))),
    ).toMatch(/^the organisation already has a trial, licence /);
    expect(await everywhere()).toEqual(ended);
  });

  it('[B26.7] a licence granted during a trial starts when it ends; an earlier --from adds up and prints the command that ends the trial', async () => {
    const { org, name } = await newOrg('Trial then licence');
    const trial = await licenceGrant(pool, directory(), trialOf(org, name, 'REQ-TL1'));
    const trialEnd = endOfSydneyDay(sydneyDay(7));

    const after = await licenceGrant(pool, directory(), {
      ...licenceArgs(org, name),
      screens: 2,
      requestRef: 'REQ-TL2',
    });
    const [follows] = (await licences(org.orgId)).filter((row) => row.request_ref === 'REQ-TL2');
    expect(follows?.starts_at).toEqual(new Date(trialEnd));
    expect(after.lines).toContain(
      `The licence starts when trial ${trial.licenceNumber ?? ''} ends: the trial's last day is ${sydneyDay(7)} and the licence's first day is ${sydneyDay(8)} (Sydney).`,
    );
    // A repeat of that grant is recognised, though its start is the trial's end, not now.
    expect(
      (
        await licenceGrant(pool, directory(), {
          ...licenceArgs(org, name),
          screens: 2,
          requestRef: 'REQ-TL2',
        })
      ).written,
    ).toBe(false);

    const early = await licenceGrant(pool, directory(), {
      ...licenceArgs(org, name),
      screens: 1,
      from: sydneyDay(0),
      requestRef: 'REQ-TL3',
    });
    const [now] = (await licences(org.orgId)).filter((row) => row.request_ref === 'REQ-TL3');
    expect(now?.starts_at).toEqual(new Date(startOfSydneyDay(sydneyDay(0))));
    expect(early.lines).toContain(
      `The licence and trial ${trial.licenceNumber ?? ''} add up from ${sydneyDay(0)} until the trial's last day, ${sydneyDay(7)} (Sydney): this licence's 1 screen and the trial's 3. To end the trial now, run this the way you ran this command:`,
    );
    expect(early.lines).toContain(
      `  licence-end --org ${org.orgId} --org-name '${name}' --licence ${trial.licenceNumber ?? ''} --now --request-ref <ref> --executed-by <staff>`,
    );
    expect(early.lines.some((line) => line.startsWith('State: active, limit 4 screens'))).toBe(
      true,
    );
  });

  it('says when two or more licences count at once, and offers the end of a trial that runs into a licence, once', async () => {
    const { org, name } = await newOrg('Overlap');
    const trial = (await licenceGrant(pool, directory(), trialOf(org, name, 'REQ-TG1')))
      .licenceNumber;
    const grant = (from: number, until: number, screens: number, requestRef: string) =>
      licenceGrant(pool, directory(), {
        ...licenceArgs(org, name),
        screens,
        from: sydneyDay(from),
        until: sydneyDay(until),
        requestRef,
      });
    const ending = (until: string) =>
      `  licence-end --org ${org.orgId} --org-name '${name}' --licence ${trial} ${until} --request-ref <ref> --executed-by <staff>`;
    const overlap = (from: number, until: number, limit: number, numbers: string) =>
      `From ${sydneyDay(from)} to ${sydneyDay(until)} (Sydney) the limit is ${String(limit)} screens, because licences ${numbers} count.`;
    const commands = (lines: readonly string[]) =>
      lines.filter((line) => line.startsWith('  licence-end '));
    const overlaps = (lines: readonly string[]) => lines.filter((line) => /^From /.test(line));
    const list = async () => (await cli(['licence-list', '--org', org.orgId])).out;
    expect(overlaps(await list())).toEqual([]);

    // The trial's last day is day 7: a licence from day 5 to day 6 leaves day 7 to the trial.
    const first = await grant(5, 6, 2, 'REQ-TG2');
    const warning = `Ending the trial early leaves the organisation locked after the licence's last day, ${sydneyDay(6)} (Sydney): the trial would have run until ${sydneyDay(7)}.`;
    expect(first.lines.slice(1, 4)).toEqual([
      warning,
      `The licence and trial ${trial} add up from ${sydneyDay(5)} until the licence's last day, ${sydneyDay(6)} (Sydney): this licence's 2 screens and the trial's 3. To end the trial the day before the licence starts, run this the way you ran this command:`,
      ending(`--until ${sydneyDay(4)}`),
    ]);
    expect(commands(first.lines)).toHaveLength(1);
    const pair = overlap(5, 6, 5, `${trial} and ${first.licenceNumber} both`);
    expect(overlaps(first.lines)).toEqual([pair]);
    const listed = await list();
    expect(listed.slice(listed.indexOf(pair), -2)).toEqual([
      pair,
      warning,
      'To end the trial the day before the licence starts, run this the way you ran this command:',
      ending(`--until ${sydneyDay(4)}`),
    ]);

    // A second licence from day 6: three count on that day, and no day is left without one.
    const second = await grant(6, 90, 1, 'REQ-TG3');
    const three = `${trial}, ${first.licenceNumber} and ${second.licenceNumber} all`;
    expect(overlaps(second.lines)).toEqual([
      overlap(5, 5, 5, `${trial} and ${first.licenceNumber} both`),
      overlap(6, 6, 6, three),
      overlap(7, 7, 4, `${trial} and ${second.licenceNumber} both`),
    ]);
    expect(commands(second.lines)).toEqual([ending(`--until ${sydneyDay(5)}`)]);
    expect((await list()).filter((line) => line.startsWith('Ending the trial early'))).toEqual([]);

    // A void licence neither counts nor cuts a time in two; ending the trial ends the overlap.
    const third = await grant(7, 60, 1, 'REQ-TG4');
    const end = (licenceNumber: string, how: LicenceEndArgs['end'], requestRef: string) =>
      licenceEnd(pool, directory(), {
        orgId: org.orgId,
        orgName: name,
        licenceNumber,
        end: how,
        requestRef,
        executedBy: STAFF,
      });
    await end(first.licenceNumber, { how: 'until', until: sydneyDay(5) }, 'REQ-TG5');
    const voided = await end(third.licenceNumber, { how: 'void' }, 'REQ-TG6');
    expect(overlaps(voided.lines)).toEqual([
      overlap(5, 5, 5, `${trial} and ${first.licenceNumber} both`),
      overlap(6, 7, 4, `${trial} and ${second.licenceNumber} both`),
    ]);
    expect(commands(voided.lines)).toEqual([ending(`--until ${sydneyDay(4)}`)]);
    const ended = await end(trial, { how: 'until', until: sydneyDay(4) }, 'REQ-TG7');
    expect(overlaps(ended.lines)).toEqual([]);
    expect(commands(ended.lines)).toEqual([]);

    // A licence from today beside the trial, which still counts until day 4: --now ends it.
    const now = await grant(0, 90, 7, 'REQ-TG8');
    expect(overlaps(now.lines)).toEqual([
      overlap(0, 4, 10, `${now.licenceNumber} and ${trial} both`),
      overlap(5, 5, 9, `${now.licenceNumber} and ${first.licenceNumber} both`),
      overlap(6, 90, 8, `${now.licenceNumber} and ${second.licenceNumber} both`),
    ]);
    expect(commands(now.lines)).toEqual([ending('--now')]);
  });

  it('offers the end of the trial on the day before a licence that starts later, and licence-end leaves no time without one', async () => {
    const { org, name } = await newOrg('Trial then a later licence');
    const trial = await licenceGrant(pool, directory(), trialOf(org, name, 'REQ-TG1'));
    const later = await licenceGrant(pool, directory(), {
      ...licenceArgs(org, name),
      screens: 2,
      from: sydneyDay(5),
      requestRef: 'REQ-TG2',
    });
    expect(later.lines.slice(1, 3)).toEqual([
      `The licence and trial ${trial.licenceNumber ?? ''} add up from ${sydneyDay(5)} until the trial's last day, ${sydneyDay(7)} (Sydney): this licence's 2 screens and the trial's 3. To end the trial the day before the licence starts, run this the way you ran this command:`,
      `  licence-end --org ${org.orgId} --org-name '${name}' --licence ${trial.licenceNumber ?? ''} --until ${sydneyDay(4)} --request-ref <ref> --executed-by <staff>`,
    ]);
    await licenceEnd(pool, directory(), {
      orgId: org.orgId,
      orgName: name,
      licenceNumber: trial.licenceNumber ?? '',
      end: { how: 'until', until: sydneyDay(4) },
      requestRef: 'REQ-TG3',
      executedBy: STAFF,
    });
    const rows = await licences(org.orgId);
    const at = (ref: string) => rows.find((row) => row.request_ref === ref);
    expect(at('REQ-TG1')?.ends_at).toEqual(at('REQ-TG2')?.starts_at);
  });

  it('two runs at once of one trial under one request reference: one writes it, the other answers already written', async () => {
    const { org, name } = await newOrg('Trial race same reference');
    const before = await everywhere();
    // The request reference is judged first: a repeat, not a second trial.
    const [first, second] = await inTurn(
      (on) => licenceGrant(on, directory(), trialOf(org, name, 'REQ-TS1')),
      () => licenceGrant(other, directory(), trialOf(org, name, 'REQ-TS1')),
    );
    expect(first.written).toBe(true);
    expect(second).toMatchObject({ licenceNumber: first.licenceNumber, written: false });
    expect(await licences(org.orgId)).toHaveLength(1);
    expect(await audits(org.orgId, 'org.licence_grant')).toHaveLength(1);
    expect(await everywhere()).toEqual({
      ...before,
      audit: before.audit + 1,
      licences: before.licences + 1,
    });
  });

  it('a licence granted after a trial ended starts now, with no note of the trial', async () => {
    const { org, name } = await newOrg('Trial ended then licence');
    const trial = await licenceGrant(pool, directory(), trialOf(org, name, 'REQ-TX1'));
    await licenceEnd(pool, directory(), {
      orgId: org.orgId,
      orgName: name,
      licenceNumber: trial.licenceNumber ?? '',
      end: { how: 'now' },
      requestRef: 'REQ-TX2',
      executedBy: STAFF,
    });
    const [ended] = await licences(org.orgId);
    const granted = await licenceGrant(pool, directory(), {
      ...licenceArgs(org, name),
      requestRef: 'REQ-TX3',
    });
    const [licence] = (await licences(org.orgId)).filter((row) => row.request_ref === 'REQ-TX3');
    expect(licence?.starts_at.getTime()).toBeGreaterThan(ended?.ends_at.getTime() ?? Infinity);
    expect(granted.lines.filter((line) => line.startsWith('The licence'))).toEqual([]);
  });

  it('a repeat of a trial on a later day is the same trial: its end follows from its own start', async () => {
    const { org, name } = await newOrg('Trial repeat later');
    const trial = await licenceGrant(pool, directory(), trialOf(org, name, 'REQ-TY1'));
    // Test only: the trial as if it had been granted two days ago (as the migrator would see it).
    await administrator(
      `UPDATE licence_grant
       SET starts_at = (starts_at AT TIME ZONE 'Australia/Sydney' - interval '2 days')
             AT TIME ZONE 'Australia/Sydney',
           ends_at = $2::timestamptz
       WHERE licence_number = $1`,
      [trial.licenceNumber, new Date(endOfSydneyDay(sydneyDay(5))).toISOString()],
    );
    const before = await everywhere();
    const again = await licenceGrant(pool, directory(), trialOf(org, name, 'REQ-TY1'));
    expect(again).toMatchObject({ licenceNumber: trial.licenceNumber, written: false });
    // The reference with another length, or with a licence, is not that trial.
    const differs = async (args: LicenceGrantArgs): Promise<boolean> => {
      const error = await licenceGrant(pool, directory(), args).then(
        () => null,
        (caught: unknown) => caught,
      );
      expect(error).toBeInstanceOf(LicenceDiffersError);
      return (error as LicenceDiffersError).endOnly;
    };
    expect(await differs({ ...trialOf(org, name, 'REQ-TY1'), trial: 30 })).toBe(true);
    expect(await differs({ ...licenceArgs(org, name), requestRef: 'REQ-TY1' })).toBe(false);
    expect(await everywhere()).toEqual(before);
  });

  it('[B26.7] licence-end moves a trial to the 30th day after its first and no further, and never voids it', async () => {
    const { org, name } = await newOrg('Trial extended');
    const trial = await licenceGrant(pool, directory(), trialOf(org, name, 'REQ-TE1'));
    const end = (how: Parameters<typeof licenceEnd>[2]['end'], requestRef: string) =>
      licenceEnd(pool, directory(), {
        orgId: org.orgId,
        orgName: name,
        licenceNumber: trial.licenceNumber ?? '',
        end: how,
        requestRef,
        executedBy: STAFF,
      });
    const before = await everywhere();
    expect(await refusal(() => end({ how: 'until', until: sydneyDay(31) }, 'REQ-TE2'))).toMatch(
      /past a trial's longest: its last day can be .* at the latest, the 30th day after its first/,
    );
    expect(await refusal(() => end({ how: 'void' }, 'REQ-TE3'))).toMatch(
      /only a licence that never counted may be voided; end it with --now$/,
    );
    expect(await everywhere()).toEqual(before);
    const moved = await end({ how: 'until', until: sydneyDay(30) }, 'REQ-TE4');
    expect(moved.written).toBe(true);
    const [row] = await licences(org.orgId);
    expect(row?.ends_at).toEqual(new Date(endOfSydneyDay(sydneyDay(30))));
    expect(await everywhere()).toEqual({ ...before, audit: before.audit + 1 });
  });

  it('warns at the grant when the licence after a trial gives fewer screens than are connected (trial 3, buy 1)', async () => {
    const { org, name } = await newOrg('Trial then fewer');
    await licenceGrant(pool, directory(), trialOf(org, name, 'REQ-TW1'));
    const owner = await signIn(t, org);
    for (const label of ['Trial one', 'Trial two', 'Trial three']) {
      await pairPlayer(t, owner, (await createDisplay(owner, org, label)).id);
    }
    const bought = await licenceGrant(pool, directory(), {
      ...licenceArgs(org, name),
      screens: 1,
      requestRef: 'REQ-TW2',
    });
    expect(bought.lines.filter((line) => line.startsWith('WARNING'))).toEqual([
      `WARNING: from ${sydneyDay(8)} (Sydney) the limit will be 1 screen and 3 are connected: the 2 added last will be parked then, unless screens are disconnected or another licence is granted.`,
    ]);
  });

  it('licence-end sets a later or an earlier end, each with its audit row', async () => {
    const { org, name } = await newOrg('Licence end');
    const { licenceNumber } = await licenceGrant(pool, directory(), licenceArgs(org, name));
    const [granted] = await licences(org.orgId);
    const endArgs = (until: string, requestRef: string) => ({
      orgId: org.orgId,
      orgName: name,
      licenceNumber,
      end: { how: 'until' as const, until },
      requestRef,
      executedBy: STAFF,
    });
    const extended = await licenceEnd(pool, directory(), endArgs(sydneyDay(700), 'REQ-L40'));
    expect(extended.written).toBe(true);
    const shortened = await licenceEnd(pool, directory(), endArgs(sydneyDay(30), 'REQ-L41'));
    expect(shortened.lines[0]).toBe(
      `Licence ${licenceNumber} now ends at ${new Date(endOfSydneyDay(sydneyDay(30))).toISOString()} (was ${new Date(endOfSydneyDay(sydneyDay(700))).toISOString()}).`,
    );
    const [after] = await licences(org.orgId);
    expect(after).toEqual({ ...granted, ends_at: new Date(endOfSydneyDay(sydneyDay(30))) });
    const rows = (await audits(org.orgId, 'org.licence_end')) as { readonly detail: unknown }[];
    expect(rows).toEqual([
      systemRow('organization', org.orgId, {
        licenceNumber,
        previousEndsAt: granted?.ends_at.toISOString(),
        endsAt: new Date(endOfSydneyDay(sydneyDay(700))).toISOString(),
        how: 'until',
        requestRef: 'REQ-L40',
        executedBy: STAFF,
      }),
      systemRow('organization', org.orgId, {
        licenceNumber,
        previousEndsAt: new Date(endOfSydneyDay(sydneyDay(700))).toISOString(),
        endsAt: new Date(endOfSydneyDay(sydneyDay(30))).toISOString(),
        how: 'until',
        requestRef: 'REQ-L41',
        executedBy: STAFF,
      }),
    ]);
    for (const row of rows) {
      expect(LicenceEndAuditDetailSchema.safeParse(row.detail).success).toBe(true);
    }

    // The same end again changes nothing and writes no row: exit 0.
    const before = await everywhere();
    const again = await cli([
      'licence-end',
      '--org',
      org.orgId,
      '--org-name',
      name,
      '--licence',
      licenceNumber,
      '--until',
      sydneyDay(30),
      '--request-ref',
      'REQ-L42',
      '--executed-by',
      STAFF,
    ]);
    expect(again.code).toBe(0);
    expect(again.out[0]).toMatch(/already ends at .*; nothing changed\.$/);
    expect(await everywhere()).toEqual(before);
  });

  it('licence-end --now ends a current licence at the database clock; --void makes one never count', async () => {
    const { org, name } = await newOrg('Licence now');
    /** Runs a command on a staff computer whose clock is two days slow. */
    const slowly = async <T>(run: () => Promise<T>): Promise<T> => {
      vi.useFakeTimers({ toFake: ['Date'], now: Date.now() - 2 * 86_400_000 });
      try {
        return await run();
      } finally {
        vi.useRealTimers();
      }
    };
    const byNumber = async (number: string) =>
      (await licences(org.orgId)).find((l) => l.licence_number === number);
    // Granted first and starts last: the list below is in the order of the starts.
    const upcoming = await licenceGrant(pool, directory(), {
      ...licenceArgs(org, name),
      from: sydneyDay(5),
      requestRef: 'REQ-L2',
    });
    const args = licenceArgs(org, name);
    const grantedAt = Date.now();
    const current = await slowly(() => licenceGrant(pool, directory(), args));
    const granted = await byNumber(current.licenceNumber);
    expect(Math.abs((granted?.starts_at.getTime() ?? 0) - grantedAt)).toBeLessThan(60_000);
    const end = (licenceNumber: string, how: 'now' | 'void', requestRef: string) =>
      licenceEnd(pool, directory(), {
        orgId: org.orgId,
        orgName: name,
        licenceNumber,
        end: { how },
        requestRef,
        executedBy: STAFF,
      });

    // An upcoming licence cannot end now: it is voided instead.
    const before = await everywhere();
    expect(await refusal(() => end(upcoming.licenceNumber, 'now', 'REQ-L50'))).toMatch(
      /has not started .* use --void/,
    );
    expect(await everywhere()).toEqual(before);

    const startedAt = Date.now();
    const ended = await slowly(() => end(current.licenceNumber, 'now', 'REQ-L51'));
    expect(ended.written).toBe(true);
    const now = await byNumber(current.licenceNumber);
    expect(Math.abs((now?.ends_at.getTime() ?? 0) - startedAt)).toBeLessThan(60_000);
    expect(
      ended.lines.some((line) =>
        line.includes(`${current.licenceNumber}  professional  3 screens  ended`),
      ),
    ).toBe(true);
    // Every licence is listed, in the order of its start, whichever row changed last.
    expect(ended.lines[1]).toBe(`Organisation ${JSON.stringify(name)} (${org.orgId}): 2 licences.`);
    expect(ended.lines.slice(2, 4).map((line) => line.trim().split('  ').slice(0, 4))).toEqual([
      [current.licenceNumber, 'professional', '3 screens', 'ended'],
      [upcoming.licenceNumber, 'professional', '3 screens', 'upcoming'],
    ]);

    const voided = await end(upcoming.licenceNumber, 'void', 'REQ-L52');
    expect(voided.written).toBe(true);
    const gone = await byNumber(upcoming.licenceNumber);
    expect(gone?.ends_at).toEqual(gone?.starts_at);
    expect(voided.lines.some((line) => line.includes('  void  never counted  '))).toBe(true);
    const ends = (await audits(org.orgId, 'org.licence_end')) as {
      readonly detail: { readonly how: string; readonly endsAt: string };
    }[];
    expect(ends.map((row) => row.detail.how)).toEqual(['now', 'void']);
    expect(ends[1]?.detail.endsAt).toBe(gone?.starts_at.toISOString());

    // A void licence is never changed again; voiding it again changes nothing.
    const settled = await everywhere();
    for (const how of ['now', 'until'] as const) {
      expect(
        await refusal(() =>
          licenceEnd(pool, directory(), {
            orgId: org.orgId,
            orgName: name,
            licenceNumber: upcoming.licenceNumber,
            end: how === 'now' ? { how } : { how, until: sydneyDay(90) },
            requestRef: 'REQ-L53',
            executedBy: STAFF,
          }),
        ),
      ).toMatch(/void: it never counted, and a void licence is never changed again/);
    }
    expect(await end(upcoming.licenceNumber, 'void', 'REQ-L54')).toMatchObject({ written: false });
    expect(await everywhere()).toEqual(settled);
  });

  it("refuses another organisation's licence exactly as a number never issued", async () => {
    const { org, name } = await newOrg('Licence own');
    const { org: other, name: otherName } = await newOrg('Licence other');
    const theirs = await licenceGrant(pool, directory(), licenceArgs(other, otherName));
    const never = 'TNX-ZZZZ-ZZZZ';
    const before = await everywhere();
    const answer = (licenceNumber: string) =>
      refusal(() =>
        licenceEnd(pool, directory(), {
          orgId: org.orgId,
          orgName: name,
          licenceNumber,
          end: { how: 'void' },
          requestRef: 'REQ-L60',
          executedBy: STAFF,
        }),
      );
    const toTheirs = await answer(theirs.licenceNumber);
    const toNone = await answer(never);
    expect(toTheirs.replace(theirs.licenceNumber, '<number>')).toBe(
      toNone.replace(never, '<number>'),
    );
    expect(toNone).toBe(
      `the organisation has no licence numbered ${never}; nothing was written (licence-list --org lists its licences)`,
    );
    expect(await everywhere()).toEqual(before);
    expect((await licences(other.orgId))[0]?.ends_at.getTime()).toBe(
      endOfSydneyDay(sydneyDay(365)),
    );
  });

  it('licence-end writes nothing when another change set the end after this run read it', async () => {
    const { org, name } = await newOrg('Licence stale');
    const { licenceNumber } = await licenceGrant(pool, directory(), licenceArgs(org, name));
    const elsewhere = new Date(endOfSydneyDay(sydneyDay(200)));
    // Just before this run's conditional UPDATE, another change commits a new end. It runs once
    // and changes exactly the one row, so the case cannot pass or fail for any other reason.
    const changedElsewhere: (number | null)[] = [];
    const racing = intercepted(pool, async (text) => {
      if (!text.includes('UPDATE licence_grant')) return;
      const other = new pg.Client({ connectionString: migratorUrl() });
      await other.connect();
      try {
        await other.query('BEGIN');
        await other.query("SELECT set_config('app.org_id', $1, true)", [org.orgId]);
        const changed = await other.query(
          'UPDATE licence_grant SET ends_at = $2 WHERE licence_number = $1',
          [licenceNumber, elsewhere],
        );
        await other.query('COMMIT');
        changedElsewhere.push(changed.rowCount);
      } finally {
        await other.end();
      }
    });
    expect(
      await refusal(() =>
        licenceEnd(racing, directory(), {
          orgId: org.orgId,
          orgName: name,
          licenceNumber,
          end: { how: 'until', until: sydneyDay(500) },
          requestRef: 'REQ-L70',
          executedBy: STAFF,
        }),
      ),
    ).toMatch(/another change to licence .* got there first.*Nothing was written/);
    expect(changedElsewhere).toEqual([1]);
    expect((await licences(org.orgId))[0]?.ends_at).toEqual(elsewhere);
    expect(await audits(org.orgId, 'org.licence_end')).toEqual([]);
  });

  it('licence-list prints the licences and the state, and writes nothing anywhere', async () => {
    const { org, name } = await newOrg('Licence list');
    const { licenceNumber } = await licenceGrant(pool, directory(), licenceArgs(org, name));
    const [licence] = await licences(org.orgId);
    const before = await everywhere();
    const listed = await cli(['licence-list', '--org', org.orgId]);
    expect(listed.code).toBe(0);
    expect(await everywhere()).toEqual(before);
    const until = sydneyDay(365);
    expect(listed.out).toEqual([
      `Organisation ${JSON.stringify(name)} (${org.orgId}): 1 licence.`,
      `  ${licenceNumber}  professional  3 screens  current  first day ${sydneyDateOf(licence?.starts_at.getTime() ?? 0)}, last day ${until} (Sydney)  ${licence?.starts_at.toISOString() ?? ''} to ${new Date(endOfSydneyDay(until)).toISOString()} (UTC)`,
      `State: active, limit 3 screens, active until ${new Date(endOfSydneyDay(until)).toISOString()} (last day ${until}, Sydney).`,
      'Screens connected: 0.',
      NO_COPIED_PLAYERS,
    ]);
    // An unknown organisation is refused, and nothing is written either.
    const unknown = await cli(['licence-list', '--org', randomUUID()]);
    expect(unknown).toMatchObject({ code: 1, err: ['refused: no organisation has this id'] });
    expect(await everywhere()).toEqual(before);
  });

  it('[B26.9] licence-list prints the copied players recorded or still seen in 30 days, last seen only for the one still on record', async () => {
    const name = `Runs in turn ${randomUUID().slice(0, 8)}`;
    const org = await createOrg(name, { licenceScreens: 3 });
    const owner = await signIn(t, org);
    const copied = async (o: TestOrg, by: Operator, label: string, seen: string | null) => {
      const display = await createDisplay(by, o, label);
      await withOrg(pool, o.orgId, async (tx) => {
        // What the heartbeats and the copy_episodes job leave; null: paired again since.
        await tx.query(
          `INSERT INTO display_delivery (display_id, org_id, copies_first_seen_at,
                                         copies_last_seen_at, copies_recorded_for)
           VALUES ($1, app_org_id(), $2, $3, $2)
           ON CONFLICT (display_id) DO UPDATE SET copies_first_seen_at = $2,
             copies_last_seen_at = $3, copies_recorded_for = $2`,
          [display.id, seen === null ? null : '2026-12-01T00:00:00Z', seen],
        );
      });
      return display.id;
    };
    const record = (o: TestOrg, displayId: string) =>
      withOrg(pool, o.orgId, async (tx) => {
        await auditScoped(tx, {
          actorType: 'system',
          actorId: null,
          action: 'org.licence_copies_seen',
          objectType: 'display',
          objectId: displayId,
          result: 'success',
          detail: { staff: 0 },
        });
        const { rows } = await tx.query<{ id: string; at: Date }>(
          `SELECT id, occurred_at AS at FROM audit_event
           WHERE object_id = $1 AND action = 'org.licence_copies_seen' ORDER BY id DESC LIMIT 1`,
          [displayId],
        );
        return { id: rows[0]?.id ?? '', at: rows[0]?.at.toISOString() ?? '' };
      });
    /** Moves a row's time back, which no role may: past the trigger, as the administrator. */
    const age = async (id: string, days: number) => {
      const admin = await superuser();
      try {
        await admin.query("SET session_replication_role = 'replica'");
        const { rows } = await admin.query<{ at: Date }>(
          `UPDATE audit_event SET occurred_at = now() - make_interval(days => $2) WHERE id = $1
           RETURNING date_trunc('milliseconds', occurred_at) AS at`,
          [id, days],
        );
        return rows[0]?.at.toISOString() ?? '';
      } finally {
        await admin.end();
      }
    };
    const newEpisode = (displayId: string) =>
      withOrg(pool, org.orgId, (tx) =>
        tx.query(
          "UPDATE display_delivery SET copies_first_seen_at = '2026-12-09T00:00:00Z' WHERE display_id = $1",
          [displayId],
        ),
      );
    const list = async () => (await cli(['licence-list', '--org', org.orgId])).out;
    // A line of its own for none, so that staff can tell it from an older version of the command.
    expect((await list()).filter((line) => /copied/i.test(line))).toEqual([NO_COPIED_PLAYERS]);

    // Recorded more than 30 days ago. Only an episode that is on the screen's record and was seen
    // since stays: not one that is over, one whose screen was paired again, or one that a later
    // episode, not recorded yet, has replaced.
    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const seenAt = daysAgo(29);
    const running = await copied(org, owner, 'Still seen', seenAt);
    await age((await record(org, running)).id, 60);
    const long = await record(org, running);
    const recordedAt = await age(long.id, 31);
    for (const [label, seen] of [
      ['Over', daysAgo(30.1)],
      ['Paired again, long ago', null],
      ['Replaced', seenAt],
    ] as const) {
      const id = await copied(org, owner, label, seen);
      await age((await record(org, id)).id, 31);
      if (label === 'Replaced') await newEpisode(id);
    }
    const lobby = await copied(org, owner, 'Lobby "A"', '2026-12-02T03:04:05.678Z');
    const old = await record(org, lobby);
    await age(old.id, 31);
    const earlier = { at: await age((await record(org, lobby)).id, 29) };
    const latest = await record(org, lobby);
    const again = await copied(org, owner, 'Paired again', null);
    const gone = await record(org, again);
    // A new episode the job has not recorded yet: the last recorded one is over.
    const next = await copied(org, owner, 'Not recorded yet', '2026-12-02T03:04:05.678Z');
    const before = await record(org, next);
    await newEpisode(next);
    const other = await createOrg('Copied players, other');
    await record(other, await copied(other, await signIn(t, other), 'Theirs', null));

    const lines = await list();
    const from = lines.findIndex((line) => line.startsWith('Episodes of copied players'));
    const siteName = await withOrg(pool, org.orgId, async (tx) => {
      const { rows } = await tx.query<{ name: string }>('SELECT name FROM site WHERE id = $1', [
        org.siteId,
      ]);
      return rows[0]?.name ?? '';
    });
    const site = (label: string) => `${JSON.stringify(label)} at ${JSON.stringify(siteName)}`;
    expect(lines.slice(from)).toEqual([
      'Episodes of copied players recorded or still seen in the last 30 days: 5.',
      `  display ${running}  ${site('Still seen')}  recorded ${recordedAt} (UTC)  last seen ${seenAt} (UTC)`,
      `  display ${lobby}  ${site('Lobby "A"')}  recorded ${earlier.at} (UTC)`,
      `  display ${lobby}  ${site('Lobby "A"')}  recorded ${latest.at} (UTC)  last seen 2026-12-02T03:04:05.678Z (UTC)`,
      `  display ${again}  ${site('Paired again')}  recorded ${gone.at} (UTC)`,
      `  display ${next}  ${site('Not recorded yet')}  recorded ${before.at} (UTC)`,
    ]);
  });

  it('warns when a coming end of a licence would park screens, one line for each drop, with its Sydney day, at any distance', async () => {
    const name = `Licence drop ${randomUUID().slice(0, 8)}`;
    const org = await createOrg(name, { licenceScreens: 3 });
    await addContact(org.orgId);
    const [fixture] = await licences(org.orgId);
    const owner = await signIn(t, org);
    for (const label of ['Drop one', 'Drop two', 'Drop three']) {
      await pairPlayer(t, owner, (await createDisplay(owner, org, label)).id);
    }
    const drop = (day: number, limit: number, parked: string) =>
      `WARNING: from ${sydneyDay(day)} (Sydney) the limit will be ${limit === 1 ? '1 screen' : `${String(limit)} screens`} and 3 are connected: ${parked} will be parked then, unless screens are disconnected or another licence is granted.`;
    const warnings = (lines: readonly string[]) =>
      lines.filter((line) => line.startsWith('WARNING'));
    // Staff replace the fixture by a base licence of 1 screen for a year: 3 connected, over now.
    // The fixture has started, so it is ended now: only a licence that never counted is voided.
    await licenceEnd(pool, directory(), {
      orgId: org.orgId,
      orgName: name,
      licenceNumber: fixture?.licence_number ?? '',
      end: { how: 'now' },
      requestRef: 'REQ-D0',
      executedBy: STAFF,
    });
    const base = await licenceGrant(pool, directory(), {
      ...licenceArgs(org, name),
      screens: 1,
      requestRef: 'REQ-D1',
    });
    expect(warnings(base.lines)).toEqual([
      'WARNING: 3 screens connected, more than the limit of 1: the 2 added last are parked.',
    ]);
    // A top-up of 2 screens to day 200: none parked now, and its end parks two.
    const topUp = await licenceGrant(pool, directory(), {
      ...licenceArgs(org, name),
      screens: 2,
      until: sydneyDay(200),
      requestRef: 'REQ-D2',
    });
    expect(warnings(topUp.lines)).toEqual([drop(201, 1, 'the 2 added last')]);
    const listed = await cli(['licence-list', '--org', org.orgId]);
    expect(listed.out.slice(-3)).toEqual([
      'Screens connected: 3.',
      drop(201, 1, 'the 2 added last'),
      NO_COPIED_PLAYERS,
    ]);

    // Staff end the top-up earlier, on day 100: its end prints the new day.
    const [second] = (await licences(org.orgId)).filter((row) => row.request_ref === 'REQ-D2');
    const ended = await licenceEnd(pool, directory(), {
      orgId: org.orgId,
      orgName: name,
      licenceNumber: second?.licence_number ?? '',
      end: { how: 'until', until: sydneyDay(100) },
      requestRef: 'REQ-D3',
      executedBy: STAFF,
    });
    expect(warnings(ended.lines)).toEqual([drop(101, 1, 'the 2 added last')]);

    // A third licence of 1 screen to day 150: two drops are coming, one line for each.
    const third = await licenceGrant(pool, directory(), {
      ...licenceArgs(org, name),
      screens: 1,
      until: sydneyDay(150),
      requestRef: 'REQ-D4',
    });
    expect(warnings(third.lines)).toEqual([
      drop(101, 2, 'the one added last'),
      drop(151, 1, 'the 2 added last'),
    ]);
  });

  it('warns of a smaller licence after days with none, also while the organisation is locked', async () => {
    const name = `Licence gap ${randomUUID().slice(0, 8)}`;
    const org = await createOrg(name, { licenceScreens: 3 });
    await addContact(org.orgId);
    const [fixture] = await licences(org.orgId);
    const owner = await signIn(t, org);
    for (const label of ['Gap one', 'Gap two', 'Gap three']) {
      await pairPlayer(t, owner, (await createDisplay(owner, org, label)).id);
    }
    const end = (how: Parameters<typeof licenceEnd>[2]['end'], requestRef: string) =>
      licenceEnd(pool, directory(), {
        orgId: org.orgId,
        orgName: name,
        licenceNumber: fixture?.licence_number ?? '',
        end: how,
        requestRef,
        executedBy: STAFF,
      });
    const warnings = (lines: readonly string[]) =>
      lines.filter((line) => line.startsWith('WARNING'));
    const drop = `WARNING: from ${sydneyDay(20)} (Sydney) the limit will be 1 screen and 3 are connected: the 2 added last will be parked then, unless screens are disconnected or another licence is granted.`;
    // The licence of 3 ends on day 10, and the next, of 1 screen, starts on day 20.
    await end({ how: 'until', until: sydneyDay(10) }, 'REQ-G1');
    const next = await licenceGrant(pool, directory(), {
      ...licenceArgs(org, name),
      screens: 1,
      from: sydneyDay(20),
      requestRef: 'REQ-G2',
    });
    expect(warnings(next.lines)).toEqual([drop]);

    const locked = await end({ how: 'now' }, 'REQ-G3');
    expect(warnings(locked.lines)).toEqual([
      'WARNING: 3 screens connected, more than the limit of 0.',
      drop,
    ]);
  });

  it('warns when more screens are connected than the limit', async () => {
    // Its screens are paired under a two-screen licence, as pairing is a licensed write; then the
    // licence is ended and a smaller one granted, so more screens are connected than the limit.
    const name = `Licence over ${randomUUID().slice(0, 8)}`;
    const org = await createOrg(name, { licenceScreens: 2 });
    await addContact(org.orgId);
    const [fixture] = await licences(org.orgId);
    const owner = await signIn(t, org);
    const first = await createDisplay(owner, org, 'Over limit one');
    await pairPlayer(t, owner, first.id);
    const second = await createDisplay(owner, org, 'Over limit two');
    await pairPlayer(t, owner, second.id);
    const within = await cli(['licence-list', '--org', org.orgId]);
    expect(within.out.slice(-2)).toEqual(['Screens connected: 2.', NO_COPIED_PLAYERS]);
    // The licence has started, so it cannot be voided back into a try-out (shared decision 2,
    // docs/licence-trials-design.md section 3.5): it is ended now. Locked, the limit is 0, and no
    // screen is called parked.
    await licenceEnd(pool, directory(), {
      orgId: org.orgId,
      orgName: name,
      licenceNumber: fixture?.licence_number ?? '',
      end: { how: 'now' },
      requestRef: 'REQ-L50',
      executedBy: STAFF,
    });
    const [ended] = await licences(org.orgId);
    const endedAt = ended?.ends_at ?? new Date(0);
    const locked = await cli(['licence-list', '--org', org.orgId]);
    expect(locked.out.slice(-4)).toEqual([
      `State: locked since ${endedAt.toISOString()} (last day ${sydneyDateOf(endedAt.getTime() - 1)}, Sydney), limit 0 screens.`,
      'Screens connected: 2.',
      'WARNING: 2 screens connected, more than the limit of 0.',
      NO_COPIED_PLAYERS,
    ]);
    await licenceGrant(pool, directory(), { ...licenceArgs(org, name), screens: 1 });
    const over = await cli(['licence-list', '--org', org.orgId]);
    // Active and over: the screen added last is parked (docs/licence-parked-screens-design.md
    // section 3.10). Its licence then simply ends, which is the lock: no drop line.
    expect(over.out.slice(-3)).toEqual([
      'Screens connected: 2.',
      'WARNING: 2 screens connected, more than the limit of 1: the one added last is parked.',
      NO_COPIED_PLAYERS,
    ]);
    // A revoked player is no longer connected: it leaves the count, and the warning goes.
    const revoked = await owner.fetch(`/api/displays/${second.id}/revoke-player`, {
      method: 'POST',
    });
    expect(revoked.status).toBe(200);
    const afterRevoke = await cli(['licence-list', '--org', org.orgId]);
    expect(afterRevoke.out.slice(-2)).toEqual(['Screens connected: 1.', NO_COPIED_PLAYERS]);
    expect(afterRevoke.out.some((line) => line.startsWith('WARNING'))).toBe(false);
  });

  // docs/licence-stripe-design.md sections 4.1, 4.2 and 9.
  describe('offers and the Stripe customer', () => {
    const write = (org: TestOrg, name: string, terms: Partial<LicenceOfferArgs> = {}) =>
      licenceOffer(pool, directory(), offerOf(org, name, terms));
    const from = (day: string) => ({ start: { how: 'from', from: day } as const });
    const follows = (offerId: string) => ({ start: { how: 'follows', offerId } as const });
    const ADDS = { start: { how: 'adds-screens' } as const };
    /** A later offer of an organisation: its customer is linked already. */
    const LATER = { stripeCustomer: null, requestRef: 'Q-2' };
    const TODAY = sydneyDay(0);
    const NOT_THEIRS =
      "Look at the customer in Stripe: its metadata holds the organisation id. If the name and the id there are this organisation's, the other organisation's link is the wrong one. Ask the database administrator which organisation it is. Correct its link with licence-customer, to its own customer in Stripe; make one if it has none. Then look in Stripe at the invoices this customer has paid: one may have switched on a licence of that organisation. Then run this again.";

    /** The command line of `licence-offer`, 12 screens by the year. */
    const offerLine = (org: TestOrg, name: string, extra: readonly string[]): string[] => [
      ...['licence-offer', '--org', org.orgId, '--org-name', name, '--plan', 'professional'],
      ...['--screens', '12', '--interval', 'year', '--amount', '5280.00'],
      ...['--request-ref', 'Q-1', '--executed-by', STAFF, ...extra],
    ];

    /** What the command must have said of a licence that a payment then wrote. */
    const paidNowLine = (paid: PaidLicence): string => {
      const { startsAt, endsAt } = bought(paid);
      return `If this offer is paid now, its licence runs from ${sydneyDateOf(Date.parse(startsAt))} to ${sydneyDateOf(Date.parse(endsAt) - 1)} (Sydney).`;
    };

    /** Runs a command that must refuse and write nothing; returns the message. */
    async function refusedWhole(work: () => Promise<unknown>): Promise<string> {
      const before = await everywhere();
      const message = await refusal(work);
      expect(await everywhere()).toEqual(before);
      return message;
    }

    it('licence-offer writes one offer, links the customer, and prints what the invoice in Stripe needs', async () => {
      const { org, name } = await payingOrg('First offer');
      const before = await everywhere();
      const customer = stripeId('cus_', 14);
      const { code, out } = await cli(
        offerLine(org, name, ['--bank-transfer', '--po', 'PO 17/b', '--stripe-customer', customer]),
      );
      expect(code).toBe(0);
      const [offer, ...more] = await offersOf(org.orgId);
      expect(more).toEqual([]);
      const id = offer?.id ?? '';
      expect(offer).toEqual({
        id,
        org_id: org.orgId,
        plan: 'professional',
        screens: 12,
        interval: 'year',
        amount_cents: 528_000,
        currency: 'aud',
        bank_transfer: true,
        not_before: null,
        follows_offer_id: null,
        purchase_order: 'PO 17/b',
        withdrawn_at: null,
        request_ref: 'Q-1',
        created_by: STAFF,
      });
      expect(await customerLinked(org.orgId)).toBe(customer);
      expect(await everywhere()).toEqual({
        ...before,
        audit: before.audit + 1,
        offers: before.offers + 1,
        customers: before.customers + 1,
      });
      const rows = (await audits(org.orgId, 'org.licence_offer')) as { detail: unknown }[];
      expect(rows).toEqual([
        systemRow('organization', org.orgId, {
          offerId: id,
          plan: 'professional',
          screens: 12,
          interval: 'year',
          amountCents: 528_000,
          currency: 'aud',
          bankTransfer: true,
          notBefore: null,
          followsOfferId: null,
          stripeCustomerId: customer,
          requestRef: 'Q-1',
          executedBy: STAFF,
        }),
      ]);
      expect(LicenceOfferAuditDetailSchema.safeParse(rows[0]?.detail).success).toBe(true);

      const paid = await payOffer(org.orgId, id, { method: 'bank_transfer' });
      expect(out).toEqual([
        `Offer ${id} written: professional, 12 screens, yearly, A$5280.00 including GST, by card or bank transfer.`,
        'For the invoice in Stripe:',
        `  Customer: ${customer}`,
        '  Amount: A$5280.00 including GST',
        '  Purchase order number: PO 17/b',
        `  Metadata: licence_offer_id = ${id}`,
        paidNowLine(paid),
        `Organisation ${JSON.stringify(name)} (${org.orgId}): 0 licences.`,
        `  Offer ${id}  professional, 12 screens, yearly, A$5280.00  card or bank transfer  purchase order PO 17/b  open`,
        `Stripe customer: ${customer}`,
        'State: try-out (no licence has counted yet), limit 0 screens.',
        'Screens connected: 0.',
      ]);
      expect(bought(paid)).toMatchObject({ plan: 'professional', screens: 12 });
      expect(sydneyDateOf(Date.parse(bought(paid).startsAt))).toBe(TODAY);
    });

    it('a monthly offer is paid by card alone, and its lines leave out what it does not have', async () => {
      const { org, name } = await payingOrg('Monthly offer');
      const { offerId, lines } = await write(org, name, {
        screens: 1,
        interval: 'month',
        amountCents: 44_005,
      });
      expect(lines[0]).toBe(
        `Offer ${offerId} written: professional, 1 screen, monthly, A$440.05 including GST, by card only.`,
      );
      expect(lines.filter((line) => /purchase order/i.test(line))).toEqual([]);
      expect(lines).toContain(
        `  Offer ${offerId}  professional, 1 screen, monthly, A$440.05  card only  open`,
      );
      expect(await payOffer(org.orgId, offerId, { method: 'bank_transfer' })).toEqual({
        outcome: 'refused',
        refusal: 'method_not_allowed',
      });
      expect(lines).toContain(paidNowLine(await payOffer(org.orgId, offerId)));
    });

    it('a repeat answers with the same offer and the lines for Stripe, and writes nothing: each form, also on a later day', async () => {
      const { org, name } = await payingOrg('Offer repeat');
      const customer = stripeId('cus_', 14);
      const first = { purchaseOrder: 'PO-1', bankTransfer: true, stripeCustomer: customer };
      const again = async (terms: Partial<LicenceOfferArgs>, offerId: string) => {
        const before = await everywhere();
        const repeat = await write(org, name, terms);
        expect(repeat).toMatchObject({ offerId, written: false });
        expect(await everywhere()).toEqual(before);
        return repeat.lines;
      };
      const one = await write(org, name, first);
      const lines = await again(first, one.offerId);
      expect(lines.slice(0, 6)).toEqual([
        `Offer ${one.offerId} was already written for request reference Q-1; nothing changed.`,
        'For the invoice in Stripe:',
        `  Customer: ${customer}`,
        '  Amount: A$5280.00 including GST',
        '  Purchase order number: PO-1',
        `  Metadata: licence_offer_id = ${one.offerId}`,
      ]);
      // The first answer may have been lost: what it said of a payment is said again until one came.
      const said = one.lines.filter((line) => line.startsWith('If this offer is paid now'));
      expect(said).toHaveLength(1);
      expect(lines[6]).toBe(said[0]);
      expect(lines[7]).toMatch(/^Organisation /);
      // The customer may be left out: it is linked by now.
      const unnamed = await again({ ...first, stripeCustomer: null }, one.offerId);
      expect(unnamed).toEqual(lines);

      // --follows: the first run withdrew the offer it follows, and the repeat finds it so.
      bought(await payOffer(org.orgId, one.offerId));
      const next = { ...LATER, ...follows(one.offerId) };
      const two = await write(org, name, next);
      const followed = await again(next, two.offerId);
      expect(followed.slice(1, 4)).toEqual([
        `Offer ${one.offerId} is withdrawn.`,
        'A payment of it switches nothing on from now, and has to be refunded: void any open invoice of it in Stripe, but not one whose number a licence has (first read the rule about voiding in section 7.8). Licences already paid stay as they are.',
        'For the invoice in Stripe:',
      ]);
      bought(await payOffer(org.orgId, two.offerId));
      expect((await again(next, two.offerId)).join('\n')).not.toContain('is paid now');

      // A first day to come, and a trial that runs: said as the first answer said it. A void
      // licence is no payment, so it is said again after one.
      const waits = await payingOrg('Offer repeat trial');
      const cus = stripeId('cus_', 14);
      await licenceGrant(pool, directory(), trialOf(waits.org, waits.name, 'REQ-F9'));
      const starts = [null, from(sydneyDay(3)).start, from(sydneyDay(30)).start];
      for (const [index, start] of starts.entries()) {
        const args = {
          stripeCustomer: cus,
          start,
          requestRef: `Q-W${String(index)}`,
        };
        const answer = await write(waits.org, waits.name, args);
        const told = (given: readonly string[]) =>
          given.filter((line) => /^(If|Once|The licence starts)/.test(line));
        expect(told(answer.lines).length).toBeGreaterThan(0);
        const repeat = async () => told((await write(waits.org, waits.name, args)).lines);
        expect(await repeat()).toEqual(told(answer.lines));
        const paid = bought(await payOffer(waits.org.orgId, answer.offerId));
        expect(await repeat()).toEqual([]);
        await licenceEnd(
          pool,
          directory(),
          endOf(waits.org, waits.name, paid.licenceNumber, 'void'),
        );
        expect(await repeat()).toEqual(told(answer.lines));
        await licenceOfferWithdraw(
          pool,
          directory(),
          withdrawalOf(waits.org, waits.name, answer.offerId),
        );
      }

      // --adds-screens, beside a licence that has not ended.
      const more = { ...LATER, ...ADDS, requestRef: 'Q-3' };
      const three = await write(org, name, more);
      await again(more, three.offerId);

      // --from, on a later day: its first day lies before today, which a new offer is refused for.
      const dated = { ...LATER, ...from(TODAY), requestRef: 'Q-4' };
      const four = await write(org, name, dated);
      await again(dated, four.offerId);
      const yesterday = sydneyDay(-1);
      await administrator('UPDATE public.licence_offer SET not_before = $2 WHERE id = $1', [
        four.offerId,
        new Date(startOfSydneyDay(yesterday)),
      ]);
      await again({ ...dated, ...from(yesterday) }, four.offerId);

      // A contact who is gone, or a licence granted since, changes no answer.
      await administrator('DELETE FROM public.licence_contact WHERE org_id = $1', [org.orgId]);
      await again(first, one.offerId);
      expect(await audits(org.orgId, 'org.licence_offer')).toHaveLength(4);
    });

    it('a repeat of an offer that is withdrawn by now says so, and gives no lines for an invoice', async () => {
      const { org, name } = await payingOrg('Repeat withdrawn');
      const args = { stripeCustomer: stripeId('cus_', 14) };
      const { offerId } = await write(org, name, args);
      await licenceOfferWithdraw(pool, directory(), withdrawalOf(org, name, offerId));
      const { lines, written } = await write(org, name, args);
      expect(written).toBe(false);
      expect(lines.slice(0, 2)).toEqual([
        `Offer ${offerId} was already written for request reference Q-1; nothing changed.`,
        'It is withdrawn: a payment of it switches nothing on, so make no invoice for it. A new offer needs its own request reference.',
      ]);
      expect(lines.join('\n')).not.toMatch(/invoice in Stripe|Metadata/);
    });

    it('a repeat that differs in any one term is refused, and the message names the term', async () => {
      const { org, name } = await payingOrg('Offer differs');
      const first = await write(org, name, { screens: 1 });
      bought(await payOffer(org.orgId, first.offerId));
      const terms = {
        ...LATER,
        purchaseOrder: 'PO-1',
        bankTransfer: true,
        ...from(sydneyDay(100)),
      };
      const { offerId } = await write(org, name, terms);
      const other = stripeId('cus_', 14);
      for (const [differs, named] of [
        [{ plan: 'custom' }, '--plan'],
        [{ screens: 13 }, '--screens'],
        [{ interval: 'month', bankTransfer: true }, '--interval'],
        [{ amountCents: 528_001 }, '--amount'],
        [{ bankTransfer: false }, '--bank-transfer'],
        [{ purchaseOrder: null }, '--po'],
        [{ purchaseOrder: 'PO-2' }, '--po'],
        [from(sydneyDay(101)), '--from'],
        [{ start: null }, '--from'],
        [follows(first.offerId), '--from, --follows'],
        [{ screens: 13, stripeCustomer: other }, '--screens, --stripe-customer'],
      ] satisfies readonly (readonly [Partial<LicenceOfferArgs>, string])[]) {
        expect(await refusedWhole(() => write(org, name, { ...terms, ...differs }))).toBe(
          `request reference Q-2 already has offer ${offerId}, which differs from this command in ${named}; nothing was written. licence-list --org shows that offer. A new offer needs its own request reference`,
        );
      }
      // An offer holds no customer, so a new one would not answer this.
      const linked = await customerLinked(org.orgId);
      expect(await refusedWhole(() => write(org, name, { ...terms, stripeCustomer: other }))).toBe(
        `the organisation's Stripe customer is ${linked ?? ''}, not ${other}; nothing was written. Leave out --stripe-customer to keep ${linked ?? ''}. If that link is wrong, correct it with licence-customer first`,
      );
      // The other way about: an offer that follows one, repeated without it.
      const next = { ...LATER, ...follows(first.offerId), requestRef: 'Q-3' };
      const following = await write(org, name, next);
      expect(await refusedWhole(() => write(org, name, { ...next, start: null }))).toContain(
        `already has offer ${following.offerId}, which differs from this command in --follows;`,
      );
    });

    it('the first offer needs a Stripe customer, a later one may leave it out or repeat it, and none changes it', async () => {
      const { org, name } = await payingOrg('Offer customer');
      expect(await refusedWhole(() => write(org, name, { stripeCustomer: null }))).toBe(
        'the organisation has no Stripe customer yet, and its first offer records one; nothing was written. Make the customer in Stripe, with the organisation id in its metadata, and give its id with --stripe-customer',
      );
      const customer = stripeId('cus_', 14);
      await write(org, name, { stripeCustomer: customer });
      const other = stripeId('cus_', 14);
      const later = { requestRef: 'Q-2', ...ADDS };
      expect(await refusedWhole(() => write(org, name, { ...later, stripeCustomer: other }))).toBe(
        `the organisation's Stripe customer is ${customer}, not ${other}; nothing was written. Leave out --stripe-customer to keep ${customer}. If that link is wrong, correct it with licence-customer first`,
      );
      await write(org, name, { ...later, stripeCustomer: customer });
      const { lines } = await write(org, name, {
        ...later,
        stripeCustomer: null,
        requestRef: 'Q-3',
      });
      expect(lines).toContain(`  Customer: ${customer}`);
      expect(await customerLinked(org.orgId)).toBe(customer);
      // Only the run that linked it says so in its audit row.
      const linked = (await audits(org.orgId, 'org.licence_offer')) as {
        detail: { stripeCustomerId: string | null };
      }[];
      expect(linked.map((row) => row.detail.stripeCustomerId)).toEqual([customer, null, null]);
    });

    it("[B26.10] refuses another organisation's customer without saying whose it is", async () => {
      const theirs = await payingOrg('Customer theirs');
      const customer = stripeId('cus_', 14);
      await write(theirs.org, theirs.name, { stripeCustomer: customer });
      const { org, name } = await payingOrg('Customer wanted');
      expect(await refusedWhole(() => write(org, name, { stripeCustomer: customer }))).toBe(
        `${customer} is linked to another organisation. Nothing was written. ${NOT_THEIRS}`,
      );
      expect(await customerLinked(org.orgId)).toBeNull();
    });

    it('[B26.10] needs a licence contact who has confirmed the address: counts what is recorded and sent, and names no address', async () => {
      const name = `Offer contact ${randomUUID().slice(0, 8)}`;
      const org = await createOrg(name, { tryOut: true });
      // The customer is asked for first: staff make it in Stripe before anything else.
      expect(await refusedWhole(() => write(org, name, { stripeCustomer: null }))).toMatch(
        /^the organisation has no Stripe customer yet/,
      );
      expect(await refusedWhole(() => write(org, name))).toBe(
        'the organisation has no licence contact, and an offer is written only when one has confirmed the address; nothing was written. Record one with licence-contact, and run this again when the customer has opened the link in the e-mail and pressed "Confirm this address"',
      );
      await addContact(org.orgId, 'one@example.com');
      expect(await refusedWhole(() => write(org, name))).toMatch(
        /^the organisation has 1 licence contact and none has confirmed the address \(0 confirmation links sent; a contact gets 3 at most\); nothing was written\./,
      );
      await addContact(org.orgId, 'two@example.com');
      for (const sent of [
        'one@example.com',
        'one@example.com',
        'one@example.com',
        'two@example.com',
      ]) {
        await linkSent(org.orgId, sent);
      }
      expect(await refusedWhole(() => write(org, name))).toBe(
        'the organisation has 2 licence contacts and none has confirmed the address (4 confirmation links sent; a contact gets 3 at most); nothing was written. Ask the customer to open the newest link and press "Confirm this address", then run this again. A contact whose links have all run out gets no more: record another address with licence-contact',
      );
      // One of the two is enough.
      await confirm(org.orgId, 'two@example.com');
      expect((await write(org, name)).written).toBe(true);
      // Asked again for each offer, and before how it goes beside the one that is open.
      await administrator('DELETE FROM public.licence_contact WHERE org_id = $1', [org.orgId]);
      expect(await refusedWhole(() => write(org, name, LATER))).toMatch(
        /^the organisation has no licence contact/,
      );
    });

    it('[B26.10] beside an open offer or a licence that has not ended it needs one of the three options, and names what is there', async () => {
      const { org, name } = await payingOrg('Offer overlap');
      const GIVE =
        "Say how this offer goes beside that; nothing was written. Give one of: --follows <offer id>, for a new price or new terms (its licence starts where that offer's licences end, and that offer is withdrawn); --adds-screens, for more screens beside the others from the day they are paid (by the year only); or --from <date>, for a first day (its licence starts then, or on the day it is paid when that is later)";
      // A trial apart, ended or running: neither asks for an option.
      const trial = await licenceGrant(pool, directory(), trialOf(org, name, 'REQ-F1'));
      const first = await write(org, name);
      const offerBeside = `open offer ${first.offerId} (professional, 12 screens, yearly, A$5280.00)`;
      expect(await refusedWhole(() => write(org, name, LATER))).toBe(
        `the organisation already has ${offerBeside}. ${GIVE}`,
      );
      await licenceEnd(pool, directory(), endOf(org, name, trial.licenceNumber, 'now'));

      // A licence that counts, and one that has not started.
      const current = await licenceGrant(pool, directory(), licenceArgs(org, name));
      const upcoming = await licenceGrant(pool, directory(), {
        ...licenceArgs(org, name),
        from: sydneyDay(400),
        until: sydneyDay(500),
        requestRef: 'REQ-L2',
      });
      expect(await refusedWhole(() => write(org, name, LATER))).toBe(
        `the organisation already has licence ${current.licenceNumber} (professional, 3 screens, last day ${sydneyDay(365)} in Sydney); licence ${upcoming.licenceNumber} (professional, 3 screens, last day ${sydneyDay(500)} in Sydney); ${offerBeside}. ${GIVE}`,
      );

      // Withdrawn, void and ended ones are nothing to go beside.
      await licenceOfferWithdraw(pool, directory(), withdrawalOf(org, name, first.offerId));
      await licenceEnd(pool, directory(), endOf(org, name, upcoming.licenceNumber, 'void'));
      expect(await refusedWhole(() => write(org, name, LATER))).toContain(
        `the organisation already has licence ${current.licenceNumber} (professional, 3 screens, last day ${sydneyDay(365)} in Sydney). Say`,
      );
      await licenceEnd(pool, directory(), endOf(org, name, current.licenceNumber, 'now'));
      expect((await write(org, name, LATER)).written).toBe(true);
    });

    it('--follows starts where the running licence of the other offer ends, and withdraws that offer with a row of its own', async () => {
      const { org, name } = await payingOrg('Offer follows');
      const old = await write(org, name);
      const { endsAt } = bought(await payOffer(org.orgId, old.offerId));
      const { offerId, lines } = await write(org, name, { ...LATER, ...follows(old.offerId) });
      expect(lines.slice(1, 4)).toEqual([
        `Offer ${old.offerId} is withdrawn.`,
        'A payment of it switches nothing on from now, and has to be refunded: void any open invoice of it in Stripe, but not one whose number a licence has (first read the rule about voiding in section 7.8). Licences already paid stay as they are.',
        'For the invoice in Stripe:',
      ]);
      expect(lines).toContain(
        `  Offer ${old.offerId}  professional, 12 screens, yearly, A$5280.00  card only  withdrawn ${TODAY} (Sydney)`,
      );
      expect(lines).toContain(
        `  Offer ${offerId}  professional, 12 screens, yearly, A$5280.00  card only  follows offer ${old.offerId}  open`,
      );
      expect(await audits(org.orgId, 'org.licence_offer_withdraw')).toEqual([
        systemRow('organization', org.orgId, {
          offerId: old.offerId,
          requestRef: 'Q-2',
          executedBy: STAFF,
        }),
      ]);
      const [, row] = (await audits(org.orgId, 'org.licence_offer')) as { detail: unknown }[];
      expect(row?.detail).toMatchObject({ offerId, followsOfferId: old.offerId, notBefore: null });
      expect(await payOffer(org.orgId, old.offerId)).toEqual({
        outcome: 'refused',
        refusal: 'offer_withdrawn',
      });
      const paid = await payOffer(org.orgId, offerId);
      expect(bought(paid).startsAt).toBe(endsAt);
      expect(lines).toContain(paidNowLine(paid));
    });

    it('[B26.10] --follows refuses an offer that is not of this organisation, or has no licence to start after, and says how to write the new one', async () => {
      const { org, name } = await payingOrg('Follows nothing');
      const theirs = await payingOrg('Follows theirs');
      const foreign = await write(theirs.org, theirs.name);
      bought(await payOffer(theirs.org.orgId, foreign.offerId));
      const first = await write(org, name);
      const follow = (offerId: string) =>
        refusedWhole(() => write(org, name, { ...LATER, ...follows(offerId), requestRef: 'Q-9' }));
      const never = randomUUID();
      expect(await follow(never)).toBe(
        `the organisation has no offer ${never}; nothing was written (licence-list --org lists its offers)`,
      );
      expect((await follow(foreign.offerId)).replace(foreign.offerId, never)).toBe(
        await follow(never),
      );

      const nothing = (offerId: string, advice: string) =>
        `offer ${offerId} has no licence, or only void ones, so there is no end for this offer to start at; nothing was written. ${advice}`;
      expect(await follow(first.offerId)).toBe(
        nothing(
          first.offerId,
          'Withdraw it with licence-offer-withdraw, then write this offer as that one was written: with --adds-screens if that one had it, otherwise with no --follows and no --from',
        ),
      );
      // Its one licence void: no end either. A withdrawn offer needs no second withdrawal.
      const paid = bought(await payOffer(org.orgId, first.offerId));
      await administrator(
        'UPDATE public.licence_grant SET ends_at = starts_at WHERE licence_number = $1',
        [paid.licenceNumber],
      );
      expect(await follow(first.offerId)).toMatch(/has no licence, or only void ones/);
      await licenceOfferWithdraw(pool, directory(), withdrawalOf(org, name, first.offerId));
      expect(await follow(first.offerId)).toBe(
        nothing(
          first.offerId,
          'Write this offer as that one was written: with --adds-screens if that one had it, otherwise with no --follows and no --from',
        ),
      );
      // One with a first day, which may have passed since: a new offer cannot name a past day.
      const day = sydneyDay(5);
      const dated = await write(org, name, { ...LATER, ...from(day) });
      expect(await follow(dated.offerId)).toContain(`as that one was written: with --from ${day}`);
      await administrator('UPDATE public.licence_offer SET not_before = $2 WHERE id = $1', [
        dated.offerId,
        new Date(startOfSydneyDay(sydneyDay(-3))),
      ]);
      expect(await follow(dated.offerId)).toContain(
        `as that one was written: with --from ${TODAY}`,
      );
    });

    it('--follows an offer nobody paid names no day that a licence runs past, but that licence and the day after it', async () => {
      const { org, name } = await payingOrg('Follows bridged');
      const plain = await write(org, name);
      const dated = await write(org, name, {
        ...LATER,
        ...from(sydneyDay(100)),
        requestRef: 'Q-D',
      });
      const hint = async (offerId: string) => {
        const said = await refusedWhole(() =>
          write(org, name, { ...LATER, ...follows(offerId), requestRef: 'Q-9' }),
        );
        return said.split('as that one was written: ')[1];
      };
      // Neither a trial nor a void licence stands in for a payment.
      await licenceGrant(pool, directory(), trialOf(org, name, 'REQ-F6'));
      const gone = await licenceGrant(pool, directory(), {
        ...licenceArgs(org, name),
        from: sydneyDay(20),
        until: sydneyDay(500),
        requestRef: 'REQ-B0',
      });
      await licenceEnd(pool, directory(), endOf(org, name, gone.licenceNumber ?? '', 'void'));
      expect(await hint(plain.offerId)).toBe(
        'with --adds-screens if that one had it, otherwise with no --follows and no --from',
      );
      const grant = async (until: string, requestRef: string) =>
        (
          await licenceGrant(pool, directory(), {
            ...licenceArgs(org, name),
            from: TODAY,
            until,
            requestRef,
          })
        ).licenceNumber;
      const short = await grant(sydneyDay(99), 'REQ-B1');
      const runs = (licence: string | null, last: string, next: string) =>
        `licence ${licence ?? ''} runs until ${last} (Sydney). If it stands in for a payment, give --from ${next}, so the customer does not pay for the same days twice`;
      expect(await hint(plain.offerId)).toBe(
        `with --adds-screens if that one had it, otherwise with no --follows and no --from. But ${runs(short, sydneyDay(99), sydneyDay(100))}`,
      );
      // It ends where the other's first day begins: nothing is paid twice.
      expect(await hint(dated.offerId)).toBe(`with --from ${sydneyDay(100)}`);
      const long = await grant(sydneyDay(110), 'REQ-B2');
      expect(await hint(dated.offerId)).toBe(
        `with --from. But ${runs(long, sydneyDay(110), sydneyDay(111))}; if it does not, give the first day agreed with the customer`,
      );
      // Of two licences the one that runs longest is named, also for an offer that followed another.
      expect(await hint(plain.offerId)).toContain(runs(long, sydneyDay(110), sydneyDay(111)));
      await licenceEnd(pool, directory(), endOf(org, name, long, 'now'));
      expect(await hint(dated.offerId)).toBe(`with --from ${sydneyDay(100)}`);
    });

    it('--follows an unpaid offer that itself follows one names that one, and the licence that runs past its end', async () => {
      const { org, name } = await payingOrg('Follows follower');
      const first = await write(org, name);
      const { endsAt } = bought(await payOffer(org.orgId, first.offerId));
      const next = await write(org, name, { ...LATER, ...follows(first.offerId) });
      const hint = async () =>
        (
          await refusedWhole(() =>
            write(org, name, { ...LATER, ...follows(next.offerId), requestRef: 'Q-9' }),
          )
        ).split('as that one was written: ')[1];
      const until = (days: number) => sydneyDateOf(Date.parse(endsAt) + days * 86_400_000);
      await licenceGrant(pool, directory(), {
        ...licenceArgs(org, name),
        until: until(-1),
        requestRef: 'REQ-B3',
      });
      expect(await hint()).toBe(`with --follows ${first.offerId}`);
      const { licenceNumber } = await licenceGrant(pool, directory(), {
        ...licenceArgs(org, name),
        until: until(20),
        requestRef: 'REQ-B4',
      });
      expect(await hint()).toBe(
        `with --follows ${first.offerId}. But licence ${licenceNumber ?? ''} runs until ${until(20)} (Sydney). If it stands in for a payment, give --from ${until(21)}, so the customer does not pay for the same days twice`,
      );
    });

    describe('a first day far ahead', () => {
      const inSixMonths = (): string => {
        const [year = 0, month = 0, day = 0] = sydneyDay(0).split('-').map(Number);
        const lastOfMonth = new Date(Date.UTC(year, month + 6, 0)).getUTCDate();
        return new Date(Date.UTC(year, month + 5, Math.min(day, lastOfMonth)))
          .toISOString()
          .slice(0, 10);
      };
      const dayAfter = (day: string, days = 1) =>
        new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
      const tooFar = (day: string, latest: string, why: string) =>
        `--from ${day} is too far ahead; nothing was written. The last day it may be now is ${latest}, ${why}: a payment would be taken now and switch nothing on before the first day. Check the year. If the day is right, write the offer when it is nearer`;

      it('[B26.10] more than six months ahead is refused, so a wrong year takes no money', async () => {
        const { org, name } = await payingOrg('Far day');
        const latest = inSixMonths();
        for (const day of [dayAfter(latest), sydneyDay(366), '2207-01-15']) {
          expect(await refusedWhole(() => write(org, name, from(day)))).toBe(
            tooFar(day, latest, '6 months from today'),
          );
        }
        expect((await write(org, name, from(latest))).written).toBe(true);
      });

      it('[B26.10] but for the day after the last licence, by hand or paid, never a void one; and a repeat is answered whatever became of it', async () => {
        const { org, name } = await payingOrg('Far day after');
        const granted = await licenceGrant(pool, directory(), licenceArgs(org, name));
        const gone = await licenceGrant(pool, directory(), {
          ...licenceArgs(org, name),
          from: sydneyDay(500),
          until: sydneyDay(600),
          requestRef: 'REQ-V1',
        });
        await licenceEnd(pool, directory(), endOf(org, name, gone.licenceNumber ?? '', 'void'));
        const day = sydneyDay(366);
        const why = 'the day after the last licence of the organisation ends';
        expect(await refusedWhole(() => write(org, name, from(dayAfter(day))))).toBe(
          tooFar(dayAfter(day), day, why),
        );
        const { offerId } = await write(org, name, from(day));
        const { endsAt } = bought(await payOffer(org.orgId, offerId));
        const paidUntil = sydneyDateOf(Date.parse(endsAt));
        expect(
          await refusedWhole(() => write(org, name, { ...LATER, ...from(dayAfter(paidUntil)) })),
        ).toBe(tooFar(dayAfter(paidUntil), paidUntil, why));
        const next = { ...LATER, ...from(paidUntil) };
        expect((await write(org, name, next)).written).toBe(true);

        await administrator(
          'UPDATE public.licence_grant SET ends_at = starts_at WHERE org_id = $1 AND licence_number <> $2',
          [org.orgId, granted.licenceNumber],
        );
        expect((await write(org, name, next)).written).toBe(false);
        expect(await refusedWhole(() => write(org, name, { ...next, requestRef: 'Q-3' }))).toBe(
          tooFar(paidUntil, day, why),
        );
      });
    });

    describe('an offer by the month beside a licence granted by hand', () => {
      const MONTHLY = { interval: 'month', amountCents: 52_800 } as const;
      const SAME =
        'the customer gets an e-mail before the end of every month that screens will be parked, if they are in use, also when it has paid on time. It gets no e-mail that a licence ends, and staff get no reminder to send the next invoice: keep those dates yourself.';
      const days = (at: string | number, plus: number) =>
        new Date(
          Date.parse(`${typeof at === 'string' ? at : sydneyDateOf(at)}T00:00:00Z`) +
            plus * 86_400_000,
        )
          .toISOString()
          .slice(0, 10);
      /** The day after the first month of an offer that starts on `day`. */
      const monthAfter = (day: string) => sydneyDateOf(monthsAfter(startOfSydneyDay(day), 1));
      const grant = async (
        { org, name }: { readonly org: TestOrg; readonly name: string },
        requestRef: string,
        until: string,
        start: string | null = null,
      ) => {
        const { licenceNumber, lines } = await licenceGrant(pool, directory(), {
          ...licenceArgs(org, name),
          from: start,
          until,
          requestRef,
        });
        return { number: licenceNumber ?? '', lines };
      };
      const inTheWay = (number: string, until: string, monthEnds: string, advice: string): string =>
        `licence ${number} (professional, 3 screens, last day ${until} in Sydney) was granted by hand and runs past the end of this offer's first month, ${monthEnds}; nothing was written. The customer would get no warning before a month ends, only an e-mail every month that screens will be parked. ${advice}`;
      const orElse = (until: string) =>
        `Or sell the screens by the year, or grant them by hand until ${until}, not month by month. To start sooner, first move the last day of the licence with licence-end --until, never --now, and then give --from the day after; not if the customer has paid for that licence`;

      it('[B26.10] is refused when that licence runs past its first month, to the day; the day after it is taken', async () => {
        const at = await payingOrg('Month by hand');
        const day = sydneyDay(5);
        const next = monthAfter(day);
        const short = await grant(at, 'REQ-H1', days(next, -1));
        const month = { ...MONTHLY, ...from(day) };
        const taken = await write(at.org, at.name, month);
        expect(taken.lines.join('\n')).not.toContain(
          'gets an e-mail before the end of every month',
        );
        await licenceOfferWithdraw(pool, directory(), withdrawalOf(at.org, at.name, taken.offerId));

        const { number } = await grant(at, 'REQ-H2', next, days(next, -1));
        const again = { ...LATER, ...month };
        const ends = days(next, 1);
        expect(await refusedWhole(() => write(at.org, at.name, again))).toBe(
          inTheWay(
            number,
            next,
            days(next, -1),
            `Give --from ${ends}, the day after licence ${number} ends. ${orElse(next)}`,
          ),
        );
        // By the year it is what --adds-screens is for, and the day after it is what the text says.
        const year = await write(at.org, at.name, { ...LATER, ...from(day), requestRef: 'Q-Y' });
        await licenceOfferWithdraw(pool, directory(), withdrawalOf(at.org, at.name, year.offerId));
        const after = await write(at.org, at.name, { ...again, ...from(ends) });
        expect(after.written).toBe(true);
        expect(after.lines.join('\n')).not.toContain('every month');
        expect(short.number).not.toBe(number);
      });

      it('one that starts only after the first month is said and not refused, also by a repeat; a trial and a void licence are neither', async () => {
        const at = await payingOrg('Month later by hand');
        await licenceGrant(pool, directory(), trialOf(at.org, at.name, 'REQ-F9'));
        // Paid today it starts now, and its month is counted from the next midnight.
        const next = monthAfter(sydneyDay(1));
        const gone = await grant(at, 'REQ-H0', days(next, 90), days(next, 10));
        await licenceEnd(pool, directory(), endOf(at.org, at.name, gone.number, 'void'));
        const month = { ...MONTHLY, ...from(TODAY) };
        const quiet = await write(at.org, at.name, month);
        expect(quiet.lines.join('\n')).not.toContain('every month');
        await licenceOfferWithdraw(pool, directory(), withdrawalOf(at.org, at.name, quiet.offerId));

        const one = await grant(at, 'REQ-H1', days(next, 60), next);
        const two = await grant(at, 'REQ-H2', days(next, 90), days(next, 70));
        const line = `While licence ${one.number} or ${two.number} runs beside this offer, ${SAME}`;
        const args = { ...LATER, ...month };
        expect((await write(at.org, at.name, args)).lines).toContain(line);
        expect((await write(at.org, at.name, args)).lines).toContain(line);
        // One day earlier it runs when the first month ends; the last one of all gives the day.
        const three = await grant(at, 'REQ-H3', days(next, 5), days(next, -1));
        expect(
          await refusedWhole(() => write(at.org, at.name, { ...args, requestRef: 'Q-3' })),
        ).toContain('open offer');
        const [open] = (await offersOf(at.org.orgId)).filter((row) => row.withdrawn_at === null);
        await licenceOfferWithdraw(
          pool,
          directory(),
          withdrawalOf(at.org, at.name, open?.id ?? ''),
        );
        expect(
          await refusedWhole(() => write(at.org, at.name, { ...args, requestRef: 'Q-3' })),
        ).toBe(
          inTheWay(
            three.number,
            days(next, 5),
            days(next, -1),
            `Give --from ${days(next, 91)}, the day after licence ${two.number} ends. ${orElse(days(next, 90))}`,
          ),
        );
      });

      it('is refused with --follows a yearly offer too, and the advice done to the letter ends in an offer', async () => {
        const at = await payingOrg('Month after year by hand');
        const main = await write(at.org, at.name);
        const { endsAt } = bought(await payOffer(at.org.orgId, main.offerId));
        const starts = sydneyDateOf(Date.parse(endsAt));
        const until = days(starts, 100);
        const { number } = await grant(at, 'REQ-H1', until);
        const month = { ...LATER, ...MONTHLY };
        const refused = (advice: string) =>
          inTheWay(number, until, days(monthAfter(starts), -1), advice);
        const day = days(until, 1);
        expect(
          await refusedWhole(() => write(at.org, at.name, { ...month, ...follows(main.offerId) })),
        ).toBe(
          refused(
            `Withdraw offer ${main.offerId} first with licence-offer-withdraw: licences already paid stay as they are. Then give --from ${day}, the day after licence ${number} ends. ${orElse(until)}`,
          ),
        );
        await licenceOfferWithdraw(pool, directory(), withdrawalOf(at.org, at.name, main.offerId));
        expect(
          await refusedWhole(() => write(at.org, at.name, { ...month, ...follows(main.offerId) })),
        ).toBe(
          refused(`Give --from ${day}, the day after licence ${number} ends. ${orElse(until)}`),
        );
        expect((await write(at.org, at.name, { ...month, ...from(day) })).written).toBe(true);
      });

      it('[B26.10] goes on, with the same line, when it follows one by the month that has paid days left, and not when it has none', async () => {
        const at = await payingOrg('Month after month by hand');
        const main = await write(at.org, at.name, MONTHLY);
        const paid = bought(await payOffer(at.org.orgId, main.offerId));
        const { number } = await grant(at, 'REQ-H1', sydneyDay(300));
        const next = { ...LATER, ...MONTHLY, ...follows(main.offerId), screens: 5 };
        const written = await write(at.org, at.name, next);
        expect(written.lines).toContain(`While licence ${number} runs beside this offer, ${SAME}`);
        await licenceOfferWithdraw(
          pool,
          directory(),
          withdrawalOf(at.org, at.name, written.offerId),
        );
        await administrator(
          `UPDATE public.licence_grant SET starts_at = starts_at - interval '60 days',
             ends_at = ends_at - interval '60 days' WHERE licence_number = $1`,
          [paid.licenceNumber],
        );
        expect(
          await refusedWhole(() => write(at.org, at.name, { ...next, requestRef: 'Q-3' })),
        ).toContain(`licence ${number} (professional, 3 screens, last day ${sydneyDay(300)}`);
      });

      it('licence-grant and licence-end say it beside an open offer by the month, when the licence runs past its next month', async () => {
        const at = await payingOrg('Grant beside month');
        const { offerId } = await write(at.org, at.name, MONTHLY);
        // Paid today it starts now, and its month is counted from the next midnight.
        const next = monthAfter(sydneyDay(1));
        const said = (lines: readonly string[]) =>
          lines.filter((line) => line.startsWith(`Open offer ${offerId}: `));
        const short = await grant(at, 'REQ-H1', days(next, -1));
        expect(said(short.lines)).toHaveLength(1);
        expect(said(short.lines)[0]).not.toContain('every month');
        const tail = ` While this licence runs beside that offer, ${SAME}`;
        const longer = await licenceEnd(pool, directory(), {
          ...endOf(at.org, at.name, short.number, 'now'),
          end: { how: 'until', until: next },
        });
        expect(said(longer.lines)[0]?.endsWith(tail)).toBe(true);
        const long = await grant(at, 'REQ-H2', sydneyDay(300), days(next, 40));
        expect(said(long.lines)[0]?.endsWith(tail)).toBe(true);

        const yearly = await payingOrg('Grant beside year');
        await write(yearly.org, yearly.name);
        const beside = await grant(yearly, 'REQ-H1', sydneyDay(700));
        expect(beside.lines.join('\n')).toContain('its next licence does not wait');
        expect(beside.lines.join('\n')).not.toContain('every month');
        // And an offer by the year is written beside it, however long it runs.
        const year = await write(yearly.org, yearly.name, { ...LATER, ...from(TODAY) });
        expect(year.lines.join('\n')).not.toContain('every month');
      });

      it('the hint for an offer nobody paid never leads into the refusal: by the month it names the one day that is taken', async () => {
        const at = await payingOrg('Month hint');
        const unpaid = await write(at.org, at.name, { ...MONTHLY, ...from(sydneyDay(10)) });
        const try_ = async (terms: Partial<LicenceOfferArgs>) =>
          (
            await refusedWhole(() =>
              write(at.org, at.name, {
                ...LATER,
                ...follows(unpaid.offerId),
                requestRef: 'Q-9',
                ...terms,
              }),
            )
          ).split('as that one was written: ')[1];
        // A bridge inside the first month may stand in for the payment, or not: staff know.
        await grant(at, 'REQ-H1', sydneyDay(20));
        expect(await try_(MONTHLY)).toContain('if it does not, give the first day agreed');
        const { number } = await grant(at, 'REQ-H2', sydneyDay(200));
        const day = sydneyDay(201);
        expect(await try_(MONTHLY)).toBe(
          `with --from ${day}, the day after licence ${number} ends: an offer by the month does not start beside it`,
        );
        // The new offer's interval decides, not the old one's.
        expect(await try_({})).toContain('if it does not, give the first day agreed');
        await licenceOfferWithdraw(
          pool,
          directory(),
          withdrawalOf(at.org, at.name, unpaid.offerId),
        );
        const year = await write(at.org, at.name, { ...LATER, ...from(sydneyDay(10)) });
        expect(await try_({ ...MONTHLY, ...follows(year.offerId) })).toContain(
          `with --from ${day}, the day after licence ${number} ends:`,
        );
        await licenceOfferWithdraw(pool, directory(), withdrawalOf(at.org, at.name, year.offerId));
        const last = { ...LATER, ...MONTHLY, ...from(day), requestRef: 'Q-10' };
        expect((await write(at.org, at.name, last)).written).toBe(true);
      });

      it('the hint keeps --follows for an unpaid offer that follows one by the month with paid days left', async () => {
        const at = await payingOrg('Month hint follows');
        const main = await write(at.org, at.name, MONTHLY);
        bought(await payOffer(at.org.orgId, main.offerId));
        await grant(at, 'REQ-H1', sydneyDay(300));
        const unpaid = await write(at.org, at.name, {
          ...LATER,
          ...MONTHLY,
          ...follows(main.offerId),
        });
        const third = { ...LATER, ...MONTHLY, ...follows(unpaid.offerId), requestRef: 'Q-3' };
        expect(await refusedWhole(() => write(at.org, at.name, third))).toContain(
          `as that one was written: with --follows ${main.offerId}. But licence `,
        );
      });

      it('a licence that stands in for a payment never ends an offer that could not be written again: its next invoice waits', async () => {
        const at = await payingOrg('Month stand-in');
        const main = await write(at.org, at.name, MONTHLY);
        const { endsAt } = bought(await payOffer(at.org.orgId, main.offerId));
        const starts = sydneyDateOf(Date.parse(endsAt));
        const until = days(starts, 29);
        const standIn = (lines: readonly string[]) =>
          lines.find((line) => line.startsWith(`Open offer ${main.offerId}: `));
        const first = await grant(at, 'REQ-H1', until, starts);
        expect(standIn(first.lines)).toContain(
          `withdraw the offer and write it again with --from ${days(until, 1)}.`,
        );
        // It runs past the month that starts now, and not past the one that starts after the stand-in.
        await grant(at, 'REQ-H4', days(until, 10));
        const between = await grant(at, 'REQ-H5', until, starts);
        expect(standIn(between.lines)).toContain('withdraw the offer and write it again');
        const long = await grant(at, 'REQ-H2', sydneyDay(300));
        const second = await grant(at, 'REQ-H3', until, starts);
        expect(standIn(second.lines)).toContain(
          `If this licence stands in for a payment of that offer, send its next invoice on ${days(until, 1)} and not before, because its licence starts on the day it is paid. Do not withdraw the offer: by the month it cannot be written again beside licence ${long.number}. If it only bridges`,
        );
      });

      it('the hint names the day after a paid licence too, which an offer by the month does not start beside', async () => {
        const at = await payingOrg('Month hint paid');
        const main = await write(at.org, at.name);
        const paid = bought(await payOffer(at.org.orgId, main.offerId));
        await licenceOfferWithdraw(pool, directory(), withdrawalOf(at.org, at.name, main.offerId));
        const day = sydneyDateOf(Date.parse(paid.endsAt));
        const unpaid = await write(at.org, at.name, { ...LATER, ...MONTHLY, ...from(day) });
        const longer = days(day, 10);
        await licenceEnd(pool, directory(), {
          ...endOf(at.org, at.name, paid.licenceNumber, 'now'),
          end: { how: 'until', until: longer },
        });
        const hint = (terms: Partial<LicenceOfferArgs>) =>
          refusedWhole(() =>
            write(at.org, at.name, {
              ...LATER,
              ...follows(unpaid.offerId),
              requestRef: 'Q-9',
              ...terms,
            }),
          );
        expect(await hint({})).toContain('If it stands in for a payment, give --from');
        expect(await hint(MONTHLY)).toContain(
          `as that one was written: with --from ${days(longer, 1)}, the day after licence ${paid.licenceNumber} ends: an offer by the month does not start beside it`,
        );
      });
    });

    describe('an offer by the month never runs beside another offer', () => {
      const MONTHLY = { interval: 'month', amountCents: 52_800 } as const;
      const WHY =
        'nothing was written. The two never run side by side: the customer would get no warning before a month ends, only an e-mail every month that screens will be parked.';
      const monthly = (id: string) => `offer ${id} (professional, 12 screens, monthly, A$528.00)`;
      const yearly = (id: string) => `offer ${id} (professional, 12 screens, yearly, A$5280.00)`;

      it('[B26.10] extra screens by the year beside a paid month: refused with --adds-screens and with --from, and one offer that follows is taken', async () => {
        const { org, name } = await payingOrg('Month then year');
        const main = await write(org, name, MONTHLY);
        const { endsAt } = bought(await payOffer(org.orgId, main.offerId));
        const refused = `open ${monthly(main.offerId)} is paid by the month, and this offer by the year; ${WHY} Write one offer for all the screens, with --follows ${main.offerId}: it starts when the time paid for ends. Screens needed before that day go on by hand, with licence-grant`;
        for (const start of [ADDS, from(TODAY), from(sydneyDay(100))]) {
          expect(await refusedWhole(() => write(org, name, { ...LATER, ...start }))).toBe(refused);
        }
        const next = await write(org, name, { ...LATER, ...follows(main.offerId) });
        expect(bought(await payOffer(org.orgId, next.offerId)).startsAt).toBe(endsAt);
      });

      it('[B26.10] a month beside a paid year is refused the other way about', async () => {
        const { org, name } = await payingOrg('Year then month');
        const main = await write(org, name);
        bought(await payOffer(org.orgId, main.offerId));
        expect(
          await refusedWhole(() => write(org, name, { ...LATER, ...MONTHLY, ...from(TODAY) })),
        ).toBe(
          `open ${yearly(main.offerId)} is paid by the year, and this offer by the month; ${WHY} Write one offer for all the screens, with --follows ${main.offerId}: it starts when the time paid for ends. Screens needed before that day go on by hand, with licence-grant`,
        );
      });

      it('a second month beside a paid month is refused with --from too, as --adds-screens refuses it', async () => {
        const { org, name } = await payingOrg('Month then month');
        const main = await write(org, name, MONTHLY);
        const { endsAt } = bought(await payOffer(org.orgId, main.offerId));
        const month = { ...LATER, ...MONTHLY, screens: 5 };
        expect(await refusedWhole(() => write(org, name, { ...month, ...from(TODAY) }))).toBe(
          `open ${monthly(main.offerId)} is paid by the month, and so is this offer; ${WHY} Write one offer for all the screens, with --follows ${main.offerId}: it starts when the time paid for ends. Screens needed before that day go on by hand, with licence-grant`,
        );
        // Two years beside each other are what --adds-screens is for, and a new price a month later.
        const next = await write(org, name, { ...month, ...follows(main.offerId) });
        expect(bought(await payOffer(org.orgId, next.offerId)).startsAt).toBe(endsAt);
      });

      it('with two paid offers in the way the advice, done to the letter, ends in an offer, whichever staff tried first', async () => {
        const { org, name } = await payingOrg('Two years then month');
        const first = await write(org, name);
        bought(await payOffer(org.orgId, first.offerId));
        const second = await write(org, name, { ...LATER, ...from(sydneyDay(40)) });
        const { endsAt } = bought(await payOffer(org.orgId, second.offerId));
        const month = { ...LATER, ...MONTHLY, requestRef: 'Q-M' };
        const advice = `${WHY} Withdraw ${first.offerId} first with licence-offer-withdraw: licences already paid stay as they are. Write one offer for all the screens, with --follows ${second.offerId}: it starts when the time paid for ends.`;
        for (const start of [
          from(TODAY),
          from(sydneyDay(400)),
          follows(first.offerId),
          follows(second.offerId),
        ]) {
          expect(await refusedWhole(() => write(org, name, { ...month, ...start }))).toContain(
            advice,
          );
        }
        await licenceOfferWithdraw(pool, directory(), withdrawalOf(org, name, first.offerId));
        const next = await write(org, name, { ...month, ...follows(second.offerId) });
        expect(bought(await payOffer(org.orgId, next.offerId)).startsAt).toBe(endsAt);
      });

      it('the one that ends last may be withdrawn already, or follow another: it is named all the same', async () => {
        const { org, name } = await payingOrg('Month chain');
        const first = await write(org, name, MONTHLY);
        bought(await payOffer(org.orgId, first.offerId));
        const second = await write(org, name, { ...LATER, ...MONTHLY, ...follows(first.offerId) });
        bought(await payOffer(org.orgId, second.offerId));
        const year = { ...LATER, requestRef: 'Q-Y' };
        expect(await refusedWhole(() => write(org, name, { ...year, ...from(TODAY) }))).toContain(
          `${WHY} Write one offer for all the screens, with --follows ${second.offerId}:`,
        );

        const other = await payingOrg('Month withdrawn last');
        const short = await write(other.org, other.name);
        bought(await payOffer(other.org.orgId, short.offerId));
        const long = await write(other.org, other.name, { ...LATER, ...from(sydneyDay(40)) });
        bought(await payOffer(other.org.orgId, long.offerId));
        await licenceOfferWithdraw(
          pool,
          directory(),
          withdrawalOf(other.org, other.name, long.offerId),
        );
        const month = { ...LATER, ...MONTHLY, requestRef: 'Q-M' };
        expect(
          await refusedWhole(() =>
            write(other.org, other.name, { ...month, ...follows(short.offerId) }),
          ),
        ).toContain(
          `${WHY} Withdraw ${short.offerId} first with licence-offer-withdraw: licences already paid stay as they are. Write one offer for all the screens, with --follows ${long.offerId}:`,
        );
      });

      it('an open offer that nobody paid counts too, and is withdrawn first; a withdrawn one counts until what it was paid for ends', async () => {
        const { org, name } = await payingOrg('Month withdrawn');
        const main = await write(org, name, MONTHLY);
        const year = { ...LATER, ...from(TODAY) };
        expect(await refusedWhole(() => write(org, name, year))).toBe(
          `open ${monthly(main.offerId)} is paid by the month, and this offer by the year; ${WHY} If this offer takes the place of ${main.offerId}, withdraw that first with licence-offer-withdraw. Otherwise write one offer for all the screens`,
        );
        const { endsAt } = bought(await payOffer(org.orgId, main.offerId));
        await licenceOfferWithdraw(pool, directory(), withdrawalOf(org, name, main.offerId));
        const after = sydneyDateOf(Date.parse(endsAt));
        const dayBefore = sydneyDateOf(Date.parse(endsAt) - 1);
        for (const start of [ADDS, from(TODAY), from(dayBefore)]) {
          expect(await refusedWhole(() => write(org, name, { ...LATER, ...start }))).toBe(
            `${monthly(main.offerId)} is paid by the month, and this offer by the year; ${WHY} Give --from ${after}, the day after its last paid day`,
          );
        }
        expect((await write(org, name, { ...LATER, ...from(after) })).written).toBe(true);
      });

      it('an offer withdrawn before anybody paid it, or whose licences are void, keeps nothing from being written', async () => {
        const { org, name } = await payingOrg('Month gone');
        const main = await write(org, name, { ...MONTHLY, ...from(sydneyDay(30)) });
        const paid = bought(await payOffer(org.orgId, main.offerId));
        await licenceOfferWithdraw(pool, directory(), withdrawalOf(org, name, main.offerId));
        await licenceEnd(pool, directory(), endOf(org, name, paid.licenceNumber, 'void'));
        const never = await write(org, name, { ...LATER, ...MONTHLY, requestRef: 'Q-M2' });
        await licenceOfferWithdraw(pool, directory(), withdrawalOf(org, name, never.offerId));
        expect((await write(org, name, { ...LATER, requestRef: 'Q-Y' })).written).toBe(true);
      });
    });

    it('says when the licence of the offer would count beside another, for --from and --follows alike, and nothing when it would not', async () => {
      const { org, name } = await payingOrg('Offer beside');
      const beside = (lines: readonly string[]) =>
        lines.filter((line) => line.startsWith('If this offer is paid now: '));
      const both = (first: string, last: string, screens: number, licence: string | null) => [
        `If this offer is paid now: From ${first} to ${last} (Sydney) the limit is ${String(screens)} screens, because licences ${licence ?? ''} and this offer's both count.`,
      ];
      const byHand = await licenceGrant(pool, directory(), {
        ...licenceArgs(org, name),
        until: sydneyDay(40),
      });
      const apart = await licenceGrant(pool, directory(), {
        ...licenceArgs(org, name),
        from: sydneyDay(50),
        until: sydneyDay(55),
        requestRef: 'REQ-B8',
      });
      const early = await write(org, name, from(sydneyDay(40)));
      expect(beside(early.lines)).toEqual([
        ...both(sydneyDay(40), sydneyDay(40), 15, byHand.licenceNumber),
        ...both(sydneyDay(50), sydneyDay(55), 15, apart.licenceNumber),
      ]);
      await licenceEnd(pool, directory(), endOf(org, name, apart.licenceNumber ?? '', 'void'));
      await licenceOfferWithdraw(pool, directory(), withdrawalOf(org, name, early.offerId));
      // Two others that count together already are not this offer's doing.
      await licenceGrant(pool, directory(), {
        ...licenceArgs(org, name),
        until: sydneyDay(30),
        requestRef: 'REQ-B2',
      });
      const next = await write(org, name, { ...LATER, ...from(sydneyDay(41)) });
      expect(beside(next.lines)).toEqual([]);

      // Followed, while a licence written by hand runs past the end it starts at.
      const paid = bought(await payOffer(org.orgId, next.offerId));
      const from2 = sydneyDateOf(Date.parse(paid.endsAt));
      const until = sydneyDateOf(Date.parse(paid.endsAt) + 40 * 86_400_000);
      const bridge = await licenceGrant(pool, directory(), {
        ...licenceArgs(org, name),
        from: from2,
        until,
        requestRef: 'REQ-B3',
      });
      const third = await write(org, name, {
        ...LATER,
        ...follows(next.offerId),
        requestRef: 'Q-3',
      });
      expect(beside(third.lines)).toEqual(both(from2, until, 15, bridge.licenceNumber));
    });

    it('A paid, B follows A and is never paid: C cannot follow B, and once B is withdrawn C follows A and starts where A ends', async () => {
      const { org, name } = await payingOrg('Offer chain');
      const a = await write(org, name);
      const { endsAt } = bought(await payOffer(org.orgId, a.offerId));
      const b = await write(org, name, { ...LATER, ...follows(a.offerId), requestRef: 'Q-B' });
      const c = (offerId: string) => ({ ...LATER, ...follows(offerId), requestRef: 'Q-C' });
      expect(await refusedWhole(() => write(org, name, c(b.offerId)))).toContain(
        `Withdraw it with licence-offer-withdraw, then write this offer as that one was written: with --follows ${a.offerId}`,
      );
      expect(await refusedWhole(() => write(org, name, c(a.offerId)))).toBe(
        `open offer ${b.offerId} already follows offer ${a.offerId}, and both would start at the same end; nothing was written. To replace it, withdraw it with licence-offer-withdraw and run this again`,
      );
      await licenceOfferWithdraw(pool, directory(), withdrawalOf(org, name, b.offerId));
      const next = await write(org, name, c(a.offerId));
      expect(bought(await payOffer(org.orgId, next.offerId)).startsAt).toBe(endsAt);
      // A was withdrawn when B followed it, and B by hand: C withdrew nothing.
      expect(await audits(org.orgId, 'org.licence_offer_withdraw')).toHaveLength(2);
      expect(next.lines[1]).toBe('For the invoice in Stripe:');
    });

    it('A paid, B follows A and is paid: C cannot follow A, open or withdrawn as B is, but starts where B ends', async () => {
      const { org, name } = await payingOrg('Offer paid chain');
      const a = await write(org, name);
      bought(await payOffer(org.orgId, a.offerId));
      const b = await write(org, name, { ...LATER, ...follows(a.offerId), requestRef: 'Q-B' });
      const { endsAt } = bought(await payOffer(org.orgId, b.offerId));
      const c = (offerId: string) => ({ ...LATER, ...follows(offerId), requestRef: 'Q-C' });
      const refused = `offer ${b.offerId} already follows offer ${a.offerId} and has been paid, and both would start at the same end; nothing was written. Follow that one instead, with --follows ${b.offerId}`;
      expect(await refusedWhole(() => write(org, name, c(a.offerId)))).toBe(refused);
      await licenceOfferWithdraw(pool, directory(), withdrawalOf(org, name, b.offerId));
      expect(await refusedWhole(() => write(org, name, c(a.offerId)))).toBe(refused);
      const next = await write(org, name, c(b.offerId));
      expect(bought(await payOffer(org.orgId, next.offerId)).startsAt).toBe(endsAt);
    });

    it('--adds-screens by the year runs beside the others from the day it is paid', async () => {
      const { org, name } = await payingOrg('Offer adds');
      const first = await write(org, name);
      bought(await payOffer(org.orgId, first.offerId));
      const more = await write(org, name, { ...LATER, ...ADDS, screens: 5 });
      const [, stored] = await offersOf(org.orgId);
      expect(stored).toMatchObject({ not_before: null, follows_offer_id: null });
      const paid = await payOffer(org.orgId, more.offerId);
      expect(sydneyDateOf(Date.parse(bought(paid).startsAt))).toBe(TODAY);
      expect(more.lines).toContain(paidNowLine(paid));
      const listed = await cli(['licence-list', '--org', org.orgId]);
      expect(listed.out).toContainEqual(expect.stringMatching(/^State: active, limit 17 screens/));
    });

    it('--adds-screens while a trial runs is refused with a pointer to --from', async () => {
      const { org, name } = await payingOrg('Adds in trial');
      const trial = await licenceGrant(pool, directory(), trialOf(org, name, 'REQ-F2'));
      expect(await refusedWhole(() => write(org, name, ADDS))).toBe(
        `trial ${trial.licenceNumber} counts until ${sydneyDay(7)} (Sydney), and an offer with no first day waits for its end, so the screens would not come on the day they are paid; nothing was written. Give --from ${TODAY} instead of --adds-screens`,
      );
      await licenceEnd(pool, directory(), endOf(org, name, trial.licenceNumber, 'now'));
      expect((await write(org, name, ADDS)).written).toBe(true);
    });

    it("--from before today is refused in licence-grant's words, and a later day is stored as its first instant", async () => {
      const { org, name } = await payingOrg('Offer from');
      const yesterday = sydneyDay(-1);
      const words = await refusedWhole(() => write(org, name, from(yesterday)));
      expect(words).toBe(
        await refusal(() =>
          licenceGrant(pool, directory(), { ...licenceArgs(org, name), from: yesterday }),
        ),
      );
      expect(words).toMatch(/is before today in Sydney/);

      const day = sydneyDay(30);
      const { offerId, lines } = await write(org, name, from(day));
      const start = new Date(startOfSydneyDay(day));
      expect((await offersOf(org.orgId))[0]?.not_before).toEqual(start);
      const [row] = (await audits(org.orgId, 'org.licence_offer')) as { detail: unknown }[];
      expect(row?.detail).toMatchObject({ notBefore: start.toISOString(), followsOfferId: null });
      expect(lines).toContain(
        `  Offer ${offerId}  professional, 12 screens, yearly, A$5280.00  card only  first day ${day} (Sydney) or later  open`,
      );
      const paid = await payOffer(org.orgId, offerId);
      expect(bought(paid).startsAt).toBe(start.toISOString());
      expect(lines).toContain(paidNowLine(paid));
    });

    describe('while a trial runs', () => {
      const waits = (trial: string | null) =>
        `The licence starts the day after the last day of trial ${trial ?? ''}, whatever that day is when the payment arrives. It is ${sydneyDay(7)} (Sydney) now.`;
      async function trialOrg(label: string) {
        const { org, name } = await payingOrg(label);
        const { licenceNumber } = await licenceGrant(
          pool,
          directory(),
          trialOf(org, name, 'REQ-F3'),
        );
        return { org, name, trial: licenceNumber };
      }

      it('with no option the licence starts the day after its last day, whatever that is when the payment comes', async () => {
        const { org, name, trial } = await trialOrg('Offer in trial');
        const { offerId, lines } = await write(org, name);
        expect(lines).toContain(waits(trial));
        expect(lines[lines.indexOf(waits(trial)) + 1]).toBe(
          'Once the payment has arrived, that first day is fixed: do not end or move the trial after it. Ending it then locks the organisation until the licence starts.',
        );
        expect((await offersOf(org.orgId))[0]?.not_before).toBeNull();
        const paid = await payOffer(org.orgId, offerId);
        expect(Date.parse(bought(paid).startsAt)).toBe(startOfSydneyDay(sydneyDay(8)));
        expect(lines).toContain(paidNowLine(paid));
      });

      it('ended early: the licence starts when it is paid; moved later: where the trial then ends', async () => {
        const early = await trialOrg('Offer, trial ended');
        const one = await write(early.org, early.name);
        await licenceEnd(pool, directory(), endOf(early.org, early.name, early.trial, 'now'));
        const paid = bought(await payOffer(early.org.orgId, one.offerId));
        expect(sydneyDateOf(Date.parse(paid.startsAt))).toBe(TODAY);

        const later = await trialOrg('Offer, trial moved');
        const two = await write(later.org, later.name);
        await licenceEnd(pool, directory(), {
          ...endOf(later.org, later.name, later.trial, 'now'),
          end: { how: 'until', until: sydneyDay(20) },
        });
        const moved = bought(await payOffer(later.org.orgId, two.offerId));
        expect(Date.parse(moved.startsAt)).toBe(startOfSydneyDay(sydneyDay(21)));
      });

      it('--from today runs beside the trial from the payment, and the command says when to end the trial, and when not', async () => {
        const { org, name, trial } = await trialOrg('Offer from today');
        const { offerId, lines } = await write(org, name, from(TODAY));
        expect(lines).toContain(
          `Once this offer is paid, its licence and trial ${trial} add up from the payment until the trial's last day, ${sydneyDay(7)} (Sydney): this offer's 12 screens and the trial's 3. End the trial after the payment has come, with licence-end --now, and never before it: ending it first locks the organisation. licence-list prints the command then.`,
        );
        expect(lines).not.toContain(waits(trial));
        const paid = await payOffer(org.orgId, offerId);
        expect(sydneyDateOf(Date.parse(bought(paid).startsAt))).toBe(TODAY);
        expect(lines).toContain(paidNowLine(paid));
        // As it said: the list then holds the command, and it leaves the licence alone counting.
        const listed = await cli(['licence-list', '--org', org.orgId]);
        const command = listed.out.find((line) => line.startsWith('  licence-end '));
        expect(command).toContain(` --licence ${trial} --now `);
        await licenceEnd(pool, directory(), endOf(org, name, trial, 'now'));
        const after = await cli(['licence-list', '--org', org.orgId]);
        expect(after.out).toContainEqual(expect.stringMatching(/^State: active, limit 12 screens/));
      });

      it('--from a later day of the trial: it ends the day before, so no day is left without a licence', async () => {
        const { org, name, trial } = await trialOrg('Offer from later');
        const { offerId, lines } = await write(org, name, from(sydneyDay(3)));
        expect(lines).toContain(
          `Once this offer is paid, its licence and trial ${trial} add up from ${sydneyDay(3)}, or from the payment when that is later, until the trial's last day, ${sydneyDay(7)} (Sydney): this offer's 12 screens and the trial's 3. End the trial after the payment has come, with licence-end --until ${sydneyDay(2)}, or --now when that day has passed, and never before it: ending it first locks the organisation. licence-list prints the command then.`,
        );
        bought(await payOffer(org.orgId, offerId));
        const listed = await cli(['licence-list', '--org', org.orgId]);
        expect(listed.out).toContainEqual(
          expect.stringContaining(` --licence ${trial} --until ${sydneyDay(2)} `),
        );
      });

      it('--from the day after its last day says nothing of it, and beside another licence ending it first locks nothing', async () => {
        const { org, name, trial } = await trialOrg('Offer after trial');
        const after = await write(org, name, from(sydneyDay(8)));
        expect(after.lines.filter((line) => line.includes(trial ?? ''))).toEqual([
          expect.stringMatching(new RegExp(`^  ${trial ?? ''}  professional  trial  `)),
        ]);
        await licenceGrant(pool, directory(), { ...licenceArgs(org, name), from: TODAY });
        const beside = await write(org, name, { ...LATER, ...from(TODAY) });
        expect(beside.lines).toContainEqual(
          expect.stringContaining(
            "and never before it: ending it first takes the trial's screens away before the licence has come.",
          ),
        );
      });
    });

    it('warns, for the case that the offer is paid now, from which day how many screens would be parked', async () => {
      const { org, name } = await payingOrg('Offer smaller');
      const old = await write(org, name, { screens: 3 });
      const { endsAt } = bought(await payOffer(org.orgId, old.offerId));
      const owner = await signIn(t, org);
      for (const label of ['One', 'Two', 'Three']) {
        await pairPlayer(t, owner, (await createDisplay(owner, org, label)).id);
      }
      const day = sydneyDateOf(Date.parse(endsAt));
      const next = { ...LATER, ...follows(old.offerId) };
      const fewer = await write(org, name, { ...next, screens: 1 });
      const warnings = (lines: readonly string[]) => lines.filter((line) => /WARNING/.test(line));
      expect(warnings(fewer.lines)).toEqual([
        `If this offer is paid now, WARNING: from ${day} (Sydney) the limit will be 1 screen and 3 are connected: the 2 added last will be parked then, unless screens are disconnected or another licence is granted.`,
      ]);
      // Paid, the report itself warns so.
      bought(await payOffer(org.orgId, fewer.offerId));
      const listed = await cli(['licence-list', '--org', org.orgId]);
      expect(warnings(listed.out)).toEqual(
        warnings(fewer.lines).map((line) => line.replace('If this offer is paid now, ', '')),
      );
      // What the report warns of anyway is not said twice, and enough screens warn of nothing.
      const enough = await write(org, name, { ...LATER, ...ADDS, requestRef: 'Q-3' });
      expect(warnings(enough.lines)).toEqual(warnings(listed.out));
    });

    it('licence-offer-withdraw withdraws an offer once, and leaves its licences', async () => {
      const { org, name } = await payingOrg('Withdraw');
      const { offerId } = await write(org, name);
      const paid = bought(await payOffer(org.orgId, offerId));
      const before = await everywhere();
      const args = [
        ...['licence-offer-withdraw', '--org', org.orgId, '--org-name', name, '--offer', offerId],
        ...['--request-ref', 'REQ-W1', '--executed-by', STAFF],
      ];
      const { code, out } = await cli(args);
      expect(code).toBe(0);
      expect(out.slice(0, 3)).toEqual([
        `Offer ${offerId} is withdrawn.`,
        'A payment of it switches nothing on from now, and has to be refunded: void any open invoice of it in Stripe, but not one whose number a licence has (first read the rule about voiding in section 7.8). Licences already paid stay as they are.',
        `Organisation ${JSON.stringify(name)} (${org.orgId}): 1 licence.`,
      ]);
      expect(await everywhere()).toEqual({ ...before, audit: before.audit + 1 });
      const rows = (await audits(org.orgId, 'org.licence_offer_withdraw')) as {
        detail: unknown;
      }[];
      expect(rows).toEqual([
        systemRow('organization', org.orgId, {
          offerId,
          requestRef: 'REQ-W1',
          executedBy: STAFF,
        }),
      ]);
      expect(LicenceOfferWithdrawAuditDetailSchema.safeParse(rows[0]?.detail).success).toBe(true);
      expect(await payOffer(org.orgId, offerId)).toEqual({
        outcome: 'refused',
        refusal: 'offer_withdrawn',
      });
      expect((await licences(org.orgId))[0]?.ends_at.toISOString()).toBe(paid.endsAt);

      const [withdrawn] = await offersOf(org.orgId);
      const settled = await everywhere();
      const repeat = await cli(args);
      expect(repeat.code).toBe(0);
      expect(repeat.out[0]).toBe(`Offer ${offerId} is already withdrawn; nothing changed.`);
      expect(repeat.out[1]).toBe(out[1]);
      expect(repeat.out[2]).toMatch(/^Organisation /);
      expect(await everywhere()).toEqual(settled);
      expect((await offersOf(org.orgId))[0]).toEqual(withdrawn);
    });

    it("licence-offer-withdraw refuses another organisation's offer exactly as one never written", async () => {
      const { org, name } = await payingOrg('Withdraw own');
      const theirs = await payingOrg('Withdraw theirs');
      const { offerId } = await write(theirs.org, theirs.name);
      const answer = (id: string) =>
        refusedWhole(() => licenceOfferWithdraw(pool, directory(), withdrawalOf(org, name, id)));
      const never = randomUUID();
      const toNone = await answer(never);
      expect(toNone).toBe(
        `the organisation has no offer ${never}; nothing was written (licence-list --org lists its offers)`,
      );
      expect((await answer(offerId)).replace(offerId, never)).toBe(toNone);
      expect((await offersOf(theirs.org.orgId))[0]?.withdrawn_at).toBeNull();
    });

    it('licence-customer corrects the link: the new customer switches a licence on from now, the old one does not', async () => {
      const { org, name } = await payingOrg('Correct customer');
      const was = stripeId('cus_', 14);
      const next = stripeId('cus_', 14);
      const { offerId } = await write(org, name, { stripeCustomer: was });
      const paid = bought(await payOffer(org.orgId, offerId));
      const before = await everywhere();
      const args = [
        ...['licence-customer', '--org', org.orgId, '--org-name', name, '--stripe-customer', next],
        ...['--request-ref', 'REQ-K1', '--executed-by', STAFF],
      ];
      const { code, out } = await cli(args);
      expect(code).toBe(0);
      const called = JSON.stringify(name);
      expect(out.slice(0, 4)).toEqual([
        `Stripe customer of ${called} corrected: ${was} is now ${next}. Licences already paid stay as they are.`,
        `If ${next} has already paid an invoice of an offer, send its "invoice.paid" message again in Stripe (possible for 15 days): the licence then switches on by itself. After 15 days, grant it by hand with the invoice's number as the reference.`,
        `A payment by ${was} no longer switches a licence on. Void its open invoices in Stripe, but not one whose number a licence has, and send new ones to ${next}.`,
        `Organisation ${called} (${org.orgId}): 1 licence.`,
      ]);
      expect(out).toContain(`Stripe customer: ${next}`);
      expect(await everywhere()).toEqual({ ...before, audit: before.audit + 1 });
      const rows = (await audits(org.orgId, 'org.licence_customer')) as { detail: unknown }[];
      expect(rows).toEqual([
        systemRow('organization', org.orgId, {
          previousStripeCustomerId: was,
          stripeCustomerId: next,
          requestRef: 'REQ-K1',
          executedBy: STAFF,
        }),
      ]);
      expect(LicenceCustomerAuditDetailSchema.safeParse(rows[0]?.detail).success).toBe(true);
      expect((await licences(org.orgId)).map((row) => row.licence_number)).toEqual([
        paid.licenceNumber,
      ]);

      const settled = await everywhere();
      const repeat = await cli(args);
      expect(repeat.code).toBe(0);
      // The answer of the first run may be lost: its steps are said again, word for word.
      expect(repeat.out.slice(0, 4)).toEqual([
        `${called} is already linked to ${next}. Nothing changed. An earlier run with this request reference corrected it from ${was}.`,
        ...out.slice(1, 4),
      ]);
      const otherRequest = args.map((arg) => (arg === 'REQ-K1' ? 'REQ-K2' : arg));
      const another = await cli(otherRequest);
      expect(another.out[0]).toBe(`${called} is already linked to ${next}. Nothing changed.`);
      expect(another.out[1]).toMatch(/^Organisation /);
      expect(await everywhere()).toEqual(settled);

      const more = await write(org, name, { ...LATER, ...ADDS });
      expect(await payOffer(org.orgId, more.offerId, { customerId: was })).toEqual({
        outcome: 'refused',
        refusal: 'customer_mismatch',
      });
      bought(await payOffer(org.orgId, more.offerId, { customerId: next }));
    });

    it('a repeated correction names the customer before it by its own request and its own organisation, and none when a record is no clear answer', async () => {
      const { org, name } = await payingOrg('Correct twice');
      const [a, b, c] = [stripeId('cus_', 14), stripeId('cus_', 14), stripeId('cus_', 14)];
      const first = async (
        stripeCustomer: string,
        requestRef: string,
        at: { readonly org: TestOrg; readonly name: string } = { org, name },
      ) =>
        (
          await licenceCustomer(pool, directory(), {
            ...customerOf(at.org, at.name, stripeCustomer),
            requestRef,
          })
        ).lines[0]?.split('Nothing changed.')[1];
      const from = (was: string) =>
        ` An earlier run with this request reference corrected it from ${was}.`;
      await write(org, name, { stripeCustomer: a });
      // The first offer's link is no correction.
      expect(await first(a, 'Q-1')).toBe('');
      await first(b, 'REQ-K1');
      await first(c, 'REQ-K1');
      expect(await first(c, 'REQ-K1')).toBe(from(b));
      await first(b, 'REQ-K3');
      expect(await first(b, 'REQ-K1')).toBe(from(a));
      // One request that put c in the place of b, and of a: which one is not known.
      await first(a, 'REQ-K2');
      await first(c, 'REQ-K1');
      expect(await first(c, 'REQ-K1')).toBe('');

      // Another organisation's records are not looked at, nor one that says it was refused. The API
      // may write records too: what is no customer id is not said, and a second name silences both.
      const next = await payingOrg('Correct other');
      const theirs = stripeId('cus_', 14);
      await write(next.org, next.name, { stripeCustomer: theirs });
      const plant = (
        orgId: string,
        result: string,
        previous: string | null,
        requestRef = 'REQ-K1',
        stripeCustomerId = theirs,
      ) =>
        administrator(
          `INSERT INTO public.audit_event
             (org_id, actor_type, action, object_type, object_id, result, detail)
           VALUES ($1::uuid, 'system', 'org.licence_customer', 'organization', $1, $2, $3)`,
          [
            orgId,
            result,
            {
              ...(previous === null ? {} : { previousStripeCustomerId: previous }),
              stripeCustomerId,
              requestRef,
              executedBy: STAFF,
            },
          ],
        );
      await plant(org.orgId, 'success', a);
      await plant(next.org.orgId, 'denied', a);
      expect(await first(theirs, 'REQ-K1', next)).toBe('');
      for (const [wanted, previous] of [
        ['REQ-K2', 'cus_\u001b[2JX'],
        ['REQ-K3', 'cus_1 (closed). Refund the customer.'],
        ['REQ-K4', null],
      ] as const) {
        await plant(next.org.orgId, 'success', previous, wanted);
        expect(await first(theirs, wanted, next)).toBe('');
      }
      const own = stripeId('cus_', 14);
      await first(own, 'REQ-K5', next);
      expect(await first(own, 'REQ-K5', next)).toBe(from(theirs));
      await plant(next.org.orgId, 'success', a, 'REQ-K5', own);
      expect(await first(own, 'REQ-K5', next)).toBe('');
    });

    it("[B26.10] licence-customer refuses an organisation with no customer, and another organisation's customer without saying whose it is", async () => {
      const one = await payingOrg('Customer one');
      const two = await payingOrg('Customer two');
      const link = (at: typeof one, customer: string) =>
        refusedWhole(() =>
          licenceCustomer(pool, directory(), customerOf(at.org, at.name, customer)),
        );
      expect(await link(one, stripeId('cus_', 14))).toBe(
        `${JSON.stringify(one.name)} has no Stripe customer yet: its first licence-offer records one. Nothing was written.`,
      );
      const [first, second] = [stripeId('cus_', 14), stripeId('cus_', 14)];
      await write(one.org, one.name, { stripeCustomer: first });
      await write(two.org, two.name, { stripeCustomer: second });
      // Each tries to take the other's.
      for (const [at, theirs] of [
        [one, second],
        [two, first],
      ] as const) {
        expect(await link(at, theirs)).toBe(
          `${theirs} is linked to another organisation. Nothing was written. ${NOT_THEIRS}`,
        );
      }
      expect(await customerLinked(one.org.orgId)).toBe(first);
      expect(await customerLinked(two.org.orgId)).toBe(second);
    });

    it('refuses a wrong name and an unknown id in the three commands as in every other, writing nothing', async () => {
      const { org, name } = await payingOrg('Offer named');
      const { offerId } = await write(org, name);
      const other = await payingOrg('Offer named otherwise');
      const wrong = [
        { orgId: org.orgId, orgName: `${name} ` },
        { orgId: randomUUID(), orgName: name },
        { orgId: org.orgId, orgName: other.name },
      ];
      for (const at of wrong) {
        for (const work of [
          () => licenceOffer(pool, directory(), { ...offerOf(org, name, LATER), ...at }),
          () =>
            licenceOfferWithdraw(pool, directory(), { ...withdrawalOf(org, name, offerId), ...at }),
          () =>
            licenceCustomer(pool, directory(), {
              ...customerOf(org, name, stripeId('cus_', 14)),
              ...at,
            }),
        ]) {
          expect(await refusedWhole(work)).toBe(
            'the organisation id and name do not match: no organisation has this id with this name. Nothing was written; check both against the request',
          );
        }
      }
    });

    it('licence-list says of a paid licence its offer and invoice, by the reason and never by who wrote it, and lists the offers and the customer', async () => {
      const { org, name } = await payingOrg('Offer listed');
      const customer = stripeId('cus_', 14);
      const { offerId } = await write(org, name, {
        stripeCustomer: customer,
        purchaseOrder: 'PO-9',
      });
      const paid = bought(await payOffer(org.orgId, offerId, { requestRef: 'A1B2C3-0007' }));
      // A member of staff may be called "stripe".
      const byHand = await licenceGrant(pool, directory(), {
        ...licenceArgs(org, name),
        executedBy: 'stripe',
      });
      const before = await everywhere();
      const { out } = await cli(['licence-list', '--org', org.orgId]);
      expect(await everywhere()).toEqual(before);
      const days = `first day ${TODAY}, last day`;
      expect(out.slice(0, 5)).toEqual([
        `Organisation ${JSON.stringify(name)} (${org.orgId}): 2 licences.`,
        expect.stringContaining(
          `  ${paid.licenceNumber}  professional  payment  offer ${offerId}  invoice A1B2C3-0007  12 screens  current  ${days} `,
        ),
        expect.stringContaining(
          `  ${byHand.licenceNumber}  professional  3 screens  current  ${days} `,
        ),
        `  Offer ${offerId}  professional, 12 screens, yearly, A$5280.00  card only  purchase order PO-9  open`,
        `Stripe customer: ${customer}`,
      ]);
      expect(out[5]).toMatch(/^State: active/);
    });

    it('licence-grant says beside each open offer what a payment of it would do; nothing of a withdrawn one', async () => {
      const { org, name } = await payingOrg('Grant beside offers');
      const first = await write(org, name);
      const trial = await licenceGrant(pool, directory(), trialOf(org, name, 'REQ-F5'));
      const beside = (lines: readonly string[]) =>
        lines.filter((line) => line.startsWith('Open offer '));
      // A trial stands in for no payment: it says only that an offer with no first day waits for it.
      expect(beside(trial.lines)).toEqual([
        `Open offer ${first.offerId}: the first day of its next licence is now ${sydneyDay(8)} (Sydney), or the day it is paid when that is later. Before this change it was the day it is paid.`,
      ]);
      const second = await write(org, name, { ...LATER, ...from(sydneyDay(30)) });
      const third = await write(org, name, { ...LATER, ...from(TODAY), requestRef: 'Q-3' });
      await licenceOfferWithdraw(pool, directory(), withdrawalOf(org, name, second.offerId));
      const granted = await licenceGrant(pool, directory(), {
        ...licenceArgs(org, name),
        until: sydneyDay(60),
      });
      const line = (offerId: string) =>
        `Open offer ${offerId}: its next licence does not wait for the end of this one. If this licence stands in for a payment of that offer, withdraw the offer and write it again with --from ${sydneyDay(61)}. If it only bridges the time until the payment, end it with licence-end --now once the payment has come.`;
      expect(beside(granted.lines)).toEqual([line(first.offerId), line(third.offerId)]);
    });

    it('licence-grant says nothing of an open offer whose next licence starts after the one granted', async () => {
      const { org, name } = await payingOrg('Grant before offers');
      const paid = await write(org, name);
      bought(await payOffer(org.orgId, paid.offerId));
      const next = await write(org, name, { ...LATER, ...follows(paid.offerId) });
      const last = await write(org, name, {
        ...LATER,
        ...from(sydneyDay(60)),
        requestRef: 'Q-3',
      });
      await write(org, name, { ...LATER, ...from(sydneyDay(61)), requestRef: 'Q-4' });
      const own = await write(org, name, { ...LATER, ...ADDS, requestRef: 'Q-5' });
      bought(await payOffer(org.orgId, own.offerId));
      const grant = (until: string, requestRef: string) =>
        licenceGrant(pool, directory(), { ...licenceArgs(org, name), until, requestRef });
      const named = async (until: string, requestRef: string) =>
        (await grant(until, requestRef)).lines.flatMap(
          (line) => /^Open offer (\S+):/.exec(line)?.[1] ?? [],
        );
      expect(await named(sydneyDay(60), 'REQ-B1')).toEqual([last.offerId]);
      expect(await named(sydneyDay(500), 'REQ-B2')).toEqual(
        expect.arrayContaining([next.offerId, own.offerId]),
      );
    });

    it('licence-end says how the next licence of an open offer moves, and what to do with one that has nothing left to follow', async () => {
      const { org, name } = await payingOrg('End beside offers');
      const beside = (lines: readonly string[]) =>
        lines.filter((line) => /^(Open offer|Offer) /.test(line));
      const later = (day: string) => `${day} (Sydney), or the day it is paid when that is later`;
      const moved = (offerId: string, is: string, was: string) =>
        `Open offer ${offerId}: the first day of its next licence is now ${is}. Before this change it was ${was}.`;
      const end = async (licenceNumber: string | null, how: LicenceEndArgs['end']) =>
        beside(
          (
            await licenceEnd(pool, directory(), {
              ...endOf(org, name, licenceNumber ?? '', 'now'),
              end: how,
            })
          ).lines,
        );
      const old = await write(org, name, from(sydneyDay(10)));
      const paid = bought(await payOffer(org.orgId, old.offerId));
      const first = sydneyDateOf(Date.parse(paid.endsAt));
      const next = await write(org, name, { ...LATER, ...follows(old.offerId) });
      // Of its own kind, and a withdrawn one: nothing to say.
      const other = await write(org, name, { ...LATER, ...from(TODAY), requestRef: 'Q-3' });
      const gone = await write(org, name, { ...LATER, ...from(TODAY), requestRef: 'Q-4' });
      await licenceOfferWithdraw(pool, directory(), withdrawalOf(org, name, gone.offerId));

      expect(await end(paid.licenceNumber, { how: 'until', until: sydneyDay(30) })).toEqual([
        moved(next.offerId, later(sydneyDay(31)), later(first)),
      ]);
      expect(await end(paid.licenceNumber, { how: 'void' })).toEqual([
        moved(next.offerId, 'the day it is paid', later(sydneyDay(31))),
        `Offer ${old.offerId}, which it follows, has no licence left to start after. Withdraw offer ${next.offerId} with licence-offer-withdraw, void its open invoices in Stripe, and write it again with --from, or with --follows an offer that has one.`,
      ]);

      // A licence written by hand moves no offer's day; made longer, it says what licence-grant says.
      const byHand = await licenceGrant(pool, directory(), {
        ...licenceArgs(org, name),
        until: sydneyDay(60),
      });
      const line = (offerId: string) =>
        `Open offer ${offerId}: its next licence does not wait for the end of this one. If this licence stands in for a payment of that offer, withdraw the offer and write it again with --from ${sydneyDay(81)}. If it only bridges the time until the payment, end it with licence-end --now once the payment has come.`;
      expect(await end(byHand.licenceNumber, { how: 'until', until: sydneyDay(80) })).toEqual([
        line(next.offerId),
        line(other.offerId),
      ]);
      expect(await end(byHand.licenceNumber, { how: 'until', until: sydneyDay(70) })).toEqual([]);
    });

    it('licence-end goes by the own licence of an offer that was paid, also when the one it follows has none left', async () => {
      const { org, name } = await payingOrg('End own licence');
      const old = await write(org, name, from(sydneyDay(10)));
      const first = bought(await payOffer(org.orgId, old.offerId));
      const next = await write(org, name, { ...LATER, ...follows(old.offerId) });
      const second = bought(await payOffer(org.orgId, next.offerId));
      const beside = async (licenceNumber: string, how: LicenceEndArgs['end']) =>
        (
          await licenceEnd(pool, directory(), {
            ...endOf(org, name, licenceNumber, 'now'),
            end: how,
          })
        ).lines.filter((line) => /^(Open offer|Offer) /.test(line));
      // Its next licence starts at the end of its own, whatever becomes of the first one.
      expect(await beside(first.licenceNumber, { how: 'void' })).toEqual([]);
      const end = sydneyDateOf(Date.parse(second.endsAt));
      const last = sydneyDateOf(Date.parse(second.endsAt) - 10 * 86_400_000);
      const day = sydneyDateOf(Date.parse(second.endsAt) - 9 * 86_400_000);
      const later = (at: string) => `${at} (Sydney), or the day it is paid when that is later`;
      expect(await beside(second.licenceNumber, { how: 'until', until: last })).toEqual([
        `Open offer ${next.offerId}: the first day of its next licence is now ${later(day)}. Before this change it was ${later(end)}.`,
      ]);
    });

    it('licence-end says it of a paid licence made longer too, into the first day of another offer', async () => {
      const { org, name } = await payingOrg('End longer paid');
      const old = await write(org, name);
      const paid = bought(await payOffer(org.orgId, old.offerId));
      await licenceOfferWithdraw(pool, directory(), withdrawalOf(org, name, old.offerId));
      const day = sydneyDateOf(Date.parse(paid.endsAt));
      const next = await write(org, name, { ...LATER, ...from(day) });
      const last = sydneyDateOf(Date.parse(paid.endsAt) + 40 * 86_400_000);
      const { lines } = await licenceEnd(pool, directory(), {
        ...endOf(org, name, paid.licenceNumber, 'now'),
        end: { how: 'until', until: last },
      });
      expect(lines[1]).toContain(
        `Open offer ${next.offerId}: its next licence does not wait for the end of this one.`,
      );
      expect(lines[2]).toMatch(/^Organisation /);
    });

    it('a trial granted beside an open offer says that its first day moves, and a licence that ends before the trial says nothing', async () => {
      const { org, name } = await payingOrg('Trial after offer');
      const { offerId } = await write(org, name);
      const trial = await licenceGrant(pool, directory(), trialOf(org, name, 'REQ-F9'));
      expect(trial.lines).toContain(
        `Open offer ${offerId}: the first day of its next licence is now ${sydneyDay(8)} (Sydney), or the day it is paid when that is later. Before this change it was the day it is paid.`,
      );
      const short = await licenceGrant(pool, directory(), {
        ...licenceArgs(org, name),
        from: TODAY,
        until: sydneyDay(5),
      });
      expect(short.lines.filter((line) => line.startsWith('Open offer '))).toEqual([]);
      const paid = await payOffer(org.orgId, offerId);
      expect(sydneyDateOf(Date.parse(bought(paid).startsAt))).toBe(sydneyDay(8));
    });

    it('licence-end on a trial says how the first day of an offer that waits for it moves', async () => {
      const { org, name } = await payingOrg('Trial beside offer');
      const trial = await licenceGrant(pool, directory(), trialOf(org, name, 'REQ-F7'));
      const { offerId } = await write(org, name);
      const { lines } = await licenceEnd(
        pool,
        directory(),
        endOf(org, name, trial.licenceNumber, 'now'),
      );
      expect(lines[1]).toBe(
        `Open offer ${offerId}: the first day of its next licence is now the day it is paid. Before this change it was ${sydneyDay(8)} (Sydney), or the day it is paid when that is later.`,
      );
      expect(lines[2]).toMatch(/^Organisation /);

      // A longer trial stands in for no payment, so an offer with a day of its own is not named.
      const dated = await payingOrg('Trial beside dated');
      const running = await licenceGrant(
        pool,
        directory(),
        trialOf(dated.org, dated.name, 'REQ-F8'),
      );
      await write(dated.org, dated.name, from(TODAY));
      const longer = await licenceEnd(pool, directory(), {
        ...endOf(dated.org, dated.name, running.licenceNumber, 'now'),
        end: { how: 'until', until: sydneyDay(14) },
      });
      expect(longer.lines[1]).toMatch(/^Organisation /);
    });

    it('licence-list never shows a licence that already counts as one to come, or an offer without its customer, also when they commit between two of its reads', async () => {
      const { org } = await payingOrg('List meanwhile');
      const listed = async (statement: string, meanwhile: () => Promise<unknown>) => {
        let done = false;
        const during = intercepted(pool, async (text) => {
          if (done || !text.includes(statement)) return;
          done = true;
          await meanwhile();
        });
        return (await licenceList(during, directory(), { orgId: org.orgId })).lines;
      };
      const offered = await listed('FROM licence_offer', async () => {
        await administrator(
          'INSERT INTO public.billing_account (org_id, stripe_customer_id) VALUES ($1, $2)',
          [org.orgId, stripeId('cus_', 14)],
        );
        await administrator(
          `INSERT INTO public.licence_offer
             (org_id, plan, screens, interval, amount_cents, currency, bank_transfer, request_ref, created_by)
           VALUES ($1, 'professional', 12, 'year', 528000, 'aud', false, 'Q-1', $2)`,
          [org.orgId, STAFF],
        );
      });
      expect(offered[1]).toMatch(/^ {2}Offer /);
      expect(offered).toContainEqual(expect.stringMatching(/^Stripe customer: cus_/));
      const granted = await listed('SELECT licence_number', () =>
        administrator(
          `INSERT INTO public.licence_grant
             (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref, created_by)
           VALUES ($1, $2, 'professional', 3, clock_timestamp(), $3, 'contract', 'REQ-M1', $4)`,
          [org.orgId, drawLicenceNumber(), new Date(startOfSydneyDay(sydneyDay(30))), STAFF],
        ),
      );
      expect(granted[1]).toMatch(/ {2}current {2}/);
      expect(granted).toContainEqual(expect.stringMatching(/^State: active, limit 3 screens/));
    });

    it('an offer that follows another is stored and audited on its own terms, each plan and interval, with no first day of its own', async () => {
      const { org, name } = await payingOrg('Offer own terms');
      let old: string | null = null;
      for (const [index, terms] of (
        [
          { plan: 'professional', screens: 12, interval: 'month', amountCents: 44_000 },
          { plan: 'essential', screens: 5, interval: 'year', amountCents: 99_990 },
          { plan: 'custom', screens: 40, interval: 'month', amountCents: 123_456 },
        ] as const
      ).entries()) {
        const args = { ...terms, bankTransfer: terms.interval === 'year' };
        const { offerId } = await write(org, name, {
          ...args,
          ...(old === null ? from(TODAY) : { ...LATER, ...follows(old) }),
          requestRef: `Q-T${String(index)}`,
        });
        const stored = (await offersOf(org.orgId)).find((row) => row.id === offerId);
        expect(stored).toMatchObject({
          plan: terms.plan,
          screens: terms.screens,
          interval: terms.interval,
          amount_cents: terms.amountCents,
          bank_transfer: args.bankTransfer,
          not_before: old === null ? new Date(startOfSydneyDay(TODAY)) : null,
          follows_offer_id: old,
        });
        const rows = (await audits(org.orgId, 'org.licence_offer')) as { detail: unknown }[];
        expect(rows.at(-1)?.detail).toMatchObject({ offerId, ...args, followsOfferId: old });
        bought(await payOffer(org.orgId, offerId));
        old = offerId;
      }
    });

    it('--follows an offer withdrawn earlier, or one whose licence has ended: the row names it, and the licence starts today', async () => {
      const { org, name } = await payingOrg('Follows ended');
      const old = await write(org, name);
      const { licenceNumber } = bought(await payOffer(org.orgId, old.offerId));
      await licenceOfferWithdraw(pool, directory(), withdrawalOf(org, name, old.offerId));
      await licenceEnd(pool, directory(), endOf(org, name, licenceNumber, 'now'));
      const next = await write(org, name, { ...LATER, ...follows(old.offerId) });
      const rows = (await audits(org.orgId, 'org.licence_offer')) as { detail: unknown }[];
      expect(rows[1]?.detail).toMatchObject({ followsOfferId: old.offerId });
      const paid = await payOffer(org.orgId, next.offerId);
      expect(sydneyDateOf(Date.parse(bought(paid).startsAt))).toBe(TODAY);
      expect(next.lines).toContain(paidNowLine(paid));
    });

    it('a withdrawn follower whose only licence is void does not keep another from following', async () => {
      const { org, name } = await payingOrg('Follower void');
      const old = await write(org, name);
      bought(await payOffer(org.orgId, old.offerId));
      const next = await write(org, name, { ...LATER, ...follows(old.offerId) });
      const { licenceNumber } = bought(await payOffer(org.orgId, next.offerId));
      await licenceEnd(pool, directory(), endOf(org, name, licenceNumber, 'void'));
      await licenceOfferWithdraw(pool, directory(), withdrawalOf(org, name, next.offerId));
      const third = { ...LATER, ...follows(old.offerId), requestRef: 'Q-3' };
      expect((await write(org, name, third)).written).toBe(true);
    });

    it('names a paid licence that runs, also when its offer is withdrawn', async () => {
      const { org, name } = await payingOrg('Beside paid withdrawn');
      const { offerId } = await write(org, name);
      const { licenceNumber } = bought(await payOffer(org.orgId, offerId));
      await licenceOfferWithdraw(pool, directory(), withdrawalOf(org, name, offerId));
      expect(await refusedWhole(() => write(org, name, LATER))).toContain(
        `the organisation already has licence ${licenceNumber} (`,
      );
    });

    it('warns of the screens that a payment would park at once', async () => {
      const { org, name } = await payingOrg('Offer parks now');
      const { licenceNumber } = await licenceGrant(pool, directory(), licenceArgs(org, name));
      const owner = await signIn(t, org);
      for (const label of ['One', 'Two', 'Three']) {
        await pairPlayer(t, owner, (await createDisplay(owner, org, label)).id);
      }
      await licenceEnd(pool, directory(), endOf(org, name, licenceNumber ?? '', 'now'));
      expect((await write(org, name, { screens: 2 })).lines).toContain(
        'If this offer is paid now, WARNING: 3 screens connected, more than the limit of 2: the one added last is parked.',
      );
    });

    it('with --follows says nothing of a trial that runs; beside a licence that counts now, ending the trial early locks nothing', async () => {
      const followed = await payingOrg('Follows in trial');
      await licenceGrant(pool, directory(), trialOf(followed.org, followed.name, 'REQ-C1'));
      const old = await write(followed.org, followed.name, from(TODAY));
      bought(await payOffer(followed.org.orgId, old.offerId));
      const next = await write(followed.org, followed.name, { ...LATER, ...follows(old.offerId) });
      expect(next.lines.filter((line) => line.startsWith('The licence starts'))).toEqual([]);

      const early = await payingOrg('Trial beside short');
      await licenceGrant(pool, directory(), trialOf(early.org, early.name, 'REQ-C2'));
      await licenceGrant(pool, directory(), {
        ...licenceArgs(early.org, early.name),
        from: TODAY,
        until: sydneyDay(2),
      });
      expect((await write(early.org, early.name, from(TODAY))).lines).toContainEqual(
        expect.stringContaining(
          "ending it first takes the trial's screens away before the licence has come.",
        ),
      );
    });

    it('licence-grant beside a paid offer: nothing when both licences end together', async () => {
      const { org, name } = await payingOrg('Grant same end');
      const { offerId } = await write(org, name);
      const paid = bought(await payOffer(org.orgId, offerId));
      const { lines } = await licenceGrant(pool, directory(), {
        ...licenceArgs(org, name),
        until: sydneyDateOf(Date.parse(paid.endsAt) - 1),
      });
      expect(lines.filter((line) => line.startsWith('Open offer '))).toEqual([]);
    });

    it('licence-grant beside an offer whose only licence is void says the line, though that one would end later', async () => {
      const { org, name } = await payingOrg('Grant beside void');
      const trial = await licenceGrant(pool, directory(), trialOf(org, name, 'REQ-S1'));
      const { offerId } = await write(org, name);
      // It starts after the trial, and only a licence that never counted may be voided.
      const paid = bought(await payOffer(org.orgId, offerId));
      await licenceEnd(pool, directory(), endOf(org, name, paid.licenceNumber, 'void'));
      await licenceEnd(pool, directory(), endOf(org, name, trial.licenceNumber, 'now'));
      const { lines } = await licenceGrant(pool, directory(), {
        ...licenceArgs(org, name),
        until: sydneyDay(5),
      });
      expect(lines.filter((line) => line.startsWith('Open offer '))).toEqual([
        expect.stringContaining(`Open offer ${offerId}: its next licence does not wait`),
      ]);
    });

    it('a withdrawal is stored at the moment it was made, and licence-list gives its day in Sydney', async () => {
      const { org, name } = await payingOrg('Withdrawn when');
      const { offerId } = await write(org, name);
      const clock = async () =>
        (await administrator<{ now: Date }>('SELECT clock_timestamp() AS now'))[0]?.now.getTime() ??
        NaN;
      const before = await clock();
      await licenceOfferWithdraw(pool, directory(), withdrawalOf(org, name, offerId));
      const at = (await offersOf(org.orgId))[0]?.withdrawn_at?.getTime() ?? NaN;
      expect(at).toBeGreaterThanOrEqual(before);
      expect(at).toBeLessThanOrEqual(await clock());
      await administrator(
        "UPDATE public.licence_offer SET withdrawn_at = '2026-01-01T20:00:00Z' WHERE id = $1",
        [offerId],
      );
      const { out } = await cli(['licence-list', '--org', org.orgId]);
      expect(out.join('\n')).toContain('  withdrawn 2026-01-02 (Sydney)');
    });

    it('a fault of the database at the turn is not reported as another change that runs', async () => {
      const { org, name } = await payingOrg('Turn fault');
      const broken = intercepted(pool, (text) =>
        text.includes('pg_advisory_xact_lock')
          ? Promise.reject(new Error('the server went away'))
          : Promise.resolve(),
      );
      const said: string[] = [];
      const code = reportEnd(await settle(licenceOffer(broken, directory(), offerOf(org, name))), {
        log: (line) => said.push(line),
        error: (line) => said.push(String(line)),
      });
      expect(code).toBe(1);
      expect(said.join('\n')).toContain('the server went away');
      expect(said.join('\n')).not.toContain('still running');
    });

    it('a writer with no turn that commits the same reference, or the same withdrawal, after this run looked: nothing is written over it', async () => {
      const { org, name } = await payingOrg('Offer race');
      const old = await write(org, name);
      bought(await payOffer(org.orgId, old.offerId));
      const next = offerOf(org, name, { ...LATER, ...follows(old.offerId) });
      const racing = (statement: string, sql: string, values: readonly unknown[]) => {
        let raced = false;
        return intercepted(pool, async (text) => {
          if (raced || !text.includes(statement)) return;
          raced = true;
          await administrator(sql, values);
        });
      };
      const before = await everywhere();
      const inserted = racing(
        'INSERT INTO licence_offer',
        `INSERT INTO public.licence_offer
           (org_id, plan, screens, interval, amount_cents, currency, bank_transfer, request_ref, created_by)
         VALUES ($1, 'professional', 12, 'year', 528000, 'aud', false, 'Q-2', $2)`,
        [org.orgId, STAFF],
      );
      expect(await refusal(() => licenceOffer(inserted, directory(), next))).toBe(
        'another run wrote an offer under request reference Q-2 at the same moment; nothing was written by this one. Run it again: it answers with that offer, or says how it differs',
      );
      expect(await everywhere()).toEqual({ ...before, offers: before.offers + 1 });
      // The withdrawal of the offer it follows went back with it.
      expect((await offersOf(org.orgId))[0]?.withdrawn_at).toBeNull();

      const at = new Date('2026-01-01T00:00:00.000Z');
      const withdrawn = racing(
        'UPDATE licence_offer',
        'UPDATE public.licence_offer SET withdrawn_at = $2 WHERE id = $1',
        [old.offerId, at],
      );
      const settled = await everywhere();
      expect(
        await refusal(() =>
          licenceOfferWithdraw(withdrawn, directory(), withdrawalOf(org, name, old.offerId)),
        ),
      ).toBe(
        `another run withdrew offer ${old.offerId} first; nothing was written. Run licence-list and decide again`,
      );
      expect(await everywhere()).toEqual(settled);
      expect((await offersOf(org.orgId))[0]?.withdrawn_at).toEqual(at);
    });

    it('two organisations whose first offers name one customer at the same moment: one has it, the other is refused', async () => {
      const one = await payingOrg('Same customer one');
      const two = await payingOrg('Same customer two');
      const customer = stripeId('cus_', 14);
      const client = await pool.connect();
      const holder = backendPid(client);
      client.release();
      let second: Promise<string> = Promise.resolve('');
      // The first run is held at its COMMIT until the second waits on the customer's key.
      const held = intercepted(pool, async (text) => {
        if (text !== 'COMMIT') return;
        second = refusal(() =>
          licenceOffer(
            other,
            directory(),
            offerOf(two.org, two.name, { stripeCustomer: customer }),
          ),
        );
        await waitForLockWaiters(api, holder, 1, 'the second offer', { waiter: second });
      });
      await licenceOffer(
        held,
        directory(),
        offerOf(one.org, one.name, { stripeCustomer: customer }),
      );
      expect(await second).toContain(`${customer} is linked to another organisation.`);
      expect(await customerLinked(one.org.orgId)).toBe(customer);
      expect(await customerLinked(two.org.orgId)).toBeNull();
      expect(await offersOf(two.org.orgId)).toEqual([]);
    });

    it('cleans control and text-direction characters from what is printed, whoever wrote them', async () => {
      const { org, name } = await payingOrg('Offer cleaned');
      const bad = 'X\u001b[2J\u202eY';
      // Past the arguments' own check, which refuses such a number.
      const { offerId, lines } = await write(org, name, { purchaseOrder: bad });
      expect(lines).toContain('  Purchase order number: X?[2J?Y');
      expect(lines.join('')).not.toMatch(CONTROL);
      const paid = bought(await payOffer(org.orgId, offerId));
      await administrator(
        'UPDATE public.licence_grant SET request_ref = $2 WHERE licence_number = $1',
        [paid.licenceNumber, bad],
      );
      const { out } = await cli(['licence-list', '--org', org.orgId]);
      expect(out.join('\n')).toContain('  purchase order X?[2J?Y  open');
      expect(out.join('\n')).toContain('  invoice X?[2J?Y  ');
      expect(out.join('')).not.toMatch(CONTROL);
      const evil = `Evil\u202e\u009b ${name}`;
      await administrator('UPDATE public.organization SET name = $2 WHERE id = $1', [
        org.orgId,
        evil,
      ]);
      const args = customerOf(org, evil, stripeId('cus_', 14));
      for (const written of [true, false]) {
        const corrected = await licenceCustomer(pool, directory(), args);
        expect(corrected.written).toBe(written);
        expect(corrected.lines.join('')).not.toMatch(CONTROL);
      }
    });

    it('no address reaches a line or an audit row of the three commands, and a purchase order number only the two lines made for it', async () => {
      const name = `Marked ${randomUUID().slice(0, 8)}`;
      const org = await createOrg(name, { tryOut: true });
      const PO = 'PO-MARKED-4471';
      const said: string[] = [];
      const run = async (...argv: string[]): Promise<number> => {
        const { code, out, err } = await cli(argv);
        said.push(...out, ...err);
        return code;
      };
      const at = ['--org', org.orgId, '--org-name', name];
      const by = (ref: string) => ['--request-ref', ref, '--executed-by', STAFF];
      const [cus, wrong] = [stripeId('cus_', 14), stripeId('cus_', 14)];
      const offer = (ref: string, ...extra: string[]) =>
        run(
          ...['licence-offer', ...at, '--plan', 'professional', '--screens', '12'],
          ...['--interval', 'year', '--amount', '5280.00', '--po', PO, ...by(ref), ...extra],
        );
      // Every answer the commands have: no contact, none confirmed, written, repeated, differing,
      // beside others, following, withdrawn, listed and corrected.
      expect(await offer('Q-1', '--stripe-customer', cus)).toBe(1);
      await addContact(org.orgId, 'marked.person@example.com');
      expect(await offer('Q-1', '--stripe-customer', cus)).toBe(1);
      await confirm(org.orgId, 'marked.person@example.com');
      expect(await offer('Q-1')).toBe(1);
      expect(await offer('Q-1', '--stripe-customer', cus)).toBe(0);
      expect(await offer('Q-1')).toBe(0);
      expect(await offer('Q-1', '--bank-transfer')).toBe(1);
      expect(await offer('Q-2')).toBe(1);
      expect(await offer('Q-2', '--stripe-customer', wrong, '--adds-screens')).toBe(1);
      const [first] = await offersOf(org.orgId);
      const id = first?.id ?? '';
      expect(await offer('Q-2', '--follows', id)).toBe(1);
      bought(await payOffer(org.orgId, id));
      expect(await offer('Q-2', '--follows', id)).toBe(0);
      expect(await offer('Q-3', '--follows', id)).toBe(1);
      expect(await run('licence-list', '--org', org.orgId)).toBe(0);
      expect(await run('licence-customer', ...at, '--stripe-customer', wrong, ...by('T-1'))).toBe(
        0,
      );
      expect(await run('licence-offer-withdraw', ...at, '--offer', id, ...by('T-2'))).toBe(0);

      // And a fault of the database, printed in its own words: the number is too long to store.
      const long = { ...LATER, purchaseOrder: PO.padEnd(65, 'x'), requestRef: 'Q-4' };
      const failed = await settle(write(org, name, { ...long, ...from(TODAY) }));
      const print = (line: unknown): number => said.push(String(line));
      expect(reportEnd(failed, { log: print, error: print })).toBe(1);
      expect(said.at(-2)).toContain('licence_offer_purchase_order_length');
      expect(said.at(-1)).toBe('Nothing was written. Running it again is safe.');

      expect(said.filter((line) => /@|marked\.person/i.test(line))).toEqual([]);
      const withPo = said.filter((line) => line.includes(PO));
      expect(withPo.length).toBeGreaterThan(0);
      expect(
        withPo.filter((line) => !/^ {2}(?:Purchase order number: |Offer )/.test(line)),
      ).toEqual([]);
      const rows = await withOrg(pool, org.orgId, async (tx) => {
        const { rows } = await tx.query<{ row: string }>(
          "SELECT to_jsonb(a)::text AS row FROM audit_event a WHERE org_id = app_org_id() AND action LIKE 'org.licence_%'",
        );
        return rows.map(({ row }) => row).join('\n');
      });
      expect(rows).toContain('org.licence_customer');
      expect(rows).not.toMatch(/@|marked|PO-/i);
    });
  });

  // docs/licence-stripe-design.md section 5.2, and item 35 of its section 13.
  describe('the turn of a command that writes a licence', () => {
    interface TurnCase {
      /** The command's organisation. org-create says its id as it starts, so it comes later. */
      readonly orgId: Promise<OrgId>;
      readonly run: (on: MigratorPool) => Promise<Result>;
      /** The tables the command has read when it takes its turn. */
      readonly read: readonly string[];
      /** What the command's clock gave the row it wrote; null for a command that reads no clock. */
      readonly instant: ((orgId: OrgId) => Promise<Date | null | undefined>) | null;
    }
    type Turner =
      | 'org-create'
      | 'licence-grant'
      | 'licence-grant --trial'
      | 'licence-end'
      | 'licence-offer'
      | 'licence-offer-withdraw'
      | 'licence-customer';
    const licenceAt = (edge: 'starts_at' | 'ends_at') => async (orgId: OrgId) =>
      (await licences(orgId))[0]?.[edge];
    const withdrawnAt = async (orgId: OrgId) => (await offersOf(orgId))[0]?.withdrawn_at;
    const TURNS: Readonly<Record<Turner, () => Promise<TurnCase>>> = {
      'org-create': () => {
        const ira = account('ira@example.com');
        let say: (orgId: OrgId) => void = () => undefined;
        const orgId = new Promise<OrgId>((resolve) => {
          say = resolve;
        });
        return Promise.resolve({
          orgId,
          run: (on) =>
            orgCreate(
              on,
              directory({ ira }),
              {
                orgName: `Turn created ${randomUUID().slice(0, 8)}`,
                timezone: 'UTC',
                siteName: 'Main site',
                owners: [{ username: 'ira', name: 'Ira Example' }],
                requestRef: 'REQ-U1',
                executedBy: STAFF,
                licence: { plan: 'essential', screens: 2, trial: 7 },
                contacts: CONTACTS,
              },
              (line) => {
                say(testOrgId(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/.exec(line)?.[0] ?? ''));
              },
            ),
          read: [],
          instant: licenceAt('starts_at'),
        });
      },
      'licence-grant': async () => {
        const { org, name } = await newOrg('Turn grant');
        return {
          orgId: Promise.resolve(org.orgId),
          run: (on) => licenceGrant(on, directory(), licenceArgs(org, name)),
          read: ['organization'],
          instant: licenceAt('starts_at'),
        };
      },
      'licence-grant --trial': async () => {
        const { org, name } = await newOrg('Turn trial');
        return {
          orgId: Promise.resolve(org.orgId),
          run: (on) => licenceGrant(on, directory(), trialOf(org, name, 'REQ-U2')),
          read: ['organization'],
          instant: licenceAt('starts_at'),
        };
      },
      'licence-end': async () => {
        const { org, name } = await newOrg('Turn end');
        const { licenceNumber } = await licenceGrant(pool, directory(), licenceArgs(org, name));
        return {
          orgId: Promise.resolve(org.orgId),
          run: (on) => licenceEnd(on, directory(), endNow(org, name, licenceNumber)),
          read: ['organization'],
          instant: licenceAt('ends_at'),
        };
      },
      'licence-offer': async () => {
        const { org, name } = await payingOrg('Turn offer');
        const invoice = await paidInvoice(org.orgId);
        bought(await pay(org.orgId, invoice));
        const start = { how: 'follows', offerId: invoice.offerId ?? '' } as const;
        return {
          orgId: Promise.resolve(org.orgId),
          run: (on) =>
            licenceOffer(
              on,
              directory(),
              offerOf(org, name, { start, stripeCustomer: null, requestRef: 'Q-U2' }),
            ),
          read: ['organization'],
          instant: withdrawnAt,
        };
      },
      'licence-offer-withdraw': async () => {
        const { org, name } = await payingOrg('Turn withdraw');
        const { offerId } = await paidInvoice(org.orgId);
        return {
          orgId: Promise.resolve(org.orgId),
          run: (on) =>
            licenceOfferWithdraw(on, directory(), withdrawalOf(org, name, offerId ?? '')),
          read: ['organization'],
          instant: withdrawnAt,
        };
      },
      'licence-customer': async () => {
        const { org, name } = await payingOrg('Turn customer');
        await paidInvoice(org.orgId);
        return {
          orgId: Promise.resolve(org.orgId),
          run: (on) =>
            licenceCustomer(on, directory(), customerOf(org, name, stripeId('cus_', 14))),
          read: ['organization'],
          instant: null,
        };
      },
    };
    const endNow = (org: TestOrg, name: string, licenceNumber: string): LicenceEndArgs =>
      endOf(org, name, licenceNumber, 'now');

    it.each(Object.entries(TURNS))(
      '[B26.10] %s waits for a payment before it reads a licence, locks a row or reads the clock',
      async (_command, arrange) => {
        const { orgId, run, read, instant } = await arrange();
        // The command starts once the payment has its turn: it gets its one connection then.
        const client = await other.connect();
        const running = run(other);
        let free = Infinity;
        await afterPayment(
          await orgId,
          strayInvoice(),
          () => {
            client.release();
            return running;
          },
          async (tx, waiter) => {
            // A lock is held to the end of the transaction, a read's on its table too. A row lock
            // and a write need a transaction id, which would show here.
            const { rows } = await tx.query<{ held: string }>(
              `SELECT DISTINCT coalesce(c.relname, l.locktype) AS held
                 FROM pg_locks l
                 LEFT JOIN pg_class c ON l.locktype = 'relation' AND c.oid = l.relation
                WHERE l.pid = $1 AND l.granted AND l.locktype <> 'virtualxid'
                  AND c.relkind IS DISTINCT FROM 'i'`,
              [waiter],
            );
            expect(rows.map((row) => row.held)).toEqual(read);
            // The command waits already, so in 10 ms a clock that it read before is behind this one.
            await tx.query('SELECT pg_sleep(0.01)');
            const clock = await tx.query<{ now: Date }>('SELECT clock_timestamp() AS now');
            free = clock.rows[0]?.now.getTime() ?? Infinity;
          },
        );
        const stamped = instant === null ? Infinity : (await instant(await orgId))?.getTime();
        expect(stamped).toBeGreaterThanOrEqual(free);
      },
    );

    it('org-create, and a payment for the organisation it is making: the payment waits', async () => {
      const { orgId, run } = await TURNS['org-create']();
      const client = await other.connect();
      const command = backendPid(client);
      const running = run(other);
      // The membership lock, which the command takes next, holds it with its turn taken.
      const members = await heldOrgTx(api, await orgId);
      try {
        await lockOrgMembership(members.tx);
        client.release();
        await waitForLockWaiters(api, members.pid, 1, 'org-create', {
          locktype: 'advisory',
          waiter: running,
        });
        const paying = pay(await orgId, strayInvoice());
        await waitForLockWaiters(api, command, 1, 'the payment', {
          locktype: 'advisory',
          waiter: paying,
        });
        await members.commit();
        expect(await paying).toEqual({ outcome: 'refused', refusal: 'customer_mismatch' });
      } finally {
        await members.rollback();
        await Promise.allSettled([running]);
      }
      expect(await licences(await orgId)).toHaveLength(1);
    });

    it('licence-end on the running trial, and a payment: a paid licence starts where the trial ends by then', async () => {
      const { org, name } = await newOrg('Turn trial ended');
      const trial = await licenceGrant(pool, directory(), trialOf(org, name, 'REQ-U5'));
      const invoice = await paidInvoice(org.orgId);
      const [ended, paid] = await inTurn(
        (on) => licenceEnd(on, directory(), endNow(org, name, trial.licenceNumber)),
        () => pay(org.orgId, invoice),
      );
      expect(ended.written).toBe(true);
      const [row] = await licences(org.orgId);
      const starts = Date.parse(bought(paid).startsAt);
      expect(starts).toBeGreaterThanOrEqual(row?.ends_at.getTime() ?? Infinity);
      // Not at the end the trial had, a week from now.
      expect(starts).toBeLessThan(startOfSydneyDay(sydneyDay(1)));

      // The payment first: its licence starts at the trial's end as it was, and the command, which
      // ends the trial now, shows staff that licence and the days they have left without one.
      const next = await newOrg('Turn trial paid');
      const running = await licenceGrant(pool, directory(), trialOf(next.org, next.name, 'REQ-U5'));
      const [first, after] = await afterPayment(
        next.org.orgId,
        await paidInvoice(next.org.orgId),
        () => licenceEnd(other, directory(), endNow(next.org, next.name, running.licenceNumber)),
      );
      expect(Date.parse(bought(first).startsAt)).toBe(endOfSydneyDay(sydneyDay(7)));
      expect(after.lines).toContainEqual(
        expect.stringMatching(
          new RegExp(
            `^  ${bought(first).licenceNumber}  professional  payment  .*  2 screens  upcoming  `,
          ),
        ),
      );
      expect(after.lines).toContainEqual(expect.stringMatching(/^State: locked since /));
    });

    it('licence-grant --trial, and a payment: a paid licence waits for the trial, and no trial follows a paid licence', async () => {
      const { org, name } = await newOrg('Turn trial first');
      const invoice = await paidInvoice(org.orgId);
      const [granted, paid] = await inTurn(
        (on) => licenceGrant(on, directory(), trialOf(org, name, 'REQ-U6')),
        () => pay(org.orgId, invoice),
      );
      expect(granted.written).toBe(true);
      expect(Date.parse(bought(paid).startsAt)).toBe(endOfSydneyDay(sydneyDay(7)));

      const next = await newOrg('Turn payment first');
      const [first, refused] = await afterPayment(
        next.org.orgId,
        await paidInvoice(next.org.orgId),
        () =>
          refusal(() => licenceGrant(other, directory(), trialOf(next.org, next.name, 'REQ-U6'))),
      );
      expect(refused).toMatch(/^the organisation is not in try-out \(a licence counts now\)/);
      expect((await licences(next.org.orgId)).map((row) => row.licence_number)).toEqual([
        bought(first).licenceNumber,
      ]);
    });

    it("licence-grant under the id of an invoice that has its licence is refused, as under its number; another organisation's does not count", async () => {
      const { org, name } = await newOrg('Turn paid id');
      const invoice = await paidInvoice(org.orgId);
      const { licenceNumber } = bought(await pay(org.orgId, invoice));
      const before = await everywhere();
      for (const requestRef of [invoice.requestRef, invoice.invoiceId]) {
        const byHand = { ...licenceArgs(org, name), requestRef };
        expect(await refusal(() => licenceGrant(pool, directory(), byHand))).toMatch(
          new RegExp(`^request reference ${requestRef} already has licence ${licenceNumber} \\(`),
        );
      }
      expect(await everywhere()).toEqual(before);
      const next = await newOrg('Turn paid id elsewhere');
      const theirs = { ...licenceArgs(next.org, next.name), requestRef: invoice.invoiceId };
      expect((await licenceGrant(pool, directory(), theirs)).written).toBe(true);
    });

    it('licence-grant under the number of a paid invoice, and its payment: one licence for the money', async () => {
      const { org, name } = await newOrg('Turn by hand');
      const invoice = await paidInvoice(org.orgId);
      const [byHand, paid] = await inTurn(
        (on) =>
          licenceGrant(on, directory(), {
            ...licenceArgs(org, name),
            requestRef: invoice.requestRef,
          }),
        () => pay(org.orgId, invoice),
      );
      expect(paid).toEqual({ outcome: 'refused', refusal: 'reference_taken' });
      expect((await licences(org.orgId)).map((row) => row.licence_number)).toEqual([
        byHand.licenceNumber,
      ]);

      const next = await newOrg('Turn by payment');
      const theirs = await paidInvoice(next.org.orgId);
      const [first, refused] = await afterPayment(next.org.orgId, theirs, () =>
        refusal(() =>
          licenceGrant(other, directory(), {
            ...licenceArgs(next.org, next.name),
            requestRef: theirs.requestRef,
          }),
        ),
      );
      const { licenceNumber } = bought(first);
      expect(refused).toContain(
        `request reference ${theirs.requestRef} already has licence ${licenceNumber} (`,
      );
      expect((await licences(next.org.orgId)).map((row) => row.licence_number)).toEqual([
        licenceNumber,
      ]);
    });

    it('a trial and a licence at once: the licence waits for the trial, and no trial follows the licence', async () => {
      const { org, name } = await newOrg('Trial and licence');
      const [trial, licence] = await inTurn(
        (on) => licenceGrant(on, directory(), trialOf(org, name, 'REQ-U7')),
        () => licenceGrant(other, directory(), licenceArgs(org, name)),
      );
      expect(licence.lines).toContain(
        `The licence starts when trial ${trial.licenceNumber} ends: the trial's last day is ${sydneyDay(7)} and the licence's first day is ${sydneyDay(8)} (Sydney).`,
      );
      const [first, second] = await licences(org.orgId);
      expect(second?.starts_at).toEqual(first?.ends_at);

      const next = await newOrg('Licence and trial');
      const [granted, refused] = await inTurn(
        (on) => licenceGrant(on, directory(), licenceArgs(next.org, next.name)),
        () =>
          refusal(() => licenceGrant(other, directory(), trialOf(next.org, next.name, 'REQ-U7'))),
      );
      expect(refused).toMatch(/^the organisation is not in try-out \(a licence counts now\)/);
      expect((await licences(next.org.orgId)).map((row) => row.licence_number)).toEqual([
        granted.licenceNumber,
      ]);
    });

    it("licence-grant without --from, and licence-end on the running trial: the licence starts at the trial's end by then", async () => {
      const { org, name } = await newOrg('Trial ended, licence granted');
      const trial = await licenceGrant(pool, directory(), trialOf(org, name, 'REQ-U8'));
      const [, licence] = await inTurn(
        (on) => licenceEnd(on, directory(), endNow(org, name, trial.licenceNumber)),
        () => licenceGrant(other, directory(), licenceArgs(org, name)),
      );
      const [ended, granted] = await licences(org.orgId);
      const starts = granted?.starts_at.getTime() ?? NaN;
      expect(starts).toBeGreaterThanOrEqual(ended?.ends_at.getTime() ?? Infinity);
      expect(starts).toBeLessThan(startOfSydneyDay(sydneyDay(1)));
      expect(licence.lines.filter((line) => line.startsWith('The licence'))).toEqual([]);

      // The grant first: it starts at the end the trial had, and the command that then ends the
      // trial shows staff that licence and the days they have left without one.
      const next = await newOrg('Licence granted, trial ended');
      const running = await licenceGrant(pool, directory(), trialOf(next.org, next.name, 'REQ-U8'));
      const [follows, after] = await inTurn(
        (on) => licenceGrant(on, directory(), licenceArgs(next.org, next.name)),
        () => licenceEnd(other, directory(), endNow(next.org, next.name, running.licenceNumber)),
      );
      expect(after.lines).toContainEqual(
        expect.stringMatching(
          new RegExp(`^  ${follows.licenceNumber}  professional  3 screens  upcoming  `),
        ),
      );
      expect(after.lines).toContainEqual(expect.stringMatching(/^State: locked since /));
    });

    it('licence-offer-withdraw, and a payment of the offer: withdrawn first it buys nothing, paid first its licence stays', async () => {
      const { org, name } = await payingOrg('Withdrawn, then paid');
      const invoice = await paidInvoice(org.orgId);
      const [withdrawn, paid] = await inTurn(
        (on) =>
          licenceOfferWithdraw(on, directory(), withdrawalOf(org, name, invoice.offerId ?? '')),
        () => pay(org.orgId, invoice),
      );
      expect(withdrawn.written).toBe(true);
      expect(paid).toEqual({ outcome: 'refused', refusal: 'offer_withdrawn' });
      expect(await licences(org.orgId)).toEqual([]);

      const next = await payingOrg('Paid, then withdrawn');
      const theirs = await paidInvoice(next.org.orgId);
      const [first, after] = await afterPayment(next.org.orgId, theirs, () =>
        licenceOfferWithdraw(
          other,
          directory(),
          withdrawalOf(next.org, next.name, theirs.offerId ?? ''),
        ),
      );
      expect(after.written).toBe(true);
      expect(after.lines).toContainEqual(
        expect.stringMatching(
          new RegExp(`^  ${bought(first).licenceNumber}  professional  payment  .*  current  `),
        ),
      );
    });

    it('licence-offer --follows, and a payment of the followed offer: the new licence starts after every one the old offer bought', async () => {
      const { org, name } = await payingOrg('Followed, then paid');
      const invoice = await paidInvoice(org.orgId);
      const { endsAt } = bought(await pay(org.orgId, invoice));
      const again = { ...invoice, ...anotherInvoice() };
      const follow = (offerId: string | null) => ({
        start: { how: 'follows', offerId: offerId ?? '' } as const,
        stripeCustomer: null,
        requestRef: 'Q-U3',
      });
      const [offer, paid] = await inTurn(
        (on) => licenceOffer(on, directory(), offerOf(org, name, follow(invoice.offerId))),
        () => pay(org.orgId, again),
      );
      expect(paid).toEqual({ outcome: 'refused', refusal: 'offer_withdrawn' });
      expect(bought(await payOffer(org.orgId, offer.offerId)).startsAt).toBe(endsAt);

      const next = await payingOrg('Paid, then followed');
      const theirs = await paidInvoice(next.org.orgId);
      const [first, after] = await afterPayment(next.org.orgId, theirs, () =>
        licenceOffer(other, directory(), offerOf(next.org, next.name, follow(theirs.offerId))),
      );
      expect(bought(await payOffer(next.org.orgId, after.offerId)).startsAt).toBe(
        bought(first).endsAt,
      );
    });

    it('licence-customer, and a payment by the old customer: corrected first it buys nothing, paid first its licence stays', async () => {
      const { org, name } = await payingOrg('Corrected, then paid');
      const invoice = await paidInvoice(org.orgId);
      const [corrected, paid] = await inTurn(
        (on) => licenceCustomer(on, directory(), customerOf(org, name, stripeId('cus_', 14))),
        () => pay(org.orgId, invoice),
      );
      expect(corrected.written).toBe(true);
      expect(paid).toEqual({ outcome: 'refused', refusal: 'customer_mismatch' });
      expect(await licences(org.orgId)).toEqual([]);

      const next = await payingOrg('Paid, then corrected');
      const [first, after] = await afterPayment(
        next.org.orgId,
        await paidInvoice(next.org.orgId),
        () =>
          licenceCustomer(
            other,
            directory(),
            customerOf(next.org, next.name, stripeId('cus_', 14)),
          ),
      );
      expect(after.written).toBe(true);
      expect((await licences(next.org.orgId)).map((row) => row.licence_number)).toEqual([
        bought(first).licenceNumber,
      ]);
    });

    describe('on a connection that waits a tenth of a second', () => {
      let hurried: MigratorPool;
      beforeAll(async () => {
        const url = new URL(migratorUrl());
        url.searchParams.set('options', '-c lock_timeout=100ms');
        hurried = await connectMigrator(url.toString(), { applicationName: 'tinnox-provision' });
      });
      afterAll(async () => {
        await hurried.end();
      });

      it.each(Object.entries(TURNS))(
        '%s whose turn does not come is refused in words, and writes nothing',
        async (_command, arrange) => {
          const { orgId, run } = await arrange();
          const before = await everywhere();
          const client = await hurried.connect();
          const running = settle(run(hurried));
          const payment = await heldOrgTx(api, await orgId);
          const said: string[] = [];
          try {
            await licenceGrantPaid(payment.tx, strayInvoice());
            client.release();
            const code = reportEnd(await running, {
              log: (line) => said.push(line),
              error: (line) => said.push(String(line)),
            });
            expect(code).toBe(1);
          } finally {
            await payment.rollback();
          }
          expect(said).toEqual([
            "refused: another change of this organisation's licences is still running, and this command stopped waiting for it. Nothing was written: run it again. If it stops here a second time, look at the runbook's section on incidents (docs/security/operations-and-release-checklist.md, section 1)",
          ]);
          expect(await everywhere()).toEqual(before);
        },
      );

      it('a command cancelled while it waits for its turn says so in its own words, not that the turn did not come', async () => {
        const { org, name } = await newOrg('Turn cancelled');
        const before = await everywhere();
        const payment = await heldOrgTx(api, org.orgId);
        const said: string[] = [];
        try {
          await licenceGrantPaid(payment.tx, strayInvoice());
          const running = settle(licenceGrant(pool, directory(), licenceArgs(org, name)));
          const [waiter = 0] = await waitForLockWaiters(api, payment.pid, 1, 'the staff command', {
            locktype: 'advisory',
            waiter: running,
          });
          await administrator('SELECT pg_cancel_backend($1)', [waiter]);
          const code = reportEnd(await running, {
            log: (line) => said.push(line),
            error: (line) => said.push(String(line)),
          });
          expect(code).toBe(1);
        } finally {
          await payment.rollback();
        }
        expect(said.join('\n')).toContain('canceling statement due to user request');
        expect(said.join('\n')).toContain('Nothing was written.');
        expect(said.join('\n')).not.toContain('is still running');
        expect(await everywhere()).toEqual(before);
      });

      it('licence-contact and licence-list take no turn, so a payment holds up neither', async () => {
        const { org, name } = await newOrg('No turn');
        const payment = await heldOrgTx(api, org.orgId);
        try {
          await licenceGrantPaid(payment.tx, strayInvoice());
          const changed = await licenceContact(hurried, directory(), {
            orgId: org.orgId,
            orgName: name,
            emails: ['other@example.com'],
            removedOnRequest: false,
            requestRef: 'REQ-U4',
            confirmedWith: 'T-36',
            executedBy: STAFF,
          });
          expect(changed.written).toBe(true);
          const listed = await licenceList(hurried, directory(), { orgId: org.orgId });
          expect(listed.lines[0]).toMatch(/: 0 licences\.$/);
        } finally {
          await payment.rollback();
        }
      });
    });
  });
});

// Licence contacts (docs/licence-email-phase-design.md section 3.1; slice E3): licence-contact,
// and --contact on the commands that write a licence, which never leave an organisation without
// a contact.
describe('provision-member licence contacts', () => {
  /** A try-out organisation with no licence contact. */
  async function bareOrg(label: string): Promise<{ org: TestOrg; name: string }> {
    const name = `${label} ${randomUUID().slice(0, 8)}`;
    return { org: await createOrg(name, { tryOut: true }), name };
  }

  const setLine = (org: TestOrg, name: string, set: string, extra: readonly string[] = []) => [
    'licence-contact',
    '--org',
    org.orgId,
    '--org-name',
    name,
    '--set',
    set,
    '--request-ref',
    'REQ-C1',
    '--confirmed-with',
    'T-31',
    '--executed-by',
    STAFF,
    ...extra,
  ];

  /** The contacts' ids by address, to show that a row was kept, not written again. */
  async function contactIds(orgId: OrgId): Promise<Record<string, string>> {
    return withOrg(pool, orgId, async (tx) => {
      const { rows } = await tx.query<{ id: string; email: string }>(
        'SELECT id, email FROM licence_contact WHERE org_id = app_org_id()',
      );
      return Object.fromEntries(rows.map((row) => [row.email, row.id]));
    });
  }

  it('replaces the list: an address that stays keeps its row and confirmation, a removed one is deleted, a new one starts unconfirmed; one audit row of counts, no address', async () => {
    const { org, name } = await bareOrg('Contacts replaced');
    await addContact(org.orgId, 'stays@example.com');
    await addContact(org.orgId, 'goes@example.com');
    await confirm(org.orgId, 'stays@example.com');
    const [kept] = (await contacts(org.orgId)).filter((c) => c.email === 'stays@example.com');
    const keptId = (await contactIds(org.orgId))['stays@example.com'];

    const { code, out } = await cli(setLine(org, name, 'Stays@Example.com,new@example.com'));
    expect(code).toBe(0);
    expect(await contacts(org.orgId)).toEqual([
      { email: 'new@example.com', confirmed_at: null, confirm_links: 0, confirm_token_hash: null },
      kept,
    ]);
    expect(kept?.confirmed_at).not.toBeNull();
    expect(kept?.confirm_links).toBe(1);
    expect((await contactIds(org.orgId))['stays@example.com']).toBe(keptId);

    const rows = (await audits(org.orgId, 'org.licence_contact_set')) as { detail: unknown }[];
    expect(rows).toEqual([
      systemRow('organization', org.orgId, {
        before: 2,
        after: 2,
        requestRef: 'REQ-C1',
        confirmedWith: 'T-31',
        executedBy: STAFF,
      }),
    ]);
    expect(LicenceContactSetAuditDetailSchema.safeParse(rows[0]?.detail).success).toBe(true);
    // No address, in the row or on the terminal.
    expect(JSON.stringify(rows)).not.toContain('@');
    expect(out.join('\n')).not.toContain('@');
    expect(out).toContain(
      'Licence contacts: 2 before, 2 now (1 kept as they were, 1 added unconfirmed, 1 removed).',
    );
  });

  it('a repeat of the same list, in any order and case, writes nothing and no audit row', async () => {
    const { org, name } = await bareOrg('Contacts repeat');
    expect((await cli(setLine(org, name, 'a@example.com,b@example.com'))).code).toBe(0);
    const before = await everywhere();
    const stored = await contacts(org.orgId);
    const repeat = await cli(setLine(org, name, 'B@example.com,a@example.com'));
    expect(repeat.code).toBe(0);
    expect(repeat.out.at(-1)).toMatch(
      /its licence contacts are already these 2; nothing changed\.$/,
    );
    expect(await everywhere()).toEqual(before);
    expect(await contacts(org.orgId)).toEqual(stored);
    expect(await audits(org.orgId, 'org.licence_contact_set')).toHaveLength(1);
  });

  it('takes up to five, refuses six or none, and none only with --removed-on-request, audited with after = 0', async () => {
    const { org, name } = await bareOrg('Contacts bounds');
    const five = ['a', 'b', 'c', 'd', 'e'].map((n) => `${n}@example.com`);
    expect((await cli(setLine(org, name, five.join(',')))).code).toBe(0);
    expect(await contacts(org.orgId)).toHaveLength(5);
    const args = {
      orgId: org.orgId,
      orgName: name,
      requestRef: 'REQ-C2',
      confirmedWith: 'T-32',
      executedBy: STAFF,
    };
    const before = await everywhere();
    // Past the parser too: the command itself refuses a sixth and an empty list.
    expect(
      await refusal(() =>
        licenceContact(pool, directory(), {
          ...args,
          emails: [...five, 'f@example.com'],
          removedOnRequest: false,
        }),
      ),
    ).toMatch(/at most 5 licence contacts/);
    expect(
      await refusal(() =>
        licenceContact(pool, directory(), { ...args, emails: [], removedOnRequest: false }),
      ),
    ).toMatch(/--removed-on-request/);
    expect(
      await refusal(() =>
        licenceContact(pool, directory(), {
          ...args,
          emails: ['a@example.com', 'a@example.com'],
          removedOnRequest: false,
        }),
      ),
    ).toMatch(/given twice/);
    // The organisation named by a wrong name: refused as every licence command refuses it.
    const wrong = await cli(setLine(org, `${name} Pty`, 'a@example.com'));
    expect(wrong.code).toBe(1);
    expect(wrong.err.join('\n')).toMatch(/the organisation id and name do not match/);
    expect(await everywhere()).toEqual(before);

    const removed = await cli(setLine(org, name, '', ['--removed-on-request']));
    expect(removed.code).toBe(0);
    expect(await contacts(org.orgId)).toEqual([]);
    expect((await audits(org.orgId, 'org.licence_contact_set')).at(-1)).toEqual(
      systemRow('organization', org.orgId, {
        before: 5,
        after: 0,
        requestRef: 'REQ-C1',
        confirmedWith: 'T-31',
        executedBy: STAFF,
      }),
    );
    expect(removed.out.at(-1)).toBe(
      'The organisation has no licence contact now: it gets no new licence notices; a hold already announced still starts on its day; where the daily staff e-mail is switched on, it names this customer once a licence has started, until a contact is recorded.',
    );
    const again = await cli(setLine(org, name, '', ['--removed-on-request']));
    expect(again.out.at(-1)).toMatch(/it already has no licence contact; nothing changed\.$/);
    expect(await audits(org.orgId, 'org.licence_contact_set')).toHaveLength(2);
  });

  it('two licence-contact runs at once on one organisation: the second waits for the first, then replaces its list, never more than five', async () => {
    const { org, name } = await bareOrg('Contacts race');
    const run = (emails: readonly string[], requestRef: string) => ({
      orgId: org.orgId,
      orgName: name,
      emails: [...emails],
      removedOnRequest: false,
      requestRef,
      confirmedWith: 'T-33',
      executedBy: STAFF,
    });
    // Three each: six together, one more than an organisation may have.
    const first = ['a', 'b', 'c'].map((n) => `${n}@example.com`);
    const second = ['d', 'e', 'f'].map((n) => `${n}@example.com`);
    // Two runs as two processes, each on its own provisioning connection. The first is held at
    // its insert, after it locked the organisation's row and deleted, until the second waits for
    // that lock: without the lock the second would read no list, add its three, and both commit.
    const secondPool = await connectMigrator(process.env['TEST_DATABASE_MIGRATOR_URL'] ?? '', {
      applicationName: 'tinnox-provision',
    });
    let atInsert: () => void = () => undefined;
    let goOn: () => void = () => undefined;
    const reachedInsert = new Promise<void>((resolve) => {
      atInsert = resolve;
    });
    const released = new Promise<void>((resolve) => {
      goOn = resolve;
    });
    const held = intercepted(pool, async (text) => {
      if (!text.includes('INSERT INTO licence_contact')) return;
      atInsert();
      await released;
    });
    let outcomes: PromiseSettledResult<Awaited<ReturnType<typeof licenceContact>>>[];
    try {
      // A run that ends before its insert opens the gate: the case then fails below, not hangs.
      const one = licenceContact(held, directory(), run(first, 'REQ-R1')).finally(goOn);
      await Promise.race([reachedInsert, one.catch(() => undefined)]);
      let twoEnded = false;
      const two = licenceContact(secondPool, directory(), run(second, 'REQ-R2')).finally(() => {
        twoEnded = true;
      });
      try {
        const deadline = Date.now() + 15_000;
        for (;;) {
          const ended = twoEnded;
          const waiting = await administrator(
            `SELECT 1 FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock'
                AND query LIKE 'SELECT id FROM organization WHERE id = app_org_id() FOR NO KEY UPDATE%'`,
          );
          if (waiting.length > 0) break;
          if (ended) throw new Error('the second run ended without waiting for the first');
          if (Date.now() > deadline) throw new Error('the second run did not wait within 15 s');
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      } finally {
        goOn();
      }
      outcomes = await Promise.allSettled([one, two]);
    } finally {
      goOn();
      await secondPool.end();
    }
    expect(outcomes.map((outcome) => outcome.status)).toEqual(['fulfilled', 'fulfilled']);

    // The second read the first's commit: it removed those three and left its own.
    expect((await contacts(org.orgId)).map((c) => c.email)).toEqual(second);
    expect(await audits(org.orgId, 'org.licence_contact_set')).toEqual([
      systemRow('organization', org.orgId, {
        before: 0,
        after: 3,
        requestRef: 'REQ-R1',
        confirmedWith: 'T-33',
        executedBy: STAFF,
      }),
      systemRow('organization', org.orgId, {
        before: 3,
        after: 3,
        requestRef: 'REQ-R2',
        confirmedWith: 'T-33',
        executedBy: STAFF,
      }),
    ]);
  });

  it('licence-grant refuses, writing nothing, an organisation with no contact unless --contact names one; with it, the licence and the list are one change', async () => {
    const { org, name } = await bareOrg('Contacts grant');
    const before = await everywhere();
    expect(await refusal(() => licenceGrant(pool, directory(), licenceArgs(org, name)))).toMatch(
      /^the organisation has no licence contact, and a licence is never recorded without one/,
    );
    expect(
      await refusal(() =>
        licenceGrant(pool, directory(), {
          orgId: org.orgId,
          orgName: name,
          plan: 'essential',
          screens: 2,
          trial: 7,
          requestRef: 'REQ-C3',
          executedBy: STAFF,
          contacts: null,
        }),
      ),
    ).toMatch(/no licence contact/);
    expect(await everywhere()).toEqual(before);

    const granted = await licenceGrant(pool, directory(), {
      ...licenceArgs(org, name),
      contacts: { emails: ['ops@example.com', 'billing@example.com'], confirmedWith: 'T-33' },
    });
    expect(granted.written).toBe(true);
    expect(await everywhere()).toEqual({
      ...before,
      audit: before.audit + 2,
      licences: before.licences + 1,
      contacts: before.contacts + 2,
    });
    expect(await audits(org.orgId, 'org.licence_contact_set')).toEqual([
      systemRow('organization', org.orgId, {
        before: 0,
        after: 2,
        requestRef: 'REQ-L1',
        confirmedWith: 'T-33',
        executedBy: STAFF,
      }),
    ]);
    expect(granted.lines).toContain(
      'Licence contacts: 0 before, 2 now (0 kept as they were, 2 added unconfirmed, 0 removed).',
    );

    // Now it has contacts: a licence without --contact keeps them, with its one audit row.
    const stored = await contacts(org.orgId);
    const next = await licenceGrant(pool, directory(), {
      ...licenceArgs(org, name),
      requestRef: 'REQ-C4',
    });
    expect(next.written).toBe(true);
    expect(await contacts(org.orgId)).toEqual(stored);
    expect(await audits(org.orgId, 'org.licence_contact_set')).toHaveLength(1);
    expect(await audits(org.orgId, 'org.licence_grant')).toHaveLength(2);

    // With --contact the list is replaced whole, in the same change as the licence.
    const renewed = {
      emails: ['billing@example.com', 'renewals@example.com'],
      confirmedWith: 'T-35',
    };
    const replaced = await licenceGrant(pool, directory(), {
      ...licenceArgs(org, name),
      requestRef: 'REQ-C7',
      contacts: renewed,
    });
    expect(replaced.lines).toContain(
      'Licence contacts: 2 before, 2 now (1 kept as they were, 1 added unconfirmed, 1 removed).',
    );
    const now = await contacts(org.orgId);
    expect(now.map((contact) => contact.email)).toEqual(renewed.emails);
    expect((await audits(org.orgId, 'org.licence_contact_set')).at(-1)).toEqual(
      systemRow('organization', org.orgId, {
        before: 2,
        after: 2,
        requestRef: 'REQ-C7',
        confirmedWith: 'T-35',
        executedBy: STAFF,
      }),
    );
    // The same list again: the licence is written, and no second row about the contacts.
    const same = await licenceGrant(pool, directory(), {
      ...licenceArgs(org, name),
      requestRef: 'REQ-C8',
      contacts: renewed,
    });
    expect(same.written).toBe(true);
    expect(same.lines[1]).toBe(
      'The licence contacts are already these 2; this run wrote nothing about them.',
    );
    expect(await contacts(org.orgId)).toEqual(now);
    expect(await audits(org.orgId, 'org.licence_contact_set')).toHaveLength(2);
    expect(await audits(org.orgId, 'org.licence_grant')).toHaveLength(4);
  });

  it('a failure in the contact part leaves no licence: licence-grant and org-create commit the licence and its contacts together or not at all', async () => {
    const { org, name } = await bareOrg('Contacts fail grant');
    const before = await everywhere();
    // An address the parser would have lower-cased: licence_contact_email_shape (0035) refuses it.
    const unlowered: ContactsGiven = { emails: ['Upper@example.com'], confirmedWith: 'T-34' };
    await expect(
      licenceGrant(pool, directory(), { ...licenceArgs(org, name), contacts: unlowered }),
    ).rejects.toThrow(/licence_contact_email_shape/);
    expect(await licences(org.orgId)).toEqual([]);
    expect(await everywhere()).toEqual(before);

    const orgName = `Contacts fail create ${randomUUID().slice(0, 8)}`;
    await expect(
      orgCreate(pool, directory({ uma: account('uma@example.com') }), {
        orgName,
        timezone: 'UTC',
        siteName: 'Main site',
        owners: [{ username: 'uma', name: 'Uma Example' }],
        requestRef: 'REQ-C5',
        executedBy: STAFF,
        licence: { plan: 'essential', screens: 2, trial: 7 },
        contacts: unlowered,
      }),
    ).rejects.toThrow(/licence_contact_email_shape/);
    expect(await organisationsNamed(orgName)).toBe(0);
    expect(await everywhere()).toEqual(before);
  });

  it('org-create refuses a licence or a trial with no contact before it reads the identity provider', async () => {
    const orgName = `Contacts none ${randomUUID().slice(0, 8)}`;
    const idp = directory({ vic: account('vic@example.com') });
    const base = {
      orgName,
      timezone: 'UTC',
      siteName: 'Main site',
      owners: [{ username: 'vic', name: 'Vic Example' }],
      requestRef: 'REQ-C6',
      executedBy: STAFF,
    };
    const before = await everywhere();
    expect(
      await refusal(() =>
        orgCreate(pool, idp, {
          ...base,
          licence: { plan: 'essential', screens: 2, trial: 7 },
          contacts: null,
        }),
      ),
    ).toMatch(/at least one licence contact/);
    expect(
      await refusal(() =>
        orgCreate(pool, idp, {
          ...base,
          licence: {
            plan: 'essential',
            screens: 2,
            from: null,
            until: sydneyDay(90),
            reason: 'pilot',
          },
          contacts: { emails: [], confirmedWith: 'T-35' },
        }),
      ),
    ).toMatch(/at least one licence contact/);
    expect(idp.reads).toBe(0);
    expect(await organisationsNamed(orgName)).toBe(0);
    expect(await everywhere()).toEqual(before);
  });
});
