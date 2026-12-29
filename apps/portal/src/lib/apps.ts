/**
 * Built-in apps in the portal (docs/portal-v2/stage-b.md, slice 2, section 8). Pure functions,
 * no DOM: the words for each type, the content of a new app, the editor's draft, what differs
 * from the saved app, the `PATCH /api/apps/:id` body for exactly those differences, the checks
 * that mirror `AppPatchSchema` in plain words, the contrast warning and the preview shapes.
 * The API stays the authority.
 */
import {
  APP_TYPES,
  AppCreateSchema,
  hasTextLook,
  type TEXT_LOOK_KEYS,
  type ApiErrorDetail,
  type AppContent,
  type AppDto,
  type AppType,
  type DisplayDto,
  type FitMode,
  type TextSettings,
} from '@tinnox/contracts';
import type { TextSizeFit } from '@tinnox/app-render';
import { sameJson } from '@tinnox/domain';
import { contrastRatio, parseColour } from './contrast.ts';
import { guidanceText, type Guided } from './guidance.ts';
import { patchOf, type ChangedFields } from './patchOf.ts';
import type { CanvasPreviewShape } from './displayForm.ts';
import { shapeOfDisplay } from './screenDetailCanvas.ts';
import { matchesSearch, type SortAccessors, type SortState } from './listView.ts';

export const APP_TYPE_LABELS: { readonly [K in AppType]: string } = {
  clock: 'Clock',
  date: 'Date',
  countdown: 'Countdown',
  ticker: 'Ticker',
  qr: 'QR code',
  text: 'Text',
  directory: 'Directory',
};

export const APP_TYPE_DESCRIPTIONS: { readonly [K in AppType]: string } = {
  clock: "The current time at the screen's site.",
  date: "Today's date at the screen's site.",
  countdown: 'Time left until a date and time you choose.',
  ticker: 'A line of text that scrolls across the screen.',
  qr: 'A code people scan with a phone camera.',
  text: 'A heading and a short message.',
  directory: 'A titled table, such as the tenants on each level.',
};

/**
 * The types the Apps page offers: Directory only while the environment's switch is on
 * (`features.directory`, CMS-142), since no player shows one until it reads manifest version 7.
 */
export function offeredAppTypes(directory: boolean): readonly AppType[] {
  return directory ? APP_TYPES : APP_TYPES.filter((type) => type !== 'directory');
}

/** The types whose preview depends on this computer's time zone. */
export function isTimeBased(type: AppType): boolean {
  return type === 'clock' || type === 'date' || type === 'countdown';
}

/** Said next to every preview of a time-based app; `zone` is this computer's time zone. */
export function previewZoneNote(zone: string): string {
  return `Times in this preview use this computer’s time zone (${zone}). Each screen uses its site’s time zone.`;
}

const two = (n: number): string => String(n).padStart(2, '0');

/** A local wall-clock time as `datetime-local` writes it: 'YYYY-MM-DDTHH:mm'. */
export function localDateTimeText(date: Date): string {
  return `${String(date.getFullYear())}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}`;
}

/** The content of a new app: white on black (black is "off" on LED), every field filled. */
export function defaultContent(type: AppType, nowMs: number): AppContent {
  const style = { textColour: '#ffffff', backgroundColour: '#000000' };
  switch (type) {
    case 'clock':
      return { type, settings: { hourCycle: '12', showSeconds: false, ...style } };
    case 'date':
      return { type, settings: { format: 'long', ...style } };
    case 'countdown': {
      const target = new Date(nowMs);
      target.setDate(target.getDate() + 7);
      target.setHours(9, 0, 0, 0);
      return {
        type,
        settings: {
          target: localDateTimeText(target),
          label: 'Opening in',
          finishedText: 'Now open',
          showSeconds: true,
          ...style,
        },
      };
    }
    case 'ticker':
      return { type, settings: { text: 'Welcome to TINNOX', speed: 'medium', ...style } };
    case 'qr':
      return { type, settings: { content: 'https://tinnox.com.au', caption: 'Scan me', ...style } };
    case 'text':
      return { type, settings: { heading: 'Welcome', body: '', ...style } };
    case 'directory':
      return {
        type,
        settings: {
          title: 'Directory',
          columns: [
            { kind: 'text', header: 'LVL' },
            { kind: 'text', header: 'TENANTS' },
          ],
          rows: [
            ['1', 'Example Tenant A'],
            ['2', 'Example Tenant B'],
            ['3', 'Example Tenant C'],
          ],
          sort: 'a-z',
          rowSlots: 'auto',
          textSize: 'auto',
          pageSeconds: 10,
          titleBarColour: '#1f3a5f',
          titleTextColour: '#ffffff',
          headerRowColour: '#333333',
          headerTextColour: '#ffffff',
          rowStripeColour: '#1a1a1a',
          ...style,
        },
      };
  }
}

