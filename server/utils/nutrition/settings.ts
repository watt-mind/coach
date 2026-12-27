import type { UserNutritionSettings } from '@prisma/client'
import { nutritionSettingsRepository } from '../repositories/nutritionSettingsRepository'
import { DEFAULT_NUTRITION_SETTINGS } from './default-settings'

export async function getUserNutritionSettings(userId: string): Promise<UserNutritionSettings> {
  const settings = await nutritionSettingsRepository.getByUserId(userId)

  if (!settings) {
    return {
      ...DEFAULT_NUTRITION_SETTINGS,
      id: 'default',
      userId: userId,
      createdAt: new Date(),
      updatedAt: new Date()
    } as UserNutritionSettings
  }

  return settings
}
