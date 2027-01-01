import {
  isWayfindingAreaEdit,
  isWayfindingEmergencyKind,
  measureWayfindingV2,
  WAYFINDING_V2_LIMITS,
  WayfindingPlaceEditSchema,
  wayfindingRefKey,
  type WayfindingCoordinate,
  type WayfindingDrawingEdit,
  type WayfindingMapV2,
  type WayfindingPlaceAdd,
  type WayfindingPlaceEdit,
  type WayfindingPlaceEditKind,
  type WayfindingPlaceThing,
  type WayfindingPlaceV2,
} from '@tinnox/contracts';
import {
  checkWayfindingMapV2,
  WAYFINDING_V2_CHECKS,
  type WayfindingCheckV2Result,
} from './wayfinding-check-v2.ts';
import {
  assertCheckedWayfindingMap,
  wayfindingMapCentre,
  type CheckedWayfindingMap,
  type DeepReadonly,
} from './wayfinding-checked.ts';
import { withRoomEdits, type WayfindingRoomChange } from './wayfinding-drawing-edits.ts';
import {
  inPolygon,
  item,
  localFrame,
  nearestOnSegment,
  roundCoordinate,
  toMetres,
  type LocalFrame,
} from './wayfinding-metres.ts';
import { wayfindingRoomsFollowing, type WayfindingRoomFollows } from './wayfinding-rooms.ts';

// Edits to a map's places (docs/wayfinding-plan.md section 9, step 5.1). A checked map and a
// list of edits go in; out comes the checker's answer about the edited map, which is a checked
// map with its warnings and its reachability, or a refusal for each edit that cannot be done.
//
// Pure, and all or nothing: a list with one refusal makes no map. The checker decides what a map
// may be, here as at an import; this module adds only what it needs to say WHICH edit is at fault
// in words for the member, and the editor's own rules: a moved or added place stays inside the
// outline of its level, and an emergency place cannot be removed.
//
// A room follows its place (`wayfindingRoomsFollowing`): the area that stands for a place the
// edits hide, remove, show again or rename is hidden, shown or renamed with it, and the
// answer says which rooms and why not the others. No other area changes: a place that is added
// changes none.
//
// The list may also add a room or say something of one (wayfinding-drawing-edits.ts). That comes after
// the rooms have followed, which happens once, on the areas of the map as it was.

export const WAYFINDING_PLACE_EDIT_REFUSALS = [
  'value_refused',
  'place_unknown',
  'place_exists',
  'emergency_place',
  'level_unknown',
  'edited_twice',
  'level_hidden',
  'outside_level',
  'far_from_path',
  'door_hidden',
  'nothing_public',
  'map_refused',
  'area_unknown',
  'area_fixed',
  'area_changed',
  'area_disagrees',
  'area_exists',
  'outline_refused',
  'areas_cross',
  'map_full',
] as const;
export type WayfindingPlaceEditRefusalCode = (typeof WAYFINDING_PLACE_EDIT_REFUSALS)[number];

export const WAYFINDING_EMERGENCY_REMOVE_REFUSAL =
  'A defibrillator, a first aid room or an assembly point cannot be removed here. Hide it instead.';

export const WAYFINDING_EMERGENCY_ADD_REFUSAL =
  'A defibrillator, a first aid room or an assembly point cannot be added here: in the wrong spot, one could cost a life. They come with the map file.';

export interface WayfindingPlaceEditRefusal {
  /** The edit at fault, by its position in the list given; null when no one edit is. */
  readonly index: number | null;
  /** Which thing of a place that is added is at fault. An edit of another kind names it itself. */
  readonly thing?: WayfindingPlaceThing;
  /**
   * The place, by its reference as the map writes it; as the edit wrote it when unknown. Null for
   * an edit of a room: a place may have the same reference.
   */
  readonly ref: string | null;
  /** The two rooms that cut across each other, by their references. */
  readonly rooms?: readonly [string, string];
  /** Stable: tests and pages key on it. The message may be reworded. */
  readonly code: WayfindingPlaceEditRefusalCode;
  /** Plain English. It may name places of the map, hidden ones too: never logged. */
  readonly message: string;
}

