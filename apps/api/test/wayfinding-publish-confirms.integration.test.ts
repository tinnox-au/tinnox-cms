/**
 * What a publish has to confirm by name (CMS-224 step 2b; DEC-63;
 * docs/wayfinding-map-drawing-design.md, "What the server refuses"), sent to the route without the
 * portal: ways newly free of steps, emergency places that change or have every way closed for a
 * time, those nobody can walk to, what the list was worked out against, the races with closures,
 * and how many are taken in a minute. What counts as each is in
 * packages/domain/src/wayfinding-publish-review.test.ts.
 */
import { randomUUID } from 'node:crypto';
import {
  ROUTES,
  WAYFINDING_PUBLISHES_PER_MINUTE,
  WayfindingVersionListResponseSchema,
  type WayfindingMapV2,
  type WayfindingPlaceKindV2,
  type WayfindingPublishConfirms,
} from '@tinnox/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  crowdedHall,
  FRONT,
  hall,
  LIBRARY,
  pathV2,
  placeV2,
  POOL,
  SHOP,
} from '@tinnox/domain/testing';
import { wayfindingConfirms } from '../../../tests/support/wayfinding-confirms.ts';
import {
  asMigratorIn,
  auditEvents,
  createOrg,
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

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

let t: TestApp;
let org: TestOrg;
let owner: Operator;
let mapId: string;
/** The version visitors see: hall(). */
let first: string;

beforeAll(async () => {
  t = await startTestApp();
  org = await createOrg('Publish confirmations');
  await switchWayfinding(org, true);
  owner = await signIn(t, org);
});
afterAll(async () => {
  await t.close();
});

const NOTHING = {
  walks: [],
  walksWithoutRef: 0,
  connectors: [],
  emergency: [],
  closedOff: [],
} as const;

const importOf = (map: WayfindingMapV2) => importWayfindingVersion(owner, mapId, map);
const send = (versionId: string, replaces: string | null, more: object = {}) =>
  owner.fetch(ROUTES.wayfindingMapPublish(mapId), {
    method: 'POST',
    json: {
      versionId,
      replacesVersionId: replaces,
      confirmation: 'public_and_safe_1',
      ...more,
    },
  });
const withdraw = async (versionId: string) => {
  const answer = await owner.fetch(ROUTES.wayfindingMapWithdraw(mapId), {
    method: 'POST',
    json: { versionId },
  });
  expect(answer.status).toBe(200);
};
/** What the versions list says of a version's last publish: what the portal sends as `compared`. */
async function seen(
  versionId: string,
): Promise<NonNullable<WayfindingPublishConfirms['compared']>> {
  const answer = await owner.fetch(ROUTES.wayfindingMapVersions(mapId));
  const { items } = WayfindingVersionListResponseSchema.parse(await answer.json());
  const publishedAt = items.find(({ id }) => id === versionId)?.publishedAt;
  if (publishedAt === null || publishedAt === undefined) throw new Error('never published');
  return { versionId, publishedAt };
}
const confirms = async (lists: Partial<WayfindingPublishConfirms> = {}, of = first) => ({
  confirms: { compared: await seen(of), ...NOTHING, ...lists },
});
const publishRows = async () =>
  (await auditEvents(owner, '&category=wayfinding')).filter(
    (row) => row.action === 'wayfinding.publish' && row.objectId === mapId,
  );
/** That the publish was refused for `reason`, with its denied row; answers what it names. */
async function refusedFor(answer: Response, reason: string) {
  const error = await expectError(answer, reason === 'stale' ? 'stale' : 'conflict');
  expect((await publishRows())[0]).toMatchObject({ result: 'denied', detail: { reason } });
  return { message: error.message, details: error.details ?? [] };
}
/** Imports `map` over the published version, and sends it. */
const next = async (map: WayfindingMapV2, more: object = {}) => {
  const versionId = await importOf(map);
  return { versionId, answer: await send(versionId, first, more) };
};

beforeEach(async () => {
  mapId = await createWayfindingMap(owner, { name: 'Hall' });
  first = await importOf(hall());
  const answer = await send(first, null, { confirms: wayfindingConfirms(hall()) });
  expect(answer.status, await answer.clone().text()).toBe(200);
});

describe('ways newly free of steps', () => {
  it('asks nothing for the same map again, also of a page that sends no list', async () => {
    expect((await next(hall())).answer.status).toBe(200);
  });

  it('[B27.10] refuses each until it is named, and tells an old page to load again', async () => {
    const map = hall({
      also: [
        pathV2(
          'g',
          [
            [0, 0],
            [0, -20],
          ],
          { ref: 'yard' },
        ),
      ],
    });
    const { versionId, answer } = await next(map);
    const old = await refusedFor(answer, 'step_free_unconfirmed');
    expect(old.message).toMatch(/^1 way is newly marked .* Load the page again/);
    expect(old.details).toEqual([
      { path: 'confirms.walks', message: 'The walk "yard" is newly free of steps.' },
    ]);
    const without = await refusedFor(
      await send(versionId, first, await confirms({ walks: ['direct'] })),
      'step_free_unconfirmed',
    );
    expect(without.message).not.toMatch(/Load the page again/);
    const named = await confirms({ walks: ['YARD'] });
    expect((await send(versionId, first, named)).status).toBe(200);
  });

  it('[B27.10] counts the walks without a reference, and names a lift', async () => {
    const map = hall({
      also: [
        pathV2('g', [
          [0, 0],
          [0, -20],
        ]),
      ],
    });
    map.connectors.features.forEach((one) => {
      if (one.properties.ref === 'lift') one.properties.direction = 'forward';
    });
    const { versionId, answer } = await next(map, await confirms({ connectors: ['lift'] }));
    expect((await refusedFor(answer, 'step_free_unconfirmed')).details).toEqual([
      expect.objectContaining({ path: 'confirms.walksWithoutRef' }),
    ]);
    const counted = await confirms({ walksWithoutRef: 1 });
    expect(
      (await refusedFor(await send(versionId, first, counted), 'step_free_unconfirmed')).details,
    ).toEqual([expect.objectContaining({ path: 'confirms.connectors' })]);
    // The lift goes up alone now, so the library has no way without steps to the pool.
    const lists = { walksWithoutRef: 1, connectors: ['lift'] };
    await refusedFor(await send(versionId, first, await confirms(lists)), 'emergency_unconfirmed');
    const both = await confirms({ ...lists, emergency: ['pool'] });
    expect((await send(versionId, first, both)).status).toBe(200);
  });

  it('[B27.10] refuses a count of walks without a reference that is short of them all', async () => {
    const [one, two] = [0, 40].map((east) =>
      pathV2('g', [
        [east, 0],
        [east, -20],
      ]),
    );
    const { versionId, answer } = await next(
      hall({ also: [one!, two!] }),
      await confirms({ walksWithoutRef: 1 }),
    );
    expect((await refusedFor(answer, 'step_free_unconfirmed')).message).toMatch(/^2 ways are/);
    const both = await confirms({ walksWithoutRef: 2 });
    expect((await send(versionId, first, both)).status).toBe(200);
  });

  it('names 50 of them and gives the total', async () => {
    const also = Array.from({ length: 60 }, (_, n) =>
      pathV2(
        'g',
        [
          [-45, 2 * n - 45],
          [-20, 2 * n - 45],
        ],
        { ref: `new-${String(n)}` },
      ),
    );
    const { answer } = await next(hall({ also }));
    const { message, details } = await refusedFor(answer, 'step_free_unconfirmed');
    expect(message).toMatch(/^60 ways are/);
    expect(details).toHaveLength(50);
  });
});

describe('emergency places', () => {
  it('[B27.10] refuses a change of the way there until it is named in either list', async () => {
    const { versionId, answer } = await next(hall({ without: ['direct'] }), await confirms());
    expect((await refusedFor(answer, 'emergency_unconfirmed')).details).toEqual([
      { path: 'confirms.emergency', message: '"Pool": it changes, or a way to it does.' },
    ]);
    const named = await confirms({ emergency: ['pool'] });
    expect((await send(versionId, first, named)).status).toBe(200);
  });

  it('[B27.10] refuses one nobody can walk to whatever was confirmed: its way lost, or never drawn', async () => {
    const all = await confirms({ emergency: ['pool'] });
    const stub = pathV2(
      'g',
      [
        [85, 0],
        [90, 0],
      ],
      { ref: 'stub', step_free: false },
    );
    const { answer } = await next(hall({ without: ['end'], also: [stub] }), all);
    expect((await refusedFor(answer, 'emergency_no_way')).details).toEqual([
      { path: 'emergency', message: '"Pool": Draw the way again, or hide this place.' },
    ]);
    const far = pathV2(
      'g',
      [
        [150, 0],
        [160, 0],
      ],
      { ref: 'far', step_free: false },
    );
    const added = await next(
      hall({
        places: [FRONT, SHOP, LIBRARY, POOL, placeV2('gym', 'g', 'aed', 'Gym', [160, 1])],
        also: [far],
      }),
      await confirms({ emergency: ['gym'] }),
    );
    expect((await refusedFor(added.answer, 'emergency_no_way')).details).toEqual([
      {
        path: 'emergency',
        message: '"Gym": No walk leads to this place yet. Draw one, or keep the place hidden.',
      },
    ]);
  });

  it('allows the first publish of ways and no entrance, once its lists are named', async () => {
    mapId = await createWayfindingMap(owner, { name: 'No entrance' });
    const map = hall({ places: [SHOP, LIBRARY, POOL] });
    const versionId = await importOf(map);
    await refusedFor(await send(versionId, null), 'step_free_unconfirmed');
    expect((await send(versionId, null, { confirms: wayfindingConfirms(map) })).status).toBe(200);
  });
});

describe('each row of the design’s table, over the map visitors see', () => {
  const pool = (kind: WayfindingPlaceKindV2, more = {}) =>
    placeV2('pool', 'g', kind, 'Pool', [90, 1], more);
  const others = [FRONT, SHOP, LIBRARY];
  const stub = pathV2(
    'g',
    [
      [85, 0],
      [90, 0],
    ],
    { ref: 'stub', step_free: false },
  );
  const renamed = () => {
    // A copy: the halls share their places.
    const map = structuredClone(hall());
    for (const { features } of [map.places, map.paths, map.connectors]) {
      for (const { properties } of features) properties.ref = `new-${String(properties.ref)}`;
    }
    return map;
  };
  it.each<[string, WayfindingMapV2, string | null]>([
    [
      'a walk only cut in two asks nothing',
      hall({
        without: ['round'],
        also: [
          pathV2(
            'g',
            [
              [40, 0],
              [40, 20],
              [60, 20],
            ],
            { ref: 'round' },
          ),
          pathV2(
            'g',
            [
              [60, 20],
              [80, 20],
              [80, 0],
            ],
            { ref: 'round-2' },
          ),
        ],
      }),
      null,
    ],
    [
      'a line moved under its old reference is confirmed',
      hall({
        without: ['round'],
        also: [
          pathV2(
            'g',
            [
              [40, 0],
              [40, 25],
              [80, 25],
              [80, 0],
            ],
            { ref: 'round' },
          ),
        ],
      }),
      'step_free_unconfirmed',
    ],
    ['a way with steps now is confirmed', hall({ steps: ['end'] }), 'emergency_unconfirmed'],
    [
      'one hidden on purpose is confirmed',
      hall({ places: [...others, pool('aed', { audience: 'hidden' })] }),
      'emergency_unconfirmed',
    ],
    [
      'one with another use is confirmed',
      hall({ places: [...others, pool('shop')] }),
      'emergency_unconfirmed',
    ],
    [
      'one moved across its corridor is confirmed',
      hall({ places: [...others, placeV2('pool', 'g', 'aed', 'Pool', [90, -1])] }),
      'emergency_unconfirmed',
    ],
    ['a file with new references is not silent', renamed(), 'emergency_unconfirmed'],
    [
      'one added where people who cannot use steps cannot get is confirmed',
      hall({
        places: [...others, POOL, placeV2('kit', 'g', 'first_aid', 'Kit', [1, -9])],
        also: [
          pathV2(
            'g',
            [
              [0, 0],
              [0, -10],
            ],
            { ref: 'down', step_free: false },
          ),
        ],
      }),
      'emergency_unconfirmed',
    ],
    [
      'a map that hides every entrance names them all',
      hall({ places: [SHOP, LIBRARY, POOL] }),
      'emergency_unconfirmed',
    ],
    [
      'one that comes back under another reference and use counts as one that goes',
      hall({
        without: ['end'],
        also: [stub],
        places: [...others, placeV2('basin', 'g', 'shop', 'Pool', [90, 1])],
      }),
      'emergency_unconfirmed',
    ],
    [
      'one that loses its way and its use at once is refused whatever is confirmed',
      hall({ without: ['end'], also: [stub], places: [...others, pool('shop')] }),
      'emergency_no_way',
    ],
  ])('%s', async (_what, map, reason) => {
    const versionId = await importOf(map);
    const plain = await send(versionId, first);
    if (reason === null) {
      expect(plain.status).toBe(200);
      return;
    }
    await refusedFor(plain, reason);
    const all = wayfindingConfirms(map, { document: hall(), compared: await seen(first) });
    const named = await send(versionId, first, { confirms: all });
    if (reason === 'emergency_no_way') await refusedFor(named, reason);
    else expect(named.status, await named.clone().text()).toBe(200);
  });
});

it('says nothing of a place whose use was changed first and its way taken later, as designed', async () => {
  const shop = placeV2('pool', 'g', 'shop', 'Pool', [90, 1]);
  const others = [FRONT, SHOP, LIBRARY];
  const changed = await next(
    hall({ places: [...others, shop] }),
    await confirms({ emergency: ['pool'] }),
  );
  expect(changed.answer.status).toBe(200);
  const stub = pathV2(
    'g',
    [
      [85, 0],
      [90, 0],
    ],
    { ref: 'stub', step_free: false },
  );
  const later = await importOf(hall({ without: ['end'], also: [stub], places: [...others, shop] }));
  expect((await send(later, changed.versionId)).status).toBe(200);
});

describe('what the list was worked out against', () => {
  const bent = hall({ without: ['direct'] });

  it('[B27.10] is the version published last while the map is withdrawn: withdrawing is no way round', async () => {
    const versionId = await importOf(bent);
    const none = { confirms: { compared: null, ...NOTHING } };
    await refusedFor(await send(versionId, first, none), 'stale');
    await withdraw(first);
    await refusedFor(await send(versionId, null), 'emergency_unconfirmed');
    await refusedFor(await send(versionId, null, none), 'stale');
    const named = await confirms({ emergency: ['pool'] });
    expect((await send(versionId, null, named)).status).toBe(200);
  });

  it('[B27.10] is stale when a colleague published and withdrew since, also the same version again', async () => {
    const versionId = await importOf(bent);
    await withdraw(first);
    const named = await confirms({ emergency: ['pool'] });
    const again = await send(first, null, { again: await publishOf(first), ...(await confirms()) });
    expect(again.status, await again.clone().text()).toBe(200);
    await withdraw(first);
    await refusedFor(await send(versionId, null, named), 'stale');

    const other = await importOf(hall());
    expect((await send(other, null, await confirms())).status).toBe(200);
    await withdraw(other);
    await refusedFor(await send(versionId, null, await confirms({ emergency: ['pool'] })), 'stale');
    const now = await confirms({ emergency: ['pool'] }, other);
    expect((await send(versionId, null, now)).status).toBe(200);
  });

  it('asks the same of an earlier version published again', async () => {
    const { versionId, answer } = await next(bent, await confirms({ emergency: ['pool'] }));
    expect(answer.status).toBe(200);
    // The way it opens again is new to visitors now.
    const again = { again: await publishOf(first) };
    const compared = async (lists: object) => ({ ...again, ...(await confirms(lists, versionId)) });
    const walks = await refusedFor(await send(first, versionId, again), 'step_free_unconfirmed');
    expect(walks.details.map(({ message }) => message)).toEqual([
      'The walk "direct" is newly free of steps.',
    ]);
    await refusedFor(
      await send(first, versionId, await compared({ walks: ['direct'] })),
      'emergency_unconfirmed',
    );
    const all = await compared({ walks: ['direct'], emergency: ['pool'] });
    expect((await send(first, versionId, all)).status).toBe(200);
  });

  async function publishOf(versionId: string) {
    return { publishedAt: (await seen(versionId)).publishedAt };
  }
});

it('[B27.10] refuses at once one whose ways nobody can work out, on a map as crowded as the checker lets through', async () => {
  const { answer } = await next(crowdedHall(), await confirms({ emergency: ['pool'] }));
  const { message, details } = await refusedFor(answer, 'emergency_no_way');
  expect(message).toBe(
    'We could not check whether people can walk to 1 emergency place of this version.',
  );
  expect(details).toEqual([
    {
      path: 'emergency',
      message:
        '"Pool": This map has too many walks and places close together. Take out some of them.',
    },
  ]);
});

it('[B27.10] asks for an emergency place that goes on such a map too, also over a withdrawn one', async () => {
  const without = crowdedHall();
  without.places.features = without.places.features.filter(
    ({ properties }) => properties.ref !== 'pool',
  );
  const { versionId, answer } = await next(without, await confirms());
  const gone = [expect.objectContaining({ path: 'confirms.emergency' })];
  expect((await refusedFor(answer, 'emergency_unconfirmed')).details).toEqual(gone);
  // The hall's places are shared by every test: a copy is changed.
  const shop = structuredClone(crowdedHall());
  shop.places.features.find(({ properties }) => properties.ref === 'pool')!.properties.kind =
    'shop';
  const named = await confirms({ emergency: ['pool'] });
  await refusedFor((await next(shop, named)).answer, 'emergency_no_way');
  await withdraw(first);
  const again = await send(versionId, null, await confirms());
  expect((await refusedFor(again, 'emergency_unconfirmed')).details).toEqual(gone);
  expect((await send(versionId, null, named)).status).toBe(200);
});

describe('[B27.10] an emergency place whose every way is closed', () => {
  const oneWay = hall({ without: ['direct'] });
  const close = async (changes: object = {}): Promise<string> => {
    const answer = await owner.fetch(ROUTES.wayfindingMapClosures(mapId), {
      method: 'POST',
      json: wayfindingClosureBody(first, { pathRefs: ['round'], ...changes }),
    });
    expect(answer.status, await answer.clone().text()).toBe(201);
    return ((await answer.json()) as { id: string }).id;
  };
  const inMs = (ms: number) => new Date(Date.now() + ms).toISOString();

  it.each([
    ['now', {}],
    ['later', { startsAt: inMs(2 * HOUR), endsAt: inMs(DAY) }],
  ])('refuses it until it is in the list of closed ways, closed %s', async (_when, times) => {
    const closuresSeen = [await close(times)];
    const { versionId, answer } = await next(oneWay, {
      closuresSeen,
      ...(await confirms({ emergency: ['pool'] })),
    });
    expect((await refusedFor(answer, 'emergency_unconfirmed')).details).toEqual([
      {
        path: 'confirms.closedOff',
        message: '"Pool": every way to it may be closed for a time.',
      },
    ]);
    const named = { closuresSeen, ...(await confirms({ closedOff: ['pool'] })) };
    expect((await send(versionId, first, named)).status).toBe(200);
  });

  it('asks to accept the closure again while the map is withdrawn, though the version is the same', async () => {
    const id = await close();
    await withdraw(first);
    const same = await importOf(hall());
    const seenIt = { closuresSeen: [id], ...(await confirms()) };
    await refusedFor(await send(same, null, seenIt), 'closure_reopened');
    expect((await send(same, null, { ...seenIt, reopensClosures: [id] })).status).toBe(200);
  });

  it('refuses an earlier version published again until then as well', async () => {
    const bent = await next(oneWay, await confirms({ emergency: ['pool'] }));
    expect(bent.answer.status).toBe(200);
    const both = await importOf(hall());
    const comes = await confirms({ walks: ['direct'], emergency: ['pool'] }, bent.versionId);
    expect((await send(both, bent.versionId, comes)).status).toBe(200);
    const closuresSeen = [await close({ versionId: both })];
    const more = {
      closuresSeen,
      again: { publishedAt: (await seen(bent.versionId)).publishedAt },
    };
    const some = await confirms({ emergency: ['pool'] }, both);
    expect(
      (
        await refusedFor(
          await send(bent.versionId, both, { ...more, ...some }),
          'emergency_unconfirmed',
        )
      ).details,
    ).toEqual([expect.objectContaining({ path: 'confirms.closedOff' })]);
    const all = await confirms({ closedOff: ['pool'] }, both);
    expect((await send(bent.versionId, both, { ...more, ...all })).status).toBe(200);
  });

  it('asks nothing for the other way, while one stays open', async () => {
    const closuresSeen = [await close()];
    expect((await next(hall(), { closuresSeen, ...(await confirms()) })).answer.status).toBe(200);
  });

  /** Sends the publish, and changes the closures once it waits for the map after its check. */
  const during = async (
    versionId: string,
    more: object,
    change: (client: Parameters<Parameters<typeof asMigratorIn>[1]>[0]) => Promise<unknown>,
    replaces: string | null = first,
  ): Promise<Response> => {
    let sent: Promise<Response> | undefined;
    await asMigratorIn(org.orgId, async (client) => {
      const {
        rows: [me],
      } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
      await client.query('SELECT 1 FROM wayfinding_map WHERE id = $1 FOR UPDATE', [mapId]);
      sent = send(versionId, replaces, more);
      await expect
        .poll(
          async () =>
            (
              await client.query(
                'SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))',
                [me?.pid],
              )
            ).rowCount,
          { timeout: 20_000 },
        )
        .toBe(1);
      await change(client);
    });
    if (sent === undefined) throw new Error('nothing was sent');
    return sent;
  };

  it('is stale when a colleague published and withdrew during the check, also for a page that sends no list', async () => {
    const [same, theirs] = [await importOf(hall()), await importOf(oneWay)];
    await withdraw(first);
    // Checked against the first version, which it matches; what visitors saw last is theirs now.
    const publishedAndWithdrawn = (client: Parameters<Parameters<typeof during>[2]>[0]) =>
      client.query(
        `UPDATE wayfinding_map_version v
         SET published_at = now(), published_by = f.published_by,
             publish_confirmation = f.publish_confirmation, public_document = f.public_document
         FROM wayfinding_map_version f WHERE v.id = $1 AND f.id = $2`,
        [theirs, first],
      );
    await refusedFor(await during(same, {}, publishedAndWithdrawn, null), 'stale');
  });

  it('[B27.10] answers 503 and records nothing when a closure came or ended during the check', async () => {
    const id = await close({ pathRefs: ['hall'] });
    const versionId = await importOf(oneWay);
    const lists = await confirms({ emergency: ['pool'], closedOff: [] });
    const before = (await publishRows()).length;
    const came = randomUUID();
    const added = await during(versionId, { closuresSeen: [id, came], ...lists }, (client) =>
      client.query(
        `INSERT INTO wayfinding_closure
           (id, org_id, map_id, path_refs, connector_refs, reason, starts_at, ends_at, created_by)
         VALUES ($1, $2, $3, '{round}', '{}', 'works', now(), now() + interval '1 hour', $4)`,
        [came, org.orgId, mapId, org.membershipId],
      ),
    );
    expect((await expectError(added, 'service_unavailable')).message).toMatch(/closures changed/);
    const ended = await during(versionId, { closuresSeen: [id, came], ...lists }, (client) =>
      client.query(
        'UPDATE wayfinding_closure SET cleared_at = now(), cleared_by = $2 WHERE id = $1',
        [came, org.membershipId],
      ),
    );
    expect((await expectError(ended, 'service_unavailable')).message).toMatch(/closures changed/);
    expect(await publishRows()).toHaveLength(before);
    // One the member was not shown is refused as today, whatever the check counted with.
    const unseen = await during(versionId, { closuresSeen: [id], ...lists }, (client) =>
      client.query(
        `INSERT INTO wayfinding_closure
           (org_id, map_id, path_refs, connector_refs, reason, starts_at, ends_at, created_by)
         VALUES ($1, $2, '{round}', '{}', 'works', now(), now() + interval '1 hour', $3)`,
        [org.orgId, mapId, org.membershipId],
      ),
    );
    await refusedFor(unseen, 'closure_unseen');
  });
});

describe('the limit of publishes', () => {
  it(`takes ${String(WAYFINDING_PUBLISHES_PER_MINUTE)} publishes a minute from one address`, async () => {
    const limited = await startTestApp({}, 1);
    try {
      const member = await signIn(limited, org);
      const statuses: number[] = [];
      for (let n = 0; n <= WAYFINDING_PUBLISHES_PER_MINUTE; n += 1) {
        const answer = await member.fetch(ROUTES.wayfindingMapPublish(randomUUID()), {
          method: 'POST',
          json: {
            versionId: randomUUID(),
            replacesVersionId: null,
            confirmation: 'public_and_safe_1',
          },
        });
        statuses.push(answer.status);
      }
      expect(statuses).toEqual([
        ...Array.from({ length: WAYFINDING_PUBLISHES_PER_MINUTE }, () => 404),
        429,
      ]);
    } finally {
      await limited.close();
    }
  });
});