/** The label of each date format: today's date written that way (the renderer's options). */
export function dateFormatLabel(format: 'long' | 'short' | 'numeric', nowMs: number): string {
  const options: Intl.DateTimeFormatOptions =
    format === 'long'
      ? { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }
      : format === 'short'
        ? { weekday: 'short', day: 'numeric', month: 'short' }
        : { day: '2-digit', month: '2-digit', year: 'numeric' };
  return new Intl.DateTimeFormat('en-AU', options).format(nowMs);
}

/** True when a countdown target (this computer's zone) is not in the future. */
export function countdownPassed(target: string, nowMs: number): boolean {
  const at = new Date(target).getTime();
  return !Number.isNaN(at) && at <= nowMs;
}

// ---------------------------------------------------------------------------
// The editor's draft

/**
 * What the form holds, as typed. `content.settings.target` may be `INCOMPLETE_DATE_TIME`
 * (lib/mediaDetailDraft.ts), which fails the date check like any malformed value.
 */
export interface AppDraft {
  readonly name: string;
  readonly description: string;
  readonly content: AppContent;
}

export function appDraftFromDto(app: AppDto): AppDraft {
  return { name: app.name, description: app.description ?? '', content: app.content };
}

function descriptionToSave(text: string): string | null {
  const trimmed = text.replace(/\r\n?/g, '\n').trim();
  return trimmed === '' ? null : trimmed;
}

/** A JSON value with every string, at any depth, as the server stores it. */
function tidied(value: unknown): unknown {
  if (typeof value === 'string') return value.replace(/\r\n?/g, '\n').trim();
  if (Array.isArray(value)) return value.map(tidied);
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, tidied(inner)]));
  }
  return value;
}

/**
 * Whether two JSON values (an app's content) are the same once every string, at any depth, has
 * its line endings and the spaces at its ends tidied as the server stores it (`sameJson`).
 */
export function sameOnceTidied(a: unknown, b: unknown): boolean {
  return sameJson(tidied(a), tidied(b));
}

/** The fields of the form, by the key an error is stored under. */
export type AppErrors = Readonly<Record<string, string>>;

export const NO_APP_ERRORS: AppErrors = Object.freeze({});

/** What an operator reads for each field, for the error summary. */
export const APP_FIELD_LABELS: Readonly<Record<string, string>> = {
  name: 'Name',
  description: 'Description',
  target: 'Counts down to',
  label: 'Label',
  finishedText: 'When it ends, show',
  text: 'Text',
  content: 'Content',
  caption: 'Caption',
  heading: 'Heading',
  body: 'Message',
  title: 'Title',
  columns: 'Columns',
  sort: 'Sort',
  rows: 'Rows',
  rowSlots: 'Row slots',
  textSize: 'Text size',
  textWeight: 'Weight',
  textAlign: 'Alignment',
  pageSeconds: 'Seconds per page',
  textColour: 'Text colour',
  backgroundColour: 'Background colour',
  rowStripeColour: 'Row stripe colour',
  titleBarColour: 'Title bar colour',
  titleTextColour: 'Title text colour',
  headerRowColour: 'Header row colour',
  headerTextColour: 'Header text colour',
  form: 'App',
};

