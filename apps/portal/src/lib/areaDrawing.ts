/**
 * The outline a member is drawing in the map editor, before it is taken into the draft
 * (docs/wayfinding-map-drawing-design.md, "Rooms and shops"): two opposite corners of a rectangle,
 * or the corners of a free outline in their order, in metres from the centre of the map. Plain steps
 * from one state to the next, with no DOM.
 */
import type { WayfindingAreaAdd, WayfindingRoomKind } from '@tinnox/contracts';
import {
  WAYFINDING_SAME_M,
  wayfindingNearestOnSegment,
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

/**
 * A rectangle by two opposite corners; a free outline that is being traced, whose last corner is the
 * one to be put next; or one with all its corners.
 */
type Shape = 'rectangle' | 'traced' | 'free';

interface Step {
  readonly shape: Shape;
  readonly corners: readonly Corner[];
  readonly active: number;
  readonly unread: AreaDrawing['unread'];
  /** The field that was typed in, `SHAPE` for another way to draw the same, or nothing. */
  readonly by: string;
}
const SHAPE = 'shape';

export interface AreaDrawing {
  readonly ref: string;
  readonly level: string;
  /** Only of a new room: that of one that is there is never changed. */
  readonly kind: WayfindingRoomKind;
  /** The draft does not have it yet. */
  readonly isNew: boolean;
  readonly shape: Shape;
  /**
   * In their order. Of a rectangle there are two, and of a room that is there the first of them stays
   * where it is and the second is the one that moves.
   */
  readonly corners: readonly Corner[];
  /** The corner that the next click, drag or button puts. */
  readonly active: number;
  /** Where a finger tapped: a corner only once the member says so. */
  readonly spot: WayfindingMapPoint | null;
  /** A finger has tapped, so the button that puts a corner there is needed. */
  readonly byFinger: boolean;
  /** What was typed that cannot be read as a number, by `fieldOf`. The drawing waits for it. */
  readonly unread: ReadonlyMap<string, string>;
  /** What "Back one point" goes back to, the last one last. */
  readonly past: readonly Step[];
  /** How often a corner was taken: what is typed after that is of another one, and a step of its own. */
  readonly takes: number;
}

const NOWHERE: Corner = { eastM: null, northM: null };
const START = { spot: null, byFinger: false, unread: new Map(), past: [], takes: 0 } as const;

export const fieldOf = (at: number, axis: keyof Corner): string => `${String(at)}:${axis}`;

/** A room to be drawn. Its reference is made here, once, and stays with it. */
export const newDrawing = (level: string): AreaDrawing => ({
  ...START,
  ref: `area-${crypto.randomUUID()}`,
  level,
  kind: 'shop',
  isNew: true,
  shape: 'rectangle',
  corners: [NOWHERE, NOWHERE],
  active: 0,
});

/** The same with nothing put yet, as a free outline. */
export const tracing = (drawing: AreaDrawing): AreaDrawing => ({
  ...drawing,
  shape: 'traced',
  corners: [NOWHERE],
  active: 0,
});

/** A room of the draft to be drawn again: a rectangle by its north-east corner first. */
export function drawingOf(areas: Areas, metres: Metres, ref: string): AreaDrawing | null {
  const area = areas.features.find(({ properties }) => properties.ref === ref);
  if (area === undefined) return null;
  const ring = area.geometry.coordinates[0] ?? [];
  const box = wayfindingRectangleOf(ring);
  return {
    ...START,
    ref,
    level: area.properties.level,
    kind: area.properties.kind as WayfindingRoomKind,
    isNew: false,
    ...(box === null
      ? { shape: 'free', corners: ring.slice(0, -1).map(metres.pointOf), active: 0 }
      : {
          shape: 'rectangle',
          corners: [metres.pointOf([box.west, box.south]), metres.pointOf([box.east, box.north])],
          active: 1,
        }),
  };
}

export const isPut = (corner: Corner | undefined): corner is WayfindingMapPoint =>
  corner !== undefined && corner.eastM !== null && corner.northM !== null;

/** Both corners of a rectangle, once each has both its numbers. */
export function bothPut({
  shape,
  corners: [one, other],
}: Pick<AreaDrawing, 'shape' | 'corners'>):
  readonly [WayfindingMapPoint, WayfindingMapPoint] | null {
  return shape === 'rectangle' && isPut(one) && isPut(other) ? [one, other] : null;
}

/** Whether a corner of it can be taken hold of: not while one is still to be put, which may be close. */
export const canTake = (drawing: AreaDrawing): boolean =>
  drawing.shape === 'free' || bothPut(drawing) !== null;

const step = ({ shape, corners, active, unread }: AreaDrawing, by = ''): Step => ({
  shape,
  corners,
  active,
  unread,
  by,
});

/**
 * The drawing with a corner there. `by` names a field that is typed in: all that is typed there in
 * one go is one step back.
 */
export function withCorner(
  drawing: AreaDrawing,
  at: number,
  to: Partial<Corner>,
  by = '',
): AreaDrawing {
  const { shape, past } = drawing;
  let corners = drawing.corners.with(at, { ...NOWHERE, ...drawing.corners[at], ...to });
  let active = at;
  if (shape === 'traced') {
    // Then the next one.
    if (by === '' && at === corners.length - 1) corners = [...corners, NOWHERE];
    active = corners.length - 1;
  }
  // Then the other one, while that is still to be put.
  if (shape === 'rectangle' && by === '' && !isPut(corners[1 - at])) active = 1 - at;
  const unread = new Map(drawing.unread);
  for (const axis of ['eastM', 'northM'] as const) if (axis in to) unread.delete(fieldOf(at, axis));
  // To empty a field is a step of its own: the whole corner from before can be gone back to.
  const empties = isPut(drawing.corners[at]) && !isPut(corners[at]);
  return {
    ...drawing,
    corners,
    active,
    unread,
    spot: null,
    past: by !== '' && past.at(-1)?.by === by && !empties ? past : [...past, step(drawing, by)],
  };
}

/** The drawing with a text in a field that is no number: the corner stays where it is until it is one. */
export function withUnread(
  drawing: AreaDrawing,
  at: number,
  axis: keyof Corner,
  text: string,
  by: string,
): AreaDrawing {
  const on = withCorner(drawing, at, {}, by);
  return { ...on, unread: new Map(on.unread).set(fieldOf(at, axis), text) };
}

/** A click, or the button for a finger: the next corner. One that was typed whole stays. */
export function putNext(drawing: AreaDrawing, to: WayfindingMapPoint): AreaDrawing {
  const { shape, corners, active, unread } = drawing;
  const whole = isPut(corners[active]) && unread.size === 0;
  const on = shape === 'traced' && whole ? withCorner(drawing, active, {}) : drawing;
  return withCorner(on, on.active, to);
}

/** The drawing before the last corner was put, moved, typed, added or taken out. */
export function oneBack(drawing: AreaDrawing): AreaDrawing {
  const last = drawing.past.at(-1);
  if (last === undefined) return drawing;
  const { shape, corners, active, unread } = last;
  const past = drawing.past.slice(0, -1);
  return { ...drawing, shape, corners, active, unread, spot: null, past };
}

/** A free outline has at least this many. */
const LEAST_CORNERS = 3;
const putOf = ({ corners }: AreaDrawing): readonly WayfindingMapPoint[] => corners.filter(isPut);

/** Whether the traced outline has enough of them, so that a click on the first one is to close it. */
export const canClose = (drawing: AreaDrawing): boolean =>
  drawing.shape === 'traced' && putOf(drawing).length >= LEAST_CORNERS;

/** Whether it can be closed now. Half a corner is not left out without a word. */
export const canFinish = (drawing: AreaDrawing): boolean => {
  const last = drawing.corners.at(-1);
  return (
    canClose(drawing) &&
    drawing.unread.size === 0 &&
    (isPut(last) || (last?.eastM === null && last.northM === null))
  );
};

/** The traced outline, closed by a wall from its last corner to the first. */
export function finished(drawing: AreaDrawing): AreaDrawing {
  if (!canFinish(drawing)) return drawing;
  const corners = putOf(drawing);
  return {
    ...drawing,
    shape: 'free',
    corners,
    active: corners.length - 1,
    spot: null,
    past: [...drawing.past, step(drawing)],
  };
}

/**
 * The drawing as it was before a number of a corner was typed anew, which has emptied it or cannot be
 * read: nothing came of that, so there is no step back to it either.
 */
function settled(drawing: AreaDrawing): AreaDrawing {
  const { shape, past } = drawing;
  const whole = (one: Pick<Step, 'corners' | 'unread'>) =>
    one.corners.every(isPut) && one.unread.size === 0;
  if (whole(drawing)) return drawing;
  const at = past.findLastIndex((one) => one.shape === shape && whole(one));
  const last = past[at];
  return last === undefined
    ? drawing
    : { ...drawing, corners: last.corners, unread: last.unread, past: past.slice(0, at) };
}

/** A rectangle with each of its four corners by itself. */
export function singleCorners(drawing: AreaDrawing): AreaDrawing {
  const both = bothPut(drawing);
  if (both === null) return drawing;
  const four = handlesOf({ ...drawing, isNew: false });
  return {
    ...drawing,
    shape: 'free',
    corners: four.map(({ at }) => at),
    active: Math.max(
      0,
      four.findIndex(({ isActive }) => isActive),
    ),
    spot: null,
    past: [...drawing.past, step(drawing, SHAPE)],
  };
}

/** One corner more, halfway along the wall after the active one. */
export function cornerAfter(from: AreaDrawing): AreaDrawing {
  const drawing = settled(from);
  const { corners, active } = drawing;
  const [one, other] = [corners[active], corners[(active + 1) % corners.length]];
  if (!isPut(one) || !isPut(other)) return drawing;
  const middle = {
    eastM: (one.eastM + other.eastM) / 2,
    northM: (one.northM + other.northM) / 2,
  };
  return {
    ...drawing,
    corners: corners.toSpliced(active + 1, 0, middle),
    active: active + 1,
    spot: null,
    past: [...drawing.past, step(drawing)],
  };
}

/** The outline without the active corner, while it keeps three. */
export function withoutCorner(from: AreaDrawing): AreaDrawing {
  const drawing = settled(from);
  const { corners, active } = drawing;
  if (corners.length <= LEAST_CORNERS) return drawing;
  return {
    ...drawing,
    corners: corners.toSpliced(active, 1),
    active: Math.max(0, active - 1),
    spot: null,
    past: [...drawing.past, step(drawing)],
  };
}

/** The corner that the panel speaks of: while nothing is typed of the next one, the last one put. */
export const spokenOf = ({ shape, corners, active }: AreaDrawing): number =>
  shape === 'traced' && active > 0 && !isPut(corners[active]) ? active - 1 : active;

/** How long the walls on both sides of that corner are, and the corner each goes to, from 1. */
export function wallsBeside(
  drawing: AreaDrawing,
): readonly { readonly to: number; readonly metres: number }[] {
  const { shape, corners } = drawing;
  const [count, n] = [corners.length, spokenOf(drawing)];
  const corner = corners[n];
  if (shape === 'rectangle' || !isPut(corner)) return [];
  const beside = shape === 'free' ? [(n + count - 1) % count, (n + 1) % count] : [n - 1];
  return beside.flatMap((other) => {
    const to = corners[other];
    return isPut(to)
      ? [
          {
            to: other + 1,
            metres: Math.hypot(to.eastM - corner.eastM, to.northM - corner.northM),
          },
        ]
      : [];
  });
}

/** Whether a corner was put, moved or typed since the tool was opened: leaving the page asks. */
export const hasBegun = ({ past }: AreaDrawing): boolean => past.some(({ by }) => by !== SHAPE);

/**
 * Whether Cancel asks: a room that is there is drawn otherwise, or a new one has three corners, also
 * while a number of one is typed anew.
 */
export const losesWork = (drawing: AreaDrawing): boolean =>
  drawing.isNew
    ? drawing.shape === 'free' || putOf(drawing).length >= LEAST_CORNERS
    : hasBegun(drawing);

export const CORNER_NAMES = ['South-west', 'South-east', 'North-east', 'North-west'] as const;
type CornerName = (typeof CORNER_NAMES)[number];

/** The corners a member may take hold of, each with the drawing in which it is the active one. */
export interface Handle {
  readonly at: WayfindingMapPoint;
  readonly name: CornerName | null;
  readonly isActive: boolean;
  readonly taken: AreaDrawing;
}
export function handlesOf(from: AreaDrawing): readonly Handle[] {
  const { shape, isNew } = from;
  // While a number is typed anew they are the corners from before that.
  const drawing = shape === 'free' || !isNew ? settled(from) : from;
  const take = (corners: AreaDrawing['corners'], active: number): AreaDrawing => ({
    ...drawing,
    corners,
    active,
    spot: null,
    takes: drawing.takes + 1,
  });
  const both = bothPut(drawing);
  if (shape !== 'rectangle' || isNew || both === null) {
    const { corners, active } = drawing;
    return corners.flatMap((at, n) =>
      isPut(at) ? [{ at, name: null, isActive: n === active, taken: take(corners, n) }] : [],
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
      taken: take([opposite, at], 1),
    };
  });
}

