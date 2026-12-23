#!/usr/bin/env bash
# Create (or refresh) a ready-to-work worktree for one Linear ticket: branch off
# origin/develop, install dependencies, own database (cloned from the warm
# template), own port, own generated .env — so `bin/worktree-dev.sh` and
# `pnpm typecheck` are meaningful immediately.
#
#   bin/worktree-up.sh CW-363                     # feat/CW-363
#   bin/worktree-up.sh CW-363 fix modal-zindex    # fix/CW-363-modal-zindex
#   bin/worktree-up.sh CW-363 --no-prepare        # skip `nuxt prepare`
#   bin/worktree-up.sh CW-363 --force-prepare     # run `nuxt prepare` even if
#                                                 # its inputs have not changed
#   bin/worktree-up.sh CW-363 --clone-node-modules  # APFS-clone node_modules from the
#                                                   # warm cache instead of installing
#                                                   # (only faster on a cold pnpm store)
#   bin/worktree-up.sh CW-363 --no-install        # skip dependency + prisma work
#   bin/worktree-up.sh CW-363 --no-migrate        # create the database, don't migrate it
#
# Idempotent (W-4): re-running against an existing worktree refreshes the
# managed .env keys, reinstalls only if pnpm-lock.yaml changed, and applies
# migrations that landed since — without touching your uncommitted work.

source "$(dirname "${BASH_SOURCE[0]}")/worktree-common.sh"

# Nothing here is interactive: keep child processes from reading the caller's
# stdin (a `while read` loop over tickets) or waiting on a prompt.
exec </dev/null

# ---------------------------------------------------------------- arguments ---
TICKET=""
TYPE="feat"
SLUG=""
INSTALL=1
PREPARE=1
FORCE_PREPARE=0
MIGRATE=1
CLONE_MODULES=0
POS=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --no-install) INSTALL=0 ;;
    --clone-node-modules) CLONE_MODULES=1 ;;
    --no-prepare) PREPARE=0 ;;
    --force-prepare) FORCE_PREPARE=1 ;;
    --no-migrate) MIGRATE=0 ;;
    -h | --help)
      sed -n '2,/^$/p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    -*) die "unknown option '$1' (see: bin/worktree-up.sh --help)" ;;
    *)
      POS=$((POS + 1))
      case "$POS" in
        1) TICKET="$1" ;;
        2) TYPE="$1" ;;
        3) SLUG="$1" ;;
        *) die "too many arguments (got '$1') — usage: worktree-up.sh <TICKET-ID> [type] [slug]" ;;
      esac
      ;;
  esac
  shift
done

[[ -n "$TICKET" ]] || die "usage: worktree-up.sh <TICKET-ID> [type] [slug] [--clone-node-modules] [--no-install] [--no-prepare] [--force-prepare] [--no-migrate]"

# A plain ticket (CW-363), optionally with a scratch suffix (CW-363-verify) for
# throwaway worktrees that test the tooling itself.
if [[ "$TICKET" =~ ^([A-Z]+-[0-9]+)(-[A-Za-z0-9][A-Za-z0-9-]*)?$ ]]; then
  TICKET_BASE="${BASH_REMATCH[1]}"
else
  die "ticket must look like CW-363 or CW-363-scratch (got '$TICKET')"
fi

REPO="$(repo_root)"
WT="$WT_ROOT/$TICKET"
BRANCH="$TYPE/$TICKET${SLUG:+-$SLUG}"
DB="$(ticket_db "$TICKET")"
# Port derives from the base ticket number: a scratch worktree deliberately
# shares it, so don't run two dev servers off the same ticket at once.
PORT="$(ticket_port "$TICKET_BASE")"
REDIS_DB="$(ticket_redis_db "$TICKET_BASE")"

assert_safe_db "$DB"

[[ "$TICKET" == "$TICKET_BASE" ]] \
  || warn "$TICKET is a scratch worktree — it shares $TICKET_BASE's port ($PORT)"

# ---------------------------------------------------------------- worktree ---
create_worktree() {
  info "fetching origin/$BASE_BRANCH"
  git -C "$REPO" fetch origin "$BASE_BRANCH" --quiet \
    || die "could not fetch origin/$BASE_BRANCH — check network/credentials, then re-run"
  info "creating worktree $WT on $BRANCH"
  if git -C "$REPO" show-ref --verify --quiet "refs/heads/$BRANCH"; then
    info "branch $BRANCH already exists — checking it out instead of recreating it"
    git -C "$REPO" worktree add "$WT" "$BRANCH" \
      || die "git worktree add failed — is $BRANCH checked out in another worktree? (git worktree list)"
  else
    git -C "$REPO" worktree add "$WT" -b "$BRANCH" "origin/$BASE_BRANCH" \
      || die "git worktree add failed — remove a stale entry with: git worktree prune"
  fi
}

