import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import { createDraftStore, type DraftStore } from '../lib/draftSave.ts';

/** What one save sent: handed to `save`, and back with its answer. */
export interface Submitted<S, D, V> {
  /** The draft as it stood when Save was pressed. */
  readonly draft: D;
  /** What the server held when the draft was sent: the base it was edited from. */
  readonly base: S;
  /** What `submit` was given: the draft as the form's checks passed it. */
  readonly value: V;
}

/**
 * Why the last save did not go through. One kind today; a component that shows it switches on
 * `kind`, so the kinds of steps 41a and 41c (see `useDraftSave`) reach every editor.
 */
export interface SaveFailure {
  readonly kind: 'failed';
  readonly error: unknown;
}

export interface DraftSaveOptions<S, D, A, V = void> {
  /**
   * What is being edited, for the leave question ("The changes to “Lobby” ..."); null when it
   * has no name yet. A function when the name is in the draft (a screen not created yet).
   */
  readonly name: string | null | ((draft: D) => string | null);
  /**
   * What the server holds, from the page's own data, so a re-read and another form's answer show
   * through. It is the base of the next save: `onSaved` must put the answer here.
   */
  readonly saved: S;
  /** The form of what is stored. Give a function declared once (module level, or useCallback). */
  readonly draftOf: (saved: S) => D;
  /** Whether saving `draft` would change `saved`. */
  readonly isDirty: (draft: D, saved: S) => boolean;
  /**
   * Sends one save and resolves with the server's answer. The one place a feature writes a
   * draft to the API (lint: tinnox/no-write-outside-draft-save).
   */
  readonly save: (submitted: Submitted<S, D, V>) => Promise<A>;
  /**
   * The save answered: store the answer where `saved` comes from, then say what the page says
   * (a toast, the next step). Not called once the page has gone or turned to another subject:
   * whatever it does belongs to the page. What the rest of the app must learn goes in
   * `onSavedAnywhere`. It runs after the answer has settled the draft and before the render that
   * shows it; the leave guard reads the draft when a navigation starts, so a navigation to
   * another page from here goes through without a question, unless another draft of the page
   * still holds unsaved changes. `form.release()` is not needed for it: that is for leaving with
   * changes that will not be saved (the object was deleted).
   */
  readonly onSaved: (answer: A, submitted: Submitted<S, D, V>) => void;
  /**
   * The save went through, whether the page is still there or not: for what the whole app holds
   * that the change made stale (the push plan and its count, `push.refresh()`). Runs before
   * `onSaved`, also after the person left with "Leave and discard changes" or the page turned to
   * another subject, because the server did change. Never the page's own state, a toast or a
   * navigation: those go in `onSaved`. The hook calls the one given with the save that was sent,
   * not a later render's; if it throws, the throw is reported and the save still settles.
   */
  readonly onSavedAnywhere?: (answer: A, submitted: Submitted<S, D, V>) => void;
  /**
   * The draft to show once the answer has settled the one that was sent. Without it the form
   * shows what is stored. Only for a draft that carries more than the stored object does (the
   * playlist's rendering keys).
   */
  readonly draftAfterSave?: (answer: A, submitted: Submitted<S, D, V>) => D;
  /** The save failed. The hook keeps the failure; this is for field messages and lists to read again. */
  readonly onFailed?: (error: unknown, submitted: Submitted<S, D, V>) => void;
  /** The role may not change this: nothing is taken, nothing is sent, leaving never asks. */
  readonly readOnly?: boolean;
  /**
   * Names the object when the page shows another one without being mounted again (the Add screen
   * wizard, whose address names the screen). A new subject starts from what is stored, and the
   * answer of a save sent for the one before is dropped. A page mounted under a key of its
   * object's id needs none.
   */
  readonly subject?: string;
  /**
   * When leaving asks first. 'unsaved' (the default): while the draft differs from what is
   * stored or a save is pending. 'pending': only while a save is pending, for a choice that
   * costs nothing to make again (a picked row).
   */
  readonly guard?: 'unsaved' | 'pending';
}

