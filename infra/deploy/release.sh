#!/usr/bin/env bash
# Releases one commit of TINNOX CMS on a server (docs/deployment-plan-2026-11-24.md,
# section 3.5, item 6). It runs as root on the server, started by the release document of
# infra/aws/environment.yml, which takes this file and compose.yml out of the release
# image of the commit and sets the variables below. Nothing else starts it.
#
# What it does, in this order:
#   1. pulls the commit's images and clears the migration container name before anything stops;
#   2. writes the API's settings file from Parameter Store, and refuses a value that the
#      settings file could change on the way (see write_api_settings), and takes the switch
#      for PDF documents from it for the media worker (see export_documents_switch), and
#      reads the switches for web pages, directories, manifest versions 8 and 9 and licence
#      holds, which the API takes from that same file (see check_web_pages_switch,
#      check_directory_switch, check_manifest_v8_switch, check_manifest_v9_switch and
#      check_licence_holds_switch);
#      and has the new API judge all of its settings as its own start does, so that a wrong one
#      ends the release with the running API and data fetcher as they were (see
#      check_api_settings);
#      and asks the migration runner whether it would refuse this database before its first
#      file, such as one with a migration this commit lacks, with the same ending (a commit from
#      before CMS-325 runs its own script, which has no such check); it applies nothing, so a
#      migration that fails only when applied still fails in step 3 (see check_migrations);
#      and removes the data fetcher if there is one (CMS-3): every release makes it anew or
#      leaves none, so none runs unproved while a release is under way or after one that
#      failed; and, where weather is switched on, checks that the rules loaded in the
#      server's firewall around the data fetcher are this release's, writes the data
#      fetcher's settings file, which holds its one parameter and no setting of the API's, and
#      pulls its image (see check_weather_switch, remove_data_fetcher,
#      check_data_fetcher_firewall, write_data_fetcher_settings and prepare_data_fetcher).
#      Everything about weather that can be refused is refused here, before anything stops;
#   3. stops the API, runs the migrations with the migrator's connection string, which
#      only the migration container is given (here and for the check in step 2), and starts
#      everything again;
#   4. waits until the API's dependencies answer (/readyz);
#   5. requires that the media worker can confine its parsers: one that cannot refuses every
#      upload and looks healthy (see check_media_worker);
#   6. where weather is on, makes the data fetcher's container without starting it, proves its
#      network box with the data fetcher's own self-test in a one-off container on the same
#      network, and only then has the server's unit start it (see create_data_fetcher,
#      prove_and_start_data_fetcher). No data fetcher that outlasts the release is started
#      before its proof, so a release that is ended at any moment, however, leaves none running
#      unproved: what it can leave is the container, made and never started, which the next
#      release removes first. Docker never starts this container by itself. The release then
#      waits until the started container says it is healthy, which it does once it has written
#      its table. The data fetcher's compose file is no part of step 3, so trouble with weather
#      cannot keep the API from starting. If step 6 fails, the container is removed and the
#      rest of the release is live.
#
# If a migration fails the API stays stopped: the schema is then between two releases,
# and neither the old code nor the new one is known to be right for it. The portal and
# the player still load; every request to the API fails until a release succeeds. A TERM or HUP
# from the stop of the API until the new one answers ends the release after the command that is
# running, with the API as that command left it: the log says whether one runs.
# If step 5 fails the new release is live and recorded as the current one; the worker then
# refuses uploads, unless the server was only too busy for its self-test.
# If step 6 fails the new release is live too, and there is no data fetcher until a release
# succeeds.
#
# It prints no setting and no secret. Its output goes back to whoever started the release
# and into /var/log/tinnox-release.log.
set -Eeuo pipefail
umask 077

: "${TINNOX_ENV:?the environment name is required}"
: "${TINNOX_REGION:?the AWS Region is required}"
: "${TINNOX_REGISTRY:?the image registry is required}"
: "${TINNOX_TAG:?the commit to release is required}"
: "${PORTAL_HOST:?the portal host name is required}"
: "${PLAYER_HOST:?the player host name is required}"
: "${MAP_HOST:?the map host name is required}"

# Systems Manager starts commands without HOME; Docker finds the registry sign-in helper
# through it (set in the server set-up).
export HOME=/root
export AWS_DEFAULT_REGION="$TINNOX_REGION"

readonly PROJECT=tinnox-cms-deploy
readonly SETTINGS_DIR=/etc/tinnox
readonly API_ENV_FILE="$SETTINGS_DIR/api.env"
# The data fetcher's own settings file (CMS-3): never the API's, and the API never reads it.
readonly DATA_FETCHER_ENV_FILE="$SETTINGS_DIR/data-fetcher.env"
# Where data-fetcher/install.sh put the firewall around the data fetcher, once, by hand.
readonly FIREWALL_DIR=/etc/tinnox/data-fetcher
readonly SYSTEMD_DIR=/etc/systemd/system
# The unit that starts the data fetcher's container, and the container's name
# (data-fetcher/tinnox-data-fetcher.service, compose.data-fetcher.yml).
readonly DATA_FETCHER_UNIT=tinnox-data-fetcher.service
readonly DATA_FETCHER_CONTAINER=tinnox-cms-data-fetcher
readonly RELEASES_DIR=/var/lib/tinnox/releases
readonly PARAMETERS="/tinnox-cms/$TINNOX_ENV"
readonly KEEP_RELEASES=5
# Where the migrator's connection string rests while the migrations run: memory, not disk.
# Another directory is only for a rehearsal off the server.
readonly RUN_DIR=${TINNOX_RUN_DIR:-/run}

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
readonly here

