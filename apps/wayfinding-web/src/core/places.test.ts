import {
  WAYFINDING_EMERGENCY_KINDS,
  WAYFINDING_V2_PLACE_KINDS,
  type WayfindingMapV2,
  type WayfindingPlaceV2,
} from '@tinnox/contracts';
import {
  normaliseWayfindingSearch as normaliseSearch,
  WAYFINDING_SEARCH_LIMIT as SEARCH_LIMIT,
  wayfindingPlaceSearch,
} from '@tinnox/domain';
import { describe, expect, it, vi } from 'vitest';
import { CATEGORY_ORDER } from './categories.ts';
import * as geometry from './geometry.ts';
import {
  categoryChoices,
  categoryGroups,
  destinationEntries,
  levelEntries,
  openingLevel,
  pickerLevels,
  placeDetail,
  placeEntries,
  PLACE_CATEGORIES,
  uncategorisedKinds,
  type PlaceEntry,
} from './places.ts';
import {
  at,
  checkedOf,
  devChecked,
  mapOf,
  place,
  road,
  shoppingCentre,
  shoppingCentreDocument,
} from './site.test-support.ts';
import { checkSite } from './site.ts';

const CENTRE = shoppingCentre();
const LEVELS = levelEntries(CENTRE.map);
const PLACES = placeEntries(CENTRE.map, LEVELS);
/** The domain's search as the page's picker asks it. */
const searchPlaces = (places: readonly PlaceEntry[], query: string, limit?: number) =>
  wayfindingPlaceSearch(places)(query, limit);

describe('the level picker', () => {
  it('lists the levels in ordinal order, by name, with the short name as a hint', () => {
    expect(LEVELS.map((level) => [level.name, level.shortName, level.ordinal])).toEqual([
      ['Car park', 'B1', -1],
      ['Ground', 'G', 0],
      ['Outside', 'Out', 0],
      ['Level 1', 'L1', 1],
      ['Level 2', 'L2', 2],
    ]);
    expect(LEVELS.map((level) => level.label)).toEqual(LEVELS.map((level) => level.name));
  });

  it("opens on a building's ground floor, not on the outdoor level beside it", () => {
    const ground = openingLevel(LEVELS);
    expect(ground).toMatchObject({ ref: 'g', ordinal: 0, outdoor: false });
    expect(ground?.buildingRef).not.toBeNull();
  });

  it('opens a site with no indoor level (the truck yard) on its outdoor level, as before', () => {
    const yard = levelEntries(devChecked().map);
    expect(yard.every((level) => level.outdoor)).toBe(true);
    expect(openingLevel(yard)).toMatchObject({ name: 'Ground', outdoor: true });
    // The centre without its indoor levels: its outdoor level of ordinal 0.
    expect(openingLevel(LEVELS.filter((level) => level.outdoor))?.ref).toBe('outside');
  });

  it('falls back to any level of ordinal 0, then to the lowest', () => {
    expect(openingLevel([])).toBeNull();
    const [lowest] = LEVELS;
    expect(openingLevel(LEVELS.filter((level) => level.ordinal !== 0))).toEqual(lowest);
  });

  it('adds the building to a name that two levels share', () => {
    const building = CENTRE.map.buildings.features[0]?.properties.name;
    const same = levelEntries({
      ...CENTRE.map,
      levels: {
        ...CENTRE.map.levels,
        features: CENTRE.map.levels.features.map((feature) =>
          feature.properties.ref === 'l1'
            ? { ...feature, properties: { ...feature.properties, name: 'Ground' } }
            : feature,
        ),
      },
    });
    const grounds = same.filter((level) => level.name === 'Ground');
    expect(grounds).toHaveLength(2);
    // The two are in one building: the short name tells them apart.
    expect(grounds.map((level) => level.label).sort()).toEqual(
      [`Ground, ${building ?? ''} (G)`, `Ground, ${building ?? ''} (L1)`].sort(),
    );
  });
});

