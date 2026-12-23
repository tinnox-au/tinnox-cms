/**
 * Layouts in the portal (docs/portal-v2/stage-b.md, slice 4, section 7). Pure functions, no
 * DOM: the one preset (a main zone and a band along the bottom), the editor's draft (each zone's
 * edges as typed) and its zone actions (docs/portal-v2/layout-canvas-editor-plan.md), what
 * differs from the saved layout, the body of `POST /api/layouts` and `PUT /api/layouts/:id`,
 * the checks in plain words, where a refusal's details belong, the zone sizes on a screen shape,
 * and the list's search, order and labels. The API stays the authority.
 */
import {
  ABSOLUTE,
  LAYOUT_UNITS,
  LayoutInputSchema,
  rectsOverlap,
  type ApiErrorDetail,
  type DisplayDto,
  type LayoutBox,
  type LayoutDto,
  type LayoutInput,
  type LayoutZoneInput,
  type PlaylistSummaryDto,
  type Rect,
} from '@tinnox/contracts';
import { effectiveContentRect, zoneRect } from '@tinnox/domain';
import { screenShapeLabel } from './apps.ts';
import type { CanvasPreviewShape } from './displayForm.ts';
import {
  boxOfEdges,
  fillBox,
  merged,
  overlapsOf,
  percentText,
  splitBox,
  unitsFromPercentText,
  type NamedArea,
  type PerAxis,
  type Side,
} from './layoutGeometry.ts';
import { matchesSearch, type SortAccessors, type SortState } from './listView.ts';
import { descriptionProblem, nameProblem } from './playlistEditor.ts';
import { parseStepperValue } from './stepper.ts';

// ---------------------------------------------------------------------------
// The preset

// shortcut: one preset (bottom band); top and side presets and a template gallery when the client asks (question 1).
/** The band's height in per cent of each screen's content area. */
export const BAND_PERCENT = { min: 5, max: 50, initial: 15 } as const;

const UNITS_PER_PERCENT = LAYOUT_UNITS / 100;

/** The preset: a main zone on top and a band of `percent` per cent along the bottom. */
export function bandZones(
  percent: number,
  mainPlaylistId: string,
  bandPlaylistId: string,
): LayoutZoneInput[] {
  const band = percent * UNITS_PER_PERCENT;
  return [
    { playlistId: mainPlaylistId, x: 0, y: 0, width: LAYOUT_UNITS, height: LAYOUT_UNITS - band },
    { playlistId: bandPlaylistId, x: 0, y: LAYOUT_UNITS - band, width: LAYOUT_UNITS, height: band },
  ];
}

function sameBox(a: LayoutBox, b: LayoutBox): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

/** The band height in whole per cent when the zones are exactly the preset, else null. */
export function bandPercentOf(zones: readonly LayoutBox[]): number | null {
  const band = zones[1];
  if (zones.length !== 2 || band === undefined) return null;
  const percent = band.height / UNITS_PER_PERCENT;
  if (!Number.isInteger(percent) || percent < BAND_PERCENT.min || percent > BAND_PERCENT.max) {
    return null;
  }
  const preset = bandZones(percent, '', '');
  return zones.every((zone, index) => {
    const other = preset[index];
    return other !== undefined && sameBox(zone, other);
  })
    ? percent
    : null;
}

/** The band height the Stepper's text gives: a whole number from 5 to 50, else null. */
export function bandPercentValue(text: string): number | null {
  const value = parseStepperValue(text);
  return value !== null &&
    Number.isInteger(value) &&
    value >= BAND_PERCENT.min &&
    value <= BAND_PERCENT.max
    ? value
    : null;
}

/** "Main zone" for 0; "Band" for 1 with the preset; otherwise "Zone {index + 1}". */
export function zoneLabel(index: number, preset: boolean): string {
  if (index === 0) return 'Main zone';
  if (index === 1 && preset) return 'Band';
  return `Zone ${String(index + 1)}`;
}

// ---------------------------------------------------------------------------
// The editor's draft

