import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  runGenerateDailyCheckin,
  getCheckinHistoryContext,
  triggerDailyCheckinIfNeeded
} from '../../../../../server/utils/services/checkin-service'
import { dailyCheckinRepository } from '../../../../../server/utils/repositories/dailyCheckinRepository'
import { hasTaskHandler, getTaskHandler } from '../../../../../server/utils/task-registry'
import { prisma } from '../../../../../server/utils/db'
import * as dispatcher from '../../../../../server/utils/task-dispatcher'

const releaseUsage = vi.hoisted(() => vi.fn())
vi.mock('../../../../../server/utils/quotas/run-usage', () => ({ releaseRunUsage: releaseUsage }))
vi.mock('../../../../../server/utils/quotas/engine', () => ({ checkQuota: vi.fn() }))
vi.mock('../../../../../server/utils/repositories/dailyCheckinRepository', () => ({
  dailyCheckinRepository: {
    getByDate: vi.fn(),
    getHistory: vi.fn().mockResolvedValue([]),
    findById: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    claimRegeneration: vi.fn(),
    updateIfStatus: vi.fn().mockResolvedValue(true)
  }
}))

vi.mock('../../../../../server/utils/repositories/auditLogRepository', () => ({
  auditLogRepository: {
    log: vi.fn().mockResolvedValue({})
  }
}))

vi.mock('../../../../../server/utils/date', async (original) => ({
  ...(await original<typeof import('../../../../../server/utils/date')>()),
  getUserTimezone: vi.fn().mockResolvedValue('UTC'),
  getUserLocalDate: vi.fn().mockReturnValue(new Date('2026-03-15T00:00:00Z')),
  formatDateUTC: vi.fn((date) =>
    date instanceof Date ? date.toISOString().split('T')[0] : '2026-03-15'
  ),
  formatUserDate: vi.fn(() => '2026-03-15'),
  calculateAge: vi.fn().mockReturnValue(30),
  getEndOfDayUTC: vi.fn().mockReturnValue(new Date('2026-03-15T23:59:59.999Z'))
}))

vi.mock('../../../../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn().mockResolvedValue({ id: 'task_123' })
}))

vi.mock('../../../../../server/utils/services/bodyMetricResolver', () => ({
  bodyMetricResolver: { resolveEffectiveWeight: async () => ({ value: 71.5 }) }
}))

