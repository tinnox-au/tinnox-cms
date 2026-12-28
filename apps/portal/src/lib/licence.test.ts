import {
  LICENCE_INTERVALS,
  type DeliveryStatusView,
  type LicenceInterval,
  type LicenceNoticeSent,
  type LicenceSummary,
  type LicenceSummaryItem,
} from '@tinnox/contracts';
import { endOfSydneyDay, instructionsIn, sydneyHourOn } from '@tinnox/domain';
import { describe, expect, it } from 'vitest';
import {
  ACTIVE_LICENCE,
  BOOKED_TRYOUT_LICENCE,
  COMING_LICENCE,
  ENDING_SOON_LICENCE,
  ENDING_SOON_NOW,
  HELD_LICENCE,
  LOCKED_LICENCE,
  OVER_LIMIT_LICENCE,
  TRIAL_ENDED_LICENCE,
  TRIAL_HELD_LICENCE,
  TRIAL_LICENCE,
  TRIAL_WARNED_LICENCE,
  TRYOUT_LICENCE,
  WARNED_LICENCE,
  withUpcoming,
} from '../session/session.test-support.tsx';
import { guidanceText } from './guidance.ts';
import {
  endingBannerFrom,
  heldParkedCount,
  holdingFromLabel,
  holdingSinceText,
  licenceNoticeName,
  firstDayLabel,
  inUseLicenceNote,
  lastDayLabel,
  LICENCE_PLAN_LABELS,
  LICENCE_STATE_LABELS,
  LICENCE_STATUS_LABELS,
  LICENCE_KIND_LABELS,
  licenceBanner,
  licenceStateLabel,
  licenceStateLine,
  nextLicenceStart,
  pairAgainLimit,
  parkedCount,
  parkedFromLabel,
  parkedFromText,
  parkedNotice,
  parkingSoonNotice,
  parkingSoonSummary,
  PARKED_TEXT,
  READ_ONLY_ORGANISATION_NOTE,
  screensInUseText,
} from './licence.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

/** The banner's words as each kind of reader reads them (LicenceBanner reads them by key). */
function readings(licence: LicenceSummary, now: number) {
  const words = licenceBanner(licence, now)?.words;
  if (words === undefined) return null;
  const line = guidanceText(words.line, true) ?? '';
  const ask = (manager: boolean) =>
    words.ask === null ? line : `${line} ${guidanceText(words.ask, manager) ?? ''}`;
  return { manager: ask(true), editor: ask(false), viewer: guidanceText(words.line, false) };
}

describe('the Sydney days of a licence (licence spec 4.4)', () => {
  it('names the last day a licence counts, as staff typed it with --until', () => {
    // 2028-06-30T14:00Z is midnight starting 1 July in Sydney (AEST, UTC+10).
    expect(lastDayLabel('2028-06-30T14:00:00.000Z')).toBe('30 June 2028');
    // Summer time (AEDT, UTC+11): midnight starting 1 January 2028 is 2027-12-31T13:00Z.
    expect(lastDayLabel('2027-12-31T13:00:00.000Z')).toBe('31 December 2027');
  });

  it('names the Sydney day, not the UTC one, of an end that is not a Sydney midnight', () => {
    // Ended with licence-end --now at 06:00 on 1 July in Sydney: 2028-06-30T20:00Z, still the
    // 30th in UTC. The last day it counted is 1 July.
    expect(lastDayLabel('2028-06-30T20:00:00.000Z')).toBe('1 July 2028');
    // 10:30 on 1 January in Sydney (AEDT) is 23:30 on 31 December in UTC.
    expect(lastDayLabel('2027-12-31T23:30:00.000Z')).toBe('1 January 2028');
  });

  it('names the first day by the Sydney day that holds the start', () => {
    expect(firstDayLabel('2027-06-30T14:00:00.000Z')).toBe('1 July 2027');
    expect(firstDayLabel('2027-12-31T13:00:00.000Z')).toBe('1 January 2028');
    // A start in the middle of a Sydney day (a licence that started "now").
    expect(firstDayLabel('2026-12-17T03:15:00.000Z')).toBe('17 December 2026');
  });
});

