/**
 * The place editor of a wayfinding map (docs/wayfinding-plan.md, step 5.1 and section 14.43): the
 * pure part. No DOM and no React.
 *
 * A draft is a list of edits (`WayfindingDrawingEdit`), each one thing of one place or room by
 * reference, one place removed or one added whole (changes before it is saved go into that edit),
 * held by the page until it is saved as a new version. So a change is undone by leaving its edit
 * out, and the same edits can be put on a newer version of the map when somebody saved one
 * meanwhile. What a map may be is the checker's to say, through `applyWayfindingPlaceEdits`; this
 * module finds, shows and describes.
 *
 * Every name here is the map's own text, a hidden place's too: shown as text, never logged and
 * never in an address.
 */
import {
  isWayfindingAreaEdit,
  isWayfindingEmergencyKind,
  WAYFINDING_EMERGENCY_NAMES,
  WayfindingAreaEditSchema,
  wayfindingPlaceNameKey,
  wayfindingRefKey,
  type WayfindingAppDto,
  type WayfindingAreaAdd,
  type WayfindingAreaChange,
  type WayfindingAreaEdit,
  type WayfindingAreaKindV2,
  type WayfindingAudience,
  type WayfindingCategoryV2,
  type WayfindingCoordinate,
  type WayfindingDrawingEdit,
  type WayfindingLinkDto,
  type WayfindingPlaceAdd,
  type WayfindingPlaceEdit,
  type WayfindingPlaceEditKind,
  type WayfindingPlaceKindV2,
  type WayfindingPlaceThing,
  type WayfindingRoomKind,
  type WayfindingVersionDto,
} from '@tinnox/contracts';
import { wayfindingScreenShops } from '@tinnox/app-render';
import {
  applyWayfindingPlaceEdits,
  buildWayfindingGraphV2,
  inPolygon,
  newWayfindingArea,
  WAYFINDING_NOT_A_SHOP,
  WAYFINDING_SCREEN_KIND_ORDER,
  wayfindingAreaKey,
  wayfindingDoorsV2,
  wayfindingFullMap,
  wayfindingMapMetres,
  type WayfindingMapPoint,
  wayfindingOnLevel,
  wayfindingOutlineFacts,
  wayfindingReachV2,
  wayfindingRectangleOf,
  wayfindingRoomFixed,
  wayfindingRoomLeft,
  wayfindingRoomsAfter,
  wayfindingSameOutline,
  type CheckedWayfindingMap,
  type WayfindingCheckProfile,
  type WayfindingPlaceEditRefusal,
  type WayfindingProfileV2,
  type WayfindingRoomFollows,
} from '@tinnox/domain';
import { formatTimestamp } from './format.ts';
import {
  changesEmergencyKind,
  checkForEditing,
  emergencyMark,
  mapWarnings,
  onlyKiosk,
  roomsFollowing,
  type EditingCheck,
  type MapFinding,
} from './wayfinding.ts';
import { CATEGORY_LABELS } from './wayfindingApps.ts';

// ------------------------------------------------------------------------------------ words

/** What a person reads for each kind of place. */
export const PLACE_KIND_LABELS: { readonly [K in WayfindingPlaceKindV2]: string } = {
  room: 'Room',
  shop: 'Shop',
  food: 'Food',
  cafe: 'Café',
  entrance: 'Entrance',
  information: 'Information',
  toilet: 'Toilet',
  accessible_toilet: 'Accessible toilet',
  lift: 'Lift',
  stairs: 'Stairs',
  escalator: 'Escalator',
  atm: 'Cash machine',
  library: 'Library',
  office: 'Office',
  kiosk: 'Kiosk',
  first_aid: 'First aid',
  aed: 'Defibrillator',
  assembly_point: 'Assembly point',
  parking: 'Parking',
  accessible_parking: 'Accessible parking',
  gate: 'Gate',
  dock: 'Dock',
  weighbridge: 'Weighbridge',
};

/** What a person reads for each kind of area. */
export const AREA_KIND_LABELS: { readonly [K in WayfindingAreaKindV2]: string } = {
  room: 'Room',
  shop: 'Shop',
  corridor: 'Corridor',
  lobby: 'Lobby',
  toilet: 'Toilet',
  stairs: 'Stairs',
  lift: 'Lift',
  escalator: 'Escalator',
  building: 'Building',
  yard: 'Yard',
  parking: 'Parking',
  other: 'Other',
};

export const AUDIENCE_LABELS: { readonly [A in WayfindingAudience]: string } = {
  public: 'Visitors',
  hidden: 'Hidden',
};

const EDIT_LABELS: { readonly [K in WayfindingPlaceEditKind]: string } = {
  name: 'Name',
  kind: 'Kind',
  code: 'Code',
  hours: 'Opening hours',
  audience: 'Who sees it',
  position: 'Position',
  add: 'New place',
  remove: 'Remove this place',
};

const NONE = 'none';

/** What a place is called while its name is empty. */
export const placeTitle = (name: string): string => (name.trim() === '' ? 'No name' : name);

// --------------------------------------------------------------------------------- the map

/** A version as the editor has it open. */
export interface OpenedVersion {
  readonly version: WayfindingVersionDto;
  /**
   * How many versions the map had when this was read. The save names it, and is refused when
   * another version came since (409 `stale`).
   */
  readonly versionsSeen: number;
  readonly check: EditingCheck;
}

/** A place as the form, the list and the picture show it. */
export interface PlaceRow {
  readonly ref: string;
  readonly name: string;
  readonly kind: WayfindingPlaceKindV2;
  readonly code: string | null;
  readonly hours: string | null;
  readonly category: WayfindingCategoryV2 | null;
  /** A removal also replaces a colleague's change to the logo. */
  readonly logo?: string;
  readonly audience: WayfindingAudience;
  readonly position: WayfindingCoordinate;
  readonly levelRef: string;
  /** The level's name. */
  readonly level: string;
  /** The draft adds it: no version holds it yet. */
  readonly added?: true;
}

/** Reads a stored version's document for editing. Throws for one the checker no longer passes. */
export function openVersion(
  version: WayfindingVersionDto,
  versionsSeen: number,
  document: unknown,
): OpenedVersion {
  return { version, versionsSeen, check: checkForEditing(document) };
}

/**
 * The versions an edit may start from, newest first (the order of the list), and the one it
 * starts from unless the member chooses: a draft newer than what visitors see, else what visitors
 * see, else the newest there is. A published version that is not the newest was published after
 * the others were judged worse, so an earlier one is never chosen over it.
 *
 * With nothing published now (a map withdrawn), the version visitors saw last stands for what
 * they see: the earlier one published last, by `publishedAt`, which the list gives as the last
 * publish of each. An older draft is then not what a change starts from, and is not offered: a
 * save from it would drop what the versions after it changed, and a publish with nothing to
 * compare with could not say so.
 */
export function startingVersions(versions: readonly WayfindingVersionDto[]): {
  readonly start: WayfindingVersionDto | null;
  readonly choices: readonly WayfindingVersionDto[];
} {
  const publishedLast = (at: number): number =>
    versions[at]?.status === 'earlier' ? Date.parse(versions[at].publishedAt ?? '') || 0 : -1;
  const published = versions.findIndex((version) => version.status === 'published');
  // What visitors see, or saw last: of two published at one time, the newer import.
  const seen =
    published !== -1
      ? published
      : versions.reduce((last, _, at) => (publishedLast(at) > publishedLast(last) ? at : last), -1);
  const draft = versions.findIndex((version) => version.status === 'draft');
  const waiting = draft !== -1 && (seen === -1 || draft < seen) ? draft : -1;
  const choices = [waiting, seen].flatMap((at) => versions[at] ?? []);
  const start = choices[0] ?? versions[0] ?? null;
  return { start, choices: choices.length === 0 && start !== null ? [start] : choices };
}

const VERSION_CHOICES: { readonly [S in WayfindingVersionDto['status']]: string } = {
  draft: 'The draft',
  published: 'What visitors see now',
  earlier: 'An earlier version',
};

export const versionLabel = (version: WayfindingVersionDto): string =>
  `${VERSION_CHOICES[version.status]}, imported ${formatTimestamp(version.importedAt)}`;

/** The rows of each document asked for: the editor asks at every key, and a map may hold thousands. */
const ROWS = new WeakMap<CheckedWayfindingMap['map'], readonly PlaceRow[]>();

/** Every place of the map, by its level's order and then by name. Sorted once for a document. */
export function placeRows(map: CheckedWayfindingMap['map']): readonly PlaceRow[] {
  let rows = ROWS.get(map);
  if (rows === undefined) {
    rows = sortedRows(map);
    ROWS.set(map, rows);
  }
  return rows;
}

function sortedRows(map: CheckedWayfindingMap['map']): PlaceRow[] {
  const levels = new Map(
    map.levels.features.map(({ properties }) => [properties.ref, properties] as const),
  );
  const ordinal = (row: PlaceRow) => levels.get(row.levelRef)?.ordinal ?? 0;
  return map.places.features
    .map(({ geometry, properties }): PlaceRow => {
      const [lon, lat] = geometry.coordinates;
      return {
        ref: properties.ref,
        name: properties.name,
        kind: properties.kind,
        code: properties.code ?? null,
        hours: properties.hours ?? null,
        category: properties.category ?? null,
        logo: properties.logo,
        audience: properties.audience,
        position: [lon, lat],
        levelRef: properties.level,
        level: levels.get(properties.level)?.name ?? properties.level,
      };
    })
    .sort(
      (a, b) =>
        ordinal(a) - ordinal(b) ||
        a.level.localeCompare(b.level, 'en-AU') ||
        a.name.localeCompare(b.name, 'en-AU'),
    );
}

