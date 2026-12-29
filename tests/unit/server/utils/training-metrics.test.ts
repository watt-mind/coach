import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  calculateTSS,
  getZoneIndex,
  calculateZoneDistribution,
  calculateLoadTrends,
  calculateActivityBreakdown,
  calculateIntensityDistribution,
  generateTrainingContext,
  formatTrainingContextForPrompt,
  DEFAULT_HR_ZONES,
  DEFAULT_POWER_ZONES,
  calculateZoneSeconds
} from '../../../../server/utils/training-metrics'
import { prisma } from '../../../../server/utils/db'
import { sportSettingsRepository } from '../../../../server/utils/repositories/sportSettingsRepository'

// Mock prisma
vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    user: {
      findUnique: vi.fn()
    },
    workoutStream: {
      findMany: vi.fn()
    },
    workout: {
      findMany: vi.fn(),
      findFirst: vi.fn()
    },
    plannedWorkout: {
      findMany: vi.fn()
    },
    wellness: {
      findMany: vi.fn(),
      findFirst: vi.fn()
    }
  }
}))

// Mock sportSettingsRepository
vi.mock('../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getDefault: vi.fn(),
    getForActivityType: vi.fn()
  }
}))

// As the database, which returns a record only for the days that are asked for
const storedOn = (record: { date: Date; ctl: number; atl: number }) =>
  (async ({ where }: any) =>
    !where.date?.lt || record.date < where.date.lt ? record : null) as any

