/**
 * What a screen has assigned: a playlist, a schedule or a layout (docs/portal-v2/stage-b.md,
 * slice 4, section 7). Pure functions, no DOM. One place reads the three fields, so a page
 * that names, links or compares a screen's content needs no branch per kind.
 */
import type { DisplayDto, PushPlanRow } from '@tinnox/contracts';
import { patchOf, type ChangedFields } from './patchOf.ts';

export type ContentKind = 'playlist' | 'schedule' | 'layout';

export interface ContentRef {
  readonly kind: ContentKind;
  readonly id: string;
  readonly name: string;
}

/** The Record makes TypeScript ask for a fourth kind. */
export const CONTENT_KIND_LABEL: Record<ContentKind, string> = {
  playlist: 'Playlist',
  schedule: 'Schedule',
  layout: 'Layout',
};

function ref(kind: ContentKind, named: { readonly id: string; readonly name: string }): ContentRef {
  return { kind, id: named.id, name: named.name };
}

/** What a screen has assigned, or null. At most one of the three is set. */
export function assignedContent(
  display: Pick<DisplayDto, 'assignedPlaylist' | 'assignedSchedule' | 'assignedLayout'>,
): ContentRef | null {
  if (display.assignedLayout !== null) return ref('layout', display.assignedLayout);
  if (display.assignedSchedule !== null) return ref('schedule', display.assignedSchedule);
  if (display.assignedPlaylist !== null) return ref('playlist', display.assignedPlaylist);
  return null;
}

/** Whether two are the same content, or both nothing. */
export function sameContent(
  a: Pick<ContentRef, 'kind' | 'id'> | null,
  b: Pick<ContentRef, 'kind' | 'id'> | null,
): boolean {
  return a?.kind === b?.kind && a?.id === b?.id;
}

/**
 * What a push-plan row is about: its layout, else its schedule, else its playlist; null for
 * nothing assigned. A row of a layout or a schedule also carries a playlist (the main zone's
 * or the default), so the container wins.
 */
export function planRowContent(
  row: Pick<PushPlanRow, 'playlist' | 'schedule' | 'layout'>,
): ContentRef | null {
  if (row.layout !== null) return ref('layout', row.layout);
  if (row.schedule !== null) return ref('schedule', row.schedule);
  if (row.playlist !== null) return ref('playlist', row.playlist);
  return null;
}

/** `/playlists/:id`, `/schedules/:id` or `/layouts/:id`. */
export function contentHref(kind: ContentKind, id: string): string {
  return `/${kind}s/${id}`;
}

/** The sentence an assign dialog adds when a screen it is about has content of another kind. */
export const CONTENT_REPLACED_NOTE: Record<ContentKind, string> = {
  playlist: 'A screen that has a schedule or a layout gets this playlist instead.',
  schedule: 'A screen that has a playlist or a layout gets this schedule instead.',
  layout: 'A screen that has a playlist or a schedule gets this layout instead.',
};

/** What every dialog that assigns a schedule or a layout says of the players. */
export const PLAYER_NOTE: Record<Exclude<ContentKind, 'playlist'>, string> = {
  schedule: "Screens need player 0.4.0 or later to play a schedule's events.",
  layout: 'Screens need player 0.5.0 or later to show a layout.',
};

/** True when any of the screens has content of another kind: assigning `kind` replaces it. */
export function anyHasOtherContent(
  displays: readonly Pick<DisplayDto, 'assignedPlaylist' | 'assignedSchedule' | 'assignedLayout'>[],
  kind: ContentKind,
): boolean {
  return displays.some((display) => {
    const content = assignedContent(display);
    return content !== null && content.kind !== kind;
  });
}

type Assigned = Pick<DisplayDto, 'assignedPlaylist' | 'assignedSchedule' | 'assignedLayout'>;

/** The three assignment ids of `PATCH /api/displays/:id`. */
interface AssignmentFields {
  readonly assignedPlaylistId: string | null;
  readonly assignedScheduleId: string | null;
  readonly assignedLayoutId: string | null;
}

const NOTHING_ASSIGNED: AssignmentFields = {
  assignedPlaylistId: null,
  assignedScheduleId: null,
  assignedLayoutId: null,
};

/** What a screen has assigned when that is not known: no id, and not "nothing" either. */
const UNKNOWN_ID = '';

/**
 * The body that assigns the playlist `playlistId` to the screen, or null for none, or null when
 * the screen has that already. Null removes a playlist only: a schedule or a layout stays.
 * `display` null: what the screen has is not known, so there is always a body.
 */
export function playlistAssignmentPatch(
  display: Assigned | null,
  playlistId: string | null,
): ChangedFields<Pick<AssignmentFields, 'assignedPlaylistId'>> | null {
  return patchOf(
    { assignedPlaylistId: display === null ? UNKNOWN_ID : (display.assignedPlaylist?.id ?? null) },
    { assignedPlaylistId: playlistId },
  );
}

/**
 * The body that assigns `next` to the screen, or null when the screen has it already (D24: only
 * what changed is sent). A playlist, a schedule or a layout is sent alone, compared with what the
 * screen has of that kind: the API clears the other two kinds when it is sent one id (the
 * contract), so the body is the one key the person picked. Null ("Remove content") clears the
 * kind the screen has, whichever it is.
 */
export function assignmentPatch(
  display: Assigned,
  next: Pick<ContentRef, 'kind' | 'id'> | null,
): ChangedFields<AssignmentFields> | null {
  if (next === null) {
    return patchOf(
      {
        assignedPlaylistId: display.assignedPlaylist?.id ?? null,
        assignedScheduleId: display.assignedSchedule?.id ?? null,
        assignedLayoutId: display.assignedLayout?.id ?? null,
      },
      NOTHING_ASSIGNED,
    );
  }
  switch (next.kind) {
    case 'playlist':
      return playlistAssignmentPatch(display, next.id);
    case 'schedule':
      return patchOf(
        { assignedScheduleId: display.assignedSchedule?.id ?? null },
        { assignedScheduleId: next.id },
      );
    case 'layout':
      return patchOf(
        { assignedLayoutId: display.assignedLayout?.id ?? null },
        { assignedLayoutId: next.id },
      );
  }
}
