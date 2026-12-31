/**
 * A map's history (CMS-155 step 5.3; docs/wayfinding-plan.md section 14.41): publishing an
 * earlier version again (`again`), through every check of a first publish, and who published each
 * version last. The first publish is in wayfinding.integration.test.ts.
 */
import { wayfindingConfirms } from '../../../tests/support/wayfinding-confirms.ts';
import { randomUUID } from 'node:crypto';
import {
  WayfindingLinkDtoSchema,
  WayfindingMapDtoSchema,
  WayfindingVersionListResponseSchema,
  type WayfindingVersionDto,
} from '@tinnox/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WAYFINDING_OFF_MESSAGE } from '../src/wayfinding-switch.ts';
import {
  addMember,
  asMigratorIn,
  auditEvents,
  createOrg,
  createWayfindingMap,
  expectError,
  importWayfindingVersion,
  signIn,
  startTestApp,
  switchWayfinding,
  wayfindingTestMap,
  type AuditEntry,
  type Operator,
  type TestApp,
  type TestOrg,
} from './support.ts';

const CONFIRMED = 'public_and_safe_1';
const SEEN = '2026-12-23T00:00:00.000Z';

let t: TestApp;
let org: TestOrg;
let owner: Operator;
let admin: Operator;
let editor: Operator;
let viewer: Operator;
let otherOwner: Operator;

beforeAll(async () => {
  t = await startTestApp({});
  org = await createOrg('Map history');
  await switchWayfinding(org, true);
  owner = await signIn(t, org);
  admin = await signIn(t, await addMember(org, 'admin'));
  editor = await signIn(t, await addMember(org, 'editor'));
  viewer = await signIn(t, await addMember(org, 'viewer'));
  const other = await createOrg('Map history, another organisation');
  await switchWayfinding(other, true);
  otherOwner = await signIn(t, other);
});
afterAll(async () => {
  await t.close();
});

const mapPath = (id: string): string => `/api/wayfinding/maps/${id}`;

const publish = (
  operator: Operator,
  mapId: string,
  versionId: string,
  replacesVersionId: string | null,
  /** When the member saw the version published last; left out for a first publish. */
  seen?: string,
): Promise<Response> =>
  operator.fetch(`${mapPath(mapId)}/publish`, {
    method: 'POST',
    json: {
      versionId,
      replacesVersionId,
      confirmation: CONFIRMED,
      ...(seen === undefined ? {} : { again: { publishedAt: seen } }),
      ...(seen === undefined && replacesVersionId === null
        ? { confirms: wayfindingConfirms(wayfindingTestMap()) }
        : {}),
    },
  });

const withdraw = (operator: Operator, mapId: string, versionId: string): Promise<Response> =>
  operator.fetch(`${mapPath(mapId)}/withdraw`, { method: 'POST', json: { versionId } });

async function versionsOf(
  mapId: string,
  reader = viewer,
): Promise<Map<string, WayfindingVersionDto>> {
  const answer = await reader.fetch(`${mapPath(mapId)}/versions`);
  const { items } = WayfindingVersionListResponseSchema.parse(await answer.json());
  return new Map(items.map((item) => [item.id, item]));
}

async function publishedOf(mapId: string, reader = viewer): Promise<string | null> {
  const answer = await reader.fetch(mapPath(mapId));
  return WayfindingMapDtoSchema.parse(await answer.json()).publishedVersionId;
}

/** When the page says a version was published last: what a publish again carries. */
async function seenAt(mapId: string, versionId: string): Promise<string> {
  const at = (await versionsOf(mapId)).get(versionId)?.publishedAt;
  if (at === null || at === undefined) throw new Error('the version was never published');
  return at;
}

/** Publishes an earlier version again as a page loaded just now would. */
const again = async (
  operator: Operator,
  mapId: string,
  versionId: string,
  replacesVersionId: string | null,
): Promise<Response> =>
  publish(operator, mapId, versionId, replacesVersionId, await seenAt(mapId, versionId));

