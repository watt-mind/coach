import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  activityRecommendationUpdate,
  activityRecommendationCreate,
  activityRecommendationFindById,
  releaseRunUsage,
  releaseRecommendationUsage,
  generateStructuredAnalysis,
  createUserNotification,
  updateUnreadNotification,
  sendExpoPushToUser,
  renewal
} = vi.hoisted(() => ({
  activityRecommendationUpdate: vi.fn(),
  activityRecommendationCreate: vi.fn(),
  activityRecommendationFindById: vi.fn(),
  releaseRunUsage: vi.fn(),
  releaseRecommendationUsage: vi.fn(),
  generateStructuredAnalysis: vi.fn(),
  createUserNotification: vi.fn(),
  updateUnreadNotification: vi.fn(),
  sendExpoPushToUser: vi.fn(),
  renewal: {
    noteRunInputs: vi.fn(),
    noteManualRunInputs: vi.fn(),
    isOvertakenInQueue: vi.fn(),
    followUpManualRun: vi.fn(),
    renewIfChangedDuringRun: vi.fn(),
    resumeOvertakenRun: vi.fn()
  }
}))

vi.mock('../../../server/utils/recommendation-renewal', () => renewal)
vi.mock('../../../server/utils/notifications', () => ({
  createUserNotification,
  updateUnreadNotification,
  notificationEventId: (user: string, key: string) => user + key
}))
vi.mock('../../../server/utils/expo-push', () => ({ sendExpoPushToUser }))

vi.mock('../../../trigger/init', () => ({}))

vi.mock('../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    emailPreference: { findUnique: vi.fn() },
    plannedWorkout: { findMany: vi.fn(), findFirst: vi.fn() },
    report: { findFirst: vi.fn() },
    goal: { findMany: vi.fn() },
    weeklyTrainingPlan: { findFirst: vi.fn() },
    trainingPlan: { findFirst: vi.fn() },
    event: { findMany: vi.fn() },
    activityRecommendation: { update: vi.fn(), findFirst: vi.fn() },
    userNotification: { findFirst: vi.fn() }
  }
}))

vi.mock('../../../server/utils/repositories/activityRecommendationRepository', () => ({
  RECOMMENDATION_FAILED_REASONING: 'We could not generate your recommendation. Please try again.',
  activityRecommendationRepository: {
    failUnfinished: vi.fn(async () => ({ count: 1 })),
    update: activityRecommendationUpdate,
    create: activityRecommendationCreate,
    findById: activityRecommendationFindById
  }
}))

