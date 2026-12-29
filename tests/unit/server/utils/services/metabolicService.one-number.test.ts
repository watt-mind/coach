import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { metabolicService } from '../../../../../server/utils/services/metabolicService'
import { getUserTimezone } from '../../../../../server/utils/date'
import { nutritionRepository } from '../../../../../server/utils/repositories/nutritionRepository'
import { workoutRepository } from '../../../../../server/utils/repositories/workoutRepository'
import { loggedAtOnDay } from '../../../../../server/utils/nutrition/eating-day'
import { withUploadedTotals } from '../../../../../server/utils/nutrition/totals'

const { findDay } = vi.hoisted(() => ({ findDay: vi.fn() }))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn(async () => ({ weight: 70, ftp: 250 })) },
    nutrition: { findUnique: findDay },
    plannedWorkout: { findMany: vi.fn(async () => []) },
    workout: { findMany: vi.fn(async () => []) },
    athleteJourneyEvent: { findMany: vi.fn(async () => []) },
    event: { findMany: vi.fn(async () => []) },
    nutritionPlan: { findFirst: vi.fn(async () => null) },
    nutritionPlanMeal: { findMany: vi.fn(async () => []) }
  }
}))
vi.mock('../../../../../server/utils/services/bodyMetricResolver', () => ({
  bodyMetricResolver: { resolveEffectiveWeight: vi.fn(async () => ({ value: 70 })) }
}))
vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: {
    getByDate: vi.fn(),
    getForUser: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    upsert: vi.fn()
  }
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
  getUserNutritionSettings: vi.fn(async () => ({
    bmr: 1600,
    currentCarbMax: 60,
    metabolicFloor: 0.6
  }))
}))
vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => 'UTC')
}))

const userId = 'user-1'
const day = (key: string) => new Date(`${key}T00:00:00Z`)
const rows = new Map<string, any>()
const store = (key: string, fields: object) =>
  rows.set(key, { id: key, date: day(key), ...rows.get(key), ...fields })
const keyOf = (date: Date) => date.toISOString().slice(0, 10)
const lunch = (fields: object = {}) => ({
  id: 'lunch',
  name: 'Rice',
  carbs: 100,
  calories: 500,
  logged_at: '12:00',
  ...fields
})
const startOf = async (key: string) =>
  (await metabolicService.getMetabolicStateForDate(userId, day(key))).startingGlycogen

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-21T09:00:00Z') })
  rows.clear()
  findDay.mockReset()
  vi.mocked(getUserTimezone).mockResolvedValue('UTC')
  vi.mocked(workoutRepository.getForUser).mockResolvedValue([])
  vi.mocked(nutritionRepository.getByDate).mockImplementation(
    (async (_: string, date: Date) => rows.get(keyOf(date)) ?? null) as any
  )
  vi.mocked(nutritionRepository.getForUser).mockImplementation((async (_: string, query: any) =>
    [...rows.values()].filter(
      (row) => row.date >= query.startDate && row.date <= query.endDate
    )) as any)
  vi.mocked(nutritionRepository.create).mockImplementation((async (row: any) => {
    store(keyOf(row.date), row)
    return rows.get(keyOf(row.date))
  }) as any)
  vi.mocked(nutritionRepository.update).mockImplementation((async (id: string, fields: any) =>
    store(id, fields)) as any)
  vi.mocked(nutritionRepository.upsert).mockImplementation((async (
    _: string,
    date: Date,
    create: any,
    update: any
  ) => store(keyOf(date), rows.has(keyOf(date)) ? update : create)) as any)
})
afterEach(() => vi.useRealTimers())