describe('places', () => {
  it('lists every public place with its level, sorted as people count', () => {
    expect(PLACES).toHaveLength(CENTRE.map.places.features.length);
    const spaces = PLACES.filter((place) => place.name.startsWith('Space ')).map((p) => p.name);
    expect(spaces.slice(0, 3)).toEqual(['Space 01', 'Space 02', 'Space 03']);
    const desk = PLACES.find((place) => place.name === 'Information Desk');
    expect(desk).toMatchObject({ levelRef: 'g', levelLabel: 'Ground', kind: 'information' });
  });

  it('leaves the kiosks out of the destinations, and nothing else', () => {
    const withKiosk: PlaceEntry[] = [
      ...PLACES,
      { ...(PLACES[0] as PlaceEntry), ref: 'k', name: 'Kiosk', kind: 'kiosk' },
    ];
    expect(destinationEntries(withKiosk)).toHaveLength(PLACES.length);
    expect(destinationEntries(PLACES)).toHaveLength(PLACES.length);
  });
});

describe('landmarks for places listed alike', () => {
  function centreWithTwins() {
    const centre = shoppingCentreDocument() as WayfindingMapV2;
    const other = centre.places.features.find((p) => p.properties.ref === 'atm-g-2')!;
    other.properties.kind = 'toilet';
    other.properties.name = 'TOILETS';
    return centre;
  }

  function listed(document: WayfindingMapV2) {
    const { map } = checkedOf(document);
    return placeEntries(map, levelEntries(map));
  }

  it('tells twins apart ignoring case, leaving other levels and search alone', () => {
    const places = listed(centreWithTwins());
    expect(searchPlaces(places, 'Toilets').matches.map(placeDetail)).toEqual([
      'Ground · near Wren & Willow Books',
      'Ground · near Lantern Lane Pharmacy',
      'Level 1',
      'Level 2',
    ]);
    expect(searchPlaces(places, 'Lantern').matches.map((p) => p.name)).toEqual([
      'Lantern Lane Pharmacy',
    ]);
  });

  it('gives exactly the same hints with hidden places removed, even the nearest one', () => {
    const centre = centreWithTwins();
    const places = centre.places.features;
    const hidden = places.find((p) => p.properties.ref === 'plant-room')!;
    hidden.geometry = places.find((p) => p.properties.ref === 'toilets-g')!.geometry;
    // A hidden namesake must not disqualify the public landmark either.
    places.push({
      ...hidden,
      properties: { ...hidden.properties, ref: 'store', name: 'Wren & Willow Books' },
    });
    const withHidden = listed(centre);
    centre.places.features = places.filter((p) => p.properties.audience === 'public');
    expect(withHidden.map(placeDetail)).toEqual(listed(centre).map(placeDetail));
    expect(withHidden.map(placeDetail)).toContain('Ground · near Lantern Lane Pharmacy');
  });

  // Small maps with a different reference for each of the twins.
  function twin(n: number, east: number) {
    const feature = place('Toilets', 'toilet', at(east, 0));
    feature.properties.ref = `twin-${n}`;
    return feature;
  }

  function details(...features: WayfindingPlaceV2[]) {
    const map = mapOf([], features);
    return placeEntries(map, levelEntries(map))
      .filter((p) => p.ref.startsWith('twin-'))
      .map(placeDetail);
  }

  it('keeps distinct codes and categories, adding near last only to identical details', () => {
    const twins = [twin(1, 0), twin(2, 100), twin(3, 0), twin(4, 100)];
    for (const { properties } of twins) {
      properties.code = 'A';
      properties.category = 'services';
    }
    twins[2]!.properties.code = 'B';
    twins[3]!.properties.category = 'health';
    expect(
      details(...twins, place('West', 'gate', at(1, 0)), place('East', 'gate', at(99, 0))),
    ).toEqual([
      'Ground · Services · A · near West',
      'Ground · Services · A · near East',
      'Ground · Services · B',
      'Ground · Health and beauty · A',
    ]);
  });

  it('drops only a shared landmark, without trying a second choice', () => {
    expect(
      details(
        twin(1, 0),
        twin(2, 4),
        twin(3, 100),
        place('Shared', 'library', at(2, 0)),
        place('Spare', 'office', at(8, 0)),
        place('Bean Theory', 'cafe', at(105, 0)),
      ),
    ).toEqual(['Ground', 'Ground', 'Ground · near Bean Theory']);
  });

  it('gives none of three twins the landmark all three share', () => {
    expect(
      details(twin(1, 0), twin(2, 4), twin(3, 8), place('Shared', 'library', at(2, 0))),
    ).toEqual(['Ground', 'Ground', 'Ground']);
  });

  it.each([
    ['a doubled space', 'Food Court', 'Food  Court'],
    ['a no-break space', 'Food Court', 'Food\u00a0Court'],
    ['a composed accent', 'Cafe\u0301', 'Caf\u00e9'],
  ])('takes names that look the same for one name: %s', (_, one, other) => {
    const twins = [twin(1, 0), twin(2, 100)];
    const marks = [place('West', 'gate', at(3, 0)), place('East', 'gate', at(97, 0))];
    twins[0]!.properties.name = one;
    twins[1]!.properties.name = other;
    expect(details(...twins, ...marks).sort()).toEqual([
      'Ground · near East',
      'Ground · near West',
    ]);
    // As landmarks, the two would send both twins to the same words.
    const same = [place(one, 'cafe', at(1, 0)), place(other, 'cafe', at(99, 0))];
    same[1]!.properties.ref = 'other';
    expect(details(twin(1, 0), twin(2, 100), ...same)).toEqual(['Ground', 'Ground']);
  });

  it('looks in the box beyond when a landmark there can only tie', () => {
    const metre = 1 / geometry.distanceBetweenM([0, 0], [0, 1]);
    const here = twin(1, 0);
    here.geometry.coordinates = [0, 0];
    const north = (name: string, metres: number) => place(name, 'office', [0, metres * metre]);
    const marks = [
      ...[10, 20, 30, 40, 45].map((m, n) => north(n === 0 ? 'Beta' : `South ${String(m)}`, -m)),
      ...[10, 20, 30, 40, 45].map((m, n) => north(n === 0 ? 'Alpha' : `North ${String(m)}`, m)),
    ];
    const names = (flip: 1 | -1) => {
      for (const mark of marks) mark.geometry.coordinates[1] *= flip;
      return details(here, twin(2, 5000), ...marks);
    };
    expect(names(1)[0]).toBe('Ground · near Alpha');
    expect(names(-1)[0]).toBe('Ground · near Alpha');
  });

  it('uses straight-line metres, including 50 m but nothing further', () => {
    // Start at latitude zero to put a landmark exactly on the boundary, without rounding.
    const metre = 1 / geometry.distanceBetweenM([0, 0], [0, 1]);
    const west = twin(1, 0);
    const east = twin(2, 100);
    west.geometry.coordinates = [0, 0];
    east.geometry.coordinates = [100 * metre, 0];
    const edge = place('West', 'dock', [0, 50 * metre]);
    const far = place('Far', 'gate', [140 * metre, 31 * metre]);
    expect(details(west, east, edge, far)).toEqual(['Ground · near West', 'Ground']);
  });

  it('uses just the eleven landmark kinds', () => {
    const eligible = WAYFINDING_V2_PLACE_KINDS.filter((kind) =>
      details(twin(1, 0), twin(2, 100), place('Here', kind, at(1, 0))).includes(
        'Ground · near Here',
      ),
    );
    expect(eligible.sort()).toEqual([
      'cafe',
      'dock',
      'entrance',
      'food',
      'gate',
      'information',
      'library',
      'office',
      'room',
      'shop',
      'weighbridge',
    ]);
  });

  it('rejects a landmark sharing a name with any kind on its level, ignoring case', () => {
    const other = place('CAFE', 'atm', at(200, 0));
    other.properties.ref = 'other';
    const features = [
      twin(1, 0),
      twin(2, 100),
      place('Cafe', 'cafe', at(1, 0)),
      other,
      place('Bank', 'office', at(6, 0)),
    ];
    expect(details(...features)).toEqual(['Ground · near Bank', 'Ground']);
    other.properties.level = 'upstairs';
    other.geometry.coordinates = at(100, 0);
    other.properties.kind = 'shop';
    expect(details(...features)).toEqual(['Ground · near Cafe', 'Ground']);
  });

  it.each(WAYFINDING_EMERGENCY_KINDS)('never hints or names %s, even when nearest', (kind) => {
    const twins = [twin(1, 0), twin(2, 100)];
    const marks = [place('West', 'room', at(5, 0)), place('East', 'food', at(95, 0))];
    expect(details(...twins, ...marks, place('Help', kind, at(0, 0)))).toEqual([
      'Ground · near West',
      'Ground · near East',
    ]);
    for (const { properties } of twins) properties.kind = kind;
    expect(details(...twins, ...marks)).toEqual(details(...twins));
  });

  it('leaves the emergency row alone when its own name already says what it is', () => {
    const aid = twin(1, 0);
    const room = twin(2, 100);
    aid.properties.kind = 'first_aid';
    room.properties.kind = 'room';
    aid.properties.name = 'First Aid';
    room.properties.name = 'First Aid';
    expect(
      details(aid, room, place('West', 'gate', at(1, 0)), place('East', 'gate', at(99, 0))),
    ).toEqual(['Ground', 'Ground · near East']);
  });

  it('breaks ties by name then reference, even with the places reversed', () => {
    // These two distinct names compare equal in the list's numeric sort.
    const first = place('Shop 02', 'shop', at(10, 0));
    const second = place('Shop 2', 'shop', at(-10, 0));
    first.properties.ref = 'a';
    second.properties.ref = 'b';
    const later = place('Zulu', 'entrance', at(90, 0));
    later.properties.ref = 'a1';
    const features = [
      twin(1, 0),
      twin(2, 100),
      second,
      first,
      later,
      place('Alpha', 'information', at(90, 0)),
      // Put the two tied shops in different halves of the index.
      ...Array.from({ length: 6 }, (_, n) =>
        place(`Far ${n}`, 'office', at(n < 4 ? -100 : 250, 0)),
      ),
    ];
    const expected = ['Ground · near Shop 02', 'Ground · near Alpha'];
    expect(details(...features)).toEqual(expected);
    expect(details(...features.reverse())).toEqual(expected);

    // Even the references can tie in numeric order, at the very same point.
    first.properties.ref = 'room-01';
    second.properties.ref = 'room-1';
    second.geometry = first.geometry;
    expect(details(...features)).toEqual(expected);
    expect(details(...features.reverse())).toEqual(expected);
  });

  it('hints a group of 20 but skips the whole group of 21', () => {
    const twins = Array.from({ length: 21 }, (_, n) => twin(n, n * 10));
    const offices = twins.map((_, n) => place(`Office ${n}`, 'office', at(n * 10, 1)));
    expect(details(...twins.slice(0, 20), ...offices)).toEqual(
      twins.slice(0, 20).map((_, n) => `Ground · near Office ${n}`),
    );
    expect(details(...twins, ...offices)).toEqual(twins.map(() => 'Ground'));
  });

  it.each(['a dense grid', 'two parallel rows'])(
    'bounds distance calculations for thousands of places in %s',
    (layout) => {
      const features: WayfindingPlaceV2[] = [];
      const grid = layout === 'a dense grid';
      for (let n = 0; n < 2048; n++) {
        const x = grid ? n % 64 : n * 0.02;
        const y = grid ? Math.floor(n / 64) : 0;
        const bay = place(`Bay ${Math.floor(n / 2)}`, 'parking', at(x, y));
        bay.properties.ref = `bay-${n}`;
        features.push(bay, place(`Office ${n}`, 'office', at(x, grid ? y + 0.2 : 45)));
      }
      const map = mapOf([road([at(0, 0), at(64, 0)])], features);
      const distance = geometry.distanceBetweenM;
      let calls = 0;
      const spy = vi.spyOn(geometry, 'distanceBetweenM').mockImplementation((a, b) => {
        // Stop a regression before the spy records millions of pairs.
        if (++calls > 32 * features.length) throw new Error('too many distance calculations');
        return distance(a, b);
      });
      try {
        const entries = placeEntries(map, levelEntries(map));
        expect(entries.filter((p) => p.kind === 'parking').map(placeDetail)).toEqual(
          Array.from({ length: 2048 }, (_, n) => `Ground · near Office ${n}`),
        );
        expect(calls).toBeGreaterThanOrEqual(2048);
      } finally {
        spy.mockRestore();
      }
    },
  );
});