/** The outline as the draft keeps it, or null until all its corners are put. */
export function outlineOf(
  drawing: Pick<AreaDrawing, 'shape' | 'corners'>,
  metres: Metres,
): WayfindingAreaAdd['to']['outline'] | null {
  const { shape, corners } = drawing;
  if (shape !== 'rectangle') {
    const [first] = corners;
    return shape === 'free' && isPut(first) && corners.every(isPut)
      ? [...corners, first].map(metres.coordinateOf)
      : null;
  }
  const both = bothPut(drawing);
  return (
    both && wayfindingRectangleRing(metres.coordinateOf(both[0]), metres.coordinateOf(both[1]))
  );
}

/** How far from a corner another one, or a wall, is offered in its place. */
const NEARBY_M = 1;

interface Nearby {
  readonly at: WayfindingMapPoint;
  readonly of: string;
  readonly awayM: number;
}

/**
 * The corner of another outline of the level, or of the level itself, nearest to the corner that the
 * panel speaks of, and the nearest place on a wall where that is nearer still.
 */
export function nearbyOf(
  drawing: AreaDrawing,
  map: CheckedWayfindingMap['map'],
  areas: Areas,
  metres: Metres,
): { readonly corner: Nearby | null; readonly wall: Nearby | null } {
  const { ref, level, corners } = drawing;
  const spoken = corners[spokenOf(drawing)];
  let [corner, wall]: [Nearby | null, Nearby | null] = [null, null];
  if (!isPut(spoken)) return { corner, wall };
  const from = { x: spoken.eastM, y: spoken.northM };
  const look = (rings: Areas['features'][number]['geometry']['coordinates'], of: string) => {
    for (const ring of rings) {
      let last: { readonly x: number; readonly y: number } | null = null;
      for (const point of ring) {
        const at = metres.pointOf(point);
        const to = { x: at.eastM, y: at.northM };
        const awayM = Math.hypot(at.eastM - from.x, at.northM - from.y);
        if (awayM <= (corner?.awayM ?? NEARBY_M)) corner = { at, of, awayM };
        if (last !== null) {
          const { t, distance } = wayfindingNearestOnSegment(from, last, to);
          if (distance <= (wall?.awayM ?? NEARBY_M)) {
            const on = {
              eastM: last.x + t * (to.x - last.x),
              northM: last.y + t * (to.y - last.y),
            };
            wall = { at: on, of, awayM: distance };
          }
        }
        last = to;
      }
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
  const nearer = (one: Nearby | null, other: Nearby | null) =>
    one !== null && one.awayM < (other?.awayM ?? Infinity) - WAYFINDING_SAME_M;
  return { corner, wall: nearer(wall, corner) ? wall : null };
}
