import { beforeEach, describe, expect, it, vi } from 'vitest'

const { getById, shareTokenFindUnique, shareTokenFindMany, planFindUnique, wellnessFindUnique } =
  vi.hoisted(() => ({
    wellnessFindUnique: vi.fn(),
    getById: vi.fn(),
    shareTokenFindUnique: vi.fn(),
    shareTokenFindMany: vi.fn(),
    planFindUnique: vi.fn()
  }))

vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getById }
}))
vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: {}
}))
vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamToWorkout: async (workout: any) => ({ ...workout, streams: { watts: [100] } })
}))
vi.mock('../../../../../server/utils/readiness-scale', () => ({
  getReadinessScale: async () => null
}))
vi.stubGlobal('defineRouteMeta', vi.fn())
vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('getRouterParam', () => 'token')
vi.stubGlobal('createError', (error: object) => Object.assign(new Error(), error))
vi.stubGlobal('prisma', {
  shareToken: { findUnique: shareTokenFindUnique, findMany: shareTokenFindMany },
  trainingPlan: { findUnique: planFindUnique },
  wellness: { findUnique: wellnessFindUnique }
})

const call = async () =>
  (await import('../../../../../server/api/share/[token].get')).default({} as any) as any

const share = (resourceType: string, accessMode: string | null = 'FULL') => ({
  resourceType,
  resourceId: 'resource',
  userId: 'owner',
  accessMode,
  expiresAt: null,
  user: { name: 'Owner' }
})

beforeEach(() => vi.clearAllMocks())

describe('GET /api/share/:token', () => {
  it('names the scale of a readiness without its history', async () => {
    shareTokenFindUnique.mockResolvedValue(share('WELLNESS'))
    wellnessFindUnique.mockResolvedValue({
      userId: 'owner',
      readiness: 8,
      history: [{ source: 'manual', changes: 'created' }]
    })

    const { data } = await call()

    expect(data).toEqual({ readiness: 8, readinessOutOf: 100 })
  })

  it('shares the sleep of a provider that sends seconds only', async () => {
    shareTokenFindUnique.mockResolvedValue(share('WELLNESS'))
    wellnessFindUnique.mockResolvedValue({ userId: 'owner', sleepSecs: 27000, sleepHours: null })

    expect((await call()).data).toEqual({ sleepSecs: 27000, sleepHours: 7.5 })
  })

  it('returns only the public fields of a workout', async () => {
    shareTokenFindUnique.mockResolvedValue(share('WORKOUT', 'PREVIEW'))
    getById.mockResolvedValue({
      id: 'workout',
      title: 'Ride',
      userId: 'owner',
      externalId: 'x',
      notes: 'private',
      rawJson: {}
    })
    expect((await call()).data).toEqual({
      id: 'workout',
      title: 'Ride',
      hasStreams: true,
      hasVelocity: false
    })
  })

  it.each(['PREVIEW', null])('does not serve a training plan for a %s link', async (accessMode) => {
    shareTokenFindUnique.mockResolvedValue(share('TRAINING_PLAN', accessMode))
    await expect(call()).rejects.toMatchObject({ statusCode: 404 })
    expect(planFindUnique).not.toHaveBeenCalled()
  })

  it('links the workouts of a full plan only through current links of the owner', async () => {
    shareTokenFindUnique.mockResolvedValue(share('TRAINING_PLAN'))
    planFindUnique.mockResolvedValue({
      id: 'plan',
      blocks: [{ weeks: [{ workouts: [{ id: 'a' }, { id: 'b', shareToken: 'old' }] }] }]
    })
    shareTokenFindMany.mockResolvedValue([{ resourceId: 'a', token: 'token-a' }])

    const { data } = await call()

    expect(data.blocks[0].weeks[0].workouts).toEqual([
      { id: 'a', shareToken: { token: 'token-a' } },
      { id: 'b', shareToken: null }
    ])
    expect(shareTokenFindMany).toHaveBeenCalledWith({
      where: {
        resourceType: 'PLANNED_WORKOUT',
        resourceId: { in: ['a', 'b'] },
        userId: 'owner',
        OR: [{ expiresAt: null }, { expiresAt: { gt: expect.any(Date) } }]
      }
    })
  })

  it('gives a moved workout of an active plan its new weekday (CW-1441)', async () => {
    shareTokenFindUnique.mockResolvedValue(share('TRAINING_PLAN'))
    planFindUnique.mockResolvedValue({
      id: 'plan',
      isTemplate: false,
      blocks: [{ weeks: [{ workouts: [{ id: 'a', dayIndex: 0, date: new Date('2027-01-06') }] }] }]
    })
    shareTokenFindMany.mockResolvedValue([])

    const { data } = await call()

    expect(data.blocks[0].weeks[0].workouts[0].dayIndex).toBe(2)
  })
})
