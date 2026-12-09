import {
  documentPagePlan,
  type PlaylistDocumentItemDto,
  type PlaylistDocumentItemInput,
} from '@tinnox/contracts';

/** A stored document item as the playlist save sends it back. */
export function documentItemInput(item: PlaylistDocumentItemDto): PlaylistDocumentItemInput {
  return {
    documentId: item.documentId,
    pageDurationMs: item.pageDurationMs,
    fit: item.fit,
    pageExceptions: item.pageExceptions,
  };
}

/**
 * One pass through a document item: the time of every page it plays. Zero while the document has
 * no page count (still converting, or failed) or when its exceptions do not fit it.
 */
export function documentItemLengthMs(
  item: Pick<PlaylistDocumentItemDto, 'pageDurationMs' | 'pageExceptions' | 'media'>,
): number {
  if (item.media.pageCount === null) return 0;
  const plan = documentPagePlan(item.media.pageCount, item);
  return plan.ok ? plan.pages.reduce((sum, page) => sum + page.durationMs, 0) : 0;
}
