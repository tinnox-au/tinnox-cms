import { isWayfindingEmergencyKind, type WayfindingMapV2 } from '@tinnox/contracts';
import * as domain from '@tinnox/domain';
import { describe, expect, it, vi } from 'vitest';
import { twoBuildings } from './buildings.test-support.ts';
import { deepLinkEvents, routeToShare } from './deep-link.ts';
import { parseFragment } from './fragment.ts';
import {
  INITIAL_SESSION,
  reduceSession,
  SESSION_LIMITS,
  shareNote,
  viewSession,
  type SessionEvent,
  type SessionState,
} from './session.ts';
import { checkedOf, shoppingCentre, shoppingCentreDocument } from './site.test-support.ts';
import { partsText } from './steps.ts';

const centre = shoppingCentre();
const load = { type: 'map_loaded', checked: centre } as const;
const from = (ref: string): SessionEvent => ({
  type: 'start_chosen',
  start: { kind: 'place', ref },
});
const gps: SessionEvent = { type: 'start_chosen', start: { kind: 'gps' } };
const to = (ref: string | null): SessionEvent => ({ type: 'destination_chosen', ref });
const add = (ref: string): SessionEvent => ({ type: 'stop_added', ref });
const remove = (ref: string): SessionEvent => ({ type: 'stop_removed', ref });
const next = (at = 1000): SessionEvent => ({ type: 'next_stop', at });
const run = (events: readonly SessionEvent[], state = INITIAL_SESSION) =>
  events.reduce(reduceSession, state);
const view = (state: SessionState) => viewSession(state, 1000);
const message = (state: SessionState) => partsText(view(state).stopEdit?.message ?? []);
const desk = 'info-g';
const dresses = 'shop-l2-s01';
const tea = 'shop-l1-n04';
const books = 'shop-g-s05';
const five = [dresses, tea, 'food-court', books, desk];
const trip = [load, from(desk), to(dresses)];

/** A fix at a place on the invented centre's map, by the phone's clock. */
function fix(ref: string, at = 1000, accuracyM = 5): SessionEvent {
  const place = centre.map.places.features.find(({ properties }) => properties.ref === ref);
  if (!place) throw new Error(ref);
  const [lon, lat] = place.geometry.coordinates;
  return { type: 'fix_received', fix: { lon, lat, at, accuracyM } };
}

