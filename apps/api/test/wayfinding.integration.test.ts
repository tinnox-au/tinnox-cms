/**
 * Wayfinding maps, operator side (CMS-116 step 2.2; docs/wayfinding-plan.md sections 6.1, 6.2 and
 * 7.3): the twelve routes, the switch over every gated action, the import and its refusals, the
 * publish (its confirmation, the stale answer and every attempt audited), the withdrawal, links,
 * the deletion, the ceilings, and that no audit row carries a name, a token or a document. Roles
 * are in tests/integration/roles-matrix.test.ts, other organisations' ids in
 * tests/integration/cross-org.test.ts, and each audit row's transaction in
 * tests/integration/audit-failure.test.ts.
 */
import { wayfindingConfirms } from '../../../tests/support/wayfinding-confirms.ts';
import { createHash, randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import {
  WAYFINDING_LINK_TOKEN_PATTERN,
  WAYFINDING_MAPS_PER_ORG_MAX,
  WAYFINDING_PUBLISH_MAX_BODY_BYTES,
  WAYFINDING_V2_LIMITS,
  WAYFINDING_VERSIONS_PER_MAP_MAX,
  WayfindingLinkDtoSchema,
  WayfindingLinkListResponseSchema,
  WayfindingMapDtoSchema,
  WayfindingMapListResponseSchema,
  WayfindingVersionDtoSchema,
  WayfindingVersionListResponseSchema,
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
  PORTAL_ORIGIN,
  signIn,
  startTestApp,
  switchWayfinding,
  wayfindingTestMap,
  type Operator,
  type TestApp,
  type TestOrg,
} from './support.ts';

const MAP_ORIGIN = 'https://map.tinnox.example';
const CONFIRMED = 'public_and_safe_1';

let t: TestApp;
let org: TestOrg;
let other: TestOrg;
let owner: Operator;
let editor: Operator;
let viewer: Operator;
let otherOwner: Operator;

beforeAll(async () => {
  t = await startTestApp({ MAP_ORIGIN });
  org = await createOrg('Wayfinding');
  await switchWayfinding(org, true);
  owner = await signIn(t, org);
  editor = await signIn(t, await addMember(org, 'editor'));
  viewer = await signIn(t, await addMember(org, 'viewer'));
  other = await createOrg('Wayfinding, another organisation');
  await switchWayfinding(other, true);
  otherOwner = await signIn(t, other);
});
afterAll(async () => {
  await t.close();
});

const maps = '/api/wayfinding/maps';
const mapPath = (id: string): string => `${maps}/${id}`;
const versionsPath = (id: string): string => `${maps}/${id}/versions`;
const linksPath = (id: string): string => `${maps}/${id}/links`;

const publish = (
  operator: Operator,
  mapId: string,
  versionId: string,
  replacesVersionId: string | null,
): Promise<Response> =>
  operator.fetch(`${maps}/${mapId}/publish`, {
    method: 'POST',
    json: {
      versionId,
      replacesVersionId,
      confirmation: CONFIRMED,
      ...(replacesVersionId === null ? { confirms: wayfindingConfirms(wayfindingTestMap()) } : {}),
    },
  });

const importText = (operator: Operator, mapId: string, body: string, type = 'application/json') =>
  operator.fetch(versionsPath(mapId), {
    method: 'POST',
    body,
    headers: { 'content-type': type },
  });

/**
 * Sends the headers of a request that declares `bytes` of JSON, as the owner, and none of the
 * body; answers the status and error code the server gave.
 */
function declaredOnly(path: string, bytes: number): Promise<{ status: number; code: string }> {
  const url = new URL(path, t.url);
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      url,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': String(bytes),
          cookie: owner.cookie,
          origin: PORTAL_ORIGIN,
          'x-csrf-token': owner.csrfToken,
        },
      },
      (response) => {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => (text += chunk));
        response.on('end', () => {
          request.destroy();
          const body = JSON.parse(text) as { error: { code: string } };
          resolve({ status: response.statusCode ?? 0, code: body.error.code });
        });
      },
    );
    request.on('error', reject);
    request.flushHeaders();
  });
}

/** The audit rows of an action, newest first. */
async function rowsOf(action: string): Promise<Record<string, unknown>[]> {
  return (await auditEvents(owner, '&category=wayfinding')).filter(
    (event) => event.action === action,
  ) as unknown as Record<string, unknown>[];
}

/** A row of the database as the migrator reads it (under the organisation's policy). */
async function readAsMigrator<R>(text: string, values: readonly unknown[]): Promise<R[]> {
  let rows: R[] = [];
  await asMigratorIn(org.orgId, async (client) => {
    rows = (await client.query(text, [...values])).rows as R[];
  });
  return rows;
}

