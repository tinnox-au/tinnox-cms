import type { LayoutBox } from '@tinnox/contracts';
import { effectiveContentRect } from '@tinnox/domain';
import { useId, type ReactNode } from 'react';
import type { PreviewShapeOption } from '../../lib/apps.ts';
import { guidanceText, LAYOUT_ZONE_TOO_SMALL } from '../../lib/guidance.ts';
import { zoneInSentence, zoneSizes, zoneSizeSentence } from '../../lib/layouts.ts';
import { Banner, Card, CardHeader, cssVars, Field, Select, Truncate } from '../../ui/index.ts';
import { CanvasFrame } from '../displays/detail/CanvasFrame.tsx';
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
  /** The reader may change the layout: the too-small warning then says what to do. */
  readonly editable: boolean;
}

/**
 * The zones of the draft drawn on a screen shape: landscape or portrait full HD, or one of
 * the organisation's screens with its content rectangle. Each zone whose edges read is an
 * outline placed from the pixel rectangle a push would give it (`zoneSizes`), so the preview
 * rounds as the player does; the others are left out and keep their index. The frame is a
 * picture: its accessible description gives the pixel sizes and the overlaps, and a zone under
 * 16 px is named in a warning, never shown by colour alone.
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
}: LayoutPreviewProps) {
  const titleId = useId();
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
                  className="tx-layout-preview__zone"
                  data-testid={`layout-preview-zone-${String(index)}`}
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
        </CanvasFrame>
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
