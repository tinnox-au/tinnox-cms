import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { ListViewResult } from '../lib/listView.ts';

/** Keep the visible page in place under an open menu, but still show each row's latest values. */
export function useHeldRows<T>(
  rows: readonly T[],
  list: ListViewResult<T>,
  rowId: (row: T) => string,
) {
  const [held, setHeld] = useState<{
    readonly rows: readonly T[];
    readonly until: ListViewResult<T> | null;
  } | null>(null);

  let shownRows = list.rows;
  if (held !== null && (held.until === null || held.until === list)) {
    // A row can leave the filter or be deleted altogether. Neither should move its neighbours.
    const fresh = new Map(rows.map((row) => [rowId(row), row]));
    shownRows = held.rows.map((row) => fresh.get(rowId(row)) ?? row);
  }

  const latest = useRef({ shownRows, list });
  useLayoutEffect(() => {
    latest.current = { shownRows, list };
  }, [shownRows, list]);

  // Going straight to another menu can report its opening before the first one's cleanup.
  const openMenus = useRef(0);
  const onMenuOpenChange = useCallback((open: boolean) => {
    openMenus.current += open ? 1 : -1;
    if (open) {
      setHeld({ rows: latest.current.shownRows, until: null });
    } else if (openMenus.current === 0) {
      // Outside presses close on pointerdown. Keep the click and a second click on the same
      // row. The next answer or change of search, filters, sort or page replaces the list.
      const until = latest.current.list;
      setHeld((current) => (current === null ? null : { ...current, until }));
    }
  }, []);

  return { shownRows, onMenuOpenChange };
}
