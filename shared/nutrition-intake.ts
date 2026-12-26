const MACROS = ['protein', 'carbs', 'fat'] as const

type IntakeField = 'calories' | (typeof MACROS)[number]
type IntakeDay = { [field in IntakeField]?: number | null }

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
