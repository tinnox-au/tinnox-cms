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

const nameOf = ({ properties: { name } }: Area | Place): string | null =>
  name === null ? null : wayfindingPlaceNameKey(name);

/** Places from west to east, so that those in a room's box are found without passing the others. */
class PlacesByLongitude {
  private readonly places: Place[] = [];
  private sorted = true;

  add(place: Place): void {
    this.places.push(place);
    this.sorted = false;
  }

  /** The first place, from the west, that stands in the area and is wanted. */
  findIn({ geometry }: Area, wanted: (place: Place) => boolean): Place | undefined {
    if (!this.sorted) {
      this.places.sort((a, b) => a.geometry.coordinates[0] - b.geometry.coordinates[0]);
      this.sorted = true;
    }
    let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [lon, lat] of geometry.coordinates[0] ?? []) {
      west = Math.min(west, lon);
      south = Math.min(south, lat);
      east = Math.max(east, lon);
      north = Math.max(north, lat);
    }
    let [from, to] = [0, this.places.length];
    while (from < to) {
      const middle = (from + to) >> 1;
      if ((this.places[middle]?.geometry.coordinates[0] ?? Infinity) < west) from = middle + 1;
      else to = middle;
    }
    for (let at = from; at < this.places.length; at += 1) {
      const place = this.places[at];
      if (place === undefined || place.geometry.coordinates[0] > east) return undefined;
      const [, lat] = place.geometry.coordinates;
      if (
        lat >= south &&
        lat <= north &&
        wanted(place) &&
        inPolygon(place.geometry.coordinates, geometry.coordinates)
      ) {
        return place;
      }
    }
    return undefined;
  }
}

/**
 * The rooms a hidden or renamed place leaves public (threat T24), each once. A room is an area, a
 * feature with a name and an audience of its own, so hiding or renaming the place that stands in
 * it changes nothing of the room.
 *
 * `oldNames` holds, by reference key, what places were called before. A public area is a place's
 * room when the place stands in it, or has its name or had it, on its level. It is not when a
 * public place of the area's name stands in it: it is that one's. By name alone it is not either
 * when any other place of the name, hidden or public, stands in it: many places of a map may be
 * called "Vacant". `touched` limits the answer to some places.
 */
export function wayfindingRoomsLeftPublic(
  map: DeepReadonly<WayfindingMapV2>,
  oldNames: ReadonlyMap<string, string>,
  touched?: ReadonlySet<string>,
): WayfindingRoomLeftPublic[] {
  /** The places asked for that are hidden or have another name, with the name each had. */
  const changed = new Map<Place, { why: 'hidden' | 'renamed'; oldName: string | null }>();
  /** Those of each level, and the first of each name, or old name, on a level: a
   *  hidden one before a renamed one. */
  const changedOn = new Map<string, PlacesByLongitude>();
  const changedByName = new Map<string, Place>();
  const named = new Map<string, PlacesByLongitude>();
  const onLevel = (level: string, name: string | null) => `${level} ${name ?? ''}`;
  const addTo = (index: Map<string, PlacesByLongitude>, key: string, place: Place) => {
    const places = index.get(key) ?? new PlacesByLongitude();
    index.set(key, places);
    places.add(place);
  };
  for (const place of map.places.features) {
    const { ref, level, audience } = place.properties;
    const name = nameOf(place);
    addTo(named, onLevel(level, name), place);
    const key = wayfindingRefKey(ref);
    if (touched !== undefined && !touched.has(key)) continue;
    const old = oldNames.get(key);
    const oldName = old === undefined ? name : wayfindingPlaceNameKey(old);
    const why = audience === 'hidden' ? 'hidden' : oldName !== name ? 'renamed' : null;
    if (why === null) continue;
    changed.set(place, { why, oldName });
    addTo(changedOn, level, place);
    // A renamed place's room that has the new name shows no old one.
    for (const known of why === 'hidden' ? [name, oldName] : [oldName]) {
      const at = onLevel(level, known);
      const first = changedByName.get(at);
      if (first === undefined || (why === 'hidden' && changed.get(first)?.why === 'renamed')) {
        changedByName.set(at, place);
      }
    }
  }

  // Nothing public is on a hidden level: the format refuses it.
  return map.areas.features.flatMap((room): WayfindingRoomLeftPublic[] => {
    const { level, audience, kind } = room.properties;
    const here = changedOn.get(level);
    if (audience !== 'public' || here === undefined) return [];
    const drawn = nameOf(room);
    const ofName = drawn === null ? undefined : named.get(onLevel(level, drawn));
    if (ofName?.findIn(room, ({ properties }) => properties.audience === 'public')) return [];
    const holds = !SHARED_AREAS.includes(kind);
    const place =
      ofName?.findIn(room, (one) => changed.has(one)) ??
      (holds ? here.findIn(room, (one) => changed.get(one)?.oldName === drawn) : undefined) ??
      // A room with no name shows no old one.
      (holds
        ? here.findIn(room, (one) => drawn !== null || changed.get(one)?.why === 'hidden')
        : undefined) ??
      (drawn === null || ofName?.findIn(room, () => true)
        ? undefined
        : changedByName.get(onLevel(level, drawn)));
    const why = place === undefined ? undefined : changed.get(place)?.why;
    return place === undefined || why === undefined ? [] : [{ why, place, room }];
  });
}
