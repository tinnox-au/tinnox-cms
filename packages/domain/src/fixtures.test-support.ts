import {
  ABSOLUTE,
  DEFAULT_LIMITS,
  type AppContent,
  type CapabilityProfile,
  type HeartbeatV1,
  type Limits,
} from '@tinnox/contracts';
import { checkCapabilities } from './capability.ts';
import { planLayoutPublication, type LayoutPlanInput } from './layout.ts';
import { planPublication, type PlanPublicationResult } from './manifest.ts';
import { expandedItemCount } from './playlist.ts';
import { planSchedulePublication, type SchedulePlanInput } from './schedule.ts';
import type { PlanPlaylist } from './sources.ts';
import type {
  AppRecord,
  DisplayTarget,
  DraftItem,
  MediaRecord,
  PlaybackOptions,
  PublicationValidator,
  ResolvedWebItem,
  WebPageRecord,
} from './types.ts';

export const limits: Limits = DEFAULT_LIMITS;

/** Playlist options at their defaults, which keep a publication at manifest v1. */
export const playback: PlaybackOptions = { transition: 'cut', shuffle: false };

export const ID = {
  display: '11111111-1111-4111-8111-111111111111',
  otherDisplay: '11111111-1111-4111-8111-222222222222',
  jpeg: '22222222-2222-4222-8222-000000000001',
  png: '22222222-2222-4222-8222-000000000002',
  video: '22222222-2222-4222-8222-000000000003',
  processing: '22222222-2222-4222-8222-000000000004',
  failed: '22222222-2222-4222-8222-000000000005',
  hevc: '22222222-2222-4222-8222-000000000006',
  fallback: '77777777-7777-4777-8777-000000000001',
  clock: '55555555-5555-4555-8555-000000000001',
  ticker: '55555555-5555-4555-8555-000000000002',
  web: '55555555-5555-4555-8555-000000000003',
  otherWeb: '55555555-5555-4555-8555-000000000004',
  pubA: '33333333-3333-4333-8333-00000000000a',
  pubB: '33333333-3333-4333-8333-00000000000b',
  regA: '44444444-4444-4444-8444-00000000000a',
  regB: '44444444-4444-4444-8444-00000000000b',
  listDefault: '66666666-6666-4666-8666-00000000000a',
  listLunch: '66666666-6666-4666-8666-00000000000b',
  listEvening: '66666666-6666-4666-8666-00000000000c',
  listBand: '66666666-6666-4666-8666-00000000000d',
} as const;

export function display(overrides: Partial<DisplayTarget> = {}): DisplayTarget {
  return {
    id: ID.display,
    canvas: { width: 1920, height: 1080 },
    contentRect: null,
    defaultFit: 'contain',
    route: 'browser',
    rotation: 0,
    workingHours: null,
    timeZone: 'Australia/Melbourne',
    ...overrides,
  };
}

function media(id: string, overrides: Partial<MediaRecord>): MediaRecord {
  return {
    id,
    kind: 'image',
    status: 'ready',
    mimeType: 'image/jpeg',
    bytes: 120_000,
    sha256: id.replace(/-/g, '').padEnd(64, 'a'),
    width: 1600,
    height: 900,
    durationMs: null,
    codec: null,
    availableFrom: null,
    availableUntil: null,
    ...overrides,
  };
}

export function library(): Map<string, MediaRecord> {
  const records = [
    media(ID.jpeg, {}),
    media(ID.png, { mimeType: 'image/png', width: 640, height: 1344, bytes: 300_000 }),
    media(ID.video, {
      kind: 'video',
      mimeType: 'video/mp4',
      codec: 'h264',
      durationMs: 12_500,
      width: 1920,
      height: 1080,
      bytes: 4_000_000,
    }),
    media(ID.processing, {
      status: 'processing',
      mimeType: null,
      bytes: null,
      sha256: null,
      width: null,
      height: null,
    }),
    media(ID.failed, {
      status: 'failed',
      mimeType: null,
      bytes: null,
      sha256: null,
      width: null,
      height: null,
    }),
    media(ID.hevc, {
      kind: 'video',
      mimeType: 'video/mp4',
      codec: 'hevc',
      durationMs: 8_000,
      width: 1920,
      height: 1080,
    }),
  ];
  return new Map(records.map((r) => [r.id, r]));
}

/**
 * A resolved web page item (CMS-18), with its fallback image, as tests put it into a draft
 * themselves; `webPage` is the record the planner resolves into one.
 */
export const webItem: ResolvedWebItem = {
  kind: 'web',
  appId: ID.web,
  url: 'https://dashboard.example.com/board?id=7',
  pageWidthPx: 1920,
  durationMs: 60_000,
  fallback: {
    assetId: ID.fallback,
    mediaType: 'image/png',
    bytes: 2048,
    sha256: 'd'.repeat(64),
    fit: 'contain',
    width: 1920,
    height: 1080,
  },
  availableFrom: null,
  availableUntil: null,
};

