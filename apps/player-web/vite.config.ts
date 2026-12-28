import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import {
  outDirFor,
  platformPlugin,
  resolveApiOrigin,
  resolvePlayerPlatform,
  SECURITY_HEADERS,
  shellPlugin,
} from './build/shell-plugin.mjs';

// Browser player. A separate origin from the portal (prototype-m0.md D7, D17):
// http://localhost:5174. It calls the API cross-origin with its device token;
// nothing is proxied, so operator cookies never reach this origin.
//
// VITE_PLAYER_PLATFORM=device builds the Linux device's player instead
// (docs/linux-player-build-plan.md, step 9) into dist-device: the same code with the device's
// storage, served by the supervisor on the device's loopback origin, and no service worker.
export default defineConfig(({ mode }) => {
  const apiOrigin = resolveApiOrigin(mode);
  const platform = resolvePlayerPlatform(mode);
  // The service worker is a second, self-contained entry with a fixed name: /sw.js. The device
  // build has none.
  const input: Record<string, string> =
    platform === 'device' ? { index: 'index.html' } : { index: 'index.html', sw: 'sw/sw.ts' };
  return {
    plugins: [platformPlugin(platform), shellPlugin({ apiOrigin, platform })],
    // Every `zod` import goes through src/zodJitless.ts (no `new Function` probe, see there).
    resolve: {
      alias: [
        {
          find: /^zod$/,
          replacement: fileURLToPath(new URL('./src/zodJitless.ts', import.meta.url)),
        },
      ],
    },
    define: { __API_ORIGIN__: JSON.stringify(apiOrigin) },
    server: { host: '127.0.0.1', port: 5174, strictPort: true, headers: { ...SECURITY_HEADERS } },
    preview: { host: '127.0.0.1', port: 5174, strictPort: true, headers: { ...SECURITY_HEADERS } },
    build: {
      outDir: outDirFor(platform),
      sourcemap: platform === 'device' ? 'hidden' : true,
      target: 'es2023',
      rolldownOptions: {
        input,
        output: {
          entryFileNames: (chunk) => (chunk.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js'),
        },
      },
    },
  };
});
