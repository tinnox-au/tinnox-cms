import { WAYFINDING_CONNECTOR_KINDS } from '@tinnox/contracts';
import { describeWayfindingRouteV2, findWayfindingRouteV2 } from '@tinnox/domain';
import { describe, expect, it } from 'vitest';
import { siteOf } from './session.ts';
import { shoppingCentre } from './site.test-support.ts';
import {
  partsText,
  routeNotes,
  routeOnLevel,
  stepIcon,
  stepOnLevel,
  stepsSignature,
  stepViews,
} from './steps.ts';

const SITE = siteOf(shoppingCentre());
const labelOf = (ref: string) => SITE.levelByKey.get(ref.toLowerCase())?.label ?? null;

function route(from: string, to: string, kind: 'walk' | 'step_free' = 'walk') {
  const found = findWayfindingRouteV2(SITE.graph, {
    from: { kind: 'place', ref: from },
    to: { kind: 'place', ref: to },
    profile: { kind },
  });
  if (found.kind !== 'route') throw new Error('expected a route');
  return found;
}

const ROUTE = route('info-g', 'shop-l2-s01');
const STEPS = describeWayfindingRouteV2(ROUTE, SITE.graph);

describe('the step list', () => {
  it('has one view for each step, built from its parts, with its level and the one selected', () => {
    const views = stepViews(STEPS, 1, labelOf, ROUTE.changes);
    expect(views).toHaveLength(STEPS.length);
    views.forEach((view, index) => {
      const step = STEPS[index];
      expect(view.text).toBe(step?.text);
      expect(partsText(view.parts)).toBe(step?.text);
      expect(view.levelRef).toBe(step?.level.ref);
      expect(view.needsMap).toBe(step?.needsMap);
      expect(view.selected).toBe(index === 1);
    });
    expect(views.map((view) => view.selected).filter(Boolean)).toHaveLength(1);
    expect(stepViews(STEPS, null, labelOf, ROUTE.changes).some((view) => view.selected)).toBe(
      false,
    );
  });

  it('keeps the fixed words and the names apart: a name is never in a text part', () => {
    for (const step of STEPS) {
      const views = stepViews([step], null, labelOf, ROUTE.changes);
      const names = step.parts.filter((part) => part.kind === 'name').map((part) => part.name);
      const shown = views[0]?.parts.filter((part) => part.kind === 'name').map((part) => part.text);
      expect(shown).toEqual(names);
    }
  });

  it('labels the level a step leaves and, for a change of level, the one it reaches', () => {
    const views = stepViews(STEPS, null, labelOf, ROUTE.changes);
    const change = views.find((view) => view.toLevelLabel !== null);
    expect(change?.toLevelLabel).toBe('Level 2');
    expect(change?.levelLabel).toBe('Ground');
    expect(views.filter((view) => view.toLevelLabel === null).length).toBeGreaterThan(0);
    // A level the picker does not know falls back to the route's own name for it.
    expect(stepViews(STEPS, null, () => null, ROUTE.changes)[0]?.levelLabel).toBe(
      STEPS[0]?.level.name,
    );
  });

  it('has a signature that changes with the sentences, and not with the selection', () => {
    const views = stepViews(STEPS, 0, labelOf, ROUTE.changes);
    expect(stepsSignature(views)).toBe(stepsSignature(stepViews(STEPS, 2, labelOf, ROUTE.changes)));
    expect(stepsSignature(views)).not.toBe(stepsSignature(views.slice(1)));
  });
});

