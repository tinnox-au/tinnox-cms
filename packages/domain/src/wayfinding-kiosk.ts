import {
  isWayfindingEmergencyKind,
  WAYFINDING_KIOSK_KEY_ROWS,
  WAYFINDING_KIOSK_MAX_MATCHES,
  WAYFINDING_KIOSK_MAX_TYPED,
  WAYFINDING_KIOSK_WARNING_SECONDS,
  WAYFINDING_V2_CATEGORIES,
  WayfindingCodeAddressSchema,
  WayfindingKioskActionSchema,
  wayfindingEmergencyLabel,
  wayfindingRefKey,
  WayfindingRefSchema,
  type WayfindingKioskAction,
  type WayfindingKioskFindView,
  type WayfindingKioskGroup,
  type WayfindingKioskGroupRow,
  type WayfindingKioskList,
  type WayfindingKioskPart,
  type WayfindingKioskPlaceRow,
  type WayfindingKioskRouteView,
  type WayfindingKioskView,
  type WayfindingNearestKind,
  type WayfindingScreenFailure,
  type WayfindingScreenRoute,
  type WayfindingScreenView,
} from '@tinnox/contracts';
import {
  describeWayfindingRouteV2,
  wayfindingSpokenDistanceV2,
} from './wayfinding-directions-v2.ts';
import { wayfindingEmergencyPlaces } from './wayfinding-emergency.ts';
import { placeOrder, wayfindingLandmarks } from './wayfinding-near.ts';
import type { WayfindingProfileV2 } from './wayfinding-route-v2.ts';
import {
  closedWayfindingScreen,
  readyWayfindingScreen,
  WAYFINDING_SCREEN_KIND_ORDER,
  wayfindingMinutes,
  wayfindingScreenRoute,
  wayfindingScreenWay,
  wayfindingWayIsClosed,
  wayfindingWayParts,
  type ReadyWayfindingScreen,
  type WayfindingHeardClosures,
  type WayfindingScreenSettingsV2,
  type WayfindingScreenWayParts,
} from './wayfinding-screen-v2.ts';
import { normaliseWayfindingSearch, wayfindingPlaceSearch } from './wayfinding-search.ts';

// One visitor's session on a touch kiosk (CMS-118; docs/wayfinding-kiosk-design.md sections 3 to
// 5, 8.6 and 11.2): every rule of it, as a state machine with no clock, no browser and nothing it
// could send anything with. The player's driver holds the state, hands in events with their time
// and gives the view to the drawing.
//
// What the visitor typed or chose is in the state and nowhere else. `rest` is the one state with
// nothing of a visitor in it, and every ending returns that very object, so an ending cannot
// forget a field. No error thrown here carries text of the visitor's or of the map's, and what is
// thrown further in is caught here and dropped (section 8.8).
//
// An action is judged against the state it is given: a place that is not in the list, a level the
// route does not cross, a key when the box is full change nothing.

/** The longest a session goes on with no touch on a control, whatever else was touched (5.2). */
export const WAYFINDING_KIOSK_CAP_MS = 10 * 60_000;
const WARNING_MS = WAYFINDING_KIOSK_WARNING_SECONDS * 1000;
/** "Clear" is offered from this many letters. */
const CLEAR_FROM = 5;
/** The fewest rows of a list the drawing shows on a page (section 7.6): what bounds its pages. */
const ROWS_ON_A_PAGE = 3;
/** Both times are said when avoiding steps takes this many minutes longer (section 3.4). */
const LONGER_MINUTES = 2;
/** The deep-link contract's limit (docs/wayfinding-deep-links.md). */
const MAX_ADDRESS_LENGTH = 1024;

/** A screen's settings, and the idle time after which it asks whether anyone is there. */
export interface WayfindingKioskSettingsV2 extends WayfindingScreenSettingsV2 {
  readonly idleSeconds: number;
}

/** A place a visitor can ask to go to. */
interface Destination {
  readonly ref: string;
  readonly name: string;
  readonly code: string | null;
  readonly kind: string;
  readonly levelRef: string;
  readonly row: WayfindingKioskPlaceRow;
}

