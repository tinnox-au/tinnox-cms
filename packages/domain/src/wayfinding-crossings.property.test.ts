import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { findSegmentContacts, segmentContact } from './wayfinding-crossings.ts';

// Every run draws a fresh seed (D11), and a failure prints the seed and the shrunk
// counterexample. A counterexample is committed below as a plain example test with its fix,
// never as a seed or path.
//
// The sweep is compared with every pair of segments tried one by one, and the test for one pair
// with a second way of working it out (the two segments as `p + t r` and `q + u s`, solved for
// `t` and `u` in whole numbers), written here and sharing no code with the first.
//
// The generator draws segments on a grid of a few whole numbers, so that most cases have what
// a sweep gets wrong: upright segments, several segments from one point, an end on the middle
// of another segment, segments along one line.

type Segment = readonly [x0: number, y0: number, x1: number, y1: number];

const cross = (ax: number, ay: number, bx: number, by: number) => ax * by - ay * bx;
const dot = (ax: number, ay: number, bx: number, by: number) => ax * bx + ay * by;

/** True when two segments share more than, at most, a common end point. */
function touches([px, py, p1x, p1y]: Segment, [qx, qy, q1x, q1y]: Segment): boolean {
  const [rx, ry, sx, sy] = [p1x - px, p1y - py, q1x - qx, q1y - qy];
  const [wx, wy] = [qx - px, qy - py];
  const denominator = cross(rx, ry, sx, sy);
  if (denominator !== 0) {
    // One point at most: at `t` along the first and `u` along the second, as fractions.
    const sign = Math.sign(denominator);
    const t = cross(wx, wy, sx, sy) * sign;
    const u = cross(wx, wy, rx, ry) * sign;
    const whole = Math.abs(denominator);
    if (t < 0 || t > whole || u < 0 || u > whole) return false;
    const endOfFirst = t === 0 || t === whole;
    const endOfSecond = u === 0 || u === whole;
    return !(endOfFirst && endOfSecond);
  }
  if (cross(wx, wy, rx, ry) !== 0) return false;
  // On one line: where the second lies along the first, in units of the first's length squared.
  const length = dot(rx, ry, rx, ry);
  const from = dot(wx, wy, rx, ry);
  const to = from + dot(sx, sy, rx, ry);
  return Math.min(Math.max(from, to), length) - Math.max(Math.min(from, to), 0) > 0;
}

function layout(segments: readonly Segment[]) {
  const xs = segments.flatMap(([x0, , x1]) => [x0, x1]);
  const ys = segments.flatMap(([, y0, , y1]) => [y0, y1]);
  return { xs, ys, firsts: segments.map((_, n) => 2 * n) };
}

const segmentArb = (span: number): fc.Arbitrary<Segment> =>
  fc
    .tuple(
      fc.nat({ max: span }),
      fc.nat({ max: span }),
      fc.nat({ max: span }),
      fc.nat({ max: span }),
    )
    .filter(([x0, y0, x1, y1]) => x0 !== x1 || y0 !== y1);

/** What the sweep must say of `segments`, and what each thing it says must be. */
function expectSweepAgrees(segments: readonly Segment[]): void {
  const { xs, ys, firsts } = layout(segments);
  const pairs: [number, number][] = [];
  segments.forEach((one, n) => {
    segments.slice(n + 1).forEach((other, m) => {
      if (touches(one, other)) pairs.push([n, n + 1 + m]);
    });
  });
  const found = findSegmentContacts(xs, ys, firsts, 1_000);
  // Empty exactly when no two segments touch.
  expect(found.length > 0).toBe(pairs.length > 0);
  // Every contact listed is one, and no pair is listed twice.
  const listed = found.map(({ first, second }) => [first / 2, second / 2].sort((a, b) => a - b));
  for (const [low, high] of listed) {
    expect(pairs).toContainEqual([low, high]);
  }
  expect(new Set(listed.map((pair) => pair.join())).size).toBe(listed.length);
  // At most one contact for each segment taken out, and one is taken out for each contact.
  expect(found.length).toBeLessThan(Math.max(segments.length, 1));
  // A limit is kept.
  expect(findSegmentContacts(xs, ys, firsts, 1).length).toBe(pairs.length > 0 ? 1 : 0);
}

