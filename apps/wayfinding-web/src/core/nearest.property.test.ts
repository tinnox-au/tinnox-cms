// The rule of the nearest of a kind (`NearestAsked` in session.ts), held over random sequences of
// what a phone and a person do: fixes good, weak, rough, indoors and off every path; a position
// denied or timed out; "My position" chosen again; another way of travelling, a vehicle with and
// without a height; a closure that starts or ends; time that passes; and a phone whose clock is
// ahead of the server's, behind it, or set back.
//
// The map is the invented shopping centre with two defibrillators 80 m apart on the open ground,
// A to the west and B to the east, on a line whose two halves can each be closed; and its main
// door, which can be closed with the path beside it.
import fc from 'fast-check';
import { nearestWayfindingEmergency, type WayfindingProfileV2 } from '@tinnox/domain';
import { describe, expect, it } from 'vitest';
import {
  INITIAL_SESSION,
  isRoughFix,
  reduceSession,
  SESSION_LIMITS,
  viewSession,
  type Fix,
  type SessionEvent,
  type SessionState,
} from './session.ts';
import { checkSite } from './site.ts';
import { shoppingCentreDocument } from './site.test-support.ts';

const LAT = -30.00076;
const MID = 135.0056;
const east = (metres: number) => MID + metres / (111_320 * Math.cos((30 * Math.PI) / 180));
const EAST_HALF = 'outside-520_m85-610_m85';
const WEST_HALF = 'outside-490_m85-520_m85';
const START_PLACE = 'info-g';
// By the main door. With the door and this path closed, no defibrillator can be reached from
// BY_DOOR, and one can from ON, 8.6 m from it (the review of pull request 334).
const DOOR_PATH = 'outside-520_m40-560_m40';
const BY_DOOR = [135.0056454, -30.0003467] as const;
const ON = [135.0055567, -30.000356] as const;

interface Document {
  places: { features: { geometry: { coordinates: number[] }; properties: object }[] };
}
const loaded = (() => {
  const document = shoppingCentreDocument() as Document;
  const like = document.places.features[0];
  for (const [ref, name, metres] of [
    ['aed-a', 'A west', -40],
    ['aed-b', 'B east', 40],
  ] as const) {
    document.places.features.push({
      ...like,
      geometry: { type: 'Point', coordinates: [east(metres), LAT] },
      properties: { ref, level: 'outside', name, kind: 'aed', code: null, audience: 'public' },
    } as Document['places']['features'][number]);
  }
  const checked = checkSite({ kind: 'v2', document });
  if (!checked.ok) throw new Error(checked.faults.join('; '));
  return reduceSession(INITIAL_SESSION, { type: 'map_loaded', checked: checked.checked });
})();

type Step =
  | { readonly do: 'fix'; readonly x: number; readonly accuracyM: number; readonly afterMs: number }
  | { readonly do: 'fix_elsewhere'; readonly where: 'indoors' | 'off_map' | 'by_door' }
  | { readonly do: 'fail'; readonly reason: 'denied' | 'unsupported' | 'timeout' | 'unavailable' }
  | { readonly do: 'my_position' | 'track' | 'nearest' | 'start_place' }
  | { readonly do: 'mode'; readonly mode: 'walk' | 'step_free' | 'vehicle' }
  | { readonly do: 'height'; readonly heightM: number | null }
  | { readonly do: 'close'; readonly path: string | null; readonly forMs: number }
  | { readonly do: 'wait'; readonly ms: number }
  | { readonly do: 'clock'; readonly jumpMs: number };

const step: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.record({
      do: fc.constant('fix' as const),
      x: fc.constantFrom(-55, -30, -18, 5, 15, 30, 55),
      accuracyM: fc.constantFrom(5, 5, 45, 400),
      afterMs: fc.constantFrom(1000, 1000, 4000, 7000),
    }),
  },
  fc.record({
    do: fc.constant('fix_elsewhere' as const),
    where: fc.constantFrom('indoors' as const, 'off_map' as const, 'by_door' as const),
  }),
  fc.record({
    do: fc.constant('fail' as const),
    reason: fc.constantFrom(
      'denied' as const,
      'unsupported' as const,
      'timeout' as const,
      'unavailable' as const,
    ),
  }),
  {
    weight: 4,
    arbitrary: fc.record({
      do: fc.constantFrom(
        'my_position' as const,
        'track' as const,
        'nearest' as const,
        'nearest' as const,
        'start_place' as const,
      ),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      do: fc.constant('mode' as const),
      mode: fc.constantFrom('walk' as const, 'step_free' as const, 'vehicle' as const),
    }),
  },
  fc.record({ do: fc.constant('height' as const), heightM: fc.constantFrom(2, 3, null) }),
  {
    weight: 2,
    arbitrary: fc.record({
      do: fc.constant('close' as const),
      path: fc.constantFrom(EAST_HALF, WEST_HALF, DOOR_PATH, null),
      forMs: fc.constantFrom(30_000, 300_000),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      do: fc.constant('wait' as const),
      ms: fc.constantFrom(500, 3000, 20_000, 600_000),
    }),
  },
  fc.record({
    do: fc.constant('clock' as const),
    jumpMs: fc.constantFrom(-120_000, -8000, 120_000),
  }),
);

