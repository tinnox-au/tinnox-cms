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
  LicenceEndAuditDetailSchema,
  LicenceGrantAuditDetailSchema,
  inviteReference,
} from '@tinnox/contracts';
import { settle, unaudited, type OrgId } from '@tinnox/db';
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
  removeAuditFault,
  testOrgId,
  waitForLockWaiters,
  whileAuditFails,
  withOrg,
  withoutOrg,
  wrappedMigratorPool,
} from '@tinnox/db/testing';
import { endOfSydneyDay, startOfSydneyDay, sydneyDateOf } from '@tinnox/domain';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { IdpAccount, IdpDirectory } from '../../scripts/lib/idp.ts';
import {
  READ_ONLY_PROVISION_COMMANDS,
  RefusedError,
  parseInvocation,
  type ContactsGiven,
  type LicenceEndArgs,
  type LicenceGrantArgs,
  type ProvisionCommand,
} from '../../scripts/lib/provision-args.ts';
import { drawLicenceNumber } from '../../scripts/lib/licence-records.ts';
import {
  LicenceDiffersError,
  PROVISION_COMMANDS,
  fulfil,
  licenceContact,
  licenceEnd,
  licenceGrant,
  mfaReset,
  orgCreate,
  pending,
  provisionStatement,
  reportEnd,
  restoreOwner,
  runInvocation,
  setName,
  type ProvisionAuditAction,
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
  /** How many rows the whole database holds of the two tables a licence command may write. */
  async function everywhere(): Promise<{ audit: number; licences: number }> {
    const [row] = await administrator<{ audit: number; licences: number }>(
      `SELECT (SELECT count(*)::int FROM public.audit_event) AS audit,
              (SELECT count(*)::int FROM public.licence_grant) AS licences`,
    );
    if (row === undefined) throw new Error('no count');
    return row;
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
    // Between this run's look for the reference and its insert, another run commits the same
    // licence: the insert then skips, and the run answers what the other wrote.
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

  it('[B26.7] two licence-grant --trial runs at once write one trial with one audit row; the other is refused: already has a trial', async () => {
    const { org, name } = await newOrg('Trial race');
    const refs = ['REQ-T1', 'REQ-T2'] as const;
    const trialArgs = (requestRef: string): LicenceGrantArgs => ({
      orgId: org.orgId,
      orgName: name,
      plan: 'professional',
      screens: 3,
      trial: 7,
      requestRef,
      executedBy: STAFF,
      contacts: null,
    });
    // Two runs as two processes: each on its own provisioning connection (a pool holds one), and
    // each held at its insert until both are there. So both have looked inside the organisation
    // (no such request reference, no trial, a try-out) before either writes, and neither has
    // committed: only licence_grant_one_trial (0029) is left to part them.
    const secondPool = await connectMigrator(process.env['TEST_DATABASE_MIGRATOR_URL'] ?? '', {
      applicationName: 'tinnox-provision',
    });
    let atInsert = 0;
    let open: () => void = () => undefined;
    const both = new Promise<void>((resolve) => {
      open = resolve;
    });
    const held = (real: MigratorPool) =>
      intercepted(real, async (text) => {
        if (!text.includes('INSERT INTO licence_grant')) return;
        atInsert += 1;
        if (atInsert === 2) open();
        await both;
      });
    const before = await everywhere();
    let outcomes: PromiseSettledResult<Awaited<ReturnType<typeof licenceGrant>>>[];
    try {
      // A run that ends before its insert opens the gate: the case then fails below, not hangs.
      outcomes = await Promise.allSettled(
        [held(pool), held(secondPool)].map((racing, index) =>
          licenceGrant(racing, directory(), trialArgs(refs[index] ?? '')).finally(open),
        ),
      );
    } finally {
      await secondPool.end();
    }
    expect(atInsert).toBe(2);
    const winner = outcomes.findIndex((outcome) => outcome.status === 'fulfilled');
    const [won, lost] = [outcomes[winner], outcomes[1 - winner]];
    if (won?.status !== 'fulfilled' || lost?.status !== 'rejected') {
      throw new Error(`not one written and one refused: ${JSON.stringify(outcomes)}`);
    }
    expect(won.value.written).toBe(true);
    // Refused, never a fault and never "no free licence number": the other run's trial is named.
    expect(lost.reason).toBeInstanceOf(RefusedError);
    expect((lost.reason as Error).message).toMatch(
      new RegExp(
        `^the organisation already has a trial, licence ${won.value.licenceNumber} \\(professional, 3 screens, .* reason trial\\): .*nothing was written`,
      ),
    );

    // Exactly one trial, the winner's, and exactly one audit row, its own: nothing else anywhere.
    const [trial, ...more] = await licences(org.orgId);
    expect(more).toEqual([]);
    expect(trial).toMatchObject({
      org_id: org.orgId,
      licence_number: won.value.licenceNumber,
      plan: 'professional',
      screens: 3,
      reason: 'trial',
      request_ref: refs[winner],
      created_by: STAFF,
    });
    expect(await audits(org.orgId, 'org.licence_grant')).toEqual([
      systemRow('organization', org.orgId, {
        licenceNumber: won.value.licenceNumber,
        plan: 'professional',
        screens: 3,
        startsAt: trial?.starts_at.toISOString(),
        endsAt: trial?.ends_at.toISOString(),
        reason: 'trial',
        requestRef: refs[winner],
        executedBy: STAFF,
      }),
    ]);
    expect(await everywhere()).toEqual({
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
    expect(await everywhere()).toEqual({ audit: before.audit + 1, licences: before.licences + 1 });
    // The report marks the row as a trial, and the organisation is active on it.
    expect(out[2]).toMatch(
      new RegExp(`^  ${trial?.licence_number ?? ''}  professional  trial  3 screens  current  `),
    );
    expect(out[3]).toMatch(/^State: active, limit 3 screens, active until /);

    // The same request reference again: already written, nothing changes.
    const again = await licenceGrant(pool, directory(), trialOf(org, name, 'Q-2027-001'));
    expect(again.written).toBe(false);
    expect(await everywhere()).toEqual({ audit: before.audit + 1, licences: before.licences + 1 });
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
    expect(ended).toEqual({ audit: second.audit + 1, licences: second.licences });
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
    // As the race above: two connections, each held at its insert until both are there, so the
    // second insert meets both the request reference and licence_grant_one_trial. The request
    // reference is judged first: a repeat, not a second trial.
    const secondPool = await connectMigrator(process.env['TEST_DATABASE_MIGRATOR_URL'] ?? '', {
      applicationName: 'tinnox-provision',
    });
    let atInsert = 0;
    let open: () => void = () => undefined;
    const both = new Promise<void>((resolve) => {
      open = resolve;
    });
    const held = (real: MigratorPool) =>
      intercepted(real, async (text) => {
        if (!text.includes('INSERT INTO licence_grant')) return;
        atInsert += 1;
        if (atInsert === 2) open();
        await both;
      });
    const before = await everywhere();
    let outcomes: PromiseSettledResult<Awaited<ReturnType<typeof licenceGrant>>>[];
    try {
      outcomes = await Promise.allSettled(
        [held(pool), held(secondPool)].map((racing) =>
          licenceGrant(racing, directory(), trialOf(org, name, 'REQ-TS1')).finally(open),
        ),
      );
    } finally {
      await secondPool.end();
    }
    expect(atInsert).toBe(2);
    // Both answer; neither is refused.
    const written = outcomes.map((outcome) =>
      outcome.status === 'fulfilled' ? outcome.value.written : `refused: ${String(outcome.reason)}`,
    );
    expect(written.sort()).toEqual([false, true]);
    expect(await licences(org.orgId)).toHaveLength(1);
    expect(await audits(org.orgId, 'org.licence_grant')).toHaveLength(1);
    expect(await everywhere()).toEqual({ audit: before.audit + 1, licences: before.licences + 1 });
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
    expect(await everywhere()).toEqual({ audit: before.audit + 1, licences: before.licences });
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
});

// Licence contacts (docs/licence-email-phase-design.md section 3.1; slice E3): licence-contact,
// and --contact on the commands that write a licence, which never leave an organisation without
// a contact.
describe('provision-member licence contacts', () => {
  /** How many rows the whole database holds of the three tables these commands may write. */
  async function totals(): Promise<{ audit: number; licences: number; contacts: number }> {
    const [row] = await administrator<{ audit: number; licences: number; contacts: number }>(
      `SELECT (SELECT count(*)::int FROM public.audit_event) AS audit,
              (SELECT count(*)::int FROM public.licence_grant) AS licences,
              (SELECT count(*)::int FROM public.licence_contact) AS contacts`,
    );
    if (row === undefined) throw new Error('no count');
    return row;
  }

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

  /** Confirms a contact as the confirmation link will (slice E4): a link out, then opened. */
  async function confirm(orgId: OrgId, email: string): Promise<void> {
    await withOrg(pool, orgId, async (tx) => {
      await tx.query(
        `UPDATE licence_contact
         SET confirm_token_hash = $2, confirm_expires_at = now() + interval '14 days', confirm_links = 1
         WHERE org_id = app_org_id() AND email = $1`,
        [email, randomBytes(32)],
      );
      await tx.query(
        `UPDATE licence_contact
         SET confirmed_at = now(), confirm_token_hash = NULL, confirm_expires_at = NULL
         WHERE org_id = app_org_id() AND email = $1`,
        [email],
      );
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
    const before = await totals();
    const stored = await contacts(org.orgId);
    const repeat = await cli(setLine(org, name, 'B@example.com,a@example.com'));
    expect(repeat.code).toBe(0);
    expect(repeat.out.at(-1)).toMatch(
      /its licence contacts are already these 2; nothing changed\.$/,
    );
    expect(await totals()).toEqual(before);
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
    const before = await totals();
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
    expect(await totals()).toEqual(before);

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
    const before = await totals();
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
    expect(await totals()).toEqual(before);

    const granted = await licenceGrant(pool, directory(), {
      ...licenceArgs(org, name),
      contacts: { emails: ['ops@example.com', 'billing@example.com'], confirmedWith: 'T-33' },
    });
    expect(granted.written).toBe(true);
    expect(await totals()).toEqual({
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
    const before = await totals();
    // An address the parser would have lower-cased: licence_contact_email_shape (0035) refuses it.
    const unlowered: ContactsGiven = { emails: ['Upper@example.com'], confirmedWith: 'T-34' };
    await expect(
      licenceGrant(pool, directory(), { ...licenceArgs(org, name), contacts: unlowered }),
    ).rejects.toThrow(/licence_contact_email_shape/);
    expect(await licences(org.orgId)).toEqual([]);
    expect(await totals()).toEqual(before);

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
    expect(await totals()).toEqual(before);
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
    const before = await totals();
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
    expect(await totals()).toEqual(before);
  });
});
