/**
 * The routed pages as the phone-width accessibility scan opens them (adoption plan step 42,
 * TST-9 and FE-7 of the review of 2026-11-29). pages.a11y.test.tsx scans each page of
 * `PAGE_ROUTES` (routes.manifest.ts) in the real application frame, with every answer of the API
 * served from the one small organisation below, so a page shows its data and not an error. The
 * table is keyed by `PagePath`: a page added to the manifest without a scan here fails
 * typecheck, and the test fails it by name too.
 */
import type {
  AuditListResponse,
  DirectorySettings,
  DeliveryStatusView,
  LayoutDto,
  MediaDto,
  MediaListResponse,
  OverviewResponse,
  PlaylistDto,
  ScheduleDto,
  SiteDto,
  TagDto,
} from '@tinnox/contracts';
import type { LicenceSummary, Role, SessionFeatures } from '@tinnox/contracts';
import { permissionsOf } from '@tinnox/domain';
import { vi } from 'vitest';
import type { Locator } from 'vitest/browser';
import { ApiRequestError } from './api/client.ts';
import { api } from './api/index.ts';
import {
  ALERT_RECIPIENT,
  AUDIT_EVENT,
  INVITE,
  MEMBER,
  PUSH_PLAN,
  T,
  display,
  layout,
  playlist,
  schedule,
  tag,
} from './dialogScans.test-support.tsx';
import { CARLOW_HOUSE, LONG_LIST } from './features/apps/directoryFixtures.ts';
import { detail, list } from './features/emergency/emergency.test-support.ts';
import { report } from './features/reports/playback.test-support.ts';
import {
  inventedMap,
  wayfindingClosure,
  wayfindingLink,
  wayfindingMap,
  wayfindingVersion,
  WID,
} from './features/wayfinding/wayfinding.test-support.ts';
import { app, ID, media, wayfindingApp, webPage } from './lib/mediaLibrary.test-support.ts';
import { PAGE_ROUTES, type PageEntry, type PagePath } from './routes.manifest.ts';
import {
  COMING_LICENCE,
  endingSoonFrom,
  HELD_LICENCE,
  LOCKED_LICENCE,
  OVER_LIMIT_LICENCE,
  TRIAL_ENDED_LICENCE,
  TRIAL_LICENCE,
  TRIAL_WARNED_LICENCE,
  TRYOUT_LICENCE,
  WARNED_LICENCE,
} from './session/session.test-support.tsx';

const SITE: SiteDto = { id: ID(9), name: 'Main site', timezone: 'Australia/Melbourne' };

/** Two screens that have reported, one that has not paired. */
const DISPLAYS = [
  display(1, { name: 'Lobby', assignedPlaylist: { id: ID(8), name: 'Lobby loop' } }),
  display(2, {
    name: 'Reception',
    assignedSchedule: {
      id: ID(1),
      name: 'Weekday schedule',
      defaultPlaylist: { id: ID(8), name: 'Lobby loop' },
    },
  }),
  display(3, { name: 'Foyer', player: null }),
];

function status(displayId: string, change: Partial<DeliveryStatusView> = {}): DeliveryStatusView {
  return {
    displayId,
    paired: true,
    registrationId: ID(5),
    desired: { publicationId: ID(6), publishedAt: T },
    downloaded: { publicationId: ID(6) },
    active: { publicationId: ID(6), itemIndex: 0 },
    playerState: 'playing',
    staging: null,
    lastHeartbeatAt: T,
    stale: false,
    staleAfterSeconds: 120,
    errors: [],
    summary: 'in_sync',
    parked: false,
    parkedFrom: null,
    holdFrom: null,
    playerSoftware: null,
    reportedSound: null,
    asOf: T,
    ...change,
  };
}

const STATUSES: DeliveryStatusView[] = [
  status(ID(1)),
  status(ID(2), { summary: 'stale', stale: true }),
  status(ID(3), {
    paired: false,
    registrationId: null,
    summary: 'unpaired',
    lastHeartbeatAt: null,
  }),
];

/** A media item whose kind is not ready, to show the pill and the note of a failed upload. */
const FAILED: MediaDto = media(4, 'video', {
  status: 'failed',
  errorCode: 'unsupported_codec',
  errorDetail: 'The video uses a codec the player cannot play.',
  durationMs: null,
  codec: null,
  pageCount: null,
});

const MEDIA_ITEMS: MediaDto[] = [
  media(1, 'image', { name: 'Breakfast menu', tagIds: [ID(50)], folderId: ID(40), usageCount: 1 }),
  media(2, 'video', { name: 'Welcome film' }),
  media(3, 'image', { name: 'Lunch specials', status: 'processing' }),
  FAILED,
  // A PDF document (CMS-17): listed with its page count, never its pages.
  media(45, 'image', {
    kind: 'document',
    mimeType: 'application/pdf',
    name: 'Visitor guide',
    originalName: 'visitor-guide.pdf',
    pageCount: 12,
  }),
];

const MEDIA_LIST: MediaListResponse = {
  items: MEDIA_ITEMS,
  storage: { usedBytes: 4_000_000, limitBytes: 1_000_000_000 },
};