describe('Training Metrics Utils', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.workout.findFirst).mockResolvedValue(null as any)
    vi.mocked(prisma.wellness.findFirst).mockResolvedValue(null as any)
    vi.mocked(prisma.wellness.findMany).mockResolvedValue([])
  })

  describe('calculateTSS', () => {
    it('resolves an unedited provider zero before falling back to the plan', () => {
      const ride = { source: 'garmin', tss: 0, hrLoad: 48, trimp: 60, plannedTss: 55 }
      expect(calculateTSS({ ...ride, manuallyEditedFields: [] })).toBe(48)
      expect(calculateTSS({ ...ride, manuallyEditedFields: ['tss'] })).toBe(0)
    })

    it('should calculate TSS from fields in priority order', () => {
      expect(calculateTSS({ tss: 100, trimp: 50, plannedTss: 20 })).toBe(100)
      expect(calculateTSS({ hrLoad: 70, trimp: 50, plannedTss: 20 })).toBe(70)
      expect(calculateTSS({ trimp: 50, plannedTss: 20 })).toBe(50)
      expect(calculateTSS({ plannedTss: 20 })).toBe(20)
      expect(calculateTSS({})).toBe(0)
    })
  })

  describe('getZoneIndex', () => {
    const zones = [
      { name: 'Z1', min: 0, max: 100 },
      { name: 'Z2', min: 101, max: 200 }
    ]

    it('should return correct index for value in zone', () => {
      expect(getZoneIndex(50, zones)).toBe(0)
      expect(getZoneIndex(150, zones)).toBe(1)
    })

    it('should return last zone index if value is above all zones', () => {
      expect(getZoneIndex(300, zones)).toBe(1)
    })

    it('should return -1 if value is not in any zone (e.g. negative if zones start at 0)', () => {
      expect(getZoneIndex(-10, zones)).toBe(-1)
    })
  })

  describe('calculateZoneDistribution', () => {
    const userId = 'user1'
    const workoutIds = ['w1']

    it('should return empty object if no workouts', async () => {
      const result = await calculateZoneDistribution([], userId)
      expect(result).toEqual({})
    })

    it('should calculate distribution using default profile zones', async () => {
      const mockZones = [
        { name: 'Z1', min: 0, max: 100 },
        { name: 'Z2', min: 101, max: 200 }
      ]
      vi.mocked(sportSettingsRepository.getDefault).mockResolvedValue({
        hrZones: mockZones,
        powerZones: mockZones
      } as any)
      vi.mocked(prisma.workout.findMany).mockResolvedValue([{ id: 'w1', type: 'Run' }] as any)
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        hrZones: mockZones,
        powerZones: mockZones
      } as any)

      vi.mocked(prisma.workoutStream.findMany).mockResolvedValue([
        {
          workoutId: 'w1',
          heartrate: [50, 150], // 1 in Z1, 1 in Z2
          watts: [50, 150], // 1 in Z1, 1 in Z2
          hrZoneTimes: null,
          powerZoneTimes: null
        }
      ] as any)

      const result = await calculateZoneDistribution(workoutIds, userId)

      expect(sportSettingsRepository.getForActivityType).toHaveBeenCalledWith(userId, 'Run')
      expect(result.hr).toBeDefined()
      expect(result.hr!.zones[0].percentage).toBe(50)
      expect(result.hr!.zones[1].percentage).toBe(50)
      expect(result.hr!.totalTime).toBe(2)

      expect(result.power).toBeDefined()
      expect(result.power!.zones[0].percentage).toBe(50)
      expect(result.power!.zones[1].percentage).toBe(50)
    })

    it('should use pre-calculated zone times if available', async () => {
      const mockZones = [
        { name: 'Z1', min: 0, max: 100 },
        { name: 'Z2', min: 101, max: 200 }
      ]
      vi.mocked(sportSettingsRepository.getDefault).mockResolvedValue({
        hrZones: mockZones,
        powerZones: mockZones
      } as any)
      vi.mocked(prisma.workout.findMany).mockResolvedValue([{ id: 'w1', type: 'Run' }] as any)
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        hrZones: mockZones,
        powerZones: mockZones
      } as any)

      vi.mocked(prisma.workoutStream.findMany).mockResolvedValue([
        {
          workoutId: 'w1',
          hrZoneTimes: [100, 300, 0, 0, 0], // 100s in Z1, 300s in Z2, need length >= 5
          powerZoneTimes: [200, 200, 0, 0, 0]
        }
      ] as any)

      const result = await calculateZoneDistribution(workoutIds, userId)

      expect(result.hr!.totalTime).toBe(400)
      expect(result.hr!.zones[0].percentage).toBe(25)
      expect(result.hr!.zones[1].percentage).toBe(75)

      expect(result.power!.totalTime).toBe(400)
      expect(result.power!.zones[0].percentage).toBe(50)
      expect(result.power!.zones[1].percentage).toBe(50)
    })

    it('reads each workout of a mixed selection against the zones of its sport', async () => {
      const zonesUpTo = (limit: number) => [
        { name: 'Z1', min: 0, max: limit },
        { name: 'Z2', min: limit + 1, max: 250 }
      ]
      vi.mocked(sportSettingsRepository.getDefault).mockResolvedValue({
        hrZones: [],
        powerZones: []
      } as any)
      vi.mocked(sportSettingsRepository.getForActivityType).mockImplementation((async (
        _userId: string,
        type: string
      ) => ({ hrZones: type === 'Run' ? zonesUpTo(100) : zonesUpTo(180) })) as any)
      vi.mocked(prisma.workout.findMany).mockResolvedValue([
        { id: 'w1', type: 'Run' },
        { id: 'w2', type: 'Ride' }
      ] as any)
      vi.mocked(prisma.workoutStream.findMany).mockResolvedValue([
        { workoutId: 'w1', heartrate: [140, 140] },
        { workoutId: 'w2', heartrate: [140, 140] }
      ] as any)

      const result = await calculateZoneDistribution(['w1', 'w2'], userId)

      expect(result.hr?.zones.map((zone) => zone.percentage)).toEqual([50, 50])
    })

    it('keeps sports with another number of zones apart', async () => {
      const five = ['Z1', 'Z2', 'Z3', 'Z4', 'Z5 Anaerobic']
      const seven = ['Z1', 'Z2', 'Z3', 'Z4', 'Z5a SuperThreshold', 'Z5b', 'Z5c']
      const zones = (names: string[]) =>
        names.map((name, i) => ({ name, min: i * 30 + (i && 1), max: (i + 1) * 30 }))
      vi.mocked(sportSettingsRepository.getDefault).mockResolvedValue({} as any)
      vi.mocked(sportSettingsRepository.getForActivityType).mockImplementation((async (
        _userId: string,
        type: string
      ) => ({ hrZones: zones(type === 'Run' ? five : seven) })) as any)
      vi.mocked(prisma.workout.findMany).mockResolvedValue([
        { id: 'w1', type: 'Run' },
        { id: 'w2', type: 'Ride' }
      ] as any)
      vi.mocked(prisma.workoutStream.findMany).mockResolvedValue([
        { workoutId: 'w1', heartrate: [140, 140] },
        { workoutId: 'w2', heartrate: [140, 140] }
      ] as any)

      const { hr } = await calculateZoneDistribution(['w1', 'w2'], userId)

      expect(hr?.zones.filter((z) => z.percentage > 0).map((z) => [z.name, z.percentage])).toEqual([
        ['Z5 Anaerobic (of 5 zones)', 50],
        ['Z5a SuperThreshold (of 7 zones)', 50]
      ])
    })

    it('gives no distribution without any zones or thresholds of the athlete', async () => {
      vi.mocked(sportSettingsRepository.getDefault).mockResolvedValue({ hrZones: [] } as any)
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        hrZones: []
      } as any)
      vi.mocked(prisma.workout.findMany).mockResolvedValue([{ id: 'w1', type: 'Run' }] as any)
      vi.mocked(prisma.workoutStream.findMany).mockResolvedValue([
        { workoutId: 'w1', heartrate: [140, 140], watts: [200, 200] }
      ] as any)

      expect(await calculateZoneDistribution(['w1'], userId)).toEqual({})
    })
  })

  describe('calculateLoadTrends', () => {
    it('should merge workout and wellness data correctly', async () => {
      const userId = 'user1'
      const startDate = new Date('2023-01-01')
      const endDate = new Date('2023-01-03')

      vi.mocked(prisma.workout.findMany).mockResolvedValue([
        { date: new Date('2023-01-01'), ctl: 10, atl: 10 },
        { date: new Date('2023-01-02'), ctl: 11, atl: 11 }
      ] as any)

      vi.mocked(prisma.wellness.findMany).mockResolvedValue([
        { date: new Date('2023-01-03'), ctl: 12, atl: 12 }
      ] as any)

      const result = await calculateLoadTrends(userId, startDate, endDate)

      expect(result).toHaveLength(3)
      expect(result[0].ctl).toBe(10)
      expect(result[0].tsb).toBe(0) // 10-10
      expect(result[1].ctl).toBe(11)
      expect(result[2].ctl).toBe(12)
    })
  })

  describe('calculateActivityBreakdown', () => {
    it('should aggregate activity stats', async () => {
      vi.mocked(prisma.workout.findMany).mockResolvedValue([
        { type: 'Run', durationSec: 3600, distanceMeters: 10000, tss: 100 },
        { type: 'Run', durationSec: 1800, distanceMeters: 5000, tss: 50 },
        { type: 'Ride', durationSec: 7200, distanceMeters: 40000, tss: 150 }
      ] as any)

      const result = await calculateActivityBreakdown('user1', new Date(), new Date())

      expect(result).toHaveLength(2)

      const run = result.find((r) => r.type === 'Run')
      expect(run).toBeDefined()
      expect(run!.count).toBe(2)
      expect(run!.totalDuration).toBe(5400)
      expect(run!.totalTSS).toBe(150)
      expect(run!.avgTSS).toBe(75)

      const ride = result.find((r) => r.type === 'Ride')
      expect(ride).toBeDefined()
      expect(ride!.count).toBe(1)
      expect(ride!.totalTSS).toBe(150)
    })
  })

  describe('calculateIntensityDistribution', () => {
    it('should categorize based on intensity factor', async () => {
      // recovery < 0.7
      // endurance 0.7 - 0.85
      // tempo 0.85 - 0.95
      // threshold 0.95 - 1.05
      // vo2max > 1.05

      vi.mocked(prisma.workout.findMany).mockResolvedValue([
        { intensity: 0.6, durationSec: 1000 }, // recovery
        { intensity: 0.8, durationSec: 1000 }, // endurance
        { intensity: 0.9, durationSec: 1000 }, // tempo
        { intensity: 1.0, durationSec: 1000 }, // threshold
        { intensity: 1.1, durationSec: 1000 } // vo2max
      ] as any)

      const result = await calculateIntensityDistribution('user1', new Date(), new Date())

      expect(result.recovery).toBe(20)
      expect(result.endurance).toBe(20)
      expect(result.tempo).toBe(20)
      expect(result.threshold).toBe(20)
      expect(result.vo2max).toBe(20)
    })

    it('should calculate intensity from TSS if missing', async () => {
      // IF = sqrt((TSS * 3600) / (Duration * 100))
      // Let TSS = 100, Duration = 3600. IF = sqrt(360000 / 360000) = 1.0 -> Threshold
      vi.mocked(prisma.workout.findMany).mockResolvedValue([
        { intensity: null, tss: 100, durationSec: 3600 }
      ] as any)

      const result = await calculateIntensityDistribution('user1', new Date(), new Date())

      expect(result.threshold).toBe(100)
    })
  })

  describe('generateTrainingContext', () => {
    afterEach(() => vi.useRealTimers())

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
      vi.mocked(prisma.workout.findMany).mockResolvedValueOnce(rides as any)
      const context = await generateTrainingContext(
        'user1',
        new Date('2023-01-01'),
        new Date('2023-01-07')
      )
      expect(context.summary).toMatchObject({
        totalWorkouts: 4,
        totalTSS: 48,
        avgTSS: 24,
        totalTrimp: 60
      })
      expect(context.activityBreakdown).toMatchObject([
        { count: 4, totalTSS: 48, avgTSS: 24, totalTrimp: 60 }
      ])
    })

    it('should generate comprehensive context', async () => {
      const userId = 'user1'
      const startDate = new Date('2023-01-01')
      const endDate = new Date('2023-01-07')

      // Mock workouts
      vi.mocked(prisma.workout.findMany).mockResolvedValue([
        {
          id: 'w1',
          date: new Date('2023-01-07'),
          durationSec: 3600,
          distanceMeters: 10000,
          tss: 100,
          ctl: 50,
          atl: 50,
          type: 'Run',
          intensity: 1.0
        },
        {
          id: 'w2',
          date: new Date('2023-01-01'),
          durationSec: 3600,
          distanceMeters: 10000,
          tss: 100,
          ctl: 44,
          atl: 45,
          type: 'Run',
          intensity: 1.0
        }
      ] as any)

      vi.useFakeTimers({ now: new Date('2023-01-07T20:00:00Z') })
      vi.mocked(prisma.workout.findFirst).mockImplementation(
        storedOn({ date: new Date('2023-01-07'), ctl: 50, atl: 50 })
      )

      const context = await generateTrainingContext(userId, startDate, endDate, {
        includeZones: false
      })

      expect(context.summary.totalWorkouts).toBe(2)
      expect(context.summary.totalTSS).toBe(200)
      expect(context.loadTrend.currentCTL).toBe(50)
      expect(context.loadTrend.trend).toBe('increasing')
    })

    it('counts activities that have no duration', async () => {
      vi.mocked(prisma.workout.findMany).mockResolvedValue([])

      await generateTrainingContext('user1', new Date('2023-01-01'), new Date('2023-01-07'))

      for (const [args] of vi.mocked(prisma.workout.findMany).mock.calls) {
        expect(args?.where).not.toHaveProperty('durationSec')
      }
    })

    it('averages the TSS over the workouts that have one', async () => {
      const run = { date: new Date('2023-01-05'), durationSec: 3600, type: 'Run' }
      const textFor = async (workouts: object[]) => {
        vi.mocked(prisma.workout.findMany).mockResolvedValue(workouts as any)
        const [start, end] = [new Date('2023-01-01'), new Date('2023-01-08')]
        const context = await generateTrainingContext('user1', start, end)
        return { context, text: formatTrainingContextForPrompt(context) }
      }

      const mixed = await textFor([{ ...run, tss: 80 }, run])
      expect(mixed.context.summary.avgTSS).toBe(80)
      expect(mixed.context.activityBreakdown[0]!.avgTSS).toBe(80)
      expect(mixed.text).toContain('Total TSS: 80 (1 workout has no load on record)')
      expect(mixed.text).toContain('Average TSS per workout with a known load: 80')

      const { text } = await textFor([run])
      expect(text).toContain('Total TSS: unknown')
      expect(text).toContain('Average TSS per workout: N/A')
      expect(text).toContain('Weekly TSS Average: unknown')

      const { context } = await textFor([
        { ...run, tss: 80 },
        { ...run, trimp: 100 }
      ])
      expect(context.loadTrend).toMatchObject({ weeklyTSSAvg: 180, weeklyTrimpAvg: 100 })
    })

    it('averages over whole days where the clocks change within the period', async () => {
      vi.mocked(prisma.workout.findMany).mockResolvedValue([
        { date: new Date('2026-03-20'), durationSec: 3600, type: 'Run', tss: 700 }
      ] as any)
      // 14 days in Budapest: the spring ones are an hour short, the autumn ones an hour long.
      for (const [start, end] of [
        ['2026-03-18T23:00:00.000Z', '2026-04-01T21:59:59.999Z'],
        ['2026-10-14T22:00:00.000Z', '2026-10-28T22:59:59.999Z']
      ] as const) {
        const context = await generateTrainingContext('user1', new Date(start), new Date(end), {
          timezone: 'Europe/Budapest'
        })
        expect(context.loadTrend.weeklyTSSAvg).toBe(350)
      }
    })

    it('should detect increasing trend', async () => {
      vi.mocked(prisma.workout.findMany).mockResolvedValue([
        { id: 'w1', date: new Date('2023-01-07'), ctl: 56, atl: 50, durationSec: 100 },
        { id: 'w2', date: new Date('2023-01-01'), ctl: 50, atl: 45, durationSec: 100 }
      ] as any)
      vi.useFakeTimers({ now: new Date('2023-01-07T20:00:00Z') })
      vi.mocked(prisma.workout.findFirst).mockImplementation(
        storedOn({ date: new Date('2023-01-07'), ctl: 56, atl: 50 })
      )

      const context = await generateTrainingContext('user1', new Date('2023-01-01'), new Date())
      expect(context.loadTrend.trend).toBe('increasing')
    })

    it('compares with the fitness before the period, rest before the first ride included', async () => {
      vi.useFakeTimers({ now: new Date('2023-01-14T20:00:00Z') })
      const before = { date: new Date('2022-12-31T00:00:00Z'), ctl: 60, atl: 60 }
      vi.mocked(prisma.wellness.findFirst).mockImplementation(storedOn(before))
      vi.mocked(prisma.wellness.findMany).mockImplementation((async ({ where }: any) =>
        before.date >= where.date.gte && before.date <= where.date.lte ? [before] : []) as any)
      vi.mocked(prisma.workout.findMany).mockResolvedValue(
        ['2023-01-13', '2023-01-14'].map((day) => ({
          date: new Date(`${day}T10:00:00Z`),
          durationSec: 3600,
          type: 'Ride',
          tss: 45
        })) as any
      )

      const context = await generateTrainingContext(
        'user1',
        new Date('2023-01-01T00:00:00Z'),
        new Date('2023-01-14T23:59:59Z')
      )

      expect(context.loadTrend.currentCTL).toBeLessThan(50)
      expect(context.loadTrend.trend).toBe('decreasing')
    })

    it('sees no gain when the first import lies within the period', async () => {
      vi.useFakeTimers({ now: new Date('2023-01-14T20:00:00Z') })
      const imported = ['2023-01-10', '2023-01-14'].map((day) => ({
        date: new Date(`${day}T00:00:00Z`),
        ctl: 60,
        atl: 60
      }))
      vi.mocked(prisma.wellness.findFirst).mockImplementation(storedOn(imported[1]!))
      vi.mocked(prisma.wellness.findMany).mockImplementation((async ({ where }: any) =>
        where.AND
          ? []
          : imported.filter(({ date }) => date >= where.date.gte && date <= where.date.lte)) as any)
      vi.mocked(prisma.workout.findMany).mockResolvedValue([])

      const context = await generateTrainingContext(
        'user1',
        new Date('2023-01-01T00:00:00Z'),
        new Date('2023-01-14T23:59:59Z')
      )

      expect(context.loadTrend).toMatchObject({ currentCTL: 60, trend: 'stable' })
    })

    it('should derive current load from previous source plus completed workouts in readiness mode', async () => {
      const today = new Date()
      today.setUTCHours(0, 0, 0, 0)

      vi.mocked(prisma.workout.findMany)
        .mockResolvedValueOnce([
          {
            id: 'w1',
            date: new Date('2023-01-06T10:00:00Z'),
            durationSec: 3600,
            distanceMeters: 10000,
            tss: 100,
            ctl: 50,
            atl: 60,
            type: 'Run',
            intensity: 1.0
          },
          {
            id: 'w2',
            date: new Date(today.getTime() + 10 * 60 * 60 * 1000),
            durationSec: 1800,
            distanceMeters: 0,
            tss: 30,
            ctl: 70,
            atl: 90,
            type: 'Strength',
            intensity: 1.0
          }
        ] as any)
        .mockResolvedValueOnce([
          {
            date: today,
            tss: 30,
            trimp: null,
            ctl: 70,
            atl: 90
          }
        ] as any)

      vi.mocked(prisma.wellness.findFirst)
        .mockResolvedValueOnce({
          date: today,
          ctl: 70,
          atl: 90
        } as any)
        .mockResolvedValueOnce({
          date: new Date(today.getTime() - 24 * 60 * 60 * 1000),
          ctl: 60,
          atl: 70
        } as any)

      vi.mocked(prisma.workout.findFirst).mockResolvedValue({
        date: new Date(today.getTime() - 24 * 60 * 60 * 1000),
        ctl: 50,
        atl: 55
      } as any)

      const context = await generateTrainingContext('user1', today, today, {
        includeZones: false,
        timezone: 'UTC',
        adjustForTodayUncompletedPlannedTSS: true
      })

      expect(context.loadTrend.currentCTL).toBeCloseTo(59.2857, 4)
      expect(context.loadTrend.currentATL).toBeCloseTo(64.2857, 4)
      expect(context.loadTrend.currentTSB).toBeCloseTo(-5, 4)
    })

    it('should prefer wellness metrics when workout and wellness are on the same day', async () => {
      const startDate = new Date('2026-02-10T00:00:00Z')
      const endDate = new Date('2026-02-25T23:59:59Z')

      vi.mocked(prisma.workout.findMany).mockResolvedValue([
        {
          id: 'w1',
          date: new Date('2026-02-25T18:00:00Z'),
          durationSec: 3600,
          distanceMeters: 25000,
          tss: 92,
          ctl: 53.2,
          atl: 31.5,
          type: 'Ride',
          intensity: 0.85
        }
      ] as any)

      vi.mocked(prisma.wellness.findFirst).mockImplementation(
        storedOn({ date: new Date('2026-02-25T00:00:00Z'), ctl: 53.2, atl: 42.5 })
      )
      vi.useFakeTimers({ now: endDate })

      const context = await generateTrainingContext('user1', startDate, endDate, {
        includeZones: false,
        timezone: 'UTC'
      })

      expect(context.loadTrend.currentCTL).toBe(53.2)
      expect(context.loadTrend.currentATL).toBe(42.5)
      expect(context.loadTrend.currentTSB).toBeCloseTo(10.7, 5)
    })
  })

  describe('a workout logged by hand with no more than its duration and effort', () => {
    it('counts as unknown intensity, not as recovery, and keeps the reported effort', async () => {
      vi.mocked(prisma.workout.findMany).mockResolvedValue([
        {
          id: 'w1',
          date: new Date('2023-01-02'),
          type: 'Run',
          durationSec: 3600,
          distanceMeters: 365.76,
          tss: 36,
          tssEstimate: 36,
          averageHr: null,
          intensity: null,
          rpe: 10
        }
      ] as any)

      const context = await generateTrainingContext(
        'user1',
        new Date('2023-01-01'),
        new Date('2023-01-08')
      )
      const text = formatTrainingContextForPrompt(context)

      expect(context.intensityDistribution.recovery).toBe(0)
      expect(text).not.toContain('Recovery (<70% IF)')
      expect(text).toContain('Intensity unknown, not in any percentage: 1.0 hours.')
      expect(text).toContain('(RPE out of 10): 10.')
      expect(text).toContain('Total Distance: 0.37 km')
      expect(formatTrainingContextForPrompt(context, 'Miles')).toContain('Total Distance: 0.23 mi')
    })
  })

  describe('formatTrainingContextForPrompt', () => {
    it('should format context into string', () => {
      const context = {
        period: 'Test Period',
        summary: {
          totalWorkouts: 5,
          totalDuration: 18000, // 5 hours
          totalDistance: 50000, // 50km
          totalTSS: 300,
          avgTSS: 60
        },
        loadTrend: {
          currentCTL: 50,
          currentATL: 60,
          currentTSB: -10,
          trend: 'stable' as const,
          weeklyTSSAvg: 300
        },
        activityBreakdown: [
          {
            type: 'Run',
            count: 5,
            totalDuration: 18000,
            totalDistance: 50000,
            totalTSS: 300,
            avgTSS: 60
          }
        ],
        intensityDistribution: {
          recovery: 0,
          endurance: 80,
          tempo: 20,
          threshold: 0,
          vo2max: 0
        }
      }

      const formatted = formatTrainingContextForPrompt(context)

      expect(formatted).toContain('## Training Context: Test Period')
      expect(formatted).toContain('Total Workouts: 5')
      expect(formatted).toContain('Total Duration: 5.0 hours')
      expect(formatted).toContain('Chronic Training Load (CTL/Fitness): 50.0')
      expect(formatted).toContain('Endurance (70-85% IF): 80.0%')
    })
  })
})

