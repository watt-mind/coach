import { beforeEach, describe, expect, it, vi } from 'vitest'

import { nutritionRepository } from '../../../../../server/utils/repositories/nutritionRepository'

import {
  pinApprovalTargets,
  refuseChangedRecord,
  refuseChangedTarget,
  runBesideOtherApprovals
} from '../../../../../server/utils/chat/approval-pins'

const db = vi.hoisted(() => ({
  day: null as any,
  meals: [] as any[],
  workouts: [] as any[],
  recommendation: null as any,
  message: { metadata: {} } as any
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    nutrition: { findUnique: async () => db.day },
    nutritionPlan: { findFirst: async () => ({ meals: db.meals }) },
    plannedWorkout: {
      findMany: async () => db.workouts,
      findUnique: async () => db.workouts[0] ?? null,
      findFirst: async () => db.workouts[0] ?? null
    },
    chatMessage: {
      findUnique: async () => db.message,
      update: async ({ data }: any) => (db.message = data)
    },
    recommendation: { findUnique: async () => db.recommendation },
    activityRecommendation: { findUnique: async () => db.recommendation }
  }
}))

const date = '2026-12-01'
const banana = { id: 'food-1', name: 'Banana', calories: 100 }
const oats = { id: 'food-0', name: 'Oats', calories: 200 }
const drink = (id: string, time: string, water_ml = 500) => ({
  id,
  name: 'Water',
  entryType: 'HYDRATION',
  water_ml,
  logged_at: `${date}T${time}:00.000Z`
})
const run = (id: string) => ({
  id,
  userId: 'user-1',
  title: 'Long run',
  date: new Date(date),
  startTime: '08:00',
  trainingWeekId: 'week-a'
})
const dinner = (values = {}) => ({
  id: 'meal-1',
  windowType: 'DAILY_BASE:dinner',
  status: 'PLANNED',
  mealJson: { title: 'Pasta' },
  ...values
})

/** Prepares an action, lets the data change, and tells whether the approval is refused. */
async function isRefusedAfter(toolName: string, args: any, change: () => void) {
  const [approval] = await pinApprovalTargets('user-1', [{ toolCallId: 'c', toolName, args }])
  change()
  return !!(await refuseChangedTarget('user-1', approval!))
}

