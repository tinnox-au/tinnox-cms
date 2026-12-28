import { duplicatePlaylistName, type ScheduleDto, type ScheduleInput } from '@tinnox/contracts';

export type ScheduleOriginal = Pick<
  ScheduleDto,
  'name' | 'description' | 'defaultPlaylist' | 'events'
>;

/** Copy the stored events in priority order, including any whose last day has passed. */
export function scheduleCopy(original: ScheduleOriginal): ScheduleInput {
  return {
    name: duplicatePlaylistName(original.name),
    description: original.description,
    defaultPlaylistId: original.defaultPlaylist.id,
    events: original.events.map(({ playlist, layout, ...rule }) => ({
      playlistId: playlist?.id ?? null,
      layoutId: layout?.id ?? null,
      ...rule,
    })),
  };
}
