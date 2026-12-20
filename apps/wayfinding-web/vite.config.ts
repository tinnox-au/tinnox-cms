import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import {
  devApiProxy,
  resolveDevApiOrigin,
  resolveDevMapDir,
  resolveDevSiteDir,
  wayfindingPlugin,
} from './build/wayfinding-plugin.mjs';
import { wayfindingLogosPlugin } from './build/wayfinding-logos.mjs';

// Wayfinding phone page (README.md): a static page on its own origin,
// http://127.0.0.1:5175. Its one call is POST /map/v1/open, which the dev and preview servers
// forward to a local API only when WAYFINDING_DEV_API names one. In dev and preview the plugin serves the three
// format 1 map files under /map/ from WAYFINDING_DEV_MAP_DIR (default: the synthetic dev-map/),
// a format 2 map as /map/site.json and its logos as /map/logos/<ref>.svg (from the folder `logos`
// beside it) from WAYFINDING_DEV_SITE_DIR when set, and sets the
// security headers, the Content-Security-Policy among them, on every response; the build contains
// no map.
//
// Two builds (README.md, "The public build and the files build"): `vite build` is the public
// page, with no files mode and no list of the checker's findings; `vite build --mode files`
// (`npm run build:files`) keeps both, for trying map files on a phone. `vite dev` has both.
export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, fileURLToPath(new URL('.', import.meta.url)), 'WAYFINDING_');
  const developerText = command === 'serve' || mode === 'files';
  const mapDir = resolveDevMapDir(env.WAYFINDING_DEV_MAP_DIR);
  const siteDir = resolveDevSiteDir(env.WAYFINDING_DEV_SITE_DIR);
  const proxy = devApiProxy(resolveDevApiOrigin(env.WAYFINDING_DEV_API));
  return {
    // The logos first: the plugin's own /map/ handler answers any other /map/ path with a 404.
    plugins: [
      wayfindingLogosPlugin({ siteDir }),
      wayfindingPlugin({ mapDir, siteDir, developerText }),
    ],
    // Read by src/developer-text.ts; a literal in the build, so the public build drops the code
    // behind it (the plugin checks that it did).
    define: { 'import.meta.env.WAYFINDING_DEVELOPER_TEXT': JSON.stringify(developerText) },
    // Every `zod` import goes through src/zodJitless.ts (no `new Function` probe, see there).
    resolve: {
      alias: [
        {
          find: /^zod$/,
          replacement: fileURLToPath(new URL('./src/zodJitless.ts', import.meta.url)),
        },
      ],
    },
    server: { host: '127.0.0.1', port: 5175, strictPort: true, proxy },
    preview: { host: '127.0.0.1', port: 5175, strictPort: true, proxy },
    build: {
      sourcemap: true,
      target: 'es2023',
      // Nothing is turned into a data: URL: MapLibre's worker must stay a same-origin file
      // (worker-src 'self'), and the policy allows data: for images only.
      assetsInlineLimit: 0,
      // MapLibre alone is about 1.1 MB minified (350 kB gzipped); one page, one script.
      chunkSizeWarningLimit: 1600,
      // The contracts and the domain rules are plain definitions, so a module of theirs that the
      // page imports nothing from is left out: without this the bundle carried every route and
      // role table of the portal (the plugin's closeBundle checks that it does not).
      rollupOptions: {
        treeshake: {
          moduleSideEffects: (id: string) => !/\/packages\/(contracts|domain)\/src\//.test(id),
        },
      },
    },
  };
});
