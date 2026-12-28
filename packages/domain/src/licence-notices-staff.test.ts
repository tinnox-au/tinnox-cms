import { describe, expect, it } from 'vitest';
import { LICENCE_NOTICE_KINDS, type LicenceNoticeKind } from '@tinnox/contracts';
import type { LicenceGrant } from './licence.ts';
import {
  isFirstEndingNotice,
  isStuckNotice,
  unreachableOf,
  type ContactRecord,
  type NoticeFacts,
  type NoticeRecord,
} from './licence-notices.ts';

// What TINNOX staff are told (docs/licence-email-phase-design.md sections 4.3 and 4.4). Instants
// are written in UTC; the comment beside each gives Sydney's wall clock (AEST is UTC+10, AEDT
// UTC+11).
const at = (iso: string): number => Date.parse(iso);
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

const row = (
  kind: LicenceNoticeKind,
  about: number,
  sentAt: number | null,
  displayId: string | null = null,
  closedAt: number | null = null,
): NoticeRecord => ({ kind, about, displayId, sentAt, closedAt });

describe('isStuckNotice: the stuck-notice e-mail to staff (sections 4.3 item 3 and 5.2)', () => {
  const about = at('2028-07-01T14:00:00.000Z');

  it('tells staff of a notice still not recorded after its second attempt, once', () => {
    expect(isStuckNotice({ kind: 'ended', about, attempt: 1 }, [])).toBe(false);
    expect(isStuckNotice({ kind: 'ended', about, attempt: 2 }, [])).toBe(true);
    expect(isStuckNotice({ kind: 'ended', about, attempt: 3 }, [])).toBe(false);
    expect(isStuckNotice({ kind: 'parked', about, attempt: 2 }, [])).toBe(true);
    expect(isStuckNotice({ kind: 'ending_60', about, attempt: 2 }, [])).toBe(true);
  });

  describe('parked_hold_7 and parked_held: unsent two Sydney days running, once per run of failing days', () => {
    // 00:00 Wednesday 10 March, Tuesday 9 March and Monday 8 March 2027 AEDT.
    const today = at('2027-03-09T13:00:00.000Z');
    const yesterday = at('2027-03-08T13:00:00.000Z');
    const dayBefore = at('2027-03-07T13:00:00.000Z');
    const failed = (kind: LicenceNoticeKind = 'parked_held') => ({
      kind,
      about: today,
      attempt: 1,
    });

    it('tells staff when yesterday was unsent too, and the day before was not', () => {
      expect(isStuckNotice(failed(), [row('parked_held', yesterday, null)])).toBe(true);
      expect(
        isStuckNotice(failed(), [
          row('parked_held', yesterday, null),
          row('parked_held', dayBefore, dayBefore + 9 * HOUR_MS),
        ]),
      ).toBe(true);
      expect(isStuckNotice(failed('parked_hold_7'), [row('parked_hold_7', yesterday, null)])).toBe(
        true,
      );
    });

    it('says nothing on the first failing day, or after a day that was sent or had none', () => {
      expect(isStuckNotice(failed(), [])).toBe(false);
      expect(
        isStuckNotice(failed(), [row('parked_held', yesterday, yesterday + 9 * HOUR_MS)]),
      ).toBe(false);
      // A day with nothing due breaks the run: the day before it does not count.
      expect(isStuckNotice(failed(), [row('parked_held', dayBefore, null)])).toBe(false);
    });

    it('says it once per run of failing days: not again on the third day', () => {
      expect(
        isStuckNotice(failed(), [
          row('parked_held', yesterday, null),
          row('parked_held', dayBefore, null),
        ]),
      ).toBe(false);
    });

    it('counts only the same kind', () => {
      expect(isStuckNotice(failed(), [row('parked_hold_7', yesterday, null)])).toBe(false);
      expect(isStuckNotice(failed('parked_hold_7'), [row('parked_held', yesterday, null)])).toBe(
        false,
      );
    });

    it('is not decided by the attempt: a per-day notice has one', () => {
      expect(isStuckNotice({ kind: 'parked_held', about: today, attempt: 2 }, [])).toBe(false);
    });

    it('counts Sydney calendar days across the end of daylight saving (Sunday 4 April 2027)', () => {
      // 00:00 Monday 5 April 2027 AEST and 00:00 Sunday 4 April 2027 AEDT: 25 hours apart.
      const monday = at('2027-04-04T14:00:00.000Z');
      const sunday = at('2027-04-03T13:00:00.000Z');
      expect(monday - sunday).toBe(25 * HOUR_MS);
      expect(
        isStuckNotice({ kind: 'parked_held', about: monday, attempt: 1 }, [
          row('parked_held', sunday, null),
        ]),
      ).toBe(true);
    });

    it('counts Sydney calendar days across the start of daylight saving (Sunday 3 October 2027)', () => {
      // 00:00 Monday 4 October 2027 AEDT, 00:00 Sunday 3 and Saturday 2 October 2027 AEST.
      const monday = at('2027-10-03T13:00:00.000Z');
      const sunday = at('2027-10-02T14:00:00.000Z');
      const saturday = at('2027-10-01T14:00:00.000Z');
      expect(monday - sunday).toBe(23 * HOUR_MS);
      const failedMonday = { kind: 'parked_hold_7' as const, about: monday, attempt: 1 };
      expect(isStuckNotice(failedMonday, [row('parked_hold_7', sunday, null)])).toBe(true);
      expect(
        isStuckNotice(failedMonday, [
          row('parked_hold_7', sunday, null),
          row('parked_hold_7', saturday, null),
        ]),
      ).toBe(false);
    });
  });
});

