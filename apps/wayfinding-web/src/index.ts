import { startApp } from './app.ts';
import { parseFragment } from './core/fragment.ts';
import { DEVELOPER_TEXT } from './developer-text.ts';
import { browserPositionWatch } from './platform/geolocation.ts';
import { loadPage } from './platform/page-source.ts';
import { browserWakeLock } from './platform/wake-lock.ts';
import { createMapView } from './ui/map-view.ts';

// The address fragment is read here, once, and goes no further than the page: it is never sent
// (the one request carries the token alone) and never written into the page.
const link = parseFragment(window.location.hash);
// The address changed under an open page (another code opened in the same tab, a pasted link):
// the page starts again with it, so it never shows one link's map under another's address.
window.addEventListener('hashchange', () => window.location.reload());

startApp({
  loadPage: () => loadPage(link),
  link,
  host: window.location.host,
  development: DEVELOPER_TEXT,
  positionWatch: browserPositionWatch(),
  wakeLock: browserWakeLock(),
  createMapView,
  clock: Date.now,
});
