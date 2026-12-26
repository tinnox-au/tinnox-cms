/**
 * The licence notice job's core (docs/licence-email-phase-design.md sections 3.2 and 5.2; slice
 * E5a), on the real database with only the mailer replaced:
 * - a notice's row and its audit row are committed before any message is sent, and a send that
 *   fails leaves the claim committed and nothing marked sent;
 * - an unsent notice is tried at most once in 24 hours, by the job's clock;
 * - a notice a hold rests on (`ended`) gets its sent_at only after a send succeeded, and it is the
 *   hand-over time: the clock right after the first accepted address, or the run's start if that
 *   is later, so a run that crosses Sydney's midnight records the day the e-mail went;
 * - with no confirmed contact no notice is claimed, and an unsent one resumes once one confirms;
 * - an unconfirmed contact is issued one counted link, audited, and mailed after the commit;
 * - with no mailer, or in production with no staff list, nothing is claimed, sent or issued, and
 *   the parked rows of screens no longer parked are still closed;
 * - the organisations a run could not finish are in its result, from each failure path;
 * - `alerts:once` with no mailer, as a child process on this database, runs the job close-only,
 *   never the display alert check, and exits 1;
 * - a run that cannot sign in to the mail server uses up no attempt and no link, also in
 *   `alerts:once` and in the API itself, both as child processes.
 *
 * - every `parked` row claimed in a run goes out in one e-mail, and the row of a screen no longer
 *   parked is closed with its audit row, and stays open while the organisation is locked;
 * - a notice taken for one of two confirmed contacts is recorded sent, for one;
 * - a contact removed during a run gets neither the notice nor a confirmation link.
 *
 * The job runs over every organisation of the shared database, so each case reads only its own
 * organisation and counts only the mail to its own address. It also writes to every one of them
 * (notices marked sent at future times, links used up), so a later file must not reuse an
 * organisation left over from this one.
 */
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LicenceNoticeAuditDetailSchema } from '@tinnox/contracts';
import { endOfSydneyDay, sydneyDateOf, sydneyHourOn } from '@tinnox/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  apiEnvironment,
  asMigratorIn,
  checkLicenceNotices,
  createDisplay,
  createOrg,
  developmentEnv,
  faultyPool,
  fixtureLicenceNumber,
  freePort,
  licenceContact,
  lockedOrg,
  pairPlayer,
  runApiEntryPoint,
  runApiUntil,
  signIn,
  startTestApp,
  type Operator,
  type TestApp,
  type TestOrg,
} from './support.ts';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** The error line of a run that could not sign in to the mail server. */
const MAIL_UNREACHABLE =
  'licence notice job could not sign in to the mail server: nothing is sent in this run';

let t: TestApp;
beforeAll(async () => {
  t = await startTestApp();
});
afterAll(async () => {
  await t.close();
});

async function readIn<R>(org: TestOrg, text: string): Promise<R[]> {
  let rows: R[] = [];
  await asMigratorIn(org.orgId, async (client) => {
    rows = (await client.query(text, [org.orgId])).rows as R[];
  });
  return rows;
}

interface NoticeRow {
  kind: string;
  attempts: number;
  first_attempt_at: Date;
  last_attempt_at: Date;
  sent_at: Date | null;
  recipients: number | null;
}
/**
 * The organisation's notice rows and the steps its audit rows record, as committed now, but for
 * staff's daily list (`unreachable`), which a run with a staff address may make whenever it is
 * past 09:00 in Sydney (its own cases are in licence-staff-mail.test.ts).
 */
async function committedOf(org: TestOrg): Promise<{ notices: NoticeRow[]; steps: string[] }> {
  const notices = await readIn<NoticeRow>(
    org,
    `SELECT kind, attempts, first_attempt_at, last_attempt_at, sent_at, recipients
     FROM licence_notice WHERE org_id = $1 AND kind <> 'unreachable'
     ORDER BY first_attempt_at, kind`,
  );
  const audit = await readIn<{ detail: unknown }>(
    org,
    `SELECT detail FROM audit_event
     WHERE org_id = $1 AND action = 'org.licence_notice' AND detail->>'kind' <> 'unreachable'
     ORDER BY id`,
  );
  return {
    notices,
    steps: audit
      .map(({ detail }) => LicenceNoticeAuditDetailSchema.parse(detail))
      .map((detail) => `${detail.kind} ${detail.step} ${String(detail.attempt)}`),
  };
}

/** The server's refusal, as Nodemailer reports one: a code, and a reply that quotes the address. */
const refusal = (to: string): Error =>
  Object.assign(new Error(`550 mailbox ${to} unavailable`), { code: 'EENVELOPE' });

/**
 * An organisation locked two days before `now`, so its `ended` notice is due, with one confirmed
 * contact at `address`.
 */
async function lockedWithContact(name: string, address: string, now: Date): Promise<TestOrg> {
  const org = await lockedOrg(name, new Date(now.getTime() - 2 * DAY));
  await licenceContact(org, address, new Date(now.getTime() - DAY));
  return org;
}

