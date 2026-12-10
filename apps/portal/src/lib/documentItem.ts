import {
  documentPagePlan,
  type DocumentPageException,
  type Limits,
  type PlaylistDocumentItemDto,
  type PlaylistDocumentItemInput,
} from '@tinnox/contracts';
import { durationFieldText, parseImageDuration } from './duration.ts';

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

/** A new document item's time per page: the image item's 10 seconds (section 6). */
export const DOCUMENT_PAGE_DEFAULT_MS = 10_000;

/** Why a document is not added to a playlist that plays in random order (section 6). */
export const SHUFFLE_SCATTERS_PAGES =
  'This playlist plays in random order, which would scatter the pages of a document. Turn off Shuffle in the playlist first.';

/** A document added to a playlist: every page, 10 seconds each, whole on the screen. */
export function newDocumentItem(documentId: string): PlaylistDocumentItemInput {
  return {
    documentId,
    pageDurationMs: DOCUMENT_PAGE_DEFAULT_MS,
    fit: 'contain',
    pageExceptions: [],
  };
}

// ---------------------------------------------------------------------------
// The Pages panel of a document item (section 7): each page plays at the time per page, at a
// time of its own, or not at all.

type DurationLimits = Pick<Limits, 'minImageItemDurationMs' | 'maxImageItemDurationMs'>;

/** One page as the panel edits it: skipped, or its own seconds as typed ('' for the item's). */
export interface PageRow {
  readonly page: number;
  readonly skip: boolean;
  readonly ownText: string;
}

/** The rows of a document of `pageCount` pages, from the item's stored exceptions. */
export function pageRowsFrom(
  pageCount: number,
  exceptions: readonly DocumentPageException[],
): readonly PageRow[] {
  const own = new Map(exceptions.map((e) => [e.page, e.durationMs]));
  return Array.from({ length: pageCount }, (_, i) => {
    const ms = own.get(i + 1);
    return {
      page: i + 1,
      skip: ms === 0,
      ownText: ms === undefined || ms === 0 ? '' : durationFieldText(ms),
    };
  });
}

export type PageRowsResult =
  | {
      readonly ok: true;
      readonly exceptions: readonly DocumentPageException[];
      /** Pages played and the time of one pass through them, at `pageDurationMs`. */
      readonly played: number;
      readonly totalMs: number;
    }
  | {
      readonly ok: false;
      /** By page number: what is wrong with that page's own time. */
      readonly pages: Readonly<Record<number, string>>;
      /** A problem of the whole document (every page skipped), or null. */
      readonly form: string | null;
    };

/**
 * The exceptions the rows stand for, in page order: a skipped page is 0, a page with its own
 * time that time, any other page none. Refuses an own time outside the image limits and a set
 * of rows that skips every page.
 */
export function exceptionsFromRows(
  rows: readonly PageRow[],
  pageDurationMs: number,
  limits: DurationLimits,
): PageRowsResult {
  const exceptions: DocumentPageException[] = [];
  const pages: Record<number, string> = {};
  for (const row of rows) {
    if (row.skip) {
      exceptions.push({ page: row.page, durationMs: 0 });
      continue;
    }
    if (row.ownText.trim() === '') continue;
    const own = parseImageDuration(row.ownText, limits);
    if (own.ok) exceptions.push({ page: row.page, durationMs: own.ms });
    else pages[row.page] = own.message;
  }
  if (Object.keys(pages).length > 0) return { ok: false, pages, form: null };
  const plan = documentPagePlan(rows.length, { pageDurationMs, pageExceptions: exceptions });
  if (!plan.ok) {
    return { ok: false, pages, form: 'Every page is skipped. Play at least one page.' };
  }
  return {
    ok: true,
    exceptions,
    played: plan.pages.length,
    totalMs: plan.pages.reduce((sum, page) => sum + page.durationMs, 0),
  };
}
