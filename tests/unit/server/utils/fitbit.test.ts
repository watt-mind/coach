import { describe, expect, it } from 'vitest'
import {
  mergeFitbitNutritionWithExisting,
  normalizeFitbitNutrition,
  normalizeFitbitWellness
} from '../../../../server/utils/fitbit'

describe('fitbit nutrition normalization and merge', () => {
  it('assigns logged_at using meal schedule settings', () => {
    const normalized = normalizeFitbitNutrition(
      {
        foods: [
          {
            logDate: '2026-02-20',
            logId: 123,
            loggedFood: {
              mealTypeId: 1,
              name: 'Oatmeal',
              amount: 1,
              calories: 250,
              unit: { name: 'serving', plural: 'servings' }
            },
            nutritionalValues: {
              calories: 250,
              carbs: 42,
              protein: 8,
              fat: 5
            }
          }
        ],
        summary: {
          calories: 250,
          carbs: 42,
          protein: 8,
          fat: 5
        }
      },
      { summary: { water: 500 } },
      { goals: { calories: 2200 } },
      'user-1',
      '2026-02-20',
      {
        timezone: 'Australia/Sydney',
        mealPattern: [
          { name: 'Breakfast', time: '09:15' },
          { name: 'Lunch', time: '13:00' },
          { name: 'Dinner', time: '19:00' },
          { name: 'Snack', time: '16:00' }
        ]
      }
    )

    const breakfastItems = normalized.breakfast as any[]
    expect(Array.isArray(breakfastItems)).toBe(true)
    expect(breakfastItems[0]?.id).toBe('fitbit:123')
    expect(breakfastItems[0]?.fitbitLogId).toBe(123)
    expect(breakfastItems[0]?.fitbitTimeDerived).toBe(true)
    expect(typeof breakfastItems[0]?.logged_at).toBe('string')
    expect(breakfastItems[0]?.logged_at).toContain('T')
  })

  it('preserves manually edited fitbit logged_at across sync and keeps manual items', () => {
    const incoming = {
      userId: 'user-1',
      date: new Date('2026-02-20T00:00:00.000Z'),
      breakfast: [
        {
          id: 'fitbit:123',
          fitbitLogId: 123,
          logId: 123,
          name: 'Oatmeal',
          source: 'fitbit',
          logged_at: '2026-02-19T22:15:00.000Z',
          fitbitTimeDerived: true
        }
      ],
      lunch: null,
      dinner: null,
      snacks: null
    }

    const existing = {
      userId: 'user-1',
      date: new Date('2026-02-20T00:00:00.000Z'),
      breakfast: [
        {
          id: 'fitbit:123',
          fitbitLogId: 123,
          logId: 123,
          name: 'Oatmeal',
          source: 'fitbit',
          logged_at: '2026-02-20T00:45:00.000Z',
          fitbitTimeDerived: false
        },
        {
          id: 'manual-1',
          name: 'Coffee',
          source: 'manual',
          logged_at: '2026-02-20T00:55:00.000Z'
        }
      ],
      lunch: null,
      dinner: null,
      snacks: null
    }

    const merged = mergeFitbitNutritionWithExisting(incoming, existing)
    const breakfastItems = (merged.breakfast || []) as any[]

    const fitbitItem = breakfastItems.find((item) => item.fitbitLogId === 123)
    const manualItem = breakfastItems.find((item) => item.id === 'manual-1')

    expect(fitbitItem?.logged_at).toBe('2026-02-20T00:45:00.000Z')
    expect(fitbitItem?.fitbitTimeDerived).toBe(false)
    expect(manualItem?.name).toBe('Coffee')
  })

  it('preserves app-only fields like absorptionType for matched fitbit items', () => {
    const incoming = {
      userId: 'user-1',
      date: new Date('2026-02-20T00:00:00.000Z'),
      breakfast: [
        {
          id: 'fitbit:123',
          fitbitLogId: 123,
          logId: 123,
          name: 'Oatmeal',
          source: 'fitbit',
          logged_at: '2026-02-19T22:15:00.000Z',
          fitbitTimeDerived: true,
          calories: 250
        }
      ],
      lunch: null,
      dinner: null,
      snacks: null
    }

    const existing = {
      userId: 'user-1',
      date: new Date('2026-02-20T00:00:00.000Z'),
      breakfast: [
        {
          id: 'fitbit:123',
          fitbitLogId: 123,
          logId: 123,
          name: 'Oatmeal',
          source: 'fitbit',
          logged_at: '2026-02-20T00:45:00.000Z',
          fitbitTimeDerived: true,
          absorptionType: 'DENSE'
        }
      ],
      lunch: null,
      dinner: null,
      snacks: null
    }

    const merged = mergeFitbitNutritionWithExisting(incoming, existing)
    const breakfastItems = (merged.breakfast || []) as any[]
    const fitbitItem = breakfastItems.find((item) => item.fitbitLogId === 123)

    expect(fitbitItem?.absorptionType).toBe('DENSE')
    expect(fitbitItem?.calories).toBe(250)
  })

  it('preserves manual meal bucket override when fitbitMealDerived is false', () => {
    const incoming = {
      userId: 'user-1',
      date: new Date('2026-02-20T00:00:00.000Z'),
      breakfast: [
        {
          id: 'fitbit:123',
          fitbitLogId: 123,
          logId: 123,
          name: 'Oatmeal',
          source: 'fitbit',
          logged_at: '2026-02-19T22:15:00.000Z',
          fitbitTimeDerived: true,
          fitbitMealDerived: true
        }
      ],
      lunch: null,
      dinner: null,
      snacks: null
    }

    const existing = {
      userId: 'user-1',
      date: new Date('2026-02-20T00:00:00.000Z'),
      breakfast: [],
      lunch: [
        {
          id: 'fitbit:123',
          fitbitLogId: 123,
          logId: 123,
          name: 'Oatmeal',
          source: 'fitbit',
          fitbitMealDerived: false
        }
      ],
      dinner: null,
      snacks: null
    }

    const merged = mergeFitbitNutritionWithExisting(incoming, existing)

    expect((merged.breakfast || []).some((item: any) => item.fitbitLogId === 123)).toBe(false)
    expect((merged.lunch || []).some((item: any) => item.fitbitLogId === 123)).toBe(true)
    expect(
      (merged.lunch || []).find((item: any) => item.fitbitLogId === 123)?.fitbitMealDerived
    ).toBe(false)
  })

  it('preserves legacy manual logged_at when fitbitTimeDerived flag is missing', () => {
    const incoming = {
      userId: 'user-1',
      date: new Date('2026-02-20T00:00:00.000Z'),
      breakfast: [
        {
          id: 'fitbit:123',
          fitbitLogId: 123,
          logId: 123,
          name: 'Oatmeal',
          source: 'fitbit',
          logged_at: '2026-02-19T22:15:00.000Z'
        }
      ],
      lunch: null,
      dinner: null,
      snacks: null
    }

    const existing = {
      userId: 'user-1',
      date: new Date('2026-02-20T00:00:00.000Z'),
      breakfast: [
        {
          id: 'fitbit:123',
          fitbitLogId: 123,
          logId: 123,
          name: 'Oatmeal',
          source: 'fitbit',
          logged_at: '2026-02-20T00:45:00.000Z'
        }
      ],
      lunch: null,
      dinner: null,
      snacks: null
    }

    const merged = mergeFitbitNutritionWithExisting(incoming, existing)
    const breakfastItems = (merged.breakfast || []) as any[]
    const fitbitItem = breakfastItems.find((item) => item.fitbitLogId === 123)

    expect(fitbitItem?.logged_at).toBe('2026-02-20T00:45:00.000Z')
    expect(fitbitItem?.fitbitTimeDerived).toBe(false)
  })
})