export type WayfindingPlaceEditsResult = {
  /**
   * What the edits do to the rooms of the places they hide, remove, show again or rename. A
   * refused result has them too: without the edits whose value was refused, but with those that
   * the checker refuses on the map they make. A room that an edit of its own made otherwise is
   * not among them.
   */
  readonly rooms: readonly WayfindingRoomFollows[];
  /** What the edits of the rooms themselves made of each, after it followed its place. */
  readonly changes: readonly WayfindingRoomChange[];
} & (
  | Extract<WayfindingCheckV2Result, { ok: true }>
  | {
      readonly ok: false;
      /** At least one, in the order of the edits; those of no one edit come last. */
      readonly refusals: readonly WayfindingPlaceEditRefusal[];
    }
);

type Place = DeepReadonly<WayfindingPlaceV2>;

const VALUE_NAMES: Record<WayfindingPlaceThing, string> = {
  name: 'The name',
  kind: 'The kind',
  code: 'The code',
  hours: 'The opening hours',
  audience: 'The audience',
  position: 'The position',
  level: 'The level',
  category: 'The category',
};

type Level = CheckedWayfindingMap['map']['levels']['features'][number];

/**
 * Whether a place stands inside the level's outline, or on it: a door stands in the wall. The
 * outline is measured once, because a list asks for thousands of places at each key.
 */
function insideLevel(
  frame: LocalFrame,
  { geometry, properties }: Level,
): (to: DeepReadonly<WayfindingCoordinate>) => boolean {
  const { snapM } = WAYFINDING_V2_CHECKS[properties.outdoor ? 'outdoor' : 'indoor'];
  const rings = geometry.coordinates.map((ring) =>
    ring.map(([lon, lat]) => toMetres(frame, lon, lat)),
  );
  let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { x, y } of rings.flat()) {
    west = Math.min(west, x);
    south = Math.min(south, y);
    east = Math.max(east, x);
    north = Math.max(north, y);
  }
  return (to) => {
    const p = toMetres(frame, to[0], to[1]);
    if (p.x < west - snapM || p.x > east + snapM || p.y < south - snapM || p.y > north + snapM) {
      return false;
    }
    if (inPolygon(to, geometry.coordinates)) return true;
    return rings.some((ring) =>
      ring.some((corner, n) => {
        const before = item(ring, n === 0 ? ring.length - 1 : n - 1);
        return nearestOnSegment(p, corner, before).distance <= snapM;
      }),
    );
  };
}

/** What a place with no name yet is called in a refusal. */
const NEW_PLACE = 'New place';

const named = (place: Place) => `“${place.properties.name}”`;

type EditIssue = NonNullable<
  ReturnType<typeof WayfindingPlaceEditSchema.safeParse>['error']
>['issues'][number];

/** The members of what was given as an edit, which may be no edit at all. */
const membersOf = (given: unknown): Readonly<Partial<Record<string, unknown>>> =>
  typeof given === 'object' && given !== null ? { ...given } : {};

/** Which thing of a place the schema refused, when it was one. */
function thingOf(given: unknown, issue: EditIssue | undefined): WayfindingPlaceThing | undefined {
  if (issue?.path[0] !== 'to') return undefined;
  const { edit } = membersOf(given);
  const thing = edit === 'add' ? issue.path[1] : edit;
  return (Object.keys(VALUE_NAMES) as WayfindingPlaceThing[]).find((one) => one === thing);
}

/** What is wrong with an edit the schema refused, from the format's own rule for its value. */
function valueMessage(given: unknown, issue: EditIssue | undefined): string {
  const kind = thingOf(given, issue);
  if (kind === undefined || issue === undefined) return 'This is not a change a place can have.';
  const { edit, to: whole } = membersOf(given);
  const to = edit === 'add' ? membersOf(whole)[kind] : whole;
  const what = VALUE_NAMES[kind];
  if (issue.code === 'too_big' && issue.origin === 'string') {
    return `${what} can be at most ${String(issue.maximum)} characters.`;
  }
  // The label rules write their own sentences; the rest (a kind that is not in the list, a
  // coordinate that is no number) come from no form.
  const own = typeof to === 'string' && ['name', 'code', 'hours'].includes(kind);
  if (!own) return `${what} is not one a map can have.`;
  return `${issue.message.charAt(0).toUpperCase()}${issue.message.slice(1)}.`;
}

