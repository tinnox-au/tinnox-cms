import {
  ABSOLUTE,
  IdempotencyKeySchema,
  PUSH_OUTCOMES,
  PUSH_STATES,
  PushPlanResponseSchema,
  PushResultSchema,
  isPushPending,
  type PushPlanRow,
  type PushResult,
  type PushState,
} from '@tinnox/contracts';
import { describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '../api/client.ts';
import {
  PUSH_BATCH_SIZE,
  PUSH_GROUP_IDS,
  afterAttempt,
  askedIds,
  batchIds,
  attemptFailure,
  classifyPushFailure,
  contentsOf,
  defaultSelection,
  groupRows,
  heldBy,
  isRetryOf,
  isSelectable,
  keyForPush,
  lastPushedLabel,
  mergeResults,
  newPushKey,
  nothingSentNotice,
  nothingWaitingNotice,
  openDialogState,
  presentPushOutcome,
  presentPushState,
  presentRow,
  pruneToSelectable,
  pushBlockedReason,
  pushButtonLabel,
  pushGroupOf,
  pushGroupOfRow,
  reportAttempt,
  resultFor,
  scopeRows,
  screenCount,
  searchRows,
  selectableIds,
  selectedInOrder,
  summariseAttempt,
  withPlan,
  withSelection,
  withTimeout,
  type PushAttempt,
} from './pushDialog.ts';

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PLAYLIST = '11111111-1111-4111-8111-111111111111';
const PUBLICATION = '22222222-2222-4222-8222-222222222222';
const PUSHED_AT = '2026-11-15T01:00:00.000Z';

const ISSUE = {
  path: 'playlist',
  message: 'The playlist has no items. Add at least one image or video.',
  code: 'playlist_empty',
} as const;

const PARKED_ISSUE = {
  path: 'playlist',
  message: 'This screen is parked.',
  code: 'screen_parked',
} as const;

function row(n: number, state: PushState, name = `Screen ${n}`): PushPlanRow {
  return {
    display: { id: id(n), name },
    playlist: state === 'nothing_assigned' ? null : { id: PLAYLIST, name: 'Foyer loop' },
    schedule: null,
    layout: null,
    state,
    issues: state === 'blocked' ? [ISSUE] : [],
    lastPushedAt: state === 'changes' || state === 'up_to_date' ? PUSHED_AT : null,
  };
}

function result(n: number, outcome: PushResult['outcome']): PushResult {
  return {
    displayId: id(n),
    outcome,
    publicationId: outcome === 'published' || outcome === 'unchanged' ? PUBLICATION : null,
    issues: outcome === 'rejected' ? [ISSUE] : [],
  };
}

/** One row of every state: 1 changes, 2 never pushed, 3 up to date, 4 blocked, 5 unassigned. */
const PLAN: readonly PushPlanRow[] = [
  row(1, 'changes'),
  row(2, 'never_pushed'),
  row(3, 'up_to_date'),
  row(4, 'blocked'),
  row(5, 'nothing_assigned'),
];

function apiError(status: number, code: ApiRequestError['code'], fromApi = true): ApiRequestError {
  return new ApiRequestError({ status, code, message: 'x', fromApi });
}

const sorted = (set: ReadonlySet<string>): string[] => [...set].sort();

let keyCounter = 0;
const nextKey = (): string => {
  keyCounter += 1;
  return `key-${String(keyCounter).padStart(16, '0')}`;
};

describe('the fixtures', () => {
  it('are rows and results the API could send', () => {
    expect(PushPlanResponseSchema.safeParse({ items: PLAN, pendingCount: 2 }).success).toBe(true);
    for (const outcome of PUSH_OUTCOMES) {
      expect(PushResultSchema.safeParse(result(1, outcome)).success).toBe(true);
    }
  });
});

describe('scope and search', () => {
  it('lists the whole plan unless the caller limits it', () => {
    expect(scopeRows(PLAN, undefined)).toBe(PLAN);
    expect(scopeRows(PLAN, [id(3), id(1)]).map((r) => r.display.id)).toEqual([id(1), id(3)]);
  });

  it('compares ids without regard to letter case and ignores unknown ids', () => {
    const upper = 'ABCDEF00-0000-4000-8000-000000000001';
    const plan = [{ ...row(1, 'changes'), display: { id: upper.toLowerCase(), name: 'A' } }];
    expect(scopeRows(plan, [upper])).toHaveLength(1);
    expect(scopeRows(PLAN, [id(99)])).toEqual([]);
    expect(scopeRows(PLAN, [])).toEqual([]);
  });

  it('searches the screen name and the playlist name', () => {
    const plan = [
      row(1, 'changes', 'Foyer north'),
      row(2, 'changes', 'Lift lobby'),
      row(3, 'nothing_assigned', 'Loop room'),
    ];
    expect(searchRows(plan, '')).toBe(plan);
    expect(searchRows(plan, '   ')).toBe(plan);
    expect(searchRows(plan, 'lift').map((r) => r.display.name)).toEqual(['Lift lobby']);
    // "Foyer loop" is the playlist of the first two; the third has no playlist but is named Loop.
    expect(searchRows(plan, 'LOOP')).toHaveLength(3);
    expect(searchRows(plan, 'foyer north')).toHaveLength(1);
    expect(searchRows(plan, 'nowhere')).toEqual([]);
  });

  it('finds a screen by the name of its schedule', () => {
    const scheduled: PushPlanRow = {
      ...row(4, 'changes', 'Canteen'),
      schedule: { id: id(600), name: 'Opening hours' },
    };
    const plan = [row(1, 'changes', 'Foyer north'), scheduled];
    expect(searchRows(plan, 'opening').map((r) => r.display.name)).toEqual(['Canteen']);
    // The default playlist of the schedule still matches, as the playlist of any row does.
    expect(searchRows(plan, 'foyer loop')).toHaveLength(2);
  });

  it('finds a screen by the name of its layout', () => {
    const laidOut: PushPlanRow = {
      ...row(5, 'changes', 'Canteen'),
      layout: { id: id(700), name: 'Menu band' },
    };
    const plan = [row(1, 'changes', 'Foyer north'), laidOut];
    expect(searchRows(plan, 'menu band').map((r) => r.display.name)).toEqual(['Canteen']);
  });
});

describe('groups', () => {
  it('puts every state in exactly one group', () => {
    expect(pushGroupOf('changes')).toBe('waiting');
    expect(pushGroupOf('never_pushed')).toBe('waiting');
    expect(pushGroupOf('blocked')).toBe('blocked');
    expect(pushGroupOf('up_to_date')).toBe('up_to_date');
    expect(pushGroupOf('nothing_assigned')).toBe('nothing_assigned');
    for (const state of PUSH_STATES) expect(PUSH_GROUP_IDS).toContain(pushGroupOf(state));
  });

  it('groups in the fixed order and keeps the plan order inside a group', () => {
    const plan = [
      row(5, 'nothing_assigned'),
      row(3, 'up_to_date'),
      row(2, 'never_pushed'),
      row(4, 'blocked'),
      row(1, 'changes'),
    ];
    const groups = groupRows(plan);
    expect(groups.map((g) => g.id)).toEqual([
      'waiting',
      'blocked',
      'up_to_date',
      'nothing_assigned',
    ]);
    expect(groups.map((g) => g.title)).toEqual([
      'Changes waiting',
      'Blocked',
      'Up to date',
      'Nothing assigned',
    ]);
    expect(groups[0]?.rows.map((r) => r.display.id)).toEqual([id(2), id(1)]);
  });

  it('speaks of content in the group notes: a screen may have a schedule', () => {
    const groups = groupRows([
      row(5, 'nothing_assigned'),
      row(3, 'up_to_date'),
      row(4, 'blocked'),
      row(1, 'changes'),
    ]);
    expect(groups.map((g) => g.note)).toEqual([
      'The assigned content differs from what these screens were last given.',
      'The assigned content cannot be pushed as it is. Each screen keeps the version it has.',
      'The last push already matches the assigned content. There is nothing to push.',
      'Assign a playlist, a schedule or a layout to a screen before pushing to it.',
    ]);
  });

  it('gives a parked row a group of its own after Blocked, and never tells it to fix content (parked screens, section 3.9)', () => {
    const parked: PushPlanRow = { ...row(6, 'blocked'), issues: [PARKED_ISSUE] };
    const both: PushPlanRow = { ...row(7, 'blocked'), issues: [PARKED_ISSUE, ISSUE] };
    expect(pushGroupOfRow(parked)).toBe('parked');
    expect(pushGroupOfRow(both)).toBe('blocked');
    expect(pushGroupOfRow(row(4, 'blocked'))).toBe('blocked');
    expect(pushGroupOfRow(row(1, 'changes'))).toBe('waiting');
    const groups = groupRows([row(3, 'up_to_date'), parked, row(4, 'blocked'), both]);
    expect(groups.map((g) => [g.id, g.title, g.selectable])).toEqual([
      ['blocked', 'Blocked', false],
      ['parked', 'Parked', false],
      ['up_to_date', 'Up to date', false],
    ]);
    expect(groups[0]?.rows.map((r) => r.display.id)).toEqual([id(4), id(7)]);
    expect(groups[1]?.rows.map((r) => r.display.id)).toEqual([id(6)]);
    expect(groups[1]?.note).toBe(
      'More screens are connected than licensed, and these were added last. Each shows a holding screen 30 days after we e-mail that it is parked.',
    );
    expect(presentRow(parked, undefined).pill).toEqual({ label: 'Parked', tone: 'warn' });
    expect(presentRow(both, undefined).pill).toEqual({ label: 'Blocked', tone: 'danger' });
  });

  it('leaves out a group without rows', () => {
    expect(groupRows([row(3, 'up_to_date')]).map((g) => g.id)).toEqual(['up_to_date']);
    expect(groupRows([])).toEqual([]);
  });

  it('lets only the waiting group be ticked, exactly the states the API counts as pending', () => {
    for (const group of groupRows(PLAN)) {
      expect(group.selectable).toBe(group.id === 'waiting');
      for (const member of group.rows) {
        expect(isSelectable(member)).toBe(group.selectable);
        expect(isSelectable(member)).toBe(isPushPending(member.state));
      }
    }
  });

  it('counts screens in words', () => {
    expect(screenCount(0)).toBe('0 screens');
    expect(screenCount(1)).toBe('1 screen');
    expect(screenCount(12)).toBe('12 screens');
  });
});

describe('selection', () => {
  it('ticks every screen with changes waiting by default, never pushed included', () => {
    expect(selectableIds(PLAN)).toEqual([id(1), id(2)]);
    expect(sorted(defaultSelection(PLAN))).toEqual([id(1), id(2)]);
    expect(defaultSelection([row(3, 'up_to_date'), row(4, 'blocked')]).size).toBe(0);
  });

  it('ticks only the named screens when the caller preselects, and only where pushable', () => {
    expect(sorted(defaultSelection(PLAN, [id(2)]))).toEqual([id(2)]);
    // Blocked, up to date, unassigned and unknown screens cannot be ticked by a caller either.
    expect(defaultSelection(PLAN, [id(3), id(4), id(5), id(99)]).size).toBe(0);
    expect(defaultSelection(PLAN, []).size).toBe(0);
    expect(sorted(defaultSelection(PLAN, [id(1).toUpperCase()]))).toEqual([id(1)]);
  });

  it('prunes ticks that can no longer be pushed and keeps the set when nothing changes', () => {
    const selected: ReadonlySet<string> = new Set([id(1), id(2)]);
    expect(pruneToSelectable(selected, PLAN)).toBe(selected);
    const later = [row(1, 'up_to_date'), row(2, 'never_pushed')];
    expect(sorted(pruneToSelectable(selected, later))).toEqual([id(2)]);
    expect(pruneToSelectable(selected, []).size).toBe(0);
    const empty: ReadonlySet<string> = new Set();
    expect(pruneToSelectable(empty, PLAN)).toBe(empty);
  });

  it('sends the ticked ids in the order of the rows', () => {
    expect(selectedInOrder(PLAN, new Set([id(2), id(1)]))).toEqual([id(1), id(2)]);
    expect(selectedInOrder(PLAN, new Set([id(2), id(3)]))).toEqual([id(2)]);
  });
});

describe('idempotency key', () => {
  it('makes keys the API accepts from crypto.randomUUID', () => {
    const key = newPushKey(() => crypto.randomUUID());
    expect(IdempotencyKeySchema.safeParse(key).success).toBe(true);
    expect(newPushKey(() => crypto.randomUUID())).not.toBe(key);
  });

  it('treats no answer, a server fault and throttling as unknown', () => {
    expect(classifyPushFailure(apiError(0, 'network_error', false))).toBe('unknown');
    expect(classifyPushFailure(apiError(0, 'aborted', false))).toBe('unknown');
    expect(classifyPushFailure(apiError(200, 'invalid_response', false))).toBe('unknown');
    expect(classifyPushFailure(apiError(500, 'internal_error'))).toBe('unknown');
    expect(classifyPushFailure(apiError(503, 'invalid_response', false))).toBe('unknown');
    expect(classifyPushFailure(apiError(429, 'rate_limited'))).toBe('unknown');
    expect(classifyPushFailure(new Error('something else'))).toBe('unknown');
  });

  it('treats a push that stopped part of the way through (409 conflict) as unknown', () => {
    expect(classifyPushFailure(apiError(409, 'conflict'))).toBe('unknown');
  });

  it('treats a clear refusal as definite', () => {
    expect(classifyPushFailure(apiError(404, 'not_found'))).toBe('refused');
    expect(classifyPushFailure(apiError(400, 'validation_failed'))).toBe('refused');
    expect(classifyPushFailure(apiError(403, 'csrf_failed'))).toBe('refused');
    expect(classifyPushFailure(apiError(403, 'origin_not_allowed'))).toBe('refused');
    expect(classifyPushFailure(apiError(401, 'unauthenticated'))).toBe('refused');
    // Never sent: there was no session token to send it with.
    expect(classifyPushFailure(apiError(0, 'no_session', false))).toBe('refused');
  });

  it('does not take a 404 or a 401 for several screens as a refusal of all (SCR-33)', () => {
    expect(classifyPushFailure(apiError(404, 'not_found'), 2)).toBe('unknown');
    expect(classifyPushFailure(apiError(401, 'unauthenticated'), 2)).toBe('unknown');
    expect(classifyPushFailure(apiError(400, 'validation_failed'), 2)).toBe('refused');
    // Of 201 screens the last alone had no answer yet.
    const attempt = {
      requestedIds: [id(1), id(2)],
      results: [result(1, 'published')],
      failure: apiError(404, 'not_found'),
    };
    expect(attemptFailure(attempt)).toBe('refused');
    expect(attemptFailure({ ...attempt, results: [] })).toBe('unknown');
  });

  it('treats a refusal by role as its own kind, never retried', () => {
    expect(classifyPushFailure(apiError(403, 'forbidden'))).toBe('role');
    // Not from the API's envelope: not a decision by role.
    expect(classifyPushFailure(apiError(403, 'forbidden', false))).toBe('refused');
  });

  it('batches a push larger than one request may carry', () => {
    expect(PUSH_BATCH_SIZE).toBe(ABSOLUTE.maxPushDisplays);
    expect(batchIds([])).toEqual([]);
    expect(batchIds(['a', 'b', 'c'], 2)).toEqual([['a', 'b'], ['c']]);
    expect(batchIds(['a', 'b'], 2)).toEqual([['a', 'b']]);
    const many = Array.from({ length: PUSH_BATCH_SIZE + 1 }, (_, n) => id(n));
    const batches = batchIds(many);
    expect(batches.map((batch) => batch.length)).toEqual([PUSH_BATCH_SIZE, 1]);
    expect(batches.flat()).toEqual(many);
    expect(() => batchIds(['a'], 0)).toThrow(RangeError);
  });
});

describe('timeout', () => {
  it('passes a prompt answer and a prompt failure through unchanged', async () => {
    await expect(withTimeout(Promise.resolve('ok'), 1000, () => new Error('late'))).resolves.toBe(
      'ok',
    );
    const failure = apiError(404, 'not_found');
    await expect(withTimeout(Promise.reject(failure), 1000, () => new Error('late'))).rejects.toBe(
      failure,
    );
  });

  it('gives up waiting after the limit, with an outcome that counts as unknown', async () => {
    vi.useFakeTimers();
    try {
      const never = new Promise<string>(() => undefined);
      const timedOut = apiError(0, 'network_error', false);
      const waiting = withTimeout(never, 60_000, () => timedOut);
      const settled = vi.fn();
      waiting.then(settled, settled);
      await vi.advanceTimersByTimeAsync(59_999);
      expect(settled).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(settled).toHaveBeenCalledWith(timedOut);
      expect(classifyPushFailure(timedOut)).toBe('unknown');
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not fire after the promise has settled', async () => {
    vi.useFakeTimers();
    try {
      const onTimeout = vi.fn(() => new Error('late'));
      await expect(withTimeout(Promise.resolve(1), 1000, onTimeout)).resolves.toBe(1);
      await vi.advanceTimersByTimeAsync(5000);
      expect(onTimeout).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('dialog state', () => {
  it('opens with nothing ticked and nothing known', () => {
    const state = openDialogState('key-a');
    expect(state).toMatchObject({ key: 'key-a', seeded: false, retry: false, lastAttempt: null });
    expect(state.selected.size).toBe(0);
    expect(state.results.size).toBe(0);
  });

  it('seeds the default selection from the first plan only', () => {
    const seeded = withPlan(openDialogState('key-a'), PLAN);
    expect(seeded.seeded).toBe(true);
    expect(sorted(seeded.selected)).toEqual([id(1), id(2)]);

    // The operator unticks a screen; a refreshed plan must not tick it again.
    const unticked = withSelection(seeded, new Set([id(1)]));
    const refreshed = withPlan(unticked, PLAN);
    expect(refreshed).toEqual(unticked);

    // A screen that newly has changes waiting is not ticked behind the operator's back.
    const grown = withPlan(unticked, [...PLAN, row(6, 'changes')]);
    expect(sorted(grown.selected)).toEqual([id(1)]);
  });

  it('seeds from the preselection when the caller gave one', () => {
    const seeded = withPlan(openDialogState('key-a'), PLAN, [id(2), id(4)]);
    expect(sorted(seeded.selected)).toEqual([id(2)]);
  });

  it('prunes on a later plan', () => {
    const seeded = withPlan(openDialogState('key-a'), PLAN);
    const later = withPlan(seeded, [row(1, 'up_to_date'), row(2, 'never_pushed')]);
    expect(sorted(later.selected)).toEqual([id(2)]);
  });

  it('after a full answer: stores results, clears those ticks and takes a new key', () => {
    const seeded = withPlan(openDialogState('key-a'), PLAN);
    const attempt: PushAttempt = {
      requestedIds: [id(1), id(2)],
      results: [result(1, 'published'), result(2, 'rejected')],
      failure: null,
    };
    const after = afterAttempt(seeded, attempt, () => 'key-b');
    expect(after.key).toBe('key-b');
    expect(after.retry).toBe(false);
    expect(after.selected.size).toBe(0);
    expect(resultFor(after, id(1))?.outcome).toBe('published');
    expect(resultFor(after, id(2))?.outcome).toBe('rejected');
    expect(after.lastAttempt).toBe(attempt);
    // The input state is untouched.
    expect(seeded.key).toBe('key-a');
    expect(seeded.selected.size).toBe(2);
  });

  it('after an unknown outcome: keeps the key and the ticks for the retry', () => {
    const seeded = withPlan(openDialogState('key-a'), PLAN);
    const attempt: PushAttempt = {
      requestedIds: [id(1), id(2)],
      results: [],
      failure: apiError(0, 'network_error', false),
    };
    const after = afterAttempt(seeded, attempt, nextKey);
    expect(after.key).toBe('key-a');
    expect(after.retry).toBe(true);
    expect(sorted(after.selected)).toEqual([id(1), id(2)]);
    expect(after.results.size).toBe(0);

    // The retry is answered: the intent is over and the next push gets a new key.
    const retried = afterAttempt(
      after,
      {
        requestedIds: [id(1), id(2)],
        results: [result(1, 'published'), result(2, 'published')],
        failure: null,
      },
      () => 'key-c',
    );
    expect(retried.key).toBe('key-c');
    expect(retried.retry).toBe(false);
    expect(retried.selected.size).toBe(0);
  });

  it('repeats the key only for the same intent, narrowed or whole', () => {
    const seeded = withPlan(openDialogState('key-a'), PLAN);
    // A timeout after the first batch: screen 1 answered, screens 2 and 3 unknown.
    const after = afterAttempt(
      seeded,
      {
        requestedIds: [id(1), id(2), id(3)],
        results: [result(1, 'published')],
        failure: apiError(0, 'network_error', false),
      },
      nextKey,
    );
    expect(after.retry).toBe(true);
    const fresh = vi.fn(() => 'key-new');

    // The same screens, or some of them: the same intent, so the same key.
    expect(isRetryOf(after, [id(2), id(3)])).toBe(true);
    expect(keyForPush(after, [id(2), id(3)], fresh)).toBe('key-a');
    expect(isRetryOf(after, [id(3)])).toBe(true);
    expect(keyForPush(after, [id(3)], fresh)).toBe('key-a');
    expect(fresh).not.toHaveBeenCalled();

    // Another screen ticked, even one already answered in this opening: a new intent.
    expect(isRetryOf(after, [id(2), id(4)])).toBe(false);
    expect(keyForPush(after, [id(2), id(4)], fresh)).toBe('key-new');
    expect(isRetryOf(after, [id(1)])).toBe(false);
    expect(keyForPush(after, [id(1)], fresh)).toBe('key-new');
    expect(isRetryOf(after, [])).toBe(false);

    // Ids compare without regard to case, as the API returns them.
    expect(isRetryOf(after, [id(2).toUpperCase()])).toBe(true);

    // An unknown outcome of the new intent keeps the new key for its own retry.
    const second = afterAttempt(
      after,
      {
        requestedIds: [id(4)],
        results: [],
        failure: apiError(0, 'network_error', false),
        key: 'key-new',
      },
      nextKey,
    );
    expect(second.key).toBe('key-new');
    expect(second.retry).toBe(true);
  });

  it('uses the state key when no attempt is pending', () => {
    const seeded = withPlan(openDialogState('key-a'), PLAN);
    const fresh = vi.fn(() => 'key-new');
    expect(isRetryOf(seeded, [id(1)])).toBe(false);
    expect(keyForPush(seeded, [id(1)], fresh)).toBe('key-a');
    expect(fresh).not.toHaveBeenCalled();
  });

  it('after a clear refusal: takes a new key and keeps the ticks', () => {
    const seeded = withPlan(openDialogState('key-a'), PLAN);
    const after = afterAttempt(
      seeded,
      { requestedIds: [id(1), id(2)], results: [], failure: apiError(400, 'validation_failed') },
      () => 'key-b',
    );
    expect(after.key).toBe('key-b');
    expect(after.retry).toBe(false);
    expect(sorted(after.selected)).toEqual([id(1), id(2)]);
  });

  it('forgets the answer, the tick and the key of a screen that was given something else since', () => {
    const given = (n: number): PushPlanRow => ({
      ...row(n, 'changes'),
      schedule: { id: id(501), name: 'Weekdays' },
    });
    const seeded = withPlan(openDialogState('key-a'), PLAN);
    const lost = afterAttempt(
      seeded,
      {
        requestedIds: [id(1), id(2)],
        results: [],
        failure: apiError(0, 'network_error', false),
        rows: seeded.rows,
      },
      nextKey,
    );
    // The same content: still the retry, with its key.
    expect(withPlan(lost, PLAN)).toEqual(lost);
    const later = withPlan(lost, [given(1), row(2, 'never_pushed')]);
    expect(sorted(later.selected)).toEqual([id(2)]);
    expect(isRetryOf(later, [id(2)])).toBe(true);
    expect(keyForPush(later, [id(2)], () => 'key-new')).toBe('key-a');
    // Ticked again by the person it is another push: the old key would answer with the old one.
    expect(isRetryOf(later, [id(1)])).toBe(false);
    expect(keyForPush(later, [id(1), id(2)], () => 'key-new')).toBe('key-new');

    const done = afterAttempt(
      seeded,
      {
        requestedIds: [id(1)],
        results: [result(1, 'published')],
        failure: null,
        rows: seeded.rows,
      },
      nextKey,
    );
    expect(resultFor(withPlan(done, [row(1, 'up_to_date')]), id(1))?.outcome).toBe('published');
    const replaced = withPlan(done, [given(1)]);
    expect(resultFor(replaced, id(1))).toBeUndefined();
    // Nor does the old answer come back when the push of the new content gets none.
    const again = afterAttempt(
      replaced,
      {
        requestedIds: [id(1)],
        results: [],
        failure: apiError(0, 'network_error', false),
        rows: replaced.rows,
      },
      nextKey,
    );
    expect(resultFor(again, id(1))).toBeUndefined();
    expect(isRetryOf(again, [id(1)])).toBe(true);

    // The plan that shows it came first, while the push was on its way: the same.
    const meanwhile = withPlan(seeded, [given(1), row(2, 'never_pushed')]);
    const late = afterAttempt(
      meanwhile,
      {
        requestedIds: [id(1), id(2)],
        results: [result(1, 'published')],
        failure: apiError(0, 'network_error', false),
        rows: seeded.rows,
      },
      nextKey,
    );
    expect(resultFor(late, id(1))).toBeUndefined();
    expect(isRetryOf(late, [id(2)])).toBe(true);
    const lateLost = afterAttempt(
      meanwhile,
      {
        requestedIds: [id(1)],
        results: [],
        failure: apiError(0, 'network_error', false),
        rows: seeded.rows,
      },
      nextKey,
    );
    expect(isRetryOf(lateLost, [id(1)])).toBe(false);
  });

  it('takes changes made after a push arrived for a new push of the same content', () => {
    const newer: PushPlanRow = { ...row(1, 'changes'), lastPushedAt: '2026-11-15T02:00:00.000Z' };
    const seeded = withPlan(openDialogState('key-a'), PLAN);
    const attempt = { requestedIds: [id(1)], results: [], failure: null, rows: seeded.rows };
    // The answer was lost, but the push arrived: the old key would be answered with it again.
    const failure = apiError(0, 'network_error', false);
    const lost = withPlan(afterAttempt(seeded, { ...attempt, failure }, nextKey), [newer]);
    expect(sorted(lost.selected)).toEqual([id(1)]);
    expect(isRetryOf(lost, [id(1)])).toBe(false);
    expect(keyForPush(lost, [id(1)], () => 'key-new')).toBe('key-new');
    // Its answer stays while nothing newer waits.
    const done = afterAttempt(seeded, { ...attempt, results: [result(1, 'published')] }, nextKey);
    const upToDate = { ...newer, state: 'up_to_date' } as const;
    expect(resultFor(withPlan(done, [upToDate]), id(1))?.outcome).toBe('published');
    expect(resultFor(withPlan(done, [newer]), id(1))).toBeUndefined();
  });

  describe('with changes made after a plan showed that push', () => {
    const LATER = '2026-11-15T02:00:00.000Z';
    // The time of the push is the same in both: only the plan in between tells them apart.
    const pushed: PushPlanRow = { ...row(1, 'up_to_date'), lastPushedAt: LATER };
    const seeded = withPlan(openDialogState('key-a'), PLAN);
    const attempt = { requestedIds: [id(1)], results: [], failure: null, rows: seeded.rows };
    const failure = apiError(0, 'network_error', false);
    const answer = { ...attempt, results: [result(1, 'published')] };

    it.each<[string, PushPlanRow]>([
      ['wait', { ...pushed, state: 'changes' }],
      ['cannot be pushed', { ...pushed, state: 'blocked', issues: [ISSUE] }],
    ])('drops the answer when they %s', (_why, edited) => {
      const read = withPlan(afterAttempt(seeded, answer, nextKey), [pushed]);
      expect(resultFor(withPlan(read, [pushed]), id(1))?.outcome).toBe('published');
      expect(resultFor(withPlan(read, [edited]), id(1))).toBeUndefined();
      // The first of the two plans came before the answer.
      const late = afterAttempt(withPlan(seeded, [pushed]), answer, nextKey);
      expect(resultFor(late, id(1))?.outcome).toBe('published');
      expect(resultFor(withPlan(late, [edited]), id(1))).toBeUndefined();
      // No plan in between: the time tells.
      const atOnce = withPlan(afterAttempt(seeded, answer, nextKey), [edited]);
      expect(resultFor(atOnce, id(1))).toBeUndefined();
    });

    it('takes a new key when the answer was lost', () => {
      const lost = afterAttempt(seeded, { ...attempt, failure }, nextKey);
      const edited = withPlan(withPlan(lost, [pushed]), [{ ...pushed, state: 'changes' }]);
      expect(edited.selected.size).toBe(0);
      expect(isRetryOf(edited, [id(1)])).toBe(false);
      expect(keyForPush(edited, [id(1)], () => 'key-new')).toBe('key-new');
    });

    it('drops "Already up to date" too, for which the time never moved', () => {
      const unchanged = { ...attempt, results: [result(1, 'unchanged')] };
      const read = withPlan(afterAttempt(seeded, unchanged, nextKey), [row(1, 'up_to_date')]);
      expect(resultFor(read, id(1))?.outcome).toBe('unchanged');
      expect(resultFor(withPlan(read, [row(1, 'changes')]), id(1))).toBeUndefined();
    });

    it('drops a rejection once its content was put right, not while it is blocked', () => {
      const blocked: PushPlanRow = { ...row(1, 'blocked'), lastPushedAt: PUSHED_AT };
      const rejected = { ...attempt, results: [result(1, 'rejected')] };
      const read = withPlan(afterAttempt(seeded, rejected, nextKey), [blocked]);
      expect(resultFor(read, id(1))?.outcome).toBe('rejected');
      expect(resultFor(withPlan(read, [row(1, 'changes')]), id(1))).toBeUndefined();
      // For the licence the screen still waits: the reason stays beside it.
      const waiting = withPlan(afterAttempt(seeded, rejected, nextKey), [row(1, 'changes')]);
      expect(resultFor(waiting, id(1))?.outcome).toBe('rejected');
      // Pushed by someone else meanwhile.
      expect(resultFor(withPlan(waiting, [pushed]), id(1))).toBeUndefined();
    });

    it.each(['reassigned', 'skipped'] as const)(
      'does not put "%s" beside a screen that has the content after all',
      (outcome) => {
        const left = { ...attempt, results: [result(1, outcome)] };
        const waiting = withPlan(afterAttempt(seeded, left, nextKey), [row(1, 'changes')]);
        expect(resultFor(waiting, id(1))?.outcome).toBe(outcome);
        expect(resultFor(withPlan(waiting, [pushed]), id(1))).toBeUndefined();
        const blocked: PushPlanRow = { ...row(1, 'blocked'), lastPushedAt: PUSHED_AT };
        expect(resultFor(withPlan(waiting, [blocked]), id(1))).toBeUndefined();
      },
    );

    it('drops an answer for the reason or the push that the plan showed before', () => {
      const parked: PushPlanRow = {
        ...row(1, 'blocked'),
        issues: [PARKED_ISSUE],
        lastPushedAt: PUSHED_AT,
      };
      const rejected = { ...result(1, 'rejected'), issues: [PARKED_ISSUE] };
      const refused = afterAttempt(seeded, { ...attempt, results: [rejected] }, nextKey);
      const read = withPlan(refused, [parked]);
      expect(resultFor(withPlan(read, [{ ...parked }]), id(1))?.outcome).toBe('rejected');
      // Then the row says why it is blocked now, and offers what mends it.
      const empty = { ...parked, issues: [ISSUE] };
      expect(resultFor(withPlan(read, [empty]), id(1))).toBeUndefined();
      // Also when it is the first plan after the push, which the answer still stands beside.
      const first = presentRow(empty, resultFor(withPlan(refused, [empty]), id(1)));
      expect(first).toMatchObject({ issues: [ISSUE], openContent: true });

      const done = withPlan(afterAttempt(seeded, answer, nextKey), [pushed]);
      const again = { ...pushed, lastPushedAt: '2026-11-15T03:00:00.000Z' };
      expect(resultFor(withPlan(done, [again]), id(1))).toBeUndefined();
    });

    it('does not put an earlier answer beside a push that got none', () => {
      const rejected = { ...attempt, results: [result(1, 'rejected')] };
      const refused = withPlan(afterAttempt(seeded, rejected, nextKey), PLAN);
      expect(resultFor(refused, id(1))?.outcome).toBe('rejected');
      const lost = afterAttempt(refused, { ...attempt, failure }, nextKey);
      expect(resultFor(lost, id(1))).toBeUndefined();
      expect(resultFor(withPlan(lost, [pushed]), id(1))).toBeUndefined();
    });
  });

  it('after a batch failed part of the way: keeps answers, keeps the rest ticked, keeps the key', () => {
    const seeded = withPlan(openDialogState('key-a'), PLAN);
    const after = afterAttempt(
      seeded,
      {
        requestedIds: [id(1), id(2)],
        results: [result(1, 'published')],
        failure: apiError(502, 'invalid_response', false),
      },
      nextKey,
    );
    expect(after.key).toBe('key-a');
    expect(after.retry).toBe(true);
    expect(sorted(after.selected)).toEqual([id(2)]);
    expect(resultFor(after, id(1))?.outcome).toBe('published');
  });

  it('never repeats a key after a definite answer, over any sequence of attempts', () => {
    let state = withPlan(openDialogState(nextKey()), PLAN);
    const used = new Set<string>();
    const failures: unknown[] = [
      apiError(0, 'network_error', false),
      apiError(404, 'not_found'),
      null,
      apiError(409, 'conflict'),
      null,
    ];
    let previousKey = state.key;
    let previousDefinite = false;
    for (const failure of failures) {
      if (previousDefinite) expect(used.has(state.key)).toBe(false);
      else if (used.size > 0) expect(state.key).toBe(previousKey);
      used.add(state.key);
      previousKey = state.key;
      state = afterAttempt(
        state,
        {
          requestedIds: [id(1)],
          results: failure === null ? [result(1, 'unchanged')] : [],
          failure,
        },
        nextKey,
      );
      previousDefinite = !state.retry;
    }
  });

  it('merges results by screen, the newer answer winning, without regard to letter case', () => {
    const first = mergeResults(new Map(), [result(1, 'rejected'), result(2, 'published')]);
    expect(first.size).toBe(2);
    expect(mergeResults(first, [])).toBe(first);
    const second = mergeResults(first, [
      { ...result(1, 'published'), displayId: id(1).toUpperCase() },
    ]);
    expect(second.size).toBe(2);
    expect(second.get(id(1))?.outcome).toBe('published');
    expect(first.get(id(1))?.outcome).toBe('rejected');
    const answered = afterAttempt(
      openDialogState('key-a'),
      { requestedIds: [id(2)], results: [result(2, 'published')], failure: null },
      nextKey,
    );
    expect(resultFor(answered, id(2).toUpperCase())?.outcome).toBe('published');
    expect(resultFor(answered, id(9))).toBeUndefined();
  });
});

describe('summary of an attempt', () => {
  const attempt = (
    requested: readonly number[],
    results: readonly PushResult[],
    failure: unknown = null,
  ): PushAttempt => ({ requestedIds: requested.map(id), results, failure });

  it('counts each outcome and the screens that got no answer', () => {
    const summary = summariseAttempt(
      attempt(
        [1, 2, 3, 4, 5, 6],
        [
          result(1, 'published'),
          result(2, 'published'),
          result(3, 'unchanged'),
          result(4, 'rejected'),
          result(5, 'skipped'),
        ],
        apiError(0, 'network_error', false),
      ),
    );
    expect(summary).toEqual({
      requested: 6,
      published: 2,
      unchanged: 1,
      rejected: 1,
      rejectedForLicence: 0,
      rejectedParked: 0,
      skipped: 1,
      reassigned: 0,
      reassignedNames: [],
      unanswered: 1,
    });
  });

  it('counts the screens that were asked for but not sent, and says why', () => {
    const summary = summariseAttempt(
      attempt([1, 2], [result(1, 'published'), result(2, 'published')]),
    );
    expect(reportAttempt(summary, 0)).toMatchObject({ tone: 'ok', title: 'Pushed to 2 screens' });
    const report = reportAttempt(summary, 1);
    expect(report).toMatchObject({ tone: 'warn', title: 'Pushed to 2 of 3 screens' });
    expect(report?.lines.at(-1)).toBe(
      '1 screen was left out: it was blocked, parked or no longer had what you pushed.',
    );
    expect(reportAttempt(summary, 2)?.lines.at(-1)).toContain('2 screens were left out');
    // One was up to date meanwhile, and the other did not get what it needed.
    const unchanged = summariseAttempt(attempt([1], [result(1, 'unchanged')]));
    expect(reportAttempt(unchanged, 1)).toMatchObject({
      tone: 'warn',
      title: 'Nothing was pushed',
    });
  });

  /** A screen the API rejected because the organisation is in try-out or locked (spec 6.3). */
  const forLicence = (n: number): PushResult => ({
    ...result(n, 'rejected'),
    issues: [
      {
        path: 'playlist',
        message:
          'This organisation has no licence yet. It is read-only. Ask TINNOX to switch it on.',
        code: 'licence_required',
      },
    ],
  });

  it('says which screens were left out, as they were given something else during the push', () => {
    const named = (n: number) => ({ ...row(n, 'changes'), display: { id: id(n), name: `S${n}` } });
    const report = (...results: PushResult[]) =>
      reportAttempt(
        summariseAttempt({
          requestedIds: results.map((one) => one.displayId),
          results,
          failure: null,
          rows: new Map([1, 2, 3, 4, 5, 6, 7].map((n) => [id(n), named(n)])),
        }),
      );
    expect(report(result(1, 'published'), result(2, 'reassigned'))).toMatchObject({
      tone: 'warn',
      title: 'Pushed to 1 of 2 screens',
      lines: [
        expect.stringMatching(/^1 screen was handed/),
        '1 screen was left out: it had been given something else (S2).',
      ],
    });
    expect(report(result(1, 'reassigned'), result(2, 'reassigned'))).toEqual({
      tone: 'warn',
      title: 'Nothing was pushed',
      lines: ['2 screens were left out: they had been given something else (S1 and S2).'],
    });
    const many = [1, 2, 3, 4, 5, 6, 7].map((n) => result(n, 'reassigned'));
    expect(report(...many)?.lines).toEqual([
      '7 screens were left out: they had been given something else (S1, S2, S3, S4, S5 and 2 more).',
    ]);
  });

  it('names what each screen has in the plan: its schedule or its layout before a playlist', () => {
    const schedule = { id: id(501), name: 'Weekdays' };
    const layout = { id: id(502), name: 'Split' };
    const { rows } = withPlan(openDialogState('key-a'), [
      row(1, 'changes'),
      { ...row(2, 'changes'), schedule },
      { ...row(3, 'changes'), layout },
      row(4, 'changes'),
    ]);
    expect(contentsOf(rows, [id(3), id(1), id(2)])).toEqual([
      { displayId: id(3), kind: 'layout', id: layout.id },
      { displayId: id(1), kind: 'playlist', id: PLAYLIST },
      { displayId: id(2), kind: 'schedule', id: schedule.id },
    ]);
  });

  it('counts the rejections for the licence apart from those for the content', () => {
    expect(PushResultSchema.safeParse(forLicence(1)).success).toBe(true);
    const summary = summariseAttempt(
      attempt([1, 2, 3], [forLicence(1), forLicence(2), result(3, 'rejected')]),
    );
    expect(summary.rejected).toBe(3);
    expect(summary.rejectedForLicence).toBe(2);
  });

  it('counts and words a parked screen apart: no fault of its content, and not the licence state (parked screens, section 3.3)', () => {
    const parked = (n: number): PushResult => ({
      ...result(n, 'rejected'),
      issues: [{ path: 'playlist', message: 'This screen is parked.', code: 'screen_parked' }],
    });
    expect(PushResultSchema.safeParse(parked(1)).success).toBe(true);
    const summary = summariseAttempt(
      attempt([1, 2, 3], [parked(1), forLicence(2), result(3, 'rejected')]),
    );
    expect(summary).toMatchObject({ rejected: 3, rejectedForLicence: 1, rejectedParked: 1 });
    expect(reportAttempt(summariseAttempt(attempt([1, 2], [parked(1), parked(2)])))?.lines).toEqual(
      [
        '2 screens were not pushed: they are parked, because more screens are connected than licensed. Each shows a holding screen 30 days after we e-mail that it is parked.',
      ],
    );
    expect(reportAttempt(summariseAttempt(attempt([1], [parked(1)])))?.lines).toEqual([
      '1 screen was not pushed: it is parked, because more screens are connected than licensed. It shows a holding screen 30 days after we e-mail that it is parked.',
    ]);
  });

  it('words a rejection by its issue: the licence is no fault of the content', () => {
    const licence = reportAttempt(
      summariseAttempt(attempt([1, 2], [forLicence(1), forLicence(2)])),
    );
    expect(licence?.tone).toBe('danger');
    expect(licence?.title).toBe('No screen was given a new version');
    expect(licence?.lines).toEqual([
      '2 screens were rejected: the organisation has no active licence, so nothing can be pushed. They keep the version they have.',
    ]);
    expect(licence?.lines.join(' ')).not.toContain('content');

    const one = reportAttempt(summariseAttempt(attempt([1], [forLicence(1)])));
    expect(one?.lines).toEqual([
      '1 screen was rejected: the organisation has no active licence, so nothing can be pushed. It keeps the version it has.',
    ]);

    const both = reportAttempt(
      summariseAttempt(attempt([1, 2], [forLicence(1), result(2, 'rejected')])),
    );
    expect(both?.lines).toEqual([
      '1 screen was rejected: the assigned content cannot be pushed as it is. It keeps the version it has.',
      '1 screen was rejected: the organisation has no active licence, so nothing can be pushed. It keeps the version it has.',
    ]);
  });

  it('reports a complete push as done, with the honest sentence about the player', () => {
    const report = reportAttempt(
      summariseAttempt(attempt([1, 2], [result(1, 'published'), result(2, 'published')])),
    );
    expect(report?.tone).toBe('ok');
    expect(report?.title).toBe('Pushed to 2 screens');
    expect(report?.lines).toHaveLength(1);
    expect(report?.lines[0]).toContain('downloaded and verified');

    const one = reportAttempt(summariseAttempt(attempt([1], [result(1, 'published')])));
    expect(one?.title).toBe('Pushed to 1 screen');
    expect(one?.lines[0]).toContain('downloaded and verified');
  });

  it('reports partial success precisely', () => {
    const report = reportAttempt(
      summariseAttempt(
        attempt(
          [1, 2, 3, 4],
          [
            result(1, 'published'),
            result(2, 'rejected'),
            result(3, 'unchanged'),
            result(4, 'skipped'),
          ],
        ),
      ),
    );
    expect(report?.tone).toBe('warn');
    expect(report?.title).toBe('Pushed to 1 of 4 screens');
    expect(report?.lines).toHaveLength(4);
    expect(report?.lines.join(' ')).toContain('1 screen was rejected');
    expect(report?.lines.join(' ')).toContain('1 screen was already up to date');
    expect(report?.lines.join(' ')).toContain('1 screen was skipped: nothing is assigned.');
    expect(report?.lines.join(' ')).toContain(
      '1 screen was rejected: the assigned content cannot be pushed as it is.',
    );
  });

  it('never claims a push when nothing was published', () => {
    const rejected = reportAttempt(
      summariseAttempt(attempt([1, 2], [result(1, 'rejected'), result(2, 'rejected')])),
    );
    expect(rejected?.tone).toBe('danger');
    expect(rejected?.title).toBe('No screen was given a new version');
    expect(rejected?.lines.join(' ')).toContain('2 screens were rejected');
    expect(rejected?.lines.join(' ')).not.toContain('downloaded');

    const unchanged = reportAttempt(summariseAttempt(attempt([1], [result(1, 'unchanged')])));
    expect(unchanged?.tone).toBe('info');
    expect(unchanged?.title).toBe('Nothing needed pushing');
    expect(`${unchanged?.title} ${unchanged?.lines.join(' ')}`).not.toMatch(/^Pushed/);
  });

  it('does not say that no screen was given a version while one was not answered for', () => {
    const lost = apiError(0, 'network_error', false);
    const report = reportAttempt(summariseAttempt(attempt([1, 2], [result(1, 'unchanged')], lost)));
    expect(report).toMatchObject({ tone: 'danger', title: 'Not every screen was answered for' });
    expect(report?.lines).toContain('1 screen was not answered for.');
  });

  it('says which screens were not answered for when a later batch failed', () => {
    const report = reportAttempt(
      summariseAttempt(
        attempt([1, 2, 3], [result(1, 'published')], apiError(0, 'network_error', false)),
      ),
    );
    expect(report?.tone).toBe('warn');
    expect(report?.title).toBe('Pushed to 1 of 3 screens');
    expect(report?.lines.join(' ')).toContain('2 screens were not answered for');
  });

  it('has no summary when the whole request failed', () => {
    expect(
      reportAttempt(summariseAttempt(attempt([1, 2], [], apiError(500, 'internal_error')))),
    ).toBeNull();
  });
});

describe('words', () => {
  it('has a pill for every state and every outcome', () => {
    for (const state of PUSH_STATES) expect(presentPushState(state).label).not.toBe('');
    for (const outcome of PUSH_OUTCOMES) expect(presentPushOutcome(outcome).label).not.toBe('');
    expect(presentPushState('changes')).toEqual({ label: 'Changes waiting', tone: 'warn' });
    expect(presentPushState('never_pushed').tone).toBe('warn');
    expect(presentPushState('up_to_date')).toEqual({ label: 'Up to date', tone: 'neutral' });
    expect(presentPushState('never_pushed').label).toBe('Not pushed yet');
    expect(presentPushState('blocked').tone).toBe('danger');
    expect(presentPushOutcome('published')).toEqual({ label: 'Pushed', tone: 'ok' });
    expect(presentPushOutcome('rejected').tone).toBe('danger');
  });

  it('shows the state before a push and the answer after it', () => {
    const before = presentRow(row(1, 'changes'), undefined);
    expect(before).toEqual({
      pill: presentPushState('changes'),
      answered: false,
      issues: [],
      openContent: false,
    });

    const after = presentRow(row(1, 'up_to_date'), result(1, 'published'));
    expect(after.pill.label).toBe('Pushed');
    expect(after.answered).toBe(true);
  });

  it('shows the issues of a blocked row, and of a rejection even before the plan catches up', () => {
    expect(presentRow(row(4, 'blocked'), undefined).issues).toEqual([ISSUE]);
    // Rejected by the push while the plan still said "changes".
    const rejected = presentRow(row(1, 'changes'), result(1, 'rejected'));
    expect(rejected.pill.label).toBe('Rejected');
    expect(rejected.issues).toEqual([ISSUE]);
    expect(rejected.openContent).toBe(true);
  });

  it('offers to open the content only for an issue the content can fix, never for the licence alone', () => {
    const LICENCE = {
      path: '',
      message: 'This organisation has no licence yet. It is read-only. Ask TINNOX to switch it on.',
      code: 'licence_required',
    } as const;
    const forLicence: PushResult = { ...result(1, 'rejected'), issues: [LICENCE] };
    const view = presentRow(row(1, 'changes'), forLicence);
    expect(view.issues).toEqual([LICENCE]);
    expect(view.openContent).toBe(false);
    // With an issue of its own too, the content is still worth opening.
    const both: PushResult = { ...result(1, 'rejected'), issues: [LICENCE, ISSUE] };
    expect(presentRow(row(1, 'changes'), both).openContent).toBe(true);
    expect(presentRow(row(4, 'blocked'), undefined).openContent).toBe(true);
    // A parked screen: nothing in the content to fix either.
    const PARKED = {
      path: 'playlist',
      message: 'This screen is parked.',
      code: 'screen_parked',
    } as const;
    expect(
      presentRow(row(1, 'changes'), { ...result(1, 'rejected'), issues: [PARKED] }).openContent,
    ).toBe(false);
  });

  it('never uses the banned status words or the word display', () => {
    const texts: string[] = [];
    for (const state of PUSH_STATES) texts.push(presentPushState(state).label);
    for (const outcome of PUSH_OUTCOMES) texts.push(presentPushOutcome(outcome).label);
    for (const group of groupRows(PLAN)) texts.push(group.title, group.note);
    for (const count of [0, 1, 5]) {
      texts.push(pushButtonLabel(count, false), pushButtonLabel(count, true), screenCount(count));
      texts.push(pushBlockedReason(count, 0) ?? '');
    }
    const everyOutcome = summariseAttempt({
      requestedIds: [1, 2, 3, 4, 5, 6, 7, 8, 9].map(id),
      results: [
        result(1, 'published'),
        result(2, 'published'),
        result(3, 'unchanged'),
        result(4, 'unchanged'),
        result(5, 'rejected'),
        result(6, 'rejected'),
        result(7, 'skipped'),
        result(8, 'skipped'),
      ],
      failure: apiError(0, 'network_error', false),
    });
    const report = reportAttempt(everyOutcome);
    texts.push(report?.title ?? '', ...(report?.lines ?? []));
    const all = texts.join(' ').toLowerCase();
    expect(all).not.toContain('online');
    expect(all).not.toContain('offline');
    expect(all).not.toContain('display');
  });

  it('says why nothing is waiting, and nothing when something is', () => {
    expect(nothingWaitingNotice(PLAN)).toBeNull();
    expect(nothingWaitingNotice([])).toBeNull();
    const upToDate = nothingWaitingNotice([row(3, 'up_to_date'), row(5, 'nothing_assigned')]);
    expect(upToDate).toMatchObject({ tone: 'ok', title: 'No changes waiting' });
    const blocked = nothingWaitingNotice([row(3, 'up_to_date'), row(4, 'blocked')]);
    expect(blocked?.tone).toBe('warn');
    expect(blocked?.text).toBe('1 screen is blocked. Fix the assigned content, then push.');
    expect(upToDate?.text).toBe(
      'Every screen with content assigned was already given its latest version.',
    );
    expect(nothingWaitingNotice([row(4, 'blocked'), row(6, 'blocked')])?.text).toContain(
      '2 screens are blocked',
    );
    // A parked screen is not told to fix its content, which would not unpark it (section 3.9).
    const parked = (n: number): PushPlanRow => ({ ...row(n, 'blocked'), issues: [PARKED_ISSUE] });
    expect(nothingWaitingNotice([row(3, 'up_to_date'), parked(6)])).toEqual({
      tone: 'warn',
      title: 'Nothing can be pushed right now',
      text: '1 screen is parked, because more screens are connected than licensed. It shows a holding screen 30 days after we e-mail that it is parked.',
    });
    expect(nothingWaitingNotice([parked(6), parked(7), row(4, 'blocked')])?.text).toBe(
      '1 screen is blocked. Fix the assigned content, then push. 2 screens are parked, because more screens are connected than licensed. Each shows a holding screen 30 days after we e-mail that it is parked.',
    );
    const unassigned = nothingWaitingNotice([row(5, 'nothing_assigned')]);
    expect(unassigned?.tone).toBe('info');
    expect(unassigned?.text).toBe(
      'This screen has nothing assigned yet. Assign a playlist, a schedule or a layout to it, then push.',
    );
    expect(
      nothingWaitingNotice([row(5, 'nothing_assigned'), row(6, 'nothing_assigned')])?.text,
    ).toBe(
      'No screen listed here has content assigned yet. Assign a playlist, a schedule or a layout to a screen, then push.',
    );
    for (const notice of [upToDate, blocked, unassigned]) {
      expect(`${notice?.title} ${notice?.text}`.toLowerCase()).not.toMatch(
        /online|offline|display/,
      );
    }
  });

  it('says when a screen was last pushed to', () => {
    const now = Date.parse(PUSHED_AT) + 3 * 3600 * 1000;
    expect(lastPushedLabel(row(1, 'changes'), now)).toBe('Last pushed 3 hours ago');
    expect(lastPushedLabel(row(1, 'changes'), Date.parse(PUSHED_AT))).toBe('Last pushed just now');
    expect(lastPushedLabel(row(2, 'never_pushed'), now)).toBeNull();
    expect(lastPushedLabel({ ...row(1, 'changes'), lastPushedAt: 'not a time' }, now)).toBeNull();
  });

  it('labels the primary button with the number of ticked screens', () => {
    expect(pushButtonLabel(0, false)).toBe('Push to screens');
    expect(pushButtonLabel(1, false)).toBe('Push to 1 screen');
    expect(pushButtonLabel(3, false)).toBe('Push to 3 screens');
    expect(pushButtonLabel(3, true)).toBe('Retry push to 3 screens');
    expect(pushButtonLabel(1, true)).toBe('Retry push to 1 screen');
  });

  it('explains why the button does nothing when nothing is ticked', () => {
    expect(pushBlockedReason(2, 1)).toBeNull();
    expect(pushBlockedReason(2, 0)).toBe('Tick at least one screen to push to.');
    expect(pushBlockedReason(0, 0)).toBe('No screen has changes waiting.');
  });
});

describe('a push asked for outside the dialog ("Push this playlist")', () => {
  const FOYER = { kind: 'playlist', id: PLAYLIST } as const;
  const chosen = (...screens: readonly number[]) => ({ ...FOYER, chosen: screens.map(id) });
  /** The screen as it is once someone else gave it another playlist. */
  const moved = (n: number, state: PushState): PushPlanRow => ({
    ...row(n, state),
    playlist: { id: id(500), name: 'Not ready' },
  });

  it('goes only to the chosen screens that still have the content and wait for it', () => {
    const rows = [...PLAN, moved(6, 'changes'), row(7, 'changes')];
    expect(askedIds(rows, chosen(1, 2, 3, 4, 5, 6))).toEqual([id(1), id(2)]);
    // A screen with a schedule plays the playlist, and its push would send the schedule.
    const scheduled = { ...row(1, 'changes'), schedule: { id: id(501), name: 'Weekdays' } };
    expect(askedIds([scheduled], chosen(1))).toEqual([]);
  });

  it.each([
    ['is blocked', [row(1, 'blocked')], 'warn'],
    ['has something else that waits', [moved(1, 'changes')], 'warn'],
    ['has something else that was pushed', [moved(1, 'up_to_date')], 'warn'],
    ['has nothing now', [row(1, 'nothing_assigned')], 'warn'],
    ['was deleted', [row(7, 'changes')], 'warn'],
    ['is up to date, beside another that waits', [row(1, 'up_to_date'), row(7, 'changes')], 'ok'],
  ] as const)('says what became of it when the chosen screen %s', (_why, rows, tone) => {
    expect(nothingSentNotice(rows, chosen(1))).toMatchObject({
      tone,
      title: tone === 'ok' ? 'Already up to date' : 'Nothing was pushed',
    });
  });

  it('says "already up to date" of one screen and of several', () => {
    const rows = [row(1, 'up_to_date'), row(2, 'up_to_date')];
    expect(nothingSentNotice(rows, chosen(1))?.text).toBe(
      'The screen was already given the latest version.',
    );
    expect(nothingSentNotice(rows, chosen(1, 2))?.text).toBe(
      'The screens you chose were already given the latest version.',
    );
  });

  it('says nothing of that kind while a chosen screen can be pushed to', () => {
    expect(nothingSentNotice(PLAN, chosen(1, 4))).toBeNull();
  });

  it('counts what it left out for the push that goes out by itself, and for its retry only', () => {
    const rows = [...PLAN, moved(6, 'changes')];
    const asked = chosen(1, 2, 3, 4, 6, 77);
    const opened = openDialogState('key-a');
    // Blocked, reassigned and deleted; not the one that is up to date.
    const held = heldBy(opened, rows, asked, [id(1), id(2)], true);
    expect(held).toEqual([id(4), id(6), id(77)]);
    // The plan could not be read, so it did not go out: the first press is the person's.
    expect(heldBy(opened, rows, asked, [id(1), id(2)], false)).toBeUndefined();

    const attempt = { requestedIds: [id(1), id(2)], results: [], held };
    const lost = { ...attempt, failure: apiError(0, 'network_error', false) };
    const retry = afterAttempt(opened, lost, nextKey);
    expect(heldBy(retry, rows, asked, [id(1), id(2)], false)).toEqual(held);
    // Unticked by the person: their choice, not left out.
    const both = withSelection(retry, new Set([id(1), id(2)]));
    const one = withSelection(both, new Set([id(1)]));
    expect(heldBy(one, rows, asked, [id(1)], false)).toEqual(held);
    expect(heldBy(retry, rows, asked, [id(1), id(9)], false)).toBeUndefined();
    // The retry of the person's own push owes none either.
    const own = afterAttempt(opened, { ...lost, held: undefined }, nextKey);
    expect(isRetryOf(own, [id(1)])).toBe(true);
    expect(heldBy(own, rows, asked, [id(1)], false)).toBeUndefined();

    const answered = afterAttempt(
      opened,
      { ...attempt, results: [result(1, 'published'), result(2, 'published')], failure: null },
      nextKey,
    );
    expect(heldBy(answered, rows, asked, [id(2)], false)).toBeUndefined();
  });

  it('keeps counting one it left out that became ready before the retry, until it is up to date', () => {
    const asked = chosen(1, 4);
    const lost = afterAttempt(
      withPlan(openDialogState('key-a'), PLAN, [id(1)]),
      {
        requestedIds: [id(1)],
        results: [],
        failure: apiError(0, 'network_error', false),
        held: [id(4)],
      },
      nextKey,
    );
    expect(isRetryOf(lost, [id(1)])).toBe(true);
    const ready = [row(1, 'changes'), row(4, 'changes')];
    expect(heldBy(lost, ready, asked, [id(1)], false)).toEqual([id(4)]);
    // Pushed by someone else: nothing is owed.
    const pushed = [row(1, 'changes'), row(4, 'up_to_date')];
    expect(heldBy(lost, pushed, asked, [id(1)], false)).toEqual([]);
    // Ticked, then unticked by the person: their choice.
    const ticked = withSelection(withPlan(lost, ready), new Set([id(1), id(4)]));
    const unticked = withSelection(ticked, new Set([id(1)]));
    expect(heldBy(unticked, ready, asked, [id(1)], false)).toEqual([]);
  });

  it('counts for a retry what no push reached, not what the first try pushed or the person unticked', () => {
    const asked = chosen(1, 2, 5, 6, 7, 8);
    const waiting = [1, 2, 5, 6, 7, 8].map((n) => row(n, 'changes'));
    const seeded = withPlan(openDialogState('key-a'), waiting, asked.chosen);
    const partly = afterAttempt(
      seeded,
      {
        requestedIds: asked.chosen,
        // The batch of the others failed, or was never sent.
        results: [result(1, 'published'), result(2, 'unchanged'), result(5, 'reassigned')],
        failure: apiError(0, 'network_error', false),
        held: [],
        rows: seeded.rows,
      },
      nextKey,
    );
    // 8 unticked, then 7 too and ticked again.
    const later = [[6, 7], [6], [6, 7]].reduce(
      (state, ticked) => withSelection(state, new Set(ticked.map(id))),
      partly,
    );
    // All but 6 were given something else; 7 lost its tick for that, 8 by the person before.
    const now = [row(6, 'changes'), ...[1, 2, 5, 7, 8].map((n) => moved(n, 'changes'))];
    const read = withPlan(later, now);
    expect(sorted(read.selected)).toEqual([id(6)]);
    // The server left 5 out of the first try, so nothing reached it either.
    expect(heldBy(read, now, asked, [id(6)], false)).toEqual([id(5), id(7)]);
    // The same when they are gone.
    expect(heldBy(read, [row(6, 'changes')], asked, [id(6)], false)).toEqual([id(5), id(7)]);
  });

  it('drops the tick of a screen that was given something else since, and keeps one set on it later', () => {
    const opened = withPlan(openDialogState('key-a'), [row(1, 'changes'), row(2, 'changes')]);
    const now = [row(1, 'changes'), moved(2, 'changes')];
    const later = withPlan(opened, now);
    expect(sorted(later.selected)).toEqual([id(1)]);
    const ticked = withSelection(later, new Set([id(1), id(2)]));
    expect(sorted(withPlan(ticked, now).selected)).toEqual([id(1), id(2)]);
    // Set for what it showed then, not for what it is given after that.
    expect(sorted(withPlan(ticked, [row(1, 'changes'), row(2, 'changes')]).selected)).toEqual([
      id(1),
    ]);
  });
});