describe('Daily Check-in Service', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('registers generate-daily-checkin task handler automatically', () => {
    expect(hasTaskHandler('generate-daily-checkin')).toBe(true)
    expect(getTaskHandler('generate-daily-checkin')).toBe(runGenerateDailyCheckin)
  })

  it('returns false when check-in already exists for today in triggerDailyCheckinIfNeeded', async () => {
    vi.mocked(dailyCheckinRepository.getByDate).mockResolvedValueOnce({ id: 'c1' } as any)

    const result = await triggerDailyCheckinIfNeeded('u123')

    expect(result).toEqual({ triggered: false, reason: 'Daily check-in already exists for today' })
    expect(dispatcher.dispatchTask).not.toHaveBeenCalled()
  })

  it('dispatches generate-daily-checkin task when check-in is missing in triggerDailyCheckinIfNeeded', async () => {
    vi.mocked(dailyCheckinRepository.getByDate).mockResolvedValueOnce(null)

    const result = await triggerDailyCheckinIfNeeded('u123')

    expect(result).toEqual({ triggered: true })
    expect(dispatcher.dispatchTask).toHaveBeenCalledWith(
      'generate-daily-checkin',
      expect.objectContaining({ userId: 'u123', source: 'auto' }),
      expect.objectContaining({ concurrencyKey: 'u123' })
    )
  })

  it('starts and generates no automatic check-in after the AI permission was withdrawn', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ aiConsentGranted: false } as any)

    await expect(triggerDailyCheckinIfNeeded('u123')).resolves.toMatchObject({ triggered: false })
    expect(dispatcher.dispatchTask).not.toHaveBeenCalled()

    await expect(
      runGenerateDailyCheckin({ userId: 'u123', source: 'auto' } as any)
    ).resolves.toMatchObject({ skipped: true })
    expect(dailyCheckinRepository.create).not.toHaveBeenCalled()
  })

  it('formats past check-in history context properly', async () => {
    vi.mocked(dailyCheckinRepository.getHistory).mockResolvedValueOnce([
      {
        date: new Date('2026-03-14T00:00:00Z'),
        userNotes: 'Feeling fresh today',
        questions: [{ text: 'Any muscle soreness?', answer: 'No' }]
      }
    ] as any)

    const historyStr = await getCheckinHistoryContext(
      'u123',
      new Date('2026-03-08T00:00:00Z'),
      new Date('2026-03-14T00:00:00Z'),
      'UTC'
    )

    expect(historyStr).toContain('[2026-03-14]')
    expect(historyStr).toContain('* Q: "Any muscle soreness?"')
    expect(historyStr).toContain('A: No')
    expect(historyStr).toContain('User Notes: "Feeling fresh today"')
  })
})

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    plannedWorkout: { findFirst: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
    user: { findUnique: vi.fn() },
    report: { findFirst: vi.fn() },
    goal: { findMany: vi.fn().mockResolvedValue([]) },
    trainingPlan: { findFirst: vi.fn() },
    event: { findMany: vi.fn().mockResolvedValue([]) },
    calendarNote: { findMany: vi.fn().mockResolvedValue([]) },
    athleteJourneyEvent: { findMany: vi.fn().mockResolvedValue([]) },
    workoutStreamV2: { findMany: vi.fn().mockResolvedValue([]) },
    workoutStream: { findMany: vi.fn().mockResolvedValue([]) }
  }
}))
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: vi.fn().mockResolvedValue([]) }
}))
vi.mock('../../../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: { getByDate: vi.fn() }
}))
vi.mock('../../../../../server/utils/services/bodyMetricResolver', () => ({
  bodyMetricResolver: { resolveEffectiveWeight: async () => ({ value: 71.5 }) }
}))
vi.mock('../../../../../server/utils/ai-user-settings', () => ({
  getUserAiSettings: vi.fn().mockResolvedValue({})
}))
vi.mock('../../../../../server/utils/training-stress', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/training-stress')>()),
  getCurrentFitnessSummary: vi.fn().mockResolvedValue({ ctl: 0, atl: 0 }),
  calculateProjectedPMC: vi.fn().mockReturnValue([])
}))
vi.mock('../../../../../server/utils/gemini', () => ({
  generateStructuredAnalysis: vi
    .fn()
    .mockResolvedValue({ questions: [{ id: 'q1', text: 'Rested?' }] }),
  buildWorkoutSummary: vi.fn()
}))

