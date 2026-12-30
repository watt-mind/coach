import { isWriteRefusal } from '../../../../server/utils/ai-tools/write-refusal'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { autoUploadPlannedWorkoutToIntervalsIfEnabled } from '../../../../server/utils/intervals-sync'
import { Prisma } from '@prisma/client'
import {
  acceptActivityRecommendation,
  completeProfileRecommendation
} from '../../../../server/utils/recommendation-actions'
import { athleteMetricsService } from '../../../../server/utils/athleteMetricsService'
import { prisma } from '../../../../server/utils/db'
import { refreshStoredFuelingPlans } from '../../../../server/utils/nutrition/refresh-stored-fueling'
import { enqueuePlannedWorkoutStructureGeneration } from '../../../../server/utils/planned-workout-structure-trigger'

vi.mock('../../../../server/utils/first-power-loads', () => ({ scheduleFirstPowerLoads: vi.fn() }))
vi.mock('../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getByUserId: vi.fn(async () => []) }
}))
vi.mock('../../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  refreshStoredFuelingPlans: vi.fn()
}))

vi.mock('../../../../server/utils/db', () => {
  const prisma: any = {
    $executeRaw: vi.fn(),
    $queryRaw: vi.fn(),
    activityRecommendation: {
      findFirst: vi.fn(async () => null),
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(async () => ({ count: 1 }))
    },
    user: { findUnique: vi.fn(async () => ({ defaultWorkoutStartTime: '06:00' })) },
    trainingAvailability: { findFirst: vi.fn() },
    plannedWorkout: {
      create: vi.fn(),
      count: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(async () => []),
      updateManyAndReturn: vi.fn(),
      findUnique: vi.fn()
    },
    workoutStructureGenerationRun: { updateMany: vi.fn() },
    $transaction: vi.fn((run: any) => run(prisma))
  }
  return { prisma }
})

vi.mock('../../../../server/utils/planned-workout-structure-trigger', () => ({
  enqueuePlannedWorkoutStructureGeneration: vi.fn(async () => ({ status: 'queued' }))
}))

vi.mock('../../../../server/utils/intervals-sync', () => ({
  autoUploadPlannedWorkoutToIntervalsIfEnabled: vi.fn(),
  syncPlannedWorkoutToIntervals: vi.fn()
}))

const run = vi.hoisted(() => ({ isObsolete: false }))
vi.mock('../../../../server/utils/recommendation-inputs', async (original) => ({
  ...(await original<object>()),
  isTodaysAdviceObsolete: async () => run.isObsolete
}))

const DAY = new Date('2026-03-12T00:00:00Z')
const UPDATED_AT = new Date('2026-03-12T06:00:00.000Z')
const planned = {
  id: 'planned-1',
  title: 'Intervals',
  type: 'Run',
  durationSec: 3600,
  tss: 60,
  description: '5 x 4 min hard',
  completed: false,
  completionStatus: 'PENDING',
  completedWorkouts: [],
  structuredWorkout: { steps: [{ type: 'Active', durationSeconds: 600 }] },
  updatedAt: UPDATED_AT,
  syncStatus: 'LOCAL_ONLY',
  externalId: 'local-1'
}

function stubRecommendation(newType: string | undefined, overrides: object = {}) {
  vi.mocked(prisma.activityRecommendation.findUnique).mockResolvedValue({
    id: 'rec-1',
    userId: 'user-1',
    date: DAY,
    recommendation: 'modify',
    userAccepted: false,
    plannedWorkoutId: 'planned-1',
    analysisJson: {
      guardrails: {
        targetPlannedWorkout: { id: 'planned-1', updatedAt: UPDATED_AT.toISOString() }
      },
      suggested_modifications: { new_type: newType, new_duration_min: 0, new_tss: 0 }
    },
    plannedWorkout: planned,
    ...overrides
  } as any)
  vi.mocked(prisma.plannedWorkout.updateManyAndReturn).mockImplementation((async ({
    data
  }: any) => [{ ...planned, type: data.type }]) as any)
}

const accept = async (newType: string | undefined, overrides: object = {}) => {
  stubRecommendation(newType, overrides)
  await expect(acceptActivityRecommendation('user-1', 'rec-1')).resolves.toMatchObject({
    success: true
  })
  return vi.mocked(prisma.plannedWorkout.updateManyAndReturn).mock.calls[0]![0].data
}

