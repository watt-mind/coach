#!/usr/bin/env bash
# Tear down a ticket worktree: drop its database, flush its Redis index, remove
# the worktree, and optionally delete the branch.
#
#   bin/worktree-down.sh CW-363
#   bin/worktree-down.sh CW-363 --force           # discard uncommitted/unpushed work
#   bin/worktree-down.sh CW-363 --delete-branch
#
# W-9: refuses by default if the worktree has uncommitted changes or commits
# that are not on any remote. Teardown runs unattended after merges, so it must
# not be able to destroy unpushed work.

source "$(dirname "${BASH_SOURCE[0]}")/worktree-common.sh"

# Nothing here is interactive: keep child processes from reading the caller's
# stdin (a `while read` loop over tickets) or waiting on a prompt.
exec </dev/null

TICKET="${1:-}"
FORCE=0
DELETE_BRANCH=0
shift || true
for arg in "$@"; do
  case "$arg" in
    --force) FORCE=1 ;;
    --delete-branch) DELETE_BRANCH=1 ;;
    *) die "unknown option '$arg' — usage: worktree-down.sh <TICKET-ID> [--force] [--delete-branch]" ;;
  esac
done

[[ -n "$TICKET" ]] || die "usage: worktree-down.sh <TICKET-ID> [--force] [--delete-branch]"
[[ "$TICKET" =~ ^([A-Z]+-[0-9]+)(-[A-Za-z0-9][A-Za-z0-9-]*)?$ ]] \
  || die "ticket must look like CW-363 or CW-363-scratch (got '$TICKET')"

TICKET_BASE="${BASH_REMATCH[1]}"

REPO="$(repo_root)"
WT="$WT_ROOT/$TICKET"
DB="$(ticket_db "$TICKET")"
REDIS_DB="$(ticket_redis_db "$TICKET_BASE")"

# W-3: never let a mistyped ticket turn into a DROP of the main database.
assert_safe_db "$DB"

delete_branch() {
  info "deleting branch $1"
  with_git_lock git -C "$REPO" branch -d "$1" \
    || warn "branch $1 was not deleted; if it is not merged, delete it with: git -C $REPO branch -D $1"
}

# The branch of a worktree whose directory is gone, from git's entry for it.
# Nothing once that entry has been pruned.
registered_branch() {
  local path
  path="$(cd "$WT_ROOT" 2>/dev/null && pwd -P)/$TICKET" || return 0
  with_git_lock git -C "$REPO" worktree list --porcelain \
    | WORKTREE_LINE="worktree $path" awk '
      $0 == ENVIRON["WORKTREE_LINE"] { found = 1 }
      /^$/ { found = 0 }
      found && sub(/^branch refs\/heads\//, "")'
}

if [[ -d "$WT" ]]; then
  BRANCH="$(git -C "$WT" rev-parse --abbrev-ref HEAD)"

  if [[ "$FORCE" -eq 0 ]]; then
    if [[ -n "$(git -C "$WT" status --porcelain)" ]]; then
      git -C "$WT" status --short >&2
      die "$TICKET has uncommitted changes — commit them, or re-run with --force"
    fi
    # HEAD only — '--branches' would scan every branch in the shared repo and
    # refuse because some *other* worktree has unpushed commits.
    # `-n 5` rather than `| head -5`: under `set -o pipefail`, head closing the
    # pipe on the 6th commit gives git SIGPIPE (141), which `set -e` turns into
    # a silent exit — with no message, in exactly the case this guard exists for.
    unpushed="$(git -C "$WT" log --oneline -n 5 HEAD --not --remotes 2>/dev/null || true)"
    if [[ -n "$unpushed" ]]; then
      printf '%s\n' "$unpushed" >&2
      die "$TICKET has commits not on any remote — push them (git -C $WT push), or re-run with --force"
    fi
  fi

  info "removing worktree $WT"
  REMOVE_ARGS=()
  if [[ "$FORCE" -eq 1 ]]; then REMOVE_ARGS=(--force); fi
  git -C "$REPO" worktree remove ${REMOVE_ARGS[@]+"${REMOVE_ARGS[@]}"} "$WT" \
    || die "could not remove $WT — close anything running in it, then re-run"

  if [[ "$DELETE_BRANCH" -eq 1 ]]; then delete_branch "$BRANCH"; fi
else
  info "no worktree at $WT (already removed?)"
  BRANCH=""
  if [[ "$DELETE_BRANCH" -eq 1 ]]; then BRANCH="$(registered_branch)"; fi
  with_git_lock git -C "$REPO" worktree prune
  if [[ -n "$BRANCH" ]]; then
    delete_branch "$BRANCH"
  elif [[ "$DELETE_BRANCH" -eq 1 ]]; then
    warn "--delete-branch ignored: git no longer records which branch $TICKET used — find it with: git -C $REPO branch --list '*$TICKET*', then: git -C $REPO branch -d <branch>"
  fi
fi

if [ -n "$(docker ps -q --filter "name=^${DB_CONTAINER}\$" 2>/dev/null)" ] && db_exists "$DB"; then
  info "dropping database $DB"
  drop_db "$DB"
fi

# Redis indices are `n % 15 + 1`, so with more than 15 live worktrees the
# buckets collide by pigeonhole — CW-363, CW-378, CW-348 and CW-393 all map to
# index 4. FLUSHDB is not scoped to a ticket, so flushing on teardown would
# destroy a *sibling* worktree's BullMQ queues, sessions and image cache while
# that agent is mid-run, silently. Only flush when no other live worktree
# shares this index; stale keys are harmless and nothing in worktree-up.sh
# depends on a clean one.
if [ -n "$(docker ps -q --filter "name=^${REDIS_CONTAINER}\$" 2>/dev/null)" ]; then
  sharers=()
  for sibling in "$WT_ROOT"/*; do
    [[ -d "$sibling" ]] || continue
    sibling_ticket="$(basename "$sibling")"
    [[ "$sibling_ticket" == "$TICKET" ]] && continue
    [[ "$sibling_ticket" =~ ^([A-Z]+-[0-9]+) ]] || continue
    if [[ "$(ticket_redis_db "${BASH_REMATCH[1]}")" == "$REDIS_DB" ]]; then
      sharers+=("$sibling_ticket")
    fi
  done

  if [[ ${#sharers[@]} -gt 0 ]]; then
    info "leaving Redis database $REDIS_DB alone — also used by: ${sharers[*]}"
  elif docker exec "$REDIS_CONTAINER" redis-cli -a dragonfly --no-auth-warning -n "$REDIS_DB" FLUSHDB >/dev/null 2>&1; then
    info "flushed Redis database $REDIS_DB (index 0 — the main checkout's — is never touched)"
  else
    warn "could not flush Redis database $REDIS_DB in $REDIS_CONTAINER — flush it by hand if stale jobs matter"
  fi
fi

info "done — $TICKET cleaned up"
