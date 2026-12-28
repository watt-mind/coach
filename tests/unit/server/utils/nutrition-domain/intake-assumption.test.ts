import { describe, expect, it } from 'vitest'
import {
  calculateEnergyTimeline,
  hasLoggedNutritionData,
  simulateEnergyDay
} from '../../../../../server/utils/nutrition-domain/metabolic-simulation'
import { summariseIntakeConfidence } from '../../../../../server/utils/nutrition/intake-confidence'

const TIMEZONE = 'UTC'
const DATE = '2026-07-22'
const PAST_NOW = new Date(`${DATE}T23:59:00Z`)

const settings = {
  weight: 80,
  bmr: 1700,
  metabolicFloor: 0.6,
  fuelState1Min: 2.5,
  mealPattern: [
    { name: 'Breakfast', time: '07:00' },
    { name: 'Lunch', time: '12:00' },
    { name: 'Dinner', time: '19:00' }
  ]
}

function run(record: any = {}, workouts: any[] = [], now: Date = PAST_NOW) {
  return calculateEnergyTimeline(
    { date: DATE, carbsGoal: 300, ...record },
    workouts,
    settings,
    TIMEZONE,
    undefined,
    { startingGlycogenPercentage: 60, startingFluidDeficit: 0, now }
  )
}

const endLevel = (points: any[]) => points[points.length - 1].level

describe('intake on days with nothing logged', () => {
  it('does not model the athlete as having fasted', () => {
    // Previously a past day with no logs took no intake at all, so it drained toward empty. Against
    // production that bottomed out half of every training day.
    const points = run()
    expect(endLevel(points)).toBeGreaterThan(30)
  })

  it('does not top the tank up either', () => {
    // Assuming the full plan target every day pinned 31% of production intervals at 100%.
    const points = run()
    expect(endLevel(points)).toBeLessThan(100)
  })

  it('leaves a rest day roughly where it started', () => {
    // No information should mean no movement: an unlogged rest day is modelled at energy balance.
    const points = run()
    expect(endLevel(points)).toBeGreaterThan(50)
    expect(endLevel(points)).toBeLessThan(72)
  })

  it('still lets a hard session show as a cost', () => {
    const withSession = run({}, [
      {
        id: 'w1',
        title: 'Long Ride',
        type: 'Ride',
        date: new Date(`${DATE}T00:00:00Z`),
        startTime: new Date(`${DATE}T09:00:00Z`),
        durationSec: 4 * 3600,
        workIntensity: 0.85
      }
    ])

    const restDay = run()
    const sessionMin = Math.min(...withSession.map((p) => p.level))
    const restMin = Math.min(...restDay.map((p) => p.level))

    expect(sessionMin).toBeLessThan(restMin)
  })

  it('marks the day as assumed rather than measured', () => {
    expect(run()[0]!.intakeProvenance).toBe('assumed')
  })
})

describe('intake provenance', () => {
  it('marks a day with logged food as measured', () => {
    const points = run({
      breakfast: [{ name: 'Oats', carbs: 80, calories: 400, logged_at: `${DATE}T07:00:00Z` }]
    })
    expect(points[0]!.intakeProvenance).toBe('logged')
  })

  it('marks a future day as projected', () => {
    const points = run({}, [], new Date(`${DATE}T00:00:00Z`))
    expect(points[0]!.intakeProvenance).toBe('projected')
  })
})

