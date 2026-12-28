import { DisplayPatchSchema, ROUTES, type PermissionKey } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import {
  checkRouteTable,
  DISPLAY_PATCH_KEYS,
  displayPatchKeys,
  LICENCE_RULES,
  meets,
  meetsKeys,
  parseRole,
  PermissionDeniedError,
  REFINES,
  requirePermission,
  ROUTE_PERMISSIONS,
  routeKey,
  tagScopeKey,
  type LicenceRule,
  type RouteRule,
} from './permissions.ts';

/** The 60 rows of docs/portal-v2/stage-c.md section 6.1 and the 3 of stage-c-alerts.md section 4, written out. */
const EXPECTED_ROUTES = [
  'GET /api/sites',
  'GET /api/displays',
  'POST /api/displays',
  'GET /api/displays/status',
  'GET /api/displays/:id',
  'PATCH /api/displays/:id',
  'DELETE /api/displays/:id',
  'POST /api/displays/:id/claim',
  'POST /api/displays/:id/revoke-player',
  // Sound (CMS-242).
  'PATCH /api/displays/:id/sound',
  'POST /api/displays/:id/mute',
  'GET /api/displays/:id/status',
  'GET /api/media',
  'POST /api/media',
  'GET /api/media/:id',
  'PATCH /api/media/:id',
  'DELETE /api/media/:id',
  'GET /api/media/:id/preview',
  'GET /api/media/:id/thumbnail',
  'GET /api/media/:id/usage',
  'GET /api/apps',
  'POST /api/apps',
  'GET /api/apps/:id',
  'PATCH /api/apps/:id',
  'DELETE /api/apps/:id',
  'GET /api/schedules',
  'POST /api/schedules',
  'GET /api/schedules/:id',
  'PUT /api/schedules/:id',
  'DELETE /api/schedules/:id',
  'GET /api/layouts',
  'POST /api/layouts',
  'GET /api/layouts/:id',
  'PUT /api/layouts/:id',
  'DELETE /api/layouts/:id',
  'GET /api/tags',
  'POST /api/tags',
  'PATCH /api/tags/:id',
  'DELETE /api/tags/:id',
  'GET /api/folders',
  'POST /api/folders',
  'PATCH /api/folders/:id',
  'DELETE /api/folders/:id',
  'GET /api/playlists',
  'POST /api/playlists',
  'GET /api/playlists/:id',
  'PUT /api/playlists/:id',
  'DELETE /api/playlists/:id',
  'POST /api/playlists/:id/duplicate',
  'POST /api/playlists/:id/publish',
  'GET /api/push',
  'POST /api/push',
  'GET /api/overview',
  'GET /api/audit',
  'GET /api/members',
  'GET /api/members/names',
  'PATCH /api/members/:id',
  'POST /api/members/:id/remove',
  'POST /api/members/:id/sign-out',
  'GET /api/invites',
  'POST /api/invites',
  'POST /api/invites/:id/cancel',
  'GET /api/alert-recipients',
  'POST /api/alert-recipients',
  'DELETE /api/alert-recipients/:id',
  'GET /api/emergency-messages',
  'POST /api/emergency-messages',
  'GET /api/emergency-messages/:id',
  'POST /api/emergency-messages/:id/clear',
  'GET /api/reports/playback',
  'GET /api/reports/playback/export',
  'GET /api/wayfinding/maps',
  'POST /api/wayfinding/maps',
  'GET /api/wayfinding/maps/:id',
  'PATCH /api/wayfinding/maps/:id',
  'DELETE /api/wayfinding/maps/:id',
  'GET /api/wayfinding/maps/:id/versions',
  'POST /api/wayfinding/maps/:id/versions',
  'GET /api/wayfinding/maps/:id/versions/:versionId/document',
  'POST /api/wayfinding/maps/:id/publish',
  'POST /api/wayfinding/maps/:id/withdraw',
  'GET /api/wayfinding/maps/:id/links',
  'GET /api/wayfinding/maps/:id/link-opens',
  'GET /api/wayfinding/maps/:id/link-opens/export',
  'GET /api/wayfinding/maps/:id/screens',
  'POST /api/wayfinding/maps/:id/links',
  'POST /api/wayfinding/links/:id/revoke',
  // Closures (CMS-155).
  'GET /api/wayfinding/maps/:id/closures',
  'POST /api/wayfinding/maps/:id/closures',
  'POST /api/wayfinding/closures/:id/clear',
  // Wayfinding apps (CMS-117): a map on a screen.
  'GET /api/wayfinding/apps',
  'POST /api/wayfinding/apps',
  'GET /api/wayfinding/apps/:id',
  'PATCH /api/wayfinding/apps/:id',
  'DELETE /api/wayfinding/apps/:id',
  'GET /api/media/:id/pages/:n',
  'GET /api/media/:id/pages/:n/thumbnail',
  'GET /api/web-pages',
  'POST /api/web-pages',
  'GET /api/web-pages/:id',
  'PATCH /api/web-pages/:id',
  'DELETE /api/web-pages/:id',
];