const TAGS: TagDto[] = [tag(50, 'Breakfast', 1), tag(51, 'Lunch')];
const DISPLAY_TAGS: TagDto[] = [{ ...tag(52, 'Ground floor'), scope: 'display' }];
const CLOCK = app(1, { id: WID(61) });
const PLAYLIST: PlaylistDto = {
  id: ID(8),
  name: 'Lobby loop',
  description: 'Plays in the lobby from open to close.',
  items: [
    {
      id: ID(21),
      position: 0,
      mediaId: ID(1),
      durationMs: 8000,
      fit: null,
      media: media(1, 'image', { name: 'Breakfast menu' }),
    },
    {
      id: ID(22),
      position: 1,
      mediaId: ID(2),
      durationMs: null,
      fit: null,
      media: media(2, 'video', { name: 'Welcome film' }),
    },
    { id: ID(23), position: 2, appId: CLOCK.id, durationMs: 10_000, app: CLOCK },
  ],
  transition: 'fade',
  shuffle: false,
  createdAt: T,
  updatedAt: T,
};

const SCHEDULE: ScheduleDto = {
  ...schedule(1),
  name: 'Weekday schedule',
  events: [
    {
      playlist: { id: ID(9), name: 'Ticker' },
      layout: null,
      days: [true, true, true, true, true, false, false],
      start: '07:00',
      end: '11:00',
      startDate: null,
      endDate: null,
    },
    // Over, whenever the scans run; the one after it can still play.
    {
      playlist: { id: ID(9), name: 'Ticker' },
      layout: null,
      days: [true, true, true, true, true, true, true],
      start: '22:00',
      end: '02:00',
      startDate: '2026-01-01',
      endDate: '2026-01-31',
    },
    {
      playlist: { id: ID(9), name: 'Ticker' },
      layout: null,
      days: [true, true, true, true, true, true, true],
      start: '18:00',
      end: '00:30',
      startDate: null,
      endDate: '2099-12-31',
    },
    // The first layout hides the second, exercising the calendar and the warning in the list.
    ...['Layout 1', 'Layout 2'].map((name, index) => ({
      playlist: null,
      layout: { id: ID(index + 1), name },
      days: [true, true, true, true, true, true, true],
      start: '12:00',
      end: '13:00',
      startDate: null,
      endDate: null,
    })),
  ],
};

const OVERVIEW: OverviewResponse = {
  displays: {
    total: 3,
    paired: 2,
    bySummary: {
      held: 0,
      unpaired: 1,
      nothing_published: 0,
      awaiting_player: 0,
      stale: 1,
      updating: 0,
      error: 0,
      standing_by: 0,
      in_sync: 1,
    },
  },
  media: {
    total: 4,
    ready: 2,
    processing: 1,
    failed: 1,
    usedBytes: 4_000_000,
    limitBytes: 1_000_000_000,
  },
  playlists: { total: 2 },
  pendingPushCount: 1,
};

const AUDIT: AuditListResponse = {
  items: [
    AUDIT_EVENT,
    {
      ...AUDIT_EVENT,
      id: '1000',
      action: 'media.upload',
      objectType: 'media',
      objectId: ID(1),
      detail: null,
    },
    {
      ...AUDIT_EVENT,
      id: '999',
      action: 'session.sign_in',
      objectType: null,
      objectId: null,
      result: 'failure',
      detail: null,
    },
  ],
  nextBefore: null,
};

const LAYOUT: LayoutDto = layout(1);

/**
 * Serves the small organisation to every endpoint a page of the portal reads. Called before each
 * scan; the mocks are reset between scans, so each starts from this and nothing else.
 */
