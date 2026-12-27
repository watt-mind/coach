import { NoObjectGeneratedError } from 'ai'
import { Prisma } from '@prisma/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runGenerateAthleteProfile } from '../../../trigger/generate-athlete-profile'
import { checkQuota } from '../../../server/utils/quotas/engine'
import { getUserTimezone } from '../../../server/utils/date'
import { nutritionRepository } from '../../../server/utils/repositories/nutritionRepository'
import { workoutRepository } from '../../../server/utils/repositories/workoutRepository'
import { wellnessRepository } from '../../../server/utils/repositories/wellnessRepository'
import { generateTrainingContext } from '../../../server/utils/training-metrics'
import { getCheckinHistoryContext } from '../../../server/utils/services/checkin-service'

const mocks = vi.hoisted(() => ({
  generate: vi.fn(),
  reportUpdate: vi.fn(),
  reportUpdateMany: vi.fn(async () => ({ count: 1 })),
  usages: [] as any[],
  reportDelete: vi.fn(),
  findUser: vi.fn(async (): Promise<any> => ({ id: 'user-1' })),
  userUpdate: vi.fn()
}))

vi.mock('../../../server/utils/gemini', () => ({
  generateStructuredAnalysis: mocks.generate,
  buildWorkoutSummary: () => ''
}))

vi.mock('../../../server/utils/db', () => {
  const empty = { findMany: vi.fn(async () => []), findFirst: vi.fn(async () => null) }
  const report = {
    ...empty,
    findUnique: vi.fn(async () => ({
      id: 'report-1',
      createdAt: new Date('2026-03-10T08:00:00Z')
    })),
    update: mocks.reportUpdate,
    updateMany: mocks.reportUpdateMany,
    deleteMany: mocks.reportDelete
  }
  return {
    prisma: {
      $queryRaw: vi.fn(async () => []),
      report,
      llmUsage: {
        findMany: vi.fn(async () => mocks.usages.filter((usage) => usage.counted)),
        count: vi.fn(async () => 0),
        updateMany: vi.fn(async ({ data }) => Object.assign(mocks.usages[0], data))
      },
      user: { findUnique: mocks.findUser, updateMany: mocks.userUpdate },
      plannedWorkout: empty,
      activityRecommendation: empty,
      goal: empty,
      weeklyTrainingPlan: empty,
      trainingPlan: empty,
      $transaction: vi.fn(async (fn) => fn({ report, user: { updateMany: mocks.userUpdate } }))
    }
  }
})

vi.mock('../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: vi.fn(async () => []) }
}))
vi.mock('../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: { getForUser: vi.fn(async () => []) }
}))
vi.mock('../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { getForUser: vi.fn(async () => []) }
}))
vi.mock('../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getByUserId: vi.fn(async () => []) }
}))
vi.mock('../../../server/utils/training-metrics', () => ({
  generateTrainingContext: vi.fn(async () => ({ summary: {}, loadTrend: {} })),
  formatTrainingContextForPrompt: () => ''
}))
vi.mock('../../../server/utils/services/checkin-service', () => ({
  getCheckinHistoryContext: vi.fn(async () => '')
}))
vi.mock('../../../server/utils/ai-user-settings', () => ({
  getUserAiSettings: vi.fn(async () => ({
    aiPersona: 'Supportive',
    aiModelPreference: 'flash',
    name: 'Alex Example',
    nickname: 'Lex',
    nutritionTrackingEnabled: true
  }))
}))
vi.mock('../../../server/utils/quotas/engine', () => ({ checkQuota: vi.fn() }))
vi.mock('../../../server/utils/services/bodyMetricResolver', () => ({
  bodyMetricResolver: { resolveEffectiveWeight: vi.fn(async () => ({ value: 70 })) }
}))
vi.mock('../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => 'UTC')
}))
vi.mock('../../../trigger/recommend-today-activity', () => ({ recommendTodayActivityTask: {} }))

const unusable = (finishReason: 'length' | 'content-filter' = 'length') =>
  new NoObjectGeneratedError({
    message: 'No object generated: could not parse the response.',
    response: {} as any,
    usage: {} as any,
    finishReason
  })

const run = () => runGenerateAthleteProfile({ userId: 'user-1', reportId: 'report-1' })
const statuses = () => mocks.reportUpdate.mock.calls.map((call) => call[0].data.status)

