/**
 * The rectangle a member is drawing in the map editor, before it is taken into the draft
 * (docs/wayfinding-map-drawing-design.md, "Rooms and shops"): two opposite corners, in metres from
 * the centre of the map. Plain steps from one state to the next, with no DOM.
 */
import type { WayfindingAreaAdd, WayfindingRoomKind } from '@tinnox/contracts';
import {
  wayfindingRectangleOf,
  wayfindingRectangleRing,
  type CheckedWayfindingMap,
  type wayfindingMapMetres,
  type WayfindingMapPoint,
} from '@tinnox/domain';

type Metres = ReturnType<typeof wayfindingMapMetres>;
type Areas = CheckedWayfindingMap['map']['areas'];

/** Null where nothing was put or typed yet. */
export interface Corner {
  readonly eastM: number | null;
  readonly northM: number | null;
}
type Corners = readonly [Corner, Corner];

export interface AreaDrawing {
  readonly ref: string;
  readonly level: string;
  /** Only of a new room: that of one that is there is never changed. */
  readonly kind: WayfindingRoomKind;
  /** The draft does not have it yet. */
  readonly isNew: boolean;
  /** Of a room that is there, the first stays where it is and the second is the one that moves. */
  readonly corners: Corners;
  /** The corner that the next click, drag or button puts. */
  readonly active: 0 | 1;
  /** Where a finger tapped: a corner only once the member says so. */
  readonly spot: WayfindingMapPoint | null;
  /** A finger has tapped, so the button that puts a corner there is needed. */
  readonly byFinger: boolean;
  /** What "Back one point" goes back to, the last one last. */
  readonly past: readonly {
    readonly corners: Corners;
    readonly active: 0 | 1;
    readonly by: string;
  }[];
}

const NOWHERE: Corner = { eastM: null, northM: null };
const START = { spot: null, byFinger: false, past: [] } as const;

/** A room to be drawn. Its reference is made here, once, and stays with it. */
export const newDrawing = (level: string): AreaDrawing => ({
  ...START,
  ref: `area-${crypto.randomUUID()}`,
  level,
  kind: 'shop',
  isNew: true,
  corners: [NOWHERE, NOWHERE],
  active: 0,
});

/** A room of the draft to be drawn again, by its north-east corner first. Null when it is no rectangle. */
export function drawingOf(areas: Areas, metres: Metres, ref: string): AreaDrawing | null {
  const area = areas.features.find(({ properties }) => properties.ref === ref);
  const box = area && wayfindingRectangleOf(area.geometry.coordinates[0] ?? []);
  if (area === undefined || box === null || box === undefined) return null;
  return {
    ...START,
    ref,
    level: area.properties.level,
    kind: area.properties.kind as WayfindingRoomKind,
    isNew: false,
    corners: [metres.pointOf([box.west, box.south]), metres.pointOf([box.east, box.north])],
    active: 1,
  };
}

export const isPut = (corner: Corner): corner is WayfindingMapPoint =>
  corner.eastM !== null && corner.northM !== null;

/** Both corners, once each has both its numbers. */
export const bothPut = ({
  corners: [one, other],
}: Pick<AreaDrawing, 'corners'>): readonly [WayfindingMapPoint, WayfindingMapPoint] | null =>
  isPut(one) && isPut(other) ? [one, other] : null;

/**
 * The drawing with a corner there. `by` names a field that is typed in: all that is typed there in
 * one go is one step back.
 */
export function withCorner(
  drawing: AreaDrawing,
  at: 0 | 1,
  to: Partial<Corner>,
  by = '',
): AreaDrawing {
  const { corners, active, past } = drawing;
  const next: Corner = { ...corners[at], ...to };
  const both: Corners = at === 0 ? [next, corners[1]] : [corners[0], next];
  return {
    ...drawing,
    corners: both,
    // Then the other one, while that is still to be put.
    active: by === '' && !isPut(both[at === 0 ? 1 : 0]) ? (at === 0 ? 1 : 0) : at,
    spot: null,
    past: by !== '' && past.at(-1)?.by === by ? past : [...past, { corners, active, by }],
  };
}

