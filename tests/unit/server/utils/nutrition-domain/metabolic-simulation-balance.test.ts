import { describe, expect, it } from 'vitest'
import {
  calculateEnergyTimeline,
  INTERVAL_CARB_ABSORPTION_CAP_G,
  simulateEnergyDay,
  WORKOUT_DRAIN_MULTIPLIER
} from '../../../../../server/utils/nutrition-domain/metabolic-simulation'

const TIMEZONE = 'UTC'
const DATE = '2026-07-22'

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

function timeline(
  record: any,
  workouts: any[] = [],
  options: any = {},
  settingsOverride: any = {}
) {
  return calculateEnergyTimeline(
    { date: DATE, carbsGoal: 500, ...record },
    workouts,
    { ...settings, ...settingsOverride },
    TIMEZONE,
    undefined,
    {
      startingGlycogenPercentage: 80,
      startingFluidDeficit: 0,
      now: new Date(`${DATE}T23:59:00Z`),
      ...options
    }
  )
}

describe('energy timeline carbohydrate and calorie balance', () => {
  it('holds back calories for carbohydrate the gut could not absorb', () => {
    // Resting drain is switched off so the balances are pure intake, and the meal is far larger
    // than one interval can absorb so the cap has to bite.
    const huge = timeline(
      {
        breakfast: [
          {
            name: 'Huge Meal',
            carbs: 400,
            calories: 1600,
            logged_at: `${DATE}T07:00:00Z`,
            absorptionType: 'RAPID'
          }
        ]
      },
      [],
      {},
      {
        // Negligible rather than zero: `bmr: 0` falls through `settings?.bmr || 1600`.
        bmr: 1,
        // A single slot, filled by the logged meal, so no assumed meals are added on top of it.
        mealPattern: [{ name: 'Breakfast', time: '07:00' }]
      }
    )

    // An hour in, the cap has clearly bitten: at most 90g (4 intervals x 22.5g) can have cleared
    // the gut so far, far short of what a RAPID curve would otherwise have released for a 400g meal.
    const oneHourIn = huge.find((p) => p.time === '08:00')!
    const carbsIn = oneHourIn.carbBalance
    const kcalIn = oneHourIn.kcalBalance

    expect(carbsIn).toBeGreaterThan(0)
    expect(carbsIn).toBeLessThan(400) // the cap withheld some of it

    // The meal is 4 kcal per gram. Calories must be credited only for carbohydrate that was
    // actually taken up: before, the cap limited grams while the full calorie load went through,
    // which pushed this ratio far above 4.
    const kcalPerGram = kcalIn / carbsIn
    expect(kcalPerGram).toBeGreaterThan(3.5)
    expect(kcalPerGram).toBeLessThan(4.5)
  })

  it('defers what the gut cap held back into later intervals instead of discarding it', () => {
    // Same oversized single meal as above. The cap can only hold back roughly 90g/hour, so a lone
    // 400g meal logged first thing in the morning has more than enough of the day left to clear the
    // gut in full - it should all show up by the end of the day, not just the fraction one interval
    // could take up front.
    const huge = timeline(
      {
        breakfast: [
          {
            name: 'Huge Meal',
            carbs: 400,
            calories: 1600,
            logged_at: `${DATE}T07:00:00Z`,
            absorptionType: 'RAPID'
          }
        ]
      },
      [],
      {},
      {
        bmr: 1,
        mealPattern: [{ name: 'Breakfast', time: '07:00' }]
      }
    )

    const last = huge[huge.length - 1]!

    // Previously: whatever a single interval's cap withheld was gone for good, so the day-end total
    // came out well short of the 400g actually eaten. Deferred to later windows, it should recover
    // essentially all of it well before midnight.
    expect(last.carbBalance).toBeGreaterThanOrEqual(399)
    expect(last.kcalBalance).toBeGreaterThanOrEqual(4 * 399)

    // The running total should also never fall as it moves from one capped interval to the next -
    // deferral means nothing already credited is later taken back.
    for (let i = 1; i < huge.length; i++) {
      expect(huge[i]!.carbBalance).toBeGreaterThanOrEqual(huge[i - 1]!.carbBalance)
    }
  })

  it('caps absorption per interval', () => {
    const points = timeline({
      breakfast: [
        {
          name: 'Huge Meal',
          carbs: 400,
          calories: 1600,
          logged_at: `${DATE}T07:00:00Z`,
          absorptionType: 'RAPID'
        }
      ]
    })

    // No single step may gain more than the cap allows, after the resting drain is accounted for.
    for (let i = 1; i < points.length; i++) {
      const gain = points[i]!.carbBalance - points[i - 1]!.carbBalance
      expect(gain).toBeLessThanOrEqual(INTERVAL_CARB_ABSORPTION_CAP_G + 1)
    }
  })

  it('drains calories and carbohydrate at the same uplift during a session', () => {
    const workout = [
      {
        id: 'w1',
        title: 'Hard Ride',
        type: 'Ride',
        date: new Date(`${DATE}T00:00:00Z`),
        startTime: new Date(`${DATE}T09:00:00Z`),
        durationSec: 2 * 3600,
        workIntensity: 0.8
      }
    ]

    // Both days log a zero-carb meal in the only slot, so neither picks up assumed intake and the
    // difference between them is purely the session's drain.
    const noIntake = {
      breakfast: [{ name: 'Water', carbs: 0, calories: 0, logged_at: `${DATE}T07:00:00Z` }]
    }
    const onePattern = { mealPattern: [{ name: 'Breakfast', time: '07:00' }] }

    const withWorkout = timeline(noIntake, workout, {}, onePattern)
    const restDay = timeline(noIntake, [], {}, onePattern)

    const carbDelta =
      restDay[restDay.length - 1]!.carbBalance - withWorkout[withWorkout.length - 1]!.carbBalance
    const kcalDelta =
      restDay[restDay.length - 1]!.kcalBalance - withWorkout[withWorkout.length - 1]!.kcalBalance

    expect(carbDelta).toBeGreaterThan(0)
    expect(kcalDelta).toBeGreaterThan(0)

    // The session's calorie cost should track its carbohydrate cost at roughly 4 kcal/g scaled by
    // the 0.8 carbohydrate share the drain model assumes. Previously the calorie side omitted the
    // 1.25 uplift entirely, so this ratio came out a quarter too low.
    const impliedKcalPerGram = kcalDelta / carbDelta
    expect(impliedKcalPerGram).toBeGreaterThan(4)
    expect(impliedKcalPerGram).toBeLessThan(6)
  })

  it('no longer stacks a separate uplift on the drain table', () => {
    // The 1.25 was folded into the anchors, so the table is now the single source of truth.
    expect(WORKOUT_DRAIN_MULTIPLIER).toBe(1)
  })

  it('never lets the tank leave the 0-100 range', () => {
    const points = timeline(
      {
        breakfast: [{ name: 'Big', carbs: 600, calories: 2400, logged_at: `${DATE}T07:00:00Z` }]
      },
      [
        {
          id: 'w1',
          title: 'Monster',
          type: 'Ride',
          date: new Date(`${DATE}T00:00:00Z`),
          startTime: new Date(`${DATE}T10:00:00Z`),
          durationSec: 6 * 3600,
          workIntensity: 0.95
        }
      ]
    )

    for (const point of points) {
      expect(point.level).toBeGreaterThanOrEqual(0)
      expect(point.level).toBeLessThanOrEqual(100)
      expect(point.fluidDeficit).toBeGreaterThanOrEqual(0)
    }
  })
})

