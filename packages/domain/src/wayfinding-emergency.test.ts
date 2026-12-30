// The one rule for emergency places (plan step 5.5, record 14.45): their order, the words that
// find them, and which is nearest. The map is `twoLevelMap`, whose times are in its header.
import {
  isWayfindingEmergencyKind,
  WAYFINDING_EMERGENCY_KINDS,
  WAYFINDING_V2_PLACE_KINDS,
  wayfindingEmergencyLabel,
  type WayfindingMapV2,
} from '@tinnox/contracts';
import { describe, expect, it, vi } from 'vitest';
import { checkWayfindingMapV2 } from './wayfinding-check-v2.ts';
import {
  nearestWayfindingEmergency,
  WAYFINDING_NEAREST_MAX_ROUTES,
  wayfindingEmergencyPlaces,
} from './wayfinding-emergency.ts';
import { buildWayfindingGraphV2 } from './wayfinding-graph-v2.ts';
import { twoLevelMap } from './wayfinding-maps.test-support.ts';
import {
  findWayfindingRouteV2,
  wayfindingWaysFromV2,
  type WayfindingEndV2,
} from './wayfinding-route-v2.ts';
import { wayfindingPlaceSearch } from './wayfinding-search.ts';
import { box, levelV2, mapV2, pathV2, placeV2 } from './wayfinding-v2.test-support.ts';