const LEAVE: unique symbol = Symbol('draft save: leave state');

/** What `EditorPage` reads to decide whether leaving asks first. */
export interface LeaveState {
  /**
   * Leaving must ask: unsaved changes (see `guard`), or a save that has not answered. As of the
   * render that made this state: for what the page shows (the leave question, the reload
   * listener), never to decide on a navigation, which may come before the next render.
   */
  readonly blocks: boolean;
  /**
   * `blocks`, as the draft is now: read when a navigation starts. It reads the draft's store, so
   * it is true from the moment of the first edit or of `submit`, and false from the moment the
   * answer settled the draft, before React has rendered either.
   */
  readonly blocksNow: () => boolean;
  readonly pending: boolean;
  readonly name: string | null;
  /** True once the page let the next navigation through (`release`). Read when leaving. */
  readonly released: () => boolean;
}

/** Any result of `useDraftSave`, whatever it edits: what `EditorPage` takes. */
export interface AnyDraftSave {
  readonly [LEAVE]: LeaveState;
}

/** The result of `useDraftSave`: what the page keeps and the form's fields take. */
export interface DraftSave<D, V = void> extends AnyDraftSave {
  /** The form as it stands: as edited, or as stored while nothing was changed. */
  readonly draft: D;
  /** Saving would change what is stored. */
  readonly dirty: boolean;
  /** A save was sent and has not answered. */
  readonly pending: boolean;
  /**
   * The form takes no input: a save is pending, or the role may not change this. Every control
   * of the form shows it (`readOnly`, `disabled` or `aria-disabled`, and `draggable={false}`);
   * `edit` refuses whether a control does or not, so no input is ever lost into the draft. The
   * held-save table (apps/portal/src/draftSaves.test.tsx) fails a form with a control in its
   * `formRoot` that still looks usable while the save is pending.
   */
  readonly locked: boolean;
  /** The role may not change this (the page's `readOnly`), for what a form leaves out then. */
  readonly readOnly: boolean;
  /** The failure of the last save, until the next one is sent, the draft is discarded, or it is dismissed. */
  readonly failure: SaveFailure | null;
  /** Replaces the draft. False, and nothing changes, while `locked`. */
  readonly edit: (next: D) => boolean;
  /** Back to what is stored. False, and nothing changes, while a save is pending. */
  readonly discard: () => boolean;
  /** Sends the draft. False, and nothing is sent, while a save is pending or the role may not. */
  readonly submit: (value: V) => boolean;
  readonly dismissFailure: () => void;
  /** Lets the next navigation through without asking, for example after the object was deleted. */
  readonly release: () => void;
}

/** For `EditorPage`: a frame that edits nothing (loading, not found, a failed read). */
export const NOTHING_TO_SAVE: unique symbol = Symbol('nothing to save');

/**
 * For `EditorPage`, until the editor moves to `useDraftSave` (adoption plan step 41): the editor
 * still keeps its own busy flag and `useLeaveGuard`. Only the files of DRAFT_SAVE_BATCHES
 * (scripts/lib/draft-save-map.ts) may use it; it goes when that list is empty.
 */
export const OWN_LEAVE_GUARD_UNTIL_MOVED: unique symbol = Symbol('own leave guard until moved');

/** What `EditorPage` requires: the drafts the page holds, or one of the two markers. */
export type EditorDrafts =
  | readonly [AnyDraftSave, ...AnyDraftSave[]]
  | typeof NOTHING_TO_SAVE
  | typeof OWN_LEAVE_GUARD_UNTIL_MOVED;

/** The drafts of `drafts`; none for either marker. */
export function draftsOf(drafts: EditorDrafts): readonly AnyDraftSave[] {
  return typeof drafts === 'symbol' ? [] : drafts;
}

export function leaveStateOf(draft: AnyDraftSave): LeaveState {
  return draft[LEAVE];
}

/** Whether a save of one of `drafts` has not answered yet: what a `Dialog` holds back for. */
export function savesPending(drafts: readonly AnyDraftSave[] | undefined): boolean {
  return drafts?.some((draft) => draft[LEAVE].pending) === true;
}

