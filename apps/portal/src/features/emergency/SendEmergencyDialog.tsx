import {
  EMERGENCY_BODY_MAX_LENGTH,
  EMERGENCY_DURATIONS_MINUTES,
  EMERGENCY_HEADING_MAX_LENGTH,
  EMERGENCY_SEVERITIES,
  type DeliveryStatusView,
  type DisplayDto,
  type EmergencyDetail,
  type EmergencySeverity,
} from '@tinnox/contracts';
import { useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { isAbort } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import {
  bodyProblem,
  DURATION_LABELS,
  EMERGENCY_SEVERITY_LABELS,
  EMPTY_DRAFT,
  endsAtLabel,
  headingProblem,
  keyForTrigger,
  lengthCount,
  namesPreview,
  retryAfterLabel,
  SEVERITY_HINTS,
  showOnLabel,
  targetProblem,
  triggerRefusalOf,
  triggerRequestOf,
  type EmergencyDraft,
  type SentKey,
} from '../../lib/emergency.ts';
import { matchesSearch } from '../../lib/listView.ts';
import { setMany, summariseSelection, toggleOne } from '../../lib/selection.ts';
import { matchesTagFilter } from '../../lib/tagColours.ts';
import { writeFailureOf, type SaveFailure, type WriteErrorWords } from '../../lib/writeFailure.ts';
import { Monitor, SearchX } from '../../ui/icons.ts';
import {
  Banner,
  Button,
  Checkbox,
  Dialog,
  EmptyState,
  ErrorNotice,
  Field,
  Icon,
  SearchField,
  Segmented,
  SkeletonGroup,
  Textarea,
  TextInput,
  useToast,
  WriteErrorNotice,
} from '../../ui/index.ts';
import { PickRow, PickRowSkeletons } from '../shared/PickRow.tsx';
import { ScreenStatusPill } from '../shared/ScreenStatusPill.tsx';
import { TagFilter } from '../shared/TagFilter.tsx';
import { useLoadWhileOpen } from '../shared/useLoadWhileOpen.ts';
import { useTags } from '../shared/useTags.ts';
import { MessagePreview, SEVERITY_ICON } from './parts.tsx';

export interface SendEmergencyDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  /** The server sent the message: the list is read again and the status page opens. */
  readonly onSent: (detail: EmergencyDetail) => void;
  /** The answer was lost: the list of messages is read again (the banner shows one if it went). */
  readonly onReread: () => void;
}

interface ScreensData {
  readonly displays: readonly DisplayDto[];
  /** Null when the statuses could not be read; the screens are still listed. */
  readonly statusById: ReadonlyMap<string, DeliveryStatusView> | null;
}

async function loadScreens(signal: AbortSignal): Promise<ScreensData> {
  const statuses = api.listDisplayStatuses(signal).then(
    (items) => ({ items, error: null as unknown }),
    (error: unknown) => ({ items: null, error }),
  );
  const displays = await api.listDisplays(signal);
  const status = await statuses;
  if (status.items === null) {
    if (isAbort(status.error)) throw status.error;
    return { displays, statusById: null };
  }
  return { displays, statusById: new Map(status.items.map((view) => [view.displayId, view])) };
}

/**
 * What the confirmation says when the message did not go out. A lost answer is repeatable: the
 * send carries the same Idempotency-Key while the outcome is unknown, so the server answers the
 * message it made, if it made one, and never sends a second.
 */
const SEND_WORDS: WriteErrorWords = {
  refused: 'The message was not sent',
  unconfirmed: 'The message could not be confirmed',
  reread:
    'The messages are read again: if it was sent, the banner at the top of the page shows it. Sending again from here is safe: it carries the same key, so the server sends it at most once.',
};

type Step = 'compose' | 'confirm';

/**
 * "Send emergency message" (stage-c-emergency.md sections 3 and 10): one panel, then one
 * confirmation. The panel takes the severity, the heading and the message within the contract's
 * limits, all screens or chosen ones, and how long; "Review" checks it. The confirmation shows
 * the message as it will look, how many screens it covers with the names of up to five, and when
 * it ends, and only its "Show on 12 screens" sends. Focus starts on the confirmation's heading,
 * not on that button, and Enter there sends nothing, so it is never sent by a key press meant for
 * the panel. Admins and Owners only; `EmergencyProvider` mounts it afresh for every opening.
 */