export function serveOrganisation(): void {
  vi.mocked(api.listSites).mockResolvedValue([SITE]);
  vi.mocked(api.listDisplays).mockResolvedValue(DISPLAYS);
  vi.mocked(api.getDisplay).mockResolvedValue(DISPLAYS[0] ?? display(1));
  vi.mocked(api.listDisplayStatuses).mockResolvedValue(STATUSES);
  vi.mocked(api.getDisplayStatus).mockResolvedValue(STATUSES[0] ?? status(ID(1)));
  vi.mocked(api.listMedia).mockResolvedValue(MEDIA_LIST);
  vi.mocked(api.getMedia).mockResolvedValue(MEDIA_ITEMS[0] ?? media(1, 'image'));
  vi.mocked(api.getMediaUsage).mockResolvedValue({
    playlists: [{ id: ID(8), name: 'Lobby loop' }],
    displays: [{ id: ID(1), name: 'Lobby' }],
  });
  vi.mocked(api.listTags).mockImplementation((scope) =>
    Promise.resolve(scope === 'display' ? DISPLAY_TAGS : TAGS),
  );
  vi.mocked(api.listFolders).mockResolvedValue([
    { id: ID(40), name: 'Menus', itemCount: 1 },
    { id: ID(41), name: 'Seasonal campaigns for the winter holidays', itemCount: 0 },
  ]);
  vi.mocked(api.listApps).mockResolvedValue([CLOCK, app(2, { id: WID(62) })]);
  vi.mocked(api.listWebPages).mockResolvedValue([
    webPage(1, { id: WID(63), fallbackMediaId: ID(1), usageCount: 2 }),
    webPage(2, { id: WID(64), description: 'Sales dashboard' }),
  ]);
  vi.mocked(api.getApp).mockResolvedValue(CLOCK);
  vi.mocked(api.listPlaylists).mockResolvedValue([playlist(8), playlist(9)]);
  vi.mocked(api.getPlaylist).mockResolvedValue(PLAYLIST);
  vi.mocked(api.listSchedules).mockResolvedValue([schedule(1), schedule(2)]);
  vi.mocked(api.getSchedule).mockResolvedValue(SCHEDULE);
  vi.mocked(api.listLayouts).mockResolvedValue([layout(1), layout(2)]);
  vi.mocked(api.getLayout).mockResolvedValue(LAYOUT);
  vi.mocked(api.getPushPlan).mockResolvedValue(PUSH_PLAN);
  vi.mocked(api.getOverview).mockResolvedValue(OVERVIEW);
  vi.mocked(api.listAudit).mockResolvedValue(AUDIT);
  vi.mocked(api.listMembers).mockResolvedValue([
    MEMBER(1, 'Olive Owner', 'owner'),
    MEMBER(2, 'Edie Editor', 'editor'),
    MEMBER(3, 'Vic Viewer', 'viewer'),
  ]);
  vi.mocked(api.listMemberNames).mockResolvedValue([
    { id: ID(1), displayName: 'Olive Owner', removed: false, renamedAt: null },
  ]);
  vi.mocked(api.listInvites).mockResolvedValue([INVITE]);
  vi.mocked(api.listAlertRecipients).mockResolvedValue([ALERT_RECIPIENT]);
  // One message is up, so every page is scanned with the banner across it (CMS-14).
  vi.mocked(api.listEmergencyMessages).mockResolvedValue(list());
  vi.mocked(api.getEmergencyMessage).mockResolvedValue(detail());
  // A report with obscured time, a deleted screen and app, and a time-uncertain row (CMS-16).
  vi.mocked(api.getPlaybackReport).mockResolvedValue(report());
  // Two maps, the first published with a newer draft and two links, one of them revoked (CMS-116).
  const published = wayfindingVersion(1, {
    status: 'published',
    publishedAt: '2026-12-19T02:00:00.000Z',
    publishedBy: WID(1),
    publishConfirmation: 'public_and_safe_1',
    publicSha256: 'cd'.repeat(32),
    publicBytes: 1024,
  });
  const map = wayfindingMap(1, {
    siteId: SITE.id,
    publishedVersionId: published.id,
    versionCount: 2,
    activeLinkCount: 1,
  });
  vi.mocked(api.listWayfindingMaps).mockResolvedValue([map, wayfindingMap(2)]);
  vi.mocked(api.getWayfindingMap).mockResolvedValue(map);
  vi.mocked(api.getWayfindingVersionDocument).mockResolvedValue(inventedMap());
  vi.mocked(api.listWayfindingVersions).mockResolvedValue([
    wayfindingVersion(2, {
      importedAt: '2026-12-19T03:00:00.000Z',
      warningCodes: ['place_off_path'],
    }),
    published,
  ]);
  // One Wayfinding app on the published map, and one screen that shows an older version (CMS-117).
  vi.mocked(api.listWayfindingApps).mockResolvedValue([
    wayfindingApp(31, { name: 'Foyer map', mapId: map.id, usageCount: 1 }),
  ]);
  vi.mocked(api.getWayfindingMapScreens).mockResolvedValue({
    current: 1,
    older: 1,
    olderScreens: [{ id: WID(7), name: 'Lobby screen' }],
    screens: ['Hall screen', 'Lobby screen'],
  });
  vi.mocked(api.listWayfindingClosures).mockResolvedValue({
    items: [
      wayfindingClosure(1),
      wayfindingClosure(2, {
        state: 'coming',
        reason: 'works',
        connectorRefs: [],
        pathRefs: ['a'],
      }),
      wayfindingClosure(3, { state: 'ended', reason: 'event' }),
    ],
    startRefs: [],
  });
  vi.mocked(api.listWayfindingLinks).mockResolvedValue([
    wayfindingLink(1, { label: 'Main entrance sign', opensLast30Days: 42 }),
    wayfindingLink(2, {
      label: 'Old gate sign',
      revokedAt: '2026-12-19T04:00:00.000Z',
      revokedBy: WID(1),
    }),
  ]);
}

/** What a scan's `ready` can query: the whole page. */
export interface PageLocators {
  getByRole: (
    role: 'heading' | 'main' | 'table' | 'list' | 'link' | 'button' | 'menuitem',
    options?: { name?: string | RegExp; level?: number; disabled?: boolean },
  ) => Locator;
  getByText: (text: string | RegExp) => Locator;
  getByTestId: (id: string) => Locator;
}

/** One routed page to scan. */
export interface PageScan {
  /** The address to open: the manifest's pattern with the id filled in. */
  readonly at: string;
  /** The scan's name in tests/a11y-allowlist.json, as `component: page <name> (light)`. */
  readonly name: string;
  /**
   * What shows once the page has its data: the scan waits for each. A page that loads several
   * things waits for one text from each, so it is not scanned as a skeleton (review of step 42).
   */
  readonly ready: (screen: PageLocators) => Locator | readonly Locator[];
  /**
   * The session's features, where the page differs with them; when omitted, `sessionFor`'s:
   * web pages and wayfinding off, directories on.
   */
  readonly features?: SessionFeatures;
  /**
   * What shows for a role that sees less, where `ready` waits for a control only the others have
   * (the media details page's "New folder"); `ready` when a role has none here.
   */
  readonly readyAs?: Partial<
    Record<ScannedRole, (screen: PageLocators) => Locator | readonly Locator[]>
  >;
}

/**
 * The ways a page is scanned besides the first, an Owner at the frame's phone width (card CMS-47,
 * FE-10): as an Editor or a Viewer, which see fewer controls and other notes, and at a width
 * between a phone and a desktop, where a layout changes. Each is a scan of its own, named by it.
 */
export interface PageVariant {
  /** The role the session has; an Owner when omitted. */
  readonly role?: ScannedRole;
  /** The viewport width in CSS pixels; the frame's own (a phone's) when omitted. */
  readonly width?: number;
}

