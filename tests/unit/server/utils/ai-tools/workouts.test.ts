import { describe, it, expect, vi, beforeEach } from 'vitest'
import { workoutTools } from '../../../../../server/utils/ai-tools/workouts'
import { workoutRepository } from '../../../../../server/utils/repositories/workoutRepository'
import { prisma } from '../../../../../server/utils/db'
import { attachStreamToWorkout } from '../../../../../server/utils/repositories/workoutStreamRepository'
import { sportSettingsRepository } from '../../../../../server/utils/repositories/sportSettingsRepository'
import { dispatchTask } from '../../../../../server/utils/task-dispatcher'
import {
  calculateWorkoutStress,
  recalculateStressAfterDate
} from '../../../../../server/utils/calculate-workout-stress'
import { getQuotaStatus } from '../../../../../server/utils/quotas/engine'
import { metabolicService } from '../../../../../server/utils/services/metabolicService'

// Mock the repository
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: {
    getForUser: vi.fn(),
    count: vi.fn().mockResolvedValue(12),
    getById: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    markAnalysisOutdated: vi.fn(async () => true)
  }
}))

vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamToWorkout: vi.fn(async (workout) => ({ ...workout, streams: null }))
}))

vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: { refreshFuelingPlanForWorkout: vi.fn() }
}))

vi.mock('../../../../../server/utils/nutrition/feature', () => ({
  isNutritionTrackingEnabled: vi.fn().mockResolvedValue(true)
}))

vi.mock('../../../../../server/utils/calculate-workout-stress', () => ({
  calculateWorkoutStress: vi.fn(),
  recalculateStressAfterDate: vi.fn()
}))

vi.mock('../../../../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn()
}))

vi.mock('../../../../../server/utils/quotas/engine', () => ({
  getQuotaStatus: vi.fn()
}))

vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getForActivityType: vi.fn().mockResolvedValue({ ftp: 250, lthr: 165, maxHr: 190 })
  }
}))

// Mock prisma
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    workout: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      updateMany: vi.fn()
    },
    user: { findUnique: vi.fn() },
    plannedWorkout: {
      findFirst: vi.fn(),
      update: vi.fn()
    }
  }
}))

