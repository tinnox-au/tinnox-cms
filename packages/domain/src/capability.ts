import type { CapabilityProfile } from '@tinnox/contracts';
import type { PublicationDraft, PublishIssue } from './types.ts';

function megabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Why the playlists of a schedule or a layout are refused together: their item total is over the
 * route's limit. `atLeast`: the total is a lower bound (`PlanPlaylist`), and the sentence says so.
 */
export function contentTotalMessage(
  owner: 'schedule' | 'layout',
  total: number,
  route: string,
  max: number,
  atLeast = false,
): string {
  return `The playlists of this ${owner} hold ${atLeast ? 'at least ' : ''}${total} items in total; ${route} supports up to ${max} (${DOCUMENT_COUNTS_PER_PAGE}).`;
}

/** Said with every item count over a route's limit (CMS-17 section 6). */
export const DOCUMENT_COUNTS_PER_PAGE = 'a document counts once per page';

// shortcut: a layout may put video in every zone (up to 8 <video> elements while items swap); add CapabilityProfile.maxVideoRegions if Pi-class players lag (AV4:56).
/**
 * How many content regions a draft needs: one per zone of a layout, else one. With a schedule
 * that names layouts, the zones of its largest: one scene is on the screen at a time.
 */
export function regionCount(draft: PublicationDraft): number {
  const scheduled = draft.schedule?.layouts?.map((layout) => layout.zones.length) ?? [];
  return Math.max(draft.zones?.length ?? 1, ...scheduled);
}

/**
 * Compares a publication draft with a route's capability profile.
 * Returns human-readable rejection reasons; an empty array means the route can show it.
 * Pure data comparison: no route-specific code.
 */
