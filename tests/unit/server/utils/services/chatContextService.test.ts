import { describe, it, expect, vi, beforeEach } from 'vitest'
import { buildAthleteContext } from '../../../../../server/utils/services/chatContextService'
import { prisma } from '../../../../../server/utils/db'
import { NOT_NOTE_WHERE } from '../../../../../server/utils/planned-sessions'
import { generateTrainingContext } from '../../../../../server/utils/training-metrics'

// No body measurements: the profile weight is the current one
vi.mock('../../../../../server/utils/repositories/bodyMeasurementRepository', () => ({
  bodyMeasurementRepository: { getLatestForMetric: async () => null }
}))

// Mock dependencies
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    $queryRaw: vi.fn(),
    wellness: { findMany: vi.fn().mockResolvedValue([]) },
    user: { findUnique: vi.fn() },
    goal: { findMany: vi.fn() },
    event: { findMany: vi.fn().mockResolvedValue([]) },
    userNutritionSettings: { findUnique: vi.fn().mockResolvedValue(null) },
    plannedWorkout: { findMany: vi.fn(), findFirst: vi.fn() },
    trainingAvailability: { findMany: vi.fn() },
    weeklyTrainingPlan: { findFirst: vi.fn() },
    trainingPlan: { findFirst: vi.fn() },
    integration: { findUnique: vi.fn() },
    calendarNote: { findMany: vi.fn().mockResolvedValue([]) },
    athleteJourneyEvent: { findMany: vi.fn().mockResolvedValue([]) }
  }
}))

vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getByUserId: vi.fn().mockResolvedValue([])
  }
}))

vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: {
    getForUser: vi.fn().mockResolvedValue([])
  }
}))

vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: {
    getForUser: vi.fn().mockResolvedValue([])
  }
}))

vi.mock('../../../../../server/utils/training-metrics', () => ({
  generateTrainingContext: vi.fn().mockResolvedValue({}),
  formatTrainingContextForPrompt: vi.fn().mockReturnValue('Mocked Training Context')
}))

