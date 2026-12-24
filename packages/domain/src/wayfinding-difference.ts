import {
  WAYFINDING_V2_LAYERS,
  wayfindingRefKey,
  type WayfindingLayerV2,
  type WayfindingMapV2,
} from '@tinnox/contracts';

// What changed between two versions of a map (docs/wayfinding-plan.md section 9, step 5.3), in
// counts: what a member reads before going back to an earlier version. Pure, and linear in the
// size of the two documents.
//
// A feature is the same feature when its reference is (`wayfindingRefKey`: references are kept
// from one version of a map to the next). A path may have no reference; it is then known by its
// level and the line it follows, so a path drawn another way is one removed and one added.
//
// The answer holds counts alone, never a name or a reference: a hidden place's name must not
// travel further than the documents themselves (threat T24).

/** How the features of one layer differ. A feature can be in more than one of the last four. */
export interface WayfindingLayerDifference {
  /** In the later map only. */
  readonly added: number;
  /** In the earlier map only. */
  readonly removed: number;
  readonly renamed: number;
  /** Public in the earlier map, hidden in the later one. */
  readonly nowHidden: number;
  /** Hidden in the earlier map, public in the later one. */
  readonly nowPublic: number;
  /** Different in anything else: where it is, its kind, its code, who may use it. */
  readonly changed: number;
}

export type WayfindingMapDifference = {
  readonly [L in WayfindingLayerV2]: WayfindingLayerDifference;
};

interface Entry {
  readonly name: string | null;
  readonly audience: string;
  /** Everything else of the feature, as text to compare. */
  readonly rest: string;
}

/** The features of a layer by what each is known by. */
function entriesOf(map: WayfindingMapV2, layer: WayfindingLayerV2): Map<string, Entry> {
  const entries = new Map<string, Entry>();
  const seen = new Map<string, number>();
  for (const { geometry, properties } of map[layer].features) {
    const { ref, name, audience, ...others } = properties;
    const line = JSON.stringify(geometry.coordinates);
    // Sorted, so that a document written when the format listed its members in another order
    // still compares equal.
    const members = Object.entries(others).sort(([a], [b]) => (a < b ? -1 : 1));
    const known =
      ref === null
        ? `line ${JSON.stringify('level' in others ? others.level : null)} ${line}`
        : `ref ${wayfindingRefKey(ref)}`;
    // Two paths of no reference may follow one line: the second is a feature of its own.
    // Counted, not searched for: a map may hold thousands along one line.
    const n = (seen.get(known) ?? 0) + 1;
    seen.set(known, n);
    entries.set(`${known} ${String(n)}`, {
      name,
      audience,
      rest: `${line} ${JSON.stringify(members)}`,
    });
  }
  return entries;
}

function compareLayer(
  before: ReadonlyMap<string, Entry>,
  after: ReadonlyMap<string, Entry>,
): WayfindingLayerDifference {
  const counts = { added: 0, removed: 0, renamed: 0, nowHidden: 0, nowPublic: 0, changed: 0 };
  for (const [key, now] of after) {
    const was = before.get(key);
    if (was === undefined) {
      counts.added += 1;
      continue;
    }
    if (was.name !== now.name) counts.renamed += 1;
    if (was.audience !== now.audience) {
      if (now.audience === 'hidden') counts.nowHidden += 1;
      else counts.nowPublic += 1;
    }
    if (was.rest !== now.rest) counts.changed += 1;
  }
  for (const key of before.keys()) if (!after.has(key)) counts.removed += 1;
  return counts;
}

/** What `after` has that `before` had not, lost, and has otherwise, layer by layer. */
export function compareWayfindingMaps(
  before: WayfindingMapV2,
  after: WayfindingMapV2,
): WayfindingMapDifference {
  return Object.fromEntries(
    WAYFINDING_V2_LAYERS.map((layer) => [
      layer,
      compareLayer(entriesOf(before, layer), entriesOf(after, layer)),
    ]),
  ) as unknown as WayfindingMapDifference;
}
