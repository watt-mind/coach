import { beforeEach, describe, expect, it, vi } from 'vitest'

import { prisma } from '../../../../../../server/utils/db'
import { getServerSession } from '../../../../../../server/utils/session'
import { sportSettingsRepository } from '../../../../../../server/utils/repositories/sportSettingsRepository'
import { writeCanonicalPlannedWorkoutStructure } from '../../../../../../server/utils/canonical-planned-workout-write'
import { syncManualPlannedWorkoutStructureToIntervalsIfSynced } from '../../../../../../server/utils/planned-workout-manual-structure-edit'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getRouterParam', (event: any, name: string) => event.params?.[name])
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => {
  const error = new Error(err.message || err.statusMessage)
  ;(error as any).statusCode = err.statusCode
  ;(error as any).statusMessage = err.statusMessage
  return error
})

vi.mock('../../../../../../server/utils/session', () => ({
  getServerSession: vi.fn()
}))

vi.mock('../../../../../../server/utils/db', () => ({
  prisma: {
    plannedWorkout: {
      findUnique: vi.fn(),
      update: vi.fn()
    }
  }
}))

vi.mock('../../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getForActivityType: vi.fn()
  }
}))

vi.mock('../../../../../../server/utils/structure-generation-run', () => ({
  hasActiveStructureGenerationRun: vi.fn().mockResolvedValue(false)
}))

vi.mock('../../../../../../server/utils/planned-workout-manual-structure-edit', () => ({
  syncManualPlannedWorkoutStructureToIntervalsIfSynced: vi.fn()
}))

vi.mock('../../../../../../server/utils/canonical-planned-workout-write', () => ({
  writeCanonicalPlannedWorkoutStructure: vi.fn()
}))

vi.mock('../../../../../../server/utils/intervals-sync', () => ({
  intervalsPublishTarget: (_id: string, externalId: string) => ({ externalId }),
  syncPlannedWorkoutToIntervals: vi.fn()
}))

const getHandler = async () => {
  const mod = await import('../../../../../../server/api/workouts/planned/[id]/structure.patch')
  return mod.default
}

const strengthBlocksPayload = [
  {
    type: 'single_exercise',
    title: 'Main Lift',
    steps: [
      {
        name: 'Back Squat',
        prescriptionMode: 'reps',
        defaultRest: '2m',
        setRows: [
          { index: 1, value: '5' },
          { index: 2, value: '5' }
        ]
      }
    ]
  }
]

describe('PATCH /api/workouts/planned/:id/structure', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'user-1' } } as any)
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue({
      id: 'workout-1',
      userId: 'user-1',
      type: 'WeightTraining',
      durationSec: 1800,
      tss: 40,
      workIntensity: 0.8,
      syncStatus: 'LOCAL_ONLY',
      structuredWorkout: {},
      user: { ftp: 250 }
    } as any)
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
      ftp: 250,
      lthr: 168,
      maxHr: 185,
      thresholdPace: 2.345,
      hrZones: [],
      powerZones: [],
      paceZones: []
    } as any)
    vi.mocked(prisma.plannedWorkout.update).mockImplementation((async ({ data }: any) => ({
      id: 'workout-1',
      userId: 'user-1',
      type: 'WeightTraining',
      durationSec: data.durationSec,
      tss: data.tss,
      workIntensity: data.workIntensity,
      syncStatus: data.syncStatus,
      structuredWorkout: data.structuredWorkout,
      lastStructureEditSource: data.lastStructureEditSource
    })) as any)
    vi.mocked(writeCanonicalPlannedWorkoutStructure).mockResolvedValue({
      workout: {
        id: 'workout-1',
        userId: 'user-1',
        type: 'WeightTraining',
        durationSec: 1800,
        syncStatus: 'LOCAL_ONLY',
        structuredWorkout: {}
      }
    } as any)
    vi.mocked(syncManualPlannedWorkoutStructureToIntervalsIfSynced).mockResolvedValue({
      synced: false
    } as any)
  })

  it('saves strength-only structure payloads without interval steps', async () => {
    const handler = await getHandler()

    const result = await handler({
      params: { id: 'workout-1' },
      body: {
        blocks: strengthBlocksPayload,
        exercises: [
          {
            group: 'Main Lift',
            name: 'Back Squat',
            sets: 2,
            reps: '5',
            rest: '2m'
          }
        ],
        durationSec: 1800,
        tss: 40
      }
    } as any)

    expect(result.success).toBe(true)
    expect(writeCanonicalPlannedWorkoutStructure).toHaveBeenCalledWith(
      expect.objectContaining({
        plannedWorkoutId: 'workout-1',
        source: 'MANUAL_EDIT',
        structure: expect.objectContaining({
          blocks: expect.arrayContaining([
            expect.objectContaining({
              title: 'Main Lift',
              steps: expect.arrayContaining([
                expect.objectContaining({
                  name: 'Back Squat'
                })
              ])
            })
          ]),
          exercises: expect.arrayContaining([
            expect.objectContaining({
              name: 'Back Squat'
            })
          ])
        })
      })
    )
  })

  it.each([
    ['a generated workout the athlete’s', 'COACH_WATTS', { managedBy: 'USER' }],
    ['nothing else of an athlete’s own workout', 'USER', {}]
  ])('makes %s (CW-1272)', async (_name, managedBy, takeover) => {
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue({
      id: 'workout-1',
      userId: 'user-1',
      type: 'WeightTraining',
      externalId: '555',
      managedBy,
      publishTargets: [],
      syncStatus: 'SYNCED',
      structuredWorkout: {},
      user: { ftp: 250 }
    } as any)
    const handler = await getHandler()

    await handler({ params: { id: 'workout-1' }, body: { blocks: strengthBlocksPayload } } as any)

    expect(vi.mocked(writeCanonicalPlannedWorkoutStructure).mock.calls[0]![0].extra).toEqual({
      ...takeover,
      // The published event stays ours, so it can still be updated and removed.
      ...(managedBy === 'USER' ? {} : { publishTargets: { externalId: '555' } }),
      modifiedLocally: true
    })
  })

  it.each([
    ['the duration of the steps', '- 30m 80%', null],
    ['the saved duration when a step has none', '- 5km 80%', 3600]
  ])('uses %s after a text edit', async (_name, text, preservePlannedDuration) => {
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue({
      id: 'workout-1',
      userId: 'user-1',
      type: 'Ride',
      durationSec: 3600,
      syncStatus: 'LOCAL_ONLY',
      structuredWorkout: {},
      user: { ftp: 250 }
    } as any)
    const handler = await getHandler()

    await handler({ params: { id: 'workout-1' }, body: { text } } as any)

    expect(vi.mocked(writeCanonicalPlannedWorkoutStructure).mock.calls[0]![0]).toMatchObject({
      preservePlannedDuration,
      workoutType: 'Ride'
    })
  })
})
