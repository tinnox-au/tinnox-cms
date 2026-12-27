import {
  hasTextLook,
  MANIFEST_SCHEMA_VERSION,
  MANIFEST_SCHEMA_VERSION_V2,
  MANIFEST_SCHEMA_VERSION_V3,
  MANIFEST_SCHEMA_VERSION_V4,
  MANIFEST_SCHEMA_VERSION_V5,
  MANIFEST_SCHEMA_VERSION_V6,
  MANIFEST_SCHEMA_VERSION_V7,
  MANIFEST_SCHEMA_VERSION_V8,
  MANIFEST_SCHEMA_VERSION_V9,
  manifestItemDownloads,
  ManifestSchema,
  type Limits,
  type Manifest,
} from '@tinnox/contracts';
import { markPlanned, type PlannedPublication } from './planned.ts';
import { buildPublicationDraft, touchWithWebIssues } from './playlist.ts';
import type {
  AppRecord,
  DisplayTarget,
  DraftItem,
  MediaRecord,
  PlaybackOptions,
  PublicationDraft,
  PublicationValidator,
  PublishIssue,
  ResolvedMediaItem,
} from './types.ts';

export interface ManifestIdentity {
  readonly publicationId: string;
  /** UTC instant of publication. */
  readonly createdAt: Date;
}

/** True when the draft uses a playback option or time rule that only manifest v2 carries. */
export function needsV2(draft: PublicationDraft): boolean {
  return (
    draft.transition !== 'cut' ||
    draft.shuffle ||
    draft.rotation !== 0 ||
    draft.workingHours !== null ||
    draft.items.some(
      (item) =>
        // An app and a map have no availability window.
        item.kind !== 'app' &&
        item.kind !== 'wayfinding' &&
        (item.availableFrom !== null || item.availableUntil !== null),
    )
  );
}

/**
 * True when the draft uses something only manifest version 8 carries: a date on an event, or a
 * text app with a size, weight or side of its own. The compiler reminds nobody of the second:
 * such settings are assignable to the older versions' types, and refused by their schemas.
 */
function needsV8(draft: PublicationDraft): boolean {
  return (
    draft.items.some((item) => item.kind === 'app' && hasTextLook(item.content)) ||
    (draft.schedule !== null &&
      draft.schedule.events.some((event) => event.startDate !== null || event.endDate !== null))
  );
}

/**
 * True when the draft uses something only manifest version 9 carries: a layout in its schedule
 * (CMS-203). The planner sets `layouts` whenever the default or an event names one; the other
 * two are read as well, so a draft that names a layout without listing it fails the built
 * document's own check instead of going out as an older version.
 */
function needsV9(draft: PublicationDraft): boolean {
  return (
    draft.schedule !== null &&
    (draft.schedule.layouts !== undefined ||
      draft.schedule.defaultLayout !== undefined ||
      draft.schedule.events.some((event) => event.layout !== undefined))
  );
}

/**
 * The oldest manifest version that carries the draft: 9 with a layout in its schedule (CMS-203),
 * else 8 with a first or a last day on an event of its schedule (CMS-199) or a text app with a
 * look of its own (CMS-200), else 7 with a map (wayfinding step 3.1) or a directory app
 * (CMS-142; with a layout, a schedule or neither, and with web items or none), else 6 with a
 * web item (CMS-18), else 5 with a layout, 4 with a schedule, 3 with an app, 2 with a v2
 * option, else 1. So version 9 and version 8 are each written exactly when something in the
 * draft needs it (`needsV9`, `needsV8`), version 7 exactly when an item is a map or a
 * directory, which versions 3 to 6 refuse, and version 6 exactly when one is a web item and
 * neither, and every other screen keeps getting the version it got before.
 */
