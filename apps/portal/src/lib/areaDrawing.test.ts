import { wayfindingMapMetres } from '@tinnox/domain';
import { describe, expect, it } from 'vitest';
import {
  inventedMap,
  wayfindingVersion,
  withRoom,
} from '../features/wayfinding/wayfinding.test-support.ts';
import {
  bothPut,
  cornerNearby,
  drawingOf,
  handlesOf,
  newDrawing,
  oneBack,
  outlineOf,
  withCorner,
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
      cornerNearby(withCorner(newDrawing('ground'), 1, at(eastM, northM)), map, map.areas, metres);
    // The first corner is still to be put, and it is the active one.
    expect(near(corner.eastM, corner.northM)).toBeNull();
    const by = (drawing: ReturnType<typeof newDrawing>) =>
      cornerNearby({ ...drawing, active: 1 }, map, map.areas, metres);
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
    expect(cornerNearby(its, map, map.areas, metres)).toBeNull();
    const edge = metres.pointOf(map.levels.features[0]!.geometry.coordinates[0]![0]!);
    expect(by(withCorner(newDrawing('ground'), 1, at(edge.eastM + 0.1, edge.northM)))?.of).toBe(
      'the edge of Ground',
    );
  });
});
