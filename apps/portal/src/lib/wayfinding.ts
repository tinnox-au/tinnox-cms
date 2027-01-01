/**
 * Apps › Wayfinding (CMS-116; docs/wayfinding-plan.md section 6.2, step 2.4 of its section 9):
 * the pure part of the portal's map pages. No DOM and no React.
 *
 * - The import: the file a person picked becomes one checked format 2 document, or a list of
 *   findings, each with where it is (the layer or file, the feature), what it is called and what
 *   to do. A map is one format 2 file. It runs through the same checker the server runs
 *   (packages/domain), so the server's second check refuses only what changed in between. The
 *   browser's check is a convenience: the server never trusts it.
 * - The public preview: what visitors will see of a checked map (its public part, worked out by
 *   the publish's own derivation), what is left out as hidden, and how many places reach each
 *   other.
 * - The words and small rules of the pages.
 *
 * Nothing here logs, and nothing of a map's content goes into an address: the pages keep it in
 * memory only.
 */
import {
  isWayfindingEmergencyKind,
  WAYFINDING_EMERGENCY_NAMES,
  WAYFINDING_LINK_LABEL_MAX_LENGTH,
  WAYFINDING_MAP_NAME_MAX_LENGTH,
  WAYFINDING_PUBLIC_TITLE_MAX_LENGTH,
  WAYFINDING_V2_LAYERS,
  WAYFINDING_V2_LIMITS,
  WayfindingLinkLabelSchema,
  WayfindingMapNameSchema,
  WayfindingPublicTitleSchema,
  wayfindingRefKey,
  type ApiErrorDetail,
  type WayfindingLayerV2,
  type WayfindingMapV2,
  type WayfindingPlaceKindV2,
  type WayfindingVersionStatus,
} from '@tinnox/contracts';
import {
  checkWayfindingMapV2,
  deriveWayfindingPublicMap,
  inPolygon,
  wayfindingMapMetres,
  wayfindingRoomFixed,
  wayfindingRoomsLeftPublic,
  type WayfindingRoomFollows,
  type CheckedWayfindingMap,
  type WayfindingCheckProfile,
  type WayfindingFindingV2,
  type WayfindingReachabilityV2,
} from '@tinnox/domain';
import { countLabel } from './listView.ts';
import { fromGeojson, isMapGeojson, LAYER_MEMBER_BYTES } from './wayfindingGeojson.ts';
import { wayKey } from './wayfindingWays.ts';
import type { z } from 'zod';

// ------------------------------------------------------------------------------------ words

/** What a person reads for each layer of a format 2 map. */
export const LAYER_LABELS: { readonly [L in WayfindingLayerV2]: string } = {
  levels: 'Levels',
  buildings: 'Buildings',
  areas: 'Areas',
  places: 'Places',
  paths: 'Paths',
  connectors: 'Lifts, stairs and other connectors',
};

export const VERSION_STATUS_LABELS: { readonly [S in WayfindingVersionStatus]: string } = {
  draft: 'Draft',
  published: 'Published',
  earlier: 'Earlier',
};

/** Who a route is for, as the reachability lines name them. */
export const PROFILE_LABELS: { readonly [P in WayfindingCheckProfile]: string } = {
  walk: 'On foot',
  step_free: 'Step-free',
  vehicle: 'By vehicle',
};

/**
 * The sentence a member confirms before a publish (plan 6.2, decision W4), sent as the code
 * `public_and_safe_1`. A new wording is a new code.
 */
export const PUBLISH_CONFIRMATION_SENTENCE =
  'This map shows only what visitors should see, and its routes are safe to follow.';

/** The page's sentence while the organisation's wayfinding is switched off (W16). */
export const WAYFINDING_OFF =
  'Wayfinding is not switched on for this organisation. Ask TINNOX to turn it on.';

/** The sentence under the Apps page's way in, and at the top of the list. */
export const WAYFINDING_INTRO =
  'Indoor and outdoor maps that visitors open on their phone from a printed code: search a place, then follow the route.';

export const mapCount = (n: number): string => countLabel(n, 'map');
export const versionCount = (n: number): string => countLabel(n, 'version');
export const linkCount = (n: number): string => countLabel(n, 'active link');
export const opensLabel = (n: number): string => countLabel(n, 'open');

/**
 * The host a printed sheet writes under its code (threat T27): what a visitor can check before
 * trusting what the code opens. Null for an address that is not a URL.
 */
export function shortHost(address: string): string | null {
  try {
    return new URL(address).host;
  } catch {
    return null;
  }
}

// --------------------------------------------------------------------------------- findings

/** One finding of a check, ready to list. */
export interface MapFinding {
  /** Stable within one list, for React. */
  readonly key: string;
  /** Where to look: "Places, feature 3", the file's name ("yard.geojson"), "The whole map". */
  readonly where: string;
  /** The feature's name or reference, when the check knew it. */
  readonly feature: string | null;
  /** What is wrong and what to do, as the checker words it. */
  readonly message: string;
  /** The checker's code, for anyone who asks TINNOX about it. */
  readonly code: string | null;
}

const WHOLE_MAP = 'The whole map';

function whereOf(label: string | null, index: number | null): string {
  if (label === null) return WHOLE_MAP;
  return index === null ? label : `${label}, feature ${String(index + 1)}`;
}

function fromV2(finding: WayfindingFindingV2<string>, at: number): MapFinding {
  return {
    key: `${String(at)}:${finding.code}`,
    where: whereOf(
      finding.layer === null ? null : LAYER_LABELS[finding.layer],
      finding.featureIndex,
    ),
    feature: finding.featureRef,
    message: finding.message,
    code: finding.code,
  };
}

