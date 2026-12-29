import type { WayfindingMapV2 } from '@tinnox/contracts';
import { checkWayfindingMapV2, wayfindingPlaceSearch } from '@tinnox/domain';
import { describe, expect, it } from 'vitest';
import { twoBuildings } from './buildings.test-support.ts';
import { deepLinkEvents } from './deep-link.ts';
import { parseFragment } from './fragment.ts';
import {
  levelEntries,
  openingLevel,
  pickerLevels,
  placeDetail,
  type LevelEntry,
} from './places.ts';
import {
  gpsLevel,
  INITIAL_SESSION,
  placeOf,
  reduceSession,
  siteOf,
  viewSession,
} from './session.ts';
import { checkedOf, devChecked, shoppingCentre } from './site.test-support.ts';
import { partsText } from './steps.ts';

const checked = checkedOf(twoBuildings());
const entries = (map: WayfindingMapV2) => levelEntries(checkedOf(map).map);
const refs = (levels: readonly LevelEntry[]) => levels.map((level) => level.ref);
const labels = (levels: readonly LevelEntry[]) => pickerLevels(levels).map((level) => level.label);

function named(east: string | null, west: string | null) {
  const map = twoBuildings();
  for (const { properties } of map.buildings.features)
    properties.name = properties.ref === 'east' ? east : west;
  return map;
}

it('passes the checker without a fault or warning, including at the doors and lifts', () => {
  expect(checkWayfindingMapV2(twoBuildings())).toMatchObject({ ok: true, warnings: [] });
});