describe('one route at a time', () => {
  it('walks five stops in order from a place, finishing back at the start', () => {
    let state = run([...trip, ...five.slice(1).map(add)]);
    expect(view(state).canAddStop).toBe(false);
    expect(state.stopEdit?.focusRemove).toBe(desk);
    expect(reduceSession(state, add('gate'))).toBe(state);
    for (const [index, ref] of five.entries()) {
      const start = index === 0 ? desk : five[index - 1];
      expect(state.start).toEqual({ kind: 'place', ref: start });
      expect(state.fallbackRef).toBe(start);
      expect(state.destinationRef).toBe(ref);
      expect(state.laterStopRefs).toEqual(five.slice(index + 1));
      expect(state.plan).toMatchObject({ kind: 'route', from: 'place' });
      expect(state.selectedStep).toBe(0);
      expect(view(state).canAdvance).toBe(index < 4);
      if (index < 4) state = reduceSession(state, next());
    }
    expect(reduceSession(state, next())).toBe(state);
    expect(view(state)).toMatchObject({ stops: [], stopNote: null, canAddStop: true });
  });

  it('walks five outdoor stops by GPS, advancing only by a press, even within arrival distance', () => {
    // Spaces 01 and 02 are eight metres apart.
    const spaces = ['space-494s', 'space-502s', 'space-534s', 'space-574s', 'space-604n'];
    let state = run([load, gps, fix('gate'), to('space-494s'), ...spaces.slice(1).map(add)]);
    for (const [index, ref] of spaces.entries()) {
      expect(state.start).toEqual({ kind: 'gps', levelRef: 'outside' });
      if (index === 1) expect(state.plan.kind).toBe('arrived');
      else expect(state.plan).toMatchObject({ kind: 'route', from: 'position' });
      state = run([fix(ref), fix(ref), { type: 'level_shown', ref: 'l2' }], state);
      expect(state.plan.kind).toBe('arrived');
      expect(view(state).stopNote ?? '').not.toContain('Distance');
      expect(state.destinationRef).toBe(ref);
      expect(state.laterStopRefs).toEqual(spaces.slice(index + 1));
      expect(view(state).canAdvance).toBe(index < 4);
      if (index === 4) break;
      const before = state;
      state = reduceSession(state, next());
      expect(state.fallbackRef).toBe(ref);
      expect(state.fix).toBe(before.fix);
      expect(state.trail).toBe(before.trail);
      expect(view(state).stopEdit).toBeNull();
    }
    expect(view(state).canAdvance).toBe(false);
  });

  it('does no more route work with five stops than with one, including on fixes and removal', () => {
    const finder = vi.spyOn(domain, 'findWayfindingRouteV2');
    const calls = (later: string[]) => {
      finder.mockClear();
      let state = run([load, gps, fix('gate'), to(dresses), ...later.map(add)]);
      view(state);
      state = reduceSession(state, fix('space-494s', 2000));
      view(state);
      for (const ref of later) state = reduceSession(state, remove(ref));
      return finder.mock.calls.map(([, request]) => request.to);
    };
    try {
      const one = calls([]);
      expect(one).toEqual(Array(2).fill({ kind: 'place', ref: dresses }));
      expect(calls(five.slice(1))).toEqual(one);
    } finally {
      finder.mockRestore();
    }
  });

  it('lists only a trip of two or more and limits the distance and time to the current stop', () => {
    const single = run(trip);
    expect(view(single)).toMatchObject({
      canAddStop: true,
      canAdvance: false,
      stops: [],
      stopNote: null,
    });
    const two = reduceSession(single, add(tea));
    expect(view(two).stops).toEqual([
      { ref: dresses, name: 'Delphine Dresses', current: true },
      { ref: tea, name: 'Tansy Tea House', current: false },
    ]);
    expect(message(two)).toBe('Added Tansy Tea House.');
    expect(two.stopEdit?.focusRemove).toBeNull();
    expect(view(two).stopNote).toBe(
      '1 stop after this one. Distance and time are for this stop only.',
    );
    const more = view(reduceSession(two, add(books)));
    expect(more.stopNote).toBe('2 stops after this one. Distance and time are for this stop only.');
    expect(more.summary).toEqual(view(single).summary);
    expect(more.status).toBe(view(single).status);
    expect(more.statusDetail).toBe(view(single).statusDetail);
  });
});