export function manifestVersionFor(draft: PublicationDraft): 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 {
  if (needsV9(draft)) return MANIFEST_SCHEMA_VERSION_V9;
  if (needsV8(draft)) return MANIFEST_SCHEMA_VERSION_V8;
  if (
    draft.items.some(
      (item) =>
        item.kind === 'wayfinding' || (item.kind === 'app' && item.content.type === 'directory'),
    )
  ) {
    return MANIFEST_SCHEMA_VERSION_V7;
  }
  if (draft.items.some((item) => item.kind === 'web')) return MANIFEST_SCHEMA_VERSION_V6;
  if (draft.zones !== null) return MANIFEST_SCHEMA_VERSION_V5;
  if (draft.schedule !== null) return MANIFEST_SCHEMA_VERSION_V4;
  if (draft.items.some((item) => item.kind === 'app')) return MANIFEST_SCHEMA_VERSION_V3;
  return needsV2(draft) ? MANIFEST_SCHEMA_VERSION_V2 : MANIFEST_SCHEMA_VERSION;
}

function v1Asset(item: ResolvedMediaItem) {
  return {
    assetId: item.assetId,
    mediaType: item.mediaType,
    kind: item.kind,
    bytes: item.bytes,
    sha256: item.sha256,
    durationMs: item.durationMs,
    fit: item.fit,
    width: item.width,
    height: item.height,
  };
}

/**
 * Turns a validated draft into the immutable manifest document, in the oldest
 * version that carries it (`manifestVersionFor`), so unchanged screens keep the
 * same kind of document. The result is checked against its schema; a failure
 * here is a programming error.
 */
export function buildManifest(draft: PublicationDraft, identity: ManifestIdentity): Manifest {
  if (draft.zones !== null && draft.schedule !== null) {
    throw new Error('a draft has a schedule or zones, not both');
  }
  const version = manifestVersionFor(draft);
  const header = {
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    publicationId: identity.publicationId,
    displayId: draft.displayId,
    createdAt: identity.createdAt.toISOString(),
    canvas: { width: draft.canvas.width, height: draft.canvas.height },
    contentRect: draft.contentRect === null ? null : { ...draft.contentRect },
    muted: true,
  };
  // shortcut: no per-player version negotiation; a v1 player keeps old content when v2 is needed. Add a schemaVersion signal on GET /player/manifest when a non-browser route ships.
  let candidate: unknown;
  if (version === MANIFEST_SCHEMA_VERSION) {
    // Version 1 has no app, web or map items: manifestVersionFor gives 3 or a later version
    // whenever there is one.
    candidate = {
      ...header,
      schemaVersion: MANIFEST_SCHEMA_VERSION,
      assets: draft.items.flatMap((item) =>
        item.kind === 'app' || item.kind === 'web' || item.kind === 'wayfinding'
          ? []
          : [v1Asset(item)],
      ),
    };
  } else {
    // shortcut: site.timezone is seed-only and length-checked; an invalid zone throws here. Validate at site write when sites become editable.
    new Intl.DateTimeFormat('en', { timeZone: draft.timeZone });
    candidate = {
      ...header,
      schemaVersion: version,
      timeZone: draft.timeZone,
      transition: draft.transition,
      shuffle: draft.shuffle,
      rotation: draft.rotation,
      workingHours: draft.workingHours,
      assets: draft.items.map((item) => {
        if (item.kind === 'app') {
          return {
            kind: 'app',
            appId: item.appId,
            durationMs: item.durationMs,
            content: item.content,
          };
        }
        // manifestVersionFor gives 6 or a later version whenever there is a web item.
        if (item.kind === 'web') {
          return {
            kind: 'web',
            appId: item.appId,
            url: item.url,
            pageWidthPx: item.pageWidthPx,
            durationMs: item.durationMs,
            fallback: item.fallback === null ? null : { ...item.fallback },
            availableFrom: item.availableFrom,
            availableUntil: item.availableUntil,
          };
        }
        // manifestVersionFor gives 7 or a later version whenever there is a map.
        if (item.kind === 'wayfinding') {
          return {
            kind: 'wayfinding',
            appId: item.appId,
            durationMs: item.durationMs,
            map: { assetId: item.map.assetId, bytes: item.map.bytes, sha256: item.map.sha256 },
            hereRef: item.hereRef,
            facingDegrees: item.facingDegrees,
            categories: [...item.categories],
            code: item.code,
            ...(item.touch === undefined ? {} : { touch: { ...item.touch } }),
          };
        }
        return {
          ...v1Asset(item),
          availableFrom: item.availableFrom,
          availableUntil: item.availableUntil,
        };
      }),
      // Version 4 (and 6 to 9 with a schedule) is version 3 plus the schedule, copied field by
      // field; the dates of its events exist from version 8 on, which says both on every event.
      // The layouts, the default layout and an event's layout are version 9's (`needsV9`), and
      // absent from a draft of any other version.
      ...(draft.schedule === null
        ? {}
        : {
            schedule: {
              playlists: draft.schedule.playlists.map((playlist) => ({
                count: playlist.count,
                transition: playlist.transition,
                shuffle: playlist.shuffle,
              })),
              ...(draft.schedule.layouts === undefined
                ? {}
                : {
                    layouts: draft.schedule.layouts.map((layout) => ({
                      zones: layout.zones.map((zone) => ({
                        rect: {
                          x: zone.rect.x,
                          y: zone.rect.y,
                          width: zone.rect.width,
                          height: zone.rect.height,
                        },
                        playlist: zone.playlist,
                      })),
                    })),
                  }),
              ...(draft.schedule.defaultLayout === undefined
                ? {}
                : { defaultLayout: draft.schedule.defaultLayout }),
              events: draft.schedule.events.map((event) => ({
                ...(event.layout === undefined
                  ? { playlist: event.playlist }
                  : { layout: event.layout }),
                days: [...event.days],
                start: event.start,
                end: event.end,
                ...(version >= MANIFEST_SCHEMA_VERSION_V8
                  ? { startDate: event.startDate, endDate: event.endDate }
                  : {}),
              })),
            },
          }),
      // Version 5 (and 6 to 9 with a layout) is version 3 plus the zones, copied field by field.
      ...(draft.zones === null
        ? {}
        : {
            zones: draft.zones.map((zone) => ({
              rect: {
                x: zone.rect.x,
                y: zone.rect.y,
                width: zone.rect.width,
                height: zone.rect.height,
              },
              count: zone.count,
              transition: zone.transition,
              shuffle: zone.shuffle,
            })),
          }),
    };
  }
  // The discriminated union checks the candidate against the schema of its version.
  const parsed = ManifestSchema.safeParse(candidate);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new Error(
      `built manifest failed schema validation: ${first ? `${first.path.join('.')}: ${first.message}` : 'unknown'}`,
    );
  }
  return parsed.data;
}

