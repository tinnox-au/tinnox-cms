import type { PushPlanResponse, PushPlanRow, PushState } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { ApiRequestError } from '../api/client.ts';
import type { AskedContent } from './pushDialog.ts';
import {
  alreadyAssigned,
  alreadyHasNote,
  assignConfirmLabel,
  assignNote,
  assignPushView,
  assignResultNote,
  assignResultTitle,
  canPushAfterAssign,
  deleteConfirmLabel,
  deletedNote,
  deletedToast,
  deleteFailureText,
  deleteFailureTitle,
  deleteQuestion,
  deleteRetryItems,
  duplicatedToast,
  failureText,
  isInUseRefusal,
  mergeDeleteRetry,
  moreNamesLine,
  pushThisLabel,
  pushThisNote,
  refusalNames,
  screenWording,
  startTicked,
} from './playlistsListActions.ts';

const PLAYLIST = '11111111-1111-4111-8111-111111111111';
const OTHER_PLAYLIST = '22222222-2222-4222-8222-222222222222';
const ASSIGNED = { kind: 'playlist', id: PLAYLIST } as const;
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function inUse(screens: readonly string[]): ApiRequestError {
  return new ApiRequestError({
    status: 409,
    code: 'playlist_in_use',
    message: 'This playlist is assigned to a display. Assign other content to the display first.',
    details: screens.map((name) => ({ path: 'display', message: name })),
    fromApi: true,
  });
}

function usedBySchedules(schedules: readonly string[]): ApiRequestError {
  return new ApiRequestError({
    status: 409,
    code: 'playlist_in_use',
    message: 'This playlist is used by a schedule. Choose another playlist in the schedule first.',
    details: schedules.map((name) => ({ path: 'schedule', message: name })),
    fromApi: true,
  });
}

function usedByLayouts(layouts: readonly string[]): ApiRequestError {
  return new ApiRequestError({
    status: 409,
    code: 'playlist_in_use',
    message: 'This playlist is used by a layout. Choose another playlist in the layout first.',
    details: layouts.map((name) => ({ path: 'layout', message: name })),
    fromApi: true,
  });
}

function row(
  displayId: string,
  state: PushState,
  playlistId: string | null,
  scheduleId: string | null = null,
  layoutId: string | null = null,
): PushPlanRow {
  return {
    display: { id: displayId, name: `Screen ${displayId.slice(0, 1)}` },
    playlist: playlistId === null ? null : { id: playlistId, name: 'Loop' },
    schedule: scheduleId === null ? null : { id: scheduleId, name: 'Opening hours' },
    layout: layoutId === null ? null : { id: layoutId, name: 'Menu band' },
    state,
    issues:
      state === 'blocked'
        ? [{ code: 'playlist_empty', path: '', message: 'The playlist has no items.' }]
        : [],
    lastPushedAt: null,
  };
}

function plan(...items: PushPlanRow[]): PushPlanResponse {
  return {
    items,
    pendingCount: items.filter((item) => item.state === 'changes' || item.state === 'never_pushed')
      .length,
  };
}

describe('the portal’s word for the object', () => {
  it('puts an API message into it and leaves the rest alone', () => {
    expect(screenWording('The display was not found.')).toBe('The screen was not found.');
    expect(screenWording('Displays of another site')).toBe('Screens of another site');
    expect(screenWording('assigned to 2 displays')).toBe('assigned to 2 screens');
    expect(screenWording('The displayed name is too long')).toBe('The displayed name is too long');
    expect(screenWording('The playlist was not found.')).toBe('The playlist was not found.');
  });
});

describe('what a failed request says', () => {
  it('gives the API message and its code', () => {
    const error = new ApiRequestError({
      status: 404,
      code: 'not_found',
      message: 'The display was not found.',
      fromApi: true,
    });
    expect(failureText(error)).toEqual({ message: 'The screen was not found.', code: 'not_found' });
  });

  it('has no code for anything else', () => {
    expect(failureText(new Error('boom'))).toEqual({ message: 'boom', code: null });
    expect(failureText('odd')).toEqual({ message: 'An unexpected error occurred.', code: null });
  });
});

