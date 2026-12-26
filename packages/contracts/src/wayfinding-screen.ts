// A map on a screen (CMS-117; docs/wayfinding-plan.md section 6.5; step 3.1 of its section 9).
// The Wayfinding app is an app row of the type `wayfinding`: it names a map, the place the screen
// stands at, the direction its viewer faces, the directory's categories and the link whose code
// the screen shows. A push pins the map's published version and writes the item below into
// manifest version 7 (./manifest.ts).
//
// The screen works out the directory's walking times and arrows itself, from the map it holds
// (Michael, 21 December 2026): a push carries no route, and the server finds none.
import { z } from 'zod';
import { AppIdSchema, Sha256HexSchema, UtcTimestampSchema, UuidSchema } from './ids.ts';
import { ABSOLUTE } from './limits.ts';
import { DescriptionInputSchema, DescriptionSchema, NameSchema } from './text.ts';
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
 * A map that visitors may use by touch (CMS-118; docs/wayfinding-kiosk-design.md section 12.2):
 * the idle time after which the screen asks whether anyone is there, the panel's diagonal, and the
 * height of its lower edge above the floor, both in whole millimetres, or null when none was
 * given. The bounds refuse nonsense only; whether a panel is large enough, or hangs at a height a
 * visitor can reach, is not theirs to say.
 */
export const WayfindingTouchSchema = z
  .object({
    idleSeconds: z.number().int().min(30).max(180),
    panelDiagonalMm: z.number().int().min(250).max(3000).nullable(),
    panelLowerEdgeMm: z.number().int().min(0).max(2000).nullable(),
  })
  .strict();
export type WayfindingTouch = z.infer<typeof WayfindingTouchSchema>;

/**
 * The touch setting of a Wayfinding app (CMS-118; docs/wayfinding-kiosk-design.md section 12.1):
 * the manifest's object with the panel's size required, since a player that is given none takes
 * no touch (point K3). The height of its lower edge is null when none was typed. The setting is
 * this object, or null for touch off, so no app is stored with touch on and no size, and a size is
 * never kept for an app that takes no touch.
 */
export const WayfindingAppTouchSchema = WayfindingTouchSchema.extend({
  panelDiagonalMm: WayfindingTouchSchema.shape.panelDiagonalMm.unwrap(),
});
export type WayfindingAppTouch = z.infer<typeof WayfindingAppTouchSchema>;

/**
 * The settings of a Wayfinding app as stored in the app row's `settings`. `hereRef` is the place
 * the screen stands at ("You are here"): a place of the map's public part, checked when the app
 * is saved and again at every push. `linkId` is the link whose code the screen shows, a link of
 * the same map; null shows no code. The link's token is never here: a push reads it from the
 * link's row, so a revoked link is found at the push. `touch` is null for a screen that takes
 * none, which is also how an app stored before the setting existed reads.
 */
export const WayfindingScreenSettingsSchema = z
  .object({
    mapId: UuidSchema,
    hereRef: WayfindingRefSchema,
    facingDegrees: WayfindingFacingSchema,
    categories: WayfindingDirectoryCategoriesSchema,
    linkId: UuidSchema.nullable(),
    touch: WayfindingAppTouchSchema.nullable().default(null),
  })
  .strict();
export type WayfindingScreenSettings = z.infer<typeof WayfindingScreenSettingsSchema>;

/** A UUID in a request body, in lower case, as IdParamSchema gives a path's. */
const BodyIdSchema = UuidSchema.transform((id) => id.toLowerCase());

/** The field names a Wayfinding app has, as `app.update`'s detail lists them. Never a value. */
export const WAYFINDING_APP_FIELDS = [
  'name',
  'description',
  'mapId',
  'hereRef',
  'facingDegrees',
  'categories',
  'linkId',
  'touch',
] as const;
export type WayfindingAppField = (typeof WAYFINDING_APP_FIELDS)[number];

