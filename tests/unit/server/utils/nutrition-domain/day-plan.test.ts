import { describe, expect, it } from 'vitest'
import { raceFueling } from '../../../../../shared/race-plan'
import {
  buildDayFuelingPlan,
  estimateDailyCarbTargetGrams,
  getSportFuelingClass,
  normalizeIntensity,
  resolveDayFuelState,
  SESSION_MERGE_GAP_MIN
} from '../../../../../server/utils/nutrition-domain/day-plan'
import type { FuelingProfile } from '../../../../../server/utils/nutrition-domain/types'

const DAY = new Date('2026-07-21T00:00:00.000Z')

const profile: FuelingProfile = {
  weight: 80,
  ftp: 250,
  currentCarbMax: 90,
  bmr: 1700,
  activityLevel: 'ACTIVE',
  baseCaloriesMode: 'AUTO',
  targetAdjustmentPercent: 0,
  baseProteinPerKg: 1.6,
  baseFatPerKg: 1.0,
  preWorkoutWindow: 90,
  postWorkoutWindow: 60,
  fuelingSensitivity: 1.0
}

const mealSlots = [
  { name: 'Breakfast', at: new Date('2026-07-21T06:00:00.000Z') },
  { name: 'Lunch', at: new Date('2026-07-21T11:00:00.000Z') },
  { name: 'Dinner', at: new Date('2026-07-21T18:00:00.000Z') }
]

function workout(overrides: Partial<any> = {}) {
  return {
    id: 'w1',
    title: 'Endurance Ride',
    durationSec: 3600,
    type: 'Ride',
    date: DAY,
    startTime: new Date('2026-07-21T08:00:00.000Z'),
    workIntensity: 0.75,
    ...overrides
  }
}

describe('normalizeIntensity', () => {
  it('clamps implausible intensity values', () => {
    expect(normalizeIntensity(workout({ workIntensity: 4 }))).toBeLessThanOrEqual(1.3)
    expect(normalizeIntensity(workout({ workIntensity: 0.01 }))).toBeGreaterThanOrEqual(0.3)
  })

  it('rejects the intensity implied by an impossible TSS-per-minute ratio', () => {
    // 31 TSS in 8 minutes implies IF ~1.5, which is not a real session.
    const intensity = normalizeIntensity(workout({ durationSec: 480, tss: 31, workIntensity: 1.5 }))
    expect(intensity).toBeLessThan(1.0)
  })

  it('falls back to a moderate default when intensity is missing', () => {
    const bare = { id: 'x', title: 'x', durationSec: 3600, date: DAY }
    expect(normalizeIntensity(bare)).toBeCloseTo(0.6)
  })
})

describe('getSportFuelingClass', () => {
  it('separates resistance and low intensity work from endurance', () => {
    expect(getSportFuelingClass('Ride')).toBe('ENDURANCE')
    expect(getSportFuelingClass('WeightTraining')).toBe('RESISTANCE')
    expect(getSportFuelingClass('Gym')).toBe('RESISTANCE')
    expect(getSportFuelingClass('Yoga')).toBe('LOW_INTENSITY')
    expect(getSportFuelingClass('Walking')).toBe('LOW_INTENSITY')
    expect(getSportFuelingClass('indoor_walking')).toBe('LOW_INTENSITY')
    expect(getSportFuelingClass('Hiking')).toBe('LOW_INTENSITY')
    expect(getSportFuelingClass('Active Recovery')).toBe('LOW_INTENSITY')
    expect(getSportFuelingClass('Strength Training')).toBe('RESISTANCE')
    expect(getSportFuelingClass('Running')).toBe('ENDURANCE')
    expect(getSportFuelingClass(undefined)).toBe('ENDURANCE')
  })
})

describe('resolveDayFuelState', () => {
  const normalize = (workouts: any[]) =>
    workouts.map((w) => ({
      ...w,
      durationHours: w.durationSec / 3600,
      normalizedIntensity: normalizeIntensity(w),
      sportClass: getSportFuelingClass(w.type),
      start: new Date(w.startTime),
      end: new Date(w.startTime)
    })) as any

  it('does not let one short hard effort drive the whole day to state 3', () => {
    const { state } = resolveDayFuelState(
      profile,
      normalize([
        workout({ id: 'a', durationSec: 1800, type: 'Run', workIntensity: 0.5 }),
        workout({ id: 'b', durationSec: 3600, type: 'Gym', workIntensity: 0.8 }),
        workout({ id: 'c', durationSec: 480, type: 'Gym', tss: 31, workIntensity: 1.5 })
      ])
    )

    expect(state).toBeLessThan(3)
  })

  it('promotes long endurance days on volume alone', () => {
    const { state, rule } = resolveDayFuelState(
      profile,
      normalize([workout({ durationSec: 5 * 3600, workIntensity: 0.6 })])
    )

    expect(state).toBe(3)
    expect(rule).toEqual({ basis: 'volume', value: 5 })
  })

  it('uses state 3 for a genuinely hard endurance day', () => {
    const { state, rule } = resolveDayFuelState(
      profile,
      normalize([workout({ durationSec: 2 * 3600, workIntensity: 0.95 })])
    )

    expect(state).toBe(3)
    expect(rule).toEqual({ basis: 'intensity', value: 0.95 })
  })
})

