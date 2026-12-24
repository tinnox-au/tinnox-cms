import { wayfindingRefKey } from '@tinnox/contracts';
import type { CheckedWayfindingMap } from './wayfinding-checked.ts';

// Which paths and connectors of the public map visitors have now stand unchanged on the version
// about to be published (plan step 5.2). A closure holds references, so on any other it closes
// nothing, or only a part of what it closed: a path split under its old reference is open where
// the rest of it lies. The portal asks this before the publish and the server decides by it.

/** Up to this far (degrees, a tenth of a metre) two points are one: a file written anew trembles. */
const SAME_POINT = 1e-6;

type Ways = Pick<CheckedWayfindingMap['map'], 'paths' | 'connectors'>;
type Points = readonly (readonly number[])[];

const near = (a: Points, b: Points): boolean =>
  a.length === b.length &&
  a.every((point, n) =>
    point.every((at, axis) => Math.abs(at - (b[n]?.[axis] ?? NaN)) <= SAME_POINT),
  );

export interface WayfindingSameWays {
  /** By key (`wayfindingRefKey`): each is on both maps, with the same line on the same level. */
  readonly paths: readonly string[];
  /** The same of the connectors: the same points on the same levels. */
  readonly connectors: readonly string[];
}

/** What of `now` stands unchanged on `next`; nothing where there is no map to compare with. */
export function wayfindingSameWays(next: Ways, now: Ways | null): WayfindingSameWays {
  if (now === null) return { paths: [], connectors: [] };
  const paths = new Map(
    now.paths.features.flatMap((path) =>
      path.properties.ref === null ? [] : [[wayfindingRefKey(path.properties.ref), path] as const],
    ),
  );
  const connectors = new Map(
    now.connectors.features.map((one) => [wayfindingRefKey(one.properties.ref), one] as const),
  );
  return {
    paths: next.paths.features.flatMap(({ geometry, properties: { ref, level } }) => {
      const key = ref === null ? null : wayfindingRefKey(ref);
      const was = key === null ? undefined : paths.get(key);
      if (key === null || was?.properties.level !== level) return [];
      const [line, before] = [geometry.coordinates, was.geometry.coordinates];
      // Drawn from its other end a path is the same way.
      return near(line, before) || near([...line].reverse(), before) ? [key] : [];
    }),
    connectors: next.connectors.features.flatMap(({ geometry, properties: { ref, levels } }) => {
      const key = wayfindingRefKey(ref);
      const was = connectors.get(key);
      return was !== undefined &&
        levels.length === was.properties.levels.length &&
        levels.every((level, n) => level === was.properties.levels[n]) &&
        near(geometry.coordinates, was.geometry.coordinates)
        ? [key]
        : [];
    }),
  };
}
