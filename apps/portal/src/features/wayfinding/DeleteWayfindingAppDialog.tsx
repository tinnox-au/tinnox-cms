import type { WayfindingAppDto } from '@tinnox/contracts';
import { useState } from 'react';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useOpening } from '../../hooks/useOpening.ts';
import { inUsePlaylistNames } from '../../lib/apps.ts';
import { SCREENS_KEEP_NOTE } from '../../lib/wayfindingApps.ts';
import { deletedWords, writeFailureOf, type SaveFailure } from '../../lib/writeFailure.ts';
import { Banner, ConfirmDialog, WriteErrorNotice } from '../../ui/index.ts';
import {
  InUseLicenceNote,
  InUseList,
  useRowFocusReturn,
  type RowFocusSource,
} from '../shared/index.ts';

export interface DeleteWayfindingAppDialogProps {
  /** The app to delete; null keeps the dialog closed. */
  readonly app: WayfindingAppDto | null;
  readonly onClose: () => void;
  /** After the server deleted it; the dialog has closed. */
  readonly onDeleted: (app: WayfindingAppDto) => void;
  /** Where focus goes once the deleted row has left the list (EAX-14). Read when it opens. */
  readonly rowFocus: RowFocusSource | 'opener';
  /** Reads the list again, after a delete whose answer was lost (SCR-11). */
  readonly onReread: () => void;
}

/**
 * Confirms deleting one Wayfinding app. A playlist that holds it makes the server refuse
 * (`app_in_use`, as for an app and a web page); the dialog then names those playlists. The map
 * itself is not touched.
 */
export function DeleteWayfindingAppDialog({
  app,
  onClose,
  onDeleted,
  rowFocus,
  onReread,
}: DeleteWayfindingAppDialogProps) {
  const returnFocus = useRowFocusReturn(app !== null, app === null ? [] : [app.id], rowFocus);
  // The app as it was when the dialog opened; it also stays while the dialog fades out.
  const [shown, setShown] = useState<WayfindingAppDto | null>(app);
  const [failure, setFailure] = useState<SaveFailure | null>(null);
  const [busy, setBusy] = useState(false);
  // A new opening starts from the app it is for, with no failure of the time before.
  const opening = useOpening(app !== null);
  const [seen, setSeen] = useState(opening);
  if (seen !== opening) {
    setSeen(opening);
    setShown(app);
    setFailure(null);
    setBusy(false);
  }

  const confirm = () => {
    if (busy || shown === null) return;
    const target = shown;
    setBusy(true);
    setFailure(null);
    api.deleteWayfindingApp(target.id).then(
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
      title={`Delete ${shown?.name ?? 'this Wayfinding app'}?`}
      confirmLabel="Delete Wayfinding app"
      tone="danger"
      busy={busy}
      onConfirm={confirm}
      onCancel={onClose}
      testId="wayfinding-app-delete-dialog"
      returnFocus={returnFocus}
    >
      <p>
        The Wayfinding app is removed for good; its map and links are not changed.{' '}
        {SCREENS_KEEP_NOTE}
      </p>
      <WriteErrorNotice
        failure={failure}
        {...deletedWords('The Wayfinding app was not deleted', 'Wayfinding app', 'The list')}
        renderRefusal={inUseRefusal}
      />
    </ConfirmDialog>
  );
}

/** The server refused because a playlist holds the app: it names the playlists. */
function inUseRefusal(error: unknown) {
  if (!isApiRequestError(error) || error.code !== 'app_in_use') return null;
  return (
    <Banner tone="danger" live="assertive" title="This Wayfinding app is used in a playlist">
      <p>
        {error.message} <span className="tx-code">{error.code}</span>
      </p>
      <InUseList
        names={inUsePlaylistNames(error.details)}
        testId="wayfinding-app-delete-playlists"
      />
      <InUseLicenceNote />
    </Banner>
  );
}
