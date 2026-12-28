import { describe, expect, it } from 'vitest';
import type { LicenceNoticeKind } from '@tinnox/contracts';
import { licenceStateOf, type LicenceGrant } from './licence.ts';
import {
  coverEndedBy,
  coverKindEndingAt,
  dueNotices,
  endingBannerFromOf,
  endingNoticeCoverOf,
  holdDayOf,
  holdFromOf,
  holdOf,
  lastEndToldOf,
  parkedRowsOf,
  renewalKindOf,
  type DueNotice,
  type HoldFacts,
  type NoticeFacts,
  type NoticeRecord,
} from './licence-notices.ts';

// docs/licence-email-phase-design.md sections 4 and 6. Instants are written in UTC; the comment
// beside each gives Sydney's wall clock (AEST is UTC+10, AEDT UTC+11).
const at = (iso: string): number => Date.parse(iso);
const DAY_MS = 86_400_000;

describe('holdFromOf: 05:00 Sydney on the 31st day after the day of the e-mail (section 6.1)', () => {
  it("gives the design's example: ended e-mailed on 1 July 2028, held from 1 August", () => {
    // 09:00 Saturday 1 July 2028 AEST.
    expect(holdFromOf(at('2028-06-30T23:00:00.000Z'))).toBe(at('2028-07-31T19:00:00.000Z'));
  });

  it('gives the same day for every instant of the day of sending, and the next from its end', () => {
    const h = at('2028-07-31T19:00:00.000Z'); // 05:00 1 August 2028 AEST
    expect(holdFromOf(at('2028-06-30T14:00:00.000Z'))).toBe(h); // 00:00 1 July
    expect(holdFromOf(at('2028-07-01T13:59:59.999Z'))).toBe(h); // 23:59:59.999 1 July
    expect(holdFromOf(at('2028-07-01T14:00:00.000Z'))).toBe(at('2028-08-01T19:00:00.000Z')); // 00:00 2 July
  });

  it('lands on 05:00 Sydney across the end of daylight saving (Sunday 4 April 2027)', () => {
    // 15:00 Saturday 20 March 2027 AEDT; H is 05:00 Tuesday 20 April 2027 AEST.
    expect(holdFromOf(at('2027-03-20T04:00:00.000Z'))).toBe(at('2027-04-19T19:00:00.000Z'));
  });

  it('lands on 05:00 Sydney across the start of daylight saving (Sunday 3 October 2027)', () => {
    // 09:00 Monday 20 September 2027 AEST; H is 05:00 Thursday 21 October 2027 AEDT.
    expect(holdFromOf(at('2027-09-19T23:00:00.000Z'))).toBe(at('2027-10-20T18:00:00.000Z'));
  });

  it('refuses an instant that is not one', () => {
    expect(() => holdFromOf(Number.NaN)).toThrow(RangeError);
  });
});

const MINUTE = 60_000;

