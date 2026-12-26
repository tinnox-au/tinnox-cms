/**
 * What a new layout may start as (CMS-173, CMS-202): each shape's zones, name and words. Pure data,
 * no DOM: the create dialog draws the choices and asks for the playlists, and another design can show
 * the same list its own way. A drawing takes the boxes the layout gets, so the two cannot differ.
 */
import { LAYOUT_UNITS, type LayoutBox, type LayoutZoneInput } from '@tinnox/contracts';
import { LAYOUT_BAND_HINT } from './guidance.ts';
import { BAND_PERCENT } from './layouts.ts';

/** A zone to choose a playlist for. */
export interface StartingZone {
  readonly box: LayoutBox;
  /** The playlist field: says where the zone is. */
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

/** `where` it is, when it is not simply the largest zone. */
function main(zone: LayoutBox, where?: string): StartingZone {
  return {
    box: zone,
    label: where === undefined ? 'Main zone playlist' : `Main zone playlist (${where})`,
    missing: 'Choose a playlist for the main zone.',
  };
}

function other(place: string, zone: LayoutBox): StartingZone {
  return {
    box: zone,
    label: `${place.charAt(0).toUpperCase()}${place.slice(1)} playlist`,
    missing: `Choose a playlist for the ${place}.`,
  };
}

const BAND_TOP = ALL - (BAND_PERCENT.initial * ALL) / 100;

/** In the order they are offered; a new layout starts on the first. */
export const STARTING_SHAPES: readonly [StartingShape, ...StartingShape[]] = [
  {
    id: 'band',
    name: 'Main zone and a band along the bottom',
    zones: [main(box(0, 0, ALL, BAND_TOP)), other('band', box(0, BAND_TOP, ALL, ALL))],
  },
  {
    id: 'beside',
    name: 'Main zone and two zones beside it',
    zones: [
      main(box(0, 0, BESIDE, ALL)),
      other('top right zone', box(BESIDE, 0, ALL, HALF)),
      other('bottom right zone', box(BESIDE, HALF, ALL, ALL)),
    ],
  },
  {
    id: 'side-bar',
    name: 'Main zone and a side bar on the right',
    zones: [main(box(0, 0, SIDE_BAR, ALL)), other('side bar', box(SIDE_BAR, 0, ALL, ALL))],
  },
  {
    id: 'halves-across',
    name: 'Two halves side by side',
    zones: [main(box(0, 0, HALF, ALL), 'left half'), other('right half', box(HALF, 0, ALL, ALL))],
  },
  {
    id: 'halves-down',
    name: 'Two halves, one above the other',
    zones: [main(box(0, 0, ALL, HALF), 'top half'), other('bottom half', box(0, HALF, ALL, ALL))],
  },
  {
    id: 'quarters',
    name: 'Four quarters, two by two',
    zones: [
      main(box(0, 0, HALF, HALF), 'top left'),
      other('top right zone', box(HALF, 0, ALL, HALF)),
      other('bottom left zone', box(0, HALF, HALF, ALL)),
      other('bottom right zone', box(HALF, HALF, ALL, ALL)),
    ],
  },
  {
    id: 'columns',
    name: 'Three equal columns',
    suits: 'Best on landscape',
    zones: [
      main(box(0, 0, THIRD, ALL), 'left column'),
      other('middle column', box(THIRD, 0, TWO_THIRDS, ALL)),
      other('right column', box(TWO_THIRDS, 0, ALL, ALL)),
    ],
  },
  {
    id: 'rows',
    name: 'Three equal rows',
    suits: 'Best on portrait',
    zones: [
      main(box(0, 0, ALL, THIRD), 'top row'),
      other('middle row', box(0, THIRD, ALL, TWO_THIRDS)),
      other('bottom row', box(0, TWO_THIRDS, ALL, ALL)),
    ],
  },
];

/** Under the choices, whichever is chosen: what the main zone does, and what a band is for. */
export const STARTING_SHAPE_HINT = `The screen reports its status from the main zone. ${LAYOUT_BAND_HINT.action}`;

/** The zones to create, with the playlist chosen for each, in the shape's order. */
export function startingZones(
  { zones }: StartingShape,
  playlistIds: readonly string[],
): LayoutZoneInput[] {
  return zones.map((zone, index) => ({ playlistId: playlistIds[index] ?? '', ...zone.box }));
}
