// "Nearest defibrillator" and "Nearest first aid" on the phone page (plan step 5.5, record 14.45):
// one press, then the way to it from where the person is. The map is the shopping centre test
// site, whose one defibrillator is on the ground level, with one more on level 2 and one by the
// outdoor parking.
import { describe, expect, it } from 'vitest';
import type { CheckedWayfindingMap } from '@tinnox/domain';
import {
  destinationAsked,
  INITIAL_SESSION,
  reduceSession,
  viewSession,
  type SessionEvent,
  type SessionState,
} from './session.ts';
import { checkSite } from './site.ts';
import { devChecked, shoppingCentreDocument } from './site.test-support.ts';

interface Document {
  places: { features: { geometry: { coordinates: number[] }; properties: object }[] };
}
function centre(...more: { ref: string; level: string; name: string; at: number[] }[]) {
  const document = shoppingCentreDocument() as Document;
  const like = document.places.features[0];
  for (const { ref, level, name, at } of more) {
    document.places.features.push({
      ...like,
      geometry: { type: 'Point', coordinates: at },
      properties: { ref, level, name, kind: 'aed', code: null, audience: 'public' },
    } as Document['places']['features'][number]);
  }
  const checked = checkSite({ kind: 'v2', document });
  if (!checked.ok) throw new Error(checked.faults.join('; '));
  return checked.checked;
}
const UPSTAIRS = {
  ref: 'aed-l2',
  level: 'l2',
  name: 'Level 2 lobby',
  at: [135.0043407, -29.9998876],
};
const PARKING = {
  ref: 'aed-out',
  level: 'outside',
  name: 'Car park',
  at: [135.0062722, -30.0007509],
};

const run = (events: readonly SessionEvent[], from: SessionState = INITIAL_SESSION) =>
  events.reduce(reduceSession, from);
const load = (checked: CheckedWayfindingMap): SessionEvent => ({ type: 'map_loaded', checked });
const from = (ref: string): SessionEvent => ({
  type: 'start_chosen',
  start: { kind: 'place', ref },
});
const NEAREST: SessionEvent = { type: 'nearest_chosen', kind: 'aed' };
const GPS: SessionEvent = { type: 'start_chosen', start: { kind: 'gps' } };
const TRACK: SessionEvent = { type: 'tracking_requested' };
const fix = (lon: number, lat: number, time: number, accuracyM = 5): SessionEvent => ({
  type: 'fix_received',
  fix: { lon, lat, accuracyM, at: time },
});
const close = (...connectorRefs: string[]): SessionEvent => ({
  type: 'closures_set',
  closures: [{ pathRefs: [], connectorRefs, reason: 'works', endsAtMs: 1000 }],
  now: 0,
});
const DOORS = ['door-main', 'door-east', 'door-exit', 'door-staff', 'ramp-b1'];

