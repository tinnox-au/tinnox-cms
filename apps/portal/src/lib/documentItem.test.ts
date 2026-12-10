import { MediaDtoSchema, PlaylistItemInputSchema } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { documentItemInput, documentItemLengthMs } from './documentItem.ts';
import { ID, media } from './mediaLibrary.test-support.ts';

const brochure = media(1, 'image', {
  kind: 'document',
  mimeType: 'application/pdf',
  name: 'brochure.pdf',
  originalName: 'brochure.pdf',
  pageCount: 4,
});
const item = (change: object = {}) => ({
  id: ID(9),
  position: 0,
  documentId: brochure.id,
  pageDurationMs: 10_000,
  fit: 'contain' as const,
  pageExceptions: [
    { page: 2, durationMs: 0 },
    { page: 4, durationMs: 30_000 },
  ],
  media: brochure,
  ...change,
});

describe('a document item', () => {
  it('is saved back as it was stored', () => {
    expect(MediaDtoSchema.safeParse(brochure).success).toBe(true);
    const input = documentItemInput(item());
    expect(input).toEqual({
      documentId: brochure.id,
      pageDurationMs: 10_000,
      fit: 'contain',
      pageExceptions: item().pageExceptions,
    });
    expect(PlaylistItemInputSchema.safeParse(input).success).toBe(true);
  });

  it('lasts the time of every page it plays', () => {
    expect(documentItemLengthMs(item())).toBe(10_000 + 10_000 + 30_000);
    expect(documentItemLengthMs(item({ pageExceptions: [] }))).toBe(40_000);
  });

  it('lasts nothing while the document has no pages or its exceptions do not fit', () => {
    const converting = { ...brochure, status: 'processing' as const, pageCount: null };
    expect(documentItemLengthMs(item({ media: converting }))).toBe(0);
    expect(documentItemLengthMs(item({ pageExceptions: [{ page: 5, durationMs: 0 }] }))).toBe(0);
  });
});