describe('approvals that are given after the data changed', () => {
  beforeEach(() => {
    db.day = { breakfast: [banana, oats], snacks: [drink('water-1', '08:00')], waterMl: 500 }
    db.meals = [dinner(), dinner({ id: 'meal-2', windowType: 'DAILY_BASE:lunch' })]
    db.workouts = [run('run-1')]
    db.recommendation = { generatedAt: new Date('2026-12-01T08:00:00Z') }
  })

  const lookup = { current_date: date, current_time_of_day: '08:00', title_contains: 'long' }
  const cases: Array<[string, any, () => void]> = [
    [
      'accept_recommendation',
      { recommendation_id: 'r', source: 'profile' },
      () => (db.recommendation = { generatedAt: new Date('2026-12-02T08:00:00Z') })
    ],
    [
      'accept_recommendation',
      { recommendation_id: 'r' },
      () => (db.recommendation = { analysisJson: { new_tss: 90 } })
    ],
    ['reschedule_planned_workout', lookup, () => (db.workouts = [run('run-2')])],
    [
      'update_training_week',
      { workout_id: 'run-1', tss_target: 300 },
      () => (db.workouts = [{ ...run('run-1'), trainingWeekId: 'week-b' }])
    ],
    [
      'lock_meal_to_plan',
      { date, window_type: 'DAILY_BASE:dinner', meal: {} },
      () => (db.meals = [dinner({ status: 'DONE' })])
    ],
    [
      'lock_meal_to_plan',
      { date, window_type: 'DAILY_BASE:dinner', meal: {} },
      () => (db.meals = [dinner({ mealJson: { title: 'Pasta', savedAt: '2026-12-01T09:00Z' } })])
    ],
    [
      'delete_nutrition_item',
      { date, meal_type: 'breakfast' },
      () => (db.day = { breakfast: [banana, { id: 'food-2', name: 'Oatmeal' }] })
    ],
    [
      'delete_nutrition_item',
      { date, meal_type: 'breakfast', item_name: 'banana' },
      () => (db.day = { breakfast: [{ ...banana, id: 'food-2' }] })
    ],
    [
      'delete_hydration',
      { date, volume_ml: 500 },
      () => (db.day = { snacks: [drink('water-2', '12:00')] })
    ],
    [
      'delete_hydration',
      { date },
      () => (db.day = { snacks: [...db.day.snacks, drink('water-2', '12:00')] })
    ],
    [
      'log_hydration_intake',
      { date, mode: 'SET', volume_ml: 2000 },
      () => (db.day = { snacks: [...db.day.snacks, drink('water-2', '12:00')] })
    ]
  ]

  it.each(cases)('refuses %s %j when its target changed', async (toolName, args, change) => {
    await expect(isRefusedAfter(toolName, args, change)).resolves.toBe(true)
  })

  it.each(cases)('runs %s %j when nothing changed', async (toolName, args) => {
    await expect(isRefusedAfter(toolName, args, () => {})).resolves.toBe(false)
  })

  it.each(cases)('runs %s %j that was prepared without a target', async (toolName, args) => {
    await expect(refuseChangedTarget('user-1', { toolName, args })).resolves.toBeNull()
  })

  it.each<[string, any, () => void]>([
    [
      'delete_nutrition_item',
      { date, meal_type: 'breakfast' },
      () => (db.day = { ...db.day, lunch: [{ id: 'food-3', name: 'Rice' }] })
    ],
    [
      'delete_nutrition_item',
      { date, meal_type: 'snacks' },
      () => (db.day = { snacks: [...db.day.snacks, drink('water-2', '12:00')] })
    ],
    [
      'delete_hydration',
      { date, volume_ml: 500 },
      () => (db.day = { snacks: [...db.day.snacks, drink('water-2', '12:00', 250)] })
    ],
    [
      'lock_meal_to_plan',
      { date, window_type: 'DAILY_BASE:dinner', meal: {} },
      () =>
        (db.meals = [
          dinner(),
          dinner({ id: 'meal-2', windowType: 'DAILY_BASE:lunch', status: 'DONE' })
        ])
    ],
    [
      'delete_nutrition_item',
      { date, meal_type: 'breakfast' },
      // A sync works out the calories anew and appends the item again
      () =>
        (db.day = {
          ...db.day,
          breakfast: [db.day.breakfast[1], { ...banana, calories: 100.00000000000001 }]
        })
    ],
    [
      'lock_meal_to_plan',
      { date, window_type: 'PRE_WORKOUT', meal: {} },
      () =>
        (db.meals = [
          dinner({
            windowType: 'PRE_WORKOUT#1',
            mealJson: { title: 'Another pick of the draft', autoGenerated: true }
          })
        ])
    ],
    ['delete_planned_workout', { workout_id: 'run-1' }, () => (db.workouts = [])]
  ])('runs %s %j when something else changed', async (toolName, args, change) => {
    await expect(isRefusedAfter(toolName, args, change)).resolves.toBe(false)
  })

  const clearBreakfast = {
    toolCallId: 'c',
    toolName: 'delete_nutrition_item',
    args: { date, meal_type: 'breakfast' }
  }

  it('checks the day as it is read for the write', async () => {
    const [approval] = await pinApprovalTargets('user-1', [clearBreakfast])

    expect(refuseChangedRecord(approval!, db.day)).toBeNull()
    expect(refuseChangedRecord(approval!, { ...db.day, breakfast: [oats] })).toMatchObject({
      success: false
    })
    expect(refuseChangedRecord(clearBreakfast, { breakfast: [] })).toBeNull()
  })

  it('refuses an action whose target could not be read when it was prepared', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const read = vi.spyOn(nutritionRepository, 'getByDate')
    try {
      read.mockRejectedValueOnce(new Error('down')).mockRejectedValueOnce(new Error('down'))
      const [approval] = await pinApprovalTargets('user-1', [clearBreakfast])
      await expect(refuseChangedTarget('user-1', approval!)).resolves.toMatchObject({
        success: false
      })

      read.mockRejectedValueOnce(new Error('down'))
      const [second] = await pinApprovalTargets('user-1', [clearBreakfast])
      await expect(refuseChangedTarget('user-1', second!)).resolves.toBeNull()
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('keeps the session of the window that a meal was prepared for', async () => {
    db.day = {
      fuelingPlan: {
        windows: ['a', 'b'].map((id, index) => ({
          type: 'PRE_WORKOUT',
          windowKey: `PRE_WORKOUT#${index + 1}`,
          plannedWorkoutIds: [id]
        }))
      }
    }
    const lock = (args: any) => ({
      toolName: 'lock_meal_to_plan',
      args: { date, window_type: 'PRE_WORKOUT#2', meal: {}, ...args }
    })

    const [second, bare, named] = await pinApprovalTargets('user-1', [
      lock({}),
      lock({ window_type: 'PRE_WORKOUT' }),
      lock({ planned_workout_ids: ['b'] })
    ])
    expect(second!.plannedWorkoutIds).toEqual(['b'])
    expect(bare!.plannedWorkoutIds).toEqual(['a'])
    expect(named!.plannedWorkoutIds).toBeUndefined()
  })

  describe('several approvals of one answer', () => {
    const lock = (toolCallId: string, window_type: string) => ({
      toolCallId,
      toolName: 'lock_meal_to_plan',
      args: { date, window_type, meal: {} }
    })
    const save = (id: string, windowType: string) =>
      db.meals.push(dinner({ id, windowType, mealJson: { title: 'Rice', allocation: {} } }))

    const prepare = async () => {
      const pendingApprovals = await pinApprovalTargets('user-1', [
        lock('a', 'PRE_WORKOUT#1'),
        lock('b', 'PRE_WORKOUT#2')
      ])
      db.message = { metadata: { pendingApprovals, other: 1 } }
      return { id: 'message-1', approvals: pendingApprovals }
    }
    const isSecondRefused = async () =>
      !!(await refuseChangedTarget('user-1', db.message.metadata.pendingApprovals[1]))

    it('runs the second one after the first changed its target', async () => {
      await runBesideOtherApprovals('user-1', await prepare(), 'a', async () => {
        save('meal-3', 'PRE_WORKOUT#1')
        return { success: true }
      })

      await expect(isSecondRefused()).resolves.toBe(false)
      expect(db.message.metadata.other).toBe(1)
    })

    it('still refuses the second one when something else changed its target', async () => {
      const message = await prepare()
      save('meal-4', 'PRE_WORKOUT#2')
      await runBesideOtherApprovals('user-1', message, 'a', async () => {
        save('meal-3', 'PRE_WORKOUT#1')
        return { success: true }
      })

      await expect(isSecondRefused()).resolves.toBe(true)
    })

    it('leaves the others alone when the first is refused', async () => {
      await runBesideOtherApprovals('user-1', await prepare(), 'a', async () => {
        save('meal-4', 'PRE_WORKOUT#2')
        return { success: false }
      })

      await expect(isSecondRefused()).resolves.toBe(true)
    })
  })
})