vi.mock('../../../server/utils/quotas/engine', () => ({
  checkQuota: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('../../../server/utils/quotas/run-usage', () => ({
  releaseRunUsage,
  releaseRecommendationUsage
}))

vi.mock('../../../server/utils/ai-user-settings', () => ({
  getUserAiSettings: vi.fn().mockResolvedValue({
    aiPersona: 'Supportive',
    aiModelPreference: 'gemini-2.0-flash-exp'
  })
}))

vi.mock('../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/date')>()),
  getUserLocalDate: vi.fn(() => new Date('2026-03-10T00:00:00.000Z'))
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
  sportSettingsRepository: {
    getByUserId: vi.fn().mockResolvedValue([]),
    getForActivityType: vi.fn().mockResolvedValue(null),
    getDefault: vi.fn().mockResolvedValue(null)
  }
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

const nutritionSettings = vi.hoisted(() => ({ value: null as object | null }))
vi.mock('../../../server/utils/repositories/nutritionSettingsRepository', () => ({
  nutritionSettingsRepository: { getByUserId: vi.fn(async () => nutritionSettings.value) }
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

describe('recommendTodayActivityTask', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    vi.resetModules()

    const { prisma } = await import('../../../server/utils/db')
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      timezone: 'UTC',
      nutritionTrackingEnabled: false,
      aiAutoAnalyzeReadiness: true,
      language: 'English'
    } as any)
    vi.mocked(prisma.emailPreference.findUnique).mockResolvedValue(null)
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.report.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.goal.findMany).mockResolvedValue([])
    vi.mocked(prisma.weeklyTrainingPlan.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.event.findMany).mockResolvedValue([])

    generateStructuredAnalysis.mockRejectedValue(new Error('Gemini unavailable'))
  })

  it.each([
    [null, 'like Casein or Cottage Cheese'],
    [{ foodAllergies: ['MILK'] }, 'from a source that fits the dietary restrictions']
  ])('asks for bedtime protein within the restrictions %j', async (settings, examples) => {
    nutritionSettings.value = settings
    const { recommendTodayActivityTask } = await import('../../../trigger/recommend-today-activity')
    await (recommendTodayActivityTask as any)
      .run({ userId: 'user-1', date: new Date('2026-03-10T00:00:00.000Z') })
      .catch(() => {})
    nutritionSettings.value = null

    const prompt = generateStructuredAnalysis.mock.lastCall![0] as string
    expect(prompt).toContain(examples)
    expect(prompt.includes('Allergies: MILK')).toBe(Boolean(settings))
  })

  it('treats a week off like a rest day and asks about no optional session', async () => {
    const { prisma } = await import('../../../server/utils/db')
    const week = {
      id: 'w',
      weekNumber: 2,
      startDate: new Date('2026-03-09T00:00:00.000Z'),
      endDate: new Date('2026-03-15T00:00:00.000Z'),
      volumeTargetMinutes: 0,
      tssTarget: 0
    }
    vi.mocked(prisma.trainingPlan.findFirst).mockResolvedValue({
      name: 'Plan',
      events: [],
      blocks: [{ startDate: week.startDate, durationWeeks: 4, weeks: [week] }]
    } as any)
    const { recommendTodayActivityTask } = await import('../../../trigger/recommend-today-activity')
    await (recommendTodayActivityTask as any)
      .run({ userId: 'user-1', date: new Date('2026-03-10T00:00:00.000Z') })
      .catch(() => {})
    vi.mocked(prisma.trainingPlan.findFirst).mockReset()

    const prompt = generateStructuredAnalysis.mock.lastCall![0] as string
    expect(prompt).toContain('Week TSS Target: 0 (planned week off)')
    expect(prompt).toContain('a week off that the athlete planned (0 hours)')
    expect(prompt).not.toContain('could do an optional session')
    // Their own sessions and races in that week stay
    expect(prompt).toContain('Sessions and races that are on the calendar all the same')
    expect(prompt).toContain('unless the athlete asks for one in their feedback')
  })

  it('saves meal advice with the sessions of the window it is for', async () => {
    const { prisma } = await import('../../../server/utils/db')
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      timezone: 'UTC',
      nutritionTrackingEnabled: true,
      language: 'English'
    } as any)
    const { metabolicService } = await import('../../../server/utils/services/metabolicService')
    vi.mocked(metabolicService.getMealTargetContext).mockResolvedValueOnce({
      currentTank: { percentage: 60 },
      nextFuelingWindow: {
        type: 'PRE_WORKOUT',
        windowKey: 'PRE_WORKOUT#1',
        plannedWorkoutIds: ['ride']
      }
    } as any)
    generateStructuredAnalysis.mockReset().mockResolvedValueOnce({
      recommendation: 'proceed',
      confidence: 0.8,
      reasoning: 'Ready',
      meal_recommendation: { item: 'Toast', reasoning: 'Fuel', timing: 'Now', carbs: 40 }
    })
    const { activityRecommendationRepository } =
      await import('../../../server/utils/repositories/activityRecommendationRepository')
    vi.mocked(activityRecommendationRepository.findById).mockResolvedValueOnce({
      id: 'rec-1'
    } as any)
    activityRecommendationUpdate.mockResolvedValueOnce({ id: 'rec-1' })
    const { recommendTodayActivityTask } = await import('../../../trigger/recommend-today-activity')
    await (recommendTodayActivityTask as any)
      .run({
        userId: 'user-1',
        date: new Date('2026-03-10T00:00:00.000Z'),
        recommendationId: 'rec-1'
      })
      .catch(() => {})

    expect(activityRecommendationUpdate.mock.calls[0]?.[2].analysisJson).toMatchObject({
      meal_recommendation: { windowKey: 'PRE_WORKOUT#1', plannedWorkoutIds: ['ride'] }
    })
  })

  it("does not apply yesterday's feedback or spend today's allowance after a queue delay", async () => {
    const { recommendTodayActivityTask } = await import('../../../trigger/recommend-today-activity')
    const { activityRecommendationRepository } =
      await import('../../../server/utils/repositories/activityRecommendationRepository')
    const { prisma } = await import('../../../server/utils/db')

    await expect(
      (recommendTodayActivityTask as any).run({
        userId: 'user-1',
        date: '2026-03-09T00:00:00.000Z',
        recommendationId: 'rec-1',
        userFeedback: 'I can only train for 15 minutes today'
      })
    ).resolves.toMatchObject({ skipped: true, reason: 'DAY_OVER' })

    expect(activityRecommendationRepository.failUnfinished).toHaveBeenCalledWith('rec-1', 'user-1')
    expect(prisma.activityRecommendation.update).not.toHaveBeenCalled()
    expect(generateStructuredAnalysis).not.toHaveBeenCalled()
  })

  it('tells the model of training that was marked as done without a recording', async () => {
    const { prisma } = await import('../../../server/utils/db')
    vi.mocked(prisma.plannedWorkout.findMany).mockImplementation((async ({ where }: any) =>
      where.completed === true
        ? [{ title: 'Morning strength', type: 'Gym', durationSec: 2700, tss: null }]
        : []) as any)
    const { recommendTodayActivityTask } = await import('../../../trigger/recommend-today-activity')
    await (recommendTodayActivityTask as any)
      .run({ userId: 'user-1', date: new Date('2026-03-10T00:00:00.000Z') })
      .catch(() => {})
    const prompt = generateStructuredAnalysis.mock.lastCall![0] as string
    expect(prompt).toContain('- Morning strength (Gym, 45 minutes planned)')
    expect(prompt).not.toContain('None so far')
  })

  it('skips an automatic run after the AI permission was withdrawn', async () => {
    const { prisma } = await import('../../../server/utils/db')
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      timezone: 'UTC',
      aiAutoAnalyzeReadiness: true,
      aiConsentGranted: false
    } as any)
    const { recommendTodayActivityTask } = await import('../../../trigger/recommend-today-activity')

    await expect(
      (recommendTodayActivityTask as any).run({
        userId: 'user-1',
        date: new Date('2026-03-10T00:00:00.000Z'),
        source: 'AUTOMATIC'
      })
    ).resolves.toMatchObject({ skipped: true })
    expect(generateStructuredAnalysis).not.toHaveBeenCalled()
  })

  it('marks the recommendation FAILED when generation fails outside the quota handler', async () => {
    const { recommendTodayActivityTask } = await import('../../../trigger/recommend-today-activity')

    await expect(
      (recommendTodayActivityTask as any).run({
        userId: 'user-1',
        date: new Date('2026-03-10T00:00:00.000Z'),
        recommendationId: 'rec-1'
      })
    ).rejects.toThrow('Gemini unavailable')

    const { activityRecommendationRepository } =
      await import('../../../server/utils/repositories/activityRecommendationRepository')
    expect(activityRecommendationRepository.failUnfinished).toHaveBeenCalledWith('rec-1', 'user-1')
  })

  it("reads recent workouts up to the end of the athlete's local day west of UTC", async () => {
    const { prisma } = await import('../../../server/utils/db')
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      timezone: 'America/Los_Angeles',
      nutritionTrackingEnabled: false
    } as any)
    const { workoutRepository } =
      await import('../../../server/utils/repositories/workoutRepository')
    const { recommendTodayActivityTask } = await import('../../../trigger/recommend-today-activity')

    const { availabilityRepository } =
      await import('../../../server/utils/repositories/availabilityRepository')
    const localDay = vi.spyOn(Date.prototype, 'getDay').mockReturnValue(1)
    try {
      await expect(
        (recommendTodayActivityTask as any).run({
          userId: 'user-1',
          date: new Date('2026-03-10T00:00:00.000Z')
        })
      ).rejects.toThrow('Gemini unavailable')

      expect(availabilityRepository.getForDay).toHaveBeenCalledWith('user-1', 2)
    } finally {
      localDay.mockRestore()
    }
    expect(workoutRepository.getForUser).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        startDate: new Date('2026-03-04T08:00:00.000Z'),
        endDate: new Date('2026-03-11T06:59:59.999Z')
      })
    )
  })

  it('starts the projection from the loads including the workout still open today', async () => {
    const { prisma } = await import('../../../server/utils/db')
    vi.mocked(prisma.plannedWorkout.findMany).mockImplementation((async ({ where }: any) =>
      where.date?.gt ? [] : [{ id: 'planned-1', title: 'Intervals', tss: 84 }]) as any)
    const { recommendTodayActivityTask } = await import('../../../trigger/recommend-today-activity')

    await expect(
      (recommendTodayActivityTask as any).run({
        userId: 'user-1',
        date: new Date('2026-03-10T00:00:00.000Z'),
        recommendationId: 'rec-1'
      })
    ).rejects.toThrow('Gemini unavailable')

    const { calculateProjectedPMC } = await import('../../../server/utils/training-stress')
    const [, , ctl, atl] = vi.mocked(calculateProjectedPMC).mock.lastCall!
    // 50 + 84 / 42 and 40 + 84 / 7
    expect([ctl, atl]).toEqual([52, 52])
  })

  it('projects no fitness for an athlete without training on record (CW-1428)', async () => {
    const stress = await import('../../../server/utils/training-stress')
    const { recommendTodayActivityTask } = await import('../../../trigger/recommend-today-activity')
    const promptFor = async (day: Date | null) => {
      vi.mocked(stress.calculateProjectedPMC).mockReturnValueOnce([
        { date: new Date('2026-03-11T00:00:00.000Z'), ctl: 2, atl: 12, tsb: -10 }
      ] as any)
      vi.mocked(stress.getCurrentFitnessSummary).mockResolvedValueOnce({
        ctl: 0,
        atl: 0,
        tsb: 0,
        formStatus: { status: 'Neutral', description: 'Neutral' },
        lastUpdated: null,
        day
      } as any)
      await (recommendTodayActivityTask as any)
        .run({
          userId: 'user-1',
          date: new Date('2026-03-10T00:00:00.000Z'),
          recommendationId: 'rec-1'
        })
        .catch(() => {})
      return generateStructuredAnalysis.mock.lastCall![0] as string
    }

    expect(await promptFor(new Date('2026-03-09T00:00:00.000Z'))).toContain('CTL=2, TSB=-10')
    const prompt = await promptFor(null)
    expect(prompt).toContain('CTL, ATL and TSB are unknown')
    expect(prompt).not.toContain('CTL=2, TSB=-10')
  })

  it('gives the zones of a ski profile for a planned Ski session (CW-1189)', async () => {
    const { prisma } = await import('../../../server/utils/db')
    const { sportSettingsRepository } =
      await import('../../../server/utils/repositories/sportSettingsRepository')
    vi.mocked(sportSettingsRepository.getByUserId).mockResolvedValueOnce([
      { isDefault: true, name: 'Default', types: [] },
      { isDefault: false, name: 'Nordic profile', types: ['NordicSki'] }
    ] as any)
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
      { id: 'planned-1', date: new Date('2026-03-10T00:00:00.000Z'), title: 'Tour', type: 'Ski' }
    ] as any)
    const { recommendTodayActivityTask } = await import('../../../trigger/recommend-today-activity')

    await expect(
      (recommendTodayActivityTask as any).run({
        userId: 'user-1',
        date: new Date('2026-03-10T00:00:00.000Z'),
        recommendationId: 'rec-1'
      })
    ).rejects.toThrow('Gemini unavailable')

    expect(generateStructuredAnalysis.mock.calls[0]![0]).toContain('Profile: Nordic profile')
  })

  it.each(['run', 'unknown', undefined])(
    'uses only a named candidate on a two-session day (%s)',
    async (id) => {
      const { prisma } = await import('../../../server/utils/db')
      const date = new Date('2026-03-10')
      vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
        { id: 'ride', title: 'Long', tss: 110, date },
        { id: 'run', title: 'Easy', durationSec: 1800, tss: 25, date }
      ] as any)
      vi.mocked(prisma.plannedWorkout.findFirst).mockImplementation((async ({ where }: any) => ({
        id: where.id
      })) as any)
      generateStructuredAnalysis.mockResolvedValue({
        recommendation: 'modify',
        confidence: 0.9,
        reasoning: 'Shorten',
        planned_workout: { id, original_title: 'Wrong' },
        suggested_modifications: { new_duration_min: 20 }
      })
      activityRecommendationCreate.mockResolvedValue({ id: 'r' })
      const { recommendTodayActivityTask } =
        await import('../../../trigger/recommend-today-activity')
      await (recommendTodayActivityTask as any).run({ userId: 'user-1', date })
      expect(generateStructuredAnalysis.mock.calls[0]![0]).toContain('- ID: run')
      const schema = generateStructuredAnalysis.mock.calls[0]![1]
      expect(schema.required).toContain('planned_workout')
      expect(schema.properties.planned_workout).toMatchObject({
        required: ['id'],
        properties: { id: { enum: ['ride', 'run'] } }
      })
      // A planned session of any sport can keep it.
      expect(schema.properties.suggested_modifications.properties.new_type.enum).toEqual(
        expect.arrayContaining(['Handcycle', 'Rowing', 'Walk', 'Rest'])
      )
      const data = activityRecommendationCreate.mock.calls[0]![0]
      if (id === 'run') {
        expect(data.plannedWorkout.connect.id).toBe('run')
        expect(data.analysisJson.planned_workout.original_title).toBe('Easy')
        expect(data.analysisJson.guardrails.targetPlannedWorkout.id).toBe('run')
      } else {
        expect(data.plannedWorkout).toBeUndefined()
        expect(data.analysisJson).not.toHaveProperty('planned_workout')
        expect(data.analysisJson.suggested_modifications).toBeUndefined()
      }
    }
  )
  it('keeps rest advice actionable on the primary workout without a model id', async () => {
    const { prisma } = await import('../../../server/utils/db')
    const date = new Date('2026-03-10')
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
      { id: 'ride', title: 'Long', date },
      { id: 'run', title: 'Easy', date }
    ] as any)
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue({ id: 'ride' } as any)
    generateStructuredAnalysis.mockResolvedValue({
      recommendation: 'rest',
      confidence: 0.9,
      reasoning: 'Rest'
    })
    activityRecommendationCreate.mockResolvedValue({ id: 'r' })
    const { recommendTodayActivityTask } = await import('../../../trigger/recommend-today-activity')
    await (recommendTodayActivityTask as any).run({ userId: 'user-1', date })
    const data = activityRecommendationCreate.mock.calls[0]![0]
    expect(data.plannedWorkout.connect.id).toBe('ride')
    expect(data.analysisJson.suggested_modifications).toMatchObject({
      new_type: 'Rest',
      new_tss: 0
    })
  })
  describe('a renewal by a sync (CW-1349)', () => {
    async function run(
      state: { earlier?: boolean; notified: boolean },
      isRenewal = true,
      source = 'AUTOMATIC'
    ) {
      const { prisma } = await import('../../../server/utils/db')
      if (state.earlier !== undefined) {
        vi.mocked(prisma.activityRecommendation.findFirst).mockResolvedValue(
          state.earlier ? ({ id: 'rec-1' } as any) : null
        )
      }
      vi.mocked(prisma.userNotification.findFirst).mockResolvedValue(
        state.notified ? ({ id: 'n-1' } as any) : null
      )
      generateStructuredAnalysis.mockResolvedValue({
        recommendation: 'rest',
        confidence: 0.9,
        reasoning: 'Tired'
      })
      activityRecommendationCreate.mockResolvedValue({ id: 'rec-2' })
      createUserNotification.mockResolvedValue({ id: 'n-2' })
      const { recommendTodayActivityTask } =
        await import('../../../trigger/recommend-today-activity')
      await (recommendTodayActivityTask as any).run({
        userId: 'user-1',
        date: new Date('2026-03-10T00:00:00.000Z'),
        source,
        isRenewal
      })
      expect(activityRecommendationCreate).toHaveBeenCalledOnce()
    }

    it('uses the same event for overlapping completions', async () => {
      const ids = new Set<string>()
      const create = async (_user: string, _data: unknown, key: string) => {
        if (key && ids.has(key)) throw Object.assign(new Error('duplicate'), { code: 'P2002' })
        ids.add(key)
        return { id: 'n' }
      }
      createUserNotification.mockImplementationOnce(create).mockImplementationOnce(create)
      const { prisma } = await import('../../../server/utils/db')
      vi.mocked(prisma.activityRecommendation.findFirst).mockResolvedValue(null)
      generateStructuredAnalysis.mockResolvedValue({
        recommendation: 'rest',
        confidence: 0.9,
        reasoning: 'Rest'
      })
      activityRecommendationCreate
        .mockResolvedValueOnce({ id: 'a' })
        .mockResolvedValueOnce({ id: 'b' })
      const { recommendTodayActivityTask } =
        await import('../../../trigger/recommend-today-activity')
      const start = () =>
        (recommendTodayActivityTask as any).run({
          userId: 'user-1',
          source: 'AUTOMATIC',
          date: new Date('2026-03-10')
        })
      await Promise.all([start(), start()])
      expect(sendExpoPushToUser).toHaveBeenCalledOnce()
    })
    it.each(['de-AT', null, 'en', ''])(
      'uses the same German text for inbox and push with UI locale %s',
      async (uiLanguage) => {
        const { prisma } = await import('../../../server/utils/db')
        vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
          id: 'user-1',
          uiLanguage,
          language: 'German',
          timezone: 'UTC',
          aiAutoAnalyzeReadiness: true,
          aiConsentGranted: true
        } as any)
        await run({ earlier: false, notified: false })
        expect(createUserNotification.mock.calls[0]![1]).toMatchObject({
          title: 'Deine Empfehlung für heute ist da',
          message: '10. März: Ruhetag'
        })
        expect(sendExpoPushToUser.mock.calls[0]![1]).toMatchObject({
          title: 'Deine Empfehlung für heute ist da',
          body: 'Ruhetag'
        })
      }
    )
    it.each([true, false])(
      'corrects the unread notice of the day, unless newer advice exists: %s',
      async (isLatest) => {
        const { prisma } = await import('../../../server/utils/db')
        vi.mocked(prisma.activityRecommendation.findFirst).mockImplementation((async ({
          orderBy
        }: any) => ({ id: orderBy && isLatest ? 'rec-2' : 'rec-1' })) as any)
        await run({ notified: true })
        if (!isLatest) return expect(updateUnreadNotification).not.toHaveBeenCalled()
        expect(updateUnreadNotification).toHaveBeenCalledExactlyOnceWith(
          'user-1',
          'recommendation-ready:2026-03-10',
          expect.objectContaining({ message: 'March 10: Rest day' })
        )
        expect(createUserNotification).not.toHaveBeenCalled()
        expect(sendExpoPushToUser).not.toHaveBeenCalled()
      }
    )

    it('corrects it also for advice that the athlete asked for, without a new notice', async () => {
      const { prisma } = await import('../../../server/utils/db')
      vi.mocked(prisma.activityRecommendation.findFirst).mockResolvedValue({ id: 'rec-2' } as any)
      await run({ notified: false }, false, 'MANUAL')
      expect(updateUnreadNotification).toHaveBeenCalledOnce()
      expect(createUserNotification).not.toHaveBeenCalled()
    })

    it('does not tell the athlete again on the same day', async () => {
      await run({ earlier: true, notified: true })
      expect(createUserNotification).not.toHaveBeenCalled()
      expect(sendExpoPushToUser).not.toHaveBeenCalled()
    })

    it.each([
      ['the first advice of the day', { earlier: false, notified: false }],
      ['advice after a push that went out past midnight', { earlier: false, notified: true }],
      ['advice after one that was not announced', { earlier: true, notified: false }]
    ])('announces %s', async (_name, state) => {
      await run(state)
      expect(createUserNotification).toHaveBeenCalledOnce()
      expect(sendExpoPushToUser).toHaveBeenCalledOnce()
    })

    it.each([true, false])('takes no allowance when renewing: %s', async (isRenewal) => {
      const { wellnessRepository } =
        await import('../../../server/utils/repositories/wellnessRepository')
      vi.mocked(wellnessRepository.getByDate).mockResolvedValueOnce({ id: 'w-1' } as any)
      const { analyzeWellness } = await import('../../../server/utils/services/wellness-analysis')
      vi.mocked(analyzeWellness).mockResolvedValueOnce({ success: false } as any)

      await run({ earlier: true, notified: true }, isRenewal)

      expect(generateStructuredAnalysis.mock.calls[0]![3]).toMatchObject({ counted: !isRenewal })
      expect(analyzeWellness).toHaveBeenCalledWith('w-1', 'user-1', undefined, !isRenewal)
    })
  })

  describe('without a planned workout', () => {
    async function run(analysis: Record<string, unknown>) {
      generateStructuredAnalysis.mockResolvedValue({
        confidence: 0.9,
        reasoning: 'Fresh',
        planned_workout: { original_title: '30m run' },
        ...analysis
      })
      activityRecommendationFindById.mockResolvedValue({ id: 'rec-1' })
      activityRecommendationUpdate.mockResolvedValue({ id: 'rec-1' })
      const { recommendTodayActivityTask } =
        await import('../../../trigger/recommend-today-activity')
      await (recommendTodayActivityTask as any).run({
        userId: 'user-1',
        date: new Date('2026-03-10T00:00:00.000Z'),
        recommendationId: 'rec-1'
      })
      return activityRecommendationUpdate.mock.calls[0]![2]
    }

    it.each([
      ['proceed', undefined, 'rest'],
      ['proceed', { new_type: 'Rest' }, 'rest'],
      ['proceed', { new_type: 'Ride' }, 'modify'],
      ['reduce_intensity', { new_type: 'Run' }, 'modify'],
      ['rest', { new_type: 'Ride' }, 'rest']
    ])('stores %s with %o as %s', async (recommendation, suggested_modifications, stored) => {
      const data = await run({ recommendation, suggested_modifications })

      expect(data.recommendation).toBe(stored)
      expect(data.analysisJson.recommendation).toBe(stored)
      expect(data.analysisJson).not.toHaveProperty('planned_workout')
    })

    it('tells the model that availability windows are not sessions', async () => {
      const { availabilityRepository } =
        await import('../../../server/utils/repositories/availabilityRepository')
      vi.mocked(availabilityRepository.getForDay).mockResolvedValueOnce({ dayOfWeek: 2 } as any)
      vi.mocked(availabilityRepository.formatForPrompt).mockReturnValueOnce('07:00 Run (30m)')

      await run({ recommendation: 'rest' })

      const [prompt, schema] = generateStructuredAnalysis.mock.calls[0]!
      expect(prompt).toContain('(free time windows, NOT planned sessions):\n07:00 Run (30m)')
      expect(prompt).toContain('NOTHING IS PLANNED TODAY')
      expect(schema.properties.recommendation.enum).toEqual(['modify', 'rest'])
      expect(schema.properties).not.toHaveProperty('planned_workout')
    })
  })

  describe.each([
    ['update', 'rec-1', activityRecommendationUpdate, 2],
    ['create', undefined, activityRecommendationCreate, 0]
  ])('planned workout on the %s path (CW-1062, CW-1503)', (_path, recommendationId, save, arg) => {
    const planned = {
      id: 'planned-1',
      date: new Date('2026-03-10T00:00:00.000Z'),
      title: 'Endurance',
      description: null,
      updatedAt: new Date('2026-03-09T00:00:00.000Z')
    }
    async function runWith(now: object | null) {
      const { prisma } = await import('../../../server/utils/db')
      vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([planned] as any)
      vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(now as any)
      generateStructuredAnalysis.mockResolvedValue({
        recommendation: 'proceed',
        confidence: 0.9,
        reasoning: 'Fresh'
      })
      activityRecommendationFindById.mockResolvedValue({ id: 'rec-1' })
      save.mockResolvedValue({ id: 'rec-1' })

      const { recommendTodayActivityTask } =
        await import('../../../trigger/recommend-today-activity')
      return (recommendTodayActivityTask as any).run(
        { userId: 'user-1', date: new Date('2026-03-10T00:00:00.000Z'), recommendationId },
        { ctx: { attempt: { number: 1 }, run: { maxAttempts: 3 } } }
      )
    }

    it('keeps the link when the planned workout still exists', async () => {
      const { prisma } = await import('../../../server/utils/db')
      // An import that finds nothing new only moves `updatedAt`.
      await runWith({ ...planned, updatedAt: new Date('2026-03-10T05:00:00.000Z') })

      const [prompt] = generateStructuredAnalysis.mock.calls[0]!
      expect(prompt).toContain('- Title: Endurance')
      expect(prompt).not.toContain('NOTHING IS PLANNED TODAY')

      // The current values cover the 10th, so the projection starts on the next day.
      const { calculateProjectedPMC } = await import('../../../server/utils/training-stress')
      const [from, to] = vi.mocked(calculateProjectedPMC).mock.lastCall!
      expect([from, to]).toEqual([new Date('2026-03-11'), new Date('2026-03-24')])
      expect(prisma.plannedWorkout.findFirst).toHaveBeenCalledWith({
        where: expect.objectContaining({
          id: 'planned-1',
          userId: 'user-1',
          date: planned.date,
          completionStatus: { not: 'SKIPPED' }
        })
      })
      expect(save).toHaveBeenCalledTimes(1)
      expect(save.mock.calls[0]![arg].plannedWorkout).toEqual({ connect: { id: 'planned-1' } })
    })

    it.each([
      ['moved, done or deleted', null],
      ['changed', { ...planned, title: 'VO2max', updatedAt: new Date('2026-03-10T05:00:00.000Z') }]
    ])('leaves it to the next attempt when the session was %s meanwhile', async (_name, now) => {
      await expect(runWith(now)).rejects.toThrow('The planned workout changed')
      expect(save).not.toHaveBeenCalled()
    })
  })

  it('gives the zones of the sport of every session and sorts an unknown load last', async () => {
    const { prisma } = await import('../../../server/utils/db')
    const { sportSettingsRepository } =
      await import('../../../server/utils/repositories/sportSettingsRepository')
    const zone = (min: number, max: number) => [{ name: 'Z2', min, max }]
    vi.mocked(sportSettingsRepository.getByUserId).mockResolvedValueOnce([
      { isDefault: true, name: 'Default', types: [], ftp: 250, hrZones: zone(110, 125) },
      { isDefault: false, name: 'Running', types: ['Run'], hrZones: zone(135, 150) },
      { isDefault: false, name: 'Swimming', types: ['Swim'], hrZones: zone(115, 130) }
    ] as any)
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
      { id: 'run', date: new Date('2026-03-10'), title: 'Trail', type: 'TrailRun' },
      { id: 'swim', date: new Date('2026-03-10'), title: 'Laps', type: 'Swim' }
    ] as any)
    const { recommendTodayActivityTask } = await import('../../../trigger/recommend-today-activity')

    await expect(
      (recommendTodayActivityTask as any).run({
        userId: 'user-1',
        date: new Date('2026-03-10'),
        recommendationId: 'rec-1'
      })
    ).rejects.toThrow('Gemini unavailable')

    const prompt = generateStructuredAnalysis.mock.calls[0]![0] as string
    expect(prompt).toContain('TrailRun (Profile: Running)')
    expect(prompt).toContain('135-150 bpm')
    expect(prompt).toContain('Swim (Profile: Swimming)')
    expect(prompt).toContain('115-130 bpm')
    expect(prompt).toContain('No threshold power for TrailRun')
    expect(vi.mocked(prisma.plannedWorkout.findMany).mock.calls[0]![0]!.orderBy).toEqual({
      tss: { sort: 'desc', nulls: 'last' }
    })
  })

  describe('recovery values corrected during the wellness analysis', () => {
    const before = {
      id: 'w',
      hrv: 60,
      aiAnalysisStatus: 'NOT_STARTED',
      aiAnalysisJson: { status: 'ready', executive_summary: 'HRV of 60 ms' }
    }
    const promptWith = async (latest: object, analyze: () => Promise<any>) => {
      const { wellnessRepository } =
        await import('../../../server/utils/repositories/wellnessRepository')
      vi.mocked(wellnessRepository.getByDate)
        .mockResolvedValueOnce(before as any)
        .mockResolvedValueOnce(latest as any)
      const { analyzeWellness } = await import('../../../server/utils/services/wellness-analysis')
      vi.mocked(analyzeWellness).mockImplementationOnce(analyze)
      const { recommendTodayActivityTask } =
        await import('../../../trigger/recommend-today-activity')
      await (recommendTodayActivityTask as any)
        .run({ userId: 'user-1', date: new Date('2026-03-10') })
        .catch(() => {})
      return generateStructuredAnalysis.mock.lastCall![0] as string
    }

    it.each([
      ['rejected', async () => ({ success: false, reason: 'INPUTS_CHANGED' })],
      ['failed', () => Promise.reject(new Error('Gemini unavailable'))]
    ])('replace the old ones when the analysis was %s', async (_name, analyze) => {
      const prompt = await promptWith({ ...before, hrv: 30 }, analyze)
      expect(prompt).toContain('- HRV (rMSSD): 30 ms')
      expect(prompt).not.toContain('60 ms')
    })

    it('come with their own analysis when another run has finished it', async () => {
      const prompt = await promptWith(
        {
          ...before,
          hrv: 30,
          aiAnalysisStatus: 'COMPLETED',
          aiAnalysisJson: { executive_summary: 'HRV has halved' }
        },
        async () => ({ success: false, reason: 'INPUTS_CHANGED' })
      )
      expect(prompt).toContain('HRV has halved')
    })
  })

  describe('an automatic run (CW-1503)', () => {
    const run = { id: 'run-1', day: '2026-03-10', source: 'ingest-all', job: 'job' }
    const start = async (payload: object = {}, attempt: object = { number: 1 }) => {
      const { prisma } = await import('../../../server/utils/db')
      vi.mocked(prisma.activityRecommendation.findFirst).mockResolvedValue(null)
      const { recommendTodayActivityTask } =
        await import('../../../trigger/recommend-today-activity')
      return (recommendTodayActivityTask as any).run(
        { userId: 'user-1', date: new Date('2026-03-10'), source: 'AUTOMATIC', run, ...payload },
        { ctx: { attempt, run: { maxAttempts: 3 } } }
      )
    }
    const answer = (reasoning: string) =>
      generateStructuredAnalysis.mockImplementationOnce(async (...args: any[]) => {
        await args[3].onUsageLogged('usage-1')
        return { recommendation: 'rest', confidence: 0.9, reasoning }
      })

    beforeEach(() => {
      renewal.renewIfChangedDuringRun.mockResolvedValue(false)
      activityRecommendationFindById.mockResolvedValue(null)
      activityRecommendationCreate.mockResolvedValue({ id: 'run-1' })
      createUserNotification.mockResolvedValue({ id: 'n-1' })
    })

    it('stores its advice and its usage under its own id', async () => {
      answer('Tired')
      await start()
      expect(activityRecommendationCreate.mock.calls[0]![0].id).toBe('run-1')
      expect(generateStructuredAnalysis.mock.calls[0]![3]).toMatchObject({ entityId: 'run-1' })
      expect(renewal.noteRunInputs).toHaveBeenCalledExactlyOnceWith('user-1', run)
      expect(sendExpoPushToUser).toHaveBeenCalledOnce()
    })

    it('does not ask the model again after a restart, but still tells the athlete', async () => {
      activityRecommendationFindById.mockResolvedValue({
        id: 'run-1',
        status: 'COMPLETED',
        recommendation: 'rest',
        reasoning: 'Tired',
        analysisJson: {}
      })
      await expect(start({}, { number: 1, isRestart: true })).resolves.toMatchObject({
        skipped: true
      })
      expect(generateStructuredAnalysis).not.toHaveBeenCalled()
      expect(releaseRecommendationUsage).not.toHaveBeenCalled()
      expect(sendExpoPushToUser).toHaveBeenCalledOnce()
    })

    it('dates the advice when its data was read, not when it is finished', async () => {
      answer('Tired')
      const createdAt = new Date('2026-03-10T06:00:00.000Z')
      renewal.noteRunInputs.mockResolvedValueOnce(createdAt)
      await start()
      expect(activityRecommendationCreate).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'run-1', createdAt })
      )
    })

    it('gives back what an attempt used that died before it saved', async () => {
      answer('Tired')
      await start({}, { number: 1, isRestart: true })
      expect(releaseRecommendationUsage).toHaveBeenCalledExactlyOnceWith('run-1')
    })

    it('ends quietly when another worker saved the same run first', async () => {
      answer('Tired')
      activityRecommendationCreate.mockRejectedValueOnce(
        Object.assign(new Error('duplicate'), { code: 'P2002' })
      )
      await expect(start()).resolves.toMatchObject({ skipped: true })
      expect(releaseRunUsage).toHaveBeenCalledOnce()
      expect(sendExpoPushToUser).not.toHaveBeenCalled()
    })

    it('does not start when the athlete got advice while it waited', async () => {
      renewal.isOvertakenInQueue.mockResolvedValueOnce(true)
      await expect(start()).resolves.toMatchObject({ skipped: true, reason: 'NEWER_ADVICE' })
      expect(generateStructuredAnalysis).not.toHaveBeenCalled()
      expect(renewal.noteRunInputs).not.toHaveBeenCalled()
    })

    it('does not start once its day is over', async () => {
      await expect(start({ run: { ...run, day: '2026-03-09' } })).resolves.toMatchObject({
        reason: 'DAY_OVER'
      })
      expect(generateStructuredAnalysis).not.toHaveBeenCalled()
      expect(renewal.noteRunInputs).not.toHaveBeenCalled()
    })

    it('does not announce advice that is finished after midnight', async () => {
      const { getUserLocalDate } = await import('../../../server/utils/date')
      generateStructuredAnalysis.mockImplementationOnce(async () => {
        vi.mocked(getUserLocalDate).mockReturnValueOnce(new Date('2026-03-11'))
        return { recommendation: 'rest', confidence: 0.9, reasoning: 'Tired' }
      })
      await start()
      expect(activityRecommendationCreate).toHaveBeenCalledOnce()
      expect(sendExpoPushToUser).not.toHaveBeenCalled()
      expect(renewal.renewIfChangedDuringRun).not.toHaveBeenCalled()
    })

    it('leaves the news to the renewal when its data changed meanwhile', async () => {
      answer('Tired')
      renewal.renewIfChangedDuringRun.mockResolvedValue(true)
      await start({ emailForDay: '2026-03-10' })
      expect(renewal.renewIfChangedDuringRun).toHaveBeenCalledWith('user-1', run, '2026-03-10')
      expect(activityRecommendationCreate).toHaveBeenCalledOnce()
      expect(sendExpoPushToUser).not.toHaveBeenCalled()
    })

    it('neither stores nor counts an answer without advice', async () => {
      answer('   ')
      await expect(start()).rejects.toThrow('without any advice')
      expect(activityRecommendationCreate).not.toHaveBeenCalled()
      expect(sendExpoPushToUser).not.toHaveBeenCalled()
      expect(releaseRunUsage).toHaveBeenCalledWith(expect.objectContaining({ usageId: 'usage-1' }))
    })
  })

  describe('the allowance', () => {
    const run = async (attemptNumber = 1, isRenewal = false) => {
      generateStructuredAnalysis.mockImplementationOnce(
        async (_prompt: string, _schema: unknown, _model: string, tracking: any) => {
          await tracking.onUsageLogged('usage-1')
          return { recommendation: 'rest', confidence: 0.9, reasoning: 'Tired' }
        }
      )
      const { recommendTodayActivityTask } =
        await import('../../../trigger/recommend-today-activity')
      return (recommendTodayActivityTask as any).run(
        {
          userId: 'user-1',
          date: new Date('2026-03-10T00:00:00.000Z'),
          recommendationId: 'rec-1',
          isRenewal
        },
        { ctx: { attempt: { number: attemptNumber }, run: { maxAttempts: 3 } } }
      )
    }

    it.each([true, false])('looks for changes after a manual run: noted %s', async (isNoted) => {
      renewal.noteManualRunInputs.mockResolvedValueOnce(isNoted)
      activityRecommendationFindById.mockResolvedValue({ id: 'rec-1', status: 'PROCESSING' })
      activityRecommendationUpdate.mockResolvedValue({ id: 'rec-1' })
      await run()
      expect(renewal.noteManualRunInputs).toHaveBeenCalledBefore(generateStructuredAnalysis)
      expect(renewal.followUpManualRun).toHaveBeenCalledTimes(isNoted ? 1 : 0)
    })

    it('makes way for the automatic run that it overtook, once it has failed for good', async () => {
      activityRecommendationFindById.mockResolvedValue({ id: 'rec-1', status: 'PROCESSING' })
      activityRecommendationUpdate.mockRejectedValueOnce(new Error('down')).mockResolvedValue({})
      await expect(run(1)).rejects.toThrow('down')
      expect(renewal.resumeOvertakenRun).not.toHaveBeenCalled()
      activityRecommendationUpdate.mockRejectedValueOnce(new Error('down')).mockResolvedValue({})
      await expect(run(3)).rejects.toThrow('down')
      expect(renewal.resumeOvertakenRun).toHaveBeenCalledWith('user-1', 'rec-1', expect.any(Date))
    })

    it('is given back when saving fails, before the next attempt checks it', async () => {
      activityRecommendationFindById.mockResolvedValue({ id: 'rec-1', status: 'PROCESSING' })
      activityRecommendationUpdate.mockRejectedValueOnce(new Error('Database is down'))

      await expect(run()).rejects.toThrow('Database is down')

      expect(releaseRunUsage).toHaveBeenCalledExactlyOnceWith({
        userId: 'user-1',
        operation: 'activity_recommendation',
        usageId: 'usage-1'
      })
    })

    it('is given back first by an attempt that follows one that died', async () => {
      activityRecommendationFindById.mockResolvedValue({ id: 'rec-1', status: 'PROCESSING' })
      activityRecommendationUpdate.mockResolvedValue({ id: 'rec-1' })
      const { checkQuota } = await import('../../../server/utils/quotas/engine')

      await expect(run(2)).resolves.toMatchObject({ success: true })

      expect(releaseRecommendationUsage).toHaveBeenCalledExactlyOnceWith('rec-1')
      expect(releaseRecommendationUsage.mock.invocationCallOrder[0]).toBeLessThan(
        vi.mocked(checkQuota).mock.invocationCallOrder[0]!
      )
      expect(releaseRunUsage).not.toHaveBeenCalled()
    })

    it('is not touched by a renewal that fails', async () => {
      activityRecommendationFindById.mockResolvedValue({ id: 'rec-1', status: 'PROCESSING' })
      activityRecommendationUpdate.mockRejectedValueOnce(new Error('Database is down'))
      await expect(run(1, true)).rejects.toThrow('Database is down')
      expect(releaseRunUsage).not.toHaveBeenCalled()
    })
  })

  it('names the type of each wellness recommendation', async () => {
    const { wellnessRepository } =
      await import('../../../server/utils/repositories/wellnessRepository')
    vi.mocked(wellnessRepository.getByDate).mockResolvedValueOnce({
      id: 'wellness-1',
      aiAnalysisStatus: 'COMPLETED',
      aiAnalysisJson: {
        status: 'READY',
        recommendations: [{ title: 'Spin', description: 'Easy', type: 'TRAINING' }]
      }
    } as any)
    const { recommendTodayActivityTask } = await import('../../../trigger/recommend-today-activity')

    await expect(
      (recommendTodayActivityTask as any).run({
        userId: 'user-1',
        date: new Date('2026-03-10'),
        recommendationId: 'rec-1'
      })
    ).rejects.toThrow('Gemini unavailable')

    expect(generateStructuredAnalysis.mock.calls[0]![0]).toContain('* Spin: Easy (TRAINING)')
  })
})