describe('a playlist that was not deleted', () => {
  it('names the screens that have it assigned and says what to do', () => {
    expect(deleteFailureText(inUse(['Foyer']), 1)).toEqual({
      message: 'Assigned to Foyer.',
      code: 'playlist_in_use',
      hint: 'Assign other content to that screen, then delete the playlist.',
      inUse: true,
      refusedBy: 'display',
    });
    expect(deleteFailureText(inUse(['Foyer', 'Lift lobby', 'Window']), 3)).toMatchObject({
      message: 'Assigned to Foyer, Lift lobby and Window.',
      hint: 'Assign other content to those screens, then delete the playlist.',
    });
  });

  it('names the schedules that use it and says what to do', () => {
    expect(deleteFailureText(usedBySchedules(['Opening hours']), 0)).toEqual({
      message: 'Used by the schedule Opening hours.',
      code: 'playlist_in_use',
      hint: 'Choose another playlist in that schedule, then delete the playlist.',
      inUse: true,
      refusedBy: 'schedule',
    });
    // The count of screens says nothing about schedules: no "and 3 more".
    expect(deleteFailureText(usedBySchedules(['Opening hours', 'Weekend']), 3)).toMatchObject({
      message: 'Used by the schedules Opening hours and Weekend.',
      hint: 'Choose another playlist in those schedules, then delete the playlist.',
    });
  });

  it('names the layouts that use it and says what to do', () => {
    expect(deleteFailureText(usedByLayouts(['Menu band']), 0)).toEqual({
      message: 'Used by the layout Menu band.',
      code: 'playlist_in_use',
      hint: 'Choose another playlist in that layout, then delete the playlist.',
      inUse: true,
      refusedBy: 'layout',
    });
    expect(deleteFailureText(usedByLayouts(['Menu band', 'Lobby']), 3)).toMatchObject({
      message: 'Used by the layouts Menu band and Lobby.',
      hint: 'Choose another playlist in those layouts, then delete the playlist.',
      refusedBy: 'layout',
    });
    expect(isInUseRefusal(usedByLayouts(['Menu band']))).toBe(true);
  });

  it('reads the names of one kind from the details of a refusal', () => {
    const details = [
      { path: 'display', message: 'Foyer' },
      { path: 'schedule', message: 'Opening hours' },
      { path: 'layout', message: 'Menu band' },
      { path: 'display', message: '  ' },
      { path: 'display', message: 'Lift lobby' },
      { path: 'name', message: 'not a name' },
    ];
    expect(refusalNames(details, 'display')).toEqual(['Foyer', 'Lift lobby']);
    expect(refusalNames(details, 'schedule')).toEqual(['Opening hours']);
    expect(refusalNames(details, 'layout')).toEqual(['Menu band']);
    expect(refusalNames([], 'display')).toEqual([]);
  });

  it('says that there are more screens than the five the server names', () => {
    const five = ['A', 'B', 'C', 'D', 'E'];
    expect(deleteFailureText(inUse(five), 8).message).toBe('Assigned to A, B, C, D, E and 3 more.');
    // A count that is older than the refusal never takes screens away.
    expect(deleteFailureText(inUse(five), 2).message).toBe('Assigned to A, B, C, D and E.');
  });

  it('still explains a refusal that names no screen', () => {
    // The refusal of a delete that raced an assignment: a screen, a schedule or a layout, unnamed.
    expect(deleteFailureText(inUse([]), 0)).toEqual({
      message: 'A screen has this playlist assigned, or a schedule or a layout uses it.',
      code: 'playlist_in_use',
      hint: 'Assign other content to the screen, or choose another playlist in the schedule or layout, then delete the playlist.',
      inUse: true,
      refusedBy: 'display',
    });
  });

  it('shows any other failure with the server’s message and code, and no hint', () => {
    const gone = new ApiRequestError({
      status: 404,
      code: 'not_found',
      message: 'The playlist was not found.',
      fromApi: true,
    });
    expect(deleteFailureText(gone, 0)).toEqual({
      message: 'The playlist was not found.',
      code: 'not_found',
      hint: null,
      inUse: false,
      refusedBy: null,
    });
  });

  it('words the question, the button, the result and the toast by how many there are', () => {
    expect(deleteQuestion(1)).toBe('Delete this playlist?');
    expect(deleteQuestion(4)).toBe('Delete 4 playlists?');
    expect(deleteConfirmLabel(1)).toBe('Delete playlist');
    expect(deleteConfirmLabel(4)).toBe('Delete 4 playlists');
    expect(deleteFailureTitle(1, 1)).toBe('The playlist was not deleted');
    expect(deleteFailureTitle(2, 5)).toBe('2 of 5 playlists were not deleted');
    expect(deleteFailureTitle(5, 5)).toBe('None of the 5 playlists were deleted');
    expect(deletedNote(0)).toBeNull();
    expect(deletedNote(1)).toBe('1 playlist was deleted.');
    expect(deletedNote(3)).toBe('3 playlists were deleted.');
    expect(deletedToast(['Foyer loop'])).toBe('“Foyer loop” was deleted');
    expect(deletedToast(['a', 'b'])).toBe('2 playlists deleted');
    expect(duplicatedToast('Copy of Foyer loop')).toBe('Duplicated as “Copy of Foyer loop”');
  });
});

