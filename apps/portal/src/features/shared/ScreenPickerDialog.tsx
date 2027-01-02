import type { DeliveryStatusView, DisplayDto } from '@tinnox/contracts';
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '../../api/index.ts';
import { savesPending, type AnyDraftSave } from '../../hooks/useDraftSave.ts';
import { isAbort, isApiRequestError } from '../../api/client.ts';
import { PICKER_NO_SCREENS } from '../../lib/guidance.ts';
import { assignedContent, sameContent } from '../../lib/assignedContent.ts';
import { countOf } from '../../lib/bulkOutcome.ts';
import { matchesSearch } from '../../lib/listView.ts';
import { matchesTagFilter } from '../../lib/tagColours.ts';
import {
  hiddenTicked,
  outsideSearch,
  selectedRows,
  setMany,
  summariseSelection,
  toggleOne,
} from '../../lib/selection.ts';
import { useCan } from '../../session/AuthenticatedSession.tsx';
import type { SaveFailure, WriteErrorWords } from '../../lib/writeFailure.ts';
import { Monitor, SearchX } from '../../ui/icons.ts';
import {
  Banner,
  Button,
  ButtonLink,
  Checkbox,
  Dialog,
  EmptyState,
  ErrorNotice,
  WriteErrorNotice,
  Icon,
  SearchField,
  SkeletonGroup,
} from '../../ui/index.ts';
import { Guidance } from './Guidance.tsx';
import { PickerButtons } from './PickerButtons.tsx';
import { OutsideSearch, PickRow, PickRowSkeletons } from './PickRow.tsx';
import { ScreenStatusPill } from './ScreenStatusPill.tsx';
import { TagFilter } from './TagFilter.tsx';
import './shared.css';
import { useLoadWhileOpen } from './useLoadWhileOpen.ts';
import { elementByTestId } from './useRowFocusReturn.ts';
import { useSettledFocus } from './useSettledFocus.ts';
import { useTags } from './useTags.ts';
import { PICKER_WORDS } from './pickerWords.ts';

export interface ScreenPickerDialogProps {
  readonly open: boolean;
  /** Cancel, Escape and the close button. The caller also closes it after a successful save. */
  readonly onClose: () => void;
  /**
   * The primary button, with the chosen screens (one with `multiple` off). The dialog does
   * not save and does not close itself: do the work, show `busy` meanwhile, then close it,
   * or pass what went wrong as `failure`.
   */
  readonly onConfirm: (displays: readonly DisplayDto[]) => void;
  /** Any number of screens (checkboxes) instead of one (radio buttons). Default false. */
  readonly multiple?: boolean;
  /** Default "Choose a screen" or "Choose screens". */
  readonly title?: string;
  /**
   * A function gets the screens that are chosen now, for a sentence that depends on them:
   * "A screen that has a schedule or a layout gets this playlist instead."
   */
  readonly description?: ReactNode | ((chosen: readonly DisplayDto[]) => ReactNode);
  /**
   * Default "Choose screen" or "Choose N screens". A function gets the number chosen:
   * `(count) => \`Assign to ${count} screens\``.
   */
  readonly confirmLabel?: string | ((count: number) => string);
  /**
   * Display ids that are ticked when the dialog opens. They are listed first, so all are in sight.
   * A function gets the screens as this dialog read them, for a caller that replaces what they
   * have: when they are read again, a tick on a screen that has something else by then goes.
   */
  readonly initialSelectedIds?:
    readonly string[] | ((displays: readonly DisplayDto[]) => readonly string[]);
  /**
   * False while the caller still reads what `initialSelectedIds`, `disabledReason` and `rowNote`
   * depend on: the screens wait for it, and what starts ticked is read then. Default true.
   */
  readonly ready?: boolean;
  /** A reason a screen cannot be chosen here, or null. The row is shown but disabled. */
  readonly disabledReason?: (display: DisplayDto) => string | null;
  /** The second line of a screen's row, or null for what it has assigned. */
  readonly rowNote?: (display: DisplayDto) => string | null;
  /** A quieter button beside the primary one that does something else with the same choice. */
  readonly alternative?: {
    readonly label: string;
    readonly onConfirm: (displays: readonly DisplayDto[]) => void;
    /** Why it would do nothing for the screens chosen now, or null. */
    readonly heldReason: (displays: readonly DisplayDto[]) => string | null;
  };
  /** The caller is saving: the dialog cannot be dismissed and the button shows it. */
  readonly busy?: boolean;
  /**
   * The caller's draft, from `useDraftSave`: while its save is pending the dialog is `busy`, and
   * the browser asks before a reload (`Dialog`'s `drafts`). Give it instead of `busy`.
   */
  readonly drafts?: readonly AnyDraftSave[];
  /** The failure of the caller's save (`form.failure`), shown in the dialog by WriteErrorNotice. */
  readonly failure?: SaveFailure | null;
  /** What that notice says. Default: PICKER_WORDS ("The change was not saved"). */
  readonly failureWords?: WriteErrorWords;
  /** Default `shared-screen-picker`. */
  readonly testId?: string;
}

