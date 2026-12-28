#!/usr/bin/env bash
# Blue-green releases on the Compose host. The only command the CI deploy key may run there.
# Installed by hand (docs/04-guides/deployment.md), so that a change to the repository cannot
# widen what the key does.
#
#   authorized_keys: command="/opt/apps/bin/deploy-coach-watts dev",restrict,from="..." ssh-ed25519 ...
#   from CI:         ssh ... "release sha-<commit>" | rollback | status
#
# The stack has two copies of the app, blue and green, behind a proxy. A release starts the idle
# copy, checks it, moves visitors and the worker to it, and then stops the other one.
#
# The output ends up in a public log: print no settings and no container logs. Compose can quote
# parts of .env in its errors, so what it says goes to .deploy.log on the host.
set -euo pipefail

IMAGE=ghcr.io/watt-mind/coach
ENVIRONMENT=${1:?usage: deploy.sh dev|prod}
case "$ENVIRONMENT" in
  dev | prod) ;;
  *) echo "Unknown environment." >&2 && exit 2 ;;
esac
STACK=coach-watts-$ENVIRONMENT
cd "${DEPLOY_ROOT:-/opt/apps}/$STACK"

START_TRIES=${START_TRIES:-120}
WORKER_TRIES=${WORKER_TRIES:-60}
SWITCH_SECONDS=${SWITCH_SECONDS:-60}
WATCH_SECONDS=${WATCH_SECONDS:-30}
# A little longer than the last sign of a stopped worker stays in Redis.
HEARTBEAT_SECONDS=${HEARTBEAT_SECONDS:-35}
DRAIN_SECONDS=${DRAIN_SECONDS:-60}
POLL_SECONDS=${POLL_SECONDS:-5}

# Which copy gets the visitors is only written here. The proxy watches this folder.
ROUTE=proxy/active.yml

# .env names only the active copy, so that a plain `docker compose up` leaves the idle one alone.
export COMPOSE_PROFILES=blue,green

read -r action tag extra <<<"${SSH_ORIGINAL_COMMAND:-status}" || true
[ -z "${extra:-}" ] || { echo "Too many arguments." >&2 && exit 2; }

# Nobody may be listening any more, which must not end a release.
log() { echo "$*" 2>/dev/null || true; }

fail() {
  log "::error::$*"
  log "Details are in .deploy.log on the host."
  exit 1
}

# Compose stops when it can't write, for example after a lost connection. So it writes to a file.
compose() { docker compose "$@" </dev/null 2>>.deploy.log; }
compose_quietly() { compose "$@" >>.deploy.log; }

setting() { sed -n "s/^$1=//p" .env | tail -n1; }

set_setting() {
  if grep -q "^$1=" .env; then
    sed -i "s/^$1=.*/$1=$2/" .env
  else
    # The last line may have no end.
    [ -z "$(tail -c1 .env)" ] || echo >>.env
    printf '%s=%s\n' "$1" "$2" >>.env
  fi
}

active_color() { sed -nE "s#.*http://$STACK-(blue|green):3000.*#\1#p" "$ROUTE"; }
other() { [ "$1" = blue ] && echo green || echo blue; }
tag_of() { setting "${1^^}_TAG"; }

