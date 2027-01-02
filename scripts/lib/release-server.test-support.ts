// A server for infra/deploy/release.sh that is not one: stand-ins for the commands the script runs,
// which keep what matters of a server in files (which API runs, on which schema, which containers
// and files are left), so that a whole release runs in well under a second and can be stopped at
// any command. The script's own text runs, but for three constants that name directories.
//
// What this cannot show: how Docker, Systems Manager, Parameter Store or PostgreSQL really behave
// when they fail or are interrupted. Each stand-in says what we take that behaviour to be.
import { spawn } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  closeSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

const SCRIPT = readFileSync(new URL('../../infra/deploy/release.sh', import.meta.url), 'utf8');

/** What happens at one command of a release. */
export type Fault =
  /** The command fails. A migration run that fails has applied some of its files. */
  | 'failure'
  /** The signal reaches the release's shell alone; the command it waits for carries on. */
  | 'TERM'
  | 'HUP'
  /** The signal reaches every process of the release; the command ends without its effect. */
  | 'TERM to all'
  /** Every process of the release is gone, before or after the command had its effect. */
  | 'KILL before'
  | 'KILL after';

export interface Ending {
  readonly status: number | null;
  readonly signal: NodeJS.Signals | null;
  /** What went to the release log. */
  readonly log: string;
  /** Each command in order, as `name arguments`. */
  readonly calls: readonly string[];
  /** The API's container: the release it is of, and whether it runs. */
  readonly api: string;
  /** The release whose migrations the database has; `between` after a failed migration run. */
  readonly schema: string;
  readonly fetcher: string;
  /** What must never happen on a server, seen by a stand-in as it happened. */
  readonly forbidden: readonly string[];
  /**
   * What is left beside the two settings files: the migrator's file, temporary settings files. One
   * with nothing in it reads `<name> (empty)`.
   */
  readonly leftFiles: readonly string[];
}

export const OLD = 'a'.repeat(40);
export const NEW = 'b'.repeat(40);

