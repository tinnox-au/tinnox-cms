import type { Plugin } from 'vite';

export const DEFAULT_DEV_MAP_DIR: string;
export const MAP_FILE_NAMES: readonly string[];
/** The format 2 map's pinned name under /map/. */
export const SITE_FILE_NAME: string;
/** The page's Content-Security-Policy, word for word: the content of the meta element. */
export const POLICY: string;
/** POLICY and `frame-ancestors 'none'`: the header of every response. */
export const HEADER_POLICY: string;
/** The headers of every response of `vite dev` and `vite preview`. */
export const SECURITY_HEADERS: Readonly<Record<string, string>>;

/** WAYFINDING_DEV_MAP_DIR (absolute, a directory), or the synthetic dev-map/ when it is unset. */
export function resolveDevMapDir(value: string | undefined): string;

/** WAYFINDING_DEV_SITE_FILE (absolute, a regular file), or null when it is unset. */
export function resolveDevSiteFile(value: string | undefined): string | null;

/** null: not under /map/. Otherwise 404, or 200 with one of MAP_FILE_NAMES or SITE_FILE_NAME. */
export function mapFileFor(
  rawUrl: string | undefined,
): { status: 404 } | { status: 200; name: string } | null;

/** Throws unless every `<script` in the HTML is an empty element with one src that names a file. */
export function assertNoInlineScript(html: string): void;
/**
 * Throws unless the HTML has exactly one policy meta element, with POLICY as its content, in
 * `<head>` before anything but comments and other meta elements.
 */
export function assertPolicyMeta(html: string): void;
export function assertNoMapFile(files: readonly string[]): void;

/**
 * - Sets SECURITY_HEADERS on every response of `vite dev` and `vite preview`.
 * - Serves /map/roads.geojson, /map/places.geojson and /map/areas.geojson from `mapDir` there,
 *   with Cache-Control: no-store; every other /map/ path, and a map file that is a symbolic
 *   link, is 404. /map/site.json is `siteFile` when it is set, and 404 otherwise.
 * - Fails the build when index.html, as written or as built, fails assertPolicyMeta or
 *   assertNoInlineScript, or when the output holds a map file.
 */
export function wayfindingPlugin(options: { mapDir: string; siteFile?: string | null }): Plugin;
