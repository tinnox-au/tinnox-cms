/**
 * Roles enforced (CMS-13, DEC-35; docs/portal-v2/stage-c.md sections 6.1 to 6.3).
 *
 * - Every operator route has an entry in ROUTE_PERMISSIONS (default deny). A start-up check
 *   compares the table with the registered routes and refuses to start on any difference.
 *   The entry also says what the route audits (`audit`, D3; ../route-audit.ts).
 * - `permissionGuard` decides each request from the session's role before the handler runs:
 *   a refusal is the same 403 for every id (own, unknown, another organisation's), because it
 *   is decided before any lookup.
 * - Every write transaction re-reads the member row FOR SHARE as its first statement, so no
 *   write commits under a role, or a session, that was taken away while the request was on its
 *   way. `changeOrg` of @tinnox/db runs no change without a `WritePermit`, and this module is
 *   the only one that issues an operator's (`changeAsOperator`): the permit's re-check is that
 *   first statement (SCR-34, adoption plan step 19). A refusal recorded on its own has the
 *   permit of ./refusal.ts, which changes nothing. `changePreOrg` enters an organisation with
 *   no permit, so lint keeps it to the files of PRE_ORG_CHANGE_FILES (eslint.config.js), whose
 *   transactions start before the organisation is known.
 * - The read-only rule (docs/licence-phase-1-build-spec.md section 6.1): every write row also
 *   states what it asks of the organisation's licence (`LicenceRule`), and the permit's re-check,
 *   after the role, refuses a write of an `active` row with 409 licence_required unless the
 *   organisation is active (`assertLicenceAllows`). Decided before the route looks anything up,
 *   so it is the same for every id, and a business refusal, so it writes no audit row (D3).
 *
 * Who holds which key: ROLE_PERMISSIONS in packages/domain/src/permissions.ts.
 */
import {
  PERMISSION_KEYS,
  RoleSchema,
  ROUTES,
  type AuditAction,
  type DisplayPatch,
  type LicenceState,
  type PermissionKey,
  type Role,
  type TagScope,
} from '@tinnox/contracts';
import {
  changeOrg,
  classifyDbError,
  isDeadlock,
  isLockTimeoutOrDeadlock,
  issueWritePermit,
  lockOrgMembership,
  membershipForCheck,
  settle,
  type Change,
  type ConstraintName,
  type DbFailure,
  type OrgReadTx,
  type OrgTx,
  type TxEnd,
  type WritePermit,
} from '@tinnox/db';
import { permissionsOf } from '@tinnox/domain';
import type { FastifyReply, FastifyRequest, RouteOptions } from 'fastify';
import type { AppContext } from '../context.ts';
import { HttpError } from '../errors.ts';
import { readLicenceState } from '../licence.ts';
import { audits, noAudit, type ActionsAudit, type RouteAudit } from '../route-audit.ts';
import {
  recordPermissionDenied,
  type DenialReason,
  type DenialRecord,
} from './permission-audit.ts';
import { operatorOf, type OperatorSession } from './session.ts';

export type RefineName = 'displayPatchFields' | 'tagScopeFromBody' | 'wayfindingMapPatchFields';
/** The keys a route needs. */
export type KeyRule =
  | { readonly all: readonly PermissionKey[] }
  | { readonly any: readonly PermissionKey[]; readonly refine: RefineName };
/**
 * What a write asks of the organisation's licence (docs/licence-phase-1-build-spec.md section
 * 6.1). Read-only means "look and remove", the same for a try-out and a locked organisation
 * (approval 6 of its section 10), and a locked organisation may still send an emergency message
 * (approval 7).
 * - `active`: refused with 409 licence_required unless the organisation is active, in the
 *   permit's re-check (`assertLicenceAllows`), before the route looks anything up.
 * - `always`: never refused for a licence: a removal, a sign-out, clearing an emergency message,
 *   closing part of a wayfinding map (a way that cannot be used is closed for visitors whatever
 *   the licence: Michael, 24 December 2026), and muting a screen (a screen plays on for a time
 *   after a lapse, and staff must be able to stop the noise: Michael, 27 December 2026).
 * - `route`: the gate lets it through, because the route decides for itself: its refusal must
 *   commit an audit row (the pairing claim, upload, publish and push: spec 6.2 and 6.3; the
 *   wayfinding map publish; and sending an emergency message, within the licence's limits while
 *   read-only or to a parked screen: docs/licence-parked-screens-design.md section 3.12).
 */
export type LicenceRule = 'active' | 'always' | 'route';
export const LICENCE_RULES: readonly LicenceRule[] = Object.freeze(['active', 'always', 'route']);
/**
 * A row of a route that only reads (read()): its statement is `read_only` and it can state no
 * licence rule. The read-only gate runs in a write's permit, and issueWritePermit (@tinnox/db)
 * issues none for a `read_only` statement (AUD-6); its other caller, `preCheck` of the wayfinding
 * maps, runs for writes only. So a read is never refused for a licence.
 */
export type ReadRule = KeyRule & {
  readonly audit: { readonly none: 'read_only' };
  readonly licence?: never;
};
/**
 * A row of a route that changes state (write()): the actions it audits (D3), and its licence
 * rule. A row with actions and no rule is neither this nor a ReadRule, so it does not compile.
 */
