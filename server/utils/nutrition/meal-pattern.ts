import {
  DEFAULT_MEAL_TIMES,
  MEAL_ALIASES,
  mealTypeForSlotName,
  type MealType
} from '../../../shared/meal-slot'
import { formatUserDate } from '../date'

export { DEFAULT_MEAL_TIMES, mealTypeForSlotName } from '../../../shared/meal-slot'

/**
 * The time an athlete has scheduled for a slot they named themselves.
 *
 * The DB has four fixed meal buckets, so a custom slot like "Elevenses" or "Sport" is stored under
 * `snacks`. That mapping must not also throw away *when* the slot happens - the meal pattern knows
 * it exactly, and the timestamp drives both the timeline and the metabolic simulation.
 *
 * Returns null when the pattern has no slot by that name, so the caller can fall back to the
 * bucket's own scheduled time.
 */
export function pickSlotScheduledTime(slotName: string, mealPattern: unknown): string | null {
  if (!Array.isArray(mealPattern) || mealPattern.length === 0) return null

  const normalized = String(slotName || '')
    .toLowerCase()
    .trim()
  if (!normalized) return null

  const pattern = mealPattern as Array<{ name?: string; time?: string }>
  const hit = pattern.find(
    (slot) => typeof slot?.name === 'string' && slot.name.toLowerCase().trim() === normalized
  )
  return hit?.time || null
}

export function pickMealScheduledTime(
  mealType: 'breakfast' | 'lunch' | 'dinner' | 'snacks',
  mealPattern: unknown
): string {
  if (!Array.isArray(mealPattern) || mealPattern.length === 0) return DEFAULT_MEAL_TIMES[mealType]

  const pattern = mealPattern as Array<{ name?: string; time?: string }>
  const normalizedType = mealType.toLowerCase()

  const exact = pattern.find(
    (slot) => typeof slot?.name === 'string' && slot.name.toLowerCase().trim() === normalizedType
  )
  if (exact?.time) return exact.time

  // A name that says which meal it is, such as "Evening snack", stands for that meal only.
  const aliasHit =
    pattern.find((slot) => mealTypeForSlotName(slot?.name) === normalizedType) ??
    pattern.find((slot) => {
      if (typeof slot?.name !== 'string' || mealTypeForSlotName(slot.name)) return false
      const n = slot.name.toLowerCase()
      return MEAL_ALIASES[normalizedType as MealType]?.some((alias) => n.includes(alias))
    })
  if (aliasHit?.time) return aliasHit.time

  const fallbackIndex: Record<string, number> = { breakfast: 0, lunch: 1, dinner: 2, snacks: 3 }
  const byIndex = pattern[fallbackIndex[normalizedType] ?? 0]
  const byIndexType = mealTypeForSlotName(byIndex?.name)
  if (byIndex?.time && (!byIndexType || byIndexType === normalizedType)) return byIndex.time

  return DEFAULT_MEAL_TIMES[mealType]
}

/** How far from its scheduled time a meal logged now still counts as eaten now. */
const EATEN_NOW_WINDOW_MINUTES = 120

const minutesOfDay = (time: string) => {
  const [hours = 0, minutes = 0] = time.split(':').map(Number)
  return hours * 60 + minutes
}

/**
 * The time of an entry that states none. A snack, or a meal logged around its usual time today, was
 * eaten about now. Anything else, such as breakfast logged in the evening, keeps the schedule.
 */
export function pickUnstatedMealTime(params: {
  mealType: MealType
  mealPattern: unknown
  dateStr: string
  timezone: string
  /** The time of a slot the athlete named themselves. */
  slotTime?: string | null
  now?: Date
}) {
  const scheduled = params.slotTime || pickMealScheduledTime(params.mealType, params.mealPattern)
  const now = params.now ?? new Date()
  if (formatUserDate(now, params.timezone) !== params.dateStr) return scheduled

  const localTime = formatUserDate(now, params.timezone, 'HH:mm')
  const distance = Math.abs(minutesOfDay(localTime) - minutesOfDay(scheduled))
  return (params.mealType === 'snacks' && !params.slotTime) || distance <= EATEN_NOW_WINDOW_MINUTES
    ? localTime
    : scheduled
}
