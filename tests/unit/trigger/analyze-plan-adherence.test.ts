import { describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../server/utils/db'
import { findWorkoutFtp } from '../../../server/utils/workout-ftp'
import { sportSettingsRepository } from '../../../server/utils/repositories/sportSettingsRepository'
import { checkQuota } from '../../../server/utils/quotas/engine'
import { attachStreamToWorkout } from '../../../server/utils/repositories/workoutStreamRepository'
import { adherenceSchema, analyzePlanAdherenceTask } from '../../../trigger/analyze-plan-adherence'

const { generate, releaseUsage, usageFindFirst } = vi.hoisted(() => ({
  releaseUsage: vi.fn(),
  generate: vi.fn(),
  usageFindFirst: vi.fn()
}))

vi.mock('@trigger.dev/sdk/v3', () => ({
  task: (definition: any) => definition,
  AbortTaskRunError: class extends Error {},
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../trigger/queues', () => ({ userReportsQueue: {} }))
vi.mock('../../../server/utils/gemini', () => ({ generateStructuredAnalysis: generate }))
vi.mock('../../../server/utils/db', () => {
  const prisma: any = {
    // The claim locks the activity and reads the plan it belongs to.
    $transaction: vi.fn((work: any) => work(prisma)),
    $queryRaw: vi.fn().mockResolvedValue([{ plannedWorkoutId: 'p1' }]),
    llmUsage: { findFirst: usageFindFirst },
    workout: {
      findUnique: vi.fn().mockResolvedValue({ userId: 'u1', user: {}, plannedWorkoutId: 'p1' }),
      count: vi.fn().mockResolvedValue(0),
      findMany: vi.fn().mockResolvedValue([])
    },
    plannedWorkout: { findUnique: vi.fn().mockResolvedValue({ title: 'Easy' }) },
    planAdherence: {
      findUnique: vi.fn().mockResolvedValue(null),
      upsert: vi.fn().mockResolvedValue({ id: 'record-1' }),
      updateManyAndReturn: vi.fn().mockResolvedValue([{ id: 'record-1' }]),
      deleteMany: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 })
    }
  }
  return { prisma }
})
vi.mock('../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamToWorkout: vi.fn(async (workout) => workout)
}))
vi.mock('../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getForActivityType: vi.fn() }
}))
vi.mock('../../../server/utils/workout-ftp', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  findWorkoutFtp: vi.fn(async () => null)
}))
vi.mock('../../../server/utils/quotas/engine', () => ({ checkQuota: vi.fn() }))
vi.mock('../../../server/utils/quotas/run-usage', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  releaseRunUsage: releaseUsage
}))
vi.mock('../../../server/utils/workout-insight-email', () => ({
  queueWorkoutInsightEmail: vi.fn()
}))

describe('analyze-plan-adherence AI budget (CW-613)', () => {
  it('allows the call and its retries more than a minute, inside the task limit', async () => {
    generate.mockResolvedValue({ summary: 'ok' })
    const definition = analyzePlanAdherenceTask as any

    await definition.run({ workoutId: 'w1', plannedWorkoutId: 'p1' })

    const { timeoutMs } = generate.mock.calls[0]![3]
    expect(timeoutMs).toBe(180_000)
    expect(timeoutMs).toBeLessThan(definition.maxDuration * 1000)
  })
})

describe('plan adherence schema (CW-569)', () => {
  it('declares a length and an expected form for every deviation field', () => {
    const fields = adherenceSchema.properties.deviations.items.properties

    for (const field of Object.values(fields)) {
      expect(field).toMatchObject({ maxLength: expect.any(Number) })
      expect(field.description).toContain(`max ${field.maxLength} characters`)
    }
  })
})

