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
  readonly display: Pick<
    DisplayDto,
    'rotation' | 'contentRect' | 'assignedSchedule' | 'assignedLayout'
  >;
  /** The assigned playlist, a schedule's default or a layout's main zone, read in full. */
  readonly assigned: AssignedPlaylistState;
}

/** What the schedule's or layout's playlists were read to hold, tagged with what was read. */
interface OthersRead {
  readonly scheduleId: string | null;
  readonly layoutId: string | null;
  readonly holds: boolean;
}

/**
 * On a rotated screen or one with a content area, says that a web page in its content is shown
 * inside the player's page (CMS-18 section 3, frame mode), where sites that refuse to be framed
 * do not work. The page already reads the assigned playlist in full; for a schedule or a layout
 * the other playlists it names, those of the layouts its events show too, are judged by the playlist summaries' `holdsWebPage`, read only
 * for such a screen. Until that is known, or when it cannot be read, nothing is said: the notice
 * is advice, and the add and edit form of a web page says the same in general. Every answer is
 * tagged with the schedule or layout it was read for, and is used only for that assignment and
 * only while its last read succeeded: `useLoad` keeps an earlier answer while a new one is read
 * and after a read fails, which must never speak for another assignment.
 *
 * Part of the page, not news: the notice is not a live region (`Banner`'s rule).
 */
export function WebPageOnScreenNote({ display, assigned }: WebPageOnScreenNoteProps) {
  const note = webPageOnScreenNote(display);
  const scheduleId = note === null ? null : (display.assignedSchedule?.id ?? null);
  const layoutId = note === null ? null : (display.assignedLayout?.id ?? null);
  const load = useCallback(
    async (signal: AbortSignal): Promise<OthersRead> => {
      if (scheduleId === null && layoutId === null) return { scheduleId, layoutId, holds: false };
      const [named, playlists] = await Promise.all([
        scheduleId !== null
          ? api
              .getSchedule(scheduleId, signal)
              .then(async (schedule) =>
                schedulePlaylistIds(
                  schedule,
                  await Promise.all(
                    scheduleLayoutIds(schedule).map((id) => api.getLayout(id, signal)),
                  ),
                ),
              )
          : layoutId !== null
            ? api.getLayout(layoutId, signal).then((l) => l.zones.map((z) => z.playlist.id))
            : [],
        api.listPlaylists(signal),
      ]);
      return { scheduleId, layoutId, holds: anyHoldsWebPage(named, playlists) };
    },
    [scheduleId, layoutId],
  );
  const others = useLoad(load);
  if (note === null) return null;
  const holds =
    (assigned.status === 'ready' && playlistHoldsWebPage(assigned.playlist)) ||
    (others.state.status === 'ready' &&
      others.state.refreshError === null &&
      others.state.data.scheduleId === scheduleId &&
      others.state.data.layoutId === layoutId &&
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