describe('acceptActivityRecommendation structure', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.plannedWorkout.count).mockResolvedValue(1 as any)
  })

  it('keeps an accepted recommendation and starts the steps when upload fails', async () => {
    stubRecommendation('Run')
    vi.mocked(autoUploadPlannedWorkoutToIntervalsIfEnabled).mockRejectedValueOnce(
      new Error('offline')
    )
    await expect(acceptActivityRecommendation('user-1', 'rec-1')).resolves.toMatchObject({
      success: true,
      planned_workout_id: 'planned-1',
      structureGeneration: 'queued',
      message: expect.stringMatching(/sync is pending/i)
    })
    expect(prisma.plannedWorkout.updateManyAndReturn).toHaveBeenCalledOnce()
  })

  it('never replaces a coach note with a recommended rest day', async () => {
    stubRecommendation('Rest', { plannedWorkout: { ...planned, category: 'Note' } })
    const result = await acceptActivityRecommendation('user-1', 'rec-1')
    expect(isWriteRefusal(result)).toBe(true)
    expect(prisma.plannedWorkout.updateManyAndReturn).not.toHaveBeenCalled()
  })

  it('clears the intervals of a session that becomes a rest day', async () => {
    const data = await accept('Rest')

    expect(data).toMatchObject({ structuredWorkout: Prisma.JsonNull, structureHash: null })
    expect(prisma.workoutStructureGenerationRun.updateMany).toHaveBeenCalled()
    expect(enqueuePlannedWorkoutStructureGeneration).not.toHaveBeenCalled()
  })

  it.each(['queued', 'failed'] as const)(
    'removes the old steps of a changed session when the new ones are %s (CW-1327)',
    async (status) => {
      vi.mocked(enqueuePlannedWorkoutStructureGeneration).mockResolvedValueOnce({
        status,
        runId: 'job-1'
      } as any)
      stubRecommendation('Run')

      const result: any = await acceptActivityRecommendation('user-1', 'rec-1')

      const { data } = vi.mocked(prisma.plannedWorkout.updateManyAndReturn).mock.calls[0]![0]
      expect(data).toMatchObject({ structuredWorkout: Prisma.JsonNull, structureHash: null })
      expect(prisma.workoutStructureGenerationRun.updateMany).toHaveBeenCalled()
      expect(result).toMatchObject({
        success: true,
        planned_workout_id: 'planned-1',
        structureGeneration: status
      })
      expect(result.structureJobId).toBe(status === 'queued' ? 'job-1' : undefined)
      expect(result.message.includes('could not be created')).toBe(status === 'failed')
    }
  )
})

describe('acceptActivityRecommendation sport (CW-1327)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.plannedWorkout.count).mockResolvedValue(1 as any)
  })

  it('keeps the sport of the workout when the advice names none', async () => {
    expect((await accept(undefined)).type).toBe('Run')
  })

  it('turns the workout into a rest day for rest advice without a sport', async () => {
    expect((await accept(undefined, { recommendation: 'rest' })).type).toBe('Rest')
  })

  it('lets rest advice win over a session named next to it', async () => {
    const data = await accept('Ride', {
      recommendation: 'rest',
      analysisJson: {
        guardrails: {
          targetPlannedWorkout: { id: 'planned-1', updatedAt: UPDATED_AT.toISOString() }
        },
        suggested_modifications: {
          new_type: 'Ride',
          new_title: 'Easy spin',
          new_duration_min: 45,
          new_tss: 30
        }
      }
    })
    expect(data).toMatchObject({ type: 'Rest', title: 'Rest Day', durationSec: 0, tss: 0 })
  })

  it('does not create a new workout without a sport', async () => {
    vi.mocked(prisma.plannedWorkout.count).mockResolvedValue(0)
    stubRecommendation(undefined, {
      plannedWorkoutId: null,
      plannedWorkout: null,
      analysisJson: { suggested_modifications: { new_title: 'Easy', new_duration_min: 30 } }
    })

    await expect(acceptActivityRecommendation('user-1', 'rec-1')).resolves.toMatchObject({
      code: 'conflict'
    })
    expect(prisma.activityRecommendation.updateMany).not.toHaveBeenCalled()
    expect(prisma.plannedWorkout.create).not.toHaveBeenCalled()
  })
})

describe('acceptActivityRecommendation duration and load (CW-1327)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.plannedWorkout.count).mockResolvedValue(1 as any)
  })
  const withoutNumbers = (new_type: string) => ({
    analysisJson: {
      guardrails: {
        targetPlannedWorkout: { id: 'planned-1', updatedAt: UPDATED_AT.toISOString() }
      },
      suggested_modifications: { new_type }
    }
  })

  it('gives a rest day without numbers no duration and no load', async () => {
    expect(await accept('Rest', withoutNumbers('Rest'))).toMatchObject({ durationSec: 0, tss: 0 })
  })

  it('keeps those of the workout for another sport without numbers', async () => {
    const data = await accept('Ride', withoutNumbers('Ride'))
    expect(data).toMatchObject({ durationSec: undefined, tss: undefined })
  })
})

