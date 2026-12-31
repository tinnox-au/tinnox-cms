/**
 * The read-only rule (docs/licence-phase-1-build-spec.md sections 6.1 and 6.5; approvals 6 and 7
 * of its section 10), through the API, on every write row of the operator table. An organisation
 * that is not active may look at everything and remove things, but not add or change: every
 * `active` write answers 409 licence_required with the state's sentence, decided before any
 * lookup and with no audit row; every `always` write still works; every read answers as an active
 * organisation's; the `route` writes are left to their routes. Five of them refuse with an audit
 * row of their own (each is here; the claim's screen limit is licence-claim.test.ts, and the rest
 * of upload, publish and push licence-content.test.ts); the sixth, sending an emergency message,
 * is with the writes that still work.
 * Inside the write, the role is checked before the licence.
 *
 * The answers come from the oracle of routes.ts (`licenceRule`, written from the spec), not from
 * the API's table, and the rows from the routes the application registers: an operator write
 * with no case here fails the first test (session-csrf.test.ts holds OPERATOR_ROUTE_PATTERNS to
 * the registered operator routes).
 *
 * An organisation is put in each state as TINNOX's staff tool would leave it, by its licence rows
 * as the migrator writes them: a try-out has none (createOrg with tryOut: true), or only a void
 * one (its end set to its start, how staff undo a licence: spec 4.2); a locked one's licences have
 * all ended. The organisations that hold content are arranged while licensed, then moved.
 */
import { wayfindingConfirms } from '../support/wayfinding-confirms.ts';
import { randomUUID } from 'node:crypto';
import { withOrg } from '@tinnox/db/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { licenceRule, OPERATOR_ROUTE_PATTERNS } from './routes.ts';
import {
  addAlertAddress,
  addMember,
  asMigratorIn,
  assignPlaylist,
  auditEvents,
  createApp,
  createDisplay,
  createLayout,
  createOrg,
  createPlaylist,
  createSchedule,
  createWayfindingApp,
  createWayfindingMap,
  createWebPage,
  expectError,
  fixtureLicenceNumber,
  imageItem,
  importWayfindingVersion,
  isRoleCheck,
  layoutZones,
  newPairing,
  pairPlayer,
  pngBytes,
  push,
  readyImage,
  registeredRoutes,
  signIn,
  startTestApp,
  statementHolds,
  switchWayfinding,
  switchWebPages,
  uploadBytes,
  wayfindingAppBody,
  wayfindingClosureBody,
  wayfindingTestMap,
  type Operator,
  type TestApp,
  type TestOrg,
} from './support.ts';

/** What the customer reads (spec 6.5), written out: the API's own constant would test itself. */
const SAYS = {
  tryout: 'This organisation has no licence yet. It is read-only. Ask TINNOX to switch it on.',
  locked: "This organisation's licence has ended. It is read-only. Ask TINNOX to renew it.",
  // Locked after a trial alone (docs/licence-trials-design.md section 3.7).
  trialEnded: "This organisation's trial has ended. It is read-only. Ask TINNOX for a licence.",
} as const;
type NotActive = keyof typeof SAYS;

/** The ids a write names: an organisation's own objects, or ids never issued. */
interface Ids {
  readonly siteId: string;
  readonly displayId: string;
  readonly mediaId: string;
  readonly appId: string;
  readonly webPageId: string;
  readonly scheduleId: string;
  readonly layoutId: string;
  readonly tagId: string;
  readonly folderId: string;
  readonly playlistId: string;
  readonly memberId: string;
  readonly inviteId: string;
  readonly recipientId: string;
  readonly emergencyId: string;
  /** A wayfinding map (CMS-116) with a published version and a link. */
  readonly wayfindingMapId: string;
  readonly wayfindingVersionId: string;
  readonly wayfindingLinkId: string;
  /** A Wayfinding app (CMS-117) on that map. */
  readonly wayfindingClosureId: string;
  readonly wayfindingAppId: string;
}

const unknownIds = (): Ids => ({
  siteId: randomUUID(),
  displayId: randomUUID(),
  mediaId: randomUUID(),
  appId: randomUUID(),
  webPageId: randomUUID(),
  scheduleId: randomUUID(),
  layoutId: randomUUID(),
  tagId: randomUUID(),
  folderId: randomUUID(),
  playlistId: randomUUID(),
  memberId: randomUUID(),
  inviteId: randomUUID(),
  recipientId: randomUUID(),
  emergencyId: randomUUID(),
  wayfindingMapId: randomUUID(),
  wayfindingVersionId: randomUUID(),
  wayfindingLinkId: randomUUID(),
  wayfindingClosureId: randomUUID(),
  wayfindingAppId: randomUUID(),
});

/** One organisation's content, arranged while it was licensed. */
interface World extends Ids {
  /** A screen with no player, for the claim. */
  readonly spareDisplayId: string;
  /** A playlist holding a ready image, assigned to `displayId` and never pushed: for publish and push. */
  readonly publishedPlaylistId: string;
}

type Send = (operator: Operator, x: Ids) => Promise<Response>;

// The highest severity and 15 minutes: within the licence's limits on a message, so a try-out
// or locked organisation may send it (shared decision 5; licence-parked.test.ts holds the limits).
const emergencyFor = (displayId: string): unknown => ({
  severity: 'emergency',
  content: { type: 'text', heading: 'Licence gate notice', body: '' },
  durationMinutes: 15,
  target: { scope: 'screens', displayIds: [displayId] },
});
/** The version a whole-document PUT names (D24): any, since nothing is looked up. */
const VERSION = '2026-01-01T00:00:00.000Z';

