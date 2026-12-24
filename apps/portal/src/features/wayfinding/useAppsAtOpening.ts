import type { WayfindingAppDto } from '@tinnox/contracts';
import { useCallback } from 'react';
import { isAbort } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useLoad, type LoadState } from '../../hooks/useLoad.ts';

type Read = { readonly opening: string } & (
  | { readonly ok: true; readonly apps: readonly WayfindingAppDto[] }
  | { readonly ok: false; readonly error: unknown }
);

/**
 * The organisation's Wayfinding apps, read when a dialog opens and again at each opening
 * (`opening`, from `useOpening`); nothing is read while it is closed. useLoad keeps its last
 * answer, so one of an earlier opening counts as still loading (see `useCheckedVersion`).
 */
export function useAppsAtOpening(
  open: boolean,
  opening: string,
): LoadState<readonly WayfindingAppDto[]> {
  const load = useCallback(
    async (signal: AbortSignal): Promise<Read> => {
      // Closed: nothing to read, and the last opening's words stay while the dialog fades out.
      if (!open) return new Promise<Read>(() => undefined);
      try {
        return { opening, ok: true, apps: await api.listWayfindingApps(signal) };
      } catch (error) {
        if (isAbort(error)) throw error;
        return { opening, ok: false, error };
      }
    },
    [open, opening],
  );
  const { state } = useLoad(load);
  if (state.status !== 'ready') return state;
  if (state.data.opening !== opening) return { status: 'loading' };
  return state.data.ok
    ? { ...state, data: state.data.apps }
    : { status: 'error', error: state.data.error };
}
