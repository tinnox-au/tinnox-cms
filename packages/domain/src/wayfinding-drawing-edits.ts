import {
  WayfindingAreaEditSchema,
  wayfindingPlaceNameKey,
  wayfindingRefKey,
  WayfindingRoomKindSchema,
  type WayfindingAreaAdd,
  type WayfindingAreaChange,
  type WayfindingAreaKindV2,
  type WayfindingAreaV2,
  type WayfindingCoordinate,
  type WayfindingMapV2,
} from '@tinnox/contracts';
import { wayfindingMapCentre, type DeepReadonly } from './wayfinding-checked.ts';
import {
  drawnShape,
  partsOf,
  rectangleOf,
  wallsLeaving,
  type DrawnShape,
} from './wayfinding-drawing-geometry.ts';
import {
  coordinateKey,
  distanceBetweenM,
  item,
  localFrame,
  nearestOnSegment,
  roundCoordinate,
  WAYFINDING_SAME_M,
} from './wayfinding-metres.ts';
import type { WayfindingPlaceEditRefusal } from './wayfinding-place-edits.ts';
import {
  wayfindingRoomsFollowing,
  wayfindingRoomsLeftPublic,
  type WayfindingRoomFollows,
} from './wayfinding-rooms.ts';

// Edits to a map's rooms (docs/wayfinding-map-drawing-design.md, step 5): the second half of
// `applyWayfindingPlaceEdits`, which is the one way in. The rooms have followed their places by
// then; what the member said of a room itself comes after that, and never undoes a hide unasked.
//
// New rooms and new outlines (step 6) are judged at the end, as the whole draft leaves them, so
// that the order of the edits makes no difference. What the draft does not draw is not judged: the
// checker has no rule on how outlines lie, and a map file may hold any.

type WayfindingMap = DeepReadonly<WayfindingMapV2>;
type Area = DeepReadonly<WayfindingAreaV2>;

/** The areas the map editor may change. Any other is changed in the map file. */
export const WAYFINDING_ROOM_KINDS: readonly WayfindingAreaKindV2[] =
  WayfindingRoomKindSchema.options;

/** Two of these never cut across each other. On any other kind of area rooms may stand. */
const OWN_GROUND: readonly WayfindingAreaKindV2[] = ['room', 'shop', 'toilet'];

/** The shortest side of a room, in metres: one step of the drawing tool. */
export const WAYFINDING_ROOM_SIDE_M = 0.1;
/** How much shorter such a side can be once its two ends are rounded. */
const ROUNDED_M = 0.012;

/**
 * Two walls of a closed ring that cross, touch or double back on one another, by their number (0
 * ends at the second corner), the same one twice where it has no length; null for one plain outline.
 * Exact, in the map's own decimals.
 */
export function wallsMeeting(
  ring: DeepReadonly<WayfindingCoordinate[]>,
): readonly [number, number] | null {
  const points = ring.slice(0, -1).map(([lon, lat]) => ({
    x: Math.round(lon * 1e7),
    y: Math.round(lat * 1e7),
  }));
  type Point = (typeof points)[number];
  if (points.length < 3) return [0, 0];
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
  for (const [at, one] of walls.entries()) {
    if (one.from.x === one.to.x && one.from.y === one.to.y) return [one.n, one.n];
    for (let next = at + 1; next < walls.length; next += 1) {
      const other = item(walls, next);
      if (other.west > one.east) break;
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
      if (bad) return one.n < other.n ? [one.n, other.n] : [other.n, one.n];
    }
  }
  return null;
}

/** Why the editor may not change an area, in a sentence, or null when it may. */
export function wayfindingRoomFixed({ properties, geometry }: Area): string | null {
  if (!WAYFINDING_ROOM_KINDS.includes(properties.kind)) {
    return 'Only rooms, shops, corridors, lobbies and toilets can be changed here.';
  }
  if (geometry.coordinates.length > 1) {
    return 'It has a hole in it, so it cannot be changed here.';
  }
  return wallsMeeting(item(geometry.coordinates, 0)) === null
    ? null
    : 'Its outline crosses or touches itself, so it cannot be changed here.';
}

