import { ROUTES } from '@tinnox/contracts';
import { useState } from 'react';
import { flushSync } from 'react-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { api } from '../../../api/index.ts';
import { display } from '../../../dialogScans.test-support.tsx';
import { app, media, wayfindingApp, webPage } from '../../../lib/mediaLibrary.test-support.ts';
import type { DraftItem, DraftMediaItem } from '../../../lib/playlistDraft.ts';
import { WithSession } from '../../../session/session.test-support.tsx';
import { PlaylistPreviewDialog } from './PlaylistPreviewDialog.tsx';
import '../../../styles/index.css';

vi.mock('../../../api/index.ts', () => ({ api: { listDisplays: vi.fn(), listSites: vi.fn() } }));

const photo: DraftMediaItem = {
  source: 'media',
  media: media(1, 'image'),
  key: 'photo',
  fit: null,
  durationText: '2.5',
};
const film: DraftMediaItem = {
  source: 'media',
  media: media(2, 'video'),
  key: 'film',
  fit: 'contain',
  durationText: '',
};
const web: DraftItem = { source: 'web', key: 'web', webPage: webPage(3), durationText: '3' };
const map: DraftItem = {
  source: 'wayfinding',
  key: 'map',
  wayfindingApp: wayfindingApp(4),
  durationText: '4',
};
const clock: DraftItem = { source: 'app', key: 'clock', app: app(5), durationText: '5' };
const led = display(6, {
  canvas: { width: 3840, height: 640 },
  contentRect: { x: 100, y: 20, width: 3600, height: 600 },
  defaultFit: 'cover',
});

function Preview({ items }: { readonly items: readonly DraftItem[] }) {
  const [open, setOpen] = useState(true);
  return (
    <WithSession role="viewer">
      <PlaylistPreviewDialog items={open ? items : null} onClose={() => setOpen(false)} />
    </WithSession>
  );
}

const show = (items: readonly DraftItem[]) => render(<Preview items={items} />);
const advance = (ms: number) =>
  flushSync(() => {
    vi.advanceTimersByTime(ms);
  });
function send(element: Element, event: string) {
  flushSync(() => {
    element.dispatchEvent(new Event(event));
  });
}
const images = () => [...document.querySelectorAll<HTMLImageElement>('dialog img')];
const video = () => document.querySelector<HTMLVideoElement>('dialog video')!;
const source = (element: Element) => element.getAttribute('data-request');
const text = () => document.querySelector('dialog')?.textContent;

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    now: new Date('2026-12-28T08:59:50Z'),
  });
  vi.mocked(api.listDisplays).mockResolvedValue([led]);
  vi.mocked(api.listSites).mockResolvedValue([
    { id: led.siteId, name: 'Gallery', timezone: 'UTC' },
  ]);
  // Keep media requests in the test. The browser events arrive when the test sends them.
  function request(this: Element, value: string) {
    this.setAttribute('data-request', value);
  }
  vi.spyOn(HTMLImageElement.prototype, 'src', 'set').mockImplementation(request);
  vi.spyOn(HTMLMediaElement.prototype, 'src', 'set').mockImplementation(request);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
});

