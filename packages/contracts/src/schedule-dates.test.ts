// An event of a schedule may have a first and a last day (CMS-199,
// docs/portal-v2/schedule-event-dates.md section 1): local days of each screen's site, both
// included, that name the day on which the event starts, as `days` does.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { eventCovers, localWallClock } from './schedule.ts';
import { datedRuleArb, hhmm, minutesOf, wallAt } from './schedule.test-support.ts';

const EVERY_DAY = [true, true, true, true, true, true, true];
const SYDNEY = 'Australia/Sydney';
const BRISBANE = 'Australia/Brisbane';
const PERTH = 'Australia/Perth';

type Rule = Parameters<typeof eventCovers>[0];
const rule = (o: Partial<Rule> = {}): Rule => ({
  days: EVERY_DAY,
  start: '09:00',
  end: '17:00',
  startDate: null,
  endDate: null,
  ...o,
});
/** Whether the rule covers a real instant, read on the wall clock of `timeZone`. */
const coversAt = (r: Rule, instant: string, timeZone: string): boolean => {
  const wall = localWallClock(Date.parse(instant), timeZone);
  if (wall === null) throw new Error(`unknown zone ${timeZone}`);
  return eventCovers(r, wall);
};

describe('eventCovers: an event with dates', () => {
  it('applies on its first and its last day and on no day outside them', () => {
    const december = rule({ startDate: '2026-12-01', endDate: '2026-12-24' });
    expect(eventCovers(december, wallAt('2026-11-30', '12:00'))).toBe(false);
    expect(eventCovers(december, wallAt('2026-12-01', '08:59'))).toBe(false);
    expect(eventCovers(december, wallAt('2026-12-01', '09:00'))).toBe(true);
    expect(eventCovers(december, wallAt('2026-12-24', '16:59'))).toBe(true);
    expect(eventCovers(december, wallAt('2026-12-24', '17:00'))).toBe(false);
    expect(eventCovers(december, wallAt('2026-12-25', '12:00'))).toBe(false);
    // A year later it does not come back.
    expect(eventCovers(december, wallAt('2027-12-10', '12:00'))).toBe(false);
  });

  it('is open on the side that has no date', () => {
    const from = rule({ startDate: '2026-12-01' });
    expect(eventCovers(from, wallAt('2026-11-30', '12:00'))).toBe(false);
    expect(eventCovers(from, wallAt('2031-07-01', '12:00'))).toBe(true);
    const until = rule({ endDate: '2026-12-24' });
    expect(eventCovers(until, wallAt('2020-01-01', '12:00'))).toBe(true);
    expect(eventCovers(until, wallAt('2026-12-25', '12:00'))).toBe(false);
  });

  it('applies on one day when both dates are that day, from 00:00 to 24:00 too', () => {
    const day = rule({
      start: '00:00',
      end: '24:00',
      startDate: '2026-12-25',
      endDate: '2026-12-25',
    });
    expect(eventCovers(day, wallAt('2026-12-24', '23:59'))).toBe(false);
    expect(eventCovers(day, wallAt('2026-12-25', '00:00'))).toBe(true);
    expect(eventCovers(day, wallAt('2026-12-25', '23:59'))).toBe(true);
    expect(eventCovers(day, wallAt('2026-12-26', '00:00'))).toBe(false);
  });

  it('still needs a ticked day between the dates', () => {
    const fridays = rule({
      days: [false, false, false, false, true, false, false],
      startDate: '2026-12-21',
      endDate: '2026-12-27',
    });
    expect(eventCovers(fridays, wallAt('2026-12-24', '12:00'))).toBe(false);
    expect(eventCovers(fridays, wallAt('2026-12-25', '12:00'))).toBe(true);
    expect(eventCovers(fridays, wallAt('2027-01-01', '12:00'))).toBe(false);
  });

  it('past midnight, the dates name the day the event starts', () => {
    const night = rule({ start: '22:00', end: '02:00' });
    // The last night is not cut in half at midnight.
    const last = { ...night, endDate: '2026-12-31' };
    expect(eventCovers(last, wallAt('2026-12-31', '23:59'))).toBe(true);
    expect(eventCovers(last, wallAt('2027-01-01', '01:59'))).toBe(true);
    expect(eventCovers(last, wallAt('2027-01-01', '02:00'))).toBe(false);
    expect(eventCovers(last, wallAt('2027-01-01', '22:00'))).toBe(false);
    // The early hours of the first day belong to the night before, which has no event.
    const first = { ...night, startDate: '2027-01-01' };
    expect(eventCovers(first, wallAt('2027-01-01', '01:00'))).toBe(false);
    expect(eventCovers(first, wallAt('2027-01-01', '22:00'))).toBe(true);
    expect(eventCovers(first, wallAt('2027-01-02', '01:00'))).toBe(true);
  });

  it('finds the day before across a month, a year and 29 February', () => {
    const night = rule({ start: '22:00', end: '02:00' });
    for (const [day, next] of [
      ['2026-11-30', '2026-12-01'],
      ['2026-12-31', '2027-01-01'],
      ['2028-02-28', '2028-02-29'],
      ['2028-02-29', '2028-03-01'],
      ['2027-02-28', '2027-03-01'],
    ] as const) {
      const once = { ...night, startDate: day, endDate: day };
      expect(eventCovers(once, wallAt(next, '01:59')), next).toBe(true);
      expect(eventCovers({ ...night, startDate: next }, wallAt(next, '01:59')), next).toBe(false);
    }
  });

  it('without dates, or with none named, is the weekly rule', () => {
    const { startDate: _start, endDate: _end, ...bare } = rule();
    for (const time of ['08:59', '09:00', '16:59', '17:00']) {
      const wall = wallAt('2026-12-25', time);
      expect(eventCovers(bare, wall)).toBe(time >= '09:00' && time < '17:00');
      expect(eventCovers(rule(), wall)).toBe(eventCovers(bare, wall));
    }
  });
});