describe('the test of two segments', () => {
  it('agrees with the second way of working it out, either way round', () => {
    fc.assert(
      fc.property(segmentArb(5), segmentArb(5), (one, other) => {
        const { xs, ys } = layout([one, other]);
        const expected = touches(one, other);
        expect(segmentContact(xs, ys, 0, 2) !== null).toBe(expected);
        expect(segmentContact(xs, ys, 2, 0) !== null).toBe(expected);
      }),
      { numRuns: 5_000 },
    );
  });

  it('says how two segments touch, and where', () => {
    const contact = (one: Segment, other: Segment) => {
      const { xs, ys } = layout([one, other]);
      return segmentContact(xs, ys, 0, 2);
    };
    expect(contact([0, 0, 4, 4], [0, 4, 4, 0])).toMatchObject({ kind: 'cross', x: 2, y: 2 });
    expect(contact([0, 0, 4, 0], [1, 0, 1, 3])).toMatchObject({ kind: 'touch', vertex: 2 });
    expect(contact([1, 3, 1, 0], [0, 0, 4, 0])).toMatchObject({ kind: 'touch', vertex: 1 });
    expect(contact([0, 0, 4, 0], [2, 0, 6, 0])).toMatchObject({ kind: 'overlap', x: 3, y: 0 });
    expect(contact([0, 0, 0, 4], [0, 6, 0, 2])).toMatchObject({ kind: 'overlap', x: 0, y: 3 });
    // A common end point is no contact: a corner, two segments end to end on one line.
    expect(contact([0, 0, 4, 0], [4, 0, 4, 4])).toBeNull();
    expect(contact([0, 0, 4, 0], [4, 0, 8, 0])).toBeNull();
    // Nor are segments apart, on one line or not.
    expect(contact([0, 0, 1, 0], [2, 0, 3, 0])).toBeNull();
    expect(contact([0, 0, 1, 0], [0, 1, 1, 1])).toBeNull();
    // Two segments from one point along one line share a stretch.
    expect(contact([0, 0, 4, 0], [0, 0, 2, 0])).toMatchObject({ kind: 'overlap', x: 1, y: 0 });
  });

  it('is exact at the size of a site: a point one unit off a line 20 km long is off it', () => {
    // 20,000,000 units east and 1,800,000 north: a site at its limits, in 1e-7 degrees.
    const [east, north] = [20_000_000, 1_800_000];
    const diagonal: Segment = [0, 0, east, north];
    // The middle of the diagonal is a whole point; one unit north of it is not on the line.
    expect(touches(diagonal, [east / 2, north / 2, east, 0])).toBe(true);
    const on = layout([diagonal, [east / 2, north / 2, east, 0]]);
    expect(segmentContact(on.xs, on.ys, 0, 2)).toMatchObject({ kind: 'touch', vertex: 2 });
    const off = layout([diagonal, [east / 2, north / 2 + 1, east, 0]]);
    expect(segmentContact(off.xs, off.ys, 0, 2)).toMatchObject({ kind: 'cross' });
    const clear = layout([diagonal, [east / 2, north / 2 + 1, 0, north]]);
    expect(segmentContact(clear.xs, clear.ys, 0, 2)).toBeNull();
  });
});

describe('the sweep', () => {
  it('finds a contact exactly when two segments of a crowded grid touch', () => {
    fc.assert(
      fc.property(fc.array(segmentArb(6), { minLength: 0, maxLength: 14 }), expectSweepAgrees),
      { numRuns: 4_000 },
    );
  });

  it('does so on a wider grid, where most segments are apart', () => {
    fc.assert(
      fc.property(fc.array(segmentArb(40), { minLength: 2, maxLength: 30 }), expectSweepAgrees),
      { numRuns: 2_000 },
    );
  });

  it('takes a star of segments from one point, and one drawn through the point', () => {
    const star: Segment[] = [
      [3, 3, 0, 0],
      [3, 3, 0, 3],
      [3, 3, 0, 6],
      [3, 3, 3, 6],
      [3, 3, 6, 6],
      [3, 3, 6, 3],
      [3, 3, 6, 0],
      [3, 3, 3, 0],
    ];
    expectSweepAgrees(star);
    const { xs, ys, firsts } = layout([...star, [1, 2, 5, 4]]);
    // Told once, for the segment through the middle: not once for each arm of the star.
    const found = findSegmentContacts(xs, ys, firsts, 100);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: 'touch', x: 3, y: 3 });
  });

  it('reads the vertices of a line of several segments as they are given', () => {
    // One line 0,0 - 4,0 - 4,4 - 2,-2: its third segment crosses its first.
    const xs = [0, 4, 4, 2];
    const ys = [0, 0, 4, -2];
    const found = findSegmentContacts(xs, ys, [0, 1, 2], 100);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: 'cross', y: 0 });
    expect([found[0]?.first, found[0]?.second].sort()).toEqual([0, 2]);
  });

  it('leaves out a segment of no length, and answers nothing for fewer than two', () => {
    expect(findSegmentContacts([1, 1, 0, 2], [1, 1, 0, 2], [0, 2], 100)).toEqual([]);
    expect(findSegmentContacts([0, 2], [0, 2], [0], 100)).toEqual([]);
    expect(findSegmentContacts([], [], [], 100)).toEqual([]);
  });

  it('checks 100,000 segments that all meet at one point in well under 2 seconds', () => {
    // The spokes of a wheel: every one starts at the hub, and no two touch anywhere else.
    const count = 100_000;
    const xs = new Float64Array(2 * count);
    const ys = new Float64Array(2 * count);
    const firsts = new Int32Array(count);
    for (let n = 0; n < count; n += 1) {
      const angle = (2 * Math.PI * n) / count;
      xs[2 * n] = 5_000_000;
      ys[2 * n] = 900_000;
      xs[2 * n + 1] = 5_000_000 + Math.round(4_000_000 * Math.cos(angle));
      ys[2 * n + 1] = 900_000 + Math.round(800_000 * Math.sin(angle));
      firsts[n] = 2 * n;
    }
    const started = Date.now();
    const found = findSegmentContacts(xs, ys, firsts, 100);
    const elapsed = Date.now() - started;
    expect(found).toEqual([]);
    expect(elapsed).toBeLessThan(2_000);
  });
});
