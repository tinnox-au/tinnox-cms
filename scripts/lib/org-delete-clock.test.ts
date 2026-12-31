/**
 * The dates and refusals of org-delete, to the second (docs/customer-deletion-design.md section 2,
 * "The clock" and the refusal table). Every expected instant is written out by hand.
 */
import { describe, expect, it } from 'vitest';
import {
  clockOf,
  datesOf,
  filesTimeProblem,
  noticeProblems,
  startProblems,
  type Facts,
} from './org-delete-clock.ts';

const at = (text: string): number => Date.parse(text);
const licence = (startsAt: string, endsAt: string) => ({
  screens: 5,
  startsAt: at(startsAt),
  endsAt: at(endsAt),
  trial: false,
});

/** A customer locked since 1 January 2027, 00:00:00 UTC; 90 full days end on 1 April. */
const LOCKED: Facts = {
  now: at('2027-04-01T00:00:00Z'),
  createdAt: at('2025-01-01T00:00:00Z'),
  lastSignIn: at('2026-12-30T00:00:00Z'),
  licences: [licence('2026-01-01T00:00:00Z', '2027-01-01T00:00:00Z')],
  openOffers: [],
  processingMedia: 0,
  newestAudit: at('2027-01-05T00:00:00Z'),
  notice: null,
};
const NOTICE = {
  requestRef: 'DEL-7',
  at: at('2027-04-21T10:00:00Z'), // day 110
  clockFrom: at('2027-01-01T00:00:00Z'),
};
const byNotice = { requestRef: 'DEL-7', basis: 'notice', startedOn: null } as const;

describe('the clock', () => {
  it('of a locked customer runs from the end of the latest licence that had started', () => {
    expect(clockOf(LOCKED)).toEqual({ kind: 'locked', from: at('2027-01-01T00:00:00Z') });
    const two = [...LOCKED.licences, licence('2026-06-01T00:00:00Z', '2027-01-20T00:00:00Z')];
    expect(clockOf({ ...LOCKED, licences: two })?.from).toBe(at('2027-01-20T00:00:00Z'));
  });

  it('is not moved by a licence that was made void before it started', () => {
    const voided = licence('2027-03-01T00:00:00Z', '2027-03-01T00:00:00Z');
    expect(clockOf({ ...LOCKED, licences: [...LOCKED.licences, voided] })?.from).toBe(
      at('2027-01-01T00:00:00Z'),
    );
  });

  it('of a try-out runs from the last sign-in, or from its creation when nobody signed in', () => {
    const tryOut = { ...LOCKED, licences: [] };
    expect(clockOf(tryOut)).toEqual({ kind: 'tryout', from: at('2026-12-30T00:00:00Z') });
    expect(clockOf({ ...tryOut, lastSignIn: null })).toEqual({
      kind: 'tryout',
      from: at('2025-01-01T00:00:00Z'),
    });
  });

  it('does not run while a licence does', () => {
    const running = licence('2027-03-01T00:00:00Z', '2028-03-01T00:00:00Z');
    expect(clockOf({ ...LOCKED, licences: [running] })).toBeNull();
  });

  it('gives the dates of the design: a notice on day 110 makes day 200 the earliest start', () => {
    expect(datesOf(LOCKED)).toEqual({ noticeFrom: at('2027-04-01T00:00:00Z'), startFrom: null });
    expect(datesOf({ ...LOCKED, notice: NOTICE })).toEqual({
      noticeFrom: at('2027-04-01T00:00:00Z'),
      startFrom: at('2027-07-20T10:00:00Z'),
    });
  });
});

describe('a notice', () => {
  it('is taken from the first second after 90 full days, and not a second earlier', () => {
    expect(noticeProblems(LOCKED, 'DEL-7')).toEqual([]);
    const early = { ...LOCKED, now: at('2027-03-31T23:59:59Z') };
    expect(noticeProblems(early, 'DEL-7')).toEqual([
      'the first 90 days have not passed: they run from 2027-01-01T00:00:00.000Z to 2027-04-01T00:00:00.000Z',
    ]);
  });

  it('is refused while a licence runs or starts later', () => {
    const running = {
      ...LOCKED,
      licences: [licence('2027-03-01T00:00:00Z', '2028-03-01T00:00:00Z')],
    };
    expect(noticeProblems(running, 'DEL-7')).toEqual([
      'a licence runs now or starts later: it ends on 2028-03-01T00:00:00.000Z',
    ]);
    const later = {
      ...LOCKED,
      licences: [...LOCKED.licences, licence('2027-05-01T00:00:00Z', '2028-05-01T00:00:00Z')],
    };
    expect(noticeProblems(later, 'DEL-7')).toEqual([
      'a licence runs now or starts later: it ends on 2028-05-01T00:00:00.000Z',
    ]);
  });

  it('is refused while another is recorded, for another case or another clock', () => {
    const noticed = { ...LOCKED, now: at('2027-05-01T00:00:00Z'), notice: NOTICE };
    expect(noticeProblems(noticed, 'DEL-7')).toEqual([]);
    expect(noticeProblems(noticed, 'DEL-8')).toEqual([
      'the notice of case DEL-7 is still recorded: withdraw it first',
    ]);
    const renewed = {
      ...noticed,
      now: at('2028-01-01T00:00:00Z'),
      licences: [...LOCKED.licences, licence('2027-05-02T00:00:00Z', '2027-06-02T00:00:00Z')],
    };
    expect(noticeProblems(renewed, 'DEL-7')).toEqual([
      'the recorded notice of case DEL-7 covers an earlier clock, from 2027-01-01T00:00:00.000Z: withdraw it as overtaken first',
    ]);
  });
});