/** `release()` on every draft of a page, after the object they edit was deleted. */
export function releaseAll(drafts: readonly { readonly release: () => void }[]): void {
  for (const draft of drafts) draft.release();
}

/**
 * True below an `EditorPage`. The page calls `useDraftSave`, never a tab, a step or a card
 * inside it: those unmount, and their save state with them (FCX-03).
 */
export const InsideEditorPage = createContext(false);

interface Held<D> {
  readonly subject: string;
  readonly store: DraftStore<{ readonly value: D }>;
}

/**
 * One draft and its save, kept by the page (FCX-03 and FCX-04 of
 * docs/reviews/2026-11-17-frontend-round-2; adoption plan step 41). The page calls it once for
 * each form it holds, hands the result to `EditorPage` (`drafts`, required) and to the form.
 *
 * What it holds, so that no editor has to:
 * - The pending state. There is no busy flag to set: `pending` is true from `submit` until the
 *   answer, and a second `submit` meanwhile sends nothing.
 * - No input while a save is pending. The draft changes only through `edit` and `discard`, and
 *   both refuse while it is: the form shows `locked` on its fields, and a field that does not
 *   still cannot change the draft.
 * - An answer settles only the draft that was sent (lib/draftSave.ts). A success puts the form
 *   back to what is stored (the page stores the answer in `onSaved`); a failure keeps the draft,
 *   still unsaved, with `failure` beside it. An answer that arrives after the page has gone, or
 *   has turned to another `subject`, is dropped: no change and no callback of the page, only
 *   `onSavedAnywhere`, which tells the rest of the app (the push plan) that the server changed.
 * - Leave protection. `EditorPage` asks before leaving while any of its drafts has unsaved
 *   changes or a save that has not answered, so protection cannot end before the answer. It
 *   decides when the navigation starts, from the store (`blocksNow`), so it begins with the
 *   first edit or the submit and ends with the answer, in the same task, not a render later.
 *
 * Where the next steps land:
 * - 41a (`WriteErrorNotice`): it takes `failure`. A save whose outcome is unknown
 *   (`isOutcomeUnknown`) becomes its own kind of `SaveFailure`, "unconfirmed", set where this hook
 *   calls `store.fail`; the notice then says so and the page re-reads `saved`.
 * - 41b (`patchOf`): `save` gets `{ draft, base, value }`, the draft that was sent and the base
 *   it was edited from, so the changed fields are worked out there, in one place per form.
 * - 41c (409 `stale` on a whole-document PUT): `base` is the last answer, because `onSaved`
 *   stores it where `saved` comes from, so `base.updatedAt` is the version to send. A `stale`
 *   answer becomes its own kind of `SaveFailure`, beside "unconfirmed".
 */
