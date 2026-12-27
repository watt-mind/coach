import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  timezone: 'America/Los_Angeles',
  weightValues: [] as Array<{ date: string; value: string }>,
  bodyFatValues: [] as Array<{ date: string; value: string }>,
  wellnessUpsert: vi.fn(),
  recordWellnessMetrics: vi.fn(),
  updateMetrics: vi.fn()
}))

vi.mock('../../../server/utils/calculate-workout-stress', () => ({
  recalculateStressAfterDate: vi.fn()
}))
vi.mock('../../../trigger/init', () => ({}))
vi.mock('@trigger.dev/sdk/v3', () => ({
  task: (definition: any) => definition,
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('../../../trigger/queues', () => ({
  userIngestionQueue: {}
}))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    workout: { findUnique: vi.fn() },
    workoutExercise: { findMany: vi.fn(async () => []) },
    $transaction: vi.fn(),
    integration: {
      findUnique: vi.fn(async () => ({
        id: 'int-liftosaur',
        accessToken: 'key-1',
        ingestWorkouts: false,
        settings: { ingestMeasurements: true }
      })),
      update: vi.fn(async () => ({}))
    }
  }
}))
vi.mock('../../../server/utils/integration-settings', () => ({
  shouldIngestActivities: vi.fn(() => false)
}))
vi.mock('../../../server/utils/liftosaur', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/liftosaur')>()),
  fetchAllLiftosaurHistory: vi.fn(async () => []),
  fetchLiftosaurMeasurementPage: vi.fn(async (_key: string, metric: 'weight' | 'bodyfat') => ({
    data: {
      values: metric === 'weight' ? mocks.weightValues : mocks.bodyFatValues,
      hasMore: false
    }
  }))
}))
vi.mock('../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => mocks.timezone)
}))
vi.mock('../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: { upsert: mocks.wellnessUpsert }
}))
vi.mock('../../../server/utils/services/bodyMeasurementService', () => ({
  bodyMeasurementService: { recordWellnessMetrics: mocks.recordWellnessMetrics }
}))
vi.mock('../../../server/utils/athleteMetricsService', () => ({
  athleteMetricsService: { updateMetrics: mocks.updateMetrics }
}))

describe('Liftosaur measurement day bucketing', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.timezone = 'America/Los_Angeles'
    mocks.weightValues = []
    mocks.bodyFatValues = []
    mocks.wellnessUpsert.mockImplementation(async (_userId: string, date: Date, data: any) => ({
      record: { id: 'w-1', date, ...data }
    }))
  })

  it('stores evening weigh-ins on the athlete local calendar day rather than the UTC day', async () => {
    const { ingestLiftosaurTask } = await import('../../../trigger/ingest-liftosaur')
    // 20:30 PDT on 2026-06-15 is 03:30 UTC on 2026-06-16
    mocks.weightValues = [{ date: '2026-06-16T03:30:00.000Z', value: '75kg' }]

    await (ingestLiftosaurTask as any).run({
      userId: 'user-1',
      startDate: '2026-06-14T00:00:00.000Z',
      endDate: '2026-06-17T00:00:00.000Z'
    })

    expect(mocks.wellnessUpsert).toHaveBeenCalledTimes(1)
    const storedDate = mocks.wellnessUpsert.mock.calls[0]![1] as Date
    expect(storedDate.toISOString()).toBe('2026-06-15T00:00:00.000Z')
  })
})