/** One way to the destination, as the screen shows it. */
interface Way extends WayfindingScreenWayParts {
  /** A phone must be asked for a way without steps (`code`), on foot too: `moved` renews it. */
  readonly stepFree: boolean;
  readonly minutes: number;
  readonly metres: number;
  readonly line: WayfindingScreenRoute;
  readonly levels: readonly {
    readonly ref: string;
    readonly name: string;
    readonly shortName: string;
    readonly steps: readonly (readonly WayfindingKioskPart[])[];
  }[];
}

/** The letters and the list of Find, kept under Route for "Back". */
interface Finding {
  readonly typed: string;
  /** The group whose places are listed; the box is then empty. */
  readonly group: WayfindingKioskGroup | null;
  readonly list: WayfindingKioskList;
  readonly page: number;
}

interface Routing {
  readonly to: WayfindingKioskRouteView['to'];
  /** Where avoiding steps goes: `to`, or another when the nearest of a kind was asked for. */
  readonly stepFreeTo: WayfindingKioskRouteView['to'];
  readonly walk: Way | null;
  readonly stepFree: Way | null;
  readonly avoidSteps: boolean;
  /** The kind whose nearest was asked for; null for a place chosen by its name. */
  readonly nearest: WayfindingNearestKind | null;
  /**
   * A new choice would lead to another place, and no `closed` says why: that one is the nearest
   * again, or this one is, by a longer way than to the other.
   */
  readonly nearestWaits: boolean;
  /** "Avoid steps" is on, and a new choice would lead to the place shown by a quicker way. */
  readonly quickerWaits: boolean;
  /** None of that kind was found, on foot or without steps, and not every one was asked for. */
  readonly unsure: boolean;
  readonly stepFreeUnsure: boolean;
  /** Something on the way shown before was closed, and this one took its place. */
  readonly changed: boolean;
  readonly level: string;
  readonly page: number;
}

/**
 * A session's state: plain, frozen data. A caller holds it and hands it back, and tells only
 * whether it is the kiosk's `rest`; the fields are the engine's own.
 */
export type WayfindingKioskState =
  | { readonly screen: 'rest' }
  | {
      readonly screen: 'open';
      readonly find: Finding;
      /** The destination and the ways to it; null on Find. */
      readonly route: Routing | null;
      /** The last touch of any kind, and the last on a control. */
      readonly touchedAtMs: number;
      readonly controlAtMs: number;
      /** "Are you still there?": when it came up and the seconds it has left; or null. */
      readonly warning: { readonly sinceMs: number; readonly secondsLeft: number } | null;
    };
type Open = Extract<WayfindingKioskState, { screen: 'open' }>;

/** `atMs` is a clock the wall clock cannot move. */
export type WayfindingKioskEvent =
  /** A finished touch on a control. */
  | { readonly kind: 'act'; readonly action: WayfindingKioskAction; readonly atMs: number }
  /** A touch that hit no control. */
  | { readonly kind: 'touch'; readonly atMs: number }
  /** Time passing. */
  | { readonly kind: 'tick'; readonly atMs: number }
  /** An ending from outside: an emergency message, a change of content, the page hidden. */
  | { readonly kind: 'end' };

export interface WayfindingKiosk {
  /** The resting view: what `prepareWayfindingScreenV2` gives. */
  readonly screen: WayfindingScreenView;
  /** The one state with nothing of a visitor in it. */
  readonly rest: WayfindingKioskState;
  /**
   * The next state. Never throws. An event that does not fit the state changes nothing; a fault
   * inside returns `rest` and calls `onFault`, which is told nothing of it.
   */
  step(
    state: WayfindingKioskState,
    event: WayfindingKioskEvent,
    onFault?: () => void,
  ): WayfindingKioskState;
  /** What to draw for a state. Pure. */
  view(state: WayfindingKioskState): WayfindingKioskView;
  /**
   * The kiosk of the same map round what is closed now, whatever was closed before, and the state
   * the visit goes on in: the very `state` when a visitor sees no change (but for a closed way
   * that looks like the new one), and this very kiosk when the same is closed. This kiosk stays as
   * it is, and takes no state of the other's. Null when it cannot be worked out, a list that is
   * none or not there and a map that an answer lacks included: the caller then keeps this kiosk.
   * Never throws.
   */
  withClosures(
    state: WayfindingKioskState,
    closed: WayfindingHeardClosures,
  ): { readonly kiosk: WayfindingKiosk; readonly state: WayfindingKioskState } | null;
  /** Whether it names something this map does not have, of lists that `withClosures` could use. */
  lacks(closed: WayfindingHeardClosures): boolean;
}

