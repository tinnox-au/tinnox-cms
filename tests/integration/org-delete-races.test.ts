/**
 * The start of a deletion beside what a customer may be doing at that moment: an upload, the check
 * of an uploaded file, a pairing and a sign-in (docs/customer-deletion-design.md sections 4 and
 * 13). Each side is held at a statement of its own, so both orders really happen. Afterwards no
 * row, no file and no live player is left.
 */
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { readdir } from 'node:fs/promises';
import { connectMigrator, type MigratorPool } from '@tinnox/db/migrate';
import { waitForLockWaiters } from '@tinnox/db/testing';
import type pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { parseInvocation } from '../../scripts/lib/provision-args.ts';
import { runInvocation } from '../../scripts/lib/provision.ts';
import {
  administrator,
  caseOf,
  deletionRows,
  endLicences,
  fullOrg,
  noticedDaysAgo,
  orgDelete,
  person,
  runToTheEnd,
  startNow,
} from './org-delete.test-support.ts';
import {
  actAsWorker,
  checkAlerts,
  createDisplay,
  createOrg,
  faultHarness,
  migratorUrl,
  newPairing,
  pairPlayer,
  pngBytes,
  pollPairing,
  signIn,
  startTestApp,
  uploadBytes,
  type Operator,
  type TestApp,
  type TestOrg,
} from './support.ts';

const faults = faultHarness();
let t: TestApp;
let pool: MigratorPool;
let admin: pg.Client;

beforeAll(async () => {
  t = await startTestApp({}, 1000, { wrapPool: faults.wrapPool });
  pool = await connectMigrator(migratorUrl(), { applicationName: 'tinnox-org-delete' });
  admin = await administrator();
});
afterEach(() => {
  faults.disarmAll();
});
afterAll(async () => {
  await admin.end();
  await pool.end();
  await t.close();
});

interface Customer extends TestOrg {
  readonly name: string;
  readonly owner: Operator;
}

async function customer(name: string): Promise<Customer> {
  const org = await createOrg(name);
  return { ...org, name, owner: await signIn(t, org) };
}

const verdict = (jobId: string) =>
  ({
    schemaVersion: 1,
    jobId,
    outcome: 'accepted',
    kind: 'image',
    mimeType: 'image/png',
    width: 32,
    height: 16,
    durationMs: null,
    codec: null,
  }) as const;

/** Finishes the deletion on the application's own disk; its shared folders hold nothing either. */
async function finishes(org: Customer): Promise<void> {
  await runToTheEnd(admin, pool, org, t);
  for (const folder of [
    join(t.mediaRoot, '.tmp'),
    join(t.jobsDir, 'inbox'),
    join(t.jobsDir, 'outbox'),
  ]) {
    expect(await readdir(folder)).toEqual([]);
  }
}

describe('an upload beside the start', () => {
  it('that commits first is seen: the start is refused and nothing of it stays', async () => {
    const org = await customer('Upload first');
    // The upload has read its member and an active licence, and has written nothing yet.
    const hold = faults.hold((text) => text.includes('INSERT INTO media AS m'));
    const uploading = uploadBytes(org.owner, await pngBytes());
    const holder = await hold.reached;
    await endLicences(admin, org);
    const starting = startNow(pool, org).then(
      () => 'started',
      (error: unknown) => (error as Error).message,
    );
    // It waits for the member row of the upload.
    await waitForLockWaiters(admin, holder, 1, 'the start behind the upload', {
      waiter: starting,
    });
    hold.release();
    const upload = await uploading;
    expect(upload.status).toBe(201);
    expect(await starting).toBe('1 media item is still being checked: wait until it is done');
    expect(await deletionRows(admin, org.orgId)).toEqual([]);

    // The pipeline finishes it as for any customer; then the start and the whole deletion pass.
    const { media } = (await upload.json()) as { media: { id: string } };
    await actAsWorker(t, verdict(media.id));
    await t.ctx.media.tick();
    expect(await readdir(join(t.mediaRoot, 'objects', org.orgId))).not.toEqual([]);
    await startNow(pool, org);
    await finishes(org);
  });

  it('that comes second is refused and leaves no row and no file', async () => {
    const org = await customer('Upload second');
    // The whole body is received before the transaction begins: held there until the start is done.
    const hold = faults.hold((text) => /FROM membership/.test(text) && text.includes('FOR SHARE'));
    const uploading = uploadBytes(org.owner, await pngBytes());
    await hold.reached;
    await endLicences(admin, org);
    await startNow(pool, org);
    hold.release();
    expect((await uploading).status).toBe(401);
    const { rows } = await admin.query('SELECT 1 FROM media WHERE org_id = $1', [org.orgId]);
    expect(rows).toEqual([]);
    await finishes(org);
  });
});

