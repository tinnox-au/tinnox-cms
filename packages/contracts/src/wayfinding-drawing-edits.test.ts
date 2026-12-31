import { describe, expect, it } from 'vitest';
import { WayfindingAreaEditSchema } from './wayfinding-drawing-edits.ts';
import { WayfindingPlaceEditSchema } from './wayfinding-place-edits.ts';

const name = {
  edit: 'area_name',
  ref: 'G.12',
  to: 'Finch',
  was: '["G.12"]',
  despite: [],
  undoneWith: null,
};
const audience = { ...name, edit: 'area_audience', to: 'hidden', despite: ['shop-1'] };
const read = (value: unknown) => WayfindingAreaEditSchema.safeParse(value);

describe('an edit to a room', () => {
  it('sets its name or who sees it, and a blank name is none', () => {
    expect(read(name).data).toEqual(name);
    expect(read(audience).data).toEqual(audience);
    expect(read({ ...name, to: '  Finch ' }).data?.to).toBe('Finch');
    for (const to of [null, '', '  ', '\u200b']) {
      expect(read({ ...name, to }).data?.to, JSON.stringify(to)).toBeNull();
    }
  });

  it('is refused with another value, a member too many or one left out', () => {
    for (const [member] of Object.entries(name)) {
      const { [member as 'ref']: _left, ...rest } = name;
      expect(read(rest).success, member).toBe(false);
    }
    for (const wrong of [
      { ...name, to: 'x'.repeat(121) },
      { ...name, level: 'g' },
      { ...name, edit: 'area_kind', to: 'shop' },
      { ...audience, to: 'staff' },
      { ...audience, to: null },
    ]) {
      expect(read(wrong).success, JSON.stringify(wrong)).toBe(false);
    }
  });

  it('is never read as an edit to a place, nor the other way round', () => {
    expect(WayfindingPlaceEditSchema.safeParse(name).success).toBe(false);
    expect(WayfindingPlaceEditSchema.safeParse(audience).success).toBe(false);
    expect(read({ edit: 'name', ref: 'G.12', to: 'Finch' }).success).toBe(false);
  });
});