export type WayfindingKioskResult =
  | { readonly ok: true; readonly kiosk: WayfindingKiosk }
  | { readonly ok: false; readonly reason: WayfindingScreenFailure };

/**
 * The address a route's code says (section 8.6), and the one the phone page shares and the portal
 * makes for a room: the link's own address, the start, the destination and at most the step-free
 * choice. A start or a destination that is null has no key. Null when any part is not of its
 * form, so an address can never name another host or carry another key.
 */
export function wayfindingRouteAddress(
  link: string | null,
  from: string | null,
  to: string | null,
  stepFree: boolean,
): string | null {
  if (!WayfindingCodeAddressSchema.safeParse(link).success) return null;
  const fits = (ref: string | null) => ref === null || WayfindingRefSchema.safeParse(ref).success;
  if (!fits(from) || !fits(to)) return null;
  const start = from === null ? '' : `&from=${from}`;
  const destination = to === null ? '' : `&to=${to}`;
  const address = `${String(link)}${start}${destination}${stepFree ? '&step-free=1' : ''}`;
  return address.length <= MAX_ADDRESS_LENGTH ? address : null;
}

const WALK: WayfindingProfileV2 = { kind: 'walk' };
const STEP_FREE: WayfindingProfileV2 = { kind: 'step_free' };

/** Freezes plain data made here, all of it; what is frozen already was frozen whole. */
function frozen<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(frozen);
  }
  return value;
}

const REST: WayfindingKioskState = frozen({ screen: 'rest' });

const keysOf = (full: boolean): WayfindingKioskFindView['keys'] =>
  frozen(
    WAYFINDING_KIOSK_KEY_ROWS.map((row) =>
      row.map((key) => ({ key, action: full ? null : ({ kind: 'key', key } as const) })),
    ),
  );
const KEYS = keysOf(false);
const KEYS_FULL = keysOf(true);

const sameGroup = (a: WayfindingKioskGroup, b: WayfindingKioskGroup): boolean =>
  a.by === 'category'
    ? b.by === 'category' && a.category === b.category
    : a.by === 'kind'
      ? b.by === 'kind' && a.kind === b.kind
      : b.by === 'emergency';

const goalOf = ({ ref, row, levelRef }: Destination): WayfindingKioskRouteView['to'] => ({
  ref,
  name: row.name,
  level: row.level,
  levelRef,
});

/** Every named place a visitor can ask to go to, by name: all but the kiosks and `here` (4.3). */
function destinationsOf({ map, view }: ReadyWayfindingScreen): readonly (Destination & {
  readonly group: WayfindingKioskGroup | null;
})[] {
  const levels = new Map(
    map.levels.features.map(({ properties }) => [
      wayfindingRefKey(properties.ref),
      properties.name,
    ]),
  );
  const here = wayfindingRefKey(view.here.ref);
  const places = map.places.features.map(({ properties, geometry }) => ({
    ref: properties.ref,
    name: properties.name,
    kind: properties.kind,
    code: properties.code,
    category: properties.category,
    levelRef: properties.level,
    levelLabel: levels.get(wayfindingRefKey(properties.level)) ?? properties.level,
    lon: geometry.coordinates[0],
    lat: geometry.coordinates[1],
  }));
  const listed = (place: (typeof places)[number]) =>
    place.kind !== 'kiosk' && wayfindingRefKey(place.ref) !== here;
  const landmarks = wayfindingLandmarks(places, (place) => {
    if (!listed(place)) return null;
    const what = wayfindingEmergencyLabel(place);
    return what === null ? place.levelLabel : `${what} · ${place.levelLabel}`;
  });
  return places
    .filter(listed)
    .map((place) => {
      const landmark = landmarks.get(place.ref);
      return {
        ref: place.ref,
        name: place.name,
        code: place.code,
        kind: place.kind,
        levelRef: place.levelRef,
        group: isWayfindingEmergencyKind(place.kind)
          ? ({ by: 'emergency' } as const)
          : place.category !== undefined
            ? ({ by: 'category', category: place.category } as const)
            : WAYFINDING_SCREEN_KIND_ORDER.includes(place.kind)
              ? ({ by: 'kind', kind: place.kind } as const)
              : null,
        row: {
          name: { map: place.name },
          level: { map: place.levelLabel },
          ...(landmark === undefined ? {} : { landmark: { map: landmark } }),
          action: { kind: 'place', ref: place.ref } as const,
        },
      };
    })
    .sort(placeOrder);
}