if [[ -d "$WT" ]]; then
  info "worktree already exists: $WT"
  CURRENT_BRANCH="$(git -C "$WT" rev-parse --abbrev-ref HEAD)"
  if [[ "$CURRENT_BRANCH" != "$BRANCH" ]]; then
    warn "$WT is on '$CURRENT_BRANCH', not '$BRANCH' — leaving it alone (W-4: a refresh never moves your branch)"
    BRANCH="$CURRENT_BRANCH"
  fi
else
  with_git_lock create_worktree
fi

# ------------------------------------------------------------ dependencies ---
# W-6, measured rather than assumed (CW-363, this machine, 2 GB / ~2238 packages):
#
#   pnpm install --frozen-lockfile, warm pnpm store   17.2s  (incl. prisma generate)
#   cp -Rc node_modules from the warm worktree        31-37s
#
# pnpm's content-addressed store already hardlinks every package, so an install
# is doing roughly the same per-file work the clone is — and it parallelises it
# better. The APFS clone therefore stays OFF by default (--clone-node-modules
# turns it on: it is store-independent, so it still wins on a cold store, e.g.
# right after `pnpm store prune` or on a fresh machine).
#
# What the warm cache is actually worth here is the *template database*: a
# ticket database is CREATE DATABASE ... TEMPLATE (about a second) instead of
# 227 migrations.
#
# The stamp file records which pnpm-lock.yaml the current node_modules was
# built from, so a refresh reinstalls only when the lockfile actually moved.
LOCK="$(lock_hash "$WT" || true)"
STAMP="$WT/$LOCK_STAMP_REL"

# Set when this run installed into an empty node_modules, where the
# postinstall script has just generated the Prisma Client.
GENERATED_BY_INSTALL=0

install_deps() {
  require_cmd pnpm "install it with: corepack enable && corepack prepare pnpm@11 --activate"

  if [[ -d "$WT/node_modules" && -f "$STAMP" && -n "$LOCK" && "$(cat "$STAMP")" == "$LOCK" ]]; then
    info "dependencies already match pnpm-lock.yaml — skipping install"
    return 0
  fi

  if [[ "$CLONE_MODULES" -eq 1 && ! -d "$WT/node_modules" ]]; then
    local warm_lock=""
    [[ -d "$WARM_DIR" ]] && warm_lock="$(lock_hash "$WARM_DIR" || true)"
    if [[ -d "$WARM_DIR/node_modules" && -n "$LOCK" && "$warm_lock" == "$LOCK" ]]; then
      if clone_dir "$WARM_DIR/node_modules" "$WT/node_modules" "node_modules"; then
        printf '%s' "$LOCK" >"$STAMP"
        return 0
      fi
    elif [[ -d "$WARM_DIR/node_modules" ]]; then
      warn "warm cache is at a different pnpm-lock.yaml than $TICKET — refresh it with: bin/worktree-warm.sh"
    else
      warn "no warm cache at $WARM_DIR — build one with: bin/worktree-warm.sh"
    fi
  fi

  local fresh=0
  [[ -d "$WT/node_modules" ]] || fresh=1
  # No CI=1: later `pnpm exec` calls run without it, see different settings and
  # install all over again. confirmModulesPurge=false covers the prompt instead.
  info "installing dependencies (pnpm install --frozen-lockfile)"
  (cd "$WT" && pnpm install --frozen-lockfile --prefer-offline --config.confirmModulesPurge=false) \
    || die "pnpm install failed in $WT — fix the cause, then re-run: bin/worktree-up.sh $TICKET"
  GENERATED_BY_INSTALL="$fresh"
  printf '%s' "$LOCK" >"$STAMP"
}

# A skipped install or a cloned node_modules can carry a Prisma Client for an
# older schema. Regenerating (~4s) means the first typecheck reports real errors
# instead of cache-shaped phantoms.
generate_prisma_client() {
  info "generating Prisma Client (prisma generate)"
  (cd "$WT" && pnpm exec prisma generate >/dev/null) \
    || die "prisma generate failed in $WT — run it manually: cd $WT && pnpm exec prisma generate"
}

