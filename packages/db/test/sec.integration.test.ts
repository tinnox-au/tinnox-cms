/**
 * The SECURITY DEFINER functions in schema `sec`, called as the runtime role
 * tinnox_app through the typed wrappers: sessions, login state, pairing
 * (expiry, single use, concurrent claims, attempt limits), the count of screens
 * that use a licence and which screens they are, device tokens, and the public address of a
 * wayfinding map.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  auditStandalone,
  deviceByRegistrationId,
  deviceByTokenHash,
  heartbeatLogPurge,
  loginStatePut,
  loginStateTake,
  anyOf,
  MEDIA_PROCESSING_JOBS_CAP,
  mediaProcessingJobs,
  membershipByOidcSub,
  pairingCancelClaims,
  pairingClaim,
  pairingComplete,
  playRecordPurge,
  playTotalPurge,
  pairingCreate,
  pairingPoll,
  poolAsTx,
  readOrg,
  revokeDisplayPlayer,
  screensInUse,
  displaysInUse,
  sessionByIdHash,
  sessionCreate,
  sessionPurgeExpired,
  sessionRevoke,
  sessionRevokeUnaudited,
  sha256,
  softDeleteDisplay,
  wayfindingLinkByTokenHash,
  withCountedLimit,
  type Autocommit,
  type OrgTx,
} from '../src/index.ts';
import {
  auditScoped,
  auditUnscoped,
  heldTransactions,
  withOrg,
  withoutOrg,
  type Pool,
  databaseOn,
} from '../src/testing.ts';
import {
  appPool,
  asDefiner,
  asSuperuser,
  createOrg,
  hash,
  inTx,
  migratorClient,
  pairingCode,
  PG,
  pgCode,
  backendPid,
  twoTransactions,
  waitForLockWaiters,
  withNoOrgSet,
  type TestOrg,
} from './support.ts';

let pool: Pool;
let db: Autocommit;
let migrator: pg.Client;
let a: TestOrg;
let b: TestOrg;

beforeAll(async () => {
  pool = appPool('calls the sec.* functions directly, as the runtime role', 8);
  db = poolAsTx(databaseOn(pool));
  migrator = await migratorClient();
  a = await createOrg(migrator, 'Sec A');
  b = await createOrg(migrator, 'Sec B');
});
afterAll(async () => {
  await pool.end();
  await migrator.end();
});

const limits = { ttlSeconds: 600, maxSessionsPerClient: 10, windowSeconds: 600 };
const claimLimits = { maxFailures: 5, windowSeconds: 600 };

async function newPairing(clientKey = `client-${randomUUID()}`) {
  const pollingTokenHash = hash();
  const code = pairingCode();
  const created = await inTx(pool, (tx) =>
    pairingCreate(tx, { code, pollingTokenHash, clientKey, ...limits }),
  );
  if (created.outcome !== 'created') throw new Error(`pairing not created: ${created.outcome}`);
  return { code, pollingTokenHash, pairingId: created.pairingId, expiresAt: created.expiresAt };
}
const claim = (org: TestOrg, code: string, displayId = org.displayId) =>
  withOrg(pool, org.orgId, (tx) =>
    pairingClaim(tx, { code, displayId, membershipId: org.membershipId, ...claimLimits }),
  );
const pollOutcome = async (p: { pairingId: string; pollingTokenHash: Buffer }) =>
  (await inTx(pool, (tx) => pairingPoll(tx, { ...p, maxWrongAttempts: 5 }))).outcome;

/** Adds a second member, an Editor, to an organisation; returns the membership id. */
async function addMember(org: TestOrg): Promise<string> {
  const id = randomUUID();
  await migrator.query('BEGIN');
  await migrator.query("SELECT set_config('app.org_id', $1, true)", [org.orgId]);
  await migrator.query(
    "INSERT INTO membership (id, org_id, oidc_sub, role) VALUES ($1, $2, $3, 'editor')",
    [id, org.orgId, `sec-test-${id}`],
  );
  await migrator.query('COMMIT');
  return id;
}

describe('function hardening', () => {
  it('every sec function is SECURITY DEFINER, owned by tinnox_definer, with a locked search_path, and not executable by PUBLIC', async () => {
    const { rows } = await migrator.query<{
      proname: string;
      prosecdef: boolean;
      owner: string;
      proconfig: string[] | null;
      public_exec: boolean;
      app_exec: boolean;
    }>(
      `SELECT p.proname, p.prosecdef, pg_get_userbyid(p.proowner) AS owner, p.proconfig,
              has_function_privilege('public', p.oid, 'EXECUTE') AS public_exec,
              has_function_privilege('tinnox_app', p.oid, 'EXECUTE') AS app_exec
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'sec' ORDER BY 1`,
    );
    // Which functions exist is held by the register (catalogue/sec-functions.ts), which
    // catalogue.integration.test.ts compares with this schema and which asks for a reason; a
    // count here would be a second edit that asks for none (AG-1.16). This only keeps the loop
    // from passing over nothing.
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r, r.proname).toMatchObject({
        prosecdef: true,
        owner: 'tinnox_definer',
        proconfig: ['search_path=pg_catalog, pg_temp'],
        public_exec: false,
        app_exec: true,
      });
    }
    const role = await migrator.query<{
      rolcanlogin: boolean;
      rolbypassrls: boolean;
      rolsuper: boolean;
    }>("SELECT rolcanlogin, rolbypassrls, rolsuper FROM pg_roles WHERE rolname = 'tinnox_definer'");
    expect(role.rows[0]).toEqual({ rolcanlogin: false, rolbypassrls: true, rolsuper: false });
  });
});

describe('membership and sessions', () => {
  it('maps an OIDC subject to exactly its organisation', async () => {
    expect(await membershipByOidcSub(db, a.oidcSub)).toEqual({
      membershipId: a.membershipId,
      orgId: a.orgId,
      role: 'owner',
      orgName: 'Sec A',
    });
    expect(await membershipByOidcSub(db, 'unknown-subject')).toBeNull();
    expect(await membershipByOidcSub(db, "' OR 1=1 --")).toBeNull();
  });

  it('stores login state once and returns it once', async () => {
    const stateHash = hash();
    await loginStatePut(db, {
      stateHash,
      codeVerifier: 'v'.repeat(43),
      nonce: 'n'.repeat(22),
      returnTo: '/displays',
      ttlSeconds: 300,
    });
    expect(await loginStateTake(db, stateHash)).toEqual({
      codeVerifier: 'v'.repeat(43),
      nonce: 'n'.repeat(22),
      returnTo: '/displays',
    });
    expect(await loginStateTake(db, stateHash)).toBeNull();
    expect(await loginStateTake(db, hash())).toBeNull();
    expect(
      await pgCode(
        loginStatePut(db, {
          stateHash: hash(),
          codeVerifier: 'v'.repeat(43),
          nonce: 'n'.repeat(22),
          returnTo: null,
          ttlSeconds: 5,
        }),
      ),
    ).toBe('22023');
  });

  it('does not return expired login state', async () => {
    const stateHash = hash();
    await loginStatePut(db, {
      stateHash,
      codeVerifier: 'v'.repeat(43),
      nonce: 'n'.repeat(22),
      returnTo: null,
      ttlSeconds: 30,
    });
    // No role the code runs as may update login_state (the definer's UPDATE was revoked by 0019,
    // and the migrator has no BYPASSRLS), so the administrator backdates the row.
    await asSuperuser((admin) =>
      admin.query(
        "UPDATE public.login_state SET expires_at = now() - interval '1 second' WHERE state_hash = $1",
        [stateHash],
      ),
    );
    expect(await loginStateTake(db, stateHash)).toBeNull();
  });

  it('creates a session whose organisation comes from the membership only', async () => {
    const idHash = sha256(`cookie-${randomUUID()}`);
    const created = await inTx(pool, (tx) =>
      sessionCreate(tx, {
        idHash,
        oidcSub: a.oidcSub,
        csrfToken: 'c'.repeat(43),
        ttlSeconds: 3600,
        idToken: 'header.payload.signature',
        authTime: new Date(),
      }),
    );
    expect(created).toMatchObject({
      outcome: 'created',
      membershipId: a.membershipId,
      orgId: a.orgId,
      role: 'owner',
    });
    const found = await sessionByIdHash(db, idHash, 1800);
    expect(found).toMatchObject({
      membershipId: a.membershipId,
      orgId: a.orgId,
      oidcSub: a.oidcSub,
      orgName: 'Sec A',
      csrfToken: 'c'.repeat(43),
      role: 'owner',
    });
    expect(await sessionByIdHash(db, hash(), 1800)).toBeNull();

    const revoked = await inTx(pool, (tx) => sessionRevoke(tx, idHash));
    expect(revoked).toEqual({
      membershipId: a.membershipId,
      orgId: a.orgId,
      idToken: 'header.payload.signature',
    });
    expect(await sessionByIdHash(db, idHash, 1800)).toBeNull();
    expect(await inTx(pool, (tx) => sessionRevoke(tx, idHash))).toBeNull();
  });

  it('[B1.2] refuses a session for a subject with no membership', async () => {
    const idHash = hash();
    expect(
      await inTx(pool, (tx) =>
        sessionCreate(tx, {
          idHash,
          oidcSub: 'no-membership',
          csrfToken: 'c'.repeat(43),
          ttlSeconds: 3600,
          idToken: null,
          authTime: new Date(),
        }),
      ),
    ).toEqual({ outcome: 'no_membership' });
    expect(await sessionByIdHash(db, idHash, 1800)).toBeNull();
  });

  it('[B2.2][S23.2] ends sessions at absolute expiry and after the idle timeout', async () => {
    const asDefiner = async (sql: string, values: unknown[]) => {
      await migrator.query('BEGIN');
      await migrator.query('SET LOCAL ROLE tinnox_definer');
      await migrator.query(sql, values);
      await migrator.query('COMMIT');
    };
    const expired = hash();
    await inTx(pool, (tx) =>
      sessionCreate(tx, {
        idHash: expired,
        oidcSub: a.oidcSub,
        csrfToken: 'c'.repeat(43),
        ttlSeconds: 3600,
        idToken: null,
        authTime: new Date(),
      }),
    );
    await asDefiner(
      "UPDATE public.session SET expires_at = now() - interval '1 second' WHERE id_hash = $1",
      [expired],
    );
    expect(await sessionByIdHash(db, expired, 1800)).toBeNull();

    const idle = hash();
    await inTx(pool, (tx) =>
      sessionCreate(tx, {
        idHash: idle,
        oidcSub: a.oidcSub,
        csrfToken: 'c'.repeat(43),
        ttlSeconds: 3600,
        idToken: null,
        authTime: new Date(),
      }),
    );
    await asDefiner(
      "UPDATE public.session SET last_seen_at = now() - interval '31 minutes' WHERE id_hash = $1",
      [idle],
    );
    expect(await sessionByIdHash(db, idle, 1800)).toBeNull();
    expect(await sessionByIdHash(db, idle, 3600)).not.toBeNull();
  });

  it('[B2.2][S23.2] drops the stored ID token as soon as a session has ended, before the row is purged', async () => {
    const asDefiner = async <R extends object>(sql: string, values: unknown[]): Promise<R[]> => {
      await migrator.query('BEGIN');
      try {
        await migrator.query('SET LOCAL ROLE tinnox_definer');
        const { rows } = await migrator.query<R>(sql, values);
        await migrator.query('COMMIT');
        return rows;
      } catch (error) {
        await migrator.query('ROLLBACK');
        throw error;
      }
    };
    const ended = hash();
    const live = hash();
    for (const idHash of [ended, live]) {
      await inTx(pool, (tx) =>
        sessionCreate(tx, {
          idHash,
          oidcSub: a.oidcSub,
          csrfToken: 'c'.repeat(43),
          ttlSeconds: 3600,
          idToken: 'header.payload.signature',
          authTime: new Date(),
        }),
      );
    }
    await asDefiner(
      "UPDATE public.session SET expires_at = now() - interval '1 second' WHERE id_hash = $1",
      [ended],
    );
    await sessionPurgeExpired(db);
    const rows = await asDefiner<{ id_hash: Buffer; id_token: string | null }>(
      'SELECT id_hash, id_token FROM public.session WHERE id_hash = ANY($1::bytea[])',
      [[ended, live]],
    );
    const tokenOf = (h: Buffer) => rows.find((r) => r.id_hash.equals(h))?.id_token;
    expect(rows.length).toBe(2);
    expect(tokenOf(ended)).toBeNull();
    expect(tokenOf(live)).toBe('header.payload.signature');
  });

  it('rejects out-of-range lifetimes', async () => {
    expect(
      await pgCode(
        inTx(pool, (tx) =>
          sessionCreate(tx, {
            idHash: hash(),
            oidcSub: a.oidcSub,
            csrfToken: 'c'.repeat(43),
            ttlSeconds: 10,
            idToken: null,
            authTime: new Date(),
          }),
        ),
      ),
    ).toBe('22023');
    expect(await pgCode(sessionByIdHash(db, hash(), 1))).toBe('22023');
  });
});