export type WriteRule = KeyRule & { readonly audit: ActionsAudit; readonly licence: LicenceRule };
/** A row of the table: the keys, what the route's own work audits, and a write's licence rule. */
export type RouteRule = ReadRule | WriteRule;
export type Requirement =
  { readonly all: readonly PermissionKey[] } | { readonly any: readonly PermissionKey[] };

declare module 'fastify' {
  interface FastifyRequest {
    /**
     * Set by `permissionGuard`: what the route needs from this request's role, and what the
     * route's row says it audits (for a refused attempt recorded on its own, ./refusal.ts).
     */
    permission: { readonly required: Requirement; readonly audit: RouteAudit } | null;
  }
}

// ------------------------------------------------------------------ route-to-key table

const all = (...keys: PermissionKey[]): KeyRule => Object.freeze({ all: Object.freeze(keys) });
const any = (refine: RefineName, ...keys: PermissionKey[]): KeyRule =>
  Object.freeze({ any: Object.freeze(keys), refine });
/** A route that only reads: it writes no audit row, and no licence rule applies to it. */
const read = (keys: KeyRule): ReadRule => Object.freeze({ ...keys, audit: noAudit('read_only') });
/**
 * A route that changes state, what it asks of the organisation's licence (`LicenceRule`), and
 * every audit action its handler writes for it, on the transaction of the change. A refusal by
 * its guards is recorded on its own (OPERATOR_GUARD_AUDIT in ../route-audit.ts).
 */
const write = (
  keys: KeyRule,
  licence: LicenceRule,
  ...actions: [AuditAction, ...AuditAction[]]
): WriteRule => Object.freeze({ ...keys, audit: audits(...actions), licence });

/**
 * Every operator route, the keys it needs (section 6.1), what it audits (D3) and, for a write,
 * what it asks of the licence (docs/licence-phase-1-build-spec.md section 6.1). Keyed by
 * `${METHOD} ${pattern}` with the contract constants, so a renamed path breaks the build. HEAD is
 * read as GET (`routeKey`). A row is made with read() or write(), so a route cannot be added
 * without saying what it audits, nor a write without its licence rule. Every write not marked
 * `always` or `route` is `active`.
 */