describe('the names a refusal leaves out', () => {
  it('counts them, one or several', () => {
    expect(moreNamesLine(5, 6)).toBe('and 1 more');
    expect(moreNamesLine(5, 12)).toBe('and 7 more');
  });

  it('says nothing when all are named, when the count is older, or when none is named', () => {
    expect(moreNamesLine(5, 5)).toBeNull();
    expect(moreNamesLine(2, 1)).toBeNull();
    expect(moreNamesLine(0, 12)).toBeNull();
  });
});

describe('trying a delete again', () => {
  const offline = () =>
    new ApiRequestError({
      status: 0,
      code: 'network_error',
      message: 'The server could not be reached.',
      fromApi: false,
    });
  const alpha = { name: 'Alpha' };
  const bravo = { name: 'Bravo' };
  const charlie = { name: 'Charlie' };

  it('tells an in-use refusal from any other failure', () => {
    expect(isInUseRefusal(inUse(['Foyer']))).toBe(true);
    expect(isInUseRefusal(usedBySchedules(['Opening hours']))).toBe(true);
    expect(isInUseRefusal(offline())).toBe(false);
    expect(isInUseRefusal(new Error('boom'))).toBe(false);
  });

  it('offers nothing to repeat when every failure is an in-use refusal', () => {
    expect(deleteRetryItems([{ item: alpha, error: inUse(['Foyer']) }])).toEqual([]);
    expect(deleteRetryItems([{ item: alpha, error: usedBySchedules(['Opening hours']) }])).toEqual(
      [],
    );
  });

  it('repeats only the failures that another attempt could change', () => {
    const failed = [
      { item: alpha, error: inUse(['Foyer']) },
      { item: bravo, error: offline() },
      { item: charlie, error: new Error('boom') },
    ];
    expect(deleteRetryItems(failed)).toEqual([bravo, charlie]);
  });

  it('keeps the in-use refusals after a retry, in the earlier order', () => {
    const refusal = inUse(['Foyer']);
    const again = offline();
    const merged = mergeDeleteRetry(
      {
        done: [],
        failed: [
          { item: alpha, error: refusal },
          { item: bravo, error: offline() },
          { item: charlie, error: offline() },
        ],
      },
      { done: [{ item: bravo, result: null }], failed: [{ item: charlie, error: again }] },
    );
    expect(merged.done.map((entry) => entry.item)).toEqual([bravo]);
    expect(merged.failed).toEqual([
      { item: alpha, error: refusal },
      { item: charlie, error: again },
    ]);
    expect(deleteRetryItems(merged.failed)).toEqual([charlie]);
  });
});

