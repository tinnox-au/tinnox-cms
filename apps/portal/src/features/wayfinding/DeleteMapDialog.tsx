import type { WayfindingMapDto } from '@tinnox/contracts';
import { useCallback } from 'react';
import { api } from '../../api/index.ts';
import { useOpening } from '../../hooks/useOpening.ts';
import { deletedWords } from '../../lib/writeFailure.ts';
import { linkCount } from '../../lib/wayfinding.ts';
import { screensKeepNote } from '../../lib/wayfindingApps.ts';
import { closuresAtDelete, type StandingAtDelete } from '../../lib/wayfindingClosures.ts';
import { useReadOnlyOrganisation, useSession } from '../../session/AuthenticatedSession.tsx';
import { Banner, ConfirmDialog, WriteErrorNotice } from '../../ui/index.ts';
import { useRowFocusReturn, type RowFocusSource } from '../shared/index.ts';
import { useConfirmedAction } from './useConfirmedAction.ts';
import { useReadAtOpening } from './useReadAtOpening.ts';

/** The screens are asked for only while a closure stands: without one nothing is said of them. */
async function readStanding(mapId: string, signal: AbortSignal): Promise<StandingAtDelete> {
  const { items } = await api.listWayfindingClosures(mapId, signal);
  const count = (state: 'current' | 'coming') =>
    items.filter((closure) => closure.state === state).length;
  const [current, coming] = [count('current'), count('coming')];
  return {
    current,
    coming,
    screens:
      current + coming === 0 ? [] : (await api.getWayfindingMapScreens(mapId, signal)).screens,
  };
}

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
 * again, and every code printed for it stops working at once (review of step 2.2). While
 * something on it is closed or will be, it names the screens that were given the map: nobody can
 * end a closure of a deleted map (CMS-168, Q8). It waits for that, and deletes when it cannot be
 * read too.
 */
export function DeleteMapDialog({
  map,
  onClose,
  onDeleted,
  rowFocus,
  onReread,
}: DeleteMapDialogProps) {
  const { held } = useSession().licence;
  const readOnly = useReadOnlyOrganisation();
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

  const mapId = map?.id ?? '';
  const read = useCallback((signal: AbortSignal) => readStanding(mapId, signal), [mapId]);
  const standing = useReadAtOpening(map !== null, useOpening(map !== null), read);
  const closed = standing.status === 'ready' ? closuresAtDelete(standing.data, readOnly) : [];

  // What is read here is too long to be read out: a screen reader says one short line once it is
  // there, as in the publish dialog.
  const readSaid = {
    loading: '',
    ready: `Everything this window shows has been read.${closed.length === 0 ? '' : ' It has a warning about closures on this map.'}`,
    error: 'Not everything this window shows could be read.',
  }[standing.status];

  const links = shown?.activeLinkCount ?? 0;
  return (
    <ConfirmDialog
      open={map !== null}
      title={`Delete ${shown?.name ?? 'this map'} for good?`}
      confirmLabel="Delete map for good"
      tone="danger"
      busy={busy}
      waiting={standing.status === 'loading'}
      onConfirm={confirm}
      onCancel={onClose}
      testId="wayfinding-delete-dialog"
      returnFocus={returnFocus}
    >
      <p role="status" className="tx-visually-hidden" data-testid="wayfinding-delete-read">
        {readSaid}
      </p>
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
      {standing.status === 'loading' && (
        <p className="tx-muted">Reading what is closed on this map…</p>
      )}
      {(closed.length > 0 || standing.status === 'error') && (
        <Banner tone="warn">
          <div className="tx-stack" data-testid="wayfinding-delete-closures">
            {standing.status === 'error' ? (
              <p>
                What is closed on this map, or which screens were given it, could not be read. A
                screen may go on leading people round what is closed now, or still send people
                there, and nobody can change that after the deletion.
              </p>
            ) : (
              closed.map((line, index) => <p key={index}>{line}</p>)
            )}
          </div>
        </Banner>
      )}
      <WriteErrorNotice
        failure={failure}
        {...deletedWords('The map was not deleted', 'map', 'The map')}
      />
    </ConfirmDialog>
  );
}
