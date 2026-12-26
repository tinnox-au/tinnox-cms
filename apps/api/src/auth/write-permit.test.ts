/**
 * The write of an operator route on changeOrg (SCR-34, DEC-35; adoption plan step 19): the role
 * guard issues the permit, the permit's re-check is the first statement of the transaction, and
 * the permit carries what the route's row of ROUTE_PERMISSIONS says it audits. The statements
 * are read off a fake connection, so this also pins the order changeAsOperator sends them in.
 * The type cases are checked by `npm run typecheck`.
 */
import { ROUTES, type Role } from '@tinnox/contracts';
import {
  changeOrg,
  readOrg,
  unaudited,
  type AuditInput,
  type Change,
  type OrgTx,
  type WritePermit,
} from '@tinnox/db';
import { testOrgId, type Pool, databaseOn } from '@tinnox/db/testing';
import type { FastifyRequest } from 'fastify';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { COUNTING_LICENCE, readsLicences } from '../change.test-support.ts';
import type { AppContext } from '../context.ts';
import { refuse, type Decision } from '../db-helpers.ts';
import { HttpError } from '../errors.ts';
import type { LicenceRow } from '../licence.ts';
import {
  assertLicenceAllows,
  changeAsOperator,
  LICENCE_REQUIRED_MESSAGES,
  licenceRequired,
  PermissionDeniedError,
  type Requirement,
} from './permissions.ts';
import type { OperatorSession } from './session.ts';

const ORG = testOrgId('00000000-0000-4000-8000-000000000001');
const MEMBER = '00000000-0000-4000-8000-00000000000a';
const SET_ORG = "SELECT set_config('app.org_id', $1, true)";

/**
 * A pool that records what each transaction is sent, one list per connection taken, answers
 * the in-write role check with `role`, and the read-only gate's read of the organisation's
 * licences with `licences` (by default one that counts now: the organisation is active).
 */
function fakePool(role: Role = 'editor', licences: readonly LicenceRow[] = [COUNTING_LICENCE]) {
  const transactions: string[][] = [];
  const pool = {
    connect: () => {
      const statements: string[] = [];
      transactions.push(statements);
      return Promise.resolve({
        on: () => undefined,
        removeListener: () => undefined,
        release: () => undefined,
        query: (text: string, values?: readonly unknown[]) => {
          if (text.includes('FROM membership WHERE id = $1')) {
            statements.push('ROLE RE-CHECK');
            return Promise.resolve({ rows: [{ role, removed_at: null, cut_off: false }] });
          }
          if (readsLicences(text)) {
            statements.push('LICENCE CHECK');
            return Promise.resolve({ rows: [...licences] });
          }
          if (text.includes('pg_advisory_xact_lock')) {
            statements.push('MEMBERSHIP LOCK');
            return Promise.resolve({ rows: [{ in_org: true }] });
          }
          statements.push(text.includes('audit_event') ? `AUDIT ${String(values?.[2])}` : text);
          return Promise.resolve({ rows: [] });
        },
      });
    },
  } as unknown as Pool;
  return { pool, transactions };
}

/** A request as it reaches a handler: past requireOperator and permissionGuard. */
function requestTo(
  method: string,
  url: string,
  required: Requirement | null = { all: ['content.write'] },
): FastifyRequest {
  const session = {
    orgId: ORG,
    membershipId: MEMBER,
    createdAt: '2026-11-24T00:00:00.000Z',
  } as unknown as OperatorSession;
  return {
    method,
    routeOptions: { url },
    operator: session,
    permission: required === null ? null : { required },
    log: { warn: () => undefined, error: () => undefined },
  } as unknown as FastifyRequest;
}

/** The API's context on `pool`, with its clock at `at`. */
const contextOn = (pool: Pool, at = new Date('2026-11-24T00:00:00.000Z')): AppContext =>
  ({
    db: databaseOn(pool),
    now: () => at,
  }) as unknown as AppContext;

