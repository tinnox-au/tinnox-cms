import { checkWayfindingMapV2 } from '@tinnox/domain';
import { describe, expect, it } from 'vitest';
import {
  boundsOf,
  circleTouchesPolygon,
  distanceToEdgeM,
  pointInPolygon,
  type Rings,
} from './geometry.ts';
import {
  gpsLevel,
  heightFault,
  INITIAL_SESSION,
  isIndoors,
  MIN_VEHICLE_HEIGHT_M,
  noRouteParts,
  noRouteWords,
  outdoorLevelsUnder,
  parseHeightText,
  reduceSession,
  siteOf,
  usableHeight,
  viewSession,
  type Fix,
  type SessionEvent,
  type SessionState,
} from './session.ts';
import { checkSite } from './site.ts';
import { partsText } from './steps.ts';
import { refOf, shoppingCentre, shoppingCentreDocument } from './site.test-support.ts';

// What the review of the phone page found: the position's level, indoors, heights, what the page
// shows of the checker, names in the status line, and where the map stays.

type Layer = {
  features: { properties: Record<string, unknown>; geometry: { coordinates: unknown } }[];
};
type Doc = Record<string, Layer>;

function document(): Doc {
  return structuredClone<Doc>(shoppingCentreDocument() as Doc);
}

function checkedOf(doc: unknown) {
  const result = checkSite({ kind: 'v2', document: doc });
  if (!result.ok) throw new Error(result.faults.join('; '));
  return result.checked;
}

function run(events: readonly SessionEvent[], from: SessionState = INITIAL_SESSION) {
  return events.reduce(reduceSession, from);
}

const CENTRE = shoppingCentre();
const place = (name: string) => {
  const found = CENTRE.map.places.features.find(({ properties }) => properties.name === name);
  if (found === undefined) throw new Error(`no ${name}`);
  return found.geometry.coordinates;
};
const fixAtPlace = (name: string, accuracyM = 5, at = 0): SessionEvent => {
  const [lon, lat] = place(name);
  return { type: 'fix_received', fix: { lon, lat, accuracyM, at } satisfies Fix };
};
const GPS: SessionEvent = { type: 'start_chosen', start: { kind: 'gps' } };
const track: SessionEvent = { type: 'tracking_requested' };
const to = (name: string): SessionEvent => ({
  type: 'destination_chosen',
  ref: refOf(CENTRE, name),
});
const from = (name: string): SessionEvent => ({
  type: 'start_chosen',
  start: { kind: 'place', ref: refOf(CENTRE, name) },
});

/** The shopping centre with a roof deck: Level 2 outdoors too, its outline the whole site's. */
function withRoofDeck(): ReturnType<typeof checkedOf> {
  const doc = document();
  const levels = doc['levels']?.features ?? [];
  const outside = levels.find(({ properties }) => properties['ref'] === 'outside');
  const deck = levels.find(({ properties }) => properties['ref'] === 'l2');
  if (outside === undefined || deck === undefined) throw new Error('no levels');
  deck.properties['outdoor'] = true;
  deck.geometry.coordinates = structuredClone(outside.geometry.coordinates);
  return checkedOf(doc);
}

