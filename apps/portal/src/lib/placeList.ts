/**
 * Apps › Wayfinding, the places of a map as a spreadsheet (docs/wayfinding-plan.md step 5.6): the
 * portal's part around the reader and the match of packages/domain. Files are read and new
 * references made in the member's own browser. The list itself, chosen or pasted, is
 * never sent: only the map made from it is, and the server checks that as it checks any import.
 *
 * Nothing here logs: a list may hold the names of hidden places.
 */
import {
  isWayfindingEmergencyKind,
  wayfindingRefKey,
  type ApiErrorDetail,
  type WayfindingPlaceEdit,
} from '@tinnox/contracts';
import {
  matchWayfindingPlaceList,
  newWayfindingPlace,
  readWayfindingPlaceList,
  WAYFINDING_PLACE_LIST_LIMITS,
  wayfindingRoomsFollowing,
  type CheckedWayfindingMap,
  type WayfindingPlaceListMatch,
  type WayfindingPlaceListPlace,
} from '@tinnox/domain';
import { findingsFromApi, roomsFollowing, type MapFinding, type RoomLine } from './wayfinding.ts';
import { newPlaceRef } from './wayfindingPlaces.ts';

export const PLACE_LIST_ACCEPT = '.csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain';
/** The same for every map: no text of a map or a file goes into a file's name. */
export const PLACE_LIST_FILE_NAME = 'map-places.csv';

export const PLACE_LIST_TOO_LARGE = `The list is larger than ${String(WAYFINDING_PLACE_LIST_LIMITS.maxBytes / 1024 / 1024)} MiB. Save only the columns a list needs, or split it into smaller lists.`;
export const PLACE_LIST_NOT_UTF8 =
  'The file is not a CSV file in UTF-8. In Excel, choose File, Save As, then “CSV UTF-8 (Comma delimited)”, and choose the new file here.';
export const PLACE_LIST_UNREADABLE =
  'The browser could not read the file. Check it is still where you chose it from, then choose it again.';

export const PLACE_LIST_SEVERAL =
  'Only one list can be read at a time. Choose one file, or drag one onto this window.';

/** The browser gives a new place its reference once, alongside the row that proposed it. */
type ListMatch = WayfindingPlaceListMatch & {
  readonly place?: Pick<WayfindingPlaceListPlace, 'ref' | 'name'>;
};

export type PlaceListRead =
  | {
      readonly ok: true;
      readonly matches: readonly ListMatch[];
      /** The headings of the columns nothing is read from. */
      readonly unread: readonly string[];
    }
  | { readonly ok: false; readonly message: string };

const refused = (message: string): PlaceListRead => ({ ok: false, message });

/** What the rows of a chosen file would do to `base`, or why it cannot be used. */
export async function readPlaceFile(
  file: File,
  base: CheckedWayfindingMap,
): Promise<PlaceListRead> {
  if (file.size > WAYFINDING_PLACE_LIST_LIMITS.maxBytes) return refused(PLACE_LIST_TOO_LARGE);
  let bytes: ArrayBuffer;
  try {
    bytes = await file.arrayBuffer();
  } catch {
    return refused(PLACE_LIST_UNREADABLE);
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return refused(PLACE_LIST_NOT_UTF8);
  }
  // A workbook, or text in UTF-16 with no mark, can pass as UTF-8: no spreadsheet writes a NUL.
  if (text.includes('\0')) return refused(PLACE_LIST_NOT_UTF8);
  return readPlaceText(text, base);
}

/** The same of a list as text: what a file held, or the cells a member pasted. */
export function readPlaceText(text: string, base: CheckedWayfindingMap): PlaceListRead {
  if (new Blob([text]).size > WAYFINDING_PLACE_LIST_LIMITS.maxBytes) {
    return refused(PLACE_LIST_TOO_LARGE);
  }
  const list = readWayfindingPlaceList(text);
  if (!list.ok) {
    return refused(list.row === null ? list.message : `Row ${String(list.row)}: ${list.message}`);
  }
  return {
    ok: true,
    matches: matchWayfindingPlaceList(base.map, list.rows).map((match) =>
      match.outcome === 'add'
        ? { ...match, place: { ref: newPlaceRef(), name: match.to.name } }
        : match,
    ),
    unread: list.unread,
  };
}