const folderEvent = {
  actorType: 'operator',
  actorId: MEMBER,
  objectType: 'folder',
  objectId: 'a-folder-id',
  result: 'success',
} as const;
const CREATED = {
  ...folderEvent,
  action: 'folder.create',
  detail: null,
} as const satisfies AuditInput;
const DELETED = {
  ...folderEvent,
  action: 'folder.delete',
  detail: { movedToRoot: 0 },
} as const satisfies AuditInput;

describe('an operator write on changeOrg (SCR-34)', () => {
  it('sends the role re-check first, then the change, then the audit row it returned, then COMMIT', async () => {
    const { pool, transactions } = fakePool();
    const value = await changeAsOperator(
      contextOn(pool),
      requestTo('POST', ROUTES.folders),
      async (tx, role) => {
        await tx.query('INSERT FOLDER');
        return { value: `made by an ${role}`, audit: CREATED };
      },
    );
    expect(value).toBe('made by an editor');
    expect(transactions).toEqual([
      [
        'BEGIN',
        SET_ORG,
        'ROLE RE-CHECK',
        'LICENCE CHECK',
        'INSERT FOLDER',
        'AUDIT folder.create',
        'COMMIT',
      ],
    ]);
  });

  it('takes the membership lock before the re-check when the write asks for it', async () => {
    const { pool, transactions } = fakePool('owner');
    await changeAsOperator(
      contextOn(pool),
      requestTo('POST', ROUTES.invites, { all: ['member.manage'] }),
      () =>
        Promise.resolve({
          value: undefined,
          audit: {
            actorType: 'operator',
            actorId: MEMBER,
            action: 'invite.create',
            objectType: 'invite',
            objectId: 'an-invite-id',
            result: 'success',
            detail: { role: 'viewer' },
          },
        }),
      { lockMembership: true },
    );
    expect(transactions).toEqual([
      [
        'BEGIN',
        SET_ORG,
        'MEMBERSHIP LOCK',
        'ROLE RE-CHECK',
        'LICENCE CHECK',
        'AUDIT invite.create',
        'COMMIT',
      ],
    ]);
  });

  // Section 2.1 B: a refusal that must leave a trace is returned as the value, with its event,
  // and thrown once the transaction has committed.
  it('commits the trace of a refusal returned as the value, which the route then throws', async () => {
    const { pool, transactions } = fakePool();
    const refusal = new PermissionDeniedError({ keys: [], reason: 'role', always: false });
    const decision = await changeAsOperator<Decision<number>>(
      contextOn(pool),
      requestTo('POST', ROUTES.folders),
      () => Promise.resolve({ value: refuse(refusal), audit: { ...CREATED, result: 'denied' } }),
    );
    expect(decision).toEqual({ ok: false, error: refusal });
    expect(transactions).toEqual([
      ['BEGIN', SET_ORG, 'ROLE RE-CHECK', 'LICENCE CHECK', 'AUDIT folder.create', 'COMMIT'],
    ]);
  });

  it('a role taken away since the guard: nothing of the write runs, and the refusal is recorded on its own (SCR-32)', async () => {
    const { pool, transactions } = fakePool('viewer');
    let ran = false;
    await expect(
      changeAsOperator(contextOn(pool), requestTo('POST', ROUTES.folders), () => {
        ran = true;
        return Promise.resolve({ value: 1, audit: CREATED });
      }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(ran).toBe(false);
    expect(transactions).toEqual([
      ['BEGIN', SET_ORG, 'ROLE RE-CHECK', 'ROLLBACK'],
      ['BEGIN', SET_ORG, 'AUDIT security.permission_denied', 'COMMIT'],
    ]);
  });

  // Step 17's table, held at run time: the permit carries the row's `audit`.
  it('refuses a write that records an action its row of ROUTE_PERMISSIONS does not state', async () => {
    const message =
      'changeOrg: the change recorded folder.delete, which the row of POST /api/folders in ROUTE_PERMISSIONS (apps/api/src/auth/permissions.ts) does not state: it states folder.create. Name every action the route writes in that statement, and give a new one its case in tests/integration/audit-failure.test.ts; or correct the event. Nothing was committed.';
    const returned = fakePool();
    await expect(
      changeAsOperator(contextOn(returned.pool), requestTo('POST', ROUTES.folders), () =>
        Promise.resolve({ value: 1, audit: DELETED }),
      ),
    ).rejects.toThrow(message);
    expect(returned.transactions[0]?.at(-1)).toBe('ROLLBACK');
  });

  it('fails closed outside the permission guard, and on a route with no row, before any statement', async () => {
    const { pool, transactions } = fakePool();
    const write = (): Promise<Change<number>> => Promise.resolve({ value: 1, audit: CREATED });
    await expect(
      changeAsOperator(contextOn(pool), requestTo('POST', ROUTES.folders, null), write),
    ).rejects.toThrow('a write ran outside the permission guard');
    await expect(
      changeAsOperator(contextOn(pool), requestTo('POST', '/api/no-such-route'), write),
    ).rejects.toThrow('a write ran outside the permission guard');
    // A handler cannot name a requirement of its own (SEC-5), and one smuggled past the types
    // does not replace the guard's own decision.
    await expect(
      changeAsOperator(contextOn(pool), requestTo('POST', ROUTES.folders, null), write, {
        // @ts-expect-error WriteOptions has no requirement: the re-check is the guard's (SEC-5)
        required: { all: ['content.write'] },
      }),
    ).rejects.toThrow('a write ran outside the permission guard');
    expect(transactions).toEqual([]);
  });
});

/**
 * The read-only rule in the permit's re-check (docs/licence-phase-1-build-spec.md sections 6.1
 * and 6.5): after the role, before the route's work, on the write's own transaction, by the
 * API's clock; a 409 that rolls back and is recorded nowhere.
 */
describe('the read-only rule of a write (licence spec 6.1)', () => {
  const at = (iso: string): Date => new Date(iso);
  /** A licence that counted from 2025 and ended in June 2026: locked at the default clock. */
  const ENDED: LicenceRow = {
    ...COUNTING_LICENCE,
    starts_at: at('2025-01-01T00:00:00.000Z'),
    ends_at: at('2026-06-01T00:00:00.000Z'),
  };
  /** A change the gate must never let run. */
  const mustNotRun = (): Promise<Change<number>> => {
    throw new Error('the route ran past the read-only rule');
  };
  const folderCreated = (): Promise<Change<number>> =>
    Promise.resolve({ value: 1, audit: CREATED });

  it('[B26.1] refuses an `active` row of a try-out organisation with 409 licence_required, recording nothing', async () => {
    const { pool, transactions } = fakePool('editor', []);
    const refused: unknown = await changeAsOperator(
      contextOn(pool),
      requestTo('POST', ROUTES.folders),
      mustNotRun,
    ).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(HttpError);
    expect(refused).toMatchObject({
      statusCode: 409,
      code: 'licence_required',
      message: 'This organisation has no licence yet. It is read-only. Ask TINNOX to switch it on.',
    });
    // One transaction, rolled back: no refusal row is written in a second one (D3).
    expect(transactions).toEqual([
      ['BEGIN', SET_ORG, 'ROLE RE-CHECK', 'LICENCE CHECK', 'ROLLBACK'],
    ]);
  });

  it('[B26.1] refuses it in a locked organisation, saying the licence has ended', async () => {
    const { pool, transactions } = fakePool('editor', [ENDED]);
    await expect(
      changeAsOperator(contextOn(pool), requestTo('POST', ROUTES.folders), mustNotRun),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: 'licence_required',
      message: "This organisation's licence has ended. It is read-only. Ask TINNOX to renew it.",
    });
    expect(transactions).toEqual([
      ['BEGIN', SET_ORG, 'ROLE RE-CHECK', 'LICENCE CHECK', 'ROLLBACK'],
    ]);
  });

  it('takes the membership lock and the role first, then the licence, when the write locks', async () => {
    const { pool, transactions } = fakePool('owner', []);
    await expect(
      changeAsOperator(
        contextOn(pool),
        requestTo('POST', ROUTES.invites, { all: ['member.manage'] }),
        mustNotRun,
        { lockMembership: true },
      ),
    ).rejects.toMatchObject({ code: 'licence_required' });
    expect(transactions).toEqual([
      ['BEGIN', SET_ORG, 'MEMBERSHIP LOCK', 'ROLE RE-CHECK', 'LICENCE CHECK', 'ROLLBACK'],
    ]);
  });

  it('keeps a role refusal first: a Viewer of a try-out organisation is refused by role, and recorded', async () => {
    const { pool, transactions } = fakePool('viewer', []);
    await expect(
      changeAsOperator(contextOn(pool), requestTo('POST', ROUTES.folders), mustNotRun),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    // The licence is never read: the role refused first, and its row is written on its own.
    expect(transactions).toEqual([
      ['BEGIN', SET_ORG, 'ROLE RE-CHECK', 'ROLLBACK'],
      ['BEGIN', SET_ORG, 'AUDIT security.permission_denied', 'COMMIT'],
    ]);
  });

  it('never reads the licence for an `always` row or a `route` row', async () => {
    for (const [method, url, required] of [
      ['DELETE', ROUTES.folderPattern, { all: ['content.delete'] }],
      ['POST', ROUTES.emergencyMessages, { all: ['emergency.trigger'] }],
      ['POST', ROUTES.push, { all: ['push.publish'] }],
      ['POST', ROUTES.media, { all: ['content.write'] }],
    ] as const) {
      for (const licences of [[], [ENDED]]) {
        const { pool, transactions } = fakePool('owner', licences);
        const value = await changeAsOperator(
          contextOn(pool),
          requestTo(method, url, required),
          () => Promise.resolve({ value: 'went on', audit: unaudited('nothing_changed') }),
        );
        expect(value, `${method} ${url}`).toBe('went on');
        expect(transactions, `${method} ${url}`).toEqual([
          ['BEGIN', SET_ORG, 'ROLE RE-CHECK', 'COMMIT'],
        ]);
      }
    }
  });

  it('judges by the API clock, ctx.now(), not the wall clock', async () => {
    // A licence of 2030: at the wall clock it has not started, so only ctx.now() passes it.
    const future: LicenceRow = {
      ...COUNTING_LICENCE,
      starts_at: at('2030-01-01T00:00:00.000Z'),
      ends_at: at('2030-06-01T00:00:00.000Z'),
    };
    const write = async (now: string): Promise<unknown> => {
      const { pool } = fakePool('editor', [future]);
      return changeAsOperator(
        contextOn(pool, at(now)),
        requestTo('POST', ROUTES.folders),
        folderCreated,
      ).catch((error: unknown) => error);
    };
    expect(await write('2030-03-01T00:00:00.000Z')).toBe(1);
    // The last instant it counts, and the first it does not: half-open.
    expect(await write('2030-05-31T23:59:59.999Z')).toBe(1);
    expect(await write('2030-06-01T00:00:00.000Z')).toMatchObject({
      message: LICENCE_REQUIRED_MESSAGES.locked,
    });
    expect(await write('2029-12-31T23:59:59.999Z')).toMatchObject({
      message: LICENCE_REQUIRED_MESSAGES.tryout,
    });
  });

  it('reads nothing of the request: an own, an unknown and another organisation’s id get the same answer', async () => {
    const answers: unknown[] = [];
    const sent: string[][][] = [];
    for (const id of [
      '00000000-0000-4000-8000-0000000000f1',
      '00000000-0000-4000-8000-0000000000f2',
      '00000000-0000-4000-8000-0000000000f3',
    ]) {
      const { pool, transactions } = fakePool('editor', []);
      const request = {
        ...requestTo('PATCH', ROUTES.folderPattern),
        params: { id },
        body: { name: `folder ${id}` },
      } as unknown as FastifyRequest;
      const refused: unknown = await changeAsOperator(contextOn(pool), request, mustNotRun).catch(
        (error: unknown) => error,
      );
      if (!(refused instanceof HttpError)) throw new Error('the write was not refused');
      answers.push({ status: refused.statusCode, code: refused.code, message: refused.message });
      sent.push(transactions);
    }
    expect(answers[0]).toEqual({
      status: 409,
      code: 'licence_required',
      message: LICENCE_REQUIRED_MESSAGES.tryout,
    });
    expect(answers[1]).toEqual(answers[0]);
    expect(answers[2]).toEqual(answers[0]);
    expect(sent[1]).toEqual(sent[0]);
    expect(sent[2]).toEqual(sent[0]);
  });

  it('reads a row with no rule as `active`, so a row that lost its rule fails closed', async () => {
    const { pool } = fakePool('editor', []);
    await expect(
      readOrg(databaseOn(pool), ORG, (tx) => assertLicenceAllows(tx, undefined, at('2026-11-24'))),
    ).rejects.toMatchObject({ code: 'licence_required' });
    for (const rule of ['always', 'route'] as const) {
      const quiet = fakePool('editor', []);
      await readOrg(databaseOn(quiet.pool), ORG, (tx) =>
        assertLicenceAllows(tx, rule, at('2026-11-24')),
      );
      expect(quiet.transactions.flat()).not.toContain('LICENCE CHECK');
    }
  });

  it('says what the customer reads (spec 6.5)', () => {
    expect(LICENCE_REQUIRED_MESSAGES).toEqual({
      tryout: 'This organisation has no licence yet. It is read-only. Ask TINNOX to switch it on.',
      locked: "This organisation's licence has ended. It is read-only. Ask TINNOX to renew it.",
      trialEnded: "This organisation's trial has ended. It is read-only. Ask TINNOX for a licence.",
    });
    for (const state of ['tryout', 'locked'] as const) {
      expect(licenceRequired(state, false)).toMatchObject({
        statusCode: 409,
        code: 'licence_required',
        message: LICENCE_REQUIRED_MESSAGES[state],
      });
    }
    // Locked after a trial alone: the trial's own sentence (docs/licence-trials-design.md 3.7).
    expect(licenceRequired('locked', true)).toMatchObject({
      statusCode: 409,
      code: 'licence_required',
      message: "This organisation's trial has ended. It is read-only. Ask TINNOX for a licence.",
    });
  });
});

// Never called: these lines are for the type checker.
describe('the permit of a write comes from the role guard only (SCR-34)', () => {
  it('a route cannot run a change without it, nor make one of its own', () => {
    const cases = async (ctx: AppContext, request: FastifyRequest): Promise<void> => {
      const change = (tx: OrgTx): Promise<Change<number>> =>
        tx.query('SELECT 1').then(() => ({ value: 1, audit: unaudited('nothing_changed') }));
      await changeAsOperator(ctx, request, change);
      // @ts-expect-error changeOrg takes the permit, and a route has none to give
      await changeOrg(ctx.db, ORG, change);
      // @ts-expect-error the requirement the guard resolved is not a permit
      await changeOrg(ctx.db, ORG, request.permission!, change);
      // @ts-expect-error nor is a re-check a route wrote for itself: only issueWritePermit makes one
      await changeOrg(ctx.db, ORG, { recheck: () => Promise.resolve('owner') }, change);
      // @ts-expect-error a change by an operator returns { value, audit }, not a bare value
      await changeAsOperator(ctx, request, () => Promise.resolve(1));
    };
    expect(cases).toBeTypeOf('function');
    expectTypeOf<Requirement>().not.toExtend<WritePermit<Role>>();
  });
});
