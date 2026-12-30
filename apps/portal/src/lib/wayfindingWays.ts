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

/** How far apart two points are, squared and in degrees of latitude: only to compare with another. */
const apart = (a: Point | undefined, b: Point | undefined): number =>
  a === undefined || b === undefined
    ? Infinity
    : ((a[0] - b[0]) * Math.cos((a[1] * Math.PI) / 180)) ** 2 + (a[1] - b[1]) ** 2;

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
  const nearestPlace = (level: string, at: Point | undefined) => {
    let best: { name: string; at: Point } | null = null;
    let least = Infinity;
    for (const place of placesOn.get(level) ?? []) {
      const away = apart(place.at, at);
      if (away < least) [best, least] = [place, away];
    }
    return best;
  };
  const nearest = (level: string, at: Point | undefined) => nearestPlace(level, at)?.name ?? null;
  /** Where a line leads: ", towards Cafe", or ", away from Cafe" when it only leaves that place. */
  const leads = (level: string, line: readonly Point[]): string => {
    const place = nearestPlace(level, line.at(-1));
    if (place === null) return '';
    const nearer = apart(place.at, line.at(-1)) < apart(place.at, line[0]);
    return `, ${nearer ? 'towards' : 'away from'} ${place.name}`;
  };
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
  return { levels, byLevel, levelName, leads, connector, path };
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
  /** What is on both and not the same: its line, direction, steps, users, clearance or name. */
  readonly changed: readonly WayLine[];
}

const MODES = {
  walk: 'on foot only',
  vehicle: 'for vehicles only',
  both: 'for people and vehicles',
};

/** What every way has that can change, for a walk and for a connector alike. */
const alike = (
  next: Path['properties'] | Connector['properties'],
  was: Path['properties'] | Connector['properties'],
): string[] => [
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

/**
 * What of the public part `now` a publish of `next` changes, connectors first. A way is the same
 * one by its reference; a path without one by its level and line, as `publicChange` counts it.
 * A line within the comparison's tolerance (`wayfindingSameWays`) is drawn the same.
 */
export function waysChange(next: WayMap, now: WayMap): WaysChange {
  const [names, before] = [wayNames(next), wayNames(now)];
  const same = wayfindingSameWays(next, now);
  const lines = <W extends Path | Connector>(
    layer: 'path' | 'connector',
    [ways, seen]: readonly [readonly W[], readonly W[]],
    [name, wasName]: readonly [(way: W) => string, (way: W) => string],
    unmoved: readonly string[],
    says: (way: W, was: W) => string[],
  ): WaysChange => {
    // No two paths follow one line on one level: the checker refuses that map.
    const keyed = (list: readonly W[]) =>
      new Map(
        list.map((way) => {
          const { ref } = way.properties;
          const on = 'level' in way.properties ? way.properties.level : null;
          return [
            ref === null
              ? `${layer} line ${JSON.stringify([on, way.geometry.coordinates])}`
              : `${layer} ref ${wayfindingRefKey(ref)}`,
            way,
          ] as const;
        }),
      );
    const [after, was] = [keyed(ways), keyed(seen)];
    const still = new Set(unmoved);
    return {
      added: [...after].flatMap(([key, way]) => (was.has(key) ? [] : [{ key, label: name(way) }])),
      gone: [...was].flatMap(([key, way]) =>
        after.has(key) ? [] : [{ key, label: wasName(way) }],
      ),
      changed: [...after].flatMap(([key, way]) => {
        const old = was.get(key);
        if (old === undefined) return [];
        const { ref } = way.properties;
        const moved = ref !== null && !still.has(wayfindingRefKey(ref));
        const said = [
          ...(moved ? ['drawn differently'] : []),
          ...says(way, old),
          ...alike(way.properties, old.properties),
        ];
        return said.length === 0 ? [] : [{ key, label: `${wasName(old)}: ${said.join(', ')}` }];
      }),
    };
  };

  const pathSays = ({ geometry, properties }: Path, was: Path) => {
    const { oneway, level } = properties;
    const line = geometry.coordinates;
    const old = was.geometry.coordinates;
    const turned = apart(line[0], old[0]) > apart(line[0], old.at(-1));
    const floor = level === was.properties.level ? [] : [`now on ${names.levelName(level)}`];
    if (oneway === was.properties.oneway && (oneway === 'no' || !turned)) return floor;
    if (oneway === 'no') return [...floor, 'now both ways'];
    return [
      ...floor,
      `now one way${oneway === 'vehicles' ? ' for vehicles' : ''}${names.leads(level, line)}`,
    ];
  };
  /** The level a one-way connector leads to, or null when it goes both ways. */
  const leadsTo = ({ direction, levels }: Connector['properties']) =>
    direction === 'both' ? null : (levels.at(direction === 'forward' ? -1 : 0) ?? null);
  const connectorSays = ({ properties }: Connector, was: Connector) => {
    const to = leadsTo(properties);
    const serves = (levels: readonly string[]) => JSON.stringify([...levels].sort());
    const word = CONNECTOR_WORDS[properties.kind].toLowerCase();
    return [
      ...(properties.kind === was.properties.kind
        ? []
        : [`now ${word === 'stairs' ? '' : word === 'escalator' ? 'an ' : 'a '}${word}`]),
      ...(serves(properties.levels) === serves(was.properties.levels)
        ? []
        : [
            `now between ${listed([...properties.levels].sort(names.byLevel).map(names.levelName))}`,
          ]),
      ...(to === leadsTo(was.properties)
        ? []
        : [to === null ? 'now both ways' : `now one way, to ${names.levelName(to)}`]),
    ];
  };

  const connectors = lines(
    'connector',
    [next.connectors.features, now.connectors.features],
    [names.connector, before.connector],
    same.connectors,
    connectorSays,
  );
  const paths = lines(
    'path',
    [next.paths.features, now.paths.features],
    [names.path, before.path],
    same.paths,
    pathSays,
  );
  return {
    added: [...connectors.added, ...paths.added],
    gone: [...connectors.gone, ...paths.gone],
    changed: [...connectors.changed, ...paths.changed],
  };
}
