/**
 * Closures of a wayfinding map (step 5.2 of docs/wayfinding-plan.md; threat T29): the list, the
 * add with its limits and its confirmation, the clear, and what the public open answers after
 * each. Roles are in tests/integration/roles-matrix.test.ts, other organisations' ids in
 * tests/integration/cross-org.test.ts, each audit row's transaction in
 * tests/integration/audit-failure.test.ts, and the races in races.integration.test.ts.
 */
import { wayfindingConfirms } from '../../../tests/support/wayfinding-confirms.ts';
import {
  ROUTES,
  WAYFINDING_CLOSURE_MAX_AHEAD_MS,
  WAYFINDING_CLOSURE_MAX_MS,
  WAYFINDING_CLOSURE_MAX_REFS,
  WAYFINDING_CLOSURES_OPEN_PER_MAP_MAX,
  WayfindingClosureDtoSchema,
  WayfindingClosureListResponseSchema,
  WayfindingOpenResponseSchema,
  type WayfindingClosureDto,
  type WayfindingClosureListResponse,
} from '@tinnox/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WAYFINDING_OFF_MESSAGE } from '../src/wayfinding-switch.ts';
import {
  addMember,
  asMigratorIn,
  auditEvents,
  createOrg,
  createWayfindingApp,
  createWayfindingLink,
  createWayfindingMap,
  expectError,
  importWayfindingVersion,
  signIn,
  startTestApp,
  switchWayfinding,
  wayfindingClosureBody,
  type Operator,
  type TestApp,
  type TestOrg,
} from './support.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

let t: TestApp;
let org: TestOrg;
let editor: Operator;
let viewer: Operator;

beforeAll(async () => {
  // MAP_ORIGIN: this environment has a map host, so the public open answers.
  t = await startTestApp({ MAP_ORIGIN: 'https://map.tinnox.example' });
  org = await createOrg('Closures');
  await switchWayfinding(org, true);
  editor = await signIn(t, await addMember(org, 'editor'));
  viewer = await signIn(t, await addMember(org, 'viewer'));
});
afterAll(async () => {
  await t.close();
});

/**
 * An invented hall of two floors: the entrance and the cafe on the ground, the library above,
 * joined by a lift and by stairs, a car park at the end of a driveway, and a hidden office behind a hidden path and a hidden door.
 */
function hall(): unknown {
  const fc = (features: unknown[]) => ({ type: 'FeatureCollection', features });
  const feature = (type: string, coordinates: unknown, properties: object) => ({
    type: 'Feature',
    geometry: { type, coordinates },
    properties: { audience: 'public', ...properties },
  });
  const level = (ref: string, ordinal: number) =>
    feature(
      'Polygon',
      [
        [
          [134.9995, -30.0005],
          [135.0011, -30.0005],
          [135.0011, -29.9995],
          [134.9995, -29.9995],
          [134.9995, -30.0005],
        ],
      ],
      { ref, ordinal, name: ref, short_name: ref, building: null, outdoor: true },
    );
  const place = (ref: string, on: string, kind: string, lon: number, audience = 'public') =>
    feature('Point', [lon, -30.00001], { ref, level: on, kind, name: ref, code: null, audience });
  const path = (ref: string, on: string, from: number, to: number, audience = 'public') =>
    feature(
      'LineString',
      [
        [from, -30],
        [to, -30],
      ],
      {
        ref,
        level: on,
        name: null,
        modes: 'walk',
        step_free: true,
        oneway: 'no',
        max_height_m: null,
        audience,
      },
    );
  const connector = (ref: string, kind: string, lon: number) =>
    feature(
      'MultiPoint',
      [
        [lon, -30],
        [lon, -30],
      ],
      {
        ref,
        kind,
        name: null,
        levels: ['G', '1'],
        modes: 'walk',
        step_free: kind === 'lift',
        direction: 'both',
        max_height_m: null,
      },
    );
  return {
    format: 2,
    levels: fc([level('G', 0), level('1', 1)]),
    buildings: fc([]),
    areas: fc([]),
    places: fc([
      place('entrance', 'G', 'entrance', 135),
      place('cafe', 'G', 'cafe', 135.0004),
      place('Library', '1', 'library', 135.0004),
      place('office', 'G', 'room', 135.0006, 'hidden'),
      feature('Point', [135.0002, -30.00021], {
        ref: 'cars',
        level: 'G',
        kind: 'parking',
        name: 'cars',
        code: null,
      }),
    ]),
    paths: fc([
      path('West', 'G', 135, 135.0002),
      path('east', 'G', 135.0002, 135.0004),
      path('upper', '1', 135.0002, 135.0004),
      path('back', 'G', 135.0004, 135.0006, 'hidden'),
      // For vehicles alone, from the entrance.
      feature(
        'LineString',
        [
          [135, -30],
          [135.0002, -30.0002],
        ],
        {
          ref: 'drive',
          level: 'G',
          name: null,
          modes: 'vehicle',
          step_free: false,
          oneway: 'no',
          max_height_m: null,
        },
      ),
    ]),
    connectors: fc([connector('lift', 'lift', 135.0002), connector('stairs', 'stairs', 135.0002)]),
  };
}