describe('the licence banner (licence spec section 7)', () => {
  it('says the try-out to everyone, whom to ask to Owners and Admins, who can to an Editor, and nothing more to a Viewer', () => {
    const fact = 'This is a try-out. You can look around; nothing can be changed yet.';
    expect(readings(TRYOUT_LICENCE, ENDING_SOON_NOW)).toEqual({
      manager: `${fact} Ask TINNOX to switch it on.`,
      editor: `${fact} An Owner or an Admin of this organisation can ask TINNOX to switch it on.`,
      viewer: fact,
    });
    expect(licenceBanner(TRYOUT_LICENCE, 0)).toMatchObject({
      kind: 'tryout',
      tone: 'info',
      title: 'Try-out',
    });
  });

  it('says when a locked licence ended, by its last day in Sydney', () => {
    const fact =
      'Your licence ended on 30 June 2028. Screens keep playing for now. Nothing can be changed until it is renewed.';
    expect(readings(LOCKED_LICENCE, Date.parse('2028-08-01T00:00:00.000Z'))).toEqual({
      manager: `${fact} Ask TINNOX to renew it.`,
      editor: `${fact} An Owner or an Admin of this organisation can ask TINNOX to renew it.`,
      viewer: fact,
    });
    expect(licenceBanner(LOCKED_LICENCE, 0)).toMatchObject({
      kind: 'locked',
      tone: 'warn',
      title: 'Licence ended',
    });
  });

  it('names the Sydney day a licence ended with licence-end --now, not the UTC one', () => {
    const ended = { ...LOCKED_LICENCE, lockedSince: '2028-06-30T20:00:00.000Z' };
    expect(readings(ended, Date.parse('2028-08-01T00:00:00.000Z'))?.viewer).toBe(
      'Your licence ended on 1 July 2028. Screens keep playing for now. Nothing can be changed until it is renewed.',
    );
  });

  it('says when it ends, from 00:00 Sydney 60 days before the end of yearly cover', () => {
    const fact =
      'Your licence ends on 30 June 2028. After that, nothing can be changed until it is renewed, and screens keep playing for at least 30 days after we e-mail that it has ended.';
    expect(readings(ENDING_SOON_LICENCE, ENDING_SOON_NOW)).toEqual({
      manager: `${fact} Ask TINNOX to renew it before then.`,
      editor: `${fact} An Owner or an Admin of this organisation can ask TINNOX to renew it.`,
      viewer: fact,
    });
    // The last day is 30 June 2028: L - 59 is 2 May, whose 00:00 in Sydney (AEST) is 14:00 UTC
    // the day before, the day the first e-mail is due at 09:00.
    const from = Date.parse('2028-05-01T14:00:00.000Z');
    expect(
      endingBannerFrom(ENDING_SOON_LICENCE, Date.parse(ENDING_SOON_LICENCE.activeUntil!)),
    ).toBe(from);
    expect(licenceBanner(ENDING_SOON_LICENCE, from)?.kind).toBe('ending');
    expect(licenceBanner(ENDING_SOON_LICENCE, from - 1)).toBeNull();
  });

  it('starts 7 days before the end of monthly cover, and 60 when no listed licence ends then', () => {
    // A 30-day licence, last day 30 June 2028: from 00:00 on 24 June (L - 6) in Sydney.
    const month: LicenceSummary = {
      ...ENDING_SOON_LICENCE,
      licences: [
        {
          ...(ENDING_SOON_LICENCE.licences[0] as LicenceSummaryItem),
          startsAt: '2028-05-31T14:00:00.000Z',
        },
      ],
    };
    const until = Date.parse(month.activeUntil!);
    const from = Date.parse('2028-06-23T14:00:00.000Z');
    expect(endingBannerFrom(month, until)).toBe(from);
    expect(licenceBanner(month, from - 1)).toBeNull();
    expect(licenceBanner(month, from)?.kind).toBe('ending');
    // The list stops at 50: with no listed licence ending at activeUntil, the yearly 60 days.
    expect(endingBannerFrom({ ...month, licences: [] }, until)).toBe(
      Date.parse('2028-05-01T14:00:00.000Z'),
    );
    // A trial that ends at activeUntil and decides it (the longest that ends then): L - 2.
    const trialDecides: LicenceSummary = {
      ...month,
      licences: [
        { ...(TRIAL_LICENCE.licences[0] as LicenceSummaryItem) },
        {
          ...(month.licences[0] as LicenceSummaryItem),
          startsAt: '2028-06-25T14:00:00.000Z',
        },
      ],
    };
    expect(endingBannerFrom(trialDecides, until)).toBe(Date.parse('2028-06-27T14:00:00.000Z'));
  });

  it('names a licence on file that starts later, and asks nobody for one', () => {
    // A try-out whose first licence was granted with a later first day (org-create --from).
    const tryout = 'This is a try-out. You can look around; nothing can be changed yet.';
    expect(readings(BOOKED_TRYOUT_LICENCE, ENDING_SOON_NOW)).toEqual({
      manager: `${tryout} A licence starts on 15 July 2028.`,
      editor: `${tryout} A licence starts on 15 July 2028.`,
      viewer: `${tryout} A licence starts on 15 July 2028.`,
    });
    // Locked, with its renewal already granted.
    const locked =
      'Your licence ended on 30 June 2028. Screens keep playing for now. Nothing can be changed until it is renewed. The next licence starts on 15 July 2028.';
    expect(readings(withUpcoming(LOCKED_LICENCE), Date.parse('2028-07-05T00:00:00.000Z'))).toEqual({
      manager: locked,
      editor: locked,
      viewer: locked,
    });
    // Ending, with a renewal that starts after a gap.
    const ending =
      'Your licence ends on 30 June 2028. After that, nothing can be changed until it is renewed, and screens keep playing for at least 30 days after we e-mail that it has ended. The next licence starts on 15 July 2028.';
    expect(readings(withUpcoming(ENDING_SOON_LICENCE), ENDING_SOON_NOW)).toEqual({
      manager: ending,
      editor: ending,
      viewer: ending,
    });
  });

  it('while ending, counts only a licence that starts after the end', () => {
    // One that starts before the end is no renewal after it: had it run on, the API's
    // activeUntil (the end of unbroken cover) would already be its end.
    const inside = withUpcoming(ENDING_SOON_LICENCE, '2028-06-09T14:00:00.000Z');
    expect(nextLicenceStart(inside, Date.parse(inside.activeUntil ?? ''))).toBeNull();
    expect(readings(inside, ENDING_SOON_NOW)?.manager).toMatch(
      /Ask TINNOX to renew it before then\.$/,
    );
    // The earliest of two that start later.
    const two = withUpcoming(withUpcoming(LOCKED_LICENCE), '2028-07-31T14:00:00.000Z');
    expect(nextLicenceStart(two, -Infinity)).toBe('15 July 2028');
  });

  it('shows nothing while the licence is active and not ending soon, nor parked on the two pages that say it', () => {
    expect(licenceBanner(ACTIVE_LICENCE, Date.parse('2026-12-17T00:00:00.000Z'))).toBe(null);
    // Over the limit is a banner everywhere but the Screens page and the Licence page, whose
    // own notices say it (decision 22, point 1).
    expect(licenceBanner(OVER_LIMIT_LICENCE, Date.parse('2026-12-17T00:00:00.000Z'))?.kind).toBe(
      'parked',
    );
    expect(licenceBanner(OVER_LIMIT_LICENCE, Date.parse('2026-12-17T00:00:00.000Z'), false)).toBe(
      null,
    );
  });

  it('gives a Viewer no instruction, and an Editor none the Viewer walk counts', () => {
    for (const licence of [TRYOUT_LICENCE, LOCKED_LICENCE, ENDING_SOON_LICENCE]) {
      const read = readings(licence, ENDING_SOON_NOW);
      expect(instructionsIn([read?.viewer ?? ''])).toEqual([]);
      expect(read?.viewer).not.toMatch(/\bAsk\b|TINNOX/);
      expect(instructionsIn([read?.editor ?? ''])).toEqual([]);
    }
  });

  it('is dated, in the test sessions, far from the real clock: no page test meets a banner it did not ask for', () => {
    // ACTIVE_LICENCE is every test session's licence. The banner starts 60 days before its end
    // by the real clock; this fails a year before that, so the fixture is dated again in time.
    const until = Date.parse(ACTIVE_LICENCE.activeUntil ?? '');
    expect(endingBannerFrom(ACTIVE_LICENCE, until) - Date.now()).toBeGreaterThan(365 * DAY_MS);
    expect(licenceBanner(ACTIVE_LICENCE, Date.now())).toBeNull();
  });
});

