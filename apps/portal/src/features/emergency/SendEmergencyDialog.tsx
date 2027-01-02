import {
  EMERGENCY_BODY_MAX_LENGTH,
  EMERGENCY_DURATIONS_MINUTES,
  EMERGENCY_HEADING_MAX_LENGTH,
  EMERGENCY_SEVERITIES,
  EMERGENCY_TRIGGERS_PER_HOUR,
  type DeliveryStatusView,
  type DisplayDto,
  type EmergencyDetail,
  type EmergencyDurationMinutes,
  type EmergencySeverity,
  type EmergencyTriggerRequest,
} from '@tinnox/contracts';
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { licenceRefusalOf } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import {
  bodyProblem,
  DURATION_LABELS,
  EMERGENCY_SEVERITY_LABELS,
  EMERGENCY_LIMIT_NOTES,
  EMPTY_DRAFT,
  emergencyLimitOf,
  emergencyLimitProblem,
  endsAtLabel,
  headingProblem,
  keyForTrigger,
  lengthCount,
  namesPreview,
  PARKED_CHOOSER_NOTE,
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
import {
  hiddenTicked,
  outsideSearch,
  selectedRows,
  setMany,
  summariseSelection,
  toggleOne,
} from '../../lib/selection.ts';
import { matchesTagFilter } from '../../lib/tagColours.ts';
import { writeFailureOf, type SaveFailure, type WriteErrorWords } from '../../lib/writeFailure.ts';
import { Monitor, SearchX } from '../../ui/icons.ts';
import {
  Banner,
  Button,
  type ButtonProps,
  Checkbox,
  cx,
  Dialog,
  EmptyState,
  ErrorNotice,
  Field,
  Icon,
  SearchField,
  Segmented,
  Select,
  Skeleton,
  SkeletonGroup,
  Textarea,
  TextInput,
  useToast,
  WriteErrorNotice,
} from '../../ui/index.ts';
import { useSession } from '../../session/AuthenticatedSession.tsx';
import { OutsideSearch, PickRow, PickRowSkeletons } from '../shared/PickRow.tsx';
import { ScreenStatusPill } from '../shared/ScreenStatusPill.tsx';
import { TagFilter } from '../shared/TagFilter.tsx';
import { useLoadWhileOpen, type OpenLoadState } from '../shared/useLoadWhileOpen.ts';
import { elementByTestId } from '../shared/useRowFocusReturn.ts';
import { useTags, type TagsResource } from '../shared/useTags.ts';
import { MessagePreview, SEVERITY_ICON } from './parts.tsx';

export interface SendEmergencyDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  /** The server sent the message: the list is read again and the status page opens. */
  readonly onSent: (detail: EmergencyDetail) => void;
  /** The answer was lost: the list of messages is read again (the banner shows one if it went). */
  readonly onReread: () => void;
}

type StatusById = ReadonlyMap<string, DeliveryStatusView>;

function loadDisplays(signal: AbortSignal) {
  return api.listDisplays(signal);
}

async function loadStatuses(signal: AbortSignal): Promise<StatusById> {
  const items = await api.listDisplayStatuses(signal);
  return new Map(items.map((view) => [view.displayId, view]));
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
    'The messages are read again. Before you send another message, close this panel and look for it in the banner at the top of the page or on the Emergency messages page. Trying again from here is safe: it carries the same key, so the server sends it at most once.',
};

type Step = 'compose' | 'confirm';

/**
 * What the confirmation shows and sends, fixed when "Review" was pressed: a screen list read
 * again meanwhile changes neither the count it names nor the request it sends.
 */
