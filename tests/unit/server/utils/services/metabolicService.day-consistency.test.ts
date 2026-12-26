import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { metabolicService } from '../../../../../server/utils/services/metabolicService'
import { prisma } from '../../../../../server/utils/db'
import { getUserTimezone } from '../../../../../server/utils/date'
import { getUserNutritionSettings } from '../../../../../server/utils/nutrition/settings'
import { nutritionRepository } from '../../../../../server/utils/repositories/nutritionRepository'
import { plannedWorkoutRepository } from '../../../../../server/utils/repositories/plannedWorkoutRepository'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn(async () => ({ weight: 70, ftp: 250 })) },
    plannedWorkout: { findMany: vi.fn(async () => []) },
    workout: { findMany: vi.fn(async () => []) },
    athleteJourneyEvent: { findMany: vi.fn() }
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
  vi.mocked(prisma.plannedWorkout.findMany).mockImplementation((async ({ where }: any) =>
    workouts.filter((w) => w.date >= where.date.gte && w.date <= where.date.lte)) as any)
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
