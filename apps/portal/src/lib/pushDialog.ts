/**
 * State of the "Push to screens" dialog (docs/portal-v2/stage-a.md, 3.9). Pure functions,
 * no DOM: grouping the push plan, the default selection, the idempotency key's life, merging
 * the answers of a push into the rows, and the words shown for each state.
 *
 * In code the object is a `display`, as in the API and the contracts; every string an
 * operator sees says "screen" (P2-03).
 */
import {
  ABSOLUTE,
  isPushPending,
  type PushContent,
  type PushIssue,
  type PushOutcome,
  type PushPlanRow,
  type PushResult,
  type PushState,
} from '@tinnox/contracts';
import {
  isParkedPlanRow,
  parkedHoldSentence,
  presentPushRow as presentSharedPushRow,
  presentPushState as presentSharedPushState,
} from './screenStatusPush.ts';
import { isApiRequestError, isOutcomeUnknown, isRoleRefusal } from '../api/client.ts';
import { planRowContent, type ContentRef } from './assignedContent.ts';
import { formatAge } from './format.ts';
import { matchesSearch } from './listView.ts';

/** Matches the tones of the kit's `StatusPill`. */
export type PushTone = 'ok' | 'warn' | 'danger' | 'neutral';

export interface PushPill {
  readonly label: string;
  readonly tone: PushTone;
}

// ---------------------------------------------------------------------------
// Identifiers

/** Identifiers compare without regard to letter case; the API answers in lower case. */
function idKey(id: string): string {
  return id.toLowerCase();
}

function idSet(ids: readonly string[]): ReadonlySet<string> {
  return new Set(ids.map(idKey));
}

// ---------------------------------------------------------------------------
// What a caller asked the dialog to start with

/** The rows the dialog lists: the whole plan, or the screens the caller limited it to. */
export function scopeRows(
  items: readonly PushPlanRow[],
  only: readonly string[] | undefined,
): readonly PushPlanRow[] {
  if (only === undefined) return items;
  const wanted = idSet(only);
  return items.filter((row) => wanted.has(idKey(row.display.id)));
}

/**
 * Rows whose screen name, playlist name, schedule name or layout name contains every word of
 * the query.
 */
export function searchRows(rows: readonly PushPlanRow[], query: string): readonly PushPlanRow[] {
  if (query.trim() === '') return rows;
  return rows.filter((row) =>
    matchesSearch(
      [row.display.name, row.playlist?.name, row.schedule?.name, row.layout?.name],
      query,
    ),
  );
}

// ---------------------------------------------------------------------------
// Groups

export const PUSH_GROUP_IDS = [
  'waiting',
  'blocked',
  'parked',
  'up_to_date',
  'nothing_assigned',
] as const;
export type PushGroupId = (typeof PUSH_GROUP_IDS)[number];

export function pushGroupOf(state: PushState): PushGroupId {
  switch (state) {
    case 'changes':
    case 'never_pushed':
      return 'waiting';
    case 'blocked':
      return 'blocked';
    case 'up_to_date':
      return 'up_to_date';
    case 'nothing_assigned':
      return 'nothing_assigned';
  }
}

/**
 * A row's group: its state's, except that a row blocked only because its screen is parked
 * (`isParkedPlanRow`) has a group of its own: fixing its content would not let it be pushed.
 */
export function pushGroupOfRow(row: Pick<PushPlanRow, 'state' | 'issues'>): PushGroupId {
  return isParkedPlanRow(row) ? 'parked' : pushGroupOf(row.state);
}

export interface PushGroup {
  readonly id: PushGroupId;
  readonly title: string;
  /** One sentence under the title: what a push does, or does not do, for these screens. */
  readonly note: string;
  /** Only screens with changes waiting can be ticked. */
  readonly selectable: boolean;
  readonly rows: readonly PushPlanRow[];
}

const GROUP_TEXT: {
  readonly [K in PushGroupId]: { readonly title: string; readonly note: string };
} = {
  waiting: {
    title: 'Changes waiting',
    note: 'The assigned content differs from what these screens were last given.',
  },
  blocked: {
    title: 'Blocked',
    note: 'The assigned content cannot be pushed as it is. Each screen keeps the version it has.',
  },
  parked: {
    title: 'Parked',
    // The hold sentence in place of "Each keeps playing what it has." (decision 22, point 1).
    note: `More screens are connected than licensed, and these were added last. ${parkedHoldSentence(false)}`,
  },
  up_to_date: {
    title: 'Up to date',
    note: 'The last push already matches the assigned content. There is nothing to push.',
  },
  nothing_assigned: {
    title: 'Nothing assigned',
    note: 'Assign a playlist, a schedule or a layout to a screen before pushing to it.',
  },
};

