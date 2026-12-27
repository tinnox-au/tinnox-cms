/**
 * Emergency messages, the device side (CMS-14 step 4; docs/portal-v2/stage-c-emergency.md
 * sections 4 to 7; docs/player-protocol-v1.md section 8, "Heartbeat version 2").
 *
 * The heartbeat is answered in the version it was asked in. A version 2 reply names the one
 * active message that targets the credential's display; a version 2 report says which message
 * the player is drawing, and that acknowledgement is stored as the player's word, once per
 * screen and message, only for a message that targets the display.
 *
 * The messages here are written as the migrator, because the operator routes (step 3) are
 * another change: this file holds only what the heartbeat reads and writes.
 */
import { randomUUID } from 'node:crypto';
import {
  EMERGENCY_MAX_DURATION_MS,
  HeartbeatResponseV1Schema,
  HeartbeatResponseV2Schema,
  HeartbeatV1Schema,
  type EmergencySeverity,
  type HeartbeatResponseV2,
} from '@tinnox/contracts';
import { withOrg } from '@tinnox/db/testing';
import { EMERGENCY_ACK_GRACE_SECONDS } from '../src/player-emergency.ts';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  asMigratorIn,
  capturedLogs,
  createDisplay,
  createOrg,
  expectError,
  pairPlayer,
  signIn,
  startTestApp,
  statementHolds,
  type Operator,
  type PairedPlayer,
  type TestApp,
  type TestOrg,
} from './support.ts';

/** The heartbeat's read of the delivery row, which takes the row lock: nothing is locked yet. */
const HEARTBEAT_ROW_LOCK = /FROM display_delivery\s+WHERE display_id = \$1[^;]*FOR UPDATE/;
/** The heartbeat's write: the row lock is held, and the message for the reply has been read. */
const HEARTBEAT_WRITE = /^UPDATE display_delivery\s+SET reporting_registration_id/;
/** The write of a report ignored for a stale seq: its run, and nothing else. */
const IGNORED_WRITE = /^UPDATE display_delivery\s+SET recent_runs/;
/** The statements of apps/api/src/player-emergency.ts. */
const EMERGENCY_STATEMENT = /emergency_(message|target|delivery)/;

interface Stored {
  readonly reported_emergency_id: string | null;
  readonly reported_schema_version: number | null;
  readonly last_seq: string | null;
}

interface MessageOptions {
  readonly severity?: EmergencySeverity;
  readonly heading?: string;
  readonly body?: string;
  /** Display ids for scope `screens`; none is scope `all`. */
  readonly screens?: readonly string[];
  /** Seconds from now to the expiry, on the database's clock. */
  readonly expiresInSeconds?: number;
  /** Seconds ago the message was sent. */
  readonly sentSecondsAgo?: number;
}

