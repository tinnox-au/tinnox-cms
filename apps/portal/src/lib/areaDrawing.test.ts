import { wayfindingMapMetres } from '@tinnox/domain';
import { describe, expect, it } from 'vitest';
import {
  inventedMap,
  wayfindingVersion,
  withRoom,
} from '../features/wayfinding/wayfinding.test-support.ts';
import {
  bothPut,
  canFinish,
  cornerAfter,
  drawingOf,
  finished,
  handlesOf,
  hasBegun,
  losesWork,
  nearbyOf,
  newDrawing,
  oneBack,
  outlineOf,
  putNext,
  singleCorners,
  spokenOf,
  tracing,
  wallsBeside,
  withCorner,
  withUnread,
  withoutCorner,
} from './areaDrawing.ts';
import { openVersion } from './wayfindingPlaces.ts';

const { map } = openVersion(wayfindingVersion(1), 1, withRoom(inventedMap(), 'Finch')).check
  .checked;
const metres = wayfindingMapMetres(map);
const at = (eastM: number, northM: number) => ({ eastM, northM });

describe('drawing a rectangle', () => {
  it('takes two opposite corners, whichever comes first, and goes back a step at a time', () => {
    const start = newDrawing('ground');
    expect(start.ref).toMatch(/^area-[0-9a-f-]{36}$/);
    expect(newDrawing('ground').ref).not.toBe(start.ref);
    expect([outlineOf(start, metres), handlesOf(start)]).toEqual([null, []]);
    const one = withCorner(start, 0, at(4, 8));
    expect([one.active, bothPut(one), handlesOf(one).length]).toEqual([1, null, 1]);
    const two = withCorner(one, one.active, at(-4, 1));
    expect(two.active).toBe(1);
    const ring = outlineOf(two, metres);
    const other = withCorner(withCorner(start, 0, at(-4, 1)), 1, at(4, 8));
    expect(outlineOf(other, metres)).toEqual(ring);
    expect(ring?.[0]).toEqual(metres.coordinateOf(at(-4, 1)));
    // Of a new room either corner can be moved, and the other one stays.
    const [first] = handlesOf(two);
    const moved = withCorner(first!.taken, first!.taken.active, at(5, 8));
    expect(moved.corners).toEqual([at(5, 8), at(-4, 1)]);
    expect(oneBack(moved)).toMatchObject({ corners: two.corners, active: 0 });
    expect(oneBack(oneBack(moved)).corners).toEqual(one.corners);
    expect(oneBack(oneBack(oneBack(moved))).corners).toEqual(start.corners);
    expect(oneBack(start)).toBe(start);
  });

  it('counts what is typed in one field in one go as one step', () => {
    let drawing = newDrawing('ground');
    for (const eastM of [1, 12, 12.5]) drawing = withCorner(drawing, 0, { eastM }, '0:eastM');
    drawing = withCorner(drawing, 0, { northM: 3 }, '0:northM');
    // Typing stays at its corner.
    expect(drawing).toMatchObject({ active: 0, corners: [at(12.5, 3), {}] });
    expect(oneBack(drawing).corners[0]).toEqual({ eastM: 12.5, northM: null });
    expect(oneBack(oneBack(drawing)).corners[0]).toEqual({ eastM: null, northM: null });
    // To empty it again is a step of its own: what it was before is not lost with it.
    const room = drawingOf(map.areas, metres, 'room')!;
    const typed = withCorner(room, 1, { eastM: 9 }, '1:eastM');
    const emptied = withCorner(typed, 1, { eastM: null }, '1:eastM');
    expect(handlesOf(emptied)[2]!.at.eastM).toBe(9);
    expect(hasBegun(handlesOf(emptied)[0]!.taken)).toBe(true);
    const anew = withCorner(emptied, 1, { eastM: 8 }, '1:eastM');
    expect(oneBack(anew).corners).toEqual(typed.corners);
  });

  it('moves one corner of a room that is there, and the one opposite stays', () => {
    const room = map.areas.features[0]!;
    const drawing = drawingOf(map.areas, metres, 'room')!;
    expect(drawingOf(map.areas, metres, 'nowhere')).toBeNull();
    expect(outlineOf(drawing, metres)?.toSorted()).toEqual(
      [...room.geometry.coordinates[0]!].toSorted(),
    );
    const names = handlesOf(drawing).map(({ name, isActive }) => (isActive ? name : null));
    expect(names).toEqual([null, null, 'North-east', null]);
    const [southWest, southEast, northEast, northWest] = handlesOf(drawing);
    for (const [one, opposite] of [
      [southWest, northEast],
      [southEast, northWest],
      [northEast, southWest],
      [northWest, southEast],
    ]) {
      expect(one!.taken.corners).toEqual([opposite!.at, one!.at]);
      expect(outlineOf(one!.taken, metres)).toEqual(outlineOf(drawing, metres));
    }
    // Drawn past the one opposite, the corner has another name.
    const { eastM, northM } = southWest!.at;
    const past = withCorner(drawing, 1, at(eastM - 3, northM + 2));
    expect(handlesOf(past).find(({ isActive }) => isActive)?.name).toBe('North-west');
  });

  it('offers the nearest corner of another outline or of the level, exactly', () => {
    const [west, south] = map.areas.features[0]!.geometry.coordinates[0]![0]!;
    const corner = metres.pointOf([west, south]);
    const near = (eastM: number, northM: number) =>
      nearbyOf(withCorner(newDrawing('ground'), 1, at(eastM, northM)), map, map.areas, metres)
        .corner;
    // The first corner is still to be put, and it is the active one.
    expect(near(corner.eastM, corner.northM)).toBeNull();
    const by = (drawing: ReturnType<typeof newDrawing>) =>
      nearbyOf({ ...drawing, active: 1 }, map, map.areas, metres).corner;
    const beside = by(
      withCorner(newDrawing('ground'), 1, at(corner.eastM + 0.3, corner.northM - 0.4)),
    );
    expect(beside).toMatchObject({ of: '“Finch”', awayM: expect.closeTo(0.5) as number });
    expect(metres.coordinateOf(beside!.at)).toEqual([west, south]);
    expect(
      by(withCorner(newDrawing('ground'), 1, at(corner.eastM - 0.8, corner.northM - 0.8))),
    ).toBeNull();
    // Never its own.
    const its = handlesOf(drawingOf(map.areas, metres, 'room')!)[0]!.taken;
    expect(nearbyOf(its, map, map.areas, metres).corner).toBeNull();
    const edge = metres.pointOf(map.levels.features[0]!.geometry.coordinates[0]![0]!);
    expect(by(withCorner(newDrawing('ground'), 1, at(edge.eastM + 0.1, edge.northM)))?.of).toBe(
      'the edge of Ground',
    );
  });
});

