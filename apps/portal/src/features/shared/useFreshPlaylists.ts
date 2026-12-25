import { useEffect, useState } from 'react';
import { api } from '../../api/index.ts';
import type { PortalPlaylistSummary } from '../../api/playlistSummary.ts';
import { useReread } from '../../hooks/useReread.ts';

const read = (signal: AbortSignal) => api.listPlaylists(signal);

/**
 * The playlists as read when the person last came back to this window, null until then. "Open
 * playlist" (`PlaylistSelect`) opens a new tab: what was changed there shows on the return.
 */
export function useFreshPlaylists(): readonly PortalPlaylistSummary[] | null {
  const [playlists, setPlaylists] = useState<readonly PortalPlaylistSummary[] | null>(null);
  const reread = useReread(read, setPlaylists);
  useEffect(() => {
    window.addEventListener('focus', reread);
    return () => {
      window.removeEventListener('focus', reread);
    };
  }, [reread]);
  return playlists;
}
