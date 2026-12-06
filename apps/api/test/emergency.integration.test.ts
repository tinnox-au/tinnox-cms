/**
 * Emergency messages, operator side (CMS-14, DEC-40; docs/portal-v2/stage-c-emergency.md sections
 * 2, 3, 4, 6 and 7): who may send and clear, what another organisation's ids answer, the audit
 * row of every attempt and what happens when it cannot be written, the hourly limit, the
 * Idempotency-Key, the expiry, the clear of a message that has ended, and deleted screens.
 *
 * The role-by-route matrix, the cross-organisation conformance, the audit-failure table and the
 * commit-outcome table hold the four routes too (tests/integration/roles-matrix.test.ts,
 * cross-org.test.ts, audit-failure.test.ts, ./commit-outcome.integration.test.ts).
 *
 * No route stores an acknowledgement yet (the version 2 heartbeat is step 4), so the rows a
 * "showing" screen needs are written here as the migrator.
 */
import { randomUUID } from 'node:crypto';
import {
  EMERGENCY_DURATIONS_MINUTES,
  EMERGENCY_TRIGGERS_PER_HOUR,
  EmergencyDetailSchema,
  EmergencyListResponseSchema,
  type EmergencyDetail,
  type EmergencyListResponse,
} from '@tinnox/contracts';
import { whileAuditFails } from '@tinnox/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addMember,
  asMigratorIn,
  auditEvents,
  createDisplay,
  createOrg,
  pairPlayer,
  signIn,
  startTestApp,
  type AuditEntry,
  type Operator,
  type PairedPlayer,
  type TestApp,
  type TestOrg,
} from './support.ts';

const HEADING = 'Leave the building now';
const BODY = 'Use the stairs.\nMeet at the north car park.';

interface Target {
  readonly scope: 'all' | 'screens';
  readonly displayIds?: readonly string[];
}

const ALL: Target = { scope: 'all' };
const screens = (...displayIds: string[]): Target => ({ scope: 'screens', displayIds });

function request(target: Target, fields: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    severity: 'emergency',
    content: { type: 'text', heading: HEADING, body: BODY },
    durationMinutes: 60,
    target,
    ...fields,
  };
}

function trigger(
  operator: Operator,
  target: Target,
  options: { readonly key?: string | null; readonly fields?: Record<string, unknown> } = {},
): Promise<Response> {
  const key = options.key === undefined ? randomUUID() : options.key;
  return operator.fetch('/api/emergency-messages', {
    method: 'POST',
    json: request(target, options.fields),
    ...(key === null ? {} : { headers: { 'idempotency-key': key } }),
  });
}

const clear = (operator: Operator, id: string): Promise<Response> =>
  operator.fetch(`/api/emergency-messages/${id}/clear`, { method: 'POST' });

/** The message a trigger made, held to the contract. */
async function sent(response: Response, status = 201): Promise<EmergencyDetail> {
  const text = await response.text();
  expect(response.status, text.slice(0, 300)).toBe(status);
  return EmergencyDetailSchema.parse(JSON.parse(text));
}

async function detailOf(operator: Operator, id: string): Promise<EmergencyDetail> {
  const response = await operator.fetch(`/api/emergency-messages/${id}`);
  expect(response.status).toBe(200);
  return EmergencyDetailSchema.parse(await response.json());
}

async function listOf(operator: Operator): Promise<EmergencyListResponse> {
  const response = await operator.fetch('/api/emergency-messages');
  expect(response.status).toBe(200);
  return EmergencyListResponseSchema.parse(await response.json());
}

/** An error answer without its request id: what must not depend on the id asked for. */
async function refusalOf(response: Response): Promise<{ status: number; error: unknown }> {
  const body = (await response.json()) as { error: Record<string, unknown> };
  return { status: response.status, error: { ...body.error, requestId: null } };
}

const emergencyAudit = (operator: Operator): Promise<AuditEntry[]> =>
  auditEvents(operator, '&category=emergency');

/** The organisation's message rows, read as the migrator. */
async function messageRows(org: TestOrg): Promise<{ id: string; cleared: boolean }[]> {
  let rows: { id: string; cleared: boolean }[] = [];
  await asMigratorIn(org.orgId, async (client) => {
    rows = (
      await client.query<{ id: string; cleared: boolean }>(
        `SELECT id, cleared_at IS NOT NULL AS cleared FROM emergency_message
         WHERE org_id = $1 ORDER BY created_at, id`,
        [org.orgId],
      )
    ).rows;
  });
  return rows;
}

