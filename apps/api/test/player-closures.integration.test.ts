/**
 * `GET /player/closures`: what is closed now on the maps a screen was given
 * (docs/wayfinding-kiosk-closures-design.md sections 3, 4 and 8). The credentials every device
 * route refuses are in player.integration.test.ts and abuse.integration.test.ts, the statements'
 * plans in prepared-statements.integration.test.ts, a lost COMMIT in
 * commit-outcome.integration.test.ts.
 */
import { wayfindingConfirms } from '../../../tests/support/wayfinding-confirms.ts';
import { randomUUID } from 'node:crypto';
import { PlayerClosuresResponseSchema, ROUTES } from '@tinnox/contracts';
import { withOrg } from '@tinnox/db/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  appItem,
  asMigratorIn,
  createDisplay,
  createOrg,
  createPlaylist,
  createWayfindingApp,
  createWayfindingMap,
  expectError,
  faultHarness,
  importWayfindingVersion,
  pairPlayer,
  signIn,
  startTestApp,
  switchWayfinding,
  wayfindingClosureBody,
  wayfindingTestMap,
  type Operator,
  type PairedPlayer,
  type TestApp,
  type TestOrg,
} from './support.ts';

const MAP_ORIGIN = 'https://map.tinnox.example';
const HOUR = 60 * 60 * 1000;
const inMs = (ms: number): string => new Date(Date.now() + ms).toISOString();

const faults = faultHarness();
let t: TestApp;
let org: TestOrg;
let alice: Operator;

beforeAll(async () => {
  t = await startTestApp({ MAP_ORIGIN }, 1000, { wrapPool: faults.wrapPool });
  org = await createOrg('Closures on screens');
  await switchWayfinding(org, true);
  alice = await signIn(t, org);
});
afterEach(() => {
  faults.disarmAll();
});
afterAll(async () => {
  await t.close();
});

interface Feature {
  readonly geometry: object;
  readonly properties: Readonly<Record<string, unknown>>;
}

/** wayfindingTestMap with a floor above: a path `Bridge` there, and a lift `Lift-A` up to it. */
function twoFloors(): unknown {
  const map = wayfindingTestMap() as unknown as Record<string, { features: Feature[] }>;
  const add = (layer: string, properties: object, geometry: object = {}) => {
    const like = map[layer === 'connectors' ? 'paths' : layer]?.features[0];
    if (like === undefined) throw new Error(`the test map has no ${layer}`);
    map[layer]?.features.push({
      ...like,
      geometry: { ...like.geometry, ...geometry },
      properties: { ...like.properties, ...properties },
    });
  };
  add('levels', { ref: 'upper', ordinal: 1, name: 'Upper', short_name: 'U' });
  add('paths', { ref: 'Bridge', level: 'upper' });
  map['connectors']?.features.push({
    ...map['paths']?.features[0],
    geometry: {
      type: 'MultiPoint',
      coordinates: [
        [135, -30],
        [135, -30],
      ],
    },
    properties: {
      ref: 'Lift-A',
      kind: 'lift',
      name: null,
      levels: ['ground', 'upper'],
      modes: 'walk',
      step_free: true,
      direction: 'both',
      max_height_m: null,
      audience: 'public',
    },
  });
  return map;
}

interface PublishedMap {
  readonly mapId: string;
  readonly versionId: string;
}

/** Imports the two floors again and publishes them over `replaces`. */
async function publishVersion(
  mapId: string,
  replaces: string | null,
  operator = alice,
): Promise<PublishedMap> {
  const versionId = await importWayfindingVersion(operator, mapId, twoFloors());
  const answer = await operator.fetch(ROUTES.wayfindingMapPublish(mapId), {
    method: 'POST',
    json: {
      versionId,
      replacesVersionId: replaces,
      confirmation: 'public_and_safe_1',
      ...(replaces === null ? { confirms: wayfindingConfirms(twoFloors()) } : {}),
    },
  });
  expect(answer.status, await answer.clone().text()).toBe(200);
  return { mapId, versionId };
}

const publishedMap = async (operator = alice): Promise<PublishedMap> =>
  publishVersion(await createWayfindingMap(operator), null, operator);

interface Screen {
  readonly displayId: string;
  readonly player: PairedPlayer;
}