/**
 * A valid request to each `active` write: it passes the schema, so only the read-only rule can
 * refuse it before the route looks up `x`. Keyed by the route as registered.
 */
const ACTIVE: Readonly<Record<string, Send>> = {
  'POST /api/displays': (o, x) =>
    o.fetch('/api/displays', {
      method: 'POST',
      json: { siteId: x.siteId, name: 'Gate screen 2', canvas: { width: 640, height: 360 } },
    }),
  'PATCH /api/displays/:id': (o, x) =>
    o.fetch(`/api/displays/${x.displayId}`, { method: 'PATCH', json: { name: 'Renamed' } }),
  'PATCH /api/displays/:id/sound': (o, x) =>
    o.fetch(`/api/displays/${x.displayId}/sound`, { method: 'PATCH', json: { volume: 20 } }),
  'PATCH /api/media/:id': (o, x) =>
    o.fetch(`/api/media/${x.mediaId}`, { method: 'PATCH', json: { name: 'Renamed' } }),
  'POST /api/apps': (o) =>
    o.fetch('/api/apps', {
      method: 'POST',
      json: {
        name: 'Gate clock 2',
        content: {
          type: 'clock',
          settings: {
            hourCycle: '24',
            showSeconds: true,
            textColour: '#ffffff',
            backgroundColour: '#000000',
          },
        },
      },
    }),
  'PATCH /api/apps/:id': (o, x) =>
    o.fetch(`/api/apps/${x.appId}`, { method: 'PATCH', json: { name: 'Renamed' } }),
  'POST /api/web-pages': (o) =>
    o.fetch('/api/web-pages', {
      method: 'POST',
      json: {
        name: 'Gate board 2',
        url: 'https://boards.customer-site.com/gate',
        pageWidthPx: 1920,
        fallbackMediaId: null,
      },
    }),
  'PATCH /api/web-pages/:id': (o, x) =>
    o.fetch(`/api/web-pages/${x.webPageId}`, { method: 'PATCH', json: { name: 'Renamed' } }),
  'POST /api/schedules': (o, x) =>
    o.fetch('/api/schedules', {
      method: 'POST',
      json: { name: 'Gate week 2', defaultPlaylistId: x.playlistId, events: [] },
    }),
  'PUT /api/schedules/:id': (o, x) =>
    o.fetch(`/api/schedules/${x.scheduleId}`, {
      method: 'PUT',
      json: {
        name: 'Renamed',
        defaultPlaylistId: x.playlistId,
        events: [],
        expectedUpdatedAt: VERSION,
      },
    }),
  'POST /api/layouts': (o, x) =>
    o.fetch('/api/layouts', {
      method: 'POST',
      json: { name: 'Gate split 2', zones: layoutZones(x.playlistId, x.playlistId) },
    }),
  'PUT /api/layouts/:id': (o, x) =>
    o.fetch(`/api/layouts/${x.layoutId}`, {
      method: 'PUT',
      json: {
        name: 'Renamed',
        zones: layoutZones(x.playlistId, x.playlistId),
        expectedUpdatedAt: VERSION,
      },
    }),
  'POST /api/tags': (o) =>
    o.fetch('/api/tags', { method: 'POST', json: { scope: 'media', name: 'Gate tag 2' } }),
  'PATCH /api/tags/:id': (o, x) =>
    o.fetch(`/api/tags/${x.tagId}`, { method: 'PATCH', json: { name: 'Renamed' } }),
  'POST /api/folders': (o) =>
    o.fetch('/api/folders', { method: 'POST', json: { name: 'Gate folder 2' } }),
  'PATCH /api/folders/:id': (o, x) =>
    o.fetch(`/api/folders/${x.folderId}`, { method: 'PATCH', json: { name: 'Renamed' } }),
  'POST /api/playlists': (o) =>
    o.fetch('/api/playlists', { method: 'POST', json: { name: 'Gate playlist 2' } }),
  'PUT /api/playlists/:id': (o, x) =>
    o.fetch(`/api/playlists/${x.playlistId}`, {
      method: 'PUT',
      json: { name: 'Renamed', items: [], expectedUpdatedAt: VERSION },
    }),
  'POST /api/playlists/:id/duplicate': (o, x) =>
    o.fetch(`/api/playlists/${x.playlistId}/duplicate`, { method: 'POST' }),
  'PATCH /api/members/:id': (o, x) =>
    o.fetch(`/api/members/${x.memberId}`, { method: 'PATCH', json: { displayName: 'Renamed' } }),
  'POST /api/invites': (o) =>
    o.fetch('/api/invites', {
      method: 'POST',
      json: { name: 'Gate invitee 2', email: 'gate-2@example.com', role: 'viewer' },
    }),
  'POST /api/alert-recipients': (o) => addAlertAddress(o, 'gate-2@example.com'),
  'POST /api/wayfinding/maps': (o) =>
    o.fetch('/api/wayfinding/maps', {
      method: 'POST',
      json: { name: 'Gate map 2', publicTitle: 'Gate', siteId: null },
    }),
  'PATCH /api/wayfinding/maps/:id': (o, x) =>
    o.fetch(`/api/wayfinding/maps/${x.wayfindingMapId}`, {
      method: 'PATCH',
      json: { name: 'Renamed' },
    }),
  'POST /api/wayfinding/maps/:id/versions': (o, x) =>
    o.fetch(`/api/wayfinding/maps/${x.wayfindingMapId}/versions`, {
      method: 'POST',
      json: wayfindingTestMap(),
    }),
  'POST /api/wayfinding/maps/:id/links': (o, x) =>
    o.fetch(`/api/wayfinding/maps/${x.wayfindingMapId}/links`, {
      method: 'POST',
      json: { label: 'Gate 2', startRef: null },
    }),
  'POST /api/wayfinding/apps': (o, x) =>
    o.fetch('/api/wayfinding/apps', {
      method: 'POST',
      json: wayfindingAppBody(
        { mapId: x.wayfindingMapId, linkId: x.wayfindingLinkId },
        { name: 'Gate app 2' },
      ),
    }),
  'PATCH /api/wayfinding/apps/:id': (o, x) =>
    o.fetch(`/api/wayfinding/apps/${x.wayfindingAppId}`, {
      method: 'PATCH',
      json: { name: 'Renamed' },
    }),
};