/** One zone as the form holds it: each edge in per cent of each screen's content area, as typed. */
export interface LayoutZoneDraft {
  /** '' while no playlist is chosen. */
  readonly playlistId: string;
  readonly left: string;
  readonly top: string;
  readonly right: string;
  readonly bottom: string;
}

export interface LayoutDraft {
  readonly name: string;
  readonly description: string;
  /** The Stepper's text while the zones are the preset; null otherwise. */
  readonly bandPercent: string | null;
  /** Position order: [0] is the main zone. The only source of the geometry. */
  readonly zones: readonly LayoutZoneDraft[];
}

export const ZONE_SIDES: readonly Side[] = ['left', 'right', 'top', 'bottom'];

export function zoneDraftOf(box: LayoutBox, playlistId: string): LayoutZoneDraft {
  return {
    playlistId,
    left: percentText(box.x),
    top: percentText(box.y),
    right: percentText(box.x + box.width),
    bottom: percentText(box.y + box.height),
  };
}

export function layoutDraftFromDto(layout: LayoutDto): LayoutDraft {
  const percent = bandPercentOf(layout.zones);
  return {
    name: layout.name,
    description: layout.description ?? '',
    bandPercent: percent === null ? null : String(percent),
    zones: layout.zones.map((zone) => zoneDraftOf(zone, zone.playlist.id)),
  };
}

function boxOfZone(zone: LayoutZoneDraft): LayoutBox | null {
  const left = unitsFromPercentText(zone.left);
  const top = unitsFromPercentText(zone.top);
  const right = unitsFromPercentText(zone.right);
  const bottom = unitsFromPercentText(zone.bottom);
  if (left === null || top === null || right === null || bottom === null) return null;
  return boxOfEdges(left, top, right, bottom);
}

/** One entry per zone: its box, or null when an edge does not read or Right or Bottom comes first. */
export function draftBoxes(draft: LayoutDraft): readonly (LayoutBox | null)[] {
  return draft.zones.map(boxOfZone);
}

/** Every box, or null while one does not read: what the zone actions work on. */
export function allBoxes(draft: LayoutDraft): readonly LayoutBox[] | null {
  const boxes = draftBoxes(draft);
  return boxes.every((box) => box !== null) ? boxes : null;
}

/** The zones to send, or null while a box does not read. */
export function draftInputZones(draft: LayoutDraft): LayoutZoneInput[] | null {
  const boxes = allBoxes(draft);
  return boxes === null
    ? null
    : boxes.map((box, index) => ({ playlistId: draft.zones[index]?.playlistId ?? '', ...box }));
}

// The rule of the playlist editor's private `descriptionToSave` (lib/playlistEditor.ts).
function descriptionToSave(text: string): string | null {
  const trimmed = text.replace(/\r\n?/g, '\n').trim();
  return trimmed === '' ? null : trimmed;
}

/** True while the zones are the preset and the band height typed is not 5 to 50. */
function bandDoesNotRead(draft: LayoutDraft): boolean {
  return draft.bandPercent !== null && bandPercentValue(draft.bandPercent) === null;
}

/**
 * True when the draft holds something other than the saved layout: another name, description,
 * playlist, zone count or box, an edge that does not read, or a band height that is not 5 to 50.
 * The text itself is not compared, so "085" for 85 is clean.
 */
export function layoutIsDirty(saved: LayoutDto, draft: LayoutDraft): boolean {
  const boxes = draftBoxes(draft);
  return (
    draft.name.trim() !== saved.name ||
    descriptionToSave(draft.description) !== saved.description ||
    bandDoesNotRead(draft) ||
    draft.zones.length !== saved.zones.length ||
    draft.zones.some((zone, index) => {
      const other = saved.zones[index];
      const box = boxes[index] ?? null;
      return (
        other === undefined ||
        box === null ||
        zone.playlistId !== other.playlist.id ||
        !sameBox(box, other) ||
        ZONE_SIDES.some((side) => unitsFromPercentText(zone[side]) === null)
      );
    })
  );
}

