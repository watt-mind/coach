import { getUserTimezone } from '../../../../../server/utils/date'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { requireAuth } from '../../../../../server/utils/auth-guard'
import {
  CONCURRENT_UPDATE_CONFLICT,
  nutritionRepository
} from '../../../../../server/utils/repositories/nutritionRepository'
import { recalculateTotalsAfterItemChange } from '../../../../../server/utils/nutrition/totals'
import { getUserNutritionSettings } from '../../../../../server/utils/nutrition/settings'
import { applyItemEdit, uploadBaseline } from '../../../../../server/utils/nutrition/items'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('createError', (error: any) => error)

let body: any = {}
vi.stubGlobal('readBody', async (event: any) => event.body ?? body)

// Auto-imported in the Nuxt server runtime. The tests run in UTC, so UTC parts are the local parts.
vi.stubGlobal('formatUserTime', (date: Date) => `${date.getUTCHours()}:${date.getUTCMinutes()}`)

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn()
}))

vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  CONCURRENT_UPDATE_CONFLICT: Symbol('conflict'),
  nutritionRepository: { getByDate: vi.fn(), getForUser: vi.fn(), saveWithVersionCheck: vi.fn() }
}))

vi.mock('../../../../../server/utils/nutrition/settings', () => ({
  getUserNutritionSettings: vi.fn()
}))

vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: { calculateFuelingPlanForDate: vi.fn(), recloseDays: vi.fn() }
}))

vi.mock('../../../../../server/utils/services/nutritionPlanService', () => ({
  nutritionPlanService: { reconcileLoggedMealsForDate: vi.fn() }
}))

vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getUserTimezone: vi.fn(async () => 'UTC'),
  getStartOfLocalDateUTC: vi.fn(),
  formatUserTime: vi.fn(() => '12:00')
}))

/** Buckets the endpoint assigned each item to, read off the upsert payload. */
async function bucketsFor(mealPattern: any[], items: any[]) {
  vi.mocked(getUserNutritionSettings).mockResolvedValue({ mealPattern } as any)
  body = { date: '2026-07-21', items }

  const handler = (await import('../../../../../server/api/nutrition/index.post')).default
  await handler({ context: {} } as any)

  const payload = vi.mocked(nutritionRepository.saveWithVersionCheck).mock.calls[0]?.[3] as any
  const result: Record<string, string[]> = {}
  for (const bucket of ['breakfast', 'lunch', 'dinner', 'snacks']) {
    result[bucket] = (payload?.[bucket] || []).map((item: any) => item.name)
  }
  return result
}

const item = (name: string, hhmm: string) => ({
  name,
  calories: 100,
  carbs: 20,
  logged_at: `2026-07-21T${hhmm}:00.000Z`
})

