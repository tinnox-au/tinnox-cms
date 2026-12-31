import type * as Contracts from '@tinnox/contracts';
import {
  deriveWayfindingPublicMap,
  wayfindingPublishReview,
  wayfindingReviewRefs,
  type WayfindingEmergencyNotice,
} from '@tinnox/domain';
import { crowdedHall, hall, LIBRARY, pathV2, SHOP } from '@tinnox/domain/testing';
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { hallWithPool, wayfindingClosure } from '../features/wayfinding/wayfinding.test-support.ts';
import { checkStoredDocument, passedCheck } from './wayfinding.ts';
import {
  closedOffWords,
  emergencyWords,
  publishAsks,
  type ComparedWith,
} from './wayfindingConfirms.ts';

// The real limit is as many as the largest map has features.
vi.mock('@tinnox/contracts', async (original) => ({
  ...(await original<typeof Contracts>()),
  WAYFINDING_PUBLISH_MAX_CONFIRMS: 6,
}));

const ZONE = 'Australia/Sydney';
const NOTICE: WayfindingEmergencyNotice = {
  ref: 'pool',
  name: 'Pool',
  level: 'G',
  kind: 'aed',
  changes: [],
  unsure: null,
  noWay: null,
  noSteps: null,
  lastOfKind: false,
  without: null,
  closed: [],
};
/** On a map with no other public place, nothing is counted. */
const COUNTED = { without: { walk: 0, stepFree: 0, of: 0 } };
const words = (
  more: Partial<WayfindingEmergencyNotice>,
  against?: ComparedWith,
  closures = false,
) =>
  emergencyWords({ ...NOTICE, ...more }, 'aed', 'room', { ...(against && { against }), closures });

describe('what is said of an emergency place', () => {
  it('says first that no other of its kind can be reached without steps', () => {
    const cause = [
      'A walk that was drawn again is not free of steps until someone marks it.',
      'If the way is shut only for a time, close it. Do not change the map.',
    ];
    expect(words({ ...COUNTED, noSteps: 'lost', lastOfKind: true, changes: ['way'] })).toEqual([
      'No defibrillator on this map can be reached from an entrance without steps any more.',
      'People who cannot use steps can no longer get there from an entrance.',
      ...cause,
      'A way to it changes.',
    ]);
    // Visitors never had one of its new kind.
    expect(words({ ...COUNTED, noSteps: 'lost', lastOfKind: true, kind: 'first_aid' })[0]).toBe(
      'No first aid point on this map can be reached from an entrance without steps.',
    );
    expect(
      words({ ...COUNTED, noSteps: 'never', kind: 'assembly_point', lastOfKind: true }),
    ).toEqual([
      'No assembly point on this map can be reached from an entrance without steps.',
      'People who cannot use steps cannot get there from an entrance.',
      ...cause,
    ]);
  });

  it('says every change, and what could not be checked', () => {
    expect(words({ ...COUNTED, changes: ['use', 'moved', 'level'], noWay: 'before' })).toEqual([
      'Visitors see it as Defibrillator now, and will see it as Room.',
      'It moves.',
      'It changes to another level.',
      'Nobody can walk to it from an entrance, as on the map visitors see now.',
    ]);
    expect(words({ ...COUNTED, changes: ['new'] })).toEqual(['Visitors do not see it now.']);
    expect(words({ changes: ['gone'] })).toEqual(['Visitors will not see it any more.']);
    expect(words({ ...COUNTED, unsure: 'too_large' })).toEqual([
      'We could not check whether its way changed: the map is too large.',
    ]);
    expect(words({ ...COUNTED, unsure: 'entrances' })[0]).toMatch(
      /^We could not check .* an entrance, or/,
    );
  });

  it('says it of what visitors saw last while the map is withdrawn, or that it was not read', () => {
    expect(words({ ...COUNTED, changes: ['use'], noWay: 'before' }, 'last')).toEqual([
      'Visitors saw it as Defibrillator, and will see it as Room.',
      'Nobody can walk to it from an entrance, as on the map visitors saw last.',
    ]);
    expect(words({ ...COUNTED, changes: ['new'] }, 'last')).toEqual([
      'It was not on the map visitors saw last.',
    ]);
    expect(words({ changes: ['gone'] }, 'last')).toEqual([
      'It was on the map visitors saw last, and is not on this one.',
    ]);
    expect(words({ ...COUNTED, unsure: 'entrances' }, 'last')[0]).toMatch(
      /as on the map visitors saw last\.$/,
    );
    expect(words({ ...COUNTED, changes: ['new'] }, 'unread')).toEqual([
      'What visitors see could not be read, so it counts as new to them.',
    ]);
  });

  it('counts the public places with no way to it', () => {
    expect(words({ without: { walk: 2, stepFree: 5, of: 40 } })).toEqual([
      'Other public places with no way to it on foot: 2 of 40. With no way without steps: 5 of 40.',
    ]);
    expect(words({ changes: ['way'], unsure: 'too_large' })).toEqual([
      'A way to it changes.',
      'We could not check whether its way changed: the map is too large.',
      'We could not count the public places with no way to it: the map is too large.',
    ]);
    expect(words({ without: { walk: 0, stepFree: 0, of: 3 } })).toEqual([
      'Every other public place has a way to it, also without steps.',
    ]);
    // Also of a place that was cut off before, which no other tick names.
    expect(words({ without: { walk: 0, stepFree: 0, of: 3 } }, 'now', true)).toEqual([
      'When nothing is closed: every other public place has a way to it, also without steps.',
    ]);
    expect(words({ without: { walk: 2, stepFree: 5, of: 40 } }, 'now', true)[0]).toMatch(
      /^When nothing is closed: other public places with no way to it on foot: 2 of 40\./,
    );
  });

  it('says from when until when every way is closed, in the zone of the site', () => {
    const [from, until] = [Date.parse('2027-01-05T00:00Z'), Date.parse('2027-01-09T00:00Z')];
    const said = closedOffWords(
      {
        ...NOTICE,
        closed: [
          { profile: 'walk', from: null, until },
          { profile: 'step_free', from, until },
        ],
      },
      ZONE,
    ).map((line) => line.replace(/\s/g, ' '));
    expect(said).toEqual([
      'From this publish until at least 9 Jan 2027, 11:00 am AEDT nobody can walk to the defibrillator “Pool”: every way there is closed.',
      'From 5 Jan 2027, 11:00 am AEDT until at least 9 Jan 2027, 11:00 am AEDT people who cannot use steps cannot get to the defibrillator “Pool”: every way there without steps is closed.',
    ]);
    expect(closedOffWords({ ...NOTICE, closed: 'unsure' }, ZONE)).toEqual([
      'We could not check whether closures cut it off.',
    ]);
  });
});