export const PLACE_LIST_VIEWS = ['add', 'change', 'left', 'same'] as const;
export type PlaceListView = (typeof PLACE_LIST_VIEWS)[number];

export const viewOf = ({ outcome }: WayfindingPlaceListMatch): PlaceListView =>
  outcome === 'add' || outcome === 'change' ? outcome : outcome === 'unchanged' ? 'same' : 'left';

/** A row by its number, which no two rows share. */
export const placeRowId = (match: WayfindingPlaceListMatch): string => String(match.row);

/** An unticked addition has no saved reference. Its values stay the same if the row moves. */
export function placeListKey(match: WayfindingPlaceListMatch): string | null {
  if (match.outcome === 'add') return JSON.stringify(match.to);
  return match.outcome === 'change' ? wayfindingRefKey(match.place.ref) : null;
}

/** A list adds hidden places and changes only names and uses. */
export function editsOf(
  matches: readonly ListMatch[],
  kept: ReadonlySet<string>,
): WayfindingPlaceEdit[] {
  return matches.flatMap((match): WayfindingPlaceEdit[] => {
    if (!kept.has(placeRowId(match))) return [];
    if (match.outcome === 'add') {
      return [{ edit: 'add', ref: match.place?.ref ?? newPlaceRef(), to: match.to }];
    }
    if (match.outcome !== 'change') return [];
    const { place, change } = match;
    return [
      ...(change.name === undefined
        ? []
        : [{ edit: 'name' as const, ref: place.ref, to: change.name }]),
      ...(change.kind === undefined
        ? []
        : [{ edit: 'kind' as const, ref: place.ref, to: change.kind }]),
    ];
  });
}

/**
 * What a save of the kept rows does to the rooms of the places it renames, and which rooms it
 * leaves as they were (threat T24): a room follows its place. A list hides no place, so it hides
 * no room. The save itself goes through `applyWayfindingPlaceEdits`, which answers the same.
 */
export function roomsOfList(
  map: CheckedWayfindingMap['map'],
  matches: readonly ListMatch[],
  kept: ReadonlySet<string>,
): RoomLine[] {
  // An addition alone changes no room. Its name can affect whether a renamed place shares one.
  if (!matches.some((match) => match.outcome === 'change' && kept.has(placeRowId(match))))
    return [];
  const edits = new Map<string, WayfindingPlaceEdit[]>();
  const added = [];
  for (const edit of editsOf(matches, kept)) {
    if (edit.edit === 'add') {
      added.push(newWayfindingPlace(edit));
      continue;
    }
    edits.set(edit.ref, [...(edits.get(edit.ref) ?? []), edit]);
  }
  const next: typeof map = {
    ...map,
    places: {
      ...map.places,
      features: map.places.features
        .map((place) => {
          const set = edits.get(place.properties.ref);
          if (set === undefined) return place;
          const properties = { ...place.properties };
          for (const edit of set) {
            if (edit.edit === 'name') properties.name = edit.to;
            else if (edit.edit === 'kind') properties.kind = edit.to;
          }
          return { ...place, properties };
        })
        .concat(added),
    },
  };
  return roomsFollowing(map, wayfindingRoomsFollowing(map, next).rooms);
}

/** Where a member finds a place that was refused: its row, and its name as the row shows it. */
export function whereOfPlace(
  ref: string,
  matches: readonly ListMatch[],
  name = ref,
): Pick<MapFinding, 'where' | 'feature'> {
  const key = wayfindingRefKey(ref);
  for (const match of matches) {
    if (match.place !== undefined && wayfindingRefKey(match.place.ref) === key) {
      return { where: `Row ${String(match.row)}`, feature: match.place.name };
    }
  }
  return { where: 'Places', feature: name };
}

