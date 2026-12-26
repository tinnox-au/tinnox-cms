/**
 * The staff e-mail of an emergency message sent under the licence's limits
 * (docs/licence-email-phase-design.md section 7; decision 21, 2026-12-22): its text, and that
 * its send is tried once per address and logs ids and an error code only. Only the mailer and
 * the log are stand-ins; the route's part is tests/integration/licence-emergency-staff-mail.test.ts.
 */
import type { EmergencyDetail } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import {
  emergencyEmail,
  emergencyStaffEmail,
  sendEmergencyStaffMail,
  type EmergencyLimitFacts,
} from './emergency-mail.ts';
import { licenceDailyListEmail } from './licence-notice-texts.ts';
import type { MailMessage } from './mail.ts';

const ORG_ID = '0b9e1c52-1111-4c3e-9a51-2f6d1e0a0001';
const MESSAGE_ID = '0b9e1c52-2222-4c3e-9a51-2f6d1e0a0002';
const STAFF = ['staff-a@tinnox.example', 'staff-b@tinnox.example'];

function detailOf(heading: string, scope: 'all' | 'screens' = 'all'): EmergencyDetail {
  return {
    message: {
      id: MESSAGE_ID,
      severity: 'emergency',
      content: { type: 'text', heading, body: 'Use the stairs.\nWhy: not a label' },
      scope,
      status: 'active',
      // 23:30 UTC is 10:30 the next morning in Sydney (summer time).
      createdAt: '2026-12-21T23:30:00.000Z',
      createdBy: { id: '0b9e1c52-3333-4c3e-9a51-2f6d1e0a0003', displayName: 'Ada Admin' },
      expiresAt: '2026-12-22T00:30:00.000Z',
      clearedAt: null,
      clearedBy: null,
      screenCount: 2,
      showingCount: 0,
      reportedCount: 0,
    },
    screens: [],
  };
}

const LIMIT: EmergencyLimitFacts = { why: 'parked', screens: 3, durationMinutes: 60 };

describe('emergencyStaffEmail', () => {
  it('gives one labelled line per fact, under a fixed subject, with the other staff e-mails’ footer', () => {
    const mail = emergencyStaffEmail(ORG_ID, 'Zed Corp', detailOf('Leave now'), LIMIT);
    expect(mail.subject).toBe('TINNOX CMS emergency message sent under the licence limits');
    const footer = licenceDailyListEmail([])
      .text.split('\n')
      .filter((line) => line !== '')
      .at(-1);
    expect(mail.text).toBe(
      [
        'An emergency message was sent under the licence limits:',
        '',
        'Organisation: Zed Corp',
        `Organisation id: ${ORG_ID}`,
        `Message id: ${MESSAGE_ID}`,
        'Why: it reaches a parked screen',
        'Screens: 3 (all screens)',
        'Duration: 60 minutes',
        'Sent: 22 Dec 2026, 10:30 am, Sydney time',
        'Heading: Leave now',
        '',
        footer,
        '',
      ].join('\n'),
    );
    // Never the body, the sender or the severity.
    expect(mail.text).not.toMatch(/stairs|Ada Admin|Severity/);
  });

  it('says why for each limit, and marks only a message to every screen "(all screens)"', () => {
    const text = (why: EmergencyLimitFacts['why'], scope: 'all' | 'screens') =>
      emergencyStaffEmail(ORG_ID, 'Zed Corp', detailOf('Leave now', scope), {
        why,
        screens: 1,
        durationMinutes: 15,
      }).text;
    expect(text('tryout', 'all')).toContain('\nWhy: in try-out\nScreens: 1 (all screens)\n');
    expect(text('locked', 'screens')).toContain('\nWhy: locked\nScreens: 1\nDuration: 15 minutes');
    expect(text('parked', 'screens')).toContain('\nWhy: it reaches a parked screen\n');
  });

  it('keeps a name or heading with line breaks on its own labelled line, and out of the subject', () => {
    const mail = emergencyStaffEmail(
      ORG_ID,
      'Evil\nWhy: in try-out\r\nBcc: someone',
      detailOf('Evacuate\nScreens: 99'),
      LIMIT,
    );
    const lines = mail.text.split('\n');
    expect(lines.filter((line) => line.startsWith('Why:'))).toEqual([
      'Why: it reaches a parked screen',
    ]);
    expect(lines.filter((line) => line.startsWith('Screens:'))).toEqual([
      'Screens: 3 (all screens)',
    ]);
    expect(mail.text).not.toMatch(/^Bcc:/m);
    expect(lines).toContain('Organisation: Evil Why: in try-out Bcc: someone');
    expect(lines).toContain('Heading: Evacuate Screens: 99');
    expect(mail.subject).not.toMatch(/Evil|Evacuate|[\r\n]/);
  });

  it('breaks up a web address in the heading, and the e-mail to the alert addresses keeps it as sent', () => {
    const detail = detailOf('Pay at https://x.example');
    const staff = emergencyStaffEmail(ORG_ID, 'Zed Corp', detail, LIMIT);
    expect(staff.text).toContain('\nHeading: Pay at https: //x. example\n');
    // Whole on purpose, in the heading and the body: that e-mail repeats the message.
    const content = { ...detail.message.content, body: 'See www.x.example' };
    const sent = { ...detail, message: { ...detail.message, content } };
    for (const event of ['trigger', 'clear'] as const)
      expect(emergencyEmail(event, sent, 'Zed Corp', 'https://portal.example').text).toContain(
        '\nHeading: Pay at https://x.example\nText:\n  See www.x.example\n',
      );
  });

  it('gives the id alone when the organisation has no name', () => {
    const mail = emergencyStaffEmail(ORG_ID, ' \n ', detailOf('Leave now'), LIMIT);
    expect(mail.text.split('\n')).toContain(`Organisation: ${ORG_ID}`);
  });
});