describe('maps', () => {
  it('creates, lists, reads, renames, retitles and sets the site of a map, each with its audit row', async () => {
    const created = await owner.fetch(maps, {
      method: 'POST',
      json: { name: '  Main campus  ', publicTitle: 'Main Campus', siteId: null },
    });
    expect(created.status).toBe(201);
    const map = WayfindingMapDtoSchema.parse(await created.json());
    expect(map).toMatchObject({
      name: 'Main campus',
      publicTitle: 'Main Campus',
      siteId: null,
      publishedVersionId: null,
      versionCount: 0,
      activeLinkCount: 0,
    });

    const list = WayfindingMapListResponseSchema.parse(await (await viewer.fetch(maps)).json());
    expect(list.items.map((item) => item.id)).toContain(map.id);
    expect(
      WayfindingMapDtoSchema.parse(await (await viewer.fetch(mapPath(map.id))).json()),
    ).toEqual(map);

    // The title visitors see is an Owner's or Admin's to change (W4).
    const patched = await owner.fetch(mapPath(map.id), {
      method: 'PATCH',
      json: { name: 'Campus', publicTitle: 'The Campus', siteId: org.siteId },
    });
    expect(patched.status).toBe(200);
    expect(WayfindingMapDtoSchema.parse(await patched.json())).toMatchObject({
      name: 'Campus',
      publicTitle: 'The Campus',
      siteId: org.siteId,
    });

    const [update] = await rowsOf('wayfinding.map_update');
    expect(update).toMatchObject({
      objectType: 'wayfinding_map',
      objectId: map.id,
      result: 'success',
      detail: { fields: ['name', 'publicTitle', 'siteId'], siteId: org.siteId },
    });
    const [create] = await rowsOf('wayfinding.map_create');
    expect(create).toMatchObject({ objectId: map.id, detail: { siteId: null } });
  });

  it('refuses another organisation’s site like an id never issued, and a title on two lines', async () => {
    const id = await createWayfindingMap(owner);
    await expectError(
      await owner.fetch(mapPath(id), { method: 'PATCH', json: { siteId: other.siteId } }),
      'not_found',
    );
    await expectError(
      await owner.fetch(maps, {
        method: 'POST',
        json: { name: 'Map', publicTitle: 'Two\nlines', siteId: null },
      }),
      'validation_failed',
    );
    await expectError(
      await owner.fetch(mapPath(id), { method: 'PATCH', json: {} }),
      'validation_failed',
    );
  });
});

describe('the public title (W4)', () => {
  it('[B16] lets an Editor rename and set the site, and only an Admin or Owner change the title visitors see', async () => {
    const mapId = await createWayfindingMap(owner, { name: 'Retitle map', publicTitle: 'Before' });
    const admin = await signIn(t, await addMember(org, 'admin'));
    expect(
      (await editor.fetch(mapPath(mapId), { method: 'PATCH', json: { name: 'Renamed' } })).status,
    ).toBe(200);
    // Decided from the body before any lookup: the same 403 for an own, an unknown and another
    // organisation's map.
    const theirs = await createWayfindingMap(otherOwner, { name: 'Their retitle map' });
    const answers: unknown[] = [];
    for (const id of [mapId, '5d2c8f1e-0000-4000-8000-000000000002', theirs]) {
      const refused = await expectError(
        await editor.fetch(mapPath(id), {
          method: 'PATCH',
          json: { name: 'Renamed again', publicTitle: 'Taken' },
        }),
        'forbidden',
      );
      const { requestId: _requestId, ...rest } = refused as typeof refused & {
        requestId?: string;
      };
      answers.push(rest);
    }
    expect(answers[1]).toEqual(answers[0]);
    expect(answers[2]).toEqual(answers[0]);
    expect(
      WayfindingMapDtoSchema.parse(await (await owner.fetch(mapPath(mapId))).json()),
    ).toMatchObject({ name: 'Renamed', publicTitle: 'Before' });
    const retitled = await admin.fetch(mapPath(mapId), {
      method: 'PATCH',
      json: { publicTitle: 'After' },
    });
    expect(retitled.status).toBe(200);
    expect(WayfindingMapDtoSchema.parse(await retitled.json()).publicTitle).toBe('After');
  });
});