describe('athlete profile generation retry (CW-1052)', () => {
  beforeEach(() => {
    mocks.generate.mockReset()
    mocks.reportUpdate.mockReset()
    mocks.userUpdate.mockReset()
  })

  it('completes the report when the second attempt succeeds', async () => {
    mocks.generate.mockRejectedValueOnce(unusable()).mockResolvedValueOnce({ athlete_scores: {} })

    await expect(run()).resolves.toMatchObject({ success: true })

    expect(mocks.generate).toHaveBeenCalledTimes(2)
    // Both attempts together stay inside the task's 600s limit.
    expect(mocks.generate.mock.calls.map((call) => call[3].timeoutMs)).toEqual([270_000, 270_000])
    expect(statuses()).toEqual(['PROCESSING', 'COMPLETED'])
  })

  it('asks for no recovery score without recovery readings or check-ins', async () => {
    const answer = { athlete_scores: { recovery_capacity: 7 } }
    const asked = () => mocks.generate.mock.lastCall![1].properties.athlete_scores.required
    const saved = () => mocks.userUpdate.mock.lastCall![0].data.recoveryCapacityScore

    mocks.generate.mockResolvedValue(answer)
    await run()
    expect(asked()).not.toContain('recovery_capacity')
    expect(saved()).toBeNull()

    vi.mocked(wellnessRepository.getForUser).mockResolvedValueOnce([
      { date: new Date(), hrv: 60 }
    ] as any)
    await run()
    expect(asked()).toContain('recovery_capacity')
    expect(saved()).toBe(7)
  })

  it('tells the AI the name of the athlete (CW-764)', async () => {
    mocks.generate.mockResolvedValueOnce({ athlete_scores: {} })

    await run()

    const prompt = mocks.generate.mock.calls[0]![0]
    expect(prompt).toContain('- Name: Alex Example\n- Nickname: Lex\n')
    expect(prompt).toContain('use only "Lex"')
  })

  it('leaves out the conclusions of an outdated workout analysis', async () => {
    const workout = { date: new Date(), type: 'Ride', durationSec: 3600 }
    vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce([
      {
        ...workout,
        id: 'w1',
        aiAnalysisStatus: 'OUTDATED',
        aiAnalysisJson: { executive_summary: 'A 2 hour ride' }
      },
      {
        ...workout,
        id: 'w2',
        aiAnalysisStatus: 'COMPLETED',
        aiAnalysisJson: { executive_summary: 'A calm hour' }
      }
    ] as any)
    mocks.generate.mockResolvedValueOnce({ athlete_scores: {} })

    await run()

    const prompt = mocks.generate.mock.calls[0]![0]
    expect(prompt).toContain('A calm hour')
    expect(prompt).not.toContain('A 2 hour ride')
    expect(vi.mocked(workoutRepository.getForUser).mock.lastCall![1]!.select).toMatchObject({
      aiAnalysisStatus: true
    })
  })

  it('reads check-ins up to the local day of the athlete (CW-1361)', async () => {
    vi.useFakeTimers({ now: new Date('2026-03-10T20:00:00Z'), toFake: ['Date'] })
    vi.mocked(getUserTimezone).mockResolvedValueOnce('Asia/Tokyo')
    mocks.generate.mockResolvedValueOnce({ athlete_scores: {} })
    vi.mocked(getCheckinHistoryContext).mockClear()

    await run().finally(() => vi.useRealTimers())

    expect(vi.mocked(getCheckinHistoryContext).mock.calls[0]).toEqual([
      'user-1',
      new Date('2026-02-09T00:00:00Z'),
      new Date('2026-03-11T00:00:00Z'),
      'Asia/Tokyo'
    ])
  })

  it('fails the task and report after two unusable responses', async () => {
    mocks.generate.mockRejectedValue(unusable())

    await expect(run()).rejects.toThrow('could not parse')

    expect(mocks.generate).toHaveBeenCalledTimes(2)
    expect(statuses()).toEqual(['PROCESSING', 'FAILED'])
  })

  it('does not pay for a second attempt when the prompt was blocked', async () => {
    mocks.generate.mockRejectedValue(unusable('content-filter'))

    await expect(run()).rejects.toThrow()

    expect(mocks.generate).toHaveBeenCalledTimes(1)
  })

  it('does not retry other errors', async () => {
    mocks.generate.mockRejectedValue(new Error('upstream unavailable'))

    await expect(run()).rejects.toThrow('upstream unavailable')

    expect(mocks.generate).toHaveBeenCalledTimes(1)
    expect(statuses()).toEqual(['PROCESSING', 'FAILED'])
  })
})

