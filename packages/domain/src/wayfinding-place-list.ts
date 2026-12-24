import {
  PLAYBACK_CSV_LINE_END,
  WAYFINDING_V2_LIMITS,
  WAYFINDING_V2_PLACE_KINDS,
  WayfindingPlaceNameSchema,
  wayfindingRefKey,
  type WayfindingMapV2,
  type WayfindingPlaceKindV2,
} from '@tinnox/contracts';
import { parseDelimitedText, type CellSeparator, type DelimitedText } from './delimited-text.ts';
import type { DeepReadonly } from './wayfinding-checked.ts';

// The places of a map as a spreadsheet (docs/wayfinding-plan.md step 5.6): a CSV file is read into
// rows, each row is matched to one place of the map, and what it would change is said. Nothing here
// changes a map: a caller turns the changes a member kept into edits of the map.
//
// The file comes from outside, so everything in it is text and nothing more:
// - it is read by hand, with ceilings on its rows, columns and cells (the caller holds its bytes);
// - a cell that begins with `=`, `+`, `-` or `@` is that text. The writer guards such a cell so
//   that no spreadsheet runs it, and the reader takes the guard off again;
// - text of the file that goes into a sentence is cut short and loses its invisible characters.
//
// A row finds its place by the reference, or else by the room code on the level it names. It is
// never found by its name, and a row that fits no place, or more than one, is said and left out. A
// list changes a place's name and its use. It adds, removes and moves nothing, a place it does not
// mention stays as it is, and no column for the audience is read, so it never shows a hidden place.

export const WAYFINDING_PLACE_LIST_LIMITS = Object.freeze({
  /** The file, in bytes. Held where the file is read, before it is text. */
  maxBytes: 1024 * 1024,
  /** Rows under the header row that say something. */
  maxRows: 5_000,
  maxColumns: 100,
  /** A cell of a column that is read, in characters. */
  maxCellLength: 500,
});

/** What a list can say of a place, in the order the writer puts the columns. */
export const WAYFINDING_PLACE_LIST_COLUMNS = [
  'reference',
  'building',
  'level',
  'code',
  'name',
  'use',
] as const;
export type WayfindingPlaceListColumn = (typeof WAYFINDING_PLACE_LIST_COLUMNS)[number];

const HEADINGS: { readonly [C in WayfindingPlaceListColumn]: string } = {
  reference: 'Reference',
  building: 'Building',
  level: 'Level',
  code: 'Room code',
  name: 'Name',
  use: 'Use',
};

/** The headings each column is known by, as `wordKey` writes them. */
const HEADING_WORDS: { readonly [C in WayfindingPlaceListColumn]: readonly string[] } = {
  reference: ['reference', 'ref', 'place reference', 'place ref'],
  building: ['building', 'building name', 'building code', 'block'],
  level: ['level', 'level name', 'floor', 'floor name', 'storey'],
  code: ['room code', 'code', 'place code', 'room number', 'room no', 'room', 'number', 'door'],
  name: ['name', 'place name', 'room name', 'shop name', 'shop', 'tenant', 'tenant name'],
  use: ['use', 'room use', 'usage', 'type', 'room type', 'place type', 'kind', 'place kind'],
};
const COLUMN_OF_HEADING: ReadonlyMap<string, WayfindingPlaceListColumn> = new Map(
  WAYFINDING_PLACE_LIST_COLUMNS.flatMap((column) =>
    HEADING_WORDS[column].map((word) => [word, column] as const),
  ),
);

