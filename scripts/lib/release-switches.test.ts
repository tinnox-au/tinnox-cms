import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const RELEASE = readFileSync(new URL('../../infra/deploy/release.sh', import.meta.url), 'utf8');
const COMPOSE = readFileSync(new URL('../../infra/deploy/compose.yml', import.meta.url), 'utf8');

/** The text of one of release.sh's own functions. */
function functionOf(name: string): string {
  const body = new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?^\\}\\n`, 'm').exec(RELEASE)?.[0];
  if (body === undefined) throw new Error(`release.sh has no ${name}`);
  return body;
}

/** Runs release.sh's own check `name` of one switch over a settings file with `lines`. */
function runCheck(name: string, lines: string) {
  const body = functionOf(name);
  const dir = mkdtempSync(join(tmpdir(), 'release-switches-'));
  try {
    const file = join(dir, 'api.env');
    writeFileSync(file, lines);
    const script = `set -Eeuo pipefail
log() { echo "log: $1"; }
fail() { echo "fail: $1"; exit 1; }
${body}${name}
`;
    const run = spawnSync('bash', ['-c', script], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, API_ENV_FILE: file, PARAMETERS: '/tinnox-cms/test' },
    });
    return { status: run.status, said: run.stdout.trim() };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const checkHolds = (lines: string) => runCheck('check_licence_holds_switch', lines);
const checkVersion8 = (lines: string) => runCheck('check_manifest_v8_switch', lines);
const checkVersion9 = (lines: string) => runCheck('check_manifest_v9_switch', lines);

describe('the settings file that the release writes for the API', () => {
  const DATABASE_URL =
    'postgres://tinnox_app:0123abcdef@db.example:5432/tinnox?sslmode=verify-full';

  /** Runs the release's own writer over `listing`: one line for each parameter, as `aws` prints it. */
  function write(listing: string) {
    const dir = mkdtempSync(join(tmpdir(), 'release-switches-'));
    const file = join(dir, 'api.env');
    try {
      const script = `set -Eeuo pipefail
