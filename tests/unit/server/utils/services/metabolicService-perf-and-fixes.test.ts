import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { metabolicService } from '../../../../../server/utils/services/metabolicService'
import { prisma } from '../../../../../server/utils/db'
import { nutritionRepository } from '../../../../../server/utils/repositories/nutritionRepository'
import { workoutRepository } from '../../../../../server/utils/repositories/workoutRepository'
import { plannedWorkoutRepository } from '../../../../../server/utils/repositories/plannedWorkoutRepository'
import { getUserNutritionSettings } from '../../../../../server/utils/nutrition/settings'
import { bodyMetricResolver } from '../../../../../server/utils/services/bodyMetricResolver'
import {
  buildDayFuelingPlan,
  classifyGlycogenPercentage,
  hasLoggedNutritionData,
  normalizeIntensity
} from '../../../../../server/utils/nutrition-domain'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: {
      findUnique: vi.fn()
    },
    athleteJourneyEvent: {
      findMany: vi.fn()
    },
    nutritionPlan: {
      findFirst: vi.fn(),
      findMany: vi.fn()
    },
    plannedWorkout: {
      findMany: vi.fn()
    },
    workout: {
      findMany: vi.fn()
    }
  }
}))

vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: {
    getByDate: vi.fn(),
    getForUser: vi.fn(),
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

vi.mock('../../../../../server/utils/nutrition/settings', () => ({
  getUserNutritionSettings: vi.fn()
}))

vi.mock('../../../../../server/utils/services/bodyMetricResolver', () => ({
  bodyMetricResolver: {
    resolveEffectiveWeight: vi.fn()
  }
}))

const baseSettings = {
  bmr: 1600,
  activityLevel: 'ACTIVE',
  baseCaloriesMode: 'AUTO',
  targetAdjustmentPercent: 0,
  currentCarbMax: 90,
  sodiumTarget: 750,
  preWorkoutWindow: 90,
  postWorkoutWindow: 60,
  fuelingSensitivity: 1.0,
  carbScalingFactor: 1.0,
  fuelState1Trigger: 0.7,
  fuelState1Min: 3,
  fuelState1Max: 5,
  fuelState2Trigger: 0.85,
  fuelState2Min: 5,
  fuelState2Max: 7,
  fuelState3Min: 7,
  fuelState3Max: 10,
  baseProteinPerKg: 1.6,
  baseFatPerKg: 1.0,
  metabolicFloor: 0.6,
  mealPattern: [
    { name: 'Breakfast', time: '08:00' },
    { name: 'Lunch', time: '13:00' },
    { name: 'Dinner', time: '19:00' }
  ],
  dietaryProfile: [],
  foodAllergies: [],
  foodIntolerances: [],
  lifestyleExclusions: []
}

describe('metabolicService fixes and batching parity', () => {
  const userId = 'user-metabolic-fixes'

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-02-15T12:00:00.000Z') })
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      timezone: 'UTC',
      weight: 70,
      weightSourceMode: 'MANUAL',
      ftp: 250,
      dashboardSettings: null
    } as any)
    vi.mocked(getUserNutritionSettings).mockResolvedValue(baseSettings as any)
    vi.mocked(bodyMetricResolver.resolveEffectiveWeight).mockResolvedValue({
      value: 70,
      source: 'MANUAL'
    } as any)
    vi.mocked(prisma.athleteJourneyEvent.findMany).mockResolvedValue([] as any)
    vi.mocked(prisma.nutritionPlan.findFirst).mockResolvedValue(null as any)
    vi.mocked(prisma.nutritionPlan.findMany).mockResolvedValue([] as any)
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([] as any)
    vi.mocked(prisma.workout.findMany).mockResolvedValue([] as any)
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue([] as any)
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue(null as any)
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([] as any)
    vi.mocked(plannedWorkoutRepository.list).mockResolvedValue([] as any)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('5a: omits Caffeine supplement when athlete excludes caffeine in lifestyleExclusions or foodIntolerances', () => {
    const workout = {
      id: 'w-intense',
      title: 'VO2 Intervals',
      durationSec: 5400,
      durationHours: 1.5,
      intensity: 0.92,
      type: 'Ride',
      startTime: new Date('2026-02-15T10:00:00.000Z'),
      date: new Date('2026-02-15T10:00:00.000Z')
    }

    const defaultProfile = metabolicService.buildFuelingProfile(baseSettings, 70, 250)
    const defaultPlan = buildDayFuelingPlan(defaultProfile, [workout], {
      date: new Date('2026-02-15T00:00:00.000Z')
    })
    const defaultIntra = defaultPlan.windows.find((w) => w.type === 'INTRA_WORKOUT')
    expect(defaultIntra?.supplements).toContain('Caffeine (3-6mg/kg)')

    const noCaffeineProfile = metabolicService.buildFuelingProfile(
      { ...baseSettings, lifestyleExclusions: ['NO_CAFFEINE'] },
      70,
      250
    )
    const noCaffeinePlan = buildDayFuelingPlan(noCaffeineProfile, [workout], {
      date: new Date('2026-02-15T00:00:00.000Z')
    })
    const noCaffeineIntra = noCaffeinePlan.windows.find((w) => w.type === 'INTRA_WORKOUT')
    expect(noCaffeineIntra?.supplements).not.toContain('Caffeine (3-6mg/kg)')

    const intolerantProfile = metabolicService.buildFuelingProfile(
      { ...baseSettings, foodIntolerances: ['caffeine'] },
      70,
      250
    )
    const intolerantPlan = buildDayFuelingPlan(intolerantProfile, [workout], {
      date: new Date('2026-02-15T00:00:00.000Z')
    })
    const intolerantIntra = intolerantPlan.windows.find((w) => w.type === 'INTRA_WORKOUT')
    expect(intolerantIntra?.supplements).not.toContain('Caffeine (3-6mg/kg)')
  })

  it('5b: getDailyTimeline aligns liveStatus state and advice with the active timeline percentage', async () => {
    // Starting low (25%) with a morning workout and no logged intake puts the active point <= 35%
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([
      {
        id: 'w-morning',
        title: 'Threshold Ride',
        date: new Date('2026-02-15T07:00:00.000Z'),
        durationSec: 5400,
        intensity: 0.9,
        type: 'Ride',
        source: 'strava',
        calories: 1400
      }
    ] as any)

    const result = await metabolicService.getDailyTimeline(
      userId,
      new Date('2026-02-15T00:00:00.000Z'),
      30,
      0,
      new Date('2026-02-15T10:00:00.000Z')
    )

    const expected = classifyGlycogenPercentage(result.liveStatus.percentage)
    expect(result.liveStatus.state).toBe(expected.state)
    expect(result.liveStatus.advice).toBe(expected.advice)
    expect(classifyGlycogenPercentage(80)).toMatchObject({ state: 1 })
    expect(classifyGlycogenPercentage(50)).toMatchObject({ state: 2 })
    expect(classifyGlycogenPercentage(25)).toMatchObject({ state: 3 })
  })

  it('5c: preserves avgTemp from completed workouts so fluid targets respond to heat instead of defaulting to 20C', () => {
    const hotCompleted = {
      id: 'w-hot',
      title: 'Hot Endurance Ride',
      durationSec: 7200,
      type: 'Ride',
      source: 'garmin',
      date: new Date('2026-02-15T10:00:00.000Z'),
      intensity: 0.75,
      avgTemp: 32
    }
    const coolCompleted = { ...hotCompleted, id: 'w-cool', avgTemp: 12 }

    const hotContexts = metabolicService.resolveDayWorkoutContexts([hotCompleted], [], 'UTC')
    const coolContexts = metabolicService.resolveDayWorkoutContexts([coolCompleted], [], 'UTC')
    expect(hotContexts[0].avgTemp).toBe(32)
    expect(coolContexts[0].avgTemp).toBe(12)

    const profile = metabolicService.buildFuelingProfile(baseSettings, 70, 250)
    const hotPlan = buildDayFuelingPlan(profile, hotContexts, {
      date: new Date('2026-02-15T00:00:00.000Z')
    })
    const coolPlan = buildDayFuelingPlan(profile, coolContexts, {
      date: new Date('2026-02-15T00:00:00.000Z')
    })

    const hotIntra = hotPlan.windows.find((w) => w.type === 'INTRA_WORKOUT')
    const coolIntra = coolPlan.windows.find((w) => w.type === 'INTRA_WORKOUT')
    expect(hotIntra!.targetFluid).toBeGreaterThan(coolIntra!.targetFluid)
    expect(hotPlan.dailyTotals.fluid).toBeGreaterThan(coolPlan.dailyTotals.fluid)
  })

  it('recognizes an impossible imported intensity by the load next to it (CW-1565)', () => {
    const run = {
      id: 'w-short',
      type: 'Run',
      durationSec: 480,
      date: new Date('2026-02-15T10:00:00.000Z'),
      intensity: 1.5,
      tss: 31
    }
    const [context] = metabolicService.resolveDayWorkoutContexts([run], [], 'UTC')
    expect(normalizeIntensity(context)).toBe(0.75)
  })

  it('5d: treats days with stored totals and empty meal arrays as logged in getWaveRange and getMetabolicStatesForRange', async () => {
    expect(
      hasLoggedNutritionData({
        calories: 400,
        carbs: 30,
        breakfast: [],
        lunch: [],
        dinner: [],
        snacks: []
      })
    ).toBe(true)
    expect(
      hasLoggedNutritionData({
        calories: 0,
        carbs: 0,
        breakfast: [],
        lunch: [],
        dinner: [],
        snacks: []
      })
    ).toBe(false)

    // Day 1 (past: 2026-02-13) has a hard workout and small stored totals (no meal items) that
    // leave the day depleted below the 60% metabolic floor; Day 2 (2026-02-14) should inherit
    // that depleted level instead of flooring back to 60%.
    const hardWorkout = {
      id: 'w-hard',
      title: 'Long Hard Ride',
      date: new Date('2026-02-13T09:00:00.000Z'),
      durationSec: 10800,
      intensity: 0.85,
      type: 'Ride',
      source: 'garmin',
      calories: 2400
    }
    const day1TotalsOnly = {
      id: 'n-13',
      date: new Date('2026-02-13T00:00:00.000Z'),
      calories: 300,
      carbs: 40,
      protein: 20,
      fat: 5,
      breakfast: [],
      lunch: [],
      dinner: [],
      snacks: []
    }
    const day1Empty = {
      id: 'n-13',
      date: new Date('2026-02-13T00:00:00.000Z'),
      calories: 0,
      carbs: 0,
      protein: 0,
      fat: 0,
      breakfast: [],
      lunch: [],
      dinner: [],
      snacks: []
    }

    vi.mocked(workoutRepository.getForUser).mockResolvedValue([hardWorkout] as any)
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue([day1TotalsOnly] as any)

    const start = new Date('2026-02-13T00:00:00.000Z')
    const end = new Date('2026-02-14T00:00:00.000Z')

    const waveWithTotals = await metabolicService.getWaveRange(userId, start, end)
    const statesWithTotals = await metabolicService.getMetabolicStatesForRange(userId, start, end)
    const day2StartWithTotals = waveWithTotals.points.find((p) => p.dateKey === '2026-02-14')!.level

    expect(day2StartWithTotals).toBeLessThan(60)
    expect(statesWithTotals.get('2026-02-14')?.startingGlycogen).toBe(day2StartWithTotals)

    // Contrast with an unlogged day (0 totals, no items): carryForwardGlycogen floors at 60%.
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue([day1Empty] as any)
    const waveEmpty = await metabolicService.getWaveRange(userId, start, end)
    const statesEmpty = await metabolicService.getMetabolicStatesForRange(userId, start, end)
    const day2StartEmpty = waveEmpty.points.find((p) => p.dateKey === '2026-02-14')!.level

    expect(day2StartEmpty).toBe(60)
    expect(statesEmpty.get('2026-02-14')?.startingGlycogen).toBe(60)
  })

  it('CW-76 parity: getMetabolicStatesForRange skips past uncompleted planned workouts just like getWaveRange', async () => {
    const ghostPlannedWorkout = {
      id: 'pw-ghost',
      title: 'Missed Marathon',
      date: new Date('2026-02-13T00:00:00.000Z'),
      startTime: '09:00',
      durationSec: 10800,
      workIntensity: 0.85,
      type: 'Run',
      completed: false,
      completionStatus: 'PENDING'
    }
    const day1Logged = {
      id: 'n-13',
      date: new Date('2026-02-13T00:00:00.000Z'),
      calories: 1800,
      carbs: 200,
      breakfast: [{ name: 'Oats', carbs: 200, calories: 1800, date: '08:00' }],
      lunch: [],
      dinner: [],
      snacks: []
    }

    vi.mocked(plannedWorkoutRepository.list).mockResolvedValue([ghostPlannedWorkout] as any)
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue([day1Logged] as any)

    const start = new Date('2026-02-13T00:00:00.000Z')
    const end = new Date('2026-02-14T00:00:00.000Z')

    const wave = await metabolicService.getWaveRange(userId, start, end)
    const states = await metabolicService.getMetabolicStatesForRange(userId, start, end)

    const waveDay2Start = wave.points.find((p) => p.dateKey === '2026-02-14')!.level
    expect(states.get('2026-02-14')?.startingGlycogen).toBe(waveDay2Start)
  })

  it('Finding 4: preloaded getMetabolicStateForDate matches unbatched recursion while querying each table once', async () => {
    const records = [
      {
        id: 'n-12',
        date: new Date('2026-02-12T00:00:00.000Z'),
        endingGlycogenPercentage: 78,
        endingFluidDeficit: 120,
        breakfast: [{ name: 'Oats', carbs: 100, calories: 600, date: '08:00' }],
        lunch: [],
        dinner: [],
        snacks: []
      },
      {
        id: 'n-13',
        date: new Date('2026-02-13T00:00:00.000Z'),
        endingGlycogenPercentage: 55,
        endingFluidDeficit: 250,
        breakfast: [{ name: 'Bagel', carbs: 80, calories: 500, date: '08:00' }],
        lunch: [],
        dinner: [],
        snacks: []
      },
      {
        id: 'n-14',
        date: new Date('2026-02-14T00:00:00.000Z'),
        endingGlycogenPercentage: 40,
        endingFluidDeficit: 300,
        breakfast: [{ name: 'Toast', carbs: 50, calories: 300, date: '08:00' }],
        lunch: [],
        dinner: [],
        snacks: []
      }
    ]
    const workouts = [
      {
        id: 'w-14',
        title: 'Tempo Ride',
        date: new Date('2026-02-14T09:00:00.000Z'),
        durationSec: 3600,
        intensity: 0.85,
        type: 'Ride',
        source: 'garmin',
        calories: 900
      }
    ]

    vi.mocked(nutritionRepository.getForUser).mockResolvedValue(records as any)
    vi.mocked(workoutRepository.getForUser).mockResolvedValue(workouts as any)
    vi.mocked(nutritionRepository.getByDate).mockImplementation(async (_uid, d) => {
      const key = d.toISOString().split('T')[0]
      return (records.find((r) => r.date.toISOString().split('T')[0] === key) || null) as any
    })

    const targetDate = new Date('2026-02-15T00:00:00.000Z')
    const batched = await metabolicService.getMetabolicStateForDate(userId, targetDate)

    // Preloaded path queried each collection once for the entire 7-day chain
    expect(nutritionRepository.getForUser).toHaveBeenCalledTimes(1)
    expect(workoutRepository.getForUser).toHaveBeenCalledTimes(1)
    expect(plannedWorkoutRepository.list).toHaveBeenCalledTimes(1)
    expect(prisma.athleteJourneyEvent.findMany).toHaveBeenCalledTimes(1)
    expect(nutritionRepository.getByDate).not.toHaveBeenCalled()

    // Compare against the legacy unbatched path by returning undefined from getForUser
    vi.clearAllMocks()
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      timezone: 'UTC',
      weight: 70,
      weightSourceMode: 'MANUAL',
      ftp: 250,
      dashboardSettings: null
    } as any)
    vi.mocked(getUserNutritionSettings).mockResolvedValue(baseSettings as any)
    vi.mocked(bodyMetricResolver.resolveEffectiveWeight).mockResolvedValue({
      value: 70,
      source: 'MANUAL'
    } as any)
    vi.mocked(prisma.athleteJourneyEvent.findMany).mockResolvedValue([] as any)
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue(undefined as any)
    vi.mocked(nutritionRepository.getByDate).mockImplementation(async (_uid, d) => {
      const key = d.toISOString().split('T')[0]
      return (records.find((r) => r.date.toISOString().split('T')[0] === key) || null) as any
    })
    vi.mocked(workoutRepository.getForUser).mockImplementation(async (_uid, opts: any) => {
      return workouts.filter(
        (w) =>
          (!opts?.startDate || w.date >= opts.startDate) &&
          (!opts?.endDate || w.date <= opts.endDate)
      ) as any
    })
    vi.mocked(plannedWorkoutRepository.list).mockResolvedValue([] as any)

    const unbatched = await metabolicService.getMetabolicStateForDate(userId, targetDate)
    expect(batched).toEqual(unbatched)
  })

  it('follows stored starts that do not fit further back than the days read at once', async () => {
    const records = Array.from({ length: 14 }, (_, index) => ({
      id: `day-${index}`,
      date: new Date(Date.UTC(2026, 1, 1 + index)),
      startingGlycogenPercentage: 20 + index * 5,
      startingFluidDeficit: 100,
      endingGlycogenPercentage: 95 - index * 3,
      endingFluidDeficit: 200 + index,
      breakfast: [{ name: 'Oats', carbs: 40, calories: 400, date: '08:00' }],
      lunch: [],
      dinner: [],
      snacks: []
    }))
    const inRange = (options: any) =>
      records.filter(({ date }) => date >= options.startDate && date <= options.endDate) as any
    vi.mocked(nutritionRepository.getByDate).mockImplementation(
      async (_userId, day) =>
        (records.find(({ date }) => date.getTime() === day.getTime()) ?? null) as any
    )
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([] as any)
    const target = new Date('2026-02-14T00:00:00.000Z')

    vi.mocked(nutritionRepository.getForUser).mockImplementation(async (_userId, options) =>
      inRange(options)
    )
    const batched = await metabolicService.getMetabolicStateForDate(userId, target)
    const oneByOne = await metabolicService.getMetabolicStateForDate(userId, target, 0, null)

    expect(batched).toEqual(oneByOne)
  })

  it('leaves out a preloaded session whose activity took place on another day', async () => {
    const session = {
      id: 'p-13',
      title: 'Long Ride',
      type: 'Ride',
      date: new Date('2026-02-13T00:00:00.000Z'),
      durationSec: 14400,
      workIntensity: 0.8,
      completed: true,
      completionStatus: 'COMPLETED'
    }
    const activity = {
      id: 'w-14',
      type: 'Ride',
      date: new Date('2026-02-14T10:00:00.000Z'),
      durationSec: 14400,
      intensity: 0.8,
      plannedWorkoutId: 'p-13'
    }
    const day = new Date('2026-02-13T00:00:00.000Z')
    const read = async (plannedWorkouts: any[]) => {
      const preloaded = {
        timezone: 'UTC',
        settings: baseSettings,
        user: { weight: 70, weightSourceMode: 'MANUAL', ftp: 250, dashboardSettings: null },
        weightKg: 70,
        nutrition: [],
        workouts: [activity],
        plannedWorkouts
      }
      return {
        plans: await metabolicService.calculateFuelingPlansForRange(userId, day, day, {
          persist: false,
          preloaded
        }),
        states: await metabolicService.getMetabolicStatesForRange(
          userId,
          day,
          new Date('2026-02-15T00:00:00.000Z'),
          preloaded
        )
      }
    }

    const withSession = await read([session])
    const without = await read([])
    expect(withSession.plans).toEqual(without.plans)
    expect(withSession.states).toEqual(without.states)
  })

  it('produces identical daily timeline, wave points, and range fueling plans with preloaded windows', async () => {
    const nutritionRows = [
      {
        id: 'n-13',
        date: new Date('2026-02-13T00:00:00.000Z'),
        carbs: 280,
        calories: 2300,
        breakfast: [{ name: 'Oats', carbs: 80, calories: 450, date: '08:00' }],
        lunch: [{ name: 'Pasta', carbs: 110, calories: 700, date: '13:00' }],
        dinner: [{ name: 'Rice', carbs: 90, calories: 650, date: '19:00' }],
        snacks: [],
        startingGlycogenPercentage: 78,
        startingFluidDeficit: 100,
        endingGlycogenPercentage: 84,
        endingFluidDeficit: 50
      },
      {
        id: 'n-14',
        date: new Date('2026-02-14T00:00:00.000Z'),
        carbs: 240,
        calories: 2100,
        breakfast: [{ name: 'Oats', carbs: 70, calories: 400, date: '08:00' }],
        lunch: [{ name: 'Rice', carbs: 90, calories: 600, date: '13:00' }],
        dinner: [{ name: 'Potatoes', carbs: 80, calories: 600, date: '19:30' }],
        snacks: [],
        startingGlycogenPercentage: 84,
        startingFluidDeficit: 50,
        endingGlycogenPercentage: 80,
        endingFluidDeficit: 120
      },
      {
        id: 'n-15',
        date: new Date('2026-02-15T00:00:00.000Z'),
        carbs: 90,
        calories: 550,
        breakfast: [{ name: 'Bagel', carbs: 90, calories: 550, date: '08:30' }],
        lunch: [],
        dinner: [],
        snacks: [],
        startingGlycogenPercentage: 80,
        startingFluidDeficit: 120
      }
    ]
    const completedWorkouts = [
      {
        id: 'w-14',
        title: 'Tempo Ride',
        type: 'Ride',
        date: new Date('2026-02-14T10:00:00.000Z'),
        durationSec: 5400,
        intensity: 0.85,
        calories: 1100,
        kilojoules: 1100,
        plannedWorkoutId: null
      }
    ]
    const plannedWorkouts = [
      {
        id: 'p-15',
        title: 'Threshold Intervals',
        type: 'Ride',
        date: new Date('2026-02-15T00:00:00.000Z'),
        startTime: '16:00',
        durationSec: 4500,
        workIntensity: 0.9,
        tss: 95,
        completed: false,
        completionStatus: 'PENDING'
      }
    ]

    const inRange = (rows: any[], start?: Date, end?: Date) =>
      rows.filter((r) => (!start || r.date >= start) && (!end || r.date <= end))

    vi.mocked(nutritionRepository.getForUser).mockImplementation(
      async (_uid, opts: any) => inRange(nutritionRows, opts?.startDate, opts?.endDate) as any
    )
    vi.mocked(nutritionRepository.getByDate).mockImplementation(async (_uid, d) => {
      const key = d.toISOString().split('T')[0]
      return (nutritionRows.find((r) => r.date.toISOString().split('T')[0] === key) ?? null) as any
    })
    vi.mocked(workoutRepository.getForUser).mockImplementation(
      async (_uid, opts: any) => inRange(completedWorkouts, opts?.startDate, opts?.endDate) as any
    )
    vi.mocked(prisma.workout.findMany).mockImplementation(
      (async (args: any) =>
        inRange(completedWorkouts, args?.where?.date?.gte, args?.where?.date?.lte) as any) as any
    )
    vi.mocked(plannedWorkoutRepository.list).mockImplementation(
      async (_uid, opts: any) => inRange(plannedWorkouts, opts?.startDate, opts?.endDate) as any
    )
    vi.mocked(prisma.plannedWorkout.findMany).mockImplementation(
      (async (args: any) =>
        inRange(plannedWorkouts, args?.where?.date?.gte, args?.where?.date?.lte) as any) as any
    )

    const targetDate = new Date('2026-02-15T00:00:00.000Z')
    const now = new Date('2026-02-15T12:00:00.000Z')
    const preloadedWindow = await metabolicService.preloadMetabolicStateWindow(
      userId,
      targetDate,
      undefined,
      now
    )

    const statePreloaded = await metabolicService.getMetabolicStateForDate(
      userId,
      targetDate,
      0,
      preloadedWindow
    )
    const timelinePreloaded = await metabolicService.getDailyTimeline(
      userId,
      targetDate,
      statePreloaded.startingGlycogen,
      statePreloaded.startingFluid,
      now,
      preloadedWindow
    )
    const timelineDirect = await metabolicService.getDailyTimeline(
      userId,
      targetDate,
      statePreloaded.startingGlycogen,
      statePreloaded.startingFluid,
      now,
      null
    )
    expect(timelinePreloaded.points).toEqual(timelineDirect.points)
    expect(timelinePreloaded.liveStatus).toEqual(timelineDirect.liveStatus)

    const plansPreloaded = await metabolicService.calculateFuelingPlansForRange(
      userId,
      new Date('2026-02-14T00:00:00.000Z'),
      targetDate,
      {
        persist: false,
        preloaded: {
          timezone: 'UTC',
          settings: baseSettings,
          user: { weight: 70, weightSourceMode: 'MANUAL', ftp: 250, dashboardSettings: null },
          weightKg: 70,
          nutrition: nutritionRows,
          workouts: completedWorkouts,
          plannedWorkouts
        }
      }
    )
    const plansDirect = await metabolicService.calculateFuelingPlansForRange(
      userId,
      new Date('2026-02-14T00:00:00.000Z'),
      targetDate,
      { persist: false }
    )
    expect(plansPreloaded).toEqual(plansDirect)
  })
})