describe('the position stays on the level it was chosen for', () => {
  const DECK = withRoofDeck();
  const deckEvents = (checked = DECK): SessionEvent[] => [
    { type: 'map_loaded', checked },
    GPS,
    to('Delphine Dresses'),
    track,
  ];

  it('is the outdoor level of ordinal 0, else the lowest outdoor one, never the one looked at', () => {
    expect(gpsLevel(siteOf(DECK))?.ref).toBe('outside');
    expect(gpsLevel(siteOf(CENTRE))?.ref).toBe('outside');
    const state = run(deckEvents());
    expect(state.start).toEqual({ kind: 'gps', levelRef: 'outside' });
    // Only the roof deck is outdoors: the position is on it.
    const doc = document();
    for (const { properties } of doc['levels']?.features ?? []) {
      properties['outdoor'] = properties['ref'] === 'b1';
    }
    // (A map whose only outdoor level is below ground is odd, and the checker may refuse it.)
    const lonely = checkWayfindingMapV2(doc);
    if (lonely.ok) expect(gpsLevel(siteOf(checkedOf(doc)))?.ref).toBe('b1');
  });

  it('is not moved by looking at another outdoor level, or by choosing a step on it', () => {
    const [lon, lat] = place('Main Gate');
    const state = run([
      ...deckEvents(),
      { type: 'fix_received', fix: { lon, lat, accuracyM: 5, at: 0 } },
    ]);
    expect(state.plan).toMatchObject({ kind: 'route', from: 'position' });
    const looking = reduceSession(state, { type: 'level_shown', ref: 'l2' });
    expect(looking.shownLevel).toBe('l2');
    expect(looking.start).toEqual({ kind: 'gps', levelRef: 'outside' });
    // The plan is the same one: nothing was worked out again for a level that was only looked at.
    expect(looking.plan).toBe(state.plan);
    // The dot is on the level the position is on, and not drawn on the deck.
    expect(viewSession(state, 0).marker).not.toBeNull();
    const downstairs = reduceSession(looking, { type: 'level_shown', ref: 'outside' });
    expect(viewSession(downstairs, 0).marker).not.toBeNull();
    expect(viewSession(looking, 0).marker).toBeNull();
  });

  it('never says "arrived" by GPS where two outdoor levels lie over the destination', () => {
    const [lon, lat] = place('Main Gate');
    const at = (checked: ReturnType<typeof checkedOf>) =>
      run([
        { type: 'map_loaded', checked },
        GPS,
        to('Main Gate'),
        track,
        { type: 'fix_received', fix: { lon, lat, accuracyM: 5, at: 0 } },
      ]);
    // One outdoor level: at the gate, arrived. With a deck over the whole site, it cannot say.
    expect(at(CENTRE).plan).toEqual({ kind: 'arrived' });
    expect(at(DECK).plan.kind).not.toBe('arrived');
    expect(outdoorLevelsUnder(siteOf(DECK), lon, lat)).toBe(2);
    expect(outdoorLevelsUnder(siteOf(CENTRE), lon, lat)).toBe(1);
  });

  it('does not turn a fix on the ground into "arrived" at a shop upstairs (the review case)', () => {
    const state = run([
      ...deckEvents(),
      { type: 'level_shown', ref: 'l2' },
      fixAtPlace('Main Gate'),
    ]);
    expect(state.plan.kind).toBe('route');
    expect(viewSession(state, 0).status).toBe('Route to Delphine Dresses');
  });
});

describe('the geometry of a building', () => {
  const square: Rings = [
    [
      [0, 0],
      [0.001, 0],
      [0.001, 0.001],
      [0, 0.001],
      [0, 0],
    ],
  ];

  it('knows inside, outside and a hole', () => {
    expect(pointInPolygon([0.0005, 0.0005], square)).toBe(true);
    expect(pointInPolygon([0.002, 0.0005], square)).toBe(false);
    const holed: Rings = [
      ...square,
      [
        [0.0004, 0.0004],
        [0.0006, 0.0004],
        [0.0006, 0.0006],
        [0.0004, 0.0006],
        [0.0004, 0.0004],
      ],
    ];
    expect(pointInPolygon([0.0005, 0.0005], holed)).toBe(false);
    expect(pointInPolygon([0.0002, 0.0002], holed)).toBe(true);
  });

  it('measures the distance to the nearest edge, and whether a circle touches', () => {
    // 0.0001 degrees of longitude at the equator is about 11 m.
    const outside: [number, number] = [0.0011, 0.0005];
    expect(distanceToEdgeM(outside, square)).toBeCloseTo(11.1, 0);
    expect(circleTouchesPolygon(outside, 12, square)).toBe(true);
    expect(circleTouchesPolygon(outside, 10, square)).toBe(false);
    expect(circleTouchesPolygon([0.0005, 0.0005], 0, square)).toBe(true);
  });
});

