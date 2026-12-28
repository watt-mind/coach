import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { raceLoadingCarbs } from '../../../../../shared/race-plan'
import { metabolicService } from '../../../../../server/utils/services/metabolicService'
import { prisma } from '../../../../../server/utils/db'
import { getUserTimezone } from '../../../../../server/utils/date'
import { getUserNutritionSettings } from '../../../../../server/utils/nutrition/settings'
import { nutritionRepository } from '../../../../../server/utils/repositories/nutritionRepository'
import { workoutRepository } from '../../../../../server/utils/repositories/workoutRepository'
import { plannedWorkoutRepository } from '../../../../../server/utils/repositories/plannedWorkoutRepository'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn(async () => ({ weight: 70, ftp: 250 })) },
    plannedWorkout: { findMany: vi.fn(async () => []) },
    workout: { findMany: vi.fn(async () => []) },
    athleteJourneyEvent: { findMany: vi.fn() },
    event: { findMany: vi.fn(async () => []) },
    nutritionPlan: { findFirst: vi.fn(async () => null) },
    nutritionPlanMeal: { findMany: vi.fn(async () => []) }
  }
}))
vi.mock('../../../../../server/utils/services/bodyMetricResolver', () => ({
  bodyMetricResolver: { resolveEffectiveWeight: vi.fn(async () => ({ value: 70 })) }
}))
vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { getByDate: vi.fn(async () => null), getForUser: vi.fn(async () => []) }
}))
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: vi.fn(async () => []) }
}))
vi.mock('../../../../../server/utils/repositories/plannedWorkoutRepository', () => ({
  plannedWorkoutRepository: { list: vi.fn(async () => []) }
}))
vi.mock('../../../../../server/utils/notifications', () => ({
  insertUserNotification: vi.fn(),
  pushUserNotification: vi.fn()
}))
vi.mock('../../../../../server/utils/nutrition/settings', () => ({
  getUserNutritionSettings: vi.fn(async () => ({ bmr: 1600, currentCarbMax: 60 }))
}))
vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => 'UTC')
}))

const DAY = new Date('2026-07-21T00:00:00Z')

const planned = (id: string, startTime: string | null, extra: object = {}) => ({
  id,
  title: id,
  type: 'Ride',
  date: DAY,
  startTime,
  durationSec: 5400,
  workIntensity: 0.75,
  completed: false,
  category: null as string | null,
  ...extra
})

type SymptomQuery = {
  where: {
    timestamp: { gte: Date; lte: Date }
    severity: { gte: number }
    category: { in: string[] }
  }
}

/** Behaves like the database: only the events the query asks for, the latest first. */
function storeSymptoms(...events: { category: string; severity: number; timestamp: Date }[]) {
  vi.mocked(prisma.athleteJourneyEvent.findMany).mockImplementation((async ({
    where
  }: SymptomQuery) =>
    events
      .filter(
        (e) =>
          e.timestamp >= where.timestamp.gte &&
          e.timestamp <= where.timestamp.lte &&
          e.severity >= where.severity.gte &&
          where.category.in.includes(e.category)
      )
      .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime())) as any)
}

function storePlanned(...workouts: ReturnType<typeof planned>[]) {
  // The race loader asks for its days as one of two alternatives
  vi.mocked(prisma.plannedWorkout.findMany).mockImplementation((async ({ where }: any) => {
    const { gte, lte } = where.date ?? where.OR[0].date
    return workouts.filter((w) => w.date >= gte && w.date <= lte)
  }) as any)
  vi.mocked(plannedWorkoutRepository.list).mockImplementation((async (
    _userId: string,
    options: { startDate: Date; endDate: Date }
  ) => workouts.filter((w) => w.date >= options.startDate && w.date <= options.endDate)) as any)
}

async function planFor(date: Date) {
  const { plan } = await metabolicService.calculateFuelingPlanForDate('user-1', date, {
    persist: false
  })
  return plan as any
}

