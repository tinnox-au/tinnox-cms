import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