/** The places whose name, code, level and kind together hold every word of `query`. */
export function findPlaces(rows: readonly PlaceRow[], query: string): readonly PlaceRow[] {
  const words = query.toLocaleLowerCase('en-AU').split(/\s+/).filter(Boolean);
  if (words.length === 0) return rows;
  return rows.filter((row) => {
    const text = [row.name, row.code ?? '', row.level, PLACE_KIND_LABELS[row.kind]]
      .join(' ')
      .toLocaleLowerCase('en-AU');
    return words.every((word) => text.includes(word));
  });
}

/**
 * The name of a place, told apart from another of `rows` on its level that has it too: by its
 * code, and by its category where that leaves one the same. Never by its reference, which says
 * nothing.
 */
function nameApart(row: PlaceRow, rows: readonly PlaceRow[]): string {
  const [key, name] = [wayfindingRefKey(row.ref), wayfindingPlaceNameKey(row.name)];
  const twins = rows.filter(
    (other) =>
      other.levelRef === row.levelRef &&
      wayfindingPlaceNameKey(other.name) === name &&
      wayfindingRefKey(other.ref) !== key,
  );
  const byCode = row.code !== null && twins.some(({ code }) => code !== row.code);
  const same = byCode ? twins.filter(({ code }) => code === row.code) : twins;
  const byCategory = same.some(({ category }) => category !== row.category);
  return `${row.name}${byCode ? ` ${String(row.code)}` : ''}${
    byCategory && row.category !== null ? `, ${CATEGORY_LABELS[row.category]}` : ''
  }`;
}

// ------------------------------------------------------------------------------- the edits

type Edits = readonly WayfindingDrawingEdit[];

/** One thing of one place or room: what two edits may not both set. */
export const editKey = ({ edit, ref }: Pick<WayfindingDrawingEdit, 'edit' | 'ref'>): string =>
  `${edit}:${wayfindingRefKey(ref)}`;

/** The value as the map would store it, to compare by. */
function stored(value: WayfindingPlaceAdd['to'][WayfindingPlaceThing]): string {
  return value === null ? '' : typeof value === 'string' ? value.trim() : value.join(',');
}

const rowOf = (rows: readonly PlaceRow[], ref: string): PlaceRow | undefined =>
  rows.find((row) => wayfindingRefKey(row.ref) === wayfindingRefKey(ref));

/** The values a place is added with, as its row will hold them. */
const rowValues = ({ level, ...values }: WayfindingPlaceAdd['to']) => ({
  ...values,
  levelRef: level,
});

/** Whether the map holds already what the edit sets. */
function isHeld(row: PlaceRow | undefined, edit: WayfindingPlaceEdit): boolean {
  if (edit.edit === 'remove') return row === undefined;
  if (row === undefined) return false;
  if (edit.edit !== 'add') return stored(row[edit.edit]) === stored(edit.to);
  const values = rowValues(edit.to);
  return (Object.keys(values) as (keyof typeof values)[]).every(
    (thing) => stored(row[thing]) === stored(values[thing]),
  );
}

/** A file import may have dropped a place that a link, screen or closure still names. */
export const newPlaceRef = (): string => `place-${crypto.randomUUID()}`;

/** The edit that adds a place there: hidden and with no name until the member says otherwise. */
export const newPlaceEdit = (
  level: string,
  position: WayfindingCoordinate,
): WayfindingPlaceAdd => ({
  edit: 'add',
  ref: newPlaceRef(),
  to: {
    level,
    position,
    kind: 'room',
    name: '',
    code: null,
    hours: null,
    audience: 'hidden',
    category: null,
  },
});

/** Where the button puts a new place: at a place of the level, or on one of its paths. */
export interface NewPlaceStart {
  readonly at: PlaceRow | 'path';
  readonly position: WayfindingCoordinate;
}

/**
 * Where a place can start without a pointer: where the `chosen` one stands, else on a path of the
 * level, one visitors use first. A path may leave the outline of its level, and a place may not:
 * `picture` when no point of a path is inside it. Null for a level with no path, where no place
 * can stand.
 */
export function newPlaceStart(
  map: CheckedWayfindingMap['map'],
  levelRef: string,
  chosen: PlaceRow | null,
): NewPlaceStart | 'picture' | null {
  const paths = map.paths.features.filter(({ properties }) => properties.level === levelRef);
  if (paths.length === 0) return null;
  const onLevel = wayfindingOnLevel(map, levelRef);
  if (chosen?.levelRef === levelRef && onLevel(chosen.position)) {
    return { at: chosen, position: chosen.position };
  }
  for (const audience of ['public', 'hidden'] as const) {
    for (const { geometry, properties } of paths) {
      const point =
        properties.audience === audience ? geometry.coordinates.find(onLevel) : undefined;
      if (point !== undefined) return { at: 'path', position: [point[0], point[1]] };
    }
  }
  return 'picture';
}

/** The draft's edit that adds this place, when the place is not saved yet. */
export const addOf = (edits: Edits, ref: string | null): WayfindingPlaceAdd | null =>
  edits.find(
    (edit): edit is WayfindingPlaceAdd =>
      edit.edit === 'add' && ref !== null && wayfindingRefKey(edit.ref) === wayfindingRefKey(ref),
  ) ?? null;

/**
 * `edits` with `edit` in place of the one that set the same thing. An edit back to what the map
 * holds, letter for letter, is no edit: a space typed at the end of a name still is one. A place
 * that is not saved yet is added with the value instead, so that it stays one change. One that the
 * map holds as it was added (saved, and the answer lost) is a place like any other from then on.
 */
export function withEdit(
  rows: readonly PlaceRow[],
  edits: Edits,
  edit: WayfindingPlaceEdit,
): Edits {
  const add = addOf(edits, edit.ref);
  if (edit.edit === 'remove') {
    // Undo restores the opened version, never a name or move the removal superseded.
    const key = wayfindingRefKey(edit.ref);
    const its = edits.filter(
      (other) => !isWayfindingAreaEdit(other) && wayfindingRefKey(other.ref) === key,
    );
    const rest = withoutEdits(edits, new Set(its.map(editKey)));
    return add !== null && rowOf(rows, edit.ref) === undefined ? rest : [...rest, edit];
  }
  if (add !== null && isHeld(rowOf(rows, add.ref), add)) {
    return withEdit(
      rows,
      edits.filter((other) => other !== add),
      edit,
    );
  }
  if (add !== null || edit.edit === 'add') {
    // A kind no place is added with is the checker's to refuse, like every other value.
    const next = (
      edit.edit === 'add' ? edit : { ...add, to: { ...add?.to, [edit.edit]: edit.to } }
    ) as WayfindingPlaceAdd;
    return add === null ? [...edits, next] : edits.with(edits.indexOf(add), next);
  }
  const key = editKey(edit);
  const now = rowOf(rows, edit.ref)?.[edit.edit];
  const same =
    now !== undefined &&
    (Array.isArray(edit.to) ? stored(now) === stored(edit.to) : now === edit.to);
  const at = edits.findIndex((other) => editKey(other) === key);
  if (same) return withoutEdits(edits, new Set([key]));
  return at === -1 ? [...edits, edit] : edits.with(at, edit);
}

/**
 * `edits` without those named, without a room name that was cleared for one of them, and without
 * what they say of a room that is added no more. A hide of that room stays: it goes by its own undo
 * alone, since a save whose answer was lost may have shown the room.
 */
export const withoutEdits = (edits: Edits, keys: ReadonlySet<string>): Edits =>
  edits.filter((edit) => {
    if (keys.has(editKey(edit))) return false;
    if (!isWayfindingAreaEdit(edit) || edit.edit === 'area_add') return true;
    if (keys.has(editKey({ edit: 'area_add', ref: edit.ref }))) return hidesRoom(edit);
    return (
      edit.undoneWith === null || !keys.has(editKey({ edit: 'audience', ref: edit.undoneWith }))
    );
  });

/**
 * The edits that would change the map: those it does not already hold. What it holds of a room is
 * a change all the same where the room would follow its place away from it.
 */
export function pendingEdits(checked: CheckedWayfindingMap, edits: Edits): Edits {
  const rows = placeRows(checked.map);
  const left = edits.filter(
    (edit) => isWayfindingAreaEdit(edit) || !isHeld(rowOf(rows, edit.ref), edit),
  );
  let followed: Areas | null = null;
  const areas = withAdded(checked.map.areas, edits);
  return left.filter((edit) => {
    if (!isWayfindingAreaEdit(edit)) return true;
    const room = areaOf(edit.edit === 'area_add' ? checked.map.areas : areas, edit.ref);
    if (room === undefined || !holds(room, edit)) return true;
    if (edit.edit === 'area_add' || edit.edit === 'area_outline') return false;
    followed ??= roomsFollowed(checked, left);
    const now = areaOf(followed, edit.ref);
    return now !== undefined && !holds(now, edit);
  });
}

/**
 * `edits` without a choice to show a room that changes nothing now: once the place it was made for
 * is as it was, it would come back unseen with that place's next change. A hide may come back.
 */
export function settledEdits(checked: CheckedWayfindingMap, edits: Edits): Edits {
  if (!edits.some(({ edit }) => edit === 'area_audience')) return edits;
  const live = new Set(pendingEdits(checked, edits));
  return edits.filter(
    (edit) => edit.edit !== 'area_audience' || edit.to === 'hidden' || live.has(edit),
  );
}

// ------------------------------------------------------------------------------- the rooms

type Area = WayfindingRoomFollows['room'];
type Areas = CheckedWayfindingMap['map']['areas'];

const areaOf = ({ features }: Areas, ref: string): Area | undefined =>
  features.find(({ properties }) => wayfindingRefKey(properties.ref) === wayfindingRefKey(ref));

const sameRef = (one: { readonly ref: string }, ref: string): boolean =>
  wayfindingRefKey(one.ref) === wayfindingRefKey(ref);

