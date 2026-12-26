/**
 * Bounds of the wayfinding server that planted faults showed no test held (CMS-156;
 * docs/wayfinding-plan.md section 14.49): the two ceilings with no test, a version read through
 * another map, what a publish says of a stored version the checker refuses now, what a screen's
 * map file costs the database, and what the count of opens does when it cannot know whether its
 * write was stored.
 */
import { createHash, randomUUID } from 'node:crypto';
import {
  ROUTES,
  WAYFINDING_LINKS_PER_ORG_MAX,
  WAYFINDING_VERSIONS_PER_ORG_MAX,
} from '@tinnox/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  appItem,
  asMigratorIn,
  assignPlaylist,
  auditEvents,
  createDisplay,
  createOrg,
  createPlaylist,
  createWayfindingApp,
  createWayfindingMap,
  expectError,
  faultHarness,
  importWayfindingVersion,
  pairPlayer,
  publishedWayfindingMap,
  push,
  signedMediaUrl,
  signIn,
  startTestApp,
  switchWayfinding,
  wayfindingTestMap,
  writeMapCounts,
  type Operator,
  type TestApp,
  type TestOrg,
} from './support.ts';

const faults = faultHarness();
let t: TestApp;

beforeAll(async () => {
  t = await startTestApp({ MAP_ORIGIN: 'https://map.tinnox.example' }, 1000, {
    wrapPool: faults.wrapPool,
  });
});
afterEach(() => {
  faults.disarmAll();
});
afterAll(async () => {
  await t.close();
});

async function organisation(name: string): Promise<{ org: TestOrg; owner: Operator }> {
  const org = await createOrg(name);
  await switchWayfinding(org, true);
  return { org, owner: await signIn(t, org) };
}

describe('the ceilings', () => {
  it(`caps an organisation at ${String(WAYFINDING_LINKS_PER_ORG_MAX)} links, revoked ones included`, async () => {
    const { org, owner } = await organisation('Wayfinding link ceiling');
    const map = await publishedWayfindingMap(owner);
    expect(
      (
        await owner.fetch(`/api/wayfinding/links/${map.linkId}/revoke`, {
          method: 'POST',
          json: {},
        })
      ).status,
    ).toBe(200);
    // Written directly, as the route would: the ceiling is what is under test.
    await asMigratorIn(org.orgId, async (client) => {
      await client.query(
        `INSERT INTO wayfinding_link (org_id, map_id, label, token, created_by)
         SELECT $1, $2::uuid, 'Sign ' || n, translate(encode(sha256(($2::text || n)::bytea), 'base64'), '+/=', '-_'), $3
         FROM generate_series(1, $4::int) n`,
        [org.orgId, map.mapId, org.membershipId, WAYFINDING_LINKS_PER_ORG_MAX - 1],
      );
    });
    const refused = await expectError(
      await owner.fetch(`/api/wayfinding/maps/${map.mapId}/links`, {
        method: 'POST',
        json: { label: 'One more', startRef: null },
      }),
      'conflict',
    );
    expect(refused.message).toMatch(/revoked ones included/);
  });

  it(`caps an organisation at ${String(WAYFINDING_VERSIONS_PER_ORG_MAX)} versions across its maps, with the denied row of the attempt`, async () => {
    const { org, owner } = await organisation('Wayfinding version ceiling, all maps');
    const full = await createWayfindingMap(owner, { name: 'Holds the others' });
    const mapId = await createWayfindingMap(owner, { name: 'Has room of its own' });
    await asMigratorIn(org.orgId, async (client) => {
      // Eleven a map, so that no map is at its own ceiling.
      await client.query(
        `WITH maps AS (
           INSERT INTO wayfinding_map (org_id, name, public_title)
           SELECT $1, 'Filler ' || n, 'Campus' FROM generate_series(1, 48) n RETURNING id)
         INSERT INTO wayfinding_map_version
           (org_id, map_id, document, checker_version, warning_codes, imported_by)
         SELECT $1, m.id, convert_to('{}', 'UTF8'), 1, '{}', $2
         FROM (SELECT id FROM maps UNION ALL SELECT $3::uuid) m, generate_series(1, 11)
         LIMIT $4::int`,
        [org.orgId, org.membershipId, full, WAYFINDING_VERSIONS_PER_ORG_MAX],
      );
    });
    const refused = await expectError(
      await owner.fetch(`/api/wayfinding/maps/${mapId}/versions`, {
        method: 'POST',
        json: wayfindingTestMap(),
      }),
      'conflict',
    );
    expect(refused.message).toMatch(/maps have 500 versions/);
    const [row] = (await auditEvents(owner, '&category=wayfinding')).filter(
      (event) => event.action === 'wayfinding.version_import',
    );
    expect(row).toMatchObject({ result: 'denied', objectId: mapId, detail: { reason: 'full' } });
  });
});

