import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DIRECTORY_ARROWS,
  DIRECTORY_LIMITS,
  DIRECTORY_SORTS,
  DIRECTORY_TEXT_SIZES,
  DirectorySettingsSchema,
  type DirectorySettings,
} from '@tinnox/contracts';
import { sameJson } from './push.ts';

// CMS-142 (docs/portal-v2/directory-app-plan.md sections 1, 6.1 and 11 Q2 a), and D11: every run
// draws a fresh seed, and a failure prints the seed and the shrunk counterexample. A
// counterexample is committed below as a plain example test with its fix, never as a seed or path.
//
// The push comparison decides whether a screen shows "push needed". A stored jsonb value comes
// back with its keys in another order, which must not count as a change; any one change to a
// directory's rows, columns or numbers, or to a flat app's settings, must.

type Flat = Readonly<Record<string, string | boolean>>;

/** Printable ASCII, trimmed, as `appTextSchema` stores a text. */
const textArb = (max: number) => fc.string({ maxLength: max }).map((text) => text.trim());
const colourArb = fc.constantFrom('#000000', '#ffffff', '#1a2b3c', '#334455');
const KINDS = [
  ['text'],
  ['text', 'text'],
  ['arrow', 'text'],
  ['text', 'arrow'],
  ['text', 'text', 'text'],
  ['arrow', 'text', 'text'],
  ['text', 'arrow', 'text'],
  ['text', 'text', 'arrow'],
] as const;
const cellArb = (kind: 'text' | 'arrow'): fc.Arbitrary<string> =>
  kind === 'arrow' ? fc.constantFrom(...DIRECTORY_ARROWS) : textArb(16);
const slotsArb = fc.integer({
  min: DIRECTORY_LIMITS.minRowSlots,
  max: DIRECTORY_LIMITS.maxRowSlots,
});

/** A directory's settings as `DirectorySettingsSchema` accepts them, up to 100 rows of 3 cells. */
const directoryArb: fc.Arbitrary<DirectorySettings> = fc.constantFrom(...KINDS).chain((kinds) =>
  fc.record({
    title: textArb(DIRECTORY_LIMITS.title),
    columns: fc.tuple(
      ...kinds.map((kind) => fc.record({ kind: fc.constant(kind), header: textArb(12) })),
    ),
    rows: fc.array(fc.tuple(...kinds.map(cellArb)), { maxLength: DIRECTORY_LIMITS.rows }),
    sort: fc.constantFrom(...DIRECTORY_SORTS),
    textColour: colourArb,
    backgroundColour: colourArb,
    titleBarColour: colourArb,
    titleTextColour: colourArb,
    headerRowColour: colourArb,
    headerTextColour: colourArb,
    rowStripeColour: colourArb,
    rowSlots: fc.oneof(fc.constant('auto' as const), slotsArb),
    textSize: fc.constantFrom(...DIRECTORY_TEXT_SIZES),
    pageSeconds: fc.integer({
      min: DIRECTORY_LIMITS.minPageSeconds,
      max: DIRECTORY_LIMITS.maxPageSeconds,
    }),
  }),
);

/** A flat app's settings (strings and booleans), with keys an object's prototype also has. */
const flatArb: fc.Arbitrary<Flat> = fc.dictionary(
  fc.oneof(fc.string({ maxLength: 8 }), fc.constantFrom('__proto__', 'constructor', 'toString')),
  fc.oneof(fc.string({ maxLength: 8 }), fc.boolean()),
  { maxKeys: 8 },
);

function pick<T>(g: fc.GeneratorValue, items: readonly T[]): T {
  const item = items[g(fc.nat, { max: items.length - 1 })];
  if (item === undefined) throw new Error('unreachable');
  return item;
}

/** `value` with the keys of every object, at any depth, in an order the run draws. */
function reordered(g: fc.GeneratorValue, value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => reordered(g, item));
  if (typeof value !== 'object' || value === null) return value;
  const entries = Object.entries(value);
  return Object.fromEntries(
    g(fc.shuffledSubarray, entries, { minLength: entries.length }).map(([key, inner]) => [
      key,
      reordered(g, inner),
    ]),
  );
}

/** `list` with the item at `index` replaced. */
function withItem<T>(list: readonly T[], index: number, item: T): T[] {
  return list.map((old, i) => (i === index ? item : old));
}

