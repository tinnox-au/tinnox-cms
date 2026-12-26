/**
 * Parked screens, through the API (docs/licence-parked-screens-design.md; licences slice S10,
 * approved by Michael on 2026-12-18: "Approve all"). While an active organisation has more
 * screens in use than its licences give, the screens it added last, as many as it is over, are
 * parked:
 * - publish and push refuse each of them with the one issue `screen_parked`, whatever its push
 *   state, after the 404s and before the content, each with its `publication.create` failure
 *   row; nothing is published, and the screen keeps what it plays;
 * - the push plan shows a parked screen with content as `blocked` by `screen_parked` alone, so it
 *   is not pending, and the status view says `parked`;
 * - nobody chooses and nothing is stored: disconnecting a live screen unparks the next, more
 *   licences unpark them all, and a replacement player waiting to collect moves nothing;
 * - from 14 days before a licence change would park screens, the session announces the drop and
 *   the status view names the screens it will park.
 * A try-out or locked organisation is refused with licence_required as before
 * (licence-content.test.ts); the pairing claim's limit is licence-claim.test.ts.
 *
 * Organisations are put over their limit as TINNOX's staff tool would leave them, by their
 * licence rows written as the migrator.
 */
import { randomUUID } from 'node:crypto';
import type {
  DeliveryStatusListResponse,
  LicenceSummary,
  PushPlanResponse,
  PushResponse,
} from '@tinnox/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  appItem,
  asMigratorIn,
  assignPlaylist,
  auditEvents,
  createApp,
  createDisplay,
  createOrg,
  createPlaylist,
  desiredPublicationId,
  expectError,
  fixtureLicenceNumber,
  heartbeatBody,
  newPairing,
  pairPlayer,
  pollPairing,
  push,
  sendHeartbeat,
  signIn,
  startTestApp,
  versionOf,
  type Operator,
  type PairedPlayer,
  type TestApp,
  type TestOrg,
} from './support.ts';

/** What the person who pushes reads (section 3.3), written out: the API's words would test themselves. */
const parkedSays = (inUse: number, limit: number): string => {
  const licences = limit === 1 ? '1 screen licence' : `${String(limit)} screen licences`;
  const over = inUse - limit;
  const which =
    over === 1 ? 'so the one added last is parked' : `so the ${String(over)} added last are parked`;
  return `This screen is parked: ${String(inUse)} screens are connected and this organisation has ${licences}, ${which}. It shows a holding screen 30 days after we e-mail that it is parked. New content reaches it once screens are disconnected or TINNOX adds licences.`;
};
const LOCKED_SAYS =
  "This organisation's licence has ended. It is read-only. Ask TINNOX to renew it.";

let t: TestApp;

beforeAll(async () => {
  t = await startTestApp({}, 1000);
});
afterAll(async () => {
  await t.close();
});

/** Arranging only: every licence of the organisation ends an hour ago, by the database's clock. */
async function endLicences(org: TestOrg): Promise<void> {
  await asMigratorIn(org.orgId, (client) =>
    client.query("UPDATE licence_grant SET ends_at = now() - interval '1 hour' WHERE org_id = $1", [
      org.orgId,
    ]),
  );
}

/** Arranging only: one more licence of `screens`, from `from` to `to` (SQL intervals from now()). */
async function addLicence(
  org: TestOrg,
  screens: number,
  from = '-1 day',
  to = '3000 days',
): Promise<void> {
  await asMigratorIn(org.orgId, (client) =>
    client.query(
      `INSERT INTO licence_grant
         (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref,
          created_by)
       VALUES ($1, $2, 'professional', $3, now() + $4::interval, now() + $5::interval,
               'contract', $6, 'api-test')`,
      [org.orgId, fixtureLicenceNumber(), screens, from, to, `parked-${randomUUID()}`],
    ),
  );
}

interface Fleet {
  readonly org: TestOrg;
  readonly owner: Operator;
  /** In the order they were added, which is the Screens list's. */
  readonly displayIds: string[];
  readonly players: PairedPlayer[];
  readonly playlistId: string;
}

/**
 * An active organisation licensed for `screens` screens, with that many screens added one after
 * another, each with a paired player and a playlist of one clock app assigned.
 */
