import type { Plugin } from 'vite';

export const DEFAULT_DEV_MAP_DIR: string;
export const MAP_FILE_NAMES: readonly string[];
export const SECURITY_HEADERS: Readonly<Record<string, string>>;

/** WAYFINDING_DEV_MAP_DIR (absolute, a directory), or the synthetic dev-map/ when it is unset. */
export function resolveDevMapDir(value: string | undefined): string;

/** null: not under /map/. Otherwise 404, or 200 with one of MAP_FILE_NAMES. */
export function mapFileFor(
  rawUrl: string | undefined,
): { status: 404 } | { status: 200; name: string } | null;

export function assertNoInlineScript(html: string): void;
export function assertPolicyMeta(html: string): void;
export function assertNoMapFile(files: readonly string[]): void;

/**
 * - Serves /map/roads.geojson, /map/places.geojson and /map/areas.geojson from `mapDir` in
 *   `vite dev` and `vite preview`, with Cache-Control: no-store; every other /map/ path is 404.
 * - Fails the build without the policy meta element, with an inline script, or with a map file
 *   in the output.
 */
export function wayfindingPlugin(options: { mapDir: string }): Plugin;
