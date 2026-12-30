import { describe, expect, expectTypeOf, it } from 'vitest';
import type { AuditEventShapes } from './audit.ts';
import { ROUTE_RESPONSE_SCHEMAS } from './responses.ts';
import { ROUTES } from './routes.ts';
import {
  PlayerClosuresResponseSchema,
  WAYFINDING_CLOSURES_OPEN_PER_MAP_MAX,
  WayfindingClosureClearRequestSchema,
  WayfindingClosureCreateSchema,
} from './wayfinding-closure.ts';
import { WAYFINDING_OPEN_MAX_CLOSURES } from './wayfinding-map.ts';

const body = {
  versionId: '7B0C1D7E-3F51-4C8D-9A60-1D2E3F405162',
  pathRefs: ['path-1'],
  connectorRefs: ['lift-a'],
  reason: 'works',
  startsAt: null,
  endsAt: '2026-12-24T01:00:00.000Z',
  confirmsCutOff: false,
};
const takes = (changes: object) =>
  WayfindingClosureCreateSchema.safeParse({ ...body, ...changes }).success;
const refs = (n: number, prefix = 'p') => Array.from({ length: n }, (_, i) => `${prefix}-${i}`);

describe('a closure request', () => {
  it('names the published version in lower case and keeps the references as sent', () => {
    expect(WayfindingClosureCreateSchema.parse(body)).toEqual({
      ...body,
      versionId: '7b0c1d7e-3f51-4c8d-9a60-1d2e3f405162',
    });
  });

  it('names between one and 200 paths and connectors together, each once', () => {
    expect(takes({ pathRefs: [], connectorRefs: [] })).toBe(false);
    expect(takes({ pathRefs: [], connectorRefs: ['lift-a'] })).toBe(true);
    expect(takes({ pathRefs: refs(100), connectorRefs: refs(100, 'c') })).toBe(true);
    expect(takes({ pathRefs: refs(100), connectorRefs: refs(101, 'c') })).toBe(false);
    expect(takes({ pathRefs: ['Path-1', 'path-1'] })).toBe(false);
    expect(takes({ connectorRefs: ['lift-a', 'LIFT-A'] })).toBe(false);
  });

  it('takes no text of a member: no other key, no other reason, no reference with a space', () => {
    expect(takes({ note: 'Closed for the party' })).toBe(false);
    expect(takes({ reason: 'Closed for the party' })).toBe(false);
    expect(takes({ pathRefs: ['Closed for the party'] })).toBe(false);
  });

  it('must say when it ends, and whether what it cuts off was confirmed', () => {
    expect(takes({ endsAt: null })).toBe(false);
    expect(takes({ endsAt: '2026-12-24' })).toBe(false);
    expect(takes({ endsAt: '0000-12-24T01:00:00Z' })).toBe(false);
    expect(takes({ confirmsCutOff: undefined })).toBe(false);
  });

  it('is cleared with no fields', () => {
    expect(WayfindingClosureClearRequestSchema.safeParse({}).success).toBe(true);
    expect(WayfindingClosureClearRequestSchema.safeParse({ at: null }).success).toBe(false);
  });

  it('leaves room for every open closure of a map in one public answer', () => {
    expect(WAYFINDING_CLOSURES_OPEN_PER_MAP_MAX).toBe(50);
    expect(WAYFINDING_CLOSURES_OPEN_PER_MAP_MAX).toBeLessThanOrEqual(WAYFINDING_OPEN_MAX_CLOSURES);
  });
});

describe('the closure routes', () => {
  it('have a response contract each', () => {
    for (const route of [
      `GET ${ROUTES.wayfindingMapClosuresPattern}`,
      `POST ${ROUTES.wayfindingMapClosuresPattern}`,
      `POST ${ROUTES.wayfindingClosureClearPattern}`,
    ]) {
      expect(Object.hasOwn(ROUTE_RESPONSE_SCHEMAS, route), route).toBe(true);
    }
  });

  it('write audit details of ids, counts, codes and times: no reference and no name (D3)', () => {
    type Added = AuditEventShapes['wayfinding.closure_add']['detail'];
    expectTypeOf<keyof Added>().toEqualTypeOf<
      | 'mapId'
      | 'versionId'
      | 'paths'
      | 'connectors'
      | 'reason'
      | 'startsAt'
      | 'endsAt'
      | 'cutOff'
      | 'noWayOut'
      | 'confirmed'
    >();
    expectTypeOf<Added['paths' | 'connectors']>().toEqualTypeOf<number>();
    expectTypeOf<keyof AuditEventShapes['wayfinding.closure_clear']['detail']>().toEqualTypeOf<
      'mapId' | 'paths' | 'connectors' | 'inForce'
    >();
  });
});

describe('what a screen is told', () => {
  const map = { assetId: body.versionId, kept: true, paths: ['path-12'], connectors: ['lift-a'] };

  it('is the references of each map, with no reason, time or map id', () => {
    expect(PlayerClosuresResponseSchema.parse({ maps: [map] })).toEqual({ maps: [map] });
    expect(PlayerClosuresResponseSchema.safeParse({ maps: [] }).success).toBe(true);
    for (const more of [{ reason: 'works' }, { endsAt: body.endsAt }, { mapId: body.versionId }]) {
      expect(PlayerClosuresResponseSchema.safeParse({ maps: [{ ...map, ...more }] }).success).toBe(
        false,
      );
    }
    expect(PlayerClosuresResponseSchema.safeParse({ maps: [], count: 1 }).success).toBe(false);
  });

  it('has room for every closure a map may have open, and every map a screen can be given', () => {
    const all = refs(50 * 200);
    // A push holds up to 50 maps, and the maps of three publications are sent.
    const maps = [
      { ...map, paths: all },
      { ...map, connectors: all },
      ...Array.from({ length: 148 }, () => map),
    ];
    expect(maps).toHaveLength(150);
    expect(PlayerClosuresResponseSchema.safeParse({ maps }).success).toBe(true);
  });
});