if [[ "$INSTALL" -eq 1 ]]; then
  install_deps
else
  warn "skipping dependency install (--no-install)"
fi

# ------------------------------------------------------------------- .env ---
# W-5: generated, never hand-edited.
generate_env "$WT/.env" "$TICKET" "$PORT" "$DB" "$REDIS_DB"

if [[ "$INSTALL" -eq 1 && "$GENERATED_BY_INSTALL" -eq 0 ]]; then
  generate_prisma_client
fi

# ---------------------------------------------------------------- database ---
# W-2/W-3: one database per ticket on the shared watts-postgres container; the
# main checkout's '$DB_MAIN' database is never created, migrated or dropped.
ensure_db_container

# db_exists interpolates its argument into a datname='...' comparison, so assert
# before the first use — worktree-warm.sh already does this, and the guard is
# free. Only reachable via a hostile CW_DB_TEMPLATE, but the inconsistency would
# invite the next reader to assume coverage that was not there.
assert_safe_db "$DB_TEMPLATE"

# A template that is merely behind is still cloned: the migrate step below
# applies the difference. Only a divergent one is refused.
TEMPLATE_USABLE=0
TEMPLATE_BEHIND=0
if db_exists "$DB_TEMPLATE"; then
  TEMPLATE_STATUS=0
  check_db_migrations "$WT" "$DB_TEMPLATE" || TEMPLATE_STATUS=$?
  if [[ "$TEMPLATE_STATUS" -eq 2 ]]; then
    warn "template $DB_TEMPLATE does not match prisma/migrations/ — refusing to clone it"
    list_migrations "never applied to the template:" "$MIG_MISSING"
    list_migrations "applied but not in git (phantom \`migrate dev --name\` migrations):" "$MIG_EXTRA"
    warn "  refresh it with: bin/worktree-warm.sh --rebuild"
    warn "  continuing from an empty database instead — correct, just slower"
  else
    TEMPLATE_USABLE=1
    if [[ "$TEMPLATE_STATUS" -eq 1 ]]; then
      TEMPLATE_BEHIND="$(printf '%s\n' "$MIG_MISSING" | wc -l | tr -d ' ')"
    fi
  fi
else
  warn "no template database $DB_TEMPLATE — build one with: bin/worktree-warm.sh"
fi

FRESH_DB=0
if db_exists "$DB"; then
  info "database $DB already exists"
elif [[ "$TEMPLATE_USABLE" -eq 1 ]]; then
  if [[ "$TEMPLATE_BEHIND" -gt 0 ]]; then
    info "creating $DB from template $DB_TEMPLATE, which is $TEMPLATE_BEHIND migration(s) behind this branch"
  else
    info "creating $DB from template $DB_TEMPLATE (migration history verified)"
  fi
  # The template can be replaced or in use between the check and the clone.
  if ! create_db "$DB" "$DB_TEMPLATE"; then
    warn "could not clone $DB_TEMPLATE — continuing from an empty database"
    create_db "$DB"
  fi
  FRESH_DB=1
else
  info "creating empty database $DB"
  create_db "$DB"
  FRESH_DB=1
fi

