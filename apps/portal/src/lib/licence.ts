/**
 * The organisation's licence as the portal shows it (docs/licence-phase-1-build-spec.md sections
 * 4.4 and 7): the banner, "37 of 120 in use", the Licence page, and the note under an in-use
 * refusal while the organisation is read-only. Pure, no DOM. The words that differ by role are
 * Guided entries of guidance.ts, which the banner reads with `<Guidance>`; this module picks the
 * state's words and fills in the dates.
 */
import type {
  LicenceKind,
  LicencePlan,
  LicenceState,
  LicenceStatus,
  LicenceSummary,
} from '@tinnox/contracts';
import { lastSydneyDayOf } from '@tinnox/domain';
import { isApiRequestError } from '../api/client.ts';
import { formatCount } from './dashboard.ts';
import {
  licenceBannerWords,
  parkingWords,
  READ_ONLY_SO,
  type LicenceBannerWords,
  type ParkingWords,
} from './guidance.ts';

/** The banner shows from this long before the licence ends (spec 7). */
export const ENDING_SOON_MS = 60 * 24 * 60 * 60 * 1000;

/**
 * The trial's banner is a warning from this long before the trial ends, and information before
 * (shared decision 8: "trials warn 3 days and 1 day before the end"; docs/licence-trials-design.md
 * section 3.7 and section 9, item 12), unless a licence on file carries the cover on past the
 * trial's end, so nothing locks then (Michael, 2026-12-20, "Take all four": DEC-52).
 */
export const TRIAL_WARNING_MS = 3 * 24 * 60 * 60 * 1000;

const DAY_LABEL = new Intl.DateTimeFormat('en-AU', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** The same day in a badge, where the room is short and the drop is at most 14 days off. */
const SHORT_DAY_LABEL = new Intl.DateTimeFormat('en-AU', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});

/** A calendar date (YYYY-MM-DD) as the paperwork writes it: "30 June 2028". */
function calendarDayLabel(isoDate: string): string {
  const [year = 0, month = 1, day = 1] = isoDate.split('-').map(Number);
  return DAY_LABEL.format(Date.UTC(year, month - 1, day));
}

/**
 * The last day a licence that ends at `endsAt` counts, in Sydney (spec 4.4: staff type the last
 * day, inclusive, and the licence ends at the first instant of the next day there).
 */
export function lastDayLabel(endsAt: string): string {
  return calendarDayLabel(lastSydneyDayOf(Date.parse(endsAt)));
}

/** The first day a licence that starts at `startsAt` counts, in Sydney: the day that holds it. */
export function firstDayLabel(startsAt: string): string {
  // The Sydney day of the instant itself: the last day of a period that ends just after it.
  return calendarDayLabel(lastSydneyDayOf(Date.parse(startsAt) + 1));
}

/** What the banner says: a short title, its tone and its words (LicenceBannerWords). */
export interface LicenceBannerView {
  readonly kind: 'tryout' | 'locked' | 'ending' | 'trial' | 'trial-ended';
  readonly tone: 'info' | 'warn';
  readonly title: string;
  /** Read with `<Guidance>`, so each role reads its own (shell/LicenceBanner.tsx). */
  readonly words: LicenceBannerWords;
}

const BANNER_LOOK = {
  tryout: { tone: 'info', title: 'Try-out' },
  locked: { tone: 'warn', title: 'Licence ended' },
  ending: { tone: 'warn', title: 'Licence ending soon' },
  // docs/licence-trials-design.md section 3.7, and the one banner table's trial rows.
  trial: { tone: 'info', title: 'Trial' },
  'trial-ended': { tone: 'warn', title: 'Trial ended' },
} as const;

/**
 * The end of the trial that counts now: the latest end of the current trials, or null when none
 * counts (a trial's last day, which `activeUntil` walks past when a licence follows it).
 */
export function trialEndOf(licence: LicenceSummary): string | null {
  const ends = licence.licences
    .filter((item) => item.kind === 'trial' && item.status === 'current')
    .map((item) => Date.parse(item.endsAt));
  return ends.length === 0 ? null : new Date(Math.max(...ends)).toISOString();
}

/**
 * The first day, in Sydney, of the licence on file that starts next (status `upcoming`) and not
 * before `after` (an instant), or null when there is none: staff granted it with a later first
 * day, so the organisation has nothing to ask for.
 */
export function nextLicenceStart(licence: LicenceSummary, after: number): string | null {
  const starts = licence.licences
    .filter((item) => item.status === 'upcoming')
    .map((item) => Date.parse(item.startsAt))
    .filter((start) => start >= after);
  if (starts.length === 0) return null;
  return firstDayLabel(new Date(Math.min(...starts)).toISOString());
}