/** Words for a use beside the kinds' own names. Only words that can mean one kind. */
const OTHER_USE_WORDS: readonly (readonly [string, WayfindingPlaceKindV2])[] = [
  ['classroom', 'room'],
  ['meeting room', 'room'],
  ['seminar room', 'room'],
  ['lecture theatre', 'room'],
  ['laboratory', 'room'],
  ['retail', 'shop'],
  ['restaurant', 'food'],
  ['café', 'cafe'],
  ['coffee shop', 'cafe'],
  ['entry', 'entrance'],
  ['cash machine', 'atm'],
  ['reception', 'information'],
  ['information desk', 'information'],
  ['toilets', 'toilet'],
  ['wc', 'toilet'],
  ['accessible toilets', 'accessible_toilet'],
  ['lifts', 'lift'],
  ['elevator', 'lift'],
  ['stairwell', 'stairs'],
  ['defibrillator', 'aed'],
  ['first aid room', 'first_aid'],
  ['assembly area', 'assembly_point'],
  ['car park', 'parking'],
  ['carpark', 'parking'],
  ['accessible car park', 'accessible_parking'],
  ['loading dock', 'dock'],
];
/** The word of a list for a kind: what the writer says, and what the reader knows first. */
export const wayfindingPlaceListUse = (kind: WayfindingPlaceKindV2): string =>
  kind.replaceAll('_', ' ');
const KIND_OF_USE: ReadonlyMap<string, WayfindingPlaceKindV2> = new Map([
  ...WAYFINDING_V2_PLACE_KINDS.map((kind) => [wayfindingPlaceListUse(kind), kind] as const),
  ...OTHER_USE_WORDS,
]);

/** What two names or codes are compared by: capitals and the spaces between words aside. */
const textKey = (text: string): string =>
  text.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();
/** As `textKey`, for a heading or a use: "Room_Code:" is "room code". */
const wordKey = (text: string): string =>
  textKey(text.replace(/[\s_-]+/gu, ' ').replace(/[.:]$/u, ''));

/**
 * The value of a text that a spreadsheet takes for a number, or null. It writes such a cell its own
 * way: 3.10 as 3.1, 007 as 7, 1E5 as 1.00E+05. So two texts of one value cannot be told apart.
 */
const numberIn = (text: string): number | null =>
  /^\d+(?:\.\d*)?(?:e[+-]?\d+)?$/iu.test(text) ? Number(text) : null;

const SAID_LENGTH = 60;
/** Text of the file as a sentence may carry it: short, with nothing invisible in it. */
function said(text: string): string {
  const characters = [...text.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, '')];
  return characters.length <= SAID_LENGTH
    ? characters.join('')
    : `${characters.slice(0, SAID_LENGTH).join('')}…`;
}
const quote = (text: string): string => `“${said(text)}”`;

// A spreadsheet runs a cell that starts with one of these (some run the full-width forms too). A
// quote mark before it stops that. A text that already has such a quote gets one more, so that
// the reader, which takes one off, gives back exactly what was written.
const FORMULA_START = /^'*[=+\-@\t\r＝＋－＠]/u;
const GUARDED = /^'(?='*[=+\-@＝＋－＠])/u;

// ------------------------------------------------------------------------------------ reading

export interface WayfindingPlaceListRow {
  /** The row's number in the spreadsheet: the header is usually row 1. */
  readonly row: number;
  /** What each column says; empty for a blank cell and for a column the list does not have. */
  readonly cells: { readonly [C in WayfindingPlaceListColumn]: string };
  /** Why the row cannot be read, or null. */
  readonly refusal: string | null;
}

export type WayfindingPlaceListRead =
  | {
      readonly ok: true;
      readonly rows: readonly WayfindingPlaceListRow[];
      /** The headings of the columns nothing is read from, cut short. */
      readonly unread: readonly string[];
    }
  | {
      readonly ok: false;
      /** The row the refusal is about, or null when it is about the whole file. */
      readonly row: number | null;
      readonly message: string;
    };

const isBlank = (cells: readonly string[]): boolean => cells.every((cell) => cell === '');

/** The columns a header row names, by place; undefined for one that is not read. */
const columnsOf = (header: readonly string[]) =>
  header.map((heading) => COLUMN_OF_HEADING.get(wordKey(heading)));

const TWO_LINES =
  'A cell of this row holds a line break, which no reference, building, level, room code, name or use has. A quotation mark may have joined two rows: check this row and the ones after it.';

const SEPARATOR_WORDS: Readonly<Record<CellSeparator, string>> = {
  ',': 'a comma',
  ';': 'a semicolon',
  '\t': 'a tab',
};

const SEPARATORS: readonly CellSeparator[] = [',', ';', '\t'];

