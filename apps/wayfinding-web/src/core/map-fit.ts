// How much of the map's box is covered by what the page lays over it (the level pills, the sheet
// pulled up over its lower edge, the bar of buttons stuck to the screen's foot) or leaves off the
// screen, so that a fitted level or route lands in the
// part that can be seen. Boxes are in CSS pixels, as getBoundingClientRect gives them; decided
// here without the DOM, so it is unit-tested in Node.

export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface Insets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

/** The margin left around what is fitted, inside the part that can be seen. */
export const FIT_MARGIN = 24;

/** More room at each side of a fitted route: half the width of the name under its start or end. */
export const ROUTE_SIDE_ROOM = 28;

/** How near an edge a cover must reach to count as lying along it, in rem: covers stand a rem off. */
const EDGE_REM = 1.5;

/** What is fitted keeps at least this share of the map's width and height. */
const MIN_SHARE = 0.4;

/**
 * The padding to fit with. The map is first cut to the screen (`screen`, when given): a page
 * scrolled so that the map runs under the screen's foot, or past its top, shows only the rest.
 * Then FIT_MARGIN on every side, plus, for each cover that overlaps what shows, the cheaper of the
 * edges it lies along (a column of pills at the left costs its width, a row of them at the top its
 * height; the sheet or a bar of buttons at the bottom its overlap). Each axis keeps MIN_SHARE of
 * the map: covers that would take more are scaled down. `rem` is the root's text size.
 */
export function fitInsets(
  map: Box,
  covers: readonly Box[],
  screen?: { readonly width: number; readonly height: number },
  rem = 16,
): Insets {
  const edge = EDGE_REM * rem;
  const shows: Box =
    screen === undefined
      ? map
      : {
          left: Math.max(map.left, 0),
          top: Math.max(map.top, 0),
          right: Math.min(map.right, screen.width),
          bottom: Math.min(map.bottom, screen.height),
        };
  let top = Math.max(0, shows.top - map.top);
  let right = Math.max(0, map.right - shows.right);
  let bottom = Math.max(0, map.bottom - shows.bottom);
  let left = Math.max(0, shows.left - map.left);
  for (const cover of covers) {
    const overlapsX = Math.min(cover.right, shows.right) - Math.max(cover.left, shows.left);
    const overlapsY = Math.min(cover.bottom, shows.bottom) - Math.max(cover.top, shows.top);
    if (overlapsX <= 0 || overlapsY <= 0) continue;
    const options: [side: 'top' | 'right' | 'bottom' | 'left', cost: number][] = [];
    if (cover.top - shows.top < edge) options.push(['top', cover.bottom - map.top]);
    if (shows.bottom - cover.bottom < edge) options.push(['bottom', map.bottom - cover.top]);
    if (cover.left - shows.left < edge) options.push(['left', cover.right - map.left]);
    if (shows.right - cover.right < edge) options.push(['right', map.right - cover.left]);
    const best = options.sort((a, b) => a[1] - b[1])[0];
    if (best === undefined) continue;
    const cost = Math.max(0, best[1]);
    if (best[0] === 'top') top = Math.max(top, cost);
    else if (best[0] === 'bottom') bottom = Math.max(bottom, cost);
    else if (best[0] === 'left') left = Math.max(left, cost);
    else right = Math.max(right, cost);
  }
  const width = Math.max(0, map.right - map.left);
  const height = Math.max(0, map.bottom - map.top);
  const scale = (a: number, b: number, size: number): [number, number] => {
    const room = size * (1 - MIN_SHARE);
    const total = a + b + 2 * FIT_MARGIN;
    if (total <= room || total === 0) return [a + FIT_MARGIN, b + FIT_MARGIN];
    const factor = room / total;
    return [(a + FIT_MARGIN) * factor, (b + FIT_MARGIN) * factor];
  };
  const [fitTop, fitBottom] = scale(top, bottom, height);
  const [fitLeft, fitRight] = scale(left, right, width);
  return { top: fitTop, right: fitRight, bottom: fitBottom, left: fitLeft };
}

/** Room left between a name and a line that lies over the map. */
export const LINE_ROOM = 8;

/**
 * How far down (up, when less than 0) a fitted map would have to go, in pixels, so that `name` is not under one
 * of `lines`, a line of words over the map's top or its foot. The boxes are from the map's top
 * left. fitInsets alone cannot promise it: it scales what it keeps clear when the map is small, and
 * a name can be taller than the shop it stands in.
 */
export function shiftClear(name: Box, lines: readonly Box[], height: number): number {
  const line = lines.find(
    ({ left, top, right, bottom }) =>
      name.left < right + LINE_ROOM &&
      left < name.right + LINE_ROOM &&
      name.top < bottom + LINE_ROOM &&
      top < name.bottom + LINE_ROOM,
  );
  if (line === undefined) return 0;
  return line.top + line.bottom < height
    ? line.bottom + LINE_ROOM - name.top
    : line.top - LINE_ROOM - name.bottom;
}

/**
 * The padding with room made for a name that `shift` (shiftClear) would put clear of a line. It is
 * added on the line's own side, twice the shift, since what is fitted stays in the middle of its
 * room; nothing is taken from the other side, where the destination may be. So the map zooms out
 * rather than push the destination away, and no further than to MIN_SHARE of its height. Of a map
 * that goes on `below` the screen's foot, that is the share of the rest when the room is made at the
 * foot: what is there is not seen anyway.
 */
export function roomBeside(insets: Insets, shift: number, height: number, below = 0): Insets {
  const least = MIN_SHARE * (shift < 0 ? height - below : height);
  const left = Math.max(0, height - least - insets.top - insets.bottom);
  const more = Math.min(2 * Math.abs(shift), left);
  return shift > 0
    ? { ...insets, top: insets.top + more }
    : { ...insets, bottom: insets.bottom + more };
}

/** The most a route is zoomed in to: a short route still shows the shops around it. */
export const ROUTE_MAX_ZOOM = 19.5;

/** The most a level is zoomed in to when it is fitted by its outline. */
export const LEVEL_MAX_ZOOM = 20.5;