export const clockContent: AppContent = {
  type: 'clock',
  settings: {
    hourCycle: '12',
    showSeconds: false,
    textColour: '#ffffff',
    backgroundColour: '#000000',
  },
};

export const tickerContent = {
  type: 'ticker',
  settings: {
    text: 'Doors open at nine',
    speed: 'medium',
    textColour: '#ffffff',
    backgroundColour: '#1d1d1f',
  },
} satisfies AppContent;

/** A directory's content (CMS-142), which needs manifest version 7. */
export const directoryContent: AppContent = {
  type: 'directory',
  settings: {
    title: 'Level 1',
    columns: [
      { kind: 'text', header: 'LVL' },
      { kind: 'text', header: 'Tenant' },
    ],
    rows: [
      ['1', 'Acme Pty Ltd'],
      ['2', 'Brightside Legal'],
    ],
    sort: 'manual',
    textColour: '#ffffff',
    backgroundColour: '#000000',
    titleBarColour: '#000000',
    titleTextColour: '#ffffff',
    headerRowColour: '#222222',
    headerTextColour: '#ffffff',
    rowStripeColour: '#111111',
    rowSlots: 'auto',
    textSize: 'auto',
    pageSeconds: 10,
  },
};

/** The stored address of the fixture web pages: a secret link, which no issue may name. */
export const WEB_URL = 'https://dashboard.example.com/board?share=plain-words-only';
export const OTHER_WEB_URL = 'https://status.example.org/public/board';

/** The fallback image of the fixture web pages: a ready PNG of the library. */
export const fallbackRecord: MediaRecord = media(ID.fallback, {
  mimeType: 'image/png',
  bytes: 2048,
  sha256: 'd'.repeat(64),
  width: 1920,
  height: 1080,
});

/**
 * A web page record as the API loads it (`loadAppRecords`): its address and width, and its
 * fallback image's id and record (`fallback` null: none named; a record: the image as read).
 */
export function webPage(
  id: string,
  fallback: MediaRecord | null = fallbackRecord,
  overrides: Partial<WebPageRecord> = {},
): WebPageRecord {
  return {
    id,
    webPage: true,
    url: id === ID.otherWeb ? OTHER_WEB_URL : WEB_URL,
    pageWidthPx: 1280,
    fallbackMediaId: fallback?.id ?? null,
    fallback,
    ...overrides,
  };
}

/** The fixture apps and the two web pages, the second without a fallback image. */
export function appsWithWeb(): Map<string, AppRecord> {
  return new Map<string, AppRecord>([
    ...apps(),
    [ID.web, webPage(ID.web)],
    [ID.otherWeb, webPage(ID.otherWeb, null)],
  ]);
}

export function apps(): Map<string, AppRecord> {
  const records: AppRecord[] = [
    { id: ID.clock, content: clockContent },
    { id: ID.ticker, content: tickerContent },
  ];
  return new Map(records.map((r) => [r.id, r]));
}

export function heartbeat(overrides: Partial<HeartbeatV1> = {}): HeartbeatV1 {
  return {
    schemaVersion: 1,
    seq: 1,
    sentAt: '2026-11-14T00:00:00.000Z',
    displayId: ID.display,
    downloadedPublicationId: ID.pubA,
    activePublicationId: ID.pubA,
    activeItemIndex: 0,
    playerState: 'playing',
    staging: null,
    errors: [],
    player: { version: 'test', storagePersisted: true, online: true },
    ...overrides,
  };
}

/**
 * A route with the browser player's profile and the given item total and region count. One
 * region by default, so a test double still refuses a layout (`multiple_regions_unsupported`).
 */
export function route(maxItems = 200, maxRegions = 1): PublicationValidator {
  const profile: CapabilityProfile = {
    routeId: 'browser',
    profileVersion: 1,
    label: 'The browser player',
    mediaTypes: ['image/jpeg', 'image/png', 'video/mp4'],
    videoCodecs: ['h264'],
    fitModes: ['contain', 'cover'],
    maxRegions,
    audio: false,
    supportsContentRect: true,
    maxCanvas: { width: 16384, height: 16384 },
    maxVideoWidthPx: 3840,
    maxVideoHeightPx: 2160,
    maxAssetBytes: 200 * 1024 * 1024,
    maxItems,
    webPages: true,
    wayfinding: true,
  };
  return { capabilities: () => profile, validate: (draft) => checkCapabilities(draft, profile) };
}

export const WEEKDAYS: readonly boolean[] = [true, true, true, true, true, false, false];
export const EVERY_DAY: readonly boolean[] = [true, true, true, true, true, true, true];

export interface FixturePlaylist {
  readonly name: string;
  readonly items: readonly DraftItem[];
  /** Defaults to `playback`. */
  readonly playback?: PlaybackOptions;
}

