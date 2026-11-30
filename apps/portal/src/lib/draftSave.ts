// The state behind useDraftSave (apps/portal/src/hooks/useDraftSave.ts): one draft, the save
// that is on its way, and the failure of the last one. It holds the rule of FCX-03
// (docs/reviews/2026-11-17-frontend-round-2): an answer settles only the draft that was sent.
// Every change of the draft gets a new revision and a save carries the revision it sent, so an
// answer that finds another revision leaves the draft alone: what is on screen is newer than
// the answer, and still unsaved.
//
// Nothing here refuses input while a save is pending: that is the hook's rule, and the hook is
// the only caller. This file is the second line behind it, so that an edit which did get
// through, by whatever later change, still cannot be overwritten or marked saved.

export interface DraftSnapshot<D, F = unknown> {
  /** The form as edited; null while it is as stored. */
  readonly draft: D | null;
  /** True from `begin` until that save's answer. */
  readonly pending: boolean;
  /** Why the last save failed; `undefined` when it did not, or once it was dismissed. */
  readonly error: F | undefined;
}

/** One save on its way: what `begin` hands out and `succeed` or `fail` takes back. */
export interface SaveTicket {
  readonly save: number;
  /** The revision of the draft that was sent. */
  readonly revision: number;
}

/**
 * What a successful answer did to the draft.
 * - `settled`: the draft was still the one sent, and is now what the caller gave.
 * - `kept`: the draft changed while the save was on its way; it stays, unsaved.
 */
export type SaveSettlement = 'settled' | 'kept';

export interface DraftStore<D, F = unknown> {
  readonly subscribe: (listener: () => void) => () => void;
  readonly snapshot: () => DraftSnapshot<D, F>;
  /** Replaces the draft, whatever is pending. */
  readonly set: (draft: D) => void;
  /** Back to what is stored; the failure goes with the draft it was about. */
  readonly discard: () => void;
  /** Starts a save of the draft as it stands; null while one is pending. */
  readonly begin: () => SaveTicket | null;
  /**
   * The save answered. `after` is the draft to show if it is still the one sent; null for
   * "as stored".
   */
  readonly succeed: (ticket: SaveTicket, after: D | null) => SaveSettlement;
  /** The save failed: the draft stays as it is, with the failure beside it. */
  readonly fail: (ticket: SaveTicket, error: F) => void;
  readonly dismissError: () => void;
}

export function createDraftStore<D, F = unknown>(): DraftStore<D, F> {
  let state: DraftSnapshot<D, F> = { draft: null, pending: false, error: undefined };
  let revision = 0;
  let saves = 0;
  /** The save whose answer is awaited. */
  let awaited: number | null = null;
  const listeners = new Set<() => void>();

  const commit = (next: DraftSnapshot<D, F>) => {
    state = next;
    for (const listener of listeners) listener();
  };
  const take = (ticket: SaveTicket) => {
    if (awaited !== ticket.save) {
      throw new Error('This save was already answered, or is not the one that is pending.');
    }
    awaited = null;
  };

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    snapshot: () => state,
    set: (draft) => {
      revision += 1;
      commit({ ...state, draft });
    },
    discard: () => {
      revision += 1;
      commit({ ...state, draft: null, error: undefined });
    },
    begin: () => {
      if (awaited !== null) return null;
      saves += 1;
      awaited = saves;
      commit({ ...state, pending: true, error: undefined });
      return { save: saves, revision };
    },
    succeed: (ticket, after) => {
      take(ticket);
      if (revision !== ticket.revision) {
        // Edited since it was sent: what is on screen is newer than the answer, and not saved.
        commit({ ...state, pending: false });
        return 'kept';
      }
      revision += 1;
      commit({ draft: after, pending: false, error: undefined });
      return 'settled';
    },
    fail: (ticket, error) => {
      take(ticket);
      commit({ ...state, pending: false, error });
    },
    dismissError: () => {
      if (state.error !== undefined) commit({ ...state, error: undefined });
    },
  };
}
