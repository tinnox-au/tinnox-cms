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

  it('adds one that is hidden and has no name, with no way to say otherwise', () => {
    const at = [151.2, -33.8];
    const to = { level: 'g', kind: 'shop', outline: [at, at, at, at, at] };
    const add = { edit: 'area_add', ref: 'area-1', to };
    expect(read(add).data).toEqual(add);
    for (const wrong of [
      { ...add, to: { ...to, audience: 'public' } },
      { ...add, to: { ...to, name: 'Finch' } },
      { ...add, audience: 'public' },
      { ...add, to: { ...to, kind: 'stairs' } },
      { ...add, to: { ...to, outline: [[200, 0]] } },
    ]) {
      expect(read(wrong).success, JSON.stringify(wrong)).toBe(false);
    }
    expect(read({ ...name, edit: 'area_outline', to: to.outline }).success).toBe(true);
    expect(read({ ...name, edit: 'area_outline' }).success).toBe(false);
  });

  it('is never read as an edit to a place, nor the other way round', () => {
    expect(WayfindingPlaceEditSchema.safeParse(name).success).toBe(false);
    expect(WayfindingPlaceEditSchema.safeParse(audience).success).toBe(false);
    expect(read({ edit: 'name', ref: 'G.12', to: 'Finch' }).success).toBe(false);
  });
});
