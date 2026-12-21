// A map on a screen (CMS-117; docs/wayfinding-plan.md section 6.5; step 3.1 of its section 9).
// The Wayfinding app is an app row of the type `wayfinding`: it names a map, the place the screen
// stands at, the direction its viewer faces, the directory's categories and the link whose code
// the screen shows. A push pins the map's published version and writes the item below into
// manifest version 7 (./manifest.ts).
//
// The screen works out the directory's walking times and arrows itself, from the map it holds
// (Michael, 21 December 2026): a push carries no route, and the server finds none.
import { z } from 'zod';
import { AppIdSchema, Sha256HexSchema, UuidSchema } from './ids.ts';
import { ABSOLUTE } from './limits.ts';
import {
  WAYFINDING_V2_CATEGORIES,
  WAYFINDING_V2_LIMITS,
  WayfindingCategoryV2Schema,
  WayfindingRefSchema,
} from './wayfinding-v2.ts';

/**
 * The app type of the Wayfinding app. Like a web page's it is an app row's type and not a
 * built-in app, so it is in `LIBRARY_APP_TYPES` (twin of `app_type_known`, migration 0030) and not
 * in `APP_TYPES`, which the Apps page's type picker and the manifest's `app` item read.
 */
export const WAYFINDING_APP_TYPE = 'wayfinding';
export type WayfindingAppType = typeof WAYFINDING_APP_TYPE;

/**
 * The direction the screen's viewer faces, in whole degrees clockwise from the map's north. The
 * map is drawn turned by it, so what is ahead of the viewer is at the top (plan section 3.5).
 */
export const WayfindingFacingSchema = z.number().int().min(0).max(359);

/** The categories the directory lists, each at most once; none listed means every category. */
export const WayfindingDirectoryCategoriesSchema = z
  .array(WayfindingCategoryV2Schema)
  .max(WAYFINDING_V2_CATEGORIES.length)
  .refine((list) => new Set(list).size === list.length, {
    message: 'a category is listed once',
  });

/**
 * The settings of a Wayfinding app as stored in the app row's `settings`. `hereRef` is the place
 * the screen stands at ("You are here"): a place of the map's public part, checked when the app
 * is saved and again at every push. `linkId` is the link whose code the screen shows, a link of
 * the same map; null shows no code. The link's token is never here: a push reads it from the
 * link's row, so a revoked link is found at the push.
 */
export const WayfindingScreenSettingsSchema = z
  .object({
    mapId: UuidSchema,
    hereRef: WayfindingRefSchema,
    facingDegrees: WayfindingFacingSchema,
    categories: WayfindingDirectoryCategoriesSchema,
    linkId: UuidSchema.nullable(),
  })
  .strict();
export type WayfindingScreenSettings = z.infer<typeof WayfindingScreenSettingsSchema>;

/**
 * The map a wayfinding item draws: the public document of one published version, as the bytes the
 * publish stored (`wayfinding_map_version.public_document`). `assetId` is the version's id; a
 * player asks for its signed address as it does for a media file's, checks the size and the
 * SHA-256 before it uses the map, and keeps it offline. It is JSON and nothing else, so it
 * carries no media type.
 */
export const ManifestWayfindingMapSchema = z
  .object({
    assetId: UuidSchema,
    bytes: z.number().int().min(2).max(WAYFINDING_V2_LIMITS.maxDocumentBytes),
    sha256: Sha256HexSchema,
  })
  .strict();
export type ManifestWayfindingMap = z.infer<typeof ManifestWayfindingMapSchema>;

/**
 * What a screen's code says: a link's address on the map host, with the token in the fragment
 * (`wayfindingLinkAddress`) and nothing else. The player draws it as a QR code and never opens it.
 * The host is https; http is taken for this machine only (localhost, 127.0.0.1, [::1]), which is
 * where a development or test stack's map host is and what the API takes as an http `MAP_ORIGIN`
 * outside production (apps/api/src/config.ts). The server writes the value from that setting;
 * the pattern holds its form: a host of labels, a port that starts with no zero, no user, path or
 * query.
 */
const HOST_LABEL = '[a-z0-9]([a-z0-9-]*[a-z0-9])?';
const CODE_ADDRESS = new RegExp(
  `^(https://${HOST_LABEL}(\\.${HOST_LABEL})*|http://(localhost|127\\.0\\.0\\.1|\\[::1\\]))` +
    '(:[1-9][0-9]{0,4})?/#t=[A-Za-z0-9_-]{43}$',
);
export const WayfindingCodeAddressSchema = z
  .string()
  .max(ABSOLUTE.maxNameLength + 200)
  .regex(CODE_ADDRESS, 'expected a link’s address on the map host');

/**
 * A map in the play list (manifest version 7). `code` is null when the app names no link. The
 * item has no availability window, as an app item has none.
 */
export const ManifestWayfindingItemSchema = z
  .object({
    kind: z.literal('wayfinding'),
    appId: AppIdSchema,
    durationMs: z.number().int().positive().max(ABSOLUTE.maxItemDurationMs),
    map: ManifestWayfindingMapSchema,
    hereRef: WayfindingRefSchema,
    facingDegrees: WayfindingFacingSchema,
    categories: WayfindingDirectoryCategoriesSchema,
    code: WayfindingCodeAddressSchema.nullable(),
  })
  .strict();
export type ManifestWayfindingItem = z.infer<typeof ManifestWayfindingItemSchema>;