/**
 * Each write a try-out or locked organisation may still make, in an order that leaves every
 * removal possible (the screen's message and player before the screen, a schedule and a layout
 * before their playlist, a sign-out before the removal), and what it answers when it works: every
 * `always` write, and sending an emergency message within the licence's limits, which its route
 * judges (`route`; shared decision 5).
 */
const SEND_EMERGENCY = 'POST /api/emergency-messages';
const ALWAYS: readonly (readonly [string, number, Send])[] = [
  [
    'POST /api/emergency-messages/:id/clear',
    200,
    (o, x) => o.fetch(`/api/emergency-messages/${x.emergencyId}/clear`, { method: 'POST' }),
  ],
  [
    'POST /api/emergency-messages',
    201,
    (o, x) =>
      o.fetch('/api/emergency-messages', {
        method: 'POST',
        json: emergencyFor(x.displayId),
        headers: { 'idempotency-key': randomUUID() },
      }),
  ],
  [
    'POST /api/displays/:id/revoke-player',
    200,
    (o, x) => o.fetch(`/api/displays/${x.displayId}/revoke-player`, { method: 'POST' }),
  ],
  [
    'POST /api/displays/:id/mute',
    200,
    (o, x) => o.fetch(`/api/displays/${x.displayId}/mute`, { method: 'POST' }),
  ],
  [
    'DELETE /api/displays/:id',
    204,
    (o, x) => o.fetch(`/api/displays/${x.displayId}`, { method: 'DELETE' }),
  ],
  [
    'DELETE /api/media/:id',
    204,
    (o, x) => o.fetch(`/api/media/${x.mediaId}`, { method: 'DELETE' }),
  ],
  ['DELETE /api/apps/:id', 204, (o, x) => o.fetch(`/api/apps/${x.appId}`, { method: 'DELETE' })],
  [
    'DELETE /api/web-pages/:id',
    204,
    (o, x) => o.fetch(`/api/web-pages/${x.webPageId}`, { method: 'DELETE' }),
  ],
  [
    'DELETE /api/schedules/:id',
    204,
    (o, x) => o.fetch(`/api/schedules/${x.scheduleId}`, { method: 'DELETE' }),
  ],
  [
    'DELETE /api/layouts/:id',
    204,
    (o, x) => o.fetch(`/api/layouts/${x.layoutId}`, { method: 'DELETE' }),
  ],
  ['DELETE /api/tags/:id', 204, (o, x) => o.fetch(`/api/tags/${x.tagId}`, { method: 'DELETE' })],
  [
    'DELETE /api/folders/:id',
    204,
    (o, x) => o.fetch(`/api/folders/${x.folderId}`, { method: 'DELETE' }),
  ],
  [
    'DELETE /api/playlists/:id',
    204,
    (o, x) => o.fetch(`/api/playlists/${x.playlistId}`, { method: 'DELETE' }),
  ],
  [
    'POST /api/members/:id/sign-out',
    200,
    (o, x) => o.fetch(`/api/members/${x.memberId}/sign-out`, { method: 'POST' }),
  ],
  [
    'POST /api/members/:id/remove',
    200,
    (o, x) => o.fetch(`/api/members/${x.memberId}/remove`, { method: 'POST' }),
  ],
  [
    'POST /api/invites/:id/cancel',
    204,
    (o, x) => o.fetch(`/api/invites/${x.inviteId}/cancel`, { method: 'POST' }),
  ],
  [
    'DELETE /api/alert-recipients/:id',
    204,
    (o, x) => o.fetch(`/api/alert-recipients/${x.recipientId}`, { method: 'DELETE' }),
  ],
  // The Wayfinding app before the map it names (CMS-117), then the map's withdrawal and its
  // link's revocation before the map is deleted (CMS-116).
  [
    'DELETE /api/wayfinding/apps/:id',
    204,
    (o, x) => o.fetch(`/api/wayfinding/apps/${x.wayfindingAppId}`, { method: 'DELETE' }),
  ],
  // A closure is added whatever the licence, while the map is still published: a way that
  // cannot be used is closed for visitors (Michael, 24 December 2026).
  [
    'POST /api/wayfinding/maps/:id/closures',
    201,
    (o, x) =>
      o.fetch(`/api/wayfinding/maps/${x.wayfindingMapId}/closures`, {
        method: 'POST',
        json: wayfindingClosureBody(x.wayfindingVersionId),
      }),
  ],
  [
    'POST /api/wayfinding/maps/:id/withdraw',
    200,
    (o, x) =>
      o.fetch(`/api/wayfinding/maps/${x.wayfindingMapId}/withdraw`, {
        method: 'POST',
        json: { versionId: x.wayfindingVersionId },
      }),
  ],
  [
    'POST /api/wayfinding/closures/:id/clear',
    200,
    (o, x) =>
      o.fetch(`/api/wayfinding/closures/${x.wayfindingClosureId}/clear`, { method: 'POST' }),
  ],
  [
    'POST /api/wayfinding/links/:id/revoke',
    200,
    (o, x) => o.fetch(`/api/wayfinding/links/${x.wayfindingLinkId}/revoke`, { method: 'POST' }),
  ],
  [
    'DELETE /api/wayfinding/maps/:id',
    204,
    (o, x) => o.fetch(`/api/wayfinding/maps/${x.wayfindingMapId}`, { method: 'DELETE' }),
  ],
];