describe('the licence notice job: claim, send, record (design section 5.2)', () => {
  it('[B26.8] commits the notice row and its audit row before any message is sent; a send that fails leaves the claim and nothing marked sent', async () => {
    const now = new Date();
    const address = 'claim-first@notices.example';
    const org = await lockedWithContact('Notices: claim first', address, now);
    const atSend: Awaited<ReturnType<typeof committedOf>>[] = [];
    const logged: object[] = [];
    const skipped: boolean[] = [];

    const result = await checkLicenceNotices(t, {
      now,
      mail: {
        async send(message) {
          if (message.to !== address) return;
          // On another connection: only what has committed shows.
          atSend.push(await committedOf(org));
          // And a second runner meanwhile skips: this run holds the session lock.
          skipped.push((await checkLicenceNotices(t, { now })).skipped);
          throw refusal(address);
        },
      },
      logger: { error: (entry) => logged.push(entry) },
    });

    expect(result).toMatchObject({ refused: null, skipped: false });
    expect(skipped).toEqual([true]);
    expect(atSend).toHaveLength(1);
    expect(atSend[0]?.steps).toEqual(['ended attempt 1']);
    expect(atSend[0]?.notices).toEqual([
      {
        kind: 'ended',
        attempts: 1,
        first_attempt_at: now,
        last_attempt_at: now,
        sent_at: null,
        recipients: null,
      },
    ]);
    // The failed send changed nothing: the claim stands, and nothing says "sent".
    expect(await committedOf(org)).toEqual(atSend[0]);
    // The refusal is logged with the contact's id and its code: never the address or the server's
    // reply.
    const [contact] = await readIn<{ id: string }>(
      org,
      'SELECT id FROM licence_contact WHERE org_id = $1',
    );
    const mine = logged.filter((entry) => (entry as { orgId?: string }).orgId === org.orgId);
    expect(mine).toEqual([
      { orgId: org.orgId, contactId: contact?.id, kind: 'ended', errorCode: 'EENVELOPE' },
    ]);
  });

  it('[B26.8] tries an unsent notice once in 24 hours: a second run within them claims and sends nothing, and the next after them is one more attempt', async () => {
    const now = new Date();
    const address = 'once-a-day@notices.example';
    const org = await lockedWithContact('Notices: once a day', address, now);
    let sends = 0;
    const failing = {
      send(message: { to: string }) {
        if (message.to !== address) return Promise.resolve();
        sends += 1;
        return Promise.reject(refusal(address));
      },
    };
    const runAt = (at: Date) => checkLicenceNotices(t, { now: at, mail: failing });

    await runAt(now);
    expect(sends).toBe(1);
    const first = await committedOf(org);
    expect(first.steps).toEqual(['ended attempt 1']);

    await runAt(new Date(now.getTime() + 15 * 60 * 1000));
    await runAt(new Date(now.getTime() + DAY - 1));
    expect(sends).toBe(1);
    expect(await committedOf(org)).toEqual(first);

    const dayLater = new Date(now.getTime() + DAY);
    await runAt(dayLater);
    expect(sends).toBe(2);
    const second = await committedOf(org);
    expect(second.steps).toEqual(['ended attempt 1', 'ended attempt 2']);
    expect(second.notices).toMatchObject([
      {
        kind: 'ended',
        attempts: 2,
        first_attempt_at: now,
        last_attempt_at: dayLater,
        sent_at: null,
      },
    ]);
  });

  it('[B26.8] gives an `ended` notice its sent_at only after a send succeeded: at the attempt that was taken, with how many it was taken for', async () => {
    const now = new Date();
    const address = 'sent-after-send@notices.example';
    const org = await lockedWithContact('Notices: sent after the send', address, now);
    let working = false;
    const delivered: string[] = [];
    const mail = {
      send(message: { to: string; subject: string }) {
        if (message.to !== address) return Promise.resolve();
        if (!working) return Promise.reject(refusal(address));
        delivered.push(message.subject);
        return Promise.resolve();
      },
    };

    await checkLicenceNotices(t, { now, mail });
    expect((await committedOf(org)).notices).toMatchObject([{ sent_at: null, recipients: null }]);

    working = true;
    const dayLater = new Date(now.getTime() + DAY);
    await checkLicenceNotices(t, { now: dayLater, mail });
    expect(delivered).toHaveLength(1);
    const after = await committedOf(org);
    expect(after.notices).toEqual([
      {
        kind: 'ended',
        attempts: 2,
        first_attempt_at: now,
        last_attempt_at: dayLater,
        sent_at: dayLater,
        recipients: 1,
      },
    ]);
    expect(after.steps).toEqual(['ended attempt 1', 'ended attempt 2', 'ended sent 2']);

    // Sent: a later run neither claims nor mails it again.
    await checkLicenceNotices(t, { now: new Date(now.getTime() + 2 * DAY), mail });
    expect(delivered).toHaveLength(1);
    expect((await committedOf(org)).steps).toEqual(after.steps);
  });

  it('[B26.8] claims no notice for an organisation with no confirmed contact, mails no notice, and still sends its contact a link', async () => {
    const now = new Date();
    const address = 'unconfirmed@notices.example';
    const org = await lockedOrg('Notices: nobody confirmed', new Date(now.getTime() - 2 * DAY));
    await licenceContact(org, address);
    const notices: string[] = [];
    const links: string[] = [];
    await checkLicenceNotices(t, {
      now,
      mail: {
        send(message) {
          if (message.to !== address) return Promise.resolve();
          (message.text.includes('/licence/confirm#') ? links : notices).push(message.subject);
          return Promise.resolve();
        },
      },
    });
    expect(notices).toEqual([]);
    expect(links).toHaveLength(1);
    expect(await committedOf(org)).toEqual({ notices: [], steps: [] });
  });

  it('resumes an unsent notice left from when a contact existed once a contact confirms, at the next run', async () => {
    const now = new Date();
    const first = 'resume-first@notices.example';
    const later = 'resume-later@notices.example';
    const org = await lockedWithContact('Notices: resumed', first, now);
    const delivered: string[] = [];
    const mail = {
      send(message: { to: string; text: string }) {
        if (message.to === first) return Promise.reject(refusal(first));
        if (message.to === later && !message.text.includes('/licence/confirm#')) {
          delivered.push(message.to);
        }
        return Promise.resolve();
      },
    };

    await checkLicenceNotices(t, { now, mail });
    expect((await committedOf(org)).steps).toEqual(['ended attempt 1']);

    // The contact is removed: a day later there is nobody to e-mail, so nothing more is claimed.
    await asMigratorIn(org.orgId, (migrator) =>
      migrator.query('DELETE FROM licence_contact WHERE org_id = $1', [org.orgId]),
    );
    const dayLater = new Date(now.getTime() + DAY);
    await checkLicenceNotices(t, { now: dayLater, mail });
    expect((await committedOf(org)).steps).toEqual(['ended attempt 1']);

    // A contact confirms: the next run takes the same row up again and sends it.
    await licenceContact(org, later, dayLater);
    const next = new Date(dayLater.getTime() + 15 * 60 * 1000);
    await checkLicenceNotices(t, { now: next, mail });
    expect(delivered).toEqual([later]);
    const after = await committedOf(org);
    expect(after.steps).toEqual(['ended attempt 1', 'ended attempt 2', 'ended sent 2']);
    expect(after.notices).toEqual([
      {
        kind: 'ended',
        attempts: 2,
        first_attempt_at: now,
        last_attempt_at: next,
        sent_at: next,
        recipients: 1,
      },
    ]);
  });
});

/** Sydney's next midnight, so a run can start a minute before it and hand over a minute after. */
const nextSydneyMidnight = (): number => sydneyHourOn(sydneyDateOf(Date.now()), 0, 1);

