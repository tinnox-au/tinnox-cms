import type { PlaylistSummaryDto } from '@tinnox/contracts';
import { useId, useRef, useState, type ReactNode } from 'react';
import { api } from '../../api/index.ts';
import { savesPending, type AnyDraftSave } from '../../hooks/useDraftSave.ts';
import { countLabel, matchesSearch } from '../../lib/listView.ts';
import { playlistSummaryLabel } from '../../lib/mediaName.ts';
import { EMPTY_PLAYLIST_META } from '../../lib/screenWizard.ts';
import type { SaveFailure, WriteErrorWords } from '../../lib/writeFailure.ts';
import { CircleDashed, ListVideo, SearchX } from '../../ui/icons.ts';
import {
  Button,
  ButtonLink,
  Dialog,
  EmptyState,
  ErrorNotice,
  WriteErrorNotice,
  Icon,
  SearchField,
  SkeletonGroup,
  type ReturnFocus,
} from '../../ui/index.ts';
import { PickerButtons, type PickerPush } from './PickerButtons.tsx';
import { PickRow, PickRowSkeletons } from './PickRow.tsx';
import { PlaylistMosaic } from './PlaylistMosaic.tsx';
import './shared.css';
import { useLoadWhileOpen } from './useLoadWhileOpen.ts';
import { elementByTestId } from './useRowFocusReturn.ts';
import { useSettledFocus } from './useSettledFocus.ts';
import { ASSIGN_ONLY, ASSIGNED_NOW, EMPTY_PLAYLIST_NOTE, PICKER_WORDS } from './pickerWords.ts';

export interface PlaylistPickerDialogProps {
  readonly open: boolean;
  /** Cancel, Escape and the close button. The caller also closes it after a successful save. */
  readonly onClose: () => void;
  /** Where to return focus when the button that opened the picker has gone. */
  readonly returnFocus?: ReturnFocus;
  /**
   * The primary button. `null` means "No playlist" and is only ever passed with `allowNone`.
   * The dialog does not save and does not close itself: do the work, show `busy` meanwhile,
   * then close it, or pass what went wrong as `failure`.
   */
  readonly onConfirm: (playlist: PlaylistSummaryDto | null) => void;
  /** Default "Choose a playlist". */
  readonly title?: string;
  readonly description?: ReactNode;
  /** Default "Choose playlist". Say what happens: "Assign playlist", "Add to playlist". */
  readonly confirmLabel?: string;
  /**
   * Given, the main button pushes what is chosen too, and `onConfirm` is "Assign only" beside it,
   * held for `currentId`. "No playlist" and a playlist without items cannot be pushed:
   * `onConfirm` is then the one button, under `confirmLabel`.
   */
  readonly push?: PickerPush<PlaylistSummaryDto> | undefined;
  /**
   * The playlist that is chosen when the dialog opens, for example the one assigned now.
   * With `allowNone`, null starts on "No playlist"; left out, or while it is not known, nothing is
   * chosen.
   */
  readonly currentId?: string | null | undefined;
  /** Offers "No playlist" as the first choice. Default false. */
  readonly allowNone?: boolean;
  /** The second line of "No playlist": what choosing it means here. */
  readonly noneHint?: string;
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
  /** A reason a playlist cannot be chosen here, or null. The row is shown but disabled. */
  readonly disabledReason?: (playlist: PlaylistSummaryDto) => string | null;
  /** Default `shared-playlist-picker`. */
  readonly testId?: string;
}

/** `undefined`: nothing chosen yet. `null`: "No playlist". */
type Choice = string | null | undefined;

function loadPlaylists(signal: AbortSignal): Promise<PlaylistSummaryDto[]> {
  return api.listPlaylists(signal);
}

/**
 * Chooses one playlist: a searchable list with each playlist's thumbnail mosaic, item count
 * and loop length. The list is loaded afresh each time the dialog opens. "No playlist" is
 * offered only when the caller allows it.
 */