export const ROUTE_PERMISSIONS: Readonly<Record<string, RouteRule>> = Object.freeze({
  [`GET ${ROUTES.sites}`]: read(all('org.read')),
  [`GET ${ROUTES.displays}`]: read(all('org.read')),
  [`POST ${ROUTES.displays}`]: write(all('screen.setup'), 'active', 'display.create'),
  [`GET ${ROUTES.displaysStatus}`]: read(all('org.read')),
  [`GET ${ROUTES.displayPattern}`]: read(all('org.read')),
  [`PATCH ${ROUTES.displayPattern}`]: write(
    any(
      'displayPatchFields',
      'screen.alerts',
      'screen.assign',
      'screen.details',
      'screen.hours',
      'screen.setup',
    ),
    'active',
    'display.update',
  ),
  [`DELETE ${ROUTES.displayPattern}`]: write(all('screen.setup'), 'always', 'display.delete'),
  [`POST ${ROUTES.displayClaimPattern}`]: write(
    all('screen.pair'),
    'route',
    'pairing.claim',
    'player.revoke',
  ),
  [`POST ${ROUTES.displayRevokePlayerPattern}`]: write(
    all('screen.pair'),
    'always',
    'player.revoke',
  ),
  // Sound (CMS-242): after a lapse a screen may be muted, and nothing else of its sound changed.
  [`PATCH ${ROUTES.displaySoundPattern}`]: write(all('screen.setup'), 'active', 'display.sound'),
  [`POST ${ROUTES.displayMutePattern}`]: write(all('screen.setup'), 'always', 'display.sound'),
  [`GET ${ROUTES.displayStatusPattern}`]: read(all('org.read')),

  [`GET ${ROUTES.media}`]: read(all('org.read')),
  [`POST ${ROUTES.media}`]: write(all('content.write'), 'route', 'media.upload'),
  [`GET ${ROUTES.mediaItemPattern}`]: read(all('org.read')),
  [`PATCH ${ROUTES.mediaItemPattern}`]: write(all('content.write'), 'active', 'media.update'),
  [`DELETE ${ROUTES.mediaItemPattern}`]: write(all('media.delete'), 'always', 'media.delete'),
  [`GET ${ROUTES.mediaPreviewPattern}`]: read(all('org.read')),
  [`GET ${ROUTES.mediaThumbnailPattern}`]: read(all('org.read')),
  [`GET ${ROUTES.mediaUsagePattern}`]: read(all('org.read')),
  [`GET ${ROUTES.mediaPagePattern}`]: read(all('org.read')),
  [`GET ${ROUTES.mediaPageThumbnailPattern}`]: read(all('org.read')),

  [`GET ${ROUTES.apps}`]: read(all('org.read')),
  [`POST ${ROUTES.apps}`]: write(all('content.write'), 'active', 'app.create'),
  [`GET ${ROUTES.appPattern}`]: read(all('org.read')),
  [`PATCH ${ROUTES.appPattern}`]: write(all('content.write'), 'active', 'app.update'),
  [`DELETE ${ROUTES.appPattern}`]: write(all('content.delete'), 'always', 'app.delete'),

  // Web pages (CMS-18): app rows of the type `web`, audited through the app actions with
  // `{ type: 'web' }` and field names, never the address. The list, the read and the delete
  // answer while the organisation's switch is off; POST and PATCH are refused then (409).
  [`GET ${ROUTES.webPages}`]: read(all('org.read')),
  [`POST ${ROUTES.webPages}`]: write(all('content.write'), 'active', 'app.create'),
  [`GET ${ROUTES.webPagePattern}`]: read(all('org.read')),
  [`PATCH ${ROUTES.webPagePattern}`]: write(all('content.write'), 'active', 'app.update'),
  [`DELETE ${ROUTES.webPagePattern}`]: write(all('content.delete'), 'always', 'app.delete'),

  // Wayfinding apps (CMS-117): app rows of the type `wayfinding`, a map on a screen, audited
  // through the app actions with `{ type: 'wayfinding' }` and field names. The list, the read and
  // the delete answer while the organisation's switch is off; POST and PATCH are refused then.
  [`GET ${ROUTES.wayfindingApps}`]: read(all('org.read')),
  [`POST ${ROUTES.wayfindingApps}`]: write(all('content.write'), 'active', 'app.create'),
  [`GET ${ROUTES.wayfindingAppPattern}`]: read(all('org.read')),
  [`PATCH ${ROUTES.wayfindingAppPattern}`]: write(all('content.write'), 'active', 'app.update'),
  [`DELETE ${ROUTES.wayfindingAppPattern}`]: write(all('content.delete'), 'always', 'app.delete'),

  [`GET ${ROUTES.schedules}`]: read(all('org.read')),
  [`POST ${ROUTES.schedules}`]: write(all('content.write'), 'active', 'schedule.create'),
  [`GET ${ROUTES.schedulePattern}`]: read(all('org.read')),
  [`PUT ${ROUTES.schedulePattern}`]: write(all('content.write'), 'active', 'schedule.update'),
  [`DELETE ${ROUTES.schedulePattern}`]: write(all('content.delete'), 'always', 'schedule.delete'),

  [`GET ${ROUTES.layouts}`]: read(all('org.read')),
  [`POST ${ROUTES.layouts}`]: write(all('content.write'), 'active', 'layout.create'),
  [`GET ${ROUTES.layoutPattern}`]: read(all('org.read')),
  [`PUT ${ROUTES.layoutPattern}`]: write(all('content.write'), 'active', 'layout.update'),
  [`DELETE ${ROUTES.layoutPattern}`]: write(all('content.delete'), 'always', 'layout.delete'),

  [`GET ${ROUTES.tags}`]: read(all('org.read')),
  // A new tag needs its scope's key: the body names the scope, so the guard decides it before
  // any lookup. A change or deletion needs both scopes' keys (D20): the scope is known only from
  // the stored tag, and a refusal after that lookup is what step 28 removed. Every role with a
  // content key also holds screen.setup (packages/domain/src/permissions.ts), so today's roles
  // get the same answers; a later split of the keys refuses instead of widening. That POST stays
  // per scope while PATCH and DELETE need both is recorded in D20.
  [`POST ${ROUTES.tags}`]: write(
    any('tagScopeFromBody', 'content.write', 'screen.setup'),
    'active',
    'tag.create',
  ),
  [`PATCH ${ROUTES.tagPattern}`]: write(
    all('content.write', 'screen.setup'),
    'active',
    'tag.update',
  ),
  [`DELETE ${ROUTES.tagPattern}`]: write(
    all('content.delete', 'screen.setup'),
    'always',
    'tag.delete',
  ),

  [`GET ${ROUTES.folders}`]: read(all('org.read')),
  [`POST ${ROUTES.folders}`]: write(all('content.write'), 'active', 'folder.create'),
  [`PATCH ${ROUTES.folderPattern}`]: write(all('content.write'), 'active', 'folder.update'),
  [`DELETE ${ROUTES.folderPattern}`]: write(all('content.delete'), 'always', 'folder.delete'),

  [`GET ${ROUTES.playlists}`]: read(all('org.read')),
  [`POST ${ROUTES.playlists}`]: write(all('content.write'), 'active', 'playlist.create'),
  [`GET ${ROUTES.playlistPattern}`]: read(all('org.read')),
  [`PUT ${ROUTES.playlistPattern}`]: write(all('content.write'), 'active', 'playlist.update'),
  [`DELETE ${ROUTES.playlistPattern}`]: write(all('content.delete'), 'always', 'playlist.delete'),
  [`POST ${ROUTES.playlistDuplicatePattern}`]: write(
    all('content.write'),
    'active',
    'playlist.create',
  ),
  // Kept for scripts and tests; no portal caller. A cleanup card retires it.
  [`POST ${ROUTES.playlistPublishPattern}`]: write(
    all('push.publish', 'screen.assign'),
    'route',
    'publication.create',
  ),

  [`GET ${ROUTES.push}`]: read(all('org.read')),
  [`POST ${ROUTES.push}`]: write(all('push.publish'), 'route', 'publication.create'),
  [`GET ${ROUTES.overview}`]: read(all('org.read')),
  // The handler narrows the log to the activity categories without audit.read; it never refuses.
  [`GET ${ROUTES.audit}`]: read(all('activity.read')),

  [`GET ${ROUTES.members}`]: read(all('member.read')),
  [`GET ${ROUTES.memberNames}`]: read(all('activity.read')),
  // The people routes then apply the rank rule (routes/members.ts). A change of role or name is
  // a change, so `active`, though a lowered role also cancels that member's invites; a removal
  // cancels them too, and is `always`.
  [`PATCH ${ROUTES.memberPattern}`]: write(
    all('member.manage'),
    'active',
    'membership.role_change',
    'membership.update',
    'invite.cancel',
  ),
  [`POST ${ROUTES.memberRemovePattern}`]: write(
    all('member.manage'),
    'always',
    'membership.remove',
    'invite.cancel',
  ),
  [`POST ${ROUTES.memberSignOutPattern}`]: write(
    all('member.manage'),
    'always',
    'membership.sessions_end',
  ),
  [`GET ${ROUTES.invites}`]: read(all('member.read')),
  [`POST ${ROUTES.invites}`]: write(all('member.manage'), 'active', 'invite.create'),
  [`POST ${ROUTES.inviteCancelPattern}`]: write(all('member.manage'), 'always', 'invite.cancel'),

  [`GET ${ROUTES.alertRecipients}`]: read(all('alerts.manage')),
  [`POST ${ROUTES.alertRecipients}`]: write(all('alerts.manage'), 'active', 'alert_recipient.add'),
  [`DELETE ${ROUTES.alertRecipientPattern}`]: write(
    all('alerts.manage'),
    'always',
    'alert_recipient.remove',
  ),

  // Emergency messages (CMS-14, DEC-40): every member reads them; Admin and Owner send and clear.
  // A locked or try-out organisation may still clear one, and send one within the licence's
  // limits, which the route decides with an audit row (`route`: highest severity, at most 60
  // minutes, at most 3 in 24 hours, as for a parked screen; shared decision 5,
  // docs/licence-parked-screens-design.md section 3.12).
  [`GET ${ROUTES.emergencyMessages}`]: read(all('org.read')),
  [`POST ${ROUTES.emergencyMessages}`]: write(
    all('emergency.trigger'),
    'route',
    'emergency.trigger',
  ),
  [`GET ${ROUTES.emergencyMessagePattern}`]: read(all('org.read')),
  [`POST ${ROUTES.emergencyMessageClearPattern}`]: write(
    all('emergency.trigger'),
    'always',
    'emergency.clear',
  ),

  // The playback report (CMS-16, DEC-42): every role reads it (decision A). The export is a read
  // too, and is not audited (decision I).
  [`GET ${ROUTES.reportsPlayback}`]: read(all('report.read')),
  [`GET ${ROUTES.reportsPlaybackExport}`]: read(all('report.read')),

  // Wayfinding maps (CMS-116; docs/wayfinding-plan.md section 6.2). Every member reads them.
  // Creating, editing, importing, publishing and making links are refused while the
  // organisation's switch is off (409); deleting, withdrawing and revoking are removals, answered
  // while it is off and while the organisation is read-only.
  [`GET ${ROUTES.wayfindingMaps}`]: read(all('org.read')),
  [`POST ${ROUTES.wayfindingMaps}`]: write(all('map.write'), 'active', 'wayfinding.map_create'),
  [`GET ${ROUTES.wayfindingMapPattern}`]: read(all('org.read')),
  // Renaming and the site need map.write; changing the title visitors see needs map.publish too,
  // decided from the body before any lookup (W4: what the public sees changes only by an Admin's
  // or Owner's act; finding 2 of the step 2.2 review).
  [`PATCH ${ROUTES.wayfindingMapPattern}`]: write(
    any('wayfindingMapPatchFields', 'map.write'),
    'active',
    'wayfinding.map_update',
  ),
  [`DELETE ${ROUTES.wayfindingMapPattern}`]: write(
    all('map.write'),
    'always',
    'wayfinding.map_delete',
  ),
  [`GET ${ROUTES.wayfindingMapVersionsPattern}`]: read(all('org.read')),
  // The stored document holds hidden features, so reading it needs map.write, as the export of
  // phase 5 will (plan 6.2); Michael, 19 December 2026.
  [`GET ${ROUTES.wayfindingMapVersionDocumentPattern}`]: read(all('map.write')),
  [`POST ${ROUTES.wayfindingMapVersionsPattern}`]: write(
    all('map.write'),
    'active',
    'wayfinding.version_import',
  ),
  // W4: Admin and Owner. `route`: the route decides the read-only rule itself, after the map and
  // the version were found, so that refusal commits its denied row too (D3: every attempt at
  // publishing), as the playlist publish's does.
  [`POST ${ROUTES.wayfindingMapPublishPattern}`]: write(
    all('map.publish'),
    'route',
    'wayfinding.publish',
  ),
  [`POST ${ROUTES.wayfindingMapWithdrawPattern}`]: write(
    all('map.write'),
    'always',
    'wayfinding.withdraw',
  ),
  [`GET ${ROUTES.wayfindingMapLinksPattern}`]: read(all('org.read')),
  [`GET ${ROUTES.wayfindingMapLinkOpensPattern}`]: read(all('org.read')),
  [`GET ${ROUTES.wayfindingMapLinkOpensExportPattern}`]: read(all('org.read')),
  [`GET ${ROUTES.wayfindingMapScreensPattern}`]: read(all('org.read')),
  [`POST ${ROUTES.wayfindingMapLinksPattern}`]: write(
    all('map.link'),
    'active',
    'wayfinding.link_create',
  ),
  [`POST ${ROUTES.wayfindingLinkRevokePattern}`]: write(
    all('map.link'),
    'always',
    'wayfinding.link_revoke',
  ),
  // Closures (step 5.2): an Editor closes a path or a lift for a time, at once and with no
  // publish (threat T29). Ending one is a removal, as revoking a link. Adding one is allowed
  // while read-only too, as sending an emergency message is: "After a licence lapses: staff can
  // still close a path or lift." (Michael, 24 December 2026). Nothing else of a map opens with it.
  [`GET ${ROUTES.wayfindingMapClosuresPattern}`]: read(all('org.read')),
  [`POST ${ROUTES.wayfindingMapClosuresPattern}`]: write(
    all('map.write'),
    'always',
    'wayfinding.closure_add',
  ),
  [`POST ${ROUTES.wayfindingClosureClearPattern}`]: write(
    all('map.write'),
    'always',
    'wayfinding.closure_clear',
  ),
} satisfies Record<string, RouteRule>);

