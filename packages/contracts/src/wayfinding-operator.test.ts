/// <reference types="node" />
/**
 * Contract tests for the operator routes of wayfinding maps (CMS-116 step 2.2;
 * docs/wayfinding-plan.md section 6.2): the request schemas hold what migration 0027 holds, and
 * the audit details can carry no name, label, token, address or document.
 */
import { randomBytes } from 'node:crypto';
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  ROUTES,
  WAYFINDING_IMPORT_MAX_DEPTH,
  WAYFINDING_LINK_LABEL_MAX_LENGTH,
  WAYFINDING_MAP_FIELDS,
  WAYFINDING_MAP_NAME_MAX_LENGTH,
  WAYFINDING_PUBLIC_TITLE_MAX_LENGTH,
  WayfindingImportQuerySchema,
  WayfindingLinkCreateSchema,
  WayfindingLinkDtoSchema,
  wayfindingLinkAddress,
  WayfindingLinkRevokeRequestSchema,
  WayfindingMapCreateSchema,
  WayfindingMapPatchSchema,
  WAYFINDING_PUBLISH_MAX_BODY_BYTES,
  WayfindingPublishRequestSchema,
  WayfindingVersionDtoSchema,
  WayfindingWithdrawRequestSchema,
  type AuditEventShapes,
} from './index.ts';
import { ROUTE_RESPONSE_SCHEMAS } from './responses.ts';

const ID = '7A1C2E3F-1111-4222-8333-444455556666';

describe('the query of an import', () => {
  it('takes the number of versions the editor saw, or nothing, and no other member', () => {
    expect(WayfindingImportQuerySchema.parse({})).toEqual({});
    expect(WayfindingImportQuerySchema.parse({ versionsSeen: '0' })).toEqual({ versionsSeen: 0 });
    expect(WayfindingImportQuerySchema.parse({ versionsSeen: '50' })).toEqual({ versionsSeen: 50 });
    for (const bad of ['', '51', '-1', '1.5', '01', ' 1', ['1', '2']]) {
      expect(WayfindingImportQuerySchema.safeParse({ versionsSeen: bad }).success).toBe(false);
    }
    expect(WayfindingImportQuerySchema.safeParse({ versionsseen: '1' }).success).toBe(false);
  });
});

describe('map requests', () => {
  it('trims names and titles, and holds them to the limits of 0027', () => {
    expect(
      WayfindingMapCreateSchema.parse({ name: '  Campus ', publicTitle: ' Main ', siteId: null }),
    ).toEqual({ name: 'Campus', publicTitle: 'Main', siteId: null });
    const ok = (name: string, publicTitle: string): boolean =>
      WayfindingMapCreateSchema.safeParse({ name, publicTitle, siteId: null }).success;
    expect(ok('n'.repeat(WAYFINDING_MAP_NAME_MAX_LENGTH), 't')).toBe(true);
    expect(ok('n'.repeat(WAYFINDING_MAP_NAME_MAX_LENGTH + 1), 't')).toBe(false);
    expect(ok('n', 't'.repeat(WAYFINDING_PUBLIC_TITLE_MAX_LENGTH))).toBe(true);
    expect(ok('n', 't'.repeat(WAYFINDING_PUBLIC_TITLE_MAX_LENGTH + 1))).toBe(false);
    // Not blank, one line, no direction controls, no half of a surrogate pair.
    for (const bad of ['   ', 'Two\nlines', 'a‮b', 'a\ud800b']) {
      expect(ok('n', bad), JSON.stringify(bad)).toBe(false);
      expect(ok(bad, 't'), JSON.stringify(bad)).toBe(false);
    }
  });

  it('gives body ids in lower case, and takes no other field', () => {
    expect(
      WayfindingMapCreateSchema.parse({ name: 'n', publicTitle: 't', siteId: ID }).siteId,
    ).toBe(ID.toLowerCase());
    expect(
      WayfindingMapCreateSchema.safeParse({ name: 'n', publicTitle: 't', siteId: null, orgId: ID })
        .success,
    ).toBe(false);
    expect(WayfindingMapCreateSchema.safeParse({ name: 'n', publicTitle: 't' }).success).toBe(
      false,
    );
  });

  it('patches at least one of the closed list of fields', () => {
    expect(WAYFINDING_MAP_FIELDS).toEqual(['name', 'publicTitle', 'siteId']);
    expect(WayfindingMapPatchSchema.safeParse({}).success).toBe(false);
    expect(WayfindingMapPatchSchema.parse({ siteId: null })).toEqual({ siteId: null });
    expect(WayfindingMapPatchSchema.safeParse({ deletedAt: null }).success).toBe(false);
  });
});

