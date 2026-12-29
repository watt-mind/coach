import { beforeEach, describe, expect, it, vi } from 'vitest'

import { getServerSession } from '../../../../../server/utils/session'
import { prisma } from '../../../../../server/utils/db'
import { buildTemplateStructureWriteData } from '../../../../../server/utils/canonical-planned-workout-write'
import { sportSettingsRepository } from '../../../../../server/utils/repositories/sportSettingsRepository'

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

const actual = await vi.importActual<any>(
  '../../../../../server/utils/canonical-planned-workout-write'
)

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

  it('keeps plan notes and difficulty in a personal template', async () => {
    const details = { coachNotes: 'Build\n& hold', athleteNotes: 'Easy 🚴', difficulty: 8 }
    vi.mocked((prisma as any).trainingPlan.findUnique).mockResolvedValue({
      userId: 'user-1',
      blocks: [],
      ...details
    })
    const handler = (await import('../../../../../server/api/plans/[id]/save-template.post'))
      .default as any
    await handler({ context: { params: { id: 'plan-1' } }, body: { name: 'Template' } })
    expect(createPlan).toHaveBeenCalledWith({ data: expect.objectContaining(details) })
  })

  it('keeps a load that the athlete gave a session without steps', async () => {
    const entered = workout('entered', { tss: 55, rawJson: { coachWattsEnteredLoad: 55 } })
    const outdated = workout('other', { tss: 60, rawJson: { coachWattsEnteredLoad: 55 } })
    vi.mocked((prisma as any).trainingPlan.findUnique).mockResolvedValue({
      userId: 'user-1',
      blocks: [{ weeks: [{ weekNumber: 1, workouts: [entered, outdated] }] }]
    })
    const handler = (await import('../../../../../server/api/plans/[id]/save-template.post'))
      .default as any
    await handler({ context: { params: { id: 'plan-1' } }, body: { name: 'Template' } })

    expect(create.mock.calls.map(([call]) => call.data.rawJson)).toEqual([
      { coachWattsEnteredLoad: 55 },
      undefined
    ])
  })

  it('marks a plain template workout as local even if its source was synced', async () => {
    const ride = workout('steady', { syncStatus: 'SYNCED', externalId: '123' })
    vi.mocked((prisma as any).trainingPlan.findUnique).mockResolvedValue({
      userId: 'user-1',
      blocks: [{ weeks: [{ weekNumber: 1, workouts: [ride] }] }]
    })
    const handler = (await import('../../../../../server/api/plans/[id]/save-template.post'))
      .default as any
    await handler({ context: { params: { id: 'plan-1' } }, body: { name: 'Template' } })
    expect(create.mock.calls[0]![0].data.syncStatus).toBe('LOCAL_ONLY')
  })

  it('preserves planned distance when timed steps give no distance', async () => {
    vi.mocked(buildTemplateStructureWriteData).mockImplementationOnce(
      actual.buildTemplateStructureWriteData
    )
    const session = workout('steady', {
      distanceMeters: 31000,
      structuredWorkout: {
        steps: [{ type: 'Active', durationSeconds: 3600, heartRate: { value: 140, units: 'bpm' } }]
      }
    })
    vi.mocked((prisma as any).trainingPlan.findUnique).mockResolvedValue({
      userId: 'user-1',
      blocks: [{ weeks: [{ weekNumber: 1, workouts: [session] }] }]
    })
    const handler = (await import('../../../../../server/api/plans/[id]/save-template.post'))
      .default as any
    await handler({ context: { params: { id: 'plan-1' } }, body: { name: 'Template' } })
    expect(create.mock.calls[0]![0].data.distanceMeters).toBe(31000)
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
                workout('structured', {
                  durationSec: 3600,
                  tss: 50,
                  distanceMeters: 30000,
                  structuredWorkout: {}
                })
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
    expect(structured).toMatchObject({ durationSec: 1200, tss: 20, distanceMeters: 30000 })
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

  it('copies the sports, the recovery rhythm and the fueling strategy', async () => {
    vi.mocked((prisma as any).trainingPlan.findUnique).mockResolvedValue({
      userId: 'user-1',
      activityTypes: ['Run'],
      recoveryRhythm: 3,
      blocks: [
        { weeks: [{ weekNumber: 1, workouts: [workout('low', { fuelingStrategy: 'TRAIN_LOW' })] }] }
      ]
    })
    const handler = (await import('../../../../../server/api/plans/[id]/save-template.post'))
      .default as any
    await handler({ context: { params: { id: 'plan-1' } }, body: { name: 'Template' } })

    expect(createPlan).toHaveBeenCalledWith({
      data: expect.objectContaining({ activityTypes: ['Run'], recoveryRhythm: 3 })
    })
    expect(create.mock.calls[0]![0].data.fuelingStrategy).toBe('TRAIN_LOW')
  })

  it('keeps the load of steps that the thresholds of the athlete cannot rate', async () => {
    vi.mocked(buildTemplateStructureWriteData).mockImplementation(
      actual.buildTemplateStructureWriteData
    )
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({} as any)
    const loadRating = { tss: 81, refs: { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 0 } }
    const structuredWorkout = {
      steps: [{ type: 'Active', durationSeconds: 3600, pace: { value: 3.6, units: 'm/s' } }],
      loadRating
    }
    const run = { type: 'Run', durationSec: 3600, tss: 81, workIntensity: 0.9, structuredWorkout }
    vi.mocked((prisma as any).trainingPlan.findUnique).mockResolvedValue({
      userId: 'user-1',
      blocks: [{ weeks: [{ weekNumber: 1, workouts: [workout('tempo', run)] }] }]
    })
    const handler = (await import('../../../../../server/api/plans/[id]/save-template.post'))
      .default as any
    await handler({ context: { params: { id: 'plan-1' } }, body: { name: 'Template' } })
    expect(create.mock.calls[0]![0].data).toMatchObject({
      tss: 81,
      workIntensity: 0.9,
      structuredWorkout: { loadRating }
    })
  })

  it('keeps a load that was entered by hand and calculates the others', async () => {
    vi.mocked(buildTemplateStructureWriteData).mockImplementation(
      actual.buildTemplateStructureWriteData
    )
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({ ftp: 200 } as any)
    // An hour at 70% comes to 49 TSS.
    const structuredWorkout = {
      steps: [{ type: 'Active', durationSeconds: 3600, power: { value: 0.7, units: '%' } }]
    }
    const session = { durationSec: 3600, workIntensity: 0.7, structuredWorkout }
    const marked = { ...structuredWorkout, isLoadHandSet: true }
    vi.mocked((prisma as any).trainingPlan.findUnique).mockResolvedValue({
      userId: 'user-1',
      blocks: [
        {
          weeks: [
            {
              weekNumber: 1,
              workouts: [
                workout('entered', { ...session, tss: 90 }),
                workout('zero', { ...session, tss: 0, structuredWorkout: marked }),
                workout('calculated', { ...session, tss: 49 }),
                workout('no steps', { tss: 30, structuredWorkout: { description: 'Easy' } }),
                workout('other thresholds', { ...session, tss: 80, workIntensity: 0.9 })
              ]
            }
          ]
        }
      ]
    })
    const handler = (await import('../../../../../server/api/plans/[id]/save-template.post'))
      .default as any
    await handler({ context: { params: { id: 'plan-1' } }, body: { name: 'Template' } })

    const [entered, zero, calculated, noSteps, other] = create.mock.calls.map(
      (call) => call[0].data
    )
    expect(entered.tss).toBe(90)
    expect(zero.tss).toBe(0)
    expect(zero.structuredWorkout.isLoadHandSet).toBe(true)
    expect(calculated.tss).toBeCloseTo(49, 0)
    expect(noSteps.tss).toBe(30)
    expect(other.tss).toBeCloseTo(49, 0)
  })
})