describe("the e-mail phase's rows of the one banner table (section 15; decision 22)", () => {
  const AFTER = Date.parse('2028-08-05T00:00:00.000Z');
  const ASK_RENEW =
    'Ask TINNOX to renew it. Renewing brings back every screen the licence covers within minutes.';
  const WHO_RENEW = 'An Owner or an Admin of this organisation can ask TINNOX to renew it.';
  const ASK_LICENCE =
    'Ask TINNOX for a licence. When a licence starts, every screen it covers comes back within minutes.';
  const WHO_LICENCE = 'An Owner or an Admin of this organisation can ask TINNOX for a licence.';

  it('warns of the hold day once the `ended` e-mail was handed over, each role its own words', () => {
    const line =
      'Your licence ended on 30 June 2028. Screens keep playing until 31 July 2028; from 1 August 2028 they show a holding screen. Nothing can be changed until it is renewed.';
    expect(licenceBanner(WARNED_LICENCE, AFTER)).toMatchObject({
      kind: 'warned',
      tone: 'warn',
      title: 'Licence ended',
    });
    expect(readings(WARNED_LICENCE, AFTER)).toEqual({
      manager: `${line} ${ASK_RENEW}`,
      editor: `${line} ${WHO_RENEW}`,
      viewer: line,
    });
  });

  it('says the screens are held once the hold has started', () => {
    const line =
      'Your licence ended on 30 June 2028. Your screens show a holding screen until it is renewed. Nothing can be changed until then.';
    expect(licenceBanner(HELD_LICENCE, AFTER)).toMatchObject({
      kind: 'held',
      tone: 'warn',
      title: 'Screens on hold',
    });
    expect(readings(HELD_LICENCE, AFTER)).toEqual({
      manager: `${line} ${ASK_RENEW}`,
      editor: `${line} ${WHO_RENEW}`,
      viewer: line,
    });
  });

  it("gives a trial the locked row's trial words, and its own title while warned", () => {
    const warned =
      'Your trial ended on 30 June 2028. Screens keep playing until 31 July 2028; from 1 August 2028 they show a holding screen. Nothing can be changed until a licence starts.';
    expect(licenceBanner(TRIAL_WARNED_LICENCE, AFTER)).toMatchObject({
      kind: 'warned',
      title: 'Trial ended',
    });
    expect(readings(TRIAL_WARNED_LICENCE, AFTER)).toEqual({
      manager: `${warned} ${ASK_LICENCE}`,
      editor: `${warned} ${WHO_LICENCE}`,
      viewer: warned,
    });
    const held =
      'Your trial ended on 30 June 2028. Your screens show a holding screen until a licence starts. Nothing can be changed until then.';
    expect(licenceBanner(TRIAL_HELD_LICENCE, AFTER)).toMatchObject({
      kind: 'held',
      title: 'Screens on hold',
    });
    expect(readings(TRIAL_HELD_LICENCE, AFTER)).toEqual({
      manager: `${held} ${ASK_LICENCE}`,
      editor: `${held} ${WHO_LICENCE}`,
      viewer: held,
    });
  });

  it('names a licence on file that starts after the hold day, and asks nobody', () => {
    const later = '2028-08-14T14:00:00.000Z';
    const warned = `Your licence ended on 30 June 2028. Screens keep playing until 31 July 2028; from 1 August 2028 they show a holding screen. Nothing can be changed until it is renewed. The next licence starts on 15 August 2028.`;
    expect(readings(withUpcoming(WARNED_LICENCE, later), AFTER)).toEqual({
      manager: warned,
      editor: warned,
      viewer: warned,
    });
    const held = `Your licence ended on 30 June 2028. Your screens show a holding screen until it is renewed. Nothing can be changed until then. The next licence starts on 15 August 2028.`;
    expect(readings(withUpcoming(HELD_LICENCE, later), AFTER)?.editor).toBe(held);
  });

  it('keeps the plain ended words, with no hold day, when the licence on file starts on or before it', () => {
    const plain =
      'Your licence ended on 30 June 2028. Screens keep playing for now. Nothing can be changed until it is renewed.';
    // 00:00 Sydney on 15 July, and on the hold day, whose hold starts at 05:00.
    for (const starts of ['2028-07-14T14:00:00.000Z', '2028-07-31T14:00:00.000Z']) {
      const booked = withUpcoming(WARNED_LICENCE, starts);
      expect(licenceBanner(booked, AFTER)?.kind).toBe('locked');
      expect(readings(booked, AFTER)?.manager).toMatch(
        new RegExp(`^${plain} The next licence starts on (15 July|1 August) 2028\\.$`),
      );
    }
    // A millisecond after the hold starts: the hold comes first.
    const late = new Date(Date.parse(WARNED_LICENCE.holdFrom!) + 1).toISOString();
    expect(licenceBanner(withUpcoming(WARNED_LICENCE, late), AFTER)?.kind).toBe('warned');
    const trial = withUpcoming(TRIAL_WARNED_LICENCE, '2028-07-14T14:00:00.000Z');
    expect(licenceBanner(trial, AFTER)?.kind).toBe('trial-ended');
  });

  it('reads as locked while holds are off: no hold day, so never warned or held', () => {
    const off = { ...HELD_LICENCE, holdFrom: null, held: false };
    expect(licenceBanner(off, AFTER)?.kind).toBe('locked');
    expect(readings(off, AFTER)).toEqual(readings(LOCKED_LICENCE, AFTER));
  });

  it('says screens are parked, without the held count, each role its own words', () => {
    const line =
      '17 screens are parked: 37 are connected and this organisation has 20 screen licences. They keep playing what they have but get nothing new, and each shows a holding screen 30 days after we e-mail that it is parked.';
    expect(licenceBanner(OVER_LIMIT_LICENCE, AFTER)).toMatchObject({
      kind: 'parked',
      tone: 'warn',
      title: 'Screens parked',
    });
    expect(readings(OVER_LIMIT_LICENCE, AFTER)).toEqual({
      manager: `${line} Ask TINNOX for more licences, or disconnect screens you no longer need.`,
      editor: `${line} An Owner or an Admin of this organisation can ask TINNOX for more licences.`,
      viewer: line,
    });
    const one = { ...ACTIVE_LICENCE, screens: { limit: 1, inUse: 2, drop: null } };
    expect(readings(one, AFTER)?.viewer).toBe(
      '1 screen is parked: 2 are connected and this organisation has 1 screen licence. It keeps playing what it has but gets nothing new, and shows a holding screen 30 days after we e-mail that it is parked.',
    );
  });

  it('says fewer screens are coming, from the drop the session announces', () => {
    const line =
      'From 3 March 2027 this organisation will have 20 screen licences, and 25 screens are connected. If nothing changes, the 5 screens added last will be parked from that day. The Screens page shows which.';
    expect(licenceBanner(COMING_LICENCE, AFTER)).toMatchObject({
      kind: 'coming',
      tone: 'warn',
      title: 'Fewer screen licences soon',
    });
    expect(readings(COMING_LICENCE, AFTER)).toEqual({
      manager: `${line} Ask TINNOX for more licences, or disconnect screens you no longer need.`,
      editor: `${line} An Owner or an Admin of this organisation can ask TINNOX for more licences.`,
      viewer: line,
    });
    const one = { ...COMING_LICENCE, screens: { ...COMING_LICENCE.screens, inUse: 21 } };
    expect(readings(one, AFTER)?.viewer).toContain(
      'If nothing changes, the screen added last will be parked from that day.',
    );
  });

  it('shows the most urgent row: ending over parked over coming, and parked over coming', () => {
    const endingAndParked = {
      ...ENDING_SOON_LICENCE,
      screens: { limit: 20, inUse: 37, drop: null },
    };
    expect(licenceBanner(endingAndParked, ENDING_SOON_NOW)?.kind).toBe('ending');
    expect(licenceBanner(endingAndParked, ENDING_SOON_NOW - 60 * DAY_MS)?.kind).toBe('parked');
    const parkedAndComing = {
      ...OVER_LIMIT_LICENCE,
      screens: { limit: 22, inUse: 25, drop: { at: '2027-03-02T13:00:00.000Z', limit: 20 } },
    };
    expect(licenceBanner(parkedAndComing, AFTER)?.kind).toBe('parked');
    const trialAndParked = { ...TRIAL_LICENCE, screens: { limit: 3, inUse: 4, drop: null } };
    expect(licenceBanner(trialAndParked, AFTER)?.kind).toBe('trial');
    // On the Screens and Licence pages neither shows, and coming never takes parked's place.
    expect(licenceBanner(parkedAndComing, AFTER, false)).toBeNull();
    expect(licenceBanner(COMING_LICENCE, AFTER, false)).toBeNull();
    expect(licenceBanner(endingAndParked, ENDING_SOON_NOW, false)?.kind).toBe('ending');
  });

  it('gives a Viewer no instruction in any of the new rows', () => {
    for (const licence of [
      WARNED_LICENCE,
      HELD_LICENCE,
      TRIAL_WARNED_LICENCE,
      TRIAL_HELD_LICENCE,
      OVER_LIMIT_LICENCE,
      COMING_LICENCE,
    ]) {
      const read = readings(licence, AFTER);
      expect(instructionsIn([read?.viewer ?? ''])).toEqual([]);
      expect(read?.viewer).not.toMatch(/\bAsk\b/);
      expect(instructionsIn([read?.editor ?? ''])).toEqual([]);
    }
  });
});