/** The cap of `publication_manifest_shape` on `pg_column_size(manifest)` (migration 0024). */
export const MAX_MANIFEST_BYTES = 1_048_576;

/**
 * An upper bound on `pg_column_size(document::jsonb)` for a JSON text whose root is an object or
 * an array, worked out without the database: the UTF-8 bytes inside string literals once each,
 * and every other character (quotes, separators, brackets, digits, literals) eight times.
 *
 * Why eight. jsonb stores a 4-byte header for the whole value and 4 for each container, a 4-byte
 * entry for each element, key and value, a string's or key's bytes unescaped, and a number as a
 * numeric aligned to 4 bytes (up to 3 of padding; 6 bytes for zero, 8 for one base-10000 digit, at
 * most 8 + 2 per digit). Charge each key and each value the separator before it (`[`, `{`, `,`
 * or `:`), and each container its closing bracket:
 * - a string or key of n bytes costs 4 + n against at least 3 characters outside it (24) and n;
 * - a number of d characters costs at most 4 + 3 + 8 + 2d against d + 1 characters (8d + 8);
 * - `true`, `false`, `null` cost 4 against at least 5; a container 4 + 3 + 4 against 2 (16);
 * - the root container's 8 bytes against its closing bracket.
 * The worst case is a one-digit number, 15 bytes for 2 characters: 7.5 a character. Whitespace
 * and escapes only add characters; duplicate keys, which jsonb drops, only remove bytes.
 * The 32 more cover a root scalar's wrapping array, should one ever be measured.
 */
export function manifestBytesBound(text: string): number {
  let inside = 0;
  let outside = 0;
  let inString = false;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (!inString) {
      outside += 1;
      inString = code === 0x22;
    } else if (code === 0x22) {
      outside += 1;
      inString = false;
    } else if (code === 0x5c) {
      // An escape: the next character is never the closing quote. Both count as written, at
      // least the byte the escape stands for.
      inside += 2;
      i += 1;
    } else {
      // UTF-8 bytes of a UTF-16 unit; a surrogate pair is 4 bytes, 2 for each half.
      inside += code < 0x80 ? 1 : code < 0x800 || (code >= 0xd800 && code <= 0xdfff) ? 2 : 3;
    }
  }
  return inside + 8 * outside + 32;
}

