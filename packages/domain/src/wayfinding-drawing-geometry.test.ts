import type { WayfindingCoordinate } from '@tinnox/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  drawnShape,
  partsOf,
  rectangleOf,
  rectangleRing,
  wallsLeaving,
} from './wayfinding-drawing-geometry.ts';
import { wayfindingSameOutline } from './wayfinding-drawing-edits.ts';
import { inPolygon, localFrame, roundCoordinate, toMetres } from './wayfinding-metres.ts';
import { box, type Metres } from './wayfinding-v2.test-support.ts';
import { at } from './wayfinding.test-support.ts';

const frame = localFrame({ lon: 135, lat: -30 });
const closed = (corners: readonly Metres[]): WayfindingCoordinate[] =>
  [...corners, corners[0]!].map(([east, north]) => at(east, north));
const shape = (...rings: (readonly Metres[])[]) => drawnShape(frame, rings.map(closed));

/** Which parts two outlines have, in a word. */
function how(a: ReturnType<typeof shape>, b: ReturnType<typeof shape>) {
  const { shared, alone, rest } = partsOf(a, b);
  if (!shared) return 'apart';
  return alone ? (rest ? 'cuts' : 'around') : rest ? 'inside' : 'same';
}

const store = shape(box(0, 0, 10, 8));