# A stop sent to the process group also reaches tee. Keep it reading until finish closes
# the pipe so logging the failure cannot kill the release shell with SIGPIPE.
exec > >(trap '' TERM HUP; tee -a /var/log/tinnox-release.log) 2>&1
readonly tee_pid=$!

log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
fail() {
  log "FAILED: $*"
  exit 1
}

# The EXIT trap runs even if we failed to take the release lock. Only clean up the file this
# release is working on, first for the API, then the data fetcher, then the migrator.
cleanup_file=''

# What is said about the API on failure comes from its real state, not from how far the
# script got. The last lines must not be lost, so the script waits for tee before it ends, and a
# second TERM or HUP is ignored from here on.
#
# One line can still be wrong: a TERM to every process of the release during `docker stop` ends our
# command and not Docker's stop, so "an API container is running" can be true for up to 20 seconds
# only.
finish() {
  local status=$?
  trap '' TERM HUP
  if [ -n "$cleanup_file" ]; then
    rm -f "$cleanup_file" || true
  fi
  if [ "$status" -ne 0 ]; then
    log "release of $TINNOX_TAG did not finish (exit $status)"
    if [ -n "$(docker ps -q --filter "label=com.docker.compose.project=$PROJECT" \
      --filter label=com.docker.compose.service=api --filter status=running 2>/dev/null)" ]; then
      log 'an API container is running'
    else
      log 'no API container is running: it starts again with the next release that succeeds'
    fi
  fi
  exec >&- 2>&-
  wait "$tee_pid" 2>/dev/null || true
}
trap finish EXIT
trap 'log "error near line $LINENO"' ERR

[[ $TINNOX_TAG =~ ^[0-9a-f]{40}$ ]] || fail 'the tag is not a full commit id'
[[ $TINNOX_ENV =~ ^[a-z][a-z0-9]{1,11}$ ]] || fail 'the environment name is not valid'

# One release at a time. The release document takes this lock before it unpacks the
# release and hands it on as descriptor 9; started any other way, the script takes it.
if ! { true >&9; } 2>/dev/null; then
  exec 9>/run/tinnox-release.lock
fi
flock -n 9 || fail 'another release is running'

export API_IMAGE="$TINNOX_REGISTRY/tinnox-cms/api:$TINNOX_TAG"
export WEB_IMAGE="$TINNOX_REGISTRY/tinnox-cms/web:$TINNOX_TAG"
export WORKER_IMAGE="$TINNOX_REGISTRY/tinnox-cms/media-worker:$TINNOX_TAG"
readonly RELEASE_IMAGE="$TINNOX_REGISTRY/tinnox-cms/release:$TINNOX_TAG"
export DATA_FETCHER_IMAGE="$TINNOX_REGISTRY/tinnox-cms/data-fetcher:$TINNOX_TAG"
export PORTAL_HOST PLAYER_HOST MAP_HOST API_ENV_FILE DATA_FETCHER_ENV_FILE
# Set by check_weather_switch.
WEATHER=off
# The only environments in which weather may be switched on. Michael, 27 December 2026 (DEC-57):
# only on the test server until the firewall around the data fetcher is proven there and he has
# seen the result. Adding an environment here is a change of its own, with his yes.
readonly WEATHER_ENVIRONMENTS=' test '

