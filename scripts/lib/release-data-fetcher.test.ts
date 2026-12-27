// What a release does about the data fetcher (CMS-3; docs/portal-v2/stage-c-outside-data-apps.md
// sections 5.4 and 6; threats O6, O21 and O27): each function of infra/deploy/release.sh is run as
// it stands, with stand-ins for the server's commands.
import { spawnSync } from 'node:child_process';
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
DATA_FETCHER_UNPROVED=no
timeout() { shift; "$@"; }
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
      API_ENV_FILE: join(dir, 'api.env'),
      DATA_FETCHER_ENV_FILE: join(dir, 'data-fetcher.env'),
      FIREWALL_DIR: join(dir, 'installed'),
      DOCKER_DROPIN: join(dir, 'installed', 'dropin.conf'),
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
];

describe('the firewall check, before anything stops', () => {
  /** A server on which install.sh was run with this release's files, unless `changed` says not. */
  function server(
    changed: { active?: boolean; timer?: boolean; loaded?: boolean; flush?: boolean } = {},
  ): string {
    for (const where of ['release/data-fetcher', 'installed']) {
      mkdirSync(join(dir, where), { recursive: true });
    }
    for (const name of ['firewall.nft', 'addresses.sh', 'docker-dropin.conf']) {
      writeFileSync(join(dir, 'release/data-fetcher', name), `this release's ${name}\n`);
    }
    // The comparison of the kernel's rules with the release's file, stood in for.
    writeFileSync(
      join(dir, 'release/data-fetcher/loaded-rules.sh'),
      `[ "$1" = "${join(dir, 'release/data-fetcher/firewall.nft')}" ] || exit 9\n${changed.loaded === false ? "echo 'the rules loaded on this server are not those of the file'; exit 1" : 'exit 0'}\n`,
    );
    for (const unit of UNITS) {
      writeFileSync(join(dir, 'release/data-fetcher', unit), `this release's ${unit}\n`);
      writeFileSync(join(dir, 'installed', unit), `this release's ${unit}\n`);
    }
    writeFileSync(join(dir, 'installed/firewall.nft'), "this release's firewall.nft\n");
    writeFileSync(join(dir, 'installed/dropin.conf'), "this release's docker-dropin.conf\n");
    writeFileSync(join(dir, 'installed/addresses.sh'), "this release's addresses.sh\n", {
      mode: 0o755,
    });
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
 * A stand-in for docker that keeps one fact in a file: whether a data fetcher container exists.
 * `ps` prints its id while it does; `rm` takes it away; `compose up` makes it (or fails).
 */
const docker = (
  options: { up?: string; exec?: string; config?: string; pull?: string } = {},
): string => `docker() {
  echo "$*" >> "$SETTINGS_DIR/docker.calls"
  case "$1" in
    ps) [ ! -e "$SETTINGS_DIR/container" ] || echo abc123 ;;
    rm) rm -f "$SETTINGS_DIR/container" ;;
    pull) ${options.pull ?? 'true'} ;;
    exec) ${options.exec ?? 'true'} ;;
    compose)
      case "$*" in
        *' config '*) ${options.config ?? 'true'} ;;
        *) ${options.up ?? ': > "$SETTINGS_DIR/container"'} ;;
      esac
      ;;
  esac
}
sleep() { :; }`;

describe('what is refused before anything stops', () => {
  const prepare = (weather: string, options: Parameters<typeof docker>[0] = {}) =>
    run(
      ['prepare_data_fetcher'],
      `DATA_FETCHER_IMAGE=registry/tinnox-cms/data-fetcher:abc\n${docker(options)}`,
      `WEATHER=${weather}; prepare_data_fetcher`,
    );
  const calls = (): string =>
    existsSync(join(dir, 'docker.calls')) ? readFileSync(join(dir, 'docker.calls'), 'utf8') : '';

  it('pulls the image and has Compose read both files, with weather on only', () => {
    expect(prepare('off')).toMatchObject({ status: 0, said: '' });
    expect(calls()).toBe('');
    expect(prepare('on')).toMatchObject({ status: 0, said: 'log: pulled the data fetcher image' });
    expect(calls()).toContain('pull --quiet registry/tinnox-cms/data-fetcher:abc\n');
    expect(calls()).toMatch(
      /compose --project-name tinnox-cms-deploy --file \S+\/compose\.yml --file \S+\/compose\.data-fetcher\.yml config --quiet\n/,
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

describe('the start of the data fetcher, after everything else', () => {
  const start = (
    weather: string,
    leftover: boolean,
    options: Parameters<typeof docker>[0] = {},
  ) => {
    if (leftover) writeFileSync(join(dir, 'container'), '');
    return run(
      ['container_of', 'remove_data_fetcher', 'start_data_fetcher'],
      docker(options),
      `WEATHER=${weather}; start_data_fetcher`,
    );
  };
  const calls = (): string => readFileSync(join(dir, 'docker.calls'), 'utf8');

  it('with weather off, removes a container an earlier release left, by name, and starts nothing', () => {
    expect(start('off', true)).toMatchObject({
      status: 0,
      said: 'log: removed the data fetcher container',
    });
    expect(existsSync(join(dir, 'container'))).toBe(false);
    expect(calls()).toContain('label=com.docker.compose.service=data-fetcher');
    expect(calls()).toContain('rm --force abc123\n');
    expect(calls()).not.toMatch(/^compose /m);
  });

  it('with weather off and nothing left, does nothing more than look', () => {
    expect(start('off', false)).toMatchObject({ status: 0, said: '' });
    expect(calls()).not.toMatch(/^(rm|compose)/m);
  });

  it('fails if a container cannot be removed', () => {
    writeFileSync(join(dir, 'container'), '');
    const stuck = docker().replace('rm) rm -f "$SETTINGS_DIR/container" ;;', 'rm) return 1 ;;');
    const done = run(
      ['container_of', 'remove_data_fetcher', 'start_data_fetcher'],
      stuck,
      'WEATHER=off; start_data_fetcher',
    );
    expect(done).toMatchObject({
      status: 1,
      said: 'fail: a data fetcher container could not be removed',
    });
  });

  it('fails when Docker cannot say whether a container is there: silence is not "gone"', () => {
    const mute = docker().replace(
      'ps) [ ! -e "$SETTINGS_DIR/container" ] || echo abc123 ;;',
      'ps) return 1 ;;',
    );
    const done = run(
      ['container_of', 'remove_data_fetcher', 'start_data_fetcher'],
      mute,
      'WEATHER=off; start_data_fetcher',
    );
    expect(done.status).toBe(1);
    expect(done.said).toContain('Docker could not list the data fetcher container');
  });

  it('with weather on, makes that one service anew from both files and waits for it', () => {
    const done = start('on', true);
    expect(done.status).toBe(0);
    expect(done.said).toBe(
      'log: removed the data fetcher container\nlog: started the data fetcher',
    );
    expect(calls()).toMatch(
      /rm --force abc123\nps [^\n]*\ncompose --project-name tinnox-cms-deploy --file \S+\/compose\.yml --file \S+\/compose\.data-fetcher\.yml up --detach --no-deps --wait --wait-timeout 120 data-fetcher\n/,
    );
    expect(existsSync(join(dir, 'container'))).toBe(true);
  });

  it('removes it and fails, saying the rest is live, when it does not come up', () => {
    // The container is made, but never becomes healthy.
    const done = start('on', false, { up: ': > "$SETTINGS_DIR/container"; return 1' });
    expect(done.status).toBe(1);
    expect(done.said).toContain(
      'fail: the data fetcher did not start, and was removed. The rest of the release is live',
    );
    expect(existsSync(join(dir, 'container'))).toBe(false);
  });
});

describe('the self-test after the start', () => {
  const check = (weather: string, running: boolean, exec: string) => {
    if (running) writeFileSync(join(dir, 'container'), '');
    return run(
      ['container_of', 'remove_data_fetcher', 'check_data_fetcher'],
      docker({ exec }),
      `WEATHER=${weather}; check_data_fetcher`,
    );
  };
  const line = (rest: string): string =>
    `echo '{"time":"2026-12-27T04:00:00.000Z","event":"self_test",${rest}}'`;
  const removed = (): boolean => !existsSync(join(dir, 'container'));

  it('does nothing with weather off, and fails with weather on and no container', () => {
    expect(check('off', true, 'echo "fail: ran"; exit 1')).toMatchObject({ status: 0, said: '' });
    rmSync(join(dir, 'container'));
    expect(check('on', false, 'true').said).toBe(
      'fail: there is no data fetcher container after the start',
    );
  });

  it('passes when the self-test passes, and leaves the data fetcher running', () => {
    expect(check('on', true, line('"code":"ok"'))).toMatchObject({
      status: 0,
      said: "log: the data fetcher's self-test passed (attempt 1)",
    });
    expect(removed()).toBe(false);
  });

  it.each([
    '"code":"failed","failed":["named_1"],"answered":["named_1"]',
    '"code":"failed","failed":["provider","gateway"],"answered":["gateway"]',
    '"code":"failed","failed":["metadata"],"answered":["metadata"]',
  ])(
    'removes the data fetcher at once and fails when a place that must be silent answers (%s)',
    (rest) => {
      const done = check('on', true, line(rest));
      expect(done.status).toBe(1);
      expect(removed()).toBe(true);
      // The finding is said first, so it is in the log even if the removal fails.
      expect(done.said).toMatch(
        /^log: the data fetcher reached a place it must not reach: its firewall does not hold: \{.*\}\nlog: removed the data fetcher container\nfail: the firewall around the data fetcher does not hold\. The data fetcher was removed; the rest of the release is live$/,
      );
      // No second try.
      expect(readFileSync(join(dir, 'docker.calls'), 'utf8').match(/^exec /gm)).toHaveLength(1);
    },
  );

  it('removes it and fails when the self-test prints nothing or something else', () => {
    for (const exec of ['return 1', 'echo crashed']) {
      const done = check('on', true, exec);
      expect(done.status, exec).toBe(1);
      expect(removed(), exec).toBe(true);
      expect(done.said, exec).toContain("the data fetcher's self-test did not run. It was removed");
    }
  });

  it.each([
    '"code":"failed","failed":["provider"]',
    '"code":"failed","failed":["provider","named_1"]',
  ])(
    'tries three times, then removes it and fails, when something cannot be proved (%s)',
    (rest) => {
      const done = check('on', true, line(rest));
      expect(done.status).toBe(1);
      expect(removed()).toBe(true);
      expect(readFileSync(join(dir, 'docker.calls'), 'utf8').match(/^exec /gm)).toHaveLength(3);
      expect(done.said).toContain('could not prove its network box in three tries: {');
      expect(done.said).toContain(
        "fail: the data fetcher's network box could not be proved. It was removed; the rest of the release is live",
      );
    },
  );

  it('passes on a later try', () => {
    const done = check(
      'on',
      true,
      `if [ -e "$SETTINGS_DIR/tried" ]; then ${line('"code":"ok"')}; else : > "$SETTINGS_DIR/tried"; ${line('"code":"failed","failed":["provider"]')}; fi`,
    );
    expect(done).toMatchObject({
      status: 0,
      said: "log: the data fetcher's self-test passed (attempt 2)",
    });
    expect(removed()).toBe(false);
  });
});

describe('the release as a whole', () => {
  it('starts everything else exactly as before, and the data fetcher last, by itself', () => {
    const order = [
      'check_weather_switch\n',
      'remove_data_fetcher\n',
      'check_data_fetcher_firewall\n',
      'write_data_fetcher_settings\n',
      'prepare_data_fetcher\n',
      'stop_api\n',
      'run_migrations\n',
      'wait_until_ready\n',
      'tidy\n',
      'check_media_worker\n',
      'start_data_fetcher\n',
      'check_data_fetcher\n',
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
    const calls = RELEASE.slice(RELEASE.lastIndexOf('\nwrite_api_settings\n'));
    expect(calls).toMatch(
      /\ncheck_weather_switch\nremove_data_fetcher\ncheck_data_fetcher_firewall\n/,
    );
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

describe('a release that ends early', () => {
  /** release.sh's own exit trap, run with a data fetcher this release started. */
  const end = (unproved: string, status: number) => {
    writeFileSync(join(dir, 'container'), '');
    return run(
      ['finish'],
      `${docker()}\nTINNOX_TAG=abc\ntee_pid=$$\nwait() { :; }`,
      `DATA_FETCHER_UNPROVED=${unproved}; trap finish EXIT; exit ${status}`,
    );
  };

  it('removes a data fetcher it started and did not get to prove', () => {
    const done = end('yes', 3);
    expect(done.status).toBe(3);
    expect(existsSync(join(dir, 'container'))).toBe(false);
    expect(done.said).toContain(
      'the data fetcher this release started was not proved: its container is removed',
    );
  });

  it('leaves a proved one alone, and does nothing of the kind on success', () => {
    expect(end('no', 3).status).toBe(3);
    expect(existsSync(join(dir, 'container'))).toBe(true);
    expect(end('yes', 0).status).toBe(0);
    expect(existsSync(join(dir, 'container'))).toBe(true);
  });

  it('is told so by the start, and told otherwise only by a passed self-test', () => {
    const start = RELEASE.slice(
      RELEASE.indexOf('\nstart_data_fetcher() {'),
      RELEASE.indexOf('\ncheck_data_fetcher() {'),
    );
    expect(start).toMatch(/DATA_FETCHER_UNPROVED=yes\n {2}if ! docker compose/);
    const check = RELEASE.slice(RELEASE.indexOf('\ncheck_data_fetcher() {'));
    expect(check.match(/DATA_FETCHER_UNPROVED=no/g)).toHaveLength(1);
    expect(check).toMatch(/"code":"ok"'\*\)\n {8}DATA_FETCHER_UNPROVED=no\n/);
  });
});