describe('the publish and the withdrawal', () => {
  it('needs the version, the one it replaces and a known confirmation code', () => {
    const body = { versionId: ID, replacesVersionId: null, confirmation: 'public_and_safe_1' };
    expect(WayfindingPublishRequestSchema.parse(body)).toEqual({
      ...body,
      versionId: ID.toLowerCase(),
    });
    const { replacesVersionId: _left, ...withoutReplaced } = body;
    expect(WayfindingPublishRequestSchema.safeParse(withoutReplaced).success).toBe(false);
    for (const confirmation of [undefined, 'yes', true, 'public_and_safe_2']) {
      expect(WayfindingPublishRequestSchema.safeParse({ ...body, confirmation }).success).toBe(
        false,
      );
    }
    // An earlier version is published again only when the request says which
    // publish of it the member saw (step 5.3).
    for (const [again, taken] of [
      [{ publishedAt: '2026-12-19T00:00:00.000Z' }, true],
      [undefined, true],
      [true, false],
      [{}, false],
      [{ publishedAt: null }, false],
      [{ publishedAt: 'yesterday' }, false],
      // Nothing else: a member the server does not know is not passed over in silence.
      [{ publishedAt: '2026-12-19T00:00:00.000Z', by: 'me' }, false],
    ] as const) {
      expect(WayfindingPublishRequestSchema.safeParse({ ...body, again }).success).toBe(taken);
    }
    // The closures the member saw, and those of them accepted as opened again (step 5.2): ids, no
    // more than a map may have open.
    for (const [ids, taken] of [
      [[], true],
      [Array.from({ length: 50 }, () => ID), true],
      [Array.from({ length: 51 }, () => ID), false],
      [['corridor'], false],
      [true, false],
    ] as const) {
      for (const field of ['closuresSeen', 'reopensClosures']) {
        expect(WayfindingPublishRequestSchema.safeParse({ ...body, [field]: ids }).success).toBe(
          taken,
        );
      }
    }
    // What the member confirmed by name (DEC-63): four lists, each reference once in its own.
    const confirms = {
      compared: null,
      walks: [],
      walksWithoutRef: 0,
      connectors: [],
      emergency: [],
      closedOff: [],
    };
    const refs = (count: number) => Array.from({ length: count }, (_, n) => `r${String(n)}`);
    for (const [part, taken] of [
      [{}, true],
      [{ compared: { versionId: ID, publishedAt: '2026-12-19T00:00:00.000Z' } }, true],
      [{ compared: { versionId: ID } }, false],
      [{ compared: undefined }, false],
      [{ walks: refs(19_999), emergency: ['pool'] }, true],
      [{ walks: refs(20_000), emergency: ['pool'] }, false],
      // A walk and a place may have one reference; one place stands in one of its two lists.
      [{ walks: ['a'], connectors: ['a'], emergency: ['a'] }, true],
      [{ walks: ['a', 'A'] }, false],
      [{ emergency: ['a'], closedOff: ['a'] }, false],
      [{ walks: ['not a reference'] }, false],
      [{ walksWithoutRef: -1 }, false],
      [{ seen: true }, false],
    ] as const) {
      expect(
        WayfindingPublishRequestSchema.safeParse({ ...body, confirms: { ...confirms, ...part } })
          .success,
      ).toBe(taken);
    }
    // The size limit of the design: 20,000 references of 64 characters beside an ordinary body.
    expect(WAYFINDING_PUBLISH_MAX_BODY_BYTES).toBe(1_602_144);
    // No time, no member: the database stamps both.
    expect(
      WayfindingPublishRequestSchema.safeParse({ ...body, publishedAt: '2026-12-19T00:00:00Z' })
        .success,
    ).toBe(false);
    expect(WayfindingWithdrawRequestSchema.safeParse({}).success).toBe(false);
    expect(WayfindingWithdrawRequestSchema.parse({ versionId: ID })).toEqual({
      versionId: ID.toLowerCase(),
    });
  });
});

describe('links', () => {
  it('takes a label and a reference or null, and never a token', () => {
    expect(WayfindingLinkCreateSchema.parse({ label: ' Gate 3 ', startRef: 'gate-3' })).toEqual({
      label: 'Gate 3',
      startRef: 'gate-3',
    });
    expect(
      WayfindingLinkCreateSchema.safeParse({
        label: 'x'.repeat(WAYFINDING_LINK_LABEL_MAX_LENGTH + 1),
        startRef: null,
      }).success,
    ).toBe(false);
    expect(
      WayfindingLinkCreateSchema.safeParse({ label: 'x', startRef: 'two words' }).success,
    ).toBe(false);
    const token = randomBytes(32).toString('base64url');
    expect(
      WayfindingLinkCreateSchema.safeParse({ label: 'x', startRef: null, token }).success,
    ).toBe(false);
    expect(WayfindingLinkRevokeRequestSchema.safeParse({ reason: 'leak' }).success).toBe(false);
  });

  it('puts the token in the fragment of the address, so no server reads it', () => {
    const token = randomBytes(32).toString('base64url');
    const address = wayfindingLinkAddress('https://map.tinnox-one.com.au', token);
    expect(address).toBe(`https://map.tinnox-one.com.au/#t=${token}`);
    expect(new URL(address).hash).toBe(`#t=${token}`);
    expect(new URL(address).search).toBe('');
    expect(WayfindingLinkDtoSchema.shape.address.safeParse(address).success).toBe(true);
  });
});

