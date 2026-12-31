import type { WayfindingPlaceKindV2 } from '@tinnox/contracts';
import { describe, expect, it, vi } from 'vitest';
import * as metres from './wayfinding-metres.ts';
import { wayfindingLandmarks } from './index.ts';
import { at } from './wayfinding.test-support.ts';

function place(ref: string, kind: WayfindingPlaceKindV2, name: string, x: number, y = 0) {
  const [lon, lat] = at(x, y);
  return { ref, kind, name, levelRef: 'g', lon, lat };
}

const west = place('west', 'toilet', 'Toilets', 0);
const east = place('east', 'toilet', 'Toilets', 100);
const cafe = place('cafe', 'cafe', 'Bean Theory', 5);
const shop = place('shop', 'shop', 'Books', 95);
const level = () => 'Ground';

describe('landmarks for places listed alike', () => {
  it('gives each place its own nearest landmark only when their detail lines match', () => {
    const places = [west, east, cafe, shop];
    expect(wayfindingLandmarks(places, level)).toEqual(
      new Map([
        ['west', 'Bean Theory'],
        ['east', 'Books'],
      ]),
    );
    expect(wayfindingLandmarks(places, (p) => p.ref).size).toBe(0);
  });

  it('gives neither place a shared nearest landmark, even with another in range', () => {
    const next = place('next', 'toilet', 'Toilets', 10);
    expect(
      wayfindingLandmarks([west, next, cafe, place('spare', 'shop', 'Spare', 25)], level).size,
    ).toBe(0);
  });

  it('neither names an emergency place nor gives one a landmark', () => {
    const aid = place('aid', 'first_aid', 'Help', 0);
    expect(wayfindingLandmarks([west, east, aid], level).size).toBe(0);
    const other = place('other', 'first_aid', 'Help', 100);
    expect(wayfindingLandmarks([aid, other, cafe, shop], level).size).toBe(0);
  });

  it('skips the whole group above 20 places', () => {
    const twins = Array.from({ length: 21 }, (_, n) =>
      place(String(n), 'toilet', 'Toilets', n * 100),
    );
    expect(wayfindingLandmarks([...twins, cafe, shop], level).size).toBe(0);
  });

  it('returns no landmarks when no name repeats on a level', () => {
    expect(wayfindingLandmarks([west, { ...east, levelRef: 'l1' }, cafe, shop], level).size).toBe(
      0,
    );
  });

  it.each(['a dense grid', 'two parallel rows'])(
    'bounds distance calculations for thousands of places in %s',
    (layout) => {
      const places: ReturnType<typeof place>[] = [];
      const grid = layout === 'a dense grid';
      for (let n = 0; n < 2048; n++) {
        const x = grid ? n % 64 : n * 0.02;
        const y = grid ? Math.floor(n / 64) : 0;
        places.push(
          place(`bay-${n}`, 'parking', `Bay ${Math.floor(n / 2)}`, x, y),
          place(`office-${n}`, 'office', `Office ${n}`, x, grid ? y + 0.2 : 45),
        );
      }
      const distance = metres.distanceBetweenM;
      let calls = 0;
      const spy = vi.spyOn(metres, 'distanceBetweenM').mockImplementation((a, b) => {
        // Stop a regression before the spy records millions of pairs.
        if (++calls > 32 * places.length) throw new Error('too many distance calculations');
        return distance(a, b);
      });
      try {
        const landmarks = wayfindingLandmarks(places, level);
        expect(Array.from({ length: 2048 }, (_, n) => landmarks.get(`bay-${n}`))).toEqual(
          Array.from({ length: 2048 }, (_, n) => `Office ${n}`),
        );
        expect(calls).toBeGreaterThanOrEqual(2048);
      } finally {
        spy.mockRestore();
      }
    },
  );
});
