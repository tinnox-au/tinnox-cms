/**
 * TR-03.4: a member is the identity provider's subject (`sub`), never an e-mail address. The
 * e-mail address is read once, by provisioning, to match an invite to an account
 * (scripts/lib/provision.ts `fulfil`); after that the membership row holds the subject alone
 * (membership.oidc_sub) and sign-in looks the member up by the verified ID token's subject
 * (sec.session_create). These cases drive both ends as they run: `fulfil` with a fake
 * identity-provider reader whose accounts are Cognito- and Keycloak-shaped (a subject, an e-mail
 * address, enabled), and the real sign-in callback with a stand-in provider that answers with a
 * subject, as the verified ID token does.
 *
 * What they show: an account whose e-mail address changes keeps its membership; two accounts that
 * swap addresses keep their own access; a new account that reuses a former address gets nothing.
 * The first two hold because nothing after `fulfil` reads an e-mail address at all, so the last
 * case of the describe pins that: the verified identity has no e-mail field, and neither the
 * membership nor the session table has an e-mail column. The change of address at the provider
 * in those two cases is the scenario, not what makes them pass.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { connectMigrator, type MigratorPool } from '@tinnox/db/migrate';
import { withOrg } from '@tinnox/db/testing';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, expectTypeOf, it } from 'vitest';
import type { IdentityProvider } from '@tinnox/api/test-support';
import type { IdpAccount, IdpDirectory } from '../../scripts/lib/idp.ts';
import { RefusedError, fulfil } from '../../scripts/lib/provision.ts';
import { createOrg, migratorUrl, startTestApp, type TestApp, type TestOrg } from './support.ts';

const STAFF = 'sam.staff';

let t: TestApp;
let pool: MigratorPool;
/** The subject the stand-in provider answers the next sign-in with. */
let signingIn = '';
let lastState = '';

const provider: IdentityProvider = {
  beginLogin: () => {
    lastState = randomUUID();
    return Promise.resolve({
      state: lastState,
      nonce: randomBytes(32).toString('base64url'),
      codeVerifier: randomBytes(32).toString('base64url'),
      url: `https://id.example/sign-in?state=${lastState}`,
    });
  },
  // A verified identity carries the subject and the MFA claims; no e-mail address reaches the API.
  completeLogin: () =>
    Promise.resolve({ sub: signingIn, acr: null, amr: [], idToken: null, authTime: null }),
  endSessionUrl: () => Promise.resolve(null),
  check: () => Promise.resolve(true),
};

beforeAll(async () => {
  t = await startTestApp({}, 1000, { identityProvider: provider });
  pool = await connectMigrator(migratorUrl(), { applicationName: 'tinnox-provision' });
});
afterAll(async () => {
  await pool.end();
  await t.close();
});

/**
 * The identity provider's accounts by username, which a test changes as an administrator of the
 * provider would. In Keycloak the subject is the user id; in a Cognito user pool it is the `sub`
 * attribute, and the username is the e-mail address the account was made with.
 */
function directory(): IdpDirectory & { accounts: Map<string, IdpAccount> } {
  const accounts = new Map<string, IdpAccount>();
  return {
    accounts,
    findByUsername: (username) => Promise.resolve(accounts.get(username.toLowerCase()) ?? null),
  };
}

const subject = (): string => `identity-test-${randomUUID()}`;