describe('the import', () => {
  let mapId: string;
  beforeAll(async () => {
    mapId = await createWayfindingMap(owner, { name: 'Import map' });
  });

  it('stores the normalised document the checker passed, with the checker version and the warning codes', async () => {
    const response = await editor.fetch(versionsPath(mapId), {
      method: 'POST',
      json: wayfindingTestMap(),
    });
    expect(response.status).toBe(201);
    const version = WayfindingVersionDtoSchema.parse(await response.json());
    expect(version).toMatchObject({
      mapId,
      status: 'draft',
      checkerVersion: 1,
      warningCodes: ['profile_has_no_paths'],
      publishedAt: null,
      publicSha256: null,
    });
    const [row] = await readAsMigrator<{ document: Buffer }>(
      'SELECT document FROM wayfinding_map_version WHERE id = $1',
      [version.id],
    );
    const stored = row?.document ?? Buffer.alloc(0);
    // The bytes the database hashed are the JSON text of the checked map, hidden place included.
    expect(createHash('sha256').update(stored).digest('hex')).toBe(version.documentSha256);
    expect(stored.length).toBe(version.documentBytes);
    expect(JSON.parse(stored.toString('utf8'))).toMatchObject({ format: 2 });
    expect(stored.toString('utf8')).toContain('"store"');

    const [audit] = await rowsOf('wayfinding.version_import');
    expect(audit).toMatchObject({
      objectType: 'wayfinding_map_version',
      objectId: version.id,
      detail: { mapId, bytes: version.documentBytes, checkerVersion: 1, warningCodes: 1 },
    });
  });

  it('gives map.write the stored document as its bytes, writes no audit row, and refuses a Viewer and an unknown version', async () => {
    const created = await editor.fetch(versionsPath(mapId), {
      method: 'POST',
      json: wayfindingTestMap(),
    });
    const version = WayfindingVersionDtoSchema.parse(await created.json());
    const path = `${versionsPath(mapId)}/${version.id}/document`;
    const before = (await rowsOf('wayfinding.version_import')).length;
    const response = await editor.fetch(path);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-type')).toMatch(/^application\/json/);
    const bytes = Buffer.from(await response.arrayBuffer());
    // The bytes the database hashed, hidden place included: nothing added, nothing left out.
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(version.documentSha256);
    expect(bytes.toString('utf8')).toContain('"store"');
    expect((await rowsOf('wayfinding.version_import')).length).toBe(before);

    expect((await viewer.fetch(path)).status).toBe(403);
    expect((await editor.fetch(`${versionsPath(mapId)}/${randomUUID()}/document`)).status).toBe(
      404,
    );
  });

  it('lists versions with their columns and never a document', async () => {
    const body = (await (await viewer.fetch(versionsPath(mapId))).json()) as {
      items: Record<string, unknown>[];
    };
    WayfindingVersionListResponseSchema.parse(body);
    expect(body.items.length).toBeGreaterThan(0);
    for (const item of body.items) {
      expect(Object.keys(item).sort()).toEqual(
        Object.keys(WayfindingVersionDtoSchema.shape).sort(),
      );
    }
  });

  it('refuses what is not a checked map, writes no version, and audits each refused document but no request the framework refused (D3)', async () => {
    const before = (await rowsOf('wayfinding.version_import')).length;
    const count = async (): Promise<number> =>
      WayfindingVersionListResponseSchema.parse(
        await (await owner.fetch(versionsPath(mapId))).json(),
      ).items.length;
    const versions = await count();

    const notJson = await expectError(
      await importText(owner, mapId, '{"format": 2,'),
      'validation_failed',
    );
    expect(notJson.details).toEqual([
      {
        path: 'document',
        message: 'The file is not JSON. Export the map again from the tool that made it.',
      },
    ]);
    const deep = await expectError(
      await importText(owner, mapId, `${'['.repeat(100_000)}${']'.repeat(100_000)}`),
      'validation_failed',
    );
    expect(deep.details?.[0]?.message).toMatch(/nests deeper/);

    // A map the checker refuses: a place far from every path.
    const far = wayfindingTestMap() as unknown as {
      places: { features: { geometry: { coordinates: number[] } }[] };
    };
    const first = far.places.features[0];
    if (first === undefined) throw new Error('the test map has places');
    first.geometry.coordinates = [135.0009, -29.9997];
    const faults = await expectError(
      await owner.fetch(versionsPath(mapId), { method: 'POST', json: far }),
      'validation_failed',
    );
    expect(faults.message).toBe('The map is not valid.');
    expect(faults.details?.some((detail) => detail.path === 'places.features.0')).toBe(true);

    // One denied row for each refused document, newest first: a closed reason, the map, and for
    // the checker's refusal how many findings the answer listed. No finding, path or name.
    const refusedRows = (await rowsOf('wayfinding.version_import')).slice(
      0,
      (await rowsOf('wayfinding.version_import')).length - before,
    );
    expect(
      refusedRows.map(({ result, objectType, objectId, detail }) => ({
        result,
        objectType,
        objectId,
        detail,
      })),
    ).toEqual([
      {
        result: 'denied',
        objectType: 'wayfinding_map',
        objectId: mapId,
        detail: { mapId, reason: 'faults', faults: faults.details?.length },
      },
      {
        result: 'denied',
        objectType: 'wayfinding_map',
        objectId: mapId,
        detail: { mapId, reason: 'too_deep' },
      },
      {
        result: 'denied',
        objectType: 'wayfinding_map',
        objectId: mapId,
        detail: { mapId, reason: 'not_json' },
      },
    ]);
    const written = JSON.stringify(refusedRows);
    for (const name of ['Entry', 'Desk', 'Store', '"entry"', 'places.features', 'place_far']) {
      expect(written).not.toContain(name);
    }
    const afterDocuments = (await rowsOf('wayfinding.version_import')).length;

    await expectError(await importText(owner, mapId, '{}', 'text/plain'), 'unsupported_media_type');
    await expectError(
      await owner.fetch(versionsPath(mapId), { method: 'POST' }),
      'validation_failed',
    );
    // Over the document limit: refused from its declared length, before any of it is read. Sent
    // on a socket of its own with the body held back, so the answer is read before the server
    // closes the connection on a body it will not take.
    const tooLarge = await declaredOnly(
      versionsPath(mapId),
      WAYFINDING_V2_LIMITS.maxDocumentBytes + 1,
    );
    expect(tooLarge.status).toBe(413);
    expect(tooLarge.code).toBe('payload_too_large');

    expect(await count()).toBe(versions);
    // The content type, the missing body and the declared length are the framework's refusals,
    // before the route runs: no row.
    expect((await rowsOf('wayfinding.version_import')).length).toBe(afterDocuments);
  });

  it('answers 409 stale to an edited map when another version came since, stores nothing and audits it', async () => {
    const edited = await createWayfindingMap(owner, { name: 'Edited by two' });
    const save = (operator: Operator, seen: string): Promise<Response> =>
      operator.fetch(`${versionsPath(edited)}?versionsSeen=${seen}`, {
        method: 'POST',
        json: wayfindingTestMap(),
      });
    const count = async (): Promise<number> =>
      WayfindingVersionListResponseSchema.parse(
        await (await owner.fetch(versionsPath(edited))).json(),
      ).items.length;

    expect((await save(editor, '0')).status).toBe(201);
    // Both opened the map with one version. Whichever saves second is told, whoever it is.
    expect((await save(editor, '1')).status).toBe(201);
    const late = await expectError(await save(owner, '1'), 'stale');
    expect(late.message).toBe(
      'Another version of this map was added after you opened it. Nothing was saved.',
    );
    expect(await count()).toBe(2);
    const [row] = await rowsOf('wayfinding.version_import');
    expect(row).toMatchObject({
      result: 'denied',
      objectType: 'wayfinding_map',
      objectId: edited,
      detail: { mapId: edited, reason: 'stale' },
    });

    // A file import names no number and is taken as before; a number that is none is refused.
    await importWayfindingVersion(editor, edited);
    expect((await save(owner, '3')).status).toBe(201);
    for (const bad of ['', '-1', '04', '51', 'x']) {
      await expectError(await save(owner, bad), 'validation_failed');
    }
    expect(await count()).toBe(4);
  });

  it('answers a map that is not there with 404 before anything is checked', async () => {
    await expectError(
      await owner.fetch(versionsPath('5d2c8f1e-0000-4000-8000-000000000000'), {
        method: 'POST',
        json: wayfindingTestMap(),
      }),
      'not_found',
    );
  });
});

