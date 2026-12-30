import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  generateWeeklyPlanTask,
  runGenerateWeeklyPlan
} from '../../../trigger/generate-weekly-plan'
import { prisma } from '../../../server/utils/db'
import { getEndOfDayUTC, getUserLocalDate } from '../../../server/utils/date'
import { NOT_COMPLETED } from '../../../server/utils/plan-logic'
import { refreshStoredFuelingPlans } from '../../../server/utils/nutrition/refresh-stored-fueling'

// No body measurements: the profile weight is the current one
import { loadRecoveryState } from '../../../server/utils/plans/recovery-need'
vi.mock('../../../server/utils/repositories/bodyMeasurementRepository', () => ({
  bodyMeasurementRepository: { getLatestForMetric: async () => null }
}))

vi.mock('@trigger.dev/sdk/v3', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@trigger.dev/sdk/v3')>()
  return {
    ...actual,
    task: (definition: any) => definition,
    logger: { log: vi.fn(), error: vi.fn(), warn: vi.fn() }
  }
})

vi.mock('../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  refreshStoredFuelingPlans: vi.fn()
}))
vi.mock('../../../server/utils/plans/recovery-need', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/plans/recovery-need')>()),
  loadRecoveryState: vi.fn(async () => ({
    events: [],
    fitness: { ctl: 0, atl: 0, tsb: 0, day: null },
    need: null
  }))
}))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    calendarNote: { findMany: vi.fn(async () => []) },
    plannedWorkout: {
      findMany: vi.fn(),
      deleteMany: vi.fn(),
      createMany: vi.fn(),
      updateMany: vi.fn()
    },
    trainingWeek: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn()
    },
    weeklyTrainingPlan: {
      findFirst: vi.fn(),
      create: vi.fn(),
      findUnique: vi.fn(),
      upsert: vi.fn(),
      update: vi.fn(),
      deleteMany: vi.fn(),
      findMany: vi.fn(async () => [])
    },

    report: { findFirst: vi.fn() },
    syncQueue: { createMany: vi.fn() },
    bodyMeasurementEntry: { findFirst: vi.fn() },
    goal: { findMany: vi.fn() },
    event: { findMany: vi.fn() },
    trainingAvailability: { findMany: vi.fn(), findFirst: vi.fn() },
    workout: { findMany: vi.fn(), findFirst: vi.fn() },
    wellness: { findMany: vi.fn(), findFirst: vi.fn() },

    sportSettings: { findMany: vi.fn(), upsert: vi.fn() },
    integration: { findMany: vi.fn(), findUnique: vi.fn() },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(async (callback: any) => callback(prisma))
  }
}))

vi.mock('../../../server/utils/intervals-sync', () => ({
  autoUploadPlannedWorkoutToIntervalsIfEnabled: vi.fn()
}))
vi.mock('../../../server/utils/planned-workout-service', () => ({ processQueuedRemovals: vi.fn() }))

vi.mock('../../../server/utils/repositories/availabilityRepository', () => ({
  availabilityRepository: {
    getFullSchedule: vi.fn().mockResolvedValue([]),
    formatForPrompt: vi.fn().mockReturnValue('')
  }
}))

vi.mock('../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: {
    getForUser: vi.fn().mockResolvedValue([]),
    formatForPrompt: vi.fn().mockReturnValue('')
  }
}))

vi.mock('../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: {
    getForUser: vi.fn().mockResolvedValue([]),
    formatForPrompt: vi.fn().mockReturnValue('')
  }
}))

vi.mock('../../../server/utils/training-metrics', () => ({
  generateTrainingContext: vi
    .fn()
    .mockResolvedValue({ summaryText: '', loadTrend: { weeklyTSSAvg: 200 } })
}))

vi.mock('../../../server/utils/gemini', () => ({
  generateStructuredAnalysis: vi
    .fn()
    .mockResolvedValue({ days: [], weekSummary: 'Rest week', totalTSS: 100 })
}))

vi.mock('../../../server/utils/ai-user-settings', () => ({
  getUserAiSettings: vi.fn().mockResolvedValue({ defaultModel: 'flash' })
}))

vi.mock('../../../server/utils/quotas/engine', () => ({
  checkQuota: vi.fn().mockResolvedValue({ allowed: true })
}))

