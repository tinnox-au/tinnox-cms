import type { LayoutBox } from '@tinnox/contracts';
import { effectiveContentRect } from '@tinnox/domain';
import { useCallback, useId, useState, type ReactNode } from 'react';
import type { PreviewShapeOption } from '../../lib/apps.ts';
import { guidanceText, LAYOUT_CANVAS_HINT, LAYOUT_ZONE_TOO_SMALL } from '../../lib/guidance.ts';
import { canMove, handleHitBox, handlesOf, overlapsOf } from '../../lib/layoutGeometry.ts';
import { zoneInSentence, zoneSizes, zoneSizeSentence } from '../../lib/layouts.ts';
import { Banner, Card, CardHeader, cssVars, cx, Field, Select, Truncate } from '../../ui/index.ts';
import { CanvasFrame } from '../displays/detail/CanvasFrame.tsx';
import type { ZoneDrag } from './useZoneDrag.ts';
import './layouts.css';

function percent(part: number, whole: number): string {
  return `${String((part / whole) * 100)}%`;
}

export interface LayoutPreviewProps {
  /** One per zone (`draftBoxes`): its box, or null while its edges do not read. */
  readonly boxes: readonly (LayoutBox | null)[];
  /** By zone (`zoneLabel`). */
  readonly labels: readonly string[];
  /** By zone; '' while none is chosen. */
  readonly playlistIds: readonly string[];
  /** Playlist names by id, for the zone labels. */
  readonly playlistNames: ReadonlyMap<string, string>;
  /** The "Preview on" choices (`previewShapes`) and the chosen one. */
  readonly shapes: readonly PreviewShapeOption[];
  readonly option: PreviewShapeOption | undefined;
  readonly onShape: (value: string) => void;
  /** In the card's header: Undo and Redo for an editor. */
  readonly actions?: ReactNode;
  /** The reader may change the layout: the too-small warning then says what to do, and the canvas marks and hint show. */
  readonly editable: boolean;
  /** The selected zone, outlined solid (the others dashed); null for a Viewer. */
  readonly selected: number | null;
  /**
   * The pointer editing (`useZoneDrag`). Absent for a Viewer and while a save is held, so
   * nothing on the canvas then takes a press or carries `touch-action: none`.
   */
  readonly pointer?: ZoneDrag;
}

