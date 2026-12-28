// The self-test (section 5.4 rule 13; threat O6, residual R-b): only silence passes.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  closedPort,
  makeCertificate,
  startProvider,
  type Certificate,
  type Provider,
} from './fixtures.test-support.ts';
import { gatewayOf, selfTest } from './self-test.ts';
import {
  createTransport,
  type ProbeOutcome,
  type ProbeTarget,
  type Transport,
} from './transport.ts';

const HOST = 'weather.test';
let certificate: Certificate;
beforeAll(() => {
  certificate = makeCertificate(HOST);
});
const open: Provider[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((it) => it.close()));
});

/** A transport whose probes answer as the test says, by port. */
function stub(
  outcomes: Record<number, ProbeOutcome>,
  provider: ReturnType<Transport['handshake']> = Promise.resolve(null),
): {
  transport: Pick<Transport, 'probe' | 'handshake'>;
  probed: ProbeTarget[];
  handshakes: string[];
} {
  const probed: ProbeTarget[] = [];
  const handshakes: string[] = [];
  return {
    probed,
    handshakes,
    transport: {
      probe: (target) => {
        probed.push(target);
        return Promise.resolve(outcomes[target.port] ?? 'silent');
      },
      handshake: (host) => {
        handshakes.push(host);
        return provider;
      },
    },
  };
}
const named: ProbeTarget[] = [
  { host: '10.20.1.7', port: 8443 },
  { host: 'db.example', port: 5432 },
];
const input = {
  providerHost: HOST,
  gateway: '172.30.8.1',
  mustNotReach: named,
  fixtureMode: false,
};

describe('the self-test', () => {
  it('passes when every place it must not reach is silent and the provider answers', async () => {
    const { transport, probed, handshakes } = stub({});
    expect(await selfTest({ ...input, transport })).toEqual({ ok: true, failed: [], answered: [] });
    expect(probed).toEqual([
      { host: '172.30.8.1', port: 443 },
      // A port Docker publishes for nobody: addressed to the server itself, whatever Docker
      // does with the published one.
      { host: '172.30.8.1', port: 1 },
      { host: '169.254.169.254', port: 80 },
      ...named,
    ]);
    expect(handshakes).toEqual([HOST]);
  });

  it('fails, and says which place answered: the firewall does not hold', async () => {
    expect(await selfTest({ ...input, transport: stub({ 5432: 'answered' }).transport })).toEqual({
      ok: false,
      failed: ['named_1'],
      answered: ['named_1'],
    });
    const all = stub({
      443: 'answered',
      1: 'answered',
      80: 'answered',
      8443: 'answered',
      5432: 'answered',
    });
    const result = await selfTest({ ...input, transport: all.transport });
    expect(result.failed).toEqual([
      'gateway',
      'gateway_unpublished',
      'metadata',
      'named_0',
      'named_1',
    ]);
    // The published port silent and the unpublished one refused: only the path to the server
    // itself is open, and that alone fails the test.
    const input_only = await selfTest({ ...input, transport: stub({ 1: 'answered' }).transport });
    expect(input_only).toEqual({
      ok: false,
      failed: ['gateway_unpublished'],
      answered: ['gateway_unpublished'],
    });
    expect(result.answered).toEqual(result.failed);
  });

  it('fails without an answer when a name gives no address: nothing was proved either way', async () => {
    expect(await selfTest({ ...input, transport: stub({ 5432: 'unresolved' }).transport })).toEqual(
      {
        ok: false,
        failed: ['named_1'],
        answered: [],
      },
    );
  });

  it('fails when the provider cannot be reached: a dead network is not a tight one', async () => {
    const dead = stub({}, Promise.resolve('not_reachable'));
    expect(await selfTest({ ...input, transport: dead.transport })).toEqual({
      ok: false,
      failed: ['provider'],
      answered: [],
    });
  });

  it('fails when it cannot tell its own gateway', async () => {
    const result = await selfTest({ ...input, gateway: null, transport: stub({}).transport });
    expect(result).toEqual({ ok: false, failed: ['gateway', 'gateway_unpublished'], answered: [] });
  });

  it('with the real transport: a listening port and a closed port both answer', async () => {
    const server = await startProvider(certificate, (_req, res) => res.end());
    open.push(server);
    const transport = createTransport({ limits: { probeMs: 300, connectMs: 300 } });
    const result = await selfTest({
      transport: {
        probe: (target) => transport.probe(target),
        handshake: () => Promise.resolve(null),
      },
      providerHost: HOST,
      // Loopback stands in for the named places; the gateway and the metadata address are not
      // probed for real from a test machine.
      gateway: null,
      mustNotReach: [
        { host: '127.0.0.1', port: server.port },
        { host: '127.0.0.1', port: await closedPort() },
      ],
      fixtureMode: false,
    });
    expect(result.answered).toContain('named_0');
    expect(result.answered).toContain('named_1');
  });

  it('in fixture mode tries the provider only, and still fails without it', async () => {
    const quiet = stub({ 5432: 'answered' });
    expect(await selfTest({ ...input, fixtureMode: true, transport: quiet.transport })).toEqual({
      ok: true,
      failed: [],
      answered: [],
    });
    expect(quiet.probed).toEqual([]);
    const dead = stub({}, Promise.resolve('not_reachable'));
    expect((await selfTest({ ...input, fixtureMode: true, transport: dead.transport })).ok).toBe(
      false,
    );
  });
});

describe('the gateway', () => {
  const v4 = (address: string, netmask: string, internal = false) =>
    ({ family: 'IPv4', address, netmask, internal }) as const;
  it('is the first address of the first network that is not loopback', () => {
    expect(
      gatewayOf({
        lo: [v4('127.0.0.1', '255.0.0.0', true)],
        eth0: [v4('172.30.8.2', '255.255.255.248')],
      }),
    ).toBe('172.30.8.1');
    expect(gatewayOf({ eth0: [v4('192.168.65.3', '255.255.255.0')] })).toBe('192.168.65.1');
    expect(gatewayOf({ eth0: [v4('10.1.130.77', '255.255.128.0')] })).toBe('10.1.128.1');
  });
  it('is unknown with no network, or with IPv6 only', () => {
    expect(gatewayOf({ lo: [v4('127.0.0.1', '255.0.0.0', true)] })).toBeNull();
    expect(gatewayOf({})).toBeNull();
    expect(
      gatewayOf({
        eth0: [
          { family: 'IPv6', address: 'fe80::1', netmask: 'ffff:ffff:ffff:ffff::', internal: false },
        ],
      }),
    ).toBeNull();
  });
});