/**
 * Sends two requests that meet at the map's lock, the first ahead of the second: the map's row is
 * held until both wait for it, so each has read what it reads before. Their two statuses.
 */
async function queued(
  mapId: string,
  first: () => Promise<Response>,
  second: () => Promise<Response>,
): Promise<number[]> {
  const sent: Promise<Response>[] = [];
  await asMigratorIn(org.orgId, async (client) => {
    await client.query('SELECT id FROM wayfinding_map WHERE id = $1 FOR UPDATE', [mapId]);
    for (const send of [first, second]) {
      sent.push(send());
      await expect
        .poll(
          async () => {
            // A transaction keeps its first view of the other sessions until it is cleared.
            await client.query('SELECT pg_stat_clear_snapshot()');
            const { rows } = await client.query<{ waiting: number }>(
              `SELECT count(DISTINCT l.pid)::int AS waiting
               FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
               WHERE NOT l.granted AND a.datname = current_database()`,
            );
            return rows[0]?.waiting;
          },
          { timeout: 10_000 },
        )
        .toBe(sent.length);
    }
  });
  return (await Promise.all(sent)).map((answer) => answer.status);
}

/** The publish rows of a map, newest first. */
const publishRows = async (mapId: string, reader = owner): Promise<AuditEntry[]> =>
  (await auditEvents(reader, '&category=wayfinding')).filter(
    (event) => event.action === 'wayfinding.publish' && event.objectId === mapId,
  );

/** A map whose first version was published by the owner and replaced by the second. */
async function twoPublished(name: string): Promise<{ mapId: string; a: string; b: string }> {
  const mapId = await createWayfindingMap(owner, { name });
  const a = await importWayfindingVersion(owner, mapId);
  const b = await importWayfindingVersion(owner, mapId);
  expect((await publish(owner, mapId, a, null)).status).toBe(200);
  expect((await publish(owner, mapId, b, a)).status).toBe(200);
  return { mapId, a, b };
}