describe('[B5] pairing', () => {
  it('runs the whole flow and hands the device credential over exactly once', async () => {
    const p = await newPairing();
    expect(
      await inTx(pool, (tx) =>
        pairingPoll(tx, {
          pairingId: p.pairingId,
          pollingTokenHash: p.pollingTokenHash,
          maxWrongAttempts: 5,
        }),
      ),
    ).toMatchObject({ outcome: 'pending' });
    // Not claimed yet: nothing to collect.
    expect(
      await inTx(pool, (tx) =>
        pairingComplete(tx, {
          pairingId: p.pairingId,
          pollingTokenHash: p.pollingTokenHash,
          deviceTokenHash: hash(),
        }),
      ),
    ).toEqual({ outcome: 'not_claimable' });

    const claimed = await claim(a, p.code);
    expect(claimed).toMatchObject({
      outcome: 'claimed',
      pairingId: p.pairingId,
      replacedRegistrationId: null,
    });
    expect(
      (
        await inTx(pool, (tx) =>
          pairingPoll(tx, {
            pairingId: p.pairingId,
            pollingTokenHash: p.pollingTokenHash,
            maxWrongAttempts: 5,
          }),
        )
      ).outcome,
    ).toBe('claimed');

    const deviceTokenHash = sha256(`device-${randomUUID()}`);
    const completed = await inTx(pool, (tx) =>
      pairingComplete(tx, {
        pairingId: p.pairingId,
        pollingTokenHash: p.pollingTokenHash,
        deviceTokenHash,
      }),
    );
    expect(completed).toMatchObject({
      outcome: 'completed',
      orgId: a.orgId,
      displayId: a.displayId,
    });
    if (completed.outcome !== 'completed') return;

    expect(
      await inTx(pool, (tx) =>
        pairingComplete(tx, {
          pairingId: p.pairingId,
          pollingTokenHash: p.pollingTokenHash,
          deviceTokenHash: hash(),
        }),
      ),
    ).toEqual({ outcome: 'not_claimable' });
    expect(
      (
        await inTx(pool, (tx) =>
          pairingPoll(tx, {
            pairingId: p.pairingId,
            pollingTokenHash: p.pollingTokenHash,
            maxWrongAttempts: 5,
          }),
        )
      ).outcome,
    ).toBe('completed');
    expect(await deviceByTokenHash(db, deviceTokenHash)).toEqual({
      registrationId: completed.registrationId,
      orgId: a.orgId,
      displayId: a.displayId,
    });
    expect(await deviceByTokenHash(db, hash())).toBeNull();

    // The code is spent.
    expect(await claim(a, p.code)).toEqual({ outcome: 'invalid_code' });
    expect(await claim(b, p.code)).toEqual({ outcome: 'invalid_code' });
  });

  it('lets exactly one of many concurrent claims win', async () => {
    const p = await newPairing();
    // Twelve different operators (so the per-operator guess throttle plays no part) race for one code.
    const racers: TestOrg[] = [];
    for (let i = 0; i < 12; i += 1) racers.push(await createOrg(migrator, `Racer ${i}`));
    const outcomes = await Promise.all(racers.map((org) => claim(org, p.code)));
    expect(outcomes.filter((o) => o.outcome === 'claimed')).toHaveLength(1);
    expect(outcomes.filter((o) => o.outcome === 'invalid_code')).toHaveLength(11);
    const winner = racers[outcomes.findIndex((o) => o.outcome === 'claimed')];
    const done = await inTx(pool, (tx) =>
      pairingComplete(tx, {
        pairingId: p.pairingId,
        pollingTokenHash: p.pollingTokenHash,
        deviceTokenHash: hash(),
      }),
    );
    expect(done).toMatchObject({
      outcome: 'completed',
      orgId: winner?.orgId,
      displayId: winner?.displayId,
    });
  });

  it('lets exactly one of many concurrent completions create a registration', async () => {
    const p = await newPairing();
    const b = await createOrg(migrator, 'Complete race');
    expect((await claim(b, p.code)).outcome).toBe('claimed');
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        inTx(pool, (tx) =>
          pairingComplete(tx, {
            pairingId: p.pairingId,
            pollingTokenHash: p.pollingTokenHash,
            deviceTokenHash: hash(),
          }),
        ),
      ),
    );
    expect(results.filter((r) => r.outcome === 'completed')).toHaveLength(1);
    await withOrg(pool, b.orgId, async (tx) => {
      const active = await tx.query(
        'SELECT 1 FROM player_registration WHERE display_id = $1 AND revoked_at IS NULL',
        [b.displayId],
      );
      expect(active.rowCount).toBe(1);
    });
  });

  it('does not let an expired code be claimed', async () => {
    const a = await createOrg(migrator, 'Expiry');
    const p = await newPairing();
    await migrator.query('BEGIN');
    await migrator.query('SET LOCAL ROLE tinnox_definer');
    await migrator.query(
      "UPDATE public.pairing_session SET expires_at = now() - interval '1 second' WHERE id = $1",
      [p.pairingId],
    );
    await migrator.query('COMMIT');
    expect(await claim(a, p.code)).toEqual({ outcome: 'invalid_code' });
    expect(
      (
        await inTx(pool, (tx) =>
          pairingPoll(tx, {
            pairingId: p.pairingId,
            pollingTokenHash: p.pollingTokenHash,
            maxWrongAttempts: 5,
          }),
        )
      ).outcome,
    ).toBe('expired');
    expect(
      await inTx(pool, (tx) =>
        pairingComplete(tx, {
          pairingId: p.pairingId,
          pollingTokenHash: p.pollingTokenHash,
          deviceTokenHash: hash(),
        }),
      ),
    ).toEqual({ outcome: 'not_claimable' });
  });

  it("cannot claim a code for another organisation's display, and the code stays claimable by its rightful user", async () => {
    const p = await newPairing();
    const a = await createOrg(migrator, 'Cross A');
    const b = await createOrg(migrator, 'Cross B');
    expect(await claim(a, p.code, b.displayId)).toEqual({ outcome: 'display_not_found' });
    expect(await claim(a, p.code, randomUUID())).toEqual({ outcome: 'display_not_found' });
    expect((await claim(b, p.code)).outcome).toBe('claimed');
  });

  it("refuses a claim that uses another organisation's membership or no organisation context", async () => {
    const p = await newPairing();
    const foreignMember = withOrg(pool, a.orgId, (tx) =>
      pairingClaim(tx, {
        code: p.code,
        displayId: a.displayId,
        membershipId: b.membershipId,
        ...claimLimits,
      }),
    );
    expect(await pgCode(foreignMember)).toBe(PG.insufficientPrivilege);
    // pairingClaim takes an OrgTx, so it cannot be called with no organisation any more. The
    // function's own refusal is still what is tested: the same statement, sent raw.
    const noContext = withoutOrg(pool, (tx) =>
      withNoOrgSet(tx).query('SELECT outcome FROM sec.pairing_claim($1, $2, $3, $4, $5)', [
        p.code,
        a.displayId,
        a.membershipId,
        claimLimits.maxFailures,
        claimLimits.windowSeconds,
      ]),
    );
    expect(await pgCode(noContext)).toBe(PG.insufficientPrivilege);
  });

  it('a stolen code is useless without the polling token: wrong tokens lock the session', async () => {
    const p = await newPairing();
    const a = await createOrg(migrator, 'Thief target');
    expect((await claim(a, p.code)).outcome).toBe('claimed');
    const thief = hash();
    expect(
      await inTx(pool, (tx) =>
        pairingComplete(tx, {
          pairingId: p.pairingId,
          pollingTokenHash: thief,
          deviceTokenHash: hash(),
        }),
      ),
    ).toEqual({ outcome: 'not_claimable' });
    for (let i = 0; i < 4; i += 1) {
      expect(
        (
          await inTx(pool, (tx) =>
            pairingPoll(tx, {
              pairingId: p.pairingId,
              pollingTokenHash: thief,
              maxWrongAttempts: 5,
            }),
          )
        ).outcome,
      ).toBe('wrong_token');
    }
    // The attempt that locks the session says so, once, for its audit event (round 3, SCX-04).
    expect(
      (
        await inTx(pool, (tx) =>
          pairingPoll(tx, {
            pairingId: p.pairingId,
            pollingTokenHash: thief,
            maxWrongAttempts: 5,
          }),
        )
      ).outcome,
    ).toBe('wrong_token_locked');
    expect(
      (
        await inTx(pool, (tx) =>
          pairingPoll(tx, {
            pairingId: p.pairingId,
            pollingTokenHash: thief,
            maxWrongAttempts: 5,
          }),
        )
      ).outcome,
    ).toBe('locked');
    // Locked for the rightful player too: it must start a new pairing.
    expect(
      (
        await inTx(pool, (tx) =>
          pairingPoll(tx, {
            pairingId: p.pairingId,
            pollingTokenHash: p.pollingTokenHash,
            maxWrongAttempts: 5,
          }),
        )
      ).outcome,
    ).toBe('locked');
    expect(
      await inTx(pool, (tx) =>
        pairingComplete(tx, {
          pairingId: p.pairingId,
          pollingTokenHash: p.pollingTokenHash,
          deviceTokenHash: hash(),
        }),
      ),
    ).toEqual({ outcome: 'not_claimable' });
    expect(
      (
        await inTx(pool, (tx) =>
          pairingPoll(tx, {
            pairingId: randomUUID(),
            pollingTokenHash: thief,
            maxWrongAttempts: 5,
          }),
        )
      ).outcome,
    ).toBe('not_found');
  });

  it('limits pairing sessions per client within the window', async () => {
    const clientKey = `flood-${randomUUID()}`;
    const results = await Promise.all(
      Array.from({ length: 14 }, () =>
        inTx(pool, (tx) =>
          pairingCreate(tx, {
            code: pairingCode(),
            pollingTokenHash: hash(),
            clientKey,
            ...limits,
          }),
        ),
      ),
    );
    expect(results.filter((r) => r.outcome === 'created')).toHaveLength(10);
    expect(results.filter((r) => r.outcome === 'rate_limited')).toHaveLength(4);
    expect(
      (
        await inTx(pool, (tx) =>
          pairingCreate(tx, {
            code: pairingCode(),
            pollingTokenHash: hash(),
            clientKey: `other-${randomUUID()}`,
            ...limits,
          }),
        )
      ).outcome,
    ).toBe('created');
  });

  it('reports a code collision instead of creating an ambiguous code', async () => {
    const p = await newPairing();
    expect(
      await inTx(pool, (tx) =>
        pairingCreate(tx, {
          code: p.code,
          pollingTokenHash: hash(),
          clientKey: `c-${randomUUID()}`,
          ...limits,
        }),
      ),
    ).toEqual({ outcome: 'code_collision' });
  });

  it('throttles an operator who keeps guessing codes', async () => {
    const guesser = await createOrg(migrator, 'Guesser');
    for (let i = 0; i < 5; i += 1)
      expect(await claim(guesser, pairingCode())).toEqual({ outcome: 'invalid_code' });
    const real = await newPairing();
    expect(await claim(guesser, real.code)).toEqual({ outcome: 'rate_limited' });
    // Another operator is unaffected and the code was not consumed by the throttled attempt.
    const other = await createOrg(migrator, 'Not throttled');
    expect((await claim(other, real.code)).outcome).toBe('claimed');
  });

  it('a new pairing replaces the previous player, whose credential stops resolving', async () => {
    const org = await createOrg(migrator, 'Replace');
    const first = await newPairing();
    await claim(org, first.code);
    const firstToken = hash();
    const one = await inTx(pool, (tx) =>
      pairingComplete(tx, {
        pairingId: first.pairingId,
        pollingTokenHash: first.pollingTokenHash,
        deviceTokenHash: firstToken,
      }),
    );
    if (one.outcome !== 'completed') throw new Error('expected completed');

    const second = await newPairing();
    expect(await claim(org, second.code)).toMatchObject({
      outcome: 'claimed',
      replacedRegistrationId: one.registrationId,
    });
    expect(await deviceByTokenHash(db, firstToken)).toBeNull();
    const secondToken = hash();
    const two = await inTx(pool, (tx) =>
      pairingComplete(tx, {
        pairingId: second.pairingId,
        pollingTokenHash: second.pollingTokenHash,
        deviceTokenHash: secondToken,
      }),
    );
    expect(two.outcome).toBe('completed');
    expect((await deviceByTokenHash(db, secondToken))?.displayId).toBe(org.displayId);
  });

  it('a newer claim cancels an older one no player collected: the older one can neither complete nor take the screen back (round 3, SCX-01)', async () => {
    const org = await createOrg(migrator, 'Supersede');
    const older = await newPairing();
    const newer = await newPairing();
    expect(await claim(org, older.code)).toMatchObject({
      outcome: 'claimed',
      cancelledPairingIds: [],
    });
    expect(await claim(org, newer.code)).toMatchObject({
      outcome: 'claimed',
      cancelledPairingIds: [older.pairingId],
    });
    const newerToken = hash();
    expect(
      (
        await inTx(pool, (tx) =>
          pairingComplete(tx, {
            pairingId: newer.pairingId,
            pollingTokenHash: newer.pollingTokenHash,
            deviceTokenHash: newerToken,
          }),
        )
      ).outcome,
    ).toBe('completed');

    // The older player comes back within its code's lifetime: told to start again.
    expect(await pollOutcome(older)).toBe('expired');
    expect(
      await inTx(pool, (tx) =>
        pairingComplete(tx, {
          pairingId: older.pairingId,
          pollingTokenHash: older.pollingTokenHash,
          deviceTokenHash: hash(),
        }),
      ),
    ).toEqual({ outcome: 'not_claimable' });
    expect((await deviceByTokenHash(db, newerToken))?.displayId).toBe(org.displayId);
  });

  it('revoking the player cancels claims no player has collected, in its own organisation only (round 3, SCX-01)', async () => {
    const org = await createOrg(migrator, 'Revoke cancels');
    const p = await newPairing();
    expect((await claim(org, p.code)).outcome).toBe('claimed');

    // Another organisation naming this display, or no organisation, cancels nothing.
    expect(await withOrg(pool, b.orgId, (tx) => pairingCancelClaims(tx, org.displayId))).toEqual(
      [],
    );
    // As above: pairingCancelClaims takes an OrgTx, so the call with no organisation is sent raw.
    expect(
      await pgCode(
        withoutOrg(pool, (tx) =>
          withNoOrgSet(tx).query('SELECT sec.pairing_cancel_claims($1) AS ids', [org.displayId]),
        ),
      ),
    ).toBe(PG.insufficientPrivilege);
    expect(await pollOutcome(p)).toBe('claimed');

    expect(await withOrg(pool, org.orgId, (tx) => pairingCancelClaims(tx, org.displayId))).toEqual([
      p.pairingId,
    ]);
    expect(await pollOutcome(p)).toBe('expired');
    expect(
      await inTx(pool, (tx) =>
        pairingComplete(tx, {
          pairingId: p.pairingId,
          pollingTokenHash: p.pollingTokenHash,
          deviceTokenHash: hash(),
        }),
      ),
    ).toEqual({ outcome: 'not_claimable' });
    expect(await withOrg(pool, org.orgId, (tx) => pairingCancelClaims(tx, org.displayId))).toEqual(
      [],
    );
  });

  it("takes the screen's lock only for the organisation that owns the screen (migration 0012)", async () => {
    const org = await createOrg(migrator, 'Cancel lock');
    const cancel = 'SELECT sec.pairing_cancel_claims($1) AS ids';
    // The second transaction would fail on its lock timeout if it had to wait for the first.
    await twoTransactions(pool, org.orgId, async (stranger, owner) => {
      await stranger.query("SELECT set_config('app.org_id', $1, true)", [b.orgId]);
      expect((await stranger.query(cancel, [org.displayId])).rows).toEqual([{ ids: [] }]);
      expect((await owner.query(cancel, [org.displayId])).rows).toEqual([{ ids: [] }]);
    });
    await twoTransactions(pool, org.orgId, async (owner, stranger) => {
      await stranger.query("SELECT set_config('app.org_id', $1, true)", [b.orgId]);
      expect((await owner.query(cancel, [org.displayId])).rows).toEqual([{ ids: [] }]);
      expect((await stranger.query(cancel, [org.displayId])).rows).toEqual([{ ids: [] }]);
      // Two operators of the owning organisation still take turns.
      const colleague = await pool.connect();
      try {
        await colleague.query('BEGIN');
        await colleague.query("SELECT set_config('app.org_id', $1, true)", [org.orgId]);
        const late = colleague.query(cancel, [org.displayId]);
        await waitForLockWaiters(
          pool,
          backendPid(owner),
          1,
          "the colleague's cancel never waited for the owner's lock on the screen",
          { waiter: late },
        );
        await owner.query('COMMIT');
        expect((await late).rows).toEqual([{ ids: [] }]);
      } finally {
        await colleague.query('ROLLBACK').catch(() => undefined);
        colleague.release();
      }
    });
  });

  it('completing a pairing never replaces an active registration (round 3, SCX-01)', async () => {
    const org = await createOrg(migrator, 'No displacement');
    const first = await newPairing();
    expect((await claim(org, first.code)).outcome).toBe('claimed');
    const firstToken = hash();
    expect(
      (
        await inTx(pool, (tx) =>
          pairingComplete(tx, {
            pairingId: first.pairingId,
            pollingTokenHash: first.pollingTokenHash,
            deviceTokenHash: firstToken,
          }),
        )
      ).outcome,
    ).toBe('completed');

    // A claimed session that no later claim cancelled, as one claimed before
    // migration 0010 could be. Its claimer is an active member, so the member check
    // of 0013 passes and the active-registration check is what refuses it.
    const stray = await newPairing();
    await asDefiner(
      migrator,
      `UPDATE public.pairing_session
       SET status = 'claimed', org_id = $2, display_id = $3, claimed_at = now(),
           claimed_by_membership = $4, expires_at = now() + interval '5 minutes'
       WHERE id = $1`,
      [stray.pairingId, org.orgId, org.displayId, org.membershipId],
    );
    expect(
      await inTx(pool, (tx) =>
        pairingComplete(tx, {
          pairingId: stray.pairingId,
          pollingTokenHash: stray.pollingTokenHash,
          deviceTokenHash: hash(),
        }),
      ),
    ).toEqual({ outcome: 'not_claimable' });
    expect(await pollOutcome(stray)).toBe('expired');
    expect((await deviceByTokenHash(db, firstToken))?.displayId).toBe(org.displayId);
  });

  it('of two claims for one screen at the same time, the later waits and cancels the earlier (round 3, SCX-01)', async () => {
    const org = await createOrg(migrator, 'Claim race');
    const colleague = await addMember(org);
    const p1 = await newPairing();
    const p2 = await newPairing();
    const sql = 'SELECT outcome, cancelled_pairing_ids FROM sec.pairing_claim($1, $2, $3, 5, 600)';
    await twoTransactions(pool, org.orgId, async (first, second) => {
      const one = await first.query(sql, [p1.code, org.displayId, org.membershipId]);
      expect(one.rows[0]).toEqual({ outcome: 'claimed', cancelled_pairing_ids: [] });
      const late = second
        .query(sql, [p2.code, org.displayId, colleague])
        .then((result) => result.rows[0] as unknown);
      await waitForLockWaiters(pool, backendPid(first), 1, 'the later claim never waited', {
        waiter: late,
      });
      await first.query('COMMIT');
      expect(await late).toEqual({ outcome: 'claimed', cancelled_pairing_ids: [p1.pairingId] });
      await second.query('COMMIT');
    });
    expect(await pollOutcome(p1)).toBe('expired');
    expect(await pollOutcome(p2)).toBe('claimed');
  });

  it("checks and uses an operator's wrong-code budget in one step, also across concurrent claims (round 3, SCX-05)", async () => {
    const guesser = await createOrg(migrator, 'Concurrent guesser');
    for (let i = 0; i < 4; i += 1)
      expect(await claim(guesser, pairingCode())).toEqual({ outcome: 'invalid_code' });
    const real = await newPairing();
    const sql = 'SELECT outcome FROM sec.pairing_claim($1, $2, $3, 5, 600)';
    await twoTransactions(pool, guesser.orgId, async (first, second) => {
      // The fifth wrong code, not committed yet.
      const fifth = await first.query(sql, [
        pairingCode(),
        guesser.displayId,
        guesser.membershipId,
      ]);
      expect(fifth.rows[0]).toEqual({ outcome: 'invalid_code' });
      // The same operator with the right code must wait, then count the fifth failure.
      const late = second
        .query(sql, [real.code, guesser.displayId, guesser.membershipId])
        .then((result) => result.rows[0] as unknown);
      await waitForLockWaiters(
        pool,
        backendPid(first),
        1,
        'the claim with the right code never waited for the fifth wrong one',
        { waiter: late },
      );
      await first.query('COMMIT');
      expect(await late).toEqual({ outcome: 'rate_limited' });
      await second.query('COMMIT');
    });
    const failures = await asDefiner<{ n: string }>(
      migrator,
      'SELECT count(*) AS n FROM public.pairing_claim_failure WHERE membership_id = $1',
      [guesser.membershipId],
    );
    expect(Number(failures[0]?.n)).toBe(5);
    // The throttled attempt did not use up the code.
    const other = await createOrg(migrator, 'Not throttled either');
    expect((await claim(other, real.code)).outcome).toBe('claimed');
  });
});