describe('check-in stream context', () => {
  it('does not fetch unused workout streams when generating daily check-in', async () => {
    vi.clearAllMocks()
    const { prisma } = await import('../../../../../server/utils/db')
    const { workoutRepository } =
      await import('../../../../../server/utils/repositories/workoutRepository')
    const { getUserAiSettings } = await import('../../../../../server/utils/ai-user-settings')
    const { getCurrentFitnessSummary, calculateProjectedPMC } =
      await import('../../../../../server/utils/training-stress')
    vi.mocked(getUserAiSettings).mockResolvedValue({} as any)
    vi.mocked(getCurrentFitnessSummary).mockResolvedValue({ ctl: 0, atl: 0 } as any)
    vi.mocked(calculateProjectedPMC).mockReturnValue([])
    for (const model of ['goal', 'event', 'calendarNote', 'athleteJourneyEvent'] as const) {
      vi.mocked(prisma[model].findMany).mockResolvedValue([])
    }
    vi.mocked(prisma.plannedWorkout.findMany).mockImplementation((async ({ where }: any) =>
      where.completed === true
        ? [{ title: 'Hill repeats' }]
        : where.date instanceof Date
          ? [{ title: 'Easy swim' }, { title: 'Core' }]
          : []) as any)
    vi.mocked(dailyCheckinRepository.getHistory).mockResolvedValue([])
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([
      { id: 'ride', date: new Date() }
    ] as any)
    const { generateStructuredAnalysis } = await import('../../../../../server/utils/gemini')
    vi.mocked(generateStructuredAnalysis).mockResolvedValue({
      questions: [{ id: 'q1', text: 'Rested?' }]
    } as any)
    vi.mocked(dailyCheckinRepository.updateIfStatus).mockResolvedValue(true)

    const result = await runGenerateDailyCheckin({
      userId: 'user',
      checkinId: 'checkin',
      source: 'auto',
      date: new Date('2026-03-15')
    })

    expect(result.success).toBe(true)
    expect(vi.mocked(generateStructuredAnalysis).mock.calls[0]![0]).toContain('- Weight: 71.5')
    const prompt = vi.mocked(generateStructuredAnalysis).mock.calls[0]![0]
    expect(prompt).toContain('- Title: Easy swim')
    expect(prompt).toContain('There are 2 planned workouts')
    expect(prompt).toContain('COMPLETED TODAY (marked done without a recording): Hill repeats')
    // The current values cover the 15th, so the projection starts on the next day.
    const [from, to] = vi.mocked(calculateProjectedPMC).mock.calls[0]!
    expect([from, to]).toEqual([new Date('2026-03-16'), new Date('2026-03-22')])
    // Sessions that are done or skipped no longer count towards the projected load.
    const planned = vi.mocked(prisma.plannedWorkout.findMany).mock.calls.map(([arg]) => arg!.where)
    const [markedDone, ...open] = planned
    expect(markedDone).toMatchObject({ completed: true, completionStatus: { not: 'SKIPPED' } })
    expect(open).toHaveLength(2)
    for (const where of open) {
      expect(where).toMatchObject({
        completed: { not: true },
        completionStatus: { not: 'SKIPPED' }
      })
    }
    expect(getCurrentFitnessSummary).toHaveBeenCalledOnce()
    expect(workoutRepository.getForUser).toHaveBeenCalledWith(
      'user',
      expect.objectContaining({
        limit: 5,
        select: {
          date: true,
          title: true,
          type: true,
          tss: true,
          trainingLoad: true,
          hrLoad: true,
          source: true,
          manuallyEditedFields: true,
          tssEstimate: true,
          trimp: true
        }
      })
    )
    expect(prisma.workoutStreamV2.findMany).not.toHaveBeenCalled()
    expect(prisma.workoutStream.findMany).not.toHaveBeenCalled()
  })
})

describe('a second generation request for the same day', () => {
  it('skips a regeneration when an athlete saved after it was queued', async () => {
    vi.clearAllMocks()
    vi.mocked(dailyCheckinRepository.claimRegeneration).mockResolvedValueOnce(null)
    const expectedUpdatedAt = '2026-03-15T10:00:00.000Z'
    const result = runGenerateDailyCheckin({
      userId: 'u123',
      date: '2026-03-15',
      checkinId: 'c1',
      force: true,
      expectedUpdatedAt
    })
    await expect(result).resolves.toMatchObject({ skipped: true, reason: 'SUPERSEDED' })
    expect(dailyCheckinRepository.claimRegeneration).toHaveBeenCalledWith(
      'c1',
      new Date(expectedUpdatedAt)
    )
    expect(dailyCheckinRepository.updateIfStatus).not.toHaveBeenCalled()
  })

  it('leaves a completed check-in and its answers alone', async () => {
    vi.clearAllMocks()
    vi.mocked(dailyCheckinRepository.getByDate).mockResolvedValue({
      id: 'c1',
      status: 'COMPLETED',
      updatedAt: new Date()
    } as any)

    const result = await runGenerateDailyCheckin({ userId: 'u123', date: '2026-03-15' })

    expect(result).toMatchObject({ skipped: true, reason: 'ALREADY_GENERATED' })
    expect(dailyCheckinRepository.update).not.toHaveBeenCalled()
  })

  it('leaves a slow first job alone for as long as it may run', async () => {
    vi.clearAllMocks()
    vi.mocked(dailyCheckinRepository.getByDate).mockResolvedValue({
      id: 'c1',
      status: 'PROCESSING',
      updatedAt: new Date(Date.now() - 4 * 60_000)
    } as any)
    const result = await runGenerateDailyCheckin({ userId: 'u123', date: '2026-03-15' })
    expect(result).toMatchObject({ skipped: true, reason: 'ALREADY_GENERATED' })
  })
})