describe('held screens and the notices sent (sections 6.6 and 6.10; decision 22)', () => {
  const view = (over: Partial<DeliveryStatusView>): DeliveryStatusView =>
    ({
      parked: false,
      holdFrom: null,
      asOf: '2028-08-05T00:00:00.000Z',
      summary: 'in_sync',
      ...over,
    }) as DeliveryStatusView;

  it('counts the parked screens held by their view: a hold day set and not after asOf', () => {
    expect(
      heldParkedCount([
        view({ parked: true, holdFrom: '2028-07-31T14:00:00.000Z' }),
        view({ parked: true, holdFrom: '2028-08-05T00:00:00.000Z', summary: 'stale' }),
        view({ parked: true, holdFrom: '2028-08-05T00:00:00.001Z' }),
        view({ parked: true, holdFrom: null }),
        view({ parked: false, holdFrom: '2028-07-31T14:00:00.000Z' }),
      ]),
    ).toBe(2);
  });

  it('adds how many show the holding screen to the Screens page notice, and nothing without a count', () => {
    const fact = (held: number | null) => parkedNotice(OVER_LIMIT_LICENCE, held)?.line.fact;
    expect(fact(2)).toContain(
      'Each shows a holding screen 30 days after we e-mail that it is parked. 2 of them show a holding screen. No other screen can be paired.',
    );
    expect(fact(1)).toContain('1 of them shows a holding screen.');
    expect(fact(0)).toBe(fact(null));
    expect(fact(null)).not.toContain('of them');
    // One parked screen, held: its own words, without "keeps playing" or the 30 days (decision 23, 5a).
    const one = { ...ACTIVE_LICENCE, screens: { limit: 1, inUse: 2, drop: null } };
    expect(parkedNotice(one, 1)?.line.fact).toBe(
      '2 screens are connected and this organisation has 1 screen licence. The screen added last is parked: nothing new can be pushed to it, and it shows a holding screen now. No other screen can be paired.',
    );
    expect(parkedNotice(one, 0)?.line.fact).toContain('it keeps playing what it has');
  });

  it("labels a held screen's badge and its own page by its hold day in Sydney", () => {
    expect(holdingFromLabel('2028-07-31T14:00:00.000Z')).toBe('Holding screen from 1 Aug');
    expect(holdingSinceText('2028-07-31T14:00:00.000Z')).toBe(
      'Holding screen since 1 August 2028.',
    );
  });

  it('names each notice sent without a day count, "trial" where the e-mail said it', () => {
    const name = (
      kind: LicenceNoticeSent['kind'],
      sentAt: string,
      licence = LOCKED_LICENCE,
      screens = 1,
    ) => licenceNoticeName({ kind, sentAt, screens }, licence);
    // While the licence counted, and after it ended.
    expect(name('ending_60', '2028-05-02T00:00:00.000Z')).toBe('Licence ending');
    expect(name('ending_1', '2028-06-30T00:00:00.000Z')).toBe('Licence ending');
    expect(name('ended', '2028-07-01T00:00:00.000Z')).toBe('Licence ended');
    // A trial's: the cover when it was sent, and the cover that ended at the lock.
    expect(name('ending_3', '2028-06-28T00:00:00.000Z', TRIAL_ENDED_LICENCE)).toBe('Trial ending');
    expect(name('ended', '2028-07-01T00:00:00.000Z', TRIAL_ENDED_LICENCE)).toBe('Trial ended');
    // Decision 24: an ending warning by its own kind; 3 days is only a trial's, 7, 14 and 60 never.
    expect(name('ending_7', '2028-06-24T00:00:00.000Z', TRIAL_LICENCE)).toBe('Licence ending');
    expect(name('ending_14', '2028-06-17T00:00:00.000Z', TRIAL_LICENCE)).toBe('Licence ending');
    expect(name('ending_60', '2028-05-02T00:00:00.000Z', TRIAL_LICENCE)).toBe('Licence ending');
    expect(name('ending_3', '2028-06-28T00:00:00.000Z', LOCKED_LICENCE)).toBe('Trial ending');
    // A trial customer's licence recorded the usual way, from the day after the trial, does not
    // turn its warnings into a licence's; the last-day one is named from the licences started then.
    const trialThenLicence = withUpcoming(TRIAL_LICENCE, '2028-06-30T14:00:00.000Z');
    expect(name('ending_3', '2028-06-28T00:00:00.000Z', trialThenLicence)).toBe('Trial ending');
    expect(name('ending_1', '2028-06-29T23:00:00.000Z', trialThenLicence)).toBe('Trial ending');
    expect(name('ending_1', '2028-06-29T23:00:00.000Z', TRIAL_LICENCE)).toBe('Trial ending');
    // "Trial ended" stays after a licence is recorded later, also one from that same day (--from
    // today starts at the lock).
    const lockDay = withUpcoming(TRIAL_ENDED_LICENCE, '2028-06-30T14:00:00.000Z');
    expect(name('ended', '2028-06-30T23:00:00.000Z', lockDay)).toBe('Trial ended');
    const later = withUpcoming(TRIAL_ENDED_LICENCE, '2028-07-10T00:00:00.000Z');
    expect(name('ended', '2028-06-30T23:00:00.000Z', later)).toBe('Trial ended');
    expect(name('hold_7', '2028-07-25T00:00:00.000Z')).toBe('Holding screen coming');
    expect(name('hold_1', '2028-07-31T00:00:00.000Z')).toBe('Holding screen coming');
    expect(name('held', '2028-08-01T00:00:00.000Z')).toBe('Holding screen started');
    expect(name('renewed', '2028-08-01T00:00:00.000Z')).toBe('Licence renewed');
    // Decision 23, 2b: a trial moved later, a licence after a trial, then a licence after that.
    expect(name('renewed', '2028-06-20T00:00:00.000Z', TRIAL_LICENCE)).toBe('Trial extended');
    const afterTrial = withUpcoming(TRIAL_ENDED_LICENCE, '2028-06-30T14:00:00.000Z');
    expect(name('renewed', '2028-06-29T00:00:00.000Z', afterTrial)).toBe('Licence in place');
    const renewedAgain = withUpcoming(afterTrial, '2029-06-30T14:00:00.000Z');
    expect(name('renewed', '2029-06-01T00:00:00.000Z', renewedAgain)).toBe('Licence renewed');
    expect(name('drop', '2028-08-01T00:00:00.000Z')).toBe('Fewer screen licences coming');
    expect(name('parked', '2028-08-01T00:00:00.000Z')).toBe('Screen parked');
    expect(name('parked', '2028-08-01T00:00:00.000Z', LOCKED_LICENCE, 3)).toBe('3 screens parked');
    expect(name('parked_hold_7', '2028-08-01T00:00:00.000Z')).toBe(
      'Parked screens: holding screen coming',
    );
    expect(name('parked_held', '2028-08-01T00:00:00.000Z')).toBe(
      'Parked screens: holding screen started',
    );
  });
});

