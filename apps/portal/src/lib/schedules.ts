/**
 * Schedules in the portal (docs/portal-v2/stage-b.md, slice 3, section 7). Pure functions, no
 * DOM: the editor's draft, what differs from the saved schedule, the body of
 * `POST /api/schedules` and `PUT /api/schedules/:id`, the checks in plain words, where a
 * refusal's details belong, and the list's search, order and labels. The API stays the authority.
 */
import {
  ABSOLUTE,
  type ApiErrorDetail,
  type LayoutRef,
  LocalDateSchema,
  type PlaylistSummaryDto,
  type ScheduleDto,
  type ScheduleEventInput,
  type ScheduleInput,
  type ScheduleSummaryDto,
  type WallClock,
} from '@tinnox/contracts';
import { matchesSearch, sortRows, type SortAccessors, type SortState } from './listView.ts';
import { descriptionProblem, nameProblem } from './playlistEditor.ts';

// ---------------------------------------------------------------------------
// The editor's draft

/** What an event shows: exactly one of the two is sent (docs/portal-v2/schedule-layouts.md). */
export type EventContentKind = 'playlist' | 'layout';

/** One weekly event as the form holds it. */
export interface ScheduleEventDraft {
  /** Stable key for rendering and for the event's errors; not sent to the API. */
  readonly key: string;
  /** Which of the two picks below is sent. The other stays, so a change of kind loses nothing. */
  readonly kind: EventContentKind;
  /** '' while no playlist is chosen. */
  readonly playlistId: string;
  /** With its name, which no list on the page holds; null while no layout is chosen. */
  readonly layout: LayoutRef | null;
  /** Seven entries, Monday first: the days on which the event starts. */
  readonly days: readonly boolean[];
  /** '' or 'HH:mm', as a time field gives it. */
  readonly start: string;
  /** '' or 'HH:mm'; '00:00' is midnight at the end of the day. */
  readonly end: string;
  /**
   * The first and the last day on which the event may start, as a date field gives them: '' for
   * no limit, 'YYYY-MM-DD', or `INCOMPLETE_DATE_TIME` (mediaDetailDraft.ts) for one typed in part.
   */
  readonly startDate: string;
  readonly endDate: string;
}

export interface ScheduleDraft {
  readonly name: string;
  readonly description: string;
  /** '' while no playlist is chosen. */
  readonly defaultPlaylistId: string;
  /** In priority order: the first event that covers a moment plays. */
  readonly events: readonly ScheduleEventDraft[];
}

/** The most events a schedule holds; "Add event" stops here. */
export const MAX_SCHEDULE_EVENTS = ABSOLUTE.maxScheduleEvents;

/** The playlists by name, as the native selects of the create dialog and the editor list them. */
export function playlistsByName(
  playlists: readonly PlaylistSummaryDto[],
): readonly PlaylistSummaryDto[] {
  return sortRows(playlists, { columnId: 'name', direction: 'asc' }, { name: (p) => p.name });
}

/** A time field cannot show 24:00, so midnight at the end is shown, and typed, as 00:00. */
function shownEnd(end: string): string {
  return end === '24:00' ? '00:00' : end;
}

/** The end as the API stores it. */
function storedEnd(end: string): string {
  return end === '00:00' ? '24:00' : end;
}

/**
 * The draft of a stored schedule. `keys` are the rendering keys to keep, by position (the
 * draft the schedule was just saved from), so a save does not rebuild the event rows.
 */
export function scheduleDraftFromDto(
  schedule: ScheduleDto,
  keys: readonly string[] = [],
): ScheduleDraft {
  return {
    name: schedule.name,
    description: schedule.description ?? '',
    defaultPlaylistId: schedule.defaultPlaylist.id,
    events: schedule.events.map((event, index) => ({
      key: keys[index] ?? `saved-${String(index)}`,
      kind: event.layout === null ? 'playlist' : 'layout',
      playlistId: event.playlist?.id ?? '',
      layout: event.layout,
      days: [...event.days],
      start: event.start,
      end: shownEnd(event.end),
      startDate: event.startDate ?? '',
      endDate: event.endDate ?? '',
    })),
  };
}

