import type { DisplayRef } from '@tinnox/contracts';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { guidanceText, LAYOUT_NOT_ASSIGNED } from '../../lib/guidance.ts';
import { layoutScheduleNote, usedBySchedulesLabel } from '../../lib/layouts.ts';
import { assignedScreensLabel } from '../../lib/playlistsList.ts';
import { pushRowFor } from '../../lib/screenDetail.ts';
import { isParkedPlanRow } from '../../lib/screenStatusPush.ts';
import { useCan } from '../../session/AuthenticatedSession.tsx';
import { cssVars, Truncate } from '../../ui/index.ts';
import { usePush } from '../push/PushContext.tsx';
import { PushStatePill } from '../shared/index.ts';
import './layouts.css';

/** Under a list row's screens: how many schedules show the layout; nothing for none. */
export function LayoutScheduleUse({ count }: { readonly count: number }) {
  const label = usedBySchedulesLabel(count);
  return label !== null && <div className="tx-muted">{label}</div>;
}

export interface LayoutScheduleNoteProps {
  /** How many schedules show the layout. */
  readonly count: number;
  /** How many screens have it assigned directly. */
  readonly assignedDisplayCount: number;
}

/** Under the editor's screens: that schedules show the layout on others; nothing for none. */
export function LayoutScheduleNote({ count, assignedDisplayCount }: LayoutScheduleNoteProps) {
  const note = layoutScheduleNote(count, assignedDisplayCount);
  return (
    note !== null && (
      <p className="tx-layout-screens__schedules" data-testid="layout-schedule-note">
        {note}
      </p>
    )
  );
}

/** How many screens are named; the rest are counted, so the list stays short. */
const NAMED = 3;

export interface LayoutScreenLinksProps {
  /** The screens to name; the first few are. */
  readonly screens: readonly DisplayRef[];
  /** How many screens there are in all, at least as many as `screens`. */
  readonly total: number;
  /** Beside a screen's name, for example its push state. */
  readonly end?: (screen: DisplayRef) => ReactNode;
}

/** The screens that use a layout, each a link to its page, then how many more there are. */
export function LayoutScreenLinks({ screens, total, end }: LayoutScreenLinksProps) {
  const named = screens.slice(0, NAMED);
  const more = total - named.length;
  return (
    <ul className="tx-layout-screens">
      {named.map((screen) => (
        <li key={screen.id}>
          <Truncate as={Link} to={`/screens/${screen.id}`}>
            {screen.name}
          </Truncate>{' '}
          {end?.(screen)}
        </li>
      ))}
      {more > 0 && (
        <li>
          <Link to="/screens">{`${String(more)} more in Screens`}</Link>
        </li>
      )}
    </ul>
  );
}

export interface LayoutScreensProps {
  readonly layoutId: string;
  /** `assignedDisplayCount` of the layout: what is shown while the screens are not known. */
  readonly count: number;
  /** The screens that use the layout, no more than `count`; null while they are not known. */
  readonly screens: readonly DisplayRef[] | null;
}

/**
 * The "Screens" fact of the layout editor: which screens use the layout and, beside one that does
 * not have what is assigned, its push state ("Changes waiting"), from the push plan the shell
 * already reads. With none, a role that can assign content gets the way to Screens. Every line has
 * its room from the count, so the answer moves nothing under the card.
 */
export function LayoutScreens({ layoutId, count, screens }: LayoutScreensProps) {
  const { plan } = usePush();
  const canAssign = useCan('screen.assign');

  if (count === 0) {
    const where = guidanceText(LAYOUT_NOT_ASSIGNED, canAssign);
    return (
      <>
        {assignedScreensLabel(0)}{' '}
        {where !== null && (
          <Link className="tx-layout-screens__link" to="/screens">
            {where}
          </Link>
        )}
      </>
    );
  }
  const pushState = (screen: DisplayRef) => {
    const row = pushRowFor(plan, screen.id);
    // A row about other content is older than the assignment and says nothing of this layout.
    if (row === null || row.layout?.id !== layoutId || row.state === 'up_to_date') return null;
    return (
      <PushStatePill
        state={row.state}
        parked={isParkedPlanRow(row)}
        testId="layout-screen-push-state"
      />
    );
  };
  return (
    <div
      className="tx-layout-screens__room"
      style={cssVars({ '--tx-lines': Math.min(count, NAMED + 1) })}
    >
      {screens === null || screens.length === 0 ? (
        assignedScreensLabel(count)
      ) : (
        <LayoutScreenLinks screens={screens} total={count} end={pushState} />
      )}
    </div>
  );
}