/** A directory's row (`rows.3`) or cell (`rows.3.1`): its numbers, from 0, or null. */
function rowField(field: string): readonly number[] | null {
  return /^rows(?:\.\d+){1,2}$/u.test(field) ? field.split('.').slice(1).map(Number) : null;
}

/** A directory's column header (`columns.1.header`): its column's number, from 0, or null. */
export function headerField(field: string): number | null {
  const match = /^columns\.(\d+)\.header$/u.exec(field);
  return match === null ? null : Number(match[1]);
}

/** What the summary calls a field: "Row 4, column 2" for a directory's cell. */
export function appFieldLabel(field: string): string {
  const column = headerField(field);
  if (column !== null) return `Column ${String(column + 1)} header`;
  const at = rowField(field);
  if (at === null) return APP_FIELD_LABELS[field] ?? field;
  const [row = 0, cell] = at;
  const label = `Row ${String(row + 1)}`;
  return cell === undefined ? label : `${label}, column ${String(cell + 1)}`;
}

/**
 * The fields in the order of the form, so the summary reads top to bottom: a directory's headers
 * after its other column errors, by column, and its rows and cells after its other row errors,
 * by row and then cell.
 */
export function appErrorFields(errors: AppErrors): readonly string[] {
  const headers = Object.keys(errors)
    .filter((field) => headerField(field) !== null)
    .sort((a, b) => (headerField(a) ?? 0) - (headerField(b) ?? 0));
  const cells = Object.keys(errors)
    .flatMap((field) => {
      const at = rowField(field);
      return at === null ? [] : [{ field, row: at[0] ?? 0, cell: at[1] ?? -1 }];
    })
    .sort((a, b) => a.row - b.row || a.cell - b.cell)
    .map(({ field }) => field);
  return Object.keys(APP_FIELD_LABELS).flatMap((field) => [
    ...(errors[field] === undefined ? [] : [field]),
    ...(field === 'columns' ? headers : []),
    ...(field === 'rows' ? cells : []),
  ]);
}

/** The fields of an app that `PATCH /api/apps/:id` takes. */
export type AppFields = Pick<AppDto, 'name' | 'description' | 'content'>;

function storedFields(saved: AppFields): AppFields {
  return { name: saved.name, description: saved.description, content: saved.content };
}

/**
 * The draft as the fields `patchOf` compares with what is stored: a field that would be stored as
 * it is now (a name typed back with a space, a colour in capitals) takes the stored value, so it
 * is no change; any other is sent as typed, and the schema tidies it as the server will.
 */
function draftFields(draft: AppDraft, saved: AppFields): AppFields {
  return {
    name: draft.name.trim() === saved.name ? saved.name : draft.name,
    description:
      descriptionToSave(draft.description) === saved.description
        ? saved.description
        : draft.description,
    content: sameOnceTidied(draft.content, saved.content) ? saved.content : draft.content,
  };
}

export function appIsDirty(draft: AppDraft, saved: AppDto): boolean {
  return patchOf(storedFields(saved), draftFields(draft, saved)) !== null;
}

const REQUIRED: Readonly<Record<string, string>> = {
  name: 'Enter a name.',
  text: 'Enter the text to scroll.',
  content: 'Enter what the code should hold, such as a web address.',
  finishedText: 'Enter what to show when the countdown ends.',
};
const DATE_MESSAGE = 'Enter a full date and time, year 1000 or later.';

/**
 * The field an issue or a server detail belongs to: `content.settings.text` is `text`, and a
 * directory's `content.settings.rows.3.1` its cell `rows.3.1`, `content.settings.rows.3` its row,
 * and `content.settings.columns.1.header` its header `columns.1.header`.
 */
