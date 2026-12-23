import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { WayfindingMapV2Schema } from '@tinnox/contracts';
import { parseDelimitedText, type CellSeparator } from './delimited-text.ts';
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

/** The same behind a header row that is read, so that the rows and the match are reached. */
const hostileList = fc.oneof(
  hostileText,
  hostileText.map((text) => `Reference,Building,Level,Room code,Name,Use\n${text}`),
);

/** What a cell keeps of a file: all but quotes, white space, separators and byte order marks. */
const substance = (text: string, separator: CellSeparator) =>
  text.replaceAll('"', '').replaceAll(separator, '').replace(/\s/gu, '');

describe('delimited text', () => {
  it('gives the cells of a file, in order, and nothing the file does not hold', () => {
    fc.assert(
      fc.property(hostileText, separatorArb, (text, separator) => {
        const cells = parseDelimitedText(text, separator).rows.flat().join('');
        expect(substance(cells, separator)).toBe(substance(text, separator));
      }),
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
          expect(parseDelimitedText(text, separator)).toEqual({ rows, openQuoteRow: null });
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