describe('eventCovers: dates and real clocks', () => {
  const allDay = (startDate: string | null, endDate: string | null): Rule =>
    rule({ start: '00:00', end: '24:00', startDate, endDate });

  it('begins and ends at local midnight on the 23 hour day in Sydney', () => {
    // Sunday 4 October 2026: 02:00 becomes 03:00, so the day is 23 hours long.
    const from = allDay('2026-10-04', null);
    expect(coversAt(from, '2026-10-03T13:59:00Z', SYDNEY)).toBe(false);
    expect(coversAt(from, '2026-10-03T14:00:00Z', SYDNEY)).toBe(true);
    const until = allDay(null, '2026-10-04');
    expect(coversAt(until, '2026-10-04T12:59:00Z', SYDNEY)).toBe(true);
    expect(coversAt(until, '2026-10-04T13:00:00Z', SYDNEY)).toBe(false);
  });

  it('begins and ends at local midnight on the 25 hour day in Sydney', () => {
    // Sunday 4 April 2027: 03:00 becomes 02:00, so the day is 25 hours long.
    const from = allDay('2027-04-04', null);
    expect(coversAt(from, '2027-04-03T12:59:00Z', SYDNEY)).toBe(false);
    expect(coversAt(from, '2027-04-03T13:00:00Z', SYDNEY)).toBe(true);
    const until = allDay(null, '2027-04-04');
    expect(coversAt(until, '2027-04-04T13:59:00Z', SYDNEY)).toBe(true);
    expect(coversAt(until, '2027-04-04T14:00:00Z', SYDNEY)).toBe(false);
  });

  it('keeps the same edges in Brisbane, which has no daylight saving', () => {
    const day = allDay('2026-10-04', '2026-10-04');
    expect(coversAt(day, '2026-10-03T13:59:00Z', BRISBANE)).toBe(false);
    expect(coversAt(day, '2026-10-03T14:00:00Z', BRISBANE)).toBe(true);
    expect(coversAt(day, '2026-10-04T13:59:00Z', BRISBANE)).toBe(true);
    expect(coversAt(day, '2026-10-04T14:00:00Z', BRISBANE)).toBe(false);
  });

  it('runs one whole night across each change of the clock', () => {
    const night = (date: string): Rule =>
      rule({ start: '22:00', end: '04:00', startDate: date, endDate: date });
    // Saturday 3 October 2026, 22:00 AEST, to Sunday 04:00 AEDT: five hours.
    expect(coversAt(night('2026-10-03'), '2026-10-03T11:59:00Z', SYDNEY)).toBe(false);
    expect(coversAt(night('2026-10-03'), '2026-10-03T12:00:00Z', SYDNEY)).toBe(true);
    expect(coversAt(night('2026-10-03'), '2026-10-03T16:59:00Z', SYDNEY)).toBe(true);
    expect(coversAt(night('2026-10-03'), '2026-10-03T17:00:00Z', SYDNEY)).toBe(false);
    // Saturday 3 April 2027, 22:00 AEDT, to Sunday 04:00 AEST: seven hours.
    expect(coversAt(night('2027-04-03'), '2027-04-03T10:59:00Z', SYDNEY)).toBe(false);
    expect(coversAt(night('2027-04-03'), '2027-04-03T11:00:00Z', SYDNEY)).toBe(true);
    expect(coversAt(night('2027-04-03'), '2027-04-03T17:59:00Z', SYDNEY)).toBe(true);
    expect(coversAt(night('2027-04-03'), '2027-04-03T18:00:00Z', SYDNEY)).toBe(false);
  });

  it('is over in Sydney three hours before it is over in Perth', () => {
    const until = allDay(null, '2026-12-31');
    // 00:30 on 1 January in Sydney, 21:30 on 31 December in Perth.
    expect(coversAt(until, '2026-12-31T13:30:00Z', SYDNEY)).toBe(false);
    expect(coversAt(until, '2026-12-31T13:30:00Z', PERTH)).toBe(true);
    expect(coversAt(until, '2026-12-31T16:00:00Z', PERTH)).toBe(false);
  });
});

