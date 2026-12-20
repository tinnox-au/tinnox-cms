// A fake file host and a fake API pointer route on loopback, for the download tests and the tests
// that build on them (the schedule, the trial, the process tests), and a virtual clock.
//
// The file host serves a directory in the publish layout of scripts/player-release/publish.ts
// (docs/linux-player-update-design.md, section 9) under `<fileBase>`:
//   <fileBase>/<product>/<sequence>/release.json
//   <fileBase>/<product>/<sequence>/<sha256>
//   <fileBase>/<product>/keyset-<version>
// A test fills it with publishRelease and publishKeySet here, or with the release tool's own
// publish into `root`. Faults are switched on per request: no `Range`, a body cut off, a wrong
// byte, a redirect, a stall, a 404 or another status, a slow body.
//
// The API is a second server (another origin, so a token sent to the file host is seen as such):
// `GET /player/update` answers the pointer set with offer(), or a 401 or 404, with a `Date`.
// Every request to either is recorded with its path and the headers the tests look at.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import type { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SleepAborted, type UpdateClock } from './clock.ts';
import { TEST_PRODUCT } from './release.test-support.ts';
import { RELEASE_FILE } from './release.ts';
import type { ReleaseKey } from './selection.ts';
import type { VerifiedReleaseFile } from './stage.ts';

export interface HostRequest {
  readonly server: 'files' | 'api';
  /** The path, without the file base's own path for the file host. */
  readonly path: string;
  readonly range: string | null;
  readonly authorization: string | null;
}

export type FileFault =
  /** Sends the headers for the whole body, `afterBytes` of it, then breaks the connection. */
  | { readonly kind: 'truncate'; readonly afterBytes: number }
  /** Changes the byte at `offset` of the file. */
  | { readonly kind: 'corrupt'; readonly offset: number }
  | { readonly kind: 'redirect'; readonly location: string }
  /** Sends the headers and `afterBytes` of the body, then nothing until the client gives up. */
  | { readonly kind: 'stall'; readonly afterBytes: number }
  | { readonly kind: 'status'; readonly status: number }
  /** Sends the body in chunks of `chunkBytes`, `delayMs` apart (real time). */
  | { readonly kind: 'slow'; readonly chunkBytes: number; readonly delayMs: number };

interface ArmedFault {
  readonly fault: FileFault;
  readonly match: (path: string) => boolean;
  left: number;
}

export interface PointerRoute {
  status: number;
  /** The JSON body of a 200, or a string sent as it is. */
  body: unknown;
  /** The `Date` header: undefined for the time now, null for none. */
  date?: string | null;
  age?: string | null;
  cacheControl?: string | null;
  contentType?: string;
}

export interface FakeHost {
  /** `http://127.0.0.1:<port>/releases` */
  readonly fileBase: string;
  /** `http://127.0.0.1:<port>` of the API. */
  readonly apiOrigin: string;
  /** The directory served under fileBase. */
  readonly root: string;
  readonly requests: HostRequest[];
  /** Whether the file host honours `Range` (on unless a test turns it off). */
  range: boolean;
  pointer: PointerRoute;
  /** Responses that stalled and still hang. */
  readonly stalls: number;
  /** Sets a 200 pointer answer naming `target`. */
  offer(target: ReleaseKey | null, keysetVersion?: number, product?: string): void;
  /** Applies `fault` to the next `times` file requests whose path `match` accepts. */
  fault(fault: FileFault, options?: { match?: (path: string) => boolean; times?: number }): void;
  clearFaults(): void;
  /** The file requests only, by path. */
  fileRequests(): HostRequest[];
  /** The path in `root` of a published file. */
  pathOf(...segments: string[]): string;
  publishRelease(
    release: {
      readonly release: VerifiedReleaseFile;
      readonly bytesBySha: ReadonlyMap<string, Buffer>;
    },
    product?: string,
  ): Promise<void>;
  publishKeySet(bytes: Uint8Array, version: number, product?: string): Promise<void>;
  close(): Promise<void>;
}

const FILE_PREFIX = '/releases';

const listen = (server: Server): Promise<number> =>
  new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve(typeof address === 'object' && address !== null ? address.port : 0);
    });
  });

const header = (req: IncomingMessage, name: string): string | null => {
  const value = req.headers[name];
  return typeof value === 'string' ? value : null;
};

