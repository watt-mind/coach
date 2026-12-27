import { prisma } from '../db'
import type { Prisma } from '@prisma/client'
import { DEFAULT_NUTRITION_SETTINGS } from '../nutrition/default-settings'

export const nutritionSettingsRepository = {
  /**
   * Get nutrition settings for a user
   */
  async getByUserId(userId: string, client: Prisma.TransactionClient = prisma) {
    return client.userNutritionSettings.findUnique({
      where: { userId }
    })
  },

  /**
   * Upsert nutrition settings for a user
   */
  async upsert(
    userId: string,
    data: Omit<Prisma.UserNutritionSettingsUncheckedCreateInput, 'userId'>,
    client: Prisma.TransactionClient = prisma
  ) {
    // The database has other defaults than those shown before the first save
    const entered = Object.fromEntries(
      Object.entries(data).filter(([, value]) => value !== undefined)
    )
    return client.userNutritionSettings.upsert({
      where: { userId },
      create: {
        ...(DEFAULT_NUTRITION_SETTINGS as Prisma.UserNutritionSettingsUncheckedCreateInput),
        ...entered,
        userId
      },
      update: data
    })
  }
}
