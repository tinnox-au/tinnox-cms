import type { DisplayRef } from '@tinnox/contracts';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { isApiRequestError } from '../../api/client.ts';
import { api } from '../../api/index.ts';
import { guidanceText, LAYOUT_IN_SCHEDULE, LAYOUT_IN_USE } from '../../lib/guidance.ts';
import { usedBySchedulesLabel } from '../../lib/layouts.ts';
import { assignedScreensLabel } from '../../lib/playlistsList.ts';
import { moreNamesLine, refusalNames, screenWording } from '../../lib/playlistsListActions.ts';
import { deletedWords, writeFailureOf, type SaveFailure } from '../../lib/writeFailure.ts';
import { useCan } from '../../session/AuthenticatedSession.tsx';
import { CalendarDays, Monitor } from '../../ui/icons.ts';
import { Banner, ButtonLink, ConfirmDialog, WriteErrorNotice } from '../../ui/index.ts';
import {
  InUseLicenceNote,
  InUseList,
  useRowFocusReturn,
  type RowFocusSource,
} from '../shared/index.ts';
import { LayoutScreenLinks } from './LayoutScreens.tsx';

/** What the dialog needs of a layout: a list row and the editor's layout both fit. */
export interface LayoutToDelete {
  readonly id: string;
  readonly name: string;
  readonly assignedDisplayCount: number;
  readonly scheduleCount: number;
}

const NO_SCREENS: readonly DisplayRef[] = [];

export interface DeleteLayoutDialogProps {
  /** The layout to delete; null keeps the dialog closed. */
  readonly layout: LayoutToDelete | null;
  /** The screens that use it, no more than its count, where the page knows them (the editor). */
  readonly screens?: readonly DisplayRef[] | null | undefined;
  readonly onClose: () => void;
  /** After the server deleted it; the dialog has closed. */
  readonly onDeleted: (layout: LayoutToDelete) => void;
  /**
   * Where focus goes once the deleted row has left the list (EAX-14); `'opener'` where no
   * list shows it (the editor, which leaves the page after a delete). Read when it opens.
   */
  readonly rowFocus: RowFocusSource | 'opener';
  /**
   * Reads the list (or the layout, where `rowFocus` is `'opener'`) again, after a delete whose
   * answer was lost (SCR-11); the dialog stays open and says so.
   */
  readonly onReread: () => void;
}

/**
 * Confirms deleting one layout. While the page knows that a screen has it assigned or a schedule
 * shows it, the dialog says so first, and that the delete will be refused (as the playlists' delete
 * dialog does): the button stays, because the server decides and what the page read may be old.
 * The server's refusal (`layout_in_use`) takes the place of that warning and names the screens
 * or the schedules. Any other refusal is shown with its error code.
 */
export function DeleteLayoutDialog({
  layout,
  screens,
  onClose,
  onDeleted,
  rowFocus,
  onReread,
}: DeleteLayoutDialogProps) {
  const returnFocus = useRowFocusReturn(
    layout !== null,
    layout === null ? [] : [layout.id],
    rowFocus,
  );
  // The layout as it was when the dialog opened; it also stays while the dialog fades out.
  const [shown, setShown] = useState<LayoutToDelete | null>(layout);
  // The prop as last seen, null included, so reopening for the same layout starts afresh.
  const [previous, setPrevious] = useState<LayoutToDelete | null>(layout);
  const [failure, setFailure] = useState<SaveFailure | null>(null);
  const [busy, setBusy] = useState(false);
  if (layout !== previous) {
    setPrevious(layout);
    if (layout !== null) {
      setShown(layout);
      setFailure(null);
      setBusy(false);
    }
  }

  const canAssign = useCan('screen.assign');
  const canChangeSchedules = useCan('content.write');
  const known = screens ?? NO_SCREENS;
  const assigned = shown?.assignedDisplayCount ?? 0;
  const inSchedules = usedBySchedulesLabel(shown?.scheduleCount ?? 0);

  const confirm = () => {
    if (busy || shown === null) return;
    const target = shown;
    setBusy(true);
    setFailure(null);
    api.deleteLayout(target.id).then(
      () => {
        setBusy(false);
        onClose();
        onDeleted(target);
      },
      (reason: unknown) => {
        setBusy(false);
        const next = writeFailureOf(reason);
        setFailure(next);
        // It may be gone already: the page reads it again, and deleting again is harmless.
        if (next.kind === 'unconfirmed') onReread();
      },
    );
  };

  return (
    <ConfirmDialog
      open={layout !== null}
      title={`Delete ${shown?.name ?? 'this layout'}?`}
      confirmLabel="Delete layout"
      tone="danger"
      busy={busy}
      onConfirm={confirm}
      onCancel={onClose}
      testId="layouts-delete-dialog"
      returnFocus={returnFocus}
    >
      <div className="tx-stack">
        {assigned > 0 && failure === null && (
          <Banner
            tone="warn"
            icon={Monitor}
            title={`Assigned to ${assignedScreensLabel(assigned)}`}
            actions={
              known.length > 0 ? undefined : (
                <ButtonLink size="sm" to="/screens" icon={Monitor}>
                  Go to Screens
                </ButtonLink>
              )
            }
          >
            {known.length > 0 && <LayoutScreenLinks screens={known} total={assigned} />}
            <p>{guidanceText(LAYOUT_IN_USE, canAssign)}</p>
          </Banner>
        )}
        {inSchedules !== null && failure === null && (
          <Banner
            tone="warn"
            icon={CalendarDays}
            title={inSchedules}
            actions={
              <ButtonLink size="sm" to="/schedules" icon={CalendarDays}>
                Go to Schedules
              </ButtonLink>
            }
          >
            <p>{guidanceText(LAYOUT_IN_SCHEDULE, canChangeSchedules)}</p>
          </Banner>
        )}
        {assigned === 0 && inSchedules === null && (
          <p>
            The layout is removed for good. Screens that already show it keep it until their next
            push.
          </p>
        )}
        <WriteErrorNotice
          failure={failure}
          {...deletedWords(
            'The layout was not deleted',
            'layout',
            rowFocus === 'opener' ? 'The layout' : 'The list',
          )}
          renderRefusal={(error) => inUseRefusal(error, known, shown?.scheduleCount ?? 0)}
        />
      </div>
    </ConfirmDialog>
  );
}

/**
 * The server refused because a screen has the layout assigned or a schedule shows it: its own
 * sentence, then the screens or schedules it names, and how many more of the `scheduleCount`
 * schedules last read there are. It sends no ids, so a name is a link only where the page knows one screen of that name.
 */
function inUseRefusal(error: unknown, known: readonly DisplayRef[], scheduleCount: number) {
  if (!isApiRequestError(error) || error.code !== 'layout_in_use') return null;
  const linked = (name: string): ReactNode => {
    const [screen, ...others] = known.filter((each) => each.name === name);
    if (screen === undefined || others.length > 0) return name;
    return (
      <Link className="tx-layout-screens__link" to={`/screens/${screen.id}`}>
        {name}
      </Link>
    );
  };
  const schedules = refusalNames(error.details, 'schedule');
  const more = moreNamesLine(schedules.length, scheduleCount);
  return (
    <Banner tone="danger" live="assertive" title="The layout was not deleted">
      <p>
        {screenWording(error.message)} <span className="tx-code">{error.code}</span>
      </p>
      <InUseList
        names={refusalNames(error.details, 'display').map(linked)}
        testId="layouts-delete-screens"
      />
      <InUseList
        names={more === null ? schedules : [...schedules, more]}
        testId="layouts-delete-schedules"
      />
      <InUseLicenceNote />
    </Banner>
  );
}