afterEach(async () => {
  await cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Playlist preview', () => {
  it('separates the item count from its duration in the status', async () => {
    const screen = await show([{ ...photo, durationText: '10' }]);
    expect(screen.getByRole('status').element().textContent).toContain('Item 1 of 1, 10 s');
  });

  it('starts the hold on load, keeps the remaining time on pause and loops after the last card', async () => {
    const screen = await show([photo, web, map]);
    expect(text()).toContain('Item 1 of 3');
    expect(source(images()[0]!)).toBe(ROUTES.mediaPreview(photo.media.id));
    advance(3_000);
    expect(text()).toContain('Item 1 of 3');
    send(images()[0]!, 'load');
    advance(1_000);
    // A provider click can advance the fake clock. Keep both presses on the exact millisecond.
    const toggle = screen.getByRole('button', { name: 'Pause' }).element();
    if (!(toggle instanceof HTMLButtonElement)) throw new Error('Missing playback control');
    flushSync(() => toggle.click());
    advance(60_000);
    expect(text()).toContain('Item 1 of 3');
    flushSync(() => toggle.click());
    advance(1_499);
    expect(text()).toContain('Item 1 of 3');
    advance(1);
    expect(text()).toContain('Item 2 of 3');
    expect(text()).toContain('Web page 3');
    expect(text()).toContain('Not shown in the preview');
    expect(document.querySelector('iframe, dialog img, dialog video')).toBeNull();
    advance(3_000);
    expect(text()).toContain('Item 3 of 3');
    expect(text()).toContain('Map app 4');
    expect(text()).toContain('Not shown in the preview');
    advance(4_000);
    expect(text()).toContain('Item 1 of 3');
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('loads only two turns, promotes the next page and respects each page time and fit', async () => {
    const pages = media(7, 'image', { kind: 'document', pageCount: 3 });
    const screen = await show([
      {
        source: 'document',
        key: 'pages',
        media: pages,
        durationText: '3',
        fit: 'cover',
        pageExceptions: [
          { page: 2, durationMs: 0 },
          { page: 3, durationMs: 1_500 },
        ],
      },
      photo,
      film,
    ]);
    expect(images().map(source)).toEqual([
      ROUTES.mediaPage(pages.id, 1),
      ROUTES.mediaPage(pages.id, 3),
    ]);
    expect(video()).toBeNull();
    const third = images()[1]!;
    send(third, 'load');
    expect(third.hidden).toBe(true);
    send(images()[0]!, 'load');
    advance(3_000);
    expect(text()).toContain('Item 1 of 3 · Page 3');
    expect(images()[0]).toBe(third);
    expect(third.hidden).toBe(false);
    expect(getComputedStyle(third).objectFit).toBe('cover');
    const next = images()[1]!;
    send(next, 'load');
    expect(getComputedStyle(next).objectFit).toBe('contain');
    await screen.getByLabelText('Preview on').selectOptions(led.id);
    expect(getComputedStyle(next).objectFit).toBe('cover');
    advance(1_500);
    expect(text()).toContain('Item 2 of 3');
    expect(images()[0]).toBe(next);
    expect(source(video())).toBe(ROUTES.mediaPreview(film.media.id));
    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
    expect(getComputedStyle(video()).objectFit).toBe('contain');
  });

  it('waits for the muted video to end, pauses it, and releases it immediately on close', async () => {
    const screen = await show([film, web]);
    const player = video();
    expect(player.muted).toBe(true);
    expect(player.play).toHaveBeenCalled();
    send(player, 'canplay');
    advance(12_501);
    expect(text()).toContain('Item 1 of 2');
    await screen.getByRole('button', { name: 'Pause' }).click();
    expect(player.pause).toHaveBeenCalled();
    advance(60_000);
    await screen.getByRole('button', { name: 'Play' }).click();
    send(player, 'ended');
    expect(text()).toContain('Item 2 of 2');
    await screen.getByRole('button', { name: 'Previous' }).click();
    const playing = video();
    vi.mocked(playing.pause).mockClear();
    vi.mocked(playing.load).mockClear();
    await screen.getByRole('button', { name: 'Close' }).click();
    expect(playing.pause).toHaveBeenCalled();
    expect(playing.load).toHaveBeenCalled();
    expect(playing.isConnected).toBe(false);
    advance(60_000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('starts paused for reduced motion and keeps manual steps paused, including wrap and restart', async () => {
    const match = window.matchMedia.bind(window);
    vi.spyOn(window, 'matchMedia').mockImplementation((query) =>
      match(query === '(prefers-reduced-motion: reduce)' ? 'all' : query),
    );
    const screen = await show([web, map, film]);
    const press = (name: string, keys: string) =>
      userEvent.type(screen.getByRole('button', { name }), keys, { skipClick: true });
    advance(60_000);
    expect(text()).toContain('Item 1 of 3');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Play' }).element());
    await press('Play', '{Enter}');
    await expect.element(screen.getByRole('button', { name: 'Pause' })).toBeVisible();
    await press('Pause', ' ');
    await expect.element(screen.getByRole('button', { name: 'Play' })).toBeVisible();
    await press('Play', '{Shift>}{Tab}{/Shift}{Enter}');
    expect(text()).toContain('Item 3 of 3');
    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
    await press('Previous', '{Tab}{Tab}{Enter}');
    expect(text()).toContain('Item 1 of 3');
    await screen.getByRole('button', { name: 'Next' }).click();
    advance(60_000);
    expect(text()).toContain('Item 2 of 3');
    await press('Next', '{Shift>}{Tab}{Tab}{Tab}{/Shift}{Enter}');
    expect(text()).toContain('Item 1 of 3');
    await screen.getByRole('button', { name: 'Play' }).click();
    advance(3_000);
    expect(text()).toContain('Item 2 of 3');
  });

  it('reports a failed item, advances and backs off after a whole failed pass', async () => {
    await show([photo, film]);
    send(images()[0]!, 'error');
    expect(text()).toContain('Could not load file-1.png');
    advance(500);
    expect(text()).toContain('Item 2 of 2');
    send(video(), 'canplay');
    advance(20_625);
    expect(text()).toContain('Could not load file-2.mp4');
    expect(text()).toContain('Nothing loaded');
    advance(29_999);
    expect(images()).toHaveLength(0);
    expect(video()).toBeNull();
    advance(1);
    expect(text()).toContain('Item 1 of 2');
    expect(images()).toHaveLength(1);
  });

  it('does not hang on a missing load event, and cannot be advanced by an old event', async () => {
    await show([photo, web]);
    const old = images()[0]!;
    advance(15_000);
    expect(text()).toContain('Could not load');
    advance(500);
    expect(text()).toContain('Item 2 of 2');
    send(old, 'error');
    advance(1_000);
    expect(text()).toContain('Item 2 of 2');
  });

  it('handles an error during preload and a rejected video start without losing the next item', async () => {
    vi.mocked(HTMLMediaElement.prototype.play).mockRejectedValue(new Error('Playback refused'));
    await show([web, photo, film, map]);
    send(images()[0]!, 'error');
    expect(text()).not.toContain('Could not load');
    advance(3_000);
    expect(text()).toContain('Could not load file-1.png');
    advance(500);
    await expect.poll(text).toContain('Could not load file-2.mp4');
    advance(500);
    expect(text()).toContain('Item 4 of 4');
    expect(text()).toContain('Not shown in the preview');
  });

  it('explains an unplayable draft without loading anything or scheduling a loop', async () => {
    await show([
      { ...photo, media: { ...photo.media, status: 'processing' } },
      { ...film, media: { ...film.media, status: 'failed' } },
    ]);
    expect(text()).toContain('Nothing can play right now');
    expect(text()).toContain('Item 1 · file-1.png — still processing');
    expect(text()).toContain('Item 2 · file-2.mp4 — file failed');
    expect(document.querySelector('dialog img, dialog video')).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('uses the selected site clock, retries an empty window and never cuts a turn short', async () => {
    const screen = await show([
      {
        ...photo,
        durationText: '65',
        media: {
          ...photo.media,
          availableFrom: '2026-12-28T09:00',
          availableUntil: '2026-12-28T09:01',
        },
      },
    ]);
    await screen.getByLabelText('Preview on').selectOptions(led.id);
    expect(text()).toContain('not available yet');
    expect(images()).toHaveLength(0);
    advance(5_000);
    expect(images()).toHaveLength(0);
    advance(5_000);
    expect(images()).toHaveLength(1);
    expect(text()).not.toContain('Left out');
    send(images()[0]!, 'load');
    advance(60_000);
    expect(text()).toContain('Item 1 of 1');
    advance(5_000);
    expect(text()).toContain('availability ended');
    expect(images()).toHaveLength(0);
  });

  it('freezes a live clock with the playlist and advances after the app has had its turn', async () => {
    const screen = await show([clock, web]);
    const view = screen.getByTestId('app-preview').element();
    // The first fit takes a frame or more. Polling advances the fake clock, so stay below
    // the 15 s load failure that would also dismiss the spinner.
    await expect
      .poll(() => document.querySelector('dialog .tx-spinner'), { timeout: 5_000 })
      .toBeNull();
    // A provider click can advance the clock while the press is in flight.
    const press = (name: 'Pause' | 'Play') => {
      const button = screen.getByRole('button', { name }).element();
      if (!(button instanceof HTMLButtonElement)) throw new Error('Missing playback control');
      flushSync(() => button.click());
    };
    press('Pause');
    const shown = view.textContent;
    advance(60_000);
    expect(view.textContent).toBe(shown);
    expect(text()).toContain('Item 1 of 2');
    press('Play');
    advance(5_000);
    expect(text()).toContain('Item 2 of 2');
    expect(view.childElementCount).toBe(0);
    expect(view.isConnected).toBe(false);
  });

  it('lays out the app at the content pixels, changes shape, and disposes its view and timers on close', async () => {
    const screen = await show([clock, web]);
    const shape = screen.getByLabelText('Preview on');
    const frame = screen.getByTestId('playlist-preview-frame');
    const view = screen.getByTestId('app-preview').element();
    await shape.selectOptions('portrait');
    expect(frame.element().getAttribute('data-canvas')).toBe('1080x1920');
    await shape.selectOptions('square');
    expect(frame.element().getAttribute('data-canvas')).toBe('1080x1080');
    await shape.selectOptions(led.id);
    expect(frame.element().getAttribute('data-canvas')).toBe('3840x640');
    expect(view.getAttribute('style')).toContain('--tx-app-width: 3600px');
    expect(view.getAttribute('style')).toContain('--tx-app-height: 600px');
    expect(view.childElementCount).toBe(1);
    await screen.getByRole('button', { name: 'Close' }).click();
    expect(view.childElementCount).toBe(0);
    expect(view.isConnected).toBe(false);
    advance(60_000);
    expect(vi.getTimerCount()).toBe(0);
  });
});