describe('the licence notice job: sent_at is the hand-over time (design sections 4.1 and 5.2)', () => {
  it("records an `ended` notice at the clock's reading right after the first accepted address, in a run that crosses Sydney's midnight", async () => {
    const midnight = nextSydneyMidnight();
    const now = new Date(midnight - 60_000);
    // Sent in address order.
    const first = 'a-midnight-ended@notices.example';
    const second = 'b-midnight-ended@notices.example';
    const org = await lockedWithContact('Notices: ended over midnight', first, now);
    await licenceContact(org, second, new Date(now.getTime() - DAY));
    // The clock moves as the provider takes each address: the job reads it after the first only.
    const afterFirst = new Date(midnight + 60_000);
    let reading = now;
    await checkLicenceNotices(t, {
      now,
      clock: () => reading,
      mail: {
        send(message) {
          if (message.to === first) reading = afterFirst;
          if (message.to === second) reading = new Date(midnight + 2 * 60_000);
          return Promise.resolve();
        },
      },
    });

    const after = await committedOf(org);
    expect(after.notices).toEqual([
      {
        kind: 'ended',
        attempts: 1,
        first_attempt_at: now,
        last_attempt_at: now,
        sent_at: afterFirst,
        recipients: 2,
      },
    ]);
    // The day the hold counts from is the day the e-mail went, not the day the run started.
    expect(sydneyDateOf(afterFirst.getTime())).not.toBe(sydneyDateOf(now.getTime()));
    expect(after.steps).toEqual(['ended attempt 1', 'ended sent 1']);
  });

  it("records every `parked` row of the one e-mail at that reading, in a run that crosses Sydney's midnight", async () => {
    const midnight = nextSydneyMidnight();
    const now = new Date(midnight - 60_000);
    const address = 'midnight-parked@notices.example';
    const { org, displayIds } = await twoParked('Notices: parked over midnight', address);
    const [, b = '', c = ''] = displayIds;
    const afterFirst = new Date(midnight + 60_000);
    let reading = now;
    await checkLicenceNotices(t, {
      now,
      clock: () => reading,
      mail: {
        send(message) {
          if (message.to === address) reading = afterFirst;
          return Promise.resolve();
        },
      },
    });

    expect((await parkedOf(org)).rows).toEqual(
      [b, c].sort().map((id) => ({
        display_id: id,
        about: now,
        sent_at: afterFirst,
        recipients: 1,
        closed_at: null,
      })),
    );
  });

  it("records the run's start when the clock reads earlier than it", async () => {
    const now = new Date();
    const address = 'clock-back@notices.example';
    const org = await lockedWithContact('Notices: the clock stepped back', address, now);
    await checkLicenceNotices(t, {
      now,
      clock: () => new Date(now.getTime() - HOUR),
      mail: { send: () => Promise.resolve() },
    });
    expect((await committedOf(org)).notices).toMatchObject([
      { kind: 'ended', first_attempt_at: now, sent_at: now, recipients: 1 },
    ]);
  });
});

describe('the licence notice job: confirmation links (design section 3.2)', () => {
  it('stores one counted link for an unconfirmed contact, audits it, and mails it once after the commit', async () => {
    const now = new Date();
    const address = 'link@notices.example';
    const org = await createOrg('Notices: a link');
    const contactId = await licenceContact(org, address);
    const mails: string[] = [];
    const mail = {
      send(message: { to: string; text: string }) {
        if (message.to === address) mails.push(message.text);
        return Promise.resolve();
      },
    };
    const contact = async () =>
      (
        await readIn<{ hash: Buffer | null; expires: Date | null; links: number }>(
          org,
          `SELECT confirm_token_hash AS hash, confirm_expires_at AS expires, confirm_links AS links
           FROM licence_contact WHERE org_id = $1`,
        )
      )[0];
    const issued = () =>
      readIn<{ detail: unknown }>(
        org,
        `SELECT detail FROM audit_event
         WHERE org_id = $1 AND action = 'org.licence_contact_confirm_issued' ORDER BY id`,
      );

    await checkLicenceNotices(t, { now, mail });
    expect(mails).toHaveLength(1);
    const token = /\/licence\/confirm#([A-Za-z0-9_-]{43})\n/.exec(mails[0] ?? '')?.[1] ?? '';
    expect(await contact()).toEqual({
      hash: createHash('sha256').update(token).digest(),
      expires: new Date(now.getTime() + 14 * DAY),
      links: 1,
    });
    expect(await issued()).toEqual([{ detail: { contactId, link: 1 } }]);

    // While the link is live, nothing more; once it has expired, the second link.
    await checkLicenceNotices(t, { now: new Date(now.getTime() + 14 * DAY - 1), mail });
    expect(mails).toHaveLength(1);
    await checkLicenceNotices(t, { now: new Date(now.getTime() + 14 * DAY), mail });
    expect(mails).toHaveLength(2);
    expect((await contact())?.links).toBe(2);
    expect((await issued()).map((row) => row.detail)).toEqual([
      { contactId, link: 1 },
      { contactId, link: 2 },
    ]);
  });

  it('logs a refused link by its ids and error code, never the address, and sends no other while it is live', async () => {
    const now = new Date();
    const address = 'link-refused@notices.example';
    const org = await createOrg('Notices: a refused link');
    const contactId = await licenceContact(org, address);
    const logged: { entry: object; msg: string }[] = [];
    let tries = 0;
    const runAt = (at: Date) =>
      checkLicenceNotices(t, {
        now: at,
        mail: {
          send(message) {
            if (message.to !== address) return Promise.resolve();
            tries += 1;
            return Promise.reject(refusal(address));
          },
        },
        logger: { error: (entry, msg) => logged.push({ entry, msg }) },
      });

    await runAt(now);
    await runAt(new Date(now.getTime() + 15 * 60_000));

    expect(tries).toBe(1);
    expect(logged.filter(({ entry }) => (entry as { orgId?: string }).orgId === org.orgId)).toEqual(
      [
        {
          msg: 'licence contact confirmation e-mail was not sent',
          entry: { orgId: org.orgId, contactId, errorCode: 'EENVELOPE' },
        },
      ],
    );
  });

  it('mails no link to a contact removed after its link was stored', async () => {
    const now = new Date();
    // Links go in address order: a-first before b-second.
    const first = 'a-first-link@notices.example';
    const second = 'b-second-link@notices.example';
    const org = await createOrg('Notices: removed before its link');
    await licenceContact(org, first);
    await licenceContact(org, second);
    const mailed: string[] = [];

    await checkLicenceNotices(t, {
      now,
      mail: {
        async send(message) {
          if (message.to !== first && message.to !== second) return;
          mailed.push(message.to);
          if (message.to !== first) return;
          await asMigratorIn(org.orgId, (migrator) =>
            migrator.query('DELETE FROM licence_contact WHERE org_id = $1 AND email = $2', [
              org.orgId,
              second,
            ]),
          );
        },
      },
    });

    // Both links were stored, so only the read before the send kept the second back.
    const issued = await readIn(
      org,
      `SELECT 1 FROM audit_event
       WHERE org_id = $1 AND action = 'org.licence_contact_confirm_issued'`,
    );
    expect(issued).toHaveLength(2);
    expect(mailed).toEqual([first]);
  });
});

