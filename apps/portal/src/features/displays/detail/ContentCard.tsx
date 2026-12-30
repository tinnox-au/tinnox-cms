import type {
  DisplayDto,
  LayoutDto,
  PlaylistSummaryDto,
  ScheduleSummaryDto,
} from '@tinnox/contracts';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  guidanceText,
  SCREEN_CONTENT_DESCRIPTION,
  SCREEN_CONTENT_NOTE,
} from '../../../lib/guidance.ts';
import {
  anyHasOtherContent,
  assignedContent,
  CONTENT_KIND_LABEL,
  CONTENT_REPLACED_NOTE,
  contentHref,
  LAYOUT_PLAYER_NOTE,
  type ContentKind,
  type ContentRef,
} from '../../../lib/assignedContent.ts';
import { formatTimestamp } from '../../../lib/format.ts';
import { pushRowFor } from '../../../lib/screenDetail.ts';
import { isParkedPlanRow, presentPushRow, pushIssueText } from '../../../lib/screenStatusPush.ts';
import type { WriteErrorWords } from '../../../lib/writeFailure.ts';
import { useCan, useReadOnlyOrganisation } from '../../../session/AuthenticatedSession.tsx';
import {
  ArrowRight,
  CalendarDays,
  ChevronDown,
  LayoutTemplate,
  ListVideo,
  ListX,
  RefreshCw,
} from '../../../ui/icons.ts';
import {
  Button,
  ButtonLink,
  Card,
  CardHeader,
  WriteErrorNotice,
  Icon,
  Menu,
  MenuItem,
  MenuSeparator,
  Skeleton,
  SkeletonGroup,
} from '../../../ui/index.ts';
import { usePush } from '../../push/PushContext.tsx';
import {
  LayoutPickerDialog,
  PlaylistMosaic,
  PlaylistPickerDialog,
  PushStatePill,
  SchedulePickerDialog,
} from '../../shared/index.ts';
import { apiErrorCode, apiErrorMessage } from './errors.ts';
import type { AssignedPlaylistState } from './useAssignedPlaylist.ts';
import type { ContentForm } from './useScreenDrafts.ts';
import { WebPageOnScreenNote } from './WebPageOnScreenNote.tsx';

export interface ContentCardProps {
  readonly display: DisplayDto;
  readonly assigned: AssignedPlaylistState;
  readonly onReloadAssigned: () => void;
  /**
   * What is being assigned and its save, kept by the page: the answer settles only what was
   * sent, and leaving asks while it is on its way (FCX-03, FCX-04).
   */
  readonly form: ContentForm;
}

/** What a picker says of an assignment that did not go through; the screen is read again. */
function assignWords(kind: 'playlist' | 'schedule' | 'layout'): WriteErrorWords {
  return {
    refused: `The ${kind} was not assigned`,
    unconfirmed: 'The assignment could not be confirmed',
    reread:
      'The screen is read again and shows what is assigned now: check it before you assign again.',
  };
}

const REMOVE_WORDS: WriteErrorWords = {
  refused: 'The content was not removed',
  unconfirmed: 'The removal could not be confirmed',
  reread:
    'The screen is read again and shows what is assigned now: check it before you remove it again.',
};

/**
 * What is assigned to the screen (decision P2-05: assign, then push) and where the screen
 * stands between what is assigned and what it was last given. A screen has at most one of a
 * playlist, a schedule or a layout: assigning one takes the place of the others. Changing it
 * needs `screen.assign`; without it the card shows what is assigned and links to it.
 */
