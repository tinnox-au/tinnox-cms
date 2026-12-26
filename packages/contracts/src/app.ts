import { z } from 'zod';
import { ColourSchema } from './colour.ts';
import { DirectorySettingsSchema } from './directory.ts';
import {
  AppIdSchema,
  ExpectedUpdatedAtSchema,
  LocalDateTimeSchema,
  UtcTimestampSchema,
} from './ids.ts';
import { ABSOLUTE } from './limits.ts';
import { appTextSchema, DescriptionInputSchema, DescriptionSchema, NameSchema } from './text.ts';
import { WAYFINDING_APP_TYPE } from './wayfinding-screen.ts';
import { WEB_APP_TYPE } from './web-page.ts';

/**
 * Built-in apps. The type of an app is fixed for life. Twin of `app_type_known` (migration 0031).
 * A directory (CMS-142) rides in manifest version 7 only; versions 3 to 6 take the other six.
 */
export const APP_TYPES = [
  'clock',
  'date',
  'countdown',
  'ticker',
  'qr',
  'text',
  'directory',
] as const;
export const AppTypeSchema = z.enum(APP_TYPES);
export type AppType = z.infer<typeof AppTypeSchema>;

/**
 * Every type an app row may have: the built-in apps, the web page (CMS-18,
 * `web-page.ts`) and the Wayfinding app (CMS-117, `wayfinding-screen.ts`). The twin of
 * `app_type_known` (migrations 0024, 0030 and 0031). A web page is an app
 * row so that "where is this used", the playlist item of kind `app` and the play
 * record's `app_id` work for it unchanged; it is not a built-in app, so it is not in
 * `APP_TYPES`, which the Apps page and the manifest's `app` item read.
 */
export const LIBRARY_APP_TYPES = [...APP_TYPES, WEB_APP_TYPE, WAYFINDING_APP_TYPE] as const;
export const LibraryAppTypeSchema = z.enum(LIBRARY_APP_TYPES);
export type LibraryAppType = z.infer<typeof LibraryAppTypeSchema>;

/** Longest operator text per app field, in characters. */
export const APP_TEXT_LIMITS = {
  countdownLabel: 60,
  finishedText: 60,
  tickerText: 300,
  qrContent: 300,
  qrCaption: 80,
  heading: 60,
  body: 280,
} as const;

const style = { textColour: ColourSchema, backgroundColour: ColourSchema };

/*
 * Invariant: settings objects are JSON values: strings, numbers, booleans, and arrays and objects
 * of them (a directory's `columns` and `rows`, directory.ts); never `undefined`. The push
 * comparison (domain push.ts `sameJson`) and the editor's (portal lib/apps.ts `sameOnceTidied`)
 * compare them as such: arrays in order, objects key by key in any order.
 */

export const ClockSettingsSchema = z
  .object({ hourCycle: z.enum(['12', '24']), showSeconds: z.boolean(), ...style })
  .strict();
export type ClockSettings = z.infer<typeof ClockSettingsSchema>;

export const DATE_FORMATS = ['long', 'short', 'numeric'] as const;
export const DateSettingsSchema = z.object({ format: z.enum(DATE_FORMATS), ...style }).strict();
export type DateSettings = z.infer<typeof DateSettingsSchema>;

/** `target` is wall-clock time in the zone of each screen's site. */
export const CountdownSettingsSchema = z
  .object({
    target: LocalDateTimeSchema,
    label: appTextSchema(APP_TEXT_LIMITS.countdownLabel, 'label'),
    finishedText: appTextSchema(APP_TEXT_LIMITS.finishedText, 'finished text', {
      required: true,
    }),
    showSeconds: z.boolean(),
    ...style,
  })
  .strict();
export type CountdownSettings = z.infer<typeof CountdownSettingsSchema>;

export const TICKER_SPEEDS = ['slow', 'medium', 'fast'] as const;
export const TickerSettingsSchema = z
  .object({
    text: appTextSchema(APP_TEXT_LIMITS.tickerText, 'text', { required: true }),
    speed: z.enum(TICKER_SPEEDS),
    ...style,
  })
  .strict();
export type TickerSettings = z.infer<typeof TickerSettingsSchema>;

export const QrSettingsSchema = z
  .object({
    content: appTextSchema(APP_TEXT_LIMITS.qrContent, 'content', { required: true }),
    caption: appTextSchema(APP_TEXT_LIMITS.qrCaption, 'caption'),
    ...style,
  })
  .strict();
export type QrSettings = z.infer<typeof QrSettingsSchema>;