describe('a file check beside the start', () => {
  it('blocks the start until it is committed, and its file goes with the folder', async () => {
    const org = await customer('Check');
    const upload = await uploadBytes(org.owner, await pngBytes());
    const { media } = (await upload.json()) as { media: { id: string } };
    await endLicences(admin, org);
    await actAsWorker(t, verdict(media.id));
    // The file already lies in the customer's folder; its row still says "processing".
    const hold = faults.hold((text) => /UPDATE media\s+SET status = 'ready'/.test(text));
    const checking = t.ctx.media.tick();
    await hold.reached;
    expect(await readdir(join(t.mediaRoot, 'objects', org.orgId))).not.toEqual([]);
    await expect(startNow(pool, org)).rejects.toThrow(/still being checked/);
    hold.release();
    await checking;
    await startNow(pool, org);
    await finishes(org);
  });
});

describe('a pairing beside the start', () => {
  it('that completes first is revoked by the start', async () => {
    const org = await customer('Pairing first');
    const display = await createDisplay(org.owner, org);
    const pairing = await newPairing(t);
    await org.owner.fetch(`/api/displays/${display.id}/claim`, {
      method: 'POST',
      json: { code: pairing.code },
    });
    await endLicences(admin, org);
    let completed = false;
    const hold = faults.hold((text) => {
      if (text.includes('sec.pairing_complete')) completed = true;
      return completed && text === 'COMMIT';
    });
    const polling = pollPairing(t, pairing);
    const holder = await hold.reached;
    const starting = startNow(pool, org);
    await waitForLockWaiters(admin, holder, 1, 'the start behind the pairing', {
      waiter: starting,
    });
    hold.release();
    const { deviceToken } = (await (await polling).json()) as { deviceToken: string };
    expect(deviceToken).toEqual(expect.any(String));
    await starting;
    const answer = await fetch(`${t.url}/player/manifest`, {
      headers: { authorization: `Bearer ${deviceToken}` },
    });
    expect(answer.status).toBe(401);
    await finishes(org);
  });

  it('that was claimed before never completes after the start', async () => {
    const org = await customer('Pairing second');
    const display = await createDisplay(org.owner, org);
    const pairing = await newPairing(t);
    await org.owner.fetch(`/api/displays/${display.id}/claim`, {
      method: 'POST',
      json: { code: pairing.code },
    });
    await endLicences(admin, org);
    await startNow(pool, org);
    const answer = (await (await pollPairing(t, pairing)).json()) as { deviceToken?: string };
    expect(answer.deviceToken).toBeUndefined();
    const { rows } = await admin.query('SELECT 1 FROM player_registration WHERE org_id = $1', [
      org.orgId,
    ]);
    expect(rows).toEqual([]);
    await finishes(org);
  });

  it('a paired player and a claim that is on its way are both shut out', async () => {
    const org = await customer('Claim second');
    const paired = await createDisplay(org.owner, org, 'Paired');
    const player = await pairPlayer(t, org.owner, paired.id);
    const display = await createDisplay(org.owner, org, 'To claim');
    const pairing = await newPairing(t);
    const hold = faults.hold((text) => /FROM membership/.test(text) && text.includes('FOR SHARE'));
    const claiming = org.owner.fetch(`/api/displays/${display.id}/claim`, {
      method: 'POST',
      json: { code: pairing.code },
    });
    await hold.reached;
    await endLicences(admin, org);
    await startNow(pool, org);
    hold.release();
    expect((await claiming).status).toBe(401);
    const answer = await fetch(`${t.url}/player/manifest`, { headers: player.headers });
    expect(answer.status).toBe(401);
    await finishes(org);
  });
});

describe('a staff command beside the start', () => {
  it('[B31.5] that sets a person up first is seen: the new member is closed out too', async () => {
    const org = await customer('Fulfil first');
    const email = 'late.member@example.test';
    const invite = await admin.query<{ id: string }>(
      `INSERT INTO member_invite (org_id, name, email, role, invited_by, expires_at)
       VALUES ($1, 'Late Member', $2, 'viewer', $3, now() + interval '14 days') RETURNING id`,
      [org.orgId, email, org.membershipId],
    );
    await endLicences(admin, org);
    // Held after the command found the organisation open, before it writes the member.
    const other = await administrator();
    const second = await connectMigrator(migratorUrl(), { applicationName: 'tinnox-provision' });
    try {
      await other.query('BEGIN');
      await other.query('SELECT 1 FROM member_invite WHERE org_id = $1 FOR UPDATE', [org.orgId]);
      const { pid } = (await other.query<{ pid: number }>('SELECT pg_backend_pid() AS pid'))
        .rows[0] ?? { pid: 0 };
      const idp = {
        findByUsername: () =>
          Promise.resolve({ subject: `late-${org.orgId}`, email, enabled: true }),
      };
      const fulfilling = runInvocation(
        second,
        idp,
        parseInvocation([
          'fulfil',
          invite.rows[0]?.id ?? '',
          '--username',
          'late',
          '--confirmed-with',
          'T-1',
          '--executed-by',
          'sam.staff',
        ]),
      );
      const [fulfiller = 0] = await waitForLockWaiters(admin, pid, 1, 'fulfil behind the invite', {
        waiter: fulfilling,
      });
      const starting = startNow(pool, org);
      await waitForLockWaiters(admin, fulfiller, 1, 'the start behind fulfil', {
        waiter: starting,
      });
      await other.query('COMMIT');
      await fulfilling;
      await starting;
    } finally {
      await other.end();
      await second.end();
    }
    const { rows } = await admin.query(
      `SELECT count(*)::int AS members, count(*) FILTER (WHERE removed_at IS NULL)::int AS active
       FROM membership WHERE org_id = $1`,
      [org.orgId],
    );
    expect(rows).toEqual([{ members: 2, active: 0 }]);
  });
});

