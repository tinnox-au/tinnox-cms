/**
 * A map's history (CMS-155 step 5.3; docs/wayfinding-plan.md section 14.41): publishing an
 * earlier version again (`again`), through every check of a first publish, and who published each
 * version last. The first publish is in wayfinding.integration.test.ts.
 */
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
  again?: true,
): Promise<Response> =>
  operator.fetch(`${mapPath(mapId)}/publish`, {
    method: 'POST',
    json: {
      versionId,
      replacesVersionId,
      confirmation: CONFIRMED,
      ...(again === undefined ? {} : { again }),
    },
  });

const withdraw = (operator: Operator, mapId: string, versionId: string): Promise<Response> =>
  operator.fetch(`${mapPath(mapId)}/withdraw`, { method: 'POST', json: { versionId } });

async function versionsOf(mapId: string): Promise<Map<string, WayfindingVersionDto>> {
  const answer = await viewer.fetch(`${mapPath(mapId)}/versions`);
  const { items } = WayfindingVersionListResponseSchema.parse(await answer.json());
  return new Map(items.map((item) => [item.id, item]));
}

async function publishedOf(mapId: string): Promise<string | null> {
  const answer = await viewer.fetch(mapPath(mapId));
  return WayfindingMapDtoSchema.parse(await answer.json()).publishedVersionId;
}

/** The publish rows of a map, newest first. */
const publishRows = async (mapId: string): Promise<AuditEntry[]> =>
  (await auditEvents(owner, '&category=wayfinding')).filter(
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

    const answer = await publish(admin, mapId, a, b, true);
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
      },
    });
    expect(Object.keys(row?.detail ?? {}).sort()).toEqual(Object.keys(second?.detail ?? {}).sort());
  });

  it('says who published each version last, and when', async () => {
    const { mapId, a, b } = await twoPublished('Published last');
    const first = await versionsOf(mapId);
    expect((await publish(admin, mapId, a, b, true)).status).toBe(200);
    const [row] = await publishRows(mapId);
    const after = await versionsOf(mapId);
    expect(after.get(a)?.publishedBy).toBe(row?.actorId);
    expect(after.get(a)?.publishedBy).not.toBe(first.get(a)?.publishedBy);
    expect(Date.parse(after.get(a)?.publishedAt ?? '')).toBeGreaterThan(
      Date.parse(first.get(a)?.publishedAt ?? ''),
    );
    // The other version, and a refused attempt, change nothing of it.
    expect(after.get(b)?.publishedAt).toBe(first.get(b)?.publishedAt);
    await expectError(await publish(owner, mapId, b, b, true), 'stale');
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
    expect((await publish(owner, mapId, a, null, true)).status).toBe(200);
    expect(await publishedOf(mapId)).toBe(a);
  });

  it('refuses the version published now, a stale page and an earlier version not said to be one, each with its row', async () => {
    const { mapId, a, b } = await twoPublished('Refusals');
    await expectError(await publish(owner, mapId, b, b, true), 'conflict');
    await expectError(await publish(owner, mapId, a, a, true), 'stale');
    await expectError(await publish(owner, mapId, a, null, true), 'stale');
    await expectError(await publish(owner, mapId, a, b), 'conflict');
    expect((await publishRows(mapId)).slice(0, 4).map((row) => [row.result, row.detail])).toEqual([
      ['denied', { versionId: a, reason: 'already_published' }],
      ['denied', { versionId: a, reason: 'stale' }],
      ['denied', { versionId: a, reason: 'stale' }],
      ['denied', { versionId: b, reason: 'already_published' }],
    ]);
    expect(await publishedOf(mapId)).toBe(b);
  });

  it('takes `again` for a version never published as a first publish', async () => {
    const mapId = await createWayfindingMap(owner, { name: 'First' });
    const a = await importWayfindingVersion(owner, mapId);
    expect((await publish(owner, mapId, a, null, true)).status).toBe(200);
    expect((await versionsOf(mapId)).get(a)?.publicSha256).not.toBeNull();
  });

  it('refuses a version that lacks the starting place of an active link, with its row', async () => {
    const mapId = await createWayfindingMap(owner, { name: 'Link start' });
    const a = await importWayfindingVersion(owner, mapId);
    const open = wayfindingTestMap();
    for (const layer of ['places', 'paths'])
      for (const feature of (open[layer] as { features: { properties: Record<string, unknown> }[] })
        .features)
        feature.properties['audience'] = 'public';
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
    const refused = await expectError(await publish(owner, mapId, a, b, true), 'conflict');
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
    const faults = await expectError(await publish(owner, mapId, refused, now, true), 'conflict');
    expect(faults.message).toMatch(/no longer passes the map checker/);
    const changed = await expectError(await publish(owner, mapId, leaking, now, true), 'conflict');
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
      await expectError(await publish(operator, mapId, a, b, true), 'forbidden');
    const theirMap = await createWayfindingMap(otherOwner, { name: 'Theirs' });
    const theirs = await importWayfindingVersion(otherOwner, theirMap);
    expect((await publish(otherOwner, theirMap, theirs, null)).status).toBe(200);
    expect((await withdraw(otherOwner, theirMap, theirs)).status).toBe(200);
    const rows = (await publishRows(mapId)).length;
    const [real, never] = [
      await expectError(await publish(owner, mapId, theirs, b, true), 'not_found'),
      await expectError(await publish(owner, mapId, randomUUID(), b, true), 'not_found'),
    ];
    expect(real.message).toBe(never.message);
    await expectError(await publish(owner, theirMap, theirs, null, true), 'not_found');
    expect((await publishRows(mapId)).length).toBe(rows);
    expect(await publishedOf(mapId)).toBe(b);
  });

  it('is refused while wayfinding is switched off, with its row', async () => {
    const { mapId, a, b } = await twoPublished('Switched off');
    await switchWayfinding(org, false);
    try {
      const refused = await expectError(await publish(owner, mapId, a, b, true), 'conflict');
      expect(refused.message).toBe(WAYFINDING_OFF_MESSAGE);
    } finally {
      await switchWayfinding(org, true);
    }
    expect((await publishRows(mapId))[0]?.detail).toEqual({ versionId: a, reason: 'switched_off' });
  });
});
