/** The e-mail texts of the licence notices, to customers and to staff (design sections 4.3 to 4.6). */
import {
  LICENCE_CONTACT_LINE,
  LICENCE_INTERVALS,
  LICENCE_NOTICE_KINDS,
  type LicenceInterval,
  type LicenceNoticeKind,
} from '@tinnox/contracts';
import {
  endOfSydneyDay,
  HOLDING_HEADING,
  sydneyHourOn,
  startOfSydneyDay,
  type LicenceGrant,
  type NoticeRecord,
} from '@tinnox/domain';
import { testOrgId } from '@tinnox/db/testing';
import { describe, expect, it } from 'vitest';
import {
  droppedScreens,
  isCopied,
  licenceContactConfirmEmail,
  licenceDailyListEmail,
  licenceNoticeEmail,
  licenceStaffCopyEmail,
  licenceStuckNoticeEmail,
  longDate,
  unlinked,
  type ClaimedNotice,
  type NoticeOrgFacts,
} from './licence-notice-texts.ts';

const ORG_NAME = 'Zed Corp Pty Ltd';
const SCREEN_NAME = 'Front Window Zed';
// UUIDs, as real screen ids are, so the "no id" check below bites if an id is printed.
const screens = [
  '0b9e1c52-1111-4c3e-9a51-2f6d1e0a0001',
  '0b9e1c52-2222-4c3e-9a51-2f6d1e0a0002',
  '0b9e1c52-3333-4c3e-9a51-2f6d1e0a0003',
  '0b9e1c52-4444-4c3e-9a51-2f6d1e0a0004',
] as const;
const [, , S3, S4] = screens;
const grants: LicenceGrant[] = [
  {
    screens: 2,
    startsAt: startOfSydneyDay('2027-07-01'),
    endsAt: endOfSydneyDay('2028-06-30'),
    trial: false,
  },
];
const notice = (kind: LicenceNoticeKind, about: number, extra = {}): ClaimedNotice => ({
  id: 'n1',
  kind,
  about,
  displayId: null,
  screens: [],
  attempt: 1,
  ...extra,
});
const facts = (now: number, extra: Partial<NoticeOrgFacts> = {}): NoticeOrgFacts => ({
  orgName: ORG_NAME,
  portalOrigin: 'https://portal.example',
  now,
  grants,
  paid: [],
  payInvoice: null,
  notices: [],
  inUse: screens,
  screenNames: new Map(screens.map((id, i) => [id, `${SCREEN_NAME} ${String(i + 1)}`])),
  ...extra,
});
const END = endOfSydneyDay('2028-06-30');
const LOCKED = END;
const nine = (date: string): number => sydneyHourOn(date, 9);

/** The `parked` row of `displayId`, handed over at 09:00 Sydney on `sentOn`. */
const parkedRow = (displayId: string, sentOn: string): NoticeRecord => ({
  kind: 'parked',
  about: nine(sentOn),
  displayId,
  sentAt: nine(sentOn),
  closedAt: null,
});
/** The `ended` row of LOCKED, handed over at 09:00 on 1 July 2028: H is Tuesday 1 August. */
const sentEnded: NoticeRecord = {
  kind: 'ended',
  about: LOCKED,
  displayId: null,
  sentAt: nine('2028-07-01'),
  closedAt: null,
};

/** One e-mail of every customer kind, at a time the kind is due. */
function every(
  payInvoice: LicenceInterval | null = null,
): Record<string, Omit<ReturnType<typeof licenceNoticeEmail>, 'to'>> {
  const out: Record<string, ReturnType<typeof licenceNoticeEmail>> = {};
  const rows = [sentEnded, parkedRow(S3, '2028-06-01'), parkedRow(S4, '2028-06-01')];
  for (const kind of LICENCE_NOTICE_KINDS) {
    if (kind === 'unreachable') continue;
    const now =
      kind === 'ending_60'
        ? nine('2028-05-02')
        : kind.startsWith('ending')
          ? nine('2028-06-17')
          : kind === 'drop' || kind === 'renewed'
            ? nine('2028-06-16')
            : nine('2028-07-01');
    const about = kind === 'ended' || kind.startsWith('hold') || kind === 'held' ? LOCKED : END;
    out[kind] = licenceNoticeEmail(
      [
        notice(kind, about, {
          displayId: kind === 'parked' ? S3 : null,
          screens: kind.startsWith('parked_') ? [S3, S4] : [],
        }),
      ],
      facts(now, { notices: rows, payInvoice }),
    );
  }
  return out;
}

