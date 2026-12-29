import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MAX_WAVE_RANGE_SPAN_DAYS,
  metabolicService,
  waveRangeSpanDays
} from '../../../../../server/utils/services/metabolicService'
import { prisma } from '../../../../../server/utils/db'
import {
  insertUserNotification,
  pushUserNotification
} from '../../../../../server/utils/notifications'
import { nutritionRepository } from '../../../../../server/utils/repositories/nutritionRepository'
import { workoutRepository } from '../../../../../server/utils/repositories/workoutRepository'
import { plannedWorkoutRepository } from '../../../../../server/utils/repositories/plannedWorkoutRepository'
import { getUserNutritionSettings } from '../../../../../server/utils/nutrition/settings'
import {
  formatDateUTC,
  formatUserTime,
  getTimestampDateKey,
  getUserTimezone
} from '../../../../../server/utils/date'
import { bodyMetricResolver } from '../../../../../server/utils/services/bodyMetricResolver'
import { remediationService } from '../../../../../server/utils/services/remediationService'
import {
  buildDayFuelingPlan,
  estimateDailyCarbTargetGrams,
  selectRelevantWorkouts,
  simulateEnergyDay
} from '../../../../../server/utils/nutrition-domain'
// Real implementations, imported straight from their concrete modules so they bypass the
// `../nutrition-domain` barrel mock below. Used to exercise real glycogen math for the CW-76
// finalizeDay/getDailyTimeline unification tests instead of asserting against mocked stand-ins.
import {
  calculateEnergyTimeline as realCalculateEnergyTimeline,
  classifyGlycogenPercentage as realClassifyGlycogenPercentage,
  hasLoggedNutritionData as realHasLoggedNutritionData,
  simulateEnergyDay as realSimulateEnergyDay
} from '../../../../../server/utils/nutrition-domain/metabolic-simulation'
import {
  buildDayFuelingPlan as realBuildDayFuelingPlan,
  estimateDailyCarbTargetGrams as realEstimateDailyCarbTargetGrams
} from '../../../../../server/utils/nutrition-domain/day-plan'
import { selectRelevantWorkouts as realSelectRelevantWorkouts } from '../../../../../server/utils/nutrition-domain/workout-selection'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: {
      findUnique: vi.fn()
    },
    athleteJourneyEvent: {
      findMany: vi.fn()
    },
    auditLog: {
      findMany: vi.fn()
    },
    nutritionPlan: {
      findFirst: vi.fn(),
      findMany: vi.fn()
    }
  }
}))

const lock = vi.hoisted(() => {
  const release = vi.fn(async () => {})
  return { release, take: vi.fn(async (_key: string) => release) }
})
vi.mock('../../../../../server/utils/shared-lock', () => ({ waitForSharedLock: lock.take }))

vi.mock('../../../../../server/utils/services/bodyMetricResolver', () => ({
  bodyMetricResolver: {
    resolveEffectiveWeight: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  CONCURRENT_UPDATE_CONFLICT: Symbol('conflict'),
  nutritionRepository: {
    getByDate: vi.fn(),
    saveWithVersionCheck: vi.fn(),
    upsert: vi.fn(),
    create: vi.fn(),
    update: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: {
    getForUser: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/repositories/plannedWorkoutRepository', () => ({
  plannedWorkoutRepository: {
    list: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/notifications', () => ({
  insertUserNotification: vi.fn(),
  pushUserNotification: vi.fn()
}))

vi.mock('../../../../../server/utils/nutrition/settings', () => ({
  getUserNutritionSettings: vi.fn()
}))

vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  parseDateTimeInTimezone: (
    await importOriginal<typeof import('../../../../../server/utils/date')>()
  ).parseDateTimeInTimezone,
  getUserTimezone: vi.fn().mockResolvedValue('UTC'),
  getUserLocalDate: vi.fn().mockReturnValue(new Date('2026-02-13T00:00:00.000Z')),
  getStartOfDayUTC: vi.fn().mockReturnValue(new Date('2026-02-13T00:00:00.000Z')),
  getEndOfDayUTC: vi.fn().mockReturnValue(new Date('2026-02-13T23:59:59.999Z')),
  buildZonedDateTimeFromUtcDate: vi.fn(),
  formatDateUTC: vi.fn().mockReturnValue('2026-02-13'),
  getStartOfLocalDateUTC: vi.fn().mockReturnValue(new Date('2026-02-13T00:00:00.000Z')),
  getEndOfLocalDateUTC: vi.fn().mockReturnValue(new Date('2026-02-13T23:59:59.999Z')),
  getTimestampDateKey: vi.fn().mockReturnValue('2026-02-13'),
  formatUserTime: vi.fn().mockReturnValue('10:00')
}))

vi.mock('../../../../../server/utils/nutrition-domain', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../../../../server/utils/nutrition-domain')>()
  return {
    simulateEnergyDay: vi.fn(),
    estimateDailyCarbTargetGrams: vi.fn(),
    classifyGlycogenPercentage: actual.classifyGlycogenPercentage,
    hasLoggedNutritionData: actual.hasLoggedNutritionData,
    carryForwardGlycogen: actual.carryForwardGlycogen,
    getDateKey: actual.getDateKey,
    isExercise: actual.isExercise,
    resolveWorkoutDurationMin: actual.resolveWorkoutDurationMin,
    toWorkoutEvents: actual.toWorkoutEvents,
    calculateFuelingStrategy: vi.fn(),
    calculateDailyCalorieBreakdown: vi.fn(),
    calculateMacroTargetCalories: vi.fn(),
    buildDayFuelingPlan: vi.fn(),
    selectRelevantWorkouts: vi.fn(),
    getProfileForItem: vi.fn(),
    getAbsorbedInInterval: vi.fn().mockReturnValue(0),
    ABSORPTION_PROFILES: {}
  }
})

