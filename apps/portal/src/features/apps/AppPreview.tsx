import type { AppContent } from '@tinnox/contracts';
import { renderApp, type AppView, type DirectoryFit, type TextSizeFit } from '@tinnox/app-render';
import { useEffect, useRef } from 'react';
import { useMediaQuery } from '../../shell/useMediaQuery.ts';
import { cssVars, cx } from '../../ui/index.ts';
import './apps.css';

export interface AppPreviewProps {
  readonly content: AppContent;
  /**
   * Lays the app out in this many pixels and scales the drawing to the parent, so that text breaks
   * and shrinks exactly where it does on a screen of that size: in a small frame, whole pixels cost
   * a line its last word. Left out, the app is laid out in the parent's own pixels.
   */
  readonly pixels?: { readonly width: number; readonly height: number } | undefined;
  /** Told when the text starts or stops overflowing the box. */
  readonly onOverflow?: (overflowing: boolean) => void;
  /** Told after each layout of a text app with a size of its own how it fits at that size. */
  readonly onSizeFit?: (fit: TextSizeFit) => void;
  /** A directory's pages and the rows drawn smaller or cut, after each layout that changed them. */
  readonly onDirectoryLayout?: (fit: DirectoryFit) => void;
  /** A paged directory's page to show (from 0), in place of the clock's. */
  readonly page?: number;
  /** Playlist playback can supply a site's zone, freeze the view and wait for its first fit. */
  readonly timeZone?: string | null;
  readonly paused?: boolean;
  readonly onReady?: () => void;
  readonly onError?: () => void;
}

function pauseAnimations(box: HTMLElement, paused: boolean) {
  for (const animation of box.getAnimations({ subtree: true })) {
    if (paused) animation.pause();
    else animation.play();
  }
}

/**
 * An app drawn by the shared renderer (`@tinnox/app-render`), the code the player runs, so
 * the preview is proportionally honest. It fills its parent, which must be positioned and
 * sized (the content area of a `CanvasFrame`). Times default to this computer's zone.
 * The view is disposed on every change and on unmount. Each new view gets the chosen page.
 */
export function AppPreview({
  content,
  pixels,
  onOverflow,
  onSizeFit,
  onDirectoryLayout,
  page,
  timeZone = null,
  paused = false,
  onReady,
  onError,
}: AppPreviewProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<AppView | null>(null);
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  // Kept in refs, so a new callback or page from the parent does not draw the app again.
  const latest = useRef({ onOverflow, onSizeFit, onDirectoryLayout, page, onReady, onError });
  useEffect(() => {
    latest.current = { onOverflow, onSizeFit, onDirectoryLayout, page, onReady, onError };
  }, [onOverflow, onSizeFit, onDirectoryLayout, page, onReady, onError]);

  const frozen = useRef<number | null>(null);
  useEffect(() => {
    // The renderer schedules its next tick at the next whole second.
    frozen.current = paused ? Math.floor(Date.now() / 1000) * 1000 : null;
    if (boxRef.current) pauseAnimations(boxRef.current, paused);
  }, [paused]);

  useEffect(() => {
    const box = boxRef.current;
    if (box === null) return;
    let view: AppView;
    try {
      view = renderApp(content, {
        now: () => frozen.current ?? Date.now(),
        timeZone,
        reducedMotion,
        onOverflow: (overflowing) => latest.current.onOverflow?.(overflowing),
        onSizeFit: (fit) => latest.current.onSizeFit?.(fit),
        onDirectoryLayout: (fit) => latest.current.onDirectoryLayout?.(fit),
      });
    } catch (error) {
      if (!latest.current.onError) throw error;
      latest.current.onError();
      return;
    }
    const shown = latest.current.page;
    if (shown !== undefined) view.setPage(shown);
    box.append(view.element);
    viewRef.current = view;
    void view.ready.then(
      () => {
        if (viewRef.current !== view) return;
        if (frozen.current !== null) pauseAnimations(box, true);
        latest.current.onReady?.();
      },
      () => {
        if (viewRef.current === view) latest.current.onError?.();
      },
    );
    return () => {
      viewRef.current = null;
      view.dispose();
      view.element.remove();
    };
  }, [content, reducedMotion, timeZone]);

  useEffect(() => {
    if (page !== undefined) viewRef.current?.setPage(page);
  }, [page]);

  const pixelsWide = pixels?.width;
  useEffect(() => {
    const box = boxRef.current;
    const frame = box?.parentElement;
    if (!box || !frame || pixelsWide === undefined) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry === undefined) return;
      box.style.setProperty('--tx-app-scale', String(entry.contentRect.width / pixelsWide));
      // A ticker creates a new animation when it is laid out, including while paused.
      if (frozen.current !== null) pauseAnimations(box, true);
    });
    observer.observe(frame);
    return () => {
      observer.disconnect();
    };
  }, [pixelsWide]);

  return (
    <div
      ref={boxRef}
      className={cx('tx-app-preview', pixels !== undefined && 'tx-app-preview--pixels')}
      style={
        pixels &&
        cssVars({
          '--tx-app-width': `${String(pixels.width)}px`,
          '--tx-app-height': `${String(pixels.height)}px`,
        })
      }
      aria-hidden="true"
      data-testid="app-preview"
      data-app-type={content.type}
    />
  );
}
