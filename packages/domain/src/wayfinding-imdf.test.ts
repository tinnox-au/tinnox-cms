import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  WAYFINDING_V2_LIMITS,
  parseWayfindingMapV2,
  type WayfindingConnectorV2,
  type WayfindingMapV2,
} from '@tinnox/contracts';
import {
  IMDF_BACK_OF_HOUSE_UNITS,
  IMDF_DROPPED,
  IMDF_EXPORT_REFUSED,
  IMDF_IMPORT_LIMITS,
  IMDF_IMPORT_NEEDS,
  IMDF_IMPORT_NEEDS_PLACE,
  IMDF_LEFT_OUT,
  IMDF_MAPPING_ROWS,
  completeImdfImport,
  exportImdf,
  imdfNeedsOrdinalCheck,
  imdfNeedsStepFreeCheck,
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
  withoutHidden,
} from './wayfinding-imdf.test-support.ts';
import { pathV2, wayfindingV2Fixture } from './wayfinding-v2.test-support.ts';
import { METRES_PER_LAT, METRES_PER_LON } from './wayfinding.test-support.ts';
import { WORKED_TEST_TIMEOUT_MS, workedMs } from './worked-ms.test-support.ts';

// Some tests of this file hold work to a budget.
vi.setConfig({ testTimeout: WORKED_TEST_TIMEOUT_MS });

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

/** An export that must not be refused. */
function exported(map: WayfindingMapV2, options: ImdfExportOptions): ImdfExport {
  const result = exportImdf(map, options);
  if (!result.ok) throw new Error(`refused: ${result.reason}`);
  return result;
}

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
    const out = exported(wayfindingV2Fixture(), OPTIONS);
    expect(out.manifest).toEqual({
      version: '1.0.0',
      created: OPTIONS.created,
      generated_by: 'TINNOX CMS',
      language: 'en',
      extensions: null,
    });
    expect(() => exported(wayfindingV2Fixture(), { ...OPTIONS, created: 'yesterday' })).toThrow(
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
    const out = exported(wayfindingV2Fixture(), OPTIONS);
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
    const out = exported(map, OPTIONS);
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
    const out = exported(wayfindingV2Fixture(), OPTIONS);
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
    const out = exported(wayfindingV2Fixture(), OPTIONS);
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
    const units = features(exported(map, OPTIONS), 'unit').map((u) => u.properties.category);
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
      const out = exported(wayfindingV2Fixture(), OPTIONS);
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
    const out = exported(map, OPTIONS);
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
    const out = exported(wayfindingV2Fixture(), OPTIONS);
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
        // Never step-free from IMDF, whatever its accessibility says (L1).
        step_free: false,
        direction: 'both',
        max_height_m: null,
        audience: 'public',
      });
      expect(door.geometry.coordinates).toEqual([imdfPoint([12, 0]), imdfPoint([12, 0])]);
      expect(dropped(report, IMDF_DROPPED.opening)).toBe(1);
      // A badge reader makes it hidden; a vehicle door is dropped (M1).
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
      const vehicle = imported(imdfArchive(files));
      expect(
        vehicle.draft.connectors.features.some((c) => c.properties.ref === IMDF_ID.entrance),
      ).toBe(false);
      expect(vehicle.draft.places.features.some((p) => p.properties.ref === IMDF_ID.entrance)).toBe(
        false,
      );
      expect(dropped(vehicle.report, IMDF_DROPPED.vehicleOpening)).toBe(1);
      // Out: no openings.
      expect(features(exported(wayfindingV2Fixture(), OPTIONS), 'opening')).toEqual([]);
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
    const map = wayfindingV2Fixture();
    const liftA = map.connectors.features[1];
    if (liftA === undefined) throw new Error('no lift');
    map.connectors.features.push(
      {
        ...liftA,
        properties: { ...liftA.properties, ref: 'esc', kind: 'escalator', step_free: false },
      },
      { ...liftA, properties: { ...liftA.properties, ref: 'lift-down', direction: 'backward' } },
    );
    const out = exported(map, OPTIONS);
    const [elevator, stairs, escalatorUp, escalatorDown, oneWay] = features(out, 'relationship');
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
    // A two-way escalator: one directed relationship each way, as IMDF asks (L4).
    expect(
      [escalatorUp, escalatorDown].map((r) => [r?.properties.category, r?.properties.direction]),
    ).toEqual([
      ['escalator', 'directed'],
      ['escalator', 'directed'],
    ]);
    expect(escalatorDown?.properties.origin).toEqual(escalatorUp?.properties.destination);
    // A one-way lift: directed, from where the way starts (the top, here).
    expect(oneWay?.properties).toMatchObject({
      category: 'elevator',
      direction: 'directed',
      origin: { id: level(1), feature_type: 'level' },
      destination: { id: level(-1), feature_type: 'level' },
    });
    // Back: the two escalator relationships are two one-way connectors.
    const back = imported(asArchive(out)).draft.connectors.features;
    expect(
      back.filter((c) => c.properties.kind === 'escalator').map((c) => c.properties.direction),
    ).toEqual(['forward', 'backward']);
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
    // A traversal with no opening is not a door (N2).
    expect(dropped(result.report, IMDF_DROPPED.traversalNoDoor)).toBe(1);
    // Out: an entrance has no opening to go through, and is left out (L4).
    const out = exported(wayfindingV2Fixture(), OPTIONS);
    expect(features(out, 'relationship').some((r) => r.properties.category === 'traversal')).toBe(
      false,
    );
    expect(out.leftOut).toContainEqual({
      layer: 'connectors',
      ref: 'front-door',
      reason: IMDF_LEFT_OUT.entrance,
    });
  });

  row('R13', 'fixture, section, geofence, kiosk, detail and unknown types are not read', () => {
    const files: Record<string, unknown> = {
      ...imdfFilesFixture(),
      section: [{ anything: 'at all' }],
      'imdf:extension:x:y': 'not even a collection',
    };
    const { report } = imported(imdfArchive(files));
    expect(dropped(report, IMDF_DROPPED.unreadType)).toBe(3);
    const out = exported(wayfindingV2Fixture(), OPTIONS);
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
    const open = exported(map, { ...OPTIONS, includeHidden: false });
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
    const full = exported(map, OPTIONS);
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
    const out = exported(wayfindingV2Fixture(), OPTIONS);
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
    const one = exported(wayfindingV2Fixture(), OPTIONS);
    const two = exported(wayfindingV2Fixture(), OPTIONS);
    const other = exported(wayfindingV2Fixture(), { ...OPTIONS, idSeed: 'another-site' });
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
    const kept = exported(map, OPTIONS);
    expect(features(kept, 'level').map((l) => l.id)).toEqual(
      map.levels.features.map((l) => l.properties.ref),
    );
  });

  row('R17', 'what IMDF has no word for is left out, and says so', () => {
    const out = exported(wayfindingV2Fixture(), OPTIONS);
    expect(out.leftOut.filter((entry) => entry.layer !== 'paths')).toEqual([
      { layer: 'places', ref: 'main-gate', reason: IMDF_LEFT_OUT.noWord },
      { layer: 'places', ref: 'visitor-parking', reason: IMDF_LEFT_OUT.noUnit },
      { layer: 'places', ref: '1.01', reason: IMDF_LEFT_OUT.noLabel },
      { layer: 'places', ref: 'wc-1', reason: IMDF_LEFT_OUT.noUnit },
      { layer: 'connectors', ref: 'front-door', reason: IMDF_LEFT_OUT.entrance },
      { layer: 'connectors', ref: 'car-ramp', reason: IMDF_LEFT_OUT.vehicle },
      { layer: 'connectors', ref: 'side-exit', reason: IMDF_LEFT_OUT.entrance },
    ]);
  });
});