describe('metabolicService smoke coverage', () => {
  const userId = 'user-123'
  const date = new Date('2026-02-13T12:00:00.000Z')

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(bodyMetricResolver.resolveEffectiveWeight).mockResolvedValue({
      value: 70,
      source: { type: 'profile', label: 'Profile' }
    } as any)
    vi.mocked(prisma.athleteJourneyEvent.findMany).mockResolvedValue([] as any)
  })

  it('getRelevantWorkouts should include planned workouts repository in merge flow', async () => {
    const completed = [{ id: 'w1' }]
    const planned = [{ id: 'p1' }]
    const merged = [{ id: 'merged' }]

    vi.mocked(workoutRepository.getForUser).mockResolvedValue(completed as any)
    vi.mocked(plannedWorkoutRepository.list).mockResolvedValue(planned as any)
    vi.mocked(selectRelevantWorkouts).mockReturnValue(merged as any)

    const result = await metabolicService.getRelevantWorkouts(userId, date, 'UTC')

    expect(workoutRepository.getForUser).toHaveBeenCalled()
    expect(plannedWorkoutRepository.list).toHaveBeenCalledWith(
      userId,
      expect.objectContaining({
        startDate: date,
        endDate: date,
        select: expect.any(Object)
      })
    )
    expect(selectRelevantWorkouts).toHaveBeenCalledWith(completed, planned)
    expect(result).toEqual(merged)
  })

  it('getMetabolicStateForDate should not throw when recursion fallback uses metabolic floor', async () => {
    vi.mocked(getUserNutritionSettings).mockResolvedValue({
      metabolicFloor: 0.55
    } as any)
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue({
      endingGlycogenPercentage: null,
      endingFluidDeficit: 120
    } as any)

    const result = await metabolicService.getMetabolicStateForDate(userId, date, 5)

    expect(getUserNutritionSettings).toHaveBeenCalledWith(userId)
    expect(result.startingGlycogen).toBeCloseTo(55)
    expect(result.startingFluid).toBe(120)
  })

  it('repairMetabolicChain should not throw in base-case fallback path', async () => {
    vi.mocked(getUserNutritionSettings).mockResolvedValue({
      metabolicFloor: 0.5
    } as any)
    vi.mocked(nutritionRepository.getByDate)
      .mockResolvedValueOnce(null as any)
      .mockResolvedValueOnce({
        endingGlycogenPercentage: null,
        endingFluidDeficit: 40
      } as any)

    const result = await metabolicService.repairMetabolicChain(
      userId,
      new Date('2026-01-01T00:00:00Z'),
      5
    )

    expect(getUserNutritionSettings).toHaveBeenCalledWith(userId)
    expect(result).toEqual({
      startingGlycogen: 50,
      startingFluid: 40
    })
  })

  it.each([
    [900, 900],
    [80, 100]
  ])(
    'replaces a stored fluid debt when the day before ended with %i ml (CW-1588)',
    async (ended, expected) => {
      const day = new Date('2026-01-02T00:00:00Z')
      vi.mocked(nutritionRepository.getByDate).mockImplementation(async (_userId, date) =>
        date.getTime() === day.getTime()
          ? ({ startingGlycogenPercentage: 70, startingFluidDeficit: 100 } as any)
          : ({
              startingGlycogenPercentage: 70,
              startingFluidDeficit: ended,
              endingGlycogenPercentage: 70,
              endingFluidDeficit: ended
            } as any)
      )
      vi.spyOn(metabolicService, 'getDailyTimeline').mockResolvedValue({
        points: [{ level: 70, fluidDeficit: ended }]
      } as any)
      vi.mocked(nutritionRepository.upsert).mockResolvedValue({} as any)

      const state = { startingGlycogen: 70, startingFluid: expected }
      expect(await metabolicService.getMetabolicStateForDate(userId, day, 0, null)).toEqual(state)
      expect(await metabolicService.repairMetabolicChain(userId, day)).toEqual(state)
    }
  )

  it('does not follow a long chain of days that do not fit further than five days (CW-1588)', async () => {
    let reads = 0
    vi.mocked(nutritionRepository.getByDate).mockImplementation(async () => {
      if (++reads > 50) throw new Error('No limit')
      return {
        startingGlycogenPercentage: 70,
        startingFluidDeficit: 100,
        endingGlycogenPercentage: 70,
        endingFluidDeficit: 900
      } as any
    })
    const timeline = vi
      .spyOn(metabolicService, 'getDailyTimeline')
      .mockResolvedValue({ points: [{ level: 70, fluidDeficit: 900 }] } as any)
    timeline.mockClear()

    await expect(
      metabolicService.getMetabolicStateForDate(userId, new Date('2026-01-20T00:00:00Z'), 0, null)
    ).resolves.toEqual({ startingGlycogen: 70, startingFluid: 900 })
    expect(timeline).toHaveBeenCalledTimes(5)
  })

  describe('repairMetabolicChain recursion depth & persistence (CW-72)', () => {
    beforeEach(() => {
      vi.mocked(getUserNutritionSettings).mockResolvedValue({ metabolicFloor: 0.6 } as any)
      vi.spyOn(metabolicService, 'getDailyTimeline').mockResolvedValue({
        points: [{ level: 55, fluidDeficit: 5 }]
      } as any)
      vi.mocked(nutritionRepository.upsert).mockResolvedValue({
        record: { id: 'nutrition-x' },
        isNew: true
      } as any)
    })

    it('bounds recursion depth for a target date far in the future', async () => {
      // No persisted rows anywhere in the chain, so the fast path never short-circuits and every
      // level must decide whether to keep recursing.
      vi.mocked(nutritionRepository.getByDate).mockResolvedValue(null as any)

      // ~60 days after the "today" baked into the file-level getUserLocalDate mock
      // (2026-02-13). Before the fix, `yesterday >= todayLocal` stayed true at every level for a
      // future date, so this recursed once per day all the way back to today (~60 levels, ~120
      // persistence calls) instead of stopping at the depth-5 cap.
      const farFuture = new Date('2026-04-13T00:00:00.000Z')

      const result = await metabolicService.repairMetabolicChain(userId, farFuture)

      expect(result.startingGlycogen).toBe(55)
      // 5 simulate levels (depth 0-4) x 2 upserts per level (yesterday's ending state + target's
      // starting state) = 10. Depth 5 hits the base case and persists nothing.
      expect(nutritionRepository.upsert).toHaveBeenCalledTimes(10)
      expect(metabolicService.getDailyTimeline).toHaveBeenCalledTimes(5)
    })

    it('still walks backward through past missing days up to the depth cap', async () => {
      vi.mocked(nutritionRepository.getByDate).mockResolvedValue(null as any)

      // Comfortably in the past relative to the mocked "today" (2026-02-13), so the legitimate
      // backward-repair behavior (not just the future-date bug) must keep working.
      const pastDate = new Date('2026-01-01T00:00:00.000Z')

      const result = await metabolicService.repairMetabolicChain(userId, pastDate)

      // Nothing was logged on those days, so they hand on the metabolic baseline, not 55
      expect(result.startingGlycogen).toBe(60)
      expect(nutritionRepository.upsert).toHaveBeenCalledTimes(10)
      expect(metabolicService.getDailyTimeline).toHaveBeenCalledTimes(5)
    })

    it('persists missing days via upsert, never a plain create, so overlapping repair calls cannot collide on the (userId, date) unique constraint', async () => {
      vi.mocked(nutritionRepository.getByDate).mockResolvedValue(null as any)
      // create() is deliberately left rejecting: if this ever regresses back to create(), the test
      // fails loudly (simulating the unique-constraint violation from a real concurrent insert)
      // instead of silently passing.
      vi.mocked(nutritionRepository.create).mockRejectedValue(
        new Error('Unique constraint failed on the fields: (`userId`,`date`)')
      )

      const dayA = new Date('2026-02-20T00:00:00.000Z')
      const dayB = new Date('2026-02-21T00:00:00.000Z') // overlaps dayA's chain via a shared "yesterday"

      const [resultA, resultB] = await Promise.all([
        metabolicService.repairMetabolicChain(userId, dayA),
        metabolicService.repairMetabolicChain(userId, dayB)
      ])

      expect(resultA.startingGlycogen).toBe(55)
      expect(resultB.startingGlycogen).toBe(55)
      expect(nutritionRepository.create).not.toHaveBeenCalled()
      expect(nutritionRepository.upsert).toHaveBeenCalled()
      // Every upsert call is keyed on (userId, date), matching the @@unique([userId, date]) constraint.
      for (const call of vi.mocked(nutritionRepository.upsert).mock.calls) {
        expect(call[0]).toBe(userId)
        expect(call[1]).toBeInstanceOf(Date)
      }
    })
  })

  describe('window identity', () => {
    it('uses the window key stamped by the day builder', () => {
      expect(
        metabolicService.getWindowKey(
          { type: 'POST_WORKOUT', windowKey: 'POST_WORKOUT#2', startTime: '2026-02-13T18:00:00Z' },
          'UTC'
        )
      ).toBe('POST_WORKOUT#2')
    })

    it('treats a key-less window as the first of its type', () => {
      expect(
        metabolicService.getWindowKey(
          { type: 'PRE_WORKOUT', startTime: '2026-02-13T08:00:00Z' },
          'UTC'
        )
      ).toBe('PRE_WORKOUT#1')
    })

    it('does not bind a legacy meal to every window sharing its type', () => {
      const legacyMeal = { windowType: 'PRE_WORKOUT' }

      expect(
        metabolicService.matchPlanMealToWindow(
          legacyMeal,
          { type: 'PRE_WORKOUT', windowKey: 'PRE_WORKOUT#1', startTime: '2026-02-13T08:00:00Z' },
          'UTC'
        )
      ).toBe(true)
      expect(
        metabolicService.matchPlanMealToWindow(
          legacyMeal,
          { type: 'PRE_WORKOUT', windowKey: 'PRE_WORKOUT#2', startTime: '2026-02-13T16:00:00Z' },
          'UTC'
        )
      ).toBe(false)
    })

    it('labels workout windows with their meal slot', () => {
      expect(
        metabolicService.buildWindowLabel(
          { type: 'PRE_WORKOUT', slotName: 'Breakfast', startTime: '2026-02-13T08:00:00Z' },
          'UTC'
        )
      ).toBe('Pre-Workout Breakfast')
      expect(
        metabolicService.buildWindowLabel(
          { type: 'INTRA_WORKOUT', startTime: '2026-02-13T10:00:00Z' },
          'UTC'
        )
      ).toBe('Intra-Workout Fueling')
    })

    it('labels a baseline window from its slot name, not the time of day', () => {
      // 15:00 local. getMealSlotName treats 11:00-16:00 as lunch, so a slot the athlete named
      // "Snack" would otherwise be labelled "Lunch" and collide with the real 12:00 lunch window -
      // which is exactly what a production plan had stored.
      vi.mocked(formatUserTime).mockReturnValue('15:00')

      expect(
        metabolicService.getMealSlotName(new Date('2026-07-27T13:00:00Z'), 'Europe/Budapest')
      ).toBe('Lunch')

      expect(
        metabolicService.buildWindowLabel(
          { type: 'DAILY_BASE', slotName: 'Snack', startTime: '2026-07-27T13:00:00Z' },
          'Europe/Budapest'
        )
      ).toBe('Snack')
    })

    it('uses the time of day only when the window has no slot name', () => {
      vi.mocked(formatUserTime).mockReturnValue('15:00')

      expect(
        metabolicService.buildWindowLabel(
          { type: 'DAILY_BASE', startTime: '2026-07-27T13:00:00Z' },
          'Europe/Budapest'
        )
      ).toBe('Lunch')
    })

    it('recomputes a stored label that disagrees with the slot name', () => {
      // Production plans carry `slotName: "Snack"` next to `label: "Lunch"` on the same window.
      // Trusting the stored label kept the wrong heading alive through every regeneration.
      vi.mocked(formatUserTime).mockReturnValue('15:00')

      expect(
        metabolicService.resolveWindowDisplayLabel(
          {
            type: 'DAILY_BASE',
            slotName: 'Snack',
            label: 'Lunch',
            startTime: '2026-07-27T13:00:00Z'
          },
          'Europe/Budapest'
        )
      ).toBe('Snack')
    })

    it('keeps a stored label when the window has no slot name to check it against', () => {
      vi.mocked(formatUserTime).mockReturnValue('15:00')

      expect(
        metabolicService.resolveWindowDisplayLabel(
          {
            type: 'PRE_WORKOUT',
            label: 'Pre-Workout Breakfast',
            startTime: '2026-07-27T13:00:00Z'
          },
          'Europe/Budapest'
        )
      ).toBe('Pre-Workout Breakfast')
    })
  })

  describe('checkCriticalAlerts', () => {
    const day = new Date('2026-02-13T00:00:00.000Z')
    const hardMorningWorkout = {
      id: 'w-hard-1',
      title: 'Threshold Intervals',
      date: day,
      startTime: '07:00',
      workIntensity: 0.9,
      durationSec: 60 * 60,
      completed: false,
      completionStatus: 'PENDING'
    }
    // Behaves like the audit table, with the lock serializing transactions.
    let alerts: any[] = []
    let queue: Promise<unknown> = Promise.resolve()
    // The workout as it is stored when the alert is saved.
    let stored: any = null
    const tx = {
      $executeRaw: vi.fn(),
      plannedWorkout: { findFirst: vi.fn(async () => stored) },
      auditLog: {
        findFirst: vi.fn(
          async ({ where }: any) =>
            alerts.find((a) =>
              where.OR.some(({ metadata }: any) => a.metadata[metadata.path[0]] === metadata.equals)
            ) || null
        ),
        create: vi.fn(async ({ data }: any) => void alerts.push(data))
      }
    }

    const planned = (overrides: Record<string, unknown> = {}) => {
      stored = { ...hardMorningWorkout, ...overrides }
      vi.mocked(plannedWorkoutRepository.list).mockResolvedValue([stored])
    }

    beforeEach(() => {
      vi.mocked(formatUserTime).mockReturnValue('02:10')
      alerts = []
      queue = Promise.resolve()
      vi.mocked(insertUserNotification).mockResolvedValue({ id: 'notification-1' } as any)
      ;(prisma as any).$transaction = vi.fn((run: any) => {
        const result = queue.then(async () => {
          const before = [...alerts]
          try {
            return await run(tx)
          } catch (error) {
            alerts = before
            throw error
          }
        })
        queue = result.catch(() => {})
        return result
      })
      vi.mocked(nutritionRepository.getByDate).mockResolvedValue({ id: 'nutrition-1' } as any)
    })

    it("alerts for a hard planned morning workout on the athlete's day", async () => {
      planned()

      await metabolicService.checkCriticalAlerts(userId, 15, day)

      expect(plannedWorkoutRepository.list).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({
          startDate: day,
          endDate: day,
          select: expect.any(Object)
        })
      )
      expect(alerts).toEqual([
        expect.objectContaining({
          userId,
          action: 'CRITICAL_FUELING_ALERT',
          resourceType: 'Nutrition',
          resourceId: 'nutrition-1',
          metadata: {
            date: '2026-02-13',
            startingGlycogen: 15,
            workoutId: 'w-hard-1',
            workoutTitle: 'Threshold Intervals'
          }
        })
      ])
    })

    it('does not alert when starting glycogen is not critically low', async () => {
      planned()

      await metabolicService.checkCriticalAlerts(userId, 45, day)

      expect(alerts).toEqual([])
    })

    it.each([
      ['easy', { workIntensity: 0.5 }],
      ['short', { durationSec: 30 * 60 }],
      ['in the afternoon', { startTime: '15:00' }],
      ['already completed', { completed: true }],
      ['marked done by status', { completionStatus: 'COMPLETED' }],
      ['recorded early', { completedWorkouts: [{ id: 'ride' }] }],
      ['now a rest day', { type: 'Rest' }],
      ['skipped', { completionStatus: 'SKIPPED' }]
    ])('does not alert for a session that is %s', async (_, overrides) => {
      planned(overrides)

      await metabolicService.checkCriticalAlerts(userId, 10, day)

      expect(alerts).toEqual([])
    })

    it('alerts for a session without a start time and names no time', async () => {
      planned({ startTime: null })

      await metabolicService.checkCriticalAlerts(userId, 10, day)

      expect(insertUserNotification).toHaveBeenCalledWith(
        userId,
        // The day is named: the notification can be read on a later one
        expect.objectContaining({ message: expect.stringContaining('(2026-02-13). Eat') }),
        expect.anything()
      )
    })

    it('does not alert for a session without a start time once its default hour passed', async () => {
      vi.mocked(formatUserTime).mockReturnValue('10:10')
      planned({ startTime: null })

      await metabolicService.checkCriticalAlerts(userId, 10, day)

      expect(alerts).toEqual([])
    })

    it('does not alert for a session that has passed', async () => {
      vi.mocked(formatUserTime).mockReturnValue('18:10')
      planned()

      await metabolicService.checkCriticalAlerts(userId, 10, day)

      expect(alerts).toEqual([])
    })

    it('alerts once per day, also when two runs overlap', async () => {
      planned()

      await Promise.all([
        metabolicService.checkCriticalAlerts(userId, 12, day),
        metabolicService.checkCriticalAlerts(userId, 12, day)
      ])
      await metabolicService.checkCriticalAlerts(userId, 11, day)

      expect(alerts).toHaveLength(1)
      expect(tx.$executeRaw).toHaveBeenCalled()
      expect(pushUserNotification).toHaveBeenCalledTimes(1)
    })

    it("warns about tomorrow's early session however late it is now", async () => {
      vi.mocked(formatUserTime).mockReturnValue('19:10')
      planned()

      await metabolicService.checkCriticalAlerts(userId, 10, new Date('2026-02-14T00:00:00Z'))

      expect(insertUserNotification).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({ message: expect.stringContaining('(2026-02-14) at 07:00') }),
        tx
      )
    })

    it.each([
      ['skipped', { ...hardMorningWorkout, completionStatus: 'SKIPPED' }],
      ['moved to the evening', { ...hardMorningWorkout, startTime: '18:00' }],
      ['recorded', { ...hardMorningWorkout, completedWorkouts: [{ id: 'ride' }] }],
      ['moved to another day or deleted', null]
    ])('does not alert for a session that was %s meanwhile', async (_, now) => {
      planned()
      stored = now

      await metabolicService.checkCriticalAlerts(userId, 10, day)

      expect(tx.plannedWorkout.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'w-hard-1', userId, date: day } })
      )
      expect(alerts).toEqual([])
      expect(pushUserNotification).not.toHaveBeenCalled()
    })

    it('can repeat an alert whose notification was not saved', async () => {
      planned()
      vi.mocked(insertUserNotification).mockRejectedValueOnce(new Error('insert failed'))

      await expect(metabolicService.checkCriticalAlerts(userId, 10, day)).rejects.toThrow(
        'insert failed'
      )
      expect(alerts).toEqual([])
      expect(pushUserNotification).not.toHaveBeenCalled()

      await metabolicService.checkCriticalAlerts(userId, 10, day)
      expect(alerts).toHaveLength(1)
      expect(pushUserNotification).toHaveBeenCalledExactlyOnceWith({ id: 'notification-1' })
    })

    it('warns once about a workout that moves to another day', async () => {
      planned()

      await metabolicService.checkCriticalAlerts(userId, 10, day)
      await metabolicService.checkCriticalAlerts(userId, 10, new Date('2026-02-14T00:00:00Z'))

      expect(pushUserNotification).toHaveBeenCalledTimes(1)
    })
  })

  describe('getUpcomingFuelingWindows carb-loading backfill (CW-71)', () => {
    const MEAL_CAP = 140

    function makeWindow(targetCarbs: number, hour: string) {
      return {
        type: 'DAILY_BASE',
        slotName: 'Meal',
        startTime: `2026-02-1${hour}T0${hour}:00:00.000Z`,
        endTime: `2026-02-1${hour}T0${hour}:30:00.000Z`,
        targetCarbs,
        targetProtein: 20,
        targetFat: 10,
        status: 'PENDING'
      }
    }

    beforeEach(() => {
      vi.mocked(prisma.nutritionPlan.findFirst).mockResolvedValue(null as any)
      vi.mocked(prisma.nutritionPlan.findMany).mockResolvedValue([] as any)
      vi.mocked(prisma.user.findUnique).mockResolvedValue({
        weight: 70,
        weightSourceMode: 'MANUAL'
      } as any)
      // Hydration debt is orthogonal to carb-loading; keep it at zero so Pass 3 is a no-op.
      vi.spyOn(metabolicService, 'getWaveRange').mockResolvedValue({
        points: [],
        currentHydrationDebtMl: 0
      } as any)
      // The file-level mock returns a single fixed date string; give each day its own key here
      // so the two simulated days ('2026-02-13' and '2026-02-14') don't collide.
      vi.mocked(formatDateUTC).mockImplementation(
        (d: Date) => d.toISOString().split('T')[0] as string
      )
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-02-13T00:00:00.000Z') })
    })
    afterEach(() => {
      vi.useRealTimers()
      vi.restoreAllMocks()
    })

    it('documents the pre-fix double-count regression that zeroed out carryOverDebt', () => {
      // This is the Pass 2 arithmetic that shipped before commit bd9c33213 ("Build day-level
      // fueling plans that reconcile to daily macro targets."), reproduced here verbatim because
      // that code path no longer exists to call directly. It summed each window's existing
      // PRE/POST target once via `allocated`, then re-added the very same `currentAmount` a second
      // time inside the distribution loop (`newAmount = currentAmount + baseShare`, then
      // `allocated += newAmount`) - hiding a big event day's real overflow.
      const windows = [{ targetCarbs: 140 }, { targetCarbs: 140 }, { targetCarbs: 140 }]
      const carbsGoal = 900 // exceeds windows.length * MEAL_CAP (3 * 140 = 420)
      const totalToAllocate = carbsGoal

      let allocated = windows.reduce((sum, w) => sum + w.targetCarbs, 0) // 420
      const remainingForStationary = totalToAllocate - allocated // 480
      const baseShare = Math.max(0, remainingForStationary) / windows.length // 160

      windows.forEach((w) => {
        const currentAmount = w.targetCarbs // already folded into `allocated` above
        const newAmount = Math.min(MEAL_CAP, currentAmount + baseShare) // capped back to 140
        w.targetCarbs = newAmount
        allocated += w.targetCarbs // BUG: re-adds currentAmount, double-counting it
      })

      const buggyCarryOverDebt = Math.max(0, totalToAllocate - allocated)

      // The correct value (what the fixed code computes): sum the FINAL per-window targets exactly
      // once, then take the day's own shortfall against that.
      const correctAllocated = windows.reduce((sum, w) => sum + w.targetCarbs, 0) // 420 (unchanged,
      // every window was already at MEAL_CAP so the backfill loop couldn't add anything)
      const correctCarryOverDebt = Math.max(0, totalToAllocate - correctAllocated)

      expect(allocated).toBe(840) // 420 (first pass) + 420 (re-counted second pass) - each
      // window's target was folded into `allocated` twice.
      expect(buggyCarryOverDebt).toBe(60) // should be 480; double-counting the existing 420g of
      // window targets hid all but 60g of the day's true overflow.
      expect(correctCarryOverDebt).toBe(480)
      expect(buggyCarryOverDebt).toBeLessThan(correctCarryOverDebt)
    })

    it('shows the targets of the day plans, which already hold the carb loading (CW-1391)', async () => {
      vi.spyOn(metabolicService, 'calculateFuelingPlansForRange').mockResolvedValue(
        new Map([
          [
            '2026-02-13',
            {
              success: true,
              skipped: false,
              plan: { windows: [makeWindow(60, '3')], dailyTotals: { unplacedCarbs: 0 } }
            }
          ],
          [
            '2026-02-14',
            {
              success: true,
              skipped: false,
              plan: { windows: [makeWindow(140, '4')], dailyTotals: { unplacedCarbs: 480 } }
            }
          ]
        ]) as any
      )

      const result = await metabolicService.getUpcomingFuelingWindows(userId, 2)
      expect(prisma.nutritionPlan.findMany).toHaveBeenCalledTimes(1)
      expect(result.map((w: any) => w.targetCarbs)).toEqual([60, 140])
    })

    it('keeps the recovery of a ride over midnight, and the meal before one after the range', async () => {
      vi.setSystemTime(new Date('2026-02-13T00:10:00.000Z'))
      const window = (type: string, startTime: string, endTime: string) => ({
        type,
        startTime,
        endTime,
        targetCarbs: 60
      })
      const plans: Record<string, any[]> = {
        '2026-02-12': [
          window('PRE_WORKOUT', '2026-02-12T21:30:00.000Z', '2026-02-12T23:30:00.000Z'),
          window('INTRA_WORKOUT', '2026-02-12T23:30:00.000Z', '2026-02-13T01:00:00.000Z'),
          window('POST_WORKOUT', '2026-02-13T01:00:00.000Z', '2026-02-13T02:00:00.000Z')
        ],
        '2026-02-15': [
          window('PRE_WORKOUT', '2026-02-14T22:30:00.000Z', '2026-02-15T00:30:00.000Z'),
          window('POST_WORKOUT', '2026-02-15T02:00:00.000Z', '2026-02-15T03:00:00.000Z')
        ]
      }
      vi.mocked(getTimestampDateKey).mockImplementation((d: any) =>
        new Date(d).toISOString().slice(0, 10)
      )
      const range = vi
        .spyOn(metabolicService, 'calculateFuelingPlansForRange')
        .mockResolvedValue(
          new Map(
            Object.entries(plans).map(([key, windows]) => [key, { plan: { windows } }])
          ) as any
        )

      const load = async () =>
        (await metabolicService.getUpcomingFuelingWindows(userId, 2)).map(
          (w: any) => `${w.type} ${w.eatingDateKey}`
        )
      // Yesterday comes with all its windows, so that its totals are complete
      expect(await load()).toEqual([
        'PRE_WORKOUT 2026-02-12',
        'INTRA_WORKOUT 2026-02-12',
        'POST_WORKOUT 2026-02-13',
        'PRE_WORKOUT 2026-02-14'
      ])
      expect(range.mock.calls[0]!.slice(1, 3)).toEqual([
        new Date('2026-02-12T00:00:00.000Z'),
        new Date('2026-02-15T00:00:00.000Z')
      ])

      vi.setSystemTime(new Date('2026-02-13T01:10:00.000Z'))
      expect(await load()).toEqual(['POST_WORKOUT 2026-02-13', 'PRE_WORKOUT 2026-02-14'])
      vi.mocked(getTimestampDateKey).mockReturnValue('2026-02-13')
    })

    it('does not back-distribute when the day has no overflow', async () => {
      // Return fresh window objects per call - Pass 2 mutates windows in place, and reusing the
      // same object references across days would let one day's mutation leak into the other's.
      vi.spyOn(metabolicService, 'calculateFuelingPlansForRange').mockResolvedValue(
        new Map([
          [
            '2026-02-13',
            {
              success: true,
              skipped: false,
              plan: {
                windows: [makeWindow(50, '3'), makeWindow(50, '3'), makeWindow(50, '3')],
                dailyTotals: { carbs: 150, protein: 100, fat: 50 }
              }
            }
          ],
          [
            '2026-02-14',
            {
              success: true,
              skipped: false,
              plan: {
                windows: [makeWindow(50, '4'), makeWindow(50, '4'), makeWindow(50, '4')],
                dailyTotals: { carbs: 150, protein: 100, fat: 50 }
              }
            }
          ]
        ]) as any
      )

      const result = await metabolicService.getUpcomingFuelingWindows(userId, 2)

      result.forEach((w: any) => {
        expect(w.targetCarbs).toBe(50)
        expect(w.advice).not.toBe(
          'Carb loading: extra carbohydrate moved here for a big day ahead.'
        )
      })
    })
  })

  describe('finalizeDay / getDailyTimeline unification (CW-76)', () => {
    // "Today" is fixed at 2026-02-13 by the file-level `getUserLocalDate` mock, so this date is
    // unambiguously in the past (`isPast` true in both finalizeDay and getDailyTimeline).
    const PAST_DATE = new Date('2026-02-10T00:00:00.000Z')
    const PAST_DATE_YESTERDAY_KEY = '2026-02-09'
    const PAST_DATE_KEY = '2026-02-10'
    // Well after the whole simulated day, so a workout's full duration is always captured
    // regardless of exactly how each call resolves "now".
    const AFTER_PAST_DATE = new Date('2026-02-11T00:00:00.000Z')

    const pastDayRecord = {
      id: 'nutrition-past-day',
      date: PAST_DATE,
      carbsGoal: 400,
      carbs: 350,
      // Logged exactly on the default meal-pattern times (Breakfast 08:00, Lunch 13:00, Dinner
      // 19:00) so the simulation's own synthetic DAILY_BASE candidates are all suppressed by
      // `hasRealLog` - the timeline is driven purely by these logged items, nothing assumed.
      breakfast: [{ name: 'Oats', carbs: 80, protein: 10, fat: 5, calories: 400, date: '08:00' }],
      lunch: [
        { name: 'Rice Bowl', carbs: 120, protein: 20, fat: 10, calories: 700, date: '13:00' }
      ],
      dinner: [{ name: 'Pasta', carbs: 150, protein: 20, fat: 15, calories: 900, date: '19:00' }],
      snacks: []
    }

    // A real, completed workout - always part of the simulation.
    const completedWorkout = {
      id: 'w-completed-1',
      date: new Date('2026-02-10T00:00:00.000Z'),
      title: 'Completed Ride',
      type: 'Ride',
      durationSec: 3600,
      intensity: 0.75
    }

    // Planned for the same day, but never actually completed - a "ghost" workout. CW-76's bug was
    // that `getDailyTimeline` simulated this as though it happened while `finalizeDay` did not.
    const ghostWorkout = {
      id: 'p-ghost-1',
      date: new Date('2026-02-10T00:00:00.000Z'),
      title: 'Planned Threshold Intervals',
      type: 'Ride',
      durationSec: 5400,
      workIntensity: 0.85,
      completed: false
    }

    const settings = {
      bmr: 1600,
      metabolicFloor: 0.6,
      fuelState1Min: 3
    }

    function mockNutritionByDate() {
      vi.mocked(nutritionRepository.getByDate).mockImplementation(
        async (_userId: string, d: Date) => {
          const key = d.toISOString().split('T')[0]
          if (key === PAST_DATE_KEY) return pastDayRecord as any
          if (key === PAST_DATE_YESTERDAY_KEY) {
            return { endingGlycogenPercentage: 65, endingFluidDeficit: 0 } as any
          }
          return null as any
        }
      )
    }

    beforeEach(() => {
      // The CW-72 block above spies on `metabolicService.getDailyTimeline` with a fixed stub
      // return value, and `vi.clearAllMocks()` (run by the file-level beforeEach) clears call
      // history but does not undo a `vi.spyOn(...).mockResolvedValue(...)`. Restore it here so
      // these tests exercise the real method regardless of suite run order.
      const dailyTimelineMock = metabolicService.getDailyTimeline as unknown as {
        mockRestore?: () => void
      }
      dailyTimelineMock.mockRestore?.()

      vi.mocked(getUserNutritionSettings).mockResolvedValue(settings as any)
      vi.mocked(prisma.user.findUnique).mockResolvedValue({
        weight: 70,
        weightSourceMode: 'MANUAL',
        ftp: 250
      } as any)
      // Use the real glycogen math for these tests rather than the module-level mocks, so parity
      // is proven against actual computed values, not a stand-in.
      vi.mocked(simulateEnergyDay).mockImplementation(realSimulateEnergyDay)
      vi.mocked(buildDayFuelingPlan).mockImplementation(realBuildDayFuelingPlan)
      vi.mocked(estimateDailyCarbTargetGrams).mockImplementation(realEstimateDailyCarbTargetGrams)
      vi.mocked(selectRelevantWorkouts).mockImplementation(realSelectRelevantWorkouts)
    })

    it('finalizeDay ending glycogen matches getDailyTimeline last point for identical inputs (no ghost workouts, fully logged)', async () => {
      mockNutritionByDate()
      vi.mocked(workoutRepository.getForUser).mockResolvedValue([completedWorkout] as any)
      vi.mocked(plannedWorkoutRepository.list).mockResolvedValue([] as any)

      await metabolicService.finalizeDay(userId, PAST_DATE)

      const updateCall = vi.mocked(nutritionRepository.update).mock.calls[0]
      expect(updateCall?.[0]).toBe(pastDayRecord.id)
      const finalizedEndingGlycogen = updateCall?.[1]?.endingGlycogenPercentage

      const timeline = await metabolicService.getDailyTimeline(
        userId,
        PAST_DATE,
        65,
        0,
        AFTER_PAST_DATE
      )
      const timelineLastPoint = timeline.points[timeline.points.length - 1]

      expect(finalizedEndingGlycogen).toBeDefined()
      expect(timelineLastPoint.level).toBe(finalizedEndingGlycogen)
    })

    it('excludes a planned-but-never-completed ("ghost") workout from a past day for both finalizeDay and getDailyTimeline, keeping them in agreement', async () => {
      mockNutritionByDate()
      vi.mocked(workoutRepository.getForUser).mockResolvedValue([completedWorkout] as any)
      vi.mocked(plannedWorkoutRepository.list).mockResolvedValue([ghostWorkout] as any)

      await metabolicService.finalizeDay(userId, PAST_DATE)
      const updateCall = vi.mocked(nutritionRepository.update).mock.calls[0]
      const finalizedEndingGlycogen = updateCall?.[1]?.endingGlycogenPercentage

      const timeline = await metabolicService.getDailyTimeline(
        userId,
        PAST_DATE,
        65,
        0,
        AFTER_PAST_DATE
      )
      const timelineLastPoint = timeline.points[timeline.points.length - 1]

      // The two agree.
      expect(timelineLastPoint.level).toBe(finalizedEndingGlycogen)
      // Prove the exclusion actually has teeth: simulating the same day with the ghost workout
      // merged in (the pre-fix behavior) produces a strictly lower ending glycogen, since the extra
      // 90 minute session drains additional glycogen that never really happened.
      const withGhostIncluded = realCalculateEnergyTimeline(
        pastDayRecord,
        [completedWorkout, ghostWorkout],
        { ...settings, weight: 70 },
        'UTC',
        undefined,
        { startingGlycogenPercentage: 65, startingFluidDeficit: 0, now: AFTER_PAST_DATE }
      )
      const withGhostIncludedLast = withGhostIncluded[withGhostIncluded.length - 1]

      expect(withGhostIncludedLast.level).toBeLessThan(finalizedEndingGlycogen as number)
    })

    it.each([
      ['[Supper] Pasta', '19:00', ['Evening snack']],
      ['[Supper] Pasta', '21:30', ['Evening snack']],
      ['Pasta', '19:00', ['Supper']]
    ])(
      'fills a custom slot with the meal the chat logged for it (%s at %s)',
      (name, date, assumed) => {
        const points = realCalculateEnergyTimeline(
          {
            date: PAST_DATE,
            carbsGoal: 400,
            snacks: [{ name, carbs: 90, date }]
          },
          [],
          {
            ...settings,
            weight: 70,
            mealPattern: [
              { name: 'Supper', time: '19:00' },
              { name: 'Evening snack', time: '20:30' }
            ]
          },
          'UTC',
          undefined,
          { startingGlycogenPercentage: 65, startingFluidDeficit: 0, now: AFTER_PAST_DATE }
        )
        const events = JSON.stringify(points)
        expect(['Supper', 'Evening snack'].filter((n) => events.includes(`Assumed ${n}`))).toEqual(
          assumed
        )
      }
    )

    it.each([
      ['a snack before dinner', { snacks: [{ name: 'Banana', carbs: 25, date: '17:30' }] }, true],
      ['a snack just before dinner', { snacks: [{ name: 'Bar', carbs: 25, date: '18:45' }] }, true],
      ['no dinner yet', {}, true],
      ['an early dinner', { dinner: [{ name: 'Pasta', carbs: 90, date: '16:00' }] }, false],
      ['a small dinner', { dinner: [{ name: 'Salad', carbs: 5, date: '18:15' }] }, false]
    ])("expects the rest of the evening in tomorrow's start (%s)", async (_, logged, eats) => {
      const today = new Date('2026-02-13T00:00:00.000Z')
      const evening = new Date('2026-02-13T19:10:00.000Z')
      vi.mocked(nutritionRepository.getByDate).mockResolvedValue({
        id: 'nutrition-today',
        date: today,
        carbsGoal: 400,
        breakfast: [{ name: 'Oats', carbs: 60, date: '08:00' }],
        lunch: [{ name: 'Rice', carbs: 80, date: '13:00' }],
        ...logged
      } as any)
      vi.mocked(workoutRepository.getForUser).mockResolvedValue([] as any)
      vi.mocked(plannedWorkoutRepository.list).mockResolvedValue([] as any)
      const state = vi
        .spyOn(metabolicService, 'getMetabolicStateForDate')
        .mockResolvedValue({ startingGlycogen: 25, startingFluid: 0 })

      const expected = await metabolicService.getExpectedStartingGlycogen(
        userId,
        new Date('2026-02-14T00:00:00.000Z'),
        evening
      )
      const { points } = await metabolicService.getDailyTimeline(userId, today, 25, 0, evening)
      state.mockRestore()

      const difference = expected - points.at(-1).level
      if (eats) expect(difference).toBeGreaterThan(8)
      else expect(difference).toBe(0)
    })

    it('keeps including planned-but-not-yet-completed workouts for getDailyTimeline on today/future days (unchanged behavior)', async () => {
      const TODAY = new Date('2026-02-13T00:00:00.000Z') // matches the mocked getUserLocalDate

      vi.mocked(nutritionRepository.getByDate).mockResolvedValue({
        id: 'nutrition-today',
        date: TODAY,
        carbsGoal: 400,
        breakfast: [{ name: 'Oats', carbs: 80, protein: 10, fat: 5, calories: 400, date: '08:00' }],
        lunch: [],
        dinner: [],
        snacks: []
      } as any)
      vi.mocked(workoutRepository.getForUser).mockResolvedValue([completedWorkout] as any)
      vi.mocked(plannedWorkoutRepository.list).mockResolvedValue([ghostWorkout] as any)

      await metabolicService.getDailyTimeline(
        userId,
        TODAY,
        65,
        0,
        new Date('2026-02-13T12:00:00.000Z')
      )

      // Today is not past, so getDailyTimeline still merges in planned-but-uncompleted workouts -
      // only the finalized-past-day behavior changed.
      expect(plannedWorkoutRepository.list).toHaveBeenCalled()
    })
  })
})

