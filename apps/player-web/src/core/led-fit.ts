import type { Size } from '@tinnox/domain';
import type { StagePlacement } from './layout-boxes.ts';

/**
 * How often the same misfit is said again while it lasts. Under the hour an unattributed error
 * stays in the reported list (`ERROR_RETENTION_MS`, errors.ts), so the entry stays there while
 * the stage keeps laying out (every item) and goes within the hour once the area fits.
 */
export const MISFIT_REPEAT_MS = 30 * 60 * 1000;

/** What the errors list says when a screen's content rectangle cannot be drawn at scale 1. */
export function misfitMessage(
  placement: Extract<StagePlacement, { kind: 'does-not-fit' }>,
  window: Size,
): string {
  const { area } = placement;
  const needs = `${area.x + area.width}x${area.y + area.height}`;
  return (
    `LED area does not fit: the content rectangle needs ${needs} px from the top-left of the ` +
    `signal, and the window is ${window.width}x${window.height}. ` +
    'The picture is scaled to fit, so a sending box crops the wrong part.'
  );
}

/**
 * Decides when the stage's placement is worth an entry in the errors list (CMS-87): once when a
 * misfit begins or its sizes change, and again every `MISFIT_REPEAT_MS` while it lasts. The stage
 * lays out at every item and every resize, so most calls say nothing.
 */
export class MisfitReporter {
  #last: { readonly message: string; readonly atMs: number } | null = null;

  /** The message to report now, or null. `nowMs` is a monotonic time. */
  note(placement: StagePlacement, window: Size, nowMs: number): string | null {
    if (placement.kind !== 'does-not-fit') {
      this.#last = null;
      return null;
    }
    const message = misfitMessage(placement, window);
    const last = this.#last;
    if (last !== null && last.message === message && nowMs - last.atMs < MISFIT_REPEAT_MS) {
      return null;
    }
    this.#last = { message, atMs: nowMs };
    return message;
  }
}