describe('day plan and simulation agree (CW-1290)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-21T00:01:00Z') })
    vi.mocked(getUserTimezone).mockResolvedValue('UTC')
    storeSymptoms()
    storePlanned()
  })
  afterEach(() => vi.useRealTimers())

  it('simulates the meals of the plan, and no others', async () => {
    storePlanned(planned('ride', '10:00'))
    const plan = await planFor(DAY)

    const { points } = await metabolicService.getDailyTimeline('user-1', DAY, 60, 0, new Date())
    const eaten = points
      .filter((p: any) => p.eventType && p.eventCarbs !== undefined)
      .flatMap((p: any) => String(p.event).split(' + '))
      .filter((name: string) => name.startsWith('Planned '))

    const windows = plan.windows.filter((w: any) => w.targetCarbs > 0)
    expect(windows.length).toBeGreaterThan(3)
    expect(eaten.sort()).toEqual(windows.map((w: any) => `Planned ${w.type}`).sort())
  })

  it.each([
    ['America/Los_Angeles', '2026-07-21T17:00:00.000Z'],
    ['Asia/Tokyo', '2026-07-21T01:00:00.000Z']
  ])('places a session without a time at 10:00 in %s, in both', async (timezone, start) => {
    vi.mocked(getUserTimezone).mockResolvedValue(timezone)
    vi.setSystemTime(new Date('2026-07-20T12:00:00Z'))
    storePlanned(planned('ride', null))

    const plan = await planFor(DAY)
    const { points } = await metabolicService.getDailyTimeline('user-1', DAY, 60, 0, new Date())

    expect(plan.windows.find((w: any) => w.type === 'INTRA_WORKOUT').startTime).toBe(start)
    expect(points.find((p: any) => p.eventType === 'workout').timestamp).toBe(Date.parse(start))
  })

  describe('a race without a planned workout (CW-1451)', () => {
    const race = {
      id: 'race',
      title: 'Marathon',
      type: 'Run',
      date: DAY,
      startTime: '08:00',
      expectedDuration: 4
    }
    const during = (plan: any) => plan.windows.filter((w: any) => w.type === 'INTRA_WORKOUT')
    beforeEach(() => {
      vi.mocked(prisma.event.findMany).mockImplementation((async ({ where }: any) =>
        [race].filter((e) => e.date >= where.date.gte && e.date < where.date.lt)) as any)
    })
    afterEach(() => {
      vi.mocked(prisma.event.findMany).mockResolvedValue([])
    })

    it('is fueled alike in the day, the week and the simulation', async () => {
      const plan = await planFor(DAY)
      expect(during(plan)).toMatchObject([
        { startTime: '2026-07-21T08:00:00.000Z', targetCarbs: 240, workoutTitle: 'Marathon' }
      ])

      const eve = new Date('2026-07-20T00:00:00Z')
      const range = await metabolicService.calculateFuelingPlansForRange('user-1', eve, DAY, {
        persist: false
      })
      expect(range.get('2026-07-21')!.plan).toEqual(plan)
      expect(range.get('2026-07-20')!.plan).toEqual(await planFor(eve))

      // The calendar brings its own workouts
      const calendar = await metabolicService.calculateFuelingPlansForRange('user-1', DAY, DAY, {
        persist: false,
        preloaded: { plannedWorkouts: [], workouts: [] }
      })
      expect(calendar.get('2026-07-21')!.plan).toEqual(plan)

      const { points } = await metabolicService.getDailyTimeline('user-1', DAY, 60, 0, new Date())
      const { workouts } = await metabolicService.getWaveRange('user-1', DAY, DAY)
      expect(points.filter((p: any) => p.eventType === 'workout')).toHaveLength(1)
      expect(workouts.map((w: any) => w.title)).toEqual(['Marathon'])
    })

    it('is not counted next to the planned workout for it', async () => {
      storePlanned(planned('long run', '08:00', { type: 'Run', durationSec: 4 * 3600 }))
      expect(during(await planFor(DAY)).map((w: any) => w.workoutTitle)).toEqual(['long run'])
    })

    it('fuels that workout as the race', async () => {
      storePlanned(planned('long run', '08:00', { type: 'Run', durationSec: 4 * 3600 }))
      const asRace = during(await planFor(DAY))[0]
      vi.mocked(prisma.event.findMany).mockResolvedValue([])
      const asTraining = during(await planFor(DAY))[0]

      expect(asTraining.targetFluid).toBeGreaterThan(asRace.targetFluid)
      vi.mocked(prisma.event.findMany).mockResolvedValue([race] as any)
      const { points } = await metabolicService.getDailyTimeline('user-1', DAY, 60, 0, new Date())
      const inSession = points.find((p: any) => String(p.event).includes('Planned INTRA_WORKOUT'))
      // The drinks of a meal at the same hour are in the same point
      expect(inSession!.eventFluid).toBeLessThan(asTraining.targetFluid)
    })
  })

  describe('a severe symptom', () => {
    const gutTrouble = {
      category: 'GI_DISTRESS',
      severity: 8,
      timestamp: new Date('2026-07-20T18:00:00Z')
    }
    const rescued = (plan: any) =>
      plan.windows
        .filter((w: any) => w.description.includes('RESCUE PROTOCOL'))
        .map((w: any) => w.windowKey)

    it('changes only the sessions fueled within its 24 hours', async () => {
      vi.setSystemTime(new Date('2026-07-21T08:00:00Z'))
      storeSymptoms(gutTrouble)
      storePlanned(planned('noon', '12:00'), planned('night', '21:00'))

      expect(rescued(await planFor(DAY))).toEqual(['PRE_WORKOUT#1', 'POST_WORKOUT#1'])
    })

    it('does not reach the day after, nor today once it is over', async () => {
      storeSymptoms(gutTrouble)
      storePlanned(
        planned('noon', '12:00'),
        planned('next', '12:00', { date: new Date('2026-07-22T00:00:00Z') })
      )

      vi.setSystemTime(new Date('2026-07-21T08:00:00Z'))
      expect((await planFor(new Date('2026-07-22T00:00:00Z'))).dailyTotals.isRescueProtocol).toBe(
        false
      )
      vi.setSystemTime(new Date('2026-07-21T18:30:00Z'))
      expect(rescued(await planFor(DAY))).toEqual([])
    })

    it('is not hidden by a later symptom that has nothing to do with fueling', async () => {
      vi.setSystemTime(new Date('2026-07-21T08:00:00Z'))
      storeSymptoms(gutTrouble, {
        category: 'SLEEP',
        severity: 9,
        timestamp: new Date('2026-07-21T06:00:00Z')
      })
      storePlanned(planned('noon', '12:00'))

      expect(rescued(await planFor(DAY))).toHaveLength(2)
    })
  })
})

