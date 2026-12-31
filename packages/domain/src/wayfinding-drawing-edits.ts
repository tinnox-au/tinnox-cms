import {
  WayfindingAreaEditSchema,
  wayfindingPlaceNameKey,
  wayfindingRefKey,
  type WayfindingAreaEdit,
  type WayfindingAreaKindV2,
  type WayfindingAreaV2,
  type WayfindingCoordinate,
  type WayfindingMapV2,
} from '@tinnox/contracts';
import type { DeepReadonly } from './wayfinding-checked.ts';
import { item } from './wayfinding-metres.ts';
import type { WayfindingPlaceEditRefusal } from './wayfinding-place-edits.ts';
import { wayfindingRoomsLeftPublic, type WayfindingRoomFollows } from './wayfinding-rooms.ts';

// Edits to a map's rooms (docs/wayfinding-map-drawing-design.md, step 5): the second half of
// `applyWayfindingPlaceEdits`, which is the one way in. The rooms have followed their places by
// then; what the member said of a room itself comes after that, and never undoes a hide unasked.

type WayfindingMap = DeepReadonly<WayfindingMapV2>;
type Area = DeepReadonly<WayfindingAreaV2>;

/** The areas the map editor may change. Any other is changed in the map file. */
export const WAYFINDING_ROOM_KINDS: readonly WayfindingAreaKindV2[] = [
  'room',
  'shop',
  'corridor',
  'lobby',
  'toilet',
];

/**
 * Whether a closed ring is one plain outline: at least three corners, none of them twice, and no
 * wall that crosses, touches or doubles back on another. Exact, in the map's own decimals.
 */
export function isPlainRing(ring: DeepReadonly<WayfindingCoordinate[]>): boolean {
  const points = ring.slice(0, -1).map(([lon, lat]) => ({
    x: Math.round(lon * 1e7),
    y: Math.round(lat * 1e7),
  }));
  type Point = (typeof points)[number];
  if (points.length < 3) return false;
  /** On which side of the line from `a` to `b` the point `c` is; 0 on it. */
  const side = (a: Point, b: Point, c: Point) =>
    Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  const within = (a: Point, b: Point, c: Point) =>
    Math.min(a.x, b.x) <= c.x &&
    c.x <= Math.max(a.x, b.x) &&
    Math.min(a.y, b.y) <= c.y &&
    c.y <= Math.max(a.y, b.y);
  const meet = (a: Point, b: Point, c: Point, d: Point) => {
    const [abc, abd, cda, cdb] = [side(a, b, c), side(a, b, d), side(c, d, a), side(c, d, b)];
    return (
      (abc !== abd && cda !== cdb) ||
      (abc === 0 && within(a, b, c)) ||
      (abd === 0 && within(a, b, d)) ||
      (cda === 0 && within(c, d, a)) ||
      (cdb === 0 && within(c, d, b))
    );
  };
  const walls = points.map((from, n) => {
    const to = item(points, (n + 1) % points.length);
    return { n, from, to, west: Math.min(from.x, to.x), east: Math.max(from.x, to.x) };
  });
  // From west to east: a wall is measured only against those that start before it ends.
  walls.sort((a, b) => a.west - b.west);
  return walls.every((one, at) => {
    if (one.from.x === one.to.x && one.from.y === one.to.y) return false;
    for (let next = at + 1; next < walls.length; next += 1) {
      const other = item(walls, next);
      if (other.west > one.east) return true;
      const [first, second] =
        (one.n + 1) % walls.length === other.n
          ? [one, other]
          : (other.n + 1) % walls.length === one.n
            ? [other, one]
            : [null, null];
      // Two walls that share a corner may only fold back on one another.
      const bad =
        first === null || second === null
          ? meet(one.from, one.to, other.from, other.to)
          : side(first.from, first.to, second.to) === 0 &&
            (within(first.from, first.to, second.to) || within(second.from, second.to, first.from));
      if (bad) return false;
    }
    return true;
  });
}

/** Why the editor may not change an area, in a sentence, or null when it may. */
export function wayfindingRoomFixed({ properties, geometry }: Area): string | null {
  if (!WAYFINDING_ROOM_KINDS.includes(properties.kind)) {
    return 'Only rooms, shops, corridors, lobbies and toilets can be changed here.';
  }
  if (geometry.coordinates.length > 1) {
    return 'It has a hole in it, so it cannot be changed here.';
  }
  return isPlainRing(item(geometry.coordinates, 0))
    ? null
    : 'Its outline crosses or touches itself, so it cannot be changed here.';
}

/** All of an area, to tell whether it is still the one an edit was made on. */
export const wayfindingAreaKey = ({
  properties: { ref, level, kind, name, audience, category },
  geometry,
}: Area): string =>
  JSON.stringify([ref, level, kind, name, audience, category ?? null, geometry.coordinates]);

/** What the edits of a draft made of a room. */
export interface WayfindingRoomChange {
  /** The room as it was before the draft, and as it is after all of it. */
  readonly room: Area;
  readonly now: Area;
  /** A place that the draft takes off the visitors' map, while the member chose to leave this room. */
  readonly despite: WayfindingRoomFollows['place'] | null;
}

/**
 * Sets what `edits` say of the rooms of `followed`: the map `base` with the draft's places, in
 * which the rooms have followed theirs. Each edit comes with its position in the draft.
 *
 * A room that the member showed, while the draft takes its place off the visitors' map and the room
 * with it, stays HIDDEN and its edit is refused, until the edit names that place in `despite`.
 */
