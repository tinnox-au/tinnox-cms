import fc from 'fast-check';
import {
  WAYFINDING_KIOSK_KEY_ROWS,
  WAYFINDING_V2_CATEGORIES,
  WayfindingKioskActionSchema,
  WayfindingKioskViewSchema,
  WayfindingRefSchema,
  type WayfindingKioskAction,
  type WayfindingKioskRouteView,
  type WayfindingKioskView,
  type WayfindingMapV2,
  type WayfindingNearestKind,
} from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { checkWayfindingMapV2 } from './wayfinding-check-v2.ts';
import {
  closuresMap,
  DESK,
  detourMap,
  GYM,
  landingMap,
  MIDDLE,
  studyMap,
} from './wayfinding-closures.test-support.ts';
import {
  prepareWayfindingKioskV2,
  WAYFINDING_KIOSK_CAP_MS,
  type WayfindingKiosk,
  type WayfindingKioskState,
} from './wayfinding-kiosk.ts';
import { buildMap, tidyArb, twoLevelMap } from './wayfinding-maps.test-support.ts';
import { nearestOnSegment, toMetres, type Xy } from './wayfinding-metres.ts';
import { deriveWayfindingPublicMap } from './wayfinding-public.ts';
import { findWayfindingRouteV2 } from './wayfinding-route-v2.ts';
import {
  prepareWayfindingScreenV2,
  readyWayfindingScreen,
  WAYFINDING_SCREEN_EMERGENCY_MAX,
  type WayfindingHeardClosures,
} from './wayfinding-screen-v2.ts';

// Seam S2 of docs/wayfinding-kiosk-design.md 11.4: the engine under any run of events, on maps
// drawn by the rules with names from outside. Every run draws a fresh seed (D11).

const LINK = `https://maps.example.com/#t=${'t'.repeat(43)}`;

/** Names a map may hold, hostile ones among them. (The format itself refuses direction marks.) */
const nameArb = fc.oneof(
  fc.constantFrom('<img src=x onerror=alert(1)>', '&to=x#t=1', 'H&M', '3.14', '商店'),
  fc.stringMatching(/^[A-Za-z0-9]([A-Za-z0-9 ]{0,20}[A-Za-z0-9])?$/),
);
const KEYS = WAYFINDING_KIOSK_KEY_ROWS.flat();

/** A thing a visitor or the clock does. `offered` picks among what the screen offers. */
const eventArb = fc.oneof(
  { weight: 20, arbitrary: fc.record({ do: fc.constant('offered' as const), pick: fc.nat() }) },
  {
    weight: 3,
    arbitrary: fc.record({ do: fc.constant('key' as const), key: fc.constantFrom(...KEYS) }),
  },
  {
    // What no drawing would send for this screen, or a place this map does not have.
    weight: 2,
    arbitrary: fc.record({
      do: fc.constant('any' as const),
      action: fc.constantFrom<WayfindingKioskAction>(
        { kind: 'open' },
        { kind: 'delete' },
        { kind: 'clear' },
        { kind: 'group', group: { by: 'category', category: 'food' } },
        { kind: 'group', group: { by: 'kind', kind: 'kiosk' } },
        { kind: 'all_groups' },
        { kind: 'list_next' },
        { kind: 'list_previous' },
        { kind: 'place', ref: 'no-such-place' },
        { kind: 'level', ref: 'no-such-level' },
        { kind: 'steps_next' },
        { kind: 'steps_previous' },
        { kind: 'avoid_steps', on: true },
        { kind: 'avoid_steps', on: false },
        { kind: 'back' },
        { kind: 'done' },
        { kind: 'stay' },
      ),
    }),
  },
  { weight: 1, arbitrary: fc.constant({ do: 'touch' as const }) },
  { weight: 1, arbitrary: fc.constant({ do: 'end' as const }) },
  {
    weight: 3,
    arbitrary: fc.record({
      do: fc.constant('wait' as const),
      ms: fc.oneof(fc.nat(2_000), fc.nat(90_000), fc.constant(WAYFINDING_KIOSK_CAP_MS)),
    }),
  },
);

/** Every action the view offers but the keys and "Done", which have an event of their own. */
function offered(value: unknown): WayfindingKioskAction[] {
  if (typeof value !== 'object' || value === null) return [];
  const action = WayfindingKioskActionSchema.safeParse(value);
  if (action.success) return action.data.kind === 'done' ? [] : [action.data];
  return Object.entries(value).flatMap(([key, inner]) =>
    ['map', 'line', 'keys'].includes(key) ? [] : offered(inner),
  );
}

