import { describe, expect, it } from 'vitest';
import {
  INITIAL_SESSION,
  isMuchLonger,
  reduceSession,
  viewSession,
  type SessionEvent,
  type SessionState,
} from './session.ts';
import { checkSite } from './site.ts';
import { partsText } from './steps.ts';
import { devChecked, refOf, shoppingCentre, shoppingCentreDocument } from './site.test-support.ts';

// The phone page on a map with levels: the shopping centre test site.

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
const mode = (value: 'walk' | 'step_free' | 'vehicle'): SessionEvent => ({
  type: 'mode_chosen',
  mode: value,
});

function run(events: readonly SessionEvent[], start: SessionState = INITIAL_SESSION) {
  return events.reduce(reduceSession, start);
}

/** From the information desk on Ground to a shop on Level 2. */
const UPSTAIRS = [load, from('Information Desk'), to('Delphine Dresses')] as const;

describe('a route that changes level', () => {
  const state = run(UPSTAIRS);
  const view = viewSession(state, 0);

  it('shows the level it starts on, and its first step', () => {
    expect(state.plan.kind).toBe('route');
    expect(view.shownLevelRef).toBe('g');
    expect(view.shownLevelLabel).toBe('Ground');
    expect(state.selectedStep).toBe(0);
    expect(view.steps[0]).toMatchObject({ selected: true, levelRef: 'g', levelLabel: 'Ground' });
    expect(view.status).toBe('Route to Delphine Dresses');
    expect(view.statusDetail).toBe('From Information Desk.');
  });

  it('draws the part of the route on the level shown, and says where it continues', () => {
    expect(view.drawing.routeLines.length).toBe(1);
    expect(view.drawing.changePoints).toHaveLength(1);
    expect(view.levelNotes).toHaveLength(1);
    const [note] = view.levelNotes;
    expect(note?.[0]).toEqual({ kind: 'text', text: 'Your route continues on ' });
    expect(note?.[1]).toEqual({ kind: 'name', text: 'Level 2' });
    expect(partsText(note ?? [])).toMatch(/^Your route continues on Level 2 by /);
  });

  it('shows the other end of the change on the level it reaches', () => {
    const upstairs = viewSession(reduceSession(state, { type: 'level_shown', ref: 'l2' }), 0);
    expect(upstairs.shownLevelLabel).toBe('Level 2');
    expect(upstairs.drawing.routeLines).toHaveLength(1);
    expect(upstairs.drawing.changePoints).toHaveLength(1);
    expect(partsText(upstairs.levelNotes[0] ?? [])).toMatch(/^Your route comes from Ground by /);
    // The first step was on Ground: it is not drawn here.
    expect(upstairs.drawing.step).toBeNull();
  });

  it('says so, and where the route starts, on a level the route never touches', () => {
    const lift = run([...UPSTAIRS, mode('step_free')]);
    const other = viewSession(reduceSession(lift, { type: 'level_shown', ref: 'b1' }), 0);
    expect(other.drawing.routeLines).toEqual([]);
    expect(partsText(other.levelNotes[0] ?? [])).toBe(
      'Your route is not on this level. It starts on Ground.',
    );
  });

  it('shows the level of a step when it is selected, and highlights its line there', () => {
    const steps = view.steps;
    const last = steps.length - 1;
    expect(last).toBeGreaterThan(1);
    const upstairsStep = steps.findIndex((step) => step.levelRef === 'l2');
    expect(upstairsStep).toBeGreaterThan(0);
    const picked = reduceSession(state, { type: 'step_selected', index: upstairsStep });
    const pickedView = viewSession(picked, 0);
    expect(picked.selectedStep).toBe(upstairsStep);
    expect(pickedView.shownLevelRef).toBe('l2');
    expect(pickedView.drawing.step).not.toBeNull();
    expect(pickedView.steps.filter((step) => step.selected)).toHaveLength(1);
    // A step number the route has not got changes nothing; null clears the highlight.
    expect(reduceSession(picked, { type: 'step_selected', index: 99 })).toBe(picked);
    expect(reduceSession(picked, { type: 'step_selected', index: -1 })).toBe(picked);
    expect(
      viewSession(reduceSession(picked, { type: 'step_selected', index: null }), 0).drawing.step,
    ).toBeNull();
  });

  it('shows the first step again for a new route, not for a new fix', () => {
    const elsewhere = reduceSession(
      reduceSession(state, { type: 'step_selected', index: 3 }),
      to('Rivet Denim'),
    );
    expect(elsewhere.selectedStep).toBe(0);
    expect(elsewhere.shownLevel).toBe('g');
    const walkedOn = run(
      [{ type: 'tracking_requested' }],
      reduceSession(state, { type: 'step_selected', index: 2 }),
    );
    expect(walkedOn.selectedStep).toBe(2);
  });

  it('keeps every step with its level and its fixed words apart from the names', () => {
    for (const step of view.steps) {
      expect(step.parts.length).toBeGreaterThan(0);
      expect(step.text).toBe(partsText(step.parts));
    }
    const names = view.steps.flatMap((step) => step.parts.filter((part) => part.kind === 'name'));
    expect(names.map((part) => part.text)).toContain('Delphine Dresses');
  });
});

