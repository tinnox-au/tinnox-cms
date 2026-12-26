import { z } from 'zod';
import {
  FolderIdSchema,
  IdParamSchema,
  LocalDateTimeSchema,
  MediaIdSchema,
  Sha256HexSchema,
  UtcTimestampSchema,
  UuidSchema,
} from './ids.ts';
import { ABSOLUTE } from './limits.ts';
import { ManifestAssetKindSchema, ManifestMediaTypeSchema } from './manifest.ts';
import { DisplayRefSchema, PlaylistRefSchema, WebPageRefSchema } from './refs.ts';
import { TagChangesSchema, TagIdsInputSchema, TagIdsSchema } from './tag.ts';
import { clearableLabelSchema, DescriptionInputSchema, DescriptionSchema } from './text.ts';

/**
 * Kinds of library media. A `document` (a PDF) plays as images of its pages, which are media rows
 * of kind `image` the library never lists (CMS-17). The manifest has its own, frozen list
 * (`MANIFEST_ASSET_KINDS`), so this one widens without widening any manifest version.
 */
export const MEDIA_KINDS = ['image', 'video', 'document'] as const;
export const MediaKindSchema = z.enum(MEDIA_KINDS);
export type MediaKind = z.infer<typeof MediaKindSchema>;

export const MEDIA_STATUSES = ['processing', 'ready', 'failed'] as const;
export const MediaStatusSchema = z.enum(MEDIA_STATUSES);
export type MediaStatus = z.infer<typeof MediaStatusSchema>;

/**
 * MIME types of library media, decided from file content, never from the name. The manifest has
 * its own, frozen list (`MANIFEST_MEDIA_TYPES`).
 */
export const MEDIA_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'video/mp4',
  'application/pdf',
] as const;
export const MediaMimeTypeSchema = z.enum(MEDIA_MIME_TYPES);
export type MediaMimeType = z.infer<typeof MediaMimeTypeSchema>;

export const MEDIA_KIND_BY_MIME: { readonly [K in MediaMimeType]: MediaKind } = Object.freeze({
  'image/jpeg': 'image',
  'image/png': 'image',
  'video/mp4': 'video',
  'application/pdf': 'document',
});

/**
 * Pages of a document as the worker renders them (CMS-17 decision D and section 4.2): the longer
 * side is `longSidePx`, the shorter side at least `minSidePx`, each JPEG file at most `maxBytes`.
 * Each page also has a small JPEG for the portal's page strip, at most `maxThumbBytes` (the cap of
 * an image's thumbnail), so the strip never loads full pages.
 */
export const DOCUMENT_PAGE = Object.freeze({
  longSidePx: 3840,
  minSidePx: 16,
  maxBytes: 8 * 1024 * 1024,
  maxThumbBytes: 512 * 1024,
});

/** A page number of a document: 1 to the absolute page ceiling. */
export const DocumentPageNumberSchema = z.number().int().min(1).max(ABSOLUTE.maxDocumentPages);

/** The file name of page `n` in the worker's `outbox/<jobId>.pages/` directory: `page-001.jpg`. */
export function documentPageFileName(n: number): string {
  return `page-${String(n).padStart(3, '0')}.jpg`;
}

/** The file name of page `n`'s thumbnail in the same directory: `page-001.thumb.jpg`. */
export function documentPageThumbFileName(n: number): string {
  return `page-${String(n).padStart(3, '0')}.thumb.jpg`;
}

/** Video codecs the M0 browser route accepts (as reported by ffprobe codec_name). */
export const SUPPORTED_VIDEO_CODECS = ['h264'] as const;

