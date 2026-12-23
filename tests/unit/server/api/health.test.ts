import { beforeEach, describe, expect, it, vi } from 'vitest'

const queryRaw = vi.fn()
const setResponseStatusMock = vi.fn()
const setResponseHeaderMock = vi.fn()

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('setResponseStatus', setResponseStatusMock)
vi.stubGlobal('setResponseHeader', setResponseHeaderMock)

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    $queryRaw: (...args: unknown[]) => queryRaw(...args)
  }
}))

const deepHealth = vi.fn()
vi.mock('../../../../server/utils/deep-health', () => ({ getDeepHealth: () => deepHealth() }))

const getHandler = async () => {
  const mod = await import('../../../../server/api/health.get')
  return mod.default
}

describe('GET /api/health', () => {
  beforeEach(() => {
    queryRaw.mockReset()
    setResponseStatusMock.mockClear()
    setResponseHeaderMock.mockClear()
  })

  it('returns ok when the database is reachable', async () => {
    queryRaw.mockResolvedValue([{ '?column?': 1 }])

    const handler = await getHandler()
    const result = await handler({} as any)

    expect(result).toMatchObject({
      status: 'ok',
      checks: {
        database: {
          status: 'connected'
        }
      }
    })
    expect(result.error).toBeUndefined()
  })

  it('reports the commit and which copy answers', async () => {
    queryRaw.mockResolvedValue([{ '?column?': 1 }])
    vi.stubEnv('COMMIT_SHA', 'abc123')
    vi.stubEnv('RELEASE_SERVICE', 'some-stack_app-green')

    const handler = await getHandler()
    expect(await handler({} as any)).toMatchObject({ commit: 'abc123', release: 'green' })

    vi.unstubAllEnvs()
  })

  it('tells about Redis, storage and the worker only when asked, without failing for them', async () => {
    queryRaw.mockResolvedValue([{ '?column?': 1 }])
    deepHealth.mockResolvedValue({ redis: { status: 'failed' } })

    const handler = await getHandler()
    expect((await handler({ path: '/api/health' } as any)).checks).not.toHaveProperty('redis')
    expect(deepHealth).not.toHaveBeenCalled()

    const result = await handler({ path: '/api/health?deep=1' } as any)
    expect(result).toMatchObject({ status: 'ok', checks: { redis: { status: 'failed' } } })
    expect(setResponseStatusMock).not.toHaveBeenCalled()
  })

  it('sanitizes database errors in the 503 response and logs the full error', async () => {
    const sensitiveError = new Error(
      "Can't reach database server at `db.internal.example:5432` with password=supersecret"
    )
    queryRaw.mockRejectedValue(sensitiveError)
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const handler = await getHandler()
    const result = await handler({} as any)

    expect(result).toMatchObject({
      status: 'error',
      checks: {
        database: {
          status: 'disconnected'
        }
      },
      error: 'Database connection error'
    })
    expect(JSON.stringify(result)).not.toContain('db.internal.example')
    expect(JSON.stringify(result)).not.toContain('supersecret')
    expect(JSON.stringify(result)).not.toContain(sensitiveError.message)
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      '[health] Database connection check failed:',
      sensitiveError
    )

    consoleErrorSpy.mockRestore()
  })
})
