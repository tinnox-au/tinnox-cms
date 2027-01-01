import { z } from 'zod';
import { WayfindingCoordinateSchema, wayfindingOptionalLabelSchema } from './wayfinding.ts';
import type { WayfindingPlaceEdit } from './wayfinding-place-edits.ts';
import {
  WAYFINDING_V2_LIMITS,
  WayfindingAreaKindV2Schema,
  WayfindingAudienceSchema,
  WayfindingRefSchema,
} from './wayfinding-v2.ts';

/**
 * Edits to the rooms of a format 2 map (docs/wayfinding-map-drawing-design.md, steps 5 and 6), as
 * plain data. They stand in one list with the edits to its places, and `applyWayfindingPlaceEdits` of
 * @tinnox/domain does both. The two have no `edit` in common: a place and a room may have the
 * same reference, and neither edit can be read as the other.
 *
 * - `was` is the room the edit was made on, whole (`wayfindingAreaKey`): on a map where that room
 *   is another now, the edit is refused until it is made again.
 * - `despite` names the places that were off the visitors' map when the member chose this: only
 *   for those may the room stay public without them.
 * - `undoneWith` is the place whose showing brought the room back, when the name was cleared for
 *   it: the two are undone together.
 */
const areaEdit = <Kind extends string, To extends z.ZodType>(kind: Kind, to: To) =>
  z
    .object({
      edit: z.literal(kind),
      ref: WayfindingRefSchema,
      to,
      was: z.string(),
      despite: z.array(WayfindingRefSchema),
      undoneWith: WayfindingRefSchema.nullable(),
    })
    .strict();

/** The areas the map editor draws and changes. Any other kind is changed in the map file. */
export const WayfindingRoomKindSchema = WayfindingAreaKindV2Schema.extract([
  'room',
  'shop',
  'corridor',
  'lobby',
  'toilet',
]);
export type WayfindingRoomKind = z.infer<typeof WayfindingRoomKindSchema>;

/** One closed ring. Which outlines may be drawn is said where the edit is done. */
const outline = z.array(WayfindingCoordinateSchema).max(WAYFINDING_V2_LIMITS.maxCoordinates);

/**
 * A new room. It has no name and no visitor sees it, and there is no saying otherwise here: that takes
 * an edit of its own, which the editor asks about. Its reference is one that no version of the map
 * ever used, made at random.
 */
const areaAdd = z
  .object({
    edit: z.literal('area_add'),
    ref: WayfindingRefSchema,
    to: z.object({ level: WayfindingRefSchema, kind: WayfindingRoomKindSchema, outline }).strict(),
  })
  .strict();
export type WayfindingAreaAdd = z.infer<typeof areaAdd>;

export const WayfindingAreaEditSchema = z.discriminatedUnion('edit', [
  areaAdd,
  areaEdit('area_outline', outline),
  /** Null, or a blank text, for no name. */
  areaEdit(
    'area_name',
    wayfindingOptionalLabelSchema(WAYFINDING_V2_LIMITS.maxNameLength, 'room name'),
  ),
  areaEdit('area_audience', WayfindingAudienceSchema),
]);
export type WayfindingAreaEdit = z.infer<typeof WayfindingAreaEditSchema>;
/** An edit of a room that is there: `was` says which. */
export type WayfindingAreaChange = Exclude<WayfindingAreaEdit, WayfindingAreaAdd>;

/** Any edit of the map editor's draft. */
export type WayfindingDrawingEdit = WayfindingPlaceEdit | WayfindingAreaEdit;

const AREA_EDITS: readonly string[] = WayfindingAreaEditSchema.options.map(
  ({ shape }) => shape.edit.value,
);
export const isWayfindingAreaEdit = (edit: WayfindingDrawingEdit): edit is WayfindingAreaEdit =>
  AREA_EDITS.includes(edit.edit);
