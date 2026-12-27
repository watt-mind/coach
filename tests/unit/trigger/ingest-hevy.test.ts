import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ingestHevyTask } from '../../../trigger/ingest-hevy'

const mocks = vi.hoisted(() => ({
  fetchHevyWorkouts: vi.fn(),
  fetchHevyExerciseTemplate: vi.fn(),
  exerciseFindUnique: vi.fn(),
  exerciseUpsert: vi.fn(),
  workoutFindUnique: vi.fn(),
  workoutUpsert: vi.fn(),
  workoutExerciseCreate: vi.fn(),
  workoutExerciseDeleteMany: vi.fn(),
  exerciseUpdate: vi.fn(),
  writeSyncStatus: vi.fn(async () => true)
}))

vi.mock('../../../server/utils/calculate-workout-stress', () => ({
  recalculateStressAfterDate: vi.fn()
}))
vi.mock('../../../trigger/init', () => ({}))
vi.mock('@trigger.dev/sdk/v3', () => ({
  task: vi.fn((config) => config),
  queue: vi.fn((config) => config),
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    integration: {
      findUnique: vi.fn(async () => ({
        id: 'int-hevy',
        accessToken: 'hevy-key',
        ingestWorkouts: true,
        settings: {}
      }))
    },
    workout: {
      findUnique: mocks.workoutFindUnique,
      upsert: mocks.workoutUpsert
    },
    exercise: {
      findUnique: mocks.exerciseFindUnique,
      upsert: mocks.exerciseUpsert,
      update: mocks.exerciseUpdate
    },
    workoutExercise: {
      deleteMany: mocks.workoutExerciseDeleteMany,
      create: mocks.workoutExerciseCreate
    },
    $transaction: vi.fn(async (ops: any[]) => Promise.all(ops))
  }
}))
vi.mock('../../../server/utils/integration-sync-status', () => ({
  integrationDisconnectedResult: vi.fn(),
  writeSyncStatus: mocks.writeSyncStatus
}))
vi.mock('../../../server/utils/outdated-adherence', async (original) => ({
  ...(await original<typeof import('../../../server/utils/outdated-adherence')>()),
  discardAdherenceIfRemeasured: vi.fn(),
  discardAdherenceIfSetsChanged: vi.fn(),
  readRecordedSets: vi.fn()
}))
vi.mock('../../../server/utils/hevy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/hevy')>()),
  fetchHevyWorkouts: mocks.fetchHevyWorkouts,
  fetchHevyExerciseTemplate: mocks.fetchHevyExerciseTemplate
}))

function makeWorkout(
  index: number,
  sets: any[] = [{ index: 0, type: 'normal', weight_kg: 60, reps: 8 }]
) {
  return {
    id: `hevy-${index}`,
    title: `Workout ${index}`,
    description: '',
    start_time: '2026-07-10T10:00:00.000Z',
    end_time: '2026-07-10T11:00:00.000Z',
    exercises: [
      {
        index: 0,
        title: 'Bench Press',
        notes: '',
        exercise_template_id: 'tpl-bench',
        sets
      }
    ]
  }
}

