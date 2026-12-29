import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { requireAuth } from '../../../../../../server/utils/auth-guard'
import { dispatchTask } from '../../../../../../server/utils/task-dispatcher'
import { prisma } from '../../../../../../server/utils/db'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (error: any) => {
  const err = new Error(error.message) as any
  err.statusCode = error.statusCode
  return err
})

let body: any = {}
vi.stubGlobal('readBody', async () => body)

vi.mock('../../../../../../server/utils/auth-guard', () => ({ requireAuth: vi.fn() }))

vi.mock('../../../../../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn()
}))

const { findFirst, create, update, findSettings, currentTarget, resolveWeight } = vi.hoisted(
  () => ({
    resolveWeight: vi.fn(),
    currentTarget: vi.fn(),
    findFirst: vi.fn(),
    findSettings: vi.fn(),
    create: vi.fn(),
    update: vi.fn()
  })
)

vi.mock('../../../../../../server/utils/services/bodyMetricResolver', () => ({
  bodyMetricResolver: { resolveEffectiveWeight: resolveWeight }
}))

vi.mock('../../../../../../server/utils/services/mealRecommendationService', () => ({
  mealRecommendationService: { getCurrentTarget: currentTarget },
  athleteWeight: (weightKg?: number | null) =>
    weightKg ? { weightKg } : { weightKg: 75, weightIsAssumed: true }
}))

vi.mock('../../../../../../server/utils/db', () => ({
  prisma: {
    nutritionRecommendation: { findFirst, create, update },
    userNutritionSettings: { findUnique: findSettings }
  }
}))

const before = { windowKey: 'PRE_WORKOUT#1', plannedWorkoutIds: ['ride'], targetCarbs: 50 }
const target = (dailyCarbStatus: object = {}, window: object = {}) => ({
  dailyCarbStatus: { actual: 120, target: 400, ...dailyCarbStatus },
  window: { ...before, ...window }
})

async function post(payload: Record<string, unknown>) {
  body = payload
  const handler = (await import('../../../../../../server/api/nutrition/recommendations/meal.post'))
    .default
  return handler({} as any)
}

