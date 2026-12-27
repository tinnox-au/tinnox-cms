import { describe, expect, it } from 'vitest';
import { deepLinkEvents, routeToShare } from './deep-link.ts';
import { parseFragment, type DeepLink } from './fragment.ts';
import { INITIAL_SESSION, reduceSession, viewSession, type SessionState } from './session.ts';
import { devChecked, refOf, shoppingCentre } from './site.test-support.ts';

const CENTRE = shoppingCentre();
const loaded = reduceSession(INITIAL_SESSION, { type: 'map_loaded', checked: CENTRE });
const site = (() => {
  if (loaded.site === null) throw new Error('no site');
  return loaded.site;
})();

const NONE: DeepLink = parseFragment('');
const link = (over: Partial<DeepLink>): DeepLink => ({ ...NONE, ...over });
const apply = (over: Partial<DeepLink>, startRef: string | null = null): SessionState =>
  deepLinkEvents(site, link(over), startRef).reduce(reduceSession, loaded);

const DESK = refOf(CENTRE, 'Information Desk');
const SHOP = refOf(CENTRE, 'Delphine Dresses');

describe('what a link asks for, once the map is known', () => {
  it('asks for nothing with no deep-link values', () => {
    expect(deepLinkEvents(site, NONE, null)).toEqual([]);
  });

  it('starts at the link’s own starting place', () => {
    const state = apply({}, DESK);
    expect(state.start).toEqual({ kind: 'place', ref: DESK });
  });

  it('lets `from` win over the link’s starting place, when it names a public place', () => {
    const other = refOf(CENTRE, 'Delphine Dresses');
    const state = apply({ from: other }, DESK);
    expect(state.start).toEqual({ kind: 'place', ref: other });
  });

  it('falls back to the link’s place when `from` is no public place', () => {
    for (const from of ['no-such-place', 'constructor', '__proto__']) {
      expect(apply({ from }, DESK).start).toEqual({ kind: 'place', ref: DESK });
    }
  });

  it('finds places and levels with capitals ignored, as the map does', () => {
    const state = apply({ from: DESK.toUpperCase(), to: SHOP.toUpperCase() });
    expect(state.start).toEqual({ kind: 'place', ref: DESK });
    expect(state.destinationRef).toBe(SHOP);
  });

  it('sets the destination, and the route follows', () => {
    const state = apply({ from: DESK, to: SHOP });
    expect(state.plan.kind).toBe('route');
    expect(viewSession(state, 0).destinationName).toBe('Delphine Dresses');
  });

  it('ignores a destination that is not a place a visitor can ask for', () => {
    const kiosks = site.places.filter((place) => !site.destinations.includes(place));
    for (const ref of ['no-such-place', ...kiosks.map((place) => place.ref)]) {
      expect(apply({ to: ref }).destinationRef).toBeNull();
    }
  });

  it('chooses the route that avoids steps only for 1', () => {
    expect(apply({ from: DESK, to: SHOP, stepFree: true }).mode).toBe('step_free');
    expect(apply({ from: DESK, to: SHOP, stepFree: false }).mode).toBe('walk');
    expect(apply({ from: DESK, to: SHOP, stepFree: null }).mode).toBe('walk');
  });

  it('shows the level named, even when the route starts on another', () => {
    const state = apply({ from: DESK, to: SHOP, level: 'L2' });
    expect(state.shownLevel).toBe('l2');
    expect(apply({ from: DESK, to: SHOP }).shownLevel).toBe('g');
  });

  it('ignores a level the public map does not have', () => {
    expect(apply({ level: 'no-such-level' }).shownLevel).toBe(loaded.shownLevel);
  });

  it('applies the whole fragment of the contract', () => {
    const parsed = parseFragment(`#from=${DESK}&to=${SHOP}&step-free=1&level=b1&x=1`);
    const state = deepLinkEvents(site, parsed, null).reduce(reduceSession, loaded);
    expect(state.start).toEqual({ kind: 'place', ref: DESK });
    expect(state.destinationRef).toBe(SHOP);
    expect(state.mode).toBe('step_free');
    expect(state.shownLevel).toBe('b1');
  });
});