describe('publishing an earlier version again', () => {
  it('shows visitors the version as it was first published, with the audit row of any publish', async () => {
    const { mapId, a, b } = await twoPublished('Again');
    const before = await versionsOf(mapId);

    const answer = await again(admin, mapId, a, b);
    expect(answer.status).toBe(200);
    expect(WayfindingMapDtoSchema.parse(await answer.json()).publishedVersionId).toBe(a);

    const after = await versionsOf(mapId);
    expect(after.get(a)?.status).toBe('published');
    expect(after.get(b)?.status).toBe('earlier');
    expect(after.get(a)?.publicSha256).toBe(before.get(a)?.publicSha256);

    const [row, second] = await publishRows(mapId);
    expect(row).toMatchObject({
      objectType: 'wayfinding_map',
      result: 'success',
      detail: {
        versionId: a,
        replacedVersionId: b,
        confirmation: CONFIRMED,
        publicBytes: before.get(a)?.publicBytes,
        closuresReopened: 0,
      },
    });
    expect(Object.keys(row?.detail ?? {}).sort()).toEqual(Object.keys(second?.detail ?? {}).sort());
  });

  it('says who published each version last, and when', async () => {
    const { mapId, a, b } = await twoPublished('Published last');
    const first = await versionsOf(mapId);
    expect((await again(admin, mapId, a, b)).status).toBe(200);
    const [row] = await publishRows(mapId);
    const after = await versionsOf(mapId);
    expect(after.get(a)?.publishedBy).toBe(row?.actorId);
    expect(after.get(a)?.publishedBy).not.toBe(first.get(a)?.publishedBy);
    expect(Date.parse(after.get(a)?.publishedAt ?? '')).toBeGreaterThan(
      Date.parse(first.get(a)?.publishedAt ?? ''),
    );
    // The other version, and a refused attempt, change nothing of it.
    expect(after.get(b)?.publishedAt).toBe(first.get(b)?.publishedAt);
    await expectError(await again(owner, mapId, b, b), 'stale');
    expect((await versionsOf(mapId)).get(b)?.publishedAt).toBe(first.get(b)?.publishedAt);
  });

  it('publishes a withdrawn version again', async () => {
    const mapId = await createWayfindingMap(owner, { name: 'Withdrawn' });
    const a = await importWayfindingVersion(owner, mapId);
    expect((await publish(owner, mapId, a, null)).status).toBe(200);
    expect((await withdraw(owner, mapId, a)).status).toBe(200);
    // Not said to be a second time: a page loaded before the withdrawal never undoes it.
    await expectError(await publish(owner, mapId, a, null), 'conflict');
    expect(await publishedOf(mapId)).toBeNull();
    expect((await again(owner, mapId, a, null)).status).toBe(200);
    expect(await publishedOf(mapId)).toBe(a);
  });

  it('refuses the version published now, a stale page and an earlier version not said to be one, each with its row', async () => {
    const { mapId, a, b } = await twoPublished('Refusals');
    await expectError(await again(owner, mapId, b, b), 'conflict');
    await expectError(await again(owner, mapId, a, a), 'stale');
    await expectError(await again(owner, mapId, a, null), 'stale');
    await expectError(await publish(owner, mapId, a, b), 'conflict');
    expect((await publishRows(mapId)).slice(0, 4).map((row) => [row.result, row.detail])).toEqual([
      ['denied', { versionId: a, reason: 'already_published' }],
      ['denied', { versionId: a, reason: 'stale' }],
      ['denied', { versionId: a, reason: 'stale' }],
      ['denied', { versionId: b, reason: 'already_published' }],
    ]);
    expect(await publishedOf(mapId)).toBe(b);
  });

  it('refuses `again` for a version never published: no page can have seen it published', async () => {
    const mapId = await createWayfindingMap(owner, { name: 'First' });
    const a = await importWayfindingVersion(owner, mapId);
    await expectError(await publish(owner, mapId, a, null, SEEN), 'stale');
    expect(await publishedOf(mapId)).toBeNull();
    expect((await versionsOf(mapId)).get(a)?.publishedAt).toBeNull();
  });

  it('[B27.1] never brings back a map withdrawn after the publish the member saw, however often the request is sent', async () => {
    // A withdrawn version, published again; the answer is lost, a colleague withdraws the map
    // because it shows something private, and the same request is sent again.
    const mapId = await createWayfindingMap(owner, { name: 'Sent twice' });
    const a = await importWayfindingVersion(owner, mapId);
    expect((await publish(owner, mapId, a, null)).status).toBe(200);
    expect((await withdraw(owner, mapId, a)).status).toBe(200);
    const seen = await seenAt(mapId, a);
    expect((await publish(admin, mapId, a, null, seen)).status).toBe(200);
    expect((await withdraw(owner, mapId, a)).status).toBe(200);
    await expectError(await publish(admin, mapId, a, null, seen), 'stale');
    expect(await publishedOf(mapId)).toBeNull();
    expect((await publishRows(mapId))[0]).toMatchObject({
      result: 'denied',
      detail: { versionId: a, reason: 'stale' },
    });
    // Whoever has seen that, on a page loaded since, may still publish it.
    expect((await again(admin, mapId, a, null)).status).toBe(200);
    expect(await publishedOf(mapId)).toBe(a);
  });

  it('refuses a repeated request also when the version it replaced is published again', async () => {
    const { mapId, a, b } = await twoPublished('Back and forth');
    const seen = await seenAt(mapId, a);
    expect((await publish(admin, mapId, a, b, seen)).status).toBe(200);
    expect((await again(owner, mapId, b, a)).status).toBe(200);
    // B is published, as the first request saw it, and A is an earlier version, as it saw it.
    await expectError(await publish(admin, mapId, a, b, seen), 'stale');
    expect(await publishedOf(mapId)).toBe(b);
  });

  it('racing a withdrawal, another publish or itself, only the first to reach the map changes it', async () => {
    const { mapId, a, b } = await twoPublished('Races');
    const c = await importWayfindingVersion(owner, mapId);
    const seenA = await seenAt(mapId, a);

    // Another publish, both from a page that saw B published.
    expect(
      await queued(
        mapId,
        () => publish(owner, mapId, c, b),
        () => publish(admin, mapId, a, b, seenA),
      ),
    ).toEqual([200, 409]);
    expect(await publishedOf(mapId)).toBe(c);
    // A withdrawal that comes first is never undone, nor a publish by a late withdrawal.
    expect(
      await queued(
        mapId,
        () => withdraw(owner, mapId, c),
        () => publish(admin, mapId, a, c, seenA),
      ),
    ).toEqual([200, 409]);
    expect(await publishedOf(mapId)).toBeNull();
    // Itself: both find nothing published, as both say.
    expect(
      await queued(
        mapId,
        () => publish(admin, mapId, a, null, seenA),
        () => publish(admin, mapId, a, null, seenA),
      ),
    ).toEqual([200, 409]);
    expect(await publishedOf(mapId)).toBe(a);
    expect(
      await queued(
        mapId,
        async () => again(admin, mapId, b, a),
        () => withdraw(owner, mapId, a),
      ),
    ).toEqual([200, 409]);
    expect(await publishedOf(mapId)).toBe(b);
    // The withdrawal between two sendings of one request: the last to wait must still see it.
    const seenLater = await seenAt(mapId, a);
    expect((await publish(admin, mapId, a, b, seenLater)).status).toBe(200);
    expect(
      await queued(
        mapId,
        () => withdraw(owner, mapId, a),
        () => publish(admin, mapId, a, null, seenLater),
      ),
    ).toEqual([200, 409]);
    expect(await publishedOf(mapId)).toBeNull();
  });

  it('refuses a version that lacks the starting place of an active link, with its row', async () => {
    const mapId = await createWayfindingMap(owner, { name: 'Link start' });
    const a = await importWayfindingVersion(owner, mapId);
    const open = wayfindingTestMap();
    for (const layer of ['places', 'paths'])
      for (const feature of (open[layer] as { features: { properties: Record<string, unknown> }[] })
        .features)
        // Not free of steps: the way to the store would have to be confirmed (DEC-63).
        Object.assign(feature.properties, {
          audience: 'public',
          ...(feature.properties['ref'] === 'store-way' ? { step_free: false } : {}),
        });
    const b = await importWayfindingVersion(owner, mapId, open);
    expect((await publish(owner, mapId, a, null)).status).toBe(200);
    expect((await publish(owner, mapId, b, a)).status).toBe(200);
    const link = WayfindingLinkDtoSchema.parse(
      await (
        await owner.fetch(`${mapPath(mapId)}/links`, {
          method: 'POST',
          json: { label: 'Store door', startRef: 'store' },
        })
      ).json(),
    );
    const refused = await expectError(await again(owner, mapId, a, b), 'conflict');
    expect(refused.details).toEqual([
      {
        path: 'links',
        message: `The link ${link.id} starts at a place this version does not show.`,
      },
    ]);
    const [row] = await publishRows(mapId);
    expect(row).toMatchObject({
      result: 'denied',
      detail: { versionId: a, reason: 'link_start_hidden' },
    });
    expect(await publishedOf(mapId)).toBe(b);
  });

  it('checks the version again as today’s rules read it, and never shows a public part they would not make', async () => {
    const mapId = await createWayfindingMap(owner, { name: 'Older rules' });
    const now = await importWayfindingVersion(owner, mapId);
    expect((await publish(owner, mapId, now, null)).status).toBe(200);
    // Two versions as an older release could have published them: one whose document today's
    // checker refuses, and one whose public part still shows what today's rules leave out.
    const document = Buffer.from(JSON.stringify(wayfindingTestMap()));
    const faulty = Buffer.from('{"format":2}');
    const [refused, leaking] = [randomUUID(), randomUUID()];
    await asMigratorIn(org.orgId, async (client) => {
      for (const [id, whole] of [
        [refused, faulty],
        [leaking, document],
      ] as const) {
        await client.query(
          `INSERT INTO wayfinding_map_version
             (id, org_id, map_id, document, checker_version, warning_codes, imported_by,
              public_document, published_by, published_at, publish_confirmation)
           VALUES ($1, $2, $3, $4, 1, '{}', $5, $4, $5, now(), $6)`,
          [id, org.orgId, mapId, whole, org.membershipId, CONFIRMED],
        );
      }
    });
    const faults = await expectError(await again(owner, mapId, refused, now), 'conflict');
    expect(faults.message).toMatch(/no longer passes the map checker/);
    const changed = await expectError(await again(owner, mapId, leaking, now), 'conflict');
    expect(changed.message).toBe(
      'The rules for what visitors may see have changed since this version was published. Download it, import it again and publish the new version.',
    );
    expect(JSON.stringify(changed)).not.toContain('Store');
    expect((await publishRows(mapId)).slice(0, 2).map((row) => row.detail)).toEqual([
      { versionId: leaking, reason: 'check_failed' },
      { versionId: refused, reason: 'check_failed' },
    ]);
    expect(await publishedOf(mapId)).toBe(now);
  });

  it('is an Admin’s or Owner’s act, and answers another organisation’s version as one never issued', async () => {
    const { mapId, a, b } = await twoPublished('Who may');
    for (const operator of [editor, viewer])
      await expectError(await again(operator, mapId, a, b), 'forbidden');
    const theirMap = await createWayfindingMap(otherOwner, { name: 'Theirs' });
    const theirs = await importWayfindingVersion(otherOwner, theirMap);
    expect((await publish(otherOwner, theirMap, theirs, null)).status).toBe(200);
    expect((await withdraw(otherOwner, theirMap, theirs)).status).toBe(200);
    const rows = (await publishRows(mapId)).length;
    const [real, never] = [
      await expectError(await publish(owner, mapId, theirs, b, SEEN), 'not_found'),
      await expectError(await publish(owner, mapId, randomUUID(), b, SEEN), 'not_found'),
    ];
    expect(real.message).toBe(never.message);
    await expectError(await publish(owner, theirMap, theirs, null, SEEN), 'not_found');
    expect((await publishRows(mapId)).length).toBe(rows);
    expect(await publishedOf(mapId)).toBe(b);
  });

  it('is refused while the organisation is read-only, with its row', async () => {
    const other = await createOrg('Wayfinding history, read-only');
    const theirs = await signIn(t, other);
    await switchWayfinding(other, true);
    const mapId = await createWayfindingMap(theirs, { name: 'Read-only' });
    const a = await importWayfindingVersion(theirs, mapId);
    expect((await publish(theirs, mapId, a, null)).status).toBe(200);
    expect((await withdraw(theirs, mapId, a)).status).toBe(200);
    const seen = (await versionsOf(mapId, theirs)).get(a)?.publishedAt ?? '';
    // Arranging only: the licence as staff's tool leaves it when it has ended.
    await asMigratorIn(other.orgId, (client) =>
      client.query(
        "UPDATE licence_grant SET ends_at = now() - interval '1 hour' WHERE org_id = $1",
        [other.orgId],
      ),
    );
    await expectError(await publish(theirs, mapId, a, null, seen), 'licence_required');
    expect(await publishedOf(mapId, theirs)).toBeNull();
    expect((await publishRows(mapId, theirs))[0]).toMatchObject({
      result: 'denied',
      detail: { versionId: a, reason: 'licence_required' },
    });
  });

  it('is refused while wayfinding is switched off, with its row', async () => {
    const { mapId, a, b } = await twoPublished('Switched off');
    await switchWayfinding(org, false);
    try {
      const refused = await expectError(await again(owner, mapId, a, b), 'conflict');
      expect(refused.message).toBe(WAYFINDING_OFF_MESSAGE);
    } finally {
      await switchWayfinding(org, true);
    }
    expect((await publishRows(mapId))[0]?.detail).toEqual({ versionId: a, reason: 'switched_off' });
  });
});