/** The band height typed; when it reads, zones 0 and 1 take the preset's edges, so `zones` keeps the last valid sizes. */
export function withBand(draft: LayoutDraft, text: string): LayoutDraft {
  const percent = bandPercentValue(text);
  if (percent === null) return { ...draft, bandPercent: text };
  const preset = bandZones(percent, '', '');
  return {
    ...draft,
    bandPercent: text,
    zones: draft.zones.map((zone, index) => {
      const box = preset[index];
      return box === undefined ? zone : zoneDraftOf(box, zone.playlistId);
    }),
  };
}

/** One edge typed. It leaves the preset at once, so the Band height field never jumps in above it. */
export function withEdge(draft: LayoutDraft, index: number, side: Side, text: string): LayoutDraft {
  return {
    ...draft,
    bandPercent: null,
    zones: draft.zones.map((zone, at) => (at === index ? { ...zone, [side]: text } : zone)),
  };
}

/** Outside the preset: back in it when the zones are exactly the preset again. Otherwise the same draft. */
export function withPresetDerived(draft: LayoutDraft): LayoutDraft {
  if (draft.bandPercent !== null) return draft;
  const boxes = allBoxes(draft);
  const percent = boxes === null ? null : bandPercentOf(boxes);
  return percent === null ? draft : { ...draft, bandPercent: String(percent) };
}

function withZones(
  draft: LayoutDraft,
  zones: readonly { readonly box: LayoutBox; readonly playlistId: string }[],
): LayoutDraft {
  return withPresetDerived({
    ...draft,
    bandPercent: null,
    zones: zones.map(({ box, playlistId }) => zoneDraftOf(box, playlistId)),
  });
}

/** Zone `index` halved: the first half keeps the playlist, the second goes last with none. Null when it cannot be split. */
export function splitZone(
  draft: LayoutDraft,
  index: number,
  into: 'columns' | 'rows',
  min: PerAxis,
): LayoutDraft | null {
  const boxes = allBoxes(draft);
  const box = boxes?.[index];
  if (boxes === null || box === undefined || boxes.length >= ABSOLUTE.maxLayoutZones) return null;
  const halves = splitBox(box, into, min);
  if (halves === null) return null;
  const zones = boxes.map((each, at) => ({
    box: at === index ? halves[0] : each,
    playlistId: draft.zones[at]?.playlistId ?? '',
  }));
  return withZones(draft, [...zones, { box: halves[1], playlistId: '' }]);
}

/**
 * Zone `index` removed; its space goes to the zones that exactly cover one of its sides, else it
 * is a gap. It is also a gap when another zone lies over it: a zone grown across it would overlap
 * that one. Null at two zones.
 */
export function removeZone(draft: LayoutDraft, index: number): LayoutDraft | null {
  const boxes = allBoxes(draft);
  const gone = boxes?.[index];
  if (boxes === null || gone === undefined || boxes.length <= 2) return null;
  const others = boxes.filter((_box, at) => at !== index);
  const left = others.some((box) => rectsOverlap(box, gone)) ? others : merged(boxes, index);
  const playlists = draft.zones.flatMap((zone, at) => (at === index ? [] : [zone.playlistId]));
  return withZones(
    draft,
    left.map((box, at) => ({ box, playlistId: playlists[at] ?? '' })),
  );
}

/** Zone `index` moved to position 0, the main zone; the others keep their order. */
export function mainFirst(draft: LayoutDraft, index: number): LayoutDraft {
  const zone = draft.zones[index];
  if (index === 0 || zone === undefined) return draft;
  return withPresetDerived({
    ...draft,
    bandPercent: null,
    zones: [zone, ...draft.zones.filter((_zone, at) => at !== index)],
  });
}

/** Zone `index` grown across its width or height to its neighbours or the border; only its text is rewritten. Null when edges do not read or nothing would change. */
export function fillZone(draft: LayoutDraft, index: number, axis: 'x' | 'y'): LayoutDraft | null {
  const boxes = allBoxes(draft);
  const zone = draft.zones[index];
  const box = boxes === null ? null : fillBox(boxes, index, axis);
  if (box === null || zone === undefined) return null;
  return withPresetDerived({
    ...draft,
    bandPercent: null,
    zones: draft.zones.with(index, zoneDraftOf(box, zone.playlistId)),
  });
}