/**
 * The rows in their groups, in the fixed order of `PUSH_GROUP_IDS`. A group without rows is
 * left out. Inside a group the rows keep the order of the plan.
 */
export function groupRows(rows: readonly PushPlanRow[]): readonly PushGroup[] {
  const groups: PushGroup[] = [];
  for (const id of PUSH_GROUP_IDS) {
    const members = rows.filter((row) => pushGroupOfRow(row) === id);
    if (members.length === 0) continue;
    groups.push({ id, ...GROUP_TEXT[id], selectable: id === 'waiting', rows: members });
  }
  return groups;
}

/** "3 screens", "1 screen". */
export function screenCount(count: number): string {
  return count === 1 ? '1 screen' : `${count} screens`;
}

// ---------------------------------------------------------------------------
// Selection

export function isSelectable(row: PushPlanRow): boolean {
  return isPushPending(row.state);
}

export function selectableIds(rows: readonly PushPlanRow[]): readonly string[] {
  return rows.filter(isSelectable).map((row) => row.display.id);
}

/**
 * What is ticked when the dialog opens: every listed screen with changes waiting (never
 * pushed counts), or only those of them the caller named.
 */
export function defaultSelection(
  rows: readonly PushPlanRow[],
  preselect?: readonly string[],
): ReadonlySet<string> {
  const ids = selectableIds(rows);
  if (preselect === undefined) return new Set(ids);
  const wanted = idSet(preselect);
  return new Set(ids.filter((id) => wanted.has(idKey(id))));
}

/** What the screens of a push that was asked for outside the dialog were chosen for. */
export type AskedContent = Pick<ContentRef, 'kind' | 'id'>;

/** Said when a push that was asked for can no longer be made. */
export const PUSH_NOT_ALLOWED =
  'Nothing was pushed: your role or the organisation’s licence no longer allows it.';

/** What a screen has assigned, as one value to compare; empty for nothing. */
function contentKey(row: PushPlanRow): string {
  const now = planRowContent(row);
  return now === null ? '' : `${now.kind}:${idKey(now.id)}`;
}

/** The rows of a plan by lower-case display id. */
type RowsById = ReadonlyMap<string, PushPlanRow>;

/** The screen was given something else between two plans. */
function givenElse(before: PushPlanRow | undefined, now: PushPlanRow | undefined): boolean {
  return before !== undefined && now !== undefined && contentKey(before) !== contentKey(now);
}

/** The screens sent, by lower-case display id, with what is known of each (`sentAfter`). */
type SentRows = ReadonlyMap<string, PushPlanRow | undefined>;

/** What a row says of its screen's push, as one value to compare. */
function stateKey({ state, lastPushedAt, issues }: PushPlanRow): string {
  return JSON.stringify([state, lastPushedAt, issues]);
}

/**
 * What a push of `before` was for is not what the plan shows `now`: the screen was given something
 * else, or that push arrived, or ended, and the same content was changed or pushed again since.
 */
function overtaken(before: PushPlanRow | undefined, now: PushPlanRow | undefined): boolean {
  if (before === undefined || now === undefined) return false;
  if (givenElse(before, now)) return true;
  // Read after the push (`sentAfter`): any difference is from later.
  if (!isSelectable(before)) return stateKey(before) !== stateKey(now);
  return now.state !== 'up_to_date' && now.lastPushedAt !== before.lastPushedAt;
}

/**
 * `sent` once the plan shows `now`: without the screens `overtaken`. The others keep the row they
 * were sent on until a plan shows them up to date or blocked, and that row from then on: the time
 * of the push alone does not tell a change made after it was read.
 */
function sentAfter(sent: SentRows, now: RowsById): SentRows {
  const next = new Map<string, PushPlanRow | undefined>();
  for (const [id, before] of sent) {
    const row = now.get(id);
    if (overtaken(before, row)) continue;
    next.set(id, row === undefined || isSelectable(row) ? before : row);
  }
  return next;
}

/** Such a push: the playlist, schedule or layout, and the screens chosen for it. */
export interface AskedPush extends AskedContent {
  readonly chosen: readonly string[];
}

function hasContent(row: PushPlanRow, asked: AskedContent): boolean {
  const now = planRowContent(row);
  return now?.kind === asked.kind && idKey(now.id) === idKey(asked.id);
}