describe('logged symptoms in the check-in prompt', () => {
  it.each([
    ['yesterday', '2026-03-14', false],
    ['today', '2026-03-15', true]
  ])('counts a note of %s without an end as active: %s, %s', async (_day, start, isActive) => {
    vi.clearAllMocks()
    const { prisma } = await import('../../../../../server/utils/db')
    const { getUserTimezone } = await import('../../../../../server/utils/date')
    const { generateStructuredAnalysis } = await import('../../../../../server/utils/gemini')
    const { getCurrentFitnessSummary, calculateProjectedPMC } =
      await import('../../../../../server/utils/training-stress')
    vi.mocked(getUserTimezone).mockResolvedValue('UTC')
    vi.mocked(getCurrentFitnessSummary).mockResolvedValue({ ctl: 0, atl: 0 } as any)
    vi.mocked(calculateProjectedPMC).mockReturnValue([])
    for (const model of ['goal', 'event', 'athleteJourneyEvent'] as const) {
      vi.mocked(prisma[model].findMany).mockResolvedValue([])
    }
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(dailyCheckinRepository.getHistory).mockResolvedValue([])
    vi.mocked(generateStructuredAnalysis).mockResolvedValue({
      questions: [{ id: 'q1', text: 'Rested?' }]
    } as any)
    vi.mocked(dailyCheckinRepository.updateIfStatus).mockResolvedValue(true)
    vi.mocked(prisma.calendarNote.findMany).mockResolvedValue([
      {
        title: 'Caught a cold',
        category: 'SICK',
        startDate: new Date(start),
        endDate: null,
        source: 'intervals',
        rawJson: {}
      }
    ] as any)

    await runGenerateDailyCheckin({
      userId: 'user',
      checkinId: 'checkin',
      source: 'auto',
      date: new Date('2026-03-15')
    })

    const prompt = vi.mocked(generateStructuredAnalysis).mock.calls[0]![0] as string
    expect(prompt.includes('Caught a cold')).toBe(isActive)
  })

  it("shows the severity out of ten on the athlete's day", async () => {
    vi.clearAllMocks()
    const { prisma } = await import('../../../../../server/utils/db')
    const { formatUserDate } = await import('../../../../../server/utils/date')
    const { generateStructuredAnalysis } = await import('../../../../../server/utils/gemini')
    const { getCurrentFitnessSummary, calculateProjectedPMC } =
      await import('../../../../../server/utils/training-stress')
    // No history yet: the zeros are placeholders
    vi.mocked(getCurrentFitnessSummary).mockResolvedValue({ ctl: 0, atl: 0, day: null } as any)
    vi.mocked(calculateProjectedPMC).mockReturnValue([{ ctl: 0, atl: 0, tsb: 0 }] as any)
    vi.mocked(formatUserDate).mockReturnValue('2026-03-14')
    const { getUserTimezone } = await import('../../../../../server/utils/date')
    vi.mocked(getUserTimezone).mockResolvedValue('UTC')
    for (const model of ['goal', 'event', 'calendarNote'] as const) {
      vi.mocked(prisma[model].findMany).mockResolvedValue([])
    }
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    const timestamp = new Date('2026-03-15T03:30:00Z')
    vi.mocked(prisma.athleteJourneyEvent.findMany).mockResolvedValue([
      { timestamp, category: 'FATIGUE', eventType: 'SYMPTOM', severity: 8 }
    ] as any)
    vi.mocked(dailyCheckinRepository.getHistory).mockResolvedValue([])
    vi.mocked(generateStructuredAnalysis).mockResolvedValue({
      questions: [{ id: 'q1', text: 'Rested?' }]
    } as any)
    vi.mocked(dailyCheckinRepository.updateIfStatus).mockResolvedValue(true)

    await runGenerateDailyCheckin({
      userId: 'user',
      checkinId: 'checkin',
      source: 'auto',
      date: new Date('2026-03-15')
    })

    expect(formatUserDate).toHaveBeenCalledWith(timestamp, 'UTC', 'yyyy-MM-dd')
    expect(vi.mocked(generateStructuredAnalysis).mock.calls[0]![0]).toContain(
      '[2026-03-14] [FATIGUE] SYMPTOM (Severity: 8/10)'
    )
    expect(vi.mocked(generateStructuredAnalysis).mock.calls[0]![0]).not.toContain(
      'PROJECTED FITNESS'
    )
  })
})