describe('what a publish asks', () => {
  const preview = (hall: Parameters<typeof hallWithPool>[0] = {}) =>
    checkStoredDocument(hallWithPool(hall)).preview;

  it('is every way free of steps and every emergency place where there is nothing to compare', () => {
    const asks = publishAsks(preview(), null, [], ZONE);
    expect(asks.levels.map(({ name, walks }) => [name, walks.length])).toEqual([
      ['Ground', 4],
      ['Level 1', 1],
    ]);
    expect(asks.connectors.map(({ label }) => label)).toEqual([
      'North lift (lift, Ground and Level 1)',
    ]);
    expect(asks.refs).toEqual({
      walks: ['west', 'east', 'upper', 'west-b'],
      walksWithoutRef: 1,
      connectors: ['lift'],
      emergency: ['pool'],
      closedOff: [],
    });
    expect(asks.ticks).toHaveLength(7);
    expect(new Set(asks.ticks).size).toBe(7);
    expect(publishAsks(preview(), preview(), [], ZONE).ticks).toEqual([]);
    // Six references: as many as one request may hold, and with one more too many.
    expect(asks.tooMany).toBe(false);
    expect(publishAsks(preview({ stubs: 1 }), null, [], ZONE).tooMany).toBe(true);
  });

  it('has no tick for a place on a map too crowded to ask, and says what helps', () => {
    const asks = publishAsks(checkStoredDocument(crowdedHall()).preview, null, [], ZONE);
    expect(asks.wayUnknown).toBe(true);
    expect(asks.noWay).toEqual([
      expect.objectContaining({
        says: ['This map has too many walks and places close together. Take out some of them.'],
      }),
    ]);
    expect([asks.emergency, asks.closed]).toEqual([[], []]);
    // One that goes has its tick there too.
    const without = crowdedHall();
    without.places.features = without.places.features.filter(
      ({ properties }) => properties.kind !== 'aed',
    );
    const [next, before] = [without, crowdedHall()].map((map) => checkStoredDocument(map).preview);
    expect(publishAsks(next!, before!, [], ZONE)).toMatchObject({
      emergency: [{ says: ['Visitors will not see it any more.'] }],
      noWay: [],
    });
  }, 20_000);

  it('says from where it judges, and that it leaves out what is closed', () => {
    const says = (kind: string, state: 'current' | 'ended' = 'current') => {
      const next = hallWithPool() as unknown as {
        places: { features: { properties: { kind: string } }[] };
        paths: { features: { properties: { ref: string | null; step_free: boolean } }[] };
      };
      // The last walk to the pool: every other place still reaches the others without steps.
      next.paths.features.find(({ properties }) => properties.ref === null)!.properties.step_free =
        false;
      for (const { properties } of next.places.features) {
        if (properties.kind === 'entrance') properties.kind = kind;
      }
      const closure = wayfindingClosure(1, { connectorRefs: [], pathRefs: ['west-b'], state });
      return publishAsks(checkStoredDocument(next).preview, null, [closure], ZONE)
        .emergency.flatMap(({ says }) => says)
        .join(' ');
    };
    expect(says('entrance')).toContain('cannot get there from an entrance.');
    expect(says('shop')).toContain('cannot get there from the main part of the map.');
    expect(says('gate')).toContain('cannot get there from an entrance.');
    expect(says('entrance')).toContain('When nothing is closed: ');
    expect(says('entrance', 'ended')).not.toContain('When nothing is closed: ');
  });

  it('says which way a way goes, and tells apart walks that would read the same', () => {
    const map = hallWithPool({ stubs: 3 });
    const { paths, connectors } = map as unknown as {
      paths: { features: { properties: Record<string, unknown> }[] };
      connectors: { features: { properties: Record<string, unknown> }[] };
    };
    paths.features.find(({ properties }) => properties['ref'] === 'upper')!.properties['oneway'] =
      'all';
    connectors.features.find(({ properties }) => properties['ref'] === 'lift')!.properties[
      'direction'
    ] = 'forward';
    const asks = publishAsks(checkStoredDocument(map).preview, null, [], ZONE);
    expect(asks.connectors.map(({ label }) => label)).toEqual([
      'North lift (lift, Ground and Level 1): one way, to Level 1',
    ]);
    const labels = asks.levels.flatMap(({ walks }) => walks.map(({ label }) => label));
    expect(labels.filter((label) => label.includes(': one way'))).toHaveLength(1);
    expect(new Set(labels).size).toBe(labels.length);
    expect(
      labels.filter((label) => / m long, its middle [\d.]+ m [a-z-]+ of /.test(label)),
    ).toHaveLength(5);
  });

  it('says where the middle of a walk is by its length', () => {
    const map = hallWithPool({ stubs: 2 }) as unknown as {
      paths: { features: { geometry: { coordinates: [number, number][] }; properties: object }[] };
      connectors: { features: { geometry: { coordinates: [number, number][] } }[] };
    };
    const [one, two] = map.paths.features.slice(-2);
    const middleOf = () =>
      publishAsks(checkStoredDocument(map).preview, null, [], ZONE)
        .levels.flatMap(({ walks }) => walks.map(({ label }) => label))
        .slice(-3, -1);
    const plain = middleOf();
    // Points close together at one end change no line, and so not its middle.
    for (const { geometry } of [one!, two!]) {
      const [a, b] = [geometry.coordinates[0]!, geometry.coordinates.at(-1)!];
      geometry.coordinates = [0, 0.05, 0.1, 1].map((n) => [
        a[0] + (b[0] - a[0]) * n,
        a[1] + (b[1] - a[1]) * n,
      ]);
    }
    expect(plain[0]).toMatch(/its middle/);
    expect(middleOf()).toEqual(plain);
  });

  it('tells apart two lifts that would read the same', () => {
    const map = hallWithPool({ stubs: 1 }) as unknown as Record<
      'paths' | 'connectors',
      { features: { geometry: { coordinates: number[][] }; properties: Record<string, unknown> }[] }
    >;
    const upper = map.paths.features.find(({ properties }) => properties['ref'] === 'upper')!;
    const [lift] = map.connectors.features;
    const ends = map.paths.features.at(-1)!.geometry.coordinates;
    map.paths.features.push({
      ...upper,
      geometry: { ...upper.geometry, coordinates: ends },
      properties: { ...upper.properties, ref: 'upper-stub' },
    });
    ends.forEach((at, n) =>
      map.connectors.features.push({
        ...lift!,
        geometry: { ...lift!.geometry, coordinates: [at, at] },
        properties: { ...lift!.properties, ref: `lift-${String(n)}`, name: null },
      }),
    );
    const { connectors } = publishAsks(checkStoredDocument(map).preview, null, [], ZONE);
    expect(connectors.slice(1).map(({ label }) => label)).toEqual([
      expect.stringMatching(
        /^Lift near Pool \(Ground and Level 1\): on Ground 21\.7 m south-east of Pool$/,
      ),
      expect.stringMatching(
        /^Lift near Pool \(Ground and Level 1\): on Ground 39\.8 m east of Pool$/,
      ),
    ]);
  });

  it('tells apart two lifts from another floor when their first has no public place', () => {
    const map = hall({ places: [LIBRARY], without: ['direct'] });
    const lift = map.connectors.features[0]!;
    const end = map.paths.features.find(({ properties }) => properties.ref === 'upper')!.geometry
      .coordinates[1]!;
    const other = structuredClone(lift);
    other.properties.ref = 'lift-2';
    other.geometry.coordinates = [end, end];
    map.paths.features.push(
      pathV2('g', [
        [40, 0],
        [60, 0],
      ]),
    );
    map.connectors.features = [lift, other];
    for (const { properties } of map.connectors.features) properties.name = null;
    const labels = () =>
      publishAsks(checkStoredDocument(map).preview, null, [], ZONE).connectors.map(
        ({ label }) => label,
      );
    expect(labels()).toEqual([
      'Lift (Level 0 and Level 1): on Level 1 20.0 m west of Library',
      'Lift (Level 0 and Level 1): on Level 1 1.0 m south of Library',
    ]);
    // One way, the floor says that this is where it is and not where it leads.
    for (const { properties } of map.connectors.features) properties.direction = 'forward';
    expect(labels()[0]).toBe(
      'Lift (Level 0 and Level 1): one way, to Level 1, on Level 1 20.0 m west of Library',
    );
    // A ramp ends elsewhere than it begins: what is said is the point on the floor that is named.
    const start = lift.geometry.coordinates[0]!;
    lift.geometry.coordinates = [end, start];
    other.geometry.coordinates = [start, end];
    for (const { properties } of map.connectors.features) properties.kind = 'ramp';
    expect(labels()[0]).toMatch(/, on Level 1 20\.0 m west of Library$/);
  });

  it('tells ramps and lifts apart from the first floor where they differ, as far as they do', () => {
    const map = hall({ places: [LIBRARY, { ...SHOP, properties: { ...SHOP.properties } }] });
    const [ramp] = map.connectors.features;
    const [fork] = ramp!.geometry.coordinates;
    const front = map.paths.features[0]!.geometry.coordinates[0]!;
    const east = (metres: number): [number, number] => {
      const upper = map.paths.features.find(({ properties }) => properties.ref === 'upper')!;
      const [a, b] = [upper.geometry.coordinates[0]!, upper.geometry.coordinates[1]!];
      return [a[0] + ((b[0] - a[0]) * metres) / 20, a[1]];
    };
    const labels = (...tops: number[]) => ramps(...tops.map((top) => [40, top] as const));
    const ramps = (...ends: (readonly [low: number, top: number])[]) => {
      map.connectors.features = ends.map(([low, top], n) => ({
        ...ramp!,
        geometry: { ...ramp!.geometry, coordinates: [low === 40 ? fork! : front, east(top)] },
        properties: { ...ramp!.properties, ref: `ramp-${String(n)}`, kind: 'ramp', name: null },
      }));
      return publishAsks(checkStoredDocument(map).preview, null, [], ZONE).connectors.map(
        ({ label }) => label.replace(/^.*?\): /, ''),
      );
    };
    // All begin at one point on the ground.
    expect(labels(0, 20)).toEqual([
      'on Level 1 20.0 m west of Library',
      'on Level 1 1.0 m south of Library',
    ]);
    expect(labels(0, 20, 0)).toEqual([
      'on Level 1 20.0 m west of Library',
      'on Level 1 1.0 m south of Library',
      'on Level 1 20.0 m west of Library',
    ]);
    // One floor is not enough for the first two, and is for the third.
    expect(ramps([40, 0], [40, 20], [0, 0])).toEqual([
      'on Level 0 20.0 m east of Shop, on Level 1 20.0 m west of Library',
      'on Level 0 20.0 m east of Shop, on Level 1 1.0 m south of Library',
      'on Level 0 20.0 m west of Shop',
    ]);
    // Where no floor tells them apart, the first says where both are.
    expect(new Set(labels(0, 0))).toEqual(new Set(['on Level 0 20.0 m east of Shop']));
  });

  it('takes what is closed now from the server, whatever the clock of this computer says', () => {
    // Long over by any clock, and said to be in force: read a moment ago, it was.
    const closure = wayfindingClosure(1, {
      connectorRefs: [],
      pathRefs: ['west'],
      startsAt: '2020-01-01T00:00:00.000Z',
      endsAt: '2020-01-09T00:00:00.000Z',
    });
    const asked = (state: 'current' | 'coming' | 'ended') =>
      publishAsks(preview({ without: ['west-b'] }), preview(), [{ ...closure, state }], ZONE)
        .closed;
    expect(asked('current')[0]?.says[0]).toMatch(/^From this publish until at least 9 Jan 2020/);
    expect(asked('coming')[0]?.says[0]).toMatch(/^From 1 Jan 2020/);
    expect(asked('ended')).toEqual([]);
    // A tick is for the times that were read: with others it is given anew.
    expect(asked('current')[0]?.key).not.toBe(asked('coming')[0]?.key);
  });

  // The server's steps (apps/api/src/wayfinding-documents.ts and wayfinding-publish.ts) done here,
  // with its clock: the window derives the public part and counts the closures the same way. The
  // route itself is held to such lists in wayfinding-publish-confirms.integration.test.ts.
  it('is what the server’s steps ask for, on any two halls and with any closures', () => {
    // Not 'upper': the checker refuses a level with no path.
    const PATHS = ['west', 'west-b', 'east'];
    const halls = fc.record({
      without: fc.subarray(PATHS, { maxLength: 2 }),
      steps: fc.subarray(PATHS),
      stubs: fc.nat({ max: 2 }),
      pool: fc.constantFrom('aed' as const, 'shop' as const),
    });
    const closures = fc.array(
      fc.record({
        refs: fc.subarray(PATHS, { minLength: 1 }),
        lift: fc.boolean(),
        from: fc.integer({ min: -5, max: 5 }),
        length: fc.integer({ min: 1, max: 6 }),
      }),
      { maxLength: 4 },
    );
    const publicPart = (hall: Parameters<typeof hallWithPool>[0]) =>
      passedCheck(deriveWayfindingPublicMap(passedCheck(hallWithPool(hall)).checked)).checked;
    const now = Date.parse('2027-01-01T00:00:00.000Z') + 1;
    const day = (n: number) => now - 1 + n * 86_400_000;
    let asked = 0;
    let closedOff = 0;
    fc.assert(
      fc.property(halls, fc.option(halls), closures, (one, two, drawn) => {
        const items = drawn.map(({ refs, lift, from, length }, n) => ({
          ...wayfindingClosure(n, { connectorRefs: lift ? ['lift'] : [], pathRefs: refs }),
          startsAt: new Date(day(from)).toISOString(),
          endsAt: new Date(day(from + length)).toISOString(),
          state:
            day(from + length) <= now
              ? ('ended' as const)
              : day(from) <= now
                ? ('current' as const)
                : ('coming' as const),
        }));
        const next = publicPart(one);
        const server = wayfindingReviewRefs(
          next,
          wayfindingPublishReview(
            next,
            two === null ? null : publicPart(two),
            items
              .filter(({ state }) => state !== 'ended')
              .map(({ startsAt, endsAt, pathRefs, connectorRefs }) => ({
                startsAt: Date.parse(startsAt),
                endsAt: Date.parse(endsAt),
                pathRefs,
                connectorRefs,
              })),
            now,
          ),
        );
        const portal = publishAsks(preview(one), two === null ? null : preview(two), items, ZONE);
        expect(portal.refs).toEqual(server);
        asked += server.walks.length + server.emergency.length;
        closedOff += server.closedOff.length;
      }),
      // So many that the drawn halls close far more off than the floor below, about 90 on average.
      { numRuns: 600 },
    );
    expect(asked).toBeGreaterThan(50);
    expect(closedOff).toBeGreaterThan(10);
  }, 60_000);
});
