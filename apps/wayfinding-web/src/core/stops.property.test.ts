// A visitor, the phone and the map can change the trip in any order. Include the centre's hidden
// plant room, a kiosk, unknown references and different spellings of the same public reference.
import {
  isWayfindingEmergencyKind,
  wayfindingRefKey,
  type WayfindingMapV2,
} from '@tinnox/contracts';
import fc from 'fast-check';
import { expect, it } from 'vitest';
import { INITIAL_SESSION, reduceSession, type SessionEvent } from './session.ts';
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
