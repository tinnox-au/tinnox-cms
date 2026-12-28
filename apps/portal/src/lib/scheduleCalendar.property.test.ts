import { eventCovers } from '@tinnox/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { INCOMPLETE_DATE_TIME } from './mediaDetailDraft.ts';
import { ID } from './mediaLibrary.test-support.ts';
import { scheduleCalendar, scheduleWeek } from './scheduleCalendar.ts';
import { MAX_SCHEDULE_EVENTS, newEventDraft, type ScheduleEventDraft } from './schedules.ts';

const MONDAY = Date.parse('2026-12-28');
const date = (offset: number) => new Date(MONDAY + offset * 86_400_000).toISOString().slice(0, 10);
const time = (minute: number) => new Date(minute * 60_000).toISOString().slice(11, 16);
const weekClocks = Array.from({ length: 7 }, (_, day) =>
  Array.from({ length: 1440 }, (_, minute) => {
    const clock = time(minute);
    return { day, time: clock, stamp: `${date(day)}T${clock}` };
  }),
);

function event(change: Partial<ScheduleEventDraft> = {}): ScheduleEventDraft {
  return { ...newEventDraft('event'), playlistId: ID(1), start: '09:00', end: '17:00', ...change };
}

const minute = fc.integer({ min: 0, max: 1439 });
const limit = fc.option(fc.integer({ min: -9, max: 15 }).map(date), { nil: '' });
const eventArb = fc
  .record({
    days: fc.integer({ min: 1, max: 127 }),
    times: fc.oneof(fc.constant([0, 0] as const), fc.tuple(minute, minute)),
    first: limit,
    last: limit,
  })
  .map(({ days, times: [start, end], first, last }) => {
    const reverse = last !== '' && first > last;
    return event({
      days: Array.from({ length: 7 }, (_, i) => (days & (1 << i)) !== 0),
      start: time(start),
      end: time(start === end && start !== 0 ? end + 1 : end),
      startDate: reverse ? last : first,
      endDate: reverse ? first : last,
    });
  });

describe('the schedule week', () => {
  // Start from each day of a week that crosses the year. Every case checks all 10,080 minutes.
  it.each(weekClocks.map((_, day) => date(day)))(
    'agrees with eventCovers on the winner, hidden events and defaults for the week containing %s',
    (selected) => {
      fc.assert(
        fc.property(fc.array(eventArb, { maxLength: 7 }), (draft) => {
          const rules = draft.map((e) => ({
            ...e,
            days: [...e.days],
            end: e.end === '00:00' ? '24:00' : e.end,
            startDate: e.startDate || null,
            endDate: e.endDate || null,
          }));
          const week = scheduleWeek(scheduleCalendar(draft), Date.parse(selected));
          expect(week.map((d) => d.date)).toEqual(
            Array.from({ length: 7 }, (_, i) => Date.parse(date(i))),
          );
          for (const [day, { periods }] of week.entries()) {
            let at = 0;
            const covering: number[] = [];
            for (const period of periods) {
              expect(period.start).toBe(time(at));
              const end = Number(period.end.slice(0, 2)) * 60 + Number(period.end.slice(3));
              expect(end).toBeGreaterThan(at);
              for (; at < end; at++) {
                const wall = weekClocks[day]![at]!;
                covering.length = 0;
                for (let index = 0; index < rules.length; index++) {
                  if (eventCovers(rules[index]!, wall)) covering.push(index);
                }
                if (
                  covering.length !== period.covering.length ||
                  covering.some((n, i) => n !== period.covering[i])
                ) {
                  throw new Error(
                    `${wall.stamp}: expected [${covering.join()}], got [${period.covering.join()}]`,
                  );
                }
              }
            }
            expect(at).toBe(1440);
          }
        }),
        { numRuns: 25 },
      );
    },
  );

  it('leaves unfinished rows out of both calculations without renumbering the others', () => {
    const calendar = scheduleCalendar([
      event({ startDate: INCOMPLETE_DATE_TIME }),
      event({ kind: 'layout' }),
      event({ days: Array.from({ length: 7 }, () => false) }),
      event({ end: '09:00' }),
      event({ start: '' }),
      event({ playlistId: '' }),
      event(),
    ]);
    expect(calendar.unfinished).toEqual([0, 1, 2, 3, 4, 5]);
    expect(calendar.alwaysHidden.size).toBe(0);
    expect(scheduleWeek(calendar, MONDAY)[0]?.periods).toEqual([
      { start: '00:00', end: '09:00', covering: [] },
      { start: '09:00', end: '17:00', covering: [6] },
      { start: '17:00', end: '24:00', covering: [] },
    ]);
  });
});

