import {
  isPushPending,
  type ApiErrorDetail,
  type DisplayDto,
  type PushPlanResponse,
  type PushPlanRow,
  type PushState,
} from '@tinnox/contracts';
import { isApiRequestError } from '../api/client.ts';
import {
  anyHasOtherContent,
  assignedContent,
  CONTENT_KIND_LABEL,
  CONTENT_REPLACED_NOTE,
  PLAYER_NOTE,
  planRowContent,
  sameContent,
  type ContentKind,
  type ContentRef,
} from './assignedContent.ts';
import { rowsWithContent } from './playlistEditor.ts';
import { isParkedPlanRow, pushIssueText } from './screenStatusPush.ts';
import { bulkFailureTitle, countOf, type BulkFailure, type BulkOutcome } from './bulkOutcome.ts';

/**
 * Wording for what the actions of the playlists list did: delete (one or many), "Push this
 * playlist", duplicate. Pure functions, no DOM. Every result is reported per item, with the
 * server's message and its error code as text. "Push this playlist" is the layouts' too: its
 * words take the kind.
 *
 * In code the object is a `display`, as in the API and the contracts; every string an
 * operator sees says "screen" (P2-03).
 */

/**
 * The API names the object `display` in its messages as well. An operator reads "screen",
 * so a message is put into the portal's word before it is shown. The error code is never
 * changed.
 */
export function screenWording(text: string): string {
  return text.replace(
    /\b(d|D)isplay(s?)\b/g,
    (_match, first: string, plural: string) => `${first === 'D' ? 'S' : 's'}creen${plural}`,
  );
}

export interface FailureText {
  /** What went wrong, in a sentence. */
  readonly message: string;
  /** The API error code, or null when the failure did not come from the API client. */
  readonly code: string | null;
}

/** The message and the error code of whatever a request threw. */
export function failureText(error: unknown): FailureText {
  if (isApiRequestError(error)) return { message: screenWording(error.message), code: error.code };
  return {
    message: error instanceof Error ? error.message : 'An unexpected error occurred.',
    code: null,
  };
}

const nameList = new Intl.ListFormat('en-AU', { style: 'long', type: 'conjunction' });

export interface DeleteFailureText extends FailureText {
  /** What to do about it, when the portal knows; else null. */
  readonly hint: string | null;
  /** True when the server refused because a screen has the playlist assigned or a schedule or a layout uses it. */
  readonly inUse: boolean;
  /**
   * What that refusal names: the schedules or the layouts that use the playlist, else the
   * screens that have it assigned (also when it names nothing). Null when not refused as in use.
   */
  readonly refusedBy: 'display' | 'schedule' | 'layout' | null;
}

/**
 * The names an in-use refusal lists in its details: the screens (`display`) that have the
 * object assigned, or the schedules (`schedule`) or layouts (`layout`) that use it. The
 * server names up to five.
 */
export function refusalNames(
  details: readonly ApiErrorDetail[],
  path: 'display' | 'schedule' | 'layout',
): string[] {
  return details
    .filter((detail) => detail.path === path && detail.message.trim() !== '')
    .map((detail) => detail.message);
}

/**
 * The line under the names of an in-use refusal when the count last shown is larger: "and 7 more".
 * Null when every one is named, and when none is.
 */
export function moreNamesLine(named: number, count: number): string | null {
  return named > 0 && count > named ? `and ${String(count - named)} more` : null;
}

/**
 * Why a playlist was not deleted. The `playlist_in_use` refusal names up to five of the
 * schedules or the layouts that use the playlist, or of the screens that have it assigned
 * (in `details`); `assignedDisplayCount` is the count the list last showed, used only to say
 * that there are more screens than the server named.
 */
