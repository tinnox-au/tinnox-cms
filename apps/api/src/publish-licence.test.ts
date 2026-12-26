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
import { parkingOf, readParking, screenParkedMessage, type LicenceRow } from './licence.ts';
import {
  auditRejectedPublication,
  contentPathOf,
  issueDetails,
  licenceIssuesOf,
  parkAssessment,
  parkedIssues,
  publicationRejected,
  readLicenceIssuesFor,
  type DisplayAssessment,
  type DisplayPlanRow,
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
      expect(licenceIssuesOf('active', false, path), path).toEqual([]);
    }
  });

  it('gives a try-out or locked organisation one issue, licence_required with the sentence of its state, at the path of what was to be published', () => {
    for (const state of ['tryout', 'locked'] as const) {
      for (const path of ['playlist', 'schedule', 'layout'] as const) {
        const issues = licenceIssuesOf(state, false, path);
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
    const refusal = publicationRejected(licenceIssuesOf('locked', false, 'playlist'));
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
          issues: licenceIssuesOf('tryout', false, objectType),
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

/** A licence of `screens` screens that counts from 2026 to the start of 2028. */
const licenceOf = (screens: number): LicenceRow => ({ ...COUNTING_LICENCE, screens });
const AT = new Date('2027-06-01T00:00:00.000Z');
/** Three screens in use, in the Screens list's order. */
const IN_USE = [
  '00000000-0000-4000-8000-0000000000d1',
  '00000000-0000-4000-8000-0000000000d2',
  '00000000-0000-4000-8000-0000000000d3',
] as const;
const [FIRST = '', SECOND = '', THIRD = ''] = IN_USE;

/** What a person reads at a parked screen (section 3.3), written out. */
const PARKED_SAYS = {
  threeOverOne:
    'This screen is parked: 3 screens are connected and this organisation has 1 screen licence, so the 2 added last are parked. It shows a holding screen 30 days after we e-mail that it is parked. New content reaches it once screens are disconnected or TINNOX adds licences.',
  threeOverTwo:
    'This screen is parked: 3 screens are connected and this organisation has 2 screen licences, so the one added last is parked. It shows a holding screen 30 days after we e-mail that it is parked. New content reaches it once screens are disconnected or TINNOX adds licences.',
} as const;

describe('parked screens (docs/licence-parked-screens-design.md sections 3.1 and 3.3)', () => {
  it('[B26.6] parks the screens in use after the first as many as the licences give, in the order given', () => {
    expect([...parkingOf([licenceOf(2)], IN_USE, AT).parked]).toEqual([THIRD]);
    expect([...parkingOf([licenceOf(1)], IN_USE, AT).parked]).toEqual([SECOND, THIRD]);
    expect([...parkingOf([licenceOf(3)], IN_USE, AT).parked]).toEqual([]);
    expect([...parkingOf([licenceOf(10)], IN_USE, AT).parked]).toEqual([]);
  });

  it('names the screens each drop within 14 days will park, from the first drop that parks it, and never a screen parked already', () => {
    const DAY = 24 * 60 * 60 * 1000;
    const at = (days: number) => new Date(AT.getTime() + days * DAY);
    const licence = (screens: number, endDays: number): LicenceRow => ({
      ...COUNTING_LICENCE,
      licence_number: `TNX-0000-${String(screens)}${String(endDays).padStart(3, '0')}`,
      screens,
      ends_at: at(endDays),
    });
    const FOURTH = '00000000-0000-4000-8000-0000000000d4';
    const four = [...IN_USE, FOURTH];
    // Already over: 4 in use on a base of 2 and a top-up of 1 that ends in 10 days. The 4th is
    // parked now; the top-up's end parks the 3rd, and only the 3rd is named.
    const over = parkingOf([licence(2, 300), licence(1, 10)], four, AT);
    expect([...over.parked]).toEqual([FOURTH]);
    expect([...over.parkedFrom]).toEqual([[THIRD, at(10).getTime()]]);
    expect(over.drop).toEqual({ at: at(10).getTime(), limit: 2 });
    // Two drops in the window: each screen from the drop that parks it.
    const two = parkingOf([licence(2, 300), licence(1, 5), licence(1, 12)], four, AT);
    expect([...two.parked]).toEqual([]);
    expect([...two.parkedFrom]).toEqual([
      [FOURTH, at(5).getTime()],
      [THIRD, at(12).getTime()],
    ]);
    // A drop past 14 days is not named yet.
    const late = parkingOf([licence(2, 300), licence(1, 5), licence(1, 20)], four, AT);
    expect([...late.parkedFrom]).toEqual([[FOURTH, at(5).getTime()]]);
  });

  it('parks nothing in try-out or while locked: the whole organisation is refused instead', () => {
    expect(parkingOf([], IN_USE, AT)).toMatchObject({ state: { state: 'tryout' }, inUse: [] });
    expect([...parkingOf([], IN_USE, AT).parked]).toEqual([]);
    const locked = parkingOf([licenceOf(1)], IN_USE, new Date('2028-06-01T00:00:00.000Z'));
    expect(locked.state.state).toBe('locked');
    expect([...locked.parked]).toEqual([]);
  });

  it('says how many are connected, how many licences count and how many are parked, in the singular for one', () => {
    expect(screenParkedMessage(3, 1)).toBe(PARKED_SAYS.threeOverOne);
    expect(screenParkedMessage(3, 2)).toBe(PARKED_SAYS.threeOverTwo);
  });

  it('gives a parked screen one issue, screen_parked, at the path of what was to be published, and any other screen none', () => {
    const parking = parkingOf([licenceOf(2)], IN_USE, AT);
    for (const path of ['playlist', 'schedule', 'layout'] as const) {
      const issues = parkedIssues(parking, THIRD, path);
      expect(issues).toEqual([
        { index: null, code: 'screen_parked', message: PARKED_SAYS.threeOverTwo, path },
      ]);
      const [detail] = issueDetails(issues);
      expect(PushIssueSchema.safeParse(detail).success).toBe(true);
      expect(parkedIssues(parking, FIRST, path)).toEqual([]);
    }
    expect(
      auditRejectedPublication({
        membershipId: MEMBER,
        playlistId: PLAYLIST,
        scheduleId: null,
        layoutId: null,
        displayId: THIRD,
        issues: parkedIssues(parking, THIRD, 'playlist'),
        via: 'publish',
      }).detail,
    ).toEqual({ displayId: THIRD, reasons: ['screen_parked'], via: 'publish' });
  });

  it('shows a parked screen with content in the push plan as blocked by screen_parked alone, with no draft, and leaves the rest as they are', () => {
    const parking = parkingOf([licenceOf(2)], IN_USE, AT);
    const display = (id: string) => ({ id, name: id }) as unknown as DisplayPlanRow;
    const ref = { id: PLAYLIST, name: 'Menu' };
    const assessment = (id: string, state: DisplayAssessment['state']): DisplayAssessment => ({
      display: display(id),
      playlist: state === 'nothing_assigned' ? null : ref,
      schedule: null,
      layout: null,
      state,
      draft: null,
      issues: [],
      current: null,
    });
    for (const state of ['never_pushed', 'changes', 'up_to_date', 'blocked'] as const) {
      expect(parkAssessment(assessment(THIRD, state), parking), state).toEqual({
        ...assessment(THIRD, state),
        state: 'blocked',
        issues: parkedIssues(parking, THIRD, 'playlist'),
      });
      expect(parkAssessment(assessment(FIRST, state), parking)).toEqual(assessment(FIRST, state));
    }
    // Nothing assigned: nothing to push, parked or not.
    expect(parkAssessment(assessment(THIRD, 'nothing_assigned'), parking)).toEqual(
      assessment(THIRD, 'nothing_assigned'),
    );
    expect(contentPathOf({ schedule: null, layout: { id: LAYOUT } })).toBe('layout');
    expect(contentPathOf({ schedule: { id: SCHEDULE }, layout: null })).toBe('schedule');
    expect(contentPathOf({ schedule: null, layout: null })).toBe('playlist');
  });
});

describe('readLicenceIssuesFor on a connection', () => {
  const ORG = testOrgId('00000000-0000-4000-8000-000000000003');

  /**
   * A pool whose transaction answers the licence read with `rows`, which displays use a licence
   * with `inUse` (sec.displays_in_use), and their order with `ordered`, the same list unless
   * given; and what it was sent.
   */
  function poolAnswering(
    rows: readonly LicenceRow[],
    inUse: readonly string[] = [],
    ordered: readonly string[] = inUse,
  ) {
    const sent: string[] = [];
    const pool = {
      connect: () =>
        Promise.resolve({
          on: () => undefined,
          removeListener: () => undefined,
          release: () => undefined,
          query: (text: string) => {
            sent.push(text);
            if (readsLicences(text)) return Promise.resolve({ rows: [...rows] });
            if (text.includes('sec.displays_in_use()')) {
              return Promise.resolve({ rows: inUse.map((id) => ({ display_id: id })) });
            }
            if (text.includes('ORDER BY created_at, id')) {
              return Promise.resolve({ rows: ordered.map((id) => ({ id })) });
            }
            return Promise.resolve({ rows: [] });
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
        readLicenceIssuesFor(tx, clockAt('2027-06-01T00:00:00.000Z'), DISPLAY, 'playlist'),
      ),
    ).toEqual([]);
    expect(
      await readOrg(db, ORG, (tx) =>
        readLicenceIssuesFor(tx, clockAt('2028-06-01T00:00:00.000Z'), DISPLAY, 'layout'),
      ),
    ).toEqual(licenceIssuesOf('locked', false, 'layout'));
    expect(sent.filter(readsLicences)).toHaveLength(2);
  });

  it('refuses an organisation with no licence as a try-out', async () => {
    const { db } = poolAnswering([]);
    expect(
      await readOrg(db, ORG, (tx) =>
        readLicenceIssuesFor(tx, clockAt('2027-06-01T00:00:00.000Z'), DISPLAY, 'schedule'),
      ),
    ).toEqual(licenceIssuesOf('tryout', false, 'schedule'));
  });

  it('puts the screens in the list order for a coming drop too, while none is parked yet', async () => {
    // sec.displays_in_use answers in no order; the Screens list's order says which will be parked.
    const topUp = { ...licenceOf(1), ends_at: new Date('2027-06-11T00:00:00.000Z') };
    const { db } = poolAnswering([licenceOf(2), topUp], [THIRD, SECOND, FIRST], IN_USE);
    const parking = await readOrg(db, ORG, (tx) => readParking(tx, AT));
    expect([...parking.parked]).toEqual([]);
    expect([...parking.parkedFrom.keys()]).toEqual([THIRD]);
  });

  it('refuses a parked screen with screen_parked, after the state, and lets the others through', async () => {
    const { db, sent } = poolAnswering([licenceOf(1)], IN_USE);
    const at = clockAt('2027-06-01T00:00:00.000Z');
    expect(await readOrg(db, ORG, (tx) => readLicenceIssuesFor(tx, at, THIRD, 'playlist'))).toEqual(
      [{ index: null, code: 'screen_parked', message: PARKED_SAYS.threeOverOne, path: 'playlist' }],
    );
    expect(await readOrg(db, ORG, (tx) => readLicenceIssuesFor(tx, at, FIRST, 'playlist'))).toEqual(
      [],
    );
    // A locked organisation is refused for its state, and its screens in use are not read.
    const reads = sent.length;
    expect(
      await readOrg(db, ORG, (tx) =>
        readLicenceIssuesFor(tx, clockAt('2028-06-01T00:00:00.000Z'), THIRD, 'layout'),
      ),
    ).toEqual(licenceIssuesOf('locked', false, 'layout'));
    expect(sent.slice(reads).some((text) => text.includes('sec.displays_in_use()'))).toBe(false);
  });
});