describe('answers and routes', () => {
  it('lists a version by its columns, with no document', () => {
    const keys = Object.keys(WayfindingVersionDtoSchema.shape);
    expect(keys.some((key) => /document$|^public(Document)?$/.test(key))).toBe(false);
    expect(keys).toContain('documentSha256');
  });

  it('has a response contract for each of the fifteen routes', () => {
    const routes = [
      `GET ${ROUTES.wayfindingMaps}`,
      `POST ${ROUTES.wayfindingMaps}`,
      `GET ${ROUTES.wayfindingMapPattern}`,
      `PATCH ${ROUTES.wayfindingMapPattern}`,
      `DELETE ${ROUTES.wayfindingMapPattern}`,
      `GET ${ROUTES.wayfindingMapVersionsPattern}`,
      `POST ${ROUTES.wayfindingMapVersionsPattern}`,
      `POST ${ROUTES.wayfindingMapPublishPattern}`,
      `POST ${ROUTES.wayfindingMapWithdrawPattern}`,
      `GET ${ROUTES.wayfindingMapLinksPattern}`,
      `GET ${ROUTES.wayfindingMapLinkOpensPattern}`,
      `GET ${ROUTES.wayfindingMapLinkOpensExportPattern}`,
      `POST ${ROUTES.wayfindingMapLinksPattern}`,
      `GET ${ROUTES.wayfindingMapScreensPattern}`,
      `POST ${ROUTES.wayfindingLinkRevokePattern}`,
    ];
    for (const route of routes)
      expect(Object.hasOwn(ROUTE_RESPONSE_SCHEMAS, route), route).toBe(true);
    expect(ROUTES.wayfindingMapPublish('a b')).toBe('/api/wayfinding/maps/a%20b/publish');
  });

  it('nests no deeper than a format 2 map needs, twice over', () => {
    expect(WAYFINDING_IMPORT_MAX_DEPTH).toBe(16);
  });
});

describe('audit details (D3)', () => {
  it('carry ids, counts and closed codes: no name, label, token, address or document', () => {
    expectTypeOf<
      keyof AuditEventShapes['wayfinding.map_create']['detail']
    >().toEqualTypeOf<'siteId'>();
    expectTypeOf<
      AuditEventShapes['wayfinding.map_update']['detail']['fields'][number]
    >().toEqualTypeOf<'name' | 'publicTitle' | 'siteId'>();
    expectTypeOf<keyof AuditEventShapes['wayfinding.map_delete']['detail']>().toEqualTypeOf<
      'publishedVersionId' | 'activeLinks'
    >();
    type Import = AuditEventShapes['wayfinding.version_import']['detail'];
    expectTypeOf<keyof Extract<Import, { bytes: unknown }>>().toEqualTypeOf<
      'mapId' | 'bytes' | 'checkerVersion' | 'warningCodes'
    >();
    expectTypeOf<Extract<Import, { bytes: unknown }>['warningCodes']>().toEqualTypeOf<number>();
    // A refused import: a closed reason and a count, never a finding's text, path or name.
    expectTypeOf<keyof Extract<Import, { reason: unknown }>>().toEqualTypeOf<
      'mapId' | 'reason' | 'faults'
    >();
    expectTypeOf<Extract<Import, { reason: unknown }>['reason']>().toEqualTypeOf<
      'not_json' | 'too_deep' | 'too_large' | 'faults' | 'full' | 'stale' | 'not_checked'
    >();
    expectTypeOf<Extract<Import, { reason: unknown }>['faults']>().toEqualTypeOf<
      number | undefined
    >();
    type Publish = AuditEventShapes['wayfinding.publish']['detail'];
    expectTypeOf<
      Extract<Publish, { confirmation: unknown }>['confirmation']
    >().toEqualTypeOf<'public_and_safe_1'>();
    expectTypeOf<Extract<Publish, { reason: unknown }>['reason']>().toEqualTypeOf<
      | 'stale'
      | 'already_published'
      | 'check_failed'
      | 'link_start_hidden'
      | 'closure_unseen'
      | 'closure_reopened'
      | 'step_free_unconfirmed'
      | 'emergency_unconfirmed'
      | 'emergency_no_way'
      | 'licence_required'
      | 'switched_off'
      | 'not_checked'
    >();
    expectTypeOf<keyof AuditEventShapes['wayfinding.link_create']['detail']>().toEqualTypeOf<
      'mapId' | 'hasStart'
    >();
    expectTypeOf<
      keyof AuditEventShapes['wayfinding.link_revoke']['detail']
    >().toEqualTypeOf<'mapId'>();
  });
});