describe('a stored version the checker refuses now', () => {
  it('is refused at its publish with what the checker found, and the denied row of the attempt', async () => {
    const { org, owner } = await organisation('Wayfinding, a version of older rules');
    const mapId = await createWayfindingMap(owner);
    const versionId = randomUUID();
    // As an older release could have stored it: the import would refuse it today.
    await asMigratorIn(org.orgId, (client) =>
      client.query(
        `INSERT INTO wayfinding_map_version
           (id, org_id, map_id, document, checker_version, warning_codes, imported_by)
         VALUES ($1, $2, $3, convert_to('{"format":2}', 'UTF8'), 1, '{}', $4)`,
        [versionId, org.orgId, mapId, org.membershipId],
      ),
    );
    const refused = await expectError(
      await owner.fetch(`/api/wayfinding/maps/${mapId}/publish`, {
        method: 'POST',
        json: { versionId, replacesVersionId: null, confirmation: 'public_and_safe_1' },
      }),
      'conflict',
    );
    expect(refused.message).toBe(
      'This version no longer passes the map checker. Import the map again.',
    );
    // What an import of the same document answers as details, whichever findings those are.
    const imported = await expectError(
      await owner.fetch(`/api/wayfinding/maps/${mapId}/versions`, {
        method: 'POST',
        json: { format: 2 },
      }),
      'validation_failed',
    );
    expect(refused.details?.length).toBeGreaterThan(0);
    expect(refused.details).toEqual(imported.details);
    const [row] = (await auditEvents(owner, '&category=wayfinding')).filter(
      (event) => event.action === 'wayfinding.publish',
    );
    expect(row).toMatchObject({
      result: 'denied',
      objectId: mapId,
      detail: { versionId, reason: 'check_failed' },
    });
  });
});

describe('a version’s document', () => {
  it('is read only through its own map: through another map of the organisation it is 404, as an id never issued', async () => {
    const { owner } = await organisation('Wayfinding document binding');
    const mapId = await createWayfindingMap(owner, { name: 'Its own map' });
    const versionId = await importWayfindingVersion(owner, mapId);
    const otherMap = await createWayfindingMap(owner, { name: 'Another map' });
    const document = (map: string, version: string) =>
      owner.fetch(`/api/wayfinding/maps/${map}/versions/${version}/document`);
    expect((await document(mapId, versionId)).status).toBe(200);
    const through = await expectError(await document(otherMap, versionId), 'not_found');
    const never = await expectError(await document(otherMap, randomUUID()), 'not_found');
    expect(through.message).toBe(never.message);
  });
});

