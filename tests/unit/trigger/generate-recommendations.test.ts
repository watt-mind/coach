import { beforeEach, describe, expect, it, vi } from 'vitest'

import { getUserTimezone } from '../../../server/utils/date'
import { getCheckinHistoryContext } from '../../../server/utils/services/checkin-service'

vi.mock('../../../trigger/init', () => ({}))

vi.mock('../../../trigger/queues', () => ({
  userReportsQueue: { name: 'user-reports' }
}))

const { userFindUnique, trendFindMany, workoutFindMany, usageCount, usageFindFirst, checkQuota } =
  vi.hoisted(() => ({
    usageCount: vi.fn(),
    usageFindFirst: vi.fn(),
    checkQuota: vi.fn(),
    userFindUnique: vi.fn(),
    trendFindMany: vi.fn(),
    workoutFindMany: vi.fn()
  }))

vi.mock('../../../server/utils/db', () => ({
  prisma: {
    auditLog: { findUnique: vi.fn().mockResolvedValue(null) },
    $transaction: vi.fn(async (run: any) =>
      run({ auditLog: { createMany: async () => ({ count: 1 }) } })
    ),
    recommendation: { updateMany: vi.fn() },
    user: { findUnique: userFindUnique },
    llmUsage: { count: usageCount, findFirst: usageFindFirst },
    scoreTrendExplanation: { findMany: trendFindMany },
    workout: { findMany: workoutFindMany }
  }
}))

const { generateStructuredAnalysis, buildWorkoutSummary } = vi.hoisted(() => ({
  generateStructuredAnalysis: vi.fn(),
  buildWorkoutSummary: vi.fn()
}))

vi.mock('../../../server/utils/gemini', () => ({
  generateStructuredAnalysis,
  buildWorkoutSummary
}))

vi.mock('../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/date')>()),
  getUserTimezone: vi.fn().mockResolvedValue('UTC'),
  getUserLocalDate: vi.fn((_tz: string, date?: Date) =>
    date ? new Date('2026-08-08T00:00:00Z') : new Date('2026-08-15T00:00:00.000Z')
  ),
  getStartOfDaysAgoUTC: vi.fn().mockReturnValue(new Date('2026-08-01T00:00:00.000Z'))
}))

vi.mock('../../../server/utils/score-trends', () => ({
  keepCurrentTrends: async (_userId: string, _timezone: string, trends: object[]) => trends
}))

vi.mock('../../../server/utils/services/checkin-service', () => ({
  getCheckinHistoryContext: vi.fn().mockResolvedValue(null)
}))

const { getActive, getClosed, createMany, update, updateMany } = vi.hoisted(() => ({
  getActive: vi.fn(),
  getClosed: vi.fn().mockResolvedValue([]),
  createMany: vi.fn(),
  update: vi.fn(),
  updateMany: vi.fn()
}))

vi.mock('../../../server/utils/repositories/recommendationRepository', () => ({
  recommendationRepository: {
    getActive,
    getClosed,
    generationWriter: () => ({ createMany, update, updateMany })
  }
}))

vi.mock('../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { getForUser: vi.fn().mockResolvedValue([]) }
}))

vi.mock('../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachZoneTimesToWorkouts: async (workouts: object[]) =>
    workouts.map((workout) => ({ ...workout, streams: null }))
}))

vi.mock('../../../server/utils/ai-user-settings', () => ({
  getUserAiSettings: vi.fn().mockResolvedValue({
    aiModelPreference: 'gemini-2.5-flash',
    aiPersona: 'Supportive'
  })
}))

vi.mock('../../../server/utils/goal-context', () => ({
  filterGoalsForContext: vi.fn().mockReturnValue([])
}))

vi.mock('../../../server/utils/quotas/engine', () => ({
  checkQuota
}))

vi.mock('../../../server/utils/task-registry', () => ({
  registerTaskHandler: vi.fn()
}))

vi.mock('@trigger.dev/sdk/v3', async () => {
  const actual = await vi.importActual('@trigger.dev/sdk/v3')
  return {
    ...actual,
    logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() },
    task: vi.fn().mockImplementation((config) => ({ run: config.run, id: config.id }))
  }
})