/** A new event: no playlist, every day ticked, no times and no dates. */
export function newEventDraft(key: string): ScheduleEventDraft {
  return {
    key,
    kind: 'playlist',
    playlistId: '',
    layout: null,
    days: Array.from({ length: 7 }, () => true),
    start: '',
    end: '',
    startDate: '',
    endDate: '',
  };
}

/** The events with the one at `index` moved by `delta` places; the same list when it cannot move. */
export function moveEvent(
  events: readonly ScheduleEventDraft[],
  index: number,
  delta: number,
): readonly ScheduleEventDraft[] {
  const target = index + delta;
  const event = events[index];
  if (event === undefined || delta === 0 || target < 0 || target >= events.length) return events;
  const next = events.filter((_, at) => at !== index);
  next.splice(target, 0, event);
  return next;
}

// The event number is its position before a move or removal.
export function addedEventAnnouncement(eventNumber: number): string {
  return `Added event ${String(eventNumber)}.`;
}

export function movedEventAnnouncement(
  eventNumber: number,
  name: string | undefined,
  position: number,
  count: number,
): string {
  const content = name === undefined ? '' : `, ${name},`;
  return `Moved event ${String(eventNumber)}${content} to position ${String(position)} of ${String(count)}.`;
}

export function removedEventAnnouncement(eventNumber: number, name: string | undefined): string {
  const content = name === undefined ? '' : `, ${name}`;
  return `Removed event ${String(eventNumber)}${content}.`;
}

/** True when both times are set and the event runs past midnight into the next day. */
export function endsNextDay(event: Pick<ScheduleEventDraft, 'start' | 'end'>): boolean {
  return event.start !== '' && event.end !== '' && storedEnd(event.end) < event.start;
}

/** 00:00 to 00:00, which a time field cannot say by itself. */
export function isWholeDay(event: Pick<ScheduleEventDraft, 'start' | 'end'>): boolean {
  return event.start === '00:00' && event.end === '00:00';
}

// ---------------------------------------------------------------------------
// What an event shows (docs/portal-v2/schedule-layouts.md, section 6)

/** What an event can show, by name: the two options of the choice, and the label of each picker. */
export const EVENT_CONTENT_LABELS: Readonly<Record<EventContentKind, string>> = {
  playlist: 'Playlist',
  layout: 'Layout',
};

/** The choice of what an event shows, in its order. */
export const EVENT_CONTENT_CHOICES: readonly {
  readonly value: EventContentKind;
  readonly label: string;
}[] = [
  { value: 'playlist', label: EVENT_CONTENT_LABELS.playlist },
  { value: 'layout', label: EVENT_CONTENT_LABELS.layout },
];

/** The name of that choice. */
export const EVENT_CONTENT_LEGEND = 'Shows';

/** Under an event's layout. */
export const EVENT_LAYOUT_NOTE = 'The layout fills the whole screen for this event.';

/** On the control that opens the layout picker: the chosen layout, or what to do. */
export function layoutButtonText(layout: LayoutRef | null): string {
  return layout?.name ?? 'Choose a layout';
}

/** The name of that control: its label alone would hide which layout is chosen. */
export function layoutButtonName(layout: LayoutRef | null): string {
  return `${EVENT_CONTENT_LABELS.layout}: ${layoutButtonText(layout)}`;
}

/** The link to the chosen layout: what is seen, then what only a screen reader adds. */
export function openLayoutText(layout: LayoutRef | null) {
  return {
    text: 'Open layout',
    hidden: layout === null ? '' : ` ${layout.name}, in a new tab`,
  };
}

/** Where "Open layout" leads; null while there is none to open. */
export function layoutHref(layout: LayoutRef | null): string | null {
  return layout === null ? null : `/layouts/${layout.id}`;
}

/**
 * The test id of an event's first control, which has the focus once the event is added: the
 * chosen option of what it shows where that choice is offered, otherwise the playlist.
 */
export function firstEventControl(
  event: Pick<ScheduleEventDraft, 'kind'>,
  index: number,
  offersLayouts: boolean,
): string {
  return `schedule-event-${String(index)}-${offersLayouts ? `shows-${event.kind}` : 'playlist'}`;
}

