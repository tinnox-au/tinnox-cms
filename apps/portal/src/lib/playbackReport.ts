/**
 * The playback report page's rules (CMS-16 step 6; docs/portal-v2/stage-c-playback-report.md,
 * sections 7 and 8, decisions F, G and H): the filters kept in the address, the date range and
 * its limits, the query sent to the API, and the words and figures the page shows. Pure, no DOM.
 *
 * Wording (decision H): the page is "Playback report" and the evidence "Logged by the player";
 * the words of `PLAYBACK_FORBIDDEN_CLAIMS` appear nowhere. An operator reads "screen", and a
 * screen is never called "online".
 */
import {
  DisplayIdSchema,
  LocalDateSchema,
  PLAYBACK_DELETED_APP_NAME,
  PLAYBACK_EVIDENCE_LABEL,
  PLAYBACK_MAX_DAYS,
  PLAYBACK_MAX_DAYS_ONE_SCREEN,
  PLAYBACK_MAX_DISPLAYS,
  PLAYBACK_SUMMARY_MAX_ROWS,
  PLAY_RECORD_MAX_DURATION_MS,
  playbackRangeDays,
  type PlaybackExportKind,
  type PlaybackGroupBy,
  type PlaybackItemRef,
  type PlaybackScreenRef,
  type PlaybackScreenState,
  type PlaybackSummaryRow,
  PLAYBACK_UNKNOWN_ITEM_NAME,
} from '@tinnox/contracts';
import { isApiRequestError } from '../api/client.ts';
import { firstDayLabel } from './licence.ts';

// ---------------------------------------------------------------------------------------------
// The words of the page (section 8)
// ---------------------------------------------------------------------------------------------

/** Above the table (section 8.1): the evidence and what it cannot see. */
export const PLAYBACK_EVIDENCE_TEXT = `${PLAYBACK_EVIDENCE_LABEL}. Each player logs what it showed. It cannot tell whether the screen was switched on.`;
/**
 * Playback may be missing (sections 2.3 and 8.2): a gap is not a sign that nothing played.
 * Member text says "playback" for what a player did and "rows" for lines of a table or file;
 * never "records" or "offline".
 */
export const PLAYBACK_GAPS_TEXT =
  'Some playback can be missing from this report, for example when a player was switched off, had no connection for a long time, or restarted. A gap does not always mean that nothing played.';
/**
 * Decision F: obscured time is apart. A slate has no member-facing name in the portal or the
 * player's documents, so it is "a placeholder screen" here. The server drops a play record of the
 * holding screen (docs/player-protocol-v1.md), so its time is in no row.
 */
export const PLAYBACK_OBSCURED_TEXT =
  'Time when something else was showing is listed separately and is not counted: an emergency message, a placeholder screen, or a browser page that was hidden. Time when a holding screen ("Screen paused") was showing is not in this report.';
/** Decision G, beside the period. */
export const PLAYBACK_DAYS_HINT =
  "Each day runs from midnight to midnight in the time zone of the screen's site.";
/** Beside the downloads (section 7.4). */
export const PLAYBACK_NAMES_NOTE =
  'The downloaded files use the names and tags that screens and items have now, not the ones they had when the item played.';
/** Beside the downloads: how the two files differ (sections 7.2 and 7.4). */
export const PLAYBACK_FILES_NOTE = `The summary file has one row per screen, item and day. The detail file has one row per logged play, each covering at most ${String(PLAY_RECORD_MAX_DURATION_MS / 60_000)} minutes of one item.`;
/** Section 8.2: nothing logged in the range. */
export const PLAYBACK_NOTHING_REPORTED = 'No playback was logged in this period.';
export const PLAYBACK_NOTHING_KEPT = 'No playback is kept for this period.';
/** Section 8.2: a row with plays marked "time uncertain". */
export const PLAYBACK_TIME_UNCERTAIN = "Time uncertain: the player's clock was not set.";

/** Section 8.2: what the page says about one screen of the response's `screens`. */
export const SCREEN_NOTE = {
  neverReported: 'This player has not reported playback.',
  neverReportedHint:
    'A player running in a browser starts to report when its page is reloaded. A player on a device starts to report after it is updated.',
  recordsLost:
    'Some playback for this screen is missing: the player had no connection for too long.',
  overDailyLimit:
    'Some playback for this screen is missing: it logged more than TINNOX keeps for one screen in a day.',
} as const;

