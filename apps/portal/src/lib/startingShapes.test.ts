import { LayoutInputSchema, rectsOverlap, type LayoutBox } from '@tinnox/contracts';
import { zoneRect } from '@tinnox/domain';
import { describe, expect, it } from 'vitest';
import { bandPercentOf, leavesGap, zoneLabel } from './layouts.ts';
import { ID } from './mediaLibrary.test-support.ts';
import { hasBand, STARTING_SHAPES, startingZones } from './startingShapes.ts';

const IDS = [ID(1), ID(2), ID(3), ID(4)];

/** Left, top, right and bottom of each zone, in basis points: the main zone first. */
const EDGES: Readonly<Record<string, readonly (readonly [number, number, number, number])[]>> = {
  'Main zone and a band along the bottom': [
    [0, 0, 10_000, 8500],
    [0, 8500, 10_000, 10_000],
  ],
  'Main zone and two zones beside it': [
    [0, 0, 7000, 10_000],
    [7000, 0, 10_000, 5000],
    [7000, 5000, 10_000, 10_000],
  ],
  'Main zone and a side bar on the right': [
    [0, 0, 7500, 10_000],
    [7500, 0, 10_000, 10_000],
  ],
  'Two halves side by side': [
    [0, 0, 5000, 10_000],
    [5000, 0, 10_000, 10_000],
  ],
  'Two halves, one above the other': [
    [0, 0, 10_000, 5000],
    [0, 5000, 10_000, 10_000],
  ],
  'Four quarters, two by two': [
    [0, 0, 5000, 5000],
    [5000, 0, 10_000, 5000],
    [0, 5000, 5000, 10_000],
    [5000, 5000, 10_000, 10_000],
  ],
  'Three equal columns': [
    [0, 0, 3333, 10_000],
    [3333, 0, 6667, 10_000],
    [6667, 0, 10_000, 10_000],
  ],
  'Three equal rows': [
    [0, 0, 10_000, 3333],
    [0, 3333, 10_000, 6667],
    [0, 6667, 10_000, 10_000],
  ],
};

const edges = ({ x, y, width, height }: LayoutBox) => [x, y, x + width, y + height];

describe('the starting shapes', () => {
  it('are these, in this order, with these zones', () => {
    expect(
      STARTING_SHAPES.map(({ name, zones }) => [name, zones.map((z) => edges(z.box))]),
    ).toEqual(Object.entries(EDGES));
    expect(new Set(STARTING_SHAPES.map(({ id }) => id)).size).toBe(STARTING_SHAPES.length);
  });

  it('become zones the API takes, each with its own playlist', () => {
    for (const shape of STARTING_SHAPES) {
      const zones = startingZones(shape, IDS);
      expect(LayoutInputSchema.safeParse({ name: 'New', zones }).success, shape.name).toBe(true);
      expect(zones.map(({ playlistId }) => playlistId)).toEqual(IDS.slice(0, zones.length));
    }
  });

  it('start with the band, which the editor can size by its height', () => {
    const [first] = STARTING_SHAPES;
    expect(first?.id).toBe('band');
    expect(bandPercentOf(first === undefined ? [] : startingZones(first, IDS))).toBe(15);
  });

  it('cover every screen with no gap and no overlap, in pixels', () => {
    const sides = [16, 97, 192, 361, 768, 1000, 1080, 1366, 1921, 3840, 16_384];
    for (const shape of STARTING_SHAPES) {
      const boxes = shape.zones.map(({ box }) => box);
      for (const width of sides) {
        for (const height of sides) {
          const on = `${shape.name} on ${String(width)} × ${String(height)}`;
          const area = { x: 0, y: 0, width, height };
          const rects = boxes.map((box) => zoneRect(area, box));
          expect(
            leavesGap({ canvas: area, contentRect: null, contentRectOutOfBounds: false }, boxes),
            on,
          ).toBe(false);
          rects.forEach((rect, at) => {
            expect(
              rects.slice(at + 1).some((later) => rectsOverlap(rect, later)),
              on,
            ).toBe(false);
          });
        }
      }
    }
  });

  it('make thirds that differ by one pixel at most on a screen up to 4K', () => {
    const thirds = STARTING_SHAPES.filter(({ name }) => name.startsWith('Three equal'));
    expect(thirds).toHaveLength(2);
    for (const { zones } of thirds) {
      for (let side = 100; side <= 3840; side += 1) {
        const area = { x: 0, y: 0, width: side, height: side };
        const sizes = zones.map(({ box }) => {
          const { width, height } = zoneRect(area, box);
          return Math.min(width, height);
        });
        expect(Math.max(...sizes) - Math.min(...sizes), String(side)).toBeLessThanOrEqual(1);
      }
    }
  });

  it("name each zone as the editor will, and say where it is when the shape's name leaves that open", () => {
    const labels = Object.fromEntries(
      STARTING_SHAPES.map(({ id, zones }) => [id, zones.map(({ label }) => label)]),
    );
    expect(labels).toEqual({
      band: ['Main zone playlist', 'Band playlist'],
      beside: [
        'Main zone playlist',
        'Zone 2 playlist (top right)',
        'Zone 3 playlist (bottom right)',
      ],
      'side-bar': ['Main zone playlist', 'Zone 2 playlist (right)'],
      'halves-across': ['Main zone playlist (left)', 'Zone 2 playlist (right)'],
      // A band as high as it can be: the editor calls it one.
      'halves-down': ['Main zone playlist (top)', 'Band playlist (bottom)'],
      quarters: [
        'Main zone playlist (top left)',
        'Zone 2 playlist (top right)',
        'Zone 3 playlist (bottom left)',
        'Zone 4 playlist (bottom right)',
      ],
      columns: ['Main zone playlist (left)', 'Zone 2 playlist (middle)', 'Zone 3 playlist (right)'],
      rows: ['Main zone playlist (top)', 'Zone 2 playlist (middle)', 'Zone 3 playlist (bottom)'],
    });
    for (const { id, zones } of STARTING_SHAPES) {
      const percent = bandPercentOf(zones.map(({ box }) => box));
      zones.forEach(({ label }, index) => {
        const name = zoneLabel(index, percent !== null);
        expect(label.startsWith(`${name} playlist`), `${id}: ${label}`).toBe(true);
      });
    }
    const missing = STARTING_SHAPES.flatMap(({ zones }) => zones.map((zone) => zone.missing));
    expect(missing.slice(0, 5)).toEqual([
      'Choose a playlist for the main zone.',
      'Choose a playlist for the band.',
      'Choose a playlist for the main zone.',
      'Choose a playlist for zone 2.',
      'Choose a playlist for zone 3.',
    ]);
  });

  it('say what a band is for only where a zone is called one', () => {
    expect(STARTING_SHAPES.filter(hasBand).map(({ id }) => id)).toEqual(['band', 'halves-down']);
  });
});