/** Why a media file was rejected. Each code has an operator-facing explanation. */
export const MEDIA_ERROR_CODES = [
  'unrecognised_type',
  'type_mismatch',
  'unsupported_type',
  'unsupported_codec',
  'unsupported_pixel_format',
  'no_video_stream',
  'corrupt',
  'image_too_large',
  'video_resolution_too_large',
  'video_too_long',
  'file_too_large',
  'empty_file',
  'inspection_timeout',
  'inspection_failed',
  'inspection_unavailable',
  'document_encrypted',
  'document_too_many_pages',
  'document_render_failed',
  'document_too_large_for_quota',
] as const;
export const MediaErrorCodeSchema = z.enum(MEDIA_ERROR_CODES);
export type MediaErrorCode = z.infer<typeof MediaErrorCodeSchema>;

export const MEDIA_ERROR_MESSAGES: { readonly [K in MediaErrorCode]: string } = Object.freeze({
  unrecognised_type:
    'The file content is not a recognised image or video. Upload a JPEG, PNG or MP4 file.',
  type_mismatch:
    'The file content does not match its declared type. Export the file again and re-upload it.',
  unsupported_type: 'This file type is not supported. Upload a JPEG, PNG or MP4 (H.264) file.',
  unsupported_codec:
    'The video codec is not supported. Re-encode the video as H.264 in an MP4 container.',
  unsupported_pixel_format:
    'The video pixel format is not supported. Re-encode as H.264 with 8-bit 4:2:0 colour.',
  no_video_stream: 'The MP4 file contains no video stream.',
  corrupt: 'The file is damaged or incomplete and could not be read.',
  image_too_large:
    'The image dimensions exceed the allowed size. Resize the image and upload it again.',
  video_resolution_too_large:
    'The video resolution exceeds the allowed size. Re-encode at a lower resolution.',
  video_too_long: 'The video is longer than the allowed duration.',
  file_too_large: 'The file is larger than the upload limit.',
  empty_file: 'The file is empty.',
  inspection_timeout: 'The file took too long to inspect and was rejected.',
  inspection_failed:
    'The file could not be inspected. Try again; if it keeps failing, re-export the file.',
  // The media worker could not confine its parsers, so it refused every file. In the past tense:
  // the text stays with the file after the worker has recovered.
  inspection_unavailable:
    'The server could not check this file when it was uploaded. Your file is not the problem. Upload it again; if this keeps happening, contact TINNOX support.',
  document_encrypted:
    'This PDF is protected with a password. Save it without a password and upload it again.',
  // The limit can be configured, so the count and the limit go in errorDetail.
  document_too_many_pages: 'This PDF has too many pages. Split it into shorter documents.',
  document_render_failed:
    'A page of this PDF could not be converted. Export the PDF again and upload it.',
  document_too_large_for_quota:
    'The pages of this PDF would take the organisation over its storage limit. Delete unused media first.',
});

export const MediaDtoSchema = z
  .object({
    id: MediaIdSchema,
    kind: MediaKindSchema,
    status: MediaStatusSchema,
    /**
     * The name to show: the name an operator gave the item, or else the file name
     * supplied at upload. Never empty. Shown as text only.
     */
    name: z.string().min(1).max(ABSOLUTE.maxOriginalNameLength),
    /** File name supplied at upload. Shown as text only, never used as a path. */
    originalName: z.string().max(ABSOLUTE.maxOriginalNameLength),
    description: DescriptionSchema.nullable(),
    /**
     * Images only: time on screen the portal proposes when the item is added to a
     * playlist. Null means the portal's own default. Always null for video.
     */
    defaultDurationMs: z.number().int().positive().max(ABSOLUTE.maxItemDurationMs).nullable(),
    /**
     * Availability window, wall clock in each screen's site zone. Null means no
     * limit on that side.
     */
    availableFrom: LocalDateTimeSchema.nullable(),
    availableUntil: LocalDateTimeSchema.nullable(),
    /** Null when the item is in the root of the library. */
    folderId: FolderIdSchema.nullable(),
    tagIds: TagIdsSchema,
    /** How many playlists contain the item at least once. Deleted playlists do not count. */
    usageCount: z.number().int().nonnegative(),
    mimeType: MediaMimeTypeSchema.nullable(),
    bytes: z.number().int().nonnegative().nullable(),
    sha256: Sha256HexSchema.nullable(),
    /** For a document, the size of page 1's image. */
    width: z.number().int().positive().nullable(),
    height: z.number().int().positive().nullable(),
    /** Natural duration for video; null for images and documents. */
    durationMs: z.number().int().positive().nullable(),
    codec: z.string().max(40).nullable(),
    /**
     * Documents only: how many pages, each served by `GET /api/media/:id/pages/:n`. Set once the
     * document is ready; null while it is processing, when it failed, and for every other kind.
     */
    pageCount: DocumentPageNumberSchema.nullable(),
    errorCode: MediaErrorCodeSchema.nullable(),
    errorDetail: z.string().max(500).nullable(),
    createdAt: UtcTimestampSchema,
    updatedAt: UtcTimestampSchema,
  })
  .strict()
  .refine((m) => (m.kind === 'document' && m.status === 'ready') === (m.pageCount !== null), {
    path: ['pageCount'],
    message: 'pageCount is set for a ready document and for nothing else',
  });