/** The roles scanned besides the Owner: the two that open the fewest pages. */
export const SCANNED_ROLES = ['editor', 'viewer'] as const satisfies readonly Role[];
export type ScannedRole = (typeof SCANNED_ROLES)[number];

/** The mid width: wider than a phone's one-column layout, narrower than a desktop's sidebar. */
export const MID_WIDTH = 768;

/**
 * One page per layout at MID_WIDTH, including the schedule editor’s seven-column week.
 * The other pages share these layouts, and the whole table takes a second suite's time.
 */
export const MID_WIDTH_PAGES = [
  '/dashboard',
  '/media',
  '/playlists',
  '/playlists/:id',
  '/schedules/:id',
  '/screens/:id',
  '/screens/new',
  '/settings',
] as const satisfies readonly PagePath[];

/** The pages of the route table a role can open: the others show the page of a role that may not. */
export const pagesOpenTo = (role: Role): readonly PageEntry[] =>
  PAGE_ROUTES.filter(
    (entry) => !('permission' in entry) || permissionsOf(role).includes(entry.permission),
  );

const ROLE_WORDS = { editor: 'an Editor', viewer: 'a Viewer' } as const;

/** The scan's name as the allow-list writes it after `component: `, in one colour scheme. */
export const pageScanName = (
  scan: PageScan,
  scheme: 'light' | 'dark',
  variant: PageVariant = {},
): string =>
  `page ${scan.name}${variant.role === undefined ? '' : ` as ${ROLE_WORDS[variant.role]}`}${variant.width === undefined ? '' : ` at ${String(variant.width)} px`} (${scheme})`;

const heading = (name: string | RegExp) => (screen: PageLocators) =>
  screen.getByRole('heading', { level: 1, name });

/**
 * Every page of the route table, keyed by its manifest pattern. A pattern with an `:id` opens
 * the object the organisation above serves for any id.
 */
