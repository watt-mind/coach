import type { UserNutritionSettings } from '@prisma/client'

/** What an athlete without a settings record sees, and what a new record starts with. */
export const DEFAULT_NUTRITION_SETTINGS: Omit<
  UserNutritionSettings,
  'id' | 'userId' | 'createdAt' | 'updatedAt'
> = {
  bmr: 1600,
  activityLevel: 'ACTIVE',
  baseCaloriesMode: 'AUTO',
  nonExerciseBaseCalories: null,
  baseProteinPerKg: 1.6,
  baseFatPerKg: 1.0,
  currentCarbMax: 60,
  ultimateCarbGoal: 90,
  sweatRate: 0.8,
  sodiumTarget: 750,
  quickAddVolumes: [250, 500, 750],
  preWorkoutWindow: 120,
  postWorkoutWindow: 60,
  carbsPerHourLow: 30,
  carbsPerHourMedium: 60,
  carbsPerHourHigh: 90,
  carbScalingFactor: 1.0,
  fuelingSensitivity: 1.0,
  fuelState1Trigger: 0.7,
  fuelState1Min: 2.5,
  fuelState1Max: 4.0,
  fuelState2Trigger: 0.85,
  fuelState2Min: 4.5,
  fuelState2Max: 6.5,
  fuelState3Min: 7.0,
  fuelState3Max: 10.0,
  metabolicFloor: 0.6,
  enabledSupplements: [],
  goalProfile: 'MAINTAIN',
  targetAdjustmentPercent: 0.0,
  mealPattern: [
    { name: 'Breakfast', time: '07:00' },
    { name: 'Lunch', time: '12:00' },
    { name: 'Dinner', time: '18:00' },
    { name: 'Snack', time: '15:00' }
  ],
  dietaryProfile: [],
  foodAllergies: [],
  foodIntolerances: [],
  lifestyleExclusions: []
}
