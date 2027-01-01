#!/usr/bin/env bash
# The API as it ships, tested (CMS-39). Run by the shipped-image job of .github/workflows/ci.yml.
#   scripts/image-check.sh
# Needs `npm ci`, `npm run setup`, jq, and PostgreSQL, Keycloak and Mailpit from
# infra/docker-compose.yml, healthy. Linux only: the API container uses the host's network, so
# it reaches PostgreSQL and Keycloak at the same loopback addresses as the browser-side client
# does (the issuer in a token must be the issuer the API discovered).
#
# It migrates and seeds the development database named in .env and listens on port 4000:
# run it on a CI runner, or on a machine whose development stack nobody else is using.
#
# What it does, each step with the images Deploy pushes, built by the same command
# (infra/deploy/build-image.sh):
#   1. builds the API, release and media worker images;
#   2. checks the migrations against the database and then applies them, with the release image,
#      started with release.sh's options;
#   3. seeds the database and makes the sample media (development tools, on the runner);
#   4. runs release.sh's own check of the settings on the API image with this run's settings,
#      which it must pass, and starts the image with them in production mode, which it must
#      refuse: that loads the production branch of the configuration;
#   5. starts the API image with the container options of the api service of
#      infra/deploy/compose.yml, read from that file, and the worker through that file itself,
#      and waits until the image's own HEALTHCHECK says healthy and /readyz sees the database
#      and the worker, and until release.sh's own check of the worker passes;
#   6. runs apps/api/scripts/live-check.mjs against the container: the real Keycloak
#      sign-in, CSRF and origin refusals, pairing, uploads inspected by the worker, playlists,
#      publishing, the manifest, signed media URLs, heartbeats, revocation, the audit trail
#      and sign-out;
#   7. stops the API and requires a clean exit (0) within the stop timeout.
# On any failure it prints the containers' logs. The API prints no secret (config.ts names
# variables only); the logs are those of a run with per-run development secrets anyway.
#
# What differs from a deployed server, on purpose:
#   - the settings are this run's development ones: NODE_ENV is .env's `development`, the
#     issuer, origins and database are plain http and TCP on loopback (no TLS, so the RDS trust
#     bundle is in the image but unused), and the callback is the API's own (live-check.mjs);
#     production mode refuses such settings, which step 4 requires;
#   - the network is the host's, not the compose file's fixed-address bridge, and the listener
#     is on 127.0.0.1 because that network is shared; TRUST_PROXY keeps the compose file's
#     value, which no peer here has, so X-Forwarded-For is never believed.
# The migration container's options copy release.sh's. release-cleanup.test.ts checks the mount.
set -euo pipefail

cd "$(dirname "$0")/.."
[ -f .env ] || { echo '.env not found: run npm run setup first' >&2; exit 2; }

readonly TAG=image-check
readonly API_IMAGE="tinnox-cms-api:$TAG"
readonly RELEASE_IMAGE="tinnox-cms-release:$TAG"
readonly WORKER_IMAGE="tinnox-cms-media-worker:$TAG"
readonly API=tinnox-cms-image-check-api
# The compose project of the worker; the API mounts its volumes, as on a server.
readonly PROJECT=tinnox-cms-image-check
readonly MEDIA_VOLUME="${PROJECT}_media"
readonly JOBS_VOLUME="${PROJECT}_jobs"
readonly ORIGIN=http://localhost:4000
work=$(mktemp -d)

# infra/deploy/compose.yml with this run's images. The edge is never started; its variables
# are required by the file, so they get values that name nothing.
deploy_compose() {
  env API_IMAGE="$API_IMAGE" WORKER_IMAGE="$WORKER_IMAGE" WEB_IMAGE=unused.invalid/web \
    PORTAL_HOST=portal.invalid PLAYER_HOST=player.invalid MAP_HOST=map.invalid API_ENV_FILE="$work/api.env" \
    docker compose --file infra/deploy/compose.yml --project-name "$PROJECT" "$@"
}

step() { printf '\n== %s ==\n' "$*"; }
fail() { echo "::error::$*" >&2; exit 1; }

finish() {
  local status=$?
  if [ "$status" -ne 0 ]; then
    if docker inspect "$API" >/dev/null 2>&1; then
      echo "---- log of the API (last 200 lines)"
      docker logs --tail 200 "$API" 2>&1 || true
    fi
    if [ -f "$work/api.env" ]; then
      echo "---- log of the media worker (last 200 lines)"
      deploy_compose logs --no-color --tail 200 media-worker 2>&1 || true
    fi
  fi
  docker rm -f "$API" >/dev/null 2>&1 || true
  if [ -f "$work/api.env" ]; then deploy_compose down --volumes --timeout 5 >/dev/null 2>&1 || true; fi
  docker volume rm "$MEDIA_VOLUME" "$JOBS_VOLUME" >/dev/null 2>&1 || true
  rm -rf "$work"
  exit "$status"
}
trap finish EXIT

