import type { AppContent } from '@tinnox/contracts';
import { renderApp, type AppView, type DirectoryFit } from '@tinnox/app-render';
import { useEffect, useRef } from 'react';
import { useMediaQuery } from '../../shell/useMediaQuery.ts';
import './apps.css';

export interface AppPreviewProps {
  readonly content: AppContent;
  /** Told when the text starts or stops overflowing the box. */
  readonly onOverflow?: (overflowing: boolean) => void;
  /** Told after each layout of a text app with a size of its own: whether it is drawn smaller. */
  readonly onSizeReduced?: (reduced: boolean) => void;
  /** A directory's pages and the rows drawn smaller or cut, after each layout that changed them. */
  readonly onDirectoryLayout?: (fit: DirectoryFit) => void;
  /** A paged directory's page to show (from 0), in place of the clock's. */
  readonly page?: number;
}

/**
 * An app drawn by the shared renderer (`@tinnox/app-render`), the code the player runs, so
 * the preview is proportionally honest. It fills its parent, which must be positioned and
 * sized (the content area of a `CanvasFrame`). Times use this computer's zone: the portal has
 * no screen's site to take one from. The view is disposed on every change and on unmount; the
 * page is set again on each new view.
 */
export function AppPreview({
  content,
  onOverflow,
  onSizeReduced,
  onDirectoryLayout,
  page,
}: AppPreviewProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<AppView | null>(null);
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  // Kept in refs, so a new callback or page from the parent does not draw the app again.
  const latest = useRef({ onOverflow, onSizeReduced, onDirectoryLayout, page });
  useEffect(() => {
    latest.current = { onOverflow, onSizeReduced, onDirectoryLayout, page };
  }, [onOverflow, onSizeReduced, onDirectoryLayout, page]);

  useEffect(() => {
    const box = boxRef.current;
    if (box === null) return;
    const view = renderApp(content, {
      now: Date.now,
      timeZone: null,
      reducedMotion,
      onOverflow: (overflowing) => latest.current.onOverflow?.(overflowing),
      onSizeReduced: (reduced) => latest.current.onSizeReduced?.(reduced),
      onDirectoryLayout: (fit) => latest.current.onDirectoryLayout?.(fit),
    });
    const shown = latest.current.page;
    if (shown !== undefined) view.setPage(shown);
    box.append(view.element);
    viewRef.current = view;
    return () => {
      viewRef.current = null;
      view.dispose();
      view.element.remove();
    };
  }, [content, reducedMotion]);

  useEffect(() => {
    if (page !== undefined) viewRef.current?.setPage(page);
  }, [page]);

  return (
    <div
      ref={boxRef}
      className="tx-app-preview"
      aria-hidden="true"
      data-testid="app-preview"
      data-app-type={content.type}
    />
  );
}
