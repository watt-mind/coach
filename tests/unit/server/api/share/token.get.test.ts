import { beforeEach, describe, expect, it, vi } from 'vitest'

const { getById, shareTokenFindUnique, shareTokenFindMany, planFindUnique } = vi.hoisted(() => ({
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
vi.stubGlobal('defineRouteMeta', vi.fn())
vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('getRouterParam', () => 'token')
vi.stubGlobal('createError', (error: object) => Object.assign(new Error(), error))
vi.stubGlobal('prisma', {
  shareToken: { findUnique: shareTokenFindUnique, findMany: shareTokenFindMany },
  trainingPlan: { findUnique: planFindUnique }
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
      streams: { watts: [100] }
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
})
