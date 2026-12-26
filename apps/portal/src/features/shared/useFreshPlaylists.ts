import { useEffect, useState } from 'react';
import { api } from '../../api/index.ts';
import type { PortalPlaylistSummary } from '../../api/playlistSummary.ts';
import { useReread } from '../../hooks/useReread.ts';

const read = (signal: AbortSignal) => api.listPlaylists(signal);

/**
 * The playlists as last read again, null until then, and how to read them. They are read when the
 * person comes back to this window: "Open playlist" (`PlaylistSelect`) opens a new tab, and what
 * was changed there shows on the return.
 */
export function useFreshPlaylists(): {
  readonly playlists: readonly PortalPlaylistSummary[] | null;
  readonly reread: () => void;
} {
  const [playlists, setPlaylists] = useState<readonly PortalPlaylistSummary[] | null>(null);
  const reread = useReread(read, setPlaylists);
  useEffect(() => {
    window.addEventListener('focus', reread);
    return () => {
      window.removeEventListener('focus', reread);
    };
  }, [reread]);
  return { playlists, reread };
}