/**
 * Why a built manifest cannot be stored (CMS-142, Q11 a): `bytes`, its size as the database
 * measures it, is over the cap. `path` names what was published, as a whole.
 */
export function manifestSizeIssues(
  bytes: number,
  path: 'playlist' | 'schedule' | 'layout',
): PublishIssue[] {
  if (bytes <= MAX_MANIFEST_BYTES) return [];
  const kb = (n: number) => Math.ceil(n / 1024);
  return [
    {
      index: null,
      code: 'manifest_too_large',
      path,
      message: `The ${path} is too large to send to a screen: it makes a screen document of ${kb(bytes)} KB, and the most is ${kb(MAX_MANIFEST_BYTES)} KB. Remove some items: each app or web page item carries a full copy of its settings.`,
    },
  ];
}

export interface PlanPublicationInput {
  readonly display: DisplayTarget;
  readonly items: readonly DraftItem[];
  readonly mediaById: ReadonlyMap<string, MediaRecord>;
  readonly appsById: ReadonlyMap<string, AppRecord>;
  readonly limits: Limits;
  /** The playlist's playback options. */
  readonly playback: PlaybackOptions;
  /** The delivery route of the target display (or any object with the same two methods). */
  readonly route: PublicationValidator;
  /**
   * Whether web pages are switched on (CMS-18 section 4.2): the environment's switch and the
   * organisation's flag, both on. Absent or false: a web item is refused.
   */
  readonly webPagesEnabled?: boolean;
  /**
   * Whether directories are switched on (DIRECTORY_APPS_ENABLED, CMS-142). Absent or false: a
   * directory item is refused.
   */
  readonly directoryEnabled?: boolean;
  /**
   * Whether what needs manifest version 8 is switched on (MANIFEST_V8_ENABLED, CMS-200). Absent
   * or false: a text app with a size, weight or side of its own is refused.
   */
  readonly textLookEnabled?: boolean;
}

// The type only: markPlanned stays off the package's entry (planned.ts, DEC-23).
export type { PlannedPublication } from './planned.ts';

export type PlanPublicationResult =
  | { readonly ok: true; readonly draft: PlannedPublication }
  | { readonly ok: false; readonly issues: readonly PublishIssue[] };

/**
 * The publishing rule, independent of any route implementation:
 * 1. the playlist must be valid and every item ready;
 * 2. it must not hold a map with touch on beside a web page;
 * 3. the target route must accept the resulting draft.
 * On success the caller assigns an id and calls `buildManifest`.
 */
export function planPublication(input: PlanPublicationInput): PlanPublicationResult {
  const built = buildPublicationDraft(
    input.display,
    input.items,
    input.mediaById,
    input.appsById,
    input.limits,
    input.playback,
    { enabled: input.webPagesEnabled === true },
    input.directoryEnabled === true,
    input.textLookEnabled === true,
  );
  if (!built.ok) return built;
  const issues = [...touchWithWebIssues(built.draft.items), ...input.route.validate(built.draft)];
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, draft: markPlanned(built.draft) };
}

/**
 * Distinct asset ids of every file a manifest names, in first-use order: its media items', its
 * web items' fallback images and its wayfinding items' maps (`manifestItemDownloads`), so each
 * gets a download URL as any other asset.
 */
export function manifestAssetIds(manifest: Manifest): string[] {
  return [...new Set(manifest.assets.flatMap(manifestItemDownloads).map((a) => a.assetId))];
}

/** Total bytes a player must store for a manifest (each distinct asset once). */
export function manifestStorageBytes(manifest: Manifest): number {
  const seen = new Set<string>();
  let total = 0;
  for (const asset of manifest.assets.flatMap(manifestItemDownloads)) {
    if (seen.has(asset.sha256)) continue;
    seen.add(asset.sha256);
    total += asset.bytes;
  }
  return total;
}
