import { useCallback } from 'react';
import { isAbort } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useLoad } from '../../hooks/useLoad.ts';
import { checkStoredDocument, type CheckedHere } from '../../lib/wayfinding.ts';

export type CheckedVersion =
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly error: unknown }
  | { readonly status: 'ready'; readonly data: CheckedHere | null };

/**
 * What the browser's checker finds in a stored version: its public preview and warnings, from
 * `known` when this tab checked it already, else read from the server (`map.write`). Ready with
 * null while no version is asked for.
 *
 * Always about `versionId`: `useLoad` keeps the last answer while the next one is read, and when
 * that read fails, but another version's places must never stand at a publish (T24).
 */
export function useCheckedVersion(
  mapId: string,
  versionId: string | null,
  known: CheckedHere | null,
): CheckedVersion {
  const load = useCallback(
    async (signal: AbortSignal): Promise<{ of: string | null; found: CheckedVersion }> => {
      if (versionId === null || known !== null) {
        return { of: versionId, found: { status: 'ready', data: known } };
      }
      try {
        const document = await api.getWayfindingVersionDocument(mapId, versionId, signal);
        return { of: versionId, found: { status: 'ready', data: checkStoredDocument(document) } };
      } catch (error) {
        if (isAbort(error)) throw error;
        return { of: versionId, found: { status: 'error', error } };
      }
    },
    [mapId, versionId, known],
  );
  const { state } = useLoad(load);
  return state.status === 'ready' && state.data.of === versionId
    ? state.data.found
    : { status: 'loading' };
}
