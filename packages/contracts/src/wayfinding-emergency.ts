// The places a person looks for in an emergency (docs/wayfinding-plan.md step 5.5, record 14.45):
// which kinds they are, their order, and every word of ours about them. The phone page, the
// screen and the kiosk all read them from here, so that no view can order or name them its own
// way. How they are ordered, searched and which is nearest is in @tinnox/domain
// (wayfinding-emergency.ts); only what the drawing needs as well is here, since @tinnox/app-render
// imports contracts alone.
import type { WayfindingPlaceKindV2 } from './wayfinding-v2.ts';

/** The emergency kinds of the format, first to last. A closed list: another needs a new kind. */
export const WAYFINDING_EMERGENCY_KINDS = [
  'aed',
  'first_aid',
  'assembly_point',
] as const satisfies readonly WayfindingPlaceKindV2[];
export type WayfindingEmergencyKind = (typeof WAYFINDING_EMERGENCY_KINDS)[number];

/** Whether a kind is an emergency one. Takes any text: a view may come from another caller. */
export const isWayfindingEmergencyKind = (kind: string): kind is WayfindingEmergencyKind =>
  WAYFINDING_EMERGENCY_KINDS.some((one) => one === kind);

/** The heading they stand under, first, in every list. */
export const WAYFINDING_EMERGENCY_HEADING = 'Emergency and first aid';
/** The same where the whole of it has no room. */
export const WAYFINDING_EMERGENCY_HEADING_SHORT = 'Emergency';

/** What each is, said beside its name, which may be only "Level 2 lobby". */
export const WAYFINDING_EMERGENCY_NAMES: Readonly<Record<WayfindingEmergencyKind, string>> = {
  aed: 'Defibrillator (AED)',
  first_aid: 'First aid',
  assembly_point: 'Assembly point',
};

/** `WAYFINDING_EMERGENCY_NAMES`, or null where the place's own name says exactly that. */
export function wayfindingEmergencyLabel(place: {
  readonly kind: string;
  readonly name: string;
}): string | null {
  if (!isWayfindingEmergencyKind(place.kind)) return null;
  const words = WAYFINDING_EMERGENCY_NAMES[place.kind];
  return place.name.trim().toLowerCase() === words.toLowerCase() ? null : words;
}

/**
 * What a map with emergency places says where they are listed. Not read by a lawyer. It assumes
 * Australia, as every word of the product does.
 */
export const WAYFINDING_EMERGENCY_NOTE = 'In an emergency, call 000. This map may be out of date.';
/** The part of it a route to one keeps on the screen. */
export const WAYFINDING_EMERGENCY_CALL = 'In an emergency, call 000.';

/** The kinds a visitor can ask the nearest of with one press. */
export const WAYFINDING_NEAREST_KINDS = [
  'aed',
  'first_aid',
] as const satisfies readonly WayfindingEmergencyKind[];
export type WayfindingNearestKind = (typeof WAYFINDING_NEAREST_KINDS)[number];

export interface WayfindingNearestWords {
  /** The control's words. */
  readonly ask: string;
  /** None can be reached. */
  readonly none: string;
  /** None was found, and not all of a great many were tried. */
  readonly unsure: string;
  /** The nearest is up steps, and avoiding them goes to another place: before, and once it does. */
  readonly another: string;
  readonly isAnother: string;
  /** The way to the nearest is closed, and the route leads to another: before that one's name. */
  readonly closed: string;
  /** The same of the nearest without steps, while a visitor avoids them. */
  readonly closedStepFree: string;
  /** `unsure` of a way without steps. */
  readonly unsureStepFree: string;
}

export const WAYFINDING_NEAREST_WORDS: Readonly<
  Record<WayfindingNearestKind, WayfindingNearestWords>
> = {
  aed: {
    ask: 'Nearest defibrillator',
    none: 'There is no route to a defibrillator from here.',
    unsure: 'No route to a defibrillator was found.',
    another: 'Avoid steps goes to another defibrillator.',
    isAnother: 'This is another defibrillator, the nearest without steps.',
    closed: 'The way to the nearest defibrillator is closed for now:',
    closedStepFree: 'The step-free way to the nearest defibrillator is closed for now:',
    unsureStepFree: 'No step-free route to a defibrillator was found.',
  },
  first_aid: {
    ask: 'Nearest first aid',
    none: 'There is no route to first aid from here.',
    unsure: 'No route to first aid was found.',
    another: 'Avoid steps goes to another first aid point.',
    isAnother: 'This is another first aid point, the nearest without steps.',
    closed: 'The way to the nearest first aid point is closed for now:',
    closedStepFree: 'The step-free way to the nearest first aid point is closed for now:',
    unsureStepFree: 'No step-free route to first aid was found.',
  },
};