/** All of an area, to tell whether it is still the one an edit was made on. */
export const wayfindingAreaKey = ({
  properties: { ref, level, kind, name, audience, category },
  geometry,
}: Area): string =>
  JSON.stringify([ref, level, kind, name, audience, category ?? null, geometry.coordinates]);

/** The feature that an edit adds: hidden and with no name. */
export const newWayfindingArea = ({ ref, to }: WayfindingAreaAdd): Area => ({
  type: 'Feature',
  geometry: { type: 'Polygon', coordinates: [rounded(to.outline)] },
  properties: { ref, level: to.level, kind: to.kind, name: null, audience: 'hidden' },
});

const rounded = (ring: DeepReadonly<WayfindingCoordinate[]>): WayfindingCoordinate[] =>
  ring.map(([lon, lat]) => [roundCoordinate(lon), roundCoordinate(lat)]);

/** A wall by its number and its corners, which count from 1. */
function wallCalled(wall: number, count: number): string {
  return `wall ${String(wall + 1)} (corner ${String(wall + 1)} to ${String(((wall + 1) % count) + 1)})`;
}

/**
 * The corner that is nearest to a wall it is no end of, if that is too near, or null. So no wall is
 * that short, no part that narrow, and no corner there twice. What `saved`, the outline that the
 * room had, holds already is not counted: a corner of it beside a wall of it, or two corners of it.
 * None of them was put there by the member.
 */
function cornerTooNear(
  ring: DeepReadonly<WayfindingCoordinate[]>,
  saved: DeepReadonly<WayfindingCoordinate[]>,
): readonly [corner: number, wall: number] | null {
  const [lon, lat] = item(ring, 0);
  const { walls } = drawnShape(localFrame({ lon, lat }), [ring]);
  const [keys, its] = [ring.map(coordinateKey), saved.map(coordinateKey)];
  const corners = new Set(its);
  const joined = new Set(its.slice(1).flatMap((to, n) => [`${its[n]} ${to}`, `${to} ${its[n]}`]));
  let least = WAYFINDING_ROOM_SIDE_M - ROUNDED_M;
  let nearest: readonly [number, number] | null = null;
  for (const [wall, { from, to, west, south, east, north }] of walls.entries()) {
    const old = joined.has(`${item(keys, wall)} ${item(keys, wall + 1)}`);
    for (const [corner, { from: at }] of walls.entries()) {
      if (
        at.x < west - least ||
        at.x > east + least ||
        at.y < south - least ||
        at.y > north + least ||
        corner === wall ||
        corner === (wall + 1) % walls.length
      ) {
        continue;
      }
      const { distance } = nearestOnSegment(at, from, to);
      if (distance >= least) continue;
      // Or as near to an end of it that was there: beside a small step the nearest place on a wall is
      // a hair from its end.
      const had =
        old ||
        [from, to].some(
          (end, n) =>
            corners.has(item(keys, wall + n)) &&
            Math.hypot(at.x - end.x, at.y - end.y) - distance < ROUNDED_M,
        );
      if (!had || !corners.has(item(keys, corner))) [least, nearest] = [distance, [corner, wall]];
    }
  }
  return nearest;
}

/**
 * What is wrong with an outline by itself, wherever it lies; null for one that may be drawn.
 * `saved` is the outline that the room has in the version, which may hold what is too near.
 */