const textFields = {
  heading: appTextSchema(APP_TEXT_LIMITS.heading, 'heading'),
  body: appTextSchema(APP_TEXT_LIMITS.body, 'message', { multiLine: true }),
  ...style,
};
const hasText = (s: { heading: string; body: string }): boolean =>
  s.heading !== '' || s.body !== '';
const NO_TEXT = { path: ['heading'], message: 'enter a heading or a message' };

/**
 * A text app as manifest versions 3 to 7 carry it: every field but the choices below. Frozen with
 * those versions (manifest-frozen-apps.test.ts).
 */
export const TextSettingsV3Schema = z.object(textFields).strict().refine(hasText, NO_TEXT);

export const TEXT_SIZES = ['small', 'medium', 'large'] as const;
/** How a text app's heading and message look together (CMS-200). */
const textLook = {
  /** A share of the zone (app-render); without it, as large as fits. */
  textSize: z.exactOptional(z.enum(TEXT_SIZES)),
  /** Without it, bold. */
  textWeight: z.exactOptional(z.literal('normal')),
  /** Without it, centred. */
  textAlign: z.exactOptional(z.enum(['left', 'right'])),
};
/**
 * The choices manifest versions 3 to 7 cannot carry. Each is left out, never written as a value
 * of its own, when the text looks as it did before them: so an app saved before reads back as it
 * was written, one look has one form to compare, and only a text app with one of these keys needs
 * a newer manifest version. (A directory's `textSize: 'auto'` is written out: it came with it.)
 */
export const TEXT_LOOK_KEYS = ['textSize', 'textWeight', 'textAlign'] as const;

export const TextSettingsSchema = z
  .object({ ...textFields, ...textLook })
  .strict()
  .refine(hasText, NO_TEXT);
export type TextSettings = z.infer<typeof TextSettingsSchema>;

/**
 * What an app shows. Every field is required and none has a default, but for a text app's look
 * (`TEXT_LOOK_KEYS`), where a key left out has a meaning of its own.
 */
export const AppContentSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('clock'), settings: ClockSettingsSchema }).strict(),
  z.object({ type: z.literal('date'), settings: DateSettingsSchema }).strict(),
  z.object({ type: z.literal('countdown'), settings: CountdownSettingsSchema }).strict(),
  z.object({ type: z.literal('ticker'), settings: TickerSettingsSchema }).strict(),
  z.object({ type: z.literal('qr'), settings: QrSettingsSchema }).strict(),
  z.object({ type: z.literal('text'), settings: TextSettingsSchema }).strict(),
  z.object({ type: z.literal('directory'), settings: DirectorySettingsSchema }).strict(),
]);
export type AppContent = z.infer<typeof AppContentSchema>;

export const AppDtoSchema = z
  .object({
    id: AppIdSchema,
    name: z.string(),
    description: DescriptionSchema.nullable(),
    content: AppContentSchema,
    /** Live playlists that contain the app. */
    usageCount: z.number().int().nonnegative(),
    createdAt: UtcTimestampSchema,
    updatedAt: UtcTimestampSchema,
  })
  .strict();
export type AppDto = z.infer<typeof AppDtoSchema>;

/** `GET /api/apps`. */
export const AppListResponseSchema = z
  .object({ items: z.array(AppDtoSchema).max(ABSOLUTE.maxListItems) })
  .strict();
export type AppListResponse = z.infer<typeof AppListResponseSchema>;

/** `POST /api/apps` answers 201 with the `AppDto`. */
export const AppCreateSchema = z
  .object({
    name: NameSchema,
    description: DescriptionInputSchema.optional(),
    content: AppContentSchema,
  })
  .strict();
export type AppCreate = z.infer<typeof AppCreateSchema>;

/**
 * `PATCH /api/apps/:id`: at least one field. `content.type` must match the stored type.
 * `content` replaces every setting, a directory's rows among them, so it is sent with the version
 * it was edited from (D24): another stored version answers 409 `stale`. The name and the
 * description are single fields, last-writer-wins, and are sent without one.
 * `DELETE /api/apps/:id` answers 409 `app_in_use` while a live playlist contains the app.
 */
export const AppPatchSchema = z
  .object({
    name: NameSchema.optional(),
    description: DescriptionInputSchema.optional(),
    content: AppContentSchema.optional(),
    expectedUpdatedAt: ExpectedUpdatedAtSchema.optional(),
  })
  .strict()
  .refine((p) => Object.keys(p).length > 0, { message: 'send at least one field' })
  .refine((p) => (p.content === undefined) === (p.expectedUpdatedAt === undefined), {
    path: ['expectedUpdatedAt'],
    message: 'send it with content, and only with content',
  });
export type AppPatch = z.infer<typeof AppPatchSchema>;
