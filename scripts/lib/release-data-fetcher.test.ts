// What a release does about the data fetcher (CMS-3; docs/portal-v2/stage-c-outside-data-apps.md
// sections 5.4 and 6; threats O6, O21 and O27): each function of infra/deploy/release.sh is run as
// it stands, with stand-ins for the server's commands.
import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const RELEASE = readFileSync(new URL('../../infra/deploy/release.sh', import.meta.url), 'utf8');

/** The text of one of release.sh's own functions. */
function functionOf(name: string): string {
  const body = new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?^\\}\\n`, 'm').exec(RELEASE)?.[0];
  if (body === undefined) throw new Error(`release.sh has no ${name}`);
  return body;
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'release-data-fetcher-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const KEY = 'RELEASEtestKEY0123456789';
const API_ENV = `NODE_ENV=production\nDATABASE_URL=postgres://tinnox_app:S3cret@db-1.abc.ap-southeast-2.rds.amazonaws.com:5432/tinnox?sslmode=verify-full\n`;

/** Runs `names` of release.sh after `stubs`, then `call`. */
function run(names: string[], stubs: string, call: string, apiEnv = API_ENV, environment = 'test') {
  writeFileSync(join(dir, 'api.env'), apiEnv);
  const script = `set -Eeuo pipefail
log() { echo "log: $1"; }
fail() { echo "fail: $1"; exit 1; }
WEATHER=off
DATA_FETCHER_UNIT=tinnox-data-fetcher.service
DATA_FETCHER_CONTAINER=tinnox-cms-data-fetcher
timeout() { shift 3; "$@"; }
WEATHER_ENVIRONMENTS=' test '
TINNOX_ENV=${environment}
${stubs}
${names.map(functionOf).join('')}${call}
`;
  const done = spawnSync('bash', ['-c', script], {
    encoding: 'utf8',
    env: {
      PATH: process.env['PATH'],
      PARAMETERS: '/tinnox-cms/test',
      SETTINGS_DIR: dir,
      RUN_DIR: dir,
      API_ENV_FILE: join(dir, 'api.env'),
      DATA_FETCHER_ENV_FILE: join(dir, 'data-fetcher.env'),
      FIREWALL_DIR: join(dir, 'installed'),
      SYSTEMD_DIR: join(dir, 'installed'),
      here: join(dir, 'release'),
      PROJECT: 'tinnox-cms-deploy',
    },
  });
  return { status: done.status, said: done.stdout.trim(), err: done.stderr };
}

describe('the weather switch', () => {
  const check = (lines: string, environment = 'test') =>
    run(
      ['check_weather_switch'],
      '',
      'check_weather_switch; echo "WEATHER=$WEATHER"',
      lines,
      environment,
    );

  it('is off unless the setting is exactly true: a missing switch means off', () => {
    expect(check('NODE_ENV=production\n').said).toContain('WEATHER=off');
    expect(check('WEATHER_APP_ENABLED=false\n').said).toContain('WEATHER=off');
    expect(check('WEATHER_APP_ENABLED=true\n').said).toContain('WEATHER=on');
  });

  it.each(['True', '1', 'on', 'yes'])('refuses WEATHER_APP_ENABLED=%s by name', (value) => {
    expect(check(`WEATHER_APP_ENABLED=${value}\n`)).toMatchObject({
      status: 1,
      said: 'fail: parameter /tinnox-cms/test/api/WEATHER_APP_ENABLED must be true or false',
    });
  });

  it.each(['prod', 'production', 'staging', 'test2', 'tes'])(
    'refuses to switch weather on in the environment "%s", and says why',
    (environment) => {
      const done = check('WEATHER_APP_ENABLED=true\n', environment);
      expect(done.status).toBe(1);
      expect(done.said).toContain('weather may be switched on only in the test environment');
      expect(done.said).toContain('Michael has seen the result (DEC-57)');
      // Off is fine everywhere.
      expect(check('WEATHER_APP_ENABLED=false\n', environment).said).toContain('WEATHER=off');
    },
  );

  it('names the test environment alone in the script itself', () => {
    expect(RELEASE).toContain("readonly WEATHER_ENVIRONMENTS=' test '\n");
  });
});

