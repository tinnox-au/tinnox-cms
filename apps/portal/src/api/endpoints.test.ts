import {
  DEFAULT_LIMITS,
  HEADERS,
  PlaybackExportQuerySchema,
  PlaybackReportQuerySchema,
  ROUTES,
  type AlertRecipientDto,
  type DeliveryStatusView,
  type DisplayDto,
  type EmergencyTriggerRequest,
  type FolderDto,
  type InviteDto,
  type LayoutDto,
  type LayoutInput,
  type MediaDto,
  type MemberDto,
  type MemberNameDto,
  type OverviewResponse,
  type PlaylistDto,
  type PlaylistSummaryDto,
  type PushPlanResponse,
  type PushResponse,
  type ScheduleDto,
  type ScheduleInput,
  type ScheduleSummaryDto,
  type TagDto,
  type WorkingHours,
} from '@tinnox/contracts';
import { checkWayfindingMapV2, permissionsOf } from '@tinnox/domain';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ApiRequestError, createApiClient, type ApiClient, type FetchLike } from './client.ts';
import { createEndpoints, type Endpoints } from './endpoints.ts';
import { detail, list, MESSAGE_ID } from '../features/emergency/emergency.test-support.ts';
import {
  inventedMap,
  wayfindingClosure,
  wayfindingVersion,
} from '../features/wayfinding/wayfinding.test-support.ts';
import { app, ID, webPage, wayfindingApp } from '../lib/mediaLibrary.test-support.ts';
import { changed } from '../lib/patchOf.test-support.ts';
import { checkForEditing } from '../lib/wayfinding.ts';

const ORG = '11111111-1111-4111-8111-111111111111';
const DISPLAY = '22222222-2222-4222-8222-222222222222';
const OTHER_DISPLAY = '2222222a-2222-4222-8222-222222222222';
const MEDIA = '33333333-3333-4333-8333-333333333333';
const PLAYLIST = '44444444-4444-4444-8444-444444444444';
const TAG = '55555555-5555-4555-8555-555555555555';
const FOLDER = '66666666-6666-4666-8666-666666666666';
const PUBLICATION = '77777777-7777-4777-8777-777777777777';
const SITE = '88888888-8888-4888-8888-888888888888';
const SCHEDULE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const LAYOUT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const MEMBER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const SELF = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const INVITE = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const RECIPIENT = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const AT = '2026-11-15T03:00:00.000Z';
const ID_ITEM = '9999999a-9999-4999-8999-999999999999';
const CSRF = 'csrf-token-aaaaaaaaaaaaaaaaaaaa';
const ATTEMPT_ID = 'push-attempt-0001';

const media: MediaDto = {
  id: MEDIA,
  kind: 'image',
  status: 'ready',
  name: 'Spring poster',
  originalName: 'poster.png',
  description: 'Shown in the lobby',
  defaultDurationMs: 8000,
  availableFrom: null,
  availableUntil: null,
  folderId: FOLDER,
  tagIds: [TAG],
  usageCount: 1,
  mimeType: 'image/png',
  bytes: 1234,
  sha256: 'ab'.repeat(32),
  width: 640,
  height: 360,
  durationMs: null,
  codec: null,
  pageCount: null,
  errorCode: null,
  errorDetail: null,
  createdAt: AT,
  updatedAt: AT,
};

const MONDAY_ONLY: WorkingHours = [
  { start: '09:00', end: '17:00' },
  ...Array.from({ length: 6 }, () => null),
];

const display: DisplayDto = {
  id: DISPLAY,
  siteId: SITE,
  name: 'Reception',
  description: null,
  canvas: { width: 1920, height: 1080 },
  contentRect: null,
  defaultFit: 'contain',
  rotation: 0,
  workingHours: null,
  alertOfflineMinutes: 30,
  alertBackOnline: true,
  sound: { muted: true, volume: 50 },
  route: 'browser',
  player: null,
  tagIds: [],
  assignedPlaylist: { id: PLAYLIST, name: 'Reception loop' },
  assignedSchedule: null,
  assignedLayout: null,
  createdAt: AT,
  updatedAt: AT,
};

const status: DeliveryStatusView = {
  displayId: DISPLAY,
  paired: false,
  registrationId: null,
  desired: null,
  downloaded: null,
  active: null,
  playerState: null,
  staging: null,
  lastHeartbeatAt: null,
  stale: true,
  staleAfterSeconds: 60,
  errors: [],
  summary: 'unpaired',
  parked: false,
  parkedFrom: null,
  holdFrom: null,
  playerSoftware: null,
  reportedSound: null,
  asOf: AT,
};

const playlist: PlaylistDto = {
  id: PLAYLIST,
  name: 'Reception loop',
  description: null,
  transition: 'cut',
  shuffle: false,
  items: [
    {
      id: '99999999-9999-4999-8999-999999999999',
      position: 0,
      mediaId: MEDIA,
      durationMs: 8000,
      fit: null,
      media,
    },
  ],
  createdAt: AT,
  updatedAt: AT,
};

const summary: PlaylistSummaryDto = {
  id: PLAYLIST,
  name: 'Reception loop',
  description: 'Morning content',
  itemCount: 1,
  totalDurationMs: 8000,
  kinds: ['image'],
  previewMediaIds: [MEDIA],
  previewFit: null,
  assignedDisplayCount: 1,
  createdAt: AT,
  updatedAt: AT,
};

const WEEKDAYS = [true, true, true, true, true, false, false];

const schedule: ScheduleDto = {
  id: SCHEDULE,
  name: 'Opening hours',
  description: null,
  defaultPlaylist: { id: PLAYLIST, name: 'Reception loop' },
  events: [
    {
      playlist: { id: PLAYLIST, name: 'Reception loop' },
      layout: null,
      days: WEEKDAYS,
      start: '09:00',
      end: '24:00',
      startDate: '2026-12-01',
      endDate: null,
    },
  ],
  assignedDisplayCount: 1,
  createdAt: AT,
  updatedAt: AT,
};

const { events: _events, ...scheduleFacts } = schedule;
const scheduleSummary: ScheduleSummaryDto = { ...scheduleFacts, eventCount: 1 };

const scheduleInput: ScheduleInput = {
  name: 'Opening hours',
  description: null,
  defaultPlaylistId: PLAYLIST,
  events: [
    {
      playlistId: PLAYLIST,
      layoutId: null,
      days: WEEKDAYS,
      start: '09:00',
      end: '24:00',
      startDate: '2026-12-01',
      endDate: null,
    },
  ],
};

const layoutInput: LayoutInput = {
  name: 'Menu with band',
  zones: [
    { playlistId: PLAYLIST, x: 0, y: 0, width: 10_000, height: 8500 },
    { playlistId: PLAYLIST, x: 0, y: 8500, width: 10_000, height: 1500 },
  ],
};

const layout: LayoutDto = {
  id: LAYOUT,
  name: 'Menu with band',
  description: null,
  zones: layoutInput.zones.map(({ playlistId, name = null, ...box }) => ({
    playlist: { id: playlistId, name: 'Reception loop' },
    name,
    ...box,
  })),
  assignedDisplayCount: 1,
  scheduleCount: 1,
  createdAt: AT,
  updatedAt: AT,
};

const tag: TagDto = { id: TAG, scope: 'media', name: 'Campaign', colour: 'teal', usageCount: 1 };
const folder: FolderDto = { id: FOLDER, name: 'Posters', itemCount: 1 };
const clock = app(7);

const summaryRef = { id: PLAYLIST, name: 'Reception loop' };

