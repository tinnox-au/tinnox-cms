// How much of the map's box is covered by what the page lays over it (the level pills, the sheet
// pulled up over its lower edge), so that a fitted level or route lands in the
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

/** How near an edge a cover must reach to count as lying along it. */
const EDGE = 24;

/** What is fitted keeps at least this share of the map's width and height. */
const MIN_SHARE = 0.4;

/**
 * The padding to fit with: FIT_MARGIN on every side, plus, for each cover that overlaps the map,
 * the cheaper of the edges it lies along (a column of pills at the left costs its width, a row of
 * them at the top its height; the sheet at the bottom its overlap). Each axis keeps MIN_SHARE of
 * the map: covers that would take more are scaled down.
 */
export function fitInsets(map: Box, covers: readonly Box[]): Insets {
  let [top, right, bottom, left] = [0, 0, 0, 0];
  for (const cover of covers) {
    const overlapsX = Math.min(cover.right, map.right) - Math.max(cover.left, map.left);
    const overlapsY = Math.min(cover.bottom, map.bottom) - Math.max(cover.top, map.top);
    if (overlapsX <= 0 || overlapsY <= 0) continue;
    const options: [side: 'top' | 'right' | 'bottom' | 'left', cost: number][] = [];
    if (cover.top - map.top < EDGE) options.push(['top', cover.bottom - map.top]);
    if (map.bottom - cover.bottom < EDGE) options.push(['bottom', map.bottom - cover.top]);
    if (cover.left - map.left < EDGE) options.push(['left', cover.right - map.left]);
    if (map.right - cover.right < EDGE) options.push(['right', map.right - cover.left]);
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