log() { echo "log: $1"; }
fail() { echo "fail: $1"; exit 1; }
aws() { printf '%s\\n' "$LISTING"; }
${functionOf('write_api_settings')}write_api_settings
`;
      const run = spawnSync('bash', ['-c', script], {
        encoding: 'utf8',
        env: {
          PATH: process.env.PATH,
          PARAMETERS: '/tinnox-cms/test',
          SETTINGS_DIR: dir,
          API_ENV_FILE: file,
          LISTING: listing,
        },
      });
      return {
        status: run.status,
        said: (run.stdout + run.stderr).trim(),
        left: readdirSync(dir),
        written: existsSync(file) ? readFileSync(file, 'utf8') : null,
      };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  const parameter = (name: string, value: string) => `/tinnox-cms/test/api/${name}\t${value}`;
  const refused = (said: string) => ({ status: 1, said: `fail: ${said}`, left: [], written: null });

  it('holds each value as it stands', () => {
    const listing = [
      parameter('DATABASE_URL', DATABASE_URL),
      parameter('LICENCE_HOLDS_OFF', '%~+,'),
    ];
    expect(write(listing.join('\n'))).toEqual({
      status: 0,
      said: 'log: wrote 2 settings for the API',
      left: ['api.env'],
      written: `DATABASE_URL=${DATABASE_URL}\nLICENCE_HOLDS_OFF=%~+,\n`,
    });
  });

  // Compose, which starts the API from this file, and docker run, which checks it first, read each
  // of these in two ways, or as no value.
  it.each(['', '"q"', "'q'", '$q', 'a#q', 'a q', 'a\\q', '`q`'])('refuses %j by name', (value) => {
    expect(
      write(`${parameter('DATABASE_URL', 'x')}\n${parameter('SESSION_SECRET', value)}`),
    ).toEqual(
      refused(
        'parameter /tinnox-cms/test/api/SESSION_SECRET: its value is empty or has a character the settings file cannot carry unchanged',
      ),
    );
  });

  it.each(['second', 'SECOND', 'LICENCE_HOLDS_OFF\ttrue', '\nSECOND'])(
    'prints and writes nothing of a value of more than one line (%j)',
    (rest) => {
      const listing = `${parameter('DATABASE_URL', 'x')}\n${parameter('SMTP_PASSWORD', 'first')}\n${rest}`;
      expect(write(listing)).toEqual(
        refused('a parameter under /tinnox-cms/test/api/ has a value of more than one line'),
      );
    },
  );

  it.each(['API_HOST', 'API_PORT', 'MEDIA_ROOT', 'MEDIA_JOBS_DIR', 'NODE_ENV'])(
    'refuses %s, which the image sets: the check of the settings would not see a wrong one',
    (name) => {
      expect(write(`${parameter('DATABASE_URL', 'x')}\n${parameter(name, '4000')}`)).toEqual(
        refused(
          `parameter /tinnox-cms/test/api/${name}: the image sets it, so remove the parameter`,
        ),
      );
    },
  );
});

describe('the release refuses a holds switch the API would not start with', () => {
  it.each(['True', '1', 'on'])('refuses LICENCE_HOLDS_OFF=%s and names the parameter', (value) => {
    expect(checkHolds(`NODE_ENV=production\nLICENCE_HOLDS_OFF=${value}\n`)).toEqual({
      status: 1,
      said: 'fail: parameter /tinnox-cms/test/api/LICENCE_HOLDS_OFF must be true or false',
    });
  });

  it.each([
    ['LICENCE_HOLDS_OFF=true\n', 'log: licence holds are off for this environment'],
    ['LICENCE_HOLDS_OFF=false\n', 'log: licence holds are on for this environment'],
    ['NODE_ENV=production\n', 'log: licence holds are on for this environment'],
  ])('goes on with %j and logs which way it is', (lines, said) => {
    expect(checkHolds(lines)).toEqual({ status: 0, said });
  });

  it('checks it before it stops the API', () => {
    const calls = RELEASE.split('\n');
    const check = calls.indexOf('check_licence_holds_switch');
    expect(check).toBeGreaterThan(calls.indexOf('write_api_settings'));
    expect(check).toBeLessThan(calls.indexOf('stop_api'));
  });
});

describe('the release refuses a version 8 switch the API would not start with (CMS-199)', () => {
  it.each(['True', '1', 'on'])(
    'refuses MANIFEST_V8_ENABLED=%s and names the parameter',
    (value) => {
      expect(checkVersion8(`NODE_ENV=production\nMANIFEST_V8_ENABLED=${value}\n`)).toEqual({
        status: 1,
        said: 'fail: parameter /tinnox-cms/test/api/MANIFEST_V8_ENABLED must be true or false',
      });
    },
  );

  it.each([
    ['MANIFEST_V8_ENABLED=true\n', 'log: manifest version 8 is switched on for this environment'],
    ['MANIFEST_V8_ENABLED=false\n', 'log: manifest version 8 is switched off for this environment'],
    ['NODE_ENV=production\n', 'log: manifest version 8 is switched off for this environment'],
  ])('goes on with %j and logs which way it is', (lines, said) => {
    expect(checkVersion8(lines)).toEqual({ status: 0, said });
  });

  it('checks it before it stops the API', () => {
    const calls = RELEASE.split('\n');
    const check = calls.indexOf('check_manifest_v8_switch');
    expect(check).toBeGreaterThan(calls.indexOf('write_api_settings'));
    expect(check).toBeLessThan(calls.indexOf('stop_api'));
  });
});

describe('the release refuses a version 9 switch the API would not start with (CMS-203)', () => {
  it.each(['True', '1', 'on'])(
    'refuses MANIFEST_V9_ENABLED=%s and names the parameter',
    (value) => {
      expect(checkVersion9(`MANIFEST_V8_ENABLED=true\nMANIFEST_V9_ENABLED=${value}\n`)).toEqual({
        status: 1,
        said: 'fail: parameter /tinnox-cms/test/api/MANIFEST_V9_ENABLED must be true or false',
      });
    },
  );

  it.each(['MANIFEST_V9_ENABLED=true\n', 'MANIFEST_V8_ENABLED=false\nMANIFEST_V9_ENABLED=true\n'])(
    'refuses version 9 without version 8, and names both parameters: %j',
    (lines) => {
      expect(checkVersion9(lines)).toEqual({
        status: 1,
        said: 'fail: parameter /tinnox-cms/test/api/MANIFEST_V9_ENABLED is true, so /tinnox-cms/test/api/MANIFEST_V8_ENABLED must be true too',
      });
    },
  );

  it.each([
    [
      'MANIFEST_V8_ENABLED=true\nMANIFEST_V9_ENABLED=true\n',
      'log: manifest version 9 is switched on for this environment',
    ],
    [
      'MANIFEST_V8_ENABLED=true\nMANIFEST_V9_ENABLED=false\n',
      'log: manifest version 9 is switched off for this environment',
    ],
    ['NODE_ENV=production\n', 'log: manifest version 9 is switched off for this environment'],
  ])('goes on with %j and logs which way it is', (lines, said) => {
    expect(checkVersion9(lines)).toEqual({ status: 0, said });
  });

  it('checks it before it stops the API', () => {
    const calls = RELEASE.split('\n');
    const check = calls.indexOf('check_manifest_v9_switch');
    expect(check).toBeGreaterThan(calls.indexOf('write_api_settings'));
    expect(check).toBeLessThan(calls.indexOf('stop_api'));
  });
});

/** In every value of the settings, so that a value in the release log or in a command is seen. */
const MARK = 'zq7';
const SETTINGS = [
  `DATABASE_URL=postgres://tinnox_app:${MARK}@db.${MARK}.example:5432/${MARK}`,
  `SESSION_SECRET=${MARK.repeat(12)}`,
  `SMTP_HOST=smtp.${MARK}.example`,
];
/** The limits of the containers a release runs once: this check's and the migration runner's. */
const LIMITS =
  '--read-only --user 10002:10002 --cap-drop ALL --security-opt no-new-privileges:true --pids-limit 128 --memory 512m --tmpfs /tmp:rw,noexec,nosuid,nodev,size=16m';