describe('the publish and the withdrawal', () => {
  it('[B27.1] publishes with the confirmation, derives the public document, and names the version it replaces', async () => {
    const mapId = await createWayfindingMap(owner, { name: 'Publish map' });
    const first = await importWayfindingVersion(editor, mapId);
    const second = await importWayfindingVersion(editor, mapId);

    // An Editor may import but not publish (W4).
    await expectError(await publish(editor, mapId, first, null), 'forbidden');
    // Without the confirmation, or with another sentence's code.
    await expectError(
      await owner.fetch(`${maps}/${mapId}/publish`, {
        method: 'POST',
        json: { versionId: first, replacesVersionId: null },
      }),
      'validation_failed',
    );
    await expectError(
      await owner.fetch(`${maps}/${mapId}/publish`, {
        method: 'POST',
        json: { versionId: first, replacesVersionId: null, confirmation: 'yes' },
      }),
      'validation_failed',
    );

    const done = await publish(owner, mapId, first, null);
    expect(done.status).toBe(200);
    expect(WayfindingMapDtoSchema.parse(await done.json()).publishedVersionId).toBe(first);
    const [stored] = await readAsMigrator<{
      public_document: Buffer;
      publish_confirmation: string;
      published_by: string;
      published_at: Date;
      now: Date;
    }>(
      `SELECT public_document, publish_confirmation, published_by, published_at, now() AS now
       FROM wayfinding_map_version WHERE id = $1`,
      [first],
    );
    const publicText = stored?.public_document.toString('utf8') ?? '';
    // The hidden store and its path are left out; the public places are there.
    expect(publicText).toContain('"desk"');
    expect(publicText).not.toContain('"store"');
    expect(publicText).not.toContain('"hidden"');
    expect(stored?.publish_confirmation).toBe(CONFIRMED);
    expect(stored?.published_by).toBe(org.membershipId);

    // The second publish names the first as the one it replaces.
    expect((await publish(owner, mapId, second, first)).status).toBe(200);
    const versions = WayfindingVersionListResponseSchema.parse(
      await (await owner.fetch(versionsPath(mapId))).json(),
    ).items;
    expect(Object.fromEntries(versions.map((v) => [v.id, v.status]))).toEqual({
      [first]: 'earlier',
      [second]: 'published',
    });
    const [audit] = await rowsOf('wayfinding.publish');
    expect(audit).toMatchObject({
      objectType: 'wayfinding_map',
      objectId: mapId,
      result: 'success',
      detail: { versionId: second, replacedVersionId: first, confirmation: CONFIRMED },
    });
    expect(typeof (audit?.['detail'] as { publicBytes?: unknown }).publicBytes).toBe('number');
  });

  it('takes a publish that names every feature of the largest map, and not one byte more', async () => {
    const path = `${mapPath(randomUUID())}/publish`;
    const body = JSON.stringify({
      versionId: randomUUID(),
      replacesVersionId: null,
      confirmation: CONFIRMED,
    }).padEnd(WAYFINDING_PUBLISH_MAX_BODY_BYTES);
    const answer = await owner.fetch(path, {
      method: 'POST',
      body,
      headers: { 'content-type': 'application/json' },
    });
    await expectError(answer, 'not_found');
    expect(await declaredOnly(path, WAYFINDING_PUBLISH_MAX_BODY_BYTES + 1)).toEqual({
      status: 413,
      code: 'payload_too_large',
    });
  });

  it('answers 409 stale when another publish came first, and audits every refused attempt', async () => {
    const mapId = await createWayfindingMap(owner, { name: 'Stale map' });
    const a = await importWayfindingVersion(owner, mapId);
    const b = await importWayfindingVersion(owner, mapId);
    const admin = await signIn(t, await addMember(org, 'admin'));

    // Both saw nothing published; the first wins, the second is stale.
    expect((await publish(owner, mapId, a, null)).status).toBe(200);
    const stale = await expectError(await publish(admin, mapId, b, null), 'stale');
    expect(stale.message).toMatch(/Another version was published or withdrawn/);
    const [staleRow] = await rowsOf('wayfinding.publish');
    expect(staleRow).toMatchObject({
      objectId: mapId,
      result: 'denied',
      detail: { versionId: b, reason: 'stale' },
    });

    // The version already published cannot be published again.
    await expectError(await publish(owner, mapId, a, a), 'conflict');
    const [againRow] = await rowsOf('wayfinding.publish');
    expect(againRow).toMatchObject({
      result: 'denied',
      detail: { versionId: a, reason: 'already_published' },
    });

    // A version of another map of the organisation is not this map's: 404, no row.
    const elsewhere = await createWayfindingMap(owner, { name: 'Elsewhere' });
    const before = (await rowsOf('wayfinding.publish')).length;
    await expectError(await publish(owner, elsewhere, b, null), 'not_found');
    expect((await rowsOf('wayfinding.publish')).length).toBe(before);

    // Nothing changed through the refusals.
    const map = WayfindingMapDtoSchema.parse(await (await owner.fetch(mapPath(mapId))).json());
    expect(map.publishedVersionId).toBe(a);
  });

  it('withdraws only the version named, by the database clock', async () => {
    const mapId = await createWayfindingMap(owner, { name: 'Withdraw map' });
    const v = await importWayfindingVersion(owner, mapId);
    const w = await importWayfindingVersion(owner, mapId);
    await expectError(
      await editor.fetch(`${maps}/${mapId}/withdraw`, { method: 'POST', json: { versionId: v } }),
      'stale',
    );
    expect((await publish(owner, mapId, v, null)).status).toBe(200);
    await expectError(
      await editor.fetch(`${maps}/${mapId}/withdraw`, { method: 'POST', json: { versionId: w } }),
      'stale',
    );
    const withdrawn = await editor.fetch(`${maps}/${mapId}/withdraw`, {
      method: 'POST',
      json: { versionId: v },
    });
    expect(withdrawn.status).toBe(200);
    expect(WayfindingMapDtoSchema.parse(await withdrawn.json()).publishedVersionId).toBeNull();
    const [audit] = await rowsOf('wayfinding.withdraw');
    expect(audit).toMatchObject({ objectId: mapId, detail: { versionId: v } });
    // A withdrawn version is earlier, and may be published again only as a new import.
    const statuses = WayfindingVersionListResponseSchema.parse(
      await (await owner.fetch(versionsPath(mapId))).json(),
    ).items.map((item) => [item.id, item.status]);
    expect(Object.fromEntries(statuses)).toEqual({ [v]: 'earlier', [w]: 'draft' });
  });
});

