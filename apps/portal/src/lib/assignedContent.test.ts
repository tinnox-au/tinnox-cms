import type { DisplayDto, PushPlanRow } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import {
  anyHasOtherContent,
  assignedContent,
  assignmentPatch,
  CONTENT_KIND_LABEL,
  CONTENT_REPLACED_NOTE,
  contentHref,
  planRowContent,
  playlistAssignmentPatch,
} from './assignedContent.ts';
import { ID } from './mediaLibrary.test-support.ts';

const PLAYLIST = { id: ID(1), name: 'Lobby loop' };
const MAIN = { id: ID(2), name: 'Menu' };
const SCHEDULE = { id: ID(3), name: 'Opening hours', defaultPlaylist: PLAYLIST };
const LAYOUT = { id: ID(4), name: 'Menu with band', mainPlaylist: MAIN };

type Assigned = Pick<DisplayDto, 'assignedPlaylist' | 'assignedSchedule' | 'assignedLayout'>;
const NOTHING: Assigned = { assignedPlaylist: null, assignedSchedule: null, assignedLayout: null };

type Row = Pick<PushPlanRow, 'playlist' | 'schedule' | 'layout'>;

describe('assignedContent', () => {
  it('names the one kind of content a screen has, or null', () => {
    expect(assignedContent(NOTHING)).toBeNull();
    expect(assignedContent({ ...NOTHING, assignedPlaylist: PLAYLIST })).toEqual({
      kind: 'playlist',
      id: PLAYLIST.id,
      name: 'Lobby loop',
    });
    expect(assignedContent({ ...NOTHING, assignedSchedule: SCHEDULE })).toEqual({
      kind: 'schedule',
      id: SCHEDULE.id,
      name: 'Opening hours',
    });
    // The main playlist travels with the layout but is not what the screen has assigned.
    expect(assignedContent({ ...NOTHING, assignedLayout: LAYOUT })).toEqual({
      kind: 'layout',
      id: LAYOUT.id,
      name: 'Menu with band',
    });
  });
});

describe('planRowContent', () => {
  const none: Row = { playlist: null, schedule: null, layout: null };

  it('is null for a row with nothing assigned', () => {
    expect(planRowContent(none)).toBeNull();
  });

  it('reads a playlist row as its playlist', () => {
    expect(planRowContent({ ...none, playlist: PLAYLIST })).toEqual({
      kind: 'playlist',
      id: PLAYLIST.id,
      name: 'Lobby loop',
    });
  });

  it('reads a schedule row as its schedule, not its default playlist', () => {
    const row: Row = {
      ...none,
      playlist: PLAYLIST,
      schedule: { id: SCHEDULE.id, name: 'Opening hours' },
    };
    expect(planRowContent(row)).toEqual({
      kind: 'schedule',
      id: SCHEDULE.id,
      name: 'Opening hours',
    });
  });

  it('reads a layout row as its layout, not its main zone playlist', () => {
    const row: Row = { ...none, playlist: MAIN, layout: { id: LAYOUT.id, name: 'Menu with band' } };
    expect(planRowContent(row)).toEqual({ kind: 'layout', id: LAYOUT.id, name: 'Menu with band' });
  });
});

describe('contentHref and labels', () => {
  it('links each kind to its own page', () => {
    expect(contentHref('playlist', ID(1))).toBe(`/playlists/${ID(1)}`);
    expect(contentHref('schedule', ID(3))).toBe(`/schedules/${ID(3)}`);
    expect(contentHref('layout', ID(4))).toBe(`/layouts/${ID(4)}`);
  });

  it('labels each kind', () => {
    expect(CONTENT_KIND_LABEL).toEqual({
      playlist: 'Playlist',
      schedule: 'Schedule',
      layout: 'Layout',
    });
  });
});