describe('assigning a playlist to screens', () => {
  it('words the button by how many screens are chosen', () => {
    expect(assignConfirmLabel(0)).toBe('Assign to screens');
    expect(assignConfirmLabel(1)).toBe('Assign to 1 screen');
    expect(assignConfirmLabel(3)).toBe('Assign to 3 screens');
  });

  it('titles the result honestly', () => {
    expect(assignResultTitle('playlist', 3, 0)).toBe('Playlist assigned');
    expect(assignResultTitle('playlist', 2, 1)).toBe('Assigned to 2 of 3 screens');
    expect(assignResultTitle('playlist', 0, 1)).toBe('The playlist was not assigned');
    expect(assignResultTitle('playlist', 0, 4)).toBe(
      'The playlist was not assigned to any of the 4 screens',
    );
    expect(assignResultTitle('layout', 3, 0)).toBe('Layout assigned');
    // Every chosen screen had it already, and the push that was asked for is not allowed any more.
    expect(assignResultTitle('layout', 0, 0)).toBe('Nothing was pushed');
    expect(assignResultTitle('layout', 1, 1, true)).toBe('Some changes could not be confirmed');
    expect(assignResultTitle('layout', 0, 4)).toBe(
      'The layout was not assigned to any of the 4 screens',
    );
  });

  it('says in the picker what it replaces, and for a layout which player it needs', () => {
    const none = { assignedPlaylist: null, assignedSchedule: null, assignedLayout: null };
    const loop = { ...none, assignedPlaylist: { id: PLAYLIST, name: 'Loop' } };
    const replaces = 'that each chosen screen has now. Nothing changes on a screen until you push.';
    expect(assignNote('playlist', [none, loop])).toBe(`replaces the playlist ${replaces}`);
    expect(assignNote('layout', [none])).toBe(
      `replaces the layout ${replaces} Screens need player 0.5.0 or later to show a layout.`,
    );
    expect(assignNote('layout', [none, loop])).toBe(
      `replaces the layout ${replaces} A screen that has a playlist or a schedule gets this layout instead. Screens need player 0.5.0 or later to show a layout.`,
    );
  });

  it('offers only the screens that do not have it, whatever else they have', () => {
    const layout = { id: C, name: 'Menu band', mainPlaylist: { id: PLAYLIST, name: 'Loop' } };
    const banded = { assignedPlaylist: null, assignedSchedule: null, assignedLayout: layout };
    expect(alreadyAssigned(banded, { kind: 'layout', id: C })).toBe('Already has this layout');
    expect(alreadyAssigned(banded, { kind: 'layout', id: A })).toBeNull();
    expect(alreadyAssigned(banded, ASSIGNED)).toBeNull();
    const looped = { ...banded, assignedLayout: null, assignedPlaylist: layout.mainPlaylist };
    expect(alreadyAssigned(looped, ASSIGNED)).toBe('Already has this playlist');
  });

  it('says how many were assigned, how many had it already, and that a push is still needed', () => {
    expect(assignResultNote('Foyer loop', 0, 0)).toBeNull();
    expect(assignResultNote('Foyer loop', 0, 2)).toBeNull();
    expect(assignResultNote('Foyer loop', 1, 0)).toBe(
      '“Foyer loop” was assigned to 1 screen. Nothing changes on a screen until you push.',
    );
    expect(assignResultNote('Foyer loop', 2, 1)).toBe(
      '“Foyer loop” was assigned to 2 screens. 1 other screen had it already. Nothing changes on a screen until you push.',
    );
    expect(assignResultNote('Foyer loop', 1, 3)).toContain('3 other screens had it already.');
  });
});