describe('POST /api/nutrition meal bucketing', () => {
  // Most of this suite stubs globals without restoring them; do not add to the pile.
  afterAll(() => {
    vi.unstubAllGlobals()
  })
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(getUserTimezone).mockResolvedValue('UTC')
    vi.mocked(getUserNutritionSettings).mockResolvedValue({ mealPattern: [] } as any)
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1' } as any)
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue(null as any)
    vi.mocked(nutritionRepository.saveWithVersionCheck).mockResolvedValue({ id: 'n1' } as any)
  })

  it('notes that the energy of an item without an ID was worked out, so that it follows', async () => {
    await bucketsFor([], [{ name: 'Gel', carbs: 20, logged_at: '2026-07-21T16:00:00.000Z' }])
    const saved = vi.mocked(nutritionRepository.saveWithVersionCheck).mock.calls[0]![3] as any
    const gel = saved.snacks[0]

    expect(gel).toMatchObject({ calories: 80, caloriesFromMacros: true })
    expect(applyItemEdit(gel, { carbs: 30, calories: 80 }).calories).toBe(120)
    const stated = applyItemEdit(gel, { calories: 95 })
    expect(stated).not.toHaveProperty('caloriesFromMacros')
    expect(applyItemEdit(stated, { carbs: 40 }).calories).toBe(95)
    // The app can send the food again under the ID it got here, so it must not look edited
    expect(uploadBaseline(gel)).toMatchObject({ name: 'Gel', carbs: 20 })
  })

  it('refuses a meal with figures nobody eats', async () => {
    await expect(
      bucketsFor([], [{ ...item('Feast', '12:00'), calories: 999999 }])
    ).rejects.toMatchObject({ statusCode: 400 })
    expect(nutritionRepository.saveWithVersionCheck).not.toHaveBeenCalled()
  })

  it('refuses items that add up to more than a day can have', async () => {
    const huge = (hhmm: string) => ({ ...item('Feast', hhmm), calories: 18000 })
    await expect(
      bucketsFor([], [huge('08:00'), huge('12:00'), huge('18:00')])
    ).rejects.toMatchObject({ statusCode: 400 })
    expect(nutritionRepository.saveWithVersionCheck).not.toHaveBeenCalled()
  })

  it.each([null, 'legacy-id', 123])('ignores a legacy item ID %j', async (id) => {
    await bucketsFor([], [{ ...item('snack', '16:00'), meal: 'SNACK', id }])
    const saved = vi.mocked(nutritionRepository.saveWithVersionCheck).mock.calls[0]![3] as any
    expect(saved.snacks[0].id).toMatch(/^[a-f0-9-]{36}$/)
  })
  it.each([500, 50])(
    'applies day overrides and keeps %i calories when every food ID was already saved',
    async (calories) => {
      const handler = (await import('../../../../../server/api/nutrition/index.post')).default
      const snack = { ...item('snack', '16:00'), meal: 'SNACK', id: crypto.randomUUID() }
      vi.mocked(nutritionRepository.getByDate).mockResolvedValue({
        snacks: [snack],
        calories,
        waterMl: 250
      } as any)
      await handler({
        context: { authType: 'oauth' },
        body: { date: '2026-07-21', items: [snack], waterMl: 750, protein: 0 }
      } as any)
      expect(nutritionRepository.saveWithVersionCheck).toHaveBeenCalledOnce()
      expect(vi.mocked(nutritionRepository.saveWithVersionCheck).mock.calls[0]![3]).toMatchObject({
        snacks: [snack],
        calories,
        waterMl: 750,
        protein: 0
      })
    }
  )
  it('counts each UUID once across buckets, including a retry after a competing save', async () => {
    const handler = (await import('../../../../../server/api/nutrition/index.post')).default
    const snack = { ...item('Snack', '16:00'), meal: 'SNACK', id: crypto.randomUUID() }
    const send = () =>
      handler({
        context: { authType: 'oauth' },
        body: {
          date: '2026-07-21',
          items: [snack, { ...snack, meal: 'BREAKFAST' }, { ...snack, id: crypto.randomUUID() }]
        }
      } as any)
    await send()
    const saved = vi.mocked(nutritionRepository.saveWithVersionCheck).mock.calls[0]![3] as any
    expect(saved.snacks).toHaveLength(2)
    expect(saved.breakfast).toEqual([])
    expect(saved.calories).toBe(200)
    expect(saved.snacks[0].id).toBe(snack.id)
    const retry = { context: { authType: 'oauth' }, body: { date: '2026-07-21', items: [snack] } }
    vi.mocked(nutritionRepository.saveWithVersionCheck).mockResolvedValueOnce(
      CONCURRENT_UPDATE_CONFLICT
    )
    vi.mocked(nutritionRepository.getByDate).mockResolvedValueOnce(null).mockResolvedValue(saved)
    expect(await handler(retry as any)).toEqual({ success: true, data: saved })
    expect(nutritionRepository.saveWithVersionCheck).toHaveBeenCalledTimes(2)
  })
  it('keeps distinct identified snacks across requests even when their content matches', async () => {
    const handler = (await import('../../../../../server/api/nutrition/index.post')).default
    const snack = { ...item('Snack', '16:00'), meal: 'SNACK', source: 'manual' }
    vi.mocked(nutritionRepository.getByDate).mockResolvedValueOnce({
      snacks: [{ ...snack, id: crypto.randomUUID() }],
      calories: 100
    } as any)
    await handler({
      context: {},
      body: { date: '2026-07-21', items: [{ ...snack, id: crypto.randomUUID() }] }
    } as any)
    expect(vi.mocked(nutritionRepository.saveWithVersionCheck).mock.calls[0]![3]).toMatchObject({
      calories: 200
    })
  })
  it('keeps what the food sync stored when totals come with their own metadata', async () => {
    const snapshot = { summary: { water_intake: 500 }, items: { products: [] } }
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue({ rawJson: snapshot } as any)
    const handler = (await import('../../../../../server/api/nutrition/index.post')).default
    await handler({
      context: {},
      body: { date: '2026-07-21', calories: 1600, rawJson: { source: 'food-diary' } }
    } as any)

    expect(vi.mocked(nutritionRepository.saveWithVersionCheck).mock.calls[0]![3]).toMatchObject({
      calories: 1600,
      rawJson: { source: 'food-diary', ...snapshot }
    })
  })

  it('buckets by the times an English meal pattern configures', async () => {
    const buckets = await bucketsFor(
      [
        { name: 'Breakfast', time: '06:00' },
        { name: 'Lunch', time: '11:00' },
        { name: 'Dinner', time: '21:00' },
        { name: 'Snack', time: '16:00' }
      ],
      [item('Porridge', '06:10'), item('Steak', '20:50')]
    )

    expect(buckets.breakfast).toEqual(['Porridge'])
    expect(buckets.dinner).toEqual(['Steak'])
  })

  it('uses the configured times for a pattern written in another language', async () => {
    // The literal 'breakfast' / 'lunch' name lookup this replaced matched nothing here and fell
    // back to a fixed 07:00 / 12:00 / 18:00 / 15:00. The times below are chosen so that those
    // defaults produce a *different* bucket, not merely a different boundary: the 10:15 item lands
    // in lunch and the 17:00 item in dinner once the athlete's own schedule is ignored.
    const buckets = await bucketsFor(
      [
        { name: 'Reggeli', time: '10:00' },
        { name: 'Ebéd', time: '14:00' },
        { name: 'Vacsora', time: '22:00' },
        { name: 'Uzsonna', time: '18:00' }
      ],
      [item('Zabkása', '10:15'), item('Pogácsa', '17:00')]
    )

    expect(buckets.breakfast).toEqual(['Zabkása'])
    expect(buckets.snacks).toEqual(['Pogácsa'])
  })

  it('still honours an explicit meal field over the time', async () => {
    const buckets = await bucketsFor(
      [{ name: 'Breakfast', time: '06:00' }],
      [{ ...item('Late snack', '06:05'), meal: 'DINNER' }]
    )

    expect(buckets.dinner).toEqual(['Late snack'])
    expect(buckets.breakfast).toEqual([])
  })
  const upload = async (name: string, authType = 'oauth', overrides = {}) => {
    const handler = (await import('../../../../../server/api/nutrition/index.post')).default
    return handler({
      context: { authType, oauthAppId: 'app' },
      body: {
        date: '2026-07-21',
        items: [{ ...item(name, '07:00'), meal: 'BREAKFAST' }],
        ...overrides
      }
    } as any)
  }

  for (const missing of [false, true]) {
    it(`retries concurrent ${missing ? 'creation' : 'existing-day additions'} from a fresh snapshot`, async () => {
      let stored: any = missing
        ? null
        : {
            id: 'n1',
            updatedAt: new Date(0),
            breakfast: [{ id: 'old', name: 'Prior', calories: 50, carbs: 10 }]
          }
      let reads = 0
      let release!: () => void
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      vi.mocked(nutritionRepository.getByDate).mockImplementation(async () => {
        const snapshot = structuredClone(stored)
        if (++reads <= 2) {
          if (reads === 2) release()
          await gate
        }
        return snapshot
      })
      vi.mocked(nutritionRepository.saveWithVersionCheck).mockImplementation(
        async (userId, date, snapshot, data, source) => {
          expect(userId).toBe('user-1')
          expect(date).toEqual(new Date('2026-07-21'))
          expect(source).toBe('oauth:app')
          if ((snapshot?.updatedAt.getTime() ?? -1) !== (stored?.updatedAt.getTime() ?? -1)) {
            return CONCURRENT_UPDATE_CONFLICT
          }
          stored = {
            ...data,
            id: 'n1',
            updatedAt: new Date((stored?.updatedAt.getTime() ?? 0) + 1)
          }
          return structuredClone(stored)
        }
      )
      const results = await Promise.all([upload('A'), upload('B')])
      expect(results.every((r) => r.success)).toBe(true)
      expect(stored.breakfast.map((i: any) => i.name).sort()).toEqual(
        missing ? ['A', 'B'] : ['A', 'B', 'Prior']
      )
      expect(new Set(stored.breakfast.map((i: any) => i.id)).size).toBe(missing ? 2 : 3)
      expect(stored.calories).toBe(missing ? 200 : 250)
      expect(stored.carbs).toBe(missing ? 40 : 50)
      expect(nutritionRepository.saveWithVersionCheck).toHaveBeenCalledTimes(3)
    })
  }

  it('rebuilds after a committed item edit and retains incoming IDs across retries', async () => {
    const original = { id: 'n1', updatedAt: new Date(0), breakfast: [{ id: 'old', calories: 50 }] }
    vi.mocked(nutritionRepository.getByDate)
      .mockResolvedValueOnce(original as any)
      .mockResolvedValue({
        ...original,
        updatedAt: new Date(1),
        breakfast: [{ id: 'old', calories: 75 }]
      } as any)
    vi.mocked(nutritionRepository.saveWithVersionCheck)
      .mockResolvedValueOnce(CONCURRENT_UPDATE_CONFLICT)
      .mockImplementation(async (_u, _d, _s, data) => data as any)
    const result = await upload('New')
    expect(result.data.calories).toBe(175)
    expect((result.data.breakfast! as any)[0]).toEqual({ id: 'old', calories: 75 })
    const calls = vi.mocked(nutritionRepository.saveWithVersionCheck).mock.calls
    expect((calls[0]![3].breakfast as any[])[1].id).toBe((calls[1]![3].breakfast as any[])[1].id)
  })

  it.each(['session', 'api-key'])(
    'preserves replace-by-source and untouched buckets for %s',
    async (authType) => {
      vi.mocked(nutritionRepository.getByDate).mockResolvedValue({
        id: 'n1',
        updatedAt: new Date(0),
        breakfast: [
          { id: 'manual', source: 'manual' },
          { id: 'other', source: 'oauth:other' }
        ],
        dinner: [{ id: 'dinner', source: 'manual' }],
        rawJson: { retained: true }
      } as any)
      vi.mocked(nutritionRepository.saveWithVersionCheck).mockImplementation(
        async (_u, _d, _s, data) => data as any
      )
      const result = await upload('Replacement', authType, {
        calories: 999,
        carbs: 88,
        protein: 77,
        fat: 66,
        waterMl: 123
      })
      expect((result.data.breakfast as any[]).map((i: any) => i.id)).toEqual([
        'other',
        expect.any(String)
      ])
      expect((result.data.breakfast! as any)[1].source).toBe('manual')
      expect(result.data.dinner).toEqual([{ id: 'dinner', source: 'manual' }])
      expect(result.data).toMatchObject({
        calories: 999,
        carbs: 88,
        protein: 77,
        fat: 66,
        waterMl: 123,
        rawJson: { retained: true }
      })
    }
  )

  it('reconciles only after persistence completes', async () => {
    let release!: (value: any) => void
    let saving!: () => void
    const started = new Promise<void>((resolve) => {
      saving = resolve
    })
    vi.mocked(nutritionRepository.saveWithVersionCheck).mockImplementation(() => {
      saving()
      return new Promise((resolve) => {
        release = resolve
      })
    })
    const { metabolicService } =
      await import('../../../../../server/utils/services/metabolicService')
    const { nutritionPlanService } =
      await import('../../../../../server/utils/services/nutritionPlanService')
    const pending = upload('New')
    await started
    expect(metabolicService.calculateFuelingPlanForDate).not.toHaveBeenCalled()
    expect(nutritionPlanService.reconcileLoggedMealsForDate).not.toHaveBeenCalled()
    release({ id: 'saved' })
    await expect(pending).resolves.toMatchObject({ success: true, data: { id: 'saved' } })
    expect(nutritionPlanService.reconcileLoggedMealsForDate).toHaveBeenCalledWith(
      'user-1',
      new Date('2026-07-21'),
      'UTC'
    )
  })

  it('bounds conflicts and never reconciles failed persistence', async () => {
    vi.mocked(nutritionRepository.saveWithVersionCheck).mockResolvedValue(
      CONCURRENT_UPDATE_CONFLICT
    )
    await expect(upload('New')).rejects.toMatchObject({ statusCode: 409 })
    expect(nutritionRepository.getByDate).toHaveBeenCalledTimes(3)
    expect(nutritionRepository.saveWithVersionCheck).toHaveBeenCalledTimes(3)
    const { metabolicService } =
      await import('../../../../../server/utils/services/metabolicService')
    const { nutritionPlanService } =
      await import('../../../../../server/utils/services/nutritionPlanService')
    expect(metabolicService.calculateFuelingPlanForDate).not.toHaveBeenCalled()
    expect(nutritionPlanService.reconcileLoggedMealsForDate).not.toHaveBeenCalled()
  })

  it('rejects unauthorized requests before reading or saving a day', async () => {
    vi.mocked(requireAuth).mockRejectedValue({ statusCode: 401 })
    await expect(upload('New')).rejects.toMatchObject({ statusCode: 401 })
    expect(nutritionRepository.getByDate).not.toHaveBeenCalled()
    expect(nutritionRepository.saveWithVersionCheck).not.toHaveBeenCalled()
  })

  const scalarDay = () => {
    let stored: any = null
    vi.mocked(nutritionRepository.getByDate).mockImplementation(async () => stored)
    vi.mocked(nutritionRepository.saveWithVersionCheck).mockImplementation(
      async (_u, _d, _s, data) => {
        stored = { ...stored, ...data, id: 'n1' }
        return stored
      }
    )
  }
  const post = async (payload: object) => {
    const handler = (await import('../../../../../server/api/nutrition/index.post')).default
    const result = (await handler({
      context: {},
      body: { date: '2026-07-21', ...payload }
    } as any)) as any
    return result.data
  }
  const macros = { calories: 2000, carbs: 200, protein: 150, fat: 70 }

  it('keeps stored calories and macros on a later water-only upload', async () => {
    scalarDay()
    await post(macros)
    await expect(post({ waterMl: 1500 })).resolves.toMatchObject({ ...macros, waterMl: 1500 })
  })

  it('counts food logged elsewhere on top of the total of an app (CW-1588)', async () => {
    const own = { ...item('Rice', '12:00'), calories: 500, meal: 'LUNCH' }
    let stored: any = { breakfast: [{ id: 'oats', name: 'Oats', calories: 400 }], calories: 400 }
    vi.mocked(nutritionRepository.getByDate).mockImplementation(async () => stored)
    vi.mocked(nutritionRepository.saveWithVersionCheck).mockImplementation(
      (async (...args: any[]) => (stored = { ...stored, ...args[3] })) as any
    )

    const handler = (await import('../../../../../server/api/nutrition/index.post')).default as any
    await handler({
      context: { authType: 'oauth', oauthAppId: 'app' },
      body: { date: '2026-07-21', items: [own], calories: 500 }
    })
    expect(stored.calories).toBe(900)

    const snacks = [{ name: 'Apple', calories: 100 }]
    expect(recalculateTotalsAfterItemChange(stored, { snacks }).calories).toBe(1000)
  })

  it('adds the meal of an app to the totals of a day without items', async () => {
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue({
      calories: 1200,
      protein: 60,
      waterMl: 1500
    } as any)
    vi.mocked(nutritionRepository.saveWithVersionCheck).mockImplementation(
      async (_u, _d, _s, data) => data as any
    )
    const { data } = (await upload('Oats')) as any
    // Every meal counts with 400 ml of its own.
    expect(data).toMatchObject({ calories: 1300, carbs: 20, protein: 60, waterMl: 1900 })
  })

  describe('with a request ID', () => {
    const snack = (name: string, id: string) => ({ ...item(name, '16:00'), meal: 'SNACK', id })
    const first = {
      requestId: 'upload-1',
      items: [snack('Bar', '11111111-1111-4111-8111-111111111111')],
      calories: 1800
    }
    const second = { items: [snack('Gel', '22222222-2222-4222-8222-222222222222')] }

    it('applies a repeated upload once', async () => {
      scalarDay()
      await post(first)
      await post({ ...second, rawJson: { app: 'diary' } })
      const data = await post(first)
      expect(data.snacks).toHaveLength(2)
      expect(data.calories).toBe(1900)
      expect(data.rawJson).toMatchObject({ app: 'diary' })
    })

    it.each(['upload-1', 'upload-2'])('still lowers a total under %s', async (requestId) => {
      scalarDay()
      await post(first)
      await expect(post({ ...first, requestId, calories: 1500 })).resolves.toMatchObject({
        calories: 1500
      })
    })

    it('applies it once after 50 corrections, but not a week later (CW-1514)', async () => {
      vi.useFakeTimers({ now: new Date('2026-07-21T08:00:00Z'), toFake: ['Date'] })
      try {
        scalarDay()
        const total = { requestId: 'total', calories: 1000 }
        await post(total)
        for (let i = 1; i <= 60; i++) await post({ requestId: `c${i}`, calories: 1000 + i })
        const data = await post(total)
        expect(data.calories).toBe(1060)
        expect(JSON.stringify(data.rawJson.appliedUploads).length).toBeLessThan(61 * 30)

        vi.setSystemTime(new Date('2026-07-29T08:00:00Z'))
        const later = await post({ requestId: 'late', calories: 1100 })
        expect(later.rawJson.appliedUploads).toHaveLength(1)
      } finally {
        vi.useRealTimers()
      }
    })

    it('recognizes a retry that sends its own time of the same day (CW-1514)', async () => {
      scalarDay()
      vi.mocked(nutritionRepository.getForUser).mockResolvedValue([])
      await post({ date: '2026-07-21T08:00:00Z', requestId: 'total', calories: 1000 })
      await post({ requestId: 'correction', calories: 1200 })
      const data = await post({ date: '2026-07-21T08:00:30Z', requestId: 'total', calories: 1000 })
      expect(data.calories).toBe(1200)
    })

    it('accepts a day whose app stored a list of the same name (CW-1514)', async () => {
      scalarDay()
      await post({ calories: 900, rawJson: { appliedUploads: [1, null] } })
      const data = await post({ requestId: 'total', calories: 1000 })
      expect(data.calories).toBe(1000)
    })

    it('finds the day of the first request after a change of time zone (CW-1514)', async () => {
      const days = new Map<string, any>()
      vi.mocked(nutritionRepository.getByDate).mockImplementation(
        async (_user, date) => days.get(date.toISOString()) ?? null
      )
      vi.mocked(nutritionRepository.getForUser).mockImplementation((async (
        _user: string,
        { startDate, endDate }: any
      ) => [...days.values()].filter((d) => d.date >= startDate && d.date <= endDate)) as any)
      vi.mocked(nutritionRepository.saveWithVersionCheck).mockImplementation((async (
        _user: string,
        date: Date,
        stored: any,
        data: any
      ) => {
        const day = { ...stored, ...data, date }
        days.set(date.toISOString(), day)
        return day
      }) as any)
      const total = { date: '2026-01-02T03:00:00Z', requestId: 'total', calories: 1800 }

      vi.mocked(getUserTimezone).mockResolvedValue('Asia/Tokyo')
      await post({ date: '2026-01-02', calories: 2500 })
      vi.mocked(getUserTimezone).mockResolvedValue('America/Los_Angeles')
      await post(total)
      vi.mocked(getUserTimezone).mockResolvedValue('Asia/Tokyo')
      const repeated = await post(total)
      vi.mocked(getUserTimezone).mockResolvedValue('UTC')

      expect(repeated.date).toEqual(new Date('2026-01-01'))
      expect([...days.values()].map((day) => day.calories)).toEqual([2500, 1800])
    })

    it.each([undefined, 7, ''])('works as before with %j', async (requestId) => {
      scalarDay()
      await post({ ...first, requestId })
      await post(second)
      const data = await post({ ...first, requestId })
      expect(data.calories).toBe(1800)
      expect(data.rawJson).not.toHaveProperty('appliedUploads')
    })
  })

  describe('a day stored by the released version', () => {
    // Written by the released upload handler for this request
    const oats = {
      name: 'Oats',
      calories: 300,
      protein: 10,
      logged_at: '2026-07-21T08:00:00Z',
      meal: 'BREAKFAST'
    }
    const releasedItem = {
      ...oats,
      id: '657c1926-f19b-5fe1-a76b-949f4a4065f1',
      source: 'oauth:app-1',
      absorptionType: 'BALANCED'
    }
    const releasedUploads = ['6c9deb96-996b-5ab9-8464-71b49d157366']
    const ownId = '33333333-3333-4333-8333-333333333333'
    let stored: any

    const releasedDay = (entry: object = releasedItem) => ({
      id: 'n1',
      date: new Date('2026-07-21'),
      breakfast: [entry],
      lunch: [],
      dinner: [],
      snacks: [],
      calories: 300,
      protein: 10,
      rawJson: { appliedUploads: releasedUploads }
    })
    const send = async (payload: object) => {
      const handler = (await import('../../../../../server/api/nutrition/index.post')).default
      return (await handler({
        context: { authType: 'oauth', oauthAppId: 'app-1' },
        body: { date: '2026-07-21', ...payload }
      } as any)) as any
    }
    beforeEach(() => {
      stored = releasedDay()
      vi.mocked(nutritionRepository.getByDate).mockImplementation(async () => stored)
      vi.mocked(nutritionRepository.saveWithVersionCheck).mockImplementation(
        async (_u, _d, _s, data) => {
          stored = { ...stored, ...data }
          return stored
        }
      )
    })

    it.each(['r1', undefined])('adds nothing for a retry with request ID %s', async (requestId) => {
      const { data } = await send({ requestId, items: [oats] })
      expect(data.breakfast).toHaveLength(1)
      expect(data.calories).toBe(300)
    })

    it('knows its food also when the released request had no key', async () => {
      stored.rawJson = null
      const { data } = await send({ items: [oats] })
      expect(data.breakfast).toHaveLength(1)
    })

    it('does not bring back food that was deleted before the retry', async () => {
      stored = { ...stored, breakfast: [], calories: 0, protein: 0 }
      const { data } = await send({ requestId: 'r1', items: [oats] })
      expect(data.breakfast).toEqual([])
      expect(data.calories).toBe(0)
    })

    it('keeps the old key for the retry window and drops it after', async () => {
      vi.useFakeTimers({ now: new Date('2026-07-21T09:00:00Z'), toFake: ['Date'] })
      try {
        await send({ requestId: 'other', calories: 500 })
        expect(stored.rawJson.appliedUploads[0]).toContain(`${releasedUploads[0]}@`)
        vi.setSystemTime(new Date('2026-07-29T09:00:00Z'))
        await send({ requestId: 'later', calories: 600 })
        expect(stored.rawJson.appliedUploads).toHaveLength(1)
      } finally {
        vi.useRealTimers()
      }
    })

    it('corrects an item that nobody has edited', async () => {
      stored = releasedDay({ ...releasedItem, id: ownId })
      const result = await send({
        requestId: 'r2',
        items: [{ ...oats, id: ownId, calories: 400 }]
      })
      expect(result.data.breakfast).toMatchObject([{ calories: 400, protein: 10 }])
      expect(result.data.calories).toBe(400)
      expect(result).not.toHaveProperty('notUpdated')
    })

    const edited = { ...releasedItem, id: ownId, protein: 15, fluidMl: 0, water_ml: 0 }

    it('refuses to correct only an item that was edited here, also when asked again', async () => {
      stored = releasedDay(edited)
      const request = { requestId: 'r2', items: [{ ...oats, id: ownId, calories: 400 }] }
      for (let i = 0; i < 2; i++) {
        await expect(send(request)).rejects.toMatchObject({
          statusCode: 409,
          data: { notUpdated: [ownId] }
        })
      }
      expect(stored.breakfast).toEqual([edited])
    })

    it('saves the other items and names the one it left, also on a retry', async () => {
      stored = releasedDay(edited)
      const request = {
        requestId: 'r2',
        items: [
          { ...oats, id: ownId, calories: 400 },
          { ...oats, name: 'Milk', id: '44444444-4444-4444-8444-444444444444' }
        ]
      }
      for (let i = 0; i < 2; i++) {
        const result = await send(request)
        expect(result).toMatchObject({ success: true, notUpdated: [ownId] })
        expect(result.data.breakfast).toMatchObject([
          { calories: 300, protein: 15 },
          { name: 'Milk' }
        ])
      }
    })

    it('does not undo a later correction when a request that changed nothing comes again', async () => {
      const item = { ...oats, id: ownId }
      stored = releasedDay({ ...releasedItem, id: ownId })
      stored.breakfast[0].uploadedAs = oats
      await send({ requestId: 'repeat', items: [item] })
      await send({ requestId: 'fix', items: [{ ...item, calories: 400 }] })
      const { data } = await send({ requestId: 'repeat', items: [item] })
      expect(data.breakfast[0].calories).toBe(400)
    })

    it('keeps an edit of a field that a correction left out', async () => {
      const item = { ...oats, id: ownId }
      stored = releasedDay({ ...releasedItem, id: ownId, uploadedAs: oats })
      stored.breakfast[0].protein = 15
      const { protein: _protein, ...withoutProtein } = item
      await send({ items: [{ ...withoutProtein, calories: 320 }] })
      const { data } = await send({ items: [{ ...item, calories: 320 }] })
      expect(data.breakfast).toMatchObject([{ calories: 320, protein: 15 }])
    })
  })

  it('keeps stored water on a later macros-only upload', async () => {
    scalarDay()
    await post({ waterMl: 1500 })
    await expect(post(macros)).resolves.toMatchObject({ ...macros, waterMl: 1500 })
  })

  it('keeps stored fiber and sugar, and lets explicit zeros override', async () => {
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue({
      ...macros,
      fiber: 30,
      sugar: 40,
      waterMl: 500
    } as any)
    vi.mocked(nutritionRepository.saveWithVersionCheck).mockImplementation(
      async (_u, _d, _s, data) => data as any
    )
    await expect(post({ calories: 0, waterMl: 0 })).resolves.toMatchObject({
      ...macros,
      calories: 0,
      waterMl: 0,
      fiber: 30,
      sugar: 40
    })
  })

  it('keeps omitted totals on a day whose items cover only a part of them', async () => {
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue({
      ...macros,
      fiber: 30,
      waterMl: 9999,
      lunch: [{ id: 'old', calories: 300, carbs: 40 }]
    } as any)
    vi.mocked(nutritionRepository.saveWithVersionCheck).mockImplementation(
      async (_u, _d, _s, data) => data as any
    )
    const data = await post({ protein: 12 })
    expect(data).toMatchObject({ ...macros, protein: 12, fiber: 30, waterMl: 9999 })
  })

  it('keeps the food of the day on a water upload after a glass of water was logged', async () => {
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue({
      ...macros,
      waterMl: 250,
      snacks: [{ id: 'w', name: 'Water', entryType: 'HYDRATION', water_ml: 250, calories: 0 }]
    } as any)
    vi.mocked(nutritionRepository.saveWithVersionCheck).mockImplementation(
      async (_u, _d, _s, data) => data as any
    )
    await expect(post({ waterMl: 1500 })).resolves.toMatchObject({ ...macros, waterMl: 1500 })
  })

  it('derives omitted totals from the items when an upload replaces items', async () => {
    vi.mocked(nutritionRepository.getByDate).mockResolvedValue({
      ...macros,
      lunch: [{ id: 'old', calories: 300, carbs: 40 }]
    } as any)
    vi.mocked(nutritionRepository.saveWithVersionCheck).mockImplementation(
      async (_u, _d, _s, data) => data as any
    )
    const data = await post({ items: [{ ...item('Oats', '07:00'), meal: 'BREAKFAST' }] })
    expect(data).toMatchObject({ calories: 400, carbs: 60, protein: 0 })
  })
})