interface ScreensData {
  readonly displays: readonly DisplayDto[];
  /** Null when the statuses could not be read; the screens are still listed. */
  readonly statusById: ReadonlyMap<string, DeliveryStatusView> | null;
  readonly statusError: unknown;
}

const LOADING = { status: 'loading' } as const;
const NO_IDS: ReadonlySet<string> = new Set();
const NO_SCREENS: readonly DisplayDto[] = [];

async function loadScreens(signal: AbortSignal): Promise<ScreensData> {
  const statuses = api.listDisplayStatuses(signal).then(
    (items) => ({ items, error: null as unknown }),
    (error: unknown) => ({ items: null, error }),
  );
  const displays = await api.listDisplays(signal);
  const status = await statuses;
  if (status.items === null) {
    if (isAbort(status.error)) throw status.error;
    return { displays, statusById: null, statusError: status.error };
  }
  return {
    displays,
    statusById: new Map(status.items.map((view) => [view.displayId, view])),
    statusError: null,
  };
}

/** "Assigned: Reception loop", "Assigned: schedule Weekdays", "Assigned: layout Foyer band". */
function contentLabel(display: DisplayDto): string {
  const content = assignedContent(display);
  if (content === null) return 'Nothing assigned';
  return content.kind === 'playlist'
    ? `Assigned: ${content.name}`
    : `Assigned: ${content.kind} ${content.name}`;
}

/**
 * Chooses one screen or several: a searchable list with each screen's status pill (what its
 * player last reported, and when) and the playlist, schedule or layout assigned to it. Screens and statuses are
 * loaded afresh each time the dialog opens. If only the statuses cannot be read, the screens
 * are still listed and a notice says so.
 */
