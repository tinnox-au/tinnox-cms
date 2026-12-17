import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';

/** The most a served logo may be, in bytes. */
export const MAX_LOGO_BYTES: number;
/** The reference a raw request path asks a logo for (`/map/logos/<ref>.svg`), or null. */
export function logoRefFor(rawUrl: string | undefined): string | null;
/** The middleware for /map/logos/<ref>.svg from `<siteDir>/logos`; passes on every other path. */
export function logosMiddleware(
  siteDir: string | null,
): (req: IncomingMessage, res: ServerResponse, next: () => void) => void;
/** Serves the logos; listed before the wayfinding plugin, whose /map/ handler refuses them. */
export function wayfindingLogosPlugin(options: { siteDir?: string | null }): Plugin;
