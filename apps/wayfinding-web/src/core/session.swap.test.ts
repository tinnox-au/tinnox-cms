import { describe, expect, it } from 'vitest';
import {
  canSwap,
  INITIAL_SESSION,
  reduceSession,
  viewSession,
  type SessionEvent,
  type SessionState,
} from './session.ts';
import { checkSite } from './site.ts';
import { devChecked, refOf, shoppingCentre, shoppingCentreDocument } from './site.test-support.ts';

// Swapping the start and the destination, and what the page offers for the ways the map has.

const CENTRE = shoppingCentre();
const load: SessionEvent = { type: 'map_loaded', checked: CENTRE };
const from = (name: string): SessionEvent => ({
  type: 'start_chosen',
  start: { kind: 'place', ref: refOf(CENTRE, name) },
});
const to = (name: string): SessionEvent => ({
  type: 'destination_chosen',
  ref: refOf(CENTRE, name),
});
const SWAP: SessionEvent = { type: 'swap_requested' };

function run(events: readonly SessionEvent[], start: SessionState = INITIAL_SESSION) {
  return events.reduce(reduceSession, start);
}

describe('swapping the start and the destination', () => {
  it('changes their places and finds the route the other way', () => {
    const there = run([load, from('Information Desk'), to('Delphine Dresses')]);
    expect(canSwap(there)).toBe(true);
    expect(viewSession(there, 0).canSwap).toBe(true);
    const back = reduceSession(there, SWAP);
    const view = viewSession(back, 0);
    expect(view.startName).toBe('Delphine Dresses');
    expect(view.destinationName).toBe('Information Desk');
    expect(back.plan.kind).toBe('route');
    expect(view.status).toBe('Route to Information Desk');
    // A new route: its first step, on its level, as for any new route.
    expect(back.selectedStep).toBe(0);
    expect(view.shownLevelRef).toBe('l2');
    // The place swapped in is the fallback start too, as a start chosen by hand is.
    expect(back.fallbackRef).toBe(refOf(CENTRE, 'Delphine Dresses'));
  });

  it('twice is where it started', () => {
    const there = run([load, from('Information Desk'), to('Delphine Dresses')]);
    const twice = run([SWAP, SWAP], there);
    expect(twice.start).toEqual(there.start);
    expect(twice.destinationRef).toBe(there.destinationRef);
    expect(twice.plan).toEqual(there.plan);
  });

  it('moves the one that is chosen when the other is not', () => {
    const onlyTo = run([load, to('Delphine Dresses')]);
    expect(onlyTo.start).toBeNull();
    const swapped = reduceSession(onlyTo, SWAP);
    expect(swapped.start).toEqual({ kind: 'place', ref: refOf(CENTRE, 'Delphine Dresses') });
    expect(swapped.destinationRef).toBeNull();
    const back = reduceSession(swapped, SWAP);
    expect(back.start).toBeNull();
    expect(back.destinationRef).toBe(refOf(CENTRE, 'Delphine Dresses'));
  });

  it('is refused with nothing chosen, with no map, and from the position', () => {
    expect(canSwap(INITIAL_SESSION)).toBe(false);
    expect(reduceSession(INITIAL_SESSION, SWAP)).toBe(INITIAL_SESSION);
    const nothing = run([load]);
    expect(canSwap(nothing)).toBe(false);
    expect(reduceSession(nothing, SWAP)).toBe(nothing);
    // A route never ends at the position.
    const gps = run([
      load,
      { type: 'start_chosen', start: { kind: 'gps' } },
      to('Delphine Dresses'),
    ]);
    expect(gps.start?.kind).toBe('gps');
    expect(canSwap(gps)).toBe(false);
    expect(viewSession(gps, 0).canSwap).toBe(false);
    expect(reduceSession(gps, SWAP)).toBe(gps);
  });

  it('is refused from a kiosk, which is a start and never a destination', () => {
    const dev = devChecked();
    const kiosk = run([
      { type: 'map_loaded', checked: dev },
      { type: 'destination_chosen', ref: refOf(dev, 'Dock 1') },
    ]);
    expect(kiosk.site?.kiosk).not.toBeNull();
    expect(kiosk.start).toEqual({ kind: 'place', ref: kiosk.site?.kiosk?.ref });
    expect(canSwap(kiosk)).toBe(false);
    expect(reduceSession(kiosk, SWAP)).toBe(kiosk);
  });
});

describe('the ways of travelling a map has', () => {
  it('offers a vehicle on a map with roads, and not on one of footpaths alone', () => {
    expect(run([load]).site?.drivable).toBe(true);
    expect(run([{ type: 'map_loaded', checked: devChecked() }]).site?.drivable).toBe(true);
    const document = shoppingCentreDocument() as {
      paths: { features: { properties: { modes: string; oneway: string } }[] };
      connectors: { features: { properties: { modes: string } }[] };
    };
    for (const feature of [...document.paths.features, ...document.connectors.features]) {
      feature.properties.modes = 'walk';
    }
    for (const feature of document.paths.features) {
      if (feature.properties.oneway === 'vehicles') feature.properties.oneway = 'no';
    }
    const walking = checkSite({ kind: 'v2', document });
    if (!walking.ok) throw new Error(walking.faults.join('\n'));
    const site = run([{ type: 'map_loaded', checked: walking.checked }]).site;
    expect(site?.walkable).toBe(true);
    expect(site?.drivable).toBe(false);
  });
});