/** An invite in `org` for `email`, made as the member who owns the organisation. */
async function invite(
  org: TestOrg,
  email: string,
  role: 'admin' | 'editor' | 'viewer',
): Promise<string> {
  return withOrg(pool, org.orgId, async (tx) => {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO member_invite (org_id, role, name, email, invited_by, expires_at)
       VALUES (app_org_id(), $1, $2, $3, $4, now() + interval '7 days') RETURNING id`,
      [role, `Invitee ${randomUUID().slice(0, 8)}`, email, org.membershipId],
    );
    const id = rows[0]?.id;
    if (id === undefined) throw new Error('no invite');
    return id;
  });
}

/** The whole sign-in as the browser makes it: login, the provider's redirect back, the session. */
async function signInAs(sub: string): Promise<{
  readonly location: string;
  readonly session: Record<string, unknown>;
}> {
  signingIn = sub;
  const begin = await fetch(`${t.url}/api/auth/login`, { redirect: 'manual' });
  const preAuth = cookieOf(begin, t.config.loginCookieName);
  if (begin.status !== 303 || preAuth === null) throw new Error('sign-in did not begin');
  const callback = await fetch(`${t.url}/api/auth/callback?code=test&state=${lastState}`, {
    redirect: 'manual',
    headers: { cookie: `${t.config.loginCookieName}=${preAuth}` },
  });
  expect(callback.status).toBe(303);
  const location = new URL(callback.headers.get('location') ?? '', t.config.portalOrigin);
  const sessionCookie = cookieOf(callback, t.config.sessionCookieName) ?? '';
  const response = await fetch(`${t.url}/api/session`, {
    headers:
      sessionCookie === '' ? {} : { cookie: `${t.config.sessionCookieName}=${sessionCookie}` },
  });
  return {
    location: `${location.pathname}${location.search}`,
    session: (await response.json()) as Record<string, unknown>,
  };
}

function cookieOf(response: Response, name: string): string | null {
  for (const line of response.headers.getSetCookie()) {
    const [pair = ''] = line.split(';');
    const at = pair.indexOf('=');
    if (pair.slice(0, at) === name) return pair.slice(at + 1);
  }
  return null;
}

/** Where the subject is a member, in every organisation (read as the owner of sec.*). */
async function membershipsOf(sub: string): Promise<{ org_id: string; role: string }[]> {
  const client = new pg.Client({ connectionString: migratorUrl() });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE tinnox_definer');
    const { rows } = await client.query<{ org_id: string; role: string }>(
      'SELECT org_id, role FROM public.membership WHERE oidc_sub = $1 ORDER BY org_id',
      [sub],
    );
    await client.query('COMMIT');
    return rows;
  } finally {
    await client.end();
  }
}

const signedInAs = (org: TestOrg, membershipId: string, role: string) => ({
  authenticated: true,
  user: expect.objectContaining({ membershipId, role }) as unknown,
  organization: expect.objectContaining({ id: org.orgId }) as unknown,
});

describe('a member is the identity provider subject, not the e-mail address (TR-03.4)', () => {
  it('keeps the same membership when the account changes its e-mail address', async () => {
    const org = await createOrg('Identity: e-mail change');
    const idp = directory();
    const robin = { subject: subject(), email: 'robin.before@example.com', enabled: true };
    idp.accounts.set('robin', robin);
    const added = await fulfil(pool, idp, {
      inviteId: await invite(org, robin.email, 'editor'),
      username: 'robin',
      confirmedWith: 'TICKET-1',
      executedBy: STAFF,
    });

    // The provider's administrator changes the address; the subject stays.
    idp.accounts.set('robin', { ...robin, email: 'robin.after@example.net' });

    const after = await signInAs(robin.subject);
    expect(after.location).toBe('/');
    expect(after.session).toMatchObject(signedInAs(org, added.membershipId, 'editor'));
    expect(await membershipsOf(robin.subject)).toEqual([{ org_id: org.orgId, role: 'editor' }]);
  });

  it('two accounts that swap e-mail addresses keep their own access', async () => {
    const editors = await createOrg('Identity: swap, editors');
    const viewers = await createOrg('Identity: swap, viewers');
    const idp = directory();
    const alex = { subject: subject(), email: 'alex@example.com', enabled: true };
    const blair = { subject: subject(), email: 'blair@example.com', enabled: true };
    idp.accounts.set('alex', alex);
    idp.accounts.set('blair', blair);
    const alexMember = await fulfil(pool, idp, {
      inviteId: await invite(editors, alex.email, 'editor'),
      username: 'alex',
      confirmedWith: 'TICKET-2',
      executedBy: STAFF,
    });
    const blairMember = await fulfil(pool, idp, {
      inviteId: await invite(viewers, blair.email, 'viewer'),
      username: 'blair',
      confirmedWith: 'TICKET-3',
      executedBy: STAFF,
    });

    // The two accounts swap addresses at the provider.
    idp.accounts.set('alex', { ...alex, email: blair.email });
    idp.accounts.set('blair', { ...blair, email: alex.email });

    expect((await signInAs(alex.subject)).session).toMatchObject(
      signedInAs(editors, alexMember.membershipId, 'editor'),
    );
    expect((await signInAs(blair.subject)).session).toMatchObject(
      signedInAs(viewers, blairMember.membershipId, 'viewer'),
    );
    expect(await membershipsOf(alex.subject)).toEqual([{ org_id: editors.orgId, role: 'editor' }]);
    expect(await membershipsOf(blair.subject)).toEqual([{ org_id: viewers.orgId, role: 'viewer' }]);
  });

  it('a new account that reuses a former e-mail address gets nothing', async () => {
    const org = await createOrg('Identity: reused address');
    const idp = directory();
    const before = { subject: subject(), email: 'casey@example.com', enabled: true };
    idp.accounts.set('casey', before);
    const inviteId = await invite(org, before.email, 'admin');
    const added = await fulfil(pool, idp, {
      inviteId,
      username: 'casey',
      confirmedWith: 'TICKET-4',
      executedBy: STAFF,
    });

    // The old account is deleted at the provider, and a new one is made with the same address
    // (and, in a Cognito user pool, the same username). It has a new subject.
    const reused = { subject: subject(), email: before.email, enabled: true };
    idp.accounts.set('casey', reused);

    const attempt = await signInAs(reused.subject);
    expect(attempt.location).toBe('/?authError=no_membership');
    expect(attempt.session).toEqual({ authenticated: false });
    expect(await membershipsOf(reused.subject)).toEqual([]);
    // The former member's row is untouched: still the old subject's, with its role.
    expect(await membershipsOf(before.subject)).toEqual([{ org_id: org.orgId, role: 'admin' }]);
    expect((await signInAs(before.subject)).session).toMatchObject(
      signedInAs(org, added.membershipId, 'admin'),
    );
    // Nor can the new account take the old invite again: it was fulfilled and its address deleted.
    const again = await fulfil(pool, idp, {
      inviteId,
      username: 'casey',
      confirmedWith: 'TICKET-5',
      executedBy: STAFF,
    }).catch((error: unknown) => error);
    expect(again).toBeInstanceOf(RefusedError);
    expect(await membershipsOf(reused.subject)).toEqual([]);
  });

  it('keeps no e-mail address anywhere sign-in reads', async () => {
    // The identity the provider's verified ID token gives the callback: a subject and MFA claims.
    expectTypeOf<keyof Awaited<ReturnType<IdentityProvider['completeLogin']>>>().toEqualTypeOf<
      'sub' | 'acr' | 'amr' | 'idToken' | 'authTime'
    >();
    const client = new pg.Client({ connectionString: migratorUrl() });
    await client.connect();
    try {
      const { rows } = await client.query<{ table_name: string; column_name: string }>(
        `SELECT table_name, column_name FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name IN ('membership', 'session')
          ORDER BY table_name, column_name`,
      );
      const tables = new Set(rows.map((row) => row.table_name));
      expect(tables).toEqual(new Set(['membership', 'session']));
      expect(rows.filter((row) => /mail/i.test(row.column_name))).toEqual([]);
      expect(rows).toContainEqual({ table_name: 'membership', column_name: 'oidc_sub' });
    } finally {
      await client.end();
    }
  });
});