describe('one start of a day for every reader (CW-1602)', () => {
  const emptyRide = (key: string) => ({
    id: key,
    type: 'Ride',
    title: 'Ride',
    date: new Date(`${key}T08:00:00Z`),
    durationSec: 3 * 3600,
    intensity: 0.8
  })

  it('hands the baseline on after a day without a log, and what was measured after another', async () => {
    vi.mocked(workoutRepository.getForUser).mockImplementation((async (_: string, query: any) =>
      [emptyRide('2026-07-19')].filter(
        (ride) => ride.date >= query.startDate && ride.date <= query.endDate
      )) as any)
    const read = async () => {
      const from = day('2026-07-15')
      const range = await metabolicService.getMetabolicStatesForRange(
        userId,
        from,
        day('2026-07-20')
      )
      await metabolicService.repairMetabolicChain(userId, day('2026-07-20'))
      const repaired = rows.get('2026-07-20').startingGlycogenPercentage
      const stored = rows.get('2026-07-19').endingGlycogenPercentage
      return { starts: [range.get('2026-07-20')!.startingGlycogen, repaired], stored }
    }

    const unlogged = await read()
    expect(unlogged.stored).toBeLessThan(50)
    expect(unlogged.starts).toEqual([60, 60])
    expect(await startOf('2026-07-20')).toBe(60)

    // The nightly run starts the 20th from the stored ending of the 19th
    const simulate = vi.spyOn(metabolicService, 'simulateDayCore')
    await metabolicService.finalizeDay(userId, day('2026-07-20'))
    expect(simulate.mock.calls[0]![2]).toBe(60)
    simulate.mockRestore()

    rows.clear()
    store('2026-07-19', { carbs: 100, calories: 500, lunch: [lunch()] })
    const logged = await read()
    expect(logged.stored).toBeLessThan(50)
    expect(logged.starts).toEqual([logged.stored, logged.stored])
    expect(await startOf('2026-07-20')).toBe(logged.stored)
  })

  it('neither empties nor fills the tank in a month without a log', async () => {
    const endings: number[] = []
    for (let i = 0; i < 30; i++) {
      const date = day('2026-06-20')
      date.setUTCDate(date.getUTCDate() + i)
      endings.push((await metabolicService.finalizeDay(userId, date))!.level)
    }
    expect(Math.min(...endings)).toBeGreaterThanOrEqual(50)
    expect(Math.max(...endings)).toBeLessThanOrEqual(70)
  })

  it('keeps a measured zero where it stops looking further back', async () => {
    store('2026-07-14', {
      carbs: 100,
      calories: 500,
      lunch: [lunch()],
      endingGlycogenPercentage: 0,
      endingFluidDeficit: 0
    })
    const { startingGlycogen } = await metabolicService.getMetabolicStateForDate(
      userId,
      day('2026-07-15'),
      5
    )
    expect(startingGlycogen).toBe(0)
  })
})

describe('the food of a simulated day (CW-1602)', () => {
  const ending = async (fields: object) => {
    const row = { id: 'day', date: day('2026-07-19'), ...fields }
    vi.mocked(nutritionRepository.getByDate).mockImplementation((async (_: string, date: Date) =>
      keyOf(date) === '2026-07-19' ? row : null) as any)
    const { points } = await metabolicService.getDailyTimeline(userId, row.date, 60, 0)
    return points.at(-1)!
  }

  it('counts what the app of the food states for it', async () => {
    const item = lunch({ source: 'oauth:app' })
    const statedTotals = withUploadedTotals(
      null,
      { lunch: [item] },
      { carbs: 80, calories: 400 },
      'oauth:app'
    )
    findDay.mockResolvedValue({ rawJson: { statedTotals } })
    const corrected = await ending({ carbs: 80, calories: 400, lunch: [item] })
    const plain = await ending({
      carbs: 80,
      calories: 400,
      lunch: [lunch({ carbs: 80, calories: 400 })]
    })
    expect(findDay).toHaveBeenCalledOnce()
    findDay.mockResolvedValue({ rawJson: null })
    const uncorrected = await ending({ carbs: 100, calories: 500, lunch: [item] })
    // Notes can be about the food of apps, and are not read for a day without any
    expect(findDay).toHaveBeenCalledTimes(2)
    expect(corrected).toEqual(plain)
    expect(uncorrected.carbBalance - corrected.carbBalance).toBe(20)
    expect(uncorrected.kcalBalance - corrected.kcalBalance).toBe(100)
  })

  it('keeps calories at what the app states, also at zero and for macros alone (CW-1612)', async () => {
    const carbs = 80
    const kcalOf = async (item: any, calories: number) => {
      const statedTotals = withUploadedTotals(null, { lunch: [item] }, { calories }, 'oauth:app')
      return (await ending({ carbs, calories, lunch: [item], rawJson: { statedTotals } }))
        .kcalBalance
    }
    const food = lunch({ source: 'oauth:app', carbs, calories: 400 })
    const { calories: _none, ...macros } = food
    const nothing = await kcalOf(food, 0)
    expect((await kcalOf(food, 400)) - nothing).toBe(400)
    expect(await kcalOf(macros, 0)).toBe(nothing)
    expect((await kcalOf(macros, 200)) - nothing).toBe(200)
  })

  it('counts two corrections that leave the day as it was, each at its meal (CW-1612)', async () => {
    const meals = {
      lunch: [lunch({ source: 'oauth:a', carbs: 100, calories: 500 })],
      dinner: [lunch({ id: 'd', source: 'oauth:b', carbs: 20, calories: 100, logged_at: '19:00' })]
    }
    const total = { calories: 300, carbs: 60 }
    const ofLunch = withUploadedTotals(null, { lunch: meals.lunch }, total, 'oauth:a')
    const stored = { lunch: meals.lunch, ...total, rawJson: { statedTotals: ofLunch } }
    const statedTotals = withUploadedTotals(stored, meals, total, 'oauth:b')
    store('2026-07-19', { ...meals, calories: 600, carbs: 120, rawJson: { statedTotals } })
    const { points } = await metabolicService.getDailyTimeline(userId, day('2026-07-19'), 60, 0)
    const eaten = points.filter((point) => point.eventType === 'meal').map((p) => p.eventCarbs)
    // Before them comes the breakfast that nobody logged
    expect(eaten.slice(-2)).toEqual([60, 60])
  })

  it('counts copied food on the day it is stored in, at its clock time', async () => {
    const own = await ending({ carbs: 100, calories: 500, lunch: [lunch()] })
    for (const logged_at of ['2026-07-18T12:00:00.000Z', '2026-07-20T12:00:00.000Z']) {
      expect(await ending({ carbs: 100, calories: 500, lunch: [lunch({ logged_at })] })).toEqual(
        own
      )
    }
  })
})