const pairedScreen = async (operator = alice, owner = org): Promise<Screen> => {
  const { id } = await createDisplay(operator, owner, `Screen ${randomUUID()}`);
  return { displayId: id, player: await pairPlayer(t, operator, id) };
};

/** Pushes a playlist of these maps to the screen, and returns the publication's id. */
async function give(
  { displayId }: Screen,
  maps: readonly PublishedMap[],
  operator = alice,
): Promise<string> {
  const items = [];
  for (const { mapId } of maps) {
    items.push(
      appItem((await createWayfindingApp(operator, { mapId, linkId: '' }, { linkId: null })).id),
    );
  }
  const playlistId = await createPlaylist(operator, 'Maps', items);
  const answer = await operator.fetch(`/api/playlists/${playlistId}/publish`, {
    method: 'POST',
    headers: { 'idempotency-key': randomUUID() },
    json: { displayId },
  });
  expect(answer.status, await answer.clone().text()).toBe(201);
  return ((await answer.json()) as { publicationId: string }).publicationId;
}

/** Closes something on the map's published version: `Lift-A` for an hour from now, unless told. */
async function close(
  { mapId, versionId }: PublishedMap,
  changes: object = {},
  operator = alice,
): Promise<string> {
  const answer = await operator.fetch(ROUTES.wayfindingMapClosures(mapId), {
    method: 'POST',
    json: wayfindingClosureBody(versionId, {
      pathRefs: [],
      connectorRefs: ['Lift-A'],
      reason: 'lift_out_of_service',
      ...changes,
    }),
  });
  expect(answer.status, await answer.clone().text()).toBe(201);
  return ((await answer.json()) as { id: string }).id;
}

let seq = 0;
/** The screen's heartbeat: which publications it says it downloaded and plays. */
async function report(
  { displayId, player }: Screen,
  downloaded: string | null,
  active: string | null,
  status = 200,
): Promise<void> {
  seq += 1;
  const answer = await fetch(`${t.url}${ROUTES.playerHeartbeat}`, {
    method: 'POST',
    headers: { ...player.headers, 'content-type': 'application/json' },
    body: JSON.stringify({
      schemaVersion: 1,
      seq,
      sentAt: new Date().toISOString(),
      displayId,
      downloadedPublicationId: downloaded,
      activePublicationId: active,
      activeItemIndex: active === null ? null : 0,
      playerState: active === null ? 'idle' : 'playing',
      staging: null,
      errors: [],
      player: { version: 'test', storagePersisted: null, online: true },
    }),
  });
  expect(answer.status, await answer.text()).toBe(status);
}

const ask = ({ player }: Pick<Screen, 'player'>): Promise<Response> =>
  fetch(`${t.url}${ROUTES.playerClosures}`, { headers: player.headers });

/** The first read of a question, which finds the maps and counts what is closed on them. */
const isGivenMaps = (sql: string): boolean => sql.includes('dd.downloaded_publication_id');

/** The maps of a 200, in the order they came. */
async function closed(screen: Pick<Screen, 'player'>) {
  const answer = await ask(screen);
  const text = await answer.text();
  expect(answer.status, text).toBe(200);
  return PlayerClosuresResponseSchema.parse(JSON.parse(text)).maps;
}

/** Moves a closure's start or end to so many seconds from now, by the database's clock. */
const move = (id: string, column: 'starts_at' | 'ends_at', seconds: number) =>
  asMigratorIn(org.orgId, (client) =>
    client.query(
      `UPDATE wayfinding_closure SET ${column} = now() + make_interval(secs => $2) WHERE id = $1`,
      [id, seconds],
    ),
  );

interface Refs {
  readonly paths?: readonly string[];
  readonly connectors?: readonly string[];
}

/** Closures as rows, whether the map has what they name or not. */
const fill = ({ mapId }: PublishedMap, closures: readonly Refs[]) =>
  asMigratorIn(org.orgId, async (client) => {
    for (const { paths = [], connectors = [] } of closures) {
      await client.query(
        `INSERT INTO wayfinding_closure
           (org_id, map_id, path_refs, connector_refs, reason, starts_at, ends_at, created_by)
         VALUES ($1, $2, $3, $4, 'works', now() - interval '1 hour',
                 now() + interval '1 day', $5)`,
        [org.orgId, mapId, paths, connectors, org.membershipId],
      );
    }
  });