describe('acceptActivityRecommendation with partial changes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.plannedWorkout.count).mockResolvedValue(1 as any)
  })
  const changes = (suggested_modifications: object) => ({
    analysisJson: {
      guardrails: {
        targetPlannedWorkout: { id: 'planned-1', updatedAt: UPDATED_AT.toISOString() }
      },
      suggested_modifications
    }
  })

  it.each([
    {},
    { action: 'none', description: '', zone_adjustments: ' ' },
    { new_duration_min: 60 }
  ])('refuses %j, which changes nothing', async (modifications) => {
    stubRecommendation('Run', { recommendation: 'proceed', ...changes(modifications) })
    const result = await acceptActivityRecommendation('user-1', 'rec-1')
    expect(isWriteRefusal(result)).toBe(true)
    expect(prisma.plannedWorkout.updateManyAndReturn).not.toHaveBeenCalled()
  })

  it('keeps the steps and the text when only the title changes', async () => {
    const data = await accept('Run', changes({ new_title: 'Track day' }))
    expect(data.title).toBe('Track day')
    expect(data.description).toBeUndefined()
    expect(data).not.toHaveProperty('structuredWorkout')
    expect(prisma.workoutStructureGenerationRun.updateMany).not.toHaveBeenCalled()
    expect(enqueuePlannedWorkoutStructureGeneration).not.toHaveBeenCalled()
  })

  it('keeps the text of a shorter session, whose steps are made again', async () => {
    const data = await accept('Run', changes({ new_duration_min: 30 }))
    expect(data).toMatchObject({ durationSec: 1800, structuredWorkout: Prisma.JsonNull })
    expect(data.description).toBeUndefined()
    expect(enqueuePlannedWorkoutStructureGeneration).toHaveBeenCalledOnce()
  })

  it('adds other zones to the text', async () => {
    const data = await accept('Run', changes({ zone_adjustments: 'Stay in Z2' }))
    expect(data.description).toBe('5 x 4 min hard\n\nZone Adjustments: Stay in Z2')
  })

  it('does not keep the text of a run for a ride', async () => {
    expect((await accept('Ride', changes({ new_type: 'Ride' }))).description).toBe('')
  })
})

describe('acceptActivityRecommendation at the same time (CW-1327)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.plannedWorkout.count).mockResolvedValue(1 as any)
    stubRecommendation('Run')
  })

  it('refuses an older recommendation under the day lock before changing the plan', async () => {
    vi.mocked(prisma.activityRecommendation.findFirst).mockResolvedValueOnce({ id: 'newer' } as any)
    const refusal = await acceptActivityRecommendation('user-1', 'rec-1')
    expect(isWriteRefusal(refusal)).toBe(true)
    expect(refusal).toMatchObject({
      code: 'conflict'
    })
    expect(prisma.$executeRaw).toHaveBeenCalledBefore(
      vi.mocked(prisma.activityRecommendation.findFirst)
    )
    expect(prisma.plannedWorkout.updateManyAndReturn).not.toHaveBeenCalled()
  })

  it('refuses advice across local midnight even while the UTC day is unchanged', async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-03-12T15:00:00Z'))
      stubRecommendation('Run', { status: 'COMPLETED', user: { timezone: 'Asia/Tokyo' } })
      vi.mocked(prisma.activityRecommendation.findFirst).mockResolvedValueOnce({
        id: 'rec-1'
      } as any)
      expect(await acceptActivityRecommendation('user-1', 'rec-1')).toMatchObject({
        code: 'conflict',
        error: expect.stringContaining('out of date')
      })
      expect(prisma.activityRecommendation.updateMany).not.toHaveBeenCalled()
      expect(prisma.plannedWorkout.updateManyAndReturn).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('refuses advice whose day has changed, and says what to do', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-12T10:00:00Z') })
    run.isObsolete = true
    try {
      stubRecommendation('Run', { status: 'COMPLETED', user: { timezone: 'UTC' } })
      vi.mocked(prisma.activityRecommendation.findFirst).mockResolvedValueOnce({
        id: 'rec-1'
      } as any)
      const result = await acceptActivityRecommendation('user-1', 'rec-1')
      expect(result).toMatchObject({
        code: 'conflict',
        error: expect.stringContaining('Get new advice for today')
      })
      expect(prisma.activityRecommendation.updateMany).not.toHaveBeenCalled()
    } finally {
      run.isObsolete = false
      vi.useRealTimers()
    }
  })

  it('changes the workout and starts the work after it once', async () => {
    let accepted = false
    vi.mocked(prisma.activityRecommendation.updateMany).mockImplementation((async () => {
      const count = accepted ? 0 : 1
      accepted = true
      return { count }
    }) as any)

    const results = await Promise.all([
      acceptActivityRecommendation('user-1', 'rec-1'),
      acceptActivityRecommendation('user-1', 'rec-1')
    ])

    expect(results.filter((result) => 'success' in result)).toHaveLength(1)
    expect(results).toContainEqual({ error: 'Recommendation already accepted' })
    expect(prisma.plannedWorkout.updateManyAndReturn).toHaveBeenCalledTimes(1)
    expect(enqueuePlannedWorkoutStructureGeneration).toHaveBeenCalledTimes(1)
    vi.mocked(prisma.activityRecommendation.updateMany).mockResolvedValue({ count: 1 })
  })

  it('rolls back when the workout was edited after the check', async () => {
    vi.mocked(prisma.plannedWorkout.updateManyAndReturn).mockResolvedValue([])
    const rolledBack = vi.fn()
    vi.mocked(prisma.$transaction).mockImplementationOnce((async (run: any) => {
      try {
        return await run(prisma)
      } catch (error) {
        rolledBack()
        throw error
      }
    }) as any)

    const conflict = await acceptActivityRecommendation('user-1', 'rec-1')
    expect(conflict).toMatchObject({
      code: 'conflict',
      error: expect.stringContaining('changed after')
    })
    expect(vi.mocked(prisma.plannedWorkout.updateManyAndReturn).mock.calls[0]![0].where).toEqual({
      id: 'planned-1',
      userId: 'user-1',
      updatedAt: UPDATED_AT
    })
    expect(rolledBack).toHaveBeenCalled()
    expect(isWriteRefusal(conflict)).toBe(true)
    expect(enqueuePlannedWorkoutStructureGeneration).not.toHaveBeenCalled()
  })
})

