// A visitor, the phone and the map can change the trip in any order. Include the centre's hidden
// plant room, a kiosk, unknown references and different spellings of the same public reference.
import {
  isWayfindingEmergencyKind,
  wayfindingRefKey,
  type WayfindingMapV2,
} from '@tinnox/contracts';
import fc from 'fast-check';
import { expect, it } from 'vitest';
import { twoBuildings } from './buildings.test-support.ts';
import { INITIAL_SESSION, reduceSession, viewSession, type SessionEvent } from './session.ts';
import { checkedOf, shoppingCentreDocument } from './site.test-support.ts';

const document = shoppingCentreDocument() as WayfindingMapV2;
for (const { properties } of document.places.features)
  if (properties.ref === 'atm-g-1') properties.kind = 'kiosk';
const checked = checkedOf(document);
const load = { type: 'map_loaded', checked } as const;
const kinds = new Map(
  checked.map.places.features.map(({ properties }) => [properties.ref, properties.kind]),
);
const ordinary = [
  'info-g',
  'gate',
  'dock',
  'food-court',
  'shop-g-s05',
  'shop-l2-s01',
  'toilets-g',
  'toilets-l2',
];
const ref = fc.constantFrom(
  ...ordinary,
  'GATE',
  'FOOD-COURT',
  'atm-g-1',
  'plant-room',
  'unknown',
  'aed-g',
  'first-aid-g',
);
const event: fc.Arbitrary<SessionEvent> = fc.oneof(
  { weight: 8, arbitrary: ref.map((ref) => ({ type: 'stop_added' as const, ref })) },
  { weight: 3, arbitrary: ref.map((ref) => ({ type: 'destination_chosen' as const, ref })) },
  { weight: 2, arbitrary: ref.map((ref) => ({ type: 'stop_removed' as const, ref })) },
  ref.map((ref) => ({ type: 'start_chosen', start: { kind: 'place', ref } }) as const),
  fc.constantFrom<SessionEvent>(
    { type: 'next_stop', at: 1000 },
    { type: 'next_stop', at: 20_000 },
    { type: 'swap_requested' },
    { type: 'destination_chosen', ref: null },
    { type: 'nearest_chosen', kind: 'aed' },
    { type: 'nearest_chosen', kind: 'first_aid' },
    { type: 'start_chosen', start: { kind: 'gps' } },
    { type: 'mode_chosen', mode: 'step_free' },
    { type: 'fix_received', fix: { lon: 135.0056, lat: -30.00076, at: 1000, accuracyM: 5 } },
    load,
  ),
);

it('always has at most five distinct public non-kiosk stops, and later stops only after an ordinary destination', () => {
  fc.assert(
    fc.property(fc.array(event, { minLength: 1, maxLength: 35 }), (events) => {
      let state = reduceSession(INITIAL_SESSION, load);
      for (const action of events) {
        state = reduceSession(state, action);
        const { destinationRef, laterStopRefs } = state;
        const stops = destinationRef === null ? laterStopRefs : [destinationRef, ...laterStopRefs];
        expect(stops.length).toBeLessThanOrEqual(5);
        expect(new Set(stops.map(wayfindingRefKey)).size).toBe(stops.length);
        for (const stop of stops) {
          const kind = kinds.get(stop);
          expect(kind).toBeDefined();
          expect(kind).not.toBe('kiosk');
          if (kind !== undefined && isWayfindingEmergencyKind(kind))
            expect(laterStopRefs).toEqual([]);
        }
        if (destinationRef === null || state.nearest !== null) expect(laterStopRefs).toEqual([]);
      }
    }),
    { numRuns: 300 },
  );
});

// When Next stop is offered, by a model that keeps what the visitor has seen: the leg (the last
// start place and the stop) that last had a route, and whether a fix ever came.
// One building's lift is a stair here, so that avoiding steps takes routes away.
const buildings = twoBuildings();
for (const { properties } of buildings.connectors.features)
  if (properties.ref === 'west-lift')
    Object.assign(properties, { kind: 'stairs', step_free: false });
const stairs = { type: 'map_loaded', checked: checkedOf(buildings) } as const;
const trip: SessionEvent[] = [
  stairs,
  { type: 'destination_chosen', ref: 'west-1-toilet' },
  { type: 'stop_added', ref: 'west-g-library' },
  { type: 'stop_added', ref: 'east-1-toilet' },
];
const stop = fc.constantFrom(
  'west-g-library',
  'west-1-toilet',
  'west-g-entrance',
  'east-1-toilet',
  'east-g-library',
  'east-2-office',
  'roof-cafe',
);
/** In the courtyard, in either building, on no path, and far away. */
const fix = fc
  .record({
    x: fc.constantFrom(-93, -18, 0, 18, 60, 105, 2000),
    accuracyM: fc.constantFrom(5, 45, 65, 1500),
  })
  .map(({ x, accuracyM }) => ({ lon: 135 + x / 100_000, lat: -30, accuracyM }));
