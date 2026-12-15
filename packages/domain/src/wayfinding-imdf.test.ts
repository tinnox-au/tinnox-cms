import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  parseWayfindingMapV2,
  type WayfindingConnectorV2,
  type WayfindingMapV2,
} from '@tinnox/contracts';
import {
  IMDF_DROPPED,
  IMDF_IMPORT_NEEDS,
  IMDF_IMPORT_NEEDS_PLACE,
  IMDF_LEFT_OUT,
  IMDF_MAPPING_ROWS,
  completeImdfImport,
  exportImdf,
  importImdf,
  type ImdfArchiveContent,
  type ImdfExport,
  type ImdfExportOptions,
  type ImdfFeature,
  type ImdfImported,
  type WayfindingImdfDraft,
} from './wayfinding-imdf.ts';
import {
  IMDF_ID,
  imdfArchive,
  imdfBox,
  imdfFeature,
  imdfFilesFixture,
  imdfManifestFixture,
  imdfPoint,
  uuid,
} from './wayfinding-imdf.test-support.ts';
import { pathV2, wayfindingV2Fixture } from './wayfinding-v2.test-support.ts';

// Tests keyed to the rows of the mapping table in wayfinding-imdf.ts. `row` names a test by its
// row; the last test fails when a row of the table has no test, or a test names no row.

const covered = new Set<string>();
function row(id: string, title: string, test: () => void) {
  covered.add(id);
  it(`${id}: ${title}`, test);
}