/**
 * The banner over every page, or null when there is none: a try-out, a locked organisation (with
 * its last licensed day), and an active one from ENDING_SOON_MS before it would lock (spec 7).
 * A licence on file that starts later is named in place of whom to ask; while ending, only one
 * that starts after the end (one that starts sooner and runs on would have moved the end). While
 * a trial alone counts, the trial's banner for the whole trial, in place of "ending"; locked after
 * a trial alone, the trial's words (docs/licence-trials-design.md sections 3.7 and 4.6).
 */
export function licenceBanner(licence: LicenceSummary, now: number): LicenceBannerView | null {
  const view = (kind: LicenceBannerView['kind'], words: LicenceBannerWords): LicenceBannerView => ({
    kind,
    ...BANNER_LOOK[kind],
    words,
  });
  if (licence.state === 'tryout') {
    return view('tryout', licenceBannerWords.tryout(nextLicenceStart(licence, -Infinity)));
  }
  if (licence.state === 'locked') {
    return view(
      licence.trial ? 'trial-ended' : 'locked',
      (licence.trial ? licenceBannerWords.trialEnded : licenceBannerWords.locked)(
        licence.lockedSince === null ? null : lastDayLabel(licence.lockedSince),
        nextLicenceStart(licence, -Infinity),
      ),
    );
  }
  const trialEnd = licence.trial ? trialEndOf(licence) : null;
  if (trialEnd !== null) {
    const trial = view(
      'trial',
      licenceBannerWords.trial(lastDayLabel(trialEnd), nextLicenceStart(licence, -Infinity)),
    );
    const ends = Date.parse(trialEnd);
    // `activeUntil` walks through a licence that starts as the trial ends: then nothing locks.
    const coverRunsOn = licence.activeUntil !== null && Date.parse(licence.activeUntil) > ends;
    return !coverRunsOn && ends - now <= TRIAL_WARNING_MS ? { ...trial, tone: 'warn' } : trial;
  }
  if (licence.activeUntil === null) return null;
  const until = Date.parse(licence.activeUntil);
  if (Number.isNaN(until) || until - now > ENDING_SOON_MS) return null;
  return view(
    'ending',
    licenceBannerWords.ending(lastDayLabel(licence.activeUntil), nextLicenceStart(licence, until)),
  );
}

/** A count of screens as the dashboard and the Screens page write numbers: "1,000". */
export function screensLabel(count: number): string {
  return formatCount(count);
}

/**
 * "37 of 120 in use": the screens connected or claimed, of the screen licences that count now.
 * "3 in use" in try-out or locked: no licence counts, and "3 of 0 in use" looks like a fault.
 */
export function screensInUseText({ state, screens }: LicenceSummary): string {
  const inUse = formatCount(screens.inUse);
  return state === 'active'
    ? `${inUse} of ${formatCount(screens.limit)} in use`
    : `${inUse} in use`;
}

/**
 * An active organisation with more screens connected than its licences cover (a licence ended
 * while they were connected; spec 9): it cannot connect more, and its screens keep playing.
 */
export function overScreenLimit(licence: LicenceSummary): boolean {
  return licence.state === 'active' && licence.screens.inUse > licence.screens.limit;
}

/**
 * How many screens are parked now (docs/licence-parked-screens-design.md section 3.1): the screens
 * in use past the limit while the organisation is active; none otherwise.
 */
export function parkedCount(licence: LicenceSummary): number {
  return licence.state === 'active'
    ? Math.max(0, licence.screens.inUse - licence.screens.limit)
    : 0;
}

/** Pairing is an add: nobody can while the organisation is read-only. */
const NO_PLAYER_PAIRED = `${READ_ONLY_SO} no player can be paired now.`;
const MORE_THAN_LICENSED = 'More screens are connected than licensed, so';

/**
 * What a window that takes `lost` players (one or more) from their screens says last about pairing
 * them again, or null when that needs a new code only (Michael, 2026-12-24). A screen without its
 * player uses no licence, so the claim that pairs it again needs a free one: it is refused while
 * the screens left still use as many as the organisation has.
 */
export function pairAgainLimit(licence: LicenceSummary, lost: number): string | null {
  if (licence.state !== 'active') return NO_PLAYER_PAIRED;
  if (licence.screens.inUse - lost < licence.screens.limit) return null;
  return lost === 1
    ? `${MORE_THAN_LICENSED} it can be paired again only when a licence is free.`
    : `${MORE_THAN_LICENSED} they can be paired again only when licences are free.`;
}

/** The end of "Cancel pairing": how to pair a player afterwards, and what the licence asks first. */
export function pairAfterwardsText(licence: LicenceSummary): string {
  if (licence.state !== 'active') return NO_PLAYER_PAIRED;
  const how = 'To pair a player afterwards, enter the code it shows then.';
  return overScreenLimit(licence)
    ? `${how} ${MORE_THAN_LICENSED} a player can be paired only when a licence is free.`
    : how;
}

