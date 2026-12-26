/**
 * The layout editor's undo history (docs/portal-v2/layout-canvas-editor-plan.md, section 4.12).
 * Pure and in memory only. A step holds the value before a change and a label for the
 * announcement; a group (one visit to one field) folds every change in it into one step.
 */

export interface Step<D> {
  readonly before: D;
  readonly label: string;
}

export interface History<D> {
  readonly past: readonly Step<D>[];
  readonly future: readonly Step<D>[];
  /** The group whose changes still join the last step; null when the next change starts a new one. */
  readonly open: string | null;
}

export const EMPTY_HISTORY: History<never> = Object.freeze({ past: [], future: [], open: null });

/** Always drops the future. Adds a step unless `group` is the open group. Keeps the last `limit` steps, 1 or more. */
export function recorded<D>(
  history: History<D>,
  before: D,
  label: string,
  group: string | null,
  limit = 100,
): History<D> {
  if (group !== null && group === history.open) return { ...history, future: [] };
  return { past: [...history.past, { before, label }].slice(-limit), future: [], open: group };
}

/** The same steps; the next change starts a new step. */
export function closed<D>(history: History<D>): History<D> {
  return history.open === null ? history : { ...history, open: null };
}

/** Without the last step, whose changes came back to where they began. */
export function withoutLast<D>(history: History<D>): History<D> {
  return { ...history, past: history.past.slice(0, -1), open: null };
}

/** The value before the last step, and the history with that step moved to the future; null with no step. */
export function undone<D>(
  history: History<D>,
  current: D,
): { readonly history: History<D>; readonly value: D; readonly label: string } | null {
  const step = history.past.at(-1);
  if (step === undefined) return null;
  return {
    history: {
      past: history.past.slice(0, -1),
      future: [...history.future, { before: current, label: step.label }],
      open: null,
    },
    value: step.before,
    label: step.label,
  };
}

/** The value an undo left, and the history with that step back in the past; null with nothing undone. */
export function redone<D>(
  history: History<D>,
  current: D,
): { readonly history: History<D>; readonly value: D; readonly label: string } | null {
  const step = history.future.at(-1);
  if (step === undefined) return null;
  return {
    history: {
      past: [...history.past, { before: current, label: step.label }],
      future: history.future.slice(0, -1),
      open: null,
    },
    value: step.before,
    label: step.label,
  };
}
