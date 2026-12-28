import { describe, it, expect, vi } from 'vitest'
import {
  intraWorkoutPortions,
  getWorkoutDate,
  getPlannedWorkoutsWithMissingStartTime,
  mapNutritionToTimeline,
  parseItemTime
} from '../../../app/utils/nutrition-timeline'
import { buildDayFuelingPlan } from '../../../server/utils/nutrition-domain/day-plan'

describe('Nutrition Timeline Utility', () => {
  const options = {
    preWorkoutWindow: 60,
    postWorkoutWindow: 60,
    baseProteinPerKg: 1.5,
    baseFatPerKg: 1.0,
    weight: 75,
    timezone: 'UTC'
  }

  it('covers exactly the local day when midnight moves in Santiago', () => {
    const windows = (date: string) =>
      mapNutritionToTimeline({ date }, [], { ...options, timezone: 'America/Santiago' })
    expect(windows('2027-09-05')[0]!.startTime).toEqual(new Date('2027-09-05T04:00Z'))
    expect(windows('2027-04-03').at(-1)!.endTime).toEqual(new Date('2027-04-04T03:59:59Z'))
  })

  it('should correctly map a workout to timeline windows', () => {
    const nutritionRecord = {
      date: '2026-02-11T00:00:00Z',
      fuelingPlan: null
    }
    const workouts = [
      {
        id: 'w1',
        title: 'Morning Run',
        date: '2026-02-11T00:00:00Z',
        startTime: '08:00',
        durationSec: 3600,
        workIntensity: 0.7
      }
    ]

    const timeline = mapNutritionToTimeline(nutritionRecord, workouts, options as any)

    // Check if a window representing the workout exists
    const workoutWindow = timeline.find(
      (w) => w.workoutTitle === 'Morning Run' || w.workout?.title === 'Morning Run'
    )
    expect(workoutWindow).toBeDefined()

    // The type might be TRANSITION if merged, or WORKOUT_EVENT if injected
    expect(['INTRA_WORKOUT', 'TRANSITION', 'WORKOUT_EVENT']).toContain(workoutWindow?.type)

    // Check if the start time matches 08:00
    // We use UTC methods because we set timezone to UTC in options
    expect(workoutWindow?.startTime.getUTCHours()).toBe(8)
    expect(workoutWindow?.startTime.getUTCMinutes()).toBe(0)
  })

  it('plans no fuel for a skipped workout and asks for no start time', () => {
    const skipped = {
      id: 'w1',
      title: 'Skipped',
      source: 'planned',
      status: 'skipped',
      date: '2026-02-11T00:00:00Z',
      durationSec: 3600
    }
    const nutritionRecord = { date: '2026-02-11T00:00:00Z', fuelingPlan: null }

    const timeline = mapNutritionToTimeline(nutritionRecord, [skipped], options as any)

    expect(timeline.filter((w) => w.type === 'WORKOUT_EVENT')).toEqual([])
    expect(getPlannedWorkoutsWithMissingStartTime([skipped])).toEqual([])
  })

  it('should handle workouts without startTime by defaulting to 10:00', () => {
    const nutritionRecord = {
      date: '2026-02-11T00:00:00Z',
      fuelingPlan: null
    }
    const workouts = [
      {
        id: 'w2',
        externalId: 'manual-1770768000000',
        title: 'No Time Workout',
        date: '2026-02-11T00:00:00Z',
        durationSec: 3600
      }
    ]

    const timeline = mapNutritionToTimeline(nutritionRecord, workouts, options as any)
    const workoutEvent = timeline.find(
      (w) => w.type === 'WORKOUT_EVENT' && w.description === 'No Time Workout'
    )

    expect(workoutEvent?.startTime.getUTCHours()).toBe(10)
  })

  it('should correctly identify the calendar day from a UTC midnight date', () => {
    // This tests the fix where we use UTC components to avoid off-by-one errors
    const nutritionRecord = {
      date: '2026-02-11T00:00:00Z',
      fuelingPlan: null
    }
    const workouts = [
      {
        id: 'w3',
        title: 'Late Night Workout',
        date: '2026-02-11T00:00:00Z',
        startTime: '22:00',
        durationSec: 3600
      }
    ]

    const timeline = mapNutritionToTimeline(nutritionRecord, workouts, options as any)
    const workoutWindow = timeline.find(
      (w) => w.workoutTitle === 'Late Night Workout' || w.description === 'Late Night Workout'
    )

    // Should stay on the 11th
    expect(workoutWindow).toBeDefined()
    expect(workoutWindow?.startTime.getUTCDate()).toBe(11)
    expect(workoutWindow?.startTime.getUTCMonth()).toBe(1) // February is 1
    expect(workoutWindow?.startTime.getUTCFullYear()).toBe(2026)
  })

  it('shows a short session that only has pre and post windows, once and in order', () => {
    const { windows } = buildDayFuelingPlan(
      { weight: 75 } as any,
      [
        {
          id: 'run',
          title: 'Easy run',
          durationSec: 45 * 60,
          type: 'Run',
          intensity: 0.6,
          date: new Date('2026-02-11T00:00:00Z'),
          startTime: new Date('2026-02-11T08:00:00Z')
        }
      ],
      { date: new Date('2026-02-11T00:00:00Z') }
    )
    expect(windows.map((w) => w.type)).toEqual(['PRE_WORKOUT', 'POST_WORKOUT'])

    const timeline = mapNutritionToTimeline(
      { date: '2026-02-11T00:00:00Z', fuelingPlan: { windows } },
      [
        {
          id: 'run',
          title: 'Easy run',
          date: '2026-02-11T00:00:00Z',
          startTime: '08:00',
          durationSec: 45 * 60,
          type: 'Run'
        }
      ],
      options as any
    )

    const planned = timeline.filter((w) => w.type !== 'DAILY_BASE')
    expect(planned.map((w) => w.type)).toEqual(['PRE_WORKOUT', 'WORKOUT_EVENT', 'POST_WORKOUT'])
  })
})