function holds({ properties, geometry }: Area, edit: WayfindingAreaEdit): boolean {
  if (edit.edit === 'area_name') return stored(edit.to) === stored(properties.name);
  if (edit.edit === 'area_audience') return edit.to === properties.audience;
  const [outline, level, kind] =
    edit.edit === 'area_outline'
      ? [edit.to, properties.level, properties.kind]
      : [edit.to.outline, edit.to.level, edit.to.kind];
  return (
    level === properties.level &&
    kind === properties.kind &&
    wayfindingSameOutline([outline], geometry.coordinates)
  );
}

/** What a draft says of a room that is there, or that it adds. */
const isRoomChange = (edit: WayfindingDrawingEdit): edit is WayfindingAreaChange =>
  isWayfindingAreaEdit(edit) && edit.edit !== 'area_add';

const isRoomAdd = (edit: WayfindingDrawingEdit): edit is WayfindingAreaAdd =>
  edit.edit === 'area_add';

/** The areas of a version with those that the draft adds: hidden and with no name. */
function withAdded(areas: Areas, edits: Edits): Areas {
  const added = edits
    .filter(isRoomAdd)
    .filter(({ ref }) => areaOf(areas, ref) === undefined)
    .map(newWayfindingArea);
  return added.length === 0 ? areas : { ...areas, features: [...areas.features, ...added] };
}

/** The rooms as they follow the places of a draft, without what it says of the rooms themselves. */
const roomsFollowed = (checked: CheckedWayfindingMap, edits: Edits): Areas =>
  withAdded(
    wayfindingRoomsAfter(
      checked,
      edits.filter((edit) => !isWayfindingAreaEdit(edit)),
    ).areas,
    edits,
  );

/** What an edit may set of a room. */
export interface RoomValues {
  readonly name: string | null;
  readonly audience: WayfindingAudience;
}

/** What the draft says of a room: by an edit of its own, else as the room follows its place. */
export function roomValues(
  checked: CheckedWayfindingMap,
  edits: Edits,
  ref: string,
): RoomValues | null {
  const room = areaOf(roomsFollowed(checked, edits), ref);
  if (room === undefined) return null;
  let { name, audience } = room.properties;
  for (const edit of edits) {
    if (!isWayfindingAreaEdit(edit) || wayfindingRefKey(edit.ref) !== wayfindingRefKey(ref)) {
      continue;
    }
    if (edit.edit === 'area_name') name = edit.to;
    if (edit.edit === 'area_audience') audience = edit.to;
  }
  return { name, audience };
}

/** Whether a change of this room is refused as it is: "Before you save" says why. */
export function roomWaits(checked: CheckedWayfindingMap, edits: Edits, ref: string): boolean {
  if (!edits.some(isWayfindingAreaEdit)) return false;
  const pending = pendingEdits(checked, edits);
  return wayfindingRoomsAfter(checked, pending).refusals.some(({ index }) => {
    const edit = index === null ? undefined : pending[index];
    return (
      edit !== undefined &&
      isWayfindingAreaEdit(edit) &&
      wayfindingRefKey(edit.ref) === wayfindingRefKey(ref)
    );
  });
}

/**
 * `edits` on a version that a save whose answer was lost may have made. A room that is there all
 * that they say of it is not changed any more. Of one that is not, every change stays as it was
 * made: they are put on, or wait, together. A hide and a name taken away stay in any case, as
 * changes of the room as it is there: the version may be another member's, and what they take from
 * visitors must not come back unsaid when an older one is opened.
 */
export function onFoundSave(checked: CheckedWayfindingMap, edits: Edits): Edits {
  const left = new Set(
    pendingEdits(checked, edits)
      .filter(isWayfindingAreaEdit)
      .map(({ ref }) => wayfindingRefKey(ref)),
  );
  return edits.flatMap((edit) => {
    if (!isWayfindingAreaEdit(edit) || left.has(wayfindingRefKey(edit.ref))) return [edit];
    const room = areaOf(checked.map.areas, edit.ref);
    return room !== undefined && (hidesRoom(edit) || edit.to === null)
      ? [{ ...edit, was: wayfindingAreaKey(room) }]
      : [];
  });
}

/** The places that the draft takes off the visitors' map. */
function placesOff(checked: CheckedWayfindingMap, edits: Edits): string[] {
  const left = new Map(
    editedRows(checked.map, edits).map((row) => [wayfindingRefKey(row.ref), row.audience]),
  );
  return placeRows(checked.map).flatMap(({ ref, audience }) =>
    audience === 'public' && left.get(wayfindingRefKey(ref)) !== 'public' ? [ref] : [],
  );
}

/**
 * `edits` with a room set to these values, chosen on the map as it is now and knowing which places
 * the draft takes off the visitors' map. What the room has without an edit is no edit, but one that
 * the member made before stays: it holds when the place no longer asks for the same.
 * `undoneWith` is the place that its name is cleared for.
 */
export function withRoom(
  checked: CheckedWayfindingMap,
  edits: Edits,
  ref: string,
  to: RoomValues,
  undoneWith: string | null = null,
): Edits {
  const [room, followed] = [withAdded(checked.map.areas, edits), roomsFollowed(checked, edits)].map(
    (areas) => areaOf(areas, ref),
  );
  if (room === undefined || followed === undefined) return edits;
  const its = {
    ref: room.properties.ref,
    was: wayfindingAreaKey(room),
    despite: placesOff(checked, edits),
  };
  const next = [
    { edit: 'area_name', to: to.name, ...its, undoneWith },
    { edit: 'area_audience', to: to.audience, ...its, undoneWith: null },
  ].flatMap((edit): WayfindingAreaChange[] => {
    // The name as the map would keep it. One it cannot have is refused under "Before you save".
    const one = (WayfindingAreaEditSchema.safeParse(edit).data ?? edit) as WayfindingAreaChange;
    const had = edits.filter(isRoomChange).find((other) => editKey(other) === editKey(one));
    // A hide, or a name taken away, is the member's own also where they chose otherwise just before.
    // A hide is undone by itself alone, never with a place.
    const hides = hidesRoom(one);
    const again = had?.to === one.to || hides || one.to === null ? had : undefined;
    if (holds(followed, one) && again === undefined) return [];
    return [{ ...one, undoneWith: hides ? null : (undoneWith ?? again?.undoneWith ?? null) }];
  });
  const keys = new Set(
    ['area_name', 'area_audience'].map((edit) => editKey({ edit, ref } as WayfindingAreaEdit)),
  );
  return [...edits.filter((edit) => !keys.has(editKey(edit))), ...next];
}

/** `edits` with what they say of a room chosen again, on the map as it is now. */
export function withRoomAgain(checked: CheckedWayfindingMap, edits: Edits, ref: string): Edits {
  const values = roomValues(checked, edits, ref);
  if (values === null) return edits;
  const add = edits.filter(isRoomAdd).find((edit) => sameRef(edit, ref));
  let next = edits;
  const saved = areaOf(checked.map.areas, ref);
  if (saved !== undefined) {
    // One that is there already is added no more: what is left of it is the outline.
    const outline =
      edits.find((edit) => edit.edit === 'area_outline' && sameRef(edit, ref)) ?? add ?? null;
    next = edits.filter((edit) => edit !== add);
    if (outline?.edit === 'area_outline') {
      // On another version the choice was about the room there, and of no place that goes.
      const despite = outline.was === wayfindingAreaKey(saved) ? placesOff(checked, edits) : [];
      next = withOutline(checked, next, ref, outline.to).map((edit) =>
        edit.edit === 'area_outline' && sameRef(edit, ref) ? { ...edit, despite } : edit,
      );
    }
    if (outline?.edit === 'area_add') next = withOutline(checked, next, ref, outline.to.outline);
  }
  return withRoom(checked, next, ref, values);
}

// ---------------------------------------------------------------------------- the outlines

type Outline = WayfindingAreaAdd['to']['outline'];

/** The edit that draws a room: hidden and with no name until the member says otherwise. */
export const newRoomEdit = (
  // Made once and kept: after a save whose answer was lost, the room is known by it.
  ref: string,
  level: string,
  kind: WayfindingRoomKind,
  outline: Outline,
): WayfindingAreaAdd => ({
  edit: 'area_add',
  ref,
  to: { level, kind, outline },
});

/**
 * `edits` with a room drawn so. One that is not saved yet is added with the outline instead, and
 * what else the draft says of it is said of the room as it is then.
 */
export function withOutline(
  checked: CheckedWayfindingMap,
  edits: Edits,
  ref: string,
  outline: Outline,
): Edits {
  const saved = areaOf(checked.map.areas, ref);
  if (saved === undefined) {
    const add = edits.filter(isRoomAdd).find((edit) => sameRef(edit, ref));
    if (add === undefined) return edits;
    const next: WayfindingAreaAdd = { ...add, to: { ...add.to, outline } };
    const [old, was] = [add, next].map((one) => wayfindingAreaKey(newWayfindingArea(one)));
    return edits.map((edit) =>
      edit === add
        ? next
        : isRoomChange(edit) && sameRef(edit, ref) && edit.was === old
          ? { ...edit, was: was ?? edit.was }
          : edit,
    );
  }
  const edit: WayfindingAreaChange = {
    edit: 'area_outline',
    ref: saved.properties.ref,
    to: outline,
    was: wayfindingAreaKey(saved),
    despite: [],
    undoneWith: null,
  };
  const at = edits.findIndex((other) => editKey(other) === editKey(edit));
  if (holds(saved, edit)) return edits.filter((_, n) => n !== at);
  return at === -1 ? [...edits, edit] : edits.with(at, edit);
}

/**
 * `edits` put on this version. A room that the draft adds may have been drawn again on a version that
 * had it, where a save whose answer was lost had made it: where it is missing it is added so, since
 * a new room has one outline.
 */
