/**
 * Layouts in the portal (docs/portal-v2/stage-b.md, slice 4, section 7). Pure functions, no
 * DOM: the one preset (a main zone and a band along the bottom; the shapes a layout may start with
 * are in startingShapes.ts), the editor's draft (each zone's edges as typed) and its
 * zone actions (docs/portal-v2/layout-canvas-editor-plan.md), what
 * differs from the saved layout, the body of `POST /api/layouts` and `PUT /api/layouts/:id`,
 * the checks in plain words, where a refusal's details belong, the zone sizes on a screen shape,
 * and the list's search, order and labels. The API stays the authority.
 */
import {
  ABSOLUTE,
  contentRectProblem,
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
  pixelsOf,
  splitBox,
  takenAlong,
  unitsFromPercentText,
  unitsFromPixels,
  type leastSize,
  type NamedArea,
  type PerAxis,
  type Side,
} from './layoutGeometry.ts';
import { countLabel, matchesSearch, type SortAccessors, type SortState } from './listView.ts';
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

function isBandPercent(value: number): boolean {
  return Number.isInteger(value) && value >= BAND_PERCENT.min && value <= BAND_PERCENT.max;
}

function sameBox(a: LayoutBox, b: LayoutBox | undefined): boolean {
  return (
    b !== undefined && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
  );
}

/** The band height in whole per cent when the zones are exactly the preset, else null. */
export function bandPercentOf(zones: readonly LayoutBox[]): number | null {
  const [main, band] = zones;
  if (zones.length !== 2 || main === undefined || band === undefined) return null;
  const percent = band.height / UNITS_PER_PERCENT;
  if (!isBandPercent(percent)) return null;
  const preset = bandZones(percent, '', '');
  return [main, band].every((box, index) => sameBox(box, preset[index])) ? percent : null;
}

/** The band height the Stepper's text gives: a whole number from 5 to 50, else null. */
export function bandPercentValue(text: string): number | null {
  const value = parseStepperValue(text);
  return value !== null && isBandPercent(value) ? value : null;
}

/** "Main zone" for 0; "Band" for 1 with the preset; otherwise "Zone {index + 1}". */
export function zoneLabel(index: number, preset: boolean): string {
  if (index === 0) return 'Main zone';
  if (index === 1 && preset) return 'Band';
  return `Zone ${String(index + 1)}`;
}

/** "Zone 2 · Ticker": the name the team gave the zone after its label, whose number push messages use. */
export function zoneTitle(label: string, name: string): string {
  const trimmed = name.trim();
  return trimmed === '' ? label : `${label} · ${trimmed}`;
}

/**
 * What a zone says on the preview, "Zone 2 · Ticker: Menu", in the parts that leave from the end
 * where the zone has no room for them, so that no name is cut and the zone's own stays.
 */
export function zoneLabelParts(label: string, name: string, playlist: string): readonly string[] {
  const named = zoneTitle(label, name).slice(label.length);
  return [label, ...(named === '' ? [] : [named]), `: ${playlist}`];
}

// ---------------------------------------------------------------------------
// The editor's draft

/** What a zone holds beside its edges. It goes with the zone through every change of the zones. */
export interface ZoneContent {
  /** '' while no playlist is chosen. */
  readonly playlistId: string;
  /** The team's own name for the zone, as typed; '' for none. */
  readonly name: string;
}

const NO_CONTENT: ZoneContent = { playlistId: '', name: '' };

