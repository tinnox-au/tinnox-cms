import type { AppDto } from '@tinnox/contracts';
import { useState } from 'react';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { inUsePlaylistNames } from '../../lib/apps.ts';
import { deletedWords, writeFailureOf, type SaveFailure } from '../../lib/writeFailure.ts';
import { Banner, ConfirmDialog, WriteErrorNotice } from '../../ui/index.ts';
import {
  InUseLicenceNote,
  InUseList,
  useRowFocusReturn,
  type RowFocusSource,
} from '../shared/index.ts';

export interface DeleteAppDialogProps {
  /** The app to delete; null keeps the dialog closed. */
  readonly app: AppDto | null;
  readonly onClose: () => void;
  /** After the server deleted it; the dialog has closed. */
  readonly onDeleted: (app: AppDto) => void;
  /**
   * Where focus goes once the deleted row has left the list (EAX-14); `'opener'` where no
   * list shows it (the editor, which leaves the page after a delete). Read when it opens.
   */
  readonly rowFocus: RowFocusSource | 'opener';
  /**
   * Reads the list (or the app, where `rowFocus` is `'opener'`) again, after a delete whose
   * answer was lost (SCR-11); the dialog stays open and says so.
   */
  readonly onReread: () => void;
}

/**
 * Confirms deleting one app. A playlist that holds it makes the server refuse
 * (`app_in_use`); the dialog then names those playlists, so the operator knows where to
 * remove it first. Any other refusal is shown with its error code.
 */
export function DeleteAppDialog({
  app,
  onClose,
  onDeleted,
  rowFocus,
  onReread,
}: DeleteAppDialogProps) {
  const returnFocus = useRowFocusReturn(app !== null, app === null ? [] : [app.id], rowFocus);
  // The app as it was when the dialog opened; it also stays while the dialog fades out.
  const [shown, setShown] = useState<AppDto | null>(app);
  // The prop as last seen, null included, so reopening for the same app starts afresh.
  const [previous, setPrevious] = useState<AppDto | null>(app);
  const [failure, setFailure] = useState<SaveFailure | null>(null);
  const [busy, setBusy] = useState(false);
  if (app !== previous) {
    setPrevious(app);
    if (app !== null) {
      setShown(app);
      setFailure(null);
      setBusy(false);
    }
  }

  const confirm = () => {
    if (busy || shown === null) return;
    const target = shown;
    setBusy(true);
    setFailure(null);
    api.deleteApp(target.id).then(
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
      open={app !== null}
      title={`Delete ${shown?.name ?? 'this app'}?`}
      confirmLabel="Delete app"
      tone="danger"
      busy={busy}
      onConfirm={confirm}
      onCancel={onClose}
      testId="apps-delete-dialog"
      returnFocus={returnFocus}
    >
      <p>
        The app is removed for good. Screens that already show it keep it until their next push.
      </p>
      <WriteErrorNotice
        failure={failure}
        {...deletedWords(
          'The app was not deleted',
          'app',
          rowFocus === 'opener' ? 'The app' : 'The list',
        )}
        renderRefusal={inUseRefusal}
      />
    </ConfirmDialog>
  );
}

/** The server refused because a playlist holds the app: it names the playlists. */
function inUseRefusal(error: unknown) {
  if (!isApiRequestError(error) || error.code !== 'app_in_use') return null;
  return (
    <Banner tone="danger" live="assertive" title="This app is used in a playlist">
      <p>
        {error.message} <span className="tx-code">{error.code}</span>
      </p>
      <InUseList names={inUsePlaylistNames(error.details)} testId="apps-delete-playlists" />
      <InUseLicenceNote />
    </Banner>
  );
}
