import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Prisma } from '@prisma/client'
import { acceptActivityRecommendation } from '../../../../server/utils/recommendation-actions'
import { prisma } from '../../../../server/utils/db'
import { refreshStoredFuelingPlans } from '../../../../server/utils/nutrition/refresh-stored-fueling'
import { enqueuePlannedWorkoutStructureGeneration } from '../../../../server/utils/planned-workout-structure-trigger'

vi.mock('../../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  refreshStoredFuelingPlans: vi.fn()
}))

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    activityRecommendation: { findUnique: vi.fn(), update: vi.fn() },
    user: { findUnique: vi.fn(async () => ({ defaultWorkoutStartTime: '06:00' })) },
    plannedWorkout: {
      create: vi.fn(),
      count: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
      findUnique: vi.fn()
    },
    workoutStructureGenerationRun: { updateMany: vi.fn() }
  }
}))

vi.mock('../../../../server/utils/planned-workout-structure-trigger', () => ({
  enqueuePlannedWorkoutStructureGeneration: vi.fn(async () => ({ status: 'queued' }))
}))

vi.mock('../../../../server/utils/intervals-sync', () => ({
  autoUploadPlannedWorkoutToIntervalsIfEnabled: vi.fn(),
  syncPlannedWorkoutToIntervals: vi.fn()
}))

const accept = async (newType?: string) => {
  vi.mocked(prisma.activityRecommendation.findUnique).mockResolvedValue({
    id: 'rec-1',
    userId: 'user-1',
    date: new Date('2026-03-12T00:00:00Z'),
    userAccepted: false,
    plannedWorkoutId: 'planned-1',
    analysisJson: {
      guardrails: {
        targetPlannedWorkout: { id: 'planned-1', updatedAt: '2026-03-12T06:00:00.000Z' }
      },
      suggested_modifications: { new_type: newType, new_duration_min: 0, new_tss: 0 }
    },
    plannedWorkout: {
      id: 'planned-1',
      title: 'Intervals',
      type: 'Run',
      completed: false,
      completionStatus: 'PENDING',
      completedWorkouts: [],
      structuredWorkout: { steps: [{ type: 'Active', durationSeconds: 600 }] },
      updatedAt: new Date('2026-03-12T06:00:00.000Z'),
      syncStatus: 'LOCAL_ONLY'
    }
  } as any)
  vi.mocked(prisma.plannedWorkout.update).mockResolvedValue({
    id: 'planned-1',
    type: newType,
    syncStatus: 'LOCAL_ONLY',
    externalId: 'local-1'
  } as any)

  await expect(acceptActivityRecommendation('user-1', 'rec-1')).resolves.toMatchObject({
    success: true
  })
  return vi.mocked(prisma.plannedWorkout.update).mock.calls[0]![0].data
}

describe('acceptActivityRecommendation structure', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.plannedWorkout.count).mockResolvedValue(1 as any)
  })

  it('clears the intervals of a session that becomes a rest day', async () => {
    const data = await accept('Rest')

    expect(data).toMatchObject({ structuredWorkout: Prisma.JsonNull, structureHash: null })
    expect(prisma.workoutStructureGenerationRun.updateMany).toHaveBeenCalled()
    expect(enqueuePlannedWorkoutStructureGeneration).not.toHaveBeenCalled()
  })

  it('keeps the sport when the recommendation names none', async () => {
    expect(await accept()).toMatchObject({ type: 'Run' })
  })

  it('removes the old steps of a changed session before new ones are generated', async () => {
    const data = await accept('Run')

    expect(data).toMatchObject({ structuredWorkout: Prisma.JsonNull })
    expect(prisma.workoutStructureGenerationRun.updateMany).toHaveBeenCalled()
    expect(enqueuePlannedWorkoutStructureGeneration).toHaveBeenCalled()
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
