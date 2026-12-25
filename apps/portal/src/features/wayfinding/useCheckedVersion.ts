import { useCallback, useState } from 'react';
import { api } from '../../api/index.ts';
import { checkStoredDocument, type CheckedHere } from '../../lib/wayfinding.ts';
import { useReadAtOpening } from './useReadAtOpening.ts';

export type CheckedVersion =
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly error: unknown; readonly retry: () => void }
  | { readonly status: 'ready'; readonly data: CheckedHere | null };

/**
 * What the browser's checker finds in a stored version: its public preview and warnings, from
 * `known` when this tab checked it already, else read from the server (`map.write`). Ready with
 * null while no version is asked for.
 *
 * Always about `versionId`: another version's places must never stand at a publish (T24), so the
 * answer is asked for under a name that holds the version (`useReadAtOpening` drops one given
 * under another name). A dialog gives its `opening` (`useOpening`), so that each opening reads
 * again and none keeps the failure of the one before; "Try again" is another name too.
 */
export function useCheckedVersion(
  mapId: string,
  versionId: string | null,
  known: CheckedHere | null,
  opening = '',
): CheckedVersion {
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => {
    setAttempt((count) => count + 1);
  }, []);
  const read = useCallback(
    async (signal: AbortSignal): Promise<CheckedHere | null> =>
      versionId === null || known !== null
        ? known
        : checkStoredDocument(await api.getWayfindingVersionDocument(mapId, versionId, signal)),
    [mapId, versionId, known],
  );
  const found = useReadAtOpening(true, `${opening} ${String(attempt)} ${versionId ?? ''}`, read);
  if (found.status === 'error') return { ...found, retry };
  return found.status === 'ready' ? { status: 'ready', data: found.data } : found;
}