export function PlaylistPickerDialog({
  open,
  onClose,
  returnFocus,
  onConfirm,
  title = 'Choose a playlist',
  description,
  confirmLabel = 'Choose playlist',
  push,
  currentId,
  allowNone = false,
  noneHint,
  busy: busyGiven = false,
  drafts,
  failure = null,
  failureWords = PICKER_WORDS,
  disabledReason,
  testId = 'shared-playlist-picker',
}: PlaylistPickerDialogProps) {
  const busy = busyGiven || savesPending(drafts);
  const groupName = useId();
  const { state, reload } = useLoadWhileOpen(open, loadPlaylists);
  const start: Choice = allowNone ? currentId : (currentId ?? undefined);
  const [choice, setChoice] = useState(start);
  const [query, setQuery] = useState('');
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setChoice(start);
      setQuery('');
    }
  }

  const bodyRef = useRef<HTMLDivElement>(null);
  useSettledFocus(bodyRef, state.status);

  const playlists = state.status === 'ready' ? state.data : [];
  const shown = playlists.filter((playlist) =>
    matchesSearch([playlist.name, playlist.description], query),
  );
  const searching = query.trim() !== '';
  // Only a row in view counts: one that the search hides must not be sent by the main button.
  const chosen = typeof choice === 'string' ? shown.find((p) => p.id === choice) : undefined;
  const canConfirm =
    state.status === 'ready' &&
    (chosen !== undefined
      ? (disabledReason?.(chosen) ?? null) === null
      : choice === null && allowNone && !searching);

  // Undefined for a choice that cannot be pushed.
  const pushes = choice === null || chosen?.itemCount === 0 ? undefined : push;
  const confirm = () => {
    if (!canConfirm || busy) return;
    if (pushes !== undefined && chosen !== undefined) pushes.onConfirm(chosen);
    else onConfirm(chosen ?? null);
  };

  return (
    <Dialog
      testId={testId}
      open={open}
      onClose={onClose}
      returnFocus={returnFocus}
      title={title}
      description={
        pushes?.description ??
        // The row has it too, on one line that a phone cuts.
        (push !== undefined && chosen?.itemCount === 0 ? (
          <>
            {description} {EMPTY_PLAYLIST_NOTE}
          </>
        ) : (
          description
        ))
      }
      size="md"
      busy={busy}
      drafts={drafts}
      footerStart={
        state.status === 'ready' && playlists.length > 0 ? (
          <span aria-live="polite">
            {searching
              ? `${shown.length} of ${countLabel(playlists.length, 'playlist')}`
              : countLabel(playlists.length, 'playlist')}
          </span>
        ) : undefined
      }
      footer={
        <>
          <Button onClick={onClose} aria-disabled={busy || undefined}>
            Cancel
          </Button>
          <PickerButtons
            label={pushes?.label ?? confirmLabel}
            onConfirm={confirm}
            held={!canConfirm}
            alternative={
              pushes && {
                label: ASSIGN_ONLY,
                heldReason: canConfirm && choice === currentId ? ASSIGNED_NOW : null,
                onConfirm: () => {
                  onConfirm(chosen ?? null);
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
        {(state.status === 'loading' || playlists.length > 0) && (
          <SearchField
            className="tx-shared-picker-search"
            label="Search playlists"
            value={query}
            onChange={setQuery}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.preventDefault();
            }}
            data-autofocus
            data-testid={`${testId}-search`}
          />
        )}
        {state.status === 'loading' && (
          <SkeletonGroup label="Loading playlists" className="tx-shared-picklist">
            <PickRowSkeletons />
          </SkeletonGroup>
        )}
        {state.status === 'error' && (
          <ErrorNotice
            error={state.error}
            title="The playlists could not be loaded"
            onRetry={reload}
          />
        )}
        {state.status === 'ready' && playlists.length === 0 && !allowNone && (
          <EmptyState
            variant="inline"
            level={3}
            icon={ListVideo}
            title="No playlists yet"
            action={
              <ButtonLink variant="secondary" to="/playlists">
                Go to playlists
              </ButtonLink>
            }
          >
            Create a playlist first, then come back to choose it.
          </EmptyState>
        )}
        {state.status === 'ready' && (playlists.length > 0 || allowNone) && (
          <>
            <div
              className="tx-shared-picklist"
              role="radiogroup"
              aria-label="Playlists"
              onKeyDown={(event) => {
                if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
                  event.preventDefault();
                  confirm();
                }
              }}
            >
              {allowNone && !searching && (
                <PickRow
                  type="radio"
                  name={groupName}
                  value="none"
                  checked={choice === null}
                  disabled={busy}
                  media={
                    <span className="tx-shared-pickrow__icon tx-shared-pickrow__icon--wide">
                      <Icon icon={CircleDashed} />
                    </span>
                  }
                  title="No playlist"
                  meta={noneHint}
                  testId={`${testId}-none`}
                  onChange={() => {
                    setChoice(null);
                  }}
                />
              )}
              {shown.map((playlist) => {
                const reason = disabledReason?.(playlist) ?? null;
                return (
                  <PickRow
                    key={playlist.id}
                    type="radio"
                    name={groupName}
                    value={playlist.id}
                    checked={choice === playlist.id}
                    disabled={busy || reason !== null}
                    disabledReason={reason ?? undefined}
                    media={
                      <PlaylistMosaic
                        size="md"
                        mediaIds={playlist.previewMediaIds}
                        kinds={playlist.kinds}
                      />
                    }
                    title={playlist.name}
                    meta={
                      push !== undefined && playlist.itemCount === 0
                        ? EMPTY_PLAYLIST_META
                        : playlistSummaryLabel(playlist)
                    }
                    testId={`${testId}-option`}
                    onChange={() => {
                      setChoice(playlist.id);
                    }}
                  />
                );
              })}
            </div>
            {allowNone && playlists.length === 0 && (
              <p className="tx-small tx-muted">There are no playlists yet.</p>
            )}
            {searching && shown.length === 0 && (
              <EmptyState
                variant="inline"
                level={3}
                icon={SearchX}
                title="No playlist matches"
                action={
                  <Button
                    onClick={() => {
                      setQuery('');
                      // This button goes with the empty state.
                      elementByTestId(`${testId}-search`)()?.focus();
                    }}
                  >
                    Clear search
                  </Button>
                }
              >
                Try another name.
              </EmptyState>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