describe('sendEmergencyStaffMail', () => {
  const run = async (
    mail: { send(message: MailMessage): Promise<void> } | null,
    staffEmails: readonly string[] = STAFF,
    detail: EmergencyDetail = detailOf('Leave now'),
  ) => {
    const logged: { entry: object; msg: string }[] = [];
    await sendEmergencyStaffMail(
      { mail, staffEmails, log: { error: (entry, msg) => logged.push({ entry, msg }) } },
      ORG_ID,
      'Zed Corp',
      detail,
      LIMIT,
    );
    return logged;
  };

  it('sends one e-mail to each staff address, and logs nothing when each is taken', async () => {
    const sent: MailMessage[] = [];
    const logged = await run({
      send: (message) => {
        sent.push(message);
        return Promise.resolve();
      },
    });
    expect(sent.map((m) => m.to)).toEqual(STAFF);
    expect(logged).toEqual([]);
  });

  it('sends nothing with no mailer or no staff list', async () => {
    const sent: MailMessage[] = [];
    const mail = {
      send: (message: MailMessage) => {
        sent.push(message);
        return Promise.resolve();
      },
    };
    expect(await run(null)).toEqual([]);
    expect(await run(mail, [])).toEqual([]);
    expect(sent).toEqual([]);
  });

  it('logs each refused address by ids and error code alone, and still tries the next', async () => {
    const sent: string[] = [];
    const logged = await run({
      send: (message) => {
        if (message.to === STAFF[0]) {
          return Promise.reject(
            Object.assign(new Error(`550 mailbox ${message.to} unavailable`), {
              code: 'EENVELOPE',
            }),
          );
        }
        sent.push(message.to);
        return Promise.resolve();
      },
    });
    expect(sent).toEqual([STAFF[1]]);
    expect(logged).toEqual([
      {
        msg: 'emergency staff e-mail was not sent',
        entry: {
          mail: 'emergency',
          orgId: ORG_ID,
          emergencyId: MESSAGE_ID,
          errorCode: 'EENVELOPE',
        },
      },
    ]);
  });

  it('logs a line per address, sends nothing and does not throw when the text cannot be made', async () => {
    const good = detailOf('Leave now');
    // A heading that is not text: the one way the text can fail here.
    const broken = {
      ...good,
      message: { ...good.message, content: { ...good.message.content, heading: null } },
    } as unknown as EmergencyDetail;
    const sent: MailMessage[] = [];
    const logged = await run(
      {
        send: (message) => {
          sent.push(message);
          return Promise.resolve();
        },
      },
      STAFF,
      broken,
    );
    expect(sent).toEqual([]);
    const line = {
      msg: 'emergency staff e-mail was not sent',
      entry: { mail: 'emergency', orgId: ORG_ID, emergencyId: MESSAGE_ID, errorCode: null },
    };
    expect(logged).toEqual([line, line]);
  });
});