// sec.screens_in_use (0026; docs/licence-phase-1-build-spec.md section 6.2): what the screen
// limit of an organisation's licences is counted from. It is called through screensInUse, as
// the pairing claim and the session summary will call it. sec.displays_in_use (0028;
// docs/licence-parked-screens-design.md section 3.6) returns the displays it counts, for the
// parked screens: every count below is also a check that the two agree.
describe('screens in use', () => {
  /**
   * How many screens of `org` use a licence now, leaving out `except`. In the same transaction,
   * sec.displays_in_use must return each display once and, with `except` left out, exactly as
   * many: the two functions hold one definition of "in use".
   */
  const inUse = (org: TestOrg, except: string | null = null) =>
    withOrg(pool, org.orgId, async (tx) => {
      const count = await screensInUse(tx, except);
      const ids = await displaysInUse(tx);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids.filter((id) => id !== except)).toHaveLength(count);
      return count;
    });
  /** Which screens of `org` use a licence now, sorted. */
  const inUseIds = (org: TestOrg) =>
    withOrg(pool, org.orgId, async (tx) => (await displaysInUse(tx)).sort());

  /** Adds a display to an organisation; returns its id. */
  async function addDisplay(org: TestOrg): Promise<string> {
    const id = randomUUID();
    await migrator.query('BEGIN');
    await migrator.query("SELECT set_config('app.org_id', $1, true)", [org.orgId]);
    await migrator.query(
      'INSERT INTO display (id, org_id, site_id, name, canvas_width, canvas_height) VALUES ($1, $2, $3, $4, 640, 1344)',
      [id, org.orgId, org.siteId, `Display ${id}`],
    );
    await migrator.query('COMMIT');
    return id;
  }

  /** A code claimed for the display, which no player has collected. */
  async function claimed(org: TestOrg, displayId = org.displayId) {
    const p = await newPairing();
    expect((await claim(org, p.code, displayId)).outcome).toBe('claimed');
    return p;
  }

  /** The player collects its credential: the claim becomes a registration. */
  const collect = (p: { pairingId: string; pollingTokenHash: Buffer }) =>
    inTx(pool, (tx) =>
      pairingComplete(tx, {
        pairingId: p.pairingId,
        pollingTokenHash: p.pollingTokenHash,
        deviceTokenHash: hash(),
      }),
    );

  /** A player paired with the display: claimed and collected. */
  async function paired(org: TestOrg, displayId = org.displayId): Promise<void> {
    expect((await collect(await claimed(org, displayId))).outcome).toBe('completed');
  }

  /** The registrations and pairing sessions of an organisation, by state, as tinnox_definer. */
  const stateOf = (org: TestOrg) =>
    asDefiner<{ kind: string; n: number }>(
      migrator,
      `SELECT kind, count(*)::int AS n FROM (
         SELECT CASE WHEN revoked_at IS NULL THEN 'registration live' ELSE 'registration revoked' END AS kind
         FROM public.player_registration WHERE org_id = $1
         UNION ALL
         SELECT 'session ' || status || CASE WHEN expires_at > now() THEN '' ELSE ', past its expiry' END
         FROM public.pairing_session WHERE org_id = $1
       ) AS found GROUP BY kind ORDER BY kind`,
      [org.orgId],
    );

  it('counts a display with a live player, until the player is ended', async () => {
    const org = await createOrg(migrator, 'In use: player');
    expect(await inUse(org)).toBe(0);
    await paired(org);
    expect(await inUse(org)).toBe(1);
    expect(
      await withOrg(pool, org.orgId, (tx) => revokeDisplayPlayer(tx, org.displayId)),
    ).toMatchObject({ cancelledPairingIds: [] });
    expect(await stateOf(org)).toEqual([
      { kind: 'registration revoked', n: 1 },
      { kind: 'session completed', n: 1 },
    ]);
    expect(await inUse(org)).toBe(0);
  });

  it('counts a display that was claimed before its player has collected, and still once it has', async () => {
    const org = await createOrg(migrator, 'In use: claim');
    const p = await claimed(org);
    // No registration exists yet: the claim alone holds the licence.
    expect(await stateOf(org)).toEqual([{ kind: 'session claimed', n: 1 }]);
    expect(await inUse(org)).toBe(1);
    expect((await collect(p)).outcome).toBe('completed');
    expect(await stateOf(org)).toEqual([
      { kind: 'registration live', n: 1 },
      { kind: 'session completed', n: 1 },
    ]);
    expect(await inUse(org)).toBe(1);
  });

  it('counts every claim no player collects: holding players off the network frees no licence', async () => {
    const org = await createOrg(migrator, 'In use: held off');
    const displays = [org.displayId, await addDisplay(org), await addDisplay(org)];
    for (const [claims, displayId] of displays.entries()) {
      expect(await inUse(org)).toBe(claims);
      await claimed(org, displayId);
    }
    expect(await inUse(org)).toBe(3);
  });

  it('stops counting a claim that a newer one replaced, that lapsed uncollected over a minute ago or that was cancelled', async () => {
    const org = await createOrg(migrator, 'In use: ended claims');
    await claimed(org);
    const newer = await claimed(org);
    // The newer claim of the same display cancelled the older one: one display, counted once.
    expect(await stateOf(org)).toEqual([
      { kind: 'session claimed', n: 1 },
      { kind: 'session expired', n: 1 },
    ]);
    expect(await inUse(org)).toBe(1);

    // Past its expiry a claim can no longer be collected. Its status stays 'claimed'. It is
    // still counted for a minute (a collection that began before the expiry may still commit,
    // the next test), and then no longer.
    const expiredFor = (age: string) =>
      asDefiner(
        migrator,
        'UPDATE public.pairing_session SET expires_at = now() - $2::interval WHERE id = $1',
        [newer.pairingId, age],
      );
    await expiredFor('1 second');
    expect(await stateOf(org)).toEqual([
      { kind: 'session claimed, past its expiry', n: 1 },
      { kind: 'session expired', n: 1 },
    ]);
    expect((await collect(newer)).outcome).toBe('not_claimable');
    expect(await inUse(org)).toBe(1);
    await expiredFor('55 seconds');
    expect(await inUse(org)).toBe(1);
    await expiredFor('65 seconds');
    expect(await stateOf(org)).toEqual([
      { kind: 'session claimed, past its expiry', n: 1 },
      { kind: 'session expired', n: 1 },
    ]);
    expect(await inUse(org)).toBe(0);

    const third = await claimed(org);
    expect(await inUse(org)).toBe(1);
    expect(await withOrg(pool, org.orgId, (tx) => pairingCancelClaims(tx, org.displayId))).toEqual([
      third.pairingId,
    ]);
    expect(await inUse(org)).toBe(0);
  });

  it('counts a claim that expires while its collection is in flight, so no count sees neither half', async () => {
    const org = await createOrg(migrator, 'In use: collect at expiry');
    const p = await claimed(org);
    let begun: () => void = () => undefined;
    const collectionBegun = new Promise<void>((resolve) => {
      begun = resolve;
    });
    let proceed: () => void = () => undefined;
    const counted = new Promise<void>((resolve) => {
      proceed = resolve;
    });
    // The collection, held open on a path of its own (the count opens its own transaction).
    const collection = inTx(pool, async (collecting) => {
      await withNoOrgSet(collecting).query('SELECT now()');
      begun();
      await counted;
      return (
        await pairingComplete(collecting, {
          pairingId: p.pairingId,
          pollingTokenHash: p.pollingTokenHash,
          deviceTokenHash: hash(),
        })
      ).outcome;
    });
    try {
      await Promise.race([
        collectionBegun,
        collection.then(() => Promise.reject(new Error('the collection ended before it began'))),
      ]);
      // The collection's transaction has begun: sec.pairing_complete judges the expiry by its
      // start. The claim now expires, after that start and before the count's.
      await asDefiner(
        migrator,
        'UPDATE public.pairing_session SET expires_at = clock_timestamp() WHERE id = $1',
        [p.pairingId],
      );
      expect(await stateOf(org)).toEqual([{ kind: 'session claimed, past its expiry', n: 1 }]);
      // The registration has not committed, and the claim is past its expiry: still counted.
      expect(await inUse(org)).toBe(1);
    } finally {
      proceed();
    }
    expect(await collection).toBe('completed');
    expect(await inUse(org)).toBe(1);
  });

  it('counts a display once when it has a live player and an uncollected claim at the same time', async () => {
    const org = await createOrg(migrator, 'In use: both');
    await paired(org);
    // A claim always ends the display's player first, so the two meet only in rows written
    // another way: a claimed session next to the live registration, as before migration 0010.
    const stray = await newPairing();
    await asDefiner(
      migrator,
      `UPDATE public.pairing_session
       SET status = 'claimed', org_id = $2, display_id = $3, claimed_at = now(),
           claimed_by_membership = $4, expires_at = now() + interval '5 minutes'
       WHERE id = $1`,
      [stray.pairingId, org.orgId, org.displayId, org.membershipId],
    );
    expect(await stateOf(org)).toEqual([
      { kind: 'registration live', n: 1 },
      { kind: 'session claimed', n: 1 },
      { kind: 'session completed', n: 1 },
    ]);
    expect(await inUse(org)).toBe(1);
    // A second display with a claim of its own makes two.
    await claimed(org, await addDisplay(org));
    expect(await inUse(org)).toBe(2);
  });

  it('keeps a display counted once while its player is replaced', async () => {
    const org = await createOrg(migrator, 'In use: replacement');
    await paired(org);
    expect(await inUse(org)).toBe(1);
    // The claim revokes the old registration in its own transaction: never two, never none.
    const replacement = await claimed(org);
    expect(await stateOf(org)).toEqual([
      { kind: 'registration revoked', n: 1 },
      { kind: 'session claimed', n: 1 },
      { kind: 'session completed', n: 1 },
    ]);
    expect(await inUse(org)).toBe(1);
    expect((await collect(replacement)).outcome).toBe('completed');
    expect(await inUse(org)).toBe(1);
  });

  it('ignores sessions that are pending, locked or completed, and registrations that are revoked', async () => {
    const org = await createOrg(migrator, 'In use: ignored');
    const second = await addDisplay(org);
    // A pending code belongs to no organisation yet.
    await newPairing();
    // A claimed session that wrong polling tokens locked cannot be collected.
    const locked = await claimed(org);
    await asDefiner(migrator, "UPDATE public.pairing_session SET status = 'locked' WHERE id = $1", [
      locked.pairingId,
    ]);
    // A completed session whose registration an operator then revoked.
    await paired(org, second);
    await withOrg(pool, org.orgId, (tx) => revokeDisplayPlayer(tx, second));
    expect(await stateOf(org)).toEqual([
      { kind: 'registration revoked', n: 1 },
      { kind: 'session completed', n: 1 },
      { kind: 'session locked', n: 1 },
    ]);
    expect(await inUse(org)).toBe(0);
  });

  it('counts no deleted screen: the delete ends its player and its claims', async () => {
    const org = await createOrg(migrator, 'In use: deleted');
    const second = await addDisplay(org);
    await paired(org);
    await claimed(org, second);
    expect(await inUse(org)).toBe(2);
    expect(
      await withOrg(pool, org.orgId, (tx) => softDeleteDisplay(tx, org.displayId)),
    ).not.toBeNull();
    expect(await inUse(org)).toBe(1);
    expect(await withOrg(pool, org.orgId, (tx) => softDeleteDisplay(tx, second))).not.toBeNull();
    expect(await inUse(org)).toBe(0);
  });

  it("counts each organisation by itself, and leaves out the one display it is given: NULL, an id never issued and another organisation's display leave out nothing", async () => {
    const org = await createOrg(migrator, 'In use: mine');
    const other = await createOrg(migrator, 'In use: theirs');
    const withClaim = await addDisplay(org);
    await paired(org);
    await claimed(org, withClaim);
    await paired(other);

    expect(await inUse(org)).toBe(2);
    expect(await inUse(other)).toBe(1);
    // The display a claim is for is not counted against itself, whichever half holds it.
    expect(await inUse(org, org.displayId)).toBe(1);
    expect(await inUse(org, withClaim)).toBe(1);
    expect(await inUse(other, other.displayId)).toBe(0);
    // A display that uses no licence, an id never issued and another organisation's display.
    expect(await inUse(org, await addDisplay(org))).toBe(2);
    expect(await inUse(org, randomUUID())).toBe(2);
    expect(await inUse(org, other.displayId)).toBe(2);
    expect(await inUse(other, org.displayId)).toBe(1);
    expect(await inUse(other, withClaim)).toBe(1);
  });

  it('[B26.6] returns which displays it counts, each once: the player, the claim and the replacement, and none of another organisation', async () => {
    const org = await createOrg(migrator, 'In use: which');
    const other = await createOrg(migrator, 'In use: which, theirs');
    const withClaim = await addDisplay(org);
    const unused = await addDisplay(org);
    await paired(org);
    await claimed(org, withClaim);
    await paired(other);
    expect(await inUseIds(org)).toEqual([org.displayId, withClaim].sort());
    expect(await inUseIds(other)).toEqual([other.displayId]);
    expect(await inUseIds(org)).not.toContain(unused);
    // A replacement player: the old registration is revoked at the claim, and the display stays.
    const replacement = await claimed(org);
    expect(await inUseIds(org)).toEqual([org.displayId, withClaim].sort());
    expect((await collect(replacement)).outcome).toBe('completed');
    expect(await inUseIds(org)).toEqual([org.displayId, withClaim].sort());
    // Ended: the player revoked, the claim cancelled.
    await withOrg(pool, org.orgId, (tx) => revokeDisplayPlayer(tx, org.displayId));
    await withOrg(pool, org.orgId, (tx) => pairingCancelClaims(tx, withClaim));
    expect(await inUseIds(org)).toEqual([]);
    expect(await readOrg(databaseOn(pool), other.orgId, (tx) => displaysInUse(tx))).toEqual([
      other.displayId,
    ]);
  });

  it('refuses to run without an organisation context', async () => {
    await expect(
      withoutOrg(pool, (tx) => withNoOrgSet(tx).query('SELECT * FROM sec.displays_in_use()')),
    ).rejects.toMatchObject({
      code: PG.insufficientPrivilege,
      message: 'displays_in_use requires an organisation context',
    });
    await expect(db.query('SELECT * FROM sec.displays_in_use()')).rejects.toMatchObject({
      code: PG.insufficientPrivilege,
    });
    const refusal = {
      code: PG.insufficientPrivilege,
      message: 'screens_in_use requires an organisation context',
    };
    // screensInUse takes the handle of an organisation, so the call with none is sent raw.
    await expect(
      withoutOrg(pool, (tx) =>
        withNoOrgSet(tx).query('SELECT sec.screens_in_use($1)', [a.displayId]),
      ),
    ).rejects.toMatchObject(refusal);
    await expect(db.query('SELECT sec.screens_in_use(NULL)')).rejects.toMatchObject(refusal);
  });

  it('only reads: it answers in a read-only transaction, and beside an open claim without waiting for it', async () => {
    const org = await createOrg(migrator, 'In use: read only');
    await paired(org);
    expect(await readOrg(databaseOn(pool), org.orgId, (tx) => screensInUse(tx, null))).toBe(1);

    const second = await addDisplay(org);
    const p = await newPairing();
    await heldTransactions(pool, org.orgId, async (claiming, counting) => {
      expect(
        (
          await pairingClaim(claiming.tx, {
            code: p.code,
            displayId: second,
            membershipId: org.membershipId,
            ...claimLimits,
          })
        ).outcome,
      ).toBe('claimed');
      // The claim holds its locks and has not committed. The count takes no lock, so it does
      // not wait, and it does not see the claim: two claims are put in order by the lock a
      // claim takes before it counts ('screen_licence', the next test), not by the count.
      await counting.tx.query("SET LOCAL lock_timeout = '2s'");
      expect(await screensInUse(counting.tx, null)).toBe(1);
      await claiming.commit();
      expect(await screensInUse(counting.tx, null)).toBe(2);
    });
  });

  it("under the 'screen_licence' lock, a second claim for the last licence waits for the first and is then refused", async () => {
    const org = await createOrg(migrator, 'In use: last licence');
    // Another member and another display: the two claims share neither of the locks
    // sec.pairing_claim takes (per member, per display), so only 'screen_licence' can hold one up.
    const colleague = await addMember(org);
    const second = await addDisplay(org);
    const [mine, theirs] = [await newPairing(), await newPairing()];
    // One licence: a claim counts the screens in use but its own, under the lock, and claims
    // only when the count is still under the limit.
    const claimUnderLimit = (tx: OrgTx, displayId: string, code: string, membershipId: string) =>
      withCountedLimit(
        tx,
        {
          lock: 'screen_licence',
          count: (counting) => screensInUse(counting, displayId),
          max: 1,
          whenFull: () => 'limit reached' as const,
        },
        async () =>
          (await pairingClaim(tx, { code, displayId, membershipId, ...claimLimits })).outcome,
      );
    await heldTransactions(pool, org.orgId, async (first, late) => {
      expect(await claimUnderLimit(first.tx, org.displayId, mine.code, org.membershipId)).toBe(
        'claimed',
      );
      const waiting = claimUnderLimit(late.tx, second, theirs.code, colleague);
      await waitForLockWaiters(
        pool,
        first.pid,
        1,
        "the second claim never waited for the first one's screen_licence lock",
        { locktype: 'advisory', waiter: waiting },
      );
      await first.commit();
      // It counted after the first claim committed, and its code was not used.
      expect(await waiting).toBe('limit reached');
      await late.commit();
    });
    expect(await inUse(org)).toBe(1);
    expect(await pollOutcome(theirs)).toBe('pending');
  });
});

