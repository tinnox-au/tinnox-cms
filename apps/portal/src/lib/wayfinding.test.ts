import { WAYFINDING_V2_LIMITS, wayfindingRefKey, type WayfindingMapV2 } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import {
  inventedFormat1,
  inventedHall,
  inventedMap,
  withRoom,
} from '../features/wayfinding/wayfinding.test-support.ts';
import {
  checkForEditing,
  checkPickedFiles,
  checkStoredDocument,
  filesTooLarge,
  findingsFromApi,
  hiddenLines,
  IMDF_NOT_YET,
  linkLabelError,
  mapErrorsFromApi,
  mapFieldErrors,
  NOT_A_WHOLE_MAP,
  placesByLevel,
  previewLine,
  publicChange,
  reachLine,
  roomsFollowing,
  SEVERAL_FILES,
  shortHost,
  type MapFileCheck,
} from './wayfinding.ts';
import { toGeojson } from './wayfindingGeojson.ts';

const file = (name: string, value: unknown) => ({ name, text: JSON.stringify(value) });

function passed(check: MapFileCheck): Extract<MapFileCheck, { ok: true }> {
  if (!check.ok) throw new Error(`refused: ${JSON.stringify(check.faults)}`);
  return check;
}

describe('the import check in the browser (plan 6.2)', () => {
  it('passes a format 2 map and previews its public part, with what is left out', () => {
    const check = passed(checkPickedFiles([file('yard.json', inventedMap())]));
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
      kind: 'information',
    });
    // The reachability of the public part, one line per profile that serves a place.
    expect(check.preview.reach.map(reachLine)).toContain('On foot: all 2 places reach each other');
  });

  it('refuses several files, and one file that is no whole map, with what to do, and checks none of it', () => {
    const { roads, places, areas } = inventedFormat1();
    const refusedWith = (check: MapFileCheck) => (check.ok ? null : check);
    // The three files, as they used to be imported, and two of them.
    for (const files of [
      [
        file('Yard places.geojson', places),
        file('Yard roads.geojson', roads),
        file('Yard areas.geojson', areas),
      ],
      [file('roads.geojson', roads), file('places.geojson', places)],
      // Named after no layer: the same answer, whatever the files are called or hold.
      [file('a.geojson', places), file('b.json', '{ not json')],
    ]) {
      expect(refusedWith(checkPickedFiles(files))).toEqual({
        ok: false,
        faults: [expect.objectContaining({ where: 'The whole map', message: SEVERAL_FILES })],
        warnings: [],
      });
    }
    // One file that is a bare collection of features, named by its file: a layer of the older
    // kind, a map downloaded here that another tool saved without its "format" line, or any plain
    // GeoJSON. It is told first what is missing.
    const { format: _format, ...resaved } = toGeojson(
      inventedMap() as unknown as WayfindingMapV2,
    ) as Record<string, unknown>;
    const plain = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [135, -30] },
          properties: { name: 'Corner café', amenity: 'cafe' },
        },
      ],
    };
    for (const [name, value] of [
      ['roads.geojson', roads],
      ['yard resaved.geojson', resaved],
      ['export.geojson', plain],
    ] as const) {
      expect(refusedWith(checkPickedFiles([file(name, value)]))).toEqual({
        ok: false,
        faults: [expect.objectContaining({ where: name, message: NOT_A_WHOLE_MAP })],
        warnings: [],
      });
    }
    // With the line it lost, the map another tool saved is judged as a map again.
    expect(checkPickedFiles([file('yard.geojson', { ...resaved, format: 2 })]).ok).toBe(true);
    expect(SEVERAL_FILES).toBe(
      'Choose one file: a map is a single file. A map in separate files for roads, places and areas is of an older kind that can no longer be imported: ask TINNOX to convert it into one file.',
    );
    expect(NOT_A_WHOLE_MAP).toBe(
      'This file is not a whole map: a map’s file says "format": 2 beside its features. If another tool saved it, that line may have been lost. A map in separate files for roads, places and areas is of an older kind that can no longer be imported: ask TINNOX to convert it into one file.',
    );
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
    expect(faultOf(checkPickedFiles([]))?.message).toBe('Choose the map file to import.');
    // An IMDF archive, not read in this step.
    expect(faultOf(one('venue.zip', 'PK'))?.message).toBe(IMDF_NOT_YET);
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
    otherDoors: false,
    goneAreas: [],
    redrawnAreas: [],
    emptyLevels: [],
    paths: 0,
    connectors: 0,
    steppedPaths: 0,
    steppedConnectors: 0,
  };

  it('says nothing of a version that shows what visitors see now', () => {
    expect(publicChange(yard(), yard())).toEqual(NOTHING);
    // A place that a version hides is said elsewhere, as what it takes away.
    const hidden = set('places', 1, { audience: 'hidden' });
    expect(publicChange(yard(hidden), yard())).toEqual(NOTHING);
  });

  it('says that a known name leads to another door: another floor, or the name of another place', () => {
    const doors = (
      change: (cafe: Record<string, unknown>, library: Record<string, unknown>) => void,
    ) => {
      const map = inventedHall() as unknown as {
        places: { features: { properties: Record<string, unknown> }[] };
      };
      change(map.places.features[1]!.properties, map.places.features[2]!.properties);
      return publicChange(
        checkStoredDocument(map).preview,
        checkStoredDocument(inventedHall()).preview,
      ).otherDoors;
    };
    expect(doors((cafe) => (cafe['name'] = 'Tea room'))).toBe(false);
    expect(doors((cafe) => (cafe['level'] = '1'))).toBe(true);
    expect(
      doors((cafe, library) => ([cafe['name'], library['name']] = [library['name'], cafe['name']])),
    ).toBe(true);
  });

  it('names a room that visitors no longer see, by the name they know, hidden or removed', () => {
    const gone = [{ ref: 'room', label: '“Store” (Ground)' }];
    const hidden = set('areas', 0, { audience: 'hidden', name: 'Cash office' });
    expect(publicChange(yard(hidden), yard())).toEqual({ ...NOTHING, goneAreas: gone });
    const removed = (map: Loose) => void map.areas.features.splice(0, 1);
    expect(publicChange(yard(removed), yard()).goneAreas).toEqual(gone);
    expect(publicChange(yard(hidden), null).goneAreas).toEqual([]);
  });

  it('names a room whose walls move or whose use changes', () => {
    const redrawn = [{ ref: 'room', label: '“Store” (Ground)' }];
    const wider = (map: Loose) => {
      const { coordinates } = map.areas.features[0]!.geometry as { coordinates: number[][][] };
      for (const corner of coordinates[0]!) if (corner[0] === 135.00034) corner[0] = 135.00036;
    };
    expect(publicChange(yard(wider), yard())).toEqual({ ...NOTHING, redrawnAreas: redrawn });
    expect(publicChange(yard(set('areas', 0, { kind: 'shop' })), yard()).redrawnAreas).toEqual(
      redrawn,
    );
    expect(publicChange(yard(wider), null).redrawnAreas).toEqual([]);
  });

  it('names a room that gets another category, which gives it another colour', () => {
    const food = yard(set('areas', 0, { category: 'food' }));
    const redrawn = [{ ref: 'room', label: '“Store” (Ground)' }];
    expect(publicChange(food, yard()).redrawnAreas).toEqual(redrawn);
    expect(publicChange(yard(), food).redrawnAreas).toEqual(redrawn);
  });

  it('says a room and a place that go to another floor of the same name, and nothing of a floor whose reference only changes its letters', () => {
    const upstairs = (area: string, cafe: string, ground = 'G') => {
      const map = withRoom(inventedHall(), 'Store') as unknown as Loose;
      Object.assign(map.levels.features[1]!.properties, { name: 'Ground' });
      Object.assign(map.areas.features[0]!.properties, { level: area });
      Object.assign(map.places.features[1]!.properties, { level: cafe });
      return checkStoredDocument(JSON.parse(JSON.stringify(map).replaceAll('"G"', `"${ground}"`)))
        .preview;
    };
    const now = upstairs('G', 'G');
    const { renamed, renamedAreas } = publicChange(upstairs('1', '1'), now);
    expect(renamedAreas).toEqual([
      {
        ref: 'room',
        from: '“Store” (Ground)',
        to: '“Store” (Ground), on another floor of that name',
      },
    ]);
    expect(renamed).toEqual([
      { ref: 'cafe', from: 'Cafe (Ground)', to: 'Cafe (Ground), on another floor of that name' },
    ]);
    const letters = publicChange(upstairs('G', 'G', 'g'), now);
    expect([letters.renamed, letters.renamedAreas]).toEqual([[], []]);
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

  it('says of an emergency place that is new, renamed or moved what kind it is', () => {
    const aed = set('places', 1, { kind: 'aed' });
    const move = (map: Loose) => {
      const point = map.places.features[1]?.geometry as { coordinates: number[] };
      point.coordinates[0] = 135.00019;
    };
    const next = yard(both(aed, set('places', 1, { name: 'North foyer' }), move));
    const change = publicChange(next, yard(aed));
    expect(change.renamed).toEqual([
      {
        ref: 'kiosk',
        from: 'Visitor kiosk (Ground)',
        to: 'North foyer (Ground), Defibrillator (AED)',
      },
    ]);
    expect(change.moved).toEqual([
      { ref: 'kiosk', label: 'North foyer (Ground), Defibrillator (AED): 10 m' },
    ]);
    const hidden = yard(both(aed, set('places', 1, { audience: 'hidden' })));
    expect(publicChange(yard(aed), hidden).places).toMatchObject([{ ref: 'kiosk', kind: 'aed' }]);
    // The kind alone is not another name: that is the list of another use.
    expect(publicChange(yard(aed), yard()).renamed).toEqual([]);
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

describe('a room follows its place, in sentences (plan 14.53)', () => {
  const { map } = checkForEditing(withRoom(inventedMap(), 'Store')).checked;
  const [kiosk] = map.places.features.filter(({ properties }) => properties.ref === 'kiosk');
  const [drawn] = map.areas.features;
  if (kiosk === undefined || drawn === undefined) throw new Error('the map has both');
  type Entry = Parameters<typeof roomsFollowing>[1][number];
  const place = (name: string): Entry['place'] => ({
    ...kiosk,
    properties: { ...kiosk.properties, name },
  });
  const room = (
    name: string | null,
    kind: Entry['room']['properties']['kind'] = 'room',
  ): Entry['room'] => ({ ...drawn, properties: { ...drawn.properties, name, kind } });
  const said = (entry: Entry) =>
    roomsFollowing(map, [entry]).map(({ does, message }) => [does, message]);
  const inside = true;

  it('gives its reasons by the outline that the draft gives a room', () => {
    // The kiosk stands in this one, or does not.
    const round = (by: number): [number, number][][] => {
      const [lon, lat] = kiosk.geometry.coordinates;
      const [x, y] = [lon + by, lat];
      const d = 1e-5;
      return [
        [
          [x - d, y - d],
          [x + d, y - d],
          [x + d, y + d],
          [x - d, y + d],
          [x - d, y - d],
        ],
      ];
    };
    const redrawn = (entry: Entry, by: number, name = entry.room.properties.name) => {
      const { geometry, properties } = entry.room;
      const now = {
        ...entry.room,
        geometry: { ...geometry, coordinates: round(by) },
        properties: { ...properties, name },
      };
      const drafted = new Map([[wayfindingRefKey(properties.ref), now]]);
      return roomsFollowing(map, [entry], undefined, drafted).map(({ message }) => message);
    };
    const [its, away] = [0, 1];
    const holds = {
      place: place('Kiosk'),
      room: room('Store'),
      inside: true,
      does: 'left',
      why: 'holds',
      other: place('Cash'),
    } as const;
    expect([its, away].flatMap((by) => redrawn(holds, by))).toEqual([
      'The room “Store” (Ground) stays on the visitors’ map: “Cash” is in it.',
      'The room “Store” (Ground) stays on the visitors’ map: “Cash” is in its old outline.',
    ]);
    const added = {
      place: place('Kiosk'),
      room: room(null),
      inside: true,
      does: 'left',
      why: 'place_added',
    } as const;
    expect([its, away].flatMap((by) => redrawn(added, by))).toEqual([
      'The room with no name around “Kiosk” (Ground) stays hidden: adding “Kiosk” does not show the room it stands in.',
      'The room with no name whose old outline goes round “Kiosk” (Ground) stays hidden: adding “Kiosk” does not show it.',
    ]);
    // Found by its name, and drawn round its place by the same draft; and the other way round.
    const hidden = { place: place('Store'), room: room('Store'), does: 'hidden' } as const;
    expect([
      ...redrawn({ ...hidden, inside: false }, its),
      ...redrawn({ ...hidden, inside: true }, away),
    ]).toEqual([
      'The room “Store” (Ground) is hidden with its place “Store”. It was found by its name: the place is not in its old outline.',
      'The room “Store” (Ground) is hidden with its place “Store”. Showing the place again will not bring this room back.',
    ]);
    const shared = {
      place: place('Store'),
      room: room('Store'),
      inside: false,
      does: 'left',
      why: 'name_shared',
      places: 1,
      rooms: 2,
    } as const;
    expect([its, away].flatMap((by) => redrawn(shared, by))).toEqual([
      'The room “Store” (Ground) does not change with its place: 2 areas on that level have this name, and the place you changed is not in its old outline.',
      'The room “Store” (Ground) does not change with its place: 2 areas on that level have this name, and the place you changed does not stand in it.',
    ]);
    const hiddenBefore = {
      place: place('Kiosk'),
      room: room('Store'),
      inside: true,
      does: 'left',
      why: 'hidden_before',
    } as const;
    expect(redrawn(hiddenBefore, away)).toEqual([
      'The room “Store” (Ground) stays on the visitors’ map, although “Kiosk” is hidden: visitors still see it and its name. The place was hidden before, so it does not hide the room now.',
    ]);
    // The line after this one says the name that the draft gives it.
    const plain = { ...hiddenBefore, room: room(null) };
    for (const [entry, name] of [
      [hiddenBefore, 'Finch'],
      [hiddenBefore, null],
      [plain, 'Finch'],
    ] as const) {
      expect(redrawn(entry, its, name)[0]).toContain('visitors still see it. The place was');
    }
    expect(redrawn(plain, its)[0]).toContain('visitors still see that a room is there. The place');
    const otherName = { ...hiddenBefore, why: 'other_name' } as const;
    expect([its, away].flatMap((by) => redrawn(otherName, by))).toEqual([
      'The room “Store” keeps its name on the visitors’ map (Ground), although its place is now “Kiosk”.',
      'The room “Store” (Ground) keeps its name on the visitors’ map.',
    ]);
  });

  it('says a room that is hidden or renamed with its place, and how it was found', () => {
    expect(said({ place: place('Kiosk'), room: room('Store'), inside, does: 'hidden' })).toEqual([
      ['hidden', 'The room “Store” (Ground) is hidden with its place “Kiosk”.'],
    ]);
    expect(said({ place: place('Kiosk'), room: room(null), inside, does: 'hidden' })).toEqual([
      ['hidden', 'The room with no name around “Kiosk” (Ground) is hidden with it.'],
    ]);
    expect(
      said({ place: place('Shop'), room: room('Store'), inside, does: 'renamed', name: 'Shop' }),
    ).toEqual([['renamed', 'The room “Store” (Ground) is renamed “Shop” with its place.']]);
    const byName = ' It was found by its name: the place does not stand in it.';
    expect(
      said({ place: place('Store'), room: room('Store'), inside: false, does: 'hidden' }),
    ).toEqual([
      [
        'hidden',
        // The portal has no editor for rooms, and a room is shown again only where its place
        // stands in it: said, so that hiding is not taken for something a member can undo here.
        `The room “Store” (Ground) is hidden with its place “Store”.${byName} Showing the place again will not bring this room back.`,
      ],
    ]);
    expect(
      said({
        place: place('Parking'),
        room: room('Car park', 'parking'),
        inside: false,
        does: 'renamed',
        name: 'Parking',
      }),
    ).toEqual([
      [
        'renamed',
        `The parking area “Car park” (Ground) is renamed “Parking” with its place.${byName}`,
      ],
    ]);
  });

  it('says a room that becomes public with its place, under which name (T24)', () => {
    const shown = { inside, does: 'shown' } as const;
    expect(
      said({ ...shown, place: place('Reading room'), room: room('Archive'), name: null }),
    ).toEqual([
      [
        'shown',
        'The room “Archive” (Ground) becomes public with its place “Reading room”: visitors will see it and its name.',
      ],
    ]);
    expect(
      said({ ...shown, place: place('Records'), room: room('Archive'), name: 'Records' }),
    ).toEqual([
      [
        'shown',
        'The room “Archive” (Ground) becomes public with its place, under the name “Records”.',
      ],
    ]);
    expect(said({ ...shown, place: place('Plant'), room: room(null), name: null })).toEqual([
      [
        'shown',
        'The room with no name around “Plant” (Ground) becomes public with it: visitors will see that a room is there.',
      ],
    ]);
  });

  it('says why a room is left as it is', () => {
    const left = { inside, does: 'left' } as const;
    const [hid, store] = [place('Kiosk'), room('Store')];
    expect(said({ ...left, place: hid, room: store, why: 'holds', other: place('Cash') })).toEqual([
      ['left', 'The room “Store” (Ground) stays on the visitors’ map: “Cash” is in it.'],
    ]);
    expect(
      said({ ...left, place: hid, room: room(null), why: 'holds', other: place('Cash') }),
    ).toEqual([
      [
        'left',
        'The room with no name around “Kiosk” (Ground) stays on the visitors’ map: “Cash” is in it.',
      ],
    ]);
    expect(said({ ...left, place: hid, room: room('Hall', 'corridor'), why: 'shared' })).toEqual([
      ['left', 'The corridor “Hall” (Ground) stays on the visitors’ map: it is a shared area.'],
    ]);
    const vacant = { ...left, place: place('Vacant'), room: room('Vacant'), why: 'name_shared' };
    expect(said({ ...vacant, inside: false, places: 5, rooms: 1 } as Entry)).toEqual([
      [
        'left',
        'The room “Vacant” (Ground) is not changed: 5 places on that level have or had this name, and the place you changed does not stand in it.',
      ],
    ]);
    expect(said({ ...vacant, inside: false, places: 1, rooms: 2 } as Entry)).toEqual([
      [
        'left',
        'The room “Vacant” (Ground) is not changed: 2 areas on that level have this name, and the place you changed does not stand in it.',
      ],
    ]);
    // In a shared area the place may stand, and is still not the one it is named for.
    expect(
      said({ ...vacant, room: room('Hall', 'corridor'), places: 2, rooms: 1 } as Entry),
    ).toEqual([
      [
        'left',
        'The corridor “Hall” (Ground) is not changed: 2 places on that level have or had this name.',
      ],
    ]);
    expect(
      said({
        ...left,
        place: place('Reading room'),
        room: room('Archive'),
        why: 'names_hidden',
        other: place('Archive'),
      }),
    ).toEqual([
      [
        'left',
        'The room “Archive” (Ground) stays hidden: another place called “Archive” is still hidden, and the room would show its name.',
      ],
    ]);
  });

  it('says a room that is left under a renamed place, or a place hidden before, as before', () => {
    const left = { inside, does: 'left' } as const;
    expect(said({ ...left, place: place('Shop'), room: room('Store'), why: 'other_name' })).toEqual(
      [
        [
          'left',
          'The room “Store” keeps its name on the visitors’ map (Ground), although its place is now “Shop”.',
        ],
      ],
    );
    const before = ' The place was hidden before, so its room is not changed now.';
    expect(
      said({ ...left, place: place('Old store'), room: room('Store'), why: 'hidden_before' }),
    ).toEqual([
      [
        'left',
        `The room “Store” stays on the visitors’ map (Ground), although its place “Old store” is hidden: visitors still see it and its name.${before}`,
      ],
    ]);
    expect(
      said({ ...left, place: place('Old store'), room: room(null), why: 'hidden_before' }),
    ).toEqual([
      [
        'left',
        `A room with no name stays on the visitors’ map (Ground), although its place “Old store” is hidden: visitors still see that a room is there.${before}`,
      ],
    ]);
  });

  it('keys each line by its place and room', () => {
    expect(
      roomsFollowing(map, [{ place: place('Kiosk'), room: room('Store'), inside, does: 'hidden' }]),
    ).toMatchObject([{ key: 'kiosk:room', roomRef: 'room' }]);
  });
});

describe('the public places under their levels (the publish preview)', () => {
  const place = (ref: string, name: string, levelRef: string, level: string) => ({
    ref,
    name,
    level,
    levelRef,
    code: null,
    kind: 'room' as const,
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
            kind: 'gate',
          },
          {
            ref: 'kiosk',
            name: 'Visitor kiosk',
            level: 'Ground',
            levelRef: 'ground',
            code: null,
            kind: 'information',
          },
        ],
      },
    ]);
  });
});