describe('the licence notice job: when it may not send (design sections 4.3 and 5.2)', () => {
  it('claims nothing, sends nothing and issues no link with no mailer, or in production while LICENCE_STAFF_EMAILS is empty; with a staff address it runs in full', async () => {
    // The next 08:00 Sydney, whatever the time of day: before 09:00, so the run with a staff
    // address makes no daily list over the shared database (licence-staff-mail.test.ts has its
    // cases). The organisation locked two days before the real time, so `ended` is due by then.
    const real = Date.now();
    const eight = sydneyHourOn(sydneyDateOf(real), 8);
    const now = new Date(eight > real ? eight : sydneyHourOn(sydneyDateOf(real), 8, 1));
    const address = 'refused@notices.example';
    const unconfirmed = 'refused-unconfirmed@notices.example';
    const org = await lockedWithContact('Notices: may not send', address, new Date(real));
    await licenceContact(org, unconfirmed);
    const sent: string[] = [];
    const mail = {
      send(message: { to: string }) {
        if (message.to === address || message.to === unconfirmed) sent.push(message.to);
        return Promise.resolve();
      },
    };
    const links = () =>
      readIn<{ links: number }>(
        org,
        `SELECT confirm_links AS links FROM licence_contact
         WHERE org_id = $1 ORDER BY confirmed_at NULLS LAST`,
      );

    expect(await checkLicenceNotices(t, { now, mail: null })).toMatchObject({
      refused: 'no_mailer',
      skipped: false,
      claimed: 0,
      sent: 0,
      links: 0,
    });
    expect(
      await checkLicenceNotices(t, { now, mail, production: true, staffEmails: [] }),
    ).toMatchObject({ refused: 'no_staff_list', skipped: false, claimed: 0, sent: 0, links: 0 });
    expect(sent).toEqual([]);
    expect(await committedOf(org)).toEqual({ notices: [], steps: [] });
    expect(await links()).toEqual([{ links: 0 }, { links: 0 }]);

    const started = await checkLicenceNotices(t, {
      now,
      mail,
      production: true,
      staffEmails: ['staff@tinnox.example'],
    });
    expect(started.refused).toBeNull();
    expect(sent).toEqual([address, unconfirmed]);
    expect((await committedOf(org)).steps).toEqual(['ended attempt 1', 'ended sent 1']);
    expect(await links()).toEqual([{ links: 0 }, { links: 1 }]);
  });

  it('uses up nothing while the mail server cannot be signed in to, still closes parked rows and logs an error each time; the next run that can sign in sends everything', async () => {
    // Before 09:00 Sydney, as above: no daily list over the shared database.
    const real = Date.now();
    const eight = sydneyHourOn(sydneyDateOf(real), 8);
    const now = new Date(eight > real ? eight : sydneyHourOn(sydneyDateOf(real), 8, 1));
    const address = 'unreachable@notices.example';
    const unconfirmed = 'unreachable-unconfirmed@notices.example';
    const org = await lockedWithContact('Notices: mail unreachable', address, new Date(real));
    await licenceContact(org, unconfirmed);
    // Another organisation, whose parked screen the licence covers again: its row is to close.
    const covered = await createOrg('Notices: mail unreachable, parked', { licenceScreens: 3 });
    const display = await createDisplay(await signIn(t, covered), covered, 'Notices: covered');
    const opened = new Date(real - DAY);
    await asMigratorIn(covered.orgId, (migrator) =>
      migrator.query(
        `INSERT INTO licence_notice
           (org_id, kind, display_id, about, first_attempt_at, last_attempt_at, attempts,
            sent_at, recipients)
         VALUES ($1, 'parked', $2, $3, $3, $3, 1, $3, 1)`,
        [covered.orgId, display.id, opened],
      ),
    );
    const sent: string[] = [];
    const logged: { line: object; msg: string }[] = [];
    let checks = 0;
    const runAt = (at: Date, answer: () => Promise<void>) =>
      checkLicenceNotices(t, {
        now: at,
        // With a staff address too: nothing goes to staff either.
        staffEmails: ['staff@tinnox.example'],
        mail: {
          send(message) {
            sent.push(message.to);
            return Promise.resolve();
          },
        },
        verifyMail: () => {
          checks += 1;
          return answer();
        },
        logger: { error: (line, msg) => logged.push({ line, msg }) },
      });
    const wrongPassword = () =>
      Promise.reject(Object.assign(new Error(`535 no such user ${address}`), { code: 'EAUTH' }));
    const error = { line: { errorCode: 'EAUTH' }, msg: MAIL_UNREACHABLE };

    expect(await runAt(now, wrongPassword)).toMatchObject({
      skipped: false,
      refused: 'mail_unreachable',
      claimed: 0,
      sent: 0,
      links: 0,
      listed: 0,
      failed: 1,
      unfinished: [],
    });
    expect((await parkedOf(covered)).rows).toMatchObject([{ closed_at: now }]);
    // The next run, 15 minutes later: the server is still down, and nothing at all was due to
    // close, but the error is logged again.
    const second = new Date(now.getTime() + HOUR / 4);
    expect(await runAt(second, wrongPassword)).toMatchObject({ closed: 0, failed: 1 });
    expect(checks).toBe(2);
    expect(sent).toEqual([]);
    expect(logged).toEqual([error, error]);
    expect(await committedOf(org)).toEqual({ notices: [], steps: [] });
    expect(
      await readIn(org, 'SELECT 1 FROM licence_contact WHERE org_id = $1 AND confirm_links > 0'),
    ).toEqual([]);

    const third = new Date(second.getTime() + HOUR / 4);
    expect((await runAt(third, () => Promise.resolve())).refused).toBeNull();
    expect(sent).toEqual(expect.arrayContaining([address, unconfirmed]));
    expect((await committedOf(org)).steps).toEqual(['ended attempt 1', 'ended sent 1']);
  });

  it('asks the mail server nothing when it may not send anyway', async () => {
    let checks = 0;
    const verifyMail = () => {
      checks += 1;
      return Promise.resolve();
    };
    const mail = { send: () => Promise.resolve() };
    await checkLicenceNotices(t, { mail: null, verifyMail });
    await checkLicenceNotices(t, { mail, verifyMail, production: true, staffEmails: [] });
    expect(checks).toBe(0);
  });
});

/**
 * Now, or 09:00 Sydney today if that is later: a `parked` row opens only from 09:00 (section 4.1),
 * so every case below runs in the hours it may open one.
 */
function fromNine(): Date {
  const now = Date.now();
  return new Date(Math.max(now, sydneyHourOn(sydneyDateOf(now), 9)));
}

/** Arranging only: every licence of the organisation ends an hour ago, by the database's clock. */
async function endLicences(org: TestOrg): Promise<void> {
  await asMigratorIn(org.orgId, (client) =>
    client.query("UPDATE licence_grant SET ends_at = now() - interval '1 hour' WHERE org_id = $1", [
      org.orgId,
    ]),
  );
}

/** Arranging only: a licence for one screen from `startsAt`. */
async function licenceOneScreen(org: TestOrg, startsAt: Date): Promise<void> {
  await asMigratorIn(org.orgId, (client) =>
    client.query(
      `INSERT INTO licence_grant
         (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref,
          created_by)
       VALUES ($1, $2, 'professional', 1, $3, now() + interval '3000 days', 'contract',
               'parked-' || $2, 'api-test')`,
      [org.orgId, fixtureLicenceNumber(), startsAt],
    ),
  );
}