describe('fitbit wellness normalization', () => {
  it('normalizes sleep, HRV, and resting heart rate into wellness fields', () => {
    const normalized = normalizeFitbitWellness(
      {
        sleep: [
          {
            isMainSleep: true,
            startTime: '2026-02-28T23:30:00.000',
            endTime: '2026-03-01T06:45:00.000',
            minutesAsleep: 420,
            efficiency: 88,
            levels: {
              summary: {
                deep: { minutes: 90 },
                light: { minutes: 230 },
                rem: { minutes: 100 },
                wake: { minutes: 25 }
              }
            }
          }
        ],
        summary: {
          totalMinutesAsleep: 420
        }
      },
      {
        hrv: [
          {
            dateTime: '2026-03-01',
            value: {
              dailyRmssd: 54.2
            }
          }
        ]
      },
      {
        'activities-heart': [
          {
            dateTime: '2026-03-01',
            value: {
              restingHeartRate: 47
            }
          }
        ]
      },
      {
        'activities-heart-intraday': {
          dataset: [
            { time: '23:30:00', value: 44 },
            { time: '00:15:00', value: 46 },
            { time: '01:10:00', value: 45 },
            { time: '05:55:00', value: 47 },
            { time: '12:00:00', value: 86 }
          ]
        }
      },
      {
        weight: [{ weight: 71.4 }]
      },
      {
        fat: [{ fat: 14.8 }]
      },
      {
        value: { avg: 96.7 }
      },
      {
        br: [
          {
            value: { breathingRate: 13.2 }
          }
        ]
      },
      'user-1',
      '2026-03-01'
    )

    expect(normalized).not.toBeNull()
    expect(normalized?.hrv).toBe(54.2)
    expect(normalized?.restingHr).toBe(47)
    expect(normalized?.avgSleepingHr).toBe(46)
    expect(normalized?.sleepSecs).toBe(25200)
    expect(normalized?.sleepHours).toBe(7)
    expect(normalized?.sleepScore).toBeNull()
    expect(normalized?.rawJson.sleepLog?.sleep?.[0]?.efficiency).toBe(88)
    expect(normalized?.sleepQuality).toBe(9)
    expect(normalized?.sleepDeepSecs).toBe(5400)
    expect(normalized?.sleepLightSecs).toBe(13800)
    expect(normalized?.sleepRemSecs).toBe(6000)
    expect(normalized?.sleepAwakeSecs).toBe(1500)
    expect(normalized?.weight).toBe(71.4)
    expect(normalized?.bodyFat).toBe(14.8)
    expect(normalized?.spO2).toBe(96.7)
    expect(normalized?.respiration).toBe(13.2)
    expect(normalized?.source).toBe('fitbit')
  })

  it('does not use a later evening or a fallback outside a known sleep window', () => {
    const night = normalizeFitbitWellness(
      {
        sleep: [
          {
            isMainSleep: true,
            minutesAsleep: 300,
            startTime: '2026-02-28T23:00:00',
            endTime: '2026-03-01T04:00:00'
          }
        ]
      },
      null,
      null,
      {
        'activities-heart-intraday': {
          dataset: [
            { time: '05:30:00', value: 100 },
            { time: '23:30:00', value: 120 }
          ]
        }
      },
      null,
      null,
      null,
      null,
      'u',
      '2026-03-01'
    )
    expect(night?.avgSleepingHr).toBeNull()
  })

  it('uses the main night for stages and reconstructs its time in bed without a nap', () => {
    const night = normalizeFitbitWellness(
      {
        sleep: [
          { isMainSleep: false, minutesAsleep: 60 },
          {
            isMainSleep: true,
            minutesAsleep: 420,
            minutesAwake: 15,
            timeInBed: 460,
            levels: {
              summary: { deep: { minutes: 90 }, light: { minutes: 230 }, rem: { minutes: 100 } }
            }
          }
        ],
        summary: {
          totalMinutesAsleep: 480,
          totalTimeInBed: 525,
          stages: { deep: 100, light: 270, rem: 110, wake: 45 }
        }
      },
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      'u',
      '2026-03-01'
    )
    expect(night).toMatchObject({
      sleepDeepSecs: 5400,
      sleepLightSecs: 13800,
      sleepRemSecs: 6000,
      sleepSecs: 25200,
      sleepAwakeSecs: 2400
    })
    expect(night!.sleepSecs! + night!.sleepAwakeSecs!).toBe(460 * 60)
  })

  it('does not fill missing main sleep stages with daily totals that include naps', () => {
    const night = normalizeFitbitWellness(
      {
        sleep: [
          { isMainSleep: true, minutesAsleep: 420 },
          { isMainSleep: false, minutesAsleep: 60 }
        ],
        summary: { stages: { deep: 100, light: 270, rem: 110 } }
      },
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      'u',
      '2026-03-01'
    )
    expect(night?.sleepDeepSecs).toBeNull()
  })

  it('maps sleep score when Fitbit payload includes it', () => {
    const normalized = normalizeFitbitWellness(
      {
        sleep: [
          {
            isMainSleep: true,
            minutesAsleep: 420,
            score: {
              overall: 82
            }
          }
        ]
      },
      { hrv: [] },
      { 'activities-heart': [] },
      { 'activities-heart-intraday': { dataset: [] } },
      { weight: [] },
      { fat: [] },
      { value: {} },
      { br: [] },
      'user-1',
      '2026-03-01'
    )

    expect(normalized?.sleepScore).toBe(82)
  })

  it('treats a zero summary without any sleep logs as missing', () => {
    expect(
      normalizeFitbitWellness(
        { sleep: [], summary: { totalMinutesAsleep: 0 } },
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        'u',
        '2026-03-10'
      )
    ).toBeNull()
  })

  it('returns null when no wellness metrics are available', () => {
    const normalized = normalizeFitbitWellness(
      {
        sleep: [],
        summary: {}
      },
      {
        hrv: []
      },
      {
        'activities-heart': []
      },
      {
        'activities-heart-intraday': {
          dataset: []
        }
      },
      {
        weight: []
      },
      {
        fat: []
      },
      {
        value: {}
      },
      {
        br: []
      },
      'user-1',
      '2026-03-01'
    )

    expect(normalized).toBeNull()
  })

  it('returns null for invalid date input', () => {
    const normalized = normalizeFitbitWellness(
      {
        sleep: [
          {
            isMainSleep: true,
            minutesAsleep: 420
          }
        ]
      },
      { hrv: [] },
      { 'activities-heart': [] },
      { 'activities-heart-intraday': { dataset: [] } },
      { weight: [] },
      { fat: [] },
      { value: {} },
      { br: [] },
      'user-1',
      '2026-13-40'
    )

    expect(normalized).toBeNull()
  })
})

