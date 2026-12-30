/**
 * Closures of a wayfinding map as a member chooses and reads them (docs/wayfinding-plan.md
 * sections 6.2 and 9, step 5.2): what can be closed, in words; when, in the site's time zone; and
 * what it cuts off, asked of the same route finder the server asks. Pure functions, no DOM.
 */
import {
  isWayfindingEmergencyKind,
  localWallClock,
  wayfindingRefKey,
  type WayfindingClosureDto,
  type WayfindingClosureReason,
  type WayfindingConnectorKind,
  type WayfindingCoordinate,
} from '@tinnox/contracts';
import {
  buildWayfindingGraphV2,
  deriveWayfindingPublicMap,
  wayfindingClosureEffect,
  wayfindingSameWays,
  type CheckedWayfindingMap,
  type WayfindingClosureEffect,
  type WayfindingGraphV2,
} from '@tinnox/domain';
import { READ_ONLY_SO, SCREENS_ON_HOLD } from './guidance.ts';
import { countLabel } from './listView.ts';
import {
  emergencyMark,
  passedCheck,
  placeLabeller,
  PROFILE_LABELS,
  publicPlaces,
} from './wayfinding.ts';

// ------------------------------------------------------------------------------------ words

export const CLOSURE_REASON_LABELS: { readonly [R in WayfindingClosureReason]: string } = {
  works: 'Works',
  cleaning: 'Cleaning',
  event: 'An event',
  hazard: 'A hazard',
  lift_out_of_service: 'A lift out of service',
};

/** What a closure reaches (plan step 5.2); what it does not is closureScreensNote of lib/guidance.ts. */
export const CLOSURE_PHONES_NOTE =
  'A phone that opens the map is routed around what is closed. A phone that already has the map open learns of it when the map is opened again.';
/**
 * Comes before what a screen goes on showing of a map with no published version, in this file and
 * in the dialogs that end closures: the hold first, while the organisation's screens are on hold.
 */
export const beforeScreens = (held: boolean): string => (held ? `${SCREENS_ON_HOLD} ` : '');

/**
 * Why a member who may close cannot now: the organisation's wayfinding is switched off, or
 * nothing is published. Facts, for a member who holds `map.write`. Read-only is no reason: a
 * closure is added whatever the licence (Michael, 24 December 2026).
 */
export const closingNotPossible = (switchedOn: boolean, held: boolean): string =>
  !switchedOn
    ? 'Nothing can be closed while wayfinding is switched off. What is closed can still be ended.'
    : `Nothing can be closed until a version is published. ${beforeScreens(held)}If a screen still shows this map, put a sign where the way is closed and give the screen other content.`;

/** On the card of a read-only organisation, for a member who holds `map.write`. */
export const CLOSURES_WHILE_READ_ONLY =
  'This organisation is read-only, and a path, a lift or a door that cannot be used can still be closed here.';

/** Under the picker, for paths the map file gave no reference: only a new import can name them. */
export const pathsNotOffered = (count: number): string =>
  `${countLabel(count, 'path')} of this map ${count === 1 ? 'has' : 'have'} no reference in the map file, so ${count === 1 ? 'it' : 'they'} cannot be closed here. Give the paths a “ref” in the file and import it again.`;

/** "A; B; C and 2 more": the first `named` of what a closure closes, and how many more. */
export const closureLinesNamed = (lines: readonly string[], named: number): string =>
  `${lines.slice(0, named).join('; ')}${lines.length > named ? ` and ${String(lines.length - named)} more` : ''}`;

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
  const shown = passedCheck(deriveWayfindingPublicMap(passedCheck(value).checked));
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
        ? [
            countLabel(
              closure.connectorRefs.length,
              'lift, stairs or door',
              'lifts, stairs or doors',
            ),
          ]
        : []),
      ...(closure.pathRefs.length > 0 ? [countLabel(closure.pathRefs.length, 'path')] : []),
    ];
  }
  const names = new Map(map.items.map((item) => [item.key, item.name]));
  const found = closureKeys(closure).flatMap((key) => names.get(key) ?? []);
  const gone = closureKeys(closure).length - found.length;
  return gone === 0 ? found : [...found, `${String(gone)} no longer on the published map`];
}

/** Whether the published map (`map`) has none of what a closure names: it closes nothing there. */
export function closesNothing(closure: ClosedRefs, map: ClosureMap): boolean {
  const onMap = new Set(map.items.map((item) => item.key));
  return !closureKeys(closure).some((key) => onMap.has(key));
}

/**
 * Said on a map's page while closures stand and no version is published: a fact, for every member.
 */
export const closuresWhileUnpublished = (held: boolean): string =>
  `No version of this map is published, so nothing is closed on phones now. ${beforeScreens(held)}A screen that still shows this map may go on leading people round what is closed. A closure applies again once a version with the ways it names is published.`;

/** What stands on a map about to be deleted: its closures, and the screens that may show it. */
export interface StandingAtDelete {
  readonly current: number;
  readonly coming: number;
  readonly screens: readonly string[];
}

