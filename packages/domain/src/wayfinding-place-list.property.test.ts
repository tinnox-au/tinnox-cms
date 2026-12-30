import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  isWayfindingEmergencyKind,
  WayfindingMapV2Schema,
  WayfindingPlaceEditSchema,
} from '@tinnox/contracts';
import { parseDelimitedText, type CellSeparator, type DelimitedText } from './delimited-text.ts';
import {
  matchWayfindingPlaceList,
  readWayfindingPlaceList,
  WAYFINDING_PLACE_LIST_LIMITS,
  writeWayfindingPlaceList,
} from './wayfinding-place-list.ts';
import { placeV2, wayfindingV2Fixture } from './wayfinding-v2.test-support.ts';

// Every run draws a fresh seed (D11); a counterexample is committed as a plain example test.

const separatorArb = fc.constantFrom<CellSeparator>(',', ';', '\t');

/** Text of a stranger's file: mostly the characters that mean something to the reader. */
const hostileText = fc
  .array(
    fc.oneof(
      { weight: 6, arbitrary: fc.constantFrom('"', ',', ';', '\t', '\n', '\r', '\r\n', ' ', "'") },
      {
        weight: 3,
        arbitrary: fc.constantFrom(
          'Reference',
          'Room code',
          'Name',
          'Use',
          'Level',
          'Building',
          '1.01',
          'L1',
          'reception',
          'room',
          '=1+1',
          '__proto__',
          'constructor',
          '\uFEFF',
          '\u202E',
          '\uD800',
        ),
      },
      { weight: 1, arbitrary: fc.string({ unit: 'binary', maxLength: 5 }) },
    ),
    { maxLength: 200 },
  )
  .map((parts) => parts.join(''));

/** Short text of the few characters a reader can go wrong on, so that most of it has a quote in it. */
const quoteText = fc.string({
  unit: fc.constantFrom('"', '"', '"', ',', '\n', '\r\n', ' ', 'a', 'b'),
  minLength: 4,
  maxLength: 24,
});

/** A stranger's text behind a header row that is read, so that the rows and the match are reached. */
const hostileList = fc.oneof(
  hostileText,
  hostileText.map((text) => `Reference,Building,Level,Room code,Name,Use\n${text}`),
);

/**
 * The reader's rules said a second way, a cell at a time: a cell in quotes, a plain cell that
 * begins with a quoted part, a quote that nothing closes, or plain text.
 */
function cellByCell(text: string, separator: CellSeparator): DelimitedText {
  const body = text.replace(/^\uFEFF/u, '');
  const lead = `(?:(?!${separator}|[\\r\\n])\\s)*`;
  const quoted = new RegExp(`${lead}"((?:[^"]|"")*)"(?!")`, 'uy');
  const opened = new RegExp(`${lead}"`, 'uy');
  const plain = new RegExp(`[^${separator}\\r\\n]*`, 'uy');
  const ends = new RegExp(` *(?:${separator}|[\\r\\n]|$)`, 'uy');
  const next = new RegExp(`${separator}|\\r\\n|[\\r\\n]`, 'uy');
  let at = 0;
  const take = (pattern: RegExp): RegExpExecArray | null => {
    pattern.lastIndex = at;
    const found = pattern.exec(body);
    if (found !== null) at += found[0].length;
    return found;
  };
  const rows: string[][] = [[]];
  let openQuoteRow: number | null = null;
  const twoLineCells: [number, number][] = [];
  for (;;) {
    const start = at;
    let cell: string;
    const whole = take(quoted);
    if (whole !== null) {
      ends.lastIndex = at;
      const alone = ends.test(body);
      if (!alone && /[\r\n]/u.test(whole[0])) openQuoteRow ??= rows.length - 1;
      take(plain);
      cell = alone ? (whole[1] ?? '').replaceAll('""', '"') : body.slice(start, at);
    } else if (take(opened) !== null) {
      openQuoteRow ??= rows.length - 1;
      cell = body.slice(at).replaceAll('""', '"');
      at = body.length;
    } else cell = take(plain)?.[0] ?? '';
    if (/[\r\n]/u.test(cell)) twoLineCells.push([rows.length - 1, rows.at(-1)?.length ?? 0]);
    rows.at(-1)?.push(cell.replace(/[\r\n]+/gu, ' ').trim());
    const end = take(next)?.[0];
    if (end === undefined) return { rows, openQuoteRow, twoLineCells };
    if (end !== separator) rows.push([]);
  }
}