/** The one form a code's address may have, and its parts. */
function expectAddress(view: WayfindingKioskView, here: string, mayBeStepFree = false): void {
  if (view.screen !== 'route' || view.code === null) return;
  expect(view.code.length).toBeLessThanOrEqual(1024);
  expect(view.code.startsWith(`${LINK}&`)).toBe(true);
  const match = /^&from=([^&]*)&to=([^&]*)(&step-free=1)?$/.exec(view.code.slice(LINK.length));
  expect(match).not.toBeNull();
  const [, from, to, stepFree] = match ?? [];
  expect(from).toBe(here);
  expect(to).toBe(view.to.ref);
  expect(WayfindingRefSchema.safeParse(to).success).toBe(true);
  // On foot too while something is closed, where the way without steps is the quicker one.
  if (view.avoidSteps?.on === true) expect(stepFree).toBeDefined();
  else if (!mayBeStepFree) expect(stepFree).toBeUndefined();
}

/** Few drawn maps have a route from one level to the other: the building made by hand has. */
const mapArb = fc.oneof(
  { weight: 4, arbitrary: tidyArb.map(buildMap) },
  { weight: 1, arbitrary: fc.constant(null).map(twoLevelMap) },
);

const caseArb = fc.record({
  map: mapArb,
  names: fc.array(nameArb, { minLength: 1, maxLength: 8 }),
  categories: fc.array(fc.option(fc.constantFrom(...WAYFINDING_V2_CATEGORIES), { nil: null }), {
    minLength: 1,
    maxLength: 8,
  }),
  events: fc.array(eventArb, { minLength: 30, maxLength: 80 }),
});

function kioskOf({
  map,
  names,
  categories,
}: Pick<
  typeof caseArb extends fc.Arbitrary<infer C> ? C : never,
  'map' | 'names' | 'categories'
>): { kiosk: WayfindingKiosk; here: string } {
  map.places.features.forEach(({ properties }, n) => {
    properties.name = names[n % names.length] ?? properties.name;
    const category = categories[n % categories.length];
    if (category !== null && category !== undefined) properties.category = category;
  });
  const checked = checkWayfindingMapV2(map);
  if (!checked.ok) throw new Error(checked.faults.map(({ message }) => message).join(' | '));
  const document = deriveWayfindingPublicMap(checked.checked);
  const here = document.places.features[0]?.properties.ref;
  if (here === undefined) throw new Error('a map with no public place');
  const result = prepareWayfindingKioskV2(document, {
    hereRef: here,
    facingDegrees: 0,
    categories: [],
    code: LINK,
    idleSeconds: 60,
  });
  if (!result.ok) throw new Error(`the map cannot be shown: ${result.reason}`);
  return { kiosk: result.kiosk, here };
}

