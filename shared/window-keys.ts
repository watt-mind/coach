/**
 * Canonical DAILY_BASE window-key derivation, shared between server and app code.
 *
 * Three copies of this slugifier used to exist (day-plan generator, metabolicService, and
 * WeeklyPlanDashboard) and they disagreed on edge punctuation — 'Lunch!' produced
 * 'DAILY_BASE:lunch-' in two of them and 'DAILY_BASE:lunch' in the generator, which silently
 * unlinked a locked meal from its window. Every layer must derive keys from this module only.
 */

/** A name with no usable characters at all still needs a key it can be found by. */
export const FALLBACK_SLOT_SLUG = 'slot'

const slugOf = (name: string, separators: RegExp) =>
  name
    .toLowerCase()
    .replace(separators, '-')
    .replace(/^-+|-+$/g, '')

/** The key every slot had before letters of other scripts counted. */
const latinSlug = (name: string) => slugOf(name, /[^a-z0-9]+/g)

const LATIN_CHARACTERS = /[ -\u024F\u1E00-\u1EFF]+/g

/**
 * Slots are named in every script, but stored keys were built from ASCII letters and digits alone.
 * A name in Latin script keeps that key. A name with a letter of another script is told apart by
 * all its letters and digits: `朝食1` and `昼食1` share nothing but the digit.
 */
export function slugifySlot(name: string) {
  const raw = name || ''
  const normalized = raw.normalize('NFKC')
  const hasOtherScript = /\p{L}/u.test(normalized.replace(LATIN_CHARACTERS, ''))
  return (
    (!hasOtherScript && latinSlug(raw)) ||
    slugOf(normalized, /(?:^\p{M}+|[^\p{L}\p{N}\p{M}]\p{M}*)+/gu) ||
    FALLBACK_SLOT_SLUG
  )
}

/** Key for a DAILY_BASE window; windows with no slot at all keep the legacy bare key. */
export function dailyBaseWindowKey(slotName?: string | null) {
  const raw = (slotName || '').trim()
  return raw ? `DAILY_BASE:${slugifySlot(raw)}` : 'DAILY_BASE'
}

/**
 * Stable identity of a fueling window. Several windows of the same type can exist on one day
 * (two sessions ⇒ two PRE_WORKOUT windows), so the bare type is not an identity; windows
 * persisted before stable keys existed carry no ordinal and are treated as the first.
 */
export function resolveWindowKey(
  window:
    { windowKey?: unknown; type?: unknown; slotName?: unknown; label?: unknown } | null | undefined
) {
  if (!window) return ''
  if (window.windowKey) return String(window.windowKey)
  const type = String(window.type || '')
  if (!type) return ''
  if (type === 'DAILY_BASE') {
    return dailyBaseWindowKey(String(window.slotName || window.label || ''))
  }
  return `${type}#1`
}

const formerSlotKey = (window: any) =>
  `DAILY_BASE:${latinSlug(String(window?.slotName || window?.label || '')) || FALLBACK_SLOT_SLUG}`

/**
 * Whether a saved meal belongs to this slot under the key the slot had before letters of other
 * scripts counted. Several slots of a day (`dayWindows`) could share that key, numbered `#2` and
 * up; the time of the meal then tells which of them it was saved for.
 */
export function isMealOfFormerSlotKey(planMeal: any, window: any, dayWindows: any[] = []) {
  if (window?.type !== 'DAILY_BASE') return false
  const formerKey = formerSlotKey(window)
  if (dailyBaseWindowKey(window.slotName || window.label) === formerKey) return false

  const mealKey = String(planMeal?.windowType || '')
  if (mealKey.replace(/#\d+$/, '') !== formerKey) return false
  if (new Date(planMeal.scheduledAt).getTime() === new Date(window.startTime).getTime()) return true

  const sharing = dayWindows.filter(
    (other) => other?.type === 'DAILY_BASE' && formerSlotKey(other) === formerKey
  )
  return mealKey === formerKey && sharing.length === 1
}

/** Sessions a workout window serves; empty for baseline windows. */
export function windowWorkoutIds(window: any): string[] {
  const ids = Array.isArray(window?.plannedWorkoutIds)
    ? window.plannedWorkoutIds
    : [window?.plannedWorkoutId]
  return ids.filter((id: unknown): id is string => typeof id === 'string' && id.length > 0)
}

/**
 * Window keys are positional (`PRE_WORKOUT#1`), so removing or moving a session hands its key to
 * another one. A saved meal also has to belong to one of the window's sessions. Meals saved before
 * the session ids were stored are attributed to the only window of its type that day (`dayWindows`),
 * or else to the one that starts when they were scheduled.
 */
export function mealMatchesWindowSession(planMeal: any, window: any, dayWindows: any[] = []) {
  const ids = windowWorkoutIds(window)
  if (ids.length === 0) return true

  const savedIds = planMeal?.targetJson?.plannedWorkoutIds
  if (Array.isArray(savedIds) && savedIds.length > 0) {
    return savedIds.some((id: string) => ids.includes(id))
  }

  if (dayWindows.filter((other) => other?.type === window.type).length === 1) return true

  return new Date(planMeal?.scheduledAt).getTime() === new Date(window.startTime).getTime()
}
