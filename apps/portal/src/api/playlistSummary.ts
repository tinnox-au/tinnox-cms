/**
 * A playlist summary as the portal holds it (CMS-18, docs/portal-v2/stage-c-web-pages.md 9.3 and
 * 9.7). The routes and the playlist shapes are the contracts' own (`ROUTES.webPages…`,
 * `PlaylistItemDtoSchema`, `PLAYLIST_ITEM_KINDS`); what is the portal's is this one reading:
 * `GET /api/playlists`' summaries list `web` in `kinds` when the playlist holds a web page, and
 * the portal takes it out of `kinds` into `holdsWebPage`, so every page that reads `kinds` sees
 * the four kinds it knows and the layout editor reads `holdsWebPage`.
 */
import { PlaylistSummaryDtoSchema, type PlaylistSummaryDto } from '@tinnox/contracts';
import { z } from 'zod';

/**
 * The contracts' summary without `web` in `kinds`, and whether the playlist holds a web page.
 * Optional, so a summary made by a test simply holds none.
 */
export type PortalPlaylistSummary = PlaylistSummaryDto & {
  readonly holdsWebPage?: boolean;
  /** The playlist holds a map (CMS-117, step 3.4), taken out of `kinds` the same way. */
  readonly holdsWayfinding?: boolean;
};

const PortalPlaylistSummarySchema = PlaylistSummaryDtoSchema.transform(
  ({ kinds, ...rest }): PortalPlaylistSummary => ({
    ...rest,
    kinds: kinds.filter((kind) => kind !== 'web' && kind !== 'wayfinding'),
    holdsWebPage: kinds.includes('web'),
    holdsWayfinding: kinds.includes('wayfinding'),
  }),
);

export const PortalPlaylistListResponseSchema = z
  .object({ items: z.array(PortalPlaylistSummarySchema) })
  .strict();
