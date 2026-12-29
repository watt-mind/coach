import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { H3Event } from 'h3'

const mocks = vi.hoisted(() => ({
  dispatch: vi.fn(),
  body: undefined as unknown,
  findMany: vi.fn(),
  findUnique: vi.fn(),
  claim: vi.fn(),
  workouts: vi.fn()
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'athlete' })
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask: mocks.dispatch }))
vi.mock('../../../../../server/utils/task-run-events', () => ({
  publishTaskRunStartedEvent: vi.fn()
}))
vi.mock('../../../../../server/utils/quotas/http', () => ({ assertQuotaAllowed: vi.fn() }))
vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/date')>()),
  getUserTimezone: async () => 'UTC'
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    nutrition: {
      findMany: mocks.findMany,
      findUnique: mocks.findUnique,
      updateMany: mocks.claim
    },
    workout: { findMany: mocks.workouts }
  }
}))

const day = (id: string, aiAnalysisStatus: string | null, ageMinutes = 0) => ({
  id,
  userId: 'athlete',
  aiAnalysisStatus,
  date: new Date('2026-05-04T00:00:00Z'),
  calories: 2000,
  updatedAt: new Date(Date.now() - ageMinutes * 60 * 1000)
})

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('defineRouteMeta', vi.fn())
  vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
  vi.stubGlobal('readValidatedBody', async (_: unknown, parse: (body: unknown) => unknown) =>
    parse(mocks.body)
  )
  mocks.body = undefined
  vi.stubGlobal('getRouterParam', () => 'n1')
  mocks.claim.mockResolvedValue({ count: 1 })
  mocks.dispatch.mockResolvedValue({ id: 'run-1' })
})

describe('POST /api/nutrition/analyze-all', () => {
  const post = async () =>
    ((await import('../../../../../server/api/nutrition/analyze-all.post')).default as any)(
      {} as H3Event
    )

  it('leaves out the days that the athlete has filtered out', async () => {
    mocks.body = { nutritionIds: ['shown'] }
    mocks.findMany.mockResolvedValue([day('hidden', null), day('shown', null)])
    await expect(post()).resolves.toMatchObject({ total: 1 })
    expect(mocks.dispatch.mock.calls.map((call) => call[1].nutritionId)).toEqual(['shown'])
  })

  it('queues only days without an analysis in progress', async () => {
    mocks.findMany.mockResolvedValue([
      day('queued', 'PENDING'),
      day('lost', 'PENDING', 10),
      day('working', 'PROCESSING', 10),
      day('died', 'PROCESSING', 20),
      day('new', null)
    ])

    await expect(post()).resolves.toMatchObject({ total: 3, triggered: 3 })

    expect(mocks.dispatch.mock.calls.map((call) => call[1].nutritionId)).toEqual([
      'lost',
      'died',
      'new'
    ])
    expect(mocks.findMany.mock.calls[0]![0].where.OR).toContainEqual({
      aiAnalysisStatus: 'PROCESSING'
    })
  })

  it('does not let the days that failed fill every batch', async () => {
    mocks.findMany.mockResolvedValue([
      ...Array.from({ length: 10 }, (_, i) => day(`failed-${i}`, 'FAILED', i)),
      day('older', 'NOT_STARTED', 60)
    ])

    await post()

    // The one never tried first, then the failed ones that waited longest
    expect(mocks.dispatch.mock.calls.map((call) => call[1].nutritionId)).toEqual([
      'older',
      ...Array.from({ length: 9 }, (_, i) => `failed-${9 - i}`)
    ])
  })

  it('leaves out empty days before it fills a batch (CW-1521)', async () => {
    const empty = (id: string, date: string) => ({
      ...day(id, null),
      calories: null,
      date: new Date(`${date}T00:00:00Z`)
    })
    const rows = [
      ...Array.from({ length: 10 }, (_, i) => empty(`targets-${i}`, `2026-05-${20 + i}`)),
      empty('training', '2026-05-12'),
      empty('meal', '2026-05-11'),
      { ...empty('note', '2026-05-10'), notes: 'Felt hungry' },
      day('food', null)
    ]
    mocks.findMany.mockResolvedValueOnce(rows).mockResolvedValueOnce([
      { id: 'targets-1', breakfast: [], lunch: null },
      { id: 'meal', breakfast: [{ name: 'Tea' }] }
    ])
    mocks.workouts.mockResolvedValue([{ date: new Date('2026-05-12T18:00:00Z') }])

    await expect(post()).resolves.toMatchObject({ total: 4, triggered: 4 })
    expect(mocks.dispatch.mock.calls.map((call) => call[1].nutritionId)).toEqual([
      'training',
      'meal',
      'note',
      'food'
    ])
  })

  it('leaves a day to the request that claimed it first', async () => {
    mocks.findMany.mockResolvedValue([day('new', 'NOT_STARTED')])
    mocks.claim.mockResolvedValue({ count: 0 })

    await expect(post()).resolves.toMatchObject({ triggered: 0, failed: 0 })
    expect(mocks.dispatch).not.toHaveBeenCalled()
  })
})

describe('POST /api/nutrition/[id]/analyze', () => {
  const post = async () =>
    ((await import('../../../../../server/api/nutrition/[id]/analyze.post')).default as any)(
      {} as H3Event
    )

  it.each([
    ['COMPLETED', 0, 1],
    ['PENDING', 1, 0],
    ['PENDING', 10, 1],
    ['PROCESSING', 10, 0],
    ['PROCESSING', 20, 1]
  ])('of a %s day after %i minutes queues %i jobs', async (status, age, jobs) => {
    mocks.findUnique.mockResolvedValue(day('n1', status, age))
    await expect(post()).resolves.toMatchObject({ success: true })
    expect(mocks.dispatch).toHaveBeenCalledTimes(jobs)
  })
})