/**
 * The chosen screens the push may go to by itself: those that still have what they were chosen
 * for. One that someone else gave other content meanwhile would publish that.
 */
export function askedIds(rows: readonly PushPlanRow[], asked: AskedPush): readonly string[] {
  const wanted = idSet(asked.chosen);
  return selectableIds(rows.filter((row) => hasContent(row, asked))).filter((id) =>
    wanted.has(idKey(id)),
  );
}

/**
 * The chosen screens beside those `settled` that did not get what they were chosen for: blocked or
 * parked, given something else meanwhile, or gone from the plan. One that is up to date needed none.
 */
function leftOut(
  rows: readonly PushPlanRow[],
  { chosen, ...asked }: AskedPush,
  settled: readonly string[],
): readonly string[] {
  const upToDate = rows.filter((row) => hasContent(row, asked) && row.state === 'up_to_date');
  const reached = idSet([...settled, ...upToDate.map((row) => row.display.id)]);
  return chosen.filter((id) => !reached.has(idKey(id)));
}

/** Said of screens that were chosen and not sent; as they were then: they may be ready by now. */
export function leftOutLine(count: number): string {
  return `${was(count)} left out: ${count === 1 ? 'it was' : 'they were'} blocked, parked or no longer had what you pushed.`;
}

/**
 * What a push of `ids` now reports as left out (`PushAttempt.held`), for the push that goes out by
 * itself and for its retry: the screens above, but not one that was pushed before the retry, nor
 * one that the person unticked. Any other push is of what the person ticked, and owes the rest no
 * word: undefined.
 */
export function heldBy(
  state: PushDialogState,
  rows: readonly PushPlanRow[],
  asked: AskedPush,
  ids: readonly string[],
  byItself: boolean,
): readonly string[] | undefined {
  if (!byItself && (state.lastAttempt?.held === undefined || !isRetryOf(state, ids)))
    return undefined;
  const pushed = [...state.results.values()]
    .filter(({ outcome }) => outcome === 'published' || outcome === 'unchanged')
    .map(({ displayId }) => displayId);
  return leftOut(rows, asked, [...ids, ...pushed, ...state.unticked]);
}

/** What the dialog says when the push that was asked for has no screen to go to, else null. */
export function nothingSentNotice(
  rows: readonly PushPlanRow[],
  asked: AskedPush,
): PushIdleNotice | null {
  if (askedIds(rows, asked).length > 0) return null;
  const left = leftOut(rows, asked, []).length;
  return left === 0
    ? {
        tone: 'ok',
        title: 'Already up to date',
        text:
          asked.chosen.length === 1
            ? 'The screen was already given the latest version.'
            : 'The screens you chose were already given the latest version.',
      }
    : { tone: 'warn', title: 'Nothing was pushed', text: leftOutLine(left) };
}

/**
 * Drops ticks from screens that can no longer be pushed to (pushed meanwhile, blocked,
 * unassigned or deleted). Returns the same set when nothing had to go.
 */
export function pruneToSelectable(
  selected: ReadonlySet<string>,
  rows: readonly PushPlanRow[],
): ReadonlySet<string> {
  if (selected.size === 0) return selected;
  const allowed = new Set(selectableIds(rows));
  let changed = false;
  const next = new Set<string>();
  for (const id of selected) {
    if (allowed.has(id)) next.add(id);
    else changed = true;
  }
  return changed ? next : selected;
}

/** The ticked ids in the order of the rows, which is the order they are sent in. */
export function selectedInOrder(
  rows: readonly PushPlanRow[],
  selected: ReadonlySet<string>,
): readonly string[] {
  return selectableIds(rows).filter((id) => selected.has(id));
}

// ---------------------------------------------------------------------------
// Idempotency key

/**
 * A new key for one opening of the dialog. `crypto.randomUUID()` gives 36 URL-safe
 * characters, inside the 16 to 64 that `IdempotencyKeySchema` accepts.
 */
export function newPushKey(randomUUID: () => string): string {
  return randomUUID();
}

/**
 * How a failed push request ended.
 * - `unknown`: the server may have carried out some or all of it (no answer, a timeout, an
 *   unreadable answer, a server fault, throttling), or it said that it stopped part of the
 *   way through (409 `conflict`: screens pushed so far keep their new version, and a repeat
 *   with the same key carries on). The next attempt must send the same key.
 * - `refused`: the server clearly answered that it did nothing. The next attempt is a new
 *   intent with a new key. A 404 or 401 says so for one screen only, not for several.
 * - `role`: the member's role no longer allows pushing (403 `forbidden`). The role may have
 *   changed part of the way through: screens pushed before keep their new version. No retry.
 */