describe("the data fetcher's settings file", () => {
  const parameters = (pairs: Record<string, string>): string =>
    `aws() { printf '${Object.entries(pairs)
      .map(([name, value]) => `/tinnox-cms/test/data-fetcher/${name}\\t${value}\\n`)
      .join('')}'; }
ip() { echo '1.1.1.1 via 10.20.1.1 dev ens5 src 10.20.1.7 uid 0'; }`;
  const write = (pairs: Record<string, string>, weather = 'on', apiEnv = API_ENV) =>
    run(
      ['write_data_fetcher_settings'],
      parameters(pairs),
      `WEATHER=${weather}; write_data_fetcher_settings`,
      apiEnv,
    );
  const file = (): string => readFileSync(join(dir, 'data-fetcher.env'), 'utf8');

  it('holds the key and what the self-test must find unreachable, and nothing of the API', () => {
    const done = write({ WEATHER_API_KEY: KEY });
    expect(done).toMatchObject({ status: 0, said: 'log: wrote the settings for the data fetcher' });
    expect(file()).toBe(
      `WEATHER_API_KEY=${KEY}\nDATA_FETCHER_MUST_NOT_REACH=10.20.1.7:443,db-1.abc.ap-southeast-2.rds.amazonaws.com:5432\n`,
    );
    expect(file()).not.toMatch(/S3cret|tinnox_app|DATABASE_URL|sslmode/);
    expect(done.said + done.err).not.toContain(KEY);
    // Readable by root alone, and nothing of it in the API's file.
    expect(statSync(join(dir, 'data-fetcher.env')).mode & 0o777).toBe(0o600);
    expect(readFileSync(join(dir, 'api.env'), 'utf8')).not.toContain(KEY);
  });

  it('takes the default port for a database address without one', () => {
    write(
      { WEATHER_API_KEY: KEY },
      'on',
      'DATABASE_URL=postgresql://u:p@db.example.internal/tinnox\n',
    );
    expect(file()).toContain(
      'DATA_FETCHER_MUST_NOT_REACH=10.20.1.7:443,db.example.internal:5432\n',
    );
  });

  it('refuses the test-only setting, by name, and writes no file', () => {
    const done = write({
      WEATHER_API_KEY: KEY,
      DATA_FETCHER_TEST_FIXTURE: 'weather.test,10.0.0.9,8443,/x.pem',
    });
    expect(done.status).toBe(1);
    expect(done.said).toBe(
      'fail: parameter /tinnox-cms/test/data-fetcher/DATA_FETCHER_TEST_FIXTURE is set: it is for a test stack only, never for a deployment',
    );
    expect(existsSync(join(dir, 'data-fetcher.env'))).toBe(false);
  });

  it.each([
    'NODE_TLS_REJECT_UNAUTHORIZED',
    'NODE_EXTRA_CA_CERTS',
    'NODE_OPTIONS',
    'NODE_ENV',
    'HTTPS_PROXY',
    'DATA_FETCHER_MUST_NOT_REACH',
  ])('refuses any other parameter (%s): one stray line must not change how it connects', (name) => {
    const done = write({ WEATHER_API_KEY: KEY, [name]: '0' });
    expect(done.status).toBe(1);
    expect(done.said).toContain(`data-fetcher/${name}: the data fetcher takes one parameter`);
    expect(existsSync(join(dir, 'data-fetcher.env'))).toBe(false);
  });

  it('prints nothing of a value that has more than one line', () => {
    const done = run(
      ['write_data_fetcher_settings'],
      `aws() { printf '/tinnox-cms/test/data-fetcher/WEATHER_API_KEY\\tFIRSThalf0123\\nSECONDsecretHALF\\n'; }`,
      'WEATHER=on; write_data_fetcher_settings',
    );
    expect(done.status).toBe(1);
    expect(done.said).toBe(
      'fail: a parameter under /tinnox-cms/test/data-fetcher/ has a value of more than one line',
    );
    expect(done.said + done.err).not.toMatch(/SECOND|FIRST/);
    expect(existsSync(join(dir, 'data-fetcher.env'))).toBe(false);
  });

  it('refuses a missing key, and an odd one without showing it', () => {
    expect(write({}).said).toBe(
      'fail: parameter /tinnox-cms/test/data-fetcher/WEATHER_API_KEY is missing',
    );
    const odd = write({ WEATHER_API_KEY: 'abc$(id)&x=1' });
    expect(odd.status).toBe(1);
    expect(odd.said).toContain('is not a key of letters and digits');
    expect(odd.said).not.toContain('$(id)');
  });

  it('refuses to go on when it cannot tell the database or its own address', () => {
    expect(write({ WEATHER_API_KEY: KEY }, 'on', 'NODE_ENV=production\n').said).toBe(
      'fail: could not read the database host from the API settings',
    );
    const lost = run(
      ['write_data_fetcher_settings'],
      `aws() { printf '/tinnox-cms/test/data-fetcher/WEATHER_API_KEY\\t${KEY}\\n'; }\nip() { echo 'RTNETLINK answers: Network is unreachable'; }`,
      'WEATHER=on; write_data_fetcher_settings',
    );
    expect(lost.said).toBe("fail: could not tell the server's own address");
  });

  it('leaves no half-written file with the key when the write fails', () => {
    const done = run(
      ['write_data_fetcher_settings'],
      `${parameters({ WEATHER_API_KEY: KEY })}\nmv() { return 1; }`,
      'WEATHER=on; write_data_fetcher_settings',
    );
    expect(done).toMatchObject({
      status: 1,
      said: "fail: could not write the data fetcher's settings file",
    });
    expect(readdirSync(dir).filter((name) => name.startsWith('data-fetcher.env'))).toEqual([]);
  });

  it('removes the file, and asks Parameter Store nothing, when weather is off', () => {
    writeFileSync(join(dir, 'data-fetcher.env.Ab12Cd'), `WEATHER_API_KEY=${KEY}\n`);
    writeFileSync(join(dir, 'data-fetcher.env'), `WEATHER_API_KEY=${KEY}\n`);
    const done = run(
      ['write_data_fetcher_settings'],
      'aws() { echo "fail: asked"; exit 1; }',
      'WEATHER=off; write_data_fetcher_settings',
    );
    expect(done).toMatchObject({ status: 0, said: '' });
    expect(readdirSync(dir).filter((name) => name.startsWith('data-fetcher.env'))).toEqual([]);
  });
});

