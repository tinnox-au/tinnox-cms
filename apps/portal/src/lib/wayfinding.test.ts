import { WAYFINDING_V2_LIMITS } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import {
  inventedFormat1,
  inventedHall,
  inventedMap,
  withRoom,
} from '../features/wayfinding/wayfinding.test-support.ts';
import {
  checkPickedFiles,
  checkStoredDocument,
  filesTooLarge,
  findingsFromApi,
  hiddenLines,
  IMDF_NOT_YET,
  linkLabelError,
  mapErrorsFromApi,
  mapFieldErrors,
  placesByLevel,
  previewLine,
  publicChange,
  reachLine,
  shortHost,
  type MapFileCheck,
} from './wayfinding.ts';

const file = (name: string, value: unknown) => ({ name, text: JSON.stringify(value) });

function passed(check: MapFileCheck): Extract<MapFileCheck, { ok: true }> {
  if (!check.ok) throw new Error(`refused: ${JSON.stringify(check.faults)}`);
  return check;
}

describe('the import check in the browser (plan 6.2)', () => {
  it('passes a format 2 map and previews its public part, with what is left out', () => {
    const check = passed(checkPickedFiles([file('yard.json', inventedMap())]));
    expect(check.format).toBe(2);
    expect(check.preview.shown).toMatchObject({ levels: 1, places: 2, paths: 1 });
    expect(check.preview.hidden).toMatchObject({ levels: 0, places: 1, paths: 1 });
    expect(previewLine(check.preview)).toBe('2 places on 1 level, 1 path');
    expect(hiddenLines(check.preview)).toEqual(['Places: 1 hidden', 'Paths: 1 hidden']);
    // The places a link may start at: only the public ones, by level and name.
    expect(check.preview.places.map((place) => place.ref)).toEqual(['front-gate', 'kiosk']);
    expect(check.preview.places[1]).toEqual({
      ref: 'kiosk',
      name: 'Visitor kiosk',
      level: 'Ground',
      levelRef: 'ground',
      code: null,
    });
    // The reachability of the public part, one line per profile that serves a place.
    expect(check.preview.reach.map(reachLine)).toContain('On foot: all 2 places reach each other');
  });

  it('converts a format 1 map of three files, told apart by their names, and checks it as format 2', () => {
    const { roads, places, areas } = inventedFormat1();
    const check = passed(
      checkPickedFiles([
        file('Yard places.geojson', places),
        file('Yard roads.geojson', roads),
        file('Yard areas.geojson', areas),
      ]),
    );
    expect(check.format).toBe(1);
    expect(check.preview.shown.places).toBe(2);
    expect(check.preview.hidden.places).toBe(0);
    // Without an areas file: a format 1 map may have none.
    expect(
      checkPickedFiles([file('roads.geojson', roads), file('places.geojson', places)]).ok,
    ).toBe(true);
  });

  it('lists a fault with its layer, its feature, its reference and what to do', () => {
    const map = inventedMap();
    // A place far from every path: the checker refuses it (place_far_from_path).
    (
      map['places'] as { features: { geometry: { coordinates: number[] } }[] }
    ).features[1]!.geometry.coordinates = [135.0009, -29.9996];
    const check = checkPickedFiles([file('yard.json', map)]);
    expect(check.ok).toBe(false);
    if (check.ok) return;
    const fault = check.faults.find((item) => item.code === 'place_far_from_path');
    expect(fault).toMatchObject({ where: 'Places, feature 2', feature: 'kiosk' });
    expect(fault?.message.length).toBeGreaterThan(20);
  });

  it('refuses a downloaded map with a feature that names no layer of it, and judges the rest', () => {
    const gate = { type: 'Feature', geometry: null, properties: { layer: 'places' } };
    const read = (features: unknown, format: unknown = 2) => {
      const map = { type: 'FeatureCollection', format, features };
      const check = checkPickedFiles([file('map.geojson', map)]);
      return check.ok ? [] : check.faults;
    };
    for (const properties of [{ layer: 'rooms' }, { layer: '__proto__' }, {}, null]) {
      const [fault] = read([gate, { ...gate, properties }]);
      expect(fault?.message).toMatch(/^Feature 2 of this file does not say which layer/);
      expect(fault?.where).toBe('map.geojson');
    }
    expect(read([null])[0]?.message).toMatch(/^Feature 1 of this file/);
    // What the layers hold is the checker's to judge, as for a document.
    expect(read([gate])[0]?.message).not.toMatch(/of this file/);
    expect(read([], 3)[0]?.where).toBe('The whole map');
  });

  it('says what to do with what it cannot read', () => {
    const one = (name: string, text: string) => checkPickedFiles([{ name, text }]);
    const faultOf = (check: MapFileCheck) => (check.ok ? null : check.faults[0]);
    expect(faultOf(one('yard.json', '{ not json'))?.message).toMatch(/^This file is not JSON/);
    expect(faultOf(one('yard.json', '{}'))?.where).toBe('The whole map');
    // One layer of a format 1 map alone.
    expect(faultOf(one('roads.geojson', JSON.stringify(inventedFormat1().roads)))?.message).toMatch(
      /three files/,
    );
    expect(faultOf(checkPickedFiles([]))?.message).toBe('Choose the map file to import.');
    // An IMDF archive, not read in this step.
    expect(faultOf(one('venue.zip', 'PK'))?.message).toBe(IMDF_NOT_YET);
    // Format 1 files that are not named after their layer, or a missing roads file.
    const { places } = inventedFormat1();
    const unnamed = checkPickedFiles([file('a.geojson', places), file('b.geojson', places)]);
    expect(unnamed.ok ? [] : unnamed.faults.map((f) => f.where)).toEqual([
      'a.geojson',
      'b.geojson',
    ]);
    const missing = checkPickedFiles([file('places.geojson', places), file('areas.json', places)]);
    expect(missing.ok ? [] : missing.faults.map((f) => f.message)).toEqual([
      'The roads file is missing. Choose it together with the others.',
    ]);
  });

  it('refuses files larger than any map before reading them', () => {
    // The largest document, downloaded as GeoJSON: 21 bytes more for each of 20,000 features.
    const largest = WAYFINDING_V2_LIMITS.maxDocumentBytes + 420_000;
    expect(filesTooLarge([largest])).toBe(false);
    expect(filesTooLarge([largest, 1])).toBe(true);
  });
});