/** What undo restores: the zones and the band text, never the name or the description. */
export type ZoneEdit = Pick<LayoutDraft, 'bandPercent' | 'zones'>;

export function zoneEditOf(draft: LayoutDraft): ZoneEdit {
  return { bandPercent: draft.bandPercent, zones: draft.zones };
}

export function withZoneEdit(draft: LayoutDraft, edit: ZoneEdit): LayoutDraft {
  return { ...draft, bandPercent: edit.bandPercent, zones: edit.zones };
}

/** How many zones play a playlist that holds a video. */
export function videoZoneCount(
  zones: readonly { readonly playlistId: string }[],
  playlists: readonly Pick<PlaylistSummaryDto, 'id' | 'kinds'>[],
): number {
  const holding = new Set(playlists.filter((p) => p.kinds.includes('video')).map((p) => p.id));
  return zones.filter((zone) => holding.has(zone.playlistId)).length;
}

/** Said when two or more zones play video: untested on hardware (DEC-22 test T1). A fact, for every role. */
export const VIDEO_IN_ZONES_NOTE =
  'Two or more zones play video. Several videos at once are not yet tested on every kind of player.';

// ---------------------------------------------------------------------------
// Checks

export type ZoneField = 'playlistId' | Side;

/** The messages of one zone, under their controls. */
export type LayoutZoneErrors = Partial<Record<ZoneField, string>>;

export interface LayoutErrors {
  readonly name?: string;
  readonly description?: string;
  readonly bandPercent?: string;
  /** A message that belongs to no control; shown in the error summary only. */
  readonly form?: string;
  /** By the zone's position, from 0. */
  readonly zones: ReadonlyMap<number, LayoutZoneErrors>;
}

export const NO_LAYOUT_ERRORS: LayoutErrors = Object.freeze({ zones: new Map() });

export type LayoutDraftResult =
  | { readonly ok: true; readonly value: LayoutInput }
  | { readonly ok: false; readonly errors: LayoutErrors };

const BAND_PERCENT_PROBLEM = `Enter a whole number from ${String(BAND_PERCENT.min)} to ${String(BAND_PERCENT.max)}.`;
const EDGE_PROBLEM = 'Enter a number from 0 to 100, with at most two decimals.';

function zoneLabels(draft: LayoutDraft): readonly string[] {
  return draft.zones.map((_zone, index) => zoneLabel(index, draft.bandPercent !== null));
}

/** "the main zone", "the band", "zone 3": a zone named inside a sentence. */
export function zoneInSentence(label: string): string {
  const lower = label.toLowerCase();
  return lower === 'main zone' || lower === 'band' ? `the ${lower}` : lower;
}

/** "Overlaps the main zone.", "Overlaps zone 2." */
function overlapProblem(label: string): string {
  return `Overlaps ${zoneInSentence(label)}.`;
}

/** The edge messages the draft gives by itself: an edge that does not read, an inverted pair, an overlap. */
function geometryErrors(draft: LayoutDraft): ReadonlyMap<number, LayoutZoneErrors> {
  const found = new Map<number, LayoutZoneErrors>();
  const labels = zoneLabels(draft);
  draft.zones.forEach((zone, index) => {
    const errors: Partial<Record<Side, string>> = {};
    const units = Object.fromEntries(
      ZONE_SIDES.map((side) => [side, unitsFromPercentText(zone[side])]),
    ) as Record<Side, number | null>;
    for (const side of ZONE_SIDES) if (units[side] === null) errors[side] = EDGE_PROBLEM;
    if (units.left !== null && units.right !== null && units.right <= units.left) {
      errors.right = 'The right edge must be to the right of the left edge.';
    }
    if (units.top !== null && units.bottom !== null && units.bottom <= units.top) {
      errors.bottom = 'The bottom edge must be below the top edge.';
    }
    if (Object.keys(errors).length > 0) found.set(index, errors);
  });
  for (const [index, earlier] of overlapsOf(draftBoxes(draft))) {
    found.set(index, { ...found.get(index), left: overlapProblem(labels[earlier] ?? '') });
  }
  return found;
}