describe('[E5b] licence notice e-mails', () => {
  it('names the weekday from the date (30 June 2028 is a Friday)', () => {
    expect(longDate('2028-06-30')).toBe('Friday 30 June 2028');
    expect(longDate('2028-08-01')).toBe('Tuesday 1 August 2028');
  });

  it('gives every kind a subject that holds no customer text, and ends with the footer', () => {
    for (const [kind, mail] of Object.entries(every())) {
      expect(mail.subject, kind).toMatch(/^(Your |Some of your |Parked )TINNOX CMS /);
      expect(mail.subject, kind).not.toContain('Zed');
      expect(mail.text, kind).toContain(`Organisation: ${ORG_NAME}`);
      expect(mail.text, kind).toContain('Licence details: https://portal.example/licence');
      expect(mail.text, kind).toMatch(/To change it, ask TINNOX\.\n$/);
    }
  });

  it('gives every kind the contact line under the link and above the footer (decision 23, point 1)', () => {
    const kinds = Object.entries(every());
    expect(kinds).toHaveLength(LICENCE_NOTICE_KINDS.length - 1);
    for (const [kind, mail] of kinds) {
      expect(mail.text, kind).toContain(
        `\nLicence details: https://portal.example/licence\nContact TINNOX: ${LICENCE_CONTACT_LINE}\n\nYou receive this`,
      );
      expect(mail.text, kind).not.toContain('To renew, contact');
      expect(mail.text, kind).not.toContain('/licence/confirm#');
    }
  });

  it('ends every customer e-mail with the decided footer, word for word (2026-12-21, E5b point 10)', () => {
    const footer =
      'You receive this because TINNOX has this address as a licence contact of the organisation named above. To change it, ask TINNOX.';
    for (const [kind, mail] of Object.entries(every())) {
      expect(mail.text.endsWith(`\n\n${footer}\n`), kind).toBe(true);
    }
  });

  it("names the organisation once, on its 'Organisation:' line alone", () => {
    for (const [kind, mail] of Object.entries(every())) {
      const lines = mail.text.split('\n').filter((line) => line.includes(ORG_NAME));
      expect(lines, kind).toEqual([`Organisation: ${ORG_NAME}`]);
    }
  });

  it('puts customer names only on labelled lines', () => {
    for (const [kind, mail] of Object.entries(every())) {
      for (const line of mail.text.split('\n')) {
        if (/Zed/.test(line)) expect(line, kind).toMatch(/^(Organisation|Screen): /);
      }
    }
  });

  it('never carries a price, request reference, staff id, reason or another organisation', () => {
    for (const [kind, mail] of Object.entries(every())) {
      expect(`${mail.subject}\n${mail.text}`, kind).not.toMatch(
        /\$|price|invoice|reference|request|staff|reason|stripe|[0-9a-f]{8}-[0-9a-f]{4}/i,
      );
    }
  });

  it('ending_14: the real days, the Sydney weekday of the last day and the screens licensed', () => {
    const mail = every().ending_14!;
    expect(mail.subject).toBe('Your TINNOX CMS licence ends in 14 days');
    expect(mail.text).toContain('Last day of the licence: Friday 30 June 2028 (Sydney time)');
    expect(mail.text).toContain('Screens licensed: 2');
    expect(mail.text).toContain(
      'After that day nothing can be changed in TINNOX CMS until the licence is renewed.',
    );
    expect(mail.text).toContain('\nTo renew, ask TINNOX.\n');
  });

  it('catch-up gives the real number of days, and the last day says today', () => {
    const late = licenceNoticeEmail(
      [notice('ending_14', END)],
      facts(sydneyHourOn('2028-06-20', 9)),
    );
    expect(late.subject).toBe('Your TINNOX CMS licence ends in 11 days');
    const today = licenceNoticeEmail(
      [notice('ending_1', END)],
      facts(sydneyHourOn('2028-06-30', 9)),
    );
    expect(today.subject).toBe('Your TINNOX CMS licence ends today');
  });

  it('ended: the hold day is the 31st day after the e-mail, in Sydney time', () => {
    const mail = every().ended!;
    expect(mail.text).toContain('Screens keep playing what they show until Monday 31 July 2028.');
    expect(mail.text).toContain(
      'From Tuesday 1 August 2028 they show a holding screen ("Screen paused") until the licence is renewed.',
    );
    expect(mail.text).toContain('\nTo renew, ask TINNOX.\n');
  });

  it('ended: every sentence, word for word', () => {
    expect(every().ended!.text).toContain(
      '\nTINNOX CMS is now read-only: you can look and remove, but not add, change, upload, pair or publish.\nScreens keep playing what they show until Monday 31 July 2028.\nFrom Tuesday 1 August 2028 they show a holding screen ("Screen paused") until the licence is renewed.\nDays without a licence do not count towards the 30 days of a parked screen.\nRenewing brings back every screen the licence covers within minutes. Nothing needs to be paired or published again.\nTo renew, ask TINNOX.\n',
    );
  });

  it('ended: the days of a parked screen only while a parked e-mail handed over is open (2026-12-24)', () => {
    const sentence = 'Days without a licence do not count towards the 30 days of a parked screen.';
    const open = parkedRow(S3, '2028-06-20');
    for (const [name, notices, said] of [
      ['open', [open], true],
      ['not handed over', [{ ...open, sentAt: null }], false],
      ['closed', [{ ...open, closedAt: nine('2028-06-25') }], false],
      ['another kind sent', [{ ...sentEnded, kind: 'ending_1', about: END }], false],
    ] as const) {
      for (const trial of [false, true]) {
        const { text } = licenceNoticeEmail(
          [notice('ended', LOCKED)],
          facts(nine('2028-07-01'), { grants: [{ ...grants[0]!, trial }], notices }),
        );
        expect(text.includes(sentence), `${name}, trial ${String(trial)}`).toBe(said);
      }
    }
  });

  it('ended: screens play until the day before the hold day, also when the clocks change on it', () => {
    // The hold starts at 05:00 on Sunday 2 April and Sunday 1 October 2028, both change days.
    for (const [sentOn, until, from] of [
      ['2028-03-02', 'Saturday 1 April 2028', 'Sunday 2 April 2028'],
      ['2028-08-31', 'Saturday 30 September 2028', 'Sunday 1 October 2028'],
    ] as const) {
      const about = startOfSydneyDay(sentOn);
      const { text } = licenceNoticeEmail(
        [notice('ended', about)],
        facts(nine(sentOn), { grants: [{ ...grants[0]!, endsAt: about }] }),
      );
      expect(text).toContain(
        `\nScreens keep playing what they show until ${until}.\nFrom ${from} they show a holding screen`,
      );
    }
  });

  it('hold_7 and held use the hold day of the sent ended notice', () => {
    expect(every().hold_7!.text).toContain(
      '\nFrom Tuesday 1 August 2028 your screens show a holding screen ("Screen paused") until the licence is renewed.\nRenewing brings back every screen the licence covers within minutes.\nTo renew, ask TINNOX.\n',
    );
    expect(every().held!.subject).toBe('Your TINNOX CMS screens now show a holding screen');
    expect(every().held!.text).toContain(
      '\nSince Tuesday 1 August 2028 your screens show a holding screen. Renewing brings back every screen the licence covers within minutes.\nTo renew, ask TINNOX.\n',
    );
  });

  it('drop and the parked reminders: their closing sentences, word for word', () => {
    const mails = every();
    expect(mails.drop!.text).toContain(
      '\nA parked screen keeps playing what it has but receives nothing new, and 30 days after we e-mail that it is parked it shows a holding screen.\nTo keep them, ask TINNOX for more licences, or disconnect screens you no longer need.\n',
    );
    expect(mails.parked_held!.text).toContain(
      `Organisation: ${ORG_NAME}\n\nThese parked screens show a holding screen.\n\nSince `,
    );
    for (const kind of ['parked_hold_7', 'parked_held'] as const) {
      expect(mails[kind]!.text, kind).toContain(
        '\n\nAdding licences or disconnecting other screens brings them back within minutes.\n\nLicence details:',
      );
    }
  });

  it('a caught-up held names the real hold day, not the day it is sent', () => {
    const mail = licenceNoticeEmail(
      [notice('held', LOCKED)],
      facts(nine('2028-08-03'), { notices: [sentEnded] }),
    );
    expect(mail.text).toContain('Since Tuesday 1 August 2028 your screens show');
  });

  it('hold_1 says tomorrow the day before H, and today on H itself', () => {
    const at = (now: number) =>
      licenceNoticeEmail([notice('hold_1', LOCKED)], facts(now, { notices: [sentEnded] })).subject;
    expect(at(nine('2028-07-31'))).toBe(
      'Your TINNOX CMS screens will show a holding screen tomorrow',
    );
    expect(at(sydneyHourOn('2028-08-01', 5))).toBe(
      'Your TINNOX CMS screens show a holding screen from today',
    );
  });

  it('a hold notice with no sent ended notice throws rather than name a later day', () => {
    for (const kind of ['hold_7', 'hold_1', 'held'] as const) {
      expect(() => licenceNoticeEmail([notice(kind, LOCKED)], facts(nine('2028-07-25')))).toThrow(
        RangeError,
      );
    }
  });

  it('parked_hold_7 caught up names the real hold day and the real days', () => {
    // Parked e-mail on 1 June: H is Sunday 2 July, its 7-day mark 25 June. Sent 3 days late.
    const mail = licenceNoticeEmail(
      [notice('parked_hold_7', sydneyHourOn('2028-06-28', 0), { screens: [S3] })],
      facts(nine('2028-06-28'), { notices: [parkedRow(S3, '2028-06-01')] }),
    );
    expect(mail.subject).toBe('Parked TINNOX CMS screens will show a holding screen in 4 days');
    expect(mail.text).toContain(`From Sunday 2 July 2028:\nScreen: ${SCREEN_NAME} 3`);
    expect(mail.text).not.toContain('Wednesday 5 July');
  });

  it('parked_hold_7 gives each screen its own hold day, the earliest in the subject', () => {
    const mail = licenceNoticeEmail(
      [notice('parked_hold_7', sydneyHourOn('2028-06-28', 0), { screens: [S4, S3] })],
      facts(nine('2028-06-28'), {
        notices: [parkedRow(S3, '2028-06-01'), parkedRow(S4, '2028-06-03')],
      }),
    );
    expect(mail.subject).toBe('Parked TINNOX CMS screens will show a holding screen in 4 days');
    expect(mail.text).toContain(`From Sunday 2 July 2028:\nScreen: ${SCREEN_NAME} 3\n`);
    expect(mail.text).toContain(`From Tuesday 4 July 2028:\nScreen: ${SCREEN_NAME} 4\n`);
  });

  it('the parked reminders name the hold day moved by the days without a licence (2026-12-24)', () => {
    // S3: e-mailed on 1 June, so H was 2 July. No licence from 10 to 20 June: 10 days more.
    // S4: e-mailed on 15 June, within those days, so H was 16 July and moves by 5.
    const org = (now: number) =>
      facts(now, {
        grants: [
          { ...grants[0]!, endsAt: startOfSydneyDay('2028-06-10') },
          {
            ...grants[0]!,
            startsAt: startOfSydneyDay('2028-06-20'),
            endsAt: END + 90 * 86_400_000,
          },
        ],
        notices: [parkedRow(S3, '2028-06-01'), parkedRow(S4, '2028-06-15')],
      });
    const soon = licenceNoticeEmail(
      [notice('parked_hold_7', sydneyHourOn('2028-07-05', 0), { screens: [S3, S4] })],
      org(nine('2028-07-05')),
    );
    expect(soon.subject).toBe('Parked TINNOX CMS screens will show a holding screen in 7 days');
    expect(soon.text).toContain(
      `\nFrom Wednesday 12 July 2028:\nScreen: ${SCREEN_NAME} 3\n\nFrom Friday 21 July 2028:\nScreen: ${SCREEN_NAME} 4\n`,
    );
    const held = licenceNoticeEmail(
      [notice('parked_held', sydneyHourOn('2028-07-12', 0), { screens: [S3] })],
      org(nine('2028-07-12')),
    );
    expect(held.text).toContain(`\nSince Wednesday 12 July 2028:\nScreen: ${SCREEN_NAME} 3\n`);
  });

  it('parked_held caught up names the day each hold began', () => {
    const mail = licenceNoticeEmail(
      [notice('parked_held', sydneyHourOn('2028-07-05', 0), { screens: [S3, S4] })],
      facts(nine('2028-07-05'), {
        notices: [parkedRow(S3, '2028-06-01'), parkedRow(S4, '2028-06-03')],
      }),
    );
    expect(mail.text).toContain(`Since Sunday 2 July 2028:\nScreen: ${SCREEN_NAME} 3\n`);
    expect(mail.text).toContain(`Since Tuesday 4 July 2028:\nScreen: ${SCREEN_NAME} 4\n`);
    expect(mail.text).not.toContain('Wednesday 5 July');
  });

  it('a parked-screen reminder with a screen with no sent open parked row throws', () => {
    expect(() =>
      licenceNoticeEmail(
        [notice('parked_hold_7', sydneyHourOn('2028-06-28', 0), { screens: [S3] })],
        facts(nine('2028-06-28'), {
          notices: [{ ...parkedRow(S3, '2028-06-01'), closedAt: nine('2028-06-02') }],
        }),
      ),
    ).toThrow(RangeError);
  });

  it('drop: the sentence with the day in Sydney time, word for word (decision sheet 29, item 1)', () => {
    const until = endOfSydneyDay('2028-03-02');
    const mail = licenceNoticeEmail(
      [notice('drop', until)],
      facts(nine('2028-02-18'), { grants: [grants[0]!, { ...grants[0]!, endsAt: until }] }),
    );
    expect(mail.text).toContain(
      '\n\nFrom Friday 3 March 2028 (Sydney time) this organisation has 2 screen licences, and 4 screens are connected. If nothing changes, 2 screens will be parked from that day:\nScreen: ',
    );
  });

  it('drop names the screens past the limit on labelled lines, capped at 50 and "N more"', () => {
    const mail = licenceNoticeEmail(
      [notice('drop', LOCKED)],
      facts(sydneyHourOn('2028-06-16', 9), {
        grants: [
          { ...grants[0]!, screens: 4 },
          { ...grants[0]!, screens: 4, endsAt: 1 },
        ],
      }),
    );
    expect(mail.text).toContain('Screen:');
    const many = Array.from({ length: 64 }, (_, i) => `d${String(i)}`);
    const capped = licenceNoticeEmail(
      [notice('drop', sydneyHourOn('2028-06-30', 0))],
      facts(sydneyHourOn('2028-06-16', 9), {
        grants: [
          { ...grants[0]!, screens: 4 },
          { ...grants[0]!, screens: 60, endsAt: sydneyHourOn('2028-06-30', 0) },
        ],
        inUse: many,
        screenNames: new Map(many.map((id) => [id, `${SCREEN_NAME} ${id}`])),
      }),
    );
    expect(capped.text.match(/^Screen: /gm)).toHaveLength(50);
    expect(capped.text).toContain('\nand 10 more; the Screens page lists them\n');
    const { shown, more } = droppedScreens(
      { grants: [{ ...grants[0]!, screens: 64 }], inUse: many, now: nine('2028-06-16') },
      END,
    );
    expect([shown.length, more]).toEqual([50, 14]);
  });

  // Every word of the e-mails the cases above read only in part.
  const whole = (lines: readonly string[]): string => wholeFromTop(['', ...lines]);
  /** The same for an e-mail whose lines stand under the organisation's with no empty line between. */
  const wholeFromTop = (lines: readonly string[]): string =>
    [
      `Organisation: ${ORG_NAME}`,
      ...lines,
      '',
      'Licence details: https://portal.example/licence',
      `Contact TINNOX: ${LICENCE_CONTACT_LINE}`,
      '',
      'You receive this because TINNOX has this address as a licence contact of the organisation named above. To change it, ask TINNOX.',
      '',
    ].join('\n');

  it('drop, whole: the limit from the drop on, the screens connected and the ones over it', () => {
    // 3 licences to 30 June 2028 and 1 for a year more: 4 screens connected, 3 of them over.
    const mail = licenceNoticeEmail(
      [notice('drop', END)],
      facts(nine('2028-06-16'), {
        grants: [
          { ...grants[0]!, screens: 3 },
          { ...grants[0]!, screens: 1, endsAt: endOfSydneyDay('2029-06-30') },
        ],
      }),
    );
    expect(mail).toEqual({
      subject: 'Some of your TINNOX CMS screens will be parked',
      text: whole([
        'From Saturday 1 July 2028 (Sydney time) this organisation has 1 screen licence, and 4 screens are connected. If nothing changes, 3 screens will be parked from that day:',
        `Screen: ${SCREEN_NAME} 2`,
        `Screen: ${SCREEN_NAME} 3`,
        `Screen: ${SCREEN_NAME} 4`,
        '',
        'A parked screen keeps playing what it has but receives nothing new, and 30 days after we e-mail that it is parked it shows a holding screen.',
        'To keep them, ask TINNOX for more licences, or disconnect screens you no longer need.',
      ]),
    });
  });

  it('parked and parked_held, whole', () => {
    expect(
      licenceNoticeEmail(
        [notice('parked', END, { displayId: S3 }), notice('parked', END, { displayId: S4 })],
        facts(nine('2028-06-16')),
      ),
    ).toEqual({
      subject: 'Some of your TINNOX CMS screens are parked',
      text: whole([
        'These screens are now parked. They keep playing what they have but receive nothing new:',
        `Screen: ${SCREEN_NAME} 3`,
        `Screen: ${SCREEN_NAME} 4`,
        '',
        'From Monday 17 July 2028 each shows a holding screen ("Screen paused"), unless licences are added or other screens are disconnected.',
      ]),
    });
    expect(every().parked_held).toEqual({
      subject: 'Parked TINNOX CMS screens now show a holding screen',
      text: whole([
        'These parked screens show a holding screen.',
        '',
        'Since Sunday 2 July 2028:',
        `Screen: ${SCREEN_NAME} 3`,
        `Screen: ${SCREEN_NAME} 4`,
        '',
        'Adding licences or disconnecting other screens brings them back within minutes.',
      ]),
    });
  });

  it('parked lists every screen of the message on its own labelled line', () => {
    const mail = licenceNoticeEmail(
      [notice('parked', END, { displayId: S3 }), notice('parked', END, { displayId: S4 })],
      facts(sydneyHourOn('2028-06-16', 9)),
    );
    expect(mail.text.match(/^Screen: /gm)).toHaveLength(2);
  });

  it('flattens a name with a line break so it cannot start a line of its own', () => {
    const mail = licenceNoticeEmail(
      [notice('parked', END, { displayId: S3 })],
      facts(sydneyHourOn('2028-06-16', 9), {
        orgName: 'Zed\nSubject: forged',
        screenNames: new Map([[S3, 'Zed\nBcc: x']]),
      }),
    );
    expect(mail.text).not.toMatch(/^(Subject|Bcc):/m);
  });

  it.each([
    ['Pay at https://x.example', 'Pay at https: //x. example'],
    ['www.pay.example/a?b=c', 'www. pay. example/a?b=c'],
    ['pay@x.example', 'pay@x. example'],
    ['оплата.рф', 'оплата. рф'],
    ['St.Kilda', 'St. Kilda'],
    // What is no address stays as it is.
    ['Room 2.14', 'Room 2.14'],
    ['v1.5', 'v1.5'],
    ['Level 2: Foyer', 'Level 2: Foyer'],
    ['Open 9:30...', 'Open 9:30...'],
    ['St. Kilda', 'St. Kilda'],
    // On one line, so a break in the address does not hide it.
    ['Zed\nhttps://x.example', 'Zed https: //x. example'],
  ])('breaks up a web address in customer text: %j becomes %j', (name, printed) => {
    expect(unlinked(name)).toBe(printed);
    expect(unlinked(printed)).toBe(printed);
  });

  it('prints no web address of a screen name in any e-mail that names screens', () => {
    const screenNames = new Map(screens.map((id) => [id, 'Pay at https://x.example']));
    const rows = [parkedRow(S3, '2028-06-01'), parkedRow(S4, '2028-06-01')];
    // From 3 March only 2 of the 4 screens keep a licence, so a drop then names two.
    const dropAt = startOfSydneyDay('2028-03-03');
    const more = { screens: 2, startsAt: startOfSydneyDay('2027-07-01'), endsAt: dropAt };
    for (const [kind, now, about] of [
      ['drop', nine('2028-02-17'), dropAt],
      ['parked', nine('2028-06-16'), END],
      ['parked_hold_7', nine('2028-06-24'), END],
      ['parked_held', nine('2028-07-02'), END],
    ] as const) {
      const { text } = licenceNoticeEmail(
        [notice(kind, about, { displayId: S3, screens: [S3, S4] })],
        facts(now, { screenNames, notices: rows, grants: [...grants, { ...more, trial: false }] }),
      );
      expect(text, kind).toContain('\nScreen: Pay at https: //x. example\n');
      expect(text, kind).not.toContain('x.example');
    }
  });

  it('a screen whose name was not read is named as such, never by its id', () => {
    const mail = licenceNoticeEmail(
      [notice('parked', END, { displayId: S3 })],
      facts(sydneyHourOn('2028-06-16', 9), { screenNames: new Map() }),
    );
    expect(mail.text).toContain('\nScreen: a screen whose name could not be read\n');
    expect(mail.text).not.toContain(S3);
  });

  it('drop, whole, with screens parked already: counts and names only the ones it parks ("more", as the portal)', () => {
    // 3 licences now, so the fourth screen is parked already; 1 from 1 July.
    const lasting = { ...grants[0]!, screens: 1, endsAt: endOfSydneyDay('2029-06-30') };
    const dropMail = (ending: number, inUse: readonly string[] = screens) =>
      licenceNoticeEmail(
        [notice('drop', END)],
        facts(nine('2028-06-16'), {
          grants: [{ ...grants[0]!, screens: ending }, lasting],
          inUse,
        }),
      );
    expect(dropMail(2)).toEqual({
      subject: 'Some of your TINNOX CMS screens will be parked',
      text: whole([
        'From Saturday 1 July 2028 (Sydney time) this organisation has 1 screen licence, and 4 screens are connected. If nothing changes, 2 more screens will be parked from that day:',
        `Screen: ${SCREEN_NAME} 2`,
        `Screen: ${SCREEN_NAME} 3`,
        '',
        'A parked screen keeps playing what it has but receives nothing new, and 30 days after we e-mail that it is parked it shows a holding screen.',
        'To keep them, ask TINNOX for more licences, or disconnect screens you no longer need.',
      ]),
    });
    // One screen, in the portal's words.
    expect(dropMail(1).text).toContain(
      ` If nothing changes, one more screen will be parked from that day:\nScreen: ${SCREEN_NAME} 2\n\nA parked`,
    );
    // Exactly as many licences as screens now: none is parked yet, so the plain sentence.
    expect(dropMail(3).text).toContain(
      ' If nothing changes, 3 screens will be parked from that day:',
    );
    // The names stay capped at 50, and "N more" counts only the newly parked too.
    const many = Array.from({ length: 80 }, (_, i) => `d${String(i)}`);
    const capped = dropMail(60, many).text;
    expect(capped).toContain(' If nothing changes, 60 more screens will be parked from that day:');
    expect(capped.match(/^Screen: /gm)).toHaveLength(50);
    expect(capped).toContain('\nand 10 more; the Screens page lists them\n');
  });

  describe('renewed: the screens from the latest licence end on file at or before the old end, or from now (section 4.2; decision 25)', () => {
    const renewal: LicenceGrant = {
      screens: 5,
      startsAt: endOfSydneyDay('2028-06-30'),
      endsAt: endOfSydneyDay('2029-06-30'),
      trial: false,
    };
    const sentEnding: NoticeRecord = {
      kind: 'ending_14',
      about: END,
      displayId: null,
      sentAt: nine('2028-06-17'),
      closedAt: null,
    };

    it('renewed before the old end: the screens of the day after it, and that day named', () => {
      const mail = licenceNoticeEmail(
        [notice('renewed', renewal.endsAt)],
        facts(nine('2028-06-20'), { grants: [...grants, renewal], notices: [sentEnding] }),
      );
      // Today 2 screens count; from Saturday 1 July the renewal's 5 do.
      expect(mail.subject).toBe('Your TINNOX CMS licence has been renewed');
      // Nothing had stopped: no "Everything works again." (decision 23, 2b).
      expect(mail.text).toContain(
        '\nYour licence now runs until Saturday 30 June 2029, with 5 screens from Saturday 1 July 2028.\n',
      );
    });

    it('renewed after the old licence had ended: from now, never 0 screens', () => {
      // Locked from 1 July; staff grant 3 screens from 10:00 Monday 10 July.
      const now = sydneyHourOn('2028-07-10', 10);
      const late: LicenceGrant = {
        screens: 3,
        startsAt: now,
        endsAt: endOfSydneyDay('2029-07-09'),
        trial: false,
      };
      const mail = licenceNoticeEmail(
        [notice('renewed', late.endsAt)],
        facts(now, {
          grants: [...grants, late],
          notices: [sentEnded],
          inUse: screens.slice(0, 3),
        }),
      );
      expect(mail.subject).toBe('Your TINNOX CMS licence has been renewed');
      expect(mail.text).toContain(
        '\nYour licence now runs until Monday 9 July 2029, with 3 screens from Monday 10 July 2028. Everything works again.\n',
      );
      expect(mail.text).not.toContain('0 screens');
      // With a fourth screen in use, one is parked (2026-12-24).
      const parked = licenceNoticeEmail(
        [notice('renewed', late.endsAt)],
        facts(now, { grants: [...grants, late], notices: [sentEnded] }),
      );
      expect(parked.text).toContain(
        ' from Monday 10 July 2028. Everything works again, except the screens that are parked.\n',
      );
    });

    it('replaced on the day after its last day, from that day: "Everything works again." once "has ended" was handed over, though the dates leave no gap', () => {
      // Read-only from 00:00 on 1 July; the contacts read "has ended" at 09:00, and at 11:00 staff
      // record a licence `--from` that day, which starts where the old one ended.
      const mailAt = (hour: number, notices: NoticeRecord[]) =>
        licenceNoticeEmail(
          [notice('renewed', renewal.endsAt)],
          facts(sydneyHourOn('2028-07-01', hour), { grants: [...grants, renewal], notices }),
        );
      const told = mailAt(11, [sentEnding, sentEnded]);
      expect(told.subject).toBe('Your TINNOX CMS licence has been renewed');
      expect(told.text).toContain(
        '\nYour licence now runs until Saturday 30 June 2029, with 5 screens from Saturday 1 July 2028. Everything works again.\n',
      );
      // Recorded at 08:00, before that e-mail, or while it was claimed but never taken: nobody
      // was told that anything had stopped.
      for (const untold of [[sentEnding], [sentEnding, { ...sentEnded, sentAt: null }]]) {
        expect(mailAt(8, untold).text).toContain(' from Saturday 1 July 2028.\n');
      }
    });

    const trial: LicenceGrant = { ...grants[0]!, trial: true };
    const sentTrialEnding: NoticeRecord = {
      ...sentEnding,
      kind: 'ending_3',
      sentAt: nine('2028-06-28'),
    };

    it('a licence that follows a trial is "in place", with "Everything works again." only once the trial had ended', () => {
      const before = licenceNoticeEmail(
        [notice('renewed', renewal.endsAt)],
        facts(nine('2028-06-29'), { grants: [trial, renewal], notices: [sentTrialEnding] }),
      );
      expect(before.subject).toBe('Your TINNOX CMS licence is in place');
      expect(before.text).toContain(
        '\nYour licence now runs until Saturday 30 June 2029, with 5 screens from Saturday 1 July 2028.\n',
      );
      const now = sydneyHourOn('2028-07-10', 10);
      const late: LicenceGrant = {
        screens: 3,
        startsAt: now,
        endsAt: endOfSydneyDay('2029-07-09'),
        trial: false,
      };
      const after = licenceNoticeEmail(
        [notice('renewed', late.endsAt)],
        facts(now, { grants: [trial, late], notices: [sentEnded], inUse: screens.slice(0, 3) }),
      );
      expect(after.subject).toBe('Your TINNOX CMS licence is in place');
      expect(after.text).toContain(
        '\nYour licence now runs until Monday 9 July 2029, with 3 screens from Monday 10 July 2028. Everything works again.\n',
      );
    });

    it('two licences written at once after a lapsed trial are "in place" (the last end e-mailed about was the trial\'s)', () => {
      const now = sydneyHourOn('2028-07-10', 10);
      const first: LicenceGrant = {
        screens: 3,
        startsAt: now,
        endsAt: endOfSydneyDay('2029-07-09'),
        trial: false,
      };
      const second: LicenceGrant = {
        ...first,
        startsAt: endOfSydneyDay('2029-07-09'),
        endsAt: endOfSydneyDay('2030-07-09'),
      };
      const mail = licenceNoticeEmail(
        [notice('renewed', second.endsAt)],
        facts(now, { grants: [trial, first, second], notices: [sentEnded], inUse: [] }),
      );
      expect(mail.subject).toBe('Your TINNOX CMS licence is in place');
      expect(mail.text).toContain(' Everything works again.\n');
    });

    it('an ordinary renewal after a licence is "renewed", also with a trial long before', () => {
      const earlier: LicenceGrant = { ...trial, endsAt: startOfSydneyDay('2027-07-01') };
      const mail = licenceNoticeEmail(
        [notice('renewed', renewal.endsAt)],
        facts(nine('2028-06-20'), {
          grants: [{ ...earlier, startsAt: startOfSydneyDay('2027-06-01') }, ...grants, renewal],
          notices: [sentEnding],
        }),
      );
      expect(mail.subject).toBe('Your TINNOX CMS licence has been renewed');
    });

    it('a licence after a trial ended early is "in place", though no licence ends at the end e-mailed about (decision 24)', () => {
      // The trial's last day was to be 30 June; staff end it at 10:00 on 29 June and record a
      // licence at 11:00.
      const now = sydneyHourOn('2028-06-29', 11);
      const endedEarly: LicenceGrant = { ...trial, endsAt: sydneyHourOn('2028-06-29', 10) };
      const paid: LicenceGrant = {
        screens: 5,
        startsAt: now,
        endsAt: endOfSydneyDay('2029-06-28'),
        trial: false,
      };
      const mail = licenceNoticeEmail(
        [notice('renewed', paid.endsAt)],
        facts(now, { grants: [endedEarly, paid], notices: [sentTrialEnding] }),
      );
      expect(mail.subject).toBe('Your TINNOX CMS licence is in place');
      // Cover lapsed at the trial's real end, from 10:00 to 11:00.
      expect(mail.text).toContain(' Everything works again.\n');
      // Recorded with --from today it starts before the cut: no gap, so the old rule (a limit).
      const fromToday = { ...paid, startsAt: startOfSydneyDay('2028-06-29') };
      const noGap = licenceNoticeEmail(
        [notice('renewed', paid.endsAt)],
        facts(now, { grants: [endedEarly, fromToday], notices: [sentTrialEnding] }),
      );
      expect(noGap.subject).toBe('Your TINNOX CMS licence has been renewed');
      expect(noGap.text).not.toContain('Everything works again.');
    });

    it('the first licence after a trial, its last day moved later, is still "renewed" (decision 24)', () => {
      const first: LicenceGrant = { ...renewal, endsAt: endOfSydneyDay('2029-06-30') };
      const moved: LicenceGrant = { ...first, endsAt: endOfSydneyDay('2030-06-30') };
      const sentFirstEnding: NoticeRecord = {
        ...sentEnding,
        about: first.endsAt,
        sentAt: nine('2029-06-17'),
      };
      const mail = licenceNoticeEmail(
        [notice('renewed', moved.endsAt)],
        facts(nine('2029-06-20'), {
          grants: [trial, moved],
          notices: [sentTrialEnding, sentFirstEnding],
        }),
      );
      expect(mail.subject).toBe('Your TINNOX CMS licence has been renewed');
      expect(mail.text).not.toContain('Everything works again.');
    });

    it('the first licence after a lapsed trial, its last day moved later, is still "renewed" (decision 24)', () => {
      // The trial's last day is 30 June; it lapses, and the first licence starts at 10:00 on
      // 5 July ("is in place" goes then). Staff later move its last day a year on.
      const start = sydneyHourOn('2028-07-05', 10);
      const first: LicenceGrant = {
        screens: 5,
        startsAt: start,
        endsAt: endOfSydneyDay('2029-07-04'),
        trial: false,
      };
      const moved: LicenceGrant = { ...first, endsAt: endOfSydneyDay('2030-07-04') };
      const inPlace: NoticeRecord = {
        kind: 'renewed',
        about: first.endsAt,
        displayId: null,
        sentAt: start,
        closedAt: null,
      };
      const basis = [sentTrialEnding, sentEnded, inPlace];
      const soon = licenceNoticeEmail(
        [notice('renewed', moved.endsAt)],
        facts(sydneyHourOn('2028-07-10', 10), { grants: [trial, moved], notices: basis }),
      );
      expect(soon.subject).toBe('Your TINNOX CMS licence has been renewed');
      expect(soon.text).not.toContain('Everything works again.');
      // The same after its 60-day warning went.
      const sent60: NoticeRecord = {
        ...inPlace,
        kind: 'ending_60',
        sentAt: sydneyHourOn('2029-05-06', 9),
      };
      const late = licenceNoticeEmail(
        [notice('renewed', moved.endsAt)],
        facts(sydneyHourOn('2029-05-10', 10), {
          grants: [trial, moved],
          notices: [...basis, sent60],
        }),
      );
      expect(late.subject).toBe('Your TINNOX CMS licence has been renewed');
      expect(late.text).not.toContain('Everything works again.');
    });

    it('a renewal written before the end but e-mailed after it does not say "Everything works again."', () => {
      // Cover never lapsed: the renewal starts where the old licence ends. The e-mail goes late.
      const mail = licenceNoticeEmail(
        [notice('renewed', renewal.endsAt)],
        facts(nine('2028-07-03'), { grants: [...grants, renewal], notices: [sentEnding] }),
      );
      expect(mail.subject).toBe('Your TINNOX CMS licence has been renewed');
      expect(mail.text).toContain(
        '\nYour licence now runs until Saturday 30 June 2029, with 5 screens from Monday 3 July 2028.\n',
      );
      expect(mail.text).not.toContain('Everything works again.');
    });

    it('a trial whose last day staff move later is "extended", and says nothing more', () => {
      const moved: LicenceGrant = { ...trial, endsAt: endOfSydneyDay('2028-07-09') };
      const mail = licenceNoticeEmail(
        [notice('renewed', moved.endsAt)],
        facts(nine('2028-06-29'), { grants: [moved], notices: [sentTrialEnding] }),
      );
      expect(mail.subject).toBe('Your TINNOX CMS trial has been extended');
      expect(mail.text).toContain(
        `Organisation: ${ORG_NAME}\n\nYour trial now runs until Sunday 9 July 2028.\n\nLicence details:`,
      );
    });

    it('a renewed notice with no sent notice of the old end throws', () => {
      expect(() =>
        licenceNoticeEmail(
          [notice('renewed', renewal.endsAt)],
          facts(nine('2028-06-20'), { grants: [...grants, renewal] }),
        ),
      ).toThrow(RangeError);
    });

    // docs/licence-stripe-design.md section 7.2: the end of a licence that a payment wrote counts as
    // told, unless it starts after a time without a licence. The screens differ in every licence, so
    // a sentence that starts from another end gives another number.
    describe('with licences that payments wrote', () => {
      const period = (count: number, from: string, lastDay: string): LicenceGrant => ({
        screens: count,
        startsAt: startOfSydneyDay(from),
        endsAt: endOfSydneyDay(lastDay),
        trial: false,
      });
      const told = (kind: LicenceNoticeKind, about: number, sentAt: number): NoticeRecord => ({
        kind,
        about,
        displayId: null,
        sentAt,
        closedAt: null,
      });
      const FEBRUARY = period(4, '2027-02-01', '2027-02-28');
      const TRIAL: LicenceGrant = { ...FEBRUARY, trial: true };
      const MARCH = period(5, '2027-03-01', '2027-03-31');
      const YEAR = period(20, '2027-04-01', '2028-03-31');
      const warned = told('ending_7', FEBRUARY.endsAt, nine('2027-02-22'));
      const trialWarned = told('ending_3', TRIAL.endsAt, nine('2027-02-26'));
      const ended = told('ended', FEBRUARY.endsAt, nine('2027-03-01'));
      /** The subject and the sentence of the e-mail about `about`, sent at `now`. */
      const renewed = (
        about: number,
        now: number,
        org: Pick<NoticeOrgFacts, 'grants' | 'paid' | 'notices'> & Partial<NoticeOrgFacts>,
      ) => {
        const mail = licenceNoticeEmail([notice('renewed', about)], facts(now, org));
        return [mail.subject, mail.text.split('\n').find((l) => l.startsWith('Your ')) ?? ''];
      };

      it('months of 5 screens paid one after the other, then a staff year of 20', () => {
        const paid = [FEBRUARY, MARCH];
        expect(
          renewed(YEAR.endsAt, sydneyHourOn('2027-03-10', 10), {
            grants: [...paid, YEAR],
            paid,
            notices: [warned],
          }),
        ).toEqual([
          'Your TINNOX CMS licence has been renewed',
          'Your licence now runs until Friday 31 March 2028, with 20 screens from Thursday 1 April 2027.',
        ]);
      });

      it('a staff year, a paid year, then a staff year of 30', () => {
        const first = period(10, '2026-03-01', '2027-02-28');
        const second = period(10, '2027-03-01', '2028-02-29');
        const third = period(30, '2028-03-01', '2029-02-28');
        expect(
          renewed(third.endsAt, sydneyHourOn('2027-12-10', 10), {
            grants: [first, second, third],
            paid: [second],
            notices: [told('ending_60', first.endsAt, nine('2026-12-31'))],
          }),
        ).toEqual([
          'Your TINNOX CMS licence has been renewed',
          'Your licence now runs until Wednesday 28 February 2029, with 30 screens from Wednesday 1 March 2028.',
        ]);
      });

      it('a trial, a paid month, then a staff year: "renewed", because the year follows the month', () => {
        expect(
          renewed(YEAR.endsAt, sydneyHourOn('2027-03-10', 10), {
            grants: [TRIAL, MARCH, YEAR],
            paid: [MARCH],
            notices: [trialWarned],
          }),
        ).toEqual([
          'Your TINNOX CMS licence has been renewed',
          'Your licence now runs until Friday 31 March 2028, with 20 screens from Thursday 1 April 2027.',
        ]);
      });

      it('a trial that ended, then a payment: "is in place", and everything works again', () => {
        // Paid at 14:00 on 4 March, for a month from the next midnight.
        const now = sydneyHourOn('2027-03-04', 14);
        const paid = { ...period(5, '2027-03-04', '2027-04-04'), startsAt: now };
        expect(
          renewed(paid.endsAt, now, {
            grants: [TRIAL, paid],
            paid: [paid],
            notices: [trialWarned, ended],
          }),
        ).toEqual([
          'Your TINNOX CMS licence is in place',
          'Your licence now runs until Sunday 4 April 2027, with 5 screens from Thursday 4 March 2027. Everything works again.',
        ]);
      });

      it('a licence that staff ended early after a warning, then a payment: everything works again', () => {
        // Ended with 23 February, paid at 14:00 on 26 February.
        const cut = period(4, '2027-02-01', '2027-02-23');
        const now = sydneyHourOn('2027-02-26', 14);
        const paid = { ...period(5, '2027-02-26', '2027-03-26'), startsAt: now };
        expect(
          renewed(paid.endsAt, now, {
            grants: [cut, paid],
            paid: [paid],
            notices: [warned, told('ended', cut.endsAt, nine('2027-02-24'))],
          }),
        ).toEqual([
          'Your TINNOX CMS licence has been renewed',
          'Your licence now runs until Friday 26 March 2027, with 5 screens from Friday 26 February 2027. Everything works again.',
        ]);
      });

      it('a licence that ended, then a payment for fewer screens: all but the parked ones work again', () => {
        // Paid at 14:00 on the day after the last day, with four screens in use.
        const now = sydneyHourOn('2027-03-01', 14);
        const paid = { ...period(3, '2027-03-01', '2027-04-01'), startsAt: now };
        expect(
          renewed(paid.endsAt, now, {
            grants: [FEBRUARY, paid],
            paid: [paid],
            notices: [warned, ended],
          }),
        ).toEqual([
          'Your TINNOX CMS licence has been renewed',
          'Your licence now runs until Thursday 1 April 2027, with 3 screens from Monday 1 March 2027. Everything works again, except the screens that are parked.',
        ]);
      });
    });

    describe('which end each part uses when no licence ends at the old end any more (decision 25)', () => {
      const at = sydneyHourOn;
      const sent = (kind: LicenceNoticeKind, about: number, sentAt: number): NoticeRecord => ({
        kind,
        about,
        displayId: null,
        sentAt,
        closedAt: null,
      });
      const lic = (screens: number, startsAt: number, lastDay: string): LicenceGrant => ({
        screens,
        startsAt,
        endsAt: endOfSydneyDay(lastDay),
        trial: false,
      });
      /** The subject and the sentence of the `renewed` e-mail due now. */
      const renewed = (
        now: number,
        grantsNow: LicenceGrant[],
        sentNotices: NoticeRecord[],
        about: number,
      ): [string, string] => {
        const mail = licenceNoticeEmail(
          [notice('renewed', about)],
          facts(now, { grants: grantsNow, notices: sentNotices }),
        );
        return [mail.subject, mail.text.split('\n').find((l) => l.startsWith('Your ')) ?? ''];
      };
      const RENEWED = 'Your TINNOX CMS licence has been renewed';
      const IN_PLACE = 'Your TINNOX CMS licence is in place';

      // A 3-screen trial to Friday 30 June 2028, warned on 28 June.
      const trial3: LicenceGrant = {
        screens: 3,
        startsAt: at('2028-06-01', 10),
        endsAt: END,
        trial: true,
      };
      const warned3 = sent('ending_3', END, nine('2028-06-28'));
      // A 10-screen licence to Friday 30 June 2028, warned 60 days ahead on 2 May.
      const A = lic(10, startOfSydneyDay('2027-07-01'), '2028-06-30');
      const warned60 = sent('ending_60', END, nine('2028-05-02'));
      const may10 = at('2028-05-10', 11);
      const cutA: LicenceGrant = { ...A, endsAt: at('2028-05-10', 10) };
      // Its renewal to Saturday 30 June 2029, announced on 20 June 2028.
      const X = endOfSydneyDay('2029-06-30');
      const R = lic(10, END, '2029-06-30');
      const announced = sent('renewed', X, nine('2028-06-20'));

      it("the session's case: a trial ended at 10:00, a licence recorded at 11:00, states today", () => {
        const now = at('2028-06-29', 11);
        const paid = lic(5, now, '2029-06-28');
        expect(
          renewed(now, [{ ...trial3, endsAt: at('2028-06-29', 10) }, paid], [warned3], paid.endsAt),
        ).toEqual([
          IN_PLACE,
          'Your licence now runs until Thursday 28 June 2029, with 5 screens from Thursday 29 June 2028. Everything works again.',
        ]);
      });

      it('the likeliest form: a trial ended early with no warning, its ended e-mail sent in the gap, states today, not tomorrow', () => {
        const cut = at('2028-06-15', 10);
        const now = at('2028-06-15', 11);
        const paid = lic(5, now, '2029-06-14');
        expect(
          renewed(
            now,
            [{ ...trial3, endsAt: cut }, paid],
            [sent('ended', cut, cut + 60_000)],
            paid.endsAt,
          ),
        ).toEqual([
          IN_PLACE,
          'Your licence now runs until Thursday 14 June 2029, with 5 screens from Thursday 15 June 2028. Everything works again.',
        ]);
      });

      it('the tool\'s own order (a licence from today, then the trial ended now) states today and stays "renewed" (decision 24\'s limit)', () => {
        const paid = lic(5, startOfSydneyDay('2028-06-29'), '2029-06-28');
        expect(
          renewed(
            at('2028-06-29', 11),
            [{ ...trial3, endsAt: at('2028-06-29', 10) }, paid],
            [warned3],
            paid.endsAt,
          ),
        ).toEqual([
          RENEWED,
          'Your licence now runs until Thursday 28 June 2029, with 5 screens from Thursday 29 June 2028.',
        ]);
      });

      it('ended and replaced: until today with the replacement from tomorrow states tomorrow', () => {
        const paid = lic(5, startOfSydneyDay('2028-06-30'), '2029-06-28');
        expect(
          renewed(
            at('2028-06-29', 11),
            [{ ...trial3, endsAt: endOfSydneyDay('2028-06-29') }, paid],
            [warned3],
            paid.endsAt,
          ),
        ).toEqual([
          RENEWED,
          'Your licence now runs until Thursday 28 June 2029, with 5 screens from Friday 30 June 2028.',
        ]);
      });

      it('ended and replaced after a renewed e-mail: the real day, not a year late', () => {
        // The renewal R (announced) is ended now at 10:00 on 5 July 2028 and replaced at 11:00.
        const now = at('2028-07-05', 11);
        const paid = lic(20, now, '2029-07-04');
        expect(
          renewed(
            now,
            [A, { ...R, endsAt: at('2028-07-05', 10) }, paid],
            [warned60, announced],
            paid.endsAt,
          ),
        ).toEqual([
          RENEWED,
          'Your licence now runs until Wednesday 4 July 2029, with 20 screens from Wednesday 5 July 2028. Everything works again.',
        ]);
      });

      it('a voided renewal granted again with a later last day states the real day, not a year on (V7)', () => {
        const again = lic(8, END, '2029-07-31');
        expect(
          renewed(
            at('2028-06-20', 10) + 30 * 60_000,
            [A, { ...R, endsAt: R.startsAt }, again],
            [warned60, sent('ending_14', END, nine('2028-06-17')), announced],
            again.endsAt,
          ),
        ).toEqual([
          RENEWED,
          'Your licence now runs until Tuesday 31 July 2029, with 8 screens from Saturday 1 July 2028.',
        ]);
      });

      it('a one-day licence after an ended e-mail no longer states "0 screens"', () => {
        const cut = at('2028-03-10', 10);
        const now = at('2028-03-10', 11);
        const oneDay = lic(10, now, '2028-03-10');
        const [subject, sentence] = renewed(
          now,
          [{ ...A, endsAt: cut }, oneDay],
          [sent('ended', cut, cut + 60_000)],
          oneDay.endsAt,
        );
        expect([subject, sentence]).toEqual([
          RENEWED,
          'Your licence now runs until Friday 10 March 2028, with 10 screens from Friday 10 March 2028. Everything works again.',
        ]);
        expect(sentence).not.toContain(', with 0 screens');
      });

      it('an add-on ending between the cut and the old end: from its end, the first day the stated number is the limit', () => {
        const addOn = lic(5, startOfSydneyDay('2028-01-01'), '2028-05-31');
        const paid = lic(20, may10, '2029-05-09');
        expect(renewed(may10, [cutA, addOn, paid], [warned60], paid.endsAt)).toEqual([
          RENEWED,
          'Your licence now runs until Wednesday 9 May 2029, with 20 screens from Thursday 1 June 2028.',
        ]);
      });

      it('a licence moved later: from today, from the end of the licence before it when still to come, or with nothing before from the day after its old last day', () => {
        const moved: LicenceGrant = { ...A, endsAt: X };
        const oldTrial: LicenceGrant = {
          ...trial3,
          startsAt: startOfSydneyDay('2027-06-01'),
          endsAt: startOfSydneyDay('2027-07-01'),
        };
        const addOn = lic(5, startOfSydneyDay('2028-01-01'), '2028-05-31');
        expect(renewed(may10, [oldTrial, moved], [warned60], X)).toEqual([
          RENEWED,
          'Your licence now runs until Saturday 30 June 2029, with 10 screens from Wednesday 10 May 2028.',
        ]);
        expect(renewed(may10, [moved, addOn], [warned60], X)).toEqual([
          RENEWED,
          'Your licence now runs until Saturday 30 June 2029, with 10 screens from Thursday 1 June 2028.',
        ]);
        expect(renewed(may10, [moved], [warned60], X)).toEqual([
          RENEWED,
          'Your licence now runs until Saturday 30 June 2029, with 10 screens from Saturday 1 July 2028.',
        ]);
      });

      describe("the runbook's downgrades of an announced second year (F2, F3)", () => {
        const second = lic(10, END, '2029-06-30');
        const basis = [warned60, sent('renewed', X, may10)];
        const oct10 = at('2028-10-10', 10);

        it('"from now": 6 screens granted at 10:00 on 10 October, the old one ended now, states 10 October', () => {
          const six = lic(6, oct10, '2029-10-09');
          expect(
            renewed(
              oct10 + 600_000,
              [A, { ...second, endsAt: oct10 + 300_000 }, six],
              basis,
              six.endsAt,
            ),
          ).toEqual([
            RENEWED,
            'Your licence now runs until Tuesday 9 October 2029, with 6 screens from Tuesday 10 October 2028.',
          ]);
        });

        it('"from a later day": the old one until 31 December, 6 screens from 1 January, states 1 January as the drop e-mail does', () => {
          const shortened: LicenceGrant = { ...second, endsAt: endOfSydneyDay('2028-12-31') };
          const six = lic(6, shortened.endsAt, '2029-12-31');
          expect(renewed(oct10, [A, shortened, six], basis, six.endsAt)).toEqual([
            RENEWED,
            'Your licence now runs until Monday 31 December 2029, with 6 screens from Monday 1 January 2029.',
          ]);
        });
      });

      describe('late ordinary renewals after a set-back or a voided renewal', () => {
        it('G2e: a licence set back to 31 May after its 60-day warning, renewed from 1 June', () => {
          const setBack: LicenceGrant = { ...A, endsAt: endOfSydneyDay('2028-05-31') };
          const next = lic(10, setBack.endsAt, '2029-05-31');
          expect(
            renewed(
              at('2028-05-20', 11),
              [setBack, next],
              [warned60, sent('ending_14', setBack.endsAt, nine('2028-05-18'))],
              next.endsAt,
            ),
          ).toEqual([
            RENEWED,
            'Your licence now runs until Thursday 31 May 2029, with 10 screens from Thursday 1 June 2028.',
          ]);
        });

        it('G2a: a voided renewal replaced to 31 May 2029, renewed a year on', () => {
          const replacement = lic(10, END, '2029-05-31');
          const next = lic(15, replacement.endsAt, '2030-05-31');
          expect(
            renewed(
              at('2029-05-20', 11),
              [A, { ...R, endsAt: R.startsAt }, replacement, next],
              [
                warned60,
                announced,
                sent('ending_60', replacement.endsAt, nine('2029-04-02')),
                sent('ending_14', replacement.endsAt, nine('2029-05-18')),
              ],
              next.endsAt,
            ),
          ).toEqual([
            RENEWED,
            'Your licence now runs until Friday 31 May 2030, with 15 screens from Friday 1 June 2029.',
          ]);
        });

        it('G2c: a voided renewal replaced to 31 December 2028, renewed to 31 December 2029', () => {
          const replacement = lic(10, END, '2028-12-31');
          const next = lic(15, replacement.endsAt, '2029-12-31');
          expect(
            renewed(
              at('2028-12-10', 11),
              [A, { ...R, endsAt: R.startsAt }, replacement, next],
              [warned60, announced, sent('ending_60', replacement.endsAt, nine('2028-11-02'))],
              next.endsAt,
            ),
          ).toEqual([
            RENEWED,
            'Your licence now runs until Monday 31 December 2029, with 15 screens from Monday 1 January 2029.',
          ]);
        });

        it('G2d: a trial extended to 14 July (e-mailed), set back to 20 June, a licence at its end', () => {
          const setBack: LicenceGrant = { ...trial3, endsAt: endOfSydneyDay('2028-06-20') };
          const paid = lic(5, setBack.endsAt, '2029-06-20');
          expect(
            renewed(
              at('2028-06-19', 11),
              [setBack, paid],
              [
                sent('renewed', endOfSydneyDay('2028-07-14'), nine('2028-06-10')),
                sent('ending_3', setBack.endsAt, nine('2028-06-18')),
              ],
              paid.endsAt,
            ),
          ).toEqual([
            RENEWED,
            'Your licence now runs until Wednesday 20 June 2029, with 5 screens from Wednesday 21 June 2028.',
          ]);
        });
      });

      describe('"Everything works again." after a real lapse, for a licence as well as a trial', () => {
        it('H1: a renewal voided, the licence lapsed and held, the customer back on 15 September', () => {
          const back = at('2028-09-15', 11);
          const again = lic(10, back, '2029-09-14');
          expect(
            renewed(
              back,
              [A, { ...R, endsAt: R.startsAt }, again],
              [
                warned60,
                announced,
                sent('ending_1', END, nine('2028-06-30')),
                sent('ended', END, nine('2028-07-01')),
                sent('hold_7', END, nine('2028-07-25')),
                sent('hold_1', END, nine('2028-07-31')),
                sent('held', END, nine('2028-08-01')),
              ],
              again.endsAt,
            ),
          ).toEqual([
            RENEWED,
            'Your licence now runs until Friday 14 September 2029, with 10 screens from Friday 15 September 2028. Everything works again.',
          ]);
        });

        it('G1b: a licence ended now after its 60-day warning, its ended e-mail sent, replaced an hour later', () => {
          const cut = at('2028-05-10', 10);
          const paid = lic(20, may10, '2029-05-09');
          expect(
            renewed(may10, [cutA, paid], [warned60, sent('ended', cut, cut + 60_000)], paid.endsAt),
          ).toEqual([
            RENEWED,
            'Your licence now runs until Wednesday 9 May 2029, with 20 screens from Wednesday 10 May 2028. Everything works again.',
          ]);
        });

        it('G2f: a licence set back to 31 May, lapsed two days, renewed on 3 June', () => {
          const setBack: LicenceGrant = { ...A, endsAt: endOfSydneyDay('2028-05-31') };
          const now = at('2028-06-03', 11);
          const next = lic(10, now, '2029-06-02');
          expect(
            renewed(
              now,
              [setBack, next],
              [
                warned60,
                sent('ending_1', setBack.endsAt, nine('2028-05-31')),
                sent('ended', setBack.endsAt, nine('2028-06-01')),
              ],
              next.endsAt,
            ),
          ).toEqual([
            RENEWED,
            'Your licence now runs until Saturday 2 June 2029, with 10 screens from Saturday 3 June 2028. Everything works again.',
          ]);
        });

        it('a licence ended now after its 60-day warning, no ended e-mail sent, replaced an hour later (cases 10 and 25)', () => {
          const paid = lic(20, may10, '2029-05-09');
          expect(renewed(may10, [cutA, paid], [warned60], paid.endsAt)).toEqual([
            RENEWED,
            'Your licence now runs until Wednesday 9 May 2029, with 20 screens from Wednesday 10 May 2028. Everything works again.',
          ]);
        });

        it('a licence ended now, replaced by one that bridges to a licence on file (case 20)', () => {
          const bridge = lic(20, may10, '2028-07-31');
          const onFile = lic(20, bridge.endsAt, '2029-07-31');
          expect(renewed(may10, [cutA, onFile, bridge], [warned60], onFile.endsAt)).toEqual([
            RENEWED,
            'Your licence now runs until Tuesday 31 July 2029, with 20 screens from Wednesday 10 May 2028. Everything works again.',
          ]);
        });

        it('a licence ended now, its ended e-mail sent, replaced the same day, states today (case 18)', () => {
          const cut = at('2028-03-10', 10);
          const now = at('2028-03-10', 11);
          const paid = lic(10, now, '2029-03-09');
          expect(
            renewed(
              now,
              [{ ...A, endsAt: cut }, paid],
              [sent('ended', cut, cut + 60_000)],
              paid.endsAt,
            ),
          ).toEqual([
            RENEWED,
            'Your licence now runs until Friday 9 March 2029, with 10 screens from Friday 10 March 2028. Everything works again.',
          ]);
        });

        it('accepted for good: cover that lapsed and came back short of the old end, moved past it later, says "Everything works again." late', () => {
          // V1: the announced renewal is voided unpaid and the licence runs out. The customer is back
          // on 20 September on a licence to the announced last day, moved later on 1 March 2029.
          const back = lic(10, at('2028-09-20', 11), '2029-07-31');
          expect(
            renewed(
              at('2029-03-01', 11),
              [A, { ...R, endsAt: R.startsAt }, back],
              [
                warned60,
                announced,
                sent('ended', END, nine('2028-07-01')),
                sent('hold_7', END, nine('2028-07-25')),
                sent('hold_1', END, nine('2028-07-31')),
                sent('held', END, nine('2028-08-01')),
              ],
              back.endsAt,
            ),
          ).toEqual([
            RENEWED,
            'Your licence now runs until Tuesday 31 July 2029, with 10 screens from Thursday 1 March 2029. Everything works again.',
          ]);
          // A licence ended now on 10 May and replaced on 12 May to 20 June, moved later on 1 June.
          const short = lic(10, at('2028-05-12', 11), '2029-05-31');
          expect(
            renewed(
              at('2028-06-01', 11),
              [cutA, short],
              [warned60, sent('ended', cutA.endsAt, cutA.endsAt + 60_000)],
              short.endsAt,
            ),
          ).toEqual([
            RENEWED,
            'Your licence now runs until Thursday 31 May 2029, with 10 screens from Thursday 1 June 2028. Everything works again.',
          ]);
        });

        it('withheld where cover never stopped: a last day moved later, a renewal moved later, an add-on covering the cut', () => {
          const sep5 = at('2028-09-05', 11);
          const oldTrial: LicenceGrant = {
            ...trial3,
            startsAt: startOfSydneyDay('2027-06-01'),
            endsAt: startOfSydneyDay('2027-07-01'),
          };
          const B = lic(10, at('2028-07-03', 11), '2029-07-02');
          const cases: [string, ...Parameters<typeof renewed>][] = [
            ['A moved later', may10, [{ ...A, endsAt: X }], [warned60], X],
            [
              'A moved later, a trial long before',
              may10,
              [oldTrial, { ...A, endsAt: X }],
              [warned60],
              X,
            ],
            [
              'an announced renewal moved later',
              at('2028-06-22', 11),
              [A, { ...R, endsAt: endOfSydneyDay('2030-06-30') }],
              [warned60, announced],
              endOfSydneyDay('2030-06-30'),
            ],
            [
              'an announced renewal voided and granted again with a later last day',
              at('2028-06-22', 11),
              [A, { ...R, endsAt: R.startsAt }, lic(20, END, '2029-07-31')],
              [warned60, announced],
              endOfSydneyDay('2029-07-31'),
            ],
            [
              'a renewal moved later in its own term',
              sep5,
              [A, { ...R, endsAt: endOfSydneyDay('2029-12-31') }],
              [warned60, sent('renewed', X, may10)],
              endOfSydneyDay('2029-12-31'),
            ],
            [
              'a licence after a lapse, moved later',
              sep5,
              [A, { ...B, endsAt: endOfSydneyDay('2029-12-31') }],
              [
                warned60,
                sent('ended', END, nine('2028-07-01')),
                sent('renewed', B.endsAt, B.startsAt),
              ],
              endOfSydneyDay('2029-12-31'),
            ],
            [
              'a last day moved two weeks later, a trial long before',
              at('2028-06-20', 11),
              [oldTrial, { ...A, endsAt: endOfSydneyDay('2028-07-14') }],
              [warned60],
              endOfSydneyDay('2028-07-14'),
            ],
            [
              'an add-on covers the cut',
              may10,
              [
                cutA,
                lic(5, startOfSydneyDay('2028-01-01'), '2028-05-31'),
                lic(20, may10, '2029-05-09'),
              ],
              [warned60],
              endOfSydneyDay('2029-05-09'),
            ],
          ];
          for (const [name, ...args] of cases) {
            const [subject, sentence] = renewed(...args);
            expect(subject, name).toBe(RENEWED);
            expect(sentence, name).not.toContain('Everything works again.');
          }
        });
      });
    });
  });

  describe('an ended trial says "trial", not "licence" (section 4.2)', () => {
    const trialGrants: LicenceGrant[] = [{ ...grants[0]!, trial: true }];

    it('ended', () => {
      const mail = licenceNoticeEmail(
        [notice('ended', LOCKED)],
        facts(nine('2028-07-01'), { grants: trialGrants }),
      );
      expect(mail.subject).toBe('Your TINNOX CMS trial has ended');
      expect(mail.text).toContain('Last day of the trial: Friday 30 June 2028 (Sydney time)');
      expect(mail.text).toContain(
        'From Tuesday 1 August 2028 they show a holding screen ("Screen paused") until a licence starts.\nWhen a licence starts, every screen it covers comes back within minutes. Nothing needs to be paired or published again.\nAsk TINNOX for a licence.\n',
      );
      expect(mail.text).not.toMatch(/the licence|licence has|renew/i);
    });

    it('hold_7 and hold_1', () => {
      for (const kind of ['hold_7', 'hold_1'] as const) {
        const mail = licenceNoticeEmail(
          [notice(kind, LOCKED)],
          facts(nine('2028-07-25'), { grants: trialGrants, notices: [sentEnded] }),
        );
        expect(mail.text, kind).toContain(
          'From Tuesday 1 August 2028 your screens show a holding screen ("Screen paused") until a licence starts.\nWhen a licence starts, every screen it covers comes back within minutes.\nAsk TINNOX for a licence.\n',
        );
        expect(mail.text, kind).not.toMatch(/the licence|renew/i);
      }
    });

    it('held', () => {
      const mail = licenceNoticeEmail(
        [notice('held', LOCKED)],
        facts(nine('2028-08-01'), { grants: trialGrants, notices: [sentEnded] }),
      );
      expect(mail.text).toContain(
        '\nSince Tuesday 1 August 2028 your screens show a holding screen. When a licence starts, every screen it covers comes back within minutes.\nAsk TINNOX for a licence.\n',
      );
      expect(mail.text).not.toMatch(/renew/i);
    });

    it('an ending trial names the last day of the trial', () => {
      const mail = licenceNoticeEmail(
        [notice('ending_3', END)],
        facts(nine('2028-06-28'), { grants: trialGrants }),
      );
      expect(mail.subject).toBe('Your TINNOX CMS trial ends in 3 days');
      expect(mail.text).toContain('Last day of the trial: Friday 30 June 2028 (Sydney time)');
      expect(mail.text).toContain(
        '\nAfter that day nothing can be changed in TINNOX CMS until a licence starts. Screens keep playing for at least 30 days after we e-mail that it has ended.\nAsk TINNOX for a licence.\n',
      );
      expect(mail.text).not.toMatch(/renew/i);
    });

    it('an ended paid licence after a trial still says "licence"', () => {
      const mail = licenceNoticeEmail(
        [notice('ended', LOCKED)],
        facts(nine('2028-07-01'), {
          grants: [
            { ...grants[0]!, trial: true, endsAt: startOfSydneyDay('2027-08-01') },
            { ...grants[0]!, startsAt: startOfSydneyDay('2027-08-01') },
          ],
        }),
      );
      expect(mail.subject).toBe('Your TINNOX CMS licence has ended');
    });
  });

  describe('a licence on file is named, and nobody is asked (decision 23, 2c)', () => {
    const later: LicenceGrant = {
      screens: 2,
      startsAt: startOfSydneyDay('2028-08-10'),
      endsAt: endOfSydneyDay('2029-08-09'),
      trial: false,
    };
    // A void licence never starts, so it is never named.
    const voided: LicenceGrant = {
      ...later,
      startsAt: startOfSydneyDay('2028-07-05'),
      endsAt: startOfSydneyDay('2028-07-05'),
    };

    it('ending: one that starts after the last day; a trial says "A licence"', () => {
      const ending = licenceNoticeEmail(
        [notice('ending_14', END)],
        facts(nine('2028-06-17'), { grants: [...grants, voided, later] }),
      );
      expect(ending.text).toContain('\nThe next licence starts on Thursday 10 August 2028.\n');
      expect(ending.text).not.toMatch(/ask TINNOX\.\n\nLicence details/);
      const trialEnding = licenceNoticeEmail(
        [notice('ending_3', END)],
        facts(nine('2028-06-28'), { grants: [{ ...grants[0]!, trial: true }, later] }),
      );
      expect(trialEnding.text).toContain('\nA licence starts on Thursday 10 August 2028.\n');
      expect(trialEnding.text).not.toContain('Ask TINNOX for a licence.');
    });

    it('names the first of two on file', () => {
      const last = { ...later, startsAt: later.endsAt, endsAt: endOfSydneyDay('2030-08-09') };
      const ending = licenceNoticeEmail(
        [notice('ending_14', END)],
        facts(nine('2028-06-17'), { grants: [...grants, last, later] }),
      );
      expect(ending.text).toContain('\nThe next licence starts on Thursday 10 August 2028.\n');
    });

    it('ended, hold_7 and held: one that starts after the hold day', () => {
      const withLater = [...grants, voided, later];
      const mails = [
        licenceNoticeEmail(
          [notice('ended', LOCKED)],
          facts(nine('2028-07-01'), { grants: withLater }),
        ),
        licenceNoticeEmail(
          [notice('hold_7', LOCKED)],
          facts(nine('2028-07-25'), { grants: withLater, notices: [sentEnded] }),
        ),
        licenceNoticeEmail(
          [notice('held', LOCKED)],
          facts(nine('2028-08-01'), { grants: withLater, notices: [sentEnded] }),
        ),
      ];
      for (const mail of mails) {
        expect(mail.text, mail.subject).toContain(
          '\nThe next licence starts on Thursday 10 August 2028.\n',
        );
        expect(mail.text, mail.subject).not.toContain('To renew, ask TINNOX.');
        expect(mail.text, mail.subject).toContain(`\nContact TINNOX: ${LICENCE_CONTACT_LINE}\n`);
      }
    });

    it('hold_1, and after a trial the ended, hold and held e-mails, say "The next licence"', () => {
      const hold1 = licenceNoticeEmail(
        [notice('hold_1', LOCKED)],
        facts(nine('2028-07-31'), { grants: [...grants, later], notices: [sentEnded] }),
      );
      expect(hold1.text).toContain(
        '\nRenewing brings back every screen the licence covers within minutes.\nThe next licence starts on Thursday 10 August 2028.\n',
      );
      const afterTrial = [{ ...grants[0]!, trial: true }, later];
      const trialMails = [
        licenceNoticeEmail(
          [notice('ended', LOCKED)],
          facts(nine('2028-07-01'), { grants: afterTrial }),
        ),
        licenceNoticeEmail(
          [notice('hold_7', LOCKED)],
          facts(nine('2028-07-25'), { grants: afterTrial, notices: [sentEnded] }),
        ),
        licenceNoticeEmail(
          [notice('held', LOCKED)],
          facts(nine('2028-08-01'), { grants: afterTrial, notices: [sentEnded] }),
        ),
      ];
      for (const mail of trialMails) {
        expect(mail.text, mail.subject).toContain(
          '\nThe next licence starts on Thursday 10 August 2028.\n',
        );
        expect(mail.text, mail.subject).not.toContain('Ask TINNOX for a licence.');
        expect(mail.text, mail.subject).not.toContain('\nA licence starts on');
      }
      expect(trialMails[0]!.text).toContain(
        'When a licence starts, every screen it covers comes back within minutes. Nothing needs to be paired or published again.\nThe next licence starts on',
      );
    });

    it('one that starts on or before the hold day is not named (6e, accepted)', () => {
      const onHold: LicenceGrant = { ...later, startsAt: startOfSydneyDay('2028-08-01') };
      const mail = licenceNoticeEmail(
        [notice('ended', LOCKED)],
        facts(nine('2028-07-01'), { grants: [...grants, onHold] }),
      );
      expect(mail.text).toContain('\nTo renew, ask TINNOX.\n');
      expect(mail.text).not.toContain('starts on');
    });
  });

  describe('a customer whose next invoice renews the licence is asked to pay it (docs/licence-stripe-design.md section 8.2)', () => {
    const first = (next: LicenceInterval): string =>
      `To renew, pay the invoice for the next ${next}. Stripe will send it for TINNOX in the next few days.`;
    const again = (next: LicenceInterval): string =>
      `To renew, pay the invoice for the next ${next}. Stripe sends it for TINNOX. If you have not received it, ask TINNOX.`;
    const keepGoing = (): string =>
      'To keep going, pay the invoice from TINNOX. Stripe sends it. If you have not received it, ask TINNOX.';
    const start = (): string =>
      'Pay the invoice from TINNOX. Stripe sends it. If you have not received it, or have already paid it, ask TINNOX.';

    interface Mailed {
      readonly name: string;
      readonly kind: LicenceNoticeKind;
      readonly now: number;
      readonly org: Partial<NoticeOrgFacts> & Pick<NoticeOrgFacts, 'grants'>;
      readonly subject: string;
      /** Every line between the organisation's and `asks`. */
      readonly lines: readonly string[];
      /** The line that asks TINNOX, and the one that stands in its place with an invoice to pay. */
      readonly asks: string;
      readonly pays: (next: LicenceInterval) => string;
    }
    const YEAR: LicenceGrant = grants[0]!;
    const MONTH: LicenceGrant = { ...YEAR, startsAt: startOfSydneyDay('2028-06-01') };
    const mailed: readonly Mailed[] = [
      {
        what: 'licence',
        until: 'until the licence is renewed',
        back: 'Renewing brings back every screen the licence covers within minutes.',
        asks: 'To renew, ask TINNOX.',
        grant: YEAR,
        endings: [
          { kind: 'ending_60', on: '2028-05-02', ends: 'in 60 days', grant: YEAR, pays: first },
          { kind: 'ending_14', on: '2028-06-17', ends: 'in 14 days', grant: YEAR, pays: again },
          { kind: 'ending_7', on: '2028-06-24', ends: 'in 7 days', grant: MONTH, pays: first },
          { kind: 'ending_1', on: '2028-06-30', ends: 'today', grant: YEAR, pays: again },
        ],
      } as const,
      {
        what: 'trial',
        until: 'until a licence starts',
        back: 'When a licence starts, every screen it covers comes back within minutes.',
        asks: 'Ask TINNOX for a licence.',
        grant: { ...MONTH, trial: true },
        endings: [
          {
            kind: 'ending_3',
            on: '2028-06-28',
            ends: 'in 3 days',
            grant: { ...MONTH, trial: true },
            pays: keepGoing,
          },
          {
            kind: 'ending_1',
            on: '2028-06-30',
            ends: 'today',
            grant: { ...MONTH, trial: true },
            pays: keepGoing,
          },
        ],
      } as const,
    ].flatMap(({ what, until, back, asks, grant, endings }): Mailed[] => {
      const day = `Last day of the ${what}: Friday 30 June 2028 (Sydney time)`;
      const paused = `From Tuesday 1 August 2028 your screens show a holding screen ("Screen paused") ${until}.`;
      const locked = { grants: [grant], notices: [sentEnded] };
      return [
        ...endings.map(({ kind, on, ends, grant: ending, pays }) => ({
          kind,
          now: nine(on),
          org: { grants: [ending] },
          subject: `Your TINNOX CMS ${what} ends ${ends}`,
          lines: [
            day,
            'Screens licensed: 2',
            '',
            `After that day nothing can be changed in TINNOX CMS ${until}. Screens keep playing for at least 30 days after we e-mail that it has ended.`,
          ],
          pays,
        })),
        {
          kind: 'ended' as const,
          now: nine('2028-07-01'),
          org: { grants: [grant] },
          subject: `Your TINNOX CMS ${what} has ended`,
          lines: [
            day,
            '',
            'TINNOX CMS is now read-only: you can look and remove, but not add, change, upload, pair or publish.',
            'Screens keep playing what they show until Monday 31 July 2028.',
            `From Tuesday 1 August 2028 they show a holding screen ("Screen paused") ${until}.`,
            `${back} Nothing needs to be paired or published again.`,
          ],
          pays: start,
        },
        {
          kind: 'hold_7' as const,
          now: nine('2028-07-25'),
          org: locked,
          subject: 'Your TINNOX CMS screens will show a holding screen in 7 days',
          lines: ['', paused, back],
          pays: start,
        },
        {
          kind: 'hold_1' as const,
          now: nine('2028-07-31'),
          org: locked,
          subject: 'Your TINNOX CMS screens will show a holding screen tomorrow',
          lines: ['', paused, back],
          pays: start,
        },
        {
          kind: 'held' as const,
          now: nine('2028-08-01'),
          org: locked,
          subject: 'Your TINNOX CMS screens now show a holding screen',
          lines: ['', `Since Tuesday 1 August 2028 your screens show a holding screen. ${back}`],
          pays: start,
        },
      ].map((mail) => ({ ...mail, name: `${mail.kind} of a ${what}`, asks }));
    });
    const mailOf = (
      { kind, now, org }: Mailed,
      payInvoice: LicenceInterval | null,
      more: readonly LicenceGrant[] = [],
    ) =>
      licenceNoticeEmail(
        [notice(kind, END)],
        facts(now, { ...org, grants: [...org.grants, ...more], payInvoice }),
      );

    it.each(mailed)(
      '$name: with no invoice to pay it asks TINNOX, and with one it asks to pay it in the place of that line; every other word is the same',
      (mail) => {
        const { subject, lines, asks, pays } = mail;
        expect(mailOf(mail, null)).toEqual({ subject, text: wholeFromTop([...lines, asks]) });
        for (const next of LICENCE_INTERVALS) {
          expect(mailOf(mail, next), next).toEqual({
            subject,
            text: wholeFromTop([...lines, pays(next)]),
          });
        }
      },
    );

    it('a warning caught up late says what its own kind says, whether or not one was handed over before it', () => {
      const lastLine = (kind: LicenceNoticeKind, on: string, grant: LicenceGrant) =>
        licenceNoticeEmail(
          [notice(kind, END)],
          facts(nine(on), { grants: [grant], payInvoice: 'year' }),
        ).text.split('\n\nLicence details')[0];
      expect(lastLine('ending_60', '2028-06-16', YEAR)).toMatch(/ few days\.$/);
      expect(lastLine('ending_7', '2028-06-30', MONTH)).toMatch(/ few days\.$/);
      expect(lastLine('ending_14', '2028-06-21', YEAR)).toMatch(/ not received it, ask TINNOX\.$/);
    });

    it('names a licence on file that starts later, and nobody is asked to pay', () => {
      const later = {
        ...YEAR,
        startsAt: startOfSydneyDay('2028-08-10'),
        endsAt: endOfSydneyDay('2029-08-09'),
      };
      for (const mail of mailed) {
        const asked = mailOf(mail, null, [later]);
        expect(asked.text, mail.name).toContain(' licence starts on Thursday 10 August 2028.\n');
        expect(mailOf(mail, 'month', [later]), mail.name).toEqual(asked);
        // A void one never starts, so it is never on file.
        const voided = { ...later, endsAt: later.startsAt };
        expect(mailOf(mail, 'month', [voided]), mail.name).toEqual(mailOf(mail, 'month'));
      }
    });

    it('asks to pay before the end though a licence on file starts and ends sooner', () => {
      const topUp = { ...YEAR, startsAt: END - 2 * 3_600_000, endsAt: END - 3_600_000 };
      for (const mail of mailed.filter(({ kind }) => kind.startsWith('ending_'))) {
        expect(mailOf(mail, 'month', [topUp]), mail.name).toEqual(mailOf(mail, 'month'));
      }
    });

    it('asks TINNOX, and not to pay, while a licence on file starts on or before the hold day (6e, accepted)', () => {
      const onHold = { ...YEAR, startsAt: startOfSydneyDay('2028-08-01'), endsAt: END + 1e10 };
      for (const mail of mailed.filter(({ kind }) => /^(ended|hold_)/.test(kind))) {
        expect(mailOf(mail, 'month', [onHold]), mail.name).toEqual(mailOf(mail, null));
      }
    });

    it('leaves every e-mail that does not ask to renew as it is', () => {
      const [without, withInvoice] = [every(), every('month')];
      for (const kind of ['drop', 'parked', 'parked_hold_7', 'parked_held', 'renewed']) {
        expect(withInvoice[kind], kind).toBeDefined();
        expect(withInvoice[kind], kind).toEqual(without[kind]);
      }
    });
  });

  it("quotes the holding screen's heading where a hold day is announced (decision 23, 2d)", () => {
    const mails = every();
    for (const kind of ['ended', 'hold_7', 'hold_1', 'parked', 'parked_hold_7'] as const) {
      expect(mails[kind]!.text, kind).toContain(`a holding screen ("${HOLDING_HEADING}")`);
    }
    for (const kind of ['held', 'parked_held', 'drop'] as const) {
      expect(mails[kind]!.text, kind).not.toContain(HOLDING_HEADING);
    }
    expect(mails.parked!.text).toContain(
      '\nFrom Tuesday 1 August 2028 each shows a holding screen ("Screen paused"), unless licences are added or other screens are disconnected.\n',
    );
    expect(mails.parked_hold_7!.text).toContain(
      '\nThese parked screens show a holding screen ("Screen paused") from the day given, unless licences are added or other screens are disconnected.\n',
    );
  });

  it('refuses an unreachable record, which is for staff', () => {
    expect(() => licenceNoticeEmail([notice('unreachable', END)], facts(END))).toThrow(RangeError);
  });
});

