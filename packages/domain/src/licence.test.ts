import { describe, expect, it } from 'vitest';
import { LICENCE_SCREENS_MAX } from '@tinnox/contracts';
import {
  counts,
  endOfSydneyDay,
  isVoid,
  lastSydneyDayOf,
  licenceStateOf,
  licenceStatusOf,
  limitDropsAcrossGaps,
  limitDropsOf,
  nextLimitDropOf,
  startOfSydneyDay,
  sydneyHourOn,
  started,
  trialCoverOf,
  type LicenceGrant,
} from './licence.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.parse('2027-03-01T00:00:00.000Z');

/** A licence of `screens` from `from` days after NOW until `until` days after NOW. */
const grant = (screens: number, from: number, until: number, trial = false): LicenceGrant => ({
  screens,
  startsAt: NOW + from * DAY,
  endsAt: NOW + until * DAY,
  trial,
});
/** The same, with the reason `trial` (docs/licence-trials-design.md). */
const trialGrant = (screens: number, from: number, until: number): LicenceGrant =>
  grant(screens, from, until, true);

const TRYOUT = { state: 'tryout', limit: 0, activeUntil: null, lockedSince: null };

describe('licenceStateOf', () => {
  it('is a try-out with no licence', () => {
    expect(licenceStateOf([], NOW)).toEqual(TRYOUT);
  });

  it('is a try-out with only a future licence', () => {
    expect(licenceStateOf([grant(10, 1, 30)], NOW)).toEqual(TRYOUT);
  });

  it('is a try-out with only a void licence', () => {
    expect(licenceStateOf([grant(10, -5, -5)], NOW)).toEqual(TRYOUT);
    expect(licenceStateOf([grant(10, -5, -9)], NOW)).toEqual(TRYOUT);
    expect(licenceStateOf([grant(10, 0, 0)], NOW)).toEqual(TRYOUT);
  });

  it('is active with one counting licence, with its screens', () => {
    expect(licenceStateOf([grant(120, -10, 30)], NOW)).toEqual({
      state: 'active',
      limit: 120,
      activeUntil: NOW + 30 * DAY,
      lockedSince: null,
    });
  });

  it('adds up overlapping licences', () => {
    const result = licenceStateOf([grant(100, -10, 30), grant(20, -1, 10)], NOW);
    expect(result.state).toBe('active');
    expect(result.limit).toBe(120);
  });

  it('counts at exactly startsAt and not at exactly endsAt', () => {
    const g = grant(5, 0, 10);
    expect(counts(g, g.startsAt)).toBe(true);
    expect(counts(g, g.startsAt - 1)).toBe(false);
    expect(counts(g, g.endsAt - 1)).toBe(true);
    expect(counts(g, g.endsAt)).toBe(false);
    expect(licenceStateOf([g], g.startsAt)).toMatchObject({ state: 'active', limit: 5 });
    expect(licenceStateOf([g], g.endsAt)).toEqual({
      state: 'locked',
      limit: 0,
      activeUntil: null,
      lockedSince: g.endsAt,
    });
  });

  it('is locked when every licence has ended, since the latest end', () => {
    expect(
      licenceStateOf([grant(10, -100, -50), grant(10, -60, -20), grant(5, -40, -30)], NOW),
    ).toEqual({ state: 'locked', limit: 0, activeUntil: null, lockedSince: NOW - 20 * DAY });
  });

  it('is locked with limit 0 when one licence has ended and another is still to come', () => {
    expect(licenceStateOf([grant(10, -100, -50), grant(50, 5, 100)], NOW)).toEqual({
      state: 'locked',
      limit: 0,
      activeUntil: null,
      lockedSince: NOW - 50 * DAY,
    });
  });

  it('changes nothing for a void licence beside an ended one', () => {
    const ended = grant(10, -100, -50);
    expect(licenceStateOf([ended, grant(10, -10, -10)], NOW)).toEqual(licenceStateOf([ended], NOW));
    // A void licence that "ends" later than the real end does not move lockedSince.
    expect(licenceStateOf([ended, grant(10, -5, -40)], NOW).lockedSince).toBe(NOW - 50 * DAY);
  });

  it('runs activeUntil through back-to-back renewals to the end of the last', () => {
    const result = licenceStateOf([grant(10, -30, 10), grant(10, 10, 40), grant(10, 40, 70)], NOW);
    expect(result).toEqual({
      state: 'active',
      limit: 10,
      activeUntil: NOW + 70 * DAY,
      lockedSince: null,
    });
  });

  it('stops activeUntil at a gap', () => {
    const result = licenceStateOf([grant(10, -30, 10), grant(10, 11, 40)], NOW);
    expect(result.activeUntil).toBe(NOW + 10 * DAY);
  });

  it('lets a longer overlapping licence extend activeUntil past a shorter one', () => {
    const result = licenceStateOf([grant(10, -30, 10), grant(5, 5, 90), grant(1, 80, 120)], NOW);
    expect(result).toMatchObject({ state: 'active', limit: 10, activeUntil: NOW + 120 * DAY });
  });
});