export function SendEmergencyDialog({ open, onClose, onSent, onReread }: SendEmergencyDialogProps) {
  const toast = useToast();
  const formId = useId();
  const [draft, setDraft] = useState<EmergencyDraft>(EMPTY_DRAFT);
  const [step, setStep] = useState<Step>('compose');
  const [reviewed, setReviewed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<SaveFailure | null>(null);
  const [lastKey, setLastKey] = useState<SentKey | null>(null);
  const { state: screens, reload: reloadScreens } = useLoadWhileOpen(open, loadScreens);

  const headingRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const targetRef = useRef<HTMLDivElement>(null);
  const confirmRef = useRef<HTMLHeadingElement>(null);
  const reviewRef = useRef<HTMLButtonElement>(null);
  const [focusOn, setFocusOn] = useState<Step | null>(null);
  useLayoutEffect(() => {
    if (focusOn === null) return;
    if (focusOn === 'confirm') confirmRef.current?.focus();
    else reviewRef.current?.focus();
    setFocusOn(null);
  }, [focusOn]);

  const displays = screens.status === 'ready' ? screens.data.displays : [];
  const chosen =
    draft.scope === 'all'
      ? displays
      : // In the order they were ticked, so the confirmation names the first ones chosen.
        draft.displayIds.flatMap((id) => displays.filter((display) => display.id === id));
  const problems = {
    heading: headingProblem(draft.heading),
    body: bodyProblem(draft.body),
    target:
      screens.status !== 'ready'
        ? 'The screens are not loaded yet.'
        : draft.scope === 'all' && displays.length === 0
          ? 'There are no screens to send to yet.'
          : targetProblem({ ...draft, displayIds: chosen.map((display) => display.id) }),
  };

  const edit = (change: Partial<EmergencyDraft>) => {
    if (busy) return;
    setDraft((current) => ({ ...current, ...change }));
  };

  const review = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setReviewed(true);
    if (problems.heading !== null) {
      headingRef.current?.focus();
      return;
    }
    if (problems.body !== null) {
      bodyRef.current?.focus();
      return;
    }
    if (problems.target !== null) {
      targetRef.current?.focus();
      return;
    }
    setStep('confirm');
    setFocusOn('confirm');
  };

  const back = () => {
    if (busy) return;
    setStep('compose');
    setFailure(null);
    setFocusOn('compose');
  };

  // The request goes out exactly as the confirmation shows it: the chosen screens that still
  // exist, in the order they were ticked.
  const request = triggerRequestOf({
    ...draft,
    displayIds: draft.displayIds.filter((id) => chosen.some((display) => display.id === id)),
  });

  const send = () => {
    if (busy || request === null) return;
    const key = keyForTrigger(lastKey, request, () => crypto.randomUUID());
    const sentAs = JSON.stringify(request);
    setBusy(true);
    setFailure(null);
    api.triggerEmergency(request, key).then(
      (detail) => {
        setBusy(false);
        setLastKey(null);
        onClose();
        onSent(detail);
        toast.success('Emergency message sent', {
          detail:
            'A screen whose player is reporting shows it within about 20 seconds. The status page lists what each player reports.',
        });
      },
      (reason: unknown) => {
        setBusy(false);
        const next = writeFailureOf(reason);
        setFailure(next);
        setLastKey({ key, request: sentAs, unknown: next.kind === 'unconfirmed' });
        if (next.kind === 'unconfirmed') onReread();
        // A chosen screen was deleted meanwhile: list the screens again for a new choice.
        if (triggerRefusalOf(reason) === 'screen_gone') reloadScreens();
      },
    );
  };

  const screenCount = chosen.length;
  const endsAt = new Date(Date.now() + draft.durationMinutes * 60_000).toISOString();

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="md"
      busy={busy}
      title="Send emergency message"
      description="It covers what the chosen screens show until it ends or someone clears it. Nothing that is published changes."
      testId="emergency-send-dialog"
      footer={
        step === 'compose' ? (
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button
              ref={reviewRef}
              variant="primary"
              type="submit"
              form={formId}
              data-testid="emergency-send-review"
            >
              Review
            </Button>
          </>
        ) : (
          <>
            <Button
              onClick={back}
              aria-disabled={busy || undefined}
              data-testid="emergency-send-back"
            >
              Back to edit
            </Button>
            <Button
              variant="danger-solid"
              busy={busy}
              aria-disabled={request === null || undefined}
              onClick={send}
              data-testid="emergency-send-confirm"
            >
              {showOnLabel(screenCount)}
            </Button>
          </>
        )
      }
    >
      {step === 'compose' ? (
        <form id={formId} className="tx-stack" noValidate onSubmit={review}>
          <div className="tx-field">
            <span className="tx-field__label">Severity</span>
            <Segmented<EmergencySeverity>
              label="Severity"
              options={EMERGENCY_SEVERITIES.map((severity) => ({
                value: severity,
                label: EMERGENCY_SEVERITY_LABELS[severity],
                icon: SEVERITY_ICON[severity],
              }))}
              value={draft.severity}
              onChange={(severity) => {
                edit({ severity });
              }}
            />
            <p className="tx-field__hint">{SEVERITY_HINTS[draft.severity]}</p>
          </div>
          <Field
            label="Heading"
            required
            error={reviewed ? (problems.heading ?? undefined) : undefined}
            hint={`One line. ${lengthCount(draft.heading, EMERGENCY_HEADING_MAX_LENGTH)}.`}
          >
            {(control) => (
              <TextInput
                {...control}
                ref={headingRef}
                value={draft.heading}
                width="full"
                maxLength={EMERGENCY_HEADING_MAX_LENGTH}
                autoComplete="off"
                data-autofocus
                onChange={(event) => {
                  edit({ heading: event.target.value });
                }}
                data-testid="emergency-send-heading"
              />
            )}
          </Field>
          <Field
            label="Message"
            optional
            error={reviewed ? (problems.body ?? undefined) : undefined}
            hint={`Up to two line breaks. ${lengthCount(draft.body, EMERGENCY_BODY_MAX_LENGTH)}.`}
          >
            {(control) => (
              <Textarea
                {...control}
                ref={bodyRef}
                value={draft.body}
                rows={3}
                maxLength={EMERGENCY_BODY_MAX_LENGTH}
                onChange={(event) => {
                  edit({ body: event.target.value });
                }}
                data-testid="emergency-send-body"
              />
            )}
          </Field>
          <MessagePreview
            severity={draft.severity}
            content={{ type: 'text', heading: draft.heading, body: draft.body }}
            label="Preview. Each screen fits the message to its own shape."
          />
          <div className="tx-field">
            <span className="tx-field__label">Screens</span>
            <Segmented<'all' | 'screens'>
              label="Screens"
              options={[
                { value: 'all', label: 'All screens' },
                { value: 'screens', label: 'Choose screens' },
              ]}
              value={draft.scope}
              onChange={(scope) => {
                edit({ scope });
              }}
            />
            <div ref={targetRef} tabIndex={-1} className="tx-emergency-target">
              {reviewed && problems.target !== null && (
                <p className="tx-field__error" role="alert">
                  {problems.target}
                </p>
              )}
              {screens.status === 'loading' && (
                <SkeletonGroup label="Loading screens" className="tx-shared-picklist">
                  <PickRowSkeletons />
                </SkeletonGroup>
              )}
              {screens.status === 'error' && (
                <ErrorNotice
                  error={screens.error}
                  title="The screens could not be loaded"
                  onRetry={reloadScreens}
                />
              )}
              {screens.status === 'ready' && draft.scope === 'all' && (
                <p className="tx-field__hint">
                  Every screen of the organisation: {displays.length} now, and any screen added
                  while the message is up.
                </p>
              )}
              {screens.status === 'ready' && draft.scope === 'screens' && (
                <ScreenChooser
                  data={screens.data}
                  fetchedAt={screens.fetchedAt}
                  selected={draft.displayIds}
                  onChange={(displayIds) => {
                    edit({ displayIds });
                  }}
                />
              )}
            </div>
          </div>
          <div className="tx-field">
            <span className="tx-field__label">Ends after</span>
            <Segmented<string>
              label="Ends after"
              options={EMERGENCY_DURATIONS_MINUTES.map((minutes) => ({
                value: String(minutes),
                label: DURATION_LABELS[minutes],
              }))}
              value={String(draft.durationMinutes)}
              onChange={(value) => {
                const minutes = EMERGENCY_DURATIONS_MINUTES.find((m) => String(m) === value);
                if (minutes !== undefined) edit({ durationMinutes: minutes });
              }}
            />
            <p className="tx-field__hint">
              It ends by itself then, or earlier when someone clears it. 24 hours is the most.
            </p>
          </div>
        </form>
      ) : (
        <div className="tx-stack" data-testid="emergency-send-confirmation">
          <h3 ref={confirmRef} tabIndex={-1} className="tx-emergency-confirm__title">
            Check the message before it goes out
          </h3>
          <WriteErrorNotice
            failure={failure}
            {...SEND_WORDS}
            repeatable
            onRetry={send}
            renderRefusal={(error) => {
              const refusal = triggerRefusalOf(error);
              if (refusal === 'hourly_limit') {
                return (
                  <Banner tone="danger" live="assertive" title="The hourly limit is reached">
                    <p>
                      Your organisation has sent as many emergency messages as it may in one hour.
                      Nothing was sent. {retryAfterLabel(error) ?? 'Try again later.'} Messages
                      already up stay up.
                    </p>
                  </Banner>
                );
              }
              if (refusal === 'screen_gone') {
                return (
                  <Banner tone="danger" live="assertive" title="A chosen screen no longer exists">
                    <p>
                      It was deleted after the list was read. Nothing was sent. The screens are read
                      again: go back to edit, check the choice and send again.
                    </p>
                  </Banner>
                );
              }
              return null;
            }}
          />
          <MessagePreview
            severity={draft.severity}
            content={{ type: 'text', heading: draft.heading, body: draft.body }}
            label="The message"
          />
          <dl className="tx-emergency-facts">
            <div>
              <dt>Screens</dt>
              <dd data-testid="emergency-send-screens">
                {draft.scope === 'all'
                  ? `All ${String(screenCount)} screens, and any screen added while it is up.`
                  : `${String(screenCount)} ${screenCount === 1 ? 'screen' : 'screens'}: ${namesPreview(chosen.map((display) => display.name))}.`}
              </dd>
            </div>
            <div>
              <dt>Ends</dt>
              <dd>
                At about {endsAtLabel(endsAt, Date.now())} ({DURATION_LABELS[draft.durationMinutes]}{' '}
                after you send it), unless someone clears it sooner.
              </dd>
            </div>
            <div>
              <dt>On the screens</dt>
              <dd>
                A screen whose player is reporting shows it within about 20 seconds; one that is not
                reporting shows it when it reports again, if the message is still up. Players too
                old for messages show nothing. The status page lists what each player reports.
              </dd>
            </div>
          </dl>
        </div>
      )}
    </Dialog>
  );
}

