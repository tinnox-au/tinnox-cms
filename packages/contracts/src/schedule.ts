import { z } from 'zod';
import {
  ExpectedUpdatedAtSchema,
  LocalDateSchema,
  LocalTimeSchema,
  LayoutIdSchema,
  PlaylistIdSchema,
  ScheduleIdSchema,
  UtcTimestampSchema,
} from './ids.ts';
import { ABSOLUTE } from './limits.ts';
import { LayoutRefSchema, PlaylistRefSchema } from './refs.ts';
import { DescriptionInputSchema, DescriptionSchema, NameSchema } from './text.ts';

// Imports only ids, limits, refs and text, so manifest.ts and display.ts can import this file
// without a cycle.

/**
 * The days of the week on which an event starts: seven entries, index 0 is Monday (as in
 * `WorkingHoursSchema`), at least one true.
 */
export const ScheduleDaysSchema = z
  .array(z.boolean())
  .length(7)
  .refine((d) => d.some(Boolean), { message: 'choose at least one day' });

/**
 * The fields of a weekly rule, as a plain shape: zod refuses `.extend()` on a refined object,
 * so every schema that carries a rule spreads this and adds `checkScheduleRule`.
 */
export const scheduleRuleShape = {
  days: ScheduleDaysSchema,
  start: LocalTimeSchema.refine((v) => v !== '24:00', 'start must be before 24:00'),
  /** '24:00' is the only way to say midnight at the end, so every rule has one stored form. */
  end: LocalTimeSchema.refine((v) => v !== '00:00', 'use 24:00 for midnight at the end'),
};

/** The cross-field check of a weekly rule: an event that starts and ends at the same time is empty. */
export function checkScheduleRule(
  rule: { start: string; end: string },
  ctx: z.RefinementCtx,
): void {
  if (rule.start === rule.end) {
    ctx.addIssue({ code: 'custom', path: ['end'], message: 'end must differ from start' });
  }
}

/**
 * The first and the last day an event applies (CMS-199), a plain shape as `scheduleRuleShape` is:
 * local days of each screen's site, both included. They name the day on which the event starts, as
 * `days` does, so one that runs past midnight ends in the morning after its last day. Null: no
 * limit on that side.
 */
export const scheduleDatesShape = {
  startDate: LocalDateSchema.nullable(),
  endDate: LocalDateSchema.nullable(),
};

/** The cross-field check of an event's dates. The same day twice is one day. */
export function checkScheduleDates(
  dates: { startDate: string | null; endDate: string | null },
  ctx: z.RefinementCtx,
): void {
  if (dates.startDate !== null && dates.endDate !== null && dates.endDate < dates.startDate) {
    ctx.addIssue({
      code: 'custom',
      path: ['endDate'],
      message: 'the last day must not be before the first day',
    });
  }
}

/**
 * When a weekly event applies, wall clock HH:mm in each screen's site zone.
 * - `end > start`: a window on one day, `[start, end)`.
 * - `end < start`: the event runs past midnight into the next day.
 * - `00:00` to `24:00`: the whole day.
 * A day in `days` is the day on which the event starts. Twin of the schedule_event CHECKs (0009).
 */
export const ScheduleRuleSchema = z
  .object(scheduleRuleShape)
  .strict()
  .superRefine(checkScheduleRule);
export type ScheduleRule = z.infer<typeof ScheduleRuleSchema>;

/** When an event applies. One of manifest versions 4 to 7 has no dates, which is the same as null. */
type EventTimes = Pick<ScheduleRule, 'days' | 'start' | 'end'> & {
  readonly startDate?: string | null;
  readonly endDate?: string | null;
};

/** Whether the event starts on the wall clock's day (`daysAgo` 0) or started the day before (1). */
function startsOn(event: EventTimes, wall: WallClock, daysAgo: 0 | 1): boolean {
  if (event.days[(wall.day + 7 - daysAgo) % 7] !== true) return false;
  const { startDate = null, endDate = null } = event;
  // Days as UTC midnights: the day before is then calendar arithmetic, which no change of the
  // clock moves.
  const day = Date.parse(wall.stamp.slice(0, 10)) - daysAgo * 86_400_000;
  return (
    (startDate === null || Date.parse(startDate) <= day) &&
    (endDate === null || day <= Date.parse(endDate))
  );
}