describe('the server refusal, listed the same way', () => {
  it('reads the layer, the feature and the code from each detail', () => {
    expect(
      findingsFromApi([
        {
          path: 'paths.features.3',
          message: 'Two paths cross without a junction. Split them. (paths_cross)',
        },
        { path: 'map', message: 'Nothing is public. (nothing_public)' },
        { path: 'document', message: 'The file is not JSON.' },
      ]),
    ).toEqual([
      {
        key: '0:paths.features.3',
        where: 'Paths, feature 4',
        feature: null,
        message: 'Two paths cross without a junction. Split them.',
        code: 'paths_cross',
      },
      {
        key: '1:map',
        where: 'The whole map',
        feature: null,
        message: 'Nothing is public.',
        code: 'nothing_public',
      },
      {
        key: '2:document',
        where: 'The whole map',
        feature: null,
        message: 'The file is not JSON.',
        code: null,
      },
    ]);
  });
});

describe('the forms', () => {
  it('judges a map name and public title as the API does', () => {
    expect(mapFieldErrors({ name: 'Campus', publicTitle: 'Campus map', siteId: '' })).toEqual({});
    expect(mapFieldErrors({ name: '  ', publicTitle: '', siteId: '' })).toEqual({
      name: 'Enter a name.',
      publicTitle: 'Enter the title visitors see.',
    });
    expect(mapFieldErrors({ name: 'a', publicTitle: 'x'.repeat(81), siteId: '' })).toEqual({
      publicTitle: 'The public title can be at most 80 characters.',
    });
    expect(mapFieldErrors({ name: 'a\u0007b', publicTitle: 'ok', siteId: '' })).toEqual({
      name: 'The name must be one line of plain text.',
    });
    expect(linkLabelError('')).toBe('Enter where the code will be shown.');
    expect(linkLabelError('Gate 3 screen')).toBeUndefined();
  });

  it('puts the server field details on their fields', () => {
    expect(
      mapErrorsFromApi([
        { path: 'siteId', message: 'The site was not found.' },
        { path: 'other', message: 'ignored' },
      ]),
    ).toEqual({ siteId: 'The site was not found.' });
  });

  it('writes the host of an address under its code (threat T27)', () => {
    expect(shortHost('https://map.tinnox-one.com.au/#t=abc')).toBe('map.tinnox-one.com.au');
    expect(shortHost('http://localhost:5175/#t=abc')).toBe('localhost:5175');
    expect(shortHost('not an address')).toBeNull();
  });
});