describe('summariseIntakeConfidence', () => {
  const day = (dateKey: string, intakeProvenance: string) => ({ dateKey, intakeProvenance }) as any

  it('reports a curve built mostly on the plan as inferred', () => {
    const points = [
      day('2026-07-18', 'assumed'),
      day('2026-07-19', 'assumed'),
      day('2026-07-20', 'assumed'),
      day('2026-07-21', 'assumed'),
      day('2026-07-22', 'logged')
    ]
    const confidence = summariseIntakeConfidence(points)

    expect(confidence.measuredDays).toBe(1)
    expect(confidence.totalDays).toBe(5)
    expect(confidence.level).toBe('inferred')
  })

  it('reports a well-logged curve as measured', () => {
    const points = [day('2026-07-20', 'logged'), day('2026-07-21', 'logged')]
    expect(summariseIntakeConfidence(points).level).toBe('measured')
  })

  it('reports a mixed curve as partial', () => {
    const points = [
      day('2026-07-20', 'logged'),
      day('2026-07-21', 'assumed'),
      day('2026-07-22', 'assumed')
    ]
    expect(summariseIntakeConfidence(points).level).toBe('partial')
  })

  it('handles an empty curve without dividing by zero', () => {
    const confidence = summariseIntakeConfidence([])
    expect(confidence.level).toBe('unknown')
    expect(confidence.ratio).toBe(0)
  })
})

describe('meal markers on the chart', () => {
  it('marks an assumed meal so charts can draw it apart from a logged one', () => {
    const mealPoint = run().find((p) => p.eventType === 'meal')
    expect(mealPoint).toBeTruthy()
    expect(mealPoint!.eventProvenance).toBe('assumed')
  })

  it('marks a logged meal as logged', () => {
    const points = run({
      breakfast: [{ name: 'Oats', carbs: 80, calories: 400, logged_at: `${DATE}T07:00:00Z` }]
    })
    const mealPoint = points.find((p) => p.eventType === 'meal')

    expect(mealPoint).toBeTruthy()
    expect(mealPoint!.eventProvenance).toBe('logged')
  })

  it('leaves points without a meal marker unlabelled', () => {
    const quiet = run().find((p) => !p.eventType)
    expect(quiet?.eventProvenance).toBeUndefined()
  })
})

describe('planned rows that are not exercise', () => {
  it.each([
    { type: 'Note', durationSec: 0 },
    { type: 'Note', durationSec: null },
    { type: null, category: 'Note' },
    { type: 'Ride', durationSec: 0 }
  ])('changes nothing for %o', (row) => {
    const note = { title: 'Pack', date: new Date(`${DATE}T00:00:00Z`), startTime: '09:00', ...row }
    expect(run({}, [note])).toEqual(run())
  })
})

describe('day totals without items', () => {
  const kcal = (points: any[]) => points.at(-1).kcalBalance
  const carbs = (points: any[]) => points.at(-1).carbBalance
  // Food in the only way that leaves nothing to assume, so the difference is what was credited
  const oats = { name: 'Rice', carbs: 60, calories: 240, logged_at: `${DATE}T07:00:00Z` }
  const names = (points: any[]) => points.map((p) => p.event).filter(Boolean)

  it('uses the recorded amount instead of assumed meals', () => {
    const points = run({ calories: 2400, carbs: 300 })
    const more = run({ calories: 2800, carbs: 400 })

    expect(names(points).every((name) => name.includes('Logged total'))).toBe(true)
    expect(points[0]!.intakeProvenance).toBe('logged')
    expect(carbs(more) - carbs(points)).toBeGreaterThan(60)
    expect(kcal(more)).toBeGreaterThan(kcal(points))
  })

  it('counts items and the rest of the total once', () => {
    const scalar = run({ calories: 1200, carbs: 150 })
    const mixed = run({ calories: 1200, carbs: 150, breakfast: [oats] })

    expect(Math.abs(kcal(mixed) - kcal(scalar))).toBeLessThan(30)
    expect(Math.abs(carbs(mixed) - carbs(scalar))).toBeLessThan(10)
  })

  it('assumes no carbohydrate next to a total that was mostly fat and protein', () => {
    const points = run({ calories: 2000, carbs: 60, fat: 150, breakfast: [oats] })
    expect(names(points).some((name) => name.startsWith('Assumed'))).toBe(false)
  })

  it('changes nothing when the items make up the total', () => {
    expect(run({ calories: 240, carbs: 60, breakfast: [oats] })).toEqual(run({ breakfast: [oats] }))
  })

  it('keeps the meals still to come today', () => {
    const now = new Date(`${DATE}T10:00:00Z`)
    const points = run({ calories: 400, carbs: 60 }, [], now)

    expect(names(points)).toEqual([
      'Logged total (estimated time)',
      'Planned Lunch',
      'Planned Dinner'
    ])
  })

  it('credits the total in the breakdown when water was logged too', () => {
    const water = { name: 'Water', entryType: 'HYDRATION', carbs: 0, fluidMl: 250 }
    const state = (record: object) =>
      simulateEnergyDay({ date: DATE, ...record }, [], settings, TIMEZONE, undefined, {
        now: PAST_NOW
      }).explain(96).replenishment

    // The part of dinner that is still digested at midnight is missing
    expect(state({ carbs: 300 }).actualCarbs).toBeGreaterThan(280)
    expect(state({ carbs: 300 }).notLogged).toBe(0)
    expect(state({ carbs: 300, snacks: [water] })).toEqual(state({ carbs: 300 }))
  })
})

