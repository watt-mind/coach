import { beforeEach, describe, expect, it, vi } from 'vitest'

import { prisma } from '../../../../../../server/utils/db'
import { getServerSession } from '../../../../../../server/utils/session'
import { sportSettingsRepository } from '../../../../../../server/utils/repositories/sportSettingsRepository'
import { writeCanonicalPlannedWorkoutStructure } from '../../../../../../server/utils/canonical-planned-workout-write'
import { refreshStoredFuelingPlans } from '../../../../../../server/utils/nutrition/refresh-stored-fueling'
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
    },
    integration: { count: vi.fn() }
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

vi.mock(
  '../../../../../../server/utils/planned-workout-manual-structure-edit',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('../../../../../../server/utils/planned-workout-manual-structure-edit')
    >()),
    syncManualPlannedWorkoutStructureToIntervalsIfSynced: vi.fn()
  })
)

vi.mock('../../../../../../server/utils/canonical-planned-workout-write', () => ({
  writeCanonicalPlannedWorkoutStructure: vi.fn()
}))

vi.mock('../../../../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  refreshStoredFuelingPlans: vi.fn()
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
  it('replaces the steps of an older structure with the saved exercises', async () => {
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue({
      id: 'workout-1',
      userId: 'user-1',
      type: 'WeightTraining',
      durationSec: 600,
      syncStatus: 'LOCAL_ONLY',
      structuredWorkout: { steps: [{ type: 'Active', name: 'Mobility', durationSeconds: 600 }] },
      user: { ftp: 250 }
    } as any)
    vi.mocked(writeCanonicalPlannedWorkoutStructure).mockResolvedValue({
      workout: { id: 'workout-1', date: new Date() }
    } as any)
    vi.mocked(syncManualPlannedWorkoutStructureToIntervalsIfSynced).mockResolvedValue({
      synced: false,
      sync_status: 'LOCAL_ONLY'
    })

    await (
      await getHandler()
    )({ params: { id: 'workout-1' }, body: { blocks: strengthBlocksPayload } } as any)

    const written = vi.mocked(writeCanonicalPlannedWorkoutStructure).mock.lastCall![0] as any
    expect(written.structure.steps ?? []).toEqual([])
    expect(written.structure.blocks).toHaveLength(1)
  })

  it.each([
    ['exercises', { exercises: [{ name: 'Bench Press', sets: 3, reps: '8' }] }, ['Bench Press']],
    ['blocks', { blocks: [] }, []]
  ])('replaces the stored exercises with the sent %s', async (_name, body, names) => {
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue({
      id: 'workout-1',
      userId: 'user-1',
      type: 'WeightTraining',
      durationSec: 600,
      syncStatus: 'LOCAL_ONLY',
      structuredWorkout: {
        blocks: strengthBlocksPayload,
        exercises: [{ name: 'Back Squat', sets: 2, reps: '5' }]
      },
      user: { ftp: 250 }
    } as any)
    vi.mocked(writeCanonicalPlannedWorkoutStructure).mockResolvedValue({
      workout: { id: 'workout-1', date: new Date() }
    } as any)
    vi.mocked(syncManualPlannedWorkoutStructureToIntervalsIfSynced).mockResolvedValue({
      synced: false,
      sync_status: 'LOCAL_ONLY'
    })

    await (
      await getHandler()
    )({ params: { id: 'workout-1' }, body } as any)

    const written = vi.mocked(writeCanonicalPlannedWorkoutStructure).mock.lastCall![0] as any
    expect(written.structure.exercises.map((exercise: any) => exercise.name)).toEqual(names)
  })

  it.each([
    ['12345', 1, 'pending'],
    ['12345', 0, 'local'],
    ['adhoc-1', 1, 'local']
  ])(
    'tells whether Intervals.icu still has to get the edit (%s, %i)',
    async (externalId, connections, syncStatus) => {
      const date = new Date('2026-07-22')
      vi.mocked(writeCanonicalPlannedWorkoutStructure).mockResolvedValue({
        workout: { id: 'workout-1', externalId, date }
      } as any)
      vi.mocked(syncManualPlannedWorkoutStructureToIntervalsIfSynced).mockResolvedValue({
        synced: false,
        sync_status: 'PENDING'
      })
      vi.mocked(prisma.integration.count).mockResolvedValue(connections)

      const response = await (
        await getHandler()
      )({ params: { id: 'workout-1' }, body: { blocks: strengthBlocksPayload } } as any)

      expect(response).toMatchObject({ success: true, syncStatus })
      expect(refreshStoredFuelingPlans).toHaveBeenCalledWith('user-1', [date], expect.any(String))
    }
  )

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

  describe('the text editor', () => {
    const opened = 'Bring water\n\n- 1h 60%'
    const patchText = async (text: string, extra = {}, description = 'Bring water') => {
      vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue({
        id: 'workout-1',
        userId: 'user-1',
        type: 'Ride',
        durationSec: 3600,
        description,
        syncStatus: 'LOCAL_ONLY',
        structuredWorkout: {
          steps: [{ type: 'Active', durationSeconds: 3600, power: { value: 0.6, units: '%' } }],
          messages: [{ timestamp: 2700, text: 'Push' }]
        },
        user: { ftp: 250 }
      } as any)
      return (await getHandler())({
        params: { id: 'workout-1' },
        body: { text, openedText: opened, ...extra }
      } as any)
    }
    const written = () => vi.mocked(writeCanonicalPlannedWorkoutStructure).mock.lastCall![0] as any

    it('saves nothing when a line that looks like an interval cannot be read', async () => {
      await expect(patchText('- 10m 60%\n20m 90%\n- 5m 50%')).rejects.toMatchObject({
        statusCode: 400,
        message: expect.stringContaining('could not be read: 2.')
      })
      expect(writeCanonicalPlannedWorkoutStructure).not.toHaveBeenCalled()
    })

    it('saves the edited description and moves the messages with the steps', async () => {
      await patchText('Bring two bottles\n\n- 30m 60%')
      expect(written().extra.description).toBe('Bring two bottles')
      // A description saved meanwhile moves no revision, so the write checks the text itself.
      expect(written().expectedDescription).toBe('Bring water')
      expect(written().structure.messages).toEqual([{ timestamp: 1350, text: 'Push' }])
    })

    it('saves a changed description that names a duration', async () => {
      const openedText = '60 min easy\n\n- 1h 60%'
      await patchText('75 min easy\n\n- 1h 60%', { openedText }, '60 min easy')
      expect(written().extra.description).toBe('75 min easy')
    })

    it('leaves the description alone for clients that do not send the opened text', async () => {
      await patchText('- 30m 60%', { openedText: undefined })
      expect(written().extra).not.toHaveProperty('description')
      expect(written()).not.toHaveProperty('expectedDescription')
    })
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

  describe('a workout that already has a structure', () => {
    const strength = {
      exercises: [{ name: 'Squat', sets: 2, reps: '5', rest: '2m', prescriptionType: 'reps' }]
    }
    const stored = (overrides: Record<string, unknown> = {}) =>
      vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue({
        id: 'workout-1',
        userId: 'user-1',
        type: 'Ride',
        durationSec: 600,
        tss: 7,
        syncStatus: 'LOCAL_ONLY',
        structureRevision: 4,
        structuredWorkout: { steps: [{ type: 'Active', durationSeconds: 600 }] },
        user: { ftp: 250 },
        ...overrides
      } as any)
    const patch = async (body: Record<string, unknown>) =>
      (await getHandler())({ params: { id: 'workout-1' }, body } as any)
    const written = () => vi.mocked(writeCanonicalPlannedWorkoutStructure).mock.calls[0]![0]

    it.each([
      ['nothing', '', 'No steps were found'],
      ['text without steps', 'easy ride', 'No steps were found'],
      ['a repeat without steps', '- 4x\n- 1m 100%', 'needs its steps'],
      ['a nested repeat without steps', '2x\n  - 1m 90%\n  3x', 'needs its steps']
    ])('is not replaced by %s', async (_name, text, message) => {
      stored()
      await expect(patch({ text })).rejects.toMatchObject({
        statusCode: 400,
        message: expect.stringContaining(message)
      })
      expect(writeCanonicalPlannedWorkoutStructure).not.toHaveBeenCalled()
    })

    it('is not replaced by an edit of an older revision', async () => {
      stored()
      await expect(patch({ text: '- 20m 80%', structureRevision: 3 })).rejects.toMatchObject({
        statusCode: 409
      })
      expect(writeCanonicalPlannedWorkoutStructure).not.toHaveBeenCalled()
    })

    it('is not replaced when it changes during the save', async () => {
      stored()
      vi.mocked(writeCanonicalPlannedWorkoutStructure).mockResolvedValue({ stale: true } as any)
      await expect(patch({ text: '- 20m 80%', structureRevision: 4 })).rejects.toMatchObject({
        statusCode: 409
      })
      expect(written().expectedStructureRevision).toBe(4)
      expect(syncManualPlannedWorkoutStructureToIntervalsIfSynced).not.toHaveBeenCalled()
    })

    it('is saved for clients that send no revision', async () => {
      stored()
      await expect(patch({ text: '- 20m 80%' })).resolves.toMatchObject({ success: true })
      expect(written().expectedStructureRevision).toBeUndefined()
    })

    it.each([
      ['an entered load', 40, 75, { tss: 75 }],
      ['an entered zero', 40, 0, { tss: 0 }],
      ['the load the athlete entered before', 75, 75, { tss: 75 }],
      ['no load when the field is empty', 40, undefined, {}],
      // Two sets of five and their rests are 290 s, which is 3 TSS.
      ['no load when the field shows the calculated one', 3, 3, {}]
    ])('keeps %s', async (_name, tss, sent, expected) => {
      stored({ type: 'WeightTraining', tss, structuredWorkout: strength })
      await patch({ blocks: strengthBlocksPayload, durationSec: 3600, tss: sent })

      const { tss: saved } = written().extra as any
      expect(saved === undefined ? {} : { tss: saved }).toEqual(expected)
    })

    it.each([
      ['keeps a load changed elsewhere meanwhile', 65, { tss: 65 }],
      ['calculates again what was calculated', 3, {}]
    ])('%s when the athlete did not edit it', async (_name, tss, expected) => {
      stored({ type: 'WeightTraining', tss, structuredWorkout: strength })
      await patch({ blocks: strengthBlocksPayload, durationSec: 3600, tss: 40, tssEdited: false })

      const { tss: saved } = written().extra as any
      expect(saved === undefined ? {} : { tss: saved }).toEqual(expected)
    })

    it('keeps an entered load equal to the old sets-only estimate on a rated session', async () => {
      stored({
        type: 'WeightTraining',
        durationSec: 3600,
        tss: 3,
        structuredWorkout: { ...strength, loadRating: { tss: 40 } }
      })
      await patch({ blocks: strengthBlocksPayload, durationSec: 2700, tss: 3, tssEdited: false })
      expect(written().extra).toMatchObject({ tss: 3 })
    })

    it('rejects a load that is no number', async () => {
      stored({ type: 'WeightTraining' })
      await expect(patch({ blocks: strengthBlocksPayload, tss: -5 })).rejects.toMatchObject({
        statusCode: 400
      })
    })
  })

  it.each([{ source: 'INTERVALS_IMPORT' }, { zoneTimes: [] }])(
    'takes the time typed for a step of an import, also with a distance next to it (%j)',
    async (origin) => {
      vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue({
        id: 'workout-1',
        userId: 'user-1',
        type: 'Run',
        syncStatus: 'LOCAL_ONLY',
        structuredWorkout: { ...origin, steps: [{ type: 'Active', duration: 600 }] },
        user: { ftp: 250 }
      } as any)
      const handler = await getHandler()

      await handler({
        params: { id: 'workout-1' },
        body: { text: '- 10m on the 2km loop' }
      } as any)

      const written = vi.mocked(writeCanonicalPlannedWorkoutStructure).mock.calls[0]![0] as any
      expect(written.structure.source).toBe('MANUAL_EDIT')
      expect(written.structure.steps[0]).toMatchObject({
        durationSeconds: 600,
        prescribedBy: 'time'
      })
    }
  )

  it('keeps the pace the athlete switched a run to under the strict default', async () => {
    const heartRate = { value: 0.8, units: 'LTHR' }
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue({
      id: 'workout-1',
      userId: 'user-1',
      type: 'Run',
      syncStatus: 'LOCAL_ONLY',
      structuredWorkout: {
        steps: [{ type: 'Active', durationSeconds: 600, heartRate, primaryTarget: 'heartRate' }]
      },
      user: { ftp: 250 }
    } as any)
    const handler = await getHandler()

    await handler({
      params: { id: 'workout-1' },
      body: {
        steps: [
          {
            type: 'Active',
            durationSeconds: 600,
            heartRate,
            pace: { value: 3, units: 'm/s' },
            primaryTarget: 'pace'
          }
        ]
      }
    } as any)

    const written = vi.mocked(writeCanonicalPlannedWorkoutStructure).mock.calls[0]![0] as any
    expect(written.structure.steps[0]).toMatchObject({ primaryTarget: 'pace' })
    expect(written.structure.steps[0].pace).toBeTruthy()
    expect(written.structure.steps[0].heartRate).toBeUndefined()
  })
})