describe('Liftosaur first workout import', () => {
  const payload = { userId: 'user-1', startDate: '2026-03-01', endDate: '2026-03-03' }
  it('estimates session load on initial and repeat imports', async () => {
    const { prisma } = await import('../../../server/utils/db')
    const { shouldIngestActivities } = await import('../../../server/utils/integration-settings')
    const { fetchAllLiftosaurHistory } = await import('../../../server/utils/liftosaur')
    const { ingestLiftosaurTask } = await import('../../../trigger/ingest-liftosaur')
    vi.mocked(shouldIngestActivities).mockReturnValueOnce(true)
    vi.mocked(fetchAllLiftosaurHistory).mockResolvedValueOnce([
      { id: 1, text: '2026-03-01T10:00:00Z / duration: 45m / exercises: {\nSquat / 3x5 100kg\n}' }
    ] as any)
    const upsert = vi.fn().mockRejectedValue(new Error('stop after upsert'))
    vi.mocked(prisma.$transaction).mockImplementationOnce(async (fn: any) =>
      fn({ $queryRaw: vi.fn(), workout: { findUnique: vi.fn(), upsert } })
    )
    await expect((ingestLiftosaurTask as any).run(payload)).rejects.toThrow('stop after upsert')
    expect(upsert.mock.calls[0]![0]).toMatchObject({ create: { tss: 30 }, update: { tss: 30 } })
  })
  it('counts a session inserted before a failed measurement sync on retry', async () => {
    const { prisma } = await import('../../../server/utils/db')
    const { shouldIngestActivities } = await import('../../../server/utils/integration-settings')
    const { fetchAllLiftosaurHistory } = await import('../../../server/utils/liftosaur')
    const { ingestLiftosaurTask } = await import('../../../trigger/ingest-liftosaur')
    vi.mocked(shouldIngestActivities).mockReturnValueOnce(true)
    vi.mocked(fetchAllLiftosaurHistory).mockResolvedValueOnce([
      { id: 1, text: '2026-03-01T10:00:00Z / duration: 45m / exercises: {\nSquat / 3x5 100kg\n}' }
    ] as any)
    vi.mocked(prisma.integration.findUnique).mockResolvedValueOnce({
      id: 'int',
      accessToken: 'key',
      settings: {},
      lastSyncAt: new Date('2026-03-01')
    } as any)
    const saved = { id: 'w', createdAt: new Date('2026-03-02') }
    vi.mocked(prisma.$transaction).mockResolvedValueOnce({ saved, existing: saved } as any)
    const result = await (ingestLiftosaurTask as any).run({ ...payload, partOfSyncAll: true })
    expect(result.counts.workouts).toBe(1)
  })
  it.each(['lookup', 'transaction', 'malformed'])('handles a %s failure', async (failure) => {
    vi.clearAllMocks()
    const { prisma } = await import('../../../server/utils/db')
    const { shouldIngestActivities } = await import('../../../server/utils/integration-settings')
    const { fetchAllLiftosaurHistory } = await import('../../../server/utils/liftosaur')
    const { ingestLiftosaurTask } = await import('../../../trigger/ingest-liftosaur')
    vi.mocked(shouldIngestActivities).mockReturnValueOnce(true)
    vi.mocked(fetchAllLiftosaurHistory).mockResolvedValueOnce([
      null,
      { text: 'missing id' },
      {
        id: 1,
        text:
          failure === 'malformed'
            ? 'bad'
            : '2026-03-01T10:00:00Z / duration: 45m / exercises: {\nSquat / 3x5 100kg\n}'
      }
    ] as any)
    const error = new Error('database unavailable')
    if (failure === 'lookup') {
      const findUnique = vi.fn().mockRejectedValue(error)
      vi.mocked(prisma.$transaction).mockImplementationOnce(async (fn: any) =>
        fn({ $queryRaw: vi.fn(), workout: { findUnique } })
      )
    }
    if (failure === 'transaction') vi.mocked(prisma.$transaction).mockRejectedValueOnce(error)
    const run = (ingestLiftosaurTask as any).run(payload)
    if (failure === 'malformed') {
      await expect(run).resolves.toMatchObject({ skipped: 3, success: true })
      expect(prisma.$transaction).not.toHaveBeenCalled()
    } else {
      await expect(run).rejects.toThrow('database unavailable')
      expect(
        vi.mocked(prisma.integration.update).mock.calls.map(([args]) => args.data.syncStatus)
      ).toEqual(['SYNCING', 'FAILED'])
      for (const [args] of vi.mocked(prisma.integration.update).mock.calls) {
        expect(args.data).not.toHaveProperty('initialSyncCompleted')
        expect(args.data).not.toHaveProperty('lastSyncAt')
      }
    }
  })
})