describe('nextLimitDropOf (parked screens, design section 3.10)', () => {
  it('finds the end of a top-up while the base licence carries on, with the limit from then', () => {
    const base = grant(20, -100, 300);
    const topUp = grant(5, -10, 10);
    expect(nextLimitDropOf([base, topUp], NOW, 25)).toEqual({ at: NOW + 10 * DAY, limit: 20 });
    // In any order.
    expect(nextLimitDropOf([topUp, base], NOW, 25)).toEqual({ at: NOW + 10 * DAY, limit: 20 });
  });

  it('is null when the screens in use still fit after the change', () => {
    expect(nextLimitDropOf([grant(20, -100, 300), grant(5, -10, 10)], NOW, 20)).toBeNull();
    expect(nextLimitDropOf([grant(20, -100, 300), grant(5, -10, 10)], NOW, 0)).toBeNull();
  });

  it('counts a drop by how many more screens would be parked than are parked now', () => {
    // Already over: 30 in use on 25 licences (5 parked); the top-up's end parks 5 more.
    expect(nextLimitDropOf([grant(20, -100, 300), grant(5, -10, 10)], NOW, 30)).toEqual({
      at: NOW + 10 * DAY,
      limit: 20,
    });
    // A licence that starts adds screens, and its end only goes back to today's limit: no
    // more screens are parked than now, so neither is a drop.
    expect(nextLimitDropOf([grant(20, -100, 300), grant(5, 10, 20)], NOW, 30)).toBeNull();
  });

  it('is null when a renewal written ahead starts as the old licence ends', () => {
    expect(nextLimitDropOf([grant(25, -100, 10), grant(25, 10, 400)], NOW, 25)).toBeNull();
    // A smaller renewal is a drop, at the change.
    expect(nextLimitDropOf([grant(25, -100, 10), grant(20, 10, 400)], NOW, 25)).toEqual({
      at: NOW + 10 * DAY,
      limit: 20,
    });
  });

  it('is null for a drop to no licence at all, which is the lock, and for anything after it', () => {
    expect(nextLimitDropOf([grant(25, -100, 10)], NOW, 25)).toBeNull();
    // Cover runs out on day 10; a smaller licence from day 15 comes after the lock.
    expect(nextLimitDropOf([grant(25, -100, 10), grant(5, 15, 400)], NOW, 25)).toBeNull();
  });

  it('is null unless the organisation is active now', () => {
    expect(nextLimitDropOf([], NOW, 3)).toBeNull();
    expect(nextLimitDropOf([grant(5, 1, 30)], NOW, 10)).toBeNull();
    expect(nextLimitDropOf([grant(5, -30, -1)], NOW, 10)).toBeNull();
  });

  it('never counts a void licence, and takes the first of several drops', () => {
    expect(
      nextLimitDropOf([grant(20, -100, 300), grant(1000, -5, -5), grant(5, -10, 10)], NOW, 25),
    ).toEqual({ at: NOW + 10 * DAY, limit: 20 });
    expect(
      nextLimitDropOf([grant(10, -100, 300), grant(5, -10, 30), grant(5, -10, 10)], NOW, 20),
    ).toEqual({ at: NOW + 10 * DAY, limit: 15 });
  });

  it('refuses a count of screens in use that is not one', () => {
    for (const inUse of [-1, 1.5, Number.NaN]) {
      expect(() => nextLimitDropOf([grant(5, -1, 1)], NOW, inUse)).toThrow(RangeError);
    }
  });
});

