import { z } from 'zod';
import { LocalDateSchema, Sha256HexSchema, UtcTimestampSchema, UuidSchema } from './ids.ts';
import { ABSOLUTE } from './limits.ts';
import { playbackRangeDays } from './playback.ts';
import { labelSchema, WELL_FORMED_TEXT } from './text.ts';
import {
  WAYFINDING_LINK_LABEL_MAX_LENGTH,
  WAYFINDING_MAP_NAME_MAX_LENGTH,
  WAYFINDING_PUBLIC_TITLE_MAX_LENGTH,
  WAYFINDING_VERSION_MAX_WARNING_CODES,
  WAYFINDING_WARNING_CODE_PATTERN,
  WayfindingLinkTokenSchema,
  WayfindingPublishConfirmationSchema,
} from './wayfinding-map.ts';
import { WAYFINDING_CLOSURES_OPEN_PER_MAP_MAX } from './wayfinding-closure.ts';
import { WAYFINDING_V2_LIMITS, wayfindingRefKey, WayfindingRefSchema } from './wayfinding-v2.ts';

/**
 * The operator routes of wayfinding maps (CMS-116; docs/wayfinding-plan.md sections 6.1 and 6.2;
 * step 2.2 of its section 9): the request and answer shapes of maps, versions, the import, the
 * publish, the withdrawal and links. Built on the limits and closed lists of ./wayfinding-map.ts,
 * which the tables of migration 0027 hold too.
 *
 * Reading needs `org.read`; maps, imports and withdrawals `map.write` (Editor and up); a publish,
 * and a change of a map's public title, `map.publish` too (Admin and up, decision W4); links
 * `map.link` (Editor and up).
 */

/** A UUID in a request body, in lower case, as IdParamSchema gives a path's. */
const BodyIdSchema = UuidSchema.transform((id) => id.toLowerCase());

/**
 * A label with no half of a surrogate pair: a text column cannot hold one, and the driver would
 * store U+FFFD in its place, so the name read back would not be the name written.
 */
function wayfindingLabel(max: number, what: string) {
  return labelSchema(max, what).regex(WELL_FORMED_TEXT, `${what} contains a broken character`);
}

/** A map's name in the portal. Twin of `wayfinding_map_name_length` and `_trimmed`. */
export const WayfindingMapNameSchema = wayfindingLabel(WAYFINDING_MAP_NAME_MAX_LENGTH, 'name');
/**
 * The title visitors see, on one line (the label rules refuse a line break). Twin of the three
 * `wayfinding_map_public_title_*` CHECKs.
 */
export const WayfindingPublicTitleSchema = wayfindingLabel(
  WAYFINDING_PUBLIC_TITLE_MAX_LENGTH,
  'public title',
);
/** Where a link's code hangs. Twin of `wayfinding_link_label_length` and `_trimmed`. */
export const WayfindingLinkLabelSchema = wayfindingLabel(WAYFINDING_LINK_LABEL_MAX_LENGTH, 'label');

/**
 * Most maps an organisation may have, those deleted included: a deleted map keeps its row and its
 * versions (nothing is removed until the data lifecycle work, TR-86), so it still counts.
 */
export const WAYFINDING_MAPS_PER_ORG_MAX = 50;
/** Most versions one map may have, published or not. */
export const WAYFINDING_VERSIONS_PER_MAP_MAX = 50;
/**
 * Most versions an organisation may have across all its maps. With the 8 MiB limit of a document
 * and of its public part this keeps one organisation's maps under about 8 GB.
 */
export const WAYFINDING_VERSIONS_PER_ORG_MAX = 500;
/** Most links an organisation may have, revoked ones included: a revoked link keeps its row. */
export const WAYFINDING_LINKS_PER_ORG_MAX = 1000;
/** Imports one client address may send in a minute (route rate limit, per API process). */
export const WAYFINDING_IMPORTS_PER_MINUTE = 10;
/**
 * Links one client address may make in a minute (route rate limit, per API process). A link
 * with a starting place has the database read the published public document (up to 8 MiB) to
 * find the place, and a refused one uses up no ceiling, so the route is rate-limited too.
 */
export const WAYFINDING_LINKS_PER_MINUTE = 30;
/**
 * Publishes one client address may send in a minute (route rate limit, per API process): the body
 * of one may be longer than any other request's, and is read before the session is.
 */
