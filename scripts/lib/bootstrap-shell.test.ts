import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { repoRoot } from './env.ts';

// Run bootstrap.sh unchanged. Keep the JSON handoff to Parameter Store, the password
// parser and the local verifier calculation. No server command runs. Record names only.
const STUBS = String.raw`
sleep() { :; }
openssl() {
  local n
  echo call >>calls
  n=$(wc -l <calls)
  n=$((n + 0))
  echo "random $n" >>events
  if [[ $FAULT == "random $n empty" ]]; then return 0; fi
  printf '%064d\n' "$n"
  if [[ $FAULT == "random $n failed" ]]; then return 42; fi
}
aws() {
  case "$1 $2" in
    'sts get-caller-identity' | 'cloudformation describe-stacks') echo fixture ;;
    'ssm get-parameter')
      if [[ $5 == --with-decryption ]]; then
        jq -r .Value "$PWD/$4.json"
      elif [[ $4 == */SESSION_SECRET ]]; then
        echo ParameterNotFound >&2
        return 1
      fi ;;
    'ssm put-parameter')
      echo "put $4" >>events
      case "$4" in
        */DATABASE*) mkdir -p "$PWD/$(dirname "$4")"; cp "$work/value.json" "$PWD/$4.json" ;;
        */OIDC_CLIENT_SECRET)
          jq -e '.Value == "fixture-client-value"' "$work/value.json" >/dev/null || exit 46
          [[ " $* " == *' --overwrite '* ]] || exit 47 ;;
      esac ;;
    'secretsmanager get-secret-value')
      echo master >>events
      case "$FAULT" in
        'master missing') echo '{}' ;;
        'master empty') echo '{"password":""}' ;;
        'master newline') printf '%s\n' '{"password":"\n"}' ;;
        'master failed') echo '{"password":"fixture"}'; return 42 ;;
        *) echo '{"password":"fixture"}' ;;
      esac ;;
    'ssm send-command') echo sent >>events; echo command ;;
    'ssm get-command-invocation') echo Success ;;
    'ssm delete-parameter') : ;;
    'cognito-idp describe-user-pool-client')
      echo client >>events
      case "$FAULT" in
        'client failed') echo fixture-client-value; return 42 ;;
        'client empty') : ;;
        'client missing') echo None ;;
        'client short') echo short ;;
        *) echo fixture-client-value ;;
      esac ;;
    'ssm get-parameters-by-path') echo finished >>events ;;
    *) exit 45 ;;
  esac
}
`;

function bootstrap(fault: string) {
  const dir = mkdtempSync(join(tmpdir(), 'bootstrap-'));
  try {
    const stub = join(dir, 'stubs');
    writeFileSync(stub, STUBS);
    writeFileSync(join(dir, 'events'), '');
    const result = spawnSync(
      'bash',
      [join(repoRoot, 'infra/aws/bootstrap.sh'), 'test', '--rotate-database-passwords'],
      {
        cwd: dir,
        encoding: 'utf8',
        env: { PATH: process.env.PATH, BASH_ENV: stub, TMPDIR: dir, FAULT: fault },
      },
    );
    const events = readFileSync(join(dir, 'events'), 'utf8').trim().split('\n');
    return {
      status: result.status,
      events,
      retry: result.stderr.includes('run this script again'),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const sources = [
  ['migrator password', 'random 1'],
  ['application database password', 'random 2'],
  ['new session secret', 'random 3'],
  ['temporary master password', 'master'],
  ['Cognito client secret', 'client'],
] as const;

function expectStopped(source: string, fault: string) {
  const run = bootstrap(`${source} ${fault}`);
  // The read happened, but no put, server command or later step followed.
  expect(run.events.at(-1)).toBe(source);
  expect(run.status).toBeGreaterThan(0);
  if (source === 'master') expect(run.retry).toBe(true);
}

it.each(sources)(
  'stops before writing the %s if its command prints a value but fails',
  (_, source) => {
    expectStopped(source, 'failed');
  },
);

it.each(sources)('stops before writing an empty %s', (_, source) => {
  expectStopped(source, 'empty');
});

it('does not store null when Secrets Manager returns no password field', () => {
  expectStopped('master', 'missing');
});

it('asks the operator to run bootstrap again when the shell strips the whole master password', () => {
  expectStopped('master', 'newline');
});

it('does not overwrite the client secret when Cognito returns None', () => {
  expectStopped('client', 'missing');
});

it('does not store a Cognito client secret shorter than the API accepts', () => {
  expectStopped('client', 'short');
});

it('still rotates both passwords, sets up the database and writes the sign-in settings on success', () => {
  const run = bootstrap('none');
  expect(run.status).toBe(0);
  expect(run.events).toEqual(
    expect.arrayContaining([
      'put /tinnox-cms/test/migrator/DATABASE_MIGRATOR_URL',
      'put /tinnox-cms/test/api/DATABASE_URL',
      'put /tinnox-cms/test/tmp/master-password',
      'sent',
      'put /tinnox-cms/test/api/SESSION_SECRET',
      'put /tinnox-cms/test/api/OIDC_CLIENT_SECRET',
      'put /tinnox-cms/test/api/OIDC_POST_LOGOUT_REDIRECT_URI',
    ]),
  );
  expect(run.events.at(-1)).toBe('finished');
});