interface Parked {
  readonly org: TestOrg;
  readonly owner: Operator;
  /** In the order they were added: the first is live, the other two parked. */
  readonly displayIds: string[];
}

/**
 * An active organisation with three screens paired, whose licences TINNOX's staff tool has cut to
 * one screen, as licence-parked.test.ts arranges it: the two added last are parked. Its one
 * confirmed contact is `address`.
 */
async function twoParked(name: string, address: string): Promise<Parked> {
  const org = await createOrg(name, { licenceScreens: 3 });
  const owner = await signIn(t, org);
  const displayIds: string[] = [];
  for (let n = 1; n <= 3; n += 1) {
    const display = await createDisplay(owner, org, `${name} ${String(n)}`);
    await pairPlayer(t, owner, display.id);
    displayIds.push(display.id);
  }
  await endLicences(org);
  await licenceOneScreen(org, new Date(Date.now() - DAY));
  await licenceContact(org, address, new Date(Date.now() - DAY));
  return { org, owner, displayIds };
}

interface ParkedRow {
  display_id: string;
  about: Date;
  sent_at: Date | null;
  recipients: number | null;
  closed_at: Date | null;
}
interface NoticeDetail {
  kind: string;
  step: string;
  displayId?: string;
  recipients?: number;
}
/** The organisation's `parked` rows, and the audit details of every notice step, as committed. */
async function parkedOf(org: TestOrg): Promise<{ rows: ParkedRow[]; steps: NoticeDetail[] }> {
  const rows = await readIn<ParkedRow>(
    org,
    `SELECT display_id, about, sent_at, recipients, closed_at
     FROM licence_notice WHERE org_id = $1 AND kind = 'parked' ORDER BY display_id`,
  );
  const audit = await readIn<{ detail: unknown }>(
    org,
    `SELECT detail FROM audit_event
     WHERE org_id = $1 AND action = 'org.licence_notice' ORDER BY id`,
  );
  return { rows, steps: audit.map(({ detail }) => LicenceNoticeAuditDetailSchema.parse(detail)) };
}

const step = (detail: NoticeDetail): string =>
  [detail.kind, detail.step, detail.displayId ?? '', String(detail.recipients ?? '')].join(' ');

describe('the licence notice job: with holds switched off (LICENCE_HOLDS_OFF; design section 6.9)', () => {
  it('claims and mails no `held` notice until holds are on again', async () => {
    const now = new Date();
    const address = 'holds-off@notices.example';
    const org = await lockedWithContact('Notices: holds off', address, now);
    const subjects: string[] = [];
    const runAt = (at: Date, holdsOff: boolean) =>
      checkLicenceNotices(t, {
        now: at,
        holdsOff,
        mail: {
          send(message) {
            if (message.to === address) subjects.push(message.subject);
            return Promise.resolve();
          },
        },
      });
    // `ended` is handed over now, so 40 days later the hold day has passed.
    await runAt(now, false);
    subjects.length = 0;
    const past = new Date(now.getTime() + 40 * DAY);

    await runAt(past, true);
    expect(subjects).toEqual([]);
    expect((await committedOf(org)).notices.map((n) => n.kind)).toEqual(['ended']);

    await runAt(past, false);
    expect(subjects).toEqual(['Your TINNOX CMS screens now show a holding screen']);
  });
});

describe('the licence notice job: parked screens (design sections 5.2 and 6.10)', () => {
  it('claims a `parked` row for each parked screen, mails one e-mail for them all, and records each sent', async () => {
    const now = fromNine();
    const address = 'parked-two@notices.example';
    const { org, displayIds } = await twoParked('Notices: two parked', address);
    const [, b = '', c = ''] = displayIds;
    const mails: string[] = [];
    await checkLicenceNotices(t, {
      now,
      mail: {
        send(message) {
          if (message.to === address) mails.push(message.text);
          return Promise.resolve();
        },
      },
    });

    expect(mails).toHaveLength(1);
    expect(mails[0]).toContain('Notices: two parked 2');
    expect(mails[0]).toContain('Notices: two parked 3');
    const { rows, steps } = await parkedOf(org);
    expect(rows).toEqual(
      [b, c].sort().map((id) => ({
        display_id: id,
        about: now,
        sent_at: now,
        recipients: 1,
        closed_at: null,
      })),
    );
    expect(steps.map(step).sort()).toEqual(
      [
        `parked attempt ${b} `,
        `parked attempt ${c} `,
        `parked sent ${b} 1`,
        `parked sent ${c} 1`,
      ].sort(),
    );
  });

  it("closes a screen's open row once it is no longer parked, and keeps every open row while the organisation is locked", async () => {
    const now = fromNine();
    const address = 'parked-closed@notices.example';
    const { org, owner, displayIds } = await twoParked('Notices: parked closed', address);
    const [a = '', b = '', c = ''] = displayIds;
    const mail = { send: () => Promise.resolve() };
    await checkLicenceNotices(t, { now, mail });
    expect((await parkedOf(org)).rows.map((row) => row.closed_at)).toEqual([null, null]);

    // The live screen is disconnected, as licence-parked.test.ts does: the next, b, is unparked.
    const revoked = await owner.fetch(`/api/displays/${a}/revoke-player`, { method: 'POST' });
    expect(revoked.status).toBe(200);
    const later = new Date(now.getTime() + 15 * 60 * 1000);
    await checkLicenceNotices(t, { now: later, mail });
    const unparked = await parkedOf(org);
    expect(unparked.rows.find((row) => row.display_id === b)?.closed_at).toEqual(later);
    expect(unparked.rows.find((row) => row.display_id === c)?.closed_at).toBeNull();
    expect(unparked.steps.filter((d) => d.step === 'closed')).toEqual([
      expect.objectContaining({ kind: 'parked', displayId: b }),
    ]);

    // The organisation locks and nothing is parked: c's row stays open, also once it is licensed
    // again for one screen, so c is parked with its first e-mail and gets no second one.
    await endLicences(org);
    const locked = new Date(later.getTime() + 15 * 60 * 1000);
    await checkLicenceNotices(t, { now: locked, mail });
    expect((await parkedOf(org)).rows).toEqual(unparked.rows);
    await licenceOneScreen(org, locked);
    const renewed = new Date(locked.getTime() + 15 * 60 * 1000);
    await checkLicenceNotices(t, { now: renewed, mail });
    const after = await parkedOf(org);
    expect(after.rows).toEqual(unparked.rows);
    expect(after.steps.filter((d) => d.kind === 'parked')).toEqual(
      unparked.steps.filter((d) => d.kind === 'parked'),
    );
  });

  it('still closes the rows of screens no longer parked when it may not send, and claims nothing', async () => {
    const now = fromNine();
    const address = 'parked-no-mailer@notices.example';
    const { org, owner, displayIds } = await twoParked('Notices: closed with no mailer', address);
    const [a = '', b = '', c = ''] = displayIds;
    const sent: string[] = [];
    const mail = {
      send(message: { to: string }) {
        if (message.to === address) sent.push(message.to);
        return Promise.resolve();
      },
    };
    await checkLicenceNotices(t, { now, mail });
    expect(sent).toHaveLength(1);
    const opened = await parkedOf(org);
    expect(opened.rows.map((row) => row.closed_at)).toEqual([null, null]);

    // With no mailer: b is unparked, and its row closes with its audit row.
    const revoked = await owner.fetch(`/api/displays/${a}/revoke-player`, { method: 'POST' });
    expect(revoked.status).toBe(200);
    const later = new Date(now.getTime() + 15 * 60 * 1000);
    const noMailer = await checkLicenceNotices(t, { now: later, mail: null });
    expect(noMailer).toMatchObject({ refused: 'no_mailer', claimed: 0, sent: 0, links: 0 });
    expect(noMailer.closed).toBeGreaterThanOrEqual(1);
    const unparked = await parkedOf(org);
    expect(unparked.rows.find((row) => row.display_id === b)?.closed_at).toEqual(later);
    expect(unparked.rows.find((row) => row.display_id === c)?.closed_at).toBeNull();

    // In production with no staff list: b is disconnected too, so c is unparked and its row closes.
    // Then the organisation locks, and the `ended` notice now due is not claimed.
    const revokedToo = await owner.fetch(`/api/displays/${b}/revoke-player`, { method: 'POST' });
    expect(revokedToo.status).toBe(200);
    const last = new Date(later.getTime() + 15 * 60 * 1000);
    const locked = new Date(last.getTime() + 15 * 60 * 1000);
    for (const at of [last, locked]) {
      if (at === locked) await endLicences(org);
      const noStaff = await checkLicenceNotices(t, {
        now: at,
        mail,
        production: true,
        staffEmails: [],
      });
      expect(noStaff).toMatchObject({ refused: 'no_staff_list', claimed: 0, sent: 0, links: 0 });
    }
    const after = await parkedOf(org);
    expect(after.rows.find((row) => row.display_id === c)?.closed_at).toEqual(last);
    // Nothing but the two closes was written since the rows opened, and nothing more was mailed.
    expect(after.steps.slice(opened.steps.length).map(step)).toEqual([
      `parked closed ${b} `,
      `parked closed ${c} `,
    ]);
    expect(sent).toHaveLength(1);

    // With the mailer and a staff list again, the `ended` notice is claimed: it was due.
    await checkLicenceNotices(t, { now: locked, mail });
    expect((await parkedOf(org)).steps.slice(after.steps.length).map(step)).toEqual([
      'ended attempt  ',
      'ended sent  1',
    ]);
  });
});