export const onVersion = (checked: CheckedWayfindingMap, edits: Edits): Edits =>
  edits.filter(isRoomAdd).reduce((all, { ref }) => {
    const drawn = all.find((edit) => edit.edit === 'area_outline' && sameRef(edit, ref));
    return drawn?.edit !== 'area_outline' || areaOf(checked.map.areas, ref) !== undefined
      ? all
      : withOutline(
          checked,
          all.filter((edit) => edit !== drawn),
          ref,
          drawn.to,
        );
  }, edits);

/** The areas as the draft draws them, one with a change that waits too. Names are as they were. */
export function draftAreas(areas: Areas, edits: Edits): Areas {
  const drawn = new Map(
    edits.flatMap((edit) =>
      edit.edit === 'area_outline' ? [[wayfindingRefKey(edit.ref), edit.to] as const] : [],
    ),
  );
  const all = withAdded(areas, edits);
  if (drawn.size === 0) return all;
  return {
    ...all,
    features: all.features.map((area) => {
      const outline = drawn.get(wayfindingRefKey(area.properties.ref));
      return outline === undefined
        ? area
        : { ...area, geometry: { type: 'Polygon', coordinates: [outline] } };
    }),
  };
}

/** What is wrong with the outline that `next` gives a room, each in a sentence. */
export interface OutlineCheck {
  readonly refusals: readonly string[];
  /** What the map can still hold with it. */
  readonly left: ReturnType<typeof wayfindingRoomLeft>;
}

/** Judges what the member has drawn, at once: the rest of the check follows when it is taken. */
export function checkOutline(
  checked: CheckedWayfindingMap,
  next: Edits,
  ref: string,
): OutlineCheck {
  const pending = pendingEdits(checked, next);
  const { refusals, map } = wayfindingRoomsAfter(checked, pending);
  const full = wayfindingFullMap(map);
  const its = refusals.filter(({ index, code, rooms }) => {
    if (code === 'areas_cross') return rooms?.some((one) => sameRef({ ref: one }, ref)) === true;
    // Asked about under "Before you save", once the draft has the outline.
    if (code === 'area_disagrees') return false;
    const edit = index === null ? undefined : pending[index];
    return (edit?.edit === 'area_add' || edit?.edit === 'area_outline') && sameRef(edit, ref);
  });
  return {
    refusals: [...its.map(({ message }) => message), ...(full === null ? [] : [full])],
    left: wayfindingRoomLeft(map),
  };
}

/** Names a list holds before it says how many more there are. */
const LISTED_NAMES = 6;

/**
 * What the outline that `next` gives a room, against `edits` without it, changes for others: a
 * sentence each. Worked out in the worker, since a large map takes long.
 */
export function outlineNotes(
  { check: { checked } }: OpenedVersion,
  edits: Edits,
  next: Edits,
  ref: string,
): readonly string[] {
  const pending = pendingEdits(checked, next);
  const { map: after, refusals } = wayfindingRoomsAfter(checked, pending);
  const before = wayfindingRoomsAfter(checked, pendingEdits(checked, edits)).map;
  const facts = wayfindingOutlineFacts(before, after, ref);
  const room = areaOf(after.areas, ref);
  if (facts === null || room === undefined) return [];
  const level = after.levels.features.find(
    ({ properties }) => properties.ref === room.properties.level,
  );
  const rows = editedRows(checked.map, next);
  const quoted = (
    list: readonly { readonly properties: { readonly ref: string; readonly name: string } }[],
  ) => {
    const names = list.slice(0, LISTED_NAMES).map(({ properties: { ref, name } }) => {
      const row = rowOf(rows, ref);
      return `“${row === undefined ? name : nameApart(row, rows)}”`;
    });
    const more = list.length - names.length;
    return `${names.join(', ')}${more > 0 ? ` and ${String(more)} more` : ''}`;
  };
  const the = ({ properties: { kind, name } }: Area) =>
    `the ${AREA_KIND_LABELS[kind].toLowerCase()} ${name === null ? 'with no name' : `“${name}”`}`;
  // It can be applied, and then the draft waits.
  const notes = refusals.flatMap(({ index, code, message }) => {
    const edit = index === null ? undefined : pending[index];
    return code === 'area_disagrees' && edit !== undefined && sameRef(edit, ref) ? [message] : [];
  });
  /** One that visitors see already may be hidden in the draft only while it waits. */
  const unseen = (areaOf(before.areas, ref) ?? room).properties.audience === 'hidden';
  for (const { area, how, refused } of facts.overlaps) {
    if (refused) continue;
    notes.push(
      {
        cuts: `It covers a part of ${the(area)}.`,
        same: `It has the same outline as ${the(area)}.`,
        inside: `It stands inside ${the(area)}.`,
        around: `It goes all round ${the(area)}.`,
      }[how],
    );
  }
  if (facts.gained.length > 0)
    notes.push(`Places that would then stand in it: ${quoted(facts.gained)}.`);
  if (facts.lost.length > 0) {
    notes.push(
      `Places that would no longer stand in it: ${quoted(facts.lost)}. They stay where they are.`,
    );
  }
  // Until then the room follows its places by the outline it has now.
  const later = `Once this is saved${unseen ? ' and visitors see the room' : ''}, hiding one of these places would`;
  if (facts.hides.length > 0) notes.push(`${later} hide the room with it: ${quoted(facts.hides)}.`);
  if (facts.hidesNoMore.length > 0)
    notes.push(`${later} no longer hide the room: ${quoted(facts.hidesNoMore)}.`);
  if (level?.properties.audience !== 'public') return notes;
  const once = (says: string) =>
    unseen ? `Once visitors see it, ${says.charAt(0).toLowerCase()}${says.slice(1)}` : says;
  /** A kiosk is a start only: a visitor never goes to one. */
  const opens = (place: typeof facts.opens) =>
    place === null
      ? 'opens nothing'
      : place.properties.kind === 'kiosk'
        ? `chooses ${quoted([place])} only as the start of a way`
        : `opens ${quoted([place])}`;
  if (!WAYFINDING_NOT_A_SHOP.has(room.properties.kind)) {
    const why = facts.noPlace ? ': no place that visitors see is in it or at its door' : '';
    notes.push(once(`A tap in it on a phone ${opens(facts.opens)}${why}.`));
  }
  for (const { area, before: was, after: is } of facts.taps) {
    const did = was === is ? 'still ' : '';
    // Nothing tells some places of one name apart.
    const twin = was !== null && is !== null && quoted([was]) === quoted([is]);
    const old =
      was === is
        ? '.'
        : was === null
          ? '. Before this change it opens nothing.'
          : twin
            ? ', another one than before this change.'
            : `, not ${quoted([was])}.`;
    notes.push(once(`A tap in ${the(area)} ${did}${opens(is)}${old}`));
  }
  const inside = facts.names.filter(({ area, on }) => area === room && on === room);
  if (inside.length > 0) {
    const [names, stand] = inside.length === 1 ? ['name', 'stands'] : ['names', 'stand'];
    const its = quoted(inside.map(({ place }) => place));
    notes.push(once(`The ${names} ${its} ${stand} in the middle of it.`));
  }
  for (const { place, area, on } of facts.names) {
    if (area !== room) {
      notes.push(
        once(
          `The name ${quoted([place])} stands in it as well: that is the middle of ${the(area)}.`,
        ),
      );
    } else if (on !== room) {
      notes.push(
        once(
          `The name ${quoted([place])} stands outside it, ${on === null ? '' : `in ${the(on)}, `}halfway between its furthest walls.`,
        ),
      );
    }
  }
  // The screens in a building have a rule of their own.
  const metres = wayfindingMapMetres(after);
  const at = (point: Parameters<typeof metres.pointOf>[0]) => {
    const { eastM, northM } = metres.pointOf(point);
    return [Math.round(eastM * 100) / 100, Math.round(northM * 100) / 100] as const;
  };
  const onScreen = wayfindingScreenShops(
    facts.near.areas.map((area) => ({
      kind: area.properties.kind,
      rings: area.geometry.coordinates.map((ring) => ring.map(at)),
      area,
    })),
  );
  for (const [place, phone] of facts.near.areaOf) {
    // One that is a symbol of its own on the phone is in no room there.
    if (phone === null) continue;
    const { kind } = place.properties;
    const where = onScreen({ kind, at: at(place.geometry.coordinates) })?.area ?? null;
    if (where === phone || (where !== room && phone !== room)) continue;
    notes.push(
      once(
        `A screen in the building takes ${quoted([place])} ${where === null ? 'for no room' : `for ${the(where)}`}, and a phone for ${the(phone)}.`,
      ),
    );
  }
  if (facts.cue)
    notes.push(
      once(
        'Directions that start near it, or come to this level near it, may use other words than before.',
      ),
    );
  return notes;
}

/** `edits` that show these rooms with no name, each undone with the place that brings it back. */
export const withNamesCleared = (
  checked: CheckedWayfindingMap,
  edits: Edits,
  rooms: readonly RoomShown[],
): Edits =>
  rooms.reduce((all, { place, room: { properties }, name }) => {
    const values = name === null ? null : roomValues(checked, all, properties.ref);
    if (values === null) return all;
    return withRoom(checked, all, properties.ref, { ...values, name: null }, place);
  }, edits);

/** Why a room can only be looked at in the editor, or null when it can be changed. */
export function roomFixed(checked: CheckedWayfindingMap, ref: string): string | null {
  const room = areaOf(checked.map.areas, ref);
  return room === undefined ? null : wayfindingRoomFixed(room);
}

const areaWord = ({ properties: { kind } }: Area): string => AREA_KIND_LABELS[kind].toLowerCase();

/** What tells a room from others in a list: its level and name. */
const roomNameKey = ({ properties: { level, name } }: Area): string =>
  JSON.stringify([level, wayfindingPlaceNameKey(name ?? '')]);

/** A room as the list of changes names it, with its reference where another one is called so. */
const roomTitle = (room: Area, twins: boolean): string => {
  const { ref, name, kind } = room.properties;
  return `${AREA_KIND_LABELS[kind]} ${name === null ? 'with no name' : `“${name}”`}${twins ? `, ${ref}` : ''}`;
};