describe('limitDropsOf: every coming drop, so each screen is warned before its own', () => {
  it('lists each drop that parks more screens than any moment before it, in time order', () => {
    // 25 in use on 15 + 5 + 5: the first top-up's end parks 5, the second's 5 more.
    const grants = [grant(15, -100, 300), grant(5, -10, 10), grant(5, -10, 12)];
    expect(limitDropsOf(grants, NOW, 25)).toEqual([
      { at: NOW + 10 * DAY, limit: 20 },
      { at: NOW + 12 * DAY, limit: 15 },
    ]);
    expect(nextLimitDropOf(grants, NOW, 25)).toEqual({ at: NOW + 10 * DAY, limit: 20 });
  });

  it('leaves out a later drop that parks no more than an earlier one did, after the limit rose between', () => {
    // Day 5: 20 → parks 5. Day 7: a licence of 5 starts (back to 25). Day 9: it ends (20 again):
    // no more than day 5 parked, so not a drop of its own. Day 11: 15 → parks 10.
    const grants = [grant(15, -100, 300), grant(5, -10, 5), grant(5, -10, 11), grant(5, 7, 9)];
    expect(limitDropsOf(grants, NOW, 25)).toEqual([
      { at: NOW + 5 * DAY, limit: 20 },
      { at: NOW + 11 * DAY, limit: 15 },
    ]);
  });

  it('stops at the lock and is empty unless active', () => {
    expect(limitDropsOf([grant(10, -10, 5), grant(5, 6, 30)], NOW, 10)).toEqual([]);
    // Nor a drop between two licences that both start after the lock.
    expect(limitDropsOf([grant(10, -10, 5), grant(5, 6, 30), grant(5, 6, 20)], NOW, 10)).toEqual(
      [],
    );
    expect(limitDropsOf([grant(10, -10, 20), grant(5, -10, 5)], NOW, 15)).toEqual([
      { at: NOW + 5 * DAY, limit: 10 },
    ]);
    expect(limitDropsOf([], NOW, 3)).toEqual([]);
  });
});

describe('trialCoverOf (docs/licence-trials-design.md sections 4.3 and 6)', () => {
  it('is true while a trial alone counts', () => {
    expect(trialCoverOf([trialGrant(3, -2, 5)], NOW)).toBe(true);
  });

  it('is true on the last instant of a trial and false at its end, when a licence follows', () => {
    const grants = [trialGrant(3, -7, 1), grant(2, 1, 30)];
    expect(trialCoverOf(grants, NOW + DAY - 1)).toBe(true);
    expect(trialCoverOf(grants, NOW + DAY)).toBe(false);
  });

  it("is false at the instant a licence starts on the trial's last day, as both count", () => {
    const grants = [trialGrant(3, -7, 1), grant(2, 0, 30)];
    expect(trialCoverOf(grants, NOW - 1)).toBe(true);
    expect(trialCoverOf(grants, NOW)).toBe(false);
  });

  it('is true while a trial alone counts after an earlier licence has ended', () => {
    expect(trialCoverOf([grant(5, -30, -1), trialGrant(3, -1, 5)], NOW)).toBe(true);
  });

  it('is true when locked after a trial, with a void licence beside it', () => {
    expect(trialCoverOf([trialGrant(3, -40, -10), grant(5, -20, -20)], NOW)).toBe(true);
  });

  it('is true during a trial with a licence that starts after it', () => {
    expect(trialCoverOf([trialGrant(3, -2, 5), grant(10, 5, 365)], NOW)).toBe(true);
  });

  it('is false once a licence started during the trial counts beside it', () => {
    const grants = [trialGrant(3, -2, 5), grant(2, -1, 30)];
    expect(licenceStateOf(grants, NOW).limit).toBe(5);
    expect(trialCoverOf(grants, NOW)).toBe(false);
  });

  it('is true after a trial ended with nothing after it: locked by the trial', () => {
    const grants = [trialGrant(3, -40, -10)];
    expect(licenceStateOf(grants, NOW).state).toBe('locked');
    expect(trialCoverOf(grants, NOW)).toBe(true);
  });

  it('is false when a licence that followed the trial has ended too', () => {
    const grants = [trialGrant(3, -60, -30), grant(5, -30, -1)];
    expect(licenceStateOf(grants, NOW).state).toBe('locked');
    expect(trialCoverOf(grants, NOW)).toBe(false);
  });

  it('is true when locked after a trial while a licence is still to come', () => {
    const grants = [trialGrant(3, -40, -10), grant(5, 3, 365)];
    expect(licenceStateOf(grants, NOW).state).toBe('locked');
    expect(trialCoverOf(grants, NOW)).toBe(true);
  });

  it('is false in a try-out, a coming trial or a void one included', () => {
    expect(trialCoverOf([], NOW)).toBe(false);
    expect(trialCoverOf([trialGrant(3, 1, 8)], NOW)).toBe(false);
    expect(trialCoverOf([trialGrant(3, -1, -1)], NOW)).toBe(false);
  });

  it('is false while only licences count, and ignores a void trial beside an ended licence', () => {
    expect(trialCoverOf([grant(10, -10, 30)], NOW)).toBe(false);
    expect(trialCoverOf([trialGrant(3, -40, -40), grant(5, -30, -1)], NOW)).toBe(false);
  });
});

