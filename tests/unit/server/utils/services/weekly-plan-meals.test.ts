import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nutritionPlanService } from '../../../../../server/utils/services/nutritionPlanService'
import { metabolicService } from '../../../../../server/utils/services/metabolicService'

const state = vi.hoisted(() => ({
  plans: [] as any[],
  meals: [] as any[],
  nutrition: null as any,
  /** The row of the day before or after `nutrition`. */
  nearbyNutrition: null as any,
  timezone: 'UTC',
  settings: null as any,
  clock: 0,
  /** Runs once, right before the next write of a saved meal or of the day. */
  interfere: null as null | (() => void)
}))

vi.mock('../../../../../server/utils/db', () => {
  const touch = () => new Date(1_000_000 + ++state.clock)
  const interfere = () => {
    const run = state.interfere
    state.interfere = null
    run?.()
  }
  const guarded = (row: any, where: any) => {
    if (!row || (where.updatedAt && row.updatedAt.getTime() !== where.updatedAt.getTime())) {
      throw Object.assign(new Error('Record not found'), { code: 'P2025' })
    }
    return row
  }
  const rowOf = (day: Date) =>
    [state.nutrition, state.nearbyNutrition].find((row) => +(row?.date ?? 0) === +day) ?? null
  const withMeals = (plan: any, include: any) => {
    if (!plan) return null
    const date = include?.meals?.where?.date
    const from = date instanceof Date ? date : date?.gte
    const to = date instanceof Date ? date : date?.lte
    const meals = state.meals
      .filter(
        (meal) => meal.planId === plan.id && (!date || (meal.date >= from && meal.date <= to))
      )
      .map((meal) => structuredClone(meal))
    return { ...structuredClone(plan), ...(include && { meals }) }
  }
  const planMatches = (plan: any, where: any) =>
    (!where.id || plan.id === where.id) &&
    (!(where.startDate instanceof Date) || +plan.startDate === +where.startDate) &&
    (!where.startDate?.lte || plan.startDate <= where.startDate.lte) &&
    (!where.endDate?.gte || plan.endDate >= where.endDate.gte)
  const addMeal = (data: any) => {
    const row = { id: `new-${state.meals.length}`, ...structuredClone(data), updatedAt: touch() }
    state.meals.push(row)
    return row
  }
  const prisma: any = {
    $transaction: (writes: Promise<unknown>[]) => Promise.all(writes),
    nutritionPlan: {
      findFirst: async ({ where, include }: any) =>
        withMeals(
          state.plans.find((plan) => planMatches(plan, where)),
          include
        ),
      findMany: async ({ where, include }: any) =>
        state.plans
          .filter((plan) => planMatches(plan, where))
          .map((plan) => withMeals(plan, include)),
      create: async ({ data, include }: any) => {
        const plan = { id: `plan-${state.plans.length + 1}`, ...data, updatedAt: touch() }
        state.plans.push(plan)
        return withMeals(plan, include)
      },
      update: async ({ where, data }: any) =>
        Object.assign(
          guarded(
            state.plans.find((plan) => plan.id === where.id),
            where
          ),
          structuredClone(data),
          { updatedAt: touch() }
        )
    },
    nutritionPlanMeal: {
      findUnique: async ({ where }: any) => {
        const meal = state.meals.find((row) => row.id === where.id)
        return meal ? { ...structuredClone(meal), plan: { userId: 'user-1' } } : null
      },
      update: async ({ where, data }: any) => {
        interfere()
        const row = guarded(
          state.meals.find((meal) => meal.id === where.id),
          where
        )
        return structuredClone(Object.assign(row, structuredClone(data), { updatedAt: touch() }))
      },
      delete: async ({ where }: any) => {
        interfere()
        const row = guarded(
          state.meals.find((meal) => meal.id === where.id),
          where
        )
        state.meals.splice(state.meals.indexOf(row), 1)
      },
      create: async ({ data }: any) => {
        interfere()
        const isTaken = state.meals.some(
          (meal) =>
            meal.planId === data.planId &&
            +meal.date === +data.date &&
            meal.windowType === data.windowType
        )
        if (isTaken) throw Object.assign(new Error('Key is taken'), { code: 'P2002' })
        return structuredClone(addMeal(data))
      },
      upsert: async ({ where, create, update }: any) => {
        const key = where.planId_date_windowType
        const row = state.meals.find(
          (meal) =>
            meal.planId === key.planId &&
            +meal.date === +key.date &&
            meal.windowType === key.windowType
        )
        return structuredClone(
          row
            ? Object.assign(row, structuredClone(update), { updatedAt: touch() })
            : addMeal(create)
        )
      },
      createMany: async ({ data }: any) => data.forEach(addMeal)
    },
    nutrition: {
      findUnique: async ({ where }: any) => structuredClone(rowOf(where.userId_date.date)),
      update: async ({ where, data }: any) => {
        interfere()
        const row = [state.nutrition, state.nearbyNutrition].find((day) => day?.id === where.id)
        return Object.assign(guarded(row, where), structuredClone(data), {
          updatedAt: touch()
        })
      }
    },
    userNutritionSettings: { findUnique: async () => state.settings },
    user: { findUnique: async () => ({ weight: 70, timezone: state.timezone }) },
    mealOptionCatalog: {
      findMany: async () =>
        ['BASE', 'PRE', 'INTRA', 'POST'].map((windowType) => ({
          id: `template-${windowType}`,
          windowType,
          title: `Rice ${windowType}`,
          baseMacros: { carbs: 60, protein: 10, fat: 5, kcal: 325 },
          ingredients: [{ item: 'Rice', quantity: 100, unit: 'g', isScalable: true }],
          constraintTags: [],
          dietaryBuckets: [],
          absorptionType: 'BALANCED',
          prepMinutes: 10
        }))
    }
  }
  return { prisma }
})
vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  CONCURRENT_UPDATE_CONFLICT: Symbol('conflict'),
  nutritionRepository: {
    getByDate: vi.fn(async (_userId: string, day: Date) =>
      structuredClone(
        [state.nutrition, state.nearbyNutrition].find((row) => +(row?.date ?? 0) === +day) ?? null
      )
    ),
    getForUser: vi.fn(async () => (state.nutrition ? [structuredClone(state.nutrition)] : [])),
    saveWithVersionCheck: vi.fn(async (_user: string, date: Date, _read: any, data: any) => {
      const run = state.interfere
      state.interfere = null
      run?.()
      state.nutrition = { id: 'n', date, ...structuredClone(data), updatedAt: new Date(1) }
    })
  }
}))
vi.mock('../../../../../server/utils/services/bodyMetricResolver', () => ({
  bodyMetricResolver: { resolveEffectiveWeight: async () => ({ value: 70 }) }
}))

const DAY = '2026-02-10'
const date = new Date(`${DAY}T00:00:00.000Z`)
const slot = (name: string, hour: number, targetCarbs = 57) => ({
  type: 'DAILY_BASE',
  windowKey: `DAILY_BASE:${name.toLowerCase()}`,
  slotName: name,
  startTime: `${DAY}T${String(hour).padStart(2, '0')}:00:00.000Z`,
  endTime: `${DAY}T${String(hour + 1).padStart(2, '0')}:00:00.000Z`,
  targetCarbs
})
const session = (type: string, ordinal: string, id: string, hour: number, targetCarbs = 60) => ({
  type,
  windowKey: `${type}#${ordinal}`,
  plannedWorkoutIds: [id],
  startTime: `${DAY}T${String(hour).padStart(2, '0')}:00:00.000Z`,
  endTime: `${DAY}T${String(hour + 2).padStart(2, '0')}:00:00.000Z`,
  targetCarbs
})
const planOf = (windows: any[]) => ({
  windows,
  dailyTotals: { carbs: windows.reduce((sum, window) => sum + window.targetCarbs, 0) }
})

function savedMeal(window: any, fields: any = {}) {
  const { mealJson, ...rest } = fields
  const meal = {
    id: `meal-${state.meals.length}`,
    planId: 'plan-1',
    date,
    windowType: window.windowKey,
    scheduledAt: new Date(window.startTime),
    status: 'PLANNED',
    actualNutritionItemId: null,
    targetJson: nutritionPlanService.buildTargetJson(window),
    mealJson: {
      title: 'Chosen',
      totals: { carbs: window.targetCarbs },
      ingredients: [{ item: 'Oats', quantity: 50, unit: 'g' }],
      ...mealJson
    },
    updatedAt: new Date(1_000_000),
    ...rest
  }
  state.meals.push(meal)
  return meal
}
const generated = (window: any, fields: any = {}) =>
  savedMeal(window, {
    ...fields,
    mealJson: { id: 'template-BASE', title: 'Drafted', autoGenerated: true, ...fields.mealJson }
  })

