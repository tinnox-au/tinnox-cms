import {
  wayfindingPlaceNameKey,
  wayfindingRefKey,
  type WayfindingAreaV2,
  type WayfindingMapV2,
  type WayfindingPlaceV2,
} from '@tinnox/contracts';
import type { DeepReadonly } from './wayfinding-checked.ts';
import { wayfindingOverlaps, type WayfindingOverlap } from './wayfinding-drawing-edits.ts';
import { boundsOf, inPolygon, METRES_PER_DEGREE, type Bounds } from './wayfinding-metres.ts';
import { WAYFINDING_SHARED_AREAS, wayfindingRoomsFollowing } from './wayfinding-rooms.ts';
import {
  WAYFINDING_NOT_A_SHOP,
  WAYFINDING_SHOP_DOOR_M,
  wayfindingBoxCentre,
  wayfindingDistanceToEdgeM,
  wayfindingShops,
  wayfindingSmallestAreaAt,
  type WayfindingShops,
} from './wayfinding-shops.ts';

// What a new outline of a room changes for others, said before the member takes it
// (docs/wayfinding-map-drawing-design.md, step 6). Nothing here refuses anything.

type WayfindingMap = DeepReadonly<WayfindingMapV2>;
type Area = DeepReadonly<WayfindingAreaV2>;
type Place = DeepReadonly<WayfindingPlaceV2>;

interface WayfindingOutlineFacts {
  /** What it has ground with, hidden rooms too. */
  readonly overlaps: readonly WayfindingOverlap[];
  /** The places that stand in it now and did not, and the other way round, hidden ones too. */
  readonly gained: readonly Place[];
  readonly lost: readonly Place[];
  /**
   * The public places that take the room off the visitors' map when a later save hides them, and
   * did not before; and those that no longer do. Of a hidden room: once it is shown.
   */
  readonly hides: readonly Place[];
  readonly hidesNoMore: readonly Place[];
  /** The place a tap in it opens, once visitors see it. */
  readonly opens: Place | null;
  /**
   * Of the places that visitors see none stands in it or, in no other room, at its door. A symbol
   * that is at its door counts in the next room too: then no reason is given.
   */
  readonly noPlace: boolean;
  /**
   * Its own names, and those of other rooms that stand in it: each is in the middle of the box
   * round its own room. That may be outside the room, of an L: `on` is the room it is on, if any.
   */
  readonly names: readonly {
    readonly place: Place;
    readonly area: Area;
    readonly on: Area | null;
  }[];
  /** A place could be of this room for the words for setting off (wayfinding-outlines.ts). */
  readonly cue: boolean;
  /** What is near it, and whose place each is on the phone: for the screens' own rule. */
  readonly near: {
    readonly areas: readonly Area[];
    readonly areaOf: ReadonlyMap<Place, Area | null>;
  };
  /**
   * Each other room visitors see that shares ground with it or is another place's now: what a tap
   * opens there.
   */
  readonly taps: readonly {
    readonly area: Area;
    readonly before: Place | null;
    readonly after: Place | null;
  }[];
}

/** `map` as visitors get it, with `area` shown to them. */
function seen(map: WayfindingMap, area: Area | undefined) {
  const open = new Set(
    map.levels.features.flatMap(({ properties: { ref, audience } }) =>
      audience === 'public' ? [ref] : [],
    ),
  );
  const visible = ({ properties }: Area | Place) =>
    properties.audience === 'public' && open.has(properties.level);
  return {
    areas: map.areas.features.filter((one) => one === area || visible(one)),
    places: map.places.features.filter(visible),
  };
}

/** A box with `metres` more on every side: what is that near to it meets this one. */
function around([[west, south], [east, north]]: Bounds, metres: number): Bounds {
  const high = metres / METRES_PER_DEGREE;
  const lat = Math.max(Math.abs(south), Math.abs(north)) + high;
  const wide = high / Math.cos((lat * Math.PI) / 180);
  return [
    [west - wide, south - high],
    [east + wide, north + high],
  ];
}
const meet = (one: Bounds, other: Bounds): boolean =>
  one[0][0] <= other[1][0] &&
  other[0][0] <= one[1][0] &&
  one[0][1] <= other[1][1] &&
  other[0][1] <= one[1][1];
