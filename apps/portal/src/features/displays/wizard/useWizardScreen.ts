import type { DisplayDto } from '@tinnox/contracts';
import { useCallback, useRef, useState } from 'react';
import { isAbort } from '../../../api/client.ts';
import { api } from '../../../api/index.ts';
import { useLoad, type LoadState } from '../../../hooks/useLoad.ts';

export type WizardScreenState =
  | { readonly status: 'none' }
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly error: unknown }
  | { readonly status: 'ready'; readonly display: DisplayDto };

export interface WizardScreen {
  readonly state: WizardScreenState;
  /** Replaces the screen with the answer of a save, without a request. */
  readonly set: (display: DisplayDto) => void;
  /** Reads the screen again; on failure the last good answer stays. */
  readonly reload: () => void;
}

/**
 * A failed read, with the screen it was for. useLoad keeps the last failure until the next
 * answer, so without the id a failure for the screen before would show for the next one.
 */
class ScreenReadError extends Error {
  readonly displayId: string;
  readonly failure: unknown;

  constructor(displayId: string, failure: unknown) {
    super('The screen could not be read', { cause: failure });
    this.displayId = displayId;
    this.failure = failure;
  }
}

/** The failure to show for `displayId`, or null when `error` was for another screen. */
function failureFor(error: unknown, displayId: string): { readonly error: unknown } | null {
  if (error instanceof ScreenReadError) {
    return error.displayId === displayId ? { error: error.failure } : null;
  }
  return { error };
}

/** The failure useLoad holds, whether the first read or a later one failed. */
function heldFailure(state: LoadState<DisplayDto | null>): unknown {
  if (state.status === 'error') return state.error;
  return state.status === 'ready' ? state.refreshError : null;
}

/**
 * The screen the wizard works on, named by the address (`?screen=<id>`). The screen the
 * wizard has just created is handed over with `set` before the address names it, so moving
 * on to the next step costs no request and shows no loading state. A screen named only by
 * the address (a reload, a link) is read with `GET /api/displays/:id`, through useLoad: an
 * answer for an earlier address, or one that started before a save, never replaces what is
 * shown (FCX-05).
 */
export function useWizardScreen(displayId: string | null): WizardScreen {
  // The screen `set` handed over, until reload() asks the API again or the address names no
  // screen (a new form). Running the loader twice (StrictMode) gives the same answer.
  const handedOver = useRef<DisplayDto | null>(null);

  const load = useCallback(
    (signal: AbortSignal): Promise<DisplayDto | null> => {
      if (displayId === null) {
        handedOver.current = null;
        return Promise.resolve(null);
      }
      const handed = handedOver.current;
      if (handed?.id === displayId) return Promise.resolve(handed);
      return api.getDisplay(displayId, signal).catch((error: unknown) => {
        throw isAbort(error) ? error : new ScreenReadError(displayId, error);
      });
    },
    [displayId],
  );
  const { state, setData, reload: readAgain } = useLoad(load);
  // The failure on screen when Try again was pressed: the page shows the step loading again
  // until the new attempt answers, instead of the old failure.
  const [retried, setRetried] = useState<unknown>(null);

  const set = useCallback(
    (display: DisplayDto) => {
      handedOver.current = display;
      setData(display);
    },
    [setData],
  );

  const failure = heldFailure(state);
  const reload = useCallback(() => {
    handedOver.current = null;
    setRetried(failure);
    readAgain();
  }, [readAgain, failure]);

  return { state: wizardState(state, displayId, retried), set, reload };
}

/** What the wizard shows, from useLoad's state and the screen the address names. */
function wizardState(
  state: LoadState<DisplayDto | null>,
  displayId: string | null,
  retried: unknown,
): WizardScreenState {
  const shown = state.status === 'ready' ? state.data : null;
  // A screen handed over before the address names it is shown at once.
  if (displayId === null) {
    return shown === null ? { status: 'none' } : { status: 'ready', display: shown };
  }
  if (shown?.id === displayId) return { status: 'ready', display: shown };
  // Another screen (or none) is on screen: this one is loading, or its read failed. A failure
  // that Try again is already answering is loading too.
  const held = heldFailure(state);
  const failed = held === null || held === retried ? null : failureFor(held, displayId);
  return failed === null ? { status: 'loading' } : { status: 'error', error: failed.error };
}