describe('buildDayFuelingPlan', () => {
  it('emits one PRE and one POST for back-to-back sessions', () => {
    const plan = buildDayFuelingPlan(
      profile,
      [
        workout({ id: 'a', title: 'Warmup Run', durationSec: 1800, type: 'Run' }),
        workout({
          id: 'b',
          title: 'Strength',
          durationSec: 3600,
          type: 'Gym',
          startTime: new Date('2026-07-21T08:35:00.000Z')
        })
      ],
      { date: DAY, mealSlots }
    )

    const pre = plan.windows.filter((w) => w.type === 'PRE_WORKOUT')
    const post = plan.windows.filter((w) => w.type === 'POST_WORKOUT')

    expect(pre).toHaveLength(1)
    expect(post).toHaveLength(1)
    expect(pre[0]?.workoutTitle).toBe('Warmup Run & Strength')
  })

  it('splits sessions that are far apart into separate blocks', () => {
    const plan = buildDayFuelingPlan(
      profile,
      [
        workout({ id: 'a', title: 'Morning Ride' }),
        workout({
          id: 'b',
          title: 'Evening Ride',
          startTime: new Date('2026-07-21T17:00:00.000Z')
        })
      ],
      { date: DAY, mealSlots }
    )

    expect(plan.windows.filter((w) => w.type === 'PRE_WORKOUT')).toHaveLength(2)
    expect(plan.windows.filter((w) => w.type === 'POST_WORKOUT')).toHaveLength(2)
  })

  it('merges sessions separated by less than the block gap', () => {
    const gapMs = (SESSION_MERGE_GAP_MIN - 5) * 60000
    const firstEnd = new Date('2026-07-21T09:00:00.000Z')
    const plan = buildDayFuelingPlan(
      profile,
      [workout({ id: 'a' }), workout({ id: 'b', startTime: new Date(firstEnd.getTime() + gapMs) })],
      { date: DAY, mealSlots }
    )

    expect(plan.windows.filter((w) => w.type === 'PRE_WORKOUT')).toHaveLength(1)
  })

  it('omits intra-workout windows for short gym sessions', () => {
    const plan = buildDayFuelingPlan(
      profile,
      [workout({ title: 'Strength', durationSec: 2700, type: 'Gym', workIntensity: 0.8 })],
      { date: DAY, mealSlots }
    )

    expect(plan.windows.filter((w) => w.type === 'INTRA_WORKOUT')).toHaveLength(0)
  })

  it('still fuels long rides in-session', () => {
    const plan = buildDayFuelingPlan(
      profile,
      [workout({ durationSec: 3 * 3600, workIntensity: 0.75 })],
      { date: DAY, mealSlots }
    )

    const intra = plan.windows.filter((w) => w.type === 'INTRA_WORKOUT')
    expect(intra).toHaveLength(1)
    expect(intra[0]?.targetCarbs).toBeGreaterThan(100)
  })

  it('gives rest days baseline windows instead of none at all', () => {
    const plan = buildDayFuelingPlan(profile, [], { date: DAY, mealSlots })

    expect(plan.windows).toHaveLength(3)
    expect(plan.windows.every((w) => w.type === 'DAILY_BASE')).toBe(true)
    expect(plan.dailyTotals.fuelState).toBe(1)
  })

  it('reconciles window macros against the daily targets', () => {
    const plan = buildDayFuelingPlan(profile, [workout({ durationSec: 2 * 3600 })], {
      date: DAY,
      mealSlots
    })

    const carbs = plan.windows.reduce((sum, w) => sum + w.targetCarbs, 0)
    const protein = plan.windows.reduce((sum, w) => sum + w.targetProtein, 0)
    const fat = plan.windows.reduce((sum, w) => sum + w.targetFat, 0)

    expect(carbs).toBe(plan.dailyTotals.carbs)
    expect(protein).toBe(plan.dailyTotals.protein)
    expect(fat).toBe(plan.dailyTotals.fat)

    // Protein must land near the configured 1.6g/kg rather than accumulating per workout window.
    expect(protein).toBeGreaterThan(profile.weight * 1.5)
    expect(protein).toBeLessThan(profile.weight * 1.8)
  })

  it('leaves the baseline meals a real share of a training day', () => {
    const plan = buildDayFuelingPlan(profile, [workout({ durationSec: 2 * 3600 })], {
      date: DAY,
      mealSlots
    })

    const base = plan.windows.filter((w) => w.type === 'DAILY_BASE')
    const anchored = plan.windows.filter(
      (w) => w.type === 'PRE_WORKOUT' || w.type === 'POST_WORKOUT'
    )
    const baseCarbs = base.reduce((sum, w) => sum + w.targetCarbs, 0)
    const anchorCarbs = anchored.reduce((sum, w) => sum + w.targetCarbs, 0)

    expect(base.length).toBeGreaterThan(0)
    // Pre/post must not swallow the day and leave token amounts for breakfast and dinner.
    expect(baseCarbs).toBeGreaterThanOrEqual(anchorCarbs * 0.8)
    base.forEach((w) => expect(w.targetCarbs).toBeGreaterThan(20))
  })

  it('does not emit duplicate workout titles for a merged block', () => {
    const plan = buildDayFuelingPlan(
      profile,
      [
        workout({ id: 'a', title: 'Strength', type: 'Gym', durationSec: 1800 }),
        workout({
          id: 'b',
          title: 'Strength',
          type: 'Gym',
          durationSec: 1800,
          startTime: new Date('2026-07-21T08:40:00.000Z')
        })
      ],
      { date: DAY, mealSlots }
    )

    const pre = plan.windows.find((w) => w.type === 'PRE_WORKOUT')
    expect(pre?.workoutTitle).toBe('Strength')
  })

  it('never exceeds the per-sitting carb cap in an eating window', () => {
    const plan = buildDayFuelingPlan(profile, [workout({ durationSec: 5 * 3600 })], {
      date: DAY,
      mealSlots
    })

    const eating = plan.windows.filter((w) => w.type !== 'INTRA_WORKOUT')
    eating.forEach((w) => {
      expect(w.targetCarbs).toBeLessThanOrEqual(profile.weight * 2.0 + 1)
    })
  })

  it('assigns a stable, unique window key to every window', () => {
    const plan = buildDayFuelingPlan(
      profile,
      [
        workout({ id: 'a', title: 'Morning' }),
        workout({ id: 'b', title: 'Evening', startTime: new Date('2026-07-21T17:00:00.000Z') })
      ],
      { date: DAY, mealSlots }
    )

    const keys = plan.windows.map((w) => w.windowKey)
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys).toContain('PRE_WORKOUT#1')
    expect(keys).toContain('PRE_WORKOUT#2')
    expect(keys).toContain('DAILY_BASE:breakfast')
  })

  it('derives kcal for every window from its macros', () => {
    const plan = buildDayFuelingPlan(profile, [workout()], { date: DAY, mealSlots })

    plan.windows.forEach((w) => {
      expect(w.targetKcal).toBe(w.targetCarbs * 4 + w.targetProtein * 4 + w.targetFat * 9)
    })
  })

  it('drops baseline slots that fall inside a workout window', () => {
    const plan = buildDayFuelingPlan(
      profile,
      [workout({ durationSec: 4 * 3600, startTime: new Date('2026-07-21T09:00:00.000Z') })],
      { date: DAY, mealSlots }
    )

    // The 11:00 lunch slot sits inside the ride, so the intra window covers it instead.
    const slotNames = plan.windows.filter((w) => w.type === 'DAILY_BASE').map((w) => w.slotName)
    expect(slotNames).not.toContain('Lunch')
    expect(slotNames).toContain('Dinner')
  })

  it('honours the TRAIN_LOW strategy override', () => {
    const plan = buildDayFuelingPlan(profile, [workout({ durationSec: 2 * 3600 })], {
      date: DAY,
      mealSlots,
      strategyOverride: 'TRAIN_LOW'
    })

    const intra = plan.windows.filter((w) => w.type === 'INTRA_WORKOUT')
    expect(intra.every((w) => w.targetCarbs === 0)).toBe(true)
  })

  it('applies a remediation carb adjustment', () => {
    const normal = buildDayFuelingPlan(profile, [workout({ durationSec: 2 * 3600 })], {
      date: DAY,
      mealSlots
    })
    const reduced = buildDayFuelingPlan(profile, [workout({ durationSec: 2 * 3600 })], {
      date: DAY,
      mealSlots,
      carbAdjustment: 0.5
    })

    expect(reduced.dailyTotals.carbs).toBeLessThan(normal.dailyTotals.carbs)
  })
})