describe('plan adherence allowance (CW-1242)', () => {
  const payload = {
    workoutId: 'w1',
    plannedWorkoutId: 'p1',
    requestedAt: '2026-08-01T00:00:00.000Z'
  }
  const attempt = (number: number) =>
    (analyzePlanAdherenceTask as any).run(payload, { ctx: { attempt: { number }, run: {} } })

  it('takes one unit of the allowance for plan comparisons', async () => {
    vi.clearAllMocks()
    await attempt(1)

    expect(checkQuota).toHaveBeenCalledWith('u1', 'analyze_plan_adherence')
    expect(generate.mock.calls[0]![3]).toMatchObject({ counted: true })
  })

  it('takes no second unit when the run is retried after the model has answered', async () => {
    vi.clearAllMocks()
    usageFindFirst.mockResolvedValueOnce({ id: 'usage-1' })
    await attempt(2)

    expect(checkQuota).not.toHaveBeenCalled()
    expect(generate.mock.calls[0]![3]).toMatchObject({ counted: false })
  })

  it('takes no second unit when the job starts again after its worker died', async () => {
    vi.clearAllMocks()
    usageFindFirst.mockResolvedValueOnce({ id: 'usage-1' })
    await (analyzePlanAdherenceTask as any).run(payload, {
      ctx: { attempt: { number: 1, isRestart: true }, run: {} }
    })

    expect(generate.mock.calls[0]![3]).toMatchObject({ counted: false })
  })
})

describe('allowance of a comparison without a result', () => {
  const run = () =>
    (analyzePlanAdherenceTask as any).run({ workoutId: 'w1', plannedWorkoutId: 'p1' })
  const answer = async (_prompt: string, _schema: unknown, _model: string, tracking: any) => {
    tracking.onUsageLogged('usage-1')
    return { overallScore: 80, summary: 'ok' }
  }

  it('is given back when saving fails', async () => {
    vi.clearAllMocks()
    generate.mockImplementationOnce(answer)
    vi.mocked(prisma.planAdherence.updateMany).mockRejectedValueOnce(new Error('Database is down'))

    await expect(run()).rejects.toThrow('Database is down')

    expect(releaseUsage).toHaveBeenCalledExactlyOnceWith({
      userId: 'u1',
      operation: 'analyze_plan_adherence',
      usageId: 'usage-1'
    })
  })

  it('is kept by a saved one', async () => {
    vi.clearAllMocks()
    generate.mockImplementationOnce(answer)

    await expect(run()).resolves.toMatchObject({ success: true })

    expect(releaseUsage).not.toHaveBeenCalled()
  })
})

describe('plan adherence results', () => {
  const run = () =>
    (analyzePlanAdherenceTask as any).run({ workoutId: 'w1', plannedWorkoutId: 'p1' })

  it('asks for no score of one leg of a race', async () => {
    vi.clearAllMocks()
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValueOnce({
      id: 'p1',
      type: 'Triathlon',
      title: 'Race'
    } as any)
    const stored = { id: 'w1', type: 'Swim', userId: 'u1', user: {}, plannedWorkoutId: 'p1' }
    vi.mocked(prisma.workout.findUnique)
      .mockResolvedValueOnce(stored as any)
      .mockResolvedValueOnce(stored as any)

    expect(await run()).toEqual({ success: false, reason: 'NOT_COMPARABLE' })
    expect(generate).not.toHaveBeenCalled()
    expect(prisma.planAdherence.deleteMany).toHaveBeenLastCalledWith({
      where: { id: 'record-1' }
    })
  })

  it('clears what the new answer leaves out', async () => {
    vi.clearAllMocks()
    generate.mockResolvedValue({ overallScore: 100, summary: 'On target', deviations: [] })

    await run()

    expect(vi.mocked(prisma.planAdherence.updateMany).mock.lastCall![0].data).toMatchObject({
      overallScore: 100,
      intensityScore: null,
      durationScore: null,
      executionScore: null,
      cadenceScore: null,
      recommendations: []
    })
  })

  it.each([{ overallScore: 145 }, { overallScore: 90, cadenceScore: -5 }])(
    'refuses the impossible scores %j',
    async (scores) => {
      vi.clearAllMocks()
      generate.mockResolvedValue({ summary: 'ok', deviations: [], ...scores })

      await expect(run()).rejects.toThrow('outside 0-100')
      expect(vi.mocked(prisma.planAdherence.updateMany).mock.lastCall![0].data).toEqual({
        analysisStatus: 'FAILED'
      })
    }
  )

  it('measures the whole comparison against the threshold of the workout', async () => {
    vi.clearAllMocks()
    generate.mockResolvedValue({ summary: 'ok' })
    vi.mocked(findWorkoutFtp).mockResolvedValueOnce(200)
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValueOnce({
      ftp: 250,
      powerZones: [{ name: 'Z1', min: 0, max: 150 }]
    } as any)
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue({
      title: 'Tempo',
      type: 'Ride',
      structuredWorkout: { steps: [{ durationSeconds: 600, power: { value: 0.8 } }] }
    } as any)

    await run()

    const prompt = generate.mock.lastCall![0]
    expect(prompt).toContain('80% FTP (~160W)')
    expect(prompt).toContain('- FTP: 200W')
    expect(prompt).toContain('- **FTP**: 200 W')
    expect(prompt).toContain('Z1: 0-120 W')
    expect(prompt).not.toContain('250')
    vi.mocked(prisma.plannedWorkout.findUnique).mockResolvedValue({ title: 'Easy' } as any)
  })
})

