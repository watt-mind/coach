import { beforeEach, describe, expect, it, vi } from 'vitest'
import handler from '../../../../../server/api/public/plans/access/[token].get'

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    shareToken: {
      findUnique: vi.fn(),
      findMany: vi.fn()
    },
    trainingPlan: {
      findFirst: vi.fn()
    }
  }
}))

vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('createError', (err: any) =>
    Object.assign(new Error(err.statusMessage || err.message), err)
  )
  vi.stubGlobal('getRouterParam', (event: any) => event?.params?.token)
})

vi.mock('../../../../../server/utils/db', () => ({
  prisma: prismaMock
}))

function basePlan() {
  return {
    id: 'plan-1',
    name: 'Marathon Build',
    startDate: new Date('2026-05-01T00:00:00.000Z'),
    visibility: 'PRIVATE',
    accessState: 'PRIVATE',
    user: { name: 'Coach A' },
    sampleWeeks: [{ weekId: 'week-1' }],
    blocks: [
      {
        id: 'block-1',
        order: 1,
        name: 'Base',
        type: 'BASE',
        weeks: [
          {
            id: 'week-1',
            weekNumber: 1,
            workouts: [{ id: 'pw-1', title: 'Long Run', dayIndex: 0, date: new Date('2026-05-01') }]
          }
        ]
      }
    ]
  }
}

describe('GET /api/public/plans/access/[token]', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('includes startDate and attaches active workout share tokens for FULL plan shares', async () => {
    prismaMock.shareToken.findUnique.mockResolvedValue({
      token: 'plan-token',
      resourceType: 'TRAINING_PLAN',
      resourceId: 'plan-1',
      userId: 'coach-1',
      accessMode: 'FULL',
      expiresAt: null,
      user: { name: 'Coach A', deactivatedAt: null }
    })
    prismaMock.trainingPlan.findFirst.mockResolvedValue(basePlan())
    prismaMock.shareToken.findMany.mockResolvedValue([
      { resourceId: 'pw-1', token: 'workout-share-token' }
    ])

    const res = await handler({ params: { token: 'plan-token' } } as any)

    expect(res.plan.startDate).toEqual(new Date('2026-05-01T00:00:00.000Z'))
    expect(res.plan.blocks[0].weeks[0].workouts[0].shareToken).toEqual({
      token: 'workout-share-token'
    })
  })

  it('does not attach workout share tokens for PREVIEW plan shares', async () => {
    prismaMock.shareToken.findUnique.mockResolvedValue({
      token: 'preview-token',
      resourceType: 'TRAINING_PLAN',
      resourceId: 'plan-1',
      userId: 'coach-1',
      accessMode: 'PREVIEW',
      expiresAt: null,
      user: { name: 'Coach A', deactivatedAt: null }
    })
    prismaMock.trainingPlan.findFirst.mockResolvedValue(basePlan())

    const res = await handler({ params: { token: 'preview-token' } } as any)

    expect(prismaMock.shareToken.findMany).not.toHaveBeenCalled()
    expect(res.plan.blocks[0].weeks[0].workouts[0].shareToken).toBeUndefined()
  })
})
