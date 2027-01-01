#!/usr/bin/env bash
# Runs a data fetcher image the way a server runs it, against a stand-in for the weather provider
# (CMS-3; docs/portal-v2/stage-c-outside-data-apps.md sections 5.4 and 5.8).
#   scripts/data-fetcher-image-check.sh <image>
#
# Everything happens on a Docker network that has no way out (--internal), so nothing here can
# reach the real provider. It checks that
#   1. the image starts with the hardening of infra/deploy/compose.data-fetcher.yml (its own user, read-only
#      root, no capability) and, in fixture mode, fetches a reading from the stand-in and writes
#      the weather table;
#   2. another user, the API's, can read the table from the shared memory-backed volume and
#      cannot write there when it mounts the volume read-only (5.8 item 10);
#   3. the image refuses fixture mode in production mode, which is its default;
#   4. in production mode on a network with no firewall, the self-test FAILS: it names the
#      place it was told it must not reach, which answered, and the provider, which a network
#      with no way out cannot reach;
#   5. the key appears nowhere in the data fetcher's output;
#   6. Compose, with the real compose files, does what a release counts on: the container is made
#      and not started, with restart "no"; a one-off container of the same service then runs
#      beside it under a name of its own, with the same address and settings, and is gone
#      afterwards; and nothing has started the made container;
# and prints the memory the data fetcher holds.
#
# It does not check the server's firewall: infra/deploy/data-fetcher/firewall-check.sh does.
set -euo pipefail

[ "$#" -eq 1 ] || {
  echo 'usage: scripts/data-fetcher-image-check.sh <image>' >&2
  exit 2
}
readonly IMAGE=$1
readonly NAME="tinnox-fetcher-check-$$"
readonly KEY='IMAGEcheckKEY0123456789abcdef'
readonly SUBNET=172.31.249.0/29
readonly PROVIDER_ADDRESS=172.31.249.2
cd "$(dirname "$0")/.."

