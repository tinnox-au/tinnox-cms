import type { WayfindingMapDto } from '@tinnox/contracts';
import { api } from '../../api/index.ts';
import type { WriteErrorWords } from '../../lib/writeFailure.ts';
import { screensKeepNote } from '../../lib/wayfindingApps.ts';
import { useSession } from '../../session/AuthenticatedSession.tsx';
import { ConfirmDialog, WriteErrorNotice, type ReturnFocus } from '../../ui/index.ts';
import { useConfirmedAction } from './useConfirmedAction.ts';

const WITHDRAW_WORDS: WriteErrorWords = {
  refused: 'The map was not withdrawn',
  unconfirmed: 'The withdrawal could not be confirmed',
  reread:
    'The map is read again: if it no longer shows a published version, it was withdrawn. Withdrawing again is safe: it names the version you saw, so it changes nothing twice.',
};

export interface WithdrawMapDialogProps {
  /** The map whose published version to take down; null keeps the dialog closed. */
  readonly map: WayfindingMapDto | null;
  readonly onClose: () => void;
  /** After the server answered, or an answer that says the map may have changed. */
  readonly onChanged: (map: WayfindingMapDto | null) => void;
  /**
   * Another publish or a withdrawal came first (409 `stale`): the dialog closes, and the page
   * reads the map again and says what changed, as after a stale publish.
   */
  readonly onStale: () => void;
  readonly returnFocus: ReturnFocus;
}

/**
 * Confirms taking a map off the public host (`map.write`; allowed while read-only and while
 * wayfinding is switched off, as a removal). It names the version the page showed as published,
 * so a withdrawal never takes down one its member did not see (409 `stale`). The map's links
 * answer "not found" until a version is published again; they are not revoked.
 */
export function WithdrawMapDialog({
  map,
  onClose,
  onChanged,
  onStale,
  returnFocus,
}: WithdrawMapDialogProps) {
  const { held } = useSession().licence;
  const { shown, busy, failure, confirm } = useConfirmedAction(map, {
    run: ({ id, publishedVersionId }) =>
      publishedVersionId === null ? undefined : api.withdrawWayfindingMap(id, publishedVersionId),
    done: (answer) => {
      onClose();
      onChanged(answer);
    },
    failed: ({ kind }) => {
      if (kind !== 'stale') return false;
      onClose();
      onStale();
      return true;
    },
    reread: () => {
      onChanged(null);
    },
  });

  return (
    <ConfirmDialog
      open={map !== null}
      title="Withdraw the published map?"
      confirmLabel="Withdraw map"
      tone="danger"
      busy={busy}
      onConfirm={confirm}
      onCancel={onClose}
      testId="wayfinding-withdraw-dialog"
      returnFocus={returnFocus}
    >
      <p>
        Visitors can no longer open {shown?.name ?? 'the map'}: every link of it answers that the
        map cannot be found until a version is published again. The links are kept, and their
        printed codes work again after the next publish.
      </p>
      <p data-testid="wayfinding-withdraw-screens">
        {screensKeepNote(held)} A screen that shows this map goes on showing it, and a push to it is
        refused, until a version is published again, its Wayfinding app names another published map,
        or the screen is given other content.
      </p>
      <WriteErrorNotice failure={failure} {...WITHDRAW_WORDS} />
    </ConfirmDialog>
  );
}