// ---------------------------------------------------------------------------------------------
// Dates (decision G: local dates, on each screen's own clock)
// ---------------------------------------------------------------------------------------------

/** The period choices of section 8.1; the last 7 days by default. */
export const PLAYBACK_PERIODS = ['yesterday', 'last7', 'last30', 'lastMonth', 'custom'] as const;
export type PlaybackPeriod = (typeof PLAYBACK_PERIODS)[number];
export const DEFAULT_PLAYBACK_PERIOD: PlaybackPeriod = 'last7';

export const PLAYBACK_PERIOD_LABELS: { readonly [P in PlaybackPeriod]: string } = {
  yesterday: 'Yesterday',
  last7: 'Last 7 days',
  last30: 'Last 30 days',
  lastMonth: 'Last month',
  custom: 'Custom dates',
};

const DAY_MS = 86_400_000;

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** Today in this browser's zone, as `YYYY-MM-DD`: the day the presets count from. */
export function localToday(now: Date = new Date()): string {
  return `${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** A local date `days` later (or earlier, when negative). */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

export function isLocalDate(value: string): boolean {
  return LocalDateSchema.safeParse(value).success;
}

/** Today counts as one of the days kept. Older days can still have some playback. */
export function playbackRetentionNotice(
  from: string,
  today: string,
  keptDays: number,
): string | null {
  if (!isLocalDate(from)) return null;
  const firstKept = addDays(today, 1 - keptDays);
  if (from >= firstKept) return null;
  return `TINNOX keeps playback for ${String(keptDays)} days. Playback before ${firstDayLabel(firstKept)} may be missing from this report and its files.`;
}

export interface DateRange {
  readonly from: string;
  readonly to: string;
}

/**
 * The days a preset covers, both ends counted, with today as given. "Last 7 days" and "Last 30
 * days" end today; "Last month" is the calendar month before this one.
 */
export function presetRange(period: Exclude<PlaybackPeriod, 'custom'>, today: string): DateRange {
  switch (period) {
    case 'yesterday': {
      const day = addDays(today, -1);
      return { from: day, to: day };
    }
    case 'last7':
      return { from: addDays(today, -6), to: today };
    case 'last30':
      return { from: addDays(today, -29), to: today };
    case 'lastMonth': {
      const firstOfThisMonth = `${today.slice(0, 7)}-01`;
      const to = addDays(firstOfThisMonth, -1);
      return { from: `${to.slice(0, 7)}-01`, to };
    }
  }
}

/** The most days a request may cover: 93 for exactly one named screen, otherwise 31. */
export function maxRangeDays(screenCount: number): number {
  return screenCount === 1 ? PLAYBACK_MAX_DAYS_ONE_SCREEN : PLAYBACK_MAX_DAYS;
}

/** A problem with the chosen dates, on the field it belongs to. */
export interface RangeProblem {
  readonly field: 'from' | 'to';
  readonly message: string;
}

/**
 * The form's own check of the range (section 7.3), the same limits as the contract's
 * `PlaybackReportQuerySchema`, in the page's words. Null when the range may be sent.
 */
export function rangeProblem(range: DateRange, screenCount: number): RangeProblem | null {
  if (!isLocalDate(range.from)) return { field: 'from', message: 'A start date is needed.' };
  if (!isLocalDate(range.to)) return { field: 'to', message: 'An end date is needed.' };
  const days = playbackRangeDays(range.from, range.to);
  if (days < 1) return { field: 'to', message: 'The end date is before the start date.' };
  const max = maxRangeDays(screenCount);
  if (days <= max) return null;
  return {
    field: 'to',
    message:
      screenCount === 1
        ? `A report for one screen can cover up to ${String(max)} days. This period is ${String(days)} days long.`
        : `A report for all screens or several screens can cover up to ${String(max)} days. This period is ${String(days)} days long. A report for one screen can cover up to ${String(PLAYBACK_MAX_DAYS_ONE_SCREEN)} days.`,
  };
}

/**
 * The screens limit (section 7.3): at most 100 named, and a request for every screen is refused
 * when the organisation has more. `screenCount` is the organisation's screens, when known.
 */
export function screensProblem(chosen: number, screenCount: number | null): string | null {
  if (chosen > PLAYBACK_MAX_DISPLAYS) {
    return `A report can cover up to ${String(PLAYBACK_MAX_DISPLAYS)} screens. ${formatCount(chosen)} are chosen.`;
  }
  if (chosen === 0 && screenCount !== null && screenCount > PLAYBACK_MAX_DISPLAYS) {
    return `A report can cover up to ${String(PLAYBACK_MAX_DISPLAYS)} screens, and this organisation has ${formatCount(screenCount)}. Choose up to ${String(PLAYBACK_MAX_DISPLAYS)} with "Filter screens".`;
  }
  return null;
}

/** The days in the picker's description, from the contract's limits. */
export const PLAYBACK_PICKER_TEXT = `A report for one screen can cover up to ${String(PLAYBACK_MAX_DAYS_ONE_SCREEN)} days. A report for several screens can cover up to ${String(PLAYBACK_MAX_DAYS)} days, and for at most ${String(PLAYBACK_MAX_DISPLAYS)} screens.`;

// ---------------------------------------------------------------------------------------------
// The filter, kept in the address
// ---------------------------------------------------------------------------------------------

/** What the page shows, as the address says it: `?period=…&from=…&to=…&screen=…&group=item`. */
export interface PlaybackFilter {
  readonly period: PlaybackPeriod;
  /** The range the period gives; for `custom`, the dates as the address holds them. */
  readonly range: DateRange;
  /** Screens named, each once; empty means every screen. */
  readonly screenIds: readonly string[];
  readonly groupBy: Extract<PlaybackGroupBy, 'screen_item' | 'item'>;
}

function parsePeriod(value: string | null): PlaybackPeriod {
  return (PLAYBACK_PERIODS as readonly string[]).includes(value ?? '')
    ? (value as PlaybackPeriod)
    : DEFAULT_PLAYBACK_PERIOD;
}

/** Reads the filter from the address. Unknown values fall back to the defaults. */
export function parsePlaybackFilter(params: URLSearchParams, today: string): PlaybackFilter {
  const period = parsePeriod(params.get('period'));
  const range =
    period === 'custom'
      ? { from: params.get('from') ?? '', to: params.get('to') ?? '' }
      : presetRange(period, today);
  const seen = new Set<string>();
  const screenIds: string[] = [];
  for (const id of params.getAll('screen')) {
    const key = id.toLowerCase();
    if (!DisplayIdSchema.safeParse(id).success || seen.has(key)) continue;
    seen.add(key);
    // Every id is kept, beyond 100 too: the form refuses that many (screensProblem), rather
    // than dropping some without a word.
    screenIds.push(id);
  }
  return {
    period,
    range,
    screenIds,
    groupBy: params.get('group') === 'item' ? 'item' : 'screen_item',
  };
}

/** The address of a filter: only what differs from the defaults. */
export function playbackFilterParams(filter: PlaybackFilter): URLSearchParams {
  const params = new URLSearchParams();
  if (filter.period !== DEFAULT_PLAYBACK_PERIOD) params.set('period', filter.period);
  if (filter.period === 'custom') {
    params.set('from', filter.range.from);
    params.set('to', filter.range.to);
  }
  for (const id of filter.screenIds) params.append('screen', id);
  if (filter.groupBy === 'item') params.set('group', 'item');
  return params;
}

/** The report's address for one screen: the link on a screen's page (section 8.1). */
export function playbackReportPathFor(displayId: string): string {
  return `/reports/playback?${new URLSearchParams({ screen: displayId }).toString()}`;
}

/** What the API is asked (`PlaybackReportQuerySchema`), or null while the range is not valid. */
export interface PlaybackRequest {
  readonly from: string;
  readonly to: string;
  readonly displayIds: readonly string[];
  readonly groupBy: PlaybackGroupBy;
}

export function playbackRequestOf(
  filter: PlaybackFilter,
  screenCount: number | null = null,
): PlaybackRequest | null {
  if (rangeProblem(filter.range, filter.screenIds.length) !== null) return null;
  if (screensProblem(filter.screenIds.length, screenCount) !== null) return null;
  return {
    from: filter.range.from,
    to: filter.range.to,
    displayIds: filter.screenIds,
    groupBy: filter.groupBy,
  };
}

/** The query string of a report or export request: `from`, `to`, each `displayId`, then extra. */
export function playbackQueryString(
  request: Pick<PlaybackRequest, 'from' | 'to' | 'displayIds'>,
  extra: Readonly<Record<string, string>>,
): string {
  const params = new URLSearchParams({ from: request.from, to: request.to });
  for (const id of request.displayIds) params.append('displayId', id);
  for (const [name, value] of Object.entries(extra)) params.set(name, value);
  return params.toString();
}

/** One string per request, to tell an answer for this filter from one for the last. */
export function playbackRequestKey(request: PlaybackRequest | null): string {
  return request === null ? '' : playbackQueryString(request, { groupBy: request.groupBy });
}

/** The name the browser saves a file under: `playback-summary-2026-12-01-to-2026-12-07.csv`. */
export function playbackFileName(kind: PlaybackExportKind, range: DateRange): string {
  return `playback-${kind}-${range.from}-to-${range.to}.csv`;
}

export const PLAYBACK_DOWNLOAD_LABELS: { readonly [K in PlaybackExportKind]: string } = {
  summary: 'Download summary (CSV)',
  detail: 'Download detail (CSV)',
};

/**
 * Titles for a report or a file the server refused as too large (`422 report_too_large`). Under
 * the title the page shows the server's own message, which says why: too many rows for the
 * detail file, or too slow to make in one go. It offers no Try again, since asking again fails
 * the same way.
 */
export const PLAYBACK_TOO_LARGE_TITLES = {
  report: 'This report is too large',
  summary: 'The summary file is too large',
  detail: 'The detail file is too large',
} as const;

// ---------------------------------------------------------------------------------------------
// Figures (decision F: milliseconds from the API, obscured time apart)
// ---------------------------------------------------------------------------------------------

const countFormat = new Intl.NumberFormat('en-AU');

/** 1234 -> "1,234". */
export function formatCount(value: number): string {
  return countFormat.format(value);
}

/**
 * Time on screen from milliseconds, to the second: 0 -> "0 s", 400 -> "under 1 s",
 * 45 000 -> "45 s", 125 000 -> "2 min 5 s", 720 000 -> "12 min", 11 520 000 -> "3 h 12 min".
 * From an hour up, minutes are the smallest unit.
 */
export function formatPlaybackTime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0 s';
  if (ms < 1000) return 'under 1 s';
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${String(seconds)} s`;
  if (seconds < 3600) {
    const minutes = Math.floor(seconds / 60);
    const rest = seconds % 60;
    return rest === 0 ? `${String(minutes)} min` : `${String(minutes)} min ${String(rest)} s`;
  }
  const minutes = Math.round(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  return restMinutes === 0
    ? `${formatCount(hours)} h`
    : `${formatCount(hours)} h ${String(restMinutes)} min`;
}

const OBSCURED_WORDS = {
  emergency: 'while an emergency message was showing',
  slate: 'while a placeholder screen was showing',
  hidden: 'while the browser page was hidden',
} as const;

/** "Also 2 min while an emergency message was showing (not counted).", one per cause with time. */
export function obscuredNotes(obscuredMs: PlaybackSummaryRow['obscuredMs']): string[] {
  return (['emergency', 'slate', 'hidden'] as const)
    .filter((cause) => obscuredMs[cause] > 0)
    .map(
      (cause) =>
        `Also ${formatPlaybackTime(obscuredMs[cause])} ${OBSCURED_WORDS[cause]} (not counted).`,
    );
}

/** "1 row", "12 rows"; "3 of 12 rows match" while a search narrows them. */
export function playbackCountLabel(shown: number, total: number, searching: boolean): string {
  const rows = (count: number) => `${formatCount(count)} ${count === 1 ? 'row' : 'rows'}`;
  return searching ? `${formatCount(shown)} of ${rows(total)} match` : rows(total);
}

/** Section 7.3: the list stops at 1 000 rows, and the summary file has them all. */
export const PLAYBACK_MORE_TEXT = `This list shows the ${formatCount(PLAYBACK_SUMMARY_MAX_ROWS)} rows with the most time on screen. More rows matched than can be shown here. The summary file has every row.`;

/** Under an empty search: what was searched; when the list was cut, only the rows shown. */
export function playbackSearchEmptyText(more: boolean): string {
  const base = 'Nothing in this list has those words in its item or screen name.';
  return more
    ? `${base} Only the ${formatCount(PLAYBACK_SUMMARY_MAX_ROWS)} rows shown here were searched.`
    : base;
}

/** One screen's rows of the "Screen and item" view, and its counted time. */
export interface ScreenGroup {
  readonly display: PlaybackScreenRef;
  readonly rows: readonly PlaybackSummaryRow[];
  readonly onScreenMs: number;
}

/**
 * Section 8.1: the rows grouped by screen, screens ordered by their total time on screen, items
 * by their time within the screen. Ties keep the server's order.
 */
export function groupByScreen(rows: readonly PlaybackSummaryRow[]): ScreenGroup[] {
  const groups = new Map<
    string,
    { display: PlaybackScreenRef; rows: PlaybackSummaryRow[]; onScreenMs: number }
  >();
  for (const row of rows) {
    if (row.display === null) continue;
    const key = row.display.id.toLowerCase();
    let group = groups.get(key);
    if (group === undefined) {
      group = { display: row.display, rows: [], onScreenMs: 0 };
      groups.set(key, group);
    }
    group.rows.push(row);
    group.onScreenMs += row.onScreenMs;
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      rows: [...group.rows].sort((a, b) => b.onScreenMs - a.onScreenMs),
    }))
    .sort((a, b) => b.onScreenMs - a.onScreenMs);
}