describe('two outlines on one level', () => {
  it.each<[string, readonly Metres[], string]>([
    ['beside it, with a shared wall', box(10, 0, 18, 8), 'apart'],
    ['beside it, with part of a wall', box(10, 3, 18, 20), 'apart'],
    ['with only a shared corner', box(10, 8, 18, 20), 'apart'],
    ['1 cm over the wall, as saved positions round', box(9.99, 0, 18, 8), 'apart'],
    ['10 cm over the wall', box(9.9, 0, 18, 8), 'cuts'],
    ['over a corner', box(5, 5, 18, 20), 'cuts'],
    ['like a cross, with no corner in the other', box(3, -3, 6, 20), 'cuts'],
    ['a cafe within it', box(2, 2, 5, 5), 'inside'],
    ['a cafe in its corner, on two of its walls', box(0, 0, 3, 3), 'inside'],
    ['a cafe across the whole of it, on three walls', box(0, 0, 3, 8), 'inside'],
    ['1 cm out of it', box(-0.01, 2, 5, 5), 'inside'],
    ['round it', box(-5, -5, 20, 20), 'around'],
    ['round it, on two of its walls', box(0, 0, 20, 20), 'around'],
    ['the same', box(0, 0, 10, 8), 'same'],
    ['the same but for 1 cm', box(0.01, -0.01, 10.01, 8), 'same'],
    ['the same from another corner, the other way round', box(0, 0, 10, 8).toReversed(), 'same'],
    [
      'the same with one more corner on a wall',
      [...box(0, 0, 10, 8).slice(0, 1), [5, 0], ...box(0, 0, 10, 8).slice(1)],
      'same',
    ],
  ])('%s', (_, corners, answer) => {
    expect(how(shape(corners), store)).toBe(answer);
    const back = { inside: 'around', around: 'inside' } as Record<string, string>;
    expect(how(store, shape(corners))).toBe(back[answer] ?? answer);
  });

  it('knows two outlines for the same that begin with a strip narrower than two roundings', () => {
    const strip = (high: number) =>
      shape([
        [0, 0],
        [10, 0],
        [20, 0],
        [20, 10],
        [10, 10],
        [10, high],
        [0, high],
      ]);
    expect(how(strip(0.05), strip(0.035))).toBe('same');
  });

  it('knows an outline of 3 cm for the same as itself, from any corner and either way round', () => {
    const metre = 1 / 111_195;
    const closed = (corners: readonly (readonly [number, number])[]) => [
      [...corners, corners[0]!].map(([x, y]): [number, number] => [x * metre, y * metre]),
    ];
    const strip = [
      [0, 0],
      [10, 0],
      [10, 0.03],
      [0, 0.03],
    ] as const;
    const one = closed(strip);
    expect(wayfindingSameOutline(one, one)).toBe(true);
    expect(wayfindingSameOutline(one, closed([...strip.slice(2), ...strip.slice(0, 2)]))).toBe(
      true,
    );
    expect(wayfindingSameOutline(closed(strip.toReversed()), one)).toBe(true);
    const longer = closed(strip.map(([x, y]) => [x === 10 ? 10.5 : x, y] as const));
    expect(wayfindingSameOutline(one, longer)).toBe(false);
    expect(wayfindingSameOutline(one, closed(strip.slice(0, 3)))).toBe(false);
  });

  it('knows what is not of an outline with a hole in it', () => {
    const ring = shape(box(0, 0, 20, 20), box(5, 5, 10, 10));
    expect(how(shape(box(5, 5, 10, 10)), ring)).toBe('apart');
    expect(how(shape(box(6, 6, 9, 9)), ring)).toBe('apart');
    expect(how(shape(box(1, 1, 4, 4)), ring)).toBe('inside');
    // It holds the hole, which is no part of the other.
    expect(how(shape(box(4, 4, 11, 11)), ring)).toBe('cuts');
  });

  it.each<[string, readonly Metres[]]>([
    ['1.5 cm larger than it on every side', box(34.985, 9.985, 38.015, 14.015)],
    ['with one corner on its corner', box(35, 10, 38.015, 14.015)],
  ])('knows that one over a hole is not in the outline round it: %s', (_, corners) => {
    const level = shape(box(0, 0, 60, 40), box(35, 10, 38, 14));
    // Every wall of it is near one of the hole, so no wall says so.
    expect(wallsLeaving(shape(corners), level)).toEqual([]);
    // Between two rooms the same is a wall over a wall: they only touch.
    expect(how(shape(corners), level)).toBe('apart');
  });

  it('names the walls that leave the other, by their number', () => {
    expect(wallsLeaving(shape(box(5, 5, 18, 20)), store)).toEqual([0, 1, 2, 3]);
    expect(wallsLeaving(shape(box(-3, 2, 5, 5)), store)).toEqual([0, 2, 3]);
    expect(wallsLeaving(shape(box(0, 0, 5, 9)), store)).toEqual([1, 2, 3]);
    expect(wallsLeaving(shape(box(0, 0, 5, 5)), store)).toBeNull();
    // A strip 3 cm wide is no ground beside a room, and leaves the floor all the same.
    expect(wallsLeaving(shape(box(5, 5, 11, 5.03)), store)).toEqual([0, 1, 2]);
  });

  it('takes what is narrower than two roundings for a wall, never for ground', () => {
    const strip = shape(box(4, -5, 4.03, 20));
    for (const room of [store, shape(box(4, 0, 10, 8)), shape(box(4.03, 0, 10, 8))]) {
      expect(how(strip, room)).toBe('apart');
      expect(how(room, strip)).toBe('apart');
    }
    expect(how(shape(box(4, -5, 4.05, 20)), store)).toBe('cuts');
  });

  it('judges two halls with a neck between them by each hall', () => {
    // The first hall from 0 to 4, the second from 10 to 14, joined by a neck 3 cm wide.
    const halls = shape([
      [0, 0],
      [4, 0],
      [4, 2],
      [10, 2],
      [10, 0],
      [14, 0],
      [14, 4],
      [10, 4],
      [10, 2.03],
      [4, 2.03],
      [4, 4],
      [0, 4],
    ]);
    // Over the neck alone.
    expect(how(shape(box(5, 0, 9, 4)), halls)).toBe('apart');
    expect(how(shape(box(4, 0, 10, 4)), halls)).toBe('apart');
    // Over one of the halls, either one, and all of it.
    expect(how(shape(box(-1, -1, 5, 5)), halls)).toBe('cuts');
    expect(how(shape(box(9, -1, 15, 5)), halls)).toBe('cuts');
    expect(how(shape(box(0, 0, 4, 4)), halls)).toBe('inside');
    expect(how(shape(box(10, 0, 14, 4)), halls)).toBe('inside');
    expect(how(shape(box(0, 0, 14, 4)), halls)).toBe('around');
    expect(how(halls, halls)).toBe('same');
    // In a yard with a pit under the neck: both halls are on its ground.
    expect(how(halls, shape(box(0, 0, 14, 4), box(4.5, 0.5, 9.5, 3.5)))).toBe('inside');
  });
});