/** More than a door may be from its shop, so that rounding leaves nothing out. */
const NEAR_M = WAYFINDING_SHOP_DOOR_M + 1;

/**
 * What changes when the area `ref` of `after` gets the outline it has there. `before` is the draft
 * without it, where the area may be missing or lie otherwise; the places are the same in both.
 */
export function wayfindingOutlineFacts(
  before: WayfindingMap,
  after: WayfindingMap,
  ref: string,
): WayfindingOutlineFacts | null {
  const key = wayfindingRefKey(ref);
  const find = (map: WayfindingMap) =>
    map.areas.features.find(({ properties }) => wayfindingRefKey(properties.ref) === key);
  const [old, now] = [find(before), find(after)];
  if (now === undefined) return null;
  const { level } = now.properties;
  const isIn = ({ geometry }: Place, area: Area | undefined) =>
    area !== undefined && inPolygon(geometry.coordinates, area.geometry.coordinates);
  const here = after.places.features.filter(({ properties }) => properties.level === level);

  const name = now.properties.name === null ? null : wayfindingPlaceNameKey(now.properties.name);
  const named = ({ properties }: Place | Area) =>
    name !== null && properties.name !== null && wayfindingPlaceNameKey(properties.name) === name;
  /**
   * Whether a save that hides `place` alone would hide the room with it. What a room does depends
   * on the places in it and on what has its name on its level: only those are asked about, since
   * the rule passes the whole map for each place.
   */
  const hiddenWith = (map: WayfindingMap, room: Area | undefined) => {
    if (room === undefined) return () => false;
    const shown: Area = { ...room, properties: { ...room.properties, audience: 'public' } };
    const its = here.filter((place) => named(place) || isIn(place, room));
    const start: WayfindingMap = {
      ...map,
      areas: {
        ...map.areas,
        features: map.areas.features.flatMap((area) =>
          area === room ? [shown] : area.properties.level === level && named(area) ? [area] : [],
        ),
      },
      places: { ...map.places, features: its },
    };
    return (place: Place) => {
      const hidden: Place = { ...place, properties: { ...place.properties, audience: 'hidden' } };
      const features = its.map((one) => (one === place ? hidden : one));
      return wayfindingRoomsFollowing(start, {
        ...start,
        places: { ...map.places, features },
      }).rooms.some((one) => one.does === 'hidden' && one.room === shown);
    };
  };
  const [did, does] = [hiddenWith(before, old), hiddenWith(after, now)];
  const asked = here
    .filter(
      (place) =>
        place.properties.audience === 'public' &&
        (isIn(place, old) || isIn(place, now) || named(place)),
    )
    .map((place) => ({ place, did: did(place), does: does(place) }));

  const overlaps = wayfindingOverlaps(after, ref);
  const taps = tapsAndNames(before, after, old, now, overlaps);
  return {
    overlaps,
    cue:
      !WAYFINDING_SHARED_AREAS.includes(now.properties.kind) && (asked.length > 0 || !taps.noPlace),
    gained: here.filter((place) => isIn(place, now) && !isIn(place, old)),
    lost: here.filter((place) => isIn(place, old) && !isIn(place, now)),
    hides: asked.flatMap((one) => (one.does && !one.did ? [one.place] : [])),
    hidesNoMore: asked.flatMap((one) => (one.did && !one.does ? [one.place] : [])),
    ...taps,
  };
}

/**
 * By the phone page's own rule. Only what is near is asked of it, since it passes every area for
 * each place: the rooms near the outline, old or new, with all the places that may be theirs, and
 * the other rooms that those places may be of.
 */