describe('a start on the notice route', () => {
  const ready = { ...LOCKED, now: at('2027-07-20T10:00:00Z'), notice: NOTICE };

  it('is allowed from the first second 90 full days after the notice, and not a second earlier', () => {
    expect(startProblems(ready, byNotice)).toEqual([]);
    expect(startProblems({ ...ready, now: at('2027-07-20T09:59:59Z') }, byNotice)).toEqual([
      'the 90 days after the notice have not passed: the earliest start is 2027-07-20T10:00:00.000Z',
    ]);
  });

  it('needs the notice of this case', () => {
    expect(startProblems({ ...ready, notice: null }, byNotice)).toEqual(['no notice is recorded']);
    expect(startProblems(ready, { ...byNotice, requestRef: 'DEL-8' })).toEqual([
      'the recorded notice is of another case, DEL-7',
    ]);
  });

  it('is refused after a renewal, also one that has ended again, and after a try-out sign-in', () => {
    const renewed = {
      ...ready,
      licences: [...LOCKED.licences, licence('2027-05-01T00:00:00Z', '2027-05-02T00:00:00Z')],
    };
    expect(startProblems(renewed, byNotice)).toEqual([
      'the first 90 days have not passed: they run from 2027-05-02T00:00:00.000Z to 2027-07-31T00:00:00.000Z',
      'the recorded notice covers an earlier clock, from 2027-01-01T00:00:00.000Z',
    ]);
    const tryOut = {
      ...ready,
      licences: [],
      lastSignIn: at('2027-01-01T00:00:00Z'),
    };
    expect(startProblems(tryOut, byNotice)).toEqual([]);
    expect(startProblems({ ...tryOut, lastSignIn: at('2027-01-01T00:00:01Z') }, byNotice)).toEqual([
      'the recorded notice covers an earlier clock, from 2027-01-01T00:00:00.000Z',
    ]);
  });

  it('is refused with an offer that is not withdrawn, and with media still being checked', () => {
    expect(
      startProblems({ ...ready, openOffers: ['offer-1', 'offer-2'], processingMedia: 1 }, byNotice),
    ).toEqual([
      'offers are not withdrawn: offer-1, offer-2. Withdraw each with licence-offer-withdraw, paid ones too',
      '1 media item is still being checked: wait until it is done',
    ]);
  });
});

describe('a start on the other bases', () => {
  it('on a written request skips the waits and the notice, and nothing else', () => {
    const written = { requestRef: 'DEL-8', basis: 'written_request', startedOn: null } as const;
    const young = { ...LOCKED, now: at('2027-01-02T00:00:00Z') };
    expect(startProblems(young, written)).toEqual([]);
    expect(
      startProblems({ ...young, processingMedia: 2, openOffers: ['offer-1'] }, written),
    ).toEqual([
      'offers are not withdrawn: offer-1. Withdraw each with licence-offer-withdraw, paid ones too',
      '2 media items are still being checked: wait until they are done',
    ]);
    const upcoming = [licence('2027-02-01T00:00:00Z', '2028-02-01T00:00:00Z')];
    expect(startProblems({ ...young, licences: upcoming }, written)).toHaveLength(1);
  });

  it('on a restored copy needs a first start after everything the copy knows, and not in the future', () => {
    const restore = (startedOn: string) =>
      ({ requestRef: 'DEL-8', basis: 'restore', startedOn: at(startedOn) }) as const;
    expect(
      startProblems({ ...LOCKED, processingMedia: 3 }, restore('2027-01-05T00:00:01Z')),
    ).toEqual([]);
    expect(startProblems(LOCKED, restore('2027-01-05T00:00:00Z'))).toEqual([
      'the copy knows of something at 2027-01-05T00:00:00.000Z, which is not before --started-on: this may not be the copy, the customer or the time of the register',
    ]);
    expect(startProblems(LOCKED, restore('2027-04-01T00:00:01Z'))).toEqual([
      '--started-on is in the future',
    ]);
  });
});

describe("the time of the server's line", () => {
  const start = at('2027-07-20T10:00:00Z');
  const now = at('2027-07-20T12:00:00Z');
  it('is after the start, not in the future and not older than an hour', () => {
    expect(filesTimeProblem(at('2027-07-20T11:00:00Z'), start, now)).toBeNull();
    expect(filesTimeProblem(at('2027-07-20T10:59:59Z'), start, now)).toMatch(/older than an hour/);
    expect(filesTimeProblem(at('2027-07-20T12:00:01Z'), start, now)).toMatch(/future/);
    expect(filesTimeProblem(at('2027-07-20T11:30:00Z'), at('2027-07-20T11:30:00Z'), now)).toMatch(
      /not taken after the start/,
    );
  });
});