// -------------------------------------------------------- against an independent, slow answer

/**
 * Lines a shape's walls may lie on, unevenly: some stripes between them are only 10 cm wide. A shape
 * is a set of the cells between them, so what two shapes share is plain counting.
 */
const LINES = [0, 1, 1.1, 2.4, 4, 4.1, 6];
/** The same, with stripes that are no ground: 3, 3.5 and 5 cm wide. */
const THIN = [0, 0.03, 0.3, 0.335, 0.6, 0.65, 0.9];
const SIZE = LINES.length - 1;
type Cells = ReadonlySet<number>;

/** The walls round a set of cells, chained into rings: the longest box first, its holes after it. */
function traced(cells: Cells, lines: readonly number[]): Metres[][] | null {
  const from = new Map<string, [number, number]>();
  const wall = (a: [number, number], b: [number, number]) => {
    if (from.has(a.join())) return false;
    from.set(a.join(), b);
    return true;
  };
  for (const cell of cells) {
    const [x, y] = [cell % SIZE, Math.floor(cell / SIZE)];
    const has = (dx: number, dy: number) =>
      x + dx >= 0 && x + dx < SIZE && y + dy >= 0 && cells.has((y + dy) * SIZE + x + dx);
    const ok =
      (has(0, -1) || wall([x, y], [x + 1, y])) &&
      (has(1, 0) || wall([x + 1, y], [x + 1, y + 1])) &&
      (has(0, 1) || wall([x + 1, y + 1], [x, y + 1])) &&
      (has(-1, 0) || wall([x, y + 1], [x, y]));
    // Two cells that touch by a corner alone make no plain outline.
    if (!ok) return null;
  }
  const rings: Metres[][] = [];
  while (from.size > 0) {
    const ring: Metres[] = [];
    let [key] = from.keys();
    for (let next = from.get(key!); next !== undefined; next = from.get(key)) {
      from.delete(key!);
      ring.push([lines[next[0]]!, lines[next[1]]!]);
      key = next.join();
    }
    rings.push(ring);
  }
  const wide = (ring: Metres[]) => {
    const xs = ring.map(([x]) => x);
    return Math.max(...xs) - Math.min(...xs);
  };
  return rings.sort((a, b) => wide(b) - wide(a));
}

/** Cells that hang together, grown from one: rectangles, Ls, combs, and rings with holes. */
const cellSetOn = (lines: readonly number[]) =>
  fc
    .oneof(
      fc
        .tuple(fc.nat(SIZE * SIZE - 1), fc.array(fc.nat(400), { maxLength: 24 }))
        .map(([first, picks]): Cells => {
          const cells = new Set([first]);
          for (const pick of picks) {
            const all = [...cells];
            const cell = all[pick % all.length]!;
            const [x, y] = [cell % SIZE, Math.floor(cell / SIZE)];
            const [dx, dy] = [
              [1, 0],
              [0, 1],
              [-1, 0],
              [0, -1],
            ][pick % 4]!;
            const [nx, ny] = [x + dx!, y + dy!];
            if (nx >= 0 && nx < SIZE && ny >= 0 && ny < SIZE) cells.add(ny * SIZE + nx);
          }
          return cells;
        }),
      fc
        .tuple(fc.nat(SIZE - 1), fc.nat(SIZE - 1), fc.nat(SIZE - 1), fc.nat(SIZE - 1))
        .map(([a, b, c, d]): Cells => {
          const cells = new Set<number>();
          for (let x = Math.min(a, b); x <= Math.max(a, b); x += 1) {
            for (let y = Math.min(c, d); y <= Math.max(c, d); y += 1) cells.add(y * SIZE + x);
          }
          return cells;
        }),
      // A frame with one to four cells cut out of it.
      fc.array(fc.nat(15), { minLength: 1, maxLength: 4 }).map((out): Cells => {
        const cells = new Set(Array.from({ length: SIZE * SIZE }, (_, n) => n));
        for (const n of out) cells.delete((1 + Math.floor(n / 4)) * SIZE + 1 + (n % 4));
        return cells;
      }),
    )
    .map((cells) => ({ cells, rings: traced(cells, lines) }))
    .filter((one): one is { cells: Cells; rings: Metres[][] } => one.rings !== null);