const UNITS = [
  'tinnox-data-fetcher-firewall.service',
  'tinnox-data-fetcher-addresses.service',
  'tinnox-data-fetcher-addresses.timer',
  // The unit that starts the data fetcher's container: the only thing that does.
  'tinnox-data-fetcher.service',
];
const FILES = ['firewall.nft', 'addresses.sh', 'loaded-rules.sh'];

describe('the firewall check, before anything stops', () => {
  /** A server on which install.sh was run with this release's files, unless `changed` says not. */
  function server(
    changed: { active?: boolean; timer?: boolean; loaded?: boolean; flush?: boolean } = {},
  ): string {
    for (const where of ['release/data-fetcher', 'installed']) {
      mkdirSync(join(dir, where), { recursive: true });
    }
    for (const name of FILES) {
      writeFileSync(join(dir, 'release/data-fetcher', name), `this release's ${name}\n`);
      writeFileSync(join(dir, 'installed', name), `this release's ${name}\n`, { mode: 0o755 });
    }
    // The comparison of the kernel's rules with the release's file, stood in for: the release
    // runs its own copy.
    writeFileSync(
      join(dir, 'release/data-fetcher/loaded-rules.sh'),
      `[ "$1" = "${join(dir, 'release/data-fetcher/firewall.nft')}" ] || exit 9\n${changed.loaded === false ? "echo 'the rules loaded on this server are not those of the file'; exit 1" : 'exit 0'}\n`,
    );
    writeFileSync(
      join(dir, 'installed/loaded-rules.sh'),
      readFileSync(join(dir, 'release/data-fetcher/loaded-rules.sh')),
    );
    for (const unit of UNITS) {
      writeFileSync(join(dir, 'release/data-fetcher', unit), `this release's ${unit}\n`);
      writeFileSync(join(dir, 'installed', unit), `this release's ${unit}\n`);
    }
    return `systemctl() {
  case "$3" in
    tinnox-data-fetcher-firewall.service) ${changed.active === false ? 'return 3' : 'return 0'} ;;
    tinnox-data-fetcher-addresses.timer) ${changed.timer === false ? 'return 3' : 'return 0'} ;;
    *) echo "fail: asked about $3"; exit 1 ;;
  esac
}
nft() { echo "$*" >> "$SETTINGS_DIR/nft.calls"; ${changed.flush === false ? 'return 1' : 'return 0'}; }`;
  }
  const check = (stubs: string, weather = 'on') =>
    run(['check_data_fetcher_firewall'], stubs, `WEATHER=${weather}; check_data_fetcher_firewall`);

  it('does nothing when weather is off', () => {
    expect(check('systemctl() { echo "fail: asked"; exit 1; }', 'off')).toMatchObject({
      status: 0,
      said: '',
    });
  });

  it('refuses a server on which the unit is not active', () => {
    const done = check(server({ active: false }));
    expect(done.status).toBe(1);
    expect(done.said).toContain('the firewall around the data fetcher is not active');
    expect(done.said).toContain('data-fetcher/install.sh');
  });

  it('refuses a server on which the timer that keeps the address sets is not active', () => {
    const done = check(server({ timer: false }));
    expect(done.status).toBe(1);
    expect(done.said).toContain(
      "the timer that keeps the data fetcher's firewall addresses is not active",
    );
  });

  it.each(FILES)("refuses a server whose %s is not this release's", (name) => {
    const stubs = server();
    writeFileSync(join(dir, 'installed', name), 'an older release\n', { mode: 0o755 });
    const done = check(stubs);
    expect(done.status).toBe(1);
    expect(done.said).toContain(`the server's ${name} for the data fetcher is not this release's`);
  });

  it('refuses a server whose unit is active and whose files are right, but whose loaded rules are not', () => {
    const done = check(server({ loaded: false }));
    expect(done.status).toBe(1);
    expect(done.said).toContain(
      "the firewall rules loaded on this server are not this release's (the rules loaded on this server are not those of the file)",
    );
  });

  it.each(UNITS)("refuses a server whose unit %s is not this release's", (unit) => {
    const stubs = server();
    writeFileSync(join(dir, 'installed', unit), 'an older release\n');
    const done = check(stubs);
    expect(done.status).toBe(1);
    expect(done.said).toContain(`the server's unit ${unit} is not this release's`);
  });

  it("empties the set of the provider's addresses before it is filled anew, and fails if it cannot", () => {
    expect(check(server()).status).toBe(0);
    expect(readFileSync(join(dir, 'nft.calls'), 'utf8')).toBe(
      'flush set inet tinnox_data_fetcher provider\n',
    );
    const done = check(server({ flush: false }));
    expect(done.status).toBe(1);
    expect(done.said).toContain(
      "the firewall's set of the provider's addresses could not be emptied",
    );
  });

  it('goes on when everything is in place, and warns when the address sets cannot be filled', () => {
    const stubs = server();
    // The installed addresses.sh is not a script here, so running it fails: the warning path.
    const warned = check(stubs);
    expect(warned.status).toBe(0);
    expect(warned.said).toContain('WARNING: the firewall is loaded, but the addresses');
    writeFileSync(join(dir, 'installed/addresses.sh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    writeFileSync(join(dir, 'release/data-fetcher/addresses.sh'), '#!/bin/sh\nexit 0\n');
    expect(check(stubs).said).toBe(
      "log: the firewall around the data fetcher is loaded and is this release's",
    );
  });
});

/**
 * Stand-ins for docker and systemctl that keep two facts in files: whether the data fetcher's
 * container exists (`made`), and whether it runs (`running`). Docker makes and removes it and
 * never starts it; only `systemctl enable --now` of its unit starts it, as on a server. A
 * running container says it is healthy, unless `health` says otherwise.
 */
const server = (
  options: {
    make?: string;
    selfTest?: string;
    config?: string;
    pull?: string;
    unit?: string;
    disable?: string;
    health?: string;
    state?: string;
  } = {},
): string => `docker() {
  echo "docker $*" >> "$SETTINGS_DIR/calls"
  case "$1" in
    ps) [ ! -e "$SETTINGS_DIR/made" ] || echo abc123 ;;
    rm) rm -f "$SETTINGS_DIR/made" "$SETTINGS_DIR/running" ;;
    pull) ${options.pull ?? 'true'} ;;
    inspect) ${options.health ?? '[ -e "$SETTINGS_DIR/running" ] && echo healthy || echo'} ;;
    compose)
      case "$*" in
        *' config '*) ${options.config ?? 'true'} ;;
        *' run '*) ${options.selfTest ?? 'true'} ;;
        *' up --no-start '*) ${options.make ?? ': > "$SETTINGS_DIR/made"'} ;;
        *) echo "fail: an unexpected compose call: $*"; exit 1 ;;
      esac
      ;;
  esac
}
systemctl() {
  echo "systemctl $*" >> "$SETTINGS_DIR/calls"
  case "$1 $2" in
    'enable --now') ${options.unit ?? '[ -e "$SETTINGS_DIR/made" ] && : > "$SETTINGS_DIR/running"'} ;;
    'disable --now') ${options.disable ?? 'rm -f "$SETTINGS_DIR/running"'} ;;
    'show --property') ${options.state ?? '[ -e "$SETTINGS_DIR/running" ] && echo active || echo inactive'} ;;
  esac
}
sleep() { :; }`;
const FUNCTIONS = [
  'container_of',
  'remove_data_fetcher',
  'data_fetcher_compose',
  'create_data_fetcher',
  'prove_and_start_data_fetcher',
];
const calls = (): string =>
  existsSync(join(dir, 'calls')) ? readFileSync(join(dir, 'calls'), 'utf8') : '';
const made = (): boolean => existsSync(join(dir, 'made'));
const running = (): boolean => existsSync(join(dir, 'running'));
/** A data fetcher an earlier release left, made and running. */
const leftover = (): void => {
  writeFileSync(join(dir, 'made'), '');
  writeFileSync(join(dir, 'running'), '');
};

describe('what is refused before anything stops', () => {
  const prepare = (weather: string, options: Parameters<typeof server>[0] = {}) =>
    run(
      ['prepare_data_fetcher'],
      `DATA_FETCHER_IMAGE=registry/tinnox-cms/data-fetcher:abc\n${server(options)}`,
      `WEATHER=${weather}; prepare_data_fetcher`,
    );

  it('pulls the image and has Compose read both files, with weather on only', () => {
    expect(prepare('off')).toMatchObject({ status: 0, said: '' });
    expect(calls()).toBe('');
    expect(prepare('on')).toMatchObject({ status: 0, said: 'log: pulled the data fetcher image' });
    expect(calls()).toContain('docker pull --quiet registry/tinnox-cms/data-fetcher:abc\n');
    expect(calls()).toMatch(
      /docker compose --project-name tinnox-cms-deploy --file \S+\/compose\.yml --file \S+\/compose\.data-fetcher\.yml config --quiet\n/,
    );
  });

  it('fails when the image cannot be pulled or Compose does not take the file', () => {
    expect(prepare('on', { pull: 'return 1' }).status).not.toBe(0);
    expect(prepare('on', { config: 'return 1' }).said).toContain(
      "Compose does not take the data fetcher's file",
    );
  });

  it('comes before the API is stopped, with the switch, the firewall and the settings', () => {
    const stop = RELEASE.lastIndexOf('\nstop_api\n');
    for (const call of [
      'check_weather_switch',
      'remove_data_fetcher',
      'check_data_fetcher_firewall',
      'write_data_fetcher_settings',
      'prepare_data_fetcher',
    ]) {
      const at = RELEASE.lastIndexOf(`\n${call}\n`);
      expect(at, call).toBeGreaterThan(0);
      expect(at, call).toBeLessThan(stop);
    }
  });
});

describe('taking the data fetcher away', () => {
  const remove = (stubs = server()) =>
    run(['container_of', 'remove_data_fetcher'], stubs, 'remove_data_fetcher');

  it('disables and stops its unit, then removes its container by its name in the project', () => {
    leftover();
    expect(remove()).toMatchObject({ status: 0, said: 'log: removed the data fetcher container' });
    expect(made() || running()).toBe(false);
    expect(calls()).toBe(
      [
        'systemctl disable --now tinnox-data-fetcher.service',
        'systemctl show --property ActiveState --value tinnox-data-fetcher.service',
        'docker ps -aq --filter label=com.docker.compose.project=tinnox-cms-deploy --filter label=com.docker.compose.service=data-fetcher',
        'docker rm --force abc123',
        'docker ps -aq --filter label=com.docker.compose.project=tinnox-cms-deploy --filter label=com.docker.compose.service=data-fetcher',
        '',
      ].join('\n'),
    );
  });

  it('fails, and removes nothing, when the unit cannot be stopped: it would start the next container unproved', () => {
    leftover();
    const done = remove(server({ disable: 'return 1' }));
    expect(done).toMatchObject({
      status: 1,
      said: "fail: the data fetcher's unit could not be stopped",
    });
    expect(calls()).not.toMatch(/^docker rm/m);
  });

  it.each(['activating', 'deactivating', 'active', 'reloading', 'maintenance'])(
    'fails when the unit says "%s" after the disable: on its way up it would start the next container',
    (state) => {
      leftover();
      const done = remove(server({ state: `echo ${state}` }));
      expect(done).toMatchObject({
        status: 1,
        said: "fail: the data fetcher's unit could not be stopped",
      });
      expect(calls()).not.toMatch(/^docker rm/m);
    },
  );

  it.each(['echo inactive', 'echo failed', 'return 1', 'return 127'])(
    'goes on when the unit is at rest, or the server has no such unit or no systemd (%s)',
    (state) => {
      leftover();
      expect(remove(server({ state }))).toMatchObject({
        status: 0,
        said: 'log: removed the data fetcher container',
      });
    },
  );

  it('does nothing more than look on a server that has none', () => {
    expect(remove()).toMatchObject({ status: 0, said: '' });
    expect(calls()).not.toMatch(/^docker rm/m);
  });

  it('fails if a container cannot be removed, or Docker cannot say whether one is there', () => {
    leftover();
    const stuck = server().replace(
      'rm) rm -f "$SETTINGS_DIR/made" "$SETTINGS_DIR/running" ;;',
      'rm) return 1 ;;',
    );
    expect(remove(stuck)).toMatchObject({
      status: 1,
      said: 'fail: a data fetcher container could not be removed',
    });
    const mute = server().replace(
      'ps) [ ! -e "$SETTINGS_DIR/made" ] || echo abc123 ;;',
      'ps) return 1 ;;',
    );
    expect(remove(mute).said).toContain('Docker could not list the data fetcher container');
  });
});

describe('the data fetcher at the end of a release', () => {
  const line = (rest: string): string =>
    `echo '{"time":"2026-12-27T04:00:00.000Z","event":"self_test",${rest}}'`;
  const PASSED = line('"code":"ok"');
  const end = (weather: string, options: Parameters<typeof server>[0] = {}) =>
    run(
      FUNCTIONS,
      server(options),
      `WEATHER=${weather}; create_data_fetcher; prove_and_start_data_fetcher`,
    );
  const selfTests = (): number => (calls().match(/^docker compose .* run --rm /gm) ?? []).length;

  it('with weather off, removes what an earlier release left and makes nothing', () => {
    leftover();
    expect(end('off')).toMatchObject({
      status: 0,
      said: 'log: removed the data fetcher container',
    });
    expect(made() || running()).toBe(false);
    expect(calls()).not.toMatch(/^docker compose|enable --now/m);
  });

  it('with weather on: made, proved in a one-off container, and only then started by the unit', () => {
    leftover();
    const done = end('on', { selfTest: PASSED });
    expect(done.status).toBe(0);
    expect(done.said).toBe(
      [
        'log: removed the data fetcher container',
        'log: made the data fetcher container: it is not started yet',
        "log: the data fetcher's self-test passed (attempt 1)",
        'log: started the data fetcher: it is healthy',
      ].join('\n'),
    );
    expect(running()).toBe(true);
    const order = calls()
      .split('\n')
      .filter((call) => /up --no-start|run --rm|enable --now/.test(call));
    expect(order).toHaveLength(3);
    expect(order[0]).toMatch(/compose\.data-fetcher\.yml up --no-start --no-deps data-fetcher$/);
    expect(order[1]).toMatch(
      /compose\.data-fetcher\.yml run --rm --no-deps -T data-fetcher --self-test$/,
    );
    expect(order[2]).toBe('systemctl enable --now tinnox-data-fetcher.service');
    // Docker itself starts nothing: no `up` without --no-start, no `docker start`.
    expect(calls()).not.toMatch(/^docker (start|run) |up --detach/m);
  });

  it.each([
    '"code":"failed","failed":["named_1"],"answered":["named_1"]',
    '"code":"failed","failed":["provider","gateway"],"answered":["gateway"]',
    '"code":"failed","failed":["gateway_unpublished"],"answered":["gateway_unpublished"]',
  ])(
    'never starts it when a place that must be silent answers, and removes it at once (%s)',
    (rest) => {
      const done = end('on', { selfTest: line(rest) });
      expect(done.status).toBe(1);
      expect(made() || running()).toBe(false);
      expect(calls()).not.toContain('enable --now');
      expect(selfTests()).toBe(1);
      // The finding is said first, so it is in the log even if the removal fails.
      expect(done.said).toMatch(
        /log: the data fetcher reached a place it must not reach: its firewall does not hold: \{.*\}\nlog: removed the data fetcher container\nfail: the firewall around the data fetcher does not hold\. The data fetcher was not started and is removed; the rest of the release is live$/,
      );
    },
  );

  it.each([
    '"code":"failed","failed":["provider"]',
    '"code":"failed","failed":["provider","named_1"]',
  ])(
    'tries three times, never starts it and removes it, when something cannot be proved (%s)',
    (rest) => {
      const done = end('on', { selfTest: line(rest) });
      expect(done.status).toBe(1);
      expect(made() || running()).toBe(false);
      expect(calls()).not.toContain('enable --now');
      expect(selfTests()).toBe(3);
      expect(done.said).toContain('could not prove its network box in three tries: {');
      expect(done.said).toContain(
        "fail: the data fetcher's network box could not be proved. The data fetcher was not started and is removed; the rest of the release is live",
      );
    },
  );

  it('says what stopped the self-test from running, in plain characters only', () => {
    const done = end('on', {
      selfTest: `echo 'Error: a container name "/x" is in use; $(id) \`id\` <b>' >&2; return 1`,
    });
    expect(done.status).toBe(1);
    expect(done.said).toContain(
      "log: the data fetcher's self-test did not run: Error: a container name /x is in use id id b",
    );
    expect(existsSync(join(dir, 'tinnox-data-fetcher-self-test.err'))).toBe(false);
  });

  it.each([124, 137])(
    'says that the self-test was ended by its time limit (timeout answers %i), not that it did not run',
    (status) => {
      const done = end('on', {
        selfTest: `echo ' Container tinnox-cms-deploy-data-fetcher-run-1  Created' >&2; return ${status}`,
      });
      expect(done.status).toBe(1);
      expect(done.said).toContain(
        "log: the data fetcher's self-test did not end within 90 seconds and was ended\n",
      );
      expect(done.said).toContain(
        "fail: the data fetcher's self-test did not end within 90 seconds and was ended. The data fetcher was not started and is removed",
      );
      expect(done.said).not.toMatch(/did not run|Created/);
      expect(made() || running()).toBe(false);
      expect(selfTests()).toBe(1);
      expect(calls()).not.toContain('enable --now');
      expect(existsSync(join(dir, 'tinnox-data-fetcher-self-test.err'))).toBe(false);
    },
  );

  it('still takes a result that was printed, whatever the exit status of the run', () => {
    // An answer from a place that must be silent is never lost to a late time limit.
    const answered = end('on', {
      selfTest: `${line('"code":"failed","failed":["gateway"],"answered":["gateway"]')}; return 124`,
    });
    expect(answered.said).toContain('its firewall does not hold');
    expect(answered.said).not.toContain('did not end within');
  });

  it('gives the self-test a time limit that a stuck one cannot outlast, and no terminal', () => {
    expect(functionOf('prove_and_start_data_fetcher')).toMatch(
      /timeout -k 10 90 docker compose [^|]*run --rm --no-deps -T data-fetcher --self-test <\/dev\/null 2>"\$errors" \| tail -n 1/,
    );
  });

  it('never starts it when the self-test prints nothing or something else', () => {
    for (const selfTest of ['return 1', 'echo crashed']) {
      rmSync(join(dir, 'calls'), { force: true });
      const done = end('on', { selfTest });
      expect(done.status, selfTest).toBe(1);
      expect(made() || running(), selfTest).toBe(false);
      expect(calls(), selfTest).not.toContain('enable --now');
      expect(done.said, selfTest).toContain("the data fetcher's self-test did not run");
    }
  });

  it('starts it after a later try has passed', () => {
    const done = end('on', {
      selfTest: `if [ -e "$SETTINGS_DIR/tried" ]; then ${PASSED}; else : > "$SETTINGS_DIR/tried"; ${line('"code":"failed","failed":["provider"]')}; fi`,
    });
    expect(done.status).toBe(0);
    expect(done.said).toContain("log: the data fetcher's self-test passed (attempt 2)");
    expect(running()).toBe(true);
  });

  it('removes it and fails when it cannot be made, or its unit does not start it', () => {
    const unmade = end('on', { make: 'return 1', selfTest: PASSED });
    expect(unmade.status).toBe(1);
    expect(unmade.said).toContain(
      'fail: the data fetcher could not be made. The rest of the release is live',
    );
    expect(calls()).not.toMatch(/run --rm|enable --now/);

    for (const unit of ['return 1', 'true']) {
      const done = end('on', { selfTest: PASSED, unit });
      expect(done.status, unit).toBe(1);
      expect(made() || running(), unit).toBe(false);
      expect(done.said, unit).toContain(
        'log: the data fetcher was proved, but did not become healthy under its unit (it says: nothing)',
      );
      expect(done.said, unit).toContain('fail: the data fetcher did not start, and is removed');
    }
  });

  it.each(['starting', 'unhealthy'])(
    'removes it and fails when it runs and stays "%s": it could not write its table',
    (health) => {
      const done = end('on', { selfTest: PASSED, health: `echo ${health}` });
      expect(done.status).toBe(1);
      expect(made() || running()).toBe(false);
      expect(done.said).toContain(
        `log: the data fetcher was proved, but did not become healthy under its unit (it says: ${health})`,
      );
      expect(done.said).not.toContain('started the data fetcher');
      // Two minutes of looks, five seconds apart, at the health state and nothing else.
      const looks = calls().match(/^docker inspect .*$/gm) ?? [];
      expect(looks).toHaveLength(24);
      expect(new Set(looks)).toEqual(
        new Set(['docker inspect --format {{.State.Health.Status}} tinnox-cms-data-fetcher']),
      );
    },
  );

  it('waits for a data fetcher that is healthy only after some looks', () => {
    const done = end('on', {
      selfTest: PASSED,
      health: `echo x >> "$SETTINGS_DIR/looks"; [ "$(wc -l < "$SETTINGS_DIR/looks")" -ge 4 ] && echo healthy || echo starting`,
    });
    expect(done.status).toBe(0);
    expect(done.said).toContain('log: started the data fetcher: it is healthy');
    expect(running()).toBe(true);
    expect(calls().match(/^docker inspect /gm)).toHaveLength(4);
  });
});

describe('a release that is ended in the middle', () => {
  /** The two last steps as a script of their own, with release.sh's real functions. */
  function start(selfTest: string) {
    const script = `set -Eeuo pipefail
log() { echo "log: $1"; }
fail() { echo "fail: $1"; exit 1; }
WEATHER=on
DATA_FETCHER_UNIT=tinnox-data-fetcher.service
DATA_FETCHER_CONTAINER=tinnox-cms-data-fetcher
timeout() { shift 3; "$@"; }
${server({ selfTest })}
${FUNCTIONS.map(functionOf).join('')}create_data_fetcher
prove_and_start_data_fetcher
`;
    writeFileSync(join(dir, 'release.sh'), script);
    return spawn('bash', [join(dir, 'release.sh')], {
      env: {
        PATH: process.env['PATH'],
        SETTINGS_DIR: dir,
        RUN_DIR: dir,
        here: join(dir, 'release'),
        PROJECT: 'tinnox-cms-deploy',
      },
      stdio: 'ignore',
    });
  }

  it.each(['SIGTERM', 'SIGHUP', 'SIGKILL'] as const)(
    'by %s during the proof: the container was made and never started, and no unit was enabled',
    async (signal) => {
      // The self-test hangs: the release is ended while it waits for it.
      const child = start(': > "$SETTINGS_DIR/proving"; command sleep 30');
      await expect.poll(() => existsSync(join(dir, 'proving')), { timeout: 10_000 }).toBe(true);
      const ended = new Promise<void>((resolve) => child.on('exit', () => resolve()));
      child.kill(signal);
      await ended;
      expect(made()).toBe(true);
      expect(running()).toBe(false);
      expect(calls()).not.toContain('enable --now');
      // What is left is a container Docker will never start by itself (restart: "no"), and the
      // next release removes it first.
      expect(
        readFileSync(
          new URL('../../infra/deploy/compose.data-fetcher.yml', import.meta.url),
          'utf8',
        ),
      ).toContain("restart: 'no'");
    },
  );
});

describe('the release as a whole', () => {
  it('starts everything else exactly as before, and the data fetcher last, by itself', () => {
    const order = [
      'check_weather_switch\n',
      'check_api_settings\n',
      'check_migrations\n',
      'remove_data_fetcher\n',
      'check_data_fetcher_firewall\n',
      'write_data_fetcher_settings\n',
      'prepare_data_fetcher\n',
      'stop_api\n',
      'run_migrations\n',
      'wait_until_ready\n',
      'tidy\n',
      'check_media_worker\n',
      'create_data_fetcher\n',
      'prove_and_start_data_fetcher\n',
    ].map((call) => RELEASE.lastIndexOf(`\n${call}`));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // The one start of the API, the edge and the worker names nothing of the data fetcher, so
    // its `--wait` cannot wait for a data fetcher.
    expect(RELEASE).toContain(
      'docker compose --project-name "$PROJECT" --file "$here/compose.yml" \\\n  up --detach --remove-orphans --wait --wait-timeout 240\n',
    );
    // The key is in no command line: the data fetcher's compose file takes the settings file.
    expect(RELEASE).not.toMatch(/WEATHER_API_KEY=\$|--env[ =]WEATHER|-e WEATHER/);
  });

  it('removes an old data fetcher before anything else about weather, while the old API still runs', () => {
    const tail = RELEASE.slice(RELEASE.lastIndexOf('\nwrite_api_settings\n'));
    expect(tail).toMatch(
      /\ncheck_weather_switch\ncheck_api_settings\ncheck_migrations\nremove_data_fetcher\ncheck_data_fetcher_firewall\n/,
    );
  });

  it('never has Docker start the data fetcher: the unit does, after the proof', () => {
    // No start of that service by Compose or Docker anywhere in the script.
    expect(RELEASE).not.toMatch(/up --detach[^\n]*data-fetcher|docker start|--no-deps --wait/);
    const prove = functionOf('prove_and_start_data_fetcher');
    expect(prove.indexOf('run --rm --no-deps -T data-fetcher --self-test')).toBeGreaterThan(0);
    expect(prove.indexOf('systemctl enable --now "$DATA_FETCHER_UNIT"')).toBeGreaterThan(
      prove.indexOf('run --rm --no-deps -T data-fetcher --self-test'),
    );
    expect(prove.match(/systemctl enable/g)).toHaveLength(1);
  });

  it('never traces its commands, keeps new files to root, and judges the environment name', () => {
    // set -x would write the key into the release log.
    expect(RELEASE).not.toMatch(/set -[a-zA-Z]*x|xtrace|PS4/);
    expect(RELEASE).toMatch(/^umask 077$/m);
    expect(RELEASE).toContain('[[ $TINNOX_ENV =~ ^[a-z][a-z0-9]{1,11}$ ]] || fail');
    expect(RELEASE.indexOf('[[ $TINNOX_ENV =~')).toBeLessThan(
      RELEASE.lastIndexOf('\ncheck_weather_switch\n'),
    );
    // A container is found by the project's name and the service's, never by the service alone.
    expect(RELEASE).toMatch(
      /container_of\(\) \{\n {2}docker ps -aq --filter "label=com\.docker\.compose\.project=\$PROJECT" \\\n {4}--filter "label=com\.docker\.compose\.service=\$1"\n\}/,
    );
    // After the one start of everything else, nothing stops or removes a container but the
    // data fetcher's own steps.
    const tail = RELEASE.slice(RELEASE.lastIndexOf("log 'started the containers'"));
    expect(tail).not.toMatch(/docker (stop|rm|kill|compose)/);
  });
});