# The settings file is read in two ways. Docker Compose, which starts the API (`env_file`),
# treats quotes, "$", "#", a backslash and spaces in a value specially; `docker run --env-file`,
# which checks the settings first (check_api_settings), takes them as they stand. Rather than
# quote, a value may only contain characters that both pass through unchanged; a setting outside
# that set is refused by name, so what is checked and what the API reads are exactly what
# Parameter Store holds. Secrets made by infra/aws/bootstrap.sh are hexadecimal, and URLs fit.
write_api_settings() {
  local prefix="$PARAMETERS/api/" listing name value key tmp count=0
  local safe='^[A-Za-z0-9_.:/@?&=%+,~-]+$'
  listing=$(aws ssm get-parameters-by-path --path "$prefix" --with-decryption \
    --query 'Parameters[].[Name,Value]' --output text) ||
    fail "could not read the parameters under $prefix"
  [ -n "$listing" ] || fail "no parameter under $prefix: run infra/aws/bootstrap.sh first"
  mkdir -p "$SETTINGS_DIR"
  # A killed release may have left a partial file. Keep api.env until the rename succeeds.
  rm -f "$SETTINGS_DIR"/api.env.*
  tmp=$(mktemp "$SETTINGS_DIR/api.env.XXXXXX")
  cleanup_file=$tmp
  while IFS=$'\t' read -r name value; do
    # A value of more than one line reads as a second record: its text is never printed.
    if [[ $name != "$prefix"* ]]; then
      rm -f "$tmp"
      fail "a parameter under $prefix has a value of more than one line"
    fi
    key=${name#"$prefix"}
    if ! [[ $key =~ ^[A-Z][A-Z0-9_]*$ ]]; then
      rm -f "$tmp"
      fail "parameter $name: the last part must be a setting name in capitals"
    fi
    # The volumes, the edge and the readiness check expect the image's own values, and the check of
    # the settings opens no port and no folder, so it would not see a wrong one. Nor would it see a
    # wrong NODE_ENV: with "development" or "test" the API drops its production-only rules, in that
    # check too.
    case "$key" in
      API_HOST | API_PORT | MEDIA_ROOT | MEDIA_JOBS_DIR | NODE_ENV)
        rm -f "$tmp"
        fail "parameter $name: the image sets it, so remove the parameter"
        ;;
    esac
    if ! [[ $value =~ $safe ]]; then
      rm -f "$tmp"
      fail "parameter $name: its value is empty or has a character the settings file cannot carry unchanged"
    fi
    printf '%s=%s\n' "$key" "$value" >>"$tmp"
    count=$((count + 1))
  done <<<"$listing"
  if ! grep -q '^DATABASE_URL=' "$tmp"; then
    rm -f "$tmp"
    fail "parameter ${prefix}DATABASE_URL is missing"
  fi
  chmod 0600 "$tmp"
  mv -f "$tmp" "$API_ENV_FILE"
  cleanup_file=''
  log "wrote $count settings for the API"
}

# PDF documents (CMS-17) are switched on per environment by one setting,
# MEDIA_DOCUMENTS_ENABLED=true under the API's parameters, and only after the worker's
# self-test has passed on this server (docs/portal-v2/stage-c-documents.md section 5.2). The
# worker has no settings file of its own, so compose.yml takes the switch from here; anything
# but exactly "true" is off.
export_documents_switch() {
  MEDIA_DOCUMENTS_ENABLED=false
  if grep -qx 'MEDIA_DOCUMENTS_ENABLED=true' "$API_ENV_FILE"; then
    MEDIA_DOCUMENTS_ENABLED=true
  fi
  export MEDIA_DOCUMENTS_ENABLED
  log "documents are switched $([ "$MEDIA_DOCUMENTS_ENABLED" = true ] && echo on || echo off)"
}

# Web pages on screens (CMS-18) are switched on per environment by one setting,
# WEB_PAGES_ENABLED=true under the API's parameters (docs/portal-v2/stage-c-web-pages.md
# section 4.2); an organisation also needs its own flag, which TINNOX staff set with
# scripts/org-feature.ts. The API reads the setting from its settings file, so nothing is
# exported here: this says in the release log which way the switch is, and refuses, before
# anything stops, a value the API would refuse to start with (anything but "true" or
# "false"), and the end-to-end stack's suffix, which no deployment may have.
check_web_pages_switch() {
  local value
  if grep -q '^WEB_PAGES_TEST_SUFFIX=' "$API_ENV_FILE"; then
    fail "parameter $PARAMETERS/api/WEB_PAGES_TEST_SUFFIX is set: it is for the end-to-end stack only"
  fi
  value=$(sed -n 's/^WEB_PAGES_ENABLED=//p' "$API_ENV_FILE")
  case "$value" in
    true) log 'web pages are switched on for this environment' ;;
    '' | false) log 'web pages are switched off for this environment' ;;
    *) fail "parameter $PARAMETERS/api/WEB_PAGES_ENABLED must be true or false" ;;
  esac
}

# The Directory app (CMS-142) is switched on per environment by one setting,
# DIRECTORY_APPS_ENABLED=true under the API's parameters, once the environment's players read
# manifest version 7 (docs/portal-v2/directory-app-plan.md section 11). As for web pages, the
# API reads it from its settings file: this logs which way it is and refuses, before anything
# stops, a value the API would refuse to start with.
check_directory_switch() {
  local value
  value=$(sed -n 's/^DIRECTORY_APPS_ENABLED=//p' "$API_ENV_FILE")
  case "$value" in
    true) log 'directories are switched on for this environment' ;;
    '' | false) log 'directories are switched off for this environment' ;;
    *) fail "parameter $PARAMETERS/api/DIRECTORY_APPS_ENABLED must be true or false" ;;
  esac
}

# What only manifest version 8 carries (CMS-199: the dates of schedule events; CMS-200: the text
# app's new settings) is switched on per environment by one setting, MANIFEST_V8_ENABLED=true under
# the API's parameters, once the environment's players read version 8
# (docs/security/operations-and-release-checklist.md section 7.5). As for directories, this logs
# which way it is and refuses, before anything stops, a value the API would refuse to start with.
check_manifest_v8_switch() {
  local value
  value=$(sed -n 's/^MANIFEST_V8_ENABLED=//p' "$API_ENV_FILE")
  case "$value" in
    true) log 'manifest version 8 is switched on for this environment' ;;
    '' | false) log 'manifest version 8 is switched off for this environment' ;;
    *) fail "parameter $PARAMETERS/api/MANIFEST_V8_ENABLED must be true or false" ;;
  esac
}