function fieldOf(path: readonly PropertyKey[]): string {
  const [first, second, third, row, cell] = path;
  if (first === 'name' || first === 'description') return first;
  if (first !== 'content' || second !== 'settings' || typeof third !== 'string') return 'form';
  const field = [third, row, cell]
    .filter((part) => part !== undefined)
    .map(String)
    .join('.');
  return rowField(field) !== null || headerField(field) !== null ? field : third;
}

/**
 * The fields of `AppPatchSchema`, without the version its content is sent with, which the API
 * client adds (`patchApp`).
 */
const AppFieldsSchema = AppCreateSchema.partial();

export type AppDraftResult =
  | { readonly ok: true; readonly value: ChangedFields<AppFields> | null }
  | { readonly ok: false; readonly errors: AppErrors };

/**
 * Checks the fields that changed and gives the body for `PATCH /api/apps/:id`, those fields as
 * the schema tidied them (`patchOf`, D24; null when nothing changed). A field left as it was is
 * neither sent nor checked. Messages are the plain words of the spec, not the schema's.
 */
export function validateAppDraft(draft: AppDraft, saved: AppDto): AppDraftResult {
  const stored = storedFields(saved);
  const fields = draftFields(draft, saved);
  const patch = patchOf(stored, fields);
  if (patch === null) return { ok: true, value: null };
  const parsed = AppFieldsSchema.safeParse(patch);
  if (parsed.success) return { ok: true, value: patchOf(stored, { ...fields, ...parsed.data }) };
  const errors: Record<string, string> = {};
  for (const issue of parsed.error.issues) {
    const field = fieldOf(issue.path);
    if (errors[field] !== undefined) continue;
    if (field === 'target') errors[field] = DATE_MESSAGE;
    else if (field === 'heading' && issue.code === 'custom') {
      errors[field] = 'Enter a heading or a message.';
    } else if (issue.code === 'too_small') {
      errors[field] = REQUIRED[field] ?? 'Enter a value.';
    } else if (issue.code === 'too_big' && 'maximum' in issue) {
      // A directory's rows and columns are counted in rows and columns, any other text in characters.
      const unit = field === 'rows' || field === 'columns' ? field : 'characters';
      errors[field] = `Use at most ${String(issue.maximum)} ${unit}.`;
    } else if (issue.code === 'invalid_format' && field.endsWith('Colour')) {
      errors[field] = 'Choose a colour.';
    } else if (issue.code === 'invalid_format' && issue.message.endsWith('broken character')) {
      errors[field] = 'Remove the broken character.';
    } else if (issue.code === 'invalid_format') {
      errors[field] = 'Remove the tabs, line breaks or hidden direction characters.';
    } else if (issue.code === 'custom') {
      // A directory's own rules ("choose an arrow"), as a sentence.
      errors[field] = `${issue.message.charAt(0).toUpperCase()}${issue.message.slice(1)}.`;
    } else {
      errors[field] = issue.message;
    }
  }
  return { ok: false, errors };
}

/** A refusal's field details as messages at the fields; unknown paths go to `form`. */
export function appErrorsFromApi(details: readonly ApiErrorDetail[]): AppErrors {
  const errors: Record<string, string> = {};
  for (const detail of details) {
    const field = fieldOf(detail.path.split('.'));
    const message = detail.message.trim();
    errors[field] ??=
      message === ''
        ? 'The server refused this value.'
        : `The server refused this value: ${message}`;
  }
  return errors;
}

// ---------------------------------------------------------------------------
// A text app's look

/** One choice of a text app's look, for its heading and message together (CMS-200). */
export interface TextLookChoice {
  readonly key: (typeof TEXT_LOOK_KEYS)[number];
  readonly hint?: string;
  /** The option the settings hold no key for: how every text app looked before the choices. */
  readonly unset: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
}

