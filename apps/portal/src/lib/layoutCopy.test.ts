import { LayoutInputSchema } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { layoutCopy, type LayoutOriginal } from './layoutCopy.ts';
import { ID } from './mediaLibrary.test-support.ts';

const FOYER: LayoutOriginal = {
  name: 'Foyer',
  description: 'Lunch specials',
  zones: [
    {
      playlist: { id: ID(1), name: 'Menu' },
      name: null,
      x: 5000,
      y: 0,
      width: 5000,
      height: 8000,
    },
    {
      playlist: { id: ID(2), name: 'Specials' },
      name: 'Ticker',
      x: 0,
      y: 0,
      width: 5000,
      height: 8000,
    },
    {
      playlist: { id: ID(1), name: 'Menu' },
      name: null,
      x: 0,
      y: 8000,
      width: 10_000,
      height: 2000,
    },
  ],
};

describe('the copy of a layout', () => {
  it('has the description and the zones in order, with their playlists, names and boxes', () => {
    const copy = layoutCopy(FOYER);
    expect(copy).toEqual({
      name: 'Copy of Foyer',
      description: 'Lunch specials',
      zones: [
        { playlistId: ID(1), name: null, x: 5000, y: 0, width: 5000, height: 8000 },
        { playlistId: ID(2), name: 'Ticker', x: 0, y: 0, width: 5000, height: 8000 },
        { playlistId: ID(1), name: null, x: 0, y: 8000, width: 10_000, height: 2000 },
      ],
    });
    expect(LayoutInputSchema.parse(copy)).toEqual(copy);
  });

  it('is a body the API takes when the original’s name is at the limit', () => {
    const copy = layoutCopy({ ...FOYER, name: 'x'.repeat(120), description: null });
    expect(copy.name).toBe(`Copy of ${'x'.repeat(112)}`);
    expect(LayoutInputSchema.safeParse(copy).success).toBe(true);
  });
});