// The routes it asks for are counted; they are the real ones.
vi.mock('./wayfinding-route-v2.ts', { spy: true });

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
    ['defibrilator', ['aed', 'lobby']],
    ['defribillator', ['aed', 'lobby']],
    ['defibulator', ['aed', 'lobby']],
    ['difibrillator', ['aed', 'lobby']],
    ['nearest defibrillator', ['aed', 'lobby']],
    ['where is the closest AED', ['aed', 'lobby']],
    ['AED machine', ['aed', 'lobby']],
    ['1st aid', ['nurse']],
    ['first aid kit', ['nurse']],
    ['first aid room', ['nurse']],
    ['nearest first aid', ['nurse']],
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
    // Any word that begins "defib" means one; a word that only looks for one does not.
    ['defibx', ['aed', 'lobby']],
    ['nearest', []],
    ['kit', []],
  ])('%s', (query, expected) => {
    expect(refs(query)).toEqual(expected);
    // The kiosk's keyboard has no punctuation and no small letters.
    const typed = query.toUpperCase().replaceAll('-', ' ');
    expect(kiosk(typed).matches.map(({ ref }) => ref)).toEqual(expected);
  });

  it.each(['EXT', 'AUTO', 'MUS', 'ASS', 'POINT', 'EVAC', 'ROOM', 'MACHINE'])(
    'leaves %s to the names it is in',
    (typed) => {
      const signs = PLACES.filter(({ kind }) => isWayfindingEmergencyKind(kind));
      const shop = place('new', 'shop', `${typed}ra Barn`);
      const found = wayfindingPlaceSearch([...signs, shop], { joined: true })(typed);
      expect(found.matches).toEqual([shop]);
    },
  );

  it.each([
    ['DEF', 'Defiant Shoes'],
    ['EME', 'Emerald Jewellers'],
    ['FIR', 'Fir Tree Café'],
    ['MUSTER', 'Muster Street Deli'],
  ])('puts a name that begins with %s before them', (typed, name) => {
    const signs = PLACES.filter(({ kind }) => isWayfindingEmergencyKind(kind));
    const found = wayfindingPlaceSearch([...signs, place('new', 'shop', name)])(typed);
    expect(found.matches[0]?.name).toBe(name);
    expect(found.total).toBeGreaterThan(1);
  });

  it('takes them typed as one word on the kiosk', () => {
    expect(kiosk('FIRSTAID').matches.map(({ ref }) => ref)).toEqual(['nurse']);
  });

  it('finds an emergency phone by its name: the format has no kind for one', () => {
    const phone = place('phone', 'information', 'Emergency phone 3');
    const found = wayfindingPlaceSearch([...PLACES, phone])('emergency phone');
    expect(found.matches).toEqual([phone]);
  });

  it('keeps a place named by what was typed before those found by their kind alone', () => {
    const signs = Array.from({ length: 40 }, (_, at) => place(`s${at}`, 'aed', `Lobby ${at}`));
    const named = [
      place('ward', 'room', 'Emergency Department'),
      place('desk', 'office', 'Hospital Emergency'),
      place('hall', 'room', 'Fire Evacuation Office'),
      place('oval', 'assembly_point', 'Emergency Oval'),
    ];
    const ovals = Array.from({ length: 40 }, (_, at) =>
      place(`o${at}`, 'assembly_point', `Lawn ${at}`),
    );
    for (const joined of [false, true]) {
      const found = wayfindingPlaceSearch([...signs, ...ovals, ...named], { joined });
      const first = (query: string, count: number) =>
        found(query)
          .matches.slice(0, count)
          .map(({ ref }) => ref);
      expect(first('emergency', 4)).toEqual(['oval', 'ward', 'desk', 's0']);
      expect(first('emerg', 4)).toEqual(['oval', 'ward', 'desk', 's0']);
      // A word for one kind gives that kind first, as before: the office is not what is asked for.
      expect(first('evacuation', 2)).toEqual(['oval', 'o0']);
      expect(first('aed', 2)).toEqual(['s0', 's1']);
      expect(found('emergency').total).toBe(83);
    }
  });

  it.each(['meeting point', 'Meeting Points', 'muster point'])(
    'finds an assembly point by %s, and a meeting room by its name alone',
    (typed) => {
      const room = place('room', 'room', 'Meeting Room 1');
      for (const joined of [false, true]) {
        const found = wayfindingPlaceSearch([...PLACES, room], { joined });
        expect(found(typed).matches.map(({ ref }) => ref)).toEqual(['oval']);
        expect(found('meeting room').matches).toEqual([room]);
        expect(found('meeting').matches).toEqual([room]);
      }
    },
  );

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

  it('never gives one that visitors may not see', () => {
    const staff = placeV2('staff', 'g', 'aed', 'AED S', [90, 20], { audience: 'hidden' });
    expect(nearest(graphOf(staff, west)).ref).toBe('west');
    expect(nearest(graphOf(staff))).toEqual({ ref: null, offMap: false });
    // Nor do they take the turn of one that visitors may see.
    const many = Array.from({ length: WAYFINDING_NEAREST_MAX_ROUTES }, (_, n) =>
      placeV2(`s-${String(n)}`, 'g', 'aed', `S ${String(n)}`, [100 + n / 10, 20], {
        audience: 'hidden',
      }),
    );
    expect(nearest(graphOf(...many, west)).ref).toBe('west');
  });

  it('does not say that there is none when it has not asked them all', () => {
    // Past the most routes it asks for, all on the path that joins nothing; one more further off.
    const cutOff = Array.from({ length: WAYFINDING_NEAREST_MAX_ROUTES }, (_, n) =>
      placeV2(`i-${String(n)}`, 'g', 'aed', `Island ${String(n)}`, [21 + n / 10, 50]),
    );
    const far = placeV2('far', 'g', 'aed', 'Far', [395, 20]);
    expect(nearest(graphOf(...cutOff, far))).toEqual({ ref: null, offMap: false, cut: true });
    expect(nearest(graphOf(...cutOff))).toEqual({ ref: null, offMap: false });
    // Nor is it left open when the start itself is on no path: no place can be reached.
    const nowhere = { kind: 'position', level: 'g', lon: 0, lat: 0 } as const;
    expect(nearest(graphOf(...cutOff, far), { from: nowhere })).toEqual({
      ref: null,
      offMap: true,
    });
    // Given the ways, it asks for as many, and searches for none: a way costs little, but the
    // door of a place that has none is looked for at every question.
    const graph = graphOf(...cutOff, far);
    const wayTo = vi.fn(wayfindingWaysFromV2(graph, { from: INFO, profile: WALK }));
    const routes = vi.mocked(findWayfindingRouteV2).mockClear();
    expect(nearest(graph, { wayTo })).toEqual({ ref: null, offMap: false, cut: true });
    expect(wayTo).toHaveBeenCalledTimes(WAYFINDING_NEAREST_MAX_ROUTES);
    expect(routes).not.toHaveBeenCalled();
  });

  it('stops asking once no other can be nearer', () => {
    // One beside the start, then more than it may ask for, all further than the first way takes.
    const near = placeV2('near', 'g', 'aed', 'Near', [101, 20]);
    const rest = Array.from({ length: 300 }, (_, n) =>
      placeV2(`r-${String(n)}`, 'g', 'aed', `R ${String(n)}`, [300 + n / 4, 20]),
    );
    const graph = graphOf(near, ...rest);
    const routes = vi.mocked(findWayfindingRouteV2).mockClear();
    expect(nearest(graph)).toEqual({ ref: 'near', offMap: false });
    expect(routes).toHaveBeenCalledTimes(1);
  });

  describe('on open ground, where a place may stand far from its path', () => {
    // One path runs from `west` metres west of the start to the door of the other defibrillator.
    // A second leaves its west end, goes 12 m north and comes back to stand 12 m north of the
    // start, where the first defibrillator is: 12 m by the line, twice `west` and 12 m by the way.
    const yard = (west: number, other: readonly [number, number], modes: 'walk' | 'both') => {
      const map = mapV2({
        levels: [levelV2('yard', 0, box(-300, -100, 300, 100), { outdoor: true })],
        places: [
          placeV2('start', 'yard', 'information', 'Start', [0, 0]),
          placeV2('by-line', 'yard', 'aed', 'AED by line', [0, 12]),
          placeV2('by-path', 'yard', 'aed', 'AED by path', other),
        ],
        paths: [
          pathV2(
            'yard',
            [
              [-west, 0],
              [0, 0],
              [other[0], 0],
            ],
            { modes },
          ),
          pathV2(
            'yard',
            [
              [-west, 0],
              [-west, 12],
              [0, 12],
            ],
            { modes },
          ),
        ],
      });
      const checked = checkWayfindingMapV2(map);
      if (!checked.ok) throw new Error(checked.faults.map(({ message }) => message).join());
      return buildWayfindingGraphV2(checked.checked);
    };
    const START = { kind: 'place', ref: 'start' } as const;

    it('goes on asking while another may be nearer by where its way ends', () => {
      // 38 m to the first: 31.7 s. The other stands 40 m from the start, more than 31.7 s by
      // the line, but 40 m off its door, and the door is 5 m along the start's own path.
      expect(nearest(yard(13, [5, -40], 'walk'), { from: START }).ref).toBe('by-path');
    });

    it('goes on asking while a given way may set off from a path that stands in for the start’s', () => {
      // On foot 61.2 m to the first: 51 s. The other is 115.4 m off by the line. Its door is on
      // steps that join nothing, but a ramp comes within 52.5 m of it: 60 m, 50 s, from 2.9 m
      // beside the start.
      const map = mapV2({
        levels: [levelV2('yard', 0, box(-100, -100, 200, 200), { outdoor: true })],
        places: [
          placeV2('start', 'yard', 'information', 'Start', [0, 0]),
          placeV2('steps', 'yard', 'aed', 'AED on the steps', [61.2, 0]),
          placeV2('ramp', 'yard', 'aed', 'AED by the ramp', [0, 115.4]),
        ],
        paths: [
          pathV2(
            'yard',
            [
              [0, 0],
              [61.2, 0],
            ],
            { step_free: false },
          ),
          pathV2('yard', [
            [0, 2.9],
            [0, 62.9],
          ]),
          pathV2(
            'yard',
            [
              [50, 115.4],
              [60, 115.4],
            ],
            { step_free: false },
          ),
        ],
      });
      const checked = checkWayfindingMapV2(map);
      if (!checked.ok) throw new Error(checked.faults.map(({ message }) => message).join());
      const graph = buildWayfindingGraphV2(checked.checked);
      const walk = wayfindingWaysFromV2(graph, { from: START, profile: WALK });
      const stepFree = wayfindingWaysFromV2(graph, { from: START, profile: STEP_FREE });
      const wayTo = (to: WayfindingEndV2) => {
        const way = walk(to);
        return way.kind === 'route' ? way : stepFree(to);
      };
      expect(nearest(graph, { from: START, wayTo }).ref).toBe('ramp');
    });

    it('reckons the line at a vehicle’s pace for a vehicle', () => {
      // 100 m to the first: 24 s at 15 km/h. The other stands 89 m off, its door 80 m along the
      // path: 19.2 s. At walking pace 89 m could not be done in 24 s, and it would not be asked.
      const graph = yard(44, [80, -40], 'both');
      const car = { kind: 'vehicle', heightM: 2 } as const;
      expect(nearest(graph, { from: START, profile: car }).ref).toBe('by-path');
      expect(nearest(graph, { from: START }).ref).toBe('by-path');
    });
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
