#!/usr/bin/env bash
# Checks the native dependency policy of Dockerfile.e2e with real builds (CW-649):
#   1. the deps stage builds, and its SQLite and bcrypt binaries work;
#   2. when a prebuilt binary is missing, the stage fails at the node-gyp guard
#      instead of compiling from source.
# Arguments are passed on to both `docker build` calls.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

work="$(mktemp -d)"
image="coach-e2e-native-deps-test:$$"
cleanup() {
  docker image rm -f "$image" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

fail() {
  echo "FAILED: $1" >&2
  tail -n 40 "$2" >&2
  exit 1
}

echo "1/2 The deps stage builds and its native modules work"
docker build --progress=plain --target deps -f Dockerfile.e2e -t "$image" "$@" . \
  >"$work/positive.log" 2>&1 || fail "the deps stage does not build" "$work/positive.log"
docker run --rm "$image" node -e "
  const Database = require('better-sqlite3');
  const closed = new Database(':memory:');
  closed.prepare('select 1').get();
  closed.close();
  // Left open on purpose: a broken binary aborts when Node exits.
  const open = new Database(':memory:');
  open.prepare('select 1').get();
  const bcrypt = require('bcrypt');
  if (!bcrypt.compareSync('test', bcrypt.hashSync('test', 4))) process.exit(1);
" >"$work/run.log" 2>&1 || fail "the native modules do not work" "$work/run.log"

echo "2/2 Without the prebuilt binary the deps stage fails at the guard"
# The binaries ship inside the packages, so the ones for bcrypt are removed before
# the rebuild. Without the cache mount, nothing is shared with other builds.
sed -e 's#^attempt=1$#rm -rf node_modules/bcrypt/prebuilds\n&#' \
  -e 's#^RUN --mount=type=cache,id=pnpm-v3,target=/pnpm/store #RUN #' \
  Dockerfile.e2e >"$work/Dockerfile"
grep -q '^rm -rf node_modules/bcrypt/prebuilds$' "$work/Dockerfile" ||
  fail "the test could not change the deps stage" "$work/Dockerfile"
if grep -q 'type=cache' "$work/Dockerfile"; then
  fail "the test could not remove the cache mount" "$work/Dockerfile"
fi

if docker build --progress=plain --target deps -f "$work/Dockerfile" "$@" . \
  >"$work/negative.log" 2>&1; then
  fail "the build succeeded without a prebuilt binary" "$work/negative.log"
fi
# Match the output of the build step (`#12 3.45 text`), not the Dockerfile source
# that BuildKit prints around an error.
said() { grep -Eq "^#[0-9]+ [0-9.]+ .*$1" "$work/negative.log"; }
said 'node-gyp was invoked while installing a native dependency' ||
  fail "the build failed, but not at the node-gyp guard" "$work/negative.log"
said 'could not be installed after 3 attempts' ||
  fail "the build did not stop after its retries" "$work/negative.log"
if said 'native dependency smoke test: ok'; then
  fail "a native module was accepted anyway" "$work/negative.log"
fi

echo "OK"
