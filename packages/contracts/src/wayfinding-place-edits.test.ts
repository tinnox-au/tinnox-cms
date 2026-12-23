import { describe, expect, it } from 'vitest';
import { WayfindingPlaceEditSchema } from './wayfinding-place-edits.ts';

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

  it('is a closed list: no other edit, no other member, no value the format refuses', () => {
    for (const edit of [
      { edit: 'ref', ref: 'a', to: 'b' },
      { edit: 'level', ref: 'a', to: 'l1' },
      { edit: 'remove', ref: 'a' },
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
