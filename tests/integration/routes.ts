/**
 * The /api routes of the operator API, which role may use each and what each asks of the
 * organisation's licence, written out by hand as the oracle of the role and licence tests
 * (roles-matrix.test.ts, cross-org.test.ts, licence-gate.test.ts). Not read from the API's
 * own tables on purpose: session-csrf.test.ts compares this list with the routes the
 * application registers, so a route the API adds or drops shows up there as a test failure.
 */
import type { Role } from '@tinnox/contracts';

/**
 * Every route of the operator API, as registered (`:id` is a UUID, `:n` a page number): the 51
 * of portal v2, the 8 people routes of stage C (CMS-13), the 3 alert address routes (CMS-15),
 * the screen delete (CMS-41), the 4 emergency message routes (CMS-14), the 2 playback report
 * routes (CMS-16; every role reads them), the 2 page routes of a document (CMS-17; every
 * role reads them), the 5 web page routes (CMS-18; an Editor writes them, as apps), the 17
 * wayfinding map routes (CMS-116; an Editor writes maps, links and
 * closures, an Admin publishes), the 5
 * Wayfinding app routes (CMS-117; an Editor writes them, as apps) and the 2 of a screen's sound
 * (CMS-242; an Editor writes them), plus 2 for daily link opens (CMS-219): 102 in all.
 * session-csrf.test.ts fails when the application serves an operator route that is not listed
 * here, so a new route cannot skip the role checks unnoticed; it probes the
 * session, CSRF and Origin checks of every route from the application's own inventory.
 */
export const OPERATOR_ROUTE_PATTERNS: readonly (readonly [string, string])[] = [
  ['GET', '/api/sites'],
  ['GET', '/api/displays'],
  ['POST', '/api/displays'],
  ['GET', '/api/displays/status'],
  ['GET', '/api/displays/:id'],
  ['PATCH', '/api/displays/:id'],
  ['DELETE', '/api/displays/:id'],
  ['POST', '/api/displays/:id/claim'],
  ['POST', '/api/displays/:id/revoke-player'],
  ['PATCH', '/api/displays/:id/sound'],
  ['POST', '/api/displays/:id/mute'],
  ['GET', '/api/displays/:id/status'],
  ['GET', '/api/media'],
  ['POST', '/api/media'],
  ['GET', '/api/media/:id'],
  ['PATCH', '/api/media/:id'],
  ['DELETE', '/api/media/:id'],
  ['GET', '/api/media/:id/preview'],
  ['GET', '/api/media/:id/thumbnail'],
  ['GET', '/api/media/:id/usage'],
  ['GET', '/api/media/:id/pages/:n'],
  ['GET', '/api/media/:id/pages/:n/thumbnail'],
  ['GET', '/api/apps'],
  ['POST', '/api/apps'],
  ['GET', '/api/apps/:id'],
  ['PATCH', '/api/apps/:id'],
  ['DELETE', '/api/apps/:id'],
  ['GET', '/api/web-pages'],
  ['POST', '/api/web-pages'],
  ['GET', '/api/web-pages/:id'],
  ['PATCH', '/api/web-pages/:id'],
  ['DELETE', '/api/web-pages/:id'],
  ['GET', '/api/schedules'],
  ['POST', '/api/schedules'],
  ['GET', '/api/schedules/:id'],
  ['PUT', '/api/schedules/:id'],
  ['DELETE', '/api/schedules/:id'],
  ['GET', '/api/layouts'],
  ['POST', '/api/layouts'],
  ['GET', '/api/layouts/:id'],
  ['PUT', '/api/layouts/:id'],
  ['DELETE', '/api/layouts/:id'],
  ['GET', '/api/tags'],
  ['POST', '/api/tags'],
  ['PATCH', '/api/tags/:id'],
  ['DELETE', '/api/tags/:id'],
  ['GET', '/api/folders'],
  ['POST', '/api/folders'],
  ['PATCH', '/api/folders/:id'],
  ['DELETE', '/api/folders/:id'],
  ['GET', '/api/playlists'],
  ['POST', '/api/playlists'],
  ['GET', '/api/playlists/:id'],
  ['PUT', '/api/playlists/:id'],
  ['DELETE', '/api/playlists/:id'],
  ['POST', '/api/playlists/:id/duplicate'],
  ['POST', '/api/playlists/:id/publish'],
  ['GET', '/api/push'],
  ['POST', '/api/push'],
  ['GET', '/api/overview'],
  ['GET', '/api/audit'],
  ['GET', '/api/members'],
  ['GET', '/api/members/names'],
  ['PATCH', '/api/members/:id'],
  ['POST', '/api/members/:id/remove'],
  ['POST', '/api/members/:id/sign-out'],
  ['GET', '/api/invites'],
  ['POST', '/api/invites'],
  ['POST', '/api/invites/:id/cancel'],
  ['GET', '/api/alert-recipients'],
  ['POST', '/api/alert-recipients'],
  ['DELETE', '/api/alert-recipients/:id'],
  ['GET', '/api/emergency-messages'],
  ['POST', '/api/emergency-messages'],
  ['GET', '/api/emergency-messages/:id'],
  ['POST', '/api/emergency-messages/:id/clear'],
  ['GET', '/api/reports/playback'],
  ['GET', '/api/reports/playback/export'],
  ['GET', '/api/wayfinding/maps'],
  ['POST', '/api/wayfinding/maps'],
  ['GET', '/api/wayfinding/maps/:id'],
  ['PATCH', '/api/wayfinding/maps/:id'],
  ['DELETE', '/api/wayfinding/maps/:id'],
  ['GET', '/api/wayfinding/maps/:id/versions'],
  ['POST', '/api/wayfinding/maps/:id/versions'],
  ['GET', '/api/wayfinding/maps/:id/versions/:versionId/document'],
  ['POST', '/api/wayfinding/maps/:id/publish'],
  ['POST', '/api/wayfinding/maps/:id/withdraw'],
  ['GET', '/api/wayfinding/maps/:id/links'],
  ['GET', '/api/wayfinding/maps/:id/link-opens'],
  ['GET', '/api/wayfinding/maps/:id/link-opens/export'],
  ['GET', '/api/wayfinding/maps/:id/screens'],
  ['POST', '/api/wayfinding/maps/:id/links'],
  ['POST', '/api/wayfinding/links/:id/revoke'],
  ['GET', '/api/wayfinding/maps/:id/closures'],
  ['POST', '/api/wayfinding/maps/:id/closures'],
  ['POST', '/api/wayfinding/closures/:id/clear'],
  ['GET', '/api/wayfinding/apps'],
  ['POST', '/api/wayfinding/apps'],
  ['GET', '/api/wayfinding/apps/:id'],
  ['PATCH', '/api/wayfinding/apps/:id'],
  ['DELETE', '/api/wayfinding/apps/:id'],
];

