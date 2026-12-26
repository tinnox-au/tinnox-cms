import type { LayoutBox } from '@tinnox/contracts';
import { effectiveContentRect } from '@tinnox/domain';
import { useCallback, useId, useState, type ReactNode } from 'react';
import type { PortalPlaylistSummary } from '../../api/playlistSummary.ts';
import type { PreviewShapeOption } from '../../lib/apps.ts';
import { guidanceText, LAYOUT_CANVAS_HINT, LAYOUT_CANVAS_PAUSED } from '../../lib/guidance.ts';
import {
  atLeastSize,
  canMove,
  edgeOf,
  handleHitBox,
  handlesOf,
  overlapsOf,
  percentText,
  pixelsOf,
  type leastSize,
  type Side,
} from '../../lib/layoutGeometry.ts';
import {
  sidePixels,
  ZONE_GAP_NOTE,
  zoneSizes,
  zoneSizeSentence,
  zoneTitle,
  type EdgePixels,
  type ZoneSize,
} from '../../lib/layouts.ts';
import { Card, CardHeader, cssVars, cx, Field, Icon, Select, Truncate } from '../../ui/index.ts';
import { TriangleExclamationPoint } from '../../ui/icons.ts';
import { useMediaQuery } from '../../shell/useMediaQuery.ts';
import { CanvasFrame } from '../displays/detail/CanvasFrame.tsx';
import { PlaylistMosaic } from '../shared/index.ts';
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
  /** By zone: the name the team gave it, '' for none. */
  readonly names: readonly string[];
  /** By zone; '' while none is chosen. */
  readonly playlistIds: readonly string[];
  /** Playlist names by id, for the zone labels. */
  readonly playlistNames: ReadonlyMap<string, string>;
  /** Every playlist the page has read, for the picture in each zone. */
  readonly playlists: readonly PortalPlaylistSummary[];
  /** The "Preview on" choices (`previewShapes`) and the chosen one. */
  readonly shapes: readonly PreviewShapeOption[];
  readonly option: PreviewShapeOption | undefined;
  readonly onShape: (value: string) => void;
  /** The least size a drag leaves a zone, and the screens that set it. */
  readonly least: ReturnType<typeof leastSize>;
  /** The unit of the edge fields, which the selected zone's numbers follow. */
  readonly pixels: EdgePixels;
  /** A part of the screen is in no zone (`leavesGap`). */
  readonly gap: boolean;
  /** In the card's header: Undo and Redo for an editor. */
  readonly actions?: ReactNode;
  /** The reader may change the layout: the canvas marks and hint show. */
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
 * The selected zone in numbers, under the frame so that a finger does not hide them: they follow
 * a drag. No live region, since a drag is announced once, on its release. Each line keeps its
 * height whatever it says, so nothing below moves.
 */
function ZoneReadout({
  selected,
  boxes,
  titles,
  size,
  pixels,
  least,
}: {
  readonly selected: number;
  readonly boxes: readonly (LayoutBox | null)[];
  readonly titles: readonly string[];
  readonly size: ZoneSize | null;
  readonly pixels: EdgePixels;
  readonly least: ReturnType<typeof leastSize>;
}) {
  const box = boxes[selected] ?? null;
  const smallestOf = (index: number) => {
    const each = boxes[index] ?? null;
    return each === null ? null : atLeastSize(each, least);
  };
  // The selected zone, or else another that holds a line where it is.
  const held =
    smallestOf(selected) === null
      ? boxes.findIndex((_box, index) => smallestOf(index) !== null)
      : selected;
  const reason = smallestOf(held);
  const smallest =
    reason === null
      ? ''
      : `${held === selected ? 'Smallest' : `${titles[held] ?? ''}: smallest`} size${reason === '' ? ', 1 %' : ` on ${reason}`}`;
  /** In the unit of the edge fields. */
  const edge = (side: Side) => {
    if (box === null) return '–';
    const sidePx = sidePixels(pixels, side);
    const units = edgeOf(box, side);
    return sidePx === null ? `${percentText(units)} %` : `${String(pixelsOf(units, sidePx))} px`;
  };
  return (
    <div className="tx-layout-preview__readout" data-testid="layout-preview-readout">
      <Truncate className="tx-layout-preview__readout-title">{titles[selected] ?? ''}</Truncate>
      <span>{`Left ${edge('left')}`}</span>
      <span>{`Right ${edge('right')}`}</span>
      <span>{`Top ${edge('top')}`}</span>
      <span>{`Bottom ${edge('bottom')}`}</span>
      <span className="tx-layout-preview__readout-size">
        {size === null ? '– px' : `${String(size.rect.width)} × ${String(size.rect.height)} px`}
      </span>
      <Truncate className="tx-layout-preview__readout-smallest">{smallest}</Truncate>
    </div>
  );
}

