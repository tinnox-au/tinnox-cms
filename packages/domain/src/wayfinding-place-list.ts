import {
  isWayfindingEmergencyKind,
  PLAYBACK_CSV_LINE_END,
  WAYFINDING_V2_LIMITS,
  WAYFINDING_V2_PLACE_KINDS,
  WayfindingCoordinateSchema,
  WayfindingPlaceCodeV2Schema,
  WayfindingPlaceNameSchema,
  wayfindingRefKey,
  type WayfindingMapV2,
  type WayfindingPlaceAdd,
  type WayfindingPlaceKindV2,
} from '@tinnox/contracts';
import { parseDelimitedText, type CellSeparator, type DelimitedText } from './delimited-text.ts';
import { wayfindingMapCentre, type DeepReadonly } from './wayfinding-checked.ts';
import {
  createMetreGrid,
  distanceM,
  item,
  localFrame,
  toMetres,
  type MetreGrid,
} from './wayfinding-metres.ts';
import { WAYFINDING_EMERGENCY_ADD_REFUSAL, wayfindingOnLevel } from './wayfinding-place-edits.ts';

// The places of a map as a spreadsheet (docs/wayfinding-plan.md step 5.6): a CSV file is read into
// rows, each row is matched to a place or proposes a new one, and what it would do is said. Nothing here
// changes a map: a caller turns the changes a member kept into edits of the map.
//
// The file comes from outside, so everything in it is text and nothing more:
// - it is read by hand, with ceilings on its rows, columns and cells (the caller holds its bytes);
// - a cell that begins with `=`, `+`, `-` or `@` is that text. The writer guards such a cell so
//   that no spreadsheet runs it, and the reader takes the guard off again;
// - text of the file that goes into a sentence is cut short and loses its invisible characters.
//
// A row finds its place by the reference, or else by the room code on the level it names. It is
// never found by its name. Only a row without a reference or a matching code can add a place,
// always hidden. A list changes only an existing place's name and use, never its position or audience.

export const WAYFINDING_PLACE_LIST_LIMITS = Object.freeze({
  /** The file, in bytes. Held where the file is read, before it is text. */
  maxBytes: 1024 * 1024,
  /** Rows under the header row that say something. */
  maxRows: 5_000,
  maxColumns: 100,
  /** A cell of a column that is read, in characters. */
  maxCellLength: 500,
});

/** The download columns, in order. Coordinates are read only. */
export const WAYFINDING_PLACE_LIST_COLUMNS = [
  'reference',
  'building',
  'level',
  'code',
  'name',
  'use',
] as const;
const READ_COLUMNS = [...WAYFINDING_PLACE_LIST_COLUMNS, 'latitude', 'longitude'] as const;
export type WayfindingPlaceListColumn = (typeof READ_COLUMNS)[number];

const HEADINGS: { readonly [C in WayfindingPlaceListColumn]: string } = {
  reference: 'Reference',
  building: 'Building',
  level: 'Level',
  code: 'Room code',
  name: 'Name',
  use: 'Use',
  latitude: 'Latitude',
  longitude: 'Longitude',
};

