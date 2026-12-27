import {
  documentPagePlan,
  MANIFEST_FALLBACK_MEDIA_TYPES,
  ManifestMediaTypeSchema,
  type FitMode,
  type Limits,
  type ManifestWebFallback,
} from '@tinnox/contracts';
import {
  hasTextLookRecord,
  isAppDraftItem,
  isDirectoryRecord,
  isDocumentDraftItem,
  isWayfindingAppRecord,
  isWebPageRecord,
} from './types.ts';
import type {
  AppRecord,
  WebPageRecord,
  DisplayTarget,
  DraftDocumentItem,
  DraftItem,
  MediaRecord,
  PlaybackOptions,
  PublicationDraft,
  PublishIssue,
  ResolvedItem,
  WayfindingAppProblem,
} from './types.ts';

export interface ValidatePlaylistOptions {
  /**
   * 'draft': saving an editable playlist. Media may still be processing.
   * 'publish': every item must be ready and the playlist must not be empty.
   */
  readonly mode: 'draft' | 'publish';
  /**
   * Whether the playlist plays in random order: then it may hold no document, whose pages
   * shuffling would scatter (CMS-17 section 6). `shuffleTurnedOn`: this save turns shuffle on,
   * so the refusal is of the switch, not of the documents.
   */
  readonly shuffle?: boolean;
  readonly shuffleTurnedOn?: boolean;
  /**
   * 'publish' only: whether web pages are switched on for this publication (CMS-18 section 4.2):
   * the environment's switch and the organisation's flag, both on. Absent or false: every web
   * item is refused (`web_pages_not_enabled`).
   */
  readonly webPagesEnabled?: boolean;
  /**
   * 'publish' only: whether directories are switched on for this environment
   * (DIRECTORY_APPS_ENABLED, CMS-142): no released player reads the manifest version a directory
   * needs. Absent or false: every directory item is refused (`directory_not_enabled`).
   */
  readonly directoryEnabled?: boolean;
  /**
   * 'publish' only: whether what needs manifest version 8 is switched on for this environment
   * (MANIFEST_V8_ENABLED, CMS-200). Absent or false: every text app with a size, weight or side
   * of its own is refused (`text_look_not_enabled`).
   */
  readonly textLookEnabled?: boolean;
}

/**
 * A web page's fallback image (CMS-18 sections 2.1 and 4.1) as manifest version 6 carries it:
 * null when the page has none; `missing` when the image it names was not found (deleted, or a
 * page of a document); `not_ready` when it is not a ready JPEG or PNG image with its inspection
 * data. The image is shown with `fit`, the screen's default, as an image item without a fit of
 * its own is.
 */
export function webFallbackOf(
  record: WebPageRecord,
  fit: FitMode,
):
  | { readonly ok: true; readonly fallback: ManifestWebFallback | null }
  | { readonly ok: false; readonly problem: 'missing' | 'not_ready' } {
  if (record.fallbackMediaId === null) return { ok: true, fallback: null };
  const media = record.fallback;
  if (media === null || media.id !== record.fallbackMediaId)
    return { ok: false, problem: 'missing' };
  const mediaType = MANIFEST_FALLBACK_MEDIA_TYPES.find((type) => type === media.mimeType);
  if (
    media.kind !== 'image' ||
    media.status !== 'ready' ||
    mediaType === undefined ||
    media.bytes === null ||
    media.bytes <= 0 ||
    media.sha256 === null ||
    media.width === null ||
    media.height === null
  ) {
    return { ok: false, problem: 'not_ready' };
  }
  return {
    ok: true,
    fallback: {
      assetId: media.id,
      mediaType,
      bytes: media.bytes,
      sha256: media.sha256,
      fit,
      width: media.width,
      height: media.height,
    },
  };
}

/**
 * The issue of a map that cannot be pushed as its Wayfinding app stands. Never names the place,
 * which may be hidden by now, the map or the link.
 */
