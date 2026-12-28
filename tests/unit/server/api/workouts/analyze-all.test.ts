import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { H3Event } from 'h3'

const mocks = vi.hoisted(() => ({
  dispatch: vi.fn(),
  activeTags: vi.fn(),
  body: undefined as unknown,
  findMany: vi.fn(),
  findFirst: vi.fn(),
  claim: vi.fn()
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'athlete' })
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({
  dispatchTask: mocks.dispatch,
  findActiveRunTags: mocks.activeTags
}))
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
    vi.stubGlobal('readValidatedBody', async (_: unknown, parse: (body: unknown) => unknown) =>
      parse(mocks.body)
    )
    mocks.body = undefined
    mocks.activeTags.mockResolvedValue(new Set())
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

  const queued = () => mocks.dispatch.mock.calls.map((call) => call[1].workoutId)

  it('renews outdated analyses', async () => {
    mocks.findMany.mockResolvedValue([workout('edited', 'OUTDATED')])
    await expect(handler({} as H3Event)).resolves.toMatchObject({ triggered: 1 })
    expect(queued()).toEqual(['edited'])
  })

  it('takes up the workouts that the quota had left out', async () => {
    mocks.findMany.mockResolvedValue([workout('skipped', 'QUOTA_EXCEEDED')])
    await expect(handler({} as H3Event)).resolves.toMatchObject({ triggered: 1 })
    expect(queued()).toEqual(['skipped'])
    expect(mocks.findMany.mock.calls[0]![0].where.OR).toContainEqual({
      aiAnalysisStatus: 'QUOTA_EXCEEDED'
    })
  })

  it('leaves the earlier status when a run cannot be started', async () => {
    mocks.findMany.mockResolvedValue([workout('edited', 'OUTDATED')])
    mocks.dispatch.mockRejectedValue(new Error('Redis is down'))
    await expect(handler({} as H3Event)).resolves.toMatchObject({ failed: 1 })
    expect(mocks.claim.mock.calls.at(-1)![0].data).toEqual({ aiAnalysisStatus: 'OUTDATED' })
  })

  it('reaches the untried workouts before the ones that failed', async () => {
    const failed = Array.from({ length: 10 }, (_, i) => workout(`failed-${i}`, 'FAILED', 10 + i))
    mocks.findMany.mockResolvedValue([...failed, workout('old', 'NOT_STARTED')])
    await handler({} as H3Event)
    // The one that was tried last waits for the next batch
    expect(queued()).toEqual([
      'old',
      ...failed
        .slice(1)
        .reverse()
        .map(({ id }) => id)
    ])
  })

  it('starts an analysis again whose run died, but not one that still has a job', async () => {
    mocks.findMany.mockResolvedValue([
      workout('working', 'PROCESSING', 5),
      workout('waiting', 'PENDING', 20),
      workout('died', 'PROCESSING', 20)
    ])
    mocks.activeTags.mockResolvedValue(new Set(['workout:waiting']))
    await handler({} as H3Event)
    expect(queued()).toEqual(['died'])
    expect(mocks.findMany.mock.calls[0]![0].where.OR).toContainEqual({
      aiAnalysisStatus: 'PROCESSING'
    })
  })

  it('leaves out the workouts that the athlete has filtered out', async () => {
    mocks.body = { workoutIds: ['run'] }
    mocks.findMany.mockResolvedValue([
      workout('ride', 'NOT_STARTED'),
      workout('run', 'NOT_STARTED')
    ])
    await expect(handler({} as H3Event)).resolves.toMatchObject({ total: 1 })
    expect(queued()).toEqual(['run'])

    mocks.dispatch.mockClear()
    mocks.body = { workoutIds: [] }
    await expect(handler({} as H3Event)).resolves.toMatchObject({ triggered: 0 })
  })
})
