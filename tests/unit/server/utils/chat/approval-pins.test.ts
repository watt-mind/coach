import { beforeEach, describe, expect, it, vi } from 'vitest'

import { nutritionRepository } from '../../../../../server/utils/repositories/nutritionRepository'

import {
  pinApprovalTargets,
  refuseChangedRecord,
  refuseChangedTarget,
  runBesideOtherApprovals
} from '../../../../../server/utils/chat/approval-pins'
import { hashToolArgs } from '../../../../../server/utils/chat/turns'

const db = vi.hoisted(() => ({
  day: null as any,
  meals: [] as any[],
  workouts: [] as any[],
  recommendation: null as any,
  event: null as any,
  wellness: null as any,
  week: null as any,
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
    trainingWeek: { findFirst: async ({ where }: any) => db.week && { ...db.week, id: where.id } },
    chatMessage: {
      findUnique: async () => db.message,
      update: async ({ data }: any) => (db.message = data)
    },
    wellness: { findUnique: async () => db.wellness },
    athleteJourneyEvent: { findUnique: async () => db.event },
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
const athleteWellness = (values: object) => ({
  ...db.wellness,
  ...values,
  history: [...db.wellness.history, { source: 'manual', changedFields: Object.keys(values) }]
})
const run = (id: string) => ({
  id,
  userId: 'user-1',
  title: 'Long run',
  date: new Date(date),
  startTime: '08:00',
  completed: false,
  completionStatus: 'PENDING',
  completedWorkouts: [],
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
    db.wellness = {
      sleepHours: 7,
      restingHr: 50,
      history: [
        { source: 'garmin', changes: 'created', changedFields: ['sleepHours', 'restingHr'] }
      ]
    }
    db.event = {
      id: 'event-1',
      timestamp: new Date('2026-12-01T08:00:00Z'),
      eventType: 'SYMPTOM',
      category: 'GI_DISTRESS',
      severity: 5,
      description: null
    }
    db.week = {
      startDate: new Date('2027-01-11'),
      endDate: new Date('2027-01-17'),
      block: { trainingPlanId: 'plan-1' }
    }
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
      'update_training_week',
      { week_id: 'week-a', volume_target_minutes: 0 },
      () => {
        db.week = {
          ...db.week,
          startDate: new Date('2027-01-18'),
          endDate: new Date('2027-01-24')
        }
      }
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
    ],
    [
      'update_daily_wellness',
      { date, sleep_hours: 8 },
      () => (db.wellness = athleteWellness({ sleepHours: 6 }))
    ],
    ...['update_wellness_event', 'delete_wellness_event'].flatMap((toolName) =>
      [
        { severity: 9 },
        { description: 'After the gel' },
        { category: 'MOOD' },
        { eventType: 'RECOVERY_NOTE' },
        { timestamp: new Date('2026-12-01T09:00:00Z') }
      ].map((values): [string, any, () => void] => [
        toolName,
        { id: 'event-1' },
        () => (db.event = { ...db.event, ...values })
      ])
    ),
    ...['delete_planned_workout', 'delete_workout', 'skip_planned_workout'].flatMap(
      (toolName): [string, any, () => void][] => [
        [
          toolName,
          { workout_id: 'run-1' },
          () => (db.workouts = [{ ...run('run-1'), date: new Date('2026-12-05') }])
        ],
        [
          toolName,
          { workout_id: 'run-1' },
          () => (db.workouts = [{ ...run('run-1'), title: 'Race' }])
        ],
        [
          toolName,
          { workout_id: 'run-1' },
          () =>
            (db.workouts = [{ ...run('run-1'), completed: true, completionStatus: 'COMPLETED' }])
        ]
      ]
    )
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

  it('accepts an earlier approval of a skip only while the session is not done', async () => {
    const approval = {
      toolName: 'skip_planned_workout',
      args: { workout_id: 'run-1' },
      targetHash: hashToolArgs([date, '08:00', 'Long run', null])
    }
    await expect(refuseChangedTarget('user-1', approval)).resolves.toBeNull()
    db.workouts = [{ ...run('run-1'), completed: true }]
    await expect(refuseChangedTarget('user-1', approval)).resolves.toMatchObject({ success: false })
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
    ['delete_planned_workout', { workout_id: 'run-1' }, () => (db.workouts = [])],
    [
      'update_daily_wellness',
      { date, sleep_hours: 8 },
      () => (db.wellness = athleteWellness({ mood: 6 }))
    ],
    [
      'update_daily_wellness',
      { date, sleep_hours: 8 },
      () => (db.wellness = { ...db.wellness, sleepHours: 7.5 })
    ],
    ['delete_wellness_event', { id: 'event-1' }, () => (db.event = null)],
    [
      'delete_wellness_event',
      { id: 'event-1' },
      () => (db.event = { ...db.event, metabolicSnapshot: { glycogenLevel: 40 } })
    ]
  ])('runs %s %j when something else changed', async (toolName, args, change) => {
    await expect(isRefusedAfter(toolName, args, change)).resolves.toBe(false)
  })

  describe('a correction of a logged food', () => {
    const bar = { id: 'food-9', name: 'Bar', amount: 1, unit: 'bar', calories: 200, carbs: 30 }
    const args = (change: object) => ({
      date,
      meal_type: 'breakfast',
      updates: [{ item_id: 'food-9', ...change }]
    })
    const changedTo = (values: object) => () => (db.day = { breakfast: [{ ...bar, ...values }] })
    beforeEach(() => (db.day = { breakfast: [bar] }))

    it.each([
      [{ carbs: 32 }, { carbs: 35 }],
      [{ protein: 25 }, { protein: 15 }],
      [{ amount: 2 }, { carbs: 35 }],
      [{ unit: 'g' }, { unit: 'piece' }]
    ])('is refused for %o after the entry changed to %o', async (change, values) => {
      expect(await isRefusedAfter('patch_nutrition_items', args(change), changedTo(values))).toBe(
        true
      )
    })

    it('runs for an unchanged entry, whatever a sync rounds differently', async () => {
      const refused = await isRefusedAfter(
        'patch_nutrition_items',
        args({ carbs: 32 }),
        changedTo({ carbs: 30.0000001, fiber: 4 })
      )
      expect(refused).toBe(false)
    })

    it('runs one that an earlier version prepared', async () => {
      const target = [JSON.stringify(['food-9', 'Bar', 1, null, 200, 0, null])]
      expect(
        await refuseChangedTarget('user-1', {
          toolName: 'patch_nutrition_items',
          args: args({ carbs: 32 }),
          targetHash: hashToolArgs(target)
        })
      ).toBeNull()
    })
  })

  describe('an entry named by its ID', () => {
    const pear = { ...banana, name: 'Pear' }
    const replaceFood = () => (db.day = { ...db.day, breakfast: [pear, oats] })
    const actions: Array<[string, any]> = [
      ['delete_nutrition_item', { date, meal_type: 'breakfast', item_id: 'food-1' }],
      [
        'patch_nutrition_items',
        { date, meal_type: 'breakfast', updates: [{ item_id: 'food-1', amount: 2 }] }
      ],
      ['delete_hydration', { date, item_id: 'water-1' }]
    ]
    const replace = (toolName: string) => () => {
      if (toolName !== 'delete_hydration') return replaceFood()
      db.day = { ...db.day, snacks: [drink('water-1', '08:00', 750)] }
    }

    it.each(actions)('refuses %s after the ID holds something else', async (toolName, args) => {
      await expect(isRefusedAfter(toolName, args, replace(toolName))).resolves.toBe(true)
    })

    it.each(actions)('runs %s after other entries changed', async (toolName, args) => {
      const other = () => (db.day = { ...db.day, lunch: [{ id: 'food-3', name: 'Rice' }] })
      await expect(isRefusedAfter(toolName, args, other)).resolves.toBe(false)
    })

    it.each(actions)('runs %s that was stored without a snapshot', async (toolName, args) => {
      replace(toolName)()
      await expect(refuseChangedTarget('user-1', { toolName, args })).resolves.toBeNull()
      expect(refuseChangedRecord({ toolName, args }, db.day)).toBeNull()
    })
  })

  describe('the water of a day', () => {
    const set = ['log_hydration_intake', { date, mode: 'SET', volume_ml: 2000 }] as const
    const clear = ['delete_hydration', { date }] as const
    const soup = { id: 'soup', name: 'Soup', fluidMl: 300, calories: 150 }

    it.each([set, clear])(
      'refuses %s %j after a newer total without entries',
      async (...action) => {
        await expect(isRefusedAfter(...action, () => (db.day.waterMl = 2500))).resolves.toBe(true)
      }
    )

    it.each([set, clear])(
      'refuses %s %j after a correction to less than the drinks (CW-1514)',
      async (...action) => {
        db.day = { snacks: [drink('water-1', '08:00')], waterMl: 500 }
        await expect(isRefusedAfter(...action, () => (db.day.waterMl = 300))).resolves.toBe(true)
      }
    )

    it('refuses a new total after food with fluid, but not after a change of other food', async () => {
      const log = (item: any) => () => (db.day = { ...db.day, breakfast: [banana, oats, item] })
      await expect(isRefusedAfter(...set, log({ id: 'x', name: 'Rice' }))).resolves.toBe(false)
      await expect(isRefusedAfter(...set, log(soup))).resolves.toBe(true)
    })

    it('allows a new total after a first meal, with which some water is only assumed', async () => {
      // 500 ml drunk and 400 ml assumed with each meal
      db.day.waterMl = 900
      const logRice = () =>
        (db.day = { ...db.day, lunch: [{ id: 'x', name: 'Rice' }], waterMl: db.day.waterMl + 400 })
      await expect(isRefusedAfter(...set, logRice)).resolves.toBe(false)
    })

    it('clears the drinks after food that adds its own water', async () => {
      db.day = { snacks: [drink('water-1', '08:00')], waterMl: 1500 }
      const logSoup = () => (db.day = { ...db.day, lunch: [soup], waterMl: 1800 })
      await expect(isRefusedAfter(...clear, logSoup)).resolves.toBe(false)
    })

    it.each([set, clear])('runs %s %j that an earlier version prepared', async (toolName, args) => {
      const targetHash = hashToolArgs([
        JSON.stringify(['water-1', 'Water', null, null, 0, 500, `${date}T08:00:00.000Z`])
      ])
      const approval = { toolName, args, targetHash }
      db.day.waterMl = 2500
      await expect(refuseChangedTarget('user-1', approval)).resolves.toBeNull()
      expect(refuseChangedRecord(approval, db.day)).toBeNull()
      db.day.snacks = []
      await expect(refuseChangedTarget('user-1', approval)).resolves.not.toBeNull()
    })
  })

  describe('a meal for one of two sessions', () => {
    const window = (id: string, number: number) => ({
      type: 'PRE_WORKOUT',
      windowKey: `PRE_WORKOUT#${number}`,
      plannedWorkoutIds: [id],
      startTime: `${date}T${id === 'morning' ? '06' : '16'}:00:00.000Z`
    })
    const mealOf = (id: string, number: number, values = {}) =>
      dinner({
        id: `meal-${id}`,
        windowType: `PRE_WORKOUT#${number}`,
        targetJson: { plannedWorkoutIds: [id] },
        ...values
      })
    const args = { date, window_type: 'PRE_WORKOUT#2', meal: {} }

    beforeEach(() => {
      db.day = { fuelingPlan: { windows: [window('morning', 1), window('afternoon', 2)] } }
      db.meals = [mealOf('morning', 1), mealOf('afternoon', 2)]
    })

    it.each([{}, { planned_workout_ids: ['afternoon'] }])(
      'depends on the meal of that session only %j',
      async (named) => {
        const lock = { ...args, ...named }
        const eat = (id: string, number: number) => () =>
          (db.meals = db.meals.map((meal) =>
            meal.id === `meal-${id}` ? mealOf(id, number, { status: 'DONE' }) : meal
          ))
        await expect(isRefusedAfter('lock_meal_to_plan', lock, eat('morning', 1))).resolves.toBe(
          false
        )
        await expect(isRefusedAfter('lock_meal_to_plan', lock, eat('afternoon', 2))).resolves.toBe(
          true
        )
      }
    )

    it('follows the session when the other one is removed with its meal', async () => {
      const remove = () => {
        db.day = { fuelingPlan: { windows: [window('afternoon', 1)] } }
        db.meals = [mealOf('afternoon', 2)]
      }
      await expect(isRefusedAfter('lock_meal_to_plan', args, remove)).resolves.toBe(false)
    })

    it('notices a first meal chosen for the session', async () => {
      db.meals = [mealOf('morning', 1)]
      const choose = () => db.meals.push(mealOf('afternoon', 2))
      await expect(isRefusedAfter('lock_meal_to_plan', args, choose)).resolves.toBe(true)
    })

    it('runs one that an earlier version prepared', async () => {
      const approval = {
        toolName: 'lock_meal_to_plan',
        args,
        plannedWorkoutIds: ['afternoon'],
        targetHash: hashToolArgs([
          ['meal-afternoon', 'Pasta', 'PLANNED'],
          ['meal-morning', 'Pasta', 'PLANNED']
        ])
      }
      await expect(refuseChangedTarget('user-1', approval)).resolves.toBeNull()
    })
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