describe('the kiosk under any run of events', () => {
  it('[B29.5] never faults, always has a view of its schema, and says only the one form of address', () => {
    const seen = { find: 0, route: 0, code: 0, warning: 0, crossing: 0 };
    fc.assert(
      fc.property(caseArb, ({ events, ...given }) => {
        const { kiosk, here } = kioskOf(given);
        let state: WayfindingKioskState = kiosk.rest;
        let atMs = 0;
        const step = (event: Parameters<WayfindingKiosk['step']>[1]) => {
          state = kiosk.step(state, event, () => {
            throw new Error('the engine reported a fault');
          });
        };
        for (const event of events) {
          atMs += 150;
          if (event.do === 'end') step({ kind: 'end' });
          else if (event.do === 'touch') step({ kind: 'touch', atMs });
          else if (event.do === 'wait') step({ kind: 'tick', atMs: (atMs += event.ms) });
          else if (event.do === 'key')
            step({ kind: 'act', action: { kind: 'key', key: event.key }, atMs });
          else if (event.do === 'any') step({ kind: 'act', action: event.action, atMs });
          else {
            const actions = offered(kiosk.view(state));
            const action = actions[event.pick % actions.length];
            if (action !== undefined) step({ kind: 'act', action, atMs });
          }
          const view = kiosk.view(state);
          const fits = WayfindingKioskViewSchema.safeParse(view);
          if (!fits.success) throw new Error(fits.error.message);
          expect(view.screen === 'rest').toBe(state === kiosk.rest);
          expectAddress(view, here);
          if (view.screen === 'find') seen.find += 1;
          if (view.screen !== 'rest' && view.warning !== null) seen.warning += 1;
          if (view.screen === 'route') {
            seen.route += 1;
            if (view.code !== null) seen.code += 1;
            if (view.route !== null) {
              if (view.route.levels.length > 1) seen.crossing += 1;
              // One level is showing, and it has something to say: no button leads to nothing.
              expect(view.route.levels.filter(({ showing }) => showing)).toHaveLength(1);
              expect(view.route.steps.length).toBeGreaterThan(0);
            }
          }
        }
      }),
      { numRuns: 600 },
    );
    // Every screen was reached often enough for the above to mean something.
    expect(seen.find).toBeGreaterThan(5_000);
    expect(seen.route).toBeGreaterThan(1_500);
    expect(seen.code).toBeGreaterThan(1_000);
    expect(seen.warning).toBeGreaterThan(20);
    expect(seen.crossing).toBeGreaterThan(60);
  }, 30_000);

  it('gives a place the same code however it was found', () => {
    let compared = 0;
    fc.assert(
      fc.property(
        fc.record({ map: mapArb, names: fc.array(nameArb, { minLength: 1, maxLength: 8 }) }),
        fc.boolean(),
        ({ map, names }, stepFree) => {
          const { kiosk } = kioskOf({ map, names, categories: ['food'] });
          const act = (state: WayfindingKioskState, action: WayfindingKioskAction) =>
            kiosk.step(state, { kind: 'act', action, atMs: 0 });
          /** The codes of every place listed, by the place, both ways. */
          const codes = (found: WayfindingKioskState) => {
            const view = kiosk.view(found);
            const rows = view.screen === 'find' && view.list.of === 'places' ? view.list.rows : [];
            return new Map(
              rows.map(({ action }) => {
                const routed = act(act(found, action), { kind: 'avoid_steps', on: stepFree });
                const shown = kiosk.view(routed);
                return [action.ref, shown.screen === 'route' ? shown.code : 'not on Route'];
              }),
            );
          };
          const open = act(kiosk.rest, { kind: 'open' });
          const byGroup = codes(
            act(open, { kind: 'group', group: { by: 'category', category: 'food' } }),
          );
          for (const key of KEYS) {
            for (const [ref, code] of codes(act(open, { kind: 'key', key }))) {
              compared += 1;
              expect(code).toBe(byGroup.get(ref));
            }
          }
        },
      ),
      { numRuns: 150 },
    );
    expect(compared).toBeGreaterThan(60);
  });
});

/** What is closed, by picks among the map's paths and connectors, some in other letters. */
const closedArb = fc.array(fc.record({ pick: fc.nat(), capitals: fc.boolean() }), { maxLength: 5 });
type Picks = typeof closedArb extends fc.Arbitrary<infer C> ? C : never;

interface Closed {
  readonly paths: string[];
  readonly connectors: string[];
}
const isClosed = ({ paths, connectors }: Closed) => paths.length + connectors.length > 0;
const has = (list: readonly string[], ref: string | null) =>
  ref !== null && list.some((each) => each.toLowerCase() === ref.toLowerCase());
/** Times worked out in two ways may differ by what rounding makes of them. */
const HAIR_S = 1e-5;
const minutesOf = (timeS: number) => Math.max(1, Math.round(timeS / 60));

function closedOf(map: WayfindingMapV2, picks: Picks): Closed {
  const refs = [
    ...map.paths.features.map(({ properties }) => ({ to: 'paths' as const, ref: properties.ref })),
    ...map.connectors.features.map(({ properties }) => ({
      to: 'connectors' as const,
      ref: properties.ref,
    })),
  ];
  const lists: Closed = { paths: [], connectors: [] };
  for (const { pick, capitals } of picks) {
    const { to, ref } = refs[pick % refs.length] ?? {};
    if (to === undefined || ref === null || ref === undefined) continue;
    lists[to].push(capitals ? ref.toUpperCase() : ref);
  }
  return lists;
}

const closableCaseArb = fc.record({
  // As drawn, few places can be walked to: most maps here have every street open to walkers.
  map: fc.oneof(
    { weight: 2, arbitrary: tidyArb.map(buildMap) },
    {
      weight: 6,
      arbitrary: tidyArb.map(({ paths, places, ...rest }) =>
        buildMap({
          ...rest,
          paths: paths.map((path) => ({ ...path, modes: 'both' as const, hidden: false })),
          places: places.map((place) => ({ ...place, hidden: false })),
        }),
      ),
    },
    { weight: 3, arbitrary: fc.constant(null).map(() => closuresMap(MIDDLE, GYM, DESK)) },
    // Few drawn maps have a door that a closure moves, or cuts off beside a way without steps, or
    // a second way to the nearest that is longer than the one to the next.
    { weight: 5, arbitrary: fc.constantFrom(studyMap, landingMap, detourMap).map((map) => map()) },
  ),
  kinds: fc.array(fc.constantFrom('aed', 'aed', 'first_aid', 'assembly_point', 'office'), {
    minLength: 1,
    maxLength: 8,
  }),
});