export function checkCapabilities(
  draft: PublicationDraft,
  profile: CapabilityProfile,
): PublishIssue[] {
  const issues: PublishIssue[] = [];
  const route = profile.label;

  if (regionCount(draft) > profile.maxRegions) {
    issues.push({
      index: null,
      code: 'multiple_regions_unsupported',
      message: `${route} can show ${profile.maxRegions} content region(s); this publication needs ${regionCount(draft)}.`,
    });
  }
  if (draft.audio && !profile.audio) {
    issues.push({
      index: null,
      code: 'audio_unsupported',
      message: `${route} plays video muted; audio is not available.`,
    });
  }
  if (
    draft.canvas.width > profile.maxCanvas.width ||
    draft.canvas.height > profile.maxCanvas.height
  ) {
    issues.push({
      index: null,
      code: 'canvas_too_large',
      message: `The screen canvas is ${draft.canvas.width}x${draft.canvas.height}; ${route} supports up to ${profile.maxCanvas.width}x${profile.maxCanvas.height}.`,
    });
  }
  if (draft.contentRect !== null && !profile.supportsContentRect) {
    issues.push({
      index: null,
      code: 'content_rect_unsupported',
      message: `${route} cannot place content in a sub-rectangle of the output frame. Remove the content rectangle from the screen.`,
    });
  }
  // shortcut: every route is the browser route, which plays schedules; add schedules to CapabilityProfile when a route that cannot evaluate them ships.
  if (draft.items.length > profile.maxItems) {
    issues.push({
      index: null,
      code: 'too_many_items',
      message:
        draft.zones !== null
          ? contentTotalMessage('layout', draft.items.length, route, profile.maxItems)
          : draft.schedule !== null
            ? contentTotalMessage('schedule', draft.items.length, route, profile.maxItems)
            : `The playlist has ${draft.items.length} items; ${route} supports up to ${profile.maxItems} (${DOCUMENT_COUNTS_PER_PAGE}).`,
    });
  }

  draft.items.forEach((item, entry) => {
    // shortcut: every route is the browser route, which draws apps; add apps to CapabilityProfile when a route that cannot draw them ships.
    if (item.kind === 'app') return;
    if (item.kind === 'wayfinding') {
      // A route without maps refuses one by construction, as a route without web pages refuses a
      // web item. The organisation's switch is the playlist rule's. The map is no media file: it
      // has no type, fit or pixel size for the route to judge, and its size has its own limit.
      if (!profile.wayfinding) {
        const at = draft.positions?.[entry] ?? entry;
        issues.push({
          index: at,
          code: 'wayfinding_not_enabled',
          message: `Item ${at + 1} is a Wayfinding app, which ${route} cannot show.`,
        });
      }
      return;
    }
    if (item.kind === 'web') {
      // A route without web pages refuses a web item by construction (CMS-18 section 3.6). The
      // switches are the playlist rule's, and the one-zone rule is planLayoutPublication's.
      const at = draft.positions?.[entry] ?? entry;
      if (!profile.webPages) {
        issues.push({
          index: at,
          code: 'web_pages_not_enabled',
          message: `Item ${at + 1} is a web page, which ${route} cannot show.`,
        });
        return;
      }
      // Its fallback image is a file the player downloads, judged as an image item's is.
      const fallback = item.fallback;
      if (fallback === null) return;
      if (!profile.mediaTypes.includes(fallback.mediaType)) {
        issues.push({
          index: at,
          code: 'unsupported_media_type',
          message: `Item ${at + 1} is a web page whose fallback image is ${fallback.mediaType}, which ${route} cannot show. Supported types: ${profile.mediaTypes.join(', ')}.`,
        });
      }
      if (!profile.fitModes.includes(fallback.fit)) {
        issues.push({
          index: at,
          code: 'unsupported_fit',
          message: `Item ${at + 1} is a web page whose fallback image uses the fit mode "${fallback.fit}", which ${route} does not support.`,
        });
      }
      if (fallback.bytes > profile.maxAssetBytes) {
        issues.push({
          index: at,
          code: 'asset_too_large',
          message: `Item ${at + 1} is a web page whose fallback image is ${megabytes(fallback.bytes)}; ${route} accepts files up to ${megabytes(profile.maxAssetBytes)}.`,
        });
      }
      return;
    }
    // A document's pages are entries of their own; the issue names the playlist item.
    const index = draft.positions?.[entry] ?? entry;
    const n = index + 1;
    if (!profile.mediaTypes.includes(item.mediaType)) {
      issues.push({
        index,
        code: 'unsupported_media_type',
        message: `Item ${n} is ${item.mediaType}, which ${route} cannot show. Supported types: ${profile.mediaTypes.join(', ')}.`,
      });
      return;
    }
    if (item.kind === 'video') {
      if (item.codec === null || !profile.videoCodecs.includes(item.codec.toLowerCase())) {
        issues.push({
          index,
          code: 'unsupported_codec',
          message: `Item ${n} uses the video codec ${item.codec ?? 'unknown'}, which ${route} cannot play. Supported codecs: ${profile.videoCodecs.join(', ') || 'none'}.`,
        });
      }
      if (item.width > profile.maxVideoWidthPx || item.height > profile.maxVideoHeightPx) {
        issues.push({
          index,
          code: 'video_resolution_too_large',
          message: `Item ${n} is a ${item.width}x${item.height} video; ${route} supports up to ${profile.maxVideoWidthPx}x${profile.maxVideoHeightPx}.`,
        });
      }
    }
    if (!profile.fitModes.includes(item.fit)) {
      issues.push({
        index,
        code: 'unsupported_fit',
        message: `Item ${n} uses the fit mode "${item.fit}", which ${route} does not support.`,
      });
    }
    if (item.bytes > profile.maxAssetBytes) {
      issues.push({
        index,
        code: 'asset_too_large',
        message: `Item ${n} is ${megabytes(item.bytes)}; ${route} accepts files up to ${megabytes(profile.maxAssetBytes)}.`,
      });
    }
  });

  // A document's pages share their item's position: one issue per item and code, not per page.
  if (draft.positions === undefined) return issues;
  const seen = new Set<string>();
  return issues.filter((issue) => {
    if (issue.index === null) return true;
    const key = `${issue.index}:${issue.code}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