describe('carb loading for a big day (CW-1391)', () => {
  const RACE = new Date('2026-07-22T00:00:00Z')
  const EVENING = new Date('2026-07-21T20:00:00Z')

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-21T00:01:00Z') })
    vi.mocked(getUserTimezone).mockResolvedValue('UTC')
    vi.mocked(getUserNutritionSettings).mockResolvedValue({
      bmr: 1600,
      currentCarbMax: 60,
      fuelState3Max: 11.5,
      mealPattern: [
        { name: 'Breakfast', time: '08:00' },
        { name: 'Dinner', time: '19:00' }
      ]
    } as any)
    storeSymptoms()
    storePlanned()
  })
  afterEach(() => vi.useRealTimers())

  const race = planned('race', '09:00', { date: RACE, durationSec: 3 * 3600, workIntensity: 0.9 })
  const carbsOf = (windows: any[]) => windows.reduce((sum, w) => sum + w.targetCarbs, 0)

  it('gives the day before the same target in every view, at any time of the day', async () => {
    const plain = (await planFor(DAY)).dailyTotals
    storePlanned(race)
    const moved = (await planFor(RACE)).dailyTotals.unplacedCarbs
    expect(moved).toBeGreaterThan(0)

    const plan = await planFor(DAY)
    expect(plan.dailyTotals.carbs).toBe(plain.carbs + moved)
    expect(plan.dailyTotals.calories).toBe(plain.calories + moved * 4)
    expect(carbsOf(plan.windows)).toBe(plan.dailyTotals.carbs)

    const week = await metabolicService.calculateFuelingPlansForRange('user-1', DAY, DAY, {
      persist: false
    })
    expect(week.get('2026-07-21')!.plan).toEqual(plan)

    // Calendar: the caller's workouts end with its range
    const preloaded = await metabolicService.calculateFuelingPlansForRange('user-1', DAY, DAY, {
      persist: false,
      preloaded: { workouts: [], plannedWorkouts: [], nutrition: [] }
    })
    expect(preloaded.get('2026-07-21')!.plan).toEqual(plan)

    const { points } = await metabolicService.getDailyTimeline('user-1', DAY, 60, 0, new Date())
    expect(points.reduce((sum: number, p: any) => sum + (p.eventCarbs || 0), 0)).toBe(
      plan.dailyTotals.carbs
    )

    vi.setSystemTime(EVENING)
    expect((await planFor(DAY)).dailyTotals.carbs).toBe(plan.dailyTotals.carbs)
  })

  it.each(['Wheelchair', 'Handcycle'])('loads for a planned %s race', async (type) => {
    const meals = ['07:00', '11:00', '15:00', '19:00']
    vi.mocked(getUserNutritionSettings).mockResolvedValue({
      bmr: 1600,
      currentCarbMax: 60,
      mealPattern: meals.map((time, index) => ({ name: `Meal ${index}`, time }))
    } as any)
    storePlanned({ ...race, type, durationSec: 2 * 3600, category: 'RACE_A' })
    expect((await planFor(DAY)).dailyTotals.carbs).toBe(raceLoadingCarbs(2 * 3600, 70)!.low)
  })

  it('loads for a race that fits into its own day, and says the same as the race plan', async () => {
    const meals = ['07:00', '11:00', '15:00', '19:00']
    vi.mocked(getUserNutritionSettings).mockResolvedValue({
      bmr: 1600,
      currentCarbMax: 60,
      mealPattern: meals.map((time, index) => ({ name: `Meal ${index}`, time }))
    } as any)
    const half = { ...race, type: 'Run', durationSec: 2 * 3600, category: 'RACE_A' }
    const plain = await planFor(DAY)
    storePlanned({ ...half, category: null })
    expect((await planFor(DAY)).dailyTotals.carbs).toBe(plain.dailyTotals.carbs)

    storePlanned(half)
    const plan = await planFor(DAY)
    expect(plan.dailyTotals.carbs).toBe(raceLoadingCarbs(2 * 3600, 70)!.low)
    expect(carbsOf(plan.windows)).toBe(plan.dailyTotals.carbs)
    expect(plan.dailyTotals.protein).toBe(plain.dailyTotals.protein)

    storePlanned({ ...half, date: new Date('2026-07-24T00:00:00Z') })
    expect((await planFor(DAY)).dailyTotals.carbs).toBe(plain.dailyTotals.carbs)
  })

  it('shows the energy that the meals of a rest day add up to', async () => {
    vi.mocked(getUserNutritionSettings).mockResolvedValue({
      bmr: 900,
      activityLevel: 'ACTIVE',
      targetAdjustmentPercent: -15
    } as any)
    const { calories, carbs, protein, fat } = (await planFor(DAY)).dailyTotals
    const eaten = carbs * 4 + protein * 4 + fat * 9
    expect(eaten).toBeGreaterThan(900 * 1.55 * 0.85)
    expect(calories).toBe(eaten)
    expect(calories).toBeLessThanOrEqual(900 * 1.55)
  })

  it('leaves a day alone when what follows fits into its own meals', async () => {
    const plain = await planFor(DAY)
    storePlanned(planned('spin', '10:00', { date: RACE, durationSec: 3600 }))
    expect(await planFor(DAY)).toEqual(plain)
  })

  it('neither takes from a locked day nor counts on its meals', async () => {
    const plain = (await planFor(DAY)).dailyTotals.carbs
    storePlanned(race)
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue([
      { date: RACE, isManualLock: true }
    ] as any)
    expect((await planFor(DAY)).dailyTotals.carbs).toBe(plain)

    const later = new Date('2026-07-23T00:00:00Z')
    storePlanned({ ...race, date: later })
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue([])
    expect((await planFor(DAY)).dailyTotals.carbs).toBe(plain)
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue([
      { date: RACE, isManualLock: true }
    ] as any)
    expect((await planFor(DAY)).dailyTotals.carbs).toBeGreaterThan(plain)
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue([])
  })

  it('sees the big day also when a later day was asked for first', async () => {
    const plain = await planFor(DAY)
    storePlanned(race)
    const load = metabolicService.createCarbLoader(
      'user-1',
      {
        settings: await getUserNutritionSettings('user-1'),
        timezone: 'UTC',
        weightKg: 70,
        ftp: 250
      },
      RACE,
      new Date()
    )
    await load(RACE, plain)
    expect((await load(DAY, plain)).dailyTotals.carbs).toBe((await planFor(DAY)).dailyTotals.carbs)
    expect((await load(DAY, plain)).dailyTotals.carbs).toBeGreaterThan(plain.dailyTotals.carbs)
  })
})