export function deleteFailureText(error: unknown, assignedDisplayCount: number): DeleteFailureText {
  if (!isApiRequestError(error) || !isInUseRefusal(error)) {
    return { ...failureText(error), hint: null, inUse: false, refusedBy: null };
  }
  for (const kind of ['schedule', 'layout'] as const) {
    const names = refusalNames(error.details, kind);
    if (names.length === 0) continue;
    const several = names.length > 1;
    return {
      message: `Used by the ${kind}${several ? 's' : ''} ${nameList.format(names)}.`,
      code: error.code,
      hint: `Choose another playlist in ${several ? `those ${kind}s` : `that ${kind}`}, then delete the playlist.`,
      inUse: true,
      refusedBy: kind,
    };
  }
  const screens = refusalNames(error.details, 'display');
  if (screens.length === 0) {
    // No names: the refusal of a delete that raced an assignment, which may be any kind.
    return {
      message: 'A screen has this playlist assigned, or a schedule or a layout uses it.',
      code: error.code,
      hint: 'Assign other content to the screen, or choose another playlist in the schedule or layout, then delete the playlist.',
      inUse: true,
      refusedBy: 'display',
    };
  }
  const more = Math.max(0, assignedDisplayCount - screens.length);
  const several = screens.length + more > 1;
  return {
    message: `Assigned to ${nameList.format(more > 0 ? [...screens, `${more} more`] : screens)}.`,
    code: error.code,
    hint: `Assign other content to ${several ? 'those screens' : 'that screen'}, then delete the playlist.`,
    inUse: true,
    refusedBy: 'display',
  };
}

/** True when the server refused a delete because a screen has the playlist assigned or a schedule or a layout uses it. */
export function isInUseRefusal(error: unknown): boolean {
  return isApiRequestError(error) && error.code === 'playlist_in_use';
}

/**
 * The failed deletes that "Try again" repeats: every one but a `playlist_in_use` refusal,
 * which can only be refused again until the screens are given other content or the schedules
 * and layouts another playlist. An empty list means "Try again" is not offered.
 */
export function deleteRetryItems<T>(failed: readonly BulkFailure<T>[]): T[] {
  return failed.filter((failure) => !isInUseRefusal(failure.error)).map((f) => f.item);
}

/**
 * The outcome after "Try again" repeated `deleteRetryItems(earlier.failed)`: what was
 * deleted in either attempt, the in-use refusals of the earlier attempt (not repeated, so
 * they still stand), and the failures of the retry, in the order of the earlier list.
 */
export function mergeDeleteRetry<T, R>(
  earlier: BulkOutcome<T, R>,
  retry: BulkOutcome<T, R>,
): BulkOutcome<T, R> {
  const failed = earlier.failed.flatMap((failure) => {
    if (isInUseRefusal(failure.error)) return [failure];
    return retry.failed.filter((again) => again.item === failure.item);
  });
  return { done: [...earlier.done, ...retry.done], failed };
}

/** "Delete this playlist?", "Delete 3 playlists?". */
export function deleteQuestion(count: number): string {
  return count === 1 ? 'Delete this playlist?' : `Delete ${count} playlists?`;
}

/** The confirming button: "Delete playlist", "Delete 3 playlists". */
export function deleteConfirmLabel(count: number): string {
  return count === 1 ? 'Delete playlist' : `Delete ${count} playlists`;
}

/** After an attempt in which something failed: "The playlist was not deleted", "2 of 5 playlists were not deleted". */
export function deleteFailureTitle(failedCount: number, total: number): string {
  return bulkFailureTitle(failedCount, total, 'playlist', 'deleted');
}

/** What did happen in an attempt that also had failures, or null when nothing was deleted. */
export function deletedNote(deletedCount: number): string | null {
  if (deletedCount <= 0) return null;
  return `${countOf(deletedCount, 'playlist')} ${deletedCount === 1 ? 'was' : 'were'} deleted.`;
}

/** The toast after a delete that fully succeeded. */
export function deletedToast(names: readonly string[]): string {
  const [only] = names;
  return names.length === 1 && only !== undefined
    ? `“${only}” was deleted`
    : `${countOf(names.length, 'playlist')} deleted`;
}

/** The toast after a duplicate of a playlist or a layout: the copy's name is the server's ("Copy of X"). */
export function duplicatedToast(copyName: string): string {
  return `Duplicated as “${copyName}”`;
}