describe('device credentials', () => {
  it('stop resolving immediately after revocation, and a revocation cannot be undone', async () => {
    const org = await createOrg(migrator, 'Revoke');
    const p = await newPairing();
    await claim(org, p.code);
    const token = hash();
    const done = await inTx(pool, (tx) =>
      pairingComplete(tx, {
        pairingId: p.pairingId,
        pollingTokenHash: p.pollingTokenHash,
        deviceTokenHash: token,
      }),
    );
    if (done.outcome !== 'completed') throw new Error('expected completed');
    expect(await deviceByTokenHash(db, token)).not.toBeNull();

    // Another organisation cannot revoke it.
    const foreign = await withOrg(pool, a.orgId, (tx) =>
      tx.query(
        "UPDATE player_registration SET revoked_at = now(), revoked_reason = 'operator' WHERE id = $1",
        [done.registrationId],
      ),
    );
    expect(foreign.rowCount).toBe(0);
    expect(await deviceByTokenHash(db, token)).not.toBeNull();

    const own = await withOrg(pool, org.orgId, (tx) =>
      tx.query(
        "UPDATE player_registration SET revoked_at = now(), revoked_reason = 'operator' WHERE id = $1 AND revoked_at IS NULL",
        [done.registrationId],
      ),
    );
    expect(own.rowCount).toBe(1);
    expect(await deviceByTokenHash(db, token)).toBeNull();

    const undo = withOrg(pool, org.orgId, (tx) =>
      tx.query(
        'UPDATE player_registration SET revoked_at = NULL, revoked_reason = NULL WHERE id = $1',
        [done.registrationId],
      ),
    );
    expect(await pgCode(undo)).toBe(PG.restrict);
    expect(await deviceByTokenHash(db, token)).toBeNull();
  });

  it('stores only a 32-byte hash and rejects duplicates', async () => {
    const org = await createOrg(migrator, 'Hash');
    const p = await newPairing();
    await claim(org, p.code);
    expect(
      await pgCode(
        inTx(pool, (tx) =>
          pairingComplete(tx, {
            pairingId: p.pairingId,
            pollingTokenHash: p.pollingTokenHash,
            deviceTokenHash: Buffer.from('short'),
          }),
        ),
      ),
    ).toBe(PG.check);
    // The failed attempt rolled back; the session is still collectable.
    expect(
      (
        await inTx(pool, (tx) =>
          pairingComplete(tx, {
            pairingId: p.pairingId,
            pollingTokenHash: p.pollingTokenHash,
            deviceTokenHash: hash(),
          }),
        )
      ).outcome,
    ).toBe('completed');
  });
});