/** The feature used both for a list's room preview and when saving the add. */
export function newWayfindingPlace({ ref, to }: WayfindingPlaceAdd): Place {
  const { position, hours, category, ...properties } = to;
  const [lon, lat] = position;
  return {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [roundCoordinate(lon), roundCoordinate(lat)] },
    properties: {
      ref,
      ...properties,
      ...(category === null ? {} : { category }),
      ...(hours === null ? {} : { hours }),
    },
  };
}

function withValue(place: Place, edit: Exclude<WayfindingPlaceEdit, WayfindingPlaceAdd>): Place {
  const { geometry, properties } = place;
  switch (edit.edit) {
    case 'remove':
      // Keep it here until its room has followed, exactly as for a hide.
      return { ...place, properties: { ...properties, audience: 'hidden' } };
    case 'position': {
      const [lon, lat] = edit.to;
      return {
        ...place,
        geometry: { ...geometry, coordinates: [roundCoordinate(lon), roundCoordinate(lat)] },
      };
    }
    case 'hours': {
      const { hours: _hours, ...rest } = properties;
      return {
        ...place,
        properties: edit.to === null ? rest : { ...rest, hours: edit.to },
      };
    }
    case 'name':
    case 'kind':
    case 'code':
    case 'audience':
      return { ...place, properties: { ...properties, [edit.edit]: edit.to } };
  }
}