/** A Wayfinding app as the API returns it to every member who can read content (`org.read`). */
export const WayfindingAppDtoSchema = z
  .object({
    id: AppIdSchema,
    name: z.string(),
    description: DescriptionSchema.nullable(),
    ...WayfindingScreenSettingsSchema.shape,
    /** Live playlists that contain the app. */
    usageCount: z.number().int().nonnegative(),
    createdAt: UtcTimestampSchema,
    updatedAt: UtcTimestampSchema,
  })
  .strict();
export type WayfindingAppDto = z.infer<typeof WayfindingAppDtoSchema>;

/** `GET /api/wayfinding/apps`. */
export const WayfindingAppListResponseSchema = z
  .object({ items: z.array(WayfindingAppDtoSchema).max(ABSOLUTE.maxListItems) })
  .strict();
export type WayfindingAppListResponse = z.infer<typeof WayfindingAppListResponseSchema>;

const wayfindingAppInput = {
  name: NameSchema,
  description: DescriptionInputSchema,
  mapId: BodyIdSchema,
  hereRef: WayfindingRefSchema,
  facingDegrees: WayfindingFacingSchema,
  categories: WayfindingDirectoryCategoriesSchema,
  linkId: BodyIdSchema.nullable(),
  // No default here: an edit that does not name it must leave it alone.
  touch: WayfindingAppTouchSchema.nullable(),
};

/**
 * `POST /api/wayfinding/apps` (`content.write`) answers 201 with the `WayfindingAppDto`. The map
 * is one of the organisation's own with a published version, the place one of its public part,
 * and the link, when there is one, a link of that map that is not revoked: anything else is
 * answered 400 with the same sentence whatever the id, so an answer never says that an id
 * exists elsewhere. Without `touch` the screen takes none.
 */
export const WayfindingAppCreateSchema = z
  .object({
    ...wayfindingAppInput,
    description: DescriptionInputSchema.optional(),
    touch: wayfindingAppInput.touch.optional(),
  })
  .strict();
export type WayfindingAppCreate = z.infer<typeof WayfindingAppCreateSchema>;

/** The categories an edit adds to the directory's and takes off them. */
const WayfindingCategoryChangesSchema = z
  .object({
    add: WayfindingDirectoryCategoriesSchema,
    remove: WayfindingDirectoryCategoriesSchema,
  })
  .strict()
  .refine(
    ({ add, remove }) => {
      const all = [...add, ...remove];
      return all.length > 0 && new Set(all).size === all.length;
    },
    { message: 'choose at least one category and give each category only one action' },
  );

/**
 * `PATCH /api/wayfinding/apps/:id`: at least one field; the map, the place and the link are
 * judged together as the edit leaves them. `categoryChanges` adds and removes categories, so
 * that two people's edits both stay (D24); `categories`, the whole set, is still taken from a
 * portal tab opened before `categoryChanges` existed. `DELETE` answers 409 `app_in_use` while a
 * live playlist contains the app.
 */
export const WayfindingAppPatchSchema = z
  .object({ ...wayfindingAppInput, categoryChanges: WayfindingCategoryChangesSchema })
  .partial()
  .strict()
  .refine((patch) => patch.categories === undefined || patch.categoryChanges === undefined, {
    message: 'choose either categories or categoryChanges',
  })
  .refine((patch) => Object.keys(patch).length > 0, { message: 'send at least one field' });
export type WayfindingAppPatch = z.infer<typeof WayfindingAppPatchSchema>;

/**
 * The details of the three audit rows of a Wayfinding app (`AuditEventShapes`' `app.*`): the
 * type and the names of the fields that changed, never a value.
 */
export interface WayfindingAppAuditDetails {
  readonly 'app.create': { readonly type: WayfindingAppType };
  readonly 'app.update': { readonly fields: readonly WayfindingAppField[] };
  readonly 'app.delete': { readonly type: WayfindingAppType };
}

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
 * item has no availability window, as an app item has none. `touch` is written only for an
 * app whose touch setting is on: without it the map takes no touch. A player without the
 * visitor's session reads it and ignores it.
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
    touch: WayfindingTouchSchema.optional(),
  })
  .strict();
export type ManifestWayfindingItem = z.infer<typeof ManifestWayfindingItemSchema>;
