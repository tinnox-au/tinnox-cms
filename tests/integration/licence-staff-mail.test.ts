/**
 * What the licence notice job tells TINNOX staff (docs/licence-email-phase-design.md sections 4.3
 * and 4.4; slice E5b), on the real database with only the mailer replaced:
 * - a copy of each `ended`, `held` and `parked_held` e-mail handed over, one line per
 *   organisation, and none for an e-mail the provider refused;
 * - the stuck-notice e-mail: at a notice's second attempt still unrecorded, once; for
 *   `parked_held` (and `parked_hold_7`), on the second Sydney day running unsent, once per run of
 *   failing days;
 * - the daily list from 09:00 Sydney, once a day: a line per organisation nobody can warn, with
 *   its reason, an organisation the job could not finish by its id alone, and for each its
 *   `unreachable` row about the day with its audit rows; a repeat run, or a run cut short, makes
 *   none, and a list the provider refused is not tried again that day.
 *
 * The job's list of organisations (sec.display_alert_orgs()) is narrowed to this run's own, as
 * alert-episode-model.test.ts narrows the alert check's: so a run here neither reads, mails nor
 * lists an organisation of an earlier run or of another file, and its daily list costs what its
 * own organisations cost. The daily list is made once per Sydney day over the organisations the
 * job reads, so it cannot meet a day an earlier run used; its cases run 1000 days ahead and more,
 * past the days the other cases of this run use. Each case still reads only the lines of its own
 * organisations.
 */
import { randomBytes } from 'node:crypto';
import { LicenceNoticeAuditDetailSchema } from '@tinnox/contracts';
import type { Pool } from '@tinnox/db/testing';
import { sydneyDateOf, sydneyHourOn } from '@tinnox/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  asMigratorIn,
  checkLicenceNotices,
  createDisplay,
  createOrg as createAnyOrg,
  fixtureLicenceNumber,
  licenceContact,
  licenceContactWithLink,
  lockedOrg as lockedAnyOrg,
  pairPlayer,
  signIn,
  startTestApp,
  type TestApp,
  type TestOrg,
} from './support.ts';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const STAFF = ['staff-a@tinnox.example', 'staff-b@tinnox.example'];

const ALERT_ORGS = 'SELECT org_id FROM sec.display_alert_orgs()';
/** The organisations this run made: the only ones the job's list gives it. */
const ownOrgs = new Set<string>();
/** How many times the narrowing below answered: none means the job's SQL text has changed. */
let narrowed = 0;

/**
 * The application's pool, with one answer narrowed: of the organisations the job asks for, it
 * gets this run's alone. Every other statement passes through untouched.
 */
function onlyOwnOrganisations(pool: Pool): Pool {
  return new Proxy(pool, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key);
      if (typeof value !== 'function') return value;
      const method = (value as (...args: unknown[]) => unknown).bind(target);
      if (key !== 'query') return method;
      return async (...args: unknown[]) => {
        const result = (await method(...args)) as { rows: { org_id?: string }[] };
        if (args[0] !== ALERT_ORGS) return result;
        narrowed += 1;
        const rows = result.rows.filter((row) => ownOrgs.has(row.org_id ?? ''));
        return { ...result, rows, rowCount: rows.length };
      };
    },
  });
}

const own = <T extends TestOrg>(org: T): T => {
  ownOrgs.add(org.orgId);
  return org;
};
const createOrg = async (...args: Parameters<typeof createAnyOrg>) =>
  own(await createAnyOrg(...args));
const lockedOrg = async (name: string, endedAt: Date) => own(await lockedAnyOrg(name, endedAt));

let t: TestApp;
beforeAll(async () => {
  t = await startTestApp({}, 1000, { wrapPool: onlyOwnOrganisations });
});
afterAll(async () => {
  await t.close();
});