describe('Liftosaur resync with a set that can not be read', () => {
  const partial = '2026-03-01T10:00:00Z / exercises: {\nSquat / 3x5 90kg, not-a-set\n}'
  it.each([
    ['3x5 100kg', true, null],
    ['not-a-set', false, null],
    // The stored sets were incomplete before, so a corrected record still replaces them
    ['3x5 100kg, not-a-set', true, { text: partial }],
    // The stored text is one that an earlier sync could not read, next to the sets it kept
    ['3x5 100kg, not-a-set', false, { text: partial, keptSets: true }]
  ])('replaces the stored sets for %s: %s (%j)', async (notation, replaces, liftosaur) => {
    vi.clearAllMocks()
    const { prisma } = await import('../../../server/utils/db')
    const { shouldIngestActivities } = await import('../../../server/utils/integration-settings')
    const { fetchAllLiftosaurHistory } = await import('../../../server/utils/liftosaur')
    const { ingestLiftosaurTask } = await import('../../../trigger/ingest-liftosaur')
    vi.mocked(shouldIngestActivities).mockReturnValueOnce(true)
    vi.mocked(fetchAllLiftosaurHistory).mockResolvedValueOnce([
      { id: 1, text: `2026-03-01T10:00:00Z / exercises: {\nSquat / ${notation}\n}` }
    ] as any)
    const tx = {
      $queryRaw: vi.fn(),
      workout: {
        findUnique: vi.fn(async () => ({ id: 'w', rawJson: liftosaur && { liftosaur } })),
        upsert: vi.fn(async (_args: any) => ({ id: 'w' }))
      },
      workoutExercise: {
        findMany: vi.fn(async () => [{ exerciseId: 'squat', sets: [{ reps: 5, weight: 100 }] }]),
        deleteMany: vi.fn(),
        create: vi.fn(async () => ({ id: 'we' }))
      },
      exercise: { upsert: vi.fn(async () => ({ id: 'squat' })) },
      workoutSet: { createMany: vi.fn() }
    }
    vi.mocked(prisma.$transaction).mockImplementationOnce((run: any) => run(tx))

    await (ingestLiftosaurTask as any).run({
      userId: 'user-1',
      startDate: '2026-03-01',
      endDate: '2026-03-03'
    })

    if (!notation.includes('not-a-set')) {
      expect(prisma.workoutExercise.findMany).not.toHaveBeenCalled()
    }
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.workout.upsert.mock.invocationCallOrder[0]!
    )
    expect(tx.workoutExercise.deleteMany).toHaveBeenCalledTimes(replaces ? 1 : 0)
    const { rawJson } = tx.workout.upsert.mock.calls[0]![0].update
    expect(rawJson.liftosaur.warnings).toHaveLength(notation.includes('not-a-set') ? 1 : 0)
    expect(rawJson.liftosaur.keptSets).toBe(replaces ? undefined : true)
  })
})

describe('Liftosaur exercise rows', () => {
  it('are saved in one order, whatever the order of the workout', async () => {
    const { prisma } = await import('../../../server/utils/db')
    const { shouldIngestActivities } = await import('../../../server/utils/integration-settings')
    const { fetchAllLiftosaurHistory } = await import('../../../server/utils/liftosaur')
    const { ingestLiftosaurTask } = await import('../../../trigger/ingest-liftosaur')

    const run = async (names: string[]) => {
      const tx = {
        $queryRaw: vi.fn(),
        workout: { findUnique: vi.fn(), upsert: vi.fn(async () => ({ id: 'w' })) },
        workoutExercise: {
          deleteMany: vi.fn(),
          create: vi.fn(async (_args: any) => ({ id: 'we' }))
        },
        exercise: {
          upsert: vi.fn(async ({ where }: any) => ({ id: where.externalId }))
        },
        workoutSet: { createMany: vi.fn() }
      }
      vi.mocked(shouldIngestActivities).mockReturnValueOnce(true)
      vi.mocked(prisma.$transaction).mockImplementationOnce((fn: any) => fn(tx))
      const lines = names.map((name) => `${name} / 1x5 60kg`).join('\n')
      vi.mocked(fetchAllLiftosaurHistory).mockResolvedValueOnce([
        { id: 1, text: `2026-03-01T10:00:00Z / exercises: {\n${lines}\n}` }
      ] as any)
      await (ingestLiftosaurTask as any).run({
        userId: 'user-1',
        startDate: '2026-03-01',
        endDate: '2026-03-03'
      })
      return {
        locked: tx.exercise.upsert.mock.calls.map(([args]) => args.where.externalId),
        saved: tx.workoutExercise.create.mock.calls.map(([args]) => args.data.exerciseId)
      }
    }

    const first = await run(['Squat', 'Bench Press'])
    const second = await run(['Bench Press', 'Squat'])

    expect(second.locked).toEqual(first.locked)
    expect(second.saved).toEqual([...first.saved].reverse())
  })
})
