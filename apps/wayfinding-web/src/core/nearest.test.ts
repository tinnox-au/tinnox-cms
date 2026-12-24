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
  SESSION_LIMITS,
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

  describe('when none could be reached from the last position', () => {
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

    it('is looked for again from the next position', () => {
      expect(viewSession(east, 1).status).toBe('There is no route to a defibrillator from here.');
      // Past the closure: the main door can be reached from there.
      expect(run([fix(135.0034, -30.00036, 20_000)], east).destinationRef).toBe('aed-g');
    });

    it('is not looked for again with every fix: at most once in five seconds', () => {
      // Each asking is up to 120 routes: on the largest map, with four out of reach, a quarter
      // of a second of a slow phone's work for every fix, one a second (record 14.51).
      // One and four seconds after the fix that none could be reached from: the answer stands.
      const soon = run([fix(135.00515, -30.00076, 1001), fix(135.00505, -30.00076, 4001)], east);
      expect(soon.nearest).toBe(east.nearest);
      expect(viewSession(soon, 4001).status).toBe(
        'There is no route to a defibrillator from here.',
      );
      // Five seconds after it: asked again, from the fix of then, wherever that is.
      const later = run([fix(135.00505, -30.00076, 5001)], soon);
      expect(later.nearest?.origin?.fix.at).toBe(5001);
      expect(run([fix(135.0034, -30.00036, 20_000)], soon).destinationRef).toBe('aed-g');
    });

    it('is found within five seconds from fixes a few metres on, where there is a way', () => {
      // The main door and one path are closed. From the first position none can be reached;
      // 8.6 m from it the route finder gives the one on Ground, 206 m away. How far a fix is
      // from the last says nothing: nine metres can be the other side of what is closed.
      const shut: SessionEvent = {
        type: 'closures_set',
        closures: [
          {
            pathRefs: ['outside-520_m40-560_m40'],
            connectorRefs: ['door-main'],
            reason: 'works',
            endsAtMs: 600_000,
          },
        ],
        now: 0,
      };
      const here = (time: number, accuracyM: number) =>
        fix(135.0056454, -30.0003467, time, accuracyM);
      const on = (time: number) => fix(135.0055567, -30.000356, time);
      for (const accuracyM of [40, 25, 5]) {
        const none = run([load(centre()), GPS, TRACK, shut, NEAREST, here(1000, accuracyM)]);
        expect(viewSession(none, 1000).status).toBe(
          'There is no route to a defibrillator from here.',
        );
        const walked = run([2000, 3000, 4000, 5000, 6000].map(on), none);
        expect(walked.destinationRef, `after ± ${String(accuracyM)} m`).toBe('aed-g');
        expect(viewSession(walked, 6000)).toMatchObject({
          status: 'Nearest defibrillator: Defibrillator (AED)',
          summary: { distance: '206 m' },
        });
      }
    });

    it('is looked for again where the person is, when the ways change or it is pressed again', () => {
      const still = run([fix(135.00515, -30.00076, 1000)], east);
      const pressed = run([{ type: 'nearest_chosen', kind: 'aed', at: 1500 }], still);
      expect(pressed.nearest?.origin?.fix.at).toBe(1000);
      const open = run([{ type: 'closures_set', closures: [], now: 0, at: 1500 }], still);
      expect(open.destinationRef).toBe('aed-g');
      expect(open.nearest?.origin?.fix.at).toBe(1000);
    });
  });

  describe('from a position that may not be where the person is', () => {
    // Two on the open ground, 80 m apart on one line: A to the west, B to the east.
    const LAT = -30.00076;
    const MID = 135.0056;
    const east = (metres: number) => MID + metres / (111_320 * Math.cos((30 * Math.PI) / 180));
    const pair = load(
      centre(
        { ref: 'aed-a', level: 'outside', name: 'A west', at: [east(-40), LAT] },
        { ref: 'aed-b', level: 'outside', name: 'B east', at: [east(40), LAT] },
      ),
    );
    const at = (metres: number, time: number, accuracyM = 5) =>
      fix(east(metres), LAT, time, accuracyM);
    const said = (state: SessionState, now: number) => {
      const { status, statusDetail } = viewSession(state, now);
      return [state.destinationRef, status, statusDetail];
    };

    it('answers from a weak first fix, and once more from the good one that follows', () => {
      // The person stands 22 m from A. The first fix is 40 m east of them, good to 45 m.
      const weak = run([pair, GPS, TRACK, NEAREST, at(22, 1000, 45)]);
      expect(said(weak, 1000)).toEqual([
        'aed-b',
        'Nearest defibrillator: B east',
        'GPS is weak, so this may change.',
      ]);
      const good = run([at(-18, 4000)], weak);
      expect(said(good, 4000)).toEqual(['aed-a', 'Nearest defibrillator: A west', null]);
      // From here on it is theirs: walking past the middle, a weak fix and a rough one change nothing.
      const walked = run([at(10, 30_000), at(30, 40_000, 45), at(30, 50_000, 400)], good);
      expect(walked.destinationRef).toBe('aed-a');
    });

    it('does not keep an answer from a fix that came before it was asked for', () => {
      // The page was away for ten minutes and still holds where the person was then.
      const back = run([pair, GPS, TRACK, at(15, 1), TRACK, NEAREST]);
      expect(said(back, 600_000)).toEqual([
        'aed-b',
        'Nearest defibrillator: B east',
        'This is from your last position and may change.',
      ]);
      const here = run([at(-15, 601_000)], back);
      expect(said(here, 601_000)).toEqual(['aed-a', 'Nearest defibrillator: A west', null]);
      expect(run([at(15, 640_000)], here).destinationRef).toBe('aed-a');
    });

    it('says each answer once: the words change only when the answer does', () => {
      const states = [
        at(22, 1000, 45),
        at(24, 2000, 45),
        at(-18, 4000),
        at(-10, 5000),
        at(20, 9000),
      ].reduce<SessionState[]>(
        (seen, event) => [...seen, reduceSession(seen.at(-1) ?? INITIAL_SESSION, event)],
        [run([pair, GPS, TRACK, NEAREST])],
      );
      const words = states.map((state) => said(state, 9000).slice(1).join(' | '));
      expect(words.filter((line, n) => line !== words[n - 1])).toEqual([
        'Nearest defibrillator | Waiting for your position.',
        'Nearest defibrillator: B east | GPS is weak, so this may change.',
        'Nearest defibrillator: A west | ',
      ]);
    });

    it('is asked again when the position is chosen as the start again', () => {
      const walked = run([pair, GPS, TRACK, NEAREST, at(-18, 1000), at(15, 60_000)]);
      expect(walked.destinationRef).toBe('aed-a');
      const again = run([GPS], walked);
      expect(said(again, 60_000)).toEqual([
        'aed-b',
        'Nearest defibrillator: B east',
        'This is from your last position and may change.',
      ]);
      expect(said(run([at(16, 61_000)], again), 61_000)[2]).toBeNull();
    });

    // With no kiosk and no place chosen as the start, there is nothing to go back to.
    it.each(['denied', 'unsupported', 'insecure'] as const)(
      'keeps the last place, as one that may change, when the position is lost (%s) and there is no other start',
      (reason) => {
        const found = run([pair, GPS, TRACK, NEAREST, at(-18, 1000)]);
        expect(found.destinationRef).toBe('aed-a');
        const lost = run([{ type: 'position_failed', reason }], found);
        expect(said(lost, 2000)).toEqual([
          'aed-a',
          'Nearest defibrillator: A west',
          'Tap “Show my position” to start the route from where you are. This is from your last position and may change.',
        ]);
        // The next usable position works it out again.
        expect(run([at(15, 5000)], lost).destinationRef).toBe('aed-b');
      },
    );

    it('keeps the last place when the position is chosen as the start again on a rough fix', () => {
      const rough = run([pair, GPS, TRACK, NEAREST, at(-18, 1000), at(15, 60_000, 400)]);
      expect(rough.destinationRef).toBe('aed-a');
      const again = run([GPS], rough);
      expect(said(again, 60_000)).toEqual([
        'aed-a',
        'Nearest defibrillator: A west',
        'Waiting for a more precise position. This is from your last position and may change.',
      ]);
      const here = run([at(15, 61_000)], again);
      expect(said(here, 61_000)).toEqual(['aed-b', 'Nearest defibrillator: B east', null]);
    });

    it('does not take a place chosen by its name, or the nearest of another kind, for the answer', () => {
      const chosen = run([pair, GPS, TRACK, { type: 'destination_chosen', ref: 'aed-b' }]);
      expect(chosen.destinationRef).toBe('aed-b');
      expect(said(run([NEAREST], chosen), 0)).toEqual([
        null,
        'Nearest defibrillator',
        'Waiting for your position.',
      ]);
      const lost = run([
        pair,
        GPS,
        TRACK,
        NEAREST,
        at(-18, 1000),
        { type: 'position_failed', reason: 'denied' },
      ]);
      // Another kind is worked out from the same last position: never the place of the kind before.
      const other = run([{ type: 'nearest_chosen', kind: 'first_aid' }], lost);
      expect(other.destinationRef).not.toBe('aed-a');
      expect(other.site?.destinations.find(({ ref }) => ref === other.destinationRef)?.kind).toBe(
        other.destinationRef === null ? undefined : 'first_aid',
      );
    });

    it('takes a good fix of a few seconds ago for where the person is', () => {
      const pressed = (time: number): SessionEvent => ({
        type: 'nearest_chosen',
        kind: 'aed',
        at: time,
      });
      // Asked half a second after a live fix: the answer is theirs at once, and stays.
      const live = run([pair, GPS, TRACK, at(-18, 1000), pressed(1500)]);
      expect(said(live, 1500)).toEqual(['aed-a', 'Nearest defibrillator: A west', null]);
      expect(run([at(15, 2500)], live).destinationRef).toBe('aed-a');
      // The limit is 5 seconds, to the millisecond.
      expect(SESSION_LIMITS.freshFixMs).toBe(5000);
      expect(said(run([pair, GPS, TRACK, at(-18, 1000), pressed(5999)]), 5999)[2]).toBeNull();
      // Asked after the limit, the same fix is the last position only.
      const late = run([pair, GPS, TRACK, at(-18, 1000), pressed(6000)]);
      expect(said(late, 7000)[2]).toBe('This is from your last position and may change.');
      expect(run([at(15, 7000)], late).destinationRef).toBe('aed-b');
      // The same for the position chosen as the start again.
      const again = run(
        [{ type: 'start_chosen', start: { kind: 'gps' }, at: 60_400 }],
        run([pair, GPS, TRACK, NEAREST, at(-18, 1000), at(15, 60_000)]),
      );
      expect(said(again, 60_400)).toEqual(['aed-b', 'Nearest defibrillator: B east', null]);
      expect(run([at(-18, 61_000)], again).destinationRef).toBe('aed-b');
    });

    it('does not keep an answer worked out again, for another way of travelling, from an old fix', () => {
      const found = run([pair, GPS, TRACK, NEAREST, at(-18, 1000)]);
      expect(said(found, 1000)).toEqual(['aed-a', 'Nearest defibrillator: A west', null]);
      // Ten minutes away, then "Avoid steps": the answer is from where the person was.
      const away = run([{ type: 'mode_chosen', mode: 'step_free', at: 600_000 }], found);
      expect(said(away, 600_000)).toEqual([
        'aed-a',
        'Nearest defibrillator: A west',
        'This is from your last position and may change.',
      ]);
      expect(run([at(15, 601_000)], away).destinationRef).toBe('aed-b');
      // A closure that ends while the page is away does the same.
      const works: SessionEvent = {
        type: 'closures_set',
        closures: [
          {
            pathRefs: ['outside-560_95-400_95'],
            connectorRefs: [],
            reason: 'works',
            endsAtMs: 300_000,
          },
        ],
        now: 0,
      };
      const closed = run([pair, works, GPS, TRACK, NEAREST, at(-18, 1000)]);
      const ended = run([{ type: 'closures_checked', now: 600_000, at: 600_000 }], closed);
      expect(said(ended, 600_000)[2]).toBe('This is from your last position and may change.');
      expect(run([at(15, 601_000)], ended).destinationRef).toBe('aed-b');
      // With the fixes still coming, the answer for the new way is theirs at once.
      const walking = run(
        [at(-18, 599_800), { type: 'mode_chosen', mode: 'step_free', at: 600_000 }],
        found,
      );
      expect(said(walking, 600_000)).toEqual(['aed-a', 'Nearest defibrillator: A west', null]);
      expect(run([at(15, 601_000)], walking).destinationRef).toBe('aed-a');
    });

    // The two halves of the line between A and B: with the east one closed only A can be reached
    // from the west half, and with the west one closed B is the nearest from everywhere on foot.
    const EAST_HALF = 'outside-520_m85-610_m85';
    const WEST_HALF = 'outside-490_m85-520_m85';
    const closing = (path: string, endsAtMs: number, serverNow: number, phoneNow: number) =>
      ({
        type: 'closures_set',
        closures: [{ pathRefs: [path], connectorRefs: [], reason: 'works', endsAtMs }],
        now: serverNow,
        at: phoneNow,
      }) satisfies SessionEvent;
    const CAVEAT = 'This is from your last position and may change.';

    it('judges fixes by the phone’s clock when the server’s is four minutes ahead of it', () => {
      const found = run([
        pair,
        closing(EAST_HALF, 400_000, 240_500, 500),
        GPS,
        TRACK,
        { type: 'nearest_chosen', kind: 'aed', at: 600 },
        at(-18, 1000),
      ]);
      expect(said(found, 1000)).toEqual(['aed-a', 'Nearest defibrillator: A west', null]);
      // The closure ends while the visitor is away; then they stand beside B.
      const back = run([{ type: 'closures_checked', now: 840_000, at: 600_000 }], found);
      expect(said(back, 600_000)).toEqual(['aed-a', 'Nearest defibrillator: A west', CAVEAT]);
      const beside = run([at(15, 601_000), at(15, 602_000), at(15, 603_000)], back);
      expect(said(beside, 603_000)).toEqual(['aed-b', 'Nearest defibrillator: B east', null]);
    });

    it('judges fixes by the phone’s clock when the server’s is ten minutes behind it', () => {
      const found = run([
        pair,
        closing(EAST_HALF, 500_000, 400_000, 1_000_000),
        GPS,
        TRACK,
        { type: 'nearest_chosen', kind: 'aed', at: 1_000_100 },
        at(-18, 1_000_500),
      ]);
      expect(said(found, 1_000_500)[2]).toBeNull();
      // 200 seconds later the closure has ended: the fix is as old as that.
      const ended = run([{ type: 'closures_checked', now: 600_500, at: 1_200_500 }], found);
      expect(said(ended, 1_200_500)).toEqual(['aed-a', 'Nearest defibrillator: A west', CAVEAT]);
    });

    it('does not take a fix dated after the press for a fresh one: the clock was set back', () => {
      const pressed = run([
        pair,
        GPS,
        TRACK,
        at(-18, 100_000),
        { type: 'nearest_chosen', kind: 'aed', at: 50_000 },
      ]);
      expect(said(pressed, 50_000)).toEqual(['aed-a', 'Nearest defibrillator: A west', CAVEAT]);
    });

    it('keeps "may change" on an answer from an old fix when the next fix is rough', () => {
      // With nothing else to start from.
      const old = run([pair, GPS, TRACK, at(15, 1), TRACK, NEAREST]);
      expect(said(old, 600_000)[2]).toBe(CAVEAT);
      expect(said(run([at(15, 600_000, 400)], old), 600_000)).toEqual([
        'aed-b',
        'Nearest defibrillator: B east',
        `Waiting for a more precise position. ${CAVEAT}`,
      ]);
      // With an earlier start, whose own nearest is another one: the route is drawn from it.
      const started = run([pair, from('info-g'), GPS, TRACK, at(15, 1), TRACK, NEAREST]);
      const rough = run([at(15, 600_000, 400)], started);
      expect(rough.destinationRef).toBe('aed-b');
      expect(run([pair, from('info-g'), NEAREST]).destinationRef).not.toBe('aed-b');
      expect(said(rough, 600_000)[2]).toMatch(
        /^From .*Waiting for a more precise position\. This is from your last position and may change\.$/,
      );
    });

    it('says "may change", and to choose a start, of a kept place when a fix is off every path', () => {
      const kept = run([
        pair,
        GPS,
        TRACK,
        NEAREST,
        at(-18, 1000),
        { type: 'position_failed', reason: 'denied' },
      ]);
      expect(said(run([fix(135.02, -30.02, 5000)], kept), 5000)).toEqual([
        'aed-a',
        'No road or path you can use is near you.',
        `No route to A west from here. Choose where you are. ${CAVEAT}`,
      ]);
    });

    it('finds the kept place again after a vehicle with no height, from the last position', () => {
      const kept = run([
        pair,
        GPS,
        TRACK,
        NEAREST,
        at(-18, 1000),
        { type: 'position_failed', reason: 'denied' },
      ]);
      const vehicle = run([{ type: 'mode_chosen', mode: 'vehicle', at: 9000 }], kept);
      expect(said(vehicle, 9000)).toEqual([
        null,
        'Nearest defibrillator',
        'Enter the height of your vehicle in metres, to find roads it fits under.',
      ]);
      const walking = run([{ type: 'mode_chosen', mode: 'walk', at: 9500 }], vehicle);
      expect(said(walking, 9500).slice(0, 2)).toEqual(['aed-a', 'Nearest defibrillator: A west']);
      expect(said(walking, 9500)[2]).toContain(CAVEAT);
    });

    it('works a kept place out again for the ways of now, and names none it cannot work out', () => {
      const rough = run([pair, GPS, TRACK, NEAREST, at(-55, 1000), at(-55, 60_000, 400)]);
      expect(said(rough, 60_000)).toEqual([
        'aed-a',
        'Nearest defibrillator: A west',
        'Waiting for a more precise position.',
      ]);
      // The half A is on closes while the fix is rough: A is no longer the one to name.
      const closed = run([closing(WEST_HALF, 900_000, 61_000, 61_000)], rough);
      expect(said(closed, 61_000)).toEqual([
        'aed-b',
        'Nearest defibrillator: B east',
        `Waiting for a more precise position. ${CAVEAT}`,
      ]);
      // No road can be used from there by a vehicle: the page asks, and names no place.
      const driving = run(
        [
          { type: 'mode_chosen', mode: 'vehicle', at: 62_000 },
          { type: 'height_set', heightM: 2, at: 63_000 },
        ],
        closed,
      );
      expect(said(driving, 63_000)).toEqual([
        null,
        'Nearest defibrillator',
        'Your position could not be used. Choose where you are.',
      ]);
    });

    it('takes a vehicle’s other height for another way of travelling, and a height while walking for none', () => {
      const driving = run([
        pair,
        GPS,
        TRACK,
        NEAREST,
        { type: 'mode_chosen', mode: 'vehicle', at: 100 },
        { type: 'height_set', heightM: 2, at: 200 },
        at(-18, 1000),
      ]);
      expect(said(driving, 1000)).toEqual(['aed-a', 'Nearest defibrillator: A west', null]);
      const higher = run([{ type: 'height_set', heightM: 3, at: 600_000 }], driving);
      expect(said(higher, 600_000)[2]).toBe(CAVEAT);
      const walking = run([pair, GPS, TRACK, NEAREST, at(-18, 1000)]);
      const typed = run([{ type: 'height_set', heightM: 3, at: 600_000 }], walking);
      expect(said(typed, 600_000)).toEqual(['aed-a', 'Nearest defibrillator: A west', null]);
    });

    it('keeps a sure answer as it is while no position can be used', () => {
      const found = run([pair, GPS, TRACK, NEAREST, at(-18, 1000)]);
      const sure = ['aed-a', 'Nearest defibrillator: A west'];
      for (const event of [
        at(30, 60_000, 400),
        { type: 'position_failed', reason: 'timeout' } as const,
        { type: 'position_failed', reason: 'unavailable' } as const,
      ]) {
        const later = run([event], found);
        expect(said(later, 60_000).slice(0, 2)).toEqual(sure);
        expect(said(later, 60_000)[2] ?? '').not.toContain('may change');
        expect(later.nearest).toEqual(found.nearest);
      }
    });

    it('goes back to the start before it when the position is lost for good', () => {
      // From the car park the nearest is there; from Information it is the one on the ground level.
      const found = run([site, from('info-g'), GPS, TRACK, NEAREST, fix(135.0061, -30.00076, 1)]);
      expect(found.destinationRef).toBe('aed-out');
      for (const reason of ['denied', 'unsupported', 'insecure'] as const) {
        expect(run([{ type: 'position_failed', reason }], found).destinationRef).toBe('aed-g');
      }
      // A failure that may clear by itself changes nothing.
      expect(run([{ type: 'position_failed', reason: 'timeout' }], found).destinationRef).toBe(
        'aed-out',
      );
    });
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

  describe('where the nearest without steps is another one', () => {
    // From Sparrow Games on level 1 the least walking is down the escalator to the one on
    // Ground (137 m); without steps it is up the lift to the one on level 2 (159 m).
    const STEP_FREE: SessionEvent = { type: 'mode_chosen', mode: 'step_free' };
    const walking = run([site, from('shop-l1-s07'), NEAREST]);

    it('says, on the way with steps, that "Avoid steps" goes to another', () => {
      expect(walking.destinationRef).toBe('aed-g');
      expect(viewSession(walking, 0)).toMatchObject({
        status: 'Nearest defibrillator: Defibrillator (AED)',
        statusDetail: 'From Sparrow Games. Avoid steps goes to another defibrillator.',
      });
    });

    it('says, on the way without steps, that this is another one', () => {
      const avoiding = run([STEP_FREE], walking);
      expect(avoiding.destinationRef).toBe('aed-l2');
      expect(viewSession(avoiding, 0)).toMatchObject({
        status: 'Nearest defibrillator: Level 2 lobby',
        statusDetail:
          'From Sparrow Games. This is another defibrillator, the nearest without steps.',
      });
      // And says the first again when steps are allowed again.
      expect(viewSession(run([{ type: 'mode_chosen', mode: 'walk' }], avoiding), 0)).toMatchObject({
        statusDetail: 'From Sparrow Games. Avoid steps goes to another defibrillator.',
      });
    });

    it('says neither where both ways lead to the same one', () => {
      const same = run([site, from('info-g'), NEAREST]);
      expect(viewSession(same, 0).statusDetail).toBe('From Information Desk.');
      expect(run([STEP_FREE], same).destinationRef).toBe('aed-g');
      expect(viewSession(run([STEP_FREE], same), 0).statusDetail).toBe('From Information Desk.');
    });

    it('says neither of a place chosen by its name, which no press changes', () => {
      const named = run([site, from('shop-l1-s07'), { type: 'destination_chosen', ref: 'aed-g' }]);
      expect(viewSession(named, 0).statusDetail).toBe('From Sparrow Games.');
    });

    it('says neither once the lifts are shut: none can be reached without steps', () => {
      // Worked out again with the answer, when what is closed changes.
      const shut = run([close('lift-a', 'lift-b')], walking);
      expect(shut.destinationRef).toBe('aed-g');
      expect(viewSession(shut, 0).statusDetail).toBe('From Sparrow Games.');
      expect(run([STEP_FREE], shut).destinationRef).toBeNull();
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