function outlineFault(
  ring: DeepReadonly<WayfindingCoordinate[]>,
  saved: DeepReadonly<WayfindingCoordinate[]> = [],
): string | null {
  const count = ring.length - 1;
  const [first, last] = [ring[0], ring[count]];
  if (first === undefined || last === undefined || count < 3) return 'needs at least 3 corners.';
  if (coordinateKey(first) !== coordinateKey(last)) return 'has an outline that is not closed.';
  const near = cornerTooNear(ring, saved);
  const side = `${String(WAYFINDING_ROOM_SIDE_M)} m`;
  if (near !== null) {
    const [lons, lats] = [ring.map(([lon]) => lon), ring.map(([, lat]) => lat)];
    const [west, south] = [Math.min(...lons), Math.min(...lats)];
    const short = [[Math.max(...lons), south] as const, [west, Math.max(...lats)] as const].some(
      (to) => distanceBetweenM([west, south], to) < WAYFINDING_ROOM_SIDE_M - ROUNDED_M,
    );
    if (short) return `has to be at least ${side} wide and deep. Put its corners further apart.`;
    const [corner, wall] = near;
    const away = (one: number) => distanceBetweenM(item(ring, one), item(ring, corner));
    const next = (wall + 1) % count;
    const end = away(next) < away(wall) ? next : wall;
    return away(end) >= WAYFINDING_ROOM_SIDE_M - ROUNDED_M
      ? `has corner ${String(corner + 1)} less than ${side} from ${wallCalled(wall, count)}. Move one of them.`
      : `has corners ${[corner + 1, end + 1].sort((a, b) => a - b).join(' and ')} less than ${side} apart. Move or remove one of them.`;
  }
  const meeting = wallsMeeting(ring);
  return (
    meeting &&
    `crosses itself: ${wallCalled(meeting[0], count)} meets ${wallCalled(meeting[1], count)}. Move one of these corners.`
  );
}

/** What the edits of a draft made of a room. */
export interface WayfindingRoomChange {
  /** The room as it was before the draft, and as it is after all of it. */
  readonly room: Area;
  readonly now: Area;
  /** A place that the draft takes off the visitors' map, while the member chose to leave this room. */
  readonly despite: WayfindingRoomFollows['place'] | null;
  /** Only its outline is drawn: what else it is now, it is because it follows its places. */
  readonly outlineOnly: boolean;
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
  const levels = new Map(
    base.levels.features.map(({ properties }) => [properties.ref, properties]),
  );
  /** The rooms before the draft and after it. One that is added was hidden and had no name before. */
  const [before, areas] = [[...base.areas.features], [...followed.areas.features]];
  const at = new Map(before.map(({ properties }, n) => [wayfindingRefKey(properties.ref), n]));
  const taken = new Map<number, { index: number; edit: WayfindingAreaChange }[]>();
  /** The rooms whose outline the draft draws, with the edit that does. */
  const drawn = new Map<number, number>();
  const refuse = (
    index: number,
    code: WayfindingPlaceEditRefusal['code'],
    message: string,
  ): void => {
    refusals.push({ index, ref: null, code, message });
  };
  const called = ({ properties: { name, level } }: Area) =>
    `${name === null ? 'the room with no name' : `the room “${name}”`} (${levels.get(level)?.name ?? level})`;