describe('what a publish changes for visitors: the public part next against the one they see now (T24)', () => {
  type Loose = Record<
    'levels' | 'areas' | 'places' | 'paths' | 'connectors',
    { features: { type: 'Feature'; geometry: unknown; properties: Record<string, unknown> }[] }
  >;
  /** The yard with a room round the kiosk, changed by `change`, as the browser checks it. */
  const yard = (change: (map: Loose) => void = () => undefined) => {
    const map = withRoom(inventedMap(), 'Store') as unknown as Loose;
    change(map);
    return checkStoredDocument(map).preview;
  };
  const set = (layer: keyof Loose, index: number, properties: Record<string, unknown>) => {
    return (map: Loose) => {
      Object.assign(map[layer].features[index]?.properties ?? {}, properties);
    };
  };
  const both =
    (...changes: ((map: Loose) => void)[]) =>
    (map: Loose) => {
      for (const change of changes) change(map);
    };
  const NOTHING = {
    places: [],
    renamed: [],
    reused: [],
    moved: [],
    areas: [],
    renamedAreas: [],
    emptyLevels: [],
    paths: 0,
    connectors: 0,
    steppedPaths: 0,
    steppedConnectors: 0,
  };

  it('says nothing of a version that shows what visitors see now', () => {
    expect(publicChange(yard(), yard())).toEqual(NOTHING);
    // What a version hides is said elsewhere, as what it takes away.
    const hidden = both(
      set('areas', 0, { audience: 'hidden' }),
      set('places', 1, { audience: 'hidden' }),
    );
    expect(publicChange(yard(hidden), yard())).toEqual(NOTHING);
  });

  it('names a place, and a room, that visitors do not see now, and counts a path', () => {
    const now = yard(
      both(set('areas', 0, { audience: 'hidden' }), set('places', 1, { audience: 'hidden' })),
    );
    // The plant room at the end of the second path, and that path, are public next.
    const next = yard(
      both(set('places', 2, { audience: 'public' }), set('paths', 1, { audience: 'public' })),
    );
    const change = publicChange(next, now);
    // By level and then name.
    expect(change.places.map(({ ref }) => ref)).toEqual(['plant', 'kiosk']);
    expect(change.areas).toEqual([{ ref: 'room', label: '“Store” (Ground)' }]);
    expect([change.paths, change.connectors]).toEqual([1, 0]);
    expect([change.renamed, change.renamedAreas]).toEqual([[], []]);
  });

  it('with nothing published, everything public is new: compared with an empty map', () => {
    const change = publicChange(yard(), null);
    expect(change.places.map(({ ref }) => ref)).toEqual(['front-gate', 'kiosk']);
    expect(change.areas).toEqual([{ ref: 'room', label: '“Store” (Ground)' }]);
    expect([change.paths, change.connectors]).toEqual([1, 0]);
  });

  it('lists a place with another name, code or level, and a room with another name', () => {
    const next = yard(
      both(
        set('places', 0, { name: 'North gate' }),
        set('places', 1, { code: 'G.1' }),
        set('areas', 0, { name: 'Cash office' }),
      ),
    );
    const change = publicChange(next, yard());
    expect(change.renamed).toEqual([
      { ref: 'front-gate', from: 'Front gate (Ground)', to: 'North gate (Ground)' },
      { ref: 'kiosk', from: 'Visitor kiosk (Ground)', to: 'Visitor kiosk G.1 (Ground)' },
    ]);
    expect(change.renamedAreas).toEqual([
      { ref: 'room', from: '“Store” (Ground)', to: '“Cash office” (Ground)' },
    ]);
    expect([change.places, change.areas]).toEqual([[], []]);
    // A level with another name moves every place and room on it.
    const renamedLevel = publicChange(yard(set('levels', 0, { name: 'Yard' })), yard());
    expect(renamedLevel.renamed).toHaveLength(2);
    expect(renamedLevel.renamedAreas).toEqual([
      { ref: 'room', from: '“Store” (Ground)', to: '“Store” (Yard)' },
    ]);
  });

  it('names a place visitors see now that gets another use, by both uses', () => {
    // The kiosk becomes a defibrillator: a visitor is sent to one that may not be there.
    const change = publicChange(yard(set('places', 1, { kind: 'aed' })), yard());
    expect(change.reused).toEqual([
      { ref: 'kiosk', label: 'Visitor kiosk (Ground)', from: 'information', to: 'aed' },
    ]);
    expect([change.places, change.renamed, change.moved]).toEqual([[], [], []]);
    // A place that is new has no use to change.
    expect(publicChange(yard(set('places', 1, { kind: 'aed' })), null).reused).toEqual([]);
  });

  it('names a place that moves by a metre or more, with how far, and not one that moves less', () => {
    const moveTo = (index: number, lon: number) => (map: Loose) => {
      const point = map.places.features[index]?.geometry as { coordinates: number[] };
      point.coordinates[0] = lon;
    };
    // At 30 degrees south, 0.0001 degrees of longitude are 9.6 m and 0.000005 are half a metre.
    const next = yard(both(moveTo(0, 135.00011), moveTo(1, 135.000295)));
    const change = publicChange(next, yard());
    expect(change.moved).toEqual([{ ref: 'front-gate', label: 'Front gate (Ground): 10 m' }]);
    expect([change.places, change.renamed, change.reused]).toEqual([[], [], []]);
  });

  it('names a level that becomes public with no place or room on it', () => {
    const roof = (audience: 'public' | 'hidden') => (map: Loose) => {
      const [ground] = map.levels.features;
      if (ground === undefined) throw new Error('yard');
      map.levels.features.push({
        ...ground,
        properties: {
          ...ground.properties,
          ref: 'roof',
          ordinal: 1,
          name: 'Roof',
          short_name: 'R',
          audience,
        },
      });
    };
    const named = [{ ref: 'roof', label: 'Roof' }];
    expect(publicChange(yard(roof('public')), yard(roof('hidden'))).emptyLevels).toEqual(named);
    expect(publicChange(yard(roof('public')), yard()).emptyLevels).toEqual(named);
    // With nothing published every level is new: one with places is named by them, this one here.
    expect(publicChange(yard(roof('public')), null).emptyLevels).toEqual(named);
    // Not a level visitors see now, and not one a place or a room is on.
    expect(publicChange(yard(roof('public')), yard(roof('public'))).emptyLevels).toEqual([]);
    expect(publicChange(yard(), null).emptyLevels).toEqual([]);
  });

  it('counts the paths and connectors visitors use now that stop being step-free', () => {
    const steps = set('paths', 0, { step_free: false });
    const change = publicChange(yard(steps), yard());
    expect([change.steppedPaths, change.steppedConnectors]).toEqual([1, 0]);
    expect([change.paths, change.connectors]).toEqual([0, 0]);
    // Not one that becomes step-free, and not one that is new.
    expect(publicChange(yard(), yard(steps)).steppedPaths).toBe(0);
    expect(publicChange(yard(steps), null).steppedPaths).toBe(0);
    // The hall's lift, which a wheelchair can no longer take.
    const hall = (stepFree: boolean) => {
      const map = inventedHall() as unknown as Loose;
      set('connectors', 0, { step_free: stepFree })(map);
      return checkStoredDocument(map).preview;
    };
    const lift = publicChange(hall(false), hall(true));
    expect([lift.steppedPaths, lift.steppedConnectors]).toEqual([0, 1]);
  });

  it('names a room with no name by what it is', () => {
    expect(publicChange(yard(set('areas', 0, { name: null })), null).areas).toEqual([
      { ref: 'room', label: 'A room with no name (Ground)' },
    ]);
  });

  it('counts a public connector that visitors get only when the level it leads to is shown', () => {
    // A deck over the yard, hidden with all that is on it, and public stairs up to it: the
    // public part leaves the stairs out while only one of their levels is public.
    const deck = (audience: 'public' | 'hidden') => (map: Loose) => {
      const [ground] = map.levels.features;
      const [, path] = map.paths.features;
      const [, , plant] = map.places.features;
      if (ground === undefined || path === undefined || plant === undefined)
        throw new Error('yard');
      map.levels.features.push({
        type: 'Feature',
        geometry: ground.geometry,
        properties: {
          ...ground.properties,
          ref: 'deck',
          ordinal: 1,
          name: 'Deck',
          short_name: 'D',
          audience,
        },
      });
      Object.assign(path.properties, { level: 'deck', audience });
      Object.assign(plant.properties, { level: 'deck', audience });
      map.connectors.features.push({
        type: 'Feature',
        geometry: {
          type: 'MultiPoint',
          coordinates: [
            [135.0003, -30],
            [135.0003, -30],
          ],
        },
        properties: {
          ref: 'stairs',
          kind: 'stairs',
          name: null,
          levels: ['ground', 'deck'],
          modes: 'walk',
          step_free: false,
          direction: 'both',
          max_height_m: null,
          audience: 'public',
        },
      });
    };
    const [now, next] = [yard(deck('hidden')), yard(deck('public'))];
    expect(now.shown.connectors).toBe(0);
    const change = publicChange(next, now);
    expect([change.paths, change.connectors]).toEqual([1, 1]);
    expect(change.places.map(({ ref }) => ref)).toEqual(['plant']);
  });
});