/** The server's faults in the map that was sent, a place by its row and name and not its number. */
export function refusedPlaces(
  details: readonly ApiErrorDetail[],
  sent: CheckedWayfindingMap['map'],
  matches: readonly ListMatch[],
): MapFinding[] {
  return findingsFromApi(details).map((finding, at) => {
    const index = /^places\.features\.(\d+)(?:\.|$)/u.exec(details[at]?.path ?? '')?.[1];
    const place = index === undefined ? undefined : sent.places.features[Number(index)]?.properties;
    return place === undefined
      ? finding
      : { ...finding, ...whereOfPlace(place.ref, matches, place.name) };
  });
}

const count = (n: number, one: string, many: string): string =>
  `${n.toLocaleString('en-AU')} ${n === 1 ? one : many}`;

/** A row that makes a place a defibrillator, first aid or an assembly point, or stops it being one. */
export const changesEmergency = (match: WayfindingPlaceListMatch): boolean =>
  match.outcome === 'change' &&
  match.change.kind !== undefined &&
  (isWayfindingEmergencyKind(match.place.kind) || isWayfindingEmergencyKind(match.change.kind));

/** What a list does, counted: one sentence for each thing that is so. */
export function placeListSummary(
  matches: readonly WayfindingPlaceListMatch[],
  kept: ReadonlySet<string>,
): string[] {
  const of = (outcome: WayfindingPlaceListMatch['outcome']) =>
    matches.filter((match) => match.outcome === outcome).length;
  const [adds, changes, unmatched, refusals, same] = [
    of('add'),
    of('change'),
    of('unmatched'),
    of('refused'),
    of('unchanged'),
  ];
  const notes = matches.filter((match) => 'notes' in match && match.notes.length > 0).length;
  const chosen = (outcome: 'add' | 'change') =>
    matches.filter((match) => match.outcome === outcome && kept.has(placeRowId(match))).length;
  const summary: string[] = [];
  if (adds > 0) {
    const n = chosen('add');
    const total = count(adds, 'new place', 'new places');
    summary.push(n === adds ? `${total}.` : `${n.toLocaleString('en-AU')} of ${total} chosen.`);
  }
  if (changes > 0) {
    const n = chosen('change');
    summary.push(
      n === changes
        ? `${count(changes, 'place changes', 'places change')}.`
        : `${n.toLocaleString('en-AU')} of ${count(changes, 'change', 'changes')} chosen.`,
    );
  } else if (adds === 0) summary.push('No row changes a place.');
  const emergency = matches
    .filter((match) => changesEmergency(match) && kept.has(placeRowId(match)))
    .map(placeRowId);
  if (emergency.length > 0) {
    const more = emergency.length - 5;
    const rows = `${emergency.slice(0, 5).join(', ')}${more > 0 ? ` and ${more.toLocaleString('en-AU')} more` : ''}`;
    summary.push(
      emergency.length === 1
        ? `Row ${rows} makes a place a defibrillator, a first aid room or an assembly point, or stops it being one. Check it under Changes.`
        : `Rows ${rows} make places a defibrillator, a first aid room or an assembly point, or stop them being one. Check them under Changes.`,
    );
  }
  return [
    ...summary,
    ...(unmatched === 0 ? [] : [`${count(unmatched, 'row fits', 'rows fit')} no one place.`]),
    ...(refusals === 0 ? [] : [`${count(refusals, 'row is', 'rows are')} refused.`]),
    ...(same === 0 ? [] : [`${count(same, 'row says', 'rows say')} nothing new.`]),
    ...(notes === 0
      ? []
      : [`${count(notes, 'row holds', 'rows hold')} something a list does not change.`]),
  ];
}
