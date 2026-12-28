import { eventCovers, type ScheduleEventInput } from '@tinnox/contracts';
import { completeEvent, DAY_MS, weekdayOf, type ScheduleEventDraft } from './schedules.ts';
import { WEEKDAYS } from './screenDetail.ts';

interface CalendarEvent {
  /** Position in the original draft, including unfinished rows. */
  readonly index: number;
  readonly rule: ScheduleEventInput;
  /** A sample time and the range of slots it represents on the shared time axis. */
  readonly intervals: readonly { time: string; from: number; to: number }[];
}

interface CalendarRules {
  readonly times: readonly string[];
  readonly events: readonly CalendarEvent[];
}

export interface ScheduleCalendar extends CalendarRules {
  readonly unfinished: readonly number[];
  /** Priority alone, across all weeks. The row separately checks whether the event has ended. */
  readonly alwaysHidden: ReadonlySet<number>;
}

export interface CalendarPeriod {
  readonly start: string;
  readonly end: string;
  /** Draft indexes in priority order. The first plays, the rest are hidden. Empty means default. */
  readonly covering: readonly number[];
}

/**
 * Dates are calendar days represented by UTC midnight, with no conversion of the site's times.
 * Within a day an event can change only at its own start and end. Ask eventCovers once per
 * such interval (at most three), even when many other events divide it into smaller slots.
 */
function visitDay(
  events: readonly CalendarEvent[],
  date: number,
  visit: (index: number, from: number, to: number) => void,
  taken?: Uint8Array,
): void {
  const day = weekdayOf(date);
  const stamp = new Date(date).toISOString().slice(0, 10);
  for (const { index, rule, intervals } of events) {
    // Finding winners can stop once every slot is taken. The preview also needs all losers.
    if (taken && !taken.includes(0)) break;
    for (const { time, from, to } of intervals) {
      if (eventCovers(rule, { day, time, stamp: `${stamp}T${time}` })) visit(index, from, to);
    }
  }
}

/**
 * Start days change eligibility on the first day and the day after the last. On each change
 * day the morning may still belong to the previous pattern. From the following day the week
 * repeats until the next change. So take each change day and seven days after it, plus a week
 * before the first change. A nearer change simply starts the next sample early.
 */
function alwaysHidden({ events, times }: CalendarRules): ReadonlySet<number> {
  const changes: number[] = [];
  // Shift all limits together by two weeks. This preserves weekdays and distances and keeps
  // the extra week after 9999-12-31 inside the four-digit WallClock format.
  function limit(value: string | null, after: number): string | null {
    if (value === null) return null;
    const day = Date.parse(value) - 14 * DAY_MS;
    changes.push(day + after * DAY_MS);
    return new Date(day).toISOString().slice(0, 10);
  }
  const samples = events.map(({ index, rule, intervals }) => ({
    index,
    intervals,
    rule: { ...rule, startDate: limit(rule.startDate, 0), endDate: limit(rule.endDate, 1) },
  }));
  const days = new Set<number>();
  const first = changes.length === 0 ? 0 : Math.min(...changes);
  for (let i = 1; i <= 7; i++) days.add(first - i * DAY_MS);
  for (const change of changes) {
    for (let i = 0; i <= 7; i++) days.add(change + i * DAY_MS);
  }

  const hidden = new Set(events.map(({ index }) => index));
  const taken = new Uint8Array(times.length - 1);
  for (const date of days) {
    if (hidden.size === 0) break;
    taken.fill(0);
    visitDay(
      samples,
      date,
      (index, from, to) => {
        if (hidden.has(index) && taken.subarray(from, to).includes(0)) hidden.delete(index);
        taken.fill(1, from, to);
      },
      taken,
    );
  }
  return hidden;
}

/** Prepare the draft once, independently of which week is on screen. */
export function scheduleCalendar(drafts: readonly ScheduleEventDraft[]): ScheduleCalendar {
  const unfinished: number[] = [];
  const complete = drafts.flatMap((draft, index) => {
    const rule = completeEvent(draft);
    if (rule !== null) return [{ index, rule }];
    unfinished.push(index);
    return [];
  });
  const times = [
    ...new Set(['00:00', '24:00', ...complete.flatMap(({ rule }) => [rule.start, rule.end])]),
  ].sort();
  const events = complete.map(({ index, rule }) => {
    const intervals = [];
    let from = 0;
    let time = '00:00';
    for (const [to, end] of times.entries()) {
      if (to === 0 || (end !== rule.start && end !== rule.end && end !== '24:00')) continue;
      intervals.push({ time, from, to });
      from = to;
      time = end;
    }
    return { index, rule, intervals };
  });
  return { events, times, unfinished, alwaysHidden: alwaysHidden({ events, times }) };
}

/** One whole day, coalescing adjacent slots when both the winner and the hidden events agree. */
function periodsOn(rules: CalendarRules, date: number): CalendarPeriod[] {
  const slots: { end: string; covering: number[] }[] = rules.times
    .slice(1)
    .map((end) => ({ end, covering: [] }));
  visitDay(rules.events, date, (index, from, to) => {
    for (let i = from; i < to; i++) slots[i]?.covering.push(index);
  });
  const periods: CalendarPeriod[] = [];
  let start = '00:00';
  for (const [i, { end, covering }] of slots.entries()) {
    const next = slots[i + 1]?.covering;
    if (next?.length === covering.length && covering.every((index, j) => index === next[j]))
      continue;
    periods.push({ start, end, covering });
    start = end;
  }
  return periods;
}

/** The Monday to Sunday containing the selected calendar date. */
export function scheduleWeek(calendar: ScheduleCalendar, selected: number) {
  const monday = selected - weekdayOf(selected) * DAY_MS;
  return WEEKDAYS.map((weekday, day) => {
    const date = monday + day * DAY_MS;
    return { weekday, date, periods: periodsOn(calendar, date) };
  });
}
