import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ingestYazioTask } from '../../../trigger/ingest-yazio'

const mocks = vi.hoisted(() => ({
  getByDate: vi.fn(),
  reconcile: vi.fn(),
  reclose: vi.fn(),
  save: vi.fn(async (..._args: unknown[]) => ({ id: 'n1' })),
  status: vi.fn(async (_id: string, _data: Record<string, unknown>) => true),
  product: vi.fn(),
  summary: vi.fn(),
  items: vi.fn()
}))

vi.mock('../../../trigger/init', () => ({}))
vi.mock('@trigger.dev/sdk/v3', () => ({
  task: vi.fn((config) => config),
  queue: vi.fn((config) => config),
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn(async () => ({ timezone: 'UTC' })) },
    integration: { findUnique: vi.fn(async () => ({ id: 'int-1', settings: {} })) },
    yazioProductCache: { findUnique: vi.fn(async () => null), upsert: vi.fn() }
  }
}))
vi.mock('../../../server/utils/integration-sync-status', () => ({
  writeSyncStatus: mocks.status,
  integrationDisconnectedResult: vi.fn()
}))
vi.mock('../../../server/utils/integration-settings', () => ({
  shouldIngestNutrition: () => true
}))
vi.mock('../../../server/utils/repositories/nutritionRepository', () => ({
  CONCURRENT_UPDATE_CONFLICT: Symbol('conflict'),
  nutritionRepository: { getByDate: mocks.getByDate, saveWithVersionCheck: mocks.save }
}))
vi.mock('../../../server/utils/services/nutritionPlanService', () => ({
  nutritionPlanService: { reconcileAfterChange: mocks.reconcile }
}))
vi.mock('../../../server/utils/services/metabolicService', () => ({
  metabolicService: { recloseDays: mocks.reclose }
}))
vi.mock('../../../server/utils/yazio', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/yazio')>()),
  getYazioPassword: vi.fn(),
  encryptLegacyYazioPassword: vi.fn(),
  fetchYazioDailySummary: mocks.summary,
  fetchYazioConsumedItems: mocks.items,
  fetchYazioProductDetails: mocks.product
}))

const run = () =>
  (ingestYazioTask as any).run({
    userId: 'user-1',
    startDate: '2026-07-21',
    endDate: '2026-07-21'
  })

const manual = { id: 'm1', name: 'Apple', calories: 80, source: 'manual' }