/** Moves a message's start and expiry into the past: a clock the test cannot wait for. */
const age = (org: TestOrg, id: string, interval: string): Promise<void> =>
  asMigratorIn(org.orgId, (client) =>
    client.query(
      `UPDATE emergency_message
       SET created_at = created_at - $2::interval, expires_at = expires_at - $2::interval
       WHERE id = $1`,
      [id, interval],
    ),
  );

/** A version 1 heartbeat: all a player from before heartbeat version 2 sends. */
async function reportV1(t: TestApp, player: PairedPlayer, displayId: string): Promise<void> {
  const response = await fetch(`${t.url}/player/heartbeat`, {
    method: 'POST',
    headers: { ...player.headers, 'content-type': 'application/json' },
    body: JSON.stringify({
      schemaVersion: 1,
      seq: 1,
      sentAt: new Date().toISOString(),
      displayId,
      downloadedPublicationId: null,
      activePublicationId: null,
      activeItemIndex: null,
      playerState: 'idle',
      staging: null,
      errors: [],
      player: { version: 'integration-test', storagePersisted: null, online: true },
    }),
  });
  expect(response.status).toBe(200);
}

describe('emergency messages: sending, reading and clearing', () => {
  let t: TestApp;
  let org: TestOrg;
  let owner: Operator;
  let admin: Operator;
  let adminMember: TestOrg;
  let editor: Operator;
  let viewer: Operator;
  let other: TestOrg;
  let otherOwner: Operator;
  let first: string;
  let second: string;
  let foreignDisplay: string;

  beforeAll(async () => {
    t = await startTestApp();
    org = await createOrg('Emergency', { displayName: 'Olive Owner' });
    owner = await signIn(t, org);
    adminMember = await addMember(org, 'admin', 'Ada Admin');
    admin = await signIn(t, adminMember);
    editor = await signIn(t, await addMember(org, 'editor'));
    viewer = await signIn(t, await addMember(org, 'viewer'));
    first = (await createDisplay(owner, org, 'Atrium')).id;
    second = (await createDisplay(owner, org, 'Bay 2')).id;
    other = await createOrg('Emergency, another organisation');
    otherOwner = await signIn(t, other);
    foreignDisplay = (await createDisplay(otherOwner, other, 'Foreign screen')).id;
  });
  afterAll(async () => {
    await t.close();
  });

  it('sends to every screen: the message, its screens, and an audit row without its text', async () => {
    const before = await emergencyAudit(owner);
    const detail = await sent(await trigger(owner, ALL));
    expect(detail.message).toMatchObject({
      severity: 'emergency',
      content: { type: 'text', heading: HEADING, body: BODY },
      scope: 'all',
      status: 'active',
      createdBy: { id: org.membershipId, displayName: 'Olive Owner' },
      clearedAt: null,
      clearedBy: null,
      screenCount: 2,
      showingCount: 0,
      reportedCount: 0,
    });
    // Both times are the database's, of one statement: exactly the chosen hour apart.
    expect(Date.parse(detail.message.expiresAt) - Date.parse(detail.message.createdAt)).toBe(
      60 * 60_000,
    );
    expect(detail.screens.map((row) => [row.display.name, row.status])).toEqual([
      ['Atrium', 'no_player'],
      ['Bay 2', 'no_player'],
    ]);

    const after = await emergencyAudit(owner);
    expect(after.length).toBe(before.length + 1);
    expect(after.slice(0, 1)).toMatchObject([
      {
        action: 'emergency.trigger',
        result: 'success',
        actorId: org.membershipId,
        objectType: 'emergency_message',
        objectId: detail.message.id,
        detail: {
          severity: 'emergency',
          scope: 'all',
          screens: 2,
          expiresAt: detail.message.expiresAt,
        },
      },
    ]);
    // No word of the message is in the audit trail.
    const trail = JSON.stringify(await auditEvents(owner));
    expect(trail).not.toContain('Leave the building');
    expect(trail).not.toContain('north car park');

    expect((await listOf(viewer)).active.map((m) => m.id)).toContain(detail.message.id);
    expect((await clear(owner, detail.message.id)).status).toBe(200);
  });

  it('reports each chosen screen: no player, too old, not reporting, waiting, showing', async () => {
    const names = ['S1 no player', 'S2 too old', 'S3 silent', 'S4 waiting', 'S5 showing'];
    const ids: string[] = [];
    for (const name of names) ids.push((await createDisplay(owner, org, name)).id);
    const [, tooOld = '', silent = '', waiting = '', showing = ''] = ids;
    for (const id of [tooOld, silent, waiting, showing]) {
      const player = await pairPlayer(t, owner, id);
      if (id !== silent) await reportV1(t, player, id);
    }
    const detail = await sent(await trigger(owner, screens(...ids)));
    const id = detail.message.id;
    // What a version 2 heartbeat will store (step 4): the version, and the message it names.
    await asMigratorIn(org.orgId, async (client) => {
      await client.query(
        `UPDATE display_delivery SET reported_schema_version = 2 WHERE display_id = ANY($1::uuid[])`,
        [[waiting, showing]],
      );
      await client.query(
        `UPDATE display_delivery SET reported_emergency_id = $2 WHERE display_id = $1`,
        [showing, id],
      );
      await client.query(
        `INSERT INTO emergency_delivery (emergency_id, display_id, org_id) VALUES ($1, $2, $3)`,
        [id, showing, org.orgId],
      );
    });

    const read = await detailOf(viewer, id);
    expect(read.screens.map((row) => [row.display.name, row.status])).toEqual([
      ['S1 no player', 'no_player'],
      ['S2 too old', 'player_too_old'],
      ['S3 silent', 'not_reporting'],
      ['S4 waiting', 'waiting'],
      ['S5 showing', 'showing'],
    ]);
    expect(read.message).toMatchObject({ screenCount: 5, showingCount: 1, reportedCount: 1 });
    expect(read.screens[4]?.firstReportedAt).not.toBeNull();
    expect(read.screens[2]?.lastReportAt).toBeNull();
    const listed = (await listOf(editor)).active.find((m) => m.id === id);
    expect(listed).toEqual(read.message);

    // A screen paired again: the old player's report no longer counts for it.
    const again = (await createDisplay(owner, org, 'S6 paired again')).id;
    await reportV1(t, await pairPlayer(t, owner, again), again);
    const forSixth = await sent(await trigger(owner, screens(again)));
    expect(forSixth.screens[0]).toMatchObject({ status: 'player_too_old' });
    await pairPlayer(t, owner, again);
    expect((await detailOf(owner, forSixth.message.id)).screens[0]).toMatchObject({
      status: 'not_reporting',
      lastReportAt: null,
    });
    expect((await clear(owner, forSixth.message.id)).status).toBe(200);

    // A report older than the stale limit is "not reporting", whatever it named.
    await asMigratorIn(org.orgId, (client) =>
      client.query(
        `UPDATE display_delivery SET last_heartbeat_at = now() - interval '10 minutes'
         WHERE display_id = $1`,
        [showing],
      ),
    );
    expect((await detailOf(owner, id)).screens[4]).toMatchObject({
      status: 'not_reporting',
      firstReportedAt: read.screens[4]?.firstReportedAt,
    });

    // Cleared: every row is "ended", nothing shows, and the acknowledgement is kept.
    const cleared = EmergencyDetailSchema.parse(await (await clear(admin, id)).json());
    expect(cleared.message).toMatchObject({
      status: 'cleared',
      clearedBy: { id: adminMember.membershipId, displayName: 'Ada Admin' },
      screenCount: 5,
      showingCount: 0,
      reportedCount: 1,
    });
    expect(cleared.screens.every((row) => row.status === 'ended')).toBe(true);
    const lists = await listOf(viewer);
    expect(lists.active.map((m) => m.id)).not.toContain(id);
    expect(lists.recent.map((m) => m.id)).toContain(id);
  });

  it('[B20] refuses an Editor and a Viewer before any lookup, the same for every id, and records it', async () => {
    const active = (await sent(await trigger(owner, screens(first)))).message.id;
    const foreign = (await sent(await trigger(otherOwner, ALL))).message.id;
    const rowsBefore = await messageRows(org);
    const FORBIDDEN = {
      status: 403,
      error: { code: 'forbidden', message: "Your role doesn't allow this.", requestId: null },
    };
    for (const operator of [editor, viewer]) {
      // Their own screen, another organisation's, one never issued, and a body that is no
      // message at all: the role decides before the request is read.
      for (const target of [screens(first), screens(foreignDisplay), screens(randomUUID()), ALL]) {
        expect(await refusalOf(await trigger(operator, target))).toEqual(FORBIDDEN);
      }
      const junk = await operator.fetch('/api/emergency-messages', {
        method: 'POST',
        json: { nothing: true },
      });
      expect(await refusalOf(junk)).toEqual(FORBIDDEN);
      for (const id of [active, foreign, randomUUID()]) {
        expect(await refusalOf(await clear(operator, id))).toEqual(FORBIDDEN);
      }
      // Reading is every member's.
      expect((await listOf(operator)).active.map((m) => m.id)).toContain(active);
      expect((await detailOf(operator, active)).message.status).toBe('active');
    }
    expect(await messageRows(org)).toEqual(rowsBefore);
    expect((await detailOf(otherOwner, foreign)).message.status).toBe('active');

    const denied = (await auditEvents(owner, '&category=security')).filter(
      (event) =>
        event.action === 'security.permission_denied' &&
        typeof event.detail?.['route'] === 'string' &&
        event.detail['route'].startsWith('/api/emergency-messages'),
    );
    expect(denied.length).toBeGreaterThan(0);
    for (const event of denied) {
      expect(event.result).toBe('denied');
      expect(event.detail).toMatchObject({ permission: ['emergency.trigger'], reason: 'role' });
    }

    // An Admin clears a message the Owner sent.
    expect((await clear(admin, active)).status).toBe(200);
    expect((await clear(otherOwner, foreign)).status).toBe(200);
  });

  it('[B20] answers another organisation’s screen or message exactly like an id never issued, and writes nothing', async () => {
    const foreign = (await sent(await trigger(otherOwner, screens(foreignDisplay)))).message.id;
    const rowsBefore = await messageRows(org);
    const auditBefore = await emergencyAudit(owner);

    const unknownScreen = await refusalOf(await trigger(owner, screens(randomUUID())));
    expect(unknownScreen).toEqual({
      status: 404,
      error: { code: 'not_found', message: 'The screen was not found.', requestId: null },
    });
    expect(await refusalOf(await trigger(owner, screens(foreignDisplay)))).toEqual(unknownScreen);
    // One screen of another organisation among the caller's own refuses the whole request.
    expect(await refusalOf(await trigger(owner, screens(first, foreignDisplay)))).toEqual(
      unknownScreen,
    );

    const unknownMessage = await refusalOf(
      await owner.fetch(`/api/emergency-messages/${randomUUID()}`),
    );
    expect(unknownMessage).toEqual({
      status: 404,
      error: {
        code: 'not_found',
        message: 'The emergency message was not found.',
        requestId: null,
      },
    });
    expect(await refusalOf(await owner.fetch(`/api/emergency-messages/${foreign}`))).toEqual(
      unknownMessage,
    );
    expect(await refusalOf(await clear(owner, foreign))).toEqual(
      await refusalOf(await clear(owner, randomUUID())),
    );

    // Nothing was made, nothing was audited (a 404 writes no row), and theirs is untouched.
    expect(await messageRows(org)).toEqual(rowsBefore);
    expect(await emergencyAudit(owner)).toEqual(auditBefore);
    expect(JSON.stringify(await listOf(owner))).not.toContain(foreign);
    expect((await detailOf(otherOwner, foreign)).message.status).toBe('active');
    expect((await clear(otherOwner, foreign)).status).toBe(200);
  });

  it('sends one message for one Idempotency-Key, also when the requests arrive together', async () => {
    const key = randomUUID();
    const auditBefore = (await emergencyAudit(owner)).length;
    const made = await sent(await trigger(owner, screens(first), { key }));
    // The repeat answers the message the first call made, whatever it asks for now.
    const again = await sent(
      await trigger(owner, screens(second), { key, fields: { severity: 'notice' } }),
      200,
    );
    expect(again.message.id).toBe(made.message.id);
    expect(again.message.severity).toBe('emergency');
    expect(again.screens.map((row) => row.display.id)).toEqual([first]);
    // Another member with the same key is not repeating that request: refused, nothing sent.
    const borrowed = await trigger(admin, ALL, { key });
    expect(borrowed.status).toBe(409);
    expect(((await borrowed.json()) as { error: { code: string } }).error.code).toBe('conflict');
    expect((await emergencyAudit(owner)).length).toBe(auditBefore + 1);

    const together = randomUUID();
    const answers = await Promise.all(
      Array.from({ length: 5 }, () => trigger(owner, screens(first), { key: together })),
    );
    const statuses = answers.map((answer) => answer.status).sort();
    expect(statuses).toEqual([200, 200, 200, 200, 201]);
    const ids = new Set<string>();
    for (const answer of answers) {
      ids.add(EmergencyDetailSchema.parse(await answer.json()).message.id);
    }
    expect(ids.size).toBe(1);
    expect((await emergencyAudit(owner)).length).toBe(auditBefore + 2);

    // The key is the organisation's own: the same one elsewhere makes that organisation's message.
    const theirs = await sent(await trigger(otherOwner, ALL, { key }));
    expect(theirs.message.id).not.toBe(made.message.id);

    // Without the header nothing is sent; a member who lost the key is refused on a replay too.
    const missing = await trigger(owner, ALL, { key: null });
    expect(missing.status).toBe(400);
    expect(((await missing.json()) as { error: { code: string } }).error.code).toBe('bad_request');
    expect((await trigger(editor, screens(first), { key })).status).toBe(403);

    for (const id of [made.message.id, [...ids][0] ?? '']) {
      expect((await clear(owner, id)).status).toBe(200);
    }
    expect((await clear(otherOwner, theirs.message.id)).status).toBe(200);
  });

  it('takes the four durations and no other, and ends a message at its expiry without a write', async () => {
    for (const minutes of EMERGENCY_DURATIONS_MINUTES) {
      const detail = await sent(
        await trigger(owner, screens(first), { fields: { durationMinutes: minutes } }),
      );
      expect(Date.parse(detail.message.expiresAt) - Date.parse(detail.message.createdAt)).toBe(
        minutes * 60_000,
      );
      expect((await clear(owner, detail.message.id)).status).toBe(200);
    }
    const rowsBefore = await messageRows(org);
    for (const durationMinutes of [0, 14, 30, 1441, 2880, -60, 60.5, '60', null]) {
      const refused = await trigger(owner, screens(first), { fields: { durationMinutes } });
      expect(refused.status, String(durationMinutes)).toBe(400);
    }
    // No expiry at all, and one the client names itself, are refused too.
    const withoutDuration = {
      severity: 'emergency',
      content: { type: 'text', heading: HEADING, body: BODY },
      target: ALL,
    };
    for (const json of [withoutDuration, request(ALL, { expiresAt: '2099-01-01T00:00:00.000Z' })]) {
      const refused = await owner.fetch('/api/emergency-messages', {
        method: 'POST',
        json,
        headers: { 'idempotency-key': randomUUID() },
      });
      expect(refused.status).toBe(400);
    }
    expect(await messageRows(org)).toEqual(rowsBefore);

    // Expired: nothing wrote it. It is no longer active, and a clear finds nothing to clear.
    const short = await sent(
      await trigger(owner, screens(first), { fields: { durationMinutes: 15 } }),
    );
    const auditBefore = await emergencyAudit(owner);
    await age(org, short.message.id, '16 minutes');
    const expired = await detailOf(owner, short.message.id);
    expect(expired.message).toMatchObject({ status: 'expired', clearedAt: null, showingCount: 0 });
    expect(expired.screens.map((row) => row.status)).toEqual(['ended']);
    const lists = await listOf(owner);
    expect(lists.active.map((m) => m.id)).not.toContain(short.message.id);
    expect(lists.recent.map((m) => m.id)).toContain(short.message.id);
    expect(await refusalOf(await clear(owner, short.message.id))).toEqual(
      await refusalOf(await clear(owner, randomUUID())),
    );
    expect(await emergencyAudit(owner)).toEqual(auditBefore);
    expect((await messageRows(org)).find((row) => row.id === short.message.id)?.cleared).toBe(
      false,
    );
  });

  it('clears once: a message that is already cleared answers 404 and writes no second row', async () => {
    const id = (await sent(await trigger(owner, screens(first, second)))).message.id;
    const auditBefore = (await emergencyAudit(owner)).length;
    const answers = await Promise.all([clear(owner, id), clear(admin, id), clear(owner, id)]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 404, 404]);
    const after = await emergencyAudit(owner);
    expect(after.length).toBe(auditBefore + 1);
    expect(after[0]).toMatchObject({
      action: 'emergency.clear',
      result: 'success',
      objectType: 'emergency_message',
      objectId: id,
      detail: null,
    });
    const cleared = await detailOf(owner, id);
    expect(cleared.message.status).toBe('cleared');
    expect(cleared.message.clearedBy?.id).toBe(after[0]?.actorId);

    expect(await refusalOf(await clear(owner, id))).toEqual(
      await refusalOf(await clear(owner, randomUUID())),
    );
    expect((await emergencyAudit(owner)).length).toBe(auditBefore + 1);
    // A body with a field is not this request.
    const withField = await owner.fetch(`/api/emergency-messages/${id}/clear`, {
      method: 'POST',
      json: { reason: 'done' },
    });
    expect(withField.status).toBe(400);
  });

  it('keeps nothing of a trigger or a clear whose audit row cannot be written', async () => {
    const migrator = process.env['TEST_DATABASE_MIGRATOR_URL'] ?? '';
    const rowsBefore = await messageRows(org);
    const key = randomUUID();
    const failed = await whileAuditFails(
      migrator,
      'emergency.trigger',
      async () => (await trigger(owner, screens(first), { key })).status,
    );
    expect(failed.refused).toBeGreaterThan(0);
    expect(failed.result).toBe(500);
    expect(await messageRows(org)).toEqual(rowsBefore);
    // The same request then goes through: the key made nothing the first time.
    const made = await sent(await trigger(owner, screens(first), { key }));

    const unclear = await whileAuditFails(
      migrator,
      'emergency.clear',
      async () => (await clear(owner, made.message.id)).status,
    );
    expect(unclear.refused).toBeGreaterThan(0);
    expect(unclear.result).toBe(500);
    expect((await detailOf(owner, made.message.id)).message).toMatchObject({
      status: 'active',
      clearedAt: null,
      clearedBy: null,
    });
    expect((await clear(owner, made.message.id)).status).toBe(200);
  });

  it('drops a deleted screen from a message, and refuses one that names a deleted screen', async () => {
    const kept = (await createDisplay(owner, org, 'D1 kept')).id;
    const gone = (await createDisplay(owner, org, 'D2 deleted')).id;
    const detail = await sent(await trigger(owner, screens(kept, gone)));
    const id = detail.message.id;
    await asMigratorIn(org.orgId, (client) =>
      client.query(
        `INSERT INTO emergency_delivery (emergency_id, display_id, org_id) VALUES ($1, $2, $3)`,
        [id, gone, org.orgId],
      ),
    );
    expect((await detailOf(owner, id)).message).toMatchObject({ screenCount: 2, reportedCount: 1 });
    const everyScreen = await sent(await trigger(owner, ALL));
    const total = everyScreen.message.screenCount;

    expect((await owner.fetch(`/api/displays/${gone}`, { method: 'DELETE' })).status).toBe(204);

    // The message goes on for the screens that are left; the acknowledgement is kept.
    const after = await detailOf(owner, id);
    expect(after.message).toMatchObject({ status: 'active', screenCount: 1, reportedCount: 1 });
    expect(after.screens.map((row) => row.display.id)).toEqual([kept]);
    expect((await detailOf(owner, everyScreen.message.id)).message.screenCount).toBe(total - 1);
    expect(JSON.stringify(await listOf(owner))).not.toContain(gone);

    // A deleted screen is an id never issued: alone, or among others.
    const unknown = await refusalOf(await trigger(owner, screens(randomUUID())));
    expect(await refusalOf(await trigger(owner, screens(gone)))).toEqual(unknown);
    expect(await refusalOf(await trigger(owner, screens(kept, gone)))).toEqual(unknown);

    // A message none of whose screens is left still reads, with no rows.
    const lone = (await createDisplay(owner, org, 'D3 lone')).id;
    const alone = await sent(await trigger(owner, screens(lone)));
    expect((await owner.fetch(`/api/displays/${lone}`, { method: 'DELETE' })).status).toBe(204);
    const empty = await detailOf(owner, alone.message.id);
    expect(empty.message).toMatchObject({ status: 'active', screenCount: 0 });
    expect(empty.screens).toEqual([]);
    for (const message of [id, everyScreen.message.id, alone.message.id]) {
      expect((await clear(owner, message)).status).toBe(200);
    }
  });
});