describe('an alert beside the start', () => {
  it('[B31.5] that was claimed before it is not sent after it', async () => {
    const org = await fullOrg(admin, 'Alert claimed');
    await admin.query('DELETE FROM display_alert WHERE org_id = $1', [org.orgId]);
    await admin.query('UPDATE display SET alert_offline_minutes = 60 WHERE org_id = $1', [
      org.orgId,
    ]);
    await admin.query(
      `UPDATE display_delivery SET last_heartbeat_at = now() - interval '1 day' WHERE org_id = $1`,
      [org.orgId],
    );
    const offers = 'UPDATE licence_offer SET withdrawn_at = now() WHERE org_id = $1';
    await admin.query(offers, [org.orgId]);
    await endLicences(admin, org);
    const sent = () => t.sentMail.filter((mail) => mail.text.includes(org.name));
    const hold = faults.hold(
      (text) => text.includes('SELECT 1 FROM alert_recipient') && text.includes('confirmed_at'),
    );
    const checking = checkAlerts(t);
    await hold.reached;
    await startNow(pool, org);
    hold.release();
    await checking;
    // The alert was claimed, for an address that still stands: only the start keeps it back.
    const { rows } = await admin.query(
      `SELECT (SELECT count(*)::int FROM audit_event
               WHERE org_id = $1 AND action = 'display.offline_alert') AS claimed,
              (SELECT count(*)::int FROM alert_recipient
               WHERE org_id = $1 AND confirmed_at IS NOT NULL) AS addresses`,
      [org.orgId],
    );
    expect(rows).toEqual([{ claimed: 1, addresses: 1 }]);
    expect(sent()).toEqual([]);
  });
});

describe('a sign-in beside the start', () => {
  it('[B31.2] that commits first starts the clock of a try-out again, though the start was already waiting', async () => {
    const name = 'Sign-in first';
    const org = { ...(await createOrg(name, { tryOut: true })), name };
    await admin.query(
      "UPDATE organization SET created_at = now() - interval '400 days' WHERE id = $1",
      [org.orgId],
    );
    await noticedDaysAgo(admin, org, 91);
    // The callback's own transaction: the session, which locks the member row, then its audit row.
    const callback = await administrator();
    const { pid } = (await callback.query<{ pid: number }>('SELECT pg_backend_pid() AS pid'))
      .rows[0] ?? { pid: 0 };
    await callback.query('BEGIN');
    const session = await callback.query<{ outcome: string }>(
      "SELECT outcome FROM sec.session_create($1, $2, $3, 3600, null, now() + interval '1 minute')",
      [randomBytes(32), org.oidcSub, 'c'.repeat(43)],
    );
    expect(session.rows).toEqual([{ outcome: 'created' }]);
    await callback.query(
      `INSERT INTO audit_event (org_id, actor_type, actor_id, action, object_type, object_id, result)
       VALUES ($1, 'operator', $2, 'auth.login', 'membership', $2, 'success')`,
      [org.orgId, org.membershipId],
    );
    const starting = orgDelete(
      pool,
      person(org),
      'start',
      ...caseOf(org),
      '--basis',
      'notice',
      '--approved-by',
      'kim',
    ).then(
      () => 'started',
      (error: unknown) => (error as Error).message,
    );
    try {
      await waitForLockWaiters(admin, pid, 1, 'the start behind the sign-in', { waiter: starting });
      await callback.query('COMMIT');
    } finally {
      await callback.end();
    }
    expect(await starting).toMatch(/the first 90 days have not passed/);
    expect(await deletionRows(admin, org.orgId)).toEqual([]);
  });

  it('that comes second is refused, and no session is left', async () => {
    const org = await customer('Sign-in');
    await endLicences(admin, org);
    await startNow(pool, org);
    await expect(signIn(t, org)).rejects.toThrow(/could not sign in/);
    expect((await org.owner.fetch('/api/displays')).status).toBe(401);
    await finishes(org);
  });
});