// One program under every name. It counts the commands, and at command number AT does FAULT.
const STAND_IN = String.raw`#!/bin/bash
[[ $0 =~ [^/]+$ ]]; name=$BASH_REMATCH
case "$name" in
  tee) exec cat ;;
  flock) exit 0 ;;
  timeout) shift 3; exec "$@" ;;
esac
PATH=/usr/bin:/bin:/usr/sbin:/sbin
cd "$SERVER" || exit 99
read -r n <n; n=$((n + 1)); echo "$n" >n
call="$name $*"
printf '%s\n' "$call" >>calls
read -r api api_state <api; read -r schema <schema; read -r fetcher <fetcher; read -r shell <pid
url="$TINNOX_RUN_DIR/tinnox-migrator-url"
forbid() { printf '%s\n' "$*" >>forbidden; }
migration=no
[[ $call != 'docker run '*' --name tinnox-cms-migrate '* ]] || migration=yes

fault=
[ "$n" != "$AT" ] || fault=$FAULT
# A second stop, while finish asks Docker about the API. A command that ignores it carries on.
if [[ -n $AGAIN && $call == *status=running* ]]; then kill -s "$AGAIN" -- "-$shell"; sleep 0.05; fi
if [ $migration = yes ]; then
  # Docker refuses a name that is taken, and a bind mount whose source is missing.
  if [ -e migrate-container ]; then echo 'the name is in use'; exit 125; fi
  [[ $call == *"--mount type=bind,source=$url,target=/run/secrets/migrator-url,readonly "* && -s $url ]] || exit 125
  # Made, and not started yet: what an interrupted docker run can leave despite --rm.
  : >migrate-container
fi
case "$fault" in
  failure)
    if [ $migration = yes ]; then
      rm migrate-container
      [[ $call == *' --check' ]] || echo between >schema
    fi
    exit 1 ;;
  TERM | HUP) kill -s "$fault" "$shell"; sleep 0.05 ;;
  # Not as the real docker stop: there Docker finishes the stop (finish, in release.sh, says so).
  'TERM to all') kill -TERM -- "-$shell"; sleep 5 ;;
  'KILL before') kill -KILL -- "-$shell"; sleep 5 ;;
esac

status=0
case "$call" in
  'aws ssm get-parameters-by-path '*/data-fetcher/*)
    printf '%s\t%s\n' /tinnox-cms/test/data-fetcher/WEATHER_API_KEY placeholder ;;
  'aws ssm get-parameters-by-path '*)
    printf '%s\t%s\n' /tinnox-cms/test/api/DATABASE_URL db.example:5432 \
      /tinnox-cms/test/api/WEATHER_APP_ENABLED true ;;
  'aws ssm get-parameter '*) echo placeholder ;;
  'rm '* | 'mv '* | 'mktemp '* | 'mkdir '* | 'chmod '*) "$name" "$@" || status=$? ;;
  'chown '* | 'cmp '* | 'nft '* | 'sleep '* | 'find '*) ;;
  'ip '*) echo '1.1.1.1 dev eth0 src 192.0.2.1' ;;
  'systemctl is-active '*) ;;
  'systemctl disable --now '*) [ "$fetcher" != running ] || echo made >fetcher ;;
  'systemctl show '*) if [ "$fetcher" = running ]; then echo active; else echo inactive; fi ;;
  'systemctl enable --now '*)
    [ -e proved ] || forbid 'a data fetcher was started before its proof'
    echo running >fetcher ;;
  'docker pull '* | 'docker image prune '* | 'docker compose '*' config --quiet') ;;
  'docker rm tinnox-cms-migrate') rm migrate-container 2>/dev/null || status=1 ;;
  'docker ps -aq --filter name=^/tinnox-cms-migrate$') [ ! -e migrate-container ] || echo migrate-id ;;
  'docker ps '*service=api*)
    if [[ $api_state == running || ($api_state == stopped && $call != *status=running*) ]]; then echo api-id; fi ;;
  'docker ps '*service=data-fetcher) [ "$fetcher" = none ] || echo fetcher-id ;;
  'docker ps '*service=media-worker) echo worker-id ;;
  'docker rm --force fetcher-id') echo none >fetcher; rm -f proved ;;
  'docker stop '*' api-id') echo "$api stopped" >api ;;
  'docker run '*' --check-settings') ;;
  'docker run '*' --name tinnox-cms-migrate '*)
    if [ -e ahead ]; then
      echo 'database has migration 9999_later.sql that is missing'
      status=1
    elif [[ $call != *' --check' ]]; then
      [ "$api_state" != running ] || forbid 'a migration ran beside a running API'
      echo "$TINNOX_TAG" >schema
    fi
    rm migrate-container ;;
  'docker compose '*' up --detach '*)
    [ "$schema" = "$TINNOX_TAG" ] || forbid "an API was started on the schema $schema"
    [ ! -e "$url" ] || forbid 'the migrator file was there when the API started'
    echo "$TINNOX_TAG running" >api ;;
  'docker compose '*' up --no-start '*) echo made >fetcher; rm -f proved ;;
  'docker compose '*' --self-test') : >proved; echo '{"event":"self_test","code":"ok"}' ;;
  'docker exec api-id '*) [ "$api_state" = running ] || status=1 ;;
  'docker exec worker-id '*) echo '{"confined":true,"documents":true,}' ;;
  'docker inspect '*) [ "$fetcher" != running ] || echo healthy ;;
  *) forbid "no stand-in for: $call"; status=1 ;;
esac
[ "$fault" != 'KILL after' ] || { kill -KILL -- "-$shell"; sleep 5; }
exit "$status"
`;
const NAMES =
  'tee flock timeout aws rm mv mktemp mkdir chmod chown cmp nft sleep find ip systemctl docker';

function replaceOnce(text: string, find: string, replacement: string): string {
  if (text.split(find).length !== 2) throw new Error(`release.sh does not have "${find}" once`);
  return text.replace(find, () => replacement);
}

/** One server with the release OLD on it: its API and its data fetcher run. */
export class Server {
  readonly #dir = mkdtempSync(join(tmpdir(), 'release-server-'));

