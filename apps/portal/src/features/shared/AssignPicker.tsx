import type { DisplayDto } from '@tinnox/contracts';
import { useState } from 'react';
import { api } from '../../api/index.ts';
import type { AnyDraftSave } from '../../hooks/useDraftSave.ts';
import type { ContentKind } from '../../lib/assignedContent.ts';
import { rowsWithContent } from '../../lib/playlistEditor.ts';
import {
  alreadyAssigned,
  alreadyHasNote,
  assignConfirmLabel,
  assignNote,
  pushThisNote,
  startTicked,
} from '../../lib/playlistsListActions.ts';
import { pushButtonLabel } from '../../lib/pushDialog.ts';
import { useCan } from '../../session/AuthenticatedSession.tsx';
import { ASSIGN_ONLY, EMPTY_PLAYLIST_NOTE } from './pickerWords.ts';
import { ScreenPickerDialog } from './ScreenPickerDialog.tsx';
import { useLoadWhileOpen } from './useLoadWhileOpen.ts';

/** The playlist, the schedule or the layout that is put on screens, as last saved. */
export interface AssignableItem {
  readonly id: string;
  readonly name: string;
  /** Of a playlist: an empty one can be assigned, not pushed. */
  readonly itemCount?: number;
}

/** What one press in the picker asks for. */
export interface AssignRequest {
  /** The chosen screens that do not have the content yet. */
  readonly displays: readonly DisplayDto[];
  /** Every chosen screen, with those that have it already. */
  readonly chosen: readonly DisplayDto[];
  /**
   * Push to the chosen once `displays` have the content; false for "Assign only". One of them
   * that could not be assigned holds the push for all.
   */
  readonly push: boolean;
}

/** Whether choosing screens for `item` pushes to them: the role may push, and it can be pushed. */
export function usePushesItem(item: AssignableItem | null): boolean {
  return useCan('push.publish') && item !== null && item.itemCount !== 0;
}

const loadPlan = (signal: AbortSignal) => api.getPushPlan(signal);
export const idsOf = (displays: readonly DisplayDto[]) => displays.map((display) => display.id);

export interface AssignPickerProps {
  readonly kind: ContentKind;
  readonly item: AssignableItem | null;
  readonly open: boolean;
  readonly onClose: () => void;
  /** The caller's save, from `useDraftSave`: the picker waits while it runs. */
  readonly form: AnyDraftSave;
  readonly onChosen: (request: AssignRequest) => void;
  readonly testId: string;
}

/**
 * The screens for a playlist, a schedule or a layout, of its editor and of its list's row menu
 * (CMS-268).
 * "Push to 3 screens" asks for the assignment and the push in one press, and "Assign only" for
 * the first alone. The push plan is read afresh at each opening: a screen that has the content
 * and waits for its latest changes starts ticked, and one that a push would do nothing for says
 * why and cannot be ticked. Without `push.publish`, and for an empty playlist, it assigns only
 * ("Assign to screens").
 */
export function AssignPicker({
  kind,
  item,
  open,
  onClose,
  form,
  onChosen,
  testId,
}: AssignPickerProps) {
  // As it was when the picker opened: a role or a licence lost meanwhile does not change what the
  // buttons do under the person's hands. The server decides, and the result says so.
  const pushesNow = usePushesItem(item);
  const [opening, setOpening] = useState({ open, pushes: pushesNow });
  if (open !== opening.open) setOpening({ open, pushes: open ? pushesNow : opening.pushes });
  const { pushes } = opening;
  const { state } = useLoadWhileOpen(open && pushes, loadPlan);
  // Null also when it could not be read: the screens are listed all the same.
  const plan = state.status === 'ready' ? state.data : null;
  const content = { kind, id: item?.id ?? '' };
  const has = (display: DisplayDto) => alreadyAssigned(display, content) !== null;
  const missing = (displays: readonly DisplayDto[]) => displays.filter((one) => !has(one));

  const assignOnly = {
    title: 'Assign to screens',
    description: (chosen: readonly DisplayDto[]) => (
      <>
        <strong className="tx-break">{item?.name}</strong>, as last saved,{' '}
        {assignNote(kind, chosen)}
        {item?.itemCount === 0 && ` ${EMPTY_PLAYLIST_NOTE}`}
      </>
    ),
    confirmLabel: assignConfirmLabel,
    disabledReason: (display: DisplayDto) => alreadyAssigned(display, content),
    onConfirm: (displays: readonly DisplayDto[]) => {
      onChosen({ displays, chosen: displays, push: false });
    },
  };

  const rows = new Map(rowsWithContent(plan, content).map((row) => [row.display.id, row]));
  const noteOf = (display: DisplayDto) =>
    has(display) ? alreadyHasNote(kind, rows.get(display.id)) : null;
  const assignAndPush = {
    title: `Which screens should show “${item?.name ?? ''}”?`,
    description: (chosen: readonly DisplayDto[]) => pushThisNote(kind, chosen),
    confirmLabel: (count: number) => pushButtonLabel(count, false),
    ready: state.status !== 'loading',
    initialSelectedIds: (displays: readonly DisplayDto[]) => startTicked(plan, content, displays),
    disabledReason: (display: DisplayDto) => {
      const already = noteOf(display);
      return already?.held === true ? already.note : null;
    },
    rowNote: (display: DisplayDto) => noteOf(display)?.note ?? null,
    alternative: {
      label: ASSIGN_ONLY,
      heldReason: (displays: readonly DisplayDto[]) =>
        missing(displays).length === 0
          ? `Nothing to assign: every screen you ticked has this ${kind} already.`
          : null,
      onConfirm: (displays: readonly DisplayDto[]) => {
        onChosen({ displays: missing(displays), chosen: displays, push: false });
      },
    },
    onConfirm: (displays: readonly DisplayDto[]) => {
      onChosen({ displays: missing(displays), chosen: displays, push: true });
    },
  };

  return (
    <ScreenPickerDialog
      open={open}
      onClose={onClose}
      multiple
      {...(pushes ? assignAndPush : assignOnly)}
      drafts={[form]}
      testId={testId}
    />
  );
}