const memberDto: MemberDto = {
  id: MEMBER,
  displayName: 'Dana Lee',
  role: 'editor',
  firstSignedInAt: AT,
  removedAt: null,
};
const memberName: MemberNameDto = {
  id: MEMBER,
  displayName: 'Dana Lee',
  removed: false,
  renamedAt: null,
};
const recipient: AlertRecipientDto = {
  id: RECIPIENT,
  email: 'alerts@example.com',
  status: 'waiting',
  createdAt: AT,
};

const invite: InviteDto = {
  id: INVITE,
  name: 'Ari Park',
  email: 'ari@example.com',
  role: 'viewer',
  invitedBy: SELF,
  createdAt: AT,
  expiresAt: '2026-11-29T03:00:00.000Z',
};

const pushPlan: PushPlanResponse = {
  items: [
    {
      display: { id: DISPLAY, name: 'Reception' },
      playlist: { id: PLAYLIST, name: 'Reception loop' },
      schedule: { id: SCHEDULE, name: 'Opening hours' },
      layout: null,
      state: 'changes',
      issues: [],
      lastPushedAt: AT,
    },
    {
      display: { id: OTHER_DISPLAY, name: 'Foyer' },
      playlist: { id: PLAYLIST, name: 'Reception loop' },
      schedule: null,
      layout: { id: LAYOUT, name: 'Menu with band' },
      state: 'blocked',
      issues: [
        {
          path: 'zones[1]',
          message:
            'On this screen zone 2 of the layout is 192 × 10 px; a zone needs at least 16 px each way. Make it larger in the layout, or assign other content.',
          code: 'zone_too_small',
        },
      ],
      lastPushedAt: null,
    },
  ],
  pendingCount: 1,
};

const pushResponse: PushResponse = {
  results: [
    { displayId: DISPLAY, outcome: 'published', publicationId: PUBLICATION, issues: [] },
    {
      displayId: OTHER_DISPLAY,
      outcome: 'rejected',
      publicationId: null,
      issues: [{ path: 'playlist', message: 'The playlist has no items.', code: 'playlist_empty' }],
    },
  ],
};

const overview: OverviewResponse = {
  displays: {
    total: 2,
    paired: 1,
    bySummary: {
      held: 0,
      unpaired: 1,
      nothing_published: 0,
      awaiting_player: 0,
      stale: 0,
      updating: 0,
      error: 0,
      standing_by: 0,
      in_sync: 1,
    },
  },
  media: { total: 3, ready: 2, processing: 1, failed: 0, usedBytes: 2468, limitBytes: 5_000_000 },
  playlists: { total: 1 },
  pendingPushCount: 1,
};

interface Call {
  readonly path: string;
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body: unknown;
  readonly init: RequestInit;
}

/**
 * An endpoints object on a real client whose `fetch` answers every call after
 * the session with `status` and `body`, and records what was sent.
 */
async function harness(
  body: unknown,
  status = 200,
): Promise<{ api: Endpoints; calls: Call[]; last: () => Call }> {
  const calls: Call[] = [];
  const fetch: FetchLike = (path, init) => {
    if (path === ROUTES.session) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            authenticated: true,
            user: {
              membershipId: SELF,
              displayName: 'Test person',
              role: 'owner',
              permissions: permissionsOf('owner'),
            },
            organization: { id: ORG, name: 'Test Organisation' },
            csrfToken: CSRF,
            expiresAt: AT,
            limits: DEFAULT_LIMITS,
            features: {
              webPages: false,
              wayfinding: false,
              directory: true,
              manifestV8: true,
              manifestV9: false,
            },
            licence: {
              state: 'active',
              screens: { limit: 10, inUse: 0, drop: null },
              activeUntil: '2027-06-30T14:00:00.000Z',
              lockedSince: null,
              paidUntil: null,
              payInvoice: null,
              holdFrom: null,
              held: false,
              trial: false,
              licences: [
                {
                  number: 'TNX-7K3M-9QWZ',
                  kind: 'licence',
                  plan: 'essential',
                  screens: 10,
                  startsAt: '2026-06-30T14:00:00.000Z',
                  endsAt: '2027-06-30T14:00:00.000Z',
                  status: 'current',
                },
              ],
            },
          }),
          { status: 200 },
        ),
      );
    }
    calls.push({
      path,
      method: init.method ?? 'GET',
      headers: (init.headers ?? {}) as Record<string, string>,
      body: typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
      init,
    });
    return Promise.resolve(new Response(status === 204 ? null : JSON.stringify(body), { status }));
  };
  const client = createApiClient({ fetch, onUnauthenticated: () => undefined });
  await client.loadSession();
  return {
    api: createEndpoints(client),
    calls,
    last: () => {
      const call = calls[calls.length - 1];
      if (call === undefined) throw new Error('no call was made');
      return call;
    },
  };
}

async function rejection(promise: Promise<unknown>): Promise<ApiRequestError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiRequestError) return error;
    throw error;
  }
  throw new Error('expected the promise to reject');
}

describe('endpoints: reads', () => {
  it('asks each read at its path with GET and returns the validated answer', async () => {
    const signal = new AbortController().signal;
    const cases: [string, unknown, (api: Endpoints) => Promise<unknown>, unknown][] = [
      [ROUTES.displays, { items: [display] }, (api) => api.listDisplays(signal), [display]],
      [ROUTES.display(DISPLAY), display, (api) => api.getDisplay(DISPLAY, signal), display],
      [
        ROUTES.displayStatus(DISPLAY),
        status,
        (api) => api.getDisplayStatus(DISPLAY, signal),
        status,
      ],
      [
        ROUTES.displaysStatus,
        { items: [status] },
        (api) => api.listDisplayStatuses(signal),
        [status],
      ],
      [
        ROUTES.media,
        { items: [media], storage: { usedBytes: 1234, limitBytes: 5000 } },
        (api) => api.listMedia(signal),
        { items: [media], storage: { usedBytes: 1234, limitBytes: 5000 } },
      ],
      [ROUTES.mediaItem(MEDIA), media, (api) => api.getMedia(MEDIA, signal), media],
      [
        ROUTES.mediaUsage(MEDIA),
        { playlists: [{ id: PLAYLIST, name: 'Reception loop' }], displays: [] },
        (api) => api.getMediaUsage(MEDIA, signal),
        { playlists: [{ id: PLAYLIST, name: 'Reception loop' }], displays: [] },
      ],
      [ROUTES.tags, { items: [tag] }, (api) => api.listTags(undefined, signal), [tag]],
      [`${ROUTES.tags}?scope=media`, { items: [tag] }, (api) => api.listTags('media'), [tag]],
      [`${ROUTES.tags}?scope=display`, { items: [] }, (api) => api.listTags('display'), []],
      [ROUTES.folders, { items: [folder] }, (api) => api.listFolders(signal), [folder]],
      [ROUTES.apps, { items: [clock] }, (api) => api.listApps(signal), [clock]],
      [ROUTES.app(clock.id), clock, (api) => api.getApp(clock.id, signal), clock],
      [
        ROUTES.playlists,
        { items: [summary] },
        (api) => api.listPlaylists(signal),
        [{ ...summary, holdsWebPage: false, holdsWayfinding: false }],
      ],
      [ROUTES.playlist(PLAYLIST), playlist, (api) => api.getPlaylist(PLAYLIST, signal), playlist],
      [
        ROUTES.schedules,
        { items: [scheduleSummary] },
        (api) => api.listSchedules(signal),
        [scheduleSummary],
      ],
      [ROUTES.schedule(SCHEDULE), schedule, (api) => api.getSchedule(SCHEDULE, signal), schedule],
      [ROUTES.layouts, { items: [layout] }, (api) => api.listLayouts(signal), [layout]],
      [ROUTES.layout(LAYOUT), layout, (api) => api.getLayout(LAYOUT, signal), layout],
      [ROUTES.push, pushPlan, (api) => api.getPushPlan(signal), pushPlan],
      [ROUTES.overview, overview, (api) => api.getOverview(signal), overview],
      [ROUTES.members, { items: [memberDto] }, (api) => api.listMembers(signal), [memberDto]],
      [
        ROUTES.memberNames,
        { items: [memberName] },
        (api) => api.listMemberNames(signal),
        [memberName],
      ],
      [ROUTES.invites, { items: [invite] }, (api) => api.listInvites(signal), [invite]],
      [
        ROUTES.alertRecipients,
        { items: [recipient] },
        (api) => api.listAlertRecipients(signal),
        [recipient],
      ],
    ];
    for (const [path, body, call, expected] of cases) {
      const { api, calls } = await harness(body);
      expect(await call(api), path).toEqual(expected);
      expect(calls, path).toHaveLength(1);
      expect(calls[0]?.path).toBe(path);
      expect(calls[0]?.method).toBe('GET');
      expect(calls[0]?.body).toBeUndefined();
      // A read carries no CSRF token and no Idempotency-Key.
      expect(calls[0]?.headers[HEADERS.csrf]).toBeUndefined();
      expect(calls[0]?.headers[HEADERS.idempotencyKey]).toBeUndefined();
    }
  });

  it('passes the abort signal through', async () => {
    const controller = new AbortController();
    const { api, last } = await harness(overview);
    await api.getOverview(controller.signal);
    expect(last().init.signal).toBe(controller.signal);
    await api.getOverview();
    expect(last().init.signal ?? null).toBeNull();
  });

  it('builds the audit query from the limit, the cursor and the filters', async () => {
    const { api, last } = await harness({ items: [], nextBefore: null });
    await api.listAudit({ limit: 50 });
    expect(last().path).toBe(`${ROUTES.audit}?limit=50`);
    await api.listAudit({ limit: 25, before: '981', category: 'publication', result: 'failure' });
    expect(last().path).toBe(
      `${ROUTES.audit}?limit=25&before=981&category=publication&result=failure`,
    );
    await api.listAudit({ limit: 10, category: 'tag' });
    expect(last().path).toBe(`${ROUTES.audit}?limit=10&category=tag`);
  });
});

