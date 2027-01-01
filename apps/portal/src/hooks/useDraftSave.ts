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
import { writeFailureOf, type SaveFailure } from '../lib/writeFailure.ts';

export type { SaveFailure };

/** What one save sent: handed to `save`, and back with its answer. */
export interface Submitted<S, D, V> {
  /** The draft as it stood when Save was pressed. */
  readonly draft: D;
  /**
   * What the server held when the draft was sent (`saved` then): the object a save is sent for
   * (its id), and what a save that sends nothing answers. Never what a draft of typed fields
   * compares with: that is `editedFrom`. Only a pick made and sent in one press (the content
   * card, a picker) compares with it, since it is what the page showed at that press.
   */
  readonly base: S;
  /**
   * The version the draft was edited from: `saved` as it stood when the draft last did not
   * differ from it, or the version a re-read brought in that equals the draft of a save whose
   * answer was lost (that save did go through). The same as `base` unless `saved` moved under
   * unsaved changes (another form's answer, a re-read), and then the older one. A PATCH sends the
   * fields of the draft that differ from it (`patchOf(fieldsOf(editedFrom), value)`), so a field
   * the person did not touch is never sent back over what someone else saved since; a
   * whole-document PUT names it as its version (D24), so a save never replaces a change the
   * person never saw. The held-save table fails a form that compares with `base` instead.
   */
  readonly editedFrom: S;
  /** What `submit` was given: the draft as the form's checks passed it. */
  readonly value: V;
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
  /**
   * The answer of a save was lost (SCR-11): the server may or may not have made the change, so
   * the hook keeps the draft, sets a failure of kind 'unconfirmed' and calls this to read again
   * what the server holds. Also called by `reloadCurrent`, after a 409 `stale`, once the person
   * has chosen to drop the draft, which goes when `saved` moves. An editor reads its object again (`saved` follows; if the
   * change was made, the draft equals what is stored and is no longer unsaved, and if not it is
   * still there to send, still naming the version it was edited from, so a change someone else
   * made meanwhile answers 409 `stale` instead of being replaced: D24). A dialog on a list page reads the list again; a create dialog the list it creates
   * into, since it cannot know whether the object exists (WriteErrorNotice says to look there
   * first). Never sends the save again: a write without an Idempotency-Key could run twice.
   * Also called once when `readOnly` ends: the page may have been open for long.
   */
  readonly reread: () => void;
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

/**
 * The result of `useDraftSave`: what the page keeps and the form's fields take. `S` is the stored
 * object, for `editedFrom`; a form that does not read it leaves it out.
 */
export interface DraftSave<D, V = void, S = unknown> extends AnyDraftSave {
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
  /**
   * The failure of the last save, until the next one is sent, the draft is discarded, or it is
   * dismissed: refused, unconfirmed when its answer was lost, or stale when a whole-document save
   * named a version the server no longer holds (D24). Shown by WriteErrorNotice
   * (ui/WriteErrorNotice.tsx), which tells them apart (lint: tinnox/write-error-notice).
   */
  readonly failure: SaveFailure | null;
  /** Replaces the draft. False, and nothing changes, while `locked`. */
  readonly edit: (next: D) => boolean;
  /** Back to what is stored. False, and nothing changes, while a save is pending. */
  readonly discard: () => boolean;
  /**
   * After a 409 `stale` (D24): calls `reread`, and once it has answered (`saved` moved) drops the
   * draft and its failure, so the form shows the version the server holds now and the next save
   * names it. Until then the draft and the notice stay, so a read that fails loses nothing and
   * the person can load again. An edit, a discard or a save before the re-read answers calls the
   * reload off: the draft stays, still edited from the version it was, and is refused as stale in
   * turn. `onDropped` runs only when the draft is dropped. Given to WriteErrorNotice as `onReload`,
   * which asks first. False, and nothing is read, while a save is pending.
   */
  readonly reloadCurrent: (onDropped?: () => void) => boolean;
  /**
   * The version the draft was edited from, as a save sent now would be handed it
   * (`Submitted.editedFrom`): `saved` while the draft does not differ from it. For a form whose
   * checks on Save look only at the fields the person changed (the media details page, the app
   * editor): checked against `saved`, a field that moved under the draft (another form's answer,
   * a re-read) counts as changed, and an old value the form merely shows could block the save
   * (BEH-1 of the group E review). Read it in the handler of Save, never in a render.
   */
  readonly editedFrom: () => S;
  /** Sends the draft. False, and nothing is sent, while a save is pending or the role may not. */
  readonly submit: (value: V) => boolean;
  readonly dismissFailure: () => void;
  /** Lets the next navigation through without asking, for example after the object was deleted. */
  readonly release: () => void;
}

/** For `EditorPage`: a frame that edits nothing (loading, not found, a failed read). */
export const NOTHING_TO_SAVE: unique symbol = Symbol('nothing to save');

/** What `EditorPage` requires: the drafts the page holds, or the marker of a frame with none. */
export type EditorDrafts = readonly [AnyDraftSave, ...AnyDraftSave[]] | typeof NOTHING_TO_SAVE;

/** The drafts of `drafts`; none for the marker. */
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
  readonly store: DraftStore<{ readonly value: D }, SaveFailure>;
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
 * - 41a (built): `failure` is refused or unconfirmed (`writeFailureOf`, lib/writeFailure.ts), set
 *   where this hook calls `store.fail`; after an unconfirmed one the hook calls `reread`, and
 *   WriteErrorNotice (ui/WriteErrorNotice.tsx) says the change could not be confirmed.
 * - 41b (built): a PATCH sends only the fields the person changed (EAX-07, D24).
 *   `patchOf(fieldsOf(editedFrom), value)` (lib/patchOf.ts) makes the only body the PATCH
 *   methods of the API client take, from the `editedFrom` handed to `save`: `saved` can move
 *   under unsaved changes (another form of the page saved, a re-read), and a field the person
 *   did not touch then differs from it, but not from `editedFrom`. Where a form must know when
 *   Save is pressed that nothing changed (to discard or close instead), it checks the draft
 *   against `saved`, what it shows as stored; that decides only whether to send. A form whose
 *   checks look only at the fields that changed checks them against `editedFrom()`, the version
 *   `save` will be handed, so a field that moved under the draft is not checked. A form that
 *   keeps the object as its dialog opened (`useAtOpening`) and a pick sent in the press that
 *   makes it have no older version to tell apart. `sendChanges` sends nothing when nothing
 *   changed, and answers `base`.
 *   A field the person did not touch that changed under the draft shows its old value until
 *   the save (D24): residual RES-56 in docs/security/controls.json.
 * - 41c (built; 409 `stale` on a whole-document PUT and on an app's content, D24): the playlist,
 *   schedule, layout and app editors give `editedFrom` to the API client, which sends its
 *   `updatedAt` as `expectedUpdatedAt`. It is `saved` as it stood when the draft last equalled it:
 *   the last answer, because `onSaved` stores it where `saved` comes from, but never a version
 *   that a re-read brought in under unsaved changes, which the person has not seen, unless it
 *   equals the draft of their own save whose answer was lost: that save went through, so the
 *   version is theirs. A `stale` answer is its own kind of `SaveFailure`: the draft stays, and
 *   `reloadCurrent` reads the current version once the person chooses it, and drops the draft
 *   when that read has answered. A screen's working hours do the same with the hours themselves
 *   (`patchWorkingHours`).
 *   A save of any of these sent before the re-read brought the person's own lost version names the
 *   old one and is refused 409 `stale`: residual RES-57 in docs/security/controls.json.
 */
export function useDraftSave<S, D, A, V = void>(
  options: DraftSaveOptions<S, D, A, V>,
): DraftSave<D, V, S> {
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
  const [held, setHeld] = useState<Held<D>>(() => ({
    subject,
    store: createDraftStore<{ readonly value: D }, SaveFailure>(),
  }));
  let active = held;
  if (held.subject !== subject) {
    active = { subject, store: createDraftStore<{ readonly value: D }, SaveFailure>() };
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
  // A form that opened read-only and may be changed now (useCanOnceGiven) shows `saved` as the page
  // read it then, perhaps hours ago, and a save could send back what someone else changed since:
  // what the server holds is read again. The fields are not held until it answers, because a read
  // that fails shows nothing (RES-59) and would leave them locked.
  const wasReadOnly = useRef(readOnly);
  useEffect(() => {
    if (wasReadOnly.current && !readOnly) latest.current.options.reread();
    wasReadOnly.current = readOnly;
  }, [readOnly]);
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

  // `saved` as the last committed render showed it while the draft did not differ from it: the
  // version the person edited from (D24). A re-read that moves `saved` under unsaved changes
  // does not move it, because the person has not seen that version; a draft that comes to equal
  // what is stored (after a save, or a re-read that finds a lost save did commit) does.
  const editedFrom = useRef(saved);
  // The draft of the last save whose answer was lost, and the store it was sent from, until a
  // version that equals it arrives or a later save answers. A re-read that brings such a version
  // brings the person's own save, which did go through: the draft is then edited from it, also
  // when they edited on before it arrived (BEH-2), so their next save does not name the version
  // before their own and get refused as stale.
  const lost = useRef<{ readonly draft: D; readonly store: typeof store } | null>(null);
  useLayoutEffect(() => {
    const own = lost.current;
    if (own !== null && own.store === store && !isDirty(own.draft, saved)) {
      lost.current = null;
      editedFrom.current = saved;
    } else if (!dirty) editedFrom.current = saved;
  });

  // Set by `reloadCurrent`: the `saved` it was pressed on, and the store it was for. The draft and
  // its 'stale' failure stay until `saved` moves (the re-read answered), so a read that fails
  // loses nothing and the notice, with its "Load the current version", stays. An edit, a discard
  // or a save meanwhile calls it off: the person went on with the draft.
  const reloading = useRef<{
    readonly from: S;
    readonly store: typeof store;
    readonly onDropped: (() => void) | undefined;
  } | null>(null);
  useLayoutEffect(() => {
    const asked = reloading.current;
    if (asked === null || asked.from === saved) return;
    reloading.current = null;
    if (asked.store !== store || store.snapshot().pending) return;
    store.discard();
    asked.onDropped?.();
  });

  const edit = (next: D): boolean => {
    if (readOnly || store.snapshot().pending) return false;
    reloading.current = null;
    store.set({ value: next });
    return true;
  };

  const discard = (): boolean => {
    if (store.snapshot().pending) return false;
    reloading.current = null;
    store.discard();
    return true;
  };

  const reloadCurrent = (onDropped?: () => void): boolean => {
    if (store.snapshot().pending) return false;
    reloading.current = { from: saved, store, onDropped };
    latest.current.options.reread();
    return true;
  };

  // A draft that equals what is stored is a draft of it; one that differs, of the version it was
  // edited from. What `submit` hands `save`, and what `editedFrom()` gives the form's checks.
  const editedFromNow = (): S => {
    const current = store.snapshot().draft;
    return current !== null && isDirty(current.value, saved) ? editedFrom.current : saved;
  };

  const submit = (value: V): boolean => {
    if (readOnly) return false;
    const from = editedFromNow();
    const ticket = store.begin();
    if (ticket === null) return false;
    reloading.current = null;
    const sent = store.snapshot().draft;
    const submitted: Submitted<S, D, V> = {
      draft: sent === null ? stored : sent.value,
      base: saved,
      editedFrom: from,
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
            // This save's answer carries the version from now on: a lost one before it is past.
            lost.current = null;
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
        // The one place a failure is recorded: a lost answer is unconfirmed, never refused.
        const failure = writeFailureOf(error);
        store.fail(ticket, failure);
        const now = latest.current.options;
        now.onFailed?.(error, submitted);
        if (failure.kind === 'unconfirmed') {
          lost.current = { draft: submitted.draft, store };
          now.reread();
        }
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
    failure: snapshot.error ?? null,
    edit,
    discard,
    reloadCurrent,
    editedFrom: editedFromNow,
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

/**
 * Something begun on a page that is in no draft yet, such as an outline that is not applied: leaving
 * asks for it as for a draft. It has no save of its own.
 */
export const unappliedWork = (name: string, begun: boolean): AnyDraftSave => ({
  [LEAVE]: {
    name,
    blocks: begun,
    blocksNow: () => begun,
    pending: false,
    released: () => false,
  },
});
