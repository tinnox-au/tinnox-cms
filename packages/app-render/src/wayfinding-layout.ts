// Where the parts of the resting screen go, and how large they are, in CSS pixels of its box
// (docs/wayfinding-plan.md section 6.5). Pure arithmetic: no document, no text measured. The touch
// kiosk's is wayfinding-kiosk-layout.ts, in millimetres of the panel.

/** Whether a box takes the map beside the directory; else the map is above it. */
export const isWide = (width: number, height: number): boolean => width >= 1.15 * height;

/** The part of the box the map takes: of its width beside the directory, of its height above it. */
const MAP_WIDTH = 0.62;
const MAP_HEIGHT = 0.58;
/** The most of its height the map gives to a directory too low for one row. */
const MAP_GIVES = 0.15;

export interface ScreenLayout {
  /** 1% of the box's shorter side: every size of the drawing is so many of these. */
  readonly u: number;
  readonly map: { readonly width: number; readonly height: number };
  readonly directory: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  };
  /** Around the map's title and the directory's inside. */
  readonly titleEdge: number;
  readonly titleFont: number;
  /** What the title takes at the top of the map. */
  readonly titleRoom: number;
  readonly padding: number;
  /** The code's side. */
  readonly code: number;
}

/** `give`: the height the map, above the directory, leaves to a list too low for one row. */
export function screenLayout(width: number, height: number, give = 0): ScreenLayout {
  const u = Math.min(width, height) / 100;
  const wide = isWide(width, height);
  const mapW = wide ? Math.round(width * MAP_WIDTH) : width;
  const ownMapH = wide ? height : Math.round(height * MAP_HEIGHT);
  const mapH = ownMapH - give;
  const directory = {
    left: wide ? mapW : 0,
    top: wide ? 0 : mapH,
    width: wide ? width - mapW : width,
    height: wide ? height : height - mapH,
  };
  const titleFont = 4.5 * u;
  return {
    u,
    map: { width: mapW, height: mapH },
    directory,
    titleEdge: 2 * u,
    titleFont,
    titleRoom: 2 * u + titleFont * 1.2 + 0.6 * u,
    padding: 3 * u,
    // Of the directory's own height: the code does not grow with what the map gives.
    code: Math.min(0.4 * (directory.width - 6 * u), 0.22 * (wide ? height : height - ownMapH)),
  };
}

/**
 * The layout for a list that the first one leaves `short` pixels too low for a row under its
 * heading (a square screen with a code, and an emergency place that says three lines): the map
 * above gives the height, since a row cut at the foot would lose the words it was made taller
 * for. Null when nothing is short, or the map has not that much to give. It gives besides what the
 * line about closed paths takes of the list, `line`.
 */
export function givingLayout(
  width: number,
  height: number,
  short: number,
  line: number,
): ScreenLayout | null {
  const { map } = screenLayout(width, height);
  if (isWide(width, height) || short <= 0 || short > MAP_GIVES * map.height + line) return null;
  return screenLayout(width, height, Math.ceil(short));
}