describe('"Push this playlist": choosing the screens', () => {
  /** The screens of a plan as the list of screens gives them. */
  const listed = ({ items }: PushPlanResponse) =>
    items.map(({ display, playlist, schedule, layout }) => {
      const main = playlist ?? { id: PLAYLIST, name: 'Loop' };
      return {
        id: display.id,
        assignedPlaylist: schedule === null && layout === null ? playlist : null,
        assignedSchedule: schedule && { ...schedule, defaultPlaylist: main },
        assignedLayout: layout && { ...layout, mainPlaylist: main },
      };
    });
  const parked = (id: string): PushPlanRow => ({
    ...row(id, 'blocked', PLAYLIST),
    issues: [{ code: 'screen_parked', path: 'playlist', message: 'This screen is parked.' }],
  });

  it('names the button by what the press does', () => {
    expect(pushThisLabel('playlist', true)).toBe('Push this playlist');
    expect(pushThisLabel('layout', true)).toBe('Push this layout');
    expect(pushThisLabel('schedule', true)).toBe('Push this schedule');
    expect(pushThisLabel('layout', false)).toBe('Assign to screens');
  });

  it('says that ticked screens lose what they have, also content of another kind', () => {
    const none = { assignedPlaylist: null, assignedSchedule: null, assignedLayout: null };
    const loop = { ...none, assignedPlaylist: { id: PLAYLIST, name: 'Loop' } };
    expect(pushThisNote('playlist', [none, loop])).toBe(
      'Each screen you tick gets this playlist in place of what it has now. A screen changes when its player has downloaded and verified it.',
    );
    expect(pushThisNote('layout', [loop])).toContain(
      'A screen that has a playlist or a schedule gets this layout instead. Screens need player 0.5.0',
    );
    expect(pushThisNote('schedule', [loop])).toContain(
      'A screen that has a playlist or a layout gets this schedule instead. Screens need player 0.4.0',
    );
  });

  it.each([
    ['changes', 'Has this playlist, changes waiting', false],
    ['never_pushed', 'Has this playlist, not pushed yet', false],
    ['up_to_date', 'Already up to date', true],
    ['nothing_assigned', 'Has this playlist', false],
  ] as const)('says of a screen that has it already, in the state %s: %s', (state, note, held) => {
    expect(alreadyHasNote('playlist', row(A, state, PLAYLIST))).toEqual({ note, held });
  });

  it('says why a push would do nothing for one that is blocked or parked', () => {
    const blocked = {
      ...row(A, 'blocked', PLAYLIST),
      issues: [{ code: 'media_not_ready', path: '', message: 'A video is still being prepared.' }],
    } as PushPlanRow;
    expect(alreadyHasNote('layout', blocked)).toEqual({
      note: 'Has this layout. Blocked: A video is still being prepared.',
      held: true,
    });
    expect(alreadyHasNote('playlist', parked(A))).toEqual({
      note: 'Has this playlist. Parked: nothing new can be pushed to it',
      held: true,
    });
  });

  it('lets a screen that has it be ticked when the push plan is not known', () => {
    expect(alreadyHasNote('playlist', undefined)).toEqual({
      note: 'Has this playlist',
      held: false,
    });
    expect(startTicked(null, ASSIGNED, [])).toEqual([]);
  });

  it('ticks the screens that wait for its latest changes, and no screen that has something else', () => {
    const items = plan(
      row(A, 'changes', PLAYLIST),
      row(B, 'never_pushed', PLAYLIST),
      row(C, 'up_to_date', PLAYLIST),
      row('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'changes', OTHER_PLAYLIST),
      // It plays the playlist through a layout: ticked, it would lose the layout.
      row('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'changes', PLAYLIST, null, C),
    );
    expect(startTicked(items, ASSIGNED, listed(items))).toEqual([A, B]);
  });

  it('ticks the only screen of an organisation, unless it is parked or has content of another kind', () => {
    const ticked = (only: PushPlanRow, content: AskedContent = ASSIGNED) =>
      startTicked(plan(only), content, listed(plan(only)));
    expect(ticked(row(A, 'up_to_date', OTHER_PLAYLIST))).toEqual([A]);
    expect(ticked(row(A, 'nothing_assigned', null))).toEqual([A]);
    expect(ticked(parked(A))).toEqual([]);
    expect(ticked(row(A, 'changes', PLAYLIST, B))).toEqual([]);
    expect(ticked(row(A, 'changes', PLAYLIST, null, C))).toEqual([]);
    expect(ticked(row(A, 'up_to_date', PLAYLIST), { kind: 'layout', id: C })).toEqual([]);
  });

  it('ticks none that the list shows with something else than the plan', () => {
    const scheduled = listed(plan(row(A, 'changes', PLAYLIST, B)));
    const both = plan(row(A, 'changes', PLAYLIST), row(B, 'changes', PLAYLIST));
    const second = listed(plan(row(B, 'changes', PLAYLIST)));
    expect(startTicked(both, ASSIGNED, [...scheduled, ...second])).toEqual([B]);
    // Nor the only screen, whichever of the two is older, nor one of two that the plan lacks.
    expect(startTicked(plan(row(A, 'nothing_assigned', null)), ASSIGNED, scheduled)).toEqual([]);
    expect(startTicked(plan(row(A, 'changes', PLAYLIST)), ASSIGNED, scheduled)).toEqual([]);
    const free = listed(plan(row(A, 'nothing_assigned', null)));
    expect(
      startTicked(plan(row(A, 'nothing_assigned', null)), ASSIGNED, [...free, ...second]),
    ).toEqual([]);
  });
});

describe('the push state after an assignment', () => {
  it('knows nothing before the plan has been read', () => {
    const view = assignPushView([A, B], null, ASSIGNED);
    expect(view.known).toBe(false);
    expect(view.stateById.size).toBe(0);
    expect(view.waitingIds).toEqual([]);
    expect(canPushAfterAssign(2, view)).toBe(true);
  });

  it('ignores a plan that is older than the assignment', () => {
    // The plan still shows the playlist the screen had before.
    const stale = plan(row(A, 'up_to_date', OTHER_PLAYLIST), row(B, 'nothing_assigned', null));
    const view = assignPushView([A, B], stale, ASSIGNED);
    expect(view.known).toBe(false);
    expect(view.stateById.size).toBe(0);
    expect(canPushAfterAssign(2, view)).toBe(true);
  });

  it('reads the state of each screen once the plan shows the assignment', () => {
    const fresh = plan(
      row(A, 'changes', PLAYLIST),
      row(B, 'never_pushed', PLAYLIST),
      row(C, 'up_to_date', PLAYLIST),
    );
    const view = assignPushView([C, B, A], fresh, ASSIGNED);
    expect(view.known).toBe(true);
    expect(view.stateById.get(C)).toBe('up_to_date');
    expect(view.waitingIds).toEqual([B, A]);
    expect(canPushAfterAssign(3, view)).toBe(true);
  });

  it('names the screens blocked only because they are parked (parked screens, section 3.9)', () => {
    const parked: PushPlanRow = {
      ...row(A, 'blocked', PLAYLIST),
      issues: [{ code: 'screen_parked', path: 'playlist', message: 'This screen is parked.' }],
    };
    const view = assignPushView([A, B], plan(parked, row(B, 'blocked', PLAYLIST)), ASSIGNED);
    expect(view.stateById.get(A)).toBe('blocked');
    expect([...view.parkedIds]).toEqual([A]);
  });

  it('is partly known while only some rows have caught up', () => {
    const mixed = plan(row(A, 'changes', PLAYLIST), row(B, 'up_to_date', OTHER_PLAYLIST));
    const view = assignPushView([A, B], mixed, ASSIGNED);
    expect(view.known).toBe(false);
    expect(view.stateById.get(A)).toBe('changes');
    expect(view.stateById.has(B)).toBe(false);
    expect(view.waitingIds).toEqual([A]);
  });

  it('does not take the row of a schedule for the playlist assigned over it', () => {
    // Read before the assignment: the screen still had a schedule whose default playlist is
    // the one now assigned, and that schedule was up to date.
    const stale = plan(row(A, 'up_to_date', PLAYLIST, C), row(B, 'changes', PLAYLIST));
    const view = assignPushView([A, B], stale, ASSIGNED);
    expect(view.known).toBe(false);
    expect(view.stateById.has(A)).toBe(false);
    expect(view.stateById.get(B)).toBe('changes');
    expect(canPushAfterAssign(2, assignPushView([A], stale, ASSIGNED))).toBe(true);
  });

  it('does not take the row of a layout whose main zone is the playlist assigned over it', () => {
    // Read before the assignment: the row of a layout carries its main zone's playlist.
    const stale = plan(row(A, 'up_to_date', PLAYLIST, null, C), row(B, 'changes', PLAYLIST));
    const view = assignPushView([A, B], stale, ASSIGNED);
    expect(view.known).toBe(false);
    expect(view.stateById.has(A)).toBe(false);
    expect(view.stateById.get(B)).toBe('changes');
  });

  it('reads the row of a layout once it names that layout, whatever its main zone plays', () => {
    const fresh = plan(row(A, 'changes', PLAYLIST, null, C), row(B, 'up_to_date', PLAYLIST));
    const view = assignPushView([A, B], fresh, { kind: 'layout', id: C });
    expect(view.waitingIds).toEqual([A]);
    // B still has the playlist it had before.
    expect(view.known).toBe(false);
  });

  it('does not offer a push when nothing is waiting', () => {
    const blocked = plan(row(A, 'blocked', PLAYLIST), row(B, 'up_to_date', PLAYLIST));
    const view = assignPushView([A, B], blocked, ASSIGNED);
    expect(view.known).toBe(true);
    expect(view.waitingIds).toEqual([]);
    expect(canPushAfterAssign(2, view)).toBe(false);
  });

  it('never offers a push when no screen was assigned', () => {
    expect(canPushAfterAssign(0, assignPushView([], null, ASSIGNED))).toBe(false);
  });
});

describe('wording', () => {
  it('never calls a screen a display, and never says a screen is online', () => {
    const texts = [
      deleteFailureText(inUse(['Foyer']), 1).message,
      deleteFailureText(inUse(['Foyer']), 1).hint ?? '',
      deleteFailureText(inUse([]), 0).message,
      deleteFailureText(usedBySchedules(['Opening hours']), 0).message,
      deleteFailureText(usedBySchedules(['Opening hours']), 0).hint ?? '',
      deleteFailureText(usedByLayouts(['Menu band']), 0).message,
      deleteFailureText(usedByLayouts(['Menu band']), 0).hint ?? '',
      failureText(inUse(['Foyer'])).message,
      assignConfirmLabel(0),
      pushThisLabel('playlist', true),
      pushThisNote('playlist', []),
      alreadyHasNote('playlist', row(A, 'changes', PLAYLIST)).note,
      assignConfirmLabel(2),
      assignResultTitle('playlist', 1, 1),
      assignResultTitle('playlist', 0, 2),
      assignResultNote('Loop', 2, 1) ?? '',
    ];
    for (const text of texts) expect(text).not.toMatch(/display|online|offline/i);
  });
});
