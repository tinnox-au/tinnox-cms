import type { ReactNode } from 'react';
import { Field, Stepper, type StepperProps } from '../../ui/index.ts';

export interface StepperFieldProps extends Pick<
  StepperProps,
  'value' | 'min' | 'max' | 'inputMode' | 'stepLabel' | 'disabled'
> {
  readonly label: string;
  readonly unit?: '%' | 'px';
  readonly hint?: ReactNode;
  readonly error: string | undefined;
  readonly testId: string;
  /** `settled`: focus is not in the Stepper (Safari does not focus its buttons), so no blur will end the visit. */
  readonly onChange: (text: string, settled: boolean) => void;
  /** The visit ended: focus left the whole Stepper, its buttons included. */
  readonly onLeave: () => void;
}

/** A required number of the layout editor, in per cent or pixels. One visit to it, however many changes, is one Undo step. */
export function StepperField({
  label,
  unit = '%',
  hint,
  error,
  testId,
  onChange,
  onLeave,
  ...stepper
}: StepperFieldProps) {
  return (
    <div
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onLeave();
      }}
    >
      <Field label={label} hint={hint} error={error} required>
        {(control) => (
          <Stepper
            {...control}
            {...stepper}
            unit={unit}
            className="tx-layout-stepper"
            data-testid={testId}
            onChange={(text) => {
              const pill = document.getElementById(control.id)?.closest('.tx-stepper');
              onChange(text, pill?.contains(document.activeElement) !== true);
            }}
          />
        )}
      </Field>
    </div>
  );
}