const USER_ID = 'user-1'
const REC_ID = 'rec-1'

/**
 * Builds the single active recommendation the AI response asks to update,
 * with the given (possibly malformed) `history` Json column value.
 */
function activeRecommendation(history: unknown) {
  return {
    id: REC_ID,
    userId: USER_ID,
    title: 'Old title',
    description: 'Old description',
    priority: 'medium',
    category: 'Cycling',
    metric: 'ftp',
    sourceType: 'workout',
    period: 7,
    status: 'ACTIVE',
    isPinned: false,
    generatedAt: new Date('2026-08-10T00:00:00.000Z'),
    history
  }
}

/**
 * Runs the task with a single `updated_recommendations` entry against an
 * existing recommendation holding `history`, and returns the `history` value
 * the repository was asked to persist.
 */
async function runUpdateWithHistory(history: unknown) {
  userFindUnique.mockResolvedValue({
    name: 'Athlete',
    language: 'English',
    distanceUnits: 'km',
    goals: []
  })
  trendFindMany.mockResolvedValue([])
  workoutFindMany.mockResolvedValue([])
  buildWorkoutSummary.mockReturnValue('None')
  getActive.mockResolvedValue([activeRecommendation(history)])

  generateStructuredAnalysis.mockResolvedValue({
    // No new recommendations keeps the deduplication sweep (a second LLM call)
    // out of this test — we only care about the update path.
    new_recommendations: [],
    updated_recommendations: [
      {
        id: REC_ID,
        new_title: 'New title',
        new_description: 'New description',
        new_priority: 'high',
        reason_for_update: 'Data changed'
      }
    ],
    completed_recommendation_ids: [],
    dismissed_recommendation_ids: []
  })

  const { runGenerateRecommendations } = await import('../../../trigger/generate-recommendations')

  const result = await runGenerateRecommendations({ userId: USER_ID })

  expect(result).toMatchObject({ success: true, updated: 1 })
  expect(update).toHaveBeenCalledTimes(1)

  const [id, userId, data] = update.mock.calls[0]!
  expect(id).toBe(REC_ID)
  expect(userId).toBe(USER_ID)
  return data
}

const APPENDED_ENTRY = {
  title: 'Old title',
  description: 'Old description',
  reason: 'Data changed'
}