/** The `route` writes that refuse an organisation that is not active. */
const ROUTE = [
  'POST /api/displays/:id/claim',
  'POST /api/media',
  'POST /api/playlists/:id/publish',
  'POST /api/push',
  'POST /api/wayfinding/maps/:id/publish',
] as const;

/** Every read of the operator API, from the oracle: the "look" of "look and remove". */
const READS = OPERATOR_ROUTE_PATTERNS.filter(
  ([method, pattern]) => licenceRule(method, pattern) === 'read',
);

/**
 * What an Owner's read with an id never issued may answer, each as the exact pair of status and
 * code (RCX-03): the handler ran. A 409 licence_required, or a 5xx, is neither.
 */
const READ_ANSWERS = new Set(['200', '400 validation_failed', '404 not_found']);

/** The reads of an organisation's own objects, with the object of `World` each names. */
const OWN_READS: Readonly<Record<string, keyof World>> = {
  'GET /api/displays/:id': 'displayId',
  'GET /api/displays/:id/status': 'displayId',
  'GET /api/media/:id': 'mediaId',
  'GET /api/media/:id/usage': 'mediaId',
  'GET /api/apps/:id': 'appId',
  'GET /api/web-pages/:id': 'webPageId',
  'GET /api/schedules/:id': 'scheduleId',
  'GET /api/layouts/:id': 'layoutId',
  'GET /api/playlists/:id': 'playlistId',
  'GET /api/emergency-messages/:id': 'emergencyId',
  'GET /api/wayfinding/maps/:id': 'wayfindingMapId',
  'GET /api/wayfinding/maps/:id/versions': 'wayfindingMapId',
  'GET /api/wayfinding/maps/:id/links': 'wayfindingMapId',
  'GET /api/wayfinding/maps/:id/link-opens': 'wayfindingMapId',
  'GET /api/wayfinding/maps/:id/link-opens/export': 'wayfindingMapId',
  'GET /api/wayfinding/maps/:id/screens': 'wayfindingMapId',
  'GET /api/wayfinding/maps/:id/closures': 'wayfindingMapId',
  'GET /api/wayfinding/maps/:id/versions/:versionId/document': 'wayfindingMapId',
  'GET /api/wayfinding/apps/:id': 'wayfindingAppId',
};

/** `200`, or `<status> <code>` of the error the answer carries. */
async function answerOf(response: Response): Promise<string> {
  if (response.status === 200) {
    await response.body?.cancel();
    return '200';
  }
  const text = await response.text();
  try {
    return `${String(response.status)} ${(JSON.parse(text) as { error: { code: string } }).error.code}`;
  } catch {
    return `${String(response.status)} ${text.slice(0, 100)}`;
  }
}

/** The in-write role check, held so a test can lower the role between the guard and the write. */
const holds = statementHolds();
let t: TestApp;

/** How many audit rows the organisation has, read as the runtime role inside it. */
async function auditCount(org: TestOrg): Promise<number> {
  return withOrg(t.pool, org.orgId, async (tx) => {
    const { rows } = await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM audit_event');
    return rows[0]?.n ?? 0;
  });
}

/** The id of what a 201 answer made. */
async function created(response: Promise<Response>): Promise<string> {
  const answer = await response;
  if (answer.status !== 201) {
    throw new Error(`arranging failed: ${answer.status} ${await answer.text()}`);
  }
  return ((await answer.json()) as { id: string }).id;
}

/** The answer without its request id: what must not depend on the id. */
async function refusalOf(response: Response): Promise<unknown> {
  const body = (await response.json()) as { error: Record<string, unknown> };
  return { status: response.status, error: { ...body.error, requestId: null } };
}

/**
 * Arranging only: the organisation's licences as staff's tool leaves them, written as the
 * migrator inside the organisation. `void` sets each end to its start, so none ever counted
 * (try-out); `end` ends each an hour ago by the database's clock (locked); `trial` makes each a
 * trial (within 0029's caps) that ended an hour ago (locked after a trial alone).
 */
async function moveLicences(org: TestOrg, to: 'void' | 'end' | 'trial'): Promise<void> {
  const sql = {
    void: 'UPDATE licence_grant SET ends_at = starts_at WHERE org_id = $1',
    end: "UPDATE licence_grant SET ends_at = now() - interval '1 hour' WHERE org_id = $1",
    trial: `UPDATE licence_grant SET reason = 'trial', screens = least(screens, 5),
              starts_at = now() - interval '8 days', ends_at = now() - interval '1 hour'
            WHERE org_id = $1`,
  }[to];
  await asMigratorIn(org.orgId, (client) => client.query(sql, [org.orgId]));
}