describe('one simulated day (CW-1290)', () => {
  // No slot left to assume anything for, so only what a test puts in moves the balance
  const quiet = { ...settings, bmr: 1, mealPattern: [{ name: 'Lunch', time: '12:00' }] }
  const run = (date: string, record: object, workouts: object[] = [], options: object = {}) =>
    simulateEnergyDay({ date, carbsGoal: 1, ...record }, workouts, quiet, TIMEZONE, undefined, {
      startingGlycogenPercentage: 50,
      now: new Date('2026-08-01T00:00:00Z'),
      ...options
    })
  const last = (day: ReturnType<typeof run>) => day.points[day.points.length - 1]!

  it('hands a ride over midnight to the next day, each part counted once', () => {
    const ride = (start: string) => ({
      type: 'Ride',
      date: start,
      durationSec: 7200,
      intensity: 0.75
    })
    const whole = run('2026-07-22', {}, [ride('2026-07-22T15:00:00Z')])
    const first = run('2026-07-22', {}, [ride('2026-07-22T23:00:00Z')])
    const second = run('2026-07-23', {}, [], { carryOver: first.carryOver })
    const idle = last(run('2026-07-22', {})).carbBalance
    const drained = (day: ReturnType<typeof run>) => idle - last(day).carbBalance

    expect(first.carryOver.workouts).toHaveLength(1)
    expect(Math.abs(drained(first) - drained(second))).toBeLessThanOrEqual(2)
    expect(Math.abs(drained(first) + drained(second) - drained(whole))).toBeLessThanOrEqual(2)
  })

  it('gives a planned recovery meal after midnight up for the logged one', () => {
    const at = '2026-07-23T02:00:00Z'
    const recovery = { type: 'POST_WORKOUT', windowKey: 'POST_WORKOUT#1', startTime: at }
    const first = run('2026-07-22', {
      fuelingPlan: { windows: [{ ...recovery, endTime: '2026-07-23T03:00:00Z', targetCarbs: 80 }] }
    })
    const recoveries = (record: object) =>
      run('2026-07-23', record, [], { carryOver: first.carryOver })
        .points.filter((p) => p.time === '02:00')
        .map((p) => p.event)
    const logged = (extra: object) => ({ snacks: [{ name: 'Shake', logged_at: at, ...extra }] })

    expect(first.carryOver.meals).toHaveLength(1)
    expect(recoveries({})).toEqual(['Assumed POST_WORKOUT'])
    expect(recoveries(logged({ carbs: 80, calories: 400 }))).toEqual(['Shake'])
    expect(recoveries(logged({ carbs: 0, fluidMl: 300 }))[0]).toContain('Assumed POST_WORKOUT')
  })

  it('counts the hours of a ride after midnight as exercise for the fluid debt', () => {
    const night = {
      type: 'Ride',
      date: '2026-07-22T21:00:00Z',
      durationSec: 5 * 3600,
      intensity: 0.75
    }
    const first = run('2026-07-22', {}, [night])
    const { points } = run('2026-07-23', {}, [], {
      carryOver: first.carryOver,
      startingFluidDeficit: 2000
    })
    const debt = (time: string) => points.find((p) => p.time === time)!.fluidDeficit
    const sweat = first.carryOver.workouts[0]!.drainFluidPerInterval * 8

    expect(Math.abs(debt('02:00') - 2000 - sweat)).toBeLessThan(10)
    expect(debt('03:00')).toBeLessThan(debt('02:00') - 90)
  })

  it('digests a late meal on into the next day, without losing or repeating any of it', () => {
    const late = run('2026-07-22', {
      dinner: [{ name: 'Pasta', carbs: 120, calories: 480, logged_at: '2026-07-22T23:30:00Z' }]
    })
    const next = run('2026-07-23', {}, [], { carryOver: late.carryOver })
    const idle = last(run('2026-07-22', {})).carbBalance
    const absorbed = [late, next].map((day) => last(day).carbBalance - idle)

    expect(absorbed[1]).toBeGreaterThan(absorbed[0]!)
    expect(Math.abs(absorbed[0]! + absorbed[1]! - 120)).toBeLessThanOrEqual(3)
    expect(next.points.some((p) => p.event?.includes('Pasta'))).toBe(false)
  })

  it.each([
    ['2026-03-08', 23],
    ['2026-11-01', 25]
  ])('covers the whole of %s in New York (%i hours)', (date, hours) => {
    const { points } = simulateEnergyDay({ date, carbsGoal: 300 }, [], settings, 'America/New_York')

    expect(points).toHaveLength(hours * 4 + 1)
    expect(points.at(-1)!.timestamp - points[0]!.timestamp).toBe(hours * 3600000)
    expect(points.at(-1)!.time).toBe('00:00')
  })

  it('counts a meal the same, whichever minute it was eaten', () => {
    const at = (time: string) =>
      last(
        run('2026-07-22', {
          lunch: [
            {
              name: 'Rice',
              carbs: 80,
              calories: 320,
              fluidMl: 300,
              logged_at: `2026-07-22T${time}:00Z`
            }
          ]
        })
      )

    expect(Math.abs(at('12:01').carbBalance - at('12:00').carbBalance)).toBeLessThanOrEqual(1)
    expect(Math.abs(at('12:14').carbBalance - at('12:00').carbBalance)).toBeLessThanOrEqual(1)
  })

  it('credits a drink once, at any minute', () => {
    const debt = (time: string) =>
      run(
        '2026-07-22',
        { snacks: [{ name: 'Water', fluidMl: 500, logged_at: `2026-07-22T${time}:00Z` }] },
        [],
        { startingFluidDeficit: 5000 }
      ).points.find((p) => p.time === '03:00')!.fluidDeficit

    expect(debt('02:01')).toBe(debt('02:00'))
    expect(debt('04:00') - debt('02:00')).toBe(500)
  })

  it('counts the calories of food without carbohydrate', () => {
    const eggs = { name: 'Eggs', carbs: 0, calories: 300, logged_at: '2026-07-22T12:00:00Z' }
    const gained =
      last(run('2026-07-22', { lunch: [eggs] })).kcalBalance -
      last(run('2026-07-22', { lunch: [{ ...eggs, calories: 1 }] })).kcalBalance

    expect(Math.abs(gained - 299)).toBeLessThanOrEqual(2)
  })

  it('counts water that is only in the day total, and logged drinks not twice', () => {
    const debt = (record: object) =>
      run('2026-07-22', record, [], { startingFluidDeficit: 9000 }).points.find(
        (p) => p.time === '06:00'
      )!.fluidDeficit
    const drink = { name: 'Water', fluidMl: 500, logged_at: '2026-07-22T02:00:00Z' }
    // Points are rounded
    const credited = (record: object) => Math.round((debt({}) - debt(record)) / 10) * 10

    expect(credited({ waterMl: 1500 })).toBe(1500)
    expect(credited({ waterMl: 1500, snacks: [drink] })).toBe(1500)
    expect(credited({ waterMl: 500, snacks: [drink] })).toBe(500)
  })
})

