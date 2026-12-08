// A fetcher's relay on a Unix socket in a temporary directory, hosts on loopback for it to ask,
// and one request to it as the supervisor would make one (node:http over the socket). For the
// tests of the relay itself and of the supervisor's transport through it (src/update/http.ts).
import {
  createServer,
  request,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import type { AddressInfo, Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FetcherConfig } from './config.ts';
import { createRelay, GET_PATH, URL_HEADER, type RelayLimits, RELAY_LIMITS } from './relay.ts';

export interface SeenRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: IncomingHttpHeaders;
}

export interface TestHost {
  /** `http://127.0.0.1:<port>` */
  readonly origin: string;
  readonly requests: SeenRequest[];
  /** Connections to it that are open now. */
  readonly open: () => number;
  close(): Promise<void>;
}

/** A host on loopback that answers with `handler` and records what it was asked. */
export async function startHost(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<TestHost> {
  const requests: SeenRequest[] = [];
  const sockets = new Set<Socket>();
  const server = createServer((req, res) => {
    requests.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers });
    handler(req, res);
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    requests,
    open: () => sockets.size,
    close: () =>
      new Promise((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

export interface TestFetcher {
  readonly socketPath: string;
  readonly config: FetcherConfig;
  /** What the relay logged. */
  readonly lines: { readonly event: string; readonly fields: Record<string, string | number> }[];
  close(): Promise<void>;
}

/** The relay of `config` (its socket path is made here) on a socket in a new directory. */
export async function startFetcher(
  config: Omit<FetcherConfig, 'socketPath'>,
  limits: Partial<RelayLimits> = {},
  now?: () => number,
): Promise<TestFetcher> {
  // Short: a Unix socket's path has room for about a hundred bytes.
  const dir = await mkdtemp(join(tmpdir(), 'tf-'));
  const socketPath = join(dir, 's');
  const whole: FetcherConfig = { ...config, socketPath };
  const lines: TestFetcher['lines'] = [];
  const server: Server = createServer(
    createRelay(
      whole,
      (event, fields = {}) => lines.push({ event, fields: { ...fields } }),
      { ...RELAY_LIMITS, ...limits },
      now,
    ),
  );
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  return {
    socketPath,
    config: whole,
    lines,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(dir, { recursive: true, force: true });
    },
  };
}

export interface FetcherAnswer {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly body: Buffer;
}

export interface AskOptions {
  /** The address asked for; left out, no address header is sent. */
  readonly url?: string;
  readonly headers?: Record<string, string>;
  readonly method?: string;
  readonly path?: string;
}

/**
 * One request to the fetcher, read to its end. Rejects when the connection or the body breaks
 * off; `onResponse` hears of the headers first.
 */
export function askFetcher(
  socketPath: string,
  options: AskOptions,
  onResponse?: (res: IncomingMessage) => void,
): Promise<FetcherAnswer> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        socketPath,
        path: options.path ?? GET_PATH,
        method: options.method ?? 'GET',
        agent: false,
        headers: {
          ...options.headers,
          ...(options.url === undefined ? {} : { [URL_HEADER]: options.url }),
        },
      },
      (res) => {
        onResponse?.(res);
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('error', reject);
        // After 'end' this changes nothing; before it, the answer broke off.
        res.on('close', () => reject(new Error('the answer broke off')));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          }),
        );
      },
    );
    req.on('error', reject);
    req.end();
  });
}