/** The map as a screen gets it, with a reference for every path but some; its first place is `here`. */
function closable({
  map,
  kinds,
}: typeof closableCaseArb extends fc.Arbitrary<infer C> ? C : never) {
  map.paths.features.forEach(({ properties }, n) => {
    if (n % 7 !== 6) properties.ref ??= `path-${String(n)}`;
  });
  map.places.features.forEach(({ properties }, n) => {
    if (n > 0 && properties.kind === 'office') properties.kind = kinds[n % kinds.length] ?? 'aed';
  });
  const checked = checkWayfindingMapV2(map);
  if (!checked.ok) throw new Error(checked.faults.map(({ message }) => message).join(' | '));
  const document = deriveWayfindingPublicMap(checked.checked);
  const here = document.places.features[0]?.properties.ref ?? '';
  const settings = {
    hereRef: here,
    facingDegrees: 0,
    categories: [],
    code: LINK,
    idleSeconds: 60,
  };
  const made = prepareWayfindingKioskV2(document, settings);
  const screen = readyWayfindingScreen(document, settings);
  if (!made.ok || !screen.ok) throw new Error('the map cannot be shown');
  const { ready } = screen;
  const { graph, frame } = ready;
  const search = (ref: string, stepFree: boolean, closed?: Closed) => {
    const found = findWayfindingRouteV2(graph, {
      from: { kind: 'place', ref: here },
      to: { kind: 'place', ref },
      profile: { kind: stepFree ? 'step_free' : 'walk' },
      closed,
    });
    return found.kind === 'route' ? found : null;
  };
  /** Once something is closed, anybody may go on foot by a way without steps, if it is quicker. */
  const way = (ref: string, stepFree: boolean, closed?: Closed) => {
    const own = search(ref, stepFree, closed);
    if (stepFree || closed === undefined || !isClosed(closed)) return own;
    const other = search(ref, true, closed);
    return (other?.timeS ?? Infinity) < (own?.timeS ?? Infinity) - HAIR_S ? other : own;
  };
  /** The least time to a place of a kind, asked of every one of them. */
  const least = (kind: string, stepFree: boolean, closed?: Closed) =>
    Math.min(
      ...document.places.features
        .filter(({ properties }) => properties.kind === kind && properties.ref !== here)
        .map(({ properties }) => way(properties.ref, stepFree, closed)?.timeS ?? Infinity),
    );
  /**
   * Whether the nearest with nothing closed keeps its place: its own way with nothing closed goes
   * by nothing closed, and there still is one.
   */
  const keepsPlace = (ref: string | null | undefined, stepFree: boolean, closed: Closed) => {
    const own = ref === null || ref === undefined ? null : search(ref, stepFree);
    if (own === null || ref === null || ref === undefined) return false;
    const by = [
      ...own.legs.flatMap(({ pieces }) =>
        pieces.map((piece) => [closed.paths, piece.ref] as const),
      ),
      ...own.changes.map((change) => [closed.connectors, change.ref] as const),
    ];
    return !by.some(([list, each]) => has(list, each)) && way(ref, stepFree, closed) !== null;
  };
  const xy = ([lon, lat]: readonly [number, number]) => toMetres(frame, lon, lat);

  /**
   * Whether a line of the screen goes along a closed path, or changes level by a closed connector.
   * The lift and the stairs may stand on one spot, and the line does not say which it was: it does
   * for sure when `every` one there is closed, and it may when `some` are.
   */
  const usesClosed = (
    { legs }: NonNullable<WayfindingKioskRouteView['route']>['line'],
    closed: Closed,
    sure: 'every' | 'some' = 'every',
  ): boolean => {
    const paths = document.paths.features.filter(({ properties }) =>
      has(closed.paths, properties.ref),
    );
    const near = (a: Xy, b: Xy) => Math.hypot(a.x - b.x, a.y - b.y) < 0.05;
    return legs.some(({ level, points }, n) => {
      const at = points.map(([x, y]) => ({ x, y }));
      const along = at.slice(1).some((b, i) => {
        const a = at[i] ?? b;
        if (near(a, b)) return false;
        const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        return paths.some(
          ({ properties, geometry }) =>
            properties.level === level &&
            geometry.coordinates.slice(1).some((to, j) => {
              const from = geometry.coordinates[j] ?? to;
              return nearestOnSegment(middle, xy(from), xy(to)).distance < 0.05;
            }),
        );
      });
      const [end, next] = [at[at.length - 1], legs[n + 1]];
      if (along || end === undefined || next === undefined) return along;
      const there = document.connectors.features
        .filter(({ properties, geometry }) =>
          [level, next.level].every((ref) => {
            const point = geometry.coordinates[properties.levels.indexOf(ref)];
            return point !== undefined && near(xy(point), end);
          }),
        )
        .map(({ properties }) => has(closed.connectors, properties.ref));
      return sure === 'every' ? there.every(Boolean) : there.some(Boolean);
    });
  };
  return {
    document,
    settings,
    kiosk: made.kiosk,
    ready,
    search,
    way,
    least,
    keepsPlace,
    usesClosed,
  };
}