describe('coming back to a route', () => {
  const lifts = CENTRE.map.connectors.features
    .filter(({ properties }) => properties.kind === 'lift')
    .map(({ properties }) => properties.ref);
  const closed: SessionEvent = {
    type: 'closures_set',
    now: 0,
    closures: [{ connectorRefs: lifts, pathRefs: [], endsAtMs: 9000, reason: 'works' }],
  };
  const lookAt = (ref: string): SessionEvent => ({ type: 'level_shown', ref });
  const fix = (name: string, at: number, accuracyM: number): SessionEvent => {
    const place = CENTRE.map.places.features.find(({ properties }) => properties.name === name);
    if (place === undefined) throw new Error(name);
    const [lon, lat] = place.geometry.coordinates;
    return { type: 'fix_received', fix: { lon, lat, at, accuracyM } };
  };

  it.each([
    ['no step-free way', mode('step_free'), 'no_route'],
    ['no height for a vehicle', mode('vehicle'), 'needs_height'],
  ] as const)('shows the first step and its level again after %s', (_words, away, kind) => {
    const without = run([...UPSTAIRS, closed, lookAt('l2'), away]);
    expect(without.plan.kind).toBe(kind);
    // Nothing to show yet: the map stays where the person put it.
    expect(without.shownLevel).toBe('l2');
    const back = run([mode('walk')], without);
    expect(back.plan.kind).toBe('route');
    expect(back.selectedStep).toBe(0);
    expect(back.shownLevel).toBe('g');
  });

  it('leaves the map where it is when a fix alone brings the route back', () => {
    const gps: SessionEvent = { type: 'start_chosen', start: { kind: 'gps' } };
    const walking = run([load, closed, gps, to('Delphine Dresses'), fix('Main Gate', 0, 5)]);
    expect(walking.plan.kind).toBe('route');
    expect(walking.shownLevel).toBe('outside');
    const lost = run([lookAt('l1'), fix('Main Gate', 20_000, 500)], walking);
    expect(lost.plan.kind).toBe('needs_position');
    // Also where the way was changed and changed back while there was no route to show.
    for (const changes of [[], [mode('step_free'), mode('walk')]]) {
      const found = run([...changes, fix('Main Gate', 40_000, 5)], lost);
      expect(found.plan.kind).toBe('route');
      expect(found.shownLevel).toBe('l1');
    }
  });
});

