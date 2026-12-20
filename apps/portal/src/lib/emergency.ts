/**
 * Emergency messages in the portal (CMS-14; docs/portal-v2/stage-c-emergency.md, sections 3, 6
 * and 10). Pure: the words, the checks of the panel against the contract, the request it sends,
 * the Idempotency-Key it sends it under and how a refusal is read. No DOM.
 *
 * What a screen shows is the player's word: the portal says "reported showing", never
 * "delivered", "displayed" or "shown" (section 6, DEC-33). Severity is a word and a shape beside
 * its colour, never the colour alone (section 9).
 */
import {
  EMERGENCY_BODY_MAX_LENGTH,
  EMERGENCY_BODY_MAX_LINE_BREAKS,
  EMERGENCY_DEFAULT_DURATION_MINUTES,
  EMERGENCY_HEADING_MAX_LENGTH,
  EMERGENCY_MAX_TARGET_DISPLAYS,
  EMERGENCY_SEVERITY_LABELS,
  EmergencyBodySchema,
  EmergencyHeadingSchema,
  EmergencyTriggerRequestSchema,
  LICENCE_RESTRICTED_EMERGENCY,
  type EmergencyDurationMinutes,
  type EmergencyScope,
  type EmergencyScreenStatus,
  type EmergencySeverity,
  type EmergencySummary,
  type EmergencyTriggerRequest,
} from '@tinnox/contracts';
import { isApiRequestError } from '../api/client.ts';
import { countOf } from './bulkOutcome.ts';

export { EMERGENCY_SEVERITY_LABELS };

/** The tone of the portal's notices for each severity. The word and the icon go with it. */
export const SEVERITY_TONE: { readonly [S in EmergencySeverity]: 'danger' | 'warn' | 'info' } = {
  emergency: 'danger',
  warning: 'warn',
  notice: 'info',
};

/** What each severity is for, under its choice in the panel. */
export const SEVERITY_HINTS: { readonly [S in EmergencySeverity]: string } = {
  emergency: 'Danger to people: evacuate, shelter, lockdown.',
  warning: 'Act with care: closures, hazards, disruption.',
  notice: 'For information: changes people should know about now.',
};

/** The durations of the panel (decision C), in the contract's minutes. */
export const DURATION_LABELS: { readonly [M in EmergencyDurationMinutes]: string } = {
  15: '15 minutes',
  60: '1 hour',
  240: '4 hours',
  1440: '24 hours',
};

/**
 * The status of one screen (section 6), in words. The player's report is its word: "Reported
 * showing" says what the player software said, not what a panel shows.
 */
export const SCREEN_STATUS_WORDS: {
  readonly [S in EmergencyScreenStatus]: {
    readonly label: string;
    readonly tone: 'ok' | 'warn' | 'danger' | 'neutral';
    readonly detail: string;
  };
} = {
  showing: {
    label: 'Reported showing',
    tone: 'ok',
    detail: 'Its player reported that it is showing the message.',
  },
  waiting: {
    label: 'Waiting',
    tone: 'neutral',
    detail: 'Its player is reporting and has not reported showing the message yet.',
  },
  not_reporting: {
    label: 'Not reporting',
    tone: 'warn',
    detail: 'Its player has not reported in the last minute.',
  },
  player_too_old: {
    label: 'Player too old',
    tone: 'danger',
    detail: 'This player is too old to show messages. It needs a player update.',
  },
  no_player: {
    label: 'No player',
    tone: 'neutral',
    detail: 'No player is paired with this screen.',
  },
  ended: {
    label: 'Ended',
    tone: 'neutral',
    detail: 'The message has ended.',
  },
};

/** What the panel holds while it is being written. */
export interface EmergencyDraft {
  readonly severity: EmergencySeverity;
  readonly heading: string;
  readonly body: string;
  readonly scope: EmergencyScope;
  /** The chosen screens, for `scope: 'screens'`, in the order they were ticked. */
  readonly displayIds: readonly string[];
  readonly durationMinutes: EmergencyDurationMinutes;
}

/**
 * Why the licence limits a message (shared decision 5 of the later licence phases;
 * docs/licence-parked-screens-design.md section 3.12): the organisation is read-only (try-out or
 * locked), or the message reaches a parked screen; null when it does not. The API decides; the
 * panel says it first, so an Admin is not surprised by the refusal.
 */
export type EmergencyLimit = 'read_only' | 'parked';

/** The limit of a draft: read-only first, then whether a chosen screen is parked. */
export function emergencyLimitOf(active: boolean, chosenParked: boolean): EmergencyLimit | null {
  if (!active) return 'read_only';
  return chosenParked ? 'parked' : null;
}