export function ScreenPickerDialog({
  open,
  onClose,
  onConfirm,
  multiple = false,
  title,
  description,
  confirmLabel,
  initialSelectedIds,
  ready = true,
  disabledReason,
  rowNote,
  alternative,
  busy: busyGiven = false,
  drafts,
  failure = null,
  failureWords = PICKER_WORDS,
  testId = 'shared-screen-picker',
}: ScreenPickerDialogProps) {
  const busy = busyGiven || savesPending(drafts);
  const groupName = useId();
  const canAddScreen = useCan('screen.setup');
  const { state: loaded, reload } = useLoadWhileOpen(open, loadScreens);
  // Let the tag filter take its final height before a screen can be pressed.
  const [tagsSettled, setTagsSettled] = useState(false);
  // A normal reload keeps the old error visible. Remount on retry so the screens wait again.
  const [tagsTry, setTagsTry] = useState(0);
  const state = (ready && tagsSettled) || loaded.status === 'error' ? loaded : LOADING;
  const [selected, setSelected] = useState<ReadonlySet<string>>(NO_IDS);
  // The screens the ticks were last checked against; null until the first read of an opening.
  const [checked, setChecked] = useState<readonly DisplayDto[] | null>(null);
  const [query, setQuery] = useState('');
  const [tagIds, setTagIds] = useState<ReadonlySet<string>>(new Set());
  // The ticks when the search or the tags last changed (`hiddenTicked`).
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  const [wasOpen, setWasOpen] = useState(open);
  const listed = state.status === 'ready' ? state.data.displays : NO_SCREENS;
  const replaces = typeof initialSelectedIds === 'function';
  const first = new Set(replaces ? initialSelectedIds(listed) : initialSelectedIds);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setChecked(null);
      setSelected(NO_IDS);
      setQuery('');
      setTagIds(new Set());
      setKept(new Set());
    }
  } else if (open && state.status === 'ready' && listed !== checked) {
    setChecked(listed);
    if (checked === null) {
      setSelected(first);
      // The search may have been typed before they were known.
      setKept(first);
    } else if (replaces) {
      const had = new Map(checked.map((display) => [display.id, assignedContent(display)]));
      const moved = listed.filter(
        (display) =>
          had.has(display.id) &&
          !sameContent(had.get(display.id) ?? null, assignedContent(display)),
      );
      setSelected(
        setMany(
          selected,
          moved.map((display) => display.id),
          false,
        ),
      );
    }
  }

  const bodyRef = useRef<HTMLDivElement>(null);
  useSettledFocus(bodyRef, state.status);

  const displays = [
    ...listed.filter((display) => first.has(display.id)),
    ...listed.filter((display) => !first.has(display.id)),
  ];
  const reasonFor = (display: DisplayDto) => disabledReason?.(display) ?? null;
  const shown = displays.filter(
    (display) =>
      matchesSearch(
        [
          display.name,
          display.assignedPlaylist?.name,
          display.assignedSchedule?.name,
          display.assignedLayout?.name,
          display.description,
        ],
        query,
      ) && matchesTagFilter(display.tagIds, tagIds),
  );
  // Only screens that still exist and may be chosen count, whatever was ticked before.
  const chosen = displays.filter(
    (display) => selected.has(display.id) && reasonFor(display) === null,
  );
  // Every ticked screen is chosen, so one the search hides is listed all the same.
  const hidden = hiddenTicked(
    displays.filter((display) => reasonFor(display) === null),
    shown,
    selected,
    kept,
    (display) => display.id,
  );
  const outside = selectedRows(hidden, selected, (display) => display.id).length;
  const selectableShownIds = shown.filter((d) => reasonFor(d) === null).map((d) => d.id);
  const shownSummary = summariseSelection(selectableShownIds, selected);
  const canConfirm = state.status === 'ready' && chosen.length > 0;
  const searching = query.trim() !== '' || tagIds.size > 0;

  const confirm = () => {
    if (!canConfirm || busy) return;
    onConfirm(chosen);
  };

  const statusById = state.status === 'ready' ? state.data.statusById : null;
  const fetchedAt = state.status === 'ready' ? state.fetchedAt : undefined;
  const row = (display: DisplayDto) => {
    const reason = reasonFor(display);
    const view = statusById?.get(display.id);
    return (
      <PickRow
        key={display.id}
        type={multiple ? 'checkbox' : 'radio'}
        name={groupName}
        value={display.id}
        checked={reason === null && selected.has(display.id)}
        disabled={busy || reason !== null}
        disabledReason={reason ?? undefined}
        media={
          <span className="tx-shared-pickrow__icon">
            <Icon icon={Monitor} />
          </span>
        }
        title={display.name}
        meta={
          rowNote?.(display) ?? `${view?.parked === true ? 'Parked. ' : ''}${contentLabel(display)}`
        }
        end={
          statusById === null ? undefined : (
            <ScreenStatusPill view={view} fetchedAt={fetchedAt} detail="below" />
          )
        }
        testId={`${testId}-option`}
        onChange={() => {
          setSelected(multiple ? toggleOne(selected, display.id) : new Set([display.id]));
        }}
      />
    );
  };

  let label: string;
  if (typeof confirmLabel === 'function') label = confirmLabel(chosen.length);
  else if (confirmLabel !== undefined) label = confirmLabel;
  else if (!multiple) label = 'Choose screen';
  else
    label = chosen.length === 0 ? 'Choose screens' : `Choose ${countOf(chosen.length, 'screen')}`;

  return (
    <Dialog
      testId={testId}
      open={open}
      onClose={onClose}
      title={title ?? (multiple ? 'Choose screens' : 'Choose a screen')}
      description={typeof description === 'function' ? description(chosen) : description}
      size="md"
      busy={busy}
      drafts={drafts}
      footerStart={
        multiple && state.status === 'ready' && displays.length > 0 ? (
          <span aria-live="polite" data-testid={`${testId}-count`}>
            {chosen.length} of {countOf(displays.length, 'screen')} chosen{outsideSearch(outside)}
          </span>
        ) : undefined
      }
      footer={
        <>
          <Button onClick={onClose} aria-disabled={busy || undefined}>
            Cancel
          </Button>
          <PickerButtons
            label={label}
            onConfirm={confirm}
            held={!canConfirm}
            alternative={
              alternative && {
                label: alternative.label,
                heldReason: canConfirm ? alternative.heldReason(chosen) : null,
                onConfirm: () => {
                  alternative.onConfirm(chosen);
                },
              }
            }
            busy={busy}
            testId={testId}
          />
        </>
      }
    >
      <div ref={bodyRef} className="tx-stack">
        <WriteErrorNotice failure={failure} {...failureWords} />
        {(state.status === 'loading' || displays.length > 0) && (
          <SearchField
            className="tx-shared-picker-search"
            label="Search screens"
            value={query}
            onChange={(next) => {
              setQuery(next);
              setKept(selected);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.preventDefault();
            }}
            data-autofocus
            data-testid={`${testId}-search`}
          />
        )}
        {open && (state.status === 'loading' || displays.length > 0) && (
          <PickerTagFilter
            key={tagsTry}
            selected={tagIds}
            onChange={(next) => {
              setTagIds(next);
              setKept(selected);
            }}
            onSettled={setTagsSettled}
            onRetry={() => {
              setTagsTry(tagsTry + 1);
            }}
            testId={`${testId}-tags`}
          />
        )}
        <span className="tx-visually-hidden" aria-live="polite" data-testid={`${testId}-found`}>
          {state.status === 'ready' && searching ? `${countOf(shown.length, 'screen')} found` : ''}
        </span>
        {state.status === 'loading' && (
          <SkeletonGroup label="Loading screens" className="tx-shared-picklist">
            <PickRowSkeletons />
          </SkeletonGroup>
        )}
        {state.status === 'error' && (
          <ErrorNotice
            error={state.error}
            title="The screens could not be loaded"
            onRetry={reload}
          />
        )}
        {state.status === 'ready' && displays.length === 0 && (
          <EmptyState
            variant="inline"
            level={3}
            icon={Monitor}
            title="No screens yet"
            action={
              canAddScreen ? (
                <ButtonLink variant="secondary" to="/screens/new">
                  Add screen
                </ButtonLink>
              ) : undefined
            }
          >
            <Guidance text={PICKER_NO_SCREENS} permission="screen.setup" />
          </EmptyState>
        )}
        {state.status === 'ready' && displays.length > 0 && (
          <>
            {state.data.statusById === null && (
              <Banner
                tone="warn"
                title="The status of the screens could not be loaded"
                actions={
                  <Button size="sm" onClick={reload}>
                    Try again
                  </Button>
                }
              >
                <ErrorText error={state.data.statusError} /> You can still choose a screen.
              </Banner>
            )}
            {multiple && selectableShownIds.length > 1 && (
              <div className="tx-shared-picklist__all">
                <Checkbox
                  checked={shownSummary === 'all'}
                  mixed={shownSummary === 'some'}
                  disabled={busy}
                  label={
                    searching
                      ? `All ${String(selectableShownIds.length)} screens found${
                          selectableShownIds.length < shown.length ? ' that can be ticked' : ''
                        }`
                      : 'All screens'
                  }
                  data-testid={`${testId}-all`}
                  onChange={() => {
                    setSelected(setMany(selected, selectableShownIds, shownSummary !== 'all'));
                  }}
                />
              </div>
            )}
            <div
              className="tx-shared-picklist"
              role={multiple ? 'group' : 'radiogroup'}
              aria-label="Screens"
              onKeyDown={(event) => {
                if (
                  !multiple &&
                  event.key === 'Enter' &&
                  event.target instanceof HTMLInputElement
                ) {
                  event.preventDefault();
                  confirm();
                }
              }}
            >
              {shown.map(row)}
            </div>
            {searching && shown.length === 0 && (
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
                      elementByTestId(`${testId}-search`)()?.focus();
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
              selected={selected}
              onChange={setSelected}
              disabled={busy}
              testId={`${testId}-outside-all`}
            >
              {hidden.map(row)}
            </OutsideSearch>
          </>
        )}
      </div>
    </Dialog>
  );
}

/**
 * Mount only while the dialog is open so each opening reads fresh tags alongside the screens.
 * Tell the dialog when the tags arrive or fail so the filter cannot move rows under the pointer.
 */
function PickerTagFilter({
  selected,
  onChange,
  onSettled,
  onRetry,
  testId,
}: {
  readonly selected: ReadonlySet<string>;
  readonly onChange: (selected: ReadonlySet<string>) => void;
  /** Pass a stable state setter. */
  readonly onSettled: (settled: boolean) => void;
  readonly onRetry: () => void;
  readonly testId: string;
}) {
  const tags = useTags('display');
  const settled = tags.status !== 'loading';
  // On retry the screens may already be visible. Report loading before the next paint.
  useLayoutEffect(() => {
    onSettled(settled);
  }, [onSettled, settled]);
  return (
    <TagFilter
      tags={{ ...tags, reload: onRetry }}
      selected={selected}
      onChange={onChange}
      testId={testId}
    />
  );
}

function ErrorText({ error }: { readonly error: unknown }) {
  const message = error instanceof Error ? error.message : 'An unexpected error occurred.';
  return (
    <>
      {message} {isApiRequestError(error) && <span className="tx-code">{error.code}</span>}
    </>
  );
}
