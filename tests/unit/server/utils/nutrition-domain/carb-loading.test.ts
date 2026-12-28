import { describe, expect, it } from 'vitest'
import {
  carbsToLoadAhead,
  loadCarbs,
  loadCarbsForRace,
  raceLoadingTarget
} from '../../../../../server/utils/nutrition-domain/carb-loading'

const WEIGHT = 70 // at most 140 g per meal
const meal = (targetCarbs: number, extra: object = {}) => ({
  type: 'DAILY_BASE',
  startTime: '2026-02-13T12:00:00.000Z',
  endTime: '2026-02-13T13:00:00.000Z',
  targetCarbs,
  ...extra
})
const day = (windows: object[], unplacedCarbs = 0) =>
  ({ windows, dailyTotals: { carbs: 200, calories: 1500, unplacedCarbs } }) as any

describe('carbsToLoadAhead', () => {
  it('fills the days in between first', () => {
    const big = day([meal(140)], 300)
    expect(carbsToLoadAhead([big], WEIGHT)).toBe(300)
    expect(carbsToLoadAhead([day([meal(60), meal(100)]), big], WEIGHT)).toBe(180)
    expect(carbsToLoadAhead([day([meal(0), meal(0), meal(0)]), big], WEIGHT)).toBe(0)
  })

  it('has nothing to move without a big day', () => {
    expect(carbsToLoadAhead([day([meal(60)]), day([meal(60)])], WEIGHT)).toBe(0)
  })
})

describe('loadCarbs', () => {
  const now = new Date('2026-02-13T04:00:00.000Z')
  const over = meal(60, { endTime: '2026-02-13T03:30:00.000Z' })
  const plan = day([
    over,
    meal(10, { maxCarbs: 10 }),
    meal(60, { targetKcal: 410 }),
    meal(90, { type: 'INTRA_WORKOUT' })
  ])

  it('loads into meals to come that may grow, without changing the given plan', () => {
    const before = structuredClone(plan)
    const loaded = loadCarbs(plan, 80, WEIGHT, now)

    expect(loaded.windows.map((w: any) => w.targetCarbs)).toEqual([60, 10, 140, 90])
    expect(loaded.windows[2]).toMatchObject({
      targetKcal: 410 + 80 * 4,
      advice: 'Carb loading: extra carbohydrate moved here for a big day ahead.'
    })
    expect(loaded.dailyTotals).toMatchObject({ carbs: 280, calories: 1820 })
    expect(plan).toEqual(before)
  })

  it('counts the same for the day after its first meals', () => {
    const morning = loadCarbs(plan, 100, WEIGHT, new Date('2026-02-13T00:00:00.000Z'))
    expect(loadCarbs(plan, 100, WEIGHT, now).dailyTotals).toEqual(morning.dailyTotals)
  })
})

describe('loading for a race (CW-1480)', () => {
  const now = new Date('2026-02-13T04:00:00.000Z')
  const race = { isRace: true, durationSec: 7200 }

  it('starts two days before a race that is long enough', () => {
    expect(raceLoadingTarget([[race]], 45)).toBe(360)
    expect(raceLoadingTarget([[], [race]], 45)).toBe(360)
    // The legs of a triathlon are short, the race is not
    const leg = { isRace: true, durationSec: 3600, raceDurationSec: 3 * 3600 }
    expect(raceLoadingTarget([[leg, leg]], 45)).toBe(360)
    expect(raceLoadingTarget([[], [], [race]], 45)).toBe(0)
    expect(raceLoadingTarget([[{ ...race, durationSec: 3600 }]], 45)).toBe(0)
    expect(raceLoadingTarget([[{ ...race, isRace: false }]], 45)).toBe(0)
  })

  it('stays within the range for hard days', () => {
    expect(raceLoadingTarget([[race]], 45, 6)).toBe(270)
  })

  it('raises the day to the target, as far as its meals can hold it', () => {
    const plan = day([meal(50), meal(50), meal(50), meal(50)])
    const loaded = loadCarbsForRace(plan, 560, WEIGHT, now)
    expect(loaded.dailyTotals.carbs).toBe(560)
    expect(loaded.dailyTotals.calories).toBe(2240)
    expect(loadCarbsForRace(plan, 150, WEIGHT, now)).toBe(plan)

    const short = loadCarbsForRace(day([meal(100), meal(100)]), 560, WEIGHT, now)
    expect(short.dailyTotals.carbs).toBe(280)
    expect(short.notes![0]).toContain('280g of carbohydrate')
  })
})