describe('runGenerateRecommendations — history column handling (CW-369)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
  })

  it('removes the previous guide and rejects one written for the old version', async () => {
    const data = await runUpdateWithHistory(null)
    const { Prisma } = await import('@prisma/client')
    expect(data.implementationGuide).toBe(Prisma.DbNull)
    const { prisma } = await import('../../../server/utils/db')
    const { recommendationRepository: repo } = await vi.importActual<
      typeof import('../../../server/utils/repositories/recommendationRepository')
    >('../../../server/utils/repositories/recommendationRepository')
    vi.mocked(prisma.recommendation.updateMany).mockImplementation((async ({ where }: any) => ({
      count: where.generatedAt && where.generatedAt.getTime() !== data.generatedAt.getTime() ? 0 : 1
    })) as any)
    expect(await repo.saveGuide(REC_ID, USER_ID, new Date(0), { key_actions: ['old'] })).toBe(false)
    expect(await repo.saveGuide(REC_ID, USER_ID, data.generatedAt, { key_actions: ['new'] })).toBe(
      true
    )
  })
  it('starts a fresh history when the stored value is null', async () => {
    const history = (await runUpdateWithHistory(null)).history

    expect(Array.isArray(history)).toBe(true)
    expect(history).toHaveLength(1)
    expect(history[0]).toMatchObject(APPENDED_ENTRY)
  })

  it('appends to an existing array history without disturbing earlier entries', async () => {
    const previous = {
      date: '2026-08-01T00:00:00.000Z',
      title: 'Older title',
      description: 'Older description',
      reason: 'Previous update'
    }

    const history = (await runUpdateWithHistory([previous])).history

    expect(Array.isArray(history)).toBe(true)
    expect(history).toHaveLength(2)
    expect(history[0]).toEqual(previous)
    expect(history[1]).toMatchObject(APPENDED_ENTRY)
  })

  // CW-369 review finding: a non-array `history` is NOT corruption. It is a
  // second schema written by `thresholdDetectionService` for ACTIVE
  // `sourceType: 'workout'` recommendations:
  //   { oldValue, newValue, workoutId, sportName, workoutDate }
  // `athleteMetricsService` reads `Number(history?.newValue)` from it to promote
  // a detected FTP/LTHR/MAX_HR/THRESHOLD_PACE into the athlete's profile.
  // Overwriting it with our array yields NaN, so the value is silently never
  // promoted while the recommendation is still marked COMPLETED. So the
  // requirement is to LEAVE IT ALONE, not to replace it with a fresh array.
  const THRESHOLD_HISTORY = {
    oldValue: 250,
    newValue: 268,
    workoutId: 'workout-1',
    sportName: 'Ride',
    workoutDate: '2026-08-01T00:00:00.000Z'
  }

  it('never writes history when the stored value is a threshold-detection object', async () => {
    const data = await runUpdateWithHistory(THRESHOLD_HISTORY)

    // The key must be absent entirely — writing `undefined` or `[]` would both
    // destroy the threshold payload just as surely as writing our array.
    expect(Object.hasOwn(data, 'history')).toBe(false)
    // The rest of the update still applies.
    expect(data.title).toBeDefined()
    expect(data.priority).toBeDefined()
  })

  it('never writes history when the stored value is an empty object', async () => {
    const data = await runUpdateWithHistory({})

    expect(Object.hasOwn(data, 'history')).toBe(false)
  })

  it('never writes history when the stored value is a JSON string', async () => {
    // Strings are iterable, so the original spread silently exploded the string
    // into one history entry per character rather than throwing.
    const data = await runUpdateWithHistory('[{"reason":"legacy"}]')

    expect(Object.hasOwn(data, 'history')).toBe(false)
  })

  it('never writes history when the stored value is a number', async () => {
    const data = await runUpdateWithHistory(42)

    expect(Object.hasOwn(data, 'history')).toBe(false)
  })
})