describe('the address of the route on the page, for sharing', () => {
  const LINK = `https://map.example.test/#t=${'A'.repeat(43)}`;
  /** What the page that opens a shared address shows. */
  const reopened = (address: string | null): SessionState =>
    deepLinkEvents(site, parseFragment(new URL(address ?? '').hash), null).reduce(
      reduceSession,
      loaded,
    );

  it('is the link with the start and the destination, and opens the same route', () => {
    const state = apply({ from: DESK, to: SHOP });
    const address = routeToShare(LINK, state);
    expect(address).toBe(`${LINK}&from=${DESK}&to=${SHOP}`);
    expect(reopened(address).plan).toEqual(state.plan);
  });

  it('asks for the route that avoids steps when that is the one on the page', () => {
    const state = apply({ from: DESK, to: SHOP, stepFree: true });
    const address = routeToShare(LINK, state);
    expect(address).toBe(`${LINK}&from=${DESK}&to=${SHOP}&step-free=1`);
    expect(reopened(address).mode).toBe('step_free');
  });

  it('names no start, and no coordinate, when the start is the phone’s position', () => {
    // A good fix beside a path outdoors: the route starts at it.
    const path = site.checked.map.paths.features.find(
      ({ properties, geometry }) =>
        site.levelByKey.get(properties.level)?.outdoor === true && geometry.coordinates.length > 1,
    );
    const [lon, lat] = path?.geometry.coordinates[0] ?? [0, 0];
    const fix = { lon, lat, accuracyM: 5, at: 1_000, headingDeg: null };
    const state = [
      { type: 'start_chosen' as const, start: { kind: 'gps' as const }, at: 0 },
      { type: 'tracking_requested' as const },
      { type: 'fix_received' as const, fix },
      { type: 'destination_chosen' as const, ref: SHOP },
    ].reduce(reduceSession, loaded);
    expect(state.plan).toMatchObject({ kind: 'route', from: 'position' });
    expect(routeToShare(LINK, state)).toBe(`${LINK}&to=${SHOP}`);
  });

  it('is none for the nearest of a kind: an address names one place, not the nearest to its reader', () => {
    const state = reduceSession(apply({ from: DESK }), { type: 'nearest_chosen', kind: 'aed' });
    expect(state).toMatchObject({ nearest: { kind: 'aed' }, plan: { kind: 'route' } });
    expect(routeToShare(LINK, state)).toBeNull();
    // The same place, chosen by its name.
    const chosen = reduceSession(state, { type: 'destination_chosen', ref: state.destinationRef });
    expect(routeToShare(LINK, chosen)).toBe(`${LINK}&from=${DESK}&to=${state.destinationRef}`);
  });

  it('is none with no route to share, and none on a page with no link', () => {
    expect(routeToShare(LINK, loaded)).toBeNull();
    expect(routeToShare(LINK, apply({ to: SHOP }))).toBeNull();
    expect(routeToShare(null, apply({ from: DESK, to: SHOP }))).toBeNull();
  });

  it('is none for a vehicle: an address cannot say that, nor the vehicle’s height', () => {
    const yard = reduceSession(INITIAL_SESSION, { type: 'map_loaded', checked: devChecked() });
    const [from, to] = yard.site?.destinations ?? [];
    const state = [
      { type: 'height_set' as const, heightM: 3, at: 0 },
      { type: 'start_chosen' as const, start: { kind: 'place' as const, ref: from?.ref ?? '' } },
      { type: 'destination_chosen' as const, ref: to?.ref ?? '' },
    ].reduce(reduceSession, yard);
    expect(state).toMatchObject({ mode: 'vehicle', plan: { kind: 'route' } });
    expect(routeToShare(LINK, state)).toBeNull();
  });
});