describe('the round trip: format 2 to IMDF and back', () => {
  it('keeps everything the mapping table says it keeps', () => {
    const { map, ref } = uuidFixture();
    const out = exported(map, OPTIONS);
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
    // R11, R12: the connectors for people, with their levels, points and direction; names, the
    // entrances (no opening to write) and the vehicle ramp are lost.
    const connector = (old: string) => find(map.connectors.features, ref(old));
    const lost = (old: string, changes: Partial<WayfindingConnectorV2['properties']>) => ({
      ...connector(old),
      properties: { ...connector(old).properties, name: null, ...changes },
    });
    expect(draft.connectors.features).toEqual([lost('lift-a', {}), lost('stairs-a', {})]);
    // R15: with the paths drawn again, it is a document once more.
    expect(completeImdfImport(draft, map.paths.features).ok).toBe(true);
  });

  it('a public export comes back with nothing hidden', () => {
    const { map } = uuidFixture();
    const back = imported(asArchive(exported(map, { ...OPTIONS, includeHidden: false }))).draft;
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
    const out = exported(document.map, OPTIONS);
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

  it('an archive imported, exported and imported again is the same map, reference by reference', () => {
    const { draft } = imported();
    const line = [
      pathV2(IMDF_ID.ground, [
        [0, 5],
        [40, 5],
      ]),
    ];
    const document = completeImdfImport(draft, line);
    if (!document.ok) throw new Error('not a document');
    const again = imported(asArchive(exported(document.map, OPTIONS))).draft;
    // R12: IMDF joins a door through an opening, which format 2 does not keep.
    const connectors = draft.connectors.features.filter((c) => c.properties.kind !== 'entrance');
    expect(connectors).toHaveLength(draft.connectors.features.length - 1);
    // Links and Wayfinding apps name a place by its reference, so a business keeps its own.
    expect(again).toEqual({ ...draft, connectors: { ...draft.connectors, features: connectors } });
    // And from then on nothing changes any more.
    const second = completeImdfImport(again, line);
    if (!second.ok) throw new Error('not a document');
    expect(imported(asArchive(exported(second.map, OPTIONS))).draft).toEqual(again);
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
    const started = workedMs();
    const result = refused(imdfArchive(files));
    expect(workedMs() - started).toBeLessThan(2_000);
    expect(result.truncated).toBe(true);
    expect(result.issues.at(-1)?.message).toContain('coordinates together');
  });

  it('never repeats the input in a message, and stops at the limit of problems', () => {
    const files = imdfFilesFixture();
    const long = 'x'.repeat(5_000_000);
    files.occupant = Array.from({ length: 500 }, (_, n) =>
      imdfFeature('occupant', uuid(5_000 + n), null, {
        category: 'shopping',
        name: { en: long },
        anchor_id: IMDF_ID.anchor,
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
    expect(result.issues[0]?.path).toEqual(['level', 'features', 1, 'properties', 'ordinal']);
    expect(result.issues[0]?.message).toBe('two levels of one building never share an ordinal');
  });

  it('reports the archive index even when an earlier level was left out of the draft', () => {
    const files = imdfFilesFixture();
    const first = files.level?.[1];
    if (first === undefined) throw new Error('no level');
    (first.properties as Record<string, unknown>).ordinal = 0;
    files.level?.unshift({
      ...first,
      id: uuid(900),
      properties: { ...(first.properties as object), building_ids: [uuid(901)] },
    });
    expect(refused(imdfArchive(files)).issues.map((issue) => issue.path)).toEqual([
      ['level', 'features', 0, 'properties', 'building_ids'],
      ['level', 'features', 2, 'properties', 'ordinal'],
    ]);
  });

  it.each(['unit', 'opening'])('refuses a %s whose level is the venue', (type) => {
    // The import adds the venue as the ground outside only when no level is that ground.
    for (const outdoor of [false, true]) {
      const files = imdfFilesFixture();
      const feature = files[type]?.[0];
      const ground = files.level?.[0];
      if (feature === undefined || ground === undefined) throw new Error('no feature');
      (feature.properties as Record<string, unknown>).level_id = IMDF_ID.venue;
      if (outdoor) {
        files.level?.push({
          ...ground,
          id: uuid(910),
          properties: { ...(ground.properties as object), outdoor: true, building_ids: null },
        });
      }
      expect(refused(imdfArchive(files)).issues).toEqual([
        {
          path: [type, 'features', 0, 'properties', 'level_id'],
          message: 'this is the id of the venue: name one of the levels of the archive',
        },
      ]);
    }
  });

  const BAD_NAMES = [
    ['a line break', 'Hall\nA'],
    ['a direction mark', 'Hall \u202eA'],
    ['121 characters', 'x'.repeat(121)],
    ['a broken character', 'Hall \ud800'],
  ] as const;

  it.each(BAD_NAMES)('leaves out an optional name with %s, and counts it', (_what, text) => {
    for (const [type, id] of [
      ['building', IMDF_ID.building],
      ['unit', IMDF_ID.walkway],
      ['opening', IMDF_ID.entrance],
      ['amenity', IMDF_ID.atm],
    ] as const) {
      const named = (name: unknown) => {
        const files = imdfFilesFixture();
        const feature = files[type]?.find((one) => one.id === id);
        if (feature === undefined) throw new Error(`no ${type}`);
        (feature.properties as Record<string, unknown>).name = name;
        return imported(imdfArchive(files));
      };
      const bad = named({ en: text });
      const none = named(null);
      expect(bad.draft).toEqual(none.draft);
      expect(dropped(bad.report, IMDF_DROPPED.optionalName)).toBe(1);
      expect(dropped(none.report, IMDF_DROPPED.optionalName)).toBe(0);
    }
  });

  it.each(BAD_NAMES)('still refuses a required name with %s', (_what, text) => {
    for (const type of ['level', 'occupant']) {
      const files = imdfFilesFixture();
      const feature = files[type]?.[0];
      if (feature === undefined) throw new Error(`no ${type}`);
      (feature.properties as Record<string, unknown>).name = { en: text };
      const { issues } = refused(imdfArchive(files));
      expect(issues.map((issue) => issue.path)).toEqual([
        [type, 'features', 0, 'properties', 'name'],
      ]);
      expect(issues[0]?.message).not.toContain('Hall');
    }
  });

  it('still refuses an optional name that is not a label at all', () => {
    const files = imdfFilesFixture();
    const unit = files.unit?.[0];
    if (unit === undefined) throw new Error('no unit');
    (unit.properties as Record<string, unknown>).name = 'Hall';
    expect(refused(imdfArchive(files)).issues[0]?.path).toEqual([
      'unit',
      'features',
      0,
      'properties',
      'name',
    ]);
  });
});

type WayfindingCoordinateLike = readonly [number, number];

describe('importImdf: bounded work on hostile input (review H1)', () => {
  // Each of these took from seconds to minutes, or a gigabyte, before the limits; each must
  // now be refused or finish well under a second. The bound asserted is 1 s: real headroom on
  // a loaded machine, where they take tens of milliseconds.
  const quick = <T>(run: () => T): T => {
    const started = workedMs();
    const result = run();
    expect(workedMs() - started).toBeLessThan(1_000);
    return result;
  };
  const bare = () => {
    const files = imdfFilesFixture();
    for (const type of ['unit', 'opening', 'relationship', 'amenity', 'anchor', 'occupant']) {
      files[type] = [];
    }
    return files;
  };

  it('leaves out five hundred optional names of five million characters', () => {
    const files = imdfFilesFixture();
    const long = 'x'.repeat(5_000_000);
    files.unit?.push(
      ...Array.from({ length: 500 }, (_, n) =>
        imdfFeature('unit', uuid(5_000 + n), imdfBox(0, 0, 1, 1), {
          category: 'room',
          name: { en: long },
          level_id: IMDF_ID.ground,
        }),
      ),
    );
    const archive = imdfArchive(files);
    const { report } = quick(() => imported(archive));
    expect(dropped(report, IMDF_DROPPED.optionalName)).toBe(500);
  });

  it('more levels than a map holds, each naming one building fifty times, is refused unread', () => {
    const files = bare();
    const base = files.level?.[0];
    if (base === undefined) throw new Error('no level');
    files.level = Array.from({ length: 4_000 }, (_, n) => ({
      ...base,
      id: uuid(100_000 + n),
      properties: {
        ...(base.properties as object),
        building_ids: new Array<string>(50).fill(IMDF_ID.building),
      },
    }));
    const result = quick(() => refused(imdfArchive(files)));
    expect(result).toEqual({
      ok: false,
      issues: [{ path: ['level', 'features'], message: 'a map has at most 30 levels' }],
      truncated: false,
    });
  });

  it('a level naming its building a hundred times counts it once', () => {
    const files = bare();
    files.footprint = [];
    const level = files.level?.[0];
    if (level === undefined) throw new Error('no level');
    (level.properties as Record<string, unknown>).building_ids = new Array<string>(100).fill(
      IMDF_ID.building,
    );
    const { report, draft } = quick(() => imported(imdfArchive(files))) as ReturnType<
      typeof imported
    >;
    expect(dropped(report, IMDF_DROPPED.extraBuilding)).toBe(0);
    expect(find(draft.levels.features, IMDF_ID.ground).properties.building).toBe(IMDF_ID.building);
    // More different ids in one list than the limit is refused.
    (level.properties as Record<string, unknown>).building_ids = Array.from(
      { length: IMDF_IMPORT_LIMITS.maxIdsPerList + 1 },
      (_, n) => uuid(200_000 + n),
    );
    expect(refused(imdfArchive(files)).issues[0]?.message).toBe('a list holds at most 32 ids');
  });

  it('a large unit named by a thousand relationships, thirty times each, is worked out once', () => {
    const files = imdfFilesFixture();
    const ring: WayfindingCoordinateLike[] = [];
    const points = 90_000;
    for (let n = 0; n < points; n += 1) {
      const angle = (2 * Math.PI * n) / points;
      ring.push([135 + 0.0001 * Math.cos(angle), -30 + 0.0001 * Math.sin(angle)]);
    }
    ring.push(ring[0] ?? [135, -30]);
    const walkway = files.unit?.[0];
    if (walkway === undefined) throw new Error('no unit');
    walkway.geometry = { type: 'Polygon', coordinates: [ring] };
    const ref = { id: IMDF_ID.walkway, feature_type: 'unit' };
    files.relationship = Array.from({ length: 1_000 }, (_, n) =>
      imdfFeature('relationship', uuid(300_000 + n), null, {
        category: 'stairs',
        direction: 'undirected',
        origin: ref,
        intermediary: new Array(30).fill(ref),
        destination: ref,
        hours: null,
      }),
    );
    quick(() => importImdf(imdfArchive(files)));
    // More relationships than the limit is refused before any is read.
    files.relationship = new Array<Record<string, unknown>>(
      IMDF_IMPORT_LIMITS.maxRelationships + 1,
    ).fill({});
    expect(refused(imdfArchive(files)).issues[0]?.path).toEqual(['relationship', 'features']);
  });

  it('an 8 MB address unit named by a thousand anchors is looked at once, and is no code', () => {
    const files = imdfFilesFixture();
    const shop = files.address?.[1];
    if (shop === undefined) throw new Error('no address');
    (shop.properties as Record<string, unknown>).unit = 'u'.repeat(8_000_000);
    files.anchor = Array.from({ length: 1_000 }, (_, n) =>
      imdfFeature(
        'anchor',
        uuid(400_000 + n),
        { type: 'Point', coordinates: imdfPoint([10, 20]) },
        {
          address_id: IMDF_ID.shopAddress,
          unit_id: IMDF_ID.shop,
        },
      ),
    );
    files.occupant = Array.from({ length: 1_000 }, (_, n) =>
      imdfFeature('occupant', uuid(500_000 + n), null, {
        name: { en: 'Shop' },
        category: 'shopping',
        anchor_id: uuid(400_000 + n),
      }),
    );
    const { draft, report } = quick(() => imported(imdfArchive(files))) as ReturnType<
      typeof imported
    >;
    expect(draft.places.features.filter((p) => p.properties.code !== null)).toEqual([]);
    expect(dropped(report, IMDF_DROPPED.code)).toBe(1_000);
  });

  it('a building boxed from a level of 390,000 points listed a hundred times', () => {
    const files = bare();
    files.footprint = [];
    const ring: WayfindingCoordinateLike[] = [];
    for (let n = 0; n < 390_000; n += 1) {
      const angle = (2 * Math.PI * n) / 390_000;
      ring.push([135 + 0.001 * Math.cos(angle), -30 + 0.001 * Math.sin(angle)]);
    }
    ring.push(ring[0] ?? [135, -30]);
    const level = files.level?.[0];
    if (level === undefined) throw new Error('no level');
    level.geometry = { type: 'Polygon', coordinates: [ring] };
    (level.properties as Record<string, unknown>).building_ids = new Array<string>(100).fill(
      IMDF_ID.building,
    );
    const before = process.memoryUsage().heapUsed;
    quick(() => importImdf(imdfArchive(files)));
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(200 * 1024 * 1024);
  });
});

describe('importImdf: nothing a route would trust is invented (review M1 to M4, L1, L6)', () => {
  it('M1: a vehicle door is dropped, and the needs say vehicle entrances are drawn by hand', () => {
    const files = imdfFilesFixture();
    files.opening?.push(
      imdfFeature(
        'opening',
        uuid(600),
        { type: 'LineString', coordinates: [imdfPoint([30, 0]), imdfPoint([36, 0])] },
        { category: 'automobile', access_control: null, level_id: IMDF_ID.ground },
      ),
    );
    const { draft, report } = imported(imdfArchive(files));
    expect(draft.connectors.features.some((c) => c.properties.modes !== 'walk')).toBe(false);
    expect(dropped(report, IMDF_DROPPED.vehicleOpening)).toBe(1);
    expect(report.needs.some((need) => need.includes('vehicle entrances'))).toBe(true);
  });

  it('M2: a principal door on another ordinal than the outside is a place, not a join', () => {
    const files = imdfFilesFixture();
    files.opening?.push(
      imdfFeature(
        'opening',
        uuid(601),
        { type: 'LineString', coordinates: [imdfPoint([20, 12]), imdfPoint([20, 16])] },
        {
          category: 'pedestrian.principal',
          access_control: null,
          name: { en: 'Bridge Door' },
          level_id: IMDF_ID.first,
        },
      ),
    );
    const { draft, report } = imported(imdfArchive(files));
    expect(find(draft.places.features, uuid(601)).properties.kind).toBe('entrance');
    expect(draft.connectors.features.some((c) => c.properties.ref === uuid(601))).toBe(false);
    expect(dropped(report, IMDF_DROPPED.entranceOrdinal)).toBe(1);
    expect(report.needs.some((need) => need.includes('joins the levels it says'))).toBe(true);
  });

  it('M3: a traversal through a door stands at the door, and the door is joined once', () => {
    const files = imdfFilesFixture();
    files.relationship?.push(
      imdfFeature('relationship', uuid(602), null, {
        category: 'traversal',
        direction: 'undirected',
        origin: { id: IMDF_ID.walkway, feature_type: 'unit' },
        intermediary: [{ id: IMDF_ID.entrance, feature_type: 'opening' }],
        destination: { id: IMDF_ID.venue, feature_type: 'level' },
        hours: null,
      }),
    );
    const { draft } = imported(imdfArchive(files));
    const door = find(draft.connectors.features, uuid(602));
    expect(door.properties.kind).toBe('entrance');
    expect(door.geometry.coordinates).toEqual([imdfPoint([12, 0]), imdfPoint([12, 0])]);
    expect(draft.connectors.features.some((c) => c.properties.ref === IMDF_ID.entrance)).toBe(
      false,
    );
  });

  it('M4: the centroid of an L-shaped unit and of a 3 m one is where it is', () => {
    const files = imdfFilesFixture();
    const shape = (corners: [number, number][]) => ({
      type: 'Polygon',
      coordinates: [[...corners, corners[0] ?? [0, 0]].map((corner) => imdfPoint(corner))],
    });
    files.unit?.push(
      imdfFeature(
        'unit',
        uuid(603),
        // An L of a 20 x 10 m bar and a 10 x 10 m foot: its centroid is (25/3, 25/3) m.
        shape([
          [0, 0],
          [20, 0],
          [20, 10],
          [10, 10],
          [10, 20],
          [0, 20],
        ]),
        { category: 'room', name: { en: 'Ell' }, level_id: IMDF_ID.first },
      ),
      imdfFeature(
        'unit',
        uuid(604),
        shape([
          [30, 20],
          [33, 20],
          [33, 23],
          [30, 23],
        ]),
        { category: 'room', name: { en: 'Cupboard' }, level_id: IMDF_ID.first },
      ),
    );
    const { draft } = imported(imdfArchive(files));
    const off = (ref: string, metres: [number, number]) => {
      const got = find(draft.places.features, ref).geometry.coordinates;
      const want = imdfPoint(metres);
      return Math.hypot((got[0] - want[0]) * METRES_PER_LON, (got[1] - want[1]) * METRES_PER_LAT);
    };
    expect(off(uuid(603), [25 / 3, 25 / 3])).toBeLessThan(0.05);
    expect(off(uuid(604), [31.5, 21.5])).toBeLessThan(0.05);
  });

  it('L1: only a lift is step-free; an undirected escalator is dropped; a directed lift one-way', () => {
    const files = imdfFilesFixture();
    const walk = { id: IMDF_ID.walkway, feature_type: 'unit' };
    const walk1 = { id: IMDF_ID.walkway1, feature_type: 'unit' };
    const lift = { id: IMDF_ID.lift, feature_type: 'unit' };
    const lift1 = { id: IMDF_ID.lift1, feature_type: 'unit' };
    const relation = (n: number, category: string, direction: string, a: object, b: object) =>
      imdfFeature('relationship', uuid(n), null, {
        category,
        direction,
        origin: a,
        intermediary: null,
        destination: b,
        hours: null,
      });
    files.relationship = [
      relation(610, 'ramp', 'undirected', walk, walk1),
      relation(611, 'movingwalkway', 'undirected', walk, walk1),
      relation(612, 'escalator', 'undirected', walk, walk1),
      relation(613, 'elevator', 'directed', lift1, lift),
    ];
    const { draft, report } = imported(imdfArchive(files));
    expect(find(draft.connectors.features, uuid(610)).properties.step_free).toBe(false);
    // A moving walkway with no direction is dropped, as an escalator is (N4).
    expect(draft.connectors.features.some((c) => c.properties.ref === uuid(611))).toBe(false);
    expect(dropped(report, IMDF_DROPPED.walkwayUndirected)).toBe(1);
    expect(draft.connectors.features.some((c) => c.properties.ref === uuid(612))).toBe(false);
    expect(dropped(report, IMDF_DROPPED.escalatorUndirected)).toBe(1);
    expect(find(draft.connectors.features, uuid(613)).properties).toMatchObject({
      step_free: true,
      direction: 'backward',
    });
    expect(report.needs).toContain(imdfNeedsStepFreeCheck(1));
  });

  it('L6: a relationship of levels alone, with no points, has its own reason', () => {
    const files = imdfFilesFixture();
    files.relationship = [
      imdfFeature('relationship', uuid(620), null, {
        category: 'stairs',
        direction: 'undirected',
        origin: { id: IMDF_ID.ground, feature_type: 'level' },
        intermediary: null,
        destination: { id: IMDF_ID.first, feature_type: 'level' },
        hours: null,
      }),
    ];
    const { report } = imported(imdfArchive(files));
    expect(dropped(report, IMDF_DROPPED.relationshipNoPoint)).toBe(1);
    expect(dropped(report, IMDF_DROPPED.relationshipMissing)).toBe(0);
  });

  it('L2: an empty MultiPolygon is a problem, never a silent drop or an empty refusal', () => {
    for (const where of ['venue', 'unit', 'level'] as const) {
      const files = imdfFilesFixture();
      const feature = files[where]?.[0];
      if (feature === undefined) throw new Error(`no ${where}`);
      feature.geometry = { type: 'MultiPolygon', coordinates: [] };
      const result = refused(imdfArchive(files));
      expect(result.issues[0]?.path).toEqual([where, 'features', 0, 'geometry', 'coordinates']);
    }
  });
});

describe('importImdf and exportImdf: audience fails closed (review M5, M6, L3, L5)', () => {
  it('M5: any access control but none hides the entrance', () => {
    for (const control of ['badgereader', { badgereader: true }, 1, true, ['guard']]) {
      const files = imdfFilesFixture();
      const opening = files.opening?.[0];
      if (opening === undefined) throw new Error('no opening');
      (opening.properties as Record<string, unknown>).access_control = control;
      const { draft } = imported(imdfArchive(files));
      expect(find(draft.places.features, IMDF_ID.entrance).properties.audience).toBe('hidden');
      expect(find(draft.connectors.features, IMDF_ID.entrance).properties.audience).toBe('hidden');
    }
  });

  it('M5: a level listing a public and a restricted building is hidden', () => {
    const files = imdfFilesFixture();
    files.building?.push(
      imdfFeature('building', uuid(700), null, {
        category: 'unspecified',
        restriction: 'restricted',
        name: { en: 'Secure Wing' },
      }),
    );
    files.footprint?.push(
      imdfFeature('footprint', uuid(701), imdfBox(0, 0, 40, 30), {
        category: 'ground',
        name: null,
        building_ids: [uuid(700)],
      }),
    );
    const level = files.level?.[1];
    if (level === undefined) throw new Error('no level');
    (level.properties as Record<string, unknown>).building_ids = [IMDF_ID.building, uuid(700)];
    const { draft } = imported(imdfArchive(files));
    expect(find(draft.levels.features, IMDF_ID.first).properties.audience).toBe('hidden');
    expect(find(draft.places.features, IMDF_ID.office).properties.audience).toBe('hidden');
  });

  it('says in its own words that a name is too long', () => {
    const files = imdfFilesFixture();
    const level = files.level?.[0];
    const shop = files.occupant?.[0];
    if (level === undefined || shop === undefined) throw new Error('no feature');
    const long = { en: 'n'.repeat(WAYFINDING_V2_LIMITS.maxNameLength + 1) };
    (level.properties as Record<string, unknown>).name = long;
    (shop.properties as Record<string, unknown>).name = long;
    const sentence = `text here can be at most ${WAYFINDING_V2_LIMITS.maxNameLength} characters`;
    expect(refused(imdfArchive(files)).issues.map((issue) => issue.message)).toEqual([
      sentence,
      sentence,
    ]);
  });

  it('says which geometry a feature needs, and what a position is', () => {
    const messageOf = (type: string, index: number, geometry: unknown) => {
      const files = imdfFilesFixture();
      const feature = files[type]?.[index];
      if (feature === undefined) throw new Error(`no ${type}`);
      feature.geometry = geometry;
      return refused(imdfArchive(files)).issues.map((issue) => issue.message);
    };
    const here = imdfPoint([5, 5]);
    expect(messageOf('unit', 0, { type: 'Point', coordinates: here })).toEqual([
      'the geometry here is a Polygon or a MultiPolygon',
    ]);
    expect(messageOf('unit', 0, null)).toEqual([
      'the geometry here is a Polygon or a MultiPolygon',
    ]);
    const ring = [here, [200, 0], imdfPoint([6, 6]), here];
    expect(messageOf('unit', 0, { type: 'Polygon', coordinates: [ring] })).toEqual([
      'the coordinates of a polygon are rings of positions, each two numbers: a longitude then a latitude, in degrees',
    ]);
    expect(messageOf('amenity', 0, { type: 'LineString', coordinates: [here, here] })).toEqual([
      'the geometry here is a Point: two numbers, a longitude then a latitude, in degrees',
    ]);
    expect(messageOf('amenity', 0, { type: 'Point', coordinates: [...here, 12] })).toEqual([
      'the geometry here is a Point: two numbers, a longitude then a latitude, in degrees',
    ]);
    expect(messageOf('opening', 0, { type: 'Point', coordinates: here })).toEqual([
      'the geometry here is a LineString of positions, each two numbers: a longitude then a latitude, in degrees',
    ]);
  });

  it('reads the same label whatever the order of its language tags', () => {
    const nameOf = (label: Record<string, string>, language: string) => {
      const files = imdfFilesFixture();
      const building = files.building?.[0];
      if (building === undefined) throw new Error('no building');
      (building.properties as Record<string, unknown>).name = label;
      const archive = imdfArchive(files, { ...imdfManifestFixture(), language });
      return find(imported(archive).draft.buildings.features, IMDF_ID.building).properties.name;
    };
    // Two regions of the manifest's language, and two spellings of one tag.
    for (const [language, one, other] of [
      ['en', 'en-GB', 'en-AU'],
      ['en', 'EN', 'en'],
      ['fr', 'en-GB', 'en-AU'],
    ] as const) {
      const forward = nameOf({ [one]: 'First Written', [other]: 'Second Written' }, language);
      const backward = nameOf({ [other]: 'Second Written', [one]: 'First Written' }, language);
      expect(backward, `${language}: ${one}, ${other}`).toBe(forward);
    }
    // The manifest's own tag still wins over a region of it, wherever it stands.
    expect(nameOf({ 'en-AU': 'Regional', en: 'Plain' }, 'en')).toBe('Plain');
    expect(nameOf({ en: 'Plain', 'en-AU': 'Regional' }, 'en')).toBe('Plain');
  });

  it('a directed relationship takes its direction from its origin and destination, or is dropped (T29)', () => {
    const unit = (id: string) => ({ id, feature_type: 'unit' });
    const escalatorOf = (ends: Record<string, unknown>) => {
      const files = imdfFilesFixture();
      const escalator = files.relationship?.[1];
      if (escalator === undefined) throw new Error('no relationship');
      Object.assign(escalator.properties as Record<string, unknown>, ends);
      const { draft, report } = imported(imdfArchive(files));
      return {
        made: draft.connectors.features.find((c) => c.properties.ref === IMDF_ID.escalator),
        dropped: dropped(report, IMDF_DROPPED.directedNoEnds),
      };
    };
    // No origin, no destination: the order of the intermediaries is not a direction.
    for (const intermediary of [
      [unit(IMDF_ID.walkway), unit(IMDF_ID.walkway1)],
      [unit(IMDF_ID.walkway1), unit(IMDF_ID.walkway)],
    ]) {
      expect(escalatorOf({ origin: null, destination: null, intermediary })).toEqual({
        made: undefined,
        dropped: 1,
      });
    }
    // One end only.
    expect(escalatorOf({ destination: null, intermediary: [unit(IMDF_ID.walkway1)] })).toEqual({
      made: undefined,
      dropped: 1,
    });
    expect(escalatorOf({ origin: null, intermediary: [unit(IMDF_ID.walkway)] })).toEqual({
      made: undefined,
      dropped: 1,
    });
    // Both ends on level 1, by way of the ground floor: up or down, the archive does not say.
    expect(
      escalatorOf({
        origin: unit(IMDF_ID.walkway1),
        intermediary: [unit(IMDF_ID.walkway)],
        destination: unit(IMDF_ID.office),
      }),
    ).toEqual({ made: undefined, dropped: 1 });
    // Both ends, on two levels: the direction is theirs, whatever lies between.
    const down = escalatorOf({
      origin: unit(IMDF_ID.walkway1),
      intermediary: [unit(IMDF_ID.office)],
      destination: unit(IMDF_ID.walkway),
    });
    expect(down.made?.properties.direction).toBe('backward');
    expect(down.dropped).toBe(0);
  });

  it('a public building with no footprint is boxed from the levels that stay public (T24)', () => {
    const wide = imdfBox(-10, -5, 50, 30);
    const files = imdfFilesFixture();
    files.footprint = [];
    const first = files.level?.[1];
    if (first === undefined) throw new Error('no level');
    first.geometry = wide;
    (first.properties as Record<string, unknown>).restriction = 'restricted';
    // Level 1 is restricted and wider than the ground floor: its extent is in no public shape.
    const one = find(imported(imdfArchive(files)).draft.buildings.features, IMDF_ID.building);
    expect(one.properties.audience).toBe('public');
    expect(one.geometry.coordinates).toEqual(imdfBox(0, 0, 40, 30).coordinates);

    // The same for a level hidden because it is also in a restricted building.
    (first.properties as Record<string, unknown>).restriction = null;
    (first.properties as Record<string, unknown>).building_ids = [IMDF_ID.building, uuid(700)];
    files.building?.push(
      imdfFeature('building', uuid(700), null, {
        category: 'unspecified',
        restriction: 'restricted',
        name: { en: 'Secure Wing' },
      }),
    );
    const shared = imported(imdfArchive(files)).draft;
    expect(find(shared.levels.features, IMDF_ID.first).properties.audience).toBe('hidden');
    const two = find(shared.buildings.features, IMDF_ID.building);
    expect(two.properties.audience).toBe('public');
    expect(two.geometry.coordinates).toEqual(imdfBox(0, 0, 40, 30).coordinates);
    // The restricted building is boxed from its own level, and is hidden.
    const wing = find(shared.buildings.features, uuid(700));
    expect(wing.properties.audience).toBe('hidden');
    expect(wing.geometry.coordinates).toEqual(wide.coordinates);

    // No level of it stays public: the building has no shape the public may see, so it is hidden.
    const ground = files.level?.[0];
    if (ground === undefined) throw new Error('no level');
    (ground.properties as Record<string, unknown>).restriction = 'restricted';
    const none = find(imported(imdfArchive(files)).draft.buildings.features, IMDF_ID.building);
    expect(none.properties.audience).toBe('hidden');
    expect(none.geometry.coordinates).toEqual(wide.coordinates);
  });

  it('back of house: storage, mailroom, private lounges and kitchens come in hidden', () => {
    for (const category of IMDF_BACK_OF_HOUSE_UNITS) {
      const files = imdfFilesFixture();
      const office = files.unit?.[7];
      if (office === undefined) throw new Error('no office');
      (office.properties as Record<string, unknown>).category = category;
      const { draft } = imported(imdfArchive(files));
      expect(find(draft.areas.features, IMDF_ID.office).properties.audience).toBe('hidden');
    }
  });

  it('L3: under a restricted venue a relationship of levels is hidden, and one of one public level', () => {
    const files = imdfFilesFixture();
    const venue = files.venue?.[0];
    if (venue === undefined) throw new Error('no venue');
    (venue.properties as Record<string, unknown>).restriction = 'restricted';
    files.relationship?.push(
      imdfFeature(
        'relationship',
        uuid(710),
        { type: 'MultiPoint', coordinates: [imdfPoint([1, 1]), imdfPoint([1, 1])] },
        {
          category: 'stairs',
          direction: 'undirected',
          origin: { id: IMDF_ID.ground, feature_type: 'level' },
          intermediary: null,
          destination: { id: IMDF_ID.first, feature_type: 'level' },
          hours: null,
        },
      ),
    );
    const closed = imported(imdfArchive(files)).draft;
    expect(find(closed.connectors.features, uuid(710)).properties.audience).toBe('hidden');
    // An open venue, level 1 restricted: the lift joins one public level, so it is hidden.
    (venue.properties as Record<string, unknown>).restriction = null;
    const level = files.level?.[1];
    if (level === undefined) throw new Error('no level');
    (level.properties as Record<string, unknown>).restriction = 'restricted';
    const open = imported(imdfArchive(files)).draft;
    expect(find(open.connectors.features, IMDF_ID.liftLink).properties.audience).toBe('hidden');
  });

  it('M6: a public export boxes the public levels only, and refuses when none is public', () => {
    const map = wayfindingV2Fixture();
    const basement = map.levels.features[3];
    if (basement === undefined) throw new Error('no basement');
    basement.geometry = { type: 'Polygon', coordinates: imdfBox(-25, -900, 45, 25).coordinates };
    basement.properties.audience = 'hidden';
    for (const layer of [map.areas, map.places, map.paths] as const) {
      for (const feature of layer.features) {
        if (feature.properties.level === 'b1') feature.properties.audience = 'hidden';
      }
    }
    const open = exported(map, { ...OPTIONS, includeHidden: false });
    const [venue] = features(open, 'venue');
    const south = Math.min(
      ...((venue?.geometry?.coordinates as WayfindingCoordinateLike[][])[0] ?? []).map((p) => p[1]),
    );
    expect(south).toBeGreaterThan(imdfPoint([0, -100])[1]);
    for (const level of map.levels.features) level.properties.audience = 'hidden';
    for (const layer of [map.buildings, map.areas, map.places, map.paths, map.connectors]) {
      for (const feature of layer.features) feature.properties.audience = 'hidden';
    }
    expect(exportImdf(map, { ...OPTIONS, includeHidden: false })).toEqual({
      ok: false,
      reason: IMDF_EXPORT_REFUSED.nothingPublic,
    });
  });

  it('a public export does not say that a public connector serves a hidden level', () => {
    const map = wayfindingV2Fixture();
    const first = map.levels.features[2];
    if (first === undefined) throw new Error('no level 1');
    first.properties.audience = 'hidden';
    for (const layer of [map.areas, map.places, map.paths] as const) {
      for (const feature of layer.features) {
        if (feature.properties.level === 'l1') feature.properties.audience = 'hidden';
      }
    }
    const open = exported(map, { ...OPTIONS, includeHidden: false });
    expect(open.leftOut).toContainEqual({
      layer: 'connectors',
      ref: 'stairs-a',
      reason: IMDF_LEFT_OUT.notInExport,
    });
    expect(JSON.stringify(open.leftOut)).not.toContain('l1');
    expect(JSON.stringify(open.leftOut)).not.toContain('hidden');
  });

  it("L5: a hidden place never comes back public by sharing a public area's ref", () => {
    const { map, ref } = uuidFixture();
    // A hidden place takes the lobby's ref, in the plant room (hidden), so it is written.
    const plant = find(map.places.features, ref('plant-room'));
    plant.properties.ref = ref('lobby');
    const lobby = find(map.areas.features, ref('lobby'));
    lobby.properties.name = 'Main Lobby';
    lobby.properties.kind = 'room';
    const back = imported(asArchive(exported(map, OPTIONS))).draft;
    // The lobby's unit, named, comes back as a public place too: never under that ref.
    expect(
      back.places.features.some(
        (p) => p.properties.ref === ref('lobby') && p.properties.audience === 'public',
      ),
    ).toBe(false);
    const mainLobby = back.places.features.find((p) => p.properties.name === 'Main Lobby');
    expect(mainLobby?.properties.audience).toBe('public');
    expect(mainLobby?.properties.ref).not.toBe(ref('lobby'));
  });

  it("L4: no feature repeats the venue's or its address's id", () => {
    const first = exported(wayfindingV2Fixture(), OPTIONS);
    const venueId = features(first, 'venue')[0]?.id ?? '';
    const addressId = features(first, 'venue')[0]?.properties.address_id as string;
    const map = wayfindingV2Fixture();
    const [lobby, plant] = map.areas.features;
    if (lobby === undefined || plant === undefined) throw new Error('no areas');
    lobby.properties.ref = venueId;
    plant.properties.ref = addressId;
    const out = exported(map, OPTIONS);
    const ids = [...out.files.values()].flatMap((c) => c.features.map((f) => f.id));
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('exportImdf: nothing comes back more open than it went out', () => {
  it('a lift that is not step-free is left out: it would come back step-free', () => {
    const map = wayfindingV2Fixture();
    const lift = map.connectors.features[1];
    if (lift === undefined) throw new Error('no lift');
    lift.properties.step_free = false;
    const out = exported(map, OPTIONS);
    expect(out.leftOut).toContainEqual({
      layer: 'connectors',
      ref: 'lift-a',
      reason: IMDF_LEFT_OUT.liftSteps,
    });
    expect(features(out, 'relationship').some((r) => r.properties.category === 'elevator')).toBe(
      false,
    );
  });
});

describe("exportImdf: the cost at the format's limits (review M7)", () => {
  it('9,000 overlapping areas and 10,000 places: one unit per amenity, in bounded time', () => {
    const ring = imdfBox(0, 0, 100, 100);
    const map = wayfindingV2Fixture();
    map.levels.features = [
      { ...(map.levels.features[0] as (typeof map.levels.features)[number]), geometry: ring },
    ];
    map.buildings.features = [];
    map.connectors.features = [];
    map.paths.features = [
      pathV2('ground', [
        [0, 0],
        [1, 1],
      ]),
    ];
    map.areas.features = Array.from({ length: 9_000 }, (_, n) => ({
      type: 'Feature' as const,
      geometry: ring,
      properties: {
        ref: `a${n}`,
        level: 'ground',
        kind: 'corridor' as const,
        name: null,
        audience: 'public' as const,
      },
    }));
    map.places.features = Array.from({ length: 10_000 }, (_, n) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: imdfPoint([50, 50]) },
      properties: {
        ref: `p${n}`,
        level: 'ground',
        kind: 'toilet' as const,
        name: 'T',
        code: null,
        audience: 'public' as const,
      },
    }));
    expect(parseWayfindingMapV2(map).ok).toBe(true);
    const before = process.memoryUsage().heapUsed;
    const started = workedMs();
    const out = exported(map, OPTIONS);
    // About 0.1 s alone; 6 s leaves room for a loaded machine. Before: 13.6 s and 736 MB.
    expect(workedMs() - started).toBeLessThan(6_000);
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(200 * 1024 * 1024);
    const amenities = features(out, 'amenity');
    expect(amenities).toHaveLength(10_000);
    expect(amenities.every((a) => (a.properties.unit_ids as unknown[]).length === 1)).toBe(true);
  });
});

describe('review round 2: the export under hostile geometry (N1)', () => {
  /** A one-level map of the given areas and places, as format 2 holds it. */
  const flatMap = (
    areas: { ring: WayfindingCoordinateLike[]; kind?: 'corridor' | 'toilet' }[],
    places: { at: WayfindingCoordinateLike; kind: 'atm' | 'toilet' }[],
  ): WayfindingMapV2 => {
    const map = wayfindingV2Fixture();
    const ground = map.levels.features[0];
    if (ground === undefined) throw new Error('no ground');
    ground.geometry = imdfBox(0, 0, 100, 100);
    map.levels.features = [ground];
    map.buildings.features = [];
    map.connectors.features = [];
    map.paths.features = [
      pathV2('ground', [
        [0, 0],
        [1, 1],
      ]),
    ];
    map.areas.features = areas.map((area, n) => ({
      type: 'Feature' as const,
      geometry: { type: 'Polygon' as const, coordinates: [area.ring.map(([x, y]) => [x, y])] },
      properties: {
        ref: `a${n}`,
        level: 'ground',
        kind: area.kind ?? 'corridor',
        name: null,
        audience: 'public' as const,
      },
    }));
    map.places.features = places.map((place, n) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [place.at[0], place.at[1]] },
      properties: {
        ref: `p${n}`,
        level: 'ground',
        kind: place.kind,
        name: 'T',
        code: null,
        audience: 'public' as const,
      },
    }));
    return map;
  };
  /** A C around (50, 50) m: its box holds the centre, its polygon does not. */
  const cShape = (positions: number): WayfindingCoordinateLike[] => {
    const half = Math.floor(positions / 2) - 2;
    const arc = (radius: number, k: number) => {
      const angle = 0.2 + (2 * Math.PI - 0.4) * (k / half);
      return imdfPoint([50 + radius * Math.cos(angle), 50 + radius * Math.sin(angle)]);
    };
    const ring = [
      ...Array.from({ length: half + 1 }, (_, k) => arc(40, k)),
      ...Array.from({ length: half + 1 }, (_, k) => arc(30, half - k)),
    ];
    return [...ring, ring[0] ?? imdfPoint([0, 0])];
  };
  const centre = imdfPoint([50, 50]);
  // Each of these took seconds before the budget (10 s, 2.1 s per 1,000 places, 9.2 s); alone
  // they take tens of milliseconds. The bound, 3 s, leaves room for a loaded machine.
  const timed = (run: () => ImdfExport) => {
    const started = workedMs();
    const out = run();
    expect(workedMs() - started).toBeLessThan(3_000);
    return out;
  };

  it('9,000 areas of no extent and 10,000 places on their point', () => {
    const point = imdfPoint([50, 50]);
    const map = flatMap(
      Array.from({ length: 9_000 }, () => ({ ring: [point, point, point, point] })),
      Array.from({ length: 10_000 }, () => ({ at: centre, kind: 'atm' as const })),
    );
    const out = timed(() => exported(map, OPTIONS));
    expect(features(out, 'amenity')).toEqual([]);
    expect(out.leftOut.filter((entry) => entry.reason === IMDF_LEFT_OUT.noUnit)).toHaveLength(
      10_000,
    );
  });

  it('800 C-shaped areas of 99 positions around 1,000 places they do not hold', () => {
    const ring = cShape(100);
    const map = flatMap(
      Array.from({ length: 800 }, () => ({ ring })),
      Array.from({ length: 1_000 }, () => ({ at: centre, kind: 'atm' as const })),
    );
    const out = timed(() => exported(map, OPTIONS));
    expect(features(out, 'amenity')).toEqual([]);
    // Past the visits a point may take, the answer is not known: said so, never guessed.
    expect(
      out.leftOut.every(
        (entry) => entry.layer === 'paths' || entry.reason === IMDF_LEFT_OUT.budget,
      ),
    ).toBe(true);
  });

  it('a hostile archive of 9,000 units of no extent and 10,000 amenities imports and exports fast', () => {
    const files = imdfFilesFixture();
    files.opening = [];
    files.relationship = [];
    files.anchor = [];
    files.occupant = [];
    const point = imdfPoint([5, 5]);
    files.unit = Array.from({ length: 9_000 }, (_, k) =>
      imdfFeature(
        'unit',
        uuid(700_000 + k),
        { type: 'Polygon', coordinates: [[point, point, point, point]] },
        {
          category: 'walkway',
          name: null,
          level_id: IMDF_ID.ground,
        },
      ),
    );
    files.amenity = Array.from({ length: 10_000 }, (_, n) =>
      imdfFeature(
        'amenity',
        uuid(800_000 + n),
        { type: 'Point', coordinates: point },
        {
          category: 'atm',
          name: null,
          unit_ids: [uuid(700_000 + (n % 9_000))],
        },
      ),
    );
    const started = workedMs();
    const { draft } = imported(imdfArchive(files));
    const document = completeImdfImport(draft, [
      pathV2(IMDF_ID.ground, [
        [0, 0],
        [1, 1],
      ]),
    ]);
    if (!document.ok) throw new Error('not a document');
    exported(document.map, OPTIONS);
    expect(workedMs() - started).toBeLessThan(3_000);
  });
});

describe('review round 2: traversals, walkways, levels (N2, N3, N4, N6, N7)', () => {
  const traversal = (n: number, intermediary: unknown, destination: unknown) =>
    imdfFeature('relationship', uuid(n), null, {
      category: 'traversal',
      direction: 'undirected',
      origin: { id: IMDF_ID.walkway, feature_type: 'unit' },
      intermediary,
      destination,
      hours: null,
    });
  const outside = { id: IMDF_ID.venue, feature_type: 'level' };

  it('N2: a traversal with no opening is dropped', () => {
    const files = imdfFilesFixture();
    files.relationship = [traversal(720, null, outside)];
    const { draft, report } = imported(imdfArchive(files));
    expect(draft.connectors.features.some((c) => c.properties.ref === uuid(720))).toBe(false);
    expect(dropped(report, IMDF_DROPPED.traversalNoDoor)).toBe(1);
  });

  it('N6: a traversal through two openings is dropped, and R10 still joins the main door', () => {
    const files = imdfFilesFixture();
    files.relationship = [
      traversal(
        721,
        [
          { id: IMDF_ID.innerDoor, feature_type: 'opening' },
          { id: IMDF_ID.entrance, feature_type: 'opening' },
        ],
        outside,
      ),
    ];
    const { draft, report } = imported(imdfArchive(files));
    expect(draft.connectors.features.some((c) => c.properties.ref === uuid(721))).toBe(false);
    expect(dropped(report, IMDF_DROPPED.traversalDoors)).toBe(1);
    expect(find(draft.connectors.features, IMDF_ID.entrance).properties.kind).toBe('entrance');
  });

  it('N3: a traversal across ordinals is kept, and counted in the needs', () => {
    const files = imdfFilesFixture();
    // A door on level 1 that IMDF says leads to the ground outside (a bridge to a hill).
    files.opening?.push(
      imdfFeature(
        'opening',
        uuid(723),
        { type: 'LineString', coordinates: [imdfPoint([0, 4]), imdfPoint([0, 6])] },
        { category: 'pedestrian', access_control: null, level_id: IMDF_ID.first },
      ),
    );
    files.relationship = [
      imdfFeature('relationship', uuid(722), null, {
        category: 'traversal',
        direction: 'undirected',
        origin: { id: IMDF_ID.walkway1, feature_type: 'unit' },
        intermediary: [{ id: uuid(723), feature_type: 'opening' }],
        destination: outside,
        hours: null,
      }),
    ];
    const { draft, report } = imported(imdfArchive(files));
    expect(find(draft.connectors.features, uuid(722)).properties.levels).toEqual([
      IMDF_ID.venue,
      IMDF_ID.first,
    ]);
    expect(report.needs).toContain(imdfNeedsOrdinalCheck(1));
  });

  it('N7: thirty indoor levels and no outdoor one are refused for the level the import adds', () => {
    const files = imdfFilesFixture();
    const base = files.level?.[0];
    if (base === undefined) throw new Error('no level');
    files.level = Array.from({ length: 30 }, (_, k) => ({
      ...base,
      id: uuid(730 + k),
      properties: { ...(base.properties as object), ordinal: k },
    }));
    const result = refused(imdfArchive(files));
    expect(result.issues[0]?.path).toEqual(['level', 'features']);
    expect(result.issues[0]?.message).toContain('the import would add one for the venue');
  });

  // A traversal that is one-way or has hours says the door is not free to walk through both
  // ways at all times. When the import cannot keep it, R10 must not make the door a plain
  // two-way entrance: the door would come in with more freedom than the archive gives it (T29).
  const mainDoor = [{ id: IMDF_ID.entrance, feature_type: 'opening' }];
  const through = (n: number, properties: Record<string, unknown>) =>
    imdfFeature('relationship', uuid(n), null, {
      category: 'traversal',
      direction: 'directed',
      origin: { id: IMDF_ID.walkway, feature_type: 'unit' },
      intermediary: mainDoor,
      destination: outside,
      hours: null,
      ...properties,
    });
  const mainDoorOf = (relationships: Record<string, unknown>[]) => {
    const files = imdfFilesFixture();
    files.relationship = relationships;
    const { draft, report } = imported(imdfArchive(files));
    return {
      entrances: draft.connectors.features
        .filter((c) => c.properties.kind === 'entrance')
        .map((c) => `${c.properties.ref} ${c.properties.direction}`),
      place: draft.places.features.some((p) => p.properties.ref === IMDF_ID.entrance),
      report,
    };
  };

  it.each([
    ['a way out only, with no origin', { origin: null }, IMDF_DROPPED.directedNoEnds],
    [
      'a way in only, with no destination',
      { origin: outside, destination: null },
      IMDF_DROPPED.directedNoEnds,
    ],
    [
      'hours',
      { direction: 'undirected', hours: 'Mo-Fr 08:00-17:00' },
      IMDF_DROPPED.relationshipHours,
    ],
    [
      "one way, the end it names on the door's own level",
      { destination: null },
      IMDF_DROPPED.relationshipOneLevel,
    ],
    ['a one-way traversal.path', { category: 'traversal.path' }, IMDF_DROPPED.relationshipCategory],
    // The door wherever the traversal names it, and whatever type the reference gives it.
    [
      'one way, the door as its origin',
      { origin: mainDoor[0], intermediary: null },
      IMDF_DROPPED.traversalNoDoor,
    ],
    [
      'one way, the door as its destination',
      { intermediary: null, destination: mainDoor[0] },
      IMDF_DROPPED.traversalNoDoor,
    ],
    [
      'one way, the door named as a unit',
      { intermediary: [{ id: IMDF_ID.entrance, feature_type: 'unit' }] },
      IMDF_DROPPED.traversalNoDoor,
    ],
  ])('the door of a dropped traversal gets no entrance: %s', (_, properties, reason) => {
    const { entrances, place, report } = mainDoorOf([through(740, properties)]);
    expect(dropped(report, reason)).toBe(1);
    expect(entrances).toEqual([]);
    expect(dropped(report, IMDF_DROPPED.entranceOfDroppedTraversal)).toBe(1);
    // The door is still a place: a person joins it by hand, as the archive says.
    expect(place).toBe(true);
  });

  it('a door named by a dropped traversal and by a good one is joined as the good one says', () => {
    const { entrances, report } = mainDoorOf([
      through(741, { origin: null }),
      traversal(742, mainDoor, outside),
    ]);
    expect(dropped(report, IMDF_DROPPED.directedNoEnds)).toBe(1);
    expect(entrances).toEqual([`${uuid(742)} both`]);
    expect(dropped(report, IMDF_DROPPED.entranceOfDroppedTraversal)).toBe(0);
    // A one-way traversal the import can keep stands as it is, and R10 adds nothing. From the
    // walkway out: both levels have ordinal 0, the ground floor is named first, so "forward".
    const kept = mainDoorOf([through(743, {})]);
    expect(kept.entrances).toEqual([`${uuid(743)} forward`]);
    expect(dropped(kept.report, IMDF_DROPPED.entranceOfDroppedTraversal)).toBe(0);
  });

  const upstairs = { id: IMDF_ID.walkway1, feature_type: 'unit' };

  it.each(['ramp', 'stairs', 'escalator'])(
    'a one-way %s relationship keeps its direction and gives the door no two-way entrance',
    (category) => {
      const files = imdfFilesFixture();
      files.relationship = [through(744, { category, destination: upstairs })];
      const { draft, report } = imported(imdfArchive(files));
      expect(draft.connectors.features).toMatchObject([
        { properties: { ref: uuid(744), kind: category, direction: 'forward' } },
      ]);
      expect(find(draft.places.features, IMDF_ID.entrance).properties.kind).toBe('entrance');
      expect(dropped(report, IMDF_DROPPED.entranceOfDroppedTraversal)).toBe(1);
    },
  );

  it.each(['ramp', 'stairs', 'escalator'])(
    'a timed %s relationship guards the door even when dropped',
    (category) => {
      const { entrances, place, report } = mainDoorOf([
        through(745, {
          category,
          direction: 'undirected',
          origin: mainDoor[0],
          intermediary: null,
          destination: upstairs,
          hours: 'Mo-Fr 08:00-17:00',
        }),
      ]);
      expect(entrances).toEqual([]);
      expect(place).toBe(true);
      expect(dropped(report, IMDF_DROPPED.relationshipHours)).toBe(1);
      expect(dropped(report, IMDF_DROPPED.entranceOfDroppedTraversal)).toBe(1);
    },
  );

  it('keeps the automatic entrance for an untimed two-way ramp', () => {
    const { entrances, report } = mainDoorOf([
      through(746, { category: 'ramp', direction: 'undirected', destination: upstairs }),
    ]);
    expect(entrances).toEqual([`${IMDF_ID.entrance} both`]);
    expect(dropped(report, IMDF_DROPPED.entranceOfDroppedTraversal)).toBe(0);
  });

  it('counts a newly guarded entrance against the same format limits as before', () => {
    const files = imdfFilesFixture();
    const max = WAYFINDING_V2_LIMITS.maxConnectors;
    files.relationship = Array.from({ length: max }, (_, n) =>
      through(1000 + n, { category: 'ramp', destination: upstairs }),
    );
    expect(refused(imdfArchive(files)).issues).toEqual([
      { path: [], message: `a map has 0 to ${max} connectors, this one has ${max + 1}` },
    ]);
    // A dropped traversal already excluded this door from the count before the change.
    const alreadyGuarded = [through(747, { origin: null }), ...files.relationship];
    const kept = imported(imdfArchive({ ...files, relationship: alreadyGuarded }));
    expect(kept.draft.connectors.features).toHaveLength(max);
    files.relationship.pop();
    const { draft, report } = imported(imdfArchive(files));
    expect(draft.connectors.features).toHaveLength(max - 1);
    expect(dropped(report, IMDF_DROPPED.entranceOfDroppedTraversal)).toBe(1);
  });

  it('an escalator between openings stands at the openings, whatever is named first', () => {
    const files = imdfFilesFixture();
    const escalator = files.relationship?.[1];
    if (escalator === undefined) throw new Error('no escalator');
    escalator.geometry = null;
    (escalator.properties as Record<string, unknown>).intermediary = [
      { id: IMDF_ID.innerDoor, feature_type: 'opening' },
    ];
    const { draft } = imported(imdfArchive(files));
    const made = find(draft.connectors.features, IMDF_ID.escalator);
    // The walkway is named before the door on the ground floor; the door's point wins.
    expect(made.geometry.coordinates[0]).toEqual(imdfPoint([20, 13]));
  });
});

describe('review round 2: the public export depends on nothing hidden (N5), R11', () => {
  it('a public export equals the export of the map with its hidden features removed', () => {
    const { map, ref } = uuidFixture();
    // The L5 case too: a hidden place sharing a public named area's ref.
    find(map.places.features, ref('plant-room')).properties.ref = ref('lobby');
    find(map.areas.features, ref('lobby')).properties.name = 'Main Lobby';
    const open = { ...OPTIONS, includeHidden: false };
    expect(exportImdf(map, open)).toEqual(exportImdf(withoutHidden(map), open));
    expect(exportImdf(wayfindingV2Fixture(), open)).toEqual(
      exportImdf(withoutHidden(wayfindingV2Fixture()), open),
    );
  });

  it('R11: a relationship names the smallest public unit that holds the point', () => {
    const map = wayfindingV2Fixture();
    map.areas.features.push({
      type: 'Feature',
      geometry: imdfBox(38, -2, 42, 2),
      properties: { ref: 'lift-car', level: 'g', kind: 'lift', name: null, audience: 'public' },
    });
    const out = exported(map, OPTIONS);
    const car = features(out, 'unit').find((u) => u.properties.category === 'elevator');
    const [elevator] = features(out, 'relationship');
    expect(elevator?.properties.intermediary).toEqual([{ id: car?.id, feature_type: 'unit' }]);
  });
});

describe('the mapping table and its tests', () => {
  it('has a test for every row, and every test names a row', () => {
    const source = readFileSync(new URL('./wayfinding-imdf.ts', import.meta.url), 'utf8');
    const inTable = [...source.matchAll(/^\/\/ \| (R\d\d) \|/gm)].map((match) => match[1]);
    expect(inTable).toEqual([...IMDF_MAPPING_ROWS]);
    expect([...covered].sort()).toEqual([...IMDF_MAPPING_ROWS]);
  });

  it('every export of the fixture parses back as IMDF this import reads', () => {
    for (const includeHidden of [true, false]) {
      const out = exported(wayfindingV2Fixture(), { ...OPTIONS, includeHidden });
      expect(importImdf(asArchive(out)).ok).toBe(true);
      expect(parseWayfindingMapV2(wayfindingV2Fixture()).ok).toBe(true);
    }
  });
});
