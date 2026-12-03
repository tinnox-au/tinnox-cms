// The platform the player runs on (platform.ts). This file is the browser's. The device build
// (VITE_PLAYER_PLATFORM=device) loads selected-device.ts in its place (platformPlugin of
// build/shell-plugin.mjs), so the browser bundle holds no device code and the device bundle no
// IndexedDB, Cache Storage or service worker code; the build checks of shell-plugin.mjs fail a
// bundle that holds the other platform's modules.
export { browserPlatform as selectedPlatform } from './browser-platform.ts';
