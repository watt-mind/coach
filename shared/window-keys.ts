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

const typeOfKey = (key: string) => key.split(/[#:]/)[0]

const startsWhenScheduled = (planMeal: any, window: any) =>
  new Date(planMeal?.scheduledAt).getTime() === new Date(window?.startTime).getTime()

/** Whether a bare type, as stored before windows had keys, addresses this window. */
function isMealOfBareType(planMeal: any, window: any, windowKey: string, dayWindows: any[]) {
  if (planMeal?.windowType !== window.type) return false

  const sameType = dayWindows.filter((other) => other?.type === window.type)
  // A day has several meal slots, so the bare type of one names none of them.
  if (window.type === 'DAILY_BASE') {
    return sameType.length === 1 || startsWhenScheduled(planMeal, window)
  }
  // The windows during a session are numbered `#1.1`.
  return [`${window.type}#1`, `${window.type}#1.1`].includes(windowKey) || sameType[0] === window
}

/** A slot that the athlete gave another name keeps its meal: the old name is gone, the time stays. */
function isMealOfRenamedSlot(planMeal: any, window: any, dayWindows: any[]) {
  const mealKey = String(planMeal?.windowType || '')
  if (window.type !== 'DAILY_BASE' || typeOfKey(mealKey) !== 'DAILY_BASE') return false
  if (mealKey === 'DAILY_BASE' || !startsWhenScheduled(planMeal, window)) return false

  const slots = dayWindows.filter((other) => other?.type === 'DAILY_BASE')
  const nameIsGone = !slots.some(
    (other) =>
      resolveWindowKey(other) === mealKey || isMealOfFormerSlotKey(planMeal, other, dayWindows)
  )
  return nameIsGone && slots.filter((other) => startsWhenScheduled(planMeal, other)).length === 1
}

const savedSessionIds = (planMeal: any): string[] => {
  const ids = planMeal?.targetJson?.plannedWorkoutIds
  return Array.isArray(ids) ? ids : []
}

/** Whether the meal names its sessions, and this window serves none of them. */
function isMealOfOtherSession(planMeal: any, window: any) {
  const savedIds = savedSessionIds(planMeal)
  const ids = windowWorkoutIds(window)
  return savedIds.length > 0 && ids.length > 0 && !ids.some((id) => savedIds.includes(id))
}

/** Whether a saved meal belongs to this window of its day (`dayWindows`). */
export function mealBelongsToWindow(
  planMeal: any,
  window: any,
  dayWindows: any[] = [],
  windowKey = resolveWindowKey(window)
) {
  if (!planMeal || !window) return false
  const mealKey = String(planMeal.windowType || '')

  // The sessions say more than the key, which counts the windows of the day anew every time.
  const savedIds = savedSessionIds(planMeal)
  if (savedIds.length > 0 && windowWorkoutIds(window).length > 0) {
    if (typeOfKey(mealKey) !== window.type) return false
    const shares = (other: any) =>
      other?.type === window.type && windowWorkoutIds(other).some((id) => savedIds.includes(id))
    if (!shares(window)) {
      // An import or a new training week can replace a session by the same one with another id.
      return (
        dayWindows.length > 0 && !dayWindows.some(shares) && startsWhenScheduled(planMeal, window)
      )
    }
    if (mealKey === windowKey) return true
    const sharing = dayWindows.filter(shares)
    if (sharing.some((other) => resolveWindowKey(other) === mealKey)) return false
    return sharing.length === 0 || sharing[0] === window
  }

  return (
    (mealKey === windowKey ||
      isMealOfFormerSlotKey(planMeal, window, dayWindows) ||
      isMealOfBareType(planMeal, window, windowKey, dayWindows) ||
      isMealOfRenamedSlot(planMeal, window, dayWindows)) &&
    mealMatchesWindowSession(planMeal, window, dayWindows)
  )
}

/**
 * A meal that the draft picked and nobody has acted on since. Every other meal counts as chosen by
 * the athlete. Older versions kept `autoGenerated` when the athlete saved such a meal, but only a
 * meal saved by the athlete has an `allocation`.
 */
export function isUntouchedGeneratedMeal(planMeal: any) {
  const meal = planMeal?.mealJson
  return (
    meal?.autoGenerated === true &&
    !meal.allocation &&
    String(planMeal.status || 'PLANNED').toUpperCase() === 'PLANNED' &&
    !planMeal.actualNutritionItemId &&
    !meal.isLogged &&
    !meal.completedAt &&
    !meal.skippedAt
  )
}

/** The saved meal of a window. A chosen meal wins over a generated one, then session, then key. */
export function mealOfWindow<T>(planMeals: T[], window: any, dayWindows: any[]): T | undefined {
  const key = resolveWindowKey(window)
  const rank = (meal: any) =>
    (isUntouchedGeneratedMeal(meal) ? 4 : 0) +
    (isMealOfOtherSession(meal, window) ? 2 : 0) +
    (meal.windowType === key ? 0 : 1)
  return planMeals
    .filter((meal) => mealBelongsToWindow(meal, window, dayWindows))
    .sort((a, b) => rank(a) - rank(b))[0]
}