describe('where the route meets a level', () => {
  it('has one line of the route on each level it is on, and the points it changes at', () => {
    expect(routeOnLevel(ROUTE, 'g').lines).toHaveLength(1);
    expect(routeOnLevel(ROUTE, 'l2').lines).toHaveLength(1);
    expect(routeOnLevel(ROUTE, 'L2').lines).toHaveLength(1);
    expect(routeOnLevel(ROUTE, 'b1')).toEqual({ lines: [], changes: [] });
    expect(routeOnLevel(ROUTE, 'g').changes).toEqual([ROUTE.changes[0]?.fromPoint]);
    expect(routeOnLevel(ROUTE, 'l2').changes).toEqual([ROUTE.changes[0]?.toPoint]);
  });

  it('says where it continues from and to, with the names apart, and what a level it misses is', () => {
    const [down] = routeNotes(ROUTE, 'g', labelOf);
    expect(down?.filter((part) => part.kind === 'name').map((part) => part.text)[0]).toBe(
      'Level 2',
    );
    expect(partsText(down ?? [])).toMatch(/^Your route continues on Level 2 by .+\.$/);
    const [up] = routeNotes(ROUTE, 'l2', labelOf);
    expect(partsText(up ?? [])).toMatch(/^Your route comes from Ground by .+\.$/);
    expect(partsText(routeNotes(ROUTE, 'b1', labelOf)[0] ?? [])).toBe(
      'Your route is not on this level. It starts on Ground.',
    );
  });

  it('names a connector that has no name by what it is, for every kind the format has', () => {
    const words = {
      lift: 'the lift',
      stairs: 'the stairs',
      escalator: 'the escalator',
      ramp: 'the ramp',
      travelator: 'the travelator',
      entrance: 'the entrance',
    } as const;
    // The table above is the whole list: a kind added to the format fails here, not on a phone.
    expect(Object.keys(words).sort()).toEqual([...WAYFINDING_CONNECTOR_KINDS].sort());
    for (const kind of WAYFINDING_CONNECTOR_KINDS) {
      const unnamed = {
        ...ROUTE,
        changes: ROUTE.changes.map((change) => ({ ...change, kind, name: null })),
      };
      expect(partsText(routeNotes(unnamed, 'g', labelOf)[0] ?? [])).toBe(
        `Your route continues on Level 2 by ${words[kind]}.`,
      );
      // With a name, the kind and then the name, as a name: never the two run together.
      const named = {
        ...ROUTE,
        changes: ROUTE.changes.map((change) => ({ ...change, kind, name: 'North' })),
      };
      expect(routeNotes(named, 'g', labelOf)[0]).toEqual([
        { kind: 'text', text: 'Your route continues on ' },
        { kind: 'name', text: 'Level 2' },
        { kind: 'text', text: ` by the ${kind}, ` },
        { kind: 'name', text: 'North' },
        { kind: 'text', text: '.' },
      ]);
    }
  });

  it('says nothing about a route that stays on the level', () => {
    expect(routeNotes(route('info-g', 'atm-g-1'), 'g', labelOf)).toEqual([]);
  });

  it("gives a step's line on the level it is on, and nothing on another", () => {
    const first = STEPS[0];
    expect(stepOnLevel(first, 'g')).toEqual({ line: first?.line, point: first?.point });
    expect(stepOnLevel(first, 'l2')).toBeNull();
    expect(stepOnLevel(undefined, 'g')).toBeNull();
  });
});

describe('the picture beside each step', () => {
  it('shows the way a step turns, a change of level, and the arrival', () => {
    const icon = (kind: Parameters<typeof stepIcon>[0]['kind'], turn: string | null = null) =>
      stepIcon({ kind, turn } as Parameters<typeof stepIcon>[0]);
    expect(icon('start')).toBe('straight');
    expect(icon('start', 'left')).toBe('left');
    expect(icon('continue')).toBe('straight');
    expect(icon('door')).toBe('straight');
    for (const turn of ['slight_left', 'left', 'sharp_left', 'keep_left']) {
      expect(icon('turn', turn)).toBe('left');
    }
    for (const turn of ['slight_right', 'right', 'sharp_right', 'keep_right']) {
      expect(icon('turn', turn)).toBe('right');
    }
    expect(icon('turn', 'keep_middle')).toBe('straight');
    expect(icon('turn', 'around')).toBe('around');
    expect(icon('turn', 'follow_back')).toBe('around');
    expect(icon('arrive')).toBe('arrive');
  });

  it('shows what a change of level is by: stairs only for stairs', () => {
    const by = (kind: (typeof WAYFINDING_CONNECTOR_KINDS)[number]) =>
      stepIcon({ kind: 'change_level', turn: null }, kind);
    expect(WAYFINDING_CONNECTOR_KINDS.map((kind) => [kind, by(kind)])).toEqual([
      ['lift', 'lift'],
      ['stairs', 'stairs'],
      ['escalator', 'slope'],
      ['ramp', 'slope'],
      ['travelator', 'slope'],
      // A way in is a step of its own, a door; never a change of level.
      ['entrance', 'slope'],
    ]);
  });

  it('is in each step of a real route: the lift, and no stairs, when steps are avoided', () => {
    const icons = (kind: 'walk' | 'step_free') => {
      const found = route('info-g', 'shop-l2-s01', kind);
      const steps = describeWayfindingRouteV2(found, SITE.graph);
      return {
        by: found.changes.map((change) => change.kind),
        icons: stepViews(steps, 0, labelOf, found.changes).map((step) => step.icon),
      };
    };
    const free = icons('step_free');
    expect(free.by).toEqual(['lift']);
    expect(free.icons.filter((icon) => icon === 'lift')).toHaveLength(1);
    expect(free.icons).not.toContain('stairs');
    expect(free.icons.at(-1)).toBe('arrive');
  });
});