describe('a screen’s map file', () => {
  /** A screen of a new organisation that was pushed one map: its file's address and SHA-256. */
  async function pushedMapFile(
    name: string,
    document?: unknown,
  ): Promise<{ address: string; sha256: string }> {
    const { org, owner } = await organisation(name);
    const map = await publishedWayfindingMap(owner);
    if (document !== undefined) {
      const versionId = await importWayfindingVersion(owner, map.mapId, document);
      const published = await owner.fetch(`/api/wayfinding/maps/${map.mapId}/publish`, {
        method: 'POST',
        json: { versionId, replacesVersionId: map.versionId, confirmation: 'public_and_safe_1' },
      });
      expect(published.status).toBe(200);
    }
    const app = await createWayfindingApp(owner, map);
    const display = await createDisplay(owner, org, 'Lobby');
    await assignPlaylist(owner, display.id, await createPlaylist(owner, 'Loop', [appItem(app.id)]));
    expect((await push(owner, [display.id])).status).toBe(200);
    const player = await pairPlayer(t, owner, display.id);
    const { manifest } = (await (
      await fetch(`${t.url}${ROUTES.playerManifest}`, { headers: player.headers })
    ).json()) as {
      manifest: {
        publicationId: string;
        assets: { kind?: string; map?: { assetId: string; sha256: string } }[];
      };
    };
    const pinned = manifest.assets.find((asset) => asset.kind === 'wayfinding')?.map;
    if (pinned === undefined) throw new Error('the manifest holds no map');
    return {
      address: signedMediaUrl(t, {
        registrationId: player.registrationId,
        publicationId: manifest.publicationId,
        assetId: pinned.assetId,
      }),
      sha256: pinned.sha256,
    };
  }

  it('[B28.3] gives each screen the bytes of its own map version, kept in memory or not: two maps of two organisations, each fetched twice', async () => {
    const renamed = wayfindingTestMap() as unknown as {
      places: { features: { properties: { ref: string; name: string } }[] };
    };
    for (const { properties } of renamed.places.features) {
      if (properties.ref === 'entry') properties.name = 'North entry';
    }
    const first = await pushedMapFile('Wayfinding map file, first');
    const second = await pushedMapFile('Wayfinding map file, second', renamed);
    expect(second.sha256).not.toBe(first.sha256);
    // The second round is answered from memory: each must still be its own version's bytes.
    for (const file of [first, second, first, second]) {
      const download = await fetch(file.address);
      expect(download.status).toBe(200);
      const bytes = Buffer.from(await download.arrayBuffer());
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(file.sha256);
    }
  });

  it('reads the public document from the database once, however often the file is fetched, and still checks the address every time', async () => {
    const { org, owner } = await organisation('Wayfinding map file cost');
    const map = await publishedWayfindingMap(owner);
    const app = await createWayfindingApp(owner, map);
    const display = await createDisplay(owner, org, 'Lobby');
    await assignPlaylist(owner, display.id, await createPlaylist(owner, 'Loop', [appItem(app.id)]));
    expect((await push(owner, [display.id])).status).toBe(200);
    const player = await pairPlayer(t, owner, display.id);
    const manifest = (await (
      await fetch(`${t.url}${ROUTES.playerManifest}`, { headers: player.headers })
    ).json()) as { manifest: { publicationId: string } };
    const { publicationId } = manifest.manifest;
    const address = signedMediaUrl(t, {
      registrationId: player.registrationId,
      publicationId,
      assetId: map.versionId,
    });

    let documentReads = 0;
    let bindingReads = 0;
    faults.hold((text) => {
      if (/SELECT v\.public_document\s/.test(text)) documentReads += 1;
      if (/AS map_sha256/.test(text)) bindingReads += 1;
      return false;
    });
    const sizes = new Set<number>();
    for (let i = 0; i < 3; i += 1) {
      const download = await fetch(address);
      expect(download.status).toBe(200);
      sizes.add((await download.arrayBuffer()).byteLength);
    }
    expect(sizes.size).toBe(1);
    // The publication, the screen and the version are held to the address at every request.
    expect(bindingReads).toBe(3);
    expect(documentReads).toBe(1);

    // Kept or not, the document is no file of a publication that does not name it: an address
    // signed for this screen and another publication is 404.
    await expectError(
      await fetch(
        signedMediaUrl(t, {
          registrationId: player.registrationId,
          publicationId: randomUUID(),
          assetId: map.versionId,
        }),
      ),
      'not_found',
    );
    expect(documentReads).toBe(1);
  });
});

describe('the count of opens', () => {
  it('drops a count whose COMMIT was sent and not confirmed, so an open is never counted twice', async () => {
    const { org, owner } = await organisation('Wayfinding counts, answer lost');
    const map = await publishedWayfindingMap(owner);
    for (let i = 0; i < 3; i += 1) {
      const opened = await fetch(`${t.url}${ROUTES.mapOpen}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: map.token }),
      });
      expect(opened.status).toBe(200);
    }
    const lost = faults.arm({
      mode: 'lost-commit-answer',
      at: /INSERT INTO wayfinding_link_day/,
    });
    const errors: unknown[] = [];
    const run = await writeMapCounts(t, (error) => errors.push(error));
    expect((await lost.delivered).commitTag).toBe('COMMIT');
    // Stored or not, the job cannot know: the three opens are given up, not kept for a second try.
    expect(run).toMatchObject({ organisations: 0, failed: 1, lost: 3 });
    expect(errors).toHaveLength(1);
    expect(t.ctx.mapOpens.size).toBe(0);
    expect(await writeMapCounts(t)).toMatchObject({ organisations: 0, opens: 0, lost: 0 });
    let counted: { opens: number }[] = [];
    await asMigratorIn(org.orgId, async (client) => {
      counted = (
        await client.query<{ opens: number }>(
          'SELECT opens FROM wayfinding_link_day WHERE link_id = $1',
          [map.linkId],
        )
      ).rows;
    });
    // The server had committed: the day's row holds the three opens once.
    expect(counted).toEqual([{ opens: 3 }]);
  });
});
