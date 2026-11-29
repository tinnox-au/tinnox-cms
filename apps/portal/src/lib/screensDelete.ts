/**
 * Words of the screen delete (CMS-41): the row's dialog and the Screens list's selection bar.
 * Pure. A screen the server no longer finds (the API's own 404) was deleted meanwhile, by
 * another tab or person; it counts as deleted, and the message says so. A failure whose
 * outcome is unknown (SDC-02) never says "not deleted": the server may have deleted it.
 */

import { isApiRequestError } from '../api/client.ts';
import { bulkFailureTitle, countOf } from './bulkOutcome.ts';
import { isWriteUnconfirmed } from './writeFailure.ts';

/** How one delete ended: deleted now, or already gone (404). */
export type ScreenDeleteResult = 'deleted' | 'gone';

/**
 * The API's own 404 (SDC-01). A 404 without its error envelope (a proxy's page) is not: it
 * reads as `invalid_response`, an unknown outcome.
 */
export function isScreenGone(error: unknown): boolean {
  return (
    isApiRequestError(error) && error.fromApi && error.status === 404 && error.code === 'not_found'
  );
}

/**
 * The delete may or may not have been carried out: an unknown outcome, except the API's own 429,
 * which its rate limiter answers before the route runs (R2-02). The rule of every write
 * (lib/writeFailure.ts).
 */
export const isDeleteUnconfirmed: (error: unknown) => boolean = isWriteUnconfirmed;

/**
 * Runs one delete; the API's 404 is the end the operator asked for, so it resolves as `gone`.
 * The API answers a route it lacks with the same 404 (an older API), so `read` asks for the
 * screen first: only when that is gone too is the screen gone (#7).
 */
export async function deleteScreen(
  remove: () => Promise<void>,
  read: () => Promise<unknown>,
): Promise<ScreenDeleteResult> {
  try {
    await remove();
    return 'deleted';
  } catch (error) {
    if (!isScreenGone(error)) throw error;
    try {
      await read();
    } catch (readError) {
      if (isScreenGone(readError)) return 'gone';
      throw readError;
    }
    throw error;
  }
}

/** The title when the answer to a delete was lost (SCR-11's wording). */
export const DELETE_UNCONFIRMED = 'The delete could not be confirmed';

/** The same, for one failure in a dialog that deleted several screens. */
export const SCREEN_DELETE_UNCONFIRMED_LINE = 'The server may or may not have deleted it.';

/** Says the list is read again after an unconfirmed delete. */
export const SCREENS_READ_AGAIN = 'The list is being read again; check it before you try again.';

/**
 * What the single delete's notice says after its answer was lost, beside WriteErrorNotice's own
 * "the change may or may not have been made": what is read again, and that deleting again
 * settles it (a screen already gone is answered as gone).
 */
export function screenDeleteReread(where: 'list' | 'page'): string {
  return `The ${where} is being read again; check it before you try again. Deleting again is safe: a screen that is gone already counts as deleted.`;
}

/**
 * Who loses access, for `paired` screens with a player out of `total`: "The player paired
 * with it loses", "The players paired with them lose", "The player paired with 1 of them loses".
 */
export function pairedPlayersLose(paired: number, total: number): string {
  const players = paired === 1 ? 'player' : 'players';
  const verb = paired === 1 ? 'loses' : 'lose';
  if (paired >= total) return `The ${players} paired with ${total === 1 ? 'it' : 'them'} ${verb}`;
  return `The ${players} paired with ${paired} of them ${verb}`;
}

/** "Delete this screen?", "Delete 3 screens?". */
export function deleteScreensQuestion(count: number): string {
  return count === 1 ? 'Delete this screen?' : `Delete ${count} screens?`;
}

/** The confirming button: "Delete screen", "Delete 3 screens". */
export function deleteScreensLabel(count: number): string {
  return count === 1 ? 'Delete screen' : `Delete ${count} screens`;
}

/**
 * "The screen was not deleted", "2 of 5 screens were not deleted". When a failure's outcome is
 * unknown (`unconfirmed`): "The delete could not be confirmed", "Not every delete could be
 * confirmed".
 */
export function deleteScreensFailureTitle(
  failedCount: number,
  total: number,
  unconfirmed = false,
): string {
  if (unconfirmed) return total <= 1 ? DELETE_UNCONFIRMED : 'Not every delete could be confirmed';
  return bulkFailureTitle(failedCount, total, 'screen', 'deleted');
}

/** What did happen in an attempt that also had failures, or null when nothing was deleted. */
export function screensDeletedNote(deletedCount: number): string | null {
  if (deletedCount <= 0) return null;
  return `${countOf(deletedCount, 'screen')} ${deletedCount === 1 ? 'was' : 'were'} deleted.`;
}

/**
 * The toast after every screen was deleted: "Lobby deleted", "3 screens deleted", and what
 * was already gone when some were.
 */
export function screensDeletedToast(
  results: readonly { readonly name: string; readonly result: ScreenDeleteResult }[],
): { readonly tone: 'success' | 'info'; readonly message: string } {
  const total = results.length;
  const gone = results.filter((entry) => entry.result === 'gone').length;
  const [only] = results;
  if (total === 1 && only !== undefined) {
    return gone === 1
      ? { tone: 'info', message: `${only.name} was already deleted` }
      : { tone: 'success', message: `${only.name} deleted` };
  }
  if (gone === 0) return { tone: 'success', message: `${countOf(total, 'screen')} deleted` };
  if (gone === total) {
    return { tone: 'info', message: `${countOf(total, 'screen')} were already deleted` };
  }
  return {
    tone: 'success',
    message: `${countOf(total, 'screen')} deleted; ${gone} of them already ${gone === 1 ? 'was' : 'were'}`,
  };
}
