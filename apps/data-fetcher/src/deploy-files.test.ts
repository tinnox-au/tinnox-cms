// The files that put the data fetcher on a server say the same things as its code (section 5.4
// rules 10, 11 and 14; threats O6, O25 and O27): the same inside ranges, the same provider name,
// the same network, and a mode no settings file can change.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { NODE_OPTIONS } from './config.ts';
import { NOT_PUBLIC } from './public-address.ts';
import { WEATHER_HOST } from './weather-api.ts';

const file = (path: string): string =>
  readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const firewall = file('infra/deploy/data-fetcher/firewall.nft');
const addresses = file('infra/deploy/data-fetcher/addresses.sh');
const unit = file('infra/deploy/data-fetcher/tinnox-data-fetcher.service');
const firewallUnit = file('infra/deploy/data-fetcher/tinnox-data-fetcher-firewall.service');
const main = file('infra/deploy/compose.yml');
const compose = file('infra/deploy/compose.data-fetcher.yml');
/** The data fetcher's block of its compose file: from its name to the next top-level key. */
const fetcher = compose.slice(
  compose.indexOf('\n  data-fetcher:\n'),
  compose.indexOf('\nnetworks:\n'),
);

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

describe('the deploy compose files', () => {
  it('keep the data fetcher out of the file every server reads, in a file of its own', () => {
    expect(main).not.toMatch(/data-fetcher:|outside_data|\bfetch:|172\.30\.8\./);
    expect(compose).toMatch(/^name: tinnox-cms-deploy$/m);
    expect(compose.match(/^ {2}[a-z][a-z_-]*:$/gm)).toEqual([
      '  data-fetcher:',
      '  fetch:',
      '  outside_data:',
    ]);
    // No default: a release that adds this file must say which image and which settings file.
    expect(fetcher).toContain('image: ${DATA_FETCHER_IMAGE:?}');
    expect(fetcher).toMatch(/env_file:\n {6}- \$\{DATA_FETCHER_ENV_FILE:\?\}\n/);
  });

  it('run it hardened, on the network the firewall matches', () => {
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

  it('never let Docker start the data fetcher by itself: a unit of the server does', () => {
    // Not after a crash, not when the daemon starts, not on a data disk moved to a new server.
    expect(fetcher).toContain("\n    restart: 'no'\n");
    expect(compose).not.toMatch(/restart: (unless-stopped|always|on-failure)/);
    expect(fetcher).toContain('\n    container_name: tinnox-cms-data-fetcher\n');
    // The unit: after the firewall, the loaded rules compared first, then that one container.
    expect(unit).toMatch(/^Requires=docker\.service tinnox-data-fetcher-firewall\.service$/m);
    expect(unit).toMatch(/^After=docker\.service tinnox-data-fetcher-firewall\.service$/m);
    expect(unit).toMatch(
      /^ExecStartPre=\/usr\/bin\/bash \/etc\/tinnox\/data-fetcher\/loaded-rules\.sh \/etc\/tinnox\/data-fetcher\/firewall\.nft$/m,
    );
    // The one start, attached, with the container's own output thrown away: the journal gets
    // the comparison's line and Docker's words from the stop commands, nothing a container says.
    expect(unit.match(/^Exec\w+=.*docker start.*$/gm)).toEqual([
      "ExecStart=/usr/bin/bash -c 'exec /usr/bin/docker start --attach tinnox-cms-data-fetcher >/dev/null 2>&1'",
    ]);
    expect(unit).not.toMatch(/^Standard(Output|Error)=/m);
    expect(unit).toMatch(/^TimeoutStopSec=20\nRestart=on-failure\nRestartSec=30$/m);
    // Stopping the unit stops the container, and once more when everything of it has ended.
    expect(unit).toMatch(/^ExecStop=\/usr\/bin\/docker stop --time 5 tinnox-cms-data-fetcher$/m);
    expect(unit).toMatch(
      /^ExecStopPost=-\/usr\/bin\/docker stop --time 5 tinnox-cms-data-fetcher$/m,
    );
    expect(addresses).toContain('readonly UNIT=tinnox-data-fetcher.service\n');
    expect(addresses).toContain('readonly CONTAINER=tinnox-cms-data-fetcher\n');
  });

  it('keep the rules and the data fetcher in step every two minutes, with time limits', () => {
    const job = file('infra/deploy/data-fetcher/tinnox-data-fetcher-addresses.service');
    // Wanted, never required: with the firewall unit failed the job must still run, because it
    // is what loads the rules again or stops the data fetcher.
    expect(job).toMatch(/^Wants=tinnox-data-fetcher-firewall\.service network-online\.target$/m);
    expect(job).toMatch(/^After=tinnox-data-fetcher-firewall\.service network-online\.target$/m);
    expect(job).not.toMatch(/^(Requires|BindsTo|Requisite|PartOf)=/m);
    expect(job).toMatch(/^TimeoutStartSec=90$/m);
    expect(file('infra/deploy/data-fetcher/tinnox-data-fetcher-addresses.timer')).toMatch(
      /^OnUnitActiveSec=2min$/m,
    );
    expect(firewallUnit).toMatch(/^Before=docker\.service network-pre\.target$/m);
    // The lock is root's alone, also one an earlier form left readable by all.
    expect(file('infra/deploy/data-fetcher/loaded-rules.sh')).toMatch(
      /^readonly LOCK=\/run\/tinnox-data-fetcher-rules\.lock\numask 077\nexec 8>"\$LOCK"\nchmod 600 "\$LOCK"\nflock -w 30 8 \|\| \{$/m,
    );
    // The job compares the rules before anything else it does, loads them again when they
    // differ, and stops the data fetcher by its unit and by its name when it cannot.
    const repair = addresses.indexOf('if ! rules_hold; then');
    expect(repair).toBeGreaterThan(0);
    expect(repair).toBeLessThan(addresses.indexOf('resolver_file=/etc/resolv.conf'));
    expect(addresses).toMatch(
      /if ! rules_hold; then\n[^\n]*\n {2}if ! nft -f "\$here\/firewall\.nft" \|\| ! rules_hold; then\n[^\n]*\n {4}systemctl stop "\$UNIT" \|\| true\n {4}! docker_runs \|\| docker stop --time 5 "\$CONTAINER" >\/dev\/null 2>&1 \|\| true\n {4}exit 1\n/,
    );
    // And the data fetcher runs under its unit or not at all, whatever the filling of the sets
    // did. A unit that was disabled while the job started it is stopped again.
    expect(addresses.indexOf('\nfill_sets || filled=no\n')).toBeGreaterThan(repair);
    expect(addresses.indexOf('\nfill_sets || filled=no\n')).toBeLessThan(
      addresses.indexOf('elif ! systemctl is-active --quiet "$UNIT"; then'),
    );
    expect(addresses).toMatch(
      /elif ! systemctl is-active --quiet "\$UNIT"; then\n {2}if systemctl is-enabled --quiet "\$UNIT" 2>\/dev\/null; then\n[^\n]*\n {4}systemctl start "\$UNIT" \|\| true\n[^\n]*\n {4}systemctl is-enabled --quiet "\$UNIT" 2>\/dev\/null \|\| systemctl stop "\$UNIT" \|\| true\n {2}else\n {4}systemctl stop "\$UNIT" \|\| true\n {4}docker stop --time 5 "\$CONTAINER" >\/dev\/null 2>&1 \|\| true\n {2}fi\nfi\n\n\[ "\$filled" = yes \]\n$/,
    );
  });

  it('never start Docker again after a person has stopped it', () => {
    // A start of the unit (it requires Docker) and a "docker stop" (through Docker's socket
    // unit) would both bring Docker back, and with it every container of the CMS.
    expect(addresses).toContain('docker_runs() { systemctl is-active --quiet docker.service; }\n');
    const code = addresses
      .split('\n')
      .filter((line) => !line.trimStart().startsWith('#'))
      .join('\n');
    // Every line that talks to Docker or starts the unit comes after that question.
    const asked = code.indexOf('elif ! docker_runs; then\n  :');
    expect(asked).toBeGreaterThan(0);
    expect(code.indexOf('systemctl start "$UNIT"')).toBeGreaterThan(asked);
    const stops = [...code.matchAll(/^.*docker stop .*$/gm)];
    expect(stops).toHaveLength(2);
    expect(stops[0]?.[0]).toMatch(/^ {4}! docker_runs \|\| docker stop /);
    expect(stops[1]?.index).toBeGreaterThan(asked);
    expect(code.match(/\bdocker (?!stop\b)[a-z]+ /g)).toBeNull();
  });

  it('let nothing of Docker or the CMS depend on the firewall unit', () => {
    // Stopping or restarting the firewall stops the data fetcher and nothing else.
    expect(firewallUnit).not.toMatch(/^(RequiredBy|WantedBy)=.*docker/m);
    const install = file('infra/deploy/data-fetcher/install.sh');
    expect(install).not.toMatch(/^install .*docker\.service\.d/m);
    expect(install).not.toMatch(/systemctl (restart|stop|reload)[^\n]* docker/);
    // An earlier form made Docker require it: that file is taken away, never put there.
    expect(install).toMatch(
      /^rm -f \/etc\/systemd\/system\/docker\.service\.d\/20-tinnox-data-fetcher\.conf$/m,
    );
  });

  it('fix production mode after the settings file, so the file cannot bring fixture mode', () => {
    expect(fetcher).toMatch(/environment:\n(?: {6}#.*\n)* {6}NODE_ENV: production\n/);
    expect(fetcher).toContain(`\n      NODE_OPTIONS: ${NODE_OPTIONS}\n`);
    expect(file('apps/data-fetcher/Dockerfile')).toContain(`NODE_OPTIONS=${NODE_OPTIONS}\n`);
    expect(fetcher).not.toContain('DATA_FETCHER_TEST_FIXTURE');
  });

  it("give it no file of the API's, no database and no other container's network", () => {
    expect(fetcher).not.toMatch(/API_ENV_FILE|DATABASE|media:|jobs:|\bedge\b/);
    expect(fetcher.match(/^ {6}- [a-z_]+:\/\S+$/gm)).toEqual(['      - outside_data:/exchange']);
  });

  it('keep the weather table on a small volume in memory', () => {
    expect(compose).toMatch(
      /\n {2}outside_data:\n {4}driver: local\n {4}driver_opts:\n {6}type: tmpfs\n {6}device: tmpfs\n {6}o: size=1m,uid=10004,gid=10004,mode=0755,noexec,nosuid,nodev\n/,
    );
  });
});