interface Confirmed {
  readonly request: EmergencyTriggerRequest;
  readonly scope: 'all' | 'screens';
  readonly count: number;
  readonly names: readonly string[];
  readonly durationMinutes: EmergencyDurationMinutes;
  /** A chosen screen was deleted since: the request must be made again from the panel. */
  readonly blocked: boolean;
}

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
  const [contractProblem, setContractProblem] = useState<string | null>(null);
  const [lastKey, setLastKey] = useState<SentKey | null>(null);
  const [confirmed, setConfirmed] = useState<Confirmed | null>(null);
  const { state: screens, reload: reloadDisplays } = useLoadWhileOpen(open, loadDisplays);
  const { state: statuses, reload: reloadStatuses } = useLoadWhileOpen(open, loadStatuses);
  const [reloaded, setReloaded] = useState(false);
  const reloadScreens = () => {
    setReloaded(true);
    reloadDisplays();
    reloadStatuses();
  };
  // Start early so the chips can be ready at "Choose screens". Sending never waits for tags.
  const tags = useTags('display', open);

  const headingRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const targetRef = useRef<HTMLDivElement>(null);
  const limitRef = useRef<HTMLDivElement>(null);
  const confirmRef = useRef<HTMLHeadingElement>(null);
  const reviewRef = useRef<HTMLButtonElement>(null);
  const [focusOn, setFocusOn] = useState<Step | null>(null);
  useLayoutEffect(() => {
    if (focusOn === null) return;
    if (focusOn === 'confirm') confirmRef.current?.focus();
    else reviewRef.current?.focus();
    setFocusOn(null);
  }, [focusOn]);

  const displays = screens.status === 'ready' ? screens.data : [];
  const chosen =
    draft.scope === 'all'
      ? displays
      : // In the order they were ticked, so the confirmation names the first ones chosen.
        draft.displayIds.flatMap((id) => displays.filter((display) => display.id === id));
  // The licence's limits (shared decision 5; parked screens section 3.12): read-only, or a chosen
  // screen is parked. Without a status we assume no screen is parked. The API decides.
  const { licence } = useSession();
  const statusById = statuses.status === 'ready' ? statuses.data : null;
  const limit = emergencyLimitOf(
    licence.state === 'active',
    chosen.some((display) => statusById?.get(display.id)?.parked === true),
  );
  const problems = {
    heading: headingProblem(draft.heading),
    body: bodyProblem(draft.body),
    limit: emergencyLimitProblem(limit, draft),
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
    if (problems.limit !== null) {
      limitRef.current?.focus();
      return;
    }
    // The request goes out exactly as the confirmation shows it: the chosen screens that exist
    // now, in the order they were ticked.
    const request = triggerRequestOf({ ...draft, displayIds: chosen.map((display) => display.id) });
    if (request === null) {
      // Every check of the panel passed, yet the contract refuses it: say so at the heading
      // rather than doing nothing.
      setContractProblem(
        'The message has characters the screens cannot show. Check the heading and the message.',
      );
      headingRef.current?.focus();
      return;
    }
    setContractProblem(null);
    setConfirmed({
      request,
      scope: draft.scope,
      count: chosen.length,
      names: chosen.map((display) => display.name),
      durationMinutes: draft.durationMinutes,
      blocked: false,
    });
    setStep('confirm');
    setFocusOn('confirm');
  };

  const back = () => {
    if (busy) return;
    setStep('compose');
    setConfirmed(null);
    setFailure(null);
    setFocusOn('compose');
  };

  const send = () => {
    if (busy || confirmed === null || confirmed.blocked) return;
    const { request } = confirmed;
    const key = keyForTrigger(lastKey, request, () => crypto.randomUUID());
    // An earlier try of this same request whose answer was lost may have sent it.
    const earlierUnknown =
      lastKey !== null && lastKey.unknown && lastKey.request === JSON.stringify(request);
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
            'A screen whose player is reporting should show it within about 20 seconds. The status page lists what each player reports.',
        });
      },
      (reason: unknown) => {
        setBusy(false);
        const next = writeFailureOf(reason);
        const refusal = triggerRefusalOf(reason, request.target.scope);
        // A retry refused by the limit does not undo the lost answer before it: that try may have
        // sent the message, so the outcome stays unknown and the key stays open.
        const unknown =
          next.kind === 'unconfirmed' || (earlierUnknown && refusal === 'hourly_limit');
        setFailure(unknown ? { kind: 'unconfirmed', error: reason } : next);
        setLastKey({ key, request: sentAs, unknown });
        if (unknown) onReread();
        // A chosen screen was deleted meanwhile: the request cannot go as confirmed. List the
        // screens again for a new choice, made from the panel.
        if (refusal === 'screen_gone') {
          setConfirmed((current) => (current === null ? null : { ...current, blocked: true }));
          reloadScreens();
        }
        // A screen the panel took for live may be parked: its limit shows once the statuses say so.
        if (licenceRefusalOf(reason) === 'licence_restricted') reloadScreens();
      },
    );
  };

  const endsAt = new Date(
    Date.now() + (confirmed?.durationMinutes ?? draft.durationMinutes) * 60_000,
  ).toISOString();
  // A try whose answer was lost, for another message than the one confirmed now.
  const otherUnconfirmed =
    confirmed !== null &&
    lastKey !== null &&
    lastKey.unknown &&
    lastKey.request !== JSON.stringify(confirmed.request);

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
            {/* Keyed per step, so a step's buttons are new elements, never the other step's. */}
            <HeldButton key="cancel" hold={reviewed} onClick={onClose}>
              Cancel
            </HeldButton>
            <Button
              key="review"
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
              key="back"
              onClick={back}
              aria-disabled={busy || undefined}
              data-testid="emergency-send-back"
            >
              Back to edit
            </Button>
            <HeldButton
              key="send"
              variant="danger-solid"
              busy={busy}
              aria-disabled={confirmed === null || confirmed.blocked || undefined}
              onClick={send}
              data-testid="emergency-send-confirm"
            >
              {showOnLabel(confirmed?.count ?? 0)}
            </HeldButton>
          </>
        )
      }
    >
      {step === 'compose' ? (
        <form id={formId} className="tx-stack" noValidate onSubmit={review}>
          {limit !== null && (
            <div
              ref={limitRef}
              tabIndex={-1}
              className="tx-stack"
              data-testid="emergency-send-limit"
            >
              <Banner tone="info" title="Limited by the licence">
                <p>{EMERGENCY_LIMIT_NOTES[limit]}</p>
              </Banner>
              {/* Under the banner, not in it: on the banner's tint the error colour is too faint. */}
              {reviewed && problems.limit !== null && (
                <p className="tx-field__error" role="alert">
                  {problems.limit}
                </p>
              )}
            </div>
          )}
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
            error={reviewed ? (problems.heading ?? contractProblem ?? undefined) : undefined}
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
                // On a touch screen the keyboard would cover the rest of the form (ui/Dialog.tsx).
                data-autofocus="fine-pointer"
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
                  displays={displays}
                  statuses={statuses}
                  reloaded={reloaded}
                  tags={tags}
                  selected={draft.displayIds}
                  onChange={(displayIds) => {
                    edit({ displayIds });
                  }}
                />
              )}
            </div>
          </div>
          <Field
            label="Ends after"
            hint="It ends by itself then, or earlier when someone clears it. 24 hours is the most."
          >
            {(control) => (
              <Select
                {...control}
                value={String(draft.durationMinutes)}
                onChange={(event) => {
                  const minutes = EMERGENCY_DURATIONS_MINUTES.find(
                    (m) => String(m) === event.target.value,
                  );
                  if (minutes !== undefined) edit({ durationMinutes: minutes });
                }}
                data-testid="emergency-send-duration"
              >
                {EMERGENCY_DURATIONS_MINUTES.map((minutes) => (
                  <option key={minutes} value={String(minutes)}>
                    {DURATION_LABELS[minutes]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </form>
      ) : confirmed === null ? null : (
        <div className="tx-stack" data-testid="emergency-send-confirmation">
          <h3 ref={confirmRef} tabIndex={-1} className="tx-emergency-confirm__title">
            Check the message before it goes out
          </h3>
          {otherUnconfirmed && (
            <Banner tone="warn" title="An earlier message from this panel may already be up">
              <p>
                Its answer was lost, so it may have been sent. Look for it in the banner at the top
                of the page before you send this one as well.
              </p>
            </Banner>
          )}
          <WriteErrorNotice
            failure={failure}
            {...SEND_WORDS}
            repeatable
            onRetry={send}
            renderRefusal={(error) => {
              const refusal = triggerRefusalOf(error, confirmed.scope);
              if (refusal === 'hourly_limit') {
                return (
                  <Banner tone="danger" live="assertive" title="Too many messages were sent">
                    <p>
                      {`Too many emergency messages were sent recently, so this one was refused. Nothing was sent. ${retryAfterLabel(error) ?? 'Try again later.'} An organisation may send ${String(EMERGENCY_TRIGGERS_PER_HOUR)} an hour. Messages already up stay up.`}
                    </p>
                  </Banner>
                );
              }
              if (refusal === 'screen_gone') {
                return (
                  <Banner tone="danger" live="assertive" title="A chosen screen no longer exists">
                    <p>
                      It was deleted after the list was read. Nothing was sent. The screens are read
                      again: go back to edit, check the choice and review it again.
                    </p>
                  </Banner>
                );
              }
              return null;
            }}
          />
          <MessagePreview
            severity={confirmed.request.severity}
            content={confirmed.request.content}
            label="The message"
          />
          <dl className="tx-emergency-facts">
            <div>
              <dt>Screens</dt>
              <dd data-testid="emergency-send-screens">
                {confirmed.scope === 'all'
                  ? `${confirmed.count === 1 ? '1 screen' : `All ${String(confirmed.count)} screens`}, and any screen added while it is up.`
                  : `${String(confirmed.count)} ${confirmed.count === 1 ? 'screen' : 'screens'}: ${namesPreview(confirmed.names)}.`}
              </dd>
            </div>
            <div>
              <dt>Ends</dt>
              <dd>
                At about {endsAtLabel(endsAt, Date.now())} (
                {DURATION_LABELS[confirmed.durationMinutes]} after you send it), unless someone
                clears it sooner.
              </dd>
            </div>
            <div>
              <dt>On the screens</dt>
              <dd>
                A screen whose player is reporting should show it within about 20 seconds; one that
                is not reporting shows it when it reports again, if the message is still up. Players
                too old for messages show nothing. The status page lists what each player reports.
              </dd>
            </div>
          </dl>
        </div>
      )}
    </Dialog>
  );
}

/** How long the second tap of a double tap can take. */
const HOLD_MS = 500;

/**
 * A button that takes no press for `HOLD_MS` after it came. The buttons of one step stand where
 * those of the other stood, on a phone exactly there: the second tap of a double tap on "Review"
 * lands on the send button, and on "Back to edit" on Cancel, which would lose the text. A phone
 * may count that tap as a first click (detail 1). The click count stops a slower double click.
 */
function HeldButton({ hold = true, onClick, ...rest }: ButtonProps & { readonly hold?: boolean }) {
  const [held, setHeld] = useState(hold);
  useEffect(() => {
    const timer = window.setTimeout(() => setHeld(false), HOLD_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <Button
      {...rest}
      aria-disabled={held || rest['aria-disabled']}
      onClick={(event) => {
        if (event.detail <= 1) onClick?.(event);
      }}
    />
  );
}

/**
 * Reserve one line when tags are late or failed. The chips may wrap onto several lines,
 * so show them only on request to keep the screens still under the pointer.
 */
function LateTags({ tags, onShow }: { readonly tags: TagsResource; readonly onShow: () => void }) {
  const failed = tags.status === 'error';
  return (
    <div className="tx-emergency-late-tags" aria-live="polite">
      {tags.status === 'loading' && (
        <SkeletonGroup label="Loading tags">
          <Skeleton variant="pill" width="104px" height="28px" />
        </SkeletonGroup>
      )}
      {/* One button for both, so that it keeps the focus when another try finds tags. */}
      {(failed || tags.tags.length > 0) && (
        <Button size="sm" onClick={failed ? tags.reload : onShow}>
          {failed ? 'Tags not loaded. Try again' : 'Filter by tag'}
        </Button>
      )}
    </div>
  );
}

/**
 * The screens to choose from (section 10): the screens list's search, tag filter and status, as
 * checkboxes. Mounted only while "Choose screens" is on.
 */
function ScreenChooser({
  displays,
  statuses,
  reloaded,
  tags,
  selected,
  onChange,
}: {
  readonly displays: readonly DisplayDto[];
  readonly statuses: OpenLoadState<StatusById>;
  readonly reloaded: boolean;
  readonly tags: TagsResource;
  readonly selected: readonly string[];
  readonly onChange: (ids: readonly string[]) => void;
}) {
  // A reload keeps the old answer until the new one arrives. On Back to edit either
  // a pill or a warning may still change, so reserve the room for this whole visit.
  const [lateStatuses] = useState(reloaded || statuses.status === 'loading');
  const statusById = statuses.status === 'ready' ? statuses.data : null;
  const [late] = useState(tags.status !== 'ready');
  const [asked, setAsked] = useState(false);
  const clickedSince = useRef(false);
  useLayoutEffect(() => {
    // The chips replace the button, so move its focus to the first chip.
    if (asked) elementByTestId('emergency-send-tags')()?.querySelector('button')?.focus();
  }, [asked]);
  const [query, setQuery] = useState('');
  const [tagIds, setTagIds] = useState<ReadonlySet<string>>(new Set());
  // The ticks when the search or the tags last changed (`hiddenTicked`).
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  const set = new Set(selected);
  const shown = displays.filter(
    (display) =>
      matchesSearch([display.name, display.description], query) &&
      matchesTagFilter(display.tagIds, tagIds),
  );
  const shownIds = shown.map((display) => display.id);
  const summary = summariseSelection(shownIds, set);
  const filtering = query.trim() !== '' || tagIds.size > 0;
  // Every ticked screen gets the message, so one the search hides is listed all the same.
  const hidden = hiddenTicked(displays, shown, set, kept, (display) => display.id);
  // Ticked order is kept, so the confirmation names the first ones chosen.
  const ordered = (next: ReadonlySet<string>) => [
    ...selected.filter((id) => next.has(id)),
    ...displays.map((display) => display.id).filter((id) => next.has(id) && !set.has(id)),
  ];

  const row = (display: DisplayDto) => (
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
      meta={
        // Parked first: it decides what the message may be (a screen being paired counts
        // as in use before its player is listed; parked screens section 3.1).
        statusById?.get(display.id)?.parked === true
          ? PARKED_CHOOSER_NOTE
          : display.player === null
            ? 'No player paired'
            : null
      }
      end={
        statuses.status === 'error' && !lateStatuses ? undefined : (
          <ScreenStatusPill
            view={statusById?.get(display.id)}
            loading={statuses.status === 'loading'}
            {...(statuses.status === 'ready' ? { fetchedAt: statuses.fetchedAt } : {})}
            detail="below"
          />
        )
      }
      testId="emergency-send-option"
      onChange={() => {
        onChange(ordered(toggleOne(set, display.id)));
      }}
    />
  );

  if (displays.length === 0) {
    return (
      <EmptyState variant="inline" level={3} icon={Monitor} title="No screens yet">
        A message goes to screens of this organisation; there are none yet.
      </EmptyState>
    );
  }
  const filter = (
    <TagFilter
      tags={tags}
      selected={tagIds}
      onChange={(next) => {
        setTagIds(next);
        setKept(set);
      }}
      testId="emergency-send-tags"
    />
  );
  const statusWarning = statuses.status === 'error' && (
    <Banner
      tone="warn"
      title="The status of the screens could not be loaded"
      live={lateStatuses ? 'polite' : 'off'}
    >
      You can still choose screens.
    </Banner>
  );
  return (
    <div className={cx('tx-stack', lateStatuses && 'tx-emergency-late-statuses')}>
      <SearchField
        label="Search screens"
        value={query}
        onChange={(next) => {
          setQuery(next);
          setKept(set);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.preventDefault();
        }}
        data-testid="emergency-send-search"
      />
      {late && !asked && (
        <LateTags
          tags={tags}
          onShow={() => {
            setAsked(true);
          }}
        />
      )}
      {!late && filter}
      {asked && (
        // The second click of a double click on "Filter by tag" lands on a chip: it chooses no tag.
        // After any other click here, a quick second one counts as usual.
        <div
          onClickCapture={(event) => {
            if (event.detail > 1 && !clickedSince.current) event.stopPropagation();
            else clickedSince.current = true;
          }}
        >
          {filter}
        </div>
      )}
      {!lateStatuses && statusWarning}
      <p className="tx-small tx-muted" aria-live="polite" data-testid="emergency-send-count">
        {selectedRows(displays, set, (display) => display.id).length} of {displays.length} screens
        chosen
        {outsideSearch(selectedRows(hidden, set, (display) => display.id).length)}
      </p>
      {shownIds.length > 1 && (
        <div className="tx-shared-picklist__all">
          <Checkbox
            checked={summary === 'all'}
            mixed={summary === 'some'}
            label={filtering ? `All ${String(shownIds.length)} screens found` : 'All screens'}
            onChange={() => {
              onChange(ordered(setMany(set, shownIds, summary !== 'all')));
            }}
            data-testid="emergency-send-all"
          />
        </div>
      )}
      <div className="tx-shared-picklist" role="group" aria-label="Screens">
        {shown.map(row)}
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
                // This button goes with the empty state.
                elementByTestId('emergency-send-search')()?.focus();
              }}
            >
              Clear filters
            </Button>
          }
        >
          Try another name or tag.
        </EmptyState>
      )}
      <OutsideSearch
        ids={hidden.map((display) => display.id)}
        selected={set}
        onChange={(next) => {
          onChange(ordered(next));
        }}
        testId="emergency-send-outside-all"
      >
        {hidden.map(row)}
      </OutsideSearch>
      {lateStatuses && statusWarning}
    </div>
  );
}
