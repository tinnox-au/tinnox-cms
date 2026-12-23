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

/** The control's words, and what is said when none can be reached. */
export const WAYFINDING_NEAREST_WORDS: Readonly<
  Record<WayfindingNearestKind, { readonly ask: string; readonly none: string }>
> = {
  aed: {
    ask: 'Nearest defibrillator',
    none: 'There is no route to a defibrillator from here.',
  },
  first_aid: {
    ask: 'Nearest first aid',
    none: 'There is no route to first aid from here.',
  },
};