describe('links', () => {
  it('makes a link with a token of 32 random bytes and its address, lists it, and revokes it once', async () => {
    const mapId = await createWayfindingMap(owner, { name: 'Link map' });
    const made = await editor.fetch(linksPath(mapId), {
      method: 'POST',
      json: { label: 'Gate 3 screen', startRef: 'entry' },
    });
    expect(made.status).toBe(201);
    const link = WayfindingLinkDtoSchema.parse(await made.json());
    expect(link.token).toMatch(WAYFINDING_LINK_TOKEN_PATTERN);
    expect(Buffer.from(link.token, 'base64url')).toHaveLength(32);
    expect(link.address).toBe(`${MAP_ORIGIN}/#t=${link.token}`);
    expect(link).toMatchObject({ label: 'Gate 3 screen', startRef: 'entry', revokedAt: null });

    const list = WayfindingLinkListResponseSchema.parse(
      await (await viewer.fetch(linksPath(mapId))).json(),
    );
    expect(list.items).toEqual([link]);

    const revoked = await editor.fetch(`/api/wayfinding/links/${link.id}/revoke`, {
      method: 'POST',
    });
    expect(revoked.status).toBe(200);
    const after = WayfindingLinkDtoSchema.parse(await revoked.json());
    expect(after.revokedAt).not.toBeNull();
    expect(after.revokedBy).not.toBeNull();
    await expectError(
      await editor.fetch(`/api/wayfinding/links/${link.id}/revoke`, { method: 'POST' }),
      'not_found',
    );
    expect(
      WayfindingMapDtoSchema.parse(await (await owner.fetch(mapPath(mapId))).json())
        .activeLinkCount,
    ).toBe(0);

    // The audit rows name the link and its map: never the label, the starting place or the token.
    const rows = [
      ...(await rowsOf('wayfinding.link_create')),
      ...(await rowsOf('wayfinding.link_revoke')),
    ];
    expect(rows.filter((row) => row['objectId'] === link.id)).toHaveLength(2);
    const text = JSON.stringify(rows);
    expect(text).not.toContain(link.token);
    expect(text).not.toContain('Gate 3');
    expect(text).not.toContain('"entry"');
  });

  it('refuses a starting place that is not a reference, and another organisation’s link like an unknown one', async () => {
    const mapId = await createWayfindingMap(owner, { name: 'Link checks' });
    await expectError(
      await owner.fetch(linksPath(mapId), {
        method: 'POST',
        json: { label: 'x', startRef: 'no spaces' },
      }),
      'validation_failed',
    );
    const theirs = await createWayfindingMap(otherOwner, { name: 'Their map' });
    const theirLink = WayfindingLinkDtoSchema.parse(
      await (
        await otherOwner.fetch(linksPath(theirs), {
          method: 'POST',
          json: { label: 'x', startRef: null },
        })
      ).json(),
    );
    const mine = await expectError(
      await owner.fetch(`/api/wayfinding/links/${theirLink.id}/revoke`, { method: 'POST' }),
      'not_found',
    );
    expect(mine.message).toBe('The link was not found.');
    const [still] = WayfindingLinkListResponseSchema.parse(
      await (await otherOwner.fetch(linksPath(theirs))).json(),
    ).items;
    expect(still?.revokedAt).toBeNull();
  });
});