# What only manifest version 9 carries (CMS-203: a layout in a schedule) is switched on the same
# way by MANIFEST_V9_ENABLED=true, once the environment's players read version 9
# (docs/portal-v2/schedule-layouts.md section 5.3). It needs version 8: the API does not start with
# version 9 on and version 8 off, so this refuses that too before anything stops.
check_manifest_v9_switch() {
  local value version8
  value=$(sed -n 's/^MANIFEST_V9_ENABLED=//p' "$API_ENV_FILE")
  version8=$(sed -n 's/^MANIFEST_V8_ENABLED=//p' "$API_ENV_FILE")
  case "$value" in
    true)
      [ "$version8" = true ] ||
        fail "parameter $PARAMETERS/api/MANIFEST_V9_ENABLED is true, so $PARAMETERS/api/MANIFEST_V8_ENABLED must be true too"
      log 'manifest version 9 is switched on for this environment'
      ;;
    '' | false) log 'manifest version 9 is switched off for this environment' ;;
    *) fail "parameter $PARAMETERS/api/MANIFEST_V9_ENABLED must be true or false" ;;
  esac
}

# Licence holds are switched off for the whole environment by one setting,
# LICENCE_HOLDS_OFF=true under the API's parameters (docs/licence-email-phase-design.md section
# 6.9), which staff may set in a hurry. As for web pages, the API reads it from its settings file:
# this logs which way it is and refuses, before anything stops, a value the API would refuse to
# start with. Nothing here means the setting is absent: write_api_settings has refused an empty one.
check_licence_holds_switch() {
  local value
  value=$(sed -n 's/^LICENCE_HOLDS_OFF=//p' "$API_ENV_FILE")
  case "$value" in
    true) log 'licence holds are off for this environment' ;;
    '' | false) log 'licence holds are on for this environment' ;;
    *) fail "parameter $PARAMETERS/api/LICENCE_HOLDS_OFF must be true or false" ;;
  esac
}

# Weather (CMS-3; docs/portal-v2/stage-c-outside-data-apps.md section 6) is switched on per
# environment by one setting, WEATHER_APP_ENABLED=true under the API's parameters; an organisation
# also needs its own flag. The same setting decides whether the data fetcher runs at all: off
# means no container and no outbound request. As for web pages, this logs which way it is and
# refuses, before anything stops, a value that is neither.
check_weather_switch() {
  local value
  value=$(sed -n 's/^WEATHER_APP_ENABLED=//p' "$API_ENV_FILE")
  case "$value" in
    true)
      [[ $WEATHER_ENVIRONMENTS == *" $TINNOX_ENV "* ]] ||
        fail "parameter $PARAMETERS/api/WEATHER_APP_ENABLED is true, but weather may be switched on only in the test environment until the firewall around the data fetcher is proven there and Michael has seen the result (DEC-57). Set it to false"
      WEATHER=on
      log 'weather is switched on for this environment: the data fetcher runs'
      ;;
    '' | false)
      WEATHER=off
      log 'weather is switched off for this environment: no data fetcher'
      ;;
    *) fail "parameter $PARAMETERS/api/WEATHER_APP_ENABLED must be true or false" ;;
  esac
}

# Would the new API start with this environment's settings? It is asked itself, before anything
# stops (docs/licence-stripe-design.md section 14, slice P9): one run of its image judges them as
# every start does, and by one rule more: with payments through Stripe on, there must be somebody
# to tell of a refused one (apps/api/src/main.ts, --check-settings). It prints the names of the
# settings that are wrong, never a value, and that goes to the release log. It opens nothing, so
# it has no network and no volume, and it has the limits of the migration run. It is given what
# compose.yml gives the API: the settings file, and the entries of `environment:`, which
# scripts/lib/release-switches.test.ts compares with these. Not by `docker compose run`: the API
# has a fixed address in its network, and the running container holds it.
check_api_settings() {
  log 'the new API checks its settings, before anything stops'
  docker run --rm --name tinnox-cms-check-settings --network none \
    --read-only --user 10002:10002 --cap-drop ALL --security-opt no-new-privileges:true \
    --pids-limit 128 --memory 512m \
    --tmpfs /tmp:rw,noexec,nosuid,nodev,size=16m \
    --env-file "$API_ENV_FILE" --env TRUST_PROXY=172.30.0.2 \
    "$API_IMAGE" --check-settings ||
    fail "the API's settings, the parameters under $PARAMETERS/api/, did not pass the check (exit $?): see the lines above. Nothing was stopped"
}

