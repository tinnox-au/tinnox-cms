import { useState } from 'react';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { refusalNames, screenWording } from '../../lib/playlistsListActions.ts';
import { deletedWords, writeFailureOf, type SaveFailure } from '../../lib/writeFailure.ts';
import { Banner, ConfirmDialog, WriteErrorNotice } from '../../ui/index.ts';
import {
  InUseLicenceNote,
  InUseList,
  useRowFocusReturn,
  type RowFocusSource,
} from '../shared/index.ts';

/** What the dialog needs of a layout: a list row and the editor's layout both fit. */
export interface LayoutToDelete {
  readonly id: string;
  readonly name: string;
}

export interface DeleteLayoutDialogProps {
  /** The layout to delete; null keeps the dialog closed. */
  readonly layout: LayoutToDelete | null;
  readonly onClose: () => void;
  /** After the server deleted it; the dialog has closed. */
  readonly onDeleted: (layout: LayoutToDelete) => void;
  /**
   * Where focus goes once the deleted row has left the list (EAX-14); `'opener'` where no
   * list shows it (the editor, which leaves the page after a delete). Read when it opens.
   */
  readonly rowFocus: RowFocusSource | 'opener';
  /**
   * Reads the list (or the layout, where `rowFocus` is `'opener'`) again, after a delete whose
   * answer was lost (SCR-11); the dialog stays open and says so.
   */
  readonly onReread: () => void;
}

/**
 * Confirms deleting one layout. A screen that has it assigned makes the server refuse
 * (`layout_in_use`); the dialog then names those screens, so the operator knows where to
 * assign other content first. Any other refusal is shown with its error code.
 */
export function DeleteLayoutDialog({
  layout,
  onClose,
  onDeleted,
  rowFocus,
  onReread,
}: DeleteLayoutDialogProps) {
  const returnFocus = useRowFocusReturn(
    layout !== null,
    layout === null ? [] : [layout.id],
    rowFocus,
  );
  // The layout as it was when the dialog opened; it also stays while the dialog fades out.
  const [shown, setShown] = useState<LayoutToDelete | null>(layout);
  // The prop as last seen, null included, so reopening for the same layout starts afresh.
  const [previous, setPrevious] = useState<LayoutToDelete | null>(layout);
  const [failure, setFailure] = useState<SaveFailure | null>(null);
  const [busy, setBusy] = useState(false);
  if (layout !== previous) {
    setPrevious(layout);
    if (layout !== null) {
      setShown(layout);
      setFailure(null);
      setBusy(false);
    }
  }

  const confirm = () => {
    if (busy || shown === null) return;
    const target = shown;
    setBusy(true);
    setFailure(null);
    api.deleteLayout(target.id).then(
      () => {
        setBusy(false);
        onClose();
        onDeleted(target);
      },
      (reason: unknown) => {
        setBusy(false);
        const next = writeFailureOf(reason);
        setFailure(next);
        // It may be gone already: the page reads it again, and deleting again is harmless.
        if (next.kind === 'unconfirmed') onReread();
      },
    );
  };

  return (
    <ConfirmDialog
      open={layout !== null}
      title={`Delete ${shown?.name ?? 'this layout'}?`}
      confirmLabel="Delete layout"
      tone="danger"
      busy={busy}
      onConfirm={confirm}
      onCancel={onClose}
      testId="layouts-delete-dialog"
      returnFocus={returnFocus}
    >
      <p>
        The layout is removed for good. Screens that already show it keep it until their next push.
      </p>
      <WriteErrorNotice
        failure={failure}
        {...deletedWords(
          'The layout was not deleted',
          'layout',
          rowFocus === 'opener' ? 'The layout' : 'The list',
        )}
        renderRefusal={inUseRefusal}
      />
    </ConfirmDialog>
  );
}

/** The server refused because a screen has the layout assigned: it names the screens. */
function inUseRefusal(error: unknown) {
  if (!isApiRequestError(error) || error.code !== 'layout_in_use') return null;
  return (
    <Banner tone="danger" live="assertive" title="This layout is assigned to a screen">
      <p>
        {screenWording(error.message)} <span className="tx-code">{error.code}</span>
      </p>
      <InUseList names={refusalNames(error.details, 'display')} testId="layouts-delete-screens" />
      <InUseLicenceNote />
    </Banner>
  );
}
