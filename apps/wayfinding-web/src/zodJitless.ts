/*
 * The page's `zod`, set up as the player's is (apps/player-web/src/zodJitless.ts): vite.config.ts
 * maps the bare specifier `zod` here, so `jitless` is set before any schema is built. Without it
 * zod tries `new Function` once, and the page's Content-Security-Policy (no 'unsafe-eval')
 * reports that attempt as a violation. The map checker parses with the same schemas either way.
 */
import { config } from 'zod/v4';

config({ jitless: true });

export * from 'zod/v4';
export { default } from 'zod/v4';
