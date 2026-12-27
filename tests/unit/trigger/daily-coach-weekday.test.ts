import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../server/utils/db'
import { dispatchTask } from '../../../server/utils/task-dispatcher'
import { wellnessRepository } from '../../../server/utils/repositories/wellnessRepository'
import { generateTrainingContext } from '../../../server/utils/training-metrics'
import { dailyCoachTask } from '../../../trigger/daily-coach'
import { recommendTodayActivityTask } from '../../../trigger/recommend-today-activity'

const {
  activityRecommendationUpdate,
  activityRecommendationCreate,
  activityRecommendationFindById,
  generateStructuredAnalysis
} = vi.hoisted(() => ({
  activityRecommendationUpdate: vi.fn(),
  activityRecommendationCreate: vi.fn(),
  activityRecommendationFindById: vi.fn(),
  generateStructuredAnalysis: vi.fn()
}))

vi.mock('../../../trigger/init', () => ({}))

vi.mock('../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    emailPreference: { findUnique: vi.fn() },
    plannedWorkout: { findMany: vi.fn(), findFirst: vi.fn() },
    report: { findFirst: vi.fn(), create: vi.fn() },
    goal: { findMany: vi.fn() },
    weeklyTrainingPlan: { findFirst: vi.fn() },
    event: { findMany: vi.fn() },
    userNutritionSettings: { findUnique: vi.fn() },
    activityRecommendation: { update: vi.fn() }
  }
}))

vi.mock('../../../server/utils/repositories/activityRecommendationRepository', () => ({
  activityRecommendationRepository: {
    update: activityRecommendationUpdate,
    create: activityRecommendationCreate,
    findById: activityRecommendationFindById
  }
}))

vi.mock('../../../server/utils/quotas/engine', () => ({
  checkQuota: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('../../../server/utils/ai-user-settings', () => ({
  getUserAiSettings: vi.fn().mockResolvedValue({
    aiPersona: 'Supportive',
    name: 'Alex Example',
    aiModelPreference: 'gemini-2.0-flash-exp'
  })
}))

vi.mock('../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: vi.fn().mockResolvedValue([]) }
}))

vi.mock('../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: {
    getByDate: vi.fn().mockResolvedValue(null),
    getForUser: vi.fn().mockResolvedValue([])
  }
}))

vi.mock('../../../server/utils/repositories/recommendationRepository', () => ({
  recommendationRepository: { list: vi.fn().mockResolvedValue([]) }
}))

vi.mock('../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getByUserId: vi.fn().mockResolvedValue([]) }
}))

vi.mock('../../../server/utils/repositories/availabilityRepository', () => ({
  availabilityRepository: {
    getForDay: vi.fn().mockResolvedValue(null),
    getFullSchedule: vi.fn().mockResolvedValue([]),
    formatForPrompt: vi.fn(() => '')
  }
}))

vi.mock('../../../server/utils/training-stress', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/training-stress')>()),
  calculateProjectedPMC: vi.fn(() => []),
  getCurrentFitnessSummary: vi.fn().mockResolvedValue({
    ctl: 50,
    atl: 40,
    tsb: 10,
    formStatus: { status: 'Fresh', description: 'Ready' },
    lastUpdated: new Date('2026-03-10T00:00:00.000Z')
  })
}))

vi.mock('../../../server/utils/services/wellness-analysis', () => ({
  analyzeWellness: vi.fn()
}))

vi.mock('../../../server/utils/services/checkin-service', () => ({
  getCheckinHistoryContext: vi.fn().mockResolvedValue('')
}))

vi.mock('../../../server/utils/services/metabolicService', () => ({
  metabolicService: { getMealTargetContext: vi.fn().mockResolvedValue(null) }
}))

vi.mock('../../../server/utils/services/bodyMetricResolver', () => ({
  bodyMetricResolver: {
    resolveEffectiveWeight: vi.fn().mockResolvedValue({ value: 70 })
  }
}))

vi.mock('../../../server/utils/services/wellnessEventService', () => ({
  getWellnessEventOverlaysForUser: vi.fn().mockResolvedValue([]),
  getActiveWellnessEventsForDate: vi.fn(() => []),
  formatWellnessEventsForPrompt: vi.fn(() => '')
}))

vi.mock('../../../server/utils/gemini', () => ({
  generateStructuredAnalysis,
  buildWorkoutSummary: vi.fn(() => '')
}))

vi.mock('@trigger.dev/sdk/v3', async () => {
  const actual = await vi.importActual('@trigger.dev/sdk/v3')
  return {
    ...actual,
    logger: {
      log: vi.fn(),
      warn: vi.fn(),
      error: vi.fn()
    },
    tasks: { trigger: vi.fn(), onFailure: vi.fn() },
    task: vi.fn().mockImplementation((config) => ({
      run: config.run,
      id: config.id
    }))
  }
})

