/**
 * Copied players, the job's side (docs/licence-copied-players-design.md section 6.4; RES-137):
 * which episodes one claim takes, what it returns for the audit row and the staff e-mail, and that
 * the customer's activity log does not show the row. The heartbeat's side, which opens the
 * episodes, is copied-players.integration.test.ts; here an episode is written as it leaves one.
 */
import type { AuditListResponse } from '@tinnox/contracts';
import { withSessionLock, type AuditInput } from '@tinnox/db';
import { auditScoped, whileAuditFails, withOrg } from '@tinnox/db/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { claimCopyEpisodes, type CopyEpisode } from '../src/copy-episodes.ts';
import type { MailMessage } from '../src/mail.ts';
import {
  checkCopyEpisodes,
  createDisplay,
  createOrg,
  faultHarness,
  openCopyEpisode,
  pairPlayer,
  signIn,
  startTestApp,
  type Operator,
  type TestApp,
  type TestOrg,
} from './support.ts';

const FIRST = new Date('2026-12-26T05:00:00.123Z');
const LATER = new Date('2026-12-28T05:00:00.456Z');
/** A shutdown before every staff address was mailed about these screens. */
const UNMAILED =
  'copy episodes job stopped: copied player e-mails about these screens were not all sent';

describe('the copy_episodes job', () => {
  const faults = faultHarness();
  let t: TestApp;
  let org: TestOrg;
  let operator: Operator;

  beforeAll(async () => {
    t = await startTestApp({}, 1000, { wrapPool: faults.wrapPool });
    org = await createOrg('Copy episodes');
    operator = await signIn(t, org);
  });
  afterEach(() => {
    faults.disarmAll();
  });
  afterAll(async () => {
    await t.close();
  });

  const pool = () => t.testSql('writes an episode as a heartbeat leaves it, and claims it');
  /** A paired screen whose player has an episode of copies that began at `firstSeenAt`. */
  async function copied(name: string, firstSeenAt = FIRST, o = org, by = operator) {
    const display = await createDisplay(by, o, name);
    const player = await pairPlayer(t, by, display.id);
    await openCopyEpisode(t, o, display.id, player.registrationId, firstSeenAt);
    return display.id;
  }
  /** One claim, committed, for a list of `staff` addresses. */
  const claim = (staff = 0, o = org) =>
    withOrg(pool(), o.orgId, (tx) => claimCopyEpisodes(tx, staff));

  it('[B26.9] takes an episode once, with the screen, the site and the organisation, and one audit row', async () => {
    const id = await copied('Lobby');
    const { value, audit } = await claim(2);
    expect(value).toEqual([
      {
        displayId: id,
        screenName: 'Lobby',
        siteName: expect.any(String) as string,
        orgName: expect.stringContaining('Copy episodes') as string,
        firstSeenAt: FIRST,
      } satisfies CopyEpisode,
    ]);
    expect(audit).toEqual([
      {
        actorType: 'system',
        actorId: null,
        action: 'org.licence_copies_seen',
        objectType: 'display',
        objectId: id,
        result: 'success',
        detail: { staff: 2 },
      },
    ]);
    // The same episode, still going on: nothing.
    const again = await claim(2);
    expect(again.value).toEqual([]);
    expect(Array.isArray(again.audit)).toBe(false);
  });

  it('takes the next episode of the same screen', async () => {
    const id = await copied('Two episodes');
    expect((await claim()).value.map((e) => e.displayId)).toEqual([id]);
    await withOrg(pool(), org.orgId, (tx) =>
      tx.query(
        `UPDATE display_delivery SET copies_first_seen_at = $2, copies_last_seen_at = $2
         WHERE display_id = $1`,
        [id, LATER],
      ),
    );
    expect((await claim()).value).toMatchObject([{ displayId: id, firstSeenAt: LATER }]);
    expect((await claim()).value).toEqual([]);
  });

  it('takes an episode that began before the recorded one, by a clock set back', async () => {
    const id = await copied('Clock set back');
    expect((await claim()).value.map((e) => e.displayId)).toEqual([id]);
    const earlier = new Date(FIRST.getTime() - 48 * 60 * 60_000);
    await withOrg(pool(), org.orgId, (tx) =>
      tx.query(
        `UPDATE display_delivery SET copies_first_seen_at = $2, copies_last_seen_at = $2
         WHERE display_id = $1`,
        [id, earlier],
      ),
    );
    expect((await claim()).value).toMatchObject([{ displayId: id, firstSeenAt: earlier }]);
    expect((await claim()).value).toEqual([]);
  });

  it('takes one episode for one of two claims that run at once', async () => {
    const id = await copied('Claimed twice');
    const both = await Promise.all([claim(), claim()]);
    expect(both.flatMap((c) => c.value.map((e) => e.displayId))).toEqual([id]);
  });

  it('leaves the episode of a revoked player, and a screen with none', async () => {
    const id = await copied('Revoked');
    const none = await createDisplay(operator, org, 'No copies');
    await pairPlayer(t, operator, none.id);
    const revoked = await operator.fetch(`/api/displays/${id}/revoke-player`, { method: 'POST' });
    expect(revoked.status).toBe(200);
    expect((await claim()).value).toEqual([]);
  });

  it('takes nothing of another organisation', async () => {
    const other = await createOrg('Copy episodes, other');
    const theirs = await copied('Theirs', FIRST, other, await signIn(t, other));
    expect((await claim()).value).toEqual([]);
    expect((await claim(0, other)).value.map((e) => e.displayId)).toEqual([theirs]);
  });

  it("[B26.9] leaves the row out of the customer's activity log, for an Owner and under every filter", async () => {
    const id = await copied('Not in the log');
    const { audit } = await claim();
    await withOrg(pool(), org.orgId, async (tx) => {
      for (const event of audit as AuditInput[]) await auditScoped(tx, event);
      const { rows } = await tx.query(
        "SELECT 1 FROM audit_event WHERE action = 'org.licence_copies_seen' AND object_id = $1",
        [id],
      );
      expect(rows).toHaveLength(1);
    });
    for (const query of ['', '&category=org', '&result=success', '&category=org&result=success']) {
      const response = await operator.fetch(`/api/audit?limit=100${query}`);
      expect(response.status, query).toBe(200);
      const { items } = (await response.json()) as AuditListResponse;
      expect(items.map((item) => item.action)).not.toContain('org.licence_copies_seen');
      // The list is not empty for another reason: the organisation's other rows are there.
      if (!query.includes('category')) expect(items.length, query).toBeGreaterThan(0);
    }
  });

  /** What is kept of a screen: whether its episode is marked, and the details of its rows. */
  const kept = (displayId: string, o = org) =>
    withOrg(pool(), o.orgId, async (tx) => {
      const { rows } = await tx.query<{ marked: boolean; details: unknown[] }>(
        `SELECT coalesce(dd.copies_recorded_for = dd.copies_first_seen_at, false) AS marked,
                ARRAY(SELECT ae.detail FROM audit_event ae
                      WHERE ae.org_id = dd.org_id AND ae.object_id = dd.display_id::text
                        AND ae.action = 'org.licence_copies_seen' ORDER BY ae.id) AS details
         FROM display_delivery dd WHERE dd.display_id = $1`,
        [displayId],
      );
      return rows[0];
    });
  /** The mailer and the log of one run, as far as they concern `displayId`. */
  const stage = () => {
    const sent: MailMessage[] = [];
    const lines: { level: string; fields: Record<string, unknown>; message: string }[] = [];
    const line = (level: string) => (fields: object, message: string) => {
      lines.push({ level, fields: { ...fields }, message });
    };
    return {
      sent,
      lines,
      mail: {
        send: (message: MailMessage) => {
          sent.push(message);
          return Promise.resolve();
        },
      },
      logger: { warn: line('warn'), error: line('error') },
      about: (displayId: string) => ({
        mail: sent.filter((message) => message.subject.includes(displayId)).map((m) => m.to),
        lines: lines.filter((l) => l.fields['displayId'] === displayId),
      }),
    };
  };
  const STAFF = ['staff-a@tinnox.example', 'staff-b@tinnox.example'];

  it('[B26.9] marks an episode and writes its audit row together, without a mail server too, once', async () => {
    const id = await copied('Recorded without mail');
    const run = stage();
    const first = await checkCopyEpisodes(t, {
      mail: null,
      staffEmails: STAFF,
      logger: run.logger,
    });
    expect(first).toMatchObject({ skipped: false, failed: 0 });
    expect(first.recorded).toBeGreaterThan(0);
    expect(await kept(id)).toEqual({ marked: true, details: [{ staff: 0 }] });
    // One warning an episode: ids and the time, and no name.
    expect(run.about(id).lines).toEqual([
      {
        level: 'warn',
        fields: { orgId: org.orgId, displayId: id, firstSeenAt: FIRST.toISOString() },
        message: 'copies of one player were seen',
      },
    ]);
    await checkCopyEpisodes(t, { mail: null, logger: run.logger });
    expect(await kept(id)).toEqual({ marked: true, details: [{ staff: 0 }] });
    expect(run.about(id).lines).toHaveLength(1);
  });

  it('mails each staff address once, after the row says how many', async () => {
    const id = await copied('Recorded with mail');
    const run = stage();
    await checkCopyEpisodes(t, { ...run, staffEmails: STAFF });
    await checkCopyEpisodes(t, { ...run, staffEmails: STAFF });
    expect(run.about(id).mail).toEqual(STAFF);
    expect(await kept(id)).toEqual({ marked: true, details: [{ staff: 2 }] });
  });

  it('records with mail and no staff address, and logs one error for the run', async () => {
    const ids = [await copied('No staff, one'), await copied('No staff, two')];
    const run = stage();
    await checkCopyEpisodes(t, { ...run, staffEmails: [] });
    for (const id of ids) expect(await kept(id)).toEqual({ marked: true, details: [{ staff: 0 }] });
    expect(run.sent).toEqual([]);
    expect(run.lines.filter((l) => l.level === 'error').map((l) => l.message)).toEqual([
      'LICENCE_STAFF_EMAILS is empty: copied players were recorded and nobody was e-mailed',
    ]);
  });

  it('[B26.9] keeps neither the mark nor the row when the row cannot be written, and tries again', async () => {
    const id = await copied('Audit row refused');
    const run = stage();
    const { result, refused } = await whileAuditFails(
      process.env['TEST_DATABASE_MIGRATOR_URL'] ?? '',
      'org.licence_copies_seen',
      () => checkCopyEpisodes(t, { ...run, staffEmails: STAFF }),
    );
    expect(refused).toBeGreaterThan(0);
    expect(result.failed).toBeGreaterThan(0);
    expect(await kept(id)).toEqual({ marked: false, details: [] });
    expect(run.about(id).mail).toEqual([]);
    await checkCopyEpisodes(t, { ...run, staffEmails: STAFF });
    expect(await kept(id)).toEqual({ marked: true, details: [{ staff: 2 }] });
    expect(run.about(id).mail).toEqual(STAFF);
  });

  it('keeps neither when the connection is lost after the row is written, before the commit', async () => {
    await checkCopyEpisodes(t, { mail: null });
    const id = await copied('Lost before the commit');
    const run = stage();
    // The first COMMIT after an audit row: only this organisation has an episode to record.
    let rowWritten = false;
    const lost = faults.arm({
      mode: 'backend-killed',
      at: (text) => {
        rowWritten ||= /INSERT INTO audit_event/.test(text);
        return rowWritten && text.startsWith('COMMIT');
      },
    });
    const result = await checkCopyEpisodes(t, { ...run, staffEmails: STAFF });
    await lost.delivered;
    expect(result).toMatchObject({ recorded: 0, failed: 1 });
    expect(await kept(id)).toEqual({ marked: false, details: [] });
    expect(run.about(id).mail).toEqual([]);
    await checkCopyEpisodes(t, { mail: null });
    expect(await kept(id)).toEqual({ marked: true, details: [{ staff: 0 }] });
  });

  it('mails nobody for a claim whose commit was not confirmed, and goes on to the next organisation', async () => {
    await checkCopyEpisodes(t, { mail: null });
    const other = await createOrg('Copy episodes, goes on');
    const ids = [
      await copied('Answer lost'),
      await copied('Goes on', FIRST, other, await signIn(t, other)),
    ] as const;
    const run = stage();
    // It strikes once, at whichever of the two is visited first.
    const lost = faults.arm({ mode: 'lost-commit-answer', at: /INSERT INTO audit_event/ });
    const result = await checkCopyEpisodes(t, { ...run, staffEmails: STAFF });
    expect((await lost.delivered).commitTag).toBe('COMMIT');
    expect(result).toMatchObject({ recorded: 1, failed: 1 });
    // Both committed, each mark with its row; only the confirmed one was mailed and logged.
    expect(await kept(ids[0])).toEqual({ marked: true, details: [{ staff: 2 }] });
    expect(await kept(ids[1], other)).toEqual({ marked: true, details: [{ staff: 2 }] });
    expect(ids.map((id) => run.about(id).mail.length).sort()).toEqual([0, 2]);
    expect(run.lines.filter((l) => l.level === 'error').map((l) => l.message)).toEqual([
      'copied players were not confirmed as recorded for an organisation; no e-mail was sent for them',
    ]);
  });

  it('records every organisation before it mails: a mail server that does not answer delays none', async () => {
    await checkCopyEpisodes(t, { mail: null });
    const other = await createOrg('Copy episodes, slow mail');
    const ids = [
      await copied('Slow mail'),
      await copied('Slow mail too', FIRST, other, await signIn(t, other)),
    ] as const;
    const run = stage();
    let answer: () => void = () => undefined;
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    let asked: () => void = () => undefined;
    const firstMail = new Promise<void>((resolve) => {
      asked = resolve;
    });
    const running = checkCopyEpisodes(t, {
      ...run,
      staffEmails: STAFF,
      mail: {
        send: async (message) => {
          asked();
          await answered;
          await run.mail.send(message);
        },
      },
    });
    try {
      await firstMail;
      expect(await kept(ids[0])).toMatchObject({ marked: true });
      expect(await kept(ids[1], other)).toMatchObject({ marked: true });
      // The lock is free too, so another instance goes on recording.
      expect(await checkCopyEpisodes(t, { mail: null })).toMatchObject({ skipped: false });
    } finally {
      answer();
    }
    expect(await running).toMatchObject({ recorded: 2, failed: 0 });
    expect(ids.map((id) => run.about(id).mail)).toEqual([STAFF, STAFF]);
  });

  it('counts a refused e-mail as failed, and no later run sends it again', async () => {
    await checkCopyEpisodes(t, { mail: null });
    const id = await copied('Mail refused');
    const run = stage();
    const refusing = { send: () => Promise.reject(new Error('550')) };
    expect(
      await checkCopyEpisodes(t, { ...run, mail: refusing, staffEmails: STAFF }),
    ).toMatchObject({ recorded: 1, failed: 2 });
    expect(await checkCopyEpisodes(t, { ...run, staffEmails: STAFF })).toMatchObject({
      recorded: 0,
      failed: 0,
    });
    expect(run.about(id).mail).toEqual([]);
  });

  it('stops between two e-mails of one organisation too, and names a screen not every address heard of', async () => {
    await checkCopyEpisodes(t, { mail: null });
    const ids = [await copied('Stopped midway'), await copied('Stopped midway too')];
    const run = stage();
    const result = await checkCopyEpisodes(t, {
      ...run,
      staffEmails: STAFF,
      shouldStop: () => run.sent.length > 0,
    });
    expect(result).toMatchObject({ recorded: 2, failed: 0 });
    // One e-mail went, to the first of the two addresses, so both screens are still named.
    expect(run.sent).toHaveLength(1);
    const errors = run.lines.filter((l) => l.level === 'error');
    expect(errors.map((l) => l.message)).toEqual([UNMAILED]);
    expect([...(errors[0]?.fields as { displayIds: string[] }).displayIds].sort()).toEqual(
      [...ids].sort(),
    );
  });

  it('stops mailing at a shutdown, and logs which screens were not mailed about', async () => {
    await checkCopyEpisodes(t, { mail: null });
    const other = await createOrg('Copy episodes, shutdown');
    const ids = [
      await copied('Shutdown'),
      await copied('Shutdown too', FIRST, other, await signIn(t, other)),
    ];
    const run = stage();
    const result = await checkCopyEpisodes(t, {
      ...run,
      staffEmails: STAFF,
      shouldStop: () => run.sent.length >= STAFF.length,
    });
    expect(result).toMatchObject({ recorded: 2, failed: 0 });
    const mailed = ids.filter((id) => run.about(id).mail.length > 0);
    expect(mailed).toHaveLength(1);
    expect(run.lines.filter((l) => l.level === 'error')).toEqual([
      {
        level: 'error',
        fields: { displayIds: ids.filter((id) => !mailed.includes(id)) },
        message: UNMAILED,
      },
    ]);
  });

  it('stops when the connection of its lock is lost: another runner may have begun', async () => {
    await checkCopyEpisodes(t, { mail: null });
    const other = await createOrg('Copy episodes, lock lost');
    const orgs = [org, other] as const;
    const ids = [
      await copied('Lock lost'),
      await copied('Lock lost too', FIRST, other, await signIn(t, other)),
    ] as const;
    // Both rows are held, so the run waits in the first of the two it visits.
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const locked: Promise<void>[] = [];
    const holding = ids.map((id, i) => {
      let taken: () => void = () => undefined;
      locked.push(
        new Promise<void>((resolve) => {
          taken = resolve;
        }),
      );
      return withOrg(pool(), (orgs[i] ?? org).orgId, async (tx) => {
        await tx.query('SELECT 1 FROM display_delivery WHERE display_id = $1 FOR UPDATE', [id]);
        taken();
        await released;
      });
    });
    await Promise.all(locked);
    const run = stage();
    const running = checkCopyEpisodes(t, { ...run, mail: null });
    try {
      await expect
        .poll(
          async () => {
            const { rows } = await pool().query(
              `SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
                 AND wait_event_type = 'Lock' AND query LIKE 'UPDATE display_delivery dd SET copies_recorded_for%'`,
            );
            return rows.length;
          },
          // The run first passes every organisation of the suite that sorts before the two.
          { timeout: 15_000, interval: 50 },
        )
        .toBe(1);
      const { rows } = await pool().query(
        `SELECT pg_terminate_backend(l.pid) FROM pg_locks l,
                LATERAL (SELECT hashtextextended('tinnox.copy_episodes', 0) AS k) h
         WHERE l.locktype = 'advisory' AND l.granted
           AND l.database = (SELECT oid FROM pg_database WHERE datname = current_database())
           AND l.classid::bigint = (h.k >> 32) & 4294967295
           AND l.objid::bigint = h.k & 4294967295`,
      );
      expect(rows).toHaveLength(1);
      await new Promise((resolve) => setTimeout(resolve, 1000));
    } finally {
      release();
      await Promise.all(holding);
    }
    // The one it was in is finished; the other is left to the next run.
    expect(await running).toMatchObject({ recorded: 1, failed: 1 });
    expect(run.lines.filter((l) => l.level === 'error').map((l) => l.message)).toEqual([
      'copy episodes job stopped: lock connection lost',
    ]);
    expect(await checkCopyEpisodes(t, { mail: null })).toMatchObject({ recorded: 1 });
  });

  it('does nothing while another runner holds the lock, and stops where it is told to', async () => {
    const id = await copied('Lock held');
    const held = await withSessionLock(t.ctx.db, 'copy_episodes', () => checkCopyEpisodes(t));
    expect(held).toEqual({ held: true, value: { skipped: true, recorded: 0, failed: 0 } });
    const stopped = await checkCopyEpisodes(t, { shouldStop: () => true });
    expect(stopped).toEqual({ skipped: false, recorded: 0, failed: 0 });
    expect(await kept(id)).toEqual({ marked: false, details: [] });
  });
});
