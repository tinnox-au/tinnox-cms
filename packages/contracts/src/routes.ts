/**
 * Route path constants shared by the API, the portal and the player.
 * `*_PATTERN` values use Fastify-style `:param` placeholders; the functions
 * build concrete paths and always percent-encode their arguments.
 */
import { PLAYER_UPDATE_PATH } from './player-update.ts';
import { MAP_OPEN_PATH } from './wayfinding-map.ts';

const enc = encodeURIComponent;

export const API_PREFIX = '/api';
export const PLAYER_PREFIX = '/player';

export const ROUTES = Object.freeze({
  healthz: '/healthz',
  readyz: '/readyz',

  authLogin: '/api/auth/login',
  authCallback: '/api/auth/callback',
  authLogout: '/api/auth/logout',
  session: '/api/session',

  sites: '/api/sites',

  displays: '/api/displays',
  /** GET, PATCH, DELETE (204; the screen is kept as deleted, its player revoked, and every later request for it answers 404). */
  displayPattern: '/api/displays/:id',
  display: (id: string) => `/api/displays/${enc(id)}`,
  displayClaimPattern: '/api/displays/:id/claim',
  displayClaim: (id: string) => `/api/displays/${enc(id)}/claim`,
  displayRevokePlayerPattern: '/api/displays/:id/revoke-player',
  displayRevokePlayer: (id: string) => `/api/displays/${enc(id)}/revoke-player`,
  /** PATCH: the screen's sound setting (`DisplaySoundPatchSchema`). */
  displaySoundPattern: '/api/displays/:id/sound',
  displaySound: (id: string) => `/api/displays/${enc(id)}/sound`,
  /** POST, with no body: mutes the screen, also when the licence has lapsed. */
  displayMutePattern: '/api/displays/:id/mute',
  displayMute: (id: string) => `/api/displays/${enc(id)}/mute`,
  displayStatusPattern: '/api/displays/:id/status',
  displayStatus: (id: string) => `/api/displays/${enc(id)}/status`,
  /** GET: the status of every display in one call. A fixed path, registered beside `:id`. */
  displaysStatus: '/api/displays/status',

  media: '/api/media',
  /** GET, PATCH, DELETE. */
  mediaItemPattern: '/api/media/:id',
  mediaItem: (id: string) => `/api/media/${enc(id)}`,
  mediaPreviewPattern: '/api/media/:id/preview',
  mediaPreview: (id: string) => `/api/media/${enc(id)}/preview`,
  /** GET: a small JPEG for images that have one, otherwise the same bytes as the preview. */
  mediaThumbnailPattern: '/api/media/:id/thumbnail',
  mediaThumbnail: (id: string) => `/api/media/${enc(id)}/thumbnail`,
  /** GET: the playlists and displays that use a media item. */
  mediaUsagePattern: '/api/media/:id/usage',
  mediaUsage: (id: string) => `/api/media/${enc(id)}/usage`,
  /** GET: page `n` of a document as a JPEG (`MediaPageParamsSchema`). */
  mediaPagePattern: '/api/media/:id/pages/:n',
  mediaPage: (id: string, n: number) => `/api/media/${enc(id)}/pages/${enc(String(n))}`,
  /** GET: page `n`'s thumbnail, a small JPEG (`MediaPageParamsSchema`). */
  mediaPageThumbnailPattern: '/api/media/:id/pages/:n/thumbnail',
  mediaPageThumbnail: (id: string, n: number) =>
    `/api/media/${enc(id)}/pages/${enc(String(n))}/thumbnail`,

  /** GET (optional `?scope=`), POST. */
  tags: '/api/tags',
  /** PATCH, DELETE. */
  tagPattern: '/api/tags/:id',
  tag: (id: string) => `/api/tags/${enc(id)}`,

  /** GET, POST. */
  folders: '/api/folders',
  /** PATCH, DELETE. */
  folderPattern: '/api/folders/:id',
  folder: (id: string) => `/api/folders/${enc(id)}`,

  /** GET, POST. */
  apps: '/api/apps',
  /**
   * GET, PATCH (the type never changes; 409 `stale` when the app was saved after the
   * `expectedUpdatedAt` sent with its content: D24), DELETE (409 `app_in_use` while a live
   * playlist has it).
   */
  appPattern: '/api/apps/:id',
  app: (id: string) => `/api/apps/${enc(id)}`,

  /**
   * Web pages (CMS-18): GET (every web page of the organisation, also while its switch is off),
   * POST (refused 409 while either switch is off).
   */
  webPages: '/api/web-pages',
  /**
   * GET, PATCH (refused 409 while either switch is off), DELETE (also while the switch is off;
   * 409 `app_in_use` while a live playlist has it).
   */
  webPagePattern: '/api/web-pages/:id',
  webPage: (id: string) => `/api/web-pages/${enc(id)}`,

  playlists: '/api/playlists',
  /**
   * GET, PUT (409 `stale` when the playlist was saved after its `expectedUpdatedAt`: D24), DELETE
   * (204, or 409 `playlist_in_use` while a display has it assigned or a schedule or a layout uses it).
   */
  playlistPattern: '/api/playlists/:id',
  playlist: (id: string) => `/api/playlists/${enc(id)}`,
  playlistPublishPattern: '/api/playlists/:id/publish',
  playlistPublish: (id: string) => `/api/playlists/${enc(id)}/publish`,
  /** POST: copy a playlist with its items. */
  playlistDuplicatePattern: '/api/playlists/:id/duplicate',
  playlistDuplicate: (id: string) => `/api/playlists/${enc(id)}/duplicate`,

  /** GET, POST. */
  schedules: '/api/schedules',
  /**
   * GET, PUT (409 `stale` when the schedule was saved after its `expectedUpdatedAt`: D24), DELETE
   * (409 `schedule_in_use` while a display has it assigned).
   */
  schedulePattern: '/api/schedules/:id',
  schedule: (id: string) => `/api/schedules/${enc(id)}`,

  /** GET, POST. */
  layouts: '/api/layouts',
  /**
   * GET, PUT (409 `stale` when the layout was saved after its `expectedUpdatedAt`: D24), DELETE
   * (409 `layout_in_use` while a display has it assigned).
   */
  layoutPattern: '/api/layouts/:id',
  layout: (id: string) => `/api/layouts/${enc(id)}`,

  /** GET: the push plan. POST: push to the chosen displays (needs `Idempotency-Key`). */
  push: '/api/push',
  /** GET: the dashboard numbers. */
  overview: '/api/overview',

  audit: '/api/audit',

  /** GET: every member, removed ones included (member.read). */
  members: '/api/members',
  /** GET: id and name of every member (activity.read). A fixed path, registered beside `:id`. */
  memberNames: '/api/members/names',
  /** PATCH: role or display name. */
  memberPattern: '/api/members/:id',
  member: (id: string) => `/api/members/${enc(id)}`,
  memberRemovePattern: '/api/members/:id/remove',
  memberRemove: (id: string) => `/api/members/${enc(id)}/remove`,
  memberSignOutPattern: '/api/members/:id/sign-out',
  memberSignOut: (id: string) => `/api/members/${enc(id)}/sign-out`,
  /** GET: pending invites (member.read). POST: request an invite (member.manage). */
  invites: '/api/invites',
  inviteCancelPattern: '/api/invites/:id/cancel',
  inviteCancel: (id: string) => `/api/invites/${enc(id)}/cancel`,

  /** GET: the organisation's alert addresses. POST: add one and send its confirmation e-mail. */
  alertRecipients: '/api/alert-recipients',
  /** DELETE. */
  alertRecipientPattern: '/api/alert-recipients/:id',
  alertRecipient: (id: string) => `/api/alert-recipients/${enc(id)}`,
  /** POST `{ token }`: public, the confirmation link's page calls it. A fixed path beside `:id`. */
  alertRecipientConfirm: '/api/alert-recipients/confirm',
  /**
   * POST `{ token }`: public, the page of a licence contact's confirmation link calls it
   * (docs/licence-email-phase-design.md section 3.2).
   */
  licenceContactConfirm: '/api/licence-contacts/confirm',
  /**
   * POST: Stripe's messages about paid invoices, judged by their signature alone
   * (docs/licence-stripe-design.md section 6.1). No page calls it.
   */
  stripeWebhook: '/api/billing/stripe-webhook',

  /**
   * GET: every active emergency message and the most recent ended ones (org.read). POST: send
   * one (emergency.trigger; needs `Idempotency-Key`). CMS-14, DEC-40.
   */
  emergencyMessages: '/api/emergency-messages',
  /** GET: one message with its per-screen status (org.read). */
  emergencyMessagePattern: '/api/emergency-messages/:id',
  emergencyMessage: (id: string) => `/api/emergency-messages/${enc(id)}`,
  /** POST: clear an active message (emergency.trigger); 404 once it has ended. */
  emergencyMessageClearPattern: '/api/emergency-messages/:id/clear',
  emergencyMessageClear: (id: string) => `/api/emergency-messages/${enc(id)}/clear`,

  /**
   * Wayfinding maps (CMS-116; docs/wayfinding-plan.md section 6.2). GET: the maps that are not
   * deleted (org.read). POST: create one (map.write; refused 409 while the organisation's
   * wayfinding is switched off).
   */
  wayfindingMaps: '/api/wayfinding/maps',
  /** GET, PATCH (rename, retitle, site; refused 409 while switched off), DELETE (hides it). */
  wayfindingMapPattern: '/api/wayfinding/maps/:id',
  wayfindingMap: (id: string) => `/api/wayfinding/maps/${enc(id)}`,
  /**
   * GET: the map's versions, newest first, never a document. POST: import one (the body is the
   * document; `?versionsSeen=` for an edited map, 409 `stale` when another version came since).
   */
  wayfindingMapVersionsPattern: '/api/wayfinding/maps/:id/versions',
  wayfindingMapVersions: (id: string) => `/api/wayfinding/maps/${enc(id)}/versions`,
  /**
   * GET: a version's stored document, hidden features included (map.write: Editor and up), for
   * the portal's publish preview and a link's starting places. A read: no audit row.
   */
  wayfindingMapVersionDocumentPattern: '/api/wayfinding/maps/:id/versions/:versionId/document',
  wayfindingMapVersionDocument: (id: string, versionId: string) =>
    `/api/wayfinding/maps/${enc(id)}/versions/${enc(versionId)}/document`,
  /** POST: publish a version (map.publish; 409 `stale` when another publish came first). */
  wayfindingMapPublishPattern: '/api/wayfinding/maps/:id/publish',
  wayfindingMapPublish: (id: string) => `/api/wayfinding/maps/${enc(id)}/publish`,
  /** POST: take the published version down (map.write; 409 `stale` when it is not the one named). */
  wayfindingMapWithdrawPattern: '/api/wayfinding/maps/:id/withdraw',
  wayfindingMapWithdraw: (id: string) => `/api/wayfinding/maps/${enc(id)}/withdraw`,
  /** GET: the map's links, revoked ones too. POST: make one (map.link; refused 409 while switched off). */
  wayfindingMapLinksPattern: '/api/wayfinding/maps/:id/links',
  wayfindingMapLinks: (id: string) => `/api/wayfinding/maps/${enc(id)}/links`,
  /** GET: opens per link and site day, including revoked links (org.read). */
  wayfindingMapLinkOpensPattern: '/api/wayfinding/maps/:id/link-opens',
  wayfindingMapLinkOpens: (id: string) => `/api/wayfinding/maps/${enc(id)}/link-opens`,
  wayfindingMapLinkOpensExportPattern: '/api/wayfinding/maps/:id/link-opens/export',
  wayfindingMapLinkOpensExport: (id: string) => `/api/wayfinding/maps/${enc(id)}/link-opens/export`,
  /** GET: the screens whose current publication holds a version of the map (`org.read`). */
  wayfindingMapScreensPattern: '/api/wayfinding/maps/:id/screens',
  wayfindingMapScreens: (id: string) => `/api/wayfinding/maps/${enc(id)}/screens`,
  /** POST: revoke a link (map.link); 404 once it is revoked. */
  wayfindingLinkRevokePattern: '/api/wayfinding/links/:id/revoke',
  wayfindingLinkRevoke: (id: string) => `/api/wayfinding/links/${enc(id)}/revoke`,
  /**
   * Closures of a map's paths and connectors (step 5.2). GET: in force, to come and just ended.
   * POST: add one (201); it acts on the public map at once.
   */
  wayfindingMapClosuresPattern: '/api/wayfinding/maps/:id/closures',
  wayfindingMapClosures: (id: string) => `/api/wayfinding/maps/${enc(id)}/closures`,
  /** POST: end a closure before its time, or before it began. */
  wayfindingClosureClearPattern: '/api/wayfinding/closures/:id/clear',
  wayfindingClosureClear: (id: string) => `/api/wayfinding/closures/${enc(id)}/clear`,
  /**
   * Wayfinding apps (CMS-117; docs/wayfinding-plan.md section 6.5): a map on a screen. GET: every
   * member reads them (also while wayfinding is switched off). POST: create one (201).
   */
  wayfindingApps: '/api/wayfinding/apps',
  /** GET: one app. PATCH: edit it. DELETE: remove it (409 `app_in_use` while a playlist has it). */
  wayfindingAppPattern: '/api/wayfinding/apps/:id',
  wayfindingApp: (id: string) => `/api/wayfinding/apps/${enc(id)}`,

  /** GET: the playback report's summary, JSON (report.read; `PlaybackReportQuerySchema`). CMS-16. */
  reportsPlayback: '/api/reports/playback',
  /** GET `?kind=summary|detail`: the report as a CSV file, streamed (report.read). */
  reportsPlaybackExport: '/api/reports/playback/export',

  playerPairing: '/player/pairing',
  playerPairingPollPattern: '/player/pairing/:id',
  playerPairingPoll: (id: string) => `/player/pairing/${enc(id)}`,
  playerManifest: '/player/manifest',
  playerMediaUrls: '/player/media-urls',
  playerMediaPattern: '/player/media/:assetId',
  playerMedia: (assetId: string) => `/player/media/${enc(assetId)}`,
  playerHeartbeat: '/player/heartbeat',
  /** GET: which release a Linux device should run (docs/linux-player-update-design.md 14.3). */
  playerUpdate: PLAYER_UPDATE_PATH,
  /** POST: a batch of play records (CMS-16; `PlayBatchEnvelopeSchema`). Device token. */
  playerPlays: '/player/plays',
  /** GET: what is closed now on the maps of this screen (CMS-168; `PlayerClosuresResponseSchema`). */
  playerClosures: '/player/closures',

  /**
   * POST `{ token }`: public, the map page calls it with the token of its link
   * (`WayfindingOpenRequestSchema`). Every address that does not answer gets the same 404.
   */
  mapOpen: MAP_OPEN_PATH,
});

export const HEADERS = Object.freeze({
  csrf: 'x-csrf-token',
  idempotencyKey: 'idempotency-key',
  requestId: 'x-request-id',
});

/** Name of the opaque operator session cookie. The `__Host-` form is used outside loopback development. */
export const SESSION_COOKIE = Object.freeze({
  development: 'tinnox_session',
  secure: '__Host-tinnox_session',
});

/** Default local ports (prototype-m0.md D17). All bind to 127.0.0.1. */
export const DEV_PORTS = Object.freeze({
  api: 4000,
  portal: 5173,
  player: 5174,
  keycloak: 8080,
  postgres: 54329,
});