const cellSet = cellSetOn(LINES);

/** Two of them: often the second fills a hole of the first, or is it but for its holes. */
const pairs = fc
  .tuple(cellSet, cellSet, fc.nat(9))
  .map(([a, b, how]): readonly [typeof a, typeof a] => {
    const hole = a.rings[1];
    if (how > 2 || hole === undefined) return how === 9 ? [a, a] : [a, b];
    const outer = how === 0;
    const ring = (outer ? a.rings[0] : hole) as Metres[];
    const cells = new Set<number>();
    for (let cell = 0; cell < SIZE * SIZE; cell += 1) {
      const [x, y] = [cell % SIZE, Math.floor(cell / SIZE)];
      const middle: WayfindingCoordinate = [
        (LINES[x]! + LINES[x + 1]!) / 2,
        (LINES[y]! + LINES[y + 1]!) / 2,
      ];
      if (inPolygon(middle, [ring.map(([east, north]) => [east, north])])) cells.add(cell);
    }
    return [a, { cells, rings: [ring] }];
  });

describe('against counting', () => {
  it('says of any two shapes on uneven lines what their cells say, turned and rounded as well', () => {
    const seen = new Map<string, number>();
    fc.assert(
      fc.property(
        pairs,
        fc.constantFrom(0, 0, 0.3, 1.1),
        fc.array(fc.integer({ min: -1, max: 1 }), { minLength: 40, maxLength: 40 }),
        fc.nat(20),
        fc.boolean(),
        ([a, b], turn, shakes, start, back) => {
          // Saving rounds a corner by up to 7 mm, and here it is 1 mm off besides.
          let n = 0;
          const shake = () => (shakes[(n += 1) % shakes.length] ?? 0) / 1000;
          const drawn = (rings: Metres[][]) =>
            shape(
              ...rings.map((ring) => {
                const from = start % ring.length;
                const its = [...ring.slice(from), ...ring.slice(0, from)].map(([x, y]): Metres => [
                  x * Math.cos(turn) - y * Math.sin(turn) + shake(),
                  x * Math.sin(turn) + y * Math.cos(turn) + shake(),
                ]);
                return back ? its.toReversed() : its;
              }),
            );
          const parts = partsOf(drawn(a.rings), drawn(b.rings));
          const truth = {
            shared: [...a.cells].some((cell) => b.cells.has(cell)),
            alone: [...a.cells].some((cell) => !b.cells.has(cell)),
            rest: [...b.cells].some((cell) => !a.cells.has(cell)),
          };
          const { shared, alone, rest } = parts;
          expect({ shared, alone, rest }).toEqual(truth);
          const kind = JSON.stringify([truth, a.rings.length > 1 || b.rings.length > 1]);
          seen.set(kind, (seen.get(kind) ?? 0) + 1);
        },
      ),
      { numRuns: 6_000 },
    );
    // Each of the five answers came up, with holes and without.
    expect(seen.size).toBe(10);
  });

  it('agrees with the area that two slanting outlines share', () => {
    type Point = readonly [number, number];
    const area = (ring: readonly Point[]) =>
      Math.abs(
        ring.reduce((sum, [x, y], n) => {
          const [u, v] = ring[(n + 1) % ring.length]!;
          return sum + x * v - u * y;
        }, 0) / 2,
      );
    /** What is left of `ring` inside `by`, which bulges out everywhere: cut by each of its walls. */
    const cut = (ring: readonly Point[], by: readonly Point[]) =>
      by.reduce<readonly Point[]>((left, a, n) => {
        const b = by[(n + 1) % by.length]!;
        const side = ([x, y]: Point) => (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
        return left.flatMap((p, m) => {
          const q = left[(m + 1) % left.length]!;
          const [here, there] = [side(p), side(q)];
          const t = here / (here - there);
          const meets: Point[] =
            here > 0 !== there > 0 ? [[p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]] : [];
          return [...(here > 0 ? [p] : []), ...meets];
        });
      }, ring);
    const bulging = fc
      .tuple(
        fc.integer({ min: 0, max: 40 }),
        fc.integer({ min: 0, max: 40 }),
        fc.integer({ min: 5, max: 40 }),
        fc.integer({ min: 3, max: 7 }),
        fc.nat(60),
      )
      .map(([x, y, radius, corners, turn]) =>
        Array.from({ length: corners }, (_, n): Metres => {
          const angle = turn / 10 + (n * 2 * Math.PI) / corners;
          return [(x + radius * Math.cos(angle)) / 4, (y + radius * Math.sin(angle)) / 4];
        }),
      );
    // The least there is of a part: the tip of a corner of 60 degrees, 2 cm deep.
    const [some, much] = [0.0002, 0.5];
    fc.assert(
      fc.property(bulging, bulging, (a, b) => {
        const [one, other] = [shape(a), shape(b)];
        const { shared, alone, rest } = partsOf(one, other);
        // By the positions as they are saved.
        const [p, q] = [one, other].map(({ polygon }) => polygon[0]!.slice(0, -1));
        const common = area(cut(p!, q!));
        for (const [says, is] of [
          [shared, common],
          [alone, area(p!) - common],
          [rest, area(q!) - common],
        ] as const) {
          if (is > much) expect(says).toBe(true);
          if (is < some) expect(says).toBe(false);
        }
      }),
      { numRuns: 4_000 },
    );
  });
});

describe('against the definition, point by point', () => {
  const STEP = 0.005;
  /** Further than any point of a cell of the grid is from its middle. */
  const SLACK = STEP * 0.72;
  const SAME = 0.02;
  type Shape = ReturnType<typeof shape>;
  /** How deep a point is in a shape, and under 0 how far from it. */
  const depthIn = ({ polygon }: Shape) => {
    const walls = polygon.flatMap((ring) =>
      ring.slice(1).map(([bx, by], n) => {
        const [ax, ay] = ring[n]!;
        const [dx, dy] = [bx - ax, by - ay];
        return { ax, ay, dx, dy, by, squared: dx * dx + dy * dy };
      }),
    );
    return (x: number, y: number) => {
      let [least, inside] = [Infinity, false];
      for (const { ax, ay, dx, dy, by, squared } of walls) {
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / squared));
        const [u, v] = [x - ax - t * dx, y - ay - t * dy];
        least = Math.min(least, u * u + v * v);
        // The holes lie apart and inside, so all walls count alike.
        if (ay > y !== by > y && x < (dx * (y - ay)) / dy + ax) inside = !inside;
      }
      return inside ? Math.sqrt(least) : -Math.sqrt(least);
    };
  };
  /** Whether some point is more than `a` and `b` in two depths: null where the grid cannot tell. */
  const asked = (a: number, b: number) => {
    let answer: boolean | null = false;
    return {
      point: (p: number, q: number) => {
        if (answer === true || p <= a - SLACK || q <= b - SLACK) return;
        answer = p > a && q > b ? true : null;
      },
      answer: () => answer,
    };
  };
  const and = (one: boolean | null, other: boolean | null) =>
    one === false || other === false ? false : one === null || other === null ? null : true;

  it('says of halls with necks, strips and rooms beside them what each of their points says', () => {
    const seen = new Map<string, number>();
    fc.assert(
      fc.property(
        cellSetOn(THIN),
        cellSetOn(THIN),
        fc.constantFrom(0, 0, 0.4),
        fc.tuple(fc.integer({ min: -35, max: 35 }), fc.integer({ min: -35, max: 35 })),
        (a, b, turn, [east, north]) => {
          const [one, other] = [a, b].map(({ rings }, n) =>
            shape(
              ...rings.map((ring) =>
                ring.map(([x, y]): Metres => {
                  const [u, v] = n === 0 ? [x, y] : [x + east / 1000, y + north / 1000];
                  return [
                    u * Math.cos(turn) - v * Math.sin(turn),
                    u * Math.sin(turn) + v * Math.cos(turn),
                  ];
                }),
              ),
            ),
          ) as [Shape, Shape];
          const [inOne, inOther] = [depthIn(one), depthIn(other)];
          const [both, back] = [asked(SAME, 0), asked(0, SAME)];
          const [alone, leaves] = [asked(SAME, 0), asked(0, SAME)];
          const [rest, left] = [asked(SAME, 0), asked(0, SAME)];
          const [east1, north1] = [
            Math.max(one.east, other.east),
            Math.max(one.north, other.north),
          ];
          for (let x = Math.min(one.west, other.west); x < east1; x += STEP) {
            for (let y = Math.min(one.south, other.south); y < north1; y += STEP) {
              const [p, q] = [inOne(x, y), inOther(x, y)];
              both.point(p, q);
              back.point(p, q);
              alone.point(p, -q);
              leaves.point(p, -q);
              rest.point(q, -p);
              left.point(q, -p);
            }
          }
          const truth = {
            shared: and(both.answer(), back.answer()),
            alone: and(alone.answer(), leaves.answer()),
            rest: and(rest.answer(), left.answer()),
          };
          const says = partsOf(one, other);
          for (const part of ['shared', 'alone', 'rest'] as const) {
            if (truth[part] === null) continue;
            expect([part, says[part]]).toEqual([part, truth[part]]);
            const key = `${part} ${String(truth[part])}`;
            seen.set(key, (seen.get(key) ?? 0) + 1);
          }
          if (leaves.answer() !== null) {
            expect(wallsLeaving(one, other) !== null).toBe(leaves.answer());
          }
        },
      ),
      { numRuns: 400 },
    );
    expect(seen.size).toBe(6);
    for (const count of seen.values()) expect(count).toBeGreaterThan(20);
  }, 60_000);
});

