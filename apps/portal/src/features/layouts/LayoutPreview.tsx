import { LAYOUT_UNITS, type LayoutBox } from '@tinnox/contracts';
import { useCallback, useId, useState, type ReactNode } from 'react';
import type { PortalPlaylistSummary } from '../../api/playlistSummary.ts';
import type { PreviewShapeOption } from '../../lib/apps.ts';
import { guidanceText, LAYOUT_CANVAS_HINT, LAYOUT_CANVAS_PAUSED } from '../../lib/guidance.ts';
import {
  canMove,
  edgeOf,
  handleHitBoxes,
  leastSizeHeld,
  overlapsOf,
  percentText,
  pixelsOf,
  type leastSize,
  type Side,
} from '../../lib/layoutGeometry.ts';
import {
  contentArea,
  sidePixels,
  ZONE_GAP_NOTE,
  zoneLabelParts,
  zoneSizeSentence,
  zoneTitle,
  type EdgePixels,
  type ZoneSize,
} from '../../lib/layouts.ts';
import { shownFit } from '../../lib/playlistPreview.ts';
import { Card, CardHeader, cssVars, cx, Icon, Select, Truncate } from '../../ui/index.ts';
import { TriangleExclamationPoint } from '../../ui/icons.ts';
import { useMediaQuery } from '../../shell/useMediaQuery.ts';
import { CanvasFrame } from '../displays/detail/CanvasFrame.tsx';
import { PlaylistMosaic } from '../shared/index.ts';
import type { ZoneDrag } from './useZoneDrag.ts';
import { gripId, type ZoneNudge } from './useZoneNudge.ts';
import './layouts.css';

function percent(part: number, whole: number): string {
  return `${String((part / whole) * 100)}%`;
}