describe('the nearest defibrillator', () => {
  const site = load(centre(UPSTAIRS, PARKING));

  it('is the one the least walking takes the person to, from the start they chose', () => {
    expect(run([site, from('info-g'), NEAREST]).destinationRef).toBe('aed-g');
    const upstairs = run([site, from('shop-l2-s08'), NEAREST]);
    expect(upstairs.destinationRef).toBe('aed-l2');
    expect(upstairs.plan.kind).toBe('route');
    expect(viewSession(upstairs, 0)).toMatchObject({
      status: 'Nearest defibrillator: Level 2 lobby',
      emergencyCall: 'In an emergency, call 000.',
    });
    // Another start: the nearest from there.
    expect(run([from('info-g')], upstairs).destinationRef).toBe('aed-g');
  });

  it('waits for a start, and says what it waits for', () => {
    const asked = run([site, NEAREST]);
    expect(asked.destinationRef).toBeNull();
    expect(destinationAsked(asked)).toBe(true);
    expect(viewSession(asked, 0)).toMatchObject({
      status: 'Nearest defibrillator',
      statusDetail: 'Choose where you are.',
      destinationName: 'Nearest defibrillator',
      emergencyCall: 'In an emergency, call 000.',
    });
    expect(run([from('info-g')], asked).destinationRef).toBe('aed-g');
  });

  it('says so when none can be reached, and why that may be', () => {
    const outside = [load(centre()), from('space-494s')];
    const shut = run([...outside, close(...DOORS), NEAREST]);
    expect(shut.destinationRef).toBeNull();
    expect(destinationAsked(shut)).toBe(false);
    expect(viewSession(shut, 0)).toMatchObject({
      status: 'There is no route to a defibrillator from here.',
      statusDetail: 'Some paths are closed for now.',
      emergencyCall: 'In an emergency, call 000.',
    });
    const stepFree = run([{ type: 'mode_chosen', mode: 'step_free' }], shut);
    expect(viewSession(stepFree, 0).statusDetail).toBe(
      'Choose Walking to allow steps. Some paths are closed for now.',
    );
    // The closure ends: the way is there again, with no press.
    expect(run([{ type: 'closures_checked', now: 1000 }], shut).destinationRef).toBe('aed-g');
  });

  it('is asked for on foot, and keeps "Avoid steps"', () => {
    const start = [site, from('info-g')];
    expect(run([...start, { type: 'mode_chosen', mode: 'vehicle' }, NEAREST]).mode).toBe('walk');
    const stepFree = run([...start, { type: 'mode_chosen', mode: 'step_free' }, NEAREST]);
    expect([stepFree.mode, stepFree.destinationRef]).toEqual(['step_free', 'aed-g']);
  });

  it('is found from the position, and then does not change while the person walks to it', () => {
    const asked = run([site, from('info-g'), GPS, TRACK, NEAREST]);
    // No position yet: from the last start.
    expect(asked.destinationRef).toBe('aed-g');
    const walking = run([fix(135.0061, -30.00076, 1)], asked);
    expect(walking.destinationRef).toBe('aed-out');
    // Fixes nearer another one, a rough one, and one indoors leave it be.
    const later = run(
      [
        fix(135.0051, -30.00076, 2000),
        fix(135.0051, -30.00076, 9000, 400),
        fix(135.0039617, -29.9999, 18_000),
      ],
      walking,
    );
    expect(later.destinationRef).toBe('aed-out');
  });

  it.each([
    ['off the map', fix(135.02, -30.02, 1)],
    ['too rough to go by', fix(135.0061, -30.00076, 1, 400)],
    ['indoors', fix(135.0039617, -29.9999, 1)],
  ])('is not found from a position %s: the start before it stands', (_, unusable) => {
    // From level 2 the nearest is there; from any of these positions it would be another.
    const asked = run([site, from('shop-l2-s08'), GPS, TRACK, NEAREST, unusable]);
    expect(asked.destinationRef).toBe('aed-l2');
    // With no start before it, the next good one is waited for.
    const waiting = run([site, GPS, TRACK, NEAREST, unusable]);
    expect(waiting.destinationRef).toBeNull();
    expect(destinationAsked(waiting)).toBe(true);
    expect(run([fix(135.0061, -30.00076, 60_000)], waiting).destinationRef).toBe('aed-out');
  });

  it('is not said to be out of reach when not all of a great many were tried', () => {
    const many = Array.from({ length: 130 }, (_, n) => ({
      ref: `far-${String(n)}`,
      level: 'l2',
      name: `AED ${String(n)}`,
      at: UPSTAIRS.at,
    }));
    const shut = run([load(centre(...many)), from('space-494s'), close(...DOORS), NEAREST]);
    expect(viewSession(shut, 0).status).toBe('No route to a defibrillator was found.');
  });

  it('is looked for again from the next position when none could be reached from the last', () => {
    // The way along the main road is closed, and every door but the west one, which is an exit.
    const cut: SessionEvent = {
      type: 'closures_set',
      closures: [
        {
          pathRefs: ['outside-430_m40-470_m40', 'outside-560_95-400_95'],
          connectorRefs: ['door-east', 'door-staff', 'ramp-b1'],
          reason: 'works',
          endsAtMs: 60_000,
        },
      ],
      now: 0,
    };
    const east = run([load(centre()), GPS, TRACK, cut, NEAREST, fix(135.0051, -30.00076, 1)]);
    expect(viewSession(east, 1).status).toBe('There is no route to a defibrillator from here.');
    // Past the closure: the main door can be reached from there.
    expect(run([fix(135.0034, -30.00036, 20_000)], east).destinationRef).toBe('aed-g');
  });

  it('waits for a position when there is no start to use instead', () => {
    const asked = run([site, GPS, TRACK, NEAREST]);
    expect(destinationAsked(asked)).toBe(true);
    expect(viewSession(asked, 0).statusDetail).toBe('Waiting for your position.');
    expect(run([fix(135.0061, -30.00076, 1)], asked).destinationRef).toBe('aed-out');
  });

  it('is over once the person chooses a place, or swaps the two', () => {
    const asked = run([site, from('info-g'), NEAREST]);
    const chosen = run([{ type: 'destination_chosen', ref: 'shop-l2-s08' }], asked);
    expect(viewSession(chosen, 0)).toMatchObject({
      status: 'Route to Teal Tea Bar',
      emergencyCall: null,
    });
    expect(run([from('entrance-main')], chosen).destinationRef).toBe('shop-l2-s08');
    const swapped = run([{ type: 'swap_requested' }], asked);
    expect([swapped.start, swapped.destinationRef]).toEqual([
      { kind: 'place', ref: 'aed-g' },
      'info-g',
    ]);
  });

  it('is told to call 000 for a route to one chosen by its name as well', () => {
    const chosen = run([site, from('info-g'), { type: 'destination_chosen', ref: 'first-aid-g' }]);
    expect(viewSession(chosen, 0)).toMatchObject({
      status: 'Route to First Aid',
      emergencyCall: 'In an emergency, call 000.',
    });
  });

  it('asks a vehicle’s height on a map with no path to walk', () => {
    const yard = run([load(devChecked()), NEAREST]);
    expect(yard.mode).toBe('vehicle');
    expect(viewSession(yard, 0).statusDetail).toContain('Enter the height of your vehicle');
    const known = run([{ type: 'height_set', heightM: 3.5 }], yard);
    expect(viewSession(known, 0).status).toBe('There is no route to a defibrillator from here.');
  });
});