/** The text read with the separator under which its header row names the most columns. */
function readTable(
  text: string,
): DelimitedText & { readonly headerAt: number; readonly separator: CellSeparator } {
  const tables = SEPARATORS.map((separator) => {
    const table = parseDelimitedText(text, separator);
    const headerAt = table.rows.findIndex((cells) => !isBlank(cells));
    const known = columnsOf(table.rows[headerAt] ?? []).filter((column) => column !== undefined);
    return { ...table, headerAt, separator, known: known.length };
  });
  return tables.reduce((best, table) => (table.known > best.known ? table : best));
}

/**
 * The rows of a place list, or why the file cannot be used. The caller has held the file to
 * `maxBytes` and decoded it. Never throws, whatever the text.
 */
export function readWayfindingPlaceList(text: string): WayfindingPlaceListRead {
  const refuse = (message: string, row: number | null = null): WayfindingPlaceListRead => ({
    ok: false,
    row,
    message,
  });
  const { maxRows, maxColumns, maxCellLength } = WAYFINDING_PLACE_LIST_LIMITS;
  const { rows: table, openQuoteRow, twoLineCells, headerAt, separator } = readTable(text);
  const twoLines = new Set(twoLineCells.map(([row, cell]) => `${row} ${cell}`));
  const header = table[headerAt];
  if (header === undefined) return refuse('The file is empty.');
  if (header.length > maxColumns) {
    return refuse(
      `The list has ${header.length} columns; at most ${maxColumns} can be read.`,
      headerAt + 1,
    );
  }
  const columns = columnsOf(header);
  const missing = (...wanted: WayfindingPlaceListColumn[]) =>
    wanted.every((column) => !columns.includes(column));
  if (missing('reference', 'code') || missing('name', 'use')) {
    return refuse(
      'The first row must name the columns: Reference or Room code to find each place, and Name or Use for what to change.',
      headerAt + 1,
    );
  }
  for (const column of WAYFINDING_PLACE_LIST_COLUMNS) {
    const [first, second] = header.filter((_, at) => columns[at] === column);
    if (first !== undefined && second !== undefined) {
      return refuse(
        `Two columns are read as ${HEADINGS[column]}: ${quote(first)} and ${quote(second)}. Keep one of them.`,
        headerAt + 1,
      );
    }
  }
  if (openQuoteRow !== null) {
    return refuse(
      'A cell of this row opens with a quotation mark that is not closed in the same cell. Close it or remove it.',
      openQuoteRow + 1,
    );
  }
  const rows: WayfindingPlaceListRow[] = [];
  for (const [at, values] of table.entries()) {
    if (at <= headerAt || isBlank(values)) continue;
    if (rows.length === maxRows) {
      return refuse(`The list has more than ${maxRows} rows. Split it into smaller lists.`);
    }
    const cells = { reference: '', building: '', level: '', code: '', name: '', use: '' };
    let refusal: string | null = null;
    values.forEach((value, place) => {
      const column = columns[place];
      if (column !== undefined) {
        cells[column] = value.replace(GUARDED, '');
        if (value.length > maxCellLength) {
          refusal = `Its ${HEADINGS[column]} is over ${maxCellLength} characters long.`;
        } else if (twoLines.has(`${at} ${place}`)) {
          refusal = TWO_LINES;
        }
      } else if (place < header.length) {
        // Not read, so it may hold two lines; with a separator in it, it may hold other rows.
        if (twoLines.has(`${at} ${place}`) && value.includes(separator)) {
          refusal = `A cell of this row, in a column the list does not read, holds a line break and ${SEPARATOR_WORDS[separator]}. A quotation mark may have joined two rows: check this row and the ones after it.`;
        }
      } else if (value !== '') {
        refusal =
          'It has more cells than the header row. Text that holds a comma needs quotation marks around it.';
      }
    });
    rows.push({ row: at + 1, cells, refusal });
  }
  if (rows.length === 0) return refuse('The list has no rows under its header row.');
  const unread = header.filter((heading, at) => heading !== '' && columns[at] === undefined);
  return { ok: true, rows, unread: unread.map(said) };
}

