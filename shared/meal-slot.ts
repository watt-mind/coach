export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snacks'

export const DEFAULT_MEAL_TIMES: Record<MealType, string> = {
  breakfast: '07:00',
  lunch: '12:00',
  dinner: '18:00',
  snacks: '15:00'
}

export const MEAL_ALIASES: Record<MealType, string[]> = {
  breakfast: ['breakfast', 'morning'],
  lunch: ['lunch', 'noon', 'midday'],
  dinner: ['dinner', 'supper', 'evening'],
  snacks: ['snack', 'snacks']
}

/** The meal a pattern slot stands for, or null for a name that does not say. */
export function mealTypeForSlotName(name: unknown): MealType | null {
  const words = String(name || '')
    .toLowerCase()
    .split(/[^a-z]+/)
  // Snacks first: "Evening snack" is a snack.
  return (
    (['snacks', 'breakfast', 'lunch', 'dinner'] as const).find((type) =>
      MEAL_ALIASES[type].some((alias) => words.includes(alias))
    ) ?? null
  )
}