describe('plan adherence after a relink', () => {
  const payload = { workoutId: 'w1', plannedWorkoutId: 'p1' }

  it('saves only while the activity still belongs to the analyzed plan', async () => {
    vi.clearAllMocks()
    generate.mockResolvedValue({ summary: 'ok' })

    await (analyzePlanAdherenceTask as any).run(payload)

    expect(vi.mocked(prisma.planAdherence.updateMany).mock.calls.at(-1)![0].where).toMatchObject({
      plannedWorkoutId: 'p1',
      workout: { plannedWorkoutId: 'p1' }
    })
  })

  it('does not analyze a plan the activity has left', async () => {
    vi.clearAllMocks()
    vi.mocked(prisma.workout.findUnique).mockResolvedValueOnce({ plannedWorkoutId: 'p2' } as any)

    await (analyzePlanAdherenceTask as any).run(payload)

    expect(generate).not.toHaveBeenCalled()
    expect(prisma.planAdherence.upsert).not.toHaveBeenCalled()
  })
})

describe('plan adherence of a plan that is edited during the analysis', () => {
  const run = () =>
    (analyzePlanAdherenceTask as any).run({ workoutId: 'w1', plannedWorkoutId: 'p1' })
  const plan = (changes: object) => ({ title: 'Easy', durationSec: 3600, ...changes }) as any

  it('saves no comparison with the old prescription', async () => {
    vi.clearAllMocks()
    vi.mocked(prisma.plannedWorkout.findUnique)
      .mockResolvedValueOnce(plan({}))
      .mockResolvedValueOnce(plan({ durationSec: 5400 }))

    await expect(run()).rejects.toThrow('The planned workout changed')
    for (const [{ data }] of vi.mocked(prisma.planAdherence.updateMany).mock.calls) {
      expect(data).not.toHaveProperty('overallScore')
    }
  })

  it('saves it when only the sync state changed', async () => {
    vi.clearAllMocks()
    vi.mocked(prisma.plannedWorkout.findUnique)
      .mockResolvedValueOnce(plan({ syncStatus: 'PENDING' }))
      .mockResolvedValueOnce(plan({ syncStatus: 'SYNCED' }))

    await expect(run()).resolves.toMatchObject({ success: true })
  })
})

describe('plan adherence of a plan that is changed during the analysis', () => {
  it('reads the plan after its record exists, so that a change is seen or deletes it', async () => {
    vi.clearAllMocks()
    generate.mockResolvedValue({ summary: 'ok' })

    await (analyzePlanAdherenceTask as any).run({ workoutId: 'w1', plannedWorkoutId: 'p1' })

    const order = (mock: any) => vi.mocked(mock).mock.invocationCallOrder[0]!
    expect(order(prisma.plannedWorkout.findUnique)).toBeGreaterThan(
      order(prisma.planAdherence.upsert)
    )
  })
})