export interface LayoutPreviewProps {
  /** One per zone (`draftBoxes`): its box, or null while its edges do not read. */
  readonly boxes: readonly (LayoutBox | null)[];
  /** By zone: its size on `option`; undefined while its edges do not read. */
  readonly sizes: readonly (ZoneSize | undefined)[];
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
  /** In the card's header, before "Preview on": Undo and Redo for an editor. */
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
  /** The arrow keys (`useZoneNudge`), absent with `pointer`. */
  readonly keys?: ZoneNudge;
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

/** An edge in the unit of the edge fields. */
function edgeText(units: number, side: Side, pixels: EdgePixels): string {
  const sidePx = sidePixels(pixels, side);
  return sidePx === null ? `${percentText(units)} %` : `${String(pixelsOf(units, sidePx))} px`;
}

/**
 * What a keyboard reaches on the preview: a slider for each line between zones, and for each axis
 * a zone can move on, drawn over the edge or zone it moves and seen while the arrow keys move it.
 */
function Grips({
  keys,
  boxes,
  names,
  pixels,
}: {
  readonly keys: ZoneNudge;
  readonly boxes: readonly (LayoutBox | null)[];
  readonly names: readonly string[];
  readonly pixels: EdgePixels;
}) {
  return keys.grips.map((grip) => {
    const { index, part, label, aimed, onFocus } = grip;
    const box = boxes[index];
    const spoken = keys.spoken?.[index];
    if (box === null || box === undefined || spoken === undefined) return null;
    const [side, what] =
      part === 'x'
        ? (['left', 'position from the left'] as const)
        : part === 'y'
          ? (['top', 'position from the top'] as const)
          : ([part, `${part} edge`] as const);
    const units = edgeOf(spoken, side);
    const vertical = side === 'top' || side === 'bottom';
    return (
      <div
        key={gripId(grip)}
        className="tx-layout-preview__grip"
        role="slider"
        tabIndex={0}
        aria-label={`${zoneTitle(label, names[index] ?? '')}, ${what}`}
        aria-orientation={vertical ? 'vertical' : 'horizontal'}
        aria-valuemin={0}
        aria-valuemax={100}
        // Up is more on a vertical slider, and up here: the way to the bottom counts, the text says where.
        aria-valuenow={(vertical ? LAYOUT_UNITS - units : units) / 100}
        aria-valuetext={edgeText(units, side, pixels)}
        data-grip={gripId(grip)}
        data-part={part}
        data-aimed={aimed || undefined}
        data-testid={`layout-preview-grip-${gripId(grip)}`}
        onFocus={onFocus}
        style={cssVars({
          '--tx-zone-left': percent(box.x, LAYOUT_UNITS),
          '--tx-zone-top': percent(box.y, LAYOUT_UNITS),
          '--tx-zone-width': percent(box.width, LAYOUT_UNITS),
          '--tx-zone-height': percent(box.height, LAYOUT_UNITS),
        })}
      />
    );
  });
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
  readonly size: ZoneSize | undefined;
  readonly pixels: EdgePixels;
  readonly least: ReturnType<typeof leastSize>;
}) {
  const box = boxes[selected] ?? null;
  const held = leastSizeHeld(boxes, selected, least);
  const smallest =
    held === null
      ? ''
      : `${held.index === selected ? 'Smallest' : `${titles[held.index] ?? ''}: smallest`} size${held.by === '' ? ', 1 %' : ` on ${held.by}`}`;
  const edge = (side: Side) => (box === null ? '–' : edgeText(edgeOf(box, side), side, pixels));
  return (
    <div className="tx-layout-preview__readout" data-testid="layout-preview-readout">
      <Truncate className="tx-layout-preview__readout-title">{titles[selected] ?? ''}</Truncate>
      <span>{`Left ${edge('left')}`}</span>
      <span>{`Right ${edge('right')}`}</span>
      <span>{`Top ${edge('top')}`}</span>
      <span>{`Bottom ${edge('bottom')}`}</span>
      <span className="tx-layout-preview__readout-size">
        {size === undefined
          ? '– px'
          : `${String(size.rect.width)} × ${String(size.rect.height)} px`}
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
 * never shown by colour alone. Behind its label a zone shows the first picture of its playlist, as
 * the chosen screen fits it (`shownFit`): decoration, and not playback.
 * For an editor (plan slice 2) the selected zone is outlined solid,
 * and its handles sit on its inner edges in an overlay over it; a press drags an edge, or the zone
 * where it has room, or onto another to swap the two where it has none; `ZoneReadout` gives its
 * numbers. Nothing in the picture takes focus: a press on it gives the focus to the element round
 * it, whose arrow keys then move what was pressed, and a keyboard reaches the same edges by the
 * sliders over it (`Grips`; plan 4.20). The edge fields are the form of every drag and arrow key.
 */
// shortcut: one playlist thumbnail per zone, no playback or 1:1 zoom in the preview.
export function LayoutPreview({
  boxes,
  sizes,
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
  keys,
}: LayoutPreviewProps) {
  const titleId = useId();
  const content = useContentSize();
  const shape = option?.shape ?? null;
  const shown = boxes.some((box) => box !== null) ? shape : null;
  const area = shown === null ? null : contentArea(shown);
  const overlapping = new Set([...overlapsOf(boxes)].flat());
  // Drags wait until every edge reads.
  const every = boxes.every((box) => box !== null) ? boxes : null;
  const measured = content.size;
  const coarse = useMediaQuery('(pointer: coarse)');
  const handles =
    pointer === undefined || every === null || selected === null || measured === null
      ? []
      : handleHitBoxes(every, selected, measured, coarse);
  const hints = [
    { text: guidanceText(LAYOUT_CANVAS_HINT, editable), now: every !== null },
    { text: guidanceText(LAYOUT_CANVAS_PAUSED, editable), now: every === null },
  ];

  return (
    <Card as="section" className="tx-layout-preview-card" aria-labelledby={titleId}>
      <CardHeader
        id={titleId}
        title="Preview"
        size="title"
        actions={
          <>
            {actions}
            {/* On the title's line: a line of its own would take its height from the canvas. */}
            <Select
              size="sm"
              aria-label="Preview on"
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
          </>
        }
      />
      <div className="tx-layout-preview">
        <div
          className="tx-layout-preview__canvas"
          {...(keys !== undefined && {
            role: 'group',
            'aria-label': 'Zones on the preview',
            tabIndex: -1,
            'data-testid': 'layout-preview-canvas',
            ...keys.canvas,
          })}
        >
          <CanvasFrame
            shape={shown}
            size="xl"
            description={shown === null ? undefined : zoneSizeSentence(shown, boxes, labels)}
            emptyText="No zone has edges that read yet."
            testId="layout-preview"
            overlay={
              keys !== undefined && (
                <Grips keys={keys} boxes={boxes} names={names} pixels={pixels} />
              )
            }
          >
            {area !== null &&
              sizes.map((size, index) => {
                if (size === undefined) return null;
                const { rect } = size;
                const playlistId = playlistIds[index] ?? '';
                const name =
                  playlistId === ''
                    ? 'no playlist chosen'
                    : (playlistNames.get(playlistId) ?? 'Unknown playlist');
                const playlist = playlists.find(({ id }) => id === playlistId);
                const words = zoneLabelParts(labels[index] ?? '', names[index] ?? '', name);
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
                      (pointer !== undefined && every !== null && canMove(every, index)) ||
                      undefined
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
                        fit={shownFit(playlist.previewFit, option)}
                      />
                    )}
                    <span className="tx-layout-preview__label" title={words.join('')}>
                      {words.map((part, at) => (
                        <span key={at}>{part}</span>
                      ))}
                    </span>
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
                    {...pointer.handle(selected, handle)}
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
        </div>
        <div className="tx-layout-preview__notes">
          {selected !== null && (
            <ZoneReadout
              selected={selected}
              boxes={boxes}
              titles={labels.map((label, index) => zoneTitle(label, names[index] ?? ''))}
              size={sizes[selected]}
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
