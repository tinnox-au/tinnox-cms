import type { DisplayDto } from '@tinnox/contracts';
import { useCallback } from 'react';
import { api } from '../../../api/index.ts';
import { useLoad } from '../../../hooks/useLoad.ts';
import {
  anyHoldsWebPage,
  playlistHoldsWebPage,
  webPageOnScreenNote,
} from '../../../lib/webPages.ts';
import { Banner } from '../../../ui/index.ts';
import type { AssignedPlaylistState } from './useAssignedPlaylist.ts';

export interface WebPageOnScreenNoteProps {
  readonly display: Pick<
    DisplayDto,
    'rotation' | 'contentRect' | 'assignedSchedule' | 'assignedLayout'
  >;
  /** The assigned playlist, a schedule's default or a layout's main zone, read in full. */
  readonly assigned: AssignedPlaylistState;
}

/**
 * On a rotated screen or one with a content area, says that a web page in its content is shown
 * inside the player's page (CMS-18 section 3, frame mode), where sites that refuse to be framed
 * do not work. The page already reads the assigned playlist in full; for a schedule or a layout
 * the other playlists it names are judged by the playlist summaries' `holdsWebPage`, read only
 * for such a screen. Until that is known, or when it cannot be read, nothing is said: the notice
 * is advice, and the add and edit form of a web page says the same in general.
 */
export function WebPageOnScreenNote({ display, assigned }: WebPageOnScreenNoteProps) {
  const note = webPageOnScreenNote(display);
  const scheduleId = note === null ? null : (display.assignedSchedule?.id ?? null);
  const layoutId = note === null ? null : (display.assignedLayout?.id ?? null);
  const load = useCallback(
    async (signal: AbortSignal): Promise<boolean> => {
      if (scheduleId === null && layoutId === null) return false;
      const [named, playlists] = await Promise.all([
        scheduleId !== null
          ? api
              .getSchedule(scheduleId, signal)
              .then((s) => [s.defaultPlaylist.id, ...s.events.map((e) => e.playlist.id)])
          : layoutId !== null
            ? api.getLayout(layoutId, signal).then((l) => l.zones.map((z) => z.playlist.id))
            : [],
        api.listPlaylists(signal),
      ]);
      return anyHoldsWebPage(named, playlists);
    },
    [scheduleId, layoutId],
  );
  const others = useLoad(load);
  if (note === null) return null;
  const holds =
    (assigned.status === 'ready' && playlistHoldsWebPage(assigned.playlist)) ||
    (others.state.status === 'ready' && others.state.data);
  if (!holds) return null;
  return (
    <div data-testid="screen-detail-web-page-note">
      <Banner tone="info" live="polite">
        {note}
      </Banner>
    </div>
  );
}
