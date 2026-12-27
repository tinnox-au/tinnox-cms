import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ChangedFields } from './patchOf.ts';
import { patchOf, sameValue, sendChanges, SENT_TOGETHER } from './patchOf.ts';

// EAX-07, D24 (adoption plan step 41b): a PATCH sends only the fields that changed. D11: every
// run of the properties below draws a fresh seed; a counterexample a failure prints is added as
// a plain example test beside its fix, never as a seed or a path.

describe('sameValue: what counts as a change', () => {
  it('compares arrays element by element, in order', () => {
    expect(sameValue(['a', 'b'], ['a', 'b'])).toBe(true);
    expect(sameValue(['a', 'b'], ['b', 'a'])).toBe(false);
    expect(sameValue(['a'], ['a', 'a'])).toBe(false);
    expect(sameValue([], [])).toBe(true);
    expect(sameValue([], {})).toBe(false);
  });

  it('compares objects key by key, nested ones included (a canvas, working hours, app content)', () => {
    expect(sameValue({ width: 1920, height: 1080 }, { height: 1080, width: 1920 })).toBe(true);
    expect(sameValue({ width: 1920, height: 1080 }, { width: 1920, height: 1081 })).toBe(false);
    const day = { start: '09:00', end: '17:00' };
    expect(sameValue([day, null], [{ ...day }, null])).toBe(true);
    expect(sameValue([day, null], [null, { ...day }])).toBe(false);
    expect(sameValue({ settings: { a: [1, 2] } }, { settings: { a: [1, 2] } })).toBe(true);
  });

  it('tells null (a field cleared) from a value, and a key holding undefined from none, as JSON does', () => {
    expect(sameValue(null, null)).toBe(true);
    expect(sameValue(null, '')).toBe(false);
    expect(sameValue(null, 0)).toBe(false);
    expect(sameValue(null, {})).toBe(false);
    expect(sameValue(null, undefined)).toBe(false);
    // JSON drops a key that holds undefined, so it arrives as no key at all.
    expect(sameValue({ a: 1, b: undefined }, { a: 1 })).toBe(true);
  });
});

describe('patchOf (EAX-07, D24)', () => {
  const stored = {
    name: 'Lobby',
    description: null as string | null,
    tagIds: ['t1', 't2'],
    canvas: { width: 1920, height: 1080 },
    alertBackOnline: true,
    sound: { muted: true, volume: 50 },
  };

  it('is null when nothing differs, also for equal values that are other objects', () => {
    expect(patchOf(stored, stored)).toBeNull();
    expect(patchOf(stored, structuredClone(stored))).toBeNull();
  });

  it('a one-field edit sends one key', () => {
    expect(patchOf(stored, { ...stored, name: 'Foyer' })).toEqual({ name: 'Foyer' });
    expect(patchOf(stored, { ...stored, alertBackOnline: false })).toEqual({
      alertBackOnline: false,
    });
    expect(patchOf(stored, { ...stored, canvas: { width: 1920, height: 1200 } })).toEqual({
      canvas: { width: 1920, height: 1200 },
    });
    expect(patchOf(stored, { ...stored, tagIds: ['t1'] })).toEqual({ tagIds: ['t1'] });
  });

  it('sends a field cleared as null, and a field set from null', () => {
    expect(patchOf({ ...stored, description: 'Old' }, stored)).toEqual({ description: null });
    expect(patchOf(stored, { ...stored, description: 'New' })).toEqual({ description: 'New' });
  });

  it('sends the two sides of a media window together (SENT_TOGETHER: MediaPatchSchema takes them only so)', () => {
    expect(SENT_TOGETHER).toContainEqual(['availableFrom', 'availableUntil']);
    const window: { name: string; availableFrom: string | null; availableUntil: string | null } = {
      name: 'Poster',
      availableFrom: null,
      availableUntil: '2026-12-24T17:00',
    };
    expect(patchOf(window, { ...window, availableUntil: null })).toEqual({
      availableFrom: null,
      availableUntil: null,
    });
    expect(patchOf(window, { ...window, availableFrom: '2026-12-01T09:00' })).toEqual({
      availableFrom: '2026-12-01T09:00',
      availableUntil: '2026-12-24T17:00',
    });
    expect(patchOf(window, { ...window, name: 'Winter' })).toEqual({ name: 'Winter' });
  });

  it('refuses at compile time a field that may be undefined, and a body written by hand', () => {
    const optional: { name?: string } = { name: 'Lobby' };
    // @ts-expect-error A field that may be absent could never arrive: list each field with its value.
    expect(patchOf(optional, optional)).toBeNull();
    // @ts-expect-error Only patchOf makes a ChangedFields: an object literal is not one.
    const forged: ChangedFields<{ name: string }> = { name: 'Foyer' };
    expect(forged).toEqual({ name: 'Foyer' });
  });
});

