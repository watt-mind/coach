import { describe, expect, it, vi } from 'vitest'
import {
  adjustFuelingPostWorkoutTask,
  buildBoostedRecoveryWindow,
  calculatePlannedEnergyKj,
  findRecoveryWindowIndex,
  getWorkKj
} from '../../../trigger/adjust-fueling-post-workout'
import type {
  SerializedFuelingPlan,
  SerializedFuelingWindow
} from '../../../server/utils/nutrition-domain'

const day = vi.hoisted(() => ({ current: null as any }))
const athlete = vi.hoisted(() => ({
  user: { ftp: 200 } as any,
  workout: { type: undefined as string | undefined, kilojoules: 500, intensity: 0.5 }
}))

vi.mock('@trigger.dev/sdk/v3', () => ({ task: (config: any) => config }))
vi.mock('../../../server/utils/db', () => ({
  prisma: { user: { findUnique: async () => athlete.user } }
}))
vi.mock('../../../server/utils/date', () => ({
  getUserTimezone: async () => 'UTC',
  getUserLocalDate: (_: string, date: Date) => date
}))
vi.mock('../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: {
    getById: async () => ({
      date: new Date('2026-07-22T06:00:00Z'),
      durationSec: 3600,
      kilojoules: athlete.workout.kilojoules,
      plannedWorkout: {
        id: 'am',
        type: athlete.workout.type,
        workIntensity: athlete.workout.intensity,
        durationSec: 3600
      }
    })
  }
}))
vi.mock('../../../server/utils/repositories/nutritionRepository', () => ({
  CONCURRENT_UPDATE_CONFLICT: Symbol('conflict'),
  nutritionRepository: {
    getByDate: async () => structuredClone(day.current),
    updateWithVersionCheck: async (_id: string, _at: Date, data: any) => {
      day.current = { ...day.current, ...data }
      return day.current
    }
  }
}))

function planWith(windows: any[]): SerializedFuelingPlan {
  return { windows, dailyTotals: {} as any, notes: [] } as any
}

const MORNING_POST = {
  type: 'POST_WORKOUT',
  windowKey: 'POST_WORKOUT#1',
  startTime: '2026-07-22T08:00:00.000Z',
  endTime: '2026-07-22T09:00:00.000Z',
  plannedWorkoutId: 'am',
  plannedWorkoutIds: ['am'],
  targetCarbs: 40,
  targetProtein: 20
}

const EVENING_POST = {
  type: 'POST_WORKOUT',
  windowKey: 'POST_WORKOUT#2',
  startTime: '2026-07-22T19:00:00.000Z',
  endTime: '2026-07-22T20:00:00.000Z',
  plannedWorkoutId: 'pm',
  plannedWorkoutIds: ['pm'],
  targetCarbs: 60,
  targetProtein: 30
}

describe('findRecoveryWindowIndex', () => {
  it('returns -1 when the day has no recovery window', () => {
    const plan = planWith([{ type: 'DAILY_BASE', startTime: '2026-07-22T12:00:00.000Z' }])
    expect(findRecoveryWindowIndex(plan, { workoutId: 'w', endedAt: new Date() })).toBe(-1)
  })

  it('uses the only recovery window when there is just one', () => {
    const plan = planWith([{ type: 'PRE_WORKOUT' }, MORNING_POST])
    expect(findRecoveryWindowIndex(plan, { workoutId: 'unknown', endedAt: new Date() })).toBe(1)
  })

  it('boosts the window belonging to the session that was completed', () => {
    const plan = planWith([MORNING_POST, EVENING_POST])

    // Finishing the evening session must not boost the morning recovery meal.
    expect(
      findRecoveryWindowIndex(plan, {
        workoutId: 'completed-pm',
        plannedWorkoutId: 'pm',
        endedAt: new Date('2026-07-22T19:00:00.000Z')
      })
    ).toBe(1)

    expect(
      findRecoveryWindowIndex(plan, {
        workoutId: 'completed-am',
        plannedWorkoutId: 'am',
        endedAt: new Date('2026-07-22T08:00:00.000Z')
      })
    ).toBe(0)
  })

  it('matches on the completed workout id when the plan was built from it', () => {
    const plan = planWith([
      MORNING_POST,
      { ...EVENING_POST, plannedWorkoutId: 'completed-pm', plannedWorkoutIds: ['completed-pm'] }
    ])

    expect(
      findRecoveryWindowIndex(plan, {
        workoutId: 'completed-pm',
        plannedWorkoutId: null,
        endedAt: new Date('2026-07-22T19:00:00.000Z')
      })
    ).toBe(1)
  })

  it('falls back to the nearest window when the plan carries no session ids', () => {
    const plan = planWith([
      { ...MORNING_POST, plannedWorkoutId: undefined, plannedWorkoutIds: undefined },
      { ...EVENING_POST, plannedWorkoutId: undefined, plannedWorkoutIds: undefined }
    ])

    expect(
      findRecoveryWindowIndex(plan, {
        workoutId: 'unknown',
        endedAt: new Date('2026-07-22T18:45:00.000Z')
      })
    ).toBe(1)
  })
})

describe('getWorkKj', () => {
  it('derives the work from power when kilojoules is missing', () => {
    expect(getWorkKj({ kilojoules: 900, averageWatts: 200, durationSec: 3600 })).toBe(900)
    expect(getWorkKj({ kilojoules: null, averageWatts: 200, durationSec: 3600 })).toBe(720)
    expect(getWorkKj({ kilojoules: null, durationSec: 3600 })).toBeNull()
  })
})

