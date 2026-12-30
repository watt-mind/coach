import { isWriteRefusal } from '../../../../../server/utils/ai-tools/write-refusal'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { analysisTools } from '../../../../../server/utils/ai-tools/analysis'
import { workoutRepository } from '../../../../../server/utils/repositories/workoutRepository'
import type { AiSettings } from '../../../../../server/utils/ai-user-settings'
import { dispatchTask } from '../../../../../server/utils/task-dispatcher'
import { checkQuota } from '../../../../../server/utils/quotas/engine'
import { prisma } from '../../../../../server/utils/db'
import {
  addOpenLoad,
  calculatePMCForDateRange,
  getCurrentFitnessSummary,
  getInitialPMCValues,
  calculateProjectedPMC
} from '../../../../../server/utils/training-stress'

vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))

// Mock the repository
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: {
    getForUser: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/quotas/engine', () => ({ checkQuota: vi.fn() }))
vi.mock('../../../../../server/utils/db', () => {
  const prisma = {
    $queryRaw: vi.fn(),
    $transaction: (run: any) => run(prisma),
    report: {
      create: vi.fn(),
      findMany: async () => [],
      update: vi.fn()
    },
    plannedWorkout: {
      findMany: vi.fn()
    },
    user: {
      findUnique: vi.fn()
    },
    workout: {
      findFirst: vi.fn(),
      findMany: vi.fn()
    }
  }
  return { prisma }
})

vi.mock('../../../../../server/utils/training-stress', async (importOriginal) => ({
  FIRST_DAY_LOAD_RATIO: (await importOriginal<any>()).FIRST_DAY_LOAD_RATIO,
  calculatePMCForDateRange: vi.fn(async () => []),
  getInitialPMCValues: vi.fn(async () => ({ ctl: 0, atl: 0 })),
  // Nothing is recorded unless a test says so
  getCurrentFitnessSummary: vi.fn(async () => ({ ctl: 0, atl: 0, day: null })),
  addOpenLoad: vi.fn(),
  calculateProjectedPMC: vi.fn()
}))

describe('analysisTools', () => {
  const userId = 'user-123'
  const timezone = 'UTC'
  const mockSettings = {
    aiPersona: 'Supportive',
    aiModelPreference: 'flash',
    aiAutoAnalyzeWorkouts: false,
    aiAutoAnalyzeNutrition: false,
    nutritionTrackingEnabled: true
  } as AiSettings
  const tools = analysisTools(userId, timezone, mockSettings)

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('gives a hypothetical rest day no load', async () => {
    vi.mocked(prisma.workout.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
    vi.mocked(calculateProjectedPMC).mockReturnValue([])

    await tools.forecast_training_load.execute!(
      {
        start_date: '2099-01-01',
        end_date: '2099-01-02',
        planned_workouts: [{ date: '2099-01-01', type: 'Rest', duration_minutes: 60 }]
      },
      { toolCallId: '1', messages: [], context: {} }
    )

    const workloads = vi.mocked(calculateProjectedPMC).mock.calls[0]![4]
    expect(workloads).toEqual([{ date: new Date('2099-01-01T00:00:00Z'), tss: 0 }])
  })

  describe('analyze_training_load', () => {
    const run = async (workouts: object[]) => {
      vi.mocked(workoutRepository.getForUser).mockResolvedValue(workouts as any)
      return (await tools.analyze_training_load.execute!(
        { start_date: '2026-01-05', end_date: '2026-01-11' },
        { toolCallId: '1', messages: [], context: {} }
      )) as any
    }
    const unmeasured = { date: new Date('2026-01-06'), tss: null, trimp: null }

    it('reports unknown load instead of zero', async () => {
      await expect(run([unmeasured, unmeasured])).resolves.toMatchObject({
        total_tss: null,
        avg_tss: null,
        tss_workouts: 0,
        workouts_without_load: 2
      })
    })

    it('says how many workouts the average leaves out', async () => {
      await expect(run([unmeasured, { ...unmeasured, tss: 60 }])).resolves.toMatchObject({
        total_tss: 60,
        avg_tss: 60,
        tss_workouts: 1,
        workouts_without_load: 1
      })
    })

    it('does not query workouts for a wholly future range', async () => {
      const result = await tools.analyze_training_load.execute!(
        { start_date: '2099-01-01', end_date: '2099-01-02' },
        { toolCallId: '1', messages: [], context: {} }
      )
      expect(workoutRepository.getForUser).not.toHaveBeenCalled()
      expect(result).toMatchObject({ error: expect.stringMatching(/no data/i) })
    })

    it('uses the adjusted dashboard form when the range ends today', async () => {
      vi.useFakeTimers({ now: new Date('2026-03-09T05:30:00Z'), toFake: ['Date'] })
      try {
        const date = new Date('2026-03-08')
        vi.mocked(workoutRepository.getForUser).mockResolvedValue([])
        vi.mocked(getInitialPMCValues).mockResolvedValueOnce({ ctl: 40, atl: 30 })
        vi.mocked(calculatePMCForDateRange).mockResolvedValueOnce([
          { date, ctl: 45, atl: 55, tsb: -10 }
        ] as any)
        vi.mocked(getCurrentFitnessSummary).mockResolvedValueOnce({
          day: date,
          ctl: 42,
          atl: 35,
          tsb: 7
        } as any)
        const tool = analysisTools(
          userId,
          'America/Los_Angeles',
          mockSettings
        ).analyze_training_load
        const result = await tool.execute!(
          { start_date: '2026-03-08', end_date: '2026-03-10' },
          { toolCallId: '1', messages: [], context: {} }
        )
        const today = { date: '2026-03-08', ctl: 42, atl: 35, tsb: 7 }
        const before = { date: '2026-03-07', ctl: 40, atl: 30, tsb: 10 }
        expect(result).toMatchObject({ metrics: { start: before, end: today } })
        expect(workoutRepository.getForUser).toHaveBeenCalledWith(
          userId,
          expect.objectContaining({ endDate: new Date('2026-03-09T06:59:59.999Z') })
        )
      } finally {
        vi.useRealTimers()
      }
    })

    it('totals the whole of today, also workouts stored at noon that is still ahead', async () => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-12-26T09:00:00Z'))
      vi.mocked(workoutRepository.getForUser).mockResolvedValue([])

      await tools.analyze_training_load.execute!(
        { start_date: '2026-12-26' },
        { toolCallId: '1', messages: [], context: {} }
      )
      vi.useRealTimers()

      expect(workoutRepository.getForUser).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({ endDate: new Date('2026-12-26T23:59:59.999Z') })
      )
    })

    it('should calculate aggregated metrics', async () => {
      const mockWorkouts = [
        { tss: 50, durationSec: 3600 },
        { tss: 100, durationSec: 7200 }
      ]
      vi.mocked(workoutRepository.getForUser).mockResolvedValue(mockWorkouts as any)

      const result = await tools.analyze_training_load.execute(
        { start_date: '2023-01-01' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(workoutRepository.getForUser).toHaveBeenCalled()
      expect(result).toEqual({
        period: { start: '2023-01-01', end: 'now' },
        total_workouts: 2,
        total_tss: 150,
        avg_tss: 75,
        metrics: { start: null, end: null }
      })
    })

    it('counts all rides but only averages known TSS, including an entered zero', async () => {
      const ride = {
        source: 'garmin',
        tss: 0,
        manuallyEditedFields: [],
        type: 'Ride',
        durationSec: 1800,
        date: new Date('2023-01-02')
      }
      const rides = [
        { ...ride, id: 'fallback', hrLoad: 48 },
        { ...ride, id: 'entered', manuallyEditedFields: ['tss'] },
        { ...ride, id: 'missing' },
        { ...ride, id: 'trimp', trimp: 60 }
      ]
      vi.mocked(workoutRepository.getForUser).mockResolvedValue(rides as any)
      const result = await tools.analyze_training_load.execute(
        { start_date: '2023-01-01' },
        { toolCallId: '1', messages: [], context: {} }
      )
      expect(result).toMatchObject({
        total_workouts: 4,
        total_tss: 48,
        avg_tss: 24,
        total_trimp: 60
      })
    })

    it('reads the values of Intervals.icu when that display mode is saved', async () => {
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
        dashboardSettings: { trainingLoad: { displayMode: 'intervals' } }
      } as any)
      vi.mocked(workoutRepository.getForUser).mockResolvedValue([])
      const today = new Date(new Date().toISOString().slice(0, 10))
      vi.mocked(calculatePMCForDateRange).mockResolvedValueOnce([
        { date: today, ctl: 42, atl: 42, tsb: 0 }
      ] as any)
      vi.mocked(getCurrentFitnessSummary).mockResolvedValueOnce({
        day: today,
        ctl: 42,
        atl: 42,
        tsb: 0
      } as any)

      await tools.analyze_training_load.execute!(
        { start_date: today.toISOString().slice(0, 10) },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(getCurrentFitnessSummary).toHaveBeenCalledWith(userId, undefined, {
        adjustForTodayUncompletedPlannedTSS: false,
        timezone: 'UTC',
        exactProviderLoads: true
      })
    })

    it('keeps TRIMP apart from TSS and returns the loads it names', async () => {
      vi.mocked(workoutRepository.getForUser).mockResolvedValue([{ trimp: 80 }, { tss: 50 }] as any)
      vi.mocked(getInitialPMCValues).mockResolvedValueOnce({ ctl: 40, atl: 50 })
      vi.mocked(calculatePMCForDateRange).mockResolvedValueOnce([
        { date: new Date('2023-01-01T00:00:00Z'), ctl: 40.04, atl: 50, tsb: -9.96 },
        { date: new Date('2023-01-02T00:00:00Z'), ctl: 41, atl: 55, tsb: -14 }
      ] as any)

      const result = await tools.analyze_training_load.execute!(
        { start_date: '2023-01-01', end_date: '2023-01-02' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toMatchObject({
        total_tss: 50,
        avg_tss: 50,
        trimp_workouts: 1,
        total_trimp: 80,
        metrics: {
          start: { date: '2022-12-31', ctl: 40, atl: 50, tsb: -10 },
          end: { date: '2023-01-02', ctl: 41, atl: 55, tsb: -14 }
        }
      })
      expect(calculatePMCForDateRange).toHaveBeenCalledWith(
        new Date('2023-01-01T00:00:00Z'),
        new Date('2023-01-02T00:00:00Z'),
        userId,
        40,
        50,
        undefined,
        { timezone: 'UTC', exactProviderLoads: false }
      )
    })

    it('should use the athlete local-day boundaries (not raw UTC) when timezone is behind UTC', async () => {
      // America/Los_Angeles is UTC-7 in late July (PDT). A workout at
      // 2025-07-30T02:00:00Z is 2025-07-29T19:00 local (still "the 29th" in
      // LA), so the query window for start/end_date=2025-07-29 must extend
      // into 2025-07-30 in UTC to capture it. Raw UTC boundaries would stop
      // at 2025-07-29T23:59:59.999Z and miss it.
      const laTools = analysisTools(userId, 'America/Los_Angeles', mockSettings)
      vi.mocked(workoutRepository.getForUser).mockResolvedValue([])

      await laTools.analyze_training_load.execute(
        { start_date: '2025-07-29', end_date: '2025-07-29' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(workoutRepository.getForUser).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({
          startDate: new Date('2025-07-29T07:00:00.000Z'),
          endDate: new Date('2025-07-30T06:59:59.999Z')
        })
      )
    })
  })

  describe('generate_report', () => {
    it('allows retry of an unavailable report type before creation', async () => {
      const tool = analysisTools(userId, timezone, {
        ...mockSettings,
        nutritionTrackingEnabled: false
      }).generate_report
      const result = await tool.execute!({ type: 'WEEKLY_NUTRITION' } as any, {
        toolCallId: '1',
        messages: [],
        context: {}
      })
      expect(isWriteRefusal(result)).toBe(true)
      expect(prisma.report.create).not.toHaveBeenCalled()
    })
    it('marks the report failed when its job cannot be started', async () => {
      vi.mocked(prisma.report.create).mockResolvedValue({ id: 'r1' } as any)
      vi.mocked(dispatchTask).mockRejectedValueOnce(new Error('queue down'))

      const result = await tools.generate_report.execute!(
        { type: 'WEEKLY_TRAINING' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(isWriteRefusal(result)).toBe(false)
      expect(result).toMatchObject({ error: expect.stringContaining('queue down') })
      expect(prisma.report.update).toHaveBeenCalledWith({
        where: { id: 'r1' },
        data: { status: 'FAILED' }
      })
    })

    it('starts nothing when the allowance is used up', async () => {
      vi.mocked(checkQuota).mockRejectedValueOnce(new Error('Quota exceeded'))

      await expect(
        tools.generate_report.execute!(
          { type: 'WEEKLY_TRAINING' },
          { toolCallId: '1', messages: [], context: {} }
        )
      ).rejects.toThrow('Quota exceeded')

      expect(prisma.report.create).not.toHaveBeenCalled()
      expect(dispatchTask).not.toHaveBeenCalled()
    })

    it('covers seven days, today included, in a weekly report', async () => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-03-08T12:00:00Z'))
      vi.mocked(prisma.report.create).mockResolvedValue({ id: 'r1' } as any)
      vi.mocked(dispatchTask).mockResolvedValueOnce({ id: 'run' } as any)
      const execute = analysisTools(userId, 'UTC', mockSettings).generate_report.execute!
      await execute({ type: 'WEEKLY_TRAINING' }, { toolCallId: '1', messages: [], context: {} })
      vi.useRealTimers()

      expect(vi.mocked(prisma.report.create).mock.lastCall![0].data.dateRangeStart).toEqual(
        new Date('2026-03-02T00:00:00Z')
      )
    })

    it('should only include nutrition reports when enabled', () => {
      const settingsWithNutrition = { ...mockSettings, nutritionTrackingEnabled: true }
      const toolsWithNutrition = analysisTools(userId, timezone, settingsWithNutrition)
      const schemaWithNutrition = (toolsWithNutrition.generate_report.inputSchema as any).shape.type
      expect(() => schemaWithNutrition.parse('WEEKLY_NUTRITION')).not.toThrow()
      expect(() => schemaWithNutrition.parse('LAST_3_NUTRITION')).not.toThrow()

      const settingsWithoutNutrition = { ...mockSettings, nutritionTrackingEnabled: false }
      const toolsWithoutNutrition = analysisTools(userId, timezone, settingsWithoutNutrition)
      const schemaWithoutNutrition = (toolsWithoutNutrition.generate_report.inputSchema as any)
        .shape.type
      expect(() => schemaWithoutNutrition.parse('WEEKLY_NUTRITION')).toThrow()
      expect(() => schemaWithoutNutrition.parse('LAST_3_NUTRITION')).toThrow()
    })
  })

  describe('forecast_training_load', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-03-03T12:00:00Z'))
    })
    afterEach(() => vi.useRealTimers())

    describe('with the real projection', () => {
      const forecast = (input: any): Promise<any> =>
        tools.forecast_training_load.execute!(input, {
          toolCallId: '1',
          messages: [],
          context: {}
        }) as any
      const plan = (date: string, tss: number, completionStatus = 'PENDING') => ({
        date: new Date(date),
        tss,
        type: 'Ride',
        completionStatus
      })

      beforeEach(async () => {
        const actual = await vi.importActual<any>('../../../../../server/utils/training-stress')
        vi.mocked(calculateProjectedPMC).mockImplementation(actual.calculateProjectedPMC)
        vi.mocked(addOpenLoad).mockImplementation(actual.addOpenLoad)
        // Recorded days without any load
        vi.mocked(calculatePMCForDateRange).mockImplementation(async (from, to, _user, ctl, atl) =>
          actual.calculateProjectedPMC(from, to, ctl, atl, [])
        )
        vi.mocked(getInitialPMCValues).mockResolvedValue({ ctl: 50, atl: 50 })
        vi.mocked(prisma.workout.findMany).mockResolvedValue([])
        const calendar = [
          plan('2026-03-01', 300),
          plan('2026-03-04', 200),
          plan('2026-03-05', 90, 'SKIPPED'),
          plan('2026-03-10', 80)
        ]
        vi.mocked(prisma.plannedWorkout.findMany).mockImplementation((async ({ where }: any) =>
          calendar.filter(
            (w) =>
              w.date >= where.date.gte &&
              w.date <= where.date.lte &&
              !where.completionStatus.notIn.includes(w.completionStatus)
          )) as any)
        vi.mocked(prisma.user.findUnique).mockResolvedValue(null)
        vi.mocked(prisma.workout.findFirst).mockResolvedValue(null)
      })

      afterEach(() => vi.mocked(calculatePMCForDateRange).mockImplementation(async () => []))

      const recordedToday = () =>
        vi.mocked(getCurrentFitnessSummary).mockResolvedValueOnce({
          ctl: 60,
          atl: 40,
          day: new Date('2026-03-03T00:00:00Z')
        } as any)

      it("starts from today's recorded loads", async () => {
        vi.mocked(getInitialPMCValues).mockResolvedValue({ ctl: 0, atl: 0 })
        vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])
        recordedToday()

        const result = await forecast({ start_date: '2026-03-04', end_date: '2026-03-04' })

        expect(result.predictions).toEqual([
          { date: '2026-03-04', ctl: 58.6, atl: 34.3, tsb: 24.3 }
        ])
      })

      it('forecasts the same rest with a dated rest entry or an empty schedule', async () => {
        const range = { start_date: '2026-03-04', end_date: '2026-03-04' }
        const rest = await forecast({ ...range, planned_workouts: [] })
        const given = await forecast({
          ...range,
          planned_workouts: [{ date: range.start_date, type: 'Rest', duration_minutes: 60 }]
        })
        expect(given.predictions).toEqual(rest.predictions)
      })
      it.each([
        ['an empty list', []],
        ['a rest entry for today', [{ date: '2026-03-03', tss: 0 }]],
        ['a session tomorrow only', [{ date: '2026-03-04', tss: 50 }]]
      ])('leaves out the open session in provider loads for %s (CW-1596)', async (_, given) => {
        vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
          dashboardSettings: { trainingLoad: { displayMode: 'intervals' } }
        } as any)
        vi.mocked(getCurrentFitnessSummary).mockImplementationOnce((async (
          _user: string,
          _client: unknown,
          options: any
        ) => ({
          ...(options.adjustForTodayUncompletedPlannedTSS
            ? { ctl: 41, atl: 36 }
            : { ctl: 43, atl: 48 }),
          day: new Date('2026-03-03T00:00:00Z')
        })) as any)

        const result = await forecast({
          start_date: '2026-03-03',
          end_date: '2026-03-04',
          planned_workouts: given
        })
        expect(result.predictions[0]).toMatchObject({ ctl: 41, atl: 36 })
      })
      it('simulates rest for an empty schedule', async () => {
        const range = { start_date: '2026-03-04', end_date: '2026-03-04' }
        const calendar = await forecast(range)
        const rest = await forecast({ ...range, planned_workouts: [] })

        expect(rest.predictions[0].atl).toBeLessThan(50)
        expect(calendar.predictions[0].atl).toBeGreaterThan(50)
      })

      it('counts the training between today and a later start', async () => {
        const whole = await forecast({ start_date: '2026-03-03', end_date: '2026-03-12' })
        const later = await forecast({ start_date: '2026-03-08', end_date: '2026-03-12' })

        expect(later.predictions[0].date).toBe('2026-03-08')
        expect(later.predictions).toEqual(whole.predictions.slice(5))
      })

      it('keeps what was recorded for the days that have passed', async () => {
        const recorded = { date: new Date('2026-03-02T00:00:00Z'), ctl: 50, atl: 55, tsb: -5 }
        vi.mocked(calculatePMCForDateRange).mockResolvedValueOnce([recorded] as any)
        vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([])

        const result = await forecast({ start_date: '2026-03-02', end_date: '2026-03-03' })

        expect(result.predictions[0]).toEqual({ date: '2026-03-02', ctl: 50, atl: 55, tsb: -5 })
        expect(vi.mocked(calculateProjectedPMC).mock.lastCall!.slice(0, 4)).toEqual([
          new Date('2026-03-03T00:00:00Z'),
          new Date('2026-03-03T00:00:00Z'),
          50,
          55
        ])
      })

      it('counts no missed plan when the range lies in the past', async () => {
        const past = await forecast({ start_date: '2026-02-27', end_date: '2026-03-02' })

        expect(prisma.plannedWorkout.findMany).not.toHaveBeenCalled()
        expect(past.predictions).toHaveLength(4)
        expect(past.predictions[3].atl).toBeLessThan(50)
      })

      it('uses the calendar only before the first given workout', async () => {
        const given = [{ date: '2026-03-10', tss: 100 }]
        const range = { start_date: '2026-03-08', end_date: '2026-03-12' }
        const result = await forecast({ ...range, planned_workouts: given })

        expect(prisma.plannedWorkout.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              date: { gte: new Date('2026-03-03'), lte: new Date('2026-03-07') }
            })
          })
        )
        const workloads = vi.mocked(calculateProjectedPMC).mock.lastCall![4]
        expect(workloads.map((w) => w.tss)).toEqual([200, 100])
        expect(result.predictions).toHaveLength(5)
      })
    })

    it('should forecast from provided planned workouts and include metric forecasts', async () => {
      vi.setSystemTime(new Date('2026-03-20T12:00:00Z'))
      vi.mocked(getInitialPMCValues).mockResolvedValue({ ctl: 35, atl: 40 })
      vi.mocked(calculateProjectedPMC).mockReturnValue([
        { date: new Date('2026-03-20T00:00:00Z'), ctl: 35.8, atl: 41.3, tsb: -5.5, tss: 70 },
        { date: new Date('2026-03-21T00:00:00Z'), ctl: 36.2, atl: 42.5, tsb: -6.3, tss: 80 }
      ] as any)
      vi.mocked(prisma.workout.findMany).mockResolvedValue([] as any)
      vi.mocked(prisma.user.findUnique).mockResolvedValue({ ftp: 230 } as any)
      vi.mocked(prisma.workout.findFirst).mockResolvedValue({ maxWatts: 820 } as any)
      vi.useFakeTimers({ now: new Date('2026-03-20T06:00:00Z'), toFake: ['Date'] })

      const result = await tools.forecast_training_load.execute(
        {
          start_date: '2026-03-20',
          end_date: '2026-03-21',
          focus_metric: 'CTL',
          planned_workouts: [{ date: '2026-03-20', tss: 75, duration_minutes: 75, type: 'Tempo' }]
        },
        { toolCallId: '1', messages: [], context: {} }
      )

      vi.useRealTimers()
      expect(getInitialPMCValues).toHaveBeenCalledWith(
        userId,
        new Date('2026-03-20T00:00:00Z'),
        undefined,
        { timezone: 'UTC', exactProviderLoads: false }
      )
      expect(calculateProjectedPMC).toHaveBeenCalled()
      expect(result).toMatchObject({
        predictions: [
          { date: '2026-03-20', ctl: 35.8, atl: 41.3, tsb: -5.5 },
          { date: '2026-03-21', ctl: 36.2, atl: 42.5, tsb: -6.3 }
        ],
        summary: expect.any(String),
        ftp_forecast: {
          date: '2026-03-21',
          confidence: expect.any(Number)
        },
        peak_power_forecast: {
          date: '2026-03-21',
          confidence: expect.any(Number)
        },
        focus_metric: 'CTL'
      })
    })

    it('counts a completed workout without a load as 0, and estimates a planned one (CW-1411)', async () => {
      vi.mocked(getInitialPMCValues).mockResolvedValue({ ctl: 0, atl: 0 })
      vi.mocked(prisma.workout.findMany).mockResolvedValue([
        { date: new Date('2026-03-01T00:00:00Z'), tss: null, durationSec: 3600, type: 'Walk' }
      ] as any)
      vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
        { date: new Date('2099-03-03T00:00:00Z'), tss: null, durationSec: 3600, type: 'Ride' }
      ] as any)
      vi.mocked(calculateProjectedPMC).mockReturnValue([])

      await tools.forecast_training_load.execute(
        { start_date: '2026-03-01', end_date: '2099-03-03' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(vi.mocked(calculateProjectedPMC).mock.lastCall![4]).toEqual([
        { date: new Date('2026-03-01T00:00:00Z'), tss: 0 },
        { date: new Date('2099-03-03T00:00:00Z'), tss: 50 }
      ])
    })

    it('should include completed workouts before future planned projection windows', async () => {
      vi.mocked(getInitialPMCValues).mockResolvedValue({ ctl: 0, atl: 0 })
      vi.mocked(prisma.workout.findMany).mockResolvedValue([
        { date: new Date('2026-03-01T00:00:00Z'), tss: 80, durationSec: 3600, type: 'Run' },
        { date: new Date('2026-03-02T00:00:00Z'), tss: null, hrLoad: 65, durationSec: 3600 }
      ] as any)
      vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
        { date: new Date('2026-03-03T00:00:00Z'), tss: 50, durationSec: 3600, type: 'Run' }
      ] as any)
      vi.mocked(calculateProjectedPMC).mockReturnValue([
        { date: new Date('2026-03-01T00:00:00Z'), ctl: 1, atl: 2, tsb: -1, tss: 80 },
        { date: new Date('2026-03-02T00:00:00Z'), ctl: 1, atl: 1.5, tsb: -0.5, tss: 0 },
        { date: new Date('2026-03-03T00:00:00Z'), ctl: 2, atl: 3, tsb: -1, tss: 50 }
      ] as any)
      vi.mocked(prisma.user.findUnique).mockResolvedValue({ ftp: 230 } as any)
      vi.mocked(prisma.workout.findFirst).mockResolvedValue({ maxWatts: 820 } as any)
      // Days that have passed come from the recorded loads, so the projection starts today
      vi.useFakeTimers({ now: new Date('2026-03-03T06:00:00Z'), toFake: ['Date'] })

      await tools.forecast_training_load.execute(
        {
          start_date: '2026-03-01',
          end_date: '2026-03-03'
        },
        { toolCallId: '1', messages: [], context: {} }
      )
      vi.useRealTimers()

      expect(prisma.workout.findMany).toHaveBeenCalledWith({
        where: {
          userId,
          isDuplicate: false,
          date: {
            gte: new Date('2026-03-01T00:00:00Z'),
            lte: new Date('2026-03-03T23:59:59.999Z')
          }
        },
        select: {
          date: true,
          tss: true,
          trainingLoad: true,
          hrLoad: true,
          source: true,
          manuallyEditedFields: true,
          tssEstimate: true,
          trimp: true,
          durationSec: true,
          type: true
        },
        orderBy: { date: 'asc' }
      })
      expect(calculateProjectedPMC).toHaveBeenCalledWith(
        new Date('2026-03-03T00:00:00Z'),
        new Date('2026-03-03T00:00:00Z'),
        0,
        0,
        [
          { date: new Date('2026-03-01T00:00:00Z'), tss: 80 },
          { date: new Date('2026-03-02T00:00:00Z'), tss: 65 },
          { date: new Date('2026-03-03T00:00:00Z'), tss: 50 }
        ]
      )
    })

    it('should use athlete local-day boundaries (not raw UTC) for the historical workout query', async () => {
      // America/Los_Angeles is UTC-8 (PST) in early March 2026. Fixing this
      // bug means the historical Workout query boundaries must reflect the
      // LA calendar day rather than raw UTC midnight of the date strings.
      vi.mocked(getInitialPMCValues).mockResolvedValue({ ctl: 10, atl: 12 })
      vi.mocked(prisma.workout.findMany).mockResolvedValue([] as any)
      vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([] as any)
      vi.mocked(calculateProjectedPMC).mockReturnValue([
        { date: new Date('2026-03-01T00:00:00Z'), ctl: 10, atl: 12, tsb: -2, tss: 0 },
        { date: new Date('2026-03-03T00:00:00Z'), ctl: 10, atl: 12, tsb: -2, tss: 0 }
      ] as any)
      vi.mocked(prisma.user.findUnique).mockResolvedValue({ ftp: null } as any)
      vi.mocked(prisma.workout.findFirst).mockResolvedValue(null as any)

      const laTools = analysisTools(userId, 'America/Los_Angeles', mockSettings)

      await laTools.forecast_training_load.execute(
        {
          start_date: '2026-03-01',
          end_date: '2026-03-03'
        },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(prisma.workout.findMany).toHaveBeenCalledWith({
        where: {
          userId,
          isDuplicate: false,
          date: {
            gte: new Date('2026-03-01T08:00:00.000Z'),
            lte: new Date('2026-03-04T07:59:59.999Z')
          }
        },
        select: {
          date: true,
          tss: true,
          trainingLoad: true,
          hrLoad: true,
          source: true,
          manuallyEditedFields: true,
          tssEstimate: true,
          trimp: true,
          durationSec: true,
          type: true
        },
        orderBy: { date: 'asc' }
      })
    })

    it('should include a same-day workout logged after local midnight in the historical query window', async () => {
      // Regression test for the day-boundary bug: historicalQueryEnd was
      // computed with getStartOfLocalDateUTC instead of getEndOfLocalDateUTC,
      // so a workout completed later in the local day (after local midnight,
      // i.e. later than the raw UTC start-of-day anchor) was excluded from
      // the `lte` bound and silently dropped from the forecast's historical
      // training-load calculation.
      //
      // America/Los_Angeles is UTC-8 (PST) in early March 2026. An athlete
      // completes a workout at 18:00 local on 2026-03-03 (02:00 UTC the next day) and
      // requests a same-day forecast. The historical query's `lte` bound
      // must extend through end-of-day local time (2026-03-04T07:59:59.999Z)
      // so the workout is included, not truncated at start-of-day
      // (2026-03-03T08:00:00.000Z).
      const workoutAfterLocalMidnight = {
        date: new Date('2026-03-04T02:00:00.000Z'),
        tss: 65,
        durationSec: 3600,
        type: 'Ride'
      }

      vi.mocked(getInitialPMCValues).mockResolvedValue({ ctl: 10, atl: 12 })
      vi.mocked(prisma.workout.findMany).mockResolvedValue([workoutAfterLocalMidnight] as any)
      vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([] as any)
      vi.mocked(calculateProjectedPMC).mockReturnValue([
        { date: new Date('2026-03-01T00:00:00Z'), ctl: 10, atl: 12, tsb: -2, tss: 0 },
        { date: new Date('2026-03-03T00:00:00Z'), ctl: 10, atl: 12, tsb: -2, tss: 65 }
      ] as any)
      vi.mocked(prisma.user.findUnique).mockResolvedValue({ ftp: null } as any)
      vi.mocked(prisma.workout.findFirst).mockResolvedValue(null as any)

      const laTools = analysisTools(userId, 'America/Los_Angeles', mockSettings)

      await laTools.forecast_training_load.execute(
        {
          start_date: '2026-03-01',
          end_date: '2026-03-03'
        },
        { toolCallId: '1', messages: [], context: {} }
      )

      // The query window must reach end-of-local-day so the 02:00Z workout
      // (18:00 local) falls within the `lte` bound.
      expect(prisma.workout.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            date: {
              gte: new Date('2026-03-01T08:00:00.000Z'),
              lte: new Date('2026-03-04T07:59:59.999Z')
            }
          })
        })
      )
      expect(workoutAfterLocalMidnight.date.getTime()).toBeLessThanOrEqual(
        new Date('2026-03-04T07:59:59.999Z').getTime()
      )

      expect(calculateProjectedPMC).toHaveBeenCalledWith(
        expect.any(Date),
        expect.any(Date),
        10,
        12,
        expect.arrayContaining([
          expect.objectContaining({ date: new Date('2026-03-03T00:00:00.000Z'), tss: 65 })
        ])
      )
    })

    it('should reject invalid date ranges', async () => {
      const result = await tools.forecast_training_load.execute(
        {
          start_date: '2026-02-21',
          end_date: '2026-02-20'
        },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toEqual({ error: 'start_date must be on or before end_date' })
    })
  })

  describe('create_chart', () => {
    it('should accept all supported chart types', () => {
      const schema = tools.create_chart.inputSchema as any
      const supported = [
        'line',
        'area',
        'bar',
        'stackedBar',
        'doughnut',
        'radar',
        'scatter',
        'bubble',
        'mixed'
      ]

      for (const type of supported) {
        const payload =
          type === 'scatter' || type === 'bubble'
            ? {
                type,
                title: 'Scatter',
                datasets: [{ label: 'Series', data: [{ x: 100, y: 160, r: 8 }] }]
              }
            : type === 'mixed'
              ? {
                  type,
                  title: 'Mixed',
                  labels: ['A', 'B'],
                  datasets: [
                    { label: 'Volume', type: 'bar', data: [1, 2] },
                    { label: 'Trend', type: 'line', data: [1, 2] }
                  ]
                }
              : {
                  type,
                  title: 'Chart',
                  labels: ['A', 'B'],
                  datasets: [{ label: 'Series', data: [1, 2] }]
                }

        expect(() => schema.parse(payload)).not.toThrow()
      }
    })

    it('should reject label/data length mismatch for non-scatter charts', () => {
      const schema = tools.create_chart.inputSchema as any
      expect(() =>
        schema.parse({
          type: 'line',
          title: 'Invalid',
          labels: ['A', 'B'],
          datasets: [{ label: 'Series', data: [1] }]
        })
      ).toThrow()
    })

    it('should reject numeric scatter data points', () => {
      const schema = tools.create_chart.inputSchema as any
      expect(() =>
        schema.parse({
          type: 'scatter',
          title: 'Invalid Scatter',
          datasets: [{ label: 'Series', data: [1, 2, 3] }]
        })
      ).toThrow()
    })

    it('should reject numeric bubble data points', () => {
      const schema = tools.create_chart.inputSchema as any
      expect(() =>
        schema.parse({
          type: 'bubble',
          title: 'Invalid Bubble',
          datasets: [{ label: 'Series', data: [1, 2, 3] }]
        })
      ).toThrow()
    })

    it('should pass through args with success flag', async () => {
      const args = {
        type: 'line',
        title: 'TSS Chart',
        labels: ['M', 'T'],
        datasets: [{ label: 'TSS', data: [50, 100] }]
      }

      const result = await tools.create_chart.execute(args as any, {
        toolCallId: '1',
        messages: [],
        context: {}
      })

      expect(result).toEqual({ success: true, ...args })
    })
  })
})
