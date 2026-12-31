import type { DisplayDto, PlaylistSummaryDto } from '@tinnox/contracts';
import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../../api/index.ts';
import { useLoad } from '../../../hooks/useLoad.ts';
import { assignedContent } from '../../../lib/assignedContent.ts';
import { countLabel, matchesSearch } from '../../../lib/listView.ts';
import { playlistSummaryLabel } from '../../../lib/mediaName.ts';
import type { WriteErrorWords } from '../../../lib/writeFailure.ts';
import {
  ASSIGNED_NOTE,
  PLAYLIST_SEARCH_FROM,
  assignedPushBlock,
  contentStepAction,
  contentStepPlaylistMeta,
  contentStepPlaylists,
} from '../../../lib/screenWizard.ts';
import { isParkedPlanRow } from '../../../lib/screenStatusPush.ts';
import { useCan, useCanOnceGiven } from '../../../session/AuthenticatedSession.tsx';
import { ArrowLeft, Check, ListVideo, SearchX, Send } from '../../../ui/icons.ts';
import {
  Banner,
  Button,
  ButtonLink,
  EmptyState,
  ErrorNotice,
  WriteErrorNotice,
  SearchField,
  SkeletonGroup,
} from '../../../ui/index.ts';
import { usePush } from '../../push/PushContext.tsx';
import { PickRow, PickRowSkeletons } from '../../shared/PickRow.tsx';
import { elementByTestId, PlaylistMosaic, PushStatePill } from '../../shared/index.ts';
import { StepFooter, StepPanel } from './StepPanel.tsx';
import type { ContentForm } from './useWizardDrafts.ts';
import './wizard.css';

export interface ContentStepProps {
  readonly display: DisplayDto;
  /**
   * The chosen playlist and its save. Both live in the wizard, so a save still on its way when
   * this step comes back keeps the choice locked (FCX-03).
   */
  readonly form: ContentForm;
  readonly focusHeading: boolean;
  readonly onBack: () => void;
  /** Leave the wizard for the screen's page. */
  readonly onFinish: () => void;
}

/** What the step says of an assignment that did not go through; the screen is read again. */
const ASSIGN_WORDS: WriteErrorWords = {
  refused: 'The playlist was not assigned',
  unconfirmed: 'The assignment could not be confirmed',
  reread:
    'The screen is read again and shows what is assigned now: check it before you assign again.',
};

/**
 * Step 3: assign a playlist to the screen, or skip. Assigning changes nothing on the screen
 * (P2-05): the step says so and offers the push dialog for this screen. "Finish" opens the
 * screen's page. Assigning needs `screen.assign` and "Push now" `push.publish`; the page
 * itself needs `screen.setup`, which goes with both today, so this is only a safeguard.
 */
