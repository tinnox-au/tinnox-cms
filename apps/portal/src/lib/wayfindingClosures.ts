/**
 * Closures of a wayfinding map as a member chooses and reads them (docs/wayfinding-plan.md
 * sections 6.2 and 9, step 5.2): what can be closed, in words; when, in the site's time zone; and
 * what it cuts off, asked of the same route finder the server asks. Pure functions, no DOM.
 */
import {
  localWallClock,
  wayfindingRefKey,
  type WayfindingClosureDto,
  type WayfindingClosureReason,
  type WayfindingConnectorKind,
  type WayfindingCoordinate,
} from '@tinnox/contracts';
import {
  buildWayfindingGraphV2,
  checkWayfindingMapV2,
  deriveWayfindingPublicMap,
  wayfindingClosureEffect,
  type CheckedWayfindingMap,
  type WayfindingClosureEffect,
  type WayfindingGraphV2,
} from '@tinnox/domain';
import { PROFILE_LABELS } from './wayfinding.ts';

// ------------------------------------------------------------------------------------ words

export const CLOSURE_REASON_LABELS: { readonly [R in WayfindingClosureReason]: string } = {
  works: 'Works',
  cleaning: 'Cleaning',
  event: 'An event',
  hazard: 'A hazard',
  lift_out_of_service: 'A lift out of service',
};

/**
 * What a closure reaches and what it does not (plan step 5.2). Screens hold the map of their last
 * push and are told of no closure.
 */
export const CLOSURE_PHONES_NOTE =
  'A phone that opens the map is routed around what is closed. A phone that already has the map open learns of it when the map is opened again.';
export const CLOSURE_SCREENS_NOTE =
  'Screens and kiosks do not know about closures: they go on showing the map as it was last pushed. A touch kiosk can still send people this way, and the walking times on screens without touch may be wrong too. Put a sign where the way is closed.';

/** Under the picker, for paths the map file gave no reference: only a new import can name them. */
export const pathsNotOffered = (count: number): string =>
  `${plural(count, 'path')} of this map ${count === 1 ? 'has' : 'have'} no reference in the map file, so ${count === 1 ? 'it' : 'they'} cannot be closed here. Give the paths a “ref” in the file and import it again.`;

const plural = (n: number, one: string, many = `${one}s`): string =>
  `${String(n)} ${n === 1 ? one : many}`;

