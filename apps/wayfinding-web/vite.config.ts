import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import {
  resolveDevMapDir,
  resolveDevSiteFile,
  wayfindingPlugin,
} from './build/wayfinding-plugin.mjs';

// Wayfinding phone page (README.md): a static page on its own origin,
// http://127.0.0.1:5175. It calls no API. In dev and preview the plugin serves the three
// format 1 map files under /map/ from WAYFINDING_DEV_MAP_DIR (default: the synthetic dev-map/),
// a format 2 map as /map/site.json from WAYFINDING_DEV_SITE_FILE when set, and sets the
// security headers, the Content-Security-Policy among them, on every response; the build contains
// no map.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, fileURLToPath(new URL('.', import.meta.url)), 'WAYFINDING_');
  const mapDir = resolveDevMapDir(env.WAYFINDING_DEV_MAP_DIR);
  const siteFile = resolveDevSiteFile(env.WAYFINDING_DEV_SITE_FILE);
  return {
    plugins: [wayfindingPlugin({ mapDir, siteFile })],
    // Every `zod` import goes through src/zodJitless.ts (no `new Function` probe, see there).
    resolve: {
      alias: [
        {
          find: /^zod$/,
          replacement: fileURLToPath(new URL('./src/zodJitless.ts', import.meta.url)),
        },
      ],
    },
    server: { host: '127.0.0.1', port: 5175, strictPort: true },
    preview: { host: '127.0.0.1', port: 5175, strictPort: true },
    build: {
      sourcemap: true,
      target: 'es2023',
      // Nothing is turned into a data: URL: MapLibre's worker must stay a same-origin file
      // (worker-src 'self'), and the policy allows data: for images only.
      assetsInlineLimit: 0,
      // MapLibre alone is about 1.1 MB minified (350 kB gzipped); one page, one script.
      chunkSizeWarningLimit: 1600,
    },
  };
});