# A value of the root .env, exactly as written (setup-dev.mjs writes no quotes).
# Empty when the name is not there.
env_value() { grep -E "^$1=" .env | head -n 1 | cut -d= -f2- || true; }

step 'build the images as Deploy does'
infra/deploy/build-image.sh api "$API_IMAGE"
infra/deploy/build-image.sh release "$RELEASE_IMAGE"
infra/deploy/build-image.sh media-worker "$WORKER_IMAGE"

step 'migrations, with the release image'
# As release.sh hands it over: the connection string as a read-only file, nothing in the
# environment. World-readable here because the runner cannot give it to uid 10002; it is
# this run's development password for a database on loopback.
migrator_url=$(env_value DATABASE_MIGRATOR_URL)
[ -n "$migrator_url" ] || fail 'DATABASE_MIGRATOR_URL is not in .env'
printf '%s' "$migrator_url" >"$work/migrator-url"
chmod 0444 "$work/migrator-url"
run_migrator() { # as release.sh's run_migrator: with --check it applies nothing
  docker run --rm --name tinnox-cms-image-check-migrate --network host \
    --read-only --user 10002:10002 --cap-drop ALL --security-opt no-new-privileges:true \
    --pids-limit 128 --memory 512m \
    --tmpfs /tmp:rw,noexec,nosuid,nodev,size=16m \
    --mount "type=bind,source=$work/migrator-url,target=/run/secrets/migrator-url,readonly" \
    --env DATABASE_MIGRATOR_URL_FILE=/run/secrets/migrator-url \
    "$RELEASE_IMAGE" "$@"
}
run_migrator --check | tee "$work/checked"
run_migrator | tee "$work/migrated"
# The run finds to do exactly what the check named as pending: had the check applied a file, the run
# would not apply it again.
grep -q '^Check only, nothing was changed: ' "$work/checked" || fail '--check did not run the check'
pending=$(sed -n 's/^Check only, .* pending: \(.*\)\.$/\1/p' "$work/checked")
applied=$(sed -n 's/^Applied [0-9]* migration(s): //p' "$work/migrated")
[ "$pending" = "$applied" ] || fail 'the run did not apply the files the check named as pending'

step 'seed and sample media (development tools on the runner)'
npm run --silent db:seed
npm run --silent fixtures

step 'the API settings: the names the image reads, from .env'
# The image itself says which names it reads (RUNTIME_ENV_NAMES), so the settings file holds
# those and nothing else, as on a server. The image's own paths and port stay; the host and
# the callback are set below.
docker run --rm --network none --entrypoint node "$API_IMAGE" \
  --disable-warning=ExperimentalWarning --input-type=module -e \
  "const { RUNTIME_ENV_NAMES } = await import('/app/apps/api/src/config.ts'); console.log(RUNTIME_ENV_NAMES.join('\n'))" \
  >"$work/names"
grep -qx DATABASE_URL "$work/names" || fail 'the image did not list its setting names'
: >"$work/api.env"
while IFS= read -r name; do
  case "$name" in API_HOST | API_PORT | MEDIA_ROOT | MEDIA_JOBS_DIR | OIDC_REDIRECT_URI) continue ;; esac
  if grep -qE "^$name=" .env; then printf '%s=%s\n' "$name" "$(env_value "$name")" >>"$work/api.env"; fi
done <"$work/names"
# The second redirect URI the development realm registers, so the callback reaches the API
# without the portal's proxy (live-check.mjs).
printf 'API_HOST=127.0.0.1\nOIDC_REDIRECT_URI=%s/api/auth/callback\n' "$ORIGIN" >>"$work/api.env"
echo "$(wc -l <"$work/api.env" | tr -d ' ') settings"

step "the release's own check of the settings"
# release.sh's function on the real image, as a release runs it before it stops the API. In a
# subshell, for the two names it reads. What a release does when the check fails is held by
# scripts/lib/release-switches.test.ts.
(
  log() { echo "$*"; }
  PARAMETERS=.env API_ENV_FILE="$work/api.env"
  eval "$(sed -n '/^check_api_settings() {$/,/^}$/p' infra/deploy/release.sh)"
  check_api_settings
) | tee "$work/settings-check"
grep -qx 'TINNOX API configuration is acceptable' "$work/settings-check" ||
  fail 'the check of the settings did not say that they are acceptable'

step 'production mode refuses development settings, in the image'
# The production branch of config.ts, loaded by the image's own Node: it must refuse this
# run's development secrets and plain http origins, naming variables only.
refusal=0
docker run --rm --network none --env-file "$work/api.env" --env NODE_ENV=production \
  "$API_IMAGE" >"$work/refusal" 2>&1 || refusal=$?
if [ "$refusal" -ne 1 ] || ! grep -q 'configuration is not acceptable' "$work/refusal" ||
  ! grep -q 'SESSION_SECRET' "$work/refusal"; then
  cat "$work/refusal" >&2
  fail "production mode did not refuse the development settings (exit $refusal)"
