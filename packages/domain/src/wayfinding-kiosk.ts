import {
  isWayfindingEmergencyKind,
  WAYFINDING_KIOSK_KEY_ROWS,
  WAYFINDING_KIOSK_MAX_MATCHES,
  WAYFINDING_KIOSK_MAX_TYPED,
  WAYFINDING_KIOSK_WARNING_SECONDS,
  WAYFINDING_V2_CATEGORIES,
  WayfindingCodeAddressSchema,
  WayfindingKioskActionSchema,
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
  type WayfindingScreenFailure,
  type WayfindingScreenRoute,
  type WayfindingScreenView,
} from '@tinnox/contracts';
import {
  describeWayfindingRouteV2,
  wayfindingSpokenDistanceV2,
} from './wayfinding-directions-v2.ts';
import { wayfindingEmergencyPlaces } from './wayfinding-emergency.ts';
import { findWayfindingRouteV2, type WayfindingProfileV2 } from './wayfinding-route-v2.ts';
import {
  readyWayfindingScreen,
  WAYFINDING_SCREEN_KIND_ORDER,
  wayfindingMinutes,
  wayfindingScreenRoute,
  type ReadyWayfindingScreen,
  type WayfindingScreenSettingsV2,
} from './wayfinding-screen-v2.ts';
import {
  normaliseWayfindingSearch,
  wayfindingByName,
  wayfindingPlaceSearch,
} from './wayfinding-search.ts';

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
interface Way {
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
  return map.places.features
    .map(({ properties }) => properties)
    .filter((place) => place.kind !== 'kiosk' && wayfindingRefKey(place.ref) !== here)
    .map((place) => ({
      ref: place.ref,
      name: place.name,
      code: place.code,
      kind: place.kind,
      levelRef: place.level,
      group: isWayfindingEmergencyKind(place.kind)
        ? ({ by: 'emergency' } as const)
        : place.category !== undefined
          ? ({ by: 'category', category: place.category } as const)
          : WAYFINDING_SCREEN_KIND_ORDER.includes(place.kind)
            ? ({ by: 'kind', kind: place.kind } as const)
            : null,
      row: {
        name: { map: place.name },
        level: { map: levels.get(wayfindingRefKey(place.level)) ?? place.level },
        action: { kind: 'place', ref: place.ref } as const,
      },
    }))
    .sort(
      (a, b) => wayfindingByName.compare(a.name, b.name) || wayfindingByName.compare(a.ref, b.ref),
    );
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

  const wayTo = (ref: string, profile: WayfindingProfileV2): Way | null => {
    const route = findWayfindingRouteV2(graph, {
      from: { kind: 'place', ref: screen.here.ref },
      to: { kind: 'place', ref },
      profile,
    });
    if (route.kind !== 'route') return null;
    const steps = describeWayfindingRouteV2(route, graph);
    const levels = new Map(route.legs.map(({ level }) => [level.ref, level]));
    return {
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
    };
  };

  const shownWay = (route: Routing): Way | null => (route.avoidSteps ? route.stepFree : route.walk);
  const shownLevel = (route: Routing) =>
    shownWay(route)?.levels.find((level) => level.ref === route.level);

  /** The way shown from its beginning: the level the kiosk stands on, its first steps. */
  const fromStart = (route: Omit<Routing, 'level' | 'page'>): Routing => ({
    ...route,
    level: (route.avoidSteps ? route.stepFree : route.walk)?.levels[0]?.ref ?? '',
    page: 0,
  });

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
          // Asked for as the nearest: without steps, the nearest without steps.
          const other =
            list.of === 'groups'
              ? ready.nearest.find(({ ref }) => ref === to.ref)?.stepFreeRef
              : undefined;
          const stepFreeTo = destinations.find((place) => place.ref === other) ?? to;
          return {
            find,
            route: fromStart({
              to: goalOf(to),
              stepFreeTo: goalOf(stepFreeTo),
              walk: wayTo(to.ref, WALK),
              stepFree: wayTo(stepFreeTo.ref, STEP_FREE),
              avoidSteps: false,
            }),
          };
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
    const routed = (next: Routing) => ({ find, route: next });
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
        return action.on !== route.avoidSteps && route.walk !== null && route.stepFree !== null
          ? routed(fromStart({ ...route, avoidSteps: action.on }))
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

  const next = (state: WayfindingKioskState, event: WayfindingKioskEvent): WayfindingKioskState => {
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
        const change = acted(now, event.action);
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
    if (walk === null) return null;
    if (stepFree === null) return { on: false, action: null, times: null };
    return {
      on,
      action: { kind: 'avoid_steps', on: !on },
      ...(route.stepFreeTo.ref === route.to.ref ? {} : { other: true as const }),
      times:
        stepFree.minutes - walk.minutes >= LONGER_MINUTES
          ? { walkMinutes: walk.minutes, stepFreeMinutes: stepFree.minutes }
          : null,
    };
  };

  return {
    screen,
    rest: REST,
    step: (state, event, onFault) => {
      try {
        return frozen(next(state, event));
      } catch {
        // What was thrown may hold a place's name: it is dropped here (section 8.8).
        onFault?.();
        return REST;
      }
    },
    view: (state) => {
      if (state.screen === 'rest') return { screen: 'rest', map: screen, open: { kind: 'open' } };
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
        const way = shownWay(route);
        const to = route.avoidSteps ? route.stepFreeTo : route.to;
        return {
          ...shared,
          screen: 'route',
          to,
          route: routeOf(route),
          avoidSteps: avoidStepsOf(route),
          code:
            way === null
              ? null
              : wayfindingRouteAddress(settings.code, settings.hereRef, to.ref, route.avoidSteps),
          back: { kind: 'back' },
        };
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
    },
  };
}