describe('started and licenceStatusOf', () => {
  it('reads void, upcoming, current and ended', () => {
    expect(licenceStatusOf(grant(1, -5, -5), NOW)).toBe('void');
    expect(licenceStatusOf(grant(1, 5, 1), NOW)).toBe('void');
    expect(licenceStatusOf(grant(1, 1, 10), NOW)).toBe('upcoming');
    expect(licenceStatusOf(grant(1, 0, 10), NOW)).toBe('current');
    expect(licenceStatusOf(grant(1, -10, 0), NOW)).toBe('ended');
  });

  it('says a void licence has never started', () => {
    expect(started(grant(1, -5, -5), NOW)).toBe(false);
    expect(started(grant(1, -5, -6), NOW)).toBe(false);
    expect(started(grant(1, -5, -1), NOW)).toBe(true);
    expect(started(grant(1, 0, 1), NOW)).toBe(true);
    expect(started(grant(1, 1, 2), NOW)).toBe(false);
  });
});

describe("limitDropsAcrossGaps: the staff tool's look past a gap in cover", () => {
  it('finds a smaller licence after a gap, which limitDropsOf leaves out', () => {
    const grants = [grant(5, 20, 300), grant(25, -100, 10)];
    expect(limitDropsOf(grants, NOW, 25)).toEqual([]);
    expect(limitDropsAcrossGaps(grants, NOW, 25)).toEqual([{ at: NOW + 20 * DAY, limit: 5 }]);
  });

  it('finds it when no licence counts now: locked, or a try-out', () => {
    const drop = [{ at: NOW + 5 * DAY, limit: 2 }];
    expect(limitDropsAcrossGaps([grant(9, -30, -1), grant(2, 5, 300)], NOW, 3)).toEqual(drop);
    expect(limitDropsAcrossGaps([grant(2, 5, 300)], NOW, 3)).toEqual(drop);
  });

  it('is silent for a gap alone, a licence after it that is large enough, and a void one', () => {
    expect(limitDropsAcrossGaps([grant(25, -100, 10)], NOW, 25)).toEqual([]);
    expect(limitDropsAcrossGaps([grant(25, -100, 10), grant(25, 20, 300)], NOW, 25)).toEqual([]);
    expect(limitDropsAcrossGaps([grant(25, -100, 10), grant(5, 20, 20)], NOW, 25)).toEqual([]);
    expect(limitDropsAcrossGaps([], NOW, 3)).toEqual([]);
  });

  it('lists a drop after a gap only when it parks more than now and every earlier drop', () => {
    // 25 in use, 5 parked now. Day 10: the lock. Day 20: 20 again, no more parked than now.
    // Day 30: two licences of 8 and 7 follow another gap; day 40: only the 7 is left.
    const grants = [grant(20, -100, 10), grant(20, 20, 25), grant(8, 30, 40), grant(7, 30, 300)];
    expect(limitDropsAcrossGaps(grants, NOW, 25)).toEqual([
      { at: NOW + 30 * DAY, limit: 15 },
      { at: NOW + 40 * DAY, limit: 7 },
    ]);
    // In time order, whatever the order of the licences.
    expect(limitDropsAcrossGaps([grant(5, 40, 300), grant(10, 20, 30)], NOW, 25)).toEqual([
      { at: NOW + 20 * DAY, limit: 10 },
      { at: NOW + 40 * DAY, limit: 5 },
    ]);
  });

  it('answers as limitDropsOf while cover does not break', () => {
    const cases: [LicenceGrant[], number][] = [
      [[grant(15, -100, 300), grant(5, -10, 10), grant(5, -10, 12)], 25],
      [[grant(15, -100, 300), grant(5, -10, 5), grant(5, -10, 11), grant(5, 7, 9)], 25],
      [[grant(25, -100, 10), grant(20, 10, 400)], 25],
      [[grant(20, -100, 300), grant(5, -10, 10)], 30],
    ];
    for (const [grants, inUse] of cases) {
      const drops = limitDropsOf(grants, NOW, inUse);
      expect(drops).not.toEqual([]);
      expect(limitDropsAcrossGaps(grants, NOW, inUse)).toEqual(drops);
    }
  });
});

