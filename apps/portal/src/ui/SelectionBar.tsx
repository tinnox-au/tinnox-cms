import type { ReactNode, Ref } from 'react';
import { Button } from './Button.tsx';

export interface SelectionBarProps {
  readonly ref?: Ref<HTMLDivElement>;
  /** How many rows are ticked. The bar shows only above zero. */
  readonly count: number;
  readonly onClear: () => void;
  /** The bulk actions: small ghost Buttons ("Move to folder", "Add tags", "Delete"). */
  readonly children?: ReactNode;
  /** Accessible name of the bar. */
  readonly label?: string;
}

/** The checkbox of a row (`DataTable`) or a tile (`Tile`), not the one that ticks them all. */
const ROW_CHECKBOX =
  'input[type="checkbox"][aria-label^="Select "]:not([aria-label="Select all rows on this page"])';

/**
 * Clear goes with the bar, so focus moves to a row before it does: the last ticked one on view,
 * else the last ticked one, else the last row. The page does not scroll: the bar floats over a
 * long list, and the person keeps their place in it.
 */
function focusRowBeforeClear(): void {
  const rows = [...document.querySelectorAll<HTMLInputElement>(ROW_CHECKBOX)];
  const ticked = rows.filter((row) => row.checked);
  const onView = ticked.filter((row) => {
    const { top, bottom } = row.getBoundingClientRect();
    return top >= 0 && bottom <= window.innerHeight;
  });
  (onView.at(-1) ?? ticked.at(-1) ?? rows.at(-1))?.focus({ preventScroll: true });
}

/**
 * The floating pill at the bottom centre of a list page: "3 selected", the bulk actions,
 * Clear. It replaces a permanently disabled Actions button. The count is announced
 * politely as it changes; render the bar after the list so Tab reaches it next. Clear moves focus
 * to a row that was ticked.
 */
export function SelectionBar({
  ref,
  count,
  onClear,
  children,
  label = 'Selected items',
}: SelectionBarProps) {
  const text = `${count} selected`;
  return (
    <>
      <span className="tx-visually-hidden" aria-live="polite" aria-atomic="true">
        {count > 0 ? text : ''}
      </span>
      {count > 0 && (
        <div ref={ref} className="tx-selection-bar" role="region" aria-label={label}>
          <span className="tx-selection-bar__count" aria-hidden="true">
            {text}
          </span>
          <div className="tx-selection-bar__actions">{children}</div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              focusRowBeforeClear();
              onClear();
            }}
          >
            Clear
          </Button>
        </div>
      )}
    </>
  );
}