  const read = edits.map(({ index, given }) => ({
    index,
    ...WayfindingAreaEditSchema.safeParse(given),
  }));
  // The new rooms first: another edit of the draft may be of one, wherever it stands in the list.
  /** Those that cannot be: nothing is said of the edits of one, which wait for it. */
  const broken = new Set<string>();
  for (const { index, data: edit } of read) {
    if (edit?.edit !== 'area_add') continue;
    const area = newWayfindingArea(edit);
    const [key, word] = [wayfindingRefKey(edit.ref), `new ${edit.to.kind}`];
    const fault = outlineFault(item(area.geometry.coordinates, 0));
    if (at.has(key)) {
      refuse(
        index,
        'area_exists',
        'A room you added is in this version already, and is not as you drew it. Undo adding it to leave it so, or choose “Keep my change”.',
      );
    } else if (!levels.has(edit.to.level)) {
      broken.add(key);
      refuse(
        index,
        'level_unknown',
        `This version has no level for a ${word}. Undo adding it, then draw it on another level.`,
      );
    } else if (fault !== null) {
      broken.add(key);
      refuse(index, 'outline_refused', `A ${word} ${fault}`);
    } else {
      at.set(key, before.length);
      drawn.set(before.length, index);
      taken.set(before.length, []);
      before.push(area);
      areas.push(area);
    }
  }
  for (const { index, data: edit, error } of read) {
    if (edit?.edit === 'area_add') continue;
    if (edit === undefined) {
      const [issue] = error?.issues ?? [];
      refuse(
        index,
        'value_refused',
        issue?.path[0] !== 'to'
          ? 'This is not a change a room can have.'
          : issue.code === 'too_big' && issue.origin === 'string'
            ? `The room name can be at most ${String(issue.maximum)} characters.`
            : `${issue.message.charAt(0).toUpperCase()}${issue.message.slice(1)}.`,
      );
      continue;
    }
    if (broken.has(wayfindingRefKey(edit.ref))) continue;
    const n = at.get(wayfindingRefKey(edit.ref));
    const room = n === undefined ? undefined : before[n];
    if (n === undefined || room === undefined) {
      refuse(
        index,
        'area_unknown',
        'A room you changed is not in this version, and you do not add it. Undo that change.',
      );
      continue;
    }
    const outline = edit.edit === 'area_outline' ? rounded(edit.to) : null;
    const fixed = wayfindingRoomFixed(room);
    const its = taken.get(n) ?? [];
    if (fixed !== null) {
      refuse(index, 'area_fixed', `Undo your change of ${called(room)}. ${fixed}`);
    } else if (outline !== null && n >= base.areas.features.length) {
      refuse(index, 'edited_twice', 'The outline of a new room is set twice. Keep one of the two.');
    } else if (edit.was !== wayfindingAreaKey(room)) {
      refuse(
        index,
        'area_changed',
        `In this version ${called(room)} is not as it was when you changed it. Undo your change to leave it so, or choose “Keep my change”.`,
      );
    } else if (its.some((other) => other.edit.edit === edit.edit)) {
      refuse(
        index,
        'edited_twice',
        `One thing of ${called(room)} is set twice. Keep one of the two.`,
      );
    } else if (
      edit.edit === 'area_audience' &&
      edit.to === 'public' &&
      levels.get(room.properties.level)?.audience === 'hidden'
    ) {
      refuse(index, 'level_hidden', `Visitors cannot see ${called(room)}: its level is hidden.`);
    } else {
      const area = item(areas, n);
      if (outline !== null) {
        const fault = outlineFault(outline, item(room.geometry.coordinates, 0));
        if (fault !== null) {
          const word = `The ${room.properties.kind}${room.properties.name === null ? ' with no name' : ` “${room.properties.name}”`}`;
          refuse(index, 'outline_refused', `${word} ${fault}`);
          continue;
        }
        drawn.set(n, index);
        areas[n] = { ...area, geometry: { type: 'Polygon', coordinates: [outline] } };
      } else {
        areas[n] = {
          ...area,
          properties: {
            ...area.properties,
            ...(edit.edit === 'area_name'
              ? { name: edit.to }
              : edit.edit === 'area_audience'
                ? { audience: edit.to }
                : {}),
          },
        };
      }
      taken.set(n, [...its, { index, edit }]);
    }
  }
  refusals.push(...outlineRefusals(base, areas, base.areas.features.length, drawn));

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
  // A room follows by the outline it had. By the one it is given it may be the room of a place that
  // goes: the next save would hide it, and this one leaves it public.
  const wouldHide = new Set(
    gone.size === 0 || drawn.size === 0
      ? []
      : wayfindingRoomsFollowing(base, {
          ...followed,
          areas: { ...followed.areas, features: [...areas] },
        }).rooms.flatMap(({ does, room }) => (does === 'hidden' ? [room] : [])),
  );
  const changes = [...taken].map(([n, its]): WayfindingRoomChange => {
    const [room, now] = [item(before, n), item(areas, n)];
    const outlineOnly = its.every(({ edit }) => edit.edit === 'area_outline');
    // A room that following its places left public anyway, as for another place in it, undoes no
    // hide: unless it now has the name of a place that goes, or was drawn round it.
    const [{ audience, name }, is] = [
      (followed.areas.features[n] ?? room).properties,
      now.properties,
    ];
    const names = is.name !== null && is.name !== name;
    if (
      gone.size === 0 ||
      is.audience === 'hidden' ||
      (audience === 'public' &&
        !(names && goneNames.has(wayfindingPlaceNameKey(is.name))) &&
        !wouldHide.has(now))
    ) {
      return { room, now, despite: null, outlineOnly };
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
    if (place === null) return { room, now, despite: leaves([...gone]), outlineOnly };
    const hidden: Area = { ...now, properties: { ...now.properties, audience: 'hidden' } };
    areas[n] = hidden;
    refusals.push({
      index: item(its, its.length - 1).index,
      ref: null,
      code: 'area_disagrees',
      message: `Your changes take “${place.properties.name}” off the visitors’ map, but leave ${called(now)} on it. The room stays hidden until you choose: undo one of the two changes, or choose “Keep my change” to show the room without the place.`,
    });
    return { room, now: hidden, despite: null, outlineOnly };
  });
  return {
    map: { ...followed, areas: { ...followed.areas, features: areas } },
    changes,
    refusals,
  };
}

// ------------------------------------------------------------------- how the outlines lie

/** How an outline lies to another that it has ground with. */
export interface WayfindingOverlap {
  readonly area: Area;
  readonly how: 'cuts' | 'same' | 'inside' | 'around';
  /** The editor does not draw the one while the other is so. */
  readonly refused: boolean;
}

/** Finds what an area has ground with on its level. Each outline is measured once. */
function overlapsOf(map: Pick<WayfindingMap, 'areas'>, shape: (area: Area) => DrawnShape) {
  return (area: Area, others = map.areas.features): WayfindingOverlap[] => {
    const mine = shape(area);
    return others.flatMap((other): WayfindingOverlap[] => {
      if (other === area || other.properties.level !== area.properties.level) return [];
      const its = shape(other);
      if (
        its.west >= mine.east ||
        its.east <= mine.west ||
        its.south >= mine.north ||
        its.north <= mine.south
      ) {
        return [];
      }
      const { shared, alone, rest } = partsOf(mine, its);
      if (!shared) return [];
      const how = alone ? (rest ? 'cuts' : 'around') : rest ? 'inside' : 'same';
      const own = [area, other].every(({ properties }) => OWN_GROUND.includes(properties.kind));
      return [{ area: other, how, refused: own && (how === 'cuts' || how === 'same') }];
    });
  };
}

function shapes(map: WayfindingMap) {
  const frame = localFrame(wayfindingMapCentre(map));
  const known = new Map<unknown, DrawnShape>();
  return ({ geometry }: Pick<Area, 'geometry'>): DrawnShape => {
    const shape = known.get(geometry) ?? drawnShape(frame, geometry.coordinates);
    known.set(geometry, shape);
    return shape;
  };
}

/** Every area that the area `ref` has ground with, hidden ones too, in the order of the map. */
export function wayfindingOverlaps(map: WayfindingMap, ref: string): WayfindingOverlap[] {
  const area = map.areas.features.find(
    ({ properties }) => wayfindingRefKey(properties.ref) === wayfindingRefKey(ref),
  );
  return area === undefined ? [] : overlapsOf(map, shapes(map))(area);
}

/** Whether two outlines are the same: from any corner, either way round, up to the rounding. */
export function wayfindingSameOutline(
  one: DeepReadonly<WayfindingCoordinate[][]>,
  other: DeepReadonly<WayfindingCoordinate[][]>,
): boolean {
  // By their corners first: a strip thinner than two roundings has no ground to compare.
  const [mine, its] = [item(one, 0).slice(1), item(other, 0).slice(1)];
  const count = mine.length;
  const turns = (from: number, way: number) =>
    mine.every(
      (corner, n) =>
        distanceBetweenM(corner, item(its, (from + n * way) % count)) <= WAYFINDING_SAME_M,
    );
  if (
    one.length + other.length === 2 &&
    count === its.length &&
    its.some((_, from) => turns(from, 1) || turns(from, count - 1))
  ) {
    return true;
  }
  const [lon, lat] = item(item(one, 0), 0);
  const frame = localFrame({ lon, lat });
  const { shared, alone, rest } = partsOf(drawnShape(frame, one), drawnShape(frame, other));
  return shared && !alone && !rest;
}

const WALLS = ['north', 'east', 'south', 'west'] as const;
const listed = (words: readonly string[]) =>
  words.length < 2
    ? words.join('')
    : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1] ?? ''}`;

/**
 * What is wrong with the outlines that a draft draws, each by its place in `areas` with its edit:
 * out of their level, or across one another. Two that are both drawn are said once. `known` is how
 * many of the areas the map had.
 */
function outlineRefusals(
  base: WayfindingMap,
  areas: readonly Area[],
  known: number,
  drawn: ReadonlyMap<number, number>,
): WayfindingPlaceEditRefusal[] {
  if (drawn.size === 0) return [];
  const refusals: WayfindingPlaceEditRefusal[] = [];
  const position = new Map(areas.map((area, n) => [area, n]));
  const shape = shapes(base);
  const overlaps = overlapsOf({ areas: { ...base.areas, features: areas } }, shape);
  const called = (n: number) => {
    const { kind, name } = item(areas, n).properties;
    const word = name === null ? '' : ` “${name}”`;
    return n < known
      ? `the ${kind}${word === '' ? ' with no name' : word}`
      : `a new ${kind}${word}`;
  };
  const first = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
  for (const [n, index] of drawn) {
    const area = item(areas, n);
    const level = base.levels.features.find(
      ({ properties }) => properties.ref === area.properties.level,
    );
    if (level === undefined) throw new Error('unreachable: a room is on a level');
    const on = level.properties.name;
    const walls = wallsLeaving(shape(area), shape(level));
    if (walls !== null) {
      const names = wallNames(area, walls);
      refusals.push({
        index,
        ref: null,
        code: 'outside_level',
        message:
          names.length === 0
            ? `A part that is cut out of ${on} would be inside ${called(n)}. Leave it outside.`
            : `${first(called(n))} would leave ${on}: its ${listed(names)} ${walls.length === 1 ? 'does' : 'do'}. Keep all of it inside.`,
      });
    }
    for (const { area: other, how, refused } of overlaps(area)) {
      const m = position.get(other) ?? -1;
      if (!refused || (drawn.has(m) && m > n)) continue;
      // By their references, so that the order of the edits makes no other sentence.
      const [one, two] = [n, m].sort((a, b) =>
        item(areas, a).properties.ref < item(areas, b).properties.ref ? 1 : -1,
      );
      const both = `${first(called(one ?? n))} and ${called(two ?? m)} would`;
      refusals.push({
        index,
        ref: null,
        rooms: [area.properties.ref, other.properties.ref],
        code: 'areas_cross',
        message:
          how === 'same'
            ? `${both} have the same outline on ${on}. Change one of them.`
            : `${both} cut across each other on ${on}. Let them only touch, or put one wholly inside the other.`,
      });
    }
  }
  return refusals;
}

/** How many walls are named before the rest are counted. */
const LISTED_WALLS = 4;

/** What these walls are called: by the side of a rectangle that they are on, else by their number. */
function wallNames({ geometry }: Area, walls: readonly number[]): readonly string[] {
  const ring = item(geometry.coordinates, 0);
  const box = rectangleOf(ring);
  if (box === null) {
    const named = walls.slice(0, LISTED_WALLS).map((wall) => wallCalled(wall, ring.length - 1));
    const more = walls.length - named.length;
    return more > 0 ? [...named, `${String(more)} more`] : named;
  }
  const out = new Set(
    walls.map((wall) => {
      const [a, b] = [item(ring, wall), item(ring, wall + 1)];
      if (Math.abs(a[0] - b[0]) > Math.abs(a[1] - b[1])) {
        return (a[1] + b[1]) / 2 > (box.south + box.north) / 2 ? 'north' : 'south';
      }
      return (a[0] + b[0]) / 2 > (box.west + box.east) / 2 ? 'east' : 'west';
    }),
  );
  const names = WALLS.filter((name) => out.has(name));
  const [last] = names.slice(-1);
  return last === undefined
    ? []
    : [...names.slice(0, -1), `${last} ${names.length === 1 ? 'wall' : 'walls'}`];
}