export function ContentCard({ display, assigned, onReloadAssigned, form }: ContentCardProps) {
  const canAssign = useCan('screen.assign');
  const readOnlyOrganisation = useReadOnlyOrganisation();
  const contentNote = guidanceText(SCREEN_CONTENT_NOTE, canAssign, readOnlyOrganisation);
  /** The picker that is open. */
  const [picking, setPicking] = useState<ContentKind | null>(null);
  /**
   * A save was sent from this card and has not answered yet, with whether the screen had
   * content when it was sent.
   */
  const [sending, setSending] = useState<{ readonly hadContent: boolean } | null>(null);
  const busy = form.pending;
  const playlist = display.assignedPlaylist;
  const schedule = display.assignedSchedule;
  const layout = display.assignedLayout;
  const content = assignedContent(display);
  const hasContent = content !== null;

  // With nothing assigned the card offers three buttons, with content one "Change" menu. When
  // a save swaps one for the other, the control that was used is gone: focus moves to the
  // first button that took its place, so it never falls to the document.
  const actionsRef = useRef<HTMLDivElement>(null);
  const focusActions = useRef(false);
  useEffect(() => {
    if (!focusActions.current) return;
    focusActions.current = false;
    actionsRef.current?.querySelector('button')?.focus();
  }, [hasContent]);

  // The preview and status can grow above Change while its menu is open. Keep the button
  // where it was pressed, before the popover measures it again. Leave a user's scroll alone.
  const menuAnchor = useRef<{ button: HTMLButtonElement; top: number; scrollY: number } | null>(
    null,
  );
  const onMenuChange = (open: boolean) => {
    const button = open ? actionsRef.current?.querySelector('button') : null;
    menuAnchor.current = button
      ? { button, top: button.getBoundingClientRect().top, scrollY: window.scrollY }
      : null;
  };
  useLayoutEffect(() => {
    const anchor = menuAnchor.current;
    if (anchor === null || !anchor.button.isConnected || anchor.scrollY !== window.scrollY) return;
    const shift = anchor.button.getBoundingClientRect().top - anchor.top;
    if (shift === 0) return;
    window.scrollBy(0, shift);
    anchor.scrollY = window.scrollY;
  });

  // The save sent from here has answered: a picker closes once it went through, and stays open
  // with the failure when it did not. The answer reaches the page in the same render, so a save
  // that swapped the buttons for the menu or back has already changed `hasContent`. Only that
  // swap moves focus: a failed save, or content that changes later for another reason, does not.
  if (sending !== null && !busy) {
    setSending(null);
    if (form.failure === null) {
      setPicking(null);
      focusActions.current = sending.hadContent !== hasContent;
    }
  }

  /** Sends `chosen`: assigned in place of what the screen has, or null to remove it. */
  const send = (chosen: ContentRef | null) => {
    if (!form.edit(chosen) || !form.submit()) return;
    setSending({ hadContent: hasContent });
  };

  const assignPlaylist = (chosen: PlaylistSummaryDto | null) => {
    if (chosen === null || chosen.id === playlist?.id) {
      closePicker();
      return;
    }
    // A playlist id alone also clears a schedule or a layout (the display patch contract).
    send({ kind: 'playlist', id: chosen.id, name: chosen.name });
  };

  const assignSchedule = (chosen: ScheduleSummaryDto) => {
    if (chosen.id === schedule?.id) {
      closePicker();
      return;
    }
    send({ kind: 'schedule', id: chosen.id, name: chosen.name });
  };

  const assignLayout = (chosen: LayoutDto) => {
    if (chosen.id === layout?.id) {
      closePicker();
      return;
    }
    send({ kind: 'layout', id: chosen.id, name: chosen.name });
  };

  // Removing clears the assignment only: the screen keeps what it was last given.
  const removeContent = () => {
    if (!form.discard()) return;
    send(null);
  };

  const openPicker = (kind: ContentKind) => {
    // A failure shown from before goes with the draft it was about.
    if (!form.discard()) return;
    focusActions.current = false;
    setPicking(kind);
  };
  const closePicker = () => {
    if (!form.discard()) return;
    focusActions.current = false;
    setPicking(null);
  };
  // A picker shows the failure of its own save; a failed removal is shown on the card.
  const removeFailure = picking === null ? form.failure : null;

  return (
    <Card as="section" aria-labelledby="screen-detail-content-title">
      <CardHeader
        id="screen-detail-content-title"
        title="Content"
        size="title"
        description={guidanceText(SCREEN_CONTENT_DESCRIPTION, canAssign) ?? undefined}
      />
      <div className="tx-screen-detail-content">
        <div className="tx-screen-detail-playlist" data-testid="screen-detail-playlist">
          <PlaylistVisual assigned={assigned} />
          <div className="tx-screen-detail-playlist__text">
            {content !== null ? (
              <>
                <span className="tx-screen-detail-caption">{CONTENT_KIND_LABEL[content.kind]}</span>
                <span className="tx-screen-detail-playlist__name">{content.name}</span>
                {schedule !== null && (
                  <span
                    className="tx-screen-detail-note"
                    data-testid="screen-detail-default-playlist"
                  >
                    Default playlist: {schedule.defaultPlaylist.name}
                  </span>
                )}
                {layout !== null && (
                  <span className="tx-screen-detail-note" data-testid="screen-detail-main-playlist">
                    Main zone: {layout.mainPlaylist.name}
                  </span>
                )}
                <PlaylistMeta assigned={assigned} onRetry={onReloadAssigned} />
              </>
            ) : (
              <>
                <span className="tx-screen-detail-playlist__name">Nothing assigned</span>
                {contentNote !== null && (
                  <span className="tx-screen-detail-note">{contentNote}</span>
                )}
              </>
            )}
          </div>
          {(canAssign || content !== null) && (
            <div className="tx-screen-detail-playlist__actions" ref={actionsRef}>
              {!canAssign ? null : hasContent ? (
                <Menu
                  placement="bottom-end"
                  onOpenChange={onMenuChange}
                  trigger={(props) => (
                    <Button
                      {...props}
                      size="sm"
                      trailingIcon={ChevronDown}
                      busy={busy && picking === null}
                      aria-disabled={form.locked || undefined}
                      // A busy button ignores clicks; Arrow keys must not open the menu either.
                      onKeyDown={form.locked ? undefined : props.onKeyDown}
                      data-testid="screen-detail-change-content"
                    >
                      Change
                      <span className="tx-visually-hidden"> content</span>
                    </Button>
                  )}
                >
                  <MenuItem
                    icon={ListVideo}
                    onSelect={() => {
                      openPicker('playlist');
                    }}
                  >
                    Choose a playlist…
                  </MenuItem>
                  <MenuItem
                    icon={CalendarDays}
                    onSelect={() => {
                      openPicker('schedule');
                    }}
                  >
                    Choose a schedule…
                  </MenuItem>
                  <MenuItem
                    icon={LayoutTemplate}
                    onSelect={() => {
                      openPicker('layout');
                    }}
                  >
                    Choose a layout…
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem icon={ListX} onSelect={removeContent}>
                    Remove content
                  </MenuItem>
                </Menu>
              ) : (
                <>
                  <Button
                    size="sm"
                    variant="primary"
                    icon={ListVideo}
                    aria-disabled={form.locked || undefined}
                    onClick={() => {
                      openPicker('playlist');
                    }}
                    data-testid="screen-detail-choose-playlist"
                  >
                    Assign playlist
                  </Button>
                  <Button
                    size="sm"
                    icon={CalendarDays}
                    aria-disabled={form.locked || undefined}
                    onClick={() => {
                      openPicker('schedule');
                    }}
                    data-testid="screen-detail-choose-schedule"
                  >
                    Assign schedule
                  </Button>
                  <Button
                    size="sm"
                    icon={LayoutTemplate}
                    aria-disabled={form.locked || undefined}
                    onClick={() => {
                      openPicker('layout');
                    }}
                    data-testid="screen-detail-choose-layout"
                  >
                    Assign layout
                  </Button>
                </>
              )}
              {content !== null && (
                <ButtonLink
                  size="sm"
                  variant="ghost"
                  icon={ArrowRight}
                  to={contentHref(content.kind, content.id)}
                  data-testid={`screen-detail-open-${content.kind}`}
                >
                  Open {content.kind}
                </ButtonLink>
              )}
            </div>
          )}
        </div>

        <WebPageOnScreenNote display={display} assigned={assigned} />

        <WriteErrorNotice failure={removeFailure} {...REMOVE_WORDS} onDismiss={closePicker} />

        <PushStatePart displayId={display.id} />
      </div>

      <PlaylistPickerDialog
        open={picking === 'playlist'}
        onClose={closePicker}
        title="Assign content"
        description={`Choose the playlist for ${display.name}. Nothing changes on the screen until you push.${
          anyHasOtherContent([display], 'playlist') ? ` ${CONTENT_REPLACED_NOTE.playlist}` : ''
        }`}
        confirmLabel="Assign playlist"
        currentId={playlist?.id ?? null}
        busy={busy}
        failure={form.failure}
        failureWords={assignWords('playlist')}
        onConfirm={assignPlaylist}
        testId="screen-detail-playlist-picker"
      />

      <SchedulePickerDialog
        open={picking === 'schedule'}
        onClose={closePicker}
        title="Assign content"
        description={`Choose the schedule for ${display.name}. Nothing changes on the screen until you push. Screens need player 0.4.0 or later to play a schedule's events.`}
        confirmLabel="Assign schedule"
        currentId={schedule?.id ?? null}
        busy={busy}
        failure={form.failure}
        failureWords={assignWords('schedule')}
        onConfirm={assignSchedule}
        testId="screen-detail-schedule-picker"
      />

      <LayoutPickerDialog
        open={picking === 'layout'}
        onClose={closePicker}
        title="Assign content"
        description={`Choose the layout for ${display.name}. Nothing changes on the screen until you push. ${LAYOUT_PLAYER_NOTE}`}
        confirmLabel="Assign layout"
        currentId={layout?.id ?? null}
        busy={busy}
        failure={form.failure}
        failureWords={assignWords('layout')}
        onConfirm={assignLayout}
        testId="screen-detail-layout-picker"
      />
    </Card>
  );
}

