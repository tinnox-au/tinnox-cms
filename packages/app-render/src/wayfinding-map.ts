import {
  isWayfindingEmergencyKind,
  type WayfindingScreenLevel,
  type WayfindingScreenPoint,
  type WayfindingScreenRoute,
  type WayfindingScreenView,
} from '@tinnox/contracts';
import { svg } from './dom.ts';
import { FONT } from './render.ts';
import {
  CELL,
  freeSpot,
  HERE_LABEL,
  mapLabels,
  NAME,
  ROUTE_WIDTH,
  SIGN,
  SIGNS_APART,
  signsOf,
  widthsIn,
  type MapLabels,
  type WidthOf,
} from './wayfinding-labels.ts';
import {
  CATEGORY_FILLS,
  COLOURS,
  cut,
  lookup,
  num,
  OTHER_FILL,
  same,
  symbolOf,
} from './wayfinding-look.ts';
import {
  overlaps,
  shopAt,
  shopsOf,
  squareAt,
  type At,
  type Place,
  type Shop,
  type Spot,
} from './wayfinding-shapes.ts';

// One level of a map, for the resting screen and for the touch kiosk: its floor, its rooms, its
// paths, the part of a route that is on it, and a symbol for every place. Its names are written by
// wayfinding-labels.ts, which also says where each goes.

const AREA_FILLS: Readonly<Record<string, string>> = {
  corridor: '#ffffff',
  lobby: '#ffffff',
  room: '#e3e6ea',
  shop: '#e3e6ea',
  toilet: '#d4e3f5',
  stairs: '#d8d8d8',
  lift: '#d8d8d8',
  escalator: '#d8d8d8',
  building: '#d3d3cf',
  yard: '#eaf0e0',
  parking: '#e2e2de',
  other: '#ebebeb',
};

/** A name on the map longer than this many characters is cut, with an ellipsis. */
const LABEL_MAX = 24;

/** The map's drawing: its size, the room a title takes at its top, 1% of the short side. */
interface MapBox {
  readonly width: number;
  readonly height: number;
  readonly top: number;
  readonly u: number;
}

/** A part of a route on one level, with the parts before and after it on others. */
type Leg = WayfindingScreenRoute['legs'][number];
type LegHere = Leg & { readonly before: Leg | undefined; readonly after: Leg | undefined };

