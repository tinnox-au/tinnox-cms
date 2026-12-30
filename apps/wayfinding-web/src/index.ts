import { startApp } from './app.ts';
import { parseFragment } from './core/fragment.ts';
import { DEVELOPER_TEXT } from './developer-text.ts';
import { browserPositionWatch } from './platform/geolocation.ts';
import { loadPage } from './platform/page-source.ts';
import { shareAddress } from './platform/share.ts';
import { browserSpeech } from './platform/speech.ts';
import { browserWakeLock } from './platform/wake-lock.ts';
import { createMapView } from './ui/map-view.ts';

// The address fragment is read here, once, and goes no further than the page: it is never sent
// (the one request carries the token alone) and never written into the page. The token leaves it
// one way: in the address of a route that the visitor shares.
const link = parseFragment(window.location.hash);
startApp({
  loadPage: () => loadPage(link),
  link,
  host: window.location.host,
  origin: window.location.origin,
  development: DEVELOPER_TEXT,
  positionWatch: browserPositionWatch(),
  wakeLock: browserWakeLock(),
  speech: browserSpeech(),
  createMapView,
  clock: Date.now,
  restart: () => window.location.reload(),
  share: shareAddress,
});