  constructor(options: { readonly databaseIsAhead?: boolean } = {}) {
    for (const name of ['bin', 'settings', 'run', 'releases', 'firewall', 'release/data-fetcher']) {
      mkdirSync(this.#path(name), { recursive: true });
    }
    for (const name of NAMES.split(' ')) this.#program(`bin/${name}`, STAND_IN);
    this.#program('firewall/addresses.sh', '#!/bin/bash\n');
    this.#write('release/data-fetcher/loaded-rules.sh', '');
    const at = (path: string) => `'${this.#path(path)}'`;
    let script = SCRIPT;
    script = replaceOnce(script, 'SETTINGS_DIR=/etc/tinnox\n', `SETTINGS_DIR=${at('settings')}\n`);
    script = replaceOnce(script, '=/etc/tinnox/data-fetcher\n', `=${at('firewall')}\n`);
    script = replaceOnce(script, '=/var/lib/tinnox/releases\n', `=${at('releases')}\n`);
    this.#write('release/release.sh', script);
    this.#write('api', `${OLD} running\n`);
    this.#write('schema', `${OLD}\n`);
    this.#write('fetcher', 'running\n');
    this.#write('proved', '');
    if (options.databaseIsAhead === true) this.#write('ahead', '');
  }

  /**
   * Releases NEW. `at` is the number of the command, from 1, at which `fault` happens.
   * `againInFinish`: this second signal reaches every process while finish looks at the API.
   */
  async release(
    fault?: Fault,
    at?: number,
    options: { readonly againInFinish?: 'TERM' | 'HUP' } = {},
  ): Promise<Ending> {
    this.#write('n', '0\n');
    this.#write('calls', '');
    this.#write('forbidden', '');
    // As the release document starts it, with the lock on descriptor 9. Descriptor 8 is ours: the
    // pipe closes when the last process of the release is gone, so what we read is final.
    const lock = openSync(this.#path('lock'), 'w');
    const child = spawn(
      'bash',
      ['-c', 'echo $$ >"$SERVER/pid"; exec bash "$SERVER/release/release.sh"'],
      {
        // A process group of its own, for a signal to all of it.
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe', ...Array<'ignore'>(5).fill('ignore'), 'pipe', lock],
        env: {
          PATH: `${this.#path('bin')}:${process.env['PATH'] ?? ''}`,
          SERVER: this.#dir,
          FAULT: fault ?? '',
          AT: String(at ?? 0),
          AGAIN: options.againInFinish ?? '',
          TINNOX_ENV: 'test',
          TINNOX_REGION: 'test',
          TINNOX_REGISTRY: 'registry.example',
          TINNOX_TAG: NEW,
          TINNOX_RUN_DIR: this.#path('run'),
          PORTAL_HOST: 'portal.example',
          PLAYER_HOST: 'player.example',
          MAP_HOST: 'map.example',
        },
      },
    );
    closeSync(lock);
    let log = '';
    child.stdout?.setEncoding('utf8').on('data', (text: string) => (log += text));
    child.stderr?.setEncoding('utf8').on('data', (text: string) => (log += text));
    // Node types the first five descriptors only. Nothing is written to ours; it is read to its end.
    const ours = (child.stdio as readonly unknown[])[8];
    if (ours instanceof Readable) ours.resume();
    const [status, signal] = await new Promise<[number | null, NodeJS.Signals | null]>(
      (resolve, reject) => {
        child.on('error', reject);
        child.on('close', (code, by) => {
          resolve([code, by]);
        });
      },
    );
    return {
      status,
      signal,
      log,
      calls: this.#lines('calls'),
      api: this.#lines('api')[0] ?? '',
      schema: this.#lines('schema')[0] ?? '',
      fetcher: this.#lines('fetcher')[0] ?? '',
      forbidden: this.#lines('forbidden'),
      leftFiles: [
        ...this.#files('settings').filter(
          (name) => name !== 'api.env' && name !== 'data-fetcher.env',
        ),
        ...this.#files('run').filter((name) => name.startsWith('tinnox-migrator-url')),
      ],
    };
  }

  remove(): void {
    rmSync(this.#dir, { recursive: true, force: true });
  }

  #path(name: string): string {
    return join(this.#dir, name);
  }
  #write(name: string, text: string): void {
    writeFileSync(this.#path(name), text);
  }
  #program(name: string, text: string): void {
    this.#write(name, text);
    chmodSync(this.#path(name), 0o755);
  }
  #files(directory: string): string[] {
    return readdirSync(this.#path(directory)).map((name) =>
      statSync(join(this.#path(directory), name)).size === 0 ? `${name} (empty)` : name,
    );
  }
  #lines(name: string): string[] {
    const path = this.#path(name);
    return existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean) : [];
  }
}