describe('anyHasOtherContent', () => {
  const withPlaylist: Assigned = { ...NOTHING, assignedPlaylist: PLAYLIST };
  const withSchedule: Assigned = { ...NOTHING, assignedSchedule: SCHEDULE };
  const withLayout: Assigned = { ...NOTHING, assignedLayout: LAYOUT };

  it('is true when any screen has content of another kind than the one to assign', () => {
    expect(anyHasOtherContent([], 'playlist')).toBe(false);
    expect(anyHasOtherContent([NOTHING, withPlaylist], 'playlist')).toBe(false);
    expect(anyHasOtherContent([NOTHING, withSchedule], 'playlist')).toBe(true);
    expect(anyHasOtherContent([withLayout, NOTHING], 'playlist')).toBe(true);
    expect(anyHasOtherContent([NOTHING, withLayout], 'layout')).toBe(false);
    expect(anyHasOtherContent([NOTHING, withPlaylist], 'layout')).toBe(true);
    expect(anyHasOtherContent([withSchedule, NOTHING], 'layout')).toBe(true);
    expect(anyHasOtherContent([withSchedule, NOTHING], 'schedule')).toBe(false);
    expect(anyHasOtherContent([withSchedule, withLayout], 'schedule')).toBe(true);
  });

  it('says what assigning does to them', () => {
    expect(CONTENT_REPLACED_NOTE).toEqual({
      playlist: 'A screen that has a schedule or a layout gets this playlist instead.',
      schedule: 'A screen that has a playlist or a layout gets this schedule instead.',
      layout: 'A screen that has a playlist or a schedule gets this layout instead.',
    });
  });
});

describe('assignmentPatch (EAX-07, D24)', () => {
  const withSchedule: Assigned = { ...NOTHING, assignedSchedule: SCHEDULE };

  it('sends the one id that was picked: the API clears the other two kinds', () => {
    expect(assignmentPatch(withSchedule, { kind: 'playlist', id: PLAYLIST.id })).toEqual({
      assignedPlaylistId: PLAYLIST.id,
    });
    expect(assignmentPatch(NOTHING, { kind: 'schedule', id: SCHEDULE.id })).toEqual({
      assignedScheduleId: SCHEDULE.id,
    });
    expect(assignmentPatch(withSchedule, { kind: 'layout', id: LAYOUT.id })).toEqual({
      assignedLayoutId: LAYOUT.id,
    });
  });

  it('sends nothing for what the screen has already', () => {
    expect(assignmentPatch(withSchedule, { kind: 'schedule', id: SCHEDULE.id })).toBeNull();
    expect(assignmentPatch(NOTHING, null)).toBeNull();
    expect(
      playlistAssignmentPatch({ ...NOTHING, assignedPlaylist: PLAYLIST }, PLAYLIST.id),
    ).toBeNull();
  });

  it('sends it whatever it is while what the screen has is not known', () => {
    expect(playlistAssignmentPatch(null, PLAYLIST.id)).toEqual({ assignedPlaylistId: PLAYLIST.id });
    expect(playlistAssignmentPatch(null, null)).toEqual({ assignedPlaylistId: null });
  });

  it('"Remove content" clears the kind the screen has, whichever it is', () => {
    expect(assignmentPatch(withSchedule, null)).toEqual({ assignedScheduleId: null });
    expect(assignmentPatch({ ...NOTHING, assignedLayout: LAYOUT }, null)).toEqual({
      assignedLayoutId: null,
    });
    expect(assignmentPatch({ ...NOTHING, assignedPlaylist: PLAYLIST }, null)).toEqual({
      assignedPlaylistId: null,
    });
  });

  it('"No playlist" of the screens list clears a playlist only, never a schedule', () => {
    expect(playlistAssignmentPatch({ ...NOTHING, assignedPlaylist: PLAYLIST }, null)).toEqual({
      assignedPlaylistId: null,
    });
    expect(playlistAssignmentPatch(withSchedule, null)).toBeNull();
  });
});