describe('plan adherence of an activity that is corrected during the analysis', () => {
  const run = () =>
    (analyzePlanAdherenceTask as any).run({ workoutId: 'w1', plannedWorkoutId: 'p1' })

  it('writes only to its own record, not to that of a later run', async () => {
    vi.clearAllMocks()
    let stored: any = null
    let created = 0
    vi.mocked(prisma.planAdherence.upsert).mockImplementation((async () => {
      stored ??= { id: `record-${++created}` }
      return stored
    }) as any)
    vi.mocked(prisma.planAdherence.updateMany).mockImplementation((async ({ where, data }: any) => {
      if (where.id && stored?.id !== where.id) return { count: 0 }
      Object.assign(stored, data)
      return { count: 1 }
    }) as any)
    generate.mockImplementationOnce(async () => {
      stored = { id: 'record-of-later-run', analysisStatus: 'PROCESSING' }
      return { summary: 'old values', overallScore: 96 }
    })

    await expect(run()).resolves.toMatchObject({ reason: 'SUPERSEDED' })

    expect(stored).toEqual({ id: 'record-of-later-run', analysisStatus: 'PROCESSING' })
  })

  it('reads the activity after its record exists', async () => {
    vi.clearAllMocks()
    generate.mockResolvedValue({ summary: 'ok' })

    await run()

    const lastRead = vi.mocked(prisma.workout.findUnique).mock.invocationCallOrder.at(-1)!
    const claimed = vi.mocked(prisma.planAdherence.upsert).mock.invocationCallOrder[0]!
    expect(lastRead).toBeGreaterThan(claimed)
  })

  it('does not end as completed when a correction discarded its record', async () => {
    vi.clearAllMocks()
    generate.mockResolvedValue({ summary: 'old values' })
    vi.mocked(prisma.planAdherence.updateMany).mockResolvedValue({ count: 0 })
    vi.mocked(prisma.workout.count).mockResolvedValueOnce(1)

    await expect(run()).rejects.toThrow('changed during the analysis')
  })

  it('leaves the earlier result alone when it fails or is over the quota', async () => {
    vi.clearAllMocks()
    vi.mocked(prisma.planAdherence.updateMany).mockResolvedValue({ count: 1 })
    vi.mocked(prisma.planAdherence.upsert).mockResolvedValue({ id: 'record-1' } as any)
    generate.mockRejectedValueOnce(new Error('model unavailable'))
    await expect(run()).rejects.toThrow('model unavailable')
    vi.mocked(checkQuota).mockRejectedValueOnce(
      Object.assign(new Error('Quota exceeded'), { statusCode: 429 })
    )
    await expect(run()).resolves.toMatchObject({ reason: 'QUOTA_EXCEEDED' })

    expect(vi.mocked(prisma.planAdherence.updateMany).mock.calls.map(([{ data }]) => data)).toEqual(
      [{ analysisStatus: 'FAILED' }, { analysisStatus: 'QUOTA_EXCEEDED' }]
    )
  })

  it('marks its record as failed when the activity cannot be read', async () => {
    vi.clearAllMocks()
    vi.mocked(prisma.planAdherence.upsert).mockResolvedValue({ id: 'record-1' } as any)
    vi.mocked(attachStreamToWorkout).mockRejectedValueOnce(new Error('Database is down'))

    await expect(run()).rejects.toThrow('Database is down')

    expect(prisma.planAdherence.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'record-1' }),
        data: expect.objectContaining({ analysisStatus: 'FAILED' })
      })
    )
  })
})

it('passes the athlete references to both interval selectors', async () => {
  const facts = await import('../../../server/utils/workout-analysis-facts')
  const { buildPlanAdherencePrompt } = await import('../../../trigger/analyze-plan-adherence')
  const format = vi.spyOn(facts, 'formatActualIntervalsForPrompt')
  const source = vi.spyOn(facts, 'getActualIntervalsSourceForAnalysis')
  const workout = { user: {}, type: 'Ride' },
    plan = { title: 'Easy' }
  const refs = { ftp: 250, maxHr: 190, lthr: 160, thresholdPace: 4 }
  buildPlanAdherencePrompt(workout, plan, refs)
  for (const selector of [format, source]) {
    expect(selector).toHaveBeenCalledWith(workout, plan, expect.objectContaining(refs))
    selector.mockRestore()
  }
})