interface Feature {
  readonly type: string;
  readonly geometry: { readonly type: string; readonly coordinates: unknown };
  readonly properties: Readonly<Record<string, unknown>>;
}

interface Hall {
  readonly mapId: string;
  readonly versionId: string;
  readonly linkId: string;
  readonly token: string;
}

const publish = async (mapId: string, replaces: string | null, document = hall()) => {
  const versionId = await importWayfindingVersion(editor, mapId, document);
  const owner = await signIn(t, org);
  const answer = await owner.fetch(ROUTES.wayfindingMapPublish(mapId), {
    method: 'POST',
    json: {
      versionId,
      replacesVersionId: replaces,
      confirmation: 'public_and_safe_1',
      ...(replaces === null ? { confirms: wayfindingConfirms(document) } : {}),
    },
  });
  expect(answer.status).toBe(200);
  return versionId;
};

async function publishedHall(): Promise<Hall> {
  const mapId = await createWayfindingMap(editor, { name: 'Hall' });
  const versionId = await publish(mapId, null);
  const link = await createWayfindingLink(editor, mapId);
  return { mapId, versionId, linkId: link.id, token: link.token };
}

const inMs = (ms: number): string => new Date(Date.now() + ms).toISOString();

/** Sends a closure of the lift for an hour from now unless `changes` say otherwise. */
const add = (h: Pick<Hall, 'mapId' | 'versionId'>, changes: object = {}): Promise<Response> =>
  editor.fetch(ROUTES.wayfindingMapClosures(h.mapId), {
    method: 'POST',
    json: wayfindingClosureBody(h.versionId, {
      pathRefs: [],
      connectorRefs: ['lift'],
      reason: 'lift_out_of_service',
      ...changes,
    }),
  });

async function added(h: Hall, changes: object = {}): Promise<WayfindingClosureDto> {
  const answer = await add(h, changes);
  const body: unknown = await answer.json();
  expect(answer.status, JSON.stringify(body)).toBe(201);
  return WayfindingClosureDtoSchema.parse(body);
}

const clear = (id: string, operator = editor): Promise<Response> =>
  operator.fetch(ROUTES.wayfindingClosureClear(id), { method: 'POST' });

async function list(h: Hall, operator = editor): Promise<WayfindingClosureListResponse> {
  const answer = await operator.fetch(ROUTES.wayfindingMapClosures(h.mapId));
  expect(answer.status).toBe(200);
  return WayfindingClosureListResponseSchema.parse(await answer.json());
}

