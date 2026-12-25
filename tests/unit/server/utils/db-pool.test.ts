import { describe, expect, it } from 'vitest'
import { resolveDbPoolConfig } from '../../../../server/utils/db'

describe('resolveDbPoolConfig', () => {
  it('applies production-safe defaults with no statement_timeout', () => {
    const config = resolveDbPoolConfig({
      DATABASE_URL: 'postgresql://user:pass@localhost:5432/watts'
    })

    expect(config).toEqual({
      connectionString: 'postgresql://user:pass@localhost:5432/watts',
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 30_000
    })
    expect((config as any).options).toBeUndefined()
    expect((config as any).statement_timeout).toBeUndefined()
  })

  it('reads positive integer overrides from environment variables', () => {
    const config = resolveDbPoolConfig({
      DATABASE_URL: 'postgresql://user:pass@localhost:5432/watts',
      DB_POOL_MAX: '32',
      DB_POOL_IDLE_TIMEOUT_MS: '45000',
      DB_POOL_CONNECTION_TIMEOUT_MS: '15000'
    })

    expect(config).toEqual({
      connectionString: 'postgresql://user:pass@localhost:5432/watts',
      max: 32,
      idleTimeoutMillis: 45_000,
      connectionTimeoutMillis: 15_000
    })
  })

  it('falls back to defaults on invalid or non-positive values', () => {
    const config = resolveDbPoolConfig({
      DATABASE_URL: 'postgresql://user:pass@localhost:5432/watts',
      DB_POOL_MAX: '0',
      DB_POOL_IDLE_TIMEOUT_MS: '-100',
      DB_POOL_CONNECTION_TIMEOUT_MS: 'abc'
    })

    expect(config).toEqual({
      connectionString: 'postgresql://user:pass@localhost:5432/watts',
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 30_000
    })
  })
})