// ----------------------------------------------------------------------------------- matching

/** The place a row was matched to, as the map has it now. */
export interface WayfindingPlaceListPlace {
  readonly ref: string;
  readonly name: string;
  readonly kind: WayfindingPlaceKindV2;
  readonly code: string | null;
  /** Its level, by name. */
  readonly level: string;
}

export type WayfindingPlaceListMatch =
  | {
      readonly outcome: 'change' | 'unchanged';
      readonly row: number;
      readonly place: WayfindingPlaceListPlace;
      /** What the row changes: a member is there only when it differs from the map. */
      readonly change: { readonly name?: string; readonly kind?: WayfindingPlaceKindV2 };
      /** What the row says that is not taken, in sentences. */
      readonly notes: readonly string[];
    }
  | {
      /** `unmatched`: no one place fits the row. `refused`: the row itself cannot be used. */
      readonly outcome: 'unmatched' | 'refused';
      readonly row: number;
      /** What the row calls its place: its name, code or reference, cut short; may be empty. */
      readonly label: string;
      readonly message: string;
    };

type Map2 = DeepReadonly<WayfindingMapV2>;
type Level = Map2['levels']['features'][number]['properties'];
type Place = Map2['places']['features'][number]['properties'];
type Cells = WayfindingPlaceListRow['cells'];

/** The map's levels and places, ready to look rows up in. */
function indexOf(map: Map2) {
  const buildings = new Map(
    map.buildings.features.map(({ properties }) => [properties.ref, properties]),
  );
  const levels = map.levels.features.map(({ properties }) => properties);
  const levelOf = new Map(levels.map((level) => [level.ref, level]));
  const byRef = new Map<string, Place>();
  /** The references that are numbers, by their value; and the codes, for each level. */
  const refsOf = new Map<number, string[]>();
  const codesOf = new Map<string, Map<number, string[]>>();
  const addNumber = (to: Map<number, string[]>, text: string) => {
    const value = numberIn(text);
    if (value === null) return;
    const same = to.get(value);
    if (same === undefined) to.set(value, [text]);
    else same.push(text);
  };
  /** The numbers that more than one level has as its name, short name or reference, as written. */
  const levelsOf = new Map<number, string[]>();
  const oneLevelOf = new Map<number, string[]>();
  for (const level of levels) {
    const own = new Map<number, string[]>();
    for (const text of [level.name, level.short_name, level.ref]) addNumber(own, text);
    for (const [value, texts] of own) {
      const before = levelsOf.get(value) ?? oneLevelOf.get(value);
      if (before === undefined) oneLevelOf.set(value, texts);
      else {
        before.push(...texts);
        levelsOf.set(value, before);
      }
    }
  }
  /** The places of each level by code: a Map in a Map, so no two keys can run together. */
  const byCode = new Map<string, Map<string, Place[]>>();
  for (const { properties: place } of map.places.features) {
    byRef.set(wayfindingRefKey(place.ref), place);
    addNumber(refsOf, place.ref);
    if (place.code === null) continue;
    const numbers = codesOf.get(place.level) ?? new Map<number, string[]>();
    codesOf.set(place.level, numbers);
    addNumber(numbers, place.code);
    const codes = byCode.get(place.level) ?? new Map<string, Place[]>();
    byCode.set(place.level, codes);
    const key = textKey(place.code);
    const same = codes.get(key);
    if (same === undefined) codes.set(key, [place]);
    else same.push(place);
  }
  /** Whether what the row says of the building and the level fits this level. */
  const fits = (level: Level, cells: Cells): boolean => {
    const building = level.building === null ? undefined : buildings.get(level.building);
    const is = (cell: string, names: readonly (string | null | undefined)[]) =>
      cell === '' ||
      names.some((name) => typeof name === 'string' && textKey(name) === textKey(cell));
    return (
      is(cells.level, [level.name, level.short_name, level.ref]) &&
      is(cells.building, [building?.name, building?.ref])
    );
  };
  return { levels, levelOf, levelsOf, byRef, refsOf, byCode, codesOf, fits };
}