/** "1 screen licence", "1,000 screen licences". */
function screenLicencesText(count: number): string {
  return count === 1 ? '1 screen licence' : `${formatCount(count)} screen licences`;
}

/** The words of the notice of an organisation over its limit, or null when it is not (section 3.9). */
export function parkedNotice(licence: LicenceSummary): ParkingWords | null {
  if (!overScreenLimit(licence)) return null;
  const parked = parkedCount(licence);
  return parkingWords.over(
    formatCount(licence.screens.inUse),
    screenLicencesText(licence.screens.limit),
    parked === 1
      ? 'The screen added last is parked'
      : `The ${formatCount(parked)} screens added last are parked`,
    parked === 1,
  );
}

/** One screen a coming drop will park: its name, and when (the status view's `parkedFrom`). */
export interface ParkingSoon {
  readonly name: string;
  readonly from: string;
}

/** At most this many screens are named in the notice of a coming drop; then "and 3 more". */
export const PARKING_SOON_NAMED = 5;

const NAME_LIST = new Intl.ListFormat('en-AU', { style: 'long', type: 'conjunction' });

/**
 * The words of the notice of a coming drop of the limit (section 3.10), or null when the session
 * announces none or no screen is named: the first drop's day and limit, then the screens it and
 * any later drop within the window will park, each group with its Sydney day, the first
 * PARKING_SOON_NAMED by name, in the Screens list's order.
 */
export function parkingSoonNotice(
  licence: LicenceSummary,
  soon: readonly ParkingSoon[],
): ParkingWords | null {
  const { drop } = licence.screens;
  if (drop === null || soon.length === 0) return null;
  return comingWords(licence, drop, soon.length, `: ${namesOf(soon)}`);
}

/**
 * The screens named, grouped by day: "Front window and Lobby from 3 March 2027; Bar from …". The
 * first drop's screens come first, so the five named are the soonest; the sort is stable, so
 * inside a day they keep the list's order.
 */
function namesOf(soon: readonly ParkingSoon[]): string {
  const named = [...soon]
    .sort((a, b) => Date.parse(a.from) - Date.parse(b.from))
    .slice(0, PARKING_SOON_NAMED);
  const days = [...new Set(named.map((screen) => screen.from))];
  const groups = days.map(
    (from) =>
      `${NAME_LIST.format(named.filter((screen) => screen.from === from).map((s) => s.name))} from ${firstDayLabel(from)}`,
  );
  const more = soon.length - named.length;
  return `${groups.join('; ')}${more > 0 ? `, and ${formatCount(more)} more` : ''}`;
}

/**
 * The coming notice for `count` screens. While screens are parked already, the over-limit notice
 * above calls those "the screens added last", so the coming ones are "2 more screens", not "the 2
 * screens added last", which would name the parked ones.
 */
function comingWords(
  licence: LicenceSummary,
  drop: { readonly at: string; readonly limit: number },
  count: number,
  which: string,
): ParkingWords {
  const one = count === 1;
  const parked =
    parkedCount(licence) > 0
      ? one
        ? 'one more screen'
        : `${formatCount(count)} more screens`
      : one
        ? 'the screen added last'
        : `the ${formatCount(count)} screens added last`;
  return parkingWords.coming(
    firstDayLabel(drop.at),
    screenLicencesText(drop.limit),
    formatCount(licence.screens.inUse),
    parked,
    one,
    which,
  );
}

/**
 * The same notice without the names, for the Licence page, which has no status views to name the
 * screens from: how many the first drop will park, and that the Screens page names them; null
 * when none is announced. `onScreensPage` is for the Screens page itself when its statuses could
 * not be loaded: the count alone, without pointing at the page the reader is on.
 */
export function parkingSoonSummary(
  licence: LicenceSummary,
  onScreensPage = false,
): ParkingWords | null {
  const { drop } = licence.screens;
  if (drop === null) return null;
  const more = licence.screens.inUse - drop.limit - parkedCount(licence);
  if (more <= 0) return null;
  return comingWords(
    licence,
    drop,
    more,
    onScreensPage ? '' : `; the Screens page names ${more === 1 ? 'it' : 'them'}`,
  );
}

/** What a parked screen's badge says, and the line under it (section 3.9). */
export { PARKED_LABEL, PARKED_TEXT } from './screenStatusPush.ts';

/**
 * The quieter badge of a screen a coming drop will park: "Parked from 3 Mar". Short, to fit the
 * Screens list's Status column; the notice above the list and the screen's own page give the year.
 */
export function parkedFromLabel(from: string): string {
  const [year = 0, month = 1, day = 1] = lastSydneyDayOf(Date.parse(from) + 1)
    .split('-')
    .map(Number);
  return `Parked from ${SHORT_DAY_LABEL.format(Date.UTC(year, month - 1, day))}`;
}