/**
 * Arranging only: one licence for `from` to `to`, SQL intervals from the database's now(), of 10
 * screens, or a trial of 5.
 */
async function insertLicence(
  org: TestOrg,
  from: string,
  to: string,
  reason: 'contract' | 'trial' = 'contract',
): Promise<void> {
  await asMigratorIn(org.orgId, (client) =>
    client.query(
      `INSERT INTO licence_grant
         (org_id, licence_number, plan, screens, starts_at, ends_at, reason, request_ref,
          created_by)
       VALUES ($1, $2, 'professional', $6, now() + $3::interval, now() + $4::interval,
               $7, $5, 'api-test')`,
      [
        org.orgId,
        fixtureLicenceNumber(),
        from,
        to,
        `gate-${randomUUID()}`,
        reason === 'trial' ? 5 : 10,
        reason,
      ],
    ),
  );
}

/** One of everything a write row can name, made through the API while the organisation is licensed. */
async function arrangeWorld(org: TestOrg, owner: Operator): Promise<World> {
  const display = await createDisplay(owner, org, 'Gate screen');
  await pairPlayer(t, owner, display.id);
  // With sound, so that muting it after the licence has lapsed changes something.
  const loud = await owner.fetch(`/api/displays/${display.id}/sound`, {
    method: 'PATCH',
    json: { muted: false, volume: 70 },
  });
  expect(loud.status, await loud.text()).toBe(200);
  const spare = await createDisplay(owner, org, 'Gate spare screen');
  const shown = await readyImage(t, owner);
  const publishedPlaylistId = await createPlaylist(owner, 'Gate published', [imageItem(shown.id)]);
  // Assigned, not pushed: a push has a screen with content to refuse (slice S8).
  await assignPlaylist(owner, display.id, publishedPlaylistId);
  const media = await readyImage(t, owner);
  const playlistId = await createPlaylist(owner, 'Gate playlist');
  const schedule = await createSchedule(owner, 'Gate week', playlistId);
  const layout = await createLayout(owner, 'Gate split', layoutZones(playlistId, playlistId));
  const app = await createApp(owner);
  const page = await createWebPage(owner);
  const tagId = await created(
    owner.fetch('/api/tags', { method: 'POST', json: { scope: 'media', name: 'Gate tag' } }),
  );
  const folderId = await created(
    owner.fetch('/api/folders', { method: 'POST', json: { name: 'Gate folder' } }),
  );
  // An Editor with a session: renamed (refused), signed out, then removed.
  const member = await addMember(org, 'editor');
  await signIn(t, member);
  const inviteId = await created(
    owner.fetch('/api/invites', {
      method: 'POST',
      json: { name: 'Gate invitee', email: 'gate@example.com', role: 'viewer' },
    }),
  );
  const recipientId = await created(addAlertAddress(owner, 'gate@example.com'));
  const sent = await owner.fetch('/api/emergency-messages', {
    method: 'POST',
    json: emergencyFor(display.id),
    headers: { 'idempotency-key': randomUUID() },
  });
  if (sent.status !== 201) throw new Error(`arranging failed: ${sent.status}`);
  const emergencyId = ((await sent.json()) as { message: { id: string } }).message.id;
  const wayfindingMapId = await createWayfindingMap(owner, { name: 'Gate map' });
  const wayfindingVersionId = await importWayfindingVersion(owner, wayfindingMapId);
  const published = await owner.fetch(`/api/wayfinding/maps/${wayfindingMapId}/publish`, {
    method: 'POST',
    json: {
      versionId: wayfindingVersionId,
      replacesVersionId: null,
      confirmation: 'public_and_safe_1',
      confirms: wayfindingConfirms(wayfindingTestMap()),
    },
  });
  if (published.status !== 200) throw new Error(`arranging failed: ${published.status}`);
  const wayfindingLinkId = await created(
    owner.fetch(`/api/wayfinding/maps/${wayfindingMapId}/links`, {
      method: 'POST',
      json: { label: 'Gate', startRef: null },
    }),
  );
  const wayfindingApp = await createWayfindingApp(
    owner,
    { mapId: wayfindingMapId, linkId: wayfindingLinkId },
    { name: 'Gate app' },
  );
  const wayfindingClosureId = await created(
    owner.fetch(`/api/wayfinding/maps/${wayfindingMapId}/closures`, {
      method: 'POST',
      json: wayfindingClosureBody(wayfindingVersionId),
    }),
  );
  return {
    siteId: org.siteId,
    displayId: display.id,
    mediaId: media.id,
    appId: app.id,
    webPageId: page.id,
    scheduleId: schedule.id,
    layoutId: layout.id,
    tagId,
    folderId,
    playlistId,
    memberId: member.membershipId,
    inviteId,
    recipientId,
    emergencyId,
    wayfindingMapId,
    wayfindingVersionId,
    wayfindingLinkId,
    wayfindingAppId: wayfindingApp.id,
    wayfindingClosureId,
    spareDisplayId: spare.id,
    publishedPlaylistId,
  };
}

interface Arranged {
  readonly org: TestOrg;
  readonly owner: Operator;
  readonly state: NotActive;
}

/**
 * An organisation that never had a licence, one whose only licence ended a day ago, and one whose
 * only licence was a trial that ended a day ago.
 */