describe('a link’s starting place (the open sends it to visitors as stored)', () => {
  it('takes only a place of the published public part, compared by key', async () => {
    const mapId = await createWayfindingMap(owner, { name: 'Start map' });
    const versionId = await importWayfindingVersion(owner, mapId);
    expect((await publish(owner, mapId, versionId, null)).status).toBe(200);
    const make = (startRef: string | null): Promise<Response> =>
      editor.fetch(linksPath(mapId), { method: 'POST', json: { label: 'Gate', startRef } });
    // The hidden store, and a place the map does not have.
    for (const hidden of ['store', 'STORE', 'nowhere']) {
      const refused = await expectError(await make(hidden), 'validation_failed');
      expect(refused.details).toEqual([
        { path: 'startRef', message: 'Choose a place visitors can see on the published map.' },
      ]);
    }
    expect((await make('desk')).status).toBe(201);
    expect((await make('DESK')).status).toBe(201);
    expect((await make(null)).status).toBe(201);
  });

  it('refuses a publish whose public part lacks the starting place of an active link, with its audit row, until the link is revoked', async () => {
    const mapId = await createWayfindingMap(owner, { name: 'Stranded start' });
    // Made before anything is published, so nothing could be checked then.
    const link = WayfindingLinkDtoSchema.parse(
      await (
        await owner.fetch(linksPath(mapId), {
          method: 'POST',
          json: { label: 'Store door', startRef: 'store' },
        })
      ).json(),
    );
    const versionId = await importWayfindingVersion(owner, mapId);
    const refused = await expectError(await publish(owner, mapId, versionId, null), 'conflict');
    expect(refused.details).toEqual([
      {
        path: 'links',
        message: `The link ${link.id} starts at a place this version does not show.`,
      },
    ]);
    const [row] = await rowsOf('wayfinding.publish');
    expect(row).toMatchObject({
      objectId: mapId,
      result: 'denied',
      detail: { versionId, reason: 'link_start_hidden' },
    });
    expect(
      WayfindingMapDtoSchema.parse(await (await owner.fetch(mapPath(mapId))).json())
        .publishedVersionId,
    ).toBeNull();
    // A revoked link starts nothing: the publish then goes ahead.
    expect(
      (await owner.fetch(`/api/wayfinding/links/${link.id}/revoke`, { method: 'POST' })).status,
    ).toBe(200);
    expect((await publish(owner, mapId, versionId, null)).status).toBe(200);
  });
});