describe('levels of the public map', () => {
  it('keeps the shopping centre and the yard exactly as they were', () => {
    const centre = levelEntries(shoppingCentre().map);
    expect(refs(centre)).toEqual(['b1', 'g', 'outside', 'l1', 'l2']);
    expect(labels(centre)).toEqual(['Level 2', 'Level 1', 'Ground', 'Car park', 'Outside']);
    expect(openingLevel(centre)?.ref).toBe('g');
    const yard = levelEntries(devChecked().map);
    expect(refs(yard)).toEqual(['ground']);
    expect(labels(yard)).toEqual(['Ground']);
    expect(openingLevel(yard)?.ref).toBe('ground');
  });

  it('ignores a hidden building and an empty footprint, leaving the original flat list', () => {
    const map = twoBuildings();
    for (const { properties } of map.buildings.features)
      if (properties.ref === 'west') properties.audience = 'hidden';
    for (const { properties } of map.levels.features)
      if (properties.building === 'west') properties.audience = 'hidden';
    for (const layer of [map.places, map.paths, map.areas])
      for (const { properties } of layer.features)
        if (properties.level.startsWith('west')) properties.audience = 'hidden';
    const [building] = map.buildings.features;
    if (!building) throw new Error('no building');
    map.buildings.features.push({
      ...building,
      properties: { ref: 'empty', name: null, audience: 'public' },
    });
    const site = siteOf(checkedOf(map));
    expect(JSON.stringify(site)).not.toContain('West Building');
    expect(site.places.some((p) => p.ref.startsWith('west'))).toBe(false);
    expect(labels(site.levels)).toEqual(['Level 2', 'Level 1', 'Ground', 'Courtyard', 'Roof deck']);
    expect(site.opening?.ref).toBe('east-g');
  });

  it('orders buildings as people count, highest first, including a building with one level', () => {
    const map = named('Hall 10', 'Hall 2');
    const [west] = map.buildings.features;
    const [outside] = map.levels.features;
    if (!west || !outside) throw new Error('no footprint');
    map.buildings.features.push({
      ...west,
      properties: { ref: 'hall', name: 'Hall 3', audience: 'public' },
    });
    map.levels.features.push({
      ...outside,
      properties: {
        ...outside.properties,
        building: 'hall',
        name: 'Basement',
        ref: 'solo',
        ordinal: -1,
        outdoor: false,
      },
    });
    const levels = entries(map);
    expect(refs(pickerLevels(levels))).toEqual([
      'west-1',
      'west-g',
      'solo',
      'roof',
      'east-2',
      'east-1',
      'east-g',
      'outside',
    ]);
    // A picker order must never become the order used by GPS.
    expect(refs(levels)).toEqual([
      'solo',
      'outside',
      'east-g',
      'west-g',
      'east-1',
      'west-1',
      'east-2',
      'roof',
    ]);
  });

  it('keeps a roof in its building and all unassigned levels last in their old order', () => {
    const map = twoBuildings();
    const [outside] = map.levels.features;
    if (!outside) throw new Error('no outside');
    for (const [ref, ordinal, outdoor] of [
      ['tunnel', -1, false],
      ['bridge', 1, false],
      ['park', -2, true],
    ] as const)
      map.levels.features.push({
        ...outside,
        properties: { ...outside.properties, ref, name: ref, ordinal, outdoor },
      });
    expect(refs(pickerLevels(entries(map)))).toEqual([
      'roof',
      'east-2',
      'east-1',
      'east-g',
      'west-1',
      'west-g',
      'bridge',
      'tunnel',
      'park',
      'outside',
    ]);
  });

  it('keeps two buildings of one name separate, breaking ties by building reference', () => {
    const levels = entries(named('Hall', 'Hall'));
    expect(refs(pickerLevels(levels))).toEqual([
      'roof',
      'east-2',
      'east-1',
      'east-g',
      'west-1',
      'west-g',
      'outside',
    ]);
    expect(labels(levels)).toEqual([
      'Roof deck, Hall',
      'Level 2, Hall',
      'Level 1, Hall (L1) (east-1)',
      'Ground, Hall (G) (east-g)',
      'Level 1, Hall (L1) (west-1)',
      'Ground, Hall (G) (west-g)',
      'Courtyard',
    ]);
    // The first level in the site's list now belongs to the second building in the picker.
    const swapped = levels.map((level) => ({
      ...level,
      buildingRef: level.buildingRef === 'east' ? 'z' : level.buildingRef,
    }));
    expect(openingLevel(swapped)?.ref).toBe('west-g');
  });

  it('labels even unique floors and uses the short name before the reference for duplicates', () => {
    const map = twoBuildings();
    for (const { properties } of map.levels.features)
      if (properties.ref === 'east-1') properties.name = 'Ground';
    expect(labels(entries(map))).toEqual([
      'Roof deck, East Building',
      'Level 2, East Building',
      'Ground, East Building (L1)',
      'Ground, East Building (G)',
      'Level 1, West Building',
      'Ground, West Building',
      'Courtyard',
    ]);
  });

  it('sorts one unnamed building under U, counting only buildings with public levels', () => {
    const map = named('Zebra', null);
    const [west] = map.buildings.features;
    if (!west) throw new Error('no building');
    map.buildings.features.push({ ...west, properties: { ...west.properties, ref: 'absent' } });
    expect(labels(entries(map))).toEqual([
      'Level 1, Unnamed building',
      'Ground, Unnamed building',
      'Roof deck, Zebra',
      'Level 2, Zebra',
      'Level 1, Zebra',
      'Ground, Zebra',
      'Courtyard',
    ]);
  });

  it('numbers unnamed buildings by reference even when the map lists them backwards', () => {
    const levels = entries(named(null, null));
    expect(pickerLevels(levels).map((level) => [level.ref, level.buildingName])).toEqual([
      ['roof', 'Unnamed building 1'],
      ['east-2', 'Unnamed building 1'],
      ['east-1', 'Unnamed building 1'],
      ['east-g', 'Unnamed building 1'],
      ['west-1', 'Unnamed building 2'],
      ['west-g', 'Unnamed building 2'],
      ['outside', null],
    ]);
    expect(labels(levels)).toContain('Ground, Unnamed building 2');
  });

  it('numbers references that sort alike the same way, whatever the order of the file', () => {
    const numbered = (backwards: boolean) => {
      const map = named(null, null);
      const refs = new Map(
        map.buildings.features.map(({ properties }, n) => [
          properties.ref,
          `hall-${n ? '01' : '1'}`,
        ]),
      );
      for (const { properties } of map.buildings.features)
        properties.ref = refs.get(properties.ref) ?? properties.ref;
      for (const { properties } of map.levels.features)
        if (properties.building !== null)
          properties.building = refs.get(properties.building) ?? properties.building;
      if (backwards) map.buildings.features.reverse();
      return new Map(entries(map).map((level) => [level.buildingRef, level.buildingName]));
    };
    expect(numbered(false).get('hall-01')).toBe('Unnamed building 1');
    expect(numbered(true)).toEqual(numbered(false));
  });
});