const isLayer = (value: string): value is WayfindingLayerV2 =>
  (WAYFINDING_V2_LAYERS as readonly string[]).includes(value);

/** The checker's code at the end of a server's message: "... (paths_cross)". */
const TRAILING_CODE = /\s\(([a-z][a-z0-9_]{0,63})\)$/;

/**
 * The server's refusal of an import or a publish, as the same list: its details carry the
 * checker's findings at `<layer>.features.<index>` or `map`, and a refusal of the file as a whole
 * at `document`.
 */
export function findingsFromApi(details: readonly ApiErrorDetail[]): MapFinding[] {
  return details.map((detail, at) => {
    const [layer, features, index] = detail.path.split('.');
    const label =
      layer !== undefined && isLayer(layer)
        ? LAYER_LABELS[layer]
        : detail.path === 'map' || detail.path === 'document' || detail.path === ''
          ? null
          : detail.path;
    const position =
      features === 'features' && index !== undefined && /^\d+$/.test(index) ? Number(index) : null;
    const code = TRAILING_CODE.exec(detail.message);
    return {
      key: `${String(at)}:${detail.path}`,
      where: whereOf(label, position),
      feature: null,
      message: code === null ? detail.message : detail.message.slice(0, code.index),
      code: code?.[1] ?? null,
    };
  });
}

// ------------------------------------------------------------------------------ the preview

/** A place visitors can see: what a link may start at, or lead to. */
export interface PublicPlace {
  readonly ref: string;
  readonly name: string;
  /** The place's level, by name: every level may have its "Toilets". */
  readonly level: string;
  /** The level's reference: two buildings may each have a "Ground". */
  readonly levelRef: string;
  readonly code: string | null;
  /** A `kiosk` is a start only: the phone page takes none as a destination. */
  readonly kind: WayfindingPlaceKindV2;
}

/** A level of the public part with the places visitors see on it. */
export interface PublicLevelPlaces {
  readonly ref: string;
  readonly name: string;
  readonly places: readonly PublicPlace[];
}

/**
 * The public places under their levels, for the publish preview: by the level's reference, never
 * its name, so two levels of one name stay apart. Levels and places keep the order they came in.
 */
export function placesByLevel(places: readonly PublicPlace[]): PublicLevelPlaces[] {
  const levels = new Map<string, { ref: string; name: string; places: PublicPlace[] }>();
  for (const place of places) {
    const level = levels.get(place.levelRef);
    if (level === undefined) {
      levels.set(place.levelRef, { ref: place.levelRef, name: place.level, places: [place] });
    } else {
      level.places.push(place);
    }
  }
  return [...levels.values()];
}

/** What an area with no name is called; any other kind is "an area". */
const AREA_WORDS: Readonly<Record<string, string>> = { room: 'A room', shop: 'A shop' };

/** Something visitors see now and would see under other words. */
export interface Relabelled {
  readonly ref: string;
  readonly from: string;
  readonly to: string;
}

/** What a publish changes for visitors, beyond what it takes from them (threat T24). */
export interface PublicChange {
  /** The places that visitors do not see now. */
  readonly places: readonly PublicPlace[];
  /** The places they see now that get another name, code or level. */
  readonly renamed: readonly Relabelled[];
  /** Whether a name they know leads to another door: on another level, or that of another place. */
  readonly otherDoors: boolean;
  /** The places they see now that get another use: a kiosk that becomes a defibrillator. */
  readonly reused: readonly {
    readonly ref: string;
    readonly label: string;
    readonly from: WayfindingPlaceKindV2;
    readonly to: WayfindingPlaceKindV2;
  }[];
  /** The places they see now that move by `PLACE_MOVED_M` or more, each with how far. */
  readonly moved: readonly { readonly ref: string; readonly label: string }[];
  /** The rooms and other areas that they do not see now, each by its name and its level's. */
  readonly areas: readonly { readonly ref: string; readonly label: string }[];
  /** The rooms and other areas they see now that get another name or level. */
  readonly renamedAreas: readonly Relabelled[];
  /** The rooms and other areas they see now and would no longer, as they know them. */
  readonly goneAreas: readonly { readonly ref: string; readonly label: string }[];
  /** The rooms and other areas they see now that get another outline, use or category. */
  readonly redrawnAreas: readonly { readonly ref: string; readonly label: string }[];
  /**
   * The levels that they do not see now with no place and no room on them: no list above says
   * that such a level becomes public.
   */
  readonly emptyLevels: readonly { readonly ref: string; readonly label: string }[];
  /** The paths and the connectors that they do not see now. */
  readonly paths: number;
  readonly connectors: number;
  /** The paths and the connectors that they use now and that stop being step-free. */
  readonly steppedPaths: number;
  readonly steppedConnectors: number;
}

/** After a label that stays the same though its floor does not: two floors may have one name. */
const otherFloor = (from: string, to: string, was: string, level: string): string =>
  from === to && wayfindingRefKey(was) !== wayfindingRefKey(level)
    ? ', on another floor of that name'
    : '';

/** A place is said to move from this far: a map stores a position to the centimetre. */
const PLACE_MOVED_M = 1;