describe('drawing a free outline', () => {
  const L = [at(0, 0), at(6, 0), at(6, 2), at(2, 2), at(2, 5), at(0, 5)];
  const traced = (corners = L) =>
    corners.reduce(
      (drawing, corner) => withCorner(drawing, drawing.active, corner),
      tracing(newDrawing('ground')),
    );

  it('takes corner after corner, and is an outline once it is finished', () => {
    let drawing = tracing(newDrawing('ground'));
    expect([hasBegun(drawing), canFinish(drawing), spokenOf(drawing)]).toEqual([false, false, 0]);
    for (const [n, corner] of L.entries()) {
      drawing = withCorner(drawing, drawing.active, corner);
      expect(drawing.active).toBe(n + 1);
      expect(spokenOf(drawing)).toBe(n);
      expect([canFinish(drawing), losesWork(drawing)]).toEqual([n >= 2, n >= 2]);
      expect(hasBegun(drawing)).toBe(true);
    }
    expect(outlineOf(drawing, metres)).toBeNull();
    const done = finished(drawing);
    expect(done).toMatchObject({ shape: 'free', corners: L, active: 5 });
    expect(outlineOf(done, metres)).toEqual([...L, L[0]!].map(metres.coordinateOf));
    // A step back opens it again, and each more takes one corner away.
    expect(oneBack(done)).toMatchObject({ shape: 'traced', active: 6 });
    expect(oneBack(oneBack(done)).corners).toHaveLength(6);
    // With two corners there is nothing to finish.
    const two = traced(L.slice(0, 2));
    expect(finished(two)).toBe(two);
  });

  it('takes a typed corner when it is added, and no half of one', () => {
    let drawing = traced(L.slice(0, 2));
    drawing = withCorner(drawing, 2, { eastM: 6 }, '1:eastM');
    expect([drawing.active, canFinish(drawing)]).toEqual([2, false]);
    drawing = withCorner(drawing, 2, { northM: 2 }, '1:northM');
    // It counts already: "Finish" takes it along.
    expect([drawing.corners.length, drawing.active, canFinish(drawing)]).toEqual([3, 2, true]);
    expect(finished(drawing).corners).toEqual(L.slice(0, 3));
    const added = withCorner(drawing, 2, {});
    expect([added.corners.length, added.active]).toEqual([4, 3]);
    const half = withCorner(added, 3, { eastM: 1 }, '1:eastM');
    expect([canFinish(half), finished(half)]).toEqual([false, half]);
    // The one before it can be put on a corner nearby, and the next one is still the next.
    const put = withCorner(added, 2, at(6, 2.1));
    expect(put).toMatchObject({ active: 3, corners: [L[0], L[1], at(6, 2.1), {}] });
  });

  it('gives a corner more after another, takes one out, and stops at three', () => {
    const done = { ...finished(traced()), active: 1 };
    const more = cornerAfter(done);
    expect([more.active, more.corners[2], more.corners.length]).toEqual([2, at(6, 1), 7]);
    expect(withoutCorner(more)).toMatchObject({ corners: L, active: 1 });
    // After the last one is before the first.
    const last = cornerAfter({ ...done, active: 5 });
    expect([last.active, last.corners[6]]).toEqual([6, at(0, 2.5)]);
    let few = withoutCorner({ ...done, active: 0 });
    expect([few.active, few.corners]).toEqual([0, L.slice(1)]);
    few = withoutCorner(withoutCorner(few));
    expect(few.corners).toHaveLength(3);
    expect(withoutCorner(few)).toBe(few);
    expect(oneBack(more)).toMatchObject({ corners: L, active: 1 });
    // None beside a corner whose number is typed anew: that is the corner from before.
    const typed = withCorner(done, 1, { eastM: null }, '1:eastM');
    expect(cornerAfter(typed).corners).toEqual(more.corners);
    expect(outlineOf(typed, metres)).toBeNull();
  });

  it('says how long the walls beside a corner are', () => {
    const done = finished(traced());
    expect(wallsBeside({ ...done, active: 1 })).toEqual([
      { to: 1, metres: 6 },
      { to: 3, metres: 2 },
    ]);
    expect(wallsBeside({ ...done, active: 0 })).toEqual([
      { to: 6, metres: 5 },
      { to: 2, metres: 6 },
    ]);
    // While it is traced only the one before is there.
    expect(wallsBeside(traced(L.slice(0, 2)))).toEqual([{ to: 1, metres: 6 }]);
    expect(wallsBeside(traced(L.slice(0, 1)))).toEqual([]);
  });

  it('opens a rectangle as single corners, and goes back to it', () => {
    const room = drawingOf(map.areas, metres, 'room')!;
    const single = singleCorners(room);
    expect(single).toMatchObject({ shape: 'free', active: 2 });
    expect(outlineOf(single, metres)).toEqual(outlineOf(room, metres));
    expect(oneBack(single)).toMatchObject({ shape: 'rectangle', corners: room.corners });
    // Nothing of it is lost: no corner has moved.
    expect([hasBegun(single), losesWork(single)]).toEqual([false, false]);
    const moved = withCorner(single, 2, at(1, 1));
    expect([hasBegun(moved), losesWork(moved)]).toEqual([true, true]);
    expect(losesWork(oneBack(moved))).toBe(false);
  });

  it('opens a room that is no rectangle by its corners, as they are', () => {
    const { areas } = map;
    const ring = [...L, L[0]!].map(metres.coordinateOf);
    const [first] = areas.features;
    const other = {
      ...areas,
      features: [
        { ...first!, geometry: { type: 'Polygon' as const, coordinates: [ring.toReversed()] } },
      ],
    };
    const drawing = drawingOf(other, metres, 'room')!;
    expect(drawing).toMatchObject({ shape: 'free', active: 0, isNew: false });
    expect(outlineOf(drawing, metres)).toEqual(ring.toReversed());
    // Of a new rectangle with both corners there is nothing that two clicks do not give again.
    const two = withCorner(withCorner(newDrawing('ground'), 0, at(0, 0)), 1, at(4, 4));
    expect([hasBegun(two), losesWork(two), losesWork(singleCorners(two))]).toEqual([
      true,
      false,
      true,
    ]);
  });

  it('has a handle at each corner, which takes hold of it', () => {
    const done = { ...finished(traced()), active: 1 };
    const handles = handlesOf(done);
    expect(handles.map(({ at: where }) => where)).toEqual(L);
    expect(handles.findIndex(({ isActive }) => isActive)).toBe(1);
    expect(handles[3]!.taken).toMatchObject({ active: 3, corners: L, spot: null });
    // Another one is taken from where they were, also while a number is typed anew.
    const typed = withCorner(done, 1, { northM: null }, '1:northM');
    expect(handlesOf(typed)[3]!.taken).toMatchObject({ active: 3, corners: L });
    // Nothing came of what was typed, so there is no step back to it.
    expect(handlesOf(typed)[3]!.taken.past).toEqual(done.past);
    const room = drawingOf(map.areas, metres, 'room')!;
    const emptied = withCorner(room, 1, { eastM: null }, '1:eastM');
    for (const { taken } of handlesOf(emptied)) {
      expect([hasBegun(taken), losesWork(taken)]).toEqual([false, false]);
    }
  });

  it('asks for a new outline whose corner is being typed anew, as for any that is finished', () => {
    const three = finished(traced(L.slice(0, 3)));
    expect(losesWork(three)).toBe(true);
    expect(losesWork(withCorner(three, 2, { eastM: null }, '2:eastM'))).toBe(true);
  });

  it('keeps what cannot be read until that number is put otherwise, and waits for it', () => {
    const key = '0:3:eastM';
    const three = traced(L.slice(0, 3));
    const begun = withCorner(withCorner(three, 3, at(-3, 1), 'x'), 3, { eastM: -3 }, key);
    const half = withUnread(begun, 3, 'eastM', '-3,5', key);
    expect([canFinish(begun), canFinish(half), finished(half)]).toEqual([true, false, half]);
    expect(half.corners).toEqual(begun.corners);
    // Another number leaves it, and a step back from that one does too.
    const other = withCorner(half, 3, { northM: 2 }, '0:3:northM');
    expect([...other.unread]).toEqual([['3:eastM', '-3,5']]);
    expect([...oneBack(other).unread]).toEqual([['3:eastM', '-3,5']]);
    expect(oneBack(oneBack(other))).toMatchObject({ unread: new Map(), corners: begun.corners });
    expect(withCorner(half, 3, { eastM: -3.5 }, key).unread.size).toBe(0);
    // A click puts that corner, which was not whole, and not the one after it.
    const put = putNext(half, at(0, 5));
    expect([put.unread.size, put.corners[3]]).toEqual([0, at(0, 5)]);
  });

  it('goes back to the corner from before what cannot be read when another one is taken', () => {
    const moved = withCorner(finished(traced(L)), 5, at(0, 6));
    for (const typed of ['-3', null]) {
      const begun = typed === null ? moved : withCorner(moved, 5, { eastM: Number(typed) }, 'x');
      const half = withUnread(begun, 5, 'eastM', '-3,5', 'x');
      for (const on of [handlesOf(half)[1]!.taken, cornerAfter(half), withoutCorner(half)]) {
        expect([on.unread.size, on.corners.slice(1, 5)]).toEqual([0, L.slice(1, 5)]);
      }
      expect(handlesOf(half)[1]!.taken).toMatchObject({ corners: moved.corners, past: moved.past });
    }
  });

  it('puts the corner after one that was typed, and not in its place', () => {
    const typed = withCorner(traced(L.slice(0, 2)), 2, { eastM: 6 }, '2:eastM');
    const both = withCorner(typed, 2, { northM: 2 }, '2:northM');
    const next = putNext(both, L[3]!);
    expect(next).toMatchObject({ active: 4, corners: [...L.slice(0, 4), {}] });
    // A step back takes only the click.
    expect(oneBack(next).corners).toEqual([...L.slice(0, 3), { eastM: null, northM: null }]);
    // Half a corner is made whole by the click.
    expect(putNext(typed, L[2]!).corners).toHaveLength(4);
    const first = putNext(newDrawing('ground'), at(0, 0));
    expect(putNext(first, at(4, 4))).toMatchObject({ corners: [at(0, 0), at(4, 4)] });
  });

  it('offers the nearest place on a wall, at any angle', () => {
    const { areas } = map;
    const [first] = areas.features;
    const ring = [at(0, 0), at(8, 4), at(4, 8), at(0, 0)].map(metres.coordinateOf);
    const other = {
      ...areas,
      features: [{ ...first!, geometry: { type: 'Polygon' as const, coordinates: [ring] } }],
    };
    const near = (eastM: number, northM: number) =>
      nearbyOf(traced([at(eastM, northM)]), map, other, metres);
    const { wall, corner } = near(4.2, 1.6);
    expect(corner).toBeNull();
    expect(wall).toMatchObject({ of: '“Finch”', awayM: expect.closeTo(0.447, 2) as number });
    expect([wall!.at.eastM, wall!.at.northM]).toEqual([expect.closeTo(4, 1), expect.closeTo(2, 1)]);
    // By a corner the corner itself is the one.
    expect(near(-0.3, -0.2)).toMatchObject({ corner: { of: '“Finch”' }, wall: null });
    expect(near(5, 1)).toMatchObject({ corner: null, wall: null });
  });
});