/**
 * The places as the edits leave them, a value the checker will refuse included, as typed. Those
 * that are not saved yet come first, where a list that shows only its beginning has them.
 */
export function editedRows(map: CheckedWayfindingMap['map'], edits: Edits): readonly PlaceRow[] {
  const rows = placeRows(map);
  if (edits.length === 0) return rows;
  const added: PlaceRow[] = [];
  const byRef = new Map<string, Partial<PlaceRow> | null>();
  for (const edit of edits) {
    if (isWayfindingAreaEdit(edit)) continue;
    if (edit.edit === 'add') {
      if (rowOf(rows, edit.ref) !== undefined) continue;
      added.push({
        ref: edit.ref,
        ...rowValues(edit.to),
        level: levelName(map, edit.to.level),
        added: true,
      });
      continue;
    }
    const key = wayfindingRefKey(edit.ref);
    byRef.set(key, edit.edit === 'remove' ? null : { ...byRef.get(key), [edit.edit]: edit.to });
  }
  const shown = [...added];
  for (const row of rows) {
    const changes = byRef.get(wayfindingRefKey(row.ref));
    if (changes !== null) shown.push(changes === undefined ? row : { ...row, ...changes });
  }
  return shown;
}

const levelName = (map: CheckedWayfindingMap['map'], ref: string): string =>
  map.levels.features.find(({ properties }) => properties.ref === ref)?.properties.name ?? ref;

const COMPASS = [
  'north',
  'north-east',
  'east',
  'south-east',
  'south',
  'south-west',
  'west',
  'north-west',
] as const;

/** "3.2 m north-east": how far `to` is from `from`. */
export function awayFrom(from: WayfindingMapPoint, to: WayfindingMapPoint): string {
  const [east, north] = [to.eastM - from.eastM, to.northM - from.northM];
  const turn = Math.round((Math.atan2(east, north) / (2 * Math.PI)) * 8);
  return `${Math.hypot(east, north).toFixed(1)} m ${COMPASS[(turn + 8) % 8] ?? ''}`;
}

/** How wide and deep an outline is, or how many corners one that is no rectangle has. */
function outlineSize(
  map: CheckedWayfindingMap['map'],
  outline: Areas['features'][number]['geometry']['coordinates'],
): string {
  const ring = outline[0] ?? [];
  const box = wayfindingRectangleOf(ring);
  if (box === null) return `${String(ring.length - 1)} corners`;
  const { pointOf } = wayfindingMapMetres(map);
  const [low, high] = [pointOf([box.west, box.south]), pointOf([box.east, box.north])];
  return `${(high.eastM - low.eastM).toFixed(1)} m wide, ${(high.northM - low.northM).toFixed(1)} m deep`;
}

/** One change of the draft, in words. */
export interface ChangeLine {
  readonly key: string;
  readonly edit: WayfindingDrawingEdit;
  /**
   * The place or room as the map names it, told apart from another of its name on the level, or its
   * reference when this version has no such place.
   */
  readonly place: string;
  readonly level: string | null;
  /** What of it: "Name". */
  readonly what: string;
  readonly from: string | null;
  readonly to: string | null;
  /** The place whose change, when it is undone, takes this one along: a name cleared for it. */
  readonly undoneWith?: string;
}

const valueText = (edit: WayfindingPlaceEdit): string | null => {
  if (edit.edit === 'remove') return null;
  if (edit.edit === 'kind') return PLACE_KIND_LABELS[edit.to];
  if (edit.edit === 'audience') return AUDIENCE_LABELS[edit.to];
  if (edit.edit === 'position') return edit.to.join(', ');
  if (edit.edit === 'add') {
    const { kind, code, audience } = edit.to;
    return [
      PLACE_KIND_LABELS[kind],
      ...(code === null || code.trim() === '' ? [] : [`code ${code.trim()}`]),
      AUDIENCE_LABELS[audience],
    ].join(', ');
  }
  return edit.to === null || edit.to.trim() === '' ? NONE : edit.to.trim();
};

/** Every change of the draft, in the order it was first made. */
export function changeLines(
  map: CheckedWayfindingMap['map'],
  rows: readonly PlaceRow[],
  edits: Edits,
): ChangeLine[] {
  const everyRow = [...rows, ...editedRows(map, edits)];
  // A room that the draft adds is called what the draft calls it.
  const its = new Map(
    edits.flatMap((edit) =>
      edit.edit === 'area_name' ? [[wayfindingRefKey(edit.ref), edit.to] as const] : [],
    ),
  );
  const { features: known } = map.areas;
  const rooms = {
    ...map.areas,
    features: withAdded(map.areas, edits).features.map((room, n) => {
      const name = its.get(wayfindingRefKey(room.properties.ref));
      return n < known.length || name === undefined
        ? room
        : { ...room, properties: { ...room.properties, name } };
    }),
  };
  const shows = new Set(edits.filter(showsPlace).map(({ ref }) => wayfindingRefKey(ref)));
  const called = new Map<string, number>();
  for (const room of edits.some(isWayfindingAreaEdit) ? rooms.features : []) {
    called.set(roomNameKey(room), (called.get(roomNameKey(room)) ?? 0) + 1);
  }
  return edits.map((edit) => {
    if (isWayfindingAreaEdit(edit)) {
      const room = areaOf(rooms, edit.ref);
      const line = {
        key: editKey(edit),
        edit,
        place:
          room === undefined ? edit.ref : roomTitle(room, (called.get(roomNameKey(room)) ?? 0) > 1),
        level: room === undefined ? null : levelName(map, room.properties.level),
      };
      if (edit.edit === 'area_add') {
        return { ...line, what: 'New room', from: null, to: outlineSize(map, [edit.to.outline]) };
      }
      if (edit.edit === 'area_outline') {
        const [was, is] = [room?.geometry.coordinates, [edit.to]].map((outline) =>
          outline === undefined ? null : outlineSize(map, outline),
        );
        // Of a free outline the words are only how many corners it has.
        const how =
          wayfindingRectangleOf(edit.to) === null ? 'drawn otherwise' : 'in another position';
        return was === is
          ? { ...line, what: 'Outline', from: null, to: `${is ?? ''}, ${how}` }
          : { ...line, what: 'Outline', from: was ?? null, to: is ?? null };
      }
      const text = (value: string | null) =>
        edit.edit === 'area_name' ? (value ?? NONE) : AUDIENCE_LABELS[value as WayfindingAudience];
      const saved = areaOf(withAdded(map.areas, edits), edit.ref);
      const was = saved?.properties[edit.edit === 'area_name' ? 'name' : 'audience'];
      return {
        ...line,
        what: edit.edit === 'area_name' ? 'Room name' : 'Who sees this room',
        from: was === undefined || was === edit.to ? null : text(was),
        to: text(edit.to),
        ...(edit.undoneWith !== null && shows.has(wayfindingRefKey(edit.undoneWith))
          ? { undoneWith: rowOf(everyRow, edit.undoneWith)?.name ?? edit.undoneWith }
          : {}),
      };
    }
    const row = rowOf(rows, edit.ref);
    if (edit.edit === 'add') {
      return {
        key: editKey(edit),
        edit,
        place: placeTitle(edit.to.name),
        level: levelName(map, edit.to.level),
        what: EDIT_LABELS.add,
        from: null,
        to: valueText(edit),
      };
    }
    const line = {
      key: editKey(edit),
      edit,
      place: row === undefined ? edit.ref : nameApart(row, everyRow),
      level: row?.level ?? null,
      what: EDIT_LABELS[edit.edit],
    };
    if (row === undefined || edit.edit === 'remove')
      return { ...line, from: null, to: valueText(edit) };
    if (edit.edit === 'position') {
      const { pointOf } = wayfindingMapMetres(map);
      const moved = awayFrom(pointOf(row.position), pointOf(edit.to));
      return { ...line, from: null, to: `moved ${moved}` };
    }
    const before = { edit: edit.edit, ref: edit.ref, to: row[edit.edit] } as WayfindingPlaceEdit;
    return { ...line, from: valueText(before), to: valueText(edit) };
  });
}

/**
 * The changes that would replace what somebody else saved: those of `edits` whose thing differs
 * between the version they were made on and the newer one they are put on. Named by `editKey`.
 */
export function replacedElsewhere(
  before: readonly PlaceRow[],
  now: readonly PlaceRow[],
  edits: Edits,
): ReadonlySet<string> {
  return new Set(
    edits
      .filter((edit) => {
        // A room that is another now is the checker's to refuse, until its change is chosen again.
        if (edit.edit === 'add' || isWayfindingAreaEdit(edit)) return false;
        if (isHeld(rowOf(now, edit.ref), edit)) return false;
        const [was, is] = [rowOf(before, edit.ref), rowOf(now, edit.ref)];
        if (was === undefined || is === undefined) return false;
        if (edit.edit === 'remove') {
          return (
            was.name !== is.name ||
            was.code !== is.code ||
            was.kind !== is.kind ||
            was.hours !== is.hours ||
            was.audience !== is.audience ||
            was.category !== is.category ||
            was.levelRef !== is.levelRef ||
            was.logo !== is.logo ||
            stored(was.position) !== stored(is.position)
          );
        }
        return stored(was[edit.edit]) !== stored(is[edit.edit]);
      })
      .map(editKey),
  );
}

// ----------------------------------------------------------------- rooms that would come back

/** A room, or a room's new name, that a draft shows to visitors, as the question names it. */
export interface RoomShown {
  /** The place that brings it back, by its reference; null for a change of the room itself. */
  readonly place: string | null;
  readonly room: Area;
  /** The room's name as visitors would see it. */
  readonly name: string | null;
  /** Visitors see the room already: it is the name that is new to them. */
  readonly renames: boolean;
  readonly message: string;
}
/**
 * The rooms a draft shows, each by all that a member accepts of it but the name
 * it is shown by: the room, its name in the version opened, its floor and its outline.
 */