/**
 * A map checked and made ready for a kiosk, or why it cannot be shown. `document` is a map's
 * public document, as for `prepareWayfindingScreenV2`, whose result is the kiosk's `screen`.
 * Never throws.
 */
export function prepareWayfindingKioskV2(
  document: unknown,
  settings: WayfindingKioskSettingsV2,
): WayfindingKioskResult {
  const screen = readyWayfindingScreen(document, settings);
  if (!screen.ok) return screen;
  try {
    return { ok: true, kiosk: kioskOf(screen.ready, settings) };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

function kioskOf(
  ready: ReadyWayfindingScreen,
  settings: WayfindingKioskSettingsV2,
): WayfindingKiosk {
  // `ready` is the map with nothing closed; `around`, below, is the same map round what is.
  const { view: screen, graph, frame } = ready;
  const idleMs = settings.idleSeconds * 1000;
  const destinations = destinationsOf(ready);
  const search = wayfindingPlaceSearch(destinations, { joined: true });

  // The directory's groups in the directory's order, each with its places' rows (section 4.4).
  const wanted = settings.categories.length === 0 ? WAYFINDING_V2_CATEGORIES : settings.categories;
  const order: readonly WayfindingKioskGroup[] = [
    { by: 'emergency' },
    ...WAYFINDING_V2_CATEGORIES.filter((category) => wanted.includes(category)).map(
      (category) => ({ by: 'category', category }) as const,
    ),
    ...WAYFINDING_SCREEN_KIND_ORDER.map((kind) => ({ by: 'kind', kind }) as const),
  ];
  const groups = frozen(
    order.flatMap((group) => {
      const listed =
        group.by === 'emergency' ? wayfindingEmergencyPlaces(destinations) : destinations;
      const rows = listed.flatMap((place) =>
        place.group !== null && sameGroup(place.group, group) ? [place.row] : [],
      );
      return rows.length === 0 ? [] : [{ group, rows }];
    }),
  );
  const groupRows = frozen(
    groups.map(({ group, rows }): WayfindingKioskGroupRow => ({
      group,
      count: rows.length,
      action: { kind: 'group', group },
    })),
  );

  const nearest = frozen(
    ready.nearest.map(({ kind, ref, cut }) => ({
      kind,
      action: destinations.find((place) => place.ref === ref)?.row.action ?? null,
      ...(cut ? { unsure: true as const } : {}),
    })),
  );

  /** Find with these letters, or with this group open: never both. */
  const finding = (typed: string, group: WayfindingKioskGroup | null = null): Finding => {
    if (group !== null) {
      const rows = groups.find((entry) => sameGroup(entry.group, group))?.rows ?? [];
      return { typed: '', group, page: 0, list: { of: 'places', group, more: false, rows } };
    }
    const { matches, total } = search(typed, WAYFINDING_KIOSK_MAX_MATCHES);
    const noMatch = normaliseWayfindingSearch(typed) !== '';
    return {
      typed,
      group: null,
      page: 0,
      list:
        total === 0
          ? {
              of: 'groups',
              noMatch,
              ...(noMatch || nearest.length === 0 ? {} : { nearest }),
              rows: groupRows,
            }
          : {
              of: 'places',
              group: null,
              more: total > matches.length,
              rows: matches.map((place) => place.row),
            },
    };
  };

  const wayTo = (
    around: ReadyWayfindingScreen,
    ref: string,
    profile: WayfindingProfileV2,
  ): Way | null => {
    const way = wayfindingScreenWay(graph, screen.here.ref, ref, profile, around.closures);
    if (way === null) return null;
    const route = way.route();
    const steps = describeWayfindingRouteV2(route, graph);
    const levels = new Map(route.legs.map(({ level }) => [level.ref, level]));
    return {
      stepFree: route.profile === 'step_free',
      minutes: wayfindingMinutes(route.timeS),
      metres: wayfindingSpokenDistanceV2(route.lengthM).metres,
      line: wayfindingScreenRoute(route, frame),
      levels: [...levels.values()].map((level) => ({
        ref: level.ref,
        name: level.name,
        shortName: level.shortName,
        steps: steps
          .filter((step) => step.level.ref === level.ref)
          .map((step) =>
            step.parts.map((part) =>
              part.kind === 'text' ? { own: part.text } : { map: part.name },
            ),
          ),
      })),
      ...wayfindingWayParts(route),
    };
  };

  const goalAt = (ref: string | null | undefined): WayfindingKioskRouteView['to'] | null => {
    const place = destinations.find((each) => each.ref === ref);
    return place === undefined ? null : goalOf(place);
  };

  const shownWay = (route: Routing): Way | null => (route.avoidSteps ? route.stepFree : route.walk);
  const shownGoal = (route: Routing) => (route.avoidSteps ? route.stepFreeTo : route.to);
  const shownLevel = (route: Routing) =>
    shownWay(route)?.levels.find((level) => level.ref === route.level);

  /** The way shown from its beginning: the level the kiosk stands on, its first steps. */
  const fromStart = (route: Omit<Routing, 'level' | 'page'>): Routing => ({
    ...route,
    level: (route.avoidSteps ? route.stepFree : route.walk)?.levels[0]?.ref ?? '',
    page: 0,
  });

  /** The nearest of a kind with nothing closed: what "nearest" means, whatever is closed. */
  const firstOf = (kind: WayfindingNearestKind | null) =>
    ready.nearest.find((each) => each.kind === kind);

  /**
   * The ways now to what was asked for, from their beginning. To a place chosen by its name: that
   * one. To the nearest of a kind: the nearest now, and where none can be reached the one that is
   * the nearest with nothing closed, so that its name can be said.
   */
  const routing = (
    around: ReadyWayfindingScreen,
    { to: chosen, nearest: kind }: Pick<Routing, 'to' | 'nearest'>,
    avoidSteps: boolean,
  ): Routing => {
    const first = firstOf(kind);
    const next = around.nearest.find((each) => each.kind === kind);
    const to = goalAt(next?.ref ?? first?.ref) ?? chosen;
    const firstStepFree = next?.ref === null ? null : first?.stepFreeRef;
    const stepFreeTo = goalAt(next?.stepFreeRef ?? firstStepFree) ?? to;
    return fromStart({
      to,
      stepFreeTo,
      walk: wayTo(around, to.ref, WALK),
      stepFree: wayTo(around, stepFreeTo.ref, STEP_FREE),
      avoidSteps,
      nearest: kind,
      nearestWaits: false,
      quickerWaits: false,
      unsure: next?.cut === true,
      stepFreeUnsure: next?.stepFreeCut === true,
      changed: false,
    });
  };

  /**
   * The last page there can be: only the drawing knows where a page ends (contracts, `page`), and
   * it puts at most one sentence of its own among the rows ("Keep typing to see fewer places.").
   */
  const lastListPage = ({ list }: Finding): number => {
    const before = list.of === 'groups' ? (list.nearest?.length ?? 0) : 0;
    return Math.ceil((before + list.rows.length + 1) / ROWS_ON_A_PAGE) - 1;
  };
  const lastStepsPage = (route: Routing): number => {
    const letters = (shownLevel(route)?.steps ?? [])
      .flat()
      .reduce((sum, part) => sum + ('own' in part ? part.own : part.map).length, 0);
    return Math.max(0, letters - 1);
  };

  /** What a finished touch on a control changes; null when the screen does not offer it. */
  const acted = (
    around: ReadyWayfindingScreen,
    { find, route }: Open,
    action: WayfindingKioskAction,
  ): Pick<Open, 'find' | 'route'> | null => {
    if (route === null) {
      const { typed, page } = find;
      const found = (next: Finding) => ({ find: next, route: null });
      switch (action.kind) {
        case 'key':
          return typed.length < WAYFINDING_KIOSK_MAX_TYPED
            ? found(finding(typed + action.key))
            : null;
        case 'delete':
          return typed.length > 0 ? found(finding(typed.slice(0, -1))) : null;
        case 'clear':
          return typed.length >= CLEAR_FROM ? found(finding('')) : null;
        case 'group':
          return find.list.of === 'groups' &&
            groups.some((entry) => sameGroup(entry.group, action.group))
            ? found(finding('', action.group))
            : null;
        case 'all_groups':
          return find.group !== null ? found(finding('')) : null;
        case 'list_next':
          return page < lastListPage(find) ? found({ ...find, page: page + 1 }) : null;
        case 'list_previous':
          return page > 0 ? found({ ...find, page: page - 1 }) : null;
        case 'place': {
          const { list } = find;
          const to = destinations.find((place) => place.ref === action.ref);
          const offered =
            to !== undefined &&
            (list.of === 'places'
              ? list.rows.includes(to.row)
              : list.nearest?.some((entry) => entry.action?.ref === to.ref) === true);
          if (!offered) return null;
          const asked =
            list.of === 'groups' ? ready.nearest.find(({ ref }) => ref === to.ref) : undefined;
          const nearest = asked?.kind ?? null;
          return { find, route: routing(around, { to: goalOf(to), nearest }, false) };
        }
        case 'open':
        case 'level':
        case 'steps_next':
        case 'steps_previous':
        case 'avoid_steps':
        case 'back':
        case 'done':
        case 'stay':
          return null;
      }
    }
    const routed = (next: Routing) => ({ find, route: { ...next, changed: false } });
    switch (action.kind) {
      case 'level':
        return shownWay(route)?.levels.some((level) => level.ref === action.ref) === true
          ? routed({ ...route, level: action.ref, page: 0 })
          : null;
      case 'steps_next':
        return route.page < lastStepsPage(route)
          ? routed({ ...route, page: route.page + 1 })
          : null;
      case 'steps_previous':
        return route.page > 0 ? routed({ ...route, page: route.page - 1 }) : null;
      case 'avoid_steps':
        return avoidStepsOf(route)?.action?.on === action.on
          ? routed(routing(around, route, action.on))
          : null;
      case 'back':
        return { find, route: null };
      case 'open':
      case 'key':
      case 'delete':
      case 'clear':
      case 'group':
      case 'all_groups':
      case 'list_next':
      case 'list_previous':
      case 'place':
      case 'done':
      case 'stay':
        return null;
    }
  };

  /**
   * The state once time has gone on to `atMs`: the warning up when it is due, `rest` when it has
   * run out. A page that was held up (a device that slept) shows no visitor's screen to the next
   * one: past the warning's end with none shown, the session is over.
   */
  const passed = (state: Open, atMs: number): WayfindingKioskState => {
    const due = Math.min(state.touchedAtMs + idleMs, state.controlAtMs + WAYFINDING_KIOSK_CAP_MS);
    if (state.warning === null && atMs < due) return state;
    if (atMs - (state.warning?.sinceMs ?? due) >= WARNING_MS) return REST;
    const sinceMs = state.warning?.sinceMs ?? atMs;
    const secondsLeft = Math.ceil((sinceMs + WARNING_MS - atMs) / 1000);
    return secondsLeft === state.warning?.secondsLeft
      ? state
      : { ...state, warning: { sinceMs, secondsLeft } };
  };

  /**
   * The state of a visit once other paths are closed. The way shown stays, with its place, its
   * level and its page, while nothing on it is closed and there still is a way there for the next
   * visitor; a better one elsewhere, or a nearer place, waits for the visitor's next choice. All
   * else on the screen is worked out again.
   */
  const moved = (
    around: ReadyWayfindingScreen,
    state: WayfindingKioskState,
  ): WayfindingKioskState => {
    if (state.screen === 'rest' || state.route === null) return state;
    const { route: was } = state;
    const { avoidSteps } = was;
    const next = routing(around, was, avoidSteps);
    const [way, goal] = [shownWay(was), shownGoal(was)];
    const isClosed = way !== null && wayfindingWayIsClosed(way, around.closures);
    const now =
      way === null || isClosed ? null : wayTo(around, goal.ref, avoidSteps ? STEP_FREE : WALK);
    let route: Routing = { ...next, changed: isClosed && shownWay(next) !== null };
    if (way !== null && now !== null) {
      // A phone is asked for what it finds now.
      const kept = { ...way, stepFree: now.stepFree };
      const stays: Routing = {
        ...next,
        ...(avoidSteps ? { stepFree: kept, stepFreeTo: goal } : { walk: kept, to: goal }),
        quickerWaits: avoidSteps && now.minutes < way.minutes,
        level: was.level,
        page: was.page,
        changed: was.changed && around.closures !== undefined,
      };
      const nearestWaits =
        shownGoal(next).ref !== goal.ref && (nearestOf(next) === null || nearestOf(stays) === null);
      route = { ...stays, nearestWaits };
    }
    // The closed way goes even where the new one looks the same, as by the lift beside it: it would
    // be called closed again at the next answer.
    return !isClosed && JSON.stringify(shown(route)) === JSON.stringify(shown(was))
      ? state
      : { ...state, route };
  };

  const next = (
    around: ReadyWayfindingScreen,
    state: WayfindingKioskState,
    event: WayfindingKioskEvent,
  ): WayfindingKioskState => {
    if (event.kind === 'end') return REST;
    const { atMs } = event;
    // A time that is no time ends the session: the idle rule can be measured against none.
    if (!Number.isFinite(atMs)) return REST;
    // An action that is none of the closed list is one no screen offers: a key that is not one of
    // the 37, a choice that is no yes or no. It changes nothing (section 11.2): time goes on, and
    // "Done" clears in whatever shape it comes.
    if (event.kind === 'act' && !WayfindingKioskActionSchema.safeParse(event.action).success) {
      const { action } = event;
      if (typeof action === 'object' && action !== null && action.kind === 'done') return REST;
      return state.screen === 'rest' ? state : passed(state, atMs);
    }
    if (state.screen === 'rest') {
      if (event.kind !== 'act' || event.action.kind !== 'open') return state;
      return {
        screen: 'open',
        find: finding(''),
        route: null,
        touchedAtMs: atMs,
        controlAtMs: atMs,
        warning: null,
      };
    }
    const now = passed(state, atMs);
    if (now.screen === 'rest' || event.kind === 'tick') return now;
    if (event.kind === 'act') {
      if (event.action.kind === 'done') return REST;
      if (now.warning === null) {
        const change = acted(around, now, event.action);
        return change === null ? now : { ...now, ...change, touchedAtMs: atMs, controlAtMs: atMs };
      }
      if (event.action.kind === 'stay') {
        return { ...now, touchedAtMs: atMs, controlAtMs: atMs, warning: null };
      }
    }
    // A touch on no control, or on one that a warning lies over. Past the cap it closes nothing.
    const capped = atMs - now.controlAtMs >= WAYFINDING_KIOSK_CAP_MS;
    if (now.warning !== null && capped) return now;
    return { ...now, touchedAtMs: atMs, warning: null };
  };

  const pageOf = <N, P>(page: number, last: number, onward: N, back: P) => ({
    page,
    next: page < last ? onward : null,
    previous: page > 0 ? back : null,
  });

  const routeOf = (route: Routing): WayfindingKioskRouteView['route'] => {
    const way = shownWay(route);
    if (way === null) return null;
    return {
      minutes: way.minutes,
      metres: way.metres,
      line: way.line,
      levels: way.levels.map(({ ref, name, shortName }) => ({
        ref,
        name: { map: name },
        shortName: { map: shortName },
        showing: ref === route.level,
        action: { kind: 'level', ref },
      })),
      steps: shownLevel(route)?.steps ?? [],
      stepsPage: pageOf(
        route.page,
        lastStepsPage(route),
        { kind: 'steps_next' } as const,
        { kind: 'steps_previous' } as const,
      ),
    };
  };

  const avoidStepsOf = (route: Routing): WayfindingKioskRouteView['avoidSteps'] => {
    const { walk, stepFree, avoidSteps: on } = route;
    if (walk === null && shownWay(route) === null) return null;
    const unsure = route.stepFreeUnsure ? { unsure: true as const } : {};
    if (stepFree === null && !on) return { on, action: null, times: null, ...unsure };
    // On, it says of the place shown that it is not the nearest, which is the one with nothing
    // closed; off, that the control leads to another place than the one shown.
    const beside = (on ? firstOf(route.nearest)?.ref : null) ?? route.to.ref;
    // With the nearest waiting, the place shown is not the nearest without steps either.
    const other = route.stepFreeTo.ref !== beside && !(on && route.nearestWaits);
    // Both times are to the place shown, or `other` says that one is not; and it takes no less now.
    const areTrue = (other || route.to.ref === route.stepFreeTo.ref) && !route.quickerWaits;
    return {
      on,
      action: { kind: 'avoid_steps', on: !on },
      ...(stepFree !== null && other ? { other: true as const } : {}),
      ...unsure,
      times:
        walk !== null &&
        stepFree !== null &&
        areTrue &&
        stepFree.minutes - walk.minutes >= LONGER_MINUTES
          ? { walkMinutes: walk.minutes, stepFreeMinutes: stepFree.minutes }
          : null,
    };
  };

  /** What closures changed for the nearest that was asked for; null when nothing. */
  const nearestOf = (route: Routing): NonNullable<WayfindingKioskRouteView['nearest']> | null => {
    const { nearest: kind, avoidSteps: stepFree } = route;
    if (kind === null || route.nearestWaits) return null;
    if (route.walk === null && route.stepFree === null) {
      return { kind, ...(route.unsure ? { unsure: true as const } : {}) };
    }
    const first = firstOf(kind);
    const closed = goalAt(stepFree ? first?.stepFreeRef : first?.ref);
    if (closed === null || closed.ref === shownGoal(route).ref) return null;
    return { kind, closed: { name: closed.name, level: closed.level, stepFree } };
  };

  /** What Route shows of a route. */
  const shown = (route: Routing) => {
    const to = shownGoal(route);
    const nearest = nearestOf(route);
    const way = shownWay(route);
    return {
      to,
      route: routeOf(route),
      ...(route.changed ? { changed: true as const } : {}),
      ...(nearest === null ? {} : { nearest }),
      avoidSteps: avoidStepsOf(route),
      code:
        way === null
          ? null
          : wayfindingRouteAddress(settings.code, settings.hereRef, to.ref, way.stepFree),
    };
  };

  const kioskAround = (around: ReadyWayfindingScreen): WayfindingKiosk => {
    const step: WayfindingKiosk['step'] = (state, event, onFault) => {
      try {
        return frozen(next(around, state, event));
      } catch {
        // What was thrown may hold a place's name: it is dropped here (section 8.8).
        onFault?.();
        return REST;
      }
    };
    const view: WayfindingKiosk['view'] = (state) => {
      if (state.screen === 'rest') {
        return { screen: 'rest', map: around.view, open: { kind: 'open' } };
      }
      const { find, route } = state;
      const shared = {
        map: screen,
        done: { kind: 'done' },
        warning:
          state.warning === null
            ? null
            : { secondsLeft: state.warning.secondsLeft, stay: { kind: 'stay' } as const },
      } as const;
      if (route !== null) {
        return { ...shared, screen: 'route', ...shown(route), back: { kind: 'back' } };
      }
      const { typed, group, list, page } = find;
      const full = typed.length >= WAYFINDING_KIOSK_MAX_TYPED;
      return {
        ...shared,
        screen: 'find',
        typed,
        full,
        keys: full ? KEYS_FULL : KEYS,
        delete: typed.length > 0 ? { kind: 'delete' } : null,
        clear: typed.length >= CLEAR_FROM ? { kind: 'clear' } : null,
        allGroups: group !== null ? { kind: 'all_groups' } : null,
        list,
        listPage: pageOf(
          page,
          lastListPage(find),
          { kind: 'list_next' } as const,
          { kind: 'list_previous' } as const,
        ),
      };
    };
    const kiosk: WayfindingKiosk = {
      screen: around.view,
      rest: REST,
      step,
      view,
      withClosures: (state, closed) => {
        try {
          const other = closedWayfindingScreen(ready, around, settings, closed);
          if (other === around) return { kiosk, state };
          return { kiosk: kioskAround(other), state: frozen(moved(other, state)) };
        } catch {
          return null;
        }
      },
      lacks: ({ paths, connectors }) =>
        [...paths].some((ref) => graph.edgeIndex(ref) === undefined) ||
        [...connectors].some((ref) => graph.connectorIndex(ref) === undefined),
    };
    return kiosk;
  };
  return kioskAround(ready);
}
