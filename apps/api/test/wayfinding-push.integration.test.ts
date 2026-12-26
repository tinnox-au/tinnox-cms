/**
 * Pushing a map to a screen (CMS-117 step 3.1; docs/wayfinding-plan.md section 6.5): a playlist
 * that holds a Wayfinding app, resolved into manifest version 7 through publish, the push plan
 * and push; the map's row with the publication (migration 0030) and the public document the
 * screen's own player may download; what the push refuses (the switch, the map, the place, the
 * link, two zones, a web page beside a map with touch on); the touch object; the pinned version; and the link's token in the manifest and nowhere else.
 */
import { createHash, randomUUID } from 'node:crypto';
import {
  ManifestV7Schema,
  PlaylistDtoSchema,
  PlaylistListResponseSchema,
  PushPlanResponseSchema,
  PushResponseSchema,
  ROUTES,
  type Manifest,
  type ManifestWayfindingItem,
} from '@tinnox/contracts';
import { withOrg } from '@tinnox/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  appItem,
  asMigratorIn,
  assignLayout,
  assignPlaylist,
  assignSchedule,
  auditEvents,
  capturedLogs,
  createDisplay,
  createLayout,
  createOrg,
  createPlaylist,
  createSchedule,
  createWayfindingApp,
  createWebPage,
  desiredPublicationId,
  expectError,
  imageItem,
  importWayfindingVersion,
  layoutZones,
  pairPlayer,
  publishedWayfindingMap,
  push,
  readyImage,
  replaceDocument,
  scheduleEvent,
  signedMediaUrl,
  signIn,
  startTestApp,
  switchWayfinding,
  switchWebPages,
  wayfindingTestMap,
  type LoggedLine,
  type Operator,
  type PairedPlayer,
  type PublishedWayfindingMap,
  type TestApp,
  type TestOrg,
} from './support.ts';

const MAP_ORIGIN = 'https://map.tinnox.example';