/** The choices in the order of the form. */
export const TEXT_LOOK: readonly TextLookChoice[] = [
  {
    key: 'textSize',
    hint: 'Auto picks the size from the text. A size you choose stays the same, and shrinks only when the text does not fit.',
    unset: 'auto',
    options: [
      { value: 'auto', label: 'Auto' },
      { value: 'small', label: 'Small' },
      { value: 'medium', label: 'Medium' },
      { value: 'large', label: 'Large' },
    ],
  },
  {
    key: 'textWeight',
    unset: 'bold',
    options: [
      { value: 'bold', label: 'Bold' },
      { value: 'normal', label: 'Normal' },
    ],
  },
  {
    key: 'textAlign',
    unset: 'centre',
    options: [
      { value: 'left', label: 'Left' },
      { value: 'centre', label: 'Centre' },
      { value: 'right', label: 'Right' },
    ],
  },
];

/**
 * The editor of a text app shows the choices while they are switched on (`features.manifestV8` of
 * the session, CMS-199), and otherwise while the saved app or the form has one, so that it can be
 * taken away.
 */
export function offersTextLook(switchedOn: boolean, saved: AppContent, draft: AppContent): boolean {
  return draft.type === 'text' && (switchedOn || hasTextLook(saved) || hasTextLook(draft));
}

/** The option a text app has for a choice. */
export function textLookOf(settings: TextSettings, choice: TextLookChoice): string {
  return settings[choice.key] ?? choice.unset;
}

/** The settings with one choice made; the option that is stored as no key takes the key away. */
export function withTextLook(
  settings: TextSettings,
  choice: TextLookChoice,
  value: string,
): TextSettings {
  const { [choice.key]: _before, ...rest } = settings;
  return value === choice.unset ? rest : { ...rest, [choice.key]: value };
}

/** The notice under the preview when a text app does not fit at a size chosen for it, or null. */
export function sizeFitGuidance(content: AppContent, fit: TextSizeFit): Guided | null {
  const size = content.type === 'text' ? content.settings.textSize : undefined;
  if (size === undefined || fit === 'fits') return null;
  const label = TEXT_LOOK[0]?.options.find((option) => option.value === size)?.label ?? size;
  const split = `A word does not fit on one line at ${label} on this screen shape, so it is split`;
  const facts = {
    smaller: `The text does not fit at ${label} on this screen shape, so it is shown smaller.`,
    split: `${split}.`,
    'split-smaller': `${split} and the text is shown smaller.`,
  };
  return {
    fact: facts[fit],
    action:
      size === 'small'
        ? 'Shorten the text or preview another shape.'
        : 'Choose a smaller size, shorten the text or preview another shape.',
    otherwise: 'Preview another shape to compare.',
  };
}

// ---------------------------------------------------------------------------
// Style and preview

/** WCAG text contrast that reads well from a distance; under it the editor warns, never blocks. */
export const CONTRAST_THRESHOLD = 4.5;

/**
 * The warning under the colours as `{ fact, action }` (SCR-18), or null when they contrast
 * enough: the fact for everyone, the instruction to choose other colours for a role that can
 * change the app, and for one that cannot, only what reads well.
 */
export function contrastGuidance(
  text: string,
  background: string,
  pair = 'text and background',
): Guided | null {
  const a = parseColour(text);
  const b = parseColour(background);
  if (a === null || b === null) return null;
  const ratio = contrastRatio(a, b);
  if (ratio >= CONTRAST_THRESHOLD) return null;
  // Rounded down, so a ratio just under the threshold never reads as 4.5.
  const shown = (Math.floor(ratio * 10) / 10).toFixed(1);
  return {
    fact: `The ${pair} colours are hard to tell apart (${shown}:1).`,
    action: 'Choose colours with more contrast; 4.5:1 or more reads well from a distance.',
    otherwise: '4.5:1 or more reads well from a distance.',
  };
}

/**
 * The warning in words for a reader who `readOnly` or not; null when the colours contrast enough.
 * `pair` names the two colours, for a directory's title, header and stripe.
 */
export function contrastWarning(
  text: string,
  background: string,
  readOnly = false,
  pair?: string,
): string | null {
  const guided = contrastGuidance(text, background, pair);
  return guided === null ? null : guidanceText(guided, !readOnly);
}