describe('a day that is over (CW-1391)', () => {
  beforeEach(() => {
    storeSymptoms()
    storePlanned(planned('ride', '10:00'))
    vi.mocked(getUserTimezone).mockResolvedValue('UTC')
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.mocked(prisma.workout.findMany).mockResolvedValue([])
  })

  it.each([
    ['2026-07-21T20:00:00Z', ['done', 'ride']],
    ['2026-07-22T08:00:00Z', ['done']]
  ])('at %s counts the sessions %o', async (now, expected) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) })
    vi.mocked(prisma.workout.findMany).mockResolvedValue([
      {
        id: 'done',
        title: 'done',
        type: 'Ride',
        date: new Date('2026-07-21T16:00:00Z'),
        durationSec: 5400,
        intensity: 0.75
      }
    ] as any)

    const single = await planFor(DAY)
    expect(single.dailyTotals.workoutCalories.map((w: any) => w.title).sort()).toEqual(expected)
    const range = await metabolicService.calculateFuelingPlansForRange('user-1', DAY, DAY, {
      persist: false
    })
    expect(range.get('2026-07-21')!.plan).toEqual(single)
  })

  it('keeps the plan where nothing was recorded', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-22T08:00:00Z') })
    expect((await planFor(DAY)).dailyTotals.workoutCalories).toHaveLength(1)
  })
})

