import {
  LICENCE_CONFIRM_LINK_DAYS,
  LICENCE_CONTACT_LINE,
  LICENCE_DROP_NAMES_MAX,
  LICENCE_PAY_TO_KEEP_GOING,
  LICENCE_PAY_TO_START,
  licencePayToRenew,
  type LicenceInterval,
  type LicenceNoticeKind,
} from '@tinnox/contracts';
import type { OrgId } from '@tinnox/db';
import {
  coverEndedBy,
  coverKindEndingAt,
  coverKindOf,
  endedSentAtOf,
  HOLDING_HEADING,
  holdFromOf,
  isVoid,
  lastEndToldOf,
  lastSydneyDayOf,
  licenceStateOf,
  parkedHoldFromOf,
  startOfHoldDay,
  sydneyDateOf,
  sydneyDaysBetween,
  type LicenceGrant,
  type NoticeFacts,
  type NoticeRecord,
  type UnreachableReason,
} from '@tinnox/domain';
import type { MailMessage } from './mail.ts';

// Every e-mail of the licence notices: the customer's (docs/licence-email-phase-design.md sections
// 4.5 and 4.6), the confirmation e-mail (3.2) and TINNOX staff's (4.3 and 4.4). Pure: the run's
// clock is in the facts, and every day and weekday is worked out from instants in Sydney time,
// never written down. The words are final (items 44 and 45, decision 23, 2026-12-22; those that ask
// to pay an invoice, docs/licence-stripe-design.md section 8.2, 2026-12-27); the contact line's
// value is LICENCE_CONTACT_LINE.

/** A notice this run claimed: the row, and what its e-mail is about. */
export interface ClaimedNotice {
  readonly id: string;
  readonly kind: LicenceNoticeKind;
  /** Epoch milliseconds. */
  readonly about: number;
  readonly displayId: string | null;
  /** Only for `parked_hold_7` and `parked_held`: the screens the e-mail lists. */
  readonly screens: readonly string[];
  /** The attempt this claim is: 1 for a new row. */
  readonly attempt: number;
}