/** `${METHOD} ${pattern}`, with HEAD read as GET (Fastify registers a HEAD twin of every GET). */
export function routeKey(method: string, pattern: string): string {
  const upper = method.toUpperCase();
  return `${upper === 'HEAD' ? 'GET' : upper} ${pattern}`;
}

function ruleOf(key: string, table: Readonly<Record<string, RouteRule>>): RouteRule | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

// ---------------------------------------------------------------------------- refines

/**
 * PATCH /api/displays/:id field → key. `satisfies` makes a new DisplayPatch field a compile
 * error until it is mapped.
 */
export const DISPLAY_PATCH_KEYS = Object.freeze({
  name: 'screen.details',
  description: 'screen.details',
  tagIds: 'screen.details',
  tagChanges: 'screen.details',
  workingHours: 'screen.hours',
  expectedWorkingHours: 'screen.hours',
  alertOfflineMinutes: 'screen.alerts',
  alertBackOnline: 'screen.alerts',
  canvas: 'screen.setup',
  contentRect: 'screen.setup',
  defaultFit: 'screen.setup',
  rotation: 'screen.setup',
  assignedPlaylistId: 'screen.assign',
  assignedScheduleId: 'screen.assign',
  assignedLayoutId: 'screen.assign',
} as const satisfies { readonly [K in keyof DisplayPatch]-?: PermissionKey });