describe('emergency messages in the heartbeat (CMS-14 step 4)', () => {
  const holds = statementHolds();
  const logs = capturedLogs();
  let t: TestApp;
  let org: TestOrg;
  let other: TestOrg;
  let operator: Operator;
  let otherOperator: Operator;

  beforeAll(async () => {
    t = await startTestApp({}, 1000, { wrapPool: holds.wrapPool, logger: logs.logger });
    org = await createOrg('Emergency heartbeat A');
    other = await createOrg('Emergency heartbeat B');
    operator = await signIn(t, org);
    otherOperator = await signIn(t, other);
  });
  afterEach(async () => {
    holds.disarmAll();
    // Each test starts with no active message in either organisation.
    for (const o of [org, other]) {
      await asMigratorIn(o.orgId, (migrator) =>
        migrator.query(
          `UPDATE emergency_message SET cleared_at = now(), cleared_by = $2
           WHERE org_id = $1 AND cleared_at IS NULL AND expires_at > now()`,
          [o.orgId, o.membershipId],
        ),
      );
    }
  });
  afterAll(async () => {
    await t.close();
  });

  function report(
    displayId: string,
    seq: number,
    version: 1 | 2,
    fields: Record<string, unknown> = {},
  ): string {
    return JSON.stringify({
      schemaVersion: version,
      seq,
      sentAt: new Date().toISOString(),
      displayId,
      downloadedPublicationId: null,
      activePublicationId: null,
      activeItemIndex: null,
      playerState: 'idle',
      staging: null,
      errors: [],
      player: { version: 'test', storagePersisted: null, online: true },
      ...(version === 2 ? { emergency: null } : {}),
      ...fields,
    });
  }
  /** A version 2 report that says the player is drawing `emergencyId` (or nothing). */
  const showing = (displayId: string, seq: number, emergencyId: string | null): string =>
    report(displayId, seq, 2, { emergency: emergencyId === null ? null : { id: emergencyId } });
  const heartbeat = (player: PairedPlayer, body: string): Promise<Response> =>
    fetch(`${t.url}/player/heartbeat`, {
      method: 'POST',
      headers: { ...player.headers, 'content-type': 'application/json' },
      body,
    });
  /** A version 2 heartbeat that must be answered 200 with a version 2 reply. */
  async function beat(player: PairedPlayer, body: string): Promise<HeartbeatResponseV2> {
    const response = await heartbeat(player, body);
    const text = await response.text();
    expect(response.status, text).toBe(200);
    return HeartbeatResponseV2Schema.parse(JSON.parse(text));
  }
  const revoke = (displayId: string): Promise<Response> =>
    operator.fetch(`/api/displays/${displayId}/revoke-player`, { method: 'POST' });

  /** Sends a message as the migrator; the start and the expiry are the database's clock. */
  async function send(o: TestOrg, options: MessageOptions = {}): Promise<string> {
    let id = '';
    await asMigratorIn(o.orgId, async (migrator) => {
      const sent = await migrator.query<{ id: string }>(
        `INSERT INTO emergency_message
           (org_id, severity, heading, body, scope, created_by, created_at, expires_at,
            idempotency_key)
         VALUES ($1, $2, $3, $4, $5, $6, now() - make_interval(secs => $7),
                 now() + make_interval(secs => $8), $9)
         RETURNING id`,
        [
          o.orgId,
          options.severity ?? 'warning',
          options.heading ?? 'Leave the building',
          options.body ?? 'Use the stairs.\nMeet at the car park.',
          options.screens === undefined ? 'all' : 'screens',
          o.membershipId,
          options.sentSecondsAgo ?? 0,
          options.expiresInSeconds ?? 3600,
          `step4-${randomUUID()}`,
        ],
      );
      id = sent.rows[0]?.id ?? '';
      for (const displayId of options.screens ?? []) {
        await migrator.query(
          'INSERT INTO emergency_target (emergency_id, display_id, org_id) VALUES ($1, $2, $3)',
          [id, displayId, o.orgId],
        );
      }
    });
    return id;
  }
  const clear = (o: TestOrg, id: string): Promise<void> =>
    asMigratorIn(o.orgId, (migrator) =>
      migrator.query(
        'UPDATE emergency_message SET cleared_at = now(), cleared_by = $2 WHERE id = $1',
        [id, o.membershipId],
      ),
    );
  /** Moves a message's whole life into the past, so it ran out a second ago (or `secondsAgo`). */
  const expire = (o: TestOrg, id: string, secondsAgo = 1): Promise<void> =>
    asMigratorIn(o.orgId, (migrator) =>
      migrator.query(
        `UPDATE emergency_message
         SET created_at = now() - make_interval(secs => $2 + 3600),
             expires_at = now() - make_interval(secs => $2)
         WHERE id = $1`,
        [id, secondsAgo],
      ),
    );

  const reading = () => t.testSql('reads what the heartbeats of a screen stored');
  const stored = (o: TestOrg, displayId: string): Promise<Stored | undefined> =>
    withOrg(reading(), o.orgId, async (tx) => {
      const { rows } = await tx.query<Stored>(
        `SELECT reported_emergency_id, reported_schema_version, last_seq FROM display_delivery
         WHERE display_id = $1 AND org_id = app_org_id()`,
        [displayId],
      );
      return rows[0];
    });
  /** The acknowledgements of a screen: message id and the time it was first reported. */
  const acknowledged = (
    o: TestOrg,
    displayId: string,
  ): Promise<{ emergency_id: string; first_reported_at: Date }[]> =>
    withOrg(reading(), o.orgId, async (tx) => {
      const { rows } = await tx.query<{ emergency_id: string; first_reported_at: Date }>(
        `SELECT emergency_id, first_reported_at FROM emergency_delivery
         WHERE display_id = $1 AND org_id = app_org_id() ORDER BY first_reported_at, emergency_id`,
        [displayId],
      );
      return rows;
    });
  /** Every acknowledgement of an organisation, whatever the screen. */
  const acknowledgementCount = (o: TestOrg): Promise<number> =>
    withOrg(reading(), o.orgId, async (tx) => {
      const { rows } = await tx.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM emergency_delivery WHERE org_id = app_org_id()',
      );
      return rows[0]?.n ?? 0;
    });

  async function screen(
    name: string,
    o: TestOrg = org,
    by: Operator = operator,
  ): Promise<{ id: string; player: PairedPlayer }> {
    const display = await createDisplay(by, o, name);
    return { id: display.id, player: await pairPlayer(t, by, display.id) };
  }

  it('answers a version 1 report exactly as before, with no message, while one is active for its screen', async () => {
    const { id, player } = await screen('v1 player');
    await send(org);

    const response = await heartbeat(player, report(id, 1, 1));
    expect(response.status).toBe(200);
    const text = await response.text();
    const reply = HeartbeatResponseV1Schema.parse(JSON.parse(text));
    // Byte for byte the version 1 reply: these five fields in this order and nothing else.
    expect(text).toBe(
      JSON.stringify({
        accepted: true,
        ignoredReason: null,
        desiredPublicationId: null,
        serverTime: reply.serverTime,
        nextHeartbeatInMs: t.config.limits.heartbeatIntervalSeconds * 1000,
      }),
    );
    // The version is stored, which is how the portal knows the player is too old.
    expect(await stored(org, id)).toEqual({
      reported_emergency_id: null,
      reported_schema_version: 1,
      last_seq: '1',
    });
    expect(await acknowledged(org, id)).toEqual([]);

    // A version 1 report cannot carry the version 2 field, and a body with no version is read
    // as version 1: both are refused with the text they always were, the first problem the
    // version 1 schema finds.
    for (const body of [report(id, 2, 1, { emergency: null }), '{}']) {
      const refused = await expectError(await heartbeat(player, body), 'validation_failed');
      const first = HeartbeatV1Schema.safeParse(JSON.parse(body)).error?.issues[0];
      expect(first).toBeDefined();
      expect(refused.details).toEqual([
        {
          path: 'report',
          message: `${first?.path.join('.') || 'report'}: ${first?.message ?? ''}`,
        },
      ]);
    }
    expect((await stored(org, id))?.last_seq).toBe('1');
  });

  it('a version 1 report runs no emergency statement; a version 2 report runs one, and a player that goes on showing a message no more', async () => {
    const { id, player } = await screen('cost');
    const seen: string[] = [];
    holds.hold((text) => {
      if (EMERGENCY_STATEMENT.test(text)) seen.push(text);
      return false;
    });
    const count = async (body: string): Promise<number> => {
      seen.length = 0;
      expect((await heartbeat(player, body)).status).toBe(200);
      return seen.length;
    };

    expect(await count(report(id, 1, 1))).toBe(0);
    // No message: the read of the active message, and nothing else.
    expect(await count(showing(id, 2, null))).toBe(1);
    const message = await send(org);
    expect(await count(showing(id, 3, null))).toBe(1);
    // The first acknowledgement: the read, and the delivery row. The message just read is the
    // one named, so it is not looked up again.
    expect(await count(showing(id, 4, message))).toBe(2);
    // Every later heartbeat while it shows: the read only.
    expect(await count(showing(id, 5, message))).toBe(1);
    expect(await count(showing(id, 6, message.toUpperCase()))).toBe(1);
    // A replayed report stores nothing and looks nothing up: the read only.
    expect(await count(showing(id, 6, randomUUID()))).toBe(1);
    // An id that is neither the active message nor the stored one is looked up, once per report.
    expect(await count(showing(id, 7, randomUUID()))).toBe(2);
    expect(await count(report(id, 8, 1))).toBe(0);
  });

  it('names the active message of the screen to a version 2 report, and none when there is none', async () => {
    const { id, player } = await screen('v2 player');
    const none = await beat(player, showing(id, 1, null));
    expect(none).toMatchObject({ accepted: true, ignoredReason: null, emergency: null });
    expect(await stored(org, id)).toEqual({
      reported_emergency_id: null,
      reported_schema_version: 2,
      last_seq: '1',
    });

    const message = await send(org, {
      severity: 'emergency',
      heading: 'Fire alarm',
      body: 'Leave by the nearest exit.\nDo not use the lifts.',
      expiresInSeconds: 900,
    });
    const reply = await beat(player, showing(id, 2, null));
    // Nothing but the message: no sender, no targets, no expiry time.
    expect(reply.emergency).toEqual({
      id: message,
      severity: 'emergency',
      content: {
        type: 'text',
        heading: 'Fire alarm',
        body: 'Leave by the nearest exit.\nDo not use the lifts.',
      },
      remainingMs: reply.emergency?.remainingMs,
    });
    // The time left on the database's clock: 15 minutes, less the moment since.
    expect(reply.emergency?.remainingMs).toBeGreaterThan(890_000);
    expect(reply.emergency?.remainingMs).toBeLessThanOrEqual(900_000);
  });

  it('names one message of several: the highest severity, then the newest', async () => {
    const { id, player } = await screen('several');
    const oldNotice = await send(org, { severity: 'notice', sentSecondsAgo: 300 });
    const newNotice = await send(org, { severity: 'notice', sentSecondsAgo: 10, screens: [id] });
    expect((await beat(player, showing(id, 1, null))).emergency?.id).toBe(newNotice);

    const oldWarning = await send(org, { severity: 'warning', sentSecondsAgo: 600 });
    expect((await beat(player, showing(id, 2, null))).emergency?.id).toBe(oldWarning);
    const emergency = await send(org, {
      severity: 'emergency',
      sentSecondsAgo: 900,
      screens: [id],
    });
    expect((await beat(player, showing(id, 3, null))).emergency?.id).toBe(emergency);

    // Clearing the one shown brings up the next, down to none.
    await clear(org, emergency);
    expect((await beat(player, showing(id, 4, null))).emergency?.id).toBe(oldWarning);
    await clear(org, oldWarning);
    await clear(org, newNotice);
    expect((await beat(player, showing(id, 5, null))).emergency?.id).toBe(oldNotice);
    await clear(org, oldNotice);
    expect((await beat(player, showing(id, 6, null))).emergency).toBeNull();
  });

  it('never names a message for other screens or of another organisation', async () => {
    const a = await screen('targeted');
    const b = await screen('not targeted');
    const foreign = await screen('foreign', other, otherOperator);

    // For screen a only.
    const forA = await send(org, { screens: [a.id] });
    expect((await beat(a.player, showing(a.id, 1, null))).emergency?.id).toBe(forA);
    expect((await beat(b.player, showing(b.id, 1, null))).emergency).toBeNull();
    expect((await beat(foreign.player, showing(foreign.id, 1, null))).emergency).toBeNull();

    // For every screen of the other organisation: none of this organisation's screens.
    const theirs = await send(other, { severity: 'emergency', heading: 'Theirs' });
    expect((await beat(foreign.player, showing(foreign.id, 2, null))).emergency?.id).toBe(theirs);
    expect((await beat(a.player, showing(a.id, 2, null))).emergency?.id).toBe(forA);
    expect((await beat(b.player, showing(b.id, 2, null))).emergency).toBeNull();

    // A screen paired while a message for all screens is up is included (section 2).
    const forAll = await send(org, { severity: 'emergency' });
    const late = await screen('paired during the emergency');
    expect((await beat(late.player, showing(late.id, 1, null))).emergency?.id).toBe(forAll);
    expect((await beat(foreign.player, showing(foreign.id, 3, null))).emergency?.id).toBe(theirs);
  });

  it('reflects an expiry, by the database clock, and a clear on the next reply', async () => {
    const { id, player } = await screen('lifetime');
    // The application's clock is not what decides: two days ahead, the message is still up.
    const lasting = await send(org);
    t.advanceClock(2 * EMERGENCY_MAX_DURATION_MS);
    expect((await beat(player, showing(id, 1, null))).emergency?.id).toBe(lasting);

    await expire(org, lasting);
    expect((await beat(player, showing(id, 2, null))).emergency).toBeNull();

    const cleared = await send(org);
    expect((await beat(player, showing(id, 3, null))).emergency?.id).toBe(cleared);
    await clear(org, cleared);
    expect((await beat(player, showing(id, 4, null))).emergency).toBeNull();

    // Close to its end a message is named with the whole milliseconds left, never zero.
    const ending = await send(org, { expiresInSeconds: 2, sentSecondsAgo: 60 });
    const last = (await beat(player, showing(id, 5, null))).emergency;
    expect(last?.id).toBe(ending);
    expect(last?.remainingMs).toBeGreaterThanOrEqual(1);
    expect(last?.remainingMs).toBeLessThanOrEqual(2000);
  });

  it('stores the acknowledgement once per screen and message, and keeps it after the message ends', async () => {
    const { id, player } = await screen('acknowledging');
    const message = await send(org, { screens: [id] });

    await beat(player, showing(id, 1, null));
    expect(await acknowledged(org, id)).toEqual([]);

    // An id in capitals is the same id.
    await beat(player, showing(id, 2, message.toUpperCase()));
    expect((await stored(org, id))?.reported_emergency_id).toBe(message);
    const first = await acknowledged(org, id);
    expect(first.map((row) => row.emergency_id)).toEqual([message]);

    // Reported again and again: still one row, with the first time.
    await beat(player, showing(id, 3, message));
    await beat(player, showing(id, 4, null));
    expect((await stored(org, id))?.reported_emergency_id).toBeNull();
    await beat(player, showing(id, 5, message));
    expect(await acknowledged(org, id)).toEqual(first);
    expect((await stored(org, id))?.reported_emergency_id).toBe(message);

    // The player may name a message once more after it ended: it still targets the screen.
    await clear(org, message);
    const reply = await beat(player, showing(id, 6, message));
    expect(reply).toMatchObject({ accepted: true, emergency: null });
    expect((await stored(org, id))?.reported_emergency_id).toBe(message);
    const ended = await send(org, { sentSecondsAgo: 60 });
    await expire(org, ended);
    await beat(player, showing(id, 7, ended));
    expect((await acknowledged(org, id)).map((row) => row.emergency_id)).toEqual([message, ended]);

    // Not one that ran out long ago: no honest player still draws it. Stored as none, and the
    // report is accepted as usual.
    const longGone = await send(org, { sentSecondsAgo: 60 });
    await expire(org, longGone, EMERGENCY_ACK_GRACE_SECONDS + 60);
    expect(await beat(player, showing(id, 8, longGone))).toMatchObject({ accepted: true });
    expect((await stored(org, id))?.reported_emergency_id).toBeNull();
    expect(await acknowledged(org, id)).toHaveLength(2);
    const justInside = await send(org, { sentSecondsAgo: 60 });
    await expire(org, justInside, EMERGENCY_ACK_GRACE_SECONDS - 60);
    await beat(player, showing(id, 9, justInside));
    expect((await stored(org, id))?.reported_emergency_id).toBe(justInside);
    expect(await acknowledged(org, id)).toHaveLength(3);

    // A version 1 report after that names none.
    expect((await heartbeat(player, report(id, 10, 1))).status).toBe(200);
    expect(await stored(org, id)).toEqual({
      reported_emergency_id: null,
      reported_schema_version: 1,
      last_seq: '10',
    });
    expect(await acknowledged(org, id)).toHaveLength(3);
  });

  it('accepts a report with a false acknowledgement and stores it as none: an unknown id, another screen’s message, another organisation’s', async () => {
    const mine = await screen('false acknowledgement');
    const neighbour = await screen('neighbour');
    const foreign = await screen('foreign acknowledgement', other, otherOperator);
    const current = await send(org, { screens: [mine.id] });
    const forNeighbour = await send(org, { screens: [neighbour.id], severity: 'emergency' });
    const theirs = await send(other, { severity: 'emergency' });
    const before = [await acknowledgementCount(org), await acknowledgementCount(other)];

    let seq = 0;
    for (const [what, falseId] of [
      ['an id never issued', randomUUID()],
      ['a message for another screen of the organisation', forNeighbour],
      ['a message of another organisation', theirs],
    ] as const) {
      seq += 1;
      // Accepted and answered as usual, with the screen's own message: a refusal would leave
      // the player without a reply, and a player with no reply keeps its message.
      const reply = await beat(mine.player, showing(mine.id, seq, falseId));
      expect(reply, what).toMatchObject({ accepted: true, ignoredReason: null });
      expect(reply.emergency?.id, what).toBe(current);
      expect(await stored(org, mine.id), what).toEqual({
        reported_emergency_id: null,
        reported_schema_version: 2,
        last_seq: String(seq),
      });
    }
    // The same answer for the three: nothing tells an id of another organisation from one
    // never issued. And nothing was written anywhere.
    expect(await acknowledged(org, mine.id)).toEqual([]);
    expect(await acknowledged(org, neighbour.id)).toEqual([]);
    expect(await acknowledged(other, foreign.id)).toEqual([]);
    expect([await acknowledgementCount(org), await acknowledgementCount(other)]).toEqual(before);

    // A false id after a true one takes the true one off the stored report, and the record of
    // the first report stays.
    await beat(mine.player, showing(mine.id, 4, current));
    await beat(mine.player, showing(mine.id, 5, theirs));
    expect((await stored(org, mine.id))?.reported_emergency_id).toBeNull();
    expect((await acknowledged(org, mine.id)).map((row) => row.emergency_id)).toEqual([current]);
  });

  it('ignores the acknowledgement of a stale or replayed report, and still names the current message', async () => {
    const { id, player } = await screen('replay');
    const message = await send(org);
    await beat(player, showing(id, 10, null));

    for (const seq of [10, 3]) {
      const reply = await beat(player, showing(id, seq, message));
      expect(reply).toMatchObject({ accepted: false, ignoredReason: 'stale_seq' });
      // Named all the same, so a late report never takes a message down by mistake.
      expect(reply.emergency?.id).toBe(message);
    }
    expect(await stored(org, id)).toEqual({
      reported_emergency_id: null,
      reported_schema_version: 2,
      last_seq: '10',
    });
    expect(await acknowledged(org, id)).toEqual([]);

    // A replay of an acknowledging report after the player stopped showing it changes nothing.
    await beat(player, showing(id, 11, message));
    await beat(player, showing(id, 12, null));
    const replay = await beat(player, showing(id, 11, message));
    expect(replay.accepted).toBe(false);
    expect((await stored(org, id))?.reported_emergency_id).toBeNull();
    expect(await acknowledged(org, id)).toHaveLength(1);
  });

  it('a revoked credential learns nothing and writes nothing', async () => {
    const { id, player } = await screen('revoked');
    const message = await send(org);
    expect((await beat(player, showing(id, 1, null))).emergency?.id).toBe(message);

    expect((await revoke(id)).status).toBe(200);
    const response = await heartbeat(player, showing(id, 2, message));
    const text = await response.clone().text();
    await expectError(response, 'device_revoked');
    expect(text).not.toContain(message);
    expect(text).not.toContain('Leave the building');
    expect(await acknowledged(org, id)).toEqual([]);
    expect((await stored(org, id))?.last_seq).toBe('1');

    // Nor does a request with no credential, or with one that was never issued.
    const without: Record<string, string>[] = [{}, { authorization: `Bearer ${'x'.repeat(43)}` }];
    for (const headers of without) {
      const anonymous = await fetch(`${t.url}/player/heartbeat`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: showing(id, 3, message),
      });
      expect(anonymous.status).toBe(401);
      expect(await anonymous.text()).not.toContain('Leave the building');
    }
  });

  it('a credential of one screen that reports as another screen is refused, and told nothing of that screen’s message', async () => {
    const mine = await screen('own screen');
    const target = await screen('other screen');
    const message = await send(org, { screens: [target.id] });
    const response = await heartbeat(mine.player, showing(target.id, 1, message));
    const text = await response.clone().text();
    await expectError(response, 'forbidden');
    expect(text).not.toContain(message);
    expect(text).not.toContain('Leave the building');
    expect(await acknowledged(org, target.id)).toEqual([]);
  });

  it('the revocation window: a report whose registration is revoked before it locks the row is told no message and stores nothing', async () => {
    const { id, player } = await screen('window before the lock');
    const message = await send(org);
    expect((await beat(player, showing(id, 1, null))).emergency?.id).toBe(message);

    // Past its credential lookup, before it has locked anything.
    const held = holds.hold((text) => HEARTBEAT_ROW_LOCK.test(text));
    const late = heartbeat(player, showing(id, 2, message));
    await held.reached;
    try {
      expect((await revoke(id)).status).toBe(200);
    } finally {
      held.release();
    }
    const answered = await late;
    expect(answered.status).toBe(200);
    // Answered by the sequence rule, as before (D8), and with no message.
    expect(await answered.json()).toEqual({
      accepted: true,
      ignoredReason: null,
      desiredPublicationId: null,
      serverTime: expect.any(String) as string,
      nextHeartbeatInMs: t.config.limits.heartbeatIntervalSeconds * 1000,
      emergency: null,
    });
    expect(await stored(org, id)).toEqual({
      reported_emergency_id: null,
      reported_schema_version: 2,
      last_seq: '1',
    });
    expect(await acknowledged(org, id)).toEqual([]);
    await expectError(await heartbeat(player, showing(id, 3, message)), 'device_revoked');

    // The same for a replayed report in the window, which stores no acknowledgement.
    const again = await screen('window, stale report');
    await beat(again.player, showing(again.id, 5, null));
    const heldStale = holds.hold((text) => HEARTBEAT_ROW_LOCK.test(text));
    const stale = heartbeat(again.player, showing(again.id, 5, message));
    await heldStale.reached;
    try {
      expect((await revoke(again.id)).status).toBe(200);
    } finally {
      heldStale.release();
    }
    expect(await (await stale).json()).toMatchObject({
      accepted: false,
      ignoredReason: 'stale_seq',
      emergency: null,
    });
  });

  it('the revocation window: a report revoked after the message was read, before its write, is told no message and records no acknowledgement', async () => {
    const { id, player } = await screen('window before the write');
    const message = await send(org);
    await beat(player, showing(id, 1, null));

    // Stopped before its write: the row is locked, and the message has been read for the reply.
    const held = holds.hold((text) => HEARTBEAT_WRITE.test(text));
    const late = heartbeat(player, showing(id, 2, message));
    await held.reached;
    try {
      // The revoke does not need the delivery row, so it commits while the report is held.
      expect((await revoke(id)).status).toBe(200);
    } finally {
      held.release();
    }
    const answered = await late;
    expect(answered.status).toBe(200);
    expect(await answered.json()).toMatchObject({ accepted: true, emergency: null });
    expect(await stored(org, id)).toEqual({
      reported_emergency_id: null,
      reported_schema_version: 2,
      last_seq: '1',
    });
    expect(await acknowledged(org, id)).toEqual([]);
  });

  it('the revocation window: an ignored report revoked after the message was read, before its write, is told no message', async () => {
    const { id, player } = await screen('stale, window before the write');
    const message = await send(org);
    await beat(player, showing(id, 5, null));
    // While its registration is active, an ignored report is told the message.
    expect(await (await heartbeat(player, showing(id, 5, null))).json()).toMatchObject({
      accepted: false,
      emergency: { id: message },
    });

    const held = holds.hold((text) => IGNORED_WRITE.test(text));
    const late = heartbeat(player, showing(id, 5, null));
    await held.reached;
    try {
      expect((await revoke(id)).status).toBe(200);
    } finally {
      held.release();
    }
    const answered = await late;
    expect(answered.status).toBe(200);
    expect(await answered.json()).toMatchObject({
      accepted: false,
      ignoredReason: 'stale_seq',
      emergency: null,
    });
    await expectError(await heartbeat(player, showing(id, 6, null)), 'device_revoked');
  });

  it('answers a malformed version 2 report 400, never a 500, and stores nothing', async () => {
    const { id, player } = await screen('malformed');
    const message = await send(org);
    await beat(player, showing(id, 1, null));

    const v2 = report(id, 2, 2);
    const version = '"schemaVersion":2';
    const bodies: readonly (readonly [string, string])[] = [
      ['no emergency field', v2.replace(',"emergency":null', '')],
      ['emergency as a string', report(id, 2, 2, { emergency: message })],
      ['an id that is not a uuid', report(id, 2, 2, { emergency: { id: 'not-a-uuid' } })],
      [
        'an id that is SQL',
        report(id, 2, 2, { emergency: { id: "' OR 1=1; DROP TABLE emergency_message; --" } }),
      ],
      [
        'a uuid with SQL after it',
        report(id, 2, 2, { emergency: { id: `${message}' OR '1'='1` } }),
      ],
      ['an id that is an object', report(id, 2, 2, { emergency: { id: { $ne: null } } })],
      ['an id that is a list', report(id, 2, 2, { emergency: { id: [message] } })],
      ['an id that is a number', report(id, 2, 2, { emergency: { id: 1 } })],
      ['an empty acknowledgement', report(id, 2, 2, { emergency: {} })],
      ['an unknown field beside the id', report(id, 2, 2, { emergency: { id: message, at: 1 } })],
      ['a list of acknowledgements', report(id, 2, 2, { emergency: [{ id: message }] })],
      ['an unknown top-level field', report(id, 2, 2, { admin: true })],
      ['version 3', v2.replace(version, '"schemaVersion":3')],
      ['the version as text', v2.replace(version, '"schemaVersion":"2"')],
      ['the version as 2.5', v2.replace(version, '"schemaVersion":2.5')],
      ['a rule of every version broken', report(id, 2, 2, { playerState: 'playing' })],
      ['a negative seq', report(id, -1, 2)],
      ['a list', '[]'],
      ['null', 'null'],
    ];
    for (const [what, body] of bodies) {
      const response = await heartbeat(player, body);
      const text = await response.clone().text();
      const error = await expectError(response, 'validation_failed');
      expect(error.code, `${what}: ${text}`).toBe('validation_failed');
      // No refusal says anything about a message.
      expect(text, what).not.toContain('Leave the building');
    }
    // Not JSON at all: refused by the body parser before the route, as for any version.
    await expectError(await heartbeat(player, '{"schemaVersion":2'), 'bad_request');
    const oversized = await heartbeat(
      player,
      report(id, 2, 2, { emergency: { id: message, pad: 'x'.repeat(17 * 1024) } }),
    );
    expect(oversized.status).toBe(413);

    expect(await stored(org, id)).toEqual({
      reported_emergency_id: null,
      reported_schema_version: 2,
      last_seq: '1',
    });
    expect(await acknowledged(org, id)).toEqual([]);
    // The table is still there, and the player still works.
    expect((await beat(player, showing(id, 2, message))).emergency?.id).toBe(message);
  });

  it('refuses a version 2 report for another display or publication as it does a version 1 report', async () => {
    const { id, player } = await screen('v2 rules');
    const elsewhere = await createDisplay(operator, org, 'v2 rules, elsewhere');
    await expectError(await heartbeat(player, showing(elsewhere.id, 1, null)), 'forbidden');
    await expectError(
      await heartbeat(player, report(id, 1, 2, { downloadedPublicationId: randomUUID() })),
      'conflict',
    );
    expect((await stored(org, id))?.last_seq ?? null).toBeNull();
  });

  it('passes over a stored message whose text breaks a rule the player would refuse the reply for, and says so in the log once', async () => {
    const { id, player } = await screen('unsendable');
    // A heading the contract refuses (a zero-width space) and the database's checks let through.
    const broken = await send(org, { heading: 'Evacuate\u200bnow', severity: 'emergency' });
    logs.lines.length = 0;

    // The heartbeat keeps working: a reply the player would refuse costs it the publication hint.
    expect(await beat(player, showing(id, 1, null))).toMatchObject({
      accepted: true,
      emergency: null,
    });
    // The next best message is named in its place.
    const fine = await send(org, { severity: 'notice' });
    expect((await beat(player, showing(id, 2, null))).emergency?.id).toBe(fine);
    // The broken one cannot be acknowledged into the reply either.
    expect((await beat(player, showing(id, 3, broken))).emergency?.id).toBe(fine);

    const lines = logs.lines.filter((entry) => entry['emergencyId'] === broken);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ level: 50 });
    expect(JSON.stringify(lines[0])).not.toContain('Evacuate');
  });
});