/** The content box in CSS px, for the handles, kept up to date while the overlay is drawn. */
function useContentSize() {
  const [size, setSize] = useState<{ readonly width: number; readonly height: number } | null>(
    null,
  );
  const measure = useCallback((element: HTMLElement | null) => {
    if (element === null) return undefined;
    const observer = new ResizeObserver(() => {
      const { width, height } = element.getBoundingClientRect();
      setSize((held) =>
        held?.width === width && held.height === height ? held : { width, height },
      );
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);
  return { size, measure };
}

/**
 * The zones of the draft drawn on a screen shape: landscape or portrait full HD, or one of
 * the organisation's screens with its content rectangle. Each zone whose edges read is an
 * outline placed from the pixel rectangle a push would give it (`zoneSizes`), so the preview
 * rounds as the player does; the others are left out and keep their index. The frame is a
 * picture: its accessible description gives the pixel sizes and the overlaps, and a zone under
 * 16 px is named in a warning, never shown by colour alone. For an editor (plan slice 2) the
 * selected zone is outlined solid, and its handles sit on its inner edges in an overlay over it;
 * a press drags an edge, or the zone where it has room. Nothing in the frame takes focus: the
 * edge fields are the keyboard form of every drag.
 */
// shortcut: zone outlines only, no live content or 1:1 zoom in the preview.
export function LayoutPreview({
  boxes,
  labels,
  playlistIds,
  playlistNames,
  shapes,
  option,
  onShape,
  actions,
  editable,
  selected,
  pointer,
}: LayoutPreviewProps) {
  const titleId = useId();
  const content = useContentSize();
  const shape = option?.shape ?? null;
  const shown = boxes.some((box) => box !== null) ? shape : null;
  const area =
    shown === null
      ? null
      : effectiveContentRect(shown.canvas, shown.contentRectOutOfBounds ? null : shown.contentRect);
  const sizes = boxes.map((box) =>
    shown === null || box === null ? null : (zoneSizes(shown, [box])[0] ?? null),
  );
  const small = sizes.flatMap((size, index) =>
    size?.tooSmall === true ? [{ index, rect: size.rect }] : [],
  );
  const overlaps = overlapsOf(boxes);
  // Drags wait until every edge reads.
  const every = boxes.every((box) => box !== null) ? boxes : null;
  const measured = content.size;
  const handles =
    pointer === undefined || every === null || selected === null || measured === null
      ? []
      : handlesOf(every, selected, measured).flatMap((handle) => {
          const box = every[selected];
          return box === undefined ? [] : [{ handle, hit: handleHitBox(box, handle, measured) }];
        });
  const hint = guidanceText(LAYOUT_CANVAS_HINT, editable);

  return (
    <Card as="section" className="tx-layout-preview-card" aria-labelledby={titleId}>
      <CardHeader id={titleId} title="Preview" size="title" actions={actions} />
      <div className="tx-layout-preview">
        <Field label="Preview on">
          {(control) => (
            <Select
              {...control}
              width="md"
              value={option?.value ?? 'landscape'}
              data-testid="layout-preview-shape"
              onChange={(event) => {
                onShape(event.target.value);
              }}
            >
              {shapes.map((choice) => (
                <option key={choice.value} value={choice.value}>
                  {choice.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <CanvasFrame
          shape={shown}
          size="xl"
          description={shown === null ? undefined : zoneSizeSentence(shown, boxes, labels)}
          emptyText="No zone has edges that read yet."
          testId="layout-preview"
        >
          {area !== null &&
            sizes.map((size, index) => {
              if (size === null) return null;
              const { rect } = size;
              const playlistId = playlistIds[index] ?? '';
              const name =
                playlistId === ''
                  ? 'no playlist chosen'
                  : (playlistNames.get(playlistId) ?? 'Unknown playlist');
              return (
                <div
                  key={index}
                  className={cx(
                    'tx-layout-preview__zone',
                    pointer !== undefined && 'tx-layout-preview__zone--editing',
                  )}
                  data-testid={`layout-preview-zone-${String(index)}`}
                  data-selected={index === selected || undefined}
                  // Visual extras: the size line of each fieldset says both in words.
                  data-small={(editable && size.tooSmall) || undefined}
                  data-overlaps={(editable && overlaps.has(index)) || undefined}
                  data-movable={
                    (pointer !== undefined && every !== null && canMove(every, index)) || undefined
                  }
                  {...pointer?.zone(index)}
                  style={cssVars({
                    '--tx-zone-left': percent(rect.x - area.x, area.width),
                    '--tx-zone-top': percent(rect.y - area.y, area.height),
                    '--tx-zone-width': percent(rect.width, area.width),
                    '--tx-zone-height': percent(rect.height, area.height),
                  })}
                >
                  <Truncate className="tx-layout-preview__label">{`${labels[index] ?? ''}: ${name}`}</Truncate>
                </div>
              );
            })}
          {area !== null && pointer !== undefined && selected !== null && (
            // Over the selected zone, not inside it: a zone clips what it holds.
            <div className="tx-layout-preview__handles" ref={content.measure} aria-hidden="true">
              {handles.map(({ handle, hit }) => (
                <div
                  key={handle}
                  className="tx-layout-preview__handle"
                  data-handle={handle}
                  data-testid={`layout-preview-handle-${String(selected)}-${handle}`}
                  onPointerDown={pointer.handle(selected, handle)}
                  style={cssVars({
                    '--tx-handle-left': `${String(hit.x)}px`,
                    '--tx-handle-top': `${String(hit.y)}px`,
                    '--tx-handle-width': `${String(hit.width)}px`,
                    '--tx-handle-height': `${String(hit.height)}px`,
                  })}
                />
              ))}
            </div>
          )}
        </CanvasFrame>
        {hint !== null && (
          <p className="tx-layout-editor__help" data-testid="layout-preview-hint">
            {hint}
          </p>
        )}
        {option !== undefined && small.length > 0 && (
          <div data-testid="layout-preview-warning">
            <Banner tone="warn" live="polite">
              {small.map(({ index, rect }) => (
                <p key={index}>
                  {`On ${option.label}, ${zoneInSentence(labels[index] ?? '')} is ${String(rect.width)} × ${String(rect.height)} px.`}{' '}
                  {guidanceText(LAYOUT_ZONE_TOO_SMALL, editable)}
                </p>
              ))}
            </Banner>
          </div>
        )}
      </div>
    </Card>
  );
}
