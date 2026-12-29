import { execFileSync } from 'node:child_process'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { getStressScore } from '../../../../shared/training-load'
import {
  calculateCTL,
  calculateATL,
  calculateTSB,
  getFormStatus,
  getTSBColorClass,
  calculatePMCForDateRange,
  getInitialPMCValues,
  getCurrentFitnessSummary,
  calculateProjectedPMC,
  type PMCMetrics
} from '../../../../server/utils/training-stress'
import { prisma } from '../../../../server/utils/db'

// Mock prisma
vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    workout: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn()
    },
    plannedWorkout: {
      findMany: vi.fn()
    },
    user: {
      findUnique: vi.fn()
    },
    wellness: {
      findMany: vi.fn(),
      findFirst: vi.fn()
    }
  }
}))

describe('Training Stress Utils', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.workout.findMany).mockResolvedValue([])
    vi.mocked(prisma.wellness.findMany).mockResolvedValue([])
  })

  // Test workers cannot change their own timezone, so the loops run in a separate process.
  it('moves forward one day at a time on a server west of UTC', () => {
    const script = `
      import { calculatePMCForDateRange, calculateProjectedPMC } from './server/utils/training-stress'
      const none = { findMany: async () => [] }
      const range = [new Date('2026-02-27'), new Date('2026-03-10')] as const
      const zone = { timezone: 'America/New_York' }
      calculatePMCForDateRange(...range, 'user1', 42, 70, { workout: none, wellness: none }, zone)
        .then((chart) => {
          const projected = calculateProjectedPMC(...range, 42, 70, [])
          console.log(JSON.stringify({ offset: range[0].getTimezoneOffset(), chart, projected }))
          process.exit(0)
        })
    `
    const output = execFileSync(
      process.execPath,
      ['--max-old-space-size=512', '--import', 'tsx', '--input-type=module-typescript'],
      { input: script, env: { ...process.env, TZ: 'America/New_York' }, timeout: 40_000 }
    )
    const { offset, chart, projected } = JSON.parse(output.toString().trim().split('\n').at(-1)!)
    const days = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2026, 1, 27 + i)).toJSON())

    expect(offset).toBe(300)
    expect(chart.map((d: any) => d.date)).toEqual(days)
    expect(projected.map((d: any) => d.date)).toEqual(days)
    expect(chart[1].atl).toBeCloseTo(51.43, 2) // 70 * (6/7)^2
  }, 60_000)

  describe('Pure Functions', () => {
    it('calculateCTL should calculate correct CTL based on time constant of 42', () => {
      // CTL_today = CTL_yesterday + (TSS_today - CTL_yesterday) / 42
      const prevCTL = 50
      const todayTSS = 100
      const expected = 50 + (100 - 50) / 42
      expect(calculateCTL(prevCTL, todayTSS)).toBeCloseTo(expected)
    })

    it('calculateATL should calculate correct ATL based on time constant of 7', () => {
      // ATL_today = ATL_yesterday + (TSS_today - ATL_yesterday) / 7
      const prevATL = 50
      const todayTSS = 100
      const expected = 50 + (100 - 50) / 7
      expect(calculateATL(prevATL, todayTSS)).toBeCloseTo(expected)
    })

    it('calculateTSB should return null if inputs are null', () => {
      expect(calculateTSB(null, 50)).toBeNull()
      expect(calculateTSB(50, null)).toBeNull()
      expect(calculateTSB(null, null)).toBeNull()
    })

    it('calculateTSB should return correct TSB', () => {
      expect(calculateTSB(100, 80)).toBe(20)
      expect(calculateTSB(80, 100)).toBe(-20)
    })

    it('getStressScore should prioritize tss > training load > heart rate load > trimp', () => {
      expect(getStressScore({ tss: 100, trainingLoad: 80, hrLoad: 50, trimp: 20 })).toBe(100)
      expect(getStressScore({ tss: 0, trainingLoad: 80, hrLoad: 50, trimp: 20 })).toBe(0)
      expect(getStressScore({ tss: null, trainingLoad: 80, hrLoad: 50, trimp: 20 })).toBe(80)
      expect(getStressScore({ hrLoad: 50, trimp: 20 })).toBe(50)
      // Stored for a sensor that sent no usable data
      expect(getStressScore({ hrLoad: 0, trimp: 20 })).toBe(20)
      expect(getStressScore({ trimp: 20 })).toBe(20)
      expect(getStressScore({})).toBe(0)
    })

    it('getFormStatus should return correct status based on TSB', () => {
      expect(getFormStatus(30)).toMatchObject({ status: 'No Fitness', color: 'gray' })
      expect(getFormStatus(10)).toMatchObject({ status: 'Performance', color: 'green' })
      expect(getFormStatus(0)).toMatchObject({ status: 'Maintenance', color: 'yellow' })
      expect(getFormStatus(-15)).toMatchObject({ status: 'Productive', color: 'blue' })
      expect(getFormStatus(-30)).toMatchObject({ status: 'Cautionary', color: 'orange' })
      expect(getFormStatus(-50)).toMatchObject({ status: 'Overreaching', color: 'red' })
    })

    it('getTSBColorClass should return correct color class', () => {
      expect(getTSBColorClass(null)).toBe('text-gray-400')
      expect(getTSBColorClass(10)).toContain('green')
      expect(getTSBColorClass(0)).toContain('yellow')
      expect(getTSBColorClass(-15)).toContain('blue')
      expect(getTSBColorClass(-30)).toContain('red') // Cautionary and Overreaching both red? Let's check impl.
      // Implementation:
      // >= 5 green
      // >= -10 yellow
      // >= -25 blue
      // else red
      expect(getTSBColorClass(-24)).toContain('blue')
      expect(getTSBColorClass(-26)).toContain('red')
    })
  })

  describe('calculatePMCForDateRange', () => {
    it.each([
      { manuallyEditedFields: [], expected: 48 },
      { manuallyEditedFields: ['tss'], expected: 0 }
    ])(
      'uses the selected Garmin load for $manuallyEditedFields',
      async ({ manuallyEditedFields, expected }) => {
        const row = {
          id: 'ride',
          date: new Date('2023-01-01T10:00:00Z'),
          source: 'garmin',
          tss: 0,
          hrLoad: 48,
          trimp: 60,
          tssEstimate: null,
          manuallyEditedFields
        }
        vi.mocked(prisma.workout.findMany).mockImplementationOnce(
          ({ select }: any) =>
            Promise.resolve([
              Object.fromEntries(Object.entries(row).filter(([key]) => select[key]))
            ]) as any
        )
        const day = new Date('2023-01-01')
        const curve = await calculatePMCForDateRange(day, day, 'user1', 50, 50)
        expect(curve[0]!.tss).toBe(expected)
      }
    )

    it('should calculate PMC correctly merging workouts and wellness', async () => {
      const userId = 'user1'
      const startDate = new Date('2023-01-01T00:00:00Z')
      const endDate = new Date('2023-01-03T00:00:00Z')

      const workouts = [
        { date: new Date('2023-01-01T10:00:00Z'), tss: 100, ctl: null, atl: null },
        { date: new Date('2023-01-02T10:00:00Z'), tss: 50, ctl: null, atl: null }
      ]

      const wellness = [
        { date: new Date('2023-01-02T00:00:00Z'), ctl: 60, atl: 70 } // Truth for day 2
      ]

      vi.mocked(prisma.workout.findMany).mockResolvedValue(workouts as any)
      vi.mocked(prisma.wellness.findMany).mockResolvedValue(wellness as any)

      const result = await calculatePMCForDateRange(startDate, endDate, userId, 50, 50)

      expect(result).toHaveLength(3) // Jan 1, Jan 2, Jan 3

      // Day 1: Calculated from initial (50, 50) + 100 TSS
      // CTL = 50 + (100 - 50)/42 = 51.19
      // ATL = 50 + (100 - 50)/7 = 57.14
      expect(result[0].date).toEqual(new Date('2023-01-01T00:00:00.000Z'))
      expect(result[0].ctl).toBeCloseTo(51.19, 2)
      expect(result[0].atl).toBeCloseTo(57.14, 2)
      expect(result[0].tss).toBe(100)

      // Day 2: Overridden by wellness (60, 70)
      expect(result[1].date).toEqual(new Date('2023-01-02T00:00:00.000Z'))
      expect(result[1].ctl).toBe(60)
      expect(result[1].atl).toBe(70)
      expect(result[1].tss).toBe(50)

      // Day 3: Calculated from Day 2 (60, 70) + 0 TSS
      // CTL = 60 + (0 - 60)/42 = 58.57
      // ATL = 70 + (0 - 70)/7 = 60.00
      expect(result[2].date).toEqual(new Date('2023-01-03T00:00:00.000Z'))
      expect(result[2].ctl).toBeCloseTo(58.57, 2)
      expect(result[2].atl).toBeCloseTo(60.0, 2)
      expect(result[2].tss).toBe(0)
    })
  })

  describe('sessions per day', () => {
    it('counts each workout with a load, not each active day', async () => {
      const at = (hour: number, tss: number) => ({
        date: new Date(Date.UTC(2023, 0, 1, hour)),
        tss,
        ctl: null,
        atl: null
      })
      vi.mocked(prisma.workout.findMany).mockResolvedValue([at(8, 30), at(17, 70)] as any)
      vi.mocked(prisma.wellness.findMany).mockResolvedValue([])

      const day = new Date('2023-01-01T00:00:00Z')
      const [metric] = await calculatePMCForDateRange(day, day, 'user1', 0, 0)

      expect(metric).toMatchObject({ tss: 100, workoutCount: 2 })
    })

    it('tells sessions without any load from those with an entered zero', async () => {
      const at = (hour: number, rest: object) => ({
        date: new Date(Date.UTC(2023, 0, 1, hour)),
        ctl: null,
        atl: null,
        ...rest
      })
      vi.mocked(prisma.workout.findMany).mockResolvedValue([
        at(8, { tss: 80 }),
        at(12, { tss: null }),
        at(17, { tss: 0, source: 'manual', manuallyEditedFields: ['tss'] })
      ] as any)
      vi.mocked(prisma.wellness.findMany).mockResolvedValue([])

      const day = new Date('2023-01-01T00:00:00Z')
      const [metric] = await calculatePMCForDateRange(day, day, 'user1', 0, 0)

      expect(metric).toMatchObject({ workoutCount: 3, unmeasuredWorkoutCount: 1 })
    })

    it('counts a session entered with no load', async () => {
      const at = (hour: number, tss: number) => ({
        date: new Date(Date.UTC(2023, 0, 1, hour)),
        tss,
        ctl: null,
        atl: null
      })
      vi.mocked(prisma.workout.findMany).mockResolvedValue([at(8, 100), at(17, 0)] as any)
      vi.mocked(prisma.wellness.findMany).mockResolvedValue([])

      const day = new Date('2023-01-01T00:00:00Z')
      const [metric] = await calculatePMCForDateRange(day, day, 'user1', 0, 0)

      expect(metric).toMatchObject({ tss: 100, workoutCount: 2 })
    })
  })

  describe('getInitialPMCValues', () => {
    it('should return 0,0 if no data found', async () => {
      vi.mocked(prisma.workout.findFirst).mockResolvedValue(null)
      vi.mocked(prisma.wellness.findFirst).mockResolvedValue(null)

      const result = await getInitialPMCValues('user1', new Date())
      expect(result).toEqual({ ctl: 0, atl: 0 })
    })

    it('should prefer workout if newer', async () => {
      vi.mocked(prisma.workout.findFirst).mockResolvedValue({
        date: new Date('2023-01-05'),
        ctl: 100,
        atl: 100
      } as any)
      vi.mocked(prisma.wellness.findFirst).mockResolvedValue({
        date: new Date('2023-01-01'),
        ctl: 50,
        atl: 50
      } as any)

      const result = await getInitialPMCValues('user1', new Date('2023-01-06'))
      expect(result).toEqual({ ctl: 100, atl: 100 })
    })

    it('should prefer wellness if newer', async () => {
      vi.mocked(prisma.workout.findFirst).mockResolvedValue({
        date: new Date('2023-01-01'),
        ctl: 50,
        atl: 50
      } as any)
      vi.mocked(prisma.wellness.findFirst).mockResolvedValue({
        date: new Date('2023-01-05'),
        ctl: 100,
        atl: 100
      } as any)

      const result = await getInitialPMCValues('user1', new Date('2023-01-06'))
      expect(result).toEqual({ ctl: 100, atl: 100 })
    })

    it('decays the rest days before the range', async () => {
      vi.mocked(prisma.workout.findFirst).mockResolvedValue({
        date: new Date('2023-01-05T18:00:00.000Z'),
        ctl: 100,
        atl: 100
      } as any)
      vi.mocked(prisma.wellness.findFirst).mockResolvedValue(null)

      const result = await getInitialPMCValues('user1', new Date('2023-01-08'))
      expect(result.ctl).toBeCloseTo(100 * (41 / 42) ** 2)
      expect(result.atl).toBeCloseTo(100 * (6 / 7) ** 2)
    })
  })

  describe('getCurrentFitnessSummary', () => {
    it('should return default summary if no data', async () => {
      vi.mocked(prisma.workout.findFirst).mockResolvedValue(null)
      vi.mocked(prisma.wellness.findFirst).mockResolvedValue(null)

      const result = await getCurrentFitnessSummary('user1')
      expect(result).toMatchObject({ ctl: 0, atl: 0, tsb: 0 })
    })

    it('should prioritize wellness if same day as workout', async () => {
      const today = new Date('2023-01-01T12:00:00Z')
      vi.mocked(prisma.workout.findFirst).mockResolvedValue({
        date: today,
        ctl: 50,
        atl: 50
      } as any)
      vi.mocked(prisma.wellness.findFirst).mockResolvedValue({
        date: today,
        ctl: 60,
        atl: 60
      } as any)

      vi.useFakeTimers({ now: today })
      const result = await getCurrentFitnessSummary('user1').finally(() => vi.useRealTimers())
      expect(result).toMatchObject({ ctl: 60, atl: 60 })
    })

    it('should subtract today uncompleted planned TSS when readiness mode is enabled', async () => {
      const today = new Date()
      today.setUTCHours(0, 0, 0, 0)

      vi.mocked(prisma.workout.findFirst)
        .mockResolvedValueOnce({
          date: new Date(today.getTime() - 24 * 60 * 60 * 1000),
          ctl: 50,
          atl: 50
        } as any)
        .mockResolvedValueOnce({
          date: new Date(today.getTime() - 24 * 60 * 60 * 1000),
          ctl: 50,
          atl: 50
        } as any)
      vi.mocked(prisma.wellness.findFirst)
        .mockResolvedValueOnce({
          date: today,
          ctl: 80,
          atl: 100
        } as any)
        .mockResolvedValueOnce({
          date: new Date(today.getTime() - 24 * 60 * 60 * 1000),
          ctl: 60,
          atl: 70
        } as any)
      vi.mocked(prisma.workout.findMany).mockResolvedValue([
        { date: today, tss: 30, ctl: 75, atl: 95 }
      ] as any)

      const result = await getCurrentFitnessSummary('user1', undefined, {
        adjustForTodayUncompletedPlannedTSS: true,
        timezone: 'UTC'
      })

      expect(result.ctl).toBeCloseTo(59.2857, 4)
      expect(result.atl).toBeCloseTo(64.2857, 4)
      expect(result.tsb).toBeCloseTo(-5, 4)
    })
  })

  describe("today's planned load in a first ever record", () => {
    it.each([
      ['of our formula', 1, 6, 0, 0],
      ['of Intervals.icu', 0.9882, 5.5911, 0, 0],
      // An athlete with a history that we do not have
      ['of a trained athlete', 60, 70, 60, 70]
    ])('is left out when the loads are those %s', async (_name, ctl, atl, openCtl, openAtl) => {
      const today = new Date()
      today.setUTCHours(0, 0, 0, 0)
      vi.mocked(prisma.workout.findFirst).mockResolvedValue(null)
      vi.mocked(prisma.workout.findMany).mockResolvedValue([])
      vi.mocked(prisma.wellness.findMany).mockResolvedValue([] as any)
      vi.mocked(prisma.wellness.findFirst).mockImplementation((async ({ where }: any) =>
        where.date?.lt > today ? { date: today, ctl, atl } : null) as any)
      if (openCtl)
        vi.mocked(prisma.wellness.findMany).mockResolvedValue([
          { date: today, ctl, atl, history: null }
        ] as any)

      const summary = await getCurrentFitnessSummary('user1', undefined, {
        adjustForTodayUncompletedPlannedTSS: true,
        timezone: 'UTC'
      })
      expect(summary).toMatchObject({ ctl: openCtl, atl: openAtl })
    })
  })

  describe('calculateProjectedPMC', () => {
    it('should calculate projected metrics', () => {
      const startDate = new Date('2023-01-01T00:00:00Z')
      const endDate = new Date('2023-01-02T00:00:00Z')
      const initialCTL = 50
      const initialATL = 50
      const plannedWorkouts = [{ date: new Date('2023-01-01T10:00:00Z'), tss: 100 }]

      const result = calculateProjectedPMC(
        startDate,
        endDate,
        initialCTL,
        initialATL,
        plannedWorkouts
      )

      expect(result).toHaveLength(2)

      // Day 1
      expect(result[0].ctl).toBeCloseTo(51.19, 2)
      expect(result[0].atl).toBeCloseTo(57.14, 2)

      // Day 2 (0 TSS)
      expect(result[1].ctl).toBeCloseTo(49.97, 2) // Calculated from Day 1 values
      expect(result[1].atl).toBeCloseTo(48.98, 2)
    })
  })

  describe('with only one load entered by hand', () => {
    const date = new Date('2026-03-02T00:00:00Z')
    const entry = { date, ctl: 45, atl: null }
    const range = [date, date] as const

    it('shows the entered value and calculates the other', async () => {
      vi.mocked(prisma.wellness.findMany).mockResolvedValue([
        { ...entry, history: [{ source: 'manual', changes: 'created', changedFields: ['ctl'] }] }
      ] as any)

      const [day] = await calculatePMCForDateRange(...range, 'user1', 0, 7, undefined, {
        timezone: 'UTC'
      })

      expect(day).toMatchObject({ ctl: 45, atl: 6 })
    })

    it('leaves a provider record with a missing value alone', async () => {
      vi.mocked(prisma.wellness.findMany).mockResolvedValue([
        { ...entry, history: [{ source: 'intervals', changes: 'created' }] }
      ] as any)

      const [day] = await calculatePMCForDateRange(...range, 'user1', 0, 7, undefined, {
        timezone: 'UTC'
      })

      expect(day).toMatchObject({ ctl: 0, atl: 6 })
    })

    it('starts the calculation from it when there is nothing else', async () => {
      vi.mocked(prisma.workout.findFirst).mockResolvedValue(null)
      vi.mocked(prisma.wellness.findFirst)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ date } as any)
      vi.mocked(prisma.wellness.findMany).mockResolvedValue([
        { ...entry, history: [{ source: 'manual', changes: 'created', changedFields: ['ctl'] }] }
      ] as any)

      const summary = await getCurrentFitnessSummary('user1', undefined, { timezone: 'UTC' })

      expect(summary.ctl).toBeGreaterThan(0)
    })
  })
})

describe('getFormStatus after weeks without training (CW-1455)', () => {
  it('reads positive form from lost fitness as no fitness, not as race form', () => {
    // CTL 60 and ATL 60, then 90 days without any load
    const loads = { ctl: 6.859, atl: 0.000057 }
    expect(getFormStatus(loads.ctl - loads.atl, loads).status).toBe('No Fitness')
  })

  it('keeps race form after a taper, and a neutral form without any history', () => {
    expect(getFormStatus(15, { ctl: 60, atl: 45 }).status).toBe('Performance')
    expect(getFormStatus(0, { ctl: 0, atl: 0 }).status).toBe('Maintenance')
  })
})