/** One zone as the form holds it: each edge in per cent of each screen's content area, as typed. */
export interface LayoutZoneDraft extends ZoneContent {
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

export function zoneDraftOf(box: LayoutBox, { playlistId, name }: ZoneContent): LayoutZoneDraft {
  return {
    playlistId,
    name,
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
    zones: layout.zones.map((zone) =>
      zoneDraftOf(zone, { playlistId: zone.playlist.id, name: zone.name ?? '' }),
    ),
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
    : boxes.map((box, index) => {
        const { playlistId, name } = draft.zones[index] ?? NO_CONTENT;
        return { playlistId, name: nameToSave(name), ...box };
      });
}

function nameToSave(text: string): string | null {
  const trimmed = text.trim();
  return trimmed === '' ? null : trimmed;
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
 * playlist, zone name, zone count or box, an edge that does not read, or a band height that is not 5 to 50.
 * The text itself is not compared, so "085" for 85 is clean.
 */
export function layoutIsDirty(saved: LayoutDto, draft: LayoutDraft): boolean {
  return (
    draft.name.trim() !== saved.name ||
    descriptionToSave(draft.description) !== saved.description ||
    bandDoesNotRead(draft) ||
    draft.zones.length !== saved.zones.length ||
    draft.zones.some((zone, index) => {
      const other = saved.zones[index];
      const box = boxOfZone(zone);
      return (
        other === undefined ||
        box === null ||
        zone.playlistId !== other.playlist.id ||
        nameToSave(zone.name) !== other.name ||
        !sameBox(box, other)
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
      return box === undefined ? zone : zoneDraftOf(box, zone);
    }),
  };
}

/** A zone's name typed. The geometry stays as it is, the preset too. */
export function withZoneName(draft: LayoutDraft, index: number, name: string): LayoutDraft {
  return {
    ...draft,
    zones: draft.zones.map((zone, at) => (at === index ? { ...zone, name } : zone)),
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

/** The draft with the zones an action gives, and the preset worked out from them. */
function withZones(draft: LayoutDraft, zones: readonly LayoutZoneDraft[]): LayoutDraft {
  return withPresetDerived({ ...draft, bandPercent: null, zones });
}

/** Zone `index` halved: the first half keeps the playlist and the name, the second goes last with neither. Null when it cannot be split. */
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
  const zones = boxes.map((each, at) =>
    zoneDraftOf(at === index ? halves[0] : each, draft.zones[at] ?? NO_CONTENT),
  );
  return withZones(draft, [...zones, zoneDraftOf(halves[1], NO_CONTENT)]);
}

/** Zone `index` removed; its space goes to the zones `mergeTargets` names, else it is a gap. Null at two zones. */
export function removeZone(draft: LayoutDraft, index: number): LayoutDraft | null {
  const boxes = allBoxes(draft);
  if (boxes === null || boxes.length <= 2 || boxes[index] === undefined) return null;
  const kept = draft.zones.filter((_zone, at) => at !== index);
  return withZones(
    draft,
    merged(boxes, index).map((box, at) => zoneDraftOf(box, kept[at] ?? NO_CONTENT)),
  );
}

/** Zone `index` moved to position 0, the main zone; the others keep their order. */
export function mainFirst(draft: LayoutDraft, index: number): LayoutDraft {
  const zone = draft.zones[index];
  if (index === 0 || zone === undefined) return draft;
  return withZones(draft, [zone, ...draft.zones.filter((_zone, at) => at !== index)]);
}

/** Zone `index` grown across its width or height to its neighbours or the border; only its text is rewritten. Null when edges do not read or nothing would change. */
export function fillZone(draft: LayoutDraft, index: number, axis: 'x' | 'y'): LayoutDraft | null {
  const boxes = allBoxes(draft);
  const zone = draft.zones[index];
  const box = boxes === null ? null : fillBox(boxes, index, axis);
  if (box === null || zone === undefined) return null;
  return withZones(draft, draft.zones.with(index, zoneDraftOf(box, zone)));
}

/** Zones `a` and `b` trade their edges, as typed; each keeps its number, playlist and name. Null while edges do not read. */
export function swapZones(draft: LayoutDraft, a: number, b: number): LayoutDraft | null {
  const first = draft.zones[a];
  const second = draft.zones[b];
  if (allBoxes(draft) === null || first === undefined || second === undefined) return null;
  const placed = (zone: LayoutZoneDraft, { left, top, right, bottom }: LayoutZoneDraft) => ({
    ...zone,
    left,
    top,
    right,
    bottom,
  });
  return withZones(
    draft,
    draft.zones.with(a, placed(first, second)).with(b, placed(second, first)),
  );
}

// ---------------------------------------------------------------------------
// Edges in pixels

/** What the edge fields count in: the pixels of this content area, or per cent when null. */
export type EdgePixels = { readonly width: number; readonly height: number } | null;

/** The side an edge is measured along, in pixels; null in per cent. */
export function sidePixels(area: EdgePixels, side: Side): number | null {
  if (area === null) return null;
  return side === 'left' || side === 'right' ? area.width : area.height;
}

/**
 * The draft's edge for a pixel typed on a side of `sidePx` px: "640" of 1920 gives "33.33". Text
 * that is not a whole number on the side keeps a "px", so it never reads as per cent.
 */
export function edgeFromPixels(text: string, sidePx: number): string {
  const px = parseStepperValue(text);
  return px !== null && Number.isInteger(px) && px >= 0 && px <= sidePx
    ? percentText(unitsFromPixels(px, sidePx))
    : `${text}px`;
}

/** The pixel of a draft's edge, or its text while it does not read ("150%" for a per cent that does not). */
export function edgeInPixels(edge: string, sidePx: number): string {
  const units = unitsFromPercentText(edge);
  if (units !== null) return String(pixelsOf(units, sidePx));
  if (edge.endsWith('px')) return edge.slice(0, -2);
  return edge === '' ? '' : `${edge}%`;
}

/** An edge's message in the unit of its field. */
export function edgeMessage(message: string, sidePx: number | null): string {
  return message === EDGE_PROBLEM && sidePx !== null
    ? `Enter a whole number from 0 to ${String(sidePx)}.`
    : message;
}

/** What undo restores: the zones, their names included, and the band text; never the layout's name or description. */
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

export type ZoneField = 'name' | 'playlistId' | Side;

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

const NAME_LIST = new Intl.ListFormat('en-AU', { style: 'long', type: 'conjunction' });

/** "zone 2", "zones 2 and 3", "the main zone and zone 3": zones named together in a sentence. */
function zonesInSentence(labels: readonly string[]): string {
  const names = labels.map(zoneInSentence);
  return names.length > 1 && names.every((name) => name.startsWith('zone '))
    ? `zones ${NAME_LIST.format(names.map((name) => name.slice('zone '.length)))}`
    : NAME_LIST.format(names);
}

/** What the editor offers after an edge was typed away from the zones that touched it. */
export interface EdgeOffer {
  /** "Move zones 2 and 3 with it" */
  readonly text: string;
  /** "Zones 2 and 3 moved with the right edge of the main zone": the Undo step, and what is said. */
  readonly done: string;
  readonly boxes: readonly LayoutBox[];
}

/**
 * To take along the zones that touched edge `side` of zone `index` in `start`, the boxes before
 * it was typed (`takenAlong`). Null while the edge does not read, and when a drag could not leave
 * it exactly where it was typed.
 */
export function edgeOffer(
  start: readonly LayoutBox[],
  draft: LayoutDraft,
  index: number,
  side: Side,
  limits: { readonly area: NamedArea['area']; readonly min: PerAxis },
): EdgeOffer | null {
  const to = unitsFromPercentText(draft.zones[index]?.[side] ?? '');
  const taken = to === null ? null : takenAlong(start, index, side, to, limits);
  if (taken === null) return null;
  const labels = zoneLabels(draft);
  const zones = zonesInSentence(taken.zones.map((at) => labels[at] ?? ''));
  return {
    text: `Move ${zones} with it`,
    done: `${zones.charAt(0).toUpperCase()}${zones.slice(1)} moved with the ${side} edge of ${zoneInSentence(labels[index] ?? '')}`,
    boxes: taken.boxes,
  };
}

export const OVERLAPS = 'Overlaps ';

/** "Overlaps the main zone.", "Overlaps zone 2.", with a name "Overlaps zone 2 · Ticker." */
function overlapProblem(label: string, name = ''): string {
  return `${OVERLAPS}${zoneTitle(zoneInSentence(label), name)}.`;
}

/**
 * The edge of `box` that has least to move to clear `earlier`, which it overlaps, among those that
 * can: an edge moved by the box's whole size or more would leave no zone.
 */
function edgeInTheWay(box: LayoutBox, earlier: LayoutBox): Side {
  const depth: Readonly<Record<Side, number>> = {
    left: earlier.x + earlier.width - box.x,
    right: box.x + box.width - earlier.x,
    top: earlier.y + earlier.height - box.y,
    bottom: box.y + box.height - earlier.y,
  };
  const can = ZONE_SIDES.filter(
    (side) => depth[side] < (side === 'left' || side === 'right' ? box.width : box.height),
  );
  return (can.length > 0 ? can : ZONE_SIDES).reduce((least, side) =>
    depth[side] < depth[least] ? side : least,
  );
}

/** The edge messages the draft gives by itself: an edge that does not read, an inverted pair, an overlap. */
function geometryErrors(draft: LayoutDraft): Map<number, LayoutZoneErrors> {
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
  // Only a zone whose edges read overlaps, so it has no message yet.
  const boxes = draftBoxes(draft);
  for (const [index, at] of overlapsOf(boxes)) {
    const box = boxes[index];
    const earlier = boxes[at];
    if (!box || !earlier) continue;
    found.set(index, { [edgeInTheWay(box, earlier)]: overlapProblem(labels[at] ?? '') });
  }
  return found;
}

/** The edge and the words of a zone's overlap, among its messages. */
function overlapIn(errors: LayoutZoneErrors | undefined): readonly [Side, string] | undefined {
  for (const side of ZONE_SIDES) {
    const message = errors?.[side];
    if (message?.startsWith(OVERLAPS) === true) return [side, message];
  }
  return undefined;
}

/**
 * Where a dotted path of `LayoutInputSchema` belongs: `zones.1.x` at Left, `y` at Top, `width`
 * at Right, `height` at Bottom, `zones.1` (an overlap) at Left, `zones.1.playlistId` at the
 * Playlist select, `zones.1.name` at the zone's name. Null for any other path, or an index with no
 * zone.
 */
export function zoneFieldOfPath(
  path: string,
  zoneCount: number,
): { readonly zone: number; readonly field: ZoneField } | null {
  const match = /^zones\.(\d+)(?:\.(x|y|width|height|playlistId|name))?$/.exec(path);
  if (match === null) return null;
  const zone = Number(match[1]);
  if (zone >= zoneCount) return null;
  const field = (
    {
      x: 'left',
      y: 'top',
      width: 'right',
      height: 'bottom',
      playlistId: 'playlistId',
      name: 'name',
    } as const
  )[(match[2] ?? 'x') as 'x' | 'y' | 'width' | 'height' | 'playlistId' | 'name'];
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
  const top: { name?: string; description?: string; bandPercent?: string } = {};
  const name = nameProblem(draft.name);
  if (name !== null) top.name = name;
  const description = descriptionProblem(draft.description);
  if (description !== null) top.description = description;
  if (bandDoesNotRead(draft)) {
    top.bandPercent = BAND_PERCENT_PROBLEM;
  }
  const zoneErrors = geometryErrors(draft);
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
  const issues = parsed.error.issues.map(({ path, message }) => ({
    path: path.join('.'),
    message,
  }));
  return { ok: false, errors: errorsByPath(issues, draft) };
}

/**
 * Messages at the controls their dotted paths name: `name`, `description` and the zone paths of
 * `zoneFieldOfPath` have one; anything else (`zones`, an index with no zone, an unknown path)
 * goes to `form`. The first message per slot wins.
 */
function errorsByPath(details: readonly ApiErrorDetail[], draft: LayoutDraft): LayoutErrors {
  const top: { name?: string; description?: string; form?: string } = {};
  const zones = new Map<number, LayoutZoneErrors>();
  for (const { path, message } of details) {
    const slot = zoneFieldOfPath(path, draft.zones.length);
    if (path === 'name' || path === 'description') top[path] ??= message;
    else if (slot !== null) setZoneError(zones, slot.zone, slot.field, message);
    else top.form ??= message;
  }
  return { ...top, zones };
}

/**
 * A refusal's field details as messages at the controls. The API names the fields of this body
 * with dots, as the paths of `LayoutInputSchema`.
 */
export function layoutErrorsFromApi(
  details: readonly ApiErrorDetail[],
  draft: LayoutDraft,
): LayoutErrors {
  const worded = details.map(({ path, message }) => {
    const text = message.trim();
    return {
      path,
      message:
        text === '' ? 'The server refused this value.' : `The server refused this value: ${text}`,
    };
  });
  return errorsByPath(worded, draft);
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
 * and then says what is wrong now; a message no longer true goes, the band height's too. An
 * overlap's message stays at its edge while the zone overlaps, whichever edge is now in the way:
 * a message that jumped between fields would move them under the typing. Never adds one.
 */
export function recheckedGeometry(before: LayoutErrors, draft: LayoutDraft): LayoutErrors {
  const errors = bandDoesNotRead(draft) ? before : withoutLayoutError(before, 'bandPercent');
  const still = geometryErrors(draft);
  let changed = false;
  const zones = new Map<number, LayoutZoneErrors>();
  for (const [index, held] of errors.zones) {
    const kept: Partial<Record<ZoneField, string>> = {};
    for (const [field, message] of Object.entries(held) as [ZoneField, string][]) {
      const now =
        field === 'playlistId' || field === 'name'
          ? message
          : (still.get(index)?.[field] ??
            (message.startsWith(OVERLAPS) ? overlapIn(still.get(index))?.[1] : undefined));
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

const FIELD_ORDER: readonly ZoneField[] = ['name', 'playlistId', ...ZONE_SIDES];

/** The error summary, top to bottom in the order of the form, in the unit of the edge fields. */
export function layoutErrorEntries(
  errors: LayoutErrors,
  draft: LayoutDraft,
  pixels: EdgePixels = null,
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
        text: `${labels[index] ?? ''}${
          field === 'playlistId'
            ? `: ${message}`
            : field === 'name'
              ? `, name: ${message}`
              : `, ${field} edge: ${edgeMessage(message, sidePixels(pixels, field))}`
        }`,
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
// The actions of a zone

/** Why an action of a zone cannot run now, in words for its menu; undefined when it can. */
export interface ZoneActionHints {
  /** Split into columns, and into rows. */
  readonly columns: string | undefined;
  readonly rows: string | undefined;
  /** Fill the width, and the height. */
  readonly width: string | undefined;
  readonly height: string | undefined;
  /** Swap and remove. */
  readonly other: string | undefined;
}

export function zoneActionHints(
  draft: LayoutDraft,
  index: number,
  least: ReturnType<typeof leastSize>,
): ZoneActionHints {
  const full = draft.zones.length >= ABSOLUTE.maxLayoutZones;
  const other = allBoxes(draft) === null ? 'Edges do not read' : undefined;
  const split = (into: 'columns' | 'rows'): string | undefined => {
    if (full) return `Up to ${String(ABSOLUTE.maxLayoutZones)} zones`;
    if (other !== undefined) return other;
    if (splitZone(draft, index, into, least.min) !== null) return undefined;
    return `Too small on ${into === 'columns' ? least.by.x : least.by.y}`;
  };
  const fill = (axis: 'x' | 'y'): string | undefined => {
    if (other !== undefined) return other;
    if (fillZone(draft, index, axis) !== null) return undefined;
    return axis === 'x' ? 'No gap on either side' : 'No gap above or below';
  };
  return {
    columns: split('columns'),
    rows: split('rows'),
    width: fill('x'),
    height: fill('y'),
    other,
  };
}

// ---------------------------------------------------------------------------
// Zone sizes on a screen shape

export interface ZoneSize {
  /** In canvas pixels, as a push would resolve it. */
  readonly rect: Rect;
  /** A side is under 16 px: a push to a screen of this shape is refused with `zone_too_small`. */
  readonly tooSmall: boolean;
}

/** Where content goes on the shape: a content rectangle outside its canvas counts as the whole canvas. */
export function contentArea(shape: CanvasPreviewShape): Rect {
  return effectiveContentRect(
    shape.canvas,
    shape.contentRectOutOfBounds ? null : shape.contentRect,
  );
}

/** Each zone in canvas pixels on the shape, by the planner's own rounding (`zoneRect`). */
export function zoneSizes(
  shape: CanvasPreviewShape,
  zones: readonly LayoutBox[],
): readonly ZoneSize[] {
  const area = contentArea(shape);
  return zones.map((zone) => {
    const rect = zoneRect(area, zone);
    return {
      rect,
      tooSmall: rect.width < ABSOLUTE.minCanvasSidePx || rect.height < ABSOLUTE.minCanvasSidePx,
    };
  });
}

/** Said when `leavesGap`. A fact, for every role. */
export const ZONE_GAP_NOTE = 'Part of the screen has no zone and stays black.';

/** True when every zone reads and a pixel of the content area is in none. */
export function leavesGap(
  shape: CanvasPreviewShape,
  zones: readonly (LayoutBox | null)[],
): boolean {
  if (!zones.every((zone) => zone !== null)) return false;
  const area = contentArea(shape);
  const rects = zoneSizes(shape, zones).map(({ rect }) => rect);
  // The zones' edges cut the area into cells, each wholly in a zone or in none, so that zones that
  // overlap are not counted twice.
  const cuts = (ends: readonly number[]) => [...new Set(ends)].sort((a, b) => a - b);
  const xs = cuts(rects.flatMap(({ x, width }) => [x, x + width]));
  const ys = cuts(rects.flatMap(({ y, height }) => [y, y + height]));
  let covered = 0;
  xs.slice(1).forEach((right, i) => {
    ys.slice(1).forEach((bottom, j) => {
      const x = xs[i] ?? right;
      const y = ys[j] ?? bottom;
      const inZone = rects.some(
        (r) => r.x <= x && right <= r.x + r.width && r.y <= y && bottom <= r.y + r.height,
      );
      if (inZone) covered += (right - x) * (bottom - y);
    });
  });
  return covered < area.width * area.height;
}

/**
 * "On 1080 × 1920: main zone 1080 × 1632 px, band 1080 × 288 px." `labels` by zone
 * (`zoneLabel`). A zone whose edges do not read is left out; overlaps ("Zone 3 overlaps the main
 * zone.") or a part no zone covers are named at the end.
 */
export function zoneSizeSentence(
  shape: CanvasPreviewShape,
  zones: readonly (LayoutBox | null)[],
  labels: readonly string[],
): string {
  const label = (index: number) => labels[index] ?? '';
  const parts = zones.flatMap((zone, index) => {
    const size = zone === null ? undefined : zoneSizes(shape, [zone])[0];
    return size === undefined
      ? []
      : [
          `${label(index).toLowerCase()} ${String(size.rect.width)} × ${String(size.rect.height)} px`,
        ];
  });
  const overlaps = [...overlapsOf(zones)].map(
    ([index, earlier]) => ` ${label(index)} overlaps ${zoneInSentence(label(earlier))}.`,
  );
  return `On ${String(shape.canvas.width)} × ${String(shape.canvas.height)}: ${parts.join(', ')}.${overlaps.join('')}${leavesGap(shape, zones) ? ` ${ZONE_GAP_NOTE}` : ''}`;
}

/** "100 × 15 % · 1920 × 162 px on Landscape 1920 × 1080." */
export function zoneSizeLine(box: LayoutBox, { rect }: ZoneSize, shapeLabel: string): string {
  return `${percentText(box.width)} × ${percentText(box.height)} % · ${String(rect.width)} × ${String(rect.height)} px on ${shapeLabel}.`;
}

/** "Overlaps zone 2 · Ticker.": the first zone that zone `index` overlaps, earlier or later; null for none. */
export function zoneOverlapLine(draft: LayoutDraft, index: number): string | null {
  const boxes = draftBoxes(draft);
  const box = boxes[index];
  if (!box) return null;
  const at = boxes.findIndex(
    (other, n) => n !== index && other !== null && rectsOverlap(other, box),
  );
  const other = draft.zones[at];
  return other === undefined ? null : overlapProblem(zoneLabels(draft)[at] ?? '', other.name);
}

/** "Zone 2: left 50 %, right 100 %, top 0 %, bottom 85 %." */
export function zoneAnnouncement(label: string, box: LayoutBox): string {
  return `${label}: left ${percentText(box.x)} %, right ${percentText(box.x + box.width)} %, top ${percentText(box.y)} %, bottom ${percentText(box.y + box.height)} %.`;
}

/** One zone of a stored layout, for `LayoutZone` to draw. */
export interface DrawnZone<P> {
  /** In canvas pixels, as a push would resolve it. */
  readonly rect: Rect;
  /** `zoneLabelParts`. */
  readonly words: readonly string[];
  /** The summary that has its picture; undefined when `playlists` does not hold it. */
  readonly playlist: P | undefined;
}

/** The zones of a stored layout on the shape, named as the editor names them. */
export function drawnZones<P extends Pick<PlaylistSummaryDto, 'id'>>(
  shape: CanvasPreviewShape,
  zones: LayoutDto['zones'],
  playlists: readonly P[],
): readonly DrawnZone<P>[] {
  const area = contentArea(shape);
  const preset = bandPercentOf(zones) !== null;
  return zones.map((zone, index) => ({
    rect: zoneRect(area, zone),
    words: zoneLabelParts(zoneLabel(index, preset), zone.name ?? '', zone.playlist.name),
    playlist: playlists.find(({ id }) => id === zone.playlist.id),
  }));
}

/** "Main zone: Menu. Zone 2 · Ticker: Notices.", for who does not see the picture. */
export function drawnZonesSentence(zones: readonly Pick<DrawnZone<unknown>, 'words'>[]): string {
  return zones.map(({ words }) => `${words.join('')}.`).join(' ');
}

type ScreenOfLayout = Pick<DisplayDto, 'name' | 'canvas' | 'contentRect' | 'assignedLayout'>;

/** The screens that use this layout, in order, each with its shape. */
function assignedShapes(
  displays: readonly ScreenOfLayout[],
  layoutId: string,
): readonly { readonly display: ScreenOfLayout; readonly shape: CanvasPreviewShape }[] {
  return displays
    .filter((display) => display.assignedLayout?.id === layoutId)
    .map((display) => {
      const { canvas, contentRect } = display;
      const contentRectOutOfBounds =
        contentRect !== null && contentRectProblem(canvas, contentRect) !== null;
      return { display, shape: { canvas, contentRect, contentRectOutOfBounds } };
    });
}

/** The content areas of the screens that use this layout, for `leastSize`. */
export function assignedAreas(
  displays: readonly ScreenOfLayout[],
  layoutId: string,
): readonly NamedArea[] {
  return assignedShapes(displays, layoutId).map(({ display, shape }) => ({
    label: display.name,
    area: contentArea(shape),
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
  displays: readonly ScreenOfLayout[],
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

/** The list's Main zone and Zones columns in words: "Main zone: Menu", "3 zones". */
export function layoutSummaryParts({ zones }: Pick<LayoutDto, 'zones'>): readonly [string, string] {
  return [`Main zone: ${zones[0]?.playlist.name ?? ''}`, countLabel(zones.length, 'zone')];
}

/** The second line of a layout in a picker: "Main zone: Menu · Band 15%" or "Main zone: Menu · 3 zones". */
export function layoutSummaryLabel(layout: Pick<LayoutDto, 'zones'>): string {
  const percent = bandPercentOf(layout.zones);
  const [main, zones] = layoutSummaryParts(layout);
  return `${main} · ${percent === null ? zones : `Band ${String(percent)}%`}`;
}

/** "Used by 2 schedules", beside what is said of the screens; null for none. */
export function usedBySchedulesLabel(scheduleCount: number): string | null {
  return scheduleCount <= 0 ? null : `Used by ${countLabel(scheduleCount, 'schedule')}`;
}

/**
 * Beside the screens whose sizes the editor works with, which are those that have the layout
 * assigned (`assignedDisplayCount`): a screen that gets it through a schedule is not among them.
 * Null for no schedule.
 */
export function layoutScheduleNote(
  scheduleCount: number,
  assignedDisplayCount: number,
): string | null {
  if (scheduleCount <= 0) return null;
  const used = assignedDisplayCount > 0 ? 'Also used by' : 'Used by';
  const whose = scheduleCount === 1 ? 'Its' : 'Their';
  return `${used} ${countLabel(scheduleCount, 'schedule')}. ${whose} screens are not listed here; zone sizes on them are checked at the push.`;
}

export const LAYOUT_SORT_ACCESSORS: SortAccessors<LayoutDto> = {
  name: (layout) => layout.name,
  playlist: (layout) => layout.zones[0]?.playlist.name,
  zones: (layout) => layout.zones.length,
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
