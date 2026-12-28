import {
  wayfindingPlaceNameKey,
  type WayfindingAreaV2,
  type WayfindingAudience,
  type WayfindingCoordinate,
  type WayfindingMapV2,
  type WayfindingPlaceV2,
} from '@tinnox/contracts';
import type { DeepReadonly } from './wayfinding-checked.ts';
import { inPolygon, item, nearestOnSegment, type Xy } from './wayfinding-metres.ts';
import { WAYFINDING_SHARED_AREAS } from './wayfinding-rooms.ts';

// The outline of a place's own room, for the directions: a shop is not only the point its map
// gives it (docs/wayfinding-plan.md section 14.68).
//
// The format names no room for a place, so it is worked out here, and only where one area is
// surely the place's own: an outline is never a guess. What an audience may not see is not there
// for it, neither to be the room nor to make another room unsure, so that nothing the public is
// told, or not told, depends on it.
//
// Worked out when first asked for, and kept. Most graphs are never asked: a closure's effect, a
// route with no words. The areas themselves are the checked map's own, not a copy.

type Area = DeepReadonly<WayfindingAreaV2>;
type Place = DeepReadonly<WayfindingPlaceV2>;

/** Whom the outline is for: `public`, or `all` for the organisation's own view. */
export type WayfindingOutlineAudience = 'public' | 'all';

/** A place no further than this from a room's wall is on it, and so in the room, whichever way it is out. */
const ON_WALL_M = 0.05;
/** More than that in degrees anywhere the format allows, to pass over the rooms that are not near. */
const NEAR_DEGREES = 1e-5;

/** An area that could be a place's own room, with its bounds in degrees. */
interface Room {
  readonly area: Area;
  readonly name: string | null;
  readonly west: number;
  readonly south: number;
  readonly east: number;
  readonly north: number;
}

/** What one level shows one audience. */
interface Shown {
  readonly rooms: readonly Room[];
  readonly places: readonly Place[];
}

function roomOf(area: Area): Room {
  let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lon, lat] of area.geometry.coordinates[0] ?? []) {
    west = Math.min(west, lon);
    south = Math.min(south, lat);
    east = Math.max(east, lon);
    north = Math.max(north, lat);
  }
  const { name } = area.properties;
  return {
    area,
    name: name === null ? null : wayfindingPlaceNameKey(name),
    west: west - NEAR_DEGREES,
    south: south - NEAR_DEGREES,
    east: east + NEAR_DEGREES,
    north: north + NEAR_DEGREES,
  };
}

/**
 * The room that is surely the place's own, or null:
 * - of the rooms it stands in, the only one with its name;
 * - else the only one it stands in, when no other place stands there;
 * - else, for a place that stands in none, the only room of its name on the level, when no other
 *   place of the level has the name (a shop whose point is in the corridor, at its door).
 */
function ownRoom(
  { rooms, places }: Shown,
  place: Place,
  holds: (room: Room, place: Place) => boolean,
): Room | null {
  const name = wayfindingPlaceNameKey(place.properties.name);
  const only = (found: readonly Room[]) => (found.length === 1 ? item(found, 0) : null);
  const inside = rooms.filter((room) => holds(room, place));
  const named = (inside.length > 0 ? inside : rooms).filter((room) => room.name === name);
  const others = places.filter((other) => other !== place);
  if (inside.length === 0) {
    const shared = others.some(
      ({ properties }) => wayfindingPlaceNameKey(properties.name) === name,
    );
    return shared ? null : only(named);
  }
  if (named.length > 0) return only(named);
  const room = only(inside);
  return room === null || others.some((other) => holds(room, other)) ? null : room;
}

/** Looks up the outline of a place, by its index in the places layer, in the metres of `metres`. */
export function wayfindingOutlines(
  map: DeepReadonly<WayfindingMapV2>,
  metres: (point: Readonly<WayfindingCoordinate>) => Xy,
): (place: number, audience: WayfindingOutlineAudience) => readonly Xy[] | null {
  /** Whether a place stands in a room, or on a wall of it. */
  const holds = ({ area, west, south, east, north }: Room, { geometry }: Place): boolean => {
    const [lon, lat] = geometry.coordinates;
    if (lon < west || lon > east || lat < south || lat > north) return false;
    const rings = area.geometry.coordinates;
    if (inPolygon(geometry.coordinates, rings)) return true;
    const at = metres(geometry.coordinates);
    return rings.some((ring) =>
      ring.some((corner, n) => {
        const before = ring[n - 1];
        return (
          before !== undefined &&
          nearestOnSegment(at, metres(before), metres(corner)).distance <= ON_WALL_M
        );
      }),
    );
  };

  const levels = new Map<string, Shown>();
  const outlines = new Map<string, readonly Xy[] | null>();

  const shownOn = (level: string, audience: WayfindingOutlineAudience): Shown => {
    const key = `${audience}|${level}`;
    const known = levels.get(key);
    if (known !== undefined) return known;
    const seen = (properties: { readonly level: string; readonly audience: WayfindingAudience }) =>
      properties.level === level && (audience === 'all' || properties.audience === 'public');
    const shown: Shown = {
      rooms: map.areas.features
        .filter(
          ({ properties }) =>
            seen(properties) && !WAYFINDING_SHARED_AREAS.includes(properties.kind),
        )
        .map(roomOf),
      places: map.places.features.filter(({ properties }) => seen(properties)),
    };
    levels.set(key, shown);
    return shown;
  };

  return (index, audience) => {
    const key = `${audience}|${String(index)}`;
    const known = outlines.get(key);
    if (known !== undefined) return known;
    const place = map.places.features[index];
    const room =
      place === undefined ? null : ownRoom(shownOn(place.properties.level, audience), place, holds);
    // The outer ring says how far the room goes; a hole in it takes nothing from that.
    const ring = room?.area.geometry.coordinates[0];
    const outline =
      ring === undefined ? null : Object.freeze(ring.map((point) => Object.freeze(metres(point))));
    outlines.set(key, outline);
    return outline;
  };
}