export function wayfindingIssue(index: number, problem: WayfindingAppProblem): PublishIssue {
  const n = index + 1;
  switch (problem) {
    case 'not_enabled':
      return {
        index,
        code: 'wayfinding_not_enabled',
        message: `Item ${n} is a Wayfinding app, and wayfinding is not switched on for this organisation. Ask TINNOX to turn it on.`,
      };
    case 'map_unavailable':
      return {
        index,
        code: 'wayfinding_map_unavailable',
        message: `Item ${n} is a Wayfinding app whose map was deleted or has nothing published. Publish the map, or choose another map for the Wayfinding app.`,
      };
    case 'place_hidden':
      return {
        index,
        code: 'wayfinding_place_hidden',
        message: `Item ${n} is a Wayfinding app whose "You are here" place is not on the published map. Choose another place for the Wayfinding app.`,
      };
    case 'link_unavailable':
      return {
        index,
        code: 'wayfinding_link_unavailable',
        message: `Item ${n} is a Wayfinding app whose link was revoked or cannot be shown. Choose another link for the Wayfinding app, or none.`,
      };
  }
}

/**
 * Refuses a map with touch on beside a web page, anywhere in one publication (CMS-118;
 * docs/wayfinding-kiosk-design.md section 12.3): a web page in its own window would be in front
 * of the map and take its visitors' touches, and a touch kiosk's image shows none. Every planner
 * asks it of the draft it is about to accept: a playlist's, and the combined one of a schedule
 * or a layout. Names nothing of the map or the page.
 */
export function touchWithWebIssues(items: readonly ResolvedItem[]): PublishIssue[] {
  const touch = items.some((item) => item.kind === 'wayfinding' && item.touch !== undefined);
  if (!touch || !items.some((item) => item.kind === 'web')) return [];
  return [
    {
      index: null,
      code: 'wayfinding_touch_with_web',
      message:
        'A Wayfinding app with touch on cannot be sent to a screen together with a web page. Remove every web page, or switch touch off in the Wayfinding app.',
    },
  ];
}

/** The issue of a web item whose fallback image cannot be published. Never names the address. */
function webFallbackIssue(index: number, problem: 'missing' | 'not_ready'): PublishIssue {
  const n = index + 1;
  return problem === 'missing'
    ? {
        index,
        code: 'media_missing',
        message: `Item ${n} is a web page whose fallback image was deleted. Choose another fallback image for the web page, or none.`,
      }
    : {
        index,
        code: 'media_not_ready',
        message: `Item ${n} is a web page whose fallback image is not a ready JPEG or PNG image. Choose another fallback image for the web page, or none.`,
      };
}

function seconds(ms: number): string {
  return `${ms / 1000} s`;
}

/**
 * The problems of a document item (CMS-17 section 6) at playlist position `index`: the item must
 * name a document; at publish the document must be ready; its time per page and every page's
 * own time are within the image item's limits; and, once the document has its page count, no
 * exception is past the last page and at least one page plays.
 */
function documentItemIssues(
  item: DraftDocumentItem,
  index: number,
  mediaById: ReadonlyMap<string, MediaRecord>,
  limits: Limits,
  mode: ValidatePlaylistOptions['mode'],
): PublishIssue[] {
  const n = index + 1;
  const media = mediaById.get(item.documentId);
  if (media === undefined) {
    return [
      {
        index,
        code: 'media_missing',
        message: `Item ${n} refers to a document that does not exist or was deleted.`,
      },
    ];
  }
  if (media.kind !== 'document') {
    return [
      {
        index,
        code: 'unsupported_media_type',
        message: `Item ${n} is not a document; add it to the playlist as an image or a video.`,
      },
    ];
  }
  if (media.status === 'failed') {
    return [
      {
        index,
        code: 'media_failed',
        message: `Item ${n} is a document that could not be converted. Remove it or upload a corrected file.`,
      },
    ];
  }
  if (mode === 'publish' && media.status !== 'ready') {
    return [
      {
        index,
        code: 'media_not_ready',
        message: `Item ${n} is a document still being converted. Wait until it is ready, then publish again.`,
      },
    ];
  }
  const issues: PublishIssue[] = [];
  const range = `pages must be shown for ${seconds(limits.minImageItemDurationMs)} to ${seconds(limits.maxImageItemDurationMs)}`;
  const outOfRange = (ms: number): boolean =>
    ms < limits.minImageItemDurationMs || ms > limits.maxImageItemDurationMs;
  if (outOfRange(item.pageDurationMs)) {
    issues.push({
      index,
      code: 'duration_out_of_range',
      message: `Item ${n} shows each page for ${seconds(item.pageDurationMs)}; ${range}.`,
    });
  }
  for (const exception of item.pageExceptions) {
    // 0 skips the page; any other time is a page's own time on screen.
    if (exception.durationMs !== 0 && outOfRange(exception.durationMs)) {
      issues.push({
        index,
        code: 'duration_out_of_range',
        message: `Page ${exception.page} of item ${n} has a time of ${seconds(exception.durationMs)}; ${range}.`,
      });
    }
  }
  // A document still converting has no page count yet: its exceptions are judged once it has.
  if (media.status === 'ready' && media.pageCount !== undefined && media.pageCount !== null) {
    const plan = documentPagePlan(media.pageCount, item);
    if (!plan.ok) {
      issues.push(
        plan.reason === 'page_out_of_range'
          ? {
              index,
              code: 'document_page_out_of_range',
              message: `Item ${n} sets a time for a page past the last page of its document, which has ${media.pageCount} page${media.pageCount === 1 ? '' : 's'}. Open its pages and save them again.`,
            }
          : {
              index,
              code: 'document_all_pages_skipped',
              message: `Item ${n} skips every page of its document. Play at least one page, or remove the document.`,
            },
      );
    }
  }
  return issues;
}