describe('the public places under their levels (the publish preview)', () => {
  const place = (ref: string, name: string, levelRef: string, level: string) => ({
    ref,
    name,
    level,
    levelRef,
    code: null,
  });

  it('keeps two levels of one name apart, each with its own places in the order they came', () => {
    const atrium = place('atrium', 'Atrium', 'east-ground', 'Ground');
    const cafe = place('cafe', 'Café', 'west-ground', 'Ground');
    const desk = place('desk', 'Desk', 'east-ground', 'Ground');
    const lab = place('lab', 'Lab', 'east-1', 'Level 1');
    expect(placesByLevel([atrium, cafe, desk, lab])).toEqual([
      { ref: 'east-ground', name: 'Ground', places: [atrium, desk] },
      { ref: 'west-ground', name: 'Ground', places: [cafe] },
      { ref: 'east-1', name: 'Level 1', places: [lab] },
    ]);
  });

  it('gives each place of the invented yard the reference of its level', () => {
    const { preview } = passed(checkPickedFiles([file('yard.json', inventedMap())]));
    expect(placesByLevel(preview.places)).toEqual([
      {
        ref: 'ground',
        name: 'Ground',
        places: [
          {
            ref: 'front-gate',
            name: 'Front gate',
            level: 'Ground',
            levelRef: 'ground',
            code: null,
          },
          { ref: 'kiosk', name: 'Visitor kiosk', level: 'Ground', levelRef: 'ground', code: null },
        ],
      },
    ]);
  });
});
