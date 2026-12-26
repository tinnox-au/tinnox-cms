import type { WayfindingMapDto } from '@tinnox/contracts';
import { api } from '../../api/index.ts';
import { deletedWords } from '../../lib/writeFailure.ts';
import { linkCount } from '../../lib/wayfinding.ts';
import { screensKeepNote } from '../../lib/wayfindingApps.ts';
import { useSession } from '../../session/AuthenticatedSession.tsx';
import { ConfirmDialog, WriteErrorNotice } from '../../ui/index.ts';
import { useRowFocusReturn, type RowFocusSource } from '../shared/index.ts';
import { useConfirmedAction } from './useConfirmedAction.ts';

export interface DeleteMapDialogProps {
  /** The map to delete; null keeps the dialog closed. */
  readonly map: WayfindingMapDto | null;
  readonly onClose: () => void;
  /** After the server deleted it; the dialog has closed. */
  readonly onDeleted: (map: WayfindingMapDto) => void;
  /** Where focus goes once the deleted row has left the list (EAX-14). Read when it opens. */
  readonly rowFocus: RowFocusSource | 'opener';
  /** Reads the list or the map again, after a delete whose answer was lost (SCR-11). */
  readonly onReread: () => void;
}

/**
 * Confirms deleting a map (`map.write`; allowed while the organisation is read-only, as every
 * removal is). Deleting is for good: the map, its versions and its links can never be shown
 * again, and every code printed for it stops working at once (review of step 2.2).
 */
export function DeleteMapDialog({
  map,
  onClose,
  onDeleted,
  rowFocus,
  onReread,
}: DeleteMapDialogProps) {
  const { held } = useSession().licence;
  const returnFocus = useRowFocusReturn(map !== null, map === null ? [] : [map.id], rowFocus);
  const { shown, busy, failure, confirm } = useConfirmedAction(map, {
    run: (target) => api.deleteWayfindingMap(target.id),
    done: (_answer, target) => {
      onClose();
      onDeleted(target);
    },
    // It may be gone already: the page reads it again, and deleting again is harmless.
    reread: onReread,
  });

  const links = shown?.activeLinkCount ?? 0;
  return (
    <ConfirmDialog
      open={map !== null}
      title={`Delete ${shown?.name ?? 'this map'} for good?`}
      confirmLabel="Delete map for good"
      tone="danger"
      busy={busy}
      onConfirm={confirm}
      onCancel={onClose}
      testId="wayfinding-delete-dialog"
      returnFocus={returnFocus}
    >
      <p>
        Deleting a map is permanent: it cannot be undone. The map, its versions and its links can
        never be shown again.
      </p>
      <p data-testid="wayfinding-delete-codes">
        <strong>Every printed code of this map stops working for good</strong>
        {links > 0 ? `, the codes of its ${linkCount(links)} included.` : '.'} Take the printed
        codes down.
      </p>
      <p data-testid="wayfinding-delete-screens">
        {screensKeepNote(held)} A screen that shows this map goes on showing it, and a push to it is
        refused, until the screen is given other content. A Wayfinding app of this map cannot be
        changed until it names another published map.
      </p>
      <WriteErrorNotice
        failure={failure}
        {...deletedWords('The map was not deleted', 'map', 'The map')}
      />
    </ConfirmDialog>
  );
}