describe('refusing a licence or a clock that is not one', () => {
  const good = grant(10, -1, 1);
  const badGrants: [string, unknown][] = [
    ['screens NaN', { ...good, screens: Number.NaN }],
    ['screens missing', { startsAt: good.startsAt, endsAt: good.endsAt }],
    ['screens as a string', { ...good, screens: '100' }],
    ['screens 0', { ...good, screens: 0 }],
    ['screens negative', { ...good, screens: -5 }],
    ['screens fractional', { ...good, screens: 2.5 }],
    ['screens over the maximum', { ...good, screens: LICENCE_SCREENS_MAX + 1 }],
    ['startsAt NaN', { ...good, startsAt: Number.NaN }],
    ['endsAt NaN', { ...good, endsAt: Number.NaN }],
    ['endsAt Infinity', { ...good, endsAt: Number.POSITIVE_INFINITY }],
    ['startsAt -Infinity', { ...good, startsAt: Number.NEGATIVE_INFINITY }],
    ['an ISO string as an instant', { ...good, endsAt: '2028-06-30T14:00:00.000Z' }],
    ['trial missing', { screens: good.screens, startsAt: good.startsAt, endsAt: good.endsAt }],
    ['trial as a string', { ...good, trial: 'trial' }],
  ];

  it.each(badGrants)('throws a RangeError for %s', (_name, bad) => {
    const g = bad as LicenceGrant;
    expect(() => licenceStateOf([g], NOW)).toThrow(RangeError);
    expect(() => licenceStateOf([good, g], NOW)).toThrow(RangeError);
    expect(() => counts(g, NOW)).toThrow(RangeError);
    expect(() => started(g, NOW)).toThrow(RangeError);
    expect(() => licenceStatusOf(g, NOW)).toThrow(RangeError);
    expect(() => isVoid(g)).toThrow(RangeError);
    expect(() => trialCoverOf([g], NOW)).toThrow(RangeError);
    expect(() => limitDropsOf([g], NOW, 1)).toThrow(RangeError);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, '2027-03-01' as unknown as number])(
    'throws a RangeError for now = %s',
    (now) => {
      expect(() => licenceStateOf([], now)).toThrow(RangeError);
      expect(() => licenceStateOf([good], now)).toThrow(RangeError);
      expect(() => counts(good, now)).toThrow(RangeError);
      expect(() => started(good, now)).toThrow(RangeError);
      expect(() => licenceStatusOf(good, now)).toThrow(RangeError);
      expect(() => trialCoverOf([good], now)).toThrow(RangeError);
      expect(() => limitDropsOf([good], now, 1)).toThrow(RangeError);
    },
  );

  it('takes 1 and LICENCE_SCREENS_MAX screens', () => {
    expect(licenceStateOf([{ ...good, screens: 1 }], NOW).limit).toBe(1);
    expect(licenceStateOf([{ ...good, screens: LICENCE_SCREENS_MAX }], NOW).limit).toBe(10_000);
  });
});

/** The calendar date `n` days after `isoDate`. */
const plusDays = (isoDate: string, n: number): string =>
  new Date(Date.parse(`${isoDate}T00:00:00.000Z`) + n * DAY).toISOString().slice(0, 10);