/**
 * The public part of a version against the public part visitors see now, for its places, rooms,
 * levels, paths and connectors: what comes, what gets other words, and which place gets another
 * use or moves. `now` is null while nothing is
 * published: everything public then comes. The public parts are compared, not the `audience` of
 * the whole maps, because a public connector is left out while fewer than two of its levels are
 * public, and comes when a level is shown. A room or a path can go from hidden to public as a
 * place can, and a publish that named only places would pass over it. A path with no reference is
 * known by its level and its line.
 */
export function publicChange(next: PublicPreview, now: PublicPreview | null): PublicChange {
  type Way = Parameters<typeof wayKey>[0];
  const fresh = (layer: readonly Way[], seen: readonly Way[] = []): number => {
    const shown = new Set(seen.map(wayKey));
    return layer.filter((one) => !shown.has(wayKey(one))).length;
  };
  const stepped = (layer: readonly Way[], seen: readonly Way[] = []): number => {
    const stepFree = new Set(seen.filter((one) => one.properties.step_free).map(wayKey));
    return layer.filter((one) => !one.properties.step_free && stepFree.has(wayKey(one))).length;
  };
  const areaLabels = (part: PublicPreview['part']) => {
    const levels = new Map(
      part.levels.features.map(({ properties }) => [properties.ref, properties.name]),
    );
    return part.areas.features.map(({ geometry, properties }) => ({
      ref: properties.ref,
      level: wayfindingRefKey(properties.level),
      // The category is the colour visitors see.
      drawn: JSON.stringify([properties.kind, properties.category ?? null, geometry.coordinates]),
      label: `${properties.name === null ? `${AREA_WORDS[properties.kind] ?? 'An area'} with no name` : `“${properties.name}”`} (${levels.get(properties.level) ?? properties.level})`,
    }));
  };
  const seenPlaces = new Map(
    (now?.places ?? []).map((place) => [wayfindingRefKey(place.ref), place]),
  );
  const seenAreas = new Map(
    (now === null ? [] : areaLabels(now.part)).map((area) => [wayfindingRefKey(area.ref), area]),
  );
  const areas = areaLabels(next.part);
  const shownAreas = new Set(areas.map(({ ref }) => wayfindingRefKey(ref)));
  const named = ({ ref, label }: { readonly ref: string; readonly label: string }) => ({
    ref,
    label,
  });
  // The position is not in a `PublicPlace`: it is read from the public parts, and the use with it.
  const seenFeatures = new Map(
    (now?.part.places.features ?? []).map((place) => [
      wayfindingRefKey(place.properties.ref),
      place,
    ]),
  );
  const { pointOf } = wayfindingMapMetres(next.map);
  const shownPlaces = new Map(next.places.map((place) => [place.ref, place]));
  const kept = next.part.places.features.flatMap((place) => {
    const was = seenFeatures.get(wayfindingRefKey(place.properties.ref));
    const shown = shownPlaces.get(place.properties.ref);
    if (was === undefined || shown === undefined) return [];
    const [from, to] = [pointOf(was.geometry.coordinates), pointOf(place.geometry.coordinates)];
    return [
      {
        ref: shown.ref,
        label: placeLabel(shown),
        mark: emergencyMark(shown.kind),
        from: was.properties.kind,
        to: place.properties.kind,
        metres: Math.hypot(to.eastM - from.eastM, to.northM - from.northM),
      },
    ];
  });
  const seenLevels = new Set(
    (now?.part.levels.features ?? []).map(({ properties }) => wayfindingRefKey(properties.ref)),
  );
  const inUse = new Set(
    [...next.part.places.features, ...next.part.areas.features].map(
      ({ properties }) => properties.level,
    ),
  );
  const seenNames = new Set((now?.places ?? []).map(({ name }) => name));
  return {
    otherDoors: next.places.some(({ ref, name, levelRef }) => {
      const was = seenPlaces.get(wayfindingRefKey(ref));
      return (
        was !== undefined &&
        (wayfindingRefKey(was.levelRef) !== wayfindingRefKey(levelRef) ||
          (was.name !== name && seenNames.has(name)))
      );
    }),
    places: next.places.filter((place) => !seenPlaces.has(wayfindingRefKey(place.ref))),
    renamed: next.places.flatMap((place) => {
      const was = seenPlaces.get(wayfindingRefKey(place.ref));
      if (was === undefined) return [];
      const [from, to] = [placeLabel(was), placeLabel(place)];
      const floor = otherFloor(from, to, was.levelRef, place.levelRef);
      return from === to && floor === ''
        ? []
        : [{ ref: place.ref, from, to: `${to}${floor}${emergencyMark(place.kind)}` }];
    }),
    reused: kept.flatMap(({ ref, label, from, to }) =>
      from === to ? [] : [{ ref, label, from, to }],
    ),
    moved: kept.flatMap(({ ref, label, mark, metres }) =>
      metres < PLACE_MOVED_M ? [] : [{ ref, label: `${label}${mark}: ${metres.toFixed(0)} m` }],
    ),
    areas: areas.filter(({ ref }) => !seenAreas.has(wayfindingRefKey(ref))).map(named),
    renamedAreas: areas.flatMap(({ ref, label, level }) => {
      const was = seenAreas.get(wayfindingRefKey(ref));
      if (was === undefined) return [];
      const floor = otherFloor(was.label, label, was.level, level);
      return was.label === label && floor === ''
        ? []
        : [{ ref, from: was.label, to: `${label}${floor}` }];
    }),
    goneAreas: [...seenAreas].flatMap(([key, area]) => (shownAreas.has(key) ? [] : [named(area)])),
    redrawnAreas: areas
      .filter(({ ref, drawn }) => {
        const was = seenAreas.get(wayfindingRefKey(ref));
        return was !== undefined && was.drawn !== drawn;
      })
      .map(named),
    emptyLevels: next.part.levels.features.flatMap(({ properties: { ref, name } }) =>
      seenLevels.has(wayfindingRefKey(ref)) || inUse.has(ref) ? [] : [{ ref, label: name }],
    ),
    paths: fresh(next.part.paths.features, now?.part.paths.features),
    connectors: fresh(next.part.connectors.features, now?.part.connectors.features),
    steppedPaths: stepped(next.part.paths.features, now?.part.paths.features),
    steppedConnectors: stepped(next.part.connectors.features, now?.part.connectors.features),
  };
}

