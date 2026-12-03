// Every answer of the supervisor goes out through these functions, so every answer carries the
// player's security headers and none carries an Access-Control-* header (plan section 2.3: no
// CORS headers at all). A route names its headers from RouteHeaderName; a name outside that list,
// which a cast could still pass, throws here before anything is sent.
import type { ServerResponse } from 'node:http';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { PLAYER_SECURITY_HEADERS } from '@tinnox/player-state';
import type { RouteHeaders } from './routes.ts';

const ROUTE_HEADER_NAMES: ReadonlySet<string> = new Set([
  'content-type',
  'content-length',
  'content-range',
  'accept-ranges',
  'cache-control',
  'etag',
]);

export interface ReplyOptions {
  /** Close the connection after this answer: the request body, if any, was not read. */
  readonly close?: boolean;
}

function writeHead(
  res: ServerResponse,
  status: number,
  headers: RouteHeaders,
  options: ReplyOptions,
): void {
  const all: Record<string, string> = {
    ...PLAYER_SECURITY_HEADERS,
    'Cache-Control': 'no-store',
  };
  for (const [name, value] of Object.entries(headers)) {
    if (!ROUTE_HEADER_NAMES.has(name.toLowerCase())) {
      throw new Error(`a route may not set the response header ${name}`);
    }
    if (value !== undefined) all[name] = value;
  }
  if (options.close === true) all['Connection'] = 'close';
  res.writeHead(status, all);
}

export function sendJson(
  res: ServerResponse,
  status: number,
  value: unknown,
  options: ReplyOptions = {},
): void {
  const body = Buffer.from(JSON.stringify(value), 'utf8');
  writeHead(
    res,
    status,
    { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': String(body.length) },
    options,
  );
  res.end(body);
}

export function sendEmpty(res: ServerResponse, status: number, options: ReplyOptions = {}): void {
  writeHead(res, status, { 'Content-Length': '0' }, options);
  res.end();
}

/** A refusal or an error: a short code a person can look up in guard.ts or server.ts. */
export function sendError(
  res: ServerResponse,
  status: number,
  code: string,
  options: ReplyOptions = {},
): void {
  sendJson(res, status, { error: code }, options);
}

/** Sends a stream; with `head`, only the headers (the stream is destroyed unread). */
export async function sendStream(
  res: ServerResponse,
  status: number,
  headers: RouteHeaders,
  stream: Readable,
  head = false,
): Promise<void> {
  writeHead(res, status, headers, {});
  if (head) {
    stream.destroy();
    res.end();
    return;
  }
  await pipeline(stream, res);
}