describe('the screens in use', () => {
  it('reads "37 of 120 in use", as numbers over the limit too', () => {
    const active = (limit: number, inUse: number) =>
      screensInUseText({ ...ACTIVE_LICENCE, screens: { limit, inUse, drop: null } });
    expect(active(120, 37)).toBe('37 of 120 in use');
    expect(active(20, 37)).toBe('37 of 20 in use');
    // Grouped as the dashboard and the Screens page's count write numbers.
    expect(active(10000, 1234)).toBe('1,234 of 10,000 in use');
  });

  it('names no limit while no licence counts', () => {
    // A limit the API never sends here: the state decides, not a limit of 0.
    const locked = (inUse: number) =>
      screensInUseText({ ...LOCKED_LICENCE, screens: { limit: 5, inUse, drop: null } });
    expect(locked(1)).toBe('1 in use');
    expect(locked(1234)).toBe('1,234 in use');
    expect(screensInUseText(TRIAL_ENDED_LICENCE)).toBe('2 in use');
    expect(screensInUseText(TRYOUT_LICENCE)).toBe('0 in use');
  });

  it('is over the limit only while active with more in use than licensed', () => {
    expect(parkedCount(OVER_LIMIT_LICENCE)).toBeGreaterThan(0);
    expect(parkedCount(ACTIVE_LICENCE)).toBe(0);
    expect(parkedCount({ ...ACTIVE_LICENCE, screens: { limit: 10, inUse: 10, drop: null } })).toBe(
      0,
    );
    // Locked: no licence counts, and the banner says so.
    expect(parkedCount(LOCKED_LICENCE)).toBe(0);
  });
});

describe('pairing a player again after it was taken from its screen (Michael, 2026-12-24)', () => {
  const using = (inUse: number) => ({
    ...OVER_LIMIT_LICENCE,
    screens: { limit: 20, inUse, drop: null },
  });

  it('is limited for one player exactly while the organisation is over its limit', () => {
    for (const inUse of [0, 19, 20, 21, 37]) {
      expect(pairAgainLimit(using(inUse), 1) !== null, String(inUse)).toBe(
        parkedCount(using(inUse)) > 0,
      );
    }
  });

  it('is limited for several while the screens left use every licence', () => {
    expect(pairAgainLimit(using(23), 3)).toMatch(/they can be paired again/);
    expect(pairAgainLimit(using(22), 3)).toBeNull();
  });

  it('is limited whatever the numbers say while the organisation is read-only', () => {
    for (const licence of [TRYOUT_LICENCE, LOCKED_LICENCE]) {
      expect(pairAgainLimit(licence, 5)).toMatch(/^This organisation is read-only/);
    }
  });
});

describe("the Licence page's line about the state", () => {
  it('says what counts now', () => {
    expect(licenceStateLine(TRYOUT_LICENCE)).toBe(
      'No licence has started yet. The organisation is read-only.',
    );
    expect(licenceStateLine(LOCKED_LICENCE)).toBe(
      'No licence counts now: the last one ended on 30 June 2028. The organisation is read-only.',
    );
    expect(licenceStateLine(ACTIVE_LICENCE)).toBe(
      'A licence counts now, until the end of 30 June 2036.',
    );
  });
});

