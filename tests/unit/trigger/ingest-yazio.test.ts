import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ingestYazioTask } from '../../../trigger/ingest-yazio'

const mocks = vi.hoisted(() => ({
  getByDate: vi.fn(),
  upsert: vi.fn(async () => ({ record: { id: 'n1' } })),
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
  prisma: { integration: { findUnique: vi.fn(async () => ({ id: 'int-1', settings: {} })) } }
}))
vi.mock('../../../server/utils/integration-sync-status', () => ({
  writeSyncStatus: vi.fn(async () => true),
  integrationDisconnectedResult: vi.fn()
}))
vi.mock('../../../server/utils/integration-settings', () => ({
  shouldIngestNutrition: () => true
}))
vi.mock('../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { getByDate: mocks.getByDate, upsert: mocks.upsert }
}))
vi.mock('../../../server/utils/yazio', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/yazio')>()),
  getYazioPassword: vi.fn(),
  encryptLegacyYazioPassword: vi.fn(),
  fetchYazioDailySummary: mocks.summary,
  fetchYazioConsumedItems: mocks.items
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

    const [, , data] = mocks.upsert.mock.calls[0] as any
    expect(data.lunch).toEqual([manual])
    expect(data.calories).toBe(80)
  })

  it('skips the day when no Yazio items are stored', async () => {
    mocks.getByDate.mockResolvedValue({ lunch: [manual] })

    await run()

    expect(mocks.upsert).not.toHaveBeenCalled()
  })

  it('does not treat a response without a body as an empty day', async () => {
    mocks.getByDate.mockResolvedValue({ lunch: [{ id: 'y1', source: 'yazio' }] })
    mocks.items.mockResolvedValue(undefined)

    await run()

    expect(mocks.upsert).not.toHaveBeenCalled()
  })
})