describe('a position inside a building is not used', () => {
  const SITE = siteOf(CENTRE);

  it("is indoors only when the fix's centre is inside a public building: no margin", () => {
    const [lon, lat] = place('Information Desk');
    expect(isIndoors(SITE, { lon, lat, accuracyM: 8, at: 0 })).toBe(true);
    const [lonGate, latGate] = place('Main Gate');
    expect(isIndoors(SITE, { lon: lonGate, lat: latGate, accuracyM: 5, at: 0 })).toBe(false);
    // Against the wall, outside it: outdoors, whatever the accuracy (a truck at a dock).
    const footprint = CENTRE.map.buildings.features[0]?.geometry.coordinates;
    const bounds = boundsOf((footprint ?? []).flat());
    if (bounds === null) throw new Error('no building');
    const west: [number, number] = [bounds[0][0] - 0.00001, (bounds[0][1] + bounds[1][1]) / 2];
    expect(pointInPolygon(west, footprint ?? [])).toBe(false);
    for (const accuracyM of [3, 8, 30]) {
      expect(isIndoors(SITE, { lon: west[0], lat: west[1], accuracyM, at: 0 })).toBe(false);
    }
    const state = run([
      { type: 'map_loaded', checked: CENTRE },
      GPS,
      to('Delphine Dresses'),
      track,
      { type: 'fix_received', fix: { lon: west[0], lat: west[1], accuracyM: 8, at: 0 } },
    ]);
    expect(state.plan.kind).not.toBe('indoors');
    expect(state.plan).not.toMatchObject({ indoors: true });
  });

  it('works on an open roof deck that is the only outdoor level (the building is left out)', () => {
    const doc = document();
    for (const { properties } of doc['levels']?.features ?? []) {
      properties['outdoor'] = properties['ref'] === 'l2';
    }
    const deck = checkedOf(doc);
    const site = siteOf(deck);
    expect(gpsLevel(site)?.ref).toBe('l2');
    const [lon, lat] = deck.map.places.features.find(
      ({ properties }) => properties.name === 'Delphine Dresses',
    )?.geometry.coordinates ?? [0, 0];
    const fix = { lon, lat, accuracyM: 5, at: 1000 };
    // On a level of no building the same point is inside the building; on the deck, which belongs to it, it is not.
    expect(isIndoors(site, fix, 'l2')).toBe(false);
    expect(isIndoors(site, fix, 'outside')).toBe(true);
    expect(isIndoors(site, fix)).toBe(true);
    const state = run([
      { type: 'map_loaded', checked: deck },
      GPS,
      { type: 'destination_chosen', ref: refOf(deck, 'Kite Hobby Shop') },
      track,
      { type: 'fix_received', fix },
    ]);
    // Used, not set aside as indoors: a route from the position, or arrived (the shop is near).
    expect(['route', 'arrived']).toContain(state.plan.kind);
    expect(state.plan).not.toMatchObject({ indoors: true });
  });

  it('greys the dot, routes from the start place instead, and says to follow the steps', () => {
    const state = run([
      { type: 'map_loaded', checked: CENTRE },
      from('Main Gate'),
      GPS,
      to('Delphine Dresses'),
      track,
      fixAtPlace('Information Desk', 8),
    ]);
    expect(state.plan).toMatchObject({ kind: 'route', from: 'kiosk', offMap: true, indoors: true });
    const view = viewSession(state, 0);
    expect(view.status).toBe('You are indoors: follow the steps');
    expect(view.statusDetail).toMatch(/^Showing the route from “?Main Gate”? to /);
    expect(view.routeLength).toBeNull();
    expect(view.steps.length).toBeGreaterThan(0);
    expect(view.positionAlert).toBe('You are indoors. GPS is not reliable inside a building.');
    expect(view.steps[0]?.levelRef).toBe('outside');
  });

  it('with no start place to show the route from, says so and draws none', () => {
    const state = run([
      { type: 'map_loaded', checked: CENTRE },
      GPS,
      to('Delphine Dresses'),
      track,
      fixAtPlace('Information Desk', 8),
    ]);
    expect(state.plan).toEqual({ kind: 'indoors' });
    expect(viewSession(state, 0)).toMatchObject({
      status: 'You are indoors: follow the steps',
      steps: [],
    });
  });

  it('never arrives by it, even at the destination', () => {
    const state = run([
      { type: 'map_loaded', checked: CENTRE },
      from('Main Gate'),
      GPS,
      to('Information Desk'),
      track,
      fixAtPlace('Information Desk', 5),
    ]);
    expect(state.plan.kind).not.toBe('arrived');
    expect(viewSession(state, 0).arrived).toBe(false);
  });

  it('greys the dot (marker.indoors) only for the fix inside', () => {
    const base = run([{ type: 'map_loaded', checked: CENTRE }, GPS, to('Main Gate'), track]);
    expect(viewSession(reduceSession(base, fixAtPlace('Main Gate')), 0).marker?.indoors).toBe(
      false,
    );
    const inside = reduceSession(base, fixAtPlace('Information Desk', 8));
    // The dot belongs to the level the position is on (outside), where it is drawn grey.
    expect(viewSession(inside, 0).marker?.indoors).toBe(true);
  });
});

