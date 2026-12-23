import type { WayfindingClosureReason } from '@tinnox/contracts';

// The closures in force on the page (plan 6.3, 6.4): what the open answer says is closed, until
// when. The page opens them again at their end time without asking the server. No DOM here.

/** A closure of the open answer: what is closed, why, and until when (milliseconds, UTC). */
export interface ClosureWindow {
  readonly pathRefs: readonly string[];
  readonly connectorRefs: readonly string[];
  readonly reason: WayfindingClosureReason;
  readonly endsAtMs: number;
}

/** What the route finder is told is closed now (`WayfindingClosuresV2`), each list sorted. */
export interface ClosedRefs {
  readonly paths: readonly string[];
  readonly connectors: readonly string[];
}

export const NO_CLOSED: ClosedRefs = Object.freeze({ paths: [], connectors: [] });

/** The closures still in force at `nowMs`: a closure ends at its end time, not after it. */
export function inForce(windows: readonly ClosureWindow[], nowMs: number): ClosureWindow[] {
  return windows.filter((window) => window.endsAtMs > nowMs);
}

/** The paths and connectors closed by the closures in force at `nowMs`, once each. */
export function closedAt(windows: readonly ClosureWindow[], nowMs: number): ClosedRefs {
  const paths = new Set<string>();
  const connectors = new Set<string>();
  for (const window of inForce(windows, nowMs)) {
    for (const ref of window.pathRefs) paths.add(ref);
    for (const ref of window.connectorRefs) connectors.add(ref);
  }
  if (paths.size === 0 && connectors.size === 0) return NO_CLOSED;
  return { paths: [...paths].sort(), connectors: [...connectors].sort() };
}

export function sameClosed(a: ClosedRefs, b: ClosedRefs): boolean {
  return (
    a.paths.length === b.paths.length &&
    a.connectors.length === b.connectors.length &&
    a.paths.every((ref, index) => ref === b.paths[index]) &&
    a.connectors.every((ref, index) => ref === b.connectors[index])
  );
}

/** The reasons, in words, for a sentence like "Closed for now: works, a hazard." */
const REASON_WORDS: Record<WayfindingClosureReason, string> = {
  works: 'works',
  cleaning: 'cleaning',
  event: 'an event',
  hazard: 'a hazard',
  lift_out_of_service: 'a lift out of service',
};

/** Fixed order, so the sentence does not change when the answer lists the closures differently. */
const REASON_ORDER: readonly WayfindingClosureReason[] = [
  'works',
  'cleaning',
  'event',
  'hazard',
  'lift_out_of_service',
];

/** What the note asks of the map: whether it has a path or a connector of this reference. */
export interface MapRefs {
  readonly edgeIndex: (ref: string) => number | undefined;
  readonly connectorIndex: (ref: string) => number | undefined;
}

/**
 * The line the page shows while any closure is in force; null when none is. A route goes round only
 * what the map has: a closure may name a path that was renamed or taken out since (plan 14.42).
 */
export function closureNote(
  windows: readonly ClosureWindow[],
  nowMs: number,
  map: MapRefs,
): string | null {
  const live = inForce(windows, nowMs);
  if (live.length === 0) return null;
  const reasons = REASON_ORDER.filter((reason) => live.some((window) => window.reason === reason))
    .map((reason) => REASON_WORDS[reason])
    .join(', ');
  const placed = live.flatMap(({ pathRefs, connectorRefs }) => [
    ...pathRefs.map((ref) => map.edgeIndex(ref) !== undefined),
    ...connectorRefs.map((ref) => map.connectorIndex(ref) !== undefined),
  ]);
  if (placed.every(Boolean)) {
    return `Some paths are closed for now (${reasons}). Routes go around them. Follow the signs.`;
  }
  if (!placed.some(Boolean)) {
    return `Something here is closed for now (${reasons}), but it could not be placed on this map, so a route may still lead that way. Follow the signs.`;
  }
  return `Some paths are closed for now (${reasons}). Routes go around those on this map. Something else that is closed could not be placed on it, so a route may still lead that way. Follow the signs.`;
}
