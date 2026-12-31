import type { LayoutRef, PlaylistSummaryDto } from '@tinnox/contracts';
import { useState } from 'react';
import {
  EVENT_CONTENT_CHOICES,
  EVENT_CONTENT_LABELS,
  EVENT_CONTENT_LEGEND,
  EVENT_CONTENT_SLOT,
  EVENT_LAYOUT_NOTE,
  type EventContentKind,
  layoutButtonName,
  layoutButtonText,
  layoutHref,
  openLayoutText,
  type ScheduleEventDraft,
  type ScheduleEventErrors,
} from '../../lib/schedules.ts';

export interface EventContentOptions {
  readonly event: ScheduleEventDraft;
  readonly errors: ScheduleEventErrors | undefined;
  readonly playlists: readonly PlaylistSummaryDto[];
  /** Names of playlists the schedule uses, for one that is not in `playlists`. */
  readonly knownNames: ReadonlyMap<string, string>;
  /** The editor offers layouts (`offersEventLayouts`). */
  readonly offered: boolean;
  readonly disabled: boolean;
  readonly onChange: (change: Partial<ScheduleEventDraft>, slot: 'playlistId' | 'layoutId') => void;
}

export interface EventContent {
  /** False: there is no choice of kind to show, only the playlist. */
  readonly offered: boolean;
  readonly disabled: boolean;
  readonly kind: EventContentKind;
  readonly legend: string;
  readonly choices: typeof EVENT_CONTENT_CHOICES;
  readonly chooseKind: (kind: EventContentKind) => void;
  readonly playlist: {
    readonly label: string;
    /** '' while none is chosen. */
    readonly value: string;
    readonly options: readonly PlaylistSummaryDto[];
    readonly knownNames: ReadonlyMap<string, string>;
    readonly error: string | undefined;
    readonly choose: (playlistId: string) => void;
  };
  /** The layouts to choose from are read by the picker, each time it opens. */
  readonly layout: {
    readonly label: string;
    readonly id: string | null;
    /** On the button that opens the picker: the chosen layout's name, or what to do. */
    readonly text: string;
    /** That button's accessible name. */
    readonly name: string;
    /** The words of the link to the chosen layout. */
    readonly open: ReturnType<typeof openLayoutText>;
    /** Where "Open layout" leads; null while there is none to open. */
    readonly href: string | null;
    readonly note: string;
    readonly error: string | undefined;
    readonly picking: boolean;
    readonly openPicker: () => void;
    readonly closePicker: () => void;
    readonly choose: (layout: LayoutRef) => void;
  };
}

/** What one event shows, a playlist or a layout, and how that is changed. */
export function useEventContent({
  event,
  errors,
  playlists,
  knownNames,
  offered,
  disabled,
  onChange,
}: EventContentOptions): EventContent {
  const [picking, setPicking] = useState(false);
  return {
    offered,
    disabled,
    kind: event.kind,
    legend: EVENT_CONTENT_LEGEND,
    choices: EVENT_CONTENT_CHOICES,
    chooseKind: (kind) => {
      // The message that goes stale is the one at the picker that goes away.
      if (!disabled) onChange({ kind }, EVENT_CONTENT_SLOT[event.kind]);
    },
    playlist: {
      label: EVENT_CONTENT_LABELS.playlist,
      value: event.playlistId,
      options: playlists,
      knownNames,
      error: errors?.playlistId,
      choose: (playlistId) => {
        if (!disabled) onChange({ playlistId }, 'playlistId');
      },
    },
    layout: {
      label: EVENT_CONTENT_LABELS.layout,
      id: event.layout?.id ?? null,
      text: layoutButtonText(event.layout),
      name: layoutButtonName(event.layout),
      open: openLayoutText(event.layout),
      href: layoutHref(event.layout),
      note: EVENT_LAYOUT_NOTE,
      error: errors?.layoutId,
      picking,
      openPicker: () => {
        if (!disabled) setPicking(true);
      },
      closePicker: () => {
        setPicking(false);
      },
      choose: ({ id, name }) => {
        setPicking(false);
        if (!disabled) onChange({ layout: { id, name } }, 'layoutId');
      },
    },
  };
}