describe('fitbit merge hydration total', () => {
  it('keeps an item marked as covered by a SET hydration total', () => {
    const item = { id: 'fitbit:1', source: 'fitbit', name: 'Coffee' }

    const merged = mergeFitbitNutritionWithExisting(
      { breakfast: [item] } as any,
      { breakfast: [{ ...item, coveredByHydrationTotal: true }] } as any
    )

    expect(merged.breakfast?.[0]).toMatchObject({ coveredByHydrationTotal: true })
  })
})

describe('fitbit sync and water logged by hand (CW-1119)', () => {
  const incoming = { waterMl: 500, breakfast: null, lunch: null, dinner: null, snacks: null }
  const drink = (water_ml: number, extra = {}) => ({
    id: `w${water_ml}`,
    entryType: 'HYDRATION',
    water_ml,
    ...extra
  })

  it('adds quick-added water on top of the synced total (CW-1277)', () => {
    const snacks = [{ ...drink(300), addsToSyncedTotal: true }]
    const merged = mergeFitbitNutritionWithExisting(incoming, { snacks })
    expect(merged.waterMl).toBe(800)
    expect(mergeFitbitNutritionWithExisting(incoming, merged).waterMl).toBe(800)
  })

  it('keeps a total the athlete set', () => {
    const existing = { waterMl: 300, snacks: [drink(300, { setsHydrationTotal: true })] }
    expect(mergeFitbitNutritionWithExisting(incoming, existing).waterMl).toBe(300)
  })

  it('does not drop below the drinks the athlete added', () => {
    const existing = { waterMl: 1250, snacks: [drink(750), drink(500)] }
    expect(mergeFitbitNutritionWithExisting(incoming, existing).waterMl).toBe(1250)
    expect(mergeFitbitNutritionWithExisting({ ...incoming, waterMl: 2000 }, existing).waterMl).toBe(
      2000
    )
  })

  it('uses the Fitbit total when nothing was logged by hand', () => {
    expect(mergeFitbitNutritionWithExisting(incoming, { waterMl: 900 }).waterMl).toBe(500)
  })
})