export const PAGE_SCANS = {
  '/dashboard': {
    at: '/dashboard',
    name: 'dashboard',
    // The heading is drawn before any answer: wait for a screen of the attention list and an
    // event of the activity list, which only the data draws.
    ready: (screen) => [
      screen.getByRole('heading', { level: 1, name: 'Dashboard' }),
      screen.getByText('Reception').first(),
      screen.getByText('Screen updated: Lobby').first(),
    ],
  },

  '/media': {
    at: '/media',
    name: 'media library',
    ready: (screen) => screen.getByText('Breakfast menu'),
  },
  '/media/images': {
    at: '/media/images',
    name: 'media library, images',
    ready: (screen) => screen.getByText('Breakfast menu'),
  },
  '/media/videos': {
    at: '/media/videos',
    name: 'media library, videos',
    ready: (screen) => screen.getByText('Welcome film'),
  },
  '/media/audio': { at: '/media/audio', name: 'media, audio', ready: heading('Audio') },
  '/media/documents': {
    at: '/media/documents',
    name: 'media library, documents',
    ready: (screen) => screen.getByText('Visitor guide'),
  },
  // Scanned with the organisation's switch on, so the list and its controls are judged; the
  // page with the switch off is scanned in features/webPages/WebPagesPage.test.tsx.
  '/media/web-pages': {
    at: '/media/web-pages',
    name: 'media, web pages',
    features: {
      webPages: true,
      wayfinding: false,
      directory: true,
      manifestV8: true,
      manifestV9: false,
    },
    ready: (screen) => screen.getByText('Web page 1'),
  },
  '/media/:id': {
    at: `/media/${ID(1)}`,
    name: 'media details',
    // The folder list answers after the media item: the page is the one a person works on once
    // "New folder" is no longer disabled.
    ready: (screen) => [
      screen.getByRole('heading', { name: 'Breakfast menu', level: 1 }),
      screen.getByRole('button', { name: 'New folder', disabled: false }),
    ],
    // A Viewer has no "New folder"; the file's own facts are what the page shows them.
    readyAs: {
      viewer: (screen) => [
        screen.getByRole('heading', { name: 'Breakfast menu', level: 1 }),
        screen.getByRole('heading', { name: 'File details' }),
      ],
    },
  },

  // With the organisation's wayfinding on, so the way in to Apps › Wayfinding is judged too.
  '/apps': {
    at: '/apps',
    name: 'apps',
    features: {
      webPages: false,
      wayfinding: true,
      directory: true,
      manifestV8: true,
      manifestV9: false,
    },
    ready: (screen) => [screen.getByText('Clock 1'), screen.getByTestId('apps-wayfinding')],
  },
  // Scanned with the switch on; the page with it off is scanned in
  // features/wayfinding/WayfindingPages.test.tsx.
  '/apps/wayfinding': {
    at: '/apps/wayfinding',
    name: 'wayfinding maps',
    features: {
      webPages: false,
      wayfinding: true,
      directory: true,
      manifestV8: true,
      manifestV9: false,
    },
    ready: (screen) => [screen.getByText('Map 2'), screen.getByText('Foyer map')],
  },
  '/apps/wayfinding/:id': {
    at: `/apps/wayfinding/${WID(101)}`,
    name: 'wayfinding map',
    features: {
      webPages: false,
      wayfinding: true,
      directory: true,
      manifestV8: true,
      manifestV9: false,
    },
    // The versions and the links answer with the map: wait for one row of each.
    ready: (screen) => [
      heading('Map 1')(screen),
      screen.getByText('Main entrance sign'),
      screen.getByText('Old gate sign'),
      screen.getByText('Lobby screen'),
    ],
  },
  '/apps/wayfinding/:id/places': {
    at: `/apps/wayfinding/${WID(101)}/places`,
    name: 'wayfinding places',
    features: {
      webPages: false,
      wayfinding: true,
      directory: true,
      manifestV8: true,
      manifestV9: false,
    },
    ready: (screen) => [
      heading('Edit places of Map 1')(screen),
      screen.getByRole('button', { name: /Visitor kiosk/ }),
    ],
  },
  // The editor pages wait on their heading only: residual RES-100 in docs/security/controls.json.
  '/apps/:id': { at: `/apps/${CLOCK.id}`, name: 'app editor', ready: heading('Clock 1') },
  '/layouts': { at: '/layouts', name: 'layouts', ready: (screen) => screen.getByText('Layout 1') },
  '/layouts/:id': { at: `/layouts/${ID(1)}`, name: 'layout editor', ready: heading('Layout 1') },
  '/users': { at: '/users', name: 'users', ready: (screen) => screen.getByText('Edie Editor') },

  '/playlists': {
    at: '/playlists',
    name: 'playlists',
    ready: (screen) => screen.getByText('Playlist 8'),
  },
  '/playlists/:id': {
    at: `/playlists/${ID(8)}`,
    name: 'playlist editor',
    ready: heading('Lobby loop'),
  },

  '/schedules': {
    at: '/schedules',
    name: 'schedules',
    ready: (screen) => screen.getByText('Schedule 1'),
  },
  '/schedules/:id': {
    at: `/schedules/${ID(1)}`,
    name: 'schedule editor',
    ready: (screen) => [
      heading('Weekday schedule')(screen),
      screen.getByRole('link', { name: /Layout 1.*Hides event 5/ }).first(),
      screen.getByText(/plays only when they have nothing to show/),
    ],
  },

  '/screens': {
    at: '/screens',
    name: 'screens',
    // The names come from listDisplays; the status pills only from listDisplayStatuses.
    ready: (screen) => [screen.getByText('Reception'), screen.getByText('In sync').first()],
  },
  '/screens/new': {
    at: '/screens/new',
    name: 'add screen',
    // The heading is drawn at once; the site's option only once listSites has answered.
    ready: (screen) => [heading('Add screen')(screen), screen.getByText(/Main site/).first()],
  },
  '/screens/:id': {
    at: `/screens/${ID(1)}`,
    name: 'screen details',
    // The screen's own read draws the heading; the status and the assigned playlist are read
    // after it, each by its own request, and only their answers draw these two (TST-1).
    ready: (screen) => [
      heading('Lobby')(screen),
      screen.getByTestId('status-headline'),
      screen.getByText('“Breakfast menu”, the first item of “Lobby loop”.'),
    ],
  },

  '/settings': { at: '/settings', name: 'settings', ready: heading('Settings') },
  '/settings/tags': {
    at: '/settings/tags',
    name: 'settings, tags',
    ready: (screen) => screen.getByText('Breakfast'),
  },
  '/settings/alerts': {
    at: '/settings/alerts',
    name: 'settings, alerts',
    // The address is also in a visually hidden button name.
    ready: (screen) => screen.getByText('ops@example.com').first(),
  },
  '/audit': {
    at: '/audit',
    name: 'audit',
    // The heading is drawn before the rows: wait for the raw action of the second event.
    ready: (screen) => [
      screen.getByRole('heading', { level: 1, name: 'Audit log' }),
      screen.getByText('media.upload').first(),
    ],
  },

  '/emergency': {
    at: '/emergency',
    name: 'emergency messages',
    // The status table of the active message and the list of ended ones.
    ready: (screen) => [
      screen.getByText('Player too old').first(),
      screen.getByText('Lift out of order').first(),
    ],
  },

  '/reports/playback': {
    at: '/reports/playback',
    name: 'playback report',
    // The heading is drawn before the answer: wait for an item of the report's rows.
    ready: (screen) => [heading('Playback report')(screen), screen.getByText('Welcome film')],
  },

  // Fed from the session alone: the page has its data as soon as it draws.
  '/licence': {
    at: '/licence',
    name: 'licence',
    ready: (screen) => [heading('Licence')(screen), screen.getByText('TNX-7K3M-9QWZ')],
  },

  '/*': { at: '/no-such-page', name: 'page not found', ready: heading('Page not found') },
} satisfies { readonly [P in PagePath]: PageScan };

const mapScan = PAGE_SCANS['/apps/wayfinding/:id'];
export const LINK_OPENS_SCANS: readonly (PageScan & { serve: () => void })[] = [
  {
    name: 'wayfinding link opens',
    serve: () =>
      vi.mocked(api.getWayfindingLinkOpens).mockResolvedValue({
        rows: [{ day: '2026-12-15', linkId: WID(301), label: 'West entrance', opens: 17 }],
      }),
    ready: (screen: PageLocators) => screen.getByText('West entrance'),
  },
  {
    name: 'wayfinding link opens, loading',
    serve: () =>
      vi.mocked(api.getWayfindingLinkOpens).mockImplementation(() => new Promise(() => undefined)),
    ready: (screen: PageLocators) => screen.getByText('Loading opens…'),
  },
  {
    name: 'wayfinding link opens, empty',
    serve: () => vi.mocked(api.getWayfindingLinkOpens).mockResolvedValue({ rows: [] }),
    ready: (screen: PageLocators) => screen.getByText('No links were opened on these dates.'),
  },
  {
    name: 'wayfinding link opens, error',
    serve: () => vi.mocked(api.getWayfindingLinkOpens).mockRejectedValue(new Error('Offline')),
    ready: (screen: PageLocators) => screen.getByText('The report could not be loaded'),
  },
  {
    name: 'wayfinding link opens, too large',
    serve: () =>
      vi.mocked(api.getWayfindingLinkOpens).mockRejectedValue(
        new ApiRequestError({
          status: 422,
          code: 'report_too_large',
          message: 'Choose a shorter date range.',
          fromApi: true,
        }),
      ),
    ready: (screen: PageLocators) => screen.getByText('This report is too large'),
  },
].map((scan) => ({
  ...scan,
  at: `${mapScan.at}?opens=day&from=2026-12-01&to=2026-12-31`,
  features: mapScan.features,
}));