// ---------------------------------------------------------------------------------------------
// Names and times
// ---------------------------------------------------------------------------------------------

/** A screen's name, "(deleted)" after it when the screen was deleted (section 7.2). */
export function screenLabel(screen: PlaybackScreenRef): string {
  return screen.deleted ? `${screen.name} (deleted)` : screen.name;
}

/**
 * What the page names a web page whose row is gone (CMS-18): it is an app row, so it is named as
 * a gone app is ("Deleted app"), by its kind. The report's files still write "Unknown item" for
 * it (`apps/api/src/routes/reports.ts`, `itemNameCell`).
 */
export const PLAYBACK_DELETED_WEB_PAGE_NAME = 'Deleted web page';

/**
 * An item's name: "Deleted app" for an app whose row is gone, "Deleted web page" for a web page
 * whose row is gone, "Unknown item" for a media id that names no media item of the organisation,
 * "(deleted)" after a deleted media item.
 */
export function itemLabel(item: PlaybackItemRef): string {
  if (item.name === null) {
    if (item.type === 'app') return PLAYBACK_DELETED_APP_NAME;
    if (item.type === 'web') return PLAYBACK_DELETED_WEB_PAGE_NAME;
    return PLAYBACK_UNKNOWN_ITEM_NAME;
  }
  return item.deleted ? `${item.name} (deleted)` : item.name;
}

