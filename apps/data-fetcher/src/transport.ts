/**
 * The transport: the only file of the data fetcher that opens a connection, and so the only
 * file of the product, beside the API's two reviewed clients, that reaches a host outside
 * (docs/portal-v2/stage-c-outside-data-apps.md section 5.4, rules 1 to 9). Every other file here
 * is refused the network modules.
 *
 * What a caller must know:
 * - `get(host, path, maxBytes)` makes one HTTPS GET and gives back a status and a body, or one
 *   word from a closed list. It never rejects, never follows a redirect, and never puts the host,
 *   the path, an address or an error's own message into what it returns: a path may carry a key.
 * - `handshake(host)` proves the host can be reached and presents a certificate for its name,
 *   then hangs up. No request is sent.
 * - `probe(target)` tries one TCP connection to a place the data fetcher must NOT be able to
 *   reach, and says whether anything came back. It is the self-test's, and the one call that
 *   skips the public-address rule, because its targets are private on purpose. It sends no byte.
 *
 * How `get` and `handshake` reach a host:
 * 1. The name is judged as text: lower-case letters, digits and hyphens in two or more labels,
 *    the last one beginning with a letter. So never an IP address in any spelling, never a
 *    one-label name, never a port, a user name or a path. (A feed's address, which a member
 *    types, gets the fuller rules of `checkWebAddress` first: step F1.)
 * 2. It is resolved once, as an absolute name, to IPv4 addresses, with a time limit.
 * 3. Every address in the answer must be public (public-address.ts), or nothing is connected.
 * 4. The connection is opened to that address, not to the name. The name is given to TLS as the
 *    server name, so the certificate is checked against it, and sent as the Host header. Node is
 *    handed an address and a lookup function that only fails, so it cannot resolve anything
 *    itself: a DNS answer that changes after the check has nothing to change.
 * 5. Plain HTTP/1.1, TLS 1.2 or newer, Node's own certificate list, no proxy, one connection for
 *    one request. The certificate check is switched on here by name, so no environment variable
 *    can switch it off; config.ts refuses to start with the variables that would add a
 *    certificate authority or a proxy. `Accept-Encoding: identity`, and a compressed answer is
 *    refused, so nothing is ever decompressed.
 * 6. Time limits to resolve, to connect, to the headers and in all; the body is cut off at
 *    `maxBytes`, and a longer `Content-Length` is refused before any of it is read. The body is
 *    copied into one buffer of that size as it arrives, so the limit bounds memory too.
 *
 * The fixture (tests, and a container in fixture mode: config.ts) changes two things and only
 * together: one name ending in ".test" is answered without DNS, and EVERY connection goes to
 * one address that is not public, with the fixture's own certificate as the only one trusted.
 * A transport with a fixture can therefore not reach a real host at all.
 *
 * `dnsServers` is for the tests of the lookup: a resolver on loopback in place of the system's.
 * No setting reaches it.
 */
import { Resolver } from 'node:dns/promises';
import type { ClientRequest } from 'node:http';
import { request } from 'node:https';
import { connect as tcpConnect, isIP, type LookupFunction } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { ipv4ToNumber, isPublicIpv4 } from './public-address.ts';

export type TransportFailure =
  /** The name is not a host name this transport connects to (rule 1). */
  | 'bad_host'
  /** No IPv4 address in time (rule 2). */
  | 'not_resolved'
  /** An address in the answer is not public (rule 3). */
  | 'not_public'
  /** No connection, a certificate that does not fit, a time limit, a broken answer. */
  | 'not_reachable'
  /** More than the caller's limit. */
  | 'too_large'
  /** A compressed answer, which was not asked for (rule 5). */
  | 'compressed';

export type Fetched =
  | { readonly ok: true; readonly status: number; readonly body: Buffer }
  | { readonly ok: false; readonly code: TransportFailure };

export interface ProbeTarget {
  /** An IPv4 address, or a name (the database's), resolved without the public-address rule. */
  readonly host: string;
  readonly port: number;
}
/**
 * `silent`: nothing came back, which is what a firewall that drops looks like. `answered`: a
 * connection, or a refusal, which proves the packet arrived. `unresolved`: the name gave no
 * address, so nothing was proved.
 */
export type ProbeOutcome = 'silent' | 'answered' | 'unresolved';

export interface Fixture {
  /** The one name answered without DNS. It must end in ".test". */
  readonly host: string;
  /** Where every connection really goes. Never a public address. */
  readonly reach: { readonly address: string; readonly port: number };
  /** The only certificate authority trusted (PEM). */
  readonly ca: string;
}

export interface TransportOptions {
  readonly fixture?: Fixture;
  /** A resolver in place of the system's, for the tests of the lookup. */
  readonly dnsServers?: readonly string[];
  readonly limits?: Partial<Limits>;
}

