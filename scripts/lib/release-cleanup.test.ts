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
import { afterEach, beforeEach, expect, it } from 'vitest';

// Keep release.sh's lock check, traps and order of calls. Give it descriptor 9 as the release
// document does, keep its log on stdout and refuse the lock outside our temporary directory.
const RELEASE = readFileSync(new URL('../../infra/deploy/release.sh', import.meta.url), 'utf8')
  .replace('readonly SETTINGS_DIR=/etc/tinnox', 'readonly SETTINGS_DIR="$PWD/settings"')
  // The server's firewall is exercised separately in release-data-fetcher.test.ts.
  .replace('check_data_fetcher_firewall() {', 'check_data_fetcher_firewall() { return 0;');
const STUBS = String.raw`
exec 9>/dev/null
tee() { exec cat; }
flock() { [[ $SETTINGS_DIR == "$PWD/settings" && $FAULT != lock ]]; }
systemctl() { :; }
ip() { echo '1.1.1.1 dev eth0 src 192.0.2.1'; }
aws() {
  case "$2" in
    get-parameters-by-path)
      if [[ $4 == "$PARAMETERS/data-fetcher/" ]]; then
        printf '%s\t%s\n' "$PARAMETERS/data-fetcher/WEATHER_API_KEY" placeholder
      else
        printf '%s\t%s\n' "$PARAMETERS/api/DATABASE_URL" db.example:5432 \
          "$PARAMETERS/api/WEATHER_APP_ENABLED" "$TEST_WEATHER"
      fi ;;
    get-parameter)
      echo placeholder
      # This runs in a subshell with stdout redirected to the file. $$ is the release shell.
      if [[ $FAULT == fetch && -s "$RUN_DIR/tinnox-migrator-url" ]]; then kill -TERM "$$"; fi ;;
  esac
}
mktemp() {
  if [ "$FAULT" = mktemp ]; then return 41; fi
  command mktemp "$@" || return
  # The file exists, but the release shell is still waiting for the command substitution.
  if [[ $1 == "$SETTINGS_DIR"/data-fetcher.env.* ]]; then
    case "$FAULT" in
      fetcher-mktemp-TERM) kill -TERM "$$" ;;
      fetcher-mktemp-HUP) kill -HUP "$$" ;;
    esac
  fi
}
printf() {
  command printf "$@"
  if [[ $FAULT == printf && $2 == DATABASE_URL ]]; then return 42; fi
  if [[ $FAULT == fetcher-printf && $1 == WEATHER_API_KEY=* ]]; then return 42; fi
}
chmod() {
  if [[ $FAULT == chmod && $2 == "$SETTINGS_DIR"/api.env.* && -s $2 ]]; then return 42; fi
  if [[ $2 == "$SETTINGS_DIR"/data-fetcher.env.* && -s $2 ]]; then
    case "$FAULT" in
      fetcher-TERM) kill -TERM "$$" ;;
      fetcher-HUP) kill -HUP "$$" ;;
      fetcher-KILL) kill -KILL "$$" ;;
    esac
  fi
  command chmod "$@"
}
chown() {
  # Like the faults of docker run below, at the migrations themselves and not at their check.
  [ -e "$RUN_DIR/api-stopped" ] || return 0
  if [[ $FAULT == chown && $2 == "$RUN_DIR/tinnox-migrator-url" && -s $2 ]]; then return 43; fi
}
docker() {
  local file="$RUN_DIR/tinnox-migrator-url" previous="$RUN_DIR/previous-migration"
  case "$*" in
    'rm '*tinnox-cms-migrate)
      if [[ $FAULT == running && $* == 'rm tinnox-cms-migrate' ]]; then return 1; fi
      rm "$previous" ;;
    'ps -aq --filter name=^/tinnox-cms-migrate$')
      if [ "$FAULT" = list ]; then return 1; fi
      if [ -e "$previous" ]; then echo previous; fi ;;
    'ps -aq '*service=api) echo api-id ;;
    'stop --time 20 api-id') touch "$RUN_DIR/api-stopped" ;;
    'ps -q '*service=api*)
      if [ ! -e "$RUN_DIR/api-stopped" ]; then echo api-id; fi ;;
    'run '*tinnox-cms-migrate' '*)
      [ ! -e "$previous" ] || exit 47
      while [[ $# -gt 0 && $1 != --mount ]]; do shift; done
      [[ $# -ge 2 && $2 == "type=bind,source=$file,target=/run/secrets/migrator-url,readonly" && -s $file ]] || exit 44
      if [[ $* == *' --check' ]]; then echo 'checked the migrations'; return 0; fi
      echo 'mounted the migrator file read-only'
      if [[ $FAULT == TERM* || $FAULT == HUP ]]; then
        # Docker is a foreground process. It needs the source again at start after create.
        bash -c '
          # Target our own logger and shell without signalling the test runner.
          if [ "$3" = "TERM to both shell and logger" ]; then
            kill -TERM "$4" "$1"
          else
            kill -s "$3" "$1"
          fi
          sleep 0.1
          if [ -s "$2" ]; then echo "source present at start"; fi
        ' docker "$$" "$file" "$FAULT" "$tee_pid"
      fi ;;
    compose*' config --quiet')
      [[ -s "$DATA_FETCHER_ENV_FILE" && -z $cleanup_file ]] || exit 48
      # Read the release shell's traps directly, before the stop of the API installs its own.
      trap -p TERM HUP >"$RUN_DIR/fetcher-traps" || exit 49
      [ ! -s "$RUN_DIR/fetcher-traps" ] || exit 49 ;;
    compose*)
      # Check before the EXIT trap has a chance to remove anything.
      [ ! -e "$file" ] || exit 46
      if [ "$WEATHER" = on ]; then exit 0; fi
      shopt -s dotglob nullglob
      set -- "$SETTINGS_DIR"/*
      [[ $# -eq 1 && $1 == "$API_ENV_FILE" && -f $1 ]] || exit 45
      echo 'only api.env at compose'
      case "$FAULT" in
        after-TERM) kill -TERM "$$" ;;
        after-HUP) kill -HUP "$$" ;;
      esac
      exit 0 ;;
  esac
}
`;