export type MediaDto = z.infer<typeof MediaDtoSchema>;

export const MediaListResponseSchema = z
  .object({
    items: z.array(MediaDtoSchema),
    storage: z
      .object({
        usedBytes: z.number().int().nonnegative(),
        limitBytes: z.number().int().positive(),
      })
      .strict(),
  })
  .strict();
export type MediaListResponse = z.infer<typeof MediaListResponseSchema>;

export const MediaUploadResponseSchema = z.object({ media: MediaDtoSchema }).strict();
export type MediaUploadResponse = z.infer<typeof MediaUploadResponseSchema>;

/**
 * `PATCH /api/media/:id` changes any subset of the fields below (at least one)
 * and answers with the `MediaDto`.
 * - `name`: null or an empty string goes back to the file name supplied at upload.
 * - `defaultDurationMs`: images only, and within the configured image duration
 *   limits; the API answers 400 `validation_failed` otherwise.
 * - `folderId`: null moves the item to the root. An unknown folder answers 404.
 * - `tagIds`: the complete new set of media tags. Alternatively, `tagChanges` lists ids to
 *   add and remove. An unknown tag to set or add, or one of the display scope, answers 404; a
 *   tag to remove that is unknown matches nothing. A patch of tags alone that changes no tag
 *   writes nothing and no audit row.
 * - `availableFrom` and `availableUntil`: sent together; null removes that side
 *   of the window; from must be before until when both are set.
 */
export const MediaPatchSchema = z
  .object({
    name: clearableLabelSchema(ABSOLUTE.maxNameLength, 'name').optional(),
    description: DescriptionInputSchema.optional(),
    defaultDurationMs: z
      .number()
      .int()
      .positive()
      .max(ABSOLUTE.maxItemDurationMs)
      .nullable()
      .optional(),
    folderId: FolderIdSchema.nullable().optional(),
    tagIds: TagIdsInputSchema.optional(),
    tagChanges: TagChangesSchema.optional(),
    availableFrom: LocalDateTimeSchema.nullable().optional(),
    availableUntil: LocalDateTimeSchema.nullable().optional(),
  })
  .strict()
  .refine((p) => p.tagIds === undefined || p.tagChanges === undefined, {
    message: 'choose either tagIds or tagChanges',
  })
  .refine((patch) => Object.keys(patch).length > 0, { message: 'at least one field is required' })
  .refine((patch) => (patch.availableFrom === undefined) === (patch.availableUntil === undefined), {
    path: ['availableUntil'],
    message: 'send availableFrom and availableUntil together',
  })
  .refine(
    (patch) =>
      typeof patch.availableFrom !== 'string' ||
      typeof patch.availableUntil !== 'string' ||
      patch.availableFrom < patch.availableUntil,
    { path: ['availableUntil'], message: 'availableUntil must be after availableFrom' },
  );
