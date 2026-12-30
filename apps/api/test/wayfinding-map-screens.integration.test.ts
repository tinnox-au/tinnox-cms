/**
 * Which screens show an older version of a map (CMS-117 step 3.4; docs/wayfinding-plan.md
 * section 6.2, decision DEC-33): `GET /api/wayfinding/maps/:id/screens` counts the screens whose
 * current publication names a version of the map, says how many of them show a version that is
 * no longer the published one, and names the first few of those and, for the delete dialog, every
 * screen (CMS-168 step 4). Roles are in
 * tests/integration/roles-matrix.test.ts and other organisations' ids in
 * tests/integration/cross-org.test.ts.
 */
import { randomUUID } from 'node:crypto';
import {
  ROUTES,
  WAYFINDING_OLDER_SCREENS_LISTED,
  WayfindingMapScreensResponseSchema,
  type WayfindingMapScreensResponse,
} from '@tinnox/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  appItem,
  assignPlaylist,
  createDisplay,
  createOrg,
  createPlaylist,
  createWayfindingApp,
  expectError,
  imageItem,
  importWayfindingVersion,
  pairPlayer,
  publishedWayfindingMap,
  readyImage,
  signIn,
  startTestApp,
  switchWayfinding,
  wayfindingTestMap,
  type Operator,
  type PairedPlayer,
  type PublishedWayfindingMap,
  type TestApp,
  type TestOrg,
} from './support.ts';

const MAP_ORIGIN = 'https://map.tinnox.example';

let t: TestApp;
let org: TestOrg;
let alice: Operator;
let other: TestOrg;
let bob: Operator;

beforeAll(async () => {
  t = await startTestApp({ MAP_ORIGIN });
  org = await createOrg('Maps on older screens');
  await switchWayfinding(org, true);
  alice = await signIn(t, org);
  other = await createOrg('Maps on older screens, another organisation');
  await switchWayfinding(other, true);
  bob = await signIn(t, other);
});
afterAll(async () => {
  await t.close();
});

const screensOf = async (
  operator: Operator,
  mapId: string,
): Promise<WayfindingMapScreensResponse> => {
  const response = await operator.fetch(`/api/wayfinding/maps/${mapId}/screens`);
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return WayfindingMapScreensResponseSchema.parse(JSON.parse(text));
};

/** Puts a playlist with the map on a new screen named `name` and pushes it. */
async function pushMapTo(
  operator: Operator,
  owner: TestOrg,
  map: PublishedWayfindingMap,
  name: string,
): Promise<{ displayId: string; playlistId: string; publicationId: string }> {
  const app = await createWayfindingApp(operator, map, { name: `${name} map`, linkId: null });
  const playlistId = await createPlaylist(operator, `${name} loop`, [appItem(app.id, 60)]);
  const display = await createDisplay(operator, owner, name);
  await assignPlaylist(operator, display.id, playlistId);
  const publicationId = await pushAgain(operator, playlistId, display.id);
  return { displayId: display.id, playlistId, publicationId };
}

/** Pushes and gives the id of the publication. */
async function pushAgain(
  operator: Operator,
  playlistId: string,
  displayId: string,
): Promise<string> {
  const response = await operator.fetch(`/api/playlists/${playlistId}/publish`, {
    method: 'POST',
    headers: { 'idempotency-key': randomUUID() },
    json: { displayId },
  });
  expect(response.status, await response.clone().text()).toBe(201);
  return ((await response.json()) as { publicationId: string }).publicationId;
}

/** The screen's player says what it holds and what it plays: nothing outside its working hours. */
async function reports(
  player: PairedPlayer,
  displayId: string,
  seq: number,
  holds: string,
  playing: string | null = holds,
): Promise<void> {
  const response = await fetch(`${t.url}/player/heartbeat`, {
    method: 'POST',
    headers: { ...player.headers, 'content-type': 'application/json' },
    body: JSON.stringify({
      schemaVersion: 1,
      seq,
      sentAt: new Date().toISOString(),
      displayId,
      downloadedPublicationId: holds,
      activePublicationId: playing,
      activeItemIndex: playing === null ? null : 0,
      playerState: playing === null ? 'idle' : 'playing',
      staging: null,
      errors: [],
      player: { version: 'test', storagePersisted: null, online: true },
    }),
  });
  expect(response.status, await response.clone().text()).toBe(200);
}