/** The screen's own page, for a screen a coming drop will park (section 3.10). */
export function parkedFromText(from: string): string {
  return `From ${firstDayLabel(from)} this screen will be parked, if nothing changes. It will keep playing what it has, but nothing new can be pushed to it.`;
}

export const LICENCE_STATE_LABELS: { readonly [S in LicenceState]: string } = {
  tryout: 'Try-out',
  active: 'Active',
  locked: 'Locked',
};

/** The state as the Licence page and Settings say it: "Trial" and "Trial ended" too (section 3.7). */
export function licenceStateLabel(licence: LicenceSummary): string {
  if (licence.trial && licence.state === 'active') return 'Trial';
  if (licence.trial && licence.state === 'locked') return 'Trial ended';
  return LICENCE_STATE_LABELS[licence.state];
}

/** The Kind column of the Licence page's list (section 3.7). */
export const LICENCE_KIND_LABELS: { readonly [K in LicenceKind]: string } = {
  licence: 'Licence',
  trial: 'Trial',
};

export const LICENCE_STATUS_LABELS: { readonly [S in LicenceStatus]: string } = {
  current: 'Current',
  upcoming: 'Upcoming',
  ended: 'Ended',
  void: 'Void',
};

/** The pill of a licence's status: the words carry it, the colour only marks the current one. */
export const LICENCE_STATUS_TONES: { readonly [S in LicenceStatus]: 'ok' | 'neutral' } = {
  current: 'ok',
  upcoming: 'neutral',
  ended: 'neutral',
  void: 'neutral',
};

/** The pill of the organisation's state. */
export const LICENCE_STATE_TONES: { readonly [S in LicenceState]: 'ok' | 'warn' | 'neutral' } = {
  tryout: 'neutral',
  active: 'ok',
  locked: 'warn',
};

export const LICENCE_PLAN_LABELS: { readonly [P in LicencePlan]: string } = {
  essential: 'Essential',
  professional: 'Professional',
  custom: 'Custom',
};

/** What the Licence page says of the state, under its name. */
export function licenceStateLine(licence: LicenceSummary): string {
  const trialEnd = licence.trial && licence.state === 'active' ? trialEndOf(licence) : null;
  if (trialEnd !== null) return `A trial counts now. It ends on ${lastDayLabel(trialEnd)}.`;
  if (licence.trial && licence.state === 'locked' && licence.lockedSince !== null) {
    return `The trial ended on ${lastDayLabel(licence.lockedSince)}. The organisation is read-only.`;
  }
  if (licence.state === 'tryout')
    return 'No licence has started yet. The organisation is read-only.';
  if (licence.state === 'locked') {
    return licence.lockedSince === null
      ? 'No licence counts now. The organisation is read-only.'
      : `No licence counts now: the last one ended on ${lastDayLabel(licence.lockedSince)}. The organisation is read-only.`;
  }
  return licence.activeUntil === null
    ? 'A licence counts now.'
    : `A licence counts now, until the end of ${lastDayLabel(licence.activeUntil)}.`;
}

/**
 * What every read-only note says while the organisation is not active, to every role
 * (features/shared/ReadOnlyNote.tsx): the licence stops the change, not the reader's role. Only
 * "edited": deleting, and revoking a player, still work.
 */
export const READ_ONLY_ORGANISATION_NOTE =
  'This organisation is read-only, so nothing here can be edited.';

/** The 409s that refuse to delete something still in use (packages/contracts/src/errors.ts). */
export const IN_USE_CODES: ReadonlySet<string> = new Set([
  'media_in_use',
  'playlist_in_use',
  'app_in_use',
  'schedule_in_use',
  'layout_in_use',
]);

/**
 * The API refused a delete because the item is still in use (IN_USE_CODES): its own 409, never a
 * lost answer. The place that shows the refusal decides with this whether to add the in-use note
 * (InUseLicenceNote), which is given nothing of the error.
 */
export function isInUseRefusal(error: unknown): boolean {
  return isApiRequestError(error) && error.fromApi && IN_USE_CODES.has(error.code);
}

/**
 * Under an in-use refusal while the organisation is read-only (Michael's decision of 2026-12-17,
 * "Explain it in the portal"): the refusal says to take the item out of use first, and taking it
 * out of use is a change, which read-only refuses too. Null while the organisation is active.
 * After a trial alone (`trial`), as for a try-out: there is no licence to renew
 * (docs/licence-trials-design.md section 4.6).
 */
export function inUseLicenceNote(state: LicenceState, trial: boolean): string | null {
  if (state === 'active') return null;
  const rest =
    state === 'tryout' || trial
      ? 'A licence lets it change the rest.'
      : 'A renewed licence lets it change the rest.';
  return `While this organisation is read-only, it can delete only what is not in use, because taking something out of use is a change too. ${rest}`;
}
