// The device build's selected.ts (platformPlugin of build/shell-plugin.mjs): the Linux device
// player, which keeps everything durable in its supervisor on the page's own origin.
import { createDevicePlatform } from './device-platform.ts';
import { LocalTransport } from './local-transport.ts';

export const selectedPlatform = createDevicePlatform(new LocalTransport(location.origin));