describe('audit helpers', () => {
  it('writes scoped events to the current organisation and unscoped events where no organisation can read them', async () => {
    const marker = `obj-${randomUUID()}`;
    await withOrg(pool, a.orgId, (tx) =>
      auditScoped(tx, {
        actorType: 'operator',
        actorId: a.membershipId,
        action: 'pairing.claim',
        objectType: 'display',
        objectId: marker,
        result: 'denied',
        detail: { reason: 'invalid_code' },
      }),
    );
    await inTx(pool, (tx) =>
      auditUnscoped(tx, {
        actorType: 'anonymous',
        actorId: null,
        action: 'pairing.create',
        objectType: 'pairing_session',
        objectId: marker,
        result: 'success',
        detail: null,
      }),
    );

    const seenByA = await withOrg(pool, a.orgId, (tx) =>
      tx.query<{ action: string; org_id: string }>(
        'SELECT action, org_id FROM audit_event WHERE object_id = $1',
        [marker],
      ),
    );
    expect(seenByA.rows).toEqual([{ action: 'pairing.claim', org_id: a.orgId }]);
    const seenByB = await withOrg(pool, b.orgId, (tx) =>
      tx.query('SELECT 1 FROM audit_event WHERE object_id = $1', [marker]),
    );
    expect(seenByB.rowCount).toBe(0);
    expect(
      await pgCode(
        inTx(pool, (tx) =>
          auditUnscoped(tx, {
            actorType: 'operator',
            actorId: null,
            // @ts-expect-error not an AuditAction: the union refuses it at compile time, and this case is the database's own CHECK on the shape of an action
            action: 'Not An Action',
            objectType: null,
            objectId: null,
            result: 'success',
            detail: null,
          }),
        ),
      ),
    ).toBe(PG.check);
  });
});