/** The primary button of the screen picker: "Assign to screens", "Assign to 1 screen", "Assign to 3 screens". */
export function assignConfirmLabel(chosenCount: number): string {
  return chosenCount <= 0 ? 'Assign to screens' : `Assign to ${countOf(chosenCount, 'screen')}`;
}

type Assigned = Pick<DisplayDto, 'assignedPlaylist' | 'assignedSchedule' | 'assignedLayout'>;

/** What every such picker adds: the content of another kind it replaces, and the players it needs. */
function withReplaced(first: string, kind: ContentKind, chosen: readonly Assigned[]): string {
  return [
    first,
    ...(anyHasOtherContent(chosen, kind) ? [CONTENT_REPLACED_NOTE[kind]] : []),
    ...(kind === 'playlist' ? [] : [PLAYER_NOTE[kind]]),
  ].join(' ');
}

/** After the name in the screen picker: what assigning it does to the screens chosen now. */
export function assignNote(kind: ContentKind, chosen: readonly Assigned[]): string {
  return withReplaced(
    `replaces the ${kind} that each chosen screen has now. Nothing changes on a screen until you push.`,
    kind,
    chosen,
  );
}

// ---------------------------------------------------------------------------
// "Push this playlist" (CMS-268): choosing the screens assigns and pushes in one press

/** The one button, and the row menu's item, that put a playlist, a schedule or a layout on screens. */
export function pushThisLabel(kind: ContentKind, pushes: boolean): string {
  return pushes ? `Push this ${kind}` : 'Assign to screens';
}

/** Under that picker's title: what the press does to the screens ticked now. */
export function pushThisNote(kind: ContentKind, chosen: readonly Assigned[]): string {
  return withReplaced(
    `Each screen you tick gets this ${kind} in place of what it has now. A screen changes when its player has downloaded and verified it.`,
    kind,
    chosen,
  );
}

/**
 * What that picker says of a screen that has the content already, from its row of the push plan:
 * undefined when the plan could not be read, or does not name the content yet. `held` when a push
 * would do nothing, so the screen cannot be ticked.
 */
export function alreadyHasNote(
  kind: ContentKind,
  row: PushPlanRow | undefined,
): { readonly note: string; readonly held: boolean } {
  const has = `Has this ${kind}`;
  if (row === undefined) return { note: has, held: false };
  if (isParkedPlanRow(row)) {
    return { note: `${has}. Parked: nothing new can be pushed to it`, held: true };
  }
  switch (row.state) {
    case 'changes':
      return { note: `${has}, changes waiting`, held: false };
    case 'never_pushed':
      return { note: `${has}, not pushed yet`, held: false };
    case 'up_to_date':
      return { note: 'Already up to date', held: true };
    case 'blocked': {
      const [issue] = row.issues;
      return {
        note: `${has}. Blocked${issue === undefined ? '' : `: ${pushIssueText(issue)}`}`,
        held: true,
      };
    }
    case 'nothing_assigned':
      return { note: has, held: false };
  }
}

/**
 * The screens that start ticked there: those that have the content and wait for its latest
 * changes, and the only screen of an organisation that has one, unless it has content of another
 * kind: replacing a schedule, say, takes a tick of the person's own. None while the plan is not
 * known, and none that `displays`, the list the person sees, shows with something else: the two
 * are read apart, so one can be older.
 */
export function startTicked(
  plan: PushPlanResponse | null,
  content: Pick<ContentRef, 'kind' | 'id'>,
  displays: readonly (Assigned & { readonly id: string })[],
): readonly string[] {
  if (plan === null) return [];
  const listed = new Map(displays.map((display) => [display.id, assignedContent(display)]));
  const agrees = (row: PushPlanRow) => {
    const now = listed.get(row.display.id);
    return now !== undefined && sameContent(now, planRowContent(row));
  };
  const [only] = plan.items;
  if (only !== undefined && plan.items.length === 1 && displays.length === 1) {
    const now = planRowContent(only);
    const replaces = now !== null && now.kind !== content.kind;
    return replaces || isParkedPlanRow(only) || !agrees(only) ? [] : [only.display.id];
  }
  return rowsWithContent(plan, content)
    .filter((row) => isPushPending(row.state) && agrees(row))
    .map((row) => row.display.id);
}

