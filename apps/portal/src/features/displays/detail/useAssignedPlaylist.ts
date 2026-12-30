import type { DisplayDto } from '@tinnox/contracts';
import { useCallback, useMemo } from 'react';
import { isAbort } from '../../../api/client.ts';
import { api } from '../../../api/index.ts';
import { useLoad } from '../../../hooks/useLoad.ts';
import {
  AssignedReadError,
  assignedPlaylistStateOf,
  assignmentKey,
  type AssignedLayoutRead,
  type AssignedPlaylistState,
  type AssignedRead,
} from '../../../lib/screenDetail.ts';

export type { AssignedPlaylistState };

export interface AssignedPlaylist {
  readonly state: AssignedPlaylistState;
  readonly reload: () => void;
}

async function readLayout(id: string, signal: AbortSignal): Promise<AssignedLayoutRead> {
  const [{ zones }, playlists] = await Promise.all([
    api.getLayout(id, signal),
    api.listPlaylists(signal),
  ]);
  return { zones, playlists };
}

/**
 * The playlist assigned to a screen, the default playlist of its schedule or the main zone's
 * playlist of its layout, read in full so
 * the page can show its first item and its length. With a layout its zones and the playlists'
 * summaries are read with it, as one answer, for the preview. Read again whenever the assignment
 * changes. Every answer and every failure carries what it was read for (`assignmentKey`), so a
 * failed read of a new assignment shows its error and retry instead of waiting behind the previous
 * assignment's answer.
 */
export function useAssignedPlaylist(
  display: Pick<
    DisplayDto,
    'assignedPlaylist' | 'assignedSchedule' | 'assignedLayout' | 'defaultFit'
  >,
): AssignedPlaylist {
  // shortcut: with a schedule the preview shows the default playlist only; add a "what plays at" preview (SCH-08) with the week view.
  const playlistId =
    display.assignedPlaylist?.id ??
    display.assignedSchedule?.defaultPlaylist.id ??
    display.assignedLayout?.mainPlaylist.id ??
    null;
  const layoutId = display.assignedLayout?.id ?? null;
  const key = assignmentKey(playlistId, layoutId);
  const load = useCallback(
    async (signal: AbortSignal): Promise<AssignedRead | null> => {
      if (playlistId === null || key === null) return null;
      try {
        const [playlist, layout] = await Promise.all([
          api.getPlaylist(playlistId, signal),
          layoutId === null ? null : readLayout(layoutId, signal),
        ]);
        return { key, playlist, layout };
      } catch (error) {
        if (isAbort(error)) throw error;
        throw new AssignedReadError(key, error);
      }
    },
    [playlistId, layoutId, key],
  );
  const { state, reload } = useLoad(load);
  const defaultFit = display.defaultFit;

  const result = useMemo(
    () => assignedPlaylistStateOf(key, state, defaultFit),
    [key, state, defaultFit],
  );

  return { state: result, reload };
}
