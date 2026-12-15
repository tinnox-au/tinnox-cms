// Writes the demo shopping centre (a made-up site; scripts/lib/wayfinding-demo-site.ts) to the
// dev map folder of the wayfinding page:
//   npm run wayfinding:demo-site
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { buildWayfindingDemoSite, renderWayfindingDemoSite } from './lib/wayfinding-demo-site.ts';

const file = fileURLToPath(
  new URL('../apps/wayfinding-web/dev-map-v2/shopping-centre.json', import.meta.url),
);
await writeFile(file, await renderWayfindingDemoSite(buildWayfindingDemoSite(), file));
console.log(`wrote ${file}`);