describe('the two writes outside a transaction (D2, CX-01)', () => {
  it('auditStandalone commits a refusal on its own, where no organisation can read it (D2)', async () => {
    const marker = `standalone-${randomUUID()}`;
    await auditStandalone(databaseOn(pool), {
      actorType: 'player',
      actorId: null,
      action: 'player.auth_rejected',
      objectType: null,
      objectId: null,
      result: 'denied',
      detail: { route: marker, client: 'a-fingerprint', failuresInWindow: 1, throttled: false },
    });
    const stored = await asSuperuser((client) =>
      client.query(
        `SELECT org_id, actor_type, actor_id, action, object_type, object_id, result
         FROM public.audit_event WHERE detail->>'route' = $1`,
        [marker],
      ),
    );
    expect(stored.rows).toEqual([
      {
        org_id: null,
        actor_type: 'player',
        actor_id: null,
        action: 'player.auth_rejected',
        object_type: null,
        object_id: null,
        result: 'denied',
      },
    ]);
    for (const org of [a, b]) {
      const seen = await withOrg(pool, org.orgId, (tx) =>
        tx.query("SELECT 1 FROM audit_event WHERE detail->>'route' = $1", [marker]),
      );
      expect(seen.rowCount).toBe(0);
    }
  });

  it('auditStandalone is refused inside an open transaction, and nothing is written (U-3)', async () => {
    const marker = `standalone-${randomUUID()}`;
    // Defined outside the callback: lint reports the form it can read.
    const writeRefusal = (): Promise<void> =>
      auditStandalone(databaseOn(pool), {
        actorType: 'anonymous',
        actorId: null,
        action: 'auth.login',
        objectType: null,
        objectId: null,
        result: 'denied',
        detail: { reason: 'mfa_evidence_missing', acr: marker, amr: [] },
      });
    await expect(withOrg(pool, a.orgId, () => writeRefusal())).rejects.toThrow(
      /^auditStandalone was called while a transaction is open on the same asynchronous path .* Return the event from the outer change as \{ value, audit \}/,
    );
    const stored = await asSuperuser((client) =>
      client.query("SELECT 1 FROM public.audit_event WHERE detail->>'acr' = $1", [marker]),
    );
    expect(stored.rowCount).toBe(0);
  });

  it('sessionRevokeUnaudited ends the session, says whether one was live with the ID token it held, and writes no audit row (CX-01 residual)', async () => {
    const idHash = sha256(`cookie-${randomUUID()}`);
    await inTx(pool, (tx) =>
      sessionCreate(tx, {
        idHash,
        oidcSub: a.oidcSub,
        csrfToken: 'c'.repeat(43),
        ttlSeconds: 3600,
        idToken: 'header.payload.signature',
        authTime: new Date(),
      }),
    );
    const auditRows = async (): Promise<number> => {
      const { rows } = await asSuperuser((client) =>
        client.query<{ n: string }>('SELECT count(*) AS n FROM public.audit_event'),
      );
      return Number(rows[0]?.n);
    };
    const before = await auditRows();
    expect(await sessionByIdHash(db, idHash, 1800)).not.toBeNull();
    // The ID token is given up once, for the provider's sign-out (sec.session_revoke).
    expect(await sessionRevokeUnaudited(databaseOn(pool), idHash)).toEqual({
      idToken: 'header.payload.signature',
    });
    expect(await sessionByIdHash(db, idHash, 1800)).toBeNull();
    expect(await sessionRevokeUnaudited(databaseOn(pool), idHash)).toBeNull();
    expect(await sessionRevokeUnaudited(databaseOn(pool), hash())).toBeNull();
    expect(await auditRows()).toBe(before);
  });
});