function imported(content: ImdfArchiveContent = imdfArchive()): {
  draft: WayfindingImdfDraft;
  report: Extract<ImdfImported, { ok: true }>['report'];
} {
  const result = importImdf(content);
  if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.issues)}`);
  return result;
}

function refused(content: ImdfArchiveContent): Extract<ImdfImported, { ok: false }> {
  const result = importImdf(content);
  if (result.ok) throw new Error('the archive was accepted');
  return result;
}

const find = <Feature extends { properties: { ref: string | null } }>(
  features: readonly Feature[],
  ref: string,
): Feature => {
  const found = features.find((feature) => feature.properties.ref === ref);
  if (found === undefined) throw new Error(`no feature ${ref}`);
  return found;
};

function dropped(
  report: { dropped: readonly { reason: string; count: number }[] },
  reason: string,
) {
  return report.dropped.find((entry) => entry.reason === reason)?.count ?? 0;
}

const OPTIONS: ImdfExportOptions = {
  includeHidden: true,
  idSeed: 'test-site',
  created: '2026-12-15T09:00:00+10:30',
  language: 'en',
  venue: {
    name: 'Invented Site',
    category: 'businesscampus',
    address: {
      address: '1 Made Up Street',
      locality: 'Nowhere',
      country: 'AU',
      province: null,
      postalCode: '5000',
    },
  },
};

function features(result: ImdfExport, type: string): ImdfFeature[] {
  return [...result.files].find(([name]) => name === type)?.[1].features ?? [];
}

/** The archive an export makes, as the browser would hand it back. */
function asArchive(result: ImdfExport): ImdfArchiveContent {
  return {
    manifest: JSON.parse(JSON.stringify(result.manifest)) as unknown,
    files: new Map(
      [...result.files].map(([type, collection]) => [
        type,
        JSON.parse(JSON.stringify(collection)) as unknown,
      ]),
    ),
  };
}

/** The building fixture of format 2, with every reference a UUID, so an export keeps them. */
function uuidFixture(): { map: WayfindingMapV2; ref: (old: string) => string } {
  const map = wayfindingV2Fixture();
  const refs = new Map<string, string>();
  const ref = (old: string) => {
    const id = refs.get(old) ?? uuid(1000 + refs.size);
    refs.set(old, id);
    return id;
  };
  const known = (old: string) => {
    const id = refs.get(old);
    if (id === undefined) throw new Error(`no reference ${old}`);
    return id;
  };
  for (const level of map.levels.features) level.properties.ref = ref(level.properties.ref);
  for (const building of map.buildings.features) {
    building.properties.ref = ref(building.properties.ref);
  }
  for (const level of map.levels.features) {
    const building = level.properties.building;
    if (building !== null) level.properties.building = known(building);
  }
  for (const feature of [...map.areas.features, ...map.places.features]) {
    feature.properties.ref = ref(`${feature.properties.ref}`);
    feature.properties.level = known(feature.properties.level);
  }
  for (const path of map.paths.features) path.properties.level = known(path.properties.level);
  for (const connector of map.connectors.features) {
    connector.properties.ref = ref(connector.properties.ref);
    connector.properties.levels = connector.properties.levels.map(known);
  }
  return { map, ref: known };
}

describe('importImdf and exportImdf: the mapping table', () => {
  row('R01', 'the manifest: version 1.0.0, and the language chooses the label', () => {
    const wrong = refused(
      imdfArchive(imdfFilesFixture(), { ...imdfManifestFixture(), version: '2.0.0' }),
    );
    expect(wrong.issues[0]).toEqual({
      path: ['manifest', 'version'],
      message: 'this import reads IMDF version 1.0.0',
    });
    const files = imdfFilesFixture();
    const level = files.level?.[0];
    if (level === undefined) throw new Error('no level');
    (level.properties as Record<string, unknown>).name = {
      fr: 'Rez-de-chaussée',
      'en-AU': 'Ground Floor (AU)',
    };
    const { draft, report } = imported(
      imdfArchive(files, {
        ...imdfManifestFixture(),
        language: 'en-AU',
        extensions: ['imdf:extension:x:y#1.0.0'],
      }),
    );
    expect(find(draft.levels.features, IMDF_ID.ground).properties.name).toBe('Ground Floor (AU)');
    expect(dropped(report, IMDF_DROPPED.extension)).toBe(1);
    // Out: the manifest IMDF asks for, with the caller's time and language.
    const out = exportImdf(wayfindingV2Fixture(), OPTIONS);
    expect(out.manifest).toEqual({
      version: '1.0.0',
      created: OPTIONS.created,
      generated_by: 'TINNOX CMS',
      language: 'en',
      extensions: null,
    });
    expect(() => exportImdf(wayfindingV2Fixture(), { ...OPTIONS, created: 'yesterday' })).toThrow(
      RangeError,
    );
  });

  row('R02', 'the venue: the ground outside when there is none, and its restriction', () => {
    const { draft } = imported();
    const outside = find(draft.levels.features, IMDF_ID.venue);
    expect(outside.properties).toEqual({
      ref: IMDF_ID.venue,
      ordinal: 0,
      name: 'Outside',
      short_name: 'OUT',
      building: null,
      outdoor: true,
      audience: 'public',
    });
    const files = imdfFilesFixture();
    const venue = files.venue?.[0];
    if (venue === undefined) throw new Error('no venue');
    (venue.properties as Record<string, unknown>).restriction = 'restricted';
    const closed = imported(imdfArchive(files)).draft;
    for (const layer of ['levels', 'buildings', 'areas', 'places', 'connectors'] as const) {
      for (const feature of closed[layer].features) {
        expect(feature.properties.audience).toBe('hidden');
      }
    }
    // Out: the venue of the caller's name and category, around every level, with its address.
    const out = exportImdf(wayfindingV2Fixture(), OPTIONS);
    const [made] = features(out, 'venue');
    expect(made?.properties).toMatchObject({
      category: 'businesscampus',
      name: { en: 'Invented Site' },
      restriction: null,
    });
    expect(made?.geometry?.type).toBe('Polygon');
    const address = features(out, 'address').find((a) => a.id === made?.properties.address_id);
    expect(address?.properties).toMatchObject({
      address: '1 Made Up Street',
      unit: null,
      country: 'AU',
    });
  });

  row('R03', "an address's unit is a business's code, and back", () => {
    const { draft } = imported();
    expect(find(draft.places.features, IMDF_ID.occupant).properties.code).toBe('G.12');
    const map = wayfindingV2Fixture();
    map.areas.features.push({
      type: 'Feature',
      geometry: map.areas.features[1]?.geometry ?? { type: 'Polygon', coordinates: [] },
      properties: { ref: 'mall', level: 'l1', kind: 'shop', name: null, audience: 'public' },
    });
    map.places.features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: imdfPoint([10, 0]) },
      properties: {
        ref: 'shop-1',
        level: 'l1',
        kind: 'shop',
        name: 'Made Up Books',
        code: '1.07',
        audience: 'public',
      },
    });
    const out = exportImdf(map, OPTIONS);
    const anchor = features(out, 'anchor')[0];
    const address = features(out, 'address').find((a) => a.id === anchor?.properties.address_id);
    expect(address?.properties.unit).toBe('1.07');
    const back = imported(asArchive(out)).draft;
    const shop = back.places.features.find((p) => p.properties.name === 'Made Up Books');
    expect(shop?.properties.code).toBe('1.07');
  });

  row('R04', 'a building takes its ground footprint, else the box around its levels', () => {
    const { draft } = imported();
    const building = find(draft.buildings.features, IMDF_ID.building);
    expect(building.properties).toEqual({
      ref: IMDF_ID.building,
      name: 'Main Building',
      audience: 'public',
    });
    expect(building.geometry.coordinates).toEqual(imdfBox(0, 0, 40, 30).coordinates);
    const files = imdfFilesFixture();
    files.footprint = [];
    const level = files.level?.[1];
    if (level === undefined) throw new Error('no level');
    level.geometry = imdfBox(-10, -5, 50, 30);
    const boxed = find(imported(imdfArchive(files)).draft.buildings.features, IMDF_ID.building);
    expect(boxed.geometry.coordinates).toEqual(imdfBox(-10, -5, 50, 30).coordinates);
    // A building with neither is dropped.
    files.building?.push(
      imdfFeature('building', uuid(99), null, {
        category: 'unspecified',
        restriction: null,
        name: null,
      }),
    );
    const { report } = imported(imdfArchive(files));
    expect(dropped(report, IMDF_DROPPED.emptyBuilding)).toBe(1);
    // Out: a building and its ground footprint.
    const out = exportImdf(wayfindingV2Fixture(), OPTIONS);
    const [main] = features(out, 'building');
    expect(main?.geometry).toBeNull();
    expect(main?.properties).toMatchObject({ name: { en: 'Main Building' }, restriction: null });
    expect(features(out, 'footprint')[0]?.properties).toEqual({
      category: 'ground',
      name: null,
      building_ids: [main?.id],
    });
  });

  row('R05', 'a level keeps its ordinal, names and building; a long short name is made', () => {
    const files = imdfFilesFixture();
    const first = files.level?.[1];
    if (first === undefined) throw new Error('no level');
    (first.properties as Record<string, unknown>).short_name = { en: 'Mezzanine Level' };
    first.geometry = {
      type: 'MultiPolygon',
      coordinates: [imdfBox(0, 0, 4, 3).coordinates, imdfBox(0, 0, 40, 30).coordinates],
    };
    const { draft, report } = imported(imdfArchive(files));
    const level = find(draft.levels.features, IMDF_ID.first);
    expect(level.properties).toEqual({
      ref: IMDF_ID.first,
      ordinal: 1,
      name: 'Level 1',
      short_name: 'L1',
      building: IMDF_ID.building,
      outdoor: false,
      audience: 'public',
    });
    expect(level.geometry.coordinates).toEqual(imdfBox(0, 0, 40, 30).coordinates);
    expect(dropped(report, IMDF_DROPPED.shortName)).toBe(1);
    expect(dropped(report, IMDF_DROPPED.multiPolygonPart)).toBe(1);
    // Out.
    const out = exportImdf(wayfindingV2Fixture(), OPTIONS);
    const basement = features(out, 'level').find((l) => l.properties.ordinal === -1);
    expect(basement?.properties).toMatchObject({
      outdoor: false,
      name: { en: 'Basement 1' },
      short_name: { en: 'B1' },
      restriction: null,
      building_ids: [features(out, 'building')[0]?.id],
    });
  });

  row('R06', 'a unit is an area of the kind its category says, and back', () => {
    const { draft } = imported();
    const kind = (id: string) => find(draft.areas.features, id).properties;
    expect(kind(IMDF_ID.walkway)).toMatchObject({
      kind: 'corridor',
      name: null,
      audience: 'public',
    });
    expect(kind(IMDF_ID.shop)).toMatchObject({ kind: 'shop', name: 'Shop 12' });
    expect(kind(IMDF_ID.toilets).kind).toBe('toilet');
    expect(kind(IMDF_ID.lift).kind).toBe('lift');
    expect(kind(IMDF_ID.office).kind).toBe('room');
    expect(kind(IMDF_ID.comms)).toMatchObject({ kind: 'room', audience: 'hidden' });
    // Out: every kind's category.
    const map = wayfindingV2Fixture();
    const kinds = [
      'room',
      'shop',
      'corridor',
      'lobby',
      'toilet',
      'stairs',
      'lift',
      'escalator',
      'building',
      'yard',
      'parking',
      'other',
    ] as const;
    map.areas.features = kinds.map((k, n) => ({
      type: 'Feature',
      geometry: imdfBox(n * 3, 30, n * 3 + 2, 32),
      properties: { ref: `a-${k}`, level: 'g', kind: k, name: null, audience: 'public' },
    }));
    map.places.features = map.places.features.filter((p) => p.properties.level !== 'g');
    const units = features(exportImdf(map, OPTIONS), 'unit').map((u) => u.properties.category);
    expect(units).toEqual([
      'room',
      'room',
      'walkway',
      'lobby',
      'restroom',
      'stairs',
      'elevator',
      'escalator',
      'structure',
      'unenclosedarea',
      'parking',
      'unspecified',
    ]);
  });

  row(
    'R07',
    'a named unit of a destination category is a place too, and a place labels its unit',
    () => {
      const { draft } = imported();
      const office = find(draft.places.features, IMDF_ID.office);
      expect(office.properties).toEqual({
        ref: IMDF_ID.office,
        level: IMDF_ID.first,
        kind: 'office',
        name: 'Office 1.01',
        code: null,
        audience: 'public',
      });
      // Its centroid, to the 1 cm a coordinate is kept to.
      office.geometry.coordinates.forEach((value, n) => {
        expect(Math.abs(value - (imdfPoint([10, 20])[n] ?? 0))).toBeLessThanOrEqual(2e-7);
      });
      expect(find(draft.places.features, IMDF_ID.toilets).properties.kind).toBe('toilet');
      expect(find(draft.places.features, IMDF_ID.lift).geometry.coordinates).toEqual(
        imdfPoint([35, 15]),
      );
      // A unit with a business is not a place of its own; a walkway is never one.
      expect(draft.places.features.some((p) => p.properties.ref === IMDF_ID.shop)).toBe(false);
      expect(draft.places.features.some((p) => p.properties.ref === IMDF_ID.walkway)).toBe(false);
      // Out: the basement parking place labels the bays (same kind), the plant room its room.
      const out = exportImdf(wayfindingV2Fixture(), OPTIONS);
      const bays = features(out, 'unit').find(
        (u) => JSON.stringify(u.properties.name) === JSON.stringify({ en: 'Basement Parking' }),
      );
      expect(bays?.properties.display_point).toEqual({
        type: 'Point',
        coordinates: imdfPoint([30, -13]),
      });
      const plant = features(out, 'unit').find((u) => u.properties.restriction === 'restricted');
      expect(plant?.properties.name).toEqual({ en: 'Plant Room' });
    },
  );

  row('R08', 'an occupant is a business at its anchor, and back', () => {
    const { draft, report } = imported();
    const cafe = find(draft.places.features, IMDF_ID.occupant);
    expect(cafe.properties).toEqual({
      ref: IMDF_ID.occupant,
      level: IMDF_ID.ground,
      kind: 'cafe',
      name: 'Bean There',
      code: 'G.12',
      audience: 'public',
    });
    expect(cafe.geometry.coordinates).toEqual(imdfPoint([10, 20]));
    const files = imdfFilesFixture();
    const occupant = files.occupant?.[0];
    if (occupant === undefined) throw new Error('no occupant');
    for (const [category, kind] of [
      ['restaurant', 'food'],
      ['thai', 'shop'],
      ['clothing', 'shop'],
      ['atm', 'atm'],
    ] as const) {
      (occupant.properties as Record<string, unknown>).category = category;
      expect(
        find(imported(imdfArchive(files)).draft.places.features, IMDF_ID.occupant).properties.kind,
      ).toBe(kind);
    }
    expect(dropped(report, IMDF_DROPPED.anchorNoOccupant)).toBe(0);
    // Out: shop, food and cafe as occupants, anchored in the unit that holds them.
    const map = wayfindingV2Fixture();
    map.places.features.push(
      ...(['shop', 'food', 'cafe'] as const).map((kind, n) => ({
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: imdfPoint([5 + n, 0]) },
        properties: {
          ref: `b-${kind}`,
          level: 'g',
          kind,
          name: `Made Up ${kind}`,
          code: null,
          audience: 'public' as const,
        },
      })),
    );
    const out = exportImdf(map, OPTIONS);
    expect(features(out, 'occupant').map((o) => o.properties.category)).toEqual([
      'shopping',
      'restaurant',
      'cafe',
    ]);
    const lobby = features(out, 'unit').find((u) => u.properties.category === 'lobby');
    expect(features(out, 'anchor').every((a) => a.properties.unit_id === lobby?.id)).toBe(true);
  });

  row('R09', 'an amenity is a place of the kind its category says, and back', () => {
    const { draft, report } = imported();
    const atm = find(draft.places.features, IMDF_ID.atm);
    expect(atm.properties).toEqual({
      ref: IMDF_ID.atm,
      level: IMDF_ID.ground,
      kind: 'atm',
      name: 'ATM',
      code: null,
      audience: 'public',
    });
    expect(dropped(report, IMDF_DROPPED.amenityCategory)).toBe(1);
    const files = imdfFilesFixture();
    const amenity = files.amenity?.[0];
    if (amenity === undefined) throw new Error('no amenity');
    const props = amenity.properties as Record<string, unknown>;
    for (const [category, wheelchair, kind] of [
      ['restroom.male', false, 'toilet'],
      ['restroom.unisex.wheelchair', false, 'accessible_toilet'],
      ['restroom', true, 'accessible_toilet'],
      ['parking.ev', false, 'parking'],
      ['parking', true, 'accessible_parking'],
      ['defibrillator', false, 'aed'],
      ['information.transit', false, 'information'],
      ['entry', false, 'entrance'],
    ] as const) {
      props.category = category;
      props.accessibility = wheelchair ? ['wheelchair'] : null;
      expect(
        find(imported(imdfArchive(files)).draft.places.features, IMDF_ID.atm).properties.kind,
      ).toBe(kind);
    }
    // Out: reception and the ground floor's toilets lie in the lobby.
    const out = exportImdf(wayfindingV2Fixture(), OPTIONS);
    const lobby = features(out, 'unit').find((u) => u.properties.category === 'lobby');
    expect(
      features(out, 'amenity').map((a) => [
        a.properties.category,
        a.properties.name,
        a.properties.unit_ids,
      ]),
    ).toEqual([
      ['information', { en: 'Reception' }, [lobby?.id]],
      ['restroom', { en: 'Toilets' }, [lobby?.id]],
    ]);
  });

  row(
    'R10',
    'a principal opening is an entrance place and connector; other openings are dropped',
    () => {
      const { draft, report } = imported();
      const entrance = find(draft.places.features, IMDF_ID.entrance);
      expect(entrance.properties).toMatchObject({
        kind: 'entrance',
        name: 'Main Entrance',
        level: IMDF_ID.ground,
      });
      expect(entrance.geometry.coordinates).toEqual(imdfPoint([12, 0]));
      const door = find(draft.connectors.features, IMDF_ID.entrance);
      expect(door.properties).toEqual({
        ref: IMDF_ID.entrance,
        kind: 'entrance',
        name: 'Main Entrance',
        levels: [IMDF_ID.venue, IMDF_ID.ground],
        modes: 'walk',
        step_free: true,
        direction: 'both',
        max_height_m: null,
        audience: 'public',
      });
      expect(door.geometry.coordinates).toEqual([imdfPoint([12, 0]), imdfPoint([12, 0])]);
      expect(dropped(report, IMDF_DROPPED.opening)).toBe(1);
      // A badge reader makes it hidden; a vehicle door is a connector for vehicles only.
      const files = imdfFilesFixture();
      const opening = files.opening?.[0];
      if (opening === undefined) throw new Error('no opening');
      const props = opening.properties as Record<string, unknown>;
      props.access_control = ['badgereader'];
      expect(
        find(imported(imdfArchive(files)).draft.connectors.features, IMDF_ID.entrance).properties
          .audience,
      ).toBe('hidden');
      props.category = 'automobile';
      props.access_control = null;
      const vehicle = imported(imdfArchive(files)).draft;
      expect(find(vehicle.connectors.features, IMDF_ID.entrance).properties.modes).toBe('vehicle');
      expect(vehicle.places.features.some((p) => p.properties.ref === IMDF_ID.entrance)).toBe(
        false,
      );
      // Out: no openings.
      expect(features(exportImdf(wayfindingV2Fixture(), OPTIONS), 'opening')).toEqual([]);
    },
  );

  row('R11', 'an elevator, stairs or escalator relationship is a connector, and back', () => {
    const { draft, report } = imported();
    const lift = find(draft.connectors.features, IMDF_ID.liftLink);
    expect(lift.properties).toMatchObject({
      kind: 'lift',
      name: 'Lift A',
      levels: [IMDF_ID.ground, IMDF_ID.first],
      step_free: true,
      direction: 'both',
      modes: 'walk',
    });
    expect(lift.geometry.coordinates).toEqual([imdfPoint([35, 15]), imdfPoint([35, 15])]);
    const escalator = find(draft.connectors.features, IMDF_ID.escalator);
    expect(escalator.properties).toMatchObject({
      kind: 'escalator',
      step_free: false,
      direction: 'forward',
    });
    expect(escalator.geometry.coordinates).toEqual([imdfPoint([2, 5]), imdfPoint([8, 5])]);
    expect(dropped(report, IMDF_DROPPED.relationshipHours)).toBe(1);
    // Down only: directed from level 1 to the ground floor is backward.
    const files = imdfFilesFixture();
    const down = files.relationship?.[1];
    if (down === undefined) throw new Error('no relationship');
    const props = down.properties as Record<string, unknown>;
    [props.origin, props.destination] = [props.destination, props.origin];
    const backward = find(
      imported(imdfArchive(files)).draft.connectors.features,
      IMDF_ID.escalator,
    );
    expect(backward.properties.direction).toBe('backward');
    expect(backward.properties.levels).toEqual([IMDF_ID.ground, IMDF_ID.first]);
    // Out: an undirected elevator with a point per level, naming the lobby where it stands.
    const out = exportImdf(wayfindingV2Fixture(), OPTIONS);
    const [entrance, elevator, stairs, sideExit] = features(out, 'relationship');
    const lobby = features(out, 'unit').find((u) => u.properties.category === 'lobby');
    const level = (ordinal: number) =>
      features(out, 'level').find(
        (l) => l.properties.ordinal === ordinal && l.properties.building_ids !== null,
      )?.id;
    expect(elevator?.properties).toEqual({
      category: 'elevator',
      direction: 'undirected',
      origin: { id: level(-1), feature_type: 'level' },
      intermediary: [{ id: lobby?.id, feature_type: 'unit' }],
      destination: { id: level(1), feature_type: 'level' },
      hours: null,
    });
    expect(elevator?.geometry?.type).toBe('MultiPoint');
    expect(stairs?.properties.category).toBe('stairs');
    expect(entrance?.properties.category).toBe('traversal');
    expect(sideExit?.properties.direction).toBe('directed');
  });

  row('R12', 'a traversal between buildings is an entrance; other traversals are dropped', () => {
    const { report } = imported();
    expect(dropped(report, IMDF_DROPPED.relationshipCategory)).toBe(1);
    const files = imdfFilesFixture();
    files.relationship?.push(
      imdfFeature('relationship', uuid(90), null, {
        category: 'traversal',
        direction: 'undirected',
        origin: { id: IMDF_ID.walkway, feature_type: 'unit' },
        intermediary: null,
        destination: { id: IMDF_ID.venue, feature_type: 'level' },
        hours: null,
      }),
      imdfFeature('relationship', uuid(91), null, {
        category: 'traversal',
        direction: 'directed',
        origin: { id: IMDF_ID.walkway, feature_type: 'unit' },
        intermediary: [{ id: IMDF_ID.innerDoor, feature_type: 'opening' }],
        destination: { id: IMDF_ID.shop, feature_type: 'unit' },
        hours: null,
      }),
    );
    // The venue's level exists only once the import made it: a level reference to it is followed.
    const result = imported(imdfArchive(files));
    expect(dropped(result.report, IMDF_DROPPED.relationshipOneLevel)).toBe(1);
    const door = result.draft.connectors.features.find((c) => c.properties.ref === uuid(90));
    expect(door).toBeUndefined();
    expect(dropped(result.report, IMDF_DROPPED.relationshipMissing)).toBe(1);
  });

  row('R13', 'fixture, section, geofence, kiosk, detail and unknown types are not read', () => {
    const files: Record<string, unknown> = {
      ...imdfFilesFixture(),
      section: [{ anything: 'at all' }],
      'imdf:extension:x:y': 'not even a collection',
    };
    const { report } = imported(imdfArchive(files));
    expect(dropped(report, IMDF_DROPPED.unreadType)).toBe(3);
    const out = exportImdf(wayfindingV2Fixture(), OPTIONS);
    for (const type of ['fixture', 'section', 'geofence', 'kiosk', 'detail', 'opening']) {
      expect(out.files.has(type as never)).toBe(false);
    }
  });

  row('R14', 'restricted comes in hidden; hidden goes out only where IMDF can say so', () => {
    const files = imdfFilesFixture();
    const shop = files.unit?.[1];
    const level = files.level?.[1];
    if (shop === undefined || level === undefined) throw new Error('no unit');
    (shop.properties as Record<string, unknown>).restriction = 'employeesonly';
    (level.properties as Record<string, unknown>).restriction = 'restricted';
    const { draft } = imported(imdfArchive(files));
    expect(find(draft.areas.features, IMDF_ID.shop).properties.audience).toBe('hidden');
    expect(find(draft.places.features, IMDF_ID.occupant).properties.audience).toBe('hidden');
    expect(find(draft.levels.features, IMDF_ID.first).properties.audience).toBe('hidden');
    expect(find(draft.areas.features, IMDF_ID.office).properties.audience).toBe('hidden');
    expect(find(draft.places.features, IMDF_ID.office).properties.audience).toBe('hidden');
    // Out, public: nothing hidden at all.
    const map = wayfindingV2Fixture();
    const open = exportImdf(map, { ...OPTIONS, includeHidden: false });
    for (const [, collection] of open.files) {
      for (const feature of collection.features) {
        expect(feature.properties.restriction ?? null).toBeNull();
      }
    }
    expect(
      features(open, 'unit').some(
        (u) => u.properties.name !== null && JSON.stringify(u.properties.name).includes('Plant'),
      ),
    ).toBe(false);
    // Out, full: a hidden place outside a hidden unit, and a hidden connector, are left out.
    const plant = map.places.features.find((p) => p.properties.ref === 'plant-room');
    if (plant === undefined) throw new Error('no plant room');
    plant.geometry.coordinates = imdfPoint([22, 0]);
    plant.properties.kind = 'information';
    map.connectors.features.push({
      ...(map.connectors.features[2] as WayfindingConnectorV2),
      properties: {
        ...(map.connectors.features[2] as WayfindingConnectorV2).properties,
        ref: 'staff-stairs',
        audience: 'hidden',
      },
    });
    const full = exportImdf(map, OPTIONS);
    expect(full.leftOut).toContainEqual({
      layer: 'places',
      ref: 'plant-room',
      reason: IMDF_LEFT_OUT.hiddenPlace,
    });
    expect(full.leftOut).toContainEqual({
      layer: 'connectors',
      ref: 'staff-stairs',
      reason: IMDF_LEFT_OUT.hiddenConnector,
    });
    expect(
      features(full, 'unit').filter((u) => u.properties.restriction === 'restricted'),
    ).toHaveLength(1);
  });

  row('R15', 'no paths come in; the draft needs them, and with them it is a document', () => {
    const { draft, report } = imported();
    expect(report.needs).toEqual([...IMDF_IMPORT_NEEDS]);
    expect(completeImdfImport(draft, []).ok).toBe(false);
    const path = pathV2(IMDF_ID.ground, [
      [0, 5],
      [40, 5],
    ]);
    const complete = completeImdfImport(draft, [path]);
    expect(complete.ok).toBe(true);
    // An archive with no destination at all needs a place as well.
    const files = imdfFilesFixture();
    files.unit = (files.unit ?? []).map((u) => ({
      ...u,
      properties: { ...(u.properties as object), name: null },
    }));
    files.amenity = [];
    files.occupant = [];
    files.opening = [];
    const empty = imported(imdfArchive(files));
    expect(empty.draft.places.features).toEqual([]);
    expect(empty.report.needs).toContain(IMDF_IMPORT_NEEDS_PLACE);
    // Out: every path is left out.
    const out = exportImdf(wayfindingV2Fixture(), OPTIONS);
    expect(out.leftOut.filter((entry) => entry.layer === 'paths')).toHaveLength(14);
    expect(
      out.leftOut.every((entry) => entry.layer !== 'paths' || entry.reason === IMDF_LEFT_OUT.path),
    ).toBe(true);
  });

  row('R16', 'UUIDs are refs, and refs give the same UUIDs on every export', () => {
    const files = imdfFilesFixture();
    const level = files.level?.[0];
    if (level === undefined) throw new Error('no level');
    level.id = IMDF_ID.ground.toUpperCase();
    const { draft } = imported(imdfArchive(files));
    expect(draft.levels.features[0]?.properties.ref).toBe(IMDF_ID.ground);
    // Out: made ids are UUIDs of version 4's shape, the same each time, different per seed.
    const one = exportImdf(wayfindingV2Fixture(), OPTIONS);
    const two = exportImdf(wayfindingV2Fixture(), OPTIONS);
    const other = exportImdf(wayfindingV2Fixture(), { ...OPTIONS, idSeed: 'another-site' });
    const ids = (out: ImdfExport) =>
      [...out.files.values()].flatMap((c) => c.features.map((f) => f.id));
    expect(ids(one)).toEqual(ids(two));
    expect(
      ids(one).every((id) =>
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id),
      ),
    ).toBe(true);
    expect(new Set(ids(one)).size).toBe(ids(one).length);
    expect(ids(other).some((id) => ids(one).includes(id))).toBe(false);
    // A ref that is a UUID is the id.
    const { map } = uuidFixture();
    const kept = exportImdf(map, OPTIONS);
    expect(features(kept, 'level').map((l) => l.id)).toEqual(
      map.levels.features.map((l) => l.properties.ref),
    );
  });

  row('R17', 'what IMDF has no word for is left out, and says so', () => {
    const out = exportImdf(wayfindingV2Fixture(), OPTIONS);
    expect(out.leftOut.filter((entry) => entry.layer !== 'paths')).toEqual([
      { layer: 'places', ref: 'main-gate', reason: IMDF_LEFT_OUT.noWord },
      { layer: 'places', ref: 'visitor-parking', reason: IMDF_LEFT_OUT.noUnit },
      { layer: 'places', ref: '1.01', reason: IMDF_LEFT_OUT.noLabel },
      { layer: 'places', ref: 'wc-1', reason: IMDF_LEFT_OUT.noUnit },
      { layer: 'connectors', ref: 'car-ramp', reason: IMDF_LEFT_OUT.vehicle },
    ]);
  });
});

describe('the round trip: format 2 to IMDF and back', () => {
  it('keeps everything the mapping table says it keeps', () => {
    const { map, ref } = uuidFixture();
    const out = exportImdf(map, OPTIONS);
    const back = imported(asArchive(out));
    const { draft } = back;

    // R05: every level, as it was; no level was made from the venue (the ground is outdoor).
    expect(draft.levels.features).toEqual(map.levels.features);
    // R04: the building.
    expect(draft.buildings.features).toEqual(map.buildings.features);
    // R06: every area, with its kind; the plant room takes its place's name (R07).
    expect(draft.areas.features).toEqual(
      map.areas.features.map((area) =>
        area.properties.ref === ref('plant')
          ? { ...area, properties: { ...area.properties, name: 'Plant Room' } }
          : area,
      ),
    );
    // R07, R09: the places IMDF has a word and a unit for; a label takes its area's ref.
    const byRef = new Map(draft.places.features.map((p) => [p.properties.ref, p]));
    const original = (old: string) => find(map.places.features, ref(old));
    expect(byRef.get(ref('reception'))).toEqual(original('reception'));
    expect(byRef.get(ref('wc-g'))).toEqual(original('wc-g'));
    expect(byRef.get(ref('plant'))).toEqual({
      ...original('plant-room'),
      properties: { ...original('plant-room').properties, ref: ref('plant') },
    });
    expect(byRef.get(ref('bays'))).toEqual({
      ...original('basement-parking'),
      properties: { ...original('basement-parking').properties, ref: ref('bays') },
    });
    // R07, in: the named car park and room 1.01 are units of a destination category, so they
    // come back as places of their own too, at their centroids.
    for (const [area, kind] of [
      ['car-park', 'parking'],
      ['r-1-01', 'room'],
    ] as const) {
      const made = byRef.get(ref(area))?.properties;
      const from = find(map.areas.features, ref(area)).properties;
      expect(made).toEqual({
        ref: ref(area),
        level: from.level,
        kind,
        name: from.name,
        code: null,
        audience: 'public',
      });
    }
    expect(draft.places.features).toHaveLength(6);
    // R11, R12: the connectors for people, with their levels, points and direction; names,
    // the entrance's step-free flag and the vehicle ramp are lost.
    const connector = (old: string) => find(map.connectors.features, ref(old));
    const lost = (old: string, changes: Partial<WayfindingConnectorV2['properties']>) => ({
      ...connector(old),
      properties: { ...connector(old).properties, name: null, ...changes },
    });
    expect(draft.connectors.features).toEqual([
      lost('front-door', { step_free: false }),
      lost('lift-a', {}),
      lost('stairs-a', {}),
      lost('side-exit', { step_free: false }),
    ]);
    // R15: with the paths drawn again, it is a document once more.
    expect(completeImdfImport(draft, map.paths.features).ok).toBe(true);
  });

  it('a public export comes back with nothing hidden', () => {
    const { map } = uuidFixture();
    const back = imported(asArchive(exportImdf(map, { ...OPTIONS, includeHidden: false }))).draft;
    for (const layer of ['levels', 'buildings', 'areas', 'places', 'connectors'] as const) {
      for (const feature of back[layer].features)
        expect(feature.properties.audience).toBe('public');
    }
    expect(back.areas.features).toHaveLength(map.areas.features.length - 1);
  });

  it('an imported archive exported again keeps its ids', () => {
    const { draft } = imported();
    const document = completeImdfImport(draft, [
      pathV2(IMDF_ID.ground, [
        [0, 5],
        [40, 5],
      ]),
    ]);
    if (!document.ok) throw new Error('not a document');
    const out = exportImdf(document.map, OPTIONS);
    const ids = new Set([...out.files.values()].flatMap((c) => c.features.map((f) => f.id)));
    for (const id of [
      IMDF_ID.ground,
      IMDF_ID.first,
      IMDF_ID.building,
      IMDF_ID.shop,
      IMDF_ID.occupant,
      IMDF_ID.atm,
      IMDF_ID.liftLink,
    ]) {
      expect(ids.has(id)).toBe(true);
    }
    const again = imported(asArchive(out)).draft;
    expect(again.areas.features).toEqual(draft.areas.features);
  });
});

describe('importImdf: hostile input', () => {
  it('refuses what is not an archive, without reading a feature', () => {
    expect(importImdf(null as never).ok).toBe(false);
    expect(importImdf({ manifest: {}, files: {} } as never).ok).toBe(false);
    const many = new Map<string, unknown>(Array.from({ length: 40 }, (_, n) => [`x${n}`, null]));
    expect(refused({ manifest: imdfManifestFixture(), files: many }).issues[0]?.message).toContain(
      'at most 32 files',
    );
  });

  it('refuses a file of too many features before reading one', () => {
    const files = imdfFilesFixture();
    const huge = new Array<unknown>(20_001).fill(null);
    const result = refused(imdfArchive({ ...files, unit: huge }));
    expect(result.issues).toEqual([
      { path: ['unit', 'features'], message: 'a file holds at most 20000 features' },
    ]);
  });

  it('counts a geometry of millions of points without copying it, and stops', () => {
    const files = imdfFilesFixture();
    const ring = new Array<WayfindingCoordinateLike>(2_000_000).fill([135, -30]);
    const level = files.level?.[0];
    if (level === undefined) throw new Error('no level');
    level.geometry = { type: 'Polygon', coordinates: [ring] };
    const started = performance.now();
    const result = refused(imdfArchive(files));
    expect(performance.now() - started).toBeLessThan(2_000);
    expect(result.truncated).toBe(true);
    expect(result.issues.at(-1)?.message).toContain('coordinates together');
  });

  it('never repeats the input in a message, and stops at the limit of problems', () => {
    const files = imdfFilesFixture();
    const long = 'x'.repeat(5_000_000);
    files.unit = Array.from({ length: 500 }, (_, n) =>
      imdfFeature('unit', uuid(5_000 + n), imdfBox(0, 0, 1, 1), {
        category: 'room',
        name: { en: long },
        level_id: IMDF_ID.ground,
      }),
    );
    const result = refused(imdfArchive(files));
    expect(result.issues).toHaveLength(50);
    expect(result.truncated).toBe(true);
    for (const issue of result.issues) {
      expect(issue.message.length).toBeLessThanOrEqual(303);
      expect(JSON.stringify(issue.path).length).toBeLessThan(100);
    }
  });

  it('reads no prototype key and trusts no inherited member', () => {
    const files = imdfFilesFixture();
    const unit = files.unit?.[0];
    if (unit === undefined) throw new Error('no unit');
    const props = JSON.parse(
      '{"__proto__": {"category": "elevator", "polluted": true}, "category": "walkway", "level_id": "' +
        IMDF_ID.ground +
        '", "name": {"__proto__": "x", "en": "Hall"}}',
    ) as Record<string, unknown>;
    unit.properties = props;
    const result = importImdf(imdfArchive(files));
    expect(result.ok).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    // An inherited category is not read: the unit has its own, so only the label is refused.
    if (!result.ok)
      expect(result.issues[0]?.path).toEqual(['unit', 'features', 0, 'properties', 'name']);
    const inherited = Object.create({ category: 'room' }) as Record<string, unknown>;
    inherited.level_id = IMDF_ID.ground;
    unit.properties = inherited;
    const second = refused(imdfArchive(files));
    expect(second.issues[0]?.path).toEqual(['unit', 'features', 0, 'properties', 'category']);
  });

  it('refuses a feature of another type, a bad id, a repeated id and a third coordinate', () => {
    const files = imdfFilesFixture();
    const [walkway, shop, toilets, lift] = files.unit ?? [];
    if (
      walkway === undefined ||
      shop === undefined ||
      toilets === undefined ||
      lift === undefined
    ) {
      throw new Error('no units');
    }
    walkway.feature_type = 'level';
    shop.id = 'not-a-uuid';
    toilets.id = IMDF_ID.ground;
    lift.geometry = {
      type: 'Polygon',
      coordinates: [
        [
          [135, -30, 4],
          [135.1, -30, 4],
          [135.1, -29.9, 4],
          [135, -30, 4],
        ],
      ],
    };
    expect(refused(imdfArchive(files)).issues.map((issue) => issue.path)).toEqual([
      ['unit', 'features', 0, 'feature_type'],
      ['unit', 'features', 1, 'id'],
      ['unit', 'features', 2, 'id'],
      ['unit', 'features', 3, 'geometry', 'coordinates'],
    ]);
  });

  it('holds names to the format: no direction override, no invisible name', () => {
    const files = imdfFilesFixture();
    const level = files.level?.[0];
    const occupant = files.occupant?.[0];
    if (level === undefined || occupant === undefined) throw new Error('no level');
    (level.properties as Record<string, unknown>).name = { en: 'Ground ‮roolF' };
    (occupant.properties as Record<string, unknown>).name = { en: '​​' };
    const result = refused(imdfArchive(files));
    expect(result.issues.map((issue) => issue.message)).toEqual([
      'name must not contain text-direction characters',
      'name must contain a visible character',
    ]);
  });

  it('refuses a feature of more values than any real one, unread', () => {
    const files = imdfFilesFixture();
    const amenity = files.amenity?.[0];
    if (amenity === undefined) throw new Error('no amenity');
    (amenity.properties as Record<string, unknown>).unit_ids = new Array(10_000).fill(
      IMDF_ID.walkway,
    );
    expect(refused(imdfArchive(files)).issues[0]?.message).toContain('it was not read');
  });

  it('reports a problem of the draft as a format 2 problem', () => {
    const files = imdfFilesFixture();
    const first = files.level?.[1];
    if (first === undefined) throw new Error('no level');
    (first.properties as Record<string, unknown>).ordinal = 0;
    const result = refused(imdfArchive(files));
    expect(result.issues[0]?.path[0]).toBe('draft');
    expect(result.issues[0]?.message).toBe('two levels of one building never share an ordinal');
  });
});

type WayfindingCoordinateLike = readonly [number, number];

describe('the mapping table and its tests', () => {
  it('has a test for every row, and every test names a row', () => {
    const source = readFileSync(new URL('./wayfinding-imdf.ts', import.meta.url), 'utf8');
    const inTable = [...source.matchAll(/^\/\/ \| (R\d\d) \|/gm)].map((match) => match[1]);
    expect(inTable).toEqual([...IMDF_MAPPING_ROWS]);
    expect([...covered].sort()).toEqual([...IMDF_MAPPING_ROWS]);
  });

  it('every export of the fixture parses back as IMDF this import reads', () => {
    for (const includeHidden of [true, false]) {
      const out = exportImdf(wayfindingV2Fixture(), { ...OPTIONS, includeHidden });
      expect(importImdf(asArchive(out)).ok).toBe(true);
      expect(parseWayfindingMapV2(wayfindingV2Fixture()).ok).toBe(true);
    }
  });
});