// CW-73: getWaveRange is the single computation path for every wave caller and costs ~97 timeline
// points plus per-day work for each day of the span, so it carries its own bounds rather than
// trusting callers to have validated. These assert the guard fires before any DB work happens.
describe('getWaveRange defensive range bounds (CW-73)', () => {
  const userId = 'user-123'

  beforeEach(() => {
    // An earlier suite in this file spies on getWaveRange without restoring it, and clearAllMocks
    // only resets calls - restore so these exercise the real implementation's guards.
    vi.restoreAllMocks()
    vi.clearAllMocks()
  })

  it('computes an inclusive day span', () => {
    expect(
      waveRangeSpanDays(new Date('2026-02-13T00:00:00Z'), new Date('2026-02-13T00:00:00Z'))
    ).toBe(1)
    expect(
      waveRangeSpanDays(new Date('2026-02-13T00:00:00Z'), new Date('2026-02-14T00:00:00Z'))
    ).toBe(2)
  })

  it('rejects a span wider than the hard limit before touching the database', async () => {
    const start = new Date('2026-01-01T00:00:00Z')
    const end = new Date(start.getTime() + (MAX_WAVE_RANGE_SPAN_DAYS + 1) * 24 * 60 * 60 * 1000)

    await expect(metabolicService.getWaveRange(userId, start, end)).rejects.toMatchObject({
      statusCode: 400
    })
    expect(prisma.user.findUnique).not.toHaveBeenCalled()
  })

  it('rejects an end date before the start date', async () => {
    await expect(
      metabolicService.getWaveRange(
        userId,
        new Date('2026-02-13T00:00:00Z'),
        new Date('2026-02-11T00:00:00Z')
      )
    ).rejects.toMatchObject({ statusCode: 400 })
    expect(prisma.user.findUnique).not.toHaveBeenCalled()
  })

  it('rejects invalid dates', async () => {
    await expect(
      metabolicService.getWaveRange(userId, new Date('nonsense'), new Date('2026-02-13T00:00:00Z'))
    ).rejects.toMatchObject({ statusCode: 400 })
    expect(prisma.user.findUnique).not.toHaveBeenCalled()
  })

  it('rejects a non-finite daysAhead in generateExtendedWave instead of building an Invalid Date', async () => {
    await expect(metabolicService.generateExtendedWave(userId, Number.NaN)).rejects.toMatchObject({
      statusCode: 400
    })
    await expect(metabolicService.generateExtendedWave(userId, -1)).rejects.toMatchObject({
      statusCode: 400
    })
  })
})

