/**
 * Heartbeat version 4, the sound of a screen (CMS-242; docs/sound-on-screens-design.md sections 2
 * and 3): the setting in the reply, also for a report ignored as stale, "muted" for a report whose
 * registration has ended, the player's word in the screen's status, and that a player of an older
 * version gets the answer it always got.
 */
import { randomUUID } from 'node:crypto';
import {
  DeliveryStatusViewSchema,
  HeartbeatResponseV4Schema,
  type DisplaySound,
  type HeartbeatResponseV4,
  type ReportedSound,
} from '@tinnox/contracts';
import { waitForLockWaiters, withOrg } from '@tinnox/db/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  asMigratorIn,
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
const ROW_LOCK = /FROM display_delivery\s+WHERE display_id = \$1[^;]*FOR UPDATE/;
/** The heartbeat's write of a whole report, under the row lock. */
const WRITE = /^UPDATE display_delivery\s+SET reporting_registration_id/;
/** What a credential known to be revoked is told. */
const SILENT: DisplaySound = { muted: true, volume: 0 };

interface Screen {
  readonly id: string;
  readonly player: PairedPlayer;
}

describe('the sound of a screen in heartbeat version 4', () => {
  const holds = statementHolds();
  let t: TestApp;
  let org: TestOrg;
  let operator: Operator;

  beforeAll(async () => {
    t = await startTestApp({}, 1000, { wrapPool: (pool) => holds.wrapPool(pool) });
    org = await createOrg('Heartbeat sound');
    operator = await signIn(t, org);
  });
  afterEach(() => {
    holds.disarmAll();
  });
  afterAll(async () => {
    await t.close();
  });

  const RUN = randomUUID();
  /** A report in version 4; `fields` win, and one that is undefined is left out. */
  const report = (displayId: string, seq: number, fields: Record<string, unknown> = {}): string =>
    JSON.stringify({
      schemaVersion: 4,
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
      emergency: null,
      run: RUN,
      sound: 'muted',
      ...fields,
    });
  /** The fields that make `report` one of an older version. */
  const AS_VERSION = {
    1: { schemaVersion: 1, emergency: undefined, run: undefined, sound: undefined },
    2: { schemaVersion: 2, run: undefined, sound: undefined },
    3: { schemaVersion: 3, sound: undefined },
  } as const;
  const heartbeat = (player: PairedPlayer, body: string): Promise<Response> =>
    fetch(`${t.url}/player/heartbeat`, {
      method: 'POST',
      headers: { ...player.headers, 'content-type': 'application/json' },
      body,
    });
  async function answered(sent: Promise<Response>): Promise<HeartbeatResponseV4> {
    const response = await sent;
    const text = await response.text();
    expect(response.status, text).toBe(200);
    return HeartbeatResponseV4Schema.parse(JSON.parse(text));
  }
  const beat = (s: Screen, seq: number, fields: Record<string, unknown> = {}) =>
    answered(heartbeat(s.player, report(s.id, seq, fields)));

  async function screen(name: string, sound?: DisplaySound): Promise<Screen> {
    const { id } = await createDisplay(operator, org, name);
    if (sound !== undefined) await set(id, sound);
    return { id, player: await pairPlayer(t, operator, id) };
  }
  async function set(id: string, sound: Partial<DisplaySound>): Promise<void> {
    const response = await operator.fetch(`/api/displays/${id}/sound`, {
      method: 'PATCH',
      json: sound,
    });
    expect(response.status, await response.clone().text()).toBe(200);
  }
  /** What the screen's status says of the sound its player reports; the list says the same. */
  async function reported(id: string): Promise<ReportedSound | null> {
    const one = await operator.fetch(`/api/displays/${id}/status`);
    const { reportedSound } = DeliveryStatusViewSchema.parse(await one.json());
    const { items } = (await (await operator.fetch('/api/displays/status')).json()) as {
      items: { displayId: string; reportedSound: unknown }[];
    };
    expect(items.find((view) => view.displayId === id)?.reportedSound).toBe(reportedSound);
    return reportedSound;
  }
  /** The stored word and version, whatever the status makes of them. */
  const stored = (id: string) =>
    withOrg(t.testSql('reads the reported sound as stored'), org.orgId, async (tx) => {
      const { rows } = await tx.query<{ last_seq: string; version: number; sound: string | null }>(
        `SELECT last_seq, reported_schema_version AS version, reported_sound AS sound
         FROM display_delivery WHERE display_id = $1`,
        [id],
      );
      return rows[0];
    });

  const runs = (id: string) =>
    withOrg(t.testSql('reads the runs a screen reported'), org.orgId, async (tx) => {
      const { rows } = await tx.query<{ recent_runs: string[] | null }>(
        'SELECT recent_runs FROM display_delivery WHERE display_id = $1',
        [id],
      );
      return rows[0]?.recent_runs;
    });

  it('answers with the setting of the screen, muted at 50 for a new one, and follows each change', async () => {
    const s = await screen('Follows');
    const other = await screen('Other', { muted: false, volume: 90 });
    expect((await beat(s, 1)).sound).toEqual({ muted: true, volume: 50 });
    await set(s.id, { muted: false, volume: 70 });
    expect(await beat(s, 2)).toEqual({
      accepted: true,
      ignoredReason: null,
      desiredPublicationId: null,
      serverTime: expect.any(String) as string,
      nextHeartbeatInMs: 15_000,
      emergency: null,
      sound: { muted: false, volume: 70 },
    });
    expect((await operator.fetch(`/api/displays/${s.id}/mute`, { method: 'POST' })).status).toBe(
      200,
    );
    expect((await beat(s, 3)).sound).toEqual({ muted: true, volume: 70 });
    // One screen's mute is not another's.
    expect((await beat(other, 1)).sound).toEqual({ muted: false, volume: 90 });
  });

  it('gives a report ignored for an old sequence number the setting too, and stores only its run', async () => {
    const s = await screen('Two copies', { muted: false, volume: 60 });
    // One copy's numbers are far ahead, so every report of the other is ignored.
    await beat(s, 1000, { sound: 'on' });
    await set(s.id, { muted: true });
    const copy = randomUUID();
    const behind = await beat(s, 5, { run: copy, sound: 'blocked' });
    expect(behind).toMatchObject({
      accepted: false,
      ignoredReason: 'stale_seq',
      sound: { muted: true, volume: 60 },
    });
    expect(await stored(s.id)).toEqual({ last_seq: '1000', version: 4, sound: 'on' });
    expect(await reported(s.id)).toBe('on');
    // Both runs count, the one of the ignored report too, so copies are still noticed in version 4.
    expect(await runs(s.id)).toEqual([copy, RUN]);
  });

  it('answers "muted" to a report whose registration has ended, accepted or ignored, and stores none of it', async () => {
    for (const [name, seq, accepted] of [
      ['Ended, accepted', 100, true],
      ['Ended, ignored', 1, false],
    ] as const) {
      const s = await screen(name, { muted: false, volume: 80 });
      expect((await beat(s, 20, { sound: 'on' })).sound).toEqual({ muted: false, volume: 80 });
      const before = await stored(s.id);

      // The next report has passed the credential's lookup when the player is revoked.
      const held = holds.hold((text) => ROW_LOCK.test(text));
      const late = heartbeat(s.player, report(s.id, seq, { sound: 'blocked' }));
      await held.reached;
      try {
        const revoked = await operator.fetch(`/api/displays/${s.id}/revoke-player`, {
          method: 'POST',
        });
        expect(revoked.status).toBe(200);
      } finally {
        held.release();
      }
      expect(await answered(late), name).toMatchObject({ accepted, sound: SILENT });
      expect(await stored(s.id), name).toEqual(before);
      // The setting itself is as it was, for the next player.
      const next = { id: s.id, player: await pairPlayer(t, operator, s.id) };
      expect((await beat(next, 1)).sound, name).toEqual({ muted: false, volume: 80 });
    }
  });

  it('answers a report that waited for the row with the setting after its wait', async () => {
    const s = await screen('Waits', { muted: false, volume: 40 });
    await beat(s, 1);
    const held = holds.hold((text) => WRITE.test(text));
    const first = heartbeat(s.player, report(s.id, 2));
    const pid = await held.reached;
    const second = heartbeat(s.player, report(s.id, 3));
    try {
      await waitForLockWaiters(
        t.testSql('sees the second report wait'),
        pid,
        1,
        'the second report never waited for the first one’s row lock',
      );
      await set(s.id, { muted: true });
    } finally {
      held.release();
    }
    expect((await answered(first)).sound).toEqual({ muted: false, volume: 40 });
    expect((await answered(second)).sound).toEqual({ muted: true, volume: 40 });
  });

  it('gives versions 1, 2 and 3 exactly the answer they had, whatever the setting', async () => {
    const s = await screen('Older players', { muted: false, volume: 100 });
    /** The answer as text without its time, which is the one part that differs between two. */
    const text = async (seq: number, version: 1 | 2 | 3) => {
      const response = await heartbeat(s.player, report(s.id, seq, AS_VERSION[version]));
      expect(response.status).toBe(200);
      return (await response.text()).replace(/"serverTime":"[^"]+"/, '"serverTime":"T"');
    };
    const v1 = (accepted: string) =>
      `{${accepted},"desiredPublicationId":null,"serverTime":"T","nextHeartbeatInMs":15000`;
    const taken = v1('"accepted":true,"ignoredReason":null');
    const ignored = v1('"accepted":false,"ignoredReason":"stale_seq"');
    expect(await text(10, 1)).toBe(`${taken}}`);
    expect(await text(11, 2)).toBe(`${taken},"emergency":null}`);
    expect(await text(12, 3)).toBe(`${taken},"emergency":null}`);
    expect(await text(1, 1)).toBe(`${ignored}}`);
    expect(await text(1, 2)).toBe(`${ignored},"emergency":null}`);
    expect(await text(1, 3)).toBe(`${ignored},"emergency":null}`);
    expect(await stored(s.id)).toEqual({ last_seq: '12', version: 3, sound: null });
  });

  it('shows what the current player reports, and nothing for an older version or another player', async () => {
    const s = await screen('Reports');
    expect(await reported(s.id)).toBeNull();
    let seq = 0;
    for (const sound of ['on', 'muted', 'blocked'] as const) {
      await beat(s, ++seq, { sound });
      expect(await reported(s.id)).toBe(sound);
    }
    // The player falls back to version 3: its last word on sound is not kept.
    const older = await heartbeat(s.player, report(s.id, ++seq, AS_VERSION[3]));
    expect(older.status).toBe(200);
    expect(await stored(s.id)).toMatchObject({ version: 3, sound: null });
    expect(await reported(s.id)).toBeNull();

    // An API from before 0042 writes the version and leaves the column alone.
    await beat(s, ++seq, { sound: 'on' });
    await asMigratorIn(org.orgId, (migrator) =>
      migrator.query(
        'UPDATE display_delivery SET reported_schema_version = 3 WHERE display_id = $1',
        [s.id],
      ),
    );
    expect(await stored(s.id)).toMatchObject({ version: 3, sound: 'on' });
    expect(await reported(s.id)).toBeNull();

    await beat(s, seq + 1, { sound: 'on' });
    expect(await reported(s.id)).toBe('on');
    const next = { id: s.id, player: await pairPlayer(t, operator, s.id) };
    expect(await reported(s.id)).toBeNull();
    await beat(next, 1, { sound: 'blocked' });
    expect(await reported(s.id)).toBe('blocked');
  });

  it('refuses a version 4 report without a sound it knows, and changes nothing', async () => {
    const s = await screen('Refused');
    await beat(s, 1, { sound: 'on' });
    for (const fields of [
      { sound: undefined },
      { sound: null },
      { sound: 'off' },
      { run: undefined },
      { emergency: undefined },
      { schemaVersion: 3 },
      { schemaVersion: 5 },
    ]) {
      const refused = await heartbeat(s.player, report(s.id, 50, fields));
      await expectError(refused, 'validation_failed');
    }
    expect(await stored(s.id)).toEqual({ last_seq: '1', version: 4, sound: 'on' });
  });
});
