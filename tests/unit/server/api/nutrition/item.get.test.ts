import { beforeEach, describe, expect, it, vi } from 'vitest'

import { nutritionDatabaseService } from '../../../../../server/utils/services/nutritionDatabaseService'
import handler from '../../../../../server/api/nutrition/item/[...key].get'

vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('defineRouteMeta', () => {})
  vi.stubGlobal('getRouterParam', (event: any, key: string) => event.context.params[key])
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.statusMessage), err))
})

vi.mock('../../../../../server/utils/auth-guard', () => ({ requireAuth: vi.fn() }))
vi.mock('../../../../../server/utils/services/nutritionDatabaseService', () => ({
  nutritionDatabaseService: { getFoodItemByKey: vi.fn() }
}))

const get = () => (handler as any)({ context: { params: { key: 'usda:1' } } })

describe('food item by key', () => {
  beforeEach(() => vi.clearAllMocks())

  it('does not return a food without nutrition data', async () => {
    vi.mocked(nutritionDatabaseService.getFoodItemByKey).mockResolvedValue({
      name: 'Mystery',
      has_nutrition_data: false
    } as any)

    await expect(get()).rejects.toMatchObject({ statusCode: 404 })
  })

  it('returns a food that states zero calories', async () => {
    vi.mocked(nutritionDatabaseService.getFoodItemByKey).mockResolvedValue({
      name: 'Water',
      has_nutrition_data: true
    } as any)

    await expect(get()).resolves.toMatchObject({ success: true, item: { name: 'Water' } })
  })
})