describe('[B16] ROUTE_PERMISSIONS', () => {
  it('has exactly the 63 routes of the build specs, the 4 of emergency messages (CMS-14), the 2 of the playback report (CMS-16), the 2 of document pages (CMS-17), the 5 of web pages (CMS-18), the 16 of wayfinding maps (CMS-116, CMS-117 and CMS-219), the 3 of their closures (CMS-155), the 5 of Wayfinding apps (CMS-117) and the 2 of a screen’s sound (CMS-242), each pattern a ROUTES value', () => {
    expect(EXPECTED_ROUTES).toHaveLength(102);
    expect(Object.keys(ROUTE_PERMISSIONS).sort()).toEqual([...EXPECTED_ROUTES].sort());
    const patterns = new Set<string>(Object.values(ROUTES).filter((v) => typeof v === 'string'));
    for (const key of Object.keys(ROUTE_PERMISSIONS)) {
      const [method, pattern] = key.split(' ');
      expect(['GET', 'POST', 'PATCH', 'PUT', 'DELETE']).toContain(method);
      expect(patterns.has(pattern ?? '')).toBe(true);
    }
    const reads = Object.keys(ROUTE_PERMISSIONS).filter((key) => key.startsWith('GET '));
    expect(reads).toHaveLength(46);
  });

  it('gives every read org.read, activity.read, member.read, report.read, alerts.manage or (a map document) map.write and no write org.read', () => {
    for (const [key, rule] of Object.entries(ROUTE_PERMISSIONS)) {
      const keys = 'all' in rule ? rule.all : rule.any;
      // The alert list holds addresses, so reading it needs alerts.manage (stage-c-alerts.md A2).
      if (key === `GET ${ROUTES.alertRecipients}`) {
        expect(keys).toEqual(['alerts.manage']);
        continue;
      }
      // A stored map document holds hidden features, so reading it needs map.write (CMS-116).
      if (key === `GET ${ROUTES.wayfindingMapVersionDocumentPattern}`) {
        expect(keys).toEqual(['map.write']);
        continue;
      }
      const readKeys: PermissionKey[] = ['org.read', 'activity.read', 'member.read', 'report.read'];
      if (key.startsWith('GET ')) {
        expect(keys).toHaveLength(1);
        expect(readKeys).toContain(keys[0]);
      } else {
        for (const k of keys) expect(readKeys).not.toContain(k);
      }
    }
  });

  it('says what every route audits: a read nothing, a write at least one action (D3)', () => {
    for (const [key, rule] of Object.entries(ROUTE_PERMISSIONS)) {
      if (key.startsWith('GET ')) {
        expect(rule.audit, key).toEqual({ none: 'read_only' });
      } else {
        expect('actions' in rule.audit ? rule.audit.actions.length : 0, key).toBeGreaterThan(0);
      }
    }
    // A row cannot leave the statement out: the type has no optional `audit`.
    // @ts-expect-error a row says what the route audits (write(rule, ...actions) or read(rule))
    const silent: RouteRule = { all: ['org.read'] };
    expect(silent).toBeDefined();
  });

  it('uses refines only on the display PATCH, the new tag and the wayfinding map PATCH', () => {
    const refined = Object.entries(ROUTE_PERMISSIONS)
      .filter(([, rule]) => 'refine' in rule)
      .map(([key, rule]) => [key, 'refine' in rule ? rule.refine : null]);
    expect(Object.fromEntries(refined)).toEqual({
      'PATCH /api/displays/:id': 'displayPatchFields',
      'POST /api/tags': 'tagScopeFromBody',
      'PATCH /api/wayfinding/maps/:id': 'wayfindingMapPatchFields',
    });
  });

  // D20: the scope of a stored tag is known only after a lookup, so a change or deletion needs
  // both scopes' keys, decided by the guard before the handler runs.
  it('needs the content key and screen.setup together to change or delete a tag (D20)', () => {
    expect(ROUTE_PERMISSIONS['PATCH /api/tags/:id']).toMatchObject({
      all: ['content.write', 'screen.setup'],
    });
    expect(ROUTE_PERMISSIONS['DELETE /api/tags/:id']).toMatchObject({
      all: ['content.delete', 'screen.setup'],
    });
  });
});