export type PushFailureKind = 'unknown' | 'refused' | 'role';

export function classifyPushFailure(error: unknown, screens = 1): PushFailureKind {
  if (isOutcomeUnknown(error)) return 'unknown';
  if (isRoleRefusal(error)) return 'role';
  if (!isApiRequestError(error)) return 'refused';
  if (error.status === 409 && error.code === 'conflict') return 'unknown';
  // A screen deleted, or a session ended, part of the way through (SCR-33 in
  // docs/security/controls.json): those before it may have been pushed.
  return screens > 1 && (error.status === 404 || error.status === 401) ? 'unknown' : 'refused';
}

/** How the request that ended `attempt` failed. */
export function attemptFailure(attempt: PushAttempt): PushFailureKind {
  return classifyPushFailure(attempt.failure, attempt.requestedIds.length - attempt.results.length);
}

/** The largest number of screens one request may carry; a larger push is sent in batches. */
export const PUSH_BATCH_SIZE = ABSOLUTE.maxPushDisplays;

/** What each of the screens has in the plan the person sees (`PushRequest.contents`). */
export function contentsOf(rows: RowsById, ids: readonly string[]): readonly PushContent[] {
  return ids.flatMap((displayId) => {
    const row = rows.get(idKey(displayId));
    const content = row === undefined ? null : planRowContent(row);
    return content === null ? [] : [{ displayId, kind: content.kind, id: content.id }];
  });
}

/** Splits the ids into batches of at most `size`, keeping their order. */
export function batchIds(
  ids: readonly string[],
  size: number = PUSH_BATCH_SIZE,
): readonly (readonly string[])[] {
  if (!Number.isInteger(size) || size < 1) throw new RangeError('batch size must be at least 1');
  const batches: string[][] = [];
  for (let start = 0; start < ids.length; start += size) {
    batches.push(ids.slice(start, start + size));
  }
  return batches;
}

/**
 * Settles as `promise` does, or rejects with `onTimeout()` when it has not settled after
 * `ms`. The work itself is not cancelled: a push that timed out may still be carried out,
 * which is why its outcome counts as unknown and the retry repeats the key.
 */
export function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  onTimeout: () => Error,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(onTimeout());
    }, ms);
  });
  return Promise.race([promise, limit]).finally(() => {
    clearTimeout(timer);
  });
}

// ---------------------------------------------------------------------------
// Dialog state

/** What one attempt (one press of the push button) came to. */
export interface PushAttempt {
  /** The screens that were ticked, in the order sent. */
  readonly requestedIds: readonly string[];
  /** What the API answered, per screen. Empty when the whole request failed. */
  readonly results: readonly PushResult[];
  /** The error that ended the attempt, or null when every batch was answered. */
  readonly failure: unknown;
  /** The Idempotency-Key the attempt sent (`keyForPush`). Left out, the state's key. */
  readonly key?: string;
  /** The screens that were asked for and not sent; undefined for a person's own push (`heldBy`). */
  readonly held?: readonly string[] | undefined;
  /** The plan it was sent on (`PushDialogState.rows`). */
  readonly rows?: RowsById;
}

export interface PushDialogState {
  /** The Idempotency-Key the next request carries. */
  readonly key: string;
  /** True once the default selection was made for this opening; later plans only prune it. */
  readonly seeded: boolean;
  readonly selected: ReadonlySet<string>;
  /** The screens the person unticked and did not tick again; not those a plan unticked. */
  readonly unticked: ReadonlySet<string>;
  /** The latest answer per screen in this opening, by lower-case display id. */
  readonly results: ReadonlyMap<string, PushResult>;
  /** The latest plan, to compare the next one with. */
  readonly rows: RowsById;
  /**
   * The screens sent in this opening, without those `overtaken` since: their answer, and the key
   * of their push, were for something else than what the plan shows now.
   */
  readonly sent: SentRows;
  /** The last finished attempt, for the summary. Null before the first. */
  readonly lastAttempt: PushAttempt | null;
  /**
   * True while the outcome of the last attempt is not known: the next attempt is a retry
   * and repeats the key, so no screen can be given two new versions.
   */
  readonly retry: boolean;
}

