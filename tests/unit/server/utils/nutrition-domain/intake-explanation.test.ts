import { describe, expect, it } from 'vitest'

import { simulateEnergyDay } from '../../../../../server/utils/nutrition-domain/metabolic-simulation'

const settings = { bmr: 1600, weight: 75, mealPattern: [] }

const day = (date: string, extra: Record<string, unknown> = {}) => ({
  date: new Date(`${date}T00:00:00Z`),
  carbsGoal: 300,
  breakfast: [],
  lunch: [],
  dinner: [],
  snacks: [],
  ...extra
})

const food = (at: string, carbs: number, extra: Record<string, unknown> = {}) => ({
  name: 'Gel',
  carbs,
  calories: carbs * 4,
  logged_at: at,
  absorptionType: 'RAPID',
  ...extra
})

const window = (type: string, from: string, to: string, targetCarbs = 60) => ({
  type,
  startTime: `2026-07-21T${from}:00.000Z`,
  endTime: `2026-07-21T${to}:00.000Z`,
  targetCarbs
})

/** The plan's meals that the simulation still puts into the day, by window type. */
const plannedMeals = (windows: any[], snacks: any[]) => {
  const { points } = simulateEnergyDay(
    day('2026-07-21', { snacks, fuelingPlan: { windows } }),
    [],
    settings,
    'UTC',
    undefined,
    { now: new Date('2026-07-21T07:00:00Z') }
  )
  return points.flatMap((point) => point.event?.match(/Planned [A-Z]+_WORKOUT/g) ?? [])
}

describe('logged food in the simulation', () => {
  it('counts an item without calories once next to the day total', () => {
    const record = day('2026-07-21', {
      calories: 100,
      carbs: 25,
      breakfast: [{ name: 'Toast', carbs: 25, logged_at: '2026-07-21T07:30:00.000Z' }]
    })

    const { points } = simulateEnergyDay(record, [], settings, 'UTC', undefined, {
      now: new Date('2026-07-21T07:45:00Z')
    })

    const carbs = points.reduce((sum, point) => sum + (point.eventCarbs ?? 0), 0)
    // The toast and the two meals still to come
    expect(carbs).toBe(25 + 200)
  })

  it('does not take food eaten during a session for the recovery meal', () => {
    const windows = [
      window('INTRA_WORKOUT', '08:00', '10:00', 120),
      window('POST_WORKOUT', '10:00', '11:00')
    ]

    expect(plannedMeals(windows, [food('2026-07-21T09:55:00.000Z', 40)])).toContain(
      'Planned POST_WORKOUT'
    )
  })

  it('counts food between two sessions for one of them', () => {
    const windows = [
      window('POST_WORKOUT', '10:00', '11:00'),
      window('PRE_WORKOUT', '12:00', '13:00')
    ]

    expect(plannedMeals(windows, [food('2026-07-21T11:45:00.000Z', 40)])).toEqual([
      'Planned POST_WORKOUT'
    ])
  })
})

describe('the explanation of the tank level', () => {
  const simulate = (date: string, timezone: string, record = day(date), workouts: any[] = []) =>
    simulateEnergyDay(record, workouts, settings, timezone, undefined, {
      startingGlycogenPercentage: 50,
      now: new Date(`${date}T23:59:00Z`)
    })

  it('starts from a whole percentage without a known level', () => {
    const floor = { ...settings, metabolicFloor: 0.55 }
    const { explain } = simulateEnergyDay(day('2026-07-21'), [], floor, 'UTC')
    expect(explain(0).midnightBaseline).toBe(55)
  })

  it('ends a day at its own end', () => {
    const { points, explain } = simulate('2026-07-21', 'UTC')

    // 1600 kcal x 1.2 / 3 / 4 = 160 g of 600 g
    expect(explain(points.length - 1).restingMetabolism).toBe(27)
  })

  it.each([
    ['2026-03-29', 92],
    ['2026-10-25', 100]
  ])('follows the length of %s when the clocks change', (date, quarters) => {
    const { points, explain } = simulate(date, 'Europe/Budapest')

    expect(points).toHaveLength(quarters + 1)
    expect(explain(quarters).restingMetabolism).toBe(Math.round(((quarters / 96) * 160) / 6))
  })

  it('includes what was eaten the evening before and is still being digested', () => {
    const dinner = food('2026-07-20T23:30:00.000Z', 100, { absorptionType: 'BALANCED' })
    const evening = simulate('2026-07-20', 'UTC', day('2026-07-20', { dinner: [dinner] }))

    const { explain } = simulateEnergyDay(
      day('2026-07-21', { carbsGoal: 0 }),
      [],
      settings,
      'UTC',
      undefined,
      { carryOver: evening.carryOver, now: new Date('2026-07-21T02:00:00Z') }
    )

    const { replenishment } = explain(8)
    expect(replenishment.actualCarbs).toBeCloseTo(100 * (1 - 13 * Math.exp(-4)), 0)
    expect(replenishment.value).toBe(13)
    expect(replenishment.notLogged).toBe(0)
  })

  it('adds up to the level of the same point', () => {
    const record = day('2026-07-21', { lunch: [food('2026-07-21T12:00:00.000Z', 90)] })
    const ride = { title: 'Ride', date: new Date('2026-07-21T15:00:00Z'), durationSec: 3600 }
    const { points, explain } = simulate('2026-07-21', 'UTC', record, [ride])

    const { midnightBaseline, replenishment, depletion, restingMetabolism } = explain(64)
    const trained = depletion.reduce((sum, session) => sum + session.value, 0)

    expect(depletion).toMatchObject([{ title: 'Ride', durationMin: 60 }])
    const eaten = replenishment.value + replenishment.notLogged
    const total = midnightBaseline + eaten - trained - restingMetabolism!
    expect(Math.abs(total - points[64]!.level)).toBeLessThanOrEqual(1)
  })

  it('does not count assumed meals as logged food', () => {
    const record = day('2026-07-21', {
      breakfast: [food('2026-07-21T08:00:00.000Z', 60, { mealChosen: true })]
    })
    const pattern = { mealPattern: ['08:00', '13:00'].map((time) => ({ name: time, time })) }
    const replenishmentOf = (stored: any) =>
      simulateEnergyDay(stored, [], { ...settings, ...pattern }, 'UTC', undefined, {
        now: new Date('2026-07-21T23:59:00Z')
      }).explain(96).replenishment

    const unlogged = replenishmentOf(day('2026-07-21'))
    expect(unlogged).toMatchObject({ value: 0, actualCarbs: 0 })
    expect(unlogged.notLogged).toBeGreaterThan(20)

    const logged = replenishmentOf(record)
    expect(logged.actualCarbs).toBeCloseTo(60, 0)
    expect(logged.value).toBe(10)
    expect(logged.notLogged).toBeGreaterThan(5)
  })

  it('explains the carbohydrate assumed for an upload of calories alone as not logged', () => {
    const record = day('2026-07-21', { calories: 1600 })
    const { points, explain } = simulate('2026-07-21', 'UTC', record)
    const { midnightBaseline, replenishment, restingMetabolism } = explain(64)

    expect(replenishment).toMatchObject({ value: 0, actualCarbs: 0 })
    expect(replenishment.notLogged).toBeGreaterThan(20)
    // The assumed carbohydrate still fills the tank
    const total = midnightBaseline + replenishment.notLogged - restingMetabolism!
    expect(Math.abs(total - points[64]!.level)).toBeLessThanOrEqual(1)
  })
})
