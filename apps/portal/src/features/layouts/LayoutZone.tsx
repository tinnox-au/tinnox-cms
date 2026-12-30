import type { FitMode, Rect } from '@tinnox/contracts';
import type { ComponentProps } from 'react';
import type { PortalPlaylistSummary } from '../../api/playlistSummary.ts';
import { cssPercent } from '../../lib/layoutGeometry.ts';
import { shownFit } from '../../lib/playlistPreview.ts';
import { cssVars, cx } from '../../ui/index.ts';
import { PlaylistMosaic } from '../shared/index.ts';
import './layoutZone.css';

export interface LayoutZoneProps extends Omit<ComponentProps<'div'>, 'children' | 'style'> {
  /** By position: 0 is the main zone. */
  readonly index: number;
  /** In canvas pixels: the content area the zone is drawn in, and the zone. */
  readonly area: Rect;
  readonly rect: Rect;
  /** `zoneLabelParts`. */
  readonly words: readonly string[];
  /** The summary of its playlist; undefined while it is not known. */
  readonly playlist:
    Pick<PortalPlaylistSummary, 'kinds' | 'previewFit' | 'previewMediaIds'> | undefined;
  /** What it is drawn on: a screen has a Default fit, a general shape none (`shownFit`). */
  readonly screen: { readonly defaultFit?: FitMode } | undefined;
}

/**
 * One zone of a layout, drawn as a child of a `CanvasFrame`: an outline at its place, with its name
 * and, behind that, the first picture of its playlist as the screen fits it. The screen page draws
 * it as it is; the editor's `LayoutPreview` adds its marks and the pointer through the other props.
 */
export function LayoutZone({
  index,
  area,
  rect,
  words,
  playlist,
  screen,
  className,
  ...rest
}: LayoutZoneProps) {
  return (
    <div
      {...rest}
      className={cx('tx-layout-preview__zone', className)}
      style={cssVars({
        '--tx-zone-left': cssPercent(rect.x - area.x, area.width),
        '--tx-zone-top': cssPercent(rect.y - area.y, area.height),
        '--tx-zone-width': cssPercent(rect.width, area.width),
        '--tx-zone-height': cssPercent(rect.height, area.height),
      })}
    >
      {/* A playlist with no media (empty, apps, maps, web pages) leaves the plain outline. */}
      {playlist !== undefined && playlist.previewMediaIds.length > 0 && (
        <PlaylistMosaic
          className="tx-layout-preview__picture"
          // One picture: the seams between two would look like the edges of zones.
          mediaIds={playlist.previewMediaIds.slice(0, 1)}
          kinds={playlist.kinds}
          fit={shownFit(playlist.previewFit, screen)}
        />
      )}
      <span className="tx-layout-preview__label" title={words.join('')}>
        {words.map((part, at) => (
          <span key={at}>{part}</span>
        ))}
      </span>
      {/* In its place in a zone too narrow to show which one it is (layoutZone.css). */}
      <span className="tx-layout-preview__short">{index === 0 ? 'Main' : String(index + 1)}</span>
    </div>
  );
}
