import { DEFAULT_LIMITS, ROUTES } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { app, media, wayfindingApp, webPage } from './mediaLibrary.test-support.ts';
import type { DraftDocumentItem, DraftItem, DraftMediaItem } from './playlistDraft.ts';
import { playlistPreviewPlan, shownFit } from './playlistPreview.ts';

const STAMP = '2026-12-28T09:00';
const plan = (items: readonly DraftItem[]) => playlistPreviewPlan(items, DEFAULT_LIMITS, STAMP);
const image: DraftMediaItem = {
  source: 'media',
  key: 'photo',
  media: media(1, 'image'),
  durationText: '2.375',
  fit: null,
};
const document: DraftDocumentItem = {
  source: 'document',
  key: 'pages',
  media: media(2, 'image', { kind: 'document', pageCount: 4 }),
  durationText: '4',
  fit: 'contain',
  pageExceptions: [
    { page: 2, durationMs: 0 },
    { page: 3, durationMs: 6_500 },
  ],
};

describe('shownFit (CMS-258)', () => {
  it('is the item’s own, else the screen’s default, else what a new screen starts with', () => {
    expect(shownFit('contain', { defaultFit: 'cover' })).toBe('contain');
    expect(shownFit('cover', { defaultFit: 'contain' })).toBe('cover');
    expect(shownFit(null, { defaultFit: 'cover' })).toBe('cover');
    expect(shownFit(null, { defaultFit: 'contain' })).toBe('contain');
    // A general shape, and no shape.
    expect(shownFit(null, {})).toBe('contain');
    expect(shownFit(null, undefined)).toBe('contain');
    expect(shownFit('cover', undefined)).toBe('cover');
  });
});

describe('playlistPreviewPlan', () => {
  it('keeps draft positions and exact times, expands pages and keeps addresses out of cards', () => {
    const film = media(3, 'video');
    const clock = app(4);
    const page = webPage(5);
    const map = wayfindingApp(6);
    const { steps, skipped } = plan([
      image,
      { ...image, key: 'film', media: film, fit: 'cover', durationText: '' },
      document,
      { key: 'clock', source: 'app', app: clock, durationText: '8' },
      { key: 'page', source: 'web', webPage: page, durationText: '9' },
      { key: 'map', source: 'wayfinding', wayfindingApp: map, durationText: '10' },
    ]);
    expect(skipped).toEqual([]);
    expect(
      steps.map(({ position, kind, page, durationMs }) => [position, kind, page, durationMs]),
    ).toEqual([
      [1, 'image', undefined, 2_375],
      [2, 'video', undefined, 12_500],
      [3, 'document', 1, 4_000],
      [3, 'document', 3, 6_500],
      [3, 'document', 4, 4_000],
      [4, 'app', undefined, 8_000],
      [5, 'web', undefined, 9_000],
      [6, 'wayfinding', undefined, 10_000],
    ]);
    expect(steps[0]).toMatchObject({ src: ROUTES.mediaPreview(image.media.id), fit: null });
    expect(steps[1]).toMatchObject({ src: ROUTES.mediaPreview(film.id), fit: 'cover' });
    expect(steps[3]).toMatchObject({ src: ROUTES.mediaPage(document.media.id, 3), fit: 'contain' });
    expect(steps[5]).toMatchObject({ content: clock.content });
    expect(steps[6]).toEqual({ position: 5, kind: 'web', name: page.name, durationMs: 9_000 });
    expect(steps[7]).toEqual({
      position: 6,
      kind: 'wayfinding',
      name: map.name,
      durationMs: 10_000,
    });
  });

  it('checks starts inclusively and ends exclusively for files and documents at the site', () => {
    const items = [
      { ...image, media: { ...image.media, availableFrom: STAMP } },
      { ...document, media: { ...document.media, availableUntil: STAMP } },
      { ...image, media: media(3, 'video', { availableFrom: '2026-12-28T09:01' }) },
      { ...image, media: media(4, 'image', { availableUntil: '2026-12-28T09:01' }) },
    ];
    const { steps, skipped, waiting } = plan(items);
    expect(steps.map((step) => step.position)).toEqual([1, 4]);
    expect(skipped).toEqual([
      expect.stringMatching(/Item 2.*availability ended/),
      expect.stringMatching(/Item 3.*not available yet/),
    ]);
    expect(waiting).toBe(true);
    // The player's rule for a time zone that the browser cannot read.
    expect(playlistPreviewPlan(items, DEFAULT_LIMITS, null).skipped).toEqual([]);
  });

  it('gives a reason for every omission even when nothing can play', () => {
    const { steps, skipped, waiting } = plan([
      { ...image, media: media(1, 'image', { status: 'processing' }) },
      { ...document, media: { ...document.media, status: 'failed', pageCount: null } },
      { ...image, durationText: '' },
      { ...image, media: media(3, 'video', { durationMs: null }) },
      { ...document, pageExceptions: [1, 2, 3, 4].map((page) => ({ page, durationMs: 0 })) },
      { ...document, pageExceptions: [{ page: 5, durationMs: 0 }] },
    ]);
    expect(steps).toEqual([]);
    expect(waiting).toBe(false);
    expect(skipped).toHaveLength(6);
    expect(skipped[0]).toContain('processing');
    expect(skipped[1]).toContain('failed');
    expect(skipped[2]).toContain('duration');
    expect(skipped[3]).toContain('length');
    expect(skipped[4]).toContain('pages');
    expect(skipped[5]).toContain('pages');
  });

  it('has no steps or work waiting for an empty draft', () => {
    expect(plan([])).toEqual({ steps: [], skipped: [], waiting: false });
  });
});