describe('fitbit totals next to food from elsewhere', () => {
  const date = new Date('2026-07-21T00:00:00Z')
  const manual = { id: 'm1', source: 'manual', calories: 200, carbs: 30 }
  const incoming = {
    date,
    calories: 300,
    carbs: 60,
    protein: null,
    breakfast: [{ id: 'fitbit:1', logId: 1, source: 'fitbit', calories: 300, carbs: 60 }]
  }

  it('adds them to Fitbit totals once, however often it syncs', () => {
    const first = mergeFitbitNutritionWithExisting(incoming, { lunch: [manual] })
    const second = mergeFitbitNutritionWithExisting(incoming, first)

    expect(first).toMatchObject({ calories: 500, carbs: 90 })
    expect(second).toMatchObject({ calories: 500, carbs: 90 })
  })

  it('keeps summary figures that the Fitbit rows do not carry', () => {
    const merged = mergeFitbitNutritionWithExisting(
      { ...incoming, breakfast: [{ id: 'fitbit:1', logId: 1, source: 'fitbit' }] },
      { lunch: [manual] }
    )

    expect(merged).toMatchObject({ calories: 500, carbs: 90 })
  })

  it('rounds top-level Int columns (calories, waterMl, caloriesGoal) in normalizeFitbitNutrition', () => {
    const normalized = normalizeFitbitNutrition(
      { foods: [], summary: { calories: 1845.7 } },
      { summary: { water: 236.588 } },
      { goals: { calories: 2200.4 } },
      'user-1',
      '2026-07-21'
    )

    expect(normalized.calories).toBe(1846)
    expect(normalized.waterMl).toBe(237)
    expect(normalized.caloriesGoal).toBe(2200)
  })
})

it('keeps the fluid of a drink logged as food when Fitbit reports no water (CW-1391)', () => {
  const juice = { id: 'j', name: 'Juice', source: 'ai', amount: 500, unit: 'ml', calories: 220 }
  const merged = mergeFitbitNutritionWithExisting(
    { waterMl: 0, breakfast: null, lunch: null, dinner: null, snacks: null },
    { snacks: [juice] }
  )
  expect(merged.waterMl).toBe(500)
})