/** The map as `edits` leave it, not checked, with the places they remove still in it, hidden. */
function replay(base: CheckedWayfindingMap, edits: readonly WayfindingDrawingEdit[]) {
  assertCheckedWayfindingMap(base);
  const { map } = base;
  const frame = localFrame(wayfindingMapCentre(map));
  const places = [...map.places.features];
  const indexOf = new Map(places.map((place, n) => [wayfindingRefKey(place.properties.ref), n]));
  const levels = new Map(map.levels.features.map((level) => [level.properties.ref, level]));
  const levelOf = (place: Place) => {
    const level = levels.get(place.properties.level);
    if (level === undefined) throw new Error('unreachable: a checked place is on a level');
    return level;
  };
  const refusals: WayfindingPlaceEditRefusal[] = [];
  /** For each place, the edit that set each thing of it. */
  const setBy = new Map<number, Map<WayfindingPlaceEditKind, number>>();
  const removed = new Set<string>();

  const outlines = new Map<string, ReturnType<typeof insideLevel>>();
  const onLevel = (place: Place, to: WayfindingCoordinate): boolean => {
    const { level } = place.properties;
    const inside = outlines.get(level) ?? insideLevel(frame, levelOf(place));
    outlines.set(level, inside);
    return inside(to);
  };

  /** What is wrong with a value of a place that is added: a blank name, by where the place is. */
  const addMessage = (given: unknown, issue: EditIssue | undefined): string => {
    const { name, level } = membersOf(membersOf(given)['to']);
    if (thingOf(given, issue) !== 'name' || typeof name !== 'string' || name.trim() !== '') {
      return valueMessage(given, issue);
    }
    const on = typeof level === 'string' ? levels.get(level)?.properties.name : undefined;
    return `A new place${on === undefined ? '' : ` on ${on}`} has no name.`;
  };

  const addPlace = (edit: WayfindingPlaceAdd, index: number) => {
    const { ref, to } = edit;
    const refuse = (
      code: WayfindingPlaceEditRefusalCode,
      message: string,
      thing?: WayfindingPlaceThing,
    ) => {
      refusals.push({ index, ref, code, message, ...(thing === undefined ? {} : { thing }) });
    };
    const place = newWayfindingPlace(edit);
    const level = levels.get(to.level)?.properties;
    if (indexOf.has(wayfindingRefKey(ref))) {
      const message = `${named(place)} is in this version already. Undo adding it, then change the place itself.`;
      refuse('place_exists', message);
    } else if (level === undefined) {
      const message = `This version has no level for ${named(place)}. Undo adding it, then add it to another level.`;
      refuse('level_unknown', message, 'level');
    } else if (to.audience === 'public' && level.audience === 'hidden') {
      const message = `${named(place)} is on ${level.name}, which is hidden, so visitors cannot see it.`;
      refuse('level_hidden', message, 'audience');
    } else if (!onLevel(place, to.position)) {
      const message = `${named(place)} would be outside ${level.name}. A place stays on its level: put it inside the level’s outline.`;
      refuse('outside_level', message, 'position');
    } else {
      indexOf.set(wayfindingRefKey(ref), places.length);
      setBy.set(places.length, new Map([['add', index]]));
      places.push(place);
    }
  };

  const ofRooms: { index: number; given: unknown }[] = [];
  edits.forEach((given, index) => {
    if (isWayfindingAreaEdit(membersOf(given) as WayfindingDrawingEdit)) {
      ofRooms.push({ index, given });
      return;
    }
    // Parsed before anything of it is used: a list may come from a file or another program.
    let read = WayfindingPlaceEditSchema.safeParse(given);
    const issue = read.error?.issues[0];
    const thing = thingOf(given, issue);
    if (!read.success && membersOf(given)['edit'] === 'add') {
      const { ref } = membersOf(given);
      refusals.push({
        index,
        ref: typeof ref === 'string' ? ref : null,
        code: 'value_refused',
        message: addMessage(given, issue),
        ...(thing === undefined ? {} : { thing }),
      });
      if (thing !== 'name') return;
      // A new place has no name at first: where it stands is judged all the same.
      const to = { ...membersOf(membersOf(given)['to']), name: NEW_PLACE };
      read = WayfindingPlaceEditSchema.safeParse({ ...membersOf(given), to });
      if (!read.success) return;
    }
    if (!read.success) {
      const { ref } = membersOf(given);
      const n = typeof ref === 'string' ? indexOf.get(wayfindingRefKey(ref)) : undefined;
      refusals.push({
        index,
        ref: n === undefined ? null : (places[n]?.properties.ref ?? null),
        code: 'value_refused',
        message: valueMessage(given, issue),
      });
      return;
    }
    const edit = read.data;
    if (edit.edit === 'add') {
      addPlace(edit, index);
      return;
    }
    const n = indexOf.get(wayfindingRefKey(edit.ref));
    const place = n === undefined ? undefined : (map.places.features[n] ?? places[n]);
    const refuse = (code: WayfindingPlaceEditRefusalCode, message: string) => {
      refusals.push({ index, ref: place?.properties.ref ?? edit.ref, code, message });
    };
    if (n === undefined || place === undefined) {
      refuse('place_unknown', 'This map has no place with this reference.');
      return;
    }
    const set = setBy.get(n) ?? new Map<WayfindingPlaceEditKind, number>();
    setBy.set(n, set);
    if (set.has('remove') || (edit.edit === 'remove' && set.size > 0)) {
      refuse('edited_twice', `Remove ${named(place)} just once, with no other change to it.`);
      return;
    }
    if (edit.edit === 'remove') {
      if (isWayfindingEmergencyKind(place.properties.kind)) {
        refuse('emergency_place', WAYFINDING_EMERGENCY_REMOVE_REFUSAL);
        return;
      }
      removed.add(wayfindingRefKey(edit.ref));
    } else if (set.has(edit.edit) || set.has('add')) {
      refuse(
        'edited_twice',
        `${VALUE_NAMES[edit.edit]} of ${named(place)} is set twice. Keep one of the two.`,
      );
      return;
    }
    const level = levelOf(place).properties;
    if (edit.edit === 'audience' && edit.to === 'public' && level.audience === 'hidden') {
      refuse(
        'level_hidden',
        `${named(place)} is on ${level.name}, which is hidden, so visitors cannot see it.`,
      );
      return;
    }
    if (edit.edit === 'position' && !onLevel(place, edit.to)) {
      refuse(
        'outside_level',
        `${named(place)} would be outside ${level.name}. A place stays on its level: put it inside the level’s outline.`,
      );
      return;
    }
    set.set(edit.edit, index);
    places[n] = withValue(item(places, n), edit);
  });

  const followed = wayfindingRoomsFollowing(
    map,
    { ...map, places: { ...map.places, features: places } },
    removed,
  );
  const { map: after, changes, refusals: ofThose } = withRoomEdits(map, followed.map, ofRooms);
  refusals.push(...ofThose);
  // What a room did with its place is not said where an edit of its own then made it otherwise.
  const own = new Map(
    changes.flatMap(({ room, now, outlineOnly }) =>
      outlineOnly ? [] : [[room.properties.ref, now.properties] as const],
    ),
  );
  const rooms = followed.rooms.filter(({ does, place, room: { properties } }) => {
    const now = own.get(properties.ref);
    if (now === undefined) return true;
    return does === 'hidden'
      ? now.audience === 'hidden'
      : does === 'left' &&
          place.properties.audience === 'hidden' &&
          properties.audience === 'public' &&
          now.audience === 'public';
  });
  return { map: after, places, removed, refusals, rooms, changes, setBy, indexOf, levelOf };
}

