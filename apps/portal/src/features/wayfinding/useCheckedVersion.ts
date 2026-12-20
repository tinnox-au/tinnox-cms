import { useCallback } from 'react';
import { api } from '../../api/index.ts';
import { useLoad, type LoadState } from '../../hooks/useLoad.ts';
import { checkStoredDocument, type CheckedHere } from '../../lib/wayfinding.ts';

/**
 * What the browser's checker finds in a stored version: its public preview and warnings, from
 * `known` when this tab checked it already, else read from the server (`map.write`). Ready with
 * null while no version is asked for.
 */
export function useCheckedVersion(
  mapId: string,
  versionId: string | null,
  known: CheckedHere | null,
): LoadState<CheckedHere | null> {
  const load = useCallback(
    async (signal: AbortSignal) =>
      versionId === null || known !== null
        ? known
        : checkStoredDocument(await api.getWayfindingVersionDocument(mapId, versionId, signal)),
    [mapId, versionId, known],
  );
  return useLoad(load).state;
}