describe('GET /player/closures', () => {
  it('[B28.7] tells a screen what is closed on the map it was given, and nothing else of the closure', async () => {
    const screen = await pairedScreen();
    expect(await closed(screen)).toEqual([]);
    const map = await publishedMap();
    await give(screen, [map]);
    const open = { assetId: map.versionId, kept: true, paths: [], connectors: [] };
    expect(await closed(screen)).toEqual([open]);
    await close(map, { pathRefs: ['Bridge', 'corridor'] });
    const answer = await ask(screen);
    expect(answer.headers.get('cache-control')).toBe('no-store');
    // The whole body, letter for letter: a name, a reason, a time or another id would show here.
    expect(await answer.text()).toBe(
      `{"maps":[{"assetId":"${map.versionId}","kept":true,"paths":["Bridge","corridor"],"connectors":["Lift-A"]}]}`,
    );
  });

  it('[B28.7] names a closure from its start to its end by the database’s clock, and not after it was ended', async () => {
    const screen = await pairedScreen();
    const map = await publishedMap();
    await give(screen, [map]);
    const id = await close(map, { startsAt: inMs(HOUR), endsAt: inMs(2 * HOUR) });
    const connectors = async () => (await closed(screen)).flatMap((one) => one.connectors);
    await move(id, 'starts_at', 3);
    expect(await connectors()).toEqual([]);
    await move(id, 'starts_at', 0);
    expect(await connectors()).toEqual(['Lift-A']);
    await move(id, 'ends_at', 3);
    expect(await connectors()).toEqual(['Lift-A']);
    // An API whose clock is a day ahead says the same.
    const ahead = await startTestApp({ MAP_ORIGIN });
    try {
      ahead.advanceClock(24 * HOUR);
      const answer = await fetch(`${ahead.url}${ROUTES.playerClosures}`, {
        headers: screen.player.headers,
      });
      expect(await answer.json()).toMatchObject({ maps: [{ connectors: ['Lift-A'] }] });
    } finally {
      await ahead.close();
    }
    await move(id, 'starts_at', -HOUR / 1000);
    await move(id, 'ends_at', 0);
    expect(await connectors()).toEqual([]);

    const now = await close(map);
    expect(await connectors()).toEqual(['Lift-A']);
    const ended = await alice.fetch(ROUTES.wayfindingClosureClear(now), { method: 'POST' });
    expect(ended.status).toBe(200);
    expect(await connectors()).toEqual([]);
  });

  it('[B28.7] names each reference of all closures of a map once, the same bytes for the same state', async () => {
    const screen = await pairedScreen();
    const map = await publishedMap();
    await give(screen, [map]);
    await close(map, { pathRefs: ['corridor'] });
    const second = await close(map, { pathRefs: ['Bridge', 'corridor'], connectorRefs: [] });
    const text = async () => (await ask(screen)).text();
    const both = await text();
    expect(JSON.parse(both)).toMatchObject({
      maps: [{ paths: ['Bridge', 'corridor'], connectors: ['Lift-A'] }],
    });
    await alice.fetch(ROUTES.wayfindingClosureClear(second), { method: 'POST' });
    expect(await closed(screen)).toMatchObject([{ paths: ['corridor'], connectors: ['Lift-A'] }]);
    await close(map, { pathRefs: ['Bridge'] });
    expect(await text()).toBe(both);
    // A version before this one wrote it in capitals: the same path (wayfindingRefKey).
    await fill(map, [{ paths: ['BRIDGE'] }]);
    expect((await closed(screen))[0]?.paths.map((ref) => ref.toLowerCase())).toEqual([
      'bridge',
      'corridor',
    ]);

    // Enough references that they would not come in one order by chance, closed again the other
    // way round.
    const many = Array.from({ length: 200 }, (_, n) => `ref-${String(n)}`);
    const again = async (refs: readonly string[]) => {
      await asMigratorIn(org.orgId, (client) =>
        client.query(
          `UPDATE wayfinding_closure SET ends_at = now()
           WHERE map_id = $1 AND cleared_at IS NULL`,
          [map.mapId],
        ),
      );
      await fill(map, [{ paths: refs }, { connectors: refs }]);
      return text();
    };
    const first = await again(many);
    const [all] = PlayerClosuresResponseSchema.parse(JSON.parse(first)).maps;
    expect([all?.paths.length, all?.connectors.length]).toEqual([200, 200]);
    expect(await again(many.toReversed())).toBe(first);
  });

  it('[B28.7] tells each screen of its own maps only, in one organisation and in two', async () => {
    const theirs = await createOrg('Closures on screens, a neighbour');
    await switchWayfinding(theirs, true);
    const bob = await signIn(t, theirs);
    const [mine, beside, neighbour] = [
      await pairedScreen(),
      await pairedScreen(),
      await pairedScreen(bob, theirs),
    ];
    const [mineMap, besideMap, neighbourMap] = [
      await publishedMap(),
      await publishedMap(),
      await publishedMap(bob),
    ];
    const publication = await give(mine, [mineMap]);
    const besidePublication = await give(beside, [besideMap]);
    const neighbourPublication = await give(neighbour, [neighbourMap], bob);
    await close(mineMap, { pathRefs: ['corridor'], connectorRefs: [] });
    await close(neighbourMap, {}, bob);
    const answers = [
      [mine, { assetId: mineMap.versionId, kept: true, paths: ['corridor'], connectors: [] }],
      [beside, { assetId: besideMap.versionId, kept: true, paths: [], connectors: [] }],
      [
        neighbour,
        { assetId: neighbourMap.versionId, kept: true, paths: [], connectors: ['Lift-A'] },
      ],
    ] as const;
    for (const [screen, answer] of answers) expect(await closed(screen)).toEqual([answer]);

    // A report that names another screen's publication is refused, and brings its map no nearer.
    await report(beside, publication, publication, 409);
    await report(neighbour, publication, null, 409);
    await report(mine, besidePublication, neighbourPublication, 409);
    for (const [screen, answer] of answers) expect(await closed(screen)).toEqual([answer]);
  });

  it('[B28.7] refuses a credential that was revoked', async () => {
    const screen = await pairedScreen();
    await give(screen, [await publishedMap()]);
    expect(await closed(screen)).toHaveLength(1);
    const revoked = await alice.fetch(ROUTES.displayRevokePlayer(screen.displayId), {
      method: 'POST',
    });
    expect(revoked.status).toBe(200);
    await expectError(await ask(screen), 'device_revoked');
  });

  it('[B28.7] answers a credential 20 times a minute, and another screen of the organisation still', async () => {
    const [screen, other] = [await pairedScreen(), await pairedScreen()];
    const limited = await startTestApp({ MAP_ORIGIN }, 1);
    try {
      const again = ({ player }: Screen) =>
        fetch(`${limited.url}${ROUTES.playerClosures}`, { headers: player.headers });
      for (let n = 0; n < 20; n += 1) expect((await again(screen)).status).toBe(200);
      const refused = await again(screen);
      await expectError(refused, 'rate_limited');
      expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
      expect((await again(other)).status).toBe(200);
    } finally {
      await limited.close();
    }
  });

  it('[B28.7] works at two questions of one organisation at once and at four in all, and says when to ask again', async () => {
    const neighbours = await Promise.all(
      ['Closures next door', 'Closures across the road'].map(async (name) => {
        const own = await createOrg(name);
        return pairedScreen(await signIn(t, own), own);
      }),
    );
    const own = [await pairedScreen(), await pairedScreen(), await pairedScreen()] as const;
    const [next, across] = neighbours;
    if (next === undefined || across === undefined) throw new Error('expected two neighbours');
    /** A question whose read waits until the test lets it go on. */
    const waiting = async (screen: Screen) => {
      const read = faults.hold(isGivenMaps);
      const answer = ask(screen);
      await read.reached;
      return { answer, release: () => read.release() };
    };
    const refused = async (screen: Screen) => {
      const answer = await ask(screen);
      await expectError(answer, 'rate_limited');
      expect(answer.headers.get('retry-after')).toBe('2');
    };
    const held = [await waiting(own[0]), await waiting(own[1])];
    await refused(own[2]);
    await refused(own[0]);
    // The neighbours are answered, until four are being worked at.
    expect(await closed(next)).toEqual([]);
    held.push(await waiting(next), await waiting(next));
    await refused(across);
    for (const { release } of held) release();
    for (const { answer } of held) expect((await answer).status).toBe(200);
    // Each gave its place back, and so does one that fails.
    for (let n = 0; n < 3; n += 1) {
      const fault = faults.arm({ mode: 'statement-timeout', at: isGivenMaps });
      await expectError(await ask(own[0]), 'internal_error');
      await fault.delivered;
    }
    for (const screen of [...own, next, across]) expect(await closed(screen)).toEqual([]);
  });

  it('[B28.7] answers no HEAD, which would be counted apart from the questions', async () => {
    const screen = await pairedScreen();
    for (const path of [ROUTES.playerClosures, '/player/no-such-route']) {
      const answer = await fetch(`${t.url}${path}`, {
        method: 'HEAD',
        headers: screen.player.headers,
      });
      expect(answer.status, path).toBe(404);
    }
  });

  it('writes nothing: no audit row, and nothing on what the screen shows', async () => {
    const screen = await pairedScreen();
    const map = await publishedMap();
    await give(screen, [map]);
    await close(map);
    const state = () =>
      withOrg(t.pool, org.orgId, async (tx) => {
        const { rows } = await tx.query(
          `SELECT dd.*, dd.xmin::text, (SELECT count(*) FROM audit_event) AS audited
           FROM display_delivery dd WHERE dd.display_id = $1`,
          [screen.displayId],
        );
        return rows;
      });
    const before = await state();
    expect(before).toHaveLength(1);
    expect(await closed(screen)).toHaveLength(1);
    expect(await state()).toEqual(before);
  });

  describe('goes by the publications the screen was given and those it reports', () => {
    it('[B28.7] sends the maps of the one playing, the one downloaded and the one last pushed, each version once', async () => {
      const screen = await pairedScreen();
      const [playing, downloaded, pushed, both] = [
        await publishedMap(),
        await publishedMap(),
        await publishedMap(),
        await publishedMap(),
      ];
      const ids = async () => (await closed(screen)).map(({ assetId }) => assetId);
      const first = await give(screen, [playing, both]);
      await report(screen, first, first);
      expect(await ids()).toEqual([playing.versionId, both.versionId]);
      // Downloaded, while the main zone still plays the one before.
      const second = await give(screen, [both, downloaded]);
      await report(screen, second, first);
      // A newer push, which the screen fails to download or never installs.
      await give(screen, [pushed, both]);
      expect(await ids()).toEqual([
        playing.versionId,
        both.versionId,
        downloaded.versionId,
        pushed.versionId,
      ]);
      // Nothing playing: a main zone with nothing due, or a page that has just started.
      await report(screen, second, null);
      expect(await ids()).toEqual([both.versionId, downloaded.versionId, pushed.versionId]);
      await report(screen, null, null);
      expect(await ids()).toEqual([pushed.versionId, both.versionId]);
    });

    it('[B28.7] sends both versions of one map, with the same closures, and says which is the published one', async () => {
      const screen = await pairedScreen();
      const old = await publishedMap();
      const first = await give(screen, [old]);
      await report(screen, first, first);
      const now = await publishVersion(old.mapId, old.versionId);
      await give(screen, [now]);
      await close(now);
      const same = { paths: [], connectors: ['Lift-A'] };
      expect(await closed(screen)).toEqual([
        { assetId: old.versionId, kept: false, ...same },
        { assetId: now.versionId, kept: true, ...same },
      ]);
    });

    it('reads the closures of a map once, however many of its versions the screen was given', async () => {
      const [one, three] = [await pairedScreen(), await pairedScreen()];
      const first = await publishedMap();
      const playing = await give(three, [first]);
      await report(three, playing, playing);
      const second = await publishVersion(first.mapId, first.versionId);
      await report(three, await give(three, [second]), playing);
      const third = await publishVersion(first.mapId, second.versionId);
      await give(three, [third]);
      await give(one, [third]);
      await close(third);
      let statement = '';
      faults.hold((sql) => {
        if (statement === '' && isGivenMaps(sql)) statement = sql;
        return false;
      });
      expect(await closed(one)).toHaveLength(1);
      expect(await closed(three)).toHaveLength(3);
      /** How often the plan went to the closures when it was really run. */
      const reads = ({ displayId }: Screen) =>
        withOrg(t.pool, org.orgId, async (tx) => {
          const { rows } = await tx.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${statement}`, [
            displayId,
          ]);
          let loops = 0;
          JSON.stringify(rows, (_, node: Record<string, unknown> | null) => {
            if (node?.['Relation Name'] === 'wayfinding_closure') {
              loops += Number(node['Actual Loops']);
            }
            return node;
          });
          return loops;
        });
      expect(await reads(one)).toBeGreaterThan(0);
      expect(await reads(three)).toBe(await reads(one));
    });
  });

  describe('says whether a closure of today can name what is on the map', () => {
    const kept = async (screen: Screen) => (await closed(screen)).map((one) => one.kept);
    const withdraw = ({ mapId, versionId }: PublishedMap) =>
      alice.fetch(ROUTES.wayfindingMapWithdraw(mapId), { method: 'POST', json: { versionId } });

    it('[B28.7] not while the map is withdrawn or wayfinding is off, and still names what is closed', async () => {
      const screen = await pairedScreen();
      const map = await publishedMap();
      await give(screen, [map]);
      await close(map);
      expect(await kept(screen)).toEqual([true]);
      await switchWayfinding(org, false);
      try {
        expect(await closed(screen)).toMatchObject([{ kept: false, connectors: ['Lift-A'] }]);
      } finally {
        await switchWayfinding(org, true);
      }
      expect(await kept(screen)).toEqual([true]);
      expect((await withdraw(map)).status).toBe(200);
      expect(await closed(screen)).toMatchObject([{ kept: false, connectors: ['Lift-A'] }]);
    });

    it('[B28.7] not once the map is deleted: what was closed then stays closed to its end, and a planned closure never starts', async () => {
      const screen = await pairedScreen();
      const map = await publishedMap();
      await give(screen, [map]);
      const running = await close(map);
      const planned = await close(map, {
        pathRefs: ['corridor'],
        connectorRefs: [],
        startsAt: inMs(HOUR),
        endsAt: inMs(2 * HOUR),
      });
      const deleted = await alice.fetch(ROUTES.wayfindingMap(map.mapId), { method: 'DELETE' });
      expect(deleted.status).toBe(204);
      const left = [{ kept: false, paths: [], connectors: ['Lift-A'] }];
      expect(await closed(screen)).toMatchObject(left);
      await move(planned, 'starts_at', 0);
      expect(await closed(screen)).toMatchObject(left);
      // To the microsecond: one that starts as the map is deleted had started, one after it not.
      const startAtDeletionPlus = (microseconds: number) =>
        asMigratorIn(org.orgId, (client) =>
          client.query(
            `UPDATE wayfinding_closure c SET starts_at = m.deleted_at + $2 * interval '1 microsecond'
             FROM wayfinding_map m WHERE c.id = $1 AND m.id = c.map_id`,
            [planned, microseconds],
          ),
        );
      await startAtDeletionPlus(0);
      expect(await closed(screen)).toMatchObject([{ paths: ['corridor'] }]);
      await startAtDeletionPlus(1);
      expect(await closed(screen)).toMatchObject(left);
      await move(running, 'starts_at', -HOUR / 1000);
      expect(await closed(screen)).toMatchObject(left);
      await move(running, 'ends_at', 0);
      expect(await closed(screen)).toMatchObject([{ kept: false, paths: [], connectors: [] }]);
    });

    it('[B28.7] not once the map is deleted: what was closed while the deletion waited for the map stays closed too', async () => {
      const screen = await pairedScreen();
      const map = await publishedMap();
      await give(screen, [map]);
      const lock = faults.hold((sql) => /FROM wayfinding_map\s.*FOR UPDATE/s.test(sql));
      const deleting = alice.fetch(ROUTES.wayfindingMap(map.mapId), { method: 'DELETE' });
      await lock.reached;
      await close(map);
      const planned = await close(map, {
        pathRefs: ['corridor'],
        connectorRefs: [],
        startsAt: inMs(HOUR),
        endsAt: inMs(2 * HOUR),
      });
      lock.release();
      expect((await deleting).status).toBe(204);
      const left = [{ kept: false, paths: [], connectors: ['Lift-A'] }];
      expect(await closed(screen)).toMatchObject(left);
      await move(planned, 'starts_at', 0);
      expect(await closed(screen)).toMatchObject(left);
    });
  });

  describe('keeps the answer under its ceiling', () => {
    /** References as long as they may be, `count` of them from the number `from` on. */
    const longRefs = (from: number, count: number): string[] =>
      Array.from({ length: count }, (_, n) => String(from + n).padEnd(64, 'x'));

    /**
     * 50 closures of 200 references, half of them connectors, and half of those named as a path
     * is, which is another reference: about 670 KB.
     */
    const full = Array.from({ length: 50 }, (_, n) => ({
      paths: longRefs(1000 + n * 200, 100),
      connectors: longRefs(1050 + n * 200, 100),
    }));
    const fullMap = async (): Promise<PublishedMap> => {
      const map = await publishedMap();
      await fill(map, full);
      return map;
    };
    /** The versions in the answer, whose body must be under 1.5 MB. */
    const sent = async (screen: Screen) => {
      const text = await (await ask(screen)).text();
      const { maps } = PlayerClosuresResponseSchema.parse(JSON.parse(text));
      return { bytes: Buffer.byteLength(text), ids: maps.map(({ assetId }) => assetId), maps };
    };

    it('[B28.7] leaves out a map that does not fit and only that one, and starts with what plays', async () => {
      const screen = await pairedScreen();
      const [a, b, c, small] = [
        await fullMap(),
        await fullMap(),
        await fullMap(),
        await publishedMap(),
      ];
      // As many closures as a full map has, all of the same paths: 13 KB in the answer.
      await fill(
        small,
        full.map(() => ({ paths: longRefs(1000, 200) })),
      );
      const playing = await give(screen, [a]);
      await report(screen, playing, playing);
      const downloaded = await give(screen, [b]);
      await report(screen, downloaded, playing);
      const pushed = await give(screen, [c, small]);
      const before = await sent(screen);
      expect(before.ids).toEqual([a.versionId, b.versionId, small.versionId]);
      expect(before.maps.map((map) => [map.paths.length, map.connectors.length])).toEqual([
        [5_000, 5_000],
        [5_000, 5_000],
        [200, 0],
      ]);
      expect(before.bytes).toBeLessThanOrEqual(1_500_000);

      await report(screen, pushed, pushed);
      expect((await sent(screen)).ids).toEqual([c.versionId, small.versionId]);
      await report(screen, downloaded, pushed);
      expect((await sent(screen)).ids).toEqual([c.versionId, small.versionId, b.versionId]);
    }, 60_000);

    it('[B28.7] fills it to the last reference that fits', async () => {
      const screen = await pairedScreen();
      const [a, b, last] = [await fullMap(), await fullMap(), await publishedMap()];
      await fill(last, [{ paths: longRefs(1000, 1) }]);
      await give(screen, [a, b, last]);
      const { bytes, ids } = await sent(screen);
      expect(ids).toHaveLength(3);
      // One more reference is 67 bytes: 64 letters, two quotes and a comma.
      const more = Math.floor((1_500_000 - bytes) / 67);
      const refs = longRefs(2000, more);
      const closures = Array.from({ length: Math.ceil(more / 200) }, (_, n) => ({
        paths: refs.slice(n * 200, (n + 1) * 200),
      }));
      await fill(last, closures);
      const filled = await sent(screen);
      expect(filled.ids).toHaveLength(3);
      expect(filled.bytes).toBe(bytes + more * 67);
      // The same references again, in capitals: they are sent once, and take their room once.
      await fill(last, [{ paths: refs.slice(0, 200).map((ref) => ref.toUpperCase()) }]);
      const twice = await sent(screen);
      expect([twice.ids, twice.bytes]).toEqual([filled.ids, filled.bytes]);
      await fill(last, [{ paths: longRefs(9000, 1) }]);
      expect((await sent(screen)).ids).toEqual([a.versionId, b.versionId]);
    }, 60_000);
  });
});