/** A request's query as the API's query parser hands it to a schema: repeated names as arrays. */
function queryOf(path: string): Record<string, string | string[]> {
  const params = new URLSearchParams(path.slice(path.indexOf('?') + 1));
  const query: Record<string, string | string[]> = {};
  for (const name of new Set(params.keys())) {
    const values = params.getAll(name);
    query[name] = values.length === 1 ? (values[0] ?? '') : values;
  }
  return query;
}

describe('endpoints: the playback report (CMS-16)', () => {
  const REPORT = {
    from: '2026-12-01',
    to: '2026-12-07',
    groupBy: 'item',
    rows: [
      {
        display: null,
        item: { type: 'image', id: MEDIA, name: 'Poster', deleted: false },
        day: null,
        plays: 3,
        onScreenMs: 30_000,
        obscuredMs: { emergency: 0, slate: 0, hidden: 0 },
        firstEndedAt: AT,
        lastEndedAt: AT,
        uncertainRecords: 0,
      },
    ],
    more: false,
    screens: [],
  };

  it('asks the summary with the dates, each screen once per displayId, and the grouping', async () => {
    const { api, last } = await harness(REPORT);
    expect(
      await api.getPlaybackReport({
        from: '2026-12-01',
        to: '2026-12-07',
        displayIds: [DISPLAY, OTHER_DISPLAY],
        groupBy: 'item',
      }),
    ).toEqual(REPORT);
    expect(last().path).toBe(
      `${ROUTES.reportsPlayback}?from=2026-12-01&to=2026-12-07&displayId=${DISPLAY}&displayId=${OTHER_DISPLAY}&groupBy=item`,
    );
    expect(last().method).toBe('GET');
    expect(last().headers[HEADERS.csrf]).toBeUndefined();
    // The strict query schema of the route accepts it, and would refuse any extra parameter.
    expect(PlaybackReportQuerySchema.safeParse(queryOf(last().path)).success).toBe(true);
    expect(
      PlaybackReportQuerySchema.safeParse({ ...queryOf(last().path), kind: 'summary' }).success,
    ).toBe(false);
    // No screen named: every screen of the organisation.
    await api.getPlaybackReport({
      from: '2026-12-01',
      to: '2026-12-07',
      displayIds: [],
      groupBy: 'screen_item',
    });
    expect(last().path).toBe(
      `${ROUTES.reportsPlayback}?from=2026-12-01&to=2026-12-07&groupBy=screen_item`,
    );
  });

  it('refuses a summary that breaks the contract', async () => {
    const { api } = await harness({ ...REPORT, more: true });
    const error = await rejection(
      api.getPlaybackReport({
        from: '2026-12-01',
        to: '2026-12-07',
        displayIds: [],
        groupBy: 'item',
      }),
    );
    expect(error.code).toBe('invalid_response');
  });

  it('fetches each CSV file from the export route as a Blob, bytes untouched, with its kind', async () => {
    const paths: string[] = [];
    const accepts: string[] = [];
    // The file as the API sends it: a byte-order mark, then the rows.
    const sent = new Uint8Array([0xef, 0xbb, 0xbf, 0x61, 0x0d, 0x0a]);
    const fetch: FetchLike = (path, init) => {
      paths.push(path);
      accepts.push((init.headers as Record<string, string>).accept ?? '');
      return Promise.resolve(new Response(sent, { status: 200 }));
    };
    const api = createEndpoints(createApiClient({ fetch, onUnauthenticated: () => undefined }));
    const request = { from: '2026-12-01', to: '2026-12-07', displayIds: [DISPLAY] };
    const summary = await api.getPlaybackExport(request, 'summary');
    expect([...new Uint8Array(await summary.arrayBuffer())]).toEqual([...sent]);
    await api.getPlaybackExport(request, 'detail');
    expect(paths).toEqual([
      `${ROUTES.reportsPlaybackExport}?from=2026-12-01&to=2026-12-07&displayId=${DISPLAY}&kind=summary`,
      `${ROUTES.reportsPlaybackExport}?from=2026-12-01&to=2026-12-07&displayId=${DISPLAY}&kind=detail`,
    ]);
    expect(accepts).toEqual(['text/csv, application/json', 'text/csv, application/json']);
    // Each query is one the export route's strict schema accepts: an extra parameter fails it.
    for (const path of paths) {
      expect(PlaybackExportQuerySchema.safeParse(queryOf(path)).success, path).toBe(true);
    }
    expect(
      PlaybackExportQuerySchema.safeParse({ ...queryOf(paths[0] ?? ''), groupBy: 'item' }).success,
    ).toBe(false);
  });

  it('turns a refused detail file into report_too_large', async () => {
    const { api } = await harness(
      { error: { code: 'report_too_large', message: 'The detail file would have 300000 rows.' } },
      422,
    );
    const error = await rejection(
      api.getPlaybackExport({ from: '2026-12-01', to: '2026-12-07', displayIds: [] }, 'detail'),
    );
    expect(error.code).toBe('report_too_large');
    expect(error.status).toBe(422);
  });
});