/** Starts both servers on loopback, over a new temporary directory (removed by close). */
export async function startFakeHost(): Promise<FakeHost> {
  const root = await mkdtemp(join(tmpdir(), 'tinnox-fake-host-'));
  const requests: HostRequest[] = [];
  let faults: ArmedFault[] = [];
  const hanging = new Set<ServerResponse>();
  const sockets = new Set<Socket>();

  const takeFault = (path: string): FileFault | null => {
    const armed = faults.find((f) => f.left > 0 && f.match(path));
    if (armed === undefined) return null;
    armed.left -= 1;
    return armed.fault;
  };

  const host: FakeHost = {
    fileBase: '',
    apiOrigin: '',
    root,
    requests,
    range: true,
    pointer: { status: 404, body: null },
    get stalls() {
      return hanging.size;
    },
    offer(target, keysetVersion = 1, product = TEST_PRODUCT) {
      host.pointer = {
        status: 200,
        body: {
          product,
          target:
            target === null
              ? null
              : { sequence: target.sequence, manifestSha256: target.manifestHash },
          keysetVersion,
        },
      };
    },
    fault(fault, options = {}) {
      faults.push({
        fault,
        match: options.match ?? (() => true),
        left: options.times ?? Number.POSITIVE_INFINITY,
      });
    },
    clearFaults() {
      faults = [];
    },
    fileRequests: () => requests.filter((r) => r.server === 'files'),
    pathOf: (...segments) => join(root, ...segments),
    async publishRelease(release, product = TEST_PRODUCT) {
      const dir = join(root, product, String(release.release.manifest.sequence));
      await mkdir(dir, { recursive: true });
      for (const file of release.release.manifest.files) {
        const bytes = release.bytesBySha.get(file.sha256);
        if (bytes === undefined) throw new Error('the release has no such file');
        await writeFile(join(dir, file.sha256), bytes);
      }
      await writeFile(join(dir, RELEASE_FILE), release.release.bytes);
    },
    async publishKeySet(bytes, version, product = TEST_PRODUCT) {
      await mkdir(join(root, product), { recursive: true });
      await writeFile(join(root, product, `keyset-${version}`), bytes);
    },
    async close() {
      for (const res of hanging) res.destroy();
      for (const socket of sockets) socket.destroy();
      await Promise.all([
        new Promise((resolve) => files.close(resolve)),
        new Promise((resolve) => api.close(resolve)),
      ]);
      await rm(root, { recursive: true, force: true });
    },
  };

  const serveFile = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '/', 'http://host');
    const inBase = url.pathname.startsWith(`${FILE_PREFIX}/`);
    const path = inBase ? url.pathname.slice(FILE_PREFIX.length) : url.pathname;
    requests.push({
      server: 'files',
      path,
      range: header(req, 'range'),
      authorization: header(req, 'authorization'),
    });
    const segments = path.split('/').slice(1);
    if (!inBase || segments.some((s) => !/^[A-Za-z0-9._-]+$/.test(s) || /^\.+$/.test(s))) {
      res.writeHead(404).end();
      return;
    }
    const fault = takeFault(path);
    if (fault?.kind === 'redirect') {
      res.writeHead(302, { location: fault.location }).end();
      return;
    }
    if (fault?.kind === 'status') {
      res.writeHead(fault.status).end();
      return;
    }
    let bytes: Buffer;
    try {
      bytes = await readFile(join(root, ...segments));
    } catch {
      res.writeHead(404).end();
      return;
    }
    if (fault?.kind === 'corrupt' && fault.offset < bytes.length) {
      bytes = Buffer.from(bytes);
      bytes[fault.offset] = (bytes[fault.offset] ?? 0) ^ 0xff;
    }
    let status = 200;
    const headers: Record<string, string> = {};
    let body = bytes;
    const range = /^bytes=([0-9]+)-$/.exec(header(req, 'range') ?? '');
    if (host.range && range !== null) {
      const start = Number(range[1]);
      if (start >= bytes.length) {
        res.writeHead(416, { 'content-range': `bytes */${bytes.length}` }).end();
        return;
      }
      status = 206;
      headers['content-range'] = `bytes ${start}-${bytes.length - 1}/${bytes.length}`;
      body = bytes.subarray(start);
    }
    if (host.range) headers['accept-ranges'] = 'bytes';
    headers['content-length'] = String(body.length);
    headers['content-type'] = 'application/octet-stream';
    res.writeHead(status, headers);
    if (fault?.kind === 'truncate') {
      res.write(body.subarray(0, fault.afterBytes), () => {
        setTimeout(() => res.socket?.destroy(), 20);
      });
      return;
    }
    if (fault?.kind === 'stall') {
      res.write(body.subarray(0, fault.afterBytes));
      hanging.add(res);
      res.on('close', () => hanging.delete(res));
      return;
    }
    if (fault?.kind === 'slow') {
      for (let at = 0; at < body.length; at += fault.chunkBytes) {
        if (res.destroyed) return;
        res.write(body.subarray(at, at + fault.chunkBytes));
        await new Promise((resolve) => setTimeout(resolve, fault.delayMs));
      }
      res.end();
      return;
    }
    res.end(body);
  };

  const serveApi = (req: IncomingMessage, res: ServerResponse): void => {
    const url = new URL(req.url ?? '/', 'http://host');
    requests.push({
      server: 'api',
      path: url.pathname,
      range: header(req, 'range'),
      authorization: header(req, 'authorization'),
    });
    if (url.pathname !== '/player/update') {
      res.writeHead(404).end();
      return;
    }
    const route = host.pointer;
    res.sendDate = false;
    const headers: Record<string, string> = {};
    const date = route.date === undefined ? new Date().toUTCString() : route.date;
    if (date !== null) headers['date'] = date;
    if (route.age !== undefined && route.age !== null) headers['age'] = route.age;
    const cacheControl = route.cacheControl === undefined ? 'no-store' : route.cacheControl;
    if (cacheControl !== null) headers['cache-control'] = cacheControl;
    if (route.status !== 200) {
      res.writeHead(route.status, headers).end();
      return;
    }
    headers['content-type'] = route.contentType ?? 'application/json; charset=utf-8';
    const body = typeof route.body === 'string' ? route.body : JSON.stringify(route.body);
    res.writeHead(200, headers).end(body);
  };

  const files = createServer((req, res) => {
    serveFile(req, res).catch(() => res.destroy());
  });
  const api = createServer(serveApi);
  for (const server of [files, api]) {
    server.on('connection', (socket: Socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
    });
  }
  const [filesPort, apiPort] = await Promise.all([listen(files), listen(api)]);
  return Object.assign(host, {
    fileBase: `http://127.0.0.1:${filesPort}${FILE_PREFIX}`,
    apiOrigin: `http://127.0.0.1:${apiPort}`,
  });
}

