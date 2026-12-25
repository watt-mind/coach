import { beforeEach, describe, expect, it, vi } from 'vitest'

import { executeMcpTool } from '../../../../../server/utils/mcp/execution'

const { keys, db } = vi.hoisted(() => {
  const keys: any[] = []
  const find = (where: any) => {
    const wanted = where.appId_tokenId_toolName_idempotencyKey
    return keys.find((row) => Object.entries(wanted).every(([key, value]) => row[key] === value))
  }
  const db = {
    mcpIdempotencyKey: {
      create: vi.fn(async ({ data }: any) => {
        const { appId, tokenId, toolName, idempotencyKey } = data
        const id = { appId, tokenId, toolName, idempotencyKey }
        if (find({ appId_tokenId_toolName_idempotencyKey: id })) throw new Error('unique')
        keys.push({ ...data })
      }),
      findUnique: vi.fn(async ({ where }: any) => find(where) ?? null),
      update: vi.fn(async ({ where, data }: any) => Object.assign(find(where), data)),
      deleteMany: vi.fn(async ({ where }: any) => {
        const before = keys.length
        for (let i = keys.length - 1; i >= 0; i -= 1) {
          const row = keys[i]
          const matchesId =
            row.appId === where.appId &&
            row.tokenId === where.tokenId &&
            row.toolName === where.toolName &&
            row.idempotencyKey === where.idempotencyKey
          const matchesExp = !where.expiresAt?.lte || new Date(row.expiresAt) <= where.expiresAt.lte
          if (matchesId && matchesExp) keys.splice(i, 1)
        }
        return { count: before - keys.length }
      })
    },
    mcpToolExecution: { create: vi.fn(async () => ({ id: 'audit-1' })), update: vi.fn() },
    user: { findUnique: vi.fn(async () => ({ id: 'user-1', timezone: 'UTC' })) }
  }
  return { keys, db }
})

vi.mock('../../../../../server/utils/db', () => ({ prisma: db }))
vi.mock('../../../../../server/utils/ai-user-settings', () => ({ getUserAiSettings: vi.fn() }))
vi.mock('../../../../../server/utils/ai-tools', () => ({
  getToolsWithContext: vi.fn(),
  isChatToolTemporarilyDisabled: () => false
}))
vi.mock('../../../../../server/utils/quotas/http', () => ({ assertQuotaAllowed: vi.fn() }))

const execute = vi.fn()

function call(overrides: Record<string, unknown> = {}, tokenId = 'token-1') {
  return executeMcpTool(
    {
      userId: 'user-1',
      appId: 'app-1',
      tokenId,
      scopes: ['planning:write'],
      requestId: 'request-1',
      authInfo: {} as any,
      ...overrides
    },
    'create_planned_workout',
    { title: 'Tempo', _idempotencyKey: 'key-1' },
    {
      enabledPhases: new Set(['write']) as any,
      registryTools: { create_planned_workout: { execute } }
    }
  )
}

describe('MCP retries with an idempotency key', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    keys.length = 0
  })

  it('returns the original result without running the tool again', async () => {
    const result = { success: true, workout_id: 'workout-1', run_id: 'run-1' }
    execute.mockResolvedValue(result)

    const first = await call()
    const retry = await call()

    expect(first.structuredContent).toEqual(result)
    expect(retry).toEqual(first)
    expect(execute).toHaveBeenCalledTimes(1)
  })

  it('refuses a retry while the first call is running or after it failed', async () => {
    let finish = (_error: Error) => {}
    execute.mockReturnValue(new Promise((_resolve, reject) => (finish = reject)))

    const first = call()
    await vi.waitFor(() => expect(execute).toHaveBeenCalled())
    await expect(call()).rejects.toMatchObject({ code: 'idempotency_in_progress' })

    finish(new Error('boom'))
    await expect(first).resolves.toMatchObject({ isError: true })
    await expect(call()).rejects.toMatchObject({ code: 'idempotency_failed' })
    expect(execute).toHaveBeenCalledTimes(1)
  })

  it('checks scope and rate limit before returning a saved result', async () => {
    execute.mockResolvedValue({ workout_id: 'workout-1' })
    await call({}, 'token-2')

    await expect(call({ scopes: ['planning:read'] }, 'token-2')).rejects.toMatchObject({
      code: 'insufficient_scope'
    })

    for (let i = 0; i < 119; i += 1) await call({}, 'token-2')
    await expect(call({}, 'token-2')).rejects.toMatchObject({ code: 'rate_limit_exceeded' })
  })

  it('allows reusing an idempotency key after its expiration time passes', async () => {
    execute.mockResolvedValueOnce({ workout_id: 'workout-old' })
    const first = await call({}, 'token-3')
    expect(first.structuredContent).toEqual({ workout_id: 'workout-old' })

    // Simulate expiration of the stored idempotency row
    keys[0].expiresAt = new Date(Date.now() - 1000)

    execute.mockResolvedValueOnce({ workout_id: 'workout-new' })
    const second = await call({}, 'token-3')
    expect(second.structuredContent).toEqual({ workout_id: 'workout-new' })
    expect(execute).toHaveBeenCalledTimes(2)
  })
})
