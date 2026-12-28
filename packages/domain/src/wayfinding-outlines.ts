import {
  wayfindingPlaceNameKey,
  type WayfindingAreaV2,
  type WayfindingAudience,
  type WayfindingCoordinate,
  type WayfindingMapV2,
  type WayfindingPlaceV2,
} from '@tinnox/contracts';
import type { DeepReadonly } from './wayfinding-checked.ts';
import { inPolygon, nearestOnSegment, type Xy } from './wayfinding-metres.ts';
import { WAYFINDING_SHARED_AREAS } from './wayfinding-rooms.ts';

// The rooms a place could be, for the directions: a shop is not only the point its map gives it
// (docs/wayfinding-plan.md section 14.68).
//
// The format names no room for a place, so it is worked out here. Where it is not sure which room
// is the place's own, every one that could be is given, and the directions judge them together: a
// room can only make them more careful. What an audience may not see is not there for it, neither
// as a room nor as a place in one, so that nothing the public is told, or not told, depends on it.
//
// Worked out when first asked for, and kept. Most graphs are never asked: a closure's effect, a
// route with no words. The work for one place is bounded by counts, whatever the map: never by
// what was asked before, nor by the order of a layer, so the same route always reads the same.

type Area = DeepReadonly<WayfindingAreaV2>;
type Place = DeepReadonly<WayfindingPlaceV2>;

/** Whom the rooms are for: `public`, or `all` for the organisation's own view. */
export type WayfindingOutlineAudience = 'public' | 'all';

/** A place no further than this from a room's wall is on it, and so in the room, whichever way it is out. */
const ON_WALL_M = 0.05;
/** More than that in degrees anywhere the format allows, to pass over the walls that are not near. */
const NEAR_DEGREES = 1e-5;
/** More rooms than this around one place, and it is not worked out which it is. */
const MAX_ROOMS_AROUND = 32;
/**
 * The most corners read to find out whether other places stand in the rooms a place stands in: the
 * corners of each room for each place in its bounds. Past it they count as the place's own.
 */
const MAX_CORNERS_READ = 250_000;

/** An area that could be a place's own room, with its bounds in degrees. */
interface Room {
  readonly area: Area;
  readonly name: string | null;
  readonly west: number;
  readonly south: number;
  readonly east: number;
  readonly north: number;
  readonly corners: number;
  /** The outer ring in metres, how many places its bounds hold, whether two stand in it: once asked for. */
  outline?: readonly Xy[];
  bounded?: number;
  crowded?: boolean;
}

/** What one level shows one audience. */
interface Shown {
  readonly rooms: readonly Room[];
  readonly roomsNamed: ReadonlyMap<string, readonly Room[]>;
  readonly places: readonly Place[];
  /** How many places have a name. */
  readonly named: ReadonlyMap<string, number>;
}

function roomOf(area: Area): Room {
  const rings = area.geometry.coordinates;
  let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lon, lat] of rings[0] ?? []) {
    west = Math.min(west, lon);
    south = Math.min(south, lat);
    east = Math.max(east, lon);
    north = Math.max(north, lat);
  }
  const { name } = area.properties;
  return {
    area,
    name: name === null ? null : wayfindingPlaceNameKey(name),
    west,
    south,
    east,
    north,
    corners: rings.reduce((sum, ring) => sum + ring.length, 0),
  };
}

/** Whether a place is in a room's bounds, or near enough to them to be on a wall. */
const inBounds = ({ west, south, east, north }: Room, { geometry }: Place): boolean => {
  const [lon, lat] = geometry.coordinates;
  return (
    lon >= west - NEAR_DEGREES &&
    lon <= east + NEAR_DEGREES &&
    lat >= south - NEAR_DEGREES &&
    lat <= north + NEAR_DEGREES
  );
};