/** The keys the named fields need, unique and in PERMISSION_KEYS order; unknown fields need none. */
export function displayPatchKeys(fields: Iterable<string>): PermissionKey[] {
  const needed = new Set<PermissionKey>();
  for (const field of fields) {
    if (Object.hasOwn(DISPLAY_PATCH_KEYS, field)) {
      needed.add(DISPLAY_PATCH_KEYS[field as keyof typeof DISPLAY_PATCH_KEYS]);
    }
  }
  return PERMISSION_KEYS.filter((key) => needed.has(key));
}

// No product caller asks for the delete key since D20, nor calls requirePermission below; and
// docs/portal-v2/stage-c-roles-decision.md still describes the tag routes by the stored scope
// (CLI-6). Residuals RES-89 and RES-90 in docs/security/controls.json.
/** media: write → content.write, delete → content.delete; display: both → screen.setup. */
export function tagScopeKey(scope: TagScope, action: 'write' | 'delete'): PermissionKey {
  if (scope === 'display') return 'screen.setup';
  return action === 'write' ? 'content.write' : 'content.delete';
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Narrow an any-of rule from the parsed (not yet validated) body. Null keeps the any-of
 * requirement; validation then answers 400.
 */
export const REFINES: {
  readonly [N in RefineName]: (body: unknown) => readonly PermissionKey[] | null;
} = Object.freeze({
  // Unknown fields map to nothing (.strict() answers 400); {} gives [] (400 follows).
  displayPatchFields: (body: unknown) =>
    isPlainObject(body) ? displayPatchKeys(Object.keys(body)) : null,
  tagScopeFromBody: (body: unknown) => {
    if (!isPlainObject(body)) return null;
    const scope = body['scope'];
    return scope === 'media' || scope === 'display' ? [tagScopeKey(scope, 'write')] : null;
  },
  // A wayfinding map's PATCH: naming the public title (any value) needs map.publish as well.
  wayfindingMapPatchFields: (body: unknown): readonly PermissionKey[] | null => {
    if (!isPlainObject(body)) return null;
    return Object.hasOwn(body, 'publicTitle') ? ['map.write', 'map.publish'] : ['map.write'];
  },
});

// ------------------------------------------------------------------------ the test

export function parseRole(value: string): Role | null {
  const parsed = RoleSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** The test of a requirement against a key set; `meets` calls it with the role's keys. */
export function meetsKeys(held: ReadonlySet<PermissionKey>, required: Requirement): boolean {
  return 'all' in required
    ? required.all.every((key) => held.has(key))
    : required.any.some((key) => held.has(key));
}

export function meets(role: Role, required: Requirement): boolean {
  return meetsKeys(new Set(permissionsOf(role)), required);
}

function keysOf(required: Requirement | RouteRule): readonly PermissionKey[] {
  return 'all' in required ? required.all : required.any;
}

// ------------------------------------------------------------------- start-up check

/** Problems with the table against the registered routes (empty = fine). Pure. */
export function checkRouteTable(
  registered: ReadonlySet<string>,
  table: Readonly<Record<string, RouteRule>> = ROUTE_PERMISSIONS,
): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const route of registered) {
    const space = route.indexOf(' ');
    const key = space < 0 ? route : routeKey(route.slice(0, space), route.slice(space + 1));
    seen.add(key);
    if (ruleOf(key, table) === undefined) problems.push(`no permission entry for ${route}`);
  }
  for (const [key, rule] of Object.entries(table)) {
    if (!seen.has(key)) problems.push(`permission entry ${key} matches no registered route`);
    if ('refine' in rule && !Object.hasOwn(REFINES, rule.refine)) {
      problems.push(`permission entry ${key} names an unknown refine ${String(rule.refine)}`);
    }
    // The types hold both (ReadRule, WriteRule); this holds a table they were not shown.
    const reads = key.startsWith('GET ');
    if (reads && rule.licence !== undefined) {
      problems.push(`permission entry ${key} only reads, and names a licence rule`);
    }
    if (!reads && !LICENCE_RULES.some((known) => known === rule.licence)) {
      problems.push(`permission entry ${key} changes state, and names no licence rule`);
    }
  }
  return problems;
}