describe('Sydney days', () => {
  it('starts a winter day at UTC+10', () => {
    expect(startOfSydneyDay('2027-07-01')).toBe(Date.parse('2027-06-30T14:00:00.000Z'));
    expect(endOfSydneyDay('2028-06-30')).toBe(Date.parse('2028-06-30T14:00:00.000Z'));
  });

  it('starts a summer day at UTC+11', () => {
    expect(startOfSydneyDay('2027-01-15')).toBe(Date.parse('2027-01-14T13:00:00.000Z'));
    expect(endOfSydneyDay('2027-12-31')).toBe(Date.parse('2027-12-31T13:00:00.000Z'));
  });

  it('makes the day daylight saving ends 25 hours long (Sunday 4 April 2027)', () => {
    expect(startOfSydneyDay('2027-04-04')).toBe(Date.parse('2027-04-03T13:00:00.000Z'));
    expect(endOfSydneyDay('2027-04-04')).toBe(Date.parse('2027-04-04T14:00:00.000Z'));
    expect(endOfSydneyDay('2027-04-04') - startOfSydneyDay('2027-04-04')).toBe(25 * HOUR);
  });

  it('makes the day daylight saving starts 23 hours long (Sunday 3 October 2027)', () => {
    expect(startOfSydneyDay('2027-10-03')).toBe(Date.parse('2027-10-02T14:00:00.000Z'));
    expect(endOfSydneyDay('2027-10-03')).toBe(Date.parse('2027-10-03T13:00:00.000Z'));
    expect(endOfSydneyDay('2027-10-03') - startOfSydneyDay('2027-10-03')).toBe(23 * HOUR);
  });

  it('ends each day where the next starts, and reads the end back as the day, all year', () => {
    for (let n = 0; n < 366; n += 1) {
      const day = plusDays('2027-01-01', n);
      expect(endOfSydneyDay(day), day).toBe(startOfSydneyDay(plusDays(day, 1)));
      expect(lastSydneyDayOf(endOfSydneyDay(day)), day).toBe(day);
      expect(lastSydneyDayOf(startOfSydneyDay(day) + 1), day).toBe(day);
    }
  });

  it('crosses the end of a month and of a year', () => {
    expect(endOfSydneyDay('2027-02-28')).toBe(startOfSydneyDay('2027-03-01'));
    expect(endOfSydneyDay('2028-02-28')).toBe(startOfSydneyDay('2028-02-29'));
    expect(endOfSydneyDay('2027-12-31')).toBe(startOfSydneyDay('2028-01-01'));
  });

  it('refuses anything that is not a real calendar date', () => {
    for (const bad of [
      '2027-02-30',
      '2027-02-29',
      '2027-13-01',
      '2027-00-10',
      '2027-1-01',
      '27-01-01',
      '2027-01-01T00:00',
      ' 2027-01-01',
      '',
    ]) {
      expect(() => startOfSydneyDay(bad), bad).toThrow(RangeError);
      expect(() => endOfSydneyDay(bad), bad).toThrow(RangeError);
    }
    expect(() => lastSydneyDayOf(Number.NaN)).toThrow(RangeError);
    expect(() => lastSydneyDayOf(null as unknown as number)).toThrow(RangeError);
  });
});

describe('sydneyHourOn (docs/licence-email-phase-design.md sections 4.1 and 6.1)', () => {
  it('gives the hour on the day, moved by whole days, across a change of the clocks', () => {
    // 09:00 Sunday 3 October 2027, the day the clocks go forward: AEDT.
    expect(sydneyHourOn('2027-10-03', 9)).toBe(Date.parse('2027-10-02T22:00:00.000Z'));
    expect(sydneyHourOn('2027-10-01', 9, 2)).toBe(Date.parse('2027-10-02T22:00:00.000Z'));
    expect(sydneyHourOn('2027-10-05', 0, -31)).toBe(Date.parse('2027-09-03T14:00:00.000Z'));
  });

  it('refuses the hours a change of the clocks skips or repeats, and any other hour or day that is not one', () => {
    for (const hour of [2, 3, -1, 24, 1.5, Number.NaN]) {
      expect(() => sydneyHourOn('2027-10-03', hour)).toThrow(RangeError);
    }
    expect(() => sydneyHourOn('2027-10-03', 9, 0.5)).toThrow(RangeError);
    expect(() => sydneyHourOn('2027-02-30', 9)).toThrow(RangeError);
  });
});