describe('daily base window keys', () => {
  // NutritionPlanMeal is unique on (planId, date, windowType), so a repeated key makes a lock on
  // one slot silently overwrite the other. Two production users already have a duplicated 'Snack'.
  it('gives duplicate slot names distinct window keys', () => {
    const plan = buildDayFuelingPlan(profile, [], {
      date: DAY,
      mealSlots: [
        { name: 'Lunch', at: new Date('2026-07-21T11:00:00.000Z') },
        { name: 'Lunch', at: new Date('2026-07-21T15:00:00.000Z') },
        { name: 'Dinner', at: new Date('2026-07-21T18:00:00.000Z') }
      ]
    })

    const keys = plan.windows.map((w) => w.windowKey)
    expect(keys).toEqual(['DAILY_BASE:lunch', 'DAILY_BASE:lunch#2', 'DAILY_BASE:dinner'])
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('treats names that differ only in punctuation as duplicates', () => {
    const plan = buildDayFuelingPlan(profile, [], {
      date: DAY,
      mealSlots: [
        { name: 'Post ride', at: new Date('2026-07-21T11:00:00.000Z') },
        { name: 'post-ride!', at: new Date('2026-07-21T15:00:00.000Z') }
      ]
    })

    expect(plan.windows.map((w) => w.windowKey)).toEqual([
      'DAILY_BASE:post-ride',
      'DAILY_BASE:post-ride#2'
    ])
  })

  it('keeps a usable key for a name with no alphanumeric characters', () => {
    const plan = buildDayFuelingPlan(profile, [], {
      date: DAY,
      mealSlots: [{ name: '☕️', at: new Date('2026-07-21T11:00:00.000Z') }]
    })

    // 'DAILY_BASE:' - the old result - is not a key anything can be matched against.
    expect(plan.windows[0]?.windowKey).toBe('DAILY_BASE:slot')
  })

  it('keeps slot keys stable when a workout swallows an earlier slot', () => {
    // A slot's identity has to come from the meal pattern alone. If keys were assigned after the
    // overlap filter, a morning workout would silently promote the second 'Snack' to the first's
    // key and re-point any meal locked against it.
    const slots = [
      { name: 'Snack', at: new Date('2026-07-21T08:15:00.000Z') },
      { name: 'Snack', at: new Date('2026-07-21T15:00:00.000Z') }
    ]

    const restDay = buildDayFuelingPlan(profile, [], { date: DAY, mealSlots: slots })
    const rideDay = buildDayFuelingPlan(profile, [workout()], { date: DAY, mealSlots: slots })

    const afternoonKey = (plan: typeof restDay) =>
      plan.windows.find((w) => w.startTime === '2026-07-21T15:00:00.000Z')?.windowKey

    expect(rideDay.windows.filter((w) => w.type === 'DAILY_BASE')).toHaveLength(1)
    expect(afternoonKey(rideDay)).toBe(afternoonKey(restDay))
    expect(afternoonKey(rideDay)).toBe('DAILY_BASE:snack#2')
  })
})

describe('estimateDailyCarbTargetGrams', () => {
  it('matches the target the full builder produces', () => {
    const workouts = [workout({ durationSec: 2 * 3600, workIntensity: 0.9 })]
    const plan = buildDayFuelingPlan(profile, workouts, { date: DAY, mealSlots })

    expect(estimateDailyCarbTargetGrams(profile, workouts, { date: DAY })).toBe(
      plan.dailyTotals.carbs
    )
  })

  it('scales a hard day well above the lowest fuel state minimum', () => {
    // The energy projection used to fall back on fuelState1Min for any day without a saved plan.
    const floor = profile.weight * (profile.fuelState1Min ?? 2.5)
    const hardDay = estimateDailyCarbTargetGrams(
      profile,
      [workout({ durationSec: 4 * 3600, workIntensity: 0.85 })],
      { date: DAY }
    )

    expect(hardDay).toBeGreaterThan(floor * 1.5)
  })

  it('returns the rest-day target when nothing is scheduled', () => {
    const rest = buildDayFuelingPlan(profile, [], { date: DAY, mealSlots })
    expect(estimateDailyCarbTargetGrams(profile, [], { date: DAY })).toBe(rest.dailyTotals.carbs)
  })

  it('applies a remediation carb adjustment', () => {
    const base = estimateDailyCarbTargetGrams(profile, [], { date: DAY })
    const boosted = estimateDailyCarbTargetGrams(profile, [], { date: DAY, carbAdjustment: 1.25 })

    expect(boosted).toBeGreaterThan(base)
    expect(boosted).toBe(Math.round(base * 1.25))
  })
})

describe('strategies, limits and scaling together (CW-1290)', () => {
  const build = (
    workouts: ReturnType<typeof workout>[],
    profileOverride: Partial<FuelingProfile> = {},
    options: { strategyOverride?: string; carbAdjustment?: number } = {}
  ) =>
    buildDayFuelingPlan({ ...profile, ...profileOverride }, workouts, {
      date: DAY,
      mealSlots,
      ...options
    })
  const byKey = (plan: ReturnType<typeof build>, key: string) =>
    plan.windows.find((w) => w.windowKey === key)

  it.each([
    ['a goal adjustment', { targetAdjustmentPercent: 10 }, {}, 60],
    ['a symptom boost', {}, { carbAdjustment: 1.25 }, 60],
    ['the scaling factor', { carbScalingFactor: 1.4 }, {}, 60],
    ['the high carb strategy', {}, { strategyOverride: 'HIGH_CARB' }, 60],
    ['a limit below the rescue rate', {}, { strategyOverride: 'LOW_FIBER_LIQUID' }, 30],
    ['a limit of zero', { targetAdjustmentPercent: 10 }, {}, 0]
  ])('never plans more per hour than the athlete can take (%s)', (_, settings, options, limit) => {
    const long = workout({ durationSec: 7200, workIntensity: 0.85 })
    const plan = build([long], { ...settings, currentCarbMax: limit }, options)

    expect(byKey(plan, 'INTRA_WORKOUT#1.1')?.targetCarbs).toBe(limit * 2)
  })

  it('marks the windows whose recipes the rescue strategy limits', () => {
    const plan = build([workout({ strategyOverride: 'LOW_FIBER_LIQUID' })])

    for (const key of ['PRE_WORKOUT#1', 'INTRA_WORKOUT#1.1']) {
      expect(byKey(plan, key)).toMatchObject({ fuelingStrategy: 'LOW_FIBER_LIQUID' })
    }
  })

  it('keeps the train-low meal small when the day is shared out', () => {
    const plan = build([workout({ strategyOverride: 'TRAIN_LOW' })])

    expect(byKey(plan, 'PRE_WORKOUT#1')).toMatchObject({ targetCarbs: 10, maxCarbs: 10 })
    // It is held back on purpose, so it is not offered to the day before
    expect(plan.dailyTotals.unplacedCarbs).toBe(0)
  })

  it.each([
    ['TRAIN_LOW', undefined],
    [undefined, 'TRAIN_LOW']
  ])('gives each session of a block its own strategy (%s, then %s)', (first, second) => {
    const plan = build([
      workout({ durationSec: 5400, strategyOverride: first }),
      workout({
        id: 'w2',
        durationSec: 5400,
        startTime: new Date('2026-07-21T09:40:00.000Z'),
        strategyOverride: second
      })
    ])
    const intra = (n: number) => byKey(plan, `INTRA_WORKOUT#1.${n}`)?.targetCarbs ?? 0

    expect(intra(1) > 0).toBe(!first)
    expect(intra(2) > 0).toBe(!second)
    expect(byKey(plan, 'PRE_WORKOUT#1')?.maxCarbs).toBe(first ? 10 : undefined)
  })

  it('reports the carbohydrate that does not fit into the day', () => {
    const heavyDay = workout({ durationSec: 5 * 3600, workIntensity: 0.9 })
    const cautious = { ...profile, currentCarbMax: 20 }
    const target = estimateDailyCarbTargetGrams(cautious, [heavyDay], { date: DAY })
    const plan = buildDayFuelingPlan(cautious, [heavyDay], { date: DAY, mealSlots: [] })

    expect(plan.dailyTotals.unplacedCarbs).toBeGreaterThan(0)
    expect(plan.dailyTotals.carbs + plan.dailyTotals.unplacedCarbs!).toBe(target)
  })

  it('scales the whole day with the carb scaling factor, and leaves it alone at 1', () => {
    const day = [workout()]
    const base = build(day)

    expect(build(day, { carbScalingFactor: 1 })).toEqual(base)
    expect(
      build(day, { carbScalingFactor: 0.8 }).dailyTotals.carbs / base.dailyTotals.carbs
    ).toBeCloseTo(0.8, 1)
    expect(
      build(day, { carbScalingFactor: 1.1 }).dailyTotals.carbs / base.dailyTotals.carbs
    ).toBeCloseTo(1.1, 1)
  })

  it('does not scale a day past what can be stored', () => {
    const hardDay = [workout({ durationSec: 5 * 3600, workIntensity: 0.9 })]
    const scaled = { ...profile, fuelState3Min: 10, fuelState3Max: 10, carbScalingFactor: 1.4 }

    expect(estimateDailyCarbTargetGrams(scaled, hardDay, { date: DAY })).toBe(12 * 80)
  })

  it('fuels a high carb session like a hard one, within the same day total', () => {
    const plain = build([workout()])
    const high = build([workout({ strategyOverride: 'HIGH_CARB' })])

    expect(byKey(high, 'INTRA_WORKOUT#1.1')!.targetCarbs).toBeGreaterThan(
      byKey(plain, 'INTRA_WORKOUT#1.1')!.targetCarbs
    )
    expect(high.dailyTotals.carbs).toBe(plain.dailyTotals.carbs)
  })

  it('takes a sodium target of zero as zero', () => {
    const sodium = (sodiumTarget?: number) =>
      byKey(build([workout()], { sodiumTarget }), 'INTRA_WORKOUT#1.1')?.targetSodium

    expect(sodium(0)).toBe(0)
    expect(sodium(undefined)).toBeGreaterThan(0)
  })
})

describe('daily targets on any day (CW-1391)', () => {
  const total = (plan: any, macro: string) =>
    plan.windows.reduce((sum: number, w: any) => sum + (w[macro] || 0), 0)

  it('keeps the protein and fat of a day whose only meals belong to the session', () => {
    const plan = buildDayFuelingPlan({ ...profile, weight: 70 }, [workout()], {
      date: DAY,
      mealSlots: []
    })
    const { protein, fat, unplacedProtein, unplacedFat } = plan.dailyTotals

    expect(plan.windows.some((w) => w.type === 'DAILY_BASE')).toBe(false)
    expect({ protein, fat }).toEqual({ protein: 112, fat: 70 })
    expect(total(plan, 'targetProtein') + unplacedProtein!).toBe(112)
    expect(total(plan, 'targetFat') + unplacedFat!).toBe(70)

    const protein_ = (type: string) => plan.windows.find((w) => w.type === type)!.targetProtein!
    expect(protein_('POST_WORKOUT')).toBe(42)
    expect(protein_('POST_WORKOUT')).toBeGreaterThanOrEqual(protein_('PRE_WORKOUT'))
  })

  it('reports nothing unplaced on a day with meals', () => {
    const { dailyTotals } = buildDayFuelingPlan(profile, [workout()], { date: DAY, mealSlots })
    expect(dailyTotals).toMatchObject({ unplacedProtein: 0, unplacedFat: 0 })
  })

  it.each([
    [2, 2, [90, 90], 0],
    [2.4, 1, [90], 126]
  ])('shares %s g/kg of protein between %i meals', (perKg, meals, expected, unplaced) => {
    const { windows, dailyTotals } = buildDayFuelingPlan(
      { ...profile, weight: 90, baseProteinPerKg: perKg },
      [],
      { date: DAY, mealSlots: mealSlots.slice(0, meals) }
    )
    expect(windows.map((w) => w.targetProtein)).toEqual(expected)
    expect(dailyTotals).toMatchObject({
      protein: Math.round(90 * perKg),
      unplacedProtein: unplaced
    })
  })

  it('takes a setting of zero as zero', () => {
    const build = (settings: Partial<FuelingProfile>) =>
      buildDayFuelingPlan({ ...profile, ...settings }, [workout({ workIntensity: 0.5 })], {
        date: DAY,
        mealSlots
      })
    const minutesBefore = (plan: ReturnType<typeof build>) =>
      plan.windows
        .filter((w) => w.type === 'PRE_WORKOUT')
        .map((w) => (+new Date(w.endTime) - +new Date(w.startTime)) / 60000)

    expect(resolveDayFuelState({ ...profile, fuelState1Min: 0 }, []).carbRange.min).toBe(0)
    expect(build({}).dailyTotals.fuelState).toBe(1)
    expect(build({ fuelState1Trigger: 0 }).dailyTotals.fuelState).toBe(2)
    expect(minutesBefore(build({}))).toEqual([90])
    // Zero turns the meal off, it does not fall back to the default length
    expect(minutesBefore(build({ preWorkoutWindow: 0 }))).toEqual([])
  })
})

describe('limits and choices of the athlete (CW-1420)', () => {
  const at = (hour: number) => new Date(Date.UTC(2026, 6, 21, hour))
  const longRide = workout({ durationSec: 4 * 3600, workIntensity: 0.9, startTime: at(9) })

  it('does not round a meal above its cap', () => {
    const { windows, dailyTotals } = buildDayFuelingPlan(
      { ...profile, weight: 60, currentCarbMax: 60, targetAdjustmentPercent: 5 },
      [longRide],
      {
        date: DAY,
        mealSlots: [7, 12, 15, 18].map((hour) => ({ name: `Meal ${hour}`, at: at(hour) }))
      }
    )
    const meals = windows.filter((w) => w.type !== 'INTRA_WORKOUT')

    expect(Math.max(...meals.map((w) => w.targetCarbs))).toBe(120)
    expect(windows.reduce((sum, w) => sum + w.targetCarbs, 0)).toBe(dailyTotals.carbs)
  })

  it.each([
    [undefined, ['Caffeine (3-6mg/kg)', 'Electrolytes']],
    [['caffeine'], ['Caffeine (3-6mg/kg)', 'Electrolytes']],
    // An empty list is also the default, so the basic advice for a long session stays
    [[], ['Electrolytes']]
  ])('with the supplements %j lists %j', (enabledSupplements, expected) => {
    const { windows } = buildDayFuelingPlan({ ...profile, enabledSupplements }, [longRide], {
      date: DAY,
      mealSlots
    })
    expect(windows.find((w) => w.type === 'INTRA_WORKOUT')!.supplements).toEqual(expected)
  })

  it('shares out the targets set by hand, also a target of zero', () => {
    const { windows, dailyTotals } = buildDayFuelingPlan(profile, [], {
      date: DAY,
      mealSlots,
      dailyTargets: { carbs: 150, protein: 90, fat: 0 }
    })
    const total = (key: 'targetCarbs' | 'targetProtein' | 'targetFat') =>
      windows.reduce((sum, w) => sum + (w[key] || 0), 0)

    expect(dailyTotals).toMatchObject({ carbs: 150, protein: 90, fat: 0 })
    expect([total('targetCarbs'), total('targetProtein'), total('targetFat')]).toEqual([150, 90, 0])
  })
})

describe('fluid of a day (CW-1480)', () => {
  const at = (id: string, hour: string, extra: object = {}) =>
    workout({ id, startTime: new Date(`2026-07-21T${hour}:00:00.000Z`), ...extra })
  const build = (workouts: any[], extra: Partial<FuelingProfile> = {}) =>
    buildDayFuelingPlan({ ...profile, sweatRate: 0.8, sodiumTarget: 750, ...extra }, workouts, {
      date: DAY,
      mealSlots
    })
  const drinks = (plan: any) => plan.windows.reduce((sum: number, w: any) => sum + w.targetFluid, 0)
  const during = (plan: any) => plan.windows.find((w: any) => w.type === 'INTRA_WORKOUT')

  it('asks for no more in the windows than for the day with two workouts', () => {
    const plan = build([at('a', '09'), at('b', '15')])
    expect(plan.dailyTotals.fluid).toBe(3600)
    expect(drinks(plan)).toBeLessThanOrEqual(3600)
    expect(drinks(plan)).toBeGreaterThan(3500)
    expect(during(plan).targetFluid).toBe(800)
  })

  it('leaves the drinks of a rest day alone', () => {
    expect(build([]).windows.map((w) => w.targetFluid)).toEqual([400, 400, 400])
  })

  it('keeps a race within the limits of the race plan', () => {
    const race = at('a', '09', { type: 'Run', durationSec: 2 * 3600, isRace: true })
    const small = build([race], { weight: 45 })
    const card = raceFueling({
      seconds: 2 * 3600,
      weightKg: 45,
      carbLimitPerHour: 90,
      sweatRateLph: 0.8,
      sodiumMgPerLiter: 750
    })
    expect(during(small)).toMatchObject({
      targetFluid: 2 * card.fluidPerHourMl!.high,
      targetSodium: 2 * card.sodiumPerHourMg!
    })
    expect(small.dailyTotals.fluid).toBe(2 * 600 + 2000)

    // The athlete's own sweat rate still counts for training, and for a race below the limit
    expect(during(build([{ ...race, isRace: false }], { weight: 45 })).targetFluid).toBe(1600)
    expect(during(build([race])).targetFluid).toBe(1600)
  })
})

describe('energy of a rest day (CW-1480)', () => {
  const heavy: FuelingProfile = {
    ...profile,
    weight: 110,
    bmr: 1600,
    targetAdjustmentPercent: -15,
    fuelState1Min: 2.5,
    fuelState1Max: 4
  }
  const rest = (extra: Partial<FuelingProfile> = {}) =>
    buildDayFuelingPlan({ ...heavy, ...extra }, [], { date: DAY, mealSlots }).dailyTotals

  it('fits the macros into the energy goal of an athlete who loses weight', () => {
    // 1600 x 1.55 - 15% = 2108 kcal
    const { carbs, protein, fat, calories } = rest()
    expect(protein).toBe(176)
    expect(carbs).toBe(Math.round(110 * 2.5 * 0.85))
    expect(fat).toBeGreaterThanOrEqual(47)
    expect(calories).toBeGreaterThan(2095)
    expect(calories).toBeLessThanOrEqual(2108)
    expect(estimateDailyCarbTargetGrams(heavy, [], { date: DAY })).toBe(carbs)
  })

  it('lowers only carbohydrate, within its range, without a weight goal', () => {
    // 2480 kcal
    expect(rest({ weight: 90, targetAdjustmentPercent: 0 })).toMatchObject({ carbs: 273, fat: 90 })
    expect(rest({ targetAdjustmentPercent: 0 })).toMatchObject({ carbs: 275, fat: 110 })
  })

  it('keeps a fifth of the energy as fat', () => {
    expect(rest({ weight: 130, fuelState1Min: 3 }).fat).toBe(47)
  })

  it('changes nothing where the macros fit already', () => {
    expect(rest({ weight: 75, targetAdjustmentPercent: 0 }).carbs).toBe(244)
  })

  it('does not go below resting needs', () => {
    const { calories } = rest({
      weight: 70,
      activityLevel: 'SEDENTARY',
      targetAdjustmentPercent: -40,
      fuelState1Min: 0.5,
      fuelState1Max: 9
    })
    expect(calories).toBeGreaterThan(1590)
  })
})

describe('windows against the daily targets (CW-1485)', () => {
  const at = (id: string, hour: string, extra: object = {}) =>
    workout({ id, startTime: new Date(`2026-07-21T${hour}:00:00.000Z`), ...extra })
  const build = (workouts: any[], extra: Partial<FuelingProfile> = {}) =>
    buildDayFuelingPlan({ ...profile, sweatRate: 0.8, ...extra }, workouts, {
      date: DAY,
      mealSlots
    })
  const during = (plan: ReturnType<typeof build>) =>
    plan.windows.find((w) => w.type === 'INTRA_WORKOUT')

  it.each([0.5, 1, 2])('fuels a race of %s h as its race plan does', (hours) => {
    const race = at('a', '09', {
      durationSec: hours * 3600,
      isRace: true,
      strategyOverride: 'HIGH_CARB'
    })
    const card = raceFueling({
      seconds: hours * 3600,
      weightKg: 80,
      carbLimitPerHour: 90,
      sweatRateLph: 0.8,
      sodiumMgPerLiter: 750
    })
    const plan = build([race])
    expect(during(plan)?.targetCarbs ?? 0).toBe(card.carbsTotal)
    expect(during(plan)?.targetFluid ?? 0).toBe((card.fluidPerHourMl?.high ?? 0) * hours)
    expect(during(plan)?.targetSodium ?? 0).toBe((card.sodiumPerHourMg ?? 0) * hours)
  })

  it('fuels a short leg at the rate of its whole race, but not the swim', () => {
    const leg = (type: string) =>
      build([at('a', '09', { type, durationSec: 2400, isRace: true, raceDurationSec: 2.5 * 3600 })])
    expect(during(leg('Run'))).toMatchObject({ targetCarbs: 60, targetFluid: 533 })
    expect(during(leg('Swim'))).toBeUndefined()
  })

  it('plans no intake during the swim of a long triathlon', () => {
    const swim = at('a', '09', {
      type: 'Swim',
      durationSec: 3600,
      isRace: true,
      raceDurationSec: 6 * 3600
    })
    expect(during(build([swim]))).toBeUndefined()
  })

  it('keeps the meals of several sessions within the sodium of the day', () => {
    const plan = build([at('a', '08'), at('b', '12'), at('c', '16')])
    expect(plan.windows.filter((w) => w.type === 'PRE_WORKOUT')).toHaveLength(3)
    const total = plan.windows.reduce((sum, w) => sum + (w.targetSodium || 0), 0)
    expect(total).toBeLessThanOrEqual(plan.dailyTotals.sodium)
    expect(total).toBeGreaterThan(plan.dailyTotals.sodium - 50)
  })

  it('plans no window of no length', () => {
    const plan = build([at('a', '09')], { preWorkoutWindow: 0, postWorkoutWindow: 0 })
    expect(plan.windows.filter((w) => /PRE|POST/.test(w.type))).toEqual([])
    expect(plan.windows.reduce((sum, w) => sum + w.targetCarbs, 0)).toBe(plan.dailyTotals.carbs)
  })
})

describe('one session with no fueling of its own', () => {
  const slotNames = (workouts: any[]) =>
    buildDayFuelingPlan(profile, workouts, { date: DAY, mealSlots })
      .windows.filter((window) => window.type === 'DAILY_BASE')
      .map((window) => window.slotName)

  it('keeps no meal in the middle of it', () => {
    const run = workout({
      type: 'Run',
      durationSec: 45 * 60,
      workIntensity: 0.6,
      startTime: new Date('2026-07-21T10:45:00.000Z')
    })
    expect(slotNames([run])).toEqual(['Breakfast', 'Dinner'])
    expect(slotNames([])).toEqual(['Breakfast', 'Lunch', 'Dinner'])
  })

  it('moves that meal behind it when the athlete has no recovery meal', () => {
    const run = workout({
      durationSec: 45 * 60,
      workIntensity: 0.6,
      startTime: new Date('2026-07-21T10:45:00.000Z')
    })
    const athlete = { ...profile, preWorkoutWindow: 0, postWorkoutWindow: 0 }
    const { windows } = buildDayFuelingPlan(athlete, [run], { date: DAY, mealSlots })
    expect(windows.map(({ startTime }) => startTime.slice(11, 16))).toEqual([
      '06:00',
      '11:30',
      '18:00'
    ])
  })

  it('leaves the notes about a window on it', () => {
    const { windows, notes } = buildDayFuelingPlan(
      profile,
      [workout({ strategyOverride: 'TRAIN_LOW' })],
      { date: DAY, mealSlots }
    )
    const ofWindows = windows.flatMap((window) => window.notes ?? [])
    expect(ofWindows.length).toBe(2)
    expect(notes).toEqual(expect.arrayContaining(ofWindows))
  })
})