describe('POST /api/nutrition dates', () => {
  // The suite above restores all stubbed globals when it finishes.
  beforeAll(() => {
    vi.stubGlobal('defineEventHandler', (fn: any) => fn)
    vi.stubGlobal('defineRouteMeta', () => {})
    vi.stubGlobal('createError', (error: any) => error)
    vi.stubGlobal('readBody', async () => body)
  })
  afterAll(() => {
    vi.unstubAllGlobals()
  })

  it.each([
    ['2026-12-24', '2026-12-24'],
    ['2026-12-24T00:00:00.000Z', '2026-12-24'],
    ['2026-12-24T20:30:00-08:00', '2026-12-24'],
    ['2026-12-24T20:30:00', '2026-12-24']
  ])("stores %s on the athlete's day %s", async (date, day) => {
    body = { date, calories: 100 }
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1' } as any)
    vi.mocked(getUserTimezone).mockResolvedValue('America/Los_Angeles')
    vi.mocked(getUserNutritionSettings).mockResolvedValue({ mealPattern: [] } as any)
    vi.mocked(nutritionRepository.saveWithVersionCheck).mockReset()
    vi.mocked(nutritionRepository.saveWithVersionCheck).mockResolvedValue({ id: 'n1' } as any)
    const handler = (await import('../../../../../server/api/nutrition/index.post')).default

    await handler({ context: {} } as any)

    expect(vi.mocked(nutritionRepository.saveWithVersionCheck).mock.calls[0]![1]).toEqual(
      new Date(`${day}T00:00:00Z`)
    )
  })

  it.each(['2026-02-30', '2026-01-01junk'])('rejects %s', async (date) => {
    body = { date, calories: 100 }
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1' } as any)
    vi.mocked(nutritionRepository.saveWithVersionCheck).mockClear()
    const handler = (await import('../../../../../server/api/nutrition/index.post')).default

    await expect(handler({ context: {} } as any)).rejects.toMatchObject({ statusCode: 400 })
    expect(nutritionRepository.saveWithVersionCheck).not.toHaveBeenCalled()
  })
})