describe('athlete profile of a job whose worker died', () => {
  const restart = () =>
    runGenerateAthleteProfile(
      { userId: 'user-1', reportId: 'report-1' },
      { attemptNumber: 1, maxAttempts: 3, isRestart: true }
    )

  beforeEach(() => {
    mocks.generate.mockReset().mockResolvedValue({ athlete_scores: {} })
    mocks.reportUpdate.mockReset()
    mocks.usages = [
      { id: 'usage-1', userId: 'user-1', operation: 'athlete_profile_generation', counted: true }
    ]
    // One profile a day
    vi.mocked(checkQuota).mockImplementation(async () => {
      if (mocks.usages.some((usage) => usage.counted)) {
        throw Object.assign(new Error('quota'), { statusCode: 429 })
      }
      return {} as any
    })
  })
  afterEach(() => {
    mocks.usages = []
    vi.mocked(checkQuota).mockReset()
  })

  it('leaves a finished profile as it is', async () => {
    mocks.reportUpdateMany.mockResolvedValueOnce({ count: 0 })

    await expect(restart()).resolves.toMatchObject({ reason: 'SUPERSEDED' })

    expect(mocks.reportUpdate).not.toHaveBeenCalled()
  })

  it('is not refused for what the dead attempt used', async () => {
    await expect(restart()).resolves.toMatchObject({ success: true })

    expect(statuses()).toEqual(['COMPLETED'])
  })
})

describe('automatic athlete profile after the AI permission was withdrawn', () => {
  beforeEach(() => vi.clearAllMocks())

  it('asks the AI nothing and removes the empty report', async () => {
    mocks.findUser.mockResolvedValueOnce({ aiConsentGranted: false })

    await expect(
      runGenerateAthleteProfile({ userId: 'user-1', reportId: 'report-1', source: 'AUTOMATIC' })
    ).resolves.toMatchObject({ skipped: true })

    expect(mocks.generate).not.toHaveBeenCalled()
    expect(mocks.reportDelete).toHaveBeenCalledWith({
      where: { id: 'report-1', userId: 'user-1', status: { in: ['QUEUED', 'PROCESSING'] } }
    })
  })
})

describe('athlete profile deleted while it was generated', () => {
  it('gives back the allowance and says that nothing was saved', async () => {
    const { prisma } = await import('../../../server/utils/db')
    mocks.reportUpdate.mockReset()
    mocks.generate.mockReset().mockResolvedValue({ athlete_scores: {} })
    mocks.usages = [
      { id: 'usage-1', userId: 'user-1', operation: 'athlete_profile_generation', counted: true }
    ]
    vi.mocked(prisma.report.findUnique).mockResolvedValueOnce(null)

    await expect(run()).resolves.toMatchObject({ skipped: true, reason: 'REPORT_DELETED' })

    expect(mocks.usages[0].counted).toBe(false)
    expect(statuses()).toEqual(['PROCESSING'])
    mocks.usages = []
  })
})

describe('athlete profiles finishing out of order', () => {
  it('writes the scores only over those of an earlier request', async () => {
    mocks.userUpdate.mockReset()
    mocks.generate.mockReset().mockResolvedValue({ athlete_scores: { current_fitness: 7 } })

    await run()

    const requestedAt = new Date('2026-03-10T08:00:00Z')
    expect(mocks.userUpdate).toHaveBeenCalledWith({
      where: {
        id: 'user-1',
        OR: [{ profileLastUpdated: null }, { profileLastUpdated: { lte: requestedAt } }]
      },
      data: expect.objectContaining({ currentFitnessScore: 7, profileLastUpdated: requestedAt })
    })
  })
})