route_to() {
  # Renamed into place once it is complete, so the proxy never reads half a file.
  cat >"$ROUTE.new" <<YAML && mv "$ROUTE.new" "$ROUTE" || return 1
http:
  routers:
    app:
      rule: PathPrefix(\`/\`)
      service: app
  services:
    app:
      loadBalancer:
        servers:
          - url: http://$STACK-$1:3000
YAML
  set_setting COMPOSE_PROFILES "$1"
}

# A copy, asked directly. It gets no visitors at this point.
copy_health() {
  compose exec -T "app-$1" node -e '
    fetch("http://127.0.0.1:3000/api/health?deep=1", { signal: AbortSignal.timeout(10000) })
      .then(async (answer) => console.log(await answer.text()), () => process.exit(1))
  ' || true
}

# What visitors get.
site_health() {
  local address
  address=$(compose port proxy 3000) || return 0
  curl -sf -m 10 "http://$address/api/health$1" || true
}

# is_copy <health> <color> <tag>
is_copy() {
  jq -e --arg color "$2" --arg commit "${3#sha-}" '
    .status == "ok" and .release == $color and .commit == $commit
  ' >/dev/null 2>&1 <<<"$1"
}

wait_for_copy() {
  local health
  for _ in $(seq 1 "$START_TRIES"); do
    health=$(copy_health "$1")
    if is_copy "$health" "$1" "$2" && jq -e '.checks.redis.status == "ok"' >/dev/null <<<"$health"; then
      return 0
    fi
    sleep "$POLL_SECONDS"
  done
  return 1
}

# Pages, scripts, sign-in and closed data. Versions from before this check don't have the file.
smoke_test() {
  local found output status=0
  found=$(compose exec -T "app-$1" sh -c 'test -f scripts/deploy/smoke.ts && echo yes || echo no') || return 1
  if [ "$found" = no ]; then
    log "This version has no smoke test."
    return 0
  fi
  output=$(compose exec -T "app-$1" node scripts/deploy/smoke.ts --local) || status=$?
  log "$output"
  return "$status"
}

# Three right answers in a row.
wait_for_site() {
  local in_a_row=0 end=$((SECONDS + SWITCH_SECONDS))
  while [ "$SECONDS" -lt "$end" ]; do
    if is_copy "$(site_health '')" "$1" "$2"; then
      in_a_row=$((in_a_row + 1))
      [ "$in_a_row" -lt 3 ] || return 0
    else
      in_a_row=0
    fi
    sleep 1
  done
  return 1
}

# One bad answer can be a hiccup, three in a row are not.
watch_site() {
  local failed=0 end=$((SECONDS + WATCH_SECONDS))
  while [ "$SECONDS" -lt "$end" ]; do
    if is_copy "$(site_health '')" "$1" "$2"; then
      failed=0
    else
      failed=$((failed + 1))
      [ "$failed" -lt 3 ] || return 1
    fi
    sleep 2
  done
}

# One worker: the old one stops before the new one starts, so no job or schedule runs twice.
start_worker() {
  local before
  before=$(setting WORKER_TAG)
  set_setting WORKER_TAG "$1" || return 1
  compose_quietly up -d --no-deps --pull never worker || return 1
  # With the same version, the last sign of the stopped worker would pass for the new one.
  [ "$before" != "$1" ] || sleep "$HEARTBEAT_SECONDS"
  for _ in $(seq 1 "$WORKER_TRIES"); do
    if jq -e --arg commit "${1#sha-}" '.checks.worker.status == "ok" and .checks.worker.commit == $commit' \
      >/dev/null 2>&1 <<<"$(site_health '?deep=1')"; then
      return 0
    fi
    sleep "$POLL_SECONDS"
  done
  return 1
}

# move_visitors <color> <tag> <tag of the version before>
move_visitors() {
  log "Moving visitors to $1."
  route_to "$1" || { log "The route could not be written." && return 1; }
  if [ "$2" != "$3" ]; then
    set_setting PREVIOUS_TAG "$3" || return 1
  fi
  wait_for_site "$1" "$2" || { log "Visitors did not get $1." && return 1; }
  watch_site "$1" "$2" || { log "The site stopped answering." && return 1; }
  log "Moving the worker."
  start_worker "$2" || { log "The worker did not report the new version." && return 1; }
}

# Images in use stay, also those of stopped copies. The label limits this to our own. There can be
# dozens of releases a day, and all of them can be downloaded again.
remove_old_images() {
  timeout 300 docker image prune -af --filter until=12h \
    --filter label=org.opencontainers.image.source=https://github.com/watt-mind/coach >>.deploy.log 2>&1 || true
}

deploy() {
  local new=$1 active idle old old_worker old_previous back=yes
  active=$(active_color)
  [ -n "$active" ] || fail "$ROUTE does not name the active copy."
  idle=$(other "$active")
  old=$(tag_of "$active")
  old_worker=$(setting WORKER_TAG)
  old_previous=$(setting PREVIOUS_TAG)

  log "$active serves $old. Starting $new as $idle."
  set_setting "${idle^^}_TAG" "$new"
  compose_quietly pull -q "app-$idle" || fail "The image could not be downloaded. Nothing was changed."
  if ! { compose_quietly up -d --no-deps --pull never "app-$idle" &&
    wait_for_copy "$idle" "$new" && smoke_test "$idle"; }; then
    compose_quietly stop "app-$idle" || log "::warning::$idle could not be stopped. It gets no visitors."
    fail "The new version is not healthy. Visitors were not affected. If a migration failed, no version can start until that is resolved."
  fi

  if ! move_visitors "$idle" "$new" "$old"; then
    log "Going back to $active."
    { route_to "$active" && wait_for_site "$active" "$old"; } || back=no
    # Also if the site doesn't answer: that may pass, and then the old version needs its worker.
    start_worker "$old_worker" || log "::warning::The previous worker does not report."
    set_setting PREVIOUS_TAG "$old_previous" || true
    [ "$back" = yes ] || fail "It is not confirmed that visitors are back on $active. Both copies keep running."
    compose_quietly stop "app-$idle" || log "::warning::$idle could not be stopped. It gets no visitors."
    fail "The release failed. Visitors get the previous version again."
  fi

  # CI tags these images, so that the registry clean-up keeps them.
  log "commit=${new#sha-}"
  if [ "$old" != "$new" ]; then
    log "previous=${old#sha-}"
  fi

  # Requests that are under way finish on the old copy.
  sleep "$DRAIN_SECONDS"
  compose_quietly stop "app-$active" || log "::warning::$active could not be stopped. It gets no visitors."
  remove_old_images
  log "Done. $idle serves $new."
}

lock() {
  exec 9>.deploy.lock
  flock -w 900 9 || { echo "Another deployment is still running." >&2 && exit 1; }
  # A lost connection must not end a release halfway.
  trap '' HUP PIPE
  (umask 077 && : >.deploy.log)
}

case "$action" in
  release)
    [[ "${tag:-}" =~ ^sha-[0-9a-f]{40}$ ]] || { echo "Expected sha-<commit>." >&2 && exit 2; }
    lock
    # Also before the download, so that a full disk does not stop every later release. A rollback
    # does not wait for this, and it may need one of the old images.
    remove_old_images
    deploy "$tag"
    ;;
  rollback)
    lock
    previous=$(setting PREVIOUS_TAG)
    [ -n "$previous" ] || fail "There is no previous version to go back to."
    deploy "$previous"
    ;;
  status)
    color=$(active_color)
    echo "active: $color, $IMAGE:$(tag_of "$color")"
    echo "worker: $IMAGE:$(setting WORKER_TAG)"
    echo "previous: $(setting PREVIOUS_TAG)"
    docker compose ps -a --format '{{.Service}}: {{.Status}}' proxy app-blue app-green worker 2>/dev/null ||
      { echo "::error::Compose can't read the stack." && exit 1; }
    ;;
  *)
    echo "Unknown action." >&2
    exit 2
    ;;
esac