describe('endpoints: changes', () => {
  it('sends each change with its method, path, body and the CSRF token', async () => {
    const copiedSchedule = {
      ...schedule,
      id: ID(2),
      name: 'Copy of Opening hours',
      assignedDisplayCount: 0,
    };
    const cases: [
      string,
      string,
      unknown,
      unknown,
      (api: Endpoints) => Promise<unknown>,
      unknown,
    ][] = [
      [
        'PATCH',
        ROUTES.display(DISPLAY),
        {
          description: 'By the door',
          tagChanges: { add: [TAG], remove: [] },
          assignedPlaylistId: PLAYLIST,
        },
        display,
        (api) =>
          api.patchDisplay(
            DISPLAY,
            changed({
              description: 'By the door',
              tagChanges: { add: [TAG], remove: [] },
              assignedPlaylistId: PLAYLIST,
            }),
          ),
        display,
      ],
      [
        'PATCH',
        ROUTES.display(DISPLAY),
        { assignedPlaylistId: null },
        { ...display, assignedPlaylist: null },
        (api) => api.patchDisplay(DISPLAY, changed({ assignedPlaylistId: null })),
        { ...display, assignedPlaylist: null },
      ],
      [
        'PATCH',
        ROUTES.displaySound(DISPLAY),
        { volume: 40 },
        display,
        (api) => api.patchDisplaySound(DISPLAY, changed({ volume: 40 })),
        display,
      ],
      [
        'POST',
        ROUTES.displayMute(DISPLAY),
        undefined,
        display,
        (api) => api.muteDisplay(DISPLAY),
        display,
      ],
      [
        'PATCH',
        ROUTES.display(DISPLAY),
        // Replaced whole, so sent with the hours they were edited from (D24).
        { workingHours: null, expectedWorkingHours: MONDAY_ONLY },
        display,
        (api) =>
          api.patchWorkingHours(
            { id: DISPLAY, workingHours: MONDAY_ONLY },
            changed({ workingHours: null }),
          ),
        display,
      ],
      [
        'PATCH',
        ROUTES.display(DISPLAY),
        { assignedScheduleId: SCHEDULE },
        {
          ...display,
          assignedPlaylist: null,
          assignedSchedule: { id: SCHEDULE, name: 'Opening hours', defaultPlaylist: summaryRef },
        },
        (api) => api.patchDisplay(DISPLAY, changed({ assignedScheduleId: SCHEDULE })),
        {
          ...display,
          assignedPlaylist: null,
          assignedSchedule: { id: SCHEDULE, name: 'Opening hours', defaultPlaylist: summaryRef },
        },
      ],
      [
        'PATCH',
        ROUTES.display(DISPLAY),
        { assignedLayoutId: LAYOUT },
        {
          ...display,
          assignedPlaylist: null,
          assignedLayout: { id: LAYOUT, name: 'Menu with band', mainPlaylist: summaryRef },
        },
        (api) => api.patchDisplay(DISPLAY, changed({ assignedLayoutId: LAYOUT })),
        {
          ...display,
          assignedPlaylist: null,
          assignedLayout: { id: LAYOUT, name: 'Menu with band', mainPlaylist: summaryRef },
        },
      ],
      [
        'PATCH',
        ROUTES.mediaItem(MEDIA),
        {
          name: 'Spring poster',
          defaultDurationMs: 8000,
          folderId: null,
          tagChanges: { add: [], remove: [TAG] },
        },
        media,
        (api) =>
          api.patchMedia(
            MEDIA,
            changed({
              name: 'Spring poster',
              defaultDurationMs: 8000,
              folderId: null,
              tagChanges: { add: [], remove: [TAG] },
            }),
          ),
        media,
      ],
      [
        'POST',
        ROUTES.tags,
        { scope: 'media', name: 'Campaign' },
        tag,
        (api) => api.createTag({ scope: 'media', name: 'Campaign' }),
        tag,
      ],
      [
        'PATCH',
        ROUTES.tag(TAG),
        { colour: 'amber' },
        { ...tag, colour: 'amber' },
        (api) => api.patchTag(TAG, changed({ colour: 'amber' as const })),
        { ...tag, colour: 'amber' },
      ],
      [
        'POST',
        ROUTES.folders,
        { name: 'Posters' },
        folder,
        (api) => api.createFolder('Posters'),
        folder,
      ],
      [
        'PATCH',
        ROUTES.folder(FOLDER),
        { name: 'Menus' },
        { ...folder, name: 'Menus' },
        (api) => api.renameFolder(FOLDER, changed({ name: 'Menus' })),
        { ...folder, name: 'Menus' },
      ],
      [
        'POST',
        ROUTES.apps,
        { name: clock.name, content: clock.content },
        clock,
        (api) => api.createApp({ name: clock.name, content: clock.content }),
        clock,
      ],
      [
        'PATCH',
        ROUTES.app(clock.id),
        { name: 'Lobby clock' },
        { ...clock, name: 'Lobby clock' },
        (api) => api.patchApp(clock, changed({ name: 'Lobby clock' })),
        { ...clock, name: 'Lobby clock' },
      ],
      [
        'PATCH',
        ROUTES.app(clock.id),
        // Content is replaced whole, so it names the version it was edited from (D24).
        { content: clock.content, expectedUpdatedAt: clock.updatedAt },
        clock,
        (api) => api.patchApp(clock, changed({ content: clock.content })),
        clock,
      ],
      [
        'PUT',
        ROUTES.playlist(PLAYLIST),
        // The version is the one of the playlist the edit started from (D24).
        { name: 'Reception loop', description: null, items: [], expectedUpdatedAt: AT },
        playlist,
        (api) =>
          api.replacePlaylist(playlist, { name: 'Reception loop', description: null, items: [] }),
        playlist,
      ],
      [
        'POST',
        ROUTES.playlistDuplicate(PLAYLIST),
        undefined,
        { ...playlist, name: 'Copy of Reception loop' },
        (api) => api.duplicatePlaylist(PLAYLIST),
        { ...playlist, name: 'Copy of Reception loop' },
      ],
      [
        'POST',
        ROUTES.schedules,
        { name: 'Opening hours', defaultPlaylistId: PLAYLIST, events: [] },
        { ...schedule, events: [] },
        (api) =>
          api.createSchedule({ name: 'Opening hours', defaultPlaylistId: PLAYLIST, events: [] }),
        { ...schedule, events: [] },
      ],
      [
        'POST',
        ROUTES.schedules,
        { ...scheduleInput, name: 'Copy of Opening hours' },
        copiedSchedule,
        (api) => api.duplicateSchedule(schedule),
        copiedSchedule,
      ],
      [
        'PUT',
        ROUTES.schedule(SCHEDULE),
        { ...scheduleInput, expectedUpdatedAt: AT },
        schedule,
        (api) => api.replaceSchedule(schedule, scheduleInput),
        schedule,
      ],
      ['POST', ROUTES.layouts, layoutInput, layout, (api) => api.createLayout(layoutInput), layout],
      [
        'POST',
        ROUTES.layouts,
        // The whole copy, never the original's id, version or screens.
        {
          name: 'Copy of Menu with band',
          description: null,
          zones: layoutInput.zones.map((zone) => ({ ...zone, name: null })),
        },
        { ...layout, name: 'Copy of Menu with band', assignedDisplayCount: 0 },
        (api) => api.duplicateLayout(layout),
        { ...layout, name: 'Copy of Menu with band', assignedDisplayCount: 0 },
      ],
      [
        'PUT',
        ROUTES.layout(LAYOUT),
        { ...layoutInput, description: null, expectedUpdatedAt: AT },
        layout,
        (api) => api.replaceLayout(layout, { ...layoutInput, description: null }),
        layout,
      ],
      [
        'POST',
        ROUTES.playlists,
        { name: 'New loop' },
        { ...playlist, items: [] },
        (api) => api.createPlaylist('New loop'),
        { id: PLAYLIST },
      ],
      [
        'POST',
        ROUTES.invites,
        { name: 'Ari Park', email: 'ari@example.com', role: 'viewer' },
        invite,
        (api) => api.createInvite({ name: 'Ari Park', email: 'ari@example.com', role: 'viewer' }),
        invite,
      ],
      [
        'PATCH',
        ROUTES.member(MEMBER),
        { role: 'viewer' },
        { member: { ...memberDto, role: 'viewer' }, sessionsEnded: 2, invitesCancelled: 1 },
        (api) => api.patchMember(MEMBER, changed({ role: 'viewer' as const })),
        { member: { ...memberDto, role: 'viewer' }, sessionsEnded: 2, invitesCancelled: 1 },
      ],
      [
        'PATCH',
        ROUTES.member(MEMBER),
        { displayName: 'Dana Li' },
        { member: { ...memberDto, displayName: 'Dana Li' }, sessionsEnded: 0, invitesCancelled: 0 },
        (api) => api.patchMember(MEMBER, changed({ displayName: 'Dana Li' })),
        { member: { ...memberDto, displayName: 'Dana Li' }, sessionsEnded: 0, invitesCancelled: 0 },
      ],
      [
        'POST',
        ROUTES.memberRemove(MEMBER),
        undefined,
        { member: { ...memberDto, removedAt: AT }, sessionsEnded: 1, invitesCancelled: 0 },
        (api) => api.removeMember(MEMBER),
        { member: { ...memberDto, removedAt: AT }, sessionsEnded: 1, invitesCancelled: 0 },
      ],
      [
        'POST',
        ROUTES.memberSignOut(MEMBER),
        undefined,
        { sessionsEnded: 3 },
        (api) => api.signOutMember(MEMBER),
        { sessionsEnded: 3 },
      ],
      [
        'POST',
        ROUTES.alertRecipients,
        { email: 'alerts@example.com' },
        recipient,
        (api) => api.addAlertRecipient('alerts@example.com'),
        recipient,
      ],
    ];
    for (const [method, path, sent, answer, call, expected] of cases) {
      const what = `${method} ${path}`;
      const { api, calls } = await harness(answer, method === 'POST' ? 201 : 200);
      expect(await call(api), what).toEqual(expected);
      expect(calls, what).toHaveLength(1);
      expect(calls[0]?.method, what).toBe(method);
      expect(calls[0]?.path, what).toBe(path);
      expect(calls[0]?.body, what).toEqual(sent);
      expect(calls[0]?.headers[HEADERS.csrf], what).toBe(CSRF);
    }
  });

  it('takes as the body of a PATCH only what patchOf made (EAX-07, D24)', () => {
    // Never called: the directives are the test, checked by `npm run typecheck`.
    const handWritten = (api: Endpoints) => [
      // @ts-expect-error A body written by hand is not a ChangedFields: build it with patchOf.
      api.patchDisplay(DISPLAY, { name: 'Foyer' }),
      // @ts-expect-error A body written by hand is not a ChangedFields: build it with patchOf.
      api.patchMedia(MEDIA, { folderId: null }),
      // @ts-expect-error A body written by hand is not a ChangedFields: build it with patchOf.
      api.patchTag(TAG, { colour: 'red' }),
      // @ts-expect-error A body written by hand is not a ChangedFields: build it with patchOf.
      api.patchApp({ id: DISPLAY, updatedAt: AT }, { name: 'Lobby clock' }),
      // @ts-expect-error A body written by hand is not a ChangedFields: build it with patchOf.
      api.patchMember(MEMBER, { role: 'viewer' }),
      // @ts-expect-error A body written by hand is not a ChangedFields: build it with patchOf.
      api.renameFolder(FOLDER, { name: 'Menus' }),
      // @ts-expect-error A patch of a field the route does not take is refused too.
      api.patchTag(TAG, changed({ tagIds: [TAG] })),
      // @ts-expect-error A whole set of tags would write over a colleague's: send `tagChanges`.
      api.patchDisplay(DISPLAY, changed({ tagIds: [TAG] })),
      // @ts-expect-error A whole set of tags would write over a colleague's: send `tagChanges`.
      api.patchMedia(MEDIA, changed({ tagIds: [TAG] })),
      // @ts-expect-error Hours name the ones they were edited from: use `patchWorkingHours`.
      api.patchDisplay(DISPLAY, changed({ workingHours: null })),
      // @ts-expect-error A whole set of categories would write over a colleague's: send `categoryChanges`.
      api.patchWayfindingApp(DISPLAY, changed({ categories: [] })),
    ];
    expect(handWritten).toBeTypeOf('function');
  });

  it('takes as the body of any PATCH request only what patchOf made, so a PATCH endpoint added later does too (EAX-07, D24)', () => {
    const path = ROUTES.folder(FOLDER);
    const handBody = { method: 'PATCH', path, body: { name: 'x' } } as const;
    // Never called: the directives are the test, checked by `npm run typecheck`.
    const handWritten = (client: ApiClient) => [
      // @ts-expect-error A PATCH body written by hand is not a ChangedFields: take one from the caller.
      client.request(handBody, z.unknown()),
      // @ts-expect-error A PATCH body written by hand is not a ChangedFields: take one from the caller.
      client.requestNoContent(handBody),
      // @ts-expect-error A PATCH has a body: what patchOf found to have changed.
      client.requestNoContent({ method: 'PATCH', path }),
      // Another method takes any body, as before; a PATCH takes what patchOf made.
      client.requestNoContent({ method: 'PUT', path, body: { name: 'x' } }),
      client.requestNoContent({ method: 'PATCH', path, body: changed({ name: 'x' }) }),
    ];
    expect(handWritten).toBeTypeOf('function');
  });

  it('sends each delete with DELETE and the CSRF token, and accepts an empty 204', async () => {
    const cases: [string, (api: Endpoints) => Promise<void>][] = [
      [ROUTES.display(DISPLAY), (api) => api.deleteDisplay(DISPLAY)],
      [ROUTES.mediaItem(MEDIA), (api) => api.deleteMedia(MEDIA)],
      [ROUTES.tag(TAG), (api) => api.deleteTag(TAG)],
      [ROUTES.folder(FOLDER), (api) => api.deleteFolder(FOLDER)],
      [ROUTES.app(clock.id), (api) => api.deleteApp(clock.id)],
      [ROUTES.playlist(PLAYLIST), (api) => api.deletePlaylist(PLAYLIST)],
      [ROUTES.schedule(SCHEDULE), (api) => api.deleteSchedule(SCHEDULE)],
      [ROUTES.layout(LAYOUT), (api) => api.deleteLayout(LAYOUT)],
      [ROUTES.alertRecipient(RECIPIENT), (api) => api.removeAlertRecipient(RECIPIENT)],
    ];
    for (const [path, call] of cases) {
      const { api, calls } = await harness(null, 204);
      await expect(call(api), path).resolves.toBeUndefined();
      expect(calls).toHaveLength(1);
      expect(calls[0]?.method).toBe('DELETE');
      expect(calls[0]?.path).toBe(path);
      expect(calls[0]?.body).toBeUndefined();
      expect(calls[0]?.headers[HEADERS.csrf]).toBe(CSRF);
    }
  });

  it('cancels an invite with POST and the CSRF token, and accepts an empty 204', async () => {
    const { api, calls } = await harness(null, 204);
    await expect(api.cancelInvite(INVITE)).resolves.toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.path).toBe(ROUTES.inviteCancel(INVITE));
    expect(calls[0]?.body).toBeUndefined();
    expect(calls[0]?.headers[HEADERS.csrf]).toBe(CSRF);
  });

  it('posts the alert confirmation token without the CSRF token', async () => {
    const { api, calls } = await harness(null, 204);
    await expect(api.confirmAlertRecipient('t'.repeat(43))).resolves.toBeUndefined();
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.path).toBe(ROUTES.alertRecipientConfirm);
    expect(calls[0]?.body).toEqual({ token: 't'.repeat(43) });
    expect(calls[0]?.headers[HEADERS.csrf]).toBeUndefined();
  });

  it('posts the licence contact confirmation token in the body, without the CSRF token', async () => {
    const { api, calls } = await harness(null, 204);
    await expect(api.confirmLicenceContact('t'.repeat(43))).resolves.toBeUndefined();
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.path).toBe(ROUTES.licenceContactConfirm);
    expect(calls[0]?.body).toEqual({ token: 't'.repeat(43) });
    expect(calls[0]?.headers[HEADERS.csrf]).toBeUndefined();
  });

  it('reports the last-Owner refusal with its own code', async () => {
    const { api } = await harness(
      {
        error: {
          code: 'last_owner',
          message: 'An organisation always keeps at least one Owner.',
        },
      },
      409,
    );
    const error = await rejection(api.patchMember(MEMBER, changed({ role: 'viewer' as const })));
    expect(error.status).toBe(409);
    expect(error.code).toBe('last_owner');
  });

  it('reports the refusal of a delete with the API code', async () => {
    const { api } = await harness(
      {
        error: {
          code: 'playlist_in_use',
          message: 'This playlist is assigned to a display.',
          details: [{ path: 'display', message: 'Reception' }],
        },
      },
      409,
    );
    const error = await rejection(api.deletePlaylist(PLAYLIST));
    expect(error.status).toBe(409);
    expect(error.code).toBe('playlist_in_use');
    expect(error.fromApi).toBe(true);
    expect(error.details).toEqual([{ path: 'display', message: 'Reception' }]);
  });

  it('pushes the chosen displays under the given Idempotency-Key', async () => {
    const { api, last, calls } = await harness(pushResponse);
    const ids: readonly string[] = Object.freeze([DISPLAY, OTHER_DISPLAY]);
    const contents = ids.map(
      (displayId) => ({ displayId, kind: 'playlist', id: PLAYLIST }) as const,
    );
    expect(await api.push(ids, ATTEMPT_ID, contents)).toEqual(pushResponse);
    expect(calls).toHaveLength(1);
    expect(last().method).toBe('POST');
    expect(last().path).toBe(ROUTES.push);
    expect(last().body).toEqual({ displayIds: [DISPLAY, OTHER_DISPLAY], contents });
    expect(last().headers[HEADERS.idempotencyKey]).toBe(ATTEMPT_ID);
    expect(last().headers[HEADERS.csrf]).toBe(CSRF);
    // The plan is a read at the same path: no key, no token.
    const plan = await harness(pushPlan);
    await plan.api.getPushPlan();
    expect(plan.last().method).toBe('GET');
    expect(plan.last().headers[HEADERS.idempotencyKey]).toBeUndefined();
  });

  it('still publishes one playlist to one display under its key', async () => {
    const answer = {
      publicationId: PUBLICATION,
      displayId: DISPLAY,
      playlistId: PLAYLIST,
      createdAt: AT,
      replayed: false,
      manifest: {
        schemaVersion: 1,
        publicationId: PUBLICATION,
        displayId: DISPLAY,
        createdAt: AT,
        canvas: { width: 1920, height: 1080 },
        contentRect: null,
        muted: true,
        assets: [
          {
            assetId: MEDIA,
            mediaType: 'image/png',
            kind: 'image',
            bytes: 1234,
            sha256: 'ab'.repeat(32),
            durationMs: 8000,
            fit: 'contain',
            width: 640,
            height: 360,
          },
        ],
      },
    };
    const { api, last } = await harness(answer, 201);
    expect((await api.publish(PLAYLIST, DISPLAY, ATTEMPT_ID)).publicationId).toBe(PUBLICATION);
    expect(last().path).toBe(ROUTES.playlistPublish(PLAYLIST));
    expect(last().body).toEqual({ displayId: DISPLAY });
    expect(last().headers[HEADERS.idempotencyKey]).toBe(ATTEMPT_ID);
  });
});