describe('pushing a map to a screen', () => {
  let t: TestApp;
  let lines: LoggedLine[];
  let org: TestOrg;
  let alice: Operator;
  let campus: PublishedWayfindingMap;
  let imageId: string;

  beforeAll(async () => {
    const captured = capturedLogs();
    lines = captured.lines;
    t = await startTestApp({ MAP_ORIGIN, WEB_PAGES_ENABLED: 'true' }, 1000, {
      logger: captured.logger,
    });
    org = await createOrg('Maps pushed');
    await switchWayfinding(org, true);
    await switchWebPages(org, true);
    alice = await signIn(t, org);
    campus = await publishedWayfindingMap(alice, 'Campus');
    imageId = (await readyImage(t, alice, { width: 48, height: 24 })).id;
  });
  afterAll(async () => {
    await t.close();
  });

  const publish = (operator: Operator, playlistId: string, displayId: string) =>
    operator.fetch(`/api/playlists/${playlistId}/publish`, {
      method: 'POST',
      headers: { 'idempotency-key': randomUUID() },
      json: { displayId },
    });

  const mapRows = (publicationId: string) =>
    withOrg(t.pool, org.orgId, async (tx) => {
      const { rows } = await tx.query<{ position: number; map_version_id: string }>(
        `SELECT position, map_version_id FROM publication_map_asset
         WHERE publication_id = $1 AND org_id = app_org_id() ORDER BY position`,
        [publicationId],
      );
      return rows;
    });

  const manifestOf = async (player: PairedPlayer): Promise<Manifest> => {
    const response = await fetch(`${t.url}${ROUTES.playerManifest}`, { headers: player.headers });
    expect(response.status).toBe(200);
    return ManifestV7Schema.parse(((await response.json()) as { manifest: unknown }).manifest);
  };

  const mediaUrls = (player: PairedPlayer, publicationId: string, assetIds: string[]) =>
    fetch(`${t.url}${ROUTES.playerMediaUrls}`, {
      method: 'POST',
      headers: { ...player.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ publicationId, assetIds }),
    });

  /** A playlist of the image and a map of `map`, on a screen of its own. */
  async function screenWithMap(
    name: string,
    map: PublishedWayfindingMap,
    overrides: Readonly<Record<string, unknown>> = {},
  ): Promise<{ appId: string; playlistId: string; displayId: string }> {
    const app = await createWayfindingApp(alice, map, { name: `${name} map`, ...overrides });
    const playlistId = await createPlaylist(alice, `${name} loop`, [
      imageItem(imageId, 5),
      appItem(app.id, 60),
    ]);
    const display = await createDisplay(alice, org, `${name} screen`);
    await assignPlaylist(alice, display.id, playlistId);
    return { appId: app.id, playlistId, displayId: display.id };
  }

  const planOf = async (displayId: string) => {
    const plan = PushPlanResponseSchema.parse(await (await alice.fetch('/api/push')).json());
    return plan.items.find((row) => row.display.id === displayId);
  };

  /** Publish, the plan and push all refuse the screen's content with `code` at its second item. */
  async function expectRefused(
    screen: { playlistId: string; displayId: string },
    code: string,
    words: string,
  ): Promise<string> {
    const published = await publish(alice, screen.playlistId, screen.displayId);
    expect(published.status).toBe(422);
    const error = ((await published.json()) as { error: { message: string; details: unknown } })
      .error;
    expect(error).toMatchObject({
      code: 'publication_rejected',
      details: [{ path: 'items[1]', code }],
    });
    expect(error.message).toContain(words);
    expect(await planOf(screen.displayId)).toMatchObject({ state: 'blocked', issues: [{ code }] });
    const pushed = PushResponseSchema.parse(await (await push(alice, [screen.displayId])).json());
    expect(pushed.results).toMatchObject([
      { outcome: 'rejected', publicationId: null, issues: [{ code }] },
    ]);
    return JSON.stringify(error);
  }

  it('[B28.1][B28.3] writes a map into manifest version 7 with its pinned version, place, direction, categories and code, and the screen’s own player downloads the public document', async () => {
    const screen = await screenWithMap('Lobby', campus, {
      hereRef: 'ENTRY',
      facingDegrees: 270,
      categories: ['food', 'services'],
    });
    const published = await publish(alice, screen.playlistId, screen.displayId);
    expect(published.status).toBe(201);
    const body = (await published.json()) as { publicationId: string; manifest: unknown };
    const manifest = ManifestV7Schema.parse(body.manifest);
    expect(manifest.schemaVersion).toBe(7);
    const map: ManifestWayfindingItem = {
      kind: 'wayfinding',
      appId: screen.appId,
      durationMs: 60_000,
      map: {
        assetId: campus.versionId,
        bytes: expect.any(Number) as number,
        sha256: expect.stringMatching(/^[0-9a-f]{64}$/) as string,
      },
      // As the map spells it, whatever was typed.
      hereRef: 'entry',
      facingDegrees: 270,
      categories: ['food', 'services'],
      code: `${MAP_ORIGIN}/#t=${campus.token}`,
    };
    expect(manifest.assets[1]).toEqual(map);

    // One row for the map, at its item's position (migration 0030).
    expect(await mapRows(body.publicationId)).toEqual([
      { position: 1, map_version_id: campus.versionId },
    ]);

    // The device reads the item in its manifest and is given an address for the map by its
    // version's id; the Wayfinding app's own id, and a version this publication does not name,
    // are no file of it.
    const player = await pairPlayer(t, alice, screen.displayId);
    const item = (await manifestOf(player)).assets[1];
    expect(item).toEqual(map);
    if (item?.kind !== 'wayfinding') throw new Error('the second item is the map');
    const signed = await mediaUrls(player, body.publicationId, [campus.versionId]);
    expect(signed.status).toBe(200);
    const { urls } = (await signed.json()) as { urls: { assetId: string; url: string }[] };
    expect(urls.map((u) => u.assetId)).toEqual([campus.versionId]);
    const other = await publishedWayfindingMap(alice, 'Not on this screen');
    for (const id of [screen.appId, other.versionId, randomUUID()]) {
      expect((await mediaUrls(player, body.publicationId, [id])).status, id).toBe(404);
    }

    // The download: the bytes the manifest promised, JSON and nothing else, never a document in
    // a browser, and the public part only.
    // The address names the API's public origin; the test's listener is where it answers.
    const signedUrl = new URL(urls[0]?.url ?? '');
    const address = `${t.url}${signedUrl.pathname}${signedUrl.search}`;
    const download = await fetch(address);
    expect(download.status).toBe(200);
    expect(download.headers.get('content-type')).toMatch(/^application\/json/);
    expect(download.headers.get('x-content-type-options')).toBe('nosniff');
    expect(download.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
    expect(download.headers.get('content-disposition')).toBe(
      `attachment; filename="tinnox-map-${campus.versionId}.json"`,
    );
    expect(download.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    const bytes = Buffer.from(await download.arrayBuffer());
    expect(bytes.length).toBe(item.map.bytes);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(item.map.sha256);
    const text = bytes.toString('utf8');
    expect(text).toContain('"entry"');
    // `store` is the test map's hidden place.
    expect(text).not.toContain('"store"');
    const unchanged = await fetch(address, {
      headers: { 'if-none-match': `"${item.map.sha256}"` },
    });
    expect(unchanged.status).toBe(304);
    // A HEAD names the size and the type without the bytes, and a Range is answered with the
    // whole document, as the route says it takes none.
    const head = await fetch(address, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.headers.get('content-length')).toBe(String(item.map.bytes));
    expect(head.headers.get('content-type')).toMatch(/^application\/json/);
    expect(head.headers.get('accept-ranges')).toBe('none');
    const ranged = await fetch(address, { headers: { range: 'bytes=0-9' } });
    expect(ranged.status).toBe(200);
    expect((await ranged.arrayBuffer()).byteLength).toBe(item.map.bytes);

    // Another screen of the same organisation, with a publication of its own: its player gets
    // no address for this screen's map, and an address signed for its registration is a 404.
    const beside = await createDisplay(alice, org, 'Beside the lobby');
    const besideLoop = await createPlaylist(alice, 'Beside loop', [imageItem(imageId, 5)]);
    const besidePublished = await publish(alice, besideLoop, beside.id);
    expect(besidePublished.status).toBe(201);
    const besideId = ((await besidePublished.json()) as { publicationId: string }).publicationId;
    const besidePlayer = await pairPlayer(t, alice, beside.id);
    for (const publicationId of [body.publicationId, besideId]) {
      expect(
        (await mediaUrls(besidePlayer, publicationId, [campus.versionId])).status,
        publicationId,
      ).toBe(404);
    }
    for (const publicationId of [body.publicationId, besideId]) {
      const sideways = await fetch(
        signedMediaUrl(t, {
          registrationId: besidePlayer.registrationId,
          publicationId,
          assetId: campus.versionId,
        }),
      );
      expect(sideways.status, publicationId).toBe(404);
    }

    // Another organisation's player gets nothing of it: no address, and an address signed for
    // its own registration is the 404 of a file never issued.
    const neighbour = await createOrg('Maps pushed, a neighbour');
    await switchWayfinding(neighbour, true);
    const bob = await signIn(t, neighbour);
    const theirs = await createDisplay(bob, neighbour, 'Neighbour screen');
    const theirPlayer = await pairPlayer(t, bob, theirs.id);
    expect((await mediaUrls(theirPlayer, body.publicationId, [campus.versionId])).status).toBe(404);
    const forged = (assetId: string) =>
      fetch(
        signedMediaUrl(t, {
          registrationId: theirPlayer.registrationId,
          publicationId: body.publicationId,
          assetId,
        }),
      );
    const foreign = await forged(campus.versionId);
    const never = await forged(randomUUID());
    expect(foreign.status).toBe(404);
    expect(never.status).toBe(404);
    const withoutId = (text: string) => text.replace(/"requestId":"[^"]*"/, '');
    expect(withoutId(await foreign.text())).toBe(withoutId(await never.text()));
  });

  it('shows a map item in the playlist it is in, and names the kind in the list', async () => {
    const screen = await screenWithMap('Read back', campus);
    const read = PlaylistDtoSchema.parse(
      await (await alice.fetch(`/api/playlists/${screen.playlistId}`)).json(),
    );
    expect(read.items[1]).toMatchObject({
      appId: screen.appId,
      durationMs: 60_000,
      wayfindingApp: { id: screen.appId, mapId: campus.mapId, hereRef: 'entry' },
    });
    expect(JSON.stringify(read)).not.toContain(campus.token);
    const list = PlaylistListResponseSchema.parse(
      await (await alice.fetch('/api/playlists')).json(),
    );
    expect(list.items.find((item) => item.id === screen.playlistId)?.kinds).toEqual([
      'image',
      'wayfinding',
    ]);
  });

  it('writes no code for an app without a link, and keeps the version of a publication without a map', async () => {
    const screen = await screenWithMap('No code', campus, { linkId: null });
    const published = await publish(alice, screen.playlistId, screen.displayId);
    expect(published.status).toBe(201);
    const manifest = ManifestV7Schema.parse(
      ((await published.json()) as { manifest: unknown }).manifest,
    );
    expect(manifest.assets[1]).toMatchObject({ kind: 'wayfinding', code: null });

    const plain = await createPlaylist(alice, 'No map', [imageItem(imageId, 5)]);
    const display = await createDisplay(alice, org, 'No map screen');
    const other = await publish(alice, plain, display.id);
    expect(other.status).toBe(201);
    const body = (await other.json()) as { publicationId: string; manifest: Manifest };
    expect(body.manifest.schemaVersion).toBeLessThan(6);
    expect(await mapRows(body.publicationId)).toEqual([]);
  });

  // As built, and as for web pages (stage-c-web-pages.md section 3.6): a push never asks which
  // build a screen runs. A player too old for a map reports `manifest_unsupported_version` and
  // keeps its content. Michael decided on 23 December 2026 that it stays so (section 14.26 of
  // the plan).
  it('plans and pushes a map alike to a screen with an old build, a current build and none reported', async () => {
    const builds = [
      null,
      'player-web/0.9.0',
      'player-web/0.10.0',
      'player-device/0.10.0 r1',
      'player-device/0.11.0 r2',
    ];
    for (const [index, version] of builds.entries()) {
      const label = version ?? 'none reported';
      const screen = await screenWithMap(`Build ${index}`, campus);
      if (version !== null) {
        const player = await pairPlayer(t, alice, screen.displayId);
        const beat = await fetch(`${t.url}${ROUTES.playerHeartbeat}`, {
          method: 'POST',
          headers: { ...player.headers, 'content-type': 'application/json' },
          body: JSON.stringify({
            schemaVersion: 1,
            seq: 1,
            sentAt: new Date().toISOString(),
            displayId: screen.displayId,
            downloadedPublicationId: null,
            activePublicationId: null,
            activeItemIndex: null,
            playerState: 'idle',
            staging: null,
            errors: [],
            player: { version, storagePersisted: null, online: true },
          }),
        });
        expect(beat.status, label).toBe(200);
      }
      expect(await planOf(screen.displayId), label).toMatchObject({
        state: 'never_pushed',
        issues: [],
      });
      const pushed = PushResponseSchema.parse(await (await push(alice, [screen.displayId])).json());
      expect(pushed.results, label).toMatchObject([{ outcome: 'published' }]);
      expect(await planOf(screen.displayId), label).toMatchObject({ state: 'up_to_date' });
    }
  });

  it('[B28.2] refuses publish, the plan and push while wayfinding is switched off, lets no map be added to a playlist then, and publishes once it is on', async () => {
    const screen = await screenWithMap('Gated', campus);
    await switchWayfinding(org, false);
    await expectRefused(screen, 'wayfinding_not_enabled', 'wayfinding is not switched on');
    expect(await desiredPublicationId(alice, screen.displayId)).toBeNull();

    // The playlist may still be saved as it is, and with its map removed, but takes no new map.
    const stored = PlaylistDtoSchema.parse(
      await (await alice.fetch(`/api/playlists/${screen.playlistId}`)).json(),
    );
    const save = (playlistId: string, name: string, items: unknown[]) =>
      replaceDocument(alice, `/api/playlists/${playlistId}`, { name, items });
    expect(
      (
        await save(screen.playlistId, stored.name, [
          appItem(screen.appId, 30),
          imageItem(imageId, 5),
        ])
      ).status,
    ).toBe(200);
    const twice = await save(screen.playlistId, stored.name, [
      appItem(screen.appId, 30),
      appItem(screen.appId, 30),
    ]);
    expect(await expectError(twice, 'validation_failed')).toMatchObject({
      message:
        'Wayfinding is not switched on for this organisation, so no Wayfinding app can be added to a playlist. Ask TINNOX to turn it on.',
      details: [
        {
          path: 'items[1]',
          message: 'This item is a Wayfinding app, and wayfinding is not switched on.',
        },
      ],
    });
    const empty = await createPlaylist(alice, 'Gated, empty');
    await expectError(
      await save(empty, 'Gated, empty', [appItem(screen.appId, 30)]),
      'validation_failed',
    );
    const copy = await expectError(
      await alice.fetch(`/api/playlists/${screen.playlistId}/duplicate`, { method: 'POST' }),
      'conflict',
    );
    expect(copy.message).toBe(
      'This playlist holds a Wayfinding app, and wayfinding is not switched on for this organisation, so it cannot be copied. Ask TINNOX to turn it on.',
    );

    await switchWayfinding(org, true);
    const pushed = PushResponseSchema.parse(await (await push(alice, [screen.displayId])).json());
    expect(pushed.results).toMatchObject([{ outcome: 'published' }]);
    expect((await planOf(screen.displayId))?.state).toBe('up_to_date');

    // Switched off again: the screen keeps its publication, and the plan says blocked.
    await switchWayfinding(org, false);
    expect((await planOf(screen.displayId))?.state).toBe('blocked');
    expect(await desiredPublicationId(alice, screen.displayId)).not.toBeNull();
    await switchWayfinding(org, true);
  });

  it('[B28.2] refuses a push once the app’s link is revoked, its map withdrawn or deleted, or its place hidden by a later publish, and never names the place, the token or an id', async () => {
    const bodies: string[] = [];

    const revoked = await publishedWayfindingMap(alice, 'Link to revoke');
    const linked = await screenWithMap('Revoked link', revoked);
    await alice.fetch(`/api/wayfinding/links/${revoked.linkId}/revoke`, {
      method: 'POST',
      json: {},
    });
    bodies.push(await expectRefused(linked, 'wayfinding_link_unavailable', 'link was revoked'));

    const withdrawn = await publishedWayfindingMap(alice, 'Map to withdraw');
    const lost = await screenWithMap('Withdrawn map', withdrawn, { linkId: null });
    const withdraw = await alice.fetch(`/api/wayfinding/maps/${withdrawn.mapId}/withdraw`, {
      method: 'POST',
      json: { versionId: withdrawn.versionId },
    });
    expect(withdraw.status).toBe(200);
    bodies.push(await expectRefused(lost, 'wayfinding_map_unavailable', 'nothing published'));

    const deleted = await publishedWayfindingMap(alice, 'Map to delete');
    const gone = await screenWithMap('Deleted map', deleted, { linkId: null });
    expect(
      (await alice.fetch(`/api/wayfinding/maps/${deleted.mapId}`, { method: 'DELETE' })).status,
    ).toBe(204);
    bodies.push(await expectRefused(gone, 'wayfinding_map_unavailable', 'nothing published'));

    // A later version hides the place the screen stands at: the push refuses, so the hidden
    // place's reference never reaches a screen.
    const changing = await publishedWayfindingMap(alice, 'Map that hides a place');
    const standing = await screenWithMap('Hidden place', changing, {
      hereRef: 'desk',
      linkId: null,
    });
    const next = wayfindingTestMap() as unknown as {
      places: { features: { properties: { ref: string; audience: string } }[] };
    };
    for (const place of next.places.features) {
      if (place.properties.ref === 'desk') place.properties.audience = 'hidden';
    }
    const nextVersion = await importWayfindingVersion(alice, changing.mapId, next);
    const republished = await alice.fetch(`/api/wayfinding/maps/${changing.mapId}/publish`, {
      method: 'POST',
      json: {
        versionId: nextVersion,
        replacesVersionId: changing.versionId,
        confirmation: 'public_and_safe_1',
      },
    });
    expect(republished.status, await republished.clone().text()).toBe(200);
    bodies.push(
      await expectRefused(standing, 'wayfinding_place_hidden', 'not on the published map'),
    );

    for (const body of bodies) {
      for (const secret of ['desk', 'entry', revoked.token, revoked.linkId, deleted.mapId]) {
        expect(body).not.toContain(secret);
      }
    }
  });

  it('pins the version published at the push: a later publish changes nothing on the screen until the next push, which pins the new one', async () => {
    const map = await publishedWayfindingMap(alice, 'Map that moves on');
    const screen = await screenWithMap('Pinned', map);
    const first = PushResponseSchema.parse(await (await push(alice, [screen.displayId])).json());
    const firstId = first.results[0]?.publicationId ?? '';
    expect(await mapRows(firstId)).toEqual([{ position: 1, map_version_id: map.versionId }]);
    expect((await planOf(screen.displayId))?.state).toBe('up_to_date');

    // The same map with one place renamed: other bytes, so another version to pin.
    const later = wayfindingTestMap() as unknown as {
      places: { features: { properties: { ref: string; name: string } }[] };
    };
    for (const place of later.places.features) {
      if (place.properties.ref === 'desk') place.properties.name = 'Front desk';
    }
    const nextVersion = await importWayfindingVersion(alice, map.mapId, later);
    const republished = await alice.fetch(`/api/wayfinding/maps/${map.mapId}/publish`, {
      method: 'POST',
      json: {
        versionId: nextVersion,
        replacesVersionId: map.versionId,
        confirmation: 'public_and_safe_1',
      },
    });
    expect(republished.status, await republished.clone().text()).toBe(200);

    // The screen still has the first version, and its player still downloads it.
    expect(await desiredPublicationId(alice, screen.displayId)).toBe(firstId);
    const player = await pairPlayer(t, alice, screen.displayId);
    const before = (await manifestOf(player)).assets[1];
    expect(before).toMatchObject({ kind: 'wayfinding', map: { assetId: map.versionId } });
    expect((await mediaUrls(player, firstId, [map.versionId])).status).toBe(200);
    expect((await mediaUrls(player, firstId, [nextVersion])).status).toBe(404);

    // The plan offers a push, and the push pins the new version.
    expect((await planOf(screen.displayId))?.state).toBe('changes');
    const second = PushResponseSchema.parse(await (await push(alice, [screen.displayId])).json());
    const secondId = second.results[0]?.publicationId ?? '';
    expect(secondId).not.toBe(firstId);
    expect(await mapRows(secondId)).toEqual([{ position: 1, map_version_id: nextVersion }]);
    expect((await manifestOf(player)).assets[1]).toMatchObject({ map: { assetId: nextVersion } });
    // The first publication's file is no longer this screen's.
    expect((await mediaUrls(player, firstId, [map.versionId])).status).toBe(404);
  });

  it('writes one row per map item: the same map twice in a playlist, and a map in a schedule', async () => {
    const app = await createWayfindingApp(alice, campus, { name: 'Twice', linkId: null });
    const twice = await createPlaylist(alice, 'A map twice', [
      appItem(app.id, 60),
      imageItem(imageId, 5),
      appItem(app.id, 30),
    ]);
    const display = await createDisplay(alice, org, 'A map twice screen');
    const published = await publish(alice, twice, display.id);
    expect(published.status).toBe(201);
    const { publicationId } = (await published.json()) as { publicationId: string };
    expect(await mapRows(publicationId)).toEqual([
      { position: 0, map_version_id: campus.versionId },
      { position: 2, map_version_id: campus.versionId },
    ]);

    const daytime = await createPlaylist(alice, 'Daytime', [imageItem(imageId, 5)]);
    const mapHour = await createPlaylist(alice, 'Map hour', [appItem(app.id, 60)]);
    const schedule = await createSchedule(alice, 'With a map', daytime, [scheduleEvent(mapHour)]);
    const scheduled = await createDisplay(alice, org, 'Scheduled map screen');
    await assignSchedule(alice, scheduled.id, schedule.id);
    const pushed = PushResponseSchema.parse(await (await push(alice, [scheduled.id])).json());
    expect(pushed.results).toMatchObject([{ outcome: 'published' }]);
    const manifest = await manifestOf(await pairPlayer(t, alice, scheduled.id));
    expect(manifest.schemaVersion).toBe(7);
    expect('schedule' in manifest ? manifest.schedule?.events.length : 0).toBe(1);
    // The flat list holds both playlists' items; the map is the second.
    expect(await mapRows(pushed.results[0]?.publicationId ?? '')).toEqual([
      { position: 1, map_version_id: campus.versionId },
    ]);
  });

  it('refuses a push whose app names a link of another map, or where the environment has no map host', async () => {
    // A link of another map cannot be saved through the app's routes: written as the migrator,
    // as a fault or an older row could leave it.
    const elsewhere = await publishedWayfindingMap(alice, 'Another map with a link');
    const crossed = await screenWithMap('Crossed link', campus);
    await asMigratorIn(org.orgId, (c) =>
      c.query(
        `UPDATE app SET settings = jsonb_set(settings, '{linkId}', to_jsonb($2::text))
         WHERE id = $1`,
        [crossed.appId, elsewhere.linkId],
      ),
    );
    const body = await expectRefused(crossed, 'wayfinding_link_unavailable', 'link was revoked');
    expect(body).not.toContain(elsewhere.token);

    // The same organisation through an API with no MAP_ORIGIN: a code has no host to name.
    const noHost = await startTestApp({});
    try {
      const operator = await signIn(noHost, org);
      const linked = await screenWithMap('No map host', campus);
      const refused = await operator.fetch(`/api/playlists/${linked.playlistId}/publish`, {
        method: 'POST',
        headers: { 'idempotency-key': randomUUID() },
        json: { displayId: linked.displayId },
      });
      expect(refused.status).toBe(422);
      expect(((await refused.json()) as { error: unknown }).error).toMatchObject({
        code: 'publication_rejected',
        details: [{ path: 'items[1]', code: 'wayfinding_link_unavailable' }],
      });
      // Without a link the same environment publishes the map with no code.
      const plain = await screenWithMap('No map host, no link', campus, { linkId: null });
      const published = await operator.fetch(`/api/playlists/${plain.playlistId}/publish`, {
        method: 'POST',
        headers: { 'idempotency-key': randomUUID() },
        json: { displayId: plain.displayId },
      });
      expect(published.status).toBe(201);
    } finally {
      await noHost.close();
    }
  });

  it('[B28.1] refuses a push whose app names another organisation’s map or link as it refuses one never issued', async () => {
    // Neither can be saved through the app's routes: written as the migrator, as a fault could.
    const neighbour = await createOrg('Maps pushed, named by a neighbour');
    await switchWayfinding(neighbour, true);
    const theirs = await publishedWayfindingMap(await signIn(t, neighbour), 'Their campus');
    const naming = async (field: 'mapId' | 'linkId', id: string, code: string, words: string) => {
      const screen = await screenWithMap('Names another', campus);
      await asMigratorIn(org.orgId, (c) =>
        c.query(
          `UPDATE app SET settings = jsonb_set(settings, ARRAY[$2::text], to_jsonb($3::text))
           WHERE id = $1`,
          [screen.appId, field, id],
        ),
      );
      const body = await expectRefused(screen, code, words);
      expect(await desiredPublicationId(alice, screen.displayId)).toBeNull();
      return body.replace(/"requestId":"[^"]*"/, '');
    };
    for (const [field, id, code, words] of [
      ['mapId', theirs.mapId, 'wayfinding_map_unavailable', 'nothing published'],
      ['linkId', theirs.linkId, 'wayfinding_link_unavailable', 'link was revoked'],
    ] as const) {
      expect(await naming(field, id, code, words)).toBe(
        await naming(field, randomUUID(), code, words),
      );
    }
  });

  it('takes maps in one zone of a layout, and refuses them in two', async () => {
    const app = await createWayfindingApp(alice, campus, { name: 'Zoned map', linkId: null });
    const main = await createPlaylist(alice, 'Main with a map', [appItem(app.id, 60)]);
    const band = await createPlaylist(alice, 'Band', [imageItem(imageId, 5)]);
    const bandWithMap = await createPlaylist(alice, 'Band with a map', [
      imageItem(imageId, 5),
      appItem(app.id, 60),
    ]);
    const one = await createLayout(alice, 'One map zone', layoutZones(main, band));
    const two = await createLayout(alice, 'Two map zones', layoutZones(main, bandWithMap));
    const oneScreen = await createDisplay(alice, org, 'One map zone screen');
    const twoScreen = await createDisplay(alice, org, 'Two map zones screen');
    await assignLayout(alice, oneScreen.id, one.id);
    await assignLayout(alice, twoScreen.id, two.id);

    expect(await planOf(twoScreen.id)).toMatchObject({
      state: 'blocked',
      issues: [{ path: 'zones[1].playlist', code: 'wayfinding_in_two_zones' }],
    });
    const pushed = PushResponseSchema.parse(
      await (await push(alice, [oneScreen.id, twoScreen.id])).json(),
    );
    const outcome = (id: string) => pushed.results.find((r) => r.displayId === id);
    expect(outcome(oneScreen.id)).toMatchObject({ outcome: 'published' });
    expect(outcome(twoScreen.id)).toMatchObject({
      outcome: 'rejected',
      issues: [{ code: 'wayfinding_in_two_zones' }],
    });
    const player = await pairPlayer(t, alice, oneScreen.id);
    const manifest = await manifestOf(player);
    expect(manifest.schemaVersion).toBe(7);
    expect('zones' in manifest ? manifest.zones?.length : 0).toBe(2);
  });

  it('writes the touch object for an app with touch on and no key of it for one with touch off, and a change of it alone is a change to push', async () => {
    const screen = await screenWithMap('Kiosk', campus);
    const pushedItem = async (): Promise<unknown> => {
      const pushed = PushResponseSchema.parse(await (await push(alice, [screen.displayId])).json());
      expect(pushed.results).toMatchObject([{ outcome: 'published' }]);
      expect((await planOf(screen.displayId))?.state).toBe('up_to_date');
      return (await manifestOf(player)).assets[1];
    };
    const setTouch = async (touch: unknown) => {
      const saved = await alice.fetch(`/api/wayfinding/apps/${screen.appId}`, {
        method: 'PATCH',
        json: { touch },
      });
      expect(saved.status).toBe(200);
      expect((await planOf(screen.displayId))?.state).toBe('changes');
    };
    const player = await pairPlayer(t, alice, screen.displayId);
    const off = await pushedItem();
    expect(off).not.toHaveProperty('touch');

    const touch = { idleSeconds: 60, panelDiagonalMm: 1092, panelLowerEdgeMm: 800 };
    await setTouch(touch);
    expect(await pushedItem()).toEqual({ ...(off as object), touch });
    await setTouch({ ...touch, idleSeconds: 90 });
    expect(await pushedItem()).toEqual({
      ...(off as object),
      touch: { ...touch, idleSeconds: 90 },
    });
    // Off again: the bytes of a map that never took touch.
    await setTouch(null);
    expect(JSON.stringify(await pushedItem())).toBe(JSON.stringify(off));
  });

  it('pushes an app stored with no touch key as a map without touch, and lists its playlist without the flag', async () => {
    const screen = await screenWithMap('Stored before', campus);
    await asMigratorIn(org.orgId, (c) =>
      c.query(`UPDATE app SET settings = settings - 'touch' WHERE id = $1`, [screen.appId]),
    );
    const { items } = PlaylistListResponseSchema.parse(
      await (await alice.fetch('/api/playlists')).json(),
    );
    const listed = items.find((item) => item.id === screen.playlistId);
    expect(listed?.kinds).toContain('wayfinding');
    expect(listed).not.toHaveProperty('holdsTouchMap');
    const player = await pairPlayer(t, alice, screen.displayId);
    const pushed = PushResponseSchema.parse(await (await push(alice, [screen.displayId])).json());
    expect(pushed.results).toMatchObject([{ outcome: 'published' }]);
    const item = (await manifestOf(player)).assets[1];
    expect(item).toMatchObject({ kind: 'wayfinding', appId: screen.appId });
    expect(item).not.toHaveProperty('touch');
  });

  it('[B29.6] refuses a map with touch on and a web page in one playlist, schedule or layout, by publish, the plan and push, naming neither', async () => {
    const touch = { idleSeconds: 60, panelDiagonalMm: 1092, panelLowerEdgeMm: 800 };
    const app = await createWayfindingApp(alice, campus, { name: 'Touch map', touch });
    const page = await createWebPage(alice, { name: 'Bus times' });
    const map = await createPlaylist(alice, 'Only the map', [appItem(app.id, 60)]);
    const web = await createPlaylist(alice, 'Only the page', [appItem(page.id, 60)]);
    const both = await createPlaylist(alice, 'Both', [appItem(app.id, 60), appItem(page.id, 60)]);
    const listed = PlaylistListResponseSchema.parse(
      await (await alice.fetch('/api/playlists')).json(),
    ).items;
    const flagOf = (id: string) => listed.find((item) => item.id === id)?.holdsTouchMap;
    expect([map, web, both].map(flagOf)).toEqual([true, undefined, true]);

    const inPlaylist = await createDisplay(alice, org, 'Touch and web, playlist');
    await assignPlaylist(alice, inPlaylist.id, both);
    const inSchedule = await createDisplay(alice, org, 'Touch and web, schedule');
    const schedule = await createSchedule(alice, 'Map, then page', map, [scheduleEvent(web)]);
    await assignSchedule(alice, inSchedule.id, schedule.id);
    const inLayout = await createDisplay(alice, org, 'Touch and web, layout');
    const layout = await createLayout(alice, 'Map and page', layoutZones(map, web));
    await assignLayout(alice, inLayout.id, layout.id);

    const code = 'wayfinding_touch_with_web';
    const published = await publish(alice, both, inPlaylist.id);
    expect(published.status).toBe(422);
    const answers: unknown[] = [await published.json()];
    expect(answers[0]).toMatchObject({
      error: { code: 'publication_rejected', details: [{ path: 'playlist', code }] },
    });
    const screens = [inPlaylist.id, inSchedule.id, inLayout.id];
    const paths = ['playlist', 'schedule', 'layout'];
    for (const [n, id] of screens.entries()) {
      const plan = await planOf(id);
      expect(plan).toMatchObject({ state: 'blocked', issues: [{ path: paths[n], code }] });
      answers.push(plan?.issues);
    }
    const pushed = PushResponseSchema.parse(await (await push(alice, screens)).json());
    expect(pushed.results.map((r) => [r.outcome, r.issues.map((i) => i.code)])).toEqual(
      screens.map(() => ['rejected', [code]]),
    );
    for (const secret of ['Touch map', 'Bus times', page.url, 'entry', campus.token]) {
      expect(JSON.stringify(answers), secret).not.toContain(secret);
    }

    // Touch off is the way on.
    const off = await alice.fetch(`/api/wayfinding/apps/${app.id}`, {
      method: 'PATCH',
      json: { touch: null },
    });
    expect(off.status).toBe(200);
    const again = PushResponseSchema.parse(await (await push(alice, screens)).json());
    expect(again.results.map((r) => r.outcome)).toEqual(screens.map(() => 'published'));
  });

  it('puts the link’s token in the manifest and in no audit row or log line', async () => {
    // Every push, refusal and download above was audited and logged at all.
    const audit = JSON.stringify(await auditEvents(alice));
    const log = JSON.stringify(lines);
    expect(audit).toContain('publication.create');
    expect(lines.length).toBeGreaterThan(10);
    expect(log).toContain('/api/push');
    for (const haystack of [audit, log]) {
      expect(haystack).not.toContain(campus.token);
      expect(haystack).not.toContain('#t=');
    }
  });
});
