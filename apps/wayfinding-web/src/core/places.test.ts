import { WAYFINDING_V2_PLACE_KINDS } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import {
  categoryGroups,
  destinationEntries,
  levelEntries,
  normaliseSearch,
  openingLevel,
  placeEntries,
  PLACE_CATEGORIES,
  searchPlaces,
  SEARCH_LIMIT,
  uncategorisedKinds,
  type PlaceEntry,
} from './places.ts';
import { devChecked, shoppingCentre } from './site.test-support.ts';

const CENTRE = shoppingCentre();
const LEVELS = levelEntries(CENTRE.map);
const PLACES = placeEntries(CENTRE.map, LEVELS);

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

  it('opens on the outdoor level at ordinal 0, where a visitor arrives', () => {
    expect(openingLevel(LEVELS)?.ref).toBe('outside');
    expect(openingLevel(levelEntries(devChecked().map))?.name).toBe('Ground');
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
      'Shops and food',
      'Toilets',
      'Lifts, stairs and entrances',
      'Information and help',
      'Services',
      'Parking',
      'Gates, docks and weighbridges',
    ]);
    expect(groups.reduce((sum, group) => sum + group.places.length, 0)).toBe(PLACES.length);
    const shops = groups[0];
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
