/**
 * A PDF document in the playlist editor (CMS-17 sections 6 and 7): the document item of the
 * draft, its Pages panel, the shuffle rule, the expanded count, and adding a document from the
 * library and from its details page.
 */
import {
  DEFAULT_LIMITS,
  PlaylistInputSchema,
  type MediaDto,
  type PlaylistDto,
} from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import {
  exceptionsFromRows,
  newDocumentItem,
  pageRowsFrom,
  SHUFFLE_SCATTERS_PAGES,
} from './documentItem.ts';
import { appendToPlaylistBody } from './mediaDetailDraft.ts';
import { playlistWithMediaAppended } from './mediaLibraryActions.ts';
import { ID, media } from './mediaLibrary.test-support.ts';
import {
  draftLoopMs,
  draftSignature,
  updateItem,
  type DraftDocumentItem,
} from './playlistDraft.ts';
import {
  addEntry,
  documentItemSummary,
  editorDraftFromPlaylist,
  expandedCountLabel,
  expandedItemCount,
  filterApps,
  libraryMetaLabel,
  NO_LIBRARY_FILTERS,
  shuffleHoldReason,
  validateEditorDraft,
  type EditorDraft,
} from './playlistEditor.ts';

const brochure = (change: Partial<MediaDto> = {}): MediaDto =>
  media(4, 'image', {
    kind: 'document',
    mimeType: 'application/pdf',
    name: 'Brochure',
    originalName: 'brochure.pdf',
    width: 2716,
    height: 3840,
    pageCount: 12,
    ...change,
  });

const T = '2026-12-09T03:00:00.000Z';

function playlist(change: Partial<PlaylistDto> = {}): PlaylistDto {
  return {
    id: ID(9),
    name: 'Lobby loop',
    description: null,
    transition: 'cut',
    shuffle: false,
    createdAt: T,
    updatedAt: T,
    items: [
      {
        id: ID(5),
        position: 0,
        mediaId: ID(1),
        durationMs: 8_000,
        fit: null,
        media: media(1, 'image'),
      },
      {
        id: ID(6),
        position: 1,
        documentId: brochure().id,
        pageDurationMs: 10_000,
        fit: 'contain',
        pageExceptions: [
          { page: 2, durationMs: 0 },
          { page: 3, durationMs: 30_000 },
        ],
        media: brochure(),
      },
    ],
    ...change,
  };
}

const documentOf = (draft: EditorDraft): DraftDocumentItem => {
  const item = draft.items.find((i) => i.source === 'document');
  if (item?.source !== 'document') throw new Error('no document item');
  return item;
};

describe('a document item in the draft', () => {
  it('is read from the playlist and saved back as it was', () => {
    const draft = editorDraftFromPlaylist(playlist());
    const item = documentOf(draft);
    expect(item).toMatchObject({ durationText: '10', fit: 'contain' });
    const result = validateEditorDraft(draft, DEFAULT_LIMITS);
    if (!result.ok) throw new Error('expected a valid draft');
    expect(result.value.items[1]).toEqual({
      documentId: brochure().id,
      pageDurationMs: 10_000,
      fit: 'contain',
      pageExceptions: [
        { page: 2, durationMs: 0 },
        { page: 3, durationMs: 30_000 },
      ],
    });
    expect(PlaylistInputSchema.safeParse(result.value).success).toBe(true);
  });

  it('says what it plays and how long', () => {
    const draft = editorDraftFromPlaylist(playlist());
    const item = documentOf(draft);
    // 12 pages, page 2 skipped, page 3 at 30 s: 10 × 10 s + 30 s.
    expect(documentItemSummary(item, DEFAULT_LIMITS)).toBe('11 of 12 pages, 2 min 10 s in all');
    expect(documentItemSummary({ ...item, pageExceptions: [] }, DEFAULT_LIMITS)).toBe(
      '12 pages × 10 s = 2 min 0 s',
    );
    expect(documentItemSummary({ ...item, durationText: 'ten' }, DEFAULT_LIMITS)).toBeNull();
    expect(draftLoopMs(draft, DEFAULT_LIMITS)).toBe(8_000 + 130_000);
    expect(libraryMetaLabel(brochure())).toBe('Document · 12 pages');
  });

  it('counts once per page on screens', () => {
    const draft = editorDraftFromPlaylist(playlist());
    expect(expandedItemCount(draft, DEFAULT_LIMITS)).toBe(1 + 11);
    expect(expandedCountLabel(draft, DEFAULT_LIMITS)).toBe(
      'Plays as 12 items on screens: each page of a document counts as one.',
    );
    const plain = editorDraftFromPlaylist(playlist({ items: playlist().items.slice(0, 1) }));
    expect(expandedCountLabel(plain, DEFAULT_LIMITS)).toBeNull();
  });

  it('refuses an item that skips every page, and a time per page out of range', () => {
    const draft = editorDraftFromPlaylist(playlist());
    const key = documentOf(draft).key;
    const allSkipped = updateItem(draft, key, {
      pageExceptions: Array.from({ length: 12 }, (_, i) => ({ page: i + 1, durationMs: 0 })),
    });
    const skipped = validateEditorDraft({ ...draft, ...allSkipped }, DEFAULT_LIMITS);
    expect(skipped.ok ? null : skipped.errors.items[key]).toBe(
      'Every page is skipped. Play at least one page, or remove the document.',
    );
    const zero = validateEditorDraft(
      { ...draft, ...updateItem(draft, key, { durationText: '0' }) },
      DEFAULT_LIMITS,
    );
    expect(zero.ok ? null : zero.errors.items[key]).toBe('Must be at least 1 s.');
  });

  it('keeps its fit when asked for the screen default, and counts an exception as a change', () => {
    const draft = editorDraftFromPlaylist(playlist());
    const key = documentOf(draft).key;
    const next = { ...draft, ...updateItem(draft, key, { fit: null }) };
    expect(documentOf(next).fit).toBe('contain');
    const changed = {
      ...draft,
      ...updateItem(draft, key, { pageExceptions: [{ page: 2, durationMs: 0 }] }),
    };
    expect(draftSignature(changed)).not.toBe(draftSignature(draft));
  });
});