/**
 * True when the event covers the moment `wall`, read in the screen's site zone. The one
 * evaluator: whatever works out what a schedule plays uses it. String compares, as working hours
 * do; '24:00' is greater than every time of day.
 */
export function eventCovers(event: EventTimes, wall: WallClock): boolean {
  if (event.end > event.start) {
    return event.start <= wall.time && wall.time < event.end && startsOn(event, wall, 0);
  }
  // Past midnight: the evening of a start day, or the morning after one.
  return (
    (wall.time >= event.start && startsOn(event, wall, 0)) ||
    (wall.time < event.end && startsOn(event, wall, 1))
  );
}

/** A moment as read on a wall clock in some zone. `day` 0 is Monday. */
export interface WallClock {
  /** 'YYYY-MM-DDTHH:mm', comparable as a string with manifest windows. */
  readonly stamp: string;
  readonly day: number;
  /** 'HH:mm', comparable as a string with working hours. */
  readonly time: string;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const formatters = new Map<string, Intl.DateTimeFormat | null>();

function formatterFor(timeZone: string): Intl.DateTimeFormat | null {
  let formatter = formatters.get(timeZone);
  if (formatter === undefined) {
    try {
      formatter = new Intl.DateTimeFormat('en-US', {
        timeZone,
        hourCycle: 'h23',
        weekday: 'short',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      // This runtime's ICU does not know the zone.
      formatter = null;
    }
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/**
 * Wall clock in `timeZone` at `epochMs`, or null when the runtime refuses the zone. The player
 * and the alert check share it; both fail open (treat the moment as inside hours) on null.
 */
export function localWallClock(epochMs: number, timeZone: string): WallClock | null {
  const formatter = formatterFor(timeZone);
  if (formatter === null) return null;
  const part: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {};
  for (const { type, value } of formatter.formatToParts(epochMs)) part[type] = value;
  const time = `${part.hour ?? ''}:${part.minute ?? ''}`;
  return {
    stamp: `${part.year ?? ''}-${part.month ?? ''}-${part.day ?? ''}T${time}`,
    day: WEEKDAYS.indexOf(part.weekday ?? ''),
    time,
  };
}

/** Seven days of `WorkingHoursSchema` (display.ts), structurally, so this file imports no display types. */
type Hours = readonly ({ readonly start: string; readonly end: string } | null)[] | null;

/** True when `wall` is inside the working hours; null hours mean always on. */
export function withinWorkingHours(hours: Hours, wall: WallClock): boolean {
  if (hours === null) return true;
  const today = hours[wall.day];
  return today !== null && today !== undefined && today.start <= wall.time && wall.time < today.end;
}

/**
 * One weekly event of a schedule in a request body. Both dates are named, null for none: the
 * whole schedule is replaced, so a client that does not know them is refused instead of clearing
 * them. For the same reason `playlistId` and `layoutId` are both named (CMS-203): the event shows
 * a playlist or a layout, exactly one, and the other is null. A client that does not know
 * `layoutId` is refused instead of turning a layout's event into something else.
 */
export const ScheduleEventInputSchema = z
  .object({
    playlistId: PlaylistIdSchema.nullable(),
    layoutId: LayoutIdSchema.nullable(),
    ...scheduleRuleShape,
    ...scheduleDatesShape,
  })
  .strict()
  .superRefine((event, ctx) => {
    checkScheduleRule(event, ctx);
    checkScheduleDates(event, ctx);
    if (event.playlistId === null && event.layoutId === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['playlistId'],
        message: 'An event shows a playlist or a layout: choose one.',
      });
    }
    if (event.playlistId !== null && event.layoutId !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['layoutId'],
        message: 'An event shows a playlist or a layout, not both.',
      });
    }
  });
export type ScheduleEventInput = z.infer<typeof ScheduleEventInputSchema>;

/** The fields of a whole schedule, without the version of `PUT /api/schedules/:id`. */
const scheduleInputShape = {
  name: NameSchema,
  description: DescriptionInputSchema.optional(),
  /** Plays whenever no event applies. */
  defaultPlaylistId: PlaylistIdSchema,
  events: z.array(ScheduleEventInputSchema).max(ABSOLUTE.maxScheduleEvents),
};

/**
 * `POST /api/schedules`, and with the version `ScheduleReplaceSchema` adds, `PUT
 * /api/schedules/:id`: the whole schedule. `events` are in priority order: the first one that
 * covers a moment and has something to show wins, otherwise the default playlist plays.
 * Overlapping events are allowed.
 *
 * On PUT an absent `description` is left as it is; null or an empty string clears it (as the
 * playlist PUT). An unknown or deleted playlist answers 400, and so does a layout that is unknown
 * or was deleted.
 *
 * A refusal of this body names its fields with dots, as the API joins zod paths: `name`,
 * `description`, `defaultPlaylistId`, `events.3.playlistId`, `events.3.layoutId`, `events.3.days`, `events.3.start`,
 * `events.3.end`, `events.3.startDate`, `events.3.endDate` (the event index counts from 0). The API's own playlist check and the portal's
 * mapping use the same strings. The bracket form (`events[n].playlist`) belongs to push issues
 * only (`PushIssueSchema`).
 */
export const ScheduleInputSchema = z.object(scheduleInputShape).strict();
export type ScheduleInput = z.infer<typeof ScheduleInputSchema>;

/**
 * `PUT /api/schedules/:id`: the whole schedule, as `ScheduleInputSchema`, from the version
 * `expectedUpdatedAt` names (D24): another stored version answers 409 `stale`. PUT only: a POST
 * that carries it is refused, since a new schedule has no version yet.
 */
export const ScheduleReplaceSchema = z
  .object({ ...scheduleInputShape, expectedUpdatedAt: ExpectedUpdatedAtSchema })
  .strict();
export type ScheduleReplace = z.infer<typeof ScheduleReplaceSchema>;

/** An event as stored: the playlist or the layout it shows, exactly one; the other is null. */
export const ScheduleEventDtoSchema = z
  .object({
    playlist: PlaylistRefSchema.nullable(),
    layout: LayoutRefSchema.nullable(),
    ...scheduleRuleShape,
    ...scheduleDatesShape,
  })
  .strict();
export type ScheduleEventDto = z.infer<typeof ScheduleEventDtoSchema>;

/** The fields a schedule and its list row share. */
const scheduleFactsShape = {
  id: ScheduleIdSchema,
  name: z.string(),
  description: DescriptionSchema.nullable(),
  defaultPlaylist: PlaylistRefSchema,
  /** How many displays have this schedule assigned. */
  assignedDisplayCount: z.number().int().nonnegative(),
  createdAt: UtcTimestampSchema,
  updatedAt: UtcTimestampSchema,
};

export const ScheduleDtoSchema = z
  .object({
    ...scheduleFactsShape,
    /** In priority order. */
    events: z.array(ScheduleEventDtoSchema).max(ABSOLUTE.maxScheduleEvents),
  })
  .strict();
export type ScheduleDto = z.infer<typeof ScheduleDtoSchema>;

/** One row of `GET /api/schedules`. */
export const ScheduleSummaryDtoSchema = z
  .object({
    ...scheduleFactsShape,
    eventCount: z.number().int().nonnegative().max(ABSOLUTE.maxScheduleEvents),
  })
  .strict();
export type ScheduleSummaryDto = z.infer<typeof ScheduleSummaryDtoSchema>;

export const ScheduleListResponseSchema = z
  .object({ items: z.array(ScheduleSummaryDtoSchema).max(ABSOLUTE.maxListItems) })
  .strict();
export type ScheduleListResponse = z.infer<typeof ScheduleListResponseSchema>;
