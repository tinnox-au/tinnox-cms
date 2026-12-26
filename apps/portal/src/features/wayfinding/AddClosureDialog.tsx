import {
  WAYFINDING_CLOSURE_MAX_DAYS,
  WAYFINDING_CLOSURE_MAX_REFS,
  WAYFINDING_CLOSURE_REASONS,
  type WayfindingClosureCreate,
  type WayfindingClosureDto,
  type WayfindingClosureReason,
  type WayfindingMapDto,
} from '@tinnox/contracts';
import { closureNeedsConfirmation, type WayfindingClosureEffect } from '@tinnox/domain';
import { useEffect, useId, useRef, useState, type FormEvent, type SyntheticEvent } from 'react';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { useDraftSave, type Submitted } from '../../hooks/useDraftSave.ts';
import type { LoadState } from '../../hooks/useLoad.ts';
import { useOpening } from '../../hooks/useOpening.ts';
import { closureScreensNote, guidanceText } from '../../lib/guidance.ts';
import { INCOMPLETE_DATE_TIME } from '../../lib/mediaDetailDraft.ts';
import {
  closedKeys,
  CLOSURE_PHONES_NOTE,
  CLOSURE_REASON_LABELS,
  closureTimes,
  EFFECT_UNKNOWN,
  effectBasis,
  effectLines,
  effectOf,
  zoneTime,
  type ClosureMap,
  type ClosureTimeFaults,
  type ClosureTimes,
} from '../../lib/wayfindingClosures.ts';
import { createdWords, type WriteErrorWords } from '../../lib/writeFailure.ts';
import { useSession } from '../../session/AuthenticatedSession.tsx';
import {
  Banner,
  Button,
  Checkbox,
  Dialog,
  ErrorNotice,
  Field,
  Select,
  Skeleton,
  SkeletonGroup,
  TextInput,
  WriteErrorNotice,
} from '../../ui/index.ts';
import { ClosurePicker } from './ClosurePicker.tsx';
import { useAskBeforeDiscard } from './useAskBeforeDiscard.tsx';
import './wayfinding.css';

export interface AddClosureDialogProps {
  /** The map to close something on; null keeps the dialog closed. */
  readonly map: WayfindingMapDto | null;
  /** What of its published version can be closed, read by the page. */
  readonly choices: LoadState<ClosureMap | null>;
  /** The map's closures as last read, to mark what is closed already. */
  readonly closures: readonly WayfindingClosureDto[];
  /** The zone the times are typed in, and whose it is. */
  readonly zone: string;
  readonly zoneOfSite: boolean;
  readonly onClose: () => void;
  readonly onAdded: (closure: WayfindingClosureDto) => void;
  /** Reads the closures and the map again: after a lost answer, and after a 409 `stale`. */
  readonly onReread: () => void;
}

/** What the closure as it stands does, once the member asked; any change to it takes this away. */
interface Checked {
  /** The version it was worked out on: another one published since makes it void. */
  readonly versionId: string | null;
  readonly times: ClosureTimes;
  readonly effect: WayfindingClosureEffect | null;
}

interface ClosureDraft {
  readonly chosen: readonly string[];
  readonly reason: WayfindingClosureReason | '';
  readonly from: string;
  readonly until: string;
  readonly faults: ClosureTimeFaults & {
    readonly chosen?: string;
    readonly reason?: string;
    readonly confirm?: string;
  };
  readonly checked: Checked | null;
  readonly confirmed: boolean;
  /**
   * The server refused this closure until it is confirmed, whatever was worked out here: it asks
   * with every closure and starting place it holds at the save, and on its own budget of work.
   */
  readonly asked: boolean;
}

const START: ClosureDraft = {
  chosen: [],
  reason: '',
  from: '',
  until: '',
  faults: {},
  checked: null,
  confirmed: false,
  asked: false,
};
const startDraft = (): ClosureDraft => START;
const changed = (draft: ClosureDraft) =>
  draft.chosen.length > 0 || draft.reason !== '' || draft.from !== '' || draft.until !== '';

/** The server asked for the confirmation, and what was worked out here shows no reason. */
const SERVER_ASKED =
  'When you pressed “Close it”, the server worked it out again and found that places are cut off, or could not work it out. Another closure may have been added meanwhile. Look at the map and check that visitors can still get where they need to, and out again.';

const ADD_WORDS: WriteErrorWords = {
  ...createdWords('Nothing was closed', 'closure', 'The list of closures'),
  stale: {
    title: 'The map or its closures changed meanwhile',
    detail:
      'Nothing was closed. The map and its closures are read again: see that what you chose is still right, then check what it does.',
  },
};

