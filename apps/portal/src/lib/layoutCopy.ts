import { duplicatePlaylistName, type LayoutDto, type LayoutInput } from '@tinnox/contracts';

/** What a copy of a layout is made of. */
export type LayoutOriginal = Pick<LayoutDto, 'name' | 'description' | 'zones'>;

/**
 * The body of `POST /api/layouts` that copies `original`: its description and its zones in order,
 * so the main zone stays first, under the name a duplicated playlist gets. Not in layouts.ts: the
 * API client imports it, and every page loads the client.
 */
export function layoutCopy(original: LayoutOriginal): LayoutInput {
  return {
    name: duplicatePlaylistName(original.name),
    description: original.description,
    zones: original.zones.map(({ playlist, ...zone }) => ({ playlistId: playlist.id, ...zone })),
  };
}