function PlaylistVisual({ assigned }: { readonly assigned: AssignedPlaylistState }) {
  if (assigned.status === 'ready') {
    const { content } = assigned;
    return (
      <PlaylistMosaic
        size="md"
        mediaIds={content.previewMediaIds}
        kinds={content.kinds}
        kindOf={(id) => content.kindById.get(id)}
        className="tx-screen-detail-playlist__mosaic"
      />
    );
  }
  if (assigned.status === 'loading') {
    return <Skeleton variant="block" width="72px" height="41px" />;
  }
  return (
    <span className="tx-screen-detail-playlist__empty" aria-hidden="true">
      <Icon icon={ListVideo} />
    </span>
  );
}

function PlaylistMeta({
  assigned,
  onRetry,
}: {
  readonly assigned: AssignedPlaylistState;
  readonly onRetry: () => void;
}) {
  switch (assigned.status) {
    case 'none':
      return null;
    case 'loading':
      return (
        <SkeletonGroup label="Loading playlist">
          <Skeleton width="96px" />
        </SkeletonGroup>
      );
    case 'error': {
      const code = apiErrorCode(assigned.error);
      return (
        <span className="tx-screen-detail-note" role="alert">
          Its items could not be loaded. {apiErrorMessage(assigned.error)}{' '}
          {code !== null && <span className="tx-code">{code}</span>}{' '}
          <Button size="sm" variant="ghost" icon={RefreshCw} onClick={onRetry}>
            Try again
          </Button>
        </span>
      );
    }
    case 'ready':
      return (
        <span className="tx-screen-detail-note tx-num" data-testid="screen-detail-playlist-summary">
          {assigned.content.summary}
        </span>
      );
  }
}

