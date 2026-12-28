import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const RELEASE = readFileSync(new URL('../../infra/deploy/release.sh', import.meta.url), 'utf8');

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

  // The API reads an empty LICENCE_HOLDS_OFF as unset (holds on); the step before this check
  // refuses an empty value by name.
  it('refuses an empty value by name when it writes the settings', () => {
    const dir = mkdtempSync(join(tmpdir(), 'release-switches-'));
    try {
      const script = `set -Eeuo pipefail
log() { echo "log: $1"; }
fail() { echo "fail: $1"; exit 1; }
aws() { printf '%s\\t%s\\n' "$PARAMETERS/api/DATABASE_URL" x "$PARAMETERS/api/LICENCE_HOLDS_OFF" ''; }
${functionOf('write_api_settings')}write_api_settings
`;
      const run = spawnSync('bash', ['-c', script], {
        encoding: 'utf8',
        env: {
          PATH: process.env.PATH,
          PARAMETERS: '/tinnox-cms/test',
          SETTINGS_DIR: dir,
          API_ENV_FILE: join(dir, 'api.env'),
        },
      });
      expect(run.stdout.trim()).toBe(
        'fail: parameter /tinnox-cms/test/api/LICENCE_HOLDS_OFF: its value is empty or has a character the settings file cannot carry unchanged',
      );
      expect(run.status).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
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
    const steps = RELEASE.trimEnd().split('\n').slice(-7);
    expect(steps).toEqual([
      'wait_until_ready',
      expect.stringMatching(/>"\$RELEASES_DIR\/current"$/),
      'tidy',
      'check_media_worker',
      'create_data_fetcher',
      'prove_and_start_data_fetcher',
      expect.stringMatching(/^log "release of .* finished"$/),
    ]);
  });
});
