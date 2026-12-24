import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { H3Event } from 'h3'

const mocks = vi.hoisted(() => ({
  dispatch: vi.fn(),
  findMany: vi.fn(),
  findFirst: vi.fn(),
  claim: vi.fn()
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'athlete' })
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask: mocks.dispatch }))
vi.mock('../../../../../server/utils/quotas/engine', () => ({
  getQuotaStatus: async () => null
}))
vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/date')>()),
  getUserTimezone: async () => 'America/New_York'
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    workout: { findMany: mocks.findMany, findFirst: mocks.findFirst, updateMany: mocks.claim }
  }
}))

const workout = (id: string, aiAnalysisStatus: string, ageMinutes = 0) => ({
  id,
  aiAnalysisStatus,
  updatedAt: new Date(Date.now() - ageMinutes * 60 * 1000)
})

describe('POST /api/workouts/analyze-all (CW-1224)', () => {
  let handler: (event: H3Event) => Promise<any>

  beforeEach(async () => {
    vi.clearAllMocks()
    vi.stubGlobal('defineRouteMeta', vi.fn())
    vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
    mocks.claim.mockResolvedValue({ count: 1 })
    mocks.dispatch.mockResolvedValue({ id: 'run-1' })
    handler = (await import('../../../../../server/api/workouts/analyze-all.post')).default as any
  })

  it('does not queue a workout whose analysis is already queued', async () => {
    mocks.findMany.mockResolvedValue([
      workout('queued', 'PENDING'),
      workout('lost', 'PENDING', 10),
      workout('new', 'NOT_STARTED')
    ])
    await expect(handler({} as H3Event)).resolves.toMatchObject({ total: 2, triggered: 2 })
    expect(mocks.dispatch.mock.calls.map((call) => call[1].workoutId)).toEqual(['lost', 'new'])
  })

  it('does not count a workout another request claimed first', async () => {
    mocks.findMany.mockResolvedValue([workout('new', 'NOT_STARTED')])
    mocks.claim.mockResolvedValue({ count: 0 })
    await expect(handler({} as H3Event)).resolves.toMatchObject({ triggered: 0, failed: 0 })
    expect(mocks.dispatch).not.toHaveBeenCalled()
  })

  it("includes today's workouts up to the end of the athlete's day", async () => {
    vi.useFakeTimers({ now: new Date('2026-06-10T18:00:00Z') })
    mocks.findMany.mockResolvedValue([])
    await handler({} as H3Event)
    vi.useRealTimers()
    expect(mocks.findMany.mock.calls[0]![0].where.date).toEqual({
      lte: new Date('2026-06-11T03:59:59.999Z')
    })
  })
})
