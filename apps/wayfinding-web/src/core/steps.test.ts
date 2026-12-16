import { describeWayfindingRouteV2, findWayfindingRouteV2 } from '@tinnox/domain';
import { describe, expect, it } from 'vitest';
import { siteOf } from './session.ts';
import { shoppingCentre } from './site.test-support.ts';
import {
  partsText,
  routeNotes,
  routeOnLevel,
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
    const views = stepViews(STEPS, 1, labelOf);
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
    expect(stepViews(STEPS, null, labelOf).some((view) => view.selected)).toBe(false);
  });

  it('keeps the fixed words and the names apart: a name is never in a text part', () => {
    for (const step of STEPS) {
      const views = stepViews([step], null, labelOf);
      const names = step.parts.filter((part) => part.kind === 'name').map((part) => part.name);
      const shown = views[0]?.parts.filter((part) => part.kind === 'name').map((part) => part.text);
      expect(shown).toEqual(names);
    }
  });

  it('labels the level a step leaves and, for a change of level, the one it reaches', () => {
    const views = stepViews(STEPS, null, labelOf);
    const change = views.find((view) => view.toLevelLabel !== null);
    expect(change?.toLevelLabel).toBe('Level 2');
    expect(change?.levelLabel).toBe('Ground');
    expect(views.filter((view) => view.toLevelLabel === null).length).toBeGreaterThan(0);
    // A level the picker does not know falls back to the route's own name for it.
    expect(stepViews(STEPS, null, () => null)[0]?.levelLabel).toBe(STEPS[0]?.level.name);
  });

  it('has a signature that changes with the sentences, and not with the selection', () => {
    const views = stepViews(STEPS, 0, labelOf);
    expect(stepsSignature(views)).toBe(stepsSignature(stepViews(STEPS, 2, labelOf)));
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