export const WAYFINDING_PUBLISHES_PER_MINUTE = 10;
/**
 * How many references the four lists of a publish's `confirms` hold together: as many as a map has
 * features, enough for a first publish of the largest map.
 */
export const WAYFINDING_PUBLISH_MAX_CONFIRMS = WAYFINDING_V2_LIMITS.maxFeatures;
/** What a publish may weigh: that many references with quotes and a comma, and the rest of a body. */
export const WAYFINDING_PUBLISH_MAX_BODY_BYTES =
  ABSOLUTE.maxJsonBodyBytes +
  WAYFINDING_PUBLISH_MAX_CONFIRMS * (WAYFINDING_V2_LIMITS.maxRefLength + 3);
/**
 * The query of an import. `versionsSeen` is sent with a map edited in the portal (step 5.1): how
 * many versions the editor's page saw the map have. A version is never changed or removed, so
 * another number means that somebody added one since, and the import answers 409 `stale` and
 * stores nothing: two people who edit at once never bury each other's work unseen. A count and
 * not an id, so the request names nothing of another organisation's. A file import leaves it out.
 */
export const WayfindingImportQuerySchema = z
  .object({
    versionsSeen: z
      .string()
      .regex(/^(0|[1-9]\d?)$/, 'versionsSeen must be a whole number of versions')
      .transform(Number)
      .pipe(z.number().max(WAYFINDING_VERSIONS_PER_MAP_MAX))
      .optional(),
  })
  .strict();
export type WayfindingImportQuery = z.infer<typeof WayfindingImportQuerySchema>;
/**
 * How deep the import's JSON text may nest: arrays and objects together. A format 2 document
 * nests eight deep (map, layer, features, feature, geometry, coordinates, a polygon's ring, a
 * point), so twice that leaves room for a format that grows; anything deeper is refused before
 * `JSON.parse` reads it, so no reader of the text ever recurses far (PostgreSQL's JSON rule
 * answers a stack depth error, not a refusal).
 */
export const WAYFINDING_IMPORT_MAX_DEPTH = 16;
/** Most findings of the checker a refused import lists. */
export const WAYFINDING_IMPORT_MAX_FAULTS = 50;

// ---------------------------------------------------------------------------------- requests

/** `POST /api/wayfinding/maps`. `siteId` null: the map is of no site (its day is UTC's). */
export const WayfindingMapCreateSchema = z
  .object({
    name: WayfindingMapNameSchema,
    publicTitle: WayfindingPublicTitleSchema,
    siteId: BodyIdSchema.nullable(),
  })
  .strict();
export type WayfindingMapCreate = z.infer<typeof WayfindingMapCreateSchema>;

/** The fields a map's PATCH may name, in this order: names only ever reach an audit row. */
export const WAYFINDING_MAP_FIELDS = ['name', 'publicTitle', 'siteId'] as const;
export type WayfindingMapField = (typeof WAYFINDING_MAP_FIELDS)[number];

/** `PATCH /api/wayfinding/maps/:id`: rename, retitle, set or clear the site; at least one. */
export const WayfindingMapPatchSchema = z
  .object({
    name: WayfindingMapNameSchema.optional(),
    publicTitle: WayfindingPublicTitleSchema.optional(),
    siteId: BodyIdSchema.nullable().optional(),
  })
  .strict()
  .refine((patch) => WAYFINDING_MAP_FIELDS.some((field) => patch[field] !== undefined), {
    message: 'name at least one field to change',
  });
export type WayfindingMapPatch = z.infer<typeof WayfindingMapPatchSchema>;

const ConfirmedRefsSchema = z.array(WayfindingRefSchema).max(WAYFINDING_PUBLISH_MAX_CONFIRMS);
const eachOnce = (refs: readonly string[]): boolean =>
  new Set(refs.map(wayfindingRefKey)).size === refs.length;

/**
 * What the member confirmed of a publish by name (DEC-63; docs/wayfinding-map-drawing-design.md,
 * "What the server refuses"). `compared` is the version their list was worked out against, the
 * published one or while the map is withdrawn the one published last, with the time of its last
 * publish; null when none ever was. `walks` and `connectors` are newly free of steps, with the
 * number of such walks that have no reference; `emergency` are the emergency places the publish
 * changes; and `closedOff` those with every way closed for a time, each confirmed for both, so it
 * stands in this list alone. Kept nowhere.
 */