describe('what the athlete decided for a day (CW-1420)', () => {
  const eaten = (points: any[]) => points.reduce((sum, p) => sum + (p.eventCarbs || 0), 0)
  const timeline = async () =>
    (await metabolicService.getDailyTimeline('user-1', DAY, 60, 0, new Date())).points

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-21T00:01:00Z') })
    vi.mocked(getUserTimezone).mockResolvedValue('UTC')
    storeSymptoms()
    storePlanned(planned('ride', '10:00'))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue([])
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue(null)
    vi.mocked(prisma.nutritionPlanMeal.findMany).mockResolvedValue([])
  })

  it.each([
    ['without windows', null],
    [
      'with windows',
      {
        windows: [
          {
            type: 'DAILY_BASE',
            windowKey: 'DAILY_BASE:lunch',
            slotName: 'Lunch',
            startTime: '2026-07-21T12:00:00.000Z',
            endTime: '2026-07-21T13:00:00.000Z',
            targetCarbs: 200
          }
        ],
        dailyTotals: { calories: 3000, carbs: 420, protein: 120, fat: 80 }
      }
    ]
  ])('keeps the targets of a locked day %s in every view', async (_, fuelingPlan) => {
    const locked = {
      id: 'n1',
      date: DAY,
      isManualLock: true,
      caloriesGoal: 1800,
      carbsGoal: 200,
      proteinGoal: 100,
      fatGoal: 60,
      fuelingPlan
    }
    vi.mocked(nutritionRepository.getForUser).mockResolvedValue([locked] as any)
    vi.mocked(nutritionRepository.getByDate).mockImplementation((async (_: string, date: Date) =>
      +date === +DAY ? locked : null) as any)
    // The burn of a session is part of the events of the timeline
    storePlanned()

    const targets = { carbs: 200, protein: 100, fat: 60 }
    expect((await planFor(DAY)).dailyTotals).toMatchObject(targets)
    const range = await metabolicService.calculateFuelingPlansForRange('user-1', DAY, DAY, {
      persist: false
    })
    expect((range.get('2026-07-21')!.plan as any).dailyTotals).toMatchObject(targets)
    expect(eaten(await timeline())).toBe(200)
  })

  it('forecasts the saved portion of a meal and leaves out a skipped one', async () => {
    const plan = await planFor(DAY)
    const [first, second] = plan.windows.filter((w: any) => w.type === 'DAILY_BASE')
    const before = eaten(await timeline())
    const meal = (window: any, extra: object) => ({
      date: DAY,
      windowType: window.windowKey,
      scheduledAt: new Date(window.startTime),
      targetJson: { windowKey: window.windowKey, slotName: window.slotName },
      ...extra
    })
    vi.mocked(prisma.nutritionPlanMeal.findMany).mockClear()
    vi.mocked(prisma.nutritionPlanMeal.findMany).mockResolvedValue([
      meal(first, {
        status: 'PLANNED',
        mealJson: { title: 'Rice', totals: { carbs: first.targetCarbs + 30 } }
      }),
      meal(second, { status: 'SKIPPED', mealJson: { totals: { carbs: 50 } } })
    ] as any)

    expect(eaten(await timeline())).toBe(before + 30 - second.targetCarbs)
    expect(prisma.nutritionPlanMeal.findMany).toHaveBeenCalledOnce()
  })

  it('advises for a later day with the tank at its start', async () => {
    const tomorrow = new Date('2026-07-22T00:00:00Z')
    storePlanned(planned('ride', '10:00', { date: tomorrow, durationSec: 4 * 3600 }))

    const { points, liveStatus } = await metabolicService.getDailyTimeline(
      'user-1',
      tomorrow,
      60,
      0,
      new Date()
    )
    expect(points.at(-1)!.level).not.toBe(points[0]!.level)
    expect(liveStatus.percentage).toBe(points[0]!.level)
  })

  it.each([-30, -50])('never asks for less energy than resting needs at %i%%', (percent) => {
    const profile = metabolicService.buildFuelingProfile(
      { bmr: 1200, activityLevel: 'SEDENTARY', targetAdjustmentPercent: percent },
      45,
      0
    )
    const slots = metabolicService.resolveDayMealSlots({}, DAY, 'UTC')
    const plan = metabolicService.buildFuelingPlanFromContexts(profile, [], DAY, slots, null, 'UTC')
    expect(plan.dailyTotals.calories).toBeGreaterThanOrEqual(1200)
  })
})