# The data fetcher is the one process that fetches from outside, and the server's firewall is
# what keeps it, should it be taken over, from the database and the server's own network
# (section 5.4, rule 11). A person installs that firewall once (data-fetcher/install.sh). A
# release with weather on goes no further, before anything stops, unless the unit and the timer
# that keeps its address sets are active, the files and units on the server are this release's
# own (the unit that starts the data fetcher among them), and the rules loaded in the kernel
# are those of this release's file (data-fetcher/loaded-rules.sh lists both and compares them: an active unit proves no
# rule). The data fetcher's old container is already gone by then (remove_data_fetcher), so a
# release that stops here leaves none running behind a wall it found wrong. It then empties the set of the provider's
# addresses and fills both address sets anew; if the filling fails the release goes on: with
# sets that are empty the data fetcher reaches nothing, and its self-test says so.
check_data_fetcher_firewall() {
  [ "$WEATHER" = on ] || return 0
  local file why
  local again='run data-fetcher/install.sh of this release on the server (infra/aws/README.md, section 6)'
  systemctl is-active --quiet tinnox-data-fetcher-firewall.service ||
    fail "weather is switched on, but the firewall around the data fetcher is not active: $again"
  systemctl is-active --quiet tinnox-data-fetcher-addresses.timer ||
    fail "the timer that keeps the data fetcher's firewall addresses is not active: $again"
  for file in firewall.nft addresses.sh loaded-rules.sh; do
    cmp -s "$here/data-fetcher/$file" "$FIREWALL_DIR/$file" ||
      fail "the server's $file for the data fetcher is not this release's: $again"
  done
  for file in tinnox-data-fetcher-firewall.service tinnox-data-fetcher-addresses.service \
    tinnox-data-fetcher-addresses.timer "$DATA_FETCHER_UNIT"; do
    cmp -s "$here/data-fetcher/$file" "$SYSTEMD_DIR/$file" ||
      fail "the server's unit $file is not this release's: $again"
  done
  # loaded-rules.sh prints one sentence of its own, never an address.
  why=$(bash "$here/data-fetcher/loaded-rules.sh" "$here/data-fetcher/firewall.nft" 2>/dev/null) ||
    fail "the firewall rules loaded on this server are not this release's (${why:-the comparison did not run}): $again"
  # The provider's set starts empty at every release, so nothing put there by hand, with or
  # without a time limit, outlives a release. No data fetcher is running now to miss it.
  nft flush set inet tinnox_data_fetcher provider ||
    fail "the firewall's set of the provider's addresses could not be emptied: $again"
  if "$FIREWALL_DIR/addresses.sh" >/dev/null 2>&1; then
    log 'the firewall around the data fetcher is loaded and is this release'"'"'s'
  else
    log 'WARNING: the firewall is loaded, but the addresses the data fetcher may reach could not be filled: it reaches nothing until they are'
  fi
}