function tapsAndNames(
  before: WayfindingMap,
  after: WayfindingMap,
  old: Area | undefined,
  now: Area,
  overlaps: readonly WayfindingOverlap[],
): Pick<WayfindingOutlineFacts, 'opens' | 'noPlace' | 'names' | 'near' | 'taps'> {
  const { level, kind } = now.properties;
  // The phone page asks nothing of a corridor or a lobby.
  if (WAYFINDING_NOT_A_SHOP.has(kind)) {
    const near = { areas: [], areaOf: new Map<Place, Area | null>() };
    return { opens: null, noPlace: false, names: [], near, taps: [] };
  }
  const boxes = new Map<Area, Bounds>();
  const boxOf = (area: Area): Bounds => {
    const box = boxes.get(area) ?? boundsOf(area.geometry.coordinates[0] ?? []);
    if (box === null) throw new Error('unreachable: an outline has corners');
    boxes.set(area, box);
    return box;
  };
  const shops = (area: Area) => !WAYFINDING_NOT_A_SHOP.has(area.properties.kind);
  const ask = (map: WayfindingMap, its: Area | undefined) => {
    const { areas: open, places } = seen(map, its);
    const all = open.filter((area) => area.properties.level === level && shops(area));
    const drawn = [old, now].flatMap((area) => (area === undefined ? [] : [boxOf(area)]));
    // A door between the two may be as far from the one as from the other.
    const wide = drawn.map((box) => around(box, 2 * NEAR_M));
    const close = all.filter((area) => wide.some((box) => meet(boxOf(area), box)));
    const doors = [...drawn, ...close.map(boxOf)].map((box) => around(box, NEAR_M));
    const at = ({ geometry: { coordinates } }: Place): Bounds => {
      const [lon, lat] = coordinates;
      return [
        [lon, lat],
        [lon, lat],
      ];
    };
    const theirs = places.filter(
      (place) => place.properties.level === level && doors.some((box) => meet(at(place), box)),
    );
    const steps = theirs.map((place) => around(at(place), NEAR_M));
    const others = all.filter((area) => steps.some((box) => meet(boxOf(area), box)));
    const areas = { ...map.areas, features: others };
    const shown = { areas, places: { ...map.places, features: theirs } };
    return { areas, close, ...wayfindingShops(shown) };
  };
  // The draft without this outline, as visitors would get it: a room that is hidden is not in it.
  const [was, is] = [ask(before, undefined), ask(after, now)];
  const places = new Map(after.places.features.map((place) => [place.properties.ref, place]));
  // By reference: a room that the draft changes is another object in each of the two.
  const byRef = ({ placeOf }: WayfindingShops) =>
    new Map([...placeOf].map(([{ properties }, place]) => [properties.ref, places.get(place)]));
  const [did, does] = [byRef(was), byRef(is)];
  const shares = new Set(overlaps.map(({ area }) => area));
  const holds = ({ geometry }: Area, { geometry: { coordinates } }: Place) =>
    inPolygon(coordinates, geometry.coordinates);
  return {
    opens: does.get(now.properties.ref) ?? null,
    noPlace: ![...is.areaOf].some(
      ([place, area]) =>
        holds(now, place) ||
        ((area === null || !holds(area, place)) &&
          wayfindingDistanceToEdgeM(place.geometry.coordinates, now.geometry.coordinates) <=
            WAYFINDING_SHOP_DOOR_M),
    ),
    names: [...is.areaOf].flatMap(([place, area]) => {
      const middle = area === null ? null : wayfindingBoxCentre(area.geometry.coordinates);
      if (area === null || middle === null) return [];
      const inIt = inPolygon(middle, area.geometry.coordinates);
      if (area !== now && !inPolygon(middle, now.geometry.coordinates)) return [];
      const on =
        area !== now || inIt
          ? now
          : wayfindingSmallestAreaAt(
              { areas: { ...after.areas, features: is.close } },
              level,
              middle,
            );
      return [{ place, area, on }];
    }),
    near: { areas: is.areas.features, areaOf: is.areaOf },
    taps: seen(after, undefined).areas.flatMap((area) => {
      const { ref, level: its } = area.properties;
      if (area === now || its !== level || !shops(area)) return [];
      const [one, other] = [did.get(ref) ?? null, does.get(ref) ?? null];
      return one !== other || shares.has(area) ? [{ area, before: one, after: other }] : [];
    }),
  };
}