it('takes the heart rates of the profile when the sport has none, but not its FTP', async () => {
  const facts = await import('../../../server/utils/workout-analysis-facts')
  const { buildPlanAdherencePrompt } = await import('../../../trigger/analyze-plan-adherence')
  const format = vi.spyOn(facts, 'formatActualIntervalsForPrompt')
  const user = { ftp: 250, lthr: 160, maxHr: 190 }
  buildPlanAdherencePrompt({ user, type: 'Run' }, { title: 'Easy' }, {})
  expect(format.mock.lastCall![2]).toMatchObject({ ftp: 0, lthr: 160, maxHr: 190 })
  format.mockRestore()
})

describe('plan adherence that is asked for twice', () => {
  const requestedAt = '2026-08-01T10:00:00.000Z'
  const run = () =>
    (analyzePlanAdherenceTask as any).run({ workoutId: 'w1', plannedWorkoutId: 'p1', requestedAt })
  const stored = (record: object) =>
    vi.mocked(prisma.planAdherence.findUnique).mockResolvedValueOnce({
      plannedWorkoutId: 'p1',
      updatedAt: new Date(),
      ...record
    } as any)

  it.each([
    ['is running', { analysisStatus: 'PROCESSING' }],
    [
      'has answered since',
      { analysisStatus: 'COMPLETED', analyzedAt: new Date('2026-08-01T10:01Z') }
    ]
  ])('asks no second time while the other run %s', async (_name, record) => {
    vi.clearAllMocks()
    stored(record)

    await expect(run()).resolves.toMatchObject({ success: true })

    expect(generate).not.toHaveBeenCalled()
    expect(prisma.planAdherence.upsert).not.toHaveBeenCalled()
  })

  it('leaves the record to a run that took it while a retry was about to', async () => {
    vi.clearAllMocks()
    vi.mocked(prisma.planAdherence.updateManyAndReturn).mockResolvedValueOnce([])
    vi.mocked(prisma.planAdherence.findUnique).mockResolvedValueOnce(null)
    stored({ analysisStatus: 'PROCESSING' })

    await expect(
      (analyzePlanAdherenceTask as any).run(
        { workoutId: 'w1', plannedWorkoutId: 'p1', requestedAt },
        { ctx: { attempt: { number: 2 }, run: {} } }
      )
    ).resolves.toMatchObject({ reason: 'SUPERSEDED' })

    expect(generate).not.toHaveBeenCalled()
  })

  it.each([
    ['takes over a result from before the request', '2026-08-01T09:00Z', 1],
    ['leaves a result that is newer than the request', '2026-08-01T23:00Z', 0]
  ])('on a retry that never claimed a record %s (CW-1460)', async (_name, updatedAt, runs) => {
    vi.clearAllMocks()
    generate.mockResolvedValue({ summary: 'ok' })
    const record = {
      analysisStatus: 'COMPLETED',
      analyzedAt: new Date(updatedAt),
      updatedAt: new Date(updatedAt)
    }
    vi.mocked(prisma.planAdherence.updateManyAndReturn).mockResolvedValueOnce([])
    vi.mocked(prisma.planAdherence.findUnique).mockResolvedValueOnce(record as any)
    if (runs) stored(record)

    await (analyzePlanAdherenceTask as any).run(
      { workoutId: 'w1', plannedWorkoutId: 'p1', requestedAt },
      { ctx: { attempt: { number: 2 }, run: {} } }
    )

    expect(generate).toHaveBeenCalledTimes(runs)
  })

  it('compares again when the result is older than the request', async () => {
    vi.clearAllMocks()
    generate.mockResolvedValue({ summary: 'ok' })
    stored({ analysisStatus: 'COMPLETED', analyzedAt: new Date('2026-08-01T09:00Z') })

    await run()

    expect(generate).toHaveBeenCalledOnce()
  })

  it('leaves the comparison of the plan the activity moved to meanwhile', async () => {
    vi.clearAllMocks()
    vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ plannedWorkoutId: 'p2' }])

    await expect(run()).resolves.toMatchObject({ reason: 'SUPERSEDED' })

    expect(prisma.planAdherence.deleteMany).not.toHaveBeenCalled()
    expect(prisma.planAdherence.upsert).not.toHaveBeenCalled()
  })
})