# The data fetcher has one parameter, its provider's key, under a path of its own: nothing
# under the API's path reaches it, and nothing of its own reaches the API. Any other parameter
# there is refused by name, the test-only one first: a stray line must not be able to change
# how the data fetcher connects (apps/data-fetcher/src/config.ts refuses the same again). The
# file also names what the self-test must find unreachable: the server's own address, where the
# edge listens, and the database. With weather off there is no file.
#
# The temporary file becomes data-fetcher.env on success. We remove it on a failed write
# or in the EXIT trap if the release stops. A stop that kills mktemp before it prints the
# name can leave an empty file with no key. The next release to reach this function removes
# it and any file left by SIGKILL or power loss, even with weather off.
write_data_fetcher_settings() {
  rm -f "$DATA_FETCHER_ENV_FILE" "$SETTINGS_DIR"/data-fetcher.env.*
  [ "$WEATHER" = on ] || return 0
  local prefix="$PARAMETERS/data-fetcher/" listing name value key='' database own tmp
  listing=$(aws ssm get-parameters-by-path --path "$prefix" --with-decryption \
    --query 'Parameters[].[Name,Value]' --output text) ||
    fail "could not read the parameters under $prefix"
  while IFS=$'\t' read -r name value; do
    [ -n "$name" ] || continue
    # A value of more than one line reads as a second record: its text is never printed.
    [[ $name == "$prefix"* ]] || fail "a parameter under $prefix has a value of more than one line"
    case "${name#"$prefix"}" in
      WEATHER_API_KEY)
        [[ $value =~ ^[A-Za-z0-9]{8,64}$ ]] ||
          fail "parameter $name is not a key of letters and digits"
        key=$value
        ;;
      DATA_FETCHER_TEST_FIXTURE)
        fail "parameter $name is set: it is for a test stack only, never for a deployment"
        ;;
      *) fail "parameter $name: the data fetcher takes one parameter, WEATHER_API_KEY" ;;
    esac
  done <<<"$listing"
  [ -n "$key" ] || fail "parameter ${prefix}WEATHER_API_KEY is missing"
  # host:port of the API's database, without its user, password or name.
  database=$(sed -n 's/^DATABASE_URL=//p' "$API_ENV_FILE" |
    sed -E 's#^[a-z]+://([^@/]*@)?([^:/?]+)(:([0-9]+))?([/?].*)?$#\2:\4#')
  [[ $database =~ ^[a-z0-9.-]+:[0-9]*$ ]] ||
    fail 'could not read the database host from the API settings'
  [[ $database != *: ]] || database="${database}5432"
  # The address this server sends from: a look at the routing table, no packet is sent.
  own=$(ip -4 route get 1.1.1.1 | sed -n 's/.* src \([0-9.]*\).*/\1/p')
  [[ $own =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || fail "could not tell the server's own address"
  # Bash waits for mktemp, chmod or mv to finish before handling a stop. As in
  # run_migrations, exit 143 so finish logs the failure and whether the API is running.
  trap 'exit 143' TERM HUP
  cleanup_file=$(mktemp "$SETTINGS_DIR/data-fetcher.env.XXXXXX")
  tmp=$cleanup_file
  if ! {
    printf 'WEATHER_API_KEY=%s\nDATA_FETCHER_MUST_NOT_REACH=%s:443,%s\n' "$key" "$own" "$database" >"$tmp" &&
      chmod 0600 "$tmp" &&
      mv -f "$tmp" "$DATA_FETCHER_ENV_FILE"
  }; then
    rm -f "$tmp"
    cleanup_file=''
    fail "could not write the data fetcher's settings file"
  fi
  cleanup_file=''
  trap - TERM HUP
  log 'wrote the settings for the data fetcher'
}

# The last things about weather that can fail before anything stops: its image, and its compose
# file read together with the main one (a missing variable, a file Compose will not take).
prepare_data_fetcher() {
  [ "$WEATHER" = on ] || return 0
  docker pull --quiet "$DATA_FETCHER_IMAGE" >/dev/null
  docker compose --project-name "$PROJECT" --file "$here/compose.yml" \
    --file "$here/compose.data-fetcher.yml" config --quiet ||
    fail "Compose does not take the data fetcher's file with this release's settings"
  log 'pulled the data fetcher image'
}

container_of() {
  docker ps -aq --filter "label=com.docker.compose.project=$PROJECT" \
    --filter "label=com.docker.compose.service=$1"
}

# An interruption between Docker create and start can leave the name taken despite --rm.
# Never use --force here. A previous release's migration may still be running. If the name
# is still taken, refuse this release before stopping the API.
remove_previous_migration_container() {
  local remaining
  docker rm tinnox-cms-migrate >/dev/null 2>&1 || true
  remaining=$(docker ps -aq --filter 'name=^/tinnox-cms-migrate$') ||
    fail 'could not check for a previous migration container'
  [ -z "$remaining" ] || fail 'a previous migration is still running or its container could not be removed'
}

stop_api() {
  local id
  id=$(container_of api)
  [ -n "$id" ] || return 0
  # shellcheck disable=SC2086  # one id per line, each its own argument
  docker stop --time 20 $id >/dev/null
  log 'stopped the API'
}

# Starts the release image's migration runner: $1 is what to say if it fails, the rest are its
# arguments. The caller defers TERM and HUP.
#
# The migrator's connection string goes to this one container as a file in /run (memory).
# We remove it when the runner ends, or in the EXIT trap on failure. After SIGKILL,
# the next release to reach this step or a server restart removes it. We keep the string out
# of arguments and the environment because Docker stores the environment in plain text on
# the data disk, which the nightly snapshots copy.
run_migrator() {
  local file="$RUN_DIR/tinnox-migrator-url" status=0 why=$1
  shift
  cleanup_file=$file
  rm -f "$file"
  (
    umask 077
    aws ssm get-parameter --name "$PARAMETERS/migrator/DATABASE_MIGRATOR_URL" \
      --with-decryption --query Parameter.Value --output text >"$file"
  ) || {
    rm -f "$file"
    fail "could not read the parameter $PARAMETERS/migrator/DATABASE_MIGRATOR_URL"
  }
  chown 10002:10002 "$file"
  chmod 0400 "$file"
  # --mount refuses a missing file. --volume would create a directory in its place.
  docker run --rm --name tinnox-cms-migrate \
    --read-only --user 10002:10002 --cap-drop ALL --security-opt no-new-privileges:true \
    --pids-limit 128 --memory 512m \
    --tmpfs /tmp:rw,noexec,nosuid,nodev,size=16m \
    --mount "type=bind,source=$file,target=/run/secrets/migrator-url,readonly" \
    --env DATABASE_MIGRATOR_URL_FILE=/run/secrets/migrator-url \
    "$RELEASE_IMAGE" "$@" || status=$?
  rm -f "$file"
  cleanup_file=''
  [ "$status" -eq 0 ] || fail "$why (exit $status)"
}

# Would the migration runner refuse this database before it applies anything? It is asked while
# the API still runs: its login and role, the recorded history against this release's files (one
# missing, one changed, one numbered too low) and, with nothing pending, the schema invariants
# (checkMigrations, packages/db/src/migrate.ts). It changes nothing and tries no pending file, so
# passing does not say that a pending migration will apply. It ends by itself within two minutes.
check_migrations() {
  log 'checking the migrations against the database, before the API stops'
  # As in write_data_fetcher_settings: the container needs its file until Docker returns.
  trap 'exit 143' TERM HUP
  run_migrator 'the migration runner refuses this database: see the lines above. Nothing was stopped' --check
  trap - TERM HUP
}

run_migrations() {
  log 'running the migrations'
  run_migrator 'the migrations failed'
}

wait_until_ready() {
  local id attempt
  id=$(container_of api)
  [ -n "$id" ] || fail 'there is no API container after the start'
  for attempt in $(seq 1 30); do
    if docker exec "$id" node -e \
      "fetch('http://127.0.0.1:4000/readyz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" \
      2>/dev/null; then
      log "the API is ready (attempt $attempt)"
      return 0
    fi
    sleep 2
  done
  fail 'the API did not become ready within a minute: see its log in CloudWatch'
}

# Takes the data fetcher away: its unit is disabled and stopped, so nothing starts it again,
# and its containers (the lasting one and any one-off of a self-test) are removed by their name
# in the project. Fails if one is still there afterwards or Docker cannot say. Called first
# thing after the switch has been read as on or off and the API's settings are checked, while the
# old API still runs (a value that is neither, or a setting the API would refuse, ends the release
# before this and leaves the data fetcher as it was): a container
# that will not go refuses the release there, and cannot fail the start of the API later as an
# orphan. A server that never had weather has no such unit; that is no error.
remove_data_fetcher() {
  local id left state
  systemctl disable --now "$DATA_FETCHER_UNIT" >/dev/null 2>&1 || true
  # A unit that is still up, or on its way up (waiting to try again, or still comparing the
  # rules), would start the next container made under that name, before its proof. Only a unit
  # that is at rest passes. (A server that has no such unit answers "inactive"; one that has
  # no systemd at all answers nothing.)
  state=$(systemctl show --property ActiveState --value "$DATA_FETCHER_UNIT" 2>/dev/null) || true
  case "$state" in
    inactive | failed | '') ;;
    *) fail "the data fetcher's unit could not be stopped" ;;
  esac
  id=$(container_of data-fetcher) || fail 'Docker could not list the data fetcher container'
  [ -n "$id" ] || return 0
  # shellcheck disable=SC2086  # one id per line, each its own argument
  docker rm --force $id >/dev/null || true
  left=$(container_of data-fetcher) || fail 'Docker could not list the data fetcher container'
  [ -z "$left" ] || fail 'a data fetcher container could not be removed'
  log 'removed the data fetcher container'
}

