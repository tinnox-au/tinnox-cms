import { useCallback } from 'react';
import { isAbort } from '../../api/client.ts';
import { useLoad, type LoadState } from '../../hooks/useLoad.ts';

type Read<T> = { readonly opening: string } & (
  { readonly ok: true; readonly data: T } | { readonly ok: false; readonly error: unknown }
);

/**
 * What `read` answers, asked when a dialog opens and again at each opening (`opening`, from
 * `useOpening`); nothing is read while it is closed. useLoad keeps its last answer, so one of an
 * earlier opening counts as still loading (see `useCheckedVersion`). `read` keeps its identity.
 */
export function useReadAtOpening<T>(
  open: boolean,
  opening: string,
  read: (signal: AbortSignal) => Promise<T>,
): LoadState<T> {
  const load = useCallback(
    async (signal: AbortSignal): Promise<Read<T>> => {
      // Closed: nothing to read, and the last opening's words stay while the dialog fades out.
      if (!open) return new Promise<Read<T>>(() => undefined);
      try {
        return { opening, ok: true, data: await read(signal) };
      } catch (error) {
        if (isAbort(error)) throw error;
        return { opening, ok: false, error };
      }
    },
    [open, opening, read],
  );
  const { state } = useLoad(load);
  if (state.status !== 'ready') return state;
  if (state.data.opening !== opening) return { status: 'loading' };
  return state.data.ok
    ? { ...state, data: state.data.data }
    : { status: 'error', error: state.data.error };
}