describe('eventCovers: dates, by property', () => {
  const DAY_MS = 86_400_000;
  const dateOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

  it('covers a moment exactly when one of its runs does, the runs listed day by day', () => {
    // The oracle never asks which day a moment belongs to: it lists every run that may start
    // around the dates as an interval of stamps, and looks for one that holds the moment.
    const base = Date.UTC(2026, 11, 25);
    fc.assert(
      fc.property(datedRuleArb(base), (r) => {
        const runs: [from: string, to: string][] = [];
        for (let n = -40; n <= 40; n += 1) {
          const start = base + n * DAY_MS;
          const date = dateOf(start);
          if (r.days[(new Date(start).getUTCDay() + 6) % 7] !== true) continue;
          if (r.startDate !== null && date < r.startDate) continue;
          if (r.endDate !== null && date > r.endDate) continue;
          const endsOn = minutesOf(r.end) > minutesOf(r.start) ? date : dateOf(start + DAY_MS);
          runs.push([`${date}T${r.start}`, `${endsOn}T${r.end}`]);
        }
        // Every edge, one minute to each side of it, and both ends of the day.
        const minutes = new Set([0, 1439]);
        for (const edge of [minutesOf(r.start), minutesOf(r.end)]) {
          for (const m of [edge - 1, edge, edge + 1]) if (m >= 0 && m < 1440) minutes.add(m);
        }
        for (let n = -30; n <= 30; n += 1) {
          const date = dateOf(base + n * DAY_MS);
          for (const minute of minutes) {
            const stamp = `${date}T${hhmm(minute)}`;
            const running = runs.some(([from, to]) => from <= stamp && stamp < to);
            expect(eventCovers(r, wallAt(date, hhmm(minute))), stamp).toBe(running);
          }
        }
      }),
    );
  });
});