function PushStatePart({ displayId }: { readonly displayId: string }) {
  const { plan, planError, refresh } = usePush();
  const readOnlyOrganisation = useReadOnlyOrganisation();
  const row = pushRowFor(plan, displayId);

  let body;
  if (row !== null) {
    const presentation = presentPushRow(row, readOnlyOrganisation);
    body = (
      <>
        <p className="tx-screen-detail-pushstate__line">
          <PushStatePill
            state={row.state}
            parked={isParkedPlanRow(row)}
            testId="screen-detail-push-state"
          />
          {row.lastPushedAt !== null && (
            <span className="tx-screen-detail-note">
              Last pushed {formatTimestamp(row.lastPushedAt)}
            </span>
          )}
        </p>
        <p className="tx-screen-detail-note">{presentation.detail}</p>
        {row.issues.length > 0 && (
          <ul className="tx-screen-detail-issues" data-testid="screen-detail-push-issues">
            {row.issues.map((issue, index) => (
              <li key={index}>
                {pushIssueText(issue)} <span className="tx-code">{issue.code}</span>
              </li>
            ))}
          </ul>
        )}
      </>
    );
  } else if (planError !== null) {
    const code = apiErrorCode(planError);
    body = (
      <p className="tx-screen-detail-note" data-testid="screen-detail-push-state-error">
        The push state could not be read. {apiErrorMessage(planError)}{' '}
        {code !== null && <span className="tx-code">{code}</span>}{' '}
        <Button size="sm" variant="ghost" icon={RefreshCw} onClick={refresh}>
          Try again
        </Button>
      </p>
    );
  } else if (plan === null) {
    body = (
      <SkeletonGroup label="Loading push state" className="tx-stack tx-stack--tight">
        <Skeleton variant="pill" width="120px" height="24px" />
        <Skeleton width="80%" />
      </SkeletonGroup>
    );
  } else {
    // The plan was read before this screen existed; the next read lists it.
    body = (
      <p className="tx-screen-detail-note">
        This screen is not in the push plan yet.{' '}
        <Button size="sm" variant="ghost" icon={RefreshCw} onClick={refresh}>
          Check again
        </Button>
      </p>
    );
  }

  return (
    <div className="tx-screen-detail-pushstate">
      <h3 className="tx-screen-detail-caption">Push state</h3>
      {body}
    </div>
  );
}