/**
 * The read-only rule (docs/licence-phase-1-build-spec.md section 6.1, approvals 6 and 7): every
 * write row says what it asks of the organisation's licence. The rows the rule never refuses and
 * the rows that decide for themselves are written out, so a change to either shows in review.
 */
describe('the licence rule of every write (licence spec 6.1)', () => {
  /** Look and remove: every removal, and clearing an emergency message. */
  const ALWAYS = [
    'POST /api/displays/:id/revoke-player',
    'DELETE /api/displays/:id',
    'DELETE /api/media/:id',
    'DELETE /api/apps/:id',
    'DELETE /api/web-pages/:id',
    'DELETE /api/wayfinding/apps/:id',
    'DELETE /api/schedules/:id',
    'DELETE /api/layouts/:id',
    'DELETE /api/tags/:id',
    'DELETE /api/folders/:id',
    'DELETE /api/playlists/:id',
    'POST /api/members/:id/remove',
    'POST /api/members/:id/sign-out',
    'POST /api/invites/:id/cancel',
    'DELETE /api/alert-recipients/:id',
    'POST /api/emergency-messages/:id/clear',
    // Wayfinding maps (CMS-116, CMS-155): delete a map, take its published version down, revoke
    // a link, end a closure.
    'DELETE /api/wayfinding/maps/:id',
    'POST /api/wayfinding/maps/:id/withdraw',
    'POST /api/wayfinding/links/:id/revoke',
    'POST /api/wayfinding/closures/:id/clear',
    // No removal: a way that cannot be used is closed whatever the licence (Michael, 24 Dec 2026).
    'POST /api/wayfinding/maps/:id/closures',
    // No removal: staff can always stop the noise of a screen (Michael, 27 Dec 2026).
    'POST /api/displays/:id/mute',
  ];
  /**
   * The routes whose refusal commits an audit row, so they decide it themselves; sending an
   * emergency message among them, within the licence's limits while read-only or to a parked
   * screen (shared decision 5; docs/licence-parked-screens-design.md section 3.12).
   */
  const ROUTE = [
    'POST /api/displays/:id/claim',
    'POST /api/media',
    'POST /api/playlists/:id/publish',
    'POST /api/push',
    'POST /api/emergency-messages',
    'POST /api/wayfinding/maps/:id/publish',
  ];
  const rows = Object.entries(ROUTE_PERMISSIONS);
  const withRule = (licence: LicenceRule): string[] =>
    rows
      .filter(([, rule]) => rule.licence === licence)
      .map(([key]) => key)
      .sort();

  it('gives every write one of the three rules, and no read any', () => {
    expect(LICENCE_RULES).toEqual(['active', 'always', 'route']);
    for (const [key, rule] of rows) {
      if (key.startsWith('GET ')) expect(rule.licence, key).toBeUndefined();
      else expect(LICENCE_RULES, key).toContain(rule.licence);
    }
    expect(rows.filter(([key]) => !key.startsWith('GET '))).toHaveLength(56);
  });

  it('never refuses exactly the removals, the clearing of an emergency message, the wayfinding withdrawal, the end and the add of a closure, and muting a screen', () => {
    expect(withRule('always')).toEqual([...ALWAYS].sort());
    // Every DELETE is a removal.
    for (const [key] of rows.filter(([key]) => key.startsWith('DELETE '))) {
      expect(ALWAYS, key).toContain(key);
    }
  });

  it('leaves exactly the claim, the upload, the two publishes, push and sending an emergency message to their routes', () => {
    expect(withRule('route')).toEqual([...ROUTE].sort());
  });

  it('[B26.1] refuses every other write unless the organisation is active', () => {
    const named = new Set([...ALWAYS, ...ROUTE]);
    const active = rows
      .filter(([key]) => !key.startsWith('GET ') && !named.has(key))
      .map(([key]) => key)
      .sort();
    expect(withRule('active')).toEqual(active);
    expect(active).toHaveLength(28);
  });

  it('cannot leave a write without its rule, nor give a read one', () => {
    const writes = { actions: ['folder.create'] } as const;
    const reads = { none: 'read_only' } as const;
    // @ts-expect-error a write says what it asks of the licence (write(keys, licence, ...actions))
    const unruled: RouteRule = { all: ['content.write'], audit: writes };
    // @ts-expect-error a read states no licence rule: the gate never sees it
    const reading: RouteRule = { all: ['org.read'], audit: reads, licence: 'active' };
    expect([unruled, reading]).toHaveLength(2);
  });
});