describe('sendChanges', () => {
  it('sends a patch, and sends nothing when nothing changed', async () => {
    const sent: unknown[] = [];
    const send = (patch: ChangedFields<{ name: string }>) => {
      sent.push(patch);
      return Promise.resolve('answered');
    };
    await expect(
      sendChanges(patchOf({ name: 'a' }, { name: 'b' }), send, 'unchanged'),
    ).resolves.toBe('answered');
    await expect(
      sendChanges(patchOf({ name: 'a' }, { name: 'a' }), send, 'unchanged'),
    ).resolves.toBe('unchanged');
    expect(sent).toEqual([{ name: 'b' }]);
  });
});

// ---------- Properties ----------
//
// Choosing a generator: a form is a fixed set of fields, none of them in SENT_TOGETHER, each
// holding a small JSON value (null, a boolean, a small number, a short string, a short array, or
// an object of two optional keys, nested twice), drawn from a narrow range so that equal values
// come up often. A draft keeps each field of the base about half the time, as a deep copy (so
// equality is never decided by identity), and otherwise draws it again, which may give an equal
// value. The self-checks below hold the generator to that.

const FIELDS = ['name', 'tags', 'canvas', 'flag'] as const;
type Form = Record<(typeof FIELDS)[number], NonNullable<unknown> | null>;

const { value: valueArb } = fc.letrec<{ value: NonNullable<unknown> | null }>((tie) => ({
  value: fc.oneof(
    { depthSize: 'small', withCrossShrink: true },
    fc.constant(null),
    fc.boolean(),
    fc.integer({ min: -2, max: 2 }),
    fc.constantFrom('', 'a', 'b'),
    fc.array(tie('value'), { maxLength: 3 }),
    fc.record({ x: tie('value'), y: tie('value') }, { requiredKeys: [] }),
  ),
}));

const formArb: fc.Arbitrary<Form> = fc.record({
  name: valueArb,
  tags: valueArb,
  canvas: valueArb,
  flag: valueArb,
});

/** A base and a draft edited from it: each field kept (as a copy) or drawn again. */
const editArb: fc.Arbitrary<{ base: Form; draft: Form }> = formArb.chain((base) =>
  fc
    .record({
      name: fc.option(valueArb, { nil: undefined, freq: 2 }),
      tags: fc.option(valueArb, { nil: undefined, freq: 2 }),
      canvas: fc.option(valueArb, { nil: undefined, freq: 2 }),
      flag: fc.option(valueArb, { nil: undefined, freq: 2 }),
    })
    .map((redraw) => {
      const draft = structuredClone(base);
      for (const field of FIELDS) {
        const next = redraw[field];
        if (next !== undefined) draft[field] = next;
      }
      return { base, draft };
    }),
);

const changedCount = ({ base, draft }: { base: Form; draft: Form }) =>
  FIELDS.filter((field) => !sameValue(base[field], draft[field])).length;

describe('patchOf generators: self-checks', () => {
  it('no field of the form is one SENT_TOGETHER sends with another', () => {
    for (const group of SENT_TOGETHER) {
      for (const field of FIELDS) expect(group).not.toContain(field);
    }
  });

  it('draw drafts with no change, some changes and every field changed, and nested values', () => {
    const cases = fc.sample(editArb, 1000);
    const counts = new Set(cases.map(changedCount));
    expect(counts.has(0)).toBe(true);
    expect(counts.has(FIELDS.length)).toBe(true);
    expect([1, 2, 3].some((count) => counts.has(count))).toBe(true);
    const nested = cases.some(({ base }) =>
      FIELDS.some((field) => typeof base[field] === 'object' && base[field] !== null),
    );
    expect(nested).toBe(true);
  });

  it('keep a field as a copy, never as the same object', () => {
    for (const { base, draft } of fc.sample(editArb, 200)) {
      for (const field of FIELDS) {
        const value = base[field];
        if (typeof value === 'object' && value !== null) expect(draft[field]).not.toBe(value);
      }
    }
  });
});

describe('patchOf properties (EAX-07, D24)', () => {
  it('applying patchOf(base, draft) to base gives draft', () => {
    fc.assert(
      fc.property(editArb, ({ base, draft }) => {
        const patch = patchOf(base, draft);
        expect(sameValue({ ...base, ...patch }, draft)).toBe(true);
      }),
    );
  });

  it('patchOf(x, x) is null, for x and for a copy of it', () => {
    fc.assert(
      fc.property(formArb, (form) => {
        expect(patchOf(form, form)).toBeNull();
        expect(patchOf(form, structuredClone(form))).toBeNull();
      }),
    );
  });

  it('a field equal in both is never sent, and a field that differs always is', () => {
    fc.assert(
      fc.property(editArb, ({ base, draft }) => {
        const patch = patchOf(base, draft) ?? {};
        for (const field of FIELDS) {
          expect(field in patch, field).toBe(!sameValue(base[field], draft[field]));
        }
      }),
    );
  });

  it('the body on the wire holds the changed fields and nothing else: the brand never travels', () => {
    fc.assert(
      fc.property(editArb, ({ base, draft }) => {
        const patch = patchOf(base, draft);
        if (patch === null) return;
        const sent = JSON.parse(JSON.stringify(patch)) as Record<string, unknown>;
        const changed = FIELDS.filter((field) => !sameValue(base[field], draft[field]));
        expect(Object.keys(sent).sort()).toEqual([...changed].sort());
      }),
    );
  });
});
