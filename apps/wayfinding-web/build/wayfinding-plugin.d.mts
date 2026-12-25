import type { Plugin } from 'vite';

/** The map's pinned name under /map/. */
export const SITE_FILE_NAME: string;
/** The page's Content-Security-Policy, word for word: the content of the meta element. */
export const POLICY: string;
/** POLICY and `frame-ancestors 'none'`: the header of every response. */
export const HEADER_POLICY: string;
/** The headers of every response of `vite dev` and `vite preview`. */
export const SECURITY_HEADERS: Readonly<Record<string, string>>;

/**
 * WAYFINDING_DEV_SITE_DIR (absolute, a directory holding a regular file `site.json` that is not a
 * symbolic link; refused here otherwise), or null when it is unset.
 */
export function resolveDevSiteDir(value: string | undefined): string | null;
/**
 * WAYFINDING_DEV_API: a local `http://<127.0.0.1, localhost or [::1]>:<port>` address, to which
 * `/map/v1/*` is forwarded; null when unset. Throws for anything else.
 */
export function resolveDevApiOrigin(value: string | undefined): string | null;
/** Vite's `proxy` option for that origin: `/map/v1` only; undefined for null. */
export function devApiProxy(
  origin: string | null,
): Record<string, { target: string; changeOrigin: false; secure: false }> | undefined;
/**
 * The bytes of a served file, or null when it is missing, larger than `maxBytes`, or anything
 * but a regular file (a symbolic link and a named pipe are refused, the pipe without waiting).
 */
export function readRegularFile(path: string, maxBytes: number): Promise<Buffer | null>;
/** The most a served map file may be, in bytes. */
export const MAX_SERVED_BYTES: number;

/** null: not under /map/, or under /map/v1/ (the API's). Otherwise 404, or 200 with SITE_FILE_NAME. */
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
/** Text of the page's developer paths, which the public build holds none of. */
export const DEVELOPER_TEXT_MARKERS: readonly string[];
/** Text of the portal's and the API's route and role tables, which no build holds. */
export const FOREIGN_TABLE_MARKERS: readonly string[];
/**
 * Throws when a built script or page holds a foreign table, or, in the public build, developer
 * text.
 */
export function assertBuildText(
  files: readonly string[],
  read: (file: string) => string,
  developerText: boolean,
): void;
/** Shipped licence file name to [package, file in the package]. */
export const LICENCE_FILES: Readonly<Record<string, readonly [string, string]>>;

/**
 * - Sets SECURITY_HEADERS on every response of `vite dev` and `vite preview`.
 * - Serves /map/site.json there from `site.json` of `siteDir` when it is set, with
 *   Cache-Control: no-store; every other /map/ path, and a map file that is a symbolic link, is
 *   404, and so is /map/site.json when `siteDir` is not set.
 * - Ships LICENCE_FILES with the build.
 * - Fails the build when index.html, as written or as built, fails assertPolicyMeta or
 *   assertNoInlineScript, when the output holds a map file, fails assertBuildText (developer
 *   text checked unless `developerText`) or lacks a licence.
 */
export function wayfindingPlugin(options?: {
  siteDir?: string | null;
  developerText?: boolean;
}): Plugin;
