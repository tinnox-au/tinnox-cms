/**
 * What a new layout may start as (CMS-173, CMS-202): each shape's zones, name and words. Pure data,
 * no DOM: the create dialog draws the choices and asks for the playlists, and another design can show
 * the same list its own way. A drawing takes the boxes the layout gets, so the two cannot differ.
 */
import { LAYOUT_UNITS, type LayoutBox, type LayoutZoneInput } from '@tinnox/contracts';
import { LAYOUT_BAND_HINT } from './guidance.ts';
import { BAND_PERCENT, bandPercentOf, zoneInSentence, zoneLabel } from './layouts.ts';

/** A zone to choose a playlist for. */
export interface StartingZone {
  readonly box: LayoutBox;
  /** The playlist field: "Zone 2 playlist (top right)". */
  readonly label: string;
  /** Said when no playlist is chosen. */
  readonly missing: string;
}

export interface StartingShape {
  readonly id: string;
  /** Says it all without a drawing. */
  readonly name: string;
  /** Which screens it suits, where the name leaves that open. */
  readonly suits?: string;
  /** Two to four, in the layout's order: the main zone first. */
  readonly zones: readonly StartingZone[];
}

const ALL = LAYOUT_UNITS;
const HALF = ALL / 2;
// 10 000 does not divide by three. Zones share these two lines, so they touch, and each line is the
// whole basis point nearest to a third.
const THIRD = 3333;
const TWO_THIRDS = 6667;
/** Leaves a main zone of 4:3 on a 16:9 screen. */
const SIDE_BAR = 7500;
/** Where the zones beside the main zone begin. */
const BESIDE = 7000;

/** By its edges: left, top, right, bottom. Two zones that name the same edge touch there. */
function box(left: number, top: number, right: number, bottom: number): LayoutBox {
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * The zones of a shape, in the layout's order, each called what the editor will call it. The words
 * say where it is, when the shape's name leaves that open.
 */
function zonesOf(...placed: readonly (readonly [LayoutBox, where?: string])[]): StartingZone[] {
  const band = bandPercentOf(placed.map(([zone]) => zone)) !== null;
  return placed.map(([zone, where], index) => {
    const name = zoneLabel(index, band);
    return {
      box: zone,
      label: where === undefined ? `${name} playlist` : `${name} playlist (${where})`,
      missing: `Choose a playlist for ${zoneInSentence(name)}.`,
    };
  });
}

const BAND_TOP = ALL - (BAND_PERCENT.initial * ALL) / 100;

/** In the order they are offered; a new layout starts on the first. */
export const STARTING_SHAPES: readonly [StartingShape, ...StartingShape[]] = [
  {
    id: 'band',
    name: 'Main zone and a band along the bottom',
    zones: zonesOf([box(0, 0, ALL, BAND_TOP)], [box(0, BAND_TOP, ALL, ALL)]),
  },
  {
    id: 'beside',
    name: 'Main zone and two zones beside it',
    zones: zonesOf(
      [box(0, 0, BESIDE, ALL)],
      [box(BESIDE, 0, ALL, HALF), 'top right'],
      [box(BESIDE, HALF, ALL, ALL), 'bottom right'],
    ),
  },
  {
    id: 'side-bar',
    name: 'Main zone and a side bar on the right',
    zones: zonesOf([box(0, 0, SIDE_BAR, ALL)], [box(SIDE_BAR, 0, ALL, ALL), 'right']),
  },
  {
    id: 'halves-across',
    name: 'Two halves side by side',
    zones: zonesOf([box(0, 0, HALF, ALL), 'left'], [box(HALF, 0, ALL, ALL), 'right']),
  },
  {
    id: 'halves-down',
    name: 'Two halves, one above the other',
    zones: zonesOf([box(0, 0, ALL, HALF), 'top'], [box(0, HALF, ALL, ALL), 'bottom']),
  },
  {
    id: 'quarters',
    name: 'Four quarters, two by two',
    zones: zonesOf(
      [box(0, 0, HALF, HALF), 'top left'],
      [box(HALF, 0, ALL, HALF), 'top right'],
      [box(0, HALF, HALF, ALL), 'bottom left'],
      [box(HALF, HALF, ALL, ALL), 'bottom right'],
    ),
  },
  {
    id: 'columns',
    name: 'Three equal columns',
    suits: 'Best on landscape',
    zones: zonesOf(
      [box(0, 0, THIRD, ALL), 'left'],
      [box(THIRD, 0, TWO_THIRDS, ALL), 'middle'],
      [box(TWO_THIRDS, 0, ALL, ALL), 'right'],
    ),
  },
  {
    id: 'rows',
    name: 'Three equal rows',
    suits: 'Best on portrait',
    zones: zonesOf(
      [box(0, 0, ALL, THIRD), 'top'],
      [box(0, THIRD, ALL, TWO_THIRDS), 'middle'],
      [box(0, TWO_THIRDS, ALL, ALL), 'bottom'],
    ),
  },
];

/** Under the choices, whichever is chosen. */
export const STARTING_SHAPE_HINT = 'The screen reports its status from the main zone.';
/** After it, while the shape chosen has a band. */
export const BAND_SHAPE_HINT = LAYOUT_BAND_HINT.action;

/** Whether a zone of the shape is a band, by the rule that names the zones. */
export function hasBand({ zones }: StartingShape): boolean {
  return bandPercentOf(zones.map((zone) => zone.box)) !== null;
}

/** The zones to create, with the playlist chosen for each, in the shape's order. */
export function startingZones(
  { zones }: StartingShape,
  playlistIds: readonly string[],
): LayoutZoneInput[] {
  return zones.map((zone, index) => ({ playlistId: playlistIds[index] ?? '', ...zone.box }));
}
