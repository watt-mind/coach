import { formatInTimeZone } from 'date-fns-tz'
import { describe, expect, it, vi } from 'vitest'
import {
  calculateGlycogenState,
  calculateEnergyTimeline,
  getConfiguredMealTime,
  parseMealDateTime
} from '../../../../../server/utils/nutrition-domain/metabolic-simulation'

describe('metabolic-simulation meal time handling', () => {
  it('returns null for date-only timestamps', () => {
    expect(parseMealDateTime('2026-02-20', '2026-02-20', 'UTC')).toBeNull()
  })

  it('resolves configured meal time using aliases', () => {
    const settings = {
      mealPattern: [
        { name: 'Morning Fuel', time: '07:30' },
        { name: 'Midday Meal', time: '12:45' },
        { name: 'Evening', time: '19:15' }
      ]
    }

    expect(getConfiguredMealTime('lunch', settings)).toBe('12:45')
  })

  it('falls back by index when names do not match', () => {
    const settings = {
      mealPattern: [
        { name: 'Slot 1', time: '06:30' },
        { name: 'Slot 2', time: '11:30' },
        { name: 'Slot 3', time: '18:30' },
        { name: 'Slot 4', time: '21:00' }
      ]
    }

    expect(getConfiguredMealTime('dinner', settings)).toBe('18:30')
  })

  it('falls back to default times when mealPattern is missing', () => {
    expect(getConfiguredMealTime('snacks', {})).toBe('15:00')
  })

  it('places Fitbit-style date-only meal logs at configured meal time in timeline', () => {
    const points = calculateEnergyTimeline(
      {
        date: '2026-02-20',
        carbsGoal: 180,
        breakfast: [
          {
            name: 'Fitbit Oatmeal',
            carbs: 42,
            protein: 8,
            fat: 5,
            calories: 250,
            date: '2026-02-20'
          }
        ],
        lunch: [],
        dinner: [],
        snacks: []
      },
      [],
      {
        mealPattern: [
          { name: 'Breakfast', time: '09:15' },
          { name: 'Lunch', time: '13:00' },
          { name: 'Dinner', time: '19:00' }
        ],
        bmr: 1600,
        metabolicFloor: 0.6,
        weight: 75
      },
      'UTC',
      undefined,
      { now: new Date('2026-02-20T23:00:00.000Z') }
    )

    const breakfastPoint = points.find((point) => point.time === '09:15')

    expect(breakfastPoint).toBeDefined()
    expect(breakfastPoint?.eventType).toBe('meal')
    expect(breakfastPoint?.event).toContain('Fitbit Oatmeal')
  })

  it('applies date-only meal fallback in calculateGlycogenState', () => {
    const result = calculateGlycogenState(
      {
        date: '2026-02-20',
        carbsGoal: 180,
        breakfast: [
          {
            name: 'Fitbit Oatmeal',
            carbs: 42,
            protein: 8,
            fat: 5,
            calories: 250,
            date: '2026-02-20'
          }
        ],
        lunch: [],
        dinner: [],
        snacks: []
      },
      [],
      {
        mealPattern: [
          { name: 'Breakfast', time: '09:15' },
          { name: 'Lunch', time: '13:00' },
          { name: 'Dinner', time: '19:00' }
        ],
        bmr: 1600,
        metabolicFloor: 0.6,
        weight: 75
      },
      'UTC',
      new Date('2026-02-20T23:00:00.000Z')
    )

    expect(result.breakdown.replenishment.actualCarbs).toBeGreaterThan(0)
    expect(result.breakdown.replenishment.targetCarbs).toBe(180)
  })
})

describe('a water total set by hand', () => {
  it('counts the drinks it covers once', () => {
    const drink = (ml: number, extra: object) => ({
      name: 'Water',
      fluidMl: ml,
      logged_at: '2026-02-20T08:00:00Z',
      ...extra
    })
    const fluid = (snacks: object[]) => {
      const points = calculateEnergyTimeline(
        { date: '2026-02-20', waterMl: 2000, snacks },
        [],
        {},
        'UTC',
        undefined,
        { now: new Date('2026-02-21T12:00:00Z'), startingFluidDeficit: 8000 }
      )
      return points[points.length - 1]!.fluidDeficit
    }

    expect(
      fluid([
        drink(500, { coveredByHydrationTotal: true }),
        drink(2000, { setsHydrationTotal: true })
      ])
    ).toBe(fluid([drink(2000, { setsHydrationTotal: true })]))
  })
})

