import { beforeEach, describe, expect, it, vi } from 'vitest'

const { getById, tx } = vi.hoisted(() => ({
  getById: vi.fn(),
  tx: {
    $queryRaw: vi.fn(),
    trainingPlan: { update: vi.fn() },
    trainingBlock: { updateMany: vi.fn() },
    trainingWeek: { update: vi.fn() }
  }
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getRouterParam', () => 'plan-1')
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (error: any) => Object.assign(new Error(error.message), error))

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn().mockResolvedValue({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/repositories/trainingPlanRepository', () => ({
  trainingPlanRepository: { getById }
}))
vi.mock('../../../../../server/utils/planned-workout-service', () => ({}))
vi.mock('../../../../../server/utils/plan-logic', () => ({}))
vi.mock('../../../../../server/utils/date', async (original) => ({
  ...(await original<typeof import('../../../../../server/utils/date')>()),
  getUserTimezone: vi.fn().mockResolvedValue('UTC'),
  getUserLocalDate: vi.fn(() => new Date('2026-03-04T00:00:00Z'))
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    workout: { aggregate: vi.fn().mockResolvedValue({ _sum: { durationSec: 4 * 600 * 60 } }) },
    $transaction: (fn: any) => fn(tx)
  }
}))

const plan = {
  status: 'ACTIVE',
  recoveryRhythm: 4,
  blocks: [
    {
      type: 'BASE',
      order: 1,
      durationWeeks: 1,
      weeks: [
        {
          id: 'week-1',
          weekNumber: 1,
          startDate: new Date('2026-03-02T00:00:00Z'),
          endDate: new Date('2026-03-08T00:00:00Z'),
          isRecovery: false,
          volumeTargetMinutes: 300
        }
      ]
    }
  ]
}

describe('PATCH /api/plans/:id/settings (CW-1218)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getById.mockResolvedValue(plan)
  })

  const patch = async (body: object) => {
    const { default: handler } = await import('../../../../../server/api/plans/[id]/settings.patch')
    return handler({ body } as any)
  }

  it('saves the settings and the new week targets', async () => {
    await patch({ volumeHours: 8, recoveryRhythm: 3, customInstructions: 'No Mondays' })

    expect(getById).toHaveBeenCalledWith('plan-1', 'user-1', expect.anything(), tx)
    expect(tx.trainingPlan.update.mock.calls[0]![0].data).toMatchObject({
      weeklyVolumeMinutes: 480,
      recoveryRhythm: 3,
      customInstructions: 'No Mondays'
    })
    expect(tx.trainingBlock.updateMany.mock.calls[0]![0].data).toEqual({ recoveryWeekIndex: 3 })
    expect(tx.trainingWeek.update).toHaveBeenCalledWith({
      where: { id: 'week-1' },
      data: { isRecovery: false, volumeTargetMinutes: 480, tssTarget: 400 }
    })
  })

  it('leaves blocks and weeks alone when only the instructions change', async () => {
    await patch({ recoveryRhythm: 4, customInstructions: '' })
    expect(tx.trainingPlan.update).toHaveBeenCalled()
    expect(tx.trainingBlock.updateMany).not.toHaveBeenCalled()
    expect(tx.trainingWeek.update).not.toHaveBeenCalled()
  })

  it('refuses other plans, ended plans and invalid values', async () => {
    await expect(patch({ volumeHours: 0 })).rejects.toMatchObject({ statusCode: 400 })
    getById.mockResolvedValueOnce({ ...plan, status: 'ABANDONED' })
    await expect(patch({ volumeHours: 8 })).rejects.toMatchObject({ statusCode: 409 })
    getById.mockResolvedValueOnce(null)
    await expect(patch({ volumeHours: 8 })).rejects.toMatchObject({ statusCode: 404 })
    expect(tx.trainingPlan.update).not.toHaveBeenCalled()
  })
})