export function useDraftSave<S, D, A, V = void>(
  options: DraftSaveOptions<S, D, A, V>,
): DraftSave<D, V> {
  if (useContext(InsideEditorPage)) {
    throw new Error(
      'useDraftSave was called inside an <EditorPage>. Call it in the component that renders the <EditorPage>, give the result to its `drafts` prop and pass it down to the form: a tab, a step or a card unmounts, and its save state with it (FCX-03).',
    );
  }
  const { saved, draftOf, isDirty, name } = options;
  const subject = options.subject ?? '';
  const readOnly = options.readOnly === true;
  const guard = options.guard ?? 'unsaved';

  // One store for each subject: another subject starts from what is stored, and the store of the
  // one before, with any save still on its way, is left behind.
  const [held, setHeld] = useState<Held<D>>(() => ({ subject, store: createDraftStore() }));
  let active = held;
  if (held.subject !== subject) {
    active = { subject, store: createDraftStore() };
    setHeld(active);
  }
  const { store } = active;
  // A plain state update, not useSyncExternalStore: the answer of a save changes the store and,
  // in `onSaved`, the page's own state, and both must reach the screen in one render.
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  useEffect(() => store.subscribe(rerender), [store]);
  const snapshot = store.snapshot();

  const latest = useRef({ options, store });
  useLayoutEffect(() => {
    latest.current = { options, store };
  });
  // A layout effect: its cleanup runs in the commit that takes the page away, so an answer that
  // arrives right after it, before React has run the passive effects, is already dropped.
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const released = useRef(false);
  // The draft the last answer settled, while nothing has replaced it: what the server now holds,
  // whatever `saved` says until the page renders the answer it stored in `onSaved`.
  const settled = useRef<object | null>(null);

  /**
   * Whether leaving must ask, as the draft is at this moment, for the leave guard to read when a
   * navigation starts. The store changes in the call that changes it (`edit`, `submit`, the
   * answer), not in a render: nothing here waits for React. `latest` is the options and store of
   * the last commit, written in a layout effect, before the browser can deliver another event;
   * of them only `saved` and `isDirty` are read, for a draft the store holds.
   */
  const blocksNow = (): boolean => {
    const { options: now, store: current } = latest.current;
    if (now.readOnly === true) return false;
    const state = current.snapshot();
    if (state.pending) return true;
    if ((now.guard ?? 'unsaved') !== 'unsaved' || state.draft === null) return false;
    return state.draft !== settled.current && now.isDirty(state.draft.value, now.saved);
  };

  const stored = useMemo(() => draftOf(saved), [draftOf, saved]);
  const draft = snapshot.draft === null ? stored : snapshot.draft.value;
  const dirty = !readOnly && snapshot.draft !== null && isDirty(snapshot.draft.value, saved);
  const { pending } = snapshot;

  const edit = (next: D): boolean => {
    if (readOnly || store.snapshot().pending) return false;
    store.set({ value: next });
    return true;
  };

  const discard = (): boolean => {
    if (store.snapshot().pending) return false;
    store.discard();
    return true;
  };

  const submit = (value: V): boolean => {
    if (readOnly) return false;
    const ticket = store.begin();
    if (ticket === null) return false;
    const sent = store.snapshot().draft;
    const submitted: Submitted<S, D, V> = {
      draft: sent === null ? stored : sent.value,
      base: saved,
      value,
    };
    // The callback of the save that was sent: the page may have turned to another subject by the
    // time it answers, and that subject's callback is not this save's.
    const anywhere = options.onSavedAnywhere;
    /** False once the page has gone or shows another subject: the answer is then dropped. */
    const awaited = () => mounted.current && latest.current.store === store;
    let request: Promise<A>;
    try {
      request = options.save(submitted);
    } catch (error) {
      request = Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    request.then(
      (answer) => {
        try {
          // The server changed whether or not anyone still looks at the page.
          anywhere?.(answer, submitted);
        } finally {
          // Also when `anywhere` threw: the throw is still reported (an unhandled rejection),
          // but the form must not stay pending and locked until a reload.
          if (awaited()) {
            const now = latest.current.options;
            // The draft and, in onSaved, the page's data change in one render, so the form never
            // shows the stored values of before the save.
            const settlement = store.succeed(
              ticket,
              now.draftAfterSave === undefined
                ? null
                : { value: now.draftAfterSave(answer, submitted) },
            );
            if (settlement === 'settled') settled.current = store.snapshot().draft;
            now.onSaved(answer, submitted);
          }
        }
      },
      (error: unknown) => {
        if (!awaited()) return;
        store.fail(ticket, error);
        latest.current.options.onFailed?.(error, submitted);
      },
    );
    return true;
  };

  return {
    draft,
    dirty,
    pending,
    locked: pending || readOnly,
    readOnly,
    failure: snapshot.error === undefined ? null : { kind: 'failed', error: snapshot.error },
    edit,
    discard,
    submit,
    dismissFailure: store.dismissError,
    release: () => {
      released.current = true;
    },
    [LEAVE]: {
      blocks: !readOnly && (pending || (guard === 'unsaved' && dirty)),
      blocksNow,
      pending,
      name: typeof name === 'function' ? name(draft) : name,
      released: () => released.current,
    },
  };
}