describe('adding, replacing and removing stops', () => {
  it('needs a destination, excludes kiosks, hidden and emergency places and accepts the start', () => {
    const document = shoppingCentreDocument() as WayfindingMapV2;
    for (const { properties } of document.places.features)
      if (properties.ref === 'atm-g-1') properties.kind = 'kiosk';
    const empty = run([{ type: 'map_loaded', checked: checkedOf(document) }, from(desk)]);
    expect(view(empty).canAddStop).toBe(false);
    expect(reduceSession(empty, add(books))).toBe(empty);
    const choices = empty.site?.stopChoices ?? [];
    expect(choices.some((p) => isWayfindingEmergencyKind(p.kind))).toBe(false);
    expect(choices.map((p) => p.ref)).toContain(desk);
    for (const ref of ['atm-g-1', 'plant-room', 'unknown']) {
      expect(choices.map((p) => p.ref)).not.toContain(ref);
      const chosen = reduceSession(empty, to(tea));
      expect(reduceSession(chosen, add(ref))).toBe(chosen);
    }
    const back = run([to(desk), add(tea), next(), add(desk)], empty);
    expect(back.destinationRef).toBe(tea);
    expect(back.laterStopRefs).toEqual([desk]);
  });

  it('refuses the current or a later stop by reference, including another spelling', () => {
    const two = run([...trip, add(tea.toUpperCase())]);
    for (const ref of [dresses, tea.toUpperCase()]) {
      const refused = reduceSession(two, add(ref));
      expect(refused.plan).toBe(two.plan);
      expect(refused.laterStopRefs).toEqual([tea]);
      expect(refused.stopEdit?.focusRemove).toBeNull();
      expect(message(refused)).toBe(
        `${ref === dresses ? 'Delphine Dresses' : 'Tansy Tea House'} is already a stop.`,
      );
    }
  });

  it('replaces only the current stop, taking a later one out of its old place', () => {
    const changed = run([...trip, add(tea), add(books), add(desk), to('food-court')]);
    expect(changed.destinationRef).toBe('food-court');
    expect(changed.laterStopRefs).toEqual([tea, books, desk]);
    const promoted = reduceSession(changed, to(books.toUpperCase()));
    expect(promoted.destinationRef).toBe(books);
    expect(promoted.laterStopRefs).toEqual([tea, desk]);
    expect(promoted.start).toEqual(changed.start);
    expect(view(promoted).stopEdit).toBeNull();
  });

  it('removes a later stop without disturbing the route, step or level, then the current stop without moving the start', () => {
    const before = run([
      ...trip,
      add(tea),
      add(books),
      { type: 'step_selected', index: 2 },
      { type: 'level_shown', ref: 'l1' },
    ]);
    expect(before.selectedStep).toBe(2);
    const after = reduceSession(before, remove(tea));
    expect(after.plan).toBe(before.plan);
    expect(after.selectedStep).toBe(2);
    expect(after.shownLevel).toBe('l1');
    expect(after.routeKey).toBe(before.routeKey);
    expect(after.laterStopRefs).toEqual([books]);
    expect(message(after)).toBe('Removed Tansy Tea House.');
    expect(after.stopEdit?.focusRemove).toBe(books);
    expect(reduceSession(before, remove(books)).stopEdit?.focusRemove).toBeNull();
    expect(reduceSession(before, remove(dresses)).stopEdit?.focusRemove).toBe(tea);
    const single = reduceSession(after, remove(dresses));
    expect(single.start).toEqual(before.start);
    expect(single.fallbackRef).toBe(desk);
    expect(single.destinationRef).toBe(books);
    expect(single.plan).toEqual(run([load, from(desk), to(books)]).plan);
    expect(view(single).stops).toEqual([]);
    expect(single.stopEdit).toMatchObject({ focusRemove: null, announceOnly: true });
    expect(reduceSession(single, remove(books))).toBe(single);
  });

  it('disables swap only while there are later stops', () => {
    const state = run([...trip, add(tea)]);
    expect(view(state).canSwap).toBe(false);
    expect(reduceSession(state, { type: 'swap_requested' })).toBe(state);
    expect(view(reduceSession(state, remove(tea))).canSwap).toBe(true);
    expect(view(reduceSession(state, next())).canSwap).toBe(true);
  });

  it('keeps stops through travel and position changes and forgets them on clearing or loading', () => {
    const later = run([...trip, add(tea), add(books)]);
    const changed = run(
      [from('gate'), { type: 'mode_chosen', mode: 'step_free' }, gps, fix('gate')],
      later,
    );
    expect(changed.laterStopRefs).toEqual([tea, books]);
    expect(changed.destinationRef).toBe(dresses);
    for (const event of [to(null), load]) {
      const cleared = reduceSession(changed, event);
      expect(cleared.destinationRef).toBeNull();
      expect(cleared.laterStopRefs).toEqual([]);
      expect(view(cleared)).toMatchObject({ canAddStop: false, stops: [], stopEdit: null });
    }
  });
});