/** `s` with exactly one change, which the run draws from those that apply to it. */
function changedOnce(g: fc.GeneratorValue, s: DirectorySettings): DirectorySettings {
  const column = g(fc.nat, { max: s.columns.length - 1 });
  const old = s.columns[column];
  if (old === undefined) throw new Error('unreachable');
  const at = g(fc.nat, { max: s.rows.length });
  const changes: (() => DirectorySettings)[] = [
    // A column's header, then its kind.
    () => ({ ...s, columns: withItem(s.columns, column, { ...old, header: `${old.header}!` }) }),
    () => ({
      ...s,
      columns: withItem(s.columns, column, {
        ...old,
        kind: old.kind === 'text' ? ('arrow' as const) : ('text' as const),
      }),
    }),
    // A row added anywhere, the end included.
    () => ({
      ...s,
      rows: [...s.rows.slice(0, at), s.columns.map((c) => g(cellArb, c.kind)), ...s.rows.slice(at)],
    }),
    // A number.
    () => ({ ...s, pageSeconds: s.pageSeconds + 1 }),
    () => ({
      ...s,
      rowSlots:
        s.rowSlots === 'auto'
          ? g(() => slotsArb)
          : pick<'auto' | number>(g, ['auto', s.rowSlots + 1]),
    }),
  ];
  if (s.rows.length > 0) {
    const r = g(fc.nat, { max: s.rows.length - 1 });
    const row = s.rows[r] ?? [];
    // A cell edited, then a row removed.
    changes.push(
      () => ({
        ...s,
        rows: withItem(s.rows, r, withItem(row, column, `${row[column] ?? ''}x`)),
      }),
      () => ({ ...s, rows: s.rows.filter((_, i) => i !== r) }),
    );
    // Two rows swapped, when some row differs from this one (cells are strings: no keys to order).
    const others = s.rows.flatMap((other, i) =>
      JSON.stringify(other) === JSON.stringify(row) ? [] : [{ other, i }],
    );
    if (others.length > 0) {
      const { other, i } = pick(g, others);
      changes.push(() => ({ ...s, rows: withItem(withItem(s.rows, r, other), i, row) }));
    }
  }
  return pick(g, changes)();
}

/** A flat app's settings with one value changed, one key removed or one key added. */
function flatChangedOnce(g: fc.GeneratorValue, s: Flat): Flat {
  const keys = Object.keys(s);
  const changes: (() => Flat)[] = [() => ({ ...s, [`${keys.join('')}+`]: g(fc.boolean) })];
  if (keys.length > 0) {
    const key = pick(g, keys);
    const value = s[key];
    changes.push(
      () => ({ ...s, [key]: typeof value === 'string' ? `${value}x` : !value }),
      () => ({ ...s, [key]: typeof value === 'string' ? value === 'true' : String(value) }),
      () => Object.fromEntries(Object.entries(s).filter(([k]) => k !== key)),
    );
  }
  return pick(g, changes)();
}

/** As the value comes back from the database: through JSON text, keys in another order. */
const stored = (g: fc.GeneratorValue, value: unknown): unknown =>
  reordered(g, JSON.parse(JSON.stringify(value)));

function expectSame(a: unknown, b: unknown, same: boolean): void {
  expect(sameJson(a, b)).toBe(same);
  expect(sameJson(b, a)).toBe(same);
}

describe('sameJson: properties (CMS-142)', () => {
  it('draws directory settings the schema accepts', () => {
    fc.assert(
      fc.property(directoryArb, (settings) => {
        expect(DirectorySettingsSchema.safeParse(settings).error?.issues).toBeUndefined();
      }),
    );
  });

  it('takes any JSON value with its keys reordered at any depth as the same', () => {
    fc.assert(
      fc.property(fc.oneof(directoryArb, flatArb, fc.jsonValue()), fc.gen(), (value, g) => {
        expectSame(value, stored(g, value), true);
      }),
    );
  });

  it('sees exactly one change to a directory, whatever the order of the keys', () => {
    fc.assert(
      fc.property(directoryArb, fc.gen(), (settings, g) => {
        const changed = changedOnce(g, settings);
        expectSame(settings, changed, false);
        expectSame(stored(g, settings), stored(g, changed), false);
      }),
    );
  });

  it('sees exactly one change to flat settings, whatever the order of the keys', () => {
    fc.assert(
      fc.property(flatArb, fc.gen(), (settings, g) => {
        const changed = flatChangedOnce(g, settings);
        expectSame(settings, changed, false);
        expectSame(stored(g, settings), stored(g, changed), false);
      }),
    );
  });
});