interface Mailed {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

/** The server's refusal, as Nodemailer reports one: a code, and a reply that quotes the address. */
const refusal = (to: string): Error =>
  Object.assign(new Error(`550 mailbox ${to} unavailable`), { code: 'EENVELOPE' });

/**
 * A mailer that keeps every message to a staff address and refuses those `refuse` names; every
 * other address takes its message.
 */
function staffMailer(refuse: (to: string) => boolean = () => false) {
  const staff: Mailed[] = [];
  return {
    staff,
    mail: {
      send(message: Mailed) {
        if (refuse(message.to)) return Promise.reject(refusal(message.to));
        if (STAFF.includes(message.to)) staff.push(message);
        return Promise.resolve();
      },
    },
  };
}

/** The lines of the staff e-mails of `subject` that name one of `orgs`, by first address. */
function linesOf(staff: readonly Mailed[], subject: string, orgs: readonly TestOrg[]): string[] {
  return staff
    .filter((m) => m.to === STAFF[0] && m.subject === subject)
    .flatMap((m) => m.text.split('\n'))
    .filter((line) => orgs.some((org) => line.startsWith(org.orgId)));
}

async function readIn<R>(org: TestOrg, text: string): Promise<R[]> {
  let rows: R[] = [];
  await asMigratorIn(org.orgId, async (client) => {
    rows = (await client.query(text, [org.orgId])).rows as R[];
  });
  return rows;
}

/** An organisation locked since `endedAt` with one confirmed contact at `address`. */
async function lockedWithContact(name: string, address: string, endedAt: Date): Promise<TestOrg> {
  const org = await lockedOrg(name, endedAt);
  await licenceContact(org, address, new Date(endedAt.getTime() - DAY));
  return org;
}

/**
 * An organisation with three screens whose licence TINNOX's staff tool cut to one, until 3000 days
 * from now: the two screens added last are parked.
 */
async function overLimit(name: string): Promise<{ org: TestOrg; displayIds: string[] }> {
  const org = await createOrg(name, { licenceScreens: 3 });
  const owner = await signIn(t, org);
  const displayIds: string[] = [];
  for (let n = 1; n <= 3; n += 1) {
    const display = await createDisplay(owner, org, `${name} ${String(n)}`);
    await pairPlayer(t, owner, display.id);
    displayIds.push(display.id);
  }
  await asMigratorIn(org.orgId, async (migrator) => {
    await migrator.query(
      "UPDATE licence_grant SET ends_at = now() - interval '1 hour' WHERE org_id = $1",
      [org.orgId],
    );
    await migrator.query(
      `INSERT INTO licence_grant
         (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref,
          created_by)
       VALUES ($1, $2, 'professional', 1, now() - interval '1 day', now() + interval '3000 days',
               'contract', 'staff-mail', 'api-test')`,
      [org.orgId, fixtureLicenceNumber()],
    );
  });
  return { org, displayIds };
}

const COPIES = 'TINNOX CMS licence notices sent';
const STUCK = 'TINNOX CMS licence notice not recorded';
const LIST = 'TINNOX CMS licence notices: organisations nobody can warn';

describe('staff copies (design section 4.3 item 1)', () => {
  it('copies each `ended` e-mail handed over, one line per organisation, and none the provider refused', async () => {
    const now = new Date();
    const taken = 'copy-taken@staff-mail.example';
    const refused = 'copy-refused@staff-mail.example';
    const sent = await lockedWithContact(
      'Staff mail: copied',
      taken,
      new Date(now.getTime() - DAY),
    );
    const failed = await lockedWithContact(
      'Staff mail: not copied',
      refused,
      new Date(now.getTime() - DAY),
    );
    const { staff, mail } = staffMailer((to) => to === refused || to === STAFF[1]);
    const logged: { entry: object; msg: string }[] = [];

    await checkLicenceNotices(t, {
      now,
      mail,
      staffEmails: STAFF,
      logger: { error: (entry, msg) => logged.push({ entry, msg }) },
    });

    expect(linesOf(staff, COPIES, [sent, failed])).toEqual([
      `${sent.orgId}, 'licence or trial has ended' e-mail sent: Staff mail: copied`,
    ]);
    expect(staff.filter((m) => m.subject === COPIES)).toHaveLength(1);
    // The staff address that refused is logged by the e-mail, the ids of the organisations it
    // named and the error code alone (2026-12-21, E5b point 3).
    expect(
      logged.filter(
        ({ msg, entry }) =>
          msg === 'licence staff e-mail was not sent' &&
          (entry as { mail?: string }).mail === 'copies',
      ),
    ).toEqual([
      {
        msg: 'licence staff e-mail was not sent',
        entry: { mail: 'copies', orgIds: [sent.orgId], errorCode: 'EENVELOPE' },
      },
    ]);
  });
});

describe('the stuck-notice e-mail (design sections 4.3 item 3 and 5.2)', () => {
  it('tells staff once, at the second attempt still unrecorded, and not at the third', async () => {
    const now = new Date();
    const address = 'stuck@staff-mail.example';
    const org = await lockedWithContact(
      'Staff mail: stuck',
      address,
      new Date(now.getTime() - 2 * DAY),
    );
    const logged: { entry: object; msg: string }[] = [];
    // The second staff address refuses every staff e-mail: its refusal is logged.
    const runAt = async (at: Date) => {
      const { staff, mail } = staffMailer((to) => to === address || to === STAFF[1]);
      await checkLicenceNotices(t, {
        now: at,
        mail,
        staffEmails: STAFF,
        logger: { error: (entry, msg) => logged.push({ entry, msg }) },
      });
      return linesOf(staff, STUCK, [org]);
    };

    expect(await runAt(now)).toEqual([]);
    expect(await runAt(new Date(now.getTime() + DAY))).toEqual([
      `${org.orgId}, ended not recorded: Staff mail: stuck`,
    ]);
    // The refused stuck-notice e-mail is logged with the ids it named, never a name or address.
    const stuckRefusals = logged.filter(
      ({ msg, entry }) =>
        msg === 'licence staff e-mail was not sent' &&
        (entry as { mail?: string }).mail === 'stuck',
    );
    expect(stuckRefusals).toHaveLength(1);
    expect((stuckRefusals[0]?.entry as { orgIds: string[] }).orgIds).toContain(org.orgId);
    expect(JSON.stringify(stuckRefusals)).not.toMatch(/@|Staff mail/);
    expect(await runAt(new Date(now.getTime() + 2 * DAY))).toEqual([]);
    const attempts = await readIn<{ attempts: number; sent_at: Date | null }>(
      org,
      "SELECT attempts, sent_at FROM licence_notice WHERE org_id = $1 AND kind = 'ended'",
    );
    expect(attempts).toEqual([{ attempts: 3, sent_at: null }]);
  });

  it('does not tell staff when the second attempt is taken', async () => {
    const now = new Date();
    const address = 'unstuck@staff-mail.example';
    const org = await lockedWithContact(
      'Staff mail: second attempt taken',
      address,
      new Date(now.getTime() - 2 * DAY),
    );
    const first = staffMailer((to) => to === address);
    await checkLicenceNotices(t, { now, mail: first.mail, staffEmails: STAFF });
    const second = staffMailer();
    await checkLicenceNotices(t, {
      now: new Date(now.getTime() + DAY),
      mail: second.mail,
      staffEmails: STAFF,
    });
    expect(linesOf([...first.staff, ...second.staff], STUCK, [org])).toEqual([]);
    expect(linesOf(second.staff, COPIES, [org])).toEqual([
      `${org.orgId}, 'licence or trial has ended' e-mail sent: Staff mail: second attempt taken`,
    ]);
  });

  it('tells staff of `parked_held` on the second Sydney day running unsent, not on the third, and copies it once taken', async () => {
    const address = 'parked-held@staff-mail.example';
    const name = 'Staff mail: parked held';
    const { org, displayIds } = await overLimit(name);
    // Their `parked` e-mail went 40 days ago, so their holding screen has begun.
    const parkedSince = new Date(Date.now() - 40 * DAY);
    await asMigratorIn(org.orgId, async (migrator) => {
      for (const displayId of displayIds.slice(1)) {
        await migrator.query(
          `INSERT INTO licence_notice
             (org_id, kind, display_id, about, first_attempt_at, last_attempt_at, attempts,
              sent_at, recipients)
           VALUES ($1, 'parked', $2, $3, $3, $3, 1, $3, 1)`,
          [org.orgId, displayId, parkedSince],
        );
      }
    });
    await licenceContact(org, address, parkedSince);
    // 10:00 Sydney on four days running, from tomorrow: whole calendar days, whatever the clock.
    const today = sydneyDateOf(Date.now());
    const day = (n: number) => new Date(sydneyHourOn(today, 10, n));
    const runOn = async (n: number, refuse: boolean) => {
      const { staff, mail } = staffMailer((to) => refuse && to === address);
      await checkLicenceNotices(t, { now: day(n), mail, staffEmails: STAFF });
      return { stuck: linesOf(staff, STUCK, [org]), copies: linesOf(staff, COPIES, [org]) };
    };

    expect(await runOn(1, true)).toEqual({ stuck: [], copies: [] });
    expect(await runOn(2, true)).toEqual({
      stuck: [`${org.orgId}, parked_held not recorded: ${name}`],
      copies: [],
    });
    expect(await runOn(3, true)).toEqual({ stuck: [], copies: [] });
    expect(await runOn(4, false)).toEqual({
      stuck: [],
      copies: [`${org.orgId}, 'parked screens now show a holding screen' e-mail sent: ${name}`],
    });
    const rows = await readIn<{ attempts: number; sent: boolean }>(
      org,
      `SELECT attempts, sent_at IS NOT NULL AS sent FROM licence_notice
       WHERE org_id = $1 AND kind = 'parked_held' ORDER BY about`,
    );
    expect(rows).toEqual([
      { attempts: 1, sent: false },
      { attempts: 1, sent: false },
      { attempts: 1, sent: false },
      { attempts: 1, sent: true },
    ]);
  });
});

describe('the daily list (design section 4.4)', () => {
  // A Sydney day years ahead of the other cases' days: the list is made once a day over the
  // organisations the job reads, which are this run's alone.
  const offset = 1000;
  const today = sydneyDateOf(Date.now());
  const at = (hour: number, minute = 0, days = 0) =>
    new Date(sydneyHourOn(today, hour, offset + days) + minute * 60_000);
  const dayStart = (days = 0) => new Date(sydneyHourOn(today, 0, offset + days));

  interface UnreachableRow {
    about: Date;
    attempts: number;
    sent_at: Date | null;
    recipients: number | null;
  }
  const unreachableOf = (org: TestOrg) =>
    readIn<UnreachableRow>(
      org,
      `SELECT about, attempts, sent_at, recipients FROM licence_notice
       WHERE org_id = $1 AND kind = 'unreachable' ORDER BY about`,
    );
  const auditOf = async (org: TestOrg) =>
    (
      await readIn<{ detail: unknown }>(
        org,
        `SELECT detail FROM audit_event
         WHERE org_id = $1 AND action = 'org.licence_notice' AND detail->>'kind' = 'unreachable'
         ORDER BY id`,
      )
    )
      .map(({ detail }) => LicenceNoticeAuditDetailSchema.parse(detail))
      .map((detail) =>
        [detail.step, String(detail.attempt), String(detail.recipients ?? '')].join(' '),
      );

  it('names, once a day from 09:00, each organisation nobody can warn and why, with its record and audit rows', async () => {
    const lockedAt = new Date(at(10).getTime() - 2 * DAY);
    const noContact = await lockedOrg('Staff list: no contact', lockedAt);
    const noneConfirmed = await lockedOrg('Staff list: none confirmed', lockedAt);
    await licenceContact(noneConfirmed, 'none-confirmed@staff-mail.example');
    const linksSpent = await lockedOrg('Staff list: three links', lockedAt);
    const spent = await licenceContactWithLink(
      linksSpent,
      'three-links@staff-mail.example',
      new Date(lockedAt.getTime() - DAY),
    );
    await asMigratorIn(linksSpent.orgId, async (migrator) => {
      for (let n = 0; n < 2; n += 1) {
        await migrator.query(
          `UPDATE licence_contact
           SET confirm_token_hash = $2, confirm_expires_at = $3, confirm_links = confirm_links + 1
           WHERE id = $1`,
          [spent.id, randomBytes(32), new Date(lockedAt.getTime() - DAY)],
        );
      }
    });
    const refusedAddress = 'not-handed-over@staff-mail.example';
    const notHandedOver = await lockedWithContact(
      'Staff list: not handed over',
      refusedAddress,
      lockedAt,
    );
    const reachable = await lockedWithContact(
      'Staff list: reachable',
      'reachable@staff-mail.example',
      lockedAt,
    );
    const failing = await lockedWithContact(
      'Staff list: the read throws',
      'read-throws@staff-mail.example',
      lockedAt,
    );
    // A notice about no instant: the job's read of this organisation's notices throws on it.
    await asMigratorIn(failing.orgId, (migrator) =>
      migrator.query(
        `INSERT INTO licence_notice
           (org_id, kind, about, first_attempt_at, last_attempt_at, attempts)
         VALUES ($1, 'ended', 'infinity', $2, $2, 1)`,
        [failing.orgId, lockedAt],
      ),
    );
    // An organisation whose claims change rolls back: its unsent `ended` row can take no further
    // attempt, so each run's claim of it fails in the database.
    const rollsBack = await lockedWithContact(
      'Staff list: the claims roll back',
      'claims-roll-back@staff-mail.example',
      lockedAt,
    );
    await asMigratorIn(rollsBack.orgId, (migrator) =>
      migrator.query(
        `INSERT INTO licence_notice
           (org_id, kind, about, first_attempt_at, last_attempt_at, attempts)
         VALUES ($1, 'ended', $2, $3, $3, 2147483647)`,
        [rollsBack.orgId, lockedAt, new Date(lockedAt.getTime() + HOUR)],
      ),
    );
    const mine = [
      noContact,
      noneConfirmed,
      linksSpent,
      notHandedOver,
      reachable,
      failing,
      rollsBack,
    ];
    const run = async (now: Date, extra: { shouldStop?: () => boolean } = {}) => {
      const { staff, mail } = staffMailer((to) => to === refusedAddress);
      const result = await checkLicenceNotices(t, { now, mail, staffEmails: STAFF, ...extra });
      return { result, staff, lines: linesOf(staff, LIST, mine) };
    };

    try {
      // Before 09:00, no list; the `ended` notice of the one with a confirmed contact is tried.
      const early = await run(at(8, 45));
      expect(early.lines).toEqual([]);
      expect(early.result.listed).toBe(0);
      // A run cut short makes no list.
      const cut = await run(at(10), { shouldStop: () => true });
      expect(cut.staff.filter((m) => m.subject === LIST)).toEqual([]);
      // Nor does one told to stop once it has been over the last organisation.
      let asked = 0;
      const stopped = await run(at(10), { shouldStop: () => (asked += 1) > ownOrgs.size });
      expect(stopped.staff.filter((m) => m.subject === LIST)).toEqual([]);
      expect(asked).toBe(ownOrgs.size + 1);

      const narrowedBefore = narrowed;
      const listed = await run(at(10));
      expect(narrowed).toBe(narrowedBefore + 1);
      expect(listed.result.unfinished).toEqual(
        expect.arrayContaining([failing.orgId, rollsBack.orgId]),
      );
      // Every line of the list is about an organisation of this run: the narrowing held.
      const listLines = listed.staff
        .filter((m) => m.to === STAFF[0] && m.subject === LIST)
        .flatMap((m) => m.text.split('\n'))
        .filter((line) => /^[0-9a-f]{8}-/.test(line));
      expect(listLines.length).toBeGreaterThan(0);
      expect(listLines.filter((line) => !ownOrgs.has(line.slice(0, 36)))).toEqual([]);
      expect(listed.staff.filter((m) => m.subject === LIST).map((m) => m.to)).toEqual(STAFF);
      expect(listed.lines.sort()).toEqual(
        [
          `${noContact.orgId}, no contact: Staff list: no contact`,
          `${noneConfirmed.orgId}, none confirmed: Staff list: none confirmed`,
          `${linksSpent.orgId}, three links unanswered: Staff list: three links`,
          `${notHandedOver.orgId}, not handed over: Staff list: not handed over`,
          `${failing.orgId}, not checked: the notice job failed for this organisation`,
          `${rollsBack.orgId}, not checked: the notice job failed for this organisation`,
        ].sort(),
      );
      for (const org of mine.filter((o) => o !== reachable)) {
        expect(await unreachableOf(org)).toEqual([
          { about: dayStart(), attempts: 1, sent_at: at(10), recipients: 2 },
        ]);
        // The row keeps the staff-address count; its audit detail leaves it out (E5b point 8).
        expect(await auditOf(org)).toEqual(['attempt 1 ', 'sent 1 ']);
      }
      expect(await unreachableOf(reachable)).toEqual([]);

      // Once a day: a later run that day, or a second runner after it, sends no second list,
      // even for an organisation nobody can warn since the list went; it waits for the next.
      const late = await lockedOrg('Staff list: after the list', lockedAt);
      const again = await run(at(10, 15));
      expect(again.staff.filter((m) => m.subject === LIST)).toEqual([]);
      expect(again.result.listed).toBe(0);
      expect(await unreachableOf(noContact)).toHaveLength(1);
      expect(await unreachableOf(late)).toEqual([]);

      // The next day, a list the provider refuses is recorded as tried, and not tried again.
      const refusedList = staffMailer((to) => to === refusedAddress || STAFF.includes(to));
      const logged: { entry: object; msg: string }[] = [];
      await checkLicenceNotices(t, {
        now: at(10, 0, 1),
        mail: refusedList.mail,
        staffEmails: STAFF,
        logger: { error: (entry, msg) => logged.push({ entry, msg }) },
      });
      // Each refusal names the organisations on the list by id alone (E5b point 3).
      const listRefusals = logged.filter(
        ({ msg, entry }) =>
          msg === 'licence staff e-mail was not sent' &&
          (entry as { mail?: string }).mail === 'daily_list',
      );
      expect(listRefusals).toHaveLength(STAFF.length);
      for (const { entry } of listRefusals) {
        expect((entry as { orgIds: string[] }).orgIds).toEqual(
          expect.arrayContaining([noContact.orgId, late.orgId, failing.orgId]),
        );
      }
      expect(JSON.stringify(listRefusals)).not.toMatch(/@|Staff list/);
      const retried = await run(at(10, 15, 1));
      expect(retried.lines).toEqual([]);
      expect(await unreachableOf(noContact)).toEqual([
        { about: dayStart(), attempts: 1, sent_at: at(10), recipients: 2 },
        { about: dayStart(1), attempts: 1, sent_at: null, recipients: null },
      ]);
      expect(await auditOf(noContact)).toEqual(['attempt 1 ', 'sent 1 ', 'attempt 1 ']);
      expect(await unreachableOf(late)).toEqual([
        { about: dayStart(1), attempts: 1, sent_at: null, recipients: null },
      ]);
    } finally {
      await asMigratorIn(failing.orgId, (migrator) =>
        migrator.query("DELETE FROM licence_notice WHERE org_id = $1 AND about = 'infinity'", [
          failing.orgId,
        ]),
      );
      await asMigratorIn(rollsBack.orgId, (migrator) =>
        migrator.query('DELETE FROM licence_notice WHERE org_id = $1 AND attempts = 2147483647', [
          rollsBack.orgId,
        ]),
      );
    }
  });

  it('does not name an organisation whose `ended` or `parked` e-mail is handed over late, in the run that makes the list', async () => {
    const address = 'handed-over-late@staff-mail.example';
    // The day the notices are first due; the first try is refused, and the next is 24 hours later,
    // which is the next Sydney day in summer and winter time alike.
    const day = 10;
    const first = at(10, 0, day);
    const next = new Date(first.getTime() + DAY);
    const ended = await lockedWithContact('Staff list: ended, late', address, dayStart(day));
    const { org: parked } = await overLimit('Staff list: parked, late');
    await licenceContact(parked, address, dayStart(day));
    // Nobody to warn: that it is named shows that a run made the day's list.
    const control = await lockedOrg('Staff list: no contact, that day', dayStart(day));
    const named = `${control.orgId}, no contact: Staff list: no contact, that day`;
    const run = async (now: Date, refuse: boolean) => {
      const { staff, mail } = staffMailer((to) => refuse && to === address);
      await checkLicenceNotices(t, { now, mail, staffEmails: STAFF });
      return linesOf(staff, LIST, [ended, parked, control]);
    };
    const noticesOf = (org: TestOrg) =>
      readIn(
        org,
        `SELECT kind, attempts, sent_at FROM licence_notice
         WHERE org_id = $1 AND kind IN ('ended', 'parked', 'unreachable') ORDER BY kind`,
      );

    expect(await run(first, true)).toEqual([named]);
    expect(await run(next, false)).toEqual([named]);
    const sent = { attempts: 2, sent_at: next };
    expect(await noticesOf(ended)).toEqual([{ kind: 'ended', ...sent }]);
    expect(await noticesOf(parked)).toEqual([
      { kind: 'parked', ...sent },
      { kind: 'parked', ...sent },
    ]);
  });
});