/** The id that is sent for the event; '' while nothing of its kind is chosen. */
function contentId(event: ScheduleEventDraft): string {
  return event.kind === 'layout' ? (event.layout?.id ?? '') : event.playlistId;
}

/**
 * The editor offers a layout while they are switched on (`features.manifestV9` of the session),
 * and otherwise while the saved schedule or the form holds one, so it can be changed or cleared.
 */
export function offersEventLayouts(
  switchedOn: boolean,
  saved: ScheduleDto,
  draft: ScheduleDraft,
): boolean {
  return (
    switchedOn ||
    [scheduleDraftFromDto(saved), draft].some((d) => d.events.some((e) => e.kind === 'layout'))
  );
}

/** The layouts the schedule's events show, each once. */
export function scheduleLayoutIds(schedule: Pick<ScheduleDto, 'events'>): readonly string[] {
  return [
    ...new Set(schedule.events.flatMap(({ layout }) => (layout === null ? [] : [layout.id]))),
  ];
}

/**
 * Every playlist the schedule can play, each once: its default, its events' and those of the zones
 * of `layouts`, which are the layouts of `scheduleLayoutIds`.
 */
export function schedulePlaylistIds(
  schedule: Pick<ScheduleDto, 'defaultPlaylist' | 'events'>,
  layouts: readonly {
    readonly zones: readonly { readonly playlist: { readonly id: string } }[];
  }[],
): readonly string[] {
  return [
    ...new Set([
      schedule.defaultPlaylist.id,
      ...schedule.events.flatMap(({ playlist }) => (playlist === null ? [] : [playlist.id])),
      ...layouts.flatMap(({ zones }) => zones.map((zone) => zone.playlist.id)),
    ]),
  ];
}

// ---------------------------------------------------------------------------
// The dates of an event (docs/portal-v2/schedule-event-dates.md)

export const DAY_MS = 86_400_000;

/** A date field's day as UTC midnight; null for an empty, half-typed or impossible one. */
function dayOf(date: string): number | null {
  return LocalDateSchema.safeParse(date).success ? Date.parse(date) : null;
}

/** 0 is Monday, as in `days`; 1 January 1970 was a Thursday. */
export function weekdayOf(day: number): number {
  return (((day / DAY_MS + 3) % 7) + 7) % 7;
}

/**
 * The day on which the last run starts: the last chosen weekday on or before the last day. Null
 * when there is no last day, or no chosen weekday between the two dates.
 */
function lastRunDay(event: ScheduleEventDraft): number | null {
  const last = dayOf(event.endDate);
  if (last === null) return null;
  const first = dayOf(event.startDate) ?? -Infinity;
  for (let day = last; day >= first && day > last - 7 * DAY_MS; day -= DAY_MS) {
    if (event.days[weekdayOf(day)] === true) return day;
  }
  return null;
}

/** An event's times can be read, and are not the same. */
function hasTimes(event: ScheduleEventDraft): boolean {
  return event.start !== '' && event.end !== '' && event.start !== storedEnd(event.end);
}