export type MediaPatch = z.infer<typeof MediaPatchSchema>;

/**
 * `GET /api/media/:id/usage`: where a media item is used.
 * - `playlists`: the playlists that contain it, each once, ordered by name.
 *   Deleted playlists are left out.
 * - `displays`: the displays whose current publication contains it, ordered by name.
 * - `webPages`: the web pages that fall back to it (CMS-18), ordered by name. The image cannot
 *   be deleted while one does. The API always sends it; it is optional in the schema so that a
 *   client built before CMS-18 step 3 still reads the answer.
 */
export const MediaUsageResponseSchema = z
  .object({
    playlists: z.array(PlaylistRefSchema).max(ABSOLUTE.maxListItems),
    displays: z.array(DisplayRefSchema).max(ABSOLUTE.maxListItems),
    webPages: z.array(WebPageRefSchema).max(ABSOLUTE.maxListItems).optional(),
  })
  .strict();
export type MediaUsageResponse = z.infer<typeof MediaUsageResponseSchema>;

/**
 * `GET /api/media/:id/pages/:n`: page `n` of a ready document, as a JPEG image, served as the
 * thumbnail route serves one. `GET /api/media/:id/pages/:n/thumbnail` serves its thumbnail, for
 * the page strip; both take these parameters. `n` runs from 1 to the document's `pageCount`; a page past it, the
 * id of anything but a document, and a page row's own id answer 404.
 */
export const MediaPageParamsSchema = z
  .object({
    id: IdParamSchema.shape.id,
    n: z
      .string()
      .regex(/^[1-9][0-9]{0,2}$/, 'a page number without leading zeros')
      .transform(Number)
      .pipe(DocumentPageNumberSchema),
  })
  .strict();
export type MediaPageParams = z.infer<typeof MediaPageParamsSchema>;

/** Multipart field name that carries the file in `POST /api/media`. */
export const MEDIA_UPLOAD_FIELD = 'file';

/* ---- API <-> media worker exchange (D11). Files only, no network. ---- */

/**
 * The worker's ceiling on a job's timeout, whatever the job's spec says, and the timeout the API
 * gives a document job: rendering up to `maxDocumentPages` pages takes far longer than
 * inspecting an image (CMS-17 section 4.1). The API's queue allows each waiting job its own
 * timeout and that of every job ahead of it, so both sides read this one number.
 */
export const MEDIA_JOB_MAX_TIMEOUT_MS = 120_000;

/** Written by the API as `inbox/<jobId>.json` next to the bytes at `inbox/<jobId>`. */
export const MediaJobSpecSchema = z
  .object({
    schemaVersion: z.literal(1),
    jobId: UuidSchema,
    limits: z
      .object({
        maxBytes: z.number().int().positive(),
        maxImageSidePx: z.number().int().positive(),
        maxImagePixels: z.number().int().positive(),
        maxVideoWidthPx: z.number().int().positive(),
        maxVideoHeightPx: z.number().int().positive(),
        maxVideoDurationMs: z.number().int().positive(),
        maxDocumentPages: z.number().int().positive().max(ABSOLUTE.maxDocumentPages),
        timeoutMs: z.number().int().positive(),
      })
      .strict(),
  })
  .strict();
export type MediaJobSpec = z.infer<typeof MediaJobSpecSchema>;

/**
 * An accepted image or video. Its kind and type are those a manifest carries; a document has its
 * own verdict below.
 */
const MediaJobAcceptedFileSchema = z
  .object({
    schemaVersion: z.literal(1),
    jobId: UuidSchema,
    outcome: z.literal('accepted'),
    kind: ManifestAssetKindSchema,
    mimeType: ManifestMediaTypeSchema,
    width: z.number().int().positive().max(100_000),
    height: z.number().int().positive().max(100_000),
    durationMs: z.number().int().positive().max(ABSOLUTE.maxItemDurationMs).nullable(),
    codec: z.string().max(40).nullable(),
  })
  .strict();