describe('calculatePlannedEnergyKj', () => {
  it('uses the FTP-based formula (watts * IF * seconds / 1000), not duration * IF * 60', () => {
    // A 1-hour endurance ride at FTP 200W and IF 0.65 should cost ~468 kJ, not ~172,800 kJ
    // (the bug produced by the old `durationSec * workIntensity * 60` formula).
    const durationSec = 60 * 60
    const plannedKj = calculatePlannedEnergyKj(200, 0.65, durationSec)

    expect(plannedKj).toBeCloseTo(468, 5)
    expect(plannedKj).toBeLessThan(1000)
  })

  it('scales linearly with FTP, intensity factor, and duration', () => {
    expect(calculatePlannedEnergyKj(250, 1, 1000)).toBeCloseTo(250, 5)
    expect(calculatePlannedEnergyKj(250, 0.5, 1000)).toBeCloseTo(125, 5)
    expect(calculatePlannedEnergyKj(0, 0.65, 3600)).toBe(0)
  })

  it('makes a real hard-effort delta satisfy the 10% "harder than planned" threshold', () => {
    // A rider with FTP 250 doing a planned 90-minute endurance ride (IF 0.65) plans for ~877 kJ.
    // If the actual ride cost 1050 kJ (a genuinely harder effort), the boost should now fire —
    // under the old formula (durationSec * workIntensity * 60) plannedKj would have been ~210,600,
    // making this threshold impossible to clear for any real ride.
    const plannedKj = calculatePlannedEnergyKj(250, 0.65, 90 * 60)
    const actualKj = 1050

    expect(actualKj).toBeGreaterThan(plannedKj * 1.1)
  })
})

describe('buildBoostedRecoveryWindow', () => {
  const baseWindow: SerializedFuelingWindow = {
    type: 'POST_WORKOUT',
    startTime: '2026-07-22T08:00:00.000Z',
    endTime: '2026-07-22T09:00:00.000Z',
    targetCarbs: 40,
    targetProtein: 20,
    targetFat: 10,
    targetFluid: 500,
    targetSodium: 300,
    description: 'Recovery shake with fruit.',
    status: 'PENDING'
  }

  it('increases carb and protein targets by the boost amounts', () => {
    const boosted = buildBoostedRecoveryWindow(baseWindow)

    expect(boosted.targetCarbs).toBe(70)
    expect(boosted.targetProtein).toBe(30)
    expect(boosted.status).toBe('PENDING')
  })

  it('appends the boost note to the always-present description field', () => {
    const boosted = buildBoostedRecoveryWindow(baseWindow)

    expect(boosted.description).toContain('Recovery shake with fruit.')
    expect(boosted.description).toContain('Boosted by +30g carbs')
    expect(boosted.description).not.toContain('undefined')
  })

  it('sets a complete advice sentence rather than concatenating onto an undefined value', () => {
    // The original bug did `${currentWindow.advice} (Boosted ...)` where `advice` was undefined
    // for freshly generated windows (only `description` is populated by the plan generator),
    // producing the literal string "undefined (Boosted ...)".
    expect(baseWindow.advice).toBeUndefined()

    const boosted = buildBoostedRecoveryWindow(baseWindow)

    expect(boosted.advice).toBeDefined()
    expect(boosted.advice).not.toContain('undefined')
    expect(boosted.advice).toContain('Boosted by +30g carbs / +10g protein')
  })

  it('still produces real, non-undefined text when the window already has advice set', () => {
    const windowWithAdvice: SerializedFuelingWindow = {
      ...baseWindow,
      advice: 'Balanced recovery meal to maintain base energy.'
    }

    const boosted = buildBoostedRecoveryWindow(windowWithAdvice)

    expect(boosted.advice).not.toContain('undefined')
    expect(boosted.advice).toContain('Boosted by +30g carbs')
  })
})

describe('adjust-fueling-post-workout for a workout processed again', () => {
  it('boosts its recovery once', async () => {
    day.current = {
      id: 'n1',
      fuelingPlan: {
        windows: [{ ...MORNING_POST, targetKcal: 240 }],
        dailyTotals: { carbs: 300, protein: 100, calories: 2000 }
      }
    }
    const run = (adjustFuelingPostWorkoutTask as any).run

    await run({ workoutId: 'w1', userId: 'u1' })
    await run({ workoutId: 'w1', userId: 'u1' })

    expect(day.current).toMatchObject({ carbsGoal: 330, proteinGoal: 110, caloriesGoal: 2160 })
    expect(day.current.fuelingPlan.windows[0]).toMatchObject({ targetCarbs: 70, targetKcal: 400 })
  })
})

describe('recovery boost of an indoor ride (CW-1501)', () => {
  it('compares the recording with the energy that the indoor FTP planned', async () => {
    athlete.user = {
      ftp: 250,
      sportSettings: [{ types: ['Ride', 'VirtualRide'], ftp: 250, indoorFtp: 200 }]
    }
    athlete.workout = { type: 'VirtualRide', kilojoules: 700, intensity: 0.8 }
    day.current = {
      id: 'day-1',
      updatedAt: new Date(),
      fuelingPlan: {
        windows: [{ ...MORNING_POST }],
        dailyTotals: { calories: 2000, carbs: 250, protein: 120, fat: 60 }
      }
    }

    await (adjustFuelingPostWorkoutTask as any).run({ workoutId: 'w-indoor', userId: 'u1' })

    expect(day.current.carbsGoal).toBe(280)
  })
})
