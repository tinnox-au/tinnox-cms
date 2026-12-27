// What a release does about the data fetcher (CMS-3; docs/portal-v2/stage-c-outside-data-apps.md
// sections 5.4 and 6; threats O6, O21 and O27): each function of infra/deploy/release.sh is run as
// it stands, with stand-ins for the server's commands.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
function run(names: string[], stubs: string, call: string, apiEnv = API_ENV) {
  writeFileSync(join(dir, 'api.env'), apiEnv);
  const script = `set -Eeuo pipefail
log() { echo "log: $1"; }
fail() { echo "fail: $1"; exit 1; }
WEATHER=off
${stubs}
${names.map(functionOf).join('')}${call}
`;
  const done = spawnSync('bash', ['-c', script], {
    encoding: 'utf8',
    env: {
      PATH: process.env['PATH'],
      PARAMETERS: '/tinnox-cms/test',
      SETTINGS_DIR: dir,
      API_ENV_FILE: join(dir, 'api.env'),
      DATA_FETCHER_ENV_FILE: join(dir, 'data-fetcher.env'),
      FIREWALL_DIR: join(dir, 'installed'),
      DOCKER_DROPIN: join(dir, 'installed', 'dropin.conf'),
      here: join(dir, 'release'),
      PROJECT: 'tinnox-cms-deploy',
    },
  });
  return { status: done.status, said: done.stdout.trim(), err: done.stderr };
}

describe('the weather switch', () => {
  const check = (lines: string) =>
    run(['check_weather_switch'], '', 'check_weather_switch; echo "WEATHER=$WEATHER"', lines);

  it('is off unless the setting is exactly true', () => {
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

  it('removes the file, and asks Parameter Store nothing, when weather is off', () => {
    writeFileSync(join(dir, 'data-fetcher.env'), `WEATHER_API_KEY=${KEY}\n`);
    const done = run(
      ['write_data_fetcher_settings'],
      'aws() { echo "fail: asked"; exit 1; }',
      'WEATHER=off; write_data_fetcher_settings',
    );
    expect(done).toMatchObject({ status: 0, said: '' });
    expect(existsSync(join(dir, 'data-fetcher.env'))).toBe(false);
  });
});

describe('the firewall check, before anything stops', () => {
  /** A server on which install.sh was run with this release's files, unless `changed` says not. */
  function server(changed: { active?: boolean; table?: boolean } = {}): string {
    for (const where of ['release/data-fetcher', 'installed'])
      mkdirSync(join(dir, where), { recursive: true });
    for (const name of ['firewall.nft', 'addresses.sh', 'docker-dropin.conf']) {
      writeFileSync(join(dir, 'release/data-fetcher', name), `this release's ${name}\n`);
    }
    writeFileSync(join(dir, 'installed/firewall.nft'), "this release's firewall.nft\n");
    writeFileSync(join(dir, 'installed/dropin.conf'), "this release's docker-dropin.conf\n");
    writeFileSync(join(dir, 'installed/addresses.sh'), "this release's addresses.sh\n", {
      mode: 0o755,
    });
    return `systemctl() { ${changed.active === false ? 'return 3' : 'return 0'}; }
nft() { ${changed.table === false ? 'return 1' : 'return 0'}; }`;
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

  it.each(['firewall.nft', 'addresses.sh'])(
    "refuses a server whose %s is not this release's",
    (name) => {
      const stubs = server();
      writeFileSync(join(dir, 'installed', name), 'an older release\n', { mode: 0o755 });
      const done = check(stubs);
      expect(done.status).toBe(1);
      expect(done.said).toContain(
        `the server's ${name} for the data fetcher is not this release's`,
      );
    },
  );

  it('refuses a server where Docker does not require the firewall', () => {
    const stubs = server();
    rmSync(join(dir, 'installed/dropin.conf'));
    expect(check(stubs).said).toContain(
      'Docker does not require the firewall around the data fetcher',
    );
  });

  it('refuses a server whose unit is active but whose table is gone', () => {
    expect(check(server({ table: false })).said).toContain('its table is not loaded');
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

describe('the check after the start', () => {
  const check = (weather: string, container: string, selfTest: string) =>
    run(
      ['container_of', 'check_data_fetcher'],
      `docker() {
  case "$1" in
    ps) echo '${container}' ;;
    exec) ${selfTest} ;;
  esac
}
sleep() { :; }`,
      `WEATHER=${weather}; check_data_fetcher`,
    );
  const line = (rest: string): string =>
    `echo '{"time":"2026-12-27T04:00:00.000Z","event":"self_test",${rest}}'`;

  it('with weather off, fails if a data fetcher container is still there', () => {
    expect(check('off', '', 'true')).toMatchObject({ status: 0, said: '' });
    expect(check('off', 'abc123', 'true').said).toBe(
      'fail: weather is switched off, but a data fetcher container is still there',
    );
  });

  it('with weather on, fails if there is no container', () => {
    expect(check('on', '', 'true').said).toBe(
      'fail: there is no data fetcher container after the start',
    );
  });

  it('passes when the self-test passes', () => {
    expect(check('on', 'abc123', line('"code":"ok"'))).toMatchObject({
      status: 0,
      said: "log: the data fetcher's self-test passed (attempt 1)",
    });
  });

  it.each([
    '"code":"failed","failed":["named_1"]',
    '"code":"failed","failed":["provider","gateway"]',
    '"code":"failed","failed":["metadata"]',
  ])('fails the release when a place that must be silent answers (%s)', (rest) => {
    const done = check('on', 'abc123', line(rest));
    expect(done.status).toBe(1);
    expect(done.said).toContain("the data fetcher's self-test found a place it must not reach");
  });

  it('fails the release when the self-test prints nothing or dies', () => {
    expect(check('on', 'abc123', 'return 1').status).toBe(1);
    expect(check('on', 'abc123', 'echo crashed').status).toBe(1);
  });

  it('goes on with a warning when only the provider cannot be reached, after three tries', () => {
    const done = check('on', 'abc123', line('"code":"failed","failed":["provider"]'));
    expect(done.status).toBe(0);
    expect(done.said).toContain(
      'WARNING: the firewall around the data fetcher holds, but the weather provider could not be reached',
    );
  });
});

describe('the release as a whole', () => {
  it("adds the data fetcher's compose file only when weather is on, and checks the firewall before the API stops", () => {
    const order = [
      'check_weather_switch\n',
      'check_data_fetcher_firewall\n',
      'write_data_fetcher_settings\n',
      'stop_api\n',
      'run_migrations\n',
      'wait_until_ready\n',
      'check_data_fetcher\n',
    ].map((call) => RELEASE.lastIndexOf(`\n${call}`));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(RELEASE).toContain(
      'if [ "$WEATHER" = on ]; then\n  docker pull --quiet "$DATA_FETCHER_IMAGE" >/dev/null\n  log \'pulled the data fetcher image\'\n  compose_files+=(--file "$here/compose.data-fetcher.yml")\nfi\n',
    );
    expect(RELEASE).toContain('"${compose_files[@]}" \\\n  up --detach --remove-orphans --wait');
  });
});
