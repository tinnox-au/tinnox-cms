import { z } from 'zod';
import { wayfindingOptionalLabelSchema } from './wayfinding.ts';
import type { WayfindingPlaceEdit } from './wayfinding-place-edits.ts';
import {
  WAYFINDING_V2_LIMITS,
  WayfindingAudienceSchema,
  WayfindingRefSchema,
} from './wayfinding-v2.ts';

/**
 * Edits to the rooms of a format 2 map (docs/wayfinding-map-drawing-design.md, step 5), as plain
 * data. They stand in one list with the edits to its places, and `applyWayfindingPlaceEdits` of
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

export const WayfindingAreaEditSchema = z.discriminatedUnion('edit', [
  /** Null, or a blank text, for no name. */
  areaEdit(
    'area_name',
    wayfindingOptionalLabelSchema(WAYFINDING_V2_LIMITS.maxNameLength, 'room name'),
  ),
  areaEdit('area_audience', WayfindingAudienceSchema),
]);
export type WayfindingAreaEdit = z.infer<typeof WayfindingAreaEditSchema>;

/** Any edit of the map editor's draft. */
export type WayfindingDrawingEdit = WayfindingPlaceEdit | WayfindingAreaEdit;

export const isWayfindingAreaEdit = (edit: WayfindingDrawingEdit): edit is WayfindingAreaEdit =>
  edit.edit === 'area_name' || edit.edit === 'area_audience';