let fresh: Arranged;
let lapsed: Arranged;
let ended: Arranged;
const arrangedOf = (which: 'fresh' | 'lapsed' | 'ended'): Arranged =>
  ({ fresh, lapsed, ended })[which];
/** The same two states, for organisations that hold content (arranged while licensed). */
let filled: readonly (Arranged & { readonly world: World })[];
/** The Owner of an active organisation with no content: what a read answers when nothing refuses it. */
let activeOwner: Operator;

beforeAll(async () => {
  // Web pages on (CMS-18), so the organisations with content have a web page to remove.
  t = await startTestApp({ WEB_PAGES_ENABLED: 'true' }, 1000, { wrapPool: holds.wrapPool });
  activeOwner = await signIn(t, await createOrg('Licence gate, active reader'));
  const freshOrg = await createOrg('Licence gate, try-out', { tryOut: true });
  fresh = { org: freshOrg, owner: await signIn(t, freshOrg), state: 'tryout' };
  const lapsedOrg = await createOrg('Licence gate, locked', { tryOut: true });
  await insertLicence(lapsedOrg, '-30 days', '-1 day');
  lapsed = { org: lapsedOrg, owner: await signIn(t, lapsedOrg), state: 'locked' };
  const endedOrg = await createOrg('Licence gate, after a trial', { tryOut: true });
  await insertLicence(endedOrg, '-8 days', '-1 day', 'trial');
  ended = { org: endedOrg, owner: await signIn(t, endedOrg), state: 'trialEnded' };

  const arranged: (Arranged & { world: World })[] = [];
  for (const [name, state] of [
    ['Licence gate, try-out with content', 'tryout'],
    ['Licence gate, locked with content', 'locked'],
    ['Licence gate, after a trial with content', 'trialEnded'],
  ] as const) {
    const org = await createOrg(name);
    await switchWebPages(org, true);
    // Wayfinding on too (CMS-116), so each has a map, a version, a link and an app (CMS-117).
    await switchWayfinding(org, true);
    const owner = await signIn(t, org);
    const world = await arrangeWorld(org, owner);
    await moveLicences(
      org,
      ({ tryout: 'void', locked: 'end', trialEnded: 'trial' } as const)[state],
    );
    arranged.push({ org, owner, state, world });
  }
  filled = arranged;
});
afterEach(() => {
  holds.disarmAll();
});
afterAll(async () => {
  await t.close();
});

