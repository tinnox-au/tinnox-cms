import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { ListViewResult } from '../lib/listView.ts';

/**
 * Keep the visible page in place under an open menu, but still show each row's latest values.
 * `choices` is the person's own search, filters, sort and page: an object that changes only when
 * one of them does. A new choice shows at once, even if the menu is still open (the browser's
 * Back button can change a filter without a press in the page), and its rows are then kept.
 * `gone` draws a row that is no longer among `rows`: its copy is as old as the opening of the menu.
 */
export function useHeldRows<T>(
  rows: readonly T[],
  list: ListViewResult<T>,
  rowId: (row: T) => string,
  choices: object,
  gone: (row: T) => T,
) {
  const [held, setHeld] = useState<{
    readonly rows: readonly T[];
    readonly choices: object;
    readonly until: ListViewResult<T> | null;
  } | null>(null);

  if (held?.until === null && held.choices !== choices) {
    setHeld({ rows: list.rows, choices, until: null });
  }

  let shownRows = list.rows;
  if (held !== null && (held.until === null || held.until === list)) {
    // A row can leave the filter or be deleted altogether. Neither should move its neighbours.
    const fresh = new Map(rows.map((row) => [rowId(row), row]));
    shownRows = held.rows.map((row) => fresh.get(rowId(row)) ?? gone(row));
  }

  const latest = useRef({ shownRows, list, choices });
  useLayoutEffect(() => {
    latest.current = { shownRows, list, choices };
  }, [shownRows, list, choices]);

  // Two menus can be open at once: a button pressed by a script or an assistive tool, with no
  // pointerdown, does not close the menu that is already open.
  const openMenus = useRef(0);
  const onMenuOpenChange = useCallback((open: boolean) => {
    openMenus.current += open ? 1 : -1;
    if (open) {
      setHeld({ rows: latest.current.shownRows, choices: latest.current.choices, until: null });
    } else if (openMenus.current === 0) {
      // Outside presses close on pointerdown. Keep the click and a second click on the same
      // row. The next answer or change of search, filters, sort or page replaces the list.
      const until = latest.current.list;
      setHeld((current) => (current === null ? null : { ...current, until }));
    }
  }, []);

  return { shownRows, onMenuOpenChange };
}
