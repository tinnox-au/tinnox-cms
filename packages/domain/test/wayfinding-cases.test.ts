/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs';
import type { WayfindingMapV2 } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import {
  buildWayfindingGraphV2,
  checkWayfindingMapV2,
  findWayfindingRouteV2,
  type WayfindingRouteRequestV2,
  type WayfindingRouteResultV2,
} from '../src/index.ts';

// The route engine against the cases of wayfinding-cases/, by the functions the apps call. The
// cases are plain JSON, so that another implementation of the engine can be held to them too:
// wayfinding-cases/README.md says how. Their answers are worked out by hand, never copied from
// what the engine gave.

interface CaseFile {
  readonly about: string;
  readonly map: WayfindingMapV2;
  readonly cases: readonly {
    readonly name: string;
    readonly question: WayfindingRouteRequestV2;
    readonly answer: Readonly<Record<string, unknown>>;
  }[];
}

const folder = new URL('./wayfinding-cases/', import.meta.url);
const files = readdirSync(folder)
  .filter((name) => name.endsWith('.json'))
  .map((name): [string, CaseFile] => [
    name,
    JSON.parse(readFileSync(new URL(name, folder), 'utf8')) as CaseFile,
  ]);

/** What a case's `answer` says of a route; no route is already as plain as that. */
const told = (found: WayfindingRouteResultV2) =>
  found.kind === 'none'
    ? found
    : {
        kind: found.kind,
        paths: found.legs.flatMap((leg) => leg.pieces.map((piece) => piece.ref)),
        rides: found.changes.map((change) => change.ref),
        lengthM: found.lengthM,
        timeS: found.timeS,
        startOffPathM: found.start.offPathM,
        endOffPathM: found.end.offPathM,
        lowestClearanceM: found.lowestClearanceM,
        lines: found.legs.map((leg) => leg.coordinates),
      };

/** `value` with each number good to 0.05 m or s, and each of a line's degrees to 0.0000005. */
function near(value: unknown, decimals: number): unknown {
  if (typeof value === 'number') return expect.closeTo(value, decimals);
  return Array.isArray(value) ? value.map((entry) => near(entry, decimals)) : value;
}
const expected = (answer: Readonly<Record<string, unknown>>) =>
  Object.fromEntries(
    Object.entries(answer).map(([key, value]) => [key, near(value, key === 'lines' ? 6 : 1)]),
  );

/** The same map with every layer listed the other way round: no answer may depend on it. */
const reversed = (map: WayfindingMapV2): unknown =>
  Object.fromEntries(
    Object.entries(map).map(([key, layer]) => [
      key,
      typeof layer === 'object' ? { ...layer, features: [...layer.features].reverse() } : layer,
    ]),
  );

function graphOf(map: unknown) {
  const result = checkWayfindingMapV2(map);
  if (!result.ok) throw new Error(result.faults.map(({ message }) => message).join(' | '));
  return buildWayfindingGraphV2(result.checked);
}

it('has cases to run', () => expect(files.length).toBeGreaterThan(0));

describe.each(files)('the wayfinding cases of %s', (_, { map, cases }) => {
  const graphs = [graphOf(map), graphOf(reversed(map))];
  it.each(cases)('$name', ({ question, answer }) => {
    for (const graph of graphs) {
      expect(told(findWayfindingRouteV2(graph, question))).toEqual(expected(answer));
    }
  });
});