vi.mock('../../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))
vi.mock('../../../server/utils/notifications', () => ({
  createUserNotification: vi.fn(async () => ({ id: 'notification-1' }))
}))
vi.mock('../../../server/utils/expo-push', () => ({ sendExpoPushToUser: vi.fn() }))
vi.mock('../../../server/utils/training-metrics', () => ({
  generateTrainingContext: vi.fn(),
  formatTrainingContextForPrompt: vi.fn(() => '')
}))

const runs = {
  'daily-coach': () =>
    (dailyCoachTask as any).run({ userId: 'user-1', source: 'AUTOMATIC' as const }),
  'recommend-today-activity': () =>
    (recommendTodayActivityTask as any).run({
      userId: 'user-1',
      date: new Date(),
      recommendationId: 'rec-1',
      source: 'AUTOMATIC'
    })
}

// 07:00 local on a Monday
const mondays = [
  ['America/Los_Angeles', '2026-11-09T15:00:00Z', 'Monday, Nov 9'],
  ['America/Los_Angeles', '2026-03-09T14:00:00Z', 'Monday, Mar 9'],
  ['UTC', '2026-11-09T07:00:00Z', 'Monday, Nov 9'],
  ['Pacific/Auckland', '2026-11-08T18:00:00Z', 'Monday, Nov 9']
]

describe.each(Object.entries(runs))('%s email weekday', (_name, run) => {
  async function emailAt(timezone: string, now: string) {
    vi.setSystemTime(new Date(now))
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      timezone,
      email: 'athlete@example.com',
      aiAutoAnalyzeReadiness: true
    } as any)
    await run()
    return vi.mocked(dispatchTask).mock.calls.find(([name]) => name === 'send-email')?.[1] as any
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.mocked(prisma.emailPreference.findUnique).mockResolvedValue({
      createdAt: new Date('2026-06-01T10:00:00Z'),
      consentUpdatedAt: new Date('2026-06-01T10:05:00Z'),
      dailyCoach: true,
      globalUnsubscribe: false,
      dailyCoachDays: ['MONDAY'],
      dailyCoachTime: '07:00'
    } as any)
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.goal.findMany).mockResolvedValue([])
    vi.mocked(prisma.event.findMany).mockResolvedValue([])
    vi.mocked(prisma.report.create).mockResolvedValue({ id: 'report-1' } as any)
    activityRecommendationUpdate.mockResolvedValue({ id: 'rec-1' })
    activityRecommendationFindById.mockResolvedValue({ id: 'rec-1' })
    generateStructuredAnalysis.mockResolvedValue({
      action: 'proceed',
      recommendation: 'proceed',
      confidence: 0.9,
      reason: 'Fresh',
      reasoning: 'Fresh'
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it.each(mondays)('emails on the selected Monday in %s at %s', async (timezone, now, date) => {
    expect((await emailAt(timezone, now))?.props.date).toBe(date)
  })

  it.each([
    [9, 'no'],
    [7, 'yes'],
    [93, 'no'],
    [73, 'yes']
  ] as const)(
    'reports Fitbit quality %i consistently in the recovery prompt',
    async (sleepQuality, flag) => {
      const { wellnessRepository } =
        await import('../../../server/utils/repositories/wellnessRepository')
      vi.mocked(wellnessRepository.getByDate).mockResolvedValue({
        lastSource: 'fitbit',
        sleepQuality,
        sleepHours: 8,
        date: new Date('2026-11-09')
      } as any)
      await emailAt('UTC', '2026-11-09T07:00:00Z')
      vi.mocked(wellnessRepository.getByDate).mockResolvedValue(null)
      expect(generateStructuredAnalysis.mock.calls[0]![0]).toContain(`poorSleep:${flag}`)
    }
  )

  it('includes seconds-only sleep in the daily briefing', async () => {
    vi.mocked(wellnessRepository.getByDate).mockResolvedValue({
      date: new Date('2026-11-09'),
      sleepSecs: 27000
    } as any)
    await emailAt('UTC', '2026-11-09T07:00:00Z')
    vi.mocked(wellnessRepository.getByDate).mockResolvedValue(null)
    expect(generateStructuredAnalysis.mock.calls[0]![0]).toContain('Sleep: 7.5 hours')
  })
  it('tells the AI the name of the athlete (CW-764)', async () => {
    await emailAt('UTC', '2026-11-09T07:00:00Z')

    expect(generateStructuredAnalysis.mock.calls[0]![0]).toContain('- Name: Alex Example\n')
  })

  it.each(mondays)('skips the Sunday before in %s at %s', async (timezone, monday) => {
    const sunday = new Date(Date.parse(monday) - 24 * 60 * 60 * 1000).toISOString()

    expect(await emailAt(timezone, sunday)).toBeUndefined()
  })

  if (_name === 'daily-coach') {
    it("adds up all of yesterday's sessions", async () => {
      const { workoutRepository } =
        await import('../../../server/utils/repositories/workoutRepository')
      vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce([
        { title: 'Morning ride', tss: 120, durationSec: 7200 },
        { title: 'Recovery spin', tss: 10, durationSec: 1800 },
        { title: 'Gym', tss: null, durationSec: 1800 }
      ] as any)

      await emailAt('UTC', '2026-11-09T07:00:00Z')

      const prompt = generateStructuredAnalysis.mock.calls[0]![0]
      expect(prompt).toContain('Morning ride - 120 TSS')
      expect(prompt).toContain('Recovery spin - 10 TSS')
      expect(prompt).toContain(
        "Yesterday's training load was 130 TSS plus an unknown load from 1 session(s)"
      )
      expect(vi.mocked(workoutRepository.getForUser).mock.calls[0]![1]!.limit).toBeUndefined()
    })

    it("compares with the 14 days before today and describes 30, by the athlete's day", async () => {
      // Monday 9 November, 07:00 in Auckland
      await emailAt('Pacific/Auckland', '2026-11-08T18:00:00Z')

      expect(vi.mocked(wellnessRepository.getForUser).mock.calls[0]![1]).toMatchObject({
        startDate: new Date('2026-10-26T00:00:00Z'),
        endDate: new Date('2026-11-09T00:00:00Z')
      })
      // Tuesday 11 October, 00:00 in Auckland, with today as the 30th day
      expect(vi.mocked(generateTrainingContext).mock.calls[0]![1]).toEqual(
        new Date('2026-10-10T11:00:00Z')
      )
    })
  }
})

describe('a recommendation that was started for the daily email', () => {
  const runAt = async (now: string, extra: object = { emailForDay: '2026-11-09' }) => {
    vi.setSystemTime(new Date(now))
    await (recommendTodayActivityTask as any).run({
      userId: 'user-1',
      date: new Date(now),
      source: 'AUTOMATIC',
      ...extra
    })
    return vi.mocked(dispatchTask).mock.calls.filter(([name]) => name === 'send-email')
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      timezone: 'UTC',
      aiAutoAnalyzeReadiness: true
    } as any)
    vi.mocked(prisma.emailPreference.findUnique).mockResolvedValue({
      createdAt: new Date('2026-06-01T10:00:00Z'),
      consentUpdatedAt: new Date('2026-06-01T10:05:00Z'),
      dailyCoach: true,
      globalUnsubscribe: false,
      dailyCoachDays: ['MONDAY', 'TUESDAY'],
      dailyCoachTime: '07:00'
    } as any)
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.goal.findMany).mockResolvedValue([])
    vi.mocked(prisma.event.findMany).mockResolvedValue([])
    activityRecommendationCreate.mockResolvedValue({ id: 'rec-1' })
    generateStructuredAnalysis.mockResolvedValue({
      recommendation: 'modify',
      confidence: 0.9,
      reasoning: 'Fresh'
    })
  })
  afterEach(() => vi.useRealTimers())

  it('is emailed when it is finished, also after the window', async () => {
    const emails = await runAt('2026-11-09T08:20:00Z')

    expect(emails).toHaveLength(1)
    expect(emails[0]![1]).toMatchObject({
      idempotencyKey: 'daily-recommendation:user-1:2026-11-09',
      subject: "Today's Training: OPTIONAL SESSION"
    })
  })

  it('uses no AI and sends nothing when it starts after its day', async () => {
    expect(await runAt('2026-11-10T00:05:00Z')).toEqual([])
    expect(generateStructuredAnalysis).not.toHaveBeenCalled()
  })

  it('is not emailed after the athlete switched the email off', async () => {
    vi.mocked(prisma.emailPreference.findUnique).mockResolvedValue({
      createdAt: new Date('2026-06-01T10:00:00Z'),
      consentUpdatedAt: new Date('2026-06-01T10:05:00Z'),
      dailyCoach: false,
      globalUnsubscribe: false,
      dailyCoachDays: ['MONDAY'],
      dailyCoachTime: '07:00'
    } as any)
    expect(await runAt('2026-11-09T08:20:00Z')).toEqual([])
  })

  it('is not emailed to an athlete who never saved the setting (CW-1346)', async () => {
    vi.mocked(prisma.emailPreference.findUnique).mockResolvedValue({
      createdAt: new Date('2026-06-01T10:00:00Z'),
      consentUpdatedAt: new Date('2026-06-01T10:00:00.004Z'),
      dailyCoach: true,
      globalUnsubscribe: false,
      dailyCoachDays: ['MONDAY'],
      dailyCoachTime: '07:00'
    } as any)
    expect(await runAt('2026-11-09T08:20:00Z')).toEqual([])
  })

  it('leaves a recommendation from a sync outside the window to the job', async () => {
    expect(await runAt('2026-11-09T08:20:00Z', {})).toEqual([])
  })
})