async function draft(windows: any[]) {
  const spy = vi
    .spyOn(metabolicService, 'calculateFuelingPlansForRange')
    .mockResolvedValue(new Map([[DAY, { success: true, skipped: false, plan: planOf(windows) }]]))
  try {
    return await nutritionPlanService.generateDraftPlan('user-1', date, date)
  } finally {
    spy.mockRestore()
  }
}
const recalculate = async (windows: any[]) =>
  metabolicService.keepSavedMeals('user-1', DAY, planOf(windows))
const titles = () => state.meals.map((meal) => [meal.windowType, meal.mealJson.title])

beforeEach(() => {
  vi.useFakeTimers({ now: date, toFake: ['Date'] })
  Object.assign(state, {
    plans: [
      {
        id: 'plan-1',
        startDate: new Date('2026-02-09T00:00:00.000Z'),
        endDate: new Date('2026-02-15T00:00:00.000Z'),
        summaryJson: null,
        updatedAt: new Date(1_000_000)
      }
    ],
    meals: [],
    nutrition: null,
    nearbyNutrition: null,
    timezone: 'UTC',
    settings: null,
    interfere: null
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe.each([
  ['a new draft', draft],
  ['a recalculation of the day', recalculate]
])('saved meals after %s', (_name, change) => {
  it('sizes a generated meal for the new target and leaves the food of a chosen one', async () => {
    generated(slot('Breakfast', 7))
    savedMeal(slot('Lunch', 12))

    await change([slot('Breakfast', 7, 65), slot('Lunch', 12, 65)])

    expect(state.meals[0].mealJson).toMatchObject({ autoGenerated: true, totals: { carbs: 65 } })
    expect(state.meals[0].mealJson.ingredients[0].quantity).toBe(108)
    expect(state.meals[1].mealJson).toMatchObject({ title: 'Chosen', totals: { carbs: 57 } })
    expect(state.meals.map((meal) => meal.targetJson.carbs)).toEqual([65, 65])
  })

  it.each([
    ['done', { status: 'DONE', mealJson: { completedAt: 'then' } }],
    ['skipped', { status: 'SKIPPED' }],
    ['logged', { status: 'DONE', actualNutritionItemId: 'food-1' }]
  ])('does not change a generated meal that is %s', async (_state, fields) => {
    const before = structuredClone(generated(slot('Breakfast', 7), fields))
    await change([slot('Breakfast', 7, 65)])
    expect(state.meals).toEqual([before])
  })

  it('keeps the meal of a renamed slot as its only one', async () => {
    savedMeal(slot('Lunch', 12))
    await change([slot('Brunch', 12)])
    expect(titles()).toEqual([['DAILY_BASE:brunch', 'Chosen']])
  })

  it('drops the generated second meal of a renamed slot, not the chosen one', async () => {
    generated(slot('Brunch', 12))
    savedMeal(slot('Lunch', 12))
    await change([slot('Brunch', 12)])
    expect(titles()).toEqual([['DAILY_BASE:brunch', 'Chosen']])
  })

  it('removes only the untouched generated meal of a removed session', async () => {
    generated(session('PRE_WORKOUT', '1', 'gone', 6))
    savedMeal(session('POST_WORKOUT', '1', 'gone', 9))
    await change([slot('Dinner', 19)])
    expect(titles().filter(([, title]) => title !== 'Rice BASE')).toEqual([
      ['POST_WORKOUT#1', 'Chosen']
    ])
  })

  it('keeps the meal with its session when the first session of the day is removed', async () => {
    generated(session('PRE_WORKOUT', '1', 'a', 6))
    savedMeal(session('PRE_WORKOUT', '2', 'b', 16))
    const windows = [session('PRE_WORKOUT', '1', 'b', 16)]

    await change(windows)

    expect(titles()).toEqual([['PRE_WORKOUT#2', 'Chosen']])
    expect(nutritionPlanService.markSavedMeals(windows, state.meals)[0]).toMatchObject({
      isLocked: true,
      lockedMeal: { title: 'Chosen' }
    })
  })

  it('keeps a chosen meal with a session that was removed and added again', async () => {
    savedMeal(session('PRE_WORKOUT', '1', 'old-id', 6))
    generated(session('POST_WORKOUT', '1', 'old-id', 9))
    const windows = [session('PRE_WORKOUT', '1', 'new-id', 6), slot('Dinner', 19)]

    await change(windows)

    const pre = state.meals.filter((meal) => meal.windowType.startsWith('PRE'))
    expect(pre).toMatchObject([
      { mealJson: { title: 'Chosen' }, targetJson: { plannedWorkoutIds: ['new-id'] } }
    ])
    // From now on it follows the new session
    const moved = [session('PRE_WORKOUT', '1', 'new-id', 15)]
    await change(moved)
    expect(nutritionPlanService.markSavedMeals(moved, state.meals)[0].lockedMealId).toBe(pre[0].id)
  })

  it('keeps a drafted meal that the athlete saved in an older version', async () => {
    // It still carries the marks of the draft, but only a saved meal has an allocation
    generated(session('PRE_WORKOUT', '1', 'gone', 6), {
      mealJson: { allocation: { ratio: 1, splitAcrossWindows: false } }
    })
    await change([slot('Dinner', 19)])
    expect(titles()).toContainEqual(['PRE_WORKOUT#1', 'Drafted'])
  })

  it('stores the new targets of the day in the weekly plan', async () => {
    const other = { date: '2026-02-12', targets: { carbs: 1 } }
    state.plans[0].summaryJson = { days: [{ date: DAY, targets: { carbs: 1 } }, other] }

    await change([slot('Lunch', 12, 90)])

    const { days } = state.plans[0].summaryJson
    expect(days.map((day: any) => [day.date, day.targets.carbs])).toEqual([
      [DAY, 90],
      ['2026-02-12', 1]
    ])
  })
})

describe('a new draft', () => {
  it('gives a session its own meal when a chosen one of a removed session holds the key', async () => {
    savedMeal(session('PRE_WORKOUT', '1', 'gone', 6))
    const windows = [session('PRE_WORKOUT', '1', 'kept', 16)]

    await draft(windows)
    await draft(windows)

    expect(titles()).toEqual([
      ['PRE_WORKOUT#1', 'Chosen'],
      ['PRE_WORKOUT#2', 'Rice PRE']
    ])
  })

  it.each([
    [188, 40],
    [228, 0]
  ])('shares out what is left of the day after %s g', async (eaten, left) => {
    state.nutrition = { id: 'n', date, carbs: eaten, carbsGoal: 228, updatedAt: new Date(1) }
    await draft([slot('A', 7), slot('B', 12), slot('C', 15), slot('D', 18)])
    expect(state.meals.reduce((sum, meal) => sum + meal.mealJson.totals.carbs, 0)).toBe(left)
  })

  it('leaves enough for the last meal when less is left than the day needs', async () => {
    state.nutrition = { id: 'n', date, carbs: 68, carbsGoal: 228, updatedAt: new Date(1) }
    await draft([slot('A', 7), slot('B', 12), slot('C', 15), slot('D', 18)])
    expect(state.meals.map((meal) => meal.mealJson.totals.carbs)).toEqual([40, 40, 40, 40])
  })

  it('counts the meals that are already planned', async () => {
    savedMeal(slot('A', 7), { mealJson: { totals: { carbs: 90 } } })
    await draft([slot('A', 7), slot('B', 12)])
    expect(state.meals[1].mealJson.totals.carbs).toBe(24)
  })

  it('adds no meal to a window that is over or needs only fluid', async () => {
    vi.setSystemTime(new Date(`${DAY}T13:00:00.000Z`))
    await draft([
      slot('Lunch', 12),
      session('INTRA_WORKOUT', '1.1', 'a', 15, 0),
      slot('Dinner', 19)
    ])
    expect(titles()).toEqual([['DAILY_BASE:dinner', 'Rice BASE']])
  })

  it('is made again when a newer schedule was planned in the meantime', async () => {
    const lunch = slot('Lunch', 12)
    const evening = session('PRE_WORKOUT', '1', 'evening', 17)
    const result = (windows: any[]) =>
      new Map([[DAY, { success: true, skipped: false, plan: planOf(windows) }]])
    const spy = vi.spyOn(metabolicService, 'calculateFuelingPlansForRange')
    spy.mockImplementationOnce(async () => {
      // The newer draft starts and ends while this one still has the old schedule
      spy.mockResolvedValue(result([lunch, evening]))
      await nutritionPlanService.generateDraftPlan('user-1', date, date)
      return result([lunch])
    })

    await nutritionPlanService.generateDraftPlan('user-1', date, date)

    expect(state.meals.map((meal) => meal.windowType).sort()).toEqual([
      'DAILY_BASE:lunch',
      'PRE_WORKOUT#1'
    ])
    expect(state.plans[0].summaryJson.days[0].fuelingPlan.windows).toHaveLength(2)
  })

  it('gives up with a conflict when the plan keeps changing', async () => {
    const spy = vi
      .spyOn(metabolicService, 'calculateFuelingPlansForRange')
      .mockImplementation(async () => {
        state.plans[0].updatedAt = new Date(+state.plans[0].updatedAt + 1)
        return new Map()
      })
    await expect(
      nutritionPlanService.generateDraftPlan('user-1', date, date)
    ).rejects.toMatchObject({ statusCode: 409 })
    expect(spy).toHaveBeenCalledTimes(3)
  })

  it('is not made again when a recalculation brings the same targets', async () => {
    const lunch = slot('Lunch', 12)
    await recalculate([lunch])
    const spy = vi
      .spyOn(metabolicService, 'calculateFuelingPlansForRange')
      .mockImplementation(async () => {
        await recalculate([lunch])
        return new Map([[DAY, { success: true, skipped: false, plan: planOf([lunch]) }]])
      })
    await nutritionPlanService.generateDraftPlan('user-1', date, date)
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('marks its meals in the stored plan of a day without food', async () => {
    const lunch = slot('Lunch', 12)
    state.nutrition = { id: 'n', date, updatedAt: new Date(1), fuelingPlan: planOf([lunch]) }
    await draft([lunch])
    expect(state.nutrition.fuelingPlan.windows[0]).toMatchObject({
      isLocked: true,
      lockedMeal: { title: 'Rice BASE' }
    })
  })

  it('plans no carbohydrate on a day locked at zero', async () => {
    const lunch = slot('Lunch', 12)
    state.nutrition = {
      id: 'n',
      date,
      updatedAt: new Date(1),
      isManualLock: true,
      carbsGoal: 0,
      fuelingPlan: { ...planOf([lunch]), dailyTotals: { carbs: 0 } }
    }
    await draft([lunch])
    expect(state.meals).toEqual([])
  })

  it('refuses more than 31 days instead of leaving the rest out', async () => {
    const range = vi.spyOn(metabolicService, 'calculateFuelingPlansForRange')
    await expect(
      nutritionPlanService.generateDraftPlan(
        'user-1',
        new Date('2027-01-01T00:00:00Z'),
        new Date('2027-02-01T23:59:59.999Z')
      )
    ).rejects.toMatchObject({ statusCode: 400 })
    expect(range).not.toHaveBeenCalled()
  })

  it('returns all days of a range over two weeks', async () => {
    const days = ['2026-02-15', '2026-02-16']
    vi.spyOn(metabolicService, 'calculateFuelingPlansForRange').mockResolvedValue(
      new Map(
        days.map((day) => [
          day,
          { success: true, skipped: false, plan: { windows: [], dailyTotals: { carbs: 5 } } }
        ])
      )
    )
    const plan = await nutritionPlanService.generateDraftPlan(
      'user-1',
      new Date(`${days[0]}T00:00:00Z`),
      new Date(`${days[1]}T00:00:00Z`)
    )
    expect(plan?.summaryJson.days.map((day: any) => day.date)).toEqual(days)
  })
})

describe('week boundaries', () => {
  const zone = process.env.TZ
  afterEach(() => {
    process.env.TZ = zone
    if (zone === undefined) delete process.env.TZ
  })
  it.each(['America/New_York', 'Pacific/Auckland'])('stay the same on a server in %s', (tz) => {
    process.env.TZ = tz
    const monday = new Date('2027-01-04T00:00:00.000Z')
    expect(nutritionPlanService.getWeekStartUtc(monday)).toEqual(monday)
    expect(nutritionPlanService.getWeekEndUtc(monday).toISOString()).toBe(
      '2027-01-10T23:59:59.999Z'
    )
  })
})

describe('locking a meal', () => {
  const lock = (windowType: string, meal: any = {}, options?: any) =>
    nutritionPlanService.lockMeal(
      'user-1',
      DAY,
      windowType,
      { title: 'New', ...meal },
      undefined,
      options
    )
  const live = (windows: any[]) =>
    vi
      .spyOn(metabolicService, 'calculateFuelingPlanForDate')
      .mockResolvedValue({ success: true, skipped: false, plan: planOf(windows) } as any)

  it('stores the time of the slot and the other windows of a day without a plan', async () => {
    live([slot('Breakfast', 7), slot('Lunch', 12)])
    await lock('DAILY_BASE:breakfast')
    expect(state.meals[0].scheduledAt).toEqual(new Date(`${DAY}T07:00:00.000Z`))
    expect(state.plans[0].summaryJson.days[0]).toMatchObject({
      date: DAY,
      targets: { carbs: 114 },
      fuelingPlan: { windows: [{ slotName: 'Breakfast' }, { slotName: 'Lunch' }] }
    })
  })

  describe('from a page that says what it showed', () => {
    const lunch = slot('Lunch', 12)
    const seen = (meal: any) => ({
      id: meal.id,
      title: meal.mealJson.title,
      status: meal.status
    })

    it.each(['PLANNED', 'DONE'])(
      'keeps a %s meal chosen since for an empty slot',
      async (status) => {
        live([lunch])
        savedMeal(lunch, { status })
        await expect(lock('DAILY_BASE:lunch', {}, { seenMeals: [] })).rejects.toMatchObject({
          statusCode: 409
        })
        expect(state.meals).toMatchObject([{ status, mealJson: { title: 'Chosen' } }])
      }
    )

    it('keeps a meal that is chosen while this one is saved', async () => {
      live([lunch])
      state.interfere = () => savedMeal(lunch)
      await expect(lock('DAILY_BASE:lunch', {}, { seenMeals: [] })).rejects.toMatchObject({
        statusCode: 409
      })
      expect(titles()).toEqual([['DAILY_BASE:lunch', 'Chosen']])
    })

    it('keeps a seen meal that was completed since, and replaces an unchanged one', async () => {
      live([lunch])
      const options = { seenMeals: [seen(savedMeal(lunch))] }
      state.meals[0].status = 'DONE'
      await expect(lock('DAILY_BASE:lunch', {}, options)).rejects.toMatchObject({ statusCode: 409 })
      expect(titles()).toEqual([['DAILY_BASE:lunch', 'Chosen']])

      state.meals[0].status = 'PLANNED'
      await lock('DAILY_BASE:lunch', {}, options)
      expect(titles()).toEqual([['DAILY_BASE:lunch', 'New']])
    })

    it.each([
      ['an empty slot', () => {}],
      ['a drafted meal', () => generated(lunch)],
      ['a skipped meal', () => savedMeal(lunch, { status: 'SKIPPED' })]
    ])('takes the place of %s', async (_name, before) => {
      live([lunch])
      before()
      await lock('DAILY_BASE:lunch', {}, { seenMeals: [] })
      expect(state.meals).toMatchObject([{ status: 'PLANNED', mealJson: { title: 'New' } }])
    })

    it('still replaces for a client that does not say it', async () => {
      live([lunch])
      savedMeal(lunch, { status: 'DONE' })
      await lock('DAILY_BASE:lunch')
      expect(titles()).toEqual([['DAILY_BASE:lunch', 'New']])
    })

    it('keeps another portion that was chosen since under the same title', async () => {
      live([lunch])
      const options = { seenMeals: [{ ...seen(savedMeal(lunch)), savedAt: null }] }
      state.meals[0].mealJson.savedAt = '2026-01-01T08:00:00.000Z'
      await expect(lock('DAILY_BASE:lunch', {}, options)).rejects.toMatchObject({ statusCode: 409 })
      expect(titles()).toEqual([['DAILY_BASE:lunch', 'Chosen']])
    })

    it('does not give a meal to the ride that took over the key of a moved one', async () => {
      live([session('PRE_WORKOUT', '1', 'afternoon', 14)])
      await expect(
        lock('PRE_WORKOUT#1', {}, { plannedWorkoutIds: ['morning'] })
      ).rejects.toMatchObject({ statusCode: 409 })
      expect(state.meals).toEqual([])
    })

    it('does not save a meal for a ride when the day has no plan at all', async () => {
      live([])
      await expect(
        lock('PRE_WORKOUT#1', {}, { plannedWorkoutIds: ['morning'] })
      ).rejects.toMatchObject({ statusCode: 409 })
      expect(state.meals).toEqual([])
      await lock('PRE_WORKOUT#1')
      expect(state.meals).toHaveLength(1)
    })

    it('follows the ride to the key it has now', async () => {
      live([session('PRE_WORKOUT', '1', 'afternoon', 14)])
      await lock('PRE_WORKOUT#2', {}, { plannedWorkoutIds: ['afternoon'] })
      expect(state.meals).toMatchObject([
        { windowType: 'PRE_WORKOUT#1', targetJson: { plannedWorkoutIds: ['afternoon'] } }
      ])
    })
  })

  it('stores the targets of the window with a new meal, not those of the meal', async () => {
    live([slot('Lunch', 12, 75)])
    await lock('DAILY_BASE:lunch', { totals: { carbs: 45, protein: 5, kcal: 200 } })
    expect(state.meals[0]).toMatchObject({
      targetJson: { carbs: 75 },
      mealJson: { totals: { carbs: 45 } }
    })
  })

  it('checks an approved meal against the plan it is written to', async () => {
    const lunch = slot('Lunch', 12)
    live([lunch])
    const refuseIfChanged = (plan: any) => (plan?.meals?.length ? { error: 'Changed.' } : null)

    // Chosen between the check and the write
    state.interfere = () => savedMeal(lunch)
    await expect(lock('DAILY_BASE:lunch', {}, { refuseIfChanged })).rejects.toMatchObject({
      statusCode: 409
    })
    await expect(lock('DAILY_BASE:lunch', {}, { refuseIfChanged })).rejects.toMatchObject({
      statusCode: 409,
      message: 'Changed.'
    })
    expect(titles()).toEqual([['DAILY_BASE:lunch', 'Chosen']])

    state.meals.length = 0
    await lock('DAILY_BASE:lunch', {}, { refuseIfChanged })
    expect(titles()).toEqual([['DAILY_BASE:lunch', 'New']])
  })

  it('refuses a daily meal without its slot, except on a day with one slot', async () => {
    const plan = live([slot('Breakfast', 7), slot('Lunch', 12)])
    await expect(lock('DAILY_BASE')).rejects.toMatchObject({ statusCode: 400 })
    expect(state.meals).toEqual([])

    plan.mockRestore()
    live([slot('Lunch', 12)])
    await lock('DAILY_BASE')
    expect(titles()).toEqual([['DAILY_BASE:lunch', 'New']])
  })

  it('finds the window of a bare intra-workout type', async () => {
    live([session('INTRA_WORKOUT', '1.1', 'a', 10)])
    await lock('INTRA_WORKOUT')
    expect(titles()).toEqual([['INTRA_WORKOUT#1.1', 'New']])
  })

  it('keeps a newer plan of the day that was stored in the meantime', async () => {
    state.nutrition = {
      id: 'n',
      date,
      updatedAt: new Date(1),
      fuelingPlan: planOf([slot('Lunch', 12)])
    }
    state.interfere = () => {
      state.nutrition.fuelingPlan = planOf([slot('Lunch', 12, 99)])
      state.nutrition.updatedAt = new Date(2)
    }
    await lock('DAILY_BASE:lunch')
    expect(state.nutrition.fuelingPlan).toMatchObject({
      dailyTotals: { carbs: 99 },
      windows: [{ targetCarbs: 99, isLocked: true }]
    })
  })

  it('keeps the total when a meal is split', async () => {
    live(['1', '2', '3', '4'].map((n) => session('PRE_WORKOUT', n, n, 10)))
    await lock(
      'PRE_WORKOUT',
      { totals: { fat: 2 } },
      { windowAssignments: ['1', '2', '3', '4'].map((n) => ({ windowType: `PRE_WORKOUT#${n}` })) }
    )
    expect(state.meals).toHaveLength(4)
    expect(state.meals.reduce((sum, meal) => sum + meal.mealJson.totals.fat, 0)).toBe(2)
  })

  it('counts as chosen, also when the meal is copied from a draft', async () => {
    live([slot('Lunch', 12)])
    await lock('DAILY_BASE:lunch', { autoGenerated: true, ingredients: [{ name: 'Oats' }] })
    expect(state.meals[0].mealJson.autoGenerated).toBeUndefined()
    expect(state.meals[0].mealJson.ingredients).toEqual([{ name: 'Oats', item: 'Oats' }])
  })
})

it('refuses a draft that ends before it starts', async () => {
  await expect(
    nutritionPlanService.generateDraftPlan(
      'user-1',
      new Date('2026-01-10T00:00:00.000Z'),
      new Date('2026-01-08T00:00:00.000Z')
    )
  ).rejects.toMatchObject({ statusCode: 400 })
})

describe('changing a saved meal', () => {
  const swapFood = () => {
    state.meals[0].mealJson = { title: 'Swapped' }
    state.meals[0].updatedAt = new Date(5)
  }

  it.each(['complete', 'skip', 'unlock'] as const)(
    'does not %s a meal that took the place of the one acted on',
    async (action) => {
      const { id } = savedMeal(slot('Lunch', 12))
      state.interfere = swapFood
      await expect(
        nutritionPlanService.updatePlanMealStatus('user-1', id, action)
      ).rejects.toMatchObject({ statusCode: 409 })
      expect(state.meals[0]).toMatchObject({ status: 'PLANNED', mealJson: { title: 'Swapped' } })
    }
  )

  it('refuses when the athlete saw another meal', async () => {
    const { id } = savedMeal(slot('Lunch', 12))
    await expect(
      nutritionPlanService.updatePlanMealStatus('user-1', id, 'complete', { mealTitle: 'Old' })
    ).rejects.toMatchObject({ statusCode: 409 })
  })

  it.each([{ mealTitle: 'Oats' }, { mealTitle: 'Chosen', mealStatus: 'PLANNED' }])(
    'does not replace a meal that was swapped or completed since it was seen: %o',
    async (seen) => {
      const { id } = savedMeal(slot('Lunch', 12), { status: 'DONE' })
      await expect(
        nutritionPlanService.updatePlanMealStatus('user-1', id, 'replace', {
          meal: { title: 'Eggs' },
          ...seen
        })
      ).rejects.toMatchObject({ statusCode: 409 })
      expect(state.meals[0]).toMatchObject({ status: 'DONE', mealJson: { title: 'Chosen' } })
    }
  )

  it.each(['skip', 'unlock'] as const)(
    'does not %s a meal that another device completed',
    async (action) => {
      const { id } = savedMeal(slot('Lunch', 12), { status: 'DONE' })
      await expect(
        nutritionPlanService.updatePlanMealStatus('user-1', id, action, {
          mealTitle: 'Chosen',
          mealStatus: 'PLANNED'
        })
      ).rejects.toMatchObject({ statusCode: 409 })
      expect(state.meals[0]).toMatchObject({ status: 'DONE' })
    }
  )

  it('does not unlock another portion that was saved under the same title', async () => {
    const { id } = savedMeal(slot('Lunch', 12))
    const portion = { title: 'Chosen', totals: { carbs: 90 } }
    await nutritionPlanService.updatePlanMealStatus('user-1', id, 'replace', { meal: portion })
    const { savedAt } = state.meals[0].mealJson
    const unlock = (mealSavedAt: string | null) =>
      nutritionPlanService.updatePlanMealStatus('user-1', id, 'unlock', {
        mealTitle: 'Chosen',
        mealStatus: 'PLANNED',
        mealSavedAt
      })

    await expect(unlock(null)).rejects.toMatchObject({ statusCode: 409 })
    expect(state.meals).toHaveLength(1)
    // New targets do not make it another meal
    Object.assign(state.meals[0], { targetJson: { carbs: 80 }, updatedAt: new Date(5) })
    await unlock(savedAt)
    expect(state.meals).toEqual([])
  })

  it('completes a meal that is completed already, and unlocks one for an older client', async () => {
    const { id } = savedMeal(slot('Lunch', 12), { status: 'DONE' })
    await nutritionPlanService.updatePlanMealStatus('user-1', id, 'complete', {
      mealStatus: 'PLANNED'
    })
    expect(state.meals[0]).toMatchObject({ status: 'DONE' })
    await nutritionPlanService.updatePlanMealStatus('user-1', id, 'unlock')
    expect(state.meals).toEqual([])
  })

  it('does not replace a meal that is completed during the replacement', async () => {
    const { id } = savedMeal(slot('Lunch', 12))
    state.interfere = () =>
      Object.assign(state.meals[0], { status: 'DONE', updatedAt: new Date(5) })
    await expect(
      nutritionPlanService.updatePlanMealStatus('user-1', id, 'replace', {
        meal: { title: 'Eggs' }
      })
    ).rejects.toMatchObject({ statusCode: 409 })
    expect(state.meals[0]).toMatchObject({ status: 'DONE', mealJson: { title: 'Chosen' } })
  })

  it('tries again when only the target of the meal changed', async () => {
    const { id } = savedMeal(slot('Lunch', 12))
    state.interfere = () => {
      state.meals[0].targetJson = { carbs: 80 }
      state.meals[0].updatedAt = new Date(5)
    }
    await nutritionPlanService.updatePlanMealStatus('user-1', id, 'complete')
    expect(state.meals[0]).toMatchObject({ status: 'DONE', targetJson: { carbs: 80 } })
  })

  it('replaces the meal of a removed session without moving it to another one', async () => {
    const window = session('PRE_WORKOUT', '1', 'gone', 6)
    const { id } = savedMeal(window)
    savedMeal(session('PRE_WORKOUT', '2', 'kept', 16))
    state.plans[0].summaryJson = {
      days: [{ date: DAY, fuelingPlan: planOf([session('PRE_WORKOUT', '1', 'kept', 16)]) }]
    }

    await nutritionPlanService.updatePlanMealStatus('user-1', id, 'replace', {
      meal: { title: 'New' }
    })

    expect(state.meals[0]).toMatchObject({
      windowType: 'PRE_WORKOUT#1',
      scheduledAt: new Date(window.startTime),
      targetJson: { plannedWorkoutIds: ['gone'] },
      mealJson: { title: 'New' }
    })
    expect(state.meals[1].mealJson.title).toBe('Chosen')
  })

  it('credits food logged when the session starts to the session', async () => {
    const pre = session('PRE_WORKOUT', '1', 'a', 8)
    const intra = session('INTRA_WORKOUT', '1.1', 'a', 10)
    savedMeal(pre)
    savedMeal(intra)
    const gel = { id: 'gel', carbs: 45, logged_at: `${DAY}T10:00:00.000Z` }
    state.nutrition = {
      id: 'n',
      date,
      updatedAt: new Date(1),
      snacks: [gel],
      fuelingPlan: planOf([pre, intra])
    }

    state.interfere = () => {
      state.meals[1].mealJson = { title: 'Swapped' }
      state.meals[1].updatedAt = new Date(5)
    }
    await nutritionPlanService.reconcileLoggedMealsForDate('user-1', DAY, 'UTC')

    expect(state.meals.map((meal) => meal.actualNutritionItemId)).toEqual([null, 'gel'])
    expect(state.meals[1].mealJson).toMatchObject({ title: 'Swapped', isLogged: true })
  })
})

describe('a meal that is eaten in part or replaced', () => {
  const ride = session('INTRA_WORKOUT', '1', 'ride', 10, 300)
  const lunch = slot('Lunch', 12, 60)
  const reconcile = () => nutritionPlanService.reconcileLoggedMealsForDate('user-1', DAY, 'UTC')
  const log = (window: any, meals: any) => {
    state.nutrition = {
      id: 'n',
      date,
      updatedAt: new Date(1),
      ...meals,
      fuelingPlan: planOf([window])
    }
  }
  const food = (id: string, carbs: number, time: string) => ({
    id,
    carbs,
    logged_at: `${DAY}T${time}:00.000Z`
  })

  it('stays planned after one gel, and only the rest is to be bought', async () => {
    savedMeal(ride)
    log(ride, { snacks: [food('gel', 30, '10:30')] })
    await reconcile()
    expect(state.meals[0]).toMatchObject({ status: 'PLANNED', actualNutritionItemId: null })
    const list = await nutritionPlanService.getGroceryList('user-1', date, date)
    expect(list.items[0].quantity).toBeCloseTo(45)

    state.nutrition.snacks.push(food('bottle', 180, '11:00'))
    await reconcile()
    expect(state.meals[0]).toMatchObject({ status: 'DONE', actualNutritionItemId: 'gel' })
  })

  it('counts what is left of it, not all of it, when a draft shares out the day', () => {
    const meal = savedMeal(ride)
    const items = nutritionPlanService.buildLoggedItems(
      { snacks: [food('gel', 30, '10:30')] },
      'UTC',
      date
    )
    expect(nutritionPlanService.assignedCarbs([meal], [ride], items)).toBeCloseTo(270)
  })

  it.each(['replace', 'lock'])('does not count the old food for a new meal (%s)', async (how) => {
    const { id } = savedMeal(lunch)
    log(lunch, { lunch: [food('rice', 40, '12:10'), food('juice', 20, '12:20')] })
    await reconcile()
    expect(state.meals[0].status).toBe('DONE')

    const meal = { title: 'Pasta', totals: { carbs: 60 } }
    if (how === 'replace') {
      await nutritionPlanService.updatePlanMealStatus('user-1', id, 'replace', { meal })
    } else {
      await nutritionPlanService.lockMeal('user-1', DAY, 'DAILY_BASE:lunch', meal)
    }
    expect(state.meals).toMatchObject([
      { status: 'PLANNED', actualNutritionItemId: null, mealJson: { title: 'Pasta' } }
    ])

    state.nutrition.lunch.push(food('pasta', 60, '12:40'))
    await reconcile()
    expect(state.meals[0]).toMatchObject({ status: 'DONE', actualNutritionItemId: 'pasta' })
  })

  it.each(['replace', 'lock'])('nor the food of a meal eaten in part (%s)', async (how) => {
    const { id } = savedMeal({ ...lunch, targetCarbs: 150 })
    log(lunch, { lunch: [food('rice', 60, '12:10')] })
    await reconcile()
    expect(state.meals[0].status).toBe('PLANNED')

    const meal = { title: 'Pasta', totals: { carbs: 60 } }
    if (how === 'replace') {
      await nutritionPlanService.updatePlanMealStatus('user-1', id, 'replace', { meal })
    } else {
      await nutritionPlanService.lockMeal('user-1', DAY, 'DAILY_BASE:lunch', meal)
    }
    await reconcile()
    expect(state.meals[0]).toMatchObject({ status: 'PLANNED', mealJson: { title: 'Pasta' } })
  })

  it('keeps an eaten meal done when the same one is locked again', async () => {
    savedMeal(lunch)
    log(lunch, { lunch: [food('rice', 60, '12:10')] })
    await reconcile()
    await nutritionPlanService.lockMeal('user-1', DAY, 'DAILY_BASE:lunch', {
      title: 'Chosen',
      totals: { carbs: 60 }
    })
    expect(state.meals[0]).toMatchObject({ status: 'DONE', actualNutritionItemId: 'rice' })
  })

  it('refuses a split with a negative weight', async () => {
    log(lunch, {})
    await expect(
      nutritionPlanService.lockMeal('user-1', DAY, 'DAILY_BASE', { title: 'Rice' }, undefined, {
        windowAssignments: [
          { windowType: 'DAILY_BASE:lunch', targetCarbs: -10 },
          { windowType: 'DAILY_BASE:dinner', targetCarbs: 50 }
        ]
      })
    ).rejects.toMatchObject({ statusCode: 400 })
    expect(state.meals).toEqual([])
  })
})

describe('food that was eaten before a meal is picked', () => {
  const lunch = slot('Lunch', 12, 80)
  const dinner = slot('Dinner', 18, 80)
  const eaten = (carbs: number, windows: any[]) => {
    state.nutrition = {
      id: 'n',
      date,
      carbs,
      carbsGoal: 160,
      lunch: [{ id: 'rice', carbs, logged_at: `${DAY}T12:10:00.000Z` }],
      fuelingPlan: planOf(windows),
      updatedAt: new Date(1)
    }
  }

  it('does not count for a meal that only covers the rest', async () => {
    eaten(40, [lunch])
    await nutritionPlanService.lockMeal('user-1', DAY, 'DAILY_BASE:lunch', {
      title: 'Rest',
      totals: { carbs: 40 }
    })
    expect(state.meals).toMatchObject([
      { status: 'PLANNED', mealJson: { earlierItemIds: ['rice'] } }
    ])
  })

  it('counts for a meal of the whole window, which was recorded after it', async () => {
    eaten(80, [lunch])
    await nutritionPlanService.lockMeal('user-1', DAY, 'DAILY_BASE:lunch', {
      title: 'Lunch',
      totals: { carbs: 80 }
    })
    expect(state.meals[0]).toMatchObject({ status: 'DONE', actualNutritionItemId: 'rice' })
  })

  it('leaves a covered window out of a draft and gives the other its full part', async () => {
    eaten(80, [lunch, dinner])
    await draft([lunch, dinner])
    expect(titles()).toEqual([['DAILY_BASE:dinner', 'Rice BASE']])
    expect(state.meals[0].mealJson.totals.carbs).toBe(80)

    const plan = await nutritionPlanService.getPlanForRange('user-1', date, date)
    const windows = plan?.summaryJson.days[0].fuelingPlan.windows
    expect(windows.map((window: any) => window.isCovered)).toEqual([true, undefined])
  })

  it('counts what a correction adds to food from before the draft (CW-1633)', async () => {
    eaten(20, [lunch, dinner])
    await draft([lunch, dinner])
    const [drafted] = state.meals
    expect(drafted).toMatchObject({
      status: 'PLANNED',
      mealJson: { totals: { carbs: 60 }, earlierItemCarbs: { rice: 20 } }
    })
    const correct = async (carbs: number) => {
      state.nutrition.lunch[0].carbs = state.nutrition.carbs = carbs
      await nutritionPlanService.reconcileLoggedMealsForDate('user-1', date, 'UTC')
    }

    await correct(80)
    expect(drafted.status).toBe('DONE')
    expect((await nutritionPlanService.getGroceryList('user-1', date, date)).totals.meals).toBe(1)
    await correct(20)
    expect(drafted.status).toBe('PLANNED')

    // A meal from before the amounts were noted
    delete drafted.mealJson.earlierItemCarbs
    await correct(80)
    expect(drafted.status).toBe('PLANNED')
  })

  it('keeps the amounts when a second meal takes the place of an eaten one', async () => {
    eaten(20, [lunch])
    await draft([lunch])
    state.nutrition.lunch[0].carbs = 80
    await nutritionPlanService.reconcileLoggedMealsForDate('user-1', date, 'UTC')
    const meal = { title: 'Pasta', totals: { carbs: 30 } }
    await nutritionPlanService.lockMeal('user-1', DAY, 'DAILY_BASE:lunch', meal)
    expect(state.meals[0]).toMatchObject({
      status: 'PLANNED',
      mealJson: { title: 'Pasta', earlierItemCarbs: { rice: 80 } }
    })
  })

  it('counts food corrected before a new pick as eaten before it (CW-1633)', async () => {
    eaten(20, [lunch])
    await draft([lunch])
    state.meals[0].status = 'SKIPPED'
    state.nutrition.lunch[0].carbs = state.nutrition.carbs = 50
    const meal = { title: 'Rest', totals: { carbs: 30 } }
    await nutritionPlanService.lockMeal('user-1', DAY, 'DAILY_BASE:lunch', meal)
    expect(state.meals[0]).toMatchObject({
      status: 'PLANNED',
      mealJson: { title: 'Rest', earlierItemIds: ['rice'], earlierItemCarbs: { rice: 50 } }
    })
  })

  it.each([
    [
      30,
      [
        ['DAILY_BASE:lunch', 30],
        ['DAILY_BASE:dinner', 60]
      ]
    ],
    [60, [['DAILY_BASE:dinner', 60]]]
  ])('splits a shared meal by what is open after %s g', async (carbs, parts) => {
    const first = slot('Lunch', 12, 60)
    const second = slot('Dinner', 12, 60)
    eaten(carbs, [first, second])
    state.nutrition.lunch[0].name = '[Lunch] Rice'
    await nutritionPlanService.lockMeal(
      'user-1',
      DAY,
      'DAILY_BASE:lunch',
      { title: 'Shared', totals: { carbs: 120 - carbs } },
      undefined,
      {
        windowAssignments: [first, second].map((window) => ({
          windowType: 'DAILY_BASE',
          windowKey: window.windowKey,
          targetCarbs: 60
        }))
      }
    )
    expect(state.meals.map((meal) => [meal.windowType, meal.mealJson.totals.carbs])).toEqual(parts)
    expect(state.meals.every((meal) => meal.status === 'PLANNED')).toBe(true)
  })

  it('keeps the eaten meal of a covered window when a shared meal is chosen', async () => {
    const [first, second] = [slot('Lunch', 12, 60), slot('Dinner', 12, 60)]
    eaten(60, [first, second])
    state.nutrition.lunch[0].name = '[Lunch] Rice'
    const choose = (title: string, windows: any[]) =>
      nutritionPlanService.lockMeal(
        'user-1',
        DAY,
        'DAILY_BASE:lunch',
        { title, totals: { carbs: 60 } },
        undefined,
        {
          windowAssignments: windows.map((window) => ({
            windowType: 'DAILY_BASE',
            windowKey: window.windowKey,
            targetCarbs: 60
          }))
        }
      )
    await choose('Rice', [first])
    await choose('Shared', [first, second])
    expect(
      state.meals.map(({ status, mealJson }) => [status, mealJson.title, mealJson.totals.carbs])
    ).toEqual([
      ['DONE', 'Rice', 60],
      ['PLANNED', 'Shared', 60]
    ])
  })

  it('drafts nothing for a window with a very small target that is reached', async () => {
    const small = slot('Lunch', 12, 4)
    eaten(10, [small, dinner])
    await draft([small, dinner])
    expect(titles()).toEqual([['DAILY_BASE:dinner', 'Rice BASE']])
  })
})

describe('meals around midnight', () => {
  const window = { ...session('PRE_WORKOUT', '1', 'a', 10), startTime: '2026-02-09T21:30:00.000Z' }
  beforeEach(() => {
    state.timezone = 'Europe/Berlin'
    savedMeal(window)
    state.plans[0].summaryJson = { days: [{ date: DAY, fuelingPlan: planOf([window]) }] }
  })
  const range = (day: string) =>
    [new Date(`${day}T00:00:00.000Z`), new Date(`${day}T23:59:59.999Z`)] as const

  it('are listed and bought for the day they are eaten on', async () => {
    const eve = await nutritionPlanService.getPlanForRange('user-1', ...range('2026-02-09'))
    expect(eve?.meals).toMatchObject([{ date, eatingDate: '2026-02-09' }])
    expect(eve?.summaryJson.days).toMatchObject([
      { date: '2026-02-09', fuelingPlan: { windows: [{ planDate: DAY }] } }
    ])
    const next = await nutritionPlanService.getPlanForRange('user-1', ...range(DAY))
    expect(next?.meals).toEqual([])
    expect(next?.summaryJson.days[0].fuelingPlan.windows).toEqual([])

    const grocery = await nutritionPlanService.getGroceryList('user-1', ...range('2026-02-09'))
    expect(grocery.items[0].sourceMeals).toEqual([{ date: '2026-02-09', title: 'Chosen' }])
  })
})

it('lists a meal at UTC midnight on the evening it is eaten on', async () => {
  state.timezone = 'Atlantic/Cape_Verde'
  const window = session('PRE_WORKOUT', '1', 'night', 0)
  savedMeal(window)
  state.plans[0].summaryJson = { days: [{ date: DAY, fuelingPlan: planOf([window]) }] }

  const evening = new Date('2026-02-09T00:00:00.000Z')
  const plan = await nutritionPlanService.getPlanForRange('user-1', evening, evening)

  expect(plan?.meals).toMatchObject([{ eatingDate: '2026-02-09' }])
  expect(plan?.summaryJson.days).toMatchObject([
    { date: '2026-02-09', fuelingPlan: { windows: [{ planDate: DAY }] } }
  ])

  // A meal saved without its window has no time.
  state.meals[0].targetJson = {}
  const unknown = await nutritionPlanService.getPlanForRange('user-1', date, date)
  expect(unknown?.meals).toMatchObject([{ eatingDate: DAY }])
})

describe('food and targets around midnight', () => {
  const EVE = '2026-02-09'
  const eve = new Date(`${EVE}T00:00:00.000Z`)
  // A ride at 00:30, so its meal is eaten the evening before
  const pre = {
    ...session('PRE_WORKOUT', '1', 'night', 10),
    startTime: `${EVE}T22:30:00.000Z`,
    endTime: `${DAY}T00:30:00.000Z`
  }
  const snack = { id: 'bagel', carbs: 60, logged_at: `${EVE}T23:00:00.000Z` }
  const row = (id: string, day: Date, windows: any[], snacks: any[] = []) => ({
    id,
    date: day,
    updatedAt: new Date(1),
    snacks,
    fuelingPlan: planOf(windows)
  })
  const reconcile = (day: string) =>
    nutritionPlanService.reconcileLoggedMealsForDate('user-1', day, 'UTC')

  it.each([EVE, DAY])('credits the evening food to the meal when %s is matched', async (day) => {
    savedMeal(pre)
    state.nutrition = row('n', date, [pre])
    state.nearbyNutrition = row('eve', eve, [], [snack])

    await reconcile(day)

    expect(state.meals[0]).toMatchObject({ status: 'DONE', actualNutritionItemId: 'bagel' })
    expect(state.nutrition.fuelingPlan.windows[0].lockedMeal.isLogged).toBe(true)

    // Removing the food opens the meal again
    state.nearbyNutrition.snacks = []
    await reconcile(EVE)
    expect(state.meals[0]).toMatchObject({ status: 'PLANNED', actualNutritionItemId: null })
  })

  it('credits it without a record of the day of the workout', async () => {
    savedMeal(pre)
    state.plans[0].summaryJson = { days: [{ date: DAY, fuelingPlan: planOf([pre]) }] }
    state.nearbyNutrition = row('eve', eve, [], [snack])
    await reconcile(EVE)
    expect(state.meals[0].actualNutritionItemId).toBe('bagel')
  })

  it('counts food only once, also over two days', async () => {
    const dinner = {
      ...slot('Dinner', 22),
      startTime: `${EVE}T22:00:00.000Z`,
      endTime: `${EVE}T23:30:00.000Z`
    }
    savedMeal(pre)
    savedMeal(dinner, { date: eve, status: 'DONE', actualNutritionItemId: 'bagel' })
    state.nutrition = row('n', date, [pre])
    state.nearbyNutrition = {
      ...row('eve', eve, [dinner]),
      dinner: [snack]
    }
    for (const day of [DAY, EVE, DAY]) await reconcile(day)
    expect(state.meals.map((meal) => meal.actualNutritionItemId)).toEqual(['bagel', null])
  })

  it('drafts no meal for a window that was eaten the evening before', async () => {
    vi.setSystemTime(new Date(`${EVE}T23:30:00.000Z`))
    state.nearbyNutrition = row('eve', eve, [], [snack])
    await draft([pre])
    expect(state.meals).toEqual([])
  })

  it('drafts the rest of a window that was eaten in part, not yet eaten', async () => {
    vi.setSystemTime(new Date(`${EVE}T23:30:00.000Z`))
    state.nearbyNutrition = row('eve', eve, [], [{ ...snack, carbs: 20 }])
    await draft([pre])
    expect(state.meals).toMatchObject([
      { status: 'PLANNED', mealJson: { totals: { carbs: 40 }, earlierItemIds: ['bagel'] } }
    ])
  })

  it('credits food logged while a draft is made to its meal, also when it is made again', async () => {
    vi.setSystemTime(new Date(`${EVE}T23:30:00.000Z`))
    state.nutrition = row('n', date, [pre])
    state.nearbyNutrition = row('eve', eve, [])
    vi.spyOn(nutritionPlanService, 'saveDaySummaries').mockImplementationOnce(async () => {
      state.nearbyNutrition = row('eve', eve, [], [snack])
      return false
    })
    await draft([pre])
    expect(state.meals).toMatchObject([{ status: 'DONE', actualNutritionItemId: 'bagel' }])
  })

  it('moves the target of a window to the day it is eaten on', async () => {
    const summary = (day: string, carbs: number, windows: any[]) => ({
      date: day,
      targets: { carbs, protein: 0 },
      fuelingPlan: { windows, dailyTotals: { carbs, fuelState: 2 } }
    })
    state.plans[0].summaryJson = {
      days: [summary(EVE, 200, []), summary(DAY, 300, [pre])]
    }
    const plan = await nutritionPlanService.getPlanForRange('user-1', eve, date)
    expect(plan?.summaryJson.days).toMatchObject([
      { targets: { carbs: 260, protein: 0 }, fuelingPlan: { dailyTotals: { carbs: 260 } } },
      { targets: { carbs: 240 }, fuelingPlan: { dailyTotals: { carbs: 240, fuelState: 2 } } }
    ])
  })

  it('keeps the targets that the athlete set by hand', async () => {
    state.nutrition = { ...row('n', date, [pre]), isManualLock: true, carbsGoal: 300 }
    const plan = { windows: [pre], dailyTotals: { carbs: 300 } }
    vi.spyOn(metabolicService, 'calculateFuelingPlansForRange').mockResolvedValue(
      new Map([[DAY, { success: true, skipped: true, plan }]])
    )
    const drafted = await nutritionPlanService.generateDraftPlan('user-1', date, date)
    expect(drafted.summaryJson.days).toMatchObject([
      { date: DAY, targets: { carbs: 300 }, fuelingPlan: { dailyTotals: { carbs: 300 } } }
    ])
  })

  it('shows a window without a meal in the week before the one it is planned in', async () => {
    const sunday = new Date('2026-02-08T00:00:00.000Z')
    const monday = {
      ...pre,
      startTime: '2026-02-08T22:30:00.000Z',
      endTime: '2026-02-09T00:30:00.000Z'
    }
    state.plans[0].summaryJson = { days: [{ date: EVE, fuelingPlan: planOf([monday]) }] }
    const from = new Date('2026-02-02T00:00:00.000Z')

    const plan = await nutritionPlanService.getPlanForRange('user-1', from, sunday)
    expect(plan?.summaryJson.days).toMatchObject([
      { date: '2026-02-08', fuelingPlan: { windows: [{ planDate: EVE }] } }
    ])

    state.plans[0].summaryJson = { days: [{ date: EVE, fuelingPlan: planOf([slot('Lunch', 12)]) }] }
    expect(await nutritionPlanService.getPlanForRange('user-1', from, sunday)).toBeNull()
  })
})

describe('the grocery list', () => {
  it('for 24 hours covers the hours from now and leaves out completed meals', async () => {
    vi.setSystemTime(new Date('2026-02-09T23:00:00.000Z'))
    const at = (iso: string) => ({ scheduledAt: new Date(iso) })
    const eaten = new Date('2026-02-09T00:00:00.000Z')
    savedMeal(slot('Dinner', 19), { ...at('2026-02-09T19:00:00.000Z'), date: eaten })
    savedMeal(slot('Breakfast', 7), { mealJson: { title: 'Tomorrow' } })
    savedMeal(slot('Lunch', 12), { status: 'DONE' })
    savedMeal(slot('Late', 22), at(`${DAY}T23:30:00.000Z`))

    const list = await nutritionPlanService.getGroceryListForHours('user-1', 24)

    expect(list.items[0].sourceMeals).toEqual([{ date: DAY, title: 'Tomorrow' }])
    expect(list.end).toEqual(new Date(`${DAY}T23:00:00.000Z`))
  })

  it('for 24 hours leaves out a past breakfast at UTC midnight', async () => {
    state.timezone = 'Asia/Tokyo'
    // Wednesday noon in Tokyo; breakfast is at 09:00 there
    vi.setSystemTime(new Date(`${DAY}T03:00:00.000Z`))
    const breakfast = slot('Breakfast', 0)
    const next = new Date('2026-02-11T00:00:00.000Z')
    const nextBreakfast = {
      ...breakfast,
      startTime: next.toISOString(),
      endTime: '2026-02-11T01:00:00.000Z'
    }
    state.plans[0].summaryJson = {
      days: [
        { date: DAY, fuelingPlan: planOf([breakfast]) },
        { date: '2026-02-11', fuelingPlan: planOf([nextBreakfast]) }
      ]
    }
    savedMeal(breakfast)
    savedMeal(nextBreakfast, { date: next })
    // No window tells when this one is eaten
    savedMeal(session('PRE_WORKOUT', '1', 'gone', 0), {
      mealJson: { ingredients: [{ item: 'Rice', quantity: 1 }] }
    })

    const list = await nutritionPlanService.getGroceryListForHours('user-1', 24)
    expect(list.items).toMatchObject([
      { ingredient: 'Oats', quantity: 50, sourceMeals: [{ date: '2026-02-11' }] },
      { ingredient: 'Rice' }
    ])
  })

  it('of a day keeps a meal that is still planned, also when its time has passed', async () => {
    vi.setSystemTime(new Date(`${DAY}T15:00:00.000Z`))
    savedMeal(slot('Breakfast', 7), { status: 'DONE' })
    savedMeal(slot('Lunch', 12), { mealJson: { title: 'Open' } })
    const list = await nutritionPlanService.getGroceryList('user-1', date, date)
    expect(list.items).toMatchObject([{ quantity: 50, sourceMeals: [{ title: 'Open' }] }])
  })

  it('adds up amounts with a decimal comma', async () => {
    const milk = (quantity: unknown) => ({
      mealJson: { ingredients: [{ item: 'Milk', quantity, unit: 'l' }] }
    })
    savedMeal(slot('Breakfast', 7), milk('1,5'))
    savedMeal(slot('Lunch', 12), milk(1))
    const list = await nutritionPlanService.getGroceryList('user-1', date, date)
    expect(list.items[0].quantity).toBe(2.5)
    expect(
      nutritionPlanService.normalizeMealPayload({ totals: { carbs: '62,5' } }).totals.carbs
    ).toBe(62.5)
  })

  it('adds up amounts written as fractions', async () => {
    const half = { ingredients: [{ item: 'Oats', quantity: '1/2', unit: 'cup' }] }
    savedMeal(slot('Breakfast', 7), { mealJson: half })
    savedMeal(slot('Lunch', 12), { mealJson: half })
    const list = await nutritionPlanService.getGroceryList('user-1', date, date)
    expect(list.items[0].quantity).toBe(1)
  })
})

describe('storing the targets of a day', () => {
  it('does not bring back a meal that is unlocked while they are written', async () => {
    const lunch = slot('Lunch', 12)
    savedMeal(lunch)
    state.interfere = () => state.meals.splice(0)
    await metabolicService.saveFuelingPlan('user-1', date, planOf([lunch]))
    expect(state.nutrition.fuelingPlan.windows[0]).toMatchObject({
      isLocked: false,
      lockedMeal: null
    })
  })
})

describe('days of the weekly plan without stored targets', () => {
  it('are refreshed when their training changes', async () => {
    state.plans[0].summaryJson = { days: [{ date: DAY, targets: { carbs: 1 } }] }
    const live = vi
      .spyOn(metabolicService, 'calculateFuelingPlanForDate')
      .mockResolvedValue({ plan: planOf([slot('Lunch', 12, 80)]) } as any)
    await nutritionPlanService.refreshPlannedDays('user-1', [DAY, '2026-02-11'])
    expect(live).toHaveBeenCalledTimes(1)
    expect(live.mock.calls[0]![2]).toEqual({ persist: false })
    expect(state.plans[0].summaryJson.days).toMatchObject([{ date: DAY, targets: { carbs: 80 } }])
  })
})

describe('a generated meal that no longer fits', () => {
  it('makes room for another one on a plain recalculation', async () => {
    generated(slot('Lunch', 12), {
      mealJson: { id: 'gone', ingredients: [{ item: 'Greek Yoghurt' }], totals: { carbs: 57 } }
    })
    state.settings = { foodAllergies: ['MILK'] }

    await recalculate([slot('Lunch', 12)])

    expect(titles()).toEqual([['DAILY_BASE:lunch', 'Rice BASE']])
  })

  it('is replaced by the next draft when it names a new allergy', async () => {
    generated(slot('Lunch', 12), {
      mealJson: { id: 'gone', ingredients: [{ item: 'Greek Yoghurt' }], totals: { carbs: 57 } }
    })
    savedMeal(slot('Dinner', 19), { mealJson: { ingredients: [{ item: 'Greek Yoghurt' }] } })
    state.settings = { foodAllergies: ['MILK'] }

    await draft([slot('Lunch', 12), slot('Dinner', 19)])

    expect(titles().sort()).toEqual([
      ['DAILY_BASE:dinner', 'Chosen'],
      ['DAILY_BASE:lunch', 'Rice BASE']
    ])
  })

  it.each([
    ['holds far more than the new target', session('PRE_WORKOUT', '1', 'a', 8, 10)],
    [
      'is solid under the liquid rescue strategy',
      { ...session('PRE_WORKOUT', '1', 'a', 8), fuelingStrategy: 'LOW_FIBER_LIQUID' }
    ]
  ])('goes when nothing else fits and it %s', async (_why, window) => {
    generated(session('PRE_WORKOUT', '1', 'a', 8), { mealJson: { id: 'template-PRE' } })
    await draft([window])
    expect(state.meals).toEqual([])
  })
})

describe('a meal copied from a saved one', () => {
  const copied = {
    title: 'Pasta',
    totals: { carbs: 60 },
    ingredients: [{ item: 'Pasta', quantity: 400, unit: 'g' }],
    allocation: { ratio: 0.25 },
    completedAt: 'then',
    skippedAt: 'then',
    isLogged: true,
    loggedAt: 'then'
  }

  it('is not eaten yet and keeps only its part of a split recipe', async () => {
    const { id } = savedMeal(slot('Dinner', 19))

    await nutritionPlanService.updatePlanMealStatus('user-1', id, 'replace', { meal: copied })

    const { mealJson } = state.meals[0]
    expect(mealJson.ingredients[0].quantity).toBe(100)
    expect(mealJson.allocation.ratio).toBe(1)
    for (const mark of ['completedAt', 'skippedAt', 'isLogged', 'loggedAt']) {
      expect(mealJson[mark]).toBeUndefined()
    }
  })
})

describe('a ticked off meal that another takes the place of', () => {
  const lunch = slot('Lunch', 12, 60)

  it.each(['replace', 'lock'])('stays counted as eaten (%s)', async (how) => {
    const { id } = savedMeal(lunch, { status: 'DONE' })
    state.nutrition = { id: 'n', date, updatedAt: new Date(1), fuelingPlan: planOf([lunch]) }
    const eaten = state.meals[0].mealJson

    const meal = { title: 'More', totals: { carbs: 30 } }
    if (how === 'replace') {
      await nutritionPlanService.updatePlanMealStatus('user-1', id, 'replace', { meal })
    } else {
      await nutritionPlanService.lockMeal('user-1', DAY, 'DAILY_BASE:lunch', meal)
    }
    expect(state.meals).toMatchObject([
      { status: 'PLANNED', mealJson: { title: 'More', eatenBefore: { carbs: 60 } } }
    ])
    expect(nutritionPlanService.assignedCarbs(state.meals, [lunch], [])).toBe(90)

    // The food of both meals, logged later, takes the place of the tick.
    const food = (carbs: number) => ({
      id: `food-${carbs}`,
      name: 'Lunch',
      mealType: 'lunch',
      carbs,
      at: new Date(lunch.startTime)
    })
    const assigned = (...items: any[]) =>
      nutritionPlanService.assignedCarbs(state.meals, [lunch], items)
    expect(assigned(food(30))).toBe(60)
    expect(assigned(food(30), food(60))).toBe(0)

    // Unlocking the new meal brings the eaten one back
    await nutritionPlanService.updatePlanMealStatus('user-1', id, 'unlock')
    expect(state.meals).toMatchObject([{ status: 'DONE', mealJson: eaten }])
  })
})