/** Collects the operator routes as they are registered and checks them against the table. */
export function createRouteCheck(): {
  readonly onRoute: (route: RouteOptions) => void;
  readonly assertComplete: () => void;
} {
  const registered = new Set<string>();
  return {
    // Called once per method: the routes of the table and the HEAD twin of every GET.
    onRoute: (route) => {
      const methods = Array.isArray(route.method) ? route.method : [route.method];
      for (const method of methods) registered.add(`${String(method)} ${route.url}`);
    },
    assertComplete: () => {
      const problems = checkRouteTable(registered);
      if (problems.length > 0) {
        throw new Error(`the operator route table is incomplete: ${problems.join('; ')}`);
      }
    },
  };
}

// --------------------------------------------------------------------------- refusals

export const forbidden = (): HttpError =>
  new HttpError('forbidden', "Your role doesn't allow this.");

/** A refusal by role found inside a transaction or by a people-route rule. Carries what the audit row needs. */
export class PermissionDeniedError extends HttpError {
  readonly record: DenialRecord;
  constructor(record: DenialRecord) {
    super('forbidden', "Your role doesn't allow this.");
    this.name = 'PermissionDeniedError';
    this.record = record;
  }
}

/**
 * Throws PermissionDeniedError unless the role meets the requirement. `reason` defaults to
 * `role`; refusals by role and by a changed role are throttled, the people routes' are not.
 */