/** "Ground, Level 1 and Level 2" */
const listed = (words: readonly string[]): string =>
  words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1) ?? ''}`;

const CONNECTOR_WORDS: { readonly [K in WayfindingConnectorKind]: string } = {
  lift: 'Lift',
  stairs: 'Stairs',
  escalator: 'Escalator',
  ramp: 'Ramp',
  travelator: 'Travelator',
  entrance: 'Door',
};

// ------------------------------------------------------------------------- what can be closed

/** A path or a connector a member may close. */
export interface ClosureItem {
  /** One key for both layers, whose references may be equal: "path:west". */
  readonly key: string;
  readonly layer: 'path' | 'connector';
  readonly ref: string;
  /** What a member reads; no two of a map are equal. */
  readonly name: string;
  /** The references of the levels it is on, from the lowest up. */
  readonly levels: readonly string[];
}

/** The published public part, ready to choose from and to ask the route finder about. */
export interface ClosureMap {
  readonly map: CheckedWayfindingMap['map'];
  readonly graph: WayfindingGraphV2;
  /** From the lowest up. */
  readonly levels: readonly { readonly ref: string; readonly name: string }[];
  /** The lifts, stairs and doors, then the paths by level. */
  readonly items: readonly ClosureItem[];
  /** Paths with no reference, which no closure can name. */
  readonly unnamedPaths: number;
}

type Layer = ClosureItem['layer'];
type Point = Readonly<WayfindingCoordinate>;
const itemKey = (layer: Layer, ref: string): string => `${layer}:${wayfindingRefKey(ref)}`;

/** Makes equal names tell apart: "Stairs (Ground)", "Stairs (Ground) (2)". */
function apart(items: readonly ClosureItem[]): ClosureItem[] {
  const taken = new Set<string>();
  return items.map((item) => {
    let name = item.name;
    for (let n = 2; taken.has(name); n += 1) name = `${item.name} (${String(n)})`;
    taken.add(name);
    return { ...item, name };
  });
}

/**
 * What of a stored version's document a member may close. Only the public part: a hidden path is
 * neither named nor counted. Throws for a document the checker no longer passes.
 */
export function closureMapOf(value: unknown): ClosureMap {
  const stored = checkWayfindingMapV2(value);
  const shown = stored.ok
    ? checkWayfindingMapV2(deriveWayfindingPublicMap(stored.checked))
    : stored;
  if (!shown.ok) {
    throw new Error('This version no longer passes the map checker. Import the map again.');
  }
  const { map } = shown.checked;
  const levels = map.levels.features
    .map(({ properties }) => properties)
    .sort((a, b) => a.ordinal - b.ordinal);
  const levelName = new Map(levels.map((level) => [level.ref, level.name]));
  const levelOrder = new Map(levels.map((level, index) => [level.ref, index]));
  const byLevel = (a: string, b: string) => (levelOrder.get(a) ?? 0) - (levelOrder.get(b) ?? 0);

  const placesOn = new Map<string, { name: string; at: Point }[]>();
  for (const { geometry, properties } of map.places.features) {
    const list = placesOn.get(properties.level) ?? [];
    list.push({ name: properties.name, at: geometry.coordinates });
    placesOn.set(properties.level, list);
  }
  const nearest = (level: string, at: Point): string | null => {
    const east = Math.cos((at[1] * Math.PI) / 180);
    let best: string | null = null;
    let least = Infinity;
    for (const place of placesOn.get(level) ?? []) {
      const away = ((place.at[0] - at[0]) * east) ** 2 + (place.at[1] - at[1]) ** 2;
      if (away < least) [best, least] = [place.name, away];
    }
    return best;
  };

  const connectors = map.connectors.features.map(({ geometry, properties }): ClosureItem => {
    const word = CONNECTOR_WORDS[properties.kind];
    const on = [...properties.levels].sort(byLevel);
    const where = listed(on.map((level) => levelName.get(level) ?? level));
    const [level] = properties.levels;
    const [at] = geometry.coordinates;
    const near = level === undefined || at === undefined ? null : nearest(level, at);
    return {
      key: itemKey('connector', properties.ref),
      layer: 'connector',
      ref: properties.ref,
      name:
        properties.name !== null
          ? `${properties.name} (${word.toLowerCase()}, ${where})`
          : `${word}${near === null ? '' : ` near ${near}`} (${where})`,
      levels: on,
    };
  });
  const paths = map.paths.features.flatMap(({ geometry, properties }): ClosureItem[] => {
    const { ref, level, name } = properties;
    if (ref === null) return [];
    const end = (at: Point | undefined) => (at === undefined ? null : nearest(level, at));
    const from = end(geometry.coordinates[0]);
    const to = end(geometry.coordinates.at(-1));
    const between =
      from === null || to === null
        ? ''
        : from === to
          ? `near ${from}`
          : `between ${from} and ${to}`;
    return [
      {
        key: itemKey('path', ref),
        layer: 'path',
        ref,
        name: `${name ?? 'Path'}${between === '' ? '' : `${name === null ? '' : ','} ${between}`} (${levelName.get(level) ?? level})`,
        levels: [level],
      },
    ];
  });
  const inOrder = (a: ClosureItem, b: ClosureItem) =>
    byLevel(a.levels[0] ?? '', b.levels[0] ?? '') || a.name.localeCompare(b.name, 'en-AU');
  return {
    map,
    graph: buildWayfindingGraphV2(shown.checked),
    levels: levels.map(({ ref, name }) => ({ ref, name })),
    items: apart([...connectors.sort(inOrder), ...paths.sort(inOrder)]),
    unnamedPaths: map.paths.features.length - paths.length,
  };
}

type ClosedRefs = Pick<WayfindingClosureDto, 'pathRefs' | 'connectorRefs'>;

const closureKeys = (closure: ClosedRefs): string[] => [
  ...closure.connectorRefs.map((ref) => itemKey('connector', ref)),
  ...closure.pathRefs.map((ref) => itemKey('path', ref)),
];

/**
 * What a closure closes, line by line: by name where the published map (`map`) still has it, and
 * as a count of the rest. Without a map (a Viewer does not read the document) all is a count.
 */
export function closureLines(closure: ClosedRefs, map: ClosureMap | null): string[] {
  if (map === null) {
    return [
      ...(closure.connectorRefs.length > 0
        ? [plural(closure.connectorRefs.length, 'lift, stairs or door', 'lifts, stairs or doors')]
        : []),
      ...(closure.pathRefs.length > 0 ? [plural(closure.pathRefs.length, 'path')] : []),
    ];
  }
  const names = new Map(map.items.map((item) => [item.key, item.name]));
  const found = closureKeys(closure).flatMap((key) => names.get(key) ?? []);
  const gone = closureKeys(closure).length - found.length;
  return gone === 0 ? found : [...found, `${String(gone)} no longer on the published map`];
}

/** What is closed now and what is to be, by the keys of `ClosureItem`; closed now wins. */
export function closedKeys(
  closures: readonly WayfindingClosureDto[],
): ReadonlyMap<string, 'current' | 'coming'> {
  const keys = new Map<string, 'current' | 'coming'>();
  for (const state of ['current', 'coming'] as const) {
    for (const closure of closures.filter((item) => item.state === state)) {
      for (const key of closureKeys(closure)) if (!keys.has(key)) keys.set(key, state);
    }
  }
  return keys;
}

/** What other closures in force now close of `closure` too, so that ending it opens nothing. */
export function stillClosed(
  closure: WayfindingClosureDto,
  closures: readonly WayfindingClosureDto[],
): { readonly refs: ClosedRefs; readonly closure: WayfindingClosureDto }[] {
  const own = new Set(closureKeys(closure));
  const shared = (layer: Layer, refs: readonly string[]) =>
    refs.filter((ref) => own.has(itemKey(layer, ref)));
  return closures.flatMap((other) => {
    if (other.id === closure.id || other.state !== 'current') return [];
    const refs = {
      pathRefs: shared('path', other.pathRefs),
      connectorRefs: shared('connector', other.connectorRefs),
    };
    return refs.pathRefs.length + refs.connectorRefs.length === 0 ? [] : [{ refs, closure: other }];
  });
}

/** Up to this far (degrees, a tenth of a metre) two points are one: a file written anew trembles. */
const SAME_POINT = 1e-6;

/** Whether a path or a connector stands where it stood, on the levels it had. */
function sameWay(a: DrawnItem, b: DrawnItem): boolean {
  if (a.levels.join('\n') !== b.levels.join('\n') || a.at.length !== b.at.length) return false;
  const along = (other: readonly Point[]) =>
    a.at.every((point, n) => {
      const to = other[n];
      return (
        to !== undefined &&
        Math.abs(point[0] - to[0]) <= SAME_POINT &&
        Math.abs(point[1] - to[1]) <= SAME_POINT
      );
    });
  // Drawn from its other end a path is the same way.
  return along(b.at) || along([...b.at].reverse());
}

interface DrawnItem {
  readonly levels: readonly string[];
  readonly at: readonly Point[];
}

function drawnItems({ map }: ClosureMap): ReadonlyMap<string, DrawnItem> {
  return new Map([
    ...map.connectors.features.map(({ geometry, properties }): [string, DrawnItem] => [
      itemKey('connector', properties.ref),
      { levels: properties.levels, at: geometry.coordinates },
    ]),
    ...map.paths.features.flatMap(({ geometry, properties }): [string, DrawnItem][] =>
      properties.ref === null
        ? []
        : [
            [
              itemKey('path', properties.ref),
              { levels: [properties.level], at: geometry.coordinates },
            ],
          ],
    ),
  ]);
}

/** A closure that names something a version lacks: visitors would be sent that way again. */
export interface ReopenedClosure {
  readonly closure: WayfindingClosureDto;
  /** What it closed that the version lacks. */
  readonly lines: readonly string[];
}

/**
 * What publishing `next` does to the closures in force and to come, against what visitors see
 * `now` (null while nothing is published, or while that is not known). `reopened` is what the
 * server refuses until the member accepts each; `moved` names what keeps its reference but not
 * its place, or cannot be compared: there the closure may close another way than was meant.
 */
export function closuresAtPublish(
  closures: readonly WayfindingClosureDto[],
  next: ClosureMap,
  now: ClosureMap | null,
): { readonly reopened: readonly ReopenedClosure[]; readonly moved: readonly string[] } {
  const open = closures.filter(({ state }) => state !== 'ended');
  const nextItems = drawnItems(next);
  const lacks = (layer: Layer) => (ref: string) => !nextItems.has(itemKey(layer, ref));
  const reopened = open.flatMap((closure): ReopenedClosure[] => {
    const refs = {
      pathRefs: closure.pathRefs.filter(lacks('path')),
      connectorRefs: closure.connectorRefs.filter(lacks('connector')),
    };
    return refs.pathRefs.length + refs.connectorRefs.length === 0
      ? []
      : [{ closure, lines: closureLines(refs, now) }];
  });
  const nowItems = now === null ? null : drawnItems(now);
  const named = new Set(open.flatMap(closureKeys));
  const nextNames = new Map(next.items.map((item) => [item.key, item.name]));
  const moved = (now ?? next).items.flatMap(({ key, name }) => {
    const there = nextItems.get(key);
    const here = nowItems?.get(key);
    if (!named.has(key) || there === undefined) return [];
    if (here !== undefined && sameWay(here, there)) return [];
    const nextName = nextNames.get(key) ?? name;
    return [nextName === name ? name : `${name}, now ${nextName}`];
  });
  return { reopened, moved };
}

// ------------------------------------------------------------------------------------- times

/** The zone a map's times are read in: its site's, else (no site, or a zone unknown here) this browser's. */
export function closureZone(siteZone: string | null): string {
  return siteZone !== null && localWallClock(0, siteZone) !== null
    ? siteZone
    : Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** "4 Apr 2027, 2:30 am AEDT": an instant in `zone`, with the zone's name then. */
export function zoneTime(iso: string, zone: string): string {
  return new Intl.DateTimeFormat('en-AU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: zone,
    timeZoneName: 'short',
  }).format(new Date(iso));
}

/**
 * The instants at which the clocks of `zone` show `wall` ('YYYY-MM-DDTHH:mm'), the earlier
 * first: one as a rule, two in the hour that comes twice when summer time ends, none in the hour
 * that is skipped when it starts.
 */
export function instantsOf(wall: string, zone: string): number[] {
  const asUtc = Date.parse(`${wall}:00Z`);
  if (Number.isNaN(asUtc)) return [];
  const day = 24 * 60 * 60 * 1000;
  // The zone's offset a day before and a day after: around a change, the two there are.
  const candidates = [asUtc - day, asUtc + day].map((at) => {
    const shown = localWallClock(at, zone);
    return shown === null ? NaN : asUtc - (Date.parse(`${shown.stamp}:00Z`) - at);
  });
  return [...new Set(candidates)]
    .filter((at) => !Number.isNaN(at) && localWallClock(at, zone)?.stamp === wall)
    .sort((a, b) => a - b);
}

export interface ClosureTimes {
  /** Null: from the moment it is saved. */
  readonly startsAt: string | null;
  readonly endsAt: string;
}

export interface ClosureTimeFaults {
  readonly startsAt?: string;
  readonly endsAt?: string;
}

const SKIPPED = 'The clocks go forward over this time on that day. Choose another.';
const UNFINISHED = 'Finish the date and the time.';

/** A year that cannot be meant: "0026", "20261", "2206". Any other time gets the usual words. */
function yearFault(wall: string, nowYear: number): string | undefined {
  const typed = /^(\d+)-/.exec(wall)?.[1];
  return typed === undefined || (typed.length === 4 && Math.abs(Number(typed) - nowYear) <= 1)
    ? undefined
    : `Check the year: “${typed}” is typed here.`;
}

/**
 * The instants of the two fields, or what is wrong with them. `wall` is what a `datetime-local`
 * gave; `unfinished` stands for one filled in part, which such a field reports as empty: taking it
 * for "now" would close something at once that was meant for later. A time that comes twice is
 * taken so that the closure covers both.
 */
export function closureTimes(
  from: string,
  until: string,
  unfinished: string,
  zone: string,
  nowMs: number,
):
  | { readonly ok: true; readonly times: ClosureTimes }
  | { readonly ok: false; readonly faults: ClosureTimeFaults } {
  const starts = from === '' ? nowMs : instantsOf(from, zone)[0];
  const ends = instantsOf(until, zone).at(-1);
  const nowYear = Number(localWallClock(nowMs, zone)?.stamp.slice(0, 4));
  const startFault =
    from === unfinished
      ? UNFINISHED
      : (yearFault(from, nowYear) ?? (starts === undefined ? SKIPPED : undefined));
  const endFault =
    yearFault(until, nowYear) ??
    (until === ''
      ? 'Choose when it opens again.'
      : until === unfinished
        ? UNFINISHED
        : ends === undefined
          ? SKIPPED
          : ends <= nowMs
            ? 'Choose an end that is still to come.'
            : starts !== undefined && ends <= starts
              ? 'Choose an end after the start.'
              : undefined);
  if (
    starts === undefined ||
    ends === undefined ||
    startFault !== undefined ||
    endFault !== undefined
  ) {
    return {
      ok: false,
      faults: {
        ...(startFault === undefined ? {} : { startsAt: startFault }),
        ...(endFault === undefined ? {} : { endsAt: endFault }),
      },
    };
  }
  return {
    ok: true,
    times: {
      startsAt: from === '' ? null : new Date(starts).toISOString(),
      endsAt: new Date(ends).toISOString(),
    },
  };
}

// ------------------------------------------------------------------------------ what it does

/**
 * What closing `chosen` for `times` cuts off, together with every other closure of the same time
 * (`others`, the map's list), from the entrances and from `startRefs`: the question the server
 * asks before it takes the closure. What is in force now is the server's word (`state`), not this
 * browser's clock's, which may be wrong.
 */
export function effectOf(
  map: ClosureMap,
  chosen: readonly ClosureItem[],
  times: ClosureTimes,
  others: readonly WayfindingClosureDto[],
  startRefs: readonly string[],
): WayfindingClosureEffect | null {
  const { startsAt } = times;
  const ends = Date.parse(times.endsAt);
  const meanwhile = others.filter(
    (other) =>
      other.state !== 'ended' &&
      (other.state === 'current' || Date.parse(other.startsAt) < ends) &&
      (startsAt === null || Date.parse(other.endsAt) > Date.parse(startsAt)),
  );
  const refs = (layer: Layer) =>
    chosen.filter((item) => item.layer === layer).map(({ ref }) => ref);
  return wayfindingClosureEffect(map.graph, startRefs, {
    paths: [...refs('path'), ...meanwhile.flatMap((other) => other.pathRefs)],
    connectors: [...refs('connector'), ...meanwhile.flatMap((other) => other.connectorRefs)],
  });
}

/** Most places, and most starting places, one sentence names. */
const NAMED = 5;

/** One way of getting about, and what the closure does to it. */
export interface EffectLine {
  readonly harm: boolean;
  readonly text: string;
}

export const EFFECT_UNKNOWN =
  'What this cuts off cannot be worked out: the map shows no entrance, or it is too large. Look at the map and check that visitors can still get where they need to, and out again.';

/** What an effect means, one sentence for each way of getting about the map serves. */
export function effectLines(map: ClosureMap, effect: WayfindingClosureEffect): EffectLine[] {
  const name = new Map(
    map.map.places.features.map(({ properties }) => [properties.ref, properties.name]),
  );
  const some = (refs: readonly string[]): string => {
    const words = refs.slice(0, NAMED).map((ref) => name.get(ref) ?? ref);
    return refs.length > NAMED
      ? `${words.join(', ')} and ${String(refs.length - NAMED)} more`
      : listed(words);
  };
  return effect.losses.map(({ profile, served, cutOff, from, noWayOut, outBy }) => {
    const who = PROFILE_LABELS[profile];
    if (from.length === 0) {
      if (noWayOut.length > 0) {
        return {
          harm: true,
          text: `${who}: every place can still be reached, but nobody can get back out from ${String(noWayOut.length)} of them: ${some(noWayOut)}.`,
        };
      }
      if (outBy.length > 0) {
        return {
          harm: true,
          text: `${who}: every place can still be reached and has a way out, but not by every entrance. Up to ${plural(outBy[0]?.lost ?? 0, 'place')} have no way back to ${some(outBy.map(({ exit }) => exit))}.`,
        };
      }
      return { harm: false, text: `${who}: ${reaches(served)} can still be reached and left.` };
    }
    const out =
      noWayOut.length === 0
        ? ''
        : noWayOut.join('\n') === cutOff.join('\n')
          ? ' Nobody there can get back out.'
          : ` Nobody can get back out from ${plural(noWayOut.length, 'place')}: ${some(noWayOut)}.`;
    if (cutOff.length === 0) {
      const most = from[0]?.lost ?? 0;
      return {
        harm: true,
        text: `${who}: every place can still be reached from somewhere, but not from everywhere. Up to ${plural(most, 'place')} can no longer be reached from ${some(from.map(({ start }) => start))}.${out}`,
      };
    }
    return {
      harm: true,
      text: `${who}: ${String(cutOff.length)} of ${plural(served, 'place')} can no longer be reached: ${some(cutOff)}.${out}`,
    };
  });
}

const reaches = (served: number): string =>
  served === 1 ? 'the 1 place' : `all ${String(served)} places`;

/** Where the effect was asked from. */
export const effectBasis = (effect: WayfindingClosureEffect): string =>
  `Worked out from ${plural(effect.starts.length, 'starting place')}: the entrances and gates, and where your screens stand and your links start. The way out is an entrance or a gate. Anything else closed at that time is counted too.`;

// ------------------------------------------------------------------------------- the picture

/** A level drawn flat in a box of its own units, north up: shapes as SVG path data. */
export interface LevelPicture {
  readonly width: number;
  readonly height: number;
  readonly floor: readonly string[];
  readonly rooms: readonly string[];
  /** Every path; `key` null for one that cannot be closed. */
  readonly paths: readonly { readonly key: string | null; readonly d: string }[];
  readonly connectors: readonly { readonly key: string; readonly x: number; readonly y: number }[];
  readonly places: readonly { readonly name: string; readonly x: number; readonly y: number }[];
}

const BOX = { width: 600, height: 400, margin: 16 } as const;

/** The public part of one level as a picture to choose on. */
export function levelPicture({ map }: ClosureMap, level: string): LevelPicture {
  const on = <T extends { readonly properties: { readonly level: string } }>(
    features: readonly T[],
  ) => features.filter((feature) => feature.properties.level === level);
  const floor = map.levels.features.filter((feature) => feature.properties.ref === level);
  const paths = on(map.paths.features);
  const places = on(map.places.features);
  const connectors = map.connectors.features.flatMap(({ geometry, properties }) => {
    const at = geometry.coordinates[properties.levels.indexOf(level)];
    return at === undefined ? [] : [{ key: itemKey('connector', properties.ref), at }];
  });
  const points = [
    ...floor.flatMap((feature) => feature.geometry.coordinates.flat()),
    ...paths.flatMap((feature) => feature.geometry.coordinates),
    ...places.map((feature) => feature.geometry.coordinates),
    ...connectors.map(({ at }) => at),
  ];
  let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lon, lat] of points) {
    west = Math.min(west, lon);
    east = Math.max(east, lon);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  const narrow = Math.cos((((south + north) / 2) * Math.PI) / 180);
  const scale = Math.min(
    (BOX.width - 2 * BOX.margin) / Math.max((east - west) * narrow, 1e-9),
    (BOX.height - 2 * BOX.margin) / Math.max(north - south, 1e-9),
  );
  const round = (n: number) => Math.round(n * 10) / 10;
  const x = (lon: number) => round(BOX.margin + (lon - west) * narrow * scale);
  const y = (lat: number) => round(BOX.margin + (north - lat) * scale);
  const line = (at: readonly Point[]) =>
    `M${at.map(([lon, lat]) => `${String(x(lon))} ${String(y(lat))}`).join('L')}`;
  const shape = (rings: readonly (readonly Point[])[]) =>
    rings.map((ring) => `${line(ring)}Z`).join('');
  return {
    width: round(2 * BOX.margin + (east - west) * narrow * scale),
    height: round(2 * BOX.margin + (north - south) * scale),
    floor: floor.map((feature) => shape(feature.geometry.coordinates)),
    rooms: on(map.areas.features).map((feature) => shape(feature.geometry.coordinates)),
    paths: paths.map(({ geometry, properties }) => ({
      key: properties.ref === null ? null : itemKey('path', properties.ref),
      d: line(geometry.coordinates),
    })),
    connectors: connectors.map(({ key, at }) => ({ key, x: x(at[0]), y: y(at[1]) })),
    places: places.map(({ geometry, properties }) => ({
      name: properties.name,
      x: x(geometry.coordinates[0]),
      y: y(geometry.coordinates[1]),
    })),
  };
}