describe('days in the check-in prompt', () => {
  it('reads the history by calendar day and dates workouts on the athlete day', async () => {
    vi.clearAllMocks()
    const { prisma } = await import('../../../../../server/utils/db')
    const { formatUserDate, getUserTimezone } = await import('../../../../../server/utils/date')
    const { workoutRepository } =
      await import('../../../../../server/utils/repositories/workoutRepository')
    const { wellnessRepository } =
      await import('../../../../../server/utils/repositories/wellnessRepository')
    const { generateStructuredAnalysis } = await import('../../../../../server/utils/gemini')
    const { getCurrentFitnessSummary, calculateProjectedPMC } =
      await import('../../../../../server/utils/training-stress')
    vi.mocked(getUserTimezone).mockResolvedValue('America/Los_Angeles')
    vi.mocked(getCurrentFitnessSummary).mockResolvedValue({ ctl: 0, atl: 0 } as any)
    vi.mocked(calculateProjectedPMC).mockReturnValue([])
    for (const model of ['goal', 'event', 'calendarNote', 'athleteJourneyEvent'] as const) {
      vi.mocked(prisma[model].findMany).mockResolvedValue([])
    }
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(dailyCheckinRepository.getHistory).mockResolvedValue([])
    const date = new Date('2026-03-15T04:30:00Z')
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([
      { id: 'ride', title: 'Recovery spin', date, tss: 0 }
    ] as any)
    vi.mocked(wellnessRepository.getByDate).mockResolvedValue({
      readiness: 0,
      sleepSecs: 27000
    } as any)
    vi.mocked(formatUserDate).mockReturnValue('2026-03-14')
    vi.mocked(generateStructuredAnalysis).mockResolvedValue({
      questions: [{ id: 'q1', text: 'Rested?' }]
    } as any)
    vi.mocked(dailyCheckinRepository.updateIfStatus).mockResolvedValue(true)

    await runGenerateDailyCheckin({
      userId: 'user',
      checkinId: 'checkin',
      source: 'auto',
      date: new Date('2026-03-15T00:00:00Z')
    })

    expect(dailyCheckinRepository.getHistory).toHaveBeenCalledWith(
      'user',
      new Date('2026-03-08T00:00:00Z'),
      new Date('2026-03-14T00:00:00Z')
    )
    expect(prisma.plannedWorkout.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          date: { gt: new Date('2026-03-15T00:00:00Z'), lte: new Date('2026-03-22T00:00:00Z') }
        })
      })
    )
    expect(formatUserDate).toHaveBeenCalledWith(date, 'America/Los_Angeles', 'yyyy-MM-dd')
    const prompt = vi.mocked(generateStructuredAnalysis).mock.calls[0]![0] as string
    expect(prompt).toContain('- 2026-03-14: Recovery spin (0 TSS)')
    expect(workoutRepository.getForUser).toHaveBeenCalledWith(
      'user',
      expect.objectContaining({
        startDate: new Date('2026-03-02T08:00:00Z'),
        endDate: new Date('2026-03-16T06:59:59.999Z')
      })
    )
    expect(prompt).toContain('Sleep Duration: 7.5 hours')
    expect(prompt).toContain('- Readiness Score: 0/10')
    // The weight the athlete has now, not the one in the profile
    expect(prompt).toContain('- Weight: 71.5')
  })
})

it('fails a check-in that came back without questions, so that it can be asked for again', async () => {
  const { generateStructuredAnalysis } = await import('../../../../../server/utils/gemini')
  vi.mocked(dailyCheckinRepository.updateIfStatus).mockClear()
  vi.mocked(generateStructuredAnalysis).mockResolvedValueOnce({ questions: [] } as any)

  await expect(
    runGenerateDailyCheckin({
      userId: 'user',
      checkinId: 'checkin',
      source: 'auto',
      date: new Date('2026-03-15')
    })
  ).rejects.toThrow('without questions')
  expect(vi.mocked(dailyCheckinRepository.updateIfStatus).mock.calls.map((c) => c[2])).toEqual([
    { status: 'FAILED' }
  ])
})

