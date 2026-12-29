import { defineConfig } from 'vitest/config'

/**
 * Tests that run SQL against a real Postgres. They delete rows, so `bin/test-db.sh` gives them a
 * database of their own; `DATABASE_URL` from .env is never used.
 */
export default defineConfig({
  test: {
    environment: 'node',
    setupFiles: ['tests/db/no-network.ts'],
    include: ['tests/db/**/*.test.ts'],
    fileParallelism: false
  }
})
