import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  nutritionDatabaseService,
  normalizeFoodItem
} from '../../../../../server/utils/services/nutritionDatabaseService'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('getRouterParam', (event: any, name: string) => event.params[name])
vi.stubGlobal('createError', (err: any) =>
  Object.assign(new Error(err.statusMessage), { statusCode: err.statusCode })
)

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn().mockResolvedValue({ id: 'user-1' })
}))

const lookup = async (raw: Record<string, any>) => {
  vi.spyOn(nutritionDatabaseService, 'lookupFoodBarcode').mockResolvedValue(normalizeFoodItem(raw))
  const handler = (await import('../../../../../server/api/nutrition/barcode/[barcode].get'))
    .default as any
  return handler({ params: { barcode: '123' } })
}

describe('GET /api/nutrition/barcode/:barcode', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('rejects an item with no nutrition data', async () => {
    await expect(lookup({ name: 'Mystery Bar' })).rejects.toMatchObject({
      statusCode: 404,
      message: expect.stringContaining('no nutrition data')
    })
  })

  it.each([
    ['genuine zero-kcal', { name: 'Water', calories: 0 }],
    ['known', { name: 'Oats', calories: 380 }]
  ])('returns a %s item', async (_label, raw) => {
    await expect(lookup(raw)).resolves.toMatchObject({
      success: true,
      item: { name: raw.name, has_nutrition_data: true }
    })
  })
})