describe('delimited text', () => {
  it('gives each cell of a file in its own row and place, and names a quote that runs over rows', () => {
    fc.assert(
      fc.property(fc.oneof(quoteText, hostileText), separatorArb, (text, separator) => {
        expect(parseDelimitedText(text, separator)).toEqual(cellByCell(text, separator));
      }),
      { numRuns: 1_000 },
    );
  });

  it('reads back the cells any spreadsheet writes, whatever they hold', () => {
    const cell = fc
      .string({ unit: fc.constantFrom('a', '"', ',', ';', '\t', '=', "'", ' ', 'é'), maxLength: 8 })
      .map((text) => text.trim());
    fc.assert(
      fc.property(
        fc.array(fc.array(cell, { minLength: 1, maxLength: 5 }), { minLength: 1, maxLength: 8 }),
        separatorArb,
        fc.constantFrom('\n', '\r\n', '\r'),
        (rows, separator, lineEnd) => {
          const text = rows
            .map((row) => row.map((value) => `"${value.replaceAll('"', '""')}"`).join(separator))
            .join(lineEnd);
          expect(parseDelimitedText(text, separator)).toEqual({
            rows,
            openQuoteRow: null,
            twoLineCells: [],
          });
        },
      ),
    );
  });
});

describe('a place list from a stranger', () => {
  it('is read and matched, or refused with a sentence, and never throws', () => {
    const map = wayfindingV2Fixture();
    const refs = new Set(map.places.features.map(({ properties }) => properties.ref));
    fc.assert(
      fc.property(hostileList, (text) => {
        const list = readWayfindingPlaceList(text);
        if (!list.ok) {
          expect(list.message).toMatch(/\.$/u);
          expect(list.message.length).toBeLessThan(300);
          return;
        }
        const matches = matchWayfindingPlaceList(map, list.rows);
        expect(matches.map(({ row }) => row)).toEqual(list.rows.map(({ row }) => row));
        const changed = new Set<string>();
        for (const match of matches) {
          if ('message' in match) {
            expect(match.message.length).toBeLessThan(300);
            continue;
          }
          // One row for one place of the map, and never a change to anything but a name or a use.
          expect(refs.has(match.place.ref)).toBe(true);
          expect(changed.has(match.place.ref)).toBe(false);
          changed.add(match.place.ref);
          expect(['name', 'kind']).toEqual(expect.arrayContaining(Object.keys(match.change)));
          // What it changes, put into the map, still is a map.
          const next = structuredClone(map);
          for (const { properties } of next.places.features) {
            if (properties.ref === match.place.ref) Object.assign(properties, match.change);
          }
          expect(WayfindingMapV2Schema.safeParse(next).success).toBe(true);
        }
      }),
    );
  });

  it('is what the writer wrote: any name and code comes back as no change', () => {
    const text = fc
      .string({ unit: fc.constantFrom('a', '1', '=', '+', '-', '@', "'", '"', ',', ' ', '＝') })
      .map((value) => value.trim())
      .filter((value) => value !== '');
    fc.assert(
      fc.property(fc.array(fc.tuple(text, text), { minLength: 1, maxLength: 6 }), (places) => {
        const map = wayfindingV2Fixture();
        map.places.features = places.map(([name, code], at) =>
          placeV2(`p${at}`, 'g', 'room', name, [10, 3], { code }),
        );
        const list = readWayfindingPlaceList(writeWayfindingPlaceList(map));
        const matches = list.ok ? matchWayfindingPlaceList(map, list.rows) : [];
        expect(matches).toHaveLength(places.length);
        for (const match of matches)
          expect(match).toMatchObject({ outcome: 'unchanged', notes: [] });
      }),
    );
  });

  // Real headroom on a loaded machine for what takes well under a second alone.
  it.each([
    ['quotes', '"'],
    ['pairs of quotes and spaces', '"" '],
    ['separators', ','],
    ['line breaks', '\n'],
    ['spaces', ' '],
    ['one long line', 'a'],
  ])('takes a file of the largest size made of %s in under 5 s', (_, unit) => {
    const { maxBytes } = WAYFINDING_PLACE_LIST_LIMITS;
    const text = `Code,Name\n${unit.repeat(maxBytes / unit.length)}`;
    const started = performance.now();
    const list = readWayfindingPlaceList(text);
    if (list.ok) matchWayfindingPlaceList(wayfindingV2Fixture(), list.rows);
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});

describe('coordinate columns in a place list', () => {
  it('never throws on unfamiliar coordinates, delimiters or broken text', () => {
    const map = wayfindingV2Fixture();
    fc.assert(
      fc.property(hostileText, hostileText, separatorArb, (lat, lon, by) => {
        const header = ['Level', 'Name', 'Use', 'Latitude', 'Long'].join(by);
        const row = ['L1', 'Studio', 'Room', lat, lon].join(by);
        const list = readWayfindingPlaceList(`${header}\n${row}`);
        if (list.ok) {
          const result = matchWayfindingPlaceList(map, list.rows);
          expect(result.map(({ row }) => row)).toEqual(list.rows.map(({ row }) => row));
        } else expect(list.message).toMatch(/\.$/u);
      }),
      { numRuns: 500 },
    );
  });

  it('only changes names or uses, and every addition is a valid hidden, non-emergency place', () => {
    const map = wayfindingV2Fixture();
    const cell = fc.string({ unit: 'binary', maxLength: 20 });
    const line = fc
      .tuple(
        fc.constantFrom('', '', 'plant-room', 'reception', 'unknown'),
        fc.constantFrom('GF', 'L1'),
        fc.constantFrom('', '1.01', 'B-5'),
        fc.oneof(cell, fc.constant('Lab')),
        fc.oneof(
          cell,
          fc.constantFrom('room', 'office', 'defibrillator', 'first aid', 'assembly area'),
        ),
        fc.constantFrom('public', 'hidden', 'remove'),
      )
      .map((cells) =>
        [...cells, '-30.00001', '135.00010'].map((c) => `"${c.replaceAll('"', '""')}"`).join(','),
      );
    fc.assert(
      fc.property(fc.array(line, { maxLength: 15 }), (rows) => {
        const list = readWayfindingPlaceList(
          [
            'Reference,Level,Code,Name,Use,Audience,Latitude,Longitude',
            ...rows,
            ',L1,,Certain addition,shop,public,-30.00001,135.00032',
          ].join('\n'),
        );
        if (!list.ok) throw new Error('a quoted list must read');
        const matches = matchWayfindingPlaceList(map, list.rows);
        expect(matches.at(-1)?.outcome).toBe('add');
        for (const match of matches) {
          if (match.outcome === 'add') {
            expect(match.to.audience).toBe('hidden');
            expect(isWayfindingEmergencyKind(match.to.kind)).toBe(false);
            expect(
              WayfindingPlaceEditSchema.safeParse({ edit: 'add', ref: 'new', to: match.to })
                .success,
            ).toBe(true);
          } else if ('change' in match) {
            expect(Object.keys(match.change).every((key) => key === 'name' || key === 'kind')).toBe(
              true,
            );
          }
        }
      }),
      { numRuns: 300 },
    );
  });
});