describe('endpoints: answers the portal must not trust', () => {
  it('refuses an answer with a missing field, an unknown field or a broken rule', async () => {
    const { usageCount: _usageCount, ...mediaWithoutUsage } = media;
    const cases: [string, unknown, (api: Endpoints) => Promise<unknown>][] = [
      ['media without usageCount', mediaWithoutUsage, (api) => api.getMedia(MEDIA)],
      [
        'media with an empty name',
        { ...media, name: '' },
        (api) => api.patchMedia(MEDIA, changed({ name: null })),
      ],
      [
        'a display with an extra field',
        { ...display, online: true },
        (api) => api.getDisplay(DISPLAY),
      ],
      [
        'a display without assignedPlaylist',
        { ...display, assignedPlaylist: undefined },
        (api) => api.patchDisplay(DISPLAY, changed({ assignedPlaylistId: null })),
      ],
      [
        'a display without assignedSchedule',
        { ...display, assignedSchedule: undefined },
        (api) => api.getDisplay(DISPLAY),
      ],
      [
        'a display without assignedLayout',
        { ...display, assignedLayout: undefined },
        (api) => api.getDisplay(DISPLAY),
      ],
      [
        'a display whose layout has no main playlist',
        {
          ...display,
          assignedPlaylist: null,
          assignedLayout: { id: LAYOUT, name: 'Menu with band' },
        },
        (api) => api.getDisplay(DISPLAY),
      ],
      [
        'a layout with one zone',
        { ...layout, zones: layout.zones.slice(0, 1) },
        (api) => api.getLayout(LAYOUT),
      ],
      [
        'a layout list row without its screen count',
        { items: [{ ...layout, assignedDisplayCount: undefined }] },
        (api) => api.listLayouts(),
      ],
      [
        'a schedule whose event ends at 00:00',
        {
          ...schedule,
          events: [{ ...schedule.events[0], end: '00:00' }],
        },
        (api) => api.getSchedule(SCHEDULE),
      ],
      [
        'a schedule list row with its events',
        { items: [{ ...scheduleSummary, events: [] }] },
        (api) => api.listSchedules(),
      ],
      [
        'a push plan row without schedule',
        {
          items: [{ ...pushPlan.items[0], schedule: undefined }],
          pendingCount: 1,
        },
        (api) => api.getPushPlan(),
      ],
      [
        'a push plan row without layout',
        {
          items: [{ ...pushPlan.items[0], layout: undefined }],
          pendingCount: 1,
        },
        (api) => api.getPushPlan(),
      ],
      [
        'a push plan row with both a schedule and a layout',
        {
          items: [{ ...pushPlan.items[0], layout: { id: LAYOUT, name: 'Menu with band' } }],
          pendingCount: 1,
        },
        (api) => api.getPushPlan(),
      ],
      ['a status list that is a bare array', [status], (api) => api.listDisplayStatuses()],
      [
        'a tag with an unknown colour',
        { ...tag, colour: 'magenta' },
        (api) => api.patchTag(TAG, changed({ colour: 'red' as const })),
      ],
      [
        'a tag list with an extra field',
        { items: [tag], total: 1 },
        (api) => api.listTags('media'),
      ],
      ['a folder without itemCount', { id: FOLDER, name: 'Posters' }, (api) => api.listFolders()],
      [
        'a playlist summary without the stage A fields',
        { items: [{ id: PLAYLIST, name: 'Loop', itemCount: 1, createdAt: AT, updatedAt: AT }] },
        (api) => api.listPlaylists(),
      ],
      [
        'a push plan whose pending count does not match its rows',
        { ...pushPlan, pendingCount: 2 },
        (api) => api.getPushPlan(),
      ],
      [
        'a push plan row that is blocked without a reason',
        {
          items: [{ ...pushPlan.items[1], issues: [] }],
          pendingCount: 0,
        },
        (api) => api.getPushPlan(),
      ],
      [
        'a push result that says published without a publication',
        {
          results: [{ displayId: DISPLAY, outcome: 'published', publicationId: null, issues: [] }],
        },
        (api) =>
          api.push([DISPLAY], ATTEMPT_ID, [{ displayId: DISPLAY, kind: 'playlist', id: PLAYLIST }]),
      ],
      [
        'a push result with an unknown outcome',
        { results: [{ displayId: DISPLAY, outcome: 'queued', publicationId: null, issues: [] }] },
        (api) =>
          api.push([DISPLAY], ATTEMPT_ID, [{ displayId: DISPLAY, kind: 'playlist', id: PLAYLIST }]),
      ],
      [
        'an overview with a summary it does not know',
        {
          ...overview,
          displays: {
            ...overview.displays,
            bySummary: { ...overview.displays.bySummary, online: 2 },
          },
        },
        (api) => api.getOverview(),
      ],
      [
        'an overview without the pending count',
        { ...overview, pendingPushCount: undefined },
        (api) => api.getOverview(),
      ],
      [
        'a media usage answer with a bare id',
        { playlists: [PLAYLIST], displays: [] },
        (api) => api.getMediaUsage(MEDIA),
      ],
      // Members never carry an e-mail address (D3).
      [
        'a member with an e-mail address',
        { items: [{ ...memberDto, email: 'dana@example.com' }] },
        (api) => api.listMembers(),
      ],
      [
        'a changed member with an e-mail address',
        {
          member: { ...memberDto, email: 'dana@example.com' },
          sessionsEnded: 0,
          invitesCancelled: 0,
        },
        (api) => api.removeMember(MEMBER),
      ],
      [
        'a member with the old operator role',
        { items: [{ ...memberDto, role: 'operator' }] },
        (api) => api.listMembers(),
      ],
      [
        'a member name with a role',
        { items: [{ ...memberName, role: 'editor' }] },
        (api) => api.listMemberNames(),
      ],
      [
        'an invite for an Owner',
        { items: [{ ...invite, role: 'owner' }] },
        (api) => api.listInvites(),
      ],
      ['a sign-out answer without a count', {}, (api) => api.signOutMember(MEMBER)],
    ];
    for (const [what, body, call] of cases) {
      const { api } = await harness(body);
      const error = await rejection(call(api));
      expect(error.code, what).toBe('invalid_response');
      expect(error.fromApi, what).toBe(false);
    }
  });

  it('percent-encodes an id it is given, so it cannot change the path', async () => {
    const { api, last } = await harness(null, 204);
    await api.deleteTag('../playlists/x?y=1');
    expect(last().path).toBe(`${ROUTES.tags}/..%2Fplaylists%2Fx%3Fy%3D1`);
    await api.cancelInvite('../members/x');
    expect(last().path).toBe('/api/invites/..%2Fmembers%2Fx/cancel');
    const people = await harness({ sessionsEnded: 0 });
    await people.api.signOutMember('../invites');
    expect(people.last().path).toBe('/api/members/..%2Finvites/sign-out');
  });
});