const SCHEMES = ['light', 'dark'] as const;
const scanOf = (path: PagePath): PageScan => PAGE_SCANS[path];

/**
 * A page scanned with the organisation's licence in another state than the active one every
 * other scan has (docs/licence-phase-1-build-spec.md section 7): the banner in each state, with a
 * different role each time, the Licence page with no licence and with an ended and a void one,
 * and the screens count over the limit.
 */
export interface LicenceScan {
  readonly name: string;
  readonly at: string;
  readonly role: Role;
  /** The session's licence, made when the scan starts: the ending one is dated from the clock. */
  readonly licence: () => LicenceSummary;
  /** Answers the organisation does not serve (serveOrganisation), set after it. */
  readonly serve?: () => void;
  /** What a person does once the page is ready, before `ready` is waited for. */
  readonly act?: (screen: PageLocators) => Promise<void>;
  readonly ready: (screen: PageLocators) => Locator | readonly Locator[];
  /** The scan is of a dialog open over the page. */
  readonly dialogOpen?: boolean;
}

/** What the page's own scan waits for, and `extra` too. */
const alongside =
  (path: PagePath, extra: (screen: PageLocators) => Locator) => (screen: PageLocators) => {
    return [extra(screen), ...[scanOf(path).ready(screen)].flat()];
  };

const bannerOver = (path: PagePath) =>
  alongside(path, (screen) => screen.getByTestId('licence-banner'));

/** 3 screens in use on 2 licences, with a drop to 1 announced (parked screens section 3.10). */
const PARKING_LICENCE: LicenceSummary = {
  ...OVER_LIMIT_LICENCE,
  screens: { limit: 2, inUse: 3, drop: { at: '2027-03-02T13:00:00.000Z', limit: 1 } },
};

/**
 * Reception parked, Lobby parked from the drop: what the API says of PARKING_LICENCE. Reception
 * is held too, its `parked` e-mail sent more than 30 days ago, so the notice counts it and its
 * badge says Held beside Not reporting (docs/licence-email-phase-design.md section 6.6).
 */
const PARKING_STATUSES: DeliveryStatusView[] = [
  status(ID(1), { parkedFrom: '2027-03-02T13:00:00.000Z' }),
  status(ID(2), {
    summary: 'stale',
    stale: true,
    parked: true,
    holdFrom: '2026-11-01T13:00:00.000Z',
  }),
  ...STATUSES.slice(2),
];

/** An Owner's session carries the licence contacts and the notices sent (decision 22). */
const CONTACTS_LICENCE: LicenceSummary = {
  ...HELD_LICENCE,
  contacts: [
    { email: 'licences@example.com', confirmed: true },
    { email: `a-very-long-address-${'x'.repeat(180)}@example.com`, confirmed: false },
  ],
  notices: [
    { kind: 'held', sentAt: '2028-08-01T00:00:00.000Z', screens: 1 },
    { kind: 'ended', sentAt: '2028-07-01T00:00:00.000Z', screens: 1 },
    { kind: 'parked', sentAt: '2028-03-01T00:00:00.000Z', screens: 3 },
  ],
};