describe('a trial (docs/licence-trials-design.md section 3.7; the one banner table)', () => {
  const TRIAL_LINE =
    'This is a trial. It ends on 30 June 2028. After that, screens keep playing for now, but nothing can be changed until a licence starts.';
  const ENDED_LINE =
    'Your trial ended on 30 June 2028. Screens keep playing for now. Nothing can be changed until a licence starts.';

  it("shows the trial's banner for the whole trial, in place of the ending banner, each role its own words", () => {
    for (const now of [Date.parse('2028-06-01T00:00:00.000Z'), ENDING_SOON_NOW]) {
      expect(licenceBanner(TRIAL_LICENCE, now)).toMatchObject({
        kind: 'trial',
        tone: 'info',
        title: 'Trial',
      });
      expect(readings(TRIAL_LICENCE, now)).toEqual({
        manager: `${TRIAL_LINE} Ask TINNOX for a licence to keep going.`,
        editor: `${TRIAL_LINE} An Owner or an Admin of this organisation can ask TINNOX for a licence.`,
        viewer: TRIAL_LINE,
      });
    }
  });

  it('turns the trial banner into a warning for its last 3 days (shared decision 8)', () => {
    const end = Date.parse('2028-06-30T14:00:00.000Z');
    expect(licenceBanner(TRIAL_LICENCE, end - 3 * DAY_MS - 1)?.tone).toBe('info');
    expect(licenceBanner(TRIAL_LICENCE, end - 3 * DAY_MS)).toMatchObject({
      kind: 'trial',
      tone: 'warn',
      title: 'Trial',
    });
    expect(licenceBanner(TRIAL_LICENCE, end - 1)?.tone).toBe('warn');
  });

  it("turns it at 00:00 Sydney on the day of the trial's first ending e-mail, also when the clocks change", () => {
    // Clocks go forward on 3 October 2027 and back on 2 April 2028, each here the last day.
    for (const [lastDay, firstWarned] of [
      ['2027-10-03', '2027-10-01'],
      ['2028-04-02', '2028-03-31'],
    ] as const) {
      const endsAt = new Date(endOfSydneyDay(lastDay)).toISOString();
      const trial = {
        ...TRIAL_LICENCE,
        activeUntil: endsAt,
        licences: TRIAL_LICENCE.licences.map((item) => ({ ...item, endsAt })),
      };
      const turns = sydneyHourOn(firstWarned, 0);
      expect(licenceBanner(trial, turns - 1)?.tone, lastDay).toBe('info');
      expect(licenceBanner(trial, turns)?.tone, lastDay).toBe('warn');
    }
  });

  it('stays information in those 3 days when a licence on file starts as the trial ends, as nothing locks then (DEC-52)', () => {
    const end = Date.parse('2028-06-30T14:00:00.000Z');
    const followed = {
      ...withUpcoming(TRIAL_LICENCE, '2028-06-30T14:00:00.000Z'),
      activeUntil: '2029-06-30T14:00:00.000Z',
    };
    expect(licenceBanner(followed, end - 1)).toMatchObject({ kind: 'trial', tone: 'info' });
    expect(licenceBanner(followed, end - 3 * DAY_MS)?.tone).toBe('info');
    // A licence on file that starts a day after the trial's last day leaves a day locked: a warning.
    const gap = withUpcoming(TRIAL_LICENCE, '2028-07-01T14:00:00.000Z');
    expect(gap.activeUntil).toBe('2028-06-30T14:00:00.000Z');
    expect(licenceBanner(gap, end - 1)?.tone).toBe('warn');
  });

  it("names the trial's own last day and the licence on file, in place of whom to ask", () => {
    // A licence that starts as the trial ends: the cover runs on, but the trial still ends then.
    const followed = {
      ...withUpcoming(TRIAL_LICENCE, '2028-06-30T14:00:00.000Z'),
      activeUntil: '2029-06-30T14:00:00.000Z',
    };
    const said = `${TRIAL_LINE} A licence starts on 1 July 2028.`;
    expect(readings(followed, ENDING_SOON_NOW)).toEqual({
      manager: said,
      editor: said,
      viewer: said,
    });
  });

  it('says the trial ended once it has, as a warning, with the trial words for each role', () => {
    expect(licenceBanner(TRIAL_ENDED_LICENCE, ENDING_SOON_NOW)).toMatchObject({
      kind: 'trial-ended',
      tone: 'warn',
      title: 'Trial ended',
    });
    expect(readings(TRIAL_ENDED_LICENCE, ENDING_SOON_NOW)).toEqual({
      manager: `${ENDED_LINE} Ask TINNOX for a licence.`,
      editor: `${ENDED_LINE} An Owner or an Admin of this organisation can ask TINNOX for a licence.`,
      viewer: ENDED_LINE,
    });
    const booked = `${ENDED_LINE} The next licence starts on 15 July 2028.`;
    expect(readings(withUpcoming(TRIAL_ENDED_LICENCE), ENDING_SOON_NOW)?.editor).toBe(booked);
  });

  it('reads a licence beside a trial as a licence: the trial flag decides, not the list', () => {
    const together = { ...TRIAL_LICENCE, trial: false };
    // Its listed trial ends at activeUntil, so the trial's rule says when: from L - 2.
    expect(licenceBanner(together, Date.parse(TRIAL_LICENCE.activeUntil!) - DAY_MS)?.kind).toBe(
      'ending',
    );
    expect(licenceStateLabel(together)).toBe('Active');
  });

  it('names the state on the Licence page: the pill, the line, the kind and the in-use note', () => {
    expect(licenceStateLabel(TRIAL_LICENCE)).toBe('Trial');
    expect(licenceStateLabel(TRIAL_ENDED_LICENCE)).toBe('Trial ended');
    expect(licenceStateLabel(LOCKED_LICENCE)).toBe('Locked');
    expect(licenceStateLine(TRIAL_LICENCE)).toBe('A trial counts now. It ends on 30 June 2028.');
    expect(licenceStateLine(TRIAL_ENDED_LICENCE)).toBe(
      'The trial ended on 30 June 2028. The organisation is read-only.',
    );
    expect(LICENCE_KIND_LABELS).toEqual({ licence: 'Licence', trial: 'Trial' });
    expect(inUseLicenceNote('locked', true)).toBe(inUseLicenceNote('tryout', false));
  });
});