/**
 * A clock that moves only when told. A sleep moves it at once by its length, as if the process
 * had waited (so a rate cap or a retry costs no real time), unless `holdSleeps` is set: then a
 * sleep waits for advance(). Timers (the stall limit) fire only when the time passes theirs.
 */
export class VirtualClock implements UpdateClock {
  #now = 0;
  #timers: { at: number; fire: () => void; live: boolean }[] = [];
  #held: { at: number; resolve: () => void }[] = [];
  #onHold: (() => void)[] = [];
  /** Every sleep asked for, in order. */
  readonly slept: number[] = [];
  holdSleeps: boolean;

  constructor(options: { holdSleeps?: boolean } = {}) {
    this.holdSleeps = options.holdSleeps ?? false;
  }

  now(): number {
    return this.#now;
  }

  sleep(ms: number, signal?: AbortSignal): Promise<void> {
    this.slept.push(ms);
    if (signal?.aborted === true) return Promise.reject(new SleepAborted());
    if (!this.holdSleeps) {
      this.advance(ms);
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const entry = { at: this.#now + ms, resolve };
      this.#held.push(entry);
      for (const waiter of this.#onHold.splice(0)) waiter();
      signal?.addEventListener(
        'abort',
        () => {
          this.#held = this.#held.filter((e) => e !== entry);
          reject(new SleepAborted());
        },
        { once: true },
      );
    });
  }

  timer(ms: number, fire: () => void): () => void {
    const entry = { at: this.#now + ms, fire, live: true };
    this.#timers.push(entry);
    return () => {
      entry.live = false;
    };
  }

  /** Moves the time on, firing the timers and ending the held sleeps that are due. */
  advance(ms: number): void {
    this.#now += ms;
    const due = this.#timers.filter((t) => t.live && t.at <= this.#now);
    this.#timers = this.#timers.filter((t) => t.live && t.at > this.#now);
    for (const timer of due) {
      timer.live = false;
      timer.fire();
    }
    const woken = this.#held.filter((s) => s.at <= this.#now);
    this.#held = this.#held.filter((s) => s.at > this.#now);
    for (const sleeper of woken) sleeper.resolve();
  }

  /** Sleeps waiting for advance(). */
  get heldSleeps(): number {
    return this.#held.length;
  }

  /**
   * Resolves once a sleep waits for advance(), at once if one does: the code under test has done
   * all it does before that time, however long its real files and requests took.
   */
  untilHeld(): Promise<void> {
    if (this.#held.length > 0) return Promise.resolve();
    return new Promise((resolve) => this.#onHold.push(resolve));
  }
}