describe("isFirstEndingNotice: staff's reminder of the next invoice (docs/licence-stripe-design.md section 9)", () => {
  const about = at('2028-07-01T14:00:00.000Z');
  const ENDING = ['ending_60', 'ending_14', 'ending_7', 'ending_3', 'ending_1'] as const;

  it("is the first 'ends' warning about an end, whichever kind it is", () => {
    for (const kind of ENDING) expect(isFirstEndingNotice({ kind, about }, []), kind).toBe(true);
  });

  it('is no later one about the same end, whatever the kind of the one sent', () => {
    for (const kind of ENDING) {
      expect(
        isFirstEndingNotice({ kind: 'ending_1', about }, [row(kind, about, about - DAY_MS)]),
        kind,
      ).toBe(false);
    }
  });

  it('is still the first after one that was never handed over, and again for a new end', () => {
    const next = { kind: 'ending_14' as const, about };
    expect(isFirstEndingNotice(next, [row('ending_60', about, null)])).toBe(true);
    // An end that staff moved, by an hour here, earlier or later.
    for (const other of [about - DAY_MS / 24, about + DAY_MS / 24]) {
      expect(isFirstEndingNotice(next, [row('ending_60', other, about - 60 * DAY_MS)])).toBe(true);
    }
  });

  it('is no other kind of notice, and none of them comes before it', () => {
    expect(LICENCE_NOTICE_KINDS.filter((kind) => isFirstEndingNotice({ kind, about }, []))).toEqual(
      ENDING,
    );
    expect(
      isFirstEndingNotice({ kind: 'ending_7', about }, [
        row('drop', about, about - DAY_MS),
        row('renewed', about, about - 30 * DAY_MS),
      ]),
    ).toBe(true);
  });
});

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

const confirmed: ContactRecord = { confirmedAt: 0, links: 1, linkExpiresAt: null };
const waiting = (links = 1, linkExpiresAt: number | null = null): ContactRecord => ({
  confirmedAt: null,
  links,
  linkExpiresAt,
});

