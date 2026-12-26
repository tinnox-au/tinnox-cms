import { z } from 'zod';
import { WayfindingCoordinateSchema } from './wayfinding.ts';
import {
  WayfindingAudienceSchema,
  WayfindingPlaceCodeV2Schema,
  WayfindingPlaceHoursV2Schema,
  WayfindingPlaceKindV2Schema,
  WayfindingPlaceNameV2Schema,
  WayfindingRefSchema,
} from './wayfinding-v2.ts';

/**
 * Edits to the places of a format 2 map (docs/wayfinding-plan.md section 9, step 5.1), as plain
 * data: what the portal's place editor and the place list (step 5.6) both say, and what
 * `applyWayfindingPlaceEdits` of @tinnox/domain turns into a new document.
 *
 * - Each edit sets ONE thing of ONE place, `to` its new value whole, so an edit is undone by
 *   leaving it out and may be applied to a later version of the map as it stands.
 * - A place is named by its reference, compared by `wayfindingRefKey`. No edit changes a
 *   reference, a level, a category or a logo, and none adds or removes a place: links, kiosks and
 *   closures name places by reference, so a place that closes is hidden, never removed.
 * - `code` and `hours` take null (or a blank text) for none.
 */
const edit = <Kind extends string, To extends z.ZodType>(kind: Kind, to: To) =>
  z.object({ edit: z.literal(kind), ref: WayfindingRefSchema, to }).strict();

export const WayfindingPlaceEditSchema = z.discriminatedUnion('edit', [
  edit('name', WayfindingPlaceNameV2Schema),
  edit('kind', WayfindingPlaceKindV2Schema),
  edit('code', WayfindingPlaceCodeV2Schema),
  edit('hours', WayfindingPlaceHoursV2Schema),
  edit('audience', WayfindingAudienceSchema),
  /** Longitude then latitude, on the level the place is on. */
  edit('position', WayfindingCoordinateSchema),
]);
export type WayfindingPlaceEdit = z.infer<typeof WayfindingPlaceEditSchema>;
export type WayfindingPlaceEditKind = WayfindingPlaceEdit['edit'];
