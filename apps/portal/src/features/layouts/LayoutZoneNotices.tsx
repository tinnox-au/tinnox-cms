import { useMemo } from 'react';
import type { PortalPlaylistSummary } from '../../api/playlistSummary.ts';
import { VIDEO_IN_ZONES_NOTE, videoZoneCount, type LayoutDraft } from '../../lib/layouts.ts';
import {
  MAPS_IN_TWO_ZONES,
  touchWithWebNote,
  wayfindingZoneCount,
} from '../../lib/wayfindingApps.ts';
import {
  WEB_PAGE_IN_ZONE_NOTE,
  WEB_PAGES_IN_TWO_ZONES,
  webPageZoneCount,
} from '../../lib/webPages.ts';
import { Banner } from '../../ui/index.ts';

export interface LayoutZoneNoticesProps {
  readonly zones: LayoutDraft['zones'];
  readonly playlists: readonly PortalPlaylistSummary[];
}

/** What the playlists chosen for the zones mean together: web pages, maps, touch and videos. */
export function LayoutZoneNotices({ zones, playlists }: LayoutZoneNoticesProps) {
  const webZones = useMemo(() => webPageZoneCount(zones, playlists), [zones, playlists]);
  const mapZones = useMemo(() => wayfindingZoneCount(zones, playlists), [zones, playlists]);
  const videoZones = videoZoneCount(zones, playlists);
  const touchWithWeb = touchWithWebNote(
    'layout',
    playlists.filter((one) => zones.some((zone) => zone.playlistId === one.id)),
  );
  return (
    <>
      {webZones > 1 ? (
        <div data-testid="layout-web-zones">
          <Banner tone="warn" live="polite">
            {WEB_PAGES_IN_TWO_ZONES}
          </Banner>
        </div>
      ) : webZones === 1 ? (
        <div data-testid="layout-web-zone">
          <Banner tone="info" live="polite">
            {WEB_PAGE_IN_ZONE_NOTE}
          </Banner>
        </div>
      ) : null}
      {mapZones > 1 && (
        <div data-testid="layout-map-zones">
          <Banner tone="warn" live="polite">
            {MAPS_IN_TWO_ZONES}
          </Banner>
        </div>
      )}
      {touchWithWeb !== null && (
        <div data-testid="layout-touch-web">
          <Banner tone="warn" live="polite">
            {touchWithWeb}
          </Banner>
        </div>
      )}
      {videoZones > 1 && (
        <div data-testid="layout-video-zones">
          <Banner tone="info" live="polite">
            {VIDEO_IN_ZONES_NOTE}
          </Banner>
        </div>
      )}
    </>
  );
}