/** What the panel says while the licence limits the message. */
export const EMERGENCY_LIMIT_NOTES: { readonly [L in EmergencyLimit]: string } = {
  read_only: `This organisation is read-only, so only an Emergency message of up to ${String(LICENCE_RESTRICTED_EMERGENCY.maxDurationMinutes)} minutes may be sent, at most ${String(LICENCE_RESTRICTED_EMERGENCY.perDay)} in 24 hours.`,
  parked: `This message reaches a parked screen, and a parked screen shows only Emergency messages of up to ${String(LICENCE_RESTRICTED_EMERGENCY.maxDurationMinutes)} minutes, at most ${String(LICENCE_RESTRICTED_EMERGENCY.perDay)} in 24 hours.`,
};

/** The caption of a parked screen in the panel's screen chooser (parked screens section 3.12). */
export const PARKED_CHOOSER_NOTE = `Parked: Emergency messages of up to ${String(LICENCE_RESTRICTED_EMERGENCY.maxDurationMinutes)} minutes only`;

/** Why a limited draft cannot be sent as it is, or null when its severity and length fit. */
export function emergencyLimitProblem(
  limit: EmergencyLimit | null,
  draft: Pick<EmergencyDraft, 'severity' | 'durationMinutes'>,
): string | null {
  if (limit === null) return null;
  const fits =
    draft.severity === LICENCE_RESTRICTED_EMERGENCY.severity &&
    draft.durationMinutes <= LICENCE_RESTRICTED_EMERGENCY.maxDurationMinutes;
  if (fits) return null;
  const choose = `Choose Emergency and ${String(LICENCE_RESTRICTED_EMERGENCY.maxDurationMinutes)} minutes or less`;
  return limit === 'parked'
    ? `${choose}, or send it only to screens that are not parked.`
    : `${choose}.`;
}

export const EMPTY_DRAFT: EmergencyDraft = {
  severity: 'emergency',
  heading: '',
  body: '',
  scope: 'all',
  displayIds: [],
  durationMinutes: EMERGENCY_DEFAULT_DURATION_MINUTES,
};

const lineBreaks = (text: string): number => text.split('\n').length - 1;

function sentence(message: string): string {
  const text = message.trim();
  if (text === '') return text;
  const first = text.charAt(0).toUpperCase() + text.slice(1);
  return first.endsWith('.') ? first : `${first}.`;
}

/** "12 of 60 characters", as the field's live count. Counted as the contract counts. */
export function lengthCount(text: string, max: number): string {
  return `${String(text.length)} of ${String(max)} characters`;
}

/** What is wrong with the heading by the contract's rules, or null. */
export function headingProblem(heading: string): string | null {
  if (heading.trim() === '') return 'Enter a heading.';
  if (heading.trim().length > EMERGENCY_HEADING_MAX_LENGTH) {
    return `Shorten the heading to ${String(EMERGENCY_HEADING_MAX_LENGTH)} characters.`;
  }
  const parsed = EmergencyHeadingSchema.safeParse(heading);
  return parsed.success ? null : sentence(parsed.error.issues[0]?.message ?? 'Check the heading');
}

/** What is wrong with the message by the contract's rules, or null. Empty is allowed. */
export function bodyProblem(body: string): string | null {
  if (body.trim().length > EMERGENCY_BODY_MAX_LENGTH) {
    return `Shorten the message to ${String(EMERGENCY_BODY_MAX_LENGTH)} characters.`;
  }
  if (lineBreaks(body.trim()) > EMERGENCY_BODY_MAX_LINE_BREAKS) {
    return `Use at most ${String(EMERGENCY_BODY_MAX_LINE_BREAKS)} line breaks: each one costs a line on the screen.`;
  }
  const parsed = EmergencyBodySchema.safeParse(body);
  return parsed.success ? null : sentence(parsed.error.issues[0]?.message ?? 'Check the message');
}

/** What is wrong with the choice of screens, or null. */
export function targetProblem(draft: EmergencyDraft): string | null {
  if (draft.scope === 'all') return null;
  if (draft.displayIds.length === 0) return 'Choose at least one screen.';
  if (draft.displayIds.length > EMERGENCY_MAX_TARGET_DISPLAYS) {
    return `Choose at most ${String(EMERGENCY_MAX_TARGET_DISPLAYS)} screens, or send to all screens.`;
  }
  return null;
}

/** The request the draft sends, checked by the contract; null while the draft has a problem. */
export function triggerRequestOf(draft: EmergencyDraft): EmergencyTriggerRequest | null {
  const parsed = EmergencyTriggerRequestSchema.safeParse({
    severity: draft.severity,
    content: { type: 'text', heading: draft.heading, body: draft.body },
    durationMinutes: draft.durationMinutes,
    target:
      draft.scope === 'all'
        ? { scope: 'all' }
        : { scope: 'screens', displayIds: [...draft.displayIds] },
  });
  return parsed.success ? parsed.data : null;
}