type Replayed = ReturnType<typeof replay>;

/**
 * The areas as `edits` leave them, and what they do to each: as `applyWayfindingPlaceEdits` says it,
 * without the checker's run.
 */
export function wayfindingRoomsAfter(
  base: CheckedWayfindingMap,
  edits: readonly WayfindingDrawingEdit[],
): Pick<Replayed, 'rooms' | 'changes' | 'refusals' | 'map'> & Pick<Replayed['map'], 'areas'> {
  const { rooms, changes, refusals, map, removed } = replay(base, edits);
  const features = map.places.features.filter(
    ({ properties }) => !removed.has(wayfindingRefKey(properties.ref)),
  );
  return {
    rooms,
    changes,
    refusals,
    areas: map.areas,
    map: removed.size === 0 ? map : { ...map, places: { ...map.places, features } },
  };
}

/**
 * Applies `edits` to `base` and checks the result. Two edits may name one place when they set
 * different things of it; a place added or removed has its own edit alone. `base` is not
 * changed.
 *
 * It costs one run of the checker (some milliseconds for a shopping centre, 0.3 s at the format's
 * limits), so a drag calls it when the place is let go, not at every movement.
 */
export function applyWayfindingPlaceEdits(
  base: CheckedWayfindingMap,
  edits: readonly WayfindingDrawingEdit[],
): WayfindingPlaceEditsResult {
  const { map, places, removed, refusals, rooms, changes, setBy, indexOf, levelOf } = replay(
    base,
    edits,
  );
  const kept =
    removed.size === 0
      ? places
      : places.filter(({ properties }) => !removed.has(wayfindingRefKey(properties.ref)));
  const edited = { ...map, places: { ...map.places, features: kept } };
  // A new room, or an outline that gained corners.
  const full = map.areas === base.map.areas ? null : wayfindingFullMap(edited);
  if (full !== null) {
    // The checker would say the same of the whole document, in the words of the format.
    refusals.push({ index: null, ref: null, code: 'map_full', message: full });
    return { ok: false, refusals: inOrder(refusals, edits.length), rooms, changes };
  }
  const result = checkWayfindingMapV2(edited);
  if (result.ok) {
    if (refusals.length === 0) return { ...result, rooms, changes };
  } else {
    let unlisted = false;
    for (const fault of result.faults) {
      // The checker's positions are in the shorter list. The edit indices still use the original.
      const place =
        fault.layer === 'places' && fault.featureIndex !== null
          ? kept[fault.featureIndex]
          : undefined;
      const n =
        place === undefined ? undefined : indexOf.get(wayfindingRefKey(place.properties.ref));
      const set = n === undefined ? undefined : setBy.get(n);
      const moved = set?.get('position');
      const added = set?.get('add');
      const index = moved ?? set?.get('audience') ?? added;
      const thing = added === undefined ? {} : { thing: 'position' as const };
      // An empty places layer fails the format check before the public part is checked.
      if (fault.code === 'nothing_public' || kept.length === 0) {
        const message = 'At least one place has to stay public.';
        refusals.push({ index: null, ref: null, code: 'nothing_public', message });
      } else if (fault.code === 'more_faults_not_listed') {
        unlisted = true;
      } else if (
        place !== undefined &&
        index !== undefined &&
        (fault.code === 'place_far_from_path' || fault.code === 'place_door_hidden')
      ) {
        const { ref } = place.properties;
        const { name, outdoor } = levelOf(place).properties;
        const { placeFaultM } = WAYFINDING_V2_CHECKS[outdoor ? 'outdoor' : 'indoor'];
        refusals.push(
          fault.code === 'place_far_from_path'
            ? {
                index,
                ref,
                code: 'far_from_path',
                ...thing,
                message: `${named(place)} would be more than ${String(placeFaultM)} m from every path of ${name}, so no route could reach it. Move it nearer to a path.`,
              }
            : {
                index,
                ref,
                code: 'door_hidden',
                ...thing,
                message:
                  moved === undefined
                    ? `${named(place)} stands nearest to a hidden path, so visitors would get no route to it. Move it beside a path visitors may use, or leave it hidden.`
                    : `${named(place)} would stand nearest to a hidden path, so visitors would get no route to it. Move it beside a path visitors may use.`,
              },
        );
      } else {
        refusals.push({ index: null, ref: null, code: 'map_refused', message: fault.message });
      }
    }
    if (unlisted) {
      refusals.push({
        index: null,
        ref: null,
        code: 'map_refused',
        message: 'More places were refused for the same reasons than are listed here.',
      });
    }
  }
  return { ok: false, refusals: inOrder(refusals, edits.length), rooms, changes };
}

