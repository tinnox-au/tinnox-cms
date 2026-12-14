import { documentPagePlan, ManifestMediaTypeSchema, type Limits } from '@tinnox/contracts';
import { isAppDraftItem, isDocumentDraftItem, isWebPageRecord } from './types.ts';
import type {
  AppRecord,
  DisplayTarget,
  DraftDocumentItem,
  DraftItem,
  MediaRecord,
  PlaybackOptions,
  PublicationDraft,
  PublishIssue,
  ResolvedItem,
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
          message: `Item ${n} has a duration of ${seconds(item.durationMs)}; ${web ? 'web pages' : 'apps'} must be shown for ${seconds(limits.minImageItemDurationMs)} to ${seconds(limits.maxImageItemDurationMs)}.`,
        });
      } else if (web && options.mode === 'publish') {
        // shortcut: no publication holds a web item until build step 6 of CMS-18 resolves one into manifest version 6 behind the two switches, the route's capability and the one-zone rule; until then every push of a playlist that holds a web page is refused here.
        issues.push({
          index,
          code: 'web_pages_not_enabled',
          message: `Item ${n} is a web page. Web pages cannot be shown on screens yet.`,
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
): DraftResult {
  const issues = validatePlaylist(items, mediaById, appsById, limits, {
    mode: 'publish',
    shuffle: playback.shuffle,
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
      // validatePlaylist guarantees presence, and refuses a web page at publish (step 6 resolves
      // one); the guard keeps positions honest, and a web page out, if it ever does not.
      if (app === undefined || isWebPageRecord(app)) {
        late.push({
          index,
          code: 'app_missing',
          message: `Item ${index + 1} refers to an app that does not exist or cannot be published.`,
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