describe('a day total next to logged items (CW-1331)', () => {
  const eggs = {
    name: 'Eggs',
    carbs: 40,
    protein: 30,
    calories: 400,
    logged_at: `${DATE}T07:00:00Z`
  }
  const meals = (record: object) => timeline(record).filter((point) => point.eventType === 'meal')
  const carbsOf = (record: object) =>
    meals(record).reduce((sum, point) => sum + point.eventCarbs!, 0)

  it('keeps the assumed meals when the total is only slightly above the items', () => {
    const items = { breakfast: [eggs] }

    for (const total of [
      { calories: 420, carbs: 45, protein: 30 },
      // Calories alone
      { calories: 420 }
    ]) {
      const record = { ...items, ...total }
      expect(meals(record).map((point) => point.event)).toEqual([
        'Eggs',
        expect.stringContaining('Assumed Lunch'),
        expect.stringContaining('Assumed Dinner')
      ])
      // The surplus is a part of the assumed meals, not food on top of them
      expect(Math.abs(carbsOf(record) - carbsOf(items))).toBeLessThanOrEqual(1)
    }
  })

  it('takes a much larger total as the rest of the day', () => {
    const record = { breakfast: [eggs], calories: 2400, carbs: 300, protein: 100 }
    expect(carbsOf(record)).toBe(300)
    expect(meals(record).some((point) => point.event!.includes('Assumed'))).toBe(false)
  })

  it('takes a total without items as the whole day, however small', () => {
    expect(carbsOf({ calories: 200, carbs: 45 })).toBe(45)
  })
})

