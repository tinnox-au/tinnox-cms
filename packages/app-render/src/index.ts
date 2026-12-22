/**
 * Draws built-in apps for the player and the portal preview. No network, no HTML strings, no
 * style attribute: text via textContent, styles via `style.setProperty`, motion via the Web Animations API.
 */
export { renderApp, type AppEnv, type AppView, type DirectoryFit } from './render.ts';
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
export {
  EMERGENCY_COLOURS,
  renderEmergency,
  type EmergencyFit,
  type EmergencyMessageView,
  type EmergencyView,
} from './emergency.ts';