describe('the licence notice job: a drop of the screen limit (design section 4.2)', () => {
  /**
   * The screens the `drop` e-mail names, and those the portal shows as coming to be parked, for four
   * screens and a drop ten days on from `lasting + ending` licences to `lasting`.
   */
  async function dropped(name: string, address: string, lasting: number, ending: number) {
    const now = fromNine();
    const org = await createOrg(name, { licenceScreens: 4 });
    const owner = await signIn(t, org);
    const added: string[] = [];
    for (let n = 1; n <= 4; n += 1) {
      const display = await createDisplay(owner, org, `${name} ${String(n)}`);
      await pairPlayer(t, owner, display.id);
      added.push(display.id);
    }
    // Arranging only (as the migrator; tinnox_app cannot): the list's order is the reverse of the
    // order the screens were added in, and not their ids' order, so neither stands in for it.
    await asMigratorIn(org.orgId, (client) =>
      client.query(
        `UPDATE display SET created_at = '2026-01-01T00:00:00Z'::timestamptz
           - (array_position($2::uuid[], id) * interval '1 minute')
         WHERE org_id = $1`,
        [org.orgId, added],
      ),
    );
    // From 00:00 Sydney ten days on, only the lasting licences count.
    const dropAt = new Date(endOfSydneyDay(sydneyDateOf(now.getTime() + 9 * DAY)));
    await endLicences(org);
    await asMigratorIn(org.orgId, (client) =>
      client.query(
        `INSERT INTO licence_grant
           (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref,
            created_by)
         VALUES ($1, $2, 'professional', $5, now() - interval '1 day', now() + interval '3000 days',
                 'contract', 'drop-order-a', 'api-test'),
                ($1, $3, 'professional', $6, now() - interval '1 day', $4, 'contract',
                 'drop-order-b', 'api-test')`,
        [org.orgId, fixtureLicenceNumber(), fixtureLicenceNumber(), dropAt, lasting, ending],
      ),
    );
    await licenceContact(org, address, new Date(Date.now() - DAY));
    const mails: string[] = [];
    await checkLicenceNotices(t, {
      now,
      mail: {
        send(message) {
          if (message.to === address) mails.push(message.text);
          return Promise.resolve();
        },
      },
    });
    const dropMails = mails.filter((text) => text.includes(' will be parked from that day:'));

    const list = (await (await owner.fetch('/api/displays')).json()) as {
      items: { id: string; name: string }[];
    };
    expect(list.items.map((display) => display.id)).toEqual([...added].reverse());
    const status = (await (await owner.fetch('/api/displays/status')).json()) as {
      items: { displayId: string; parkedFrom: string | null }[];
    };
    const parkedFrom = status.items
      .filter((view) => view.parkedFrom !== null)
      .map((view) => view.displayId);
    const nameOf = new Map(list.items.map((display) => [display.id, display.name]));
    expect(dropMails).toHaveLength(1);
    expect(dropMails[0]?.match(/^Screen: .*$/gm)).toEqual(
      parkedFrom.map((id) => `Screen: ${nameOf.get(id) ?? ''}`),
    );
    return { mail: dropMails[0], mails, coming: parkedFrom.map((id) => nameOf.get(id)) };
  }

  it("names the screens the drop parks in the Screens list's order, as the portal shows them", async () => {
    // Four licences, then two: the last two of the list are parked.
    const name = 'Notices: drop order';
    const { mail, mails, coming } = await dropped(name, 'drop-order@notices.example', 2, 2);
    expect(coming).toEqual([`${name} 2`, `${name} 1`]);
    expect(mails).toHaveLength(1);
    expect(mail).toContain(`${name} 2\nScreen: ${name} 1\n`);
  });

  it('with a screen parked already, names only the ones the drop adds, as the portal does', async () => {
    // Three licences, so the last of the list is parked already; then one.
    const name = 'Notices: drop, one parked';
    const { mail, coming } = await dropped(name, 'drop-parked@notices.example', 1, 2);
    expect(coming).toEqual([`${name} 3`, `${name} 2`]);
    expect(mail).toContain('If nothing changes, 2 more screens will be parked from that day:');
  });
});