/**
 * Where a dotted path of `LayoutInputSchema` belongs: `zones.1.x` at Left, `y` at Top, `width`
 * at Right, `height` at Bottom, `zones.1` (an overlap) at Left, `zones.1.playlistId` at the
 * Playlist select. Null for any other path, or an index with no zone.
 */
export function zoneFieldOfPath(
  path: string,
  zoneCount: number,
): { readonly zone: number; readonly field: ZoneField } | null {
  const match = /^zones\.(\d+)(?:\.(x|y|width|height|playlistId))?$/.exec(path);
  if (match === null) return null;
  const zone = Number(match[1]);
  if (zone >= zoneCount) return null;
  const field = (
    { x: 'left', y: 'top', width: 'right', height: 'bottom', playlistId: 'playlistId' } as const
  )[(match[2] ?? 'x') as 'x' | 'y' | 'width' | 'height' | 'playlistId'];
  return { zone, field };
}

function setZoneError(
  zones: Map<number, LayoutZoneErrors>,
  zone: number,
  field: ZoneField,
  message: string,
): void {
  const held = zones.get(zone) ?? {};
  if (held[field] === undefined) zones.set(zone, { ...held, [field]: message });
}

/**
 * Checks the draft and builds the whole layout for the API, or every message to show. The
 * description is always sent (the trimmed text, or null when blank), so clearing the field
 * clears it. When the plain-words checks pass, the body goes through `LayoutInputSchema`
 * itself, so the portal refuses what the contract refuses without a copy of its rules.
 */
export function validateLayoutDraft(draft: LayoutDraft): LayoutDraftResult {
  const top: { name?: string; description?: string; bandPercent?: string; form?: string } = {};
  const name = nameProblem(draft.name);
  if (name !== null) top.name = name;
  const description = descriptionProblem(draft.description);
  if (description !== null) top.description = description;
  if (bandDoesNotRead(draft)) {
    top.bandPercent = BAND_PERCENT_PROBLEM;
  }
  const zoneErrors = new Map(geometryErrors(draft));
  draft.zones.forEach((zone, index) => {
    if (zone.playlistId === '') setZoneError(zoneErrors, index, 'playlistId', 'Choose a playlist.');
  });
  const zones = draftInputZones(draft);
  if (zones === null || Object.keys(top).length > 0 || zoneErrors.size > 0) {
    return { ok: false, errors: { ...top, zones: zoneErrors } };
  }
  const value = {
    name: draft.name.trim(),
    description: descriptionToSave(draft.description),
    zones,
  };
  const parsed = LayoutInputSchema.safeParse(value);
  if (parsed.success) return { ok: true, value };
  for (const issue of parsed.error.issues) {
    const path = issue.path.join('.');
    const slot = zoneFieldOfPath(path, draft.zones.length);
    if (path === 'name' || path === 'description') top[path] ??= issue.message;
    else if (slot !== null) setZoneError(zoneErrors, slot.zone, slot.field, issue.message);
    else top.form ??= `${path === '' ? 'The layout' : path}: ${issue.message}`;
  }
  return { ok: false, errors: { ...top, zones: zoneErrors } };
}

/**
 * A refusal's field details as messages at the controls. The API names the fields of this
 * body with dots (`LayoutInputSchema`): `name`, `description` and the zone paths of
 * `zoneFieldOfPath` have a control; anything else (`zones`, an index with no zone, an unknown
 * path) goes to `form`. The first message per slot wins.
 */