describe('planned meals (CW-1391)', () => {
  const planned = (type: string, hour: string, macros: object) => ({
    type,
    slotName: type,
    windowKey: `${type}#${hour}`,
    startTime: `${DATE}T${hour}:00:00Z`,
    endTime: `${DATE}T${hour}:30:00Z`,
    ...macros
  })
  const day = (windows: object[], now = `${DATE}T00:00:00Z`) =>
    simulateEnergyDay(
      { date: DATE, carbsGoal: 200, proteinGoal: 100, fatGoal: 60, fuelingPlan: { windows } },
      [],
      settings,
      TIMEZONE,
      undefined,
      { startingGlycogenPercentage: 50, startingFluidDeficit: 5000, now: new Date(now) }
    ).points
  const last = (points: ReturnType<typeof day>) => points.at(-1)!
  const lunch = { targetCarbs: 60, targetProtein: 40, targetFat: 20 }

  it('credits the energy of all macros', () => {
    const carbsOnly = day([planned('DAILY_BASE', '12', { targetCarbs: 60 })])
    const whole = day([planned('DAILY_BASE', '12', lunch)])

    // 40 g protein and 20 g fat
    expect(Math.abs(last(whole).kcalBalance - last(carbsOnly).kcalBalance - 340)).toBeLessThan(3)
    expect(last(whole).carbBalance).toBe(last(carbsOnly).carbBalance)
  })

  it('counts a meal without carbohydrate and invents no others beside it', () => {
    const points = day([planned('DAILY_BASE', '12', { ...lunch, targetCarbs: 0 })])
    const none = day([planned('DAILY_BASE', '12', { targetCarbs: 0 })])

    expect(points.filter((p) => p.eventType === 'meal')).toHaveLength(1)
    expect(none.filter((p) => p.eventType === 'meal')).toHaveLength(0)
    expect(Math.abs(last(points).kcalBalance - last(none).kcalBalance - 340)).toBeLessThan(3)
  })

  it('hydrates with coffee as much as the log says', () => {
    const debt = (name: string) =>
      timeline(
        {
          snacks: [{ name, amount: 500, unit: 'ml', calories: 5, logged_at: `${DATE}T02:00:00Z` }]
        },
        [],
        { startingFluidDeficit: 5000 }
      ).find((p) => p.time === '03:00')!.fluidDeficit

    expect(debt('Coffee') - debt('Water')).toBe(50)
  })

  it('spreads an imported total over the meals, not over a window without carbohydrate', () => {
    const { points } = simulateEnergyDay(
      {
        date: DATE,
        carbsGoal: 200,
        carbs: 250,
        calories: 2000,
        breakfast: [{ name: 'Oats', carbs: 50, calories: 300, logged_at: `${DATE}T08:00:00Z` }],
        fuelingPlan: {
          windows: [
            { ...planned('DAILY_BASE', '08', { targetCarbs: 60 }), slotName: 'Breakfast' },
            planned('INTRA_WORKOUT', '15', { targetCarbs: 0, targetFluid: 700 })
          ]
        }
      },
      [],
      settings,
      TIMEZONE,
      undefined,
      { startingGlycogenPercentage: 50, now: new Date(`${DATE}T23:59:00Z`) }
    )
    const total = points.filter((p) => String(p.event).includes('Logged total'))
    expect(total.map((p) => p.time)).toEqual(['08:00'])
  })
})