describe('POST /api/nutrition with some items identified', () => {
  it('adds nothing when the same upload is sent again', async () => {
    vi.stubGlobal('defineEventHandler', (fn: any) => fn)
    vi.stubGlobal('createError', (error: any) => error)
    vi.stubGlobal('readBody', async (event: any) => event.body ?? body)
    vi.stubGlobal('formatUserTime', () => '12:0')
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1' } as any)
    vi.mocked(getUserTimezone).mockResolvedValue('UTC')
    vi.mocked(getUserNutritionSettings).mockResolvedValue({ mealPattern: [] } as any)
    let day: any = null
    vi.mocked(nutritionRepository.getByDate).mockImplementation(async () => day)
    vi.mocked(nutritionRepository.saveWithVersionCheck).mockReset()
    vi.mocked(nutritionRepository.saveWithVersionCheck).mockImplementation(
      async (_userId, _date, _existing, data) =>
        (day = { id: 'n1', updatedAt: new Date(0), ...data }) as any
    )
    const banana = item('Banana', '12:00')
    body = {
      date: '2026-07-21',
      items: [{ ...item('Sandwich', '12:00'), id: crypto.randomUUID() }, banana, banana]
    }
    const handler = (await import('../../../../../server/api/nutrition/index.post')).default

    await handler({ context: {} } as any)
    await handler({ context: {} } as any)

    // Two equal items of one upload are two foods
    expect(day.lunch).toHaveLength(3)
    expect(day.calories).toBe(300)
  })
})