const inOrder = (refusals: readonly WayfindingPlaceEditRefusal[], last: number) =>
  refusals.toSorted((a, b) => (a.index ?? last) - (b.index ?? last));

/** How many more features and coordinates a map can hold: under 0 when it has too many. */
export function wayfindingRoomLeft(map: DeepReadonly<WayfindingMapV2>) {
  const { features, coordinates } = measureWayfindingV2(map as WayfindingMapV2);
  const { maxFeatures, maxCoordinates } = WAYFINDING_V2_LIMITS;
  return { features: maxFeatures - features, coordinates: maxCoordinates - coordinates };
}

/** Why a map can hold no more, or null while it can. */
export function wayfindingFullMap(map: DeepReadonly<WayfindingMapV2>): string | null {
  const { features, coordinates } = wayfindingRoomLeft(map);
  const { maxFeatures, maxCoordinates } = WAYFINDING_V2_LIMITS;
  const [has, most, what] =
    features < 0
      ? [maxFeatures - features, maxFeatures, 'places, rooms, walks and the like']
      : [maxCoordinates - coordinates, maxCoordinates, 'corners and points'];
  const said = (count: number) => count.toLocaleString('en-AU');
  return has > most
    ? `With these changes the map would hold ${said(has)} ${what}. It can hold ${said(most)}. Undo adding some of them.`
    : null;
}

/** Whether a place may stand at a coordinate of this level, by its outline, as the edits judge it. */
export function wayfindingOnLevel(
  map: CheckedWayfindingMap['map'],
  levelRef: string,
): (to: DeepReadonly<WayfindingCoordinate>) => boolean {
  const frame = localFrame(wayfindingMapCentre(map));
  const level = map.levels.features.find(({ properties }) => properties.ref === levelRef);
  return level === undefined ? () => false : insideLevel(frame, level);
}

/** Metres east and north of a map's centre: what a picture of the map draws in. */
export interface WayfindingMapPoint {
  readonly eastM: number;
  readonly northM: number;
}

/**
 * The metres the checker measures `map` in, both ways, so a picture and a place moved on it agree
 * with the refusals above. A coordinate comes back rounded as the map stores it.
 */
export function wayfindingMapMetres(map: CheckedWayfindingMap['map']): {
  readonly pointOf: (coordinate: DeepReadonly<WayfindingCoordinate>) => WayfindingMapPoint;
  readonly coordinateOf: (point: WayfindingMapPoint) => WayfindingCoordinate;
} {
  const frame = localFrame(wayfindingMapCentre(map));
  return {
    pointOf: ([lon, lat]) => {
      const { x, y } = toMetres(frame, lon, lat);
      return { eastM: x, northM: y };
    },
    coordinateOf: ({ eastM, northM }) => [
      roundCoordinate(frame.origin.lon + eastM / frame.metresPerLon),
      roundCoordinate(frame.origin.lat + northM / frame.metresPerLat),
    ],
  };
}
