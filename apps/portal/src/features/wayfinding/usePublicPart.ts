import { useCallback } from 'react';
import { api } from '../../api/index.ts';
import { useLoad, type LoadState } from '../../hooks/useLoad.ts';
import { publicPartOf, type PublicPart } from '../../lib/wayfinding.ts';

/**
 * The public part of a map's published version: the document a screen draws and the places a
 * Wayfinding app may name. Read from the server (`map.write`, which every role that may save a
 * Wayfinding app has) and derived in the browser. The whole document, hidden features included,
 * is in this tab's memory while it is read, as in the publish preview; what is derived from it,
 * and so all that is drawn, listed or offered, is the public part only. Mount
 * it under a key of the map and its published version: a new load keeps the old data meanwhile.
 */
export function usePublicPart(mapId: string, versionId: string): LoadState<PublicPart> {
  const load = useCallback(
    async (signal: AbortSignal) =>
      publicPartOf(await api.getWayfindingVersionDocument(mapId, versionId, signal)),
    [mapId, versionId],
  );
  return useLoad(load).state;
}