describe('when to go on', () => {
  it('waits for a route with no start, height or first position', () => {
    for (const [kind, events] of [
      ['needs_start', []],
      ['needs_height', [from(desk), { type: 'mode_chosen', mode: 'vehicle' }]],
      ['needs_position', [gps]],
    ] as const) {
      const state = run([load, to(dresses), add(tea), ...events]);
      expect(state.plan.kind).toBe(kind);
      expect(view(state).canAdvance).toBe(false);
      expect(reduceSession(state, next())).toBe(state);
    }
  });

  const offPaths: SessionEvent = {
    type: 'fix_received',
    fix: { lon: 135.02, lat: -30.02, accuracyM: 5, at: 20_000 },
  };
  const denied: SessionEvent = { type: 'position_failed', reason: 'denied' };

  it.each([
    ['needs_position', 'a rough fix', [fix('gate'), fix(desk, 20_000, 51)]],
    ['needs_position', 'a first fix that is rough', [fix(desk, 20_000, 1500)]],
    ['needs_position', 'permission taken back', [fix('gate'), denied]],
    ['needs_position', 'permission taken back after a rough fix', [fix(desk, 1000, 65), denied]],
    ['off_map', 'a fix off the paths', [fix('gate'), offPaths]],
    ['indoors', 'an indoor fix', [fix(desk, 20_000, 50)]],
  ] as const)('goes on from the stop with GPS and %s: %s', (kind, _words, events) => {
    const before = run([load, gps, to(dresses), add(tea), ...events]);
    expect(before.plan.kind).toBe(kind);
    expect(view(before).canAdvance).toBe(true);
    const after = reduceSession(before, next(20_500));
    expect(after.fallbackRef).toBe(dresses);
    expect(after.destinationRef).toBe(tea);
    expect(after.plan).toMatchObject({ kind: 'route', from: 'kiosk' });
    expect(viewSession(after, 20_500).statusDetail).toContain('Delphine Dresses');
  });

  describe('avoiding steps at a stop reached by them', () => {
    // The west building has stairs only; a café is on the same floor as its toilets.
    const document = twoBuildings();
    for (const { properties } of document.connectors.features)
      if (properties.ref === 'west-lift')
        Object.assign(properties, { kind: 'stairs', step_free: false });
    const [toilets] = document.places.features.filter(
      ({ properties }) => properties.ref === 'west-1-toilet',
    );
    if (!toilets) throw new Error('no toilets');
    document.places.features.push({
      ...toilets,
      geometry: { type: 'Point', coordinates: [135 - 0.0003, -30] },
      properties: { ...toilets.properties, ref: 'cafe', kind: 'cafe', name: 'Cafe' },
    });
    const stairs = { type: 'map_loaded', checked: checkedOf(document) } as const;
    const mode = (mode: 'walk' | 'step_free'): SessionEvent => ({ type: 'mode_chosen', mode });
    const reached = [stairs, from('east-g-library'), to('west-1-toilet')];

    it.each([
      ['with the next stop on the list', [add('cafe'), mode('step_free')]],
      ['with the next stop added after', [mode('step_free'), add('cafe')]],
      ['also by GPS from another building', [add('cafe'), mode('step_free'), gps]],
    ])('goes on without steps, %s', (_words, events) => {
      const at = run([...reached, ...events]);
      expect(at.plan.kind).toBe('no_route');
      expect(view(at).canAdvance).toBe(true);
      const on = reduceSession(at, next());
      expect(on).toMatchObject({ mode: 'step_free', fallbackRef: 'west-1-toilet' });
      expect(on.destinationRef).toBe('cafe');
      expect(on.plan).toMatchObject({ kind: 'route', route: { changes: [] } });
    });

    it('does not go past a stop with no route yet: opened without steps, or from another start', () => {
      const link = { ...parseFragment(`#t=${'A'.repeat(43)}&to=west-1-toilet&step-free=1`) };
      const site = run([stairs]).site;
      if (site === null) throw new Error('no site');
      const opened = run([stairs, ...deepLinkEvents(site, link, 'east-g-library'), add('cafe')]);
      expect(opened.plan.kind).toBe('no_route');
      expect(view(opened).canAdvance).toBe(false);
      expect(reduceSession(opened, next())).toBe(opened);
      // The visitor saw a way with steps: from then on the stop is one they may have reached.
      expect(view(run([mode('walk'), mode('step_free')], opened)).canAdvance).toBe(true);
      const elsewhere = run([add('cafe'), mode('step_free'), from('east-1-toilet')], run(reached));
      expect(elsewhere.plan.kind).toBe('no_route');
      expect(view(elsewhere).canAdvance).toBe(false);
      // Another stop has not had one either.
      const another = run([mode('step_free'), add('cafe'), add('east-1-toilet')], run(reached));
      const cafe = reduceSession(another, remove('west-1-toilet'));
      expect(cafe.plan.kind).toBe('no_route');
      expect(view(cafe).canAdvance).toBe(false);
    });
  });

  it('finds a closed way only at that stop, lets the visitor remove it, and reopens it on time', () => {
    const lifts = centre.map.connectors.features
      .filter(({ properties }) => properties.kind === 'lift')
      .map(({ properties }) => properties.ref);
    const state = run([
      load,
      from(desk),
      to(books),
      add(dresses),
      add('atm-g-1'),
      { type: 'mode_chosen', mode: 'step_free' },
      {
        type: 'closures_set',
        now: 1000,
        closures: [{ connectorRefs: lifts, pathRefs: [], endsAtMs: 3000, reason: 'works' }],
      },
    ]);
    expect(state.plan.kind).toBe('route');
    expect(state.laterStopRefs).toEqual([dresses, 'atm-g-1']);
    const stuck = reduceSession(state, next());
    expect(stuck.plan.kind).toBe('no_route');
    expect(view(stuck).canAdvance).toBe(false);
    expect(reduceSession(stuck, next())).toBe(stuck);
    const on = reduceSession(stuck, remove(dresses));
    expect(on.start).toEqual({ kind: 'place', ref: books });
    expect(on.destinationRef).toBe('atm-g-1');
    expect(on.plan.kind).toBe('route');
    const reopened = reduceSession(stuck, { type: 'closures_checked', now: 3000 });
    expect(reopened.laterStopRefs).toEqual(['atm-g-1']);
    expect(view(reopened).canAdvance).toBe(true);
  });

  it('starts from the stop just left with a missing or indoor fix, until GPS can be used', () => {
    for (const events of [
      [from(desk), gps],
      [gps, fix(desk)],
    ]) {
      const before = run([load, ...events, to(dresses), add(tea)]);
      expect(before.plan.kind).toBe(before.fix === null ? 'route' : 'indoors');
      expect(view(before).canAdvance).toBe(true);
      const after = reduceSession(before, next());
      expect(after.start).toEqual({ kind: 'gps', levelRef: 'outside' });
      expect(after.fallbackRef).toBe(dresses);
      expect(after.fix).toBe(before.fix);
      expect(after.plan).toMatchObject({ kind: 'route', from: 'kiosk' });
      expect(view(after).statusDetail).toContain('Delphine Dresses');
      expect(reduceSession(after, fix('gate', 2000)).plan).toMatchObject({
        kind: 'route',
        from: 'position',
      });
    }
  });

  it.each([gps, from(desk)])(
    'forgets a stale fix at the press, including the deciding fix and trail, from $start.kind',
    (start) => {
      const before = run([
        load,
        start,
        to(dresses),
        add(tea),
        fix('gate', 500),
        fix('gate', 1000, 45),
      ]);
      expect(before.decidingFix?.at).toBe(500);
      const limit = 1000 + SESSION_LIMITS.staleAfterMs;
      const fresh = reduceSession(before, next(limit));
      expect(fresh.fix).toBe(before.fix);
      expect(fresh.decidingFix).toBe(before.decidingFix);
      const after = reduceSession(before, next(limit + 1));
      expect(after.fix).toBeNull();
      expect(after.decidingFix).toBeNull();
      expect(after.trail).toEqual([]);
      expect(after.fallbackRef).toBe(dresses);
      expect(view(after).statusDetail).toContain('Delphine Dresses');
    },
  );

  it('clears later stops and all stop controls for a named emergency, a map tap while adding or either nearest request', () => {
    // An edit just before: its sentence must not stay in an emergency.
    const state = run([...trip, add(tea), next(), add(books)]);
    expect(message(state)).not.toBe('');
    for (const event of [
      to('aed-g'),
      add('first-aid-g'),
      { type: 'nearest_chosen', kind: 'aed' },
      { type: 'nearest_chosen', kind: 'first_aid' },
    ] as const) {
      const emergency = reduceSession(state, event);
      expect(emergency.laterStopRefs).toEqual([]);
      expect(view(emergency)).toMatchObject({
        canAddStop: false,
        canAdvance: false,
        stops: [],
        stopNote: null,
        stopEdit: null,
        emergencyCall: 'In an emergency, call 000.',
      });
      expect(reduceSession(emergency, add(books))).toBe(emergency);
    }
  });
});

describe('sharing one stop', () => {
  it.each(['shared', 'copied'] as const)(
    'says what the address holds when %s, from a place and GPS',
    (result) => {
      const link = `https://map.example.test/#t=${'A'.repeat(43)}`;
      const single = run(trip);
      if (result === 'shared') expect(shareNote(single, result)).toBeNull();
      const more = reduceSession(single, add(tea));
      expect(routeToShare(link, more)).toBe(`${link}&from=${desk}&to=${dresses}`);
      expect(shareNote(more, result)).toContain('only the route to this stop');
      const position = reduceSession(more, gps);
      expect(routeToShare(link, position)).toBe(`${link}&to=${dresses}`);
      expect(shareNote(position, result)).toContain('only the route to this stop');
      expect(shareNote(position, result)).toContain('not where you are');
      expect(shareNote(position, 'closed')).toBeNull();
      expect(shareNote(position, 'failed')).toBe(shareNote(single, 'failed'));
    },
  );
});