describe('what the athlete profile is based on (CW-1413)', () => {
  beforeEach(() => {
    mocks.userUpdate.mockReset()
    mocks.generate.mockReset().mockResolvedValue({
      athlete_scores: { nutrition_compliance: 6, nutrition_compliance_explanation: 'Fine' }
    })
  })

  const saved = () => mocks.userUpdate.mock.calls[0]![0].data
  const loggedDay = (day: number) => ({
    date: new Date(Date.UTC(2026, 2, day)),
    calories: 2100,
    protein: 120,
    carbs: 250,
    fat: 70,
    caloriesGoal: 2500
  })
  // A planned day: goals, but nothing logged.
  const plannedDay = { date: new Date('2026-03-09'), calories: 0, protein: 0, caloriesGoal: 2500 }

  it('asks for and saves no nutrition score without enough logged days', async () => {
    vi.mocked(nutritionRepository.getForUser).mockResolvedValueOnce([
      loggedDay(8),
      loggedDay(7),
      plannedDay
    ] as any)

    await run()

    const [prompt, schema] = mocks.generate.mock.calls[0]!
    expect(prompt).toContain('Not enough logged food')
    expect(JSON.stringify(schema)).not.toContain('nutrition')
    expect(schema.properties.athlete_scores.required).toContain('training_consistency')
    expect(saved()).toMatchObject({
      nutritionComplianceScore: null,
      nutritionComplianceExplanation: null
    })
  })

  describe('recovery', () => {
    beforeEach(() => {
      mocks.generate.mockResolvedValue({
        athlete_scores: { recovery_capacity: 4, recovery_capacity_explanation: 'Made up' }
      })
    })

    it('asks for and saves no score without wellness data or check-ins', async () => {
      vi.mocked(wellnessRepository.getForUser).mockResolvedValueOnce([
        { recoveryScore: null, hrv: null, sleepHours: 0, sleepSecs: 0 }
      ] as any)

      await run()

      const [prompt, schema] = mocks.generate.mock.calls[0]!
      expect(prompt).toContain('Do not assess or score recovery')
      expect(prompt).not.toContain('Recovery Capacity')
      expect(JSON.stringify(schema)).not.toContain('recovery_')
      expect(schema.properties.athlete_scores.required).toContain('training_consistency')
      expect(saved()).toMatchObject({
        recoveryCapacityScore: null,
        recoveryCapacityExplanation: null,
        recoveryCapacityExplanationJson: Prisma.DbNull
      })
    })

    it.each([
      ['a slept night', [{ sleepHours: 7 }], ''],
      ['a check-in', [], '[2026-03-10] Legs feel heavy']
    ])('scores it from %s', async (_name, wellness, checkins) => {
      vi.mocked(wellnessRepository.getForUser).mockResolvedValueOnce(wellness as any)
      vi.mocked(getCheckinHistoryContext).mockResolvedValueOnce(checkins)

      await run()

      const schema = mocks.generate.mock.calls[0]![1]
      expect(schema.properties.athlete_scores.required).toContain('recovery_capacity')
      expect(schema.properties).toHaveProperty('recovery_profile')
      expect(saved()).toMatchObject({ recoveryCapacityScore: 4 })
    })
  })

  it('scores nutrition from the logged days', async () => {
    vi.mocked(nutritionRepository.getForUser).mockResolvedValueOnce([
      loggedDay(8),
      loggedDay(7),
      loggedDay(6),
      plannedDay
    ] as any)

    await run()

    const [prompt, schema] = mocks.generate.mock.calls[0]!
    expect(prompt).toContain('2026-03-08: 2100/2500 kcal, protein 120 g')
    expect(prompt).not.toContain('2026-03-09:')
    expect(schema.properties.athlete_scores.required).toContain('nutrition_compliance')
    expect(saved()).toMatchObject({ nutritionComplianceScore: 6 })
  })

  it('produces the same prompt without transferring provider telemetry and edit histories', async () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({
      date: new Date(Date.UTC(2026, 0, i + 1)),
      recoveryScore: i,
      hrv: 20 + i,
      hrvSdnn: 30 + i,
      sleepHours: i % 2 ? 7 : null,
      sleepSecs: 22800,
      aiAnalysisJson: { status: 'good', executive_summary: 'Recovered' },
      rawJson: { samples: Array(1440).fill(100) },
      history: [{ changes: { sleepHours: 7 } }]
    }))
    const read = vi.mocked(wellnessRepository.getForUser)
    read.mockResolvedValueOnce(rows as any)
    await run()
    const original = mocks.generate.mock.calls[0]![0]
    let bytes = 0
    read.mockImplementationOnce(async (_, options) => {
      const result = rows.map((row) =>
        Object.fromEntries(
          Object.entries(row).filter(([key]) => !options?.select || (options.select as any)[key])
        )
      )
      bytes = JSON.stringify(result).length
      return result as any
    })
    await run()
    expect(mocks.generate.mock.calls[1]![0]).toBe(original)
    expect(bytes).toBeLessThan(JSON.stringify(rows).length / 10)
  })

  it('does not read the zeros of days with calories alone as macros', async () => {
    const zeros = { protein: 0, carbs: 0, fat: 0 }
    vi.mocked(nutritionRepository.getForUser).mockResolvedValueOnce(
      [8, 7, 6].map((day) => ({ ...loggedDay(day), ...zeros })) as any
    )

    await run()

    expect(mocks.generate.mock.calls[0]![0]).toMatch(/2026-03-08: 2100\/2500 kcal, protein N\/A/)
  })

  it('keeps withdrawn nights out of the profile sleep figures', async () => {
    vi.mocked(wellnessRepository.getForUser).mockResolvedValueOnce([
      { sleepHours: 0, sleepSecs: 0 },
      { sleepHours: 0, sleepSecs: 27000 }
    ] as any)
    await run()
    expect(mocks.generate.mock.calls[0]![0]).toContain('Recent sleep: N/A, 7.5h')
  })

  it('averages only measured recovery scores', async () => {
    vi.mocked(wellnessRepository.getForUser).mockResolvedValueOnce([
      { recoveryScore: 90 },
      { recoveryScore: null },
      { recoveryScore: null }
    ] as any)

    await run()

    expect(mocks.generate.mock.calls[0]![0]).toContain('Average Recovery: 90% (1 day with a score)')
  })

  it('takes only the weekly plan that holds today', async () => {
    const { prisma } = await import('../../../server/utils/db')
    vi.useFakeTimers({ now: new Date('2026-12-26T12:00:00Z'), toFake: ['Date'] })
    vi.mocked(prisma.weeklyTrainingPlan.findFirst).mockClear()

    await run().finally(() => vi.useRealTimers())

    const today = new Date('2026-12-26T00:00:00Z')
    expect(vi.mocked(prisma.weeklyTrainingPlan.findFirst).mock.calls[0]![0]!.where).toMatchObject({
      weekStartDate: { lte: today },
      weekEndDate: { gte: today }
    })
  })

  it('covers 30 days with today included', async () => {
    vi.useFakeTimers({ now: new Date('2026-03-31T12:00:00Z'), toFake: ['Date'] })
    vi.mocked(generateTrainingContext).mockClear()

    await run().finally(() => vi.useRealTimers())

    expect(vi.mocked(generateTrainingContext).mock.calls[0]![1]).toEqual(
      new Date('2026-03-02T00:00:00Z')
    )
  })
})

