const MACROS = ['protein', 'carbs', 'fat'] as const

type IntakeField = 'calories' | (typeof MACROS)[number]
type IntakeDay = { [field in IntakeField]?: number | null }

/** Every stored field that holds what was eaten and drunk on a day. */
export const INTAKE_FIELDS = [
  'breakfast',
  'lunch',
  'dinner',
  'snacks',
  'calories',
  'protein',
  'carbs',
  'fat',
  'fiber',
  'sugar',
  'waterMl'
] as const

const DAY_TOTALS = ['calories', ...MACROS, 'waterMl'] as const

/** A day also has a row when only its targets were calculated. */
export function hasLoggedIntake(day: IntakeDay & { waterMl?: number | null }): boolean {
  return DAY_TOTALS.some((field) => (day[field] ?? 0) > 0)
}

const MEALS = ['breakfast', 'lunch', 'dinner', 'snacks'] as const

type NutritionDay = Parameters<typeof hasLoggedIntake>[0] & {
  [meal in (typeof MEALS)[number]]?: unknown
} & { notes?: string | null }

/** Whether the athlete entered anything for the day: food, drinks or notes. */
export function hasNutritionData(day: NutritionDay): boolean {
  return (
    hasLoggedIntake(day) ||
    MEALS.some((meal) => ((day[meal] as unknown[] | null | undefined)?.length ?? 0) > 0) ||
    Boolean(day.notes)
  )
}

/** Days with food, whether its calories are known or only a macro, as a database filter. */
export const LOGGED_FOOD_WHERE = {
  OR: [{ calories: { gt: 0 } }, { protein: { gt: 0 } }, { carbs: { gt: 0 } }, { fat: { gt: 0 } }]
}

/** `hasLoggedIntake` as a database filter. */
export const LOGGED_INTAKE_WHERE = { OR: [...LOGGED_FOOD_WHERE.OR, { waterMl: { gt: 0 } }] }

/**
 * A day's logged intake of one nutrient, or null when it is not known.
 *
 * A zero counts only where another macro was logged. Days with water alone and uploads of calories
 * alone store zeros for everything else.
 */
export function knownIntake(day: IntakeDay, field: IntakeField): number | null {
  const value = day[field]
  if (value === null || value === undefined) return null
  if (value > 0) return value
  return field !== 'calories' && MACROS.some((macro) => (day[macro] ?? 0) > 0) ? 0 : null
}