const walk: fc.Arbitrary<SessionEvent> = fc.oneof(
  { weight: 5, arbitrary: stop.map((ref) => ({ type: 'stop_added' as const, ref })) },
  { weight: 2, arbitrary: stop.map((ref) => ({ type: 'destination_chosen' as const, ref })) },
  { weight: 2, arbitrary: stop.map((ref) => ({ type: 'stop_removed' as const, ref })) },
  { weight: 2, arbitrary: stop.map((ref) => ({ type: 'level_shown' as const, ref })) },
  stop.map((ref) => ({ type: 'start_chosen', start: { kind: 'place', ref } }) as const),
  {
    weight: 4,
    arbitrary: fix.map((fix) => ({ type: 'fix_received' as const, fix: { ...fix, at: 0 } })),
  },
  {
    weight: 6,
    arbitrary: fc.constantFrom<SessionEvent>(
      { type: 'next_stop', at: 0 },
      { type: 'swap_requested' },
      { type: 'start_chosen', start: { kind: 'gps' } },
      { type: 'mode_chosen', mode: 'step_free' },
      { type: 'mode_chosen', mode: 'walk' },
      { type: 'mode_chosen', mode: 'vehicle' },
      { type: 'position_failed', reason: 'denied' },
      { type: 'level_shown', ref: 'east-2' },
      { type: 'level_shown', ref: 'west-1' },
    ),
  },
);

it('offers Next stop where the visitor may be at the stop, then always has a start, and moves the map for no fix', () => {
  const offered = new Map<string, number>();
  fc.assert(
    fc.property(fc.array(walk, { minLength: 5, maxLength: 30, size: 'max' }), (events) => {
      let state = trip.reduce(reduceSession, INITIAL_SESSION);
      let seen = '';
      let anyFix = false;
      for (const [index, event] of events.entries()) {
        // Each fix is ten seconds after what came before, so that it always decides.
        const at = index * 10_000;
        const action =
          event.type === 'fix_received'
            ? { ...event, fix: { ...event.fix, at } }
            : { ...event, at };
        const before = state;
        const may = viewSession(before, at).canAdvance;
        state = reduceSession(state, action);
        const { plan } = state;
        const leg = JSON.stringify([state.fallbackRef, state.destinationRef]);
        if (plan.kind === 'route' || plan.kind === 'arrived') seen = leg;
        if (action.type === 'fix_received') anyFix = true;
        const expected =
          state.laterStopRefs.length > 0 &&
          (['route', 'arrived', 'indoors', 'off_map'].includes(plan.kind) ||
            (plan.kind === 'needs_position' && anyFix) ||
            (plan.kind === 'no_route' && seen === leg));
        expect(viewSession(state, at).canAdvance).toBe(expected);
        if (expected) offered.set(plan.kind, (offered.get(plan.kind) ?? 0) + 1);

        if (action.type === 'next_stop') {
          if (!may) expect(state).toBe(before);
          else {
            expect(state.fallbackRef).toBe(before.destinationRef);
            expect(state.destinationRef).toBe(before.laterStopRefs[0]);
            expect(['route', 'no_route', 'arrived']).toContain(plan.kind);
          }
        }
        if (plan.kind === 'route' && state.mode === 'step_free')
          for (const { ref } of plan.route.changes) expect(ref).not.toBe('west-lift');
        if (action.type === 'mode_chosen' && action.mode !== before.mode && plan.kind === 'route') {
          expect(state.selectedStep).toBe(0);
          expect(state.shownLevel).toBe(plan.steps[0]?.level.ref);
        }
        // Only the first route of a new trip moves the map with a fix.
        if (action.type === 'fix_received' && state.routeKey === before.routeKey)
          expect(state.shownLevel).toBe(before.shownLevel);
      }
    }),
    { numRuns: 1000 },
  );
  // No place of this map is outdoors, to arrive at.
  for (const kind of ['route', 'indoors', 'off_map', 'needs_position', 'no_route'])
    expect(offered.get(kind) ?? 0, kind).toBeGreaterThan(20);
});
