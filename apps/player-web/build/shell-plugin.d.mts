import type { Plugin } from 'vite';

/** Origin of the player API for this build (VITE_API_BASE_URL, default http://localhost:4000). */
export function resolveApiOrigin(mode: string): string;

export type PlayerPlatformName = 'browser' | 'device';

/** The platform of this build (VITE_PLAYER_PLATFORM: unset or browser, or device). */
export function resolvePlayerPlatform(mode: string): PlayerPlatformName;
/** The output directory of a platform's build, relative to apps/player-web. */
export function outDirFor(platform: PlayerPlatformName): string;
/** Loads src/platform/selected-device.ts in place of selected.ts in the device build. */
export function platformPlugin(platform: PlayerPlatformName): Plugin;
/** Throws when a bundle of `platform` holds a module only the other platform may hold. */
export function assertPlatformModules(
  platform: PlayerPlatformName,
  moduleIds: readonly string[],
): void;

/**
 * - Puts the API origin into the Content-Security-Policy of index.html.
 * - Refuses a bundle that holds the other platform's modules.
 * - Browser: refuses a worker bundle that imports another chunk, and after the build writes the
 *   list of shell files and a content hash into sw.js. Device: refuses a bundle with a worker.
 */
export function shellPlugin(options: { apiOrigin: string; platform?: PlayerPlatformName }): Plugin;
export function assertNoInlineScript(html: string): void;
/** The one directive of the page's policy that lets it make a frame: `frame-src https:`. */
export const FRAME_POLICY: string;
/** Throws unless the page's policy frames exactly `https:` and connects to 'self' and `apiOrigin` only. */
export function assertFramePolicy(html: string, apiOrigin: string): void;
export function assertSelfContainedWorker(
  chunk:
    { type: string; imports: readonly string[]; dynamicImports: readonly string[] } | undefined,
): void;
export const SECURITY_HEADERS: Readonly<Record<string, string>>;