/** The state of a dialog that has just been opened. */
export function openDialogState(key: string): PushDialogState {
  return {
    key,
    seeded: false,
    selected: new Set(),
    unticked: new Set(),
    results: new Map(),
    rows: new Map(),
    sent: new Map(),
    lastAttempt: null,
    retry: false,
  };
}

/**
 * Applies a push plan that has just arrived. The first plan of an opening sets the default
 * selection; a later one only removes ticks, so a refresh never ticks a screen the operator did
 * not tick: from screens that can no longer be pushed to, and from those given something else
 * since the plan before. An answer that was `overtaken` goes too (`sent`).
 */
export function withPlan(
  state: PushDialogState,
  rows: readonly PushPlanRow[],
  preselect?: readonly string[],
): PushDialogState {
  const now = new Map(rows.map((row) => [idKey(row.display.id), row]));
  if (!state.seeded) {
    return { ...state, seeded: true, rows: now, selected: defaultSelection(rows, preselect) };
  }
  return {
    ...state,
    rows: now,
    selected: pruneToSelectable(
      state.selected,
      rows.filter((row) => !givenElse(state.rows.get(idKey(row.display.id)), row)),
    ),
    sent: sentAfter(state.sent, now),
  };
}

/** The person's ticks. */
export function withSelection(
  state: PushDialogState,
  selected: ReadonlySet<string>,
): PushDialogState {
  const before = [...state.unticked, ...state.selected];
  return { ...state, selected, unticked: new Set(before.filter((id) => !selected.has(id))) };
}

/** Adds the answers to the ones already held; a newer answer for a screen replaces the older. */
export function mergeResults(
  previous: ReadonlyMap<string, PushResult>,
  results: readonly PushResult[],
): ReadonlyMap<string, PushResult> {
  if (results.length === 0) return previous;
  const next = new Map(previous);
  for (const result of results) next.set(idKey(result.displayId), result);
  return next;
}

/** The only answers that can be about a screen the plan shows up to date, or blocked. */
const ANSWERS_BESIDE: Partial<Record<PushState, readonly PushOutcome[]>> = {
  up_to_date: ['published', 'unchanged'],
  blocked: ['rejected'],
};

/**
 * The answer for a screen, while the plan shows nothing newer (`overtaken`) and nothing that the
 * answer cannot be about (`ANSWERS_BESIDE`).
 */
export function resultFor(state: PushDialogState, displayId: string): PushResult | undefined {
  const id = idKey(displayId);
  const result = state.sent.has(id) ? state.results.get(id) : undefined;
  const shown = state.sent.get(id)?.state;
  const fitting = shown === undefined ? undefined : ANSWERS_BESIDE[shown];
  return result !== undefined && fitting?.includes(result.outcome) === false ? undefined : result;
}

/**
 * The state after an attempt.
 * - Every answered screen keeps its answer and loses its tick: it has been dealt with.
 * - Screens that were sent but not answered stay ticked, ready for the retry.
 * - The key is kept only while the outcome is unknown; any definite answer, success or
 *   refusal, ends the intent and the next attempt gets a new key.
 */
export function afterAttempt(
  state: PushDialogState,
  attempt: PushAttempt,
  newKey: () => string,
): PushDialogState {
  const answered = idSet(attempt.results.map((result) => result.displayId));
  const selected = new Set<string>();
  for (const id of state.selected) if (!answered.has(idKey(id))) selected.add(id);
  const retry = attempt.failure !== null && attemptFailure(attempt) === 'unknown';
  const requested = new Map(
    attempt.requestedIds.map((id) => [idKey(id), attempt.rows?.get(idKey(id))]),
  );
  // An earlier answer for a screen is not this push's, also when this one got none.
  const current = new Map([...state.results].filter(([id]) => !requested.has(id)));
  return {
    ...state,
    key: retry ? (attempt.key ?? state.key) : newKey(),
    selected,
    results: mergeResults(current, attempt.results),
    // A plan can arrive while the push is on its way.
    sent: sentAfter(new Map([...state.sent, ...requested]), state.rows),
    lastAttempt: attempt,
    retry,
  };
}

/**
 * The screens of the last attempt whose outcome is still unknown: sent, but not answered, and
 * not `overtaken` since. Empty unless the state is a retry.
 */
function unansweredOfLastAttempt(state: PushDialogState): ReadonlySet<string> {
  const attempt = state.lastAttempt;
  if (!state.retry || attempt === null) return new Set();
  const answered = idSet(attempt.results.map((result) => result.displayId));
  return idSet(
    attempt.requestedIds.filter((id) => !answered.has(idKey(id)) && state.sent.has(idKey(id))),
  );
}

