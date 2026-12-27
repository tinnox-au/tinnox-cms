import type { WebPageDto } from '@tinnox/contracts';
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

export interface DeleteWebPageDialogProps {
  /** The web page to delete; null keeps the dialog closed. */
  readonly page: WebPageDto | null;
  readonly onClose: () => void;
  /** After the server deleted it; the dialog has closed. */
  readonly onDeleted: (page: WebPageDto) => void;
  /** Where focus goes once the deleted row has left the list (EAX-14). Read when it opens. */
  readonly rowFocus: RowFocusSource | 'opener';
  /** Reads the list again, after a delete whose answer was lost (SCR-11). */
  readonly onReread: () => void;
}

/**
 * Confirms deleting one web page. A playlist that holds it makes the server refuse
 * (`app_in_use`, as for an app: a web page is an app row); the dialog then names those
 * playlists, so the operator knows where to remove it first.
 */
export function DeleteWebPageDialog({
  page,
  onClose,
  onDeleted,
  rowFocus,
  onReread,
}: DeleteWebPageDialogProps) {
  const returnFocus = useRowFocusReturn(page !== null, page === null ? [] : [page.id], rowFocus);
  // The web page as it was when the dialog opened; it also stays while the dialog fades out.
  const [shown, setShown] = useState<WebPageDto | null>(page);
  // The prop as last seen, null included, so reopening for the same web page starts afresh.
  const [previous, setPrevious] = useState<WebPageDto | null>(page);
  const [failure, setFailure] = useState<SaveFailure | null>(null);
  const [busy, setBusy] = useState(false);
  if (page !== previous) {
    setPrevious(page);
    if (page !== null) {
      setShown(page);
      setFailure(null);
      setBusy(false);
    }
  }

  const confirm = () => {
    if (busy || shown === null) return;
    const target = shown;
    setBusy(true);
    setFailure(null);
    api.deleteWebPage(target.id).then(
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
      open={page !== null}
      title={`Delete ${shown?.name ?? 'this web page'}?`}
      confirmLabel="Delete web page"
      tone="danger"
      busy={busy}
      onConfirm={confirm}
      onCancel={onClose}
      testId="web-pages-delete-dialog"
      returnFocus={returnFocus}
    >
      <p>
        The web page is removed from the library for good. Screens that already show it keep it
        until their next push. The site itself is not changed.
      </p>
      <WriteErrorNotice
        failure={failure}
        {...deletedWords('The web page was not deleted', 'web page', 'The list')}
        renderRefusal={inUseRefusal}
      />
    </ConfirmDialog>
  );
}

/** The server refused because a playlist holds the web page: it names the playlists. */
function inUseRefusal(error: unknown) {
  if (!isApiRequestError(error) || error.code !== 'app_in_use') return null;
  return (
    <Banner tone="danger" live="assertive" title="This web page is used in a playlist">
      <p>
        {error.message} <span className="tx-code">{error.code}</span>
      </p>
      <InUseList names={inUsePlaylistNames(error.details)} testId="web-pages-delete-playlists" />
      <InUseLicenceNote />
    </Banner>
  );
}
