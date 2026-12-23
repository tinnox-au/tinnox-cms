import fc from 'fast-check';
import {
  WAYFINDING_KIOSK_KEY_ROWS,
  WAYFINDING_V2_CATEGORIES,
  WayfindingKioskActionSchema,
  WayfindingKioskViewSchema,
  WayfindingRefSchema,
  type WayfindingKioskAction,
  type WayfindingKioskView,
} from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { checkWayfindingMapV2 } from './wayfinding-check-v2.ts';
import {
  prepareWayfindingKioskV2,
  WAYFINDING_KIOSK_CAP_MS,
  type WayfindingKiosk,
  type WayfindingKioskState,
} from './wayfinding-kiosk.ts';
import { buildMap, tidyArb, twoLevelMap } from './wayfinding-maps.test-support.ts';
import { deriveWayfindingPublicMap } from './wayfinding-public.ts';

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
function expectAddress(view: WayfindingKioskView, here: string): void {
  if (view.screen !== 'route' || view.code === null) return;
  expect(view.code.length).toBeLessThanOrEqual(1024);
  expect(view.code.startsWith(`${LINK}&`)).toBe(true);
  const match = /^&from=([^&]*)&to=([^&]*)(&step-free=1)?$/.exec(view.code.slice(LINK.length));
  expect(match).not.toBeNull();
  const [, from, to, stepFree] = match ?? [];
  expect(from).toBe(here);
  expect(to).toBe(view.to.ref);
  expect(WayfindingRefSchema.safeParse(to).success).toBe(true);
  expect(stepFree !== undefined).toBe(view.avoidSteps?.on === true);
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
