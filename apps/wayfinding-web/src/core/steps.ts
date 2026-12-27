import {
  wayfindingRefKey,
  type WayfindingConnectorKind,
  type WayfindingCoordinate,
} from '@tinnox/contracts';
import type { WayfindingRouteV2, WayfindingStepV2 } from '@tinnox/domain';

// The route as the page shows it, as text and as lines on one level: the steps (from
// `describeWayfindingRouteV2`), the notes about where the route continues, and what to draw on
// the level on screen. No DOM here.
//
// Names come from an imported map and can read like an instruction ("Lift. Then turn right").
// So a sentence is never one string for the page: it is parts, our words and the map's names
// apart, and the page puts each name in an element of its own.

/** A piece of a sentence: our own words, or a name from the map. */
export type TextPart =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'name'; readonly text: string };

/** The step's own parts, as the directions gave them. */
export function stepParts(step: WayfindingStepV2): readonly TextPart[] {
  return step.parts.map((part) =>
    part.kind === 'text' ? { kind: 'text', text: part.text } : { kind: 'name', text: part.name },
  );
}

/** A sentence as plain text (for a screen reader label and the unit tests): the parts joined. */
export function partsText(parts: readonly TextPart[]): string {
  return parts.map((part) => part.text).join('');
}

/** The picture beside a step: which way it goes, a change of level, or the arrival. */
export type StepIcon =
  'straight' | 'left' | 'right' | 'around' | 'lift' | 'stairs' | 'slope' | 'arrive';

/**
 * The step's picture, from its kind and its turn: for a change of level, the lift, the stairs or
 * the slope (an escalator, a ramp) it is `by`; the arrival; otherwise the way the step turns (a
 * start says which way to turn on reaching the path), straight on when it turns neither way. A
 * door is gone through straight on.
 */
export function stepIcon(
  step: Pick<WayfindingStepV2, 'kind' | 'turn'>,
  by?: WayfindingConnectorKind,
): StepIcon {
  if (step.kind === 'change_level') return by === 'lift' || by === 'stairs' ? by : 'slope';
  if (step.kind === 'arrive') return 'arrive';
  switch (step.turn) {
    case 'slight_left':
    case 'left':
    case 'sharp_left':
    case 'keep_left':
      return 'left';
    case 'slight_right':
    case 'right':
    case 'sharp_right':
    case 'keep_right':
      return 'right';
    case 'around':
    case 'follow_back':
      return 'around';
    case 'keep_middle':
    case null:
      return 'straight';
  }
}

export interface StepView {
  readonly icon: StepIcon;
  readonly parts: readonly TextPart[];
  /** `parts` joined: the sentence, for comparing one list of steps with another. */
  readonly text: string;
  readonly levelRef: string;
  /** The label of the level the step is on, a name, shown in an element of its own. */
  readonly levelLabel: string;
  /** For a change of level or a door, the level it reaches. */
  readonly toLevelLabel: string | null;
  /** True when the step says nothing of which way to go: the map is shown for it. */
  readonly needsMap: boolean;
  readonly selected: boolean;
}

/**
 * The step list of a route: each step from its parts, with its level. `labelOf` gives a level's
 * label from its reference (the page's level picker uses the same one), or null when unknown.
 * `changes` are the route's, which a change of level names by its index.
 */
export function stepViews(
  steps: readonly WayfindingStepV2[],
  selected: number | null,
  labelOf: (levelRef: string) => string | null,
  changes: WayfindingRouteV2['changes'],
): readonly StepView[] {
  return steps.map((step, index) => {
    const parts = stepParts(step);
    return {
      icon: stepIcon(step, step.change === null ? undefined : changes[step.change]?.kind),
      parts,
      text: partsText(parts),
      levelRef: step.level.ref,
      levelLabel: labelOf(step.level.ref) ?? step.level.name,
      toLevelLabel: step.toLevel === null ? null : (labelOf(step.toLevel.ref) ?? step.toLevel.name),
      needsMap: step.needsMap,
      selected: index === selected,
    };
  });
}