# Compose with the main file and the data fetcher's, for its one service.
data_fetcher_compose() {
  docker compose --project-name "$PROJECT" --file "$here/compose.yml" \
    --file "$here/compose.data-fetcher.yml" "$@"
}

# Makes the data fetcher's container, its network and its volume, and starts nothing. This comes
# after the API is up and the release is recorded: the start of everything else is the same
# command with or without weather and names nothing of the data fetcher, so trouble with
# weather cannot fail it. With weather off nothing is made: what an earlier release left was
# removed before anything stopped. (tidy, before this, may have pruned an image over a week
# old, in a release that goes back that far: Compose then pulls it again here.)
create_data_fetcher() {
  remove_data_fetcher
  [ "$WEATHER" = on ] || return 0
  if ! data_fetcher_compose up --no-start --no-deps data-fetcher; then
    log 'the data fetcher could not be made. The rest of the release is live'
    remove_data_fetcher
    fail 'the data fetcher could not be made. The rest of the release is live'
  fi
  log 'made the data fetcher container: it is not started yet'
}

# Proves the data fetcher's network box, then starts it; never the other way round.
#
# The proof is the data fetcher's own self-test (apps/data-fetcher/src/self-test.ts), run in a
# one-off container of the same service: the same image, settings and network, so the same
# firewall rules judge it. It ends by itself within seconds, Docker removes it, and nothing
# restarts it. The server's own address, the database, the gateway and the metadata address
# must all be silent, and the provider reachable. The line it prints holds labels only, never
# an address.
#   - It passed: the server's unit is enabled and starts the lasting container. That unit
#     compares the loaded rules with their file before every start, and is the only thing that
#     ever starts this container.
#   - A place that must be silent ANSWERED ("answered"): the firewall does not hold. No second
#     try.
#   - Something could not be proved (the provider could not be reached, a name gave no address):
#     three tries.
# In every failing case the finding is logged first, then the container that was made is
# removed, and the release ends with an error; the API and the rest stay up. Because the
# lasting container is started only after the proof, a release that is ended in the middle, by
# any signal, leaves no data fetcher running that was not proved.
prove_and_start_data_fetcher() {
  [ "$WEATHER" = on ] || return 0
  local line='' attempt ended why health='' errors="$RUN_DIR/tinnox-data-fetcher-self-test.err"
  for attempt in 1 2 3; do
    [ "$attempt" = 1 ] || sleep 10
    ended=0
    line=$(timeout -k 10 90 docker compose --project-name "$PROJECT" --file "$here/compose.yml" \
      --file "$here/compose.data-fetcher.yml" \
      run --rm --no-deps -T data-fetcher --self-test </dev/null 2>"$errors" | tail -n 1) || ended=$?
    case "$line" in
      *'"event":"self_test","code":"ok"'*) break ;;
      *'"event":"self_test","code":"failed"'*'"answered":['*)
        log "the data fetcher reached a place it must not reach: its firewall does not hold: $line"
        remove_data_fetcher
        fail 'the firewall around the data fetcher does not hold. The data fetcher was not started and is removed; the rest of the release is live'
        ;;
      *'"event":"self_test","code":"failed"'*) ;;
      *)
        # 124 and 137 are what timeout answers when it had to end the command (137: by KILL).
        if [ "$ended" = 124 ] || [ "$ended" = 137 ]; then
          why='did not end within 90 seconds and was ended'
        else
          # What Compose, Docker or the data fetcher's settings said, cut to plain characters: a
          # settings error of the data fetcher names a setting and never shows a value.
          why="did not run: $(tail -n 1 "$errors" 2>/dev/null | tr -cd 'A-Za-z0-9 ._:,/-' | cut -c1-200)"
        fi
        log "the data fetcher's self-test $why"
        rm -f "$errors"
        remove_data_fetcher
        fail "the data fetcher's self-test ${why%%:*}. The data fetcher was not started and is removed; the rest of the release is live"
        ;;
    esac
  done
  rm -f "$errors"
  case "$line" in
    *'"event":"self_test","code":"ok"'*) log "the data fetcher's self-test passed (attempt $attempt)" ;;
    *)
      log "the data fetcher's self-test could not prove its network box in three tries: $line"
      remove_data_fetcher
      fail "the data fetcher's network box could not be proved. The data fetcher was not started and is removed; the rest of the release is live"
      ;;
  esac
  # Started is not enough: a data fetcher that ends a moment later, or cannot write its table,
  # was running at one look. Its health check (compose.data-fetcher.yml) says healthy once the
  # table is there, within seconds of a good start. Two minutes, as long as the start of
  # everything else may take.
  if systemctl enable --now "$DATA_FETCHER_UNIT" >/dev/null 2>&1; then
    for attempt in {1..24}; do
      health=$(docker inspect --format '{{.State.Health.Status}}' "$DATA_FETCHER_CONTAINER" 2>/dev/null) || true
      [ "$health" != healthy ] || break
      sleep 5
    done
  fi
  if [ "$health" != healthy ]; then
    log "the data fetcher was proved, but did not become healthy under its unit (it says: ${health:-nothing})"
    remove_data_fetcher
    fail 'the data fetcher did not start, and is removed. The rest of the release is live'
  fi
  log 'started the data fetcher: it is healthy'
}