describe('chatContextService', () => {
  const userId = 'user-123'

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ timezone: 'UTC' } as any)
    vi.mocked(prisma.goal.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.trainingAvailability.findMany).mockResolvedValue([])
    vi.mocked(prisma.weeklyTrainingPlan.findFirst).mockResolvedValue(null)
  })

  it('uses only raw readiness of the last 30 days for the same HRV4Training baseline', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ name: 'A', timezone: 'UTC' } as any)
    vi.mocked(prisma.integration.findUnique).mockResolvedValueOnce({
      settings: { readinessScale: 'HRV4TRAINING' }
    } as any)
    vi.mocked(prisma.goal.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.trainingAvailability.findMany).mockResolvedValue([])
    vi.mocked(prisma.weeklyTrainingPlan.findFirst).mockResolvedValue(null)
    const rows = Array.from({ length: 31 }, (_, i) => ({
      rawJson: { readiness: i === 2 ? '0' : i === 1 ? null : i + 0.5, samples: 'x'.repeat(5000) },
      readiness: 100
    }))
    const latest = rows.slice(0, 30)
    const values = latest
      .map((row) => row.rawJson.readiness)
      .filter((value) => typeof value === 'number')
    vi.mocked(prisma.wellness.findMany).mockImplementationOnce((({ take }: any) =>
      Promise.resolve(take ? rows.slice(0, take) : [])) as any)
    vi.mocked(prisma.$queryRaw).mockResolvedValueOnce(
      latest.map(({ rawJson }) => ({ readiness: rawJson.readiness }))
    )
    const { context } = await buildAthleteContext(userId)
    expect(context).toContain(
      `Min=${Math.min(...values)}, Max=${Math.max(...values)} (based on ${values.length} entries)`
    )
    expect(prisma.wellness.findMany).toHaveBeenCalledTimes(1)
    const [query, owner] = vi.mocked(prisma.$queryRaw).mock.calls[0]!
    expect(owner).toBe(userId)
    expect((query as TemplateStringsArray).join('?').replace(/\s+/g, ' ')).toContain(
      `SELECT "rawJson"->'readiness' AS "readiness" FROM "Wellness" WHERE "userId" = ? AND "date" BETWEEN ?::date AND ?::date ORDER BY "date" DESC`
    )
  })

  it('names allergies and races without a goal, and puts health first (CW-1635)', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ timezone: 'UTC' } as any)
    vi.mocked(prisma.goal.findMany).mockResolvedValue([])
    vi.mocked(prisma.userNutritionSettings.findUnique).mockResolvedValueOnce({
      foodAllergies: ['PEANUTS', 'TREE_NUTS'],
      dietaryProfile: []
    } as any)
    vi.mocked(prisma.event.findMany).mockResolvedValueOnce([
      { title: 'City 10k', date: new Date(Date.now() + 4 * 86400000), priority: 'A', type: 'Run' }
    ] as any)

    const { context, systemInstruction } = await buildAthleteContext(userId)

    expect(context).toContain('- Food allergies: PEANUTS, TREE_NUTS')
    expect(context).not.toContain('- Diet:')
    expect(context).toContain('[Priority A] City 10k')
    expect(systemInstruction).toContain('Chest pain')
    expect(systemInstruction).not.toContain('Shut up legs')
  })

  it('gives the target of a goal whose title alone says what it measures', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ timezone: 'UTC', ftp: 260 } as any)
    vi.mocked(prisma.goal.findMany).mockResolvedValue([
      {
        id: 'g1',
        type: 'PERFORMANCE',
        title: 'Raise FTP',
        metric: null,
        targetValue: 300,
        startValue: 250,
        currentValue: null,
        priority: 'HIGH',
        createdAt: new Date('2026-01-01'),
        events: []
      }
    ] as any)

    const { context } = await buildAthleteContext(userId)

    expect(context).toContain('Target: FTP (Watts) = 300 (Current: 260, Start: 250')
  })

  it('leaves out skipped workouts and names an ended weekly plan as such (CW-1411)', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ name: 'A', timezone: 'UTC' } as any)
    vi.mocked(prisma.goal.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.trainingAvailability.findMany).mockResolvedValue([])
    vi.mocked(prisma.weeklyTrainingPlan.findFirst).mockImplementation((async ({ where }: any) =>
      where.weekEndDate?.gte
        ? null
        : {
            status: 'ACTIVE',
            weekStartDate: new Date('2026-01-05'),
            weekEndDate: new Date('2026-01-11')
          }) as any)

    const { context } = await buildAthleteContext(userId)

    expect(context).toContain('No active training plan')
    expect(context).toContain('The last weekly plan has ended: 2026-01-05 - 2026-01-11')
    for (const find of [prisma.plannedWorkout.findMany, prisma.plannedWorkout.findFirst]) {
      expect(vi.mocked(find as any).mock.lastCall![0].where.completionStatus).toEqual({
        not: 'SKIPPED'
      })
      expect(vi.mocked(find as any).mock.lastCall![0].where).toMatchObject(NOT_NOTE_WHERE)
    }
  })

  it('should use nickname in system instruction if present', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      name: 'John Doe',
      nickname: 'Johnny',
      timezone: 'UTC',
      aiPersona: 'Supportive'
    } as any)

    vi.mocked(prisma.goal.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.trainingAvailability.findMany).mockResolvedValue([])
    vi.mocked(prisma.weeklyTrainingPlan.findFirst).mockResolvedValue(null)

    const result = await buildAthleteContext(userId)

    expect(result.systemInstruction).toContain('Address the athlete as **Johnny**')
    expect(result.systemInstruction).toContain('**No Autonomous Follow-Up Claims**')
    expect(result.context).toContain('**Nickname**: Johnny')
  })

  it('says that Intervals.icu is not connected, so publishing is not offered', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ name: 'John', timezone: 'UTC' } as any)
    vi.mocked(prisma.goal.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.trainingAvailability.findMany).mockResolvedValue([])
    const notice = 'Intervals.icu**: not connected'

    vi.mocked(prisma.integration.findUnique).mockResolvedValueOnce(null)
    expect((await buildAthleteContext(userId)).context).toContain(notice)

    vi.mocked(prisma.integration.findUnique).mockResolvedValueOnce({ settings: {} } as any)
    expect((await buildAthleteContext(userId)).context).not.toContain(notice)
  })

  it('should use first name in system instruction if nickname is missing', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      name: 'John Doe',
      nickname: null,
      timezone: 'UTC',
      aiPersona: 'Supportive'
    } as any)

    vi.mocked(prisma.goal.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.trainingAvailability.findMany).mockResolvedValue([])
    vi.mocked(prisma.weeklyTrainingPlan.findFirst).mockResolvedValue(null)

    const result = await buildAthleteContext(userId)

    expect(result.systemInstruction).toContain('Address the athlete as **John**')
    expect(result.context).not.toContain('**Nickname**')
  })

  it('keeps entered zero stress in recent chat context and omits provider zeros', async () => {
    const { workoutRepository } =
      await import('../../../../../server/utils/repositories/workoutRepository')
    const ride = { id: 'w', date: new Date(), durationSec: 3600, tss: 0, source: 'garmin' }
    vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce([
      { ...ride, manuallyEditedFields: ['tss'] },
      { ...ride, id: 'w2', manuallyEditedFields: [] }
    ] as any)
    const { context } = await buildAthleteContext(userId)
    expect(context.match(/Duration: 60 min \| TSS: 0/g)).toHaveLength(1)
  })

  it('reports sleep recorded only in seconds', async () => {
    vi.mocked(prisma.wellness.findMany).mockResolvedValueOnce([
      { date: new Date(), sleepSecs: 27000 }
    ] as any)
    expect((await buildAthleteContext(userId)).context).toContain('Sleep: 7.5h')
  })
  it('should adjust training context for today uncompleted planned TSS', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      name: 'John Doe',
      nickname: null,
      timezone: 'Europe/Brussels',
      aiPersona: 'Supportive'
    } as any)

    vi.mocked(prisma.goal.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.trainingAvailability.findMany).mockResolvedValue([])
    vi.mocked(prisma.weeklyTrainingPlan.findFirst).mockResolvedValue(null)

    await buildAthleteContext(userId)

    expect(generateTrainingContext).toHaveBeenCalledWith(
      userId,
      expect.any(Date),
      expect.any(Date),
      expect.objectContaining({
        timezone: 'Europe/Brussels',
        adjustForTodayUncompletedPlannedTSS: true
      })
    )
  })

  it('returns aiSettings so callers can reuse them without re-querying user settings (Finding 16)', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      name: 'John Doe',
      nickname: null,
      timezone: 'UTC',
      aiPersona: 'Supportive'
    } as any)
    vi.mocked(prisma.goal.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.trainingAvailability.findMany).mockResolvedValue([])
    vi.mocked(prisma.weeklyTrainingPlan.findFirst).mockResolvedValue(null)

    const result = await buildAthleteContext(userId)

    expect(result.aiSettings).toBeDefined()
    expect(result.userProfile?.timezone).toBe('UTC')
  })

  it('keeps written score explanations and nutrition day summary without dumping raw JSON blobs', async () => {
    const { nutritionRepository } =
      await import('../../../../../server/utils/repositories/nutritionRepository')
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      name: 'John Doe',
      timezone: 'UTC',
      aiPersona: 'Supportive',
      nutritionTrackingEnabled: true,
      currentFitnessScore: 8,
      currentFitnessExplanation: 'Fitness is climbing steadily.',
      currentFitnessExplanationJson: { huge_blob: 'should-not-appear' }
    } as any)
    vi.mocked(prisma.goal.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.trainingAvailability.findMany).mockResolvedValue([])
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue([
      {
        date: new Date('2026-03-10T00:00:00.000Z'),
        calories: 2400,
        protein: 140,
        carbs: 300,
        fat: 70,
        aiAnalysisJson: {
          executive_summary: 'Well fueled for threshold block.',
          sections: [{ title: 'Verbose Section', body: 'should-not-appear-raw' }]
        }
      }
    ] as any)

    const result = await buildAthleteContext(userId)

    expect(result.context).toContain('Fitness is climbing steadily.')
    expect(result.context).not.toContain('should-not-appear')
    expect(result.context).toContain('Well fueled for threshold block.')
    expect(result.context).not.toContain('should-not-appear-raw')
  })

  it.each([
    ['Africa/Abidjan', '2026-03-10'],
    // What athletes without a time zone get. Their own day can be the next one already.
    ['UTC', '2026-03-11']
  ])(
    'counts only days with intake as logged, and no later days (%s)',
    async (timezone, lastDay) => {
      const { nutritionRepository } =
        await import('../../../../../server/utils/repositories/nutritionRepository')
      const { workoutRepository } =
        await import('../../../../../server/utils/repositories/workoutRepository')
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-10T12:00:00Z') })
      vi.mocked(prisma.user.findUnique).mockResolvedValue({
        name: 'A',
        timezone,
        nutritionTrackingEnabled: true
      } as any)
      vi.mocked(nutritionRepository.getForUser).mockResolvedValue([
        { date: new Date('2026-03-10T00:00:00Z'), calories: 0, protein: 0, carbs: null, fat: null },
        { date: new Date('2026-03-09T00:00:00Z'), calories: 0, waterMl: 500 },
        { date: new Date('2026-03-08T00:00:00Z'), calories: 2100, carbs: 250 }
      ] as any)

      const { context } = await buildAthleteContext(userId)
      vi.useRealTimers()

      expect(context).toContain('Nutrition (2 days logged)')
      expect(context).not.toContain('**2026-03-10**: 0 kcal')
      expect(context).toContain('**2026-03-09**: No food logged, only drinks: 500 ml')
      expect(vi.mocked(nutritionRepository.getForUser).mock.lastCall![1]).toMatchObject({
        endDate: new Date(`${lastDay}T00:00:00Z`)
      })
      expect(vi.mocked(workoutRepository.getForUser).mock.lastCall![1]).toMatchObject({
        endDate: new Date(`${lastDay}T23:59:59.999Z`)
      })
    }
  )

  it('lists subjective and resting values and a recovery of zero', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ name: 'A', timezone: 'UTC' } as any)
    vi.mocked(prisma.wellness.findMany).mockResolvedValueOnce([
      {
        date: new Date('2026-03-10T00:00:00Z'),
        recoveryScore: 0,
        restingHr: 55,
        fatigue: 8,
        mood: 3
      }
    ] as any)

    const { context } = await buildAthleteContext(userId)

    expect(context).toContain('Recovery: 0% | Resting HR: 55 bpm')
    expect(context).toContain('Fatigue: 8/10 (Extreme) | Mood: 3/10 (Grumpy)')
  })

  it('takes the HRV4Training baseline from the last 30 days only', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-30T12:00:00Z') })
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ name: 'A', timezone: 'UTC' } as any)
    vi.mocked(prisma.integration.findUnique).mockResolvedValue({
      settings: { readinessScale: 'HRV4TRAINING' }
    } as any)

    await buildAthleteContext(userId)
    vi.useRealTimers()

    expect(vi.mocked(prisma.$queryRaw).mock.lastCall!.slice(1)).toEqual([
      userId,
      '2026-03-01',
      '2026-03-30'
    ])
    vi.mocked(prisma.integration.findUnique).mockReset()
  })

  it('gives the week of an active plan as the calendar has it, next to its target', async () => {
    const today = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`)
    vi.mocked(prisma.trainingPlan.findFirst).mockResolvedValueOnce({
      name: 'Run Build',
      status: 'ACTIVE',
      blocks: [
        {
          name: 'Base',
          durationWeeks: 4,
          weeks: [
            {
              weekNumber: 2,
              startDate: today,
              endDate: today,
              tssTarget: 150,
              volumeTargetMinutes: 180
            }
          ]
        }
      ]
    } as any)
    vi.mocked(prisma.plannedWorkout.findMany).mockImplementation((({ where }: any) =>
      Promise.resolve(
        where.date?.lte?.getTime() === today.getTime()
          ? [{ id: 'pw-1', date: today, title: 'Run', type: 'Run', tss: 50, durationSec: 3600 }]
          : []
      )) as any)

    const { context } = await buildAthleteContext(userId)

    expect(context).not.toContain('No active training plan')
    expect(context).toContain('**Plan**: Run Build')
    expect(context).toContain('**Weekly TSS Target**: 150')
    expect(context).toContain('1 workouts, 60 minutes, 50 TSS')
  })
})
