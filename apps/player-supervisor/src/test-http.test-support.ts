// Sends real requests to a listening supervisor, byte for byte, so a test controls exactly what
// reaches the server: the Host header, repeated headers, the request target, the method.
import { connect } from 'node:net';

export interface RawResponse {
  readonly status: number;
  /** Header names in lower case; a repeated header keeps every value. */
  readonly headers: ReadonlyMap<string, readonly string[]>;
  readonly body: string;
}

/**
 * Sends `text` as written, and `rest` once it is there, and reads the answer until the server
 * closes the connection.
 */
export function sendRaw(port: number, text: string, rest?: Promise<string>): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port });
    const chunks: Buffer[] = [];
    socket.on('data', (chunk) => chunks.push(chunk));
    socket.on('error', reject);
    socket.on('end', () => {
      try {
        resolve(parse(Buffer.concat(chunks).toString('latin1')));
      } catch (error) {
        reject(error instanceof Error ? error : new Error('unreadable answer'));
      }
    });
    socket.write(text, 'latin1');
    void rest?.then((more) => socket.write(more, 'latin1'));
  });
}

function parse(text: string): RawResponse {
  const split = text.indexOf('\r\n\r\n');
  if (split === -1) throw new Error(`no complete answer: ${JSON.stringify(text.slice(0, 200))}`);
  const [statusLine = '', ...lines] = text.slice(0, split).split('\r\n');
  const status = Number(/^HTTP\/1\.[01] (\d{3})/.exec(statusLine)?.[1]);
  const headers = new Map<string, string[]>();
  for (const line of lines) {
    const colon = line.indexOf(':');
    const name = line.slice(0, colon).trim().toLowerCase();
    headers.set(name, [...(headers.get(name) ?? []), line.slice(colon + 1).trim()]);
  }
  let body = text.slice(split + 4);
  if (headers.get('transfer-encoding')?.[0] === 'chunked') body = unchunk(body);
  return { status, headers, body };
}

function unchunk(text: string): string {
  let out = '';
  let rest = text;
  for (;;) {
    const lineEnd = rest.indexOf('\r\n');
    const size = parseInt(rest.slice(0, lineEnd), 16);
    if (!(size > 0)) return out;
    out += rest.slice(lineEnd + 2, lineEnd + 2 + size);
    rest = rest.slice(lineEnd + 2 + size + 2);
  }
}

export interface RequestParts {
  readonly method?: string;
  readonly target?: string;
  /** Header lines in order; a name may appear twice. Host is not added for you. */
  readonly headers?: readonly (readonly [string, string])[];
  readonly body?: string;
  readonly version?: '1.0' | '1.1';
}

/** One request with `Connection: close`, so the answer ends when the server closes. */
export function request(port: number, parts: RequestParts): Promise<RawResponse> {
  const lines = [
    `${parts.method ?? 'GET'} ${parts.target ?? '/'} HTTP/${parts.version ?? '1.1'}`,
    ...(parts.headers ?? []).map(([name, value]) => `${name}: ${value}`),
    'Connection: close',
  ];
  if (parts.body !== undefined) lines.push(`Content-Length: ${Buffer.byteLength(parts.body)}`);
  return sendRaw(port, `${lines.join('\r\n')}\r\n\r\n${parts.body ?? ''}`);
}