describe('events that can never win', () => {
  const hidden = (...events: ScheduleEventDraft[]) => [...scheduleCalendar(events).alwaysHidden];

  it('recognises one higher event and the union of several, but sees a single free minute', () => {
    const morning = event({ end: '12:00' });
    const afternoon = event({ start: '12:00' });
    expect(hidden(event(), morning)).toEqual([1]);
    expect(hidden(morning, afternoon, event())).toEqual([2]);
    expect(hidden(morning, { ...afternoon, start: '12:01' }, event())).toEqual([]);
  });

  it('checks both unbounded weeks and the gap between distant date limits', () => {
    const before = event({ endDate: '2000-01-01' });
    const after = event({ startDate: '2099-01-01' });
    expect(hidden(before, after, event())).toEqual([]);
    expect(hidden(before, event())).toEqual([]);
    expect(hidden(after, event())).toEqual([]);
    expect(hidden(before, { ...after, startDate: '2000-01-02' }, event())).toEqual([2]);
  });

  it('keeps the mornings after the last representable date distinct', () => {
    const nights = event({ start: '22:00', end: '02:00', endDate: '9999-12-31' });
    const mornings = event({ start: '00:00', end: '02:00' });
    expect(hidden(nights, mornings)).toEqual([]);
    expect(hidden(nights, { ...mornings, endDate: '9999-12-31' })).toEqual([1]);
  });

  it('checks the morning after the last Sunday and the first morning without a previous night', () => {
    const sunday = event({
      days: [false, false, false, false, false, false, true],
      start: '22:00',
      end: '02:00',
      endDate: date(-1),
    });
    const monday = event({ start: '00:00', end: '02:00', startDate: date(0), endDate: date(0) });
    expect(hidden(sunday, monday)).toEqual([1]);
    expect(hidden({ ...sunday, endDate: date(-2) }, monday)).toEqual([]);
    expect(hidden(event({ start: '22:00', end: '02:00', startDate: date(0) }), monday)).toEqual([]);
    expect(hidden(event({ start: '22:00', end: '00:00' }), sunday)).toEqual([]);
  });

  it('finds a first win on the morning seven days after the date limit changes', () => {
    const evenings = event({ start: '22:00', end: '00:00' });
    const nights = event({
      days: [false, false, false, false, false, false, true],
      start: '22:00',
      end: '02:00',
      startDate: date(0),
    });
    // The first eligible Sunday evening is covered. Only the following Monday morning wins.
    expect(hidden(evenings, nights)).toEqual([]);
    expect(hidden(evenings, event({ start: '00:00', end: '02:00' }), nights)).toEqual([2]);
  });

  it('finds a single dated exception even in a full schedule spanning centuries', () => {
    const events = Array.from({ length: MAX_SCHEDULE_EVENTS - 1 }, (_, i) =>
      event({
        startDate: `${String(1500 + 100 * i)}-01-01`,
        endDate: `${String(1599 + 100 * i)}-12-31`,
      }),
    );
    const long = event({ startDate: events[0]!.startDate, endDate: events.at(-1)!.endDate });
    expect(hidden(...events, long)).toEqual([MAX_SCHEDULE_EVENTS - 1]);
    events[1] = event({ ...events[1], startDate: '1600-01-02' });
    expect(hidden(...events, long)).toEqual([]);
  });
});