describe('POST /api/nutrition/recommendations/meal', () => {
  afterAll(() => {
    vi.unstubAllGlobals()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1' } as any)
    findFirst.mockResolvedValue(null)
    findSettings.mockResolvedValue(null)
    resolveWeight.mockResolvedValue({ value: 70 })
    currentTarget.mockResolvedValue(target())
    vi.mocked(dispatchTask).mockResolvedValue({ id: 'run-fresh' })
    create.mockResolvedValue({ id: 'rec-1' })
    update.mockResolvedValue({})
  })

  const payload = {
    date: '2026-07-31',
    windowType: 'PRE_WORKOUT',
    targetCarbs: 50,
    targetProtein: 20,
    targetKcal: 400
  }
  const constraints = {
    dietaryProfile: ['VEGETARIAN'],
    foodAllergies: [],
    foodIntolerances: ['LACTOSE'],
    lifestyleExclusions: ['ALCOHOL']
  }
  const noMatch = (skippedCatalog: boolean) => ({
    status: 'FAILED',
    resultJson: { path: ['reason'], equals: 'NO_MATCH' },
    contextJson: { path: ['skippedCatalog'], equals: skippedCatalog }
  })
  function cached(context: any = constraints) {
    findFirst.mockResolvedValue({
      id: 'rec-cached',
      runId: 'run-cached',
      contextJson: {
        requestedTargets: { carbs: 50, protein: 20, kcal: 400 },
        constraints: context,
        athlete: { weightKg: 70 },
        // The database orders the keys in its own way
        targetWindow: { targetCarbs: 50, windowKey: 'PRE_WORKOUT#1', plannedWorkoutIds: ['ride'] },
        targetContext: { dailyCarbStatus: { actual: 120, target: 400 } }
      },
      options: [{ title: 'Peanut snack' }]
    })
    findSettings.mockResolvedValue(constraints)
  }

  it('reuses the answer that nothing fits', async () => {
    cached()
    await post(payload)
    expect(findFirst.mock.calls[0]![0].where.OR).toEqual([{ status: 'COMPLETED' }, noMatch(false)])
  })

  it('hides no catalog ideas behind a failed request for the model alone (CW-1633)', async () => {
    cached()
    const failed = { ...(await findFirst()), id: 'rec-failed' }
    // With the catalog's answer from before, that one is shown again.
    findFirst.mockImplementation(async ({ where }: any) =>
      where.OR.length === 1 ? failed : { ...failed, id: 'rec-catalog' }
    )
    expect(await post(payload)).toMatchObject({ cached: true, recommendationId: 'rec-catalog' })

    // Without one, the catalog is asked again, and the model is not.
    findFirst.mockImplementation(async ({ where }: any) => (where.OR.length === 1 ? failed : null))
    expect(await post(payload)).toMatchObject({ cached: false })
    expect(findFirst.mock.lastCall![0].where.OR).toEqual([noMatch(true)])
    expect(vi.mocked(dispatchTask).mock.calls[0]![1]).toMatchObject({ catalogOnly: true })
  })

  it('dispatches a fresh meal after saving a peanut allergy with unchanged targets', async () => {
    cached()
    findSettings.mockResolvedValue({ ...constraints, foodAllergies: ['PEANUT'] })
    expect(await post(payload)).toMatchObject({ cached: false, runId: 'run-fresh' })
    expect(dispatchTask).toHaveBeenCalledWith(
      'recommend-nutrition-meal',
      expect.objectContaining({ userId: 'user-1', recommendationId: 'rec-1' }),
      expect.anything()
    )
    expect(findSettings).toHaveBeenCalledWith({
      where: { userId: 'user-1' },
      select: {
        dietaryProfile: true,
        foodAllergies: true,
        foodIntolerances: true,
        lifestyleExclusions: true
      }
    })
  })

  it.each([50, null])('dispatches when the weight is now %s', async (value) => {
    cached()
    resolveWeight.mockResolvedValue({ value })
    expect(await post(payload)).toMatchObject({ cached: false })
    expect(dispatchTask).toHaveBeenCalledOnce()
  })

  it('reuses unchanged constraints without dispatching', async () => {
    cached()
    expect(await post(payload)).toMatchObject({ cached: true, recommendationId: 'rec-cached' })
    expect(dispatchTask).not.toHaveBeenCalled()
    expect(create).not.toHaveBeenCalled()
  })

  it('reuses normalized equivalent constraints regardless of order or duplicates', async () => {
    cached({ ...constraints, foodAllergies: ['PEANUT', 'SOY'] })
    findSettings.mockResolvedValue({
      ...constraints,
      foodAllergies: [' soy ', 'peanut', 'SOY', '']
    })
    expect(await post(payload)).toMatchObject({ cached: true })
    expect(dispatchTask).not.toHaveBeenCalled()
  })

  it.each(['dietaryProfile', 'foodIntolerances', 'lifestyleExclusions'])(
    'dispatches when %s changes',
    async (field) => {
      cached()
      findSettings.mockResolvedValue({ ...constraints, [field]: ['NEW_RESTRICTION'] })
      expect(await post(payload)).toMatchObject({ cached: false })
      expect(dispatchTask).toHaveBeenCalledOnce()
    }
  )

  it.each([
    undefined,
    null,
    {},
    { ...constraints, foodAllergies: null },
    { ...constraints, foodAllergies: [123] }
  ])('refreshes legacy/incomparable constraints %j', async (stored) => {
    cached(stored)
    // Explicitly remove the snapshot for the legacy record without context constraints.
    if (stored === undefined) {
      findFirst.mockResolvedValue({
        id: 'rec-cached',
        contextJson: {
          requestedTargets: { carbs: 50, protein: 20, kcal: 400 }
        }
      })
    }
    expect(await post(payload)).toMatchObject({ cached: false })
    expect(dispatchTask).toHaveBeenCalledOnce()
  })

  it('matches empty generator constraints when settings do not exist', async () => {
    cached({ dietaryProfile: [], foodAllergies: [], foodIntolerances: [], lifestyleExclusions: [] })
    findSettings.mockResolvedValue(null)
    expect(await post(payload)).toMatchObject({ cached: true })
  })

  it('still bypasses equivalent cache when forceLlm is set', async () => {
    cached()
    expect(await post({ ...payload, forceLlm: true })).toMatchObject({ cached: false })
    expect(findFirst).not.toHaveBeenCalled()
    expect(dispatchTask).toHaveBeenCalledOnce()
  })

  it.each([
    ['food was logged', target({ actual: 180 })],
    ['the target of the day changed', target({ target: 300 })],
    ['the window has passed (CW-1602)', target({}, { windowKey: 'INTRA_WORKOUT#1' })],
    ['the window has another session', target({}, { plannedWorkoutIds: ['run'] })],
    ['the window has another target', target({}, { targetCarbs: 80 })]
  ])('dispatches when %s', async (_, now) => {
    cached()
    currentTarget.mockResolvedValue(now)
    expect(await post({ ...payload, windowType: undefined })).toMatchObject({ cached: false })
    expect(currentTarget).toHaveBeenCalledWith('user-1', new Date('2026-07-31'), undefined)
  })

  it('bypasses the cache for a refresh, without forcing the model', async () => {
    cached()
    expect(await post({ ...payload, refresh: true })).toMatchObject({ cached: false })
    expect(vi.mocked(dispatchTask).mock.calls[0]![1]).toMatchObject({ forceLlm: undefined })
  })

  it('tells a target of zero from no target', async () => {
    cached()
    findFirst.mockResolvedValue({
      ...(await findFirst()),
      contextJson: {
        ...(await findFirst()).contextJson,
        requestedTargets: { carbs: null, protein: 20, kcal: 400 }
      }
    })
    expect(await post({ ...payload, targetCarbs: 0 })).toMatchObject({ cached: false })
    expect(await post({ ...payload, targetCarbs: undefined })).toMatchObject({ cached: true })
  })

  it('still refreshes when only macro targets change', async () => {
    cached()
    expect(await post({ ...payload, targetCarbs: 75 })).toMatchObject({ cached: false })
    expect(dispatchTask).toHaveBeenCalledOnce()
  })

  it('marks the recommendation FAILED instead of leaving it stuck in PROCESSING when enqueue throws', async () => {
    vi.mocked(dispatchTask).mockRejectedValue(new Error('Trigger service unavailable'))

    await expect(
      post({
        date: '2026-07-31',
        windowType: 'PRE_WORKOUT',
        targetCarbs: 50,
        targetProtein: 20,
        targetKcal: 400
      })
    ).rejects.toMatchObject({ statusCode: 500 })

    expect(update).toHaveBeenCalledWith({
      where: { id: 'rec-1' },
      data: {
        status: 'FAILED',
        contextJson: {
          requestedTargets: { carbs: 50, protein: 20, kcal: 400 },
          error: 'ENQUEUE_FAILED',
          errorMessage: 'Trigger service unavailable'
        }
      }
    })
  })

  it('stores the runId on the recommendation when enqueue succeeds', async () => {
    vi.mocked(dispatchTask).mockResolvedValue({ id: 'run-123' })

    const result: any = await post({
      date: '2026-07-31',
      windowType: 'PRE_WORKOUT',
      targetCarbs: 50,
      targetProtein: 20,
      targetKcal: 400
    })

    expect(result.success).toBe(true)
    expect(result.runId).toBe('run-123')
    expect(update).toHaveBeenCalledWith({
      where: { id: 'rec-1' },
      data: { runId: 'run-123' }
    })
  })
})
