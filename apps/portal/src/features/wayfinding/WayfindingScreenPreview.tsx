import { renderWayfinding } from '@tinnox/app-render';
import type { WayfindingCategoryV2 } from '@tinnox/contracts';
import { prepareWayfindingScreenV2 } from '@tinnox/domain';
import { useEffect, useMemo, useRef } from 'react';
import { useMediaQuery } from '../../shell/useMediaQuery.ts';
import './wayfinding.css';

export interface WayfindingScreenPreviewProps {
  /** A published version's public document, as parsed JSON. */
  readonly document: unknown;
  /** The settings of a Wayfinding app, as a push writes them into the screen's item. */
  readonly hereRef: string;
  readonly facingDegrees: number;
  /** Keep the same array between renders: a new one works the directory out again. */
  readonly categories: readonly WayfindingCategoryV2[];
  /** The address the screen's code says, or null for no code. */
  readonly code: string | null;
  /**
   * Told how many rows the screen's directory lists and how many places it counts as not
   * listed (it lists at most 120), or null when the screen cannot show the map: what a caller puts into words for a reader who
   * cannot see the picture.
   */
  readonly onListed?: (directory: { rows: number; notListed: number } | null) => void;
}

/**
 * A wayfinding screen as a player draws it (CMS-117, step 3.2): the same checker and route
 * finder (`prepareWayfindingScreenV2` of @tinnox/domain) and the same drawing
 * (`renderWayfinding` of @tinnox/app-render), so the preview is proportionally honest. It fills
 * its parent, which must be positioned and sized. A document that cannot be shown draws the
 * screen's own "cannot be shown". Nothing is fetched: the caller hands the document in.
 */
export function WayfindingScreenPreview({
  document,
  hereRef,
  facingDegrees,
  categories,
  code,
  onListed,
}: WayfindingScreenPreviewProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const screen = useMemo(
    () =>
      prepareWayfindingScreenV2(document, {
        hereRef,
        facingDegrees,
        categories: [...categories],
        code,
      }),
    [document, hereRef, facingDegrees, categories, code],
  );

  const told = useRef(onListed);
  useEffect(() => {
    told.current = onListed;
  }, [onListed]);
  useEffect(() => {
    told.current?.(
      screen.ok
        ? {
            rows: screen.view.directory.length,
            notListed: screen.view.directoryNotListed + (screen.view.emergencyNotListed ?? 0),
          }
        : null,
    );
  }, [screen]);

  useEffect(() => {
    const box = boxRef.current;
    if (box === null) return;
    const view = renderWayfinding(screen, { reducedMotion });
    box.append(view.element);
    return () => {
      view.dispose();
      view.element.remove();
    };
  }, [screen, reducedMotion]);

  return (
    <div
      ref={boxRef}
      className="tx-wf-screen-preview"
      aria-hidden="true"
      data-testid="wayfinding-screen-preview"
      data-state={screen.ok ? 'drawn' : 'cannot-show'}
    />
  );
}