export function layoutErrorsFromApi(
  details: readonly ApiErrorDetail[],
  draft: LayoutDraft,
): LayoutErrors {
  const top: { name?: string; description?: string; form?: string } = {};
  const zones = new Map<number, LayoutZoneErrors>();
  for (const detail of details) {
    const text = detail.message.trim();
    const message =
      text === '' ? 'The server refused this value.' : `The server refused this value: ${text}`;
    if (detail.path === 'name' || detail.path === 'description') {
      top[detail.path] ??= message;
      continue;
    }
    const slot = zoneFieldOfPath(detail.path, draft.zones.length);
    if (slot !== null) setZoneError(zones, slot.zone, slot.field, message);
    else top.form ??= message;
  }
  return { ...top, zones };
}

/** The errors without the message of one field; the same object when it had none. */
export function withoutLayoutError(
  errors: LayoutErrors,
  slot:
    'name' | 'description' | 'bandPercent' | { readonly zone: number; readonly field: ZoneField },
): LayoutErrors {
  if (typeof slot === 'object') {
    const held = errors.zones.get(slot.zone);
    if (held?.[slot.field] === undefined) return errors;
    const { [slot.field]: _removed, ...rest } = held;
    const zones = new Map(errors.zones);
    if (Object.keys(rest).length === 0) zones.delete(slot.zone);
    else zones.set(slot.zone, rest);
    return { ...errors, zones };
  }
  if (errors[slot] === undefined) return errors;
  const { [slot]: _removed, ...rest } = errors;
  return rest;
}

/**
 * The errors after a geometry edit: an edge message stays only while that edge still has one,
 * and then says what is wrong now; a message no longer true goes, the band height's too. Never
 * adds one.
 */
export function recheckedGeometry(before: LayoutErrors, draft: LayoutDraft): LayoutErrors {
  const errors = bandDoesNotRead(draft) ? before : withoutLayoutError(before, 'bandPercent');
  const still = geometryErrors(draft);
  let changed = false;
  const zones = new Map<number, LayoutZoneErrors>();
  for (const [index, held] of errors.zones) {
    const kept: Partial<Record<ZoneField, string>> = {};
    for (const [field, message] of Object.entries(held) as [ZoneField, string][]) {
      const now = field === 'playlistId' ? message : still.get(index)?.[field];
      if (now !== undefined) kept[field] = now;
      if (now !== message) changed = true;
    }
    if (Object.keys(kept).length > 0) zones.set(index, kept);
  }
  return changed ? { ...errors, zones } : errors;
}

/** One line of the editor's error summary. */
export interface LayoutErrorEntry {
  /** Unique within the summary. */
  readonly id: string;
  /** "Band: Choose a playlist." */
  readonly text: string;
  /** The test id of the control the line's link focuses; null for a message with no control. */
  readonly target: string | null;
}

const FIELD_ORDER: readonly ZoneField[] = ['playlistId', ...ZONE_SIDES];

/** The error summary, top to bottom in the order of the form. */
export function layoutErrorEntries(
  errors: LayoutErrors,
  draft: LayoutDraft,
): readonly LayoutErrorEntry[] {
  const entries: LayoutErrorEntry[] = [];
  if (errors.name !== undefined) {
    entries.push({ id: 'name', text: `Name: ${errors.name}`, target: 'layout-name' });
  }
  if (errors.description !== undefined) {
    entries.push({
      id: 'description',
      text: `Description: ${errors.description}`,
      target: 'layout-description',
    });
  }
  const labels = zoneLabels(draft);
  draft.zones.forEach((_zone, index) => {
    const held = errors.zones.get(index);
    for (const field of FIELD_ORDER) {
      const message = held?.[field];
      if (message === undefined) continue;
      const n = String(index);
      entries.push({
        id: `zone-${n}-${field}`,
        text:
          field === 'playlistId'
            ? `${labels[index] ?? ''}: ${message}`
            : `${labels[index] ?? ''}, ${field} edge: ${message}`,
        target: `layout-zone-${n}-${field === 'playlistId' ? 'playlist' : field}`,
      });
    }
  });
  if (errors.bandPercent !== undefined && draft.bandPercent !== null) {
    entries.push({
      id: 'bandPercent',
      text: `Band height: ${errors.bandPercent}`,
      target: 'layout-band-percent',
    });
  }
  if (errors.form !== undefined) {
    entries.push({ id: 'form', text: `Layout: ${errors.form}`, target: null });
  }
  return entries;
}

