/**
 * Copied players, the heartbeat's side (docs/licence-copied-players-design.md sections 6.1 and 6.3;
 * RES-137). A player page draws a random run when it starts and sends it in heartbeat version 3.
 * Two copies of one player send one credential in turn, so their runs keep coming back: ten
 * returns within ten minutes open an episode on the display's row. The rule itself is
 * packages/domain's (reduceRuns); this file holds what the route feeds it, what it stores and when,
 * and that no answer to a player changes.
 *
 * Every instant is the application's clock, which the tests only move forward.
 */
import { randomUUID } from 'node:crypto';
import {
  HeartbeatResponseV1Schema,
  HeartbeatResponseV2Schema,
  HeartbeatResponseV4Schema,
  type HeartbeatResponse,
} from '@tinnox/contracts';
import { waitForLockWaiters, withOrg } from '@tinnox/db/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  asMigratorIn,
  auditEvents,
  capturedLogs,
  createDisplay,
  createOrg,
  expectError,
  faultHarness,
  pairPlayer,
  signIn,
  startTestApp,
  statementHolds,
  type Operator,
  type PairedPlayer,
  type TestApp,
  type TestOrg,
} from './support.ts';

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
/** The heartbeat's read of the delivery row, which takes the row lock: nothing is locked yet. */
const ROW_LOCK = /FROM display_delivery\s+WHERE display_id = \$1[^;]*FOR UPDATE/;
/** Either write of the heartbeat: the whole report, or the run of an ignored one. */
const WRITE = /^UPDATE display_delivery\s+SET (reporting_registration_id|recent_runs)/;
const COPIES_LINE = 'copies of one player are reporting in turn';
/** One for each return, for the pilot. It must not hold the words staff search for each week. */
const RETURN_LINE = 'a player start reported again after another start';

interface Stored {
  readonly reporting_registration_id: string | null;
  readonly last_seq: string | null;
  readonly last_heartbeat_at: Date | null;
  readonly recent_runs: (string | null)[] | null;
  readonly recent_runs_at: Date[] | null;
  readonly run_returns: number;
  readonly run_returns_since: Date | null;
  readonly copies_first_seen_at: Date | null;
  readonly copies_last_seen_at: Date | null;
  readonly copies_recorded_for: Date | null;
  readonly copies_alerted_for: Date | null;
}