work=$(mktemp -d)
# The real compose files, as a release reads them, under a project of this run's own. The main
# file's services are never started here; its variables only have to be there.
compose() {
  PORTAL_HOST=a PLAYER_HOST=b MAP_HOST=c WEB_IMAGE=none API_IMAGE=none WORKER_IMAGE=none \
    API_ENV_FILE=/dev/null DATA_FETCHER_IMAGE="$IMAGE" DATA_FETCHER_ENV_FILE="$work/data-fetcher.env" \
    docker compose --project-name "$NAME" --file infra/deploy/compose.yml \
    --file infra/deploy/compose.data-fetcher.yml "$@"
}
cleanup() {
  compose down --volumes >/dev/null 2>&1 || true
  docker rm -f "$NAME-provider" "$NAME-fetcher" >/dev/null 2>&1 || true
  docker volume rm -f "$NAME-exchange" >/dev/null 2>&1 || true
  docker network rm "$NAME" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT
fail() {
  echo "FAILED: $*" >&2
  docker logs "$NAME-fetcher" 2>&1 | tail -20 >&2 || true
  echo '-- the stand-in provider said:' >&2
  docker logs "$NAME-provider" 2>&1 | tail -10 >&2 || true
  exit 1
}

openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
  -keyout "$work/key.pem" -out "$work/cert.pem" -days 2 \
  -subj /CN=weather.test -addext subjectAltName=DNS:weather.test 2>/dev/null
cp apps/data-fetcher/scripts/fixture-provider.mjs "$work/"
# The stand-in runs as the image's own user, not as whoever runs this script: on Linux it can
# read these files only if the folder and the files let everybody. The key is this run's
# throwaway, for a name that exists nowhere.
chmod 0755 "$work"
chmod 0644 "$work/key.pem" "$work/cert.pem" "$work/fixture-provider.mjs"

docker network create --internal --subnet "$SUBNET" "$NAME" >/dev/null
# The volume of infra/deploy/compose.data-fetcher.yml: memory-backed, a fixed size, the data fetcher's own.
docker volume create --driver local --opt type=tmpfs --opt device=tmpfs \
  --opt o=size=1m,uid=10004,gid=10004,mode=0755,noexec,nosuid,nodev "$NAME-exchange" >/dev/null

hardened=(--read-only --user 10004:10004 --cap-drop ALL --security-opt no-new-privileges:true
  --pids-limit 64 --memory 128m --memory-swap 128m --cpus 0.5 --init
  --tmpfs '/tmp:rw,noexec,nosuid,nodev,size=8m')

docker run --detach --name "$NAME-provider" --network "$NAME" --ip "$PROVIDER_ADDRESS" \
  --read-only --cap-drop ALL --volume "$work:/fixture:ro" --entrypoint node "$IMAGE" \
  /fixture/fixture-provider.mjs /fixture/key.pem /fixture/cert.pem 8443 >/dev/null

# The stand-in must be listening before the data fetcher's first self-test, which is tried
# again only a minute later.
for _ in $(seq 1 30); do
  docker logs "$NAME-provider" 2>&1 | grep -q 'fixture provider listening' && break
  sleep 1
done
docker logs "$NAME-provider" 2>&1 | grep -q 'fixture provider listening' ||
  fail 'the stand-in provider did not start'

echo '1. fixture mode: a reading from the stand-in reaches the table'
docker run --detach --name "$NAME-fetcher" --network "$NAME" "${hardened[@]}" \
  --env NODE_ENV=test --env "WEATHER_API_KEY=$KEY" \
  --env "DATA_FETCHER_TEST_FIXTURE=weather.test,$PROVIDER_ADDRESS,8443,/fixture/cert.pem" \
  --volume "$work/cert.pem:/fixture/cert.pem:ro" --volume "$NAME-exchange:/exchange" \
  "$IMAGE" >/dev/null

# The API's user, with the volume read-only, as the API will mount it.
reader() {
  docker run --rm --network none --user 10002:10002 --read-only --cap-drop ALL \
    --volume "$NAME-exchange:/exchange:ro" --entrypoint sh "$IMAGE" -c "$1"
}
table=''
for _ in $(seq 1 45); do
  table=$(reader 'cat /exchange/weather.json 2>/dev/null' || true)
  case "$table" in *'"tempC":24.6'*) break ;; esac
  sleep 2
done
case "$table" in
  *'"selfTest":"ok"'*'"tempC":24.6'*'"minC":16.8'*'"maxC":29.1'*) ;;
  *) fail "no reading in the table after 90 seconds: $table" ;;
esac
echo "   the table: $(printf '%s' "$table" | cut -c1-160)..."

echo '2. the API'"'"'s user reads the table and cannot write beside it'
if reader '(echo x > /exchange/other) 2>/dev/null'; then fail 'the read-only reader could write'; fi
[ "$(docker exec "$NAME-fetcher" id -u)" = 10004 ] || fail 'the data fetcher does not run as its own user'
if docker exec "$NAME-fetcher" sh -c 'echo x > /app/x' 2>/dev/null; then fail 'the root is writable'; fi

# The health check of the compose file, which a release waits for after the start: true once
# the table is written.
health=$(sed -n "s/^      test: \['CMD-SHELL', '\(.*\)'\]\$/\1/p" infra/deploy/compose.data-fetcher.yml)
[ -n "$health" ] || fail 'the compose file has no health check to try'
docker exec "$NAME-fetcher" sh -c "$health" || fail 'the health check of the compose file says unhealthy beside a written table'
if docker exec "$NAME-fetcher" sh -c "${health//weather.json/none.json}"; then
  fail 'the health check says healthy for a table that is not there'
fi

# A second process inside the same container stays within its memory limit. (A release runs its
# self-test in a one-off container of its own: step 6.)
docker exec "$NAME-fetcher" node --disable-warning=ExperimentalWarning \
  apps/data-fetcher/src/main.ts --self-test | grep -q '"event":"self_test","code":"ok"' ||
  fail 'the self-test, run inside the running container, did not pass'