describe('the directory round what is closed, on any map', () => {
  it('has the route finder’s times, both nearest, and all else as it was', () => {
    const seen = { closed: 0, lost: 0, longer: 0, other: 0 };
    fc.assert(
      fc.property(closableCaseArb, closedArb, (given, picks) => {
        const { document, settings, kiosk, ready, way, least, keepsPlace } = closable(given);
        const closed = closedOf(document, picks);
        const round = kiosk.withClosures(kiosk.rest, closed);
        if (round === null) throw new Error('expected a kiosk');
        const { screen } = round.kiosk;
        expect(prepareWayfindingScreenV2(document, settings, closed)).toEqual({
          ok: true,
          view: screen,
        });
        // The same rows are the same view, whatever was closed before.
        const same = JSON.stringify(screen) === JSON.stringify(kiosk.screen);
        expect(screen === kiosk.screen).toBe(same);
        expect(
          round.kiosk.withClosures(kiosk.rest, { paths: [], connectors: [] })?.kiosk.screen,
        ).toBe(kiosk.screen);
        expect(round.kiosk.withClosures(kiosk.rest, closed)?.kiosk).toBe(round.kiosk);
        const minutes = (timeS: number | undefined) =>
          timeS === undefined ? null : minutesOf(timeS);
        const times = screen.directory.map((row) => {
          const [walk, stepFree] = [way(row.ref, false, closed), way(row.ref, true, closed)];
          expect(row).toMatchObject({
            walkMinutes: minutes(walk?.timeS),
            stepFreeMinutes: minutes(stepFree?.timeS),
          });
          return walk?.timeS ?? Infinity;
        });
        const isEmergency = ({ kind }: { kind: string }) =>
          ['aed', 'first_aid', 'assembly_point'].includes(kind);
        const [now, before] = [screen, kiosk.screen].map(({ directory }) => ({
          emergency: directory.filter(isEmergency),
          rest: directory.filter((row) => !isEmergency(row)).map(({ ref }) => ref),
        }));
        expect(now?.rest).toEqual(before?.rest);
        expect(now?.emergency.length).toBe(before?.emergency.length);
        expect(now?.emergency.length).toBeLessThanOrEqual(WAYFINDING_SCREEN_EMERGENCY_MAX);
        expect(screen.emergencyNotListed).toBe(kiosk.screen.emergencyNotListed);
        expect(screen.directoryNotListed).toBe(kiosk.screen.directoryNotListed);
        const first = times.slice(0, now?.emergency.length);
        first.reduce((before, time) => {
          expect(time).toBeGreaterThanOrEqual(before - HAIR_S);
          return time;
        }, 0);
        for (const { kind, ref } of ready.nearest) {
          const listed = screen.directory.map((row) => row.ref);
          if (ref !== null) expect(listed).toContain(ref);
          const best = least(kind, false, closed);
          const ofKind = screen.directory.flatMap((row, n) =>
            row.kind === kind ? [times[n] ?? Infinity] : [],
          );
          // And the one to lead to in its place, when it is another.
          if (!keepsPlace(ref, false, closed)) {
            expect(Math.min(...ofKind)).toBeCloseTo(best, 4);
          }
          if (best > least(kind, false)) seen.other += 1;
        }
        if (closed.paths.length > 0) seen.closed += 1;
        kiosk.screen.directory.forEach(({ ref, walkMinutes }) => {
          const row = screen.directory.find((each) => each.ref === ref);
          if (walkMinutes === null || row === undefined) return;
          if (row.walkMinutes === null) seen.lost += 1;
          else if (row.walkMinutes > walkMinutes) seen.longer += 1;
        });
      }),
      { numRuns: 400 },
    );
    expect(seen.closed).toBeGreaterThan(200);
    expect(seen.lost).toBeGreaterThan(100);
    expect(seen.longer).toBeGreaterThan(5);
    expect(seen.other).toBeGreaterThan(30);
  }, 30_000);
});