describe('a rectangle', () => {
  const ring = closed(box(2, 3, 10, 8));
  const corners = ring.slice(0, 4);

  it('is known by its four corners, from any of them and either way round', () => {
    const answer = rectangleOf(ring);
    expect(answer).toEqual({
      west: ring[0]![0],
      south: ring[0]![1],
      east: ring[2]![0],
      north: ring[2]![1],
    });
    for (let n = 0; n < 4; n += 1) {
      const turned = [...corners.slice(n), ...corners.slice(0, n)];
      for (const its of [turned, turned.toReversed()]) {
        expect(rectangleOf([...its, its[0]!])).toEqual(answer);
      }
    }
    expect(
      rectangleOf(
        closed([
          [2, 3],
          [10, 3.01],
          [10.01, 8],
          [2, 8],
        ]),
      ),
    ).not.toBeNull();
  });

  it.each<[string, readonly Metres[]]>([
    [
      'a wall that leans by 10 cm',
      [
        [2, 3],
        [10, 3.1],
        [10, 8],
        [2, 8],
      ],
    ],
    [
      'a bow tie',
      [
        [2, 3],
        [10, 8],
        [10, 3],
        [2, 8],
      ],
    ],
    [
      'a triangle',
      [
        [2, 3],
        [10, 3],
        [10, 8],
      ],
    ],
    [
      'five corners',
      [
        [2, 3],
        [6, 3],
        [10, 3],
        [10, 8],
        [2, 8],
      ],
    ],
    [
      'one corner twice',
      [
        [2, 3],
        [10, 3],
        [10, 8],
        [10, 8],
      ],
    ],
    [
      'no width',
      [
        [2, 3],
        [2, 3],
        [2, 8],
        [2, 8],
      ],
    ],
  ])('is not %s', (_, its) => {
    expect(rectangleOf(closed(its))).toBeNull();
  });

  it('is drawn from any two opposite corners, the same way each time', () => {
    const [a, b, c, d] = corners as [
      WayfindingCoordinate,
      WayfindingCoordinate,
      WayfindingCoordinate,
      WayfindingCoordinate,
    ];
    for (const [one, other] of [
      [a, c],
      [c, a],
      [b, d],
      [d, b],
    ] as const) {
      expect(rectangleRing(one, other)).toEqual(ring);
    }
    for (const point of ring.flat()) expect(roundCoordinate(point)).toBe(point);
    expect(toMetres(frame, a[0], a[1]).x).toBeCloseTo(2, 1);
  });
});