describe('the read-only rule of every write row (licence spec 6.1)', () => {
  it('has a case for every write the application registers, each under its rule in the oracle', () => {
    const operator = new Set(OPERATOR_ROUTE_PATTERNS.map(([method, path]) => `${method} ${path}`));
    const writes = registeredRoutes(t.app)
      .filter((route) => operator.has(route) && !route.startsWith('GET '))
      .sort();
    expect(writes).toHaveLength(56);
    const cases = [...Object.keys(ACTIVE), ...ALWAYS.map(([route]) => route), ...ROUTE].sort();
    expect(cases, 'a write row with no case here, or a case with no row').toEqual(writes);
    const ruleOf = (route: string): string => {
      const [method = '', pattern = ''] = route.split(' ');
      return licenceRule(method, pattern);
    };
    for (const route of Object.keys(ACTIVE)) expect(ruleOf(route), route).toBe('active');
    for (const [route] of ALWAYS) {
      expect(ruleOf(route), route).toBe(route === SEND_EMERGENCY ? 'route' : 'always');
    }
    for (const route of ROUTE) expect(ruleOf(route), route).toBe('route');
  });

  it.each(['fresh', 'lapsed', 'ended'] as const)(
    '[B26.1] refuses every `active` write of a %s organisation with 409 licence_required and writes no audit row',
    async (which) => {
      const { org, owner, state } = arrangedOf(which);
      const before = await auditCount(org);
      const wrong: string[] = [];
      for (const [route, send] of Object.entries(ACTIVE)) {
        const answer = await refusalOf(await send(owner, unknownIds()));
        const expected = {
          status: 409,
          error: { code: 'licence_required', message: SAYS[state], requestId: null },
        };
        if (JSON.stringify(answer) !== JSON.stringify(expected)) {
          wrong.push(`${route}: ${JSON.stringify(answer)}`);
        }
      }
      expect(wrong).toEqual([]);
      // A business refusal (AGENTS.md section 3, D3): no refusal row, and nothing changed.
      expect(await auditCount(org)).toBe(before);
    },
  );

  it.each(['fresh', 'lapsed'] as const)(
    'answers every read of a %s organisation exactly as an active organisation’s: reads are never refused for a licence',
    async (which) => {
      const { owner } = which === 'fresh' ? fresh : lapsed;
      expect(READS).toHaveLength(46);
      const wrong: string[] = [];
      for (const [method, pattern] of READS) {
        const path = pattern
          .replace(':id', randomUUID())
          .replace(':versionId', randomUUID())
          .replace(':n', '1');
        const answer = await answerOf(await owner.fetch(path, { method }));
        const active = await answerOf(await activeOwner.fetch(path, { method }));
        if (answer !== active || !READ_ANSWERS.has(answer)) {
          wrong.push(`${method} ${pattern}: ${answer}, an active organisation ${active}`);
        }
      }
      expect(wrong).toEqual([]);
    },
  );

  it('lets a try-out and a locked organisation read its own objects and lists', async () => {
    for (const { owner, state, world } of filled) {
      const wrong: string[] = [];
      for (const [method, pattern] of READS) {
        const own = OWN_READS[`${method} ${pattern}`];
        // The rest name a document's page or a rendition: the reads above answer them by id.
        if (own === undefined && pattern.includes(':id')) continue;
        const path =
          own === undefined
            ? pattern
            : pattern.replace(':id', world[own]).replace(':versionId', world.wayfindingVersionId);
        const query = pattern.includes('/link-opens') ? '?from=2026-12-01&to=2026-12-31' : '';
        const answer = await answerOf(await owner.fetch(path + query, { method }));
        const active =
          own === undefined ? await answerOf(await activeOwner.fetch(path, { method })) : '200';
        if (answer !== active)
          wrong.push(`${state} ${method} ${pattern}: ${answer}, not ${active}`);
      }
      expect(wrong).toEqual([]);
    }
  });

  it('[B26.1] answers an own id exactly as an id never issued: the same 409, before any lookup', async () => {
    for (const { org, owner, state, world } of filled) {
      const before = await auditCount(org);
      for (const [route, send] of Object.entries(ACTIVE)) {
        const own = await refusalOf(await send(owner, world));
        const none = await refusalOf(await send(owner, unknownIds()));
        expect(own, `${state} ${route}`).toEqual({
          status: 409,
          error: { code: 'licence_required', message: SAYS[state], requestId: null },
        });
        expect(none, `${state} ${route}`).toEqual(own);
      }
      expect(await auditCount(org)).toBe(before);
    }
  });

  it('leaves the claim, the upload, publish and push to their routes, which refuse each with its own audit row (S7, S8)', async () => {
    for (const { owner, state, world } of filled) {
      // The claim's route decides (spec 6.2): the same 409 and sentence as the generic rule, but
      // after the screen was found, and with a pairing.claim denied row, which the rule never
      // writes. The other three are refused by their routes too (spec 6.3), each with the row of
      // its attempt (licence-content.test.ts has the rest of them).
      const claim = await owner.fetch(`/api/displays/${world.spareDisplayId}/claim`, {
        method: 'POST',
        json: { code: (await newPairing(t)).code },
      });
      expect(await refusalOf(claim), `${state} claim`).toEqual({
        status: 409,
        error: { code: 'licence_required', message: SAYS[state], requestId: null },
      });
      const claims = (await auditEvents(owner)).filter(
        (row) => row.action === 'pairing.claim' && row.objectId === world.spareDisplayId,
      );
      expect(claims, `${state} claim`).toEqual([
        expect.objectContaining({
          result: 'denied',
          objectType: 'display',
          detail: { reason: 'licence_required' },
        }),
      ]);
      // The upload: the same 409 and sentence, before the body is read, and a media.upload
      // denied row naming no media.
      const uploaded = await uploadBytes(owner, await pngBytes());
      expect(await refusalOf(uploaded), `${state} upload`).toEqual({
        status: 409,
        error: { code: 'licence_required', message: SAYS[state], requestId: null },
      });
      // Publish and push: rejected, with licence_required as the one issue of the screen.
      const issue = { path: 'playlist', message: SAYS[state], code: 'licence_required' };
      const published = await owner.fetch(`/api/playlists/${world.publishedPlaylistId}/publish`, {
        method: 'POST',
        json: { displayId: world.displayId },
        headers: { 'idempotency-key': randomUUID() },
      });
      expect(await refusalOf(published), `${state} publish`).toEqual({
        status: 422,
        error: {
          code: 'publication_rejected',
          message: SAYS[state],
          details: [issue],
          requestId: null,
        },
      });
      const pushed = await push(owner, [world.displayId]);
      expect(pushed.status, `${state} push`).toBe(200);
      expect(await pushed.json(), `${state} push`).toEqual({
        results: [
          { displayId: world.displayId, outcome: 'rejected', publicationId: null, issues: [issue] },
        ],
      });
      const rows = await auditEvents(owner);
      // Newest first: the push's row, then the publish's.
      const refused = (action: string): unknown[] =>
        rows
          .filter((row) => row.action === action && row.result !== 'success')
          .map(({ result, objectType, objectId, detail }) => ({
            result,
            objectType,
            objectId,
            detail,
          }));
      expect(refused('media.upload'), `${state} upload`).toEqual([
        {
          result: 'denied',
          objectType: 'media',
          objectId: null,
          detail: { reason: 'licence_required' },
        },
      ]);
      expect(refused('publication.create'), `${state} publish and push`).toEqual(
        ['push', 'publish'].map((via) => ({
          result: 'failure',
          objectType: 'playlist',
          objectId: world.publishedPlaylistId,
          detail: { displayId: world.displayId, reasons: ['licence_required'], via },
        })),
      );
      // The wayfinding publish (CMS-116): the same 409 and sentence, after the map and the
      // version were found, and a wayfinding.publish denied row naming the map.
      const mapPublish = await owner.fetch(
        `/api/wayfinding/maps/${world.wayfindingMapId}/publish`,
        {
          method: 'POST',
          json: {
            versionId: world.wayfindingVersionId,
            replacesVersionId: world.wayfindingVersionId,
            confirmation: 'public_and_safe_1',
          },
        },
      );
      expect(await refusalOf(mapPublish), `${state} map publish`).toEqual({
        status: 409,
        error: { code: 'licence_required', message: SAYS[state], requestId: null },
      });
      const mapRows = (await auditEvents(owner))
        .filter((row) => row.action === 'wayfinding.publish' && row.result !== 'success')
        .map(({ result, objectType, objectId, detail }) => ({
          result,
          objectType,
          objectId,
          detail,
        }));
      expect(mapRows, `${state} map publish`).toEqual([
        {
          result: 'denied',
          objectType: 'wayfinding_map',
          objectId: world.wayfindingMapId,
          detail: { versionId: world.wayfindingVersionId, reason: 'licence_required' },
        },
      ]);
    }
  });

  it('still lets a try-out and a locked organisation remove things, close part of a map, mute a screen, and send and clear an emergency message', async () => {
    for (const { owner, state, world } of filled) {
      for (const [route, status, send] of ALWAYS) {
        const answer = await send(owner, world);
        expect(answer.status, `${state} ${route}: ${await answer.text()}`).toBe(status);
      }
      // The mute was stored and has its row, the volume kept: not only "not refused".
      const sound = (await auditEvents(owner))
        .filter((row) => row.action === 'display.sound' && row.objectId === world.displayId)
        .map((row) => row.detail);
      expect(sound, `${state} sound rows`).toHaveLength(2);
      expect(sound, `${state} sound rows`).toContainEqual({ muted: true, volume: 70 });
    }
  });

  it('lets an active organisation write', async () => {
    const org = await createOrg('Licence gate, active');
    const owner = await signIn(t, org);
    const folder = await owner.fetch('/api/folders', { method: 'POST', json: { name: 'Gate' } });
    expect(folder.status).toBe(201);
    const display = await createDisplay(owner, org, 'Gate active screen');
    const renamed = await owner.fetch(`/api/displays/${display.id}`, {
      method: 'PATCH',
      json: { name: 'Renamed' },
    });
    expect(renamed.status).toBe(200);
  });

  it('leaves the route guard’s 403 first: a Viewer or an Editor of a try-out organisation is refused by role before the handler', async () => {
    const viewer = await signIn(t, await addMember(fresh.org, 'viewer'));
    const editor = await signIn(t, await addMember(fresh.org, 'editor'));
    for (const [operator, method, path, json] of [
      [viewer, 'POST', '/api/folders', { name: 'Taken' }],
      [viewer, 'PATCH', `/api/displays/${randomUUID()}`, { name: 'Taken' }],
      [viewer, 'DELETE', `/api/folders/${randomUUID()}`, undefined],
      [
        editor,
        'POST',
        '/api/invites',
        { name: 'Taken', email: 'taken@example.com', role: 'viewer' },
      ],
    ] as const) {
      const answer = await operator.fetch(path, {
        method,
        ...(json === undefined ? {} : { json }),
      });
      const error = await expectError(answer, 'forbidden');
      expect(error.message, `${method} ${path}`).toBe("Your role doesn't allow this.");
    }
  });

  it.each(['fresh', 'lapsed'] as const)(
    'checks the role before the licence inside the write: an Editor of a %s organisation lowered to Viewer on the way gets the 403 and its audit row, not the 409',
    async (which) => {
      const { org, owner } = which === 'fresh' ? fresh : lapsed;
      const member = await addMember(org, 'editor');
      const editor = await signIn(t, member);
      // Past the guard, held at the permit's role check: the role is lowered in between.
      const held = holds.hold(isRoleCheck);
      const writing = editor.fetch('/api/folders', {
        method: 'POST',
        json: { name: `Lowered ${randomUUID()}` },
      });
      // A licence check before the role check would answer without ever reaching it.
      const first = await Promise.race([
        held.reached.then(() => 'the role check'),
        writing.then((response) => `an answer first: ${String(response.status)}`),
      ]);
      expect(first).toBe('the role check');
      try {
        await asMigratorIn(org.orgId, (c) =>
          c.query("UPDATE membership SET role = 'viewer' WHERE id = $1", [member.membershipId]),
        );
      } finally {
        held.release();
      }
      const error = await expectError(await writing, 'forbidden');
      expect(error.message).toBe("Your role doesn't allow this.");
      // The authorisation refusal keeps its row (D3); the licence's refusal would write none.
      const denials = (await auditEvents(owner, '&category=security')).filter(
        (row) => row.action === 'security.permission_denied' && row.actorId === member.membershipId,
      );
      expect(denials).toHaveLength(1);
      expect(denials[0]).toMatchObject({
        objectId: 'POST /api/folders',
        detail: { reason: 'role_changed' },
      });
    },
  );

  it('judges by the API clock: a licence that ends while the organisation works locks it then', async () => {
    const org = await createOrg('Licence gate, ending', { tryOut: true });
    await insertLicence(org, '-1 day', '1 hour');
    const owner = await signIn(t, org);
    const folder = (): Promise<Response> =>
      owner.fetch('/api/folders', { method: 'POST', json: { name: `Gate ${randomUUID()}` } });
    expect((await folder()).status).toBe(201);
    t.advanceClock(2 * 60 * 60 * 1000);
    try {
      const refused = await expectError(await folder(), 'licence_required');
      expect(refused.message).toBe(SAYS.locked);
      // The session's summary reads the same clock.
      const session = (await (await owner.fetch('/api/session')).json()) as {
        licence: { state: string };
      };
      expect(session.licence.state).toBe('locked');
    } finally {
      t.advanceClock(-2 * 60 * 60 * 1000);
    }
    expect((await folder()).status).toBe(201);
  });
});
