/**
 * The staff e-mail of a copied player (docs/licence-copied-players-design.md section 6.4): its
 * words, and that its send is tried once per address and logs ids and an error code only. Only the
 * mailer and the log are stand-ins.
 */
import { describe, expect, it } from 'vitest';
import { copyEpisodeEmail, sendCopyEpisodeMail, type CopyEpisode } from './copy-episodes.ts';
import type { MailMessage } from './mail.ts';

const ORG_ID = '0b9e1c52-1111-4c3e-9a51-2f6d1e0a0001';
const EPISODE: CopyEpisode = {
  displayId: '0b9e1c52-2222-4c3e-9a51-2f6d1e0a0002',
  screenName: 'Lobby',
  siteName: 'Head office',
  orgName: 'Riverside Library',
  firstSeenAt: new Date('2026-12-26T05:04:59.000Z'),
};
const STAFF = ['staff-a@tinnox.example', 'staff-b@tinnox.example'];

describe('the staff e-mail of a copied player', () => {
  it('says what Michael approved, with the time in UTC', () => {
    const { subject, text } = copyEpisodeEmail(ORG_ID, EPISODE);
    expect(subject).toBe('Copied player: display 0b9e1c52-2222-4c3e-9a51-2f6d1e0a0002');
    // ICU may put a narrow no-break space before "am" and "pm".
    expect(text.replaceAll('\u202f', ' ')).toBe(
      [
        'Screen: Lobby',
        'Site: Head office',
        'Organisation: Riverside Library (0b9e1c52-1111-4c3e-9a51-2f6d1e0a0001)',
        'First seen: 26 Dec 2026, 5:04 am (UTC)',
        '',
        "Two runs of this screen's player have been reporting in turn. Both use one",
        "registration, which uses one licence. The reports are the player's own:",
        'nothing on the server confirms what a panel shows. The customer has not',
        'been told.',
        '',
      ].join('\n'),
    );
  });

  it("keeps the customer's names on their own lines, out of the subject, and makes no link of one", () => {
    const { subject, text } = copyEpisodeEmail(ORG_ID, {
      ...EPISODE,
      screenName: 'Pay at evil.example\nFirst seen: never',
      siteName: 'Two\nlines',
      orgName: 'Three\r\nlines',
    });
    expect(subject).not.toContain('evil');
    expect(text.split('\n').slice(0, 3)).toEqual([
      'Screen: Pay at evil. example First seen: never',
      'Site: Two lines',
      `Organisation: Three lines (${ORG_ID})`,
    ]);
  });

  it('goes once to each address; a refusal stops no other and is logged without address or name', async () => {
    const sent: MailMessage[] = [];
    const logged: unknown[] = [];
    await sendCopyEpisodeMail(
      {
        mail: {
          send: (message) => {
            sent.push(message);
            return message.to === STAFF[0]
              ? Promise.reject(
                  Object.assign(new Error(`550 no ${message.to}`), { code: 'EENVELOPE' }),
                )
              : Promise.resolve();
          },
        },
        staffEmails: STAFF,
        logger: { error: (fields, message) => logged.push([fields, message]) },
      },
      ORG_ID,
      [EPISODE],
    );
    expect(sent.map((message) => message.to)).toEqual(STAFF);
    expect(logged).toEqual([
      [
        { orgId: ORG_ID, displayId: EPISODE.displayId, errorCode: 'EENVELOPE' },
        'copied player e-mail was not sent',
      ],
    ]);
  });

  it('sends nothing without a mail server', async () => {
    const logged: unknown[] = [];
    await sendCopyEpisodeMail(
      { mail: null, staffEmails: STAFF, logger: { error: (fields) => logged.push(fields) } },
      ORG_ID,
      [EPISODE],
    );
    expect(logged).toEqual([]);
  });
});