async function fleet(name: string, screens: number): Promise<Fleet> {
  const org = await createOrg(name, { licenceScreens: screens });
  const owner = await signIn(t, org);
  const app = await createApp(owner);
  const playlistId = await createPlaylist(owner, `${name} playlist`, [appItem(app.id)]);
  const displayIds: string[] = [];
  const players: PairedPlayer[] = [];
  for (let n = 1; n <= screens; n += 1) {
    const display = await createDisplay(owner, org, `${name} ${String(n)}`);
    displayIds.push(display.id);
    players.push(await pairPlayer(t, owner, display.id));
    await assignPlaylist(owner, display.id, playlistId);
  }
  return { org, owner, displayIds, players, playlistId };
}

/** Staff end the organisation's licences and grant one of `limit` screens (spec 9: "37 of 20"). */
async function shrinkTo(org: TestOrg, limit: number): Promise<void> {
  await endLicences(org);
  await addLicence(org, limit);
}

async function json<T>(operator: Operator, path: string): Promise<T> {
  const response = await operator.fetch(path);
  expect(response.status, path).toBe(200);
  return (await response.json()) as T;
}

const licenceOf = async (operator: Operator): Promise<LicenceSummary> =>
  (await json<{ licence: LicenceSummary }>(operator, '/api/session')).licence;

/** Each display's `parked` and `parkedFrom`, in the Screens list's order. */
async function parkedOf(
  operator: Operator,
): Promise<{ id: string; parked: boolean; parkedFrom: string | null }[]> {
  const { items } = await json<DeliveryStatusListResponse>(operator, '/api/displays/status');
  return items.map((view) => ({
    id: view.displayId,
    parked: view.parked,
    parkedFrom: view.parkedFrom,
  }));
}

/** The ids of the parked displays, in the Screens list's order. */
const parkedIds = async (operator: Operator): Promise<string[]> =>
  (await parkedOf(operator)).filter((view) => view.parked).map((view) => view.id);

async function pushed(operator: Operator, displayIds: readonly string[], key = randomUUID()) {
  const response = await push(operator, displayIds, key);
  expect(response.status).toBe(200);
  return ((await response.json()) as PushResponse).results;
}

/** The organisation's `publication.create` failure rows about `displayId`, newest first. */
async function rejections(operator: Operator, displayId: string) {
  return (await auditEvents(operator))
    .filter(
      (row) =>
        row.action === 'publication.create' &&
        row.result === 'failure' &&
        row.detail?.['displayId'] === displayId,
    )
    .map((row) => row.detail);
}

function claim(operator: Operator, displayId: string, code: string): Promise<Response> {
  return operator.fetch(`/api/displays/${displayId}/claim`, { method: 'POST', json: { code } });
}

