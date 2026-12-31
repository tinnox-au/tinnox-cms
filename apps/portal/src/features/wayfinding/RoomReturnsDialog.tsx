import { useId } from 'react';
import type { RoomShown } from '../../lib/wayfindingPlaces.ts';
import { ConfirmDialog, type ReturnFocus } from '../../ui/index.ts';

/**
 * Asked before visitors see a room, or another name of one, by that name: because its place is
 * shown, or because the member says so of the room itself
 * (docs/wayfinding-map-drawing-design.md, steps 3 and 5). Until it is answered the draft does not have
 * the change, so closing it in any way leaves the room hidden.
 */
export function RoomReturnsDialog({
  open,
  rooms,
  cancel,
  returnFocus,
  onClearNames,
  onConfirm,
  onCancel,
}: {
  readonly open: boolean;
  readonly rooms: readonly Pick<RoomShown, 'place' | 'name' | 'renames' | 'message'>[];
  /** What the button that cancels says, and what it does. */
  readonly cancel: { readonly label: string; readonly words: string };
  readonly returnFocus: ReturnFocus;
  /** Shows them with no name; null where that cannot be offered. */
  readonly onClearNames: (() => void) | null;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  const many = rooms.length > 1;
  const asked = useId();
  // For a room the member changed by itself, the name is a field in the window before this one.
  const clears = onClearNames !== null && rooms.some(({ place, name }) => place && name !== null);
  const renames = rooms.every((room) => room.renames);
  const [what, withName] = renames
    ? ['Show it', 'Show this room name']
    : rooms[0]?.place === null
      ? ['Show it', 'Show it with this room name']
      : ['Show both', 'Show both with this room name'];
  return (
    <ConfirmDialog
      open={open}
      title={
        many
          ? 'Show these rooms to visitors?'
          : `Show this room${renames ? ' name' : ''} to visitors?`
      }
      confirmLabel={many ? 'Show these rooms too' : rooms[0]?.name === null ? what : withName}
      cancelLabel={cancel.label}
      other={
        clears
          ? {
              label: many ? 'Clear room names and show them' : 'Clear room name and show both',
              onChoose: onClearNames,
            }
          : undefined
      }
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
