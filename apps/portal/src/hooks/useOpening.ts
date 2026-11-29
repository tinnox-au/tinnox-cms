import { useState } from 'react';

/**
 * Names the current opening of a dialog: a new name each time `open` turns true, the same one
 * while it stays open and after it closes. Give it to `useDraftSave` as `subject` in a dialog
 * that calls the hook (adoption plan step 41), so each opening starts from what is stored, with
 * no failure shown, and the answer of a save sent in an earlier opening is dropped. A dialog
 * keeps no reset-on-open code of its own for its draft.
 */
export function useOpening(open: boolean): string {
  const [seen, setSeen] = useState({ open, count: 0 });
  let current = seen;
  if (seen.open !== open) {
    current = { open, count: open ? seen.count + 1 : seen.count };
    setSeen(current);
  }
  return `opening ${String(current.count)}`;
}

/**
 * `value` as it was when the opening named `subject` began (`useOpening`): what a dialog
 * works on, read once when it opens, so a list read again meanwhile, or emptied as the dialog
 * closes, does not change it. Give it to `useDraftSave` as `saved`.
 */
export function useAtOpening<T>(subject: string, value: T): T {
  const [held, setHeld] = useState({ subject, value });
  if (held.subject !== subject) {
    setHeld({ subject, value });
    return value;
  }
  return held.value;
}
