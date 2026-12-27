import { describe, expect, it } from 'vitest';
import { DisplaySoundPatchSchema, DisplaySoundSchema } from './display.ts';

describe('the sound setting of a screen', () => {
  it('takes a whole volume from 0 to 100', () => {
    for (const volume of [0, 1, 50, 100]) {
      expect(DisplaySoundSchema.safeParse({ muted: false, volume }).success, String(volume)).toBe(
        true,
      );
    }
    for (const volume of [-1, 101, 0.5, Number.NaN, '50', null, undefined]) {
      expect(DisplaySoundSchema.safeParse({ muted: false, volume }).success, String(volume)).toBe(
        false,
      );
    }
  });

  it('changes the mute, the volume or both, and refuses a change that names neither', () => {
    for (const patch of [{ muted: true }, { volume: 0 }, { muted: false, volume: 30 }]) {
      expect(DisplaySoundPatchSchema.parse(patch)).toEqual(patch);
    }
    for (const patch of [
      {},
      { muted: undefined },
      { muted: 'no' },
      { muted: null },
      { volume: 101 },
      { muted: true, loud: true },
    ]) {
      expect(DisplaySoundPatchSchema.safeParse(patch).success, JSON.stringify(patch)).toBe(false);
    }
  });
});