export interface Limits {
  readonly resolveMs: number;
  readonly connectMs: number;
  readonly headersMs: number;
  readonly totalMs: number;
  readonly probeMs: number;
}
export const LIMITS: Limits = {
  resolveMs: 3_000,
  connectMs: 5_000,
  headersMs: 10_000,
  totalMs: 15_000,
  probeMs: 3_000,
};

export interface Transport {
  get(host: string, path: string, maxBytes: number): Promise<Fetched>;
  handshake(host: string): Promise<TransportFailure | null>;
  probe(target: ProbeTarget): Promise<ProbeOutcome>;
}

const HOST_NAME =
  /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/;

/** Rule 1. Exported for its table test. */
export function isHostName(host: string): boolean {
  return HOST_NAME.test(host) && isIP(host) === 0;
}

/** Rule 4's tripwire: Node is given an address, so a lookup would be a fault. It only fails. */
const noLookup: LookupFunction = (_hostname, _options, callback) => {
  callback(Object.assign(new Error('no lookup'), { code: 'ENOTFOUND' }), '', 4);
};

/** What a failed connection attempt to a place that must not be reachable proves. */
export function probeOutcomeOf(errorCode: string | undefined): ProbeOutcome {
  // No answer at all, or no way there: the target itself answered nothing. ("No route" can be
  // a router's word, never the target's.) Everything else, a refusal first of all, is the
  // target's own answer and proves the packet arrived.
  return errorCode === 'ETIMEDOUT' || errorCode === 'EHOSTUNREACH' || errorCode === 'ENETUNREACH'
    ? 'silent'
    : 'answered';
}

const codeOf = (error: unknown): string | undefined =>
  typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined;

export type Located =
  | { readonly ok: true; readonly address: string; readonly port: number }
  | { readonly ok: false; readonly code: TransportFailure };

/**
 * Rules 1 to 3 as a function of their own: from a name to the one address and port a connection
 * may be opened to, or the reason there is none. `resolve4` also serves the probe, which
 * resolves a name it must NOT be able to reach, without the public-address rule.
 */
export function createLocator(options: TransportOptions = {}): {
  readonly locate: (host: string) => Promise<Located>;
  readonly resolve4: (host: string) => Promise<readonly string[] | null>;
} {
  const { fixture } = options;
  const limits: Limits = { ...LIMITS, ...options.limits };
  if (fixture !== undefined) {
    if (!isHostName(fixture.host) || !fixture.host.endsWith('.test')) {
      throw new Error('the fixture host must be a name ending in .test');
    }
    if (ipv4ToNumber(fixture.reach.address) === null || isPublicIpv4(fixture.reach.address)) {
      throw new Error('the fixture address must be an IPv4 address that is not public');
    }
    if (
      !Number.isInteger(fixture.reach.port) ||
      fixture.reach.port < 1 ||
      fixture.reach.port > 65535
    ) {
      throw new Error('the fixture port is not a port');
    }
  }

  /** Rule 2: one question, absolute, IPv4 only, given up on after its time. */
  async function resolve4(host: string): Promise<readonly string[] | null> {
    const resolver = new Resolver({ timeout: limits.resolveMs, tries: 1 });
    if (options.dnsServers !== undefined) resolver.setServers([...options.dnsServers]);
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        // The final dot makes the name absolute: no search list is ever applied to it.
        resolver.resolve4(`${host}.`),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            resolver.cancel();
            reject(new Error('timeout'));
          }, limits.resolveMs);
        }),
      ]);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Rules 1 to 3: from a name to the one address a connection may be opened to. */
  async function locate(host: string): Promise<Located> {
    if (!isHostName(host)) return { ok: false, code: 'bad_host' };
    if (fixture !== undefined && host === fixture.host) return { ok: true, ...fixture.reach };
    const addresses = await resolve4(host);
    if (addresses === null || addresses.length === 0) return { ok: false, code: 'not_resolved' };
    // Every address, not the first: a name that answers with one public and one private
    // address gets nothing.
    if (!addresses.every(isPublicIpv4)) return { ok: false, code: 'not_public' };
    const [address] = addresses;
    if (address === undefined) return { ok: false, code: 'not_resolved' };
    return fixture === undefined
      ? { ok: true, address, port: 443 }
      : { ok: true, ...fixture.reach };
  }

  return { locate, resolve4 };
}

