import { describe, expect, it } from 'vitest';
import { checkSite } from './site.ts';
import { devMap, devMapText, shoppingCentre, shoppingCentreDocument } from './site.test-support.ts';

/** A shallow-enough copy of the shopping centre document to change. */
function document(): Record<string, { features: { properties: Record<string, unknown> }[] }> {
  return structuredClone(shoppingCentreDocument()) as ReturnType<typeof document>;
}

const LAYERS = ['levels', 'buildings', 'areas', 'places', 'paths', 'connectors'] as const;

describe('checking a format 2 map', () => {
  it('accepts the shopping centre and keeps its public part alone', () => {
    const whole = document();
    const hidden = LAYERS.flatMap((layer) =>
      (whole[layer]?.features ?? []).filter(
        ({ properties }) => properties['audience'] === 'hidden',
      ),
    );
    // The test site has hidden features, so the rule has something to hide.
    expect(hidden.length).toBeGreaterThan(0);
    const checked = shoppingCentre();
    for (const layer of LAYERS) {
      for (const feature of checked.map[layer].features) {
        expect(feature.properties.audience, layer).toBe('public');
      }
    }
    const refs = checked.map.connectors.features.map(({ properties }) => properties.ref);
    expect(refs).not.toContain('door-staff');
    expect(refs).toContain('door-main');
  });

  it("routes only on a map derived and checked again: what comes back is the checker's own", () => {
    const result = checkSite({ kind: 'v2', document: shoppingCentreDocument() });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // A map the checker returns, not one built by hand: the graph builder refuses any other.
    expect(result.checked.map.format).toBe(2);
    expect(Object.isFrozen(result.checked.map)).toBe(true);
  });

  it("shows the checker's faults, one line each, for a document it refuses", () => {
    const broken = document();
    // A place on a level that is not there.
    const place = broken['places']?.features[0];
    if (place === undefined) throw new Error('no place');
    place.properties['level'] = 'no-such-level';
    const result = checkSite({ kind: 'v2', document: broken });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.faults.length).toBeGreaterThan(0);
    for (const line of result.faults) expect(line).toMatch(/^[a-z_0-9]+ .*: .+/s);
  });

  it.each([null, 'text', 42, [], {}, { format: 1 }])(
    'refuses %j, with a fault to show',
    (value) => {
      const result = checkSite({ kind: 'v2', document: value });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.faults.length).toBeGreaterThan(0);
    },
  );

  it('has nothing public to show when every level is hidden', () => {
    const hidden = document();
    for (const layer of LAYERS) {
      for (const feature of hidden[layer]?.features ?? [])
        feature.properties['audience'] = 'hidden';
    }
    const result = checkSite({ kind: 'v2', document: hidden });
    expect(result.ok).toBe(false);
  });
});

describe('checking the three files of format 1', () => {
  const files = () => ({
    kind: 'v1' as const,
    roads: JSON.parse(devMapText('roads')) as unknown,
    places: JSON.parse(devMapText('places')) as unknown,
    areas: JSON.parse(devMapText('areas')) as unknown,
  });

  it('converts the development map and checks it as format 2: one outdoor level, no hidden feature', () => {
    const result = checkSite(files());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const map = result.checked.map;
    expect(
      map.levels.features.map(({ properties }) => [properties.name, properties.outdoor]),
    ).toEqual([['Ground', true]]);
    expect(map.places.features).toHaveLength(devMap().places.features.length);
    expect(map.paths.features).toHaveLength(devMap().roads.features.length);
    // Roads are for vehicles: nothing to walk on.
    expect(map.paths.features.every(({ properties }) => properties.modes === 'vehicle')).toBe(true);
  });

  it("shows the format 1 checker's own faults for a file that is not a map", () => {
    const result = checkSite({ ...files(), roads: { type: 'Nope' } });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.faults[0]).toMatch(/^not_feature_collection · roads\.geojson: /);
  });

  it('keeps the warnings of both checkers, as lines', () => {
    const result = checkSite(files());
    expect(Array.isArray(result.warnings)).toBe(true);
    for (const line of result.warnings) expect(typeof line).toBe('string');
  });
});
