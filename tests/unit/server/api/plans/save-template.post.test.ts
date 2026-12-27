import { beforeEach, describe, expect, it, vi } from 'vitest'

import { getServerSession } from '../../../../../server/utils/session'
import { prisma } from '../../../../../server/utils/db'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('readBody', async (event: any) => event.body)

vi.mock('../../../../../server/utils/session', () => ({ getServerSession: vi.fn() }))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { trainingPlan: { findUnique: vi.fn() }, $transaction: vi.fn() }
}))
vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getForActivityType: vi.fn(async () => ({})) }
}))
vi.mock('../../../../../server/utils/canonical-planned-workout-write', () => ({
  buildTemplateStructureWriteData: vi.fn(() => ({ data: { durationSec: 1200, tss: 20 } }))
}))

const workout = (title: string, extra: Record<string, unknown>) => ({
  title,
  type: 'Ride',
  date: new Date('2026-01-06T00:00:00.000Z'),
  structuredWorkout: null,
  ...extra
})

describe('POST /api/plans/:id/save-template', () => {
  const create = vi.fn()
  const createPlan = vi.fn(async () => ({ id: 'template-1' }))

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'user-1' } } as any)
    vi.mocked((prisma as any).$transaction).mockImplementation(async (fn: any) =>
      fn({
        trainingPlan: { create: createPlan, update: vi.fn() },
        trainingBlock: { create: vi.fn(async () => ({ id: 'block-1' })) },
        trainingWeek: { create: vi.fn(async () => ({ id: 'week-1' })) },
        plannedWorkout: { create }
      })
    )
  })

  it('copies the targets of workouts without structure', async () => {
    vi.mocked((prisma as any).trainingPlan.findUnique).mockResolvedValue({
      userId: 'user-1',
      blocks: [
        {
          weeks: [
            {
              weekNumber: 1,
              workouts: [
                workout('targets', {
                  startTime: '18:30',
                  durationSec: 3600,
                  tss: 50,
                  distanceMeters: 25000,
                  workIntensity: 0.7
                }),
                workout('zero', {
                  durationSec: 0,
                  tss: 0,
                  distanceMeters: null,
                  workIntensity: null
                }),
                workout('structured', { durationSec: 3600, tss: 50, structuredWorkout: {} })
              ]
            }
          ]
        }
      ]
    })
    const handler = (await import('../../../../../server/api/plans/[id]/save-template.post'))
      .default as any

    await handler({ context: { params: { id: 'plan-1' } }, body: { name: 'Template' } })

    const [targets, zero, structured] = create.mock.calls.map((call) => call[0].data)
    expect(targets).toMatchObject({
      startTime: '18:30',
      durationSec: 3600,
      tss: 50,
      distanceMeters: 25000,
      workIntensity: 0.7
    })
    expect(zero).toMatchObject({
      durationSec: 0,
      tss: 0,
      distanceMeters: null,
      workIntensity: null
    })
    expect(structured).toMatchObject({ durationSec: 1200, tss: 20 })
    expect(structured).not.toHaveProperty('distanceMeters')
  })

  it('saves templates as private and computes dayIndex using UTC weekday', async () => {
    const getDaySpy = vi.spyOn(Date.prototype, 'getDay').mockReturnValue(1)
    vi.mocked((prisma as any).trainingPlan.findUnique).mockResolvedValue({
      userId: 'user-1',
      visibility: 'PUBLIC',
      accessState: 'FREE',
      blocks: [
        {
          weeks: [
            {
              weekNumber: 1,
              workouts: [
                // 2026-01-06 is Tuesday UTC (getUTCDay() = 2 -> dayIndex = 1; mocked local getDay() = 1 -> 0)
                workout('tuesday', {
                  date: new Date('2026-01-06T00:00:00.000Z'),
                  durationSec: 3600,
                  tss: 50
                })
              ]
            }
          ]
        }
      ]
    })

    try {
      const handler = (await import('../../../../../server/api/plans/[id]/save-template.post'))
        .default as any

      await handler({ context: { params: { id: 'plan-1' } }, body: { name: 'Template' } })

      expect(createPlan).toHaveBeenCalledWith({
        data: expect.objectContaining({
          visibility: 'PRIVATE',
          accessState: 'PRIVATE',
          slug: null
        })
      })
      expect(create.mock.calls[0]![0].data.dayIndex).toBe(1)
    } finally {
      getDaySpy.mockRestore()
    }
  })
})