describe('runGenerateRecommendations — deduplication after the writes (CW-850)', () => {
  const run = async () => {
    const { runGenerateRecommendations } = await import('../../../trigger/generate-recommendations')
    return runGenerateRecommendations({ userId: USER_ID })
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    generateStructuredAnalysis.mockReset()
    getActive.mockReset()
    userFindUnique.mockResolvedValue({ name: 'Athlete', goals: [] })
    trendFindMany.mockResolvedValue([])
    workoutFindMany.mockResolvedValue([])
    buildWorkoutSummary.mockReturnValue('None')
    getActive.mockResolvedValue([
      activeRecommendation(null),
      { ...activeRecommendation(null), id: 'rec-2' }
    ])
    generateStructuredAnalysis.mockResolvedValueOnce({
      new_recommendations: [{ title: 'New', description: 'New', priority: 'high' }],
      updated_recommendations: [],
      completed_recommendation_ids: [],
      dismissed_recommendation_ids: []
    })
  })

  it.each([
    ['the AI call fails', () => generateStructuredAnalysis.mockRejectedValueOnce(new Error('x'))],
    ['the answer is unusable', () => generateStructuredAnalysis.mockResolvedValueOnce({})],
    [
      'the list cannot be read',
      () => getActive.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('x'))
    ]
  ])('keeps the saved recommendations when %s', async (_name, arrange) => {
    arrange()

    await expect(run()).resolves.toMatchObject({ success: true, new: 1 })

    expect(createMany).toHaveBeenCalledTimes(1)
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('leaves a detected FTP change for the athlete to apply', async () => {
    generateStructuredAnalysis.mockReset().mockResolvedValueOnce({
      new_recommendations: [],
      completed_recommendation_ids: [REC_ID, 'normal']
    })
    getActive.mockResolvedValue([
      activeRecommendation({ oldValue: 250, newValue: 262 }),
      { ...activeRecommendation(null), id: 'normal' }
    ])
    await run()
    expect(updateMany).toHaveBeenCalledWith(
      USER_ID,
      ['normal'],
      expect.objectContaining({ status: 'COMPLETED' })
    )
  })
  it('saves one batch across a failed write, a retry and replay', async () => {
    const { prisma } = await import('../../../server/utils/db')
    const { runGenerateRecommendations } = await import('../../../trigger/generate-recommendations')
    const ids = new Set<string>()
    const transaction = async (run: any) => {
      const pending = new Set(ids)
      const value = await run({
        auditLog: {
          createMany: async ({ data, skipDuplicates }: any) => {
            const key = data[0].id
            if (skipDuplicates && pending.has(key)) return { count: 0 }
            pending.add(key)
            return { count: 1 }
          }
        }
      })
      for (const id of pending) ids.add(id)
      return value
    }
    const invoke = async () => {
      vi.mocked(prisma.$transaction).mockImplementationOnce(transaction as any)
      generateStructuredAnalysis
        .mockReset()
        .mockResolvedValueOnce({
          new_recommendations: [{ title: 'Endurance' }],
          dismissed_recommendation_ids: ['rec-2']
        })
        .mockResolvedValueOnce({ ids_to_dismiss: [] })
      return runGenerateRecommendations({ userId: USER_ID }, { runId: 'one' })
    }
    updateMany.mockRejectedValueOnce(new Error('interrupted'))
    await expect(invoke()).rejects.toThrow('interrupted')
    expect(ids.size).toBe(0)
    await invoke()
    expect(ids.size).toBe(1)
    await expect(invoke()).resolves.toMatchObject({ skipped: true })
    expect(createMany).toHaveBeenCalledTimes(2)
  })
  it('still dismisses duplicates', async () => {
    generateStructuredAnalysis.mockResolvedValueOnce({ ids_to_dismiss: ['rec-2'] })

    await run()

    expect(updateMany).toHaveBeenCalledWith(
      USER_ID,
      ['rec-2'],
      expect.objectContaining({ status: 'DISMISSED' })
    )
  })
})

describe('runGenerateRecommendations — trend analysisData shape handling (CW-640)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
  })

  function trendRow(analysisData: unknown) {
    return {
      type: 'workout',
      metric: 'Volume',
      period: 7,
      score: 8.5,
      analysisData
    }
  }

  /**
   * Runs the task with the given trend rows and returns the prompt passed
   * to the (mocked) AI generation call.
   */
  async function runWithTrends(trends: unknown[]) {
    userFindUnique.mockResolvedValue({
      name: 'Athlete',
      language: 'English',
      distanceUnits: 'km',
      goals: []
    })
    trendFindMany.mockResolvedValue(trends)
    workoutFindMany.mockResolvedValue([])
    buildWorkoutSummary.mockReturnValue('None')
    getActive.mockResolvedValue([])

    generateStructuredAnalysis.mockResolvedValue({
      // No new recommendations keeps the deduplication sweep (a second LLM
      // call) out of these tests — we only care about prompt construction.
      new_recommendations: [],
      updated_recommendations: [],
      completed_recommendation_ids: [],
      dismissed_recommendation_ids: []
    })

    const { runGenerateRecommendations } = await import('../../../trigger/generate-recommendations')

    const result = await runGenerateRecommendations({ userId: USER_ID })

    expect(result).toMatchObject({ success: true })
    expect(generateStructuredAnalysis).toHaveBeenCalledTimes(1)
    return String(generateStructuredAnalysis.mock.calls[0]![0])
  }

  it.each([
    {
      name: 'valid string summary is used unchanged',
      analysisData: { executive_summary: 'Volume trending up nicely.' },
      expected: 'Summary: Volume trending up nicely.'
    },
    {
      name: 'JSON null renders N/A',
      analysisData: null,
      expected: 'Summary: N/A'
    },
    {
      name: 'array renders N/A',
      analysisData: [{ executive_summary: 'Not an object.' }],
      expected: 'Summary: N/A'
    },
    {
      name: 'string renders N/A',
      analysisData: '{"executive_summary":"coerced"}',
      expected: 'Summary: N/A'
    },
    {
      name: 'number renders N/A',
      analysisData: 42,
      expected: 'Summary: N/A'
    },
    {
      name: 'boolean renders N/A',
      analysisData: true,
      expected: 'Summary: N/A'
    },
    {
      name: 'missing summary renders N/A',
      analysisData: {},
      expected: 'Summary: N/A'
    },
    {
      name: 'null summary renders N/A',
      analysisData: { executive_summary: null },
      expected: 'Summary: N/A'
    },
    {
      name: 'non-string summary renders N/A',
      analysisData: { executive_summary: 42 },
      expected: 'Summary: N/A'
    },
    {
      name: 'empty string summary renders N/A',
      analysisData: { executive_summary: '' },
      expected: 'Summary: N/A'
    }
  ])('$name', async ({ analysisData, expected }) => {
    const prompt = await runWithTrends([trendRow(analysisData)])

    expect(prompt).toContain('- [WORKOUT - Volume (7d)] Score: 8.5/10. ' + expected)
  })

  it('completes with mixed valid/invalid trend shapes in one run', async () => {
    const prompt = await runWithTrends([
      trendRow({ executive_summary: 'Steady progress.' }),
      trendRow(null),
      trendRow('coerced'),
      trendRow(7)
    ])

    expect(prompt).toContain('Summary: Steady progress.')
    expect(prompt.match(/Summary: N\/A/g)?.length).toBe(3)
  })
})