/**
 * True when pushing `ids` now repeats the intent whose outcome is unknown: every screen is
 * one that attempt sent and got no answer for. Unticking some of them keeps it the same
 * intent, narrowed; ticking any other screen, or one `overtaken` since, makes it a new one: the
 * API would answer the old key with what it published before.
 */
export function isRetryOf(state: PushDialogState, ids: readonly string[]): boolean {
  if (ids.length === 0) return false;
  const unanswered = unansweredOfLastAttempt(state);
  return ids.every((id) => unanswered.has(idKey(id)));
}

/**
 * The Idempotency-Key for pushing `ids` now. A key is repeated only for the same intent
 * while its outcome is unknown (`isRetryOf`). Once the operator has ticked another screen
 * the push is a new intent and gets a new key: otherwise a screen the unknown attempt did
 * publish would be answered with that earlier publication, even if its playlist has changed
 * since, and shown as pushed. A new key cannot give a screen a second identical version:
 * the API answers `unchanged` for a screen that is already up to date.
 */
export function keyForPush(
  state: PushDialogState,
  ids: readonly string[],
  newKey: () => string,
): string {
  return state.retry && !isRetryOf(state, ids) ? newKey() : state.key;
}

// ---------------------------------------------------------------------------
// Summary of an attempt

export interface PushAttemptSummary {
  readonly requested: number;
  readonly published: number;
  readonly unchanged: number;
  /** Every rejected screen, whatever the reason. */
  readonly rejected: number;
  /**
   * The rejected screens whose issue is the organisation's licence (`licence_required`: it is in
   * try-out or locked; licence spec 6.3), not their content. Counted in `rejected` too.
   */
  readonly rejectedForLicence: number;
  /**
   * The rejected screens that are parked (`screen_parked`: more screens are in use than licensed,
   * and these were added last; docs/licence-parked-screens-design.md section 3.3), not their
   * content. Counted in `rejected` too, and not in `rejectedForLicence`.
   */
  readonly rejectedParked: number;
  readonly skipped: number;
  /** Given something else between the list the person saw and their turn in the push. */
  readonly reassigned: number;
  /** Their names: once the list is read again it shows what they were given, not that. */
  readonly reassignedNames: readonly string[];
  /** Screens that were sent and got no answer, because a request failed. */
  readonly unanswered: number;
}

/** A rejection for the organisation's licence: no fault of the screen's content. */
function rejectedForLicence(result: PushResult): boolean {
  return (
    result.outcome === 'rejected' &&
    result.issues.some((issue) => issue.code === 'licence_required')
  );
}

/** A rejection of a parked screen: no fault of its content either. */
function rejectedParked(result: PushResult): boolean {
  return (
    result.outcome === 'rejected' && result.issues.some((issue) => issue.code === 'screen_parked')
  );
}

/** The issue codes that are no fault of the content, which no change to it mends. */
const NOT_THE_CONTENT: ReadonlySet<string> = new Set(['licence_required', 'screen_parked']);

export function summariseAttempt(attempt: PushAttempt): PushAttemptSummary {
  const count = (outcome: PushOutcome) =>
    attempt.results.filter((result) => result.outcome === outcome).length;
  const answered = idSet(attempt.results.map((result) => result.displayId));
  return {
    requested: attempt.requestedIds.length,
    published: count('published'),
    unchanged: count('unchanged'),
    rejected: count('rejected'),
    rejectedForLicence: attempt.results.filter(rejectedForLicence).length,
    rejectedParked: attempt.results.filter(rejectedParked).length,
    skipped: count('skipped'),
    reassigned: count('reassigned'),
    reassignedNames: attempt.results.flatMap((result) => {
      const row = attempt.rows?.get(idKey(result.displayId));
      return result.outcome === 'reassigned' && row !== undefined ? [row.display.name] : [];
    }),
    unanswered: attempt.requestedIds.filter((id) => !answered.has(idKey(id))).length,
  };
}

export interface PushAttemptReport {
  readonly tone: 'ok' | 'warn' | 'danger' | 'info';
  readonly title: string;
  /** One sentence per kind of outcome that occurred, most important first. */
  readonly lines: readonly string[];
}

const NAME_LIST = new Intl.ListFormat('en-AU', { style: 'long', type: 'conjunction' });

