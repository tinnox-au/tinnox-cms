// Writes the demo shopping centre (a made-up site; scripts/lib/wayfinding-demo-site.ts) to the
// dev map folder of the wayfinding page, with its logos beside it:
//   npm run wayfinding:demo-site
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  buildWayfindingDemoLogos,
  buildWayfindingDemoSite,
  renderWayfindingDemoSite,
} from './lib/wayfinding-demo-site.ts';

const dir = new URL('../apps/wayfinding-web/dev-map-v2/', import.meta.url);
const file = fileURLToPath(new URL('shopping-centre.json', dir));
await writeFile(file, await renderWayfindingDemoSite(buildWayfindingDemoSite(), file));
console.log(`wrote ${file}`);

// The logos are rewritten whole: a shop that goes leaves no file behind.
const logoDir = new URL('logos/', dir);
await mkdir(logoDir, { recursive: true });
for (const name of await readdir(logoDir)) {
  if (name.endsWith('.svg')) await rm(new URL(name, logoDir));
}
const logos = buildWayfindingDemoLogos();
for (const [ref, svg] of logos) await writeFile(new URL(`${ref}.svg`, logoDir), svg);
console.log(`wrote ${logos.size} logos to ${fileURLToPath(logoDir)}`);