echo '3. production mode refuses fixture mode'
status=0
out=$(docker run --rm --network "$NAME" "${hardened[@]}" --env "WEATHER_API_KEY=$KEY" \
  --env "DATA_FETCHER_TEST_FIXTURE=weather.test,$PROVIDER_ADDRESS,8443,/fixture/cert.pem" \
  --volume "$work/cert.pem:/fixture/cert.pem:ro" "$IMAGE" 2>&1) || status=$?
[ "$status" -eq 2 ] || fail "fixture mode in production mode ended with $status, not 2"
case "$out" in *DATA_FETCHER_TEST_FIXTURE*) ;; *) fail 'the refusal does not name the setting' ;; esac

echo '4. production mode with no firewall: the self-test fails'
status=0
out=$(docker run --rm --network "$NAME" "${hardened[@]}" --env "WEATHER_API_KEY=$KEY" \
  --env "DATA_FETCHER_MUST_NOT_REACH=$PROVIDER_ADDRESS:8443" "$IMAGE" --self-test 2>&1) || status=$?
[ "$status" -eq 1 ] || fail "the self-test ended with $status, not 1: $out"
# The named place (the stand-in) accepts, so it must be among the failures; so must the provider,
# which a network with no way out cannot reach.
case "$out" in *'"named_0"'*) ;; *) fail "the self-test did not name the place that answered: $out" ;; esac
case "$out" in *'"provider"'*) ;; *) fail "the self-test did not name the provider: $out" ;; esac
echo "   $out"

echo '5. the key is in no output'
logs=$(docker logs "$NAME-fetcher" 2>&1)
case "$logs$out" in *"$KEY"*) fail 'the key is in the output' ;; esac
case "$logs" in *'"event":"fixture_mode"'*) ;; *) fail 'fixture mode was not announced' ;; esac
requests=$(docker logs "$NAME-provider" 2>&1 | grep -c '^GET /v1/forecast.json key=true' || true)
[ "$requests" -ge 1 ] || fail 'the stand-in saw no request'
[ "$requests" -le 4 ] || fail "the stand-in saw $requests requests in under two minutes: more than one a slot"

memory=$(docker stats --no-stream --format '{{.MemUsage}}' "$NAME-fetcher")

echo '6. Compose: made and not started; a one-off beside it; nothing starts the made one'
docker rm -f "$NAME-fetcher" >/dev/null
printf 'WEATHER_API_KEY=%s\nDATA_FETCHER_MUST_NOT_REACH=10.20.1.7:443\n' "$KEY" >"$work/data-fetcher.env"
compose up --no-start --no-deps data-fetcher >/dev/null 2>&1 || fail 'Compose could not make the container'
made=$(docker inspect --format '{{.State.Status}} {{.HostConfig.RestartPolicy.Name}}' tinnox-cms-data-fetcher)
[ "$made" = 'created no' ] || fail "the made container is \"$made\", not \"created no\""
# The one-off runs a harmless command in place of the self-test, which in production mode would
# try the real provider: what is proved here is Compose, not the network box.
said=$(compose run --rm --no-deps -T --entrypoint node data-fetcher -e \
  "console.log(require('os').networkInterfaces().eth0[0].address, process.env.NODE_ENV, process.env.NODE_OPTIONS)" 2>/dev/null | tail -n 1)
[ "$said" = '172.30.8.2 production --max-old-space-size=64' ] ||
  fail "the one-off container said \"$said\": not the service's address and fixed settings"
left=$(docker ps -a --filter "label=com.docker.compose.project=$NAME" \
  --filter label=com.docker.compose.service=data-fetcher --format '{{.Names}} {{.State}}')
[ "$left" = 'tinnox-cms-data-fetcher created' ] ||
  fail "after the one-off there is \"$left\": only the made container, still not started, was wanted"
compose down --volumes >/dev/null 2>&1

echo "memory: $memory"
echo 'data fetcher image check passed'
