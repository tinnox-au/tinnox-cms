import type { WayfindingClosureDto } from '@tinnox/contracts';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import { useAtOpening, useOpening } from '../../hooks/useOpening.ts';
import {
  bulkFailureTitle,
  countOf,
  mergeBulkOutcomes,
  runInSequence,
  type BulkOutcome,
} from '../../lib/bulkOutcome.ts';
import {
  beforeScreens,
  closureLines,
  closureLinesNamed,
  type ClosureMap,
} from '../../lib/wayfindingClosures.ts';
import { useSession } from '../../session/AuthenticatedSession.tsx';
import { Button, Dialog, useToast } from '../../ui/index.ts';
import { BulkFailures } from '../shared/BulkFailures.tsx';
import { useNow } from '../shared/useNow.ts';
import './wayfinding.css';

/** How much of what one closure closes is named; the rest is counted. */
const NAMED = 4;

export interface EndAllClosuresDialogProps {
  /** The closures in force and to come, read when it opens; null keeps the dialog closed. */
  readonly closures: readonly WayfindingClosureDto[] | null;
  /** The published map, to name what opens again; null shows counts. */
  readonly map: ClosureMap | null;
  /** Whether a version is published: while none is, no closure closes anything on phones. */
  readonly published: boolean;
  readonly onClose: () => void;
  /** The list is out of date: after each run. */
  readonly onEnded: () => void;
}

type Outcome = BulkOutcome<WayfindingClosureDto, void>;
interface EndDraft {
  readonly items: readonly WayfindingClosureDto[];
  /** The run that ended some and not others. */
  readonly outcome: Outcome | null;
}
interface EndRun {
  readonly jobs: readonly WayfindingClosureDto[];
  readonly earlier: Outcome | null;
}
const startDraft = (items: readonly WayfindingClosureDto[]): EndDraft => ({ items, outcome: null });
const never = () => false;

/**
 * Ends every closure of a map after one confirmation (`map.write`, any holder): one account can
 * close a whole map, so opening it again is one action too (threat T29). One request each, so
 * each has its own audit row; only the closures named here are ended.
 */
export function EndAllClosuresDialog({
  closures,
  map,
  published,
  onClose,
  onEnded,
}: EndAllClosuresDialogProps) {
  const toast = useToast();
  const { held } = useSession().licence;
  const open = closures !== null;
  const subject = useOpening(open);
  // A planned one can start while the window is open: as in EndClosureDialog, by the wall clock,
  // and only ever towards the careful words.
  useNow(open);
  const isComing = ({ state, startsAt }: WayfindingClosureDto) =>
    state === 'coming' && Date.parse(startsAt) > Date.now();
  const form = useDraftSave({
    name: null,
    saved: useAtOpening(subject, closures ?? []),
    draftOf: startDraft,
    isDirty: never,
    guard: 'pending',
    subject,
    save: async ({ value }: Submitted<readonly WayfindingClosureDto[], EndDraft, EndRun>) => {
      const attempt = await runInSequence(value.jobs, async ({ id }) => {
        try {
          await api.clearWayfindingClosure(id);
        } catch (error) {
          // Ended already, by its time, someone else or a try whose answer was lost: as wanted.
          if (!isApiRequestError(error) || !error.fromApi || error.status !== 404) throw error;
        }
      });
      return value.earlier === null ? attempt : mergeBulkOutcomes(value.earlier, attempt);
    },
    // What failed stays on screen with "Try again".
    draftAfterSave: (outcome, { draft }) => ({
      ...draft,
      outcome: outcome.failed.length === 0 ? null : outcome,
    }),
    onSaved: (outcome) => {
      onEnded();
      if (outcome.failed.length > 0) return;
      onClose();
      toast.success(`${countOf(outcome.done.length, 'closure')} ended`);
    },
    // Each closure's failure is part of the answer; this is for a run that could not finish.
    reread: onEnded,
  });
  const { items, outcome } = form.draft;
  const nameOf = (closure: WayfindingClosureDto) =>
    closureLinesNamed(closureLines(closure, map), NAMED);
  const endAll = () => {
    if (form.locked) return;
    form.submit({
      jobs: outcome === null ? items : outcome.failed.map(({ item }) => item),
      earlier: outcome,
    });
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="End all closures?"
      drafts={[form]}
      testId="wayfinding-end-all-closures-dialog"
      returnFocus="opener"
      footer={
        <>
          <Button onClick={onClose} aria-disabled={form.pending || undefined} data-autofocus>
            {outcome === null ? 'Keep them' : 'Close'}
          </Button>
          <Button
            variant="primary"
            busy={form.pending}
            onClick={endAll}
            data-testid="wayfinding-end-all-closures-confirm"
          >
            {outcome === null ? 'End all' : 'Try again'}
          </Button>
        </>
      }
    >
      <div className="tx-stack">
        {outcome !== null ? (
          <BulkFailures
            words={{
              refused: bulkFailureTitle(outcome.failed.length, items.length, 'closure', 'ended'),
              unconfirmed: 'The end of some closures could not be confirmed',
              reread:
                'The closures are read again. Trying again is safe: one that has already ended stays ended.',
            }}
            failures={outcome.failed.map(({ item, error }) => ({
              item: { name: nameOf(item) },
              error,
            }))}
            {...(outcome.done.length === 0
              ? {}
              : {
                  note: `${countOf(outcome.done.length, 'closure')} ${outcome.done.length === 1 ? 'was' : 'were'} ended.`,
                })}
          />
        ) : (
          <>
            <ul className="tx-wf-preview__reach">
              {items.map((closure) => (
                <li key={closure.id}>
                  {nameOf(closure)}
                  {isComing(closure) && ' (to come)'}
                </li>
              ))}
            </ul>
            <p>
              {!published && 'No version of this map is published, so phones are not affected. '}
              {!published && beforeScreens(held)}
              {items.every(isComing)
                ? `None of these will be closed: ${published ? 'visitors go on being sent' : 'a screen that still shows this map goes on sending people'} all of these ways.`
                : `${published ? 'Visitors who open the map are sent all of these ways again at once' : 'A screen that still shows this map may send people all of these ways again'}, and what was to be closed later is not. End them only when every way can be used.`}
            </p>
          </>
        )}
      </div>
    </Dialog>
  );
}