describe('copied players in the heartbeat (RES-137)', () => {
  const holds = statementHolds();
  const faults = faultHarness();
  const logs = capturedLogs();
  let t: TestApp;
  let org: TestOrg;
  let operator: Operator;

  beforeAll(async () => {
    t = await startTestApp({}, 1000, {
      wrapPool: (pool) => faults.wrapPool(holds.wrapPool(pool)),
      logger: logs.logger,
    });
    org = await createOrg('Copied players');
    operator = await signIn(t, org);
  });
  afterEach(() => {
    holds.disarmAll();
    faults.disarmAll();
  });
  afterAll(async () => {
    await t.close();
  });

  /** A report in version 3 when it names a run, else in version 1; `fields` win. */
  function report(
    displayId: string,
    seq: number,
    run: string | null,
    fields: Record<string, unknown> = {},
  ): string {
    return JSON.stringify({
      schemaVersion: run === null ? 1 : 3,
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
      ...(run === null ? {} : { emergency: null, run }),
      ...fields,
    });
  }
  const heartbeat = (player: PairedPlayer, body: string): Promise<Response> =>
    fetch(`${t.url}/player/heartbeat`, {
      method: 'POST',
      headers: { ...player.headers, 'content-type': 'application/json' },
      body,
    });
  /** A heartbeat that must be answered 200, some time after the one before it. */
  async function beat(
    player: PairedPlayer,
    body: string,
    afterMs = 7_500,
  ): Promise<HeartbeatResponse> {
    t.advanceClock(afterMs);
    const response = await heartbeat(player, body);
    const text = await response.text();
    expect(response.status, text).toBe(200);
    return JSON.parse(text) as HeartbeatResponse;
  }
  const reading = () => t.testSql('reads what the heartbeats of a screen stored');
  async function stored(displayId: string, o: TestOrg = org): Promise<Stored> {
    const row = await withOrg(reading(), o.orgId, async (tx) => {
      const { rows } = await tx.query<Stored>(
        `SELECT reporting_registration_id, last_seq, last_heartbeat_at, recent_runs, recent_runs_at, run_returns,
                run_returns_since, copies_first_seen_at, copies_last_seen_at, copies_recorded_for,
                copies_alerted_for
         FROM display_delivery WHERE display_id = $1 AND org_id = app_org_id()`,
        [displayId],
      );
      return rows[0];
    });
    if (row === undefined) throw new Error('the screen has no delivery row');
    return row;
  }
  async function screen(name: string): Promise<{ id: string; player: PairedPlayer }> {
    const display = await createDisplay(operator, org, name);
    return { id: display.id, player: await pairPlayer(t, operator, display.id) };
  }
  /** Two runs in turn, `reports` reports in all; the seq only rises. Gives the last seq. */
  async function inTurn(
    s: { id: string; player: PairedPlayer },
    runs: readonly (string | null)[],
    reports: number,
    fromSeq = 0,
  ): Promise<number> {
    for (let i = 0; i < reports; i += 1) {
      await beat(s.player, report(s.id, fromSeq + i + 1, runs[i % runs.length] ?? null));
    }
    return fromSeq + reports;
  }
  const episodeLines = (displayId: string) =>
    logs.lines.filter((l) => l['displayId'] === displayId && l.msg === COPIES_LINE);
  /** The counts of the lines of returns, in order; each line names the screen, never a run. */
  const returnsLogged = (s: { id: string; player: PairedPlayer }, o: TestOrg = org) =>
    logs.lines
      .filter((l) => l['displayId'] === s.id && l.msg === RETURN_LINE)
      .map((l) => {
        expect(l).toMatchObject({
          level: 30,
          orgId: o.orgId,
          registrationId: s.player.registrationId,
        });
        return l['runReturns'];
      });
  /** What the copy_episodes job does to an episode it has recorded. */
  const markRecorded = (displayId: string): Promise<void> =>
    asMigratorIn(org.orgId, (migrator) =>
      migrator.query(
        `UPDATE display_delivery
         SET copies_recorded_for = copies_first_seen_at, copies_alerted_for = copies_first_seen_at
         WHERE display_id = $1`,
        [displayId],
      ),
    );

  it('[B26.9] opens an episode at the tenth return of two runs in turn, not one before, and says so once', async () => {
    const s = await screen('Two copies');
    const runs = [randomUUID(), randomUUID()];
    // The first report of each is no return: ten returns are the reports 3 to 12.
    await inTurn(s, runs, 11);
    const before = await stored(s.id);
    expect(before.run_returns).toBe(9);
    expect(before.copies_first_seen_at).toBeNull();
    expect(before.copies_last_seen_at).toBeNull();
    expect(episodeLines(s.id)).toEqual([]);
    expect(returnsLogged(s)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);

    await inTurn(s, [runs[1] ?? null], 1, 11);
    const opened = await stored(s.id);
    expect(opened.run_returns).toBe(10);
    expect(opened.copies_first_seen_at).not.toBeNull();
    expect(opened.copies_last_seen_at).toEqual(opened.copies_first_seen_at);
    expect(opened.recent_runs).toEqual([runs[1], runs[0]]);
    expect(opened.recent_runs_at).toHaveLength(2);
    expect(opened.recent_runs_at?.[0]).toEqual(opened.copies_first_seen_at);
    expect(opened.copies_recorded_for).toBeNull();

    // The episode goes on: its start stays, its last time moves, and nothing more is said.
    await inTurn(s, runs, 4, 12);
    const later = await stored(s.id);
    expect(later.copies_first_seen_at).toEqual(opened.copies_first_seen_at);
    expect(later.copies_last_seen_at?.getTime()).toBeGreaterThan(
      opened.copies_last_seen_at?.getTime() ?? Infinity,
    );
    const lines = episodeLines(s.id);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: 40,
      orgId: org.orgId,
      registrationId: s.player.registrationId,
    });
    // The count is logged up to the threshold: past it there is nothing to learn from more lines.
    expect(later.run_returns).toBe(14);
    expect(returnsLogged(s)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    // No line of the log carries a run, and the heartbeat audits nothing (D3).
    for (const run of runs) expect(JSON.stringify(logs.lines)).not.toContain(run);
    expect((await auditEvents(operator)).filter((e) => e.action.includes('copies'))).toEqual([]);
  });

  it('[B26.9] counts the reports it ignores as stale, as one of two Linux copies sends them after a restart', async () => {
    const s = await screen('Stale copy');
    const [ahead, behind] = [randomUUID(), randomUUID()];
    // One copy's seq is an hour ahead, so every report of the other is ignored.
    for (let i = 0; i < 6; i += 1) {
      expect(await beat(s.player, report(s.id, 3_600_000 + i, ahead))).toMatchObject({
        accepted: true,
      });
      expect(await beat(s.player, report(s.id, 1 + i, behind))).toMatchObject({
        accepted: false,
        ignoredReason: 'stale_seq',
      });
    }
    const row = await stored(s.id);
    expect(row.run_returns).toBe(10);
    expect(row.copies_first_seen_at).not.toBeNull();
    expect(row.recent_runs).toEqual([behind, ahead]);
    // The tenth return was an ignored report: it opened the episode, and changed nothing else.
    expect(row.last_seq).toBe('3600005');
    // Its time is not the last report's either, which offline alerts read: that is 7.5 s earlier.
    expect(row.last_heartbeat_at?.getTime()).toBeLessThan(
      (row.copies_first_seen_at?.getTime() ?? 0) - 7_000,
    );
    expect(episodeLines(s.id)).toHaveLength(1);
    // The returns of the ignored reports are logged with the others.
    expect(returnsLogged(s)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('logs a return, and an episode, only once their report is stored', async () => {
    const s = await screen('Not stored');
    const runs = [randomUUID(), randomUUID()];
    await inTurn(s, runs, 11);
    // The tenth return: its transaction fails after the row was written.
    const failed = faults.arm({ mode: 'backend-killed', at: /INSERT INTO heartbeat_log/ });
    t.advanceClock(20_000);
    const body = report(s.id, 12, runs[1] ?? null);
    const refused = await heartbeat(s.player, body);
    await expectError(refused, 'internal_error');
    await failed.delivered;
    expect((await stored(s.id)).run_returns).toBe(9);
    expect(returnsLogged(s)).toHaveLength(9);
    expect(episodeLines(s.id)).toEqual([]);
    // Sent again, it is stored and said once.
    await beat(s.player, body);
    expect(returnsLogged(s)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(episodeLines(s.id)).toHaveLength(1);
  });

  it('opens none for a player that restarts, however often, and none for one run', async () => {
    const s = await screen('Restarts');
    await inTurn(s, [randomUUID()], 12);
    expect((await stored(s.id)).run_returns).toBe(0);
    expect(returnsLogged(s)).toEqual([]);
    let seq = 12;
    for (let i = 0; i < 20; i += 1) seq = await inTurn(s, [randomUUID()], 1, seq);
    const row = await stored(s.id);
    expect(row.run_returns).toBe(0);
    expect(row.copies_first_seen_at).toBeNull();
    // Sixteen are remembered, as many as the row may hold.
    expect(row.recent_runs).toHaveLength(16);
    expect(row.recent_runs_at).toHaveLength(16);
  });

  it('counts a player without a run as one of the two, in versions 1 and 2', async () => {
    const s = await screen('Old and new');
    const run = randomUUID();
    let seq = 0;
    for (let i = 0; i < 6; i += 1) {
      await beat(s.player, report(s.id, ++seq, run));
      const old = i % 2 === 0 ? {} : { schemaVersion: 2, emergency: null };
      await beat(s.player, report(s.id, ++seq, null, old));
    }
    const row = await stored(s.id);
    expect(row.recent_runs).toEqual([null, run]);
    expect(row.run_returns).toBe(10);
    expect(row.copies_first_seen_at).not.toBeNull();
  });

  it('reads a run in either case as one run', async () => {
    const s = await screen('Upper case');
    const run = randomUUID();
    await inTurn(s, [run, run.toUpperCase()], 4);
    expect((await stored(s.id)).recent_runs).toEqual([run]);
    expect((await stored(s.id)).run_returns).toBe(0);
  });

  it('begins a new episode after a day without copies, and keeps the one before it until then', async () => {
    const s = await screen('Two episodes');
    const runs = [randomUUID(), randomUUID()];
    let seq = await inTurn(s, runs, 12);
    await markRecorded(s.id);
    const first = await stored(s.id);

    // Within a day it is the same episode, still recorded.
    t.advanceClock(DAY_MS - 5 * MINUTE_MS);
    seq = await inTurn(s, runs, 12, seq);
    const same = await stored(s.id);
    expect(same.copies_first_seen_at).toEqual(first.copies_first_seen_at);
    expect(same.copies_recorded_for).toEqual(first.copies_first_seen_at);
    expect(same.copies_alerted_for).toEqual(first.copies_first_seen_at);

    t.advanceClock(DAY_MS);
    await inTurn(s, runs, 12, seq);
    const second = await stored(s.id);
    expect(second.copies_first_seen_at?.getTime()).toBeGreaterThan(
      same.copies_last_seen_at?.getTime() ?? Infinity,
    );
    // What was recorded still names the first, so the job sees that this one is new.
    expect(second.copies_recorded_for).toEqual(first.copies_first_seen_at);
    expect(episodeLines(s.id)).toHaveLength(2);
    // The clock has passed the end of the operator's session.
    operator = await signIn(t, org);
  });

  it('[B26.9] starts afresh when the screen is paired again: runs, returns and all four times of copies', async () => {
    const s = await screen('Paired again');
    const runs = [randomUUID(), randomUUID()];
    await inTurn(s, runs, 12);
    await markRecorded(s.id);
    expect((await stored(s.id)).copies_recorded_for).not.toBeNull();

    const again = { id: s.id, player: await pairPlayer(t, operator, s.id) };
    await inTurn(again, [runs[0] ?? null], 1);
    expect(await stored(s.id)).toMatchObject({
      reporting_registration_id: again.player.registrationId,
      recent_runs: [runs[0]],
      run_returns: 0,
      run_returns_since: null,
      copies_first_seen_at: null,
      copies_last_seen_at: null,
      copies_recorded_for: null,
      copies_alerted_for: null,
    });
    // Copies of the new player are an episode of their own.
    await inTurn(again, runs, 12, 1);
    expect((await stored(s.id)).copies_first_seen_at).not.toBeNull();
  });

  it('[B26.9] writes no run for a registration revoked meanwhile, whether the report is accepted or ignored', async () => {
    for (const [name, seq, accepted] of [
      ['Revoked, accepted', 100, true],
      ['Revoked, ignored', 1, false],
    ] as const) {
      const s = await screen(name);
      const runs = [randomUUID(), randomUUID()];
      await inTurn(s, runs, 11, 20);
      const before = await stored(s.id);
      expect(before.run_returns).toBe(9);

      // Its next report would be the tenth return. It has passed the credential's lookup.
      const held = holds.hold((text) => ROW_LOCK.test(text));
      const late = heartbeat(s.player, report(s.id, seq, runs[1] ?? null));
      await held.reached;
      try {
        const revoked = await operator.fetch(`/api/displays/${s.id}/revoke-player`, {
          method: 'POST',
        });
        expect(revoked.status).toBe(200);
      } finally {
        held.release();
      }
      const answered = await late;
      expect(answered.status, name).toBe(200);
      expect(await answered.json(), name).toMatchObject({ accepted });
      expect(await stored(s.id), name).toEqual(before);
      expect(episodeLines(s.id), name).toEqual([]);
      // Nor is the tenth return logged: it was not stored.
      expect(returnsLogged(s), name).toHaveLength(9);
    }
  });

  it('loses no return when two reports arrive at once', async () => {
    const s = await screen('At once');
    const runs = [randomUUID(), randomUUID()];
    await inTurn(s, runs, 2);
    const held = holds.hold((text) => WRITE.test(text));
    const first = heartbeat(s.player, report(s.id, 3, runs[0] ?? null));
    const pid = await held.reached;
    const second = heartbeat(s.player, report(s.id, 4, runs[1] ?? null));
    try {
      await waitForLockWaiters(
        reading(),
        pid,
        1,
        'the second report never waited for the first one’s row lock',
      );
    } finally {
      held.release();
    }
    expect((await first).status).toBe(200);
    expect((await second).status).toBe(200);
    const row = await stored(s.id);
    expect(row.run_returns).toBe(2);
    expect(row.recent_runs).toEqual([runs[1], runs[0]]);
  });

  it('leaves the runs alone when it refuses the report', async () => {
    const s = await screen('Refused');
    const other = await screen('Another screen');
    const runs = [randomUUID(), randomUUID()];
    await inTurn(s, runs, 3);
    const before = await stored(s.id);
    const run = runs[1] ?? null;
    const refused = (fields: Record<string, unknown>, code: Parameters<typeof expectError>[1]) =>
      heartbeat(s.player, report(s.id, 50, run, fields)).then((r) => expectError(r, code));

    await refused({ run: undefined }, 'validation_failed');
    await refused({ run: null }, 'validation_failed');
    await refused({ run: 'not-a-run' }, 'validation_failed');
    await refused({ emergency: undefined }, 'validation_failed');
    await refused({ schemaVersion: 2 }, 'validation_failed');
    await refused({ schemaVersion: 5 }, 'validation_failed');
    await refused({ displayId: other.id }, 'forbidden');
    // A publication this screen never had, in the form of a stored one's id.
    await refused(
      { activePublicationId: randomUUID(), activeItemIndex: 0, playerState: 'playing' },
      'conflict',
    );
    expect(await stored(s.id)).toEqual(before);
  });

  it('counts the run of a report that names a holding id', async () => {
    const s = await screen('Holding');
    const runs = [randomUUID(), randomUUID()];
    const holding = {
      downloadedPublicationId: '9c1f0b7e-52d4-8a36-b0c8-6e7f1a2b3c4d',
      activePublicationId: '9c1f0b7e-52d4-8a36-b0c8-6e7f1a2b3c4d',
      activeItemIndex: 0,
      playerState: 'playing',
    };
    for (let i = 0; i < 12; i += 1) {
      await beat(s.player, report(s.id, i + 1, runs[i % 2] ?? null, holding));
    }
    expect((await stored(s.id)).copies_first_seen_at).not.toBeNull();
  });

  it('answers version 3 as version 2, versions 1 and 2 as before, and never says that copies are seen', async () => {
    const s = await screen('Answers');
    const keys = async (body: string) => Object.keys(await beat(s.player, body)).sort();
    const v1 = [
      'accepted',
      'desiredPublicationId',
      'ignoredReason',
      'nextHeartbeatInMs',
      'serverTime',
    ];
    const v2 = ['accepted', 'desiredPublicationId', 'emergency', ...v1.slice(2)];
    const runs = [randomUUID(), randomUUID()];
    expect(await keys(report(s.id, 1, runs[0] ?? null))).toEqual(v2);
    expect(await keys(report(s.id, 2, null, { schemaVersion: 2, emergency: null }))).toEqual(v2);
    expect(await keys(report(s.id, 3, null))).toEqual(v1);
    await inTurn(s, runs, 14, 3);
    expect((await stored(s.id)).copies_first_seen_at).not.toBeNull();
    const seen = await beat(s.player, report(s.id, 18, runs[0] ?? null));
    expect(HeartbeatResponseV2Schema.parse(seen)).toEqual({ ...seen, emergency: null });
    expect(HeartbeatResponseV1Schema.parse(await beat(s.player, report(s.id, 19, null)))).toEqual(
      expect.objectContaining({ accepted: true }),
    );
  });

  it.each([
    { version: 3, fields: {}, reply: HeartbeatResponseV2Schema },
    { version: 4, fields: { schemaVersion: 4, sound: 'muted' }, reply: HeartbeatResponseV4Schema },
  ])(
    'gives a version $version player its emergency message and keeps its acknowledgement',
    async ({ version, fields, reply }) => {
      const s = await screen(`Emergency ${String(version)}`);
      let id = '';
      await asMigratorIn(org.orgId, async (migrator) => {
        const sent = await migrator.query<{ id: string }>(
          `INSERT INTO emergency_message
           (org_id, severity, heading, body, scope, created_by, expires_at, idempotency_key)
         VALUES ($1, 'warning', 'Leave the building', '', 'screens', $2,
                 now() + interval '1 hour', $3) RETURNING id`,
          [org.orgId, org.membershipId, `copies-${randomUUID()}`],
        );
        id = sent.rows[0]?.id ?? '';
        await migrator.query(
          'INSERT INTO emergency_target (emergency_id, display_id, org_id) VALUES ($1, $2, $3)',
          [id, s.id, org.orgId],
        );
      });
      const run = randomUUID();
      const told = reply.parse(await beat(s.player, report(s.id, 1, run, fields)));
      expect(told.emergency?.id).toBe(id);
      // The same for a report ignored as stale; in version 1 it is answered without the field.
      expect(reply.parse(await beat(s.player, report(s.id, 1, run, fields)))).toMatchObject({
        accepted: false,
        emergency: { id },
      });
      expect(
        HeartbeatResponseV1Schema.parse(await beat(s.player, report(s.id, 1, null))).accepted,
      ).toBe(false);
      await beat(s.player, report(s.id, 2, run, { ...fields, emergency: { id } }));
      const { rows } = await withOrg(reading(), org.orgId, (tx) =>
        tx.query(
          `SELECT reported_emergency_id, reported_schema_version FROM display_delivery
         WHERE display_id = $1`,
          [s.id],
        ),
      );
      expect(rows).toEqual([{ reported_emergency_id: id, reported_schema_version: version }]);
    },
  );
});
