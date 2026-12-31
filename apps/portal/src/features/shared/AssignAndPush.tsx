import type { ContentKind } from '../../lib/assignedContent.ts';
import {
  PUSH_STATE_NOT_READ,
  pushHoldReason,
  pushNote,
  rowsWithContent,
} from '../../lib/playlistEditor.ts';
import { pushThisLabel } from '../../lib/playlistsListActions.ts';
import { useCan } from '../../session/AuthenticatedSession.tsx';
import { Plus, Send } from '../../ui/icons.ts';
import { Button, Tooltip } from '../../ui/index.ts';
import { usePush } from '../push/PushContext.tsx';
import { AssignPicker, usePushesItem, type AssignableItem } from './AssignPicker.tsx';
import { BulkFailures } from './BulkFailures.tsx';
import type { AssignForm } from './useAssignToScreens.ts';
import './shared.css';

export interface AssignAndPushProps {
  readonly kind: ContentKind;
  /** The content as last saved: assigning and pushing act on it, not on the draft. */
  readonly item: AssignableItem;
  /** The draft has unsaved changes: only what is saved can be pushed. */
  readonly dirty: boolean;
  /** The choice of screens and its save, kept by the page (`useAssignToScreens`). */
  readonly assign: AssignForm;
  /** Room for any line under the button, so that none moves what is under it as it comes. */
  readonly keepsRoom?: boolean;
  /** The start of the test ids: `-assign` and `-push-hold`. */
  readonly testId: string;
}

/**
 * "Push this playlist" (or schedule, or layout) of an editor, the one button that puts it on screens: it opens
 * the screen picker, whose main button assigns and pushes in one press, as the list's row menu
 * does. It is held, with the reason under it, while the draft has unsaved changes. Above it, the
 * screens of the last run that were not assigned. It shows for a role that holds `screen.assign`,
 * and reads "Assign to screens" where nothing can be pushed (`usePushesItem`). The picker is
 * `AssignAndPushPicker`, which a page with a `<form>` keeps outside it.
 */
export function AssignAndPush({
  kind,
  item,
  dirty,
  assign,
  keepsRoom = false,
  testId,
}: AssignAndPushProps) {
  const push = usePush();
  const canAssign = useCan('screen.assign');
  const canPush = useCan('push.publish');
  // A playlist whose first items are not saved yet is not an empty one.
  const pushes = usePushesItem(item) || (canPush && dirty);
  const { failures } = assign.draft;

  const rows = push.plan === null ? null : rowsWithContent(push.plan, { kind, id: item.id });
  const hold = pushes && dirty ? pushHoldReason(kind) : null;
  const said = hold ?? pushNote(kind, rows, push.planError !== null);
  // The longest line holds the room of every one.
  const room = keepsRoom ? (pushNote(kind, []) ?? PUSH_STATE_NOT_READ) : null;

  const button = (
    <Button
      variant="secondary"
      icon={pushes ? Send : Plus}
      aria-disabled={hold !== null || assign.pending || undefined}
      onClick={() => {
        if (hold === null) assign.edit({ picking: true, failures: null });
      }}
      data-testid={`${testId}-assign`}
    >
      {pushThisLabel(kind, pushes)}
    </Button>
  );

  return (
    <>
      {failures !== null && (
        <BulkFailures words={failures.words} note={failures.note} failures={failures.failed} />
      )}

      {canAssign && (
        <div className="tx-shared-assign__actions">
          {hold === null ? (
            button
          ) : (
            <Tooltip content={hold} describe>
              {button}
            </Tooltip>
          )}
        </div>
      )}
      {canAssign && (room !== null || said !== null) && (
        <div className="tx-shared-assign__hold">
          {room !== null && (
            <p className="tx-small tx-muted" aria-hidden>
              {room}
            </p>
          )}
          {said !== null && (
            <p className="tx-small tx-muted" data-testid={`${testId}-push-hold`}>
              {said}
            </p>
          )}
        </div>
      )}
    </>
  );
}

/** The screen picker of that button. */
export function AssignAndPushPicker({
  kind,
  item,
  assign,
  testId,
}: Pick<AssignAndPushProps, 'kind' | 'item' | 'assign' | 'testId'>) {
  return (
    <AssignPicker
      kind={kind}
      item={item}
      open={assign.draft.picking}
      onClose={() => {
        assign.edit({ ...assign.draft, picking: false });
      }}
      form={assign}
      onChosen={(request) => {
        assign.submit(request);
      }}
      testId={testId}
    />
  );
}