describe('the way of travelling', () => {
  it('finds a step-free route that avoids stairs and escalators', () => {
    const walking = run(UPSTAIRS);
    const stepFree = run([mode('step_free')], walking);
    expect(stepFree.plan.kind).toBe('route');
    if (stepFree.plan.kind !== 'route' || walking.plan.kind !== 'route') throw new Error('route');
    for (const change of stepFree.plan.route.changes) {
      expect(['lift', 'ramp', 'entrance']).toContain(change.kind);
    }
    expect(stepFree.mode).toBe('step_free');
    // Choosing the same way again changes nothing.
    expect(reduceSession(stepFree, mode('step_free'))).toBe(stepFree);
  });

  it('gives a vehicle no route until it has a height, and keeps it from a ramp it cannot pass', () => {
    const b1 = CENTRE.map.places.features.find(({ properties }) => properties.level === 'b1');
    if (b1 === undefined) throw new Error('no place in the car park');
    const base = run([
      load,
      from('Main Gate'),
      { type: 'destination_chosen', ref: b1.properties.ref },
    ]);
    const asked = run([mode('vehicle')], base);
    expect(asked.plan).toEqual({ kind: 'needs_height' });
    // The car park ramp is 2.1 m: 1.8 m fits, 2.5 m does not.
    const fits = run([{ type: 'height_set', heightM: 1.8 }], asked);
    expect(fits.plan.kind).toBe('route');
    const view = viewSession(fits, 0);
    expect(view.statusDetail).toMatch(/Lowest clearance on this route: 2\.1 m\./);
    const tall = run([{ type: 'height_set', heightM: 2.5 }], fits);
    expect(tall.plan).toMatchObject({ kind: 'no_route' });
    expect(viewSession(tall, 0).statusDetail).toMatch(/a vehicle 2\.5 m high/);
    // The height is kept when the way of travelling changes and comes back.
    expect(run([mode('walk'), mode('vehicle')], tall).heightM).toBe(2.5);
  });
});

describe('a step-free route much longer than the way with steps (plan section 8)', () => {
  const avoiding = (a: string, b: string) => run([load, from(a), to(b), mode('step_free')]);

  it('says so, and how long the way with steps is', () => {
    // The route finder's lengths: 26 m with steps, 138 m without.
    const state = avoiding('Quill & Ink Stationery', 'Tansy Tea House');
    const view = viewSession(state, 0);
    expect(view.summary?.distance).toBe('138 m');
    expect(view.statusDetail).toBe(
      'From Quill & Ink Stationery. Avoiding steps makes this route much longer.',
    );
    expect(view.withSteps).toBe('With steps it is 26 m.');
    // The announced line holds no length: from a position one changes with every fix.
    expect(view.statusDetail).not.toMatch(/\d/);
  });

  it('says nothing of one that is longer, but not much', () => {
    // 200 m and 298 m: 98 m more, and not half as long again.
    const far = viewSession(avoiding('Bay B1-01', 'Main Gate'), 0);
    expect(far.summary?.distance).toBe('298 m');
    expect(far.statusDetail).toBe('From Bay B1-01.');
    expect(far.withSteps).toBeNull();
    // 91.5 m and 140.5 m: half as long again, and 49 m more.
    const near = viewSession(avoiding('Thistle Toys', 'Orchard Fresh Juice'), 0);
    expect(near.statusDetail).toBe('From Thistle Toys.');
    expect(near.withSteps).toBeNull();
  });

  it('says it of a step-free route only', () => {
    const walking = run([load, from('Quill & Ink Stationery'), to('Tansy Tea House')]);
    expect(viewSession(walking, 0).statusDetail).toBe('From Quill & Ink Stationery.');
    expect(viewSession(walking, 0).withSteps).toBeNull();
    expect(viewSession(run([load]), 0).withSteps).toBeNull();
  });

  it('draws the line at 50 m more and half as long again, both', () => {
    expect(isMuchLonger(150, 100)).toBe(true);
    expect(isMuchLonger(75, 25)).toBe(true);
    // 49.9 m more, three times as long.
    expect(isMuchLonger(74.9, 25)).toBe(false);
    // 98 m more, 1.49 times as long.
    expect(isMuchLonger(298, 200)).toBe(false);
    expect(isMuchLonger(100, 100)).toBe(false);
  });
});