describe('categories', () => {
  it('puts every place kind in exactly one category', () => {
    expect(uncategorisedKinds()).toEqual([]);
    const listed = PLACE_CATEGORIES.flatMap((category) => category.kinds);
    expect(new Set(listed).size).toBe(listed.length);
    expect([...listed].sort()).toEqual([...WAYFINDING_V2_PLACE_KINDS].sort());
  });

  it('groups the places plainly, leaving out a group with none, in a fixed order', () => {
    const groups = categoryGroups(PLACES);
    expect(groups.map((group) => group.heading)).toEqual([
      'Emergency and first aid',
      'Shops and food',
      'Toilets',
      'Lifts, stairs and entrances',
      'Information and help',
      'Services',
      'Parking',
      'Gates, docks and weighbridges',
    ]);
    expect(groups.reduce((sum, group) => sum + group.places.length, 0)).toBe(PLACES.length);
    // Defibrillators, then first aid, then where to assemble, whatever their names.
    expect(groups[0]?.places.map((place) => place.kind)).toEqual(['aed', 'first_aid']);
    const shops = groups[1];
    expect(shops?.places.every((place) => ['shop', 'food', 'cafe'].includes(place.kind))).toBe(
      true,
    );
  });
});

describe('search', () => {
  it('finds a place by a word of its name, whatever the capitals and punctuation', () => {
    // A name that starts with the word comes first.
    expect(searchPlaces(PLACES, 'TEA').matches.map((place) => place.name)).toEqual([
      'Teal Tea Bar',
      'Tansy Tea House',
    ]);
    expect(searchPlaces(PLACES, 'wren willow').matches.map((p) => p.name)).toEqual([
      'Wren & Willow Books',
    ]);
    expect(searchPlaces(PLACES, "gilly's").matches.map((p) => p.name)).toEqual(["Gilly's Music"]);
  });

  it('finds a place by its code, best first', () => {
    expect(searchPlaces(PLACES, 'L2.S08').matches.map((place) => place.name)).toEqual([
      'Teal Tea Bar',
    ]);
    expect(searchPlaces(PLACES, 'l2 s08').total).toBe(1);
  });

  it('puts a name that starts with the words before one that only has them inside', () => {
    const result = searchPlaces(PLACES, 'space 1');
    expect(result.matches[0]?.name).toBe('Space 10');
    // Equal matches go by name.
    expect(searchPlaces(PLACES, 'gift').matches.map((p) => p.name)).toEqual([
      'Gumnut Gifts',
      'Gwindle Gifts',
    ]);
  });

  it('ignores accents, and matches nothing for an empty or unmatched query', () => {
    expect(normaliseSearch('  Café   Élan! ')).toBe('cafe elan');
    expect(searchPlaces(PLACES, '').matches).toEqual([]);
    expect(searchPlaces(PLACES, '   ').total).toBe(0);
    expect(searchPlaces(PLACES, 'zzzz').total).toBe(0);
  });

  it('lists at most the limit, and says how many there were', () => {
    const result = searchPlaces(PLACES, 'space', 10);
    expect(result.total).toBeGreaterThan(10);
    expect(result.matches).toHaveLength(10);
    expect(searchPlaces(PLACES, 'space').matches.length).toBeLessThanOrEqual(SEARCH_LIMIT);
  });

  it('does not read a query as anything but text', () => {
    for (const query of ['.*', '(', '[a-z]+', '\\', '$&', '<img src=x>']) {
      expect(() => searchPlaces(PLACES, query)).not.toThrow();
    }
    expect(searchPlaces(PLACES, '.*').total).toBe(0);
  });
});