describe('unreachableOf: who is on the daily list, and why (section 4.4)', () => {
  // A yearly licence, last day Friday 30 June 2028: activeUntil is 00:00 Saturday 1 July 2028
  // AEST, so the organisation is locked from then.
  const YEARLY = licence('2027-06-30T14:00:00.000Z', '2028-06-30T14:00:00.000Z');
  const locked = facts({ grants: [YEARLY] });
  const lockedAt = YEARLY.endsAt;
  const endedDue = at('2028-06-30T23:00:00.000Z'); // 09:00 Saturday 1 July 2028

  it('names no organisation in a try-out', () => {
    expect(unreachableOf(facts({}), [], at('2028-01-01T00:00:00.000Z'))).toBeNull();
  });

  describe('locked, or with a parked screen, and no confirmed contact: from the first day', () => {
    it('names a locked organisation from its first moment, by why no one is confirmed', () => {
      expect(unreachableOf(locked, [], lockedAt)).toBe('no_contact');
      expect(unreachableOf(locked, [waiting()], lockedAt)).toBe('none_confirmed');
      expect(unreachableOf(locked, [waiting(3, lockedAt)], lockedAt)).toBe('links_unanswered');
    });

    it('says "three links unanswered" only when every contact has had its three, the last expired', () => {
      expect(unreachableOf(locked, [waiting(3, lockedAt + 1)], lockedAt)).toBe('none_confirmed');
      expect(unreachableOf(locked, [waiting(3, lockedAt), waiting(2, lockedAt)], lockedAt)).toBe(
        'none_confirmed',
      );
      expect(unreachableOf(locked, [waiting(3, lockedAt), waiting(3, 0)], lockedAt)).toBe(
        'links_unanswered',
      );
    });

    it('names an active organisation with a parked screen, far from its end', () => {
      const parked = facts({
        grants: [YEARLY],
        inUse: 11,
        parked: new Set(['00000000-0000-4000-8000-000000000001']),
      });
      const now = at('2027-08-01T00:00:00.000Z');
      expect(unreachableOf(parked, [waiting()], now)).toBe('none_confirmed');
      expect(unreachableOf({ ...parked, parked: new Set() }, [waiting()], now)).toBeNull();
    });
  });

  describe('active, ending or dropping within 60 days, and no confirmed contact', () => {
    // 09:00 on L - 59, Tuesday 2 May 2028 AEST: the day the 60-day warning is due.
    const sixtyDays = at('2028-05-01T23:00:00.000Z');

    it('names it from 09:00 on the day the 60-day warning is due', () => {
      const active = facts({ grants: [YEARLY] });
      expect(unreachableOf(active, [waiting()], sixtyDays - 1)).toBeNull();
      expect(unreachableOf(active, [waiting()], sixtyDays)).toBe('none_confirmed');
      expect(unreachableOf(active, [waiting(3, 0)], sixtyDays)).toBe('links_unanswered');
    });

    it('names it 60 days before a drop that parks screens, at 09:00', () => {
      // 30 screens all year, of which 20 end at 00:00 1 March 2028 AEDT, with 25 in use.
      const base = licence('2027-06-30T14:00:00.000Z', '2028-06-30T14:00:00.000Z', 10);
      const addOn = licence('2027-06-30T14:00:00.000Z', '2028-02-29T13:00:00.000Z', 20);
      const dropping = facts({ grants: [base, addOn], inUse: 25 });
      const sixtyBefore = at('2027-12-31T22:00:00.000Z'); // 09:00 1 January 2028 AEDT
      expect(unreachableOf(dropping, [waiting()], sixtyBefore - 1)).toBeNull();
      expect(unreachableOf(dropping, [waiting()], sixtyBefore)).toBe('none_confirmed');
      // A drop that parks nothing is not one.
      expect(unreachableOf({ ...dropping, inUse: 10 }, [waiting()], sixtyBefore)).toBeNull();
    });

    it('names an organisation with no contact at all every day, as the last removed on request is (section 3.1)', () => {
      const active = facts({ grants: [YEARLY] });
      expect(unreachableOf(active, [], at('2027-08-01T00:00:00.000Z'))).toBe('no_contact');
    });
  });

  describe('a confirmed contact, and an `ended` or `parked` notice not handed over within a day of being due', () => {
    it('names a locked organisation whose `ended` was not sent a day after it was due', () => {
      expect(unreachableOf(locked, [confirmed], endedDue + DAY_MS - 1)).toBeNull();
      expect(unreachableOf(locked, [confirmed], endedDue + DAY_MS)).toBe('not_handed_over');
      const tried = facts({ grants: [YEARLY], notices: [row('ended', lockedAt, null)] });
      expect(unreachableOf(tried, [confirmed, waiting()], endedDue + DAY_MS)).toBe(
        'not_handed_over',
      );
      const handed = facts({ grants: [YEARLY], notices: [row('ended', lockedAt, endedDue)] });
      expect(unreachableOf(handed, [confirmed], endedDue + 40 * DAY_MS)).toBeNull();
    });

    it('counts the day from the end itself when staff ended the licence after 09:00', () => {
      // Staff end the licence at 14:00 Wednesday 1 March 2028 AEDT: `ended` is due at once.
      const ended = licence('2027-06-30T14:00:00.000Z', '2028-03-01T03:00:00.000Z');
      expect(
        unreachableOf(facts({ grants: [ended] }), [confirmed], ended.endsAt + DAY_MS - 1),
      ).toBe(null);
      expect(unreachableOf(facts({ grants: [ended] }), [confirmed], ended.endsAt + DAY_MS)).toBe(
        'not_handed_over',
      );
    });

    it('names an organisation whose open `parked` row of a screen still parked was not sent a day after it opened', () => {
      const S1 = '00000000-0000-4000-8000-000000000001';
      const opened = at('2027-08-01T00:00:00.000Z');
      const parked = (notices: NoticeRecord[]) =>
        facts({ grants: [YEARLY], inUse: 11, parked: new Set([S1]), notices });
      expect(
        unreachableOf(parked([row('parked', opened, null, S1)]), [confirmed], opened + DAY_MS - 1),
      ).toBeNull();
      expect(
        unreachableOf(parked([row('parked', opened, null, S1)]), [confirmed], opened + DAY_MS),
      ).toBe('not_handed_over');
      expect(
        unreachableOf(parked([row('parked', opened, opened, S1)]), [confirmed], opened + DAY_MS),
      ).toBeNull();
      // A screen no longer parked is not one, whatever its row.
      expect(
        unreachableOf(
          { ...parked([row('parked', opened, null, S1)]), parked: new Set() },
          [confirmed],
          opened + DAY_MS,
        ),
      ).toBeNull();
    });

    it('names no active organisation with a confirmed contact and nothing overdue', () => {
      expect(
        unreachableOf(facts({ grants: [YEARLY] }), [confirmed], at('2028-06-30T00:00:00.000Z')),
      ).toBeNull();
    });
  });
});