/** A room that visitors still see as it was, or that follows its place, in a sentence. */
export interface RoomLine {
  readonly key: string;
  readonly roomRef: string;
  readonly message: string;
  /** What a save does to the room. Absent at a publish, which changes no room. */
  readonly does?: WayfindingRoomFollows['does'];
}

/**
 * How a room that is public is said: it `stays` (visitors see it now), it `comes` (they do not),
 * or it `is` on their map, where what they see now is not known.
 */
export type RoomSaid = 'stays' | 'comes' | 'is';

/**
 * The rooms that are on the visitors’ map though their place is hidden, or under the name it no
 * longer has (threat T24): a room is a feature of its own, and hiding or renaming a place does
 * not change it. `oldNames` says what places were called before, by reference key. `said` tells,
 * at a publish, how each room is said, by its reference; elsewhere every room stays.
 */
export function roomsLeftPublic(
  map: CheckedWayfindingMap['map'],
  oldNames: ReadonlyMap<string, string>,
  touched?: ReadonlySet<string>,
  said: (roomRef: string) => RoomSaid = () => 'stays',
): RoomLine[] {
  const levels = new Map(
    map.levels.features.map(({ properties }) => [properties.ref, properties.name]),
  );
  return wayfindingRoomsLeftPublic(map, oldNames, touched).map(({ why, place, room }) => ({
    key: roomKey(place, room),
    roomRef: room.properties.ref,
    message: leftPublic(
      why,
      room.properties.name,
      levels.get(room.properties.level) ?? room.properties.level,
      place.properties.name,
      said(room.properties.ref),
    ),
  }));
}

type RoomPlace = WayfindingRoomFollows['place'];
type Room = WayfindingRoomFollows['room'];

const roomKey = (place: RoomPlace, room: Room): string =>
  `${wayfindingRefKey(place.properties.ref)}:${wayfindingRefKey(room.properties.ref)}`;

/** A room that is public though its place, `its`, is hidden or has another name. */
function leftPublic(
  why: 'hidden' | 'renamed',
  name: string | null,
  level: string,
  its: string,
  how: RoomSaid,
): string {
  const [verb, see] =
    how === 'comes'
      ? ['becomes public on', 'visitors will see']
      : how === 'is'
        ? ['is on', 'visitors see']
        : ['stays on', 'visitors still see'];
  return name === null
    ? `A room with no name ${verb} the visitors’ map (${level}), although its place “${its}” is hidden: ${see} that a room is there.`
    : why === 'hidden'
      ? `The room “${name}” ${verb} the visitors’ map (${level}), although its place “${its}” is hidden: ${see} it and its name.`
      : how === 'comes'
        ? `The room “${name}” becomes public on the visitors’ map (${level}) under that name, although its place is now “${its}”.`
        : how === 'is'
          ? `The room “${name}” has that name on the visitors’ map (${level}), although its place is now “${its}”.`
          : `The room “${name}” keeps its name on the visitors’ map (${level}), although its place is now “${its}”.`;
}

/** What an area that holds many places is called; any other is a room. */
const SHARED_AREA_WORDS: { readonly [kind: string]: string } = {
  corridor: 'corridor',
  lobby: 'lobby',
  building: 'building',
  yard: 'yard',
  parking: 'parking area',
};

/**
 * What a save does to the rooms of the places it hides, removes, shows again or renames, each in a
 * sentence (docs/wayfinding-plan.md 14.53; threat T24): `rooms` is what
 * `applyWayfindingPlaceEdits` or `wayfindingRoomsFollowing` answered for the map. A room follows by
 * the outline it had: `drafted`, by its reference's key, are the rooms as the same draft leaves
 * them, and no reason speaks of an old outline or name as if it held. A place may be new or moved, so that it is in the
 * old outline does not say that it ever stood in the room.
 */