export const WayfindingPublishConfirmsSchema = z
  .object({
    compared: z
      .object({ versionId: BodyIdSchema, publishedAt: UtcTimestampSchema })
      .strict()
      .nullable(),
    walks: ConfirmedRefsSchema,
    walksWithoutRef: z.number().int().min(0).max(WAYFINDING_PUBLISH_MAX_CONFIRMS),
    connectors: ConfirmedRefsSchema,
    emergency: ConfirmedRefsSchema,
    closedOff: ConfirmedRefsSchema,
  })
  .strict()
  .refine(
    ({ walks, connectors, emergency, closedOff }) =>
      walks.length + connectors.length + emergency.length + closedOff.length <=
      WAYFINDING_PUBLISH_MAX_CONFIRMS,
    `at most ${String(WAYFINDING_PUBLISH_MAX_CONFIRMS)} references together`,
  )
  .refine(
    ({ walks, connectors, emergency, closedOff }) =>
      eachOnce(walks) && eachOnce(connectors) && eachOnce([...emergency, ...closedOff]),
    'each reference stands once',
  );
export type WayfindingPublishConfirms = z.infer<typeof WayfindingPublishConfirmsSchema>;

/**
 * `POST /api/wayfinding/maps/:id/publish` (`map.publish`). `replacesVersionId` is the version the
 * member saw published, null for none: another publish or a withdrawal since answers 409 `stale`
 * (D24). `confirmation` is the code of the sentence the member confirmed (W4). `again` says the
 * member chose a version published before (step 5.3), and carries when they saw it published last
 * (`publishedAt` of the versions list). Without it such a version is refused, and with another
 * time than its last publish now, 409 `stale`: so a repeated request, or a page loaded before a
 * publish or a withdrawal, never brings a map back. `closuresSeen` names every closure in force or
 * to come that the member was shown, and `reopensClosures` those of them that close something this
 * version lacks or draws differently, each as the member accepted it (step 5.2): visitors may be
 * sent that way again, so a publish that leaves out one of either is refused. An id that is none
 * of these changes nothing. `confirms` names what the publish newly calls free of steps and what
 * it does to the emergency places; left out, the publish is refused when there is any of it.
 */
export const WayfindingPublishRequestSchema = z
  .object({
    versionId: BodyIdSchema,
    replacesVersionId: BodyIdSchema.nullable(),
    confirmation: WayfindingPublishConfirmationSchema,
    again: z.object({ publishedAt: UtcTimestampSchema }).strict().optional(),
    closuresSeen: z.array(BodyIdSchema).max(WAYFINDING_CLOSURES_OPEN_PER_MAP_MAX).optional(),
    reopensClosures: z.array(BodyIdSchema).max(WAYFINDING_CLOSURES_OPEN_PER_MAP_MAX).optional(),
    confirms: WayfindingPublishConfirmsSchema.optional(),
  })
  .strict();
export type WayfindingPublishRequest = z.infer<typeof WayfindingPublishRequestSchema>;

/**
 * `POST /api/wayfinding/maps/:id/withdraw` (`map.write`): the version the member saw published.
 * Any other answers 409 `stale`, so a withdrawal never takes down a version its member did not see.
 */
export const WayfindingWithdrawRequestSchema = z.object({ versionId: BodyIdSchema }).strict();
export type WayfindingWithdrawRequest = z.infer<typeof WayfindingWithdrawRequestSchema>;

/** The address of one version of one map: `/api/wayfinding/maps/:id/versions/:versionId/...`. */
export const WayfindingVersionParamsSchema = z
  .object({ id: BodyIdSchema, versionId: BodyIdSchema })
  .strict();

/** `POST /api/wayfinding/maps/:id/links` (`map.link`). `startRef` null: the page asks. */
export const WayfindingLinkCreateSchema = z
  .object({
    label: WayfindingLinkLabelSchema,
    startRef: WayfindingRefSchema.nullable(),
  })
  .strict();
export type WayfindingLinkCreate = z.infer<typeof WayfindingLinkCreateSchema>;

/** `POST /api/wayfinding/links/:id/revoke`: no fields. */
export const WayfindingLinkRevokeRequestSchema = z.object({}).strict();