export interface PreviewShapeOption {
  readonly value: string;
  readonly label: string;
  readonly shape: CanvasPreviewShape;
  /** Of a screen; a general shape has none (`shownFit`). */
  readonly defaultFit?: FitMode;
}

function whole(width: number, height: number): CanvasPreviewShape {
  return { canvas: { width, height }, contentRect: null, contentRectOutOfBounds: false };
}

/** A screen as "Preview on" names it: "Lobby · 192 × 96". */
export function screenShapeLabel(display: Pick<DisplayDto, 'name' | 'canvas'>): string {
  return `${display.name} · ${String(display.canvas.width)} × ${String(display.canvas.height)}`;
}

/** The "Preview on" choices: landscape, portrait and square full HD, then each screen with its content rectangle. */
export function previewShapes(
  displays: readonly Pick<DisplayDto, 'id' | 'name' | 'canvas' | 'contentRect' | 'defaultFit'>[],
): readonly PreviewShapeOption[] {
  return [
    { value: 'landscape', label: 'Landscape 1920 × 1080', shape: whole(1920, 1080) },
    { value: 'portrait', label: 'Portrait 1080 × 1920', shape: whole(1080, 1920) },
    { value: 'square', label: 'Square 1080 × 1080', shape: whole(1080, 1080) },
    ...displays.map((display) => ({
      value: display.id,
      label: screenShapeLabel(display),
      shape: shapeOfDisplay(display),
      defaultFit: display.defaultFit,
    })),
  ];
}

/**
 * The "Preview on" choices of a text app that is offered a size (`offersTextLook`): those of
 * `previewShapes` with a wide and a tall strip, as a layout's thin zones are, in which less text
 * fits (CMS-200).
 */
export function textPreviewShapes(
  displays: Parameters<typeof previewShapes>[0],
): readonly PreviewShapeOption[] {
  const shapes = previewShapes(displays);
  const screens = shapes.length - displays.length;
  return [
    ...shapes.slice(0, screens),
    { value: 'wide-strip', label: 'Wide strip 1920 × 162', shape: whole(1920, 162) },
    { value: 'tall-strip', label: 'Tall strip 480 × 1080', shape: whole(480, 1080) },
    ...shapes.slice(screens),
  ];
}

/**
 * The pixels to lay the preview out in, when it must break and shrink the text exactly where the
 * screen does: for a text app with a size of its own, because the editor says how it fits (CMS-200).
 * Undefined for every other app, which is laid out in the frame itself.
 */
export function previewPixels(
  content: AppContent,
  { canvas, contentRect }: CanvasPreviewShape,
): { readonly width: number; readonly height: number } | undefined {
  if (content.type !== 'text' || content.settings.textSize === undefined) return undefined;
  return contentRect ?? canvas;
}

/** "Used in 2 playlists", "Not used". */
export function usedInLabel(count: number): string {
  if (count === 0) return 'Not used';
  return count === 1 ? '1 playlist' : `${String(count)} playlists`;
}

// ---------------------------------------------------------------------------
// The list

export const APP_SORT_ACCESSORS: SortAccessors<AppDto> = {
  name: (app) => app.name,
  type: (app) => APP_TYPE_LABELS[app.content.type],
  used: (app) => app.usageCount,
  updated: (app) => new Date(app.updatedAt),
};

export const DEFAULT_APP_SORT: SortState = { columnId: 'name', direction: 'asc' };

/** The apps a search (name and description) and a type filter (null for all) leave. */
export function filterAppList(
  apps: readonly AppDto[],
  query: string,
  type: AppType | null,
): readonly AppDto[] {
  return apps.filter(
    (app) =>
      (type === null || app.content.type === type) &&
      matchesSearch([app.name, app.description], query),
  );
}

/** The playlist names a 409 `app_in_use` refusal lists in its details. */
export function inUsePlaylistNames(details: readonly ApiErrorDetail[]): readonly string[] {
  return details.filter((detail) => detail.path === 'playlist').map((detail) => detail.message);
}