// ---------------------------------------------------------------------------
// Zone sizes on a screen shape

export interface ZoneSize {
  /** In canvas pixels, as a push would resolve it. */
  readonly rect: Rect;
  /** A side is under 16 px: a push to a screen of this shape is refused with `zone_too_small`. */
  readonly tooSmall: boolean;
}

/** Each zone in canvas pixels on the shape, by the planner's own rounding (`zoneRect`). */
export function zoneSizes(
  shape: CanvasPreviewShape,
  zones: readonly LayoutBox[],
): readonly ZoneSize[] {
  const area = effectiveContentRect(
    shape.canvas,
    shape.contentRectOutOfBounds ? null : shape.contentRect,
  );
  return zones.map((zone) => {
    const rect = zoneRect(area, zone);
    return {
      rect,
      tooSmall: rect.width < ABSOLUTE.minCanvasSidePx || rect.height < ABSOLUTE.minCanvasSidePx,
    };
  });
}

/**
 * "On 1080 × 1920: main zone 1080 × 1632 px, band 1080 × 288 px." `labels` by zone
 * (`zoneLabel`). A zone whose edges do not read is left out; overlaps are named at the end
 * ("Zone 3 overlaps the main zone.").
 */
export function zoneSizeSentence(
  shape: CanvasPreviewShape,
  zones: readonly (LayoutBox | null)[],
  labels: readonly string[],
): string {
  const label = (index: number) => (labels[index] ?? zoneLabel(index, false)).toLowerCase();
  const parts = zones.flatMap((zone, index) => {
    const size = zone === null ? undefined : zoneSizes(shape, [zone])[0];
    return size === undefined
      ? []
      : [`${label(index)} ${String(size.rect.width)} × ${String(size.rect.height)} px`];
  });
  const overlaps = [...overlapsOf(zones)].map(
    ([index, earlier]) =>
      ` ${capitalised(label(index))} overlaps ${zoneInSentence(label(earlier))}.`,
  );
  return `On ${String(shape.canvas.width)} × ${String(shape.canvas.height)}: ${parts.join(', ')}.${overlaps.join('')}`;
}