describe('water before a ride', () => {
  const window = (type: string, time: string, targetCarbs: number) => ({
    type,
    startTime: `${DATE}T${time}:00Z`,
    targetCarbs
  })
  const fuelingPlan = {
    windows: [window('PRE_WORKOUT', '07:00', 80), window('INTRA_WORKOUT', '09:00', 120)]
  }
  const at = new Date(`${DATE}T08:30:00Z`)
  const drink = (extra: object) => ({
    name: 'Water',
    fluidMl: 500,
    calories: 0,
    carbs: 0,
    logged_at: at.toISOString(),
    ...extra
  })
  const meals = (record: object) =>
    run({ fuelingPlan, ...record }, [], at)
      .map((p) => p.event)
      .filter((name) => name?.includes('WORKOUT'))

  it.each([
    ['a hydration entry', { snacks: [drink({ entryType: 'HYDRATION' })] }],
    ['a coffee entry', { snacks: [drink({ entryType: 'HYDRATION', calories: 5 })] }],
    ['water with breakfast', { breakfast: [drink({})] }]
  ])('keeps the carbohydrate of the ride after %s', (_label, record) => {
    expect(meals(record)).toEqual(['Assumed PRE_WORKOUT', 'Planned INTRA_WORKOUT'])
    expect(run(record)[0]!.intakeProvenance).toBe('assumed')
  })

  it('still lets food stand for the meal, but not for the food during the ride', () => {
    expect(meals({ snacks: [drink({ name: 'Bar', carbs: 40, calories: 200 })] })).toEqual([
      'Planned INTRA_WORKOUT'
    ])
  })
})

describe('food logged during a long ride (CW-1480)', () => {
  const window = (type: string, start: string, end: string, targetCarbs: number) => ({
    type,
    windowKey: `${type}#1`,
    startTime: `${DATE}T${start}:00Z`,
    endTime: `${DATE}T${end}:00Z`,
    targetCarbs
  })
  const fuelingPlan = { windows: [window('INTRA_WORKOUT', '10:00', '15:00', 300)] }
  const drink = (time: string, carbs: number) => ({
    name: 'Mix',
    carbs,
    calories: carbs * 4,
    logged_at: `${DATE}T${time}:00Z`
  })
  const meals = (snacks: object[], now = PAST_NOW) =>
    run({ fuelingPlan, snacks }, [], now)
      .filter((p) => p.eventType === 'meal')
      .map((p) => [p.time, p.event, p.eventCarbs])

  it.each(['10:15', '12:30', '14:45'])('stands for the plan when logged at %s', (time) => {
    expect(meals([drink(time, 300)])).toEqual([[time, 'Mix', 300]])
  })

  it('keeps the rest of the plan for a ride that is still going on', () => {
    expect(meals([drink('12:30', 100)], new Date(`${DATE}T13:00:00Z`))).toEqual([
      ['12:30', 'Mix', 100],
      ['13:00', 'Planned INTRA_WORKOUT', 200]
    ])
    expect(meals([drink('12:30', 100)])).toEqual([['12:30', 'Mix', 100]])
  })
})