describe('endpoints: emergency messages (CMS-14, the routes of build step 3)', () => {
  const request: EmergencyTriggerRequest = {
    severity: 'warning',
    content: { type: 'text', heading: 'Lift closed', body: '' },
    durationMinutes: 60,
    target: { scope: 'screens', displayIds: [DISPLAY] },
  };

  it('reads the list and one message with GET at their paths', async () => {
    const answer = list();
    const reads = await harness(answer);
    expect(await reads.api.listEmergencyMessages()).toEqual(answer);
    expect(reads.last().path).toBe('/api/emergency-messages');
    expect(reads.last().method).toBe('GET');
    const one = await harness(detail());
    expect(await one.api.getEmergencyMessage(MESSAGE_ID)).toEqual(detail());
    expect(one.last().path).toBe(`/api/emergency-messages/${MESSAGE_ID}`);
  });

  it('sends a message with POST, the CSRF token and the Idempotency-Key it is given', async () => {
    const { api, last } = await harness(detail(), 201);
    expect(await api.triggerEmergency(request, ATTEMPT_ID)).toEqual(detail());
    expect(last().method).toBe('POST');
    expect(last().path).toBe(ROUTES.emergencyMessages);
    expect(last().body).toEqual(request);
    expect(last().headers[HEADERS.idempotencyKey]).toBe(ATTEMPT_ID);
    expect(last().headers[HEADERS.csrf]).toBe(CSRF);
  });

  it('clears with POST at the clear path and no body', async () => {
    const { api, last } = await harness(detail());
    await api.clearEmergency(MESSAGE_ID);
    expect(last().method).toBe('POST');
    expect(last().path).toBe(`/api/emergency-messages/${MESSAGE_ID}/clear`);
    expect(last().body).toBeUndefined();
    expect(last().headers[HEADERS.csrf]).toBe(CSRF);
  });

  it('refuses a detail whose rows disagree with its counts', async () => {
    const good = detail();
    const { api } = await harness({ ...good, message: { ...good.message, showingCount: 3 } });
    const error = await rejection(api.getEmergencyMessage(MESSAGE_ID));
    expect(error.code).toBe('invalid_response');
  });
});

