/**
 * The walks, lifts, stairs and doors of a map's public part in a member's words, and which of them
 * a publish changes (docs/wayfinding-map-drawing-design.md, step 2). Pure functions, no DOM.
 */
import {
  wayfindingRefKey,
  type WayfindingConnectorKind,
  type WayfindingCoordinate,
} from '@tinnox/contracts';
import { wayfindingSameWays, type CheckedWayfindingMap } from '@tinnox/domain';

type Point = Readonly<WayfindingCoordinate>;
type WayMap = Pick<CheckedWayfindingMap['map'], 'levels' | 'places' | 'paths' | 'connectors'>;
type Path = WayMap['paths']['features'][number];
type Connector = WayMap['connectors']['features'][number];

const CONNECTOR_WORDS: { readonly [K in WayfindingConnectorKind]: string } = {
  lift: 'Lift',
  stairs: 'Stairs',
  escalator: 'Escalator',
  ramp: 'Ramp',
  travelator: 'Travelator',
  entrance: 'Door',
};

/** "Ground, Level 1 and Level 2" */
export const listed = (words: readonly string[]): string =>
  words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1) ?? ''}`;

/**
 * The key of a way in both layers, whose references may be equal: its reference, or where it has
 * none, as a path may, its level and line, from whichever end that is drawn.
 */
export function wayKey({ geometry, properties }: Path | Connector): string {
  if (!('level' in properties)) return `connector:${wayfindingRefKey(properties.ref)}`;
  if (properties.ref !== null) return `path:${wayfindingRefKey(properties.ref)}`;
  const line = geometry.coordinates;
  const [ahead, back] = [JSON.stringify(line), JSON.stringify([...line].reverse())];
  return `path:${JSON.stringify(properties.level)} ${ahead < back ? ahead : back}`;
}

/** How far other points are from `at`, squared and in degrees: only to compare with each other. */
const from = (at: Point) => {
  const east = Math.cos((at[1] * Math.PI) / 180);
  return (other: Point): number => ((other[0] - at[0]) * east) ** 2 + (other[1] - at[1]) ** 2;
};
/** Two distances of `from` that differ by less than this (a tenth of a metre) are one. */
const SAME_DISTANCE = 1e-6;
const ends = (line: readonly Point[]) => [line[0] ?? [0, 0], line.at(-1) ?? [0, 0]] as const;

/** How the ways of `map` are called: by their own name, and by the places nearest to their ends. */
export function wayNames(map: WayMap) {
  const levels = map.levels.features
    .map(({ properties }) => properties)
    .sort((a, b) => a.ordinal - b.ordinal);
  const names = new Map(levels.map((level) => [level.ref, level.name]));
  const order = new Map(levels.map((level, index) => [level.ref, index]));
  const byLevel = (a: string, b: string) => (order.get(a) ?? 0) - (order.get(b) ?? 0);
  const levelName = (level: string) => names.get(level) ?? level;

  const placesOn = new Map<string, { name: string; at: Point }[]>();
  for (const { geometry, properties } of map.places.features) {
    const list = placesOn.get(properties.level) ?? [];
    list.push({ name: properties.name, at: geometry.coordinates });
    placesOn.set(properties.level, list);
  }
  /** The place of the level nearest to a point, or null where the level has none. */
  const nearestPlace = (level: string, at: Point) => {
    const away = from(at);
    let best: { name: string; at: Point } | null = null;
    let least = Infinity;
    for (const place of placesOn.get(level) ?? []) {
      const distance = away(place.at);
      if (distance < least) [best, least] = [place, distance];
    }
    return best;
  };
  const nearest = (level: string, at: Point | undefined) =>
    at === undefined ? null : (nearestPlace(level, at)?.name ?? null);
  const connector = ({ geometry, properties }: Connector): string => {
    const word = CONNECTOR_WORDS[properties.kind];
    const where = listed([...properties.levels].sort(byLevel).map(levelName));
    if (properties.name !== null) return `${properties.name} (${word.toLowerCase()}, ${where})`;
    const near = nearest(properties.levels[0] ?? '', geometry.coordinates[0]);
    return `${word}${near === null ? '' : ` near ${near}`} (${where})`;
  };
  const path = ({ geometry, properties: { level, name } }: Path): string => {
    const from = nearest(level, geometry.coordinates[0]);
    const to = nearest(level, geometry.coordinates.at(-1));
    const between =
      from === null || to === null
        ? ''
        : from === to
          ? `near ${from}`
          : `between ${from} and ${to}`;
    return `${name ?? 'Path'}${between === '' ? '' : `${name === null ? '' : ','} ${between}`} (${levelName(level)})`;
  };
  const pathLeads = ({ geometry, properties: { level, oneway } }: Path): string => {
    if (oneway === 'no') return 'both ways';
    const [start, end] = ends(geometry.coordinates);
    const [place, other] = [nearestPlace(level, end), nearestPlace(level, start)];
    const away = from(place?.at ?? end);
    const [toEnd, toStart] = [Math.sqrt(away(end)), Math.sqrt(away(start))];
    // The place nearest to the far end may be the one the walk leaves. One that is as near to
    // both ends, or has another of its name at the start, does not say which way it is.
    const where =
      place === null ||
      Math.abs(toEnd - toStart) <= SAME_DISTANCE ||
      (other !== place && other?.name === place.name)
        ? ''
        : `, ${toEnd < toStart ? 'towards' : 'away from'} ${place.name}`;
    return `one way${oneway === 'vehicles' ? ' for vehicles' : ''}${where}`;
  };
  const connectorLeads = ({ geometry, properties }: Connector): string => {
    if (properties.direction === 'both') return 'both ways';
    const at = properties.direction === 'forward' ? -1 : 0;
    const level = properties.levels.at(at) ?? '';
    const name = levelName(level);
    // Two buildings may each have a "Ground".
    const alike = properties.levels.filter((one) => levelName(one) === name).length > 1;
    const near = alike ? nearest(level, geometry.coordinates.at(at)) : null;
    return `one way, to ${name}${near === null ? '' : ` near ${near}`}`;
  };
  return { levels, byLevel, levelName, nearestPlace, connector, path, pathLeads, connectorLeads };
}

/** One way in a list, by a key that no other way of the list has. */
export interface WayLine {
  readonly key: string;
  readonly label: string;
}

export interface WaysChange {
  /** What visitors do not see now. */
  readonly added: readonly WayLine[];
  /** What they see now and the version lacks, as they know it. */
  readonly gone: readonly WayLine[];
  /**
   * What is on both and not the same: its line, direction, steps, users, clearance or name.
   * `onSite` is false where only a name changes, its own or a floor's: nobody has to walk that.
   */
  readonly changed: readonly (WayLine & { readonly onSite: boolean })[];
}

const MODES = {
  walk: 'on foot only',
  vehicle: 'for vehicles only',
  both: 'for people and vehicles',
};

/** What every way has that can change, for a walk and for a connector alike. */
const alike = (next: (Path | Connector)['properties'], was: (Path | Connector)['properties']) => [
  ...(next.step_free === was.step_free
    ? []
    : [next.step_free ? 'now step-free' : 'no longer step-free']),
  ...(next.name === was.name
    ? []
    : [next.name === null ? 'now without a name' : `now called “${next.name}”`]),
  ...(next.modes === was.modes ? [] : [`now ${MODES[next.modes]}`]),
  ...(next.max_height_m === was.max_height_m
    ? []
    : [
        next.max_height_m === null
          ? 'now without a height limit'
          : `height limit now ${String(next.max_height_m)} m`,
      ]),
];

/** A connector with its floors, and the point on each, in the order of their references. */
function byFloor(connector: Connector): Connector {
  const { geometry, properties } = connector;
  const stops = properties.levels
    .map((level, n) => ({ level, at: geometry.coordinates[n] ?? [0, 0] }))
    .sort((a, b) => (a.level < b.level ? -1 : 1));
  return {
    ...connector,
    geometry: { ...geometry, coordinates: stops.map(({ at }) => at) },
    properties: { ...properties, levels: stops.map(({ level }) => level) },
  };
}

/** The ways of one layer: those of `next`, those of `now`, and how each side says them. */
interface Layer<W> {
  readonly ways: readonly [readonly W[], readonly W[]];
  readonly name: readonly [(way: W) => string, (way: W) => string];
  readonly leads: readonly [(way: W) => string, (way: W) => string];
  /** The keys (`wayKey`) of those with a reference whose line is the same on both. */
  readonly unmoved: readonly string[];
  readonly turned: (way: W, was: W) => boolean;
  readonly says: (way: W, was: W) => readonly string[];
  /** Whether `says` has a line for a floor that may only have another name. */
  readonly floorRenamed: (way: W, was: W) => boolean;
}

function layerChange<W extends Path | Connector>(layer: Layer<W>): WaysChange {
  const { ways, name, leads, unmoved, turned, says, floorRenamed } = layer;
  // No two paths follow one line on one level: the checker refuses that map.
  const [after, was] = ways.map((list) => new Map(list.map((way) => [wayKey(way), way]))) as [
    Map<string, W>,
    Map<string, W>,
  ];
  const still = new Set(unmoved);
  const whole = (way: W, side: 0 | 1): string => {
    const leading = leads[side](way);
    const facts = [
      ...(leading === 'both ways' ? [] : [leading]),
      ...(way.properties.step_free ? [] : ['not step-free']),
    ];
    return `${name[side](way)}${facts.length === 0 ? '' : `: ${facts.join(', ')}`}`;
  };
  return {
    added: [...after].flatMap(([key, way]) =>
      was.has(key) ? [] : [{ key, label: whole(way, 0) }],
    ),
    gone: [...was].flatMap(([key, way]) => (after.has(key) ? [] : [{ key, label: whole(way, 1) }])),
    changed: [...after].flatMap(([key, way]) => {
      const old = was.get(key);
      if (old === undefined) return [];
      const moved = way.properties.ref !== null && !still.has(key);
      const leading = leads[0](way);
      const said = [
        ...(moved ? ['drawn differently'] : []),
        ...says(way, old),
        // Of a one-way line drawn anew it is always said: which end was which cannot be told.
        ...(turned(way, old) && leading === leads[1](old)
          ? ['now the other way round']
          : turned(way, old) || (moved && leading !== 'both ways')
            ? [`now ${leading}`]
            : []),
        ...alike(way.properties, old.properties),
      ];
      const names = [way.properties.name !== old.properties.name, floorRenamed(way, old)];
      const onSite = said.length > names.filter(Boolean).length;
      return said.length === 0
        ? []
        : [{ key, label: `${name[1](old)}: ${said.join(', ')}`, onSite }];
    }),
  };
}

/**
 * What of the public part `now` a publish of `next` changes, connectors first. A way is the same
 * one by its key. A line within the comparison's tolerance (`wayfindingSameWays`) is drawn the
 * same.
 */
export function waysChange(next: WayMap, now: WayMap): WaysChange {
  const [names, before] = [wayNames(next), wayNames(now)];
  // A file may list the floors of a connector in either order where they have one ordinal.
  const inOrder = (map: WayMap) => ({
    paths: map.paths,
    connectors: { ...map.connectors, features: map.connectors.features.map(byFloor) },
  });
  const same = wayfindingSameWays(inOrder(next), inOrder(now));
  /** The level a one-way connector leads to, or null when it goes both ways. */
  const leadsTo = ({ properties: { direction, levels } }: Connector) =>
    direction === 'both'
      ? null
      : wayfindingRefKey(levels.at(direction === 'forward' ? -1 : 0) ?? '');
  /** The names of the floors a connector joins, by the floor. */
  const floors = ({ properties }: Connector, { levelName }: typeof names) =>
    new Map(properties.levels.map((level) => [wayfindingRefKey(level), levelName(level)]));
  /** Whether it joins the floors it joins now, each under the name it has now. */
  const sameFloors = (way: Connector, was: Connector) => {
    const [after, old] = [floors(way, names), floors(was, before)];
    return after.size === old.size && [...after].every(([level, name]) => old.get(level) === name);
  };

  const connectors = layerChange<Connector>({
    ways: [next.connectors.features, now.connectors.features],
    name: [names.connector, before.connector],
    leads: [names.connectorLeads, before.connectorLeads],
    unmoved: same.connectors.map((ref) => `connector:${ref}`),
    turned: (way, was) => leadsTo(way) !== leadsTo(was),
    says: (way, was) => {
      const word = CONNECTOR_WORDS[way.properties.kind].toLowerCase();
      const now = listed([...way.properties.levels].sort(names.byLevel).map(names.levelName));
      return [
        ...(way.properties.kind === was.properties.kind
          ? []
          : [`now ${word === 'stairs' ? '' : word === 'escalator' ? 'an ' : 'a '}${word}`]),
        ...(sameFloors(way, was) ? [] : [`now between ${now}`]),
      ];
    },
    // Where it is another floor and not another name, "drawn differently" is said as well.
    floorRenamed: (way, was) => !sameFloors(way, was),
  });
  const paths = layerChange<Path>({
    ways: [next.paths.features, now.paths.features],
    name: [names.path, before.path],
    leads: [names.pathLeads, before.pathLeads],
    unmoved: same.paths.map((ref) => `path:${ref}`),
    turned: ({ geometry, properties: { oneway } }, was) => {
      if (oneway !== was.properties.oneway) return true;
      const [start, end] = ends(was.geometry.coordinates);
      const away = from(ends(geometry.coordinates)[0]);
      return oneway !== 'no' && away(start) > away(end);
    },
    says: ({ properties: { level } }, was) =>
      wayfindingRefKey(level) === wayfindingRefKey(was.properties.level)
        ? []
        : [`now on ${names.levelName(level)}`],
    floorRenamed: () => false,
  });
  return {
    added: [...connectors.added, ...paths.added],
    gone: [...connectors.gone, ...paths.gone],
    changed: [...connectors.changed, ...paths.changed],
  };
}