/** Sydney's wall clock at `epochMs`, as YYYY-MM-DD HH:mm, so expected values read as the design's. */
function sydney(epochMs: number): string {
  const p: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {};
  for (const { type, value } of new Intl.DateTimeFormat('en-US', {
    timeZone: 'Australia/Sydney',
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(epochMs))
    p[type] = value;
  return `${p.year ?? ''}-${p.month ?? ''}-${p.day ?? ''} ${p.hour ?? ''}:${p.minute ?? ''}`;
}

const licence = (startsAt: string, endsAt: string, screens = 10, trial = false): LicenceGrant => ({
  screens,
  startsAt: at(startsAt),
  endsAt: at(endsAt),
  trial,
});

const facts = (over: Partial<NoticeFacts>): NoticeFacts => ({
  grants: [],
  paid: [],
  notices: [],
  inUse: 0,
  parked: new Set(),
  renewsAutomatically: false,
  holdsOff: false,
  ...over,
});

const sent = (
  kind: LicenceNoticeKind,
  about: number,
  sentAt: number,
  displayId: string | null = null,
): NoticeRecord => ({
  kind,
  about,
  displayId,
  sentAt,
  closedAt: null,
});

const kinds = (due: readonly DueNotice[]): string[] => due.map((n) => n.kind);

/**
 * The job, every 15 minutes from `from` to `to`: the rows of parkedRowsOf are closed, and each
 * notice due is handed over at once and recorded as sent. The screens of `start.parked` are parked
 * only while the organisation is active. Returns each send as "kind at Sydney time", in order.
 */
function run(start: NoticeFacts, from: number, to: number): string[] {
  let notices: NoticeRecord[] = [...start.notices];
  const log: string[] = [];
  for (let now = from; now <= to; now += 15 * MINUTE) {
    const active = licenceStateOf(start.grants, now).state === 'active';
    const current = { ...start, parked: active ? start.parked : new Set<string>(), notices };
    const { close } = parkedRowsOf(current, now);
    notices = notices.map((n) =>
      n.kind === 'parked' && n.displayId !== null && close.includes(n.displayId)
        ? { ...n, closedAt: n.closedAt ?? now }
        : n,
    );
    for (const n of dueNotices({ ...current, notices }, now)) {
      notices.push({
        kind: n.kind,
        about: n.about,
        displayId: n.displayId,
        sentAt: now,
        closedAt: null,
      });
      log.push(`${n.kind} ${sydney(now)}`);
    }
  }
  return log;
}

// A yearly licence (section 4.2): last day Friday 30 June 2028, so activeUntil is 00:00 Saturday
// 1 July 2028 AEST.
const YEARLY = licence('2027-06-30T14:00:00.000Z', '2028-06-30T14:00:00.000Z');
const YEARLY_END = YEARLY.endsAt;

describe('dueNotices: the ending warnings of a yearly licence (section 4.2)', () => {
  it('warns at 09:00 on L - 59, L - 13 and L, and at no other moment', () => {
    expect(
      run(facts({ grants: [YEARLY] }), at('2028-04-01T00:00:00.000Z'), YEARLY_END - 1),
    ).toEqual([
      'ending_60 2028-05-02 09:00',
      'ending_14 2028-06-17 09:00',
      'ending_1 2028-06-30 09:00',
    ]);
  });

  it('is not due a millisecond before 09:00, and is due at 09:00, about activeUntil', () => {
    const nine = at('2028-05-01T23:00:00.000Z'); // 09:00 2 May 2028 AEST
    expect(dueNotices(facts({ grants: [YEARLY] }), nine - 1)).toEqual([]);
    expect(dueNotices(facts({ grants: [YEARLY] }), nine)).toEqual([
      { kind: 'ending_60', about: YEARLY_END, displayId: null, screens: [] },
    ]);
  });

  it('catches up with only the most urgent: ending_1 alone on the last day when nothing was sent', () => {
    expect(kinds(dueNotices(facts({ grants: [YEARLY] }), at('2028-06-30T02:00:00.000Z')))).toEqual([
      'ending_1',
    ]);
  });

  it('sends ending_14 when ending_60 was claimed but never handed over', () => {
    const claimed: NoticeRecord = { ...sent('ending_60', YEARLY_END, 0), sentAt: null };
    expect(
      kinds(
        dueNotices(facts({ grants: [YEARLY], notices: [claimed] }), at('2028-06-20T00:00:00.000Z')),
      ),
    ).toEqual(['ending_14']);
  });

  it('sends nothing when the notice due, or a more urgent one, was sent for that end', () => {
    const now = at('2028-06-20T00:00:00.000Z');
    for (const kind of ['ending_14', 'ending_1'] as const) {
      expect(
        dueNotices(
          facts({ grants: [YEARLY], notices: [sent(kind, YEARLY_END, now - DAY_MS)] }),
          now,
        ),
      ).toEqual([]);
    }
  });

  it('starts again for a new end: a notice about an earlier end does not count, and the move is a renewal', () => {
    const now = at('2028-06-20T00:00:00.000Z');
    const old = sent('ending_14', YEARLY_END - 7 * DAY_MS, now - DAY_MS);
    expect(kinds(dueNotices(facts({ grants: [YEARLY], notices: [old] }), now))).toEqual([
      'ending_14',
      'renewed',
    ]);
  });

  it('sends no ending warning while the licence renews automatically', () => {
    expect(
      run(
        facts({ grants: [YEARLY], renewsAutomatically: true }),
        at('2028-04-01T00:00:00.000Z'),
        YEARLY_END - 1,
      ),
    ).toEqual([]);
  });

  it('gets nothing in a try-out', () => {
    const coming = licence('2029-01-01T00:00:00.000Z', '2030-01-01T00:00:00.000Z');
    expect(
      run(
        facts({ grants: [coming] }),
        at('2028-12-01T00:00:00.000Z'),
        at('2028-12-31T23:00:00.000Z'),
      ),
    ).toEqual([]);
  });
});

describe('dueNotices: monthly and trial warnings, and which licence decides (section 4.2, item 48)', () => {
  it('gives a 10-day staff licence one notice, 7 days before (ENT-07)', () => {
    // 1 to 10 March 2027, AEDT.
    const ten = licence('2027-02-28T13:00:00.000Z', '2027-03-10T13:00:00.000Z');
    expect(run(facts({ grants: [ten] }), ten.startsAt, ten.endsAt - 1)).toEqual([
      'ending_7 2027-03-04 09:00',
    ]);
  });

  it('warns a trial 3 days and 1 day before, at 09:00 on L - 2 and L', () => {
    // A 7-day trial, 1 to 7 March 2027 AEDT.
    const trial = licence('2027-02-28T13:00:00.000Z', '2027-03-07T13:00:00.000Z', 5, true);
    expect(run(facts({ grants: [trial] }), trial.startsAt, trial.endsAt - 1)).toEqual([
      'ending_3 2027-03-05 09:00',
      'ending_1 2027-03-07 09:00',
    ]);
  });

  it('draws the 60-day line in Sydney days, across the start of daylight saving', () => {
    // 1 September to 29 October 2027 is 59 days (monthly); to 30 October, 60 (yearly). Both
    // periods are an hour short of whole days of 24 hours, because the clocks go forward on 3 October.
    const from = '2027-08-31T14:00:00.000Z'; // 00:00 1 September AEST
    const short = licence(from, '2027-10-29T13:00:00.000Z');
    const sixty = licence(from, '2027-10-30T13:00:00.000Z');
    expect(run(facts({ grants: [short] }), short.startsAt, short.endsAt - 1)).toEqual([
      'ending_7 2027-10-23 09:00',
    ]);
    expect(run(facts({ grants: [sixty] }), sixty.startsAt, sixty.endsAt - 1)).toEqual([
      'ending_60 2027-09-01 09:00',
      'ending_14 2027-10-17 09:00',
      'ending_1 2027-10-30 09:00',
    ]);
  });

  it('follows the licence that ends at the end of cover: a renewal decides, not the licence before it', () => {
    // A 30-day trial, then a yearly licence from the day after (shared decision 1).
    const trial = licence('2027-02-28T13:00:00.000Z', '2027-03-30T13:00:00.000Z', 5, true);
    const year = licence('2027-03-30T13:00:00.000Z', '2028-03-30T13:00:00.000Z');
    expect(
      run(facts({ grants: [trial, year] }), trial.startsAt, at('2027-04-30T00:00:00.000Z')),
    ).toEqual([]);
  });

  it('lets the longest of the licences that end together decide', () => {
    // A 30-day trial and a yearly licence ending at the same instant: the yearly rule. The run
    // starts after L - 59, so ending_60 is caught up at once.
    const end = '2027-03-30T13:00:00.000Z';
    const trial = licence('2027-02-28T13:00:00.000Z', end, 5, true);
    const year = licence('2026-03-30T13:00:00.000Z', end);
    expect(run(facts({ grants: [trial, year] }), trial.startsAt, at(end) - 1)).toEqual([
      'ending_60 2027-03-01 00:00',
      'ending_14 2027-03-17 09:00',
      'ending_1 2027-03-30 09:00',
    ]);
  });
});

describe("endingBannerFromOf: the portal's ending banner starts on the first warning's day (section 15, item 48)", () => {
  it('starts at 00:00 Sydney on L - 59 for yearly cover, L - 6 for monthly and L - 2 for a trial', () => {
    expect(sydney(endingBannerFromOf('yearly', YEARLY_END))).toBe('2028-05-02 00:00');
    expect(sydney(endingBannerFromOf('monthly', YEARLY_END))).toBe('2028-06-24 00:00');
    expect(sydney(endingBannerFromOf('trial', YEARLY_END))).toBe('2028-06-28 00:00');
  });

  it('starts the day the first e-mail is due, nine hours before it, across daylight saving', () => {
    // The 60-day licence of the test above, which ends on 30 October 2027 (AEDT from 3 October).
    const sixty = licence('2027-08-31T14:00:00.000Z', '2027-10-30T13:00:00.000Z');
    expect(sydney(endingBannerFromOf('yearly', sixty.endsAt))).toBe('2027-09-01 00:00');
    const first = dueNotices(
      facts({ grants: [sixty] }),
      endingBannerFromOf('yearly', sixty.endsAt) + 9 * 3_600_000,
    );
    expect(kinds(first)).toEqual(['ending_60']);
  });

  it("takes the cover's kind from the licences that end at the end of cover, or none", () => {
    const ten = licence('2027-02-28T13:00:00.000Z', '2027-03-10T13:00:00.000Z');
    const trial = licence('2027-02-28T13:00:00.000Z', '2027-03-10T13:00:00.000Z', 5, true);
    expect(coverKindEndingAt([ten], ten.endsAt)).toBe('monthly');
    expect(coverKindEndingAt([trial], ten.endsAt)).toBe('trial');
    expect(coverKindEndingAt([YEARLY, ten], YEARLY_END)).toBe('yearly');
    expect(coverKindEndingAt([ten], YEARLY_END)).toBeNull();
  });
});

describe('the names of sent notices on the Licence page (decision 24)', () => {
  it("says whose each ending warning is: 3 days a trial's, 7, 14 and 60 a licence's, the last day both", () => {
    expect(endingNoticeCoverOf('ending_3')).toBe('trial');
    expect(endingNoticeCoverOf('ending_7')).toBe('licence');
    expect(endingNoticeCoverOf('ending_14')).toBe('licence');
    expect(endingNoticeCoverOf('ending_60')).toBe('licence');
    expect(endingNoticeCoverOf('ending_1')).toBe('shared');
  });

  it('finds the cover that ended last by an instant, skipping void licences and later ends', () => {
    const trial = licence('2027-02-28T13:00:00.000Z', '2027-03-07T13:00:00.000Z', 5, true);
    const paid = licence('2027-03-20T00:00:00.000Z', '2028-03-20T00:00:00.000Z');
    const voided = licence('2027-03-10T00:00:00.000Z', '2027-03-10T00:00:00.000Z');
    expect(coverEndedBy([trial, paid, voided], at('2027-03-25T00:00:00.000Z'))).toEqual({
      end: trial.endsAt,
      kind: 'trial',
    });
    expect(coverEndedBy([trial, paid], paid.endsAt)).toEqual({ end: paid.endsAt, kind: 'yearly' });
    expect(coverEndedBy([trial, paid], trial.endsAt - 1)).toBeNull();
    expect(coverEndedBy([voided], at('2028-01-01T00:00:00.000Z'))).toBeNull();
  });
});

describe('dueNotices: ended, the hold reminders and held (sections 4.2 and 6.9)', () => {
  const H = at('2028-07-31T19:00:00.000Z'); // 05:00 1 August 2028 AEST

  it("follows the design's example: ended on 1 July, held from 1 August", () => {
    expect(run(facts({ grants: [YEARLY] }), YEARLY_END, H + 2 * DAY_MS)).toEqual([
      'ended 2028-07-01 09:00',
      'hold_7 2028-07-25 09:00',
      'hold_1 2028-07-31 09:00',
      'held 2028-08-01 09:00',
    ]);
  });

  it('is about lockedSince, and sends no hold notice before ended was handed over', () => {
    const claimed: NoticeRecord = { ...sent('ended', YEARLY_END, 0), sentAt: null };
    expect(dueNotices(facts({ grants: [YEARLY], notices: [claimed] }), H + DAY_MS)).toEqual([
      { kind: 'ended', about: YEARLY_END, displayId: null, screens: [] },
    ]);
  });

  it('sends ended at once when staff end a licence after 09:00', () => {
    // Ended with --now at 14:00 Monday 10 January 2028 AEDT.
    const cut = licence('2027-06-30T14:00:00.000Z', '2028-01-10T03:00:00.000Z');
    expect(run(facts({ grants: [cut] }), cut.endsAt, at('2028-02-11T00:00:00.000Z'))).toEqual([
      'ended 2028-01-10 14:00',
      'hold_7 2028-02-03 09:00',
      'hold_1 2028-02-09 09:00',
      'held 2028-02-10 09:00',
    ]);
  });

  it('waits until 09:00 for a lock that came before 09:00 the same day', () => {
    // Ended with --now at 03:00 Monday 10 January 2028 AEDT.
    const cut = licence('2027-06-30T14:00:00.000Z', '2028-01-09T16:00:00.000Z');
    expect(run(facts({ grants: [cut] }), cut.endsAt, at('2028-01-11T00:00:00.000Z'))).toEqual([
      'ended 2028-01-10 09:00',
    ]);
  });

  it('catches up with the most urgent hold notice only', () => {
    const ended = sent('ended', YEARLY_END, at('2028-06-30T23:00:00.000Z'));
    const notices = [ended];
    expect(
      kinds(dueNotices(facts({ grants: [YEARLY], notices }), H - DAY_MS + 12 * 3600_000)),
    ).toEqual(['hold_1']);
    expect(kinds(dueNotices(facts({ grants: [YEARLY], notices }), H + 3 * DAY_MS))).toEqual([
      'held',
    ]);
    expect(
      dueNotices(
        facts({ grants: [YEARLY], notices: [ended, sent('held', YEARLY_END, H + 9 * 3600_000)] }),
        H + 3 * DAY_MS,
      ),
    ).toEqual([]);
  });

  it('holds back held while holds are off, sends the reminders, and sends held once they are on', () => {
    const off = facts({ grants: [YEARLY], holdsOff: true });
    expect(run(off, YEARLY_END, H + 3 * DAY_MS)).toEqual([
      'ended 2028-07-01 09:00',
      'hold_7 2028-07-25 09:00',
      'hold_1 2028-07-31 09:00',
    ]);
    const notices = [
      sent('ended', YEARLY_END, at('2028-06-30T23:00:00.000Z')),
      sent('hold_7', YEARLY_END, at('2028-07-24T23:00:00.000Z')),
      sent('hold_1', YEARLY_END, at('2028-07-30T23:00:00.000Z')),
    ];
    expect(kinds(dueNotices(facts({ grants: [YEARLY], notices }), H + 3 * DAY_MS))).toEqual([
      'held',
    ]);
  });
});

describe('renewalKindOf: what a renewed notice announces (decision 23, 2b)', () => {
  const trial = licence('2027-02-28T13:00:00.000Z', '2027-03-07T13:00:00.000Z', 5, true);
  const paid = licence('2027-03-07T13:00:00.000Z', '2028-03-07T13:00:00.000Z');
  const next = licence('2028-03-07T13:00:00.000Z', '2029-03-07T13:00:00.000Z');

  it('a trial moved later is "trial"', () => {
    const moved = { ...trial, endsAt: at('2027-03-14T13:00:00.000Z') };
    expect(renewalKindOf([moved], at('2027-03-06T00:00:00.000Z'))).toBe('trial');
  });

  it('a licence after a trial, written before the trial ends or after it lapsed', () => {
    expect(renewalKindOf([trial, paid], at('2027-03-06T00:00:00.000Z'))).toBe('after_trial');
    const late = licence('2027-03-20T00:00:00.000Z', '2028-03-20T00:00:00.000Z');
    expect(renewalKindOf([trial, late], at('2027-03-20T01:00:00.000Z'))).toBe('after_trial');
  });

  it('a licence after a licence, before or after the old end', () => {
    expect(renewalKindOf([trial, paid, next], at('2028-02-20T00:00:00.000Z'))).toBe('licence');
    expect(renewalKindOf([trial, paid, next], at('2028-03-10T00:00:00.000Z'))).toBe('licence');
  });
});

describe('dueNotices: renewed (section 4.2, item 7)', () => {
  const NEXT = licence('2028-06-30T14:00:00.000Z', '2029-06-30T14:00:00.000Z', 8);

  it('is due at once when the end moves past the last end e-mailed about, about the new end', () => {
    const notices = [sent('ending_14', YEARLY_END, at('2028-06-16T23:00:00.000Z'))];
    // 07:00 Tuesday 20 June 2028 AEST: renewed is not held until 09:00.
    expect(
      dueNotices(facts({ grants: [YEARLY, NEXT], notices }), at('2028-06-19T21:00:00.000Z')),
    ).toEqual([{ kind: 'renewed', about: NEXT.endsAt, displayId: null, screens: [] }]);
  });

  it('is sent once, and not at all for a renewal made before any notice', () => {
    const notices = [sent('ending_14', YEARLY_END, at('2028-06-16T23:00:00.000Z'))];
    const from = at('2028-06-19T21:00:00.000Z');
    expect(run(facts({ grants: [YEARLY, NEXT], notices }), from, from + 10 * DAY_MS)).toEqual([
      'renewed 2028-06-20 07:00',
    ]);
    expect(
      run(facts({ grants: [YEARLY, NEXT] }), at('2028-04-01T00:00:00.000Z'), YEARLY_END),
    ).toEqual([]);
  });

  it('is not due when staff shorten the licence: the new, earlier end gets its own warnings', () => {
    const shortened = { ...YEARLY, endsAt: at('2028-06-20T14:00:00.000Z') }; // last day 20 June
    const notices = [sent('ending_60', YEARLY_END, at('2028-05-01T23:00:00.000Z'))];
    expect(
      kinds(dueNotices(facts({ grants: [shortened], notices }), at('2028-06-10T02:00:00.000Z'))),
    ).toEqual(['ending_14']);
  });

  it('gives a trial whose ending_3 was sent renewed for the licence that follows, and no ended', () => {
    const trial = licence('2027-02-28T13:00:00.000Z', '2027-03-07T13:00:00.000Z', 5, true);
    const paid = licence('2027-03-07T13:00:00.000Z', '2028-03-07T13:00:00.000Z');
    const notices = [sent('ending_3', trial.endsAt, at('2027-03-04T22:00:00.000Z'))];
    // The licence is written at 11:00 on 6 March; the job runs on until 20 March.
    const from = at('2027-03-06T00:00:00.000Z');
    expect(run(facts({ grants: [trial, paid], notices }), from, from + 14 * DAY_MS)).toEqual([
      'renewed 2027-03-06 11:00',
    ]);
  });

  it('gives a trial whose last day staff move later renewed, about the new end (decision 23, 2b)', () => {
    const trial = licence('2027-02-28T13:00:00.000Z', '2027-03-07T13:00:00.000Z', 5, true);
    const moved = { ...trial, endsAt: at('2027-03-14T13:00:00.000Z') }; // last day 14 March
    const notices = [sent('ending_3', trial.endsAt, at('2027-03-04T22:00:00.000Z'))];
    // Moved at 11:00 on 6 March (provision.ts gives only a running trial a new end).
    expect(dueNotices(facts({ grants: [moved], notices }), at('2027-03-06T00:00:00.000Z'))).toEqual(
      [{ kind: 'renewed', about: moved.endsAt, displayId: null, screens: [] }],
    );
  });

  it('starts again after a gap in cover and a second lapse: renewed, then a new ended and a new H', () => {
    // A monthly licence for March 2027; a gap; another for 11 to 30 April 2027.
    const march = licence('2027-02-28T13:00:00.000Z', '2027-03-31T13:00:00.000Z');
    const april = licence('2027-04-10T14:00:00.000Z', '2027-04-30T14:00:00.000Z');
    expect(
      run(facts({ grants: [march, april] }), march.startsAt, at('2027-06-05T00:00:00.000Z')),
    ).toEqual([
      'ending_7 2027-03-25 09:00',
      'ended 2027-04-01 09:00',
      'renewed 2027-04-11 00:00',
      'ending_7 2027-04-24 09:00',
      'ended 2027-05-01 09:00',
      'hold_7 2027-05-25 09:00',
      'hold_1 2027-05-31 09:00',
      'held 2027-06-01 09:00',
    ]);
  });
});

// Item 27 of docs/licence-stripe-design.md section 13, and its section 7.2.
describe('dueNotices: renewed, for a licence that a payment wrote', () => {
  // 1 to 28 February 2027, AEDT, as a licence paid by the month and as a trial.
  const FEBRUARY = licence('2027-01-31T13:00:00.000Z', '2027-02-28T13:00:00.000Z', 5);
  const TRIAL = { ...FEBRUARY, trial: true };
  const END = FEBRUARY.endsAt;
  const MARCH = licence('2027-02-28T13:00:00.000Z', '2027-03-31T13:00:00.000Z', 5);
  const APRIL = licence('2027-03-31T13:00:00.000Z', '2027-04-30T14:00:00.000Z', 5);
  /** A staff licence for a year, from where MARCH ends. */
  const YEAR = licence('2027-03-31T13:00:00.000Z', '2028-03-31T13:00:00.000Z', 20);
  const warned = [sent('ending_7', END, at('2027-02-21T22:00:00.000Z'))]; // 09:00 22 February
  const trialWarned = [sent('ending_3', END, at('2027-02-25T22:00:00.000Z'))]; // 09:00 26 February
  /** The licences `staff` wrote and those a payment wrote, after `notices` went. */
  const after = (
    notices: readonly NoticeRecord[],
    staff: readonly LicenceGrant[],
    paid: readonly LicenceGrant[],
  ) => facts({ notices, grants: [...staff, ...paid], paid });

  it('[B26.10] gives none to one that carries a licence or a trial on, paid on the last evening too', () => {
    // Paid at 10:00 on 27 February: it starts where the other ends.
    const from = at('2027-02-26T23:00:00.000Z');
    expect(run(after(warned, [], [FEBRUARY, MARCH]), from, MARCH.endsAt - 1)).toEqual([
      'ending_7 2027-03-25 09:00',
    ]);
    expect(run(after(trialWarned, [TRIAL], [MARCH]), from, MARCH.endsAt - 1)).toEqual([
      'ending_7 2027-03-25 09:00',
    ]);
    // A first payment at 20:00 on the last day of a staff licence: it starts then, beside it.
    const evening = { ...MARCH, startsAt: at('2027-02-28T09:00:00.000Z') };
    expect(run(after(warned, [FEBRUARY], [evening]), evening.startsAt, evening.endsAt - 1)).toEqual(
      ['ending_7 2027-03-25 09:00'],
    );
  });

  it('gives one that starts after a time without a licence one, at the moment it starts', () => {
    // From the last evening of the licence or the trial to 09:00 on 20 March.
    const from = (paid: LicenceGrant, staff = [FEBRUARY], notices = warned) =>
      run(
        after(notices, staff, [paid]),
        at('2027-02-28T10:00:00.000Z'),
        at('2027-03-19T22:00:00Z'),
      );
    // Paid at 07:00 on the day after the last day, before `ended` is due.
    const sevenOnFirst = licence('2027-02-28T20:00:00.000Z', '2027-04-01T13:00:00.000Z');
    expect(from(sevenOnFirst)).toEqual(['renewed 2027-03-01 07:00']);
    // Paid at 14:00 the same day, after it.
    const twoOnFirst = { ...sevenOnFirst, startsAt: at('2027-03-01T03:00:00.000Z') };
    const told = ['ended 2027-03-01 09:00', 'renewed 2027-03-01 14:00'];
    expect(from(twoOnFirst)).toEqual(told);
    expect(from(twoOnFirst, [TRIAL], trialWarned)).toEqual(['ending_1 2027-02-28 21:00', ...told]);
    // Weeks after, or paid before the end for an offer whose first day is 18 March.
    const eighteenth = licence('2027-03-17T13:00:00.000Z', '2027-04-17T14:00:00.000Z');
    expect(from(eighteenth)).toEqual(['ended 2027-03-01 09:00', 'renewed 2027-03-18 00:00']);
  });

  it('gives one after a licence that staff ended early one, though it starts before the end told', () => {
    // Warned about 28 February, ended by staff at 14:00 on 23 February, and paid at 10:00 on 26
    // February: the customer had no licence for three days.
    const cut = { ...FEBRUARY, endsAt: at('2027-02-23T03:00:00.000Z') };
    const back = licence('2027-02-25T23:00:00.000Z', '2027-03-26T13:00:00.000Z', 5);
    const told = [...warned, sent('ended', cut.endsAt, cut.endsAt)];
    expect(
      run(after(told, [cut], [back]), at('2027-02-23T22:00:00.000Z'), back.startsAt + DAY_MS),
    ).toEqual(['renewed 2027-02-26 10:00']);
    // The next payment carries that one on.
    const next = licence('2027-03-26T13:00:00.000Z', '2027-04-26T14:00:00.000Z', 5);
    const renewed = sent('renewed', back.endsAt, back.startsAt);
    expect(
      dueNotices(after([...told, renewed], [cut], [back, next]), at('2027-03-10T23:00:00.000Z')),
    ).toEqual([]);
  });

  it('gives one however short the time without a licence was, and after months paid before', () => {
    // March, paid by the month, is ended by staff at 14:00 on 23 March, and paid for a second later.
    const cut = { ...MARCH, endsAt: at('2027-03-23T03:00:00.000Z') };
    const back = licence('2027-03-23T03:00:01.000Z', '2027-04-23T14:00:00.000Z', 5);
    const told = [
      sent('ending_7', MARCH.endsAt, at('2027-03-22T22:00:00.000Z')),
      sent('ended', cut.endsAt, cut.endsAt),
    ];
    expect(dueNotices(after(told, [], [FEBRUARY, cut, back]), back.startsAt)).toEqual([
      { kind: 'renewed', about: back.endsAt, displayId: null, screens: [] },
    ]);
  });

  it('gives none to two in a row, in any order, and one alone when the first starts after a gap', () => {
    const from = at('2027-02-26T23:00:00.000Z');
    for (const paid of [
      [MARCH, APRIL],
      [APRIL, MARCH],
    ]) {
      expect(run(after(warned, [FEBRUARY], paid), from, APRIL.startsAt)).toEqual([]);
    }
    const late = { ...MARCH, startsAt: at('2027-03-03T03:00:00.000Z') }; // 14:00 3 March
    const back = sent('renewed', late.endsAt, late.startsAt);
    // Paid again at 10:00 on 27 March.
    expect(
      dueNotices(after([...warned, back], [FEBRUARY], [late, APRIL]), at('2027-03-26T23:00:00Z')),
    ).toEqual([]);
  });

  it('gives a staff licence one, after a paid one and before a paid one that follows it', () => {
    const now = at('2027-03-09T23:00:00.000Z'); // 10:00 10 March
    const renewed = (end: number) => [
      { kind: 'renewed', about: end, displayId: null, screens: [] },
    ];
    expect(dueNotices(after(warned, [YEAR], [FEBRUARY, MARCH]), now)).toEqual(renewed(YEAR.endsAt));
    expect(dueNotices(after(trialWarned, [TRIAL, YEAR], [MARCH]), now)).toEqual(
      renewed(YEAR.endsAt),
    );
    // Staff write March on 27 February, and April is paid before the job runs: the paid licence
    // starts later than the last end the contacts were told, so staff's is still announced.
    expect(dueNotices(after(warned, [FEBRUARY, MARCH], [APRIL]), now)).toEqual(
      renewed(APRIL.endsAt),
    );
  });

  it('gives none to a staff licence that ends when a paid one does', () => {
    expect(
      dueNotices(after(warned, [FEBRUARY, { ...MARCH, screens: 2 }], [MARCH]), END - DAY_MS),
    ).toEqual([]);
  });

  it('keeps a last end told that is later than the end of a paid one', () => {
    // More screens paid for March, beside a staff year whose end was e-mailed about.
    const told = [...warned, sent('renewed', YEAR.endsAt, at('2027-02-23T00:00:00.000Z'))];
    const year = { ...YEAR, startsAt: END };
    expect(lastEndToldOf(after(told, [FEBRUARY, year], [MARCH]))).toBe(YEAR.endsAt);
    expect(dueNotices(after(told, [FEBRUARY, year], [MARCH]), END + DAY_MS)).toEqual([]);
  });

  it('counts a void paid licence for nothing', () => {
    // Voided by staff before it started, so it ends at its start; staff's own runs from there.
    const voided = { ...MARCH, endsAt: MARCH.startsAt };
    const later = { ...APRIL, endsAt: APRIL.startsAt };
    const year = { ...YEAR, startsAt: END };
    expect(lastEndToldOf(after(warned, [FEBRUARY, year], [voided, later]))).toBe(END);
    expect(dueNotices(after(warned, [FEBRUARY, year], [voided, later]), END - DAY_MS)).toEqual([
      { kind: 'renewed', about: year.endsAt, displayId: null, screens: [] },
    ]);
  });

  it('counts a payment for nothing before any e-mail of an end went', () => {
    const paid = [FEBRUARY, MARCH];
    const now = at('2027-03-09T23:00:00.000Z');
    expect(lastEndToldOf(after([], [YEAR], paid))).toBeNull();
    expect(dueNotices(after([], [YEAR], paid), now)).toEqual([]);
    // Claimed but never handed over, or no e-mail about an end: nobody was told of one.
    const claimed = { ...sent('ending_7', END, 0), sentAt: null };
    const parked = sent('parked', END - DAY_MS, END - DAY_MS, 's');
    expect(lastEndToldOf(after([claimed, parked], [], paid))).toBeNull();
  });
});

describe('dueNotices: drop, 14 days before the limit falls (section 4.2)', () => {
  // 20 screens all year, and 5 more until Thursday 2 March 2028: the limit falls at 00:00 Friday
  // 3 March 2028 AEDT.
  const base = licence('2027-06-30T14:00:00.000Z', '2028-06-30T14:00:00.000Z', 20);
  const topUp = licence('2027-06-30T14:00:00.000Z', '2028-03-02T13:00:00.000Z', 5);

  it('is due at 09:00 on 18 February, about the drop, when the drop parks screens', () => {
    expect(
      run(
        facts({ grants: [base, topUp], inUse: 25 }),
        at('2028-02-01T00:00:00.000Z'),
        at('2028-03-05T00:00:00.000Z'),
      ),
    ).toEqual(['drop 2028-02-18 09:00']);
    expect(
      dueNotices(facts({ grants: [base, topUp], inUse: 25 }), at('2028-02-17T22:00:00.000Z')),
    ).toEqual([{ kind: 'drop', about: topUp.endsAt, displayId: null, screens: [] }]);
  });

  it('is not e-mailed when the drop parks nothing', () => {
    expect(
      run(
        facts({ grants: [base, topUp], inUse: 20 }),
        at('2028-02-01T00:00:00.000Z'),
        at('2028-03-05T00:00:00.000Z'),
      ),
    ).toEqual([]);
  });
});

describe("parkedRowsOf: opening and closing a screen's parked row (section 6.10)", () => {
  const S1 = '00000000-0000-4000-8000-000000000001';
  const S2 = '00000000-0000-4000-8000-000000000002';
  const openRow = (displayId: string, aboutAt: number, sentAt: number | null): NoticeRecord => ({
    kind: 'parked',
    about: aboutAt,
    displayId,
    sentAt,
    closedAt: null,
  });
  const afternoon = at('2027-03-01T03:07:00.000Z'); // 14:07 1 March 2027 AEDT
  const active = [licence('2026-06-30T14:00:00.000Z', '2027-06-30T14:00:00.000Z')];
  const rowsOf = (parked: string[], notices: NoticeRecord[], now: number, grants = active) =>
    parkedRowsOf({ grants, notices, parked: new Set(parked) }, now);

  it('opens a row for a screen parked during the day at once, and waits for 09:00 at night', () => {
    expect(rowsOf([S1], [], afternoon)).toEqual({ open: [S1], close: [] });
    const night = at('2027-02-28T16:07:00.000Z'); // 03:07 1 March 2027 AEDT
    expect(rowsOf([S1], [], night)).toEqual({ open: [], close: [] });
    expect(rowsOf([S1], [], at('2027-02-28T22:00:00.000Z'))).toEqual({
      open: [S1],
      close: [],
    });
  });

  it('keeps the open row of a screen still parked, even one parked again before the job closed it', () => {
    const row = openRow(S1, afternoon - 40 * DAY_MS, afternoon - 40 * DAY_MS);
    expect(rowsOf([S1], [row], afternoon)).toEqual({ open: [], close: [] });
  });

  it('closes the row of a screen no longer parked, or deleted', () => {
    const rows = [
      openRow(S1, afternoon - DAY_MS, afternoon - DAY_MS),
      openRow(S2, afternoon, null),
    ];
    expect(rowsOf([S2], rows, afternoon)).toEqual({ open: [], close: [S1] });
    expect(rowsOf([], rows, afternoon)).toEqual({ open: [], close: [S1, S2] });
  });

  it('closes no row while the organisation is locked, when nothing is parked', () => {
    const row = openRow(S1, afternoon - DAY_MS, afternoon - DAY_MS);
    const ended = licence('2026-06-30T14:00:00.000Z', '2027-02-28T13:00:00.000Z');
    expect(rowsOf([], [row], afternoon, [ended])).toEqual({ open: [], close: [] });
    // Active again: a screen no longer parked has its row closed then.
    const renewal = licence('2027-02-28T13:00:00.000Z', '2028-02-29T13:00:00.000Z');
    expect(rowsOf([], [row], afternoon, [ended, renewal])).toEqual({ open: [], close: [S1] });
  });

  it('opens a new row for a screen parked again after its row was closed', () => {
    const closed = {
      ...openRow(S1, afternoon - 9 * DAY_MS, afternoon - 9 * DAY_MS),
      closedAt: afternoon - DAY_MS,
    };
    expect(rowsOf([S1], [closed], afternoon)).toEqual({ open: [S1], close: [] });
  });
});

describe('dueNotices: parked, parked_hold_7 and parked_held (section 6.10)', () => {
  const S1 = '00000000-0000-4000-8000-000000000001';
  const S2 = '00000000-0000-4000-8000-000000000002';
  // Active all year with 20 screen licences.
  const base = licence('2026-06-30T14:00:00.000Z', '2027-06-30T14:00:00.000Z', 20);
  const parkedFacts = (parked: string[], over: Partial<NoticeFacts> = {}) =>
    facts({ grants: [base], inUse: 20 + parked.length, parked: new Set(parked), ...over });

  it('e-mails a screen parked at 10:00 at once, reminds 7 days before H, and tells of the hold on H', () => {
    // 10:00 Monday 1 March 2027 AEDT; H is 05:00 Thursday 1 April 2027.
    expect(
      run(parkedFacts([S1]), at('2027-02-28T23:00:00.000Z'), at('2027-04-05T00:00:00.000Z')),
    ).toEqual([
      'parked 2027-03-01 10:00',
      'parked_hold_7 2027-03-25 09:00',
      'parked_held 2027-04-01 09:00',
    ]);
  });

  it('sends parked_held once: its row is about 00:00 of a day whose hold starts at 05:00', () => {
    // Sent 09:00 Monday 1 March 2027 AEDT: H is 05:00 Thursday 1 April.
    const start = parkedFacts([S1], {
      notices: [sent('parked', 0, at('2027-02-28T22:00:00.000Z'), S1)],
    });
    const heldSends = run(start, at('2027-03-25T00:00:00.000Z'), at('2027-04-05T00:00:00.000Z'));
    expect(heldSends.filter((send) => send.startsWith('parked_held'))).toEqual([
      'parked_held 2027-04-01 09:00',
    ]);
  });

  it("names each screen's row and lists the screens of the per-day notices, about 00:00 that day", () => {
    const now = at('2027-02-28T23:00:00.000Z');
    expect(dueNotices(parkedFacts([S1, S2]), now)).toEqual([
      { kind: 'parked', about: now, displayId: S1, screens: [] },
      { kind: 'parked', about: now, displayId: S2, screens: [] },
    ]);
    const rows: NoticeRecord[] = [S1, S2].map((id) => ({
      kind: 'parked',
      about: now,
      displayId: id,
      sentAt: now,
      closedAt: null,
    }));
    const day = at('2027-03-24T13:00:00.000Z'); // 00:00 25 March 2027 AEDT
    expect(dueNotices(parkedFacts([S1, S2], { notices: rows }), day + 9 * 3600_000)).toEqual([
      { kind: 'parked_hold_7', about: day, displayId: null, screens: [S1, S2] },
    ]);
  });

  it('tries an unsent row again, about the instant it was opened, and never holds or reminds without a send', () => {
    const opened = at('2027-02-28T23:00:00.000Z');
    const row: NoticeRecord = {
      kind: 'parked',
      about: opened,
      displayId: S1,
      sentAt: null,
      closedAt: null,
    };
    expect(dueNotices(parkedFacts([S1], { notices: [row] }), opened + 40 * DAY_MS)).toEqual([
      { kind: 'parked', about: opened, displayId: S1, screens: [] },
    ]);
  });

  it('gives each screen its own days, and lists only screens still parked', () => {
    const r1: NoticeRecord = {
      kind: 'parked',
      about: 0,
      displayId: S1,
      sentAt: at('2027-02-28T23:00:00.000Z'),
      closedAt: null,
    };
    const r2: NoticeRecord = {
      kind: 'parked',
      about: 0,
      displayId: S2,
      sentAt: at('2027-03-02T23:00:00.000Z'),
      closedAt: null,
    };
    expect(
      run(
        parkedFacts([S1, S2], { notices: [r1, r2] }),
        at('2027-03-20T00:00:00.000Z'),
        at('2027-04-05T00:00:00.000Z'),
      ),
    ).toEqual([
      'parked_hold_7 2027-03-25 09:00',
      'parked_hold_7 2027-03-27 09:00',
      'parked_held 2027-04-01 09:00',
      'parked_held 2027-04-03 09:00',
    ]);
    expect(
      run(
        parkedFacts([S2], { notices: [r1, r2] }),
        at('2027-03-20T00:00:00.000Z'),
        at('2027-04-05T00:00:00.000Z'),
      ),
    ).toEqual(['parked_hold_7 2027-03-27 09:00', 'parked_held 2027-04-03 09:00']);
  });

  it('holds back parked_held while holds are off, and sends it once they are on', () => {
    const r1: NoticeRecord = {
      kind: 'parked',
      about: 0,
      displayId: S1,
      sentAt: at('2027-02-28T23:00:00.000Z'),
      closedAt: null,
    };
    const reminded = sent(
      'parked_hold_7',
      at('2027-03-24T13:00:00.000Z'),
      at('2027-03-24T22:00:00.000Z'),
    );
    const notices = [r1, reminded];
    expect(
      run(
        parkedFacts([S1], { notices, holdsOff: true }),
        at('2027-03-31T00:00:00.000Z'),
        at('2027-04-05T00:00:00.000Z'),
      ),
    ).toEqual([]);
    const later = at('2027-04-04T04:00:00.000Z'); // 14:00 4 April 2027 AEST
    expect(dueNotices(parkedFacts([S1], { notices }), later)).toEqual([
      {
        kind: 'parked_held',
        about: at('2027-04-03T13:00:00.000Z'),
        displayId: null,
        screens: [S1],
      },
    ]);
  });
});

describe("a parked screen's 30 days leave out the days without a licence (section 6.10)", () => {
  const S1 = '00000000-0000-4000-8000-000000000001';
  // Day 0 is Monday 1 March 2027: S1's `parked` e-mail is handed over at 10:00.
  const day0 = at('2027-02-28T23:00:00.000Z');
  const lockedFrom12 = licence('2026-06-30T14:00:00.000Z', '2027-03-12T13:00:00.000Z', 20);
  const againFrom33 = licence('2027-04-02T13:00:00.000Z', '2027-09-30T14:00:00.000Z', 20);
  const row = sent('parked', day0, day0, S1);
  const dayOf = (grants: LicenceGrant[], now: number, sentAt = day0) => {
    const notices = [{ ...row, sentAt }];
    const day = holdDayOf({ grants, notices, displayId: S1, holdsOff: false }, now);
    return day && `${day.rule} ${sydney(day.from)}`;
  };

  it('[B26.8] parked on day 0, locked from day 12, licensed again from day 33: held on day 52, reminded on day 45', () => {
    const grants = [lockedFrom12, againFrom33];
    expect(
      run(
        facts({ grants, inUse: 21, parked: new Set([S1]) }),
        day0,
        at('2027-04-30T00:00:00.000Z'),
      ).filter((send) => send.startsWith('parked')),
    ).toEqual([
      'parked 2027-03-01 10:00',
      'parked_hold_7 2027-04-15 09:00',
      'parked_held 2027-04-22 09:00',
    ]);
    expect(dayOf([lockedFrom12], day0)).toBe('parked 2027-04-01 05:00');
    expect(dayOf(grants, againFrom33.startsAt)).toBe('parked 2027-04-22 05:00');
    const hold = at('2027-04-21T19:00:00.000Z'); // 05:00 22 April 2027 AEST
    const holdFacts = { grants, notices: [row], displayId: S1, holdsOff: false };
    expect(holdOf(holdFacts, hold - 1)).toBe('not_held');
    expect(holdOf(holdFacts, hold)).toBe('held_while_parked');
  });

  it('tells of the hold of each of two screens across the lock, three days apart', () => {
    const S2 = '00000000-0000-4000-8000-000000000002';
    const day3 = at('2027-03-03T23:00:00.000Z');
    expect(
      run(
        facts({
          grants: [lockedFrom12, againFrom33],
          inUse: 22,
          parked: new Set([S1, S2]),
          notices: [row, sent('parked', day3, day3, S2)],
        }),
        day3,
        at('2027-04-30T00:00:00.000Z'),
      ).filter((send) => send.startsWith('parked')),
    ).toEqual([
      'parked_hold_7 2027-04-15 09:00',
      'parked_hold_7 2027-04-18 09:00',
      'parked_held 2027-04-22 09:00',
      'parked_held 2027-04-25 09:00',
    ]);
  });

  it('reminds a second time when the days without a licence began after the first reminder', () => {
    // Locked from day 26, one day after the first reminder; licensed again from day 40.
    const grants = [
      licence('2026-06-30T14:00:00.000Z', '2027-03-26T13:00:00.000Z', 20),
      licence('2027-04-09T14:00:00.000Z', '2027-09-30T14:00:00.000Z', 20),
    ];
    expect(
      run(
        facts({ grants, inUse: 21, parked: new Set([S1]) }),
        day0,
        at('2027-04-30T00:00:00.000Z'),
      ).filter((send) => send.startsWith('parked')),
    ).toEqual([
      'parked 2027-03-01 10:00',
      'parked_hold_7 2027-03-25 09:00',
      'parked_hold_7 2027-04-10 09:00',
      'parked_held 2027-04-15 09:00',
    ]);
  });

  it('holds a screen held before the lock again at once, with no second parked_held', () => {
    // Held from day 31 (1 April); locked from day 35, licensed again from day 40.
    const grants = [
      licence('2026-06-30T14:00:00.000Z', '2027-04-04T14:00:00.000Z', 20),
      licence('2027-04-09T14:00:00.000Z', '2027-09-30T14:00:00.000Z', 20),
    ];
    const again = at('2027-04-09T14:00:00.000Z');
    expect(dayOf(grants, again)).toBe('parked 2027-04-01 05:00');
    expect(
      run(
        facts({ grants, inUse: 21, parked: new Set([S1]) }),
        day0,
        at('2027-05-15T00:00:00.000Z'),
      ).filter((send) => send.startsWith('parked_held')),
    ).toEqual(['parked_held 2027-04-01 09:00']);
  });

  it('counts each period without a licence that began before the hold day as the earlier ones moved it', () => {
    // Without 10 to 20 March (10 days: H is 11 April) and 5 to 8 April (3 days: H is 14 April).
    const grants = [
      licence('2027-04-07T14:00:00.000Z', '2027-09-30T14:00:00.000Z'),
      licence('2027-03-19T13:00:00.000Z', '2027-04-04T14:00:00.000Z'),
      licence('2026-06-30T14:00:00.000Z', '2027-03-09T13:00:00.000Z'),
    ];
    expect(dayOf(grants, at('2027-04-04T00:00:00.000Z'))).toBe('parked 2027-04-11 05:00');
    expect(dayOf(grants, at('2027-04-08T00:00:00.000Z'))).toBe('parked 2027-04-14 05:00');
  });

  it('moves the hold day for a lock at 00:00 of it, before the hold, and not for one at 05:00', () => {
    const next = licence('2027-04-09T14:00:00.000Z', '2027-09-30T14:00:00.000Z'); // from 10 April
    const until = (end: string) => [licence('2026-06-30T14:00:00.000Z', end), next];
    const now = next.startsAt;
    expect(dayOf(until('2027-03-31T13:00:00.000Z'), now)).toBe('parked 2027-04-10 05:00');
    expect(dayOf(until('2027-03-31T18:00:00.000Z'), now)).toBe('parked 2027-04-01 05:00');
  });

  it('leaves out only the days after the hand-over, and none for overlap, a void licence or the same day', () => {
    const now = at('2027-03-20T00:00:00.000Z');
    const old = licence('2026-06-30T14:00:00.000Z', '2027-02-10T13:00:00.000Z');
    const since = licence('2027-02-20T13:00:00.000Z', '2027-09-30T14:00:00.000Z');
    // A gap that ended before the hand-over.
    expect(dayOf([old, since], now)).toBe('parked 2027-04-01 05:00');
    // Handed over within a gap, 8 days before it ended: a clock that ran behind.
    const within = at('2027-02-12T23:00:00.000Z'); // 13 February
    expect(dayOf([old, since], now, within)).toBe('parked 2027-03-24 05:00');
    // The time before the first licence is no such period.
    expect(dayOf([since], now, within)).toBe('parked 2027-03-16 05:00');
    // A long licence covers the time between two short ones; a void licence in a gap changes nothing.
    const short = licence('2027-03-01T13:00:00.000Z', '2027-03-04T13:00:00.000Z');
    const topUp = licence('2027-03-09T13:00:00.000Z', '2027-03-31T13:00:00.000Z');
    expect(dayOf([since, short, topUp], now)).toBe('parked 2027-04-01 05:00');
    const empty = licence('2027-03-13T13:00:00.000Z', '2027-03-13T13:00:00.000Z');
    expect(dayOf([lockedFrom12, empty, againFrom33], againFrom33.startsAt)).toBe(
      'parked 2027-04-22 05:00',
    );
    // Sydney dates, not lengths of time: a licence written at 15:00 on day 33 counts as day 33.
    const at15 = { ...againFrom33, startsAt: at('2027-04-03T04:00:00.000Z') };
    expect(dayOf([lockedFrom12, at15], at15.startsAt)).toBe('parked 2027-04-22 05:00');
    // Ended at 14:00 by staff and licensed again at 15:00 the same day.
    const ended = licence('2026-06-30T14:00:00.000Z', '2027-03-10T03:00:00.000Z');
    const resumed = licence('2027-03-10T04:00:00.000Z', '2027-09-30T14:00:00.000Z');
    expect(dayOf([ended, resumed], now)).toBe('parked 2027-04-01 05:00');
  });

  it('tries a row not handed over before the lock again once a licence counts, from 09:00', () => {
    const unsent: NoticeRecord = { ...row, sentAt: null };
    const again = facts({
      grants: [lockedFrom12, againFrom33],
      inUse: 21,
      parked: new Set([S1]),
      notices: [unsent],
    });
    const nine = at('2027-04-02T22:00:00.000Z'); // 09:00 3 April 2027 AEDT
    expect(dueNotices(again, againFrom33.startsAt)).toEqual([]);
    expect(dueNotices(again, nine - 1)).toEqual([]);
    expect(dueNotices(again, nine)).toEqual([
      { kind: 'parked', about: day0, displayId: S1, screens: [] },
    ]);
  });
});

describe('dueNotices: the gaps the review of E1 found', () => {
  const S1 = '00000000-0000-4000-8000-000000000001';

  it('times the hold notices from when ended was handed over, not from the lock (M1)', () => {
    // ended handed over 3 days late, at 09:00 Tuesday 4 July 2028: H is 05:00 4 August, not 1 August.
    const ended = sent('ended', YEARLY_END, at('2028-07-03T23:00:00.000Z'));
    expect(
      run(
        facts({ grants: [YEARLY], notices: [ended] }),
        at('2028-07-04T00:00:00.000Z'),
        at('2028-08-06T00:00:00.000Z'),
      ),
    ).toEqual(['hold_7 2028-07-28 09:00', 'hold_1 2028-08-03 09:00', 'held 2028-08-04 09:00']);
  });

  it('keeps a claimed but unsent notice due (L1)', () => {
    const claimed: NoticeRecord = { ...sent('ending_14', YEARLY_END, 0), sentAt: null };
    expect(
      kinds(
        dueNotices(facts({ grants: [YEARLY], notices: [claimed] }), at('2028-06-20T00:00:00.000Z')),
      ),
    ).toEqual(['ending_14']);
    const base = licence('2026-06-30T14:00:00.000Z', '2027-06-30T14:00:00.000Z', 20);
    const row: NoticeRecord = {
      kind: 'parked',
      about: 0,
      displayId: S1,
      sentAt: at('2027-02-28T23:00:00.000Z'),
      closedAt: null,
    };
    const day = at('2027-03-24T13:00:00.000Z'); // 00:00 25 March 2027 AEDT, the 7-day mark
    const claimedDay: NoticeRecord = {
      kind: 'parked_hold_7',
      about: day,
      displayId: null,
      sentAt: null,
      closedAt: null,
    };
    expect(
      dueNotices(
        facts({ grants: [base], inUse: 21, parked: new Set([S1]), notices: [row, claimedDay] }),
        day + 12 * 3600_000,
      ),
    ).toEqual([{ kind: 'parked_hold_7', about: day, displayId: null, screens: [S1] }]);
  });

  it('sends renewed after an ended, or any one hold notice, was sent (L2)', () => {
    // Locked since 1 July 2028; a licence from 5 July is written, and the job runs at 10:00 5 July.
    const after = licence('2028-07-04T14:00:00.000Z', '2029-07-04T14:00:00.000Z');
    const now = at('2028-07-05T00:00:00.000Z');
    for (const kind of ['ended', 'hold_7', 'hold_1', 'held'] as const) {
      const notices = [sent(kind, YEARLY_END, YEARLY_END + 9 * 3600_000)];
      expect(dueNotices(facts({ grants: [YEARLY, after], notices }), now)).toEqual([
        { kind: 'renewed', about: after.endsAt, displayId: null, screens: [] },
      ]);
    }
  });

  it('sends renewed after any one ending notice was sent, the only one a monthly licence has included', () => {
    // Warned of the end on 30 June 2028; the next licence, from that end, is written on 30 June.
    const next = licence('2028-06-30T14:00:00.000Z', '2029-06-30T14:00:00.000Z');
    const now = at('2028-06-30T01:00:00.000Z');
    for (const kind of ['ending_60', 'ending_14', 'ending_7', 'ending_3', 'ending_1'] as const) {
      const notices = [sent(kind, YEARLY_END, at('2028-06-29T23:00:00.000Z'))];
      expect(dueNotices(facts({ grants: [YEARLY, next], notices }), now), kind).toEqual([
        { kind: 'renewed', about: next.endsAt, displayId: null, screens: [] },
      ]);
    }
  });

  it('lets a licence decide over a trial as long as it, when both end together (L3)', () => {
    // A 30-day trial and a 30-day staff licence, 1 to 30 March 2027: the monthly rule.
    const trial = licence('2027-02-28T13:00:00.000Z', '2027-03-30T13:00:00.000Z', 5, true);
    const month = licence('2027-02-28T13:00:00.000Z', '2027-03-30T13:00:00.000Z', 2);
    expect(run(facts({ grants: [trial, month] }), trial.startsAt, trial.endsAt - 1)).toEqual([
      'ending_7 2027-03-24 09:00',
    ]);
  });

  it('reads no closed parked row for the reminders (L4)', () => {
    // S1's first row was sent 1 March and closed; S1 is parked again on 25 March, its old 7-day mark.
    const base = licence('2026-06-30T14:00:00.000Z', '2027-06-30T14:00:00.000Z', 20);
    const closed: NoticeRecord = {
      kind: 'parked',
      about: 0,
      displayId: S1,
      sentAt: at('2027-02-28T23:00:00.000Z'),
      closedAt: at('2027-03-10T00:00:00.000Z'),
    };
    const now = at('2027-03-25T01:00:00.000Z'); // 12:00 25 March 2027 AEDT
    expect(
      dueNotices(
        facts({ grants: [base], inUse: 21, parked: new Set([S1]), notices: [closed] }),
        now,
      ),
    ).toEqual([{ kind: 'parked', about: now, displayId: S1, screens: [] }]);
  });
});

describe('holdOf: the one hold decision of the manifest and the heartbeat (sections 6.1 and 6.10)', () => {
  const S1 = '00000000-0000-4000-8000-000000000001';
  const S2 = '00000000-0000-4000-8000-000000000002';
  // Locked since 00:00 Saturday 1 July 2028 AEST; `ended` handed over at 09:00 that day.
  const lockedSince = at('2028-06-30T14:00:00.000Z');
  const ended = licence('2027-06-30T14:00:00.000Z', '2028-06-30T14:00:00.000Z');
  const sentAt = at('2028-06-30T23:00:00.000Z');
  const H = at('2028-07-31T19:00:00.000Z'); // 05:00 Tuesday 1 August 2028 AEST
  const notice = (
    kind: LicenceNoticeKind,
    about: number,
    sent: number | null,
    displayId: string | null = null,
  ): NoticeRecord => ({ kind, about, displayId, sentAt: sent, closedAt: null });
  const holdFacts = (over: Partial<HoldFacts>): HoldFacts => ({
    grants: [ended],
    notices: [notice('ended', lockedSince, sentAt)],
    displayId: S1,
    holdsOff: false,
    ...over,
  });

  it('[B26.8] (A) holds a locked organisation from H, and not a millisecond before', () => {
    expect(holdOf(holdFacts({}), H)).toBe('held');
    expect(holdOf(holdFacts({ displayId: S2 }), H + 90 * DAY_MS)).toBe('held');
    expect(holdOf(holdFacts({}), H - 1)).toBe('not_held');
  });

  it('[B26.8] (A) holds nothing while the `ended` notice was not handed over, however long ago the lock', () => {
    const notices = [notice('ended', lockedSince, null), notice('hold_7', lockedSince, sentAt)];
    expect(holdOf(holdFacts({ notices }), H + 365 * DAY_MS)).toBe('not_held');
    expect(holdOf(holdFacts({ notices: [] }), H + 365 * DAY_MS)).toBe('not_held');
  });

  it("(A) reads only the `ended` notice about this lock, not an earlier lock's", () => {
    // Renewed for July 2028, locked again from 00:00 1 August: the first lock's notice is old.
    const renewal = licence('2028-06-30T14:00:00.000Z', '2028-07-31T14:00:00.000Z');
    const grants = [ended, renewal];
    const later = at('2028-12-31T13:00:00.000Z');
    expect(holdOf(holdFacts({ grants }), later)).toBe('not_held');
    const again = notice('ended', renewal.endsAt, at('2028-07-31T23:00:00.000Z'));
    const notices = [notice('ended', lockedSince, sentAt), again];
    expect(holdOf(holdFacts({ grants, notices }), at('2028-08-31T19:00:00.000Z'))).toBe('held');
    expect(holdOf(holdFacts({ grants, notices }), at('2028-08-31T19:00:00.000Z') - 1)).toBe(
      'not_held',
    );
  });

  it('[B26.8] holds nothing with holds off, in try-out, or once the organisation is active again', () => {
    expect(holdOf(holdFacts({ holdsOff: true }), H)).toBe('not_held');
    expect(holdOf(holdFacts({ grants: [] }), H)).toBe('not_held');
    const renewed = [ended, licence('2028-07-31T13:00:00.000Z', '2029-07-31T14:00:00.000Z')];
    expect(holdOf(holdFacts({ grants: renewed }), H)).toBe('not_held');
  });

  // Active all of 2028-29; S1's `parked` e-mail handed over at 09:00 1 July 2028.
  const active = licence('2028-01-01T00:00:00.000Z', '2029-12-31T00:00:00.000Z', 1);
  const parkedRow = (displayId: string, sent: number | null): NoticeRecord =>
    notice('parked', sentAt - 5 * MINUTE, sent, displayId);
  const parkedFacts = (over: Partial<HoldFacts>): HoldFacts =>
    holdFacts({ grants: [active], notices: [parkedRow(S1, sentAt)], ...over });

  it('[B26.8] (B) holds a screen while parked from the H of its own open row, and no other screen', () => {
    expect(holdOf(parkedFacts({}), H)).toBe('held_while_parked');
    expect(holdOf(parkedFacts({}), H - 1)).toBe('not_held');
    expect(holdOf(parkedFacts({ displayId: S2 }), H)).toBe('not_held');
  });

  it('[B26.8] (B) holds nothing for a row not handed over, a closed row, or with holds off', () => {
    expect(holdOf(parkedFacts({ notices: [parkedRow(S1, null)] }), H)).toBe('not_held');
    const closed = { ...parkedRow(S1, sentAt), closedAt: H - DAY_MS };
    expect(holdOf(parkedFacts({ notices: [closed] }), H)).toBe('not_held');
    expect(holdOf(parkedFacts({ holdsOff: true }), H)).toBe('not_held');
  });

  it("(B) keeps the old row's date for a screen parked again before the job closed it", () => {
    // S1's row was opened and handed over at `sentAt`; S1 left the parked set and was parked
    // again 20 days later, before a run closed the row. The job keeps that row (no new one), and
    // H is still the old row's: 11 days after the second parking, not 30.
    const row = parkedRow(S1, sentAt);
    const parkedAgain = sentAt + 20 * DAY_MS;
    const again = { grants: [active], notices: [row], parked: new Set([S1]) };
    expect(parkedRowsOf(again, parkedAgain)).toEqual({ open: [], close: [] });
    expect(holdDayOf(parkedFacts({ notices: [row] }), parkedAgain)).toEqual({
      rule: 'parked',
      from: H,
    });
    expect(holdOf(parkedFacts({ notices: [row] }), H - 1)).toBe('not_held');
    expect(holdOf(parkedFacts({ notices: [row] }), H)).toBe('held_while_parked');
    expect(H - parkedAgain).toBeLessThan(12 * DAY_MS);
  });

  it('leaves a locked organisation to rule A: an open parked row past its H holds nothing there', () => {
    const facts = holdFacts({ notices: [parkedRow(S1, sentAt - 60 * DAY_MS)] });
    expect(holdOf(facts, lockedSince + DAY_MS)).toBe('not_held');
  });

  it('refuses a clock that gives no instant', () => {
    expect(() => holdOf(holdFacts({}), Number.NaN)).toThrow(RangeError);
  });

  it('holdDayOf gives the H the rule rests on, before and after it (section 6.6)', () => {
    // Rule A: "Screens keep playing until ⟨H − 1⟩; from ⟨H⟩ ..." and "since ⟨H⟩" both read it.
    expect(holdDayOf(holdFacts({}), lockedSince + DAY_MS)).toEqual({
      rule: 'organisation',
      from: H,
    });
    expect(holdDayOf(holdFacts({}), H + DAY_MS)).toEqual({ rule: 'organisation', from: H });
    // The organisation alone (the session): rule A only, an open parked row is not read.
    expect(holdDayOf(holdFacts({ displayId: null }), H)).toEqual({ rule: 'organisation', from: H });
    expect(holdDayOf(parkedFacts({ displayId: null }), H)).toBeNull();
    // Rule B: "Holding screen from ⟨H⟩" once the parked e-mail is handed over.
    expect(holdDayOf(parkedFacts({}), sentAt)).toEqual({ rule: 'parked', from: H });
    expect(holdDayOf(parkedFacts({ notices: [parkedRow(S1, null)] }), H)).toBeNull();
    // None before the notice, in try-out, or with holds off.
    expect(holdDayOf(holdFacts({ notices: [] }), H)).toBeNull();
    expect(holdDayOf(holdFacts({ grants: [] }), H)).toBeNull();
    expect(holdDayOf(holdFacts({ holdsOff: true }), H)).toBeNull();
    expect(holdDayOf(parkedFacts({ holdsOff: true }), H)).toBeNull();
  });
});