describe('POST /api/nutrition from an app without item IDs', () => {
  it('counts a repeated upload once and finishes the recalculation', async () => {
    vi.stubGlobal('defineEventHandler', (fn: any) => fn)
    vi.stubGlobal('createError', (error: any) => error)
    vi.stubGlobal('readBody', async (event: any) => event.body ?? body)
    vi.stubGlobal('formatUserTime', () => '12:0')
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1' } as any)
    vi.mocked(getUserTimezone).mockResolvedValue('UTC')
    vi.mocked(getUserNutritionSettings).mockResolvedValue({ mealPattern: [] } as any)
    const { nutritionPlanService } =
      await import('../../../../../server/utils/services/nutritionPlanService')
    vi.mocked(nutritionPlanService.reconcileLoggedMealsForDate).mockClear()
    let day: any = null
    vi.mocked(nutritionRepository.getByDate).mockImplementation(async () => day)
    vi.mocked(nutritionRepository.saveWithVersionCheck).mockReset()
    vi.mocked(nutritionRepository.saveWithVersionCheck).mockImplementation(
      async (_userId, _date, _existing, data) =>
        (day = { id: 'n1', updatedAt: new Date(0), ...data }) as any
    )
    const banana = item('Banana', '12:00')
    body = { date: '2026-07-21', items: [banana, banana] }
    const handler = (await import('../../../../../server/api/nutrition/index.post')).default
    const event = { context: { authType: 'oauth', oauthAppId: 'app' } } as any

    await handler(event)
    await handler(event)

    expect(day.lunch).toHaveLength(2)
    expect(day.calories).toBe(200)
    expect(nutritionRepository.saveWithVersionCheck).toHaveBeenCalledOnce()
    expect(nutritionPlanService.reconcileLoggedMealsForDate).toHaveBeenCalledTimes(2)
  })
})

