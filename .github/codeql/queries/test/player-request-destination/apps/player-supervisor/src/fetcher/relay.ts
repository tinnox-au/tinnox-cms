// The fetcher's relay, each request marked reported or not.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { request } from 'node:https';
import { forwardTo } from './forward.ts';

const URL_HEADER = 'tinnox-fetch-url';
const BASE = 'https://files.example.test';
// What the real relay first tests an address against (ADDRESS): any printable address passes.
const PRINTABLE = /^[\x21-\x7e]{1,8192}$/;

export function targetOf(value: string | undefined): URL | null {
  return value !== undefined && value.startsWith(`${BASE}/`) ? new URL(value) : null;
}

function relay(req: IncomingMessage, res: ServerResponse): void {
  // A header read by a computed name, as relay.ts reads it.
  const value = req.headers[URL_HEADER];
  const address = typeof value === 'string' ? value : undefined;
  const target = targetOf(address);
  // Not reported: the address passed the check.
  if (target !== null) request(target).end();
  // Reported: an address that passed only the pattern.
  if (address !== undefined && PRINTABLE.test(address)) request(new URL(address)).end();
  // Reported, in forward.ts: the address, unchecked, through a helper in another module.
  forwardTo(address);
  res.end();
}

createServer(relay).listen(0);
