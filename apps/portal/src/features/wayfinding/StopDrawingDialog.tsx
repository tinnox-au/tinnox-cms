import { ConfirmDialog } from '../../ui/index.ts';

/** What ends a drawing that is not in the draft yet. */
export type EndsDrawing = 'stop drawing' | 'open another version' | 'undo adding the room';

/** The question of a page that is left with changes (LeaveDialog), for a room that is being drawn. */
export function StopDrawingDialog({
  does,
  name,
  onConfirm,
  onCancel,
}: {
  /** Null while nothing is asked. */
  readonly does: EndsDrawing | null;
  readonly name: string;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  return (
    <ConfirmDialog
      open={does !== null}
      title={
        does === 'open another version'
          ? 'Open another version without saving?'
          : 'Stop drawing without saving?'
      }
      confirmLabel="Discard the drawing"
      cancelLabel="Keep drawing"
      tone="danger"
      returnFocus="opener"
      testId="area-losing"
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      <p>
        The changes to <strong className="tx-break">“{name}”</strong> are not saved. They will be
        lost if you {does ?? 'stop drawing'}.
      </p>
    </ConfirmDialog>
  );
}