let dir: string;
let settings: string;
let migrator: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'release-cleanup-'));
  settings = join(dir, 'settings');
  migrator = join(dir, 'tinnox-migrator-url');
  mkdirSync(settings);
  writeFileSync(join(dir, 'release.sh'), STUBS + RELEASE);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function release(fault: string, weather: 'on' | 'off' = 'off') {
  return spawnSync('bash', ['release.sh'], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      TINNOX_ENV: 'test',
      TINNOX_REGION: 'test',
      TINNOX_REGISTRY: 'registry.example',
      TINNOX_TAG: 'a'.repeat(40),
      TINNOX_RUN_DIR: dir,
      PORTAL_HOST: 'portal.example',
      PLAYER_HOST: 'player.example',
      MAP_HOST: 'map.example',
      FAULT: fault,
      TEST_WEATHER: weather === 'on' ? 'true' : 'false',
    },
  });
}

it('removes an interrupted settings write before mktemp and leaves the current api.env untouched', () => {
  const api = join(settings, 'api.env');
  writeFileSync(api, 'current');
  const { ino, mtimeMs } = statSync(api);
  writeFileSync(join(settings, 'api.env.abcdef'), 'interrupted');
  expect(release('mktemp').status).toBe(41);
  expect(readdirSync(settings)).toEqual(['api.env']);
  expect(readFileSync(api, 'utf8')).toBe('current');
  expect(statSync(api)).toMatchObject({ ino, mtimeMs });
});

it.each(['printf', 'chmod'])('removes its temporary API settings file if %s fails', (fault) => {
  expect(release(fault).status).toBe(42);
  expect(readdirSync(settings)).toEqual([]);
});

function expectStoppedFetcherWrite(fault: string) {
  const run = release(fault, 'on');
  expect(readdirSync(settings)).toEqual(['api.env']);
  expect(run.status).toBe(143);
  expect(run.stdout).toContain('did not finish (exit 143)');
  expect(run.stdout).toContain('an API container is running');
}

it.each(['TERM', 'HUP'])(
  'removes the temporary data fetcher settings file on %s while mktemp returns its name',
  (signal) => {
    expectStoppedFetcherWrite(`fetcher-mktemp-${signal}`);
  },
);

it.each(['TERM', 'HUP'])(
  'removes the temporary data fetcher settings file on %s between the write and the move',
  (signal) => {
    expectStoppedFetcherWrite(`fetcher-${signal}`);
  },
);

it('removes the temporary data fetcher settings file if the write fails', () => {
  const run = release('fetcher-printf', 'on');
  expect(run.status).toBe(1);
  expect(run.stdout).toContain("could not write the data fetcher's settings file");
  expect(readdirSync(settings)).toEqual(['api.env']);
});

it('clears the cleanup path and traps, keeps data-fetcher.env at 0600 and removes the migrator file', () => {
  const run = release('none', 'on');
  expect(run.status).toBe(0);
  expect(run.stdout).toContain('mounted the migrator file read-only');
  expect(readdirSync(settings).sort()).toEqual(['api.env', 'data-fetcher.env']);
  expect(statSync(join(settings, 'data-fetcher.env')).mode & 0o777).toBe(0o600);
  expect(existsSync(migrator)).toBe(false);
});

