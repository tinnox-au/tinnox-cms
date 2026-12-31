import { WAYFINDING_V2_LIMITS } from '@tinnox/contracts';
import { useId, useState } from 'react';
import { AUDIENCE_LABELS, type RoomValues } from '../../lib/wayfindingPlaces.ts';
import { Button, Dialog, Field, FieldGroup, Segmented, TextInput } from '../../ui/index.ts';

const AUDIENCES = (['public', 'hidden'] as const).map((value) => ({
  value,
  label: AUDIENCE_LABELS[value],
}));

/**
 * The name of a room and who sees it (docs/wayfinding-map-drawing-design.md, step 5). Both go to
 * the draft with one Apply, so that what visitors would see is asked once, by the whole name.
 * Mounted afresh for each opening (`key`): the fields start from `room`, as the draft leaves it.
 */
export function RoomDialog({
  open,
  title,
  room,
  onApply,
  onClose,
}: {
  readonly open: boolean;
  readonly title: string;
  readonly room: RoomValues;
  readonly onApply: (to: RoomValues) => void;
  readonly onClose: () => void;
}) {
  const formId = useId();
  const [name, setName] = useState(room.name ?? '');
  const [audience, setAudience] = useState(room.audience);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      returnFocus="opener"
      testId="places-room"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form={formId} data-testid="places-room-apply">
            Apply
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="tx-stack"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          onClose();
          onApply({ name: name.trim() === '' ? null : name.trim(), audience });
        }}
      >
        <Field
          label="Room name"
          hint="Leave it empty for no name. Visitors can read the name of every room they see."
        >
          {(control) => (
            <TextInput
              {...control}
              value={name}
              maxLength={WAYFINDING_V2_LIMITS.maxNameLength}
              autoComplete="off"
              data-testid="places-room-name"
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
          )}
        </Field>
        <FieldGroup
          legend="Who sees this room"
          hint="Places in the room are not hidden or shown with it."
        >
          <Segmented
            label="Who sees this room"
            options={AUDIENCES}
            value={audience}
            onChange={setAudience}
          />
        </FieldGroup>
      </form>
    </Dialog>
  );
}