describe('the licence notice job: more than one contact (design section 5.2)', () => {
  it('records a notice taken for one of two confirmed contacts as sent, for one', async () => {
    const now = new Date();
    const taken = 'two-contacts-taken@notices.example';
    const refused = 'two-contacts-refused@notices.example';
    const org = await lockedWithContact('Notices: one of two', taken, now);
    await licenceContact(org, refused, new Date(now.getTime() - DAY));
    const delivered: string[] = [];
    await checkLicenceNotices(t, {
      now,
      mail: {
        send(message) {
          if (message.to === refused) return Promise.reject(refusal(refused));
          if (message.to === taken) delivered.push(message.to);
          return Promise.resolve();
        },
      },
    });

    expect(delivered).toEqual([taken]);
    const after = await committedOf(org);
    expect(after.notices).toMatchObject([{ kind: 'ended', sent_at: now, recipients: 1 }]);
    expect(after.steps).toEqual(['ended attempt 1', 'ended sent 1']);
    const sent = await readIn<{ detail: NoticeDetail }>(
      org,
      `SELECT detail FROM audit_event
       WHERE org_id = $1 AND action = 'org.licence_notice' AND detail->>'step' = 'sent'`,
    );
    expect(sent.map(({ detail }) => detail.recipients)).toEqual([1]);
  });

  it('mails neither the notice nor a link to a contact removed during the run', async () => {
    const now = new Date();
    // Sent in address order: a-first before b-second.
    const first = 'a-first-removal@notices.example';
    const second = 'b-second-removal@notices.example';
    const unconfirmed = 'c-unconfirmed-removal@notices.example';
    const org = await lockedWithContact('Notices: removed during the run', first, now);
    await licenceContact(org, second, new Date(now.getTime() - DAY));
    await licenceContact(org, unconfirmed);
    const mine = new Set([first, second, unconfirmed]);
    const mailed: string[] = [];
    let removed = false;
    await checkLicenceNotices(t, {
      now,
      mail: {
        async send(message) {
          if (!mine.has(message.to)) return;
          // While the first contact's notice is being sent, staff remove the other two.
          if (message.to === first && !removed) {
            removed = true;
            await asMigratorIn(org.orgId, (migrator) =>
              migrator.query('DELETE FROM licence_contact WHERE org_id = $1 AND email <> $2', [
                org.orgId,
                first,
              ]),
            );
          }
          mailed.push(message.to);
        },
      },
    });

    expect(removed).toBe(true);
    expect(mailed).toEqual([first]);
    expect((await committedOf(org)).notices).toMatchObject([
      { kind: 'ended', sent_at: now, recipients: 1 },
    ]);
    const links = await readIn(
      org,
      `SELECT 1 FROM audit_event
       WHERE org_id = $1 AND action = 'org.licence_contact_confirm_issued'`,
    );
    expect(links).toEqual([]);
  });
});

describe('the licence notice job: the organisations it could not finish (design section 5.2)', () => {
  type Logged = { orgId?: string; msg: string };
  const logging = (logged: Logged[]) => ({
    error: (entry: { orgId?: string }, msg: string) => logged.push({ orgId: entry.orgId, msg }),
  });
  /** Arranging only: removes the organisation's notice rows, so its fault ends with the case. */
  const removeNotices = (org: TestOrg) =>
    asMigratorIn(org.orgId, (migrator) =>
      migrator.query('DELETE FROM licence_notice WHERE org_id = $1', [org.orgId]),
    );

  it('names an organisation whose decide read threw', async () => {
    const now = new Date();
    const address = 'unfinished-read@notices.example';
    const org = await lockedWithContact('Notices: the read throws', address, now);
    // A notice about no instant: the job's read of the organisation's notices throws on it.
    await asMigratorIn(org.orgId, (migrator) =>
      migrator.query(
        `INSERT INTO licence_notice
           (org_id, kind, about, first_attempt_at, last_attempt_at, attempts)
         VALUES ($1, 'ended', 'infinity', $2, $2, 1)`,
        [org.orgId, now],
      ),
    );
    const logged: Logged[] = [];
    const sent: string[] = [];
    try {
      const result = await checkLicenceNotices(t, {
        now,
        mail: {
          send(message) {
            if (message.to === address) sent.push(message.to);
            return Promise.resolve();
          },
        },
        logger: logging(logged),
      });
      expect(result.unfinished.filter((id) => id === org.orgId)).toEqual([org.orgId]);
      expect(result.failed).toBeGreaterThanOrEqual(1);
      expect(logged.filter((line) => line.orgId === org.orgId).map((line) => line.msg)).toEqual([
        'licence notice job failed for an organisation',
      ]);
      expect(sent).toEqual([]);
    } finally {
      await removeNotices(org);
    }
  });

  it('mails nothing for claims whose COMMIT was not confirmed, and names the organisation', async () => {
    const now = new Date();
    const address = 'unfinished-unknown@notices.example';
    const org = await lockedWithContact('Notices: the COMMIT is unknown', address, now);
    const logged: Logged[] = [];
    const sent: string[] = [];
    const mail = {
      send(message: { to: string }) {
        if (message.to === address) sent.push(message.to);
        return Promise.resolve();
      },
    };
    // The claim commits for real, and the answer to its COMMIT is lost.
    const lossy = await startTestApp({}, 1000, {
      wrapPool: (pool) =>
        faultyPool(pool, { mode: 'lost-commit-answer', at: /INSERT INTO licence_notice/ }),
    });
    try {
      const result = await checkLicenceNotices(lossy, { now, mail, logger: logging(logged) });
      expect(result.unfinished.filter((id) => id === org.orgId)).toEqual([org.orgId]);
    } finally {
      await lossy.close();
    }
    expect(logged.filter((line) => line.orgId === org.orgId).map((line) => line.msg)).toEqual([
      'licence notice claims were not confirmed for an organisation',
    ]);
    expect(sent).toEqual([]);
    expect((await committedOf(org)).steps).toEqual(['ended attempt 1']);
    // The attempt stands, so the next try is a day later.
    await checkLicenceNotices(t, { now: new Date(now.getTime() + DAY - 1), mail });
    expect(sent).toEqual([]);
    await checkLicenceNotices(t, { now: new Date(now.getTime() + DAY), mail });
    expect(sent).toEqual([address]);
  });

  it('names an organisation whose claims change rolled back, and no other', async () => {
    const now = new Date();
    const address = 'unfinished-claims@notices.example';
    const org = await lockedWithContact('Notices: the claims roll back', address, now);
    const other = await lockedWithContact(
      'Notices: finished beside it',
      'finished-beside@notices.example',
      now,
    );
    let sends = 0;
    const mail = {
      send(message: { to: string }) {
        if (message.to !== address) return Promise.resolve();
        sends += 1;
        return Promise.reject(refusal(address));
      },
    };
    const first = await checkLicenceNotices(t, { now, mail });
    expect(first.unfinished).not.toContain(org.orgId);
    expect(sends).toBe(1);
    const before = await committedOf(org);
    expect(before.steps).toEqual(['ended attempt 1']);
    // The row can take no further attempt: the next claim's UPDATE fails in the database.
    await asMigratorIn(org.orgId, (migrator) =>
      migrator.query('UPDATE licence_notice SET attempts = 2147483647 WHERE org_id = $1', [
        org.orgId,
      ]),
    );
    const logged: Logged[] = [];
    try {
      const result = await checkLicenceNotices(t, {
        now: new Date(now.getTime() + DAY),
        mail,
        logger: logging(logged),
      });
      expect(result.unfinished.filter((id) => id === org.orgId)).toEqual([org.orgId]);
      expect(result.unfinished).not.toContain(other.orgId);
      expect(logged.filter((line) => line.orgId === org.orgId).map((line) => line.msg)).toEqual([
        'licence notice claims failed for an organisation',
      ]);
      // Rolled back: no attempt was recorded and nothing was sent for it.
      expect(sends).toBe(1);
      expect((await committedOf(org)).steps).toEqual(before.steps);
      expect((await committedOf(org)).notices).toMatchObject([
        { last_attempt_at: now, sent_at: null },
      ]);
    } finally {
      await removeNotices(org);
    }
  });
});

