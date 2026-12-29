// How a portal form saves a draft (FCX-03, FCX-04; adoption plan steps 41 and 41a), and the list
// of files that did not yet: since step 41a the list is EMPTY, every portal file saves through
// useDraftSave (apps/portal/src/hooks/useDraftSave.ts), and tinnox/no-write-outside-draft-save
// (scripts/eslint-rules/no-write-outside-draft-save.ts) holds the whole portal.
// scripts/lib/draft-save-lint.test.ts fails any file the rule reports and any entry here: a new
// form is written on useDraftSave, with its row in the held-save table
// (apps/portal/src/draftSaves.test-support.tsx, DRAFT_SAVE_CASES), never added to the list.
//
// How a form saves, the recipe each file followed as it moved. The playlist editor, the screen
// page and the Add screen wizard are the worked examples of an editor; CreateAppDialog,
// TagsDialog, AddToPlaylist and useTags.ts (useNewTag) those of a dialog, a bulk dialog, a
// read-then-replace and an inline create:
//   1. The component that renders <EditorPage> calls useDraftSave once for each form it holds
//      (a custom hook it calls is fine: useScreenDrafts, useWizardDrafts, useAssignToScreens,
//      useAddToPlaylist). A dialog on a page with no EditorPage calls it itself. Never a tab, a
//      step or a card inside an EditorPage: the hook throws there.
//   2. The API write goes into the `save` option, and nothing else of the call writes (lint).
//      What the whole app must learn of a save that went through (`push.refresh`) goes into
//      `onSavedAnywhere`, which runs even after the page was left; what the page does with the
//      answer (store it, toast, next step) into `onSaved`, which does not; server field messages
//      into `onFailed`, `error.details` handed to a call only (lint: tinnox/write-error-notice
//      counts any other read of the error there, the details read for whether they are empty,
//      which is the lost answer, or a setter that reads none, as a hand-made notice when an
//      ErrorNotice or a danger Banner shows its state). A navigation away in `onSaved` comes after `form.release()` on a page
//      with an EditorPage (a dialog on a list page has no leave guard to release). `reread`
//      (required, step 41a) reads again what the server holds after a save whose answer was lost
//      (Reread below). A whole-document save (replacePlaylist, replaceSchedule, replaceLayout,
//      patchApp; step 41c, D24) names the `editedFrom` that `save` is handed, never its `base`: after a
//      re-read under unsaved changes `base` is a version the person never saw, and naming it
//      would replace that change instead of answering 409 stale. A PATCH builds its body from
//      `editedFrom` too, `patchOf(fieldsOf(editedFrom), value)`, never from `base`: `saved` moves
//      under unsaved changes (another form of the page saved, a re-read), and a field the person
//      did not touch then differs from `base` and would go back over what someone else saved
//      since. `base` is for the id, for the answer of a save that sends nothing, and for a pick
//      sent in the press that makes it (the content card), which compares with what the page
//      showed. Where Save must know that nothing changed, the form checks the draft against
//      `saved`; that decides only whether to send. Checks that look only at the fields that
//      changed (the media details page, the app editor) look at `form.editedFrom()`, the version
//      `save` is handed, so a field that moved under the draft is not refused. The held-save
//      table's 'reload' rows fail an editor that names `base`, its 'moved under the draft' case
//      (`patch.movedUnder`) a PATCH form that compares with it, and UNTOUCHED_CHECK_CASES a form
//      whose checks on Save do.
//   3. The form takes the result: `form.draft`, `form.edit(next)`, `form.submit(value)`,
//      `form.discard()`, `form.pending` for the Save button, `form.locked` for EVERY other
//      control that changes the draft (fields, buttons that add, move or remove, menus, drag
//      handles and drop targets, the Discard button: `disabled`, `readOnly` or `aria-disabled`,
//      and `draggable={!form.locked}`), `form.failure` for <WriteErrorNotice> (ui/, step 41a;
//      lint: tinnox/write-error-notice), never taken apart into an ErrorNotice. The busy flag,
//      the error state and the draft state go. The row's `formRoot` in DRAFT_SAVE_CASES
//      fails any control in it that still looks usable while the save is pending; a control
//      that changes no draft (a search, a filter, a push) is named in `freeWhilePending`.
//   4. <EditorPage drafts={[form]}>; `form.release()` after a deletion.
// Dialogs (decided with batches 4, 6, 7 and 8; the held-save table checks each point):
//   a. A dialog gives its forms to <Dialog drafts={[form]}> (and the pickers'
//      `drafts`), never a hand-set `busy`: while a save is pending the close button, Escape and a
//      backdrop press are refused and the browser asks before a reload, so the replacement is no
//      weaker than `busy` was. Dialog holds no navigation inside the portal: a router takes one
//      blocker, which EditorPage or a page's own guard (the media library's uploads) already
//      holds, and the modal leaves only the browser's Back, after which the hook drops the
//      answer. A dialog cannot forget it: the held-save table presses Escape three times
//      (Chromium closes a <dialog> itself on a repeated Escape; ModalSurface refuses it), tries
//      the close button and fires `beforeunload` on every row whose save button sits in a
//      <dialog>, and a dialog that kept `busy` alone fails there. `pageGuard: false` is only for
//      such a row: one whose save is not in a <dialog> fails if it says so. A control of the
//      dialog that belongs to a second form (the move dialog's "New folder") is held by the
//      first form's lock too, and a row opens it before saving.
//   b. Each opening starts fresh: `subject: useOpening(open)` (hooks/useOpening.ts). A new
//      subject starts from what is stored with no failure, and drops the answer of a save sent in
//      an earlier opening; what the dialog works on is read once per opening with
//      `saved: useAtOpening(subject, items)`, so a list read again or emptied as the dialog
//      closes does not change it. The form's own check messages live in the draft
//      (`{ name, problem }`), so they start fresh with it; no reset-on-open code stays.
//   c. A dialog or a card that renders inside an EditorPage (AssignPicker, the media editor's "Add
//      to playlist", the pickers' "Create tag" and "New folder" on the screen page and the media
//      editor) cannot call the hook: the page calls it (through a hook of the piece's file:
//      useAssignToScreens, useAddToPlaylist, useNewTag, useNewFolder), adds the result to its
//      EditorPage `drafts` and hands it down, as batch 3 did for the content card.
//   d. A bulk save is one draft and N requests: `save` runs them one after another
//      (runInSequence) and resolves with the BulkOutcome, so an item that failed is an answer,
//      not a throw, and `failure` stays for a save that could not run at all. `draftAfterSave`
//      keeps what the form shows after a partial failure in the draft (the failed run, with the
//      selection and the chosen value unchanged, as before), and "Try again" submits the failed
//      items with the earlier outcome. A picker that keeps its own selection (ScreenPickerDialog,
//      PlaylistPickerDialog) sends it with `form.submit(chosen)`, as the content card does.
//   e. Read-then-replace: the read and the replace are one `save`, so the picker is locked from
//      the press until the replace answers. The replace names the version that was read (step
//      41c, D24): a change made to the playlist between the read and the PUT answers 409 stale
//      and is never overwritten, and pressing again reads the playlist afresh.
//   An inline create inside a picker (useNewTag, useNewFolder) stores nothing (`guard:
//   'pending'`): the owner's `onCreated` puts the answer into its own draft, and the picker
//   tidies its own UI (clears the search, closes the small form) once it sees its save answer.
// Reread (step 41a; SCR-11). A save whose answer was lost (a network error, a 5xx, the API's 500
// `commit_outcome_unknown`) may have been carried out. The hook keeps the draft, sets a failure of
// kind 'unconfirmed' (`writeFailureOf`, apps/portal/src/lib/writeFailure.ts) and calls `reread`;
// WriteErrorNotice says the change could not be confirmed and what was read again, and offers no
// "Try again". It never sends the save again by itself: a write without an Idempotency-Key could
// run twice. What `reread` reads, by kind of form:
//   - An editor, a card or a tab of a stored object reads the object again (the page's `reload`,
//     or `useReread` for an editor that keeps the object in its own state). The draft stays: if
//     the change was made it now equals what is stored and no longer shows as unsaved; if not, it
//     is still there to save again. Words: `savedWords` (lib/writeFailure.ts).
//   - A create dialog, and an inline create, cannot know whether the object exists. It reads the
//     list it creates into (the page's `reload`, given as the dialog's `onReread`), keeps the form
//     as it was, and says to look there before creating it again, since a second create makes a
//     second object. Words: `createdWords`. The Add screen wizard has no list on its page: before
//     the screen exists it reads nothing and says to look under Screens.
//   - A dialog that changes one object on a list page (a name, a role, a tag, an alert address)
//     reads the list again and says what to check there.
//   - A bulk save keeps each item's failure in its answer: the item says it could not be
//     confirmed (BulkFailures), the page reads its list again, and "Try again" stays, since each
//     request sets the same value again (`bulkWords`).
//   The actions without a draft (deletes, revoke, duplicate, alert removal and confirmation)
//   show the same notice through `writeFailureOf` and read their list or object again; a delete
//   or a revoke sent again is harmless (`deletedWords`). Push keeps its own notice: it carries an
//   Idempotency-Key, so trying again after a lost answer is safe there, and the dialog says so.
// After the last batch moved (step 41a) the leave guard editors kept by hand (`useLeaveGuard`), the
// marker they gave EditorPage meanwhile, and the rule's two messages about them went;
// `LeaveDialog` is in apps/portal/src/shell/LeaveDialog.tsx beside DraftLeaveGuard.tsx.

export interface DraftSaveBatch {
  readonly name: string;
  /** What is particular about moving these files. */
  readonly particular: string;
  /** Paths from the repository root. */
  readonly files: readonly string[];
}

/**
 * The files that still save a draft by hand, in the batches they are to move in: none since step
 * 41a. eslint.config.js leaves a listed file out of tinnox/no-write-outside-draft-save, so
 * scripts/lib/draft-save-lint.test.ts fails any entry.
 */
export const DRAFT_SAVE_BATCHES: readonly DraftSaveBatch[] = [];

/** Every file not yet moved, in batch order: what eslint.config.js leaves out of the rule. */
export const DRAFT_SAVE_NOT_YET_MOVED: readonly string[] = DRAFT_SAVE_BATCHES.flatMap(
  (batch) => batch.files,
);