describe("a height that is not a vehicle's", () => {
  const vehicle = run([
    { type: 'map_loaded', checked: CENTRE },
    from('Main Gate'),
    to('Space 01'),
    { type: 'mode_chosen', mode: 'vehicle' },
  ]);

  /** What is said once the field is left with this in it: at the field, and in the status. */
  const left = (text: string) => {
    const typed = reduceSession(vehicle, { type: 'height_set', heightM: parseHeightText(text) });
    const view = viewSession(
      reduceSession(typed, { type: 'height_left', fault: heightFault(text) }),
      0,
    );
    return [view.heightError, view.statusDetail];
  };
  const ASKED = 'Enter the height of your vehicle in metres, to find roads it fits under.';
  const CHECK = 'Check the height of your vehicle.';

  it('is told apart: nothing, no number, and one this map has no routes for', () => {
    expect(left('')).toEqual([
      'Enter the height of your vehicle in metres, for example 4.2.',
      ASKED,
    ]);
    for (const text of ['abc', '4.2m', '-3', '4.2.1', '1e1'])
      expect(left(text), text).toEqual([
        'That is not a height in metres. Write only a number, for example 4.2.',
        CHECK,
      ]);
    for (const text of ['0', '0.42', '1.49', '10.01', '11', '100', '420'])
      expect(left(text), text).toEqual([
        'This map has routes only for vehicles from 1.5 to 10 m high. Check that the height is in metres. For any other vehicle, ask the staff before you drive.',
        CHECK,
      ]);
    for (const text of ['1.5', '4,2', '10']) expect(left(text)[0], text).toBeNull();
  });

  it('gives no route, and says nothing of it while it is typed', () => {
    for (const heightM of [0.42, 1.49, 10.5, 11, null]) {
      const typed = reduceSession(vehicle, { type: 'height_set', heightM });
      expect(typed.plan).toEqual({ kind: 'needs_height' });
      expect(typed.heightM).toBeNull();
      expect(viewSession(typed, 0)).toMatchObject({ heightError: null, statusDetail: ASKED });
    }
    // What was said goes with the next key.
    const told = reduceSession(vehicle, { type: 'height_left', fault: 'range' });
    const again = reduceSession(told, { type: 'height_set', heightM: null });
    expect(viewSession(again, 0).heightError).toBeNull();
    expect(reduceSession(told, { type: 'height_set', heightM: 4.2 }).plan.kind).not.toBe(
      'needs_height',
    );
  });

  it('takes 1.5 m and refuses 1.49 m; and an upper bound of the format stays', () => {
    expect(MIN_VEHICLE_HEIGHT_M).toBe(1.5);
    expect(usableHeight(1.5)).toBe(1.5);
    expect(usableHeight(1.49)).toBeNull();
    expect(usableHeight(10)).toBe(10);
    expect(usableHeight(10.5)).toBeNull();
  });
});

describe('what the page shows of the checker', () => {
  function hiddenWarningDocument() {
    const doc = document();
    // A hidden path with a low clearance, and a hidden place beside it: findings that name them.
    const path = doc['paths']?.features.find(
      ({ properties }) => properties['ref'] === 'outside-400_95-400_80',
    );
    const room = doc['places']?.features.find(
      ({ properties }) => properties['ref'] === 'plant-room',
    );
    if (path === undefined || room === undefined) throw new Error('the test site changed');
    path.properties['modes'] = 'both';
    path.properties['max_height_m'] = 1.2;
    path.properties['name'] = 'Cash van bay';
    room.properties['ref'] = 'cash-office';
    room.properties['name'] = 'Cash office';
    return doc;
  }

  it('is only findings of the public part: nothing about a hidden feature reaches the page', () => {
    const doc = hiddenWarningDocument();
    // The checker does warn about the whole map, naming the hidden path or place...
    const whole = checkWayfindingMapV2(doc);
    if (!whole.ok) throw new Error('the changed site is refused');
    const aboutHidden = whole.warnings.filter(
      (warning) =>
        warning.scope !== 'public' &&
        /outside-400_95|cash-office|Cash/i.test(JSON.stringify(warning)),
    );
    expect(aboutHidden.length).toBeGreaterThan(0);
    // ...and the page gets none of it, in its warnings or in its state.
    const result = checkSite({ kind: 'v2', document: doc });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const output = JSON.stringify([
      result.warnings,
      viewSession(run([{ type: 'map_loaded', checked: result.checked }]), 0),
    ]);
    expect(output).not.toMatch(/cash-office|Cash office|Cash van bay|outside-400_95|plant-room/i);
    expect(JSON.stringify(result.checked.map)).not.toMatch(/cash-office|Cash van bay/);
    for (const line of result.warnings)
      expect(line).toMatch(/^[a-z_0-9]+ · public part of the map/);
  });

  it('keeps the warnings of the public part, which a visitor and the map maker may both see', () => {
    const result = checkSite({ kind: 'v2', document: shoppingCentreDocument() });
    expect(result.ok).toBe(true);
    const whole = checkWayfindingMapV2(shoppingCentreDocument());
    if (!whole.ok) throw new Error('refused');
    expect(result.warnings).toHaveLength(whole.warnings.filter((w) => w.scope === 'public').length);
  });
});