/** The people, invite and alert address routes an Editor may not use. */
const MEMBER_MANAGEMENT = new Set([
  'GET /api/alert-recipients',
  'POST /api/alert-recipients',
  'DELETE /api/alert-recipients/:id',
  'GET /api/members',
  'PATCH /api/members/:id',
  'POST /api/members/:id/remove',
  'POST /api/members/:id/sign-out',
  'GET /api/invites',
  'POST /api/invites',
  'POST /api/invites/:id/cancel',
]);

/** Sending and clearing an emergency message: Admin and Owner only (CMS-14, DEC-40 decision A). */
const EMERGENCY_TRIGGER = new Set([
  'POST /api/emergency-messages',
  'POST /api/emergency-messages/:id/clear',
]);

/** A stored map document, hidden features included: Editor and up (map.write, CMS-116). */
const MAP_DOCUMENT = new Set(['GET /api/wayfinding/maps/:id/versions/:versionId/document']);

/** Publishing a wayfinding map: Admin and Owner only (CMS-116, decision W4). */
const MAP_PUBLISH = new Set(['POST /api/wayfinding/maps/:id/publish']);

/**
 * The writes the read-only rule never refuses (docs/licence-phase-1-build-spec.md section 6.1,
 * approvals 6 and 7: "look and remove"): every removal, and clearing an emergency message.
 */
const LICENCE_ALWAYS = new Set([
  'POST /api/displays/:id/revoke-player',
  // No removal: staff can always stop the noise of a screen (Michael, 27 December 2026).
  'POST /api/displays/:id/mute',
  'DELETE /api/displays/:id',
  'DELETE /api/media/:id',
  'DELETE /api/apps/:id',
  'DELETE /api/web-pages/:id',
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
  'DELETE /api/wayfinding/maps/:id',
  'POST /api/wayfinding/maps/:id/withdraw',
  'POST /api/wayfinding/links/:id/revoke',
  'POST /api/wayfinding/closures/:id/clear',
  // Not a removal: a path or a lift that cannot be used is closed whatever the licence (Michael,
  // 24 December 2026: "After a licence lapses: staff can still close a path or lift.").
  'POST /api/wayfinding/maps/:id/closures',
  'DELETE /api/wayfinding/apps/:id',
]);

/**
 * The writes whose route decides the licence itself, with an audit row (spec 6.2 and 6.3), and
 * sending an emergency message, whose route judges the licence's limits on it (shared decision
 * 5; docs/licence-parked-screens-design.md section 3.12).
 */
const LICENCE_ROUTE = new Set([
  'POST /api/displays/:id/claim',
  'POST /api/media',
  'POST /api/playlists/:id/publish',
  'POST /api/push',
  'POST /api/emergency-messages',
  'POST /api/wayfinding/maps/:id/publish',
]);

/**
 * What the read-only rule asks of an operator route, written from the spec (section 6.1), not
 * read from the API's table: `read` for a GET, `always` and `route` as above, and `active`, refused
 * with 409 licence_required unless the organisation is active, for every other write.
 * licence-gate.test.ts and the try-out pass of cross-org.test.ts take their answers from it.
 */
export function licenceRule(
  method: string,
  pattern: string,
): 'read' | 'active' | 'always' | 'route' {
  const route = `${method} ${pattern}`;
  if (method === 'GET') return 'read';
  if (LICENCE_ALWAYS.has(route)) return 'always';
  if (LICENCE_ROUTE.has(route)) return 'route';
  return 'active';
}

/**
 * Whether a role may use an operator route, written from the decision (CMS-13, DEC-35; see
 * roles-matrix.test.ts). cross-org.test.ts takes its Editor pass from it.
 */
export function allowed(role: Role, method: string, pattern: string): boolean {
  const route = `${method} ${pattern}`;
  switch (role) {
    case 'owner':
    case 'admin':
      return true;
    case 'editor':
      return (
        !MEMBER_MANAGEMENT.has(route) && !EMERGENCY_TRIGGER.has(route) && !MAP_PUBLISH.has(route)
      );
    case 'viewer':
      return method === 'GET' && !MEMBER_MANAGEMENT.has(route) && !MAP_DOCUMENT.has(route);
  }
}
