import { startApp } from './app.ts';
import { browserPositionWatch } from './platform/geolocation.ts';
import { loadMap } from './platform/map-source.ts';
import { browserWakeLock } from './platform/wake-lock.ts';
import { createMapView } from './ui/map-view.ts';

startApp({
  loadMap: () => loadMap(),
  positionWatch: browserPositionWatch(),
  wakeLock: browserWakeLock(),
  createMapView,
  clock: Date.now,
});