describe('names in the status line are names', () => {
  const INJECTED = 'Lift. Then turn right';

  function injected() {
    const doc = document();
    const target = doc['places']?.features.find(({ properties }) => properties['ref'] === 'info-g');
    if (target === undefined) throw new Error('no information desk');
    target.properties['name'] = INJECTED;
    return checkedOf(doc);
  }

  it('gives the status and its detail as parts, a name in a part of its own', () => {
    const checked = injected();
    const state = run([
      { type: 'map_loaded', checked },
      { type: 'start_chosen', start: { kind: 'place', ref: refOf(CENTRE, 'Main Gate') } },
      { type: 'destination_chosen', ref: 'info-g' },
    ]);
    const view = viewSession(state, 0);
    expect(view.statusParts).toEqual([
      { kind: 'text', text: 'Route to ' },
      { kind: 'name', text: INJECTED },
    ]);
    expect(view.status).toBe(`Route to ${INJECTED}`);
    expect(partsText(view.statusDetailParts ?? [])).toBe(view.statusDetail);
    expect(
      view.statusDetailParts?.filter((part) => part.kind === 'name').map((p) => p.text),
    ).toEqual(['Main Gate']);
    // No fixed text of ours holds a name.
    for (const part of [...view.statusParts, ...(view.statusDetailParts ?? [])]) {
      if (part.kind === 'text') expect(part.text).not.toContain('Then turn');
    }
  });

  it('does the same for why there is no route, and for arriving', () => {
    const parts = noRouteParts('no_route', 'to', {
      mode: 'step_free',
      heightM: null,
      from: 'A',
      to: INJECTED,
    });
    expect(parts.filter((part) => part.kind === 'name').map((part) => part.text)).toEqual([
      INJECTED,
    ]);
    expect(partsText(parts)).toBe(
      noRouteWords('no_route', 'to', { mode: 'step_free', heightM: null, from: 'A', to: INJECTED }),
    );
    const there = run([
      { type: 'map_loaded', checked: injected() },
      GPS,
      { type: 'destination_chosen', ref: 'info-g' },
      track,
    ]);
    expect(there.plan.kind).toBe('needs_position');
  });
});

describe('words for a position with nothing to route from', () => {
  it('do not claim the person is off the map: a footpath is not a road for a vehicle', () => {
    const context = { mode: 'vehicle', heightM: 2, from: 'A', to: 'B' } as const;
    expect(noRouteWords('off_map', 'from', context)).toBe(
      'No road or path you can use is near you.',
    );
    expect(noRouteWords('off_map', 'from', context)).not.toMatch(/mapped|not on a path/);
  });
});

describe('the map stays where the person looked', () => {
  const base = run([
    { type: 'map_loaded', checked: CENTRE },
    from('Main Gate'),
    to('Delphine Dresses'),
  ]);

  it("starts on the first step's level", () => {
    expect(base.shownLevel).toBe('outside');
  });

  it('does not jump for a fix, a fix indoors, a height, or the start being the position', () => {
    const looking = reduceSession(base, { type: 'level_shown', ref: 'l1' });
    const gps = reduceSession(reduceSession(looking, GPS), track);
    // Choosing the position as the start is a new start: the first step of that route.
    const steady = reduceSession(gps, { type: 'level_shown', ref: 'l1' });
    const outdoors = reduceSession(steady, fixAtPlace('Main Gate'));
    expect(outdoors.plan).toMatchObject({ from: 'position' });
    expect(outdoors.shownLevel).toBe('l1');
    const indoors = reduceSession(outdoors, fixAtPlace('Information Desk', 8, 1000));
    expect(indoors.shownLevel).toBe('l1');
    const back = reduceSession(indoors, fixAtPlace('Main Gate', 5, 2000));
    expect(back.shownLevel).toBe('l1');
    expect(reduceSession(back, { type: 'height_set', heightM: 4 }).shownLevel).toBe('l1');
  });

  it('jumps to the first step when the destination or the way of travelling changes', () => {
    const looking = reduceSession(base, { type: 'level_shown', ref: 'l1' });
    const elsewhere = reduceSession(looking, to('Rivet Denim'));
    expect(elsewhere.shownLevel).toBe('outside');
    expect(elsewhere.selectedStep).toBe(0);
    const stepFree = reduceSession(looking, { type: 'mode_chosen', mode: 'step_free' });
    expect(stepFree.shownLevel).toBe('outside');
  });
});