describe('athlete profile without the data for a score', () => {
  beforeEach(() => {
    mocks.userUpdate.mockReset()
    mocks.generate.mockReset().mockResolvedValue({ athlete_scores: { current_fitness: 4 } })
  })

  const workout = { id: 'w1', date: new Date(), type: 'Run', durationSec: 3600 }

  it('asks for no HR/power alignment and stores none', async () => {
    vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce([workout] as any)

    await run()

    const [prompt, schema] = mocks.generate.mock.calls[0]!
    expect(prompt).not.toContain('HR/Power Alignment')
    expect(JSON.stringify(schema)).not.toContain('hr_power_alignment')
    expect(mocks.userUpdate.mock.calls[0]![0].data).toMatchObject({
      hrPowerAlignmentScore: null,
      hrPowerAlignmentExplanation: null
    })
  })

  it('does not ask for recovery patterns without recovery data', async () => {
    await run()
    expect(mocks.generate.mock.calls[0]![0]).not.toContain('Recovery patterns')
  })

  it('asks for it when a workout recorded both', async () => {
    vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce([
      { ...workout, type: 'Ride', averageHr: 140, averageWatts: 200 }
    ] as any)

    await run()

    const [prompt, schema] = mocks.generate.mock.calls[0]!
    expect(prompt).toContain('HR/Power Alignment')
    expect(schema.properties.athlete_scores.required).toContain('hr_power_alignment')
  })

  it('clears the explanation that the new profile leaves out', async () => {
    await run()

    expect(mocks.userUpdate.mock.calls[0]![0].data).toMatchObject({
      currentFitnessExplanation: null,
      currentFitnessExplanationJson: Prisma.DbNull,
      recoveryCapacityExplanationJson: Prisma.DbNull,
      trainingConsistencyExplanationJson: Prisma.DbNull
    })
  })
})