/** Imports the same yard again and publishes it over `map`'s published version. */
async function publishAgain(operator: Operator, map: PublishedWayfindingMap): Promise<string> {
  const versionId = await importWayfindingVersion(operator, map.mapId, wayfindingTestMap());
  const response = await operator.fetch(`/api/wayfinding/maps/${map.mapId}/publish`, {
    method: 'POST',
    json: { versionId, replacesVersionId: map.versionId, confirmation: 'public_and_safe_1' },
  });
  expect(response.status, await response.clone().text()).toBe(200);
  return versionId;
}

describe('the screens that show a map', () => {
  it('counts none for a map no screen has been given', async () => {
    const map = await publishedWayfindingMap(alice, 'Unseen');
    expect(await screensOf(alice, map.mapId)).toEqual({
      current: 0,
      older: 0,
      olderScreens: [],
      screens: [],
    });
  });

  it('counts a screen as current after its push and as older once the map is published again, until the next push', async () => {
    const map = await publishedWayfindingMap(alice, 'Campus');
    const lobby = await pushMapTo(alice, org, map, 'Lobby screen');
    expect(await screensOf(alice, map.mapId)).toEqual({
      current: 1,
      older: 0,
      olderScreens: [],
      screens: ['Lobby screen'],
    });

    await publishAgain(alice, map);
    expect(await screensOf(alice, map.mapId)).toEqual({
      current: 0,
      older: 1,
      olderScreens: [{ id: lobby.displayId, name: 'Lobby screen' }],
      screens: ['Lobby screen'],
    });

    await pushAgain(alice, lobby.playlistId, lobby.displayId);
    expect(await screensOf(alice, map.mapId)).toEqual({
      current: 1,
      older: 0,
      olderScreens: [],
      screens: ['Lobby screen'],
    });
  });

  it('counts a screen once, however often its playlist holds the map or however many times it was pushed', async () => {
    const map = await publishedWayfindingMap(alice, 'Twice');
    const app = await createWayfindingApp(alice, map, { linkId: null });
    const playlistId = await createPlaylist(alice, 'Twice loop', [
      appItem(app.id, 30),
      appItem(app.id, 30),
    ]);
    const display = await createDisplay(alice, org, 'Twice screen');
    await assignPlaylist(alice, display.id, playlistId);
    await pushAgain(alice, playlistId, display.id);
    await pushAgain(alice, playlistId, display.id);
    expect(await screensOf(alice, map.mapId)).toEqual({
      current: 1,
      older: 0,
      olderScreens: [],
      screens: ['Twice screen'],
    });
  });

  it('counts a screen as older when the map is withdrawn, since no version is published then', async () => {
    const map = await publishedWayfindingMap(alice, 'Withdrawn');
    const screen = await pushMapTo(alice, org, map, 'Withdrawn screen');
    const withdrawn = await alice.fetch(`/api/wayfinding/maps/${map.mapId}/withdraw`, {
      method: 'POST',
      json: { versionId: map.versionId },
    });
    expect(withdrawn.status).toBe(200);
    expect(await screensOf(alice, map.mapId)).toEqual({
      current: 0,
      older: 1,
      olderScreens: [{ id: screen.displayId, name: 'Withdrawn screen' }],
      screens: ['Withdrawn screen'],
    });
  });

  it('leaves out a screen whose current publication holds no map, and one given another map', async () => {
    const map = await publishedWayfindingMap(alice, 'Left behind');
    const elsewhere = await publishedWayfindingMap(alice, 'Elsewhere');
    const left = await pushMapTo(alice, org, map, 'Replaced screen');
    const given = await pushMapTo(alice, org, elsewhere, 'Elsewhere screen');
    expect((await screensOf(alice, map.mapId)).current).toBe(1);
    // The screen is given a playlist with no map: what it shows now holds none of this map.
    const image = await readyImage(t, alice, { width: 48, height: 24 });
    const plain = await createPlaylist(alice, 'No map here', [imageItem(image.id, 5)]);
    await assignPlaylist(alice, left.displayId, plain);
    await pushAgain(alice, plain, left.displayId);
    expect(await screensOf(alice, map.mapId)).toEqual({
      current: 0,
      older: 0,
      olderScreens: [],
      screens: [],
    });
    expect(await screensOf(alice, elsewhere.mapId)).toEqual({
      current: 1,
      older: 0,
      olderScreens: [],
      screens: ['Elsewhere screen'],
    });
    expect(given.displayId).not.toBe(left.displayId);
  });

  it('[B28.6] leaves out a screen that was deleted, which keeps its last publication but is in no list and no push', async () => {
    const map = await publishedWayfindingMap(alice, 'Deleted screen');
    const kept = await pushMapTo(alice, org, map, 'Kept screen');
    const gone = await pushMapTo(alice, org, map, 'Deleted screen');
    expect((await screensOf(alice, map.mapId)).current).toBe(2);
    const deleted = await alice.fetch(`/api/displays/${gone.displayId}`, { method: 'DELETE' });
    expect(deleted.status, await deleted.clone().text()).toBe(204);
    expect(await screensOf(alice, map.mapId)).toEqual({
      current: 1,
      older: 0,
      olderScreens: [],
      screens: ['Kept screen'],
    });
    await publishAgain(alice, map);
    expect(await screensOf(alice, map.mapId)).toEqual({
      current: 0,
      older: 1,
      olderScreens: [{ id: kept.displayId, name: 'Kept screen' }],
      screens: ['Kept screen'],
    });
  });

  it('names the older screens by name up to the limit and counts all of them', async () => {
    const map = await publishedWayfindingMap(alice, 'Many');
    const total = WAYFINDING_OLDER_SCREENS_LISTED + 2;
    const names: string[] = [];
    for (let n = 1; n <= total; n += 1) {
      const name = `Screen ${String(n).padStart(2, '0')}`;
      names.push(name);
      await pushMapTo(alice, org, map, name);
    }
    await publishAgain(alice, map);
    const answer = await screensOf(alice, map.mapId);
    expect(answer.older).toBe(total);
    expect(answer.current).toBe(0);
    expect(answer.olderScreens.map((screen) => screen.name)).toEqual(
      names.slice(0, WAYFINDING_OLDER_SCREENS_LISTED),
    );
    expect(answer.screens).toEqual(names);
  });

  it('names every screen that was given the map, whichever version, in the order of the screens page', async () => {
    const map = await publishedWayfindingMap(alice, 'Everywhere');
    await pushMapTo(alice, org, map, 'b older');
    await publishAgain(alice, map);
    // Two screens may have one name, and capitals do not count for the order.
    await pushMapTo(alice, org, map, 'A current');
    await pushMapTo(alice, org, map, 'C twin');
    await pushMapTo(alice, org, map, 'C twin');
    const answer = await screensOf(alice, map.mapId);
    expect([answer.current, answer.older]).toEqual([3, 1]);
    expect(answer.screens).toEqual(['A current', 'b older', 'C twin', 'C twin']);
  });

  it('names a screen that plays the map while newer content waits for it, and does not count it', async () => {
    const map = await publishedWayfindingMap(alice, 'Still playing');
    const late = await pushMapTo(alice, org, map, 'Late screen');
    const player = await pairPlayer(t, alice, late.displayId);
    await reports(player, late.displayId, 1, late.publicationId);
    const given = { current: 1, older: 0, olderScreens: [], screens: ['Late screen'] };
    expect(await screensOf(alice, map.mapId)).toEqual(given);

    const image = await readyImage(t, alice, { width: 48, height: 24 });
    const plain = await createPlaylist(alice, 'Waits for the late screen', [
      imageItem(image.id, 5),
    ]);
    await assignPlaylist(alice, late.displayId, plain);
    const next = await pushAgain(alice, plain, late.displayId);
    const none = { current: 0, older: 0, olderScreens: [] };
    expect(await screensOf(alice, map.mapId)).toEqual({ ...none, screens: ['Late screen'] });
    // Nor is it one of the older ones once another version is published.
    await publishAgain(alice, map);
    expect(await screensOf(alice, map.mapId)).toEqual({ ...none, screens: ['Late screen'] });

    // At rest outside its working hours, it plays the map again when they begin.
    await reports(player, late.displayId, 2, late.publicationId, null);
    expect(await screensOf(alice, map.mapId)).toEqual({ ...none, screens: ['Late screen'] });
    await reports(player, late.displayId, 3, next, late.publicationId);
    expect(await screensOf(alice, map.mapId)).toEqual({ ...none, screens: ['Late screen'] });

    await reports(player, late.displayId, 4, next);
    expect(await screensOf(alice, map.mapId)).toEqual({ ...none, screens: [] });
  });

  it('counts a screen as older that was given an older version and still plays the one before', async () => {
    const map = await publishedWayfindingMap(alice, 'Two behind');
    const screen = await pushMapTo(alice, org, map, 'Two behind screen');
    const player = await pairPlayer(t, alice, screen.displayId);
    await reports(player, screen.displayId, 1, screen.publicationId);
    await pushAgain(alice, screen.playlistId, screen.displayId);
    await publishAgain(alice, map);
    expect(await screensOf(alice, map.mapId)).toEqual({
      current: 0,
      older: 1,
      olderScreens: [{ id: screen.displayId, name: 'Two behind screen' }],
      screens: ['Two behind screen'],
    });
  });

  it('goes on naming it after its player was unpaired, which offline still plays the map, but not once it is deleted', async () => {
    const map = await publishedWayfindingMap(alice, 'Unpaired');
    const screen = await pushMapTo(alice, org, map, 'Unpaired screen');
    const player = await pairPlayer(t, alice, screen.displayId);
    await reports(player, screen.displayId, 1, screen.publicationId);
    const image = await readyImage(t, alice, { width: 48, height: 24 });
    const plain = await createPlaylist(alice, 'After the unpairing', [imageItem(image.id, 5)]);
    await assignPlaylist(alice, screen.displayId, plain);
    await pushAgain(alice, plain, screen.displayId);
    const unpaired = await alice.fetch(ROUTES.displayRevokePlayer(screen.displayId), {
      method: 'POST',
    });
    expect(unpaired.ok, await unpaired.clone().text()).toBe(true);
    expect((await screensOf(alice, map.mapId)).screens).toEqual(['Unpaired screen']);
    const deleted = await alice.fetch(`/api/displays/${screen.displayId}`, { method: 'DELETE' });
    expect(deleted.status, await deleted.clone().text()).toBe(204);
    expect((await screensOf(alice, map.mapId)).screens).toEqual([]);
  });

  it('counts a screen by what it was given, not by the older version that it still plays', async () => {
    const map = await publishedWayfindingMap(alice, 'Plays the one before');
    const screen = await pushMapTo(alice, org, map, 'Behind');
    const player = await pairPlayer(t, alice, screen.displayId);
    await reports(player, screen.displayId, 1, screen.publicationId);
    await publishAgain(alice, map);
    await pushAgain(alice, screen.playlistId, screen.displayId);
    expect(await screensOf(alice, map.mapId)).toEqual({
      current: 1,
      older: 0,
      olderScreens: [],
      screens: ['Behind'],
    });
  });

  it('names more than a hundred screens, none left out', { timeout: 120_000 }, async () => {
    const map = await publishedWayfindingMap(alice, 'On every wall');
    const app = await createWayfindingApp(alice, map, { name: 'Every wall', linkId: null });
    const playlistId = await createPlaylist(alice, 'Every wall loop', [appItem(app.id, 60)]);
    const names = Array.from({ length: 101 }, (_, n) => `Wall ${String(n).padStart(3, '0')}`);
    for (const name of names) {
      const display = await createDisplay(alice, org, name);
      await assignPlaylist(alice, display.id, playlistId);
      await pushAgain(alice, playlistId, display.id);
    }
    const { current, screens } = await screensOf(alice, map.mapId);
    expect(current).toBe(101);
    expect(screens).toEqual(names);
  });

  it('[B28.6] answers another organisation’s map and an id never issued alike, and names only the caller’s own screens', async () => {
    const theirs = await publishedWayfindingMap(bob, 'Theirs');
    await pushMapTo(bob, other, theirs, 'Their screen');
    await publishAgain(bob, theirs);

    const unknown = await alice.fetch(`/api/wayfinding/maps/${randomUUID()}/screens`);
    const foreign = await alice.fetch(`/api/wayfinding/maps/${theirs.mapId}/screens`);
    expect(foreign.status).toBe(404);
    const strip = async (response: Response) => {
      const { requestId: _requestId, ...rest } = (await expectError(response, 'not_found')) as {
        requestId?: string;
      };
      return rest;
    };
    expect(await strip(foreign)).toEqual(await strip(unknown));

    // Bob's own read names his screen only; Alice's screens never appear in it.
    const mine = await publishedWayfindingMap(alice, 'Mine');
    await pushMapTo(alice, org, mine, 'My screen');
    const theirOwn = await screensOf(bob, theirs.mapId);
    expect(theirOwn.older).toBe(1);
    expect(theirOwn.olderScreens.map((screen) => screen.name)).toEqual(['Their screen']);
    expect(theirOwn.screens).toEqual(['Their screen']);
  });

  it('is read with org.read, while wayfinding is switched off too', async () => {
    const map = await publishedWayfindingMap(alice, 'Switch');
    await pushMapTo(alice, org, map, 'Switch screen');
    await switchWayfinding(org, false);
    try {
      expect((await screensOf(alice, map.mapId)).current).toBe(1);
    } finally {
      await switchWayfinding(org, true);
    }
  });
});
