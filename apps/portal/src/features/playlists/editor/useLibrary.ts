import type { AppDto, MediaListResponse, WayfindingAppDto, WebPageDto } from '@tinnox/contracts';
import { useCallback } from 'react';
import { api } from '../../../api/index.ts';
import { useLoad, type LoadResult } from '../../../hooks/useLoad.ts';
import { useSession } from '../../../session/AuthenticatedSession.tsx';

/** What `LibraryCard` offers, as it takes it. */
export interface Library {
  readonly media: LoadResult<MediaListResponse>;
  readonly apps: LoadResult<AppDto[]>;
  /**
   * The organisation's web pages (CMS-18), or null while its switch is off: then no web page is
   * offered and the kind filter has no "Web pages".
   */
  readonly webPages: LoadResult<WebPageDto[]> | null;
  /**
   * The organisation's Wayfinding apps (CMS-117), or null while its wayfinding is switched off:
   * then no map is offered and the kind filter has no "Wayfinding".
   */
  readonly maps: LoadResult<WayfindingAppDto[]> | null;
}

const loadMedia = (signal: AbortSignal) => api.listMedia(signal);

/**
 * Reads what an organisation can put in a playlist: its media, and the apps, web pages and maps
 * whose switch is on. One that is switched off is not offered; a playlist that holds one keeps it.
 */
export function useLibrary(): Library {
  const {
    webPages: webPagesOn,
    wayfinding: wayfindingOn,
    directory: directoryOn,
  } = useSession().features;
  const media = useLoad(loadMedia);
  const apps = useLoad(
    useCallback(
      async (signal: AbortSignal) => {
        const list = await api.listApps(signal);
        return directoryOn ? list : list.filter((one) => one.content.type !== 'directory');
      },
      [directoryOn],
    ),
  );
  const webPages = useLoad(
    useCallback(
      (signal: AbortSignal) =>
        webPagesOn ? api.listWebPages(signal) : Promise.resolve<WebPageDto[]>([]),
      [webPagesOn],
    ),
  );
  const maps = useLoad(
    useCallback(
      (signal: AbortSignal) =>
        wayfindingOn ? api.listWayfindingApps(signal) : Promise.resolve<WayfindingAppDto[]>([]),
      [wayfindingOn],
    ),
  );
  return { media, apps, webPages: webPagesOn ? webPages : null, maps: wayfindingOn ? maps : null };
}