/** The confirming button: "Show on 12 screens", "Show on 1 screen". */
export function showOnLabel(screens: number): string {
  return `Show on ${countOf(screens, 'screen')}`;
}

/** Up to five names, then how many more: "Lobby, Reception and 3 more". */
export function namesPreview(names: readonly string[], shown = 5): string {
  if (names.length === 0) return '';
  const head = names.slice(0, shown);
  const rest = names.length - head.length;
  if (rest > 0) return `${head.join(', ')} and ${String(rest)} more`;
  if (head.length === 1) return head[0] ?? '';
  return `${head.slice(0, -1).join(', ')} and ${head[head.length - 1] ?? ''}`;
}

/**
 * When a message ends, as a reader in their own zone says it: "14:30" today, "Mon 7 Dec, 14:30"
 * on another day. `timeZone` is for tests.
 */
export function endsAtLabel(iso: string, nowMs: number, timeZone?: string): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return iso;
  const zone = timeZone === undefined ? {} : { timeZone };
  const day = new Intl.DateTimeFormat('en-AU', { dateStyle: 'short', ...zone });
  const time = new Intl.DateTimeFormat('en-AU', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    ...zone,
  }).format(at);
  if (day.format(at) === day.format(nowMs)) return time;
  const date = new Intl.DateTimeFormat('en-AU', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...zone,
  }).format(at);
  return `${date}, ${time}`;
}

/**
 * The summary line of a message (section 6): "Reported showing on 10 of 12 screens" while it is
 * up; once it has ended, on how many screens a player ever reported showing it.
 */
export function reportedLine(message: EmergencySummary): string {
  if (message.status === 'active') {
    return `Reported showing on ${String(message.showingCount)} of ${countOf(message.screenCount, 'screen')}`;
  }
  return message.reportedCount === 0
    ? 'No player reported showing it'
    : `Players reported showing it on ${countOf(message.reportedCount, 'screen')}`;
}

/** "All screens" or "3 chosen screens". */
export function scopeLabel(scope: EmergencyScope, screens: number): string {
  return scope === 'all' ? 'All screens' : `${countOf(screens, 'chosen screen')}`;
}

/** How a message ended, or that it is up. */
export function statusLabel(message: EmergencySummary): string {
  if (message.status === 'active') return 'Active';
  return message.status === 'cleared' ? 'Cleared' : 'Expired';
}

/**
 * The refusals of a trigger the panel words itself (section 7):
 * - `hourly_limit`: 429 `rate_limited` from the API, the organisation's 20 an hour reached
 *   (the route limit of 30 a minute answers the same; the words fit both);
 * - `screen_gone`: 404 `not_found` for chosen screens, one was deleted after the panel listed it.
 * Null for everything else, which the standard notice shows.
 */
export type TriggerRefusal = 'hourly_limit' | 'screen_gone';

export function triggerRefusalOf(error: unknown, scope: EmergencyScope): TriggerRefusal | null {
  if (!isApiRequestError(error) || !error.fromApi) return null;
  if (error.status === 429 && error.code === 'rate_limited') return 'hourly_limit';
  // Only chosen screens can be missing: a message to all names none.
  if (error.status === 404 && error.code === 'not_found' && scope === 'screens') {
    return 'screen_gone';
  }
  return null;
}

/** "Try again in about 12 minutes", from a `Retry-After`; null when the server named no time. */
export function retryAfterLabel(error: unknown): string | null {
  if (!isApiRequestError(error) || error.retryAfterMs === null) return null;
  const minutes = Math.max(1, Math.ceil(error.retryAfterMs / 60_000));
  return `Try again in about ${countOf(minutes, 'minute')}.`;
}

/** The Idempotency-Key a send used, with what it sent and whether its outcome is unknown. */
export interface SentKey {
  readonly key: string;
  /** The request as JSON, to tell a repeat of the same message from a changed one. */
  readonly request: string;
  /** The answer was lost: the server may hold a message under this key. */
  readonly unknown: boolean;
}

/**
 * The key to send `request` under: the last one again only while its outcome is unknown and the
 * request is the same (so the server answers the message it made, never a second); otherwise a
 * new one. A changed request after a lost answer gets a new key: the same key with another body
 * would be refused, and the message it may have made is in the banner for the sender to clear.
 */
export function keyForTrigger(
  last: SentKey | null,
  request: EmergencyTriggerRequest,
  newKey: () => string,
): string {
  if (last !== null && last.unknown && last.request === JSON.stringify(request)) return last.key;
  return newKey();
}