/** The headings each column is known by, as `wordKey` writes them. */
const HEADING_WORDS: { readonly [C in WayfindingPlaceListColumn]: readonly string[] } = {
  reference: ['reference', 'ref', 'place reference', 'place ref'],
  building: ['building', 'building name', 'building code', 'block'],
  level: ['level', 'level name', 'floor', 'floor name', 'storey'],
  code: ['room code', 'code', 'place code', 'room number', 'room no', 'room', 'number', 'door'],
  name: ['name', 'place name', 'room name', 'shop name', 'shop', 'tenant', 'tenant name'],
  use: ['use', 'room use', 'usage', 'type', 'room type', 'place type', 'kind', 'place kind'],
  latitude: ['latitude', 'lat'],
  longitude: ['longitude', 'lon', 'lng', 'long'],
};
const COLUMN_OF_HEADING: ReadonlyMap<string, WayfindingPlaceListColumn> = new Map(
  READ_COLUMNS.flatMap((column) => HEADING_WORDS[column].map((word) => [word, column] as const)),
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
  /** Blank for an absent download column. Coordinates are present only when the heading is. */
  readonly cells: Readonly<
    Record<(typeof WAYFINDING_PLACE_LIST_COLUMNS)[number], string> & {
      latitude?: string;
      longitude?: string;
    }
  >;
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
  if (
    (missing('reference', 'code') && (missing('latitude') || missing('longitude'))) ||
    missing('name', 'use')
  ) {
    return refuse(
      missing('reference', 'code')
        ? 'The first row must name the columns. Include Reference or Room code to find a place, or Latitude and Longitude to add one, and Name or Use.'
        : 'The first row must name the columns: Reference or Room code to find each place, and Name or Use for what to change.',
      headerAt + 1,
    );
  }
  for (const column of READ_COLUMNS) {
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
    const cells = {
      reference: '',
      building: '',
      level: '',
      code: '',
      name: '',
      use: '',
      ...(missing('latitude') ? {} : { latitude: '' }),
      ...(missing('longitude') ? {} : { longitude: '' }),
    };
    let refusal: string | null = null;
    values.forEach((value, place) => {
      const column = columns[place];
      if (column !== undefined) {
        cells[column] = value.replace(GUARDED, '');
        if (value.length > maxCellLength) {
          refusal = `Its ${HEADINGS[column]} is over ${maxCellLength} characters long.`;
        } else if (twoLines.has(`${at} ${place}`)) {
          refusal =
            column === 'latitude' || column === 'longitude'
              ? `Its ${HEADINGS[column]} holds a line break. Check for a quotation mark that joined two rows.`
              : TWO_LINES;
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

/** A proposed place. The editor gives it a random reference when making the edit. */
interface Addition {
  readonly outcome: 'add';
  readonly row: number;
  readonly to: WayfindingPlaceAdd['to'];
  /** The level's name, beside the reference in `to`. */
  readonly level: string;
  /** The coordinates as written, including trailing zeroes, with a note when imprecise. */
  readonly message: string;
}

export type WayfindingPlaceListMatch =
  | Addition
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
  // A new place has no reference to use.
  const isNew = Boolean(cells.latitude && cells.longitude);
  const instead = 'Add the place with Edit places.';
  const alike = shortened(cells.level, index.levelsOf);
  if (alike !== null) {
    return `A spreadsheet may have shortened the level ${quote(cells.level)}: the map has ${alike}. ${isNew ? instead : 'Use the reference.'}`;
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
    ? `The map has more than one level ${level}. ${isNew ? 'Fill in the building, or add the place with Edit places.' : 'Fill in the building, or use the reference.'}`
    : `${building} has more than one level ${level}. ${isNew ? instead : 'Use the reference.'}`;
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

/** The one place a row names, the level it may add one to, or why neither is possible. */
function placeOfRow(
  index: ReturnType<typeof indexOf>,
  cells: Cells,
): Place | { newOn: Level } | string {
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
  const coordinates = cells.latitude !== undefined || cells.longitude !== undefined;
  if (cells.code === '' && !coordinates) {
    return 'The row has no reference and no room code. A place is never found by its name alone.';
  }
  const level = levelOfRow(index, cells);
  if (typeof level === 'string') return level;
  if (cells.code === '') return { newOn: level };
  const alike = shortened(cells.code, index.codesOf.get(level.ref));
  if (alike !== null) {
    return `A spreadsheet may have shortened the room code ${quote(cells.code)}: ${level.name} has ${alike}. Use the reference.`;
  }
  const [first, ...others] = index.byCode.get(level.ref)?.get(textKey(cells.code)) ?? [];
  if (first === undefined) {
    return cells.latitude || cells.longitude
      ? { newOn: level }
      : `No place on ${level.name} has the room code ${quote(cells.code)}.`;
  }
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

/** Only a new place needs coordinates. No list moves a place found by reference or code. */
function addition(
  row: number,
  cells: Cells,
  level: Level,
  onLevel: ReturnType<typeof wayfindingOnLevel>,
): Addition | string {
  const { latitude, longitude } = cells;
  if (!latitude || !longitude) return 'To add a place, fill in both Latitude and Longitude.';
  const degrees = /^[+-]?\d+\.\d+$/u;
  if (!degrees.test(latitude) || !degrees.test(longitude)) {
    return 'Write Latitude and Longitude in decimal degrees with a dot, for example -30.00001 and 135.00010.';
  }
  const position = WayfindingCoordinateSchema.safeParse([Number(longitude), Number(latitude)]);
  if (!position.success) {
    const limit = WAYFINDING_V2_LIMITS.maxLatitude;
    return `Latitude must be between -${limit} and ${limit} and Longitude between -180 and 180. Check the order of the columns.`;
  }
  const name = nameOfCell(cells.name);
  if (!name.ok) return name.message;
  const kind = KIND_OF_USE.get(wordKey(cells.use));
  if (kind === undefined) {
    return cells.use === ''
      ? 'To add a place, fill in its Use.'
      : `${quote(cells.use)} is not a use the map knows. Choose a known use to add a place.`;
  }
  if (isWayfindingEmergencyKind(kind)) return WAYFINDING_EMERGENCY_ADD_REFUSAL;
  const code = WayfindingPlaceCodeV2Schema.safeParse(cells.code);
  if (!code.success) {
    return cells.code.length > WAYFINDING_V2_LIMITS.maxCodeLength
      ? `A room code can have at most ${WAYFINDING_V2_LIMITS.maxCodeLength} characters.`
      : `The ${code.error.issues[0]?.message ?? 'room code cannot be used'}.`;
  }
  if (!onLevel(position.data))
    return `The position is outside the outline of ${level.name}. Check the level and coordinates.`;
  const coarse = [latitude, longitude].some((cell) => cell.length - cell.indexOf('.') - 1 < 5);
  return {
    outcome: 'add',
    row,
    level: level.name,
    to: {
      level: level.ref,
      position: position.data,
      name: name.name,
      code: code.data,
      kind,
      audience: 'hidden',
      hours: null,
      category: null,
    },
    message: `Latitude ${said(latitude)}, Longitude ${said(longitude)}.${coarse ? ' The position may be 10 m off or more.' : ''}`,
  };
}

/** A name or a code on one level. A level reference never contains a space. */
const levelKey = (level: string, text: string) => `${level} ${textKey(text)}`;

/**
 * Compare only namesakes on one level, in the same local metres as the editor. `codes`: how many
 * rows would add a place with each code, also the rows that are refused for another reason.
 */
function withoutDuplicates(
  map: Map2,
  matches: WayfindingPlaceListMatch[],
  codes: ReadonlyMap<string, number>,
): WayfindingPlaceListMatch[] {
  const added = matches.filter((match) => match.outcome === 'add');
  if (added.length === 0) return matches;
  const frame = localFrame(wayfindingMapCentre(map));
  const points = added.map(({ to }) => toMetres(frame, ...to.position));
  const byName = new Map<string, MetreGrid>();
  const refused = new Map<number, string>();
  for (const [i, { row, to }] of added.entries()) {
    if (to.code !== null && (codes.get(levelKey(to.level, to.code)) ?? 0) > 1) {
      refused.set(
        row,
        'More than one new place has this room code on this level. Keep one or correct the codes.',
      );
    }
    const name = levelKey(to.level, to.name);
    const grid = byName.get(name) ?? createMetreGrid(1);
    byName.set(name, grid);
    const point = item(points, i);
    grid.near(point, 1, (n) => {
      // A paste can repeat the same place thousands of times. Once both are out, skip the distance.
      const other = item(added, n).row;
      if (refused.has(row) && refused.has(other)) return;
      if (distanceM(point, item(points, n)) > 1) return;
      const message =
        'Two new places with this name are within 1 m of each other on this level. Check both rows.';
      refused.set(row, message);
      refused.set(other, message);
    });
    // Keep even refused rows in the comparison. A third row can match the second alone.
    grid.addPoint(point, i);
  }
  // The name on the map, and the name this list gives: a member may leave the rename out.
  const renamed = new Map<string, string>();
  for (const match of matches) {
    if (match.outcome === 'change' && match.change.name !== undefined) {
      renamed.set(match.place.ref, match.change.name);
    }
  }
  for (const { geometry, properties } of map.places.features) {
    const point = toMetres(frame, ...geometry.coordinates);
    for (const [name, message] of [
      [
        renamed.get(properties.ref),
        'Another row gives this name to a place within 1 m on this level. Check both rows.',
      ],
      [
        properties.name,
        'This place is already on the map. A place with this name is within 1 m on this level.',
      ],
    ] as const) {
      const grid = name === undefined ? undefined : byName.get(levelKey(properties.level, name));
      grid?.near(point, 1, (n) => {
        if (distanceM(point, item(points, n)) <= 1) refused.set(item(added, n).row, message);
      });
    }
  }
  return matches.map((match) => {
    const message = refused.get(match.row);
    return match.outcome === 'add' && message !== undefined
      ? { outcome: 'refused', row: match.row, label: said(match.to.name), message }
      : match;
  });
}

/**
 * What each row of a list would do to `map`, in the rows' order: one answer for each row. A blank
 * name or use leaves an existing place's own. Rows that name one place more than once are all refused.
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
  const outlines = new Map<string, ReturnType<typeof wayfindingOnLevel>>();
  const codes = new Map<string, number>();
  for (const { row, place } of found) {
    if (place === null || typeof place === 'string') continue;
    if ('newOn' in place) {
      if (row.cells.code === '') continue;
      const code = levelKey(place.newOn.ref, row.cells.code);
      codes.set(code, (codes.get(code) ?? 0) + 1);
      continue;
    }
    const same = rowsOf.get(place);
    if (same === undefined) rowsOf.set(place, [row.row]);
    else same.push(row.row);
  }
  const matches = found.map(({ row: { row, cells, refusal }, place }): WayfindingPlaceListMatch => {
    const none = (outcome: 'unmatched' | 'refused', message: string) => {
      return { outcome, row, label: said(cells.name || cells.code || cells.reference), message };
    };
    if (place === null) return none('refused', refusal ?? '');
    if (typeof place === 'string') return none('unmatched', place);
    if ('newOn' in place) {
      const { ref } = place.newOn;
      const onLevel = outlines.get(ref) ?? wayfindingOnLevel(map, ref);
      outlines.set(ref, onLevel);
      const proposed = addition(row, cells, place.newOn, onLevel);
      return typeof proposed === 'string' ? none('refused', proposed) : proposed;
    }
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
    } else if (cells.latitude || cells.longitude) {
      notes.push('A list does not move places. The coordinates are ignored.');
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
  return withoutDuplicates(map, matches, codes);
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