/** The way of travelling of a state, as the route finder takes it; null with no height yet. */
function profileOf(state: SessionState): WayfindingProfileV2 | null {
  if (state.mode !== 'vehicle') return { kind: state.mode };
  return state.heightM === null ? null : { kind: 'vehicle', heightM: state.heightM };
}
const waysOf = (state: SessionState) => JSON.stringify([profileOf(state), state.closed]);

/** What the route finder gives from a start for the ways of a state; `undefined` off every path. */
function finderGives(state: SessionState, from: Fix | string): string | null | undefined {
  const profile = profileOf(state);
  if (state.site === null || profile === null) return undefined;
  const found = nearestWayfindingEmergency(state.site.graph, {
    kind: 'aed',
    from:
      typeof from === 'string'
        ? { kind: 'place', ref: from }
        : {
            kind: 'position',
            level: 'outside',
            lon: from.lon,
            lat: from.lat,
            accuracyM: from.accuracyM,
            headingDeg: null,
          },
    profile,
    closed: state.closed,
  });
  return found.offMap === true ? undefined : found.ref;
}

const MAY_CHANGE = /may change\.$/;
/** What only the person can give: a start, or the vehicle's height. */
const ASKS = /Choose where you are\.|Enter the height of your vehicle|Is that in metres\?/;

/**
 * Runs the steps as the page would send them, and after each one checks the three things the rule
 * promises. `serverAheadMs` is the server's clock less the phone's at the start.
 */
function check(steps: readonly Step[], serverAheadMs: number): void {
  let state = reduceSession(loaded, { type: 'start_chosen', start: { kind: 'gps' } });
  let phone = 1_000_000;
  let server = phone + serverAheadMs;
  // What this test knows by itself, from the steps alone.
  /** The time of the newest fix the page holds: an older one is dropped. */
  let newest = -Infinity;
  /** Every fix on the line that the page took and can route from. */
  const usable: Fix[] = [];
  /** Those that say where the person is now: good, and taken since the question was last put. */
  let here: Fix[] = [];
  const put = (at: number | null) => {
    here =
      at === null
        ? []
        : usable.filter(
            (fix) =>
              fix.accuracyM <= SESSION_LIMITS.weakAccuracyM && fix.at > at - 5000 && fix.at <= at,
          );
  };
  const send = (event: SessionEvent): void => {
    const before = state;
    state = reduceSession(state, event);
    // The ways changed: the question is put again, at the phone's time.
    if (waysOf(before) !== waysOf(state)) put(phone);
    const trail = JSON.stringify(event.type === 'map_loaded' ? {} : event);
    const view = viewSession(state, phone);
    if (state.nearest === null) return;
    const place = state.destinationRef;
    if (place === null) {
      // 2. A place once found leaves the page only for "none can be reached", or with the page
      // asking the person for what only they can give.
      if (before.nearest !== null && before.destinationRef !== null) {
        const asks = state.nearest.answered !== null || ASKS.test(view.statusDetail ?? '');
        expect(asks, `${trail} lost the place and says: ${String(view.statusDetail)}`).toBe(true);
      }
      return;
    }
    const start = state.start?.kind === 'place' ? state.start.ref : state.fallbackRef;
    const fromStart = start === null ? [] : [finderGives(state, start)];
    // 3. The place named is one the route finder gives for the ways of now, from a position the
    // page was given or from the other start: never one worked out for other ways.
    const forTheseWays = [...usable.map((fix) => finderGives(state, fix)), ...fromStart];
    expect(forTheseWays, `${trail} names ${place} for other ways`).toContain(place);
    // 1. Named with no word that it may change, it is what the route finder gives from where the
    // person is now (a good fix since the question was last put) or from the other start.
    if (!MAY_CHANGE.test(view.statusDetail ?? '')) {
      const sure = [...here.map((fix) => finderGives(state, fix)), ...fromStart];
      expect(sure, `${trail} says ${place} as sure: ${String(view.statusDetail)}`).toContain(place);
    }
  };
  const fixAt = (lon: number, lat: number, accuracyM: number, onTheLine: boolean) => {
    const fix: Fix = { lon, lat, accuracyM, at: phone };
    const taken = fix.at >= newest;
    if (taken) {
      newest = fix.at;
      if (onTheLine && !isRoughFix(fix)) {
        usable.push(fix);
        if (accuracyM <= SESSION_LIMITS.weakAccuracyM) here.push(fix);
      }
    }
    send({ type: 'fix_received', fix });
  };
  for (const next of steps) {
    switch (next.do) {
      case 'fix':
        phone += next.afterMs;
        server += next.afterMs;
        fixAt(east(next.x), LAT, next.accuracyM, true);
        break;
      case 'fix_elsewhere':
        phone += 1000;
        server += 1000;
        if (next.where === 'indoors') fixAt(135.0039617, -29.9999, 5, false);
        else if (next.where === 'by_door') fixAt(...BY_DOOR, 5, true);
        else fixAt(135.02, -30.02, 5, false);
        break;
      case 'fail':
        if (next.reason === 'denied' || next.reason === 'unsupported') {
          // The fixes are forgotten: none of them says where the person is now.
          newest = -Infinity;
          put(null);
        }
        send({ type: 'position_failed', reason: next.reason });
        break;
      case 'my_position':
        put(phone);
        send({ type: 'start_chosen', start: { kind: 'gps' }, at: phone });
        break;
      case 'start_place':
        send({ type: 'start_chosen', start: { kind: 'place', ref: START_PLACE }, at: phone });
        break;
      case 'track':
        send({ type: 'tracking_requested' });
        break;
      case 'nearest':
        put(phone);
        send({ type: 'nearest_chosen', kind: 'aed', at: phone });
        break;
      case 'mode':
        send({ type: 'mode_chosen', mode: next.mode, at: phone });
        break;
      case 'height':
        send({ type: 'height_set', heightM: next.heightM, at: phone });
        break;
      case 'close':
        send({
          type: 'closures_set',
          closures:
            next.path === null
              ? []
              : [
                  {
                    pathRefs: [next.path],
                    // The path by the main door is closed with the door.
                    connectorRefs: next.path === DOOR_PATH ? ['door-main'] : [],
                    reason: 'works',
                    endsAtMs: server + next.forMs,
                  },
                ],
          now: server,
          at: phone,
        });
        break;
      case 'wait':
        phone += next.ms;
        server += next.ms;
        send({ type: 'closures_checked', now: server, at: phone });
        break;
      case 'clock':
        // The phone's clock alone: the server's goes on as it was.
        phone += next.jumpMs;
        break;
    }
  }
  // 4. "None can be reached" is not where the page stays while good fixes go on from a spot the
  // route finder gives a place from: it asks again within `noneAgainMs`, however near that spot
  // is to the one none could be reached from. Seven fixes a second apart at ON.
  if (state.nearest === null || state.start?.kind !== 'gps') return;
  phone = Math.max(phone, newest);
  for (let second = 0; second < 7; second += 1) {
    phone += 1000;
    server += 1000;
    fixAt(...ON, 5, true);
  }
  if (state.destinationRef === null && state.nearest.answered !== null) {
    const there = usable.at(-1);
    const gives = there === undefined ? undefined : finderGives(state, there);
    expect(gives ?? null, `stays at none where the route finder gives ${String(gives)}`).toBeNull();
  }
}