// ----------------------------------------------------------------------------------- answers

export const WayfindingMapDtoSchema = z
  .object({
    id: UuidSchema,
    name: z.string().min(1).max(WAYFINDING_MAP_NAME_MAX_LENGTH),
    publicTitle: z.string().min(1).max(WAYFINDING_PUBLIC_TITLE_MAX_LENGTH),
    siteId: UuidSchema.nullable(),
    /** The version visitors see now; null while none is published. */
    publishedVersionId: UuidSchema.nullable(),
    versionCount: z.number().int().min(0).max(WAYFINDING_VERSIONS_PER_MAP_MAX),
    /** Links that are not revoked. */
    activeLinkCount: z.number().int().min(0).max(WAYFINDING_LINKS_PER_ORG_MAX),
    createdAt: UtcTimestampSchema,
    updatedAt: UtcTimestampSchema,
  })
  .strict();
export type WayfindingMapDto = z.infer<typeof WayfindingMapDtoSchema>;

/** `GET /api/wayfinding/maps`: the maps that are not deleted, oldest first. */
export const WayfindingMapListResponseSchema = z
  .object({ items: z.array(WayfindingMapDtoSchema).max(WAYFINDING_MAPS_PER_ORG_MAX) })
  .strict();
export type WayfindingMapListResponse = z.infer<typeof WayfindingMapListResponseSchema>;

/**
 * Where a version stands: `draft` (never published), `published` (what visitors see now) or
 * `earlier` (published before, since replaced or withdrawn; it may be published again). A
 * published version is never a draft again: its publish columns are set once (0027).
 */
export const WAYFINDING_VERSION_STATUSES = ['draft', 'published', 'earlier'] as const;
export const WayfindingVersionStatusSchema = z.enum(WAYFINDING_VERSION_STATUSES);
export type WayfindingVersionStatus = z.infer<typeof WayfindingVersionStatusSchema>;

/**
 * One version as the list shows it: never the document, only its size and SHA-256, which the
 * database works out from the bytes it keeps.
 */
export const WayfindingVersionDtoSchema = z
  .object({
    id: UuidSchema,
    mapId: UuidSchema,
    status: WayfindingVersionStatusSchema,
    checkerVersion: z.number().int().min(1),
    warningCodes: z
      .array(z.string().regex(WAYFINDING_WARNING_CODE_PATTERN))
      .max(WAYFINDING_VERSION_MAX_WARNING_CODES),
    documentSha256: Sha256HexSchema,
    documentBytes: z.number().int().min(2).max(WAYFINDING_V2_LIMITS.maxDocumentBytes),
    importedAt: UtcTimestampSchema,
    importedBy: UuidSchema,
    /** When it was published last, and by whom; both null for a draft. */
    publishedAt: UtcTimestampSchema.nullable(),
    publishedBy: UuidSchema.nullable(),
    publishConfirmation: WayfindingPublishConfirmationSchema.nullable(),
    publicSha256: Sha256HexSchema.nullable(),
    publicBytes: z.number().int().min(2).max(WAYFINDING_V2_LIMITS.maxDocumentBytes).nullable(),
  })
  .strict();
export type WayfindingVersionDto = z.infer<typeof WayfindingVersionDtoSchema>;

/** `GET /api/wayfinding/maps/:id/versions`: newest first. */
export const WayfindingVersionListResponseSchema = z
  .object({ items: z.array(WayfindingVersionDtoSchema).max(WAYFINDING_VERSIONS_PER_MAP_MAX) })
  .strict();
export type WayfindingVersionListResponse = z.infer<typeof WayfindingVersionListResponseSchema>;

/**
 * One link. `token` is the secret part of the address, kept readable on purpose (plan 7.3, item
 * 4): the portal shows it as a code to print. `address` is the whole address on the map host,
 * null where this environment has no map host (MAP_ORIGIN unset).
 */
