import { z } from 'zod';
import { CanvasSchema, FitModeSchema } from './canvas.ts';
import { DeliveryRouteIdSchema } from './display.ts';
import { ManifestMediaTypeSchema } from './manifest.ts';

/**
 * What one delivery route can show. A publication is checked against the
 * profile of the target display's route before it is created.
 */
export const CapabilityProfileSchema = z
  .object({
    routeId: DeliveryRouteIdSchema,
    profileVersion: z.number().int().positive(),
    /** Short human-readable route name used in rejection messages. */
    label: z.string().min(1).max(80),
    mediaTypes: z.array(ManifestMediaTypeSchema).min(1),
    /** Codec names as reported by media inspection (ffprobe codec_name). */
    videoCodecs: z.array(z.string().min(1).max(40)),
    fitModes: z.array(FitModeSchema).min(1),
    /** Number of simultaneous content regions. 1 means full-frame playlists only. */
    maxRegions: z.number().int().positive(),
    audio: z.boolean(),
    supportsContentRect: z.boolean(),
    maxCanvas: CanvasSchema,
    maxVideoWidthPx: z.number().int().positive(),
    maxVideoHeightPx: z.number().int().positive(),
    maxAssetBytes: z.number().int().positive(),
    maxItems: z.number().int().positive(),
    /**
     * Whether the route shows web items (manifest version 6, CMS-18). A route without them is
     * refused a web item at publish by construction (section 3.6), whatever an organisation's
     * switch says.
     */
    webPages: z.boolean(),
    /**
     * Whether the route shows wayfinding items (manifest version 7, CMS-117). A route without
     * them is refused a map at publish by construction, whatever an organisation's switch says.
     * It says what the route can carry, not which player build a screen runs: a player from
     * before the release that draws maps reports `manifest_unsupported_version`.
     */
    wayfinding: z.boolean(),
  })
  .strict();
export type CapabilityProfile = z.infer<typeof CapabilityProfileSchema>;
