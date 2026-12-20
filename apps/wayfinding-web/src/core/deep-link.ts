import { wayfindingRefKey } from '@tinnox/contracts';
import type { DeepLink } from './fragment.ts';
import { placeOf, type SessionEvent, type Site } from './session.ts';

// What a link asks for once the map is known: the events that put the page where the link says,
// by the same reducer the visitor's own taps go through. Every value is looked up in the public
// map by reference (capitals ignored, as the map compares them); one the map has no such public
// thing for is dropped, so the page starts as it would with no deep link. No DOM here.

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
  const start = [link.from, startRef]
    .map((ref) => placeOf(site, ref))
    .find((place) => place !== null);
  if (start !== undefined && start !== null) {
    events.push({ type: 'start_chosen', start: { kind: 'place', ref: start.ref } });
  }
  const to = link.to === null ? null : placeOf(site, link.to);
  if (to !== null && site.destinations.some((place) => place.ref === to.ref)) {
    events.push({ type: 'destination_chosen', ref: to.ref });
  }
  if (link.stepFree === true && site.walkable) {
    events.push({ type: 'mode_chosen', mode: 'step_free' });
  }
  const level = link.level === null ? undefined : site.levelByKey.get(wayfindingRefKey(link.level));
  if (level !== undefined) events.push({ type: 'level_shown', ref: level.ref });
  return events;
}