it('removes the migrator file on a later failure and leaves data-fetcher.env in place', () => {
  expect(release('chown', 'on').status).toBe(43);
  expect(existsSync(migrator)).toBe(false);
  expect(readdirSync(settings).sort()).toEqual(['api.env', 'data-fetcher.env']);
});

it('clears a file left by SIGKILL and the old data-fetcher.env with weather off', () => {
  expect(release('fetcher-KILL', 'on').signal).toBe('SIGKILL');
  expect(readdirSync(settings)).toContainEqual(expect.stringMatching(/^data-fetcher\.env\./));
  writeFileSync(join(settings, 'data-fetcher.env'), 'old');
  expect(release('none', 'off').status).toBe(0);
  expect(readdirSync(settings)).toEqual(['api.env']);
});

it('removes a migration container left in created state so the next release can run', () => {
  writeFileSync(join(dir, 'previous-migration'), 'created');
  const run = release('none');
  expect(run.status).toBe(0);
  expect(run.stdout).toContain('mounted the migrator file read-only');
  expect(run.stdout).toContain('only api.env at compose');
});

it('leaves a live migration alone and refuses the release before stopping the API', () => {
  const previous = join(dir, 'previous-migration');
  writeFileSync(previous, 'running');
  writeFileSync(migrator, 'in use');
  const run = release('running');
  expect(run.status).toBe(1);
  expect(run.stdout).toContain('a previous migration is still running');
  expect(run.stdout).toContain('an API container is running');
  expect(existsSync(join(dir, 'api-stopped'))).toBe(false);
  expect(existsSync(previous)).toBe(true);
  expect(existsSync(migrator)).toBe(true);
});

it('refuses the release before stopping the API if Docker cannot check the name', () => {
  const run = release('list');
  expect(run.status).toBe(1);
  expect(run.stdout).toContain('could not check for a previous migration container');
  expect(existsSync(join(dir, 'api-stopped'))).toBe(false);
});

it('bind-mounts the migrator file read-only and leaves only api.env when Compose starts', () => {
  const run = release('none');
  expect(run.stdout).toContain('mounted the migrator file read-only');
  expect(run.stdout).toContain('only api.env at compose');
  expect(run.status).toBe(0);
});

it('uses the same read-only bind mount for migrations in the shipped-image check', () => {
  const migration = readFileSync(new URL('../image-check.sh', import.meta.url), 'utf8')
    .replaceAll('\\\n', ' ')
    .split('\n')
    .find((line) => line.startsWith('  docker run --rm --name tinnox-cms-image-check-migrate '));
  expect(migration).toContain(
    '--mount "type=bind,source=$work/migrator-url,target=/run/secrets/migrator-url,readonly"',
  );
});

it('removes the migrator file on TERM while fetching the parameter', () => {
  expect(release('fetch').status).toBe(143);
  expect(existsSync(migrator)).toBe(false);
});

it('removes the migrator file if chown fails after the write', () => {
  expect(release('chown').status).toBe(43);
  expect(existsSync(migrator)).toBe(false);
});

it.each(['TERM', 'HUP', 'TERM to both shell and logger'])(
  'on %s waits for Docker, removes the migrator file and reports the stopped API with exit 143',
  (signal) => {
    const run = release(signal);
    expect(run.status).toBe(143);
    expect(run.stdout).toContain('source present at start');
    expect(existsSync(migrator)).toBe(false);
    expect(run.stdout).toContain('did not finish (exit 143)');
    expect(run.stdout).toContain('no API container is running');
    expect(run.stdout).not.toContain('only api.env at compose');
  },
);

it.each(['TERM', 'HUP'])('on %s at Compose reports the API and exits 143', (signal) => {
  const run = release(`after-${signal}`);
  expect(run.stdout).toContain('only api.env at compose');
  expect(run.status).toBe(143);
  expect(run.stdout).toContain('did not finish (exit 143)');
  expect(run.stdout).toContain('no API container is running');
});

it('leaves the active release files alone when the lock is busy', () => {
  const tmp = join(settings, 'api.env.abcdef');
  writeFileSync(tmp, 'in use');
  writeFileSync(migrator, 'in use');
  writeFileSync(join(dir, 'previous-migration'), 'created');
  const run = release('lock');
  expect(run.status).toBe(1);
  expect(run.stdout).toContain('another release is running');
  expect(existsSync(tmp)).toBe(true);
  expect(existsSync(migrator)).toBe(true);
  expect(existsSync(join(dir, 'previous-migration'))).toBe(true);
});
