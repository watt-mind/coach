import { describe, expect, it, vi } from 'vitest'

import { prisma } from '../../../../../server/utils/db'
import { nutritionSettingsRepository } from '../../../../../server/utils/repositories/nutritionSettingsRepository'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: { userNutritionSettings: { upsert: vi.fn() } }
}))

describe('nutritionSettingsRepository.upsert', () => {
  it('starts a new record with the settings shown before it, not those of the database', async () => {
    await nutritionSettingsRepository.upsert('user-1', { currentCarbMax: 70, bmr: undefined })

    const [{ create, update }] = vi.mocked(prisma.userNutritionSettings.upsert).mock.calls[0]!
    expect(create).toMatchObject({
      userId: 'user-1',
      currentCarbMax: 70,
      bmr: 1600,
      sweatRate: 0.8,
      fuelState1Trigger: 0.7,
      fuelState1Min: 2.5
    })
    expect(update).not.toHaveProperty('fuelState1Trigger')
  })
})