describe('sessions in the multi-day energy chart', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-20T12:00:00Z') })
    vi.mocked(getUserTimezone).mockResolvedValue('UTC')
    storeSymptoms()
    storePlanned()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([])
  })

  it('goes on with a ride over two midnights alike in every view', async () => {
    vi.setSystemTime(new Date('2026-07-24T12:00:00Z'))
    const monday = new Date('2026-07-20T00:00:00Z')
    const wednesday = new Date('2026-07-22T00:00:00Z')
    const ride = {
      id: 'long',
      title: 'Long ride',
      type: 'Ride',
      date: new Date('2026-07-20T20:00:00Z'),
      durationSec: 30 * 3600,
      intensity: 0.7
    }
    vi.mocked(workoutRepository.getForUser).mockImplementation((async (
      _userId: string,
      { startDate, endDate }: { startDate: Date; endDate: Date }
    ) => [ride].filter((w) => w.date >= startDate && w.date <= endDate)) as any)

    // What the first two hours of a day cost, of which the starting point is no part
    const lossOf = (points: any[]) => ({
      carbs: points[8].carbBalance - points[0].carbBalance,
      fluid: points[8].fluidDeficit - points[0].fluidDeficit
    })
    const wave = await metabolicService.getWaveRange('user-1', monday, wednesday)
    const expected = lossOf(wave.points.filter((p: any) => p.dateKey === '2026-07-22'))
    expect(expected.fluid).toBeGreaterThan(1000)

    const alone = await metabolicService.getDailyTimeline('user-1', wednesday, 60, 0)
    expect(lossOf(alone.points)).toEqual(expected)

    const window = await metabolicService.preloadMetabolicStateWindow('user-1', wednesday)
    const now = new Date()
    const preloaded = await metabolicService.getDailyTimeline(
      'user-1',
      wednesday,
      60,
      0,
      now,
      window
    )
    expect(lossOf(preloaded.points)).toEqual(expected)
  })

  it('shows a session without a time where the simulation has it, and no rest day', async () => {
    vi.mocked(getUserTimezone).mockResolvedValue('America/New_York')
    storePlanned(
      planned('ride', null),
      planned('rest', null, { type: 'Rest', durationSec: 0 }),
      planned('note', null, { type: 'Note' }),
      planned('empty', null, { durationSec: 0 })
    )

    const { points, workouts } = await metabolicService.getWaveRange('user-1', DAY, DAY)

    expect(workouts.map((w: any) => w.id)).toEqual(['ride'])
    const start = new Date(workouts[0].startTime)
    expect(start.toISOString()).toBe('2026-07-21T14:00:00.000Z')
    expect(points.find((p: any) => p.eventType === 'workout').timestamp).toBe(start.getTime())
  })

  it('plans no meals around a note', async () => {
    storePlanned(planned('note', '10:00', { type: 'Note', durationSec: 3600 }))
    const types = (await planFor(DAY)).windows.map((w: any) => w.type)
    expect(new Set(types)).toEqual(new Set(['DAILY_BASE']))
  })
})
