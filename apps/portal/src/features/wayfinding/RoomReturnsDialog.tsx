import { useEffect, useId, useRef, type SyntheticEvent } from 'react';
import type { RoomShown } from '../../lib/wayfindingPlaces.ts';
import { ConfirmDialog, type ReturnFocus } from '../../ui/index.ts';

/** For so long after the question opens, a press was meant for what lay there before it. */
const HOLD_MS = 500;

/**
 * Asked before visitors see a room, or another name of one, by that name: because its place is
 * shown, or because the member says so of the room itself
 * (docs/wayfinding-map-drawing-design.md, steps 3 and 5). Until it is answered the draft does not have
 * the change, so closing it in any way leaves the room hidden.
 *
 * On a phone its yes opens right where the Apply before it was, and Enter would press Cancel. So a
 * second tap or Enter is no answer. The buttons do not say so: they look and sound as always.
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
  const openedAt = useRef(0);
  useEffect(() => {
    if (open) openedAt.current = performance.now();
  }, [open]);
  // By the event's own time, as a page that was busy hears of it late. Chromium says when it was
  // made. Firefox, and Safari's engine for a finger, say when the page heard of it, so a tap made
  // while the page was busy can count there as an answer.
  const held = (event: SyntheticEvent) => event.timeStamp < openedAt.current + HOLD_MS;
  /** The mouse or finger whose last press began while the question took none. A key has no number. */
  const early = useRef<number | null>(null);
  // For a room the member changed by itself, the name is a field in the window before this one.
  const clears = onClearNames !== null && rooms.some(({ place, name }) => place && name !== null);
  const renames = rooms.every((room) => room.renames);
  const [what, withName] = renames
    ? ['Show it', 'Show this room name']
    : rooms[0]?.place === null
      ? ['Show it', 'Show it with this room name']
      : ['Show both', 'Show both with this room name'];
  return (
    <div
      className="tx-places__question"
      onPointerDownCapture={(event) => {
        early.current = held(event) ? event.pointerId : null;
      }}
      onMouseDownCapture={(event) => {
        // The focus stays on Cancel: on the yes, an Enter that comes later would press that.
        if (early.current !== null) event.preventDefault();
      }}
      onClickCapture={(event) => {
        const { pointerId } = event.nativeEvent as PointerEvent;
        if (held(event) || pointerId === early.current) event.stopPropagation();
      }}
      onKeyDownCapture={(event) => {
        if (event.key === 'Enter' && event.repeat) event.preventDefault();
      }}
    >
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
    </div>
  );
}
