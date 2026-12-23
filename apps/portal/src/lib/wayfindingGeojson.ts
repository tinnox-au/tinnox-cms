/**
 * A map as one GeoJSON file, and back (CMS-155; docs/wayfinding-plan.md section 14.41). Format 2
 * is six FeatureCollections in one object, which is not GeoJSON (RFC 7946), so no other tool
 * opens it. The file is one FeatureCollection of all the features, each with its layer in its
 * properties, and `format` beside them: a member GeoJSON lets a file add, by which the import
 * knows the file for a whole map.
 */
import {
  WAYFINDING_V2_LAYERS,
  type WayfindingLayerV2,
  type WayfindingMapV2,
} from '@tinnox/contracts';

/** `"layer":"connectors",`: the most the file adds to a feature of the document. */
export const LAYER_MEMBER_BYTES = 21;

/** The map's features in the format's order of layers, hidden ones too. */
export function toGeojson(map: WayfindingMapV2): object {
  return {
    type: 'FeatureCollection',
    format: map.format,
    features: WAYFINDING_V2_LAYERS.flatMap((layer) =>
      map[layer].features.map((feature) => ({
        ...feature,
        properties: { layer, ...feature.properties },
      })),
    ),
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isLayer = (value: unknown): value is WayfindingLayerV2 =>
  (WAYFINDING_V2_LAYERS as readonly unknown[]).includes(value);

/** Whether a parsed file is a whole map as `toGeojson` writes one. */
export const isMapGeojson = (
  value: unknown,
): value is { readonly format: unknown; readonly features: readonly unknown[] } =>
  isRecord(value) &&
  value['type'] === 'FeatureCollection' &&
  value['format'] !== undefined &&
  Array.isArray(value['features']);

/**
 * The format 2 document of such a file, for the checker to judge, or the number of the first
 * feature that names no layer. Nothing else is judged here: the file comes from outside.
 */
export function fromGeojson(file: {
  readonly format: unknown;
  readonly features: readonly unknown[];
}):
  { readonly ok: true; readonly document: unknown } | { readonly ok: false; readonly at: number } {
  const layers = Object.fromEntries(
    WAYFINDING_V2_LAYERS.map((layer) => [layer, [] as unknown[]]),
  ) as Record<WayfindingLayerV2, unknown[]>;
  for (const [index, feature] of file.features.entries()) {
    const properties = isRecord(feature) ? feature['properties'] : undefined;
    if (!isRecord(feature) || !isRecord(properties)) return { ok: false, at: index + 1 };
    const { layer, ...rest } = properties;
    if (!isLayer(layer)) return { ok: false, at: index + 1 };
    layers[layer].push({ ...feature, properties: rest });
  }
  return {
    ok: true,
    document: {
      format: file.format,
      ...Object.fromEntries(
        WAYFINDING_V2_LAYERS.map((layer) => [
          layer,
          { type: 'FeatureCollection', features: layers[layer] },
        ]),
      ),
    },
  };
}
