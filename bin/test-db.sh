#!/usr/bin/env bash
# Run the tests in tests/db against a real Postgres: a throwaway container with all
# migrations applied, removed at the end. Needs Docker.
#
#   bin/test-db.sh                              # everything
#   bin/test-db.sh tests/db/webhook-claim.test.ts

set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

# Kept in memory and without fsync: the data does not outlive the run.
CONTAINER="$(docker run -d --rm -p 127.0.0.1::5432 --tmpfs /var/lib/postgresql/data \
  -e POSTGRES_USER=watts -e POSTGRES_PASSWORD=password -e POSTGRES_DB=coach_test \
  postgres:16-alpine -c fsync=off)"
trap 'docker rm -f "$CONTAINER" >/dev/null' EXIT

# Over TCP, because the server that initializes the database only listens on the socket.
for attempt in {1..60}; do
  docker exec "$CONTAINER" pg_isready -q -h 127.0.0.1 -U watts -d coach_test && break
  if [[ "$attempt" == 60 ]]; then
    echo 'Postgres did not start within 60 seconds' >&2
    exit 1
  fi
  sleep 1
done

# Set here, so that the DATABASE_URL in .env is not used.
DATABASE_URL="postgresql://watts:password@$(docker port "$CONTAINER" 5432/tcp)/coach_test"
export DATABASE_URL

pnpm exec prisma migrate deploy
pnpm exec vitest run --config vitest.db.config.ts "$@"