describe('ingest-yazio empty days', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-07-21T12:00:00Z'))
    mocks.summary.mockResolvedValue({ water_intake: 0, meals: {} })
    mocks.items.mockResolvedValue({ products: [], simple_products: [], recipe_portions: [] })
  })
  afterEach(() => vi.useRealTimers())

  it('removes stored Yazio items of a recent day and keeps manual ones', async () => {
    mocks.getByDate.mockResolvedValue({
      date: new Date('2026-07-21T00:00:00Z'),
      lunch: [{ id: 'y1', source: 'yazio', calories: 500 }, manual]
    })

    await run()

    const data = mocks.save.mock.calls[0]![3] as any
    expect(data.lunch).toEqual([manual])
    expect(data.calories).toBe(80)
    expect(mocks.reconcile).toHaveBeenCalledWith('user-1', expect.any(Date), 'UTC')
  })

  it('closes the days whose food changed again, once for the whole sync (CW-1596)', async () => {
    const stored = (date: string, items: any[]) => ({
      date: new Date(`${date}T00:00:00Z`),
      lunch: items,
      calories: items.reduce((sum, item) => sum + item.calories, 0)
    })
    mocks.getByDate.mockImplementation(async (_userId, date: Date) => {
      const day = date.toISOString().slice(0, 10)
      // The food of the 19th is gone in Yazio, and the 20th is as it was
      return stored(
        day,
        day === '2026-07-20' ? [manual] : [{ id: 'y1', source: 'yazio', calories: 500 }, manual]
      )
    })
    mocks.summary.mockImplementation(async (_integration, date: string) => {
      if (date === '2026-07-18') throw new Error('boom')
      return { water_intake: 0, meals: {} }
    })
    mocks.save.mockImplementation(async (...args: any[]) => ({ ...args[2], ...args[3] }))

    await (ingestYazioTask as any).run({
      userId: 'user-1',
      startDate: '2026-07-18',
      endDate: '2026-07-21'
    })

    expect(mocks.reclose).toHaveBeenCalledOnce()
    expect(mocks.reclose).toHaveBeenCalledWith('user-1', [
      new Date('2026-07-19T00:00:00Z'),
      new Date('2026-07-21T00:00:00Z')
    ])
  })

  it('skips the day when no Yazio items are stored', async () => {
    mocks.getByDate.mockResolvedValue({ lunch: [manual] })

    await run()

    expect(mocks.save).not.toHaveBeenCalled()
  })

  it('does not treat a response without a body as an empty day', async () => {
    mocks.getByDate.mockResolvedValue({ lunch: [{ id: 'y1', source: 'yazio' }] })
    mocks.items.mockResolvedValue(undefined)

    await expect(run()).rejects.toThrow('Yazio sync failed for every day')

    expect(mocks.save).not.toHaveBeenCalled()
    expect(mocks.status).toHaveBeenLastCalledWith(
      'int-1',
      expect.objectContaining({ syncStatus: 'FAILED' }),
      expect.anything()
    )
  })

  it('reports a partly failed sync without moving the last-sync time', async () => {
    mocks.getByDate.mockResolvedValue(null)
    mocks.summary.mockRejectedValueOnce(new Error('boom'))

    await (ingestYazioTask as any).run({
      userId: 'user-1',
      startDate: '2026-07-20',
      endDate: '2026-07-21'
    })

    const last = mocks.status.mock.lastCall![1]
    expect(last).toMatchObject({ errorMessage: '1 of 2 days failed to sync: boom' })
    expect(last).not.toHaveProperty('lastSyncAt')
  })

  it('removes water deleted in Yazio from a day that had nothing else', async () => {
    mocks.getByDate.mockResolvedValue({
      date: new Date('2026-07-21T00:00:00Z'),
      waterMl: 1200,
      rawJson: { summary: { water_intake: 1200 } }
    })

    await run()

    expect((mocks.save.mock.calls[0]![3] as any).waterMl).toBeNull()
  })

  it('keeps the figures of a product whose lookup failed', async () => {
    const product = {
      id: 'y1',
      product_id: 'p1',
      daytime: 'lunch',
      amount: 1,
      source: 'yazio',
      product_name: 'Rice',
      product_nutrients: { 'energy.energy': 320, 'nutrient.carb': 45 },
      calories: 320,
      carbs: 45
    }
    mocks.getByDate.mockResolvedValue({ lunch: [product, manual] })
    mocks.items.mockResolvedValue({
      products: [{ id: 'y1', product_id: 'p1', daytime: 'lunch', amount: 1 }]
    })
    mocks.product.mockRejectedValue(new Error('unavailable'))

    await run()

    expect(mocks.save.mock.calls[0]![3]).toMatchObject({ calories: 400, carbs: 45 })
  })

  it('saves an older day with an unknown product again only once the lookup succeeds', async () => {
    vi.setSystemTime(new Date('2026-07-30T12:00:00Z'))
    mocks.getByDate.mockResolvedValue({
      lunch: [
        {
          id: 'y1',
          product_id: 'p1',
          source: 'yazio',
          product_name: 'Unknown Product',
          unresolved_product: true
        }
      ],
      rawJson: {
        summary: { water_intake: 0, meals: {} },
        items: {
          products: [
            {
              id: 'y1',
              product_id: 'p1',
              daytime: 'lunch',
              amount: 1,
              product_name: 'Unknown Product',
              unresolved_product: true
            }
          ]
        }
      }
    })
    mocks.items.mockResolvedValue({
      products: [{ id: 'y1', product_id: 'p1', daytime: 'lunch', amount: 1 }]
    })
    mocks.product.mockRejectedValue(new Error('unavailable'))

    await run()
    expect(mocks.save).not.toHaveBeenCalled()

    // Other changes of the day do not wait for the lookup
    mocks.summary.mockResolvedValue({ water_intake: 750, meals: {} })
    mocks.items.mockResolvedValue({
      products: [{ id: 'y1', product_id: 'p1', daytime: 'lunch', amount: 1 }],
      simple_products: [
        { id: 's1', name: 'Stew', daytime: 'dinner', nutrients: { 'energy.energy': 600 } }
      ]
    })
    await run()
    expect(mocks.save).toHaveBeenCalledTimes(1)
    expect(mocks.save.mock.calls[0]![3]).toMatchObject({
      waterMl: 750,
      lunch: [{ unresolved_product: true }],
      dinner: [{ name: 'Stew' }]
    })

    mocks.product.mockResolvedValue({ name: 'Rice', nutrients: { 'energy.energy': 320 } })
    await run()
    expect(mocks.save).toHaveBeenCalledTimes(2)
  })

  it("takes Yazio's day figures when a new product cannot be looked up", async () => {
    mocks.getByDate.mockResolvedValue({ lunch: [manual] })
    mocks.summary.mockResolvedValue({
      water_intake: 0,
      meals: { lunch: { nutrients: { 'energy.energy': 320, 'nutrient.carb': 45 } } }
    })
    mocks.items.mockResolvedValue({
      products: [{ id: 'y1', product_id: 'p1', daytime: 'lunch', amount: 1 }]
    })
    mocks.product.mockRejectedValue(new Error('unavailable'))

    await run()

    expect(mocks.save.mock.calls[0]![3]).toMatchObject({ calories: 400, carbs: 45 })
  })

  it('applies edits and deletions on older days within the sync range', async () => {
    vi.setSystemTime(new Date('2026-07-25T12:00:00Z'))
    mocks.getByDate.mockResolvedValue({
      date: new Date('2026-07-21T00:00:00Z'),
      breakfast: [{ id: 'y1', source: 'yazio', product_name: 'Oats', calories: 300 }]
    })

    // All items deleted on an older day (4 days ago)
    await run()
    expect(mocks.save).toHaveBeenCalledTimes(1)
    expect((mocks.save.mock.calls[0]![3] as any).breakfast).toBeNull()

    // Edited meal on an older day where breakfast already had product_name
    mocks.save.mockClear()
    mocks.summary.mockResolvedValue({ water_intake: 500, meals: {} })
    mocks.items.mockResolvedValue({
      products: [{ id: 'y2', product_id: 'p2', daytime: 'breakfast', amount: 1 }],
      simple_products: [],
      recipe_portions: []
    })
    mocks.product.mockResolvedValue({ name: 'Eggs', nutrients: { 'energy.energy': 210 } })

    await run()
    expect(mocks.save).toHaveBeenCalledTimes(1)
    expect(mocks.save.mock.calls[0]![3]).toMatchObject({ calories: 210, waterMl: 500 })
  })

  it('includes today when startDate has a clock time and endDate is UTC midnight', async () => {
    mocks.getByDate.mockResolvedValue(null)
    await (ingestYazioTask as any).run({
      userId: 'user-1',
      startDate: '2026-07-19T14:35:00.000Z',
      endDate: '2026-07-21T00:00:00.000Z'
    })

    expect(mocks.summary.mock.calls.map((c) => c[1])).toEqual([
      '2026-07-19',
      '2026-07-20',
      '2026-07-21'
    ])
  })
})