describe('emergency messages: the hourly limit', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  async function orgWithScreen(
    name: string,
  ): Promise<{ org: TestOrg; owner: Operator; display: string }> {
    const org = await createOrg(name);
    const owner = await signIn(t, org);
    return { org, owner, display: (await createDisplay(owner, org)).id };
  }

  it('[B20] refuses the trigger after the twentieth of an hour, records the refusal, and counts by the hour', async () => {
    const { org, owner, display } = await orgWithScreen('Emergency limit');
    const keys: string[] = [];
    const ids: string[] = [];
    for (let n = 0; n < EMERGENCY_TRIGGERS_PER_HOUR; n += 1) {
      const key = randomUUID();
      keys.push(key);
      ids.push((await sent(await trigger(owner, screens(display), { key }))).message.id);
    }
    // Clearing gives nothing back: the limit is on sending.
    expect((await clear(owner, ids[0] ?? '')).status).toBe(200);

    const refused = await trigger(owner, screens(display));
    expect(refused.status).toBe(429);
    const retryAfter = Number(refused.headers.get('retry-after'));
    expect(retryAfter).toBeGreaterThan(3500);
    expect(retryAfter).toBeLessThanOrEqual(3600);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe('rate_limited');
    expect(await messageRows(org)).toHaveLength(EMERGENCY_TRIGGERS_PER_HOUR);
    expect((await emergencyAudit(owner))[0]).toMatchObject({
      action: 'emergency.trigger',
      result: 'denied',
      actorId: org.membershipId,
      objectType: 'emergency_message',
      objectId: null,
      detail: { reason: 'rate_limited' },
    });

    // A repeat of a request that was sent answers its message: it sends nothing, so it is not counted.
    expect(
      (await sent(await trigger(owner, screens(display), { key: keys[3] ?? '' }), 200)).message.id,
    ).toBe(ids[3]);
    // An unknown screen still answers 404, before the limit, with no row.
    const auditBefore = (await emergencyAudit(owner)).length;
    expect((await trigger(owner, screens(randomUUID()))).status).toBe(404);
    expect((await emergencyAudit(owner)).length).toBe(auditBefore);

    // A refusal whose audit row cannot be written sends nothing either.
    const unrecorded = await whileAuditFails(
      process.env['TEST_DATABASE_MIGRATOR_URL'] ?? '',
      'emergency.trigger',
      async () => (await trigger(owner, screens(display))).status,
    );
    expect(unrecorded.refused).toBeGreaterThan(0);
    expect(unrecorded.result).toBe(500);
    expect(await messageRows(org)).toHaveLength(EMERGENCY_TRIGGERS_PER_HOUR);

    // The limit is the organisation's own.
    const elsewhere = await orgWithScreen('Emergency limit, another organisation');
    expect((await trigger(elsewhere.owner, screens(elsewhere.display))).status).toBe(201);

    // An hour on, the oldest no longer counts.
    await age(org, ids[1] ?? '', '61 minutes');
    expect((await trigger(owner, screens(display))).status).toBe(201);
    expect((await trigger(owner, screens(display))).status).toBe(429);
  });

  it('lets one of several triggers sent together take the last place under the limit', async () => {
    const { org, owner, display } = await orgWithScreen('Emergency limit race');
    for (let n = 0; n < EMERGENCY_TRIGGERS_PER_HOUR - 1; n += 1) {
      expect((await trigger(owner, screens(display))).status).toBe(201);
    }
    const answers = await Promise.all(
      Array.from({ length: 6 }, () => trigger(owner, screens(display))),
    );
    expect(answers.map((answer) => answer.status).sort()).toEqual([201, 429, 429, 429, 429, 429]);
    expect(await messageRows(org)).toHaveLength(EMERGENCY_TRIGGERS_PER_HOUR);
    const audit = await emergencyAudit(owner);
    expect(audit.filter((event) => event.result === 'denied')).toHaveLength(5);
    expect(audit.filter((event) => event.result === 'success')).toHaveLength(
      EMERGENCY_TRIGGERS_PER_HOUR,
    );
  });
});