/** What a visitor's phone gets now. */
async function open(h: Hall) {
  const answer = await fetch(`${t.url}${ROUTES.mapOpen}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: h.token }),
  });
  expect(answer.status).toBe(200);
  const text = await answer.text();
  return {
    bytes: Buffer.byteLength(text),
    body: WayfindingOpenResponseSchema.parse(JSON.parse(text)),
  };
}

async function details(answer: Response): Promise<unknown> {
  return (await expectError(answer, 'validation_failed')).details;
}

/** The newest audit rows of closures, newest first. */
const audited = async () =>
  (await auditEvents(await signIn(t, org), '&category=wayfinding')).filter((row) =>
    row.action.startsWith('wayfinding.closure_'),
  );

let h: Hall;
beforeEach(async () => {
  h = await publishedHall();
});

describe('adding a closure', () => {
  it('sends it to visitors at once, and takes it back at once when it is ended', async () => {
    expect((await open(h)).body.closures).toEqual([]);
    const closure = await added(h, { pathRefs: ['WEST'], confirmsCutOff: true });
    expect(closure).toMatchObject({
      mapId: h.mapId,
      state: 'current',
      // As the published document writes it, whatever the request's letters were.
      pathRefs: ['West'],
      connectorRefs: ['lift'],
      reason: 'lift_out_of_service',
      clearedAt: null,
      clearedBy: null,
    });
    expect((await open(h)).body.closures).toEqual([
      {
        pathRefs: ['West'],
        connectorRefs: ['lift'],
        reason: 'lift_out_of_service',
        endsAt: closure.endsAt,
      },
    ]);
    const ended = await clear(closure.id);
    expect(ended.status).toBe(200);
    expect(WayfindingClosureDtoSchema.parse(await ended.json())).toMatchObject({ state: 'ended' });
    expect((await open(h)).body.closures).toEqual([]);
    // Once: ended is ended.
    await expectError(await clear(closure.id), 'not_found');
  });

  it('[B27.9] refuses what cuts places off until it is confirmed, and says so in the audit row', async () => {
    const refused = await add(h, { confirmsCutOff: false });
    expect(await expectError(refused, 'conflict')).toMatchObject({
      details: [{ path: 'confirmsCutOff', message: 'Confirm this to close anyway.' }],
    });
    expect((await list(h)).items).toEqual([]);
    const before = (await audited()).length;

    const closure = await added(h, { confirmsCutOff: true });
    const rows = await audited();
    expect(rows).toHaveLength(before + 1);
    expect(rows[0]).toMatchObject({
      action: 'wayfinding.closure_add',
      objectType: 'wayfinding_closure',
      objectId: closure.id,
      result: 'success',
    });
    // Ids, counts and codes: the whole detail, so a name or a reference would show here.
    expect(rows[0]?.detail).toEqual({
      mapId: h.mapId,
      versionId: h.versionId,
      paths: 0,
      connectors: 1,
      reason: 'lift_out_of_service',
      startsAt: closure.startsAt,
      endsAt: closure.endsAt,
      cutOff: { walk: 0, stepFree: 1, vehicle: 0 },
      noWayOut: { walk: 0, stepFree: 1, vehicle: 0 },
      confirmed: true,
    });
  });

  it('judges a closure with the paths, too, that are closed already', async () => {
    await added(h, { pathRefs: ['upper'], connectorRefs: [] });
    expect((await audited())[0]?.detail).toMatchObject({ cutOff: { walk: 1 } });
    await added(h, { pathRefs: ['east'], connectorRefs: [] });
    expect((await audited())[0]?.detail).toMatchObject({ cutOff: { walk: 2 } });
  });

  it('counts what it takes from vehicles', async () => {
    await added(h, { pathRefs: ['drive'], connectorRefs: [] });
    expect((await audited())[0]?.detail).toMatchObject({
      cutOff: { walk: 0, stepFree: 0, vehicle: 1 },
      noWayOut: { walk: 0, stepFree: 0, vehicle: 1 },
    });
  });

  it('needs no confirmation for what cuts nothing off, and counts what is closed together', async () => {
    // The stairs alone: the lift still goes up. An empty hall of screens and links starts nowhere.
    const stairs = await added(h, {
      connectorRefs: ['stairs'],
      reason: 'cleaning',
      confirmsCutOff: false,
    });
    expect((await audited())[0]?.detail).toMatchObject({
      cutOff: { walk: 0, stepFree: 0, vehicle: 0 },
      confirmed: false,
    });
    // Then the lift takes the last way up, on foot too.
    await expectError(await add(h, { confirmsCutOff: false }), 'conflict');
    // Not while the stairs are open again: a closure that starts when the first has ended.
    await added(h, {
      connectorRefs: ['stairs'],
      startsAt: stairs.endsAt,
      endsAt: inMs(2 * HOUR),
      confirmsCutOff: false,
    });
    await added(h, { confirmsCutOff: true });
    expect((await audited())[0]?.detail).toMatchObject({ cutOff: { walk: 1, stepFree: 1 } });
  });

  it('asks from where the screens stand and the links start too', async () => {
    await createWayfindingApp(editor, h, { hereRef: 'cafe' });
    const link = await editor.fetch(ROUTES.wayfindingMapLinks(h.mapId), {
      method: 'POST',
      json: { label: 'Library door', startRef: 'Library' },
    });
    expect(link.status).toBe(201);
    expect((await list(h)).startRefs).toEqual(['cafe', 'Library']);
    const { id } = (await link.json()) as { id: string };
    await editor.fetch(ROUTES.wayfindingLinkRevoke(id), { method: 'POST' });
    expect((await list(h)).startRefs).toEqual(['cafe']);
  });

  it.each([
    ['a screen’s place', (on: Hall) => createWayfindingApp(editor, on, { hereRef: 'cafe' })],
    [
      'a link’s start',
      (on: Hall) =>
        editor.fetch(ROUTES.wayfindingMapLinks(on.mapId), {
          method: 'POST',
          json: { label: 'Cafe table', startRef: 'cafe' },
        }),
    ],
  ])('works out the add from %s as well as from the entrance', async (_, stand) => {
    // From the entrance alone, closing the way to the cafe takes one place: the cafe.
    const east = { pathRefs: ['east'], connectorRefs: [] };
    expect((await clear((await added(h, east)).id)).status).toBe(200);
    expect((await audited())[1]?.detail).toMatchObject({ cutOff: { walk: 1 } });
    // Whoever stands in the cafe loses the entrance too.
    await stand(h);
    await added(h, east);
    expect((await audited())[0]?.detail).toMatchObject({ cutOff: { walk: 2 } });
  });

  it('[B27.9] takes only what the published public map holds, a hidden path like one that never was', async () => {
    const answers = [];
    for (const pathRefs of [['back'], ['never-drawn']]) {
      answers.push(await details(await add(h, { pathRefs })));
    }
    const missing = [
      { path: 'pathRefs.0', message: 'This is not on the published map visitors see.' },
    ];
    expect(answers).toEqual([missing, missing]);
    expect(
      await details(await add(h, { pathRefs: ['West'], connectorRefs: ['lift', 'gone'] })),
    ).toEqual([
      { path: 'connectorRefs.1', message: 'This is not on the published map visitors see.' },
    ]);
  });

  it('is refused as stale from a version that is not the published one', async () => {
    const next = await publish(h.mapId, h.versionId);
    await expectError(await add(h), 'stale');
    await added({ ...h, versionId: next });
    // A map with nothing published has nothing to close.
    const bare = await createWayfindingMap(editor, { name: 'Bare' });
    const draft = await importWayfindingVersion(editor, bare, hall());
    await expectError(await add({ mapId: bare, versionId: draft }), 'stale');
  });

  it('holds the times to their limits, by the instant and not by the zone it was written in', async () => {
    const START = 'startsAt';
    const END = 'endsAt';
    const sameInstant = inMs(HOUR);
    const cases: [object, string | null][] = [
      [{ startsAt: inMs(-16 * MINUTE) }, START],
      [{ startsAt: inMs(-14 * MINUTE) }, null],
      [{ startsAt: inMs(WAYFINDING_CLOSURE_MAX_AHEAD_MS + HOUR), endsAt: inMs(181 * DAY) }, START],
      [{ startsAt: sameInstant, endsAt: sameInstant }, END],
      [{ startsAt: inMs(2 * HOUR), endsAt: inMs(HOUR) }, END],
      [{ startsAt: null, endsAt: inMs(-MINUTE) }, END],
      [{ startsAt: inMs(-10 * MINUTE), endsAt: inMs(-MINUTE) }, END],
      [{ startsAt: null, endsAt: inMs(WAYFINDING_CLOSURE_MAX_MS + HOUR) }, END],
      [{ startsAt: null, endsAt: inMs(WAYFINDING_CLOSURE_MAX_MS - HOUR) }, null],
    ];
    for (const [changes, refusedAt] of cases) {
      const answer = await add(h, changes);
      if (refusedAt === null) expect(answer.status, JSON.stringify(changes)).toBe(201);
      else
        expect(await details(answer), JSON.stringify(changes)).toMatchObject([{ path: refusedAt }]);
    }
  });

  it('is sent to visitors only from its start, and shown to members before it', async () => {
    const coming = await added(h, { startsAt: inMs(HOUR), endsAt: inMs(2 * HOUR) });
    expect(coming.state).toBe('coming');
    expect((await open(h)).body.closures).toEqual([]);
    expect((await clear(coming.id)).status).toBe(200);
    expect((await audited())[0]).toMatchObject({
      action: 'wayfinding.closure_clear',
      detail: { mapId: h.mapId, paths: 0, connectors: 1, inForce: false },
    });
  });
});

describe('publishing a version while something is closed', () => {
  /** The hall with its corridor drawn anew: `West` is gone, two other paths lead the same way. */
  const redrawn = (change: (feature: Feature) => Feature[]): unknown => {
    const map = hall() as Record<'paths' | 'connectors', { features: Feature[] }>;
    map.paths.features = map.paths.features.flatMap(change);
    map.connectors.features = map.connectors.features.flatMap(change);
    return map;
  };
  const split = () =>
    redrawn((one) =>
      one.properties['ref'] !== 'West'
        ? [one]
        : [
            [135, 135.0001],
            [135.0001, 135.0002],
          ].map(([from, to], n) => ({
            ...one,
            geometry: {
              type: 'LineString',
              coordinates: [
                [from, -30],
                [to, -30],
              ],
            },
            properties: { ...one.properties, ref: `West-${String(n)}` },
          })),
    );
  /** The publish of a new version, as an Owner sends it. */
  const next = async (document: unknown, more: object = {}, replaces = h.versionId) => {
    const versionId = await importWayfindingVersion(editor, h.mapId, document);
    return { versionId, answer: await send(versionId, replaces, more) };
  };
  const send = async (versionId: string, replaces: string | null, more: object = {}) =>
    (await signIn(t, org)).fetch(ROUTES.wayfindingMapPublish(h.mapId), {
      method: 'POST',
      json: {
        versionId,
        replacesVersionId: replaces,
        confirmation: 'public_and_safe_1',
        ...more,
      },
    });
  const named = (path: string, words: RegExp) => async (answer: Response) => {
    const error = await expectError(answer, 'conflict');
    expect(error.message).toMatch(words);
    return (error.details ?? []).map((detail) => {
      expect(detail.path).toBe(path);
      return /[0-9a-f-]{36}/.exec(detail.message)?.[0];
    });
  };
  const lost = named('reopensClosures', /lacks or draws differently.* Check them and confirm each/);
  const unseen = named('closuresSeen', /^This map has closures you were not shown/);
  const publishRows = async () =>
    (await auditEvents(await signIn(t, org), '&category=wayfinding')).filter(
      (row) => row.action === 'wayfinding.publish' && row.objectId === h.mapId,
    );
  const corridor = { pathRefs: ['West'], connectorRefs: [], reason: 'hazard' };

  it('[B27.9] is refused until the request names every such closure, and the refusal is audited', async () => {
    const now = await added(h, corridor);
    const coming = await added(h, { ...corridor, startsAt: inMs(2 * HOUR), endsAt: inMs(DAY) });
    // Not of these: what it closes is on the new version too, unchanged.
    const lift = await added(h, { connectorRefs: ['lift'] });
    const shown = { closuresSeen: [now.id, coming.id, lift.id] };
    const { versionId, answer } = await next(split(), shown);
    expect((await lost(answer)).sort()).toEqual([now.id, coming.id].sort());
    expect((await publishRows())[0]).toMatchObject({
      result: 'denied',
      detail: { versionId, reason: 'closure_reopened' },
    });
    expect((await open(h)).body.closures).toHaveLength(2);

    // One of the two is not enough, and an id that is nobody's changes nothing.
    const some = { ...shown, reopensClosures: [now.id, '00000000-0000-4000-8000-000000000000'] };
    expect(await lost(await send(versionId, h.versionId, some))).toEqual([coming.id]);
    const both = { ...shown, reopensClosures: [now.id.toUpperCase(), coming.id] };
    expect((await send(versionId, h.versionId, both)).status).toBe(200);
    expect((await publishRows())[0]).toMatchObject({
      result: 'success',
      detail: { versionId, closuresReopened: 2 },
    });
  });

  it('[B27.9] is refused for a closure added after the member opened the publish, whatever it closes', async () => {
    const read = await added(h, { connectorRefs: ['lift'] });
    // The same map again: it opens nothing.
    const { versionId, answer } = await next(hall());
    expect(await unseen(answer)).toEqual([read.id]);
    const since = await added(h, corridor);
    const stale = { closuresSeen: [read.id] };
    expect(await unseen(await send(versionId, h.versionId, stale))).toEqual([since.id]);
    expect((await publishRows())[0]).toMatchObject({
      result: 'denied',
      detail: { versionId, reason: 'closure_unseen' },
    });
    const shown = { closuresSeen: [read.id, since.id] };
    expect((await send(versionId, h.versionId, shown)).status).toBe(200);
    expect((await publishRows())[0]).toMatchObject({ detail: { closuresReopened: 0 } });
  });

  it('[B27.9] asks for a closed path that keeps its reference and only part of its line', async () => {
    // West goes half the way it went, and West-1 the rest: the closure leaves West-1 open.
    const document = JSON.parse(JSON.stringify(split()).replace('"West-0"', '"West"')) as unknown;
    const lift = await added(h, { connectorRefs: ['lift'] });
    // Closed by a colleague after the member opened the dialog.
    const west = await added(h, corridor);
    const { versionId, answer } = await next(document, { closuresSeen: [lift.id] });
    expect(await unseen(answer)).toEqual([west.id]);
    const shown = { closuresSeen: [west.id, lift.id] };
    expect(await lost(await send(versionId, h.versionId, shown))).toEqual([west.id]);
    const ticked = { ...shown, reopensClosures: [west.id] };
    expect((await send(versionId, h.versionId, ticked)).status).toBe(200);
  });

  it('counts a path that is hidden now, and a lift that is gone, as not shown', async () => {
    const west = await added(h, corridor);
    const lift = await added(h, { connectorRefs: ['lift'] });
    const { answer } = await next(
      redrawn((one) => {
        if (one.properties['ref'] === 'lift') return [];
        return one.properties['ref'] === 'West'
          ? [one, { ...one, properties: { ...one.properties, ref: 'way-round' } }].map((path, n) =>
              n === 0
                ? { ...path, properties: { ...path.properties, audience: 'hidden' } }
                : {
                    ...path,
                    geometry: {
                      type: 'LineString',
                      coordinates: [
                        [135, -30],
                        [135.0001, -29.9999],
                        [135.0002, -30],
                      ],
                    },
                  },
            )
          : [one];
      }),
      { closuresSeen: [west.id, lift.id] },
    );
    expect((await lost(answer)).sort()).toEqual([west.id, lift.id].sort());
  });

  it('asks the same of an earlier version published again, and of one after a withdrawal', async () => {
    // The earlier version has West; the one after it only West-0 and West-1.
    const { versionId, answer } = await next(split());
    expect(answer.status).toBe(200);
    const after = await added(
      { ...h, versionId },
      { ...corridor, pathRefs: ['West-0'], confirmsCutOff: true },
    );
    const versions = (await (await editor.fetch(ROUTES.wayfindingMapVersions(h.mapId))).json()) as {
      items: { id: string; publishedAt: string | null }[];
    };
    const publishedAt = versions.items.find((one) => one.id === h.versionId)?.publishedAt;
    const again = { again: { publishedAt }, closuresSeen: [after.id] };
    expect(await lost(await send(h.versionId, versionId, again))).toEqual([after.id]);
    const withdrawn = await editor.fetch(ROUTES.wayfindingMapWithdraw(h.mapId), {
      method: 'POST',
      json: { versionId },
    });
    expect(withdrawn.status).toBe(200);
    expect(await lost(await send(h.versionId, null, again))).toEqual([after.id]);
    const seen = { ...again, reopensClosures: [after.id] };
    expect((await send(h.versionId, null, seen)).status).toBe(200);
  });

  it('asks nothing for a closure that has ended, by its time or by hand', async () => {
    expect((await clear((await added(h, corridor)).id)).status).toBe(200);
    await asMigratorIn(org.orgId, async (client) => {
      await client.query(
        `INSERT INTO wayfinding_closure
           (org_id, map_id, path_refs, connector_refs, reason, starts_at, ends_at, created_by,
            created_at)
         VALUES ($1, $2, '{West}', '{}', 'works', now() - interval '2 hours',
                 now() - interval '1 hour', $3, now() - interval '2 hours')`,
        [org.orgId, h.mapId, org.membershipId],
      );
    });
    expect((await next(split())).answer.status).toBe(200);
  });
});

describe('the ceiling and the size of the public answer', () => {
  it('keeps a map to 50 open closures, all of which one open sends', async () => {
    // The longest references and the most of them, written as the migrator: a map of that many
    // paths is not needed to weigh the answer.
    const refs = Array.from({ length: WAYFINDING_CLOSURE_MAX_REFS }, (_, n) =>
      String(n).padStart(3, '0').padEnd(64, 'x'),
    );
    await asMigratorIn(org.orgId, async (client) => {
      await client.query(
        `INSERT INTO wayfinding_closure
           (org_id, map_id, path_refs, connector_refs, reason, starts_at, ends_at, created_by)
         SELECT $1, $2, $3, '{}', 'lift_out_of_service', now() - interval '1 hour',
                now() + interval '1 day', $4
         FROM generate_series(1, $5)`,
        [org.orgId, h.mapId, refs, org.membershipId, WAYFINDING_CLOSURES_OPEN_PER_MAP_MAX - 1],
      );
    });
    await added(h);
    const answer = await add(h, { connectorRefs: ['stairs'] });
    expect((await expectError(answer, 'conflict')).message).toBe(
      'This map has 50 closures in force or to come. End one first.',
    );
    const { bytes, body } = await open(h);
    expect(body.closures).toHaveLength(WAYFINDING_CLOSURES_OPEN_PER_MAP_MAX);
    expect(bytes).toBeLessThan(1024 * 1024);
    // An ended one makes room.
    const { items } = await list(h);
    expect((await clear(items[0]?.id ?? '')).status).toBe(200);
    await added(h, { connectorRefs: ['stairs'] });
  });
});

describe('the list', () => {
  it('shows what is in force, what is to come and what ended in the last seven days', async () => {
    await asMigratorIn(org.orgId, async (client) => {
      for (const [reason, starts, ends, cleared] of [
        ['works', '-9 days', '-8 days', null],
        ['event', '-9 days', '-6 days', null],
        ['hazard', '-9 days', '9 days', '-8 days'],
        ['cleaning', '-9 days', '9 days', '-1 day'],
      ] as const) {
        await client.query(
          `INSERT INTO wayfinding_closure
             (org_id, map_id, path_refs, connector_refs, reason, starts_at, ends_at, created_by,
              created_at, cleared_at, cleared_by)
           VALUES ($1, $2, '{West}', '{}', $3, now() + $4::interval, now() + $5::interval, $6,
                   now() - interval '9 days', now() + $7::interval,
                   CASE WHEN $7::text IS NULL THEN NULL ELSE $6::uuid END)`,
          [org.orgId, h.mapId, reason, starts, ends, org.membershipId, cleared],
        );
      }
    });
    const coming = await added(h, { startsAt: inMs(HOUR), endsAt: inMs(2 * HOUR) });
    const current = await added(h, { confirmsCutOff: true });
    const { items } = await list(h, viewer);
    expect(items.map(({ state, reason }) => [state, reason])).toEqual([
      ['current', 'lift_out_of_service'],
      ['coming', 'lift_out_of_service'],
      ['ended', 'cleaning'],
      ['ended', 'event'],
    ]);
    expect(items.slice(0, 2).map(({ id }) => id)).toEqual([current.id, coming.id]);
  });
});

describe('ending a closure', () => {
  it('[B27.9] is any Editor’s to do, also while wayfinding is switched off; adding one is not', async () => {
    const closure = await added(h);
    const colleague = await signIn(t, await addMember(org, 'editor'));
    await switchWayfinding(org, false);
    try {
      expect((await expectError(await add(h), 'conflict')).message).toBe(WAYFINDING_OFF_MESSAGE);
      expect((await clear(closure.id, colleague)).status).toBe(200);
    } finally {
      await switchWayfinding(org, true);
    }
    expect((await audited())[0]).toMatchObject({
      action: 'wayfinding.closure_clear',
      objectId: closure.id,
      detail: { mapId: h.mapId, paths: 0, connectors: 1, inForce: true },
    });
  });

  it('answers 404 for one of a deleted map, whose closures nobody lists either', async () => {
    const closure = await added(h);
    expect((await editor.fetch(ROUTES.wayfindingMap(h.mapId), { method: 'DELETE' })).status).toBe(
      204,
    );
    await expectError(await clear(closure.id), 'not_found');
    await expectError(await editor.fetch(ROUTES.wayfindingMapClosures(h.mapId)), 'not_found');
    await expectError(await add(h), 'not_found');
  });
});