/**
 * The zones of the draft drawn on a screen shape: landscape, portrait or square full HD, or one
 * of the organisation's screens with its content rectangle. Each zone whose edges read is an
 * outline placed from the pixel rectangle a push would give it (`zoneSizes`), so the preview
 * rounds as the player does; the others are left out and keep their index. The frame is a
 * picture: its accessible description gives the pixel sizes, the overlaps and a part no zone
 * covers, which a line under the frame says too, and a zone under 16 px is named in a warning,
 * never shown by colour alone. Behind its label a zone shows the first thumbnail of its playlist,
 * which is decoration: not what a screen shows, whose fit and crop differ.
 * For an editor (plan slice 2) the selected zone is outlined solid,
 * and its handles sit on its inner edges in an overlay over it; a press drags an edge, or the zone
 * where it has room, or onto another to swap the two where it has none; `ZoneReadout` gives its
 * numbers. Nothing in the frame takes focus: the edge
 * fields are the keyboard form of every drag.
 */
// shortcut: one playlist thumbnail per zone, no playback or 1:1 zoom in the preview.
export function LayoutPreview({
  boxes,
  labels,
  names,
  playlistIds,
  playlistNames,
  playlists,
  shapes,
  option,
  onShape,
  least,
  pixels,
  gap,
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
  const overlapping = new Set([...overlapsOf(boxes)].flat());
  // Drags wait until every edge reads.
  const every = boxes.every((box) => box !== null) ? boxes : null;
  const measured = content.size;
  // A finger drags handles only, so nothing needs to be kept free on the zone for it.
  const coarse = useMediaQuery('(pointer: coarse)');
  const handles =
    pointer === undefined || every === null || selected === null || measured === null
      ? []
      : handlesOf(every, selected, measured).flatMap((handle, _at, shown) => {
          const box = every[selected];
          return box === undefined
            ? []
            : [
                {
                  handle,
                  hit: handleHitBox(
                    box,
                    handle,
                    measured,
                    shown,
                    !coarse && canMove(every, selected),
                  ),
                },
              ];
        });
  const hints = [
    { text: guidanceText(LAYOUT_CANVAS_HINT, editable), now: every !== null },
    { text: guidanceText(LAYOUT_CANVAS_PAUSED, editable), now: every === null },
  ];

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
              const playlist = playlists.find(({ id }) => id === playlistId);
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
                  data-overlaps={(editable && overlapping.has(index)) || undefined}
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
                  {/* A playlist with no media (empty, apps, maps, web pages) leaves the plain outline. */}
                  {playlist !== undefined && playlist.previewMediaIds.length > 0 && (
                    <PlaylistMosaic
                      className="tx-layout-preview__picture"
                      // One picture: the seams between two would look like the edges of zones.
                      mediaIds={playlist.previewMediaIds.slice(0, 1)}
                      kinds={playlist.kinds}
                    />
                  )}
                  <Truncate className="tx-layout-preview__label">{`${zoneTitle(labels[index] ?? '', names[index] ?? '')}: ${name}`}</Truncate>
                  {/* In its place in a zone too narrow to show which one it is (layouts.css). */}
                  <span className="tx-layout-preview__short">
                    {index === 0 ? 'Main' : String(index + 1)}
                  </span>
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
                  data-outside={hit.outside}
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
        <div className="tx-layout-preview__notes">
          {selected !== null && (
            <ZoneReadout
              selected={selected}
              boxes={boxes}
              titles={labels.map((label, index) => zoneTitle(label, names[index] ?? ''))}
              size={sizes[selected] ?? null}
              pixels={pixels}
              least={least}
            />
          )}
          {/* Always here, hidden while it is not true, so nothing below it moves; the status says it. */}
          <div role="status">
            <p
              className="tx-layout-editor__help tx-layout-zone__warning"
              data-off={!gap || undefined}
              data-testid="layout-preview-gap"
            >
              <Icon icon={TriangleExclamationPoint} size={16} />
              <span>{ZONE_GAP_NOTE}</span>
            </p>
          </div>
          {/* One over the other, so the room is the longer one's whichever is true. */}
          <div className="tx-layout-preview__hints">
            {hints.map(
              ({ text, now }, at) =>
                text !== null && (
                  <p
                    key={at}
                    className="tx-layout-editor__help"
                    data-off={!now || undefined}
                    data-testid={now ? 'layout-preview-hint' : undefined}
                  >
                    {text}
                  </p>
                ),
            )}
          </div>
        </div>
      </div>
    </Card>
  );
}
