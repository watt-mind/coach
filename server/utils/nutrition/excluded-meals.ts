import { prisma } from '../db'
import { dietaryConstraintValues, markExcludedMeal } from './dietary-constraints'

/** Marks saved meals against the athlete's constraints as they are when the meals are read. */
export async function loadMealMarker(userId: string) {
  const settings = await prisma.userNutritionSettings.findUnique({
    where: { userId },
    select: {
      dietaryProfile: true,
      foodAllergies: true,
      foodIntolerances: true,
      lifestyleExclusions: true
    }
  })
  const values = dietaryConstraintValues(settings)

  return <T>(meal: T): T => markExcludedMeal(meal, values)
}
