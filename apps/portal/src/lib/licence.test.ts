import { type LicenceSummary } from '@tinnox/contracts';
import { instructionsIn } from '@tinnox/domain';
import { describe, expect, it } from 'vitest';
import {
  ACTIVE_LICENCE,
  BOOKED_TRYOUT_LICENCE,
  ENDING_SOON_LICENCE,
  ENDING_SOON_NOW,
  LOCKED_LICENCE,
  OVER_LIMIT_LICENCE,
  TRIAL_ENDED_LICENCE,
  TRIAL_LICENCE,
  TRYOUT_LICENCE,
  withUpcoming,
} from '../session/session.test-support.tsx';
import { guidanceText } from './guidance.ts';
import {
  ENDING_SOON_MS,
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
  overScreenLimit,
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
      'Your licence ended on 30 June 2028. Screens keep playing. Nothing can be changed until it is renewed.';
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
      'Your licence ended on 1 July 2028. Screens keep playing. Nothing can be changed until it is renewed.',
    );
  });

  it('says when it ends, from 60 days before the organisation would lock', () => {
    const fact =
      'Your licence ends on 30 June 2028. After that, screens keep playing, but nothing can be changed until it is renewed.';
    expect(readings(ENDING_SOON_LICENCE, ENDING_SOON_NOW)).toEqual({
      manager: `${fact} Ask TINNOX to renew it before then.`,
      editor: `${fact} An Owner or an Admin of this organisation can ask TINNOX to renew it.`,
      viewer: fact,
    });
    const until = Date.parse(ENDING_SOON_LICENCE.activeUntil ?? '');
    expect(licenceBanner(ENDING_SOON_LICENCE, until - ENDING_SOON_MS)?.kind).toBe('ending');
    expect(licenceBanner(ENDING_SOON_LICENCE, until - ENDING_SOON_MS - 1)).toBeNull();
    expect(ENDING_SOON_MS).toBe(60 * DAY_MS);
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
      'Your licence ended on 30 June 2028. Screens keep playing. Nothing can be changed until it is renewed. The next licence starts on 15 July 2028.';
    expect(readings(withUpcoming(LOCKED_LICENCE), Date.parse('2028-07-05T00:00:00.000Z'))).toEqual({
      manager: locked,
      editor: locked,
      viewer: locked,
    });
    // Ending, with a renewal that starts after a gap.
    const ending =
      'Your licence ends on 30 June 2028. After that, screens keep playing, but nothing can be changed until it is renewed. The next licence starts on 15 July 2028.';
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

  it('shows nothing while the licence is active and not ending soon', () => {
    expect(licenceBanner(ACTIVE_LICENCE, Date.parse('2026-12-17T00:00:00.000Z'))).toBe(null);
    // Over the limit is not a banner: the Screens page and the Licence page say it.
    expect(licenceBanner(OVER_LIMIT_LICENCE, Date.parse('2026-12-17T00:00:00.000Z'))).toBe(null);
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
    expect(until - Date.now()).toBeGreaterThan(ENDING_SOON_MS + 365 * DAY_MS);
    expect(licenceBanner(ACTIVE_LICENCE, Date.now())).toBeNull();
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
    expect(overScreenLimit(OVER_LIMIT_LICENCE)).toBe(true);
    expect(overScreenLimit(ACTIVE_LICENCE)).toBe(false);
    expect(
      overScreenLimit({ ...ACTIVE_LICENCE, screens: { limit: 10, inUse: 10, drop: null } }),
    ).toBe(false);
    // Locked: no licence counts, and the banner says so.
    expect(overScreenLimit(LOCKED_LICENCE)).toBe(false);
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
        overScreenLimit(using(inUse)),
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
    'Your trial ended on 30 June 2028. Screens keep playing. Nothing can be changed until a licence starts.';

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
    expect(licenceBanner(together, ENDING_SOON_NOW)?.kind).toBe('ending');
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
      '37 screens are connected and this organisation has 20 screen licences. The 17 screens added last are parked: they keep playing what they have, and nothing new can be pushed to them. No other screen can be paired.',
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
      '2 screens are connected and this organisation has 1 screen licence. The screen added last is parked: it keeps playing what it has, and nothing new can be pushed to it. No other screen can be paired.',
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
      'From 3 March 2027 this organisation will have 20 screen licences, and 25 screens are connected. If nothing changes, the 3 screens added last will be parked: Front window and Lobby from 3 March 2027; Bar from 7 March 2027. They will keep playing what they have, but nothing new can be pushed to them.',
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
      'From 3 March 2027 this organisation will have 20 screen licences, and 25 screens are connected. If nothing changes, the screen added last will be parked: Bar from 3 March 2027. It will keep playing what it has, but nothing new can be pushed to it.',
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
      'From 3 March 2027 this organisation will have 20 screen licences, and 25 screens are connected. If nothing changes, the 5 screens added last will be parked; the Screens page names them. They will keep playing what they have, but nothing new can be pushed to them.',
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
      'From 3 March 2027 this screen will be parked, if nothing changes. It will keep playing what it has, but nothing new can be pushed to it.',
    );
  });
});