fi
echo 'refused, as it must be'

step 'start the API image with the options of the compose file'
# The api service of infra/deploy/compose.yml as Compose renders it: its environment is the
# settings file plus the service's own entries, and its isolation options become those of
# docker run. A key this does not translate fails the run, so the two cannot drift silently.
deploy_compose config --format json >"$work/compose.json"
jq '.services.api' "$work/compose.json" >"$work/api-service.json"
unknown=$(jq -r 'keys - ["cap_drop", "command", "entrypoint", "environment", "image", "init",
  "mem_limit", "networks", "pids_limit", "read_only", "restart", "security_opt",
  "stop_grace_period", "tmpfs", "user", "volumes"] | join(" ")' "$work/api-service.json")
[ -z "$unknown" ] || fail "the api service of infra/deploy/compose.yml has keys this script does not translate: $unknown"
jq -e '.image == $image and .command == null and .entrypoint == null and
  ([.volumes[] | "\(.type) \(.source) \(.target)"] | sort) == ["volume jobs /data/jobs", "volume media /data/media"]' \
  --arg image "$API_IMAGE" "$work/api-service.json" >/dev/null ||
  fail 'the api service of infra/deploy/compose.yml no longer has its image, entry point or two volumes as this script expects'
jq -r '.environment | to_entries[] | "\(.key)=\(.value)"' "$work/api-service.json" >"$work/api-run.env"
mapfile -t api_options < <(jq -r '
  (if .read_only then "--read-only" else empty end),
  "--user", .user,
  (.cap_drop[]? | "--cap-drop", .),
  (.security_opt[]? | "--security-opt", .),
  (if .pids_limit then "--pids-limit", (.pids_limit | tostring) else empty end),
  (if .mem_limit then "--memory", (.mem_limit | tostring) else empty end),
  (if .init then "--init" else empty end),
  (if .stop_grace_period then "--stop-timeout",
    (.stop_grace_period | if test("^[0-9]+s$") then rtrimstr("s")
      else error("stop_grace_period \(.) is not in seconds") end) else empty end),
  (.tmpfs[]? | "--tmpfs", .)' "$work/api-service.json")
echo "options from the compose file: ${api_options[*]}"
# Labelled as Compose labels its own, so the worker's `up` below takes these volumes as the
# project's. Docker fills each from the API image on first mount, owner included, as on a server.
for volume in media jobs; do
  docker volume create --label "com.docker.compose.project=$PROJECT" \
    --label "com.docker.compose.volume=$volume" "${PROJECT}_$volume" >/dev/null
done
docker run --detach --name "$API" --network host "${api_options[@]}" \
  --env-file "$work/api-run.env" \
  --volume "$MEDIA_VOLUME:/data/media" --volume "$JOBS_VOLUME:/data/jobs" \
  "$API_IMAGE" >/dev/null
health=starting
for _ in $(seq 1 45); do
  state=$(docker inspect --format '{{.State.Status}}' "$API")
  [ "$state" = running ] || fail "the API container is $state, not running"
  health=$(docker inspect --format '{{.State.Health.Status}}' "$API")
  [ "$health" = healthy ] && break
  sleep 2
done
[ "$health" = healthy ] || fail "the API container's HEALTHCHECK says $health after 90 s"
echo 'the API container is healthy'

step 'start the media worker through the compose file'
# After the API, as compose.yml orders them: the API makes inbox and outbox with the modes the
# worker needs. --no-deps: the file's api service is the container above.
deploy_compose up --detach --no-deps --wait media-worker
ready=''
for _ in $(seq 1 30); do
  ready=$(curl --silent --max-time 5 "$ORIGIN/readyz" || true)
  case "$ready" in *'"database":true'*'"mediaWorker":true'*) break ;; esac
  sleep 2
done
case "$ready" in
  *'"status":"ready"'*'"database":true'*'"mediaWorker":true'*) echo "readyz: $ready" ;;
  *) fail "readyz did not see the database and the worker within 60 s: ${ready:-no answer}" ;;
esac

step "the release's own check of the media worker"
# release.sh's function on the real container, asked for what an environment with documents needs.
container_of() { deploy_compose ps --quiet "$1"; }
log() { echo "$*"; }
eval "$(sed -n '/^check_media_worker() {$/,/^}$/p' infra/deploy/release.sh)"
MEDIA_DOCUMENTS_ENABLED=true check_media_worker

step 'live check against the container'
LIVE_API_ORIGIN="$ORIGIN" node apps/api/scripts/live-check.mjs

step 'stop the API'
docker stop "$API" >/dev/null
code=$(docker inspect --format '{{.State.ExitCode}}' "$API")
[ "$code" = 0 ] || fail "the API exited with $code on SIGTERM"
echo 'the API stopped cleanly'
echo
echo 'The shipped API image passed.'
