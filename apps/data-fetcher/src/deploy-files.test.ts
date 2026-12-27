// The files that put the data fetcher on a server say the same things as its code (section 5.4
// rules 10, 11 and 14; threats O6, O25 and O27): the same inside ranges, the same provider name,
// the same network, and a mode no settings file can change.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { NOT_PUBLIC } from './public-address.ts';
import { WEATHER_HOST } from './weather-api.ts';

const file = (path: string): string =>
  readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const firewall = file('infra/deploy/data-fetcher/firewall.nft');
const addresses = file('infra/deploy/data-fetcher/addresses.sh');
const compose = file('infra/deploy/compose.yml');

/** One top-level block of the compose file's `services:`, by its name. */
function service(name: string): string {
  const start = compose.indexOf(`\n  ${name}:\n`);
  expect(start, name).toBeGreaterThan(-1);
  const rest = compose.slice(start + 1);
  const end = rest.slice(1).search(/\n {2}[a-z][a-z-]*:\n|\n[a-z]+:\n/);
  return end === -1 ? rest : rest.slice(0, end + 1);
}

describe('the firewall file', () => {
  it('drops exactly the ranges the data fetcher itself refuses', () => {
    const set = /set inside \{[^}]*elements = \{([^}]*)\}/.exec(firewall)?.[1] ?? '';
    const inFile = set
      .split(',')
      .map((range) => range.trim())
      .filter(Boolean)
      .sort();
    expect(inFile).toEqual(NOT_PUBLIC.map(([network, bits]) => `${network}/${bits}`).sort());
  });

  it('drops inside addresses before it consults the provider set, and ends in a drop', () => {
    const chain = /chain from_fetcher \{([^}]*)\}/.exec(firewall)?.[1] ?? '';
    const rules = chain
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    expect(rules).toEqual([
      'meta nfproto ipv6 drop',
      'ip daddr @resolvers udp dport 53 accept',
      'ip daddr @resolvers tcp dport 53 accept',
      'ip daddr @inside drop',
      'ip daddr @provider tcp dport 443 accept',
      'drop',
    ]);
  });

  it('judges both paths: what the server forwards and what is addressed to the server', () => {
    expect(firewall).toMatch(
      /hook forward priority -10; policy accept;\s+iifname "br-tnx-fetch" jump from_fetcher\s+ip saddr 172\.30\.8\.0\/29 jump from_fetcher/,
    );
    expect(firewall).toMatch(
      /hook input priority -10; policy accept;\s+iifname "br-tnx-fetch" drop\s+ip saddr 172\.30\.8\.0\/29 drop/,
    );
  });

  it('is filled for the one name the code asks', () => {
    expect(addresses).toContain(`readonly PROVIDER=${WEATHER_HOST}\n`);
  });
});

describe('the deploy compose file', () => {
  const fetcher = service('data-fetcher');

  it('runs the data fetcher only with the weather profile, hardened, on the network the firewall matches', () => {
    expect(fetcher).toMatch(/\n {4}profiles:\n {6}- weather\n/);
    for (const line of [
      'read_only: true',
      "user: '10004:10004'",
      'no-new-privileges:true',
      'mem_limit: 128m',
      'memswap_limit: 128m',
      'pids_limit: 64',
    ]) {
      expect(fetcher, line).toContain(line);
    }
    expect(fetcher).toMatch(/cap_drop:\n {6}- ALL\n/);
    expect(fetcher).not.toMatch(/cap_add|privileged|network_mode|ports:/);
    expect(fetcher).toMatch(/networks:\n {6}fetch:\n {8}ipv4_address: 172\.30\.8\.2\n/);
    expect(compose).toMatch(
      /\n {2}fetch:\n {4}enable_ipv6: false\n {4}driver_opts:\n {6}com\.docker\.network\.bridge\.name: br-tnx-fetch\n {4}ipam:\n {6}config:\n {8}- subnet: 172\.30\.8\.0\/29\n {10}gateway: 172\.30\.8\.1\n/,
    );
  });

  it('fixes production mode after the settings file, so the file cannot bring fixture mode', () => {
    expect(fetcher).toMatch(/environment:\n(?: {6}#.*\n)* {6}NODE_ENV: production\n/);
    expect(fetcher).not.toContain('DATA_FETCHER_TEST_FIXTURE');
  });

  it("gives it no file of the API's, no database and no other container's network", () => {
    expect(fetcher).not.toMatch(/API_ENV_FILE|DATABASE|media:|jobs:|\bedge\b/);
    expect(fetcher).toMatch(
      /env_file:\n {6}- \$\{DATA_FETCHER_ENV_FILE:-\/etc\/tinnox\/data-fetcher\.env\}\n/,
    );
    for (const other of ['edge', 'api', 'media-worker']) {
      expect(service(other), other).not.toMatch(/\bfetch:|outside_data/);
    }
  });

  it('keeps the weather table on a small volume in memory', () => {
    expect(compose).toMatch(
      /\n {2}outside_data:\n {4}driver: local\n {4}driver_opts:\n {6}type: tmpfs\n {6}device: tmpfs\n {6}o: size=1m,uid=10004,gid=10004,mode=0755,noexec,nosuid,nodev\n/,
    );
  });
});