describe('parseItemTime', () => {
  it("reads a time without an offset in the athlete's timezone", () => {
    expect(parseItemTime('2026-12-24 08:00:00', 'Asia/Tokyo').toISOString()).toBe(
      '2026-12-23T23:00:00.000Z'
    )
    expect(parseItemTime('2026-12-24T08:00:00+01:00', 'Asia/Tokyo').toISOString()).toBe(
      '2026-12-24T07:00:00.000Z'
    )
  })
})

describe('joined windows (CW-1391)', () => {
  it('add up fluid, sodium and energy like the macros', () => {
    const intra = (hour: string, extra: object = {}) => ({
      type: 'INTRA_WORKOUT',
      startTime: `2026-02-11T${hour}:00:00Z`,
      endTime: `2026-02-11T${hour}:55:00Z`,
      targetCarbs: 60,
      targetProtein: 0,
      targetFat: 0,
      targetFluid: 700,
      targetSodium: 500,
      targetKcal: 240,
      ...extra
    })
    const timeline = mapNutritionToTimeline(
      {
        date: '2026-02-11T00:00:00Z',
        fuelingPlan: {
          windows: [intra('08', { supplements: ['A'] }), intra('09', { supplements: ['A', 'B'] })]
        }
      },
      [],
      { timezone: 'UTC', mergeWindows: true } as any
    )

    const intraWindows = timeline.filter((w) => w.type === 'INTRA_WORKOUT')
    expect(intraWindows).toHaveLength(1)
    expect(intraWindows[0]).toMatchObject({
      targetCarbs: 120,
      targetFluid: 1400,
      targetSodium: 1000,
      targetKcal: 480,
      supplements: ['A', 'B']
    })
  })
})

describe('intraWorkoutPortions (CW-1391)', () => {
  const grams = (carbs: number, minutes: number) =>
    intraWorkoutPortions(carbs, minutes).map((portion) => portion.grams)

  it('adds up to the target, with what is left in the last portion', () => {
    expect(grams(240, 240)).toEqual(Array(8).fill(30))
    expect(grams(100, 90)).toEqual([30, 30, 30, 10])
    expect(grams(20, 60)).toEqual([20])
    expect(grams(0, 60)).toEqual([])
  })

  it('spreads the portions over the session', () => {
    expect(intraWorkoutPortions(60, 90).map((portion) => portion.minute)).toEqual([30, 60])
    const minutes = intraWorkoutPortions(240, 240).map((portion) => portion.minute)
    expect(new Set(minutes).size).toBe(8)
    expect(minutes.at(-1)).toBeLessThan(240)
    expect(minutes.at(-1)).toBeGreaterThan(180)
  })
})

it('starts a planned ride at the first valid time on the Santiago fueling timeline', () => {
  const ride = { date: '2026-09-06', startTime: '00:30', completed: false }
  expect(getWorkoutDate(ride, 'America/Santiago')).toBe(Date.parse('2026-09-06T04:00Z'))
})
