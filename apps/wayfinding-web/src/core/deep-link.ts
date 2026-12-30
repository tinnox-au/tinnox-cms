import { wayfindingRefKey } from '@tinnox/contracts';
import { wayfindingRouteAddress } from '@tinnox/domain';
import type { DeepLink } from './fragment.ts';
import { placeOf, type SessionEvent, type SessionState, type Site } from './session.ts';

// What a link asks for once the map is known: the events that put the page where the link says,
// by the same reducer the visitor's own taps go through. Every value is looked up in the public
// map by reference (capitals ignored, as the map compares them); one the map has no such public
// thing for is dropped, so the page starts as it would with no deep link. And the other way: the
// address that opens the route on the page, for a visitor who shares it. No DOM here.

/**
 * The events for a link on `site`, in the order they are applied:
 * - the start: `from` when it names a public place, else the link's own starting place
 *   (`startRef` of the open answer) when that is one, else nothing (the page's own start, the
 *   map's one kiosk when there is exactly one);
 * - the destination: `to` when it names a place a visitor can ask to go to (not a kiosk);
 * - the way of travelling: `step-free=1` chooses the route that avoids steps, when the map has
 *   one; `0` and an absent key leave walking;
 * - the level to show: `level` when the public map has it, last, so it is the level the map
 *   opens on even when a route's first step is on another.
 */
export function deepLinkEvents(
  site: Site,
  link: DeepLink,
  startRef: string | null,
): readonly SessionEvent[] {
  const events: SessionEvent[] = [];
  const start = placeOf(site, link.from) ?? placeOf(site, startRef);
  if (start !== null) {
    events.push({ type: 'start_chosen', start: { kind: 'place', ref: start.ref } });
  }
  const to = link.to === null ? null : placeOf(site, link.to);
  if (to !== null && site.destinations.some((place) => place.ref === to.ref)) {
    events.push({ type: 'destination_chosen', ref: to.ref });
  }
  if (link.stepFree === true && site.walkable) {
    events.push({ type: 'mode_chosen', mode: 'step_free', byLink: true });
  }
  const level = link.level === null ? undefined : site.levelByKey.get(wayfindingRefKey(link.level));
  if (level !== undefined) events.push({ type: 'level_shown', ref: level.ref });
  return events;
}

/**
 * The address that opens the route on the page, or null when there is none to share: no route, a
 * page with no link, a vehicle (the contract has no key for it, or for its height), or the nearest
 * of a kind (an address names one place, which need not be the nearest to whoever opens it, and
 * which tells where the phone is). A start at the phone's position is left out: no address carries
 * a coordinate.
 */
export function routeToShare(linkAddress: string | null, state: SessionState): string | null {
  const { plan, mode, start, destinationRef, nearest } = state;
  if (plan.kind !== 'route' || mode === 'vehicle' || nearest !== null) return null;
  if (destinationRef === null) return null;
  const from = start?.kind === 'place' ? start.ref : null;
  return wayfindingRouteAddress(linkAddress, from, destinationRef, mode === 'step_free');
}
