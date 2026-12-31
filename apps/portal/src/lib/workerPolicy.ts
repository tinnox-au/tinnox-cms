/**
 * The policy of the portal's workers (D18, S25.2). A worker started from a file takes its policy
 * from that file's own answer and not from the page's <meta> policy, so the file is sent with
 * this one: only the portal's own scripts, no connection, no worker of its own. A script may still
 * be asked of the portal's own server, by `import()` and with the member's cookie. Vite sends the
 * policy (vite.config.ts), Caddy does (infra/deploy/Caddyfile), and the page starts no worker whose
 * file came without it (lib/wayfindingDrawing.ts).
 */
export const WORKER_POLICY =
  "default-src 'none'; script-src 'self'; worker-src 'none'; frame-ancestors 'none'";

/** A worker's file, by its path: `x.worker-<hash>.js` of a build, `x.worker.ts` in development. */
export const WORKER_FILE = /\.worker(?:-[\w-]+\.js|\.ts)$/;