/**
 * The screens to choose from (section 10): the screens list's search, tag filter and status, as
 * checkboxes. Mounted only while "Choose screens" is on, so the tags are read only then.
 */
function ScreenChooser({
  data,
  fetchedAt,
  selected,
  onChange,
}: {
  readonly data: ScreensData;
  readonly fetchedAt: number;
  readonly selected: readonly string[];
  readonly onChange: (ids: readonly string[]) => void;
}) {
  const tags = useTags('display');
  const [query, setQuery] = useState('');
  const [tagIds, setTagIds] = useState<ReadonlySet<string>>(new Set());
  const set = new Set(selected);
  const shown = data.displays.filter(
    (display) =>
      matchesSearch([display.name, display.description], query) &&
      matchesTagFilter(display.tagIds, tagIds),
  );
  const shownIds = shown.map((display) => display.id);
  const summary = summariseSelection(shownIds, set);
  const filtering = query.trim() !== '' || tagIds.size > 0;
  // Ticked order is kept, so the confirmation names the first ones chosen.
  const ordered = (next: ReadonlySet<string>) => [
    ...selected.filter((id) => next.has(id)),
    ...data.displays.map((display) => display.id).filter((id) => next.has(id) && !set.has(id)),
  ];

  if (data.displays.length === 0) {
    return (
      <EmptyState variant="inline" level={3} icon={Monitor} title="No screens yet">
        A message goes to screens of this organisation; there are none yet.
      </EmptyState>
    );
  }
  return (
    <div className="tx-stack">
      <SearchField
        label="Search screens"
        value={query}
        onChange={setQuery}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.preventDefault();
        }}
        data-testid="emergency-send-search"
      />
      <TagFilter tags={tags} selected={tagIds} onChange={setTagIds} testId="emergency-send-tags" />
      {data.statusById === null && (
        <Banner tone="warn" title="The status of the screens could not be loaded">
          You can still choose screens.
        </Banner>
      )}
      <p className="tx-small tx-muted" aria-live="polite" data-testid="emergency-send-count">
        {selected.length} of {data.displays.length} screens chosen
      </p>
      {shownIds.length > 1 && (
        <div className="tx-shared-picklist__all">
          <Checkbox
            checked={summary === 'all'}
            mixed={summary === 'some'}
            label={filtering ? 'All screens found' : 'All screens'}
            onChange={() => {
              onChange(ordered(setMany(set, shownIds, summary !== 'all')));
            }}
            data-testid="emergency-send-all"
          />
        </div>
      )}
      <div className="tx-shared-picklist" role="group" aria-label="Screens">
        {shown.map((display) => (
          <PickRow
            key={display.id}
            type="checkbox"
            value={display.id}
            checked={set.has(display.id)}
            media={
              <span className="tx-shared-pickrow__icon">
                <Icon icon={Monitor} />
              </span>
            }
            title={display.name}
            meta={display.player === null ? 'No player paired' : null}
            end={
              data.statusById === null ? undefined : (
                <ScreenStatusPill
                  view={data.statusById.get(display.id)}
                  fetchedAt={fetchedAt}
                  detail="below"
                />
              )
            }
            testId="emergency-send-option"
            onChange={() => {
              onChange(ordered(toggleOne(set, display.id)));
            }}
          />
        ))}
      </div>
      {filtering && shown.length === 0 && (
        <EmptyState
          variant="inline"
          level={3}
          icon={SearchX}
          title="No screen matches"
          action={
            <Button
              onClick={() => {
                setQuery('');
                setTagIds(new Set());
              }}
            >
              Clear filters
            </Button>
          }
        >
          Try another name or tag.
        </EmptyState>
      )}
    </div>
  );
}