describe('hasLoggedNutritionData', () => {
  it('does not take water for food', () => {
    const water = { name: 'Water', entryType: 'HYDRATION', carbs: 0, water_ml: 250 }
    expect(hasLoggedNutritionData({ snacks: [water] })).toBe(false)
    expect(hasLoggedNutritionData({ snacks: [{ name: 'Water', fluidMl: 250 }] })).toBe(false)
    expect(hasLoggedNutritionData({ snacks: [{ ...water, carbs: 30 }] })).toBe(true)
    expect(hasLoggedNutritionData({ snacks: [water], lunch: [{ name: 'Rice' }] })).toBe(true)
  })
})

describe('food around midnight and around a ride (CW-1485)', () => {
  const names = (points: any[]) => points.flatMap((p) => p.event ?? [])

  it('does not plan food again that was logged before midnight', () => {
    const window = {
      type: 'PRE_WORKOUT',
      startTime: '2026-07-21T23:00:00Z',
      endTime: `${DATE}T00:30:00Z`,
      targetCarbs: 60
    }
    const now = new Date('2026-07-21T23:45:00Z')
    const dayBefore = simulateEnergyDay(
      {
        date: '2026-07-21',
        carbsGoal: 300,
        snacks: [{ name: 'Bread', carbs: 60, logged_at: '2026-07-21T23:30:00Z' }]
      },
      [],
      settings,
      TIMEZONE,
      undefined,
      { now }
    )
    const next = simulateEnergyDay(
      { date: DATE, carbsGoal: 300, fuelingPlan: { windows: [window] } },
      [],
      settings,
      TIMEZONE,
      undefined,
      { now, carryOver: dayBefore.carryOver }
    )
    expect(names(next.points).filter((name) => name.includes('PRE_WORKOUT'))).toEqual([])
  })

  it('keeps the food and drink of a ride after a snack before it', () => {
    const fuelingPlan = {
      windows: [
        {
          type: 'INTRA_WORKOUT',
          startTime: `${DATE}T09:00:00Z`,
          endTime: `${DATE}T11:00:00Z`,
          targetCarbs: 120,
          targetFluid: 1600
        }
      ]
    }
    const gel = (time: string, carbs = 30) => ({
      name: 'Gel',
      carbs,
      logged_at: `${DATE}T${time}:00Z`
    })
    const during = (snacks: any[]) =>
      run({ fuelingPlan, snacks }, [], new Date(`${DATE}T09:15:00Z`)).find((p) =>
        p.event?.includes('INTRA_WORKOUT')
      )
    const untouched = during([])!
    expect(during([gel('08:45')])).toMatchObject({
      eventCarbs: untouched.eventCarbs,
      eventFluid: untouched.eventFluid
    })
    // All of the carbohydrate at once leaves the drinks
    const fed = run({ fuelingPlan, snacks: [gel('09:05', 120)] }, [], new Date(`${DATE}T09:15:00Z`))
    expect(fed.reduce((sum, p) => sum + (p.eventFluid ?? 0), 0)).toBe(1600)
    // With the drinks taken too, nothing is left to plan
    const drink = { ...gel('09:10', 0), name: 'Water', water_ml: 1600 }
    expect(during([gel('09:05', 120), drink])).toBeUndefined()
  })

  it('takes a goal of zero as zero', () => {
    const points = run(
      { carbsGoal: 0, fuelingPlan: { windows: [] } },
      [],
      new Date(`${DATE}T05:00:00Z`)
    )
    expect(names(points)).toEqual([])
  })
})