/** Finds the rooms a place could be; `metres` is the graph's own projection. */
export function wayfindingOutlines(
  map: DeepReadonly<WayfindingMapV2>,
  metres: (point: Readonly<WayfindingCoordinate>) => Xy,
): (
  place: number,
  audience: WayfindingOutlineAudience,
  near: Xy,
  withinM: number,
) => readonly (readonly Xy[])[] | null {
  /** Whether a place in a room's bounds stands in the room, or on a wall of it. */
  const holds = ({ area }: Room, { geometry }: Place): boolean => {
    const rings = area.geometry.coordinates;
    if (inPolygon(geometry.coordinates, rings)) return true;
    const [lon, lat] = geometry.coordinates;
    const at = metres(geometry.coordinates);
    const beyond = (a: number, b: number, c: number) =>
      (a < c - NEAR_DEGREES && b < c - NEAR_DEGREES) ||
      (a > c + NEAR_DEGREES && b > c + NEAR_DEGREES);
    return rings.some((ring) =>
      ring.some((corner, n) => {
        const before = ring[n - 1];
        return (
          before !== undefined &&
          !beyond(before[0], corner[0], lon) &&
          !beyond(before[1], corner[1], lat) &&
          nearestOnSegment(at, metres(before), metres(corner)).distance <= ON_WALL_M
        );
      }),
    );
  };

  /** Whether two of the places stand in a room. */
  const holdsTwo = (room: Room, places: readonly Place[]): boolean => {
    let found = 0;
    return places.some((place) => {
      if (inBounds(room, place) && holds(room, place)) found += 1;
      return found > 1;
    });
  };

  /**
   * The rooms a place stands in that could be its own: those with its name; else those no other
   * place stands in. Null for too many around it to say.
   */
  const standsIn = (shown: Shown, place: Place, name: string): readonly Room[] | null => {
    const around = shown.rooms.filter((room) => inBounds(room, place));
    if (around.length > MAX_ROOMS_AROUND) return null;
    const inside = around.filter((room) => holds(room, place));
    const named = inside.filter((room) => room.name === name);
    if (named.length > 0) return named;
    let work = 0;
    for (const room of inside) {
      room.bounded ??= shown.places.filter((other) => inBounds(room, other)).length;
      work += room.corners * room.bounded;
    }
    if (work > MAX_CORNERS_READ) return inside;
    return inside.filter((room) => {
      room.crowded ??= holdsTwo(room, shown.places);
      return !room.crowded;
    });
  };

  const levels = new Map<string, Shown>();
  const own = new Map<string, readonly Room[] | null>();

  const shownOn = (level: string, audience: WayfindingOutlineAudience): Shown => {
    const key = `${audience}|${level}`;
    const known = levels.get(key);
    if (known !== undefined) return known;
    const seen = (properties: { readonly level: string; readonly audience: WayfindingAudience }) =>
      properties.level === level && (audience === 'all' || properties.audience === 'public');
    const rooms = map.areas.features
      .filter(
        ({ properties }) => seen(properties) && !WAYFINDING_SHARED_AREAS.includes(properties.kind),
      )
      .map(roomOf);
    const roomsNamed = new Map<string, Room[]>();
    for (const room of rooms) {
      if (room.name === null) continue;
      const same = roomsNamed.get(room.name);
      if (same === undefined) roomsNamed.set(room.name, [room]);
      else same.push(room);
    }
    const places = map.places.features.filter(({ properties }) => seen(properties));
    const named = new Map<string, number>();
    for (const { properties } of places) {
      const name = wayfindingPlaceNameKey(properties.name);
      named.set(name, (named.get(name) ?? 0) + 1);
    }
    const shown: Shown = { rooms, roomsNamed, places, named };
    levels.set(key, shown);
    return shown;
  };

  return (index, audience, near, withinM) => {
    const place = map.places.features[index];
    if (place === undefined) return [];
    const shown = shownOn(place.properties.level, audience);
    const name = wayfindingPlaceNameKey(place.properties.name);
    const key = `${audience}|${String(index)}`;
    let rooms = own.get(key);
    if (rooms === undefined) {
      rooms = standsIn(shown, place, name);
      const ofName = shown.roomsNamed.get(name) ?? [];
      // A shop whose point is in the corridor, say: the one room of its name is its own.
      if (rooms?.length === 0 && ofName.length === 1 && shown.named.get(name) === 1) rooms = ofName;
      own.set(key, rooms);
    }
    if (rooms === null) return null;
    const close = (shown.roomsNamed.get(name) ?? []).filter(({ west, south, east, north }) => {
      const [low, high] = [metres([west, south]), metres([east, north])];
      return (
        Math.hypot(
          Math.max(low.x - near.x, 0, near.x - high.x),
          Math.max(low.y - near.y, 0, near.y - high.y),
        ) <= withinM
      );
    });
    // The outer ring says how far a room goes; a hole in it takes nothing from that.
    return [...new Set([...rooms, ...close])].map(
      (room) =>
        (room.outline ??= Object.freeze(
          (room.area.geometry.coordinates[0] ?? []).map((point) => Object.freeze(metres(point))),
        )),
    );
  };
}