export const WayfindingLinkDtoSchema = z
  .object({
    id: UuidSchema,
    mapId: UuidSchema,
    label: z.string().min(1).max(WAYFINDING_LINK_LABEL_MAX_LENGTH),
    startRef: WayfindingRefSchema.nullable(),
    token: WayfindingLinkTokenSchema,
    address: z
      .url()
      .max(ABSOLUTE.maxNameLength + 200)
      .nullable(),
    createdAt: UtcTimestampSchema,
    createdBy: UuidSchema,
    revokedAt: UtcTimestampSchema.nullable(),
    revokedBy: UuidSchema.nullable(),
    /** Opens counted in the last 30 days, the day of the revocation included. */
    opensLast30Days: z.number().int().min(0),
  })
  .strict();
export type WayfindingLinkDto = z.infer<typeof WayfindingLinkDtoSchema>;

/** `GET /api/wayfinding/maps/:id/links`: every link of the map, revoked ones too, oldest first. */
export const WayfindingLinkListResponseSchema = z
  .object({ items: z.array(WayfindingLinkDtoSchema).max(WAYFINDING_LINKS_PER_ORG_MAX) })
  .strict();
export type WayfindingLinkListResponse = z.infer<typeof WayfindingLinkListResponseSchema>;

/** Both forms of the report refuse a larger range or result, never a partial file. */
export const WAYFINDING_LINK_OPENS_MAX_DAYS = 92;
export const WAYFINDING_LINK_OPENS_MAX_ROWS = 5_000;

export const WayfindingLinkOpensQuerySchema = z
  .object({ from: LocalDateSchema, to: LocalDateSchema })
  .strict()
  .refine(({ from, to }) => from <= to, {
    path: ['to'],
    message: 'Choose an end date on or after the start date.',
  })
  .refine(({ from, to }) => playbackRangeDays(from, to) <= WAYFINDING_LINK_OPENS_MAX_DAYS, {
    path: ['to'],
    message: `Choose up to ${String(WAYFINDING_LINK_OPENS_MAX_DAYS)} days, including both dates.`,
  });
export type WayfindingLinkOpensQuery = z.infer<typeof WayfindingLinkOpensQuerySchema>;

/** Link labels need not be unique. The id distinguishes rows without exposing the token. */
const WayfindingLinkOpensRowSchema = z
  .object({
    day: LocalDateSchema,
    linkId: UuidSchema,
    label: z.string().min(1).max(WAYFINDING_LINK_LABEL_MAX_LENGTH),
    opens: z.number().int().positive(),
  })
  .strict();
export type WayfindingLinkOpensRow = z.infer<typeof WayfindingLinkOpensRowSchema>;

export const WayfindingLinkOpensResponseSchema = z
  .object({ rows: z.array(WayfindingLinkOpensRowSchema).max(WAYFINDING_LINK_OPENS_MAX_ROWS) })
  .strict();
export type WayfindingLinkOpensResponse = z.infer<typeof WayfindingLinkOpensResponseSchema>;

/** How many screens `GET /api/wayfinding/maps/:id/screens` names; the rest are counted. */
export const WAYFINDING_OLDER_SCREENS_LISTED = 5;

/**
 * `GET /api/wayfinding/maps/:id/screens` (`org.read`): the screens whose current publication holds
 * a version of the map (docs/wayfinding-plan.md section 6.2, DEC-33). It counts by the publication a
 * screen was given (`display_delivery.desired_publication_id`), not what its player reports: an
 * offline screen that was pushed counts as given. `current` were given the version that is
 * published now; `older` were given an earlier one, or a map that has no published version since
 * it was withdrawn: they keep it until their next push. `olderScreens` names the first few of the
 * older ones by name, each once. `screens`, for the delete dialog, are the names of all of them,
 * current and older, and of each screen that was given something else since and whose player last
 * said that it still plays the map, or holds it to play in its working hours: that one is in no
 * count. Deleted screens are left out; only the caller's own are counted and named.
 */
export const WayfindingMapScreensResponseSchema = z
  .object({
    current: z.number().int().min(0),
    older: z.number().int().min(0),
    olderScreens: z
      .array(z.object({ id: UuidSchema, name: z.string() }).strict())
      .max(WAYFINDING_OLDER_SCREENS_LISTED),
    screens: z.array(z.string()),
  })
  .strict();
export type WayfindingMapScreensResponse = z.infer<typeof WayfindingMapScreensResponseSchema>;

/** The address of a link on the map host: the token in the fragment, so no server reads it. */
export function wayfindingLinkAddress(mapOrigin: string, token: string): string {
  return `${mapOrigin}/#t=${token}`;
}
