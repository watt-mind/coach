#!/usr/bin/env bash
# Start this worktree's dev server on this worktree's deterministic port.
#
#   bin/worktree-dev.sh              # nuxt dev on the ticket's port
#   bin/worktree-dev.sh --host       # extra arguments are passed to `nuxt dev`
#
# nuxt.config.ts already reads the port from .env, so `pnpm dev` works too. This
# wrapper also refuses to start when the ticket's port is taken, where Nuxt
# would quietly move to another one.

source "$(dirname "${BASH_SOURCE[0]}")/worktree-common.sh"

CHECKOUT="$(repo_root)"
NAME="$(basename "$CHECKOUT")"

[[ "$CHECKOUT" != "$(main_checkout)" ]] \
  || die "this is the main checkout, which keeps port 3099 — run 'pnpm dev' here, or 'bin/worktree-up.sh <TICKET-ID>' to get a worktree"

[[ "$NAME" =~ ^([A-Z]+-[0-9]+) ]] \
  || die "worktree directory '$NAME' is not named after a ticket — recreate it with: bin/worktree-up.sh <TICKET-ID>"
TICKET="${BASH_REMATCH[1]}"
PORT="$(ticket_port "$TICKET")"

[[ -f "$CHECKOUT/.env" ]] \
  || die "no .env in $CHECKOUT — generate it with: bin/worktree-up.sh $NAME"

if port_in_use "$PORT"; then
  die "port $PORT is already in use — likely $TICKET's dev server, or an unrelated process. See which with: lsof -nP -iTCP:$PORT -sTCP:LISTEN"
fi

info "starting the dev server for $TICKET on http://localhost:$PORT"
cd "$CHECKOUT" || die "cannot enter $CHECKOUT"
exec env NUXT_PORT="$PORT" NITRO_PORT="$PORT" PORT="$PORT" pnpm dev "$@"
