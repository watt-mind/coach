#!/usr/bin/env bash
# The only command the CI deploy key may run on the Compose host. Installed there by hand
# (docs/04-guides/deployment.md), so that a change to the repository cannot widen what the key does.
#
#   authorized_keys: command="/opt/apps/bin/deploy-coach-watts dev",restrict,from="..." ssh-ed25519 ...
#   from CI:         ssh ... "release sha-<commit>" | rollback | status
#
# The output ends up in a public log: print no settings and no container logs.
set -euo pipefail

IMAGE=ghcr.io/watt-mind/coach
ENVIRONMENT=${1:?usage: deploy.sh dev|prod}
case "$ENVIRONMENT" in
  dev | prod) ;;
  *) echo "Unknown environment." >&2 && exit 2 ;;
esac
cd "${DEPLOY_ROOT:-/opt/apps}/coach-watts-$ENVIRONMENT"

read -r action tag extra <<<"${SSH_ORIGINAL_COMMAND:-status}" || true
[ -z "${extra:-}" ] || { echo "Too many arguments." >&2 && exit 2; }

exec 9>.deploy.lock
flock -w 900 9 || { echo "Another deployment is still running." >&2 && exit 1; }

current_tag() { sed -n 's/^IMAGE_TAG=//p' .env | tail -n1; }

set_tag() {
  if grep -q '^IMAGE_TAG=' .env; then
    sed -i "s/^IMAGE_TAG=.*/IMAGE_TAG=$1/" .env
  else
    printf 'IMAGE_TAG=%s\n' "$1" >>.env
  fi
}

# Healthy means: the database answers, Redis works, and both the app and the worker run this commit.
verify() {
  local commit=${1#sha-} address health
  for _ in $(seq 1 60); do
    address=$(docker compose port app 3000 2>/dev/null || true)
    health=$(curl -sf -m 10 "http://$address/api/health?deep=1" || true)
    if jq -e --arg commit "$commit" --arg tag "$1" '
      .checks.database.status == "connected" and .checks.redis.status == "ok"
      and .checks.worker.status == "ok"
      and (($tag | startswith("sha-") | not) or (.commit == $commit and .checks.worker.commit == $commit))
    ' >/dev/null 2>&1 <<<"$health"; then
      return 0
    fi
    sleep 5
  done
  return 1
}

start() {
  set_tag "$1"
  docker compose up -d --no-deps --pull never app worker && verify "$1"
}

deploy() {
  local new=$1 old
  old=$(current_tag)
  IMAGE_TAG=$new docker compose pull -q app worker
  if ! start "$new"; then
    echo "The new version is not healthy." >&2
    if [ -n "$old" ] && [ "$old" != "$new" ]; then
      echo "Going back to $old." >&2
      start "$old" || echo "The previous version is not healthy either." >&2
    fi
    exit 1
  fi
  if [ -n "$old" ] && [ "$old" != "$new" ]; then
    echo "$old" >.previous-tag
  fi
  echo "commit=${new#sha-}"
  if [[ "$old" =~ ^sha-[0-9a-f]{40}$ ]] && [ "$old" != "$new" ]; then
    echo "previous=${old#sha-}"
  fi
}

case "$action" in
  release)
    [[ "${tag:-}" =~ ^sha-[0-9a-f]{40}$ ]] || { echo "Expected sha-<commit>." >&2 && exit 2; }
    deploy "$tag"
    ;;
  rollback)
    [ -s .previous-tag ] || { echo "There is no previous version to go back to." >&2 && exit 1; }
    deploy "$(cat .previous-tag)"
    ;;
  status)
    echo "image: $IMAGE:$(current_tag)"
    docker compose ps --format '{{.Service}}: {{.Status}}' app worker
    ;;
  *)
    echo "Unknown action." >&2
    exit 2
    ;;
esac