describe('workoutTools', () => {
  const userId = 'user-123'
  const timezone = 'UTC'
  const tools = workoutTools(userId, timezone, {
    aiRequireToolApproval: false
  } as any)

  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('get_recent_workouts', () => {
    it('counts today as one of the days asked for', async () => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-03-08T12:00:00Z'))
      vi.mocked(workoutRepository.getForUser).mockResolvedValue([])

      await workoutTools(userId, 'Africa/Abidjan', {} as any).get_recent_workouts.execute!(
        { days: 7 },
        {} as any
      )

      expect(vi.mocked(workoutRepository.getForUser).mock.calls[0]![1]!.where).toEqual({
        date: {
          gte: new Date('2026-03-02T00:00:00Z'),
          lte: new Date('2026-03-08T23:59:59.999Z')
        }
      })
      vi.useRealTimers()
    })

    it('lists what an athlete without a time zone logged for a day that began elsewhere', async () => {
      vi.useFakeTimers()
      // The 9th in Auckland. Its date alone is stored as noon in UTC.
      vi.setSystemTime(new Date('2026-03-08T20:00:00Z'))
      vi.mocked(workoutRepository.getForUser).mockResolvedValue([])

      await tools.get_recent_workouts.execute!({}, {} as any)

      const { lte } = vi.mocked(workoutRepository.getForUser).mock.calls[0]![1]!.where!.date as any
      expect(lte).toEqual(new Date('2026-03-09T23:59:59.999Z'))
      vi.useRealTimers()
    })

    it('lists the whole period and counts with the same filter when days is given', async () => {
      vi.mocked(workoutRepository.getForUser).mockResolvedValue([])

      const result: any = await tools.get_recent_workouts.execute(
        { days: 60, type: 'Ride' },
        { toolCallId: '1', messages: [], context: {} }
      )

      const options = vi.mocked(workoutRepository.getForUser).mock.lastCall![1]!
      expect(options.limit).toBe(50)
      expect(workoutRepository.count).toHaveBeenCalledWith(userId, { where: options.where })
      expect(result.total).toBe(12)
    })

    it('should return workouts summary', async () => {
      const mockWorkouts = [
        {
          id: 'w1',
          date: new Date('2023-01-01'),
          title: 'Morning Ride',
          source: 'strava',
          type: 'Ride',
          durationSec: 3600,
          tss: 60,
          intensity: 0.65,
          rpe: 5,
          feel: 3
        }
      ]

      vi.mocked(workoutRepository.getForUser).mockResolvedValue(mockWorkouts as any)

      const result = await tools.get_recent_workouts.execute(
        { limit: 1 },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(workoutRepository.getForUser).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({ limit: 1 })
      )
      expect(result).toEqual({
        total: 12,
        count: 1,
        workouts: [
          {
            id: 'w1',
            date: expect.any(String), // formatUserDate result
            title: 'Morning Ride',
            sport: 'Ride',
            duration: 3600,
            duration_unit: 'seconds',
            tss: 60,
            intensity: 0.65,
            rpe: 5,
            feel: 3
          }
        ]
      })
    })
  })

  describe('get_workout_details', () => {
    it('gives chat the effective load without the edit history', async () => {
      vi.mocked(workoutRepository.getById).mockResolvedValue({
        id: 'w1',
        userId,
        date: new Date('2023-01-01'),
        source: 'garmin',
        tss: 0,
        hrLoad: 48,
        manuallyEditedFields: ['title'],
        tssEstimate: null
      } as any)
      const result = await tools.get_workout_details.execute(
        { workout_id: 'w1' },
        { toolCallId: '1', messages: [], context: {} }
      )
      expect(result).toMatchObject({ tss: 48 })
      expect(result).not.toHaveProperty('manuallyEditedFields')
      expect(result).not.toHaveProperty('tssEstimate')
    })

    it('should return workout details when found', async () => {
      const mockWorkout = {
        id: 'w1',
        userId,
        date: new Date('2023-01-01'),
        title: 'Hard Intervals',
        type: 'Ride'
      }

      vi.mocked(workoutRepository.getById).mockResolvedValue(mockWorkout as any)

      const result = await tools.get_workout_details.execute(
        { workout_id: 'w1' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(workoutRepository.getById).toHaveBeenCalledWith(
        'w1',
        userId,
        expect.objectContaining({
          select: expect.objectContaining({
            id: true,
            plannedWorkout: expect.objectContaining({ select: expect.any(Object) })
          })
        })
      )
      expect(result).toEqual({
        id: 'w1',
        title: 'Hard Intervals',
        type: 'Ride',
        date: expect.any(String),
        plannedWorkout: null,
        streams: null,
        intervals: [],
        intervalsSource: 'none'
      })
    })

    it('does not double the steps of a walk-heavy Garmin run', async () => {
      vi.mocked(workoutRepository.getById).mockResolvedValue({
        id: 'w1',
        userId,
        date: new Date('2023-01-01'),
        type: 'Run',
        source: 'garmin',
        averageCadence: 110
      } as any)
      const result = await tools.get_workout_details.execute(
        { workout_id: 'w1' },
        { toolCallId: '1', messages: [], context: {} }
      )
      expect(result).toMatchObject({ averageCadence: 110 })
    })

    it.each([
      ['Run', 83, { averageCadence: 166, maxCadence: 190, cadenceUnit: 'spm' }],
      ['Run', 166, { averageCadence: 166, maxCadence: 190, cadenceUnit: 'spm' }],
      ['Ride', 83, { averageCadence: 83, maxCadence: 95 }]
    ])('gives %s cadence %i in its own convention', async (type, averageCadence, expected) => {
      vi.mocked(workoutRepository.getById).mockResolvedValue({
        id: 'w1',
        userId,
        date: new Date('2023-01-01'),
        type,
        averageCadence,
        maxCadence: 95
      } as any)

      const result: any = await tools.get_workout_details.execute(
        { workout_id: 'w1' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toMatchObject(expected)
      if (type === 'Ride') expect(result).not.toHaveProperty('cadenceUnit')
    })

    it('reads the thresholds of the profile, which the workout page uses too', async () => {
      const hr = Array.from({ length: 2400 }, (_, i) =>
        i >= 600 && i < 2100 && Math.floor(i / 300) % 2 === 0 ? 172 : 120
      )
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValueOnce({} as any)
      vi.mocked(workoutRepository.getById).mockImplementationOnce((async (
        _id: string,
        _userId: string,
        { select }: any
      ) => ({
        id: 'w1',
        date: new Date('2023-01-01'),
        type: 'Run',
        durationSec: 2400,
        user: select.user && { ftp: null, lthr: 170, maxHr: 190 }
      })) as any)
      vi.mocked(attachStreamToWorkout).mockImplementationOnce(
        async (workout: any) =>
          ({ ...workout, streams: { time: hr.map((_, i) => i), heartrate: hr } }) as any
      )

      const result: any = await tools.get_workout_details.execute(
        { workout_id: 'w1' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result.intervals.filter((i: any) => i.classification === 'work')).toHaveLength(3)
      expect(result).not.toHaveProperty('user')
    })

    it('withholds the pacing verdict on an interval session, as the workout page does', async () => {
      const time = Array.from({ length: 3600 }, (_, i) => i)
      const isRep = (t: number) => t >= 600 && t < 3000 && Math.floor(t / 300) % 2 === 0
      const velocity = time.map((t) => (isRep(t) ? 4.5 : 2.5))
      const steps = [
        { type: 'Warmup', durationSeconds: 600, pace: { value: 0.65 } },
        ...Array.from({ length: 4 }, () => [
          { type: 'Active', durationSeconds: 300, pace: { value: 1.1 } },
          { type: 'Rest', durationSeconds: 300, pace: { value: 0.6 } }
        ]).flat(),
        { type: 'Cooldown', durationSeconds: 600, pace: { value: 0.6 } }
      ]
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        thresholdPace: 4
      } as any)
      vi.mocked(workoutRepository.getById).mockResolvedValue({
        id: 'w1',
        userId,
        date: new Date('2023-01-01'),
        type: 'Run',
        durationSec: 3600,
        plannedWorkout: { id: 'p1', type: 'Run', structuredWorkout: { steps } }
      } as any)
      vi.mocked(attachStreamToWorkout).mockImplementationOnce(
        async (workout: any) =>
          ({
            ...workout,
            streams: {
              time,
              velocity,
              lapSplits: [300, 240, 310, 250].map((paceSeconds, i) => ({
                lap: i + 1,
                distance: 1000,
                paceSeconds
              })),
              pacingStrategy: { strategy: 'even', evenness: 95 }
            }
          }) as any
      )

      const result: any = await tools.get_workout_details.execute(
        { workout_id: 'w1' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result.streams.pacingStrategy).toMatchObject({
        strategy: 'not_graded',
        verdictApplicable: false
      })
      expect(result.streams.pacingStrategy).not.toHaveProperty('evenness')
    })

    it('should return planned workout when completed workout not found but planned exists', async () => {
      vi.mocked(workoutRepository.getById).mockResolvedValue(null)
      const mockPlanned = {
        id: 'w1',
        userId,
        date: new Date('2023-01-01'),
        title: 'Planned Ride',
        trainingWeek: { id: 'week-1' }
      }
      vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(mockPlanned as any)

      const result = await tools.get_workout_details.execute(
        { workout_id: 'w1' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(prisma.plannedWorkout.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'w1', userId },
          select: expect.objectContaining({
            id: true,
            trainingWeek: expect.objectContaining({ select: expect.any(Object) })
          })
        })
      )
      expect(result).toEqual({
        id: 'w1',
        title: 'Planned Ride',
        trainingWeek: { id: 'week-1' },
        isPlanned: true,
        date: expect.any(String)
      })
    })

    it('should return error when workout not found', async () => {
      vi.mocked(workoutRepository.getById).mockResolvedValue(null)
      vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(null)

      const result = await tools.get_workout_details.execute(
        { workout_id: 'w1' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toEqual({ error: 'Workout not found' })
    })

    it('falls back to a degraded prisma fetch when the primary fetch throws', async () => {
      vi.mocked(workoutRepository.getById).mockRejectedValue(new Error('relation load failed'))
      vi.mocked(prisma.workout.findFirst).mockResolvedValue({
        id: 'w1',
        userId,
        date: new Date('2023-01-01'),
        title: 'Hard Intervals',
        type: 'Ride',
        streams: null
      } as any)

      const result = await tools.get_workout_details.execute(
        { workout_id: 'w1' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(prisma.workout.findFirst).toHaveBeenCalled()
      expect(result).toEqual({
        id: 'w1',
        date: expect.any(String),
        title: 'Hard Intervals',
        type: 'Ride',
        plannedWorkout: null,
        streams: null,
        intervals: [],
        intervalsSource: 'none',
        degraded: true
      })
    })
  })

  describe('get_workout_details intervals', () => {
    const base = {
      id: 'w1',
      date: new Date('2026-02-10T12:00:00Z'),
      title: '2x20',
      type: 'Ride',
      durationSec: 3600,
      averageWatts: 205
    }
    const run = async (record: Record<string, any>, streams: any = null) => {
      vi.mocked(workoutRepository.getById).mockResolvedValue(record as any)
      vi.mocked(attachStreamToWorkout).mockResolvedValueOnce({ ...record, streams } as any)
      return (await tools.get_workout_details.execute(
        { workout_id: 'w1' },
        { toolCallId: '1', messages: [], context: {} }
      )) as any
    }
    const lap = (type: string, start: number, seconds: number, watts: number) => ({
      type,
      start_index: start,
      end_index: start + seconds,
      moving_time: seconds,
      average_watts: watts,
      average_heartrate: null,
      intensity: (watts / 250) * 100
    })

    const recording = (length: number, watts: (i: number) => number, hr: number) => ({
      time: Array.from({ length }, (_, i) => i),
      watts: Array.from({ length }, (_, i) => watts(i)),
      heartrate: Array(length).fill(hr)
    })

    it('takes a missing lap heart rate from the recording and keeps a measured 0 W', async () => {
      const result = await run(
        {
          ...base,
          rawJson: { icu_intervals: [lap('WORK', 0, 300, 250), lap('RECOVERY', 300, 300, 0)] }
        },
        recording(600, (i) => (i < 300 ? 250 : 0), 150)
      )

      expect(result.intervals).toMatchObject([
        { avgPower: 250, avgHr: 150 },
        { avgPower: 0, avgHr: 150 }
      ])
    })

    it('calculates the decoupling that is not stored, as the interval view does', async () => {
      const result = await run(
        { ...base, decoupling: null },
        recording(3000, (i) => (i < 1800 ? 200 : 180), 150)
      )

      expect(result.decoupling).toBeGreaterThan(5)
    })

    it('returns each rep of a 2x20 from the provider laps', async () => {
      const result = await run({
        ...base,
        rawJson: {
          icu_intervals: [
            lap('WARMUP', 0, 600, 140),
            lap('WORK', 600, 1200, 240),
            lap('RECOVERY', 1800, 300, 120),
            lap('WORK', 2100, 1200, 236),
            lap('COOLDOWN', 3300, 300, 130)
          ]
        }
      })

      expect(result.intervalsSource).toBe('raw')
      expect(result.intervals).toHaveLength(5)
      expect(result.intervals.filter((i: any) => i.workRep)).toEqual([
        {
          index: 2,
          workRep: 1,
          type: 'WORK',
          classification: 'work',
          startIndex: 600,
          endIndex: 1799,
          durationSec: 1200,
          avgPower: 240,
          avgHr: null,
          avgSpeed: null,
          intensityFactor: 0.96
        },
        expect.objectContaining({ index: 4, workRep: 2, avgPower: 236 })
      ])
    })

    it('uses one profile for zones, pacing and interval thresholds', async () => {
      const time = Array.from({ length: 3600 }, (_, i) => i)
      const streams = {
        time,
        watts: time.map((t) => (t % 600 < 300 ? 285 : 120)),
        lapSplits: [{ lap: 1, paceSeconds: 300, distance: 1000 }]
      }
      const result = await run(base, streams)
      expect(result.intervalsSource).toBe('detected')
      expect(result.intervals.length).toBeGreaterThan(1)
      expect(sportSettingsRepository.getForActivityType).toHaveBeenCalledExactlyOnceWith(
        userId,
        'Ride'
      )
    })

    it('returns engine-detected intervals when there are no provider laps', async () => {
      const watts = [
        ...Array(600).fill(120),
        ...Array(1200).fill(240),
        ...Array(300).fill(110),
        ...Array(1200).fill(236),
        ...Array(300).fill(110)
      ]
      const result = await run(base, { time: watts.map((_, i) => i), watts })

      expect(result.intervalsSource).toBe('detected')
      const reps = result.intervals.filter((i: any) => i.workRep)
      expect(reps).toHaveLength(2)
      expect(reps[0].avgPower).toBeGreaterThan(220)
      expect(reps[0].intensityFactor).toBeNull()
    })

    it('numbers neither a recovery lap in another language nor a steady block', async () => {
      const laps = await run({
        ...base,
        rawJson: {
          icu_intervals: [
            lap('WORK', 0, 600, 250),
            lap('DESCANSO', 600, 300, 60),
            lap('WORK', 900, 600, 250)
          ]
        }
      })
      expect(laps.intervals.map((i: any) => i.classification)).toEqual(['work', 'recovery', 'work'])
      expect(laps.intervals.map((i: any) => i.workRep)).toEqual([1, null, 2])

      const watts = Array(1200).fill(125)
      const steady = await run({ ...base, ftp: 250 }, { time: watts.map((_, i) => i), watts })
      expect(steady.intervals.map((i: any) => [i.type, i.workRep])).toEqual([['STEADY', null]])
    })

    it('returns no intervals, and no session figure in their place, when none resolve', async () => {
      const result = await run(base)

      expect(result.intervals).toEqual([])
      expect(result.intervalsSource).toBe('none')
    })
  })

  describe('get_workout_details numbers', () => {
    it('counts zones against the current boundaries and pace over the moving time', async () => {
      const record = {
        id: 'w1',
        userId: 'user-123',
        date: new Date('2026-12-01T10:00:00Z'),
        type: 'Ride',
        averageSpeed: 2.5,
        durationSec: 3000,
        distanceMeters: 10000
      }
      vi.mocked(workoutRepository.getById).mockResolvedValue(record as any)
      vi.mocked(attachStreamToWorkout).mockResolvedValueOnce({
        ...record,
        streams: {
          time: [0, 1, 2],
          watts: [180, 180, 180],
          avgPacePerKm: 6,
          powerZoneTimes: [0, 3, 0]
        }
      } as any)
      vi.mocked(sportSettingsRepository.getForActivityType).mockResolvedValue({
        powerZones: [
          { name: 'Z1', min: 0, max: 100 },
          { name: 'Z2', min: 101, max: 170 },
          { name: 'Z3', min: 171, max: 250 }
        ]
      } as any)

      const result: any = await tools.get_workout_details.execute!(
        { workout_id: 'w1' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result.streams.powerZoneTimes).toEqual([0, 0, 3])
      expect(result.averageSpeed).toBeCloseTo(10000 / 3000)
      expect(result.streams.avgPacePerKm).toBe(5)
    })
  })

  describe('get_workout_details payload privacy', () => {
    const SENTINEL = 'PROVIDER_SENTINEL'
    const secrets = {
      userId: SENTINEL,
      externalId: SENTINEL,
      rawJson: { token: SENTINEL },
      shareToken: SENTINEL,
      customMetrics: { provider: SENTINEL },
      summaryPolyline: SENTINEL
    }
    const planned = {
      ...secrets,
      id: 'pw1',
      date: new Date('2026-02-10T00:00:00Z'),
      title: 'Planned Ride',
      type: 'Ride',
      durationSec: 3600,
      tss: 70,
      workIntensity: 0.8,
      structuredWorkout: { steps: [{ name: 'Warmup' }] },
      pendingRemoteStructuredWorkout: { provider: SENTINEL },
      trainingWeek: { id: 'week-1', focus: 'Threshold', provider: SENTINEL }
    }
    const completed = {
      ...secrets,
      id: 'w1',
      date: new Date('2026-02-10T12:00:00Z'),
      title: 'Hard Intervals',
      type: 'Ride',
      durationSec: 3500,
      tss: 75,
      intensity: 0.82,
      notes: 'Felt strong',
      plannedWorkout: planned
    }
    const run = (workout_id: string) =>
      tools.get_workout_details.execute(
        { workout_id },
        { toolCallId: '1', messages: [], context: {} }
      )

    it.each([
      ['primary', false],
      ['degraded', true]
    ])('allowlists completed workouts on the %s path', async (_path, degraded) => {
      if (degraded) {
        vi.mocked(workoutRepository.getById).mockRejectedValue(new Error('boom'))
        vi.mocked(prisma.workout.findFirst).mockResolvedValue(completed as any)
      } else {
        vi.mocked(workoutRepository.getById).mockResolvedValue(completed as any)
      }
      vi.mocked(attachStreamToWorkout).mockResolvedValueOnce({
        ...completed,
        streams: { avgPacePerKm: 300, latlng: SENTINEL, rawJson: SENTINEL }
      } as any)

      const result: any = await run('w1')

      expect(JSON.stringify(result)).not.toContain(SENTINEL)
      expect(JSON.stringify(result)).not.toContain('rawJson')
      expect(result).toMatchObject({
        title: 'Hard Intervals',
        type: 'Ride',
        date: '2026-02-10',
        durationSec: 3500,
        tss: 75,
        intensity: 0.82,
        notes: 'Felt strong',
        streams: { avgPacePerKm: 300 },
        plannedWorkout: {
          date: '2026-02-10',
          tss: 70,
          workIntensity: 0.8,
          structuredWorkout: { steps: [{ name: 'Warmup' }] }
        }
      })
      expect(result.degraded).toBe(degraded ? true : undefined)
      if (degraded) {
        const query = vi.mocked(prisma.workout.findFirst).mock.calls[0]![0] as any
        expect(query.select).not.toHaveProperty('rawJson')
      }
    })

    it.each([
      ['primary', false],
      ['degraded', true]
    ])('allowlists planned workouts on the %s path', async (_path, degraded) => {
      if (degraded) {
        vi.mocked(workoutRepository.getById).mockRejectedValue(new Error('boom'))
        vi.mocked(prisma.workout.findFirst).mockResolvedValue(null)
      } else {
        vi.mocked(workoutRepository.getById).mockResolvedValue(null)
      }
      vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(planned as any)

      const result: any = await run('pw1')

      expect(JSON.stringify(result)).not.toContain(SENTINEL)
      expect(JSON.stringify(result)).not.toContain('rawJson')
      expect(result).toMatchObject({
        title: 'Planned Ride',
        date: '2026-02-10',
        isPlanned: true,
        durationSec: 3600,
        workIntensity: 0.8,
        structuredWorkout: { steps: [{ name: 'Warmup' }] },
        trainingWeek: { focus: 'Threshold' }
      })
      expect(result.degraded).toBe(degraded ? true : undefined)
    })
  })

  describe('duplicate copies', () => {
    const date = new Date('2026-03-02T08:00:00Z')
    const copy = { id: 'b', date, source: 'strava', isDuplicate: true, duplicateOf: 'a' }

    it.each([{ date: '2026-03-02', include_duplicates: true }, { workout_id: 'b' }])(
      'are found by %o',
      async (args) => {
        vi.mocked(workoutRepository.getForUser).mockResolvedValue([copy] as any)
        // b points to a, which is hidden as well, behind c
        const links: Record<string, string | null> = { b: 'a', a: 'c', c: null }
        vi.mocked(prisma.workout.findUnique).mockImplementation((async ({ where }: any) => ({
          isDuplicate: links[where.id] !== null,
          duplicateOf: links[where.id]
        })) as any)

        const result: any = await tools.search_workouts.execute(args as any, {
          toolCallId: '1',
          messages: [],
          context: {}
        })

        expect(vi.mocked(workoutRepository.getForUser).mock.calls[0]![1]).toMatchObject({
          includeDuplicates: true
        })
        expect(result.workouts[0]).toMatchObject({ is_duplicate: true, duplicate_of: 'c' })
      }
    )
  })

  describe('search_workouts', () => {
    it.each([
      ['next', 'gt', [{ date: 'asc' }, { id: 'asc' }]],
      ['prev', 'lt', undefined]
    ])('looks %s from the given workout', async (relative_position, direction, orderBy) => {
      const date = new Date('2026-03-02T08:00:00Z')
      vi.mocked(workoutRepository.getById).mockResolvedValue({ id: 'mon', date } as any)
      vi.mocked(workoutRepository.getForUser).mockResolvedValue([])
      vi.mocked(workoutRepository.count).mockResolvedValue(0)

      await tools.search_workouts.execute!(
        { workout_id: 'mon', relative_position } as any,
        {
          toolCallId: '1',
          messages: []
        } as any
      )

      const options: any = vi.mocked(workoutRepository.getForUser).mock.calls[0]![1]
      expect(options.limit).toBe(1)
      expect(options.orderBy).toEqual(orderBy)
      expect(options.where).toEqual({
        OR: [{ date: { [direction]: date } }, { date, id: { [direction]: 'mon' } }]
      })
    })

    it('can fetch the last page of a search', async () => {
      vi.mocked(workoutRepository.getForUser).mockResolvedValue([
        { id: 'last', date: new Date() }
      ] as any)
      vi.mocked(workoutRepository.count).mockResolvedValue(12)
      const page = await tools.search_workouts.execute!(
        { offset: 11, limit: 1 } as any,
        { toolCallId: '1', messages: [] } as any
      )
      expect(page).toMatchObject({ total: 12, has_more: false, workouts: [{ id: 'last' }] })
      expect(workoutRepository.getForUser).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({ offset: 11, limit: 1 })
      )
    })
    it('should search across the full local day (UTC timezone) when a date is provided', async () => {
      vi.mocked(workoutRepository.getForUser).mockResolvedValue([
        {
          id: 'blur-ride',
          date: new Date('2025-07-29T14:32:00Z'),
          title: 'Blur',
          type: 'Ride',
          durationSec: 5400,
          tss: 88,
          calories: 1200,
          tags: ['outdoor']
        }
      ] as any)

      const result = await tools.search_workouts.execute(
        { date: '2025-07-29', title_search: 'Blur', type: 'Rowing' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(workoutRepository.getForUser).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({
          limit: 5,
          offset: 0,
          where: expect.objectContaining({
            title: { contains: 'Blur', mode: 'insensitive' },
            AND: [{ OR: [{ type: { contains: 'row', mode: 'insensitive' } }] }],
            date: {
              gte: new Date('2025-07-29T00:00:00.000Z'),
              lte: new Date('2025-07-29T23:59:59.999Z')
            }
          })
        })
      )
      expect(result).toEqual({
        count: 1,
        total: 12,
        has_more: true,
        workouts: [
          {
            id: 'blur-ride',
            date: expect.any(String),
            title: 'Blur',
            sport: 'Ride',
            tags: ['outdoor'],
            duration: 5400,
            tss: 88,
            calories: 1200
          }
        ]
      })
    })

    it('should use the athlete local-day boundaries (not raw UTC) when timezone is behind UTC', async () => {
      // America/Los_Angeles is UTC-7 in late July (PDT). A late-evening
      // workout on the LA calendar day 2025-07-29 lands on 2025-07-30 in UTC.
      // Raw UTC day boundaries for "2025-07-29" would miss it entirely; the
      // correct LA-local boundaries must span into 2025-07-30 UTC.
      const laTools = workoutTools(userId, 'America/Los_Angeles', {
        aiRequireToolApproval: false
      } as any)

      vi.mocked(workoutRepository.getForUser).mockResolvedValue([])

      await laTools.search_workouts.execute(
        { date: '2025-07-29' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(workoutRepository.getForUser).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({
          where: expect.objectContaining({
            date: {
              gte: new Date('2025-07-29T07:00:00.000Z'),
              lte: new Date('2025-07-30T06:59:59.999Z')
            }
          })
        })
      )
    })
  })

  describe('what chat says it cannot do', () => {
    const options = { toolCallId: '1', messages: [], context: {} }

    it('sends a new analysis and the streams to the workout page', async () => {
      vi.mocked(workoutRepository.getById).mockResolvedValue({
        id: 'w1',
        date: new Date('2026-07-18T12:00:00Z'),
        aiAnalysisJson: { executive_summary: 'Strong.' },
        aiAnalysisStatus: 'OUTDATED'
      } as any)

      const analysis: any = await tools.get_workout_analysis.execute({ workout_id: 'w1' }, options)
      const streams: any = await tools.get_workout_streams.execute({ workout_id: 'w1' }, options)

      for (const { message } of [analysis, streams]) {
        expect(message).toContain('/workouts/w1')
        expect(message).not.toContain('analyze_activity')
      }
    })
  })

  describe('update_workout_tags', () => {
    it('adds to the tags as they are stored when the change is saved', async () => {
      const stored = { id: 'w1', date: new Date('2026-07-18T12:00:00Z'), tags: ['road', 'wet'] }
      vi.mocked(workoutRepository.getById).mockResolvedValue({
        ...stored,
        tags: ['road']
      } as any)
      let saved: any
      vi.mocked(workoutRepository.update).mockImplementation(
        async (_id, _data, _condition, afterUpdate) => {
          const updated = { ...stored } as any
          const tx = { workout: { update: async ({ data }: any) => (saved = data) } }
          await afterUpdate?.(updated, tx as any)
          return updated
        }
      )

      const result: any = await tools.update_workout_tags.execute(
        { workout_id: 'w1', add_tags: ['race'] },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(saved).toEqual({ tags: ['race', 'road', 'wet'] })
      expect(result.workout.tags).toEqual(['race', 'road', 'wet'])
    })
  })

  describe('get_workout_analysis', () => {
    it('says that the workout was edited after its analysis', async () => {
      vi.mocked(workoutRepository.getById).mockResolvedValue({
        id: 'w1',
        date: new Date('2026-07-18T12:00:00Z'),
        aiAnalysisJson: { executive_summary: 'Strong.' },
        aiAnalysisStatus: 'OUTDATED'
      } as any)

      const result = await tools.get_workout_analysis.execute(
        { workout_id: 'w1' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toMatchObject({ outdated: true, message: expect.stringContaining('edited') })
      expect(dispatchTask).not.toHaveBeenCalled()
    })

    it.each([
      ['is waiting', 'PENDING'],
      ['failed and is queued again', 'FAILED']
    ])('says so too while a new analysis %s', async (_name, aiAnalysisStatus) => {
      vi.mocked(prisma.workout.updateMany).mockResolvedValue({ count: 1 })
      vi.mocked(dispatchTask).mockResolvedValue({ id: 'run-1' } as any)
      vi.mocked(workoutRepository.getById).mockResolvedValue({
        id: 'w1',
        date: new Date('2026-07-18T12:00:00Z'),
        aiAnalysisJson: { executive_summary: 'Strong.', scores: { overall: 9 } },
        aiAnalysisStatus,
        updatedAt: new Date()
      } as any)

      const result = await tools.get_workout_analysis.execute(
        { workout_id: 'w1' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toMatchObject({
        outdated: true,
        message: expect.stringContaining('old values')
      })
    })

    it('says that a new analysis is underway instead of asking to start one', async () => {
      vi.mocked(workoutRepository.getById).mockResolvedValue({
        id: 'w1',
        date: new Date('2026-07-18T12:00:00Z'),
        aiAnalysisJson: { executive_summary: 'Strong.', scores: { overall: 9 } },
        aiAnalysisStatus: 'PROCESSING',
        updatedAt: new Date()
      } as any)

      const result: any = await tools.get_workout_analysis.execute!(
        { workout_id: 'w1' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toMatchObject({ analysis_in_progress: true, outdated: true })
      expect(result.message).not.toContain('/workouts/')
      expect(dispatchTask).not.toHaveBeenCalled()
    })

    it('queues an analysis that an edit had stopped', async () => {
      vi.mocked(workoutRepository.getById).mockResolvedValue({
        id: 'w1',
        date: new Date('2026-07-18T12:00:00Z'),
        aiAnalysis: null,
        aiAnalysisJson: null,
        aiAnalysisStatus: 'OUTDATED'
      } as any)
      vi.mocked(prisma.workout.updateMany).mockResolvedValue({ count: 1 })
      vi.mocked(dispatchTask).mockResolvedValue({ id: 'run-1' } as any)

      const result = await tools.get_workout_analysis.execute(
        { workout_id: 'w1' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toMatchObject({ analysis_queued: true })
      expect(result).not.toHaveProperty('outdated')
    })

    it('omits the duplicate markdown report when structured analysis is available', async () => {
      vi.mocked(workoutRepository.getById).mockResolvedValue({
        id: 'w1',
        title: 'Afternoon Ride',
        date: new Date('2026-07-18T12:00:00Z'),
        aiAnalysis: '# Full duplicate markdown report',
        aiAnalysisJson: {
          executive_summary: 'Strong workout with late-session fade.'
        },
        aiAnalysisStatus: 'COMPLETED',
        overallScore: 6
      } as any)

      const result = await tools.get_workout_analysis.execute(
        { workout_id: 'w1' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toMatchObject({
        id: 'w1',
        title: 'Afternoon Ride',
        date: expect.any(String),
        aiAnalysisJson: {
          executive_summary: 'Strong workout with late-session fade.'
        },
        overallScore: 6
      })
      expect(result).not.toHaveProperty('aiAnalysis')
    })

    it('keeps the markdown report when no structured analysis is available', async () => {
      vi.mocked(workoutRepository.getById).mockResolvedValue({
        id: 'w1',
        title: 'Afternoon Ride',
        date: new Date('2026-07-18T12:00:00Z'),
        aiAnalysis: '# Legacy workout report',
        aiAnalysisJson: null,
        aiAnalysisStatus: 'COMPLETED'
      } as any)

      const result = await tools.get_workout_analysis.execute(
        { workout_id: 'w1' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toMatchObject({
        aiAnalysis: '# Legacy workout report',
        aiAnalysisJson: null
      })
    })

    const analyse = async (aiAnalysisStatus: string | null, updatedAt = new Date()) => {
      vi.mocked(workoutRepository.getById).mockResolvedValue({
        id: 'w1',
        date: new Date('2026-07-18T12:00:00Z'),
        aiAnalysis: null,
        aiAnalysisJson: null,
        aiAnalysisStatus,
        updatedAt
      } as any)
      vi.mocked(prisma.workout.updateMany).mockResolvedValue({ count: 1 })
      vi.mocked(dispatchTask).mockResolvedValue({ id: 'run-1' })

      return (await tools.get_workout_analysis.execute(
        { workout_id: 'w1' },
        { toolCallId: '1', messages: [], context: {} }
      )) as any
    }

    const quota = (allowed: boolean) =>
      ({ allowed, resetsAt: new Date('2026-07-19T00:00:00Z') }) as any

    it.each([null, 'NOT_STARTED', 'FAILED'])('queues an analysis for status %s', async (status) => {
      const result = await analyse(status)

      expect(prisma.workout.updateMany).toHaveBeenCalledWith({
        where: { id: 'w1', userId, aiAnalysisStatus: status },
        data: { aiAnalysisStatus: 'PENDING' }
      })
      expect(dispatchTask).toHaveBeenCalledOnce()
      expect(result).toMatchObject({ analysis_queued: true, aiAnalysisStatus: 'PENDING' })
    })

    it.each([
      [1, 0],
      [16, 1]
    ])('after %i quiet minutes, restarts a running analysis %i times', async (minutes, runs) => {
      const result = await analyse('PROCESSING', new Date(Date.now() - minutes * 60 * 1000))

      expect(dispatchTask).toHaveBeenCalledTimes(runs)
      expect(result).not.toHaveProperty('updatedAt')
    })

    it('queues a quota-skipped workout once quota is available', async () => {
      vi.mocked(getQuotaStatus).mockResolvedValue(quota(true))

      const result = await analyse('QUOTA_EXCEEDED')

      expect(getQuotaStatus).toHaveBeenCalledWith(userId, 'workout_analysis')
      expect(dispatchTask).toHaveBeenCalledOnce()
      expect(result).toMatchObject({ analysis_queued: true, aiAnalysisStatus: 'PENDING' })
    })

    it('reports the reset time instead of queueing while quota is used up', async () => {
      vi.mocked(getQuotaStatus).mockResolvedValue(quota(false))

      const result = await analyse('QUOTA_EXCEEDED')

      expect(dispatchTask).not.toHaveBeenCalled()
      expect(prisma.workout.updateMany).not.toHaveBeenCalled()
      expect(result).toMatchObject({
        analysis_queued: false,
        aiAnalysisStatus: 'QUOTA_EXCEEDED'
      })
      expect(result.message).toContain('quota is used up. It resets on 2026-07-19 00:00 (UTC).')
    })

    it.each(['COMPLETED', 'PENDING', 'PROCESSING'])('queues nothing for %s', async (status) => {
      const result = await analyse(status)

      expect(dispatchTask).not.toHaveBeenCalled()
      expect(result).toMatchObject({ aiAnalysisStatus: status })
      expect(result).not.toHaveProperty('analysis_queued')
    })
  })

  describe('update_workout', () => {
    it('takes the feel on the 1 to 5 scale of the app (CW-1411)', async () => {
      const { inputSchema, execute } = tools.update_workout as any
      expect(inputSchema.safeParse({ workout_id: 'w1', feel: 5 }).success).toBe(true)
      expect(inputSchema.safeParse({ workout_id: 'w1', feel: 6 }).success).toBe(false)

      // An approval from before the change
      vi.mocked(workoutRepository.getById).mockResolvedValue({ id: 'w1', userId } as any)
      vi.mocked(workoutRepository.update).mockResolvedValue({ id: 'w1', date: new Date() } as any)
      await execute({ workout_id: 'w1', feel: 8 }, { toolCallId: '1', messages: [] })
      expect(vi.mocked(workoutRepository.update).mock.lastCall![1]).toMatchObject({ feel: 4 })
    })

    it('protects corrected values from the next sync and marks the analysis outdated', async () => {
      const stored = {
        id: 'w1',
        date: new Date('2026-07-24T08:00:00Z'),
        title: 'Ride',
        durationSec: 3600,
        distanceMeters: 30000,
        manuallyEditedFields: ['title'],
        aiAnalysisStatus: 'COMPLETED'
      }
      vi.mocked(workoutRepository.getById).mockResolvedValue(stored as any)
      vi.mocked(workoutRepository.update).mockImplementation(
        async (_id, data) => ({ ...stored, ...(data as object) }) as any
      )

      const result = await tools.update_workout.execute(
        { workout_id: 'w1', distance_meters: 42000, duration_seconds: 3600, feel: 4 },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(workoutRepository.update).toHaveBeenCalledWith(
        'w1',
        {
          distanceMeters: 42000,
          feel: 4,
          manuallyEditedFields: ['title', 'distanceMeters', 'feel']
        },
        expect.objectContaining({ manuallyEditedFields: { equals: ['title'] } }),
        // The comparison with the plan is discarded together with the save
        expect.any(Function)
      )
      expect(workoutRepository.markAnalysisOutdated).toHaveBeenCalledWith('w1')
      expect(result).toMatchObject({ success: true, analysis_outdated: true })
    })

    it.each([
      ['rpe', { rpe: 9 }],
      ['feel', { feel: 1 }]
    ])('outdates the analysis when only the %s changes', async (_name, change) => {
      const stored = {
        id: 'w1',
        date: new Date('2026-07-24T08:00:00Z'),
        durationSec: 3600,
        rpe: 2,
        feel: 5,
        aiAnalysisStatus: 'COMPLETED'
      }
      vi.mocked(workoutRepository.getById).mockResolvedValue(stored as any)
      vi.mocked(workoutRepository.update).mockImplementation(
        async (_id, data) => ({ ...stored, ...(data as object) }) as any
      )

      const result: any = await tools.update_workout.execute(
        { workout_id: 'w1', ...change },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result.analysis_outdated).toBe(true)
      expect(result.analysis_note).toContain('/workouts/w1')
    })

    it('reports that completed workout edits are local only', async () => {
      vi.mocked(workoutRepository.getById).mockResolvedValue({
        id: 'w1',
        userId,
        title: 'Morning Ride',
        type: 'Ride',
        date: new Date('2026-07-24T08:00:00Z'),
        durationSec: 3600,
        tss: 58
      } as any)
      vi.mocked(workoutRepository.update).mockResolvedValue({
        id: 'w1',
        title: 'Morning Ride',
        type: 'Ride',
        date: new Date('2026-07-24T08:00:00Z'),
        durationSec: 3600,
        tss: 110
      } as any)

      const result = await tools.update_workout.execute(
        { workout_id: 'w1', tss: 110 },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toMatchObject({
        success: true,
        entity_type: 'completed_workout',
        sync_scope: 'local_only',
        message: expect.stringContaining('Intervals.icu activity metrics are not changed')
      })
      expect(recalculateStressAfterDate).toHaveBeenCalledWith(
        userId,
        new Date('2026-07-24T08:00:00Z')
      )
    })

    it("keeps a date without a time on that day in the user's timezone", async () => {
      vi.mocked(workoutRepository.getById).mockResolvedValue({
        id: 'w1',
        date: new Date('2026-12-19T17:00:00Z')
      } as any)
      vi.mocked(workoutRepository.update).mockResolvedValue({ id: 'w1', date: new Date() } as any)
      const nyTools = workoutTools(userId, 'America/New_York', {} as any)

      await nyTools.update_workout.execute(
        { workout_id: 'w1', date: '2026-12-20' },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(workoutRepository.update).toHaveBeenCalledWith(
        'w1',
        {
          date: new Date('2026-12-20T17:00:00Z'),
          manuallyEditedFields: ['date']
        },
        expect.objectContaining({ manuallyEditedFields: { equals: [] } }),
        expect.any(Function)
      )
    })

    it.each([
      ['a new date', { date: '2026-07-26' }, ['2026-07-24T08:00:00Z', '2026-07-26T12:00:00Z']],
      ['a new load', { tss: 110 }, ['2026-07-24T08:00:00Z']],
      ['a new type', { type: 'Run' }, ['2026-07-24T08:00:00Z']],
      ['a new title', { title: 'Evening Ride' }, []]
    ])('refreshes the fueling plan for %s', async (_label, change, days) => {
      const date = new Date('2026-07-24T08:00:00Z')
      vi.mocked(workoutRepository.getById).mockResolvedValue({ id: 'w1', date } as any)
      vi.mocked(workoutRepository.update).mockResolvedValue({ id: 'w1', date } as any)

      await tools.update_workout.execute(
        { workout_id: 'w1', ...change },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(vi.mocked(metabolicService.refreshFuelingPlanForWorkout).mock.calls).toEqual(
        days.map((day) => [userId, new Date(day)])
      )
    })

    it.each([
      ['a workout without TSS', null],
      ['a workout with a TSS', 50]
    ])('changes and clears the load of %s when only a training load is given', async (_l, tss) => {
      const stored = { id: 'w1', date: new Date('2026-07-24T08:00:00Z'), tss, trainingLoad: 40 }
      vi.mocked(workoutRepository.getById).mockResolvedValue(stored as any)
      vi.mocked(workoutRepository.update).mockImplementation(
        async (_id, data) => ({ ...stored, ...(data as object) }) as any
      )
      const options = { toolCallId: '1', messages: [], context: {} }

      await tools.update_workout.execute({ workout_id: 'w1', training_load: 70 }, options)
      expect(workoutRepository.update).toHaveBeenLastCalledWith(
        'w1',
        {
          trainingLoad: 70,
          tss: 70,
          manuallyEditedFields: ['tss', 'trainingLoad']
        },
        expect.objectContaining({ manuallyEditedFields: { equals: [] } }),
        expect.any(Function)
      )
      expect(recalculateStressAfterDate).toHaveBeenCalledTimes(1)

      const edited = { tss: 70, trainingLoad: 70, manuallyEditedFields: ['tss', 'trainingLoad'] }
      vi.mocked(workoutRepository.getById).mockResolvedValue({ ...stored, ...edited } as any)
      await tools.update_workout.execute({ workout_id: 'w1', training_load: null }, options)
      expect(workoutRepository.update).toHaveBeenLastCalledWith(
        'w1',
        {
          trainingLoad: null,
          tss: null,
          manuallyEditedFields: []
        },
        expect.objectContaining({ manuallyEditedFields: { equals: ['tss', 'trainingLoad'] } }),
        expect.any(Function)
      )
    })

    it.each([
      ['duration only', { duration_seconds: 1800 }, { rpe: 6 }, 180],
      ['RPE only', { rpe: 8 }, { rpe: 6 }, 480],
      ['both', { duration_seconds: 1800, rpe: 8 }, { rpe: 6 }, 240],
      ['duration without a stored RPE', { duration_seconds: 1800 }, { rpe: null }, undefined]
    ])('keeps session-RPE load consistent: %s', async (_name, input, stored, expected) => {
      vi.mocked(workoutRepository.getById).mockResolvedValue({
        id: 'w1',
        date: new Date('2026-01-01T10:00:00Z'),
        durationSec: 3600,
        sessionRpe: 360,
        ...stored
      } as any)
      vi.mocked(workoutRepository.update).mockResolvedValue({
        id: 'w1',
        date: new Date('2026-01-01T10:00:00Z')
      } as any)

      await tools.update_workout.execute(
        { workout_id: 'w1', ...input },
        { toolCallId: '1', messages: [], context: {} }
      )

      const data = vi.mocked(workoutRepository.update).mock.calls[0]![1] as any
      expect(data.sessionRpe).toBe(expected)
      expect(workoutRepository.getById).toHaveBeenCalledWith('w1', userId)
    })

    it('does not route planned workout IDs through the completed workout tool', async () => {
      vi.mocked(workoutRepository.getById).mockResolvedValue(null)

      const result = await tools.update_workout.execute(
        { workout_id: 'planned-1', tss: 80 },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toEqual({
        error:
          'Completed workout not found. Planned workouts must be changed with the planned-workout tools.'
      })
      expect(workoutRepository.update).not.toHaveBeenCalled()
    })
  })

  describe('create_manual_workout', () => {
    it.each(['', null, undefined])(
      'uses UTC for yearless dates without an athlete timezone (%j)',
      async (zone) => {
        vi.stubEnv('TZ', 'Pacific/Kiritimati')
        vi.useFakeTimers({ now: new Date('2026-12-31T23:30:00Z'), toFake: ['Date'] })
        try {
          const unzoned = workoutTools(userId, zone, {} as any)
          const date = new Date('2026-01-01T12:00Z')
          vi.mocked(workoutRepository.create).mockImplementationOnce(
            async (data) => ({ ...data, id: 'w1' }) as any
          )
          vi.mocked(workoutRepository.getById).mockResolvedValueOnce({
            id: 'w1',
            date: new Date('2026-12-29')
          } as any)
          vi.mocked(workoutRepository.update).mockResolvedValueOnce({ id: 'w1', date } as any)
          const result = await unzoned.create_manual_workout.execute!(
            { title: 'Ride', date: '01-01', duration_seconds: 900, tss: 10 },
            {} as any
          )
          expect(workoutRepository.create).toHaveBeenCalledWith(
            expect.objectContaining({ date }),
            expect.anything()
          )
          expect(result).toMatchObject({ workout: { date: '2026-01-01' } })
          const edited = await unzoned.update_workout.execute!(
            { workout_id: 'w1', date: '01-01' },
            {} as any
          )
          expect(vi.mocked(workoutRepository.update).mock.lastCall?.[1].date).toEqual(date)
          expect(edited).toMatchObject({ workout: { date: '2026-01-01' } })
        } finally {
          vi.useRealTimers()
          vi.unstubAllEnvs()
        }
      }
    )
    it('preserves the translated same-day error on a rejected link', async () => {
      const error = 'Workout and planned workout must be on the same day to link.'
      vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValueOnce({
        id: 'pw',
        date: new Date('2026-03-12')
      } as any)
      vi.mocked(workoutRepository.create).mockRejectedValueOnce({ statusCode: 400, message: error })
      const result = await tools.create_manual_workout.execute!(
        {
          title: 'Run',
          date: '2026-03-12',
          type: 'Run',
          duration_seconds: 900,
          planned_workout_id: 'pw'
        },
        { toolCallId: '1', messages: [] } as any
      )
      expect(result).toEqual({ error })
      expect(calculateWorkoutStress).not.toHaveBeenCalled()
    })
    it('rejects an unowned or missing planned_workout_id before creating a workout', async () => {
      vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(null)

      const result = await tools.create_manual_workout.execute(
        {
          title: 'Morning Run',
          date: '2026-04-02',
          duration_seconds: 1800,
          type: 'Run',
          planned_workout_id: 'pw-other-user'
        },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toEqual({ error: 'Planned workout not found.' })
      expect(prisma.plannedWorkout.findFirst).toHaveBeenCalledWith({
        where: { id: 'pw-other-user', userId },
        select: { id: true, date: true }
      })
      expect(workoutRepository.create).not.toHaveBeenCalled()
      expect(prisma.plannedWorkout.update).not.toHaveBeenCalled()
    })

    it.each([
      ['an activity', '2999-01-02', undefined],
      ['a plan', '2026-04-02', 'pw-later']
    ])('does not record %s of a future day as done', async (_name, date, planned_workout_id) => {
      vi.mocked(workoutRepository.create).mockClear()
      vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue({
        id: 'pw-later',
        date: new Date('2999-01-02T00:00:00Z')
      } as any)

      const result = await tools.create_manual_workout.execute(
        { title: 'Tomorrow', date, duration_seconds: 1800, planned_workout_id },
        { toolCallId: '1', messages: [], context: {} }
      )

      expect(result).toMatchObject({ error: expect.stringContaining('future day') })
      expect(workoutRepository.create).not.toHaveBeenCalled()
    })

    it('generates unique externalIds even when called in the same millisecond', async () => {
      const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(1700000000000)
      try {
        vi.mocked(workoutRepository.create).mockImplementation(async (data: any) => ({
          id: `w-${data.externalId}`,
          ...data
        }))

        await tools.create_manual_workout.execute(
          { title: 'Run 1', date: '2026-04-02', duration_seconds: 1800, type: 'Run' },
          { toolCallId: '1', messages: [], context: {} }
        )
        await tools.create_manual_workout.execute(
          { title: 'Run 2', date: '2026-04-02', duration_seconds: 1800, type: 'Run' },
          { toolCallId: '2', messages: [], context: {} }
        )

        const firstId = vi.mocked(workoutRepository.create).mock.calls[0]![0].externalId
        const secondId = vi.mocked(workoutRepository.create).mock.calls[1]![0].externalId
        expect(firstId).toMatch(/^manual-/)
        expect(secondId).toMatch(/^manual-/)
        expect(firstId).not.toBe(secondId)
      } finally {
        nowSpy.mockRestore()
      }
    })
  })
})
