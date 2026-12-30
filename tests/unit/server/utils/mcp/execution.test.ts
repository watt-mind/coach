import { beforeEach, describe, expect, it, vi } from 'vitest'

import { refuseWrite } from '../../../../../server/utils/ai-tools/write-refusal'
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
        keys.push({ id: `key-row-${keys.length}`, ...data })
      }),
      findUnique: vi.fn(async ({ where }: any) => find(where) ?? null),
      update: vi.fn(async ({ where, data }: any) => Object.assign(find(where), data)),
      updateMany: vi.fn(async ({ where, data }: any) => {
        const rows = keys.filter(
          (row) =>
            row.id === where.id &&
            (where.status ? row.status === where.status : row.expiresAt <= where.expiresAt.lte)
        )
        rows.forEach((row) => Object.assign(row, data))
        return { count: rows.length }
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

function call(overrides: Record<string, unknown> = {}, tokenId = 'token-1', args: object = {}) {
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
    { title: 'Tempo', _idempotencyKey: 'key-1', ...args },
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

  it.each([{ error: 'invalid day' }, { success: false, message: 'invalid day' }])(
    'allows a single retry after an explicit pre-write refusal %j',
    async (failure) => {
      execute.mockResolvedValueOnce(refuseWrite(failure)).mockResolvedValue({ success: true })
      expect(await call()).toMatchObject({ isError: true })
      expect(db.mcpToolExecution.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ status: 'failed' }) })
      )
      const retries = await Promise.allSettled([call(), call()])
      expect(retries.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
      expect((await call()).structuredContent).toEqual({ success: true })
      expect(execute).toHaveBeenCalledTimes(2)
    }
  )
  it('never retries a failure of unknown write state', async () => {
    execute
      .mockResolvedValueOnce({ success: false, error: 'sync failed' })
      .mockResolvedValue({ success: true })
    expect((await call()).isError).toBe(true)
    await expect(call()).rejects.toMatchObject({ code: 'idempotency_failed' })
    expect(execute).toHaveBeenCalledOnce()
  })
  it('keeps recovery data in both representations of a tool error', async () => {
    const failure = {
      success: false,
      error: 'changed',
      structure_revision: 3,
      matches: [{ id: 'plan' }],
      job: { id: 'job' }
    }
    execute.mockResolvedValueOnce(failure)
    const result = await call()
    expect(result.isError).toBe(true)
    expect(result.structuredContent).toEqual(failure)
    expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(failure) }])
  })
  it('reuses the saved workout when interval generation failed', async () => {
    const result = {
      success: true,
      workout_id: 'ride',
      structure_generation: 'failed',
      structure_error: 'queue down'
    }
    execute.mockResolvedValue(result)
    const first = await call()
    expect(first.structuredContent).toEqual(result)
    expect(keys[0].status).toBe('completed')
    expect(await call()).toEqual(first)
    expect(execute).toHaveBeenCalledOnce()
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

  it('runs the tool once when two requests find the same expired key', async () => {
    execute.mockResolvedValueOnce({ workout_id: 'workout-old' })
    await call()
    keys[0].expiresAt = new Date(Date.now() - 1000)

    execute.mockResolvedValue({ workout_id: 'workout-new' })
    const results = await Promise.allSettled([call(), call()])

    expect(execute).toHaveBeenCalledTimes(2)
    expect(results.filter(({ status }) => status === 'rejected')).toHaveLength(1)
  })

  it('refuses the key for other arguments, but not for the same ones in another order (CW-1437)', async () => {
    execute.mockResolvedValue({ workout_id: 'workout-1' })
    await call({}, 'token-4', { type: 'Ride', tss: 50 })

    await expect(call({}, 'token-4', { type: 'Ride', tss: 60 })).rejects.toMatchObject({
      code: 'idempotency_key_reused'
    })
    await expect(call({}, 'token-4', { tss: 50, type: 'Ride' })).resolves.toMatchObject({
      structuredContent: { workout_id: 'workout-1' }
    })
    expect(execute).toHaveBeenCalledTimes(1)
  })

  it('still returns a response that was saved before the arguments were (CW-1437)', async () => {
    const response = { content: [], structuredContent: { workout_id: 'workout-1' } }
    execute.mockResolvedValue({})
    await call({}, 'token-5')
    keys[0].responseHash = JSON.stringify(response)

    await expect(call({}, 'token-5')).resolves.toEqual(response)
  })

  it('reports a tool that says it failed as an error (CW-1437)', async () => {
    const result = { success: false, error: 'Planned workout not found' }
    execute.mockResolvedValue(result)

    await expect(call({}, 'token-6')).resolves.toMatchObject({
      isError: true,
      structuredContent: result
    })
    expect(db.mcpToolExecution.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'failed', errorCode: 'tool_error' })
      })
    )
    expect(keys[0].status).toBe('failed')
  })

  it('does not take the error of a job for one of its status request (CW-1437)', async () => {
    execute.mockResolvedValue({ job_id: 'job-1', status: 'FAILED', error: 'No data' })
    expect((await call({}, 'token-7')).isError).toBeUndefined()
  })
})

describe('the arguments of an MCP client', () => {
  const runTool = (toolName: string, tool: any, args: object) =>
    executeMcpTool(
      {
        userId: 'user-1',
        appId: 'app-1',
        tokenId: 'token-args',
        scopes: ['health:write'],
        requestId: 'request-1',
        authInfo: {} as any
      },
      toolName,
      args as any,
      { enabledPhases: new Set(['write']) as any, registryTools: { [toolName]: tool } }
    )

  it('get the defaults and conversions of the schema, such as the day of today', async () => {
    const { wellnessTools } = await import('../../../../../server/utils/ai-tools/wellness')
    const { update_daily_wellness } = wellnessTools('user-1', 'UTC', {
      aiRequireToolApproval: false
    })
    const { inputSchema } = update_daily_wellness
    const execute = vi.fn(async (_args: any) => ({ success: true }))
    const tool = { inputSchema, execute }

    await runTool('update_daily_wellness', tool, { mood: 7 })
    expect(execute).toHaveBeenCalledWith({
      mood: 7,
      date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/)
    })
    await runTool('update_daily_wellness', tool, { mood: 7, date: '2026-03-04' })
    expect(execute).toHaveBeenLastCalledWith({ mood: 7, date: '2026-03-04' })

    const refused = await runTool('update_daily_wellness', tool, { mood: 70 })
    expect(refused).toMatchObject({
      isError: true,
      structuredContent: { error: expect.stringContaining('mood') }
    })
    expect(execute).toHaveBeenCalledTimes(2)
  })
})