describe('licence contact confirmation e-mail (decision 23, point 3)', () => {
  const TOKEN = 'a'.repeat(43);
  const mail = licenceContactConfirmEmail('Zed\nSubject: forged', 'https://portal.example', TOKEN);

  it('names the organisation on its own line, then the link alone on its line, the contact line and the footer last', () => {
    expect(mail.subject).toBe('Confirm licence notices from TINNOX CMS');
    expect(mail.text).toBe(
      [
        'Organisation: Zed Subject: forged',
        '',
        "The organisation above named this address to receive TINNOX CMS licence notices. To agree, open this link within 14 days and press 'Confirm this address'.",
        '',
        `https://portal.example/licence/confirm#${TOKEN}`,
        `Contact TINNOX: ${LICENCE_CONTACT_LINE}`,
        '',
        'You receive this because TINNOX has this address as a licence contact of the organisation named above. To change it, ask TINNOX.',
        '',
      ].join('\n'),
    );
    expect(mail.text).not.toMatch(/^Subject:/m);
    expect(mail.text).not.toContain('Licence details');
  });
});

describe('[E5b] licence staff e-mails', () => {
  const id = testOrgId('0b9e1c52-5555-4c3e-9a51-2f6d1e0a0005');
  const forged = 'Zed\nSubject: forged';
  const mails = [
    licenceStaffCopyEmail([{ orgId: id, orgName: forged, kind: 'held' }]),
    licenceStuckNoticeEmail([{ orgId: id, orgName: forged, kind: 'parked_held' }]),
    licenceDailyListEmail([
      { orgId: id, orgName: forged, reason: 'no_contact' },
      { orgId: id, orgName: null, reason: 'not_checked' },
    ]),
  ];

  it('have fixed subjects', () => {
    expect(mails.map((m) => m.subject)).toEqual([
      'TINNOX CMS licence notices sent',
      'TINNOX CMS licence notice not recorded',
      'TINNOX CMS licence notices: organisations nobody can warn',
    ]);
  });

  it('whole: a copy line for each kind, the stuck notices, and a list line for each reason', () => {
    const line = { orgId: id, orgName: 'Zed' };
    const footer =
      'You receive this because this address is in LICENCE_STAFF_EMAILS of the TINNOX CMS API.';
    expect(
      licenceStaffCopyEmail([
        { ...line, kind: 'ended' },
        { ...line, kind: 'held' },
        { ...line, kind: 'parked_held' },
      ]).text,
    ).toBe(
      [
        'These licence notices were handed to our mail provider, each for at least one confirmed licence contact:',
        '',
        `${id}, 'licence or trial has ended' e-mail sent: Zed`,
        `${id}, 'screens now show a holding screen' e-mail sent: Zed`,
        `${id}, 'parked screens now show a holding screen' e-mail sent: Zed`,
        '',
        footer,
        '',
      ].join('\n'),
    );
    expect(licenceStuckNoticeEmail([{ ...line, kind: 'ended' }]).text).toBe(
      [
        'These licence notices are still not recorded as sent after their second attempt, or, for',
        'a daily reminder of parked screens, two days running:',
        '',
        `${id}, ended not recorded: Zed`,
        '',
        'The API log says why each send or record failed. The next attempt is a day later.',
        '',
        footer,
        '',
      ].join('\n'),
    );
    expect(
      licenceDailyListEmail([
        { ...line, reason: 'no_contact' },
        { ...line, reason: 'none_confirmed' },
        { ...line, reason: 'links_unanswered' },
        { ...line, reason: 'not_handed_over' },
        { orgId: id, orgName: null, reason: 'not_checked' },
      ]).text,
    ).toBe(
      [
        'No licence notice can reach these organisations. That starts no hold, and it stops none already announced:',
        '',
        `${id}, no contact: Zed`,
        `${id}, none confirmed: Zed`,
        `${id}, three links unanswered: Zed`,
        `${id}, not handed over: Zed`,
        `${id}, not checked: the notice job failed for this organisation`,
        '',
        footer,
        '',
      ].join('\n'),
    );
  });

  it('copies `ended`, `held` and `parked_held`, and no other kind', () => {
    expect(LICENCE_NOTICE_KINDS.filter(isCopied)).toEqual(['ended', 'held', 'parked_held']);
  });

  it("reminds staff of the next invoice with the first 'ends' e-mail, word for word", () => {
    // docs/licence-stripe-design.md section 9, "Who to invoice, and when".
    const { subject, text } = licenceStaffCopyEmail([
      { orgId: id, orgName: 'Zed', kind: 'first_ending' },
      { orgId: id, orgName: forged, kind: 'first_ending' },
    ]);
    expect(subject).toBe('TINNOX CMS licence notices sent');
    const what =
      "first 'licence or trial ends' e-mail sent. If it pays through Stripe, send its next invoice now (by the month: not before the last 7 days of the licence it has paid for; licence-list shows its last day)";
    expect(text).toContain(`\n\n${id}, ${what}: Zed\n${id}, ${what}: Zed Subject: forged\n\n`);
  });

  it("flatten an organisation's name onto its line, which starts with the id", () => {
    for (const mail of mails) {
      expect(mail.text, mail.subject).toContain('Zed Subject: forged\n');
      expect(mail.text, mail.subject).not.toMatch(/^Subject:/m);
      for (const line of mail.text.split('\n').filter((l) => l.includes('Zed'))) {
        expect(line.startsWith(`${id}, `), line).toBe(true);
      }
    }
    expect(mails[2]?.text).toContain(
      `\n${id}, not checked: the notice job failed for this organisation\n`,
    );
  });

  it("open with decision 23's lines, and say 'licence or trial' of an ended copy", () => {
    expect(mails[0]?.text).toMatch(
      /^These licence notices were handed to our mail provider, each for at least one confirmed licence contact:\n/,
    );
    expect(mails[2]?.text).toMatch(
      /^No licence notice can reach these organisations\. That starts no hold, and it stops none already announced:\n/,
    );
    expect(licenceStaffCopyEmail([{ orgId: id, orgName: 'Zed', kind: 'ended' }]).text).toContain(
      `\n${id}, 'licence or trial has ended' e-mail sent: Zed\n`,
    );
  });
});
