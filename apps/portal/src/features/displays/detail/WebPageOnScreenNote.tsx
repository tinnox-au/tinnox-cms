import type { DisplayDto } from '@tinnox/contracts';
import { useCallback } from 'react';
import { api } from '../../../api/index.ts';
import { useLoad } from '../../../hooks/useLoad.ts';
import { scheduleLayoutIds, schedulePlaylistIds } from '../../../lib/schedules.ts';
import {
  anyHoldsWebPage,
  playlistHoldsWebPage,
  webPageOnScreenNote,
} from '../../../lib/webPages.ts';
import { Banner } from '../../../ui/index.ts';
import type { AssignedPlaylistState } from './useAssignedPlaylist.ts';

export interface WebPageOnScreenNoteProps {
  readonly display: Pick<DisplayDto, 'rotation' | 'contentRect' | 'assignedSchedule'>;
  /**
   * The assigned playlist, a schedule's default or a layout's main zone, read in full, with a
   * layout's zones.
   */
  readonly assigned: AssignedPlaylistState;
}

/** What the schedule's playlists were read to hold, tagged with the schedule. */
interface OthersRead {
  readonly scheduleId: string | null;
  readonly holds: boolean;
}

/**
 * On a rotated screen or one with a content area, says that a web page in its content is shown
 * inside the player's page (CMS-18 section 3, frame mode), where sites that refuse to be framed
 * do not work. The page already reads the assigned playlist in full, and a layout's zones with every
 * playlist's summary, whose `holdsWebPage` judges the other zones; for a schedule the other
 * playlists it names, those of the layouts its events show too, are read here in the same way, only
 * for such a screen. Until that is known, or when it cannot be read, nothing is said: the notice
 * is advice, and the add and edit form of a web page says the same in general. Every answer is
 * tagged with the schedule it was read for, and is used only for that schedule and
 * only while its last read succeeded: `useLoad` keeps an earlier answer while a new one is read
 * and after a read fails, which must never speak for another assignment.
 *
 * Part of the page, not news: the notice is not a live region (`Banner`'s rule).
 */
export function WebPageOnScreenNote({ display, assigned }: WebPageOnScreenNoteProps) {
  const note = webPageOnScreenNote(display);
  const scheduleId = note === null ? null : (display.assignedSchedule?.id ?? null);
  const load = useCallback(
    async (signal: AbortSignal): Promise<OthersRead> => {
      if (scheduleId === null) return { scheduleId, holds: false };
      const [named, playlists] = await Promise.all([
        api
          .getSchedule(scheduleId, signal)
          .then(async (schedule) =>
            schedulePlaylistIds(
              schedule,
              await Promise.all(scheduleLayoutIds(schedule).map((id) => api.getLayout(id, signal))),
            ),
          ),
        api.listPlaylists(signal),
      ]);
      return { scheduleId, holds: anyHoldsWebPage(named, playlists) };
    },
    [scheduleId],
  );
  const others = useLoad(load);
  if (note === null) return null;
  const layout = assigned.status === 'ready' ? assigned.layout : null;
  const holds =
    (assigned.status === 'ready' && playlistHoldsWebPage(assigned.playlist)) ||
    (layout !== null &&
      anyHoldsWebPage(
        layout.zones.map((zone) => zone.playlist.id),
        layout.playlists,
      )) ||
    (others.state.status === 'ready' &&
      others.state.refreshError === null &&
      others.state.data.scheduleId === scheduleId &&
      others.state.data.holds);
  if (!holds) return null;
  return (
    <div data-testid="screen-detail-web-page-note">
      <Banner tone="info" live="off">
        {note}
      </Banner>
    </div>
  );
}