describe('a deleted map', () => {
  it('is hidden, by the database clock, and every write to it answers 404', async () => {
    const mapId = await createWayfindingMap(owner, { name: 'Deleted map' });
    const versionId = await importWayfindingVersion(owner, mapId);
    expect((await publish(owner, mapId, versionId, null)).status).toBe(200);
    const link = WayfindingLinkDtoSchema.parse(
      await (
        await owner.fetch(linksPath(mapId), {
          method: 'POST',
          json: { label: 'x', startRef: null },
        })
      ).json(),
    );
    expect((await editor.fetch(mapPath(mapId), { method: 'DELETE' })).status).toBe(204);
    const [row] = await readAsMigrator<{ stamped: boolean }>(
      "SELECT deleted_at <= now() AND deleted_at > now() - interval '1 minute' AS stamped FROM wayfinding_map WHERE id = $1",
      [mapId],
    );
    expect(row?.stamped).toBe(true);
    const [audit] = await rowsOf('wayfinding.map_delete');
    expect(audit).toMatchObject({
      objectId: mapId,
      detail: { publishedVersionId: versionId, activeLinks: 1 },
    });

    const list = WayfindingMapListResponseSchema.parse(await (await owner.fetch(maps)).json());
    expect(list.items.map((item) => item.id)).not.toContain(mapId);
    for (const [method, path, json] of [
      ['GET', mapPath(mapId), undefined],
      ['GET', versionsPath(mapId), undefined],
      ['GET', linksPath(mapId), undefined],
      ['PATCH', mapPath(mapId), { name: 'Back' }],
      ['DELETE', mapPath(mapId), undefined],
      ['POST', versionsPath(mapId), wayfindingTestMap()],
      [
        'POST',
        `${maps}/${mapId}/publish`,
        { versionId, replacesVersionId: versionId, confirmation: CONFIRMED },
      ],
      ['POST', `${maps}/${mapId}/withdraw`, { versionId }],
      ['POST', linksPath(mapId), { label: 'y', startRef: null }],
      ['POST', `/api/wayfinding/links/${link.id}/revoke`, undefined],
    ] as const) {
      const answer = await owner.fetch(path, { method, ...(json === undefined ? {} : { json }) });
      await expectError(answer, 'not_found');
    }
  });
});