describe('parked screens', () => {
  it('[B26.6] parks the screens added last, as many as are over: publish and push refuse each with screen_parked and an audit row, whatever its push state, and the others publish', async () => {
    const { org, owner, displayIds, players, playlistId } = await fleet('Parked: push', 4);
    const [a = '', b = '', c = '', d = ''] = displayIds;
    // Pushed while licensed for all four: every screen has a publication.
    const firstKey = randomUUID();
    const first = await pushed(owner, displayIds, firstKey);
    expect(first.map((r) => r.outcome)).toEqual([
      'published',
      'published',
      'published',
      'published',
    ]);
    const before = await Promise.all(displayIds.map((id) => desiredPublicationId(owner, id)));

    await shrinkTo(org, 2);
    expect((await licenceOf(owner)).screens).toEqual({ limit: 2, inUse: 4, drop: null });
    expect(await parkedOf(owner)).toEqual([
      { id: a, parked: false, parkedFrom: null },
      { id: b, parked: false, parkedFrom: null },
      { id: c, parked: true, parkedFrom: null },
      { id: d, parked: true, parkedFrom: null },
    ]);

    // The push plan: up to date for the live two; blocked by screen_parked alone for the parked
    // two, which are not pending.
    const issue = { path: 'playlist', code: 'screen_parked', message: parkedSays(4, 2) };
    const plan = await json<PushPlanResponse>(owner, '/api/push');
    expect(plan.items.map((row) => [row.display.id, row.state, row.issues])).toEqual([
      [a, 'up_to_date', []],
      [b, 'up_to_date', []],
      [c, 'blocked', [issue]],
      [d, 'blocked', [issue]],
    ]);
    expect(plan.pendingCount).toBe(0);

    // Up to date and parked: still refused, with a failure row each.
    const again = await pushed(owner, displayIds);
    expect(again.map((r) => [r.outcome, r.issues])).toEqual([
      ['unchanged', []],
      ['unchanged', []],
      ['rejected', [issue]],
      ['rejected', [issue]],
    ]);
    for (const id of [c, d]) {
      expect(await rejections(owner, id)).toEqual([
        { displayId: id, reasons: ['screen_parked'], via: 'push' },
      ]);
    }
    expect(await rejections(owner, a)).toEqual([]);

    // New content: the live two get it, the parked two keep what they play.
    const app = await createApp(owner, undefined, 'Second clock');
    const saved = await owner.fetch(`/api/playlists/${playlistId}`, {
      method: 'PUT',
      json: {
        name: 'Parked: push playlist',
        items: [appItem(app.id, 20)],
        expectedUpdatedAt: await versionOf(owner, `/api/playlists/${playlistId}`),
      },
    });
    expect(saved.status).toBe(200);
    const third = await pushed(owner, displayIds);
    expect(third.map((r) => r.outcome)).toEqual(['published', 'published', 'rejected', 'rejected']);
    const after = await Promise.all(displayIds.map((id) => desiredPublicationId(owner, id)));
    expect(after[0]).not.toBe(before[0]);
    expect(after[1]).not.toBe(before[1]);
    expect(after.slice(2)).toEqual(before.slice(2));

    // The parked screen's player still gets the publication it had, and still reports.
    const manifest = await fetch(`${t.url}/player/manifest`, { headers: players[2]?.headers });
    expect(manifest.status).toBe(200);
    expect(manifest.headers.get('etag')).toBe(`"${before[2] ?? ''}"`);
    const parkedPlayer = players[2];
    if (parkedPlayer === undefined) throw new Error('no player for the third screen');
    const reported = await sendHeartbeat(t, parkedPlayer, heartbeatBody(c, 1));
    expect(reported.status).toBe(200);
    const view = await json<{ lastHeartbeatAt: string | null; parked: boolean }>(
      owner,
      `/api/displays/${c}/status`,
    );
    expect(view).toMatchObject({ parked: true });
    expect(view.lastHeartbeatAt).not.toBeNull();

    // Publish (scripts and tests): 422 with the one issue, a failure row, nothing assigned.
    const published = await owner.fetch(`/api/playlists/${playlistId}/publish`, {
      method: 'POST',
      json: { displayId: c },
      headers: { 'idempotency-key': randomUUID() },
    });
    const refused = await expectError(published, 'publication_rejected');
    expect(refused).toMatchObject({ message: parkedSays(4, 2), details: [issue] });
    expect((await rejections(owner, c))[0]).toEqual({
      displayId: c,
      reasons: ['screen_parked'],
      via: 'publish',
    });
    expect(await desiredPublicationId(owner, c)).toBe(before[2]);

    // A repeat of the first push under its key answers as it did, and creates nothing.
    const replay = await pushed(owner, [c], firstKey);
    expect(replay).toEqual([
      { displayId: c, outcome: 'published', publicationId: first[2]?.publicationId, issues: [] },
    ]);
    expect(await desiredPublicationId(owner, c)).toBe(before[2]);
  });

  it('answers a repeat of a publish made before the screen was parked as before, and refuses a new one', async () => {
    const { org, owner, displayIds, playlistId } = await fleet('Parked: publish replay', 2);
    const [, b = ''] = displayIds;
    const key = randomUUID();
    const publish = (idempotencyKey: string) =>
      owner.fetch(`/api/playlists/${playlistId}/publish`, {
        method: 'POST',
        json: { displayId: b },
        headers: { 'idempotency-key': idempotencyKey },
      });
    const first = await publish(key);
    expect(first.status).toBe(201);
    const made = (await first.json()) as { publicationId: string; replayed: boolean };
    await shrinkTo(org, 1);
    expect(await parkedIds(owner)).toEqual([b]);
    const again = await publish(key);
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ publicationId: made.publicationId, replayed: true });
    await expectError(await publish(randomUUID()), 'publication_rejected');
    expect(await desiredPublicationId(owner, b)).toBe(made.publicationId);
  });

  it('[B26.6] breaks a tie on when screens were added by their id, as the Screens list does', async () => {
    const { org, owner, displayIds } = await fleet('Parked: tie', 3);
    // Arranging only: all three added at the same instant (as the migrator; tinnox_app cannot).
    await asMigratorIn(org.orgId, (client) =>
      client.query("UPDATE display SET created_at = '2026-01-01T00:00:00Z' WHERE org_id = $1", [
        org.orgId,
      ]),
    );
    await shrinkTo(org, 1);
    const byId = [...displayIds].sort();
    expect(await parkedIds(owner)).toEqual(byId.slice(1));
    const list = await json<{ items: { id: string }[] }>(owner, '/api/displays');
    expect(list.items.map((display) => display.id)).toEqual(byId);
  });

  it('[B26.6] moves no parked screen up while a live screen waits for its new player to collect (no rotation through free replacements)', async () => {
    const { org, owner, displayIds } = await fleet('Parked: rotation', 3);
    const [a = '', b = '', c = ''] = displayIds;
    await shrinkTo(org, 1);
    expect(await parkedIds(owner)).toEqual([b, c]);

    // A new player for the live screen: free over the limit (DEC-50), and its claim revokes the
    // old registration at once. The screen still uses a licence through its claim.
    const replacement = await newPairing(t);
    expect((await claim(owner, a, replacement.code)).status).toBe(200);
    expect(await parkedIds(owner)).toEqual([b, c]);
    expect((await pushed(owner, [b])).map((r) => r.outcome)).toEqual(['rejected']);

    // Collected: a live player again, and still the same screens parked.
    const collected = (await (await pollPairing(t, replacement)).json()) as { status: string };
    expect(collected.status).toBe('claimed');
    expect(await parkedIds(owner)).toEqual([b, c]);
    expect((await licenceOf(owner)).screens).toMatchObject({ limit: 1, inUse: 3 });
  });

  it('unparks the next screen when a live one is disconnected and every screen when TINNOX adds licences; nothing is written when it happens', async () => {
    const { org, owner, displayIds } = await fleet('Parked: unpark', 3);
    const [a = '', b = '', c = ''] = displayIds;
    await shrinkTo(org, 1);
    expect(await parkedIds(owner)).toEqual([b, c]);
    const rows = (await auditEvents(owner)).length;

    const revoked = await owner.fetch(`/api/displays/${a}/revoke-player`, { method: 'POST' });
    expect(revoked.status).toBe(200);
    expect(await parkedIds(owner)).toEqual([c]);
    expect((await pushed(owner, [b, c])).map((r) => r.outcome)).toEqual(['published', 'rejected']);
    // One row for the revocation, one for the publication, one for the rejection.
    expect((await auditEvents(owner)).length).toBe(rows + 3);

    // The disconnected screen uses no licence now: over the limit it cannot come back.
    const back = await newPairing(t);
    await expectError(await claim(owner, a, back.code), 'licence_limit_reached');

    await addLicence(org, 5);
    expect(await parkedIds(owner)).toEqual([]);
    const plan = await json<PushPlanResponse>(owner, '/api/push');
    expect(plan.items.find((row) => row.display.id === c)?.state).toBe('never_pushed');
    expect((await pushed(owner, [c])).map((r) => r.outcome)).toEqual(['published']);
  });

  it('parks nothing in a locked organisation: every screen is refused with licence_required instead', async () => {
    const { org, owner, displayIds } = await fleet('Parked: locked', 2);
    await endLicences(org);
    expect(await parkedIds(owner)).toEqual([]);
    const results = await pushed(owner, displayIds);
    expect(results.map((r) => r.issues)).toEqual([
      [{ path: 'playlist', code: 'licence_required', message: LOCKED_SAYS }],
      [{ path: 'playlist', code: 'licence_required', message: LOCKED_SAYS }],
    ]);
  });

  describe("the licence's limits on an emergency message (shared decision 5, section 3.12)", () => {
    const PARKED_SHAPE =
      'This message reaches a parked screen, and a parked screen shows only Emergency messages of up to 60 minutes, at most 3 in 24 hours. Choose Emergency and 60 minutes or less, or send it only to screens that are not parked.';
    const PARKED_COUNT =
      'In the last 24 hours, 3 Emergency messages were sent to every screen or to screens that are parked now, the most a parked screen may show. Send this one only to screens that are not parked, or try again in about 24 hours.';
    const READ_ONLY_SHAPE =
      'This organisation is read-only, so only an Emergency message of up to 60 minutes may be sent, at most 3 in 24 hours.';
    const READ_ONLY_COUNT =
      'This organisation is read-only, and 3 Emergency messages were sent in the last 24 hours, the most it may send. Please try again in about 24 hours.';

    type Target = { scope: 'all' } | { scope: 'screens'; displayIds: string[] };
    const send = (
      operator: Operator,
      target: Target,
      severity: 'emergency' | 'warning' | 'notice' = 'emergency',
      durationMinutes = 60,
      key: string = randomUUID(),
    ) =>
      operator.fetch('/api/emergency-messages', {
        method: 'POST',
        json: {
          severity,
          content: { type: 'text', heading: 'Licence limits', body: '' },
          durationMinutes,
          target,
        },
        headers: { 'idempotency-key': key },
      });
    const sent = async (response: Response): Promise<string> => {
      expect(response.status, await response.clone().text()).toBe(201);
      return ((await response.json()) as { message: { id: string } }).message.id;
    };
    const screens = (...displayIds: string[]): Target => ({ scope: 'screens', displayIds });

    /** The organisation's refusals of a message by the licence's limits, newest first. */
    const restrictedRows = async (operator: Operator) =>
      (await auditEvents(operator)).filter(
        (row) =>
          row.action === 'emergency.trigger' &&
          row.result === 'denied' &&
          row.detail?.['reason'] === 'licence_restricted',
      );

    /** Arranging only: a message started `interval` earlier (its expiry moves with it). */
    const age = (org: TestOrg, id: string, interval: string) =>
      asMigratorIn(org.orgId, (client) =>
        client.query(
          `UPDATE emergency_message
           SET created_at = created_at - $2::interval, expires_at = expires_at - $2::interval
           WHERE id = $1`,
          [id, interval],
        ),
      );

    it('[B26.6] limits a message that reaches a parked screen, and leaves one to live screens alone', async () => {
      const { org, owner, displayIds, players } = await fleet('Parked: emergency', 3);
      const [a = '', b = '', c = ''] = displayIds;
      await shrinkTo(org, 1);
      expect(await parkedIds(owner)).toEqual([b, c]);

      // Not the highest severity, or too long: refused, with a denied row and no object. The id
      // is matched in any letter case.
      for (const [target, severity, minutes] of [
        [{ scope: 'all' }, 'warning', 60],
        [screens(a, c), 'notice', 15],
        [screens(c), 'emergency', 240],
        [screens(c.toUpperCase()), 'warning', 15],
      ] as const) {
        const refused = await expectError(
          await send(owner, target, severity, minutes),
          'licence_restricted',
        );
        expect(refused.message).toBe(PARKED_SHAPE);
      }
      const rows = await restrictedRows(owner);
      expect(rows).toHaveLength(4);
      expect(rows[0]).toMatchObject({ objectType: 'emergency_message', objectId: null });

      // To live screens only: any severity and length, and it does not count.
      await sent(await send(owner, screens(a), 'notice', 1440));

      // Three within the limits reach parked screens; the fourth is refused for the count, with
      // how long until the oldest leaves the 24 hours.
      const first = await sent(await send(owner, screens(c), 'emergency', 60));
      await sent(await send(owner, { scope: 'all' }, 'emergency', 15));
      await sent(await send(owner, screens(a, b), 'emergency', 60));
      const fourth = await send(owner, screens(c), 'emergency', 15);
      const retryAfter = Number(fourth.headers.get('retry-after'));
      expect(retryAfter).toBeGreaterThan(86_000);
      expect(retryAfter).toBeLessThanOrEqual(86_400);
      expect((await expectError(fourth, 'licence_restricted')).message).toBe(PARKED_COUNT);
      expect(await restrictedRows(owner)).toHaveLength(5);
      // Live screens still get any message.
      await sent(await send(owner, screens(a), 'warning', 60));

      // A message that was sent reaches the parked screen through its heartbeat, as before, and
      // clearing it works.
      const parkedPlayer = players[2];
      if (parkedPlayer === undefined) throw new Error('no player for the third screen');
      const beat = await sendHeartbeat(
        t,
        parkedPlayer,
        heartbeatBody(c, 1, { schemaVersion: 2, emergency: null }),
      );
      expect(beat.status).toBe(200);
      const reply = (await beat.json()) as { emergency: { id: string } | null };
      expect(reply.emergency).not.toBeNull();
      const cleared = await owner.fetch(`/api/emergency-messages/${first}/clear`, {
        method: 'POST',
      });
      expect(cleared.status).toBe(200);
    });

    it('[B26.6] counts only the last 24 hours, and only Emergency messages, so earlier notices use up nothing', async () => {
      const { org, owner, displayIds } = await fleet('Parked: emergency window', 2);
      const [, b = ''] = displayIds;
      // While nothing is parked: three warnings and notices to every screen, which do not count.
      for (const severity of ['warning', 'notice', 'warning'] as const) {
        await sent(await send(owner, { scope: 'all' }, severity, 15));
      }
      await shrinkTo(org, 1);
      expect(await parkedIds(owner)).toEqual([b]);
      const old = await sent(await send(owner, screens(b), 'emergency', 15));
      const recent = await sent(await send(owner, screens(b), 'emergency', 15));
      await sent(await send(owner, screens(b), 'emergency', 15));
      // The oldest moved back 23 hours: still inside the 24, so the fourth is refused.
      await age(org, old, '23 hours');
      await expectError(await send(owner, screens(b), 'emergency', 15), 'licence_restricted');
      // Moved back 25 hours: outside them, so one more may be sent, and no more.
      await age(org, old, '2 hours');
      await sent(await send(owner, screens(b), 'emergency', 15));
      await expectError(await send(owner, screens(b), 'emergency', 15), 'licence_restricted');
      expect(recent).not.toBe(old);
    });

    it('says how many were sent and waits for the right one to leave the 24 hours when more than three were sent before the restriction began', async () => {
      const { org, owner } = await fleet('Parked: emergency, sent before', 2);
      // While nothing is parked: four Emergency messages to every screen, sent 20, 10 and 5 hours
      // ago and now. They count once a screen is parked.
      const ids: string[] = [];
      for (let n = 0; n < 4; n += 1) {
        ids.push(await sent(await send(owner, { scope: 'all' }, 'emergency', 15)));
      }
      for (const [id, hours] of [
        [ids[0], 20],
        [ids[1], 10],
        [ids[2], 5],
      ] as const) {
        await age(org, id ?? '', `${String(hours)} hours`);
      }
      await shrinkTo(org, 1);
      // One more may be sent only once two of the four have left the 24 hours: the second oldest,
      // sent 10 hours ago, leaves in 14 hours (not the oldest, in 4, nor the second newest, in 19).
      const refused = await send(owner, { scope: 'all' }, 'emergency', 15);
      const retryAfter = Number(refused.headers.get('retry-after'));
      expect(retryAfter).toBeGreaterThan(14 * 3600 - 120);
      expect(retryAfter).toBeLessThanOrEqual(14 * 3600);
      expect((await expectError(refused, 'licence_restricted')).message).toBe(
        'In the last 24 hours, 4 Emergency messages were sent to every screen or to screens that are parked now, more than the 3 a parked screen may show. Send this one only to screens that are not parked, or try again in about 14 hours.',
      );
    });

    it('puts restricted messages sent at the same moment in order: one more of the three, never more', async () => {
      const { org, owner, displayIds } = await fleet('Parked: emergency race', 2);
      const [, b = ''] = displayIds;
      await shrinkTo(org, 1);
      await sent(await send(owner, screens(b), 'emergency', 15));
      await sent(await send(owner, screens(b), 'emergency', 15));
      const answers = await Promise.all(
        Array.from({ length: 8 }, () => send(owner, screens(b), 'emergency', 15)),
      );
      expect(answers.map((answer) => answer.status).sort()).toEqual([
        201, 409, 409, 409, 409, 409, 409, 409,
      ]);
    });

    it('does not count an Emergency message sent to live screens only, while a screen is parked', async () => {
      const { org, owner, displayIds } = await fleet('Parked: emergency, live only', 2);
      const [a = ''] = displayIds;
      await shrinkTo(org, 1);
      for (let n = 0; n < 3; n += 1) {
        await sent(await send(owner, screens(a), 'emergency', 15));
      }
      await sent(await send(owner, { scope: 'all' }, 'emergency', 15));
    });

    it('answers a repeat by its key as the first call was, also once the licence would refuse the message', async () => {
      const { org, owner, displayIds } = await fleet('Parked: emergency, repeat', 2);
      const [, b = ''] = displayIds;
      const key = randomUUID();
      const id = await sent(await send(owner, screens(b), 'warning', 240, key));
      await shrinkTo(org, 1);
      expect(await parkedIds(owner)).toEqual([b]);
      const repeat = await send(owner, screens(b), 'warning', 240, key);
      expect(repeat.status, await repeat.clone().text()).toBe(200);
      expect(((await repeat.json()) as { message: { id: string } }).message.id).toBe(id);
      expect(await restrictedRows(owner)).toHaveLength(0);
    });

    it('[B26.6] limits every message of a locked and of a try-out organisation, and still lets them send the highest severity and clear', async () => {
      const { org, owner, displayIds } = await fleet('Parked: emergency, locked', 2);
      const [a = ''] = displayIds;
      await endLicences(org);
      const tryOutOrg = await createOrg('Parked: emergency, try-out', { tryOut: true });
      const tryOut = await signIn(t, tryOutOrg);
      for (const operator of [owner, tryOut]) {
        const target = operator === owner ? screens(a) : ({ scope: 'all' } as const);
        const refused = await expectError(
          await send(operator, target, 'notice', 15),
          'licence_restricted',
        );
        expect(refused.message).toBe(READ_ONLY_SHAPE);
        let last = '';
        for (let n = 0; n < 3; n += 1)
          last = await sent(await send(operator, target, 'emergency', 15));
        const fourth = await expectError(
          await send(operator, { scope: 'all' }, 'emergency', 15),
          'licence_restricted',
        );
        expect(fourth.message).toBe(READ_ONLY_COUNT);
        expect(await restrictedRows(operator)).toHaveLength(2);
        const cleared = await operator.fetch(`/api/emergency-messages/${last}/clear`, {
          method: 'POST',
        });
        expect(cleared.status).toBe(200);
      }
    });
  });

  // Last in the file: it moves the API's clock, and puts it back.
  it('[B26.6] announces a top-up end that will park screens, names them, and parks exactly those when it comes', async () => {
    const org = await createOrg('Parked: notice', { licenceScreens: 2 });
    const owner = await signIn(t, org);
    // A top-up of one screen that ends in an hour, while the base licence of two carries on.
    await addLicence(org, 1, '-1 day', '1 hour');
    const displayIds: string[] = [];
    for (const n of [1, 2, 3]) {
      const display = await createDisplay(owner, org, `Notice ${String(n)}`);
      displayIds.push(display.id);
      await pairPlayer(t, owner, display.id);
    }
    const [a = '', b = '', c = ''] = displayIds;
    const { screens } = await licenceOf(owner);
    expect(screens).toMatchObject({ limit: 3, inUse: 3 });
    const at = screens.drop?.at ?? '';
    expect(screens.drop).toEqual({ at, limit: 2 });
    expect(Date.parse(at) - Date.now()).toBeGreaterThan(30 * 60 * 1000);
    expect(await parkedOf(owner)).toEqual([
      { id: a, parked: false, parkedFrom: null },
      { id: b, parked: false, parkedFrom: null },
      { id: c, parked: false, parkedFrom: at },
    ]);

    t.advanceClock(2 * 60 * 60 * 1000);
    try {
      expect((await licenceOf(owner)).screens).toEqual({ limit: 2, inUse: 3, drop: null });
      expect(await parkedOf(owner)).toEqual([
        { id: a, parked: false, parkedFrom: null },
        { id: b, parked: false, parkedFrom: null },
        { id: c, parked: true, parkedFrom: null },
      ]);
    } finally {
      t.advanceClock(-2 * 60 * 60 * 1000);
    }
  });
});
