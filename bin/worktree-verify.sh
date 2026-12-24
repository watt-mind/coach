#!/usr/bin/env bash
# Run lint, typecheck and the unit tests one after the other, with a number of
# test workers that leaves room for other worktrees on the same machine.
#
#   bin/worktree-verify.sh                       # everything
#   bin/worktree-verify.sh tests/unit/cli        # only these tests (arguments for vitest)
#   VITEST_MAX_WORKERS=2 bin/worktree-verify.sh  # choose the number of workers yourself
#
# The free memory is read when the script starts. It does not wait for other runs.

source "$(dirname "${BASH_SOURCE[0]}")/worktree-common.sh"

CHECKOUT="$(repo_root)"
cd "$CHECKOUT" || die "cannot enter $CHECKOUT"

if [[ $# -eq 0 ]]; then
  pnpm lint
  pnpm typecheck
fi

# After the typecheck, which needs several GB itself.
if [[ -z "${VITEST_MAX_WORKERS:-}" ]]; then
  VITEST_MAX_WORKERS="$(test_workers "$(cpu_count)" "$(available_memory_mb)")"
  export VITEST_MAX_WORKERS
fi
info "running the unit tests with $VITEST_MAX_WORKERS worker(s) — set VITEST_MAX_WORKERS to change it"
pnpm test:unit "$@"