describe('runGenerateRecommendations — linked events (CW-1102)', () => {
  it("loads only the goal owner's events", async () => {
    vi.clearAllMocks()
    await runUpdateWithHistory(null)

    expect(userFindUnique.mock.calls[0]![0].select.goals.select.events.where).toEqual({
      userId: USER_ID
    })
  })
})

describe('runGenerateRecommendations: context the athlete already has (CW-1199, CW-1200)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
  })

  async function promptFor(user: object, workouts: object[]) {
    userFindUnique.mockResolvedValue({ name: 'Athlete', goals: [], ...user })
    trendFindMany.mockResolvedValue([])
    workoutFindMany.mockResolvedValue(workouts)
    buildWorkoutSummary.mockReturnValue('None')
    getActive.mockResolvedValue([])
    generateStructuredAnalysis.mockResolvedValue({ new_recommendations: [] })
    const { runGenerateRecommendations } = await import('../../../trigger/generate-recommendations')
    await runGenerateRecommendations({ userId: USER_ID })
    return generateStructuredAnalysis.mock.calls[0]![0] as string
  }

  it('includes the advice of the profile and the plans behind the workouts', async () => {
    const prompt = await promptFor(
      {
        currentFitnessExplanationJson: {
          recommendations: [
            { title: 'Add a long ride', description: 'Two hours easy.', priority: 'high' }
          ]
        },
        nutritionComplianceExplanationJson: 'malformed'
      },
      [
        {
          date: new Date('2026-08-05T00:00:00Z'),
          title: 'Morning gym',
          plannedWorkout: {
            title: 'Leg strength',
            description: 'Squats 3x8',
            type: 'WeightTraining',
            structuredWorkout: null
          }
        },
        { date: new Date('2026-08-04T00:00:00Z'), title: 'Free ride', plannedWorkout: null }
      ]
    )

    expect(prompt).toContain('- [Current fitness, high] Add a long ride: Two hours easy.')
    expect(prompt).toContain('- 2026-08-05 "Morning gym" followed "Leg strength"')
    expect(prompt).toContain('Description: Squats 3x8')
    expect(prompt).not.toContain('"Free ride" followed')
  })

  it('names the recommendations the athlete already closed', async () => {
    getClosed.mockResolvedValueOnce([
      {
        title: 'Add a long ride',
        status: 'DISMISSED',
        generatedAt: new Date('2026-08-01T00:00:00Z')
      }
    ])
    expect(await promptFor({}, [])).toContain(
      '- [DISMISSED] Add a long ride (Generated: 2026-08-01)'
    )
  })

  it('works without any of it', async () => {
    const prompt = await promptFor({}, [])
    expect(prompt).toContain('ADVICE THE ATHLETE ALREADY SEES IN THEIR PROFILE:\nNone')
  })
})