const pageSideSchema = z.number().int().min(DOCUMENT_PAGE.minSidePx).max(DOCUMENT_PAGE.longSidePx);

/** One page image and its thumbnail, as the worker wrote them into `outbox/<jobId>.pages/`. */
export const MediaJobPageSchema = z
  .object({
    fileName: z.string().regex(/^page-[0-9]{3}\.jpg$/),
    width: pageSideSchema,
    height: pageSideSchema,
    bytes: z.number().int().positive().max(DOCUMENT_PAGE.maxBytes),
    thumbFileName: z.string().regex(/^page-[0-9]{3}\.thumb\.jpg$/),
    thumbBytes: z.number().int().positive().max(DOCUMENT_PAGE.maxThumbBytes),
  })
  .strict()
  .refine((p) => Math.max(p.width, p.height) === DOCUMENT_PAGE.longSidePx, {
    message: `a page's longer side is ${DOCUMENT_PAGE.longSidePx} px`,
  });
export type MediaJobPage = z.infer<typeof MediaJobPageSchema>;

/**
 * An accepted document: its page count and each page in order, page `n` in the file
 * `documentPageFileName(n)` with its thumbnail in `documentPageThumbFileName(n)`, and page 1's
 * size as the document's. The document's own thumbnail is page 1's, written as for an image to
 * `outbox/<jobId>.thumb.jpg`. The API still opens and checks every page and thumbnail file itself
 * (CMS-17 section 4.2).
 */
const MediaJobAcceptedDocumentSchema = z
  .object({
    schemaVersion: z.literal(1),
    jobId: UuidSchema,
    outcome: z.literal('accepted'),
    kind: z.literal('document'),
    mimeType: z.literal('application/pdf'),
    width: pageSideSchema,
    height: pageSideSchema,
    pageCount: DocumentPageNumberSchema,
    pages: z.array(MediaJobPageSchema).min(1).max(ABSOLUTE.maxDocumentPages),
  })
  .strict()
  .superRefine((d, ctx) => {
    if (d.pages.length !== d.pageCount) {
      ctx.addIssue({ code: 'custom', path: ['pages'], message: 'one entry per page' });
      return;
    }
    d.pages.forEach((page, index) => {
      if (page.fileName !== documentPageFileName(index + 1)) {
        ctx.addIssue({
          code: 'custom',
          path: ['pages', index, 'fileName'],
          message: `page ${index + 1} is ${documentPageFileName(index + 1)}`,
        });
      }
      if (page.thumbFileName !== documentPageThumbFileName(index + 1)) {
        ctx.addIssue({
          code: 'custom',
          path: ['pages', index, 'thumbFileName'],
          message: `page ${index + 1}'s thumbnail is ${documentPageThumbFileName(index + 1)}`,
        });
      }
    });
    const first = d.pages[0];
    if (first !== undefined && (first.width !== d.width || first.height !== d.height)) {
      ctx.addIssue({ code: 'custom', path: ['width'], message: "the document's size is page 1's" });
    }
  });

const MediaJobAcceptedSchema = z.discriminatedUnion('kind', [
  MediaJobAcceptedFileSchema,
  MediaJobAcceptedDocumentSchema,
]);

const MediaJobRejectedSchema = z
  .object({
    schemaVersion: z.literal(1),
    jobId: UuidSchema,
    outcome: z.literal('rejected'),
    errorCode: MediaErrorCodeSchema,
    errorDetail: z.string().max(500).nullable(),
  })
  .strict();

/**
 * Written by the worker as `outbox/<jobId>.json`. The worker is untrusted:
 * the API re-validates this document and computes bytes and SHA-256 itself.
 */
export const MediaJobResultSchema = z.discriminatedUnion('outcome', [
  MediaJobAcceptedSchema,
  MediaJobRejectedSchema,
]);
export type MediaJobResult = z.infer<typeof MediaJobResultSchema>;