export type RoomsShown = ReadonlyMap<string, RoomShown>;

interface DraftOn {
  readonly opened: OpenedVersion;
  readonly edits: Edits;
}
const showsPlace = (edit: WayfindingDrawingEdit) =>
  edit.edit === 'audience' && edit.to === 'public';
const hidesRoom = (edit: WayfindingDrawingEdit) =>
  edit.edit === 'area_audience' && edit.to === 'hidden';

/**
 * The rooms a draft shows: hidden ones that come back with their places, and those that the member
 * shows, renames in the visitors' sight or leaves there without their place. A room that was `accepted` stays as it was
 * accepted while it is called by the name of its place, which the member gives and visitors see. A
 * yes to a room with no name is none to that name. A room that the member set to Hidden is not shown.
 * It also does while its place is refused (it has no name for a moment, or stands where it may
 * not). Any other room of such a place is said once the place is put right.
 */
export function roomsShown({ opened, edits }: DraftOn, accepted: RoomsShown): RoomsShown {
  const { checked } = opened.check;
  const pending = pendingEdits(checked, edits);
  const rows = editedRows(checked.map, edits);
  const levelOf = ({ properties }: Area) => levelName(checked.map, properties.level);
  // Most drafts are not worked out here. Only what a shown place brings back waits for the checker,
  // which may refuse the place.
  const result = edits.some(showsPlace) ? applyWayfindingPlaceEdits(checked, pending) : null;
  if (result === null && !edits.some(isWayfindingAreaEdit)) return new Map();
  const { rooms: follow, changes } = result ?? wayfindingRoomsAfter(checked, pending);
  const outlines = new Map(
    changes.map(({ now }) => [wayfindingRefKey(now.properties.ref), now.geometry.coordinates]),
  );
  const keyOf = (room: Area, despite: string | null = null) =>
    JSON.stringify([
      wayfindingRefKey(room.properties.ref),
      room.properties.name,
      levelOf(room),
      // As visitors would get it: another outline is asked about again.
      outlines.get(wayfindingRefKey(room.properties.ref)) ?? room.geometry.coordinates,
      despite,
    ]);
  // Also while the hide waits, because another member changed the room.
  const hidden = new Set(edits.filter(hidesRoom).map(({ ref }) => wayfindingRefKey(ref)));
  const refused = new Set(
    result?.ok === false ? result.refusals.map(({ ref }) => wayfindingRefKey(ref ?? '')) : [],
  );
  const own = changes.flatMap(({ room, now, despite, outlineOnly }): [string, RoomShown][] => {
    if (outlineOnly) return [];
    const { name, audience } = now.properties;
    const old = room.properties;
    const comes = old.audience === 'hidden';
    if (audience === 'hidden' || hidden.has(wayfindingRefKey(old.ref))) return [];
    if (!comes && despite === null && (name === null || name === old.name)) return [];
    const level = levelOf(room);
    const word = areaWord(room);
    const of = old.name === null ? `the ${word} with no name` : `the ${word} “${old.name}”`;
    const says = [
      name === null
        ? `Visitors would ${comes ? '' : 'still '}see that a ${word} is there (${level}). It has no name.`
        : comes || name === old.name
          ? `Visitors would ${comes ? '' : 'still '}see the ${word} “${name}” (${level}).`
          : `Visitors would see the name “${name}” on ${of} (${level}).`,
    ];
    if (despite !== null) says.push(`Its place “${despite.properties.name}” would not be shown.`);
    else if (
      name !== null &&
      rows.some(
        (row) =>
          row.audience === 'hidden' &&
          wayfindingPlaceNameKey(row.name) === wayfindingPlaceNameKey(name),
      )
    ) {
      says.push('A place that stays hidden has this name too.');
    }
    const key = keyOf(room, despite?.properties.ref);
    const renames = !comes && despite === null;
    return [[key, { place: null, room, name, renames, message: says.join(' ') }]];
  });
  const rooms = follow.flatMap((one): [string, RoomShown][] => {
    const { ref, name: its } = one.place.properties;
    if (one.does !== 'shown' || hidden.has(wayfindingRefKey(one.room.properties.ref))) return [];
    const name = one.name ?? one.room.properties.name;
    const level = levelOf(one.room);
    const key = keyOf(one.room);
    const waits = refused.has(wayfindingRefKey(ref));
    const own = name !== null && wayfindingPlaceNameKey(name) === wayfindingPlaceNameKey(its);
    const yes = accepted.get(key);
    if (yes !== undefined && ((own && yes.name !== null) || waits)) return [[key, yes]];
    if (waits) return [];
    const row = rowOf(rows, ref);
    const place = row === undefined ? its : nameApart(row, rows);
    const outline = outlines.get(wayfindingRefKey(one.room.properties.ref));
    const inside = outline === undefined || inPolygon(one.place.geometry.coordinates, outline);
    const was = `whose old outline has “${place}” in it`;
    return [
      [
        key,
        {
          place: ref,
          room: one.room,
          name,
          renames: false,
          message:
            name !== null
              ? `Visitors would also see the room “${name}” (${level}), ${inside ? `which “${place}” stands in` : was}.`
              : `Visitors would also see that a room is ${inside ? `around “${place}” (${level})` : `there (${level}), ${was}`}. It has no name.`,
        },
      ],
    ];
  });
  return new Map([...rooms, ...own]);
}

/**
 * The rooms of a draft that nobody accepted yet: what the editor asks about before it takes the
 * draft (docs/wayfinding-map-drawing-design.md, step 3). A yes is to a room by the name the
 * question gave it.
 */
export const roomsReturning = (shown: RoomsShown, accepted: RoomsShown): RoomShown[] =>
  [...shown].flatMap(([key, room]) => (accepted.get(key)?.name === room.name ? [] : [room]));

/**
 * The draft without the edits that show a room nobody accepted, or a place in it. What it says of a
 * room that then stays hidden is kept: a name goes only where visitors see the room anyway.
 */
export function withoutRooms({ opened, edits }: DraftOn, accepted: RoomsShown): Edits {
  const returning = roomsReturning(roomsShown({ opened, edits }, accepted), accepted);
  if (returning.length === 0) return edits;
  // A room that is not saved yet comes back with no place.
  const saved = (ref: string) => areaOf(opened.check.checked.map.areas, ref) !== undefined;
  const places = new Set(
    [
      ...returning.flatMap(({ place }) => place ?? []),
      // Any other place in the room would bring it back as well.
      ...editedRows(opened.check.checked.map, edits)
        .filter(({ levelRef, position }) =>
          returning.some(
            ({ room: { properties, geometry } }) =>
              saved(properties.ref) &&
              properties.level === levelRef &&
              inPolygon(position, geometry.coordinates),
          ),
        )
        .map(({ ref }) => ref),
    ].map(wayfindingRefKey),
  );
  const rooms = new Set(returning.map(({ room }) => wayfindingRefKey(room.properties.ref)));
  const its = edits.filter(
    (edit) =>
      (edit.edit === 'area_name' || (edit.edit === 'area_audience' && !hidesRoom(edit))) &&
      rooms.has(wayfindingRefKey(edit.ref)),
  );
  const shows = [
    ...its.filter(({ edit }) => edit === 'area_audience'),
    ...edits.filter((edit) => showsPlace(edit) && places.has(wayfindingRefKey(edit.ref))),
  ];
  const kept = withoutEdits(edits, new Set((shows.length > 0 ? shows : its).map(editKey)));
  // With those places hidden a room may have another name. Each time at least one edit goes.
  return withoutRooms({ opened, edits: kept }, accepted);
}

// ------------------------------------------------------------------------------ the checks

/** What an edit does to something else, in a sentence. */
export interface Effect {
  readonly key: string;
  /**
   * `public`: visitors will see more. `emergency`: a place that is changed is one a person looks
   * for in an emergency. `warning`: something else stops working.
   */
  readonly tone: 'public' | 'emergency' | 'warning';
  readonly message: string;
}

/** What the checker says of the draft, and what the draft does to others. */
export type DraftCheck =
  | {
      readonly ok: true;
      /** The edited map: what a save sends. */
      readonly checked: CheckedWayfindingMap;
      readonly effects: readonly Effect[];
      /** The checker's warnings that the version opened did not have. */
      readonly warnings: readonly MapFinding[];
    }
  | { readonly ok: false; readonly refusals: readonly WayfindingPlaceEditRefusal[] };

/**
 * What a check says, without the map it passed: that one loses its proof when it is copied out of
 * the worker it was checked in (packages/domain/src/wayfinding-checked.ts).
 */
export type DraftFindings =
  Omit<Extract<DraftCheck, { ok: true }>, 'checked'> | Extract<DraftCheck, { ok: false }>;

export const findingsOf = (check: DraftCheck): DraftFindings =>
  check.ok ? { ok: true, effects: check.effects, warnings: check.warnings } : check;

/** What a draft may touch beside the map. */
export interface DraftUses {
  readonly apps: readonly WayfindingAppDto[];
  readonly links: readonly WayfindingLinkDto[];
}

/** Which thing of its place a refusal of `edit` is about. */
export const refusedThing = (
  edit: WayfindingDrawingEdit,
  refusal: WayfindingPlaceEditRefusal,
): WayfindingPlaceThing | null =>
  edit.edit === 'remove' || isWayfindingAreaEdit(edit)
    ? null
    : edit.edit === 'add'
      ? (refusal.thing ?? null)
      : edit.edit;