/** The drawing before the last corner was put, moved or typed. */
export function oneBack(drawing: AreaDrawing): AreaDrawing {
  const last = drawing.past.at(-1);
  return last === undefined
    ? drawing
    : {
        ...drawing,
        corners: last.corners,
        active: last.active,
        spot: null,
        past: drawing.past.slice(0, -1),
      };
}

export const CORNER_NAMES = ['South-west', 'South-east', 'North-east', 'North-west'] as const;
type CornerName = (typeof CORNER_NAMES)[number];

/** The corners a member may take hold of, each with the drawing in which it is the active one. */
export interface Handle {
  readonly at: WayfindingMapPoint;
  readonly name: CornerName | null;
  readonly isActive: boolean;
  readonly taken: AreaDrawing;
}
export function handlesOf(drawing: AreaDrawing): readonly Handle[] {
  const both = bothPut(drawing);
  // A number of it is being typed anew: they are the corners from before that.
  const last = both === null && !drawing.isNew ? drawing.past.at(-1) : undefined;
  if (last !== undefined) {
    const { corners } = last;
    return handlesOf({ ...drawing, corners, past: drawing.past.slice(0, -1) }).map((one) => ({
      ...one,
      taken: { ...one.taken, past: drawing.past },
    }));
  }
  if (drawing.isNew || both === null) {
    return drawing.corners.flatMap((at, n) =>
      isPut(at)
        ? [
            {
              at,
              name: null,
              isActive: drawing.active === n,
              taken: { ...drawing, active: n === 0 ? 0 : 1, spot: null },
            },
          ]
        : [],
    );
  }
  const [fixed, moving] = both;
  const [west, east] = [fixed.eastM, moving.eastM].toSorted((a, b) => a - b) as [number, number];
  const [south, north] = [fixed.northM, moving.northM].toSorted((a, b) => a - b) as [
    number,
    number,
  ];
  const points = [
    { eastM: west, northM: south },
    { eastM: east, northM: south },
    { eastM: east, northM: north },
    { eastM: west, northM: north },
  ];
  // Of a corner on the other one, which is no rectangle, the first that is there.
  const held = points.findIndex(
    ({ eastM, northM }) => eastM === moving.eastM && northM === moving.northM,
  );
  return CORNER_NAMES.map((name, n) => {
    const [at, opposite] = [points[n] ?? moving, points[(n + 2) % 4] ?? fixed];
    return {
      at,
      name,
      isActive: n === held,
      taken: { ...drawing, corners: [opposite, at], active: 1, spot: null },
    };
  });
}

/** The outline as the draft keeps it, or null until both corners are put. */
export function outlineOf(
  drawing: Pick<AreaDrawing, 'corners'>,
  metres: Metres,
): WayfindingAreaAdd['to']['outline'] | null {
  const both = bothPut(drawing);
  return (
    both && wayfindingRectangleRing(metres.coordinateOf(both[0]), metres.coordinateOf(both[1]))
  );
}

/** How far from the active corner another one is offered in its place. */
const NEARBY_M = 1;

/** The corner of another outline of the level, or of the level itself, nearest to this one. */
export function cornerNearby(
  { ref, level, corners, active }: AreaDrawing,
  map: CheckedWayfindingMap['map'],
  areas: Areas,
  metres: Metres,
): { readonly at: WayfindingMapPoint; readonly of: string; readonly awayM: number } | null {
  const corner = corners[active];
  if (!isPut(corner)) return null;
  let nearest: ReturnType<typeof cornerNearby> = null;
  const look = (rings: Areas['features'][number]['geometry']['coordinates'], of: string) => {
    for (const point of rings.flat()) {
      const at = metres.pointOf(point);
      const awayM = Math.hypot(at.eastM - corner.eastM, at.northM - corner.northM);
      if (awayM <= (nearest?.awayM ?? NEARBY_M)) nearest = { at, of, awayM };
    }
  };
  for (const { properties, geometry } of areas.features) {
    if (properties.level === level && properties.ref !== ref) {
      look(
        geometry.coordinates,
        properties.name === null ? 'a room with no name' : `“${properties.name}”`,
      );
    }
  }
  const floor = map.levels.features.find(({ properties }) => properties.ref === level);
  if (floor !== undefined) look(floor.geometry.coordinates, `the edge of ${floor.properties.name}`);
  return nearest;
}