/**
 * How many entries the items become on a screen: one each, except a document, which becomes one
 * for each page it plays (CMS-17 section 6: the route's item limit counts pages). A document
 * whose pages cannot be told yet (not ready, or exceptions that do not fit it) counts once; its
 * own issue refuses it.
 */
export function expandedItemCount(
  items: readonly DraftItem[],
  mediaById: ReadonlyMap<string, MediaRecord>,
): number {
  let count = 0;
  for (const item of items) {
    if (!isDocumentDraftItem(item)) {
      count += 1;
      continue;
    }
    const pageCount = mediaById.get(item.documentId)?.pageCount;
    const plan =
      pageCount === undefined || pageCount === null ? null : documentPagePlan(pageCount, item);
    count += plan?.ok === true ? plan.pages.length : 1;
  }
  return count;
}

/**
 * Checks a one-level playlist against the media and app records and configured limits.
 * Returns every problem found, in playlist order; an empty array means valid.
 */
export function validatePlaylist(
  items: readonly DraftItem[],
  mediaById: ReadonlyMap<string, MediaRecord>,
  appsById: ReadonlyMap<string, AppRecord>,
  limits: Limits,
  options: ValidatePlaylistOptions,
): PublishIssue[] {
  const issues: PublishIssue[] = [];

  if (options.mode === 'publish' && items.length === 0) {
    issues.push({
      index: null,
      code: 'playlist_empty',
      message: 'The playlist has no items. Add at least one image or video.',
    });
  }
  if (items.length > limits.maxPlaylistItems) {
    issues.push({
      index: null,
      code: 'too_many_items',
      message: `The playlist has ${items.length} items; the limit is ${limits.maxPlaylistItems}.`,
    });
  }

  if (options.shuffle === true) {
    const first = items.findIndex(isDocumentDraftItem);
    if (first !== -1) {
      issues.push(
        options.shuffleTurnedOn === true
          ? {
              index: null,
              code: 'document_in_shuffled_playlist',
              message:
                'A playlist that holds a document cannot be shuffled: random order would scatter its pages. Leave Shuffle off, or remove the documents.',
            }
          : {
              index: first,
              code: 'document_in_shuffled_playlist',
              message: `Item ${first + 1} is a document, and a document cannot be added to a playlist that plays in random order: it would scatter the pages. Turn off Shuffle first.`,
            },
      );
    }
  }

  items.forEach((item, index) => {
    const n = index + 1;
    if (isDocumentDraftItem(item)) {
      issues.push(...documentItemIssues(item, index, mediaById, limits, options.mode));
      return;
    }
    if (isAppDraftItem(item)) {
      const app = appsById.get(item.appId);
      // A web page (CMS-18) is named as an app is, and held to the same time on screen: the
      // image item's configured limits (design section 9.3, choice 3).
      const web = app !== undefined && isWebPageRecord(app);
      // A map (CMS-117) too: named as an app is, and held to the same time on screen.
      const map = app !== undefined && isWayfindingAppRecord(app);
      if (app === undefined) {
        issues.push({
          index,
          code: 'app_missing',
          message: `Item ${n} refers to an app or a web page that does not exist or was deleted.`,
        });
      } else if (
        item.durationMs < limits.minImageItemDurationMs ||
        item.durationMs > limits.maxImageItemDurationMs
      ) {
        issues.push({
          index,
          code: 'duration_out_of_range',
          message: `Item ${n} has a duration of ${seconds(item.durationMs)}; ${web ? 'web pages' : map ? 'Wayfinding apps' : 'apps'} must be shown for ${seconds(limits.minImageItemDurationMs)} to ${seconds(limits.maxImageItemDurationMs)}.`,
        });
      } else if (web && options.mode === 'publish') {
        // Both switches (section 4.2); the route's capability and the one-zone rule are judged
        // on the draft (checkCapabilities, planLayoutPublication).
        if (options.webPagesEnabled !== true) {
          issues.push({
            index,
            code: 'web_pages_not_enabled',
            message: `Item ${n} is a web page, and web pages are not switched on for this organisation. Ask TINNOX to turn them on.`,
          });
        } else {
          // The fit does not decide whether the image can be published.
          const fallback = webFallbackOf(app, 'contain');
          if (!fallback.ok) issues.push(webFallbackIssue(index, fallback.problem));
        }
      } else if (map && options.mode === 'publish' && !app.resolved.ok) {
        // What the app names was judged when its row was loaded; a save of the playlist judges
        // none of it, so a playlist may hold a map whose link was revoked until it is pushed.
        issues.push(wayfindingIssue(index, app.resolved.problem));
      } else if (
        options.mode === 'publish' &&
        isDirectoryRecord(app) &&
        options.directoryEnabled !== true
      ) {
        issues.push({
          index,
          code: 'directory_not_enabled',
          message: `Item ${n} is a directory, and directories are not switched on yet: screens cannot show one until their player is updated.`,
        });
      } else if (
        options.mode === 'publish' &&
        hasTextLookRecord(app) &&
        options.textLookEnabled !== true
      ) {
        issues.push({
          index,
          code: 'text_look_not_enabled',
          message: `Item ${n} is a text app with a size, weight or alignment of its own, and those are not switched on yet: screens cannot show them until their player is updated. Set the app back to Auto, Bold and Centre.`,
        });
      }
      return;
    }
    const media = mediaById.get(item.mediaId);
    if (media === undefined) {
      issues.push({
        index,
        code: 'media_missing',
        message: `Item ${n} refers to media that does not exist or was deleted.`,
      });
      return;
    }
    if (media.kind === 'document') {
      issues.push({
        index,
        code: 'unsupported_media_type',
        message: `Item ${n} is a document; add it to the playlist as a document item.`,
      });
      return;
    }
    if (media.status === 'failed') {
      issues.push({
        index,
        code: 'media_failed',
        message: `Item ${n} uses a file that failed validation. Remove it or upload a corrected file.`,
      });
      return;
    }
    if (options.mode === 'publish' && media.status !== 'ready') {
      issues.push({
        index,
        code: 'media_not_ready',
        message: `Item ${n} is still being checked. Wait until it is ready, then publish again.`,
      });
      return;
    }

    if (media.kind === 'image') {
      if (item.durationMs === null) {
        issues.push({
          index,
          code: 'duration_required',
          message: `Item ${n} is an image and needs a duration.`,
        });
      } else if (
        item.durationMs < limits.minImageItemDurationMs ||
        item.durationMs > limits.maxImageItemDurationMs
      ) {
        issues.push({
          index,
          code: 'duration_out_of_range',
          message: `Item ${n} has a duration of ${seconds(item.durationMs)}; images must be shown for ${seconds(limits.minImageItemDurationMs)} to ${seconds(limits.maxImageItemDurationMs)}.`,
        });
      }
    } else if (item.durationMs !== null) {
      issues.push({
        index,
        code: 'duration_not_allowed',
        message: `Item ${n} is a video and always plays for its natural length; remove the custom duration.`,
      });
    }
  });

  return issues;
}