/** Why the place may not stand where `edits` put it, or null when it may. */
export function positionRefusal(opened: OpenedVersion, edits: Edits, ref: string): string | null {
  const { checked } = opened.check;
  const pending = pendingEdits(checked, edits);
  const result = applyWayfindingPlaceEdits(checked, pending);
  if (result.ok) return null;
  const refusal = result.refusals.find((one) => {
    const edit = one.index === null ? undefined : pending[one.index];
    return (
      edit !== undefined &&
      wayfindingRefKey(edit.ref) === wayfindingRefKey(ref) &&
      refusedThing(edit, one) === 'position'
    );
  });
  return refusal?.message ?? null;
}

const REACHED_BY: { readonly [P in WayfindingCheckProfile]: string } = {
  walk: 'on foot',
  step_free: 'step-free',
  vehicle: 'by vehicle',
};

/** Each way of travelling, as a route is asked for: the lowest vehicle the phone page takes. */
const PROFILES: readonly WayfindingProfileV2[] = [
  { kind: 'walk' },
  { kind: 'step_free' },
  { kind: 'vehicle', heightM: 1.5 },
];

/** Asks a map who reaches whom; null for one too crowded to ask (`wayfindingDoorsV2`). */
function reachOf(checked: CheckedWayfindingMap) {
  const graph = buildWayfindingGraphV2(checked);
  const doors = wayfindingDoorsV2(graph);
  if (doors === null) return null;
  /** For each of `from`, the other places with a route to it (`towards`), or from it. */
  return (from: readonly string[], profile: WayfindingProfileV2, towards: boolean) =>
    wayfindingReachV2(graph, { from, profile, towards, doors }).map((places, n) => {
      const keys = new Set([...places].map((at) => wayfindingRefKey(graph.places[at]?.ref ?? '')));
      keys.delete(wayfindingRefKey(from[n] ?? ''));
      return keys;
    });
}
/** The opened version's answers, which no edit changes: kept, since a large map takes long. */
const openedReach = new WeakMap<CheckedWayfindingMap, ReturnType<typeof reachOf>>();

interface RoutesLost {
  /** What each moved place loses, in words by its reference's key. */
  readonly lost: ReadonlyMap<string, string>;
  /** Of the places that stay: those that lose a route to or from a moved one. */
  readonly apart: ReadonlySet<string>;
}

/**
 * The routes that each `moved` place loses to and from the places that `stay` with visitors. No
 * edit changes a path, so when two places lose the route between them one has moved, and that one
 * is named. Null for a map too crowded to ask.
 */
function routesLost(
  before: CheckedWayfindingMap,
  after: CheckedWayfindingMap,
  moved: readonly string[],
  stay: ReadonlySet<string>,
): RoutesLost | null {
  const lost = new Map<string, string>();
  const apart = new Set<string>();
  if (moved.length === 0) return { lost, apart };
  let had = openedReach.get(before);
  if (had === undefined) openedReach.set(before, (had = reachOf(before)));
  const has = reachOf(after);
  if (had === null || has === null) return null;
  const ways = PROFILES.map((profile) => {
    const [to, from] = [true, false].map((towards) => {
      const is = has(moved, profile, towards);
      return had(moved, profile, towards).map((was, n) => ({
        gone: [...was].filter((key) => stay.has(key) && is[n]?.has(key) !== true),
        all: is[n]?.size === 0,
      }));
    });
    return { profile, to: to ?? [], from: from ?? [] };
  });
  moved.forEach((ref, n) => {
    const said: string[] = [];
    const tell = (says: string, joins: string, kinds: readonly (readonly [string, boolean])[]) => {
      for (const whole of [true, false]) {
        const by = kinds.filter(([, all]) => all === whole).map(([words]) => words);
        if (by.length === 0) continue;
        said.push(
          `${says} ${by.join(', ')} ${joins} ${whole ? 'the' : 'some of the'} other places`,
        );
      }
    };
    const [into, out]: [string, boolean][][] = [[], []];
    for (const { profile, to, from } of ways) {
      const [comes, goes] = [to[n], from[n]];
      if (comes === undefined || goes === undefined) continue;
      for (const key of [...comes.gone, ...goes.gone]) apart.add(key);
      const words = REACHED_BY[profile.kind];
      if (comes.gone.length > 0) into?.push([words, comes.all]);
      // The way out is said where it loses more than the way in does.
      const known = new Set(comes.gone);
      if (
        goes.gone.some((key) => !known.has(key)) ||
        (goes.gone.length > 0 && goes.all && !comes.all)
      ) {
        out?.push([words, goes.all]);
      }
    }
    tell('can no longer be reached', 'from', into ?? []);
    tell('no longer has a route', 'to', out ?? []);
    if (said.length > 0) lost.set(wayfindingRefKey(ref), said.join(', and '));
  });
  return { lost, apart };
}