describe('fueling-plan local day boundaries (CW-886)', () => {
  const userId = 'user-123'
  const day = new Date('2026-02-15T00:00:00.000Z')
  // The big days up to three days later can move carbohydrate to this one
  const utcDays = { gte: day, lte: new Date('2026-02-18T23:59:59.999Z') }

  // [timezone, instant, description]
  const cases = [
    ['Europe/Budapest', '2026-02-14T23:30:00.000Z', '00:30 workout in a positive offset'],
    ['America/New_York', '2026-02-16T03:30:00.000Z', '22:30 workout in a negative offset']
  ] as const

  beforeEach(async () => {
    vi.clearAllMocks()
    const actual = await vi.importActual<typeof import('../../../../../server/utils/date')>(
      '../../../../../server/utils/date'
    )
    const dateModule = await import('../../../../../server/utils/date')
    for (const name of [
      'formatDateUTC',
      'getStartOfLocalDateUTC',
      'getEndOfLocalDateUTC',
      'getTimestampDateKey',
      'getUserLocalDate'
    ] as const) {
      vi.mocked(dateModule[name] as any).mockImplementation(actual[name])
    }

    vi.mocked(getUserNutritionSettings).mockResolvedValue({} as any)
    vi.mocked(bodyMetricResolver.resolveEffectiveWeight).mockResolvedValue({ value: 70 } as any)
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue(null as any)
    ;(nutritionRepository as any).getForUser = vi.fn().mockResolvedValue([])
    ;(prisma as any).plannedWorkout = { findMany: vi.fn().mockResolvedValue([]) }
    ;(prisma as any).workout = { findMany: vi.fn() }
    vi.spyOn(remediationService, 'getActiveFuelingOverride').mockResolvedValue(null as any)
    vi.spyOn(metabolicService, 'resolveDayMealSlots').mockReturnValue([])
    vi.spyOn(metabolicService, 'resolveDayWorkoutContexts').mockReturnValue([])
    vi.spyOn(metabolicService, 'buildFuelingPlanFromContexts').mockReturnValue({
      dailyTotals: {}
    } as any)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  // Behaves like the database: returns the workout only if it is inside the queried bounds.
  const storeWorkout = (instant: string) => {
    const workout = { id: 'w1', date: new Date(instant) }
    vi.mocked((prisma as any).workout.findMany).mockImplementation(async ({ where }: any) =>
      workout.date >= where.date.gte && workout.date <= where.date.lte ? [workout] : []
    )
    return workout
  }

  it.each(cases)('counts a %s %s on the local day', async (timezone, instant) => {
    const dateModule = await import('../../../../../server/utils/date')
    vi.mocked(dateModule.getUserTimezone).mockResolvedValue(timezone)
    const workout = storeWorkout(instant)

    await metabolicService.calculateFuelingPlanForDate(userId, day, { persist: false })

    expect(metabolicService.resolveDayWorkoutContexts).toHaveBeenCalledWith([workout], [], timezone)
    expect((prisma as any).plannedWorkout.findMany.mock.calls[0][0].where.date).toEqual(utcDays)
  })

  it.each(cases)('refreshes the local day of a %s %s', async (timezone, instant) => {
    const dateModule = await import('../../../../../server/utils/date')
    vi.mocked(dateModule.getUserTimezone).mockResolvedValue(timezone)
    const calculate = vi
      .spyOn(metabolicService, 'calculateFuelingPlanForDate')
      .mockResolvedValue({ success: true } as any)

    await metabolicService.refreshFuelingPlanForWorkout(userId, new Date(instant))

    expect(calculate).toHaveBeenCalledWith(userId, day, { persist: true })
  })

  it.each(cases)('batched: counts a %s %s on the local day', async (timezone, instant) => {
    const dateModule = await import('../../../../../server/utils/date')
    vi.mocked(dateModule.getUserTimezone).mockResolvedValue(timezone)
    const workout = storeWorkout(instant)

    await metabolicService.calculateFuelingPlansForRange(userId, day, day, { persist: false })

    expect(metabolicService.resolveDayWorkoutContexts).toHaveBeenCalledWith([workout], [], timezone)
    expect((prisma as any).plannedWorkout.findMany.mock.calls[0][0].where.date).toEqual(utcDays)
  })
})

describe('timeline local day boundaries (CW-1115)', () => {
  const day = new Date('2026-02-15T00:00:00.000Z')

  beforeEach(async () => {
    vi.clearAllMocks()
    const actual = await vi.importActual<typeof import('../../../../../server/utils/date')>(
      '../../../../../server/utils/date'
    )
    const dateModule = await import('../../../../../server/utils/date')
    for (const name of [
      'formatDateUTC',
      'getStartOfDayUTC',
      'getEndOfDayUTC',
      'getStartOfLocalDateUTC',
      'getEndOfLocalDateUTC'
    ] as const) {
      vi.mocked(dateModule[name] as any).mockImplementation(actual[name])
    }
    vi.mocked(plannedWorkoutRepository.list).mockResolvedValue([])
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([])
  })

  it.each([
    ['America/New_York', '2026-02-15T05:00:00.000Z', '2026-02-16T04:59:59.999Z'],
    ['Europe/Budapest', '2026-02-14T23:00:00.000Z', '2026-02-15T22:59:59.999Z']
  ])('reads completed workouts of the %s calendar day', async (timezone, start, end) => {
    const bounds = { startDate: new Date(start), endDate: new Date(end) }

    await metabolicService.getRelevantWorkouts('user-123', day, timezone)
    await metabolicService.getCompletedWorkoutsOnly('user-123', day, timezone)

    expect(vi.mocked(workoutRepository.getForUser).mock.calls.map(([, o]) => o)).toEqual([
      expect.objectContaining(bounds),
      expect.objectContaining(bounds)
    ])
  })
})

describe('planned workout queries (CW-1271)', () => {
  it('leave skipped sessions out, for one day and for a range', async () => {
    vi.mocked(prisma.plannedWorkout.findMany).mockClear().mockResolvedValue([])
    vi.mocked(prisma.workout.findMany).mockResolvedValue([])
    const day = new Date('2026-02-13T00:00:00Z')
    const build = vi
      .spyOn(metabolicService, 'buildFuelingPlanFromContexts')
      .mockReturnValue({} as any)

    await metabolicService.calculateFuelingPlanForDate('user-123', day, { persist: false })
    await metabolicService.calculateFuelingPlansForRange('user-123', day, day, { persist: false })

    const wheres = vi.mocked(prisma.plannedWorkout.findMany).mock.calls.map(([args]) => args!.where)
    expect(wheres).toHaveLength(2)
    for (const where of wheres) {
      expect(where!.completionStatus).toEqual({ not: 'SKIPPED' })
    }
    build.mockRestore()
  })
})

describe('getMealTargetContext window credit (CW-928)', () => {
  const at = (time: string) => `2026-02-13T${time}:00.000Z`
  const window = (type: string, start: string, end: string) => ({
    type,
    startTime: at(start),
    endTime: at(end),
    targetCarbs: 100
  })

  const progress = async (
    windows: ReturnType<typeof window>[],
    loggedAt: string,
    storedLoggedAt: string = at(loggedAt),
    meals: object[] = [],
    mealType = 'snacks'
  ) => {
    vi.spyOn(metabolicService, 'getMetabolicStateForDate').mockResolvedValue({
      startingGlycogen: 80,
      startingFluid: 0
    })
    vi.spyOn(metabolicService, 'getDailyTimeline').mockResolvedValue({
      points: [],
      dayNutrition: {
        carbs: 60,
        carbsGoal: 400,
        isManualLock: true,
        [mealType]: [{ id: 'food', carbs: 60, logged_at: storedLoggedAt }]
      },
      liveStatus: { percentage: 80 }
    } as any)
    vi.mocked(prisma.nutritionPlan.findFirst).mockResolvedValue({
      summaryJson: { windows },
      meals
    } as any)

    const context = await metabolicService.getMealTargetContext(
      'user-123',
      new Date(at('00:00')),
      new Date(at('07:00'))
    )
    return context.windowProgress
  }

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("reads Yazio's time without an offset as the athlete's local time (CW-1271)", async () => {
    const { getUserTimezone } = await import('../../../../../server/utils/date')
    vi.mocked(getUserTimezone).mockResolvedValueOnce('Europe/Budapest')

    // 10:30 in Budapest is 09:30 UTC
    const result = await progress(
      [window('PRE_WORKOUT', '09:00', '10:00'), window('POST_WORKOUT', '10:00', '11:00')],
      '10:30',
      '2026-02-13 10:30:00'
    )

    expect(result.map((w) => w.actualCarbs)).toEqual([60, 0])
  })

  it('credits an item in overlapping windows once, to the pre-workout one', async () => {
    const result = await progress(
      [
        window('PRE_WORKOUT', '07:00', '08:00'),
        window('INTRA_WORKOUT', '08:00', '09:00'),
        window('POST_WORKOUT', '09:00', '10:00'),
        window('PRE_WORKOUT', '09:00', '10:00'),
        window('INTRA_WORKOUT', '10:00', '11:00'),
        window('POST_WORKOUT', '11:00', '12:00')
      ],
      '09:30'
    )

    expect(result.map((w) => w.actualCarbs)).toEqual([0, 0, 0, 60, 0, 0])
  })

  it('credits food to the slot of its meal, unless it was eaten around a session', async () => {
    const slot = (slotName: string, start: string, end: string) => ({
      ...window('DAILY_BASE', start, end),
      slotName
    })
    const slots = [slot('Breakfast', '08:00', '09:00'), slot('Lunch', '13:00', '14:00')]
    const credited = async (windows: ReturnType<typeof window>[], meal: string, time: string) =>
      (await progress(windows, time, undefined, [], meal)).map((w) => w.actualCarbs)

    expect(await credited(slots, 'lunch', '08:30')).toEqual([0, 60])
    // No slot of its own: the one that was open
    expect(await credited(slots, 'dinner', '13:30')).toEqual([0, 60])
    expect(await credited(slots, 'snacks', '08:30')).toEqual([60, 0])
    expect(
      await credited([window('PRE_WORKOUT', '08:00', '09:00'), slots[1]!], 'lunch', '08:30')
    ).toEqual([60, 0])
  })

  it('counts an item on a shared boundary only in the later window', async () => {
    const result = await progress(
      [window('PRE_WORKOUT', '08:00', '09:00'), window('POST_WORKOUT', '09:00', '10:00')],
      '09:00'
    )

    expect(result.map((w) => w.actualCarbs)).toEqual([0, 60])
  })

  it('gives no carryover credit for an item already credited to a window', async () => {
    const result = await progress(
      [window('PRE_WORKOUT', '09:00', '10:00'), window('INTRA_WORKOUT', '10:00', '11:00')],
      '09:30'
    )

    expect(result[1]).toMatchObject({ actualCarbs: 0, carryoverCredit: 0, requiredCarbs: 100 })
  })

  it('still gives carryover credit for an item outside every window', async () => {
    const result = await progress([window('PRE_WORKOUT', '10:00', '11:00')], '09:30')

    expect(result[0]!.actualCarbs).toBe(0)
    expect(result[0]!.carryoverCredit).toBeGreaterThan(0)
  })

  it.each([
    ['PLANNED', false, { plannedCarbs: 90, unmetCarbs: 10, lockedMeal: expect.anything() }],
    ['DONE', false, { plannedCarbs: 0, unmetCarbs: 10, lockedMeal: null }],
    ['DONE', true, { plannedCarbs: 0, unmetCarbs: 40, lockedMeal: null }]
  ])('counts a %s meal (logged: %s) once', async (status, isLogged, expected) => {
    ;(prisma as any).userNutritionSettings = { findUnique: vi.fn().mockResolvedValue(null) }
    const meal = {
      id: 'm1',
      date: new Date(at('00:00')),
      windowType: 'PRE_WORKOUT#1',
      status,
      mealJson: { isLogged, totals: { carbs: 90 } }
    }

    const [progressed] = await progress(
      [window('PRE_WORKOUT', '08:00', '09:00')],
      // The logged food is inside the window only where the meal was logged
      isLogged ? '08:30' : '15:00',
      undefined,
      [meal]
    )

    expect(progressed).toMatchObject({ planMealId: 'm1', planMealStatus: status, ...expected })
  })

  it.each([
    ['PLANNED', { totals: { carbs: 90 } }, 100],
    ['DONE', { totals: { carbs: 60 } }, 40],
    ['PLANNED', { totals: { carbs: 40 }, eatenBefore: { carbs: 60 } }, 40]
  ])('leaves open what a new meal has to cover (%s %o)', async (status, mealJson, openCarbs) => {
    ;(prisma as any).userNutritionSettings = { findUnique: vi.fn().mockResolvedValue(null) }
    const meal = {
      id: 'm1',
      date: new Date(at('00:00')),
      windowType: 'PRE_WORKOUT#1',
      status,
      mealJson
    }

    const [progressed] = await progress(
      [window('PRE_WORKOUT', '08:00', '09:00')],
      '15:00',
      undefined,
      [meal]
    )

    expect(progressed).toMatchObject({ openCarbs })
  })

  it('counts a ticked off meal whose food was imported once (CW-1495)', async () => {
    ;(prisma as any).userNutritionSettings = { findUnique: vi.fn().mockResolvedValue(null) }
    const meal = {
      id: 'm1',
      date: new Date(at('00:00')),
      windowType: 'PRE_WORKOUT#1',
      status: 'DONE',
      mealJson: { totals: { carbs: 90 } }
    }

    const [progressed] = await progress(
      [window('PRE_WORKOUT', '08:00', '09:00')],
      '08:30',
      undefined,
      [meal]
    )

    // 60 of its 90 g are logged: the other 30 g leave 10 g of the 100 g open
    expect(progressed).toMatchObject({ actualCarbs: 60, unmetCarbs: 10 })
  })
})

describe('getMealTargetContext around midnight', () => {
  afterEach(() => vi.restoreAllMocks())

  const rideWindow = {
    type: 'INTRA_WORKOUT',
    windowKey: 'INTRA_WORKOUT#1',
    startTime: '2026-02-13T21:00:00.000Z',
    endTime: '2026-02-14T02:00:00.000Z',
    targetCarbs: 300
  }
  const row = (carbs: number, loggedAt: string, windows: any[] = []) => ({
    carbs,
    snacks: [{ id: loggedAt, carbs, logged_at: loggedAt }],
    fuelingPlan: { windows }
  })
  const contextOf = async (
    day: string,
    windows: any[],
    own: any,
    other: any,
    meals: any[] = []
  ) => {
    vi.mocked(getUserTimezone).mockResolvedValue('UTC')
    ;(prisma as any).userNutritionSettings = { findUnique: vi.fn().mockResolvedValue(null) }
    vi.spyOn(metabolicService, 'getMetabolicStateForDate').mockResolvedValue({
      startingGlycogen: 80,
      startingFluid: 0
    })
    vi.spyOn(metabolicService, 'getDailyTimeline').mockResolvedValue({
      points: [],
      dayNutrition: { carbsGoal: 600, isManualLock: true, ...own },
      liveStatus: { percentage: 80 }
    } as any)
    vi.mocked(nutritionRepository.getByDate).mockImplementation((async (_: string, date: Date) =>
      date.toISOString().startsWith(other.day) ? other.row : null) as any)
    vi.mocked(prisma.nutritionPlan.findFirst).mockResolvedValue({
      summaryJson: { windows },
      meals
    } as any)
    return metabolicService.getMealTargetContext(
      'user-123',
      new Date(`${day}T00:00:00Z`),
      new Date('2026-02-14T00:45:00Z')
    )
  }

  it('credits a drink after midnight to the ride of the evening before', async () => {
    const meal = {
      id: 'm1',
      date: new Date('2026-02-13T00:00:00Z'),
      windowType: 'INTRA_WORKOUT#1',
      status: 'PLANNED',
      mealJson: { totals: { carbs: 300 } }
    }
    const { windowProgress } = await contextOf(
      '2026-02-13',
      [rideWindow],
      row(20, '2026-02-13T22:00:00Z'),
      { day: '2026-02-14', row: row(30, '2026-02-14T00:30:00Z') },
      [meal]
    )
    // What was eaten of the planned meal is not planned any more
    expect(windowProgress[0]).toMatchObject({ actualCarbs: 50, plannedCarbs: 250, unmetCarbs: 0 })
  })

  it('does not credit that drink to a window of the new day as well', async () => {
    const slot = {
      type: 'DAILY_BASE',
      slotName: 'Late',
      startTime: '2026-02-14T00:00:00.000Z',
      endTime: '2026-02-14T02:00:00.000Z',
      targetCarbs: 50
    }
    const { windowProgress } = await contextOf(
      '2026-02-14',
      [slot],
      row(30, '2026-02-14T00:30:00Z'),
      { day: '2026-02-13', row: { snacks: [], fuelingPlan: { windows: [rideWindow] } } }
    )
    expect(windowProgress[0]!.actualCarbs).toBe(0)
  })
})

describe('the next window of the live feed', () => {
  const day = '2026-02-15'
  const nextDay = '2026-02-16'
  const window = (type: string, start: string, end: string, fields = {}) => ({
    type,
    windowKey: `${type}#1`,
    startTime: `${start}:00.000Z`,
    endTime: `${end}:00.000Z`,
    targetCarbs: 60,
    ...fields
  })
  const slot = (name: string, start: string, end: string) =>
    window('DAILY_BASE', `${day}T${start}`, `${day}T${end}`, {
      windowKey: `DAILY_BASE:${name.toLowerCase()}`,
      slotName: name
    })
  const meal = (windowType: string, status: string, date = day) => ({
    id: 'm1',
    date: new Date(`${date}T00:00:00Z`),
    windowType,
    status,
    mealJson: { title: 'Rice', totals: { carbs: 60 } }
  })

  const nextWindow = async (options: {
    now: string
    windows: any[]
    meals?: any[]
    own?: any
    rows?: Record<string, any>
  }) => {
    const actual = await vi.importActual<typeof import('../../../../../server/utils/date')>(
      '../../../../../server/utils/date'
    )
    const dateModule = await import('../../../../../server/utils/date')
    vi.mocked(dateModule.getUserTimezone).mockResolvedValue('UTC')
    for (const name of ['formatDateUTC', 'getTimestampDateKey', 'getEndOfLocalDateUTC'] as const) {
      vi.mocked(dateModule[name] as any).mockImplementation(actual[name])
    }
    ;(prisma as any).userNutritionSettings = { findUnique: vi.fn().mockResolvedValue(null) }
    vi.spyOn(metabolicService, 'getMetabolicStateForDate').mockResolvedValue({
      startingGlycogen: 80,
      startingFluid: 0
    })
    vi.spyOn(metabolicService, 'getDailyTimeline').mockResolvedValue({
      points: [],
      dayNutrition: { carbs: 0, carbsGoal: 400, isManualLock: true, ...options.own },
      liveStatus: { percentage: 80 }
    } as any)
    vi.mocked(nutritionRepository.getByDate).mockImplementation(
      (async (_: string, date: Date) =>
        options.rows?.[date.toISOString().slice(0, 10)] ?? null) as any
    )
    vi.mocked(prisma.nutritionPlan.findFirst).mockResolvedValue({
      summaryJson: { windows: options.windows },
      meals: options.meals ?? []
    } as any)
    return (
      await metabolicService.getMealTargetContext(
        'user-123',
        new Date(`${options.now.slice(0, 10)}T00:00:00Z`),
        new Date(`${options.now}:00Z`)
      )
    ).nextFuelingWindow
  }

  afterEach(() => vi.restoreAllMocks())

  it('is not one that the athlete skipped', async () => {
    const next = await nextWindow({
      now: `${day}T12:15`,
      windows: [slot('Lunch', '12:00', '13:00'), slot('Dinner', '18:00', '19:00')],
      meals: [meal('DAILY_BASE:lunch', 'SKIPPED')]
    })
    expect(next).toMatchObject({ windowKey: 'DAILY_BASE:dinner' })
  })

  const beforeRide = window('PRE_WORKOUT', `${day}T22:30`, `${nextDay}T00:30`, {
    plannedWorkoutIds: ['night']
  })

  it('is the meal before a ride soon after midnight', async () => {
    const next = await nextWindow({
      now: `${day}T23:30`,
      windows: [slot('Dinner', '18:00', '19:00')],
      // The goal of today is reached, but this meal is planned with tomorrow
      own: {
        carbs: 420,
        snacks: [{ id: 'gel', carbs: 20, logged_at: `${day}T23:00:00Z` }]
      },
      rows: { [nextDay]: { fuelingPlan: { windows: [beforeRide] } } },
      meals: [meal('PRE_WORKOUT#1', 'PLANNED', nextDay)]
    })
    expect(next).toMatchObject({
      windowKey: 'PRE_WORKOUT#1',
      planDate: nextDay,
      planMealId: 'm1',
      plannedCarbs: 40,
      plannedWorkoutIds: ['night']
    })
  })

  it('is found also when the next day has no stored plan', async () => {
    const calculate = vi
      .spyOn(metabolicService, 'calculateFuelingPlanForDate')
      .mockResolvedValue({ plan: { windows: [beforeRide] } } as any)
    const options = { windows: [slot('Dinner', '18:00', '19:00')] }

    expect(await nextWindow({ now: `${day}T12:00`, ...options })).toMatchObject({
      windowKey: 'DAILY_BASE:dinner'
    })
    expect(calculate).not.toHaveBeenCalled()

    expect(await nextWindow({ now: `${day}T23:30`, ...options })).toMatchObject({
      windowKey: 'PRE_WORKOUT#1',
      planDate: nextDay,
      requiredCarbs: 60
    })
  })

  it('is the meal after a late ride until it is over', async () => {
    const options = {
      windows: [window('PRE_WORKOUT', `${nextDay}T07:00`, `${nextDay}T08:00`, { targetCarbs: 50 })],
      rows: {
        [day]: {
          fuelingPlan: { windows: [window('POST_WORKOUT', `${day}T23:45`, `${nextDay}T00:45`)] }
        }
      }
    }
    expect(await nextWindow({ now: `${nextDay}T00:15`, ...options })).toMatchObject({
      type: 'POST_WORKOUT',
      planDate: day
    })
    expect(await nextWindow({ now: `${nextDay}T01:00`, ...options })).toMatchObject({
      type: 'PRE_WORKOUT'
    })
  })
})

describe('saved meals on recalculated days (CW-1277)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('marks them on the new windows before saving, for one day and for a range', async () => {
    const meal = { id: 'm1', windowType: 'PRE_WORKOUT#1', status: 'PLANNED', mealJson: { a: 1 } }
    vi.mocked(prisma.nutritionPlan.findFirst).mockResolvedValue({ meals: [meal] } as any)
    vi.mocked(prisma.nutritionPlan.findMany).mockResolvedValue([{ meals: [meal] }] as any)
    vi.mocked(prisma.athleteJourneyEvent.findMany).mockResolvedValue([] as any)
    ;(prisma as any).plannedWorkout = { findMany: vi.fn().mockResolvedValue([]) }
    ;(prisma as any).workout = { findMany: vi.fn().mockResolvedValue([]) }
    ;(nutritionRepository as any).getForUser = vi.fn().mockResolvedValue([])
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue(null as any)
    vi.mocked(nutritionRepository.saveWithVersionCheck).mockClear()
    lock.take.mockClear()
    lock.release.mockClear()
    vi.mocked(getUserNutritionSettings).mockResolvedValue({} as any)
    vi.spyOn(remediationService, 'getActiveFuelingOverride').mockResolvedValue(null as any)
    vi.spyOn(metabolicService, 'resolveDayMealSlots').mockReturnValue([])
    vi.spyOn(metabolicService, 'resolveDayWorkoutContexts').mockReturnValue([])
    vi.spyOn(metabolicService, 'buildFuelingPlanFromContexts').mockImplementation(
      () =>
        ({
          windows: [{ type: 'PRE_WORKOUT', windowKey: 'PRE_WORKOUT#1' }],
          dailyTotals: {}
        }) as any
    )

    const day = new Date('2026-02-13T00:00:00Z')
    await metabolicService.calculateFuelingPlanForDate('user-123', day, { persist: true })
    await metabolicService.calculateFuelingPlansForRange('user-123', day, day, { persist: true })

    const saved = vi
      .mocked(nutritionRepository.saveWithVersionCheck)
      .mock.calls.map((call) => (call[3] as any).fuelingPlan.windows[0])
    expect(saved).toHaveLength(2)
    for (const window of saved) {
      expect(window).toMatchObject({ isLocked: true, lockedMealId: 'm1', lockedMeal: { a: 1 } })
    }

    // Each held the lock from its first read of the calendar until its plan was stored
    const reads = vi.mocked(prisma.plannedWorkout.findMany).mock.invocationCallOrder
    const writes = vi.mocked(nutritionRepository.saveWithVersionCheck).mock.invocationCallOrder
    const locks = lock.take.mock.invocationCallOrder
    const releases = lock.release.mock.invocationCallOrder
    expect(lock.take.mock.calls.map(([key]) => key)).toEqual(Array(2).fill('fueling-plan:user-123'))
    for (const index of [0, 1]) {
      expect(locks[index]).toBeLessThan(reads[index]!)
      expect(releases[index]).toBeGreaterThan(writes[index]!)
    }

    // An answer that is not stored waits for nobody
    await metabolicService.calculateFuelingPlanForDate('user-123', day, { persist: false })
    expect(lock.take).toHaveBeenCalledTimes(2)

    // Without the lock the plan is stored all the same
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    lock.take.mockRejectedValueOnce(new Error('busy'))
    await metabolicService.calculateFuelingPlanForDate('user-123', day, { persist: true })
    expect(nutritionRepository.saveWithVersionCheck).toHaveBeenCalledTimes(3)
  })

  it('getDailyTimeline explains a day that is over at its last point', async () => {
    const points = [30, 40, 50].map((level, i) => ({
      level,
      timestamp: Date.parse('2026-02-13T23:30:00.000Z') + i * 15 * 60000
    }))
    const explain = vi.fn().mockReturnValue({ depletion: [] })
    vi.mocked(prisma.athleteJourneyEvent.findMany).mockResolvedValue([] as any)
    vi.spyOn(metabolicService, 'simulateDayCore').mockResolvedValue({ points, explain } as any)

    const { liveStatus } = await metabolicService.getDailyTimeline(
      'user-123',
      new Date('2026-02-13T00:00:00.000Z'),
      80,
      0,
      new Date('2026-02-13T23:59:59.999Z'),
      null
    )

    expect(liveStatus).toMatchObject({ percentage: 50, breakdown: { depletion: [] } })
    expect(explain).toHaveBeenCalledWith(2)
  })
})