export function ContentStep({ display, form, focusHeading, onBack, onFinish }: ContentStepProps) {
  const push = usePush();
  const canAssign = useCanOnceGiven('screen.assign');
  const canPush = useCan('push.publish');
  const load = useCallback((signal: AbortSignal) => api.listPlaylists(signal), []);
  const { state, reload } = useLoad(load);
  const assignedId = display.assignedPlaylist?.id ?? null;
  // A schedule or a layout that the playlist assigned here would replace.
  const replaced = assignedContent(display)?.kind;
  const chosen = form.draft;
  const busy = form.pending;
  const [query, setQuery] = useState('');
  const groupName = useId();

  // Empty playlists can be assigned but not pushed: they come last and say so on their row.
  const playlists: readonly PlaylistSummaryDto[] = useMemo(
    () => (state.status === 'ready' ? contentStepPlaylists(state.data) : []),
    [state],
  );
  const searchable = playlists.length >= PLAYLIST_SEARCH_FROM;
  const searching = searchable && query.trim() !== '';
  const shown = searching
    ? playlists.filter((playlist) => matchesSearch([playlist.name, playlist.description], query))
    : playlists;
  const action = contentStepAction(chosen, assignedId);
  const pushRow = push.plan?.items.find((row) => row.display.id === display.id) ?? null;
  const parked = pushRow !== null && isParkedPlanRow(pushRow);
  const pushBlock = assignedPushBlock(
    pushRow,
    playlists.find((playlist) => playlist.id === assignedId) ?? null,
  );

  const assigning = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (busy || assigning.current === null) return;
    // Finish replaces Assign. Leave focus alone if the person moved on during the save.
    // A save whose answer was lost shows as assigned only once the screen has been read again.
    if (assignedId !== assigning.current) return;
    assigning.current = null;
    if (document.activeElement === document.body) {
      elementByTestId('screen-wizard-finish')()?.focus();
    }
  }, [assignedId, busy]);

  const assign = () => {
    // Enter on a playlist row comes here too, so the role is checked here, not only by hiding.
    if (!canAssign || busy || chosen === null || action !== 'assign') return;
    if (form.submit()) {
      assigning.current = chosen;
      // Enter on a row disables its radio while the save is in flight.
      elementByTestId('screen-wizard-assign')()?.focus();
    }
  };

  return (
    <>
      <StepPanel
        step="content"
        title="Choose content"
        description="Assign a playlist to this screen. You can change it at any time from the screen’s page."
        focusHeading={focusHeading}
        narrow
      >
        {display.assignedPlaylist !== null && (
          <Banner
            tone={pushBlock === null ? 'ok' : 'warn'}
            live="polite"
            icon={pushBlock === null ? Check : undefined}
            title={`Assigned: ${display.assignedPlaylist.name}`}
            actions={
              // Nothing in the playlist would unpark a parked screen (parked screens, section 3.9).
              parked || (pushBlock === null && !canPush) ? undefined : pushBlock !== null ? (
                <ButtonLink
                  size="sm"
                  to={`/playlists/${display.assignedPlaylist.id}`}
                  data-testid="screen-wizard-open-playlist"
                >
                  Open playlist
                </ButtonLink>
              ) : (
                <Button
                  size="sm"
                  icon={Send}
                  onClick={() => {
                    push.openDialog({ only: [display.id] });
                  }}
                  data-testid="screen-wizard-push-now"
                >
                  Push now
                </Button>
              )
            }
          >
            <span className="tx-stack tx-stack--tight">
              <span data-testid="screen-wizard-assigned-note">{pushBlock ?? ASSIGNED_NOTE}</span>
              {pushRow !== null && (
                <span>
                  <PushStatePill
                    state={pushRow.state}
                    parked={parked}
                    testId="screen-wizard-push-state"
                  />
                </span>
              )}
            </span>
          </Banner>
        )}

        {(replaced === 'schedule' || replaced === 'layout') && (
          <Banner tone="info">
            <span data-testid={`screen-wizard-${replaced}-note`}>
              This screen has a {replaced}. It gets the playlist you assign here instead of its{' '}
              {replaced}.
            </span>
          </Banner>
        )}

        <WriteErrorNotice failure={form.failure} {...ASSIGN_WORDS} />

        <section className="tx-screen-wizard__playlists" aria-labelledby={`${groupName}-title`}>
          <div className="tx-screen-wizard__playlists-head">
            <h3 id={`${groupName}-title`} className="tx-caption" aria-live="polite">
              {state.status === 'ready' && playlists.length > 0
                ? searching
                  ? `${shown.length} of ${countLabel(playlists.length, 'playlist')}`
                  : countLabel(playlists.length, 'playlist')
                : 'Playlists'}
            </h3>
            {searchable && (
              <SearchField
                label="Search playlists"
                value={query}
                onChange={setQuery}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.preventDefault();
                }}
                data-testid="screen-wizard-playlist-search"
              />
            )}
          </div>

          {state.status === 'loading' && (
            <SkeletonGroup label="Loading playlists" className="tx-shared-picklist">
              <PickRowSkeletons rows={3} />
            </SkeletonGroup>
          )}
          {state.status === 'error' && (
            <ErrorNotice
              error={state.error}
              title="The playlists could not be loaded"
              onRetry={reload}
            />
          )}
          {state.status === 'ready' && playlists.length === 0 && (
            <EmptyState
              variant="inline"
              level={3}
              icon={ListVideo}
              title="No playlists yet"
              action={
                <ButtonLink to="/playlists" data-testid="screen-wizard-go-playlists">
                  Go to playlists
                </ButtonLink>
              }
            >
              Make a playlist first. The screen is saved, so you can assign one later from its page.
            </EmptyState>
          )}
          {state.status === 'ready' && shown.length > 0 && (
            <div
              className="tx-shared-picklist tx-screen-wizard__picklist"
              role="radiogroup"
              aria-labelledby={`${groupName}-title`}
              data-testid="screen-wizard-playlists"
              onKeyDown={(event) => {
                if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
                  event.preventDefault();
                  assign();
                }
              }}
            >
              {shown.map((playlist) => (
                <PickRow
                  key={playlist.id}
                  type="radio"
                  name={groupName}
                  value={playlist.id}
                  checked={chosen === playlist.id}
                  disabled={busy}
                  media={
                    <PlaylistMosaic
                      size="md"
                      mediaIds={playlist.previewMediaIds}
                      kinds={playlist.kinds}
                    />
                  }
                  title={playlist.name}
                  meta={contentStepPlaylistMeta(
                    playlist,
                    playlistSummaryLabel(playlist),
                    assignedId,
                  )}
                  testId="screen-wizard-playlist-option"
                  onChange={() => {
                    if (form.edit(playlist.id)) form.dismissFailure();
                  }}
                />
              ))}
            </div>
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
                    elementByTestId('screen-wizard-playlist-search')()?.focus();
                  }}
                >
                  Clear search
                </Button>
              }
            >
              Try another name.
            </EmptyState>
          )}
        </section>
      </StepPanel>

      <StepFooter
        start={
          <Button
            variant="ghost"
            icon={ArrowLeft}
            onClick={onBack}
            data-testid="screen-wizard-content-back"
          >
            Back
          </Button>
        }
      >
        {action === 'assign' ? (
          <>
            <Button onClick={onFinish} data-testid="screen-wizard-skip-finish">
              {assignedId === null ? 'Skip and finish' : 'Finish'}
            </Button>
            {canAssign && (
              <Button
                variant="primary"
                size="lg"
                busy={busy}
                onClick={assign}
                data-testid="screen-wizard-assign"
              >
                Assign playlist
              </Button>
            )}
          </>
        ) : assignedId === null && !(state.status === 'ready' && playlists.length === 0) ? (
          <>
            <Button onClick={onFinish} data-testid="screen-wizard-skip-finish">
              Skip and finish
            </Button>
            {canAssign && (
              <>
                <Button
                  variant="primary"
                  size="lg"
                  aria-disabled
                  data-testid="screen-wizard-assign"
                  aria-describedby={`${groupName}-hint`}
                >
                  Assign playlist
                </Button>
                <span id={`${groupName}-hint`} className="tx-visually-hidden">
                  Choose a playlist first.
                </span>
              </>
            )}
          </>
        ) : (
          <Button
            variant="primary"
            size="lg"
            icon={Check}
            onClick={onFinish}
            data-testid="screen-wizard-finish"
          >
            Finish
          </Button>
        )}
      </StepFooter>
    </>
  );
}
