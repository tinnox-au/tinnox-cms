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
 * it under a key of the map: another map then starts from loading. Another version of the same
 * map, and a new `readSeq` (the same version read again), keep what was read until the answer,
 * and a failure of such a read is the state's `refreshError`: say it, the data is the old one.
 */
export function usePublicPart(
  mapId: string,
  versionId: string,
  readSeq = 0,
): LoadState<PublicPart> {
  const load = useCallback(
    async (signal: AbortSignal) => {
      void readSeq;
      return publicPartOf(await api.getWayfindingVersionDocument(mapId, versionId, signal));
    },
    [mapId, versionId, readSeq],
  );
  return useLoad(load).state;
}
