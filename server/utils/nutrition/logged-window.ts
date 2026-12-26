import { dailyBaseWindowKey } from '../../../shared/window-keys'
import { mealTypeForSlotName } from '../../../shared/meal-slot'

/** Windows can overlap or touch, but a logged item is credited to only one of them. */
const CREDIT_PRIORITY = ['INTRA_WORKOUT', 'PRE_WORKOUT', 'POST_WORKOUT', 'TRANSITION']

const creditRank = (type: string) => {
  const rank = CREDIT_PRIORITY.indexOf(type)
  return rank === -1 ? CREDIT_PRIORITY.length : rank
}

/** The window that food eaten at this time counts for. The end of a window is not part of it. */
export function creditedWindow<
  T extends { type: string; startTime: string | Date; endTime: string | Date }
>(windows: T[], at: Date): T | undefined {
  const startOf = (window: T) => new Date(window.startTime).getTime()
  return windows
    .filter((window) => {
      const time = at.getTime()
      return time >= startOf(window) && time < new Date(window.endTime).getTime()
    })
    .sort((a, b) => creditRank(a.type) - creditRank(b.type) || startOf(a) - startOf(b))[0]
}

/** How well a slot fits a logged item by its name; 0 when it is the slot of another meal. */
function slotFit(window: any, item: any) {
  const key = String(window.windowKey || dailyBaseWindowKey(window.slotName || window.label))
  const slug = key.split(':')[1] || ''
  const name = String(window.slotName || slug.replace(/-/g, ' ')).toLowerCase()
  const itemName = String(item.name || '')
    .trim()
    .toLowerCase()
  if (name && [name, slug.replace(/-/g, ' ')].some((slot) => itemName.startsWith(`[${slot}]`))) {
    return 3
  }

  // The logged meal is one of the plural Nutrition arrays ('snacks'), slots are singular ('snack').
  const mealType = String(item.mealType || '').toLowerCase()
  const slotMealType = mealTypeForSlotName(name)
  // "After dinner snack" is a snack: a dinner does not fit it because its name mentions one.
  if (slotMealType) return slotMealType === mealType ? 2 : 0
  if (mealType && slug.includes(mealType.replace(/s$/, ''))) return 2
  // Athletes name slots in their own words. A name that tells no meal leaves it to the time.
  return 1
}

/**
 * The one daily slot that a logged item belongs to. A slot of the meal the athlete chose wins over
 * the time of the item. Else it is, of those open at its time, the one whose name fits best, and of
 * equal ones the one that started last.
 */
export function slotOfLoggedItem(windows: any[], item: any) {
  const startOf = (window: any) => new Date(window.startTime).getTime()
  const distance = (window: any) =>
    Math.max(startOf(window) - item.at, item.at - new Date(window.endTime).getTime(), 0)
  const daily = windows.filter((window) => window?.type === 'DAILY_BASE')
  const ofChosenMeal =
    item.mealType === 'snacks' ? [] : daily.filter((window) => slotFit(window, item) >= 2)

  return (ofChosenMeal.length ? ofChosenMeal : daily.filter((window) => distance(window) === 0))
    .map((window) => ({ window, fit: slotFit(window, item) }))
    .filter(({ fit }) => fit > 0)
    .sort(
      (a, b) =>
        b.fit - a.fit ||
        distance(a.window) - distance(b.window) ||
        startOf(b.window) - startOf(a.window)
    )[0]?.window
}

/**
 * The one window that a logged item counts for, for the state of the planned meals and for the
 * progress: a slot of the meal the athlete explicitly chose, else the session it was eaten around,
 * else the slot of its meal, else the window that was open.
 */
export function creditedWindowOfItem(
  windows: any[],
  item: any,
  /** Also those of the days before and after, for a session around midnight. */
  nearbyWindows: any[] = windows
) {
  const slot = slotOfLoggedItem(windows, item)
  if (item.mealChosen && slot && slotFit(slot, item) >= 2) return slot
  const timed = creditedWindow(nearbyWindows, item.at)
  if (timed && timed.type !== 'DAILY_BASE') return timed
  return slot ?? creditedWindow(windows, item.at)
}