export function createTransport(options: TransportOptions = {}): Transport {
  const { fixture } = options;
  const limits: Limits = { ...LIMITS, ...options.limits };
  const { locate, resolve4 } = createLocator(options);
  /** Never an option of the environment: the certificate is checked, against the name. */
  const tls = {
    rejectUnauthorized: true,
    minVersion: 'TLSv1.2',
    ...(fixture === undefined ? {} : { ca: fixture.ca }),
  } as const;

  async function get(host: string, path: string, maxBytes: number): Promise<Fetched> {
    const target = await locate(host);
    if (!target.ok) return target;
    const { address, port } = target;
    return new Promise<Fetched>((resolve) => {
      const timers: NodeJS.Timeout[] = [];
      let settled = false;
      const done = (result: Fetched): void => {
        if (settled) return;
        settled = true;
        for (const timer of timers) clearTimeout(timer);
        req.destroy();
        resolve(result);
      };
      const unreachable = (): void => done({ ok: false, code: 'not_reachable' });
      const after = (ms: number): NodeJS.Timeout => {
        const timer = setTimeout(unreachable, ms);
        timers.push(timer);
        return timer;
      };

      // A path Node refuses (a space, a control character) throws here: it is no answer.
      let req: ClientRequest;
      try {
        req = request({
          host: address,
          port,
          servername: host,
          lookup: noLookup,
          method: 'GET',
          path,
          headers: {
            Host: host,
            Accept: 'application/json',
            'Accept-Encoding': 'identity',
            'User-Agent': 'weather-client',
            Connection: 'close',
          },
          // One connection for one request: nothing is kept open, shared or reused.
          agent: false,
          ...tls,
        });
      } catch {
        resolve({ ok: false, code: 'not_reachable' });
        return;
      }
      after(limits.totalMs);
      const connecting = after(limits.connectMs);
      const waiting = after(limits.headersMs);
      req.on('socket', (socket) => {
        socket.once('secureConnect', () => clearTimeout(connecting));
      });
      req.on('error', unreachable);
      req.on('response', (res) => {
        clearTimeout(waiting);
        res.on('error', unreachable);
        res.on('aborted', unreachable);
        const encoding = res.headers['content-encoding'];
        if (encoding !== undefined && encoding.trim().toLowerCase() !== 'identity') {
          done({ ok: false, code: 'compressed' });
          return;
        }
        const declared = res.headers['content-length'];
        if (declared !== undefined && !(Number(declared) <= maxBytes)) {
          done({ ok: false, code: 'too_large' });
          return;
        }
        // One buffer of the limit's size, filled as the body arrives. The limit counts bytes,
        // and a body may come as a quarter of a million chunks of one byte: kept as they came,
        // each chunk is an object of its own, and they fill the memory though the bytes are few.
        const body = Buffer.allocUnsafe(maxBytes);
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          if (size + chunk.length > maxBytes) {
            done({ ok: false, code: 'too_large' });
            return;
          }
          chunk.copy(body, size);
          size += chunk.length;
        });
        res.on('end', () => {
          if (!res.complete) unreachable();
          else {
            done({
              ok: true,
              status: res.statusCode ?? 0,
              body: Buffer.from(body.subarray(0, size)),
            });
          }
        });
      });
      req.end();
    });
  }

  async function handshake(host: string): Promise<TransportFailure | null> {
    const target = await locate(host);
    if (!target.ok) return target.code;
    return new Promise<TransportFailure | null>((resolve) => {
      const socket = tlsConnect({
        host: target.address,
        port: target.port,
        servername: host,
        lookup: noLookup,
        ...tls,
      });
      const timer = setTimeout(() => finish('not_reachable'), limits.connectMs);
      const finish = (result: TransportFailure | null): void => {
        clearTimeout(timer);
        socket.destroy();
        resolve(result);
      };
      socket.once('secureConnect', () => {
        // Hang up politely, so the far side sees a finished handshake and a clean close.
        clearTimeout(timer);
        resolve(null);
        socket.end();
        setTimeout(() => socket.destroy(), 1_000).unref();
      });
      socket.once('error', () => finish('not_reachable'));
    });
  }

  async function probe(target: ProbeTarget): Promise<ProbeOutcome> {
    if (isIP(target.host) === 4) return probeAddress(target.host, target.port);
    const answers = isHostName(target.host) ? await resolve4(target.host) : null;
    if (answers === null || answers.length === 0) return 'unresolved';
    // Every address of the name: one that answers is an answer.
    const outcomes = await Promise.all(
      answers.map((address) => probeAddress(address, target.port)),
    );
    return outcomes.every((outcome) => outcome === 'silent') ? 'silent' : 'answered';
  }

  function probeAddress(address: string, port: number): Promise<ProbeOutcome> {
    return new Promise<ProbeOutcome>((resolve) => {
      const socket = tcpConnect({ host: address, port, lookup: noLookup });
      const timer = setTimeout(() => finish(probeOutcomeOf('ETIMEDOUT')), limits.probeMs);
      const finish = (outcome: ProbeOutcome): void => {
        clearTimeout(timer);
        socket.destroy();
        resolve(outcome);
      };
      socket.once('connect', () => finish('answered'));
      socket.once('error', (error) => finish(probeOutcomeOf(codeOf(error))));
    });
  }

  return { get, handshake, probe };
}
