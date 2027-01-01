/**
 * The rollback alert of Linux player updates (docs/linux-player-update-design.md section 14.4,
 * UPD-03): the display alerts run reads the newest heartbeat of each assigned display and claims
 * a failed, demoted or rejected result once, writes its audit row in the same transaction and
 * mails TINNOX staff, not the organisation's alert addresses. A release the device skipped
 * because its image lacks a feature the release needs (`n`, section 17.7, CMS-82) is raised the
 * same way; migration 0023 lets the claim hold it.
 *
 * The run covers every organisation in the shared database, so each case reads only its own
 * screens (by name and id).
 */
import { randomUUID } from 'node:crypto';
import { connectMigrator, type MigratorPool } from '@tinnox/db/migrate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { channelMove, displayAssign, releasePublish } from '../../scripts/lib/player-update.ts';
import {
  asMigratorIn,
  auditEvents,
  checkAlerts,
  createDisplay,
  createOrg,
  heartbeatBody,
  migratorUrl,
  pairPlayer,
  PORTAL_ORIGIN,
  sendHeartbeat,
  signIn,
  startTestApp,
  type Operator,
  type TestApp,
  type TestOrg,
} from './support.ts';

const STAFF = 'sam.staff';
const STAFF_ADDRESS = 'staff@tinnox.example';
const VERSION = 'player-device/0.5.0';