describe('the device-registration and media-queue lookups (AG-2.2)', () => {
  it('deviceByRegistrationId resolves a registration to its organisation and display, until it is revoked', async () => {
    const org = await createOrg(migrator, 'By registration');
    const p = await newPairing();
    await claim(org, p.code);
    const done = await inTx(pool, (tx) =>
      pairingComplete(tx, {
        pairingId: p.pairingId,
        pollingTokenHash: p.pollingTokenHash,
        deviceTokenHash: hash(),
      }),
    );
    if (done.outcome !== 'completed') throw new Error('expected completed');
    expect(await deviceByRegistrationId(db, done.registrationId)).toEqual({
      orgId: org.orgId,
      displayId: org.displayId,
    });
    // A lookup takes either handle.
    expect(await withoutOrg(pool, (tx) => deviceByRegistrationId(tx, done.registrationId))).toEqual(
      { orgId: org.orgId, displayId: org.displayId },
    );
    expect(await deviceByRegistrationId(db, randomUUID())).toBeNull();

    await withOrg(pool, org.orgId, (tx) =>
      tx.query(
        "UPDATE player_registration SET revoked_at = now(), revoked_reason = 'operator' WHERE id = $1 AND revoked_at IS NULL",
        [done.registrationId],
      ),
    );
    expect(await deviceByRegistrationId(db, done.registrationId)).toBeNull();
  });

  it('mediaProcessingJobs lists the rows waiting for validation in every organisation, oldest first, up to the limit', async () => {
    // Older than anything another test file may have left waiting, so these two lead the queue.
    const waiting = (org: TestOrg, age: string): Promise<string> =>
      withOrg(pool, org.orgId, async (tx) => {
        const { rows } = await tx.query<{ id: string }>(
          `INSERT INTO media (org_id, kind, status, original_name, created_at)
           VALUES (app_org_id(), 'image', 'processing', 'queued', now() - $1::interval)
           RETURNING id`,
          [age],
        );
        if (rows[0] === undefined) throw new Error('the media row was not inserted');
        return rows[0].id;
      });
    const settle = (org: TestOrg, id: string): Promise<unknown> =>
      withOrg(pool, org.orgId, (tx) =>
        tx.query(
          `UPDATE media SET status = 'failed', error_code = 'inspection_timeout',
                  error_detail = 'Settled by the test that queued it.'
           WHERE org_id = app_org_id() AND id = $1`,
          [id],
        ),
      );
    const older = await waiting(a, '20 years');
    const newer = await waiting(b, '19 years');
    try {
      const listed = await mediaProcessingJobs(db, 2);
      // Two rows came back under a limit of two: the list may be cut off (SCX-02).
      expect(listed.complete).toBe(false);
      const jobs = anyOf(listed);
      expect(jobs.map((job) => ({ mediaId: job.mediaId, orgId: job.orgId }))).toEqual([
        { mediaId: older, orgId: a.orgId },
        { mediaId: newer, orgId: b.orgId },
      ]);
      expect(jobs[0]?.createdAt).toBeInstanceOf(Date);
      expect(jobs[0]?.createdAt.getTime()).toBeLessThan(jobs[1]?.createdAt.getTime() ?? 0);
      expect(anyOf(await mediaProcessingJobs(db, 1))).toHaveLength(1);
      // The function clamps the limit to at least one row (migration 0003).
      expect(anyOf(await mediaProcessingJobs(db, 0))).toHaveLength(1);
    } finally {
      // Left waiting, they would lengthen the media pipeline's queue for the files after this.
      await settle(a, older);
      await settle(b, newer);
    }
    const all = await mediaProcessingJobs(db, 5000);
    // Far fewer rows than the cap: the list is the whole set, and the sweep may rely on it.
    expect(all.complete).toBe(true);
    const left = anyOf(all).map((job) => job.mediaId);
    expect(left).not.toContain(older);
    expect(left).not.toContain(newer);
  });

  it('MEDIA_PROCESSING_JOBS_CAP is the cap sec.media_processing_jobs applies (SCX-02, RES-06)', async () => {
    // The listing is labelled complete by comparing its length with this constant, so it must
    // match the function's own clamp: a lower cap in SQL would mark a cut-off list complete and
    // the sweep would delete the files of pending jobs. The rows are inserted in a transaction
    // that is rolled back, so no other test file ever sees this queue.
    const rolledBack = new Error('rolled back on purpose');
    const outcome = withOrg(pool, a.orgId, async (tx) => {
      await tx.query(
        `INSERT INTO media (org_id, kind, status, original_name, created_at)
         SELECT app_org_id(), 'image', 'processing', 'queued', now() - interval '30 years'
         FROM generate_series(1, $1::integer)`,
        [MEDIA_PROCESSING_JOBS_CAP + 1],
      );
      const listed = await mediaProcessingJobs(tx, MEDIA_PROCESSING_JOBS_CAP + 1);
      // A higher cap in SQL returns more rows; a lower one returns fewer and reads as complete.
      expect(anyOf(listed)).toHaveLength(MEDIA_PROCESSING_JOBS_CAP);
      expect(listed.complete).toBe(false);
      throw rolledBack;
    });
    await expect(outcome).rejects.toBe(rolledBack);
  });
});

describe('heartbeat history retention', () => {
  it('purges by age in every organisation and refuses a retention under one hour', async () => {
    expect(await pgCode(heartbeatLogPurge(db, 60))).toBe('22023');
    expect(await pgCode(heartbeatLogPurge(db, -1))).toBe('22023');
    expect(await heartbeatLogPurge(db, 3600)).toBeGreaterThanOrEqual(0);
  });
});