describe('calculateZoneSeconds', () => {
  const zones = [
    { name: 'Z1', min: 0, max: 130 },
    { name: 'Z2', min: 131, max: 200 }
  ]

  it('counts elapsed seconds, not readings', () => {
    const times = Array.from({ length: 120 }, (_, i) => i * 5)

    expect(
      calculateZoneSeconds(
        times,
        times.map(() => 140),
        zones
      )
    ).toEqual([0, 600])
  })

  it('counts nothing for a recording pause', () => {
    expect(calculateZoneSeconds([0, 1, 2, 600, 601], [140, 140, 140, 140, 140], zones)).toEqual([
      0, 5
    ])
  })
})

describe('generateTrainingContext workout query reuse (Finding 16)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.workout.findFirst).mockResolvedValue(null as any)
    vi.mocked(prisma.wellness.findFirst).mockResolvedValue(null as any)
    vi.mocked(prisma.wellness.findMany).mockResolvedValue([])
  })

  it('uses the same sport zones without reloading workout types', async () => {
    const workouts = Array.from({ length: 30 }, (_, i) => ({
      id: String(i),
      type: 'Run',
      date: new Date('2026-04-02'),
      durationSec: 60,
      tss: 5,
      ctl: null,
      atl: null
    }))
    vi.mocked(prisma.workout.findMany).mockResolvedValue(workouts as any)
    vi.mocked(prisma.workoutStream.findMany).mockResolvedValue(
      workouts.map((w) => ({
        workoutId: w.id,
        time: [0, 1],
        heartrate: [90, 150],
        watts: [90, 150]
      })) as any
    )
    const zones = [
      { name: 'low', min: 0, max: 100 },
      { name: 'high', min: 101, max: 200 }
    ]
    vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
      hrZones: zones,
      powerZones: zones
    } as any)
    const reference = await calculateZoneDistribution(
      workouts.map((w) => w.id),
      'user-1'
    )
    vi.clearAllMocks()
    const ctx = await generateTrainingContext(
      'user-1',
      new Date('2026-04-01'),
      new Date('2026-04-03'),
      { includeZones: true }
    )
    expect(ctx.hrZoneDistribution).toEqual(reference.hr)
    expect(ctx.powerZoneDistribution).toEqual(reference.power)
    expect(ctx.hrZoneDistribution?.totalTime).toBe(60)
    expect(prisma.workout.findMany).toHaveBeenCalledTimes(1)
    expect(sportSettingsRepository.getForActivityType).toHaveBeenCalledTimes(1)
  })

  it('fetches workouts once and reuses them for activity breakdown and intensity distribution', async () => {
    vi.mocked(prisma.workout.findMany).mockResolvedValue([
      {
        id: 'w1',
        date: new Date('2026-04-02T10:00:00Z'),
        durationSec: 3600,
        distanceMeters: 30000,
        tss: 70,
        trainingLoad: null,
        hrLoad: null,
        trimp: null,
        ctl: 50,
        atl: 45,
        intensity: 0.8,
        type: 'Ride'
      }
    ] as any)

    const ctx = await generateTrainingContext(
      'user-1',
      new Date('2026-03-20T00:00:00Z'),
      new Date('2026-04-03T00:00:00Z')
    )

    expect(prisma.workout.findMany).toHaveBeenCalledTimes(1)
    expect(ctx.activityBreakdown).toHaveLength(1)
    expect(ctx.activityBreakdown[0]).toMatchObject({ type: 'Ride', count: 1, totalTSS: 70 })
    expect(ctx.intensityDistribution.endurance).toBe(100)
  })

  it('sorts a fractional reading between two bands into the upper one', () => {
    const zones = [
      { name: 'Z1', min: 0, max: 110 },
      { name: 'Z2', min: 111, max: 150 }
    ]
    expect(getZoneIndex(110.5, zones)).toBe(1)
    expect(calculateZoneSeconds(undefined, [110.5, 110.5], zones)).toEqual([0, 2])
  })

  it('does not read a computed intensity above 2 as a percentage', async () => {
    vi.mocked(prisma.workout.findMany).mockResolvedValue([
      { intensity: null, tss: 8, durationSec: 60 }
    ] as any)

    const distribution = await calculateIntensityDistribution('user-1', new Date(), new Date())

    expect(distribution.vo2max).toBe(100)
  })
})

it('excludes cycling power zones from a runner’s training context', async () => {
  const bike = { isDefault: true, ftp: 200, powerZones: [{ name: 'Bike', min: 0, max: 400 }] }
  vi.mocked(sportSettingsRepository.getDefault).mockResolvedValue(bike as any)
  vi.mocked(prisma.user.findUnique).mockResolvedValue(bike as any)
  vi.mocked(prisma.workout.findMany).mockResolvedValue([{ id: 'w', type: 'TrailRun' }] as any)
  vi.mocked(prisma.workoutStream.findMany).mockResolvedValue([
    { workoutId: 'w', watts: [240, 240], heartrate: [150, 150] }
  ] as any)
  const run = { types: ['Run'], lthr: 170 }
  vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue(run as any)
  const noFtp = await calculateZoneDistribution(['w'], 'athlete')
  expect(noFtp.hr?.totalTime).toBe(2)
  expect(noFtp.power).toBeUndefined()

  vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
    ...run,
    ftp: 300
  } as any)
  const ownFtp = await calculateZoneDistribution(['w'], 'athlete')
  expect(ownFtp.power?.zones[2]?.percentage).toBe(100)
})