/** " (Foyer, Lobby and 3 more)", at most five names; nothing when none is known. */
function naming(names: readonly string[]): string {
  if (names.length === 0) return '';
  const more = names.length > 5 ? [`${String(names.length - 5)} more`] : [];
  return ` (${NAME_LIST.format([...names.slice(0, 5), ...more])})`;
}

function was(count: number): string {
  return count === 1 ? '1 screen was' : `${count} screens were`;
}

/**
 * The summary shown above the rows after an attempt, or null when no screen was answered
 * for (the request error is then the whole story). It states what the API answered, and how many
 * screens were asked for but not sent (`PushAttempt.held`).
 */
export function reportAttempt(summary: PushAttemptSummary, held = 0): PushAttemptReport | null {
  const answered =
    summary.published + summary.unchanged + summary.rejected + summary.skipped + summary.reassigned;
  if (answered === 0) return null;

  const lines: string[] = [];
  if (summary.published > 0) {
    lines.push(
      summary.published === 1
        ? '1 screen was handed a new version. It changes when its player has downloaded and verified it.'
        : `${summary.published} screens were handed a new version. Each changes when its player has downloaded and verified it.`,
    );
  }
  // Worded by the issue: a rejection for the licence is no fault of the content.
  const keeps = (count: number) =>
    `${count === 1 ? 'It keeps' : 'They keep'} the version ${count === 1 ? 'it has' : 'they have'}.`;
  const forContent = summary.rejected - summary.rejectedForLicence - summary.rejectedParked;
  if (forContent > 0) {
    lines.push(
      `${was(forContent)} rejected: the assigned content cannot be pushed as it is. ${keeps(forContent)}`,
    );
  }
  if (summary.rejectedForLicence > 0) {
    lines.push(
      `${was(summary.rejectedForLicence)} rejected: the organisation has no active licence, so nothing can be pushed. ${keeps(summary.rejectedForLicence)}`,
    );
  }
  // The hold sentence in place of "It keeps the version it has." (decision 22, point 1).
  if (summary.rejectedParked > 0) {
    lines.push(
      `${was(summary.rejectedParked)} not pushed: ${summary.rejectedParked === 1 ? 'it is' : 'they are'} parked, because more screens are connected than licensed. ${parkedHoldSentence(summary.rejectedParked === 1)}`,
    );
  }
  if (summary.unanswered > 0) {
    lines.push(`${was(summary.unanswered)} not answered for.`);
  }
  if (summary.unchanged > 0) {
    lines.push(`${was(summary.unchanged)} already up to date, so nothing new was made.`);
  }
  if (summary.skipped > 0) {
    lines.push(`${was(summary.skipped)} skipped: nothing is assigned.`);
  }
  if (summary.reassigned > 0) {
    lines.push(
      `${was(summary.reassigned)} left out: ${summary.reassigned === 1 ? 'it' : 'they'} had been given something else${naming(summary.reassignedNames)}.`,
    );
  }
  if (held > 0) {
    lines.push(leftOutLine(held));
  }

  const asked = summary.requested + held;
  const complete = summary.published === asked;
  if (complete) {
    return { tone: 'ok', title: `Pushed to ${screenCount(summary.published)}`, lines };
  }
  if (summary.published > 0) {
    return {
      tone: 'warn',
      title: `Pushed to ${summary.published} of ${screenCount(asked)}`,
      lines,
    };
  }
  // Never "no screen": one that was not answered for may have been given it.
  if (summary.unanswered > 0) {
    return { tone: 'danger', title: 'Not every screen was answered for', lines };
  }
  if (summary.rejected > 0) {
    return { tone: 'danger', title: 'No screen was given a new version', lines };
  }
  if (held + summary.reassigned > 0) return { tone: 'warn', title: 'Nothing was pushed', lines };
  return { tone: 'info', title: 'Nothing needed pushing', lines };
}

// ---------------------------------------------------------------------------
// Words

/**
 * The pill for a push state: the shared wording of `lib/screenStatusPush.ts`, so the dialog,
 * the screens list, the playlist editor and the screen page say the same thing.
 */
export function presentPushState(state: PushState): PushPill {
  const { label, tone } = presentSharedPushState(state);
  return { label, tone };
}

const OUTCOME_PILL: { readonly [K in PushOutcome]: PushPill } = {
  published: { label: 'Pushed', tone: 'ok' },
  unchanged: { label: 'Already up to date', tone: 'neutral' },
  rejected: { label: 'Rejected', tone: 'danger' },
  skipped: { label: 'Skipped', tone: 'neutral' },
  reassigned: { label: 'Left out', tone: 'warn' },
};

