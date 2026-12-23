import {
  wayfindingPlaceNameKey,
  wayfindingRefKey,
  type WayfindingAreaKindV2,
  type WayfindingAreaV2,
  type WayfindingMapV2,
  type WayfindingPlaceV2,
} from '@tinnox/contracts';
import type { DeepReadonly } from './wayfinding-checked.ts';
import { inPolygon } from './wayfinding-metres.ts';

/** Areas that hold many places: standing in one does not make it the place's own room. */
const SHARED_AREAS: readonly WayfindingAreaKindV2[] = [
  'corridor',
  'lobby',
  'building',
  'yard',
  'parking',
];

type Area = DeepReadonly<WayfindingAreaV2>;
type Place = DeepReadonly<WayfindingPlaceV2>;

/** A room that visitors still see as it was, though its place is hidden or has another name. */
export interface WayfindingRoomLeftPublic {
  readonly why: 'hidden' | 'renamed';
  readonly place: Place;
  readonly room: Area;
}

/** A public area with the key of its name and its bounds in degrees. */
interface PublicRoom {
  readonly room: Area;
  readonly drawn: string | null;
  readonly west: number;
  readonly south: number;
  readonly east: number;
  readonly north: number;
}

const nameOf = ({ properties: { name } }: Area | Place): string | null =>
  name === null ? null : wayfindingPlaceNameKey(name);

/**
 * The rooms a hidden or renamed place leaves public (threat T24). A room is an area, a feature
 * with a name and an audience of its own, so hiding or renaming the place that stands in it
 * changes nothing of the room.
 *
 * `oldNames` holds, by reference key, what places were called before. A place's rooms are the
 * public areas of its level that it stands in or that have its name or its old one, without those
 * that are another public place's: that place stands there and has the area's name. `touched`
 * limits the answer to some places.
 */
export function wayfindingRoomsLeftPublic(
  map: DeepReadonly<WayfindingMapV2>,
  oldNames: ReadonlyMap<string, string>,
  touched?: ReadonlySet<string>,
): WayfindingRoomLeftPublic[] {
  // Nothing public is on a hidden level: the format refuses it.
  const areas = new Map<string, PublicRoom[]>();
  for (const room of map.areas.features) {
    if (room.properties.audience !== 'public') continue;
    const list = areas.get(room.properties.level) ?? [];
    areas.set(room.properties.level, list);
    // The box first: a map may have thousands of areas and as many hidden places.
    const box = { west: Infinity, south: Infinity, east: -Infinity, north: -Infinity };
    for (const [lon, lat] of room.geometry.coordinates[0] ?? []) {
      box.west = Math.min(box.west, lon);
      box.south = Math.min(box.south, lat);
      box.east = Math.max(box.east, lon);
      box.north = Math.max(box.north, lat);
    }
    list.push({ room, drawn: nameOf(room), ...box });
  }
  const placeKey = (level: string, name: string | null) => `${level} ${name ?? ''}`;
  const shown = new Map<string, Place[]>();
  for (const place of map.places.features) {
    if (place.properties.audience !== 'public') continue;
    const key = placeKey(place.properties.level, nameOf(place));
    shown.set(key, [...(shown.get(key) ?? []), place]);
  }
  const standsIn = ({ geometry }: Place, room: Area) =>
    inPolygon(geometry.coordinates, room.geometry.coordinates);

  return map.places.features.flatMap((place): WayfindingRoomLeftPublic[] => {
    const { ref, level, audience } = place.properties;
    const key = wayfindingRefKey(ref);
    if (touched !== undefined && !touched.has(key)) return [];
    const name = nameOf(place);
    const old = oldNames.get(key);
    const oldName = old === undefined ? name : wayfindingPlaceNameKey(old);
    const why = audience === 'hidden' ? 'hidden' : oldName !== name ? 'renamed' : null;
    if (why === null) return [];
    const [lon, lat] = place.geometry.coordinates;
    return (areas.get(level) ?? [])
      .filter((area) => {
        const { room, drawn } = area;
        // A renamed place's room that has no name, or the new one, shows no old one.
        if (why === 'renamed' && (drawn === null || drawn === name)) return false;
        const its =
          (drawn !== null && (drawn === name || drawn === oldName)) ||
          (lon >= area.west &&
            lon <= area.east &&
            lat >= area.south &&
            lat <= area.north &&
            !SHARED_AREAS.includes(room.properties.kind) &&
            standsIn(place, room));
        if (!its || drawn === null) return its;
        return !shown
          .get(placeKey(level, drawn))
          ?.some((other) => other !== place && standsIn(other, room));
      })
      .map(({ room }) => ({ why, place, room }));
  });
}
