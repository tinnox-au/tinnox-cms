// What a wayfinding screen draws (CMS-117; docs/wayfinding-plan.md section 6.5, step 3.2).
//
// `prepareWayfindingScreenV2` of @tinnox/domain checks a map's public document and works out
// this from it and the item's settings (./wayfinding-screen.ts); `renderWayfinding` of
// @tinnox/app-render draws it. The renderer imports contracts only (eslint.config.js,
// IMPORT_LAYERS; plan section 6.9: it "is handed the route to draw"), so the type the two share
// lives here, as plain data with no functions.
//
// Positions are in metres east (x) and north (y) of the map's centre: the domain projects every
// coordinate once (wayfinding-metres.ts), so the renderer only turns and scales. Every string
// comes from the map and is the map maker's text: the renderer puts it on the page as text
// only.
import type {
  WayfindingAreaKindV2,
  WayfindingCategoryV2,
  WayfindingPlaceKindV2,
} from './wayfinding-v2.ts';

/** Metres east and north of the map's centre. */
export type WayfindingScreenPoint = readonly [x: number, y: number];

export interface WayfindingScreenArea {
  readonly kind: WayfindingAreaKindV2;
  readonly category: WayfindingCategoryV2 | null;
  /** The outer ring first, then any holes; each ring closed. */
  readonly rings: readonly (readonly WayfindingScreenPoint[])[];
}

export interface WayfindingScreenPlace {
  readonly ref: string;
  readonly name: string;
  readonly kind: WayfindingPlaceKindV2;
  readonly category: WayfindingCategoryV2 | null;
  readonly at: WayfindingScreenPoint;
}

/** One level and what is drawn on it. */
export interface WayfindingScreenLevel {
  readonly ref: string;
  readonly name: string;
  readonly shortName: string;
  readonly ordinal: number;
  /** The level's own outline: its outer ring, then any holes. */
  readonly outline: readonly (readonly WayfindingScreenPoint[])[];
  readonly areas: readonly WayfindingScreenArea[];
  /** Each path's line, drawn faintly. */
  readonly paths: readonly (readonly WayfindingScreenPoint[])[];
  readonly places: readonly WayfindingScreenPlace[];
}

/**
 * A row of the directory: a place, and how to get there from the screen. The places of the
 * chosen categories come first, then every other named place a visitor looks for, under its
 * kind (`category` null). `walkMinutes` is null when no walking route reaches it, and the screen
 * then says so; `stepFreeMinutes` is null when no step-free route does. `arrowDegrees` is the
 * way the route sets off, clockwise from straight ahead of the viewer, in steps of 45; null when
 * there is no route or the route sets off by a change of level where the screen stands.
 */
export interface WayfindingDirectoryRow {
  readonly ref: string;
  readonly name: string;
  readonly kind: WayfindingPlaceKindV2;
  readonly category: WayfindingCategoryV2 | null;
  /** The place's level, by reference: one of the view's `levels`. */
  readonly level: string;
  readonly walkMinutes: number | null;
  readonly stepFreeMinutes: number | null;
  readonly arrowDegrees: number | null;
}

export interface WayfindingScreenView {
  /** Whole degrees clockwise from the map's north: what is drawn at the top. */
  readonly facingDegrees: number;
  /** Where the screen stands: a place of the map, on one of `levels`. */
  readonly here: {
    readonly ref: string;
    readonly name: string;
    readonly level: string;
    readonly at: WayfindingScreenPoint;
  };
  readonly levels: readonly WayfindingScreenLevel[];
  /**
   * In the order shown: the emergency places, the nearest first and those with no route last;
   * then the others by category, then by kind, each by name.
   */
  readonly directory: readonly WayfindingDirectoryRow[];
  /** Emergency places past the most a screen lists; absent when all of them are listed. */
  readonly emergencyNotListed?: number;
  /** Other places past the most the directory lists. */
  readonly directoryNotListed: number;
  /** The address the screen's QR code says, or null for no code. Drawn as a code and nothing else. */
  readonly code: string | null;
}

/** Why a map cannot be shown. The screen says only that it cannot be shown. */
export const WAYFINDING_SCREEN_FAILURES = [
  /** The checker refused the document, or it is not a map at all. */
  'map_refused',
  /** The document holds a feature that is not public: a screen is given the public part only. */
  'not_public',
  /** No place of the map has the screen's `hereRef`. */
  'here_unknown',
  /** Working it out failed in a way nothing above names. */
  'failed',
] as const;
export type WayfindingScreenFailure = (typeof WAYFINDING_SCREEN_FAILURES)[number];

export type WayfindingScreen =
  | { readonly ok: true; readonly view: WayfindingScreenView }
  | { readonly ok: false; readonly reason: WayfindingScreenFailure };

/**
 * What a screen says of closed paths beside the times and the route it shows, which the player
 * hands to the drawing (docs/wayfinding-kiosk-closures-design.md sections 5.2 and 6). A screen
 * that is handed none says nothing of them.
 */
export type WayfindingPathsNotice =
  /** Something on this map is closed, and times and routes go round it. */
  | 'some_closed'
  /** The last answer about it is old, or not of this map as it is now. */
  | 'may_not_know';

/**
 * A route to draw on the screen's map (phase 4: the touch kiosk), one line for each level it
 * crosses, in the view's metres.
 */
export interface WayfindingScreenRoute {
  readonly legs: readonly {
    readonly level: string;
    readonly points: readonly WayfindingScreenPoint[];
  }[];
}
