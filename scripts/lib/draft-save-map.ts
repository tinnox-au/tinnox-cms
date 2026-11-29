// The portal files that still save a draft, or guard leaving one, by hand (FCX-03, FCX-04;
// adoption plan step 41), in the batches they are to move in. eslint.config.js leaves exactly
// these files out of tinnox/no-write-outside-draft-save
// (scripts/eslint-rules/no-write-outside-draft-save.ts); every other portal file is held by it.
//
// The list only shrinks. A change that moves a file to useDraftSave
// (apps/portal/src/hooks/useDraftSave.ts) deletes its entry here and adds its row to the held-save
// table (apps/portal/src/draftSaves.test-support.tsx, DRAFT_SAVE_CASES); scripts/lib/draft-save-lint.test.ts
// fails an entry whose file the rule no longer reports, a file that does not exist, an entry
// listed twice, an entry that was not on the list step 41 left (LEFT_AT_STEP_41 there), and a
// listed file reported more often than then. A new file is never added: write it on useDraftSave.
//
// How to move a file (the playlist editor, the screen page and the Add screen wizard are the
// worked examples of an editor; CreateAppDialog, TagsDialog, AddToPlaylist and useTags.ts
// (useNewTag) those of a dialog, a bulk dialog, a read-then-replace and an inline create):
//   1. The component that renders <EditorPage> calls useDraftSave once for each form it holds
//      (a custom hook it calls is fine: useScreenDrafts, useWizardDrafts, usePushCardAssign,
//      useAddToPlaylist). A dialog on a page with no EditorPage calls it itself. Never a tab, a
//      step or a card inside an EditorPage: the hook throws there.
//   2. The API write goes into the `save` option, and nothing else of the call writes (lint).
//      What the whole app must learn of a save that went through (`push.refresh`) goes into
//      `onSavedAnywhere`, which runs even after the page was left; what the page does with the
//      answer (store it, toast, next step) into `onSaved`, which does not; server field messages
//      into `onFailed`. A navigation away in `onSaved` comes after `form.release()` on a page
//      with an EditorPage (a dialog on a list page has no leave guard to release).
//   3. The form takes the result: `form.draft`, `form.edit(next)`, `form.submit(value)`,
//      `form.discard()`, `form.pending` for the Save button, `form.locked` for EVERY other
//      control that changes the draft (fields, buttons that add, move or remove, menus, drag
//      handles and drop targets, the Discard button: `disabled`, `readOnly` or `aria-disabled`,
//      and `draggable={!form.locked}`), `form.failure` for the notice. The busy flag, the error
//      state, the draft state and `useLeaveGuard` go. The row's `formRoot` in DRAFT_SAVE_CASES
//      fails any control in it that still looks usable while the save is pending; a control
//      that changes no draft (a search, a filter, a push) is named in `freeWhilePending`.
//   4. <EditorPage drafts={[form]}> replaces OWN_LEAVE_GUARD_UNTIL_MOVED; `form.release()`
//      replaces `guard.release()` after a deletion.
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
//   c. A dialog or a card that renders inside an EditorPage (PushCard, the media editor's "Add
//      to playlist", the pickers' "Create tag" and "New folder" on the screen page and the media
//      editor) cannot call the hook: the page calls it (through a hook of the piece's file:
//      usePushCardAssign, useAddToPlaylist, useNewTag, useNewFolder), adds the result to its
//      EditorPage `drafts` and hands it down, as batch 3 did for the content card.
//   d. A bulk save is one draft and N requests: `save` runs them one after another
//      (runInSequence) and resolves with the BulkOutcome, so an item that failed is an answer,
//      not a throw, and `failure` stays for a save that could not run at all. `draftAfterSave`
//      keeps what the form shows after a partial failure in the draft (the failed run, with the
//      selection and the chosen value unchanged, as before), and "Try again" submits the failed
//      items with the earlier outcome. A picker that keeps its own selection (ScreenPickerDialog,
//      PlaylistPickerDialog) sends it with `form.submit(chosen)`, as the content card does.
//   e. Read-then-replace: the read and the replace are one `save`, so the picker is locked from
//      the press until the replace answers. A change made to the playlist between the read and
//      the PUT is overwritten by what was read, as before; step 41c adds the version check to
//      the replace.
//   An inline create inside a picker (useNewTag, useNewFolder) stores nothing (`guard:
//   'pending'`): the owner's `onCreated` puts the answer into its own draft, and the picker
//   tidies its own UI (clears the search, closes the small form) once it sees its save answer.
// When the last entry goes, OWN_LEAVE_GUARD_UNTIL_MOVED, `useLeaveGuard` and the two messages
// about them go too (`LeaveDialog` moves beside apps/portal/src/shell/DraftLeaveGuard.tsx).

export interface DraftSaveBatch {
  readonly name: string;
  /** What is particular about moving these files. */
  readonly particular: string;
  /** Paths from the repository root. */
  readonly files: readonly string[];
}

export const DRAFT_SAVE_BATCHES: readonly DraftSaveBatch[] = [
  {
    name: '5. Dialogs that change or add one object on a list page',
    particular:
      "As the create dialogs of step 41 (the recipe above, Dialogs), but the dialog stays on its page and reports back. FolderDialogs.tsx already creates a folder through useNewFolder (batch 6); its rename is what is left. Three of them already tell a lost answer from a refusal by hand (isOutcomeUnknown, then a notice and a re-read), which is what step 41a's WriteErrorNotice takes over: move them with 41a or after it. Name clashes and other field refusals go into onFailed.",
    files: [
      'apps/portal/src/features/users/NameDialog.tsx',
      'apps/portal/src/features/users/RoleDialog.tsx',
      'apps/portal/src/features/users/InviteDialog.tsx',
      'apps/portal/src/features/settings/TagFormDialog.tsx',
      'apps/portal/src/features/settings/AddAlertAddressDialog.tsx',
      'apps/portal/src/features/media/library/FolderDialogs.tsx',
    ],
  },
];

/** Every file not yet moved, in batch order: what eslint.config.js leaves out of the rule. */
export const DRAFT_SAVE_NOT_YET_MOVED: readonly string[] = DRAFT_SAVE_BATCHES.flatMap(
  (batch) => batch.files,
);