export const LICENCE_SCANS: readonly LicenceScan[] = [
  {
    name: 'dashboard, try-out',
    at: '/dashboard',
    role: 'owner',
    licence: () => TRYOUT_LICENCE,
    ready: bannerOver('/dashboard'),
  },
  {
    name: 'screens, licence ended, as an Editor',
    at: '/screens',
    role: 'editor',
    licence: () => LOCKED_LICENCE,
    ready: bannerOver('/screens'),
  },
  {
    name: 'dashboard, licence ending soon, as a Viewer',
    at: '/dashboard',
    role: 'viewer',
    licence: () => endingSoonFrom(Date.now()),
    ready: bannerOver('/dashboard'),
  },
  {
    name: 'licence, try-out, as a Viewer',
    at: '/licence',
    role: 'viewer',
    licence: () => TRYOUT_LICENCE,
    ready: (screen) => [screen.getByTestId('licence-banner'), screen.getByText('No licences yet')],
  },
  {
    name: 'dashboard, trial, as an Editor',
    at: '/dashboard',
    role: 'editor',
    licence: () => TRIAL_LICENCE,
    ready: bannerOver('/dashboard'),
  },
  {
    name: 'dashboard, trial ended, as a Viewer',
    at: '/dashboard',
    role: 'viewer',
    licence: () => TRIAL_ENDED_LICENCE,
    ready: bannerOver('/dashboard'),
  },
  {
    name: 'licence, trial',
    at: '/licence',
    role: 'owner',
    licence: () => TRIAL_LICENCE,
    ready: (screen) => [screen.getByTestId('licence-banner'), screen.getByText('TNX-TR1A-3D0K')],
  },
  {
    name: 'licence, trial ended, as an Admin',
    at: '/licence',
    role: 'admin',
    licence: () => TRIAL_ENDED_LICENCE,
    ready: (screen) => [screen.getByTestId('licence-banner'), screen.getByText('TNX-TR1A-3D0K')],
  },
  {
    name: 'licence, ended and void licences',
    at: '/licence',
    role: 'owner',
    licence: () => LOCKED_LICENCE,
    ready: (screen) => [screen.getByTestId('licence-banner'), screen.getByText('TNX-2B4C-6D8E')],
  },
  // The note under an in-use refusal while read-only (Michael, 2026-12-17: "Explain it in the
  // portal"), in the delete dialog's refusal.
  {
    name: 'schedules, a delete refused for being in use, try-out, as an Editor',
    at: '/schedules',
    role: 'editor',
    licence: () => TRYOUT_LICENCE,
    serve: () => {
      vi.mocked(api.deleteSchedule).mockRejectedValue(
        new ApiRequestError({
          status: 409,
          code: 'schedule_in_use',
          message: 'Two screens still show this schedule. Assign other content to them first.',
          details: [
            { path: 'display', message: 'Lobby' },
            { path: 'display', message: 'Reception' },
          ],
          requestId: 'req_in_use_0005',
          fromApi: true,
        }),
      );
    },
    act: async (screen) => {
      await screen.getByRole('button', { name: 'Actions for Schedule 1' }).click();
      await screen.getByRole('menuitem', { name: 'Delete' }).click();
      await screen.getByRole('button', { name: 'Delete schedule' }).click();
    },
    ready: (screen) => screen.getByTestId('in-use-licence-note'),
    dialogOpen: true,
  },
  // A single file's delete refused while in use: the note inside the refusal's alert.
  {
    name: 'media, a delete refused for being in use, locked, as an Owner',
    at: '/media',
    role: 'owner',
    licence: () => LOCKED_LICENCE,
    serve: () => {
      vi.mocked(api.deleteMedia).mockRejectedValue(
        new ApiRequestError({
          status: 409,
          code: 'media_in_use',
          message: 'A playlist still uses this file. Remove it from the playlist first.',
          details: [{ path: 'playlist', message: 'Lobby loop' }],
          requestId: 'req_in_use_0006',
          fromApi: true,
        }),
      );
    },
    act: async (screen) => {
      await screen.getByRole('button', { name: 'Actions for Breakfast menu' }).click();
      await screen.getByRole('menuitem', { name: 'Delete' }).click();
      await screen.getByTestId('media-library-delete-confirm').click();
    },
    ready: (screen) => screen.getByTestId('in-use-licence-note'),
    dialogOpen: true,
  },
  {
    name: 'screens, over the screen limit',
    at: '/screens',
    role: 'admin',
    licence: () => OVER_LIMIT_LICENCE,
    ready: alongside('/screens', (screen) => screen.getByTestId('screens-over-limit')),
  },
  // Parked screens (docs/licence-parked-screens-design.md sections 3.9 and 3.10): one screen
  // parked, another a coming drop will park, both notices and both badges.
  {
    name: 'screens, parked and a coming drop',
    at: '/screens',
    role: 'admin',
    licence: () => PARKING_LICENCE,
    serve: () => {
      vi.mocked(api.listDisplayStatuses).mockResolvedValue(PARKING_STATUSES);
    },
    ready: (screen) => [
      screen.getByTestId('screens-over-limit'),
      screen.getByTestId('screens-parking-soon'),
      screen.getByTestId('screens-licence-pills').first(),
      ...[scanOf('/screens').ready(screen)].flat(),
    ],
  },
  {
    // Told of its hold: "Holding screen from" beside Parked, and the banner's parked row.
    name: 'screen details, parked',
    at: `/screens/${ID(1)}`,
    role: 'admin',
    licence: () => PARKING_LICENCE,
    serve: () => {
      vi.mocked(api.getDisplayStatus).mockResolvedValue(
        status(ID(1), { parked: true, holdFrom: '2026-12-14T13:00:00.000Z' }),
      );
    },
    ready: alongside('/screens/:id', (screen) => screen.getByTestId('screen-detail-parked')),
  },
  // The e-mail phase's rows of the one banner (docs/licence-email-phase-design.md section 15;
  // decision 22) and the Licence page's contacts and notices sent (section 6.6).
  {
    name: 'dashboard, warned of the hold, as an Owner',
    at: '/dashboard',
    role: 'owner',
    licence: () => WARNED_LICENCE,
    ready: bannerOver('/dashboard'),
  },
  {
    name: 'dashboard, trial ended, warned of the hold, as an Editor',
    at: '/dashboard',
    role: 'editor',
    licence: () => TRIAL_WARNED_LICENCE,
    ready: bannerOver('/dashboard'),
  },
  {
    name: 'screens, held, as an Editor',
    at: '/screens',
    role: 'editor',
    licence: () => HELD_LICENCE,
    // The "Holding screen" status pill, which no other scan shows.
    serve: () => {
      vi.mocked(api.listDisplayStatuses).mockResolvedValue([
        ...STATUSES.slice(0, 1),
        status(ID(2), { summary: 'held', holdFrom: '2026-11-01T13:00:00.000Z' }),
        ...STATUSES.slice(2),
      ]);
    },
    ready: (screen) => [
      screen.getByText('Holding screen').first(),
      ...[bannerOver('/screens')(screen)].flat(),
    ],
  },
  {
    name: 'dashboard, screens parked, as an Admin',
    at: '/dashboard',
    role: 'admin',
    licence: () => OVER_LIMIT_LICENCE,
    ready: bannerOver('/dashboard'),
  },
  {
    name: 'dashboard, fewer screens coming, as a Viewer',
    at: '/dashboard',
    role: 'viewer',
    licence: () => COMING_LICENCE,
    ready: bannerOver('/dashboard'),
  },
  {
    name: 'licence, contacts and notices sent',
    at: '/licence',
    role: 'owner',
    licence: () => CONTACTS_LICENCE,
    ready: (screen) => [
      screen.getByTestId('licence-banner'),
      screen.getByTestId('licence-contact-line'),
      screen.getByTestId('licence-contacts'),
      screen.getByTestId('licence-notices'),
    ],
  },
  {
    name: 'licence, no contacts and no notices yet, as an Admin',
    at: '/licence',
    role: 'admin',
    licence: () => ({ ...WARNED_LICENCE, contacts: [], notices: [] }),
    ready: (screen) => [
      screen.getByTestId('licence-contact-line'),
      screen.getByText('No licence contacts'),
      screen.getByText('No notices sent yet'),
    ],
  },
  // A customer who pays by invoice (docs/licence-stripe-design.md section 8.2): the banner's
  // longest step, and until which day the last payment covered.
  {
    name: 'licence, held, with an invoice to pay, as an Admin',
    at: '/licence',
    role: 'admin',
    licence: () => ({
      ...CONTACTS_LICENCE,
      paidUntil: CONTACTS_LICENCE.lockedSince,
      payInvoice: 'month',
    }),
    ready: (screen) => [
      screen.getByText(/Pay the invoice from TINNOX\./),
      screen.getByTestId('licence-paid-until'),
    ],
  },
];