export function roomsFollowing(
  map: CheckedWayfindingMap['map'],
  rooms: readonly WayfindingRoomFollows[],
  removed?: ReadonlySet<string>,
  drafted?: ReadonlyMap<string, Room>,
): RoomLine[] {
  const levels = new Map(
    map.levels.features.map(({ properties }) => [properties.ref, properties.name]),
  );
  return rooms.map((one) => {
    const { place, room } = one;
    const { name, kind } = room.properties;
    const level = levels.get(room.properties.level) ?? room.properties.level;
    const its = place.properties.name;
    const word = SHARED_AREA_WORDS[kind] ?? 'room';
    const draft = drafted?.get(wayfindingRefKey(room.properties.ref));
    const outline = draft?.geometry.coordinates;
    /** Whether a place is in the room as the draft leaves it, when it was in it, or was not, before. */
    const isIn = ({ geometry }: RoomPlace, was: boolean) =>
      outline === undefined ? was : inPolygon(geometry.coordinates, outline);
    const inside = isIn(place, one.inside);
    const around = inside ? `around “${its}”` : `whose old outline goes round “${its}”`;
    const the = name === null ? `The ${word} with no name ${around}` : `The ${word} “${name}”`;
    const here = `${the} (${level})`;
    const removing = removed?.has(wayfindingRefKey(place.properties.ref));
    const whenRemoved = removing ? ` when you remove “${its}”` : '';
    const withIt = name === null ? 'with it' : `with its place “${its}”`;
    const notIn = inside ? 'is not in its old outline' : 'does not stand in it';
    const byName = one.inside ? '' : ` It was found by its name: the place ${notIn}.`;
    const message = ((): string => {
      switch (one.does) {
        case 'hidden':
          if (removing) {
            return `${here} is hidden${whenRemoved}.${byName} It comes back only ${wayfindingRoomFixed(room) === null ? 'when you show it under “Inspect rooms”, ' : ''}with a new map file, an earlier version, or another place shown in it.`;
          }
          // Shown again, a room comes back only where its place stands in it.
          return `${here} is hidden ${withIt}.${byName}${inside ? '' : ' Showing the place again will not bring this room back.'}`;
        case 'renamed':
          return `${here} is renamed “${one.name}” with its place.${byName}`;
        case 'shown':
          return one.name !== null
            ? `${here} becomes public with its place, under the name “${one.name}”.`
            : `${here} becomes public ${withIt}: visitors will see ${name === null ? 'that a room is there' : 'it and its name'}.`;
        case 'left':
          break;
      }
      switch (one.why) {
        case 'holds':
          return `${here} stays on the visitors’ map${whenRemoved}: “${one.other.properties.name}” ${isIn(one.other, true) ? 'is in it' : 'is in its old outline'}.`;
        case 'shared':
          return `${here} stays on the visitors’ map${whenRemoved}: it is a shared area.`;
        case 'name_shared':
          return `${here} ${removing ? `stays on the visitors’ map${whenRemoved}` : outline === undefined ? 'is not changed' : 'does not change with its place'}: ${
            one.places === 1
              ? `${String(one.rooms)} areas on that level have this name`
              : `${String(one.places)} places on that level have or had this name`
          }${one.inside ? '' : `, and the place you ${removing ? 'remove' : 'changed'} ${notIn}`}.`;
        case 'names_hidden':
          if (removed?.has(wayfindingRefKey(one.other.properties.ref))) {
            return `${here} stays hidden: it has the name of “${one.other.properties.name}”, which you remove.`;
          }
          return `${here} stays hidden: another place called “${one.other.properties.name}” is still hidden, and the room would show its name.`;
        case 'other_name':
          return outline === undefined || inside
            ? leftPublic('renamed', name, level, its, 'stays')
            : `${here} keeps its name on the visitors’ map.`;
        case 'place_added':
          return `${here} stays hidden: adding “${its}” does not show ${inside ? 'the room it stands in' : 'it'}.`;
        case 'hidden_before':
          if (removing) {
            return `${here} stays on the visitors’ map${whenRemoved}. In the version you started from, the ${word} is public although the place is hidden.`;
          }
          if (draft !== undefined) {
            const see =
              draft.properties.name !== name
                ? 'it'
                : name === null
                  ? 'that a room is there'
                  : 'it and its name';
            return `${here} stays on the visitors’ map, although “${its}” is hidden: visitors still see ${see}. The place was hidden before, so it does not hide the room now.`;
          }
          return `${leftPublic('hidden', name, level, its, 'stays')} The place was hidden before, so its room is not changed now.`;
      }
    })();
    return { key: roomKey(place, room), roomRef: room.properties.ref, message, does: one.does };
  });
}

/** What a place is called on a map, by its reference's key. */
export const placeNames = (map: CheckedWayfindingMap['map']): ReadonlyMap<string, string> =>
  new Map(
    map.places.features.map(({ properties }) => [
      wayfindingRefKey(properties.ref),
      properties.name,
    ]),
  );

/** How many places a profile serves on the public part, and how many reach one another. */
export interface PublicReach {
  readonly profile: WayfindingCheckProfile;
  readonly places: number;
  readonly connected: number;
}

/** What visitors will see of a checked map. */
export interface PublicPreview {
  /** Features of each layer that visitors see. */
  readonly shown: { readonly [L in WayfindingLayerV2]: number };
  /** Features of each layer left out as hidden. */
  readonly hidden: { readonly [L in WayfindingLayerV2]: number };
  /** The places visitors see, by level and then name. */
  readonly places: readonly PublicPlace[];
  readonly reach: readonly PublicReach[];
  /** The whole map, hidden features too: for the rooms a hidden or renamed place leaves public. */
  readonly map: CheckedWayfindingMap['map'];
  /** The public part itself, as a publish derives it: what a publish is compared by. */
  readonly part: WayfindingMapV2;
}

type LayerCounts = { [L in WayfindingLayerV2]: number };

function countsOf(map: {
  readonly [L in WayfindingLayerV2]: { readonly features: readonly unknown[] };
}): LayerCounts {
  return {
    levels: map.levels.features.length,
    buildings: map.buildings.features.length,
    areas: map.areas.features.length,
    places: map.places.features.length,
    paths: map.paths.features.length,
    connectors: map.connectors.features.length,
  };
}