export function checkDraft(opened: OpenedVersion, edits: Edits, uses: DraftUses): DraftCheck {
  const base = opened.check;
  const before = placeRows(base.checked.map);
  const pending = pendingEdits(base.checked, edits);
  const result = applyWayfindingPlaceEdits(base.checked, pending);
  if (!result.ok) {
    // By the position in `edits`, as the page holds them.
    return {
      ok: false,
      refusals: result.refusals.map((refusal) => {
        const edit = refusal.index === null ? undefined : pending[refusal.index];
        return edit === undefined ? refusal : { ...refusal, index: edits.indexOf(edit) };
      }),
    };
  }
  const after = placeRows(result.checked.map);
  const everyRow = [...before, ...after];
  const named = (row: PlaceRow): string => `“${nameApart(row, everyRow)}” (${row.level})`;
  const effects: Effect[] = [];
  const levels = new Set(
    base.checked.map.levels.features
      .filter(({ properties }) => properties.audience === 'public')
      .map(({ properties }) => properties.ref),
  );
  const shown = (row: PlaceRow | undefined): row is PlaceRow =>
    row?.audience === 'public' && levels.has(row.levelRef);
  const now = new Map(after.map((row) => [wayfindingRefKey(row.ref), row]));
  const was = new Map(before.map((row) => [wayfindingRefKey(row.ref), row]));
  const edited = new Set(
    pending.flatMap((edit) => (isWayfindingAreaEdit(edit) ? [] : [wayfindingRefKey(edit.ref)])),
  );
  const removed = new Set<string>();
  // Where the phone page starts when nothing names a place that visitors see.
  const [startsNow, starts] = [before, after].map((rows) => onlyKiosk(rows.filter(shown)));

  for (const [key, row] of was) {
    if (now.has(key)) continue;
    removed.add(key);
    if (!shown(row)) continue;
    const begin = `start at it will start at their link’s own place, else ${starts ? `at the kiosk ${named(starts)}` : 'ask visitors where they are'}.`;
    effects.push({
      key: `remove:${key}`,
      tone: 'warning',
      // A kiosk is a start only: no address leads to it.
      message: `You remove ${named(row)}. Shared addresses and printed codes ${row.kind === 'kiosk' ? 'that' : 'to it will open the map with no place chosen. Those that'} ${begin}`,
    });
  }

  for (const [key, row] of now) {
    const old = was.get(key);
    const comes = shown(row) && !shown(old);
    if (comes) {
      const kind = emergencyMark(row.kind);
      effects.push({
        key: `public:${key}`,
        tone: 'public',
        message: `Visitors will see ${named(row)}${kind === '' ? '' : `${kind},`} once this version is published. They do not see it in the version you started from.`,
      });
    }
    const [is, no] = [row.kind, old?.kind ?? row.kind];
    const stops = isWayfindingEmergencyKind(no) && changesEmergencyKind(no, is);
    if (stops || (!comes && edited.has(key) && isWayfindingEmergencyKind(is))) {
      effects.push({
        key: `emergency:${key}`,
        tone: 'emergency',
        message: `${named(row)}: ${isWayfindingEmergencyKind(is) ? WAYFINDING_EMERGENCY_NAMES[is] : PLACE_KIND_LABELS[is]}${stops ? `, no longer ${WAYFINDING_EMERGENCY_NAMES[no]}` : ''}. ${
          shown(row)
            ? 'Visitors will see it so once this version is published.'
            : 'It is hidden from visitors.'
        }`,
      });
    }
  }

  // A room follows its place (T24): what the save does to each, and why not to the others, of
  // every place the draft changes, also one the version opened had hidden already.
  const drafted = new Map(
    result.changes.map(({ now: room }) => [wayfindingRefKey(room.properties.ref), room]),
  );
  for (const { key, message, does, roomRef } of roomsFollowing(
    base.checked.map,
    result.rooms,
    removed,
    drafted,
  )) {
    effects.push({
      key: `room:${key}`,
      tone: does === 'shown' ? 'public' : 'warning',
      message:
        does === 'left'
          ? `${message} ${roomFixed(base.checked, roomRef) === null ? 'To change the room, choose it under “Inspect rooms”.' : 'To change the room, change it in the map file, then import the map again.'}`
          : message,
    });
  }
  // What the member said of a room itself, against what visitors see of it now.
  const followed = new Set(result.rooms.map(({ room }) => room.properties.ref));
  for (const { room, now: its, despite, outlineOnly } of result.changes) {
    const [old, { name, audience }] = [room.properties, its.properties];
    const outlined = !wayfindingSameOutline(room.geometry.coordinates, its.geometry.coordinates);
    const without = despite === null ? '' : `, without its place “${despite.properties.name}”`;
    const the = (of: string | null) =>
      `the ${areaWord(room)} ${of === null ? 'with no name' : `“${of}”`} (${levelName(base.checked.map, old.level)})`;
    const back = outlineOnly && despite !== null;
    if (outlined && audience === 'public' && (old.audience === 'public' || back)) {
      const message = `Visitors will see ${the(name)} with another outline once this version is published${without}.`;
      effects.push({ key: `outline:${wayfindingRefKey(old.ref)}`, tone: 'warning', message });
    }
    if (outlineOnly) continue;
    const key = `room:${wayfindingRefKey(old.ref)}`;
    if (audience === 'hidden') {
      if (old.audience === 'hidden' || followed.has(old.ref)) continue;
      const { name: its } = old;
      const still =
        its !== null &&
        after.some(
          (row) => shown(row) && wayfindingPlaceNameKey(row.name) === wayfindingPlaceNameKey(its),
        );
      const message = `Visitors will no longer see ${the(old.name)}. The places in it are not hidden with it${still ? ', so visitors still see a place of that name' : ''}.`;
      effects.push({ key, tone: 'warning', message });
      continue;
    }
    if (old.audience === 'hidden') {
      const message = `Visitors will see ${the(name)} once this version is published${without}. They do not see it in the version you started from.`;
      effects.push({ key, tone: 'public', message });
    } else if (despite !== null || name !== null) {
      const message =
        name === old.name || name === null
          ? `Visitors will still see ${the(name)}${without}.`
          : `Visitors will see the name “${name}” on ${the(old.name)}${without}.`;
      effects.push({ key, tone: 'public', message });
    }
  }

  /** A removal also affects apps and links that still name an already hidden place. */
  const lostStart = (ref: string): string | null => {
    const key = wayfindingRefKey(ref);
    const old = was.get(key);
    if (old === undefined) return null;
    const row = now.get(key);
    if (row === undefined) return `${named(old)}, which you remove`;
    return shown(old) && !shown(row) ? `${named(row)}, which you hide` : null;
  };
  const apps = uses.apps.filter((app) => app.mapId === opened.version.mapId);
  for (const app of apps) {
    const start = lostStart(app.hereRef);
    if (start !== null) {
      effects.push({
        key: `app:${app.id}`,
        tone: 'warning',
        message: `The Wayfinding app “${app.name}” stands at ${start}. Once this version is published, no screen can be given the app until it stands at another place.`,
      });
    }
  }
  for (const app of apps) {
    const key = wayfindingRefKey(app.hereRef);
    const [row, old] = [now.get(key), was.get(key)];
    if (!shown(row) || !shown(old) || stored(row.position) === stored(old.position)) continue;
    effects.push({
      key: `moved:${app.id}`,
      tone: 'warning',
      message: `The Wayfinding app “${app.name}” stands at ${named(row)}, which you move. After this version is published, its “You are here”, arrows and walking times change at the next push.`,
    });
  }
  for (const link of uses.links) {
    const start =
      link.startRef === null || link.revokedAt !== null ? null : lostStart(link.startRef);
    if (start !== null) {
      effects.push({
        key: `link:${link.id}`,
        tone: 'warning',
        message: `The link “${link.label}” starts at ${start}. This version cannot be published until the link is revoked.`,
      });
    }
  }
  if (startsNow?.ref !== starts?.ref) {
    const begins = (kiosk: PlaceRow | null | undefined) =>
      kiosk
        ? [`start at the kiosk ${named(kiosk)}`, `starts at the kiosk ${named(kiosk)}`]
        : ['ask visitors where they are', 'asks visitors where they are'];
    effects.push({
      key: 'start',
      tone: 'warning',
      message: `When neither a code nor its link names a starting place that visitors can see, the map will ${begins(starts)[0]} once this version is published. In the version you started from, it ${begins(startsNow)[1]}.`,
    });
  }
  // No edit changes the category of a place that is there, so the opened version's say what each place is listed under.
  for (const { properties } of base.checked.map.places.features) {
    const key = wayfindingRefKey(properties.ref);
    const [row, old] = [now.get(key), was.get(key)];
    if (properties.category !== undefined || !shown(row) || !shown(old)) continue;
    // The emergency places are not in that order: a directory lists them before all others.
    const inDirectories = ({ kind }: PlaceRow) =>
      WAYFINDING_SCREEN_KIND_ORDER.includes(kind) || isWayfindingEmergencyKind(kind);
    if (!inDirectories(old) || inDirectories(row)) continue;
    // An app never lists the place it stands at.
    const names = apps
      .filter((app) => wayfindingRefKey(app.hereRef) !== key)
      .map((app) => `“${app.name}”`);
    if (names.length === 0) continue;
    effects.push({
      key: `kind:${key}`,
      tone: 'warning',
      message: `${named(row)} is no longer listed in the directory of ${names.join(', ')}: a directory leaves out lifts, stairs and escalators.`,
    });
  }
  // A directory omits its own location and lists emergency places in their own group.
  const listed = (rows: readonly PlaceRow[]) => {
    const groups = new Map<WayfindingCategoryV2, Set<string>>();
    for (const row of rows) {
      if (!shown(row) || row.category === null || isWayfindingEmergencyKind(row.kind)) continue;
      const refs = groups.get(row.category) ?? new Set<string>();
      refs.add(wayfindingRefKey(row.ref));
      groups.set(row.category, refs);
    }
    return groups;
  };
  const [had, left] = [listed(before), listed(after)];
  for (const app of apps) {
    const here = wayfindingRefKey(app.hereRef);
    const hasEntry = (refs: Set<string> | undefined) =>
      refs !== undefined && (refs.size > 1 || !refs.has(here));
    for (const category of app.categories.length === 0 ? had.keys() : app.categories) {
      if (!hasEntry(had.get(category)) || hasEntry(left.get(category))) continue;
      const gone = [...(had.get(category) ?? [])].filter((ref) => ref !== here);
      const byRemoval = gone.every((ref) => removed.has(ref));
      effects.push({
        key: `category:${app.id}:${category}`,
        tone: 'warning',
        message: `${byRemoval ? 'You remove the last place' : 'No place is left'} under “${CATEGORY_LABELS[category]}” in the directory of the Wayfinding app “${app.name}”.`,
      });
    }
  }

  /** Where the place was, with the use it had: no edit of the draft bears on its routes. */
  const asPlaced = (key: string): boolean => {
    const [old, row] = [was.get(key), now.get(key)];
    return (
      old !== undefined &&
      row !== undefined &&
      stored(old.position) === stored(row.position) &&
      old.kind === row.kind
    );
  };
  const visible = [...now].filter(([, row]) => shown(row));
  const comes = new Set(visible.flatMap(([key]) => (shown(was.get(key)) ? [] : [key])));
  const stay = new Set(visible.flatMap(([key]) => (comes.has(key) ? [] : [key])));
  const moved = visible.flatMap(([key, row]) => {
    const old = was.get(key);
    return shown(old) && stored(row.position) !== stored(old.position) ? [row.ref] : [];
  });
  const routes = routesLost(base.checked, result.checked, moved, stay);
  for (const [key, says] of routes?.lost ?? []) {
    const row = now.get(key);
    if (row === undefined) continue;
    effects.push({ key: `reach:${key}`, tone: 'warning', message: `${named(row)} ${says}.` });
  }
  // The checker judges by the largest group of places and names those outside it. Where places
  // that become public are now that group, and one that stays is no longer in it, they are named.
  const unjoined = new Map<string, string[]>();
  /** The ways of travelling by which all public places are joined. */
  const allJoined = new Set<string>();
  for (const [profile, words] of Object.entries(REACHED_BY)) {
    const [had, has] = [base, result].map(
      ({ reachability }) =>
        new Set(
          reachability
            .filter((report) => report.scope === 'public' && report.profile === profile)
            .flatMap(({ reached }) => reached.map(wayfindingRefKey)),
        ),
    );
    if (has?.size === visible.length) allJoined.add(words);
    if (![...stay].some((key) => had?.has(key) === true && has?.has(key) !== true)) continue;
    for (const key of comes) {
      if (has?.has(key) === true) unjoined.set(key, [...(unjoined.get(key) ?? []), words]);
    }
  }
  for (const [key, words] of unjoined) {
    const row = now.get(key);
    if (row === undefined) continue;
    effects.push({
      key: `reach:${key}`,
      tone: 'warning',
      message: `${named(row)} is not joined to all the other places ${words.join(', ')}: between some of them visitors get no route there and back.`,
    });
  }

  const known = new Set(base.warnings.map(warningKey));
  /** Cut off, as it was while hidden: news once visitors see it. */
  const newlySeen = ({ code, feature }: MapFinding): boolean =>
    code === 'place_unreachable' && feature !== null && comes.has(wayfindingRefKey(feature));
  const saidRooms = new Set(result.rooms.map(({ room }) => wayfindingRefKey(room.properties.ref)));
  /**
   * That a place is cut off is not said where the draft leaves its routes as they were: the checker
   * measures by the largest group of places, and a removal can change which group that is. So can
   * a hidden place put somewhere, of which nothing is said above: then every warning stays.
   */
  const hiddenPut = [...now].some(([key, row]) => !shown(row) && !asPlaced(key));
  const asItWas = (key: string): boolean =>
    routes !== null && !hiddenPut && !routes.apart.has(key) && asPlaced(key);
  /** Said above, by the same way of travelling; or untrue of what visitors will see. */
  const said = ({ code, featureRef, profile }: (typeof result.warnings)[number]): boolean => {
    if (featureRef === null) return false;
    const key = wayfindingRefKey(featureRef);
    if (code === 'hidden_place_room_public') return saidRooms.has(key);
    if (code !== 'place_unreachable' || profile === null) return false;
    const words = REACHED_BY[profile];
    if (comes.has(key)) return allJoined.has(words) || unjoined.get(key)?.includes(words) === true;
    return routes?.lost.get(key)?.includes(words) === true || asItWas(key);
  };
  return {
    ok: true,
    checked: result.checked,
    effects,
    warnings: mapWarnings(result.warnings.filter((warning) => !said(warning))).filter(
      (warning) => newlySeen(warning) || !known.has(warningKey(warning)),
    ),
  };
}

/**
 * A warning by what it says, not by its place in a list: a removal moves the places after it up,
 * and the checker's words number them.
 */
const warningKey = (finding: MapFinding): string =>
  `${finding.code ?? ''}:${finding.feature ?? finding.where}:${finding.message.replace(/\bplace \d+ "/giu, 'place "')}`;