describe('adding a document in the editor', () => {
  const empty: EditorDraft = {
    name: 'Lobby loop',
    description: '',
    transition: 'cut',
    shuffle: false,
    items: [],
  };

  it('adds every page at 10 seconds, fitted whole', () => {
    const result = addEntry(empty, { kind: 'media', media: brochure() }, 'k1', DEFAULT_LIMITS);
    if (!result.ok) throw new Error('expected the document to be added');
    expect(result.draft.items[0]).toMatchObject({
      source: 'document',
      durationText: '10',
      fit: 'contain',
      pageExceptions: [],
    });
  });

  it('refuses a document in a shuffled playlist, and holds the shuffle switch off', () => {
    expect(
      addEntry(
        { ...empty, shuffle: true },
        { kind: 'media', media: brochure() },
        'k1',
        DEFAULT_LIMITS,
      ),
    ).toEqual({ ok: false, reason: 'shuffled' });
    expect(
      addEntry(
        { ...empty, shuffle: true },
        { kind: 'media', media: media(1, 'image') },
        'k1',
        DEFAULT_LIMITS,
      ).ok,
    ).toBe(true);
    expect(shuffleHoldReason(empty)).toBeNull();
    expect(shuffleHoldReason(editorDraftFromPlaylist(playlist()))).toBe(
      'Off while the playlist holds a document: shuffling would scatter its pages.',
    );
  });

  it('lists no app under the Documents filter', () => {
    expect(filterApps([], { ...NO_LIBRARY_FILTERS, kind: 'document' })).toEqual([]);
  });
});

describe('the Pages panel', () => {
  const limits = DEFAULT_LIMITS;

  it('starts from the stored exceptions', () => {
    expect(
      pageRowsFrom(3, [
        { page: 2, durationMs: 0 },
        { page: 3, durationMs: 7_500 },
      ]),
    ).toEqual([
      { page: 1, skip: false, ownText: '' },
      { page: 2, skip: true, ownText: '' },
      { page: 3, skip: false, ownText: '7.5' },
    ]);
  });

  it('gives back the exceptions in page order, with the total', () => {
    const rows = [
      { page: 1, skip: false, ownText: ' ' },
      { page: 2, skip: true, ownText: '20' },
      { page: 3, skip: false, ownText: '30' },
    ];
    expect(exceptionsFromRows(rows, 10_000, limits)).toEqual({
      ok: true,
      exceptions: [
        { page: 2, durationMs: 0 },
        { page: 3, durationMs: 30_000 },
      ],
      played: 2,
      totalMs: 40_000,
    });
  });

  it('refuses a page time out of range and a panel that skips every page', () => {
    expect(exceptionsFromRows([{ page: 1, skip: false, ownText: '0.5' }], 10_000, limits)).toEqual({
      ok: false,
      pages: { 1: 'Must be at least 1 s.' },
      form: null,
    });
    expect(
      exceptionsFromRows([{ page: 1, skip: false, ownText: 'abc' }], 10_000, limits),
    ).toMatchObject({ ok: false, pages: { 1: 'Use a number of seconds, for example 10 or 7.5.' } });
    expect(
      exceptionsFromRows(
        [
          { page: 1, skip: true, ownText: '' },
          { page: 2, skip: true, ownText: '' },
        ],
        10_000,
        limits,
      ),
    ).toEqual({ ok: false, pages: {}, form: 'Every page is skipped. Play at least one page.' });
  });
});

describe('adding a document to a playlist from the library or its page', () => {
  const plain = playlist({ items: playlist().items.slice(0, 1) });

  it('appends a document item of every page', () => {
    expect(newDocumentItem(ID(4))).toEqual({
      documentId: ID(4),
      pageDurationMs: 10_000,
      fit: 'contain',
      pageExceptions: [],
    });
    const body = playlistWithMediaAppended(plain, [brochure()], DEFAULT_LIMITS);
    expect(body.items.at(-1)).toEqual(newDocumentItem(brochure().id));
    expect(PlaylistInputSchema.safeParse(body).success).toBe(true);
    const fromPage = appendToPlaylistBody(plain, brochure(), DEFAULT_LIMITS);
    expect(fromPage.ok && fromPage.body.items.at(-1)).toEqual(newDocumentItem(brochure().id));
  });

  it('refuses a shuffled playlist from the details page', () => {
    expect(appendToPlaylistBody({ ...plain, shuffle: true }, brochure(), DEFAULT_LIMITS)).toEqual({
      ok: false,
      message: SHUFFLE_SCATTERS_PAGES,
    });
  });

  it('keeps the document items a playlist already holds', () => {
    const body = playlistWithMediaAppended(playlist(), [media(7, 'image')], DEFAULT_LIMITS);
    expect(body.items[1]).toMatchObject({
      documentId: brochure().id,
      pageExceptions: [
        { page: 2, durationMs: 0 },
        { page: 3, durationMs: 30_000 },
      ],
    });
  });
});
