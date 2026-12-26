import { WAYFINDING_V2_PLACE_KINDS } from '@tinnox/contracts';
import {
  normaliseWayfindingSearch as normaliseSearch,
  WAYFINDING_SEARCH_LIMIT as SEARCH_LIMIT,
  wayfindingPlaceSearch,
} from '@tinnox/domain';
import { describe, expect, it } from 'vitest';
import { CATEGORY_ORDER } from './categories.ts';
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
import { devChecked, shoppingCentre, shoppingCentreDocument } from './site.test-support.ts';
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
