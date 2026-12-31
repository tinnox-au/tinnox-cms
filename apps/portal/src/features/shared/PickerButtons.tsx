import { useState } from 'react';
import { Button, Tooltip } from '../../ui/index.ts';

/** What a picker of content for given screens takes to push as well (CMS-268). */
export interface PickerPush<T> {
  /** The main button: "Push to this screen", "Push to 3 screens". */
  readonly label: string;
  /** What that button does. The picker's own `description` is for a choice that is only assigned. */
  readonly description: string;
  readonly onConfirm: (item: T) => void;
}

export interface PickerButtonsProps {
  readonly label: string;
  readonly onConfirm: () => void;
  /** Nothing that can be confirmed is chosen. */
  readonly held: boolean;
  /** A quieter button before the main one, that does something else with the same choice. */
  readonly alternative?:
    | {
        readonly label: string;
        readonly onConfirm: () => void;
        /** Why it would do nothing for what is chosen, or null. */
        readonly heldReason: string | null;
      }
    | undefined;
  readonly busy: boolean;
  readonly testId: string;
}

/** The buttons of a picker after Cancel. The one that was pressed shows the save. */
export function PickerButtons({
  label,
  onConfirm,
  held,
  alternative,
  busy,
  testId,
}: PickerButtonsProps) {
  const [byAlternative, setByAlternative] = useState(false);
  const heldReason = alternative?.heldReason ?? null;
  if (byAlternative && !busy) setByAlternative(false);
  return (
    <>
      {alternative !== undefined && (
        <Tooltip content={heldReason ?? ''} describe disabled={heldReason === null}>
          <Button
            variant="ghost"
            busy={busy && byAlternative}
            aria-disabled={held || heldReason !== null || busy || undefined}
            onClick={() => {
              setByAlternative(true);
              alternative.onConfirm();
            }}
            data-testid={`${testId}-alternative`}
          >
            {alternative.label}
          </Button>
        </Tooltip>
      )}
      <Button
        variant="primary"
        busy={busy && !byAlternative}
        aria-disabled={held || busy || undefined}
        onClick={onConfirm}
        data-testid={`${testId}-confirm`}
      >
        {label}
      </Button>
    </>
  );
}
