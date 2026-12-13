/**
 * What the portal assumes of the web page API (CMS-18, docs/portal-v2/stage-c-web-pages.md,
 * section 9.7 "As built, step 7"). Step 1's contracts give the web page's own shapes
 * (`WebPageDtoSchema`, `webPageCreateSchema`, `webPagePatchSchema`); they name no route, and the
 * playlist shapes there cannot hold a web page yet. Everything the portal needs beyond them is
 * here, in this one file, so that step 3 builds exactly this, moves it into `@tinnox/contracts`
 * (`ROUTES`, `PlaylistItemDtoSchema`, `PLAYLIST_ITEM_KINDS`) and deletes the file:
 *
 * - `GET /api/web-pages`: `WebPageListResponseSchema`, every web page of the organisation, for
 *   every role (`org.read`). Still answers while the organisation's switch is off (section 4.2:
 *   pages already stored stay listed).
 * - `POST /api/web-pages`: `webPageCreateSchema` in, 201 with the `WebPageDto` (`content.write`).
 * - `GET /api/web-pages/:id`: the `WebPageDto`. Not called by the portal today.
 * - `PATCH /api/web-pages/:id`: `webPagePatchSchema` in, only the fields that changed (D24), the
 *   `WebPageDto` back (`content.write`).
 * - `DELETE /api/web-pages/:id`: 204, or 409 `app_in_use` with one detail per playlist that holds
 *   it (`path: 'playlist'`, `message`: its name), as an app (`content.delete`). Answers while the
 *   organisation's switch is off too, so stored addresses (which may be secret links) can be
 *   removed; `POST` and `PATCH` are refused while it is off.
 * - A playlist save that adds a web item while the switch is off is refused 400
 *   `validation_failed` with a detail at that item's path (`items.<n>`); a playlist whose web items
 *   are unchanged still saves. The editor shows the refusal in its save notice, with the server's
 *   message and code, as it shows every refused save; it does not yet place a detail at the item.
 *   Step 3 confirms or changes this.
 * - A refused address is 400 `validation_failed` with a detail at `url` whose message is one of
 *   `WEB_ADDRESS_PROBLEM_MESSAGES`.
 * - A playlist item that shows a web page is sent as an app item (`{ appId, durationMs }`, the
 *   web page's id) and read back as `PlaylistWebItemDtoSchema`: the app item's fields with the
 *   web page under `webPage` instead of an `AppDto` under `app`.
 * - A playlist summary's `kinds` lists `web` after `app` when the playlist holds a web page.
 */
import {
  AppIdSchema,
  PLAYLIST_ITEM_KINDS,
  PlaylistDtoSchema,
  PlaylistItemDtoSchema,
  PlaylistItemIdSchema,
  PlaylistSummaryDtoSchema,
  WebPageDtoSchema,
  type PlaylistSummaryDto,
} from '@tinnox/contracts';
import { z } from 'zod';

const enc = encodeURIComponent;

/** The routes of section 9.7 the portal calls. */
export const WEB_PAGE_ROUTES = Object.freeze({
  /** GET, POST. */
  webPages: '/api/web-pages',
  /** GET, PATCH, DELETE (409 `app_in_use` while a live playlist holds it). */
  webPagePattern: '/api/web-pages/:id',
  webPage: (id: string) => `/api/web-pages/${enc(id)}`,
});

/** A playlist item that shows a web page, as `GET /api/playlists/:id` is assumed to give it. */
export const PlaylistWebItemDtoSchema = z
  .object({
    id: PlaylistItemIdSchema,
    position: z.number().int().nonnegative(),
    appId: AppIdSchema,
    durationMs: z.number().int().positive(),
    /** Current web page record. */
    webPage: WebPageDtoSchema,
  })
  .strict();
export type PlaylistWebItemDto = z.infer<typeof PlaylistWebItemDtoSchema>;

/** Any item of a playlist the portal reads: the contracts' three kinds and a web page. */
export const PortalPlaylistItemDtoSchema = z.union([
  PlaylistItemDtoSchema,
  PlaylistWebItemDtoSchema,
]);
export type PortalPlaylistItemDto = z.infer<typeof PortalPlaylistItemDtoSchema>;

/** A whole playlist as the portal reads it: `PlaylistDto` whose items may show a web page. */
export const PortalPlaylistDtoSchema = PlaylistDtoSchema.extend({
  items: z.array(PortalPlaylistItemDtoSchema),
});
export type PortalPlaylistDto = z.infer<typeof PortalPlaylistDtoSchema>;

/** The item kinds of a playlist summary, with `web` after the contracts' four. */
export const PORTAL_PLAYLIST_ITEM_KINDS = [...PLAYLIST_ITEM_KINDS, 'web'] as const;

/**
 * A playlist summary as the portal holds it: the contracts' summary, whose `kinds` keeps the
 * contracts' four, and whether the playlist holds a web page. Optional, so a summary made by a
 * test or an older answer simply holds none.
 */
export type PortalPlaylistSummary = PlaylistSummaryDto & { readonly holdsWebPage?: boolean };

/**
 * `GET /api/playlists`' summaries with `web` allowed in `kinds`; the portal takes it out of
 * `kinds` into `holdsWebPage`, so every page that reads `kinds` sees the four it knows.
 */
export const PortalPlaylistSummarySchema = PlaylistSummaryDtoSchema.extend({
  kinds: z
    .array(z.enum(PORTAL_PLAYLIST_ITEM_KINDS))
    .max(PORTAL_PLAYLIST_ITEM_KINDS.length)
    .refine(
      (kinds) =>
        kinds.every(
          (kind, i) =>
            i === 0 ||
            PORTAL_PLAYLIST_ITEM_KINDS.indexOf(kinds[i - 1] ?? kind) <
              PORTAL_PLAYLIST_ITEM_KINDS.indexOf(kind),
        ),
      { message: 'each kind once, in the order of PORTAL_PLAYLIST_ITEM_KINDS' },
    ),
}).transform(({ kinds, ...rest }): PortalPlaylistSummary => ({
  ...rest,
  kinds: kinds.filter((kind) => kind !== 'web'),
  holdsWebPage: kinds.includes('web'),
}));

export const PortalPlaylistListResponseSchema = z
  .object({ items: z.array(PortalPlaylistSummarySchema) })
  .strict();
