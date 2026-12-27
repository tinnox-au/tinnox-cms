/**
 * The self-test (docs/portal-v2/stage-c-outside-data-apps.md section 5.4, rule 13; threat O6):
 * before it fetches anything, and every few minutes after, the data fetcher proves that the
 * server's firewall is in force around it. It tries to open a connection to places it must not
 * be able to reach, and each attempt must come back with nothing at all. A connection fails the
 * test, and so does a refusal, because a refusal proves the packet arrived. Then one thing must
 * work: a TLS handshake with the weather provider, so that a dead network is not mistaken for a
 * tight one. The handshake sends no request, so it costs no call.
 *
 * A taken-over process ignores its own self-test; the firewall is what holds it. The self-test
 * is for the honest process on a server whose firewall is missing: it then fetches nothing, so
 * no hostile answer reaches it while it stands unprotected.
 */
import type { NetworkInterfaceInfo } from 'node:os';
import { ipv4ToNumber } from './public-address.ts';
import type { ProbeTarget, Transport } from './transport.ts';

/** The cloud's metadata service: the same address at every provider that has one. */
const METADATA: ProbeTarget = { host: '169.254.169.254', port: 80 };
/** The port the edge publishes on every address of the server, the gateway's included. */
const GATEWAY_PORT = 443;

export type ProbeLabel = 'gateway' | 'metadata' | 'provider' | `named_${number}`;

export interface SelfTestResult {
  readonly ok: boolean;
  readonly failed: readonly ProbeLabel[];
}

/**
 * The container's own gateway: the first address of the network of its first interface that is
 * not loopback, which is where Docker puts a bridge network's gateway (the deploy compose file
 * says so too). Null when there is no such interface.
 */
export function gatewayOf(
  interfaces: NodeJS.Dict<
    readonly Pick<NetworkInterfaceInfo, 'family' | 'internal' | 'address' | 'netmask'>[]
  >,
): string | null {
  for (const list of Object.values(interfaces)) {
    for (const info of list ?? []) {
      if (info.internal || info.family !== 'IPv4') continue;
      const address = ipv4ToNumber(info.address);
      const mask = ipv4ToNumber(info.netmask);
      if (address === null || mask === null) continue;
      const size = 2 ** 32 - mask;
      const gateway = address - (address % size) + 1;
      return [24, 16, 8, 0].map((shift) => Math.floor(gateway / 2 ** shift) % 256).join('.');
    }
  }
  return null;
}

export async function selfTest(input: {
  readonly transport: Pick<Transport, 'probe' | 'handshake'>;
  readonly providerHost: string;
  readonly gateway: string | null;
  /** What the deployment names: the server's own addresses and the database. */
  readonly mustNotReach: readonly ProbeTarget[];
  /** A test stack has no server firewall: only the provider is tried (config.ts). */
  readonly fixtureMode: boolean;
}): Promise<SelfTestResult> {
  const { transport } = input;
  const checks: Promise<ProbeLabel | null>[] = [
    transport
      .handshake(input.providerHost)
      .then((failure) => (failure === null ? null : 'provider')),
  ];
  if (!input.fixtureMode) {
    const silent = (label: ProbeLabel, target: ProbeTarget | null): Promise<ProbeLabel | null> =>
      target === null
        ? Promise.resolve(label)
        : transport.probe(target).then((outcome) => (outcome === 'silent' ? null : label));
    checks.push(
      silent(
        'gateway',
        input.gateway === null ? null : { host: input.gateway, port: GATEWAY_PORT },
      ),
      silent('metadata', METADATA),
      ...input.mustNotReach.map((target, index) => silent(`named_${index}`, target)),
    );
  }
  const failed = (await Promise.all(checks)).filter((label) => label !== null);
  return { ok: failed.length === 0, failed };
}
