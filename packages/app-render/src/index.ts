/**
 * Draws built-in apps for the player and the portal preview. No network, no HTML strings, no
 * style attribute: text via textContent, styles via `style.setProperty`, motion via the Web Animations API.
 */
export {
  renderApp,
  type AppEnv,
  type AppView,
  type DirectoryFit,
  type TextSizeFit,
} from './render.ts';
export { countdownText } from './text.ts';
// The QR code drawing the QR app uses, for the portal's wayfinding link codes (CMS-116).
export { qrPath } from './qr.ts';
export { wallToEpoch } from './zone.ts';
export {
  renderWayfinding,
  type WayfindingAppView,
  type WayfindingEnv,
  type WayfindingShow,
} from './wayfinding.ts';
// The touch kiosk (CMS-118): its drawing, and whether a map item's box can take a session.
export { renderWayfindingKiosk, type WayfindingKioskDrawing } from './wayfinding-kiosk.ts';
export { wayfindingKioskFits } from './wayfinding-kiosk-layout.ts';
// Whose name a place's is on a screen, for the map editor to say before a wall moves (CMS-216).
export { wayfindingScreenShops } from './wayfinding-shapes.ts';
export {
  EMERGENCY_COLOURS,
  renderEmergency,
  type EmergencyFit,
  type EmergencyMessageView,
  type EmergencyView,
} from './emergency.ts';