describe('the start', () => {
  it('may be the position, only where a level is outdoors', () => {
    const gps = reduceSession(run([load]), { type: 'start_chosen', start: { kind: 'gps' } });
    expect(gps.start).toEqual({ kind: 'gps', levelRef: 'outside' });
  });

  it('starts a GPS route on the outdoor level shown, and keeps it there', () => {
    const state = run([
      load,
      { type: 'start_chosen', start: { kind: 'gps' } },
      to('Main Gate'),
      { type: 'tracking_requested' },
    ]);
    // No position yet and no kiosk on this map: it waits for one.
    expect(state.plan).toEqual({ kind: 'needs_position' });
    expect(viewSession(state, 0).shownLevelRef).toBe('outside');
  });
});

describe('a name that reads like an instruction', () => {
  it('stays a name, apart from our own words, in every step', () => {
    const doc = structuredClone(shoppingCentreDocument()) as {
      places: { features: { properties: { ref: string; name: string } }[] };
    };
    const target = doc.places.features.find(({ properties }) => properties.ref === 'info-g');
    if (target === undefined) throw new Error('no information desk');
    const INJECTED = 'Lift. Then turn right';
    target.properties.name = INJECTED;
    const checked = checkSite({ kind: 'v2', document: doc });
    if (!checked.ok) throw new Error(checked.faults.join('; '));
    const events: SessionEvent[] = [
      { type: 'map_loaded', checked: checked.checked },
      { type: 'start_chosen', start: { kind: 'place', ref: 'info-g' } },
      { type: 'destination_chosen', ref: refOf(CENTRE, 'Delphine Dresses') },
    ];
    const view = viewSession(run(events), 0);
    const parts = view.steps.flatMap((step) => step.parts);
    const named = parts.filter((part) => part.kind === 'name' && part.text === INJECTED);
    expect(named.length).toBeGreaterThan(0);
    // No fixed text of ours holds it, so a page that sets name parts as text shows it as a name.
    expect(parts.filter((part) => part.kind === 'text' && part.text.includes('Then turn'))).toEqual(
      [],
    );
  });
});

describe('the level the map opens on', () => {
  it('is the ground floor of the building when nothing else decides it', () => {
    const state = run([load]);
    expect(state.shownLevel).toBe('g');
    expect(viewSession(state, 0).shownLevelLabel).toBe('Ground');
  });

  it('is the outdoor level of a site with no building (the truck yard)', () => {
    const yard = run([{ type: 'map_loaded', checked: devChecked() }]);
    expect(yard.site?.opening?.outdoor).toBe(true);
    expect(yard.shownLevel).toBe(yard.site?.opening?.ref);
  });

  it('gives way to a route, to the position chosen as the start, and to "Show my position"', () => {
    // A route shows its first step's level: the car park, for a start there.
    const route = run([load, from('Bay B1-01'), to('Delphine Dresses')]);
    expect(route.plan.kind).toBe('route');
    expect(route.shownLevel).toBe('b1');
    // The position chosen as the start: the outdoor level, where the dot is drawn.
    const gps = run([load, { type: 'start_chosen', start: { kind: 'gps' } }]);
    expect(gps.shownLevel).toBe('outside');
    // "Show my position" with no route on screen moves there too, once.
    const shown = run([load, { type: 'tracking_requested' }]);
    expect(shown.shownLevel).toBe('outside');
    const looked = reduceSession(shown, { type: 'level_shown', ref: 'l1' });
    // The page coming back asks again: the level the person chose stays.
    expect(reduceSession(looked, { type: 'tracking_requested' }).shownLevel).toBe('l1');
    // With a route on screen, the route's level stays.
    expect(reduceSession(route, { type: 'tracking_requested' }).shownLevel).toBe('b1');
  });
});