describe('the categories of the look (plan 5.2.1)', () => {
  /** The shopping centre with categories written in: on some places, and on some shops' areas. */
  function categorised(
    places: Readonly<Record<string, string>>,
    areas: Readonly<Record<string, string>>,
  ) {
    const document = shoppingCentreDocument() as {
      places: { features: { properties: { name: string; category?: string } }[] };
      areas: { features: { properties: { name?: string | null; category?: string } }[] };
    };
    for (const { properties } of document.places.features) {
      const category = places[properties.name];
      if (category !== undefined) properties.category = category;
    }
    for (const { properties } of document.areas.features) {
      const category = areas[properties.name ?? ''];
      if (category !== undefined) properties.category = category;
    }
    const checked = checkSite({ kind: 'v2', document });
    if (!checked.ok) throw new Error(checked.faults.join('\n'));
    return placeEntries(checked.checked.map, levelEntries(checked.checked.map));
  }

  it('lists none for a map with no categories: no category buttons', () => {
    expect(PLACES.every((place) => place.category === null)).toBe(true);
    expect(categoryChoices(PLACES)).toEqual([]);
    expect(categoryChoices(placeEntries(devChecked().map, levelEntries(devChecked().map)))).toEqual(
      [],
    );
  });

  it('lists only the categories the map uses, in their order, each with its places', () => {
    const places = categorised(
      { 'Copper Kettle Cafe': 'food', 'Marlow Threads': 'fashion', 'Rivet Denim': 'fashion' },
      {},
    );
    const choices = categoryChoices(places);
    expect(choices.map((choice) => choice.category)).toEqual(['fashion', 'food']);
    expect(choices.map((choice) => choice.name)).toEqual(['Fashion', 'Food and drink']);
    expect(choices[0]?.places.map((place) => place.name)).toEqual([
      'Marlow Threads',
      'Rivet Denim',
    ]);
    expect(choices[1]?.places.map((place) => place.name)).toEqual(['Copper Kettle Cafe']);
    // The order is CATEGORY_ORDER's, whatever order the places come in.
    const all = categoryChoices(
      CATEGORY_ORDER.map((category, n) => ({ ...PLACES[n % PLACES.length]!, category })).reverse(),
    );
    expect(all.map((choice) => choice.category)).toEqual(CATEGORY_ORDER);
  });

  it('gives a shop with none of its own the category of the shop it is the door of', () => {
    // The demo puts each shop's place on the corridor, 1.5 m outside the shop's shape.
    const places = categorised(
      { 'Juniper Optical': 'health' },
      {
        'Marlow Threads': 'fashion',
        'Juniper Optical': 'fashion',
        Toilets: 'services',
      },
    );
    const byName = (name: string) => places.find((place) => place.name === name);
    expect(byName('Marlow Threads')?.category).toBe('fashion');
    // Its own category wins over its area's.
    expect(byName('Juniper Optical')?.category).toBe('health');
    // Only a place that trades takes one from an area: a toilet does not.
    expect(byName('Toilets')?.category).toBeNull();
    // A shop beside one with a category, but at no door of it, takes none.
    expect(byName('Gwindle Gifts')?.category).toBeNull();
  });

  it('says the level, the category and the code under a place', () => {
    const places = categorised({ 'Marlow Threads': 'fashion' }, {});
    const marlow = places.find((place) => place.name === 'Marlow Threads');
    if (marlow === undefined) throw new Error('no Marlow Threads');
    expect(placeDetail(marlow)).toBe(`Ground · Fashion · ${marlow.code}`);
    expect(placeDetail({ ...marlow, category: null, code: null })).toBe('Ground');
  });
});

describe('the level picker’s order', () => {
  it('stacks a building’s levels highest first, then the outdoor levels', () => {
    expect(pickerLevels(LEVELS).map((level) => level.shortName)).toEqual([
      'L2',
      'L1',
      'G',
      'B1',
      'Out',
    ]);
    expect(pickerLevels([])).toEqual([]);
  });
});
