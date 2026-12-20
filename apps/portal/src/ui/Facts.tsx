import type { ReactNode } from 'react';
import { formatTimestamp } from '../lib/format.ts';
import { cx } from './cx.ts';

export interface FactsProps {
  /** Fact elements. */
  readonly children: ReactNode;
  /** Label above value instead of beside it, for narrow columns. */
  readonly stacked?: boolean;
  readonly className?: string;
}

/** A list of label and value pairs (kind, dimensions, size ...), as a definition list. */
export function Facts({ children, stacked = false, className }: FactsProps) {
  return <dl className={cx('tx-facts', stacked && 'tx-facts--stacked', className)}>{children}</dl>;
}

export type FactProps = {
  readonly label: string;
  /** `data-testid` for the value. */
  readonly testId?: string;
} & (
  | {
      readonly children: ReactNode;
      readonly time?: never;
    }
  | {
      /**
       * A moment as the value: a timestamp from the API, shown in local time with its zone
       * (`formatTimestamp`), in a `<time>` element.
       */
      readonly time: string;
      /** Follows the time in the same value, such as " by Alex Smith". */
      readonly children?: ReactNode;
    }
);

export function Fact({ label, children, time, testId }: FactProps) {
  return (
    <>
      <dt>{label}</dt>
      <dd data-testid={testId}>
        {time === undefined ? (
          children
        ) : (
          <>
            <FactTime iso={time} />
            {children}
          </>
        )}
      </dd>
    </>
  );
}

/**
 * The date and the time each hold together, so a value column too narrow for both breaks the
 * line after the comma, never inside the time ("02:00:00 / pm AEDT"). `formatTimestamp` writes
 * the date, a comma and a space, then the time with its zone; a value it could not read is
 * shown as it came.
 */
function FactTime({ iso }: { readonly iso: string }) {
  const text = formatTimestamp(iso);
  const comma = text.indexOf(', ');
  return (
    <time dateTime={iso} className="tx-facts__time">
      {comma < 0 ? (
        text
      ) : (
        <>
          <span>{text.slice(0, comma + 1)}</span> <span>{text.slice(comma + 2)}</span>
        </>
      )}
    </time>
  );
}
