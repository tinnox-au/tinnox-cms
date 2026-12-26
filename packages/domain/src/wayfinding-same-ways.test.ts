import { describe, expect, it } from 'vitest';
import { wayfindingSameWays } from './wayfinding-same-ways.ts';

type At = [number, number];
type Ways = Parameters<typeof wayfindingSameWays>[0];

/** Two paths, one with no reference, and a lift; only what is compared is filled in. */
const ways = (
  line: At[] = [
    [135, -30],
    [135.0002, -30],
  ],
  path: object = {},
  lift: object = {},
  shaft: At[] = [
    [135.0002, -30],
    [135.0003, -30],
  ],
): Ways =>
  ({
    paths: {
      features: [
        { geometry: { coordinates: line }, properties: { ref: 'West', level: 'G', ...path } },
        { geometry: { coordinates: line }, properties: { ref: null, level: 'G' } },
      ],
    },
    connectors: {
      features: [
        {
          geometry: { coordinates: shaft },
          properties: { ref: 'Lift', levels: ['G', '1'], ...lift },
        },
      ],
    },
  }) as unknown as Ways;

describe('what stands unchanged on the next version', () => {
  const all = { paths: ['west'], connectors: ['lift'] };
  const same = (next: Ways) => wayfindingSameWays(next, ways());

  it('is what has the same line and levels, by reference whatever its capitals', () => {
    expect(same(ways())).toEqual(all);
    expect(same(ways(undefined, { ref: 'WEST' }, { ref: 'LIFT' }))).toEqual(all);
    // Drawn from its other end, and with a trembling digit.
    expect(
      same(
        ways([
          [135.0002, -30.0000001],
          [135, -30],
        ]),
      ),
    ).toEqual(all);
  });

  it('is no path that was renamed, shortened, given another point or put on another level', () => {
    const others = [
      ways(undefined, { ref: 'west-a' }),
      ways([
        [135, -30],
        [135.0001, -30],
      ]),
      ways([
        [135, -30],
        [135.0001, -30],
        [135.0002, -30],
      ]),
      ways([
        [135, -30],
        [135.0002, -30.00001],
      ]),
      ways(undefined, { level: '1' }),
    ];
    for (const next of others) expect(same(next)).toEqual({ paths: [], connectors: ['lift'] });
  });

  it('is no lift that was renamed, moved or stops at other levels', () => {
    const others = [
      ways(undefined, {}, { ref: 'lift-a' }),
      ways(undefined, {}, { levels: ['G', '2'] }),
      ways(undefined, {}, { levels: ['G', '1', '2'] }),
      ways(undefined, {}, {}, [
        [135.0002, -30],
        [135.0004, -30],
      ]),
    ];
    for (const next of others) expect(same(next)).toEqual({ paths: ['west'], connectors: [] });
  });

  it('is nothing when there is no map to compare with', () => {
    expect(wayfindingSameWays(ways(), null)).toEqual({ paths: [], connectors: [] });
  });
});