/** The places of a public part, level by level and then by name. */
export function publicPlaces({
  levels,
  places,
}: Pick<CheckedWayfindingMap['map'], 'levels' | 'places'>): PublicPlace[] {
  const levelName = new Map(
    levels.features.map((level) => [level.properties.ref, level.properties.name]),
  );
  return places.features
    .map((place) => ({
      ref: place.properties.ref,
      name: place.properties.name,
      level: levelName.get(place.properties.level) ?? place.properties.level,
      levelRef: place.properties.level,
      code: place.properties.code ?? null,
      kind: place.properties.kind,
    }))
    .sort(
      (a, b) => a.level.localeCompare(b.level, 'en-AU') || a.name.localeCompare(b.name, 'en-AU'),
    );
}

/** The public part of a checked map, as the publish derives it, with what is left out. */
export function publicPreview(
  checked: CheckedWayfindingMap,
  reachability: readonly {
    readonly scope: 'map' | 'public';
    readonly profile: WayfindingCheckProfile;
    readonly places: number;
    readonly connected: number;
  }[],
): PublicPreview {
  const part = deriveWayfindingPublicMap(checked);
  const all = countsOf(checked.map);
  const shown = countsOf(part);
  const hidden = { ...all };
  for (const layer of WAYFINDING_V2_LAYERS) hidden[layer] = all[layer] - shown[layer];
  const places = publicPlaces(part);
  const reach = reachability
    .filter((report) => report.scope === 'public' && report.places > 0)
    .map(({ profile, places: served, connected }) => ({ profile, places: served, connected }));
  return { shown, hidden, places, reach, map: checked.map, part };
}

/** "12 places on 3 levels, 40 paths": the public part in one line. */
export function previewLine(preview: PublicPreview): string {
  return `${countLabel(preview.shown.places, 'place')} on ${countLabel(preview.shown.levels, 'level')}, ${countLabel(preview.shown.paths, 'path')}`;
}

/** What is left out as hidden, layer by layer, or an empty list when nothing is. */
export function hiddenLines(preview: PublicPreview): string[] {
  return WAYFINDING_V2_LAYERS.filter((layer) => preview.hidden[layer] > 0).map(
    (layer) => `${LAYER_LABELS[layer]}: ${String(preview.hidden[layer])} hidden`,
  );
}

/** "40 of 42 places reach each other": a profile's line of the reachability report. */
export function reachLine(reach: PublicReach): string {
  return reach.connected === reach.places
    ? `${PROFILE_LABELS[reach.profile]}: all ${countLabel(reach.places, 'place')} reach each other`
    : `${PROFILE_LABELS[reach.profile]}: ${String(reach.connected)} of ${countLabel(reach.places, 'place')} reach each other`;
}

/** "Room 1.01 (Level 1)": a place with its level, since names repeat across levels. */
export const placeLabel = (place: PublicPlace): string =>
  `${place.name}${place.code === null ? '' : ` ${place.code}`} (${place.level})`;

/**
 * ", Defibrillator (AED)" after a place that a person looks for in an emergency, or nothing. Also
 * where its name says the same: whoever saves or publishes it checks that it is really there.
 */
export const emergencyMark = (kind: WayfindingPlaceKindV2): string =>
  isWayfindingEmergencyKind(kind) ? `, ${WAYFINDING_EMERGENCY_NAMES[kind]}` : '';

/** Whether a change of use makes a place an emergency one, or stops it being the one it is. */
export const changesEmergencyKind = (
  from: WayfindingPlaceKindV2,
  to: WayfindingPlaceKindV2,
): boolean => from !== to && (isWayfindingEmergencyKind(from) || isWayfindingEmergencyKind(to));

/** An emergency place that visitors see now and would no longer find as one. */
export interface EmergencyPlaceLost {
  /** The place as visitors see it now. */
  readonly place: PublicPlace;
  /** What it is on the version, or null where visitors would not see it at all. */
  readonly now: WayfindingPlaceKindV2 | null;
}

/**
 * The emergency places of what visitors see now (`published`) that a version takes away, hides or
 * gives another use, whatever saves led to it: a room removed from a draft may be a defibrillator
 * on the visitors’ map.
 */
export function emergencyPlacesLost(
  places: readonly PublicPlace[],
  published: readonly PublicPlace[],
): EmergencyPlaceLost[] {
  const kinds = new Map(places.map(({ ref, kind }) => [wayfindingRefKey(ref), kind]));
  return published.flatMap((place) => {
    const now = kinds.get(wayfindingRefKey(place.ref)) ?? null;
    return isWayfindingEmergencyKind(place.kind) && now !== place.kind ? [{ place, now }] : [];
  });
}

/** `placeLabel`, with the reference too where another of `places` would read the same. */
export function placeLabeller(places: readonly PublicPlace[]): (place: PublicPlace) => string {
  const count = new Map<string, number>();
  for (const label of places.map(placeLabel)) count.set(label, (count.get(label) ?? 0) + 1);
  return (place) => {
    const label = placeLabel(place);
    return (count.get(label) ?? 0) > 1 ? `${label}, ${place.ref}` : label;
  };
}

/**
 * `placeLabeller` for a place that goes: told apart from what visitors see now, and from what comes
 * or is called otherwise on the version.
 */
export function lostPlaceLabeller(
  places: readonly PublicPlace[],
  published: readonly PublicPlace[],
): (place: PublicPlace) => string {
  const known = new Map(published.map((place) => [wayfindingRefKey(place.ref), placeLabel(place)]));
  return placeLabeller([
    ...published,
    ...places.filter((place) => known.get(wayfindingRefKey(place.ref)) !== placeLabel(place)),
  ]);
}