/** Turned by the viewer's direction, y down: the bearing `facingDegrees` points to the top. */
export function turnFor(
  view: WayfindingScreenView,
): (point: WayfindingScreenPoint) => [number, number] {
  const angle = (view.facingDegrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return ([x, y]) => [x * cos - y * sin, -(x * sin + y * cos)];
}

/** Turns the level to the viewer and fits all of it, its places and its route, into the box. */
function fitted(
  view: WayfindingScreenView,
  level: WayfindingScreenLevel,
  legs: readonly Leg[],
  { width, height, top, u }: MapBox,
): At {
  const turn = turnFor(view);
  const all: WayfindingScreenPoint[] = [
    ...level.outline.flat(),
    ...level.areas.flatMap((area) => area.rings.flat()),
    ...level.paths.flat(),
    ...level.places.map((place) => place.at),
    ...legs.flatMap((leg) => leg.points),
    ...(same(view.here.level, level.ref) ? [view.here.at] : []),
  ];
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const point of all) {
    const [x, y] = turn(point);
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  if (!Number.isFinite(minX)) [minX, minY, maxX, maxY] = [0, 0, 1, 1];
  const pad = 4 * u;
  const room = { w: Math.max(1, width - 2 * pad), h: Math.max(1, height - top - 2 * pad) };
  const scale = Math.min(room.w / Math.max(1, maxX - minX), room.h / Math.max(1, maxY - minY));
  const dx = pad + (room.w - (maxX - minX) * scale) / 2 - minX * scale;
  const dy = top + pad + (room.h - (maxY - minY) * scale) / 2 - minY * scale;
  return (point) => {
    const [x, y] = turn(point);
    return [x * scale + dx, y * scale + dy];
  };
}

const pointsOf = (spots: readonly Spot[]): string =>
  spots.map((spot) => spot.map(num).join(',')).join(' ');

const stroke = (spots: readonly Spot[], colour: string, thick: number): SVGPolylineElement =>
  svg('polyline', {
    points: pointsOf(spots),
    fill: 'none',
    stroke: colour,
    'stroke-width': num(thick),
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  });

/** The floor, the rooms on it and the paths. */
function groundOf(level: WayfindingScreenLevel, at: At, u: number): SVGElement[] {
  const shape = (rings: readonly (readonly WayfindingScreenPoint[])[]): string =>
    rings
      .map((ring) => `M${ring.map((point) => at(point).map(num).join(' ')).join('L')}Z`)
      .join('');
  return [
    svg('path', {
      d: shape(level.outline),
      fill: COLOURS.floor,
      stroke: COLOURS.floorEdge,
      'stroke-width': num(0.3 * u),
      'fill-rule': 'evenodd',
    }),
    ...level.areas.map((area) =>
      svg('path', {
        d: shape(area.rings),
        fill:
          area.category === null
            ? lookup(AREA_FILLS, area.kind, COLOURS.floor)
            : lookup(CATEGORY_FILLS, area.category, OTHER_FILL),
        stroke: COLOURS.areaEdge,
        'stroke-width': num(0.15 * u),
        'fill-rule': 'evenodd',
      }),
    ),
    ...level.paths.map((path) => stroke(path.map(at), COLOURS.path, 0.5 * u)),
  ];
}

/** Half the side of a place's symbol: a plain one is smaller than one with a glyph. */
const symbolHalf = (place: Place, u: number): number =>
  symbolOf(place.kind).glyph === '' ? 1 * u : 1.7 * u;

/** Draws a place's symbol, `r` being half its side, and returns its shape. */
function drawSymbol(map: ParentNode, kind: string, [x, y]: Spot, r: number, u: number): SVGElement {
  const symbol = symbolOf(kind);
  const mark =
    symbol.shape === 'circle'
      ? svg('circle', { cx: num(x), cy: num(y), r: num(r) })
      : svg('rect', {
          x: num(x - r),
          y: num(y - r),
          width: num(2 * r),
          height: num(2 * r),
          rx: num(0.3 * u),
        });
  mark.setAttribute('fill', symbol.fill);
  mark.setAttribute('stroke', COLOURS.halo);
  mark.setAttribute('stroke-width', num(0.3 * u));
  mark.dataset['wayfinding'] = 'place';
  map.append(mark);
  if (symbol.glyph !== '') {
    const glyph = svg('text', {
      x: num(x),
      y: num(y),
      fill: COLOURS.halo,
      'font-size': num((symbol.glyph.length > 2 ? 1.1 : 1.9) * u),
      'font-weight': '700',
      'text-anchor': 'middle',
      'dominant-baseline': 'central',
      'aria-hidden': 'true',
    });
    glyph.textContent = symbol.glyph;
    map.append(glyph);
  }
  return mark;
}

/** A doorway, in the same square: a change between two levels of one height goes neither way. */
const DOORWAY = 'M-6 7V-7H6V7H3.2V-4.2H-3.2V7Z';

/** An arrow up, in a square of 20 by 20 about 0, 0; turned over, it is an arrow down. */
const ARROW_UP = 'M0 -7L6 0H2.2V7H-2.2V0H-6Z';

/** What is said beside a mark of the route: our words, then a level's name. */
interface MarkName {
  readonly at: Spot;
  readonly words: string;
  readonly name: string;
  readonly gap: number;
}

/**
 * The route's marks: where it leaves for another level or comes from one, and a pin where it ends,
 * on `target` when the level has it. Over the symbols, and names keep clear of them.
 */
function drawMarks(
  map: SVGSVGElement,
  view: WayfindingScreenView,
  level: WayfindingScreenLevel,
  legs: readonly LegHere[],
  target: Place | undefined,
  at: At,
  labels: MapLabels,
  u: number,
): MarkName[] {
  const names: MarkName[] = [];
  for (const leg of legs) {
    const [first, last] = [leg.points[0], leg.points.at(-1)];
    if (first === undefined || last === undefined) continue;
    const [start, end] = [at(first), at(last)];
    const moved = Math.hypot(end[0] - start[0], end[1] - start[1]) > 4 * u;
    for (const [other, point, leaves] of [
      [leg.before, start, false],
      [leg.after, end, true],
    ] as const) {
      const to = other && view.levels.find((l) => same(l.ref, other.level));
      // A change straight after another has one mark, the way on.
      if (to === undefined || (!leaves && leg.after !== undefined && !moved)) continue;
      const [x, y] = point;
      const r = 2.2 * u;
      // Above zero for the way up, as it is walked; zero through a door.
      const rise = (to.ordinal - level.ordinal) * (leaves ? 1 : -1);
      const mark = svg('rect', {
        x: num(x - r),
        y: num(y - r),
        width: num(2 * r),
        height: num(2 * r),
        rx: num(0.4 * u),
        fill: leaves ? COLOURS.route : COLOURS.halo,
        stroke: leaves ? COLOURS.halo : COLOURS.route,
        'stroke-width': num(0.5 * u),
      });
      mark.dataset['wayfinding'] = leaves ? 'leave' : 'arrive';
      const arrow = svg('path', {
        d: rise === 0 ? DOORWAY : ARROW_UP,
        fill: leaves ? COLOURS.halo : COLOURS.route,
        transform: `translate(${num(x)} ${num(y)}) scale(${String(r / 10)} ${String((rise < 0 ? -r : r) / 10)})`,
      });
      map.append(mark, arrow);
      labels.keepClear(squareAt(point, r));
      const words = !leaves ? 'From ' : rise === 0 ? 'To ' : rise > 0 ? 'Up to ' : 'Down to ';
      names.push({ at: point, words, name: to.shortName, gap: r + 0.6 * u });
    }
    if (leg.after === undefined) {
      const [x, y] = target === undefined ? end : at(target.at);
      const r = 2.4 * u;
      const pin = svg('path', {
        // A drop whose point is on the place: a shape no other mark has.
        d: `M${num(x)} ${num(y)}L${num(x - 0.86 * r)} ${num(y - 1.6 * r)}A${num(r)} ${num(r)} 0 1 1 ${num(x + 0.86 * r)} ${num(y - 1.6 * r)}Z`,
        fill: COLOURS.route,
        stroke: COLOURS.halo,
        'stroke-width': num(0.5 * u),
      });
      pin.dataset['wayfinding'] = 'end';
      map.append(
        pin,
        svg('circle', { cx: num(x), cy: num(y - 2.1 * r), r: num(0.4 * r), fill: COLOURS.halo }),
      );
      labels.keepClear({ x: x - r, y: y - 3.1 * r, w: 2 * r, h: 3.1 * r });
    }
  }
  return names;
}

/** The radius of the "You are here" mark, and the height of its wedge, in hundredths. */
const HERE = 2.6;
const WEDGE = 3;

/** Draws "You are here" and returns its wedge, the way the viewer faces: the top of the screen. */
function drawHere(map: SVGSVGElement, [x, y]: Spot, labels: MapLabels, u: number): SVGPathElement {
  const ring = HERE * u;
  const wedge = svg('path', {
    d: `M${num(x - 1.6 * u)} ${num(y - ring)}L${num(x)} ${num(y - ring - WEDGE * u)}L${num(x + 1.6 * u)} ${num(y - ring)}Z`,
    fill: COLOURS.here,
    stroke: COLOURS.halo,
    'stroke-width': num(0.3 * u),
  });
  const mark = svg('circle', {
    cx: num(x),
    cy: num(y),
    r: num(ring),
    fill: COLOURS.here,
    stroke: COLOURS.halo,
    'stroke-width': num(0.7 * u),
  });
  mark.dataset['wayfinding'] = 'here';
  map.append(wedge, mark);
  labels.keepClear({ x: x - ring, y: y - ring - WEDGE * u, w: 2 * ring, h: 2 * ring + WEDGE * u });
  return wedge;
}

/** Which places are named first when names would overlap: shops, then destinations. */
function labelRank(place: Place): number {
  if (place.category !== null) return 0;
  return symbolOf(place.kind).glyph === '' || place.kind === 'information' ? 1 : 2;
}

/**
 * Draws `level` into `map` as `box` says, and the part of `route` that is on it: its line from end
 * to end, a mark where it leaves for another level or comes from one, with that level's short
 * name, and a pin where it ends, on the place `destination` when the level has it. Returns the
 * route's lines in the order travelled.
 *
 * With `widthOf` the names keep inside the box and the bold ones clear of one another. The resting
 * view has none: its names' widths are reckoned.
 */
export function drawMap(
  map: SVGSVGElement,
  view: WayfindingScreenView,
  level: WayfindingScreenLevel,
  route: WayfindingScreenRoute | null,
  box: MapBox,
  destination: string | null = null,
  widthOf: WidthOf | null = null,
): SVGPolylineElement[] {
  const { width, height, u } = box;
  map.setAttribute('viewBox', `0 0 ${num(width)} ${num(height)}`);
  const allLegs = route?.legs ?? [];
  const legs = allLegs
    .map((leg, index) => ({ ...leg, before: allLegs[index - 1], after: allLegs[index + 1] }))
    .filter((leg) => same(leg.level, level.ref));
  const at = fitted(view, level, legs, box);
  const way = legs.map((leg) => leg.points.map(at));
  const shops = shopsOf(level, at, CELL * u);
  const labels = mapLabels(
    map,
    box,
    way.flatMap((spots) => spots.slice(1).map((to, n) => [spots[n] ?? to, to] as const)),
    widthOf,
    shops,
    // With no canvas, by the letter.
    widthOf ?? widthsIn(FONT) ?? ((text, size) => Array.from(text).length * size * 0.62),
  );
  const target =
    destination === null ? undefined : level.places.find((p) => same(p.ref, destination));

  // A white edge under the whole route first, so that the line stands out from any fill.
  const lines = way.map((spots) => stroke(spots, COLOURS.route, ROUTE_WIDTH * u));
  for (const drawn of lines) drawn.dataset['wayfinding'] = 'route';
  map.replaceChildren(
    ...groundOf(level, at, u),
    ...way.map((spots) => stroke(spots, COLOURS.halo, 2.6 * u)),
    ...lines,
  );
  const here = same(view.here.level, level.ref) ? at(view.here.at) : null;
  const ground = map.lastElementChild;
  const marks = drawMarks(map, view, level, legs, target, at, labels, u);
  const wedge = here && drawHere(map, here, labels, u);
  // The emergency symbols: their places are settled before any name, and they are drawn after all.
  const signs = signsOf(level, at, labels.firm, box);
  for (const { spot } of signs) labels.keepClear(squareAt(spot, SIGN * u));

  // The other symbols, under all those. One with a sign on it that would cover another such moves
  // off it, to under none of the above; the route's end stays, for the pin points at it.
  const spots = new Map<Place, Spot>();
  const symbols = document.createDocumentFragment();
  const apart =
    target === undefined || isWayfindingEmergencyKind(target.kind)
      ? []
      : [squareAt(at(target.at), symbolHalf(target, u))];
  const over = labels.firm.slice(0, SIGNS_APART);
  for (const place of level.places) {
    if (isWayfindingEmergencyKind(place.kind)) continue;
    const [from, half] = [at(place.at), symbolHalf(place, u)];
    let spot: Spot = from;
    if (
      symbolOf(place.kind).glyph !== '' &&
      apart.length < SIGNS_APART &&
      place !== target &&
      !(here !== null && same(place.ref, view.here.ref))
    ) {
      if (apart.some((other) => overlaps(squareAt(from, half), other))) {
        spot = freeSpot(from, half, 8, [...apart, ...over], box);
      }
      apart.push(squareAt(spot, half));
    }
    spots.set(place, spot);
    drawSymbol(symbols, place.kind, spot, half, u);
    labels.keepOff(squareAt(spot, half));
  }
  if (ground === null) map.prepend(symbols);
  else ground.after(symbols);

  // The names, the ones a visitor needs most first: each keeps off those before it.
  const large = { size: 3.4 * u, bold: true, always: true };
  const ring = HERE * u;
  if (here !== null) {
    labels.write(HERE_LABEL, here, {
      ...large,
      gap: ring + u,
      // In a session over the wedge too, which leaves the words one side more.
      above: ring + (widthOf === null ? 1 : 3.4) * u,
    });
  }
  if (target !== undefined) {
    // Beside an emergency place's symbol, which stands clear of the pin; else beside the place.
    const sign = signs.find(({ place }) => place === target);
    labels.write(cut(target.name, LABEL_MAX), sign?.spot ?? at(target.at), {
      ...large,
      gap: 2.6 * u,
    });
  }
  for (const { at: spot, words, name, gap } of marks) {
    labels.write(words, spot, { ...large, gap, name });
  }
  const unnamed = (place: Place): boolean =>
    !(here !== null && same(place.ref, view.here.ref)) && place !== target;
  for (const { place, spot } of signs.slice(0, SIGNS_APART)) {
    if (!unnamed(place)) continue;
    labels.write(cut(place.name, LABEL_MAX), spot, {
      size: NAME * u,
      bold: true,
      gap: (SIGN + 0.6) * u,
      always: false,
      sign: true,
    });
  }
  const [zero, east] = [at([0, 0]), at([1, 0])];
  const metre = Math.hypot(east[0] - zero[0], east[1] - zero[1]);
  const ranked = level.places
    .filter((place) => unnamed(place) && !isWayfindingEmergencyKind(place.kind))
    .sort((a, b) => labelRank(a) - labelRank(b));
  const ownShop = (place: Place) => shopAt(shops, place, at(place.at), metre);
  const nameOf = (place: Place, shop: Shop | null): boolean =>
    labels.writeClear(
      cut(place.name, LABEL_MAX),
      spots.get(place) ?? at(place.at),
      symbolHalf(place, u) + 0.6 * u,
      shop,
    );
  // In their shops first; then the names of what stands in none; then those too long for theirs.
  const inShops = ranked.map((place) => ({ place, shop: ownShop(place) }));
  const left = inShops.filter(({ place, shop }) => shop === null || !nameOf(place, shop));
  for (const { place } of left.filter(({ shop }) => shop === null)) nameOf(place, null);
  for (const { place } of left.filter(({ shop }) => shop !== null)) nameOf(place, null);

  // A line from each that is moved far to where it is: under "You are here", which a line across
  // it would turn into another sign, and none so short that the symbol is as good as at its place.
  for (const { from, spot } of signs) {
    if (Math.hypot(spot[0] - from[0], spot[1] - from[1]) < 2 * ring + 3 * u) continue;
    const tie = stroke([from, spot], symbolOf('aed').fill, 0.5 * u);
    tie.dataset['wayfinding'] = 'tie';
    const edge = stroke([from, spot], COLOURS.halo, 1.1 * u);
    if (wedge === null) map.append(edge, tie);
    else wedge.before(edge, tie);
  }
  // Last, so that nothing is over them; the first kind on top where they are too many to part.
  for (const { place, spot } of signs.toReversed()) {
    drawSymbol(map, place.kind, spot, SIGN * u, u).dataset['emergency'] = place.kind;
  }
  return lines;
}