describe('play record retention', () => {
  it('purges by age in rounds of a bounded size, and refuses an age under nine days or a size outside 1 to 10 000', async () => {
    const NINE_DAYS = 9 * 86_400;
    expect(await pgCode(playRecordPurge(db, NINE_DAYS - 1, 100))).toBe('22023');
    expect(await pgCode(playRecordPurge(db, NINE_DAYS, 0))).toBe('22023');
    expect(await pgCode(playRecordPurge(db, NINE_DAYS, 10_001))).toBe('22023');
    // Nothing in this database is 366 days old: both counts, as numbers.
    expect(await playRecordPurge(db, 366 * 86_400, 10_000)).toEqual({ batches: 0, records: 0 });
  });

  // What it removes, and in which order, is in migration-0032.integration.test.ts.
  it('purges the totals the same way, and refuses an age under nine days or a size outside 1 to 100 000', async () => {
    const NINE_DAYS = 9 * 86_400;
    expect(await pgCode(playTotalPurge(db, NINE_DAYS - 1, 100))).toBe('22023');
    expect(await pgCode(playTotalPurge(db, NINE_DAYS, 0))).toBe('22023');
    expect(await pgCode(playTotalPurge(db, NINE_DAYS, 100_001))).toBe('22023');
    // By the time the records ended, which other files of this database choose freely: 50 years
    // is older than any. Both counts, as numbers.
    expect(await playTotalPurge(db, 50 * 366 * 86_400, 100_000)).toEqual({ quarters: 0, days: 0 });
  });
});

// What each rule of the tables refuses is in migration-0027.integration.test.ts; here the lookup
// is called as the public route of step 2.3 will call it (docs/wayfinding-plan.md section 6.3).
describe('the public address of a wayfinding map (0027)', () => {
  const PUBLIC_DOCUMENT = Buffer.from('{"format":2,"places":[{"ref":"gate-3"}]}');
  const newToken = (): string => randomBytes(32).toString('base64url');

  /** TINNOX staff switch wayfinding on or off: as the migrator inside the organisation. */
  async function switchWayfinding(org: TestOrg, on: boolean): Promise<void> {
    await migrator.query('BEGIN');
    try {
      await migrator.query("SELECT set_config('app.org_id', $1, true)", [org.orgId]);
      await migrator.query('UPDATE organization SET wayfinding_enabled = $2 WHERE id = $1', [
        org.orgId,
        on,
      ]);
      await migrator.query('COMMIT');
    } catch (error) {
      await migrator.query('ROLLBACK');
      throw error;
    }
  }

  /** A map with one published version shown and one link, written as the runtime role writes them. */
  async function address(org: TestOrg) {
    const token = newToken();
    const ids = await withOrg(pool, org.orgId, async (tx) => {
      const one = async (text: string, values: unknown[]): Promise<string> => {
        const { rows } = await tx.query<{ id: string }>(text, values);
        const id = rows[0]?.id;
        if (id === undefined) throw new Error(`no row: ${text}`);
        return id;
      };
      const mapId = await one(
        `INSERT INTO wayfinding_map (org_id, name, public_title)
         VALUES (app_org_id(), 'Sec campus', 'Sec Campus') RETURNING id`,
        [],
      );
      const versionId = await one(
        `INSERT INTO wayfinding_map_version
           (org_id, map_id, document, checker_version, warning_codes, imported_by)
         VALUES (app_org_id(), $1, $2, 1, '{}', $3) RETURNING id`,
        [
          mapId,
          Buffer.from('{"format":2,"places":[{"ref":"gate-3"},{"ref":"plant-room"}]}'),
          org.membershipId,
        ],
      );
      await tx.query(
        `UPDATE wayfinding_map_version
         SET public_document = $2, published_by = $3, published_at = now(),
             publish_confirmation = 'public_and_safe_1'
         WHERE id = $1 AND published_at IS NULL`,
        [versionId, PUBLIC_DOCUMENT, org.membershipId],
      );
      await tx.query('UPDATE wayfinding_map SET published_version_id = $2 WHERE id = $1', [
        mapId,
        versionId,
      ]);
      const linkId = await one(
        `INSERT INTO wayfinding_link (org_id, map_id, label, token, created_by)
         VALUES (app_org_id(), $1, 'Gate 3 screen', $2, $3) RETURNING id`,
        [mapId, token, org.membershipId],
      );
      return { mapId, versionId, linkId };
    });
    return { ...ids, token };
  }

  const inOrg = (org: TestOrg, text: string, values: unknown[]) =>
    withOrg(pool, org.orgId, (tx) => tx.query(text, values));

  it('names nothing until TINNOX switches the organisation on, then the organisation, link and map', async () => {
    const org = await createOrg(migrator, 'Wayfinding: switch');
    const { mapId, linkId, token } = await address(org);
    expect(await wayfindingLinkByTokenHash(db, sha256(token))).toBeNull();
    await switchWayfinding(org, true);
    expect(await wayfindingLinkByTokenHash(db, sha256(token))).toEqual({
      orgId: org.orgId,
      linkId,
      mapId,
    });
    // A lookup takes either handle.
    expect(await withoutOrg(pool, (tx) => wayfindingLinkByTokenHash(tx, sha256(token)))).toEqual({
      orgId: org.orgId,
      linkId,
      mapId,
    });
    await switchWayfinding(org, false);
    expect(await wayfindingLinkByTokenHash(db, sha256(token))).toBeNull();
  });

  it('lets the route read the public document inside the organisation it named, and no other', async () => {
    const org = await createOrg(migrator, 'Wayfinding: open');
    await switchWayfinding(org, true);
    const { token } = await address(org);
    const found = await wayfindingLinkByTokenHash(db, sha256(token));
    if (found === null) throw new Error('the link did not answer');
    const open = (orgId: typeof found.orgId) =>
      readOrg(databaseOn(pool), orgId, async (tx) => {
        const { rows } = await tx.query<{ public_title: string; public_document: Buffer }>(
          `SELECT m.public_title, v.public_document
           FROM wayfinding_map m
           JOIN wayfinding_map_version v ON v.id = m.published_version_id
           WHERE m.id = $1`,
          [found.mapId],
        );
        return rows;
      });
    expect(await open(found.orgId)).toEqual([
      { public_title: 'Sec Campus', public_document: PUBLIC_DOCUMENT },
    ]);
    // The same read inside another organisation finds no map: the policy, not the route.
    expect(await open(a.orgId)).toEqual([]);
  });

  it('is found by the hash of the token alone', async () => {
    const org = await createOrg(migrator, 'Wayfinding: hash');
    await switchWayfinding(org, true);
    const { token } = await address(org);
    expect(await wayfindingLinkByTokenHash(db, sha256(token))).not.toBeNull();
    for (const notTheHash of [
      Buffer.from(token, 'ascii'),
      Buffer.from(token, 'base64url'),
      sha256(newToken()),
      sha256(`${token} `),
      Buffer.alloc(32),
      Buffer.alloc(0),
    ]) {
      expect(await wayfindingLinkByTokenHash(db, notTheHash)).toBeNull();
    }
  });

  it('stops naming a revoked link at once, and another organisation cannot revoke it', async () => {
    const org = await createOrg(migrator, 'Wayfinding: revoke');
    await switchWayfinding(org, true);
    const { linkId, token } = await address(org);
    const revoke = (as: TestOrg) =>
      inOrg(
        as,
        'UPDATE wayfinding_link SET revoked_at = now(), revoked_by = $2 WHERE id = $1 AND revoked_at IS NULL',
        [linkId, as.membershipId],
      );
    expect((await revoke(a)).rowCount).toBe(0);
    expect(await wayfindingLinkByTokenHash(db, sha256(token))).not.toBeNull();
    expect((await revoke(org)).rowCount).toBe(1);
    expect(await wayfindingLinkByTokenHash(db, sha256(token))).toBeNull();
    // And a revocation cannot be undone.
    expect(
      await pgCode(
        inOrg(
          org,
          'UPDATE wayfinding_link SET revoked_at = NULL, revoked_by = NULL WHERE id = $1',
          [linkId],
        ),
      ),
    ).toBe(PG.restrict);
    expect(await wayfindingLinkByTokenHash(db, sha256(token))).toBeNull();
  });

  it('stops naming a link when its map is withdrawn, names it again when one is shown, and never after the map is deleted', async () => {
    const org = await createOrg(migrator, 'Wayfinding: withdraw');
    await switchWayfinding(org, true);
    const { mapId, versionId, token } = await address(org);
    const show = (version: string | null) =>
      inOrg(org, 'UPDATE wayfinding_map SET published_version_id = $2 WHERE id = $1', [
        mapId,
        version,
      ]);
    await show(null);
    expect(await wayfindingLinkByTokenHash(db, sha256(token))).toBeNull();
    await show(versionId);
    expect(await wayfindingLinkByTokenHash(db, sha256(token))).not.toBeNull();
    await inOrg(org, 'UPDATE wayfinding_map SET deleted_at = now() WHERE id = $1', [mapId]);
    expect(await wayfindingLinkByTokenHash(db, sha256(token))).toBeNull();
    expect(
      await pgCode(
        inOrg(org, 'UPDATE wayfinding_map SET deleted_at = NULL WHERE id = $1', [mapId]),
      ),
    ).toBe(PG.restrict);
    expect(await wayfindingLinkByTokenHash(db, sha256(token))).toBeNull();
  });

  it('only reads: it answers in a read-only transaction', async () => {
    const org = await createOrg(migrator, 'Wayfinding: read only');
    await switchWayfinding(org, true);
    const { mapId, linkId, token } = await address(org);
    // The handle of a read is a read-only transaction; a function that wrote would be refused.
    expect(
      await readOrg(databaseOn(pool), a.orgId, async (tx) => {
        const { rows } = await tx.query<{ org_id: string; link_id: string; map_id: string }>(
          'SELECT org_id, link_id, map_id FROM sec.wayfinding_link_by_token_hash($1)',
          [sha256(token)],
        );
        return rows;
      }),
    ).toEqual([{ org_id: org.orgId, link_id: linkId, map_id: mapId }]);
  });
});