export const ITEM_TYPE_LABELS: { readonly [K in PlaybackItemRef['type']]: string } = {
  image: 'Image',
  video: 'Video',
  document: 'Document',
  app: 'App',
  web: 'Web page',
};

/**
 * The line under an item's name: its type. A web page's adds that it was counted when shown: the
 * player cannot see inside the page, so a log-in wall or the site's own error counts too (CMS-18
 * section 3.1). The report never says a web page loaded.
 */
export function itemTypeMeta(item: PlaybackItemRef): string {
  const type = ITEM_TYPE_LABELS[item.type];
  return item.type === 'web' ? `${type} · counted when shown, whatever the page showed` : type;
}

/** Where an item's own page is, or null when it is gone. A web page has the Web pages list. */
export function itemPath(item: PlaybackItemRef): string | null {
  if (item.deleted) return null;
  if (item.type === 'web') return '/media/web-pages';
  return item.type === 'app' ? `/apps/${item.id}` : `/media/${item.id}`;
}

/** A stable key for a row: its screen, item and day, as far as the grouping sets them. */
export function playbackRowKey(row: PlaybackSummaryRow): string {
  return [
    row.display?.id ?? '',
    row.item === null ? '' : `${row.item.type}:${row.item.id}`,
    row.day ?? '',
  ].join('|');
}