describe('endpoints: closures of a wayfinding map (step 5.2)', () => {
  const closure = wayfindingClosure(1);
  const { mapId } = closure;

  it('lists with GET, adds with POST under the map, ends with POST under the closure', async () => {
    const answer = { items: [closure], startRefs: ['kiosk'] };
    const listed = await harness(answer);
    expect(await listed.api.listWayfindingClosures(mapId)).toEqual(answer);
    expect(listed.last().method).toBe('GET');
    expect(listed.last().path).toBe(`/api/wayfinding/maps/${mapId}/closures`);

    const body = {
      versionId: ID(4),
      pathRefs: ['west'],
      connectorRefs: [],
      reason: 'works' as const,
      startsAt: null,
      endsAt: closure.endsAt,
      confirmsCutOff: false,
    };
    const added = await harness(closure, 201);
    expect(await added.api.createWayfindingClosure(mapId, body)).toEqual(closure);
    expect(added.last().method).toBe('POST');
    expect(added.last().path).toBe(`/api/wayfinding/maps/${mapId}/closures`);
    expect(added.last().body).toEqual(body);
    expect(added.last().headers[HEADERS.csrf]).toBe(CSRF);

    const ended = await harness(closure);
    await ended.api.clearWayfindingClosure(closure.id);
    expect(ended.last().method).toBe('POST');
    expect(ended.last().path).toBe(`/api/wayfinding/closures/${closure.id}/clear`);
  });
});