describe('food from after midnight that is stored in the day before (CW-1602)', () => {
  const dinner = { id: 'd', name: 'Pasta', carbs: 100, calories: 500 }
  const ending = async (key: string, logged_at: string) => {
    rows.clear()
    store('2026-07-18', { carbs: 100, calories: 500, dinner: [{ ...dinner, logged_at }] })
    const { points } = await metabolicService.getDailyTimeline(userId, day(key), 60, 0)
    return points
  }

  it('is the end of that day and feeds the next one', async () => {
    const late = '2026-07-19T00:20:00.000Z'
    const own = await ending('2026-07-18', late)
    expect(own.find((point) => point.eventType === 'meal' && point.eventCarbs === 100)).toBe(
      own.at(-1)
    )
    const next = (await ending('2026-07-19', late)).at(-1)!.carbBalance
    const atNoon = (await ending('2026-07-19', '2026-07-18T06:00:00.000Z')).at(-1)!.carbBalance
    expect(next - atNoon).toBeGreaterThan(90)
  })

  it('still counts for a session that goes on past midnight', () => {
    const at = (logged_at: string) =>
      loggedAtOnDay({ logged_at }, 'Europe/Budapest', day('2026-07-18'))!.toISOString()
    expect(at('2026-07-18T22:20:00.000Z')).toBe('2026-07-18T22:20:00.000Z')
    expect(at('2026-07-20T10:00:00.000Z')).toBe('2026-07-18T10:00:00.000Z')
  })
})

describe('the target of the live feed (CW-1602)', () => {
  const target = async (fields: object) => {
    store('2026-07-21', { carbs: 210, calories: 900, carbsGoal: 200, ...fields })
    const context = await metabolicService.getMealTargetContext(userId, day('2026-07-21'))
    return context.dailyCarbStatus
  }

  it('is calculated for a day with the goals of an import only', async () => {
    const { plan } = await metabolicService.calculateFuelingPlanForDate(userId, day('2026-07-21'), {
      persist: false
    })
    const carbs = Math.round((plan as any).dailyTotals.carbs)
    expect(carbs).toBeGreaterThan(210)
    expect(await target({})).toMatchObject({ target: carbs, reached: false })
  })

  it('stays as the athlete set it', async () => {
    expect(await target({ isManualLock: true })).toMatchObject({ target: 200, reached: true })
  })
})

describe('the open meals of a day (CW-1612)', () => {
  it('credits what the app states for its food', async () => {
    const item = lunch({ id: 'b', source: 'oauth:app', carbs: 80, calories: 400 })
    const breakfast = [{ ...item, logged_at: '2026-07-21T07:00:00.000Z' }]
    const statedTotals = withUploadedTotals(null, { breakfast }, { carbs: 40 }, 'oauth:app')
    const carbsIn = async (carbs: number, rawJson: object | null) => {
      store('2026-07-21', { breakfast, carbs, calories: 400, rawJson })
      const context = await metabolicService.getMealTargetContext(userId, day('2026-07-21'))
      return context.windowProgress.reduce((sum: number, w: any) => sum + w.actualCarbs, 0)
    }
    expect(await carbsIn(80, null)).toBe(80)
    expect(await carbsIn(40, { statedTotals })).toBe(40)
  })
})