/**
 * Runs the release's own steps, from the settings file to the migrations, with stand-ins for the
 * server's commands, and with an API and a data fetcher running. The new image's check of the
 * settings says `said` and ends with `exit`.
 */
function runSteps(exit: number, said: string) {
  const last = '\nrun_migrations\n';
  const steps = RELEASE.slice(
    RELEASE.lastIndexOf('\nwrite_api_settings\n'),
    RELEASE.lastIndexOf(last) + last.length,
  ).trim();
  const dir = mkdtempSync(join(tmpdir(), 'release-settings-'));
  const read = (name: string): string =>
    existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8').trim() : '';
  try {
    // The check says a problem on standard error; release.sh takes both into its log.
    const script = `set -Eeuo pipefail
exec 2>&1
log() { echo "log: $1"; }
fail() { echo "fail: $1"; exit 1; }
chown() { :; }
systemctl() { echo "systemctl $*" >>"$SETTINGS_DIR/calls"; }
aws() {
  case "$2" in
    get-parameters-by-path) echo "$SETTINGS" | sed "s#^#$PARAMETERS/api/#" | tr = '\\t' ;;
    get-parameter) echo "$MARK" ;;
  esac
}
docker() {
  echo "$*" >>"$SETTINGS_DIR/calls"
  case "$*" in
    *--check-settings*)
      cp "$API_ENV_FILE" "$SETTINGS_DIR/given"
      if [ "$EXIT" = 0 ]; then echo "$SAID"; else echo "$SAID" >&2; fi
      return "$EXIT"
      ;;
    ps*service=data-fetcher) [ -e "$SETTINGS_DIR/removed" ] || echo data-fetcher-id ;;
    ps*service=api) echo api-id ;;
    rm*) : >"$SETTINGS_DIR/removed" ;;
  esac
}
${[...steps.split('\n').filter((line) => /^[a-z0-9_]+$/.test(line)), 'container_of', 'run_migrator'].map(functionOf).join('')}${steps}
`;
    const run = spawnSync('bash', ['-c', script], {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        MARK,
        SETTINGS: SETTINGS.join('\n'),
        SAID: said,
        EXIT: String(exit),
        PARAMETERS: '/tinnox-cms/test',
        SETTINGS_DIR: dir,
        RUN_DIR: dir,
        API_ENV_FILE: join(dir, 'api.env'),
        DATA_FETCHER_ENV_FILE: join(dir, 'data-fetcher.env'),
        DATA_FETCHER_UNIT: 'tinnox-data-fetcher.service',
        PROJECT: 'tinnox-cms-deploy',
        API_IMAGE: 'registry/tinnox-cms/api:abc',
        RELEASE_IMAGE: 'registry/tinnox-cms/release:abc',
      },
    });
    const calls = read('calls').replaceAll(dir, '<dir>');
    expect(run.stdout + calls, 'a value was printed or is in a command').not.toContain(MARK);
    return {
      status: run.status,
      said: run.stdout,
      calls: calls.split('\n'),
      given: read('given').split('\n'),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** What compose.yml gives the API beside its settings file, as the options of docker run. */
function composeEnvironment(): string {
  const api = /^ {2}api:\n(?: {4}.*\n|\n)+/m.exec(COMPOSE)?.[0] ?? '';
  // One settings file and no second one: the next line is a key of the service.
  const entries =
    /^ {4}env_file:\n {6}- \$\{API_ENV_FILE:\?\}\n {4}environment:\n((?: {6}.*\n)+)/m.exec(
      api,
    )?.[1];
  if (entries === undefined) throw new Error('compose.yml: the API has another env_file');
  return entries
    .trimEnd()
    .split('\n')
    .filter((line) => !/^ +#/.test(line))
    .map((line) => {
      const [, name, value] = /^ {6}([A-Z][A-Z0-9_]*): '?([^'"$\s]+)'?$/.exec(line) ?? [];
      if (name === undefined || value === undefined) {
        throw new Error(`compose.yml: this test does not read the line "${line.trim()}"`);
      }
      return `--env ${name}=${value}`;
    })
    .join(' ');
}

// docs/licence-stripe-design.md section 14, slice P9.
describe('the new API judges all of its settings before anything stops', () => {
  const good = 'TINNOX API configuration is acceptable';
  const bad = `TINNOX API configuration is not acceptable:
  - SMTP_HOST is not a reviewed mail host
  - SESSION_SECRET is too short`;

  it('is asked before the data fetcher and the API stop, and lets the release go on', () => {
    const run = runSteps(0, good);
    expect(run.status).toBe(0);
    expect(run.said).toContain(
      `log: the new API checks its settings, before anything stops\n${good}\nlog: `,
    );
    expect(run.calls.map((call) => call.split(' ')[0])).toEqual([
      'run',
      'run',
      'systemctl',
      'systemctl',
      'ps',
      'rm',
      'ps',
      'ps',
      'stop',
      'run',
    ]);
    expect(run.calls[0]).toMatch(/ --check-settings$/);
    expect(run.calls[1]).toMatch(/ registry\/tinnox-cms\/release:abc --check$/);
    expect(run.calls.at(-1)).toMatch(/ registry\/tinnox-cms\/release:abc$/);
  });

  // 1: a setting is wrong. 125: Docker could not run the check. 137: it was killed.
  it.each([1, 125, 137])(
    'ends the release with nothing stopped and no migration when it ends with %i, and shows what it said',
    (exit) => {
      const run = runSteps(exit, bad);
      expect(run.status).toBe(1);
      expect(run.calls).toEqual([expect.stringMatching(/^run .* --check-settings$/)]);
      expect(run.said).toContain(
        `\n${bad}\nfail: the API's settings, the parameters under /tinnox-cms/test/api/, did not pass the check (exit ${String(exit)}): see the lines above. Nothing was stopped\n`,
      );
    },
  );

  it('runs the new image alone: no network, nothing to write to, the limits of the migrations', () => {
    const run = runSteps(0, good);
    expect(run.status).toBe(0);
    // Not "docker compose run": the running API holds the fixed address of the service.
    expect(run.calls[0]).toBe(
      `run --rm --name tinnox-cms-check-settings --network none ${LIMITS} --env-file <dir>/api.env ${composeEnvironment()} registry/tinnox-cms/api:abc --check-settings`,
    );
    expect(run.calls.at(-1)).toContain(` ${LIMITS} `);
  });

  it('is given the settings file of this release, whole', () => {
    expect(runSteps(0, good).given).toEqual(SETTINGS);
  });

  it('comes after every check of a switch, so the log says first which way each switch is', () => {
    const calls = RELEASE.split('\n');
    const switches = [...RELEASE.matchAll(/^(check_\w+_switch)\(\) \{$/gm)].map(([, name]) => name);
    expect(switches).toContain('check_weather_switch');
    for (const name of ['write_api_settings', ...switches]) {
      expect(calls.indexOf(name ?? ''), name).toBeGreaterThan(0);
      expect(calls.indexOf(name ?? ''), name).toBeLessThan(calls.indexOf('check_api_settings'));
    }
  });
});

/** The line `main.ts --self-test` prints. */
const selfTest = (confined: boolean, documents: boolean, failures: string[] = []): string =>
  JSON.stringify({
    time: '2026-12-26T10:00:00.000Z',
    event: confined && documents ? 'selftest_passed' : 'selftest_failed',
    confined,
    documents,
    landlockAbi: 7,
    failures,
  });

/** Runs release.sh's own check of the media worker; the nth self-test says the nth line. */
function checkWorker(documentsEnabled: boolean, lines: string[], container = 'worker-id') {
  const dir = mkdtempSync(join(tmpdir(), 'release-worker-'));
  try {
    lines.forEach((line, n) => {
      writeFileSync(join(dir, `${String(n + 1)}`), `${line}\n`);
    });
    const script = `set -Eeuo pipefail
log() { echo "log: $1"; }
fail() { echo "fail: $1"; exit 1; }
sleep() { :; }
container_of() { [ "$1" != media-worker ] || echo "${container}"; }
docker() {
  echo "$*" >>"$DIR/calls"
  local said="$DIR/$(wc -l <"$DIR/calls" | tr -d ' ')"
  [ -f "$said" ] || { echo 'Error response from daemon: it is not running' >&2; return 1; }
  echo '(node:7) a warning'
  cat "$said"
  grep -q selftest_passed "$said"
}
${functionOf('check_media_worker')}check_media_worker
`;
    const run = spawnSync('bash', ['-c', script], {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        DIR: dir,
        MEDIA_DOCUMENTS_ENABLED: String(documentsEnabled),
      },
    });
    const calls = existsSync(join(dir, 'calls'))
      ? readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n')
      : [];
    return { status: run.status, said: run.stdout.trim().split('\n'), calls };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('every switch the release can refuse', () => {
  it('is checked after the settings are written and before the API stops, none left out', () => {
    // A check that is defined and no longer called would let a wrong value through until the
    // new API refuses to start, with the old one already stopped.
    const defined = [...RELEASE.matchAll(/^(check_[a-z0-9_]+_switch)\(\) \{$/gm)].map(
      (match) => match[1] ?? '',
    );
    expect(defined).toEqual([
      'check_web_pages_switch',
      'check_directory_switch',
      'check_manifest_v8_switch',
      'check_manifest_v9_switch',
      'check_licence_holds_switch',
      'check_weather_switch',
    ]);
    const written = RELEASE.lastIndexOf('\nwrite_api_settings\n');
    const stopped = RELEASE.lastIndexOf('\nstop_api\n');
    expect(written).toBeGreaterThan(0);
    for (const name of defined) {
      const calls = RELEASE.split('\n').filter((line) => line === name);
      expect(calls, name).toHaveLength(1);
      const at = RELEASE.lastIndexOf(`\n${name}\n`);
      expect(at, name).toBeGreaterThan(written);
      expect(at, name).toBeLessThan(stopped);
    }
  });
});

describe('the release fails when the media worker would refuse every upload', () => {
  const passed = 'log: the media worker can confine its parsers';

  it('asks the new container for its own self-test, once when it passes', () => {
    expect(checkWorker(true, [selfTest(true, true)])).toEqual({
      status: 0,
      said: [passed],
      calls: [
        'exec worker-id node --disable-warning=ExperimentalWarning apps/media-worker/src/main.ts --self-test',
      ],
    });
  });

  it('goes on when only a PDF fails and documents are off, as the worker does', () => {
    expect(checkWorker(false, [selfTest(true, false)])).toMatchObject({
      status: 0,
      said: [passed],
    });
  });

  it.each([
    ['the parsers cannot be confined', false, selfTest(false, false, ['Landlock says "no"'])],
    ['they cannot and documents are on', true, selfTest(false, false)],
    ['a PDF cannot be rendered and documents are on', true, selfTest(true, false)],
    // The worker quotes what a program said; a quoted "confined":true is not the answer.
    [
      'a failure quotes a pass',
      false,
      selfTest(false, false, ['"confined":true,"documents":true']),
    ],
  ])('fails, and prints what did not hold, when %s', (_, documents, line) => {
    const run = checkWorker(documents, [line, line, line]);
    expect(run.status).toBe(1);
    expect(run.calls).toHaveLength(3);
    expect(run.said[0]).toBe(`log: the media worker's self-test: ${line}`);
    expect(run.said.at(-1)).toMatch(/^fail: the media worker's self-test did not pass in three/);
    // When only a PDF failed, the switch gives images and videos back.
    const onlyPdf = line === selfTest(true, false);
    expect(run.said.some((l) => l.includes('MEDIA_DOCUMENTS_ENABLED to false'))).toBe(onlyPdf);
  });

  it('tries again, so that one time-out does not fail a release', () => {
    const run = checkWorker(true, [selfTest(false, false), selfTest(true, true)]);
    expect(run).toMatchObject({ status: 0, said: [passed] });
    expect(run.calls).toHaveLength(2);
  });

  it("fails when Docker cannot run the self-test, in Docker's words, or there is no container", () => {
    expect(checkWorker(false, [])).toMatchObject({
      status: 1,
      said: [
        "log: the media worker's self-test: Error response from daemon: it is not running",
        expect.stringMatching(/^fail:/),
      ],
    });
    expect(checkWorker(false, [selfTest(true, true)], '')).toMatchObject({
      status: 1,
      said: ['fail: there is no media worker container after the start'],
      calls: [],
    });
  });

  // The data fetcher's two steps (CMS-3) come after it: they too run on a release that is live,
  // and a worker that refuses every upload is the graver fault, so it is found first.
  it('is checked after the release is recorded and tidied: the release is live by then', () => {
    const steps = RELEASE.trimEnd().split('\n').slice(-8);
    expect(steps).toEqual([
      'wait_until_ready',
      'trap - TERM HUP',
      expect.stringMatching(/>"\$RELEASES_DIR\/current"$/),
      'tidy',
      'check_media_worker',
      'create_data_fetcher',
      'prove_and_start_data_fetcher',
      expect.stringMatching(/^log "release of .* finished"$/),
    ]);
  });
});