vi.mock('date-fns-tz', async (original) => {
  const lib = await original<typeof import('date-fns-tz')>()
  return { ...lib, formatInTimeZone: vi.fn(lib.formatInTimeZone) }
})
it('formats each simulation step once across the repeated local hour', () => {
  vi.mocked(formatInTimeZone).mockClear()
  const points = calculateEnergyTimeline(
    { date: '2026-10-25', carbsGoal: 180 },
    [],
    { bmr: 1600, weight: 75 },
    'Europe/Berlin',
    undefined,
    { now: new Date('2026-10-25T18:00Z') }
  )
  const calls = vi
    .mocked(formatInTimeZone)
    .mock.calls.filter(
      (c) =>
        c[0] instanceof Date && ['HH:mm', 'H', 'yyyy-MM-dd-HH', 'yyyy-MM-dd-HH:mm'].includes(c[2])
    )
  expect(calls).toHaveLength(points.length)
  expect(points.filter((p) => p.time === '02:30')).toHaveLength(2)
})

describe('the water assumed with a meal', () => {
  const wave = (waterMl: number, day: object) =>
    calculateEnergyTimeline({ date: '2026-02-20', waterMl, ...day }, [], {}, 'UTC', undefined, {
      now: new Date('2026-02-21T12:00:00Z'),
      startingFluidDeficit: 8000
    })
  const dinner = [{ name: 'Pasta', carbs: 80, logged_at: '2026-02-20T19:00:00Z' }]
  const at = (points: ReturnType<typeof wave>, time: string) =>
    points.find((point) => point.time === time)!

  it('is drunk with the meal and not at midnight', () => {
    const points = wave(400, { dinner })

    expect(points[0]!.event).toBeUndefined()
    expect(at(points, '19:00')).toMatchObject({
      event: 'Pasta + Assumed Hydration',
      eventCarbs: 80,
      eventFluid: 400,
      eventProvenance: 'logged',
      eventIcon: 'i-ph-fork-knife-bold'
    })
    expect(at(points, '19:00').fluidDeficit - at(points, '19:15').fluidDeficit).toBeGreaterThan(400)
  })

  it('leaves other water of the day at its start', () => {
    const points = wave(1000, { dinner })
    expect(points[0]).toMatchObject({ event: 'Hydration', eventFluid: 600 })
    expect(at(points, '19:00').eventFluid).toBe(400)
  })

  it('is never more than the total holds', () => {
    const points = wave(150, { dinner })
    expect(points[0]!.event).toBeUndefined()
    expect(at(points, '19:00').eventFluid).toBe(150)
  })
})

it('keeps the previous evening out of the energy curve when midnight is skipped', () => {
  const timeline = (date: string) =>
    calculateEnergyTimeline({ date }, [], { bmr: 1600, weight: 75 }, 'America/Santiago')
  const before = timeline('2027-09-04')
  const after = timeline('2027-09-05')
  expect(before).toHaveLength(24 * 4 + 1)
  expect(after).toHaveLength(23 * 4 + 1)
  expect(after[0]!.time).toBe('01:00')
})

it.each([
  ['America/Santiago', '2026-09-06', '00:00'],
  ['America/Havana', '2027-03-14', '00:30'],
  ['Asia/Beirut', '2027-03-28', '00:00'],
  ['Africa/Cairo', '2027-04-30', '00:30']
])('keeps a planned ride at a skipped midnight in %s', (zone, date, startTime) => {
  const ride = { date, startTime, title: 'Ride', type: 'Ride', completed: false, durationSec: 3600 }
  const timeline = (time: string) =>
    calculateEnergyTimeline(
      { date },
      [{ ...ride, startTime: time }],
      { bmr: 1600, weight: 75 },
      zone
    )
  const points = timeline(startTime)
  expect(points[0]).toMatchObject({ time: '01:00', eventType: 'workout', event: 'Ride' })
  expect(points[4]!.kcalBalance).toBe(timeline('01:00')[4]!.kcalBalance)
})

describe('planned sessions in the tank breakdown', () => {
  it('marks only an uncompleted plan as projected', () => {
    const workout = { title: 'Ride', type: 'Ride', durationSec: 3600, intensity: 0.7 }
    const start = new Date('2026-05-01T10:00:00Z')
    const { breakdown } = calculateGlycogenState(
      { date: '2026-05-01' },
      [
        { ...workout, date: start, startTime: start, completed: false },
        { ...workout, date: start }
      ],
      { weight: 70 },
      'UTC',
      new Date('2026-05-01T10:30:00Z')
    )
    expect(breakdown.depletion.map((event) => event.projected)).toEqual([true, false])
  })
})
