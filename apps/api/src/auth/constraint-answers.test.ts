/**
 * The constraints option of changeAsOperator (adoption plan section 2.3, step 26): a route
 * names the registered constraints it answers, and the wrapper maps them through
 * classifyDbError, so no route reads a SQLSTATE code or a constraint name. The statements run
 * on a fake connection whose write fails with the error under test.
 */
import { ROUTES } from '@tinnox/contracts';
import { databaseOn, testOrgId, type Pool } from '@tinnox/db/testing';
import type { FastifyRequest } from 'fastify';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { COUNTING_LICENCE, readsLicences } from '../change.test-support.ts';
import type { AppContext } from '../context.ts';
import { HttpError } from '../errors.ts';
import { changeAsOperator, type ConstraintAnswers } from './permissions.ts';
import type { OperatorSession } from './session.ts';

const MEMBER = '00000000-0000-4000-8000-00000000000a';

/** A pool whose role re-check passes and whose write fails with `failure`. */
function failingWrite(failure: Error): AppContext {
  const pool = {
    connect: () =>
      Promise.resolve({
        on: () => undefined,
        removeListener: () => undefined,
        release: () => undefined,
        query: (text: string) => {
          if (text.includes('FROM membership WHERE id = $1')) {
            return Promise.resolve({ rows: [{ role: 'owner', removed_at: null, cut_off: false }] });
          }
          if (readsLicences(text)) return Promise.resolve({ rows: [COUNTING_LICENCE] });
          return text === 'WRITE' ? Promise.reject(failure) : Promise.resolve({ rows: [] });
        },
      }),
  } as unknown as Pool;
  return {
    db: databaseOn(pool),
    now: () => new Date('2026-11-24T00:00:00.000Z'),
  } as unknown as AppContext;
}

/** The level and fields of each line a request logged. */
type Logged = [level: 'warn' | 'error', fields: unknown];

/** POST /api/folders, as the role guard lets it through. */
function folderRequest(logged: Logged[] = []): FastifyRequest {
  return {
    method: 'POST',
    routeOptions: { url: ROUTES.folders },
    operator: {
      orgId: testOrgId('00000000-0000-4000-8000-000000000001'),
      membershipId: MEMBER,
      createdAt: '2026-11-24T00:00:00.000Z',
    } as unknown as OperatorSession,
    permission: { required: { all: ['content.write'] }, audit: { actions: ['folder.create'] } },
    log: {
      warn: (fields: unknown) => logged.push(['warn', fields]),
      error: (fields: unknown) => logged.push(['error', fields]),
    },
  } as unknown as FastifyRequest;
}

/** What the server sends when it refuses a statement, as the pg driver parses it. */
function serverError(code: string, constraint?: string): pg.DatabaseError {
  const error = new pg.DatabaseError(`server refused (${code})`, 0, 'error');
  error.code = code;
  error.constraint = constraint;
  return error;
}

const nameTaken = (): HttpError => new HttpError('conflict', 'Taken.');
const ANSWERS = { folder_org_name_key: nameTaken } as const satisfies ConstraintAnswers;

/** Runs a folder write that fails with `failure`, and returns what it threw. */
async function thrownBy(
  failure: Error,
  constraints?: ConstraintAnswers,
  logged?: Logged[],
): Promise<unknown> {
  try {
    await changeAsOperator(
      failingWrite(failure),
      folderRequest(logged),
      async (tx) => {
        await tx.query('WRITE');
        throw new Error('the write was expected to fail');
      },
      constraints === undefined ? undefined : { constraints },
    );
  } catch (error) {
    return error;
  }
  throw new Error('the change did not fail');
}

describe('the constraints option of changeAsOperator (step 26)', () => {
  it("answers a registered constraint the route maps with the route's answer", async () => {
    const thrown = await thrownBy(serverError('23505', 'folder_org_name_key'), ANSWERS);
    expect(thrown).toBeInstanceOf(HttpError);
    expect(thrown).toMatchObject({ statusCode: 409, code: 'conflict', message: 'Taken.' });
  });

  it("leaves the database's error of a constraint the route does not map: a 500", async () => {
    // Registered, but not mapped by this route.
    const other = serverError('23505', 'tag_org_scope_name_key');
    expect(await thrownBy(other, ANSWERS)).toBe(other);
    // Not registered at all, and a registered name raised with another SQLSTATE.
    const unregistered = serverError('23505', 'folder_pkey');
    expect(await thrownBy(unregistered, ANSWERS)).toBe(unregistered);
    const wrongState = serverError('23503', 'folder_org_name_key');
    expect(await thrownBy(wrongState, ANSWERS)).toBe(wrongState);
    // And with no option at all.
    const taken = serverError('23505', 'folder_org_name_key');
    expect(await thrownBy(taken)).toBe(taken);
  });

  it('maps only what the server raised: a look-alike with the code and the name is not mapped', async () => {
    const lookalike = Object.assign(new Error('duplicate key'), {
      code: '23505',
      constraint: 'folder_org_name_key',
    });
    expect(await thrownBy(lookalike, ANSWERS)).toBe(lookalike);
  });

  it.each([
    ['a lock timeout', '55P03'],
    ['a deadlock', '40P01'],
  ])('answers %s (%s) with 503 service_unavailable and Retry-After 2', async (_, code) => {
    expect(await thrownBy(serverError(code), ANSWERS)).toMatchObject({
      statusCode: 503,
      code: 'service_unavailable',
      headers: { 'retry-after': '2' },
    });
  });

  it('logs a lock timeout as a warning and a deadlock, a fault of our lock order, as an error that names it (CMS-323)', async () => {
    const logged: Logged[] = [];
    await thrownBy(serverError('55P03'), ANSWERS, logged);
    await thrownBy(serverError('40P01'), ANSWERS, logged);
    expect(logged).toEqual([
      ['warn', { pgCode: '55P03' }],
      ['error', { pgCode: '40P01', dbFailure: 'deadlock' }],
    ]);
  });

  it('passes through serialization failures and statement timeouts unchanged', async () => {
    for (const code of ['40001', '57014']) {
      const failure = serverError(code);
      expect(await thrownBy(failure, ANSWERS)).toBe(failure);
    }
  });
});
