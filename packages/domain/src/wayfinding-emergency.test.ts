// The one rule for emergency places (plan step 5.5, record 14.45): their order, the words that
// find them, and which is nearest. The map is `twoLevelMap`, whose times are in its header.
import {
  isWayfindingEmergencyKind,
  WAYFINDING_EMERGENCY_KINDS,
  WAYFINDING_V2_PLACE_KINDS,
  wayfindingEmergencyLabel,
  type WayfindingMapV2,
} from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { checkWayfindingMapV2 } from './wayfinding-check-v2.ts';
import { nearestWayfindingEmergency, wayfindingEmergencyPlaces } from './wayfinding-emergency.ts';
import { buildWayfindingGraphV2 } from './wayfinding-graph-v2.ts';
import { twoLevelMap } from './wayfinding-maps.test-support.ts';
import { findWayfindingRouteV2 } from './wayfinding-route-v2.ts';
import { wayfindingPlaceSearch } from './wayfinding-search.ts';
import { placeV2 } from './wayfinding-v2.test-support.ts';

const place = (ref: string, kind: string, name: string) => ({ ref, kind, name, code: null });

describe('which places are for an emergency', () => {
  it('is a closed list of the format’s own kinds, in one order', () => {
    expect(WAYFINDING_EMERGENCY_KINDS).toEqual(['aed', 'first_aid', 'assembly_point']);
    expect(WAYFINDING_V2_PLACE_KINDS.filter(isWayfindingEmergencyKind)).toHaveLength(3);
    for (const other of ['information', 'constructor', '', 'AED'])
      expect(isWayfindingEmergencyKind(other)).toBe(false);
  });

  it('says what a place is, unless its name says exactly that', () => {
    expect(wayfindingEmergencyLabel(place('a', 'aed', 'Level 2 lobby'))).toBe(
      'Defibrillator (AED)',
    );
    expect(wayfindingEmergencyLabel(place('a', 'first_aid', 'First Aid'))).toBeNull();
    expect(wayfindingEmergencyLabel(place('a', 'shop', 'First Aid Shop'))).toBeNull();
  });
});

describe('wayfindingEmergencyPlaces', () => {
  it('gives them by kind, then by name as people count, and no other place', () => {
    const places = [
      place('1', 'assembly_point', 'Oval'),
      place('2', 'shop', 'AED Shop'),
      place('3', 'first_aid', 'First aid'),
      place('4', 'aed', 'AED 10'),
      place('5', 'aed', 'AED 2'),
      place('7', 'aed', 'AED 2'),
      place('6', 'aed', 'aed 2'),
    ];
    expect(wayfindingEmergencyPlaces(places).map(({ ref }) => ref)).toEqual([
      '5',
      '6',
      '7',
      '4',
      '3',
      '1',
    ]);
    expect(wayfindingEmergencyPlaces([place('2', 'shop', 'AED Shop')])).toEqual([]);
  });
});

describe('the search finds them by the words people use', () => {
  const PLACES = [
    place('lobby', 'aed', 'Level 2 lobby'),
    place('aed', 'aed', 'AED 1'),
    place('nurse', 'first_aid', 'Nurse'),
    place('oval', 'assembly_point', 'Oval'),
    place('shop', 'shop', 'Aidan’s'),
    place('cafe', 'cafe', 'Defiance Coffee'),
  ];
  const find = wayfindingPlaceSearch(PLACES);
  const kiosk = wayfindingPlaceSearch(PLACES, { joined: true });
  const refs = (query: string) => find(query).matches.map(({ ref }) => ref);

  it.each([
    ['AED', ['aed', 'lobby']],
    ['defib', ['aed', 'lobby']],
    ['Defibs', ['aed', 'lobby']],
    ['defibrillator', ['aed', 'lobby']],
    ['defibrillators', ['aed', 'lobby']],
    ['automated external defibrillator', ['aed', 'lobby']],
    ['defib level 2', ['lobby']],
    ['first aid', ['nurse']],
    ['First-Aid', ['nurse']],
    ['aid', ['nurse', 'shop']],
    ['assembly point', ['oval']],
    ['muster point', ['oval']],
    ['evacuation', ['oval']],
    ['emergency', ['aed', 'lobby', 'nurse', 'oval']],
    ['emerg', ['aed', 'lobby', 'nurse', 'oval']],
    // Two letters find by name only, as they did.
    ['de', ['cafe']],
    ['emergency phone', []],
    ['defibx', []],
  ])('%s', (query, expected) => {
    expect(refs(query)).toEqual(expected);
    // The kiosk's keyboard has no punctuation and no small letters.
    const typed = query.toUpperCase().replaceAll('-', ' ');
    expect(kiosk(typed).matches.map(({ ref }) => ref)).toEqual(expected);
  });

  it('takes them typed as one word on the kiosk', () => {
    expect(kiosk('FIRSTAID').matches.map(({ ref }) => ref)).toEqual(['nurse']);
  });

  it('finds an emergency phone by its name: the format has no kind for one', () => {
    const phone = place('phone', 'information', 'Emergency phone 3');
    const found = wayfindingPlaceSearch([...PLACES, phone])('emergency phone');
    expect(found.matches).toEqual([phone]);
  });

  it('gives a place with no kind what it gave', () => {
    const plain = wayfindingPlaceSearch([{ ref: 'x', name: 'Level 2 lobby', code: null }]);
    expect(plain('aed').total).toBe(0);
  });
});