describe('ingest-hevy', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.workoutFindUnique.mockResolvedValue(null)
    mocks.workoutUpsert.mockImplementation(async ({ create }: any) => ({
      id: `w-${create.externalId}`,
      ...create
    }))
    mocks.exerciseFindUnique.mockResolvedValue(null)
    mocks.exerciseUpsert.mockResolvedValue({ id: 'ex-bench', externalId: 'tpl-bench' })
    mocks.fetchHevyExerciseTemplate.mockResolvedValue({
      id: 'tpl-bench',
      title: 'Bench Press',
      type: 'weight_reps',
      primary_muscle_group: 'chest',
      secondary_muscle_groups: ['triceps']
    })
  })

  it.each([
    ['2026-01-02', 1],
    ['2025-12-01', 0]
  ])(
    'counts a workout created on %s against the last successful sync',
    async (createdAt, count) => {
      const { prisma } = await import('../../../server/utils/db')
      vi.mocked(prisma.integration.findUnique).mockResolvedValueOnce({
        id: 'int',
        accessToken: 'key',
        ingestWorkouts: true,
        settings: {},
        lastSyncAt: new Date('2026-01-01')
      } as any)
      mocks.workoutFindUnique.mockResolvedValue({ id: 'w', createdAt: new Date(createdAt) })
      mocks.fetchHevyWorkouts.mockResolvedValueOnce({ page_count: 1, workouts: [makeWorkout(1)] })
      const result = await (ingestHevyTask as any).run({ userId: 'user-1', partOfSyncAll: true })
      expect(result.counts.workouts).toBe(count)
    }
  )
  it('stops at page_count when total workouts is an exact multiple of pageSize (10)', async () => {
    mocks.fetchHevyWorkouts.mockResolvedValueOnce({
      page_count: 1,
      workouts: Array.from({ length: 10 }, (_, i) => makeWorkout(i))
    })

    const result = await (ingestHevyTask as any).run({ userId: 'user-1' })

    expect(result.success).toBe(true)
    expect(result.counts.workouts).toBe(10)
    expect(mocks.workoutUpsert.mock.calls[0]![0]).toMatchObject({
      create: { tss: 40 },
      update: { tss: 40 }
    })
    expect(mocks.fetchHevyWorkouts).toHaveBeenCalledTimes(1)
  })

  it('checks for corrected sets on an analyzed workout without a plan', async () => {
    const { readRecordedSets } = await import('../../../server/utils/outdated-adherence')
    mocks.workoutUpsert.mockResolvedValueOnce({
      id: 'analyzed',
      aiAnalysisStatus: 'COMPLETED',
      plannedWorkoutId: null,
      date: new Date('2026-07-10T10:00:00Z')
    })
    mocks.workoutFindUnique.mockResolvedValueOnce({
      id: 'analyzed',
      aiAnalysisStatus: 'COMPLETED',
      plannedWorkoutId: null,
      date: new Date('2026-07-10T10:00:00Z')
    })
    mocks.fetchHevyWorkouts.mockResolvedValueOnce({ page_count: 1, workouts: [makeWorkout(1)] })
    await (ingestHevyTask as any).run({ userId: 'user-1' })
    expect(readRecordedSets).toHaveBeenCalledWith('analyzed')
  })

  it('retains shared superset ids including zero and leaves standalone exercises ungrouped', async () => {
    const workout = makeWorkout(1)
    const exercise = workout.exercises[0]!
    mocks.fetchHevyWorkouts.mockResolvedValueOnce({
      page_count: 1,
      workouts: [
        {
          ...workout,
          exercises: [
            { ...exercise, superset_id: 0 },
            { ...exercise, index: 1, superset_id: 0 },
            { ...exercise, index: 2 }
          ]
        }
      ]
    })
    await (ingestHevyTask as any).run({ userId: 'user-1' })
    expect(mocks.workoutExerciseCreate.mock.calls.map(([args]) => args.data.supersetId)).toEqual([
      '0',
      '0',
      null
    ])
  })

  it('maps Hevy v1 set.type values (warmup, dropset, failure) and upserts exercises safely', async () => {
    mocks.fetchHevyWorkouts.mockResolvedValueOnce({
      page_count: 1,
      workouts: [
        makeWorkout(1, [
          { index: 0, type: 'warmup', weight_kg: 40, reps: 10 },
          { index: 1, type: 'normal', weight_kg: 80, reps: 5 },
          { index: 2, type: 'dropset', weight_kg: 60, reps: 8 },
          { index: 3, type: 'failure', weight_kg: 50, reps: 12 }
        ])
      ]
    })

    await (ingestHevyTask as any).run({ userId: 'user-1' })

    expect(mocks.exerciseUpsert).toHaveBeenCalledWith({
      where: { externalId: 'tpl-bench' },
      create: expect.objectContaining({ externalId: 'tpl-bench', title: 'Bench Press' }),
      update: {}
    })
    const createdSets = mocks.workoutExerciseCreate.mock.calls[0]![0].data.sets.create
    expect(createdSets.map((s: any) => s.type)).toEqual(['WARMUP', 'NORMAL', 'DROPSET', 'FAILURE'])
  })

  it('keeps a weight and repetitions of 0', async () => {
    mocks.fetchHevyWorkouts.mockResolvedValueOnce({
      page_count: 1,
      workouts: [makeWorkout(1, [{ index: 0, type: 'failure', weight_kg: 0, reps: 0 }])]
    })
    await (ingestHevyTask as any).run({ userId: 'user-1' })
    const [set] = mocks.workoutExerciseCreate.mock.calls[0]![0].data.sets.create
    expect(set).toMatchObject({ weight: 0, reps: 0 })
  })

  it('looks up the template again for an exercise that was stored without it', async () => {
    const bare = { id: 'ex-bench', type: null, primaryMuscle: null, secondaryMuscles: [] }
    mocks.exerciseFindUnique.mockResolvedValue(bare)
    mocks.exerciseUpdate.mockResolvedValue(bare)
    mocks.fetchHevyWorkouts.mockResolvedValueOnce({
      page_count: 1,
      workouts: [makeWorkout(1)]
    })
    await (ingestHevyTask as any).run({ userId: 'user-1' })
    expect(mocks.exerciseUpdate).toHaveBeenCalledWith({
      where: { id: 'ex-bench' },
      data: { type: 'weight_reps', primaryMuscle: 'chest', secondaryMuscles: ['triceps'] }
    })
  })
})