/** The steps on one list, as one string: what the page compares to know the list changed. */
export function stepsSignature(steps: readonly StepView[]): string {
  return steps
    .map((step) => `${step.levelRef}|${step.icon}|${step.needsMap ? 1 : 0}|${step.text}`)
    .join('\n');
}

const CONNECTOR_WORDS: Readonly<Record<string, string>> = {
  lift: 'the lift',
  stairs: 'the stairs',
  escalator: 'the escalator',
  ramp: 'the ramp',
  travelator: 'the travelator',
  entrance: 'the entrance',
};

function byConnector(change: WayfindingRouteV2['changes'][number]): readonly TextPart[] {
  return change.name === null
    ? [{ kind: 'text', text: ` by ${CONNECTOR_WORDS[change.kind] ?? 'a connector'}` }]
    : [
        { kind: 'text', text: ` by the ${change.kind}, ` },
        { kind: 'name', text: change.name },
      ];
}

/**
 * Where the route meets the level on screen, as sentences: "Your route continues on Level 2, by
 * the lift, Lift A.", "Your route comes from Ground, by the escalator.", or, when the route is
 * not on this level at all, where it starts. One list of parts a sentence; empty when the route
 * is wholly on this level.
 */
export function routeNotes(
  route: WayfindingRouteV2,
  levelRef: string,
  labelOf: (levelRef: string) => string | null,
): readonly (readonly TextPart[])[] {
  const key = wayfindingRefKey(levelRef);
  const label = (ref: string, fallback: string) => labelOf(ref) ?? fallback;
  const onThisLevel = route.legs.some((leg) => wayfindingRefKey(leg.level.ref) === key);
  if (!onThisLevel) {
    const first = route.legs[0]?.level;
    return [
      first === undefined
        ? [{ kind: 'text', text: 'Your route is not on this level.' }]
        : [
            { kind: 'text', text: 'Your route is not on this level. It starts on ' },
            { kind: 'name', text: label(first.ref, first.name) },
            { kind: 'text', text: '.' },
          ],
    ];
  }
  const notes: (readonly TextPart[])[] = [];
  for (const change of route.changes) {
    if (wayfindingRefKey(change.from.ref) === key) {
      notes.push([
        { kind: 'text', text: 'Your route continues on ' },
        { kind: 'name', text: label(change.to.ref, change.to.name) },
        ...byConnector(change),
        { kind: 'text', text: '.' },
      ]);
    }
    if (wayfindingRefKey(change.to.ref) === key) {
      notes.push([
        { kind: 'text', text: 'Your route comes from ' },
        { kind: 'name', text: label(change.from.ref, change.from.name) },
        ...byConnector(change),
        { kind: 'text', text: '.' },
      ]);
    }
  }
  return notes;
}

/** What to draw of a route on the level on screen. */
export interface LevelRouteDrawing {
  /** The legs on this level, each a line. */
  readonly lines: readonly (readonly WayfindingCoordinate[])[];
  /** Where the route leaves this level or arrives on it by a connector. */
  readonly changes: readonly WayfindingCoordinate[];
}

export function routeOnLevel(route: WayfindingRouteV2, levelRef: string): LevelRouteDrawing {
  const key = wayfindingRefKey(levelRef);
  return {
    lines: route.legs
      .filter((leg) => wayfindingRefKey(leg.level.ref) === key)
      .map((leg) => leg.coordinates),
    changes: route.changes.flatMap((change) => [
      ...(wayfindingRefKey(change.from.ref) === key ? [change.fromPoint] : []),
      ...(wayfindingRefKey(change.to.ref) === key ? [change.toPoint] : []),
    ]),
  };
}

/** The highlighted step's line on the level on screen, or null when the step is on another one. */
export function stepOnLevel(
  step: WayfindingStepV2 | undefined,
  levelRef: string,
): { readonly line: readonly WayfindingCoordinate[]; readonly point: WayfindingCoordinate } | null {
  if (step === undefined) return null;
  // A change of level or a door happens on the level it leaves; its `point` is there.
  return wayfindingRefKey(step.level.ref) === wayfindingRefKey(levelRef)
    ? { line: step.line, point: step.point }
    : null;
}
