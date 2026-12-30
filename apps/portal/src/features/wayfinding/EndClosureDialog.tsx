import type { WayfindingClosureDto } from '@tinnox/contracts';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import { useAtOpening, useOpening } from '../../hooks/useOpening.ts';
import { useNow } from '../shared/useNow.ts';
import {
  beforeScreens,
  closedKeys,
  closureLines,
  stillClosed,
  zoneTime,
  type ClosureMap,
} from '../../lib/wayfindingClosures.ts';
import type { WriteErrorWords } from '../../lib/writeFailure.ts';
import { useSession } from '../../session/AuthenticatedSession.tsx';
import { Button, Dialog, useToast, WriteErrorNotice, type ReturnFocus } from '../../ui/index.ts';

const END_WORDS: WriteErrorWords = {
  refused: 'The closure was not ended',
  unconfirmed: 'The end of the closure could not be confirmed',
  reread:
    'The closures are read again. Ending it again is safe: a closure already ended is said to be so.',
};

export interface EndClosureDialogProps {
  /** The closure to end, in force or still to come; null keeps the dialog closed. */
  readonly closure: WayfindingClosureDto | null;
  /** The published map, to name what opens again; null shows counts. */
  readonly map: ClosureMap | null;
  /** Whether a version is published: while none is, no closure closes anything on phones. */
  readonly published: boolean;
  /** The map's closures: another may go on closing what this one closed. */
  readonly closures: readonly WayfindingClosureDto[];
  readonly zone: string;
  readonly onClose: () => void;
  /** The list is out of date: after the end, or an answer that says it may be. */
  readonly onEnded: () => void;
  readonly returnFocus: ReturnFocus;
}

const nothingTyped = () => null;
const never = () => false;

/**
 * Asks before a closure ends early (`map.write`, any holder, also while read-only or switched
 * off): visitors are sent that way again from their next open, so the member says it can be used.
 * One press with nothing typed, so the draft is empty: useDraftSave holds the pending state.
 */
export function EndClosureDialog({
  closure,
  map,
  published,
  closures,
  zone,
  onClose,
  onEnded,
  returnFocus,
}: EndClosureDialogProps) {
  const toast = useToast();
  const hold = beforeScreens(useSession().licence.held && !published);
  const open = closure !== null;
  const subject = useOpening(open);
  // The closure as the window opened on it: the page hands it over once, and null as it closes.
  const shown = useAtOpening(subject, closure);
  // By this computer's clock once its start has passed, whatever the list read a minute ago said:
  // only ever towards the careful words. The server says which it was. useNow only draws this
  // again each second: its own clock, performance.now(), can stand still while the computer
  // sleeps, and a start is a time of day.
  useNow(open);
  const coming = shown?.state === 'coming' && Date.parse(shown.startsAt) > Date.now();
  const form = useDraftSave({
    name: null,
    saved: null,
    draftOf: nothingTyped,
    isDirty: never,
    guard: 'pending',
    subject,
    save: ({ value }: Submitted<null, null, string>) => api.clearWayfindingClosure(value),
    onSaved: () => {
      onEnded();
      onClose();
      toast.success(coming ? 'Closure called off' : 'Closure ended');
    },
    onFailed: (reason) => {
      // Ended already (by its time, someone else, or an earlier try whose answer was lost): what
      // was wanted has happened, so say that rather than an error.
      if (!isApiRequestError(reason) || !reason.fromApi || reason.status !== 404) return;
      onEnded();
      onClose();
      toast.info('This closure had already ended');
    },
    reread: onEnded,
  });
  const others = shown === null ? [] : stillClosed(shown, closures);
  // Planned ones close nothing yet, so they do not count for what opens now; they are named.
  const later = shown === null ? [] : stillClosed(shown, closures, 'coming');
  const staying = others.length + later.length;
  const kept = closedKeys(others.map(({ refs, closure: other }) => ({ ...other, ...refs })));
  const opensNothing = shown !== null && kept.size >= closedKeys([shown]).size;
  const confirm = () => {
    if (shown !== null) form.submit(shown.id);
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={coming ? 'Call this closure off?' : 'End this closure now?'}
      drafts={[form]}
      testId="wayfinding-end-closure-dialog"
      returnFocus={returnFocus}
      footer={
        <>
          <Button onClick={onClose} aria-disabled={form.pending || undefined} data-autofocus>
            Keep it
          </Button>
          <Button
            variant="primary"
            onClick={confirm}
            busy={form.pending}
            data-testid="wayfinding-end-closure-confirm"
          >
            {coming ? 'Call off' : 'End now'}
          </Button>
        </>
      }
    >
      <div className="tx-stack">
        <ul className="tx-wf-preview__reach">
          {(shown === null ? [] : closureLines(shown, map)).map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
        {others.map(({ refs, closure: other }) => (
          <p key={other.id}>
            Another closure still closes {closureLines(refs, map).join('; ')} until{' '}
            {zoneTime(other.endsAt, zone)}.
          </p>
        ))}
        {later.map(({ refs, closure: other }) => (
          <p key={other.id}>
            Another closure closes {closureLines(refs, map).join('; ')} from{' '}
            {zoneTime(other.startsAt, zone)} until {zoneTime(other.endsAt, zone)}.
          </p>
        ))}
        <p>
          {!published && 'No version of this map is published, so phones are not affected. '}
          {coming
            ? staying === 0
              ? `${hold}It will not be closed: ${published ? 'visitors go on being sent' : 'a screen that still shows this map goes on sending people'} this way.`
              : `This one will not start. The other ${staying === 1 ? 'closure stays' : 'closures stay'}.`
            : opensNothing
              ? `Nothing opens yet: to open it, end the other ${others.length === 1 ? 'closure' : 'closures'} too.`
              : `${hold}${published ? 'Visitors who open the map are sent' : 'A screen that still shows this map may send people'} ${others.length === 0 ? '' : 'the rest of '}this way again${published ? ' at once' : ''}. End it only when the way can be used.`}
        </p>
        <WriteErrorNotice failure={form.failure} {...END_WORDS} repeatable onRetry={confirm} />
      </div>
    </Dialog>
  );
}