export function requirePermission(
  role: Role,
  required: Requirement,
  reason: DenialReason = 'role',
): void {
  if (meets(role, required)) return;
  throw new PermissionDeniedError({
    keys: keysOf(required),
    reason,
    always: reason !== 'role' && reason !== 'role_changed',
  });
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Ends a request whose body is still arriving: the client may still be sending. The rest of
 * the body is discarded (never stored) for a short time so the client can read the error,
 * then the connection is closed.
 */
export function abandonBody(request: FastifyRequest, reply: FastifyReply): void {
  void reply.header('connection', 'close');
  request.raw.resume();
  const timer = setTimeout(() => request.raw.destroy(), 2_000);
  timer.unref();
  request.raw.once('end', () => clearTimeout(timer));
}

/**
 * preHandler after `requireOperator`: refuses a request whose role lacks the route's keys
 * (403, decided before any lookup) and records what the write must check again.
 */
export function permissionGuard(
  ctx: AppContext,
): (request: FastifyRequest, reply: FastifyReply) => Promise<void> {
  return async function permissionGuardHook(request, reply): Promise<void> {
    const session = operatorOf(request);
    const key = routeKey(request.method, request.routeOptions.url ?? '');
    const rule = ruleOf(key, ROUTE_PERMISSIONS);
    const role = parseRole(session.role);
    let required: Requirement | null = null;
    let failed: readonly PermissionKey[] = [];
    if (rule === undefined) {
      // The start-up check makes this unreachable; fail closed if it ever is not.
      request.log.error({ route: key }, 'operator route without a permission entry');
    } else if (role === null) {
      request.log.error('session with an unknown role');
      failed = keysOf(rule);
    } else if ('all' in rule) {
      if (meets(role, rule)) required = { all: rule.all };
      else failed = rule.all;
    } else if (!meets(role, { any: rule.any })) {
      failed = rule.any;
    } else {
      const keys = REFINES[rule.refine](request.body);
      const candidate: Requirement = keys === null ? { any: rule.any } : { all: keys };
      if (meets(role, candidate)) required = candidate;
      else failed = keysOf(candidate);
    }

    // A requirement was resolved only from a row, so the row is there.
    if (required !== null && rule !== undefined) {
      request.permission = { required, audit: rule.audit };
      return;
    }
    try {
      if (!SAFE_METHODS.has(request.method)) {
        await recordPermissionDenied(ctx, request, session, {
          keys: failed,
          reason: 'role',
          always: false,
        });
      }
    } finally {
      // A Viewer's upload is refused before any byte reaches storage, also when its refusal row
      // fails the request (AUD-9). After the row, since abandonBody starts its 2 s cut-off.
      if (key === `POST ${ROUTES.media}`) abandonBody(request, reply);
    }
    throw forbidden();
  };
}

// --------------------------------------------------------------- the check in a write

/**
 * First statement of every operator's write, after the membership lock when the route takes it:
 * re-reads the member row FOR SHARE (it waits for a member change that is committing) and checks
 * the role against the requirement the guard resolved. Returns the role it read. Removed, gone or
 * cut off (its sessions were ended): 401. Role lacks the keys: 403 (reason `role_changed`).
 */
export async function assertStillAllowed(
  tx: OrgTx,
  session: OperatorSession,
  required: Requirement,
): Promise<Role> {
  const row = await membershipForCheck(tx, session.membershipId, session.createdAt);
  if (row === null || row.removedAt !== null || row.cutOff) {
    throw new HttpError('unauthenticated', 'Sign in to continue.');
  }
  const role = parseRole(row.role);
  if (role === null || !meets(role, required)) {
    throw new PermissionDeniedError({
      keys: keysOf(required),
      reason: 'role_changed',
      always: false,
    });
  }
  return role;
}

/**
 * What the customer reads when the read-only rule refuses a write: the organisation's state,
 * that it is read-only, and what to do (docs/licence-phase-1-build-spec.md section 6.5), and, when
 * it is locked after a trial alone, that the trial has ended (docs/licence-trials-design.md
 * section 3.7).
 */
export const LICENCE_REQUIRED_MESSAGES: Readonly<
  Record<Exclude<LicenceState, 'active'> | 'trialEnded', string>
> = Object.freeze({
  tryout: 'This organisation has no licence yet. It is read-only. Ask TINNOX to switch it on.',
  locked: "This organisation's licence has ended. It is read-only. Ask TINNOX to renew it.",
  trialEnded: "This organisation's trial has ended. It is read-only. Ask TINNOX for a licence.",
});

/**
 * The read-only rule's sentence for `state`, the after-trial one when `trial` (trialCoverOf: every
 * licence that has started was a trial). A try-out is never a trial's.
 */
export function licenceRequiredMessage(
  state: Exclude<LicenceState, 'active'>,
  trial: boolean,
): string {
  return LICENCE_REQUIRED_MESSAGES[state === 'locked' && trial ? 'trialEnded' : state];
}

/** The refusal of a write by the read-only rule: 409 licence_required (STATUS_OF). */
export const licenceRequired = (
  state: Exclude<LicenceState, 'active'>,
  trial: boolean,
): HttpError => new HttpError('licence_required', licenceRequiredMessage(state, trial));

/**
 * The read-only rule (docs/licence-phase-1-build-spec.md section 6.1), in the permit's re-check
 * of a write, after the role: unless the row's rule is `always` or `route`, the write goes on
 * only while the organisation is active at `now`, and is refused with licenceRequired otherwise.
 * A rule that is neither is read as `active`, so a row that lost its rule fails closed. It reads
 * the organisation's own licences on the write's own transaction, by `app_org_id()`, and nothing
 * of the request, so the answer is the same for an own, an unknown and another organisation's id.
 * A business refusal: it writes no audit row (D3), and changeAsOperator records none for it.
 */
export async function assertLicenceAllows(
  tx: OrgReadTx,
  licence: LicenceRule | undefined,
  now: Date,
): Promise<void> {
  if (licence === 'always' || licence === 'route') return;
  // No lock (RES-136): tinnox_app holds SELECT alone on licence_grant (0026), so a write that reads
  // "active" just before a staff licence-end commits may itself commit just after it. The web
  // pages switch is read the same way (webPagesSwitchedOn, ../web-page-rows.ts).
  const { state, trial } = await readLicenceState(tx, now);
  if (state !== 'active') throw licenceRequired(state, trial);
}

// SEC-5: the re-check is always the requirement the guard resolved. A handler could once name its
// own, which could only loosen the one check the permit exists to run.
function requirementOf(request: FastifyRequest): Requirement {
  const required = request.permission?.required;
  if (required === undefined) {
    throw new Error('a write ran outside the permission guard');
  }
  return required;
}

/**
 * Logs the transient failure that ended a transaction. A lock timeout is expected under load, so
 * it is a warning, as the others are. A deadlock means two paths take their locks in opposite
 * orders, a fault someone should see, so it is an error that names it (CMS-323). Sign-in logs
 * through this too (routes/auth.ts).
 */
export function logTransientFailure(
  request: FastifyRequest,
  failure: Extract<DbFailure, { kind: 'transient' }>,
  message: string,
): void {
  const pgCode = failure.sqlstate;
  if (isDeadlock(failure)) request.log.error({ pgCode, dbFailure: 'deadlock' }, message);
  else request.log.warn({ pgCode }, message);
}

/**
 * A lock timeout (`lock_timeout`, 5 s for tinnox_app, ran out) or a deadlock PostgreSQL ended by
 * choosing this transaction as its victim (CMS-323), as 503 service_unavailable with retry-after
 * 2; anything else unchanged, a COMMIT that did not confirm included. Both rolled back, so
 * nothing is stored and the same request may be sent again; the API never sends it again itself.
 * Exported for the writes outside changeAsOperator, so they answer as every other write does
 * (review findings SEC-3, BEH-3).
 */
export function lockTimeoutAsUnavailable(request: FastifyRequest, error: unknown): unknown {
  const failure = classifyDbError(error);
  if (!isLockTimeoutOrDeadlock(failure)) return error;
  logTransientFailure(
    request,
    failure,
    isDeadlock(failure) ? 'a deadlock ended a write' : 'a write waited too long for a lock',
  );
  return new HttpError(
    'service_unavailable',
    'Another change is being saved. Try again in a moment.',
    { headers: { 'retry-after': '2' } },
  );
}

/**
 * What a change answers when the database refuses it with a constraint of the registry
 * (CONSTRAINTS, packages/db/src/constraints.ts): each name the route maps, with the error to
 * throw in place of the database's. A name the route does not map stays the database's error,
 * a 500 logged by its name. A route maps names to answers only, usually an HttpError. The one
 * change that runs again after a refusal is a keyed publish: changeOncePerKey
 * (apps/api/src/publishing.ts) maps publication_idempotency to its own private error and runs
 * once more, and its KeyedPublish.constraints leaves that name out of what a route may map.
 */
export type ConstraintAnswers = { readonly [Name in ConstraintName]?: () => Error };

/**
 * What to throw for a change that rolled back (the `rolled_back` end of settle(), @tinnox/db):
 * records a role refusal, answers a registered constraint the route maps, and maps a lock
 * timeout or deadlock. Anything else passes unchanged. Until step 27 this was a private
 * `settle` that every failure went through. A COMMIT that did not confirm no longer comes here.
 */
async function rolledBackAnswer(
  ctx: AppContext,
  request: FastifyRequest,
  session: OperatorSession,
  rolledBack: Extract<TxEnd<unknown>, { end: 'rolled_back' }>,
  constraints: ConstraintAnswers | undefined,
): Promise<unknown> {
  const { error, failure } = rolledBack;
  if (error instanceof PermissionDeniedError) {
    await recordPermissionDenied(ctx, request, session, error.record);
    return error;
  }
  if (failure?.kind === 'constraint') {
    const answer = constraints?.[failure.name];
    if (answer !== undefined) return answer();
  }
  return lockTimeoutAsUnavailable(request, error);
}

/** What a write may ask of the role guard beyond the route's own row. */
export interface WriteOptions {
  /** Take the organisation's membership lock before the role is read again. */
  readonly lockMembership?: boolean;
  /**
   * The registered constraints the route answers, and with what (step 26): a route names them
   * here and reads no SQLSTATE code or constraint name itself.
   * A map built beforehand without `satisfies` is not held to registered names (RES-29,
   * docs/security/controls.json).
   */
  readonly constraints?: ConstraintAnswers;
}

/**
 * The permit of this request's write, from what `permissionGuard` resolved for it: the one place
 * an operator's `WritePermit` is issued (SCR-34). Its re-check is [lockOrgMembership when
 * lockMembership] → assertStillAllowed → assertLicenceAllows by the API's clock, and hands the
 * change the role it read. It also carries what the route's row says it audits, which `changeOrg`
 * holds the change to.
 */
function writePermit(
  ctx: AppContext,
  request: FastifyRequest,
  session: OperatorSession,
  options: WriteOptions | undefined,
): WritePermit<Role> {
  const required = requirementOf(request);
  const key = routeKey(request.method, request.routeOptions.url ?? '');
  const rule = ruleOf(key, ROUTE_PERMISSIONS);
  // The guard lets no request through without a row.
  if (rule === undefined) throw new Error('a write ran outside the permission guard');
  return issueWritePermit({
    recheck: async (tx) => {
      if (options?.lockMembership === true) await lockOrgMembership(tx);
      const role = await assertStillAllowed(tx, session, required);
      // After the role, before the route's own work: a role refusal keeps its answer and its
      // audit row (D3 audits authorisation refusals; this refusal writes none), as the guard's
      // 403 already comes before the handler, and both are decided before any lookup. The
      // clock is the API's, as the session's licence summary reads it (../routes/auth.ts).
      await assertLicenceAllows(tx, rule.licence, ctx.now());
      return role;
    },
    stated: rule.audit,
    statedIn: `the row of ${key} in ROUTE_PERMISSIONS (apps/api/src/auth/permissions.ts)`,
  });
}

/**
 * A change by the signed-in operator, on `changeOrg`: [lockOrgMembership when lockMembership] →
 * assertStillAllowed → assertLicenceAllows → fn(tx, role) → the audit rows `fn` returned →
 * COMMIT. `fn` returns `{ value, audit }` and writes no audit row itself.
 * A PermissionDeniedError thrown anywhere inside rolls back, is recorded with
 * recordPermissionDenied in its own transaction, and is rethrown. The read-only rule's 409
 * rolls back and is rethrown with nothing recorded (D3). A violation of a registered
 * constraint that `options.constraints` maps is thrown as the route's answer instead (step 26).
 * A lock timeout or deadlock raised anywhere inside becomes 503 service_unavailable with
 * retry-after 2.
 * A COMMIT that did not confirm is thrown as it came (CommitOutcomeUnknownError): the change may
 * be saved, so it is neither recorded as a refusal nor mapped to an answer of the route. A
 * caller that does anything outside the database afterwards wraps this call in settle().
 */
export async function changeAsOperator<T>(
  ctx: AppContext,
  request: FastifyRequest,
  fn: (tx: OrgTx, role: Role) => Promise<Change<T>>,
  options?: WriteOptions,
): Promise<T> {
  const session = operatorOf(request);
  const permit = writePermit(ctx, request, session, options);
  const ended = await settle(changeOrg(ctx.db, session.orgId, permit, fn));
  switch (ended.end) {
    case 'committed':
      return ended.value;
    case 'rolled_back':
      throw await rolledBackAnswer(ctx, request, session, ended, options?.constraints);
    case 'unknown':
      throw ended.unconfirmed;
  }
}
