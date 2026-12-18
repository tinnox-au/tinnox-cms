/**
 * What a publication is refused for by the organisation's licences (./publishing.ts; licence spec
 * 6.3 and 6.5): the one issue, its words and path, its answer and its audit row, and its read on a
 * fake connection by the clock it is given. Publish and push through the API, with the replay of
 * an Idempotency-Key, are tests/integration/licence-content.test.ts.
 */
import { PushIssueSchema } from '@tinnox/contracts';
import { readOrg } from '@tinnox/db';
import { databaseOn, testOrgId, type Pool } from '@tinnox/db/testing';
import { describe, expect, it } from 'vitest';
import { COUNTING_LICENCE, readsLicences } from './change.test-support.ts';
import type { AppContext } from './context.ts';
import { HttpError } from './errors.ts';
import type { LicenceRow } from './licence.ts';
import {
  auditRejectedPublication,
  issueDetails,
  licenceIssuesOf,
  publicationRejected,
  readLicenceIssues,
} from './publishing.ts';

/** What the customer reads (spec 6.5), written out: the API's own constant would test itself. */
const SAYS = {
  tryout: 'This organisation has no licence yet. It is read-only. Ask TINNOX to switch it on.',
  locked: "This organisation's licence has ended. It is read-only. Ask TINNOX to renew it.",
} as const;

const MEMBER = '00000000-0000-4000-8000-00000000000a';
const DISPLAY = '00000000-0000-4000-8000-0000000000d1';
const PLAYLIST = '00000000-0000-4000-8000-0000000000c1';
const SCHEDULE = '00000000-0000-4000-8000-0000000000e1';
const LAYOUT = '00000000-0000-4000-8000-0000000000f1';

describe('licenceIssuesOf', () => {
  it('finds nothing to refuse while the organisation is active', () => {
    for (const path of ['playlist', 'schedule', 'layout'] as const) {
      expect(licenceIssuesOf('active', path), path).toEqual([]);
    }
  });

  it('gives a try-out or locked organisation one issue, licence_required with the sentence of its state, at the path of what was to be published', () => {
    for (const state of ['tryout', 'locked'] as const) {
      for (const path of ['playlist', 'schedule', 'layout'] as const) {
        const issues = licenceIssuesOf(state, path);
        expect(issues, `${state} ${path}`).toEqual([
          { index: null, code: 'licence_required', message: SAYS[state], path },
        ]);
        // The shape of a push's issue and of a publish's error detail.
        const [detail] = issueDetails(issues);
        expect(detail).toEqual({ path, message: SAYS[state], code: 'licence_required' });
        expect(PushIssueSchema.safeParse(detail).success).toBe(true);
      }
    }
  });

  it('answers a publish with 422 publication_rejected, the sentence as its message and the issue as its one detail', () => {
    const refusal = publicationRejected(licenceIssuesOf('locked', 'playlist'));
    expect(refusal).toBeInstanceOf(HttpError);
    expect(refusal).toMatchObject({
      statusCode: 422,
      code: 'publication_rejected',
      message: SAYS.locked,
      details: [{ path: 'playlist', message: SAYS.locked, code: 'licence_required' }],
    });
  });

  it('is audited as any rejected publication: its code as the one reason, never its sentence', () => {
    for (const [scheduleId, layoutId, objectType, objectId] of [
      [null, null, 'playlist', PLAYLIST],
      [SCHEDULE, null, 'schedule', SCHEDULE],
      [null, LAYOUT, 'layout', LAYOUT],
    ] as const) {
      expect(
        auditRejectedPublication({
          membershipId: MEMBER,
          playlistId: PLAYLIST,
          scheduleId,
          layoutId,
          displayId: DISPLAY,
          issues: licenceIssuesOf('tryout', objectType),
          via: 'push',
        }),
      ).toEqual({
        actorType: 'operator',
        actorId: MEMBER,
        action: 'publication.create',
        objectType,
        objectId,
        result: 'failure',
        detail: { displayId: DISPLAY, reasons: ['licence_required'], via: 'push' },
      });
    }
  });
});

describe('readLicenceIssues on a connection', () => {
  const ORG = testOrgId('00000000-0000-4000-8000-000000000003');

  /** A pool whose transaction answers the licence read with `rows`, and what it was sent. */
  function poolAnswering(rows: readonly LicenceRow[]) {
    const sent: string[] = [];
    const pool = {
      connect: () =>
        Promise.resolve({
          on: () => undefined,
          removeListener: () => undefined,
          release: () => undefined,
          query: (text: string) => {
            sent.push(text);
            return Promise.resolve({ rows: readsLicences(text) ? [...rows] : [] });
          },
        }),
    } as unknown as Pool;
    return { db: databaseOn(pool), sent };
  }

  /** The API's clock at `iso`: the only part of the context the read uses. */
  const clockAt = (iso: string): AppContext =>
    ({ now: () => new Date(iso) }) as unknown as AppContext;

  it('judges the organisation by the API clock it is given, on the handle it is given', async () => {
    const { db, sent } = poolAnswering([COUNTING_LICENCE]);
    // COUNTING_LICENCE counts from 2026 to the start of 2028.
    expect(
      await readOrg(db, ORG, (tx) =>
        readLicenceIssues(tx, clockAt('2027-06-01T00:00:00.000Z'), 'playlist'),
      ),
    ).toEqual([]);
    expect(
      await readOrg(db, ORG, (tx) =>
        readLicenceIssues(tx, clockAt('2028-06-01T00:00:00.000Z'), 'layout'),
      ),
    ).toEqual(licenceIssuesOf('locked', 'layout'));
    expect(sent.filter(readsLicences)).toHaveLength(2);
  });

  it('refuses an organisation with no licence as a try-out', async () => {
    const { db } = poolAnswering([]);
    expect(
      await readOrg(db, ORG, (tx) =>
        readLicenceIssues(tx, clockAt('2027-06-01T00:00:00.000Z'), 'schedule'),
      ),
    ).toEqual(licenceIssuesOf('tryout', 'schedule'));
  });
});
