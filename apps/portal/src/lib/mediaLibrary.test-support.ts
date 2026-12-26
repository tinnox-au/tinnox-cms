import type { AppDto, MediaDto, WayfindingAppDto, WebPageDto } from '@tinnox/contracts';

/** A UUID made of one repeated digit, valid for the contracts' id schemas. */
export const ID = (n: number): string => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;

const T = '2026-11-14T03:00:00.000Z';

/** A ready media item; `change` overrides any field. */
export function media(
  n: number,
  kind: 'image' | 'video',
  change: Partial<MediaDto> = {},
): MediaDto {
  const name = `file-${n}.${kind === 'image' ? 'png' : 'mp4'}`;
  return {
    id: ID(n),
    kind,
    status: 'ready',
    name,
    originalName: name,
    description: null,
    defaultDurationMs: null,
    availableFrom: null,
    availableUntil: null,
    folderId: null,
    tagIds: [],
    usageCount: 0,
    mimeType: kind === 'image' ? 'image/png' : 'video/mp4',
    bytes: 1000 * n,
    sha256: 'a'.repeat(64),
    width: 1920,
    height: 1080,
    durationMs: kind === 'video' ? 12_500 : null,
    codec: kind === 'video' ? 'h264' : null,
    pageCount: null,
    errorCode: null,
    errorDetail: null,
    createdAt: T,
    updatedAt: T,
    ...change,
  };
}

/** A Clock app; `change` overrides any field. */
export function app(n: number, change: Partial<AppDto> = {}): AppDto {
  return {
    id: ID(n),
    name: `Clock ${n}`,
    description: null,
    content: {
      type: 'clock',
      settings: {
        hourCycle: '12',
        showSeconds: false,
        textColour: '#ffffff',
        backgroundColour: '#000000',
      },
    },
    usageCount: 0,
    createdAt: T,
    updatedAt: T,
    ...change,
  };
}

/** A web page (CMS-18) at `https://page-<n>.example.org/`, 1920 px wide, no fallback. */
export function webPage(n: number, change: Partial<WebPageDto> = {}): WebPageDto {
  return {
    id: ID(n),
    name: `Web page ${n}`,
    description: null,
    url: `https://page-${n}.example.org/`,
    pageWidthPx: 1920,
    fallbackMediaId: null,
    usageCount: 0,
    createdAt: T,
    updatedAt: T,
    ...change,
  };
}

/** A Wayfinding app (CMS-117) on the map `ID(8)`, standing at "entrance", facing east, no link. */
export function wayfindingApp(n: number, change: Partial<WayfindingAppDto> = {}): WayfindingAppDto {
  return {
    id: ID(n),
    name: `Map app ${n}`,
    description: null,
    mapId: ID(8),
    hereRef: 'entrance',
    facingDegrees: 90,
    categories: [],
    linkId: null,
    touch: null,
    usageCount: 0,
    createdAt: T,
    updatedAt: T,
    ...change,
  };
}