/** The one kiosk among the places visitors see: where the phone page starts when nothing says. */
export function onlyKiosk<P extends Pick<PublicPlace, 'kind'>>(places: readonly P[]): P | null {
  const [kiosk, another] = places.filter((place) => place.kind === 'kiosk');
  return another === undefined ? (kiosk ?? null) : null;
}

/** What a link with no starting place does: the phone page starts at the map's one kiosk, or asks. */
export function noStartLabel(places: readonly PublicPlace[]): string {
  const kiosk = onlyKiosk(places);
  return kiosk === null
    ? 'None: visitors choose where they are'
    : `None: visitors start at the kiosk, ${placeLabel(kiosk)}`;
}

/** A version's public part: the document a screen is given, and the places a member may name. */
export interface PublicPart {
  /** The public document, as a push stores it and a screen draws it. */
  readonly document: unknown;
  readonly places: readonly PublicPlace[];
}

/**
 * What the checker says of a stored document that it passes. The server stored only what its
 * checker passed, so a fault means the checker grew stricter since, and this throws: the publish
 * would refuse the version too (`check_failed`).
 */
export function passedCheck(
  value: unknown,
): Extract<ReturnType<typeof checkWayfindingMapV2>, { readonly ok: true }> {
  const result = checkWayfindingMapV2(value);
  if (!result.ok)
    throw new Error('This version no longer passes the map checker. Import the map again.');
  return result;
}

/**
 * The public part of a stored version's document, as the publish derives it. A hidden place is in
 * neither the document nor the places, so nothing the member sees or chooses can name one.
 */
export function publicPartOf(value: unknown): PublicPart {
  const result = passedCheck(value);
  return {
    document: deriveWayfindingPublicMap(result.checked),
    places: publicPreview(result.checked, result.reachability).places,
  };
}

/** What the browser's check of a version gives the pages: its preview and warnings. */
export interface CheckedHere {
  readonly preview: PublicPreview;
  readonly warnings: readonly MapFinding[];
}

/** The check of a stored document; a fault as `passedCheck` says it. */
export function checkStoredDocument(value: unknown): CheckedHere {
  const result = passedCheck(value);
  return {
    preview: publicPreview(result.checked, result.reachability),
    warnings: result.warnings.map(fromV2),
  };
}

/** A stored version as the place editor needs it: the map itself, and what the checker said. */
export interface EditingCheck {
  readonly checked: CheckedWayfindingMap;
  readonly warnings: readonly MapFinding[];
  readonly reachability: readonly WayfindingReachabilityV2[];
}

export const mapWarnings = (warnings: readonly WayfindingFindingV2<string>[]): MapFinding[] =>
  warnings.map(fromV2);

/** The check of a stored document that is to be edited; a fault as `passedCheck` says it. */
export function checkForEditing(value: unknown): EditingCheck {
  const result = passedCheck(value);
  const { checked, warnings, reachability } = result;
  return { checked, warnings: mapWarnings(warnings), reachability };
}

// ------------------------------------------------------------------------------- the import

/** One file a person picked, as its text. */
export interface PickedFile {
  readonly name: string;
  readonly text: string;
}

/** The checked map of what was picked, or why it cannot be imported. */
export type MapFileCheck =
  | {
      readonly ok: true;
      readonly checked: CheckedWayfindingMap;
      readonly warnings: readonly MapFinding[];
      readonly preview: PublicPreview;
    }
  | {
      readonly ok: false;
      readonly faults: readonly MapFinding[];
      readonly warnings: readonly MapFinding[];
    };

/** File name extensions the picker offers. */
export const MAP_FILE_ACCEPT = '.json,.geojson,application/json,application/geo+json';

/**
 * Whether files of these sizes, together, are larger than any map may be. A map downloaded as
 * GeoJSON is a little larger than its document (`toGeojson`), and the largest one must still
 * import again; the server measures the document itself.
 */
export function filesTooLarge(sizes: readonly number[]): boolean {
  return (
    sizes.reduce((sum, size) => sum + size, 0) >
    WAYFINDING_V2_LIMITS.maxDocumentBytes + WAYFINDING_V2_LIMITS.maxFeatures * LAYER_MEMBER_BYTES
  );
}

export const TOO_LARGE_MESSAGE = `The files are larger than ${String(WAYFINDING_V2_LIMITS.maxDocumentBytes / 1024 / 1024)} MiB together, more than any map may be. Export the map again without photos or other data it does not need.`;

export const READ_FAILED_MESSAGE =
  'The browser could not read the files. Check they are still where you chose them from, then choose them again.';

const fault = (message: string, where = WHOLE_MAP): MapFinding => ({
  key: `file:${where}:${message}`,
  where,
  feature: null,
  message,
  code: null,
});

const refused = (...faults: MapFinding[]): MapFileCheck => ({ ok: false, faults, warnings: [] });

