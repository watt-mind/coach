import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  pinApprovalTargets,
  refuseChangedTarget
} from '../../../../../server/utils/chat/approval-pins'

const db = vi.hoisted(() => ({
  day: null as any,
  meals: [] as any[],
  workouts: [] as any[],
  recommendation: null as any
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
    recommendation: { findUnique: async () => db.recommendation },
    activityRecommendation: { findUnique: async () => db.recommendation }
  }
}))

const date = '2026-12-01'
const banana = { id: 'food-1', name: 'Banana', calories: 100 }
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
    db.day = { breakfast: [banana], snacks: [drink('water-1', '08:00')], waterMl: 500 }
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
    ['delete_planned_workout', { workout_id: 'run-1' }, () => (db.workouts = [])]
  ])('runs %s %j when something else changed', async (toolName, args, change) => {
    await expect(isRefusedAfter(toolName, args, change)).resolves.toBe(false)
  })
})