export type DraftResult =
  | { readonly ok: true; readonly draft: PublicationDraft }
  | { readonly ok: false; readonly issues: readonly PublishIssue[] };

/**
 * Resolves a playlist against ready media, apps and a target display into a
 * vendor-neutral publication draft. Fails with the full list of problems.
 */
export function buildPublicationDraft(
  display: DisplayTarget,
  items: readonly DraftItem[],
  mediaById: ReadonlyMap<string, MediaRecord>,
  appsById: ReadonlyMap<string, AppRecord>,
  limits: Limits,
  playback: PlaybackOptions,
  webPages: { readonly enabled: boolean } = { enabled: false },
  directoryEnabled = false,
  textLookEnabled = false,
): DraftResult {
  const issues = validatePlaylist(items, mediaById, appsById, limits, {
    mode: 'publish',
    shuffle: playback.shuffle,
    webPagesEnabled: webPages.enabled,
    directoryEnabled,
    textLookEnabled,
  });
  if (issues.length > 0) return { ok: false, issues };

  const resolved: ResolvedItem[] = [];
  // The playlist position of each resolved entry: a document's pages share their item's.
  const positions: number[] = [];
  const late: PublishIssue[] = [];
  items.forEach((item, index) => {
    if (isDocumentDraftItem(item)) {
      const pages = resolveDocumentItem(item, index, mediaById);
      if (!pages.ok) {
        late.push(pages.issue);
        return;
      }
      for (const page of pages.items) {
        resolved.push(page);
        positions.push(index);
      }
      return;
    }
    positions.push(index);
    if (isAppDraftItem(item)) {
      const app = appsById.get(item.appId);
      // validatePlaylist guarantees presence; the guard keeps positions honest if it ever does not.
      if (app === undefined) {
        late.push({
          index,
          code: 'app_missing',
          message: `Item ${index + 1} refers to an app that does not exist or cannot be published.`,
        });
        return;
      }
      if (isWebPageRecord(app)) {
        // validatePlaylist refused it unless both switches are on and its fallback resolves; the
        // second checks keep a web item out of a manifest if either ever does not hold.
        const fallback = webFallbackOf(app, display.defaultFit);
        if (!webPages.enabled || !fallback.ok) {
          late.push(
            fallback.ok
              ? {
                  index,
                  code: 'web_pages_not_enabled',
                  message: `Item ${index + 1} is a web page, and web pages are not switched on for this organisation.`,
                }
              : webFallbackIssue(index, fallback.problem),
          );
          return;
        }
        resolved.push({
          kind: 'web',
          appId: app.id,
          url: app.url,
          pageWidthPx: app.pageWidthPx,
          durationMs: item.durationMs,
          fallback: fallback.fallback,
          // A web page stores no window (section 9.6, choice 3).
          availableFrom: null,
          availableUntil: null,
        });
        return;
      }
      if (isWayfindingAppRecord(app)) {
        // validatePlaylist refused it unless the app resolved; the second check keeps a map out
        // of a manifest if that ever does not hold.
        if (!app.resolved.ok) {
          late.push(wayfindingIssue(index, app.resolved.problem));
          return;
        }
        resolved.push({
          kind: 'wayfinding',
          appId: app.id,
          durationMs: item.durationMs,
          map: app.resolved.map,
          hereRef: app.resolved.hereRef,
          facingDegrees: app.resolved.facingDegrees,
          categories: app.resolved.categories,
          code: app.resolved.code,
          ...(app.resolved.touch === undefined ? {} : { touch: app.resolved.touch }),
        });
        return;
      }
      resolved.push({
        kind: 'app',
        appId: app.id,
        durationMs: item.durationMs,
        content: app.content,
      });
      return;
    }
    const media = mediaById.get(item.mediaId);
    const mediaType = ManifestMediaTypeSchema.safeParse(media?.mimeType);
    // validatePlaylist guarantees presence, readiness and a kind a manifest carries; these checks
    // guard against a "ready" row with missing inspection data, which must never reach a manifest.
    if (
      media === undefined ||
      media.kind === 'document' ||
      !mediaType.success ||
      media.bytes === null ||
      media.sha256 === null ||
      media.width === null ||
      media.height === null ||
      media.bytes <= 0
    ) {
      late.push({
        index,
        code: 'media_not_ready',
        message: `Item ${index + 1} has incomplete inspection data and cannot be published.`,
      });
      return;
    }
    const durationMs = media.kind === 'video' ? media.durationMs : item.durationMs;
    if (durationMs === null || durationMs <= 0) {
      late.push({
        index,
        code: 'media_not_ready',
        message: `Item ${index + 1} has no usable duration and cannot be published.`,
      });
      return;
    }
    if (media.kind === 'video' && durationMs > limits.maxVideoDurationMs) {
      late.push({
        index,
        code: 'duration_out_of_range',
        message: `Item ${index + 1} is a video of ${seconds(durationMs)}; the limit is ${seconds(limits.maxVideoDurationMs)}.`,
      });
      return;
    }
    resolved.push({
      assetId: media.id,
      kind: media.kind,
      mediaType: mediaType.data,
      codec: media.codec,
      bytes: media.bytes,
      sha256: media.sha256,
      durationMs,
      fit: item.fit ?? display.defaultFit,
      width: media.width,
      height: media.height,
      availableFrom: media.availableFrom,
      availableUntil: media.availableUntil,
    });
  });
  if (late.length > 0) return { ok: false, issues: late };

  return {
    ok: true,
    draft: {
      displayId: display.id,
      canvas: display.canvas,
      contentRect: display.contentRect,
      audio: false,
      items: resolved,
      transition: playback.transition,
      shuffle: playback.shuffle,
      rotation: display.rotation,
      workingHours: display.workingHours,
      timeZone: display.timeZone,
      schedule: null,
      zones: null,
      // Only when a document was expanded: otherwise every entry is at its own position.
      ...(resolved.length === items.length ? {} : { positions }),
    },
  };
}

