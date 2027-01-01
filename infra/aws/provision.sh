#!/usr/bin/env bash
# Runs TINNOX's membership provisioning tool (scripts/provision-member.ts) against a
# deployed environment. A person runs it in AWS CloudShell, from a checkout of the
# commit that is released, with their own rights:
#
#   infra/aws/provision.sh test --help
#   infra/aws/provision.sh test org-create --org-name 'Example' --timezone Australia/Sydney \
#       --owner 'pat@example.com=Pat Example' --request-ref R-1 --executed-by pat --try-out
#
#   infra/aws/provision.sh test player-update --help
#   infra/aws/provision.sh test org-feature --help
#   infra/aws/provision.sh test org-delete --help
#
# The first argument is the environment; everything after it goes to the tool unchanged.
# After `player-update` it goes to TINNOX's player-update tool (scripts/player-update.ts,
# docs/linux-player-update-design.md section 14.2) instead, and after `org-feature` to the
# per-organisation feature switch (scripts/org-feature.ts, docs/portal-v2/stage-c-web-pages.md
# section 4.2), and after `org-delete` to the deletion of a departed customer's data
# (scripts/org-delete.ts; follow the runbook in infra/aws/README.md section 6). None of the
# three uses your AWS credentials. After a restore, `--restored-host <host>` directly after the
# command (`org-delete --restored-host <host> plan`, `licence-end --restored-host <host>`) reaches
# the restored database instead of the stack's, once the migrator's connection string names it.
# A username is the person's e-mail address, and their account must exist in the user
# pool first (Cognito console, or `aws cognito-idp admin-create-user`).
#
# The tool is never run on the API's server (docs/portal-v2/stage-c.md, section 8.2). It
# runs here, in a container built from this checkout, and reaches the database through a
# Session Manager port forward that passes through the server without running anything
# on it. It uses, for as long as it runs and no longer:
#   - the migrator's connection string, read from Parameter Store with your rights;
#   - your temporary AWS credentials, to look the person up in the user pool
#     (cognito-idp:AdminGetUser).
# Both are in the container's environment in this CloudShell only; nothing is written to
# Parameter Store, to the server or to the repository.
set -Eeuo pipefail
umask 077

usage() {
  sed -n '2,24p' "$0" | sed 's/^# \{0,1\}//'
  exit 64
}

environment=${1:-}
[[ $environment =~ ^[a-z][a-z0-9]{1,11}$ ]] || usage
shift
[ "$#" -ge 1 ] || usage

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
repository=$(cd "$here/../.." && pwd)
readonly here repository
readonly STACK="tinnox-cms-$environment"
readonly PARAMETERS="/tinnox-cms/$environment"
readonly IMAGE=tinnox-cms-provision:local

restored_host=''
if [ "${2:-}" = --restored-host ]; then
  restored_host=${3:-}
  [[ $restored_host =~ ^[a-z0-9][a-z0-9.-]*$ ]] || usage
  tool=$1
  shift 3
  set -- "$tool" "$@"
fi
readonly restored_host

say() { printf '%s\n' "$*" >&2; }
fail() {
  say "FAILED: $*"
  exit 1
}

for tool in aws docker session-manager-plugin; do
  command -v "$tool" >/dev/null || fail "$tool is not installed (AWS CloudShell has it)"
done

output_of() {
  local value
  value=$(aws cloudformation describe-stacks --stack-name "$1" \
    --query "Stacks[0].Outputs[?OutputKey=='$2'].OutputValue" --output text)
  [ -n "$value" ] && [ "$value" != None ] || fail "stack $1 has no output $2"
  printf '%s' "$value"
}

migrator_url() {
  aws ssm get-parameter --name "$PARAMETERS/migrator/DATABASE_MIGRATOR_URL" \
    --with-decryption --query Parameter.Value --output text ||
    fail "could not read the migrator's connection string from Parameter Store: your sign-in may not have the right to read it, or bootstrap.sh has not run for this environment; the AWS error is above"
}