# A worker that cannot confine its parsers refuses every upload, and its container still says
# healthy: that check asks only whether the worker is alive (docs/portal-v2/stage-c-documents.md
# section 5.2, "No mixed mode"). So the new container runs the worker's own self-test, and must
# pass what the worker asks for: confinement, and with documents on a PDF rendered under it. Its
# exit status does not say which of the two failed, so the line it prints is read. Three tries,
# because a busy server can make one time out; the worker tries again as well.
check_media_worker() {
  local id attempt said=''
  id=$(container_of media-worker)
  [ -n "$id" ] || fail 'there is no media worker container after the start'
  for attempt in 1 2 3; do
    [ "$attempt" = 1 ] || sleep 5
    said=$(docker exec "$id" node --disable-warning=ExperimentalWarning \
      apps/media-worker/src/main.ts --self-test 2>&1 | tail -n 1) || true
    case "$said" in
      *'"confined":true,"documents":true,'*) ;;
      *'"confined":true,"documents":false,'*) [ "$MEDIA_DOCUMENTS_ENABLED" != true ] || continue ;;
      *) continue ;;
    esac
    log 'the media worker can confine its parsers'
    return 0
  done
  log "the media worker's self-test: ${said:-it said nothing}"
  case "$said" in
    *'"confined":true,'*)
      log 'only PDF documents fail: to take images and videos, set MEDIA_DOCUMENTS_ENABLED to false and release again'
      ;;
  esac
  fail "the media worker's self-test did not pass in three tries, so it probably refuses every upload. The rest of the release is live. See the lines above, and the last worker_mode line of the worker's log"
}

tidy() {
  # Old release directories hold only the compose file and this script.
  find "$RELEASES_DIR" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\n' 2>/dev/null |
    sort -rn | tail -n +$((KEEP_RELEASES + 1)) | cut -d' ' -f2- |
    while IFS= read -r old; do rm -rf -- "$old"; done
  # Images no container uses and that are more than a week old.
  docker image prune --all --force --filter until=168h >/dev/null || true
}

log "release of $TINNOX_TAG to $TINNOX_ENV begins"

for image in "$RELEASE_IMAGE" "$API_IMAGE" "$WEB_IMAGE" "$WORKER_IMAGE"; do
  docker pull --quiet "$image" >/dev/null
done
log 'pulled the images'

remove_previous_migration_container
write_api_settings
export_documents_switch
check_web_pages_switch
check_directory_switch
check_manifest_v8_switch
check_manifest_v9_switch
check_licence_holds_switch
check_weather_switch
check_api_settings
check_migrations
remove_data_fetcher
check_data_fetcher_firewall
write_data_fetcher_settings
prepare_data_fetcher

# From here until the new API answers there may be no API. Bash waits for the command that is
# running before it handles a stop, and ends with a status that makes finish say so and report
# the API as that command left it. Without the trap the log would end with no word of either.
trap 'exit 143' TERM HUP
stop_api
run_migrations

docker compose --project-name "$PROJECT" --file "$here/compose.yml" \
  up --detach --remove-orphans --wait --wait-timeout 240
log 'started the containers'

wait_until_ready
trap - TERM HUP
printf '%s %s\n' "$TINNOX_TAG" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >"$RELEASES_DIR/current"
tidy
check_media_worker
create_data_fetcher
prove_and_start_data_fetcher
log "release of $TINNOX_TAG to $TINNOX_ENV finished"
