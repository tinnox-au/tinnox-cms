import { describe, expect, it } from 'vitest';
import { WAYFINDING_NEW_PLACE_KINDS, WayfindingPlaceEditSchema } from './wayfinding-place-edits.ts';

const read = (value: unknown) => WayfindingPlaceEditSchema.safeParse(value);

describe('an edit to a place', () => {
  it('sets one thing of one place, named by its reference', () => {
    for (const edit of [
      { edit: 'name', ref: 'shop-1', to: 'Koto Sushi' },
      { edit: 'kind', ref: 'shop-1', to: 'food' },
      { edit: 'code', ref: 'shop-1', to: 'G.12' },
      { edit: 'code', ref: 'shop-1', to: null },
      { edit: 'hours', ref: 'shop-1', to: 'Every day 10 am to 9 pm' },
      { edit: 'hours', ref: 'shop-1', to: null },
      { edit: 'audience', ref: 'shop-1', to: 'hidden' },
      { edit: 'position', ref: 'shop-1', to: [135.0001, -30.0001] },
    ]) {
      const result = read(edit);
      expect(result.success, JSON.stringify(edit)).toBe(true);
      expect(result.data).toEqual(edit);
    }
  });

  it('trims a text, and reads a blank code or blank hours as none', () => {
    expect(read({ edit: 'name', ref: 'a', to: '  Koto  ' }).data?.to).toBe('Koto');
    expect(read({ edit: 'code', ref: 'a', to: '  ' }).data?.to).toBeNull();
    expect(read({ edit: 'hours', ref: 'a', to: '' }).data?.to).toBeNull();
  });

  const add = {
    edit: 'add',
    ref: 'place-1',
    to: {
      level: 'g',
      position: [135.0001, -30.0001],
      kind: 'shop',
      name: 'Koto Sushi',
      code: 'G.12',
      hours: null,
      audience: 'hidden',
      category: 'food',
    },
  };

  it('adds one place whole, with none said for what it has not', () => {
    expect(read(add).data).toEqual(add);
    const bare = { ...add, to: { ...add.to, name: ' Koto ', code: ' ', category: null } };
    expect(read(bare).data?.to).toEqual({ ...add.to, name: 'Koto', code: null, category: null });
  });

  it('adds no place of an emergency kind, and none with a member left out or too many', () => {
    for (const kind of ['aed', 'first_aid', 'assembly_point']) {
      expect(read({ ...add, to: { ...add.to, kind } }).success, kind).toBe(false);
      expect(WAYFINDING_NEW_PLACE_KINDS, kind).not.toContain(kind);
      // A place that is there may still have the kind.
      expect(read({ edit: 'kind', ref: 'a', to: kind }).success, kind).toBe(true);
    }
    for (const kind of WAYFINDING_NEW_PLACE_KINDS) {
      expect(read({ ...add, to: { ...add.to, kind } }).success, kind).toBe(true);
    }
    const { audience: _audience, ...unsaid } = add.to;
    expect(read({ ...add, to: unsaid }).success).toBe(false);
    expect(read({ ...add, to: { ...add.to, logo: 'koto' } }).success).toBe(false);
    expect(read({ ...add, to: { ...add.to, name: '' } }).success).toBe(false);
  });

  it('removes by reference alone, with no value', () => {
    const remove = { edit: 'remove', ref: 'a' };
    expect(read(remove).data).toEqual(remove);
    expect(read({ ...remove, to: undefined }).success).toBe(false);
    expect(read({ ...remove, ref: 'a b' }).success).toBe(false);
    expect(read({ edit: 'remove' }).success).toBe(false);
  });

  it('is a closed list: no other edit, no other member, no value the format refuses', () => {
    for (const edit of [
      { edit: 'ref', ref: 'a', to: 'b' },
      { edit: 'level', ref: 'a', to: 'l1' },
      { edit: 'remove', ref: 'a', to: 'hidden' },
      { edit: 'name', ref: 'a', to: '' },
      { edit: 'name', ref: 'a', to: null },
      { edit: 'name', ref: 'a', to: 'Koto\u202e' },
      { edit: 'name', ref: 'a b', to: 'Koto' },
      { edit: 'name', ref: 'a', to: 'Koto', level: 'l1' },
      { edit: 'kind', ref: 'a', to: 'garden' },
      { edit: 'code', ref: 'a', to: 'x'.repeat(33) },
      { edit: 'hours', ref: 'a', to: 'x'.repeat(121) },
      { edit: 'audience', ref: 'a', to: 'staff' },
      { edit: 'position', ref: 'a', to: [135] },
      { edit: 'position', ref: 'a', to: [Number.NaN, 0] },
      { edit: 'position', ref: 'a', to: [135, 89] },
    ]) {
      expect(read(edit).success, JSON.stringify(edit)).toBe(false);
    }
  });
});