instance=$(output_of "$STACK" ServerInstanceId)
database_host=$(output_of "$STACK-database" DatabaseHost)
database_port=$(output_of "$STACK-database" DatabasePort)
issuer=$(output_of "$STACK-identity" Issuer)
if [ -n "$restored_host" ]; then
  # The host of postgresql://user:password@host:port/database; nothing else of it is kept.
  named_host=$(migrator_url | sed 's#^.*@##; s#[:/?].*$##')
  [ "$named_host" = "$restored_host" ] ||
    fail "the migrator's connection string names another host than --restored-host: put the restored host in both connection strings first (infra/aws/README.md, \"Deleting a departed customer's data\")"
  database_host=$restored_host
fi

say "Environment $environment, commit $(git -C "$repository" rev-parse --short HEAD 2>/dev/null || echo unknown)"
say 'Building the provisioning image from this checkout ...'
# Run by the id this build prints, never by the tag: another checkout on this machine may
# move the tag meanwhile. If Docker then drops this image, the run stops (--pull never).
image=$(docker build --quiet --file "$repository/apps/api/Dockerfile" --target provision \
  --tag "$IMAGE" "$repository")
readonly image

# The port forward: this machine's port to the database, through the server. The
# connection string names the database's own host name, which the container is told is
# this machine, so the certificate is still checked against that name.
work=$(mktemp -d)
readonly work
forward=''
trap '
  if [ -n "$forward" ]; then
    kill -- "-$forward" 2>/dev/null || true
  fi
  rm -rf -- "$work"
' EXIT

if (exec 3<>"/dev/tcp/127.0.0.1/$database_port") 2>/dev/null; then
  fail "port $database_port is already in use on this machine"
fi
say "Opening a port forward to the database through server $instance ..."
setsid bash -s -- "$instance" "$database_host" "$database_port" >"$work/forward.log" 2>&1 <<'FORWARD' &
tail -f /dev/null | aws ssm start-session --target "$1" \
  --document-name AWS-StartPortForwardingSessionToRemoteHost \
  --parameters "host=$2,portNumber=$3,localPortNumber=$3"
FORWARD
forward=$!
opened=0
for _ in $(seq 1 30); do
  if (exec 3<>"/dev/tcp/127.0.0.1/$database_port") 2>/dev/null; then
    opened=1
    break
  fi
  kill -0 "$forward" 2>/dev/null || break
  sleep 1
done
[ "$opened" = 1 ] || fail "the port forward did not open: $(tail -n 3 "$work/forward.log" | tr '\n' ' ')"

# Provisioning gets the issuer and your AWS credentials; the other tools only the migrator's
# connection string, and org-delete the name of the environment, which it shows.
tool=(--env PROVISION_IDP_ISSUER --env AWS_ACCESS_KEY_ID --env AWS_SECRET_ACCESS_KEY
  --env AWS_SESSION_TOKEN "$image")
if [ "$1" = player-update ]; then
  shift
  tool=(--entrypoint node "$image" --disable-warning=ExperimentalWarning scripts/player-update.ts)
elif [ "$1" = org-feature ]; then
  shift
  tool=(--entrypoint node "$image" --disable-warning=ExperimentalWarning scripts/org-feature.ts)
elif [ "$1" = org-delete ]; then
  shift
  tool=(--env "ORG_DELETE_ENVIRONMENT=$environment" --entrypoint node "$image"
    --disable-warning=ExperimentalWarning scripts/org-delete.ts)
fi
status=0
(
  # The outer || disables errexit inside this subshell.
  DATABASE_MIGRATOR_URL=$(migrator_url) || exit 1
  [ -n "$DATABASE_MIGRATOR_URL" ] && [ "$DATABASE_MIGRATOR_URL" != None ] ||
    fail "Parameter Store returned no connection string for the migrator"
  eval "$(aws configure export-credentials --format env)"
  export DATABASE_MIGRATOR_URL PROVISION_IDP_ISSUER="$issuer"
  run_options=(--rm --interactive --pull never)
  if [ -t 0 ] && [ -t 1 ]; then run_options+=(--tty); fi
  docker run "${run_options[@]}" --network host \
    --add-host "$database_host:127.0.0.1" \
    --read-only --user 10002:10002 --cap-drop ALL --security-opt no-new-privileges:true \
    --tmpfs /tmp:rw,noexec,nosuid,nodev,size=16m \
    --env DATABASE_MIGRATOR_URL "${tool[@]}" "$@"
) || status=$?
exit "$status"