describe('nearestWayfindingEmergency', () => {
  const graphOf = (...places: WayfindingMapV2['places']['features']) => {
    const map = twoLevelMap();
    map.places.features.push(...places);
    const checked = checkWayfindingMapV2(map);
    if (!checked.ok) throw new Error(checked.faults.map(({ message }) => message).join());
    return buildWayfindingGraphV2(checked.checked);
  };
  const INFO = { kind: 'place', ref: 'info' } as const;
  const WALK = { kind: 'walk' } as const;
  const STEP_FREE = { kind: 'step_free' } as const;
  const nearest = (
    graph: ReturnType<typeof graphOf>,
    more: Partial<Parameters<typeof nearestWayfindingEmergency>[1]> = {},
  ) => nearestWayfindingEmergency(graph, { kind: 'aed', from: INFO, profile: WALK, ...more });

  // Straight over Information, but 100 m + the stairs + 100 m away: 181.7 s.
  const above = placeV2('above', 'l1', 'aed', 'AED A', [100, 20]);
  // 90 m west on the same level: 75 s.
  const west = placeV2('west', 'g', 'aed', 'AED B', [10, 20]);
  // 75 m off, on the path that joins nothing.
  const island = placeV2('island', 'g', 'aed', 'AED C', [40, 50]);
  // Up the steps at the east end.
  const upSteps = placeV2('up-steps', 'g', 'aed', 'AED D', [400, 40]);

  it('is by the time of the way, not by the straight line', () => {
    expect(nearest(graphOf(above, west, island))).toEqual({ ref: 'west', offMap: false });
    expect(nearest(graphOf(above, island))).toEqual({ ref: 'above', offMap: false });
  });

  it('keeps to the way of travelling and goes around what is closed', () => {
    const graph = graphOf(upSteps);
    expect(nearest(graph).ref).toBe('up-steps');
    expect(nearest(graph, { profile: STEP_FREE })).toEqual({ ref: null, offMap: false });
    const two = graphOf(above, upSteps);
    expect(nearest(two).ref).toBe('above');
    expect(nearest(two, { closed: { connectors: ['stairs', 'lift'] } }).ref).toBe('up-steps');
  });

  it('says so when none can be reached, or there is none of the kind', () => {
    expect(nearest(graphOf(island))).toEqual({ ref: null, offMap: false });
    expect(nearest(graphOf(west), { kind: 'first_aid' })).toEqual({ ref: null, offMap: false });
  });

  it('says that a position is off the map, so that the caller can start elsewhere', () => {
    const position = { kind: 'position', level: 'g', lon: 0, lat: 0 } as const;
    expect(nearest(graphOf(west), { from: position })).toEqual({ ref: null, offMap: true });
  });

  it('agrees with asking the route to every one, however many there are', () => {
    const many = Array.from({ length: 60 }, (_, n) =>
      placeV2(`aed-${String(n)}`, n % 3 === 0 ? 'l1' : 'g', 'aed', `AED ${String(n)}`, [
        (n * 137) % 300,
        20 + (n % 7),
      ]),
    );
    const graph = graphOf(...many);
    for (const ref of ['info', 'cafe', 'dentist', 'steps', 'wc']) {
      for (const profile of [WALK, STEP_FREE]) {
        const from = { kind: 'place', ref } as const;
        const times = many.flatMap(({ properties }) => {
          const to = { kind: 'place', ref: properties.ref } as const;
          const route = findWayfindingRouteV2(graph, { from, to, profile });
          return route.kind === 'route' ? [{ ref: properties.ref, timeS: route.timeS }] : [];
        });
        const best = Math.min(...times.map(({ timeS }) => timeS));
        const found = nearest(graph, { from, profile }).ref;
        const at = times.find((entry) => entry.ref === found)?.timeS ?? Infinity;
        // `steps` stands past the steps: no step-free way out of it.
        if (times.length === 0) expect(found).toBeNull();
        else expect(at).toBeCloseTo(best, 6);
      }
    }
  });
});