describe('what opens and what a visitor reads', () => {
  it('opens the first building with an indoor ground floor, otherwise falling back as before', () => {
    const levels = entries(named('Zoo', 'Arcade'));
    expect(openingLevel(levels)?.ref).toBe('west-g');
    const deck = levels.map((level) =>
      level.ref === 'west-g' ? { ...level, outdoor: true } : level,
    );
    expect(openingLevel(deck)?.ref).toBe('east-g');
    expect(openingLevel(levels.filter((level) => level.name !== 'Ground'))?.ref).toBe('outside');
    // An indoor bridge that belongs to no building does not come before the ground outside.
    const bridge = levels
      .filter((level) => level.buildingRef === null)
      .flatMap((level) => [{ ...level, ref: 'bridge', name: 'Bridge', outdoor: false }, level]);
    expect(openingLevel(bridge)?.ref).toBe('outside');
    const upper = levels.filter((level) => level.ordinal > 0);
    expect(openingLevel(upper)?.ref).toBe('east-1');
  });

  const loaded = reduceSession(INITIAL_SESSION, { type: 'map_loaded', checked });
  const site = siteOf(checked);
  const open = (values: string) =>
    deepLinkEvents(site, parseFragment('#t=' + 'A'.repeat(43) + values), null).reduce(
      reduceSession,
      loaded,
    );
  const trip = '&from=east-2-office&to=west-1-toilet';

  it('still lets a shared level and GPS decide, with the outdoor order unchanged', () => {
    expect(open(trip + '&level=west-g').shownLevel).toBe('west-g');
    expect(reduceSession(loaded, { type: 'start_chosen', start: { kind: 'gps' } }).shownLevel).toBe(
      'outside',
    );
    const map = twoBuildings();
    for (const { properties } of map.levels.features)
      if (properties.ref === 'outside') properties.ordinal = -1;
    expect(gpsLevel(siteOf(checkedOf(map)))?.ref).toBe('outside');
  });

  it.each(['walk', 'step_free'])(
    'names both buildings on each step line, leaving the %s sentences alone',
    (mode) => {
      const state = open(trip + (mode === 'step_free' ? '&step-free=1' : ''));
      expect(state.mode).toBe(mode);
      if (state.plan.kind !== 'route') throw new Error('no route');
      expect(state.plan.route.changes.map((change) => change.kind)).toEqual([
        'lift',
        'entrance',
        'entrance',
        'lift',
      ]);
      const view = viewSession(state, 0);
      expect(view.shownLevelLabel).toBe('Level 2, East Building');
      const from = 'Level 2, East Building';
      const east = 'Ground, East Building';
      const west = 'Ground, West Building';
      const to = 'Level 1, West Building';
      expect(view.steps.map((step) => [step.levelLabel, step.toLevelLabel])).toEqual([
        [from, null],
        [from, east],
        [east, null],
        [east, 'Courtyard'],
        ['Courtyard', null],
        ['Courtyard', west],
        [west, null],
        [west, to],
        [to, null],
        [to, null],
      ]);
      expect(view.steps.map((step) => step.text)).toEqual(
        state.plan.steps.map((step) =>
          step.parts.map((part) => (part.kind === 'text' ? part.text : part.name)).join(''),
        ),
      );
      const crossing = reduceSession(state, { type: 'level_shown', ref: 'outside' });
      expect(viewSession(crossing, 0).levelNotes.map(partsText)).toEqual([
        'Your route comes from Ground, East Building by the entrance.',
        'Your route continues on Ground, West Building by the entrance.',
      ]);
    },
  );

  it('tells Toilets apart in search, the places and the ordered stops', () => {
    const search = wayfindingPlaceSearch(site.destinations);
    const expected = ['Level 1, East Building', 'Level 1, West Building'];
    expect(search('Toilets').matches.map(placeDetail)).toEqual(expected);
    expect(search('West Building').total).toBe(0);
    const state = reduceSession(open('&from=east-2-office&to=east-1-toilet'), {
      type: 'stop_added',
      ref: 'west-1-toilet',
    });
    expect(
      viewSession(state, 0).stops.map((stop) => placeOf(state.site, stop.ref)?.levelLabel),
    ).toEqual(expected);
  });

  it('keeps the same near hints when a unique level gains its building', () => {
    const map = twoBuildings();
    for (const [ref, name, x] of [
      ['studio', 'Studio', 90],
      ['atm1', 'ATM', 29],
      ['atm2', 'ATM', 89],
    ] as const) {
      map.places.features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [135 + x / 100000, -30] },
        properties: {
          ref,
          name,
          level: 'east-2',
          kind: name === 'ATM' ? 'atm' : 'office',
          code: null,
          audience: 'public',
        },
      });
    }
    const twins = siteOf(checkedOf(map)).places.filter((p) => p.name === 'ATM');
    expect(twins.map(placeDetail)).toEqual([
      'Level 2, East Building · near Reception',
      'Level 2, East Building · near Studio',
    ]);
  });
});