/** What the decide step read of one organisation, as an e-mail's text may use it. */
export interface NoticeOrgFacts {
  readonly orgName: string;
  readonly portalOrigin: string;
  /** The run's clock, epoch milliseconds. */
  readonly now: number;
  readonly grants: readonly LicenceGrant[];
  /** The period of each of them that a payment wrote, as the rules read it. */
  readonly paid: NoticeFacts['paid'];
  /**
   * What the next invoice buys when paying it now renews the licence, or null (readPayInvoice), as
   * the session says it at the same instant (docs/licence-stripe-design.md section 8.2).
   */
  readonly payInvoice: LicenceInterval | null;
  readonly notices: readonly NoticeRecord[];
  /** The screens in use, in the Screens list's order when one is parked or a drop is announced. */
  readonly inUse: readonly string[];
  /** The names of the screens the due notices name, by id. */
  readonly screenNames: ReadonlyMap<string, string>;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** "Tuesday 30 June 2026" for a calendar date (YYYY-MM-DD); the weekday comes from the date. */
export function longDate(isoDate: string): string {
  const [year, month, day] = isoDate.split('-').map(Number) as [number, number, number];
  const weekday = new Date(Date.UTC(year, month - 1, day, 12)).getUTCDay();
  return `${WEEKDAYS[weekday] ?? ''} ${String(day)} ${MONTHS[month - 1] ?? ''} ${String(year)}`;
}

/** One line: customer text must not start a line of its own. */
export const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

/**
 * `oneLine`, with a web address broken up, so that a mail program makes no link of it: a space
 * after a full stop before a letter, and after a colon before a slash. "Room 2.14" stays as it is.
 * For what a person at a customer may write: a screen's name, and the heading in the emergency
 * e-mail to staff. An organisation's or a site's name comes from the staff tool.
 *
 * Known limits, which a mail program may still make a link of (2026-12-24): a bare number address
 * (192.0.2.10), a phone number, a full stop that only looks like one (U+3002, U+FF0E), and an
 * invisible character between the full stop and the letter (U+200B).
 */
export const unlinked = (text: string): string =>
  oneLine(text)
    .replace(/\.(?=\p{L})/gu, '. ')
    .replace(/:(?=\/)/g, ': ');

/**
 * The screens a `drop` at `about` parks, in the Screens list's order, as many as it names: those
 * past the coming limit but not past the limit now, which are parked already (2026-12-24).
 */
export function droppedScreens(
  org: Pick<NoticeOrgFacts, 'grants' | 'inUse' | 'now'>,
  about: number,
): { readonly shown: readonly string[]; readonly more: number } {
  const limitAt = (t: number): number => licenceStateOf(org.grants, t).limit;
  const parked = org.inUse.slice(limitAt(about), limitAt(org.now));
  return {
    shown: parked.slice(0, LICENCE_DROP_NAMES_MAX),
    more: Math.max(0, parked.length - LICENCE_DROP_NAMES_MAX),
  };
}

const plural = (n: number, one: string, many: string): string =>
  `${String(n)} ${n === 1 ? one : many}`;

/**
 * The hold day `H` of the lock `about`, from its sent `ended` notice. The rules give no hold
 * notice before `ended` is sent; a missing one throws rather than name a day later than the real
 * one.
 */
function holdOf(org: NoticeOrgFacts, about: number): number {
  const sentAt = endedSentAtOf(org.notices, about);
  if (sentAt === null) {
    throw new RangeError('a hold notice needs the sent ended notice of its lock');
  }
  return holdFromOf(sentAt);
}

/**
 * The screens `ids` grouped by their own hold day `H` (parkedHoldFromOf), earliest first: each from
 * the sent open `parked` row of the screen (section 6.10), never from the day of this run, so a
 * caught-up reminder never names a day later than the real one. A screen with no such row throws.
 */
function byParkedHold(
  ids: readonly string[],
  org: NoticeOrgFacts,
): { readonly hold: number; readonly ids: readonly string[] }[] {
  const groups = new Map<number, string[]>();
  for (const id of ids) {
    const sentAt = org.notices.find(
      (n) => n.kind === 'parked' && n.displayId === id && n.closedAt === null && n.sentAt !== null,
    )?.sentAt;
    if (sentAt === undefined || sentAt === null) {
      throw new RangeError('a parked-screen reminder needs the sent parked notice of each screen');
    }
    const hold = parkedHoldFromOf(org.grants, sentAt, org.now);
    groups.set(hold, [...(groups.get(hold) ?? []), id]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a - b)
    .map(([hold, group]) => ({ hold, ids: group }));
}

const holdDate = (hold: number): string => longDate(sydneyDateOf(hold));

/**
 * "trial" when the cover that ended at the lock `lockedSince` was a trial, else "licence"
 * (section 4.2: a trial uses "trial" in its e-mails). The cover kind is that of the instant
 * before the lock, when that cover still counted and ended at the lock.
 */
const endedCover = (org: NoticeOrgFacts, lockedSince: number): 'trial' | 'licence' =>
  coverKindOf(org.grants, lockedSince - 1) === 'trial' ? 'trial' : 'licence';

/**
 * What a `renewed` e-mail states (section 4.2; decision 23, 2b), from the last end the contacts were
 * told of, the old end. lastEndToldOf gives it to the rule and to this text alike, so the end of a
 * paid licence that carried the cover on is one (docs/licence-stripe-design.md section 7.2):
 * - `from`, the instant it states the screens from: the latest licence end on file at or before
 *   the old end, which is the old end itself while a licence still ends there (and the old end too
 *   when no licence had ended by it), or now when that end has passed (decision 25);
 * - `lapsed`, whether something had stopped (only then "Everything works again."), whenever the
 *   e-mail itself goes: cover had lapsed at the real end, or the contacts were e-mailed `ended`
 *   about the old end, also when a licence recorded later that day `--from` it leaves no gap in
 *   the dates (2026-12-24);
 * - `kind`: `trial` when the cover now is a trial's (staff moved its last day later); else
 *   `after_trial` when the cover that ended at the real end was a trial; else `licence`.
 * The real end is the old end, or the latest licence end before it when cover stopped there and
 * every notice about the old end went before it: a trial or licence ended early (decisions 24
 * and 25, below). The rules give no `renewed` before such a notice was sent; a missing one throws.
 */
function renewedFacts(org: NoticeOrgFacts): {
  readonly from: number;
  readonly lapsed: boolean;
  readonly kind: 'trial' | 'after_trial' | 'licence';
} {
  const last = lastEndToldOf(org);
  if (last === null) throw new RangeError('a renewed notice needs a sent notice of the old end');
  // The date (decision 25): the latest licence end on file at or before `last`, or now when it has
  // passed. The subject and "Everything works again." (decisions 24 and 25): a trial or licence
  // ended early, so no licence ends at `last` any more, counts from its own end if cover stopped
  // there and every notice about `last` went before it.
  // A licence moved later fails one of the two: cover runs on from the earlier end, or its notices
  // went after it. The one exception is accepted for good (design 4.2): cover that lapsed after every
  // notice about `last` went, and came back on a licence not past `last` whose last day staff later
  // moved past it, gets the sentence late.
  const ended = coverEndedBy(org.grants, last);
  const cutShort =
    ended !== null &&
    ended.end < last &&
    licenceStateOf(org.grants, ended.end).state !== 'active' &&
    org.notices.every((n) => n.about !== last || n.sentAt === null || n.sentAt < ended.end);
  const end = cutShort ? ended.end : last;
  const kind =
    coverKindOf(org.grants, org.now) === 'trial'
      ? 'trial'
      : coverKindEndingAt(org.grants, end) === 'trial'
        ? 'after_trial'
        : 'licence';
  return {
    from: Math.max(ended?.end ?? last, org.now),
    lapsed:
      licenceStateOf(org.grants, end).state !== 'active' ||
      endedSentAtOf(org.notices, last) !== null,
    kind,
  };
}

/**
 * The first instant of the licence on file that starts next, after now and not before `after`, or
 * null when there is none (decision 23, 2c; the banner's rule, apps/portal/src/lib/licence.ts
 * `nextLicenceStart`). A void licence never starts.
 */
function nextStartOf(org: NoticeOrgFacts, after: number): number | null {
  const starts = org.grants
    .filter((g) => !isVoid(g) && g.startsAt > org.now && g.startsAt >= after)
    .map((g) => g.startsAt);
  return starts.length === 0 ? null : Math.min(...starts);
}

/** The subject of a hold reminder, with the real days to `hold`: "today" on the hold day itself. */
function holdSubject(screens: string, now: number, hold: number): string {
  const days = sydneyDaysBetween(now, hold);
  if (days <= 0) return `${screens} show a holding screen from today`;
  return `${screens} will show a holding screen ${days === 1 ? 'tomorrow' : `in ${String(days)} days`}`;
}

/**
 * The last line for a customer whose next invoice renews the licence that ends, in the place of the
 * one that asks TINNOX. The first warning of a yearly and of a monthly licence says that the
 * invoice is still to come: staff are told to send it once a warning about that end was handed over
 * (docs/licence-stripe-design.md section 9).
 * First is the kind, not whether one went before it. So `ending_60` and `ending_7` caught up late
 * still say it, and `ending_14` or `ending_1` as the only one handed over says what to do when no
 * invoice comes, because the end is near by then.
 */
const payToRenew = (kind: LicenceNoticeKind, next: LicenceInterval): string =>
  kind === 'ending_60' || kind === 'ending_7'
    ? `To renew, pay the invoice for the next ${next}. Stripe will send it for TINNOX in the next few days.`
    : licencePayToRenew(next);

/** TINNOX's contact line, under the link and above the footer (decision 23, point 1). */
const CONTACT_TINNOX = `Contact TINNOX: ${LICENCE_CONTACT_LINE}`;

/** The customer footer, last in every customer e-mail and the confirmation e-mail. */
const LICENCE_CUSTOMER_FOOTER =
  'You receive this because TINNOX has this address as a licence contact of the organisation named above. To change it, ask TINNOX.';

function screenLines(ids: readonly string[], org: NoticeOrgFacts): string[] {
  return ids.map(
    (id) =>
      `Screen: ${unlinked(org.screenNames.get(id) ?? 'a screen whose name could not be read')}`,
  );
}

/**
 * The e-mail of the notices of one message: one organisation notice, or every `parked` row
 * claimed in the run together (section 6.10: one e-mail per organisation per run). The subject
 * is fixed text (a number of days at most); the organisation's and screens' names are customer
 * text and stand only on `Organisation:` and `Screen:` lines.
 */
export function licenceNoticeEmail(
  notices: readonly ClaimedNotice[],
  org: NoticeOrgFacts,
): Omit<MailMessage, 'to'> {
  const first = notices[0];
  if (first === undefined) throw new RangeError('a licence notice e-mail needs a notice');
  const state = licenceStateOf(org.grants, org.now);
  const label = [`Organisation: ${oneLine(org.orgName)}`];
  const link = `Licence details: ${org.portalOrigin}/licence`;
  const lastDay = (about: number, what: 'trial' | 'licence'): string =>
    `Last day of the ${what}: ${longDate(lastSydneyDayOf(about))} (Sydney time)`;
  // Decision 23: the last line asks TINNOX, or after a trial for a licence (2a), or to pay the
  // invoice that renews (`pay`), unless a licence on file starts later, which it names instead
  // (2c): after the last day for an ending notice, after the hold day for the others. With a sooner
  // one the line asks TINNOX (6e, accepted), and never to pay, because that licence is on its way.
  const { payInvoice } = org;
  const ask = (
    what: 'trial' | 'licence',
    next: number | null,
    nextWord: string,
    pay: string | null,
  ): string => {
    if (next !== null) return `${nextWord} starts on ${longDate(sydneyDateOf(next))}.`;
    return pay ?? (what === 'trial' ? 'Ask TINNOX for a licence.' : 'To renew, ask TINNOX.');
  };
  const askAfterHold = (what: 'trial' | 'licence', hold: number): string => {
    const next = nextStartOf(org, -Infinity);
    const pay = payInvoice === null || next !== null ? null : LICENCE_PAY_TO_START;
    return ask(what, next !== null && next > hold ? next : null, 'The next licence', pay);
  };
  const until = (what: 'trial' | 'licence'): string =>
    what === 'trial' ? 'until a licence starts' : 'until the licence is renewed';
  const comeBack = (what: 'trial' | 'licence'): string =>
    what === 'trial'
      ? 'When a licence starts, every screen it covers comes back within minutes.'
      : 'Renewing brings back every screen the licence covers within minutes.';
  let subject: string;
  let body: string[];
  switch (first.kind) {
    case 'ending_60':
    case 'ending_14':
    case 'ending_7':
    case 'ending_3':
    case 'ending_1': {
      // The real number of days, counting the last day itself: due on L - 59 is "60 days".
      const days = sydneyDaysBetween(org.now, first.about - 1) + 1;
      const trial = coverKindOf(org.grants, org.now) === 'trial';
      const what = trial ? 'trial' : 'licence';
      const when = days <= 1 ? 'today' : `in ${String(days)} days`;
      const pay =
        payInvoice === null
          ? null
          : trial
            ? LICENCE_PAY_TO_KEEP_GOING
            : payToRenew(first.kind, payInvoice);
      subject = `Your TINNOX CMS ${what} ends ${when}`;
      body = [
        ...label,
        lastDay(first.about, what),
        `Screens licensed: ${String(state.limit)}`,
        '',
        `After that day nothing can be changed in TINNOX CMS ${until(what)}. Screens keep playing for at least 30 days after we e-mail that it has ended.`,
        ask(what, nextStartOf(org, first.about), trial ? 'A licence' : 'The next licence', pay),
      ];
      break;
    }
    case 'ended': {
      const hold = holdFromOf(org.now);
      const what = endedCover(org, first.about);
      // A parked screen keeps its own days while locked, if its e-mail was handed over (6.10).
      const parkedDays = org.notices.some(
        (n) => n.kind === 'parked' && n.sentAt !== null && n.closedAt === null,
      );
      subject = `Your TINNOX CMS ${what} has ended`;
      body = [
        ...label,
        lastDay(first.about, what),
        '',
        'TINNOX CMS is now read-only: you can look and remove, but not add, change, upload, pair or publish.',
        `Screens keep playing what they show until ${longDate(lastSydneyDayOf(startOfHoldDay(hold)))}.`,
        `From ${holdDate(hold)} they show a holding screen ("${HOLDING_HEADING}") ${until(what)}.`,
        ...(parkedDays
          ? ['Days without a licence do not count towards the 30 days of a parked screen.']
          : []),
        `${comeBack(what)} Nothing needs to be paired or published again.`,
        askAfterHold(what, hold),
      ];
      break;
    }
    case 'hold_7':
    case 'hold_1': {
      const hold = holdOf(org, first.about);
      const what = endedCover(org, first.about);
      subject = holdSubject('Your TINNOX CMS screens', org.now, hold);
      body = [
        ...label,
        '',
        `From ${holdDate(hold)} your screens show a holding screen ("${HOLDING_HEADING}") ${until(what)}.`,
        comeBack(what),
        askAfterHold(what, hold),
      ];
      break;
    }
    case 'held': {
      // The real hold day, never "this morning": a caught-up `held` goes later.
      const hold = holdOf(org, first.about);
      const what = endedCover(org, first.about);
      subject = 'Your TINNOX CMS screens now show a holding screen';
      body = [
        ...label,
        '',
        `Since ${holdDate(hold)} your screens show a holding screen. ${comeBack(what)}`,
        askAfterHold(what, hold),
      ];
      break;
    }
    case 'drop': {
      const { limit } = licenceStateOf(org.grants, first.about);
      const { shown, more } = droppedScreens(org, first.about);
      const count = shown.length + more;
      // While screens are parked already these are "more", in the portal's words (comingWords,
      // apps/portal/src/lib/licence.ts).
      const parkedAlready = org.inUse.length > licenceStateOf(org.grants, org.now).limit;
      const parks = !parkedAlready
        ? plural(count, 'screen', 'screens')
        : count === 1
          ? 'one more screen'
          : `${String(count)} more screens`;
      subject = 'Some of your TINNOX CMS screens will be parked';
      body = [
        ...label,
        '',
        `From ${longDate(sydneyDateOf(first.about))} (Sydney time) this organisation has ${plural(limit, 'screen licence', 'screen licences')}, and ${plural(org.inUse.length, 'screen is', 'screens are')} connected. If nothing changes, ${parks} will be parked from that day:`,
        ...screenLines(shown, org),
        ...(more > 0 ? [`and ${String(more)} more; the Screens page lists them`] : []),
        '',
        'A parked screen keeps playing what it has but receives nothing new, and 30 days after we e-mail that it is parked it shows a holding screen.',
        'To keep them, ask TINNOX for more licences, or disconnect screens you no longer need.',
      ];
      break;
    }
    case 'parked': {
      const hold = holdFromOf(org.now);
      subject = 'Some of your TINNOX CMS screens are parked';
      body = [
        ...label,
        '',
        'These screens are now parked. They keep playing what they have but receive nothing new:',
        ...screenLines(
          notices.flatMap((n) => (n.displayId === null ? [] : [n.displayId])),
          org,
        ),
        '',
        `From ${holdDate(hold)} each shows a holding screen ("${HOLDING_HEADING}"), unless licences are added or other screens are disconnected.`,
      ];
      break;
    }
    case 'parked_hold_7':
    case 'parked_held': {
      // Each screen's own hold day, from its `parked` row (section 6.10): a caught-up reminder,
      // or screens parked on different days, never get "today + 7".
      const soon = first.kind === 'parked_hold_7';
      const groups = byParkedHold(first.screens, org);
      const earliest = groups[0]?.hold;
      if (earliest === undefined) throw new RangeError('a parked-screen reminder needs a screen');
      subject = soon
        ? holdSubject('Parked TINNOX CMS screens', org.now, earliest)
        : 'Parked TINNOX CMS screens now show a holding screen';
      body = [
        ...label,
        '',
        soon
          ? `These parked screens show a holding screen ("${HOLDING_HEADING}") from the day given, unless licences are added or other screens are disconnected.`
          : 'These parked screens show a holding screen.',
        ...groups.flatMap((g) => [
          '',
          `${soon ? 'From' : 'Since'} ${holdDate(g.hold)}:`,
          ...screenLines(g.ids, org),
        ]),
        '',
        'Adding licences or disconnecting other screens brings them back within minutes.',
      ];
      break;
    }
    case 'renewed': {
      // Decision 23, 2b: a trial moved later, a licence after a trial, or a licence renewed;
      // "Everything works again." only when something had stopped (renewedFacts), and then with the
      // parked screens named as the exception (2026-12-24).
      const runsUntil = longDate(lastSydneyDayOf(first.about));
      const { from, lapsed, kind } = renewedFacts(org);
      if (kind === 'trial') {
        // Only a running trial is moved later (scripts/lib/provision.ts), so nothing stopped.
        subject = 'Your TINNOX CMS trial has been extended';
        body = [...label, '', `Your trial now runs until ${runsUntil}.`];
        break;
      }
      subject =
        kind === 'after_trial'
          ? 'Your TINNOX CMS licence is in place'
          : 'Your TINNOX CMS licence has been renewed';
      const works =
        org.inUse.length > state.limit
          ? ' Everything works again, except the screens that are parked.'
          : ' Everything works again.';
      body = [
        ...label,
        '',
        `Your licence now runs until ${runsUntil}, with ${plural(licenceStateOf(org.grants, from).limit, 'screen', 'screens')} from ${longDate(sydneyDateOf(from))}.${lapsed ? works : ''}`,
      ];
      break;
    }
    case 'unreachable':
      // A record for staff, never a customer e-mail (section 4.4).
      throw new RangeError('an unreachable record is not a customer notice');
  }
  return {
    subject,
    text: [...body, '', link, CONTACT_TINNOX, '', LICENCE_CUSTOMER_FOOTER, ''].join('\n'),
  };
}

/**
 * The confirmation e-mail of a licence contact (section 3.2; decision 23, point 3). The token
 * travels in the fragment, never to a server log, as the alert link's does, on a line of its own.
 * The organisation's name is customer text and stands only on its `Organisation:` line. No
 * "Licence details" line: its reader may have no portal account.
 */
export function licenceContactConfirmEmail(
  orgName: string,
  portalOrigin: string,
  token: string,
): Omit<MailMessage, 'to'> {
  return {
    subject: 'Confirm licence notices from TINNOX CMS',
    text: [
      `Organisation: ${oneLine(orgName)}`,
      '',
      `The organisation above named this address to receive TINNOX CMS licence notices. To agree, open this link within ${String(LICENCE_CONFIRM_LINK_DAYS)} days and press 'Confirm this address'.`,
      '',
      `${portalOrigin}/licence/confirm#${token}`,
      CONTACT_TINNOX,
      '',
      LICENCE_CUSTOMER_FOOTER,
      '',
    ].join('\n'),
  };
}

/** A line of a staff e-mail: the organisation, and its name when the run read it. */
export interface StaffLine {
  readonly orgId: OrgId;
  /** Null for an organisation the run could not read: its line gives the id only. */
  readonly orgName: string | null;
}

/** Why the daily list names an organisation: the rules' reason, or the job failed for it. */
export type DailyListReason = UnreachableReason | 'not_checked';

/** The id first, then what is said, then the organisation's own name last, on the one line. */
const staffLine = (line: StaffLine, what: string): string =>
  line.orgName === null
    ? `${line.orgId}, ${what}`
    : `${line.orgId}, ${what}: ${oneLine(line.orgName)}`;

/** The last line of every licence e-mail to TINNOX staff, the emergency one included. */
export const STAFF_FOOTER =
  'You receive this because this address is in LICENCE_STAFF_EMAILS of the TINNOX CMS API.';

// The staff e-mails' words are final (item 45, decision 23, 2026-12-22). The subjects are fixed
// text: an organisation's name is customer text and goes only at the end of a line of the body.

/**
 * The kinds whose e-mail staff get a copy of (section 4.3 item 1), and what its line says; and
 * `first_ending`, the first "ends" warning about an end, whose line reminds staff to send the next
 * invoice (docs/licence-stripe-design.md section 9). It never says that the licence can be paid from
 * that day: that is false for a monthly licence whose last day staff moved later.
 */
const COPY_TEXT = {
  ended: "'licence or trial has ended' e-mail sent",
  held: "'screens now show a holding screen' e-mail sent",
  parked_held: "'parked screens now show a holding screen' e-mail sent",
  first_ending:
    "first 'licence or trial ends' e-mail sent. If it pays through Stripe, send its next invoice now (by the month: not before the last 7 days of the licence it has paid for; licence-list shows its last day)",
};
export type StaffCopyKind = keyof typeof COPY_TEXT;
export const isCopied = (kind: LicenceNoticeKind): kind is StaffCopyKind & LicenceNoticeKind =>
  kind in COPY_TEXT;

/**
 * Staff's copy of the `ended`, `held` and `parked_held` e-mails of a run (section 4.3 item 1), and
 * of each first "ends" warning.
 */
export function licenceStaffCopyEmail(
  copies: readonly (StaffLine & { readonly kind: StaffCopyKind })[],
): Omit<MailMessage, 'to'> {
  return {
    subject: 'TINNOX CMS licence notices sent',
    text: [
      'These licence notices were handed to our mail provider, each for at least one confirmed licence contact:',
      '',
      ...copies.map((c) => staffLine(c, COPY_TEXT[c.kind])),
      '',
      STAFF_FOOTER,
      '',
    ].join('\n'),
  };
}

/** The stuck-notice e-mail of a run (sections 4.3 item 3 and 5.2). */
export function licenceStuckNoticeEmail(
  stuck: readonly (StaffLine & { readonly kind: LicenceNoticeKind })[],
): Omit<MailMessage, 'to'> {
  return {
    subject: 'TINNOX CMS licence notice not recorded',
    text: [
      'These licence notices are still not recorded as sent after their second attempt, or, for',
      'a daily reminder of parked screens, two days running:',
      '',
      ...stuck.map((s) => staffLine(s, `${s.kind} not recorded`)),
      '',
      'The API log says why each send or record failed. The next attempt is a day later.',
      '',
      STAFF_FOOTER,
      '',
    ].join('\n'),
  };
}

const REASON_TEXT: { readonly [R in DailyListReason]: string } = {
  no_contact: 'no contact',
  none_confirmed: 'none confirmed',
  links_unanswered: 'three links unanswered',
  not_handed_over: 'not handed over',
  not_checked: 'not checked: the notice job failed for this organisation',
};

/** The daily list (section 4.4): a line per organisation that no licence notice can reach. */
export function licenceDailyListEmail(
  lines: readonly (StaffLine & { readonly reason: DailyListReason })[],
): Omit<MailMessage, 'to'> {
  return {
    subject: 'TINNOX CMS licence notices: organisations nobody can warn',
    text: [
      'No licence notice can reach these organisations. That starts no hold, and it stops none already announced:',
      '',
      ...lines.map((l) => staffLine(l, REASON_TEXT[l.reason])),
      '',
      STAFF_FOOTER,
      '',
    ].join('\n'),
  };
}