/**
 * Closes paths, lifts, stairs or doors of the published map for a time (`map.write`; plan step
 * 5.2, threat T29). In two presses: the first works out what the closure cuts off, from the
 * closures and starting places the server holds then, and says it; the second saves. A closure
 * that takes places away needs a tick in between, which the server asks for too.
 */
export function AddClosureDialog({
  map,
  choices,
  closures,
  zone,
  zoneOfSite,
  onClose,
  onAdded,
  onReread,
}: AddClosureDialogProps) {
  const { held } = useSession().licence;
  const formId = useId();
  const effectId = useId();
  const open = map !== null;
  const subject = useOpening(open);
  const [shown, setShown] = useState(map);
  if (map !== null && map !== shown) setShown(map);
  // The question under way or failed, of one draft of one opening: an answer to another is dropped.
  const [question, setQuestion] = useState<{
    readonly subject: string;
    readonly asked: ClosureDraft;
    readonly error?: unknown;
  } | null>(null);
  const current = question?.subject === subject ? question : null;
  const checking = current !== null && current.error === undefined;
  const checkError = current?.error ?? null;
  const formRef = useRef<HTMLFormElement>(null);
  /** Goes to the first thing to put right, once it has rendered: it may be out of view. */
  const focusFault = () => {
    window.requestAnimationFrame(() => {
      formRef.current?.querySelector<HTMLElement>('[data-fault], [aria-invalid="true"]')?.focus();
    });
  };
  const form = useDraftSave({
    name: null,
    saved: null,
    draftOf: startDraft,
    isDirty: changed,
    guard: 'pending',
    subject,
    save: ({
      value,
    }: Submitted<null, ClosureDraft, { mapId: string; input: WayfindingClosureCreate }>) =>
      api.createWayfindingClosure(value.mapId, value.input),
    onSaved: (closure) => {
      onClose();
      onAdded(closure);
    },
    onFailed: (reason, { draft }) => {
      if (!isApiRequestError(reason) || !reason.fromApi) return;
      // Refused: what was worked out may no longer hold, so it is asked again before the next try.
      const at = (path: string) => reason.details.find((detail) => detail.path === path)?.message;
      const [startsAt, endsAt] = [at('startsAt'), at('endsAt')];
      form.edit({
        ...draft,
        checked: null,
        confirmed: false,
        asked: at('confirmsCutOff') !== undefined,
        faults: {
          ...(startsAt === undefined ? {} : { startsAt }),
          ...(endsAt === undefined ? {} : { endsAt }),
        },
      });
      if (startsAt !== undefined || endsAt !== undefined) focusFault();
      if (reason.code === 'stale') onReread();
    },
    reread: onReread,
  });
  const { draft } = form;
  const leaving = useAskBeforeDiscard({
    entered: form.dirty,
    onClose,
    lost: 'Nothing is closed, and what you entered in this window is lost.',
    testId: 'wayfinding-closure-discard',
  });
  const choice = choices.status === 'ready' ? choices.data : null;
  // A version published meanwhile may lack what was chosen: only what it has counts.
  const items = choice?.items.filter((item) => draft.chosen.includes(item.key)) ?? [];
  const checked =
    draft.checked?.versionId === shown?.publishedVersionId ? (draft.checked ?? null) : null;
  const harms = checked !== null && closureNeedsConfirmation(checked.effect);
  const mustConfirm = checked !== null && (harms || draft.asked);

  // The draft as last rendered, for an answer that arrives after the member changed something.
  const latest = useRef(draft);
  useEffect(() => {
    latest.current = draft;
  }, [draft]);
  // What the check found is read next, so focus and the view go to it: the button that asked now
  // saves, and focus alone would show no more than the heading.
  const found = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (checked === null) return;
    found.current?.focus({ preventScroll: true });
    found.current?.scrollIntoView({ block: 'start' });
  }, [checked]);

  // What went wrong is said at the end of the form, beside the button, and brought into view.
  const problem = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (form.failure !== null || checkError !== null) {
      problem.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [form.failure, checkError]);

  /** A change to what is closed, why or when: what was worked out no longer holds. */
  const change = (next: Partial<ClosureDraft>, fault: keyof ClosureDraft['faults']) => {
    const faults = Object.fromEntries(
      Object.entries(draft.faults).filter(([key]) => key !== fault && key !== 'confirm'),
    );
    form.edit({ ...draft, ...next, faults, checked: null, confirmed: false, asked: false });
  };

  const check = (target: ClosureMap, mapId: string) => {
    const when = closureTimes(draft.from, draft.until, INCOMPLETE_DATE_TIME, zone, Date.now());
    const faults: ClosureDraft['faults'] = {
      ...(when.ok ? {} : when.faults),
      ...(items.length === 0
        ? { chosen: 'Choose at least one path, lift, stairs or door.' }
        : items.length > WAYFINDING_CLOSURE_MAX_REFS
          ? { chosen: `Choose at most ${String(WAYFINDING_CLOSURE_MAX_REFS)} at a time.` }
          : {}),
      ...(draft.reason === '' ? { reason: 'Choose a reason.' } : {}),
    };
    const asked: ClosureDraft = { ...draft, faults, checked: null, confirmed: false };
    form.edit(asked);
    if (!when.ok || Object.keys(faults).length > 0) {
      focusFault();
      return;
    }
    setQuestion({ subject, asked });
    const answered = (error?: unknown) => {
      setQuestion((now) =>
        now?.asked !== asked ? now : error === undefined ? null : { ...now, error },
      );
    };
    const versionId = map?.publishedVersionId ?? null;
    api.listWayfindingClosures(mapId).then(({ items: others, startRefs }) => {
      answered();
      if (latest.current !== asked) return;
      const effect = effectOf(target, items, when.times, others, startRefs);
      form.edit({ ...asked, checked: { versionId, times: when.times, effect } });
    }, answered);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (form.locked || checking || shown === null || choice === null) return;
    if (checked === null) {
      check(choice, shown.id);
      return;
    }
    if (draft.reason === '' || shown.publishedVersionId === null) return;
    if (mustConfirm && !draft.confirmed) {
      form.edit({ ...draft, faults: { confirm: 'Tick this to close anyway.' } });
      focusFault();
      return;
    }
    const refs = (layer: 'path' | 'connector') =>
      items.filter((item) => item.layer === layer).map((item) => item.ref);
    form.submit({
      mapId: shown.id,
      input: {
        versionId: shown.publishedVersionId,
        pathRefs: refs('path'),
        connectorRefs: refs('connector'),
        reason: draft.reason,
        ...checked.times,
        confirmsCutOff: draft.confirmed,
      },
    });
  };

  const typed = (field: 'from' | 'until') => (event: SyntheticEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    // A field filled in part reports '' like an empty one, which would mean "now".
    const text = input.validity.badInput ? INCOMPLETE_DATE_TIME : input.value;
    if (text !== draft[field]) {
      change({ [field]: text }, field === 'from' ? 'startsAt' : 'endsAt');
    }
  };
  const time = (field: 'from' | 'until') => ({
    type: 'datetime-local',
    width: 'md' as const,
    value: draft[field] === INCOMPLETE_DATE_TIME ? '' : draft[field],
    readOnly: form.locked,
    onChange: typed(field),
    onBlur: typed(field),
  });
  const zoneWords = zoneOfSite
    ? `Local time at the map’s site (${zone}).`
    : `This computer’s time zone (${zone}): the map has no site, or the site’s zone could not be read.`;

  return (
    <>
      <Dialog
        open={open}
        onClose={leaving.requestClose}
        size="lg"
        title="Close part of the map"
        description="Visitors’ phones are routed around what you close, from the start to the end you choose. The map itself does not change."
        drafts={[form]}
        testId="wayfinding-closure-dialog"
        footer={
          <>
            <Button onClick={leaving.requestClose} aria-disabled={form.pending || undefined}>
              Cancel
            </Button>
            <Button
              variant="primary"
              type="submit"
              form={formId}
              busy={form.pending || checking}
              aria-disabled={choice === null || undefined}
              data-testid="wayfinding-closure-submit"
            >
              {checked === null ? 'Check what it does' : 'Close it'}
            </Button>
          </>
        }
      >
        <form id={formId} ref={formRef} className="tx-stack" noValidate onSubmit={submit}>
          {choices.status === 'loading' && (
            <SkeletonGroup label="Loading the map">
              <Skeleton variant="block" height="240px" />
            </SkeletonGroup>
          )}
          {choices.status === 'error' && (
            <ErrorNotice
              error={choices.error}
              title="The published map could not be read"
              onRetry={onReread}
            />
          )}
          {choice !== null && (
            <>
              <ClosurePicker
                map={choice}
                chosen={new Set(items.map((item) => item.key))}
                closed={closedKeys(closures)}
                locked={form.locked}
                onToggle={(key) => {
                  const next = draft.chosen.includes(key)
                    ? draft.chosen.filter((item) => item !== key)
                    : [...draft.chosen, key];
                  change({ chosen: next }, 'chosen');
                }}
              />
              <div role="status" data-testid="wayfinding-closure-chosen">
                {items.length === 0
                  ? 'Nothing chosen yet.'
                  : `Chosen: ${items.map((item) => item.name).join('; ')}.`}
              </div>
              {draft.faults.chosen !== undefined && (
                <p className="tx-field__error" role="alert" tabIndex={-1} data-fault>
                  {draft.faults.chosen}
                </p>
              )}
            </>
          )}
          <Field
            label="Reason"
            hint="Visitors read it on their phone. There is no text of your own to add."
            error={draft.faults.reason}
            required
          >
            {(control) => (
              <Select
                {...control}
                value={draft.reason}
                disabled={form.locked}
                data-testid="wayfinding-closure-reason"
                onChange={(event) => {
                  const reason = WAYFINDING_CLOSURE_REASONS.find(
                    (item) => item === event.target.value,
                  );
                  change({ reason: reason ?? '' }, 'reason');
                }}
              >
                <option value="">Choose a reason</option>
                {WAYFINDING_CLOSURE_REASONS.map((reason) => (
                  <option key={reason} value={reason}>
                    {CLOSURE_REASON_LABELS[reason]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <div className="tx-wf-app-facing">
            <Field
              label="From"
              hint={`Leave it empty to close now. ${zoneWords}`}
              error={draft.faults.startsAt}
              optional
            >
              {(control) => (
                <TextInput {...control} {...time('from')} data-testid="wayfinding-closure-from" />
              )}
            </Field>
            <Field
              label="Until"
              hint={`It opens again by itself then. At most ${String(WAYFINDING_CLOSURE_MAX_DAYS)} days.`}
              error={draft.faults.endsAt}
              required
            >
              {(control) => (
                <TextInput {...control} {...time('until')} data-testid="wayfinding-closure-until" />
              )}
            </Field>
          </div>
          {checked !== null && choice !== null && (
            <section
              className="tx-stack"
              aria-labelledby={effectId}
              data-testid="wayfinding-closure-effect"
            >
              <h3 id={effectId} ref={found} tabIndex={-1} className="tx-wf-preview__title">
                What this closure does
              </h3>
              <p data-testid="wayfinding-closure-when">
                Closed from{' '}
                {checked.times.startsAt === null ? 'now' : zoneTime(checked.times.startsAt, zone)}{' '}
                until {zoneTime(checked.times.endsAt, zone)}.
              </p>
              <Banner
                tone={mustConfirm ? 'warn' : 'ok'}
                title={
                  checked.effect === null
                    ? 'What this cuts off is not known'
                    : harms
                      ? 'This cuts visitors off'
                      : draft.asked
                        ? 'The server found more than is shown here'
                        : 'Every place can still be reached and left'
                }
              >
                {checked.effect === null ? (
                  <p>{EFFECT_UNKNOWN}</p>
                ) : (
                  <>
                    <ul className="tx-wf-preview__reach">
                      {effectLines(choice, checked.effect).map((line, index) => (
                        <li key={index}>{line.text}</li>
                      ))}
                    </ul>
                    <p>{effectBasis(checked.effect)}</p>
                    {draft.asked && !harms && <p>{SERVER_ASKED}</p>}
                  </>
                )}
              </Banner>
              <p>
                {CLOSURE_PHONES_NOTE} {guidanceText(closureScreensNote(held), true)}
              </p>
              {mustConfirm && (
                <>
                  <Checkbox
                    checked={draft.confirmed}
                    disabled={form.locked}
                    label={
                      checked.effect === null || !harms
                        ? 'Close it anyway: I have looked at the map, and visitors can still get where they need to and out again.'
                        : 'Close it anyway: I have read what can no longer be reached or left.'
                    }
                    hint="Your confirmation is recorded with the closure."
                    aria-invalid={draft.faults.confirm !== undefined || undefined}
                    data-testid="wayfinding-closure-confirm"
                    onChange={(confirmed) => {
                      form.edit({ ...draft, confirmed, faults: {} });
                    }}
                  />
                  {draft.faults.confirm !== undefined && (
                    <p className="tx-field__error" role="alert">
                      {draft.faults.confirm}
                    </p>
                  )}
                </>
              )}
            </section>
          )}
          {(form.failure !== null || checkError !== null) && (
            <div ref={problem}>
              <WriteErrorNotice failure={form.failure} {...ADD_WORDS} />
              {checkError !== null && (
                <ErrorNotice error={checkError} title="What it does could not be worked out" />
              )}
            </div>
          )}
        </form>
      </Dialog>
      {leaving.question}
    </>
  );
}
