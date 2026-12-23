import { describe, expect, it, vi } from 'vitest'

const { query } = vi.hoisted(() => ({ query: vi.fn(async () => ({ labels: [], datasets: [] })) }))
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.statusMessage), err))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/analyticsScope', () => ({
  assertAnalyticsScopeAccess: vi.fn(),
  assertWorkoutComparisonAccess: vi.fn()
}))
vi.mock('../../../../../server/utils/repositories/analyticsRepository', () => ({
  analyticsRepository: { query }
}))

const post = async (filters: unknown) => {
  const { default: handler } = await import('../../../../../server/api/analytics/query.post')
  return (handler as any)({
    body: {
      source: 'workouts',
      grouping: 'daily',
      timeRange: { startDate: '2026-01-01', endDate: '2026-02-01' },
      metrics: [{ field: 'tss', aggregation: 'sum' }],
      filters
    }
  })
}

describe('POST /api/analytics/query filters', () => {
  it('forwards them to the repository', async () => {
    const filters = [{ field: 'tss', operator: 'gt', value: 100 }]
    await post(filters)

    expect(query).toHaveBeenCalledWith('user-1', expect.objectContaining({ filters }))
  })

  it('rejects an unknown operator', async () => {
    query.mockClear()
    vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(post([{ field: 'tss', operator: 'like', value: 1 }])).rejects.toMatchObject({
      statusCode: 400
    })
    expect(query).not.toHaveBeenCalled()
  })
})