describe('a fueling window that asks for fluid alone (CW-1423)', () => {
  const window = {
    type: 'INTRA_WORKOUT',
    windowKey: 'INTRA_WORKOUT#1.1',
    startTime: `${DATE}T10:00:00Z`,
    endTime: `${DATE}T11:00:00Z`,
    targetCarbs: 0,
    targetFluid: 500
  }
  const drunk = (ml?: number) =>
    timeline({
      fuelingPlan: { windows: [window] },
      ...(ml && {
        snacks: [
          { name: 'Water', entryType: 'HYDRATION', water_ml: ml, logged_at: `${DATE}T10:30:00Z` }
        ]
      })
    }).reduce((sum, point) => sum + (point.eventFluid || 0), 0)

  it('assumes only the fluid that was not logged', () => {
    const planned = drunk()
    expect(planned).toBeGreaterThan(50)
    expect(drunk(50)).toBe(planned)
    expect(drunk(500)).toBe(500)
  })
})

describe('sessions at the same time', () => {
  const ride = (time: string, minutes: number) => ({
    title: time,
    type: 'Ride',
    date: new Date(`${DATE}T${time}:00Z`),
    durationSec: minutes * 60,
    intensity: 0.7
  })
  // Where nothing is drunk, from 01:00 to 03:00
  const lossOf = (workouts: any[]) => {
    const points = timeline({}, workouts, {}, { sweatRate: 0.9 })
    return points[12]!.fluidDeficit - points[4]!.fluidDeficit
  }
  const lossOfRides = (...workouts: any[]) => lossOf(workouts) - lossOf([ride('20:00', 10)])

  it.each([
    ['two of the same two minutes', [ride('01:00', 2), ride('01:00', 2)], 30],
    ['one inside the other', [ride('01:05', 2), ride('01:00', 10)], 150],
    ['one after the other', [ride('01:00', 2), ride('01:02', 2)], 60],
    ['a long one with a part of another', [ride('01:00', 60), ride('01:50', 20)], 1050]
  ])('counts each minute once for %s', (_name, workouts, ml) => {
    expect(Math.abs(lossOfRides(...workouts) - ml)).toBeLessThanOrEqual(1)
  })
})