# -------------------------------------------------------------- migrations ---
if [[ "$MIGRATE" -eq 1 ]]; then
  MIG_STATUS=0
  check_db_migrations "$WT" "$DB" || MIG_STATUS=$?

  if [[ "$MIG_STATUS" -eq 2 ]]; then
    warn "database $DB has migration history that is not in prisma/migrations/:"
    list_migrations "unknown to git:" "$MIG_EXTRA"
    list_migrations "still missing:" "$MIG_MISSING"
    die "$DB cannot be migrated forward. Recreate it:
    bin/worktree-down.sh $TICKET --force && bin/worktree-up.sh $TICKET
  If the worktree holds work you need, keep it and reset just the database:
    docker exec -i $DB_CONTAINER psql -U $DB_USER -d postgres -c 'DROP DATABASE \"$DB\" WITH (FORCE)'
    bin/worktree-up.sh $TICKET"
  fi

  if [[ "$MIG_STATUS" -eq 1 ]]; then
    migrate_deploy "$WT" "$DB" \
      || die "prisma migrate deploy failed against $DB — recreate it with: bin/worktree-down.sh $TICKET --force && bin/worktree-up.sh $TICKET"
    MIG_STATUS=0
    check_db_migrations "$WT" "$DB" || MIG_STATUS=$?
    if [[ "$MIG_STATUS" -ne 0 ]]; then
      list_migrations "still missing:" "$MIG_MISSING"
      list_migrations "unknown to git:" "$MIG_EXTRA"
      die "'prisma migrate deploy' did not bring $DB in sync with prisma/migrations/"
    fi
  fi

  info "database $DB in sync with prisma/migrations/ ($(disk_migrations "$WT" | wc -l | tr -d ' ') migrations)"

  # A brand-new database has no user to log in as. The dev auth bypass
  # (server/plugins/auth-bypass.ts) needs AUTH_BYPASS_USER to exist as a row.
  if [[ "$FRESH_DB" -eq 1 && "$INSTALL" -eq 1 && -f "$WT/scripts/seed-dev-user.ts" ]]; then
    info "seeding the dev bypass user (scripts/seed-dev-user.ts)"
    # Pin DATABASE_URL exactly as migrate_deploy does. seed-dev-user.ts does
    # `import 'dotenv/config'`, and dotenv does NOT override an already-set
    # variable — so an inherited DATABASE_URL (exported in the caller's shell,
    # a direnv .envrc, a shell profile) would send this upsert to that database
    # instead of the per-ticket one. This is the only write path that could
    # otherwise escape the worktree's own database.
    (cd "$WT" && DATABASE_URL="$(database_url "$DB")" pnpm exec tsx scripts/seed-dev-user.ts >/dev/null) \
      || warn "seeding the dev user failed — log-in via the auth bypass will 401 until you run: cd '$WT' && env -u DATABASE_URL pnpm exec tsx scripts/seed-dev-user.ts"
  fi
else
  warn "skipping migrations (--no-migrate) — $DB may not match prisma/migrations/"
fi

# ----------------------------------------------------------- generated types ---
# `pnpm lint` and `pnpm typecheck` need .nuxt/ types. It is deliberately NOT
# warm-cloned: .nuxt/tsconfig*.json contains absolute paths, so a cloned one
# would point typecheck at the warm worktree's files.
# A refresh skips it when its inputs are unchanged: it is slow, and it clears
# .nuxt/ under a running dev server. The stamp lives outside .nuxt/, which a dev
# server clears on start.
PREPARE_STAMP="$WT/node_modules/.cw-prepare-stamp"
if [[ "$PREPARE" -eq 1 && "$INSTALL" -eq 1 ]]; then
  PREPARE_HASH="$(cd "$WT" && cat pnpm-lock.yaml nuxt.config.ts package.json | shasum -a 256 | cut -d' ' -f1)"
  if [[ "$FORCE_PREPARE" -eq 0 && -f "$WT/.nuxt/tsconfig.json" && -f "$PREPARE_STAMP" && "$(cat "$PREPARE_STAMP")" == "$PREPARE_HASH" ]]; then
    info "Nuxt types are current — skipping 'nuxt prepare' (--force-prepare runs it anyway)"
  else
    info "generating Nuxt types (nuxt prepare)"
    rm -f "$PREPARE_STAMP"
    if (cd "$WT" && pnpm exec nuxt prepare >/dev/null 2>&1); then
      printf '%s' "$PREPARE_HASH" >"$PREPARE_STAMP"
    else
      warn "'nuxt prepare' failed — run it manually before typecheck: cd $WT && pnpm exec nuxt prepare"
    fi
  fi
else
  warn "skipping 'nuxt prepare' — run it before typecheck: cd $WT && pnpm exec nuxt prepare"
fi

# ------------------------------------------------------------------ report ---
cat <<EOF

$(info "ready")

  worktree   $WT
  branch     $BRANCH
  database   $DB  (container $DB_CONTAINER, host port $DB_PORT)
  redis db   $REDIS_DB  (container $REDIS_CONTAINER, shared, index 0 is the main checkout's)
  dev server http://localhost:$PORT

  cd $WT
  bin/worktree-dev.sh           # dev server on $PORT — NOT bare 'pnpm dev', which
                                # ignores .env's PORT and binds 3099, the main checkout's

  apply this branch's migrations (merge $BASE_BRANCH first to get newer ones):
    pnpm exec prisma migrate deploy
  new migration (never 'prisma migrate dev --name' in automation — it prompts and invents migrations):
    pnpm exec prisma migrate dev --name my_change     # interactive shells only

  verify:  cd $WT && pnpm lint && pnpm typecheck && pnpm test:unit
  cleanup: bin/worktree-down.sh $TICKET
EOF