const dayFormat = new Intl.DateTimeFormat('en-AU', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
const weekdayFormat = new Intl.DateTimeFormat('en-AU', { weekday: 'short', timeZone: 'UTC' });

/**
 * "Last plays Thu 31 Dec 2026, 22:00, until Fri 02:00.": the last run of an event with a last
 * day, which also says what the last day means past midnight. Null while there is none to say.
 */
export function lastRunText(event: ScheduleEventDraft): string | null {
  const day = lastRunDay(event);
  if (day === null || !hasTimes(event)) return null;
  const when = `Last plays ${weekdayFormat.format(day)} ${dayFormat.format(day)}`;
  if (endsNextDay(event)) {
    return `${when}, ${event.start}, until ${weekdayFormat.format(day + DAY_MS)} ${event.end}.`;
  }
  if (isWholeDay(event)) return `${when}, the whole day.`;
  return `${when}, ${event.start} to ${event.end === '00:00' ? 'midnight' : event.end}.`;
}

/**
 * True once the last run is over on the wall clock `now`. The editor reads the clock and zone of
 * the person who looks, so for a screen in another zone the mark can be some hours early or late.
 */
export function eventHasEnded(event: ScheduleEventDraft, now: WallClock): boolean {
  const day = lastRunDay(event);
  if (day === null || !hasTimes(event)) return false;
  const time = storedEnd(event.end);
  const minutes = Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  const over = day + (endsNextDay(event) ? DAY_MS : 0) + minutes * 60_000;
  return over <= Date.parse(`${now.stamp}:00Z`);
}

function hasDates(event: ScheduleEventDraft): boolean {
  return event.startDate !== '' || event.endDate !== '';
}

/**
 * The editor shows the date fields while dates are switched on (`features.manifestV8` of the
 * session), and otherwise while the saved schedule or the form holds one, so it can be cleared.
 */
export function offersEventDates(
  switchedOn: boolean,
  saved: ScheduleDto,
  draft: ScheduleDraft,
): boolean {
  return switchedOn || [scheduleDraftFromDto(saved), draft].some((d) => d.events.some(hasDates));
}

/** What the editor says of one event's dates. */
export interface EventDateNotes {
  /** Its last run is over. */
  readonly ended: boolean;
  /** `lastRunText`. */
  readonly lastRun: string | null;
  /** It can still play and has events above it, which win where both apply. */
  readonly belowOthers: boolean;
}

/** `now` is this computer's wall clock; null when its zone cannot be read, and nothing is over. */
export function eventDateNotes(
  event: ScheduleEventDraft,
  index: number,
  now: WallClock | null,
): EventDateNotes {
  const ended = now !== null && eventHasEnded(event, now);
  return {
    ended,
    lastRun: lastRunText(event),
    belowOthers: index > 0 && hasDates(event) && !ended,
  };
}

/** The help above the events, a paragraph each: only of what the editor offers. */
export function scheduleHelp(withDates: boolean, withLayouts: boolean): readonly string[] {
  const newest = [
    ...(withDates ? ['follow dates'] : []),
    ...(withLayouts ? ['show layouts'] : []),
  ].join(' or ');
  return [
    `Events are checked from the top. When two events overlap, the higher one plays. If its playlist${withLayouts ? ', or the main zone of its layout,' : ''} has nothing to show at that moment, the next event that applies plays. When no event applies, the default playlist plays.`,
    `${withDates ? 'Dates and times' : 'Times'} follow each screen’s site time zone. Images and apps change on the minute; a video finishes first. Nothing plays outside a screen’s working hours.`,
    `Screens need player 0.4.0 or later to play events${newest === '' ? '' : `, and the newest player to ${newest}`}. Reload the player page on each screen after this update; until then an older player keeps its last content and the screen’s page says so.`,
  ];
}

// The rule of the playlist editor's private `descriptionToSave` (lib/playlistEditor.ts).
function descriptionToSave(text: string): string | null {
  const trimmed = text.replace(/\r\n?/g, '\n').trim();
  return trimmed === '' ? null : trimmed;
}

function sameEvent(a: ScheduleEventDraft, b: ScheduleEventDraft): boolean {
  return (
    a.kind === b.kind &&
    contentId(a) === contentId(b) &&
    a.start === b.start &&
    a.end === b.end &&
    a.startDate === b.startDate &&
    a.endDate === b.endDate &&
    a.days.length === b.days.length &&
    a.days.every((day, index) => day === b.days[index])
  );
}

/** True when the draft holds something other than the saved schedule. */
export function scheduleIsDirty(saved: ScheduleDto, draft: ScheduleDraft): boolean {
  const stored = scheduleDraftFromDto(saved);
  return (
    draft.name.trim() !== stored.name ||
    descriptionToSave(draft.description) !== saved.description ||
    draft.defaultPlaylistId !== stored.defaultPlaylistId ||
    draft.events.length !== stored.events.length ||
    draft.events.some((event, index) => {
      const other = stored.events[index];
      return other === undefined || !sameEvent(event, other);
    })
  );
}

// ---------------------------------------------------------------------------
// Checks

/** The messages of one event, under the control each belongs to. */
export interface ScheduleEventErrors {
  readonly playlistId?: string;
  readonly layoutId?: string;
  readonly days?: string;
  /** Start and end share one message, shown under the pair. */
  readonly time?: string;
  readonly startDate?: string;
  readonly endDate?: string;
  /** What is wrong with the two dates together; shown at the last day. */
  readonly dates?: string;
}

export interface ScheduleErrors {
  readonly name?: string;
  readonly description?: string;
  readonly defaultPlaylistId?: string;
  /** A message that belongs to no control; shown in the error summary only. */
  readonly form?: string;
  /** By the event's `key`. */
  readonly events: ReadonlyMap<string, ScheduleEventErrors>;
}

export const NO_SCHEDULE_ERRORS: ScheduleErrors = Object.freeze({ events: new Map() });

export type ScheduleDraftResult =
  | { readonly ok: true; readonly value: ScheduleInput }
  | { readonly ok: false; readonly errors: ScheduleErrors };

/** Where the message about what an event shows sits: at the picker of its kind. */
export const EVENT_CONTENT_SLOT = {
  playlist: 'playlistId',
  layout: 'layoutId',
} as const satisfies Readonly<Record<EventContentKind, keyof ScheduleEventErrors>>;

const CONTENT_MISSING: Readonly<Record<EventContentKind, string>> = {
  playlist: 'Choose a playlist.',
  layout: 'Choose a layout.',
};

/** What is wrong with one date field, or null. `day` names it: "first day", "last day". */
function dateProblem(date: string, day: string): string | null {
  if (date === '' || dayOf(date) !== null) return null;
  const year = /^(\d+)-/.exec(date)?.[1];
  // A year typed with two digits is "0026" in a date field.
  return year === undefined
    ? `Finish the ${day}, or clear it.`
    : `Check the year of the ${day}: “${year}” is typed here.`;
}

/** What is wrong with the two dates together, or null. */
function datesProblem(event: ScheduleEventDraft): string | null {
  if (event.startDate === '' || event.endDate === '') return null;
  if (event.endDate < event.startDate) return 'The last day is before the first day.';
  return event.days.some(Boolean) && lastRunDay(event) === null
    ? 'None of the chosen days is between these dates, so the event would never play.'
    : null;
}

function eventProblems(event: ScheduleEventDraft): ScheduleEventErrors | null {
  const problems: { -readonly [slot in keyof ScheduleEventErrors]: string } = {};
  if (contentId(event) === '') {
    problems[EVENT_CONTENT_SLOT[event.kind]] = CONTENT_MISSING[event.kind];
  }
  if (!event.days.some(Boolean)) problems.days = 'Choose at least one day.';
  if (event.start === '' || event.end === '') {
    problems.time = 'Enter a start and an end time.';
  } else if (event.start === storedEnd(event.end)) {
    // 00:00 to 00:00 is stored as 00:00 to 24:00, the whole day, so it does not come here.
    problems.time = 'Start and end must differ. For the whole day, set both to 00:00.';
  }
  const startDate = dateProblem(event.startDate, 'first day');
  if (startDate !== null) problems.startDate = startDate;
  const endDate = dateProblem(event.endDate, 'last day');
  if (endDate !== null) problems.endDate = endDate;
  const dates = startDate === null && endDate === null ? datesProblem(event) : null;
  if (dates !== null) problems.dates = dates;
  return Object.keys(problems).length === 0 ? null : problems;
}

function hasErrors(errors: ScheduleErrors): boolean {
  return (
    errors.name !== undefined ||
    errors.description !== undefined ||
    errors.defaultPlaylistId !== undefined ||
    errors.form !== undefined ||
    errors.events.size > 0
  );
}

function eventInput(event: ScheduleEventDraft): ScheduleEventInput {
  return {
    playlistId: event.kind === 'playlist' ? event.playlistId : null,
    layoutId: event.kind === 'layout' ? (event.layout?.id ?? null) : null,
    days: [...event.days],
    start: event.start,
    end: storedEnd(event.end),
    startDate: event.startDate === '' ? null : event.startDate,
    endDate: event.endDate === '' ? null : event.endDate,
  };
}

/** The calendar can show a complete event even while another field prevents a save. */
export function completeEvent(event: ScheduleEventDraft): ScheduleEventInput | null {
  return eventProblems(event) === null ? eventInput(event) : null;
}

/**
 * Checks the draft and builds the whole schedule for the API, or every message to show. The
 * description is always sent (the trimmed text, or null when blank), so clearing the field
 * clears it; an end of 00:00 is sent as 24:00.
 */
export function validateScheduleDraft(draft: ScheduleDraft): ScheduleDraftResult {
  const top: { name?: string; description?: string; defaultPlaylistId?: string } = {};
  const name = nameProblem(draft.name);
  if (name !== null) top.name = name;
  const description = descriptionProblem(draft.description);
  if (description !== null) top.description = description;
  if (draft.defaultPlaylistId === '') top.defaultPlaylistId = 'Choose a default playlist.';
  const events = new Map<string, ScheduleEventErrors>();
  for (const event of draft.events) {
    const problems = eventProblems(event);
    if (problems !== null) events.set(event.key, problems);
  }
  const errors: ScheduleErrors = { ...top, events };
  if (hasErrors(errors)) return { ok: false, errors };
  return {
    ok: true,
    value: {
      name: draft.name.trim(),
      description: descriptionToSave(draft.description),
      defaultPlaylistId: draft.defaultPlaylistId,
      events: draft.events.map(eventInput),
    },
  };
}

const EVENT_SLOTS: Readonly<Record<string, keyof ScheduleEventErrors>> = {
  days: 'days',
  start: 'time',
  end: 'time',
  startDate: 'startDate',
  endDate: 'endDate',
};

/**
 * A refusal's field details as messages at the controls. The API names the fields of this
 * body with dots (`ScheduleInputSchema`): `name`, `description`, `defaultPlaylistId`,
 * `events.2.playlistId`, `events.2.layoutId`, `events.0.days`, `events.1.start`, `events.1.end`,
 * `events.1.startDate`, `events.1.endDate`; a bare `events.1` is the event's times. A
 * message about either id sits at the picker that is shown. Anything else (an unknown path, an
 * index with no event) goes to `form`. The first message per slot wins.
 */
export function scheduleErrorsFromApi(
  details: readonly ApiErrorDetail[],
  draft: ScheduleDraft,
): ScheduleErrors {
  const top: { name?: string; description?: string; defaultPlaylistId?: string; form?: string } =
    {};
  const events = new Map<string, { -readonly [slot in keyof ScheduleEventErrors]: string }>();
  for (const detail of details) {
    const [first, second, third] = detail.path.split('.');
    const text = detail.message.trim();
    const message =
      text === '' ? 'The server refused this value.' : `The server refused this value: ${text}`;
    if (
      second === undefined &&
      (first === 'name' || first === 'description' || first === 'defaultPlaylistId')
    ) {
      top[first] ??= message;
      continue;
    }
    const event =
      first === 'events' && second !== undefined && /^\d+$/.test(second)
        ? draft.events[Number(second)]
        : undefined;
    const slot =
      third === undefined
        ? 'time'
        : event !== undefined && (third === 'playlistId' || third === 'layoutId')
          ? EVENT_CONTENT_SLOT[event.kind]
          : EVENT_SLOTS[third];
    if (event === undefined || slot === undefined) {
      top.form ??= message;
      continue;
    }
    const slots = events.get(event.key) ?? {};
    slots[slot] ??= message;
    events.set(event.key, slots);
  }
  return { ...top, events };
}

/** The errors without the message of one top-level field; the same object when it had none. */
export function withoutScheduleError(
  errors: ScheduleErrors,
  field: 'name' | 'description' | 'defaultPlaylistId',
): ScheduleErrors {
  if (errors[field] === undefined) return errors;
  const { [field]: _removed, ...rest } = errors;
  return rest;
}

/** What `datesProblem` looks at: a change of one may put the two dates right. */
const DATES_FOLLOW: readonly (keyof ScheduleEventErrors)[] = ['days', 'startDate', 'endDate'];

/**
 * The errors without the messages of one event that a change of `slot` makes stale; the same
 * object when it had none.
 */
export function withoutEventError(
  errors: ScheduleErrors,
  key: string,
  slot: keyof ScheduleEventErrors,
): ScheduleErrors {
  const current = Object.entries(errors.events.get(key) ?? {});
  const rest = current.filter(
    ([at]) => at !== slot && !(at === 'dates' && DATES_FOLLOW.includes(slot)),
  );
  if (rest.length === current.length) return errors;
  const events = new Map(errors.events);
  if (rest.length === 0) events.delete(key);
  else events.set(key, Object.fromEntries(rest));
  return { ...errors, events };
}

/** One line of the editor's error summary. */
export interface ScheduleErrorEntry {
  /** Unique within the summary. */
  readonly id: string;
  /** "Event 3: Choose a playlist." */
  readonly text: string;
  /** The test id of the control the line's link focuses; null for a message with no control. */
  readonly target: string | null;
}

/** The first control of each slot of an event, by the suffix of its test id. */
const EVENT_TARGETS: readonly (readonly [keyof ScheduleEventErrors, string])[] = [
  ['playlistId', 'playlist'],
  ['layoutId', 'layout'],
  ['days', 'day-0'],
  ['time', 'start'],
  ['startDate', 'start-date'],
  ['endDate', 'end-date'],
  ['dates', 'end-date'],
];

/** The error summary, top to bottom in the order of the form. Events count from 1. */
export function scheduleErrorEntries(
  errors: ScheduleErrors,
  draft: ScheduleDraft,
): readonly ScheduleErrorEntry[] {
  const entries: ScheduleErrorEntry[] = [];
  if (errors.name !== undefined) {
    entries.push({ id: 'name', text: `Name: ${errors.name}`, target: 'schedule-name' });
  }
  if (errors.description !== undefined) {
    entries.push({
      id: 'description',
      text: `Description: ${errors.description}`,
      target: 'schedule-description',
    });
  }
  if (errors.defaultPlaylistId !== undefined) {
    entries.push({
      id: 'defaultPlaylistId',
      text: `Default playlist: ${errors.defaultPlaylistId}`,
      target: 'schedule-default-playlist',
    });
  }
  draft.events.forEach((event, index) => {
    const problems = errors.events.get(event.key);
    if (problems === undefined) return;
    for (const [slot, suffix] of EVENT_TARGETS) {
      const message = problems[slot];
      if (message === undefined) continue;
      entries.push({
        id: `${event.key}-${slot}`,
        text: `Event ${String(index + 1)}: ${message}`,
        target: `schedule-event-${String(index)}-${suffix}`,
      });
    }
  });
  if (errors.form !== undefined) {
    entries.push({ id: 'form', text: `Schedule: ${errors.form}`, target: null });
  }
  return entries;
}

// ---------------------------------------------------------------------------
// The list

/** "No events", "1 event", "3 events". */
export function eventCountLabel(count: number): string {
  if (count <= 0) return 'No events';
  return count === 1 ? '1 event' : `${String(count)} events`;
}

/** The second line of a schedule in a picker: "Default: Lobby loop · 2 events". */
export function scheduleSummaryLabel(
  schedule: Pick<ScheduleSummaryDto, 'defaultPlaylist' | 'eventCount'>,
): string {
  return `Default: ${schedule.defaultPlaylist.name} · ${eventCountLabel(schedule.eventCount)}`;
}

export const SCHEDULE_SORT_ACCESSORS: SortAccessors<ScheduleSummaryDto> = {
  name: (schedule) => schedule.name,
  playlist: (schedule) => schedule.defaultPlaylist.name,
  events: (schedule) => schedule.eventCount,
  screens: (schedule) => schedule.assignedDisplayCount,
  updated: (schedule) => new Date(schedule.updatedAt),
};

export const DEFAULT_SCHEDULE_SORT: SortState = { columnId: 'name', direction: 'asc' };

/** The schedules a search (name, description and default playlist name) leaves. */
export function filterScheduleList(
  items: readonly ScheduleSummaryDto[],
  query: string,
): readonly ScheduleSummaryDto[] {
  return items.filter((schedule) =>
    matchesSearch([schedule.name, schedule.description, schedule.defaultPlaylist.name], query),
  );
}
