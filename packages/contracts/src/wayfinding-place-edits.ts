import { z } from 'zod';
import { WAYFINDING_EMERGENCY_KINDS } from './wayfinding-emergency.ts';
import { WayfindingCoordinateSchema } from './wayfinding.ts';
import {
  WayfindingAudienceSchema,
  WayfindingCategoryV2Schema,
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
 * - Each edit sets ONE thing of ONE place, `to` its new value whole, adds one place whole or
 *   removes one by reference. An edit is undone by leaving it out.
 * - A place is named by its reference, compared by `wayfindingRefKey`. No edit changes a
 *   reference, or the level, category or logo of a place that is there. For a temporary closure,
 *   hiding a place keeps the reference that links and kiosks name.
 * - `add` (CMS-211) takes a reference that no version of the map ever used: whoever makes the edit
 *   makes it at random, since a map file may have dropped a place that a link still names.
 * - `code`, `hours` and `category` take null (or a blank text) for none.
 */
const edit = <Kind extends string, To extends z.ZodType>(kind: Kind, to: To) =>
  z.object({ edit: z.literal(kind), ref: WayfindingRefSchema, to }).strict();

/**
 * What a place may be added as: every kind but the emergency ones. A defibrillator, a first aid
 * room or an assembly point in the wrong spot could cost a life: adding one needs its own review.
 */
const NewPlaceKindSchema = WayfindingPlaceKindV2Schema.exclude(WAYFINDING_EMERGENCY_KINDS);
export const WAYFINDING_NEW_PLACE_KINDS = NewPlaceKindSchema.options;

export const WayfindingPlaceEditSchema = z.discriminatedUnion('edit', [
  edit('name', WayfindingPlaceNameV2Schema),
  edit('kind', WayfindingPlaceKindV2Schema),
  edit('code', WayfindingPlaceCodeV2Schema),
  edit('hours', WayfindingPlaceHoursV2Schema),
  edit('audience', WayfindingAudienceSchema),
  /** Longitude then latitude, on the level the place is on. */
  edit('position', WayfindingCoordinateSchema),
  /** No value, even an explicit `to: undefined`. */
  z
    .object({ edit: z.literal('remove'), ref: WayfindingRefSchema, to: z.never().exactOptional() })
    .strict(),
  edit(
    'add',
    z
      .object({
        level: WayfindingRefSchema,
        position: WayfindingCoordinateSchema,
        kind: NewPlaceKindSchema,
        name: WayfindingPlaceNameV2Schema,
        code: WayfindingPlaceCodeV2Schema,
        hours: WayfindingPlaceHoursV2Schema,
        audience: WayfindingAudienceSchema,
        category: WayfindingCategoryV2Schema.nullable(),
      })
      .strict(),
  ),
]);
export type WayfindingPlaceEdit = z.infer<typeof WayfindingPlaceEditSchema>;
export type WayfindingPlaceEditKind = WayfindingPlaceEdit['edit'];
/** The edit that adds a place. */
export type WayfindingPlaceAdd = Extract<WayfindingPlaceEdit, { edit: 'add' }>;
/** One thing of a place, as an edit sets it or a place is added with it. */
export type WayfindingPlaceThing = keyof WayfindingPlaceAdd['to'];
