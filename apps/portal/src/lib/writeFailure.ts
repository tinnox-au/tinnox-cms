/**
 * How a write that did not go through ended (SCR-11, adoption plan step 41a). Pure. A write
 * whose answer was lost may have been carried out: a network error, an unreadable answer and
 * any 5xx, the API's 500 `commit_outcome_unknown` among them (D9). Such a write is never
 * reported as refused, because the change may be on the server; WriteErrorNotice
 * (ui/WriteErrorNotice.tsx) says it "could not be confirmed" and the page reads the object
 * again. Everything else the server answered is a refusal: nothing was changed.
 */

import type { ReactNode } from 'react';
import { isApiRequestError, isOutcomeUnknown } from '../api/client.ts';

/**
 * Why a write did not go through. A component that shows it switches on `kind`, so every kind
 * reaches every form.
 * - `refused`: the server answered and changed nothing.
 * - `unconfirmed`: the answer was lost; the server may or may not have made the change.
 * - `stale`: a whole-document save (playlist, schedule, layout, app) named a version the server no
 *   longer holds, 409 `stale` (D24, adoption plan step 41c): the document was saved after the
 *   edit started, by someone else, from another tab, or by an earlier save of this person's whose
 *   answer was lost, and nothing was changed. The draft stays; every save of it is refused again
 *   until the current version is loaded, which discards it. A save of a screen's working hours
 *   names the hours it was edited from, and is refused the same way.
 */
export interface SaveFailure {
  readonly kind: 'refused' | 'unconfirmed' | 'stale';
  /** Whatever was thrown: an API error carries its code, details and request reference. */
  readonly error: unknown;
}

/**
 * The codes with which the API itself answers a write whose outcome it knows, although their
 * status is one `isOutcomeUnknown` reads as unknown: its rate limiter answers 429 before the route
 * runs (R2-02); a lock timeout or a deadlock is a definite rollback, 503 `service_unavailable` (D9); 503
 * `mail_not_configured` stored nothing; 503 `confirmation_not_sent` stored the address and sent
 * no mail (packages/contracts/src/errors.ts). The same status from anything but the API (a proxy's
 * page, read as `invalid_response`) stays unknown.
 */
const STATED_OUTCOMES: ReadonlySet<string> = new Set([
  'rate_limited',
  'service_unavailable',
  'mail_not_configured',
  'confirmation_not_sent',
]);

/**
 * The write may or may not have been carried out: an unknown outcome of a request
 * (`isOutcomeUnknown`: no answer, an unreadable one, a 5xx, 500 `commit_outcome_unknown` among
 * them), except an answer of the API that states the outcome (STATED_OUTCOMES). An error that is
 * not an API error was thrown by the portal itself, before any write was sent (a playlist found
 * full, a screen not created yet): nothing reached the server, so it is a refusal. Every request
 * error of the API client is an ApiRequestError, the lost ones included (`network_error`,
 * `invalid_response`).
 */
export function isWriteUnconfirmed(error: unknown): boolean {
  return (
    isApiRequestError(error) &&
    isOutcomeUnknown(error) &&
    !(error.fromApi && STATED_OUTCOMES.has(error.code))
  );
}

/**
 * The error of a refusal, for a hint beside it that depends on its code (a pairing code that has
 * expired); null for an unconfirmed failure, which no hint about a refusal fits.
 */
export function refusalOf(failure: SaveFailure | null): unknown {
  return failure?.kind === 'refused' ? failure.error : null;
}

/** The API's 409 `stale`: the document was saved since the version the write named (D24). */
export function isStale(error: unknown): boolean {
  return isApiRequestError(error) && error.fromApi && error.code === 'stale';
}

/** The failure of a write that threw `error`. */
export function writeFailureOf(error: unknown): SaveFailure {
  if (isWriteUnconfirmed(error)) return { kind: 'unconfirmed', error };
  return { kind: isStale(error) ? 'stale' : 'refused', error };
}

/** What a write's notice says (ui/WriteErrorNotice.tsx), in the words of its form or action. */
export interface WriteErrorWords {
  /** The title of a refusal: what did not happen. "The app was not created". */
  readonly refused: string;
  /**
   * The title when the answer was lost: what may or may not have happened. "The new app could
   * not be confirmed". The type holds the phrase, so no form can call a lost answer a failure.
   */
  readonly unconfirmed: `${string} could not be confirmed`;
  /**
   * After a lost answer: what was read again, and what to check before trying again. "The list
   * of apps is read again: look for the app there before you create it again." A function when
   * the words depend on how the answer was lost (the API's 500 `commit_outcome_unknown` says the
   * server sent no e-mail).
   */
  readonly reread: ReactNode | ((error: unknown) => ReactNode);
  /**
   * What a 409 `stale` says (D24): only the saves of a playlist, a schedule, a layout, an app's
   * content or a screen's working hours can get one. Without it, STALE_WORDS.
   */
  readonly stale?: StaleWords;
}