describe('generateWeeklyPlan task', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.weeklyTrainingPlan.findFirst).mockResolvedValue(null as any)
    vi.mocked(prisma.report.findFirst).mockResolvedValue(null as any)
    vi.mocked(prisma.goal.findMany).mockResolvedValue([])
    vi.mocked(prisma.event.findMany).mockReset().mockResolvedValue([])
    vi.mocked(prisma.trainingAvailability.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(prisma.workout.findMany).mockResolvedValue([])
    vi.mocked(prisma.wellness.findMany).mockResolvedValue([])
    vi.mocked(prisma.sportSettings.findMany).mockResolvedValue([])
  })

  it('handles missing user gracefully', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue(null)

    await expect(
      runGenerateWeeklyPlan({
        userId: 'user-missing',
        daysToPlan: 7
      })
    ).rejects.toThrow('User not found')
  })

  describe('volume validation (CW-319)', () => {
    const user = { id: 'user-1', timezone: 'UTC', language: 'English' }
    const trainingWeek = {
      id: 'week-1',
      startDate: new Date('2026-03-16T00:00:00Z'),
      endDate: new Date('2026-03-22T00:00:00Z'),
      volumeTargetMinutes: 300,
      tssTarget: 250,
      weekNumber: 1,
      focus: 'Base',
      block: {
        name: 'Base 1',
        type: 'BASE',
        primaryFocus: 'AEROBIC_ENDURANCE',
        durationWeeks: 3,
        plan: { name: 'Plan', goal: null, status: 'ACTIVE' }
      }
    }

    const day = (date: string, durationMinutes: number, targetTSS = 50) => ({
      date,
      dayOfWeek: 1,
      workoutType: 'Ride',
      title: 'Ride',
      description: 'desc',
      durationMinutes,
      targetTSS,
      intensity: 'easy',
      reasoningText: 'because'
    })

    const overBudgetDays = [day('2026-03-16', 180), day('2026-03-17', 180), day('2026-03-18', 180)] // 540 min vs 300 target
    const compliantDays = [day('2026-03-16', 150), day('2026-03-18', 150)]

    afterEach(() => {
      vi.useRealTimers()
    })
    beforeEach(async () => {
      // Before every week in these tests, so that all of its days can still be planned
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-02-01T12:00:00Z') })
      vi.mocked(prisma.user.findUnique).mockResolvedValue({
        ...user,
        defaultWorkoutStartTime: '06:15'
      } as any)
      vi.mocked(prisma.sportSettings.upsert).mockResolvedValue({
        id: 'ss-1',
        userId: 'user-1',
        isDefault: true,
        types: [],
        name: 'Default'
      } as any)
      vi.mocked(prisma.trainingWeek.findUnique).mockResolvedValue(trainingWeek as any)
      vi.mocked(prisma.$queryRaw).mockResolvedValue([{ status: 'ACTIVE' }])
      vi.mocked(prisma.trainingWeek.findFirst).mockResolvedValue(null as any)
      vi.mocked(prisma.weeklyTrainingPlan.create).mockImplementation(
        (async ({ data }: any) => ({ id: 'wtp-1', ...data }) as any) as any
      )
      vi.mocked(prisma.plannedWorkout.updateMany).mockResolvedValue({ count: 0 } as any)
      vi.mocked(prisma.plannedWorkout.deleteMany).mockResolvedValue({ count: 0 } as any)
      vi.mocked(prisma.plannedWorkout.createMany).mockResolvedValue({ count: 2 } as any)
    })

    describe('what the athlete set (CW-1381)', () => {
      const run = () =>
        runGenerateWeeklyPlan({ userId: user.id, daysToPlan: 7, trainingWeekId: 'week-1' })
      const off = { ...trainingWeek, volumeTargetMinutes: 0, tssTarget: 0 }
      const created = () =>
        vi.mocked(prisma.plannedWorkout.createMany).mock.calls.flatMap(([args]: any) => args.data)
      const answer = async () => {
        const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
        vi.mocked(generateStructuredAnalysis).mockResolvedValue({
          days: structuredClone(compliantDays),
          weekSummary: 'ok',
          totalTSS: 100
        } as any)
        return vi.mocked(generateStructuredAnalysis)
      }

      it('asks nothing for a week set to 0 hours and only removes generated sessions', async () => {
        const generate = await answer()
        vi.mocked(prisma.trainingWeek.findUnique).mockResolvedValue(off as any)
        vi.mocked(prisma.trainingWeek.findMany).mockResolvedValueOnce([off] as any)

        await expect(run()).resolves.toMatchObject({ success: true, workoutCount: 0 })

        expect(generate).not.toHaveBeenCalled()
        expect(prisma.plannedWorkout.deleteMany).toHaveBeenCalledWith({
          where: expect.objectContaining({ managedBy: { not: 'USER' } })
        })
        expect(created()).toEqual([])
      })

      it('creates nothing when the week was set to 0 hours during the generation', async () => {
        await answer()
        vi.mocked(prisma.trainingWeek.findMany).mockResolvedValueOnce([off] as any)

        await expect(run()).resolves.toMatchObject({ success: true, workoutCount: 0 })

        expect(created()).toEqual([])
      })

      const stageRace = [{ date: new Date('2026-03-15'), endDate: new Date('2026-03-17') }]

      it.each([
        [
          'known before',
          () => vi.mocked(prisma.event.findMany).mockResolvedValue(stageRace as any)
        ],
        [
          'moved there during the generation',
          () =>
            vi
              .mocked(prisma.event.findMany)
              .mockResolvedValueOnce([])
              .mockResolvedValueOnce(stageRace as any)
        ]
      ])('saves no session on the days of a race %s', async (_name, setRace) => {
        await answer()
        setRace()

        await expect(run()).resolves.toMatchObject({ success: true, workoutCount: 1 })

        expect(created().map((w) => w.date)).toEqual([new Date('2026-03-18')])
        const saved = vi.mocked(prisma.weeklyTrainingPlan.create).mock.calls[0]![0].data as any
        expect(saved.planJson.days.map((d: any) => d.date)).toEqual(['2026-03-18'])
      })

      it('names the race days of the week only', async () => {
        const generate = await answer()
        vi.mocked(prisma.event.findMany).mockResolvedValue(stageRace as any)

        await run()

        expect(generate.mock.calls[0]![0]).toContain(
          'RACE DAYS (the athlete races, add no workouts): 2026-03-16, 2026-03-17\n'
        )
      })

      it('gives no advice for a race type that the race of the goal no longer has', async () => {
        const generate = await answer()
        const goal = { type: 'EVENT', priority: 'HIGH', title: 'Season', eventType: 'Criterium' }
        const race = { title: 'City', type: 'Run', date: new Date('2026-05-02') }
        const promptFor = async (events: object[]) => {
          vi.mocked(prisma.goal.findMany).mockResolvedValue([{ ...goal, events }] as any)
          await run()
          return generate.mock.calls.at(-1)![0]
        }

        expect(await promptFor([{ ...race, subType: 'Marathon' }])).not.toContain('**Criterium**')
        expect(await promptFor([])).toContain('**Criterium**')
      })

      it('names the race day that an event goal only stores as its target date (CW-1516)', async () => {
        const generate = await answer()
        const goal = { type: 'EVENT', priority: 'HIGH', title: 'Season', eventType: 'Criterium' }
        vi.mocked(prisma.goal.findMany).mockResolvedValue([
          { ...goal, targetDate: new Date('2026-05-02'), eventDate: null, events: [] }
        ] as any)
        await run()
        expect(generate.mock.calls[0]![0]).toContain('Event: Criterium on ')
      })

      it('describes every race of a goal as it is now, not as the goal stored it', async () => {
        const generate = await answer()
        const race = { type: 'Run', distance: null, elevation: null, expectedDuration: null }
        vi.mocked(prisma.goal.findMany).mockResolvedValue([
          {
            type: 'EVENT',
            priority: 'HIGH',
            title: 'Season',
            targetDate: new Date('2026-05-02'),
            eventDate: null,
            events: [
              { ...race, title: 'Local', priority: null, date: new Date('2026-03-21') },
              {
                ...race,
                title: 'Half',
                priority: 'A',
                date: new Date('2026-05-02'),
                distance: 21.1
              }
            ],
            aiContext:
              'Type: EVENT. Goal: Season. Race Type: Triathlon (70.3). Distance: 10km. Elevation: nullm. Terrain: Rolling. Expected Duration: nullh. Wants to enjoy it.'
          }
        ] as any)

        await run()

        const prompt = generate.mock.calls[0]![0]
        expect(prompt).toContain('Race: [No priority] Local: 2026-03-21, Run\n')
        expect(prompt).toContain('Race: [Priority A] Half: 2026-05-02, Run, 21.1 km\n')
        expect(prompt).toContain('Context: Type: EVENT. Goal: Season. Wants to enjoy it.\n')
      })

      it('keeps to targets that were lowered during the generation', async () => {
        await answer()
        vi.mocked(prisma.trainingWeek.findUnique)
          .mockResolvedValueOnce(trainingWeek as any)
          .mockResolvedValueOnce({
            ...trainingWeek,
            volumeTargetMinutes: 120,
            tssTarget: 100
          } as any)

        await expect(run()).resolves.toMatchObject({ success: true })

        const minutes = created().reduce((sum, w) => sum + w.durationSec / 60, 0)
        expect(minutes).toBeGreaterThan(0)
        expect(minutes).toBeLessThanOrEqual(120 * 1.2)
        const saved = vi.mocked(prisma.weeklyTrainingPlan.create).mock.calls[0]![0].data as any
        expect(saved.totalDuration).toBe(minutes * 60)
        expect(saved.planJson.days.map((d: any) => d.durationMinutes * 60)).toEqual(
          created().map((w) => w.durationSec)
        )
      })

      it('drops sessions when the week was cut to half an hour during the generation', async () => {
        await answer()
        vi.mocked(prisma.trainingWeek.findUnique)
          .mockResolvedValueOnce(trainingWeek as any)
          .mockResolvedValueOnce({
            ...trainingWeek,
            volumeTargetMinutes: 20,
            tssTarget: 15
          } as any)

        await run()

        expect(created().map((w) => w.durationSec)).toEqual([1200])
        const saved = vi.mocked(prisma.weeklyTrainingPlan.create).mock.calls[0]![0].data as any
        expect(saved.workoutCount).toBe(1)
        expect(saved.planJson.days).toHaveLength(1)
      })

      it('gives the model the focus the athlete chose and that it is a recovery week', async () => {
        const generate = await answer()
        vi.mocked(prisma.trainingWeek.findUnique).mockResolvedValue({
          ...trainingWeek,
          focus: 'VO2 Max',
          focusKey: 'RECOVERY',
          focusLabel: 'Recovery',
          isRecovery: true
        } as any)

        await run()

        const prompt = generate.mock.calls[0]![0]
        expect(prompt).toContain('Week Focus: Recovery')
        expect(prompt).toContain('Recovery Week: Yes')
      })

      it('uses the slot of the day when the default time is outside it', async () => {
        await answer()
        const { availabilityRepository } =
          await import('../../../server/utils/repositories/availabilityRepository')
        // 2026-03-16 is a Monday
        const schedule = [{ dayOfWeek: 1, slots: [{ startTime: '18:00', duration: 180 }] }] as any
        vi.mocked(availabilityRepository.getFullSchedule)
          .mockResolvedValueOnce(schedule)
          .mockResolvedValueOnce(schedule)

        await run()

        expect(created().map((w) => w.startTime)).toEqual(['18:00', '06:15'])
      })
    })

    it.each([
      ['BASE', 'RECOMMENDED PHASE: SPECIALTY/PEAK'],
      ['BUILD', 'USER SPECIFIED PHASE: BUILD']
    ])('reads a stored %s phase preference two weeks before the event', async (phase, expected) => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      vi.mocked(prisma.trainingWeek.findUnique).mockResolvedValue(null as any)
      vi.mocked(prisma.trainingWeek.findFirst).mockResolvedValue(null as any)
      vi.mocked(prisma.goal.findMany).mockResolvedValue([
        {
          type: 'EVENT',
          priority: 'HIGH',
          title: 'Race',
          targetDate: new Date(Date.now() + 14 * 86400000),
          eventDate: null,
          events: [],
          aiContext: `Type: EVENT. Goal: Race. Phase Preference: ${phase}.`
        }
      ] as any)

      await runGenerateWeeklyPlan({ userId: user.id, daysToPlan: 7 }).catch(() => {})

      const prompt = vi.mocked(generateStructuredAnalysis).mock.calls[0]![0]
      expect(prompt).toContain(expected)
      expect(prompt).not.toContain('Phase Preference: BASE')
    })

    it.each([
      [
        'America/Los_Angeles',
        '2026-11-09',
        '2026-11-15',
        '2026-11-09T08:00:00.000Z',
        '2026-11-16T07:59:59.999Z'
      ],
      ['UTC', '2026-11-09', '2026-11-15', '2026-11-09T00:00:00.000Z', '2026-11-15T23:59:59.999Z'],
      [
        'Pacific/Kiritimati',
        '2026-11-09',
        '2026-11-15',
        '2026-11-08T10:00:00.000Z',
        '2026-11-15T09:59:59.999Z'
      ],
      [
        'America/Los_Angeles',
        '2026-03-02',
        '2026-03-08',
        '2026-03-02T08:00:00.000Z',
        '2026-03-09T06:59:59.999Z'
      ],
      [
        'America/Los_Angeles',
        '2026-10-26',
        '2026-11-01',
        '2026-10-26T07:00:00.000Z',
        '2026-11-02T07:59:59.999Z'
      ]
    ])(
      'preserves persisted calendar days in %s (%s)',
      async (timezone, start, end, utcStart, utcEnd) => {
        const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
        vi.mocked(prisma.user.findUnique).mockResolvedValue({ ...user, timezone } as any)
        vi.mocked(prisma.trainingWeek.findUnique).mockResolvedValue({
          ...trainingWeek,
          startDate: new Date(start),
          endDate: new Date(end)
        } as any)
        const dates = Array.from({ length: 7 }, (_, i) =>
          new Date(new Date(start).getTime() + i * 86400000).toISOString().slice(0, 10)
        )
        const previous = new Date(new Date(start).getTime() - 86400000).toISOString().slice(0, 10)
        const next = new Date(new Date(end).getTime() + 86400000).toISOString().slice(0, 10)
        vi.mocked(generateStructuredAnalysis).mockResolvedValue({
          days: [previous, ...dates, next].map((date) => day(date, 30)),
          weekSummary: 'Calendar regression',
          totalTSS: 250
        } as any)
        const result = await runGenerateWeeklyPlan({
          userId: user.id,
          trainingWeekId: trainingWeek.id,
          anchorWorkoutIds: ['protected'],
          daysToPlan: 3
        })
        expect(result).toMatchObject({
          success: true,
          weekStart: utcStart,
          weekEnd: utcEnd,
          daysPlanned: 7
        })
        const prompt = vi.mocked(generateStructuredAnalysis).mock.calls[0]![0]
        expect(prompt).toContain('- Start: ' + start)
        expect(prompt).toContain('- End: ' + end)
        const writes = vi.mocked(prisma.plannedWorkout.createMany).mock.calls[0]![0]!.data as any[]
        expect(writes.map((w) => w.date.toISOString().slice(0, 10))).toEqual(dates)
        expect(writes.every((w) => w.trainingWeekId === trainingWeek.id)).toBe(true)
        const refreshed = vi.mocked(refreshStoredFuelingPlans).mock.calls.at(-1)![1] as Date[]
        expect(refreshed.map((date) => date.toISOString().slice(0, 10))).toEqual(dates)
        expect(prisma.plannedWorkout.deleteMany).toHaveBeenCalledWith({
          where: {
            userId: user.id,
            date: { gte: new Date(start), lte: new Date(end) },
            ...NOT_COMPLETED,
            completionStatus: { notIn: ['COMPLETED', 'SKIPPED'] },
            id: { notIn: ['protected'] },
            AND: [{ id: { in: [] } }],
            managedBy: { not: 'USER' }
          }
        })
      }
    )

    it.each([true, false])(
      'plans from Monday and discovers a calendar week: %s',
      async (discover) => {
        const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
        vi.mocked(prisma.user.findUnique).mockResolvedValue({
          ...user,
          timezone: 'America/Los_Angeles'
        } as any)
        const discovered = {
          ...trainingWeek,
          startDate: new Date('2026-11-09'),
          endDate: new Date('2026-11-15')
        } as any
        vi.mocked(prisma.trainingWeek.findFirst).mockResolvedValue(discover ? discovered : null)
        vi.mocked(prisma.trainingWeek.findUnique).mockResolvedValue(discovered)
        vi.mocked(generateStructuredAnalysis).mockResolvedValue({
          days: [day('2026-11-09', 150), day('2026-11-15', 150)],
          weekSummary: 'Standalone',
          totalTSS: 100
        } as any)
        const result = await runGenerateWeeklyPlan({
          userId: user.id,
          startDate: '2026-11-10T12:00:00Z',
          daysToPlan: 7
        })
        expect(result).toMatchObject({
          weekStart: '2026-11-09T08:00:00.000Z',
          weekEnd: '2026-11-16T07:59:59.999Z',
          daysPlanned: 7
        })
        expect(prisma.trainingWeek.findFirst).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              startDate: { lte: new Date('2026-11-09') },
              endDate: { gte: new Date('2026-11-15') }
            })
          })
        )
        const writes = vi.mocked(prisma.plannedWorkout.createMany).mock.calls[0]![0]!.data as any[]
        expect(prisma.plannedWorkout.deleteMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              date: { gte: new Date('2026-11-09'), lte: new Date('2026-11-15') },
              ...NOT_COMPLETED,
              completionStatus: { notIn: ['COMPLETED', 'SKIPPED'] }
            })
          })
        )
        expect(writes).toHaveLength(2)
        expect(
          writes.every((w) => w.trainingWeekId === (discover ? trainingWeek.id : undefined))
        ).toBe(true)
      }
    )

    describe('a request without a plan week', () => {
      const weekOf = (id: string, start: string, end: string, targets: object) => ({
        ...trainingWeek,
        id,
        startDate: new Date(start),
        endDate: new Date(end),
        ...targets
      })

      it('holds the recovery week of its days to the targets of that week', async () => {
        const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
        const recovery = weekOf('week-1', '2026-03-16', '2026-03-22', {
          isRecovery: true,
          volumeTargetMinutes: 180,
          tssTarget: 150
        })
        vi.mocked(prisma.trainingWeek.findFirst).mockResolvedValue(recovery as any)
        vi.mocked(generateStructuredAnalysis).mockResolvedValue({
          days: [day('2026-03-16', 90, 75), day('2026-03-18', 90, 75)],
          weekSummary: 'Recovery',
          totalTSS: 150
        } as any)

        await runGenerateWeeklyPlan({ userId: user.id, startDate: '2026-03-16', daysToPlan: 7 })

        const prompt = vi.mocked(generateStructuredAnalysis).mock.calls[0]![0] as string
        expect(prompt).toContain('Recovery Week: Yes')
        expect(prompt).toContain('Weekly TSS target: about 150, as set by the master plan')
        expect(prompt).not.toContain('210 - 220')
      })

      it('adds nothing on the first day of a week off that starts at noon', async () => {
        const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
        const off = weekOf('week-off', '2026-03-22T12:00:00Z', '2026-03-28T12:00:00Z', {
          volumeTargetMinutes: 0,
          tssTarget: 0
        })
        vi.mocked(prisma.trainingWeek.findUnique).mockResolvedValue(off as any)
        vi.mocked(prisma.trainingWeek.findFirst).mockResolvedValue(null as any)
        vi.mocked(prisma.trainingWeek.findMany).mockImplementation((async ({ where }: any) => {
          const { lt, lte } = where.startDate
          return (lt ? off.startDate < lt : off.startDate <= lte) ? [off] : []
        }) as any)
        vi.mocked(generateStructuredAnalysis).mockResolvedValue({
          days: [day('2026-03-18', 60), day('2026-03-22', 60)],
          weekSummary: 's',
          totalTSS: 100
        } as any)

        await runGenerateWeeklyPlan({
          userId: user.id,
          startDate: '2026-03-16',
          daysToPlan: 7
        }).finally(() => vi.mocked(prisma.trainingWeek.findMany).mockResolvedValue([]))

        const [args] = vi.mocked(prisma.plannedWorkout.createMany).mock.calls[0]! as any
        expect(args.data.map((w: any) => w.date)).toEqual([new Date('2026-03-18')])
      })

      it('takes the share of each of two plan weeks', async () => {
        const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
        vi.mocked(prisma.trainingWeek.findFirst).mockResolvedValue(null as any)
        vi.mocked(prisma.trainingWeek.findMany).mockImplementation((async ({ where }: any) =>
          where.volumeTargetMinutes === 0
            ? []
            : [
                weekOf('week-1', '2026-03-12', '2026-03-18', {
                  volumeTargetMinutes: 420,
                  tssTarget: 350
                }),
                weekOf('week-2', '2026-03-19', '2026-03-25', {
                  isRecovery: true,
                  volumeTargetMinutes: 210,
                  tssTarget: 140
                })
              ]) as any)

        await runGenerateWeeklyPlan({
          userId: user.id,
          startDate: '2026-03-16',
          daysToPlan: 7
        }).finally(() => vi.mocked(prisma.trainingWeek.findMany).mockResolvedValue([]))

        const prompt = vi.mocked(generateStructuredAnalysis).mock.calls[0]![0] as string
        // Three days of 350 and four of 140 a week
        expect(prompt).toContain('Weekly TSS target: about 230, as set by the master plan')
        expect(prompt).toContain('300 minutes')
      })
    })

    it('counts a session recorded in another week of the current timezone only there (CW-1562)', async () => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      vi.mocked(prisma.user.findUnique).mockResolvedValue({
        ...user,
        timezone: 'America/Los_Angeles'
      } as any)
      // Monday's session, ridden just after midnight in Tokyo: Sunday where the athlete is now
      vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
        {
          id: 'monday',
          date: new Date('2026-03-16T00:00:00Z'),
          title: 'Endurance',
          type: 'Ride',
          durationSec: 3600,
          tss: 100,
          completed: true,
          managedBy: 'COACH_WATTS',
          completedWorkouts: [
            {
              id: 'w1',
              date: new Date('2026-03-15T15:30:00Z'),
              title: 'Ride',
              type: 'Ride',
              durationSec: 3600,
              tss: 100
            }
          ]
        }
      ] as any)
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({
        days: compliantDays,
        weekSummary: 'Week',
        totalTSS: 100
      } as any)

      await runGenerateWeeklyPlan({ userId: user.id, trainingWeekId: 'week-1' })

      const prompt = vi.mocked(generateStructuredAnalysis).mock.calls[0]![0] as string
      expect(prompt).toContain('it counts for that week, not for this one')
      // 300 new minutes fit the 300 of the week: no retry to make room for the ride
      expect(generateStructuredAnalysis).toHaveBeenCalledTimes(1)
    })

    describe('standalone week boundaries (CW-1244)', () => {
      const LA = 'America/Los_Angeles'
      const AKL = 'Pacific/Auckland'
      type Row = [string, string, string | undefined, string, number, string, string]

      // timezone, now, startDate, expected Monday, days, first instant, last instant
      it.each<Row>([
        // No start date: the week of the athlete's today
        [
          LA,
          '2026-01-12T08:30:00Z',
          undefined,
          '2026-01-12',
          7,
          '2026-01-12T08:00:00.000Z',
          '2026-01-19T07:59:59.999Z'
        ], // Monday 00:30
        [
          LA,
          '2026-01-12T07:30:00Z',
          undefined,
          '2026-01-05',
          7,
          '2026-01-05T08:00:00.000Z',
          '2026-01-12T07:59:59.999Z'
        ], // Sunday 23:30
        [
          LA,
          '2026-01-13T07:30:00Z',
          undefined,
          '2026-01-12',
          7,
          '2026-01-12T08:00:00.000Z',
          '2026-01-19T07:59:59.999Z'
        ], // Monday 23:30
        [
          'UTC',
          '2026-01-12T00:30:00Z',
          undefined,
          '2026-01-12',
          7,
          '2026-01-12T00:00:00.000Z',
          '2026-01-18T23:59:59.999Z'
        ],
        [
          'UTC',
          '2026-01-11T23:30:00Z',
          undefined,
          '2026-01-05',
          7,
          '2026-01-05T00:00:00.000Z',
          '2026-01-11T23:59:59.999Z'
        ],
        [
          AKL,
          '2026-01-11T11:30:00Z',
          undefined,
          '2026-01-12',
          7,
          '2026-01-11T11:00:00.000Z',
          '2026-01-18T10:59:59.999Z'
        ], // Monday 00:30
        [
          AKL,
          '2026-01-11T10:30:00Z',
          undefined,
          '2026-01-05',
          7,
          '2026-01-04T11:00:00.000Z',
          '2026-01-11T10:59:59.999Z'
        ], // Sunday 23:30
        // A calendar day, as text or after the route turned it into a Date
        [
          LA,
          '2026-01-01T12:00:00Z',
          '2026-01-12',
          '2026-01-12',
          7,
          '2026-01-12T08:00:00.000Z',
          '2026-01-19T07:59:59.999Z'
        ],
        [
          LA,
          '2026-01-01T12:00:00Z',
          '2026-01-18T00:00:00.000Z',
          '2026-01-12',
          7,
          '2026-01-12T08:00:00.000Z',
          '2026-01-19T07:59:59.999Z'
        ],
        [
          AKL,
          '2026-01-01T12:00:00Z',
          '2026-01-12',
          '2026-01-12',
          7,
          '2026-01-11T11:00:00.000Z',
          '2026-01-18T10:59:59.999Z'
        ],
        // An instant, such as the route's default of now
        [
          LA,
          '2026-01-01T12:00:00Z',
          '2026-01-12T07:30:00.123Z',
          '2026-01-05',
          7,
          '2026-01-05T08:00:00.000Z',
          '2026-01-12T07:59:59.999Z'
        ],
        [
          AKL,
          '2026-01-01T12:00:00Z',
          '2026-01-11T11:30:00.123Z',
          '2026-01-12',
          7,
          '2026-01-11T11:00:00.000Z',
          '2026-01-18T10:59:59.999Z'
        ],
        // Weeks with a clock change, and other lengths
        [
          LA,
          '2026-03-02T12:00:00Z',
          undefined,
          '2026-03-02',
          7,
          '2026-03-02T08:00:00.000Z',
          '2026-03-09T06:59:59.999Z'
        ],
        [
          LA,
          '2026-10-26T12:00:00Z',
          undefined,
          '2026-10-26',
          14,
          '2026-10-26T07:00:00.000Z',
          '2026-11-09T07:59:59.999Z'
        ],
        [
          AKL,
          '2026-09-21T12:00:00Z',
          undefined,
          '2026-09-21',
          7,
          '2026-09-20T12:00:00.000Z',
          '2026-09-27T10:59:59.999Z'
        ],
        [
          LA,
          '2026-01-12T12:00:00Z',
          undefined,
          '2026-01-12',
          3,
          '2026-01-12T08:00:00.000Z',
          '2026-01-15T07:59:59.999Z'
        ],
        // An unknown stored timezone counts as UTC
        [
          'Europe/Berln',
          '2026-01-12T12:00:00Z',
          undefined,
          '2026-01-12',
          7,
          '2026-01-12T00:00:00.000Z',
          '2026-01-18T23:59:59.999Z'
        ]
      ])('%s at %s with start %s', async (timezone, now, startDate, monday, days, first, last) => {
        vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) })
        const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
        const { wellnessRepository } =
          await import('../../../server/utils/repositories/wellnessRepository')
        const { workoutRepository } =
          await import('../../../server/utils/repositories/workoutRepository')
        vi.mocked(prisma.user.findUnique).mockResolvedValue({ ...user, timezone } as any)
        const dates = Array.from({ length: days + 2 }, (_, i) =>
          new Date(Date.parse(monday) + (i - 1) * 86400000).toISOString().slice(0, 10)
        )
        const planned = dates.slice(1, -1)
        // Also a day before and a day after the week, which must not be saved
        vi.mocked(generateStructuredAnalysis).mockResolvedValue({
          days: dates.map((date) => day(date, 30)),
          weekSummary: 's',
          totalTSS: 100
        } as any)

        const result = await runGenerateWeeklyPlan({
          userId: user.id,
          startDate,
          daysToPlan: days
        })

        expect(result).toMatchObject({ weekStart: first, weekEnd: last, daysPlanned: days })
        const calendarStart = new Date(monday)
        const calendarEnd = new Date(planned.at(-1)!)
        const prompt = vi.mocked(generateStructuredAnalysis).mock.calls[0]![0]
        expect(prompt).toContain(`- Start: ${monday}`)
        expect(prompt).toContain(`- End: ${planned.at(-1)}`)
        const writes = vi.mocked(prisma.plannedWorkout.createMany).mock.calls[0]![0]!.data as any[]
        // Nothing is added to or removed from the days that are over
        const knownTimezone = timezone === 'Europe/Berln' ? 'UTC' : timezone
        const today = getUserLocalDate(knownTimezone)
        const firstDay = today > calendarStart ? today : calendarStart
        expect(writes.map((w) => w.date.toISOString().slice(0, 10))).toEqual(
          planned.filter((date) => new Date(date) >= firstDay)
        )
        // Calendar-day columns get calendar days, completed workouts an instant
        const range = { gte: calendarStart, lte: calendarEnd }
        expect(vi.mocked(prisma.plannedWorkout.findMany).mock.calls[0]![0]!.where!.date).toEqual(
          range
        )
        expect(vi.mocked(prisma.plannedWorkout.deleteMany).mock.calls[0]![0]!.where!.date).toEqual({
          gte: firstDay,
          lte: calendarEnd
        })
        expect(prisma.weeklyTrainingPlan.create).toHaveBeenCalledWith({
          data: expect.objectContaining({ weekStartDate: calendarStart, weekEndDate: calendarEnd })
        })
        expect(wellnessRepository.getForUser).toHaveBeenCalledWith(
          user.id,
          expect.objectContaining({ endDate: today })
        )
        expect(workoutRepository.getForUser).toHaveBeenCalledWith(
          user.id,
          expect.objectContaining({ endDate: getEndOfDayUTC(knownTimezone, new Date(now)) })
        )
      })
    })

    it('plans one requested day on that day (CW-1516)', async () => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      // A Friday
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({
        days: [day('2026-03-16', 60), day('2026-03-20', 60)]
      } as any)

      await runGenerateWeeklyPlan({ userId: 'user-1', startDate: '2026-03-20', daysToPlan: 1 })

      const data = vi.mocked(prisma.plannedWorkout.createMany).mock.calls[0]![0]!.data as any[]
      expect(data.map((w) => w.date)).toEqual([new Date('2026-03-20')])
    })

    it('links the sessions of a calendar week to the two plan weeks they fall in (CW-1516)', async () => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      const weeks = [
        { id: 'first', startDate: new Date('2026-03-11'), endDate: new Date('2026-03-17') },
        { id: 'second', startDate: new Date('2026-03-18'), endDate: new Date('2026-03-24') }
      ].map((week) => ({ ...week, block: { trainingPlanId: 'plan-1', plan: {} } }))
      vi.mocked(prisma.trainingWeek.findMany).mockImplementation((async ({ where }: any) =>
        where.volumeTargetMinutes === 0 ? [] : weeks) as any)
      vi.mocked(prisma.trainingWeek.findUnique).mockImplementation((async ({ where }: any) =>
        weeks.find(({ id }) => id === where.id)) as any)
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({ days: compliantDays } as any)

      await runGenerateWeeklyPlan({ userId: 'user-1', startDate: '2026-03-16', daysToPlan: 7 })
      vi.mocked(prisma.trainingWeek.findMany).mockReset().mockResolvedValue([])

      const data = vi.mocked(prisma.plannedWorkout.createMany).mock.calls[0]![0]!.data as any[]
      expect(data.map((w) => w.trainingWeekId)).toEqual(['first', 'second'])
      const saved = vi.mocked(prisma.weeklyTrainingPlan.create).mock.calls[0]![0].data as any
      expect(saved.planJson.trainingPlanId).toBe('plan-1')
    })

    it('averages only the measured recovery scores of the last week', async () => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      const { wellnessRepository } =
        await import('../../../server/utils/repositories/wellnessRepository')
      const promptFor = async (records: object[]) => {
        vi.mocked(generateStructuredAnalysis).mockClear()
        vi.mocked(wellnessRepository.getForUser).mockResolvedValueOnce(records as any)
        await runGenerateWeeklyPlan({ userId: 'user-1', trainingWeekId: 'week-1' })
        return vi.mocked(generateStructuredAnalysis).mock.calls[0]![0]
      }

      const measured = await promptFor([
        { recoveryScore: null, hrv: null },
        { recoveryScore: 0, hrv: 40 },
        { recoveryScore: 30, hrv: 55 }
      ])
      expect(measured).toContain('Average recovery score: 15%')
      expect(measured).toContain('Latest HRV (rMSSD): 40 ms')

      const none = await promptFor([{ recoveryScore: null }])
      expect(none).toContain('Average recovery score: N/A (no data)')
    })

    it('names TRIMP in the load that the weekly target builds on', async () => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      const { generateTrainingContext } = await import('../../../server/utils/training-metrics')
      const promptFor = async (loadTrend: object) => {
        vi.mocked(generateStructuredAnalysis).mockClear()
        vi.mocked(generateTrainingContext).mockResolvedValueOnce({ loadTrend } as any)
        await runGenerateWeeklyPlan({ userId: 'user-1', daysToPlan: 7 })
        return vi.mocked(generateStructuredAnalysis).mock.calls[0]![0]
      }

      expect(await promptFor({ weeklyTSSAvg: 70, weeklyTrimpAvg: 70 })).toMatch(
        /Weekly TSS target: 7[34] - 77 \(.*load of 70, of which 70 is TRIMP .*not measured TSS\)/
      )
      expect(await promptFor({ weeklyTSSAvg: 70, weeklyTrimpAvg: 0 })).not.toContain('TRIMP')
    })

    it('looks back 14 and 30 days with today included (CW-1413)', async () => {
      vi.setSystemTime(new Date('2026-03-16T12:00:00Z'))
      const { workoutRepository } =
        await import('../../../server/utils/repositories/workoutRepository')
      const { generateTrainingContext } = await import('../../../server/utils/training-metrics')
      vi.mocked(prisma.user.findUnique).mockResolvedValue({ ...user, timezone: 'UTC' } as any)

      await runGenerateWeeklyPlan({ userId: 'user-1', trainingWeekId: 'week-1' })

      const firstDay = vi.mocked(workoutRepository.getForUser).mock.calls[0]![1]!.startDate
      expect(firstDay).toEqual(new Date('2026-03-03T00:00:00Z'))
      expect(vi.mocked(generateTrainingContext).mock.calls[0]![1]).toEqual(
        new Date('2026-02-15T00:00:00Z')
      )
    })

    it('leaves one schedule when two runs for the same week overlap (CW-955)', async () => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({
        days: compliantDays,
        weekSummary: 's',
        totalTSS: 100
      } as any)
      let workouts: any[] = []
      const plans: any[] = []
      const tick = () => new Promise((resolve) => setImmediate(resolve))
      vi.mocked(prisma.weeklyTrainingPlan.findFirst).mockImplementation((async () => {
        await tick()
        return plans[0] ?? null
      }) as any)
      vi.mocked(prisma.weeklyTrainingPlan.create).mockImplementation((async ({ data }: any) => {
        await tick()
        plans.push({ id: `wtp-${plans.length}`, ...data })
        return plans.at(-1)
      }) as any)
      vi.mocked(prisma.weeklyTrainingPlan.update).mockImplementation((async ({ data }: any) =>
        Object.assign(plans[0], data)) as any)
      vi.mocked(prisma.plannedWorkout.deleteMany).mockImplementation((async () => {
        await tick()
        const count = workouts.length
        workouts = []
        return { count }
      }) as any)
      vi.mocked(prisma.plannedWorkout.createMany).mockImplementation((async ({ data }: any) => {
        await tick()
        workouts.push(...data)
        return { count: data.length }
      }) as any)

      // A row lock is held until the transaction that took it ends
      let tail = Promise.resolve()
      vi.mocked(prisma.$transaction).mockImplementation((async (callback: any) => {
        let release = () => {}
        const tx = {
          ...prisma,
          $queryRaw: async (sql: TemplateStringsArray) => {
            if (!sql.join('').includes('"User"')) return [{ status: 'ACTIVE' }]
            const previous = tail
            tail = new Promise<void>((resolve) => (release = resolve))
            await previous
          }
        }
        try {
          return await callback(tx)
        } finally {
          release()
        }
      }) as any)

      const run = () => runGenerateWeeklyPlan({ userId: 'user-1', trainingWeekId: 'week-1' })
      try {
        await Promise.all([run(), run()])
      } finally {
        vi.mocked(prisma.$transaction).mockImplementation((async (cb: any) => cb(prisma)) as any)
      }

      expect(workouts).toHaveLength(compliantDays.length)
      expect(plans).toHaveLength(1)
    })

    it.each([
      ['skipped', { completionStatus: 'SKIPPED' }],
      ['completed', { completed: true }]
    ])('adds nothing to a day whose session was %s meanwhile', async (_name, change) => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      const session = {
        id: 'friday',
        date: new Date('2026-03-18'),
        type: 'Ride',
        completed: false,
        completionStatus: 'PENDING'
      }
      vi.mocked(prisma.plannedWorkout.findMany).mockImplementation((async ({ where }: any) =>
        where.date && !where.managedBy ? [{ ...session }] : []) as any)
      vi.mocked(generateStructuredAnalysis).mockImplementation(async () => {
        Object.assign(session, change)
        return { days: compliantDays, weekSummary: 's', totalTSS: 100 } as any
      })

      await runGenerateWeeklyPlan({ userId: 'user-1', trainingWeekId: 'week-1' })

      const created = vi.mocked(prisma.plannedWorkout.createMany).mock.calls[0]![0]!.data as any[]
      expect(created.map((w) => w.date.toISOString().slice(0, 10))).toEqual(['2026-03-16'])
      expect(prisma.plannedWorkout.deleteMany).toHaveBeenCalledWith({
        where: expect.objectContaining({ id: { notIn: ['friday'] } })
      })
    })

    it('leaves the plan membership of kept workouts alone', async () => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({
        days: compliantDays,
        weekSummary: 's',
        totalTSS: 100
      } as any)
      vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
        { id: 'protected', date: new Date('2026-03-17'), title: 'Keep', type: 'Ride' }
      ] as any)

      await runGenerateWeeklyPlan({
        userId: 'user-1',
        trainingWeekId: 'week-1',
        anchorWorkoutIds: ['protected']
      })

      expect(prisma.plannedWorkout.createMany).toHaveBeenCalled()
      expect(
        vi
          .mocked(prisma.plannedWorkout.updateMany)
          .mock.calls.filter(([args]) => args.data.trainingWeekId)
      ).toEqual([])
    })

    it('adds no session to the day a kept workout was moved to meanwhile', async () => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      const kept = { id: 'kept', date: new Date('2026-03-17'), title: 'Keep', type: 'Ride' }
      vi.mocked(prisma.plannedWorkout.findMany).mockImplementation((async ({ where }: any) =>
        where.date && !where.managedBy ? [{ ...kept }] : []) as any)
      vi.mocked(generateStructuredAnalysis).mockImplementation(async () => {
        kept.date = new Date('2026-03-18')
        return { days: compliantDays, weekSummary: 's', totalTSS: 100 } as any
      })

      await runGenerateWeeklyPlan({
        userId: 'user-1',
        trainingWeekId: 'week-1',
        anchorWorkoutIds: ['kept']
      })

      const created = vi.mocked(prisma.plannedWorkout.createMany).mock.calls[0]![0]!.data as any[]
      expect(created.map((w) => w.date)).toEqual([new Date('2026-03-16')])
    })

    it('plans fewer sessions when their minimum durations exceed the week', async () => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      vi.mocked(prisma.trainingWeek.findUnique).mockResolvedValue({
        ...trainingWeek,
        volumeTargetMinutes: 30,
        tssTarget: 25,
        block: { ...trainingWeek.block, trainingPlanId: 'plan-1' }
      } as any)
      vi.mocked(generateStructuredAnalysis).mockImplementation(
        async () =>
          ({
            days: [16, 17, 18, 19, 20, 21, 22].map((d) => day(`2026-03-${d}`, 30, 20)),
            weekSummary: 's',
            totalTSS: 140
          }) as any
      )

      await runGenerateWeeklyPlan({ userId: 'user-1', trainingWeekId: 'week-1' })

      const created = vi.mocked(prisma.plannedWorkout.createMany).mock.calls[0]![0]!.data as any[]
      expect(created.map((w) => w.durationSec)).toEqual([900, 900])
      const saved = vi.mocked(prisma.weeklyTrainingPlan.create).mock.calls[0]![0].data as any
      expect(saved).toMatchObject({ workoutCount: 2, totalDuration: 1800 })
      expect(saved.planJson.days).toHaveLength(2)
      // Ending the plan finds its weeks by this.
      expect(saved.planJson.trainingPlanId).toBe('plan-1')
    })

    it('does not call the last week a taper once the race lies after the plan (CW-1562)', async () => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      vi.mocked(prisma.trainingWeek.findUnique).mockResolvedValue({
        ...trainingWeek,
        block: {
          ...trainingWeek.block,
          type: 'PEAK',
          plan: {
            ...trainingWeek.block.plan,
            goal: { type: 'EVENT', events: [{ date: new Date('2026-04-05'), endDate: null }] },
            blocks: [{ startDate: new Date('2026-03-16'), durationWeeks: 1 }]
          }
        }
      } as any)
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({
        days: [day('2026-03-17', 60)],
        weekSummary: 's',
        totalTSS: 50
      } as any)
      await runGenerateWeeklyPlan({ userId: 'user-1', trainingWeekId: 'week-1' })
      expect(vi.mocked(generateStructuredAnalysis).mock.calls[0]![0]).toMatch(
        /CURRENT PHASE: PEAK.*The plan ends on 2026-03-22, 14 days \(2 weeks\) before the race on 2026-04-05/
      )
    })

    it('keeps existing workouts when no generated day can be saved', async () => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({
        days: [day('2026-03-16', 60)],
        weekSummary: 's',
        totalTSS: 50
      } as any)

      await expect(
        runGenerateWeeklyPlan({
          userId: 'user-1',
          trainingWeekId: 'week-1',
          planFromDate: '2026-03-18'
        })
      ).resolves.toEqual({ success: false, reason: 'NO_WORKOUTS_GENERATED' })
      expect(prisma.plannedWorkout.deleteMany).not.toHaveBeenCalled()
      expect(prisma.plannedWorkout.updateMany).not.toHaveBeenCalled()
      expect(prisma.weeklyTrainingPlan.create).not.toHaveBeenCalled()
      expect(prisma.weeklyTrainingPlan.update).not.toHaveBeenCalled()
    })

    /** The rows can change while the model answers. */
    const onCalendar = (rows: any[]) =>
      vi
        .mocked(prisma.plannedWorkout.findMany)
        .mockImplementation((async ({ where }: any) =>
          where.date && !where.managedBy ? rows.map((row) => ({ ...row })) : []) as any)

    describe('changes of the calendar while the model answers (CW-1450)', () => {
      const run = async (change: () => void, payload = {}) => {
        const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
        vi.mocked(generateStructuredAnalysis).mockImplementation(async () => {
          change()
          return { days: structuredClone(compliantDays), weekSummary: 's', totalTSS: 100 } as any
        })
        await runGenerateWeeklyPlan({ userId: 'user-1', trainingWeekId: 'week-1', ...payload })
        const { where } = vi.mocked(prisma.plannedWorkout.deleteMany).mock.calls[0]![0] as any
        const saved = vi.mocked(prisma.weeklyTrainingPlan.create).mock.calls[0]![0].data as any
        return {
          deletes: (id: string) => where.AND[0].id.in.includes(id) && !where.id.notIn.includes(id),
          days: saved.planJson.days.map((d: any) => [d.date, d.title]),
          saved
        }
      }
      const session = (id: string, date: string, values = {}) => ({
        id,
        externalId: `adhoc-${id}`,
        date: new Date(date),
        title: id,
        type: 'Run',
        durationSec: 3600,
        tss: 40,
        managedBy: 'COACH_WATTS',
        completed: false,
        completionStatus: 'PENDING',
        completedWorkouts: [],
        ...values
      })

      it('keeps a workout that was added, and replaces what it saw or another run made', async () => {
        const rows = [session('seen', '2026-03-17')]
        onCalendar(rows)
        const { deletes, days } = await run(() => {
          rows.push(
            session('added', '2026-03-16'),
            session('other-run', '2026-03-18', { externalId: 'ai_gen_user-1_2026-03-18_1_a' }),
            session('moved-in', '2026-03-20', { externalId: 'ai_gen_user-1_2026-03-27_1_a' })
          )
        })

        expect(['seen', 'added', 'other-run', 'moved-in'].filter(deletes)).toEqual([
          'seen',
          'other-run'
        ])
        expect(days).toEqual([
          ['2026-03-16', 'added'],
          ['2026-03-18', 'Ride'],
          ['2026-03-20', 'moved-in']
        ])
      })

      it('replaces the sessions of another run that are published already', async () => {
        const rows: any[] = []
        onCalendar(rows)
        vi.mocked(prisma.weeklyTrainingPlan.findFirst).mockResolvedValue({
          id: 'other-plan',
          planJson: { generatedWorkouts: { published: '2026-03-16', moved: '2026-03-17' } }
        } as any)
        vi.mocked(prisma.weeklyTrainingPlan.update).mockResolvedValue({ id: 'other-plan' } as any)
        await run(() => {
          rows.push(
            session('published', '2026-03-16', { externalId: '9001' }),
            session('moved', '2026-03-18', { externalId: '9002' })
          )
        }).catch(() => {}) // `run` reads a created plan; this one is updated.

        const { where } = vi.mocked(prisma.plannedWorkout.deleteMany).mock.calls[0]![0] as any
        expect(where.id.notIn).toContain('moved')
        expect(where.id.notIn).not.toContain('published')
        const { data } = vi.mocked(prisma.weeklyTrainingPlan.update).mock.calls[0]![0] as any
        const created = vi.mocked(prisma.plannedWorkout.createMany).mock.calls[0]![0]!.data as any[]
        expect(data.planJson.generatedWorkouts).toEqual({ [created[0].id]: '2026-03-16' })
      })

      it('saves a kept workout under the day it was moved to', async () => {
        const kept = session('kept', '2026-03-17')
        onCalendar([kept])
        const rows = [kept]
        const { days, saved } = await run(
          () => {
            rows[0]!.date = new Date('2026-03-18')
          },
          { anchorWorkoutIds: ['kept'] }
        )

        expect(days).toEqual([
          ['2026-03-16', 'Ride'],
          ['2026-03-18', 'kept']
        ])
        expect(saved).toMatchObject({ workoutCount: 2, totalTSS: 90 })
      })

      const createdDays = () =>
        (vi.mocked(prisma.plannedWorkout.createMany).mock.calls[0]![0] as any).data.map((w: any) =>
          w.date.toISOString().slice(0, 10)
        )

      it('keeps races, by category or event, and adds nothing to their day', async () => {
        vi.mocked(prisma.event.findMany).mockImplementation((async ({ where }: any) =>
          where.externalId ? [{ externalId: '9001' }] : []) as any)
        onCalendar([
          session('race', '2026-03-16', {
            externalId: '9000',
            category: 'RACE_A',
            managedBy: 'USER'
          }),
          session('imported-race', '2026-03-17', { externalId: '9001' }),
          session('ride', '2026-03-19', { externalId: '9002' })
        ])
        const { deletes } = await run(() => {})

        expect(['race', 'imported-race', 'ride'].filter(deletes)).toEqual(['ride'])
        expect(createdDays()).toEqual(['2026-03-18'])
      })

      it('replaces a race that was copied from a plan template', async () => {
        onCalendar([
          session('copied', '2026-03-19', { externalId: 'plan_abc', category: 'RACE_A' })
        ])
        const { deletes } = await run(() => {})

        expect(deletes('copied')).toBe(true)
      })

      it('takes nothing of the volume for a race that arrives meanwhile (CW-1479)', async () => {
        const rows: any[] = []
        onCalendar(rows)
        const { days, deletes } = await run(() => {
          rows.push(
            session('race', '2026-03-22', {
              externalId: '9000',
              category: 'RACE_A',
              managedBy: 'USER',
              durationSec: 400 * 60
            })
          )
        })

        expect(deletes('race')).toBe(false)
        expect(days.map(([date]: string[]) => date)).toEqual(compliantDays.map(({ date }) => date))
        expect(createdDays()).toHaveLength(compliantDays.length)
      })

      describe('sessions the athlete made or took over (CW-1519)', () => {
        const own = (values = {}) => session('own', '2026-03-18', { managedBy: 'USER', ...values })
        const prompt = async () => {
          const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
          return vi.mocked(generateStructuredAnalysis).mock.calls[0]![0]
        }

        it('plans around an open one, counts it and leaves it in its week', async () => {
          onCalendar([own()])
          const { days, saved, deletes } = await run(() => {})

          expect(await prompt()).toContain('- 2026-03-18: own (Run, 60min, 40 TSS) - KEEP THIS.')
          expect(createdDays()).toEqual(['2026-03-16'])
          expect(days).toContainEqual(['2026-03-18', 'own'])
          expect(saved.totalDuration).toBe((150 + 60) * 60)
          expect(deletes('own')).toBe(false)
          const { where } = vi.mocked(prisma.plannedWorkout.updateMany).mock.calls[0]![0] as any
          expect(where.id.notIn).toContain('own')
        })

        it('adds nothing beside one that was taken over meanwhile', async () => {
          const ride = session('ride', '2026-03-18')
          onCalendar([ride])
          const { deletes } = await run(() => {
            ride.managedBy = 'USER'
          })
          expect(createdDays()).toEqual(['2026-03-16'])
          expect(deletes('ride')).toBe(false)
        })

        it.each([
          ['runs before the generation', true, 0, false],
          ['starts meanwhile', false, 0, false],
          ['timed out', true, 3 * 60 * 60 * 1000, true]
        ])('keeps a session whose adjustment %s', async (_name, isEarly, age, isDeleted) => {
          const adjusted: any = session('ride', '2026-03-18')
          const start = () => {
            adjusted.structureGenerationRuns = [
              { startedAt: null, createdAt: new Date(Date.now() - age) }
            ]
          }
          if (isEarly) start()
          onCalendar([adjusted])
          const { deletes } = await run(start)
          expect(createdDays()).toEqual(['2026-03-16', ...(isDeleted ? ['2026-03-18'] : [])])
          expect(deletes('ride')).toBe(isDeleted)
        })

        it('adds a session on its day when the athlete asks for one', async () => {
          onCalendar([own()])
          const { days, deletes } = await run(() => {}, {
            userInstructions: 'Two sessions on Wednesday'
          })
          expect(await prompt()).toContain('except on 2026-03-18 if the User Instructions ask')
          expect(createdDays()).toEqual(['2026-03-16', '2026-03-18'])
          expect(days).toContainEqual(['2026-03-18', 'own'])
          expect(deletes('own')).toBe(false)
        })

        it('is not added again when the model repeats it on a day the athlete names', async () => {
          onCalendar([own({ title: 'Ride', type: 'Ride', durationSec: 150 * 60 })])
          const { days } = await run(() => {}, {
            userInstructions: 'Keep my Wednesday ride'
          })
          expect(createdDays()).toEqual(['2026-03-16'])
          expect(days.filter(([date]: string[]) => date === '2026-03-18')).toHaveLength(1)
        })

        it('is a full answer when every other day is taken too', async () => {
          const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
          onCalendar(
            [16, 17, 18, 19, 20, 21, 22].map((d) =>
              session(`own-${d}`, `2026-03-${d}`, { managedBy: 'USER', durationSec: 1200, tss: 10 })
            )
          )
          vi.mocked(generateStructuredAnalysis).mockImplementation((async (...args: any[]) =>
            args[3].operation === 'weekly_plan_instruction_check'
              ? { violations: [], setsLoad: false, wantsLess: false, requestedSports: [] }
              : {
                  days: [
                    {
                      ...compliantDays[0],
                      date: '2026-03-18',
                      title: 'own-18',
                      workoutType: 'Run',
                      durationMinutes: 20
                    }
                  ]
                }) as any)
          const result = await runGenerateWeeklyPlan({
            userId: 'user-1',
            trainingWeekId: 'week-1',
            userInstructions: 'Keep my Wednesday run'
          })
          expect(result.success).toBe(true)
        })

        it('stays as it is when the only correction is to add nothing (CW-1521)', async () => {
          const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
          onCalendar(
            [16, 17, 18, 19, 20, 21, 22].map((d) =>
              session(`own-${d}`, `2026-03-${d}`, { managedBy: 'USER', durationSec: 1200, tss: 10 })
            )
          )
          const repeated = {
            ...compliantDays[0],
            date: '2026-03-18',
            title: 'own-18',
            workoutType: 'Run',
            durationMinutes: 20
          }
          const answers = [
            { days: [{ ...repeated, title: 'Second run', durationMinutes: 45 }] },
            { violations: ['Wednesday has a second run.'], hasClearViolation: true },
            { days: [repeated] },
            { violations: [], hasClearViolation: false }
          ]
          vi.mocked(generateStructuredAnalysis).mockImplementation((async () =>
            answers.shift()) as any)
          const result = await runGenerateWeeklyPlan({
            userId: 'user-1',
            trainingWeekId: 'week-1',
            userInstructions: 'One session on Wednesday'
          })
          expect(result.success).toBe(true)
          expect(createdDays()).toEqual([])
          expect(answers).toEqual([])
        })

        it('takes no day for a note', async () => {
          onCalendar([own({ type: 'Note' })])
          await run(() => {})
          expect(createdDays()).toEqual(['2026-03-16', '2026-03-18'])
        })
      })

      it('keeps a session the athlete removed from the plan meanwhile', async () => {
        const removed = { ...session('removed', '2026-03-17'), trainingWeekId: 'week-1' as any }
        onCalendar([removed])
        const { deletes } = await run(() => {
          removed.trainingWeekId = null
        })

        expect(deletes('removed')).toBe(false)
      })

      it('keeps a session the athlete moved to another day', async () => {
        const moved = session('moved', '2026-03-17')
        onCalendar([moved])
        const { deletes, days } = await run(() => {
          moved.date = new Date('2026-03-19')
        })

        expect(deletes('moved')).toBe(false)
        expect(days).toContainEqual(['2026-03-19', 'moved'])
      })

      it('fits the new sessions next to one that was completed meanwhile', async () => {
        const open = session('open', '2026-03-17', { durationSec: 200 * 60 })
        onCalendar([open])
        const { saved } = await run(() => {
          open.completionStatus = 'COMPLETED'
        })

        expect(saved.planJson.days).toHaveLength(3)
        expect(saved.totalDuration).toBeLessThanOrEqual(300 * 1.2 * 60)
        const { data } = vi.mocked(prisma.plannedWorkout.createMany).mock.calls[0]![0] as any
        const minutes = data.reduce((sum: number, w: any) => sum + w.durationSec / 60, 0)
        expect(minutes).toBeLessThanOrEqual(160)
      })

      describe('notes (CW-1505)', () => {
        const createdDays = () => {
          const { data } = vi.mocked(prisma.plannedWorkout.createMany).mock.calls[0]![0] as any
          return data.map((w: any) => w.date.toISOString().slice(0, 10))
        }
        const bothDays = compliantDays.map(({ date }) => date)

        it.each([
          ['chosen', {}, ['note']],
          ['completed', { completed: true, completionStatus: 'COMPLETED' }, []],
          ['skipped', { completionStatus: 'SKIPPED' }, []]
        ])('keeps a %s note and plans its day', async (_name, values, anchorWorkoutIds) => {
          const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
          const fields = { category: 'Note', type: 'Ride', durationSec: 200 * 60, ...values }
          onCalendar([
            session('note', '2026-03-16', fields),
            session('other', '2026-03-16', { type: 'Ride' })
          ])
          const { deletes, saved } = await run(() => {}, { anchorWorkoutIds })

          expect(createdDays()).toEqual(bothDays)
          expect(['note', 'other'].filter(deletes)).toEqual(['other'])
          expect(saved.workoutCount).toBe(2)
          expect(saved.totalDuration).toBe(300 * 60)
          const prompt = vi.mocked(generateStructuredAnalysis).mock.calls[0]![0] as string
          expect(prompt).toContain('LOCKED/ANCHOR WORKOUTS (DO NOT CHANGE OR REPLACE):\nNone')
        })

        it('keeps one that is completed or added meanwhile and plans its day', async () => {
          const note = session('note', '2026-03-16', { type: 'Note' })
          const rows = [note]
          onCalendar(rows)
          const { deletes, days } = await run(() => {
            note.completionStatus = 'COMPLETED'
            rows.push(session('added', '2026-03-18', { type: 'Note' }))
          })

          expect(createdDays()).toEqual(bothDays)
          expect(['note', 'added'].filter(deletes)).toEqual([])
          expect(days.map(([, title]: string[]) => title)).toEqual(['Ride', 'Ride'])
        })

        it('still locks the day of a session next to a note', async () => {
          onCalendar([
            session('note', '2026-03-16', { type: 'Note' }),
            session('done', '2026-03-16', { completed: true })
          ])
          const { deletes } = await run(() => {})
          expect(createdDays()).toEqual(['2026-03-18'])
          expect(['note', 'done'].filter(deletes)).toEqual([])
        })
      })

      it('starts around a workout the athlete adds, in the times saved by then', async () => {
        const { availabilityRepository } =
          await import('../../../server/utils/repositories/availabilityRepository')
        const monday = (startTime: string) =>
          [{ dayOfWeek: 1, slots: [{ startTime, duration: 300 }] }] as any
        vi.mocked(availabilityRepository.getFullSchedule)
          .mockResolvedValueOnce(monday('07:00'))
          .mockResolvedValueOnce(monday('08:00'))
        const rows: any[] = []
        onCalendar(rows)
        await run(
          () => {
            rows.push(session('own', '2026-03-16', { managedBy: 'USER', startTime: '08:00' }))
          },
          // Their day only gets another session when they ask for it.
          { userInstructions: 'Another ride on Monday' }
        )

        const { data } = vi.mocked(prisma.plannedWorkout.createMany).mock.calls[0]![0] as any
        expect(data[0].startTime).toBe('09:00')
      })

      it('adds nothing on a day that was closed meanwhile', async () => {
        const { availabilityRepository } =
          await import('../../../server/utils/repositories/availabilityRepository')
        vi.mocked(availabilityRepository.getFullSchedule)
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([
            { dayOfWeek: 1, slots: [], morning: false, afternoon: false, evening: false }
          ] as any)
        const { days } = await run(() => {})

        expect(createdDays()).toEqual(['2026-03-18'])
        expect(days).toEqual([['2026-03-18', 'Ride']])
      })

      it('keeps yesterday when it runs past midnight', async () => {
        vi.setSystemTime(new Date('2026-03-16T23:59:00Z'))
        onCalendar([session('monday', '2026-03-16'), session('tuesday', '2026-03-17')])
        const { deletes } = await run(() => vi.setSystemTime(new Date('2026-03-17T00:01:00Z')))

        expect(['monday', 'tuesday'].filter(deletes)).toEqual(['tuesday'])
        expect(createdDays()).toEqual(['2026-03-18'])
      })

      it('keeps the week when no session of the answer fits a day that is still open (CW-1538)', async () => {
        const { availabilityRepository } =
          await import('../../../server/utils/repositories/availabilityRepository')
        const closed = (dayOfWeek: number) => ({
          dayOfWeek,
          slots: [],
          morning: false,
          afternoon: false,
          evening: false
        })
        vi.mocked(availabilityRepository.getFullSchedule)
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([closed(1), closed(3)] as any)
        onCalendar([session('friday', '2026-03-20')])
        const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
        vi.mocked(generateStructuredAnalysis).mockResolvedValue({
          days: structuredClone(compliantDays)
        } as any)

        await expect(
          runGenerateWeeklyPlan({ userId: 'user-1', trainingWeekId: 'week-1' })
        ).resolves.toEqual({ success: false, reason: 'NO_WORKOUTS_GENERATED' })
        expect(prisma.plannedWorkout.deleteMany).not.toHaveBeenCalled()
        expect(prisma.weeklyTrainingPlan.create).not.toHaveBeenCalled()
      })

      it('saves nothing when the last day of the week ends meanwhile', async () => {
        const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
        vi.setSystemTime(new Date('2026-03-22T23:59:00Z'))
        onCalendar([session('sunday', '2026-03-22')])
        vi.mocked(generateStructuredAnalysis).mockImplementation(async () => {
          vi.setSystemTime(new Date('2026-03-23T00:01:00Z'))
          return { days: [day('2026-03-22', 60)], weekSummary: 's', totalTSS: 50 } as any
        })

        await expect(
          runGenerateWeeklyPlan({ userId: 'user-1', trainingWeekId: 'week-1' })
        ).resolves.toMatchObject({ success: false, reason: 'NO_DAYS_LEFT' })
        expect(prisma.plannedWorkout.deleteMany).not.toHaveBeenCalled()
        expect(prisma.weeklyTrainingPlan.create).not.toHaveBeenCalled()
      })

      it('counts every recording of a session, also one added meanwhile', async () => {
        const { workoutRepository } =
          await import('../../../server/utils/repositories/workoutRepository')
        const first = { id: 'a', title: 'Ride', type: 'Run', durationSec: 1800, tss: 30 }
        const brick = session('brick', '2026-03-16', { completedWorkouts: [first] })
        onCalendar([brick])
        vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce([
          { ...first, date: new Date('2026-03-16T08:00:00Z'), plannedWorkoutId: 'brick' }
        ] as any)
        const { saved } = await run(() => {
          brick.completedWorkouts = [
            first,
            { ...first, id: 'b', durationSec: 2700, tss: 45 }
          ] as any
        })

        expect(saved.planJson.days[0]).toMatchObject({ durationMinutes: 75, targetTSS: 75 })
      })

      it('counts a session that was recorded meanwhile with its recording', async () => {
        const done = session('done', '2026-03-16')
        onCalendar([done])
        const { days, saved } = await run(() => {
          done.completedWorkouts = [
            { id: 'activity', durationSec: 1800, tss: null, trainingLoad: 25 }
          ] as any
        })

        expect(days[0]).toEqual(['2026-03-16', 'done'])
        expect(saved.totalTSS).toBe(25 + 50)
      })
    })

    it('counts a completed session with the load of its recording (CW-1450)', async () => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      const { workoutRepository } =
        await import('../../../server/utils/repositories/workoutRepository')
      const recorded = {
        title: 'Recorded',
        date: new Date('2026-03-16T08:00:00Z'),
        durationSec: 3600,
        tss: null,
        trainingLoad: 80,
        plannedWorkoutId: 'done'
      }
      onCalendar([
        {
          id: 'done',
          date: new Date('2026-03-16'),
          title: 'Done',
          type: 'Ride',
          durationSec: 3600,
          tss: 30,
          completed: true,
          completedWorkouts: [recorded]
        }
      ])
      vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce([recorded] as any)
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({
        days: [day('2026-03-18', 60, 20)],
        weekSummary: 's',
        totalTSS: 20
      } as any)

      await runGenerateWeeklyPlan({ userId: 'user-1', trainingWeekId: 'week-1' })

      const saved = vi.mocked(prisma.weeklyTrainingPlan.create).mock.calls[0]![0].data as any
      expect(saved.totalTSS).toBe(100)
    })

    it('counts the time to a race from the first day of a week planned in advance (CW-1451)', async () => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({ days: compliantDays } as any)
      vi.mocked(prisma.goal.findMany).mockResolvedValue([
        {
          type: 'EVENT',
          priority: 'HIGH',
          title: 'Spring race',
          targetDate: new Date('2026-06-19'),
          eventDate: new Date('2026-06-19'),
          events: []
        }
      ] as any)

      await runGenerateWeeklyPlan({ userId: 'user-1', startDate: '2026-06-15', daysToPlan: 7 })

      const prompt = vi.mocked(generateStructuredAnalysis).mock.calls[0]![0]
      expect(prompt).toContain('RECOMMENDED PHASE: SPECIALTY/PEAK')
      expect(prompt).toContain('Timeline: 4 days remaining from 2026-06-15')
      expect(prompt).toContain('(4 days from 2026-06-15)')
    })

    describe('what of the answer reaches the calendar', () => {
      const run = async (answers: any[], payload = {}, plan = {}, check = {}) => {
        const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
        const generate = vi.mocked(generateStructuredAnalysis)
        generate.mockReset()
        let call = 0
        generate.mockImplementation((async (...args: any[]) => {
          if (args[3].operation === 'weekly_plan_instruction_check') {
            if (check instanceof Error) throw check
            return { violations: [], setsLoad: false, requestedSports: [], ...check }
          }
          const answer = answers[Math.min(call++, answers.length - 1)]
          const days = typeof answer === 'function' ? answer() : answer
          return { days: structuredClone(days), weekSummary: 's', totalTSS: 999 }
        }) as any)
        vi.mocked(prisma.trainingWeek.findUnique).mockResolvedValue({
          ...trainingWeek,
          ...plan,
          block: { ...trainingWeek.block, plan: { ...trainingWeek.block.plan, ...plan } }
        } as any)
        const result = await runGenerateWeeklyPlan({
          userId: 'user-1',
          trainingWeekId: 'week-1',
          ...payload
        })
        return {
          result,
          generate,
          created: vi
            .mocked(prisma.plannedWorkout.createMany)
            .mock.calls.flatMap(([args]: any) => args.data) as any[],
          saved: vi.mocked(prisma.weeklyTrainingPlan.create).mock.calls[0]?.[0].data as any
        }
      }
      const restDay = { ...day('2026-03-16', 0, 0), workoutType: 'Rest', title: 'Rest' }

      const unavailableTuesday = async () => {
        const { availabilityRepository } =
          await import('../../../server/utils/repositories/availabilityRepository')
        vi.mocked(availabilityRepository.getFullSchedule).mockResolvedValueOnce([
          { dayOfWeek: 2, slots: [], morning: false, afternoon: false, evening: false }
        ] as any)
      }
      const week = [day('2026-03-16', 60), day('2026-03-17', 60), day('2026-03-18', 60)]
      const dates = (created: any[]) => created.map((w) => w.date.toISOString().slice(0, 10))

      it('adds nothing on a day without training time, unless the athlete names it', async () => {
        await unavailableTuesday()
        const unnamed = await run([week], { userInstructions: 'Keep it easy' })
        expect(dates(unnamed.created)).toEqual(['2026-03-16', '2026-03-18'])
        expect(unnamed.saved.planJson.days).toHaveLength(2)

        vi.mocked(prisma.plannedWorkout.createMany).mockClear()
        await unavailableTuesday()
        const named = await run([week], { userInstructions: 'I can ride on Tuesday after all' })
        expect(dates(named.created)).toContain('2026-03-17')

        vi.mocked(prisma.plannedWorkout.createMany).mockClear()
        await unavailableTuesday()
        const negated = await run([week], { userInstructions: 'Not on Tuesday' })
        expect(dates(negated.created)).toEqual(['2026-03-16', '2026-03-18'])
      })

      it('adds nothing on a sick or injured day and names the holiday', async () => {
        const note = (category: string, start: string, end = start) => ({
          category,
          title: category.toLowerCase(),
          startDate: new Date(start),
          endDate: new Date(end)
        })
        vi.mocked(prisma.calendarNote.findMany).mockResolvedValue([
          note('HOLIDAY', '2026-03-16', '2026-03-22'),
          note('INJURED', '2026-03-17')
        ] as any)

        const { created, generate } = await run([week], { userInstructions: 'Ride on Tuesday' })

        expect(dates(created)).toEqual(['2026-03-16', '2026-03-18'])
        const prompt = generate.mock.calls[0]![0]
        expect(prompt).toContain('- HOLIDAY, 2026-03-16 to 2026-03-22: holiday')
        expect(prompt).toContain('- INJURED, 2026-03-17: injured')
        vi.mocked(prisma.calendarNote.findMany).mockResolvedValue([])
      })

      it.each([
        ['no days', []],
        ['only rest days', [restDay]]
      ])('keeps the existing workouts after two answers with %s', async (_name, days) => {
        const { result, generate } = await run([days])

        expect(result).toEqual({ success: false, reason: 'NO_WORKOUTS_GENERATED' })
        expect(generate).toHaveBeenCalledTimes(2)
        expect(prisma.plannedWorkout.deleteMany).not.toHaveBeenCalled()
      })

      it('saves a week of rest when the athlete gave instructions', async () => {
        const { result } = await run(
          [[restDay]],
          { userInstructions: 'I am ill, only rest' },
          {},
          { asksForRest: true }
        )
        expect(result.success).toBe(true)
      })

      it.each([
        ['no days', []],
        ['only rest days', [restDay]]
      ])('takes %s only for instructions that ask for rest', async (_name, days) => {
        const noTargets = { volumeTargetMinutes: null, tssTarget: null }
        const other = await run([days], { userInstructions: 'Use short workout titles' }, noTargets)
        expect(other.result).toEqual({ success: false, reason: 'NO_WORKOUTS_GENERATED' })
        // The check knows better than single words.
        const notRest = await run([days], { userInstructions: 'No long titles' }, noTargets, {
          asksForRest: false
        })
        expect(notRest.result).toEqual({ success: false, reason: 'NO_WORKOUTS_GENERATED' })
        expect(prisma.plannedWorkout.deleteMany).not.toHaveBeenCalled()
      })

      it.each([
        ['fails', [[restDay]]],
        ['is skipped for an empty first answer', [[], [restDay]]]
      ])('takes no rest on some days for a week of rest when the check %s', async (_n, answers) => {
        const noTargets = { volumeTargetMinutes: null, tssTarget: null }
        const failing = new Error('timeout')
        const some = { userInstructions: 'No running, and rest on Monday' }
        expect((await run(answers, some, noTargets, failing)).result).toEqual({
          success: false,
          reason: 'NO_WORKOUTS_GENERATED'
        })
        expect(prisma.plannedWorkout.deleteMany).not.toHaveBeenCalled()
      })

      it('takes clear words for a week of rest when the check fails', async () => {
        const all = { userInstructions: 'No training at all this week' }
        const noTargets = { volumeTargetMinutes: null, tssTarget: null }
        const { result } = await run([[restDay]], all, noTargets, new Error('timeout'))
        expect(result.success).toBe(true)
      })

      it.each([
        ['fails', new Error('timeout')],
        ['answers without saying so', {}]
      ])('keeps the week when the rest is for another one and the check %s', async (_n, check) => {
        const noTargets = { volumeTargetMinutes: null, tssTarget: null, weekNumber: 2 }
        const later = { userInstructions: 'Week 4 off' }
        expect((await run([[restDay]], later, noTargets, check)).result).toEqual({
          success: false,
          reason: 'NO_WORKOUTS_GENERATED'
        })
        expect(prisma.plannedWorkout.deleteMany).not.toHaveBeenCalled()

        const own = { userInstructions: 'Week 2 off' }
        expect((await run([[restDay]], own, noTargets, check)).result.success).toBe(true)
      })

      it('saves a week of rest that was asked for next to a weekly target', async () => {
        const { result } = await run(
          [[restDay]],
          { userInstructions: 'Estoy enfermo' },
          {},
          { asksForRest: true, wantsLess: false }
        )
        expect(result.success).toBe(true)
      })

      it('saves a week of rest for a reason in any language', async () => {
        for (const answers of [[[restDay]], [[], [restDay]]]) {
          const { result } = await run(
            answers,
            { userInstructions: 'Estoy enfermo' },
            { volumeTargetMinutes: null, tssTarget: null },
            { asksForRest: true }
          )
          expect(result.success).toBe(true)
        }
      })

      it('counts only the days of the week', async () => {
        const { created, saved } = await run(
          [[day('2026-03-16', 60), day('2026-03-23', 90, 80)]],
          {},
          { volumeTargetMinutes: 90 }
        )

        expect(created).toHaveLength(1)
        expect(saved).toMatchObject({ workoutCount: 1, totalDuration: 3600, totalTSS: 50 })
        expect(saved.planJson.days).toHaveLength(1)
      })

      describe('an answer that can not replace a week (CW-1516)', () => {
        const kept = { success: false, reason: 'NO_WORKOUTS_GENERATED' }
        const short = [day('2026-03-16', 15, 10)]

        it('keeps the existing workouts after two answers far below the target', async () => {
          const { result, generate } = await run([short])

          expect(result).toEqual(kept)
          expect(generate).toHaveBeenCalledTimes(2)
          expect(generate.mock.calls[1]![0]).toContain('YOUR PREVIOUS RESPONSE WAS INCOMPLETE')
          expect(prisma.plannedWorkout.deleteMany).not.toHaveBeenCalled()
        })

        it('takes the complete second answer', async () => {
          const { created } = await run([short, compliantDays])
          expect(created).toHaveLength(2)
        })

        it.each([
          ['a recovery week', {}, { isRecovery: true }],
          ['a taper', {}, { block: { type: 'PEAK' } }]
        ])('accepts %s at once', async (_name, payload, { block, ...plan }: any) => {
          const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
          const generate = vi.mocked(generateStructuredAnalysis).mockReset()
          generate.mockResolvedValue({ days: structuredClone(short) } as any)
          vi.mocked(prisma.trainingWeek.findUnique).mockResolvedValue({
            ...trainingWeek,
            ...plan,
            block: { ...trainingWeek.block, ...block }
          } as any)
          const result = await runGenerateWeeklyPlan({
            userId: 'user-1',
            trainingWeekId: 'week-1',
            ...payload
          })
          expect(result.success).toBe(true)
          expect(generate).toHaveBeenCalledOnce()
        })

        it('accepts the last two days of a week and a week with a sick day', async () => {
          vi.setSystemTime(new Date('2026-03-21T08:00:00Z'))
          const late = await run([[day('2026-03-22', 15, 10)]])
          expect(late.result.success).toBe(true)
          expect(late.generate).toHaveBeenCalledOnce()

          vi.setSystemTime(new Date('2026-02-01T12:00:00Z'))
          const sick = { category: 'SICK', title: '', startDate: new Date('2026-03-20') }
          vi.mocked(prisma.calendarNote.findMany).mockResolvedValue([sick] as any)
          const ill = await run([short])
          vi.mocked(prisma.calendarNote.findMany).mockResolvedValue([])
          expect(ill.result.success).toBe(true)
        })

        it('accepts a light week when the athlete may have asked for it', async () => {
          const { result } = await run([short], { userInstructions: 'Max 20 minutes this week' })
          expect(result.success).toBe(true)
        })

        it('accepts a light week when what the athlete wrote about themselves can explain it', async () => {
          const { getUserAiSettings } = await import('../../../server/utils/ai-user-settings')
          vi.mocked(getUserAiSettings).mockResolvedValueOnce({
            aiContext: 'I only have time for one short ride a week'
          } as any)
          const { result } = await run([short])
          expect(result.success).toBe(true)
        })

        it('takes a light second answer when the first one ignored that less was asked for', async () => {
          const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
          const generate = vi.mocked(generateStructuredAnalysis).mockReset()
          const answers = [compliantDays, short]
          generate.mockImplementation((async (...args: any[]) =>
            args[3].operation === 'weekly_plan_instruction_check'
              ? { violations: ['Too much'], setsLoad: false, wantsLess: true, requestedSports: [] }
              : { days: structuredClone(answers.shift()) }) as any)
          vi.mocked(prisma.trainingWeek.findUnique).mockResolvedValue(trainingWeek as any)
          await runGenerateWeeklyPlan({
            userId: 'user-1',
            trainingWeekId: 'week-1',
            userInstructions: 'I am tired, only something short'
          })
          const [args] = vi.mocked(prisma.plannedWorkout.createMany).mock.calls[0]! as any
          expect(args.data.map((w: any) => w.durationSec / 60)).toEqual([15])
        })

        it.each([
          ['nearly the whole load', 365],
          ['most of the load', 340]
        ])('saves the week next to a locked session with %s', async (_name, tss) => {
          onCalendar([
            {
              id: 'race',
              date: new Date('2026-03-16'),
              title: 'Hard ride',
              type: 'Ride',
              durationSec: 7200,
              tss
            }
          ])
          const { result } = await run(
            [[day('2026-03-18', 90, 90), day('2026-03-20', 90, 90)]],
            { anchorWorkoutIds: ['race'] },
            { updatedAt: new Date('2027-01-02') }
          )
          expect(result.success).toBe(true)
        })

        it('saves a long and very easy week that was fitted to its low TSS target', async () => {
          const { result } = await run(
            [[day('2026-03-16', 180, 150), day('2026-03-18', 180, 150)]],
            {},
            { volumeTargetMinutes: 360, tssTarget: 40, updatedAt: new Date('2027-01-02') }
          )
          expect(result.success).toBe(true)
        })

        it('keeps the existing workouts when a session stays far over the load', async () => {
          const { result, generate } = await run(
            [[day('2026-03-16', 15, 900)]],
            {},
            {
              volumeTargetMinutes: 60
            }
          )
          expect(result).toEqual(kept)
          expect(generate).toHaveBeenCalledTimes(2)
          expect(prisma.plannedWorkout.deleteMany).not.toHaveBeenCalled()
        })
      })

      it('holds a low TSS target that the athlete chose (CW-1516)', async () => {
        const { created, generate } = await run(
          [[day('2026-03-16', 180, 150), day('2026-03-18', 180, 150)]],
          {},
          { volumeTargetMinutes: 360, tssTarget: 100, updatedAt: new Date('2027-01-02') }
        )
        expect(generate).toHaveBeenCalledTimes(2)
        expect(created.reduce((sum, w) => sum + w.tss, 0)).toBeLessThanOrEqual(150)
      })

      describe('limits from recent training (CW-1534)', () => {
        const run60 = { type: 'Run', date: new Date('2026-01-28'), durationSec: 3600, tss: 60 }
        const withoutPlan = { trainingWeekId: undefined, startDate: new Date('2026-03-16') }
        const long = (date: string, minutes: number) => ({
          ...day(date, minutes, minutes),
          workoutType: 'Run'
        })
        const minutes = (created: any[]) => created.map((w) => w.durationSec / 60)
        beforeEach(() => {
          // The week starts tomorrow.
          vi.setSystemTime(new Date('2026-03-15T08:00:00Z'))
          vi.mocked(prisma.workout.findMany).mockResolvedValue([
            { ...run60, date: new Date('2026-03-10') }
          ] as any)
        })

        it('shortens a run that is far longer than any recent one', async () => {
          const { created, generate } = await run(
            [[long('2026-03-16', 60), long('2026-03-18', 180)]],
            {},
            { volumeTargetMinutes: 240 }
          )
          expect(generate.mock.calls[0]![0]).toContain('no run lasts longer than 75 minutes')
          expect(generate.mock.calls[1]![0]).toContain('no run may last longer than 75 minutes')
          expect(minutes(created)).toEqual([60, 75])
          expect(created[1].tss).toBe(75)
        })

        it('puts recovery before the phase and the target of the plan (CW-1635)', async () => {
          vi.mocked(loadRecoveryState).mockResolvedValueOnce({
            events: [],
            fitness: { ctl: 45, atl: 94, tsb: -49, day: null } as any,
            need: { reason: 'severe fatigue', share: 0.5, isRestFine: true }
          })
          const rides = ['03-10', '03-03', '02-24', '02-17'].map((d) => ({
            ...run60,
            type: 'Ride',
            durationSec: 36000,
            tss: 500,
            date: new Date(`2026-${d}`)
          }))
          vi.mocked(prisma.workout.findMany).mockImplementation((async ({ where }: any) =>
            where.date?.gt ? rides : []) as any)
          const { created, generate } = await run(
            [['16', '17', '19', '21'].map((d) => day(`2026-03-${d}`, 150, 120))],
            {},
            { volumeTargetMinutes: 600, tssTarget: 500 }
          )
          const prompt = generate.mock.calls[0]![0]
          expect(prompt).toContain('CURRENT PHASE: RECOVERY FIRST, because of severe fatigue')
          expect(prompt).not.toContain('Focus strictly on')
          expect(prompt).toContain('to 300 minutes, TSS 250')
          expect(prompt).not.toContain('BACK AFTER A BREAK')
          const total = minutes(created).reduce((sum, m) => sum + m, 0)
          expect(total).toBeGreaterThan(200)
          expect(total).toBeLessThanOrEqual(345)
        })

        it('takes a week of rest for an answer while the athlete is ill (CW-1635)', async () => {
          vi.mocked(loadRecoveryState).mockResolvedValueOnce({
            events: [],
            fitness: { ctl: 0, atl: 0, tsb: 0, day: null } as any,
            need: { reason: 'a recent illness', share: 0.6, isRestFine: true }
          })
          const rest = ['16', '17', '18', '19', '20', '21', '22'].map((d) => ({
            ...day(`2026-03-${d}`, 0, 0),
            workoutType: 'Rest'
          }))
          const { generate, result } = await run([rest], {}, { volumeTargetMinutes: 240 })
          expect(generate).toHaveBeenCalledTimes(1)
          expect(result).toMatchObject({ success: true })
        })

        it('only lets the answer use the dates of the planned week (CW-1643)', async () => {
          const { generate } = await run([[day('2026-03-17', 60, 50)]])
          const { date } = (generate.mock.calls[0]![1] as any).properties.days.items.properties
          expect(date.enum).toHaveLength(7)
          expect(date.enum).toContain('2026-03-17')
          expect(date.enum.every((d: string) => d.startsWith('2026-03-'))).toBe(true)
        })

        it('lets it repeat a session of a day that is over, which adds nothing (CW-1643)', async () => {
          vi.setSystemTime(new Date('2026-03-18T08:00:00Z'))
          const { created, generate } = await run([
            [day('2026-03-16', 60, 50), day('2026-03-19', 60, 50)]
          ])
          const { date } = (generate.mock.calls[0]![1] as any).properties.days.items.properties
          expect(date.enum).toContain('2026-03-16')
          expect(created.map((w: any) => w.date)).toEqual([new Date('2026-03-19')])
        })

        it('does not lift the lowered target for a wish while the athlete is ill (CW-1635)', async () => {
          vi.mocked(loadRecoveryState).mockResolvedValueOnce({
            events: [],
            fitness: { ctl: 0, atl: 0, tsb: 0, day: null } as any,
            need: { reason: 'a recent illness', share: 0.6, isRestFine: true }
          })
          const { created } = await run(
            [['16', '17', '19', '21'].map((d) => day(`2026-03-${d}`, 150, 120))],
            { userInstructions: 'A big week, please' },
            { volumeTargetMinutes: 600, tssTarget: 500 },
            { asksForBigWeek: true, setsLoad: true }
          )
          expect(minutes(created).reduce((sum, m) => sum + m, 0)).toBeLessThan(400)
        })

        describe('after a break', () => {
          const target = {
            volumeTargetMinutes: 600,
            tssTarget: 500,
            updatedAt: new Date('2027-01-02')
          }
          const answer = ['16', '17', '19', '21'].map((d) => ({
            ...day(`2026-03-${d}`, 150, 120)
          }))
          const total = (created: any[]) => minutes(created).reduce((sum, m) => sum + m, 0)
          beforeEach(() => {
            const ride = { ...run60, type: 'Ride', durationSec: 36000, tss: 500 }
            const rides = ['02-24', '02-17', '02-10', '02-03'].map((d) => ({
              ...ride,
              date: new Date(`2026-${d}`)
            }))
            // Only the look at the last weeks finds them, none was done in the planned week.
            vi.mocked(prisma.workout.findMany).mockImplementation((async ({ where }: any) =>
              where.date?.gt ? rides : []) as any)
          })

          it('lowers the target of the week and says so', async () => {
            const { created, generate } = await run([answer], {}, target)
            const [prompt, feedback] = generate.mock.calls.map(([text]) => text)
            expect(prompt).toContain('BACK AFTER A BREAK')
            expect(prompt).toContain('to 360 minutes, TSS 300')
            expect(prompt).toContain(
              'about 300, as set by the master plan and lowered after a break'
            )
            expect(feedback).toContain('the volume target is 360 minutes')
            expect(total(created)).toBeGreaterThan(340)
            expect(total(created)).toBeLessThanOrEqual(400)
          })

          it('keeps the target of the plan when the athlete asks for a big week', async () => {
            const wish = { userInstructions: 'A big week, please' }
            const big = await run([answer], wish, target, { asksForBigWeek: true })
            expect(total(big.created)).toBe(600)
          })

          it.each([
            ['lowers', false, 180],
            ['keeps, for a big week,', true, 300]
          ])(
            '%s a target that changes while the model answers',
            async (_n, asksForBigWeek, tss) => {
              const change = () => {
                vi.mocked(prisma.trainingWeek.findUnique).mockResolvedValue({
                  ...trainingWeek,
                  ...target,
                  tssTarget: 200
                } as any)
                return answer.map((d) => ({ ...d, durationMinutes: 90, targetTSS: 75 }))
              }
              const wish = { userInstructions: 'My wish' }
              const { created } = await run([change], wish, target, { asksForBigWeek })
              const load = created.reduce((sum, w) => sum + w.tss, 0)
              expect(load).toBeLessThanOrEqual(tss)
              expect(load).toBeGreaterThan(tss - 30)
            }
          )
        })

        it('limits a week without targets of a plan', async () => {
          const { created, generate } = await run([overBudgetDays], withoutPlan)
          expect(generate).toHaveBeenCalledTimes(2)
          expect(generate.mock.calls[1]![0]).toContain('the limit is 240 minutes')
          const total = minutes(created).reduce((sum, m) => sum + m, 0)
          expect(total).toBeLessThanOrEqual(240)
          expect(created).toHaveLength(3)
        })

        it('keeps every session that fits after shortening, next to an hour that is done', async () => {
          const days = ['16', '17', '18', '19', '20'].map((d) => day(`2026-03-${d}`, 70))
          const { created } = await run([days], withoutPlan)
          expect(minutes(created)).toEqual([35, 35, 35, 35, 35])
        })

        it.each([
          ['far above', 600, 50, 0],
          ['just below', 230, 50, 0],
          ['next to other training just below', 230, 50, 200],
          ['in load just below', 60, 280, 0]
        ])(
          'adds nothing, and does not fail, when kept sessions are %s the limit',
          async (_name, kept, tss, extra) => {
            vi.setSystemTime(new Date('2026-03-17T20:00:00Z'))
            vi.mocked(prisma.workout.findMany).mockResolvedValue([
              { ...run60, durationSec: extra * 60, date: new Date('2026-03-17'), tss: extra / 2 }
            ] as any)
            onCalendar([{ ...lockedOn('2026-03-18', kept), tss }])
            const hard = { ...day('2026-03-20', 60, 100), intensity: 'hard' }
            const { result, created } = await run([[hard]], {
              ...withoutPlan,
              anchorWorkoutIds: ['locked-2026-03-18']
            })
            expect(result.success).toBe(true)
            expect(created).toEqual([])
          }
        )

        it.each([
          ['alone', []],
          ['next to a rest day', [{ ...day('2026-03-21', 0, 0), workoutType: 'Rest' }]]
        ])('keeps the schedule when an impossible load %s fits nowhere', async (_name, others) => {
          onCalendar([{ ...lockedOn('2026-03-18', 60), tss: 100 }])
          const { result } = await run([[day('2026-03-20', 60, 900), ...others]], {
            ...withoutPlan,
            anchorWorkoutIds: ['locked-2026-03-18']
          })
          expect(result.success).toBe(false)
          expect(prisma.plannedWorkout.deleteMany).not.toHaveBeenCalled()
        })

        it('counts the load that a session gets with its shortest duration', async () => {
          onCalendar([{ ...lockedOn('2026-03-18', 60), tss: 280 }])
          const hard = { ...day('2026-03-20', 10, 6), intensity: 'very_hard' }
          const { result, created } = await run([[hard]], {
            ...withoutPlan,
            anchorWorkoutIds: ['locked-2026-03-18']
          })
          expect(result.success).toBe(true)
          // 25 TSS more would be over the limit of 300.
          expect(created).toEqual([])
        })

        it.each([
          ['keeps', 'an ordinary week', null, false],
          ['replaces', 'a week with a holiday', 'HOLIDAY', true],
          ['replaces', 'a week with an illness', 'SICK', true]
        ])(
          '%s the schedule of %s when the answer only has rest',
          async (_n, _w, category, saved) => {
            if (category) {
              const note = { category, title: '', startDate: new Date('2026-03-18') }
              vi.mocked(prisma.calendarNote.findMany).mockResolvedValue([note] as any)
            }
            const { result, generate } = await run([[restDay]], withoutPlan)
            vi.mocked(prisma.calendarNote.findMany).mockResolvedValue([])
            expect(result.success).toBe(saved)
            expect(generate).toHaveBeenCalledTimes(saved ? 1 : 2)
            expect(prisma.plannedWorkout.deleteMany).toHaveBeenCalledTimes(saved ? 1 : 0)
          }
        )

        it('names what is left next to finished training', async () => {
          vi.setSystemTime(new Date('2026-03-18T08:00:00Z'))
          vi.mocked(prisma.workout.findMany).mockResolvedValue([
            { ...run60, durationSec: 100 * 60, tss: 90, date: new Date('2026-03-17') }
          ] as any)
          const { created, generate } = await run([[day('2026-03-20', 180)]], withoutPlan)
          expect(generate.mock.calls[0]![0]).toContain('stay below 140 minutes and 210 TSS')
          expect(minutes(created)).toEqual([140])
        })

        it.each([
          ['a long run', { asksForBigWeek: false, asksForLongRun: true }, [180]],
          ['a big week', { asksForBigWeek: true, asksForLongRun: false }, [75]],
          ['a short ride', { asksForBigWeek: false, asksForLongRun: false }, [75]]
        ])('lifts only the limit that a wish is about: %s', async (_name, wish, expected) => {
          const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
          vi.mocked(generateStructuredAnalysis).mockReset()
          vi.mocked(generateStructuredAnalysis).mockImplementation((async (...args: any[]) =>
            args[3].operation === 'weekly_plan_instruction_check'
              ? { violations: [], setsLoad: true, requestedSports: [], ...wish }
              : { days: [long('2026-03-18', 180)], weekSummary: 's', totalTSS: 180 }) as any)
          await runGenerateWeeklyPlan({
            userId: 'user-1',
            userInstructions: 'The wish',
            ...withoutPlan
          })
          const { data } = vi.mocked(prisma.plannedWorkout.createMany).mock.calls[0]![0] as any
          expect(minutes(data)).toEqual(expected)
        })

        it('keeps the week within its limit next to a wish for a short ride', async () => {
          const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
          vi.mocked(generateStructuredAnalysis).mockReset()
          vi.mocked(generateStructuredAnalysis).mockImplementation((async (...args: any[]) =>
            args[3].operation === 'weekly_plan_instruction_check'
              ? { violations: [], setsLoad: true, requestedSports: [] }
              : { days: structuredClone(overBudgetDays), weekSummary: 's', totalTSS: 9 }) as any)
          await runGenerateWeeklyPlan({
            userId: 'user-1',
            userInstructions: 'A ride of 45 minutes on Tuesday',
            ...withoutPlan
          })
          const { data } = vi.mocked(prisma.plannedWorkout.createMany).mock.calls[0]![0] as any
          const total = minutes(data).reduce((sum: number, m: number) => sum + m, 0)
          expect(total).toBeLessThanOrEqual(240)
        })

        it('leaves an hour when the finished training reaches the limit', async () => {
          vi.setSystemTime(new Date('2026-03-18T08:00:00Z'))
          vi.mocked(prisma.workout.findMany).mockResolvedValue([
            { ...run60, durationSec: 240 * 60, tss: 200, date: new Date('2026-03-17') }
          ] as any)
          const { created, generate } = await run([[day('2026-03-20', 180)]], withoutPlan)
          expect(generate.mock.calls[0]![0]).toContain('stay below 60 minutes and')
          expect(minutes(created)).toEqual([60])
        })

        it('leaves a load of 50 when the finished training was hard', async () => {
          vi.setSystemTime(new Date('2026-03-18T08:00:00Z'))
          vi.mocked(prisma.workout.findMany).mockResolvedValue([
            { ...run60, durationSec: 100 * 60, tss: 300, date: new Date('2026-03-17') }
          ] as any)
          const { created, generate } = await run([[day('2026-03-20', 120, 100)]], withoutPlan)
          expect(generate.mock.calls[0]![0]).toMatch(/stay below \d+ minutes and 50 TSS/)
          expect(created[0].tss).toBeLessThanOrEqual(50)
        })

        it('counts what is finished while the model answers', async () => {
          vi.setSystemTime(new Date('2026-03-18T08:00:00Z'))
          const done = { ...run60, date: new Date('2026-03-10') }
          vi.mocked(prisma.workout.findMany)
            .mockResolvedValueOnce([] as any)
            .mockResolvedValueOnce([done] as any)
            .mockResolvedValue([{ ...done, durationSec: 240 * 60, tss: 150 }] as any)
          const { created } = await run([[day('2026-03-20', 180)]], withoutPlan)
          expect(minutes(created)).toEqual([60])
        })

        describe('sessions that the athlete asked for one by one', () => {
          const ask = async (days: any[], check: any = {}, payload: any = withoutPlan) => {
            const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
            vi.mocked(generateStructuredAnalysis).mockReset()
            vi.mocked(generateStructuredAnalysis).mockImplementation((async (...args: any[]) =>
              args[3].operation === 'weekly_plan_instruction_check'
                ? {
                    violations: [],
                    setsLoad: true,
                    requestedSports: [],
                    requestedDates: ['2026-03-20'],
                    ...check
                  }
                : { days: structuredClone(days), weekSummary: 's', totalTSS: 9 }) as any)
            const result = await runGenerateWeeklyPlan({
              userId: 'user-1',
              userInstructions: 'A ride of 45 minutes on Friday',
              ...payload
            })
            const data = vi
              .mocked(prisma.plannedWorkout.createMany)
              .mock.calls.flatMap(([args]: any) => args.data) as any[]
            return { result, data }
          }

          it('keeps one that no longer fits into the week', async () => {
            onCalendar([lockedOn('2026-03-18', 230)])
            const { data } = await ask(
              [day('2026-03-20', 45)],
              {},
              {
                ...withoutPlan,
                anchorWorkoutIds: ['locked-2026-03-18']
              }
            )
            expect(minutes(data)).toEqual([45])
          })

          it('lets the others give way', async () => {
            onCalendar([lockedOn('2026-03-18', 150)])
            const { data } = await ask(
              [day('2026-03-19', 60), day('2026-03-20', 45, 20), day('2026-03-21', 60)],
              {},
              { ...withoutPlan, anchorWorkoutIds: ['locked-2026-03-18'] }
            )
            expect(minutes(data)).toEqual([15, 45])
          })

          it.each([
            ['alone', []],
            ['with others', [day('2026-03-19', 45), day('2026-03-21', 45)]]
          ])('saves nothing for an impossible load %s', async (_name, others) => {
            const gym = { ...day('2026-03-20', 45, 3000), workoutType: 'Gym' }
            const { result, data } = await ask([gym, ...others])
            expect(result.success).toBe(false)
            expect(data).toEqual([])
          })

          it('keeps one that is over the limit by itself', async () => {
            const { result, data } = await ask([day('2026-03-20', 330, 320), day('2026-03-21', 60)])
            expect(result.success).toBe(true)
            expect(minutes(data)).toEqual([330])
          })
        })

        it('keeps a long run that was asked for when the target changes meanwhile', async () => {
          const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
          vi.mocked(generateStructuredAnalysis).mockReset()
          vi.mocked(generateStructuredAnalysis).mockImplementation((async (...args: any[]) =>
            args[3].operation === 'weekly_plan_instruction_check'
              ? { violations: [], setsLoad: false, asksForLongRun: true, requestedSports: [] }
              : { days: [long('2026-03-18', 150)], weekSummary: 's', totalTSS: 150 }) as any)
          const week = { ...trainingWeek, volumeTargetMinutes: 200 }
          vi.mocked(prisma.trainingWeek.findUnique)
            .mockResolvedValueOnce(week as any)
            .mockResolvedValue({ ...week, volumeTargetMinutes: 195 } as any)
          await runGenerateWeeklyPlan({
            userId: 'user-1',
            trainingWeekId: 'week-1',
            userInstructions: 'A long run'
          })
          const { data } = vi.mocked(prisma.plannedWorkout.createMany).mock.calls[0]![0] as any
          expect(minutes(data)).toEqual([150])
        })

        it('leaves a short week without targets as it is', async () => {
          const { created, generate } = await run([[day('2026-03-16', 45)]], withoutPlan)
          expect(generate).toHaveBeenCalledOnce()
          expect(minutes(created)).toEqual([45])
        })

        it('does nothing without a recording', async () => {
          vi.mocked(prisma.workout.findMany).mockResolvedValue([])
          const { created } = await run(
            [[long('2026-03-18', 180)]],
            {},
            { volumeTargetMinutes: 240 }
          )
          expect(minutes(created)).toEqual([180])
        })
      })

      describe('training beside the plan (CW-1516)', () => {
        const tuesday = (values = {}) => ({
          type: 'Ride',
          date: new Date('2026-03-17T08:00:00Z'),
          durationSec: 4 * 3600,
          tss: 200,
          plannedWorkoutId: null,
          ...values
        })
        const target = { volumeTargetMinutes: 240, tssTarget: 200 }
        const rest = ['18', '20', '22'].map((d) => day(`2026-03-${d}`, 80, 67))
        const minutes = (created: any[]) => created.reduce((sum, w) => sum + w.durationSec / 60, 0)
        const runOnWednesday = async (extra: any[]) => {
          vi.setSystemTime(new Date('2026-03-18T08:00:00Z'))
          vi.mocked(prisma.workout.findMany).mockResolvedValue(extra as any)
          return run([rest], {}, target)
        }

        it('counts, but leaves 40 % of what was planned for the open days', async () => {
          const { created, generate } = await runOnWednesday([tuesday()])
          expect(generate.mock.calls[0]![0]).toContain('should come to about 96 minutes in total')
          expect(minutes(created)).toBeGreaterThanOrEqual(96)
          expect(minutes(created)).toBeLessThanOrEqual(144)
        })

        it.each([
          ['short commutes', Array(10).fill(tuesday({ durationSec: 1500, tss: 15 }))],
          ['walks without a load', Array(4).fill(tuesday({ type: 'Walk', tss: null }))]
        ])('takes nothing off for %s', async (_name, extra) => {
          const { created, generate } = await runOnWednesday(extra)
          expect(minutes(created)).toBe(240)
          expect(generate).toHaveBeenCalledOnce()
        })

        it('counts what is recorded while the model answers', async () => {
          vi.setSystemTime(new Date('2026-03-18T08:00:00Z'))
          vi.mocked(prisma.workout.findMany)
            .mockResolvedValueOnce([])
            .mockResolvedValue([tuesday()] as any)
          const { created } = await run([rest], {}, target)
          expect(minutes(created)).toBeLessThanOrEqual(144)
        })
      })

      it('counts an open session of today as planned when new ones start tomorrow (CW-1516)', async () => {
        vi.setSystemTime(new Date('2026-03-18T08:00:00Z'))
        onCalendar([lockedOn('2026-03-17', 60), lockedOn('2026-03-18', 120)])
        const { created, generate } = await run(
          [[day('2026-03-19', 90), day('2026-03-21', 90)]],
          {
            planFromDate: '2026-03-19',
            anchorWorkoutIds: ['locked-2026-03-17', 'locked-2026-03-18']
          },
          { volumeTargetMinutes: 180 }
        )
        const prompt = generate.mock.calls[0]![0]
        expect(prompt).toMatch(/2026-03-17: .* NOT DONE/)
        expect(prompt).toMatch(/2026-03-18: .* KEEP THIS/)
        const minutes = created.reduce((sum, w) => sum + w.durationSec / 60, 0)
        expect(minutes).toBeLessThanOrEqual(180 * 1.2 - 120)
      })

      describe('a later request (CW-1516)', () => {
        const saved = (requestedAt: string) =>
          vi
            .mocked(prisma.weeklyTrainingPlan.findMany)
            .mockResolvedValueOnce([{ planJson: { requestedAt } }] as any)
        const requestedAt = '2026-02-01T11:00:00.000Z'

        it('is not overwritten by an older one that ends after it', async () => {
          saved('2026-02-01T11:00:05.000Z')
          const { result } = await run([compliantDays], { requestedAt })
          expect(result).toEqual({ success: false, skipped: true, reason: 'SUPERSEDED' })
          expect(prisma.plannedWorkout.deleteMany).not.toHaveBeenCalled()
          expect(prisma.weeklyTrainingPlan.create).not.toHaveBeenCalled()
        })

        it('is not overwritten by a run that was queued before it without a time (CW-1538)', async () => {
          const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
          vi.mocked(generateStructuredAnalysis).mockResolvedValue({ days: compliantDays } as any)
          saved('2026-02-01T11:00:05.000Z')
          await expect(
            (generateWeeklyPlanTask as any).run(
              { userId: 'user-1', trainingWeekId: 'week-1' },
              { ctx: { run: { createdAt: new Date(requestedAt) } } }
            )
          ).resolves.toMatchObject({ reason: 'SUPERSEDED' })
          expect(prisma.plannedWorkout.deleteMany).not.toHaveBeenCalled()
        })

        it('replaces an older one and leaves its time', async () => {
          saved('2026-02-01T10:59:00.000Z')
          const { result, saved: plan } = await run([compliantDays], { requestedAt })
          expect(result.success).toBe(true)
          expect(plan.planJson.requestedAt).toBe(requestedAt)
        })
      })

      it('counts a locked session as it is and fits the others next to it', async () => {
        onCalendar([
          {
            id: 'locked',
            date: new Date('2026-03-16'),
            title: 'Locked ride',
            type: 'Ride',
            durationSec: 6000,
            tss: 50
          }
        ])
        const { created, saved } = await run(
          [[day('2026-03-16', 100), day('2026-03-17', 100)]],
          { anchorWorkoutIds: ['locked'] },
          { volumeTargetMinutes: 120 }
        )

        expect(created.map((w) => w.durationSec / 60)).toEqual([30])
        expect(saved.totalDuration).toBe(130 * 60)
        expect(saved.planJson.days.map((d: any) => [d.title, d.durationMinutes])).toEqual([
          ['Locked ride', 100],
          ['Ride', 30]
        ])
      })

      it('shortens a run without changing its pace', async () => {
        const longRun = {
          ...day('2026-03-16', 120, 60),
          workoutType: 'Run',
          title: '20 km easy',
          description: 'Run 20 km. Stay relaxed.',
          distanceMeters: 20000
        }
        const { created } = await run([[longRun]], {}, { volumeTargetMinutes: 60 })

        expect(created).toMatchObject([
          {
            title: 'easy',
            description: 'Stay relaxed.\n\nReasoning: because',
            durationSec: 65 * 60,
            distanceMeters: 10800
          }
        ])
      })

      it('saves a load that agrees with the duration and intensity (CW-1519)', async () => {
        const { created, saved } = await run(
          [[day('2026-03-16', 90, 13), day('2026-03-18', 60, 150), day('2026-03-20', 60, 50)]],
          {},
          { volumeTargetMinutes: null, tssTarget: null }
        )
        expect(created.map((w) => [w.durationSec / 60, w.tss, w.workIntensity])).toEqual([
          [90, 54, 0.6],
          [60, 36, 0.6],
          [60, 50, 0.6]
        ])
        expect(saved.totalTSS).toBe(140)
      })

      it('shortens a session whose true load does not fit the week (CW-1519)', async () => {
        const { created } = await run(
          [[day('2026-03-22', 90, 13)]],
          {},
          { volumeTargetMinutes: 90, tssTarget: 20, updatedAt: new Date('2027-01-02') }
        )
        expect(created).toMatchObject([{ durationSec: 50 * 60, tss: 30 }])
      })

      it('leaves an unknown intensity unknown', async () => {
        const { intensity: _intensity, ...unknown } = day('2026-03-16', 60)
        const { created } = await run([[unknown, day('2026-03-17', 60)]])
        expect(created.map((w) => w.workIntensity)).toEqual([null, 0.6])
      })

      it('uses the time of day only when the athlete could have asked for it', async () => {
        const evening = [{ ...day('2026-03-16', 60), timeOfDay: 'evening' }]
        const asked = await run(
          [evening],
          { userInstructions: 'Evening ride on Monday' },
          { volumeTargetMinutes: 90 }
        )
        expect(asked.created[0].startTime).toBe('18:00')

        vi.mocked(prisma.plannedWorkout.createMany).mockClear()
        const unasked = await run([evening], {}, { volumeTargetMinutes: 90 })
        expect(unasked.created[0].startTime).toBe('06:15')
      })

      const swim = { ...day('2026-03-17', 60), workoutType: 'Swim' }

      it('asks for the sports of the plan and leaves out others', async () => {
        const { created, generate } = await run(
          [[day('2026-03-16', 60), swim]],
          {},
          { activityTypes: ['Swim'], volumeTargetMinutes: 120 }
        )

        expect(generate.mock.calls[0]![0]).toContain('USE ONLY: Swim, Rest.')
        const schema = generate.mock.calls[0]![1] as any
        expect(schema.properties.days.items.properties.workoutType.enum).toEqual(['Swim', 'Rest'])
        expect(generate).toHaveBeenCalledTimes(2)
        expect(created.map((w) => w.type)).toEqual(['Swim'])
      })

      it('keeps the existing workouts when no session has a sport of the plan', async () => {
        const { result } = await run([[day('2026-03-16', 60)]], {}, { activityTypes: ['Swim'] })
        expect(result).toEqual({ success: false, reason: 'NO_WORKOUTS_GENERATED' })
        expect(prisma.plannedWorkout.deleteMany).not.toHaveBeenCalled()
      })

      it('leaves out another sport that the instructions of the plan do not name (CW-1516)', async () => {
        const { created, generate } = await run(
          [[day('2026-03-16', 60), swim]],
          {},
          {
            activityTypes: ['Swim'],
            customInstructions: 'Prefer mornings',
            volumeTargetMinutes: 120
          }
        )
        expect(created.map((w) => w.type)).toEqual(['Swim'])
        const schema = generate.mock.calls[0]![1] as any
        expect(schema.properties.days.items.properties.workoutType.enum).toEqual(['Swim', 'Rest'])
      })

      it('does not add the sport the plan asks to replace', async () => {
        const { created, generate } = await run(
          [[day('2026-03-16', 60), swim]],
          {},
          { activityTypes: ['Swim'], customInstructions: 'Swim instead of riding' }
        )
        expect(created.map((w) => w.type)).toEqual(['Swim'])
        const schema = generate.mock.calls[0]![1] as any
        expect(schema.properties.days.items.properties.workoutType.enum).toEqual(['Swim', 'Rest'])
      })

      it('keeps another sport that the instructions of the plan can have asked for', async () => {
        const { created, generate } = await run(
          [[day('2026-03-16', 60), swim]],
          {},
          { activityTypes: ['Swim'], customInstructions: 'One easy ride a week' }
        )
        expect(created.map((w) => w.type)).toEqual(['Ride', 'Swim'])
        expect(generate).toHaveBeenCalledOnce()
      })

      const lockedOn = (date: string, minutes: number) => ({
        id: `locked-${date}`,
        date: new Date(date),
        title: 'Locked ride',
        type: 'Ride',
        durationSec: minutes * 60,
        tss: 50
      })

      it('replaces the rest of a week that the locked sessions fill', async () => {
        onCalendar([lockedOn('2026-03-16', 300)])

        const { result, generate } = await run([[day('2026-03-16', 300)]], {
          anchorWorkoutIds: ['locked-2026-03-16']
        })

        expect(result).toMatchObject({ success: true, workoutCount: 1 })
        expect(generate).toHaveBeenCalledOnce()
        expect(prisma.plannedWorkout.deleteMany).toHaveBeenCalled()
      })

      it('accepts rest on the only free day when the athlete cannot train on it', async () => {
        const { availabilityRepository } =
          await import('../../../server/utils/repositories/availabilityRepository')
        vi.mocked(availabilityRepository.getFullSchedule).mockResolvedValueOnce([
          { dayOfWeek: 0, slots: [], morning: false, afternoon: false, evening: false }
        ] as any)
        const dates = [16, 17, 18, 19, 20, 21].map((d) => `2026-03-${d}`)
        vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValueOnce(
          dates.map((date) => lockedOn(date, 30)) as any
        )

        const { result, generate } = await run([[{ ...restDay, date: '2026-03-22' }]], {
          anchorWorkoutIds: dates.map((date) => `locked-${date}`)
        })

        expect(result.success).toBe(true)
        expect(generate).not.toHaveBeenCalled()
      })

      it('does not ask for sessions when every day is locked', async () => {
        const dates = [16, 17, 18, 19, 20, 21, 22].map((d) => `2026-03-${d}`)
        vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValueOnce(
          dates.map((date) => lockedOn(date, 30)) as any
        )

        const { result, generate } = await run([[]], {
          anchorWorkoutIds: dates.map((date) => `locked-${date}`)
        })

        expect(result.success).toBe(true)
        expect(generate).not.toHaveBeenCalled()
      })

      it('tells the instruction check which sessions cannot change', async () => {
        vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValueOnce([
          lockedOn('2026-03-16', 60)
        ] as any)

        const { generate } = await run([[day('2026-03-17', 60)]], {
          anchorWorkoutIds: ['locked-2026-03-16'],
          userInstructions: 'No rides on Monday'
        })

        const check = generate.mock.calls.find(
          (call) => call[3]!.operation === 'weekly_plan_instruction_check'
        )![0]
        expect(check).toMatch(/2026-03-16: Ride.*\(LOCKED\)/)
        expect(check).not.toMatch(/2026-03-17: Ride.*\(LOCKED\)/)
      })
    })

    /** Saved in the same transaction as the delete, so that a crash afterwards loses none. */
    const queuedRemovals = () =>
      vi
        .mocked(prisma.syncQueue.createMany)
        .mock.calls.flatMap(([args]: any) =>
          args.data.map((item: any) => [item.entityId, item.payload.externalId])
        )

    it('loses no removal when the run stops after the save', async () => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      const { processQueuedRemovals } =
        await import('../../../server/utils/planned-workout-service')
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({ days: compliantDays } as any)
      vi.mocked(prisma.plannedWorkout.findMany).mockImplementation((async ({ where }: any) =>
        where.managedBy === 'COACH_WATTS' ? [{ id: 'gone', externalId: '101' }] : []) as any)
      vi.mocked(prisma.$transaction).mockImplementationOnce((async (callback: any) => {
        await callback(prisma)
        throw new Error('stopped')
      }) as any)

      await expect(
        runGenerateWeeklyPlan({ userId: 'user-1', trainingWeekId: 'week-1' })
      ).rejects.toThrow('stopped')

      expect(queuedRemovals()).toEqual([['gone', '101']])
      expect(processQueuedRemovals).not.toHaveBeenCalled()
    })

    it('hands only the workouts it replaced to the Intervals.icu removal', async () => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      const { processQueuedRemovals } =
        await import('../../../server/utils/planned-workout-service')
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({
        days: compliantDays,
        weekSummary: 's',
        totalTSS: 100
      } as any)
      const own = [
        { id: 'gone', externalId: '101' },
        { id: 'taken-over', externalId: '102' }
      ]
      vi.mocked(prisma.plannedWorkout.findMany).mockImplementation((async ({ where }: any) => {
        if (where.managedBy === 'COACH_WATTS') return own
        if (where.id?.in) return [{ id: 'taken-over' }]
        return []
      }) as any)

      await runGenerateWeeklyPlan({ userId: 'user-1', trainingWeekId: 'week-1' })

      expect(queuedRemovals()).toEqual([['gone', '101']])
      expect(processQueuedRemovals).toHaveBeenCalledWith(1)
    })

    it('removes the event recorded only on the publish target of a replaced workout', async () => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      const { processQueuedRemovals } =
        await import('../../../server/utils/planned-workout-service')
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({
        days: compliantDays,
        weekSummary: 's',
        totalTSS: 100
      } as any)
      vi.mocked(prisma.plannedWorkout.findMany).mockImplementation((async ({ where }: any) =>
        where.managedBy === 'COACH_WATTS'
          ? [{ id: 'gone', externalId: 'ai_gen_local', publishTargets: [{ externalId: '456' }] }]
          : []) as any)

      await runGenerateWeeklyPlan({ userId: 'user-1', trainingWeekId: 'week-1' })

      expect(queuedRemovals()).toEqual([['gone', '456']])
      expect(processQueuedRemovals).toHaveBeenCalledWith(1)
    })

    it('retries once with corrective feedback when the generated week exceeds the volume budget', async () => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      vi.mocked(generateStructuredAnalysis)
        .mockResolvedValueOnce({ days: overBudgetDays, weekSummary: 's', totalTSS: 150 } as any)
        .mockResolvedValueOnce({ days: compliantDays, weekSummary: 's', totalTSS: 100 } as any)

      const result = await runGenerateWeeklyPlan({
        userId: 'user-1',
        trainingWeekId: 'week-1',
        daysToPlan: 7
      })

      expect(result.success).toBe(true)
      expect(generateStructuredAnalysis).toHaveBeenCalledTimes(2)
      const retryPrompt = vi.mocked(generateStructuredAnalysis).mock.calls[1]![0] as string
      expect(retryPrompt).toContain('REJECTED')
      // The compliant retry result is the one persisted
      const createArg = vi.mocked(prisma.plannedWorkout.createMany).mock.calls[0]![0] as any
      expect(createArg.data).toHaveLength(2)
      expect(createArg.data[0].durationSec).toBe(150 * 60)
      expect(createArg.data[0].startTime).toBe('06:15')
    })

    it('records the week the generation was for, so activating the draft is not counted again', async () => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({ days: compliantDays } as any)

      await runGenerateWeeklyPlan({ userId: 'user-1', trainingWeekId: 'week-1' })

      expect(vi.mocked(generateStructuredAnalysis).mock.calls[0]).toContainEqual(
        expect.objectContaining({
          operation: 'weekly_plan_generation',
          entityType: 'WeeklyTrainingPlan',
          entityId: 'week-1'
        })
      )
    })

    it.each([
      ['ended', [{ status: 'ABANDONED' }]],
      ['was archived', [{ status: 'ARCHIVED' }]],
      ['was deleted', []]
    ])('saves nothing for a week whose plan %s during generation', async (_name, rows) => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({ days: compliantDays } as any)
      vi.mocked(prisma.$queryRaw).mockResolvedValue(rows)

      await expect(
        runGenerateWeeklyPlan({ userId: 'user-1', trainingWeekId: 'week-1' })
      ).resolves.toMatchObject({ success: false, skipped: true })
      expect(prisma.plannedWorkout.deleteMany).not.toHaveBeenCalled()
      expect(prisma.plannedWorkout.createMany).not.toHaveBeenCalled()
      expect(prisma.weeklyTrainingPlan.create).not.toHaveBeenCalled()
    })

    it.each([
      ['moved', '2026-03-23', '2026-03-29'],
      ['was shortened', '2026-03-16', '2026-03-20']
    ])('replaces nothing when the week %s during generation', async (_name, start, end) => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      vi.mocked(generateStructuredAnalysis).mockImplementation((async () => {
        vi.mocked(prisma.trainingWeek.findUnique).mockResolvedValue({
          ...trainingWeek,
          startDate: new Date(start),
          endDate: new Date(end)
        } as any)
        return { days: compliantDays }
      }) as any)

      await expect(
        runGenerateWeeklyPlan({ userId: 'user-1', trainingWeekId: 'week-1' })
      ).resolves.toMatchObject({ success: false, reason: 'PLAN_CHANGED' })
      expect(prisma.plannedWorkout.updateMany).not.toHaveBeenCalled()
      expect(prisma.plannedWorkout.deleteMany).not.toHaveBeenCalled()
      expect(prisma.plannedWorkout.createMany).not.toHaveBeenCalled()
      expect(prisma.weeklyTrainingPlan.create).not.toHaveBeenCalled()
    })

    it('generates nothing when the week was moved before the run started', async () => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      const request = { userId: 'user-1', trainingWeekId: 'week-1' }
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({ days: compliantDays } as any)

      await expect(
        runGenerateWeeklyPlan({ ...request, weekDays: { start: '2026-03-09', end: '2026-03-15' } })
      ).resolves.toMatchObject({ skipped: true, reason: 'PLAN_CHANGED' })
      expect(generateStructuredAnalysis).not.toHaveBeenCalled()
      await expect(
        runGenerateWeeklyPlan({ ...request, weekDays: { start: '2026-03-16', end: '2026-03-22' } })
      ).resolves.toMatchObject({ success: true })
    })

    describe('the week of a draft', () => {
      const draftWeek = {
        ...trainingWeek,
        block: {
          ...trainingWeek.block,
          plan: { ...trainingWeek.block.plan, status: 'DRAFT', isTemplate: false }
        }
      }
      const live = { id: 'live', date: new Date('2026-03-16'), title: 'Today', completed: false }

      beforeEach(async () => {
        const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
        vi.mocked(generateStructuredAnalysis).mockResolvedValue({ days: compliantDays } as any)
        vi.mocked(prisma.trainingWeek.findUnique).mockResolvedValue(draftWeek as any)
        vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([live] as any)
      })

      const expectCalendarUntouched = async () => {
        const intervals = await import('../../../server/utils/intervals-sync')
        expect(prisma.plannedWorkout.deleteMany).not.toHaveBeenCalled()
        expect(prisma.plannedWorkout.updateMany).not.toHaveBeenCalled()
        expect(prisma.plannedWorkout.createMany).not.toHaveBeenCalled()
        expect(prisma.weeklyTrainingPlan.update).not.toHaveBeenCalled()
        expect(prisma.syncQueue.createMany).not.toHaveBeenCalled()
        expect(intervals.autoUploadPlannedWorkoutToIntervalsIfEnabled).not.toHaveBeenCalled()
        expect(refreshStoredFuelingPlans).not.toHaveBeenCalled()
      }

      it('is saved as a preview that the draft shows, and leaves the calendar alone', async () => {
        vi.mocked(prisma.$queryRaw).mockResolvedValue([{ status: 'DRAFT', isTemplate: false }])

        await expect(
          runGenerateWeeklyPlan({
            userId: 'user-1',
            trainingWeekId: 'week-1',
            anchorWorkoutIds: ['live']
          })
        ).resolves.toMatchObject({ success: true, workoutCount: 2 })

        await expectCalendarUntouched()
        const { data } = vi.mocked(prisma.weeklyTrainingPlan.create).mock.calls[0]![0] as any
        expect(data.status).toBe('PREVIEW')

        const { withDraftPreview } = await import('../../../server/utils/plans/draft-preview')
        vi.mocked(prisma.weeklyTrainingPlan.findFirst).mockResolvedValue(data)
        const plan = {
          userId: 'user-1',
          status: 'DRAFT',
          isTemplate: false,
          blocks: [
            {
              weeks: [
                { id: 'week-1', workouts: [] },
                { id: 'week-2', workouts: [] }
              ]
            }
          ]
        }
        const [first, second] = (await withDraftPreview(plan)).blocks[0]!.weeks as any[]
        // The anchored Monday stays free
        expect(first.workouts).toMatchObject([
          { title: 'Ride', type: 'Ride', durationSec: 9000, date: '2026-03-18T00:00:00.000Z' }
        ])
        expect(first.workouts[0].id).toEqual(expect.any(String))
        expect(second.workouts).toEqual([])

        const active = { ...plan, status: 'ACTIVE' }
        await expect(withDraftPreview(active)).resolves.toBe(active)
      })

      it('saves nothing when the draft was activated during the generation', async () => {
        vi.mocked(prisma.$queryRaw).mockResolvedValue([{ status: 'ACTIVE', isTemplate: false }])

        await expect(
          runGenerateWeeklyPlan({ userId: 'user-1', trainingWeekId: 'week-1' })
        ).resolves.toMatchObject({ success: false, reason: 'PLAN_CHANGED' })

        await expectCalendarUntouched()
        expect(prisma.weeklyTrainingPlan.create).not.toHaveBeenCalled()
      })

      it.each([
        ['the draft was activated', { status: 'ACTIVE' }],
        ['the week is of another plan', { id: 'plan-2' }]
      ])('generates nothing when %s before the run started', async (_name, plan) => {
        const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
        const draft = { id: 'plan-1', ...draftWeek.block.plan, ...plan }
        vi.mocked(prisma.trainingWeek.findUnique).mockResolvedValue({
          ...draftWeek,
          block: { ...draftWeek.block, plan: draft }
        } as any)
        vi.mocked(prisma.$queryRaw).mockResolvedValue([draft])

        await expect(
          runGenerateWeeklyPlan({
            userId: 'user-1',
            trainingWeekId: 'week-1',
            planId: 'plan-1',
            preview: true
          })
        ).resolves.toMatchObject({ success: false, reason: 'PLAN_CHANGED' })

        await expectCalendarUntouched()
        expect(generateStructuredAnalysis).not.toHaveBeenCalled()
      })

      it('uses no other week when its own was replaced during the generation', async () => {
        vi.mocked(prisma.trainingWeek.findUnique)
          .mockResolvedValueOnce(draftWeek as any)
          .mockResolvedValue(null)
        vi.mocked(prisma.trainingWeek.findFirst).mockResolvedValue({
          ...trainingWeek,
          id: 'live-week'
        } as any)

        await expect(
          runGenerateWeeklyPlan({ userId: 'user-1', trainingWeekId: 'week-1', preview: true })
        ).resolves.toMatchObject({ success: false, skipped: true })

        await expectCalendarUntouched()
        expect(prisma.weeklyTrainingPlan.create).not.toHaveBeenCalled()
      })
    })

    it('asks the AI nothing for a week of a plan that has already ended', async () => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      const plan = { ...trainingWeek.block.plan, status: 'ABANDONED' }
      vi.mocked(prisma.trainingWeek.findUnique).mockResolvedValue({
        ...trainingWeek,
        block: { ...trainingWeek.block, plan }
      } as any)

      await expect(
        runGenerateWeeklyPlan({ userId: 'user-1', trainingWeekId: 'week-1' })
      ).resolves.toMatchObject({ skipped: true })
      expect(generateStructuredAnalysis).not.toHaveBeenCalled()
    })

    it('skips a week that was deleted before the run started', async () => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      vi.mocked(prisma.trainingWeek.findUnique).mockResolvedValue(null)

      await expect(
        runGenerateWeeklyPlan({ userId: 'user-1', trainingWeekId: 'week-1' })
      ).resolves.toMatchObject({ skipped: true })
      expect(generateStructuredAnalysis).not.toHaveBeenCalled()
    })

    it('saves workouts for an athlete without any plan', async () => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({ days: compliantDays } as any)
      vi.mocked(prisma.$queryRaw).mockResolvedValue([])

      await expect(
        runGenerateWeeklyPlan({ userId: 'user-1', startDate: '2026-03-16' })
      ).resolves.toMatchObject({ success: true })
      expect(prisma.plannedWorkout.createMany).toHaveBeenCalledTimes(1)
    })

    it('clamps deterministically when the retry is still over budget', async () => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({
        days: overBudgetDays,
        weekSummary: 's',
        totalTSS: 150
      } as any)

      const result = await runGenerateWeeklyPlan({
        userId: 'user-1',
        trainingWeekId: 'week-1',
        daysToPlan: 7
      })

      expect(result.success).toBe(true)
      expect(generateStructuredAnalysis).toHaveBeenCalledTimes(2)
      const createArg = vi.mocked(prisma.plannedWorkout.createMany).mock.calls[0]![0] as any
      const totalMinutes = createArg.data.reduce(
        (sum: number, w: any) => sum + w.durationSec / 60,
        0
      )
      // 540 scheduled vs 300 target -> scaled to ~300 * 1.1
      expect(totalMinutes).toBeLessThanOrEqual(300 * 1.2)
      expect(totalMinutes).toBeGreaterThan(250)
    })

    it('keeps the day of a completed workout free without a chosen anchor (CW-1192)', async () => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({ days: compliantDays } as any)
      vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValueOnce([
        {
          id: 'done',
          date: new Date(`${compliantDays[0]!.date}T00:00:00Z`),
          title: 'Finished ride',
          type: 'Ride',
          durationSec: 3600,
          tss: 55,
          completed: true
        },
        {
          id: 'open-same-day',
          date: new Date(`${compliantDays[0]!.date}T00:00:00Z`),
          title: 'Evening gym',
          type: 'Gym',
          durationSec: 1800,
          completed: false
        }
      ] as any)

      await runGenerateWeeklyPlan({ userId: 'user-1', trainingWeekId: 'week-1' })

      const prompt = vi.mocked(generateStructuredAnalysis).mock.calls[0]![0] as string
      expect(prompt).toContain('Finished ride (Ride, 60min, 55 TSS) - KEEP THIS.')
      const created = (vi.mocked(prisma.plannedWorkout.createMany).mock.calls[0]![0] as any).data
      expect(created).toHaveLength(compliantDays.length - 1)
      expect(prisma.plannedWorkout.updateMany).toHaveBeenCalledTimes(1)
      const { where } = vi.mocked(prisma.plannedWorkout.deleteMany).mock.calls[0]![0] as any
      expect(where.id.notIn).toEqual(['done', 'open-same-day'])
    })

    describe('a week that has begun', () => {
      const friday = new Date('2026-03-20T12:00:00Z')
      const generate = async (existing: any[] = []) => {
        const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
        vi.setSystemTime(friday)
        vi.mocked(generateStructuredAnalysis).mockResolvedValue({
          days: ['16', '17', '20', '21', '22'].map((d) => day(`2026-03-${d}`, 60))
        } as any)
        vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValueOnce(existing as any)
        const result = await runGenerateWeeklyPlan({ userId: 'user-1', trainingWeekId: 'week-1' })
        return {
          result,
          prompt: vi.mocked(generateStructuredAnalysis).mock.calls[0]?.[0] as string,
          created: (
            vi.mocked(prisma.plannedWorkout.createMany).mock.calls[0]?.[0] as any
          )?.data.map((w: any) => w.date.toISOString().slice(0, 10))
        }
      }
      const session = (id: string, date: string, values = {}) => ({
        id,
        title: id,
        type: 'Run',
        durationSec: 3600,
        tss: 50,
        completed: false,
        completionStatus: 'PENDING',
        completedWorkouts: [],
        date: new Date(date),
        ...values
      })

      it('names the sport and load of a session done instead of the planned one', async () => {
        const swim = {
          title: 'Pool swim',
          type: 'Swim',
          date: new Date('2026-03-17T08:00:00Z'),
          durationSec: 1800,
          tss: null,
          trainingLoad: 20,
          plannedWorkoutId: 'tuesday'
        }
        const { workoutRepository } =
          await import('../../../server/utils/repositories/workoutRepository')
        vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce([swim] as any)

        const tuesday = session('tuesday', '2026-03-17', { tss: 80, completedWorkouts: [swim] })
        // Read again when the week is saved.
        vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([tuesday] as any)

        const { prompt } = await generate([tuesday])

        expect(prompt).toContain(
          'Pool swim (Swim, 30min, 20 TSS), done instead of the planned Run "tuesday" (60min)'
        )
        const saved = vi.mocked(prisma.weeklyTrainingPlan.create).mock.lastCall![0].data as any
        expect(saved.planJson.days).toContainEqual(
          expect.objectContaining({ workoutType: 'Swim', targetTSS: 20 })
        )
      })

      it('saves what was done and not the load, distance and text that were planned', async () => {
        const run = { title: 'Easy run', type: 'Run', durationSec: 1800, distanceMeters: 5000 }
        const tuesday = session('tuesday', '2026-03-17', {
          type: 'Ride',
          tss: 60,
          distanceMeters: 40000,
          description: 'Ride 40 km',
          completedWorkouts: [run]
        })
        vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([tuesday] as any)

        const { prompt } = await generate([tuesday])

        expect(prompt).toContain('Easy run (Run, 30min, load not measured), done instead of')
        const saved = vi.mocked(prisma.weeklyTrainingPlan.create).mock.lastCall![0].data as any
        const done = saved.planJson.days.find((d: any) => d.date === '2026-03-17')
        expect(done).toMatchObject({ title: 'Easy run', distanceMeters: 5000, description: '' })
        expect(done.targetTSS).toBeUndefined()
        expect(saved.totalTSS).toBe(
          saved.planJson.days
            .filter((d: any) => d.date !== '2026-03-17')
            .reduce((sum: number, d: any) => sum + d.targetTSS, 0)
        )
      })

      it('lists what was done this week once', async () => {
        const { workoutRepository } =
          await import('../../../server/utils/repositories/workoutRepository')
        const done = (title: string, date: string, values = {}) => ({
          title,
          date: new Date(date),
          durationSec: 3000,
          tss: 72,
          plannedWorkoutId: null,
          ...values
        })
        const recorded = done('Recorded run', '2026-03-17T08:00:00Z', {
          plannedWorkoutId: 'tuesday'
        })
        vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce([
          done('Commute', '2026-03-18T08:00:00Z', { tss: 31 }),
          recorded,
          done('Sunday ride', '2026-03-15T08:00:00Z')
        ] as any)

        const { prompt } = await generate([
          session('tuesday', '2026-03-17', { completedWorkouts: [recorded] })
        ])

        expect(prompt).toContain('tuesday (Run, 50min, 72 TSS) - KEEP THIS.')
        expect(prompt).not.toContain('Recorded run')
        expect(prompt).toMatch(/OUTSIDE THE PLAN [^\n]*\n- [^\n]*Commute \(31 TSS, 50min\)\n/)
        expect(prompt.match(/Commute/g)).toHaveLength(1)
        expect(prompt).toMatch(
          /RECENT TRAINING \(Last 14 days, without this week\):\n.*Sunday ride/
        )
        expect(prompt).toContain('less the load of the sessions already done this week')
      })

      it('counts a completed session that was corrected to no load as 0 TSS', async () => {
        const { workoutRepository } =
          await import('../../../server/utils/repositories/workoutRepository')
        const done = { date: new Date('2026-03-17T08:00:00Z'), durationSec: 3000 }
        const recorded = { ...done, title: 'Recorded', tss: 0, plannedWorkoutId: 'tuesday' }
        const unknown = { ...done, title: 'Unknown', tss: null, plannedWorkoutId: 'monday' }
        vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce([
          recorded,
          unknown,
          { ...done, title: 'Walk', tss: 0, plannedWorkoutId: null }
        ] as any)

        const { prompt } = await generate([
          session('monday', '2026-03-16', { tss: 80, completedWorkouts: [unknown] }),
          session('tuesday', '2026-03-17', { tss: 80, completedWorkouts: [recorded] })
        ])

        expect(prompt).toContain('tuesday (Run, 50min, 0 TSS) - KEEP THIS.')
        expect(prompt).toContain('monday (Run, 50min, load not measured) - KEEP THIS.')
        expect(prompt).toContain('allow for it by their duration')
        expect(prompt).toContain('Walk (0 TSS, 50min)')
      })

      it('leaves a session measured by TRIMP alone out of the TSS total', async () => {
        const hike = { id: 'h', title: 'Hike', type: 'Hike', durationSec: 3600, trimp: 90 }
        const tuesday = session('tuesday', '2026-03-17', { completedWorkouts: [hike] })
        vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([tuesday] as any)

        const { prompt } = await generate([tuesday])

        expect(prompt).toContain('90 TRIMP')
        const saved = vi.mocked(prisma.weeklyTrainingPlan.create).mock.lastCall![0].data as any
        const done = saved.planJson.days.find((d: any) => d.date === '2026-03-17')
        expect(done.targetTSS).toBeUndefined()
        expect(saved.totalTSS).toBe(
          saved.planJson.days
            .filter((d: any) => d.date !== '2026-03-17')
            .reduce((sum: number, d: any) => sum + d.targetTSS, 0)
        )
      })

      it('keeps past days and what the athlete skipped, and plans the rest', async () => {
        const { prompt, created } = await generate([
          session('monday', '2026-03-16', { completionStatus: 'SKIPPED' }),
          session('tuesday', '2026-03-17', { completedWorkouts: [{ id: 'activity' }] }),
          session('saturday', '2026-03-21', { completionStatus: 'SKIPPED' })
        ])

        expect(created).toEqual(['2026-03-20', '2026-03-22'])
        const { where } = vi.mocked(prisma.plannedWorkout.deleteMany).mock.calls[0]![0] as any
        expect(where.date).toEqual({ gte: new Date('2026-03-20'), lte: new Date('2026-03-22') })
        expect(where.completionStatus.notIn).toContain('SKIPPED')
        expect(prompt).toMatch(/monday .* NOT DONE/)
        expect(prompt).toMatch(/tuesday .* KEEP THIS/)
        expect(prompt).toMatch(/saturday .* NOT DONE/)
        const saved = vi.mocked(prisma.weeklyTrainingPlan.create).mock.calls[0]![0] as any
        expect(saved.data.planJson.days.map((d: any) => d.date)).not.toContain('2026-03-16')
      })

      it('asks the AI nothing when all of its days are over', async () => {
        vi.mocked(prisma.trainingWeek.findUnique).mockResolvedValue({
          ...trainingWeek,
          startDate: new Date('2026-03-09'),
          endDate: new Date('2026-03-15')
        } as any)
        const { result, prompt } = await generate()

        expect(result).toEqual({ success: false, reason: 'NO_DAYS_LEFT' })
        expect(prompt).toBeUndefined()
        expect(prisma.plannedWorkout.deleteMany).not.toHaveBeenCalled()
      })
    })

    it('keeps a week whose volume was raised after its TSS target was set (CW-1196)', async () => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      vi.mocked(prisma.trainingWeek.findUnique).mockResolvedValue({
        ...trainingWeek,
        volumeTargetMinutes: 600
      } as any)
      const days = ['16', '17', '18', '19'].map((d) => day(`2026-03-${d}`, 150, 125))
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({ days } as any)

      await runGenerateWeeklyPlan({ userId: 'user-1', trainingWeekId: 'week-1' })

      expect(generateStructuredAnalysis).toHaveBeenCalledTimes(1)
    })

    it('asks for the lower TSS an athlete chose for a week (CW-1196)', async () => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      vi.mocked(prisma.trainingWeek.findUnique).mockResolvedValue({
        ...trainingWeek,
        volumeTargetMinutes: 600,
        tssTarget: 300
      } as any)
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({ days: compliantDays } as any)

      await runGenerateWeeklyPlan({ userId: 'user-1', trainingWeekId: 'week-1' })

      const prompt = vi.mocked(generateStructuredAnalysis).mock.calls[0]![0] as string
      expect(prompt).toContain('Weekly TSS target: about 300')
      expect(prompt).toContain('Target Weekly TSS: 300')
    })

    it('writes for athletes who use miles (CW-1198)', async () => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      vi.mocked(prisma.user.findUnique).mockResolvedValue({
        ...user,
        distanceUnits: 'Miles'
      } as any)
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({ days: compliantDays } as any)

      await runGenerateWeeklyPlan({ userId: 'user-1', trainingWeekId: 'week-1' })

      expect(vi.mocked(generateStructuredAnalysis).mock.calls[0]![0]).toContain(
        'distances in miles, paces in min/mile'
      )
    })

    it('states the TSS of the plan week only and stores the sum of the days (CW-1196)', async () => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({
        days: compliantDays,
        totalTSS: 999
      } as any)

      await runGenerateWeeklyPlan({ userId: 'user-1', trainingWeekId: 'week-1' })

      const prompt = vi.mocked(generateStructuredAnalysis).mock.calls[0]![0] as string
      expect(prompt).toContain('Weekly TSS target: about 250')
      // 5-10% over the recent average of 200
      expect(prompt).not.toContain('210 - 220')
      const saved = vi.mocked(prisma.weeklyTrainingPlan.create).mock.calls[0]![0] as any
      expect(saved.data.totalTSS).toBe(100)
    })

    it('updates a plan that was saved with the day before as its start (CW-1244)', async () => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({ days: compliantDays } as any)

      await runGenerateWeeklyPlan({ userId: 'user-1', trainingWeekId: 'week-1' })

      const saved = vi.mocked(prisma.weeklyTrainingPlan.create).mock.calls[0]![0] as any
      const start = saved.data.weekStartDate as Date
      const lookups = vi.mocked(prisma.weeklyTrainingPlan.findFirst).mock.calls
      expect(lookups.length).toBeGreaterThan(0)
      for (const [args] of lookups as any[]) {
        expect(args.where).toEqual({
          userId: 'user-1',
          status: { not: 'PREVIEW' },
          OR: [
            { weekStartDate: start },
            {
              weekStartDate: new Date(start.getTime() - 86400000),
              weekEndDate: saved.data.weekEndDate
            }
          ]
        })
      }
    })

    it('scales a week whose TSS stays far over the target (CW-1196)', async () => {
      const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
      vi.mocked(generateStructuredAnalysis).mockResolvedValue({
        days: compliantDays.map((d) => ({ ...d, targetTSS: 400 }))
      } as any)

      await runGenerateWeeklyPlan({ userId: 'user-1', trainingWeekId: 'week-1' })

      expect(generateStructuredAnalysis).toHaveBeenCalledTimes(2)
      expect(vi.mocked(generateStructuredAnalysis).mock.calls[1]![3]).toMatchObject({
        counted: false
      })
      const saved = vi.mocked(prisma.weeklyTrainingPlan.create).mock.calls[0]![0] as any
      expect(saved.data.totalTSS).toBeLessThanOrEqual(250 * 1.5 + 1)
    })

    describe('athlete instructions (CW-1197)', () => {
      /** Answers plan calls with `days` and the instruction check with `check`. */
      async function generateWith(days: any[], check: () => unknown, extra = {}) {
        const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
        vi.mocked(generateStructuredAnalysis).mockImplementation((async (...args: any[]) =>
          args[3].operation === 'weekly_plan_instruction_check'
            ? check()
            : { days: structuredClone(days) }) as any)
        const result = await runGenerateWeeklyPlan({
          userId: 'user-1',
          trainingWeekId: 'week-1',
          userInstructions: 'Long ride on Wednesday',
          ...extra
        })
        const calls = vi.mocked(generateStructuredAnalysis).mock.calls
        return {
          result,
          planCalls: calls.filter((c) => c[3]!.operation === 'weekly_plan_generation'),
          checkCalls: calls.filter((c) => c[3]!.operation === 'weekly_plan_instruction_check')
        }
      }

      it('gives the dates of the weekdays and retries when an instruction is broken', async () => {
        const { planCalls } = await generateWith(compliantDays, () => ({
          violations: ['Wednesday has no long ride.'],
          setsLoad: false
        }))

        expect(planCalls).toHaveLength(2)
        expect(planCalls[0]![0]).toContain('Wednesday 2026-03-18')
        expect(planCalls[1]![0]).toContain('- Wednesday has no long ride.')
      })

      it('logs neither the instructions nor the prompt', async () => {
        const { logger } = await import('@trigger.dev/sdk/v3')
        await generateWith(compliantDays, () => ({
          violations: ['Wednesday has no long ride.'],
          setsLoad: false
        }))

        const logged = JSON.stringify([
          vi.mocked(logger.log).mock.calls,
          vi.mocked(logger.warn).mock.calls
        ])
        expect(logged).toContain('instructionViolationCount')
        expect(logged).not.toContain('long ride')
        expect(logged).not.toContain('Long ride')
        expect(logged).not.toContain('USER INSTRUCTIONS')
      })

      it('keeps a load the athlete asked for although it is over the budget', async () => {
        const longDays = [day('2026-03-16', 270), day('2026-03-18', 270)]
        const { planCalls } = await generateWith(longDays, () => ({
          violations: [],
          setsLoad: true
        }))

        expect(planCalls).toHaveLength(1)
        const created = (vi.mocked(prisma.plannedWorkout.createMany).mock.calls[0]![0] as any).data
        expect(created.reduce((sum: number, w: any) => sum + w.durationSec / 60, 0)).toBe(540)
      })

      it('keeps the first plan when the corrected attempt fails', async () => {
        const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
        vi.mocked(generateStructuredAnalysis)
          .mockResolvedValueOnce({ days: compliantDays } as any)
          .mockResolvedValueOnce({ violations: ['No long ride.'], setsLoad: false } as any)
          .mockRejectedValueOnce(new Error('timeout'))

        const result = await runGenerateWeeklyPlan({
          userId: 'user-1',
          trainingWeekId: 'week-1',
          userInstructions: 'Long ride on Wednesday'
        })

        expect(result.success).toBe(true)
        const created = (vi.mocked(prisma.plannedWorkout.createMany).mock.calls[0]![0] as any).data
        expect(created).toHaveLength(compliantDays.length)
      })

      describe('an instruction that stays broken (CW-1521)', () => {
        const other = [day('2026-03-17', 60), day('2026-03-19', 60), day('2026-03-21', 60)]
        const broken = { violations: ['Tuesday has a session.'], hasClearViolation: true }
        const fine = { violations: [], hasClearViolation: false }
        const fails = new Error('timeout')

        /** Runs with the answers and the checks in the order they are asked for. */
        async function run(plans: unknown[], checks: unknown[]) {
          const { generateStructuredAnalysis } = await import('../../../server/utils/gemini')
          vi.mocked(generateStructuredAnalysis).mockClear()
          vi.mocked(generateStructuredAnalysis).mockImplementation((async (...args: any[]) => {
            const isCheck = args[3].operation === 'weekly_plan_instruction_check'
            const answer = (isCheck ? checks : plans).shift()
            if (answer instanceof Error || !answer) throw answer ?? new Error('Not expected')
            return isCheck ? answer : { days: structuredClone(answer) }
          }) as any)
          const result = await runGenerateWeeklyPlan({
            userId: 'user-1',
            trainingWeekId: 'week-1',
            userInstructions: 'No training on Tuesday'
          })
          const saved = vi.mocked(prisma.plannedWorkout.createMany).mock.calls[0]?.[0] as any
          return {
            result,
            asked: vi.mocked(generateStructuredAnalysis).mock.calls.length,
            days: saved?.data.map((w: any) => w.date.toISOString().slice(0, 10))
          }
        }
        const datesOf = (days: any[]) => days.map((d) => d.date)

        it.each([
          ['the corrected attempt fails', [other, fails], [broken]],
          ['the corrected week breaks it too', [other, other], [broken, broken]]
        ])('keeps the old week when %s', async (_name, plans, checks) => {
          const { result, days } = await run(plans, checks)
          expect(result).toEqual({ success: false, reason: 'NO_WORKOUTS_GENERATED' })
          expect(days).toBeUndefined()
          expect(prisma.plannedWorkout.deleteMany).not.toHaveBeenCalled()
        })

        it.each([
          ['follows it', fine],
          ['breaks it only perhaps', { ...broken, hasClearViolation: false }],
          ['cannot be checked', fails]
        ])('saves a corrected week that %s, without a third one', async (_name, second) => {
          const { result, days, asked } = await run([other, compliantDays], [broken, second])
          expect(result.success).toBe(true)
          expect(days).toEqual(datesOf(compliantDays))
          expect(asked).toBe(4)
        })

        it.each([
          ['saves the week when that was all', fine, true],
          ['keeps the old week when it breaks another one', broken, false]
        ])('leaves out a sport the plan does not have and %s', async (_name, second, isSaved) => {
          vi.mocked(prisma.trainingWeek.findUnique).mockResolvedValue({
            ...trainingWeek,
            block: {
              ...trainingWeek.block,
              plan: { ...trainingWeek.block.plan, activityTypes: ['Ride'] }
            }
          } as any)
          const tuesdayRun = { ...day('2026-03-17', 60), workoutType: 'Run' }
          const { result, days } = await run(
            [[...compliantDays, tuesdayRun], fails],
            [broken, second]
          )
          expect(result.success).toBe(isSaved)
          expect(days).toEqual(isSaved ? datesOf(compliantDays) : undefined)
        })

        it('keeps the first week when only the second one clearly breaks it', async () => {
          const doubtful = { ...broken, hasClearViolation: false }
          const { result, days } = await run([compliantDays, other], [doubtful, broken])
          expect(result.success).toBe(true)
          expect(days).toEqual(datesOf(compliantDays))
        })
      })

      it('saves the plan when the check fails', async () => {
        const { result, planCalls } = await generateWith(compliantDays, () => {
          throw new Error('timeout')
        })

        expect(result.success).toBe(true)
        expect(planCalls).toHaveLength(1)
      })

      it('does not check the instructions the app itself gives', async () => {
        const { checkCalls } = await generateWith(compliantDays, () => ({}), {
          planFromDate: '2026-03-16'
        })
        expect(checkCalls).toHaveLength(0)
      })
    })
  })
})