describe('a customer whose next invoice renews the licence (docs/licence-stripe-design.md section 8.2)', () => {
  const AFTER = Date.parse('2028-08-05T00:00:00.000Z');
  const KEEP_GOING =
    'To keep going, pay the invoice from TINNOX. Stripe sends it. If you have not received it, ask TINNOX.';
  const PAY =
    'Pay the invoice from TINNOX. Stripe sends it. If you have not received it, or have already paid it, ask TINNOX.';
  const pays = (licence: LicenceSummary, payInvoice: LicenceInterval): LicenceSummary => ({
    ...licence,
    payInvoice,
  });

  it.each([
    ['try-out', TRYOUT_LICENCE, AFTER, 'Ask TINNOX to switch it on.', PAY],
    [
      'trial',
      TRIAL_LICENCE,
      ENDING_SOON_NOW,
      'Ask TINNOX for a licence to keep going.',
      KEEP_GOING,
    ],
    ['trial ended', TRIAL_ENDED_LICENCE, AFTER, 'Ask TINNOX for a licence.', PAY],
    ['trial ended, warned', TRIAL_WARNED_LICENCE, AFTER, 'Ask TINNOX for a licence.', PAY],
    ['trial ended, held', TRIAL_HELD_LICENCE, AFTER, 'Ask TINNOX for a licence.', PAY],
    ['locked', LOCKED_LICENCE, AFTER, 'Ask TINNOX to renew it.', PAY],
    ['warned', WARNED_LICENCE, AFTER, 'Ask TINNOX to renew it.', PAY],
    ['held', HELD_LICENCE, AFTER, 'Ask TINNOX to renew it.', PAY],
  ])(
    '%s: an Owner and an Admin read the step in the place of the one that asks TINNOX, and every other word stays',
    (_state, licence, now, asks, step) => {
      const without = licenceBanner(licence, now);
      const read = readings(licence, now);
      expect(read?.manager).toContain(` ${asks}`);
      for (const interval of LICENCE_INTERVALS) {
        expect(licenceBanner(pays(licence, interval), now)).toMatchObject({
          kind: without?.kind,
          tone: without?.tone,
          title: without?.title,
        });
        expect(readings(pays(licence, interval), now)).toEqual({
          ...read,
          manager: read?.manager.replace(asks, step),
        });
      }
    },
  );

  it('before the end, names what the next invoice buys, whatever the licence that ends was', () => {
    const read = readings(ENDING_SOON_LICENCE, ENDING_SOON_NOW);
    for (const interval of LICENCE_INTERVALS) {
      expect(readings(pays(ENDING_SOON_LICENCE, interval), ENDING_SOON_NOW)).toEqual({
        ...read,
        manager: `${read?.viewer ?? ''} To renew, pay the invoice for the next ${interval}. Stripe sends it for TINNOX. If you have not received it, ask TINNOX.`,
      });
    }
  });

  it('keeps the words of a licence on file that starts later: there is nothing to pay for', () => {
    for (const licence of [
      TRYOUT_LICENCE,
      TRIAL_LICENCE,
      TRIAL_ENDED_LICENCE,
      LOCKED_LICENCE,
      WARNED_LICENCE,
      HELD_LICENCE,
      TRIAL_WARNED_LICENCE,
      TRIAL_HELD_LICENCE,
      ENDING_SOON_LICENCE,
    ]) {
      // After the hold day too, so that the warned and held rows keep theirs.
      const booked = withUpcoming(licence, '2028-08-14T14:00:00.000Z');
      const read = readings(booked, ENDING_SOON_NOW);
      expect(read?.manager).toMatch(/ licence starts on 15 August 2028\.$/);
      expect(readings(pays(booked, 'month'), ENDING_SOON_NOW)).toEqual(read);
    }
  });

  it('shows no banner sooner, and leaves the rows about the number of screens as they are', () => {
    expect(licenceBanner(pays(ACTIVE_LICENCE, 'month'), AFTER)).toBeNull();
    for (const licence of [OVER_LIMIT_LICENCE, COMING_LICENCE]) {
      expect(licenceBanner(pays(licence, 'month'), AFTER)).toEqual(licenceBanner(licence, AFTER));
    }
  });
});

describe('the note under an in-use refusal (Michael, 2026-12-17: "Explain it in the portal")', () => {
  it('says what a read-only organisation can delete, and what a licence brings back', () => {
    expect(inUseLicenceNote('tryout', false)).toBe(
      'While this organisation is read-only, it can delete only what is not in use, because taking something out of use is a change too. A licence lets it change the rest.',
    );
    expect(inUseLicenceNote('locked', false)).toBe(
      'While this organisation is read-only, it can delete only what is not in use, because taking something out of use is a change too. A renewed licence lets it change the rest.',
    );
  });

  it('says nothing while the organisation is active', () => {
    expect(inUseLicenceNote('active', false)).toBeNull();
  });
});

describe('the words in the product (licence spec section 10, item 20)', () => {
  it('say "licence" and "licence number", never "key"', () => {
    const licences = [
      TRYOUT_LICENCE,
      BOOKED_TRYOUT_LICENCE,
      LOCKED_LICENCE,
      withUpcoming(LOCKED_LICENCE),
      ENDING_SOON_LICENCE,
      withUpcoming(ENDING_SOON_LICENCE),
      ACTIVE_LICENCE,
      OVER_LIMIT_LICENCE,
      TRIAL_LICENCE,
      withUpcoming(TRIAL_LICENCE),
      TRIAL_ENDED_LICENCE,
      withUpcoming(TRIAL_ENDED_LICENCE),
    ];
    const texts = [
      ...licences.flatMap((licence) => {
        const read = readings(licence, ENDING_SOON_NOW);
        return [
          licenceStateLine(licence),
          screensInUseText(licence),
          ...(read === null ? [] : [read.manager, read.editor, read.viewer ?? '']),
        ];
      }),
      READ_ONLY_ORGANISATION_NOTE,
      inUseLicenceNote('tryout', false) ?? '',
      inUseLicenceNote('locked', false) ?? '',
      inUseLicenceNote('locked', true) ?? '',
      ...[TRIAL_LICENCE, TRIAL_ENDED_LICENCE].map(licenceStateLabel),
      ...Object.values(LICENCE_KIND_LABELS),
      ...[true, false].map((mayAct) => guidanceText(OVER.line, mayAct) ?? ''),
      ...[true, false].map((mayAct) => guidanceText(OVER.ask, mayAct) ?? ''),
      PARKED_TEXT,
      ...Object.values(LICENCE_STATE_LABELS),
      ...Object.values(LICENCE_STATUS_LABELS),
      ...Object.values(LICENCE_PLAN_LABELS),
    ];
    expect(texts.length).toBeGreaterThan(30);
    for (const text of texts) expect(text).not.toMatch(/\bkeys?\b/i);
  });
});

const OVER = parkedNotice(OVER_LIMIT_LICENCE) ?? {
  line: { fact: '' },
  ask: { fact: '' },
};