function formatterFor(timeZone: string | undefined): Intl.DateTimeFormat {
  const options: Intl.DateTimeFormatOptions = {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  };
  try {
    return new Intl.DateTimeFormat('en-AU', { ...options, timeZone });
  } catch {
    // A zone this browser does not know: its own zone, with the zone named.
    return new Intl.DateTimeFormat('en-AU', options);
  }
}

/**
 * A UTC time from the API in the screen's zone (stored in UTC, shown in the site's local time),
 * or in this browser's zone when the row spans screens. The zone is named in both.
 */
export function formatPlayedAt(iso: string, timeZone: string | undefined): string {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return iso;
  return formatterFor(timeZone).format(time);
}

// ---------------------------------------------------------------------------------------------
// Section 8.2: what is said about each screen
// ---------------------------------------------------------------------------------------------

export interface ScreenNote {
  readonly display: PlaybackScreenRef;
  readonly lines: readonly string[];
}

/** The screens of the response that have something to say, each with its sentences. */
export function screenNotes(screens: readonly PlaybackScreenState[]): ScreenNote[] {
  const notes: ScreenNote[] = [];
  for (const state of screens) {
    const lines: string[] = [];
    if (!state.everReported) lines.push(SCREEN_NOTE.neverReported, SCREEN_NOTE.neverReportedHint);
    if (state.recordsLost) lines.push(SCREEN_NOTE.recordsLost);
    if (state.overDailyLimit) lines.push(SCREEN_NOTE.overDailyLimit);
    if (lines.length > 0) notes.push({ display: state.display, lines });
  }
  return notes;
}