/** What a visitor does, and what the player hears is closed. */
const visitArb = fc.array(
  fc.oneof(
    { weight: 6, arbitrary: eventArb },
    { weight: 3, arbitrary: fc.record({ do: fc.constant('closed' as const), picks: closedArb }) },
    {
      weight: 1,
      arbitrary: fc.constant({
        do: 'any' as const,
        action: { kind: 'avoid_steps', on: true } as const,
      }),
    },
  ),
  { minLength: 20, maxLength: 50 },
);

describe('a visit while paths close and open, on any map', () => {
  it('goes by nothing closed, never faults, never ends by it, and leaves an open way as it is', () => {
    const seen = {
      route: 0,
      none: 0,
      changed: 0,
      passed: 0,
      held: 0,
      withoutSteps: 0,
      noneOfKind: 0,
      taken: 0,
      kept: 0,
      waits: 0,
      times: 0,
      untimed: 0,
    };
    fc.assert(
      fc.property(closableCaseArb, visitArb, (given, events) => {
        const { document, ready, search, way, least, keepsPlace, usesClosed, ...made } =
          closable(given);
        let { kiosk } = made;
        let state: WayfindingKioskState = kiosk.rest;
        let closed: Closed = { paths: [], connectors: [] };
        let atMs = 0;
        /** The kind whose nearest was asked for, or null; and the place that was chosen. */
        let asked: { kind: WayfindingNearestKind | null; ref: string } | null = null;
        /** The way shown was open when paths closed or opened, and there still was one there. */
        let stayed = false;
        for (const event of events) {
          atMs += 150;
          const before = kiosk.view(state);
          let fresh = false;
          if (event.do === 'closed') {
            closed = closedOf(document, event.picks);
            const next = kiosk.withClosures(state, closed);
            if (next === null) throw new Error('expected a kiosk');
            const after = next.kiosk.view(next.state);
            // The very state that came in, exactly when the visitor sees no change.
            if (before.screen !== 'rest') {
              const same = JSON.stringify(after) === JSON.stringify(before);
              // But for a way that is closed and looks like the new one: two lifts on one spot.
              const twin = same && before.screen === 'route' && before.changed === true;
              if (!twin) expect(next.state === state).toBe(same);
            }
            if (before.screen === 'find') expect(next.state).toBe(state);
            // An answer is no touch.
            const clocks = (of: WayfindingKioskState) =>
              of.screen === 'open' ? [of.touchedAtMs, of.controlAtMs] : [];
            expect(clocks(next.state)).toEqual(clocks(state));
            expect(after.screen).toBe(before.screen);
            if (before.screen !== 'rest' && after.screen !== 'rest') {
              expect(after.map).toBe(before.map);
              expect(after.warning).toEqual(before.warning);
            }
            ({ kiosk, state } = next);
          } else {
            const offers = offered(before);
            const action: WayfindingKioskAction | undefined =
              event.do === 'offered'
                ? offers[event.pick % offers.length]
                : event.do === 'any'
                  ? event.action
                  : event.do === 'key'
                    ? { kind: 'key', key: event.key }
                    : undefined;
            if (event.do === 'wait') atMs += event.ms;
            state = kiosk.step(
              state,
              event.do === 'end'
                ? { kind: 'end' }
                : event.do === 'touch'
                  ? { kind: 'touch', atMs }
                  : action === undefined
                    ? { kind: 'tick', atMs }
                    : { kind: 'act', action, atMs },
              () => {
                throw new Error('the engine reported a fault');
              },
            );
            const after = kiosk.view(state);
            if (action?.kind === 'place' && before.screen === 'find' && after.screen === 'route') {
              const { list } = before;
              const nearest = list.of === 'groups' ? list.nearest : undefined;
              asked = {
                kind: nearest?.find((row) => row.action?.ref === action.ref)?.kind ?? null,
                ref: action.ref,
              };
              fresh = true;
            }
            if (
              before.screen === 'route' &&
              after.screen === 'route' &&
              before.avoidSteps?.on !== after.avoidSteps?.on
            )
              fresh = true;
          }
          const view = kiosk.view(state);
          if (before.screen === 'route' && view.screen === 'route' && !fresh) {
            const wasOn = before.avoidSteps?.on === true;
            if (event.do === 'closed') {
              const { route, to } = before;
              stayed =
                route !== null &&
                !usesClosed(route.line, closed) &&
                way(to.ref, wasOn, closed) !== null &&
                (!usesClosed(route.line, closed, 'some') || view.route?.line === route.line);
            }
            if (stayed || event.do !== 'closed') expect(view.to).toEqual(before.to);
            if (stayed && event.do === 'closed') expect(view.route).toEqual(before.route);
          } else stayed = false;
          const fits = WayfindingKioskViewSchema.safeParse(view);
          if (!fits.success) throw new Error(fits.error.message);
          expectAddress(view, made.settings.hereRef, isClosed(closed));
          expect(kiosk.step(state, { kind: 'act', action: { kind: 'done' }, atMs })).toBe(
            kiosk.rest,
          );
          if (view.screen !== 'route' || asked === null) continue;

          const on = view.avoidSteps?.on === true;
          const found = way(view.to.ref, on, closed);
          expect(view.code === null).toBe(view.route === null);
          if (view.route === null) {
            seen.none += 1;
            expect(found).toBeNull();
            expect(view.changed).toBeUndefined();
          } else {
            seen.route += 1;
            if (!on && found?.profile === 'step_free') seen.withoutSteps += 1;
            expect(usesClosed(view.route.line, closed)).toBe(false);
            const kept = before.screen === 'route' && before.route?.line === view.route.line;
            if (kept && event.do === 'closed') seen.kept += 1;
            // The next visitor is given a way there too, and a new one is the same.
            if (found === null) throw new Error('a way is shown to a place that has none');
            // A phone that asks what the code says finds that way too.
            const phone = search(view.to.ref, view.code?.endsWith('&step-free=1') ?? on, closed);
            expect(phone?.timeS).toBeCloseTo(found.timeS, 4);
            if (fresh || !kept) expect(view.route.minutes).toBe(minutesOf(found.timeS));
          }
          if (view.changed === true) seen.changed += 1;
          if (!isClosed(closed)) expect(view.changed).toBeUndefined();
          if (
            event.do === 'closed' &&
            before.screen === 'route' &&
            before.route !== null &&
            usesClosed(before.route.line, closed)
          ) {
            seen.taken += 1;
            expect(view.changed === true).toBe(view.route !== null);
          }
          // A press that comes when the warning is due only answers that, and switches nothing.
          const { action = null } = view.avoidSteps ?? {};
          const press = { kind: 'act', action: action ?? { kind: 'stay' }, atMs } as const;
          const pressed = kiosk.view(kiosk.step(state, press));
          if (pressed.screen === 'route' && pressed.avoidSteps?.on === !on) {
            // The two times are those of this screen and of a press, and only while both are true
            // of it: of one place, or `other` says so, and with no quicker way without steps.
            const [walk, free] = on ? [pressed, view] : [view, pressed];
            const longer = (free.route?.minutes ?? 0) - (walk.route?.minutes ?? Infinity) >= 2;
            const now = way(free.to.ref, true, closed);
            const areTrue =
              now !== null &&
              free.route?.minutes === minutesOf(now.timeS) &&
              (walk.to.ref === free.to.ref || view.avoidSteps?.other === true);
            expect(view.avoidSteps?.times).toEqual(
              longer && areTrue
                ? { walkMinutes: walk.route?.minutes, stepFreeMinutes: free.route?.minutes }
                : null,
            );
            if (longer && areTrue) seen.times += 1;
            else if (longer) seen.untimed += 1;
          }
          const { kind } = asked;
          if (kind === null) {
            expect(view.to.ref).toBe(asked.ref);
            expect(view.nearest).toBeUndefined();
            expect(view.avoidSteps?.other).toBeUndefined();
            continue;
          }
          // It leads to the nearest with nothing closed while the way there is open, else to one as
          // near as any, but for a way that stays. Of the first it says that its way is closed when
          // it is and the way leads elsewhere.
          const first = ready.nearest.find((entry) => entry.kind === kind);
          const meant = (on ? first?.stepFreeRef : first?.ref) ?? null;
          if (view.route !== null) {
            // Where the next visitor is led who asks for the same.
            const ask: WayfindingKioskAction[] = [
              { kind: 'open' },
              { kind: 'place', ref: first?.ref ?? '' },
              ...(on ? [{ kind: 'avoid_steps', on } as const] : []),
            ];
            const other = kiosk.view(
              ask.reduce((s, action) => kiosk.step(s, { kind: 'act', action, atMs }), kiosk.rest),
            );
            if (other.screen !== 'route') throw new Error(`expected Route, got ${other.screen}`);
            const leads = other.to.ref;
            const keeps = keepsPlace(meant, on, closed);
            const waits = stayed && keeps && view.to.ref !== meant;
            if (waits) seen.waits += 1;
            else if (keeps) expect(view.to.ref).toBe(meant);
            else if (!stayed) expect(found?.timeS).toBeCloseTo(least(kind, on, closed), 4);
            const passed = meant !== null && meant !== view.to.ref && meant !== leads;
            if (keeps) expect(passed).toBe(false);
            expect(view.nearest?.closed !== undefined).toBe(passed);
            if (passed) seen.passed += 1;
            if (keeps && (found?.timeS ?? 0) > least(kind, on, closed) + 1) seen.held += 1;
            expect(view.nearest?.closed?.stepFree ?? on).toBe(on);
            // On, `other` is said of the place shown; off, of where the control leads.
            const isOther = view.avoidSteps?.other === true;
            if (on) {
              // Alone, it says that this is another than the nearest, and the nearest without steps.
              expect(isOther).toBe(view.to.ref !== first?.ref && (passed || leads === view.to.ref));
              if (isOther && !passed && !keeps) {
                expect(found?.timeS).toBeCloseTo(least(kind, true, closed), 4);
              }
            } else if (pressed.screen === 'route' && pressed.avoidSteps?.on === true) {
              expect(isOther).toBe(pressed.to.ref !== view.to.ref);
            }
          } else {
            const none = [false, true].every((free) => least(kind, free, closed) === Infinity);
            expect(least(kind, on, closed)).toBe(Infinity);
            expect(view.nearest).toEqual(none ? { kind } : undefined);
            if (none) seen.noneOfKind += 1;
            if (none) expect(view.to.ref).toBe(first?.ref);
          }
        }
      }),
      { numRuns: 600 },
    );
    expect(seen.route).toBeGreaterThan(1500);
    expect(seen.none).toBeGreaterThan(600);
    expect(seen.kept).toBeGreaterThan(200);
    expect(seen.changed).toBeGreaterThan(30);
    expect(seen.taken).toBeGreaterThan(30);
    expect(seen.passed).toBeGreaterThan(30);
    expect(seen.held).toBeGreaterThan(0);
    expect(seen.withoutSteps).toBeGreaterThan(0);
    expect(seen.noneOfKind).toBeGreaterThan(60);
    expect(seen.waits).toBeGreaterThan(0);
    expect(seen.times).toBeGreaterThan(0);
    expect(seen.untimed).toBeGreaterThan(0);
  }, 60_000);

  it('is what it is today when nothing on the map is closed', () => {
    const NOTHING: WayfindingHeardClosures[] = [
      { paths: [], connectors: [] },
      { paths: ['gone'], connectors: new Set(['gone']) },
    ];
    fc.assert(
      fc.property(
        closableCaseArb,
        fc.array(fc.tuple(eventArb, fc.nat(6)), { minLength: 20, maxLength: 50 }),
        (given, events) => {
          const { kiosk: plain } = closable(given);
          let kiosk = plain;
          let [state, other] = [plain.rest, plain.rest];
          let atMs = 0;
          for (const [event, hears] of events) {
            atMs += event.do === 'wait' ? event.ms : 150;
            const offers = offered(plain.view(state));
            const action =
              event.do === 'offered'
                ? offers[event.pick % offers.length]
                : event.do === 'any'
                  ? event.action
                  : ({ kind: 'open' } as const);
            const next =
              action === undefined
                ? ({ kind: 'tick', atMs } as const)
                : ({ kind: 'act', action, atMs } as const);
            state = plain.step(state, next);
            other = kiosk.step(other, next);
            const closed = NOTHING[hears];
            if (closed !== undefined) {
              const round = kiosk.withClosures(other, closed);
              expect(round?.state).toBe(other);
              kiosk = round?.kiosk ?? kiosk;
              expect(kiosk.screen).toBe(plain.screen);
            }
            expect(other).toEqual(state);
            expect(kiosk.view(other)).toEqual(plain.view(state));
          }
        },
      ),
      { numRuns: 200 },
    );
  }, 30_000);
});