export interface PlanScheduleOptions {
  readonly display?: DisplayTarget;
  readonly mediaById?: ReadonlyMap<string, MediaRecord>;
  readonly appsById?: ReadonlyMap<string, AppRecord>;
  readonly route?: PublicationValidator;
  /** Both web page switches on (CMS-18 section 4.2); off by default, as publishing defaults. */
  readonly webPagesEnabled?: boolean;
  /** Directories switched on (DIRECTORY_APPS_ENABLED, CMS-142); off by default, as publishing. */
  readonly directoryEnabled?: boolean;
  /** A text app's look switched on (MANIFEST_V8_ENABLED, CMS-200); off by default, as publishing. */
  readonly textLookEnabled?: boolean;
  /** Dates on events switched on (MANIFEST_V8_ENABLED, CMS-199); on by default. */
  readonly datesEnabled?: boolean;
  /** Layouts in schedules switched on (MANIFEST_V9_ENABLED, CMS-203); on by default. */
  readonly layoutsEnabled?: boolean;
  /** The layouts a schedule may name, keyed by id: each one's zones as stored. */
  readonly layouts?: Readonly<Record<string, LayoutPlanInput['zones']>>;
}

/** An event of a schedule to plan; one that names no dates is a weekly one. */
export type FixtureEvent = Omit<SchedulePlanInput['events'][number], 'startDate' | 'endDate'> &
  Partial<Pick<SchedulePlanInput['events'][number], 'startDate' | 'endDate'>>;

/**
 * Plans each of the given playlists (keyed by id) as the API does: through `planPublication`
 * for the display; an id that is not in the map no longer exists.
 */
function planPlaylistOf(
  playlists: Readonly<Record<string, FixturePlaylist>>,
  options: PlanScheduleOptions,
  target: PublicationValidator,
): PlanPlaylist {
  return (id) => {
    const playlist = playlists[id];
    if (playlist === undefined) return undefined;
    return {
      name: playlist.name,
      itemCount: expandedItemCount(playlist.items, options.mediaById ?? library()),
      plan: () =>
        planPublication({
          display: options.display ?? display(),
          items: playlist.items,
          mediaById: options.mediaById ?? library(),
          appsById: options.appsById ?? apps(),
          limits,
          playback: playlist.playback ?? playback,
          route: target,
          webPagesEnabled: options.webPagesEnabled === true,
          directoryEnabled: options.directoryEnabled === true,
          textLookEnabled: options.textLookEnabled === true,
        }),
    };
  };
}

/** Plans a schedule over the given playlists (keyed by id) as the API does. */
export function planSchedule(
  playlists: Readonly<Record<string, FixturePlaylist>>,
  schedule: {
    readonly defaultPlaylistId: string | null;
    readonly defaultLayoutId?: string | null;
    readonly events: readonly FixtureEvent[];
  },
  options: PlanScheduleOptions = {},
): PlanPublicationResult {
  const target = options.route ?? route();
  const { canvas, contentRect } = options.display ?? display();
  const { layouts } = options;
  return planSchedulePublication({
    defaultPlaylistId: schedule.defaultPlaylistId,
    defaultLayoutId: schedule.defaultLayoutId ?? null,
    events: schedule.events.map((event) => ({ startDate: null, endDate: null, ...event })),
    datesEnabled: options.datesEnabled ?? true,
    layoutsEnabled: options.layoutsEnabled ?? true,
    ...(layouts === undefined
      ? {}
      : { layouts: { canvas, contentRect, zonesOf: (id: string) => layouts[id] } }),
    planPlaylist: planPlaylistOf(playlists, options, target),
    route: target,
  });
}

/**
 * A main zone and a band along the bottom, `percent` of the height, in basis points: what the
 * portal's one preset writes (same arguments as its `bandZones`).
 */
export function bandZones(
  percent: number,
  mainPlaylistId: string,
  bandPlaylistId: string,
): LayoutPlanInput['zones'] {
  const band = percent * 100;
  return [
    { playlistId: mainPlaylistId, x: 0, y: 0, width: 10_000, height: 10_000 - band },
    { playlistId: bandPlaylistId, x: 0, y: 10_000 - band, width: 10_000, height: band },
  ];
}

/**
 * Plans a layout over the given playlists (keyed by id) on the display (`options.display`) as
 * the API does. The route takes ABSOLUTE.maxLayoutZones regions unless `options.route` is given.
 */
export function planLayout(
  playlists: Readonly<Record<string, FixturePlaylist>>,
  zones: LayoutPlanInput['zones'],
  options: PlanScheduleOptions = {},
): PlanPublicationResult {
  const target = options.route ?? route(200, ABSOLUTE.maxLayoutZones);
  const { canvas, contentRect } = options.display ?? display();
  return planLayoutPublication({
    canvas,
    contentRect,
    zones,
    planPlaylist: planPlaylistOf(playlists, options, target),
    route: target,
  });
}