describe('alerts:once with no mailer (design section 4.3; 2026-12-21, E5b point 9)', () => {
  it('runs the licence job close-only on the database, never the display alert check, and exits 1', async () => {
    const databaseUrl = process.env['TEST_DATABASE_URL'] ?? '';
    expect(databaseUrl).not.toBe('');
    const org = await createOrg('Notices: alerts once close-only', { licenceScreens: 3 });
    const owner = await signIn(t, org);
    const display = await createDisplay(owner, org, 'Notices: alerts once screen');
    // A `parked` row handed over a day ago for a screen the licence covers now: it is to close.
    const opened = new Date(Date.now() - DAY);
    await asMigratorIn(org.orgId, (migrator) =>
      migrator.query(
        `INSERT INTO licence_notice
           (org_id, kind, display_id, about, first_attempt_at, last_attempt_at, attempts,
            sent_at, recipients)
         VALUES ($1, 'parked', $2, $3, $3, $3, 1, $3, 1)`,
        [org.orgId, display.id, opened],
      ),
    );
    const started = Date.now();

    // The real command, with the development configuration on this test database and no mail
    // server. It runs over every organisation here, as the job does in each case of this file.
    const result = await runApiEntryPoint('src/alerts-once.ts', {
      ...apiEnvironment(developmentEnv()),
      NODE_ENV: 'development',
      LOG_LEVEL: 'info',
      DATABASE_URL: databaseUrl,
      SMTP_HOST: '',
      LICENCE_STAFF_EMAILS: '',
    });

    expect(result.code).toBe(1);
    expect(result.output).toContain('SMTP_HOST is not set: e-mail alerts are off');
    expect(result.output).toMatch(/"refused":"no_mailer".*licence notice job finished/);
    expect(result.output).not.toMatch(/display alert check/);
    expect(result.output).not.toContain('LICENCE_STAFF_EMAILS is empty in production');
    const { rows, steps } = await parkedOf(org);
    expect(rows).toEqual([
      {
        display_id: display.id,
        about: opened,
        sent_at: opened,
        recipients: 1,
        closed_at: expect.any(Date) as Date,
      },
    ]);
    expect(rows[0]?.closed_at?.getTime()).toBeGreaterThanOrEqual(started);
    // The close with its audit row, and nothing claimed for the organisation.
    expect(steps.map(step)).toEqual([`parked closed ${display.id} `]);
  }, 60_000);
});

describe("the API's own runs of the job (src/main.ts; design section 5.2)", () => {
  let folder: string;
  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'tinnox-notices-main-'));
  });
  afterAll(() => rm(folder, { recursive: true, force: true }));

  it.each([
    [
      'with no mail server: says so at start, and logs the result',
      { SMTP_HOST: '' },
      ['SMTP_HOST is not set: e-mail alerts and licence notices are off', '"refused":"no_mailer"'],
    ],
    [
      'with a mail server it cannot sign in to: logs the error and the result',
      // Nothing listens on port 1.
      { SMTP_HOST: '127.0.0.1', SMTP_PORT: '1', MAIL_FROM: 'alerts@tinnox.test' },
      [MAIL_UNREACHABLE, '"refused":"mail_unreachable"'],
    ],
  ])(
    '%s',
    async (_name, mail, lines) => {
      const databaseUrl = process.env['TEST_DATABASE_URL'] ?? '';
      expect(databaseUrl).not.toBe('');
      // No attempt and no link used up, in the line of the result.
      const finished = ['licence notice job finished', '"claimed":0', '"links":0'];
      const result = await runApiUntil([...lines, ...finished], {
        ...apiEnvironment(developmentEnv()),
        NODE_ENV: 'development',
        LOG_LEVEL: 'info',
        DATABASE_URL: databaseUrl,
        API_PORT: String(await freePort()),
        // Its own folders: at start the API removes job files its database does not know.
        MEDIA_ROOT: join(folder, 'media'),
        MEDIA_JOBS_DIR: join(folder, 'jobs'),
        ...mail,
      });
      expect(result.code).toBe(0);
    },
    60_000,
  );
});

describe('alerts:once with a mail server it cannot sign in to (design section 5.2)', () => {
  it('claims nothing in the licence job, logs the error and exits 1', async () => {
    const databaseUrl = process.env['TEST_DATABASE_URL'] ?? '';
    expect(databaseUrl).not.toBe('');
    const org = await lockedWithContact(
      'Notices: alerts once unreachable',
      'alerts-once@notices.example',
      new Date(),
    );

    const result = await runApiEntryPoint('src/alerts-once.ts', {
      ...apiEnvironment(developmentEnv()),
      NODE_ENV: 'development',
      LOG_LEVEL: 'info',
      DATABASE_URL: databaseUrl,
      // Nothing listens on port 1.
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: '1',
      MAIL_FROM: 'alerts@tinnox.test',
      LICENCE_STAFF_EMAILS: 'staff@tinnox.example',
    });

    expect(result.code).toBe(1);
    expect(result.output).toContain(MAIL_UNREACHABLE);
    expect(result.output).toMatch(
      /"refused":"mail_unreachable".*"failed":1,.*licence notice job finished/,
    );
    expect(await committedOf(org)).toEqual({ notices: [], steps: [] });
  }, 60_000);
});