/** The filter's screens in words: "All screens", the one screen's name, or "3 screens". */
export function screensChosenLabel(
  screenIds: readonly string[],
  known: ReadonlyMap<string, PlaybackScreenRef>,
): string {
  if (screenIds.length === 0) return 'All screens';
  if (screenIds.length === 1) {
    const only = known.get((screenIds[0] ?? '').toLowerCase());
    return only === undefined ? '1 screen' : screenLabel(only);
  }
  return `${String(screenIds.length)} screens`;
}

// ---------------------------------------------------------------------------------------------
// Requests: settled before sending, and a busy answer waited out
// ---------------------------------------------------------------------------------------------

/**
 * How long the filter must stay the same before the report is asked for. The API runs at most
 * two report requests per member and route at once, and keeps running one the browser aborted
 * until its statement ends, so a burst of clicks or typed dates must cost one request.
 */
export const PLAYBACK_SETTLE_MS = 400;
/** How often a load answered "a report is still being made" is sent again by itself. */
export const PLAYBACK_BUSY_RETRIES = 3;
/** The longest wait taken at the server's word; a longer `Retry-After` is not a busy answer. */
export const PLAYBACK_BUSY_MAX_WAIT_MS = 5_000;
/**
 * The API's answer when the member's two report slots are taken (`reportBusy` in
 * `apps/api/src/routes/reports.ts`, `Retry-After: 2`). It shares `429 rate_limited` with the
 * per-minute limit and the global one, which say "Too many requests…" and give the rest of their
 * window as `Retry-After`; only this message tells the busy answer apart, so it is matched
 * exactly, together with a short `Retry-After`.
 */
export const PLAYBACK_BUSY_MESSAGE = 'A report is still being made. Try again in a moment.';

/**
 * The wait before sending a load again after `error`, when it is the busy answer with a short
 * `Retry-After` (at least a second); null for anything else, which is shown at once.
 */
export function playbackBusyWaitMs(error: unknown): number | null {
  if (!isApiRequestError(error) || error.status !== 429 || error.code !== 'rate_limited') {
    return null;
  }
  if (!error.fromApi || error.message !== PLAYBACK_BUSY_MESSAGE) return null;
  const asked = error.retryAfterMs;
  if (asked === null || asked > PLAYBACK_BUSY_MAX_WAIT_MS) return null;
  return Math.max(1_000, asked);
}
