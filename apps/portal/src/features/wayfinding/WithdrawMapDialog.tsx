import type { WayfindingMapDto } from '@tinnox/contracts';
import { useState } from 'react';
import { api } from '../../api/index.ts';
import { useOpening } from '../../hooks/useOpening.ts';
import { writeFailureOf, type SaveFailure, type WriteErrorWords } from '../../lib/writeFailure.ts';
import { SCREENS_KEEP_NOTE } from '../../lib/wayfindingApps.ts';
import { ConfirmDialog, WriteErrorNotice, type ReturnFocus } from '../../ui/index.ts';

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
  const [shown, setShown] = useState(map);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<SaveFailure | null>(null);
  // A new opening starts from the map it is for, with no failure of the time before.
  const opening = useOpening(map !== null);
  const [seen, setSeen] = useState(opening);
  if (seen !== opening) {
    setSeen(opening);
    setShown(map);
    setFailure(null);
    setBusy(false);
  }

  const confirm = () => {
    const versionId = shown?.publishedVersionId ?? null;
    if (busy || shown === null || versionId === null) return;
    setBusy(true);
    setFailure(null);
    api.withdrawWayfindingMap(shown.id, versionId).then(
      (answer) => {
        setBusy(false);
        onClose();
        onChanged(answer);
      },
      (reason: unknown) => {
        setBusy(false);
        const next = writeFailureOf(reason);
        if (next.kind === 'stale') {
          onClose();
          onStale();
          return;
        }
        setFailure(next);
        if (next.kind !== 'refused') onChanged(null);
      },
    );
  };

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
        {SCREENS_KEEP_NOTE} A screen that shows this map goes on showing it, and a push to it is
        refused, until a version is published again, its Wayfinding app names another published map,
        or the screen is given other content.
      </p>
      <WriteErrorNotice failure={failure} {...WITHDRAW_WORDS} />
    </ConfirmDialog>
  );
}
