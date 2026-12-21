import { request } from 'node:https';

// Reported: an address its caller did not check.
export function forwardTo(address: string | undefined): void {
  if (address !== undefined) request(new URL(address)).end();
}