describe('routeKey', () => {
  it('reads HEAD as GET and upper-cases the method', () => {
    expect(routeKey('HEAD', ROUTES.media)).toBe('GET /api/media');
    expect(routeKey('get', ROUTES.media)).toBe('GET /api/media');
    expect(routeKey('POST', ROUTES.media)).toBe('POST /api/media');
  });
});

describe('checkRouteTable', () => {
  const table: Record<string, RouteRule> = {
    'GET /api/media': { all: ['org.read'], audit: { none: 'read_only' } },
    'POST /api/tags': {
      any: ['content.write', 'screen.setup'],
      refine: 'tagScopeFromBody',
      audit: { actions: ['tag.create'] },
      licence: 'active',
    },
  };

  it('accepts a matching set, with HEAD twins read as GET', () => {
    expect(
      checkRouteTable(new Set(['GET /api/media', 'HEAD /api/media', 'POST /api/tags']), table),
    ).toEqual([]);
  });

  it('reports a registered route without an entry', () => {
    const problems = checkRouteTable(
      new Set(['GET /api/media', 'POST /api/tags', 'DELETE /api/media/:id']),
      table,
    );
    expect(problems).toEqual(['no permission entry for DELETE /api/media/:id']);
  });

  it('reports an entry without a registered route', () => {
    expect(checkRouteTable(new Set(['GET /api/media']), table)).toEqual([
      'permission entry POST /api/tags matches no registered route',
    ]);
  });

  it('reports an any entry with an unknown refine', () => {
    const broken = {
      'POST /api/tags': {
        any: ['content.write'],
        refine: 'guess',
        audit: { actions: ['tag.create'] },
        licence: 'active',
      },
    } as unknown as Record<string, RouteRule>;
    expect(checkRouteTable(new Set(['POST /api/tags']), broken)).toEqual([
      'permission entry POST /api/tags names an unknown refine guess',
    ]);
  });

  it('reports a write with no licence rule and a read with one', () => {
    const broken = {
      'GET /api/media': { all: ['org.read'], audit: { none: 'read_only' }, licence: 'active' },
      'POST /api/folders': { all: ['content.write'], audit: { actions: ['folder.create'] } },
      'DELETE /api/folders/:id': {
        all: ['content.delete'],
        audit: { actions: ['folder.delete'] },
        licence: 'sometimes',
      },
    } as unknown as Record<string, RouteRule>;
    expect(
      checkRouteTable(
        new Set(['GET /api/media', 'POST /api/folders', 'DELETE /api/folders/:id']),
        broken,
      ),
    ).toEqual([
      'permission entry GET /api/media only reads, and names a licence rule',
      'permission entry POST /api/folders changes state, and names no licence rule',
      'permission entry DELETE /api/folders/:id changes state, and names no licence rule',
    ]);
  });

  it('reports every entry when nothing was registered', () => {
    expect(checkRouteTable(new Set())).toHaveLength(102);
  });
});

