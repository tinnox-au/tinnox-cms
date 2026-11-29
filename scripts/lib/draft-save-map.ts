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
// worked examples):
//   1. The component that renders <EditorPage> calls useDraftSave once for each form it holds
//      (a custom hook it calls is fine: useScreenDrafts, useWizardDrafts). A dialog on a page
//      with no EditorPage calls it itself. Never a tab, a step or a card inside an EditorPage:
//      the hook throws there.
//   2. The API write goes into the `save` option, and nothing else of the call writes (lint).
//      What the whole app must learn of a save that went through (`push.refresh`) goes into
//      `onSavedAnywhere`, which runs even after the page was left; what the page does with the
//      answer (store it, toast, next step) into `onSaved`, which does not; server field messages
//      into `onFailed`. A navigation away in `onSaved` comes after `form.release()`.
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
    name: '1. Editors that PATCH one object',
    particular:
      'One form on an EditorPage that already locks while saving, so the move is mechanical. The server\'s field messages (error.details) go into onFailed. The app editor is the one the browser test of FCX-04 drives (tests/e2e/09-review-round-2.spec.ts). The media editor takes its object from the page (`saved` is the prop, as on the screen page) and its "Save and add to playlist" continues in onSaved instead of awaiting save().',
    files: [
      'apps/portal/src/features/apps/AppEditor.tsx',
      'apps/portal/src/features/media/detail/MediaEditor.tsx',
    ],
  },
  {
    name: '2. Editors that PUT a whole document',
    particular:
      'As the playlist editor: `saved` is the editor\'s own state, set in onSaved, and step 41c sends base.updatedAt. The schedule editor keeps its row keys with draftAfterSave; both map validation_failed details to rows in onFailed, from submitted.draft. The schedule editor does not pass `saving` to its leave guard today, so its question changes to "still being saved" while a save is pending.',
    files: [
      'apps/portal/src/features/schedules/ScheduleEditor.tsx',
      'apps/portal/src/features/layouts/LayoutEditor.tsx',
    ],
  },
  {
    name: '3. The rest of the screen page and of the Add screen wizard',
    particular:
      "These sit inside an EditorPage, so their drafts join useScreenDrafts and useWizardDrafts with `guard: 'pending'`. The content card's draft is the picked playlist, schedule or layout. The pairing forms' draft is the typed code, their save is a claim, not a patch of the screen (`saved` is a constant and the answer is not the screen), and today a Pairing tab that comes back during a claim offers the form again.",
    files: [
      'apps/portal/src/features/displays/detail/ContentCard.tsx',
      'apps/portal/src/features/displays/detail/PairingTab.tsx',
      'apps/portal/src/features/displays/wizard/PairStep.tsx',
    ],
  },
  {
    name: '4. Dialogs that create an object and open its editor',
    particular:
      'No EditorPage: the dialog calls the hook, with nothing stored yet (`saved` is null or a constant) and a `subject` that changes each time the dialog opens, which replaces the reset-on-open code. onSaved navigates away. `Dialog busy={form.pending}` keeps the dialog open until the answer.',
    files: [
      'apps/portal/src/features/apps/CreateAppDialog.tsx',
      'apps/portal/src/features/schedules/CreateScheduleDialog.tsx',
      'apps/portal/src/features/layouts/CreateLayoutDialog.tsx',
      'apps/portal/src/features/playlists/list/NewPlaylistDialog.tsx',
    ],
  },
  {
    name: '5. Dialogs that change or add one object on a list page',
    particular:
      "As batch 4, but the dialog stays on its page and reports back. Three of them already tell a lost answer from a refusal by hand (isOutcomeUnknown, then a notice and a re-read), which is what step 41a's WriteErrorNotice takes over: move them with 41a or after it. Name clashes and other field refusals go into onFailed.",
    files: [
      'apps/portal/src/features/users/NameDialog.tsx',
      'apps/portal/src/features/users/RoleDialog.tsx',
      'apps/portal/src/features/users/InviteDialog.tsx',
      'apps/portal/src/features/settings/TagFormDialog.tsx',
      'apps/portal/src/features/settings/AddAlertAddressDialog.tsx',
      'apps/portal/src/features/media/library/FolderDialogs.tsx',
    ],
  },
  {
    name: '6. A new folder or tag made inside a picker',
    particular:
      'The write is in a shared resource hook and the busy flag in the forms that call it (shared/NewFolderForm.tsx, shared/TagChecklist.tsx, and FolderDialogs.tsx of batch 5). The draft is the typed name; the resource keeps merging the created object into its list. These forms open inside dialogs and inside editor pages, so decide first who calls the hook.',
    files: [
      'apps/portal/src/features/shared/useFolders.ts',
      'apps/portal/src/features/shared/useTags.ts',
    ],
  },
  {
    name: '7. Bulk dialogs: one request for each item',
    particular:
      '`save` runs the requests one after another and resolves with a BulkOutcome (lib/bulkOutcome.ts): a part that failed is an answer, not a rejection, and "Try again" submits the failed items. Two of them count progress while saving. PushCard sits inside the playlist editor\'s EditorPage, so its draft joins PlaylistEditor.',
    files: [
      'apps/portal/src/features/shared/TagsDialog.tsx',
      'apps/portal/src/features/shared/MoveToFolderDialog.tsx',
      'apps/portal/src/features/playlists/list/AssignToScreens.tsx',
      'apps/portal/src/features/playlists/editor/PushCard.tsx',
      'apps/portal/src/features/displays/list/ScreensList.tsx',
    ],
  },
  {
    name: '8. Read a playlist, then replace it',
    particular:
      'One press reads the playlist, appends the media item and PUTs the whole list: the two requests are one `save`, and with step 41c the version to send is the one just read. useAddToPlaylist is called by the media editor, above its EditorPage.',
    files: [
      'apps/portal/src/features/media/library/AddToPlaylist.tsx',
      'apps/portal/src/features/media/detail/useAddToPlaylist.tsx',
    ],
  },
];

/** Every file not yet moved, in batch order: what eslint.config.js leaves out of the rule. */
export const DRAFT_SAVE_NOT_YET_MOVED: readonly string[] = DRAFT_SAVE_BATCHES.flatMap(
  (batch) => batch.files,
);