describe('acceptActivityRecommendation on an empty day', () => {
  it("creates the workout at the athlete's default start time", async () => {
    vi.clearAllMocks()
    vi.mocked(prisma.plannedWorkout.count).mockResolvedValue(0)
    vi.mocked(prisma.activityRecommendation.findUnique).mockResolvedValue({
      id: 'rec-1',
      userId: 'user-1',
      date: new Date('2026-03-12T00:00:00Z'),
      userAccepted: false,
      plannedWorkoutId: null,
      analysisJson: {
        guardrails: { targetPlannedWorkout: null, plannedWorkoutCandidateCount: 0 },
        suggested_modifications: { new_type: 'Ride', new_duration_min: 60, new_tss: 50 }
      },
      plannedWorkout: null
    } as any)
    vi.mocked(prisma.plannedWorkout.create).mockResolvedValue({
      id: 'planned-1',
      type: 'Ride',
      syncStatus: 'LOCAL_ONLY',
      externalId: 'recommendation-rec-1'
    } as any)

    await acceptActivityRecommendation('user-1', 'rec-1')

    expect(vi.mocked(prisma.plannedWorkout.create).mock.calls[0]![0].data).toMatchObject({
      startTime: '06:00'
    })
  })

  it('refreshes the fueling plan of the day (CW-1271)', async () => {
    await accept('Ride')

    expect(refreshStoredFuelingPlans).toHaveBeenCalledWith(
      'user-1',
      expect.arrayContaining([new Date('2026-03-12T00:00:00Z')]),
      expect.any(String)
    )
  })
})

describe('completeProfileRecommendation fueling (CW-1337)', () => {
  it.each([
    ['FTP', 'ACTIVE', 1],
    ['FTP', 'COMPLETED', 0],
    ['LTHR', 'ACTIVE', 0]
  ])('refreshes the stored plans for %s, %s: %i', async (metric, status, times) => {
    const db = prisma as any
    db.$queryRaw = vi.fn()
    db.recommendation = {
      findUnique: vi.fn(async () => ({ id: 'rec', metric, status })),
      update: vi.fn()
    }
    vi.spyOn(athleteMetricsService, 'applyThresholdRecommendation').mockResolvedValue(true)
    const refresh = vi.spyOn(athleteMetricsService, 'updateFuelingPlans').mockResolvedValue()
    refresh.mockClear()

    await expect(completeProfileRecommendation('user-1', 'rec')).resolves.toMatchObject({
      success: true
    })

    expect(refresh).toHaveBeenCalledTimes(times)
    if (times) expect(refresh).toHaveBeenCalledWith('user-1', true)
  })
})