describe('the allowance of a requested check-in', () => {
  const run = async (questions: unknown[], source: 'user' | 'auto' = 'user', saved = true) => {
    const { generateStructuredAnalysis } = await import('../../../../../server/utils/gemini')
    releaseUsage.mockClear()
    vi.mocked(dailyCheckinRepository.update).mockResolvedValue({ questions: [] } as any)
    vi.mocked(dailyCheckinRepository.updateIfStatus).mockResolvedValue(saved)
    vi.mocked(generateStructuredAnalysis).mockImplementationOnce((async (
      _prompt: string,
      _schema: unknown,
      _model: string,
      tracking: any
    ) => {
      tracking.onUsageLogged('usage-1')
      return { openingRemark: 'Hi', questions }
    }) as any)
    return runGenerateDailyCheckin({
      userId: 'user',
      checkinId: 'checkin',
      source,
      date: new Date('2026-03-15')
    })
  }
  const released = { userId: 'user', operation: 'daily_checkin', usageId: 'usage-1' }

  it.each([[[]], [[{ id: 'q1', text: ' ', reasoning: '' }]]])(
    'is given back when the answer has no usable question: %j',
    async (questions) => {
      await expect(run(questions)).rejects.toThrow('without questions')
      expect(releaseUsage).toHaveBeenCalledExactlyOnceWith(released)
    }
  )

  it('is given back when the result is dropped', async () => {
    await expect(run([{ id: 'q1', text: 'Rested?' }], 'user', false)).resolves.toMatchObject({
      skipped: true
    })
    expect(releaseUsage).toHaveBeenCalledExactlyOnceWith(released)
  })

  it('is kept by a saved check-in, which leaves out blank questions', async () => {
    const usable = { id: 'q1', text: 'Rested?' }
    await expect(run([usable, { id: 'q2', text: '' }])).resolves.toMatchObject({
      questions: [{ ...usable, id: expect.stringMatching(/^q1-[0-9a-f]{8}$/) }]
    })
    expect(releaseUsage).not.toHaveBeenCalled()
  })

  it('is not touched by an automatic one', async () => {
    await expect(run([], 'auto')).rejects.toThrow('without questions')
    expect(releaseUsage).not.toHaveBeenCalled()
  })
})

describe('a check-in generation that gives up', () => {
  const answered = [{ id: 'q1', text: 'Sick?', answer: 'YES' }]
  const run = () =>
    runGenerateDailyCheckin({
      userId: 'user',
      checkinId: 'checkin',
      source: 'auto',
      date: new Date('2026-03-15')
    })

  it('leaves earlier answered questions completed, so that advice still reads them', async () => {
    const { generateStructuredAnalysis } = await import('../../../../../server/utils/gemini')
    vi.mocked(dailyCheckinRepository.update).mockResolvedValue({ questions: answered } as any)
    vi.mocked(dailyCheckinRepository.updateIfStatus).mockReset().mockResolvedValue(true)
    vi.mocked(generateStructuredAnalysis).mockRejectedValueOnce(new Error('AI unavailable'))

    await expect(run()).rejects.toThrow('AI unavailable')
    expect(dailyCheckinRepository.updateIfStatus).toHaveBeenLastCalledWith(
      'checkin',
      expect.any(Array),
      { status: 'COMPLETED' },
      answered
    )
  })

  it('gives each question its own id, whatever the model sent', async () => {
    const { generateStructuredAnalysis } = await import('../../../../../server/utils/gemini')
    vi.mocked(dailyCheckinRepository.update).mockResolvedValue({ questions: [] } as any)
    vi.mocked(dailyCheckinRepository.updateIfStatus).mockReset().mockResolvedValue(true)
    vi.mocked(generateStructuredAnalysis).mockResolvedValueOnce({
      openingRemark: 'Hi',
      questions: [{ id: 'q1', text: 'Rested?' }, { id: 'q1', text: 'Sore?' }, { text: 'Sick?' }]
    } as any)

    const result: any = await run()
    const ids = result.questions.map((q: any) => q.id)
    expect(ids.map((id: string) => id.split('-')[0])).toEqual(['q1', 'q2', 'q3'])
    // Another generation gets other ids, so that an answer cannot pass to its question
    const next: any = await run()
    expect(next.questions.map((q: any) => q.id)).not.toContain(ids[0])
  })
})
