import { useId } from 'react';
import type { RoomShown } from '../../lib/wayfindingPlaces.ts';
import { ConfirmDialog, type ReturnFocus } from '../../ui/index.ts';

/**
 * Asked before a hidden room becomes public because its place does, by the room's name
 * (docs/wayfinding-map-drawing-design.md, step 3). Until it is answered the draft does not have
 * the change, so closing it in any way leaves the room hidden.
 */
export function RoomReturnsDialog({
  open,
  rooms,
  cancel,
  returnFocus,
  onConfirm,
  onCancel,
}: {
  readonly open: boolean;
  readonly rooms: readonly Pick<RoomShown, 'name' | 'message'>[];
  /** What the button that cancels says, and what it does. */
  readonly cancel: { readonly label: string; readonly words: string };
  readonly returnFocus: ReturnFocus;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  const many = rooms.length > 1;
  const asked = useId();
  return (
    <ConfirmDialog
      open={open}
      title={many ? 'Show these rooms to visitors?' : 'Show this room to visitors?'}
      confirmLabel={
        many
          ? 'Show these rooms too'
          : rooms[0]?.name === null
            ? 'Show both'
            : 'Show both with this room name'
      }
      cancelLabel={cancel.label}
      describedBy={asked}
      returnFocus={returnFocus}
      testId="places-room-returns"
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      <div id={asked} className="tx-stack">
        {rooms.map(({ message }, at) => (
          <p key={at} className="tx-break">
            {message}
          </p>
        ))}
      </div>
      <p>{cancel.words}</p>
    </ConfirmDialog>
  );
}