describe('endpoints: Wayfinding apps (CMS-117, step 3.4)', () => {
  const made = wayfindingApp(6);

  it('lists the apps with GET at /api/wayfinding/apps', async () => {
    const { api, last } = await harness({ items: [made] });
    expect(await api.listWayfindingApps()).toEqual([made]);
    expect(last().method).toBe('GET');
    expect(last().path).toBe('/api/wayfinding/apps');
  });

  it('adds one with POST, edits one with PATCH of the changed fields, deletes one with DELETE', async () => {
    const body = {
      name: made.name,
      mapId: made.mapId,
      hereRef: made.hereRef,
      facingDegrees: made.facingDegrees,
      categories: [],
      linkId: null,
    };
    const added = await harness(made, 201);
    expect(await added.api.createWayfindingApp(body)).toEqual(made);
    expect(added.last().method).toBe('POST');
    expect(added.last().path).toBe('/api/wayfinding/apps');
    expect(added.last().body).toEqual(body);
    expect(added.last().headers[HEADERS.csrf]).toBe(CSRF);

    const edited = await harness({ ...made, facingDegrees: 180 });
    await edited.api.patchWayfindingApp(made.id, changed({ facingDegrees: 180 }));
    expect(edited.last().method).toBe('PATCH');
    expect(edited.last().path).toBe(`/api/wayfinding/apps/${made.id}`);
    expect(edited.last().body).toEqual({ facingDegrees: 180 });

    const deleted = await harness(null, 204);
    await expect(deleted.api.deleteWayfindingApp(made.id)).resolves.toBeUndefined();
    expect(deleted.last().method).toBe('DELETE');
    expect(deleted.last().path).toBe(`/api/wayfinding/apps/${made.id}`);
  });

  it('sends a version with how many the page saw, and without the count for a plain import', async () => {
    const checked = checkForEditing(inventedMap()).checked;
    const { api, last } = await harness(wayfindingVersion(3), 201);
    await api.importWayfindingVersion(made.mapId, checked, 2);
    expect(last().method).toBe('POST');
    expect(last().path).toBe(`/api/wayfinding/maps/${made.mapId}/versions?versionsSeen=2`);
    expect(last().body).toEqual(checked.map);
    await api.importWayfindingVersion(made.mapId, checked);
    expect(last().path).toBe(`/api/wayfinding/maps/${made.mapId}/versions`);
  });

  it('requests the same link opens dates for the table and the CSV, refusing extra fields', async () => {
    const range = { from: '2026-10-01', to: '2026-12-31' };
    const row = { day: range.to, linkId: ID(2), label: 'West gate', opens: 3 };
    const { api, last } = await harness({ rows: [row] });
    const path = `/api/wayfinding/maps/${made.mapId}/link-opens`;
    const query = '?from=2026-10-01&to=2026-12-31';
    expect(await api.getWayfindingLinkOpens(made.mapId, range)).toEqual({ rows: [row] });
    expect(last()).toMatchObject({ method: 'GET', path: path + query });
    expect(await api.getWayfindingLinkOpensExport(made.mapId, range)).toBeInstanceOf(Blob);
    expect(last()).toMatchObject({ method: 'GET', path: path + '/export' + query });
    const extra = await harness({ rows: [{ ...row, token: 'unwanted' }] });
    await expect(extra.api.getWayfindingLinkOpens(made.mapId, range)).rejects.toThrow();
  });

  it('reads the screens that show a map with GET at /api/wayfinding/maps/:id/screens', async () => {
    const answer = {
      current: 1,
      older: 2,
      olderScreens: [{ id: made.id, name: 'Foyer screen' }],
      screens: ['Entry screen', 'Foyer screen', 'Hall screen'],
    };
    const { api, last } = await harness(answer);
    expect(await api.getWayfindingMapScreens(made.mapId)).toEqual(answer);
    expect(last().method).toBe('GET');
    expect(last().path).toBe(`/api/wayfinding/maps/${made.mapId}/screens`);
  });

  it('refuses an answer that names more screens than the contract lists', async () => {
    const screens = Array.from({ length: 6 }, (_, n) => ({ id: ID(n + 1), name: `Screen ${n}` }));
    const { api } = await harness({ current: 0, older: 6, olderScreens: screens, screens: [] });
    await expect(api.getWayfindingMapScreens(made.mapId)).rejects.toThrow();
  });
});

describe('endpoints: a new version of a wayfinding map (CMS-155)', () => {
  const made = wayfindingVersion(7);
  const check = checkWayfindingMapV2(inventedMap());
  if (!check.ok) throw new Error('the invented map passes the checker');

  it('posts the document alone, and names the versions seen only when a page gives them', async () => {
    const first = await harness(made);
    expect(await first.api.importWayfindingVersion(made.mapId, check.checked)).toEqual(made);
    expect(first.last().method).toBe('POST');
    expect(first.last().path).toBe(`/api/wayfinding/maps/${made.mapId}/versions`);
    const second = await harness(made);
    await second.api.importWayfindingVersion(made.mapId, check.checked, 0);
    expect(second.last().path).toBe(`/api/wayfinding/maps/${made.mapId}/versions?versionsSeen=0`);
  });
});

describe('endpoints: web pages (CMS-18, the routes step 7 assumes of step 3)', () => {
  const page = webPage(5);

  it('lists the web pages with GET at /api/web-pages', async () => {
    const { api, last } = await harness({ items: [page] });
    expect(await api.listWebPages()).toEqual([page]);
    expect(last().method).toBe('GET');
    expect(last().path).toBe('/api/web-pages');
  });

  it('adds one with POST, edits one with PATCH of the changed fields, deletes one with DELETE', async () => {
    const body = {
      name: page.name,
      url: page.url,
      pageWidthPx: page.pageWidthPx,
      fallbackMediaId: null,
    };
    const added = await harness(page, 201);
    expect(await added.api.createWebPage(body)).toEqual(page);
    expect(added.last().method).toBe('POST');
    expect(added.last().path).toBe('/api/web-pages');
    expect(added.last().body).toEqual(body);
    expect(added.last().headers[HEADERS.csrf]).toBe(CSRF);

    const edited = await harness({ ...page, pageWidthPx: 1280 });
    await edited.api.patchWebPage(page.id, changed({ pageWidthPx: 1280 }));
    expect(edited.last().method).toBe('PATCH');
    expect(edited.last().path).toBe(`/api/web-pages/${page.id}`);
    expect(edited.last().body).toEqual({ pageWidthPx: 1280 });

    const deleted = await harness(null, 204);
    await expect(deleted.api.deleteWebPage(page.id)).resolves.toBeUndefined();
    expect(deleted.last().method).toBe('DELETE');
    expect(deleted.last().path).toBe(`/api/web-pages/${page.id}`);
  });

  it('refuses a web page whose stored address is not public https, or not in its canonical spelling', async () => {
    for (const url of [
      'http://intranet/',
      'javascript:alert(1)',
      'https://Page-5.example.org/',
      'https://page-5.example.org',
      'https://page-5.example.org:443/',
    ]) {
      const { api } = await harness({ items: [{ ...page, url }] });
      await expect(api.listWebPages(), url).rejects.toThrow();
    }
    // The canonical spelling of the same address reads.
    const { api } = await harness({ items: [page] });
    await expect(api.listWebPages()).resolves.toEqual([page]);
  });

  it('refuses a summary whose kinds repeat or come out of order', async () => {
    for (const kinds of [
      ['web', 'app'],
      ['web', 'web'],
    ]) {
      const { api } = await harness({ items: [{ ...summary, kinds }] });
      await expect(api.listPlaylists(), kinds.join()).rejects.toThrow();
    }
  });

  it('reads a playlist item that shows a web page, and sends it back as an app item', async () => {
    const item = { id: ID_ITEM, position: 1, appId: page.id, durationMs: 60_000, webPage: page };
    const answer = { ...playlist, items: [...playlist.items, item] };
    const { api } = await harness(answer);
    expect(await api.getPlaylist(PLAYLIST)).toEqual(answer);
  });

  it('takes `wayfinding` out of a summary’s kinds into holdsWayfinding', async () => {
    const { api } = await harness({
      items: [{ ...summary, kinds: ['image', 'wayfinding'] }],
    });
    expect(await api.listPlaylists()).toEqual([
      { ...summary, kinds: ['image'], holdsWebPage: false, holdsWayfinding: true },
    ]);
  });

  it('takes `web` out of a summary’s kinds into holdsWebPage', async () => {
    const { api } = await harness({ items: [{ ...summary, kinds: ['image', 'app', 'web'] }] });
    expect(await api.listPlaylists()).toEqual([
      { ...summary, kinds: ['image', 'app'], holdsWebPage: true, holdsWayfinding: false },
    ]);
  });
});
