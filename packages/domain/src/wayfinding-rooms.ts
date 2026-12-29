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
export const WAYFINDING_SHARED_AREAS: readonly WayfindingAreaKindV2[] = [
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
    const holds = !WAYFINDING_SHARED_AREAS.includes(kind);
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

/**
 * What a save does to a room whose place it hides, removes, shows again or renames: the room follows its
 * place, or it is `left` as it is, with the reason.
 */
export type WayfindingRoomFollows = {
  /** The place after the edits, still present and hidden for a removal. */
  readonly place: Place;
  /** The room, as it was before the save. */
  readonly room: Area;
  /** Whether the place stands in the room. Where it does not, the room is its by the name alone. */
  readonly inside: boolean;
} & (
  | { readonly does: 'hidden' }
  /** `name` is the room's new name: the place's, as typed. */
  | { readonly does: 'renamed'; readonly name: string }
  /** It becomes public; under `name` when the place was renamed too, else under its own. */
  | { readonly does: 'shown'; readonly name: string | null }
  /**
   * `shared`: a corridor, lobby, building, yard or parking area holds other places.
   * `other_name`: the room had neither name of the renamed place.
   * `hidden_before`: an earlier version hid the place, not this save.
   * `place_added`: a new public place stands in a hidden room, which stays hidden.
   */
  | {
      readonly does: 'left';
      readonly why: 'shared' | 'other_name' | 'hidden_before' | 'place_added';
    }
  /**
   * `holds`: the public place `other` stands in the room.
   * `names_hidden`: shown, the room would show the name of `other`, which stays hidden.
   */
  | { readonly does: 'left'; readonly why: 'holds' | 'names_hidden'; readonly other: Place }
  /** By the name alone, and the name is that of `places` places or `rooms` public areas. */
  | {
      readonly does: 'left';
      readonly why: 'name_shared';
      readonly places: number;
      readonly rooms: number;
    }
);

/** Whether a save left a place as it was, in everything an edit can set. */
const unchanged = (a: Place, b: Place): boolean =>
  a.properties.name === b.properties.name &&
  a.properties.kind === b.properties.kind &&
  a.properties.code === b.properties.code &&
  a.properties.hours === b.properties.hours &&
  a.geometry.coordinates[0] === b.geometry.coordinates[0] &&
  a.geometry.coordinates[1] === b.geometry.coordinates[1];

/**
 * A room follows its place (docs/wayfinding-plan.md section 14.53): what a save that turns the
 * places of `before` into those of `after` does to the areas, which are the same in both. `map` is
 * `after` with those areas changed, and `after` itself when none is. It is not checked here.
 *
 * - A place the save HIDES: its room, as `wayfindingRoomsLeftPublic` finds it, is hidden, unless a
 *   public place stands in it. A shared area is never hidden.
 * - A place the save RENAMES and visitors see: its room gets the new name when it had the old one.
 * - A place the save SHOWS again: a hidden room it stands in is shown, unless that would show the
 *   name of another place that stays hidden. Never a shared area, and never by the name alone.
 * - A place the save ADDS changes no room: nobody said that the hidden room round it may be shown.
 *   Such a room is said. A room of another place stays public while a new public place is in it.
 * - By the name alone a room follows only where one place of the level has, or had, the name and
 *   one public area has it.
 *
 * Only what this save does is followed: the room of a place hidden by an earlier version is left,
 * and said, when the save changes that place in another way. A place being removed is still in
 * `after`, hidden; its reference key in `removed` counts as a change even if it was hidden before.
 */
export function wayfindingRoomsFollowing(
  before: DeepReadonly<WayfindingMapV2>,
  after: DeepReadonly<WayfindingMapV2>,
  removed?: ReadonlySet<string>,
): { readonly rooms: WayfindingRoomFollows[]; readonly map: DeepReadonly<WayfindingMapV2> } {
  const onLevel = (level: string, name: string | null) => `${level} ${name ?? ''}`;
  const count = (counts: Map<string, number>, key: string) =>
    counts.set(key, (counts.get(key) ?? 0) + 1);
  const addTo = (index: Map<string, PlacesByLongitude>, level: string, place: Place) => {
    const places = index.get(level) ?? new PlacesByLongitude();
    index.set(level, places);
    places.add(place);
  };
  const was = new Map(
    before.places.features.map((place) => [wayfindingRefKey(place.properties.ref), place]),
  );
  const oldNames = new Map<string, string>();
  /** The name each place had, and the places the save shows again. */
  const had = new Map<Place, string | null>();
  const shown = new Set<Place>();
  /** The places the save hides, or renames in the visitors' sight; and the hidden ones it changes. */
  const [acting, hiddenBefore] = [new Set<string>(), new Set<string>()];
  const [publicOn, shownOn, addedOn] = [
    new Map<string, PlacesByLongitude>(),
    new Map<string, PlacesByLongitude>(),
    new Map<string, PlacesByLongitude>(),
  ];
  /** How many places of a level have a name or had it, and how many public areas have it. */
  const [placesNamed, roomsNamed] = [new Map<string, number>(), new Map<string, number>()];
  /** A place that is hidden after the save, by its name: on any level. */
  const staysHidden = new Map<string | null, Place>();
  for (const place of after.places.features) {
    const { ref, level, audience } = place.properties;
    const [key, name] = [wayfindingRefKey(ref), nameOf(place)];
    count(placesNamed, onLevel(level, name));
    if (audience === 'public') addTo(publicOn, level, place);
    else if (!staysHidden.has(name)) staysHidden.set(name, place);
    const old = was.get(key);
    if (old === undefined) {
      if (audience === 'public') addTo(addedOn, level, place);
      continue;
    }
    const oldName = nameOf(old);
    oldNames.set(key, old.properties.name);
    had.set(place, oldName);
    if (oldName !== name) count(placesNamed, onLevel(level, oldName));
    if (audience === 'hidden') {
      if (old.properties.audience === 'public') acting.add(key);
      else if (removed?.has(key) || !unchanged(old, place)) hiddenBefore.add(key);
      continue;
    }
    if (oldName !== name) acting.add(key);
    if (old.properties.audience === 'hidden') {
      shown.add(place);
      addTo(shownOn, level, place);
    }
  }
  for (const room of after.areas.features) {
    const { level, audience, name } = room.properties;
    if (audience === 'public' && name !== null) count(roomsNamed, onLevel(level, nameOf(room)));
  }

  const rooms: WayfindingRoomFollows[] = [];
  const edits = new Map<Area, Area>();
  const inside = (place: Place, room: Area) =>
    inPolygon(place.geometry.coordinates, room.geometry.coordinates);
  const withProperties = (room: Area, properties: Partial<Area['properties']>): Area => ({
    ...room,
    properties: { ...room.properties, ...properties },
  });

  for (const { why, place, room } of wayfindingRoomsLeftPublic(after, oldNames, acting)) {
    const { level, kind } = room.properties;
    const drawn = nameOf(room);
    const found = { place, room, inside: inside(place, room) };
    const shared = WAYFINDING_SHARED_AREAS.includes(kind);
    const [places, areas] = [
      placesNamed.get(onLevel(level, drawn)) ?? 0,
      roomsNamed.get(onLevel(level, drawn)) ?? 0,
    ];
    const one = places === 1 && areas === 1;
    if (why === 'hidden') {
      const other = shared ? undefined : publicOn.get(level)?.findIn(room, () => true);
      if (shared) rooms.push({ ...found, does: 'left', why: 'shared' });
      else if (!found.inside && !one) {
        rooms.push({ ...found, does: 'left', why: 'name_shared', places, rooms: areas });
      } else if (other !== undefined) rooms.push({ ...found, does: 'left', why: 'holds', other });
      else {
        rooms.push({ ...found, does: 'hidden' });
        edits.set(room, withProperties(room, { audience: 'hidden' }));
      }
    } else if (drawn !== had.get(place)) {
      rooms.push({ ...found, does: 'left', why: 'other_name' });
    } else if ((shared || !found.inside) && !one) {
      rooms.push({ ...found, does: 'left', why: 'name_shared', places, rooms: areas });
    } else {
      const { name } = place.properties;
      rooms.push({ ...found, does: 'renamed', name });
      edits.set(room, withProperties(room, { name }));
    }
  }

  for (const room of shown.size + addedOn.size === 0 ? [] : after.areas.features) {
    const { level, audience, kind } = room.properties;
    if (audience !== 'hidden' || WAYFINDING_SHARED_AREAS.includes(kind)) continue;
    const here = shownOn.get(level);
    const drawn = nameOf(room);
    const place =
      here?.findIn(room, (one) => nameOf(one) === drawn || had.get(one) === drawn) ??
      here?.findIn(room, () => true);
    if (place === undefined) {
      const added = addedOn.get(level)?.findIn(room, () => true);
      if (added !== undefined) {
        rooms.push({ place: added, room, inside: true, does: 'left', why: 'place_added' });
      }
      continue;
    }
    const found = { place, room, inside: true };
    const own = nameOf(place);
    // Renamed with the place when it had the place's old name, so that name is not shown.
    const renamed = drawn !== null && drawn !== own && had.get(place) === drawn;
    const other = drawn === null || drawn === own || renamed ? undefined : staysHidden.get(drawn);
    if (other !== undefined) {
      rooms.push({ ...found, does: 'left', why: 'names_hidden', other });
      continue;
    }
    const name = renamed ? place.properties.name : null;
    rooms.push({ ...found, does: 'shown', name });
    edits.set(room, withProperties(room, { audience: 'public', ...(renamed ? { name } : {}) }));
  }

  const map =
    edits.size === 0
      ? after
      : {
          ...after,
          areas: {
            ...after.areas,
            features: after.areas.features.map((room) => edits.get(room) ?? room),
          },
        };

  if (hiddenBefore.size > 0) {
    const said = new Set(rooms.map(({ room }) => room.properties.ref));
    for (const { place, room } of wayfindingRoomsLeftPublic(after, oldNames, hiddenBefore)) {
      if (said.has(room.properties.ref)) continue;
      rooms.push({ place, room, inside: inside(place, room), does: 'left', why: 'hidden_before' });
    }
  }
  if (rooms.length > 1) {
    const order = new Map(after.areas.features.map(({ properties }, n) => [properties.ref, n]));
    const at = ({ room }: WayfindingRoomFollows) => order.get(room.properties.ref) ?? 0;
    rooms.sort((a, b) => at(a) - at(b));
  }
  return { rooms, map };
}