describe('parked screens (docs/licence-parked-screens-design.md sections 3.9 and 3.10)', () => {
  /** 25 in use on 25 licences, with a drop to 20 announced for 3 March 2027 (Sydney). */
  const SOON: LicenceSummary = {
    ...ACTIVE_LICENCE,
    screens: { limit: 25, inUse: 25, drop: { at: '2027-03-02T13:00:00.000Z', limit: 20 } },
  };

  it('counts the parked screens only while active and over the limit', () => {
    expect(parkedCount(OVER_LIMIT_LICENCE)).toBe(17);
    expect(parkedCount(ACTIVE_LICENCE)).toBe(0);
    expect(parkedCount({ ...LOCKED_LICENCE, screens: { limit: 0, inUse: 3, drop: null } })).toBe(0);
  });

  it('words the over-limit notice: the fact for everyone, then what to do and whom to ask', () => {
    expect(guidanceText(OVER.line, false)).toBe(
      '37 screens are connected and this organisation has 20 screen licences. The 17 screens added last are parked: they keep playing what they have, and nothing new can be pushed to them. Each shows a holding screen 30 days after we e-mail that it is parked. No other screen can be paired.',
    );
    expect(OVER.line.action).toBe(
      'Disconnect screens that are no longer used to unpark the others.',
    );
    expect(guidanceText(OVER.ask, true)).toBe('Or ask TINNOX for more licences.');
    expect(guidanceText(OVER.ask, false)).toBe(
      'An Owner or an Admin of this organisation can ask TINNOX for more licences.',
    );
    // A Viewer reads the fact, which tells nobody to do anything.
    expect(instructionsIn([guidanceText(OVER.line, false) ?? ''])).toEqual([]);
    // One parked screen, one licence: the singular.
    const one = parkedNotice({
      ...ACTIVE_LICENCE,
      screens: { limit: 1, inUse: 2, drop: null },
    });
    expect(one?.line.fact).toBe(
      '2 screens are connected and this organisation has 1 screen licence. The screen added last is parked: it keeps playing what it has, and nothing new can be pushed to it. It shows a holding screen 30 days after we e-mail that it is parked. No other screen can be paired.',
    );
    expect(parkedNotice(ACTIVE_LICENCE)).toBeNull();
    // Locked or in try-out nothing is parked, however many are connected.
    expect(
      parkedNotice({ ...LOCKED_LICENCE, screens: { limit: 0, inUse: 3, drop: null } }),
    ).toBeNull();
    expect(parkedNotice({ ...OVER_LIMIT_LICENCE, state: 'tryout' })).toBeNull();
  });

  it('names the screens a coming drop will park, grouped by day, the first five by name', () => {
    const at = '2027-03-02T13:00:00.000Z';
    const later = '2027-03-06T13:00:00.000Z';
    const words = parkingSoonNotice(SOON, [
      { name: 'Front window', from: at },
      { name: 'Lobby', from: at },
      { name: 'Bar', from: later },
    ]);
    expect(guidanceText(words?.line ?? { fact: '' }, false)).toBe(
      'From 3 March 2027 this organisation will have 20 screen licences, and 25 screens are connected. If nothing changes, the 3 screens added last will be parked: Front window and Lobby from 3 March 2027; Bar from 7 March 2027. They will keep playing what they have, but nothing new can be pushed to them. Each shows a holding screen 30 days after we e-mail that it is parked.',
    );
    expect(words?.line.action).toBe(
      'Disconnect screens that are no longer used before then to keep the others live.',
    );
    expect(guidanceText(words?.ask ?? { fact: '' }, true)).toBe(
      'Or ask TINNOX to keep more licences.',
    );
    const seven = parkingSoonNotice(
      SOON,
      ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((name) => ({ name, from: at })),
    );
    expect(seven?.line.fact).toContain(
      'the 7 screens added last will be parked: A, B, C, D and E from 3 March 2027, and 2 more.',
    );
    // One screen: the singular, and its name.
    expect(parkingSoonNotice(SOON, [{ name: 'Bar', from: at }])?.line.fact).toBe(
      'From 3 March 2027 this organisation will have 20 screen licences, and 25 screens are connected. If nothing changes, the screen added last will be parked: Bar from 3 March 2027. It will keep playing what it has, but nothing new can be pushed to it. It shows a holding screen 30 days after we e-mail that it is parked.',
    );
    // The five named are the soonest: a later drop's screens come after the first's, whatever
    // the list's order, and inside a day the list's order holds.
    const mixed = parkingSoonNotice(SOON, [
      ...['L1', 'L2', 'L3'].map((name) => ({ name, from: later })),
      ...['A', 'B', 'C', 'D'].map((name) => ({ name, from: at })),
    ]);
    expect(mixed?.line.fact).toContain(
      'parked: A, B, C and D from 3 March 2027; L1 from 7 March 2027, and 2 more.',
    );
    // No drop announced, or no screen named yet: nothing to say.
    expect(parkingSoonNotice(ACTIVE_LICENCE, [{ name: 'A', from: at }])).toBeNull();
    expect(parkingSoonNotice(SOON, [])).toBeNull();
  });

  it('says the same on the Licence page with a count in place of the names', () => {
    expect(parkingSoonSummary(SOON)?.line.fact).toBe(
      'From 3 March 2027 this organisation will have 20 screen licences, and 25 screens are connected. If nothing changes, the 5 screens added last will be parked; the Screens page names them. They will keep playing what they have, but nothing new can be pushed to them. Each shows a holding screen 30 days after we e-mail that it is parked.',
    );
    expect(parkingSoonSummary(ACTIVE_LICENCE)).toBeNull();
    expect(
      parkingSoonSummary({ ...SOON, screens: { ...SOON.screens, inUse: 21 } })?.line.fact,
    ).toContain(
      'the screen added last will be parked; the Screens page names it. It will keep playing what it has,',
    );
    // Already over the limit: only the screens the drop parks on top of those parked now.
    const over: LicenceSummary = {
      ...ACTIVE_LICENCE,
      screens: { limit: 22, inUse: 25, drop: { at: '2027-03-02T13:00:00.000Z', limit: 20 } },
    };
    // The over-limit notice calls the 3 parked now "the screens added last": these are 2 more.
    expect(parkingSoonSummary(over)?.line.fact).toContain(
      'If nothing changes, 2 more screens will be parked; the Screens page names them.',
    );
    expect(
      parkingSoonSummary({
        ...over,
        screens: { ...over.screens, drop: { at: '2027-03-02T13:00:00.000Z', limit: 21 } },
      })?.line.fact,
    ).toContain('If nothing changes, one more screen will be parked; the Screens page names it.');
    expect(
      parkingSoonNotice(over, [{ name: 'Bar', from: '2027-03-02T13:00:00.000Z' }])?.line.fact,
    ).toContain('If nothing changes, one more screen will be parked: Bar from 3 March 2027.');
    // On the Screens page itself, when its statuses could not be loaded: the count alone.
    expect(parkingSoonSummary(SOON, true)?.line.fact).toContain(
      'If nothing changes, the 5 screens added last will be parked. They will keep playing',
    );
    // A drop that parks none beyond those parked now says nothing.
    expect(
      parkingSoonSummary({
        ...over,
        screens: { ...over.screens, drop: { ...over.screens.drop!, limit: 22 } },
      }),
    ).toBeNull();
  });

  it("labels a screen's badge and its own page from the day of its drop", () => {
    expect(parkedFromLabel('2027-03-02T13:00:00.000Z')).toBe('Parked from 3 Mar');
    // The Sydney day: midnight there is the evening before in UTC.
    expect(parkedFromLabel('2027-09-29T14:00:00.000Z')).toBe('Parked from 30 Sept');
    expect(parkedFromText('2027-03-02T13:00:00.000Z')).toBe(
      'From 3 March 2027 this screen will be parked, if nothing changes. Nothing new can be pushed to it then. It shows a holding screen 30 days after we e-mail that it is parked.',
    );
  });
});