describe('runGenerateRecommendations — allowance (CW-1242)', () => {
  const run = async (payload: Record<string, unknown>, attemptNumber = 1) => {
    const { runGenerateRecommendations } = await import('../../../trigger/generate-recommendations')
    return runGenerateRecommendations(
      { userId: USER_ID, requestedAt: '2026-08-01T00:00:00.000Z', ...payload },
      { runId: 'run-1', attemptNumber }
    )
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    generateStructuredAnalysis.mockReset()
    generateStructuredAnalysis.mockResolvedValue({})
    getActive.mockReset()
    getActive.mockResolvedValue([])
    userFindUnique.mockResolvedValue({ name: 'Athlete', goals: [] })
    trendFindMany.mockResolvedValue([])
    workoutFindMany.mockResolvedValue([])
    usageFindFirst.mockResolvedValue(null)
    usageCount.mockResolvedValue(0)
  })

  it('distinguishes reused job numbers and skips the model for saved retries', async () => {
    const { prisma } = await import('../../../server/utils/db')
    const keys = new Set<string>()
    const read = vi.mocked(prisma.auditLog.findUnique)
    const lookup = (async ({ where }: any) => (keys.has(where.id) ? { id: where.id } : null)) as any
    read
      .mockImplementationOnce(lookup)
      .mockImplementationOnce(lookup)
      .mockImplementationOnce(lookup)
    const save = (async (fn: any) =>
      fn({
        auditLog: {
          createMany: async ({ data }: any) => {
            keys.add(data[0].id)
            return { count: 1 }
          }
        }
      })) as any
    vi.mocked(prisma.$transaction).mockImplementationOnce(save).mockImplementationOnce(save)
    await run({})
    expect(await run({}, 2)).toMatchObject({ success: true, reason: 'ALREADY_SAVED' })
    expect(generateStructuredAnalysis).toHaveBeenCalledOnce()
    expect(checkQuota).toHaveBeenCalledOnce()
    await run({ requestedAt: '2026-08-02T00:00:00.000Z' })
    expect(generateStructuredAnalysis).toHaveBeenCalledTimes(2)
    expect(keys.size).toBe(2)
    for (const id of keys) {
      expect(id).not.toContain(USER_ID)
      expect(id).not.toContain('run-1')
    }
  })

  it("reads check-ins and workouts by the athlete's day (CW-1361)", async () => {
    vi.mocked(getUserTimezone).mockResolvedValueOnce('Asia/Tokyo')
    const { nutritionRepository } =
      await import('../../../server/utils/repositories/nutritionRepository')
    const { getStartOfDaysAgoUTC } = await import('../../../server/utils/date')
    vi.mocked(getStartOfDaysAgoUTC).mockReturnValueOnce(new Date('2026-08-07T15:00:00Z'))
    await run({})
    // Today is one of the 7 days that the prompt names
    expect(getStartOfDaysAgoUTC).toHaveBeenCalledWith('Asia/Tokyo', 6)
    expect(nutritionRepository.getForUser).toHaveBeenCalledWith(
      USER_ID,
      expect.objectContaining({ startDate: new Date('2026-08-08T00:00:00Z') })
    )

    expect(getCheckinHistoryContext).toHaveBeenCalledWith(
      USER_ID,
      new Date('2026-08-01T00:00:00Z'),
      new Date('2026-08-15T00:00:00Z'),
      'Asia/Tokyo'
    )
    expect(buildWorkoutSummary.mock.calls[0]![1]).toBe('Asia/Tokyo')
  })

  it('takes a unit of its own allowance when the athlete asks for it', async () => {
    await run({})

    expect(checkQuota).toHaveBeenCalledExactlyOnceWith(USER_ID, 'generate_recommendations')
    expect(generateStructuredAnalysis.mock.calls[0]![3]).toMatchObject({
      operation: 'generate_recommendations',
      entityId: 'run-1',
      counted: true
    })
  })

  it('takes no second unit when the run is retried after the model has answered', async () => {
    usageFindFirst.mockResolvedValue({ id: 'usage-1' })
    await run({}, 2)

    expect(checkQuota).not.toHaveBeenCalled()
    expect(generateStructuredAnalysis.mock.calls[0]![3]).toMatchObject({ counted: false })
  })

  it('takes no unit when another job started it', async () => {
    await run({ isFollowUp: true })

    expect(checkQuota).not.toHaveBeenCalled()
    expect(generateStructuredAnalysis.mock.calls[0]![3]).toMatchObject({ counted: false })
  })

  it('stops follow-up runs at the daily maximum', async () => {
    usageCount.mockResolvedValue(5)

    expect(await run({ isFollowUp: true })).toMatchObject({ skipped: true })
    expect(generateStructuredAnalysis).not.toHaveBeenCalled()
  })
})

