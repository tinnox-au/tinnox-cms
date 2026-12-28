import {
  ABSOLUTE,
  CapabilityProfileSchema,
  DEFAULT_LIMITS,
  HEARTBEAT_SCHEMA_VERSION_V2,
  HEARTBEAT_SCHEMA_VERSION_V3,
  HEARTBEAT_SCHEMA_VERSION_V4,
  HeartbeatV1Schema,
  HeartbeatV2Schema,
  HeartbeatV3Schema,
  HeartbeatV4Schema,
  manifestEtag,
  type CapabilityProfile,
  type Manifest,
} from '@tinnox/contracts';
import { checkCapabilities, type PublicationDraft, type PublishIssue } from '@tinnox/domain';
import type { DeliveryRoute, NormalizeStatusResult } from '../port.ts';

/** The browser player pulls its manifest; nothing is pushed. */
export interface BrowserPreparedPublication {
  readonly kind: 'pull';
  readonly etag: string;
  readonly manifest: Manifest;
}

export interface BrowserRouteOptions {
  /** Largest single asset the route accepts. Defaults to the default upload limit. */
  readonly maxAssetBytes?: number;
  readonly maxItems?: number;
  readonly maxVideoWidthPx?: number;
  readonly maxVideoHeightPx?: number;
}

/** The schema version a body says it is, or undefined for a body that says none itself. */
function saidVersion(report: unknown): unknown {
  return typeof report === 'object' &&
    report !== null &&
    Object.hasOwn(report, 'schemaVersion') &&
    'schemaVersion' in report
    ? report.schemaVersion
    : undefined;
}

/** The report by the schema of the version it says it is (normalizeStatus). */
function parseHeartbeat(report: unknown) {
  switch (saidVersion(report)) {
    case HEARTBEAT_SCHEMA_VERSION_V4:
      return HeartbeatV4Schema.safeParse(report);
    case HEARTBEAT_SCHEMA_VERSION_V3:
      return HeartbeatV3Schema.safeParse(report);
    case HEARTBEAT_SCHEMA_VERSION_V2:
      return HeartbeatV2Schema.safeParse(report);
    default:
      return HeartbeatV1Schema.safeParse(report);
  }
}

/**
 * Browser route, capability profile version 4: JPEG, PNG and MP4 (H.264), muted, up to four
 * regions (the zones of a layout; one without a layout), contain or cover, optional content
 * rectangle, web pages (manifest version 6, CMS-18) and maps (manifest version 7, CMS-117).
 * Version 1 had one full-frame region; version 2 had no web pages; version 3 had no maps.
 * `wayfinding` says what the route carries, not which player build a screen runs: a player from
 * before the release that draws maps reports `manifest_unsupported_version` and keeps its last
 * content. Tested in desktop Chrome only; it says nothing about LED
 * controllers. The device and the Chrome tab share this route, so `webPages` cannot say whether
 * a device's image has the features for them: the player shows the fallback image where it does
 * not (CMS-18 section 3.6).
 */
export function createBrowserRoute(
  options: BrowserRouteOptions = {},
): DeliveryRoute<BrowserPreparedPublication> {
  const profile: CapabilityProfile = Object.freeze(
    CapabilityProfileSchema.parse({
      routeId: 'browser',
      profileVersion: 4,
      label: 'The browser player',
      mediaTypes: ['image/jpeg', 'image/png', 'video/mp4'],
      videoCodecs: ['h264'],
      fitModes: ['contain', 'cover'],
      maxRegions: ABSOLUTE.maxLayoutZones,
      audio: false,
      supportsContentRect: true,
      maxCanvas: { width: ABSOLUTE.maxCanvasSidePx, height: ABSOLUTE.maxCanvasSidePx },
      maxVideoWidthPx: options.maxVideoWidthPx ?? DEFAULT_LIMITS.maxVideoWidthPx,
      maxVideoHeightPx: options.maxVideoHeightPx ?? DEFAULT_LIMITS.maxVideoHeightPx,
      maxAssetBytes: options.maxAssetBytes ?? DEFAULT_LIMITS.maxUploadBytes,
      maxItems: options.maxItems ?? DEFAULT_LIMITS.maxPlaylistItems,
      webPages: true,
      wayfinding: true,
    }),
  );

  return Object.freeze({
    id: 'browser' as const,
    capabilities(): CapabilityProfile {
      return profile;
    },
    validate(draft: PublicationDraft): readonly PublishIssue[] {
      return checkCapabilities(draft, profile);
    },
    prepare(manifest: Manifest): BrowserPreparedPublication {
      return { kind: 'pull', etag: manifestEtag(manifest.publicationId), manifest };
    },
    normalizeStatus(report: unknown): NormalizeStatusResult {
      // Versions 2 to 4 are read only from a body that says it is that version. Everything else, a
      // body with no version or an unknown one included, is read as version 1 and gets the
      // answer it always got: an old player sees no change, not even in the text of a refusal.
      const parsed = parseHeartbeat(report);
      if (!parsed.success) {
        const first = parsed.error.issues[0];
        return {
          ok: false,
          message: first
            ? `${first.path.join('.') || 'report'}: ${first.message}`
            : 'report failed validation',
        };
      }
      return { ok: true, report: parsed.data, evidence: 'player_software' };
    },
  });
}