function capitalised(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "100 × 15 % · 1920 × 162 px on Landscape 1920 × 1080." plus "Too small on this shape." and "Overlaps the main zone." when true. */
export function zoneSizeLine(
  box: LayoutBox,
  size: ZoneSize,
  shapeLabel: string,
  overlaps: string | null,
): string {
  const line = `${percentText(box.width)} × ${percentText(box.height)} % · ${String(size.rect.width)} × ${String(size.rect.height)} px on ${shapeLabel}.`;
  return [
    line,
    size.tooSmall ? 'Too small on this shape.' : '',
    overlaps === null ? '' : overlapProblem(overlaps),
  ]
    .filter((part) => part !== '')
    .join(' ');
}

/** "Zone 2: left 50 %, right 100 %, top 0 %, bottom 85 %." */
export function zoneAnnouncement(label: string, box: LayoutBox): string {
  return `${label}: left ${percentText(box.x)} %, right ${percentText(box.x + box.width)} %, top ${percentText(box.y)} %, bottom ${percentText(box.y + box.height)} %.`;
}

/** The screens that use this layout, in order, each with its shape. A content rectangle outside its canvas counts as the whole canvas. */
function assignedShapes<D extends Pick<DisplayDto, 'canvas' | 'contentRect' | 'assignedLayout'>>(
  displays: readonly D[],
  layoutId: string,
): readonly { readonly display: D; readonly shape: CanvasPreviewShape }[] {
  return displays.flatMap((display) => {
    if (display.assignedLayout?.id !== layoutId) return [];
    const rect = display.contentRect;
    const fits =
      rect !== null &&
      rect.x + rect.width <= display.canvas.width &&
      rect.y + rect.height <= display.canvas.height;
    return [
      {
        display,
        shape: {
          canvas: display.canvas,
          contentRect: fits ? rect : null,
          contentRectOutOfBounds: false,
        },
      },
    ];
  });
}

/** The content areas of the screens that use this layout, for `leastSize`. */
export function assignedAreas(
  displays: readonly Pick<DisplayDto, 'name' | 'canvas' | 'contentRect' | 'assignedLayout'>[],
  layoutId: string,
): readonly NamedArea[] {
  return assignedShapes(displays, layoutId).map(({ display, shape }) => ({
    label: display.name,
    area: effectiveContentRect(shape.canvas, shape.contentRect),
  }));
}

/** A zone under 16 px on a screen that uses the layout: "Lobby · 192 × 96", "Band", its pixels. */
export interface ScreenZoneWarning {
  readonly screen: string;
  readonly label: string;
  readonly rect: Rect;
}

/**
 * Each zone that is too small on a screen that uses this layout, by the rule and rounding of
 * `zoneSizes`, screen by screen in the displays' order. `boxes` and `labels` by zone; a zone
 * whose edges do not read (null) is left out.
 */
export function assignedScreenWarnings(
  displays: readonly Pick<DisplayDto, 'name' | 'canvas' | 'contentRect' | 'assignedLayout'>[],
  layoutId: string,
  boxes: readonly (LayoutBox | null)[],
  labels: readonly string[],
): readonly ScreenZoneWarning[] {
  return assignedShapes(displays, layoutId).flatMap(({ display, shape }) =>
    boxes.flatMap((box, index) => {
      const size = box === null ? undefined : zoneSizes(shape, [box])[0];
      return size?.tooSmall === true
        ? [{ screen: screenShapeLabel(display), label: labels[index] ?? '', rect: size.rect }]
        : [];
    }),
  );
}

/** The "Preview on" value the editor opens on: the first screen that uses this layout, otherwise Landscape. */
export function defaultShapeValue(
  displays: readonly Pick<DisplayDto, 'id' | 'assignedLayout'>[],
  layoutId: string,
): string {
  return displays.find((display) => display.assignedLayout?.id === layoutId)?.id ?? 'landscape';
}

// ---------------------------------------------------------------------------
// The list

/** "15%" for the preset, otherwise "Custom". */
export function bandLabel(layout: Pick<LayoutDto, 'zones'>): string {
  const percent = bandPercentOf(layout.zones);
  return percent === null ? 'Custom' : `${String(percent)}%`;
}

/** The second line of a layout in a picker: "Main zone: Menu · Band 15%" or "Main zone: Menu · 3 zones". */
export function layoutSummaryLabel(layout: Pick<LayoutDto, 'zones'>): string {
  const percent = bandPercentOf(layout.zones);
  const shape =
    percent === null ? `${String(layout.zones.length)} zones` : `Band ${String(percent)}%`;
  return `Main zone: ${layout.zones[0]?.playlist.name ?? ''} · ${shape}`;
}

export const LAYOUT_SORT_ACCESSORS: SortAccessors<LayoutDto> = {
  name: (layout) => layout.name,
  playlist: (layout) => layout.zones[0]?.playlist.name,
  // A custom layout has no band height; it sorts with the missing values.
  band: (layout) => bandPercentOf(layout.zones),
  screens: (layout) => layout.assignedDisplayCount,
  updated: (layout) => new Date(layout.updatedAt),
};

export const DEFAULT_LAYOUT_SORT: SortState = { columnId: 'name', direction: 'asc' };

/** What a search is matched against: the name, the description and every zone's playlist name. */
export function layoutSearchTexts(layout: LayoutDto): readonly (string | null)[] {
  return [layout.name, layout.description, ...layout.zones.map((zone) => zone.playlist.name)];
}

/** The layouts a search leaves. */
export function filterLayoutList(items: readonly LayoutDto[], query: string): readonly LayoutDto[] {
  return items.filter((layout) => matchesSearch(layoutSearchTexts(layout), query));
}