export function presentPushOutcome(outcome: PushOutcome): PushPill {
  return OUTCOME_PILL[outcome];
}

export interface PushRowView {
  readonly pill: PushPill;
  /** True when the pill reports the answer of a push made in this opening of the dialog. */
  readonly answered: boolean;
  /** Why it cannot be pushed: from the plan, or from the answer when rejected and not blocked. */
  readonly issues: readonly PushIssue[];
  /**
   * The row offers to open its content: one of its issues is the content's to fix. Not for a
   * rejection by the organisation's licence alone (`licence_required`, licence spec 6.3), which
   * no change to the content mends and which read-only refuses anyway, nor for a parked screen
   * (`screen_parked`, docs/licence-parked-screens-design.md section 3.3).
   */
  readonly openContent: boolean;
}

/** What a row shows: the answer of this opening's push when there is one, else its state. */
export function presentRow(row: PushPlanRow, result: PushResult | undefined): PushRowView {
  const view = (pill: PushPill, answered: boolean, issues: readonly PushIssue[]): PushRowView => ({
    pill,
    answered,
    issues,
    openContent: issues.some((issue) => !NOT_THE_CONTENT.has(issue.code)),
  });
  if (result === undefined) {
    const { label, tone } = presentSharedPushRow(row);
    return view({ label, tone }, false, row.issues);
  }
  return view(
    presentPushOutcome(result.outcome),
    true,
    // The reason of now, where the plan has one: it can differ from the one it was rejected for.
    result.outcome === 'rejected' && row.state !== 'blocked' ? result.issues : row.issues,
  );
}

export interface PushIdleNotice {
  readonly tone: 'ok' | 'warn' | 'info';
  readonly title: string;
  readonly text: string;
}

/**
 * What the dialog says when no listed screen has changes waiting, or null when at least
 * one has (or when there are no rows at all, which has its own empty state).
 */
export function nothingWaitingNotice(rows: readonly PushPlanRow[]): PushIdleNotice | null {
  if (rows.length === 0 || rows.some(isSelectable)) return null;
  const parked = rows.filter(isParkedPlanRow).length;
  const blocked = rows.filter((row) => row.state === 'blocked').length - parked;
  if (blocked > 0 || parked > 0) {
    const says: string[] = [];
    if (blocked > 0) {
      says.push(
        `${blocked === 1 ? '1 screen is' : `${blocked} screens are`} blocked. Fix the assigned content, then push.`,
      );
    }
    // The hold sentence in place of "It keeps playing what it has." (decision 22, point 1).
    if (parked > 0) {
      says.push(
        `${parked === 1 ? '1 screen is' : `${parked} screens are`} parked, because more screens are connected than licensed. ${parkedHoldSentence(parked === 1)}`,
      );
    }
    return { tone: 'warn', title: 'Nothing can be pushed right now', text: says.join(' ') };
  }
  if (rows.some((row) => row.state === 'up_to_date')) {
    return {
      tone: 'ok',
      title: 'No changes waiting',
      text: 'Every screen with content assigned was already given its latest version.',
    };
  }
  return {
    tone: 'info',
    title: 'No changes waiting',
    text: `${rows.length === 1 ? 'This screen has nothing' : 'No screen listed here has content'} assigned yet. Assign a playlist, a schedule or a layout to ${rows.length === 1 ? 'it' : 'a screen'}, then push.`,
  };
}

/** "Last pushed 3 hours ago", or null for a screen that was never pushed to. */
export function lastPushedLabel(row: PushPlanRow, nowMs: number): string | null {
  if (row.lastPushedAt === null) return null;
  const then = Date.parse(row.lastPushedAt);
  if (Number.isNaN(then)) return null;
  return `Last pushed ${formatAge((nowMs - then) / 1000)}`;
}

/** The primary button: "Push to 3 screens"; after an attempt of unknown outcome, a retry. */
export function pushButtonLabel(count: number, retry: boolean): string {
  if (count === 0) return 'Push to screens';
  return `${retry ? 'Retry push' : 'Push'} to ${screenCount(count)}`;
}

/** Why the primary button does nothing, or null when it can be pressed. */
export function pushBlockedReason(selectableCount: number, selectedCount: number): string | null {
  if (selectedCount > 0) return null;
  return selectableCount === 0
    ? 'No screen has changes waiting.'
    : 'Tick at least one screen to push to.';
}