/** The value of a file, or the finding that it is not JSON. */
function parsed(file: PickedFile): { ok: true; value: unknown } | { ok: false; fault: MapFinding } {
  try {
    return { ok: true, value: JSON.parse(file.text) as unknown };
  } catch {
    return {
      ok: false,
      fault: fault(
        'This file is not JSON. Export the map again as GeoJSON from the tool that made it.',
        file.name,
      ),
    };
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A checked format 2 value, as the list shows it. */
function checkV2(value: unknown): MapFileCheck {
  const result = checkWayfindingMapV2(value);
  const warnings = result.warnings.map(fromV2);
  if (!result.ok) return { ok: false, faults: result.faults.map(fromV2), warnings };
  return {
    ok: true,
    checked: result.checked,
    warnings,
    preview: publicPreview(result.checked, result.reachability),
  };
}

/**
 * A map in separate files for roads, places and areas (format 1, stage 1A) is imported no more:
 * no customer was ever given one (Michael, 24 and 25 December 2026). Its files are told what they
 * are and are not checked.
 */
const OLDER_KIND =
  'A map in separate files for roads, places and areas is of an older kind that can no longer be imported: ask TINNOX to convert it into one file.';

/** More than one file was chosen: a map is one, and the older kind was three. */
export const SEVERAL_FILES = `Choose one file: a map is a single file. ${OLDER_KIND}`;

/**
 * One file that is a bare collection of features. It may be a layer of the older kind, but as
 * well a map downloaded here that another tool saved again without its "format" member, or any
 * GeoJSON: so it is told first what is missing.
 */
export const NOT_A_WHOLE_MAP = `This file is not a whole map: a map’s file says "format": 2 beside its features. If another tool saved it, that line may have been lost. ${OLDER_KIND}`;

/**
 * Checks what a person picked: one format 2 file, or a map downloaded here as GeoJSON
 * (`wayfindingGeojson.ts`). An IMDF archive is not read here (`IMDF_NOT_YET`).
 */
export function checkPickedFiles(files: readonly PickedFile[]): MapFileCheck {
  if (files.length === 0) return refused(fault('Choose the map file to import.'));
  const archive = files.find((file) => /\.zip$/i.test(file.name));
  if (archive !== undefined) return refused(fault(IMDF_NOT_YET, archive.name));

  if (files.length === 1) {
    const [file] = files;
    if (file === undefined) return refused(fault('Choose the map file to import.'));
    const read = parsed(file);
    if (!read.ok) return refused(read.fault);
    if (isMapGeojson(read.value)) {
      const map = fromGeojson(read.value);
      if (map.ok) return checkV2(map.document);
      return refused(
        fault(
          `Feature ${String(map.at)} of this file does not say which layer of the map it belongs to: its property "layer" is one of ${WAYFINDING_V2_LAYERS.join(', ')}. Download the map again.`,
          file.name,
        ),
      );
    }
    if (isRecord(read.value) && read.value['type'] === 'FeatureCollection') {
      return refused(fault(NOT_A_WHOLE_MAP, file.name));
    }
    return checkV2(read.value);
  }
  return refused(fault(SEVERAL_FILES));
}

/** Why an IMDF archive is refused in this step (docs/wayfinding-plan.md section 5.5). */
export const IMDF_NOT_YET =
  'An IMDF archive cannot be imported here yet: IMDF has no paths, and a map needs them to give routes. Convert it to a format 2 map first, or ask TINNOX.';

// ------------------------------------------------------------------------------------ forms

/** The fields of a map as typed. */
export interface MapFieldsDraft {
  readonly name: string;
  readonly publicTitle: string;
  /** '' for no site. */
  readonly siteId: string;
}

export type MapFieldErrors = { readonly [K in keyof MapFieldsDraft]?: string };

export const EMPTY_MAP_FIELDS: MapFieldsDraft = { name: '', publicTitle: '', siteId: '' };

interface FieldWords {
  /** Said for an empty field. */
  readonly empty: string;
  /** The field's name at the start of a sentence: "The name". */
  readonly what: string;
  readonly max: number;
}

/** What is wrong with a typed label, in a sentence, or undefined when nothing is. */
function messageOf(result: z.ZodSafeParseResult<string>, words: FieldWords): string | undefined {
  if (result.success) return undefined;
  const issue = result.error.issues[0];
  if (issue === undefined || issue.code === 'too_small') return words.empty;
  if (issue.code === 'too_big') {
    return `${words.what} can be at most ${String(words.max)} characters.`;
  }
  // The label rules' own words: "name must not contain control characters".
  return `${words.what} must be one line of plain text.`;
}

/** What is wrong with each field, judged as the API judges it; empty when nothing is. */
export function mapFieldErrors(fields: MapFieldsDraft): MapFieldErrors {
  const errors: { -readonly [K in keyof MapFieldsDraft]?: string } = {};
  const name = messageOf(WayfindingMapNameSchema.safeParse(fields.name), {
    empty: 'Enter a name.',
    what: 'The name',
    max: WAYFINDING_MAP_NAME_MAX_LENGTH,
  });
  const title = messageOf(WayfindingPublicTitleSchema.safeParse(fields.publicTitle), {
    empty: 'Enter the title visitors see.',
    what: 'The public title',
    max: WAYFINDING_PUBLIC_TITLE_MAX_LENGTH,
  });
  if (name !== undefined) errors.name = name;
  if (title !== undefined) errors.publicTitle = title;
  return errors;
}

/** What is wrong with a link's label, or undefined. */
export function linkLabelError(label: string): string | undefined {
  return messageOf(WayfindingLinkLabelSchema.safeParse(label), {
    empty: 'Enter where the code will be shown.',
    what: 'The label',
    max: WAYFINDING_LINK_LABEL_MAX_LENGTH,
  });
}

/** The server's field details, by field: its words go to the fields they name. */
export function mapErrorsFromApi(details: readonly ApiErrorDetail[]): MapFieldErrors {
  const errors: { -readonly [K in keyof MapFieldsDraft]?: string } = {};
  for (const detail of details) {
    if (detail.path === 'name' || detail.path === 'publicTitle' || detail.path === 'siteId') {
      errors[detail.path] ??= detail.message;
    }
  }
  return errors;
}