/** The one level the row's building and level name, or why there is no one level. */
function levelOfRow(index: ReturnType<typeof indexOf>, cells: Cells): Level | string {
  const alike = shortened(cells.level, index.levelsOf);
  if (alike !== null) {
    return `A spreadsheet may have shortened the level ${quote(cells.level)}: the map has ${alike}. Use the reference.`;
  }
  const [first, ...others] = index.levels.filter((level) => index.fits(level, cells));
  const [level, building] = [quote(cells.level), quote(cells.building)];
  if (first === undefined) {
    if (cells.level === '') return `The map has no building ${building}.`;
    return cells.building === ''
      ? `The map has no level ${level}.`
      : `The map has no level ${level} in a building ${building}.`;
  }
  if (others.length === 0) return first;
  if (cells.level === '') return 'The row does not say which level the place is on.';
  return cells.building === ''
    ? `The map has more than one level ${level}. Fill in the building, or use the reference.`
    : `${building} has more than one level ${level}. Use the reference.`;
}

/**
 * The map's texts of the cell's value, in a sentence's words, when one of them is written another
 * way than the cell: the cell may stand for any of them. Null when it can only mean itself.
 */
function shortened(
  cell: string,
  byValue: ReadonlyMap<number, readonly string[]> | undefined,
): string | null {
  const value = numberIn(cell);
  const texts = value === null ? [] : (byValue?.get(value) ?? []);
  const key = textKey(cell);
  if (texts.every((text) => textKey(text) === key)) return null;
  const known = [...new Set(texts)].map(quote);
  return known.length > 3
    ? `${known.slice(0, 3).join(', ')} and ${known.length - 3} more`
    : known.join(' and ');
}

/** The one place a row names, or why there is no one place. */
function placeOfRow(index: ReturnType<typeof indexOf>, cells: Cells): Place | string {
  if (cells.reference !== '') {
    const alike = shortened(cells.reference, index.refsOf);
    if (alike !== null) {
      return `A spreadsheet may have shortened the reference ${quote(cells.reference)}: the map has ${alike}. Change this place with Edit places.`;
    }
    return (
      index.byRef.get(wayfindingRefKey(cells.reference)) ??
      `The map has no place with the reference ${quote(cells.reference)}.`
    );
  }
  if (cells.code === '') {
    return 'The row has no reference and no room code. A place is never found by its name alone.';
  }
  const level = levelOfRow(index, cells);
  if (typeof level === 'string') return level;
  const alike = shortened(cells.code, index.codesOf.get(level.ref));
  if (alike !== null) {
    return `A spreadsheet may have shortened the room code ${quote(cells.code)}: ${level.name} has ${alike}. Use the reference.`;
  }
  const [first, ...others] = index.byCode.get(level.ref)?.get(textKey(cells.code)) ?? [];
  if (first === undefined)
    return `No place on ${level.name} has the room code ${quote(cells.code)}.`;
  if (others.length === 0) return first;
  return `${others.length + 1} places on ${level.name} have the room code ${quote(cells.code)}. Use the reference.`;
}

/** The new name, or why the cell cannot be one. */
function nameOfCell(cell: string): { ok: true; name: string } | { ok: false; message: string } {
  const max = WAYFINDING_V2_LIMITS.maxNameLength;
  if (cell.length > max) {
    return {
      ok: false,
      message: `The name is ${cell.length} characters long; a place’s name has at most ${max}.`,
    };
  }
  const parsed = WayfindingPlaceNameSchema.safeParse(cell);
  return parsed.success
    ? { ok: true, name: parsed.data }
    : { ok: false, message: `The ${parsed.error.issues[0]?.message ?? 'name cannot be used'}.` };
}

function rowsLine(rows: readonly number[]): string {
  const shown = rows.slice(0, 5).join(', ');
  return rows.length > 5 ? `${shown} and ${rows.length - 5} more` : shown;
}

/**
 * What each row of a list would do to `map`, in the rows' order: one answer for each row. A blank
 * name or use leaves the place's own. Rows that name one place more than once are all refused.
 */
