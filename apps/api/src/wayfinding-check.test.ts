/**
 * The worker runner of the wayfinding checks (./wayfinding-check.ts): one check in flight per
 * organisation, so that one organisation's imports cannot hold every slot (finding 4 of the step
 * 2.2 review), and the result of a real worker.
 */
import { describe, expect, it } from 'vitest';
import { wayfindingTestMap } from '../test/support.ts';
import { HttpError } from './errors.ts';
import {
  checkClosureInWorker,
  checkImportInWorker,
  CHECKS_AT_ONCE,
  CHECKS_PER_ORG,
  derivePublicInWorker,
} from './wayfinding-check.ts';

describe('the wayfinding check slots', () => {
  it('runs one check per organisation at a time, and another organisation’s beside it', async () => {
    expect(CHECKS_PER_ORG).toBe(1);
    const text = JSON.stringify(wayfindingTestMap());
    const first = checkImportInWorker('org-a', text);
    // Refused at once, before any worker starts: the organisation's slot is taken.
    const second = await checkImportInWorker('org-a', text).then(
      () => null,
      (error: unknown) => error,
    );
    expect(second).toBeInstanceOf(HttpError);
    expect(second).toMatchObject({
      code: 'service_unavailable',
      message: 'Another map of this organisation is being checked. Try again in a moment.',
      headers: { 'retry-after': '5' },
    });
    // A publish of the same organisation waits its turn too.
    await expect(
      derivePublicInWorker('org-a', text, { compared: null, closures: [], now: 0 }),
    ).rejects.toMatchObject({
      code: 'service_unavailable',
    });
    // Another organisation is checked beside it.
    const other = await checkImportInWorker('org-b', text);
    expect(other.ok).toBe(true);
    const done = await first;
    expect(done.ok).toBe(true);
    // The slot is free again once the check ended.
    expect((await checkImportInWorker('org-a', text)).ok).toBe(true);
  }, 30_000);

  it('runs two checks at a time in one process, and refuses a third organisation until one ends', async () => {
    expect(CHECKS_AT_ONCE).toBe(2);
    const text = JSON.stringify(wayfindingTestMap());
    const running = [checkImportInWorker('org-c', text), checkImportInWorker('org-d', text)];
    await expect(checkImportInWorker('org-e', text)).rejects.toMatchObject({
      code: 'service_unavailable',
      message: 'Other maps are being checked. Try again in a moment.',
      headers: { 'retry-after': '5' },
    });
    for (const check of running) expect((await check).ok).toBe(true);
    // Both slots are free again, and the refused organisation's own slot was given back.
    expect((await checkImportInWorker('org-e', text)).ok).toBe(true);
  }, 30_000);
});

describe('a closure on a map crowded with detail', () => {
  it('is worked out within the worker’s memory: 6,000 places beside a path of 2,081 points', async () => {
    // Five runs of 416 points 1.2 cm apart, 0.7 m from run to run, with every place among them.
    const at = (x: number, y: number) =>
      [135 + x / 96_300, -30 + y / 111_195].map((degrees) => Number(degrees.toFixed(7)));
    const line = Array.from({ length: 5 * 416 }, (_, n) => {
      const [run, along] = [Math.floor(n / 416), n % 416];
      return at((run % 2 === 0 ? along : 415 - along) * 0.012, run * 0.7);
    });
    const feature = (type: string, coordinates: unknown, properties: object) => ({
      type: 'Feature',
      geometry: { type, coordinates },
      properties: { level: 'ground', audience: 'public', name: null, ...properties },
    });
    const of = (features: unknown[]) => ({ type: 'FeatureCollection', features });
    const map = {
      ...wayfindingTestMap(),
      levels: of([
        feature('Polygon', [[at(-20, -20), at(20, -20), at(20, 20), at(-20, 20), at(-20, -20)]], {
          ref: 'ground',
          level: undefined,
          ordinal: 0,
          name: 'Ground',
          short_name: 'G',
          building: null,
          outdoor: false,
        }),
      ]),
      places: of(
        Array.from({ length: 6000 }, (_, n) =>
          feature('Point', at(0.3 + (n % 60) * 0.05, 0.3 + Math.floor(n / 60) * 0.02), {
            ref: `r${String(n)}`,
            code: null,
            kind: n === 0 ? 'entrance' : 'room',
            name: `Room ${String(n)}`,
          }),
        ),
      ),
      paths: of([
        feature('LineString', [at(-3, -3), ...line], {
          ref: 'walk',
          modes: 'walk',
          step_free: true,
          oneway: 'no',
          max_height_m: null,
        }),
      ]),
    };
    const result = await checkClosureInWorker('org-f', JSON.stringify(map), {
      pathRefs: ['walk'],
      connectorRefs: [],
      startRefs: [],
      alsoClosed: { paths: [], connectors: [] },
    });
    if (!result.ok) throw new Error(JSON.stringify(result).slice(0, 500));
    expect(
      result.effect?.losses.map(({ profile, served, cutOff }) => [profile, served, cutOff.length]),
    ).toEqual([
      ['walk', 5999, 5999],
      ['step_free', 5999, 5999],
    ]);
  }, 30_000);
});