describe('the nearest of a kind, over any sequence of events', () => {
  it('names a place as sure only from where the person is now, always for the ways of now, and never drops one without asking', () => {
    fc.assert(
      fc.property(
        fc.array(step, { minLength: 1, maxLength: 30 }),
        fc.constantFrom(0, 240_000, -600_000),
        (steps, serverAheadMs) => {
          check(steps, serverAheadMs);
        },
      ),
      { numRuns: 300 },
    );
  });

  it('holds for the sequences of the reviews', () => {
    // Away for ten minutes, a closure ends on a server four minutes ahead, then beside B.
    check(
      [
        { do: 'close', path: EAST_HALF, forMs: 300_000 },
        { do: 'nearest' },
        { do: 'fix', x: -18, accuracyM: 5, afterMs: 1000 },
        { do: 'wait', ms: 600_000 },
        { do: 'fix', x: 15, accuracyM: 5, afterMs: 1000 },
      ],
      240_000,
    );
    // A clock set back, then the nearest asked for.
    check(
      [
        { do: 'fix', x: -18, accuracyM: 5, afterMs: 1000 },
        { do: 'clock', jumpMs: -120_000 },
        { do: 'nearest' },
      ],
      0,
    );
    // Denied, a vehicle with no height, and walking again.
    check(
      [
        { do: 'nearest' },
        { do: 'fix', x: -18, accuracyM: 5, afterMs: 1000 },
        { do: 'fail', reason: 'denied' },
        { do: 'mode', mode: 'vehicle' },
        { do: 'mode', mode: 'walk' },
      ],
      0,
    );
    // The door and the path by it closed: none from beside the door, one from 8.6 m on.
    check(
      [
        { do: 'close', path: DOOR_PATH, forMs: 300_000 },
        { do: 'nearest' },
        { do: 'fix_elsewhere', where: 'by_door' },
      ],
      0,
    );
    // A closure that starts on a rough fix.
    check(
      [
        { do: 'nearest' },
        { do: 'fix', x: -55, accuracyM: 5, afterMs: 1000 },
        { do: 'fix', x: -55, accuracyM: 400, afterMs: 7000 },
        { do: 'close', path: WEST_HALF, forMs: 300_000 },
      ],
      0,
    );
  });
});
