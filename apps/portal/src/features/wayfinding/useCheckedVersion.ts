import { useCallback } from 'react';
import { isAbort } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useLoad, type LoadState } from '../../hooks/useLoad.ts';
import { checkStoredDocument, type CheckedHere } from '../../lib/wayfinding.ts';

/** The answer of one read, with the version it is of. */
type Read = { readonly versionId: string | null } & (
  { readonly ok: true; readonly checked: CheckedHere | null } | { ok: false; error: unknown }
);

/**
 * What the browser's checker finds in a stored version: its public preview and warnings, from
 * `known` when this tab checked it already, else read from the server (`map.write`). Ready with
 * null while no version is asked for.
 *
 * useLoad keeps its last answer while another version is read, and when that read fails. A member
 * confirms a publish on what is shown here (W4), so an answer is given only for the version asked
 * for: every other is still loading, and a failed read is an error, never the last version.
 */
export function useCheckedVersion(
  mapId: string,
  versionId: string | null,
  known: CheckedHere | null,
): LoadState<CheckedHere | null> {
  const load = useCallback(
    async (signal: AbortSignal): Promise<Read> => {
      if (versionId === null || known !== null) return { versionId, ok: true, checked: known };
      try {
        const document = await api.getWayfindingVersionDocument(mapId, versionId, signal);
        return { versionId, ok: true, checked: checkStoredDocument(document) };
      } catch (error) {
        if (isAbort(error)) throw error;
        return { versionId, ok: false, error };
      }
    },
    [mapId, versionId, known],
  );
  const { state } = useLoad(load);
  if (state.status !== 'ready') return state;
  if (state.data.versionId !== versionId) return { status: 'loading' };
  return state.data.ok
    ? { ...state, data: state.data.checked }
    : { status: 'error', error: state.data.error };
}