it('keeps completed, rewritten and newly pinned advice during a sweep', async () => {
  const { recommendationRepository: repo } = await vi.importActual<
    typeof import('../../../server/utils/repositories/recommendationRepository')
  >('../../../server/utils/repositories/recommendationRepository')
  const seen = ['done', 'pinned', 'changed', 'duplicate'].map((id) => ({
    ...activeRecommendation(null),
    id
  }))
  const rows = structuredClone(seen)
  rows[0]!.status = 'COMPLETED'
  rows[1]!.isPinned = true
  rows[2]!.generatedAt = new Date(0)
  const client = {
    recommendation: {
      updateMany: ({ where, data }: any) => {
        for (const row of rows)
          if (
            (!where.status || row.status === where.status) &&
            (where.isPinned === undefined || where.isPinned === row.isPinned) &&
            (!where.OR ||
              where.OR.some((v: any) => v.id === row.id && +v.generatedAt === +row.generatedAt))
          )
            Object.assign(row, data)
      }
    }
  }
  await repo.generationWriter(seen, client as any).updateMany(
    USER_ID,
    seen.map((s) => s.id),
    { status: 'DISMISSED' }
  )
  expect(rows.map((r) => r.status)).toEqual(['COMPLETED', 'ACTIVE', 'ACTIVE', 'DISMISSED'])
})

describe('what the recommendations are based on', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    generateStructuredAnalysis.mockReset().mockResolvedValue({
      new_recommendations: [],
      updated_recommendations: [],
      completed_recommendation_ids: [],
      dismissed_recommendation_ids: []
    })
    getActive.mockReset().mockResolvedValue([])
    trendFindMany.mockResolvedValue([])
    buildWorkoutSummary.mockReturnValue('None')
  })

  it('drops duplicates and past races, and dates workouts by the athlete', async () => {
    const { getUserTimezone } = await import('../../../server/utils/date')
    vi.mocked(getUserTimezone).mockResolvedValueOnce('America/Los_Angeles')
    const past = new Date(Date.now() - 3 * 86_400_000)
    userFindUnique.mockResolvedValue({
      name: 'Athlete',
      goals: [{ title: 'Spring race', type: 'EVENT', targetDate: null, eventDate: past }]
    })
    workoutFindMany.mockResolvedValue([
      {
        id: 'w1',
        title: 'Evening ride',
        date: new Date('2026-12-21T02:00:00Z'),
        plannedWorkout: { title: 'Tempo', description: null, type: 'Ride' }
      }
    ])
    const { runGenerateRecommendations } = await import('../../../trigger/generate-recommendations')

    await runGenerateRecommendations({ userId: USER_ID })

    const prompt = generateStructuredAnalysis.mock.calls[0]![0] as string
    expect(prompt).toContain('- 2026-12-20 "Evening ride" followed "Tempo"')
    expect(prompt).not.toContain('Spring race')
    expect(userFindUnique.mock.calls[0]![0].select.goals.select).toMatchObject({ eventDate: true })
    expect(workoutFindMany.mock.calls[0]![0].where).toMatchObject({ isDuplicate: false })
  })
})
