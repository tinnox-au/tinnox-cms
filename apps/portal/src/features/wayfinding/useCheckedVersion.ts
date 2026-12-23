import { useCallback, useState } from 'react';
import { isAbort } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useLoad } from '../../hooks/useLoad.ts';
import { checkStoredDocument, type CheckedHere } from '../../lib/wayfinding.ts';

export type CheckedVersion =
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly error: unknown; readonly retry: () => void }
  | { readonly status: 'ready'; readonly data: CheckedHere | null };

/**
 * What the browser's checker finds in a stored version: its public preview and warnings, from
 * `known` when this tab checked it already, else read from the server (`map.write`). Ready with
 * null while no version is asked for.
 *
 * Always about `versionId`: `useLoad` keeps the last answer while the next one is read, and when
 * that read fails, but another version's places must never stand at a publish (T24). A dialog
 * gives its `opening` (`useOpening`), so that each opening reads again and none keeps the failure
 * of the one before.
 */
export function useCheckedVersion(
  mapId: string,
  versionId: string | null,
  known: CheckedHere | null,
  opening = '',
): CheckedVersion {
  const [attempt, setAttempt] = useState(0);
  const asked = `${opening} ${String(attempt)} ${versionId ?? ''}`;
  const load = useCallback(
    async (signal: AbortSignal): Promise<{ of: string; found: CheckedVersion }> => {
      if (versionId === null || known !== null) {
        return { of: asked, found: { status: 'ready', data: known } };
      }
      try {
        const document = await api.getWayfindingVersionDocument(mapId, versionId, signal);
        return { of: asked, found: { status: 'ready', data: checkStoredDocument(document) } };
      } catch (error) {
        if (isAbort(error)) throw error;
        const retry = () => {
          setAttempt((count) => count + 1);
        };
        return { of: asked, found: { status: 'error', error, retry } };
      }
    },
    [mapId, versionId, known, asked],
  );
  const { state } = useLoad(load);
  return state.status === 'ready' && state.data.of === asked
    ? state.data.found
    : { status: 'loading' };
}
