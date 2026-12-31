import {
  isWayfindingEmergencyKind,
  wayfindingPlaceNameKey,
  type WayfindingCoordinate,
  type WayfindingPlaceKindV2,
} from '@tinnox/contracts';
import { wayfindingByName as byName } from './wayfinding-by-name.ts';
import {
  boundsOf,
  distanceBetweenM,
  type Bounds,
  type WayfindingLonLat,
} from './wayfinding-metres.ts';

interface Place extends WayfindingLonLat {
  readonly ref: string;
  readonly name: string;
  readonly kind: WayfindingPlaceKindV2;
  readonly levelRef: string;
}

const LANDMARK_KINDS: readonly WayfindingPlaceKindV2[] = [
  'shop',
  'food',
  'cafe',
  'library',
  'information',
  'room',
  'office',
  'entrance',
  'gate',
  'dock',
  'weighbridge',
];
const LANDMARK_M = 50;
const MAX_TWINS = 20;

export const placeOrder = (a: Pick<Place, 'name' | 'ref'>, b: Pick<Place, 'name' | 'ref'>) =>
  byName.compare(a.name, b.name) || byName.compare(a.ref, b.ref);

function comesFirst(a: Place, b: Place): boolean {
  // The list's numeric sort can tie even on different references, e.g. "room-1" and "room-01".
  const order = placeOrder(a, b);
  return order === 0 ? a.ref < b.ref : order < 0;
}

export function grouped<T, K>(entries: readonly T[], keyOf: (entry: T) => K) {
  const groups = new Map<K, [T, ...T[]]>();
  for (const entry of entries) {
    const key = keyOf(entry);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [entry]);
    else group.push(entry);
  }
  return groups;
}

type LandmarkTree =
  { box: Bounds; places: Place[] } | { box: Bounds; low: LandmarkTree; high: LandmarkTree };

/** Split a level's landmarks at the median until each box holds only a few to measure. */
function landmarkTree(places: Place[]): LandmarkTree | null {
  const box = boundsOf(places.map<WayfindingCoordinate>((p) => [p.lon, p.lat]));
  if (box === null) return null;
  if (places.length <= 8) return { box, places };
  const [[west, south], [east, north]] = box;
  if (west === east && south === north) {
    // All landmarks at one point always tie. Keep only the winner.
    return { box, places: [places.reduce((a, b) => (comesFirst(a, b) ? a : b))] };
  }
  const axis = east - west > north - south ? 'lon' : 'lat';
  places.sort((a, b) => a[axis] - b[axis]);
  const mid = Math.floor(places.length / 2);
  const low = landmarkTree(places.slice(0, mid));
  const high = landmarkTree(places.slice(mid));
  return low === null || high === null ? null : { box, low, high };
}

function nearestLandmark(
  tree: LandmarkTree,
  twin: Place,
  metresPerDegree: { lon: number; lat: number },
): Place | null {
  const here: WayfindingCoordinate = [twin.lon, twin.lat];
  let best: Place | null = null;
  let limit = LANDMARK_M;

  // A lower bound on the distance to any place in this box.
  function gap([[west, south], [east, north]]: Bounds) {
    const dx = Math.max(west - twin.lon, 0, twin.lon - east);
    const dy = Math.max(south - twin.lat, 0, twin.lat - north);
    return Math.hypot(dx * metresPerDegree.lon, dy * metresPerDegree.lat);
  }

  function visit(node: LandmarkTree) {
    if ('places' in node) {
      for (const place of node.places) {
        const metres = distanceBetweenM(here, [place.lon, place.lat]);
        if (metres < limit || (metres === limit && (best === null || comesFirst(place, best)))) {
          best = place;
          limit = metres;
        }
      }
      return;
    }
    // Try the nearer box first. Only look in the other if it could beat or tie the best.
    const low = gap(node.low.box);
    const high = gap(node.high.box);
    if (Math.min(low, high) <= limit) visit(low <= high ? node.low : node.high);
    if (Math.max(low, high) <= limit) visit(low <= high ? node.high : node.low);
  }
  visit(tree);
  return best;
}

/**
 * Landmark names by place reference for rows that would otherwise read alike (plan 14.71).
 * Pass every public place so a landmark's name is unique on its level. Give the line under
 * each name as the caller shows it, or null for a place it never lists.
 */
export function wayfindingLandmarks<P extends Place>(
  places: readonly P[],
  detail: (place: P) => string | null,
): ReadonlyMap<string, string> {
  const hinted = new Map<string, string>();
  for (const level of grouped(places, (p) => p.levelRef).values()) {
    // Names that look the same on the page are the same name here.
    const names = grouped(level, (p) => wayfindingPlaceNameKey(p.name));
    if (names.size === level.length) continue;
    const landmarks: Place[] = [];
    const twins: Place[][] = [];
    for (const named of names.values()) {
      // Uniqueness counts every public kind, even those we never name as a landmark.
      if (named.length === 1) {
        const [only] = named;
        if (LANDMARK_KINDS.includes(only.kind)) landmarks.push(only);
        continue;
      }
      for (const [line, group] of grouped(named, detail)) {
        if (line === null || group.length < 2 || group.length > MAX_TWINS) continue;
        const ordinary = group.filter((p) => !isWayfindingEmergencyKind(p.kind));
        if (ordinary.length > 0) twins.push(ordinary);
      }
    }
    if (twins.length === 0) continue;
    const tree = landmarkTree(landmarks);
    if (tree === null) continue;
    // A degree of longitude is shortest at the level's greatest absolute latitude. Round
    // down so a box can never be ruled out by round-off. Only the exact distances decide.
    const maxLatitude = level.reduce((max, p) => Math.max(max, Math.abs(p.lat)), 0);
    const metresPerDegree = {
      lon: Math.floor(distanceBetweenM([0, maxLatitude], [1, maxLatitude])),
      lat: distanceBetweenM([0, 0], [0, 1]),
    };
    for (const group of twins) {
      // A shared nearest landmark distinguishes none of the places that chose it.
      const chosen = new Map<Place, Place | null>();
      for (const twin of group) {
        const mark = nearestLandmark(tree, twin, metresPerDegree);
        if (mark !== null) chosen.set(mark, chosen.has(mark) ? null : twin);
      }
      for (const [mark, twin] of chosen) {
        if (twin !== null) hinted.set(twin.ref, mark.name);
      }
    }
  }
  return hinted;
}