export function withRoomEdits(
  base: WayfindingMap,
  followed: WayfindingMap,
  edits: readonly { readonly index: number; readonly given: unknown }[],
): {
  readonly map: WayfindingMap;
  readonly changes: readonly WayfindingRoomChange[];
  readonly refusals: readonly WayfindingPlaceEditRefusal[];
} {
  if (edits.length === 0) return { map: followed, changes: [], refusals: [] };
  const refusals: WayfindingPlaceEditRefusal[] = [];
  const at = new Map(
    base.areas.features.map(({ properties }, n) => [wayfindingRefKey(properties.ref), n]),
  );
  const levels = new Map(
    base.levels.features.map(({ properties }) => [properties.ref, properties]),
  );
  const areas = [...followed.areas.features];
  const taken = new Map<number, { index: number; edit: WayfindingAreaEdit }[]>();
  const called = ({ properties: { name, level } }: Area) =>
    `${name === null ? 'the room with no name' : `the room “${name}”`} (${levels.get(level)?.name ?? level})`;

  for (const { index, given } of edits) {
    const refuse = (code: WayfindingPlaceEditRefusal['code'], message: string) => {
      refusals.push({ index, ref: null, code, message });
    };
    const read = WayfindingAreaEditSchema.safeParse(given);
    if (!read.success) {
      const [issue] = read.error.issues;
      refuse(
        'value_refused',
        issue?.path[0] !== 'to'
          ? 'This is not a change a room can have.'
          : issue.code === 'too_big'
            ? `The room name can be at most ${String(issue.maximum)} characters.`
            : `${issue.message.charAt(0).toUpperCase()}${issue.message.slice(1)}.`,
      );
      continue;
    }
    const edit = read.data;
    const n = at.get(wayfindingRefKey(edit.ref));
    const room = n === undefined ? undefined : base.areas.features[n];
    if (n === undefined || room === undefined) {
      refuse('area_unknown', 'A room you changed is not in this version. Undo that change.');
      continue;
    }
    const fixed = wayfindingRoomFixed(room);
    const before = taken.get(n) ?? [];
    if (fixed !== null) {
      refuse('area_fixed', `Undo your change of ${called(room)}. ${fixed}`);
    } else if (edit.was !== wayfindingAreaKey(room)) {
      refuse(
        'area_changed',
        `In this version ${called(room)} is not as it was when you changed it. Undo your change to leave it so, or choose “Keep my change”.`,
      );
    } else if (before.some((other) => other.edit.edit === edit.edit)) {
      refuse('edited_twice', `One thing of ${called(room)} is set twice. Keep one of the two.`);
    } else if (
      edit.edit === 'area_audience' &&
      edit.to === 'public' &&
      levels.get(room.properties.level)?.audience === 'hidden'
    ) {
      refuse('level_hidden', `Visitors cannot see ${called(room)}: its level is hidden.`);
    } else {
      taken.set(n, [...before, { index, edit }]);
      const area = item(areas, n);
      areas[n] = {
        ...area,
        properties: {
          ...area.properties,
          ...(edit.edit === 'area_name' ? { name: edit.to } : { audience: edit.to }),
        },
      };
    }
  }

  const was = new Map(
    base.places.features.map((place) => [wayfindingRefKey(place.properties.ref), place.properties]),
  );
  const oldNames = new Map([...was].map(([key, { name }]) => [key, name]));
  /** The places the draft hides or removes: one it removes is still in `followed`, hidden. */
  const [gone, goneNames] = [new Set<string>(), new Set<string>()];
  for (const { properties } of followed.places.features) {
    const key = wayfindingRefKey(properties.ref);
    const old = was.get(key);
    if (properties.audience !== 'hidden' || old?.audience !== 'public') continue;
    gone.add(key);
    for (const { name } of [properties, old]) goneNames.add(wayfindingPlaceNameKey(name));
  }
  const changes = [...taken].map(([n, its]): WayfindingRoomChange => {
    const [room, now] = [item(base.areas.features, n), item(areas, n)];
    // A room that following its places left public anyway, as for another place in it, undoes no
    // hide: unless it now has the name of a place that goes.
    const [{ audience, name }, is] = [item(followed.areas.features, n).properties, now.properties];
    const names = is.name !== null && is.name !== name;
    if (
      gone.size === 0 ||
      is.audience === 'hidden' ||
      (audience === 'public' && !(names && goneNames.has(wayfindingPlaceNameKey(is.name))))
    ) {
      return { room, now, despite: null };
    }
    /** The place among these that leaves the room public. */
    const leaves = (places: readonly string[]) =>
      wayfindingRoomsLeftPublic(
        { ...followed, areas: { ...followed.areas, features: [now] } },
        oldNames,
        new Set(places),
      ).find(({ why }) => why === 'hidden')?.place ?? null;
    const chosen = new Set(its.flatMap(({ edit }) => edit.despite.map(wayfindingRefKey)));
    const place = leaves([...gone].filter((key) => !chosen.has(key)));
    if (place === null) return { room, now, despite: leaves([...gone]) };
    const hidden: Area = { ...now, properties: { ...now.properties, audience: 'hidden' } };
    areas[n] = hidden;
    refusals.push({
      index: item(its, its.length - 1).index,
      ref: null,
      code: 'area_disagrees',
      message: `Your changes take “${place.properties.name}” off the visitors’ map, but leave ${called(now)} on it. The room stays hidden until you choose: undo one of the two changes, or choose “Keep my change” to show the room without the place.`,
    });
    return { room, now: hidden, despite: null };
  });
  return {
    map: { ...followed, areas: { ...followed.areas, features: areas } },
    changes,
    refusals,
  };
}