/** What the notice of a 409 `stale` says (ui/WriteErrorNotice.tsx). */
export interface StaleWords {
  /**
   * What happened: it was saved after the version the save named. Never who saved it: a save of
   * the person's own whose answer was lost is refused the same way (BEH-2).
   */
  readonly title: string;
  /** What that means for the person's changes, and what they can do. */
  readonly detail: ReactNode;
}

/** The words of a `stale` failure for a form that gives none of its own. */
export const STALE_WORDS: StaleWords = {
  title: 'This was saved after the version you are editing',
  detail: 'Nothing was changed. Load the page again to see what is saved now.',
};

/**
 * The words of an editor of a whole document (a playlist, schedule or layout; an app): a refusal
 * and a lost answer as `savedWords` words them, and what a 409 `stale` says, also to a save made
 * again after a lost one that went through after all (D24,
 * adoption plan step 41c; BEH-2 of the group E review). The draft is kept, and
 * the notice offers to load the current version (`onReload` of WriteErrorNotice), which discards
 * it after a confirmation; until then every save is refused, and the notice says so. There is no
 * merge: the person makes their changes again on the current version. Neither notice says who
 * saved the newer version: when a save's answer was lost and its re-read failed, the hook cannot
 * tell the person's own save from someone else's, and the next save is refused the same way.
 */
export function documentWords(
  refused: string,
  document: 'playlist' | 'schedule' | 'layout' | 'app',
): WriteErrorWords {
  return {
    refused,
    unconfirmed: 'The save could not be confirmed',
    reread: `The ${document} is being read again. If your changes still show as unsaved after that, save again.`,
    stale: {
      title: `This ${document} was saved after the version you are editing`,
      detail: `It was saved by someone else, from another tab or window, or by an earlier save of yours whose answer was lost. Your changes are still here, but they were not saved, and every save is refused until you load the current version. Loading it discards your unsaved changes, so note anything you want to keep first.`,
    },
  };
}

/**
 * The words of a form that edits something stored (an editor, a card, a tab): its `reread` reads
 * the object again and the draft stays. If the change was made, the draft now equals what is
 * stored and no longer shows as unsaved; if not, it is still there to save again.
 */
export function savedWords(refused: string, object: string): WriteErrorWords {
  return {
    refused,
    unconfirmed: 'The save could not be confirmed',
    // "Is being read": the read is started, and one that fails shows nothing (useReread, FE-6).
    // Saving again is safe for these forms: a PATCH sends only what the person changed (BEH-1).
    reread: `${object} is being read again. If your changes still show as unsaved after that, save again.`,
  };
}

/**
 * The words of a form that creates something: it cannot know whether the object now exists, so
 * its `reread` reads the list it creates into, the form stays as it was, and the notice says to
 * look there before creating it again (a second create would make a second one).
 */
export function createdWords(refused: string, object: string, where: string): WriteErrorWords {
  return {
    refused,
    unconfirmed: `The new ${object} could not be confirmed`,
    reread: `${where} is read again: look for the ${object} there before you create it again.`,
  };
}

/**
 * The words of "Duplicate" in a list's row menu, for the item called `name`. The list is read
 * again after a lost answer, and a second press would make a second copy.
 */
export function duplicatedWords(name: string): WriteErrorWords {
  return {
    refused: `“${name}” was not duplicated`,
    unconfirmed: `Duplicating “${name}” could not be confirmed`,
    reread:
      'The list is read again: look for the copy there before you duplicate it again, or there will be two.',
  };
}

/**
 * The words of a run that sets one value on several items (tags, a folder, an assignment), each
 * with its own request. After a lost answer the list is read again; trying again sets the same
 * value, so it changes nothing twice, and the dialog keeps its "Try again".
 */
export function bulkWords(refused: string, items: string): WriteErrorWords {
  return {
    refused,
    unconfirmed: 'Some changes could not be confirmed',
    reread: `The ${items} are read again. Trying again is safe: it sets the same value, so nothing changes twice.`,
  };
}

/**
 * The words of a delete. After a lost answer the page reads `where` again; deleting again is
 * harmless, since an object already gone is answered "not found". Most delete dialogs show that
 * 404 as a refusal ("The schedule was not deleted"), so the words say beforehand what it means
 * (FE-5 of the group E review).
 * Kept as residual RES-60 in docs/security/controls.json.
 */
export function deletedWords(refused: string, object: string, where: string): WriteErrorWords {
  return {
    refused,
    unconfirmed: 'The delete could not be confirmed',
    reread: `${where} is read again. Deleting again is safe: if the ${object} is gone already, that delete is refused as not found: the ${object} is gone, whether by your first delete or by someone else's.`,
  };
}

/** The `reread` of `words` for a failure whose error was `error`. */
export function rereadOf(words: WriteErrorWords, error: unknown): ReactNode {
  return typeof words.reread === 'function' ? words.reread(error) : words.reread;
}