describe('display PATCH fields', () => {
  it('maps every field of the schema, and only those', () => {
    expect(Object.keys(DISPLAY_PATCH_KEYS).sort()).toEqual(
      Object.keys(DisplayPatchSchema.shape).sort(),
    );
    expect(Object.keys(DISPLAY_PATCH_KEYS)).toHaveLength(15);
    for (const field of Object.keys(DisplayPatchSchema.shape)) {
      expect(displayPatchKeys([field])).toHaveLength(1);
    }
  });

  it('maps fields to keys, unique and in PERMISSION_KEYS order', () => {
    expect(displayPatchKeys(['name', 'description', 'tagIds'])).toEqual(['screen.details']);
    expect(displayPatchKeys(['tagChanges'])).toEqual(['screen.details']);
    expect(displayPatchKeys(['workingHours'])).toEqual(['screen.hours']);
    expect(displayPatchKeys(['alertOfflineMinutes', 'alertBackOnline'])).toEqual(['screen.alerts']);
    expect(displayPatchKeys(['rotation', 'canvas', 'contentRect', 'defaultFit'])).toEqual([
      'screen.setup',
    ]);
    expect(
      displayPatchKeys(['assignedLayoutId', 'assignedPlaylistId', 'assignedScheduleId']),
    ).toEqual(['screen.assign']);
    expect(displayPatchKeys(['rotation', 'name', 'assignedPlaylistId', 'workingHours'])).toEqual([
      'screen.assign',
      'screen.details',
      'screen.hours',
      'screen.setup',
    ]);
  });

  it('ignores unknown fields', () => {
    expect(displayPatchKeys(['orgId', 'constructor', '__proto__'])).toEqual([]);
    expect(displayPatchKeys(['name', 'orgId'])).toEqual(['screen.details']);
  });

  it('refines from the body: fields of an object, null for anything else', () => {
    expect(REFINES.displayPatchFields({ name: 'x', rotation: 90 })).toEqual([
      'screen.details',
      'screen.setup',
    ]);
    expect(REFINES.displayPatchFields({})).toEqual([]);
    expect(REFINES.displayPatchFields(null)).toBeNull();
    expect(REFINES.displayPatchFields(['name'])).toBeNull();
    expect(REFINES.displayPatchFields('name')).toBeNull();
  });
});

describe('tag scopes', () => {
  it('maps 2 scopes and 2 actions', () => {
    expect(tagScopeKey('media', 'write')).toBe('content.write');
    expect(tagScopeKey('media', 'delete')).toBe('content.delete');
    expect(tagScopeKey('display', 'write')).toBe('screen.setup');
    expect(tagScopeKey('display', 'delete')).toBe('screen.setup');
  });

  it('refines a new tag from its scope', () => {
    expect(REFINES.tagScopeFromBody({ scope: 'display', name: 'x' })).toEqual(['screen.setup']);
    expect(REFINES.tagScopeFromBody({ scope: 'media', name: 'x' })).toEqual(['content.write']);
    expect(REFINES.tagScopeFromBody({ scope: 'other' })).toBeNull();
    expect(REFINES.tagScopeFromBody({})).toBeNull();
    expect(REFINES.tagScopeFromBody('display')).toBeNull();
    expect(REFINES.tagScopeFromBody(null)).toBeNull();
  });

  it('[B16] needs map.publish as well to change a map’s public title, whatever else the PATCH names (decision W4)', () => {
    const refine = REFINES.wayfindingMapPatchFields;
    expect(refine({ publicTitle: 'Campus' })).toEqual(['map.write', 'map.publish']);
    expect(refine({ name: 'x', publicTitle: null })).toEqual(['map.write', 'map.publish']);
    expect(refine({ name: 'x', siteId: null })).toEqual(['map.write']);
    expect(refine({})).toEqual(['map.write']);
    expect(refine(null)).toBeNull();
    expect(refine(['publicTitle'])).toBeNull();
    // An Editor renames; only an Admin or Owner retitles.
    expect(meets('editor', { all: ['map.write'] })).toBe(true);
    expect(meets('editor', { all: ['map.write', 'map.publish'] })).toBe(false);
    expect(meets('admin', { all: ['map.write', 'map.publish'] })).toBe(true);
  });

  // No real role holds content.write without screen.setup (stage-c.md 1.3), so a hypothetical
  // key set shows the refinement decides.
  it('refuses a display tag and allows a media tag for a key set with content.write only', () => {
    const held = new Set<PermissionKey>(['org.read', 'content.write']);
    const rule = ROUTE_PERMISSIONS['POST /api/tags'];
    expect(rule !== undefined && 'any' in rule && meetsKeys(held, { any: rule.any })).toBe(true);
    const display = REFINES.tagScopeFromBody({ scope: 'display' }) ?? [];
    const media = REFINES.tagScopeFromBody({ scope: 'media' }) ?? [];
    expect(meetsKeys(held, { all: display })).toBe(false);
    expect(meetsKeys(held, { all: media })).toBe(true);
  });

  // D20: a split of the keys refuses a change rather than widening it, for a tag of either scope.
  it('refuses a change and a deletion for a key set with one of the two keys (D20)', () => {
    const patch = ROUTE_PERMISSIONS['PATCH /api/tags/:id'];
    const remove = ROUTE_PERMISSIONS['DELETE /api/tags/:id'];
    if (patch === undefined || !('all' in patch) || remove === undefined || !('all' in remove)) {
      throw new Error('the tag change and deletion rules are all-of');
    }
    const contentOnly = new Set<PermissionKey>(['org.read', 'content.write', 'content.delete']);
    const screensOnly = new Set<PermissionKey>(['org.read', 'screen.setup']);
    const both = new Set<PermissionKey>([...contentOnly, ...screensOnly]);
    for (const rule of [patch, remove]) {
      expect(meetsKeys(contentOnly, rule)).toBe(false);
      expect(meetsKeys(screensOnly, rule)).toBe(false);
      expect(meetsKeys(both, rule)).toBe(true);
    }
  });
});