/**
 * What the delete dialog says of them (Q8 of docs/wayfinding-kiosk-closures-design.md): nobody can
 * end a closure of a deleted map, and one that has not started never does. Nothing with no closure
 * or no screen. `readOnly` is `useReadOnlyOrganisation()`: no screen can be given anything then.
 */
export function closuresAtDelete(
  { current, coming, screens }: StandingAtDelete,
  readOnly: boolean,
): string[] {
  if (current + coming === 0 || screens.length === 0) return [];
  const one = screens.length === 1;
  const are = (count: number) => (count === 1 ? 'is' : 'are');
  const screen = one ? 'The screen' : 'A screen';
  const named = one ? 'this screen' : 'these screens';
  return [
    `${
      current === 0
        ? `${countLabel(coming, 'closure')} ${are(coming)} to come, and will not start once the map is deleted. ${screen} may go on sending people that way`
        : `${countLabel(current, 'closure')} ${are(current)} in force${coming === 0 ? '' : ` and ${String(coming)} ${are(coming)} to come`}. ${screen} may go on leading people round what is closed now, or still send people there`
    }, and nobody can change that after the deletion. ${
      readOnly
        ? `${READ_ONLY_SO} ${named} cannot be given other content until the licence is renewed.`
        : `Give ${named} other content.`
    }`,
    // Last: many names must not push what they are named for out of view.
    `${one ? 'This screen was' : 'These screens were'} given this map: ${screens.join(', ')}.`,
  ];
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

/**
 * What other closures in force now close of `closure` too, so that ending it opens nothing; or,
 * asked for those to `'coming'`, what the planned ones close of it later.
 */
export function stillClosed(
  closure: WayfindingClosureDto,
  closures: readonly WayfindingClosureDto[],
  state: 'current' | 'coming' = 'current',
): { readonly refs: ClosedRefs; readonly closure: WayfindingClosureDto }[] {
  const own = new Set(closureKeys(closure));
  const shared = (layer: Layer, refs: readonly string[]) =>
    refs.filter((ref) => own.has(itemKey(layer, ref)));
  return closures.flatMap((other) => {
    if (other.id === closure.id || other.state !== state) return [];
    const refs = {
      pathRefs: shared('path', other.pathRefs),
      connectorRefs: shared('connector', other.connectorRefs),
    };
    return refs.pathRefs.length + refs.connectorRefs.length === 0 ? [] : [{ refs, closure: other }];
  });
}

/** What a publish does to one closure in force or to come. */
export interface ClosureAtPublish {
  readonly closure: WayfindingClosureDto;
  /** What it closes that the version lacks: visitors would be sent that way again. */
  readonly lacks: readonly string[];
  /** What neither map has, as a count: visitors already go that way, and nothing changes. */
  readonly gone: readonly string[];
  /** What the version draws differently, or what cannot be compared: a part of it may open. */
  readonly differs: readonly string[];
  /** What the version has and visitors' map now lacks: closed again from the publish. */
  readonly returns: readonly string[];
  /** What stays closed as it is. */
  readonly stays: readonly string[];
}

/**
 * What publishing `next` does to each closure in force and to come, against what visitors see
 * `now` (null while nothing is published, or while that is not known: nothing can be compared).
 * The server decides by the same comparison (`wayfindingSameWays`), and refuses the publish until
 * the member accepts each closure that lacks, differs or returns in anything, or names something
 * neither map has.
 */
export function closuresAtPublish(
  closures: readonly WayfindingClosureDto[],
  next: ClosureMap,
  now: ClosureMap | null,
): ClosureAtPublish[] {
  const same = wayfindingSameWays(next.map, now?.map ?? null);
  const unchanged = new Set([
    ...same.paths.map((ref) => itemKey('path', ref)),
    ...same.connectors.map((ref) => itemKey('connector', ref)),
  ]);
  const nextNames = new Map(next.items.map((item) => [item.key, item.name]));
  const nowNames = new Map(now?.items.map((item) => [item.key, item.name]));
  return closures
    .filter(({ state }) => state !== 'ended')
    .map((closure) => {
      const refsOf = (kept: (key: string) => boolean): ClosedRefs => ({
        pathRefs: closure.pathRefs.filter((ref) => kept(itemKey('path', ref))),
        connectorRefs: closure.connectorRefs.filter((ref) => kept(itemKey('connector', ref))),
      });
      return {
        closure,
        lacks: closureLines(
          refsOf((key) => !nextNames.has(key) && (now === null || nowNames.has(key))),
          now,
        ),
        gone:
          now === null
            ? []
            : closureLines(
                refsOf((key) => !nextNames.has(key) && !nowNames.has(key)),
                null,
              ),
        differs: closureKeys(closure).flatMap((key) => {
          const [name, before] = [nextNames.get(key), nowNames.get(key)];
          if (name === undefined || unchanged.has(key)) return [];
          if (now !== null && before === undefined) return [];
          return [before === undefined || before === name ? name : `${before}, now ${name}`];
        }),
        returns:
          now === null
            ? []
            : closureLines(
                refsOf((key) => nextNames.has(key) && !nowNames.has(key)),
                next,
              ),
        stays: closureLines(
          refsOf((key) => unchanged.has(key)),
          next,
        ),
      };
    });
}

/** Whether this version changes what it closes: something opens, may open, or closes again. */
export const changesAtPublish = ({ lacks, differs, returns }: ClosureAtPublish): boolean =>
  lacks.length + differs.length + returns.length > 0;

/**
 * Whether the member must accept it, as the server asks: it will not close what it closes now, or
 * it names something neither map has.
 */
export const opensAtPublish = (effect: ClosureAtPublish): boolean =>
  changesAtPublish(effect) || effect.gone.length > 0;

/**
 * What the closures in force and to come cut off on the version about to be published, taken as
 * if all were in force at once, from the entrances and from `startRefs`: 'nothing' when none of
 * them closes anything the version has, null when it cannot be worked out. A closure was judged
 * on the map of its day; on another map it may be the last way to a place (the lift it left open
 * is gone). The dialog says this before the confirmation; the server does not refuse it.
 */
export function standingEffect(
  next: ClosureMap,
  closures: readonly WayfindingClosureDto[],
  startRefs: readonly string[],
): WayfindingClosureEffect | null | 'nothing' {
  const open = closures.filter(({ state }) => state !== 'ended');
  const has = new Set(next.items.map((item) => item.key));
  if (!open.flatMap(closureKeys).some((key) => has.has(key))) return 'nothing';
  return wayfindingClosureEffect(next.graph, startRefs, {
    paths: open.flatMap((closure) => closure.pathRefs),
    connectors: open.flatMap((closure) => closure.connectorRefs),
  });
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

/** Most places, after every emergency place, and most starting places one sentence names. */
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
  const places = publicPlaces(map.map);
  const labelOf = placeLabeller(places);
  const emergency = new Map(
    places
      .filter(({ kind }) => isWayfindingEmergencyKind(kind))
      .map((place) => [place.ref, `${labelOf(place)}${emergencyMark(place.kind)}`]),
  );
  // Every emergency place comes first, by level and name, and is never in "and N more".
  const somePlaces = (refs: readonly string[]): string => {
    const lost = new Set(refs);
    const first = [...emergency].flatMap(([ref, label]) => (lost.has(ref) ? [label] : []));
    if (first.length === 0) return some(refs);
    const others = refs.filter((ref) => !emergency.has(ref)).map((ref) => name.get(ref) ?? ref);
    return closureLinesNamed([...first, ...others], first.length + NAMED);
  };
  return effect.losses.map(({ profile, served, cutOff, from, noWayOut, outBy }) => {
    const safe = PROFILE_LABELS[profile];
    // Vehicles are asked about at every height: what one of them loses, a lower one may keep.
    const who = profile === 'vehicle' ? `${safe}, a taller one at least` : safe;
    if (from.length === 0) {
      if (noWayOut.length > 0) {
        return {
          harm: true,
          text: `${who}: every place can still be reached, but nobody can get back out from ${String(noWayOut.length)} of them: ${somePlaces(noWayOut)}.`,
        };
      }
      if (outBy.length > 0) {
        return {
          harm: true,
          text: `${who}: every place can still be reached and has a way out, but not by every entrance. Up to ${countLabel(outBy[0]?.lost ?? 0, 'place')} have no way back to ${some(outBy.map(({ exit }) => exit))}.`,
        };
      }
      return { harm: false, text: `${safe}: ${reaches(served)} can still be reached and left.` };
    }
    const out =
      noWayOut.length === 0
        ? ''
        : noWayOut.join('\n') === cutOff.join('\n')
          ? ' Nobody there can get back out.'
          : ` Nobody can get back out from ${countLabel(noWayOut.length, 'place')}: ${somePlaces(noWayOut)}.`;
    if (cutOff.length === 0) {
      const most = from[0]?.lost ?? 0;
      return {
        harm: true,
        text: `${who}: every place can still be reached from somewhere, but not from everywhere. Up to ${countLabel(most, 'place')} can no longer be reached from ${some(from.map(({ start }) => start))}.${out}`,
      };
    }
    return {
      harm: true,
      text: `${who}: ${String(cutOff.length)} of ${countLabel(served, 'place')} can no longer be reached: ${somePlaces(cutOff)}.${out}`,
    };
  });
}

const reaches = (served: number): string =>
  served === 1 ? 'the 1 place' : `all ${String(served)} places`;

/** Where the effect was asked from. */
export const effectBasis = (effect: WayfindingClosureEffect): string =>
  `Worked out from ${countLabel(effect.starts.length, 'starting place')}: the entrances and gates, and where your screens stand and your links start. The way out is an entrance or a gate. Anything else closed at that time is counted too.`;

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