/**
 * The app editor page with a Directory open (card CMS-142), which the first scan of `/apps/:id`
 * (a clock) does not show: the table's grid and its buttons, the page buttons under the preview
 * of a list too long for one page, and the table as text for a role that may not change it.
 */
export interface DirectoryPageScan {
  readonly name: string;
  readonly role: Role;
  readonly settings: DirectorySettings;
  readonly ready: (screen: PageLocators) => Locator | readonly Locator[];
}

export const DIRECTORY_PAGE_SCANS: readonly DirectoryPageScan[] = [
  {
    name: 'app editor, directory',
    role: 'owner',
    settings: CARLOW_HOUSE,
    ready: (screen) => [
      screen.getByRole('heading', { name: 'Lobby directory', level: 1 }),
      screen.getByTestId('directory-row-0-cell-1'),
    ],
  },
  {
    name: 'app editor, directory with pages',
    role: 'owner',
    settings: LONG_LIST,
    ready: (screen) => [
      screen.getByRole('heading', { name: 'Lobby directory', level: 1 }),
      screen.getByTestId('app-editor-page-next'),
    ],
  },
  {
    name: 'app editor, directory, as a Viewer',
    role: 'viewer',
    settings: CARLOW_HOUSE,
    ready: (screen) => [
      screen.getByRole('heading', { name: 'Lobby directory', level: 1 }),
      screen.getByRole('button', { name: 'Print list' }),
    ],
  },
];

/**
 * Every page scan's name, in both schemes, including the Editor and Viewer scans and the scans at
 * MID_WIDTH: what the allow-list check of shellScreens.a11y.test.tsx reads.
 */
export const PAGE_SCAN_NAMES: readonly string[] = [
  ...['open', 'chosen'].flatMap((state) =>
    SCHEMES.map((scheme) => `page wayfinding places, saved outlines ${state} (${scheme})`),
  ),
  ...SCHEMES.map((scheme) => `page wayfinding places, hidden place from list (${scheme})`),
  ...SCHEMES.map((scheme) => `page wayfinding places, drawing a room (${scheme})`),
  'page wayfinding places, drawing a room on a phone',
  // The place editor before and after Remove (PlaceEditor.test.tsx).
  ...['protected', 'offered', 'pending'].flatMap((state) =>
    SCHEMES.map((scheme) => `page wayfinding places, removal ${state} (${scheme})`),
  ),
  ...LINK_OPENS_SCANS.flatMap((scan) => SCHEMES.map((scheme) => pageScanName(scan, scheme))),
  ...Object.values<PageScan>(PAGE_SCANS).flatMap((scan) =>
    SCHEMES.map((scheme) => pageScanName(scan, scheme)),
  ),
  ...SCANNED_ROLES.flatMap((role) =>
    pagesOpenTo(role).flatMap((entry) =>
      SCHEMES.map((scheme) => pageScanName(scanOf(entry.path), scheme, { role })),
    ),
  ),
  // The list pages with a row ticked: the selection bar's scan (pages.a11y.test.tsx).
  ...['playlists', 'screens', 'media library'].flatMap((name) =>
    SCHEMES.map((scheme) => `page ${name}, rows selected (${scheme})`),
  ),
  // The layout canvas while a slider of it has the focus (pages.a11y.test.tsx).
  ...SCHEMES.map((scheme) => `page layout editor, edge in use (${scheme})`),
  ...MID_WIDTH_PAGES.flatMap((path) =>
    SCHEMES.map((scheme) => pageScanName(scanOf(path), scheme, { width: MID_WIDTH })),
  ),
  // The screen page's Sound tab with sound on and refused (pages.a11y.test.tsx).
  ...SCHEMES.map((scheme) => `page screen, Sound tab (${scheme})`),
  // The licence states (LICENCE_SCANS).
  ...LICENCE_SCANS.flatMap((scan) => SCHEMES.map((scheme) => `page ${scan.name} (${scheme})`)),
  // A Directory in the app editor (DIRECTORY_PAGE_SCANS).
  ...DIRECTORY_PAGE_SCANS.flatMap((scan) =>
    SCHEMES.map((scheme) => `page ${scan.name} (${scheme})`),
  ),
];
