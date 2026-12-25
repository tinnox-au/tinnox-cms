import { describe, expect, it } from 'vitest';
import { checkSite } from './site.ts';
import { shoppingCentre, shoppingCentreDocument } from './site.test-support.ts';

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