/**
 * A document item as the image assets it plays (CMS-17 section 6): one per page not skipped, in
 * page order, each its page row's id, type, bytes, hash and size, at the page's own time or the
 * item's, with the item's fit and the document's availability window. validatePlaylist has
 * checked the item; these checks guard against a "ready" document whose pages are incomplete,
 * which must never reach a manifest.
 */
function resolveDocumentItem(
  item: DraftDocumentItem,
  index: number,
  mediaById: ReadonlyMap<string, MediaRecord>,
):
  | { readonly ok: true; readonly items: readonly ResolvedItem[] }
  | { readonly ok: false; readonly issue: PublishIssue } {
  const incomplete = {
    ok: false,
    issue: {
      index,
      code: 'media_not_ready',
      message: `Item ${index + 1} is a document whose pages are incomplete and cannot be published.`,
    },
  } as const;
  const record = mediaById.get(item.documentId);
  const pageCount = record?.pageCount;
  const pages = record?.pages;
  if (
    record === undefined ||
    record.kind !== 'document' ||
    record.status !== 'ready' ||
    pageCount === undefined ||
    pageCount === null ||
    pages === undefined ||
    pages.length !== pageCount
  ) {
    return incomplete;
  }
  const plan = documentPagePlan(pageCount, item);
  if (!plan.ok) return incomplete;
  const resolved: ResolvedItem[] = [];
  for (const { page, durationMs } of plan.pages) {
    const row = pages[page - 1];
    const mediaType = ManifestMediaTypeSchema.safeParse(row?.mimeType);
    if (
      row === undefined ||
      row.pageNumber !== page ||
      !mediaType.success ||
      mediaType.data === 'video/mp4' ||
      row.bytes === null ||
      row.bytes <= 0 ||
      row.sha256 === null ||
      row.width === null ||
      row.height === null
    ) {
      return incomplete;
    }
    resolved.push({
      assetId: row.id,
      kind: 'image',
      mediaType: mediaType.data,
      codec: null,
      bytes: row.bytes,
      sha256: row.sha256,
      durationMs,
      // A document item always has its own fit: there is no screen default for pages.
      fit: item.fit,
      width: row.width,
      height: row.height,
      availableFrom: record.availableFrom,
      availableUntil: record.availableUntil,
    });
  }
  return { ok: true, items: resolved };
}