describe('the switch (W16)', () => {
  it('refuses every gated write with one 409 while it is off, and still reads, deletes, withdraws and revokes', async () => {
    const off = await createOrg('Wayfinding off');
    const offOwner = await signIn(t, off);
    // Made while on, then switched off.
    await switchWayfinding(off, true);
    const mapId = await createWayfindingMap(offOwner);
    const versionId = await importWayfindingVersion(offOwner, mapId);
    expect((await publish(offOwner, mapId, versionId, null)).status).toBe(200);
    const link = WayfindingLinkDtoSchema.parse(
      await (
        await offOwner.fetch(linksPath(mapId), {
          method: 'POST',
          json: { label: 'x', startRef: null },
        })
      ).json(),
    );
    await switchWayfinding(off, false);

    const unknown = '5d2c8f1e-0000-4000-8000-000000000001';
    for (const id of [mapId, unknown]) {
      for (const [method, path, json] of [
        ['PATCH', mapPath(id), { name: 'Renamed' }],
        ['POST', versionsPath(id), wayfindingTestMap()],
        ['POST', linksPath(id), { label: 'y', startRef: null }],
      ] as const) {
        const refused = await expectError(await offOwner.fetch(path, { method, json }), 'conflict');
        expect(refused.message, `${method} ${path}`).toBe(WAYFINDING_OFF_MESSAGE);
      }
    }
    const create = await expectError(
      await offOwner.fetch(maps, {
        method: 'POST',
        json: { name: 'x', publicTitle: 'x', siteId: null },
      }),
      'conflict',
    );
    expect(create.message).toBe(WAYFINDING_OFF_MESSAGE);
    // A publish is an attempt at publishing (D3): refused with the same 409 after the map and the
    // version were found, with its denied row; an unknown map is 404, with none.
    const publishOff = await expectError(
      await publish(offOwner, mapId, versionId, versionId),
      'conflict',
    );
    expect(publishOff.message).toBe(WAYFINDING_OFF_MESSAGE);
    await expectError(await publish(offOwner, unknown, versionId, versionId), 'not_found');
    const offRows = (await auditEvents(offOwner, '&category=wayfinding')).filter(
      (event) => event.action === 'wayfinding.publish' && event.result === 'denied',
    );
    expect(offRows.map((event) => event.detail)).toEqual([{ versionId, reason: 'switched_off' }]);

    expect((await offOwner.fetch(maps)).status).toBe(200);
    expect((await offOwner.fetch(versionsPath(mapId))).status).toBe(200);
    expect((await offOwner.fetch(linksPath(mapId))).status).toBe(200);
    expect(
      (await offOwner.fetch(`/api/wayfinding/links/${link.id}/revoke`, { method: 'POST' })).status,
    ).toBe(200);
    expect(
      (await offOwner.fetch(`${maps}/${mapId}/withdraw`, { method: 'POST', json: { versionId } }))
        .status,
    ).toBe(200);
    expect((await offOwner.fetch(mapPath(mapId), { method: 'DELETE' })).status).toBe(204);
  });
});

describe('ceilings', () => {
  it(`caps an organisation at ${String(WAYFINDING_MAPS_PER_ORG_MAX)} maps, deleted ones included`, async () => {
    const capped = await createOrg('Wayfinding ceilings');
    await switchWayfinding(capped, true);
    const cappedOwner = await signIn(t, capped);
    const first = await createWayfindingMap(cappedOwner);
    expect((await cappedOwner.fetch(mapPath(first), { method: 'DELETE' })).status).toBe(204);
    for (let n = 1; n < WAYFINDING_MAPS_PER_ORG_MAX; n += 1) await createWayfindingMap(cappedOwner);
    const refused = await expectError(
      await cappedOwner.fetch(maps, {
        method: 'POST',
        json: { name: 'One more', publicTitle: 'x', siteId: null },
      }),
      'conflict',
    );
    expect(refused.message).toMatch(/deleted ones included/);
  });

  it(`caps a map at ${String(WAYFINDING_VERSIONS_PER_MAP_MAX)} versions`, async () => {
    const capped = await createOrg('Wayfinding version ceiling');
    await switchWayfinding(capped, true);
    const cappedOwner = await signIn(t, capped);
    const mapId = await createWayfindingMap(cappedOwner);
    // Written directly, as the import would: the ceiling is what is under test, not the checker.
    await asMigratorIn(capped.orgId, async (client) => {
      await client.query(
        `INSERT INTO wayfinding_map_version (org_id, map_id, document, checker_version, warning_codes, imported_by)
         SELECT $1, $2, convert_to('{}', 'UTF8'), 1, '{}', $3 FROM generate_series(1, $4)`,
        [capped.orgId, mapId, capped.membershipId, WAYFINDING_VERSIONS_PER_MAP_MAX],
      );
    });
    const refused = await expectError(
      await cappedOwner.fetch(versionsPath(mapId), { method: 'POST', json: wayfindingTestMap() }),
      'conflict',
    );
    expect(refused.message).toMatch(/This map has/);
    // An attempt at an upload (D3): its denied row says the ceiling, and no version was added.
    const [row] = (await auditEvents(cappedOwner, '&category=wayfinding')).filter(
      (event) => event.action === 'wayfinding.version_import',
    );
    expect(row).toMatchObject({
      result: 'denied',
      objectId: mapId,
      detail: { mapId, reason: 'full' },
    });
  }, 30_000);
});