export function matchWayfindingPlaceList(
  map: Map2,
  rows: readonly WayfindingPlaceListRow[],
): WayfindingPlaceListMatch[] {
  const index = indexOf(map);
  const found = rows.map((row) => ({
    row,
    place: row.refusal === null ? placeOfRow(index, row.cells) : null,
  }));
  const rowsOf = new Map<Place, number[]>();
  for (const { row, place } of found) {
    if (place === null || typeof place === 'string') continue;
    const same = rowsOf.get(place);
    if (same === undefined) rowsOf.set(place, [row.row]);
    else same.push(row.row);
  }
  return found.map(({ row: { row, cells, refusal }, place }): WayfindingPlaceListMatch => {
    const none = (outcome: 'unmatched' | 'refused', message: string) => {
      return { outcome, row, label: said(cells.name || cells.code || cells.reference), message };
    };
    if (place === null) return none('refused', refusal ?? '');
    if (typeof place === 'string') return none('unmatched', place);
    const same = rowsOf.get(place) ?? [];
    if (same.length > 1) {
      return none(
        'refused',
        `Rows ${rowsLine(same)} all name the place ${place.name}. Check which row is for it, and correct or remove the others.`,
      );
    }
    const change: { name?: string; kind?: WayfindingPlaceKindV2 } = {};
    const notes: string[] = [];
    if (cells.name !== '') {
      const read = nameOfCell(cells.name);
      if (!read.ok) return none('refused', read.message);
      if (read.name !== place.name) {
        const value = numberIn(read.name);
        if (value !== null && value === numberIn(place.name)) {
          notes.push(
            `A spreadsheet may have shortened the name: ${quote(read.name)} and ${quote(place.name)} are the same number, so the map keeps ${quote(place.name)}. Change a name like this with Edit places.`,
          );
        } else change.name = read.name;
      }
    }
    if (cells.use !== '') {
      const kind = KIND_OF_USE.get(wordKey(cells.use));
      if (kind === undefined) {
        notes.push(`${quote(cells.use)} is not a use the map knows, so the use stays as it is.`);
      } else if (kind !== place.kind) change.kind = kind;
    }
    if (cells.code !== '' && textKey(cells.code) !== textKey(place.code ?? '')) {
      notes.push(
        place.code === null
          ? 'A list does not change room codes: the map has none for this place.'
          : `A list does not change room codes: the map keeps ${place.code}.`,
      );
    }
    const level = index.levelOf.get(place.level);
    const levelName = level?.name ?? place.level;
    if (level !== undefined && !index.fits(level, cells)) {
      notes.push(`A list does not move places: the map keeps this one on ${levelName}.`);
    }
    return {
      outcome: Object.keys(change).length === 0 ? 'unchanged' : 'change',
      row,
      place: {
        ref: place.ref,
        name: place.name,
        kind: place.kind,
        code: place.code,
        level: levelName,
      },
      change,
      notes,
    };
  });
}

// ------------------------------------------------------------------------------------ writing

const cellOf = (text: string): string =>
  `"${(FORMULA_START.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;

/**
 * Every place of a map, hidden ones included, as the text of a CSV file that
 * `readWayfindingPlaceList` reads back. The last column says who sees the place, for whoever the
 * file is passed on to; the reader does not know it. The byte order mark is the caller's.
 */
export function writeWayfindingPlaceList(map: Map2): string {
  const { levelOf } = indexOf(map);
  const buildings = new Map(
    map.buildings.features.map(({ properties }) => [properties.ref, properties.name]),
  );
  const rows = map.places.features.map(({ properties: place }) => {
    const level = levelOf.get(place.level);
    const building = level?.building ?? null;
    return [
      place.ref,
      building === null ? '' : (buildings.get(building) ?? building),
      level?.name ?? place.level,
      place.code ?? '',
      place.name,
      wayfindingPlaceListUse(place.kind),
      place.audience,
    ];
  });
  const header = [...WAYFINDING_PLACE_LIST_COLUMNS.map((column) => HEADINGS[column]), 'Audience'];
  return [header, ...rows]
    .map((cells) => cells.map(cellOf).join(',') + PLAYBACK_CSV_LINE_END)
    .join('');
}