describe('POST /api/nutrition of an item sent again', () => {
  const oats = {
    ...item('Oats', '07:30'),
    id: '11111111-1111-4111-8111-111111111111',
    calories: 300,
    meal: 'BREAKFAST'
  }
  const app = { context: { authType: 'oauth', oauthAppId: 'app' } } as any
  let day: any

  async function send(items: any[], event = app) {
    const handler = (await import('../../../../../server/api/nutrition/index.post')).default
    body = { date: '2026-07-21', items }
    return handler(event)
  }

  beforeEach(() => {
    vi.stubGlobal('defineEventHandler', (fn: any) => fn)
    vi.stubGlobal('createError', (error: any) => error)
    vi.stubGlobal('readBody', async () => body)
    vi.stubGlobal('formatUserTime', () => '12:0')
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1' } as any)
    vi.mocked(getUserTimezone).mockResolvedValue('UTC')
    vi.mocked(getUserNutritionSettings).mockResolvedValue({ mealPattern: [] } as any)
    day = null
    vi.mocked(nutritionRepository.getByDate).mockImplementation(async () => day)
    vi.mocked(nutritionRepository.saveWithVersionCheck).mockReset()
    vi.mocked(nutritionRepository.saveWithVersionCheck).mockImplementation(
      async (_userId, _date, _existing, data) =>
        (day = { id: 'n1', updatedAt: new Date(0), ...data }) as any
    )
  })

  it('applies the correction of an app and recalculates the day', async () => {
    await send([oats])
    await send([{ ...oats, calories: 450 }, item('Banana', '10:00')])

    expect(day.breakfast).toEqual([expect.objectContaining({ id: oats.id, calories: 450 })])
    expect(day.calories).toBe(550)
  })

  it('adds nothing for a repeat, and keeps an edit made here', async () => {
    await send([oats])
    day.breakfast[0] = { ...day.breakfast[0], calories: 500 }
    day.calories = 500
    const { calories, id, ...rest } = oats

    await send([{ ...rest, id, calories }])

    expect(nutritionRepository.saveWithVersionCheck).toHaveBeenCalledOnce()
    expect(day.calories).toBe(500)

    // Only what the app changes is applied
    await send([{ ...oats, carbs: 60 }])

    expect(day.breakfast[0]).toMatchObject({ calories: 500, carbs: 60 })
  })

  it('moves the food when the app names another meal', async () => {
    await send([oats])
    await send([{ ...oats, meal: 'LUNCH' }])

    expect(day.breakfast).toEqual([])
    expect(day.lunch).toEqual([expect.objectContaining({ id: oats.id, mealChosen: true })])
    expect(day.calories).toBe(300)
  })

  it('leaves a food that another app or a food provider saved', async () => {
    day = { id: 'n1', breakfast: [{ id: oats.id, source: 'yazio', calories: 200 }] }

    await send([oats])

    expect(nutritionRepository.saveWithVersionCheck).not.toHaveBeenCalled()
  })

  it('keeps a named meal, also when it was eaten around a session', async () => {
    const { meal, ...unnamed } = item('Gel', '10:00') as any

    await send([oats, unnamed])

    expect(day.breakfast[0].mealChosen).toBe(true)
    expect([...day.lunch, ...day.snacks, ...day.breakfast.slice(1)][0].mealChosen).toBeUndefined()
  })

  it("reads a time without an offset as the athlete's own", async () => {
    vi.mocked(getUserTimezone).mockResolvedValue('America/Los_Angeles')

    await send([
      { ...item('Lunch', '12:00'), logged_at: '2026-07-21T12:00:00' },
      { ...item('Snack', '12:00'), logged_at: '2026-07-21T15:00:00+02:00' }
    ])

    const times = [day.breakfast, day.lunch, day.dinner, day.snacks]
      .flat()
      .map((i: any) => i.logged_at)
    expect(times.sort()).toEqual(['2026-07-21T15:00:00+02:00', '2026-07-21T19:00:00.000Z'])
  })

  it.each([{ calories: -200 }, { carbs: -1 }])('refuses %j', async (negative) => {
    await expect(send([{ ...oats, ...negative }])).rejects.toMatchObject({ statusCode: 400 })
    expect(nutritionRepository.saveWithVersionCheck).not.toHaveBeenCalled()
  })
})