describe('[B17] the rollback alert of a player update (UPD-03)', () => {
  let t: TestApp;
  let org: TestOrg;
  let owner: Operator;
  let pool: MigratorPool;
  let product: string;
  let seq = 1;

  beforeAll(async () => {
    t = await startTestApp({ PLAYER_UPDATE_ALERT_EMAILS: STAFF_ADDRESS });
    org = await createOrg('Update alerts');
    owner = await signIn(t, org);
    pool = await connectMigrator(migratorUrl(), { applicationName: 'tinnox-update-alert-test' });
    product = `ua-${randomUUID().slice(0, 8)}`;
    for (const sequence of [12, 13]) {
      await releasePublish(pool, {
        product,
        sequence,
        manifestSha256: String(sequence % 10).repeat(64),
        keysetVersion: 1,
        executedBy: STAFF,
      });
    }
    await channelMove(pool, {
      product,
      channel: 'pilot',
      sequence: 13,
      firstChannel: true,
      keysetVersion: 1,
      confirmKeysetRaise: false,
      executedBy: STAFF,
    });
  });
  afterAll(async () => {
    await pool.end();
    await t.close();
  });

  /** A paired screen, assigned to the channel unless `assigned` is false. */
  async function screen(name: string, assigned = true) {
    const display = await createDisplay(owner, org, name);
    const player = await pairPlayer(t, owner, display.id);
    if (assigned) {
      await displayAssign(pool, {
        displayId: display.id,
        product,
        channel: 'pilot',
        executedBy: STAFF,
      });
    }
    return {
      id: display.id,
      name,
      /** A heartbeat with this version string; the log keeps one a display per 10 s. */
      async report(version: string): Promise<void> {
        t.advanceClock(11_000);
        seq += 1;
        const body = heartbeatBody(display.id, seq, {
          player: { version, storagePersisted: null, online: true },
        });
        expect((await sendHeartbeat(t, player, body)).status).toBe(200);
      },
    };
  }
  /** The subject names the display by id only, never a name the customer chose (L2). */
  const mailFor = (displayId: string) =>
    t.sentMail.filter((m) => m.subject === `Player update did not take: display ${displayId}`);
  const claimOf = async (displayId: string) => {
    let row: unknown = null;
    await asMigratorIn(org.orgId, async (client) => {
      row = (
        await client.query(
          'SELECT alerted_result FROM display_update WHERE display_id = $1 AND org_id = app_org_id()',
          [displayId],
        )
      ).rows[0];
    });
    return (row as { alerted_result: string | null } | null)?.alerted_result ?? null;
  };
  const alertRows = async (displayId: string) =>
    (await auditEvents(owner, '&category=player_update'))
      .filter((e) => e.objectId === displayId && e.action === 'player_update.alert')
      .map((e): unknown => [e.action, e.actorId, e.detail]);
  async function check(overrides: Parameters<typeof checkAlerts>[1] = {}): Promise<void> {
    expect((await checkAlerts(t, overrides)).failed).toBe(0);
  }

  it('raises one claim, one audit row and one e-mail to staff, once; i and e raise nothing', async () => {
    const s = await screen('Update alert foyer');
    await s.report(`${VERSION} r12 f13`);
    await check();
    expect(await claimOf(s.id)).toBe('f13');
    expect(await alertRows(s.id)).toEqual([
      ['player_update.alert', null, { code: 'f', sequence: 13, running: 12, recipients: 1 }],
    ]);
    const mail = mailFor(s.id);
    expect(mail.map((m) => m.to)).toEqual([STAFF_ADDRESS]);
    for (const part of [
      `Screen: ${s.name}`,
      'Site: ',
      'Organisation: Update alerts',
      'Running release: 12',
      'Result: release 13 failed and was rolled back.',
      "The result is the device's own report",
      `${PORTAL_ORIGIN}/screens/${s.id}`,
    ]) {
      expect(mail[0]?.text).toContain(part);
    }

    // The page sends the same string until the next result: nothing more.
    await s.report(`${VERSION} r12 f13`);
    await check();
    expect(mailFor(s.id)).toHaveLength(1);
    expect(await alertRows(s.id)).toHaveLength(1);
    // Nor after the hour: the claim holds the result, not only its time.
    t.advanceClock(61 * 60 * 1000);
    await check();
    expect(mailFor(s.id)).toHaveLength(1);
    expect(await alertRows(s.id)).toHaveLength(1);

    // Cut off, or the restored release failed too: not a fault of the release.
    for (const result of ['i13', 'e13']) {
      await s.report(`${VERSION} r12 ${result}`);
      await check();
    }
    expect(mailFor(s.id)).toHaveLength(1);
    expect(await claimOf(s.id)).toBe('f13');
  });

  it('raises a skipped release (n) once, with its own wording and one line more (CMS-82)', async () => {
    const s = await screen('Update alert skipped');
    // Release 14 needs an image feature the display lacks; 13 runs on. The server knows no
    // release 14 here and need not: the alert is the device's own word.
    await s.report(`${VERSION} r13 n14`);
    await check();
    // The claim is the value the CHECK display_update_alerted_shape takes since 0023.
    expect(await claimOf(s.id)).toBe('n14');
    expect(await alertRows(s.id)).toEqual([
      ['player_update.alert', null, { code: 'n', sequence: 14, running: 13, recipients: 1 }],
    ]);
    const mail = mailFor(s.id);
    expect(mail.map((m) => m.to)).toEqual([STAFF_ADDRESS]);
    expect(mail[0]?.text).toContain(
      [
        'Running release: 13',
        "Result: release 14 was skipped: the display's image lacks a feature the release needs, or the release's list of needs could not be read.",
        "No trial was run and the display keeps the release it runs. The device's update.log gives the reason, and names the feature when one is missing.",
        '',
        "The result is the device's own report",
      ].join('\n'),
    );
    expect(mail[0]?.text).toContain(`${PORTAL_ORIGIN}/screens/${s.id}`);

    // The page sends the skip for as long as it stands: nothing more, also after the hour.
    await s.report(`${VERSION} r13 n14`);
    await check();
    t.advanceClock(61 * 60 * 1000);
    await s.report(`${VERSION} r13 n14`);
    await check();
    expect(mailFor(s.id)).toHaveLength(1);
    expect(await alertRows(s.id)).toHaveLength(1);
    expect(await claimOf(s.id)).toBe('n14');
  });

  it('raises an old launcher result again when it returns to the string after a skip (the one slot, design 17.7)', async () => {
    const s = await screen('Update alert one slot');
    await s.report(`${VERSION} r13 f14`);
    await check();
    expect(await claimOf(s.id)).toBe('f14');
    // The supervisor skips release 15: the skip takes the string's one slot.
    await s.report(`${VERSION} r13 n15`);
    await check();
    // Within the hour of the first claim the skip waits; it is not lost.
    expect(await claimOf(s.id)).toBe('f14');
    t.advanceClock(61 * 60 * 1000);
    await s.report(`${VERSION} r13 n15`);
    await check();
    expect(await claimOf(s.id)).toBe('n15');
    // The device restarts: the launcher's old result is sent until the first check of the run.
    // The claim remembers one result, so the old one is raised once more after the hour: a known
    // limit of the one slot, which heartbeat version 2 ends.
    t.advanceClock(61 * 60 * 1000);
    await s.report(`${VERSION} r13 f14`);
    await check();
    expect(await claimOf(s.id)).toBe('f14');
    expect(mailFor(s.id).map((m) => m.text)).toEqual([
      expect.stringContaining('Result: release 14 failed and was rolled back.'),
      expect.stringContaining('Result: release 15 was skipped:'),
      expect.stringContaining('Result: release 14 failed and was rolled back.'),
    ]);
    const failed = { code: 'f', sequence: 14, running: 13, recipients: 1 };
    expect(await alertRows(s.id)).toEqual([
      ['player_update.alert', null, failed],
      ['player_update.alert', null, { code: 'n', sequence: 15, running: 13, recipients: 1 }],
      ['player_update.alert', null, failed],
    ]);
  });

  it('raises nothing for a display that is not assigned', async () => {
    const s = await screen('Update alert unassigned', false);
    await s.report(`${VERSION} r12 f13`);
    await check();
    expect(mailFor(s.id)).toEqual([]);
    expect(await alertRows(s.id)).toEqual([]);
  });

  it('raises a different result only after an hour', async () => {
    const s = await screen('Update alert alternating');
    await s.report(`${VERSION} r12 f13`);
    await check();
    await s.report(`${VERSION} r12 d13`);
    await check();
    expect(mailFor(s.id)).toHaveLength(1);
    expect(await claimOf(s.id)).toBe('f13');

    t.advanceClock(61 * 60 * 1000);
    await s.report(`${VERSION} r12 d13`);
    await check();
    expect(await claimOf(s.id)).toBe('d13');
    expect(mailFor(s.id).map((m) => m.text)).toEqual([
      expect.stringContaining('Result: release 13 failed and was rolled back.'),
      expect.stringContaining('Result: release 13 was demoted'),
    ]);
    expect(await alertRows(s.id)).toHaveLength(2);
  });

  it('raises nothing when the newest heartbeat belongs to a revoked registration', async () => {
    const s = await screen('Update alert repaired');
    await s.report(`${VERSION} r12 f13`);
    // Re-paired: the old registration is revoked and the new player has not reported yet.
    await pairPlayer(t, owner, s.id);
    await check();
    expect(mailFor(s.id)).toEqual([]);
    expect(await claimOf(s.id)).toBeNull();
    expect(await alertRows(s.id)).toEqual([]);
  });

  it('claims nothing, audits nothing and logs one error without staff addresses, then raises the result once they are set', async () => {
    const s = await screen('Update alert nobody');
    await s.report(`${VERSION} r12 x13`);
    const logged: { obj: { orgId?: unknown; waiting?: unknown }; msg: string }[] = [];
    const logger = {
      error: (obj: object, msg: string) => logged.push({ obj, msg }),
    };
    await check({ playerUpdateAlertEmails: [], logger });
    expect(await claimOf(s.id)).toBeNull();
    expect(await alertRows(s.id)).toEqual([]);
    expect(mailFor(s.id)).toEqual([]);
    const mine = logged.filter((l) => l.obj.orgId === org.orgId);
    expect(mine).toHaveLength(1);
    expect(mine[0]?.obj.waiting).toBeGreaterThanOrEqual(1);
    expect(mine[0]?.msg).toContain('PLAYER_UPDATE_ALERT_EMAILS is empty');

    await check({ playerUpdateAlertEmails: [STAFF_ADDRESS] });
    expect(await claimOf(s.id)).toBe('x13');
    expect(await alertRows(s.id)).toEqual([
      ['player_update.alert', null, { code: 'x', sequence: 13, running: 12, recipients: 1 }],
    ]);
    expect(mailFor(s.id).map((m) => m.to)).toEqual([STAFF_ADDRESS]);
  });
});