describe('meets', () => {
  it('needs every key of an all-of requirement', () => {
    expect(meets('editor', { all: ['content.write', 'push.publish'] })).toBe(true);
    expect(meets('editor', { all: ['content.write', 'audit.read'] })).toBe(false);
    expect(meets('viewer', { all: ['org.read'] })).toBe(true);
    expect(meets('viewer', { all: ['content.write'] })).toBe(false);
    expect(meets('admin', { all: ['member.manage'] })).toBe(true);
  });

  it('needs one key of an any-of requirement', () => {
    expect(meets('editor', { any: ['audit.read', 'screen.setup'] })).toBe(true);
    expect(meets('viewer', { any: ['content.write', 'screen.setup'] })).toBe(false);
    expect(meets('owner', { any: ['member.manage'] })).toBe(true);
  });

  it('fails closed for a value that is not a role', () => {
    expect(meets('operator' as never, { all: ['org.read'] })).toBe(false);
  });
});

describe('parseRole', () => {
  it('knows the four roles and nothing else', () => {
    expect(parseRole('owner')).toBe('owner');
    expect(parseRole('admin')).toBe('admin');
    expect(parseRole('editor')).toBe('editor');
    expect(parseRole('viewer')).toBe('viewer');
    expect(parseRole('operator')).toBeNull();
    expect(parseRole('Owner')).toBeNull();
    expect(parseRole('')).toBeNull();
  });
});

describe('requirePermission', () => {
  it('passes a role that meets the requirement', () => {
    expect(() => requirePermission('editor', { all: ['screen.setup'] })).not.toThrow();
  });

  it('throws a 403 that carries the audit record', () => {
    let caught: unknown;
    try {
      requirePermission('viewer', { all: ['content.delete'] });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(PermissionDeniedError);
    const denied = caught as PermissionDeniedError;
    expect(denied.statusCode).toBe(403);
    expect(denied.code).toBe('forbidden');
    expect(denied.message).toBe("Your role doesn't allow this.");
    expect(denied.record).toEqual({ keys: ['content.delete'], reason: 'role', always: false });
  });

  it('always records a refusal by a people-route rule', () => {
    try {
      requirePermission('viewer', { any: ['member.manage'] }, 'rank');
      expect.unreachable();
    } catch (error) {
      expect((error as PermissionDeniedError).record).toEqual({
        keys: ['member.manage'],
        reason: 'rank',
        always: true,
      });
    }
  });
});