/** Why a screen cannot be chosen in that picker: it has the content already. Else null. */
export function alreadyAssigned(
  display: Assigned,
  content: { readonly kind: ContentKind; readonly id: string },
): string | null {
  const now = assignedContent(display);
  return now?.kind === content.kind && now.id === content.id
    ? `Already has this ${content.kind}`
    : null;
}

/**
 * The title of the result of assigning content to screens: how many were assigned, and how many
 * were not. Those that had it already are in neither.
 */
export function assignResultTitle(
  kind: ContentKind,
  doneCount: number,
  failedCount: number,
  /** The answer for one of the failed was lost: it may have it (SCR-11). */
  unsure = false,
): string {
  const total = doneCount + failedCount;
  if (unsure) return 'Some changes could not be confirmed';
  if (total === 0) return 'Nothing was pushed';
  if (failedCount === 0) return `${CONTENT_KIND_LABEL[kind]} assigned`;
  if (doneCount === 0) {
    return total === 1
      ? `The ${kind} was not assigned`
      : `The ${kind} was not assigned to any of the ${total} screens`;
  }
  return `Assigned to ${doneCount} of ${countOf(total, 'screen')}`;
}

/**
 * Under that title: what was done, and how many of the chosen screens had it already, for they are
 * listed too. Null when nothing was assigned.
 */
export function assignResultNote(name: string, count: number, hadIt: number): string | null {
  if (count === 0) return null;
  const others = hadIt === 0 ? '' : ` ${countOf(hadIt, 'other screen')} had it already.`;
  return `“${name}” was assigned to ${countOf(count, 'screen')}.${others} Nothing changes on a screen until you push.`;
}

export interface AssignPushView {
  /**
   * True once the push plan shows the new assignment for every screen that was assigned.
   * Until then the plan on hand is older than the assignment and says nothing about it.
   */
  readonly known: boolean;
  /** The push state of each screen the plan has caught up on. */
  readonly stateById: ReadonlyMap<string, PushState>;
  /** Of those, the screens blocked only because they are parked (`isParkedPlanRow`). */
  readonly parkedIds: ReadonlySet<string>;
  /** The screens with changes waiting, in the order they were assigned. */
  readonly waitingIds: readonly string[];
}

/**
 * Reads the push plan for the screens that content was just assigned to. A row counts
 * only when it already names that content, assigned directly: a plan read before the assignment
 * would otherwise be taken for the state after it. The row of a screen with a schedule or a
 * layout carries the default or the main zone's playlist, so a stale row of a schedule or a
 * layout that uses this playlist does not count either.
 */
export function assignPushView(
  assignedDisplayIds: readonly string[],
  plan: PushPlanResponse | null,
  assigned: Pick<ContentRef, 'kind' | 'id'>,
): AssignPushView {
  const stateById = new Map<string, PushState>();
  const parkedIds = new Set<string>();
  if (plan !== null) {
    const wanted = new Set(assignedDisplayIds);
    for (const row of plan.items) {
      const content = planRowContent(row);
      if (
        wanted.has(row.display.id) &&
        content?.kind === assigned.kind &&
        content.id === assigned.id
      ) {
        stateById.set(row.display.id, row.state);
        if (isParkedPlanRow(row)) parkedIds.add(row.display.id);
      }
    }
  }
  const waitingIds = assignedDisplayIds.filter((id) => {
    const state = stateById.get(id);
    return state !== undefined && isPushPending(state);
  });
  return {
    known: assignedDisplayIds.every((id) => stateById.has(id)),
    stateById,
    parkedIds,
    waitingIds,
  };
}

/**
 * Whether "Push now" is offered after an assignment: when a screen has changes waiting, or
 * while the plan has not caught up (the push dialog reads a fresh plan when it opens).
 */
export function canPushAfterAssign(assignedCount: number, view: AssignPushView): boolean {
  if (assignedCount <= 0) return false;
  return !view.known || view.waitingIds.length > 0;
}
